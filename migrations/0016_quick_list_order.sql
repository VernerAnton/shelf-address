-- Lists in an order of their own (docs/spec-corrections.md §38): the same on
-- the computer (left to right) and the phone (top to bottom). Smallest first.
-- Existing lists keep the order they had — newest first.
ALTER TABLE quick_lists ADD COLUMN position REAL NOT NULL DEFAULT 0;
UPDATE quick_lists SET position = -CAST(strftime('%s', created_at) AS REAL);
