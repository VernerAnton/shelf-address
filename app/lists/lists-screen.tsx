"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { useQuickLists } from "@/lib/client/quick-lists";
import { TrashIcon } from "@/components/icons";
import { expiresAt, itemsOf, KEEP_UNTIL_MAX_DAYS, keptForever, runState, type ListPatch, type QuickList } from "@/lib/quick-lists-model";

/**
 * Lists (docs/spec-corrections.md §37), in Sections: quick lists for trips to
 * the warehouses.
 *
 * Computer: the lists side by side, each a title and a text box, with Run at
 * the bottom. Run sends the list to the phone as checkboxes; the computer's
 * view stays the same, apart from a note saying whether the phone has the
 * latest (edit after Run, and Run again to update the phone).
 *
 * Phone: all the lists; open one to tick it off. A list that hasn't been run
 * shows the same text box as the computer (Run is there too). Edit, where Run
 * was, opens the text box again; Run puts the checkboxes back.
 *
 * A list goes to Deleted lists 12 hours after its last change, unless "Keep
 * until" says a later day; Deleted lists keeps it 30 days, with Restore.
 */

const WIDE = "(min-width: 768px)";
const subscribeWide = (onChange: () => void) => {
  const query = matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const dayAndTime = (iso: string) => `${day(iso)} ${new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
/** The device's own calendar day of an instant, as a date field wants it. */
const dateValue = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const titleOf = (l: QuickList) => l.title.trim() || "Untitled list";

function timeLeft(list: QuickList, now: number): string {
  if (keptForever(list)) return "Doesn't expire";
  const until = expiresAt(list);
  if (list.keepUntil && list.keepUntil === until) return `Kept until ${day(until)}`;
  const minutes = Math.max(0, Math.round((Date.parse(until) - now) / 60000));
  if (minutes >= 60) return `Deleted in ${Math.floor(minutes / 60)} h`;
  return minutes > 0 ? `Deleted in ${minutes} min` : "Being deleted";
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

const BUTTON = "h-11 rounded-xl px-4 font-medium disabled:opacity-40";
const QUIET = "text-sm text-muted";

export function ListsScreen() {
  const wide = useSyncExternalStore(subscribeWide, () => matchMedia(WIDE).matches, () => null);
  const store = useQuickLists();
  const now = useNow();
  const params = useSearchParams();
  const openId = params.get("list");
  const [focusId, setFocusId] = useState<string | null>(null);
  const openedHere = useRef(false);

  const titles = [...new Set([...store.lists, ...store.deleted].map((l) => l.title.trim()).filter(Boolean))].slice(0, 8);

  const open = (id: string) => {
    openedHere.current = true;
    window.history.pushState(null, "", `?list=${encodeURIComponent(id)}`);
  };
  const back = () => {
    if (openedHere.current) {
      openedHere.current = false;
      window.history.back();
    } else window.history.replaceState(null, "", "/lists");
  };
  const add = () => {
    const id = store.create();
    setFocusId(id);
    if (!wide) open(id);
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

  // Phone, one list open.
  const opened = !wide && openId ? store.lists.find((l) => l.id === openId) : undefined;
  if (!wide && openId) {
    return (
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3 px-4 pt-4 pb-6">
        {titleList}
        <button type="button" onClick={back} className="flex h-11 items-center gap-1 self-start pr-3 text-accent" aria-label="All lists">
          <span aria-hidden className="text-2xl leading-none">
            ←
          </span>
          All lists
        </button>
        {opened ? (
          <PhoneList key={opened.id} list={opened} now={now} pending={store.pending.has(opened.id)} autoFocus={focusId === opened.id} onChange={(p) => store.change(opened.id, p)} />
        ) : (
          <p className={QUIET}>This list isn&apos;t here any more — it may have been deleted. Deleted lists are under All lists.</p>
        )}
        {status}
      </main>
    );
  }

  return (
    <main className={`mx-auto flex w-full flex-1 flex-col gap-4 px-4 pt-6 pb-6 ${wide ? "max-w-[96rem]" : "max-w-md"}`}>
      {titleList}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Lists</h1>
        <button type="button" onClick={add} className={`${BUTTON} bg-accent text-accent-contrast`}>
          + New list
        </button>
      </div>
      {status}

      {store.lists.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line p-6 text-center text-muted">
          <p className="font-medium text-foreground">No lists</p>
          <p className="mt-1 text-sm">Make one for a trip to a warehouse: paste what to fetch, one per line. Lists go away by themselves 12 hours after they were last used.</p>
        </div>
      ) : wide ? (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {store.lists.map((list) => (
            <section key={list.id} aria-label={titleOf(list)} className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-3">
              <ListEditor list={list} now={now} pending={store.pending.has(list.id)} autoFocus={focusId === list.id} onChange={(p) => store.change(list.id, p)} tall />
            </section>
          ))}
        </div>
      ) : (
        <ul aria-label="Lists" className="flex flex-col gap-2">
          {store.lists.map((list) => {
            const items = list.runText === null ? itemsOf(list.text) : itemsOf(list.runText);
            const left = list.runText === null ? null : items.length - list.ticks.length;
            return (
              <li key={list.id}>
                <button type="button" onClick={() => open(list.id)} className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface p-3 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{titleOf(list)}</span>
                    <span className={`block ${QUIET}`}>
                      {left === null ? `Not run yet · ${items.length} ${items.length === 1 ? "line" : "lines"}` : left === 0 ? "All ticked ✓" : `${left} of ${items.length} left`} · {timeLeft(list, now)}
                    </span>
                  </span>
                  <span aria-hidden className="text-muted">
                    ›
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Deleted lists={store.deleted} onRestore={(id) => store.change(id, { restore: true })} />
    </main>
  );
}

/** Title, text box, Run, and the list's keeping. The whole of a list on the computer; on the phone, a list not yet run (or being edited). */
function ListEditor({
  list,
  now,
  pending,
  onChange,
  autoFocus,
  tall = false,
  onRun,
  extra,
}: {
  list: QuickList;
  now: number;
  /** Changes of this list not on the server yet. */
  pending: boolean;
  onChange: (patch: ListPatch) => void;
  autoFocus?: boolean;
  tall?: boolean;
  onRun?: () => void;
  extra?: React.ReactNode;
}) {
  const state = runState(list);
  const ticked = list.runText === null ? 0 : list.ticks.length;
  const runItems = list.runText === null ? 0 : itemsOf(list.runText).length;
  // Run answers on the button itself (V35.1): "Sending…" at once, then green "✓ Sent to the phone"
  // once the server has it (without signal it stays "Sending…" until it does).
  const [ran, setRan] = useState(false);
  const sent = ran && !pending;
  useEffect(() => {
    if (!sent) return;
    const t = setTimeout(() => setRan(false), 2200);
    return () => clearTimeout(t);
  }, [sent]);
  return (
    <>
      <input
        aria-label="Title"
        list="list-titles"
        value={list.title}
        placeholder="Title, e.g. the warehouse"
        autoFocus={autoFocus}
        autoComplete="off"
        onChange={(e) => onChange({ title: e.target.value })}
        className="h-11 w-full rounded-xl border border-line bg-background px-3 text-lg font-semibold outline-none focus:border-accent"
      />
      <textarea
        aria-label="List"
        value={list.text}
        placeholder={"Paste or type here — one thing per line.\nRun turns the lines into checkboxes on the phone."}
        onChange={(e) => onChange({ text: e.target.value })}
        className={`w-full resize-y rounded-xl border border-line bg-background p-3 text-base leading-relaxed outline-none focus:border-accent ${tall ? "h-[max(16rem,calc(100dvh-27rem))]" : "h-[45dvh]"}`}
      />
      <div className={`flex flex-wrap justify-between gap-x-3 ${QUIET}`}>
        <p aria-label="On the phone">
          {state === "not-run"
            ? "Not run yet — the phone shows it as text."
            : state === "on-phone"
              ? `On the phone as checkboxes ✓${runItems ? ` · ${ticked} of ${runItems} ticked` : ""}`
              : `Changed since Run — press Run again to update the phone.${runItems ? ` ${ticked} of ${runItems} ticked.` : ""}`}
        </p>
        <TimeLeft list={list} now={now} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            onChange({ run: true });
            setRan(true);
            onRun?.();
          }}
          className={`${BUTTON} min-w-28 flex-1 transition-colors ${sent ? "animate-pop bg-isbn text-isbn-contrast" : "bg-accent text-accent-contrast"}`}
        >
          {ran ? (sent ? "✓ Sent to the phone" : "Sending…") : state === "changed" ? "Run again" : "Run"}
        </button>
        {extra}
      </div>
      <Keeping list={list} now={now} onChange={onChange} />
    </>
  );
}

/** "Deleted in 11 h" / "Doesn't expire": beside the list's status line (V35.2, to keep the row below on one line). */
function TimeLeft({ list, now }: { list: QuickList; now: number }) {
  return <span aria-label="Kept for">{timeLeft(list, now)}</span>;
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

/** One list on the phone: checkboxes once it's run, the text box until then (and while editing). */
function PhoneList({ list, now, pending, onChange, autoFocus }: { list: QuickList; now: number; pending: boolean; onChange: (patch: ListPatch) => void; autoFocus: boolean }) {
  const [editing, setEditing] = useState(false);
  if (list.runText === null || editing) {
    return (
      <ListEditor
        list={list}
        now={now}
        pending={pending}
        autoFocus={autoFocus}
        onChange={onChange}
        onRun={() => setEditing(false)}
        extra={
          editing && (
            <button type="button" onClick={() => setEditing(false)} className={`${BUTTON} border border-line bg-surface`}>
              Back to checklist
            </button>
          )
        }
      />
    );
  }
  const items = itemsOf(list.runText);
  const ticked = new Set(list.ticks);
  const left = items.length - list.ticks.length;
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">{titleOf(list)}</h1>
      <div className={`flex flex-wrap justify-between gap-x-3 ${QUIET}`}>
        <p aria-label="Progress">
          {items.length === 0 ? "Nothing on the list." : left === 0 ? `All ${items.length} ticked ✓` : `${left} of ${items.length} left`}
          {runState(list) === "changed" && " · changed on the computer since — Run there (or Edit here) to update"}
        </p>
        <TimeLeft list={list} now={now} />
      </div>
      <ul aria-label="Checklist" className="flex flex-col divide-y divide-line rounded-2xl border border-line bg-surface">
        {items.map((item, i) => {
          const done = ticked.has(i);
          return (
            <li key={i}>
              <label className="flex min-h-13 cursor-pointer items-center gap-3 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={done}
                  onChange={(e) => onChange({ tick: { runAt: list.runAt!, index: i, checked: e.target.checked } })}
                  className="size-6 shrink-0 accent-accent"
                />
                <span className={`text-base ${done ? "text-muted line-through" : ""}`}>{item}</span>
              </label>
            </li>
          );
        })}
      </ul>
      <button type="button" onClick={() => setEditing(true)} className={`${BUTTON} border border-line bg-surface`}>
        Edit
      </button>
      <Keeping list={list} now={now} onChange={onChange} />
    </>
  );
}

/** Deleted lists: expired or deleted, kept 30 days, each with Restore. */
function Deleted({ lists, onRestore }: { lists: QuickList[]; onRestore: (id: string) => void }) {
  if (lists.length === 0) return null;
  return (
    <details className="mt-4 rounded-xl border border-line">
      <summary className="cursor-pointer px-3 py-3 font-medium">Deleted lists ({lists.length})</summary>
      <ul aria-label="Deleted lists" className="flex flex-col divide-y divide-line border-t border-line">
        {lists.map((l) => {
          const items = itemsOf(l.runText ?? l.text);
          return (
            <li key={l.id} className="flex items-center gap-3 px-3 py-2.5 opacity-75">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{titleOf(l)}</span>
                <span className={`block truncate ${QUIET}`}>
                  {l.deletedReason === "expired" ? "Expired" : "Deleted"} {dayAndTime(l.deletedAt!)} · {items.length} {items.length === 1 ? "line" : "lines"}
                  {items.length > 0 && ` · ${items.slice(0, 3).join(", ")}`}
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
