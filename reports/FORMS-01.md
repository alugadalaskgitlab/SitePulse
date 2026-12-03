# FORMS-01

## Changes
- Shift Log, Heating Sessions, Material Receipt, Dispatch, Equipment Usage and Local Sales return to the refreshed list after a successful Save, including drafts/running entries. Errors keep the form and inputs. Existing list/detail views remain read-only until Edit is chosen; shift logs and heating sessions now open read-only too.
- Lists show status and a saved-by line in India time. Existing audit/user fields are used; missing historical names/times say “Not recorded”. Future shift, heating, dispatch and equipment saves record the authenticated actor in the existing audit log. No historical backfill.
- Shift Log and Daily Plant Report use the same compact production/bitumen/LDO/run-idle/labour summary, including local sales and legacy plus LABOUR-01 workers. Existing accounting supplies the values; estimated/unseparated LDO remains labelled.
- Receipt links/indent selection retain the selected item's bill number, saved bill/purchase date and vehicle where available. Fields remain editable and manual values are not overwritten. The indent's raised date is never used as the purchase date; unavailable historical fields remain blank/current receipt date.
- Dispatch tank edits retain the saved order-mix percentages. Tank shortages name the material, tank and actual stock unit; Diesel stock messages are unchanged.

## Files and supporting changes
- Screens: `PlantShiftLog.tsx`, `PlantHeatingSessions.tsx`, `PlantMaterialReceipts.tsx`, `PlantDispatches.tsx`, `PlantEquipmentUsage.tsx`, `LocalSales.tsx`, `PlantDailyReport.tsx` under `client/src/pages/`.
- `client/src/components/PlantDaySummary.tsx`: common summary presentation; `SavedByLine.tsx`: common actor/time display.
- `client/src/lib/purchaseReceiptDefaults.ts`: unambiguous selected-item purchase defaults.
- `server/routes.ts`: return saved-by facts, record save actors in the existing audit log, and correct tank-shortage wording.
- `server/storage.ts`: include the stock unit in tank-shortage errors and attach local-sale labels to the daily report's compact dispatch rows. No quantity/stock calculations changed.
- Tests: `forms01.test.tsx`, `forms01DailySummary.test.tsx`, `plant01ShiftLog.test.tsx`, `plant01Dispatches.test.tsx`, `materialReceiptDateSplitRec01.test.ts`, `materialReceiptSubmissionUx.test.ts`.

## Verification
- Final related checks: **200 passed across 14 files**, including save/close and failure-retention contracts for all six forms, real Daily Plant Report rendering, purchase dates and India-time boundary, saved mix after tank change, stock guards, existing accounting and optional PostgreSQL labour persistence.
- `npm run build`: passed; existing large-chunk/Browserslist warnings only.
- Full suite, run once: **555 files passed, 2 files skipped; 6517 tests passed, 3 skipped; 0 failures**, in 409.29 seconds. Two skips were opt-in LABOUR-01 PostgreSQL cases: both passed in the final related checks. The third is the existing opt-in VB23B browser-server fixture. All 557 files present for that run were discovered. The subsequently added Daily Plant Report test file also passed its two cases in the final related checks.
- Final local-sale-label/warning consolidation and date-prefill hardening were checked by the affected tests after the full run, not by running the full suite again. Full and server-related tests used disposable schema-only local databases; application databases were not test targets.
- Last summary-warning adjustment: 32 tests passed across the three affected test files; final build passed again.
- Two screenshots only, at 1440 px and 390 px: the actual summary component with unsaved sample values, not a signed-in workflow check. No horizontal overflow. Temporary public fixture removed; images are ignored under `generated-artifacts/forms01/`.
- Development workflow restarted and reported read-only startup readiness ready (2746 columns checked).
- SQL/migration: none. No production access, data repairs, permission changes, stock/ledger recalculation, or publishing. Temporary database clusters and public screenshot fixtures were removed.

## Remaining
- No requested implementation deferred. Historical actor/purchase fields that were never saved cannot be reconstructed. Save-attribution failures are logged without falsely reporting that a committed business save failed.
- Signed-in browser save/reopen flows were not exercised; component/contract tests supplied that coverage. Screenshots checked only the real summary component with sample values.
