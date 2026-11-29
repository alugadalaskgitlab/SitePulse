Added Supply orders under Plant with View, Add, Edit, Cancel and Export, using the HMP licence.
Linked plant_supply_orders in both permission maps; other feature lines were unchanged.
Added no role defaults; unticked access stays denied, including legacy Admin access, while Owner retains access.
Focused tests: tests/featureAccess.test.ts passed, 22/22; npm run build passed.
No full suite, database access, migration, data changes or publishing.
