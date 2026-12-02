# STOCK-SYNC-01

## Part 1 — ledger-backed stored balances

Added `server/stockLedgerBalance.ts`. Operational writers now synchronize affected party/material summaries from the ledger inside their saving transaction. The previous adjustment helper now validates and previews a movement; it does not increment the cached balance. Units use the existing canonical stock-unit rules, including the existing reporting-only `equipment_issue` exclusion. Missing-bucket locks serialize concurrent creation; duplicate summaries fail explicitly rather than silently deleting historical rows.

### Writer audit

“Incremental” below means the old code applied a separate delta to the stored number, so any pre-existing difference survived. These paths were not proof that a summary equalled its ledger.

| Writer paths in `server/storage.ts` | Before | Change |
| --- | --- | --- |
| Receipt create/update/cancel/delete, including packed receipts | Incremental; edits/deletes also assumed the source quantity was represented in the ledger | Synchronize old and new buckets after the ledger mutation |
| `processDprEquipmentDieselLedger`, `cleanupDprEquipmentDieselLedger`; equipment usage create/update/delete | Plant stock incremental; direct purchases correctly had equal IN/OUT | Synchronize actual historical and replacement buckets, including zero-net direct purchases |
| Dispatch create/update/delete, owner/company borrowing shares | Incremental; deletion restored each recorded row; quantity edits adjusted summaries separately | Synchronize each actual source bucket; availability reads the canonical ledger |
| `updateMixTemplate` LDO updates | Ledger changed in one transaction; global summary reconciliation followed after commit | Synchronize each changed bucket before commit; preserve the existing quantities and running-balance display calculation |
| Material issue create/update/delete | Incremental. **Tank fills deducted the summary but wrote equal issue OUT and tank-transfer IN** | Synchronize after both legs, so internal tank moves leave the party total unchanged |
| Material return create/update/delete; opening stock create/update/delete | Incremental | Synchronize old/new material and party buckets |
| `createIrnIssueVoucher` bulk-material issue | Incremental; reporting-only equipment issue rows are excluded by the existing sum rule | Synchronize each bulk issue bucket |
| `createStockTransfer`, `executeLedgerReassignment` (also used for borrowing returns) | Transactional ledger change plus global reconciliation | Use the shared projection for the affected source/destination only; preserve Diesel/HSD sufficiency checks |
| `assignUnassignedStockToTank`, `decantPackedStock` | Paired zero-net rows; summary intentionally unchanged | Shared projection after both legs; tank/packed totals remain unchanged |
| `postStockCorrection`, `postStockReconciliation` | Direct summary writes alongside adjustment rows; the older correction used the cached number as its starting point | Calculate future corrections from the locked ledger baseline and derive their final summary from the ledger; no existing adjustment rows changed |
| RMC create/update/delete/reprocess (`_deductRmcMaterials`) | Incremental, with reversals before deleting old rows | Synchronize after insertion/removal, including old materials on edits |
| `syncDieselDirectFill` | Equal IN/OUT, intentionally no total movement | Synchronize affected old/new buckets; the fill still has zero net stock effect |
| `updateStockBalance` (no callers found) | Could change a summary without any ledger movement | Now derives the summary from the ledger; does not invent an adjustment entry |
| `reconcileStockBalancesFromLedger` | Own full-table projection/writer, including duplicate deletion | Shared writer, existing Diesel/HSD negative-balance preflight retained |
| `server/stockUnitAdmin.ts`: normalization and transfer correction | Own projection/writer in the transaction | Shared writer; existing conversion and correction validation retained |
| `reconcileEquipmentUsageLedger` insert; `migrateDprPlantStockDieselToLedger`; `backfillLdoTankIssueLedger`; `fixBadStockBalanceEntries` | Incremental or subsequent reconciliation | Added same-transaction synchronization where they use the changed preflight helper; none executed |
| `matchStockBalancesToLedger` | Explicit Owner-only, audited summary-only operation | Preserved, including reason and confirmation |
| Metadata/running-balance-only writes: `finalizeDprEquipmentUsageTx`, dispatch date/reference/tank updates, `recomputeBalanceAfterForMaterial`, dispatch note/reference backfills | Do not change IN, OUT, material or party | No total change needed |

### Retained historical repair code

