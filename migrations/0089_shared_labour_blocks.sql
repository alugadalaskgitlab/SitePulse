CREATE TABLE labour_blocks (
  id SERIAL PRIMARY KEY,
  source_type TEXT NOT NULL CHECK (source_type IN ('dpr', 'plant_shift_log', 'day_work_log')),
  source_id INTEGER NOT NULL,
  work_date DATE NOT NULL,
  site_id INTEGER REFERENCES sites(id) ON DELETE SET NULL,
  plant_name TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('contractor', 'individual')),
  contractor_name TEXT,
  work_done TEXT NOT NULL,
  group_for_billing BOOLEAN NOT NULL DEFAULT FALSE,
  group_name TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_by_user_id INTEGER REFERENCES users(id),
  updated_by_name TEXT,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  CONSTRAINT labour_blocks_group_check CHECK (
    (group_for_billing = FALSE AND group_name IS NULL)
    OR (kind = 'individual' AND group_for_billing = TRUE AND group_name IS NOT NULL)
  )
);

CREATE INDEX labour_blocks_source_idx ON labour_blocks (source_type, source_id);
CREATE INDEX labour_blocks_work_date_idx ON labour_blocks (work_date);

CREATE TABLE labour_block_workers (
  id SERIAL PRIMARY KEY,
  block_id INTEGER NOT NULL REFERENCES labour_blocks(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  gender TEXT NOT NULL CHECK (gender IN ('M', 'F')),
  day_type TEXT NOT NULL CHECK (day_type IN ('full_day', 'half_day', 'four_hours', 'two_hours')),
  man_days NUMERIC(5, 2) NOT NULL
);

CREATE INDEX labour_block_workers_block_idx ON labour_block_workers (block_id);
