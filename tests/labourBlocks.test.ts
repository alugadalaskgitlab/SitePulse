import { describe, expect, it } from "vitest";
import {
  canRecordLabourForWorkPlace, combineShiftManpower, combinedLabourTotals, combinedShiftManpowerReviewTotals, duplicateLabourNames,
  labourBlockTotals, labourSectionSummary,
} from "@shared/labourBlocks";
import { validateLabourBlocks } from "../server/labourBlocks";
import { planDprCorrection } from "../server/dprCorrectionPlan";

describe("LABOUR-01 shared labour blocks", () => {
  it("shows day-work labour only for Site and Plant work", () => {
    expect(canRecordLabourForWorkPlace("Site office")).toBe(true);
    expect(canRecordLabourForWorkPlace("Plant")).toBe(true);
    expect(canRecordLabourForWorkPlace("Plant office")).toBe(false);
    expect(canRecordLabourForWorkPlace("Head office")).toBe(false);
  });

  it("calculates headcount, gender totals, man-days, and section summary", () => {
    const blocks = [{
      kind: "contractor" as const,
      contractorName: "RAMAIAH GANG",
      workDone: "Plant cleaning",
      workers: [
        { name: "Worker One", gender: "M" as const, dayType: "full_day" as const },
        { name: "Worker Two", gender: "F" as const, dayType: "half_day" as const },
        { name: "Worker Three", gender: "M" as const, dayType: "four_hours" as const },
        { name: "Worker Four", gender: "F" as const, dayType: "two_hours" as const },
      ],
    }];
    expect(labourBlockTotals(blocks[0])).toEqual({ count: 4, men: 2, women: 2, manDays: 2.25 });
    expect(labourSectionSummary(blocks)).toBe("Labour: RAMAIAH GANG gang 4 · Total 4 · 2.25 man-days");
    expect(duplicateLabourNames(blocks)).toEqual([]);
    expect(duplicateLabourNames([...blocks, { ...blocks[0], workers: [blocks[0].workers[0]] }]))
      .toEqual(["WORKER ONE"]);
  });

  it("requires a contractor or group name but accepts newly typed worker names", () => {
    expect(() => validateLabourBlocks([{
      kind: "contractor", contractorName: "", workDone: "Cleaning",
      workers: [{ name: "New worker", gender: "M", dayType: "full_day" }],
    }])).toThrow("Contractor name is required.");
    expect(() => validateLabourBlocks([{
      kind: "individual", groupForBilling: true, groupName: "", workDone: "Cleaning",
      workers: [{ name: "New worker", gender: "F", dayType: "two_hours" }],
    }])).toThrow("Group name is required.");
    expect(validateLabourBlocks([{
      kind: "individual", workDone: "Cleaning",
      workers: [{ name: "New worker", gender: "F", dayType: "two_hours" }],
    }])).toMatchObject([{ workers: [{ name: "NEW WORKER", gender: "F", dayType: "two_hours" }] }]);
  });

  it("adds legacy counts and new block workers without losing the block man-days", () => {
    expect(combinedLabourTotals([5, "2"], [
      { kind: "individual", workDone: "Cleaning", workers: [
        { name: "New Worker", gender: "M", dayType: "half_day" },
        { name: "Another Worker", gender: "F", dayType: "two_hours" },
      ] },
    ])).toEqual({ legacyCount: 7, blockCount: 2, totalCount: 9, manDays: 0.75 });
  });

  it("adds new shift workers once beside legacy manpower and retains known man-days", () => {
    const result = combineShiftManpower([{
      name: "Older worker", contractorName: "ACME", category: "Skilled", gender: "M",
    }], [{
      kind: "contractor", contractorName: "ACME", workDone: "Plant cleaning",
      workers: [{ name: "New worker", gender: "F", dayType: "half_day" }],
    }]);
    expect(result.manpower).toHaveLength(2);
    expect(result.manpowerByContractor.reduce((total, row) => total + row.count, 0)).toBe(2);
    expect(result.manpowerByContractor.reduce((total, row) => total + row.manDays, 0)).toBe(0.5);
  });

  it("includes new shift entries beside legacy review rows without duplicating names", () => {
    expect(combinedShiftManpowerReviewTotals(
      [{ name: "RAJU", count: 2 }],
      [{ workerName: "raju" }, { workerName: "SITA" }],
    )).toEqual({ workers: 2, legacyItems: 2, newItems: 2, items: 4 });
  });

  it("routes finalized-DPR labour-block edits through the existing approval correction plan", () => {
    const saved: any = {
      id: 42, dprStatus: "submitted", isSuperseded: false, isDeleted: false, isCancelled: false,
      workType: "road", date: "2026-10-14", site: "SITE", engineer: "ENGINEER", remarks: null,
      boqProjectId: null, engineerPersonnelId: null, progress: [], equipment: [], labour: [],
      materials: [], sitePurchases: [], siteActivities: [], structureItems: [],
      correctionCutFillLinks: [], correctionCutFillSourceLinks: [],
      labourBlocks: [{
        id: 5, kind: "contractor", contractorName: "GANG", workDone: "CLEANING",
        groupForBilling: false, groupName: null,
        workers: [{ id: 8, name: "RAVI", gender: "M", dayType: "full_day" }],
      }],
    };
    const form = {
      header: { date: saved.date, site: saved.site, engineer: saved.engineer, engineerPersonnelId: null, remarks: null, boqProjectId: null },
      workType: "road", progress: [], equipment: [], labour: [], materials: [], sitePurchases: [],
      siteActivities: [], structureItems: [],
      labourBlocks: [...saved.labourBlocks, {
        kind: "individual", groupForBilling: true, groupName: "THANDA GROUP", workDone: "CLEANING",
        workers: [{ name: "SITA", gender: "F", dayType: "half_day" }],
      }],
    };
    const plan = planDprCorrection(saved, form);
    expect(plan.blocked).toEqual([]);
    expect(plan.requiresApproval).toBe(true);
    expect(plan.changes).toContainEqual(expect.objectContaining({
      section: "labourBlocks", field: "block", requiresApproval: true,
    }));
    expect(plan.patches.labourBlocks[0].values.blocks).toHaveLength(2);
  });
});
