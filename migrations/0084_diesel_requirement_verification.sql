BEGIN;
ALTER TABLE diesel_requirements ADD COLUMN IF NOT EXISTS verified_by text;
ALTER TABLE diesel_requirements ADD COLUMN IF NOT EXISTS verified_at text;
ALTER TABLE diesel_requirements ADD COLUMN IF NOT EXISTS verify_remarks text;
ALTER TABLE diesel_requirements ADD COLUMN IF NOT EXISTS approved_without_verification boolean NOT NULL DEFAULT false;
ALTER TABLE diesel_requirement_items ADD COLUMN IF NOT EXISTS verified_qty real;
ALTER TABLE diesel_requirement_items ADD COLUMN IF NOT EXISTS verify_reason text;
COMMIT;
