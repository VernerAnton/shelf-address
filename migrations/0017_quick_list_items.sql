-- Lists become to-do lists (docs/spec-corrections.md §39): each thing to
-- fetch is its own row, ticked off into its list's Done (done_at), where it
-- stays 30 days — or until its list is gone. Existing lists' text is turned
-- into to-dos by the server on first use (lib/quick-lists.ts), which then
-- empties text, run_text and ticks; they're no longer used.
CREATE TABLE quick_list_items (
  id TEXT PRIMARY KEY,
  list_id TEXT NOT NULL,
  text TEXT NOT NULL,
  position REAL NOT NULL,
  created_at TEXT NOT NULL,
  done_at TEXT
);

CREATE INDEX quick_list_items_list ON quick_list_items (list_id);
