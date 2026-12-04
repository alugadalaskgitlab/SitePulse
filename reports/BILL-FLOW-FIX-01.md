# BILL-FLOW-FIX-01

## Result and Owner's correction

Finished the new-bill workflow changes. **Monthly hire remains automatic**, with
the same monthly lines, amounts, calculation and original review layout. The
earlier change that moved monthly hire to PULL has been removed. Only daily,
hourly and trip hire now waits for PULL.

Open **Vendor Bills → New Bill**, select the site or All Sites, period and vendor.
The unbilled groups appear above the items table. Daily/hourly/trip hire starts
without automatic charge lines. PULL adds one line per vehicle per recorded DPR
date, with registration, site, day/hour/trip quantity and the hire-card rate.
Equipment without activity is not added. Monthly hire still appears automatically.

The nonmonthly hire panel and its HSD decision panel sit below the items table,
before adjustments and save. They cover only pulled vehicles/dates. Existing
daily full/half/excluded choices, frozen terms, HSD decisions, bata and draft
rate-card controls are retained; pulled trip lines have explicit trip review.
Server-side HSD verification uses the pulled dates/sites and card norms, retaining
frozen norms when the saved itemized bill is edited.

Covered transport trips are collapsed inside their trip group, grouped by
vehicle/date, and excluded from PULL. Site labels appear on pulled group headers
and lines; All Sites shows a Site column. Monthly-only bills retain the original
table layout. Changing site scope discards unsaved nonmonthly pulls and prevents
an old in-flight pull from populating the new scope.

## Files

- `client/src/pages/VendorBills.tsx`: monthly restoration, nonmonthly per-day PULL,
  site display/scoping, covered-trip grouping and review-panel placement.
- `server/storage.ts`: preserve the pulled site and vehicle registration on saved
  itemized hire lines; scope their canonical evidence without changing monthly
  or unlabeled historical groups.
- `server/routes.ts`: match nonmonthly HSD validation to the pulled days/sites and
  existing rate-card/frozen terms.
- `shared/hireBilling.ts`: shared site-matching rule for pulled hire evidence.
- `shared/schema.ts`: accept optional `siteName` in the hire request. **No database
  column, table, constraint or migration was changed.**
- `tests/vendorBillsEquipmentHire07b.test.tsx`, `tests/tipperDailyHire.test.ts`,
  `tests/billFlowFix01.test.ts`: UI, real PGlite saving, monthly preservation,
  calculations, site scoping and HSD regressions.
- `tests/vendorBillHireIntegration07c.test.ts` and
  `client/src/components/vendor-bills/tripCandidateSafety.test.ts`: update source
  assertions for covered-trip exclusion.
- Project memory records the Owner's monthly-hire correction.

## Verification

- Focused tests: **170 passed in 9 files**. Includes the new monthly regression:
  automatic September hire still creates one month at **₹90,000**, preserving an
  existing user-entered row, without a monthly PULL button.
- A real PGlite save creates exactly three separate hire lines dated
  18 September, 18 September and 19 September, each one day at ₹5,000, with
  ALLADURG and its vehicle registration. The inactive fourth vehicle is absent.
- UI regression verifies the 26 covered trips collapse into three vehicle/date
  entries and do not increase the remaining transport PULL count.
- Daily/hourly/trip quantity calculations and new/saved HSD verification are
  covered. Updated card norms do not replace frozen saved norms.
- `npm run build`: **passed**. Existing large-chunk/Browserslist warnings only.
- **Full suite ran once to completion** with two workers: **6,552 passed,
  1 failed, 1 skipped; 562 files** (560 passed, 1 failed, 1 skipped).
  The sole failure was an old source assertion expecting the previous
  `availableOtherBillItems(...)` expression. It was updated to assert the new
  covered-trip exclusion and discovery expressions. Its focused file then
  passed **5/5**. No known failure remains; the full suite was not rerun.
- Full-suite PostgreSQL tests used a disposable local database containing only
  the development schema, with every integration-test connection overridden to
  that disposable database. It was stopped and deleted afterwards.
- Development startup restarted successfully: read-only readiness was
  `ready: true`; the application served on port 5000.
- Exactly two screenshots: **1440 px** and **390 px**, using the real component
  with synthetic API responses, not signed-in/live data:
  `generated-artifacts/bill-flow-desktop.jpg` and
  `generated-artifacts/bill-flow-mobile.jpg`. The mobile items table scrolls
  horizontally inside its card. These are layout evidence, not persistence
  evidence; PGlite supplies the separate persistence check.

## Safety and remaining delivery

No migration or migration SQL was needed. No production database access, real
record repair, operational entry changes, master changes, user/permission
changes, payment changes or publishing was performed. The temporary UI fixture
and its temporary port setting were removed; screenshots/test output remain in
the ignored generated-artifacts directory.

The implementation and this report are committed on **main**. Per the project's
Git instructions, the Owner must push main from Replit's **Git pane**; direct
shell push is unavailable to the agent. GitHub upload is therefore not claimed.
No feature work is knowingly deferred. No production browser save was attempted.
**Not published.**
