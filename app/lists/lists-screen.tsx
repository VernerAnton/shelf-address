"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useQuickLists } from "@/lib/client/quick-lists";
import { ArrowDownIcon, ArrowUpIcon, GripIcon, TrashIcon } from "@/components/icons";
import { computedCents, euros, expiresAt, KEEP_UNTIL_MAX_DAYS, keptForever, parseEuros, split, totalCents, type ListItem, type ListPatch, type PastOrder, type QuickList } from "@/lib/quick-lists-model";

/**
 * Lists (docs/spec-corrections.md §37–§39), in Sections: lists for trips to
 * the warehouses.
 *
 * Each list is a to-do list (V37, §39), the same on the computer and the
 * phone: "Add a to-do" adds one thing (pasted line breaks become spaces); a
 * tick crosses it out and fills it red, left to right, for 3 seconds — untick
 * meanwhile and it stays — then it goes to the list's own Done (kept 3 days;
 * untick there to bring it back). A to-do is edited from ⋯ on the computer, by
 * a long press on the phone.
 *
 * Computer: the lists side by side. Phone (V37.6): the lists one under
 * another, all open as on the computer — tap a list's header to fold it to one
 * line (remembered on that phone); its keeping (Keep until, Don't expire,
 * delete) and its title are behind ⋯.
 *
 * A list goes to Deleted lists 12 hours after its last change, unless "Keep
 * until" says a later day or "Don't expire" is ticked; Deleted lists keeps it
 * 30 days, with Restore.
 *
 * Order (§38): the same everywhere — left to right on the computer, top to
 * bottom on the phone. The computer drags a list by its grip (or moves it with
 * the arrow keys on the grip); the phone has Reorder, with ↑ ↓ on each list
 * (taken out in V37, back in V37.5). New and restored lists go last.
 */

