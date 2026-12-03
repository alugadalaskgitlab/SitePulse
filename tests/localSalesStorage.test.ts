import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import * as schema from "../shared/schema";
import { calculateStockLedgerNet } from "../shared/stockUnits";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("../server/db", () => ({ get db() { return holder.db; }, pool: {} }));
vi.mock("../server/stockLedgerBalance", async importOriginal => {
  const actual = await importOriginal<typeof import("../server/stockLedgerBalance")>();
  return { ...actual, lockStockBalanceKeys: vi.fn(async () => {}) };
});

let pg: PGlite;
let sales: typeof import("../server/localSales");
const date = "2026-12-03";
const actor = { userId: 11, name: "Fixture Owner" };
const ids = { bitumen: 41, aggregate: 42, ldo: 43, hlc: 1, donor: 2, template: 9 };

beforeAll(async () => {
  pg = new PGlite();
  const needed = [
    schema.appSettings, schema.auditLogs, schema.dispatchProOutbox, schema.materialReceipts, schema.mixTemplateComponents,
    schema.mixTemplates, schema.parties, schema.plantLocalSaleBorrowingEvents,
    schema.plantLocalSaleBorrowingReplacements, schema.plantLocalSaleBorrowings,
    schema.plantLocalSalePayments, schema.plantLocalSales, schema.plantMaterials,
    schema.plantMoneyHeldMovements, schema.sites, schema.stockBalances, schema.stockLedger,
    schema.truckDispatches,
  ];
  for (const table of needed) {
    const config = getTableConfig(table as PgTable);
    await pg.exec(`CREATE TABLE "${config.name}" (${config.columns.map(column =>
      `"${column.name}" ${column.getSQLType()}${column.primary ? " PRIMARY KEY" : ""}`,
    ).join(",")})`);
  }
  holder.db = drizzle(pg, { schema });
  sales = await import("../server/localSales");
}, 60_000);

afterAll(async () => pg?.close());

beforeEach(async () => {
  vi.restoreAllMocks();
  for (const table of [
    "plant_local_sale_borrowing_replacements", "plant_local_sale_borrowing_events",
    "plant_local_sale_borrowings", "plant_money_held_movements", "plant_local_sale_payments",
    "plant_local_sales", "truck_dispatches", "stock_ledger", "stock_balances",
    "material_receipts", "dispatchpro_outbox", "mix_template_components", "mix_templates", "plant_materials",
    "parties", "app_settings", "sites", "audit_logs",
  ]) await pg.exec(`TRUNCATE "${table}" RESTART IDENTITY`);

  await holder.db.insert(schema.parties).values([
    { id: ids.hlc, name: "HIGH LANE CONSTRUCTIONS", isActive: 1 },
    { id: ids.donor, name: "ASHOK GUNELA CONTRACTOR", isActive: 1 },
  ]);
  await holder.db.insert(schema.plantMaterials).values([
    { id: ids.bitumen, name: "BITUMEN VG-30", category: "Bitumen", defaultUom: "MT", isActive: 1 },
    { id: ids.aggregate, name: "10MM AGGREGATE", category: "Aggregate", defaultUom: "MT", isActive: 1 },
    { id: ids.ldo, name: "LDO", category: "Fuel", defaultUom: "Liters", isActive: 1 },
  ]);
  await holder.db.insert(schema.mixTemplates).values({
    id: ids.template, name: "BC", mixType: "BC", bitumenPercent: 4, ldoNorm: 6, isActive: 1,
  });
  await holder.db.insert(schema.mixTemplateComponents).values({
    templateId: ids.template, materialId: ids.aggregate, percent: 100, moistureContent: 0, wastageFactor: 0,
  });
  await holder.db.insert(schema.appSettings).values({ key: "own_company_party_id", value: String(ids.hlc) });
});

