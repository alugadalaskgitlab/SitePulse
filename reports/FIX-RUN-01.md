# FIX-RUN-01

- Trial and maintenance logs with Burner = No now ignore any saved dryer tank: no tank field or prompt, tank filters and mismatch warnings exclude them, and the run-type check assigns no LDO tank use. With Burner = Yes, the operator must choose Tank 1 or Tank 2 before saving.
- Diesel requirement create and edit validate the request before storage access. Empty or invalid bodies return HTTP 400 with a plain message; valid saves are unchanged.
- Updated the permission-map test's stale feature count from 32 to 33.
- Fixed `/api/purchase-indents/items/:itemId/link-receipt`: it referenced an undefined `isProductionRun`, causing requests to fail with 500. The existing permission check now runs after the required receipt ID check; permissions for valid requests are unchanged.
- Files changed: `client/src/pages/PlantShiftLog.tsx`, `server/routes.ts`, `tests/plant01ShiftLog.test.tsx`, `tests/plantRunType.test.ts`, `tests/perm01SupportingReads.test.ts`, `tests/permission-map.test.ts`, and this report.
- Focused tests: 4 files passed, 31 tests passed.
- `npm run build`: passed.
- Full suite: 546 files passed, 2 skipped; 6,393 tests passed, 3 skipped; 0 failures.
- No migration, database, or production data changes.
