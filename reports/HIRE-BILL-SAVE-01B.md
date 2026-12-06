# HIRE-BILL-SAVE-01B

- Fixed Vendor Bills so pulled non-monthly hire, HSD reimbursement, and operator/driver bata lines are checked against the selected vendor, site, period, activity, and saved rate before saving. Material and transport auto-lines still use their existing checks.
- The vendor-bill screen now sends the pulled group ID needed for verification; monthly hire requests and calculations are unchanged. Reconciled hire-group rows remain the billed charge, avoiding a duplicate line.
- No migration, database/data change, production access, or publishing.
- Focused vendor-bill tests: 8 files passed, 115 tests passed. Full test suite and build were not run; this batch requested vendor-bill tests only.
- Committed on `main`. Push it to GitHub from Replit's Git pane. Nothing was published.
