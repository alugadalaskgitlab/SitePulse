BEGIN;
ALTER TABLE bitumen_dip_readings ADD COLUMN IF NOT EXISTS entry_evidence jsonb;
ALTER TABLE ldo_dip_readings ADD COLUMN IF NOT EXISTS entry_evidence jsonb;
COMMIT;