async function opening(materialId: number, partyId: number, quantity: number, uom: string, tankNumber?: number) {
  await holder.db.insert(schema.stockLedger).values({
    date, partyId, materialId, transactionType: "opening", quantityIn: quantity, quantityOut: 0,
    uom, tankNumber: tankNumber ?? null, stockPosition: tankNumber === 1 ? "tank_1" : tankNumber === 2 ? "tank_2" : null,
  });
}

async function balance(materialId: number, partyId: number | null) {
  const rows = await holder.db.select().from(schema.stockLedger);
  const material = (await holder.db.select().from(schema.plantMaterials)).find((row: any) => row.id === materialId);
  return calculateStockLedgerNet(material as any, rows.filter((row: any) => row.materialId === materialId && row.partyId === partyId), undefined);
}

const baseInput = {
  date, time: "10:20", buyerName: "Local Buyer", truckNumber: "KA01AB1234",
  mixTemplateId: ids.template, bitumenPercent: 4, loadWeight: 5,
  bitumenTankNumber: 1 as const, ldoTankNumber: 1 as const, ratePerMt: 1000,
  gstBill: false, gstPercent: 18,
};

describe("LOCAL-SALES-01 transactional storage", () => {
  it("posts one local-sale dispatch and deducts HLC stock without a DispatchPro send", async () => {
    await opening(ids.bitumen, ids.hlc, 2, "MT", 1);
    await opening(ids.aggregate, ids.hlc, 20, "MT");
    await opening(ids.ldo, ids.hlc, 80, "Liters", 1);

    const sale = await sales.createLocalSale(baseInput, actor);
    const dispatch = (await holder.db.select().from(schema.truckDispatches))[0];
    expect(sale.saleNo).toBe("LS/26-27/0001");
    expect(Number(sale.amount)).toBe(5000);
    expect(dispatch.notes).toContain("Local sale LS/26-27/0001");
    expect(dispatch.dispatchProSyncStatus).toBeNull();
    expect((await holder.db.select().from(schema.plantLocalSales))[0].dispatchId).toBe(dispatch.id);
    expect(await holder.db.select().from(schema.dispatchProOutbox)).toHaveLength(0);
    expect(await balance(ids.bitumen, ids.hlc)).toBeCloseTo(1.8, 6);
    expect(await balance(ids.aggregate, ids.hlc)).toBeCloseTo(15.2, 6);
    expect(await balance(ids.ldo, ids.hlc)).toBeCloseTo(50, 6);
  });

  it("shows shortages, then records HLC owing the donor and keeps ledger balances aligned", async () => {
    await opening(ids.bitumen, ids.hlc, 2, "MT", 1);
    await opening(ids.aggregate, ids.hlc, 20, "MT");
    await opening(ids.ldo, ids.hlc, 5, "Liters", 1);
    await opening(ids.ldo, ids.donor, 50, "Liters", 1);

    await expect(sales.createLocalSale(baseInput, actor)).rejects.toMatchObject({
      payload: { needsConfirmation: true, shortages: [expect.objectContaining({ materialId: ids.ldo, shortfall: 25 })] },
    });
    const sale = await sales.createLocalSale({
      ...baseInput, borrowFromPartyByMaterial: { [ids.ldo]: ids.donor },
    }, actor);
    const borrowing = (await holder.db.select().from(schema.plantLocalSaleBorrowings))[0];
    expect(borrowing).toMatchObject({ saleId: sale.id, partyId: ids.donor, materialId: ids.ldo, status: "pending" });
    expect(Number(borrowing.quantity)).toBe(25);
    expect(await balance(ids.ldo, ids.hlc)).toBeCloseTo(0, 6);
    expect(await balance(ids.ldo, ids.donor)).toBeCloseTo(25, 6);
    const stored = await holder.db.select().from(schema.stockBalances);
    for (const row of stored) {
      expect(Number(row.balance)).toBeCloseTo(await balance(row.materialId, row.partyId), 6);
    }
    await sales.decideLocalSaleBorrowing(borrowing.id, "approved", undefined, actor);
    await expect(sales.cancelLocalSale(sale.id, "test cancellation", actor))
      .rejects.toThrow("Borrowing already settled — undo it first.");
    expect(await balance(ids.ldo, ids.hlc)).toBeCloseTo(0, 6);
    expect(await balance(ids.ldo, ids.donor)).toBeCloseTo(25, 6);
  });

  it("reposts date changes without a reason and requires one for stock-changing edits", async () => {
    await opening(ids.bitumen, ids.hlc, 2, "MT", 1);
    await opening(ids.aggregate, ids.hlc, 20, "MT");
    await opening(ids.ldo, ids.hlc, 80, "Liters", 1);
    const sale = await sales.createLocalSale(baseInput, actor);
    await sales.updateLocalSale(sale.id, { ...baseInput, date: "2026-12-04", time: "12:00" }, actor);
    await expect(sales.updateLocalSale(sale.id, { ...baseInput, loadWeight: 6 }, actor))
      .rejects.toThrow("A reason is required when quantity, mix, percentages or tank changes.");
    const updated = await sales.updateLocalSale(
      sale.id, { ...baseInput, date: "2026-12-04", time: "12:00", loadWeight: 6, reason: "Corrected load" }, actor,
    );
    expect(Number(updated.amount)).toBe(6000);
    expect((await holder.db.select().from(schema.truckDispatches))[0].date).toBe("2026-12-04");
    expect(await balance(ids.bitumen, ids.hlc)).toBeCloseTo(1.76, 6);
    expect(await balance(ids.aggregate, ids.hlc)).toBeCloseTo(14.24, 6);
    expect(await balance(ids.ldo, ids.hlc)).toBeCloseTo(44, 6);
    const reversals = await pg.query(
      "SELECT id FROM stock_ledger WHERE transaction_type = 'adjustment' AND notes LIKE '% reversal of ledger %'",
    );
    expect(reversals.rows).toHaveLength(6);
  });

  it("tracks Babu spend, Sunil confirmation, payments, and a cancellation reversal", async () => {
    await opening(ids.bitumen, ids.hlc, 2, "MT", 1);
    await opening(ids.aggregate, ids.hlc, 20, "MT");
    await opening(ids.ldo, ids.hlc, 80, "Liters", 1);
    const sale = await sales.createLocalSale(baseInput, actor);
    await sales.recordLocalSalePayment(sale.id, {
      date, amount: 10000, mode: "UPI", receivedBy: "Babu — K V Babu", referenceNo: "UPI-1",
    }, actor);
    expect((await sales.listLocalSales())[0].paymentSummary).toMatchObject({ state: "Advance", advance: 5000 });

    await sales.createMoneyHeldMovement({
      type: "spent_site", holder: "babu", date, amount: 2000, purpose: "Fuel", siteName: "Plant",
    }, actor);
    const handover = await sales.createMoneyHeldMovement({
      type: "handover", holder: "babu", date, amount: 8000, mode: "UPI", handedTo: "sunil",
    }, actor);
    const before = await sales.getMoneyHeldStatement();
    expect(before.find((row: any) => row.holder === "babu")?.balance).toBe(0);
    expect((await sales.getMoneyHeldPendingConfirmations())[0].id).toBe(handover.id);
    await sales.confirmMoneyHandover(handover.id, { userId: 12, name: "Sunil kumar" });
    const after = await sales.getMoneyHeldStatement();
    expect(after.find((row: any) => row.holder === "babu")?.balance).toBe(0);
    expect(after.find((row: any) => row.holder === "sunil")?.balance).toBe(8000);

    await sales.cancelLocalSale(sale.id, "Sale cancelled", actor);
    const listed = await sales.listLocalSales();
    expect(listed[0]).toMatchObject({ id: sale.id, isCancelled: true, cancellationReason: "Sale cancelled" });
    expect(await balance(ids.bitumen, ids.hlc)).toBeCloseTo(2, 6);
    expect(await balance(ids.aggregate, ids.hlc)).toBeCloseTo(20, 6);
    expect(await balance(ids.ldo, ids.hlc)).toBeCloseTo(80, 6);
  });
});

