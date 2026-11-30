## Part 1 — Run type

Added Production, Trial run and Maintenance run fields. Production remains the default; a trial or maintenance form hides production-only inputs, records sections and problems, and asks for LDO only when the burner is lit. The existing one-log-per-plant-per-day rule is unchanged.

Migration: `0083_plantlog_run_type.sql`

```sql
BEGIN;
ALTER TABLE plant_shift_logs
  ADD COLUMN run_type text NOT NULL DEFAULT 'production',
  ADD COLUMN sections_run jsonb,
  ADD COLUMN burner_lit boolean NOT NULL DEFAULT false,
  ADD COLUMN problems_found text;
COMMIT;
```

Applied to sitelog_dev and heliumdb. Focused tests: 12 passed. `npm run build`: passed.

## Part 2 — Dip reminders

Trial and maintenance runs with the burner off now skip bitumen and LDO dip alerts and reminders. When the burner is lit, only LDO readings are checked. Production reminders retain their existing behavior.

Focused alert tests: 8 passed. `npm run build`: passed.

## Part 3 — Reports

Trial and maintenance dates now show run hours, checked sections, problems and (when the burner was lit) LDO used without production. They do not contribute to production MT, bitumen/LDO norms or L/MT. The report page, report index, PDF and CSV/XLSX summary carry the separate run line. Existing dispatch, equipment, dip, stock and ledger records were not changed.

Focused run/report/alert tests: 29 passed. `npm run build`: passed. Startup readiness: ready with the read-only schema check; no startup data writes.

Files changed: `shared/schema.ts`, `shared/plantRunType.ts`, `migrations/0083_plantlog_run_type.sql`, `client/src/pages/PlantShiftLog.tsx`, `client/src/components/ConfirmTankStock.tsx`, `client/src/pages/PlantMaintenance.tsx`, `client/src/pages/PlantDailyReport.tsx`, `client/src/pages/PlantDailyReports.tsx`, `server/tankDipNotifications.ts`, `server/storage.ts`, `server/plantNormActual.ts`, `server/routes.ts`, `tests/plant01ShiftLog.test.tsx`, `tests/plantRunType.test.ts`, `tests/tank02StartAlerts.test.ts`, `tests/plantNormActual.test.ts`.

Full suite: 544 passed, 3 failed, 2 skipped (548 test files; 6,388 passed, 3 failed, 3 skipped tests). The failures are outside this batch: two `perm01SupportingReads` route tests expected 400/403 but received 500, and `permission-map.test.ts` expects 32 features while the catalog has 33. Those permission tests were left unchanged.
