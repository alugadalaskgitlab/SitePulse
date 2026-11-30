# DIESEL-04 — Diesel verification before approval

## Part 1 — Verification and approval gate

- Added migration `0084_diesel_requirement_verification.sql`; its only changes are six nullable verification fields and the required `false` default on `approved_without_verification`.
- Exact SQL:
  ```sql
  BEGIN;
  ALTER TABLE diesel_requirements ADD COLUMN IF NOT EXISTS verified_by text;
  ALTER TABLE diesel_requirements ADD COLUMN IF NOT EXISTS verified_at text;
  ALTER TABLE diesel_requirements ADD COLUMN IF NOT EXISTS verify_remarks text;
  ALTER TABLE diesel_requirements ADD COLUMN IF NOT EXISTS approved_without_verification boolean NOT NULL DEFAULT false;
  ALTER TABLE diesel_requirement_items ADD COLUMN IF NOT EXISTS verified_qty real;
  ALTER TABLE diesel_requirement_items ADD COLUMN IF NOT EXISTS verify_reason text;
  COMMIT;
  ```
- Applied to `sitelog_dev` and `heliumdb`; all six columns are present in both. Existing approved/purchased rows were not changed by the migration.
- Startup readiness passed on the development app: `ready: true`; no startup schema repair was added.
- Added Verify and Send back actions, per-line reason validation, raiser attribution for send-back notices, and server-side approval enforcement. Only Owner can explicitly approve without verification; that choice is saved in the new flag.
- Notifications reuse the existing diesel requirement section-notification path for raised/verified steps and the existing raiser notification for send-back; no new notification path was added.
- Focused tests: 59 passed across five files. `npm run build` passed.
- Full suite is deferred until Part 2, as requested. No production access or publishing.
