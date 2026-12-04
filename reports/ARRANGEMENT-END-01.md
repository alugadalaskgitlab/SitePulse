# ARRANGEMENT-END-01

The arrangement detail now has an Owner-only “Correct end date” action for completed or cancelled arrangements. The Owner enters the last working day; the status event takes effect the following day. The correction changes only that event date and writes an audit record with the old and new dates. The detail shows who corrected it and when.

New vendor bills now check the stored arrangement against each trip date. Trips through the last working day stay under the arrangement; later trips are treated as ordinary material or transport trips. Trip records, stored links, saved bills, and arrangement pricing were not changed.

Files changed: `client/src/pages/ExecutionArrangements.tsx`, `server/routes.ts`, `server/storage.ts`, `tests/arrangementStatusHistory.test.ts`, `tests/earthworkArrangementRouteScope.test.ts`, `tests/vendorBillArrangement.test.ts`, and this report.

Tests: 55 passed across five focused arrangement/vendor-bill test files. `npm run build` passed. No migration or SQL was needed. No production access, real arrangement changes, screenshots, or publishing. Full test suite not run as requested.

Not pushed: push `main` from the Replit Git pane.
