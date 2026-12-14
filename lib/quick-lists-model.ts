/**
 * Quick lists (docs/spec-corrections.md §37–§39): lists for trips to the
 * warehouses. Since V37 (§39) each list is a to-do list — the same on the
 * computer and the phone: things added one at a time, ticked off into the
 * list's own Done section (kept 3 days since V37.3, or until the list goes).
 *
 * The rules live here, shared by the server (lib/quick-lists.ts) and the
 * devices, which apply their own changes at once — even without signal — and
 * send them when they can.
 */

/** One thing to fetch. */
export type ListItem = {
  id: string;
  /** Always one line (pasted line breaks become spaces); long ones wrap on screen. */
  text: string;
  /** Its place in the list: smallest first. */
  position: number;
  createdAt: string;
  /** In Done since then, or null. (In an order list, Done is "We have".) */
  doneAt: string | null;
  /** How many copies (V38, order lists): 1 unless changed. */
  quantity: number;
  /** Price per copy in cents (V38, order lists), or null if none given. */
  priceCents: number | null;
};

/** A finished order, kept 30 days (V38): what it was, as it was when finished. */
export type PastOrder = {
  id: string;
  finishedAt: string;
  items: { text: string; quantity: number; priceCents: number | null; had: boolean }[];
  /** The books' prices added up. */
  computedCents: number;
  /** The deal price, if one was typed over the total. */
  dealCents: number | null;
};

export type QuickList = {
  id: string;
  title: string;
  /** Its to-dos, done ones too. */
  items: ListItem[];
  createdAt: string;
  /** The last change of any kind — the 12 hours count from here. */
  updatedAt: string;
  /** Kept at least until then ("Keep until"), or null. */
  keepUntil: string | null;
  /** In Deleted lists since then, or null. */
  deletedAt: string | null;
  deletedReason: "expired" | "deleted" | null;
  /** Where it stands among the lists (V36): smallest first — left on the computer, top on the phone. */
  position: number;
  /**
   * An order list (V38): one customer's order — To get and We have, an amount
   * and a price per book, a total (with a deal price typed over it), and Order
   * finished, which clears its books into Past orders and keeps the list.
   */
  isOrder: boolean;
  /** The total typed over the computed one (a special deal), in cents, or null. */
  dealCents: number | null;
  /** Its finished orders, newest first, kept 30 days. */
  pastOrders: PastOrder[];
};

/** One change to a list. Several fields may come together. */
export type ListPatch = {
  title?: string;
  /** End of the chosen day (an instant), or null to stop keeping it. */
  keepUntil?: string | null;
  /** "Don't expire" (V35.2): kept until deleted by hand — or, unticked, back to the 12 hours. */
  keepForever?: boolean;
  delete?: boolean;
  restore?: boolean;
  /** Moved (or, with restore, put back last): its new place, from `positionFor` / `lastPosition`. */
  position?: number;
  /** A new to-do, at the end of the list (the device makes the id, so a resend adds it once). */
  add?: { id: string; text: string };
  /** A to-do's text, amount or price changed (whichever are given). */
  edit?: { id: string; text?: string; quantity?: number; priceCents?: number | null };
  /** Order list on or off (V38). On, it doesn't expire. */
  order?: boolean;
  /** A deal price over the total, in cents, or null for the computed total. */
  dealCents?: number | null;
  /** Order finished: its books go to Past orders (under this id) and the list is emptied. */
  finishOrder?: { id: string };
  /** Ticked into Done, or unticked back to the end of the list. */
  done?: { id: string; done: boolean };
  /** A to-do taken off altogether. */
  remove?: { id: string };
};

export const KEEP_HOURS = 12;
export const DELETED_KEEP_DAYS = 30;
export const TITLE_MAX = 120;
export const ITEM_MAX = 1000;
/** Done to-dos are kept this long (or until their list is gone). */
export const DONE_KEEP_DAYS = 3;
/** Finished orders are kept this long (V38). */
export const PAST_ORDER_KEEP_DAYS = 30;
/** At most this many copies, and this many cents (100 000 €), per line. */
export const QUANTITY_MAX = 999;
export const PRICE_MAX_CENTS = 10_000_000;
/** How far ahead "Keep until" may go. */
export const KEEP_UNTIL_MAX_DAYS = 60;
/**
 * "Don't expire": stored as a Keep until no list will ever reach, so the
 * 12-hour sweep passes it by with no special case (and no new column).
 */
export const FOREVER = "9999-12-31T23:59:59.999Z";
export const keptForever = (list: Pick<QuickList, "keepUntil">) => list.keepUntil === FOREVER;

const HOUR = 3600 * 1000;

export class ListError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/**
 * The lines of a text as items: blank lines skipped, and a bullet, number or
 * empty checkbox at the start taken off ("- ", "• ", "1. ", "2) ", "[ ] ").
 */
export function itemsOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*(?:[-–—•*·▪●◦]\s+|\d{1,3}[.)]\s+|\[[ xX]?\]\s*)/, "")
        .trim(),
    )
    .filter(Boolean);
}

