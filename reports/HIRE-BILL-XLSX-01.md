# HIRE-BILL-XLSX-01

Saved daily/hourly/trip hire bills now export a Summary sheet and an Equipment sheet using the saved table rows. The Equipment sheet includes date groups, hire/diesel subtotals, Gross, adjustments, and NET PAYABLE; monthly and other bill exports keep their existing workbook path.

Checks: 33 focused tests passed across `wholeBillExport.test.ts` and `HireMonthlyReview.test.ts`. The saved-hire workbook fixture produced two sheets and confirmed hire ₹5,000.00, diesel ₹4,289.01, Gross ₹9,289.01, IT TDS −₹185.78, and NET PAYABLE ₹9,103.23. It also checked numeric formatting, rate formatting, and that text beginning with `=` is not treated as a formula. Existing monthly billing summary tests passed.

Not verified: the development database has no linked daily/hourly/trip hire bills, including 0068/0069 or equivalent records, so I could not export live bills or compare their rows against the PDF. No production access, database changes, full test suite, build, or publishing.
