# HIRE-BILL-DETAIL-03

Saved daily/hourly/trip bills now recognize `hire_statement` lines, pair diesel by equipment and date, and show vehicle details from linked saved records; monthly hire keeps its old layout.
Files: `client/src/pages/VendorBills.tsx`, `server/storage.ts` (read-only equipment details), and three focused vendor-bill test files.
Tests: 3 focused files passed, 74 tests. `npm run build` passed.
No database, data, migration, production, or publish changes. Commits are on `main`; push from Replit’s Git pane.
The earlier local `main` commit also includes the mockup registry edit that was already present before this batch; this batch did not change it.
