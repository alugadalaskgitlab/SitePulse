import { afterAll, beforeAll, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { is, SQL, eq } from "drizzle-orm";
import { getTableConfig, PgDialect, PgTable } from "drizzle-orm/pg-core";
import * as schema from "../shared/schema";
import { dprCorrectionService } from "../server/dprCorrections";
import { planDprCorrection } from "../server/dprCorrectionPlan";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { calculateLengthFromChainage } from "../shared/dprGeometry";
import { normalizeExcavationMaterialOutcome } from "../shared/cutFillReconciliation";
import { hydrateCutFillConsumptions } from "../client/src/lib/cutFillLedger";
import { readDprSiteActivities, reconcileDprSiteActivities } from "../server/dprSiteActivities";
import { dprSectionStates } from "../shared/dprSections";
import { readSectionAggregate, saveDprSection, sectionSnapshot } from "../server/dprSections";
import { getLabourBlocks } from "../server/labourBlocks";
let pg: PGlite, db: any, service: ReturnType<typeof dprCorrectionService>;
const author = { id: 1, fullName: "Fixture Author" };
const admin = { id: 2, isAdmin: true, fullName: "Fixture Reviewer" };
let serial = 900;
beforeAll(async () => {
  pg = new PGlite();
  const dialect = new PgDialect();
  for (const table of Object.values(schema).filter(v => is(v, PgTable)) as PgTable[]) {
    const config = getTableConfig(table);
    const columns = config.columns.map(c => {
      let text = `"${c.name}" ${c.getSQLType()}`;
      if (c.primary) text += " PRIMARY KEY";
      if (c.notNull) text += " NOT NULL";
      if (c.default !== undefined) {
        const d = c.default;
        text += " DEFAULT " + (is(d, SQL) ? dialect.sqlToQuery(d).sql : Array.isArray(d) && c.getSQLType().endsWith("[]") ? "'{}'"
          : typeof d === "string" ? `'${d.replaceAll("'", "''")}'` : typeof d === "object" ? `'${JSON.stringify(d)}'` : String(d));
      }
      return text;
    });
    await pg.exec(`CREATE TABLE "${config.name}" (${columns.join(",")})`);
  }
  await pg.exec("ALTER TABLE dpr_site_activities ADD CONSTRAINT dpr_site_activities_test_dpr_fk FOREIGN KEY (dpr_id) REFERENCES dprs(id) ON DELETE CASCADE");
  await pg.exec("ALTER TABLE dpr_site_activity_staff ADD CONSTRAINT dpr_site_activity_staff_test_activity_fk FOREIGN KEY (site_activity_id) REFERENCES dpr_site_activities(id) ON DELETE CASCADE");
  await pg.exec("ALTER TABLE dpr_site_activity_staff ADD CONSTRAINT dpr_site_activity_staff_test_person_fk FOREIGN KEY (personnel_id) REFERENCES personnel(id)");
  db = drizzle(pg, { schema });
  service = dprCorrectionService(db, async () => {});
}, 60000);
afterAll(async () => pg?.close());

async function fixture() {
  const id = ++serial;
  await db.insert(schema.dprs).values({ id, site: "FIXTURE SITE", date: "2026-08-29", engineer: "FIXTURE", workType: "road", dprStatus: "submitted" });
  const [p] = await db.insert(schema.progressEntries).values({
    dprId: id, activity: "Earthwork", side: "LHS", chainageFrom: "1+000", chainageTo: "1+100", length: 100, quantity: 100, uom: "CUM",
  }).returning();
  const [e] = await db.insert(schema.equipmentLogs).values({
    dprId: id, machine: "FIXTURE MACHINE", plantUsageId: 188, openingReading: 18147.8, closingReading: 18154.3, hoursWorked: 6.5,
    startTime: null, endTime: null, openingDiesel: null, dieselBalanceInTank: null, diesel: 20, dieselSource: "plant_stock",
  }).returning();
  const dpr = await db.query.dprs.findFirst({ where: eq(schema.dprs.id, id) });
  const { correctionFields } = await import("../server/dprCorrectionPlan");
  const mapped = (row: any, section: string) => Object.fromEntries(correctionFields[section].map(k => [k, row[k]]));
  const form: any = {
    header: mapped(dpr, "header"), workType: "road", structureItems: [], labour: [], materials: [], sitePurchases: [], siteActivities: [],
    progress: [{ ...mapped(p, "progress"), persistedId: p.id, chainageFrom: "1+100", chainageTo: "1+200", chainageOverrideReason: "Site register correction" }],
    equipment: [{ ...mapped(e, "equipment"), persistedId: e.id, workAssignmentEdited: true }],
  };
  return { id, p, e, form };
}
async function addDraftBillImpact(f: any) {
  const [bill] = await db.insert(schema.vendorBills).values({
    billDate: "2026-08-29", billNo: `FIXTURE-${f.id}`, billType: "equipment",
    vendorName: "FIXTURE VENDOR", status: "draft", totalAmount: 500,
  }).returning();
  await db.insert(schema.vendorBillItems).values({
    billId: bill.id, date: "2026-08-29", category: "equipment", description: "FIXTURE MACHINE",
    qty: 6.5, unit: "HRS", rate: 76.92, amount: 500, source: `auto:dpr_equipment:${f.e.id}`,
    equipmentId: f.e.equipmentId,
  });
  return bill;
}
const submit = async (f: any, actor = author) => {
  const review = await service.preview(f.id, f.form, actor);
  expect(review.blocked).toEqual([]);
  return service.submit(f.id, { form: f.form, baseHash: review.baseHash, reason: "Correct from site register", confirmImpact: true }, actor);
};

it("keeps finalized labour-block edits pending until a different administrator approves them", async () => {
  const f = await fixture();
  const [savedBlock] = await db.insert(schema.labourBlocks).values({
    sourceType: "dpr", sourceId: f.id, workDate: "2026-08-29", kind: "contractor",
    contractorName: "FIXTURE GANG", workDone: "CLEANING", groupForBilling: false,
    createdByUserId: author.id, createdByName: author.fullName,
  }).returning();
  const [savedWorker] = await db.insert(schema.labourBlockWorkers).values({
    blockId: savedBlock.id, name: "RAVI", gender: "M", dayType: "full_day", manDays: "1",
  }).returning();
  f.form.labourBlocks = [
    { ...savedBlock, workers: [{ ...savedWorker }] },
    { kind: "individual", groupForBilling: true, groupName: "FIXTURE GROUP", workDone: "CLEANING",
      workers: [{ name: "SITA", gender: "F", dayType: "half_day" }] },
  ];
  const review = await service.preview(f.id, f.form, author);
  expect(review.blocked).toEqual([]);
  expect(review.changes).toContainEqual(expect.objectContaining({ section: "labourBlocks", requiresApproval: true }));
  const pending = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Add today's labour record", confirmImpact: true,
  }, author);
  expect(pending.pending).toBe(true);
  expect(await getLabourBlocks(db, "dpr", f.id)).toHaveLength(1);
  const approved = await service.decide(f.id, pending.requestId, {
    approve: true, confirmImpact: true, reason: "Verified labour entry",
  }, admin);
  expect(approved.labourBlocks).toHaveLength(2);
  expect((await getLabourBlocks(db, "dpr", f.id)).map(block => block.workDone)).toEqual(["CLEANING", "CLEANING"]);
});
async function derivedGeometryFixture(copyId = 402) {
  const f = await fixture();
  const originalId = f.id;
  // Isolated PGlite copy of DPR #402: same geometry and WMM quantity facts,
  // never the development or production record.
  await db.update(schema.dprs).set({ id: copyId }).where(eq(schema.dprs.id, originalId));
  await db.update(schema.progressEntries).set({ dprId: copyId }).where(eq(schema.progressEntries.dprId, originalId));
  await db.update(schema.equipmentLogs).set({ dprId: copyId }).where(eq(schema.equipmentLogs.dprId, originalId));
  f.id = copyId;
  await db.update(schema.progressEntries).set({
    chainageFrom: "0+380", chainageTo: "0+700", length: 320, width: 3.75, thickness: 0.15,
    quantity: 180, quantitySource: "calculated", uom: "CUM",
  }).where(eq(schema.progressEntries.id, f.p.id));
  Object.assign(f.form.progress[0], {
    chainageFrom: "0+380", chainageTo: "0+700", length: 320, width: 3.75, thickness: 0.15,
    quantity: 180, quantitySource: "calculated", uom: "CUM",
  });
  f.form.progress[0].chainageFrom = "0+400";
  return f;
}
it("lets only an Owner apply a reviewed, reasoned derived-quantity correction directly", async () => {
  const owner = { id: 3, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  const f = await derivedGeometryFixture();
  const review = await service.preview(f.id, f.form, owner);
  expect(review.requiresApproval).toBe(true);
  expect(review.changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ field: "length", oldValue: 320, newValue: 300, requiresApproval: true, derived: true }),
    expect.objectContaining({ field: "quantity", oldValue: 180, newValue: 168.75, requiresApproval: true, derived: true }),
  ]));
  const result: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Checked against the signed site register", confirmImpact: true,
  }, owner);
  expect(result.pending).toBeUndefined();
  expect(result.progress[0]).toMatchObject({ chainageFrom: "0+400", chainageTo: "0+700", length: 300, quantity: 168.75 });
  expect(await db.select().from(schema.editPermissionRequests).where(eq(schema.editPermissionRequests.recordId, f.id))).toEqual([]);
  const audit = (await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.transactionId, f.id)))
    .find((row: any) => row.action === "correction_applied");
  expect(audit).toMatchObject({ userId: owner.id, userRole: "owner", reason: "Checked against the signed site register" });
  expect(audit.newValues.ownerDirectCorrection).toBe(true);
  expect(audit.newValues.changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ field: "length", oldValue: 320, newValue: 300 }),
    expect.objectContaining({ field: "quantity", oldValue: 180, newValue: 168.75 }),
  ]));
  const history: any[] = await service.list(f.id);
  expect(history[0]).toMatchObject({ status: "owner_corrected", requestReason: "Checked against the signed site register" });
  expect(history[0].changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ field: "length", oldValue: 320, newValue: 300 }),
    expect.objectContaining({ field: "quantity", oldValue: 180, newValue: 168.75 }),
  ]));
});

