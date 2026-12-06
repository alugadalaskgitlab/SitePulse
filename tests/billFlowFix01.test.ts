import { describe, expect, it } from "vitest";
import { calculateHireGroup, hireActivityMatchesPulledSite } from "../shared/hireBilling";
import { hireGroupRequestSchema } from "../shared/schema";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { z } from "zod";
import { calculateVendorHlcReimbursement, resolveVendorHlcReimbursementDecision } from "../shared/hireBilling";
import { applyHireRateCardExpectedDiesel, hireRateCardTerms } from "../shared/hireRateCards";

function extractHsdAuditHelper(dependencies: Record<string, unknown>) {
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
  expect(helper).toContain("prepareVendorHsdDecisionAudit");
  return new Function(...Object.keys(dependencies),
    ts.transpileModule(helper, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText +
    "; return prepareVendorHsdDecisionAudit;")(...Object.values(dependencies));
}

const vendorHsdDailyDecisionSchema = z.array(z.object({
  equipmentId: z.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  decision: z.enum(["accept", "edit", "ignore"]),
  usage: z.number().finite().nonnegative().optional(),
  reason: z.string().max(500).optional(),
  restored: z.boolean().optional(),
})).max(1000);

const siteMatches = (lineSite: unknown, groupSite: unknown) => {
  const clean = (value: unknown) => String(value || "").replace(/^SITE\s*:\s*/i, "").trim().toUpperCase();
  return clean(lineSite) !== "" && clean(lineSite) === clean(groupSite);
};

function gSangannaDailyFixture() {
  const dates = ["2026-09-17", "2026-09-18", "2026-09-19"];
  const equipment = [
    { id: 91, name: "TIPPER 4983", registrationNumber: "TS15UF 4983", ownership: "hired", vendorName: "G SANGANNA", hireDieselResponsibility: "hlc" },
    { id: 92, name: "TIPPER 4984", registrationNumber: "TS15UF 4984", ownership: "hired", vendorName: "G SANGANNA", hireDieselResponsibility: "hlc" },
  ];
  const runs = new Map<number, number[]>([[91, [22, 25, 25]], [92, [25, 25, 75]]]);
  const purchases = [
    { source: "diesel_rate", sourceId: 201, businessDate: "2026-09-16", date: "2026-09-16", rate: 104.61, qtyPurchased: 500 },
    { source: "diesel_rate", sourceId: 202, businessDate: "2026-09-18", date: "2026-09-18", rate: 190, qtyPurchased: 500 },
    { source: "diesel_rate", sourceId: 203, businessDate: "2026-09-19", date: "2026-09-19", rate: 186.7253, qtyPurchased: 500 },
  ];
  const activities = [
    ...equipment.flatMap(vehicle => dates.map((date, index) => ({
      source: "dpr_log", sourceId: index + vehicle.id, equipmentId: vehicle.id,
      businessDate: date, site: "ALLADURG", hoursOrKmRun: runs.get(vehicle.id)![index],
    }))),
    ...purchases,
  ];
  const groups = equipment.map(vehicle => ({
    id: `group-${vehicle.id}`, equipmentId: vehicle.id, basis: "daily", rate: 5000,
    rateCardId: 91, siteName: "SITE: ALLADURG", periodFrom: dates[0], periodTo: dates[2],
  }));
  const rateForDate = (date: string) => date === dates[0] ? 104.61 : date === dates[1] ? 190 : 186.7253;
  const lines = equipment.flatMap(vehicle => dates.map((date, index) => {
    const litres = Math.round((runs.get(vehicle.id)![index] / 2.5 + Number.EPSILON) * 100) / 100;
    const rate = rateForDate(date);
    return {
      date, category: "equipment", description: `Diesel reimbursement · ${vehicle.registrationNumber}`,
      qty: litres, unit: "L", rate,
      amount: Math.round((litres * rate + Number.EPSILON) * 100) / 100,
      source: `auto:hire_hsd_reimbursement:group-${vehicle.id}:${date}`,
      sourceId: vehicle.id, equipmentId: vehicle.id,
      siteName: "SITE: ALLADURG",
    };
  }));
  const decisions = equipment.flatMap(vehicle => dates.map(date => ({
    equipmentId: vehicle.id, date, decision: "accept" as const,
  })));
  const card = {
    id: 91, vendorName: "G SANGANNA", category: "equipment_hire",
    itemKey: "EQ_HIRE_TIPPER_DAILY", itemLabel: "Tipper · daily",
    unit: "DAYS", rate: 5000, hireBasis: "daily",
    hireDieselScope: "vendor_hlc_norm", hireDieselNorm: 2.5, hireDieselNormUnit: "km/L",
  };
  const dependencies = {
    z,
    vendorHsdDecisionSchema: z.array(z.object({
      equipmentId: z.number().int().positive(), decision: z.enum(["accept", "edit", "ignore"]),
      finalAmount: z.number().finite().nonnegative().optional(), remarks: z.string().max(500).optional(),
    })).max(100),
    vendorHsdDailyDecisionSchema,
    db: { select: () => ({ from: () => ({ where: async () => equipment }) }) },
    equipmentMasterTable: { id: "id" }, drizzleInArray: () => undefined,
    isVendorHsdReimbursementLine: (item: any) =>
      String(item?.source || "").toLowerCase().startsWith("auto:hire_hsd_reimbursement:"),
    hsdLineMatchesPulledSite: siteMatches,
    storage: {
      resolveVendorAliases: async () => ["G SANGANNA"],
      getVendorRateCards: async () => [card],
      getHireStatement: async () => null,
      getVendorBillHireActivities: async () => activities,
    },
    hireActivityMatchesPulledSite,
    vendorBillItemMatchesSite: siteMatches,
    applyHireRateCardExpectedDiesel, hireRateCardTerms,
    calculateVendorHlcReimbursement, resolveVendorHlcReimbursementDecision,
  };
  return {
    prepare: extractHsdAuditHelper(dependencies),
    input: {
      vendorName: "G SANGANNA", periodFrom: dates[0], periodTo: dates[2],
      hireGroups: groups, items: lines,
    },
    equipment, dates, runs, lines, decisions,
  };
}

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
    const equipment = { id: 91, ownership: "hired", vendorName: "Agency", hireDieselResponsibility: "vendor_hlc_norm" };
    const card = { id: 10, vendorName: "Agency", category: "equipment_hire", itemKey: "EQ_HIRE_TIPPER_DAILY",
      itemLabel: "Tipper", unit: "DAYS", hireBasis: "daily", rate: 5000,
      hireDieselScope: "vendor_hlc_norm", hireDieselNorm: saved ? 1000 : 4, hireDieselNormUnit: "L/hr" };
    const dependencies = {
      z,
      vendorHsdDecisionSchema: z.array(z.any()), db: { select: () => ({ from: () => ({ where: async () => [equipment] }) }) },
      vendorHsdDailyDecisionSchema,
      equipmentMasterTable: { id: "id" }, drizzleInArray: () => undefined,
      isVendorHsdReimbursementLine: (item: any) =>
        String(item?.source || "").toLowerCase().startsWith("auto:hire_hsd_reimbursement:"),
      hsdLineMatchesPulledSite: siteMatches,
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
      vendorBillItemMatchesSite: siteMatches,
      calculateVendorHlcReimbursement, resolveVendorHlcReimbursementDecision,
    };
    const prepare = extractHsdAuditHelper(dependencies);
    const audit = await prepare({
      vendorName: "Agency", periodFrom: "2026-09-01", periodTo: "2026-09-30",
      hireGroups: [{ equipmentId: 91, basis: "daily", rateCardId: 10, hireStatementId: saved ? 100 : undefined,
        siteName: "SITE: ALLADURG", periodFrom: "2026-09-18", periodTo: "2026-09-18" }],
      items: [{ source: "auto:hire_hsd_reimbursement:group-91:2026-09-18", equipmentId: 91, qty: 64, amount: 6400 }],
    }, [{ equipmentId: 91, decision: "accept" }]);
    expect(audit[0]).toMatchObject({ expectedLitres: 64, suggestedAmount: 6400, finalAmount: 6400 });
    expect(audit[0].days).toHaveLength(1);
  });

  it("accepts six per-day lines using the pulled rate-card scope, not Equipment Master diesel settings", async () => {
    const fixture = gSangannaDailyFixture();
    const audit = await fixture.prepare(fixture.input, fixture.decisions);
    expect(fixture.input.items).toHaveLength(6);
    expect(audit).toHaveLength(6);
    expect(audit.map((entry: any) => [entry.equipmentId, entry.date, entry.expectedLitres, entry.finalAmount])).toEqual([
      [91, "2026-09-17", 8.8, 920.57],
      [91, "2026-09-18", 10, 1900],
      [91, "2026-09-19", 10, 1867.25],
      [92, "2026-09-17", 10, 1046.1],
      [92, "2026-09-18", 10, 1900],
      [92, "2026-09-19", 30, 5601.76],
    ]);
  });

  it("saves an edited day's original and corrected usage and records ignore/restore", async () => {
    const fixture = gSangannaDailyFixture();
    const editIndex = fixture.lines.findIndex(line => line.equipmentId === 91 && line.date === "2026-09-17");
    fixture.lines[editIndex] = { ...fixture.lines[editIndex], qty: 10, amount: 1046.1 };
    const editDecisions = fixture.decisions.map(decision =>
      decision.equipmentId === 91 && decision.date === "2026-09-17"
        ? { ...decision, decision: "edit" as const, usage: 25, reason: "Verified odometer" }
        : decision);
    expect(vendorHsdDailyDecisionSchema.parse(editDecisions)[0]).toMatchObject({ decision: "edit", usage: 25 });
    const editAudit = await fixture.prepare({ ...fixture.input, items: fixture.lines }, editDecisions);
    expect(editAudit.find((entry: any) => entry.equipmentId === 91 && entry.date === "2026-09-17"))
      .toMatchObject({ originalUsage: 22, usage: 25, editedUsage: 25, reason: "Verified odometer", finalAmount: 1046.1 });

    const ignoreFixture = gSangannaDailyFixture();
    const ignoredLines = ignoreFixture.lines.filter(line => !(line.equipmentId === 92 && line.date === "2026-09-17"));
    const ignoredDecisions = ignoreFixture.decisions.map(decision =>
      decision.equipmentId === 92 && decision.date === "2026-09-17"
        ? { ...decision, decision: "ignore" as const }
        : decision);
    const ignoredAudit = await ignoreFixture.prepare({ ...ignoreFixture.input, items: ignoredLines }, ignoredDecisions);
    expect(ignoredAudit.find((entry: any) => entry.equipmentId === 92 && entry.date === "2026-09-17"))
      .toMatchObject({ decision: "ignore", ignored: true, finalAmount: 0 });

    const restoredDecisions = ignoreFixture.decisions.map(decision =>
      decision.equipmentId === 92 && decision.date === "2026-09-17"
        ? { ...decision, restored: true }
        : decision);
    const restoredAudit = await ignoreFixture.prepare(ignoreFixture.input, restoredDecisions);
    expect(restoredAudit.find((entry: any) => entry.equipmentId === 92 && entry.date === "2026-09-17"))
      .toMatchObject({ decision: "accept", ignored: false, restored: true, finalAmount: 1046.1 });
  });

  it.each([
    ["litres", (line: any) => ({ ...line, qty: line.qty + 1 })],
    ["amount", (line: any) => ({ ...line, amount: line.amount + 1 })],
  ])("rejects tampered per-day %s with vehicle and date", async (_field, tamper) => {
    const fixture = gSangannaDailyFixture();
    const changed = fixture.lines.map((line, index) => index === 0 ? tamper(line) : line);
    await expect(fixture.prepare({ ...fixture.input, items: changed }, fixture.decisions))
      .rejects.toThrow("HSD reimbursement for TS15UF 4983 on 2026-09-17");
  });

  it("allows an unchanged existing per-machine HSD line to be re-saved without a decision", async () => {
    const fixture = gSangannaDailyFixture();
    const oldLine = {
      source: "auto:hire_hsd_reimbursement:91",
      date: "2026-09-17", equipmentId: 91, qty: 8.8, rate: 104.61, amount: 920.57,
    };
    await expect(fixture.prepare({ ...fixture.input, items: [oldLine] }, undefined, [oldLine])).resolves.toEqual([]);
  });
});
