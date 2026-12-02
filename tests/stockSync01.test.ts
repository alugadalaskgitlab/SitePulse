import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq, is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import * as schema from "../shared/schema";
import { calculateStockLedgerNet } from "../shared/stockUnits";
import { syncStockBalancesFromLedger } from "../server/stockLedgerBalance";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("../server/db", () => ({ get db() { return holder.db; }, pool: {} }));
vi.mock("../server/push", () => ({ sendPushToAll: vi.fn() }));
let pg: PGlite;
let storage: any;
const day = "2026-12-02";
const actor = { userId: 9, name: "Fixture Owner" };

beforeAll(async () => {
  pg = new PGlite();
  for (const table of Object.values(schema).filter(value => is(value, PgTable)) as PgTable[]) {
    const config = getTableConfig(table);
    await pg.exec(`CREATE TABLE "${config.name}" (${config.columns.map(column =>
      `"${column.name}" ${column.getSQLType()}${column.primary ? " PRIMARY KEY" : ""}`,
    ).join(",")})`);
  }
  holder.db = drizzle(pg, { schema });
  storage = new (await import("../server/storage")).DatabaseStorage();
}, 60_000);
afterAll(async () => pg?.close());
beforeEach(async () => {
  vi.restoreAllMocks();
  for (const name of ["stock_ledger", "stock_balances", "material_receipts", "material_issues",
    "material_returns", "material_opening_stocks", "truck_dispatches", "equipment_usage_diesel_topups", "plant_materials",
    "parties", "equipment_usage", "equipment_master", "equipment_logs", "rmc_batch_records",
    "rmc_mix_designs", "audit_logs", "ldo_flow_readings", "plant_stock_decants",
    "mix_templates", "mix_template_components", "diesel_requirements", "diesel_requirement_items"]) {
    await pg.exec(`TRUNCATE "${name}" RESTART IDENTITY`);
  }
  await pg.exec(`
    INSERT INTO parties (id,name) VALUES (1,'Company fixture'),(7,'Party fixture'),(8,'Other fixture');
    INSERT INTO plant_materials (id,name,category,default_uom,bulk_density,packed_unit_name,packed_unit_volume_liters)
      VALUES (41,'LDO','Fuel','Liters',0.84,'Barrel',200),
             (42,'DIESEL','Fuel','Liters',NULL,NULL,NULL),
             (43,'10MM AGGREGATE','Aggregate','MT',NULL,NULL,NULL),
             (44,'BITUMEN VG-30','Bitumen','MT',NULL,'Barrel',NULL);
    UPDATE plant_materials SET packed_unit_net_weight_kg=156 WHERE id=44;
  `);
  vi.spyOn(storage, "getOwnCompanyPartyId").mockResolvedValue(1);
  vi.spyOn(storage, "getOwnCompanyParty").mockResolvedValue({ id: 1, name: "Company fixture" });
  vi.spyOn(storage, "getCompanyShortName").mockResolvedValue("Company");
});

async function seed(materialId = 41, partyId: number | null = 7, amount = 2000, uom = "Liters", stored = amount) {
  await pg.query(`INSERT INTO stock_ledger(date,material_id,party_id,transaction_type,quantity_in,quantity_out,uom,tank_number,stock_position)
    VALUES ($1,$2,$3,'opening',$4,0,$5,1,'tank_1')`, [day, materialId, partyId, amount, uom]);
  await pg.query("INSERT INTO stock_balances(material_id,party_id,balance,uom) VALUES ($1,$2,$3,$4)",
    [materialId, partyId, stored, uom]);
}

async function assertSynced() {
  const materials = await holder.db.select().from(schema.plantMaterials);
  const entries = await holder.db.select().from(schema.stockLedger);
  const balances = await holder.db.select().from(schema.stockBalances);
  const keys = new Map<string, { materialId: number; partyId: number | null }>();
  for (const row of [...entries, ...balances]) {
    keys.set(`${row.materialId}:${row.partyId ?? "common"}`, { materialId: row.materialId, partyId: row.partyId });
  }
  for (const key of keys.values()) {
    const material = materials.find((row: any) => row.id === key.materialId);
    const rows = balances.filter((row: any) => row.materialId === key.materialId && row.partyId === key.partyId);
    const expected = calculateStockLedgerNet(material,
      entries.filter((row: any) => row.materialId === key.materialId && row.partyId === key.partyId), rows[0]?.uom);
    expect(rows.length).toBeLessThanOrEqual(1);
    expect(Number(rows[0]?.balance ?? 0), `${key.materialId}:${key.partyId}`).toBeCloseTo(expected, 6);
  }
}

