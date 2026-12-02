# ORDER-MIX-FIX-01

- Added an Owner-only correction action for saved mix versions on open supply orders, with a truck/material delta preview and a warning when the typed name includes `%`.
- Corrections update the saved mix and linked trucks' theoretical bitumen/aggregate quantities only. Actual bitumen and LDO fields are left unchanged.
- Ledger adjustments retain the original stock owner, tank, and location; balances are recalculated from the ledger. A shortfall rejects the transaction, and the correction reason is recorded in audit history. No DispatchPro order or challan is queued or changed.
- Files: `client/src/pages/PlantSupplyOrders.tsx`, `server/plantSupplyOrderService.ts`, `server/routes.ts`, `tests/orderMixFix01.test.ts`, `tests/plantSupplyOrdersEdit.test.tsx`, and `tests/spDpOrderRoutes.test.ts`.
- Focused tests: 22 passed. `npm run build`: passed.
- Full suite (`npm test`): 550 test files passed, 2 skipped; 6,462 tests passed, 3 skipped.
- No migration or SQL change; no production data access; not published.
