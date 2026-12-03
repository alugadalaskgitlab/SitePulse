# HIRE-DIESEL-01

Hired equipment can be filtered by vendor and machine type. Equipment Master supports per-hour and per-kilometre diesel norms; hired vendors who fill diesel can receive a reviewed HSD-at-norm bill line. Same-vehicle site trips are excluded only on billed hire days. Accept, edit and ignore choices are recorded with the user and system time in the existing audit log.

Find the filters and norm fields in Plant → Master → Equipment. Find the HSD reimbursement and covered-trip details while preparing a Vendor Bill.

Migration SQL (applied to development databases `sitelog_dev` and `heliumdb` only):

```sql
ALTER TABLE equipment_master
  ADD COLUMN diesel_norm_basis TEXT;

ALTER TABLE equipment_master
  ADD COLUMN km_per_litre REAL;
```

Neither development database has a CHECK constraint on `hire_diesel_responsibility`. Both new columns were verified in both databases. Startup readiness passed (`ready: true`); startup remained read-only.

Tests: focused equipment, performance, hire-billing and Vendor Bill tests passed (353 tests across 17 files). `npm run build` passed. The full suite had 555 passing, 2 skipped and 1 timeout in `client/src/components/permissions/integration.test.tsx`; that permissions test and its files are unrelated to this batch and were not changed.

No production database was accessed. No existing bill, payment, deduction, trip or DPR record was changed. The app was not published.
