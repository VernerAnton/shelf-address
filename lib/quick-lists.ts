import { getDb } from "@/lib/cloudflare";
import {
  applyPatch,
  carryTicks,
  DELETED_KEEP_DAYS,
  DONE_KEEP_DAYS,
  expiresAt,
  lastPosition,
  inOrder,
  itemsOf,
  ListError,
  newList,
  oneLine,
  type ListItem,
  type ListPatch,
  type QuickList,
} from "@/lib/quick-lists-model";

/**
 * Quick lists on the server (docs/spec-corrections.md §37–§39); the rules are
 * in lib/quick-lists-model.ts. Each request first moves lists whose time is up
 * to Deleted lists, removes those deleted over 30 days ago (their to-dos with
 * them) and Done to-dos older than 3 days, and turns any list from before
 * V37 into to-dos.
 */

type Row = {
  id: string;
  title: string;
  text: string;
  run_text: string | null;
  ticks: string;
  created_at: string;
  updated_at: string;
  keep_until: string | null;
  deleted_at: string | null;
  deleted_reason: "expired" | "deleted" | null;
  position: number | null;
};
type ItemRow = { id: string; list_id: string; text: string; position: number; created_at: string; done_at: string | null };

const itemFrom = (r: ItemRow): ListItem => ({ id: r.id, text: r.text, position: r.position, createdAt: r.created_at, doneAt: r.done_at });
const fromRow = (r: Row, items: ListItem[]): QuickList => ({
  id: r.id,
  title: r.title,
  items,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  keepUntil: r.keep_until,
  deletedAt: r.deleted_at,
  deletedReason: r.deleted_reason,
  position: r.position ?? 0,
});

const ID = /^[A-Za-z0-9-]{8,64}$/;
const DAY = 24 * 3600 * 1000;

/**
 * A list from before V37 becomes to-dos, and its text is emptied. The phone's
 * checklist (run_text) and the text box could differ — the text emptied or
 * changed after Run — so both count: the to-dos are the text box's lines (or,
 * if it was empty, the checklist's), less any ticked on the phone; Done is
 * every line ticked on the phone. (V37's first conversion read only the text
 * box; the lines it missed were put back by hand from the backup.)
 */
