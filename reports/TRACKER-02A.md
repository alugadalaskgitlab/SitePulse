# TRACKER-02A

## Part 1 — Expected stock since the last dip

Added one shared projection, used by the tank cards, plant-log saved comparison and existing TANK-02 difference alerts. It starts from the last saved physical quantity, adds tank receipts/decants and subtracts dispatch norm use. Split-party truck rows count once; assignments and physical corrections do not count.

The existing configured cylinder chart matches all five manufacturer figures, including the inverse. Shape calibration takes priority over a linear factor. Missing calibration, times or quantities produce a plain unavailable reason rather than a guessed figure. Existing unscoped decants retain the default-plant scope of their current flow.

Part 1: **59 focused tests passed in 7 files; build passed.** The movement test uses a real disposable PGlite schema and verifies no ledger rows change. Physical figures and Consumption calculations remain unchanged. No application database was accessed or changed.

## Part 2

In progress. No publish.
