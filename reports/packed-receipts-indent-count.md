# Packed receipts in PI delivery tracking

- `shared/purchaseIndentDelivery.ts` uses a linked Barrel/Drum receipt's saved base-unit stock quantity for display counting; missing values show the requested Material Master warning.
- `server/storage.ts` supplies packed receipt and stock-unit facts to PI list/detail display only; saved reconciliation and close-with-balance are unchanged.
- `client/src/components/purchase-indent-delivery.tsx` shows the formatted counted amount with its indent unit.
- `tests/purchase-indent-pi01.test.ts` covers LDO litres, bitumen kg-to-MT with actual-weight precedence, missing packed conversion, ordinary litre/MT receipts, and read-only display evidence.
- `tests/purchaseIndentDeliveryUi.test.tsx` checks the displayed total and Counted value.

Checks:
- **a)** Development has no `HLC/PI/HMP PLANT/2026/0006` or receipt #232, so the live example could not be checked. The focused test reproduces 5 Barrels = 1,000 Liters and the UI displays `Delivered — 1,000 of 1,000 LITERS delivered` and `1,000 LITERS`.
- **b)** Development has no linked bitumen/emulsion Barrel receipt or configured kg-per-barrel value. The test fixture uses 200 kg/barrel: 10 Barrels = 2 MT; an actual net weight of 1,800 kg takes precedence and counts as 1.8 MT.
- **c)** Ordinary 300 Liters and 25 MT receipts still count as 300 and 25 respectively.
- **d)** No database writes, migration, or production access. The read-only development LDO balance snapshot was party 1: -2,916.316500 Liters; parties 2 and 3: 0. This change does not alter stock or ledger records.

Focused tests: 2 files, 40 passed. `npm run build`: passed. Full test suite not run. The existing unrelated mockup edit was left untouched.
