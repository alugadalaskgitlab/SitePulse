# OWNER-DPR-DIESEL-01

## Part A — Owner DPR corrections
- Owners now save all reviewed, approval-required corrections directly through the existing apply path. Blocked changes and existing validation rules remain in force. Other roles still require a different administrator to approve.
- A1: The Owner equipment correction saved immediately. The correction history recorded the Owner, reason and time, and showed the draft bill impact. The bill row stayed at 6.5 hours and ₹500.
- A2: The non-Owner administrator's correction stayed pending; self-approval was rejected; the Owner approved it.

## Part B — Vendor-diesel recovery
- Vendor-responsibility hire now proposes recovery for all recorded DPR and Plant diesel issues, regardless of source. Each date uses its latest available HSD purchase rate on or before that date. Accept, Edit and Ignore are recorded in the saved statement with the deciding user and system time. Unpriced dates disable Accept. Edit and Ignore require a reason.
- B1: 30 L × ₹90 = ₹2,700; 20 L × ₹100 = ₹2,000; total proposal ₹4,700 for 50 L. At 10 hours × ₹1,000, gross hire is ₹10,000. Accept gives ₹5,300 before other bill adjustments; editing recovery to ₹4,500 gives ₹5,500; Ignore leaves ₹10,000. Missing Edit/Ignore reasons are rejected.
- B2: `vendor_hlc_norm` remains reimbursement-only; no vendor-diesel advance recovery is applied.
- B3: Existing HLC logic remains unchanged. Its fixture calculates 5 L excess × ₹105 = ₹525 and ₹89,475 net.
- B4: Saved statements remain frozen; non-draft bill edits are rejected. No existing bill was recalculated.
- Saved draft detail shows the decision audit. Vendor recovery is included in the hire net and bill summary, PDF and Excel. Old vendor bills without a saved recovery decision retain their prior export layout.

## Verification and safety
- Focused DPR, hire and vendor-bill checks: 109 passed.
- `tests/vendorBillRollbackRecovery.test.ts`: 9 passed; one unrelated existing assertion fails in “keeps new groups on their Master basis” because the saved trip rate card is accepted although the test expects rejection. This basis behavior was not changed in this batch.
- `npm run build`: passed.
- Tests used isolated PGlite fixtures only. No development or production database was accessed or changed. No migration was needed; nothing was published.
- Full test suite was not run.