describe("LOCAL-SALES-02 material preview and per-sale shares", () => {
  async function stockedMix() {
    await opening(ids.bitumen, ids.hlc, 2, "MT", 1);
    await opening(ids.aggregate, ids.hlc, 20, "MT");
    await opening(ids.ldo, ids.hlc, 80, "Liters", 1);
    await holder.db.insert(schema.plantMaterials).values({
      id: 44, name: "DUST", category: "Aggregate", defaultUom: "MT", isActive: 1,
    });
    await holder.db.insert(schema.mixTemplateComponents).values({
      templateId: ids.template, materialId: 44, percent: 100, moistureContent: 0, wastageFactor: 0,
    });
    await opening(44, ids.hlc, 20, "MT");
  }

  it("previews the exact template quantities save posts, including moisture/wastage, without writing anything", async () => {
    await stockedMix();
    await pg.exec("UPDATE mix_template_components SET moisture_content = 10, wastage_factor = 5 WHERE material_id = 42");
    const before = await pg.query("SELECT * FROM stock_ledger ORDER BY id");
    const preview = await sales.previewLocalSale(baseInput);
    expect(preview.mixTotal).toMatchObject({ total: 100, valid: true });
    expect(preview.rows.map(row => row.materialId)).toEqual([ids.bitumen, ids.aggregate, 44, ids.ldo]);
    expect(preview.rows.find(row => row.materialId === ids.aggregate)?.quantity).toBeCloseTo(2.8);
    expect(await pg.query("SELECT * FROM stock_ledger ORDER BY id")).toEqual(before);
    for (const table of ["stock_balances", "plant_local_sales", "truck_dispatches", "plant_local_sale_borrowings"]) {
      expect((await pg.query(`SELECT * FROM ${table}`)).rows).toHaveLength(0);
    }
    const sale = await sales.createLocalSale(baseInput, actor);
    const posted = (await holder.db.select().from(schema.stockLedger))
      .filter((row: any) => row.transactionType === "dispatch" && row.referenceId === sale.dispatchId);
    for (const row of preview.rows) {
      expect(Number(posted.find((entry: any) => entry.materialId === row.materialId)?.quantityOut)).toBeCloseTo(row.quantity, 6);
    }
  });

  it("shows short items before save and keeps the existing borrow confirmation path", async () => {
    await stockedMix();
    await pg.exec("DELETE FROM stock_ledger WHERE material_id = 43");
    await opening(ids.ldo, ids.hlc, 5, "Liters", 1);
    await opening(ids.ldo, ids.donor, 50, "Liters", 1);
    const preview = await sales.previewLocalSale(baseInput);
    expect(preview.rows.find(row => row.materialId === ids.ldo)).toMatchObject({ available: 5, shortfall: 25, ldoNorm: 6 });
    await expect(sales.createLocalSale(baseInput, actor)).rejects.toMatchObject({
      payload: { needsConfirmation: true, shortages: [expect.objectContaining({ materialId: ids.ldo, shortfall: 25 })] },
    });
    await sales.createLocalSale({ ...baseInput, borrowFromPartyByMaterial: { [ids.ldo]: ids.donor } }, actor);
    expect(await holder.db.select().from(schema.plantLocalSaleBorrowings)).toHaveLength(1);
  });

  it("rejects the wrong mix total without posting but previews the invalid percentages for correction", async () => {
    await stockedMix();
    const input = { ...baseInput, aggregateShares: [{ materialId: ids.aggregate, percent: 30 }, { materialId: 44, percent: 60 }] };
    expect((await sales.previewLocalSale(input)).mixTotal).toMatchObject({ total: 94, valid: false });
    await expect(sales.createLocalSale(input, actor)).rejects.toThrow("Mix must total 100%.");
    expect(await holder.db.select().from(schema.plantLocalSales)).toHaveLength(0);
    expect((await pg.query("SELECT * FROM stock_ledger WHERE transaction_type <> 'opening'")).rows).toHaveLength(0);
  });

  it("persists edited shares, returns them for editing, and reverses/reposts percentage edits with a reason", async () => {
    await stockedMix();
    const templateBefore = await holder.db.select().from(schema.mixTemplateComponents);
    const aggregateShares = [{ materialId: ids.aggregate, percent: 40 }, { materialId: 44, percent: 56 }];
    const sale = await sales.createLocalSale({ ...baseInput, aggregateShares }, actor);
    expect(JSON.parse((await sales.listLocalSales())[0].aggregateShares!)).toEqual(aggregateShares);
    expect(await balance(ids.aggregate, ids.hlc)).toBeCloseTo(18);
    expect(await balance(44, ids.hlc)).toBeCloseTo(17.2);
    const changed = { ...baseInput, aggregateShares: [{ materialId: ids.aggregate, percent: 50 }, { materialId: 44, percent: 46 }] };
    await expect(sales.updateLocalSale(sale.id, changed, actor)).rejects.toThrow(/reason is required/);
    const before = await pg.query("SELECT * FROM stock_ledger ORDER BY id");
    const preview = await sales.previewLocalSale({ ...changed, saleId: sale.id });
    expect(preview.rows.find(row => row.materialId === ids.aggregate)?.available).toBeCloseTo(20);
    expect(preview.rows.find(row => row.materialId === ids.bitumen)?.available).toBeCloseTo(2);
    expect(await pg.query("SELECT * FROM stock_ledger ORDER BY id")).toEqual(before);
    const updated = await sales.updateLocalSale(sale.id, { ...changed, reason: "Corrected aggregate percentages" }, actor);
    expect(JSON.parse(updated.aggregateShares!)).toEqual(changed.aggregateShares);
    expect(await balance(ids.aggregate, ids.hlc)).toBeCloseTo(17.5);
    expect(await balance(44, ids.hlc)).toBeCloseTo(17.7);
    expect(await holder.db.select().from(schema.mixTemplateComponents)).toEqual(templateBefore);
    await sales.updateLocalSale(sale.id, { ...baseInput, ratePerMt: 1100 }, actor);
    expect(JSON.parse((await sales.listLocalSales())[0].aggregateShares!)).toEqual(changed.aggregateShares);
    const tank2 = await sales.previewLocalSale({ ...changed, saleId: sale.id, bitumenTankNumber: 2 });
    expect(tank2.rows.find(row => row.materialId === ids.bitumen)?.available).toBe(0);
  });

  it("keeps legacy NULL-share sales editable and available to the unchanged receipt path", async () => {
    await stockedMix();
    const sale = await sales.createLocalSale(baseInput, actor);
    await pg.exec(`UPDATE plant_local_sales SET aggregate_shares = NULL WHERE id = ${sale.id}`);
    const before = await pg.query("SELECT * FROM stock_ledger ORDER BY id");
    const edited = await sales.updateLocalSale(sale.id, { ...baseInput, ratePerMt: 1100 }, actor);
    expect(JSON.parse(edited.aggregateShares!)).toEqual([{ materialId: ids.aggregate, percent: 48 }, { materialId: 44, percent: 48 }]);
    expect(await pg.query("SELECT * FROM stock_ledger ORDER BY id")).toEqual(before);
    const receipt = await sales.localSaleReceiptData(sale.id);
    expect(receipt?.sale.id).toBe(sale.id);
    expect(Number(receipt?.sale.bitumenPercent)).toBe(4);
  });
});
