# RATECARD-HIRE-01

## What changed

- Equipment hire rate cards now hold daily, hourly, and trip rates, diesel responsibility and norm, and operator/driver bata. Monthly hire terms remain in Equipment Master.
- Vendor Bills use the selected card for new non-monthly hire bills. A draft can use **Update rates from rate card** only after the user confirms the change with a reason; the bill records who and when.
- Each new hire bill item keeps a terms snapshot. The first authorized opening of an older bill also saves a snapshot without changing its existing amounts.
- Non-monthly hire setup no longer writes rate, diesel scope, norm, or bata fields to Equipment Master.

## Screens

- **Plant → Rate Cards** (`/plant/rate-cards`): create, edit, and delete equipment hire cards.
- **Plant → Vendor Bills**: new and draft equipment bills show the applicable card terms, diesel norm/reimbursement, and bata line. Draft bills have the explicit rate-update confirmation.
- **Plant → Equipment Master**: monthly hire details remain here; non-monthly diesel terms are shown as being set by the vendor rate card.

## Database

The ADD-only migration was applied to the two development databases, `sitelog_dev` and `heliumdb`. No production database was accessed.

Exact migration SQL:

```sql
ALTER TABLE vendor_rate_cards
  ADD COLUMN hire_basis TEXT;

ALTER TABLE vendor_rate_cards
  ADD COLUMN hire_diesel_scope TEXT;

ALTER TABLE vendor_rate_cards
  ADD COLUMN hire_diesel_norm REAL;

ALTER TABLE vendor_rate_cards
  ADD COLUMN hire_diesel_norm_unit TEXT;

ALTER TABLE vendor_rate_cards
  ADD COLUMN hire_operator_bata REAL;

ALTER TABLE vendor_rate_cards
  ADD COLUMN hire_terms_updated_by TEXT;

ALTER TABLE vendor_bill_items
  ADD COLUMN hire_terms_snapshot JSONB;
```

Both databases now have all seven added columns. Startup readiness passed in read-only mode; startup made no data changes.

## Verification

- Focused hire-rate-card and vendor-bill tests: **177 passed**.
- Full `npm test` was run once: **6,521 passed, 10 failed, 3 skipped** across 559 files. The failures were stale fixtures and source assertions affected by the new rate-card requirements; after updating them, the seven affected files passed: **67/67**. The full suite was not rerun, as requested.
- `npm run build`: **passed**.

## Not done

- Publishing was not performed.
- GitHub push must be completed from Replit's Git pane; the project instructions prohibit pushing from the shell.
