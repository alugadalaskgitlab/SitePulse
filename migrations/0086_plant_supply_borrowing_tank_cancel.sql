ALTER TABLE plant_supply_borrowings
  ADD COLUMN IF NOT EXISTS tank_number integer,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamp,
  ADD COLUMN IF NOT EXISTS cancelled_by_user_id integer,
  ADD COLUMN IF NOT EXISTS cancelled_by_name text,
  ADD COLUMN IF NOT EXISTS cancellation_reason text;
