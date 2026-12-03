# LOCAL-SALES-02

## What changed

In **HMP Operations → Local sales** (`/plant/local-sales`), the new/edit form now shows each material's percentage, quantity, HLC stock and shortage before saving. Bitumen and LDO use the selected tanks; aggregates use HLC plant stock. Shortages still use the existing borrow-and-save dialog.

Aggregate percentages can be changed for this sale only or reset to the template. The mix must total 100% (±0.01%). Save sends the percentages returned by the latest server preview. They are saved with the sale and restored on edit; the template is never changed. Legacy sales without saved shares use the template shares. Percentage changes need a reason and follow the existing reverse-and-repost edit path. Receipts still show bitumen percentage only.

Preview and save use the same planner, including moisture/wastage. Preview runs in a read-only transaction and writes no stock. Edit previews include the stock released by reversing that sale, without actually reversing it.

## Files touched

- `client/src/pages/LocalSales.tsx` — live table, percentage controls, reset and save validation.
- `shared/localSales.ts` — template-share scaling and total validation.
- `server/localSales.ts` — shared planning, read-only preview, saved percentages and edit handling.
- `server/routes.ts` — preview endpoint and input checks, using existing local-sales permissions.
- `server/stockLedgerBalance.ts` — necessary supporting change: preview can read ledger balances without write locks; existing callers retain their locks.
- `shared/schema.ts`, `migrations/0088_local_sale_aggregate_shares.sql` — one nullable column.
- `tests/localSales.test.ts`, `tests/localSalesStorage.test.ts`, `tests/localSalesForm.test.tsx` — calculation, migration, storage and form tests.
- `.agents/memory/MEMORY.md`, `.agents/memory/local-sale-mix-shares.md` — retained the Owner's per-sale percentage and receipt rules.
- `reports/LOCAL-SALES-02.md` — this report.

## Exact migration SQL

```sql
ALTER TABLE plant_local_sales ADD COLUMN IF NOT EXISTS aggregate_shares text;
```

Applied to **sitelog_dev** and **heliumdb** only; confirmed nullable text in both. No backfill or existing-record changes. Read-only startup readiness passed with 2,723 columns checked.

## Verification

- Related tests: **36 passed** across four files, including existing stock-sync tests.
- Covered: preview/save quantity parity; no preview stock writes; invalid-total rejection; saved and edited percentages; edit reversal availability; legacy sales and receipt data; shortage confirmation; form validation and reset; the exact ADD COLUMN migration preserving old rows.
- `npm run build`: **passed** (existing bundle-size/Browserslist warnings).
- Full suite: **6,492 passed, 3 intentionally skipped, 0 failed** (553 files passed, 2 skipped; 555 total). Ran once against an isolated, schema-only PostgreSQL database; no operational data was copied or tested against. The temporary database server was stopped afterwards.

## Anything not done

No publishing or production database access. No repair/rebuild actions or temporary users. The signed-in form was tested through automated component tests, not visually verified in a signed-in browser; the unauthenticated preview remained behind authentication.
