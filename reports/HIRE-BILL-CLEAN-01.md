# HIRE-BILL-CLEAN-01

Removed the expandable vehicle/day details wrapper and the Audit details card. Kept annexure export buttons, monthly calendars, status history, and the VOID notice. The saved daily/hourly/trip table now fits a desktop page, with adjustments aligned under Total; the PDF adjustment table is 247 mm wide with a 20 mm amount column and bold NET PAYABLE.

Files changed: `client/src/pages/VendorBills.tsx`, `client/src/components/vendor-bills/wholeBillExport.ts`, `tests/vendorBillsEquipmentHire07b.test.tsx`, and `client/src/components/vendor-bills/wholeBillExport.test.ts`.

Checks: focused vendor-bill tests passed (2 files, 72 tests). The saved 0069 test fixture displayed Gross ₹25,339.33, IT TDS −₹506.79, and NET PAYABLE ₹24,832.54 in the aligned table; PDF alignment and bold net row were checked. Existing monthly bill and VOID notice tests passed.

Not done: actual development bills 0068/0069 were not opened, so their live records were not verified. No full suite, build, migration, data change, production access, or publishing.
