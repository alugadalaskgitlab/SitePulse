import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { is, SQL } from "drizzle-orm";
import * as schema from "../shared/schema";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("../server/db", () => ({ get db() { return holder.db; }, pool: {} }));

let pg: PGlite;
let storage: any;
let legacyAfterMigration: any[] = [];
const newColumns = new Set([
  "verified_by", "verified_at", "verify_remarks", "approved_without_verification",
  "verified_qty", "verify_reason",
]);

beforeAll(async () => {
  pg = new PGlite();
  const dialect = new PgDialect();
  for (const table of [schema.dieselRequirements, schema.dieselRequirementItems]) {
    const config = getTableConfig(table);
    const columns = config.columns.filter(column => !newColumns.has(column.name)).map(column => {
      let sql = `"${column.name}" ${column.getSQLType()}`;
      if (column.primary) sql += " PRIMARY KEY";
      if (column.notNull) sql += " NOT NULL";
      if (column.default !== undefined) {
        const value = column.default;
        sql += " DEFAULT " + (is(value, SQL) ? dialect.sqlToQuery(value).sql
          : typeof value === "object" ? `'${JSON.stringify(value)}'`
            : typeof value === "string" ? `'${value.replace(/'/g, "''")}'` : String(value));
      }
      return sql;
    });
    await pg.exec(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
  }
  await pg.exec(`
    INSERT INTO diesel_requirements (id, date, raised_by, total_planned, total_approved, status, approved_by, approved_at, qty_purchased, purchased_at)
    VALUES
      (9001, '2026-11-20', 'Old Approver', 80, 70, 'approved', 'Manager', '2026-11-20 10:00:00', NULL, NULL),
      (9002, '2026-11-21', 'Old Approver', 90, 90, 'purchased', 'Manager', '2026-11-21 10:00:00', 90, '2026-11-21 11:00:00')
  `);
  await pg.exec(readFileSync("migrations/0084_diesel_requirement_verification.sql", "utf8"));
  legacyAfterMigration = (await pg.query(`
    SELECT id, status, total_planned, total_approved, qty_purchased, approved_without_verification, verified_by, verified_at
    FROM diesel_requirements WHERE id IN (9001, 9002) ORDER BY id
  `)).rows;
  holder.db = drizzle(pg, { schema });
  const { DatabaseStorage } = await import("../server/storage");
  storage = new DatabaseStorage();
}, 60000);

afterAll(async () => { await pg?.close(); });

beforeEach(async () => {
  await pg.exec("TRUNCATE diesel_requirement_items, diesel_requirements RESTART IDENTITY");
  await holder.db.insert(schema.dieselRequirements).values({
    id: 1, date: "2026-11-27", raisedBy: "Engineer", totalPlanned: 80, status: "pending",
    authorUserId: 41, raisedFrom: "plant",
  });
  await holder.db.insert(schema.dieselRequirementItems).values([
    { id: 11, requirementId: 1, equipmentName: "Vehicle A", plannedQty: 60 },
    { id: 12, requirementId: 1, equipmentName: "Vehicle B", plannedQty: 20 },
  ]);
});

describe("DIESEL-04 verification storage", () => {
  it("adds verification fields without rewriting approved or purchased requirements", () => {
    expect(legacyAfterMigration).toEqual([
      expect.objectContaining({
        id: 9001, status: "approved", total_planned: 80, total_approved: 70,
        approved_without_verification: false, verified_by: null, verified_at: null,
      }),
      expect.objectContaining({
        id: 9002, status: "purchased", total_planned: 90, total_approved: 90, qty_purchased: 90,
        approved_without_verification: false, verified_by: null, verified_at: null,
      }),
    ]);
  });

  it("requires a reason for changed litres and stores unchanged and changed verified quantities", async () => {
    await expect(storage.verifyDieselRequirement(1, [
      { itemId: 11, verifiedQty: 55 },
      { itemId: 12, verifiedQty: 20 },
    ], "Verifier")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await storage.getDieselRequirement(1)).status).toBe("pending");

    const verified = await storage.verifyDieselRequirement(1, [
      { itemId: 11, verifiedQty: 55, reason: "Actual requirement confirmed" },
      { itemId: 12, verifiedQty: 20 },
    ], "Verifier", "Site check complete");
    expect(verified).toMatchObject({
      status: "verified", verifiedBy: "VERIFIER", verifyRemarks: "Site check complete",
      approvedWithoutVerification: false,
    });
    expect(verified.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(verified.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 11, verifiedQty: 55, verifyReason: "Actual requirement confirmed" }),
      expect.objectContaining({ id: 12, verifiedQty: 20, verifyReason: null }),
    ]));
  });

  it("sends a requirement back and clears verification when the raiser resubmits", async () => {
    const sentBack = await storage.sendBackDieselRequirement(1, "Check vehicle litres", "Verifier");
    expect(sentBack).toMatchObject({ status: "sent_back", verifiedBy: "VERIFIER", verifyRemarks: "Check vehicle litres" });
    const resubmitted = await storage.updateDieselRequirement(1, {
      date: "2026-11-27", raisedBy: "Engineer", totalPlanned: 75, status: "pending",
      remarks: "Updated after review", siteId: null, raisedFrom: "plant",
      items: [{ equipmentName: "Vehicle A", plannedQty: 55 }, { equipmentName: "Vehicle B", plannedQty: 20 }],
    });
    expect(resubmitted).toMatchObject({
      status: "pending", verifiedBy: null, verifiedAt: null, verifyRemarks: null,
      approvedWithoutVerification: false,
    });
    expect(resubmitted.items.every((item: any) => item.verifiedQty == null && item.verifyReason == null)).toBe(true);
  });

  it("blocks ordinary approval before verification and records the Owner bypass", async () => {
    await expect(storage.approveDieselRequirement(1, [
      { itemId: 11, approvedQty: 60 }, { itemId: 12, approvedQty: 20 },
    ], "Manager")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const approved = await storage.approveDieselRequirement(1, [
      { itemId: 11, approvedQty: 60 }, { itemId: 12, approvedQty: 20 },
    ], "Owner", true);
    expect(approved).toMatchObject({ status: "approved", approvedWithoutVerification: true, approvedBy: "OWNER" });
  });

  it("approves only up to verified litres after verification", async () => {
    await storage.verifyDieselRequirement(1, [
      { itemId: 11, verifiedQty: 55, reason: "Confirmed" },
      { itemId: 12, verifiedQty: 20 },
    ], "Verifier");
    await expect(storage.approveDieselRequirement(1, [
      { itemId: 11, approvedQty: 56 }, { itemId: 12, approvedQty: 20 },
    ], "Manager")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const approved = await storage.approveDieselRequirement(1, [
      { itemId: 11, approvedQty: 55 }, { itemId: 12, approvedQty: 20 },
    ], "Manager");
    expect(approved).toMatchObject({ status: "approved", approvedWithoutVerification: false, totalApproved: 75 });
  });
});