const WIDE = "(min-width: 768px)";
const subscribeWide = (onChange: () => void) => {
  const query = matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

const FINISH_MS = 3000;
const LONG_PRESS_MS = 500;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const dayAndTime = (iso: string) => `${day(iso)} ${new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
/** The device's own calendar day of an instant, as a date field wants it. */
const dateValue = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const titleOf = (l: QuickList) => l.title.trim() || "Untitled list";
/** Line breaks (a paste) become spaces as they arrive: a to-do is one line. */
const noBreaks = (text: string) => text.replace(/[ \t]*[\r\n]+[ \t]*/g, " ");

function timeLeft(list: QuickList, now: number): string {
  if (keptForever(list)) return "Doesn't expire";
  const until = expiresAt(list);
  if (list.keepUntil && list.keepUntil === until) return `Kept until ${day(until)}`;
  const minutes = Math.max(0, Math.round((Date.parse(until) - now) / 60000));
  if (minutes >= 60) return `Deleted in ${Math.floor(minutes / 60)} h`;
  return minutes > 0 ? `Deleted in ${minutes} min` : "Being deleted";
}

function counts(list: QuickList): string {
  const { todo, done } = split(list);
  if (list.isOrder) {
    if (!todo.length && !done.length) return "No books yet";
    const total = totalCents(list);
    return `${todo.length} to get · ${done.length} we have${total || list.dealCents !== null ? ` · ${euros(total)}` : ""}`;
  }
  if (!todo.length && !done.length) return "Empty";
  return `${todo.length} to do${done.length ? ` · ${done.length} done` : ""}`;
}

/** A clock for "Deleted in …", once a minute. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

type Change = (listId: string, patch: ListPatch) => void;

/**
 * Ticked to-dos on their way to Done: 3 seconds each, unless unticked. Leaving
 * the page (or the app) sends them at once, so a tick is never lost.
 */
function useFinishing(change: Change) {
  const [finishing, setFinishing] = useState<Record<string, true>>({});
  const timers = useRef(new Map<string, { listId: string; timer: ReturnType<typeof setTimeout> }>());
  const changeRef = useRef(change);
  useEffect(() => {
    changeRef.current = change;
  });

  const forget = (itemId: string) => {
    const t = timers.current.get(itemId);
    if (t) clearTimeout(t.timer);
    timers.current.delete(itemId);
    setFinishing((f) => {
      const rest = { ...f };
      delete rest[itemId];
      return rest;
    });
  };
  const finish = (itemId: string) => {
    const t = timers.current.get(itemId);
    if (!t) return;
    forget(itemId);
    changeRef.current(t.listId, { done: { id: itemId, done: true } });
  };

  useEffect(() => {
    const all = timers.current;
    const now = () => [...all.keys()].forEach(finish);
    const onHide = () => document.visibilityState === "hidden" && now();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      now();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once; `finish` reads only refs
  }, []);

  return {
    finishing,
    start: (listId: string, itemId: string) => {
      if (timers.current.has(itemId)) return;
      timers.current.set(itemId, { listId, timer: setTimeout(() => finish(itemId), FINISH_MS) });
      setFinishing((f) => ({ ...f, [itemId]: true }));
    },
    cancel: forget,
  };
}
type Finishing = ReturnType<typeof useFinishing>;

const BUTTON = "h-11 rounded-xl px-4 font-medium disabled:opacity-40";
const QUIET = "text-sm text-muted";

export function ListsScreen() {
  const wide = useSyncExternalStore(subscribeWide, () => matchMedia(WIDE).matches, () => null);
  const store = useQuickLists();
  const now = useNow();
  const [focusId, setFocusId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const finishing = useFinishing(store.change);
  const folds = useFolded();

  const titles = [...new Set([...store.lists, ...store.deleted].map((l) => l.title.trim()).filter(Boolean))].slice(0, 8);

  const add = () => {
    const id = store.create();
    setFocusId(id);
  };

  if (wide === null || !store.loaded) {
    return (
      <main className="mx-auto w-full max-w-md flex-1 px-4 pt-6">
        <h1 className="text-2xl font-semibold tracking-tight">Lists</h1>
        <p role="status" className={`mt-4 ${QUIET}`}>
          Loading…
        </p>
      </main>
    );
  }

  const status = (
    <p role="status" aria-label="Saving" className="min-h-5 text-sm text-muted">
      {store.problem ? <span className="text-danger">{store.problem}</span> : store.offline ? (store.waiting ? "No connection — changes are kept here and sent when it's back." : "No connection — showing the lists as last seen.") : ""}
    </p>
  );

  const titleList = (
    <datalist id="list-titles">
      {titles.map((t) => (
        <option key={t} value={t} />
      ))}
    </datalist>
  );

  const body = (list: QuickList, grip?: ReactNode) => (
    <ListBody list={list} now={now} wide={wide} grip={grip} autoFocus={focusId === list.id} finishing={finishing} onChange={(p) => store.change(list.id, p)} />
  );

  return (
    <main className={`mx-auto flex w-full flex-1 flex-col gap-4 px-4 pt-6 pb-6 ${wide ? "max-w-[96rem]" : "max-w-md"}`}>
      {titleList}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Lists</h1>
        <div className="flex gap-2">
          {!wide && (store.lists.length > 1 || reordering) && (
            <button type="button" onClick={() => setReordering((r) => !r)} aria-pressed={reordering} className={`${BUTTON} border border-line ${reordering ? "bg-accent/10 text-accent" : "bg-surface"}`}>
              {reordering ? "Done" : "Reorder"}
            </button>
          )}
          {!reordering && (
            <button type="button" onClick={add} className={`${BUTTON} bg-accent text-accent-contrast`}>
              + New list
            </button>
          )}
        </div>
      </div>
      {status}

      {store.lists.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line p-6 text-center text-muted">
          <p className="font-medium text-foreground">No lists</p>
          <p className="mt-1 text-sm">Make one for a trip to a warehouse and add what to fetch. Lists go away by themselves 12 hours after they were last used.</p>
        </div>
      ) : wide ? (
        <Board lists={store.lists} onMove={store.move} render={body} />
      ) : reordering ? (
        <ul aria-label="Lists" className="flex flex-col gap-2">
          {store.lists.map((list, i) => (
            <li key={list.id} style={{ viewTransitionName: `list-${list.id}` }} className="flex items-center gap-2 rounded-xl border border-line bg-surface py-2 pr-2 pl-3">
              <span className="min-w-0 flex-1 truncate font-medium">{titleOf(list)}</span>
              {(["up", "down"] as const).map((way) => {
                const Icon = way === "up" ? ArrowUpIcon : ArrowDownIcon;
                const to = way === "up" ? i - 1 : i + 1;
                return (
                  <button
                    key={way}
                    type="button"
                    disabled={to < 0 || to >= store.lists.length}
                    onClick={() => sliding(() => store.move(list.id, to))}
                    aria-label={`Move ${titleOf(list)} ${way}`}
                    className="flex size-11 items-center justify-center rounded-lg border border-line disabled:opacity-25"
                  >
                    <Icon className="size-5" />
                  </button>
                );
              })}
            </li>
          ))}
        </ul>
      ) : (
        <div aria-label="Lists" className="flex flex-col gap-3">
          {store.lists.map((list) => (
            <PhoneList
              key={list.id}
              list={list}
              now={now}
              isNew={focusId === list.id}
              folded={folds.folded.includes(list.id)}
              onFold={() => folds.toggle(list.id)}
              finishing={finishing}
              onChange={(p) => store.change(list.id, p)}
            />
          ))}
        </div>
      )}

      <Deleted lists={store.deleted} onRestore={store.restore} />
    </main>
  );
}

/** A list's title, editable; Enter goes on to adding the first thing. */
function TitleInput({ list, autoFocus, addRef, onChange }: { list: QuickList; autoFocus: boolean; addRef: React.RefObject<HTMLTextAreaElement | null>; onChange: (patch: ListPatch) => void }) {
  return (
    <input
      aria-label="Title"
      list="list-titles"
      value={list.title}
      placeholder="Title, e.g. the warehouse"
      autoFocus={autoFocus}
      autoComplete="off"
      enterKeyHint="next"
      onChange={(e) => onChange({ title: e.target.value })}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          addRef.current?.focus();
        }
      }}
      className="h-11 w-full min-w-0 rounded-xl border border-line bg-background px-3 text-lg font-semibold outline-none focus:border-accent"
    />
  );
}

/** A list's to-dos, adding one, and its Done: the same on the computer and the phone. */
function Todos({ list, wide, finishing, addRef, onChange }: { list: QuickList; wide: boolean; finishing: Finishing; addRef: React.RefObject<HTMLTextAreaElement | null>; onChange: (patch: ListPatch) => void }) {
  const { todo, done } = split(list);
  const order = list.isOrder;
  const row = (item: ListItem, ticking: boolean, onTick: (on: boolean) => void) => (
    <TodoRow key={item.id} item={item} wide={wide} order={order} ticking={ticking} onTick={onTick} onChange={onChange} />
  );
  const undo = (item: ListItem) => (on: boolean) => !on && onChange({ done: { id: item.id, done: false } });
  return (
    <>
      {todo.length > 0 ? (
        // Computer: a long list scrolls inside its column, the lists staying a tidy height side by side.
        // (Until V37.7 that squeezed the rows into each other — they shrank to fit; they can't now.)
        // Phone: it grows — a scroll box inside the scrolling page is fiddly with a thumb.
        <ul aria-label={order ? "To get" : "To do"} className={`flex flex-col divide-y divide-line rounded-xl border border-line bg-background ${wide ? "max-h-[max(14rem,calc(100dvh-31rem))] overflow-y-auto overscroll-contain" : ""}`}>
          {todo.map((item) => row(item, Boolean(finishing.finishing[item.id]), (on) => (on ? finishing.start(list.id, item.id) : finishing.cancel(item.id))))}
        </ul>
      ) : (
        <p className={`rounded-xl border border-dashed border-line px-3 py-3 ${QUIET}`}>
          {order ? (done.length ? "We have them all ✓" : "No books yet — add the first below.") : done.length ? "All done ✓" : "Nothing yet — add the first thing below."}
        </p>
      )}

      <AddBox inputRef={addRef} placeholder={order ? "Add a book…" : "Add a to-do…"} onAdd={(text) => onChange({ add: { id: crypto.randomUUID(), text } })} />

      {/* An order's "We have" (V38) is part of the order: always shown, kept until the order is finished. */}
      {order && done.length > 0 && (
        <section aria-label="We have" className="flex flex-col gap-1.5">
          <h3 className="px-1 text-sm font-semibold">We have ({done.length})</h3>
          <ul aria-label="We have" className="flex flex-col divide-y divide-line rounded-xl border border-line bg-background">
            {done.map((item) => row(item, false, undo(item)))}
          </ul>
        </section>
      )}
      {!order && done.length > 0 && (
        <details className="rounded-xl border border-line">
          <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium">Done ({done.length})</summary>
          <ul aria-label="Done" className="flex flex-col divide-y divide-line border-t border-line">
            {done.map((item) => row(item, false, undo(item)))}
          </ul>
          <p className={`px-3 py-2 ${QUIET}`}>Kept 3 days. Untick one to put it back on the list.</p>
        </details>
      )}

      {order && (todo.length > 0 || done.length > 0) && (
        <button
          type="button"
          onClick={() => {
            if (window.confirm("Order finished? Its books are cleared from the list (kept in Past orders for 30 days); the list stays for the next order.")) {
              onChange({ finishOrder: { id: crypto.randomUUID() } });
            }
          }}
          className={`${BUTTON} bg-isbn text-isbn-contrast`}
        >
          Order finished
        </button>
      )}
      {order && <PastOrders orders={list.pastOrders ?? []} />}
    </>
  );
}

/**
 * An order's total (V38), at its top: the books' prices added up — or, typed
 * over, a deal price, with the calculated one beside it and a way back to it.
 */
function OrderTotal({ list, onChange }: { list: QuickList; onChange: (patch: ListPatch) => void }) {
  const computed = computedCents(list.items ?? []);
  const shown = list.dealCents ?? computed;
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState(false);
  const commit = () => {
    if (draft === null) return;
    const cents = parseEuros(draft);
    setDraft(null);
    if (Number.isNaN(cents)) return setProblem(true);
    setProblem(false);
    // Empty, or the calculated total again: no deal.
    const deal = cents === null || cents === computed ? null : cents;
    if (deal !== list.dealCents) onChange({ dealCents: deal });
  };
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <label className="flex items-center gap-2 font-semibold">
        Total
        <span className="flex items-center gap-1">
          <input
            aria-label="Total"
            inputMode="decimal"
            value={draft ?? (shown || list.dealCents !== null ? euros(shown).replace(" €", "") : "")}
            placeholder="0,00"
            onFocus={(e) => {
              setDraft(e.currentTarget.value);
              e.currentTarget.select();
            }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            className={`h-10 w-28 rounded-lg border bg-background px-2 text-right text-lg tabular-nums outline-none focus:border-accent ${list.dealCents !== null ? "border-isbn" : "border-line"}`}
          />
          €
        </span>
      </label>
      {list.dealCents !== null && (
        <span className={`flex items-center gap-1 ${QUIET}`}>
          <span aria-label="Deal">Deal · calculated {euros(computed)}</span>
          <button type="button" onClick={() => onChange({ dealCents: null })} className="h-8 rounded-lg px-2 text-accent">
            Use calculated
          </button>
        </span>
      )}
      {problem && (
        <span role="alert" className="text-sm text-danger">
          Type euros and cents, like 40,00.
        </span>
      )}
    </div>
  );
}

/** Finished orders (V38): kept 30 days, each with its books as they were. */
function PastOrders({ orders }: { orders: PastOrder[] }) {
  if (!orders.length) return null;
  return (
    <details className="rounded-xl border border-line">
      <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium">Past orders ({orders.length})</summary>
      <ul aria-label="Past orders" className="flex flex-col divide-y divide-line border-t border-line">
        {orders.map((o) => {
          const books = o.items.reduce((n, i) => n + (i.quantity || 1), 0);
          return (
            <li key={o.id}>
              <details>
                <summary className="cursor-pointer px-3 py-2 text-sm">
                  {dayAndTime(o.finishedAt)} · {books} {books === 1 ? "book" : "books"} · {euros(o.dealCents ?? o.computedCents)}
                  {o.dealCents !== null && " (deal)"}
                </summary>
                <ul className={`flex flex-col gap-0.5 px-3 pb-2 ${QUIET}`}>
                  {o.items.map((i, n) => (
                    <li key={n} className="break-words">
                      {i.quantity > 1 ? `${i.quantity} × ` : ""}
                      {i.text}
                      {i.priceCents !== null && ` — ${euros(i.priceCents)}${i.quantity > 1 ? " each" : ""}`}
                      {!i.had && " (not got)"}
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          );
        })}
      </ul>
      <p className={`px-3 py-2 ${QUIET}`}>Kept 30 days.</p>
    </details>
  );
}

/** An order line's amount (V38): a whole number, 1 or more; saved as it's typed. */
function AmountBox({ item, onChange }: { item: ListItem; onChange: (patch: ListPatch) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      aria-label={`Amount of ${item.text}`}
      title="How many copies"
      type="number"
      inputMode="numeric"
      min={1}
      max={999}
      value={draft ?? String(item.quantity ?? 1)}
      onChange={(e) => {
        setDraft(e.target.value);
        const q = Number(e.target.value);
        if (Number.isInteger(q) && q >= 1 && q <= 999 && q !== item.quantity) onChange({ edit: { id: item.id, quantity: q } });
      }}
      onBlur={() => setDraft(null)}
      className="h-9 w-12 shrink-0 rounded-lg border border-line bg-background px-1 text-center tabular-nums outline-none focus:border-accent"
    />
  );
}

/** An order line's price per copy (V38): optional; "12,50"; saved when the box is left. */
function PriceBox({ item, onChange }: { item: ListItem; onChange: (patch: ListPatch) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = item.priceCents === null || item.priceCents === undefined ? "" : euros(item.priceCents).replace(" €", "");
  const commit = () => {
    if (draft === null) return;
    const cents = parseEuros(draft);
    setDraft(null);
    if (!Number.isNaN(cents) && cents !== (item.priceCents ?? null)) onChange({ edit: { id: item.id, priceCents: cents } });
  };
  return (
    <span className="flex shrink-0 items-center gap-0.5 text-sm text-muted">
      <input
        aria-label={`Price of ${item.text}`}
        title="Price per copy (optional)"
        inputMode="decimal"
        placeholder="—"
        value={draft ?? shown}
        onFocus={(e) => {
          setDraft(e.currentTarget.value);
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="h-9 w-[4.5rem] rounded-lg border border-line bg-background px-1.5 text-right text-base text-foreground tabular-nums outline-none focus:border-accent"
      />
      €
    </span>
  );
}

/** A list on the computer: grip and title, its count and time left, its to-dos, its keeping. */
function ListBody({
  list,
  now,
  wide,
  grip,
  autoFocus,
  finishing,
  onChange,
}: {
  list: QuickList;
  now: number;
  wide: boolean;
  /** The computer's handle for moving the list (§38), before the title. */
  grip?: ReactNode;
  autoFocus: boolean;
  finishing: Finishing;
  onChange: (patch: ListPatch) => void;
}) {
  const addRef = useRef<HTMLTextAreaElement>(null);
  return (
    <>
      <div className="flex items-center gap-1">
        {grip}
        <TitleInput list={list} autoFocus={autoFocus} addRef={addRef} onChange={onChange} />
      </div>
      <div className={`flex flex-wrap justify-between gap-x-3 ${QUIET}`}>
        <p aria-label="Count">{counts(list)}</p>
        <span aria-label="Kept for">{timeLeft(list, now)}</span>
      </div>
      {list.isOrder && <OrderTotal list={list} onChange={onChange} />}
      <Todos list={list} wide={wide} finishing={finishing} addRef={addRef} onChange={onChange} />
      <Keeping list={list} now={now} onChange={onChange} />
    </>
  );
}

/** Folded lists on this phone (V37.6): kept on the device only, a convenience. */
function useFolded() {
  const KEY = "lists:folded";
  const [folded, setFolded] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from this device after the first draw
      if (Array.isArray(saved)) setFolded(saved.filter((x) => typeof x === "string"));
    } catch {
      // nothing kept, or no storage: all open
    }
  }, []);
  return {
    folded,
    toggle: (id: string) =>
      setFolded((f) => {
        const next = f.includes(id) ? f.filter((x) => x !== id) : [...f, id].slice(-50);
        try {
          localStorage.setItem(KEY, JSON.stringify(next));
        } catch {
          // kept for now only
        }
        return next;
      }),
  };
}

/**
 * A list on the phone (V37.6): open, as on the computer. Its header — title,
 * count, time left — folds it to one line and back. ⋯ opens its title and its
 * keeping (Keep until, Don't expire, delete); a new list starts with them open.
 */
function PhoneList({
  list,
  now,
  isNew,
  folded,
  onFold,
  finishing,
  onChange,
}: {
  list: QuickList;
  now: number;
  isNew: boolean;
  folded: boolean;
  onFold: () => void;
  finishing: Finishing;
  onChange: (patch: ListPatch) => void;
}) {
  const [settings, setSettings] = useState(isNew);
  const addRef = useRef<HTMLTextAreaElement>(null);
  const open = !folded;
  return (
    <section aria-label={titleOf(list)} className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-2.5">
      <div className="flex items-center gap-1">
        <button type="button" onClick={onFold} aria-expanded={open} aria-label={`${titleOf(list)} — ${open ? "fold" : "open"}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 text-left">
          <span aria-hidden className={`shrink-0 text-muted transition-transform ${open ? "" : "-rotate-90"}`}>
            ▾
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-lg font-semibold">{titleOf(list)}</span>
            <span className={`block ${QUIET}`}>
              <span aria-label="Count">{counts(list)}</span> · <span aria-label="Kept for">{timeLeft(list, now)}</span>
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setSettings((x) => !x)}
          aria-expanded={settings}
          aria-label={`Settings for ${titleOf(list)}`}
          title="Title, Keep until, Don't expire, delete"
          className={`flex size-11 shrink-0 items-center justify-center rounded-lg text-xl leading-none ${settings ? "bg-accent/10 text-accent" : "text-muted"}`}
        >
          ⋯
        </button>
      </div>
      {settings && (
        <div className="flex flex-col gap-2 rounded-xl bg-background p-2.5">
          <TitleInput list={list} autoFocus={isNew} addRef={addRef} onChange={onChange} />
          <Keeping list={list} now={now} onChange={onChange} />
        </div>
      )}
      {open && list.isOrder && <OrderTotal list={list} onChange={onChange} />}
      {open && <Todos list={list} wide={false} finishing={finishing} addRef={addRef} onChange={onChange} />}
    </section>
  );
}