The following old one-time routines also contain ledger/balance SQL. They are not startup work and were **not run**. Their existing repair bodies are retained, rather than rewriting historical corrections or invoking them on real data:

- `autoPostLdoPhysicalCorrection`, `fixOrphanStockBalances`, `applyLedgerGapFix427`, `migrateOrphanStockToHLC`, `cleanupSupersededDprDieselLedger`.
- Deletion branches of `reconcileEquipmentUsageLedger` and `purgeOrphanedDeletionReversals`.
- `fixLdoStockDeductionErrors`, `deduplicateStockLedgerDispatchRows`, `fixDoubleDeductedDispatchOwnerRows`, `migrate6mmDownUomFix`.
- `backfillMissingDispatchBitumenRows`, `backfillMissingDispatchLdoRows`, `backfillMissingDispatchAggregateRows`, `cleanupGhostDispatchLedgerRows`.
- `fixLdoDataIssues`, `fixHlcLdoStockBalance`, `backfillLdoDispatchConsumption_v1`, `fixAllLdoStockBalances_v1`, `rebuildLdoDispatchLedger_v1`, `backfillLdoHeatingConsumption_v1`, `backfillLdoShiftMeterConsumption_v1`, `migrateLdoToDispatchModelOnly_v3`.
- `_syncLdoDipConsumptionToStock` immediately returns; its old SQL is unreachable.
- `rebuildDispatchLedgerForTemplate` already places its ledger writes and final guarded reconciliation in one transaction; that reconciliation now uses the shared writer.

These retained historical routines are an **exception to complete writer unification**: several still have their original separate writes or post-commit reconciliation. This batch must not be described as proving every historical repair path transactionally synchronized.

### What caused drift

The store-to-tank issue path has a definite mismatch: it deducted the stored total even though the two ledger legs netted to zero. Repeating a 183 L tank fill could therefore create a −183 L summary difference. Separate incremental writes also preserved existing drift; mix-template LDO changes previously left a window between the ledger commit and summary reconciliation.

The Ashok differences quoted in the request (7.6 MT, 6.6 MT and 1.68 MT) and the actual HLC −183 L history were **not independently queried**. Code inspection alone cannot identify which historical entries produced each live difference. No historical cause or exact entry is being invented.

### Part 1 verification

- Focused stock, packed, units, reconciliation, receipt reversal, Diesel guard/direct-fill, and equipment tests: **336 passed across 13 files**.
- Added real PGlite action tests for stale summaries, receipt/issue/return/opening edits and deletes, transfers/reassignment, decants/tank assignment, physical corrections, equipment fuel, dispatch/borrowing, RMC, canonical units and rollback.
- Updated older test fixtures that had a stored opening balance but no opening ledger entry. Source-selection tests continue to isolate that boundary; the new projection has real database tests.
- `npm run build`: passed (existing bundle-size warnings only).
- No production access, migration, real-data repair, browser check or screenshot.

## Part 2 — screen cleanup

- “Stock check” / “All stock matches.” use the requested wording. Differences retain the Owner-only Match button and its existing typed confirmation, reason and audit.
- Removed Reconcile data, Fix phantom balances, Reassign ledger and Rebuild ledger from the stock screen. No server route or permission was removed.
- Rebuild is now inside the existing mix-template editor, for Owner only, with: “Use only after correcting a mix %. Recalculates past dispatches of this mix.”
- Removed the alternative Rebuild and Stock reassignment tiles from Stores Hub so those tools are not offered elsewhere.
- Focused screen tests: **23 passed across 3 files**, including actual editor rendering for Owner/non-Owner and stock-match confirmation. Build passed (bundle-size warnings only).

## Final verification

- Single full-suite run, two workers: **6,455 passed, 0 failed, 3 skipped; 551 test files**. File inventory matched all 551 expected files, with no omissions or unexpected files.
- Final focused verification after the last correction-baseline, incoming-unit fallback and lock-order safeguards: **221 passed across 8 files**. No second full-suite run.
- Final `npm run build`: passed; existing bundle-size warnings only.
- Restarted development app: read-only startup readiness returned `ready: true` for 2,593 checked columns; server listening on port 5000.
- No screenshots or browser checks, as requested. No production database access, migration, real-data repair or publishing.

**Scope status:** operational synchronization and the screen cleanup are implemented. The historical repair exceptions listed above remain; complete unification/testing of every old repair routine is not claimed.
