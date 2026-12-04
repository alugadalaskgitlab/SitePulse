import { describe, expect, it } from "vitest";
import { calculateHireGroup, hireActivityMatchesPulledSite } from "../shared/hireBilling";
import { hireGroupRequestSchema } from "../shared/schema";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { z } from "zod";
import { calculateVendorHlcReimbursement, resolveVendorHlcReimbursementDecision } from "../shared/hireBilling";
import { applyHireRateCardExpectedDiesel, hireRateCardTerms } from "../shared/hireRateCards";

describe("BILL-FLOW-FIX-01 pulled hire evidence", () => {
  it("keeps only the pulled sites, with unchanged unscoped monthly/legacy evidence", () => {
    const activity = { source: "dpr_log" as const, site: "ALLADURG – Edited by Manager" };
    expect(hireActivityMatchesPulledSite(activity, "SITE: ALLADURG")).toBe(true);
    expect(hireActivityMatchesPulledSite(activity, "SITE: OTHER")).toBe(false);
    expect(hireActivityMatchesPulledSite(activity, "SITE: OTHER · SITE: ALLADURG")).toBe(true);
    expect(hireActivityMatchesPulledSite({ source: "plant_usage", site: null }, "PLANT")).toBe(true);
    expect(hireActivityMatchesPulledSite(activity, undefined)).toBe(true);
  });

  it("retains the site label in the existing hire request without a schema migration", () => {
    const parsed = hireGroupRequestSchema.parse({
      equipmentId: 91, periodFrom: "2026-09-18", periodTo: "2026-09-18",
      basis: "daily", rate: 5000, siteName: "SITE: ALLADURG",
    });
    expect(parsed.siteName).toBe("SITE: ALLADURG");
  });

  it.each([
    ["daily", 1, 5000],
    ["hourly", 8, 40000],
    ["trip", 3, 15000],
  ] as const)("calculates a single pulled %s vehicle-day from operational evidence", (basis, quantity, amount) => {
    const result = calculateHireGroup({
      terms: { billingBasis: basis, rate: 5000, hireStartDate: "2026-09-01", dieselResponsibility: "vendor" },
      periodFrom: "2026-09-18", periodTo: "2026-09-18",
      activities: [{
        source: "dpr_log", sourceId: 181, equipmentId: 91, businessDate: "2026-09-18",
        entryType: basis === "trip" ? "trip_based" : basis, status: "closed",
        site: "ALLADURG", hoursOrKmRun: 8, numberOfTrips: 3,
      }],
      tripDecisions: [{ source: "dpr_log", sourceId: 181, selected: true }],
    });
    expect(result.quantity).toBe(quantity);
    expect(result.grossAmount).toBe(amount);
  });

  it.each([false, true])("validates HSD only for pulled days/sites and preserves frozen norms on edit (%s)", async saved => {
    const source = readFileSync("server/routes.ts", "utf8");
    const ast = ts.createSourceFile("routes.ts", source, ts.ScriptTarget.Latest, true);
    let helper = "";
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && node.name.getText(ast) === "prepareVendorHsdDecisionAudit") {
        helper = `const ${node.getText(ast)};`;
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
    expect(helper).toContain("pulledGroups");
    const equipment = { id: 91, ownership: "hired", vendorName: "Agency", hireDieselResponsibility: "vendor_hlc_norm" };
    const card = { id: 10, vendorName: "Agency", category: "equipment_hire", itemKey: "EQ_HIRE_TIPPER_DAILY",
      itemLabel: "Tipper", unit: "DAYS", hireBasis: "daily", rate: 5000,
      hireDieselScope: "vendor_hlc_norm", hireDieselNorm: saved ? 1000 : 4, hireDieselNormUnit: "L/hr" };
    const dependencies = {
      vendorHsdDecisionSchema: z.array(z.any()), db: { select: () => ({ from: () => ({ where: async () => [equipment] }) }) },
      equipmentMasterTable: { id: "id" }, inArray: () => undefined,
      storage: {
        resolveVendorAliases: async () => ["Agency"], getVendorRateCards: async () => [card],
        getHireStatement: async () => ({ calculationSnapshot: { terms: { dieselNorm: 4, dieselNormUnit: "L/hr" } } }),
        getVendorBillHireActivities: async () => [
          { source: "dpr_log", equipmentId: 91, businessDate: "2026-09-18", site: "ALLADURG", hoursOrKmRun: 16, expectedDiesel: 1 },
          { source: "dpr_log", equipmentId: 91, businessDate: "2026-09-18", site: "OTHER", hoursOrKmRun: 99, expectedDiesel: 99 },
          { source: "dpr_log", equipmentId: 91, businessDate: "2026-09-19", site: "ALLADURG", hoursOrKmRun: 99, expectedDiesel: 99 },
          { source: "diesel_rate", sourceId: 1, businessDate: "2026-09-01", rate: 100, qtyPurchased: 1000 },
        ],
      },
      hireActivityMatchesPulledSite, applyHireRateCardExpectedDiesel, hireRateCardTerms,
      calculateVendorHlcReimbursement, resolveVendorHlcReimbursementDecision,
    };
    const prepare = new Function(...Object.keys(dependencies),
      ts.transpileModule(helper, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText +
      "; return prepareVendorHsdDecisionAudit;")(...Object.values(dependencies));
    const audit = await prepare({
      vendorName: "Agency", periodFrom: "2026-09-01", periodTo: "2026-09-30",
      hireGroups: [{ equipmentId: 91, basis: "daily", rateCardId: 10, hireStatementId: saved ? 100 : undefined,
        siteName: "SITE: ALLADURG", periodFrom: "2026-09-18", periodTo: "2026-09-18" }],
      items: [{ sourceType: "hire_hsd_reimbursement", equipmentId: 91, qty: 64, amount: 6400 }],
    }, [{ equipmentId: 91, decision: "accept" }]);
    expect(audit[0]).toMatchObject({ expectedLitres: 64, suggestedAmount: 6400, finalAmount: 6400 });
    expect(audit[0].days).toHaveLength(1);
  });
});
