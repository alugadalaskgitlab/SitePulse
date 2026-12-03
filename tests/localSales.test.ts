import { describe, expect, it } from "vitest";
import {
  localSaleFinancialYear,
  localSalePaymentBalance,
  localSaleTotals,
  scaledAggregateShares,
} from "../shared/localSales";

describe("LOCAL-SALES-01 calculations", () => {
  it("calculates GST and invoice totals only when the tax bill is selected", () => {
    expect(localSaleTotals(5, 12000, false, 18)).toEqual({
      amount: 60000, gstAmount: 0, totalAmount: 60000,
    });
    expect(localSaleTotals(5, 12000, true, 18)).toEqual({
      amount: 60000, gstAmount: 10800, totalAmount: 70800,
    });
  });

  it("reports due, part-paid, paid, and advance balances", () => {
    expect(localSalePaymentBalance(1000, []).state).toBe("Due");
    expect(localSalePaymentBalance(1000, [300])).toMatchObject({ state: "Part paid", balance: 700 });
    expect(localSalePaymentBalance(1000, [400, 600])).toMatchObject({ state: "Paid", balance: 0 });
    expect(localSalePaymentBalance(1000, [1100])).toMatchObject({ state: "Advance", advance: 100 });
  });

  it("numbers sales within the financial year and scales aggregate shares", () => {
    expect(localSaleFinancialYear("2026-03-31")).toBe("25-26");
    expect(localSaleFinancialYear("2026-04-01")).toBe("26-27");
    expect(scaledAggregateShares([30, 20, 50])).toEqual([30, 20, 50]);
    expect(scaledAggregateShares([45, 30, 75])).toEqual([30, 20, 50]);
  });
});
