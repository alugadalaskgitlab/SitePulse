# HIRE-RATE-PERDAY-01

## What changed

### Part A — daily, hourly, and trip hire on bills
- Each plant activity day uses its recorded daily, hourly, or trip basis. If the activity has no recorded basis and multiple cards could apply, the bill requires a per-day choice instead of guessing.
- A missing matching card blocks the pull and identifies the basis needed.
- A mixed-basis example totals ₹12,628: 16 Sep daily, 1 × ₹5,500 = ₹5,500; 17 Sep hourly, 7.92 × ₹900 = ₹7,128.
- The saved mixed-basis bill reopens with both rates intact. PDF and Excel checks confirm both daily and hourly rows and the total are present.
- The existing single-card daily tipper and diesel reimbursement behavior remains covered by its regression tests. Monthly hire behavior was not changed.

### Part B — Equipment Rate Cards
- Equipment hire cards now appear in a table inside the Equipment section, with machine, basis, rate, unit, diesel terms, norm, bata, saved-by/time, Edit, and Delete columns.
- ADD ROW opens the existing hire-card form. Existing hire cards keep their existing save/edit flow.
- Old ordinary equipment rows that overlap a hire card remain visible and editable, but are gray and labelled “Old rate – not used for hire bills.”
- Saving aliases updates each saved row by its own ID. Equipment hire cards are excluded from those alias updates; new manual rows still use the existing bulk-upsert route.

## Where to find the screens
- **Vendor bills:** Procurement → Vendor Bills. Start or edit an equipment hire bill and use the pull controls to select the per-day basis when needed.
- **Rate Cards:** Procurement → Rate Cards → Equipment. Equipment hire cards are in the Equipment section; use ADD ROW to add one.

## Database changes
- No migration or SQL was needed. No production database, records, or settings were changed.
- Exact migration SQL: none.

## Verification
- Focused vendor-bill, hire, rate-card, export, and route tests: **13 files passed, 267 tests passed**.
- `npm run build`: **passed**. The build printed existing stale Browserslist data and large-chunk warnings; neither failed the build.

## Not done
- The full test suite was not run.
- Nothing was published. Push the commits from the Replit Git pane when ready.
