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