it("lets an Owner save a submitted DPR's active personnel link with its staff display name", async () => {
  const owner = { id: 303, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  const f = await fixture();
  const [staff] = await db.insert(schema.personnel).values({
    name: "LINKED DPR ENGINEER", role: "Engineer", isActive: 1,
  }).returning();
  f.form.header.engineerPersonnelId = staff.id;
  f.form.header.engineer = `${staff.name} - ${staff.role}`;
  const review = await service.preview(f.id, f.form, owner);
  expect(review.blocked).toEqual([]);
  expect(review.ownerDirectAllowed).toBe(true);
  expect(review.changes).toContainEqual(expect.objectContaining({
    section: "header", field: "engineerPersonnelId", oldValue: null, newValue: staff.id,
  }));
  const saved: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Link to the personnel register", confirmImpact: true,
  }, owner);
  expect(saved).toMatchObject({ engineer: `${staff.name} - ${staff.role}`, engineerPersonnelId: staff.id });
  expect(await db.select({ engineer: schema.dprs.engineer, engineerPersonnelId: schema.dprs.engineerPersonnelId })
    .from(schema.dprs).where(eq(schema.dprs.id, f.id)))
    .toEqual([{ engineer: `${staff.name} - ${staff.role}`, engineerPersonnelId: staff.id }]);
});
it("lets an Owner assign a blank DPR project and item together as a reviewed Owner correction", async () => {
  const owner = { id: 31, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  const f = await fixture();
  f.form.header.boqProjectId = 77;
  f.form.progress[0].boqItemId = 901;
  const blockedForEditor = await service.preview(f.id, f.form, author);
  expect(blockedForEditor.blocked).toEqual(expect.arrayContaining([
    expect.objectContaining({ field: "boqProjectId" }),
  ]));
  const review = await service.preview(f.id, f.form, owner);
  expect(review.blocked).toEqual([]);
  expect(review.requiresApproval).toBe(true);
  expect(review.ownerDirectAllowed).toBe(true);
  expect(review.changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ section: "header", field: "boqProjectId", oldValue: null, newValue: 77 }),
    expect.objectContaining({ section: "progress", field: "boqItemId", oldValue: null, newValue: 901 }),
  ]));
  const result: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Link to the same-site BOQ after review", confirmImpact: true,
  }, owner);
  expect(result.pending).toBeUndefined();
  expect(result.boqProjectId).toBe(77);
  expect(result.progress[0].boqItemId).toBe(901);
  expect((await service.list(f.id))[0]).toMatchObject({ status: "owner_corrected" });
});
it("lets the Owner directly correct an incidental rework flag and BOQ link after review", async () => {
  const owner = { id: 3, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  const f = await fixture();
  Object.assign(f.form.progress[0], {
    boqItemId: 701,
    isIncidental: true,
    incidentalDescription: "Rework of the shoulder",
    reworkNoNewMaterial: true,
  });
  const beforeStock = await db.select().from(schema.stockLedger);
  const review = await service.preview(f.id, f.form, owner);
  expect(review.blocked).toEqual([]);
  const result: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Checked against the signed field register", confirmImpact: true,
  }, owner);
  expect(result.pending).toBeUndefined();
  expect(await db.query.progressEntries.findFirst({ where: eq(schema.progressEntries.id, f.p.id) }))
    .toMatchObject({ boqItemId: 701, isIncidental: true, reworkNoNewMaterial: true });
  expect(await db.select().from(schema.stockLedger)).toEqual(beforeStock);
  expect((await service.list(f.id))[0]).toMatchObject({ status: "owner_corrected", requestedByName: "Fixture Owner" });
});

