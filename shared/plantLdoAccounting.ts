import { getLdoVolumeAtDepth } from "./ldo-dip-chart";

export type ProductionWindow = {
  date: string;
  plantStartTime: string | null;
  plantStopTime: string | null;
};

export type HeatingSessionWindow = {
  date: string;
  startTime?: string | null;
  endTime?: string | null;
};

export function calculateHeatingSessionConsumedLitres(input: {
  tank1OpeningDipCm?: number | null;
  tank1ClosingDipCm?: number | null;
  tank2OpeningDipCm?: number | null;
  tank2ClosingDipCm?: number | null;
  boilerMeterOpening?: number | null;
  boilerMeterClosing?: number | null;
}): number | null {
  const hasTank1Dips =
    input.tank1OpeningDipCm != null && input.tank1ClosingDipCm != null;
  const hasTank2Dips =
    input.tank2OpeningDipCm != null && input.tank2ClosingDipCm != null;
  if (hasTank1Dips || hasTank2Dips) {
    const tank1 = hasTank1Dips
      ? getLdoVolumeAtDepth(1, input.tank1OpeningDipCm!) -
        getLdoVolumeAtDepth(1, input.tank1ClosingDipCm!)
      : 0;
    const tank2 = hasTank2Dips
      ? getLdoVolumeAtDepth(2, input.tank2OpeningDipCm!) -
        getLdoVolumeAtDepth(2, input.tank2ClosingDipCm!)
      : 0;
    return Math.max(0, tank1 + tank2);
  }
  if (input.boilerMeterOpening != null && input.boilerMeterClosing != null) {
    return Math.max(0, input.boilerMeterClosing - input.boilerMeterOpening);
  }
  return null;
}

const timeToMinutes = (value?: string | null): number | null => {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
};

const dateTimeMinutes = (date: string, time: string | null | undefined, defaultMinutes: number) => {
  const day = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(day)) return null;
  return Math.floor(day / 60_000) + (timeToMinutes(time) ?? defaultMinutes);
};

export function assignHeatingSessionsToProductionDays<
  T extends HeatingSessionWindow,
>(
  sessions: T[],
  productionWindows: ProductionWindow[],
): Array<T & { countsForDate: string | null }> {
  const windows = productionWindows
    .map((window) => {
      if (!window.plantStartTime) return null;
      const start = dateTimeMinutes(window.date, window.plantStartTime, 0);
      if (start == null) return null;
      const stopTime = timeToMinutes(window.plantStopTime);
      let end = dateTimeMinutes(window.date, window.plantStopTime, 24 * 60 - 1);
      if (end == null) end = start + 24 * 60 - 1;
      if (end < start || stopTime == null) end = start + 24 * 60 - 1;
      return { date: window.date, start, end };
    })
    .filter((window): window is { date: string; start: number; end: number } => window !== null)
    .sort((a, b) => a.start - b.start);

  return sessions.map((session) => {
    const startOfSession = session.startTime
      ? dateTimeMinutes(session.date, session.startTime, 0)
      : null;
    const explicitEnd = timeToMinutes(session.endTime);
    if (explicitEnd == null) return { ...session, countsForDate: null };
    let endOfSession = dateTimeMinutes(
      session.date,
      session.endTime,
      24 * 60 - 1,
    );
    if (endOfSession == null) {
      return { ...session, countsForDate: null };
    }
    if (explicitEnd != null && startOfSession != null && explicitEnd < (timeToMinutes(session.startTime) ?? 0)) {
      endOfSession += 24 * 60;
    }

    // A session that overlaps a production shift belongs to that same day,
    // even when it ends after the plant's opening time.
    const overlapping = windows.find((window) =>
      startOfSession != null &&
      startOfSession < window.end &&
      endOfSession > window.start
    );
    if (overlapping) return { ...session, countsForDate: overlapping.date };

    const nextProduction = windows.find((window) => window.start >= endOfSession);
    return { ...session, countsForDate: nextProduction?.date ?? null };
  });
}

export type PlantLdoInput = {
  tank1OpeningDipCm?: number | null;
  tank1ClosingDipCm?: number | null;
  tank2OpeningDipCm?: number | null;
  tank2ClosingDipCm?: number | null;
  receiptsLitres?: number | null;
  dryerMeterOpening?: number | null;
  dryerMeterClosing?: number | null;
  boilerMeterOpening?: number | null;
  boilerMeterClosing?: number | null;
  boilerMeterLitres?: number | null;
  tank1ReceiptsLitres?: number | null;
  tank2ReceiptsLitres?: number | null;
  dryerFedFrom?: "TANK_1" | "TANK_2" | null;
  estimatedBoilerLPerHour?: number | null;
  preheatLitres: number;
  preheatHours: number;
  preheatSessionCount: number;
  nightsCount: number;
  plantRunHours?: number | null;
  dispatchedMt?: number | null;
};