/** A textarea as tall as its text: one line until a long to-do wraps. */
function FitTextarea({ inputRef, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { inputRef?: React.RefObject<HTMLTextAreaElement | null> }) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = inputRef ?? own;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [props.value, ref]);
  return <textarea ref={ref} rows={1} {...props} className={`resize-none overflow-hidden ${props.className ?? ""}`} />;
}

/** "Add a to-do": one thing at a time; Enter or Add puts it at the end of the list. */
function AddBox({ inputRef, onAdd, placeholder = "Add a to-do…" }: { inputRef: React.RefObject<HTMLTextAreaElement | null>; onAdd: (text: string) => void; placeholder?: string }) {
  const [text, setText] = useState("");
  const add = () => {
    if (!text.trim()) return;
    onAdd(text);
    setText("");
    inputRef.current?.focus();
  };
  return (
    <div className="flex items-end gap-2">
      <FitTextarea
        inputRef={inputRef}
        aria-label="Add a to-do"
        placeholder={placeholder}
        value={text}
        enterKeyHint="done"
        onChange={(e) => setText(noBreaks(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-background px-3 py-2.5 text-base leading-snug outline-none focus:border-accent"
      />
      <button type="button" onClick={add} disabled={!text.trim()} className={`${BUTTON} shrink-0 bg-accent text-accent-contrast`}>
        Add
      </button>
    </div>
  );
}

/**
 * One to-do. Ticked, it's crossed out and fills red left to right for 3
 * seconds before it goes to Done. ⋯ (computer) or a long press (phone) opens it
 * for editing: change the text, or delete it.
 */
function TodoRow({
  item,
  wide,
  order = false,
  ticking,
  onTick,
  onChange,
}: {
  item: ListItem;
  wide: boolean;
  /** In an order list (V38): the amount and price per copy beside the text; "We have" isn't crossed out. */
  order?: boolean;
  ticking: boolean;
  onTick: (on: boolean) => void;
  onChange: (patch: ListPatch) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const done = Boolean(item.doneAt);
  const checked = done || ticking;

  const stopPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  const save = () => {
    if (editing === null || !editing.trim()) return;
    if (editing.trim() !== item.text) onChange({ edit: { id: item.id, text: editing } });
    setEditing(null);
  };

  if (editing !== null) {
    return (
      <li className="flex shrink-0 flex-col gap-2 bg-surface p-2.5">
        <FitTextarea
          aria-label="Edit to-do"
          autoFocus
          value={editing}
          onChange={(e) => setEditing(noBreaks(e.target.value))}
          onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              save();
            }
            if (e.key === "Escape") setEditing(null);
          }}
          className="min-h-11 w-full rounded-lg border border-accent bg-background px-3 py-2.5 text-base leading-snug outline-none"
        />
        <div className="flex items-center gap-2">
          <button type="button" onClick={save} disabled={!editing.trim()} className="h-10 rounded-lg bg-accent px-4 text-sm font-medium text-accent-contrast disabled:opacity-40">
            Save
          </button>
          <button type="button" onClick={() => setEditing(null)} className="h-10 rounded-lg border border-line px-4 text-sm">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onChange({ remove: { id: item.id } })}
            aria-label="Delete to-do"
            title="Delete this to-do"
            className="ml-auto flex size-10 items-center justify-center rounded-lg text-danger hover:bg-danger/10"
          >
            <TrashIcon className="size-5" />
          </button>
        </div>
      </li>
    );
  }

  return (
    <li
      className="relative flex shrink-0 items-center gap-1 overflow-hidden select-none [-webkit-touch-callout:none]"
      // The phone's long press: half a second without moving opens it for editing.
      onPointerDown={(e) => {
        if (wide || e.pointerType === "mouse" || (e.target as HTMLElement).closest("input,button")) return;
        press.current = { x: e.clientX, y: e.clientY, timer: setTimeout(() => (stopPress(), setEditing(item.text)), LONG_PRESS_MS) };
      }}
      onPointerMove={(e) => press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10 && stopPress()}
      onPointerUp={stopPress}
      onPointerCancel={stopPress}
      onContextMenu={(e) => !wide && e.preventDefault()}
    >
      {ticking && <span aria-hidden className="absolute inset-y-0 left-0 animate-fill bg-danger/20" />}
      <label className="relative flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 pl-3">
        <input type="checkbox" checked={checked} onChange={(e) => onTick(e.target.checked)} className="size-5.5 shrink-0 accent-accent" />
        <span className={`min-w-0 text-base break-words ${ticking || (done && !order) ? "text-muted line-through" : ""}`}>{item.text}</span>
      </label>
      {order && (
        <span className="relative flex shrink-0 items-center gap-1.5">
          <AmountBox item={item} onChange={onChange} />
          <span aria-hidden className="text-sm text-muted">
            ×
          </span>
          <PriceBox item={item} onChange={onChange} />
        </span>
      )}
      {wide ? (
        <button
          type="button"
          onClick={() => setEditing(item.text)}
          aria-label={`Edit ${item.text}`}
          title="Edit or delete"
          className="relative mr-1 flex size-9 shrink-0 items-center justify-center rounded-lg text-xl leading-none text-muted hover:bg-line/50 hover:text-foreground"
        >
          ⋯
        </button>
      ) : (
        <span className="w-2 shrink-0" />
      )}
    </li>
  );
}

