import type { CreateDprRequest } from "./schema";
import { normalizeDprSiteName } from "./dprBoqSelection";
import { evaluateDprSubmitReadiness } from "./dprSubmitReadiness";
import { isMeaningfulEquipmentRow } from "./equipmentUsage";
import type { DprReadinessIssue } from "./dprSubmitReadiness";
import type { DraftReadiness } from "./dprDraftReadiness";

export const DPR_SECTIONS = ["activity", "siteActivities", "equipment", "labour", "materials"] as const;
export type DprSection = typeof DPR_SECTIONS[number];
export type DprSectionContext = { site: string; date: string; workType: string; boqProjectId: number | null };
export type DprSectionSaveRequest = {
  section: DprSection;
  context: DprSectionContext;
  dprId?: number;
  data: Partial<CreateDprRequest>;
  headerToken?: string;
  sectionToken?: string;
  /** Stable per exact attempt, including tokens/body; reuse only for network retry. */
  clientKey?: string;
};
export type DprSectionState = { state: "empty" | "incomplete" | "ready"; label: string; issues?: any[] };
export type DprSectionSnapshot = {
  dpr: any;
  context: DprSectionContext;
  sectionTokens: Record<DprSection, string>;
  headerToken: string;
  sections: Record<DprSection, DprSectionState>;
  /** Server-enriched status shared by the list, section hub, and submit review. */
  draftReadiness?: DraftReadiness;
  chainageOverlapIssues?: DprReadinessIssue[];
};
export type DprSectionResolution = {
  kind: "new" | "existing" | "choose";
  snapshot?: DprSectionSnapshot;
  candidates?: Array<DprSectionContext & { id: number; engineer: string; lastEditedAt: any; createdAt: any }>;
};
export const DPR_SECTION_FIELDS: Record<DprSection, readonly string[]> = {
  activity: ["progress", "structureItems", "cutFillConsumptions", "remarks"],
  siteActivities: ["siteActivities"],
  equipment: ["equipment"],
  labour: ["labourBlocks", "labour"],
  materials: ["materials", "sitePurchases"],
};
export function normalizeDprSectionContext(value: any): DprSectionContext {
  return {
    site: normalizeDprSiteName(value.site),
    date: String(value.date ?? "").slice(0, 10),
    workType: value.workType || "road",
    boqProjectId: value.boqProjectId == null ? null : Number(value.boqProjectId),
  };
}
export function pickDprSectionPayload(section: DprSection, form: any): Partial<CreateDprRequest> {
  const fields = section === "labour"
    ? DPR_SECTION_FIELDS[section].filter(key => key !== "labour")
    : DPR_SECTION_FIELDS[section];
  return Object.fromEntries(fields
    .filter(key => form[key] !== undefined).map(key => [key, form[key]]));
}
export function dprSectionStates(dpr: any): Record<DprSection, DprSectionState> {
  const readiness = evaluateDprSubmitReadiness(dpr);
  const meaningful = (row: any, keys: string[]) => keys.some(key => {
    const value = row[key];
    return typeof value === "string" ? value.trim() !== "" : Boolean(value);
  });
  const present: Record<DprSection, boolean> = {
    activity: (dpr.progress ?? []).some((r: any) => meaningful(r, ["activity", "boqItemId", "noSiteWork", "isIncidental"]))
      || (dpr.structureItems ?? []).some((r: any) => meaningful(r, ["structureName", "itemOfWork", "boqItemId"])),
    siteActivities: (dpr.siteActivities ?? []).some((row: any) =>
      meaningful(row, [
        "chainageFrom", "chainageTo", "side", "layer", "levelsKind", "deptPerson",
        "testName", "testPlace", "resultValue", "requiredValue", "officeWork",
        "visitorName", "visitorDesignation", "note", "fileName", "objectPath",
      ]) || (row.personnelIds ?? []).length > 0,
    ),
    equipment: (dpr.equipment ?? []).some(isMeaningfulEquipmentRow),
    labour: (dpr.labourBlocks ?? []).length > 0 || (dpr.labour ?? []).some((r: any) => meaningful(r, ["category", "count"])),
    materials: (dpr.materials ?? []).some((r: any) => meaningful(r, ["material", "quantity"]))
      || (dpr.sitePurchases ?? []).some((r: any) => meaningful(r, ["itemDescription", "quantity", "vendor", "amount"])),
  };
  return Object.fromEntries(DPR_SECTIONS.map(section => {
    const issues = readiness.mandatory.filter(issue => issue.section === (section === "activity" ? "activities" : section));
    const state = !present[section] ? "empty" : issues.length ? "incomplete" : "ready";
    return [section, { state, label: state === "empty" ? "Not yet entered" : state === "incomplete" ? "Needs completion" : "Ready", issues }];
  })) as Record<DprSection, DprSectionState>;
}