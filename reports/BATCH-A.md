# BATCH-A

## Part 1 — Order dispatch counts

- Dispatches using a different mix now count against a sole order line, using that line’s saved mix/version for order quantities. Multi-line mismatches remain unattached, produce a warning, and appear under “Not matched to an order line.”
- The dispatch form lists order mixes first, preselects a sole order mix, and requires acknowledgement when another mix is chosen. The warning distinguishes a sole line from an ambiguous multi-line order.
- Editing an attached dispatch recalculates bitumen, LDO, and aggregate quantities from the effective order mix, and reconciles each dispatch’s stock-ledger totals once across split entries.
- The home tile now shows today’s dispatch count and load weight from the dispatch records.
- Focused tests: 4 files passed, 37 tests passed.
- `npm run build`: passed.

## Part 2 — LDO from tank dips

- LDO use now includes each tank’s calibrated opening-to-closing dip change and receipts assigned to that tank. Boiler/dryer use follows the measured, dip-minus-meter, separate-tank dip, 30-day dip-measured estimate, or unsplit dip order.
- The shift summary, end-of-day reconciliation, and fuel norm-vs-actual card now use the same LDO total. Missing closing dips show “Closing dips not entered” instead of a total or variance.
- The opening-gap warning now says “L used between pre-heat end and plant start (dips)” and remains limited to comparisons with both tanks’ readings at both points.
- Focused tests: 2 files passed, 26 tests passed, including cases a–e and the 342 MT example.
- `npm run build`: passed.
- No migration or data changes.

## Part 3 — Save incomplete plant records as drafts

- Heating sessions are finalized on save only when an end time is entered and every entered opening has its matching closing reading. Incomplete sessions stay saved and show “Saved. Enter closing readings later.”
- Shift logs show “Close day” only when plant stop time and required closing readings are present. Incomplete logs save as drafts with “Saved. Enter closing readings later.”, and the server blocks direct finalization until those requirements are met.
- Plant Stock equipment usage now requires an opening tank balance for positive issues; a closing balance is required only when the entry is being closed. Missing prior balances show “Previous closing missing. Enter today's opening.”; differences from a valid previous closing are displayed.
- Dispatch, shift-log, heating-session, equipment-opening, and server off-order notices use the shortened wording requested for this follow-up.
- Focused tests: 6 files passed, 72 tests passed, including dispatch messages, draft saves, equipment opening/closing validation, and destination updates.
- `npm run build`: passed.
- The first full-suite run exposed three validation/test-fixture failures. The shared validator now preserves closing checks by default, open equipment entries explicitly opt out, and incoming/stock-shortage fixtures include their required readings. Final full suite: 547 files passed, 2 skipped; 6,433 tests passed, 3 skipped.
- No migration or data changes.
