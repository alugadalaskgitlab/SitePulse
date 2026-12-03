import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import {
  boqProgressQty,
  calculateDprQuantity,
  calculateLengthFromChainage,
} from "../shared/dprGeometry";

const readSource = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

describe("focused DPR restoration", () => {
  it("derives physical length and quantity and converts BOQ credit exactly once", () => {
    const length = calculateLengthFromChainage("1.850", "2.100");
    expect(length).toBe(250);

    const physicalQty = calculateDprQuantity(length, 3.1, null, {
      unit: "HA",
      dprMeasurementMethod: "SQM_formula",
      dprConversionFactor: 0.0001,
    });
    expect(physicalQty).toBe(775);
    expect(boqProgressQty(physicalQty, { dprConversionFactor: 0.0001 })).toBeCloseTo(0.0775, 8);

    expect(calculateLengthFromChainage("1.850", "")).toBeNull();
    expect(calculateLengthFromChainage("bad", "2.100")).toBeNull();
  });

  it("keeps length read-only, removes the reconciliation prompt, and keeps compact DPR equipment details deliberate", async () => {
    const [siteEntry, siteEdit, guided, compact] = await Promise.all([
      readSource("client/src/pages/SiteEntry.tsx"),
      readSource("client/src/pages/SiteEdit.tsx"),
      readSource("client/src/pages/GuidedDpr.tsx"),
      readSource("client/src/components/DprEquipmentCompact.tsx"),
    ]);

    for (const source of [siteEntry, siteEdit, guided]) {
      expect(source).not.toContain("Chainage changed — recalculated length");
    }
    // The shared card owns deliberate expansion. The mutually exclusive
    // populated/placeholder branches each instantiate that same editor once.
    expect(compact).toContain("sectionPresentation ? false : index === 0 || !rowLooksComplete");
    expect(siteEntry).toContain('{(!sectionEditor || sectionEditor.section === "equipment") && (');
    expect(siteEntry.match(/compactEquipment\(action, prompt, dismiss\)/g)).toHaveLength(1);
    expect(siteEntry.match(/compactEquipment\(null, null, dismiss\)/g)).toHaveLength(1);
    expect(siteEntry).toMatch(/const compactEquipment = \([^]*?\) => <DprEquipmentCompact\b(?:(?!\/>;)[\s\S])*?\bsectionPresentation\b/);
    for (const source of [siteEdit, guided]) {
      expect(source).not.toContain("Equipment setup and additional usage details");
      expect(source).toContain("<DprEquipmentCompact");
    }
    expect(siteEdit).toContain("hideIdentity");
    expect(guided).not.toContain("hideIdentity");
    expect(siteEntry).toMatch(/data-testid=\{`input-progress-length-\$\{idx\}`\}[\s\S]{0,500}?\/>/);
    expect(siteEntry).toMatch(/<Input[\s\S]{0,350}?readOnly[\s\S]{0,350}?data-testid=\{`input-progress-length-\$\{idx\}`\}/);
    expect(siteEdit).toContain("readOnly={!canOverrideGeometry}");
    expect(siteEdit).toContain("data-testid={`input-length-${idx}`}");
  });

  it("preserves equipment fallback identity while exposing child allocations and labour BOQ links", async () => {
    const [siteEdit, allocationEditor] = await Promise.all([
      readSource("client/src/pages/SiteEdit.tsx"),
      readSource("client/src/components/EquipmentActivityAllocationEditor.tsx"),
    ]);
    const hydration = siteEdit.slice(
      siteEdit.indexOf("function mapDprToFormState"),
      siteEdit.indexOf("export default function"),
    );

    expect(hydration).toContain("boqItemId: e.boqItemId ?? null");
    expect(hydration).toContain("structureId: e.structureId ?? null");
    expect(hydration).toContain("activitySegments:");
    expect(hydration).toContain("activityAllocations:");
    expect(hydration).toContain("boqItems:");
    expect(hydration).toContain("boqItemId: l.boqItemId ?? null");
    expect(hydration).toContain("structureId: l.structureId ?? null");
    expect(siteEdit).toContain("<DprEquipmentCompact");
    expect(allocationEditor).toContain("Select BOQ item");
    expect(siteEdit).toContain("Earlier labour entries · read-only");
    expect(siteEdit).toContain("<LabourBlocksSection");
    expect(siteEdit).not.toContain("select-labour-boqitem-${idx}");
    expect(await readSource("client/src/components/ResourceWorkItemSelect.tsx")).toContain("<SelectItem value=\"none\">No work item</SelectItem>");
  });

  it("keeps exact arrangement and trip context on existing DPR paths", async () => {
    const [guided, siteEdit, tripPanel] = await Promise.all([
      readSource("client/src/pages/GuidedDpr.tsx"),
      readSource("client/src/pages/SiteEdit.tsx"),
      readSource("client/src/components/DprDayTripsPanel.tsx"),
    ]);

    expect(guided).toContain("earthworkArrangementId: p.earthworkArrangementId ?? null");
    expect(siteEdit).toContain("earthworkArrangementId: p.earthworkArrangementId ?? null");
    expect(siteEdit).toContain("<DprDayTripsPanel siteName={header.site} date={header.date}");
    expect(tripPanel).toContain("t.earthworkArrangementId != null");
    expect(tripPanel).toContain("t.boqItemId != null");
  });
});