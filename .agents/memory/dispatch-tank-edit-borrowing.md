---
name: Dispatch tank-edit borrowing
description: Borrowing history rules when an order-linked truck changes tank or owner.
---

For an order-linked truck, a tank or owner edit must reuse the existing pending borrowing for that truck and material. Update its quantity and tank when a shortfall remains; if none remains, mark that same record cancelled with the actor, system time, and reason `Tank changed on edit`. Never create a second borrowing for the same truck and material. If the borrowing is approved or has replacement activity, block the edit with `Borrowing already settled — undo it first.`

**Why:** The user requires one auditable borrowing history per truck/material; changing the route must not create duplicate debt or silently alter a settled borrowing.

**How to apply:** Recompute the stock shortfall on every tank/owner edit. Keep the existing pending row and append an event when its amount or tank changes; use cancellation metadata when it no longer applies; preserve the settled-state block.
