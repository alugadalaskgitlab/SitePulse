# QUOTE-04 — Add signature after approval

- The Owner can add a saved signature to an approved unsigned quotation. This clears DRAFT without changing the quote number, contents, rates, terms, or approval details. The approval choice and later signature are shown as separate history entries.
- The Mix Calculator top bar now shows the SitePulse login name and edit/view access, or the PIN-only message.
- Screens: **Estimator → Quotations → open an approved quotation**; the **Mix Calculator** top bar.
- Files changed: `shared/schema.ts`, `server/storage.ts`, `server/routes.ts`, `client/src/pages/Quotations.tsx`, `client/public/mix-calculator.html`, `migrations/0093_quotation_signature_audit.sql`, and the focused QUOTE-01/02 tests.
- Exact ADD-only migration SQL:
  ```sql
  ALTER TABLE quotations ADD COLUMN IF NOT EXISTS signed_by_name text;
  ALTER TABLE quotations ADD COLUMN IF NOT EXISTS signed_at timestamp;
  ALTER TABLE quotations ADD COLUMN IF NOT EXISTS approved_signed boolean;
  ALTER TABLE quotations ADD COLUMN IF NOT EXISTS approved_marked_draft boolean;
  ```
- Applied to development databases `sitelog_dev` and `heliumdb`. All four columns are nullable with no defaults. No rows were updated; startup does not run this migration.
- Tests: focused QUOTE-01/02/03 and QUOTE-04 coverage — **31 passed**. `npm run build` passed. No full-suite run or screenshots, as instructed.
- The existing PDF helper already embeds the saved signature; no PDF layout code needed changing.
- Not published. Push from the Git pane because shell push is unavailable in this workspace.
