-- Quick lists (docs/spec-corrections.md §37): short-lived lists for trips to
-- the warehouses. The text as typed, and the text as last run (the phone's
-- checkboxes) with which of its items are ticked. Moved to Deleted lists 12
-- hours after the last change (or at the end of its Keep until day), and gone
-- for good 30 days after that.
CREATE TABLE quick_lists (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  run_text TEXT,
  run_at TEXT,
  -- Positions of the ticked items in run_text's items, as JSON.
  ticks TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  keep_until TEXT,
  deleted_at TEXT,
  -- 'expired' or 'deleted'
  deleted_reason TEXT
);

CREATE INDEX quick_lists_deleted ON quick_lists (deleted_at);
