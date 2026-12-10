# VB-EDIT-TABLE-FIT-01

The New/Edit bill table and saved non-hire bill detail table now fit the existing page width on desktop. Description and party names can wrap; Date, Qty, Unit, Rate, and Amount stay on one line. Numeric inputs keep their current font size with reduced padding. Daily/hourly/trip-hire and monthly-hire table layouts were not changed.

Widths: the New/Edit table's fixed columns total at most 852 px when all optional columns are present; Description takes the remaining space. The saved detail table's fixed columns total at most 728 px. Based on the existing 5xl page container, the available table width is about 992 px at both 1280 px and 1440 px viewports, leaving about 140 px and 264 px for Description respectively. At 375 px, the table remains wider than the viewport in the existing horizontal-scroll container and starts at the left with # visible. These are CSS width-budget checks; no authenticated browser visual check was run.

Tests: focused vendor-bill page tests passed, 54/54. The broader vendor-bill tests passed 481/482; the unrelated existing failure is `vendorBillRollbackRecovery.test.ts` (“keeps new groups on their Master basis”). `npm run build` passed.

No calculations, data, database schema, or production settings changed. Nothing was published.