describe("STOCK-SYNC-01 real transactional stock writers", () => {
  it("recomputes a stale summary rather than carrying its old error forward", async () => {
    await seed(43, 7, 100, "MT", 107.6);
    await storage.createMaterialReceipt({ date: day, materialId: 43, partyId: 7, quantity: 10, uom: "MT" });
    await assertSynced();
    expect(Number((await pg.query("SELECT balance FROM stock_balances WHERE material_id=43")).rows[0].balance)).toBe(110);
  });

  it("keeps receipt create, edit, party/material reassignment, cancel and delete in sync", async () => {
    await seed(43, 7, 100, "MT");
    const receipt = await storage.createMaterialReceipt({ date: day, materialId: 43, partyId: 7, quantity: 10, uom: "MT" });
    await assertSynced();
    await storage.updateMaterialReceipt(receipt.id, { quantity: 12 });
    await assertSynced();
    await storage.updateMaterialReceipt(receipt.id, { partyId: 8, materialId: 44, quantity: 2, tankNumber: 1 });
    await assertSynced();
    await storage.cancelMaterialReceipt(receipt.id, 9, "Fixture cancellation");
    await assertSynced();
    await storage.deleteMaterialReceipt(receipt.id);
    await assertSynced();
  });

  it("keeps a packed receipt, its actual-weight edit and deletion in sync", async () => {
    const receipt = await storage.createMaterialReceipt({
      date: day, materialId: 44, partyId: 7, quantity: 12, uom: "Barrel", packedCount: 12, packedUnitName: "Barrel",
    });
    await assertSynced();
    await storage.updateMaterialReceipt(receipt.id, { actualNetWeightKg: 1800 });
    await assertSynced();
    await storage.deleteMaterialReceipt(receipt.id);
    await assertSynced();
  });

  it("keeps ordinary issue create/edit/delete and material/party changes in sync", async () => {
    await seed(43, 7, 100, "MT");
    await seed(44, 8, 30, "MT");
    const issue = await storage.createMaterialIssue({
      date: day, materialId: 43, partyId: 7, quantity: 10, uom: "MT", issuedTo: "Fixture",
    });
    await assertSynced();
    await storage.updateMaterialIssue(issue.id, { quantity: 12 });
    await assertSynced();
    await storage.updateMaterialIssue(issue.id, { partyId: 8, materialId: 44, quantity: 2 });
    await assertSynced();
    await storage.deleteMaterialIssue(issue.id);
    await assertSynced();
  });

  it("never deducts the party total for a store-to-tank issue, edit or delete", async () => {
    await seed();
    const issue = await storage.createMaterialIssue({
      date: day, materialId: 41, partyId: 7, quantity: 200, uom: "Liters", issuedTo: "Fixture dryer", ldoTankNumber: 2,
    });
    await assertSynced();
    await storage.updateMaterialIssue(issue.id, { quantity: 300 });
    await assertSynced();
    await storage.deleteMaterialIssue(issue.id);
    await assertSynced();
    expect(Number((await pg.query("SELECT balance FROM stock_balances WHERE material_id=41")).rows[0].balance)).toBe(2000);
  });

  it("keeps return create/edit/delete in sync for both old and new owners/materials", async () => {
    await seed(43, 7, 100, "MT");
    const issue = await storage.createMaterialIssue({ date: day, materialId: 43, partyId: 7, quantity: 20, uom: "MT", issuedTo: "Fixture" });
    const ret = await storage.createMaterialReturn({
      date: day, originalIssueId: issue.id, materialId: 43, partyId: 7, quantity: 5, uom: "MT",
    });
    await assertSynced();
    await storage.updateMaterialReturn(ret.id, { quantity: 3, partyId: 8, materialId: 44 });
    await assertSynced();
    await storage.deleteMaterialReturn(ret.id);
    await assertSynced();
  });

  it("keeps opening create/edit/delete in sync, including changed material/party", async () => {
    const opening = await storage.createMaterialOpeningStock({ date: day, materialId: 43, partyId: 7, quantity: 20, uom: "MT" });
    await assertSynced();
    await storage.updateMaterialOpeningStock(opening.id, { quantity: 30, partyId: 8, materialId: 44 });
    await assertSynced();
    await storage.deleteMaterialOpeningStock(opening.id);
    await assertSynced();
  });

  it("keeps stock transfers and ledger reassignment in sync on both parties", async () => {
    await seed(43, 7, 100, "MT");
    await storage.createStockTransfer({ date: day, materialId: 43, fromPartyId: 7, toPartyId: 8, quantity: 10, uom: "MT" });
    await assertSynced();
    await storage.executeLedgerReassignment({ materialId: 43, fromPartyId: 8, toPartyId: 1 });
    await assertSynced();
  });

  it("keeps paired decant and tank assignment totals unchanged", async () => {
    const receipt = await storage.createMaterialReceipt({
      date: day, time: "08:00", materialId: 41, partyId: 7, quantity: 10, uom: "Barrel", packedCount: 10, packedUnitName: "Barrel",
    });
    await storage.decantPackedStock({ date: day, time: "09:00", materialId: 41, partyId: 7, packedCount: 6, quantity: 1200, tankNumber: 1 }, actor);
    await assertSynced();
    expect(Number((await pg.query("SELECT balance FROM stock_balances WHERE material_id=41")).rows[0].balance)).toBe(2000);
    expect(receipt.id).toBeTruthy();
    await pg.query(`INSERT INTO stock_ledger(date,party_id,material_id,transaction_type,quantity_in,quantity_out,uom)
      VALUES ($1,7,41,'opening',100,0,'Liters')`, [day]);
    await holder.db.transaction(async (tx: any) => syncStockBalancesFromLedger(tx, [{ materialId: 41, partyId: 7 }]));
    await storage.assignUnassignedStockToTank({ date: day, materialId: 41, partyId: 7, amount: 100, uom: "Liters", tankNumber: 2 }, actor);
    await assertSynced();
    expect(Number((await pg.query("SELECT balance FROM stock_balances WHERE material_id=41")).rows[0].balance)).toBe(2100);
  });

  it("keeps physical corrections ledger-backed without changing ledger amounts", async () => {
    await seed(41, 7, 2000, "Liters", 2183);
    await storage.postStockCorrection({ date: day, materialId: 41, partyId: 7, physicalQty: 1900, uom: "Liters", notes: "Fixture", correctedBy: "Fixture Owner" });
    await assertSynced();
    const adjustment = (await pg.query("SELECT quantity_out FROM stock_ledger WHERE transaction_type='adjustment'")).rows[0];
    expect(Number(adjustment.quantity_out)).toBe(100);
    expect(Number((await pg.query("SELECT balance FROM stock_balances WHERE material_id=41")).rows[0].balance)).toBe(1900);
  });

  it("keeps equipment plant fuel create/edit/source-change/delete in sync", async () => {
    await seed(42, 1, 500, "Liters");
    const [equipment] = await holder.db.insert(schema.equipmentMaster).values({
      name: "Fixture DG", ownership: "owned", meterType: "hour_meter", equipmentType: "generator",
    }).returning();
    const usage = await storage._createEquipmentUsageTxn({
      date: day, equipmentId: equipment.id, dieselIssued: 20, dieselSource: "plant_stock",
    });
    await assertSynced();
    await storage._updateEquipmentUsageTxn(usage.id, { dieselIssued: 30 });
    await assertSynced();
    await storage._updateEquipmentUsageTxn(usage.id, { dieselSource: "direct_purchase" });
    await assertSynced();
    await storage._updateEquipmentUsageTxn(usage.id, { dieselSource: "plant_stock", dieselIssued: 40 });
    await assertSynced();
    await storage.deleteEquipmentUsage(usage.id);
    await assertSynced();
    expect(Number((await pg.query("SELECT balance FROM stock_balances WHERE material_id=42")).rows[0].balance)).toBe(500);
  });

  it("keeps running diesel top-ups, verification corrections, and finalisation ledger-backed", async () => {
    await seed(42, 1, 500, "Liters");
    const [equipment] = await holder.db.insert(schema.equipmentMaster).values({
      name: "Running fixture DG", ownership: "owned", meterType: "hour_meter", equipmentType: "generator",
    }).returning();
    const usage = await storage._createEquipmentUsageTxn({
      date: day, equipmentId: equipment.id, openingReading: 100, openingDiesel: 200,
      dieselIssued: 20, dieselSource: "plant_stock", status: "closed", verificationStatus: "running",
      openedByUserId: actor.userId, openedByUserName: actor.name, openedAt: new Date(),
    });
    const first = await storage.addEquipmentUsageDieselTopup(usage.id, 10, actor);
    expect(Number(first.dieselIssued)).toBe(30);
    await storage.addEquipmentUsageDieselTopup(usage.id, 5, actor);
    await assertSynced();
    expect(Number((await pg.query("SELECT balance FROM stock_balances WHERE material_id=42 AND party_id=1")).rows[0].balance)).toBe(465);

    const topups = await holder.db.select().from(schema.equipmentUsageDieselTopups)
      .where(eq(schema.equipmentUsageDieselTopups.equipmentUsageId, usage.id));
    expect(topups).toHaveLength(2);
    expect(topups.every((row: any) => row.recordedByUserId === actor.userId && row.recordedByUserName === actor.name && row.recordedAt)).toBe(true);

    await storage._updateEquipmentUsageTxn(usage.id, { openingReading: 110, dieselIssued: 40 });
    await assertSynced();
    await storage._updateEquipmentUsageTxn(usage.id, {
      closingReading: 120, endTime: "17:00", dieselIssued: 40, dieselBalanceInTank: 50,
      dieselBalanceConfirmed: true, verificationStatus: "awaiting_verification",
      closedByUserId: actor.userId, closedByUserName: actor.name, closedAt: new Date(),
    });
    await expect(storage.finalizeEquipmentUsageVerification(usage.id, {
      closingReading: 121, dieselIssued: 45, dieselBalanceInTank: 50, dieselBalanceConfirmed: true,
    }, actor)).rejects.toThrow("reason");
    const final = await storage.finalizeEquipmentUsageVerification(usage.id, {
      closingReading: 121, dieselIssued: 45, dieselBalanceInTank: 50,
      dieselBalanceConfirmed: true, reason: "Corrected against the signed meter sheet",
    }, actor);
    expect(final.verificationStatus).toBe("verified");
    expect(final.verifiedByUserId).toBe(actor.userId);
    expect(final.verificationReason).toBe("Corrected against the signed meter sheet");
    await expect(storage._updateEquipmentUsageTxn(usage.id, { dieselIssued: 46 })).rejects.toThrow("finalised and locked");
    await expect(storage.deleteEquipmentUsage(usage.id)).rejects.toThrow("finalised and locked");

    const removableUsage = await storage._createEquipmentUsageTxn({
      date: day, equipmentId: equipment.id, dieselIssued: 10, dieselSource: "plant_stock",
      status: "closed", verificationStatus: "running",
    });
    await storage.addEquipmentUsageDieselTopup(removableUsage.id, 5, actor);
    await storage.deleteEquipmentUsage(removableUsage.id);

    const directUsage = await storage._createEquipmentUsageTxn({
      date: day, equipmentId: equipment.id, dieselIssued: 0, dieselSource: "direct_purchase",
      status: "closed", verificationStatus: "running",
    });
    await storage.addEquipmentUsageDieselTopup(directUsage.id, 4, actor);
    const contractorUsage = await storage._createEquipmentUsageTxn({
      date: day, equipmentId: equipment.id, dieselIncluded: true, dieselSource: "contractor",
      dieselIssued: 0, status: "closed", verificationStatus: "running",
    });
    await storage.addEquipmentUsageDieselTopup(contractorUsage.id, 7, actor);
    await assertSynced();
    expect(Number((await pg.query("SELECT balance FROM stock_balances WHERE material_id=42 AND party_id=1")).rows[0].balance)).toBe(455);
    const ledgerOut = await pg.query(`SELECT SUM(quantity_out) total FROM stock_ledger
      WHERE transaction_type IN ('equipment_usage','equipment_usage_topup')`);
    expect(Number(ledgerOut.rows[0].total)).toBe(45);
    const directLedger = await pg.query("SELECT quantity_in, quantity_out FROM stock_ledger WHERE transaction_type='direct_purchase_topup'");
    expect(Number(directLedger.rows[0].quantity_in)).toBe(4);
    expect(Number(directLedger.rows[0].quantity_out)).toBe(4);
    expect((await pg.query(`SELECT id FROM stock_ledger
      WHERE reference_id=$1 AND transaction_type IN ('equipment_usage','direct_purchase')`, [contractorUsage.id])).rows).toHaveLength(0);
  });

  it("keeps truck dispatch create/edit/delete and HLC borrowing in sync", async () => {
    await seed(43, 7, 100, "MT");
    await seed(44, 7, 20, "MT");
    await seed(41, 7, 2000, "Liters");
    await seed(43, 1, 100, "MT");
    await seed(44, 1, 100, "MT");
    await seed(41, 1, 2000, "Liters");
    const [mix] = await holder.db.insert(schema.mixTemplates).values({
      name: "Fixture mix", bitumenPercent: 5, ldoNorm: 6,
    }).returning();
    await holder.db.insert(schema.mixTemplateComponents).values({
      templateId: mix.id, materialId: 43, percent: 95, moistureContent: 0, wastageFactor: 0,
    });
    const result = await storage.createTruckDispatchWithStockDeduction({
      date: day, time: "10:00", partyId: 7, truckNumber: "FIXTURE", mixTemplateId: mix.id,
      loadWeight: 10, bitumenTankNumber: 1, ldoTankNumber: 1,
    }, actor);
    await assertSynced();
    await storage.updateTruckDispatch(result.dispatch.id, { loadWeight: 12 });
    await assertSynced();
    await storage.deleteTruckDispatch(result.dispatch.id);
    await assertSynced();
    // Source fallback consumes HLC/common stock and never invents a party IN.
    const borrowed = await storage.createTruckDispatchWithStockDeduction({
      date: day, time: "11:00", partyId: 8, truckNumber: "FIXTURE BORROW", mixTemplateId: mix.id,
      loadWeight: 10, bitumenTankNumber: 1, ldoTankNumber: 1, allowHlcFallback: true,
    }, actor);
    await assertSynced();
    await storage.deleteTruckDispatch(borrowed.dispatch.id);
    await assertSynced();
  });

  it("keeps RMC create/edit/delete and missed deductions in sync", async () => {
    await seed(43, null, 100, "MT");
    const [design] = await holder.db.insert(schema.rmcMixDesigns).values({
      grade: "Fixture M20", componentProportions: { coarseAgg10: 1000 },
    }).returning();
    const result = await storage.createRmcBatchRecord({
      date: day, mixDesignId: design.id, totalVolumeM3: 2,
    });
    await assertSynced();
    await storage.updateRmcBatchRecord(result.batch.id, { totalVolumeM3: 3 });
    await assertSynced();
    await storage.deleteRmcBatchRecord(result.batch.id);
    await assertSynced();
    await holder.db.insert(schema.rmcBatchRecords).values({
      date: day, mixDesignId: design.id, totalVolumeM3: 4,
    });
    await storage.reprocessRmcMissedDeductions();
    await assertSynced();
  });

  it("rolls ledger and summary back together after an error", async () => {
    await seed(43, 7, 100, "MT");
    await expect(holder.db.transaction(async (tx: any) => {
      await tx.insert(schema.stockLedger).values({ date: day, materialId: 43, partyId: 7, transactionType: "receipt", quantityIn: 5, uom: "MT" });
      await syncStockBalancesFromLedger(tx, [{ materialId: 43, partyId: 7 }]);
      throw new Error("Fixture rollback");
    })).rejects.toThrow("Fixture rollback");
    await assertSynced();
    expect((await pg.query("SELECT * FROM stock_ledger")).rows).toHaveLength(1);
  });

  it("uses canonical units and skips equipment_issue reporting-only rows", async () => {
    await seed(43, null, 2, "MT", 99);
    await pg.query(`INSERT INTO stock_ledger(date,material_id,party_id,transaction_type,quantity_in,quantity_out,uom)
      VALUES ($1,43,NULL,'receipt',500,0,'kg'),($1,43,NULL,'equipment_issue',0,99,'MT')`, [day]);
    await holder.db.transaction(async (tx: any) => syncStockBalancesFromLedger(tx, [{ materialId: 43, partyId: null }]));
    await assertSynced();
    expect(Number((await pg.query("SELECT balance FROM stock_balances WHERE material_id=43")).rows[0].balance)).toBe(2.5);
  });

  it("retains the incoming-unit fallback for a material with no saved stock unit yet", async () => {
    await pg.exec("UPDATE plant_materials SET default_uom=NULL, conversion_to_uom=NULL WHERE id=43");
    await storage.createMaterialReceipt({ date: day, materialId: 43, partyId: 7, quantity: 5, uom: "MT" });
    await assertSynced();
    expect(Number((await pg.query("SELECT balance FROM stock_balances WHERE material_id=43")).rows[0].balance)).toBe(5);
  });
});
