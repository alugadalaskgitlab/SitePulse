---
name: Equipment usage verification
description: Preserves the distinction between equipment movement status and operational verification.
---

Keep `equipment_usage.status` semantics unchanged: `open` means equipment was sent to another site. Track an entry's running, awaiting-verification, and verified lifecycle separately.

Top-ups are separate child events. Their litres and source remain in the event history, while the baseline stock-ledger row represents total diesel less the top-up amounts. A verified entry is locked.

**Why:** The existing equipment movement lifecycle depends on the meaning of `status`, and mixing top-ups into the baseline ledger would double-count later edits or reconciliation.

**How to apply:** When changing Plant Equipment Usage, equipment movement, or diesel-ledger reconciliation, preserve the sent-to-site meaning, keep top-up events separate from the baseline usage entry, and reject edits to verified entries.