it("lets an Owner directly correct a reviewed layer and only the linked BOQ unit", async () => {
  const owner = { id: 3, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  const f = await fixture();
  await db.insert(schema.boqItems).values({
    id: 7001, boqProjectId: 7001, description: "Layer fixture", itemName: "Layer fixture", unit: "SQM",
  });
  await db.update(schema.dprs).set({ boqProjectId: 7001 }).where(eq(schema.dprs.id, f.id));
  await db.update(schema.progressEntries).set({ boqItemId: 7001, uom: "CUM" }).where(eq(schema.progressEntries.id, f.p.id));
  f.form.header.boqProjectId = 7001;
  Object.assign(f.form.progress[0], { boqItemId: 7001, uom: "SQM", layerNo: 2 });

  const review = await service.preview(f.id, f.form, owner);
  expect(review.blocked).toEqual([]);
  expect(review.ownerDirectAllowed).toBe(true);
  expect(review.changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ field: "layerNo", oldValue: null, newValue: 2, requiresApproval: true }),
    expect.objectContaining({ field: "uom", oldValue: "CUM", newValue: "SQM", requiresApproval: true }),
  ]));
  const result: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Checked against the signed layer register", confirmImpact: true,
  }, owner);
  expect(result.pending).toBeUndefined();
  expect(await db.query.progressEntries.findFirst({ where: eq(schema.progressEntries.id, f.p.id) }))
    .toMatchObject({ layerNo: 2, uom: "SQM", quantity: 100, boqItemId: 7001 });

  const invalid = await fixture();
  await db.update(schema.dprs).set({ boqProjectId: 7001 }).where(eq(schema.dprs.id, invalid.id));
  await db.update(schema.progressEntries).set({ boqItemId: 7001 }).where(eq(schema.progressEntries.id, invalid.p.id));
  invalid.form.header.boqProjectId = 7001;
  Object.assign(invalid.form.progress[0], { boqItemId: 7001, uom: "MT", layerNo: 1 });
  const invalidReview = await service.preview(invalid.id, invalid.form, owner);
  expect(invalidReview.blocked).toEqual(expect.arrayContaining([
    expect.objectContaining({ field: "uom", message: expect.stringContaining("linked BOQ item's unit") }),
  ]));
});

async function thicknessCorrectionFixture() {
  const f = await fixture();
  await db.update(schema.progressEntries).set({
    chainageFrom: "1+000", chainageTo: "1+300", length: 300,
    width: 3.5, thickness: 0.175, quantity: 183.75, quantitySource: "calculated",
  }).where(eq(schema.progressEntries.id, f.p.id));
  Object.assign(f.form.progress[0], {
    chainageFrom: "1+000", chainageTo: "1+300", length: 300,
    width: 3.5, thickness: 0.15, quantity: 183.75, quantitySource: "calculated",
  });
  return f;
}

