export const PLANT_RUN_TYPES = ["production", "trial", "maintenance"] as const;
export type PlantRunType = (typeof PLANT_RUN_TYPES)[number];

export const PLANT_RUN_TYPE_LABELS: Record<PlantRunType, string> = {
  production: "Production",
  trial: "Trial run (no mix)",
  maintenance: "Maintenance / repair run",
};

export const PLANT_RUN_SECTIONS = [
  "Cold feed bins",
  "Conveyors",
  "Dryer drum",
  "Burner",
  "Bucket elevator",
  "Screens",
  "Mixer",
  "Bitumen pump",
  "Filler",
  "Control panel / software",
] as const;

export function plantRunHours(startTime?: string | null, stopTime?: string | null): number | null {
  if (!startTime || !stopTime) return null;
  const [startHour, startMinute] = startTime.split(":").map(Number);
  const [stopHour, stopMinute] = stopTime.split(":").map(Number);
  if (![startHour, startMinute, stopHour, stopMinute].every(Number.isFinite)) return null;
  let minutes = stopHour * 60 + stopMinute - (startHour * 60 + startMinute);
  if (minutes < 0) minutes += 24 * 60;
  return Math.round(minutes / 60 * 100) / 100;
}

export function tankKindsForPlantRun(runType: PlantRunType | string | null | undefined, burnerLit: boolean) {
  if (runType === "trial" || runType === "maintenance") return burnerLit ? ["ldo"] as const : [] as const;
  return ["bitumen", "ldo"] as const;
}

export function plantRunReportLine(input: {
  runType: PlantRunType | string | null | undefined;
  hours: number | null;
  sections: readonly string[] | null | undefined;
  burnerLit: boolean;
  ldoUsedLitres: number | null;
}) {
  if (input.runType !== "trial" && input.runType !== "maintenance") return null;
  const name = input.runType === "trial" ? "Trial run" : "Maintenance run";
  const sections = input.sections?.length ? `, sections ${input.sections.join(", ")}` : "";
  const ldo = input.burnerLit
    ? ` · LDO used (no production): ${input.ldoUsedLitres == null ? "not recorded" : `${input.ldoUsedLitres} L`}`
    : "";
  const hours = input.hours == null ? "— hours" : `${input.hours} ${input.hours === 1 ? "hour" : "hours"}`;
  return `${name} — ${hours}${sections}${ldo}`;
}
