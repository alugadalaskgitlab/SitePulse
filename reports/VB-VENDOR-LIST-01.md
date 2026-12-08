# VB-VENDOR-LIST-01

The Available Vendors card now lists every non-void, non-deleted bill overlapping the selected period, with a separate Edit button for each. Vendors that already have bills still have Select & Create. The card also has an All / No bill / Draft / Verified / Approved / Paid filter; record counts, categories, sorting and bill creation are unchanged. The equipment-hire discovery response now supplies the same bill list.

Checks: the UI test covers two bills, all status filters, No bill, Select & Create and opening each bill. A focused server test confirms both overlapping bills and matching aliases are returned. A read-only development lookup did not find HLC/VB/2026/0066 or 0069, so the specific live Gangaram row could not be checked against development data; no temporary users were created.

Tests: focused tests passed (47/47). Existing vendor-bill tests passed 481/482 across 55 files; one unrelated assertion failed in `vendorBillRollbackRecovery.test.ts` (`keeps new groups on their Master basis`). `npm run build` passed.

No schema changes, data edits, production access or publishing. Changes are committed on `main`; push remains pending in Replit’s Git pane.
