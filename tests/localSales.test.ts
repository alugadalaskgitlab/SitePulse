import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import {
  localSaleFinancialYear,
  localSalePaymentBalance,
  localSaleTotals,
  scaledAggregateShares,
  localSaleAggregateShares, localSaleMixTotal,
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

describe("LOCAL-SALES-02 aggregate percentages", () => {
  it("adds the nullable column without changing legacy rows and permits rerunning the exact migration", async () => {
    const pg = new PGlite();
    try {
      await pg.exec("CREATE TABLE plant_local_sales (id integer PRIMARY KEY, buyer_name text); INSERT INTO plant_local_sales VALUES (1, 'Existing buyer');");
      const migration = readFileSync(new URL("../migrations/0088_local_sale_aggregate_shares.sql", import.meta.url), "utf8");
      await pg.exec(migration);
      await pg.exec(migration);
      expect((await pg.query("SELECT * FROM plant_local_sales")).rows).toEqual([{ id: 1, buyer_name: "Existing buyer", aggregate_shares: null }]);
    } finally { await pg.close(); }
  });
  it("scales template aggregates to the share left after bitumen and accepts only a 100% mix", () => {
    const shares = localSaleAggregateShares([{ materialId: 1, percent: 30 }, { materialId: 2, percent: 70 }], 4);
    expect(shares).toEqual([{ materialId: 1, percent: 28.8 }, { materialId: 2, percent: 67.2 }]);
    expect(localSaleMixTotal(4, shares).valid).toBe(true);
    expect(localSaleMixTotal(4, [{ materialId: 1, percent: 95.99 }]).valid).toBe(true);
    expect(localSaleMixTotal(4, [{ materialId: 1, percent: 95.98 }]).valid).toBe(false);
    expect(localSaleMixTotal(4, [{ materialId: 1, percent: -1 }, { materialId: 2, percent: 97 }]).valid).toBe(false);
  });
});