it("saves the Owner's reviewed 0.175 m to 0.15 m thickness correction directly at 157.5 cum", async () => {
  const owner = { id: 3, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  const f = await thicknessCorrectionFixture();
  const review = await service.preview(f.id, f.form, owner);
  expect(review.blocked).toEqual([]);
  expect(review.ownerDirectAllowed).toBe(true);
  const result: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Checked against the approved cross section", confirmImpact: true,
  }, owner);
  expect(result.pending).toBeUndefined();
  expect(await db.query.progressEntries.findFirst({ where: eq(schema.progressEntries.id, f.p.id) }))
    .toMatchObject({ thickness: 0.15, quantity: 157.5, quantitySource: "calculated" });
  expect((await service.list(f.id))[0]).toMatchObject({ status: "owner_corrected", requestedByName: "Fixture Owner" });
});

it("sends the same reviewed thickness correction by a non-Owner through approval", async () => {
  const f = await thicknessCorrectionFixture();
  const review = await service.preview(f.id, f.form, author);
  const result: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Checked against the approved cross section", confirmImpact: true,
  }, author);
  expect(result.pending).toBe(true);
  expect(await db.query.progressEntries.findFirst({ where: eq(schema.progressEntries.id, f.p.id) }))
    .toMatchObject({ thickness: 0.175, quantity: 183.75 });
});

it("keeps the Owner split as two chainage rows with divided quantity and no postings", async () => {
  const owner = { id: 3, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  const f = await fixture();
  f.form.splitProgress = {
    sourcePersistedId: f.p.id,
    splitAt: "1+150",
    secondIsIncidental: true,
    secondIncidentalDescription: "Incidental shoulder cleanup",
    secondReworkNoNewMaterial: true,
  };
  const stockBefore = await db.select().from(schema.stockLedger);
  const materialBefore = await db.select().from(schema.materialLogs);
  const review = await service.preview(f.id, f.form, owner);
  expect(review.blocked).toEqual([]);
  expect(review.changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ field: "split", requiresApproval: true }),
  ]));
  const result: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Split from the measured chainage register", confirmImpact: true,
  }, owner);
  expect(result.pending).toBeUndefined();
  const rows = await db.select().from(schema.progressEntries).where(eq(schema.progressEntries.dprId, f.id));
  expect(rows).toHaveLength(2);
  expect(rows.map((row: any) => [row.chainageFrom, row.chainageTo]).sort()).toEqual([
    ["1+100", "1+150"], ["1+150", "1+200"],
  ]);
  expect(rows.reduce((sum: number, row: any) => sum + Number(row.quantity), 0)).toBeCloseTo(100);
  expect(rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ isIncidental: true, reworkNoNewMaterial: true, incidentalDescription: "Incidental shoulder cleanup" }),
  ]));
  expect(await db.select().from(schema.stockLedger)).toEqual(stockBefore);
  expect(await db.select().from(schema.materialLogs)).toEqual(materialBefore);
});