/** Keep until a day, Don't expire, and Delete (a bin, V35.2) — on one row. */
function Keeping({ list, now, onChange }: { list: QuickList; now: number; onChange: (patch: ListPatch) => void }) {
  const today = new Date(now);
  const max = new Date(now + (KEEP_UNTIL_MAX_DAYS - 1) * 24 * 3600 * 1000);
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 text-sm">
      <label className="flex items-center gap-1.5 text-muted">
        Keep until
        <input
          type="date"
          aria-label="Keep until"
          min={dateValue(today)}
          max={dateValue(max)}
          value={list.keepUntil && !keptForever(list) ? dateValue(new Date(list.keepUntil)) : ""}
          onChange={(e) => {
            const [y, m, d] = e.target.value.split("-").map(Number);
            // The end of that day, on this device's clock.
            onChange({ keepUntil: y ? new Date(y, m - 1, d, 23, 59, 59, 999).toISOString() : null });
          }}
          className="h-9 rounded-lg border border-line bg-background px-2 text-foreground"
        />
      </label>
      {list.keepUntil && !keptForever(list) && (
        <button type="button" onClick={() => onChange({ keepUntil: null })} className="h-9 rounded-lg px-2 text-accent">
          Don&apos;t keep
        </button>
      )}
      <label className="flex h-9 cursor-pointer items-center gap-1.5 text-muted">
        <input type="checkbox" checked={keptForever(list)} onChange={(e) => onChange({ keepForever: e.target.checked })} className="size-4.5 accent-accent" />
        Don&apos;t expire
      </label>
      <label className="flex h-9 cursor-pointer items-center gap-1.5 text-muted" title="One customer's order: amounts, prices, a total, and Order finished">
        <input type="checkbox" checked={Boolean(list.isOrder)} onChange={(e) => onChange({ order: e.target.checked })} className="size-4.5 accent-accent" />
        Order list
      </label>
      <button
        type="button"
        onClick={() => onChange({ delete: true })}
        aria-label="Delete list"
        title="Delete list (it goes to Deleted lists for 30 days)"
        className="ml-auto flex size-9 shrink-0 items-center justify-center rounded-lg text-danger hover:bg-danger/10"
      >
        <TrashIcon className="size-5" />
      </button>
    </div>
  );
}

