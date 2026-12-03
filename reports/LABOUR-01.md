# LABOUR-01 — Shared labour section

## What changed

Added one labour section for contractor gangs and individual workers. It supports prior-name suggestions, new names, uppercase storage, day-type totals, a duplicate-name warning, and the person and time that saved each block. Existing labour and shift-manpower records remain unchanged and read-only; new entries are included alongside them in the related summaries.

## Where to find it

- Site DPR: the shared Labour section in both Guided and Detailed create/edit forms.
- Plant shift log: the Labour section on the shift-log form.
- Daily work log: choose Plant or Site office; Head office and Plant office do not get the section.
- Read-only totals and entries: DPR detail, Plant daily report, and shift-log manpower review.

The shared component was visually checked with sample entries at 1440 px and 390 px. Historical rows do not store day type, so their existing counts are preserved; new man-days are calculated from the new entries.

## Database

Migration `0089_shared_labour_blocks.sql` was applied to development databases `sitelog_dev` and `heliumdb`. Both new tables and their indexes are created with ADD-only SQL:

```sql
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
```

Application startup reported read-only readiness and `ready: true`; it did not run a data repair. No permissions, billing, payments, or existing records were changed. Production was not accessed.

## Checks

- Focused tests: **213 passed** across 13 files.
- `npm run build`: **passed**.
- Full test suite: **6,506 passed, 1 skipped; 0 failed** across 556 files.
- The full suite ran against a temporary local database loaded with the development schema only; it contained no business rows. No production database was accessed.

## Not done

The app was not published, as requested.
