# QUOTE-01 — Saved estimates and quotation approvals

- Saved estimates now show the last saver, India date/time, and working or locked version. After loading an estimate, use **Create quotation** beside the saved-estimate controls; the action freezes the saved estimate state and opens the Quotations page.
- `/admin/quotations` lists submissions. Select a quotation to review its saved party, items, specification inputs, rate tables, prime/tack inputs, terms, layout settings, and status history. The Owner-only main-menu link and approval/return controls are in place. Per the Owner's choice, access continues to use the existing Mix Calculator permission; no new permission line or role grant was added.
- Files for this batch: `shared/schema.ts`, `migrations/0092_quote_approval_and_estimate_versions.sql`, `server/storage.ts`, `server/routes.ts`, `client/src/App.tsx`, `client/src/components/HubShell.tsx`, `client/src/pages/Quotations.tsx`, `client/public/mix-calculator.html`, `tests/quote01Storage.test.ts`, and `tests/quote01Routes.test.ts`.
- Migration SQL, applied only to `sitelog_dev` and `heliumdb`:

```sql
ALTER TABLE mix_estimates
  ADD COLUMN updated_by_name text;

ALTER TABLE mix_estimates
  ADD COLUMN current_version_no integer NOT NULL DEFAULT 1;

ALTER TABLE mix_estimates
  ADD COLUMN locked_by_quotation_id integer;

CREATE TABLE quotations (
  id serial PRIMARY KEY,
  quote_no text,
  estimate_id integer NOT NULL REFERENCES mix_estimates(id),
  estimate_version_no integer NOT NULL,
  estimate_state text NOT NULL,
  content jsonb NOT NULL,
  status text NOT NULL DEFAULT 'submitted',
  submitted_by integer,
  submitted_by_name text NOT NULL,
  submitted_at timestamp NOT NULL DEFAULT now(),
  returned_by_name text,
  returned_at timestamp,
  return_note text,
  approved_by_name text,
  approved_at timestamp,
  signed boolean NOT NULL DEFAULT false,
  marked_draft boolean NOT NULL DEFAULT false,
  revision_of integer,
  estimate_changed_by_name text,
  estimate_changed_at timestamp,
  CONSTRAINT quotations_status_check
    CHECK (status IN ('submitted', 'returned', 'estimate_changed', 'approved'))
);

CREATE UNIQUE INDEX quotations_quote_no_uq ON quotations (quote_no);
CREATE INDEX quotations_estimate_submitted_idx ON quotations (estimate_id, submitted_at);

CREATE TABLE mix_estimate_versions (
  id serial PRIMARY KEY,
  estimate_id integer NOT NULL REFERENCES mix_estimates(id) ON DELETE CASCADE,
  version_no integer NOT NULL,
  version_name text NOT NULL,
  state text NOT NULL,
  total_mt real,
  total_amt real,
  quotation_id integer REFERENCES quotations(id),
  locked_by_name text NOT NULL,
  locked_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX mix_estimate_versions_estimate_version_uq
  ON mix_estimate_versions (estimate_id, version_no);
```

- Database check: both development databases have the expected new tables, columns, indexes, and status constraint; both new tables contain zero rows. No production database was accessed. The application reported read-only startup readiness (`ready: true`, 2,788 columns checked); no startup migration or data-writing repair was added.
- Tests: focused storage, route, and existing mix-estimate tests — **10 passed**. `npm run build` — **passed**. No screenshot or browser check was run.
- Full suite: not rerun for this batch. The existing full-suite workflow log records one unrelated failure in `tests/vendorBillRollbackRecovery.test.ts` (`keeps new groups on their Master basis`); no change was made to that test or its code.
- Not included: printing, PDF, WhatsApp, or a quotation generator. The existing “📄 Quote” button and “Custom Scope Quotation” card were not changed. Publishing was not done.
- The changes are committed on `main`. This environment cannot push to GitHub; push the `main` branch from Replit's Git pane.
