import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
const fx = vi.hoisted(() => ({ db: null as any, owner: false, verify: false }));
vi.mock("../server/db", () => ({ get db() { return fx.db; }, pool: {} }));
vi.mock("../server/auth", () => ({
  getUserById: async () => ({ id: 7, isActive: true, isOwner: fx.owner }),
  loadUserPermissionsMatrix: async () => ({}),
}));
vi.mock("../server/featureAccess", () => ({ loadFeatureAccessState: async () => ({}) }));
vi.mock("../shared/featureAccess", async original => ({ ...await original<typeof import("../shared/featureAccess")>(), can: vi.fn(() => fx.verify) }));
import { DatabaseStorage, storage } from "../server/storage";
import { compareTankDip, tankExpectedView } from "../server/tankExpectedStock";
let pg: PGlite;
beforeAll(async () => {
  pg = new PGlite(); fx.db = drizzle(pg);
  await pg.exec(`
    CREATE TABLE plant_materials (id int, name text, bulk_density real);
    CREATE TABLE stock_ledger (id int, date date, transaction_type text, reference_id int, stock_position text,
      tank_number int, quantity_in numeric, quantity_out numeric, uom text, material_id int);
    CREATE TABLE material_receipts (id int, time text, plant_name text);
    CREATE TABLE truck_dispatches (id int, time text, plant_name text, theoretical_bitumen_qty real, theoretical_ldo_qty real);
    CREATE TABLE plant_stock_decants (id int, date date, time text, tank_number int, stock_quantity real, stock_uom text, material_id int);
    INSERT INTO plant_materials VALUES (1,'BITUMEN',1.02),(2,'LDO',0.88);
    INSERT INTO material_receipts VALUES (1,'09:00','Plant A');
    INSERT INTO truck_dispatches VALUES (2,'10:00','Plant A',1,80),(3,'10:15','Plant B',1,50);
    INSERT INTO stock_ledger VALUES
      (1,'2026-11-28','receipt',1,'tank_1',1,5,0,'MT',1),
      (2,'2026-11-28','dispatch',2,'tank_1',1,0,0.4,'MT',1),
      (3,'2026-11-28','dispatch',2,'tank_1',1,0,0.6,'MT',1),
      (4,'2026-11-28','dispatch',2,'tank_1',1,0,100,'Liters',2),
      (5,'2026-11-28','dispatch',2,'tank_1',1,0,0,'Liters',2),
      (6,'2026-11-28','adjustment',NULL,'tank_1',1,999,0,'MT',1),
      (7,'2026-11-28','tank_assignment',NULL,'tank_1',1,999,0,'MT',1),
      (8,'2026-11-28','dispatch',3,'tank_1',1,0,50,'Liters',2);
    INSERT INTO plant_stock_decants VALUES (1,'2026-11-28','11:00',1,1200,'Liters',2);
  `);
}, 120000);
afterAll(async () => { await pg?.close(); });
afterEach(() => { vi.restoreAllMocks(); fx.owner = false; fx.verify = false; });
it("reads real position movements, deduplicates split-party trucks and uses norm rather than LDO overrides", async () => {
  const before = await pg.query("SELECT * FROM stock_ledger ORDER BY id");
  const rows = await DatabaseStorage.prototype.getTankExpectedMovements.call(
    { getDefaultPlantName: async () => "Plant A" } as any, "Plant A", "2026-11-28", 1.02);
  expect(rows).toHaveLength(4);
  expect(rows.filter(row => row.transactionType === "dispatch")).toEqual([
    expect.objectContaining({ kind: "bitumen", quantityOut: 1 }),
    expect.objectContaining({ kind: "ldo", quantityOut: 80 }),
  ]);
  expect(rows.find(row => row.transactionType === "packed_stock_decant")).toMatchObject({ quantityIn: 1200, quantityOut: 0, time: "11:00", uom: "L" });
  expect(rows.find(row => row.transactionType === "receipt")).toMatchObject({ quantityIn: 5, time: "09:00", uom: "MT" });
  expect(await pg.query("SELECT * FROM stock_ledger ORDER BY id")).toEqual(before);
});
function projectionFixture() {
  vi.spyOn(storage, "getDefaultPlantName").mockResolvedValue("Plant A");
  vi.spyOn(storage, "getPlantSettings").mockResolvedValue({
    bitumenDensityKgPerL: 1.02, tankConfig: JSON.stringify({ bitumen1: { shape: "horizontal_cylinder", diameterCm: 250, lengthCm: 1060 } }),
  } as any);
  vi.spyOn(storage, "getBitumenDipReadings").mockResolvedValue([{
    id: 1, plantName: "Plant A", tankNumber: 1, date: "2026-11-27", time: "08:00", depthCm: 70,
    volumeLiters: 11926, weightKg: 12164.52,
  }] as any);
  vi.spyOn(storage, "getTankExpectedMovements").mockResolvedValue([{
    id: "receipt:1", plantName: "Plant A", kind: "bitumen", tankNumber: 1, date: "2026-11-27", time: "09:00",
    transactionType: "receipt", quantityIn: 5, quantityOut: 0, uom: "MT",
  }]);
}
it.each(["Owner", "Verify", "Operator"])("redacts expected quantities server-side for %s appropriately", async role => {
  projectionFixture(); fx.owner = role === "Owner"; fx.verify = role === "Verify";
  const result = await tankExpectedView("bitumen", "Plant A", 7);
  if (role === "Operator") {
    expect(result[0]).toEqual({ kind: "bitumen", tank: 1, checker: false, dipDue: true, calibrationNeeded: false });
    expect(JSON.stringify(result)).not.toContain("expectedDip");
  } else expect(result[0]).toMatchObject({ checker: true, expected: 17.16452, received: 5, used: 0 });
});
it("compares a saved dip to the preceding baseline, without making a dip or ledger write", async () => {
  projectionFixture();
  const result = await compareTankDip("bitumen", "Plant A", {
    id: 20, date: "2026-11-28", time: "08:00", tankNumber: 1, depthCm: 90, volumeLiters: 17000, weightKg: 17364.52,
  });
  expect(result.difference).toBeCloseTo(0.2, 8);
  expect(result.expectedDip).not.toBeNull();
});