export function calculatePlantLdo(input: PlantLdoInput) {
  const tank1Drop =
    input.tank1OpeningDipCm != null && input.tank1ClosingDipCm != null
      ? getLdoVolumeAtDepth(1, input.tank1OpeningDipCm) -
        getLdoVolumeAtDepth(1, input.tank1ClosingDipCm)
      : null;
  const tank2Drop =
    input.tank2OpeningDipCm != null && input.tank2ClosingDipCm != null
      ? getLdoVolumeAtDepth(2, input.tank2OpeningDipCm) -
        getLdoVolumeAtDepth(2, input.tank2ClosingDipCm)
      : null;
  const tank1DipUseLitres = tank1Drop == null
    ? null
    : tank1Drop + Number(input.tank1ReceiptsLitres || 0);
  const tank2DipUseLitres = tank2Drop == null
    ? null
    : tank2Drop + Number(input.tank2ReceiptsLitres || 0);
  const hasDipData = tank1Drop != null || tank2Drop != null;
  const dipUsedLitres = hasDipData
    ? (tank1DipUseLitres ?? 0) + (tank2DipUseLitres ?? 0) +
      (input.tank1ReceiptsLitres == null && input.tank2ReceiptsLitres == null
        ? Number(input.receiptsLitres || 0)
        : 0)
    : null;
  const dryerLitres =
    input.dryerMeterOpening != null && input.dryerMeterClosing != null
      ? Math.max(0, input.dryerMeterClosing - input.dryerMeterOpening)
      : null;
  const hasBoilerMeter =
    (input.boilerMeterOpening != null && input.boilerMeterClosing != null) ||
    input.boilerMeterLitres != null;
  const boilerMeterLitres =
    input.boilerMeterLitres != null
      ? input.boilerMeterLitres
      : input.boilerMeterOpening != null && input.boilerMeterClosing != null
        ? input.boilerMeterClosing - input.boilerMeterOpening
        : null;
  let boilerBeforeFloor: number | null = null;
  let calculatedDryerLitres = dryerLitres;
  let productionSource: "measured" | "from dips − dryer meter" | "from dips" | "est." | "combined from dips" | null = null;
  if (input.dryerFedFrom === undefined) {
    // Retain the legacy server-summary behavior for callers that do not yet
    // provide the selected dryer tank.
    boilerBeforeFloor = hasBoilerMeter
      ? boilerMeterLitres
      : dipUsedLitres != null && dryerLitres != null
        ? dipUsedLitres - dryerLitres
        : null;
    productionSource = hasBoilerMeter ? "measured" : boilerBeforeFloor == null ? null : "from dips − dryer meter";
  } else if (hasBoilerMeter) {
    boilerBeforeFloor = boilerMeterLitres;
    if (calculatedDryerLitres == null) {
      calculatedDryerLitres = input.dryerFedFrom === "TANK_1" && tank1DipUseLitres != null
        ? Math.max(0, tank1DipUseLitres - boilerBeforeFloor)
        : input.dryerFedFrom === "TANK_2" ? tank2DipUseLitres : null;
    }
    productionSource = "measured";
  } else if (dryerLitres != null && input.dryerFedFrom === "TANK_1" && tank1DipUseLitres != null) {
    calculatedDryerLitres = dryerLitres;
    boilerBeforeFloor = tank1DipUseLitres - dryerLitres;
    productionSource = "from dips − dryer meter";
  } else if (input.dryerFedFrom === "TANK_2" && tank1DipUseLitres != null && tank2DipUseLitres != null) {
    boilerBeforeFloor = tank1DipUseLitres;
    calculatedDryerLitres = tank2DipUseLitres;
    productionSource = "from dips";
  } else if (
    input.dryerFedFrom === "TANK_1" &&
    tank1DipUseLitres != null &&
    input.estimatedBoilerLPerHour != null &&
    input.estimatedBoilerLPerHour > 0 &&
    input.plantRunHours != null &&
    input.plantRunHours > 0
  ) {
    boilerBeforeFloor = input.estimatedBoilerLPerHour * input.plantRunHours;
    calculatedDryerLitres = tank1DipUseLitres - boilerBeforeFloor;
    productionSource = "est.";
  } else if (dipUsedLitres != null) {
    productionSource = "combined from dips";
  }
  const checkDipsOrDryerMeter = boilerBeforeFloor != null && boilerBeforeFloor < 0;
  const boilerDuringProductionLitres =
    boilerBeforeFloor == null ? null : Math.max(0, boilerBeforeFloor);
  if (calculatedDryerLitres != null) calculatedDryerLitres = Math.max(0, calculatedDryerLitres);
  const productionLitres = productionSource === "combined from dips"
    ? dipUsedLitres
    : boilerDuringProductionLitres == null
      ? null
      : boilerDuringProductionLitres + (calculatedDryerLitres ?? 0);
  const preheatLitres = Number(input.preheatLitres || 0);
  const totalBoilerLitres =
    productionSource === "combined from dips"
      ? null
      : boilerDuringProductionLitres == null
        ? (preheatLitres > 0 ? preheatLitres : null)
        : preheatLitres + boilerDuringProductionLitres;
  const totalLitres =
    productionLitres == null
      ? null
      : preheatLitres + productionLitres;
  const mt = input.dispatchedMt != null && input.dispatchedMt > 0
    ? input.dispatchedMt
    : null;
  const runHours = input.plantRunHours != null && input.plantRunHours > 0
    ? input.plantRunHours
    : null;
  const preheatHours = input.preheatHours > 0 ? input.preheatHours : null;
  return {
    tank1DropLitres: tank1Drop,
    tank2DropLitres: tank2Drop,
    tank1DipUseLitres,
    tank2DipUseLitres,
    dipUsedLitres,
    dryerLitres: calculatedDryerLitres,
    productionLitres,
    productionSource,
    boilerSource: productionSource,
    dryerMeterUsed: dryerLitres != null,
    boilerMeterUsed: hasBoilerMeter,
    boilerBeforeFloor,
    checkDipsOrDryerMeter,
    preheatLitres,
    preheatHours,
    preheatSessionCount: input.preheatSessionCount,
    nightsCount: input.nightsCount,
    preheatLitresPerHour: preheatHours == null ? null : preheatLitres / preheatHours,
    boilerDuringProductionLitres,
    boilerDuringProductionLitresPerHour:
      boilerDuringProductionLitres == null || runHours == null
        ? null
        : boilerDuringProductionLitres / runHours,
    totalBoilerLitres,
    boilerLitresPerMt: totalBoilerLitres == null || mt == null ? null : totalBoilerLitres / mt,
    dryerLitresPerMt: calculatedDryerLitres == null || mt == null ? null : calculatedDryerLitres / mt,
    totalLitres,
    totalLitresPerMt: totalLitres == null || mt == null ? null : totalLitres / mt,
  };
}

