# HIRE-BILL-VIEW-01

New bills now show daily, hourly, and trip hire details in collapsed vehicle/day tables. For `vendor_hlc_norm`, each eligible day adds a linked “Diesel repaid” line; usage edits recalculate litres and value, and ignore/restore actions show who did them and when. The annexure exports as a text-based A4 PDF.

Monthly hire and existing saved-bill screens were left unchanged. No rate-card matching, diesel-price rule, deductions, GST/TDS, payments, PULL flow, server code, or permissions were changed.

Files changed: `client/src/pages/VendorBills.tsx`, `tests/vendorBillsEquipmentHire07b.test.tsx`, and this report.

Database or SQL changes: none.

Verification: the focused vendor-bill hire tests passed (11 files, 137 tests); `npm run build` passed. The G SANGANNA test verifies 6 hire lines, 6 diesel lines, the 22 km / 8.80 L / ₹104.61 / ₹920.57 example, ₹30,000 hire total, ₹13,235.68 diesel total, ₹43,235.68 combined total, trip counts, edit/ignore/restore, and PDF generation/name. Monthly, vendor-bears, and saved-bill cases are covered by the focused tests. The full suite was not run, as requested.

Screenshot: captured at 1440 px. The preview showed the sign-in/loading screen and a 401 response, so the signed-in bill form could not be visually verified; the focused UI tests passed.

No production access, data changes, migration, or publishing was performed. Push remains for the Owner in Replit’s Git pane.
