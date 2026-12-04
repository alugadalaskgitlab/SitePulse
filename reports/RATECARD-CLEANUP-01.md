# RATECARD-CLEANUP-01

The Plant → Rate Cards page now lists saved rate cards only. “Show repeats” groups likely duplicate names under the same Vendor Master, category, and unit; it only marks suggestions and never removes a card. Existing cards without a Vendor Master link are labelled.

Saved cards can be selected by row or section and deleted together after one confirmation. Single and bulk deletion use the existing Rate Cards cancel permission and write an audit entry per card. New cards must resolve to a Vendor Master record, and the linked ID is saved.

Draft bills with a deleted hire card show “Card deleted — rates kept in this bill.” Saved bill terms and amounts are not changed.

**Where to find it:** Plant → Rate Cards. The deleted-card note appears beside rate-card actions while editing a draft equipment bill.

**Database:** No migration or data changes.

**Checks:** Focused tests passed: 89/89 across six related files. `npm run build` passed.

**Full test suite (run once):** 6,540 passed, 2 failed, 3 skipped across 561 files. The two failures were old assertions expecting the previous empty-section wording. Those assertions were updated, and the affected focused tests now pass; the full suite was not rerun.

**Not done:** Not published. GitHub push must be done from Replit’s Git pane.