export function formatStoppedTime(minutes: number): string {
  const safe = Math.max(0, Math.floor(minutes));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

export function findLdoOpeningGaps(input: {
  previousAt: string;
  currentAt: string;
  tanks: Array<{
    tankNumber: 1 | 2;
    previousClosingLitres: number | null;
    currentOpeningLitres: number | null;
    receiptsLitres: number;
  }>;
  thresholdLitres?: number;
}) {
  const threshold = input.thresholdLitres ?? 40;
  const hasBothTanks = ([1, 2] as const).every((tankNumber) =>
    input.tanks.some((tank) =>
      tank.tankNumber === tankNumber &&
      tank.previousClosingLitres != null &&
      tank.currentOpeningLitres != null
    )
  );
  if (!hasBothTanks) return null;
  const deltas = input.tanks.map((tank) => ({
    tankNumber: tank.tankNumber,
    deltaLitres:
      tank.currentOpeningLitres! - tank.previousClosingLitres! - tank.receiptsLitres,
  }));
  // A transfer between the two tanks changes each tank in opposite directions,
  // but does not change the total fuel on hand. Only the net unexplained change
  // across both tanks is a gap.
  const unaccountedLitres = Math.round(
    deltas.reduce((sum, tank) => sum + tank.deltaLitres, 0) * 10,
  ) / 10;
  return Math.abs(unaccountedLitres) > threshold
    ? {
        unaccountedLitres,
        gaps: deltas.map((tank) => ({
          tankNumber: tank.tankNumber,
          deltaLitres: Math.round(tank.deltaLitres * 10) / 10,
        })),
      }
    : null;
}
