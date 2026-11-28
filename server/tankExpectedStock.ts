import { storage } from "./storage";
import { getUserById, loadUserPermissionsMatrix } from "./auth";
import { loadFeatureAccessState } from "./featureAccess";
import { can } from "@shared/featureAccess";
import { expectedTankStock, type TankKind, type TankDipRow, type TankDipEvidence, type TankDipPhoto } from "@shared/tankBookStock";
import { randomUUID } from "node:crypto";

export function tankClock() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(new Date()).replace(" ", "T");
}
export async function canCheckTankStock(userId: number) {
  try {
    const user = await getUserById(userId);
    return !!user?.isActive && (user.isOwner || can(user, "hmp_rmc", "verify",
      await loadFeatureAccessState(userId, await loadUserPermissionsMatrix(userId))));
  } catch {
    console.warn("[TankExpected] Verify permission unavailable; expected figures hidden.");
    return false;
  }
}
export async function loadTankExpected(kind: TankKind, plantName: string, asOf = tankClock(), beforeReadingId?: number) {
  const [settings, defaultPlantName, readings] = await Promise.all([
    storage.getPlantSettings(plantName), storage.getDefaultPlantName(),
    kind === "bitumen" ? storage.getBitumenDipReadings({ plantName, dateTo: asOf.slice(0, 10) }) :
      storage.getLdoDipReadings({ plant: plantName, dateTo: asOf.slice(0, 10) }),
  ]);
  const prior = readings.filter(row => row.id !== beforeReadingId);
  const dateFrom = prior.length ? prior.reduce((date, row) => row.date < date ? row.date : date, prior[0].date) : "-infinity";
  const movements = await storage.getTankExpectedMovements(plantName, dateFrom, settings?.bitumenDensityKgPerL ?? null);
  return ([1, 2] as const).map(tank => ({ tank, kind, ...expectedTankStock({
    kind, tank, settings, plantName, defaultPlantName, readings: prior as TankDipRow[], movements, asOf, beforeReadingId,
  }) }));
}
export async function tankExpectedView(kind: TankKind, plantName: string, userId: number) {
  const [rows, checker] = await Promise.all([loadTankExpected(kind, plantName), canCheckTankStock(userId)]);
  return rows.map(row => checker ? { ...row, latest: row.latest ? { date: row.latest.date, time: row.latest.time } : null, checker: true } : {
    tank: row.tank, kind, checker: false, dipDue: row.dipDue, calibrationNeeded: row.calibrationNeeded,
  });
}

export function appendTankDipEvidence(input: {
  previous?: TankDipEvidence | null; photo: unknown; readingType: string; depthCm: number;
  actor: { id: number; name: string }; comparison: { expectedDip: number | null; reason: string | null };
}): TankDipEvidence {
  const candidate = input.photo === undefined ? input.previous?.photo : input.photo;
  let photo: TankDipPhoto | null = null;
  if (candidate != null) {
    const value = candidate as TankDipPhoto;
    if (value.source !== "camera" || typeof value.objectPath !== "string" || !/^\/objects\/[a-zA-Z0-9/_\-.]+$/.test(value.objectPath) ||
      value.objectPath.split("/").some(part => part === "." || part === "..") ||
      typeof value.fileName !== "string" || !value.fileName.trim() || !/^image\/(jpeg|png|webp)$/.test(value.mimeType) ||
      !Number.isFinite(value.fileSize) || value.fileSize <= 0 || value.fileSize > 15 * 1024 * 1024 ||
      typeof value.capturedAt !== "string" || !Number.isFinite(Date.parse(value.capturedAt))) {
      throw new Error("Use a dip-stick photo taken with the in-app camera.");
    }
    photo = { objectPath: value.objectPath, fileName: value.fileName, mimeType: value.mimeType,
      fileSize: value.fileSize, capturedAt: value.capturedAt, source: "camera" };
  }
  if (input.readingType.trim().toLowerCase() === "receipt" && !photo) {
    throw new Error("A dip-stick photo taken with the in-app camera is required for a Receipt dip.");
  }
  const nearExpected = !input.comparison.reason && input.comparison.expectedDip != null && Number.isFinite(Number(input.depthCm)) ?
    Math.abs(Number(input.depthCm) - input.comparison.expectedDip) <= 0.5 + 1e-9 : null;
  return { photo, saves: [...(input.previous?.saves ?? []), {
    eventId: randomUUID(), actorUserId: input.actor.id, actorName: input.actor.name,
    savedAt: new Date().toISOString(), nearExpected,
  }] };
}

/** Keep camera evidence public to existing dip viewers, never copy-check facts. */
export function publicTankDip<T extends { entryEvidence?: TankDipEvidence | null }>(reading: T) {
  return { ...reading, entryEvidence: reading.entryEvidence ? { photo: reading.entryEvidence.photo, saves: [] } : null };
}

export async function compareTankDip(kind: TankKind, plantName: string, reading: TankDipRow) {
  if (!reading.time) return { expected: null, expectedDip: null, difference: null, reason: "Reading time unavailable" };
  try {
    const asOf = `${reading.date}T${reading.time.length === 5 ? `${reading.time}:00` : reading.time}`;
    const state = (await loadTankExpected(kind, plantName, asOf, reading.id)).find(row => row.tank === reading.tankNumber)!;
    const actual = kind === "ldo" ? reading.volumeLiters : reading.weightKg == null ? null : reading.weightKg / 1000;
    return { expected: state.expected, expectedDip: state.expectedDip,
      difference: !state.reason && state.expected != null && actual != null ? actual - state.expected : null, reason: state.reason };
  } catch {
    // An informational projection must not turn a successful physical save into
    // an error or post an alternative quantity.
    console.warn("[TankExpected] Comparison unavailable; physical reading is unaffected.");
    return { expected: null, expectedDip: null, difference: null, reason: "Expected comparison unavailable" };
  }
}
