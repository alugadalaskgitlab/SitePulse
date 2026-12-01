# BATCH-A

## Part 1 — Order dispatch counts

- Dispatches using a different mix now count against a sole order line, using that line’s saved mix/version for order quantities. Multi-line mismatches remain unattached, produce a warning, and appear under “Not matched to an order line.”
- The dispatch form lists order mixes first, preselects a sole order mix, and requires acknowledgement when another mix is chosen. The warning distinguishes a sole line from an ambiguous multi-line order.
- Editing an attached dispatch recalculates bitumen, LDO, and aggregate quantities from the effective order mix, and reconciles each dispatch’s stock-ledger totals once across split entries.
- The home tile now shows today’s dispatch count and load weight from the dispatch records.
- Focused tests: 4 files passed, 37 tests passed.
- `npm run build`: passed.
