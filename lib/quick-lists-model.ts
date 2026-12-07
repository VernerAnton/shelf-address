/**
 * Quick lists (docs/spec-corrections.md §37): short-lived lists for trips to
 * the warehouses. Pasted on the computer (or typed on the phone) one item per
 * line; "Run" turns the lines into checkboxes on the phone. Until it's run,
 * the phone shows the same text box as the computer.
 *
 * The rules live here, shared by the server (lib/quick-lists.ts) and the
 * phone, which applies its own changes at once — even without signal — and
 * sends them when it can.
 */

export type QuickList = {
  id: string;
  title: string;
  /** The text as typed: what the text box shows, saved as it's typed. */
  text: string;
  /** The text at the last Run (the phone's checkboxes), or null if never run. */
  runText: string | null;
  /** When it was last run: ticks name the Run they were made on. */
  runAt: string | null;
  /** Which of the run's items are ticked (their positions). */
  ticks: number[];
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
};

/** One change to a list. Several fields may come together. */
export type ListPatch = {
  title?: string;
  text?: string;
  /** End of the chosen day (an instant), or null to stop keeping it. */
  keepUntil?: string | null;
  /** "Don't expire" (V35.2): kept until deleted by hand — or, unticked, back to the 12 hours. */
  keepForever?: boolean;
  /** Run: the text becomes the phone's checkboxes. */
  run?: boolean;
  tick?: { runAt: string; index: number; checked: boolean };
  delete?: boolean;
  restore?: boolean;
  /** Moved (or, with restore, put back first): its new place, from `positionFor` / `firstPosition`. */
  position?: number;
};

export const KEEP_HOURS = 12;
export const DELETED_KEEP_DAYS = 30;
export const TITLE_MAX = 120;
export const LIST_TEXT_MAX = 20000;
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

/** Where the phone stands with the computer's text. */
export function runState(list: QuickList): "not-run" | "on-phone" | "changed" {
  if (list.runText === null) return "not-run";
  return list.runText === list.text ? "on-phone" : "changed";
}

export function newList(id: string, now: string, title = "", text = "", position = 0): QuickList {
  return {
    id,
    title: title.slice(0, TITLE_MAX),
    text: text.slice(0, LIST_TEXT_MAX),
    runText: null,
    runAt: null,
    ticks: [],
    createdAt: now,
    updatedAt: now,
    position,
    keepUntil: null,
    deletedAt: null,
    deletedReason: null,
  };
}

/**
 * A change applied to a list: the same on the phone (at once) and on the
 * server (for keeps). Any change counts as "used", so the 12 hours start again.
 * A tick made on an earlier Run than the list's is ignored — the list was run
 * again meanwhile, and its positions mean other items now.
 */
export function applyPatch(list: QuickList, patch: ListPatch, now: string): QuickList {
  if (list.deletedAt && !patch.restore) throw new ListError("This list has been deleted.", 410);
  const next: QuickList = { ...list, ticks: [...list.ticks] };
  if (patch.restore) {
    next.deletedAt = null;
    next.deletedReason = null;
    next.keepUntil = null;
  }
  if (patch.title !== undefined) {
    if (typeof patch.title !== "string") throw new ListError("The title must be text.");
    next.title = patch.title.slice(0, TITLE_MAX);
  }
  if (patch.text !== undefined) {
    if (typeof patch.text !== "string") throw new ListError("The list must be text.");
    next.text = patch.text.slice(0, LIST_TEXT_MAX);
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
  if (patch.run) {
    next.ticks = list.runText === null ? [] : carryTicks(itemsOf(list.runText), list.ticks, itemsOf(next.text));
    next.runText = next.text;
    next.runAt = now;
  }
  if (patch.tick) {
    const { runAt, index, checked } = patch.tick;
    if (runAt === next.runAt && next.runText !== null && Number.isInteger(index) && index >= 0 && index < itemsOf(next.runText).length) {
      const set = new Set(next.ticks);
      if (checked) set.add(index);
      else set.delete(index);
      next.ticks = [...set].sort((a, b) => a - b);
    }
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

/** A place before every list: where a new (or restored) list goes. */
export function firstPosition(lists: Pick<QuickList, "position">[]): number {
  return lists.length ? Math.min(...lists.map((l) => l.position)) - 1 : 0;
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
