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
