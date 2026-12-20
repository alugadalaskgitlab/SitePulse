# Packed receipts: saved PI quantity

- `server/storage.ts` now uses the same packed receipt base-unit evidence for saved delivery reconciliation and new “Close with balance” snapshots; old closed snapshots are not changed.
- `tests/purchase-indent-pi01.test.ts` verifies saved LDO and bitumen quantities, actual-weight precedence, normal receipts, and the zero-balance close guard.
- `reports/packed-receipts-saved-qty.md` records these checks and the production-data limitation.

Checks:
- **a)** A 5-Barrel LDO receipt saves `deliveredQty = 1,000 LITERS`; a 1,000 L indent then rejects closing with “No outstanding balance remains to close.”
- **b)** Test master value 200 kg/barrel gives 10 Barrels = 2 MT; saved actual net weight 1,800 kg gives 1.8 MT.
- **c)** Normal 300-Liter and 25-MT receipts still save 300 and 25.
- **d)** Production is reachable read-only. PI `HLC/PI/HMP PLANT/2026/0006`, item 30, is `purchaser_actioned`, with saved `delivered_qty = 0`; receipt #232 has `packed_stock_quantity = 1,000`. The production reconciliation was **not run**: production SQL access is read-only, and the change has not been published. Development has no linked Barrel/Drum items to reconcile.

Focused tests: 2 files, 43 passed. `npm run build`: passed. No migration, stock/ledger changes, or changes to existing closed snapshots. Production one-time reconciliation remains undone.
