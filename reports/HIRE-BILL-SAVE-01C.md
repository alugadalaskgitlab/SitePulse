# HIRE-BILL-SAVE-01C

- HSD reimbursement is now identified from its saved `auto:hire_hsd_reimbursement:` source, so create, update, duplicate checks, and reopening do not rely on the request-only `sourceType`. No database change.
- The bill table and bill-print PDF join each hire line to its same-vehicle/date diesel line without a divider; the border after diesel and borders on other rows remain. The whole-bill Excel sheet is a plain row export without custom row borders.
- The real create/update route tests also exposed two blockers in this save path: the route used the wrong Drizzle `inArray` name, and compared `SITE:`-prefixed labels inconsistently. Both were corrected narrowly.
- Files touched: `client/src/pages/VendorBills.tsx`, `server/routes.ts`, `server/vendorBillHireAutoSources.ts`, `shared/hireBilling.ts`, and focused tests in `tests/billFlowFix01.test.ts`, `tests/hireBilling.test.ts`, `tests/vendorBillHireAutoSources.test.ts`, `tests/vendorBillHsdSourceRoutes.test.ts`, and `tests/vendorBillsEquipmentHire07b.test.tsx`.
- Tests: 7 focused vendor-bill test files passed (161 tests); `npm run build` passed.
- No full test suite, production access, migration, data repair, screenshot, or publishing was performed.
