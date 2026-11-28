import { storage } from "./storage";
import { getUserById, loadUserPermissionsMatrix } from "./auth";
import { loadFeatureAccessState } from "./featureAccess";
import { can } from "@shared/featureAccess";
import { expectedTankStock, type TankKind, type TankDipRow } from "@shared/tankBookStock";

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
  const dateFrom = prior.length ? prior.reduce((date, row) => row.date < date ? row.date : date, prior[0].date) : asOf.slice(0, 10);
  const movements = await storage.getTankExpectedMovements(plantName, dateFrom, settings?.bitumenDensityKgPerL ?? null);
  return ([1, 2] as const).map(tank => ({ tank, kind, ...expectedTankStock({
    kind, tank, settings, plantName, defaultPlantName, readings: prior as TankDipRow[], movements, asOf, beforeReadingId,
  }) }));
}
export async function tankExpectedView(kind: TankKind, plantName: string, userId: number) {
  const [rows, checker] = await Promise.all([loadTankExpected(kind, plantName), canCheckTankStock(userId)]);
  return rows.map(row => checker ? { ...row, checker: true } : {
    tank: row.tank, kind, checker: false, dipDue: row.dipDue, calibrationNeeded: row.calibrationNeeded,
  });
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
