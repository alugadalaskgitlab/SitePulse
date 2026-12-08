# HIRE-BILL-TRIPS-01

Saved hire bills now use recorded site-material trips and truck dispatches when the saved daily log has no positive trip count. Rows match by equipment ID or by registration after removing spaces and hyphens and ignoring case; each source record is counted once. Cancelled or deleted site-material trips are excluded. Descriptions omit zero-trip text and use singular “trip” for a count of one. The Excel Equipment sheet now formats its # column as whole numbers.

Read-only development data showed 9 site-material trips for TS15UA7839 on 18 Sep 2026, 9 for TS15UF 4470 on 18 Sep, and 8 for TS15UF 4308 on 19 Sep. No linked development saved bills were available to export, so display and export behavior was checked with fixtures instead.

Checks: 98 focused tests passed across five files, including vendor-bill display, recorded-trip matching, Excel/PDF export, and monthly hire. The saved-bill fixture retained Gross ₹25,339.33 and NET PAYABLE ₹24,832.54. Excel row numbers 1, 2, and 3 use whole-number formatting. `npm run build` passed.

No schema or data changes, production access, full test suite, live saved-bill export comparison, or publishing.
