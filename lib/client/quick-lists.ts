"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { kvGet, kvSet } from "@/lib/client/kv";
import { applyPatch, inOrder, lastPosition, newList, positionFor, type ListPatch, type QuickList } from "@/lib/quick-lists-model";

/**
 * Quick lists on the device (docs/spec-corrections.md §37). Every change is
 * shown at once and queued (kept on the device, so a tick made without signal
 * at the warehouse isn't lost), then sent in order. What's on screen is the
 * server's last answer with the changes still waiting applied on top, so a
 * refresh never undoes typing or a tick that hasn't been sent yet.
 */

type Op = { kind: "create"; list: QuickList } | { kind: "patch"; id: string; patch: ListPatch };

const CACHE = "lists:cache";
const OUTBOX = "lists:outbox";
const POLL_MS = 5000;
const TYPING_MS = 700;

const onlyWords = (p: ListPatch) => Object.keys(p).every((k) => k === "title" || k === "text");

function overlay(server: QuickList[], ops: Op[]): QuickList[] {
  let all = server;
  const now = new Date().toISOString();
  for (const op of ops) {
    if (op.kind === "create") {
      if (!all.some((l) => l.id === op.list.id)) all = [op.list, ...all];
    } else {
      all = all.map((l) => {
        if (l.id !== op.id) return l;
        try {
          return applyPatch(l, op.patch, now);
        } catch {
          return l;
        }
      });
    }
  }
  return all;
}

export function useQuickLists() {
  const [server, setServer] = useState<QuickList[] | null>(null);
  const [ops, setOps] = useState<Op[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const outbox = useRef<Op[]>([]);
  const sending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A refresh that started before a change was saved would bring back the list as it was.
  const saves = useRef(0);

  const keep = (next: Op[]) => {
    outbox.current = next;
    setOps(next);
    void kvSet(OUTBOX, next).catch(() => {});
  };

  const take = useCallback((list: QuickList) => {
    setServer((all) => {
      const next = all ? (all.some((l) => l.id === list.id) ? all.map((l) => (l.id === list.id ? list : l)) : [list, ...all]) : [list];
      void kvSet(CACHE, next).catch(() => {});
      return next;
    });
  }, []);

  const refresh = useCallback(async () => {
    const started = saves.current;
    try {
      const response = await fetch("/api/lists", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const body = (await response.json()) as { lists: QuickList[]; deleted: QuickList[] };
      setOffline(false);
      if (saves.current !== started || sending.current) return;
      const all = [...body.lists, ...body.deleted];
      setServer(all);
      void kvSet(CACHE, all).catch(() => {});
    } catch {
      setOffline(true);
    }
  }, []);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (sending.current) return;
    sending.current = true;
    try {
      while (outbox.current.length) {
        const op = outbox.current[0];
        let response: Response;
        try {
          response =
            op.kind === "create"
              ? await fetch("/api/lists", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ id: op.list.id, title: op.list.title, position: op.list.position }),
                })
              : await fetch(`/api/lists/${op.id}`, {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify(op.patch),
                });
        } catch {
          setOffline(true);
          timer.current = setTimeout(() => void flush(), POLL_MS);
          return;
        }
        const body = (await response.json().catch(() => null)) as { list?: QuickList; error?: string; permanent?: boolean } | null;
        if (!response.ok && !body?.permanent) {
          timer.current = setTimeout(() => void flush(), POLL_MS);
          return;
        }
        setOffline(false);
        saves.current++;
        if (body?.list) take(body.list);
        else if (body?.error) setProblem(body.error);
        keep(outbox.current.slice(1));
      }
    } finally {
      sending.current = false;
    }
    if (outbox.current.length === 0) void refresh();
  }, [take, refresh]);

  /** Queues a change and shows it at once; typing is sent once it pauses. */
  const send = useCallback(
    (op: Op) => {
      setProblem(null);
      const queue = [...outbox.current];
      const last = queue[queue.length - 1];
      // Keystrokes in a row become one change — unless that one is already on its way.
      const merge =
        op.kind === "patch" &&
        last?.kind === "patch" &&
        last.id === op.id &&
        onlyWords(op.patch) &&
        onlyWords(last.patch) &&
        !(sending.current && queue.length === 1);
      if (merge) queue[queue.length - 1] = { ...last, patch: { ...last.patch, ...op.patch } };
      else queue.push(op);
      keep(queue);
      const typing = op.kind === "patch" && onlyWords(op.patch);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), typing ? TYPING_MS : 0);
    },
    [flush],
  );

  // What the device had last time, at once; then the server's.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [cached, waiting] = await Promise.all([kvGet<QuickList[]>(CACHE).catch(() => undefined), kvGet<Op[]>(OUTBOX).catch(() => undefined)]);
      if (!alive) return;
      // Lists kept on this device by an earlier version lack later fields: to-dos (V37), orders (V38).
      if (cached)
        setServer(
          (s) =>
            s ??
            cached.map((l) => ({
              ...l,
              items: (l.items ?? []).map((i) => ({ ...i, quantity: i.quantity ?? 1, priceCents: i.priceCents ?? null })),
              isOrder: l.isOrder ?? false,
              dealCents: l.dealCents ?? null,
              pastOrders: l.pastOrders ?? [],
            })),
        );
      if (waiting?.length) {
        keep([...waiting, ...outbox.current]);
        void flush();
      }
      await refresh();
      if (alive) setServer((s) => s ?? []);
    })();
    const poll = setInterval(() => {
      if (document.visibilityState === "visible" && outbox.current.length === 0) void refresh();
    }, POLL_MS);
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      if (outbox.current.length) void flush();
      else void refresh();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      alive = false;
      clearInterval(poll);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  }, []);

  const all = useMemo(() => (server ? overlay(server, ops) : null), [server, ops]);
  const lists = inOrder((all ?? []).filter((l) => !l.deletedAt));

  return {
    loaded: all !== null,
    /** In their order (V36): left to right on the computer, top to bottom on the phone. */
    lists,
    deleted: (all ?? []).filter((l) => l.deletedAt).sort((a, b) => (a.deletedAt! < b.deletedAt! ? 1 : -1)),
    waiting: ops.length,
    /** Lists with changes not yet on the server. */
    pending: new Set(ops.map((op) => (op.kind === "create" ? op.list.id : op.id))),
    offline,
    problem,
    /** A new list, last in the order (V37.5). */
    create: (title = ""): string => {
      const id = crypto.randomUUID();
      send({ kind: "create", list: newList(id, new Date().toISOString(), title, lastPosition(lists)) });
      return id;
    },
    /** Back from Deleted lists, last in the order (V37.5). */
    restore: (id: string) => send({ kind: "patch", id, patch: { restore: true, position: lastPosition(lists) } }),
    /** Moves a list to `index` in the order (V36). */
    move: (id: string, index: number) => {
      const from = lists.findIndex((l) => l.id === id);
      if (from < 0 || from === index) return;
      send({ kind: "patch", id, patch: { position: positionFor(lists, id, index) } });
    },
    change: (id: string, patch: ListPatch) => send({ kind: "patch", id, patch }),
  };
}
