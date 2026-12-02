# PLANT-FIX-02 — delivery report

## What changed

- **Part A:** Plant receipt and site-delivery links now navigate inside the app. The receipt form stays open after a reload and is prefilled from the purchase-indent item, including the remaining quantity and purchase details.
- **Part B:** Equipment use can be saved and edited while running. Diesel top-ups keep their own actor/time history and stock-ledger entries. Closing requires physical tank confirmation and moves the entry to verification; a verifier can correct it with a reason and finalise it. Finalised entries are locked. Existing closed rows are treated as awaiting verification without rewriting their figures. The existing `equipment_usage.verify` permission action was reused.

## Files touched

- Part A: `client/src/components/purchase-indent-delivery.tsx`, `client/src/pages/PlantMaterialReceipts.tsx`, `tests/dieselReceiptForm02.test.tsx`, `tests/piLink01Storage.test.ts`, `tests/purchaseIndentDeliveryUi.test.tsx`.
- Part B: `client/src/lib/dieselIssued.ts`, `client/src/pages/PlantDieselProcurementReport.tsx`, `client/src/pages/PlantEquipmentUsage.tsx`, `client/src/pages/PlantStock.tsx`, `migrations/0085_equipment_usage_running_verification.sql`, `server/routes.ts`, `server/storage.ts`, `shared/equipmentUsageWorkflow.ts`, `shared/schema.ts`, `tests/diesel04PartB.test.ts`, `tests/equipmentLifecycle.test.ts`, `tests/stockSync01.test.ts`.
- Final test-harness and route-validation fixes: `tests/dgDip01Forms.test.tsx`, `tests/dieselDirectFill.test.ts`, `tests/dieselEntryPlant01.test.tsx`, `tests/dieselSourceHsdRuntime1433.test.ts`, `tests/dieselStockGuard06mB.test.ts`, `tests/dprCloneVersionMutex.test.ts`, `tests/equipmentUsageDestinationEdit.test.ts`. `server/routes.ts` is also listed above.
- Project memory notes: `.agents/memory/MEMORY.md`, `.agents/memory/equipment-usage-verification.md`.

## Migration and development readiness

Migration `0085_equipment_usage_running_verification.sql` was applied to **sitelog_dev** and **heliumdb** only. Both databases have the new columns, status check, top-up table, index, and foreign key. Existing equipment rows were not backfilled or rewritten: sitelog_dev has 265 equipment rows and heliumdb has 64; both have zero non-null verification states and zero top-up rows.

Exact migration SQL:

```sql
BEGIN;

ALTER TABLE equipment_usage
  ADD COLUMN IF NOT EXISTS verification_status text,
  ADD COLUMN IF NOT EXISTS verified_by_user_id integer,
  ADD COLUMN IF NOT EXISTS verified_by_user_name text,
  ADD COLUMN IF NOT EXISTS verified_at timestamp,
  ADD COLUMN IF NOT EXISTS verification_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'equipment_usage_verification_status_check'
      AND conrelid = 'equipment_usage'::regclass
  ) THEN
    ALTER TABLE equipment_usage
      ADD CONSTRAINT equipment_usage_verification_status_check
      CHECK (verification_status IS NULL OR verification_status IN (
        'running', 'awaiting_verification', 'verified'
      ));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS equipment_usage_diesel_topups (
  id serial PRIMARY KEY,
  equipment_usage_id integer NOT NULL REFERENCES equipment_usage(id) ON DELETE CASCADE,
  litres real NOT NULL CHECK (litres > 0),
  source text NOT NULL CHECK (source IN ('plant_stock', 'direct_purchase', 'contractor')),
  recorded_at timestamp NOT NULL DEFAULT now(),
  recorded_by_user_id integer,
  recorded_by_user_name text
);

CREATE INDEX IF NOT EXISTS equipment_usage_diesel_topups_usage_id_idx
  ON equipment_usage_diesel_topups (equipment_usage_id);

COMMIT;
```

Startup readiness passed on an isolated development-schema copy; protected startup data remained unchanged. The live development process was not restarted because its startup worker drains queued DispatchPro messages.

## Tests

- Part A focused: **3 files passed, 34 tests passed**.
- Part B focused: **12 files passed, 250 tests passed**.
- `npm run build`: passed.
- Initial full-suite attempt: **543 files passed, 7 failed, 2 skipped; 6,441 tests passed, 27 failed, 3 skipped**. Failures exposed test-schema/mock-fixture gaps and tank-confirmation expectations; the affected tests were corrected and passed in focused reruns.
- Final `npm test`: **550 files passed, 2 skipped; 6,468 tests passed, 3 skipped, 0 failed**.

Nothing was published. No production database was accessed. No additional work remains for this batch.
