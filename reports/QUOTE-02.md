# QUOTE-02 — Letterhead quotation and PDF sharing

- The Estimator page now honors a user's main-app save permission before the manager PIN role, so an Estimating Add/Edit user can save; a view-only user remains unable to save.
- Owners can save company details, a PNG/JPEG logo, and a PNG signature under the existing settings storage. The settings screen records who saved and when. It never sends the signature image back, including to the Owner. The image is included only in an approved quotation explicitly approved with “Put my signature”.
- Quotations with the new `content.print` shape show a black-and-white A4 letterhead view. Approved quotations can be downloaded as a text-based A4 PDF or shared using the phone's file share sheet; unsupported devices download instead. The server refuses export for non-approved quotations. Older quotations show “Created before the quotation generator — generate again” and cannot be exported.
- Files changed: `client/public/mix-calculator.html`, `client/src/pages/Quotations.tsx`, `client/src/lib/quotationPdf.ts`, `server/routes.ts`, `tests/quote01Routes.test.ts`, and `tests/quote02Pdf.test.ts`. No other quote button/card, approval rule, rate, calculation, or engine was changed.
- SQL/migration: none. No production database was accessed and no startup data writes were added.
- Tests: QUOTE-01 storage/routes and QUOTE-02 PDF/role checks — **15 passed**. `npm run build` — **passed**.
- Screenshot: the requested 1440px preview attempt showed the sign-in splash because the capture browser has no signed-in session. I did not bypass authentication; the signed-in quotation view could not be visually verified here.
- Not done: publishing and GitHub push. The local commit is on `main`; push from Replit's Git pane.
