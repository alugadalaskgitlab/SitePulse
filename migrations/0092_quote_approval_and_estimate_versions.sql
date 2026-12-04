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
