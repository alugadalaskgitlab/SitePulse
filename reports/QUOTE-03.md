# QUOTE-03 — Generate a quotation from a saved estimate

- The saved Mix Calculator estimate now opens a quotation form with party details, mix variants, scope, units, coat options, terms, warnings, and a live print preview. Rates come from the calculator's existing `computeRate`; the estimate is not changed.
- The quotation stores its print layout, all selected inputs, raw calculated rates, estimate name/version, and the saved estimate snapshot required by the existing approval check. The existing QUOTE-01 submission and QUOTE-02 print/PDF flows remain in place.
- Files changed: `client/public/mix-calculator.html`, `client/public/quotation-generator.js`, `tests/quote03Generator.test.ts`, and this report. No server routes, permissions, schema, or database data were changed.
- SQL/migration: none.
- Tests: focused QUOTE-01/02/03 tests — **21 passed**. `npm run build` — **passed**. No full test suite or screenshots were run, as instructed.
- The party name is saved as typed. The existing QUOTE-02 renderer/PDF was left unchanged; it continues to apply its existing party-name formatting.
- Not done: publishing. The local `main` branch must be pushed from Replit's Git pane; shell push is not available here.