it("lets a requester withdraw a pending correction without changing the DPR", async () => {
  const f = await fixture();
  const result: any = await submit(f);
  expect(result.pending).toBe(true);
  await service.withdraw(f.id, result.requestId, author);
  expect((await db.select().from(schema.editPermissionRequests).where(eq(schema.editPermissionRequests.id, result.requestId)))[0].status)
    .toBe("withdrawn");
  expect(await db.query.progressEntries.findFirst({ where: eq(schema.progressEntries.id, f.p.id) }))
    .toMatchObject({ chainageFrom: "1+000", chainageTo: "1+100", quantity: 100 });
});
it("keeps derived-quantity corrections by non-Owners in the existing approval flow", async () => {
  const f = await derivedGeometryFixture(403);
  const review = await service.preview(f.id, f.form, author);
  expect(review.requiresApproval).toBe(true);
  const result: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Checked against the signed site register", confirmImpact: true,
  }, author);
  expect(result.pending).toBe(true);
  const unchanged = await db.query.progressEntries.findFirst({ where: eq(schema.progressEntries.id, f.p.id) });
  expect(unchanged).toMatchObject({ chainageFrom: "0+380", chainageTo: "0+700", length: 320, quantity: 180 });
});
it("lets the Owner directly save a reviewed equipment correction and preserves its bill-impact note", async () => {
  const owner = { id: 3, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  const f = await fixture();
  const bill = await addDraftBillImpact(f);
  f.form.equipment[0].startTime = "08:00";
  f.form.equipment[0].usageStatus = "working";
  f.form.equipment[0].task = "PAVING";
  const review = await service.preview(f.id, f.form, owner);
  expect(review.requiresApproval).toBe(true);
  expect(review.ownerDirectAllowed).toBe(true);
  expect(review.impact).toContainEqual(expect.stringContaining(`Bill #${bill.id} (draft): existing quantity 6.5, amount 500 remains unchanged`));
  const result: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Checked against the equipment register", confirmImpact: true,
  }, owner);
  expect(result.pending).toBeUndefined();
  const corrected = await db.query.equipmentLogs.findFirst({ where: eq(schema.equipmentLogs.id, f.e.id) });
  expect(corrected).toMatchObject({ startTime: "08:00", usageStatus: "working", task: "PAVING" });
  expect((await db.select().from(schema.vendorBillItems).where(eq(schema.vendorBillItems.billId, bill.id)))[0])
    .toMatchObject({ qty: 6.5, amount: 500 });
  const history: any[] = await service.list(f.id);
  expect(history[0]).toMatchObject({
    status: "owner_corrected", requestedByName: owner.fullName,
    requestReason: "Checked against the equipment register",
  });
  expect(Number.isFinite(new Date(history[0].createdAt).getTime())).toBe(true);
  expect(history[0].impact).toContainEqual(expect.stringContaining(`Bill #${bill.id} (draft)`));
});
it("keeps the same equipment correction pending for a non-Owner admin and blocks self-approval", async () => {
  const owner = { id: 3, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  const nonOwnerAdmin = { id: 4, isAdmin: true, fullName: "Fixture Admin" };
  const f = await fixture();
  f.form.equipment[0].startTime = "08:00";
  f.form.equipment[0].usageStatus = "working";
  const review = await service.preview(f.id, f.form, nonOwnerAdmin);
  expect(review.ownerDirectAllowed).toBe(false);
  const pending: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Checked against the equipment register", confirmImpact: true,
  }, nonOwnerAdmin);
  expect(pending.pending).toBe(true);
  expect(await db.query.equipmentLogs.findFirst({ where: eq(schema.equipmentLogs.id, f.e.id) }))
    .toMatchObject({ startTime: null, usageStatus: null });
  await expect(service.decide(f.id, pending.requestId, {
    approve: true, reason: "Checked by requester", confirmImpact: true,
  }, nonOwnerAdmin)).rejects.toThrow("You cannot approve or review your own correction");
  const approved = await service.decide(f.id, pending.requestId, {
    approve: true, reason: "Reviewed against equipment register", confirmImpact: true,
  }, owner);
  expect(approved.equipment[0]).toMatchObject({ startTime: "08:00", usageStatus: "working" });
  expect(await db.query.equipmentLogs.findFirst({ where: eq(schema.equipmentLogs.id, f.e.id) }))
    .toMatchObject({ startTime: "08:00", usageStatus: "working" });
});
it("saves chainage-only on any submitted DPR and preserves missing usage, tanks and equipment identity", async () => {
  const f = await fixture();
  const owner = { id: 3, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  const result = await submit(f, owner);
  expect(result.id).toBe(f.id);
  const [row] = await db.select().from(schema.equipmentLogs).where(eq(schema.equipmentLogs.id, f.e.id));
  expect(row).toEqual(f.e);
  expect((await db.select().from(schema.equipmentUsage))).toHaveLength(0);
  expect((await db.select().from(schema.stockLedger))).toHaveLength(0);
  expect((await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.transactionId, f.id)))[0].newValues.revision).toBe(1);
});
it("preserves an unlinked BOQ item through reviewed quantity correction without creating a version or equipment usage", async () => {
  const f = await fixture();
  const reportsBefore = await db.select().from(schema.dprs);
  const usageBefore = await db.select().from(schema.equipmentUsage);
  await db.update(schema.progressEntries).set({ boqItemId: 701, programmeBarId: null })
    .where(eq(schema.progressEntries.id, f.p.id));
  Object.assign(f.form.progress[0], { boqItemId: 701, programmeBarId: null, quantity: 1250 });
  const pending: any = await submit(f);
  expect(pending.requestId).toBeTypeOf("number");
  await service.decide(f.id, pending.requestId, {
    approve: true, reason: "Measured quantity checked against site register", confirmImpact: true,
  }, admin);
  const row = await db.query.progressEntries.findFirst({ where: eq(schema.progressEntries.id, f.p.id) });
  expect(row).toMatchObject({ dprId: f.id, boqItemId: 701, programmeBarId: null, quantity: 1250 });
  expect(await db.select().from(schema.equipmentLogs).where(eq(schema.equipmentLogs.id, f.e.id))).toEqual([f.e]);
  expect((await db.select().from(schema.dprs)).map((row: any) => row.id).sort()).toEqual(reportsBefore.map((row: any) => row.id).sort());
  expect(await db.select().from(schema.equipmentUsage)).toEqual(usageBefore);
});
it("site-register timing is staged then approved by another Administrator without updating a paid bill", async () => {
  const f = await fixture();
  await db.insert(schema.vendorBills).values({ id: f.id, billNo: `FIX-${f.id}`, vendorName: "FIXTURE VENDOR", billDate: "2026-08-29", billType: "equipment", status: "paid", totalAmount: "5850" });
  await db.insert(schema.vendorBillItems).values({ billId: f.id, source: `auto:dpr_equipment:${f.e.id}`, description: "Fixture paid hire", qty: 6.5, amount: 5850 });
  f.form.equipment[0].startTime = "08:00";
  f.form.equipment[0].endTime = "14:30";
  const beforeBill = await db.select().from(schema.vendorBills).where(eq(schema.vendorBills.id, f.id));
  const request: any = await submit(f);
  expect(request.pending).toBe(true);
  expect((await db.select().from(schema.equipmentLogs).where(eq(schema.equipmentLogs.id, f.e.id)))[0].startTime).toBeNull();
  await expect(service.decide(f.id, request.requestId, { approve: true, reason: "Checked source register", confirmImpact: true }, { ...author, isAdmin: true })).rejects.toThrow("own correction");
  await service.decide(f.id, request.requestId, { approve: true, reason: "Checked source register", confirmImpact: true }, admin);
  expect((await db.select().from(schema.equipmentLogs).where(eq(schema.equipmentLogs.id, f.e.id)))[0]).toMatchObject({ id: f.e.id, plantUsageId: 188, startTime: "08:00", hoursWorked: 6.5 });
  expect(await db.select().from(schema.vendorBills).where(eq(schema.vendorBills.id, f.id))).toEqual(beforeBill);
  await expect(service.decide(f.id, request.requestId, { approve: true, reason: "Checked source register", confirmImpact: true }, admin)).rejects.toThrow("no longer pending");
});
it("blank readings remain null; explicitly entered zeros are approved measurements", async () => {
  const f = await fixture();
  f.form.equipment[0].openingDiesel = 0;
  f.form.equipment[0].dieselBalanceInTank = 0;
  const pending: any = await submit(f);
  await service.decide(f.id, pending.requestId, { approve: true, reason: "Zero measurements confirmed", confirmImpact: true }, admin);
  const [row] = await db.select().from(schema.equipmentLogs).where(eq(schema.equipmentLogs.id, f.e.id));
  expect(row.openingDiesel).toBe(0); expect(row.dieselBalanceInTank).toBe(0); expect(row.diesel).toBe(20);
});
it("rejects stale review, unauthenticated save, non-admin approval and reassigned usage", async () => {
  const f = await fixture();
  const review = await service.preview(f.id, f.form, author);
  await db.update(schema.equipmentLogs).set({ task: "Changed meanwhile" }).where(eq(schema.equipmentLogs.id, f.e.id));
  await expect(service.submit(f.id, { form: f.form, baseHash: review.baseHash, reason: "Correct from register", confirmImpact: true }, author)).rejects.toThrow("changed since review");
  await expect(service.preview(f.id, f.form, {} as any)).rejects.toThrow("Authentication");
  await expect(service.decide(f.id, 1, { approve: true, reason: "Checked register", confirmImpact: true }, author)).rejects.toThrow("Administrator");
  f.form.equipment[0].plantUsageId = null;
  expect((await service.preview(f.id, f.form, author)).blocked.some(b => b.field === "plantUsageId")).toBe(true);
});
it("blocks submitted equipment removal through reviewed corrections and preserves its original identity", async () => {
  const f = await fixture();
  f.form.equipment = [];
  const review = await service.preview(f.id, f.form, author);
  expect(review.blocked).toContainEqual(expect.objectContaining({ section: "equipment", field: "rows" }));
  await expect(service.submit(f.id, {
    form: f.form, baseHash: review.baseHash,
    reason: "Attempted removal from historical report", confirmImpact: true,
  }, { ...author, isAdmin: true })).rejects.toThrow();
  expect(await db.select().from(schema.equipmentLogs).where(eq(schema.equipmentLogs.id, f.e.id))).toEqual([f.e]);
  expect(await db.select().from(schema.editPermissionRequests).where(eq(schema.editPermissionRequests.recordId, f.id))).toEqual([]);
});
it("rejects a proposal made stale before approval, without modifying records", async () => {
  const f = await fixture(); f.form.equipment[0].openingDiesel = 0;
  const pending: any = await submit(f);
  await db.update(schema.dprs).set({ remarks: "Changed after proposal" }).where(eq(schema.dprs.id, f.id));
  await expect(service.decide(f.id, pending.requestId, { approve: true, reason: "Checked site register", confirmImpact: true }, admin)).rejects.toThrow("stale");
  expect((await db.select().from(schema.equipmentLogs).where(eq(schema.equipmentLogs.id, f.e.id)))[0].openingDiesel).toBeNull();
});
it("executes real SiteEdit hydration and accepts empty labour placeholders, raw flags and unchanged legacy nulls", async () => {
  const f = await fixture();
  const source = ts.createSourceFile("SiteEdit.tsx", readFileSync("client/src/pages/SiteEdit.tsx", "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "mapDprToFormState")!;
  const js = ts.transpileModule(fn.getText(source).replace("export function", "function"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const map = new Function("calculateLengthFromChainage", "normalizeExcavationMaterialOutcome", "hydrateCutFillConsumptions", "newEntryKey", "newLabourRowKey", "readLabourWorkerNames", `${js};return mapDprToFormState;`)(
    calculateLengthFromChainage, normalizeExcavationMaterialOutcome, hydrateCutFillConsumptions, () => "fixture-entry", () => "fixture-worker", (r: any) => r.workerNames);
  const saved = await db.query.dprs.findFirst({ where: eq(schema.dprs.id, f.id), with: { progress: true, equipment: true, labour: true, materials: true, sitePurchases: true, structureItems: true } });
  const form = map(saved);
  // Match the live editor: its hidden road-mode structure placeholder is not
  // submitted as new structural evidence.
  form.structureItems = form.workType === "structure" || saved.structureItems.length ? form.structureItems : [];
  form.progress[0].chainageFrom = "1+100"; form.progress[0].chainageTo = "1+200";
  form.progress[0].chainageOverrideReason = "Confirmed source register";
  form.equipment[0].workAssignmentEdited = true;
  const review = await service.preview(f.id, JSON.parse(JSON.stringify(form)), author);
  expect(review.blocked).toEqual([]);
  expect(review.changes.every(c => c.section === "progress")).toBe(true);
  expect(review.requiresApproval).toBe(true);
});
it("rolls back correction and retains all evidence if its audit cannot be inserted", async () => {
  const f = await fixture();
  const before = await db.select().from(schema.progressEntries).where(eq(schema.progressEntries.id, f.p.id));
  await pg.exec("ALTER TABLE audit_logs ADD CONSTRAINT fail_correction_audit CHECK (action <> 'correction_applied') NOT VALID");
  const owner = { id: 3, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  try { await expect(submit(f, owner)).rejects.toThrow(); }
  finally { await pg.exec("ALTER TABLE audit_logs DROP CONSTRAINT fail_correction_audit"); }
  expect(await db.select().from(schema.progressEntries).where(eq(schema.progressEntries.id, f.p.id))).toEqual(before);
});
it("DPR314: approves cleared placeholder tanks, assignments, layer and derived quantity; preserves log741/usage188 and paid bill48", async () => {
  const f = await fixture();
  await db.update(schema.dprs).set({ id: 314, boqProjectId: 77 }).where(eq(schema.dprs.id, f.id));
  await db.update(schema.progressEntries).set({ dprId: 314, width: 2, thickness: 0.5, quantitySource: "calculated", boqItemId: 710 }).where(eq(schema.progressEntries.id, f.p.id));
  await db.update(schema.equipmentLogs).set({ id: 741, dprId: 314, openingDiesel: 0, dieselBalanceInTank: 0, startTime: "08:00", endTime: "16:00" }).where(eq(schema.equipmentLogs.id, f.e.id));
  await db.insert(schema.boqProjects).values({ id: 77, name: "FIXTURE PROJECT" });
  await db.insert(schema.boqItems).values([{ id: 710, boqProjectId: 77, description: "Earthwork", unit: "CUM" }, { id: 711, boqProjectId: 77, description: "Second activity", unit: "CUM" }]);
  await db.insert(schema.vendorBills).values({ id: 48, billNo: "FIX48", vendorName: "Fixture", billDate: "2026-08-29", billType: "equipment", status: "paid", totalAmount: "5850" });
  await db.insert(schema.vendorBillItems).values({ id: 438, billId: 48, source: "auto:dpr_equipment:741", description: "Paid hire", qty: 6.5, amount: 5850 });
  const saved = await db.query.dprs.findFirst({ where: eq(schema.dprs.id, 314), with: { progress: true, equipment: true, labour: true, materials: true, sitePurchases: true, structureItems: true } });
  const source = ts.createSourceFile("SiteEdit.tsx", readFileSync("client/src/pages/SiteEdit.tsx", "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "mapDprToFormState")!;
  const js = ts.transpileModule(fn.getText(source).replace("export function", "function"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const map = new Function("calculateLengthFromChainage", "normalizeExcavationMaterialOutcome", "hydrateCutFillConsumptions", "newEntryKey", "newLabourRowKey", "readLabourWorkerNames", `${js};return mapDprToFormState;`)(
    calculateLengthFromChainage, normalizeExcavationMaterialOutcome, hydrateCutFillConsumptions, () => "fixture314", () => "worker314", (r: any) => r.workerNames);
  const form = map(saved); form.structureItems = [];
  Object.assign(form.progress[0], { chainageFrom: "1+100", chainageTo: "1+300", layerNo: 2, chainageOverrideReason: "Corrected lift and site register chainages" });
  Object.assign(form.equipment[0], { openingDiesel: null, dieselBalanceInTank: null, boqItemId: 710,
    activitySegments: [{ startTime: "08:00", endTime: "12:00", boqItems: [{ boqItemId: 710 }, { boqItemId: 711 }] }] });
  const billBefore = await db.select().from(schema.vendorBills).where(eq(schema.vendorBills.id, 48));
  const lineBefore = await db.select().from(schema.vendorBillItems).where(eq(schema.vendorBillItems.id, 438));
  const review = await service.preview(314, JSON.parse(JSON.stringify(form)), author);
  expect(review.blocked).toEqual([]);
  expect(review.changes).toContainEqual(expect.objectContaining({ field: "quantity", newValue: 200, derived: true }));
  expect(review.changes).toContainEqual(expect.objectContaining({ field: "activitySegments", requiresApproval: true }));
  const pending: any = await service.submit(314, { form, baseHash: review.baseHash, reason: "Verified contemporaneous site register", confirmImpact: true }, author);
  expect(pending.pending).toBe(true);
  await service.decide(314, pending.requestId, { approve: true, reason: "Reviewed register and financial impact", confirmImpact: true }, admin);
  const [equipment] = await db.select().from(schema.equipmentLogs).where(eq(schema.equipmentLogs.id, 741));
  expect(equipment).toMatchObject({ plantUsageId: 188, hoursWorked: 6.5, openingReading: 18147.8, closingReading: 18154.3, openingDiesel: null, dieselBalanceInTank: null, diesel: 20 });
  const segments = await db.select().from(schema.equipmentActivitySegments).where(eq(schema.equipmentActivitySegments.equipmentLogId, 741));
  expect(segments).toHaveLength(1); expect(segments[0].hoursWorked).toBe(4);
  expect(await db.select().from(schema.vendorBills).where(eq(schema.vendorBills.id, 48))).toEqual(billBefore);
  expect(await db.select().from(schema.vendorBillItems).where(eq(schema.vendorBillItems.id, 438))).toEqual(lineBefore);
  expect(await db.select().from(schema.equipmentUsage)).toHaveLength(0);
  expect(await db.select().from(schema.stockLedger)).toHaveLength(0);
  const invalid = structuredClone(form);
  invalid.equipment[0].activitySegments.push({ startTime: "11:00", endTime: "13:00", boqItems: [{ boqItemId: 710 }] });
  expect((await service.preview(314, invalid, author)).blocked.some(b => b.field === "activitySegments")).toBe(true);
  const foreign = structuredClone(form);
  foreign.equipment[0].activitySegments[0].boqItems = [{ boqItemId: 999999 }];
  expect((await service.preview(314, foreign, author)).blocked.some(b => b.message.includes("saved project"))).toBe(true);
  const duration = structuredClone(form);
  duration.equipment[0].activitySegments = [{ startTime: "08:00", endTime: "16:30", boqItems: [{ boqItemId: 710 }] }];
  expect((await service.preview(314, duration, author)).blocked.some(b => b.field === "activitySegments")).toBe(true);
});

it("saves and restores each optional site activity type, staff links, attachment and server Pass/Fail", async () => {
  const f = await fixture();
  await db.update(schema.dprs).set({ dprStatus: "draft" }).where(eq(schema.dprs.id, f.id));
  const [person] = await db.insert(schema.personnel).values({ name: "Fixture Surveyor", role: "Surveyor", isActive: 1 }).returning();
  const rows = [
    { activityType: "levels", levelsKind: "Own check", chainageFrom: 2.6, chainageTo: 2.8, layer: "WMM", note: "Reference level checked", personnelIds: [person.id] },
    { activityType: "test", testName: "CBR", testPlace: "Site lab", layer: "GSB", chainageFrom: 2.7, side: "LHS", resultValue: "97.8", requiredValue: "97", personnelIds: [person.id], attachment: { fileName: "cbr.pdf", objectPath: "/objects/site-activity-cbr.pdf", mimeType: "application/pdf", fileSize: 100 } },
    { activityType: "office", officeWork: "MB entry", note: "Measurement book updated", personnelIds: [person.id] },
    { activityType: "visit", visitorName: "Department engineer", visitorDesignation: "AE", note: "Reviewed levels", personnelIds: [person.id] },
    { activityType: "other", note: "Site housekeeping", personnelIds: [person.id] },
  ];
  const before = sectionSnapshot(await readSectionAggregate(db, f.id));
  const snapshot = await saveDprSection(db, { assertDprProjectLinksTx: async () => {} }, {
    section: "siteActivities",
    context: { site: "FIXTURE SITE", date: "2026-08-29", workType: "road", boqProjectId: null },
    dprId: f.id,
    data: { siteActivities: rows },
    headerToken: before.headerToken,
    sectionToken: before.sectionTokens.siteActivities,
  }, author.id, async () => {});
  const saved = snapshot.dpr.siteActivities;
  expect(saved).toHaveLength(5);
  const restored = await readDprSiteActivities(db, f.id);
  expect(restored.map((row: any) => row.activityType)).toEqual(["levels", "test", "office", "visit", "other"]);
  expect(restored[1]).toMatchObject({
    testName: "CBR", resultPass: true, personnelIds: [person.id],
    attachment: { fileName: "cbr.pdf", mimeType: "application/pdf" },
  });
  const state = dprSectionStates({ progress: [], equipment: [], labour: [], materials: [], sitePurchases: [], siteActivities: [] });
  expect(state.siteActivities.state).toBe("empty");

  await db.delete(schema.dprs).where(eq(schema.dprs.id, f.id));
  expect(await db.select().from(schema.dprSiteActivities).where(eq(schema.dprSiteActivities.dprId, f.id))).toEqual([]);
  expect(await db.select().from(schema.dprSiteActivityStaff).where(eq(schema.dprSiteActivityStaff.siteActivityId, restored[1].id))).toEqual([]);
});

it("lets the Owner add, edit and remove site activities through correction with version history", async () => {
  const owner = { id: 73, isAdmin: true, isOwner: true, fullName: "Fixture Owner" };
  const f = await fixture();
  const [person] = await db.insert(schema.personnel).values({ name: "Fixture Inspector", role: "Engineer", isActive: 1 }).returning();
  const existing = await reconcileDprSiteActivities(db, f.id, [
    { activityType: "levels", levelsKind: "Own check", chainageFrom: 1.1, chainageTo: 1.2, personnelIds: [person.id] },
    { activityType: "other", note: "Remove this entry", personnelIds: [] },
  ]);
  f.form.siteActivities = [
    { ...existing[0], persistedId: existing[0].id, note: "Corrected survey note", personnelIds: [person.id] },
    { activityType: "test", testName: "CBR", testPlace: "Outside lab", resultValue: "95.9", requiredValue: "97", layer: "GSB", personnelIds: [person.id] },
  ];
  const review = await service.preview(f.id, f.form, owner);
  expect(review.blocked).toEqual([]);
  expect(review.ownerDirectAllowed).toBe(true);
  expect(review.changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ section: "siteActivities", field: "note", newValue: "Corrected survey note" }),
    expect.objectContaining({ section: "siteActivities", field: "activity", oldValue: null }),
    expect.objectContaining({ section: "siteActivities", field: "activity", newValue: null }),
  ]));
  const result: any = await service.submit(f.id, {
    form: f.form, baseHash: review.baseHash, reason: "Corrected using the signed activity sheet", confirmImpact: true,
  }, owner);
  expect(result.siteActivities).toHaveLength(2);
  expect(result.siteActivities[0]).toMatchObject({ note: "Corrected survey note", personnelIds: [person.id] });
  expect(result.siteActivities[1]).toMatchObject({ activityType: "test", resultPass: false, testName: "CBR" });
  const history: any[] = await service.list(f.id);
  expect(history[0]).toMatchObject({ status: "owner_corrected", requestReason: "Corrected using the signed activity sheet" });
  expect(history[0].changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ section: "siteActivities", field: "activity" }),
    expect.objectContaining({ section: "siteActivities", field: "note" }),
  ]));
});
