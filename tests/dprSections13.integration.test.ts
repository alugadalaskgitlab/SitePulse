import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { getTableConfig, PgDialect, PgTable } from "drizzle-orm/pg-core";
import { is, SQL, eq } from "drizzle-orm";
import * as schema from "../shared/schema";
import { saveDprSection, readSectionAggregate, sectionSnapshot, findSectionDrafts, DprSectionConflict, assertSectionTokens } from "../server/dprSections";
import { DPR_SECTIONS, normalizeDprSectionContext, pickDprSectionPayload } from "../shared/dprSections";
import { planDprCorrection } from "../server/dprCorrectionPlan";
import express from "express";
import request from "supertest";
import { createServer } from "node:http";

const state = vi.hoisted(() => ({ db: null as any, admin: true, owner: false, permissions: {} as any }));
vi.mock("../server/db", () => ({ get db() { return state.db; }, pool: {} }));
vi.mock("../server/push", () => ({ sendPushToAll: vi.fn(), sendPushToSection: vi.fn().mockResolvedValue(undefined), sendPushToAudience: vi.fn(), sendTestPush: vi.fn() }));
vi.mock("../server/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/auth")>();
  const inject = (req: any, _res: any, next: any) => {
    req.authUser = { id: 7, fullName: "SYNTHETIC ENGINEER", isAdmin: state.admin, isOwner: state.owner };
    req.authPermissions = state.permissions;
    next();
  };
  return { ...actual, requireAuth: inject, optionalAuth: inject };
});
let pg: PGlite;
let storage: any;
let app: express.Express;
let activeEngineerId: number;
const context = normalizeDprSectionContext({ site: " SYNTHETIC  DPR13 SITE ", date: "2026-09-18", workType: "road", boqProjectId: null });
const validate = vi.fn(async () => {});
const save = (section: string, data: any, snapshot?: any, ctx = context) => saveDprSection(state.db, storage, {
  section, context: ctx, data: { engineer: "SYNTHETIC ENGINEER", engineerPersonnelId: activeEngineerId, ...data }, dprId: snapshot?.dpr.id,
  sectionToken: snapshot?.sectionTokens[section], headerToken: snapshot?.headerToken,
}, 7, validate);
const fresh = async (id: number) => sectionSnapshot(await readSectionAggregate(state.db, id));

beforeAll(async () => {
  pg = new PGlite();
  const dialect = new PgDialect();
  // Isolated in-memory SQL fixture built from actual Drizzle column metadata.
  // Only test DDL: no application database or migration is touched.
  const tables = Object.values(schema).filter(value => is(value, PgTable)) as PgTable[];
  for (const table of tables) {
    const config = getTableConfig(table);
    const columns = config.columns.map(column => {
      let definition = `"${column.name}" ${column.getSQLType()}`;
      if (column.primary) definition += " PRIMARY KEY";
      else if (column.isUnique) definition += " UNIQUE";
      if (column.notNull) definition += " NOT NULL";
      if (column.default !== undefined) {
        const value = column.default;
        definition += " DEFAULT " + (is(value, SQL) ? dialect.sqlToQuery(value).sql
          : Array.isArray(value) && column.getSQLType().endsWith("[]") ? `'{}'`
          : typeof value === "string" ? `'${value.replace(/'/g, "''")}'`
            : typeof value === "object" ? `'${JSON.stringify(value)}'` : String(value));
      }
      return definition;
    });
    await pg.exec(`CREATE TABLE "${config.name}" (${columns.join(",")})`);
  }
  for (const table of [schema.dprDraftStoppages, schema.equipmentActivitySegments, schema.equipmentActivityAllocations, schema.equipmentActivitySegmentBoqItems, schema.activityPersonnel, schema.labourLogWorkers]) {
    const config = getTableConfig(table);
    for (const fk of config.foreignKeys) {
      const reference = fk.reference();
      await pg.exec(`ALTER TABLE "${config.name}" ADD FOREIGN KEY (${reference.columns.map(c => `"${c.name}"`).join(",")})
        REFERENCES "${getTableConfig(reference.foreignTable).name}" (${reference.foreignColumns.map(c => `"${c.name}"`).join(",")}) ON DELETE ${fk.onDelete ?? "NO ACTION"}`);
    }
  }
  await pg.exec(`
    ALTER TABLE users ADD CONSTRAINT users_personnel_id_fk FOREIGN KEY (personnel_id) REFERENCES personnel(id);
    ALTER TABLE dprs ADD CONSTRAINT dprs_engineer_personnel_id_fk FOREIGN KEY (engineer_personnel_id) REFERENCES personnel(id);
    CREATE UNIQUE INDEX users_personnel_id_uq ON users(personnel_id) WHERE personnel_id IS NOT NULL;
    CREATE INDEX dprs_engineer_personnel_id_idx ON dprs(engineer_personnel_id);
  `);
  state.db = drizzle(pg, { schema });
  const [engineer] = await state.db.insert(schema.personnel).values({
    name: "SYNTHETIC ENGINEER", role: "Engineer", isActive: 1,
  }).returning();
  activeEngineerId = engineer.id;
  await state.db.insert(schema.appSettings).values({ key: "company_short_name", value: "HLC" });
  await state.db.insert(schema.parties).values({ name: "HIGH LANE CONSTRUCTIONS", notes: "PLANT STOCK", isActive: 1 });
  ({ storage } = await import("../server/storage"));
  const { registerRoutes } = await import("../server/routes");
  app = express();
  app.use(express.json());
  await registerRoutes(createServer(app), app);
}, 120_000);
afterAll(async () => { await pg?.close(); });