async function convertOldLists(now: Date) {
  const db = await getDb();
  const { results } = await db
    .prepare("SELECT id, text, run_text, ticks FROM quick_lists WHERE text != '' OR run_text IS NOT NULL")
    .all<{ id: string; text: string; run_text: string | null; ticks: string }>();
  for (const old of results) {
    const typed = itemsOf(old.text).map(oneLine).filter(Boolean);
    const shown = itemsOf(old.run_text ?? "").map(oneLine).filter(Boolean);
    let ticks: number[] = [];
    try {
      const t = JSON.parse(old.ticks);
      if (Array.isArray(t)) ticks = t.filter((n) => Number.isInteger(n) && n >= 0 && n < shown.length);
    } catch {
      // no ticks, then
    }
    const base = typed.length ? typed : shown;
    const tickedInBase = new Set(carryTicks(shown, ticks, base));
    const todo = base.filter((_, i) => !tickedInBase.has(i));
    const done = ticks.map((i) => shown[i]);
    const at = now.toISOString();
    const add = (text: string, i: number, doneAt: string | null) =>
      db
        .prepare("INSERT INTO quick_list_items (id, list_id, text, position, created_at, done_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), old.id, text, i, at, doneAt);
    await db.batch([
      ...todo.map((text, i) => add(text, i, null)),
      ...done.map((text, i) => add(text, todo.length + i, at)),
      db.prepare("UPDATE quick_lists SET text = '', run_text = NULL, run_at = NULL, ticks = '[]' WHERE id = ?").bind(old.id),
    ]);
  }
}

/** Time's up: to Deleted lists (dated when it ran out); deleted 30 days ago: gone, to-dos too; done 3 days ago: gone. */
async function sweep(now: Date) {
  const db = await getDb();
  await convertOldLists(now);
  const { results } = await db
    .prepare("SELECT id, updated_at, keep_until FROM quick_lists WHERE deleted_at IS NULL AND updated_at < ?")
    .bind(new Date(now.getTime() - 12 * 3600 * 1000).toISOString())
    .all<{ id: string; updated_at: string; keep_until: string | null }>();
  const due = results
    .map((r) => ({ id: r.id, at: expiresAt({ updatedAt: r.updated_at, keepUntil: r.keep_until }) }))
    .filter((r) => r.at <= now.toISOString());
  const cutoff = new Date(now.getTime() - DELETED_KEEP_DAYS * DAY).toISOString();
  await db.batch([
    ...due.map((r) =>
      db.prepare("UPDATE quick_lists SET deleted_at = ?, deleted_reason = 'expired' WHERE id = ? AND deleted_at IS NULL").bind(r.at, r.id),
    ),
    db.prepare("DELETE FROM quick_list_items WHERE list_id IN (SELECT id FROM quick_lists WHERE deleted_at IS NOT NULL AND deleted_at < ?)").bind(cutoff),
    db.prepare("DELETE FROM quick_lists WHERE deleted_at IS NOT NULL AND deleted_at < ?").bind(cutoff),
    db.prepare("DELETE FROM quick_list_items WHERE done_at IS NOT NULL AND done_at < ?").bind(new Date(now.getTime() - DONE_KEEP_DAYS * DAY).toISOString()),
  ]);
}

/** Every list: those in use (in their order) and Deleted lists (most recently deleted first). */
export async function allLists(): Promise<{ lists: QuickList[]; deleted: QuickList[] }> {
  await sweep(new Date());
  const db = await getDb();
  const [lists, items] = await Promise.all([
    db.prepare("SELECT * FROM quick_lists").all<Row>(),
    db.prepare("SELECT * FROM quick_list_items").all<ItemRow>(),
  ]);
  const byList = new Map<string, ListItem[]>();
  for (const r of items.results) byList.set(r.list_id, [...(byList.get(r.list_id) ?? []), itemFrom(r)]);
  const all = lists.results.map((r) => fromRow(r, byList.get(r.id) ?? []));
  return {
    lists: inOrder(all.filter((l) => !l.deletedAt)),
    deleted: all.filter((l) => l.deletedAt).sort((a, b) => (b.deletedAt! < a.deletedAt! ? -1 : 1)),
  };
}

async function getList(id: string): Promise<QuickList | null> {
  const db = await getDb();
  const row = await db.prepare("SELECT * FROM quick_lists WHERE id = ?").bind(id).first<Row>();
  if (!row) return null;
  const { results } = await db.prepare("SELECT * FROM quick_list_items WHERE list_id = ?").bind(id).all<ItemRow>();
  return fromRow(row, results.map(itemFrom));
}

/**
 * A new list. The id is made on the device, so sending it twice (no signal,
 * retried) makes one list. It goes last (V37.5; first before): at the place the
 * device gave it — what it showed — or else after every list.
 */
export async function createList(id: unknown, title: unknown, position?: unknown): Promise<QuickList> {
  if (typeof id !== "string" || !ID.test(id)) throw new ListError("Missing list id.");
  const db = await getDb();
  let at = typeof position === "number" && Number.isFinite(position) ? position : null;
  if (at === null) {
    const { results } = await db.prepare("SELECT position FROM quick_lists WHERE deleted_at IS NULL").all<{ position: number }>();
    at = lastPosition(results);
  }
  const list = newList(id, new Date().toISOString(), typeof title === "string" ? title : "", at);
  await db
    .prepare("INSERT OR IGNORE INTO quick_lists (id, title, text, ticks, created_at, updated_at, position) VALUES (?, ?, '', '[]', ?, ?, ?)")
    .bind(list.id, list.title, list.createdAt, list.updatedAt, list.position)
    .run();
  return (await getList(id))!;
}

/** One change (lib/quick-lists-model.ts applyPatch); only the to-dos it touched are written. */
export async function changeList(id: string, patch: ListPatch): Promise<QuickList> {
  await sweep(new Date());
  const list = await getList(id);
  if (!list) throw new ListError("This list no longer exists.", 404);
  const next = applyPatch(list, patch, new Date().toISOString());
  const db = await getDb();
  const before = new Map(list.items.map((i) => [i.id, i]));
  const after = new Map(next.items.map((i) => [i.id, i]));
  const writes = [
    db
      .prepare("UPDATE quick_lists SET title = ?, updated_at = ?, keep_until = ?, deleted_at = ?, deleted_reason = ?, position = ? WHERE id = ?")
      .bind(next.title, next.updatedAt, next.keepUntil, next.deletedAt, next.deletedReason, next.position, id),
    ...[...after.values()]
      .filter((i) => before.get(i.id) !== i)
      .map((i) =>
        db
          .prepare("INSERT OR REPLACE INTO quick_list_items (id, list_id, text, position, created_at, done_at) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(i.id, id, i.text, i.position, i.createdAt, i.doneAt),
      ),
    ...[...before.keys()].filter((k) => !after.has(k)).map((k) => db.prepare("DELETE FROM quick_list_items WHERE id = ? AND list_id = ?").bind(k, id)),
  ];
  await db.batch(writes);
  return next;
}

const idOf = (v: unknown) => (typeof v === "string" && ID.test(v) ? v : null);

/** Only the fields a patch may carry, of the right kinds. */
export function patchFrom(body: Record<string, unknown>): ListPatch {
  const patch: ListPatch = {};
  if (typeof body.title === "string") patch.title = body.title;
  if (body.keepUntil === null || typeof body.keepUntil === "string") patch.keepUntil = body.keepUntil;
  if (typeof body.keepForever === "boolean") patch.keepForever = body.keepForever;
  if (body.delete === true) patch.delete = true;
  if (body.restore === true) patch.restore = true;
  if (typeof body.position === "number") patch.position = body.position;
  const item = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);
  const add = item(body.add);
  if (add && idOf(add.id) && typeof add.text === "string") patch.add = { id: idOf(add.id)!, text: add.text };
  const edit = item(body.edit);
  if (edit && idOf(edit.id) && typeof edit.text === "string") patch.edit = { id: idOf(edit.id)!, text: edit.text };
  const done = item(body.done);
  if (done && idOf(done.id) && typeof done.done === "boolean") patch.done = { id: idOf(done.id)!, done: done.done };
  const remove = item(body.remove);
  if (remove && idOf(remove.id)) patch.remove = { id: idOf(remove.id)! };
  return patch;
}
