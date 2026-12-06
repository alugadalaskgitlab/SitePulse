# HIRE-BILL-VIEW-02

The new/draft bill table now follows the requested core column order, with Site after Date and the existing optional fields after Delete. Hire rows use the compact vehicle/owner description. Diesel reimbursement appears indented beneath its hire row without a number; deleting it marks the day ignored, which can be restored in the details panel. The old outer heading is gone, terms appear once per billed mode, and the annexure uses “Diesel reimbursement.”

The supplied September 17 subtotal of ₹11,631.92 did not match the stated test data: two ₹5,000 hire lines plus 22 km and 25 km at 2.5 km/L and ₹104.61/L calculate to ₹11,966.67. Per approval, the calculation and inputs were preserved; the bill total remains ₹43,235.68.

Files changed: `client/src/pages/VendorBills.tsx`, `tests/vendorBillsEquipmentHire07b.test.tsx`, and this report. No database or SQL changes.

Verification: vendor-bill hire tests passed (11 files, 137 tests); `npm run build` passed. The full suite was not run, as requested.

Screenshot: not captured because the preview browser is not signed in; its earlier attempt returned 401.

No production access, data repair, migration, or publishing was performed. Push from Replit’s Git pane.