/**
 * Ticks carried over to a new Run: an item still on the list stays ticked
 * (matched by its text, so moving lines about doesn't lose them; a line that
 * appears twice keeps as many ticks as it had).
 */
export function carryTicks(oldItems: string[], oldTicks: number[], newItems: string[]): number[] {
  const left = new Map<string, number>();
  for (const i of oldTicks) {
    const key = oldItems[i]?.toLowerCase();
    if (key !== undefined) left.set(key, (left.get(key) ?? 0) + 1);
  }
  const ticks: number[] = [];
  newItems.forEach((item, i) => {
    const key = item.toLowerCase();
    const n = left.get(key) ?? 0;
    if (n > 0) {
      ticks.push(i);
      left.set(key, n - 1);
    }
  });
  return ticks;
}

/** When it moves to Deleted lists: 12 hours after the last change, or the end of its Keep until day if later. */
export function expiresAt(list: Pick<QuickList, "updatedAt" | "keepUntil">): string {
  const after = new Date(Date.parse(list.updatedAt) + KEEP_HOURS * HOUR).toISOString();
  return list.keepUntil && list.keepUntil > after ? list.keepUntil : after;
}

export function newList(id: string, now: string, title = "", position = 0): QuickList {
  return {
    id,
    title: title.slice(0, TITLE_MAX),
    items: [],
    createdAt: now,
    updatedAt: now,
    position,
    keepUntil: null,
    deletedAt: null,
    deletedReason: null,
    isOrder: false,
    dealCents: null,
    pastOrders: [],
  };
}

/** The books' prices added up: every book in the order, To get and We have alike (amount × price). */
export const computedCents = (items: Pick<ListItem, "quantity" | "priceCents">[]) => items.reduce((sum, i) => sum + (i.priceCents ?? 0) * (i.quantity || 1), 0);

/** What the customer pays: the deal price if one was typed, else the books' prices added up. */
export const totalCents = (list: Pick<QuickList, "items" | "dealCents">) => list.dealCents ?? computedCents(list.items ?? []);

/** "12,50 €" — the Finnish way. */
export const euros = (cents: number) => `${(cents / 100).toLocaleString("fi-FI", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\u00a0/g, " ")} €`;

/**
 * A typed price in cents: "12,50", "12.50", "12,5 €", "12" — or null for an
 * empty box. Anything else (letters, negative) is NaN.
 */
export function parseEuros(text: string): number | null {
  const t = text.replace(/[€\s\u00a0]/g, "").replace(",", ".");
  if (!t) return null;
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
}

const validCents = (c: unknown): c is number => typeof c === "number" && Number.isInteger(c) && c >= 0 && c <= PRICE_MAX_CENTS;

/**
 * A to-do's text as one line (§39): pasted line breaks become spaces, runs of
 * spaces one, and nothing at either end — so no empty lines, ever.
 */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, ITEM_MAX);

/** To do (in order) and Done (most recently done first). */
export function split(list: Pick<QuickList, "items">): { todo: ListItem[]; done: ListItem[] } {
  const items = list.items ?? [];
  return {
    todo: items.filter((i) => !i.doneAt).sort((a, b) => a.position - b.position || (a.createdAt < b.createdAt ? -1 : 1)),
    done: items.filter((i) => i.doneAt).sort((a, b) => (a.doneAt! < b.doneAt! ? 1 : -1)),
  };
}

const endPosition = (items: ListItem[]) => (items.length ? Math.max(...items.map((i) => i.position)) + 1 : 0);

/**
 * A change applied to a list: the same on a device (at once) and on the
 * server (for keeps). Any change counts as "used", so the 12 hours start again.
 * Changes to a to-do that's no longer there (deleted on the other device) are
 * let go quietly.
 */
