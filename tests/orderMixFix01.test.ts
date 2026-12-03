import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import * as schema from "../shared/schema";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("../server/db", () => ({ get db() { return holder.db; }, pool: {} }));

let pg: PGlite;
let correctSupplyOrderMixVersion: typeof import("../server/plantSupplyOrderService").correctSupplyOrderMixVersion;
const actor = { userId: 1, name: "Fixture Owner" };

beforeAll(async () => {
  pg = new PGlite();
  for (const table of Object.values(schema).filter(value => is(value, PgTable)) as PgTable[]) {
    const config = getTableConfig(table);
    await pg.exec(`CREATE TABLE "${config.name}" (${config.columns.map(column =>
      `"${column.name}" ${column.getSQLType()}${column.primary ? " PRIMARY KEY" : ""}`,
    ).join(",")})`);
  }
  holder.db = drizzle(pg, { schema });
  ({ correctSupplyOrderMixVersion } = await import("../server/plantSupplyOrderService"));
}, 60_000);

afterAll(async () => pg?.close());

async function resetAndSeed(bitumenOpening = 100) {
  for (const table of [
    "audit_logs", "stock_ledger", "stock_balances", "truck_dispatches",
    "plant_supply_order_mix_version_components", "plant_supply_order_mix_versions",
    "plant_supply_order_material_scopes", "plant_supply_order_lines", "plant_supply_orders",
    "mix_templates", "plant_materials", "parties",
  ]) {
    await pg.exec(`TRUNCATE "${table}" RESTART IDENTITY`);
  }
  await pg.exec(`
    INSERT INTO parties(id,name) VALUES (7,'Fixture party');
    INSERT INTO plant_materials(id,name,category,default_uom,is_active)
      VALUES (9,'20MM Aggregate','Aggregate','MT',1),(13,'BITUMEN VG-30','Bitumen','MT',1);
    INSERT INTO mix_templates(id,name,mix_type,bitumen_percent,ldo_norm)
      VALUES (4,'BC fixture','BC',5,6);
    INSERT INTO plant_supply_orders(id,order_no,party_id,period_from,period_to,status)
      VALUES (101,'PO-101',7,'2026-11-01','2026-11-30','open');
    INSERT INTO plant_supply_order_lines(id,order_id,mix_template_id,ordered_mt)
      VALUES (12,101,4,500);
    INSERT INTO plant_supply_order_mix_versions(
      id,order_line_id,effective_at,mix_name,source_bitumen_percent,bitumen_percent,reason,created_by_name
    ) VALUES (77,12,'2026-11-01 00:00:00+05:30','BC original',5,5,'Initial mix','Fixture Owner');
    INSERT INTO plant_supply_order_mix_version_components(id,mix_version_id,material_id,aggregate_share_percent,sort_order)
      VALUES (1,77,9,100,0);
    INSERT INTO plant_supply_order_material_scopes(order_id,material_id,scope)
      VALUES (101,9,'party'),(101,13,'party');
    INSERT INTO truck_dispatches(
      id,date,time,party_id,mix_template_id,truck_number,load_weight,
      theoretical_bitumen_qty,theoretical_bitumen_percent,theoretical_ldo_qty,theoretical_aggregates,
      actual_bitumen_qty,actual_bitumen_percent,actual_ldo_qty,bitumen_tank_number,
      supply_order_id,supply_order_mix_version_id,stock_deducted
    ) VALUES
      (201,'2026-11-10','08:00',7,4,'TRUCK-201',100,5,5,600,'{"9":95}',4.8,4.8,550,2,101,77,1),
      (202,'2026-11-11','09:00',7,4,'TRUCK-202',100,5,5,600,'{"9":95}',5.1,5.1,610,2,101,77,1),
      (203,'2026-11-12','10:00',7,4,'TRUCK-203',100,5,5,600,'{"9":95}',4.9,4.9,590,2,101,77,1);
    INSERT INTO stock_ledger(date,party_id,material_id,transaction_type,quantity_in,quantity_out,uom)
      VALUES ('2026-11-01',7,13,'opening',${bitumenOpening},0,'MT'),
             ('2026-11-01',7,9,'opening',500,0,'MT');
    INSERT INTO stock_ledger(date,party_id,material_id,transaction_type,reference_id,quantity_in,quantity_out,uom,tank_number,stock_position)
      VALUES
        ('2026-11-10',7,13,'dispatch',201,0,5,'MT',2,'tank_2'),
        ('2026-11-10',7,9,'dispatch',201,0,95,'MT',NULL,NULL),
        ('2026-11-11',7,13,'dispatch',202,0,5,'MT',2,'tank_2'),
        ('2026-11-11',7,9,'dispatch',202,0,95,'MT',NULL,NULL),
        ('2026-11-12',7,13,'dispatch',203,0,5,'MT',2,'tank_2'),
        ('2026-11-12',7,9,'dispatch',203,0,95,'MT',NULL,NULL);
    INSERT INTO stock_balances(material_id,party_id,balance,uom)
      VALUES (13,7,${bitumenOpening - 15},'MT'),(9,7,215,'MT');
  `);
}

