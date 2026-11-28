import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../shared/schema";
const fx = vi.hoisted(() => ({ db: null as any, push: vi.fn() }));
vi.mock("../server/db", () => ({ get db() { return fx.db; }, pool: {} }));
vi.mock("../server/push", () => ({ sendPushToUser: fx.push }));
vi.mock("../server/auth", () => ({
  getUserById: async (id: number) => ({ id, isActive: id !== 9, isOwner: [1, 9].includes(id) }),
  loadUserPermissionsMatrix: async () => ({}),
}));
import { DatabaseStorage, storage } from "../server/storage";
import { appendTankDipEvidence, publicTankDip } from "../server/tankExpectedStock";
import { createTankCopyCheck } from "../server/tankDipNotifications";
import type { TankDipSave } from "../shared/tankBookStock";
let pg: PGlite;
const photo = { objectPath: "/objects/uploads/camera-1", fileName: "dip.jpg", mimeType: "image/jpeg", fileSize: 100, source: "camera" as const, capturedAt: "2026-11-28T08:00:00.000Z" };
const actor = { id: 7, name: "Fixture operator" };
const evidence = (extra = {}) => appendTankDipEvidence({
  photo, readingType: "receipt", depthCm: 70.5, actor, comparison: { expectedDip: 70, reason: null }, ...extra,
});
beforeAll(async () => {
  pg = new PGlite(); fx.db = drizzle(pg, { schema });
  await pg.exec(`
    CREATE TABLE users(id integer PRIMARY KEY);
    INSERT INTO users VALUES(1),(3),(7),(9);
    CREATE TABLE bitumen_dip_readings(id serial PRIMARY KEY, date date NOT NULL, time text, tank_number integer NOT NULL,
      depth_cm real NOT NULL, volume_liters real NOT NULL, weight_kg real NOT NULL, reading_type text NOT NULL,
      notes text, plant_name text NOT NULL, source_shift_log_id integer, created_at timestamp DEFAULT now(),
      UNIQUE(date,tank_number,reading_type,plant_name));
    CREATE TABLE ldo_dip_readings(id serial PRIMARY KEY, date date NOT NULL, time text, tank_number integer NOT NULL,
      depth_cm real NOT NULL, volume_liters real NOT NULL, weight_kg real NOT NULL, reading_type text NOT NULL,
      notes text, plant_name text, source_shift_log_id integer, source_heating_session_id integer, created_at timestamp DEFAULT now(),
      UNIQUE(date,tank_number,reading_type,plant_name));
    INSERT INTO bitumen_dip_readings(date,tank_number,depth_cm,volume_liters,weight_kg,reading_type,plant_name)
      VALUES ('2026-11-27',1,70,11926,12164.52,'opening','Plant A');
    INSERT INTO ldo_dip_readings(date,tank_number,depth_cm,volume_liters,weight_kg,reading_type,plant_name)
      VALUES ('2026-11-27',1,70,11926,10494.88,'opening','Plant A');
  `);
  await pg.exec(readFileSync("migrations/0080_tank_dip_alert_deliveries.sql", "utf8"));
  await pg.exec(readFileSync("migrations/0082_tank_dip_evidence.sql", "utf8"));
}, 120000);
afterAll(async () => { await pg?.close(); });
afterEach(() => vi.restoreAllMocks());
it("adds only nullable metadata to existing dip rows", async () => {
  expect((await pg.query<any>("SELECT depth_cm,volume_liters,entry_evidence FROM bitumen_dip_readings WHERE id=1")).rows[0])
    .toEqual({ depth_cm: 70, volume_liters: 11926, entry_evidence: null });
  expect((await pg.query<any>("SELECT entry_evidence FROM ldo_dip_readings WHERE id=1")).rows[0].entry_evidence).toBeNull();
});
it("requires live-camera evidence for Receipt only, validates metadata and keeps measurement snapshots separate", () => {
  expect(() => evidence({ photo: undefined })).toThrow(/camera.*required/i);
  expect(() => evidence({ photo: { ...photo, source: "gallery" } })).toThrow(/in-app camera/);
  expect(() => evidence({ photo: { ...photo, objectPath: "/objects/../private" } })).toThrow(/in-app camera/);
  expect(evidence({ photo: null, readingType: "opening" }).photo).toBeNull();
  expect(evidence().saves[0]).toMatchObject({ actorUserId: 7, actorName: actor.name, nearExpected: true });
  expect(evidence({ depthCm: 70.5001 }).saves[0].nearExpected).toBe(false);
  expect(evidence({ comparison: { expectedDip: null, reason: "No saved dip" } }).saves[0].nearExpected).toBeNull();
  const exposed = publicTankDip({ depthCm: 70.5, entryEvidence: evidence() });
  expect(exposed.entryEvidence).toEqual({ photo, saves: [] });
});
it("persists photos and three same-user save events across both dip tables, with one quiet Owner-only note", async () => {
  const dip = { date: "2026-11-28", time: "08:00", plantName: "Plant A", tankNumber: 1,
    depthCm: 70.5, volumeLiters: 12000, weightKg: 12240, readingType: "receipt", notes: "fixture" };
  const first = await storage.createBitumenDipReading({ ...dip, entryEvidence: evidence() });
  await storage.createLdoDipReading({ ...dip, entryEvidence: evidence() });
  const secondEvidence = evidence({ previous: first.entryEvidence });
  const updated = await storage.updateBitumenDipReading(first.id, { entryEvidence: secondEvidence });
  expect(updated).toMatchObject({ depthCm: first.depthCm, weightKg: first.weightKg, volumeLiters: first.volumeLiters });
  expect(updated!.entryEvidence!.photo).toEqual(photo);
  expect(first.entryEvidence!.saves).toHaveLength(1);
  const saves = await storage.getTankDipCopySaves(7);
  expect(saves).toHaveLength(3); expect(saves.every(save => save.nearExpected)).toBe(true);
  vi.spyOn(storage, "getUsersDirectory").mockResolvedValue([{ id: 1 }, { id: 3 }, { id: 7 }, { id: 9 }] as any);
  const notify = createTankCopyCheck();
  const input = { actorUserId: 7, actorName: actor.name, kind: "bitumen" as const, tank: 1 as const, plantName: "Plant A", date: dip.date };
  await notify(input); await notify(input);
  const rows = (await pg.query<any>("SELECT recipient_user_id,message FROM tank_dip_alert_deliveries")).rows;
  expect(rows).toEqual([{ recipient_user_id: 1, message: `${actor.name}'s last 3 dips matched the expected figure within 0.5 cm — please check once.` }]);
  expect(fx.push).not.toHaveBeenCalled();
});
it.each([{ matches: [true, true] }, { matches: [true, false, true] }, { matches: [true, null, true] }])("does not flag fewer than three consecutive matches: $matches", async ({ matches }) => {
  const deliver = vi.fn();
  const notify = createTankCopyCheck({ saves: async () => matches.map((nearExpected, i) => ({
    actorUserId: 7, nearExpected, eventId: String(i), savedAt: "", actorName: actor.name,
  })) as TankDipSave[], owners: async () => [1], deliver });
  await notify({ actorUserId: 7, actorName: actor.name, kind: "ldo", tank: 1, plantName: "Plant A", date: "2026-11-28" });
  expect(deliver).not.toHaveBeenCalled();
});