export function applyPatch(list: QuickList, patch: ListPatch, now: string): QuickList {
  if (list.deletedAt && !patch.restore) throw new ListError("This list has been deleted.", 410);
  const next: QuickList = { ...list, items: [...(list.items ?? [])], pastOrders: [...(list.pastOrders ?? [])], isOrder: Boolean(list.isOrder), dealCents: list.dealCents ?? null };
  if (patch.restore) {
    next.deletedAt = null;
    next.deletedReason = null;
    next.keepUntil = null;
  }
  if (patch.title !== undefined) {
    if (typeof patch.title !== "string") throw new ListError("The title must be text.");
    next.title = patch.title.slice(0, TITLE_MAX);
  }
  if (patch.keepUntil !== undefined) {
    if (patch.keepUntil !== null) {
      const at = Date.parse(patch.keepUntil);
      if (Number.isNaN(at)) throw new ListError("Keep until must be a date.");
      if (at > Date.parse(now) + KEEP_UNTIL_MAX_DAYS * 24 * HOUR) throw new ListError(`A list can be kept at most ${KEEP_UNTIL_MAX_DAYS} days ahead.`);
      next.keepUntil = new Date(at).toISOString();
    } else next.keepUntil = null;
  }
  if (patch.keepForever !== undefined) next.keepUntil = patch.keepForever ? FOREVER : null;
  if (patch.position !== undefined) {
    if (typeof patch.position !== "number" || !Number.isFinite(patch.position)) throw new ListError("A list's place must be a number.");
    next.position = patch.position;
  }
  const at = (id: string) => next.items.findIndex((i) => i.id === id);
  if (patch.add) {
    const text = oneLine(String(patch.add.text ?? ""));
    if (!text) throw new ListError("Write something to add.");
    if (at(patch.add.id) < 0) {
      const todo = next.items.filter((i) => !i.doneAt);
      next.items.push({ id: patch.add.id, text, position: endPosition(todo), createdAt: now, doneAt: null, quantity: 1, priceCents: null });
    }
  }
  if (patch.edit && at(patch.edit.id) >= 0) {
    const i = at(patch.edit.id);
    const item = { ...next.items[i] };
    if (patch.edit.text !== undefined) {
      const text = oneLine(String(patch.edit.text ?? ""));
      if (!text) throw new ListError("A to-do can't be empty — delete it instead.");
      item.text = text;
    }
    if (patch.edit.quantity !== undefined) {
      const q = patch.edit.quantity;
      if (!Number.isInteger(q) || q < 1 || q > QUANTITY_MAX) throw new ListError(`The amount must be a whole number from 1 to ${QUANTITY_MAX}.`);
      item.quantity = q;
    }
    if (patch.edit.priceCents !== undefined) {
      if (patch.edit.priceCents !== null && !validCents(patch.edit.priceCents)) throw new ListError("The price must be euros and cents, like 12,50.");
      item.priceCents = patch.edit.priceCents;
    }
    next.items[i] = item;
  }
  if (patch.done && at(patch.done.id) >= 0) {
    const i = at(patch.done.id);
    const item = next.items[i];
    if (patch.done.done && !item.doneAt) next.items[i] = { ...item, doneAt: now };
    if (!patch.done.done && item.doneAt) next.items[i] = { ...item, doneAt: null, position: endPosition(next.items.filter((x) => !x.doneAt)) };
  }
  if (patch.remove) next.items = next.items.filter((i) => i.id !== patch.remove!.id);
  if (patch.order !== undefined) {
    next.isOrder = Boolean(patch.order);
    // An order list is kept for the customer's next order: it doesn't expire.
    if (next.isOrder) next.keepUntil = FOREVER;
  }
  if (patch.dealCents !== undefined) {
    if (patch.dealCents !== null && !validCents(patch.dealCents)) throw new ListError("The total must be euros and cents, like 40,00.");
    next.dealCents = patch.dealCents;
  }
  // Sent twice (no signal, retried)? The second does nothing — it mustn't clear books added since.
  if (patch.finishOrder && !next.pastOrders.some((o) => o.id === patch.finishOrder!.id)) {
    if (next.items.length) {
      const items = [...next.items].sort((a, b) => Number(Boolean(a.doneAt)) - Number(Boolean(b.doneAt)) || a.position - b.position);
      next.pastOrders = [
        {
          id: patch.finishOrder.id,
          finishedAt: now,
          items: items.map((i) => ({ text: i.text, quantity: i.quantity || 1, priceCents: i.priceCents ?? null, had: Boolean(i.doneAt) })),
          computedCents: computedCents(next.items),
          dealCents: next.dealCents,
        },
        ...next.pastOrders,
      ];
    }
    next.items = [];
    next.dealCents = null;
  }
  if (patch.delete) {
    next.deletedAt = now;
    next.deletedReason = "deleted";
  }
  next.updatedAt = now;
  return next;
}

/** The lists in their order (V36): by position, and lists that share one newest first. */
export function inOrder<T extends Pick<QuickList, "position" | "createdAt">>(lists: T[]): T[] {
  return [...lists].sort((a, b) => a.position - b.position || (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

/** A place before every list. (New and restored lists went here until V37.5.) */
export function firstPosition(lists: Pick<QuickList, "position">[]): number {
  return lists.length ? Math.min(...lists.map((l) => l.position)) - 1 : 0;
}

/** A place after every list: where a new (or restored) list goes (V37.5). */
export function lastPosition(lists: Pick<QuickList, "position">[]): number {
  return lists.length ? Math.max(...lists.map((l) => l.position)) + 1 : 0;
}

/**
 * The position that puts list `id` at `index` of the ordered `lists` (counted
 * as if it had already been taken out of its old place): halfway between its
 * new neighbours, so only the moved list changes — two devices moving
 * different lists at once can't undo each other.
 */
export function positionFor(lists: Pick<QuickList, "id" | "position">[], id: string, index: number): number {
  const others = lists.filter((l) => l.id !== id);
  const at = Math.max(0, Math.min(index, others.length));
  if (others.length === 0) return 0;
  if (at === 0) return others[0].position - 1;
  if (at === others.length) return others[others.length - 1].position + 1;
  return (others[at - 1].position + others[at].position) / 2;
}