/** Deleted lists: expired or deleted, kept 30 days, each with Restore (to-dos and Done with it). */
function Deleted({ lists, onRestore }: { lists: QuickList[]; onRestore: (id: string) => void }) {
  if (lists.length === 0) return null;
  return (
    <details className="mt-4 rounded-xl border border-line">
      <summary className="cursor-pointer px-3 py-3 font-medium">Deleted lists ({lists.length})</summary>
      <ul aria-label="Deleted lists" className="flex flex-col divide-y divide-line border-t border-line">
        {lists.map((l) => {
          const { todo } = split(l);
          return (
            <li key={l.id} className="flex items-center gap-3 px-3 py-2.5 opacity-75">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{titleOf(l)}</span>
                <span className={`block truncate ${QUIET}`}>
                  {l.deletedReason === "expired" ? "Expired" : "Deleted"} {dayAndTime(l.deletedAt!)} · {counts(l)}
                  {todo.length > 0 && ` · ${todo.slice(0, 3).map((i) => i.text).join(", ")}`}
                </span>
              </span>
              <button type="button" onClick={() => onRestore(l.id)} className="h-10 shrink-0 rounded-lg border border-line bg-surface px-3 text-sm font-medium">
                Restore
              </button>
            </li>
          );
        })}
      </ul>
      <p className={`px-3 py-2 ${QUIET}`}>Kept here for 30 days, then gone for good.</p>
    </details>
  );
}

