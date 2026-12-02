BEGIN;

ALTER TABLE equipment_usage
  ADD COLUMN IF NOT EXISTS verification_status text,
  ADD COLUMN IF NOT EXISTS verified_by_user_id integer,
  ADD COLUMN IF NOT EXISTS verified_by_user_name text,
  ADD COLUMN IF NOT EXISTS verified_at timestamp,
  ADD COLUMN IF NOT EXISTS verification_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'equipment_usage_verification_status_check'
      AND conrelid = 'equipment_usage'::regclass
  ) THEN
    ALTER TABLE equipment_usage
      ADD CONSTRAINT equipment_usage_verification_status_check
      CHECK (verification_status IS NULL OR verification_status IN (
        'running', 'awaiting_verification', 'verified'
      ));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS equipment_usage_diesel_topups (
  id serial PRIMARY KEY,
  equipment_usage_id integer NOT NULL REFERENCES equipment_usage(id) ON DELETE CASCADE,
  litres real NOT NULL CHECK (litres > 0),
  source text NOT NULL CHECK (source IN ('plant_stock', 'direct_purchase', 'contractor')),
  recorded_at timestamp NOT NULL DEFAULT now(),
  recorded_by_user_id integer,
  recorded_by_user_name text
);

CREATE INDEX IF NOT EXISTS equipment_usage_diesel_topups_usage_id_idx
  ON equipment_usage_diesel_topups (equipment_usage_id);

COMMIT;
