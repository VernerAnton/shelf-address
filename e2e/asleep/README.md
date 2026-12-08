# Asleep

Suites for parts of the app that are put to sleep (kept, not deleted). The
test runners (`run-fast.cjs`, `run.sh`) only pick up `e2e/e2e-*.cjs`, so
these don't run.

- `e2e-bookops.cjs` — BookOps, asleep since V37.4 (docs/spec-corrections.md
  §40). To wake it: move it back to `e2e/` (it reads `./lib.cjs` from there)
  along with BookOps' page (see `app/extract/bookops/page.tsx`).
