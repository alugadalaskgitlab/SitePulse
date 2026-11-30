BEGIN;
ALTER TABLE plant_shift_logs
  ADD COLUMN run_type text NOT NULL DEFAULT 'production',
  ADD COLUMN sections_run jsonb,
  ADD COLUMN burner_lit boolean NOT NULL DEFAULT false,
  ADD COLUMN problems_found text;
COMMIT;
