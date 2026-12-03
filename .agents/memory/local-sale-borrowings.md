---
name: Local sale borrowings
description: Storage model and shared UI for borrowings created by local HMP sales.
---

Local-sale borrowings use separate tables; do not add them to `plant_supply_borrowings`.

**Why:** Supply-order borrowings require an order relationship, while local sales have a separate sale-and-dispatch lifecycle. The Owner explicitly approved separate storage.

**How to apply:** Show local-sale borrowings beside order borrowings in the shared Borrowed views, label each with its LS number, and preserve the common statuses and actor/time history.
