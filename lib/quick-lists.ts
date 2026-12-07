import { getDb } from "@/lib/cloudflare";
import { applyPatch, DELETED_KEEP_DAYS, expiresAt, firstPosition, inOrder, ListError, newList, type ListPatch, type QuickList } from "@/lib/quick-lists-model";

/**
 * Quick lists on the server (docs/spec-corrections.md §37); the rules are in
 * lib/quick-lists-model.ts. Each request first moves lists whose time is up
 * to Deleted lists, and removes those deleted over 30 days ago.
 */

type Row = {
  id: string;
  title: string;
  text: string;
  run_text: string | null;
  run_at: string | null;
  ticks: string;
  created_at: string;
  updated_at: string;
  keep_until: string | null;
  deleted_at: string | null;
  deleted_reason: "expired" | "deleted" | null;
  position: number | null;
};

const fromRow = (r: Row): QuickList => ({
  id: r.id,
  title: r.title,
  text: r.text,
  runText: r.run_text,
  runAt: r.run_at,
  ticks: (() => {
    try {
      const t = JSON.parse(r.ticks);
      return Array.isArray(t) ? t.filter((n) => Number.isInteger(n)) : [];
    } catch {
      return [];
    }
  })(),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  keepUntil: r.keep_until,
  deletedAt: r.deleted_at,
  deletedReason: r.deleted_reason,
  position: r.position ?? 0,
});

const ID = /^[A-Za-z0-9-]{8,64}$/;

/** Time's up: to Deleted lists (dated when it ran out); and deleted 30 days ago: gone. */
async function sweep(now: Date) {
  const db = await getDb();
  const { results } = await db
    .prepare("SELECT id, updated_at, keep_until FROM quick_lists WHERE deleted_at IS NULL AND updated_at < ?")
    .bind(new Date(now.getTime() - 12 * 3600 * 1000).toISOString())
    .all<{ id: string; updated_at: string; keep_until: string | null }>();
  const due = results
    .map((r) => ({ id: r.id, at: expiresAt({ updatedAt: r.updated_at, keepUntil: r.keep_until }) }))
    .filter((r) => r.at <= now.toISOString());
  const cutoff = new Date(now.getTime() - DELETED_KEEP_DAYS * 24 * 3600 * 1000).toISOString();
  await db.batch([
    ...due.map((r) =>
      db.prepare("UPDATE quick_lists SET deleted_at = ?, deleted_reason = 'expired' WHERE id = ? AND deleted_at IS NULL").bind(r.at, r.id),
    ),
    db.prepare("DELETE FROM quick_lists WHERE deleted_at IS NOT NULL AND deleted_at < ?").bind(cutoff),
  ]);
}

/** Every list: those in use (newest first) and Deleted lists (most recently deleted first). */
export async function allLists(): Promise<{ lists: QuickList[]; deleted: QuickList[] }> {
  await sweep(new Date());
  const { results } = await (await getDb()).prepare("SELECT * FROM quick_lists").all<Row>();
  const all = results.map(fromRow);
  return {
    lists: inOrder(all.filter((l) => !l.deletedAt)),
    deleted: all.filter((l) => l.deletedAt).sort((a, b) => (b.deletedAt! < a.deletedAt! ? -1 : 1)),
  };
}

async function getList(id: string): Promise<QuickList | null> {
  const row = await (await getDb()).prepare("SELECT * FROM quick_lists WHERE id = ?").bind(id).first<Row>();
  return row ? fromRow(row) : null;
}

/**
 * A new list. The id is made on the device, so sending it twice (no signal,
 * retried) makes one list. It goes first (V36): at the place the device gave
 * it — what it showed — or else before every list.
 */
export async function createList(id: unknown, title: unknown, text: unknown, position?: unknown): Promise<QuickList> {
  if (typeof id !== "string" || !ID.test(id)) throw new ListError("Missing list id.");
  const db = await getDb();
  let at = typeof position === "number" && Number.isFinite(position) ? position : null;
  if (at === null) {
    const { results } = await db.prepare("SELECT position FROM quick_lists WHERE deleted_at IS NULL").all<{ position: number }>();
    at = firstPosition(results);
  }
  const list = newList(id, new Date().toISOString(), typeof title === "string" ? title : "", typeof text === "string" ? text : "", at);
  await db
    .prepare("INSERT OR IGNORE INTO quick_lists (id, title, text, ticks, created_at, updated_at, position) VALUES (?, ?, ?, '[]', ?, ?, ?)")
    .bind(list.id, list.title, list.text, list.createdAt, list.updatedAt, list.position)
    .run();
  return (await getList(id))!;
}

/** One change (lib/quick-lists-model.ts applyPatch). */
export async function changeList(id: string, patch: ListPatch): Promise<QuickList> {
  await sweep(new Date());
  const list = await getList(id);
  if (!list) throw new ListError("This list no longer exists.", 404);
  const next = applyPatch(list, patch, new Date().toISOString());
  await (await getDb())
    .prepare(
      `UPDATE quick_lists SET title = ?, text = ?, run_text = ?, run_at = ?, ticks = ?, updated_at = ?,
         keep_until = ?, deleted_at = ?, deleted_reason = ?, position = ? WHERE id = ?`,
    )
    .bind(next.title, next.text, next.runText, next.runAt, JSON.stringify(next.ticks), next.updatedAt, next.keepUntil, next.deletedAt, next.deletedReason, next.position, id)
    .run();
  return next;
}

/** Only the fields a patch may carry, of the right kinds. */
export function patchFrom(body: Record<string, unknown>): ListPatch {
  const patch: ListPatch = {};
  if (typeof body.title === "string") patch.title = body.title;
  if (typeof body.text === "string") patch.text = body.text;
  if (body.keepUntil === null || typeof body.keepUntil === "string") patch.keepUntil = body.keepUntil;
  if (typeof body.keepForever === "boolean") patch.keepForever = body.keepForever;
  if (body.run === true) patch.run = true;
  if (body.delete === true) patch.delete = true;
  if (body.restore === true) patch.restore = true;
  if (typeof body.position === "number") patch.position = body.position;
  const tick = body.tick as Record<string, unknown> | undefined;
  if (tick && typeof tick === "object" && typeof tick.runAt === "string" && typeof tick.index === "number" && typeof tick.checked === "boolean") {
    patch.tick = { runAt: tick.runAt, index: tick.index, checked: tick.checked };
  }
  return patch;
}
