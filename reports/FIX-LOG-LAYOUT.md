# FIX-LOG-LAYOUT — Plant shift-log readings

## What changed

- Opening and closing readings now use the same Card, CardHeader and CardContent wrappers as Day details. The other folded section cards share that outer border and padding.
- Each readings table has one heading row: **Tank | Dip (cm) | Stock | Photo**. Desktop rows stay on one line, with narrow, right-aligned dip inputs and plain, right-aligned stock text.
- On phones, tank names occupy the first line; the dip input, calculated stock and photo cell occupy the second line. Removed `[dip cm]` from labels.
- Dryer tank and dryer meter share a compact line. Closing readings display the already-selected dryer tank without adding another selection or changing its value.
- Boiler meter folds start closed, including when readings are prefilled.
- Existing opening-photo controls open through small camera buttons; saved photos show a tick and can be viewed on tap. The existing camera handles capture and upload unchanged. Its redundant optional caption is visually hidden in the dialog.
- **Owner-approved clarification:** preserve existing photo availability and rules. Unsupported Photo cells, including closing rows, show a dash; no new closing-photo storage or save behavior was added. Required markers are conditional, not applied to the page's existing optional opening-photo controls.

## Files

- `client/src/pages/PlantShiftLog.tsx` — presentation changes only, including small local table/photo presentation components.
- `tests/plant01ShiftLog.test.tsx` — layout and photo presentation assertions; existing save, finalize, DG and run-type tests retained.
- `reports/FIX-LOG-LAYOUT.md` — this report.

`TankDipCamera.tsx` was inspected with permission, but not changed. No calculations, save payloads, photo requirements, alerts, permissions, database schema or stored records were changed.

## Two screenshot checks

Exactly two screenshots were captured from an **unsaved test-rendered new-log fixture**, using the actual page's rendered cards and application CSS with sample readings. These were not authenticated-session screenshots. Only Day details, Opening readings and Closing readings were included in the fixture; no real log was created or saved.

- **1440 px laptop:** card edges and padding aligned; tank names, dips, stock and photo cells stayed in their columns. No visible overlap or content extending outside the cards.
- **390 px phone:** tank rows used two lines; inputs, stock and photo cells remained within the cards and screen. No visible horizontal overflow or overlap. The dryer-tank caption was shortened by its selector; afterwards its column was given a fixed 5 rem width and the meter received the remaining space. No additional screenshot was taken.

Screenshots are retained locally, outside Git, at `generated-artifacts/fix-log-layout/laptop.jpg` and `generated-artifacts/fix-log-layout/phone.jpg`.

The temporary fixture page was removed and is absent from the final build output. No other browser checks were performed.

## Verification

- Focused: `npx vitest run tests/plant01ShiftLog.test.tsx --maxWorkers=1` — **17 passed**.
- `npm run build` — **passed** after the final layout adjustment; existing bundle-size warnings only.
- Full suite, run **once** with two workers: **6,458 passed, 0 failed, 3 skipped** across **551 test files** (6,461 tests total). Process exited successfully.
- Development restart before screenshots: read-only startup readiness passed, `ready: true`, 2,593 columns checked.
- No `npm run check`, migration, production database access, real-data changes or publishing.