/** Moves shown sliding into place, where the browser can (and the person hasn't asked for less motion). */
function sliding(change: () => void) {
  const start = (document as Document & { startViewTransition?: (fn: () => void) => unknown }).startViewTransition;
  if (!start || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
  start.call(document, () => flushSync(change));
}

/** `lists` with `id` taken out and put back at `index`. */
function moved<T extends { id: string }>(lists: T[], id: string, index: number): T[] {
  const item = lists.find((l) => l.id === id);
  if (!item) return lists;
  const rest = lists.filter((l) => l.id !== id);
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, item);
  return rest;
}

/**
 * The computer's lists, side by side (§38): drag one by its grip and the others
 * slide aside to show where it will land; let go to put it there (Esc puts it
 * back). The grip's arrow keys move it one place at a time.
 */
function Board({ lists, onMove, render }: { lists: QuickList[]; onMove: (id: string, index: number) => void; render: (list: QuickList, grip: ReactNode) => ReactNode }) {
  const [drag, setDrag] = useState<{ id: string; index: number } | null>(null);
  const dragRef = useRef(drag);
  const grid = useRef<HTMLDivElement>(null);
  // The grip just moved by keyboard: given the focus back once, after that move is drawn.
  const refocus = useRef<string | null>(null);
  const shown = drag ? moved(lists, drag.id, drag.index) : lists;

  /** The drag as it is now — at once (a let-go right after must see it), and on screen sliding when `animate`. */
  const update = (next: { id: string; index: number } | null, animate = false) => {
    dragRef.current = next;
    if (animate) sliding(() => setDrag(next));
    else setDrag(next);
  };

  // A grip moved by keyboard keeps the focus, so the next arrow press moves it again.
  useEffect(() => {
    if (!refocus.current) return;
    grid.current?.querySelector<HTMLElement>(`[data-grip="${refocus.current}"]`)?.focus();
    refocus.current = null;
  }, [lists]);

  // The latest lists and onMove, for the page-wide drag listeners below.
  const latest = useRef({ lists, onMove });
  useEffect(() => {
    latest.current = { lists, onMove };
  });

  /*
   * While dragging, the page listens — not the grip (V37.2). Moving a list moves
   * its grip on the page, and the browser can then lose the grip's hold on the
   * pointer: the let-go went unnoticed, the list stayed marked, and the new place
   * was never saved.
   */
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const onPointerMove = (e: globalThis.PointerEvent) => {
      const now = dragRef.current;
      if (!now || !grid.current) return;
      // The list under the pointer (or, between them, the nearest) is where it would land.
      let best: { id: string; distance: number } | null = null;
      for (const el of grid.current.querySelectorAll<HTMLElement>("[data-list-id]")) {
        const r = el.getBoundingClientRect();
        const dx = e.clientX < r.left ? r.left - e.clientX : e.clientX > r.right ? e.clientX - r.right : 0;
        const dy = e.clientY < r.top ? r.top - e.clientY : e.clientY > r.bottom ? e.clientY - r.bottom : 0;
        const distance = Math.hypot(dx, dy);
        if (!best || distance < best.distance) best = { id: el.dataset.listId!, distance };
      }
      if (!best || best.id === now.id) return;
      // From the drag as it is now, not as last drawn (a slide may still be under way).
      const index = moved(latest.current.lists, now.id, now.index).findIndex((l) => l.id === best.id);
      if (index >= 0 && index !== now.index) update({ id: now.id, index }, true);
    };
    const onUp = () => {
      const now = dragRef.current;
      if (!now) return;
      update(null);
      latest.current.onMove(now.id, now.index);
    };
    const onCancel = () => update(null, true);
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
    };
  }, [dragging]);

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>, id: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    update({ id, index: lists.findIndex((l) => l.id === id) });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, id: string) => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const index = lists.findIndex((l) => l.id === id) + step;
    if (index < 0 || index >= lists.length) return;
    refocus.current = id;
    sliding(() => onMove(id, index));
  };

  return (
    <div ref={grid} className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
      {shown.map((list) => {
        const dragging = drag?.id === list.id;
        return (
          <section
            key={list.id}
            data-list-id={list.id}
            aria-label={titleOf(list)}
            style={{ viewTransitionName: `list-${list.id}` }}
            className={`flex flex-col gap-2 rounded-2xl border bg-surface p-3 ${dragging ? "border-accent shadow-xl ring-2 ring-accent/40" : "border-line"}`}
          >
            {render(
              list,
              <button
                type="button"
                data-grip={list.id}
                aria-label={`Move ${titleOf(list)}`}
                title="Drag to move this list (or use the arrow keys)"
                onPointerDown={(e) => onPointerDown(e, list.id)}
                onKeyDown={(e) => onKeyDown(e, list.id)}
                className={`flex h-11 w-7 shrink-0 touch-none items-center justify-center rounded-lg text-muted hover:bg-line/50 hover:text-foreground ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
              >
                <GripIcon className="size-5" />
              </button>,
            )}
          </section>
        );
      })}
    </div>
  );
}
