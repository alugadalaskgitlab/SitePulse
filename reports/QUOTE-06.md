# QUOTE-06 — Revise approved quotations

## What changed

Approved quotations can now be revised by a user who can edit estimates. The Mix Calculator opens with the saved quotation inputs, while the current saved estimate supplies the rates. Approval assigns `-R1`, `-R2`, and later suffixes, and marks the previous quotation as superseded. Superseded quotations remain viewable but cannot be downloaded or shared.

The quotation list and detail show who last downloaded or shared each PDF and when, plus a count when there is more than one action. Only the Owner account can delete a submitted, returned, or estimate-changed quotation; approved quotations cannot be deleted. Sign-related labels use the approver/signatory's name instead of “Owner.” In breakup tables, Section A remains visible with coats selected; laid-at-site area rates exclude coats, while All-in area rates include them.

## Where to find it

- **Quotations:** `/admin/quotations` — list, detail, PDF actions, revision and eligible delete.
- **Revision:** choose **Revise** on an approved quotation; the calculator opens at `/mix-calculator?reviseQuotationId=<id>`.

## Files changed

Quotation schema, storage, routes, the Quotations page, Mix Calculator quotation generator, focused quotation tests, and `migrations/0094_quote_revision_shares.sql`.

## Migration SQL

Applied to the development databases `sitelog_dev` and `heliumdb` only:

```sql
ALTER TABLE quotations
  ADD COLUMN superseded_by_quotation_id integer;

CREATE TABLE quotation_shares (
  id serial PRIMARY KEY,
  quotation_id integer NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  action text NOT NULL,
  by_user_id integer,
  by_name text NOT NULL,
  at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT quotation_shares_action_check
    CHECK (action IN ('download', 'share'))
);

CREATE INDEX quotation_shares_quotation_at_idx
  ON quotation_shares (quotation_id, at, id);
```

The share-history table is empty in both databases. No production database or existing business records were changed.

## Checks

- Focused QUOTE-01–05 and QUOTE-06 tests: **47 passed** across 6 files.
- `npm run build`: **passed**.
- Startup readiness: **ready**, 2,799 columns checked; startup reported read-only readiness.

The separate test workflow already running in the workspace also reported 6,594 passing tests and one unrelated failure in `tests/vendorBillRollbackRecovery.test.ts` (“keeps new groups on their Master basis”). That failure is outside this quotation batch and was not changed.

## Not done

No publish was started. The code and report are committed on `main`; push through Replit’s Git pane.