describe("DPR-13 normalized SQL section transactions", () => {
  it("keeps legacy personnel roles and defines nullable staff links on users and DPRs", () => {
    expect(schema.PERSONNEL_ROLES).toEqual(expect.arrayContaining([
      "Assistant", "Technician", "Surveyor", "Lab technician", "Storekeeper",
      "Driver", "Operator", "Mason", "Carpenter", "Helper", "Office admin",
      "Plant in-charge", "Accountant",
    ]));
    const dprConfig = getTableConfig(schema.dprs);
    const userConfig = getTableConfig(schema.users);
    expect(dprConfig.columns.find(column => column.name === "engineer_personnel_id")?.notNull).toBe(false);
    expect(userConfig.columns.find(column => column.name === "personnel_id")?.notNull).toBe(false);
    expect(userConfig.indexes.some(index => index.config.name === "users_personnel_id_uq" && index.config.unique)).toBe(true);
    expect(DPR_SECTIONS).toEqual(["activity", "siteActivities", "equipment", "labour", "materials"]);
  });

  it("requires an active staff link for a new section-first DPR and saves the selected staff identity and name", async () => {
    const ctx = { ...context, date: "2026-09-17" };
    await expect(save("equipment", { equipment: [], engineerPersonnelId: null }, undefined, ctx))
      .rejects.toThrow("Choose an active staff member as Engineer.");
    const first = await save("equipment", { equipment: [{ machine: "SYNTHETIC ROLLER" }] }, undefined, ctx);
    expect(first.dpr).toMatchObject({
      engineer: "SYNTHETIC ENGINEER",
      engineerPersonnelId: activeEngineerId,
    });
    const [replacement] = await state.db.insert(schema.personnel).values({
      name: "SYNTHETIC SURVEYOR", role: "Surveyor", isActive: 1,
    }).returning();
    const updated = await save("labour", {
      labour: [],
      engineer: "SYNTHETIC SURVEYOR - SURVEYOR",
      engineerPersonnelId: replacement.id,
    }, first, ctx);
    expect(updated.dpr).toMatchObject({
      engineer: "SYNTHETIC SURVEYOR - SURVEYOR",
      engineerPersonnelId: replacement.id,
    });
    await state.db.update(schema.personnel).set({ isActive: 0 }).where(eq(schema.personnel.id, replacement.id));
    const retainedInactiveLink = await save("labour", {
      labour: [],
      engineer: "SYNTHETIC SURVEYOR - SURVEYOR",
      engineerPersonnelId: replacement.id,
    }, updated, ctx);
    expect(retainedInactiveLink.dpr.engineerPersonnelId).toBe(replacement.id);
  });

  it("does not backfill an existing DPR whose engineer is still legacy text", async () => {
    const ctx = { ...context, date: "2026-09-16" };
    const [legacy] = await state.db.insert(schema.dprs).values({
      ...ctx, engineer: "LEGACY ENGINEER TEXT", engineerPersonnelId: null, dprStatus: "draft",
    }).returning();
    const snapshot = await fresh(legacy.id);
    const saved = await save("labour", {
      engineer: "LEGACY ENGINEER TEXT",
      engineerPersonnelId: undefined,
      labour: [{ category: "Unskilled", count: 1 }],
    }, snapshot, ctx);
    expect(saved.dpr).toMatchObject({
      engineer: "LEGACY ENGINEER TEXT",
      engineerPersonnelId: null,
    });
  });

  it("saves an Owner-only user-to-staff link and rejects a second user for the same staff record", async () => {
    const [staff] = await state.db.insert(schema.personnel).values({
      name: "SYNTHETIC USER STAFF", role: "Office admin", isActive: 1,
    }).returning();
    const [firstUser, secondUser] = await state.db.insert(schema.users).values([
      { email: "sr01-first@example.invalid", passwordHash: "fixture", fullName: "SR01 FIRST USER" },
      { email: "sr01-second@example.invalid", passwordHash: "fixture", fullName: "SR01 SECOND USER" },
    ]).returning();
    try {
      await request(app).patch(`/api/auth/users/${firstUser.id}`).send({ personnelId: staff.id }).expect(403);
      state.owner = true;
      const linked = await request(app).patch(`/api/auth/users/${firstUser.id}`)
        .send({ personnelId: staff.id }).expect(200);
      expect(linked.body).toMatchObject({ id: firstUser.id, personnelId: staff.id });
      await request(app).patch(`/api/auth/users/${secondUser.id}`)
        .send({ personnelId: staff.id }).expect(409, { error: "personnel_already_linked" });
      const saved = await state.db.select({ personnelId: schema.users.personnelId })
        .from(schema.users).where(eq(schema.users.id, firstUser.id));
      expect(saved).toEqual([{ personnelId: staff.id }]);
    } finally {
      state.owner = false;
    }
  });

  it("allows only an Owner to add a staff identity link to a submitted DPR correction", () => {
    const saved: any = {
      id: 901, dprStatus: "submitted", isSuperseded: false, isDeleted: false, isCancelled: false,
      workType: "road", date: "2026-09-18", site: "SYNTHETIC DPR13 SITE", engineer: "Legacy typed name",
      engineerPersonnelId: null, remarks: "", boqProjectId: null, progress: [], equipment: [],
      labour: [], materials: [], sitePurchases: [], siteActivities: [], structureItems: [],
      correctionCutFillLinks: [], correctionCutFillSourceLinks: [],
    };
    const form = {
      workType: "road",
      header: { date: saved.date, site: saved.site, engineer: "SYNTHETIC ENGINEER - Engineer",
        engineerPersonnelId: activeEngineerId, remarks: "", boqProjectId: null },
      progress: [], equipment: [], labour: [], materials: [], sitePurchases: [], siteActivities: [], structureItems: [],
    };
    const ownerPlan = planDprCorrection(saved, form, { isOwner: true });
    expect(ownerPlan.blocked).toEqual([]);
    expect(ownerPlan.changes).toContainEqual(expect.objectContaining({
      section: "header", field: "engineerPersonnelId", oldValue: null, newValue: activeEngineerId, requiresApproval: true,
    }));
    const nonOwnerPlan = planDprCorrection(saved, form, { isOwner: false });
    expect(nonOwnerPlan.blocked).toContainEqual(expect.objectContaining({
      section: "header", field: "engineerPersonnelId",
    }));
  });

  it("checks active staff and matching display text in the submitted-DPR correction preview", async () => {
    const [dpr] = await state.db.insert(schema.dprs).values({
      date: "2026-09-18", site: context.site, engineer: "Legacy typed name", workType: "road", dprStatus: "submitted",
    }).returning();
    try {
      state.owner = true;
      const validForm = {
        workType: "road",
        header: { date: "2026-09-18", site: context.site,
          engineer: "SYNTHETIC ENGINEER - Engineer", engineerPersonnelId: activeEngineerId,
          remarks: null, boqProjectId: null },
        progress: [], equipment: [], labour: [], materials: [], sitePurchases: [], siteActivities: [], structureItems: [],
      };
      const valid = await request(app).post(`/api/dprs/${dpr.id}/correction-review`).send({ form: validForm }).expect(200);
      expect(valid.body.blocked).toEqual([]);
      expect(valid.body.ownerDirectAllowed).toBe(true);
      const mismatch = await request(app).post(`/api/dprs/${dpr.id}/correction-review`)
        .send({ form: { ...validForm, header: { ...validForm.header, engineer: "Unmatched display name" } } }).expect(200);
      expect(mismatch.body.blocked).toContainEqual(expect.objectContaining({ field: "engineer" }));
    } finally {
      state.owner = false;
    }
  });

  it("persists optional names on a labour section row, preserves omission and cascades row deletion", async () => {
    const ctx = { ...context, date: "2026-10-13" };
    const first = await save("labour", { labour: [{ category: "Unskilled", count: 1, workerNames: [" Alice ", "Alice"] }] }, undefined, ctx);
    expect(first.dpr.labour[0].workerNames).toEqual(["Alice", "Alice"]);
    const persistedId = first.dpr.labour[0].id;
    const retained = await save("labour", { labour: [{ category: "Unskilled", count: 2, persistedId }] }, first, ctx);
    expect(retained.dpr.labour[0]).toMatchObject({ id: persistedId, count: 2, workerNames: ["Alice", "Alice"] });
    const replaced = await save("labour", { labour: [{ category: "Unskilled", count: 2, persistedId, workerNames: ["Bea"] }] }, retained, ctx);
    expect(replaced.dpr.labour[0].workerNames).toEqual(["Bea"]);
    const cleared = await save("labour", { labour: [{ category: "Unskilled", count: 2, persistedId, workerNames: [] }] }, replaced, ctx);
    expect(cleared.dpr.labour[0].workerNames).toEqual([]);
    const named = await save("labour", { labour: [{ category: "Unskilled", count: 2, persistedId, workerNames: ["Child"] }] }, cleared, ctx);
    const removed = await save("labour", { labour: [] }, named, ctx);
    expect(removed.dpr.labour).toEqual([]);
    expect(await state.db.select().from(schema.labourLogWorkers).where(eq(schema.labourLogWorkers.labourLogId, persistedId))).toEqual([]);
  });

  it("saves new labour blocks without rewriting earlier DPR labour rows", async () => {
    const ctx = { ...context, date: "2026-10-14" };
    const [header] = await state.db.insert(schema.dprs).values({
      ...ctx, engineer: "SYNTHETIC ENGINEER", engineerPersonnelId: activeEngineerId, dprStatus: "draft",
    }).returning();
    const [legacy] = await state.db.insert(schema.labourLogs).values({
      dprId: header.id, category: "Unskilled", gender: "Male", count: 2, task: "OLD WORK", contractor: "OLD GANG",
    }).returning();
    await state.db.insert(schema.labourLogWorkers).values({ labourLogId: legacy.id, name: "LEGACY WORKER" });
    const before = await fresh(header.id);
    const saved = await save("labour", { labourBlocks: [{
      kind: "contractor", contractorName: "RAM AIAH", workDone: "BT LAYING",
      workers: [{ name: "RAVI", gender: "M", dayType: "half_day" }],
    }] }, before, ctx);
    expect(saved.dpr.labour).toEqual([expect.objectContaining({
      id: legacy.id, count: 2, task: "OLD WORK", contractor: "OLD GANG", workerNames: ["LEGACY WORKER"],
    })]);
    expect(saved.dpr.labourBlocks).toEqual([expect.objectContaining({
      kind: "contractor", contractorName: "RAM AIAH", workDone: "BT LAYING",
      createdByUserId: 7, createdByName: "User #7",
      workers: [expect.objectContaining({ name: "RAVI", gender: "M", dayType: "half_day", manDays: "0.50" })],
    })]);
    expect((await state.db.select().from(schema.labourLogs).where(eq(schema.labourLogs.dprId, header.id))).map(row => row.id))
      .toEqual([legacy.id]);
  });

  it("resolves without creating, equipment first creates one shell, sibling writes retain rows and tokens", async () => {
    expect(await findSectionDrafts(state.db, context)).toHaveLength(0);
    const first = await save("equipment", { equipment: [{ machine: "SYNTHETIC ROLLER", openingReading: 10 }] });
    expect(first.sections.equipment.state).toBe("incomplete");
    expect(first.sections.activity.state).toBe("empty");
    const equipmentId = first.dpr.equipment[0].id;
    expect(await findSectionDrafts(state.db, { ...context, site: "synthetic dpr13 site" })).toHaveLength(1);
    const labour = await save("labour", { labour: [{ category: "Unskilled", count: 4, gender: "Male" }] }, first);
    expect(labour.dpr.id).toBe(first.dpr.id);
    expect(labour.dpr.equipment[0].id).toBe(equipmentId);
    expect(labour.sectionTokens.equipment).toBe(first.sectionTokens.equipment);
    expect(labour.headerToken).toBe(first.headerToken);
    const activity = await save("activity", { progress: [{ activity: "NO WORK", noSiteWork: true, noSiteWorkDescription: "RAIN", entryKey: "synthetic-key" }] }, first);
    expect(activity.dpr.labour[0].id).toBe(labour.dpr.labour[0].id);
    expect(activity.dpr.equipment[0].id).toBe(equipmentId);
    expect(activity.dpr.lastEditedAt).toBeTruthy();
    const revised = await save("activity", { progress: activity.dpr.progress.map((r: any) => ({ ...r, noSiteWorkDescription: "MORE RAIN" })) }, activity);
    expect(revised.dpr.progress[0].id).toBe(activity.dpr.progress[0].id);
    expect(revised.dpr.progress[0].entryKey).toBe("synthetic-key");
    expect((await state.db.select().from(schema.equipmentUsage))).toHaveLength(0);
    expect((await state.db.select().from(schema.equipmentMaintenanceLogs))).toHaveLength(0);
    expect((await state.db.select().from(schema.stockLedger))).toHaveLength(0);
  });

  it("rejects stale same-section edits, but independent sibling writes remain valid", async () => {
    const [header] = await findSectionDrafts(state.db, context);
    const initial = await fresh(header.id);
    const next = await save("labour", { labour: [{ category: "Unskilled", count: 6, gender: "Male", persistedId: initial.dpr.labour[0].id }] }, initial);
    await expect(save("labour", { labour: [] }, initial)).rejects.toBeInstanceOf(DprSectionConflict);
    const equipment = await save("equipment", { equipment: initial.dpr.equipment.map((r: any) => ({ ...r, closingReading: 12 })) }, initial);
    expect(equipment.dpr.labour[0].count).toBe(6);
    expect(equipment.dpr.labour[0].id).toBe(next.dpr.labour[0].id);
  });

  it("serializes simultaneous first saves and rejects ambiguous same-section retry", async () => {
    const ctx = { ...context, date: "2026-09-19" };
    const settled = await Promise.allSettled([
      save("labour", { labour: [{ category: "Unskilled", count: 2, gender: "Male" }] }, undefined, ctx),
      save("labour", { labour: [{ category: "Unskilled", count: 9, gender: "Male" }] }, undefined, ctx),
    ]);
    expect(settled.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(settled.filter(result => result.status === "rejected")).toHaveLength(1);
    expect(await findSectionDrafts(state.db, ctx)).toHaveLength(1);
  });

  it("does not cross work type/project and requires explicit choice among legacy duplicates", async () => {
    expect(await findSectionDrafts(state.db, { ...context, workType: "structure" })).toHaveLength(0);
    expect(await findSectionDrafts(state.db, { ...context, boqProjectId: 99 })).toHaveLength(0);
    const ctx = { ...context, date: "2026-09-20" };
    await state.db.insert(schema.dprs).values([1, 2].map(n => ({ ...ctx, engineer: `SYNTHETIC ${n}`, dprStatus: "draft" })));
    await expect(save("labour", { labour: [] }, undefined, ctx)).rejects.toThrow(/Multiple drafts/);
  });

  it("rolls back a newly created shell when draft validation fails", async () => {
    const ctx = { ...context, date: "2026-09-21" };
    validate.mockRejectedValueOnce(new Error("SYNTHETIC validation failure"));
    await expect(save("labour", { labour: [] }, undefined, ctx)).rejects.toThrow("SYNTHETIC validation failure");
    expect(await findSectionDrafts(state.db, ctx)).toHaveLength(0);
  });

  it("checks tokens inside the real submit transaction; stale submit cannot replace siblings", async () => {
    const ctx = { ...context, date: "2026-09-22" };
    const initial = await save("labour", { labour: [{ category: "Unskilled", count: 1, gender: "Male" }] }, undefined, ctx);
    const changed = await save("materials", { materials: [] }, initial, ctx);
    const latest = await save("labour", { labour: [{ category: "Unskilled", count: 3, gender: "Male", persistedId: initial.dpr.labour[0].id }] }, changed, ctx);
    await expect(storage.submitDraftDpr(initial.dpr.id, initial.dpr, undefined, { userId: 7 }, null, false,
      { ...initial, stored: true, validate: async (input: any) => input })).rejects.toBeInstanceOf(DprSectionConflict);
    expect((await fresh(initial.dpr.id)).dpr.labour[0].count).toBe(3);
    const outputs = await Promise.all([
      storage.submitDraftDpr(latest.dpr.id, latest.dpr, undefined, { userId: 7 }, null, false, { ...latest, stored: true, validate: async (input: any) => input }),
      storage.submitDraftDpr(latest.dpr.id, latest.dpr, undefined, { userId: 7 }, null, false, { ...latest, stored: true, validate: async (input: any) => input }),
    ]);
    expect(outputs.filter(Boolean)).toHaveLength(1);
    const final = await fresh(latest.dpr.id);
    expect(final.dpr.dprStatus).toBe("submitted");
    expect(final.dpr.labour[0].id).toBe(latest.dpr.labour[0].id);
    await expect(save("labour", { labour: [] }, latest, ctx)).rejects.toBeInstanceOf(DprSectionConflict);
  });

  it("requires full token handshake for whole-body writes and excludes sibling fields in picker", async () => {
    const [header] = await findSectionDrafts(state.db, context);
    const snapshot = await fresh(header.id);
    expect(() => assertSectionTokens(snapshot, {})).toThrow(DprSectionConflict);
    expect(pickDprSectionPayload("labour", { equipment: [1], labour: [2], labourBlocks: [3], engineer: "x" }))
      .toEqual({ labourBlocks: [3] });
    await state.db.update(schema.dprs).set({ engineer: "CHANGED HEADER" }).where(eq(schema.dprs.id, header.id));
    await expect(save("materials", { materials: [] }, snapshot)).rejects.toBeInstanceOf(DprSectionConflict);
  });

  it("preserves explicit normalized segment/link identities through equipment edits and sibling saves", async () => {
    const [site] = await state.db.insert(schema.sites).values({ name: "SYNTHETIC DPR13 PROJECT SITE" }).returning();
    const [project] = await state.db.insert(schema.boqProjects).values({ name: "SYNTHETIC PROJECT", siteId: site.id }).returning();
    const [item] = await state.db.insert(schema.boqItems).values({ boqProjectId: project.id, description: "SYNTHETIC WORK", unit: "CUM" }).returning();
    const ctx = { ...context, site: "synthetic dpr13 project site", boqProjectId: project.id };
    const first = await save("equipment", { equipment: [{
      machine: "SYNTHETIC EQUIPMENT", startTime: "08:00", endTime: "10:00",
      activitySegments: [{ startTime: "08:00", endTime: "10:00", boqItems: [{ boqItemId: item.id }] }],
    }] }, undefined, ctx);
    const next = await save("equipment", { equipment: first.dpr.equipment.map((row: any) => ({ ...row, operator: "SYNTHETIC OPERATOR" })) }, first, ctx);
    expect(next.dpr.equipment[0].id).toBe(first.dpr.equipment[0].id);
    expect(next.dpr.equipment[0].activitySegments[0].id).toBe(first.dpr.equipment[0].activitySegments[0].id);
    expect(next.dpr.equipment[0].activitySegments[0].boqItems[0].id).toBe(first.dpr.equipment[0].activitySegments[0].boqItems[0].id);
    const sibling = await save("labour", { labour: [] }, next, ctx);
    expect(sibling.sectionTokens.equipment).toBe(next.sectionTokens.equipment);
    await expect(save("equipment", { equipment: [] }, undefined, { ...ctx, site: context.site })).rejects.toThrow(/does not belong/);
  });

  it("enforces permissions, ownership fields, persisted readiness and legacy token handshake through HTTP", async () => {
    const ctx = { ...context, date: "2026-09-23" };
    state.admin = false;
    state.permissions = {};
    expect((await request(app).post("/api/dpr-sections/resolve").send({ context: ctx })).status).toBe(403);
    expect((await request(app).put("/api/dpr-sections/labour").send({ context: ctx, data: {} })).status).toBe(403);
    state.admin = true;
    expect((await request(app).post("/api/dpr-sections/resolve").send({ context: ctx })).body.kind).toBe("new");
    expect((await request(app).put("/api/dpr-sections/labour").send({
      context: ctx, data: { engineer: "SYNTHETIC", equipment: [] },
    })).status).toBe(400);
    const saved = await request(app).put("/api/dpr-sections/equipment").send({
      context: ctx, data: { engineer: "SYNTHETIC", engineerPersonnelId: activeEngineerId, equipment: [{ machine: "SYNTHETIC ROLLER", openingReading: 10 }] },
    });
    expect(saved.status).toBe(200);
    const snapshot = saved.body;
    const fetched = await request(app).get(`/api/dpr-sections/${snapshot.dpr.id}`);
    expect(fetched.body.sectionTokens).toEqual(snapshot.sectionTokens);
    const submit = await request(app).post(`/api/dpr-sections/${snapshot.dpr.id}/submit`).send({
      headerToken: snapshot.headerToken, sectionTokens: snapshot.sectionTokens,
    });
    expect(submit.status).toBe(422);
    expect(submit.body.code).toBe("DPR_NOT_READY");
    const legacy = await request(app).patch(`/api/dprs/${snapshot.dpr.id}/draft`).send(snapshot.dpr);
    expect(legacy.status).toBe(409);
    const legacyRead = await request(app).get(`/api/dprs/${snapshot.dpr.id}`);
    expect(legacyRead.body.headerToken).toBe(snapshot.headerToken);
    const resolved = await request(app).post("/api/dpr-sections/resolve").send({ context: ctx });
    expect(resolved.body.snapshot.dpr.id).toBe(snapshot.dpr.id);
    state.admin = false;
    state.permissions = { site_dprs: { view: true, create: true } };
    const permitted = vi.spyOn(storage, "getUserPermittedSiteIds").mockResolvedValue([]);
    expect((await request(app).get(`/api/dpr-sections/${snapshot.dpr.id}`)).status).toBe(403);
    expect((await request(app).post("/api/dpr-sections/resolve").send({ context: ctx })).status).toBe(403);
    expect((await request(app).post(`/api/dpr-sections/${snapshot.dpr.id}/submit`).send(snapshot)).status).toBe(403);
    expect((await request(app).put("/api/dpr-sections/equipment").send({
      dprId: snapshot.dpr.id, context: ctx, data: { equipment: [] }, sectionToken: snapshot.sectionTokens.equipment, headerToken: snapshot.headerToken,
    })).status).toBe(403);
    permitted.mockRestore();
    state.admin = true;
  });

  it("returns the overlapping DPR identity and segment when section submit is blocked", async () => {
    const [site] = await state.db.insert(schema.sites).values({ name: "SYNTHETIC OVERLAP SUBMIT SITE" }).returning();
    const [project] = await state.db.insert(schema.boqProjects).values({ name: "SYNTHETIC OVERLAP SUBMIT PROJECT", siteId: site.id }).returning();
    const [item] = await state.db.insert(schema.boqItems).values({ boqProjectId: project.id, description: "SYNTHETIC WMM", unit: "CUM" }).returning();
    const [prior] = await state.db.insert(schema.dprs).values({
      site: site.name, date: "2026-09-26", engineer: "SYNTHETIC ENGINEER", workType: "road",
      boqProjectId: project.id, dprStatus: "submitted", isDeleted: false, isCancelled: false, isSuperseded: false,
    }).returning();
    await state.db.insert(schema.progressEntries).values({
      dprId: prior.id, activity: item.description, boqItemId: item.id, side: "Full Width",
      chainageFrom: "0+380", chainageTo: "0+700", chainageFromKm: 0.38, chainageToKm: 0.7,
      length: 320, width: 3.75, thickness: 0.15, quantity: 180, uom: "CUM", quantitySource: "calculated",
    });
    const ctx = normalizeDprSectionContext({ ...context, site: site.name, date: "2026-09-27", boqProjectId: project.id });
    const draft = await save("activity", { progress: [{
      activity: item.description, boqItemId: item.id, side: "Full Width",
      chainageFrom: "0+280", chainageTo: "0+400", chainageFromKm: 0.28, chainageToKm: 0.4,
      length: 120, width: 3.75, thickness: 0.15, quantity: 67.5, uom: "CUM", quantitySource: "calculated",
    }] }, undefined, ctx);
    const beforeCounts = {
      dprs: (await state.db.select().from(schema.dprs)).length,
      progress: (await state.db.select().from(schema.progressEntries)).length,
      equipment: (await state.db.select().from(schema.equipmentUsage)).length,
      labour: (await state.db.select().from(schema.labourLogs)).length,
      materials: (await state.db.select().from(schema.materialLogs)).length,
      ledger: (await state.db.select().from(schema.stockLedger)).length,
    };
    const listed = await request(app).get("/api/dprs/with-details");
    expect(listed.status).toBe(200);
    const listDraft = listed.body.find((row: any) => Number(row.id) === Number(draft.dpr.id));
    expect(listDraft.draftReadiness.state).toBe("blocked");
    expect(listDraft.draftReadiness.mandatory).toEqual(expect.arrayContaining([
      expect.objectContaining({ overlaps: [expect.objectContaining({ withDprId: prior.id })] }),
    ]));
    expect(listDraft.draftReadiness.mandatory[0].overlaps[0].withDprId).toBe(prior.id);
    const sectionRead = await request(app).get(`/api/dpr-sections/${draft.dpr.id}`);
    expect(sectionRead.status).toBe(200);
    expect(sectionRead.body.chainageOverlapIssues).toEqual(expect.arrayContaining([
      expect.objectContaining({ overlaps: [expect.objectContaining({ withDprId: prior.id })] }),
    ]));
    expect(sectionRead.body.draftReadiness.state).toBe("blocked");
    const progressReport = await request(app).get(`/api/reports/progress?projectId=${project.id}`);
    expect(progressReport.status).toBe(200);
    expect(progressReport.body.draftOverlaps).toContainEqual({ boqItemId: item.id, dprId: draft.dpr.id });
    const response = await request(app).post(`/api/dpr-sections/${draft.dpr.id}/submit`).send({
      headerToken: draft.headerToken, sectionTokens: draft.sectionTokens,
    });
    expect(response.status).toBe(422);
    expect(response.body.code).toBe("DPR_NOT_READY");
    expect(response.body.mandatory).toEqual(expect.arrayContaining([
      expect.objectContaining({
        label: item.description, rowKey: 0,
        overlaps: [expect.objectContaining({
          withDprId: prior.id, withDprDate: "2026-09-26", segmentFromKm: 0.38, segmentToKm: 0.4,
        })],
      }),
    ]));
    const corrected = await save("activity", { progress: [{
      ...draft.dpr.progress[0], chainageFrom: "1+500", chainageTo: "1+620",
      chainageFromKm: 1.5, chainageToKm: 1.62, length: 120, quantity: 67.5,
    }] }, draft, ctx);
    const correctedSnapshot = await request(app).get(`/api/dpr-sections/${draft.dpr.id}`);
    expect(correctedSnapshot.body.chainageOverlapIssues).toEqual([]);
    const correctedList = await request(app).get("/api/dprs/with-details");
    expect(correctedList.body.find((row: any) => Number(row.id) === Number(draft.dpr.id)).draftReadiness.state).toBe("ready");
    const afterCounts = {
      dprs: (await state.db.select().from(schema.dprs)).length,
      progress: (await state.db.select().from(schema.progressEntries)).length,
      equipment: (await state.db.select().from(schema.equipmentUsage)).length,
      labour: (await state.db.select().from(schema.labourLogs)).length,
      materials: (await state.db.select().from(schema.materialLogs)).length,
      ledger: (await state.db.select().from(schema.stockLedger)).length,
    };
    expect(afterCounts).toEqual(beforeCounts);
    const reportAfterCorrection = await request(app).get(`/api/reports/progress?projectId=${project.id}`);
    expect(reportAfterCorrection.body.draftOverlaps).not.toContainEqual({ boqItemId: item.id, dprId: draft.dpr.id });
  });

  it("defers real diesel ledger/canonical usage until exactly one explicit HTTP submit", async () => {
    await state.db.insert(schema.plantMaterials).values({ name: "DIESEL", defaultUom: "L" });
    const [master] = await state.db.insert(schema.equipmentMaster).values({ name: "SYNTHETIC DIESEL ROLLER", meterType: "hour_meter" }).returning();
    const ctx = { ...context, date: "2026-09-24" };
    const first = await request(app).put("/api/dpr-sections/equipment").send({
      context: ctx, data: { engineer: "SYNTHETIC", engineerPersonnelId: activeEngineerId, equipment: [{
        machine: master.name, equipmentId: master.id, openingReading: 100, closingReading: 102,
        diesel: 12, dieselSource: "direct_purchase", fuelStation: "SYNTHETIC STATION",
      }] },
    });
    expect(first.status).toBe(200);
    const snapshot = first.body;
    expect(await state.db.select().from(schema.stockLedger)).toHaveLength(0);
    expect(await state.db.select().from(schema.equipmentUsage)).toHaveLength(0);
    const endpoint = `/api/dpr-sections/${snapshot.dpr.id}/submit`;
    const body = { sectionTokens: snapshot.sectionTokens, headerToken: snapshot.headerToken };
    const responses = await Promise.all([request(app).post(endpoint).send(body), request(app).post(endpoint).send(body)]);
    expect(responses.filter(response => response.status === 200)).toHaveLength(1);
    const logs = await state.db.select().from(schema.stockLedger);
    const usages = await state.db.select().from(schema.equipmentUsage);
    expect(logs).toHaveLength(1);
    expect(Number(logs[0].quantityIn)).toBe(12);
    expect(Number(logs[0].quantityOut)).toBe(12);
    expect(usages).toHaveLength(1);
    expect(usages[0].dprId).toBe(snapshot.dpr.id);
    expect((await fresh(snapshot.dpr.id)).dpr.equipment[0].id).toBe(snapshot.dpr.equipment[0].id);
  });

  it("recovers a saved null project only with same-site BOQ evidence and preserves sibling identities", async () => {
    const [site] = await state.db.insert(schema.sites).values({ name: "SYNTHETIC RECOVERY SITE" }).returning();
    const [project] = await state.db.insert(schema.boqProjects).values({ name: "SYNTHETIC RECOVERY PROJECT", siteId: site.id }).returning();
    const [item] = await state.db.insert(schema.boqItems).values({ boqProjectId: project.id, description: "SYNTHETIC WORK", unit: "CUM" }).returning();
    const ctx = { ...context, site: "synthetic recovery site", date: "2026-09-25" };
    const initial = await save("equipment", { equipment: [{ machine: "SYNTHETIC RECOVERY ROLLER", openingReading: 4 }] }, undefined, ctx);
    const target = { ...ctx, boqProjectId: project.id };
    await expect(save("labour", { labour: [{ category: "Unskilled", count: 1, gender: "Male" }] }, initial, target)).rejects.toThrow(/context cannot be changed/);
    const recovered = await save("activity", { progress: [{ activity: "SYNTHETIC WORK", boqItemId: item.id, entryKey: "recovered-activity" }] }, initial, target);
    expect(recovered.dpr.id).toBe(initial.dpr.id);
    expect(recovered.dpr.equipment[0].id).toBe(initial.dpr.equipment[0].id);
    expect(recovered.dpr.boqProjectId).toBe(project.id);
    expect(recovered.headerToken).not.toBe(initial.headerToken);
    expect(recovered.sectionTokens.equipment).toBe(initial.sectionTokens.equipment);
    await expect(save("equipment", { equipment: [] }, initial, ctx)).rejects.toBeInstanceOf(DprSectionConflict);
    const [other] = await state.db.insert(schema.boqProjects).values({ name: "SYNTHETIC OTHER PROJECT", siteId: site.id }).returning();
    await expect(save("activity", { progress: [] }, recovered, { ...ctx, boqProjectId: other.id })).rejects.toThrow(/context cannot be changed/);
    await expect(save("activity", { progress: [] }, recovered, { ...target, site: context.site })).rejects.toThrow(/does not belong/);
  });

  it("rejects null-project recovery with ambiguous same-name sites or a competing target draft", async () => {
    const [site] = await state.db.insert(schema.sites).values({ name: "SYNTHETIC AMBIGUOUS SITE" }).returning();
    const [project] = await state.db.insert(schema.boqProjects).values({ name: "SYNTHETIC AMBIGUOUS PROJECT", siteId: site.id }).returning();
    const [item] = await state.db.insert(schema.boqItems).values({ boqProjectId: project.id, description: "SYNTHETIC", unit: "CUM" }).returning();
    const ctx = { ...context, site: "synthetic ambiguous site", date: "2026-09-26" };
    const initial = await save("equipment", { equipment: [{ machine: "SYNTHETIC", openingReading: 1 }] }, undefined, ctx);
    const target = { ...ctx, boqProjectId: project.id };
    const competing = await save("labour", { labour: [{ category: "Unskilled", count: 1, gender: "Male" }] }, undefined, target);
    await expect(save("activity", { progress: [{ activity: "SYNTHETIC", boqItemId: item.id }] }, initial, target)).rejects.toThrow(/Another draft/);
    await state.db.update(schema.dprs).set({ isCancelled: true }).where(eq(schema.dprs.id, competing.dpr.id));
    await state.db.insert(schema.sites).values({ name: " synthetic  ambiguous site " });
    await expect(save("activity", { progress: [{ activity: "SYNTHETIC", boqItemId: item.id }] }, initial, target)).rejects.toThrow(/unambiguous matching site/);
    expect((await fresh(initial.dpr.id)).dpr.boqProjectId).toBeNull();
  });

  it("owns site purchases in Materials with validation, status, stable ids and independent tokens", async () => {
    const ctx = { ...context, date: "2026-09-27" };
    const first = await save("materials", { sitePurchases: [{ itemDescription: "SYNTHETIC TOOLS", quantity: 2, amount: 100, uom: "NOS" }] }, undefined, ctx);
    expect(first.sections.materials.state).toBe("ready");
    expect(first.dpr.materials).toHaveLength(0);
    const edited = await save("materials", { sitePurchases: first.dpr.sitePurchases.map((row: any) => ({ ...row, amount: 150 })) }, first, ctx);
    expect(edited.dpr.sitePurchases[0].id).toBe(first.dpr.sitePurchases[0].id);
    expect(edited.sectionTokens.materials).not.toBe(first.sectionTokens.materials);
    const sibling = await save("labour", { labour: [{ category: "Unskilled", count: 1, gender: "Male" }] }, first, ctx);
    expect(sibling.sectionTokens.materials).toBe(edited.sectionTokens.materials);
    expect(sibling.dpr.sitePurchases[0].amount).toBe(150);
    await expect(save("materials", { sitePurchases: [] }, first, ctx)).rejects.toBeInstanceOf(DprSectionConflict);
    await expect(save("materials", { sitePurchases: [{ itemDescription: "SYNTHETIC", quantity: "INVALID" }] }, sibling, ctx)).rejects.toThrow();
    expect(pickDprSectionPayload("materials", sibling.dpr).sitePurchases).toHaveLength(1);
  });

  it("returns create tokens and accepts a token-bearing legacy PATCH without allowing stale overwrite", async () => {
    const ctx = { ...context, date: "2026-09-28" };
    const created = await request(app).post("/api/dprs").send({ ...ctx, engineer: "SYNTHETIC", engineerPersonnelId: activeEngineerId, dprStatus: "draft",
      labour: [{ category: "Unskilled", count: 1, gender: "Male", workerNames: ["Asha", " Beena "] }] });
    expect(created.status).toBe(201);
    expect(created.body.headerToken).toBeTruthy();
    const initial = await fresh(created.body.id);
    expect(initial.dpr.labour[0].workerNames).toEqual(["Asha", "Beena"]);
    const payload = { ...ctx, engineer: "SYNTHETIC", dprStatus: "draft", labour: [{
      category: "Unskilled", count: 2, gender: "Male", persistedId: initial.dpr.labour[0].id,
    }],
      headerToken: created.body.headerToken, sectionTokens: created.body.sectionTokens };
    const saved = await request(app).patch(`/api/dprs/${created.body.id}/draft`).send(payload);
    expect(saved.status).toBe(200);
    expect(saved.body.labour[0].count).toBe(2);
    expect(saved.body.labour[0].workerNames).toEqual(["Asha", "Beena"]);
    expect(saved.body.sectionTokens.labour).not.toBe(created.body.sectionTokens.labour);
    expect((await request(app).patch(`/api/dprs/${created.body.id}/draft`).send(payload)).status).toBe(409);
    const explicit = await request(app).patch(`/api/dprs/${created.body.id}/draft`).send({
      ...payload, sectionTokens: saved.body.sectionTokens, headerToken: saved.body.headerToken,
      labour: [{ category: "Unskilled", count: 2, gender: "Male", persistedId: saved.body.labour[0].id, workerNames: [] }],
    });
    expect(explicit.status).toBe(200);
    expect(explicit.body.labour[0].workerNames).toEqual([]);
  });

  it("stages, reopens, edits and submits stoppages with evidence atomically and exactly once", async () => {
    const ctx = { ...context, date: "2026-09-29" };
    const attachment = { fileName: "synthetic.pdf", objectPath: "/objects/synthetic-stoppage.pdf", mimeType: "application/pdf", fileSize: 123 };
    const response = await request(app).put("/api/dpr-sections/equipment").send({
      context: ctx, data: { engineer: "SYNTHETIC", engineerPersonnelId: activeEngineerId, equipment: [{
        machine: "SYNTHETIC", equipmentId: 1, openingReading: 1, closingReading: 3,
        breakdowns: [{ clientKey: "SYNTHETIC-STOPPAGE", description: "SYNTHETIC STAGED STOPPAGE", fromTime: "08:00", toTime: "09:00",
          responsibility: "vendor", repairScope: "hlc", debitableToVendor: true, remarks: "SYNTHETIC REMARK", attachment }],
      }] },
    });
    expect(response.status).toBe(200);
    expect(await state.db.select().from(schema.equipmentMaintenanceLogs)).toHaveLength(0);
    expect(await state.db.select().from(schema.attachments)).toHaveLength(0);
    const reopened = await request(app).get(`/api/dpr-sections/${response.body.dpr.id}`);
    expect(reopened.body.dpr.equipment[0].breakdowns[0].attachment).toEqual(attachment);
    const snap = reopened.body;
    const edited = await request(app).put("/api/dpr-sections/equipment").send({
      context: ctx, dprId: snap.dpr.id, sectionToken: snap.sectionTokens.equipment, headerToken: snap.headerToken,
      data: { equipment: snap.dpr.equipment.map((e: any) => ({ ...e, breakdowns: e.breakdowns.map((b: any) => ({ ...b, toTime: "09:30" })) })) },
    });
    expect(edited.status).toBe(200);
    expect((await state.db.select().from(schema.dprDraftStoppages))[0].toTime).toBe("09:30");
    expect((await request(app).put("/api/dpr-sections/equipment").send({
      context: ctx, dprId: snap.dpr.id, sectionToken: snap.sectionTokens.equipment, headerToken: snap.headerToken,
      data: { equipment: [] },
    })).status).toBe(409);
    // Force failure AFTER maintenance/attachment insert and staging deletion.
    const finalize = vi.spyOn(storage, "finalizeDprEquipmentUsageTx").mockRejectedValueOnce(new Error("SYNTHETIC FINALIZE FAILURE"));
    const endpoint = `/api/dpr-sections/${snap.dpr.id}/submit`;
    const tokenBody = { sectionTokens: edited.body.sectionTokens, headerToken: edited.body.headerToken };
    expect((await request(app).post(endpoint).send(tokenBody)).status).toBe(500);
    finalize.mockRestore();
    expect((await fresh(snap.dpr.id)).dpr.dprStatus).toBe("draft");
    expect(await state.db.select().from(schema.dprDraftStoppages)).toHaveLength(1);
    expect(await state.db.select().from(schema.equipmentMaintenanceLogs)).toHaveLength(0);
    expect(await state.db.select().from(schema.attachments)).toHaveLength(0);
    const results = await Promise.all([request(app).post(endpoint).send(tokenBody), request(app).post(endpoint).send(tokenBody)]);
    expect(results.filter(r => r.status === 200)).toHaveLength(1);
    const [maintenance] = await state.db.select().from(schema.equipmentMaintenanceLogs);
    expect(maintenance).toMatchObject({ description: "SYNTHETIC STAGED STOPPAGE", fromTime: "08:00", toTime: "09:30",
      downtimeHours: 1.5, responsibility: "vendor", repairScope: "hlc", debitableToVendor: true, remarks: "SYNTHETIC REMARK",
      sourceType: "dpr_log", sourceRecordId: snap.dpr.equipment[0].id, status: "open" });
    const evidence = await state.db.select().from(schema.attachments);
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({ ...attachment, moduleType: "equipment_breakdown", linkedRecordId: maintenance.id });
    expect(await state.db.select().from(schema.dprDraftStoppages)).toHaveLength(0);
  });

  it("preserves staging through legacy omitted nested PATCH, removes explicitly and cascades equipment deletion", async () => {
    const ctx = { ...context, date: "2026-09-30" };
    const created = await request(app).post("/api/dprs").send({ ...ctx, engineer: "SYNTHETIC", engineerPersonnelId: activeEngineerId, dprStatus: "draft",
      equipment: [{ machine: "SYNTHETIC", equipmentId: 1, openingReading: 5, closingReading: 6,
        breakdowns: [{ clientKey: "legacy-stage", description: "SYNTHETIC", fromTime: "10:00", toTime: "11:00" }] }] });
    expect(created.status).toBe(201);
    expect(created.body.equipment[0].breakdowns).toHaveLength(1);
    const { breakdowns, ...withoutNested } = created.body.equipment[0];
    const patched = await request(app).patch(`/api/dprs/${created.body.id}/draft`).send({
      ...created.body, equipment: [withoutNested],
    });
    expect(patched.status).toBe(200);
    expect(patched.body.equipment[0].breakdowns).toEqual(breakdowns);
    const fetched = await request(app).get(`/api/dprs/${created.body.id}`);
    expect(fetched.body.equipment[0].breakdowns).toEqual(breakdowns);
    const initial = await fresh(created.body.id);
    const cleared = await save("equipment", { equipment: initial.dpr.equipment.map((e: any) => ({ ...e, breakdowns: [] })) }, initial, ctx);
    expect(await state.db.select().from(schema.dprDraftStoppages)).toHaveLength(0);
    const restaged = await save("equipment", { equipment: cleared.dpr.equipment.map((e: any) => ({ ...e, breakdowns })) }, cleared, ctx);
    await save("equipment", { equipment: [] }, restaged, ctx);
    expect(await state.db.select().from(schema.dprDraftStoppages)).toHaveLength(0);
  });

  it("rejects incomplete staged stoppages at submit without losing draft data", async () => {
    const ctx = { ...context, date: "2026-10-01" };
    const initial = await save("equipment", { equipment: [{ machine: "SYNTHETIC", equipmentId: 1, openingReading: 1, closingReading: 2,
      breakdowns: [{ clientKey: "incomplete", description: "SYNTHETIC" }] }] }, undefined, ctx);
    const result = await request(app).post(`/api/dpr-sections/${initial.dpr.id}/submit`).send({
      sectionTokens: initial.sectionTokens, headerToken: initial.headerToken,
    });
    expect(result.status).toBe(422);
    expect((await fresh(initial.dpr.id)).dpr.equipment[0].breakdowns[0].clientKey).toBe("incomplete");
    await save("equipment", { equipment: [] }, initial, ctx);
  });

  it("legacy submit uses saved staged evidence and ignores unsaved client replacements", async () => {
    const ctx = { ...context, date: "2026-10-02" };
    const first = await save("equipment", { equipment: [{ machine: "SYNTHETIC", equipmentId: 1, openingReading: 1, closingReading: 2,
      breakdowns: [{ clientKey: "legacy-submit", description: "SAVED LEGACY EVIDENCE", fromTime: "12:00", toTime: "13:00" }] }] }, undefined, ctx);
    const missingIdentity = await request(app).patch(`/api/dprs/${first.dpr.id}/draft`).send({
      ...ctx, engineer: "SYNTHETIC", dprStatus: "draft", headerToken: first.headerToken, sectionTokens: first.sectionTokens,
      equipment: [{ machine: "SYNTHETIC", equipmentId: 1, openingReading: 1, closingReading: 2 }],
    });
    expect(missingIdentity.status, JSON.stringify(missingIdentity.body)).toBe(409);
    const response = await request(app).post(`/api/dprs/${first.dpr.id}/submit`).send({
      headerToken: first.headerToken, sectionTokens: first.sectionTokens, equipment: [],
    });
    expect(response.status).toBe(200);
    expect(await state.db.select().from(schema.dprDraftStoppages)).toHaveLength(0);
    const rows = await state.db.select().from(schema.equipmentMaintenanceLogs)
      .where(eq(schema.equipmentMaintenanceLogs.sourceRecordId, first.dpr.equipment[0].id));
    expect(rows).toHaveLength(1);
    expect(rows[0].description).toBe("SAVED LEGACY EVIDENCE");
  });

  it("rejects forged maintenance ownership and invalid evidence without changing saved staging", async () => {
    const ctx = { ...context, date: "2026-10-03" };
    const initial = await save("equipment", { equipment: [{ machine: "SYNTHETIC", equipmentId: 1, openingReading: 1,
      breakdowns: [{ clientKey: "protected", description: "SYNTHETIC" }] }] }, undefined, ctx);
    await expect(save("equipment", { equipment: initial.dpr.equipment.map((e: any) => ({ ...e,
      breakdowns: [{ clientKey: "forged", maintenanceLogId: 1, description: "SYNTHETIC" }] })) }, initial, ctx)).rejects.toBeInstanceOf(DprSectionConflict);
    await expect(save("equipment", { equipment: initial.dpr.equipment.map((e: any) => ({ ...e,
      breakdowns: [{ clientKey: "invalid", attachment: { fileName: "bad.pdf", objectPath: "https://invalid.example/evidence" } }] })) }, initial, ctx)).rejects.toThrow(/Invalid breakdown attachment/);
    expect((await fresh(initial.dpr.id)).sectionTokens.equipment).toBe(initial.sectionTokens.equipment);
    await save("equipment", { equipment: [] }, initial, ctx);
  });

  it("stages an owned maintenance reference without changing the operational record until submit", async () => {
    const ctx = { ...context, date: "2026-10-04" };
    const initial = await save("equipment", { equipment: [{ machine: "SYNTHETIC", equipmentId: 1, openingReading: 1, closingReading: 2 }] }, undefined, ctx);
    const [existing] = await state.db.insert(schema.equipmentMaintenanceLogs).values({
      equipmentId: 1, date: ctx.date, eventType: "breakdown", status: "resolved", description: "ORIGINAL",
      fromTime: "14:00", toTime: "15:00", downtimeHours: 1, sourceType: "dpr_log", sourceRecordId: initial.dpr.equipment[0].id,
    }).returning();
    const snapshot = await fresh(initial.dpr.id);
    const edited = await save("equipment", { equipment: snapshot.dpr.equipment.map((e: any) => ({
      ...e, breakdowns: e.breakdowns.map((b: any) => ({ ...b, description: "STAGED EDIT" })),
    })) }, snapshot, ctx);
    expect((await state.db.select().from(schema.equipmentMaintenanceLogs).where(eq(schema.equipmentMaintenanceLogs.id, existing.id)))[0].description).toBe("ORIGINAL");
    const legacy = await request(app).patch(`/api/dprs/${initial.dpr.id}/draft`).send({
      ...ctx, engineer: "SYNTHETIC", dprStatus: "draft", equipment: edited.dpr.equipment,
      headerToken: edited.headerToken, sectionTokens: edited.sectionTokens,
    });
    expect(legacy.status).toBe(200);
    expect(legacy.body.equipment[0].id).toBe(initial.dpr.equipment[0].id);
    expect((await state.db.select().from(schema.equipmentMaintenanceLogs).where(eq(schema.equipmentMaintenanceLogs.id, existing.id)))[0].description).toBe("ORIGINAL");
    const beforeRemoval = await fresh(initial.dpr.id);
    const removal = await request(app).patch(`/api/dprs/${initial.dpr.id}/draft`).send({
      ...ctx, engineer: "MUST ROLLBACK", dprStatus: "draft",
      equipment: beforeRemoval.dpr.equipment.map((e: any) => ({ ...e, operator: "MUST ROLLBACK", breakdowns: [] })),
      headerToken: beforeRemoval.headerToken, sectionTokens: beforeRemoval.sectionTokens,
    });
    expect(removal.status).toBe(409);
    expect(removal.body.message).toMatch(/operational maintenance cannot be removed/);
    expect(await fresh(initial.dpr.id)).toEqual(beforeRemoval);
    await expect(save("equipment", { equipment: beforeRemoval.dpr.equipment.map((e: any) => ({ ...e, breakdowns: [] })) },
      beforeRemoval, ctx)).rejects.toThrow(/operational maintenance cannot be removed/);
    expect(await fresh(initial.dpr.id)).toEqual(beforeRemoval);
    expect((await request(app).post(`/api/dpr-sections/${initial.dpr.id}/submit`).send({
      headerToken: legacy.body.headerToken, sectionTokens: legacy.body.sectionTokens,
    })).status).toBe(200);
    const updated = await state.db.select().from(schema.equipmentMaintenanceLogs).where(eq(schema.equipmentMaintenanceLogs.sourceRecordId, initial.dpr.equipment[0].id));
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({ id: existing.id, description: "STAGED EDIT", status: "resolved" });
    expect(await state.db.select().from(schema.dprDraftStoppages)).toHaveLength(0);
  });

  it("legacy PATCH preserves omitted and edited allocation, segment and BOQ-link identities", async () => {
    const [site] = await state.db.insert(schema.sites).values({ name: "SYNTHETIC LEGACY ASSIGNMENTS SITE" }).returning();
    const [project] = await state.db.insert(schema.boqProjects).values({ name: "SYNTHETIC ASSIGNMENTS", siteId: site.id }).returning();
    const items = await state.db.insert(schema.boqItems).values([1, 2].map(n => ({
      boqProjectId: project.id, description: `SYNTHETIC WORK ${n}`, unit: "CUM",
    }))).returning();
    const ctx = { ...context, site: "synthetic legacy assignments site", date: "2026-10-05", boqProjectId: project.id };
    const first = await save("equipment", { equipment: [
      { machine: "SYNTHETIC SEGMENT", startTime: "08:00", endTime: "10:00",
        activitySegments: [{ startTime: "08:00", endTime: "10:00", boqItems: [{ boqItemId: items[0].id }] }] },
      { machine: "SYNTHETIC ALLOCATION", startTime: "08:00", endTime: "10:00",
        activityAllocations: [{ startTime: "08:00", endTime: "10:00", boqItemId: items[0].id }] },
    ] }, undefined, ctx);
    const patch = (snap: any, equipment: any[]) => request(app).patch(`/api/dprs/${first.dpr.id}/draft`).send({
      ...ctx, engineer: "SYNTHETIC", dprStatus: "draft", equipment,
      headerToken: snap.headerToken, sectionTokens: snap.sectionTokens,
    });
    const omitted = await patch(first, first.dpr.equipment.map((row: any) => {
      const { activitySegments, activityAllocations, ...fields } = row;
      return { ...fields, operator: "SYNTHETIC OPERATOR" };
    }));
    expect(omitted.status, JSON.stringify(omitted.body)).toBe(200);
    const next = await fresh(first.dpr.id);
    expect(next.dpr.equipment[0].activitySegments).toEqual(first.dpr.equipment[0].activitySegments);
    expect(next.dpr.equipment[1].activityAllocations).toEqual(first.dpr.equipment[1].activityAllocations);
    const edited = await patch(next, next.dpr.equipment.map((e: any) => ({
      ...e, startTime: "09:00", endTime: "11:00",
      ...(e.activitySegments ? { activitySegments: e.activitySegments.map((s: any) => ({
        ...s, startTime: "09:00", endTime: "11:00",
        boqItems: s.boqItems.map((b: any) => ({ ...b, boqItemId: items[1].id })),
      })) } : {}),
      ...(e.activityAllocations ? { activityAllocations: e.activityAllocations.map((a: any) => ({
        ...a, startTime: "09:00", endTime: "11:00", boqItemId: items[1].id,
      })) } : {}),
    })));
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    const final = await fresh(first.dpr.id);
    expect(final.dpr.equipment[0].activitySegments).toHaveLength(1);
    expect(final.dpr.equipment[0].activitySegments[0]).toMatchObject({
      id: first.dpr.equipment[0].activitySegments[0].id, startTime: "09:00", endTime: "11:00",
    });
    expect(final.dpr.equipment[0].activitySegments[0].boqItems).toHaveLength(1);
    expect(final.dpr.equipment[0].activitySegments[0].boqItems[0]).toMatchObject({
      id: first.dpr.equipment[0].activitySegments[0].boqItems[0].id, boqItemId: items[1].id,
    });
    expect(final.dpr.equipment[1].activityAllocations).toHaveLength(1);
    expect(final.dpr.equipment[1].activityAllocations[0]).toMatchObject({
      id: first.dpr.equipment[1].activityAllocations[0].id, startTime: "09:00", endTime: "11:00", boqItemId: items[1].id,
    });
  });

  it("makes exact keyed concurrent saves and lost-response retries no-ops without returning stale sibling state", async () => {
    const ctx = { ...context, date: "2026-10-06" };
    const body = {
      context: ctx, clientKey: "synthetic-network-attempt-1",
      data: { engineer: "SYNTHETIC", engineerPersonnelId: activeEngineerId, equipment: [{ machine: "SYNTHETIC RETRY", openingReading: 1 }] },
    };
    const responses = await Promise.all([
      request(app).put("/api/dpr-sections/equipment").send(body),
      request(app).put("/api/dpr-sections/equipment").send(body),
    ]);
    expect(responses.map(r => r.status)).toEqual([200, 200]);
    expect(responses[0].body).toEqual(responses[1].body);
    expect(await findSectionDrafts(state.db, ctx)).toHaveLength(1);
    const first = responses[0].body;
    const sibling = await save("labour", { labour: [{ category: "Unskilled", count: 8, gender: "Male" }] }, first, ctx);
    // Client never received the successful first response; retry exact body
    // after another section changed. Do not replay the old response snapshot.
    const replay = await request(app).put("/api/dpr-sections/equipment").send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.sectionTokens).toEqual(sibling.sectionTokens);
    expect(replay.body.dpr.labour[0].count).toBe(8);
    expect(replay.body.dpr.equipment).toHaveLength(1);
    expect(replay.body.dpr.equipment[0].id).toBe(first.dpr.equipment[0].id);
    expect(replay.body.dpr.lastEditedAt).toBe(sibling.dpr.lastEditedAt.toISOString());
    const mismatch = await request(app).put("/api/dpr-sections/equipment").send({
      ...body, data: { ...body.data, equipment: [{ machine: "DIFFERENT", openingReading: 9 }] },
    });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.message).toMatch(/save key was already used/);
    const editBody = {
      context: ctx, dprId: first.dpr.id, clientKey: "synthetic-network-attempt-2",
      headerToken: replay.body.headerToken, sectionToken: replay.body.sectionTokens.equipment,
      data: { equipment: replay.body.dpr.equipment.map((e: any) => ({ ...e, closingReading: 2 })) },
    };
    const edit = await request(app).put("/api/dpr-sections/equipment").send(editBody);
    expect(edit.status).toBe(200);
    const stale = await request(app).put("/api/dpr-sections/equipment").send({
      ...editBody, clientKey: "synthetic-genuine-stale-edit",
      data: { equipment: replay.body.dpr.equipment.map((e: any) => ({ ...e, closingReading: 3 })) },
    });
    expect(stale.status).toBe(409);
    expect((await request(app).put("/api/dpr-sections/equipment").send(editBody)).status).toBe(200);
    // Even an old successful first-save retry after a later SAME-section edit
    // acknowledges the prior operation while returning the latest aggregate.
    const oldRetry = await request(app).put("/api/dpr-sections/equipment").send(body);
    expect(oldRetry.status).toBe(200);
    expect(oldRetry.body.dpr.equipment[0].closingReading).toBe(2);
    expect(oldRetry.body.sectionTokens).toEqual(edit.body.sectionTokens);
    const receipts = await state.db.select().from(schema.auditLogs).where(eq(schema.auditLogs.transactionId, first.dpr.id));
    expect(receipts.filter((r: any) => r.newValues?.sectionSaveReceipt)).toHaveLength(2);
  });
});