beforeEach(async () => resetAndSeed());

describe("ORDER-MIX-FIX-01 ledger-backed corrections", () => {
  it("recalculates historical theoretical quantities, adjusts only theoretical stock, and audits", async () => {
    const result = await correctSupplyOrderMixVersion(101, 12, 77, {
      mixName: "Corrected BC",
      bitumenPercent: 5.5,
      components: [{ materialId: 9, mixPercent: 94.5 }],
      reason: "Corrected plant sheet",
    }, actor);

    expect(result.versionId).toBe(77);
    const versions = await holder.db.select().from(schema.plantSupplyOrderMixVersions);
    expect(versions[0]).toMatchObject({ mixName: "Corrected BC", bitumenPercent: 5.5, reason: "Initial mix" });
    const dispatches = await holder.db.select().from(schema.truckDispatches);
    expect(dispatches).toHaveLength(3);
    for (const [index, dispatch] of dispatches.entries()) {
      expect(Number(dispatch.theoreticalBitumenQty)).toBe(5.5);
      expect(Number(dispatch.theoreticalBitumenPercent)).toBe(5.5);
      expect(JSON.parse(dispatch.theoreticalAggregates!)).toEqual({ 9: 94.5 });
      expect(Number(dispatch.actualBitumenQty)).toBe([4.8, 5.1, 4.9][index]);
      expect(Number(dispatch.actualBitumenPercent)).toBe([4.8, 5.1, 4.9][index]);
      expect(Number(dispatch.actualLdoQty)).toBe([550, 610, 590][index]);
      expect(Number(dispatch.theoreticalLdoQty)).toBe(600);
    }
    const adjustments = await holder.db.select().from(schema.stockLedger)
      .where((await import("drizzle-orm")).eq(schema.stockLedger.transactionType, "adjustment"));
    expect(adjustments).toHaveLength(6);
    expect(adjustments.filter((row: any) => row.materialId === 13)).toHaveLength(3);
    expect(adjustments.filter((row: any) => row.materialId === 9)).toHaveLength(3);
    expect(adjustments.filter((row: any) => row.materialId === 13).every((row: any) =>
      Number(row.quantityOut) === 0.5 && row.tankNumber === 2 && row.stockPosition === "tank_2",
    )).toBe(true);
    expect(adjustments.filter((row: any) => row.materialId === 9).every((row: any) =>
      Number(row.quantityIn) === 0.5 && Number(row.quantityOut) === 0,
    )).toBe(true);
    const balances = await holder.db.select().from(schema.stockBalances);
    expect(Number(balances.find((row: any) => row.materialId === 13)?.balance)).toBe(83.5);
    expect(Number(balances.find((row: any) => row.materialId === 9)?.balance)).toBe(216.5);
    const audit = await holder.db.select().from(schema.auditLogs);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ module: "plant_supply_order", transactionId: 101, reason: "Corrected plant sheet" });
  }, 30_000);

  it("refuses a correction that would make the party's bitumen stock negative and rolls back", async () => {
    await resetAndSeed(15);
    await expect(correctSupplyOrderMixVersion(101, 12, 77, {
      mixName: "Too much bitumen",
      bitumenPercent: 10,
      components: [{ materialId: 9, mixPercent: 90 }],
      reason: "Test shortage",
    }, actor)).rejects.toThrow("Not enough BITUMEN VG-30 with Fixture party: short 15.000 MT.");

    const [version] = await holder.db.select().from(schema.plantSupplyOrderMixVersions);
    expect(version.mixName).toBe("BC original");
    const dispatches = await holder.db.select().from(schema.truckDispatches);
    expect(dispatches.every((dispatch: any) =>
      Number(dispatch.theoreticalBitumenPercent) === 5 && Number(dispatch.actualBitumenQty) > 0,
    )).toBe(true);
    expect(await holder.db.select().from(schema.stockLedger).where(
      (await import("drizzle-orm")).eq(schema.stockLedger.transactionType, "adjustment"),
    )).toHaveLength(0);
    expect(await holder.db.select().from(schema.auditLogs)).toHaveLength(0);
  }, 30_000);

  it("allows a positive giveback when the party already has a negative material balance", async () => {
    await resetAndSeed(0);
    await expect(correctSupplyOrderMixVersion(101, 12, 77, {
      mixName: "Lower bitumen mix",
      bitumenPercent: 4.5,
      components: [{ materialId: 9, mixPercent: 95.5 }],
      reason: "Give back excess",
    }, actor)).resolves.toMatchObject({ versionId: 77 });

    const [version] = await holder.db.select().from(schema.plantSupplyOrderMixVersions);
    expect(Number(version.bitumenPercent)).toBe(4.5);
    const dispatches = await holder.db.select().from(schema.truckDispatches);
    expect(dispatches.every((dispatch: any) => Number(dispatch.theoreticalBitumenQty) === 4.5)).toBe(true);
  }, 30_000);
});
