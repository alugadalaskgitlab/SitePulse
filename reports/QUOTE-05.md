# QUOTE-05 — Quotation rate grids

- Quotation tables now group MT/cum rates by bitumen percentage and area rates by bitumen percentage and compacted thickness. Rate calculations and raw `content.rates` values are unchanged.
- The generator defaults its scope from the saved estimate, previews safe letterhead details without the signature, and omits “by Unknown” when the saver name is missing.
- Screens: **Estimator → Mix Calculator → Create quotation from saved estimate → preview**.
- Files changed: `client/public/mix-calculator.html`, `server/routes.ts`, `tests/quote01Routes.test.ts`, and `tests/quote05Generator.test.ts`.
- SQL/migration: none.
- Tests: QUOTE-01 through QUOTE-05 focused tests — **35 passed**. `npm run build` passed. No full suite or screenshots, as instructed.
- Startup readiness reported ready; no migration or startup data write was added.
- Not published. Push the `main` commit from the Git pane; shell push is unavailable here.
