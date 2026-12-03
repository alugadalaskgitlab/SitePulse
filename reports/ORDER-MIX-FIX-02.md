# ORDER-MIX-FIX-02

## What changed
- Mix corrections now block only stock-taking corrections that would leave a negative balance; givebacks are allowed.
- Dispatch creation and edits validate bitumen and LDO against the linked order mix. Failed saves show the server message, and linked trucks show the saved order mix name and bitumen percentage.
- Tank or owner edits reverse and repost bitumen/LDO movements in one transaction. Pending borrowing is reused and updated, or cancelled with the actor, system time, and reason `Tank changed on edit`. Approved or replaced borrowing blocks the edit with `Borrowing already settled — undo it first.`
- The cancellation fields provide the visible `cancelled` state while leaving the existing borrowing status values and constraints unchanged.
- The existing DispatchPro queue logic was left unchanged; tank-only edits do not queue a send.

## Files and database
Changed `client/src/pages/PlantDispatches.tsx`, `server/plantSupplyOrderService.ts`, `server/routes.ts`, `server/storage.ts`, `shared/schema.ts`, `migrations/0086_plant_supply_borrowing_tank_cancel.sql`, and focused tests in `tests/orderMixFix01.test.ts`, `tests/stockSync01.test.ts`, and `tests/plant01Dispatches.test.tsx`.

The existing stock-ledger index allows only one dispatch row per truck, material, and party. Routed edits therefore keep old rows and use linked adjustment rows for the reversal and new tank/owner movement.

The only schema change adds these columns to `plant_supply_borrowings`:

```sql
ALTER TABLE plant_supply_borrowings
  ADD COLUMN IF NOT EXISTS tank_number integer,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamp,
  ADD COLUMN IF NOT EXISTS cancelled_by_user_id integer,
  ADD COLUMN IF NOT EXISTS cancelled_by_name text,
  ADD COLUMN IF NOT EXISTS cancellation_reason text;
```

The table was checked before applying: none of the five columns existed. The migration was applied and verified in `sitelog_dev` and `heliumdb`. No existing rows were changed, no production database was accessed, and no startup data-writing step was added or run.

## Verification
- Focused tests: 31 passed.
- `npm run build`: passed.
- Full test suite: 6,474 passed, 3 skipped, 0 failed (550 test files passed, 2 skipped).
- Not published.
