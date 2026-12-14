-- Order lists (docs/spec-corrections.md §42): a list can be one customer's
-- order — an amount and a price per book, a total (with a deal price typed
-- over it), and finished orders kept 30 days.
ALTER TABLE quick_lists ADD COLUMN is_order INTEGER NOT NULL DEFAULT 0;
-- A deal price over the computed total, in cents, or NULL.
ALTER TABLE quick_lists ADD COLUMN deal_cents INTEGER;

ALTER TABLE quick_list_items ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1;
-- Price per copy, in cents, or NULL if none given.
ALTER TABLE quick_list_items ADD COLUMN price_cents INTEGER;

-- A finished order, as it was: its books (JSON: text, quantity, price_cents,
-- had) and its total. Kept 30 days, and gone with its list.
CREATE TABLE quick_list_orders (
  id TEXT PRIMARY KEY,
  list_id TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  items TEXT NOT NULL,
  computed_cents INTEGER NOT NULL,
  deal_cents INTEGER
);

CREATE INDEX quick_list_orders_list ON quick_list_orders (list_id, finished_at);
