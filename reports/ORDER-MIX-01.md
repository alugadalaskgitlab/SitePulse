# ORDER-MIX-01

Order-mix percentages now use the same basis as mix templates: bitumen plus aggregate percentages total 100%. Template values copy directly into the order form; saving converts them to the existing aggregate-share storage basis. Existing saved shares are not rewritten.

Order and dispatch views show percentages of total mix. Order lines use the template's current name; saved names remain in mix history.

Focused tests: 32 passed across order calculations, order UI, and route parsing.
Build: `npm run build` passed.
Full suite: 6,412 passed, 3 skipped, 0 failed across 549 test files.

No migration or data changes were made, and production was not accessed.
