## Part 1 — Run type

Added Production, Trial run and Maintenance run fields. Production remains the default; a trial or maintenance form hides production-only inputs, records sections and problems, and asks for LDO only when the burner is lit. The existing one-log-per-plant-per-day rule is unchanged.

Migration: `0083_plantlog_run_type.sql`

```sql
BEGIN;
ALTER TABLE plant_shift_logs
  ADD COLUMN run_type text NOT NULL DEFAULT 'production',
  ADD COLUMN sections_run jsonb,
  ADD COLUMN burner_lit boolean NOT NULL DEFAULT false,
  ADD COLUMN problems_found text;
COMMIT;
```

Applied to sitelog_dev and heliumdb. Focused tests: 12 passed. `npm run build`: passed.

## Part 2 — Dip reminders

Trial and maintenance runs with the burner off now skip bitumen and LDO dip alerts and reminders. When the burner is lit, only LDO readings are checked. Production reminders retain their existing behavior.

Focused alert tests: 8 passed. `npm run build`: passed.
