# BATCH-B — Simpler plant shift log

## Changes

- New Log now opens directly on the form.
- Reordered the day fields, made opening and closing dip rows compact, and moved the dryer tank selection after the opening dips.
- Kept the opening photo and dip-save flow. Expected differences appear only after saving and only for Owner/Verify users; empty dips do not block saving while settings load.
- Folded Stops, Manpower, Bitumen temperatures, and Weather into closed sections with counts. Boiler readings and its switch are under “Boiler meter (if working)”.
- Replaced the separate norm, LDO, and reconciliation cards with one Day summary. Heating sessions are a compact list with Add / Edit sessions. Trial and Maintenance keep their short form.
- Kept the existing shift-log save/close rules, calculations, and daily report link. No schema, data, permission, or other-page changes.

## Verification

- Focused: `npx vitest run tests/plant01ShiftLog.test.tsx` — 15 passed.
- Build: `npm run build` — passed.
- Full suite: `npm test` — 547 test files passed, 2 skipped; 6,436 tests passed, 3 skipped; 0 failures.
- No screenshot or browser checks were run, as requested.
- Not published.
