# HIRE-BILL-DETAIL-01

- Saved daily/hourly/trip hire bills now show the requested vehicle-and-day table in the detail view, printout, and PDF. Bill type is calculated from line categories for display. Monthly hire bills keep their existing layout.
- Screens: Finance → Vendor Bills → open a saved nonmonthly hire bill. The hire annexure is collapsed below the bill details; print and PDF are in the existing export controls.
- Files: `client/src/pages/VendorBills.tsx`, `client/src/components/vendor-bills/wholeBillSnapshot.ts`, `client/src/components/vendor-bills/wholeBillExport.ts`, `tests/vendorBillsEquipmentHire07b.test.tsx`, and `client/src/components/vendor-bills/wholeBillExport.test.ts`.
- Checks: focused vendor-bill tests passed (70 tests); `npm run build` passed.
- No database, migration, saved-data, production, or publishing changes. No screenshot: the available preview capture has no signed-in session.
