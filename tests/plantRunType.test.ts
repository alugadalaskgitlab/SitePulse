import { describe, expect, it } from "vitest";
import { upsertPlantShiftLogSchema } from "../shared/schema";
import {
  plantRunHours,
  plantRunReportLine,
  tankKindsForPlantRun,
} from "../shared/plantRunType";

describe("plant log run types", () => {
  it("defaults existing-style inputs to Production and accepts only supported run types", () => {
    const parsed = upsertPlantShiftLogSchema.parse({ date: "2026-11-30" });
    expect(parsed.runType).toBe("production");
    expect(parsed.burnerLit).toBe(false);
    expect(parsed.sectionsRun).toEqual([]);
    expect(parsed.labourBlocks).toBeUndefined();
    expect(() => upsertPlantShiftLogSchema.parse({ date: "2026-11-30", runType: "test" })).toThrow();
  });

  it("accepts the shared labour blocks without defaulting omitted blocks to an empty replacement", () => {
    const parsed = upsertPlantShiftLogSchema.parse({
      date: "2026-11-30",
      labourBlocks: [{
        kind: "individual", workDone: "Plant cleaning",
        workers: [{ name: "New worker", gender: "F", dayType: "half_day" }],
      }],
    });
    expect(parsed.labourBlocks).toMatchObject([{
      kind: "individual", workDone: "Plant cleaning",
      workers: [{ name: "New worker", gender: "F", dayType: "half_day" }],
    }]);
  });

  it("asks for bitumen and LDO in Production, and LDO only for a lit non-production run", () => {
    expect(tankKindsForPlantRun("production", false)).toEqual(["bitumen", "ldo"]);
    expect(tankKindsForPlantRun("trial", false)).toEqual([]);
    expect(tankKindsForPlantRun("maintenance", false)).toEqual([]);
    expect(tankKindsForPlantRun("maintenance", true)).toEqual(["ldo"]);
  });

  it("calculates overnight run hours and produces separate non-production report lines", () => {
    expect(plantRunHours("22:30", "01:00")).toBe(2.5);
    expect(plantRunHours("09:00", "17:30")).toBe(8.5);
    expect(plantRunHours("09:00", null)).toBeNull();
    expect(plantRunReportLine({
      runType: "trial", hours: 2.5, sections: ["Dryer drum", "Burner"], burnerLit: true, ldoUsedLitres: 420,
    })).toBe("Trial run — 2.5 hours, sections Dryer drum, Burner · LDO used (no production): 420 L");
    expect(plantRunReportLine({
      runType: "maintenance", hours: 1, sections: [], burnerLit: false, ldoUsedLitres: null,
    })).toBe("Maintenance run — 1 hour");
    expect(plantRunReportLine({
      runType: "production", hours: 1, sections: [], burnerLit: false, ldoUsedLitres: null,
    })).toBeNull();
  });
});
