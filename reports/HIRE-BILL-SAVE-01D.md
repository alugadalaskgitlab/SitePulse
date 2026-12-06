# HIRE-BILL-SAVE-01D

PULL and bill saving now use the same equipment-to-vendor rule: a valid, active Vendor Master link takes precedence; otherwise, a matching typed owner name or alias is accepted only when no reviewed link exists. This fixes hire and HSD lines for equipment whose typed owner differs from its linked vendor, while still rejecting links to another vendor.

Files changed: `server/equipmentVendorIdentity.ts`, `server/storage.ts`, `server/routes.ts`, `server/vendorBillHireAutoSources.ts`, `tests/vendorBillHsdSourceRoutes.test.ts`, and `tests/vendorBillHireAutoSources.test.ts`.

Checks: 4 focused vendor-bill test files passed (32 tests); `npm run build` passed. No full suite, migration, production access, data repair, or publishing.
