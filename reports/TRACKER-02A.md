# TRACKER-02A

## Part 1 — Expected stock since the last dip

Added one shared projection, used by the tank cards, plant-log saved comparison and existing TANK-02 difference alerts. It starts from the last saved physical quantity, adds tank receipts/decants and subtracts dispatch norm use. Split-party truck rows count once; assignments and physical corrections do not count.

The existing configured cylinder chart matches all five manufacturer figures, including the inverse. Shape calibration takes priority over a linear factor. Missing calibration, times or quantities produce a plain unavailable reason rather than a guessed figure. Existing unscoped decants retain the default-plant scope of their current flow.

Part 1: **59 focused tests passed in 7 files; build passed.** The movement test uses a real disposable PGlite schema and verifies no ledger rows change. Physical figures and Consumption calculations remain unchanged. No application database was accessed or changed.

## Part 2 — Blind entry and camera evidence

Only Owner/HMP-RMC Verify see expected figures; other users see a dip-due notice. All entry paths start blank and hide expected figures before saving. After-save comparisons are checker-only. Receipt reminder links open Receipt entries; these require a live-camera photo (no gallery input). Other photos stay optional. Photos retain their capture timestamp; save history records the authenticated user. LDO entries carry the selected plant.

Three consecutive matches within 0.5 cm create one quiet Owner-only note through the existing tank alert store, without a push or save-time warning. No new reminder schedule or TRACKER-02B work was added.

Part 2: **57 focused tests passed in 7 files; build passed.** Fixtures cover actual tracker forms, plant-log confirmation, camera capture/denial, role visibility, saved messages, native photo persistence and note deduplication. Existing Consumption fixture totals still pass. Signed-in UI was checked with component fixtures, not a signed-in browser.

## Migration and safety

Migration `0082_tank_dip_evidence.sql` was applied to **sitelog_dev and heliumdb**. Both columns are nullable JSONB, with no defaults or backfill:

```sql
BEGIN;
ALTER TABLE bitumen_dip_readings ADD COLUMN IF NOT EXISTS entry_evidence jsonb;
ALTER TABLE ldo_dip_readings ADD COLUMN IF NOT EXISTS entry_evidence jsonb;
COMMIT;
```

Dev restart passed read-only startup readiness (`ready: true`, 2,583 columns); no startup schema writer was added. Supporting changes are limited to chart settings, dip evidence schema/storage, scoped movement reads and existing tank-alert delivery. No existing operational records, stock/ledger postings or actual-consumption formulas were changed. No production database access or publish.

## Final check

Full suite ran **once** against disposable PostgreSQL with development schema only: **6,379 passed, 2 failed, 3 skipped**. All **547 discovered files** were included; no real operational rows were copied.

The two failures were old notification PATCH fixtures returning an empty array for the new existing-dip lookup. Added that fixture lookup without changing any assertions; the targeted notification file then passed **6/6**. Final coverage is **6,381 passing tests and 3 unchanged skips**, with no known failures left. The full suite was not run a second time.
