# HIRE-BASIS-FIX-01

Equipment Master now decides only whether hired equipment is monthly. For nonmonthly equipment, the new-bill screen searches the vendor’s rate cards by equipment type without using the old Master basis. A single matching card supplies the billing basis, rate, and diesel terms; multiple matches retain the existing “choose one rate basis” warning. The server no longer rejects a selected nonmonthly card because its basis differs from Equipment Master.

Monthly hire calculations and lines are unchanged. The Equipment Master form, saved bills, PULL flow, HSD logic, and `vendorPayablesPreview.ts` were left unchanged. The existing snapshot-on-open code was also left unchanged because it handles saved bill rows, not selection for a new bill.

Files changed: `client/src/pages/VendorBills.tsx`, `shared/hireBilling.ts`, `server/storage.ts`, `tests/vendorBillsEquipmentHire07b.test.tsx`, `tests/hireBilling.test.ts`, and `tests/vendorBillHireIntegration07c.test.ts`.

Focused tests: 147 passed across six existing vendor-bill hire test files, including trip and blank Master basis, ambiguous cards, and the monthly regression. `npm run build` passed. No migration or SQL was needed; no production access, data changes, screenshots, or publishing.

Not pushed: push `main` from the Replit Git pane.
