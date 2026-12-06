import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { hireGroupRequestSchema } from "../shared/schema";
import { validateVendorBillHireAutoSources } from "../server/vendorBillHireAutoSources";

const vendor = "G SANGANNA";
const siteName = "SITE: ALLADURG";
const dates = ["2026-09-17", "2026-09-18", "2026-09-19"];
const vehicles = [
  { id: 91, name: "TIPPER 4983", registrationNumber: "TS15UF 4983" },
  { id: 92, name: "TIPPER 4984", registrationNumber: "TS15UF 4984" },
];

function fixture() {
  const activities = [
    ...vehicles.map(equipment => ({
      source: "equipment_default",
      sourceId: equipment.id,
      equipmentId: equipment.id,
      equipment: { ...equipment, ownership: "hired", vendorName: vendor },
    })),
    ...vehicles.flatMap(equipment => dates.map((businessDate, dateIndex) => ({
      source: "dpr_log",
      sourceId: equipment.id * 100 + dateIndex + 1,
      equipmentId: equipment.id,
      businessDate,
      site: "ALLADURG",
      status: "closed",
      hoursOrKmRun: equipment.id === 91 ? [22, 25, 25][dateIndex] : [25, 25, 75][dateIndex],
    }))),
  ];
  const groups = vehicles.flatMap(equipment => dates.map(date => ({
    id: `hire-pull-${equipment.id}-${date}-10`,
    equipmentId: equipment.id,
    rateCardId: 10,
    periodFrom: date,
    periodTo: date,
    basis: "daily",
    rate: 5000,
    siteName,
    dailyDecisions: [],
  })));
  const lines = groups.map(group => {
    const equipment = vehicles.find(row => row.id === group.equipmentId)!;
    const activity = activities.find(row =>
      row.source === "dpr_log" && row.equipmentId === group.equipmentId && row.businessDate === group.periodFrom)!;
    return {
      source: `auto:hire_group:${group.id}:${activity.sourceId}`,
      sourceType: "dpr_hire_group",
      sourceId: activity.sourceId,
      equipmentId: group.equipmentId,
      date: group.periodFrom,
      description: `Tipper | ${equipment.registrationNumber}`,
      category: "equipment",
      qty: 1,
      unit: "DAYS",
      rate: 5000,
      amount: 5000,
      siteName,
    };
  });
  const dependencies = {
    getHireActivities: async () => activities,
    getRateCards: async () => [{
      id: 10, vendorName: vendor, category: "equipment_hire", itemKey: "EQ_HIRE_TIPPER_DAILY",
      itemLabel: "Tipper daily", unit: "DAYS", hireBasis: "daily", rate: 5000,
      hireDieselScope: "vendor_hlc_norm", hireDieselNorm: 2.5, hireDieselNormUnit: "km/L",
      hireOperatorBata: 250,
    }],
    getHireStatement: async () => null,
    resolveVendorAliases: async () => [vendor],
    getEquipmentVendorMatcher: async (_equipment: any[], _vendorName: string, aliases: string[]) =>
      (equipment: any) => aliases.some(alias => alias.toUpperCase() === String(equipment?.vendorName || "").toUpperCase()),
  };
  return {
    activities, groups, lines, dependencies,
    input: { vendorName: vendor, periodFrom: dates[0], periodTo: dates[2], hireGroups: groups, items: lines },
  };
}

describe("vendor-bill hire auto-source validation", () => {
  it("accepts the six pulled daily hire lines for the matching vendor, dates and site", async () => {
    const data = fixture();
    expect(hireGroupRequestSchema.parse(data.groups[0]).id).toBe(data.groups[0].id);
    await expect(validateVendorBillHireAutoSources(data.input, null, data.dependencies)).resolves.toBeNull();
    expect(data.lines).toHaveLength(6);
  });

  it("uses the equipment identity matcher when the typed owner differs", async () => {
    const data = fixture();
    data.activities[0].equipment.vendorName = "SANGANNA";
    const dependencies = {
      ...data.dependencies,
      getEquipmentVendorMatcher: async (equipment: any[]) => {
        expect(equipment).toHaveLength(2);
        return (row: any) => row.id === 91 || row.vendorName === vendor;
      },
    };
    await expect(validateVendorBillHireAutoSources(data.input, null, dependencies)).resolves.toBeNull();
  });

  it.each([
    ["wrong date", (line: any) => ({ ...line, date: "2026-09-20" })],
    ["wrong site", (line: any) => ({ ...line, siteName: "SITE: SIRUR" })],
    ["wrong amount", (line: any) => ({ ...line, amount: 4999 })],
  ])("refuses a hire line with a %s and identifies the vehicle and date", async (_label, change) => {
    const data = fixture();
    const changedItems = data.lines.map((line, index) => index === 0 ? change(line) : line);
    const message = await validateVendorBillHireAutoSources(
      { ...data.input, items: changedItems },
      null,
      data.dependencies,
    );
    expect(message).toContain("TS15UF 4983");
    expect(message).toContain("2026-");
  });

  it("checks operator-bata against the pulled group's worked dates and rate", async () => {
    const data = fixture();
    const group = {
      id: "hire-pull-91-period-10",
      equipmentId: 91,
      rateCardId: 10,
      periodFrom: dates[0],
      periodTo: dates[2],
      basis: "daily",
      rate: 5000,
      siteName,
      dailyDecisions: [{ date: dates[1], decision: "half_day", reason: "Short shift" }],
    };
    const line = {
      source: `auto:hire_operator_bata:91:${dates[0]}:${dates[2]}`,
      equipmentId: 91,
      date: dates[2],
      category: "equipment",
      description: "Operator bata · TS15UF 4983",
      qty: 2.5,
      unit: "DAYS",
      rate: 250,
      amount: 625,
      siteName,
    };
    await expect(validateVendorBillHireAutoSources({
      ...data.input, hireGroups: [group], items: [line],
    }, null, data.dependencies)).resolves.toBeNull();
  });

  it("leaves material and transport auto items on the existing generic validation path", async () => {
    const data = fixture();
    const routes = fs.readFileSync("server/routes.ts", "utf8");
    const client = fs.readFileSync("client/src/pages/VendorBills.tsx", "utf8");
    expect(await validateVendorBillHireAutoSources({
      ...data.input,
      items: [
        { source: "auto:dpr_material:1", sourceType: "dpr_material", category: "material" },
        { source: "auto:site_material_trip_transport:2", sourceType: "site_material_trip_transport", category: "transport" },
      ],
    }, null, data.dependencies)).toBeNull();
    expect(routes).toContain("storage.getVendorBillAutoItems(");
    expect(routes).toContain("input.items.filter(item => !isHireAutoSource(item))");
    expect(client).toContain('...(group.basis === "monthly" ? {} : { id: group.id })');
  });

  it("accepts a prefixed HSD line without the non-persisted source type", async () => {
    const data = fixture();
    await expect(validateVendorBillHireAutoSources({
      ...data.input,
      items: [{
        source: "auto:hire_hsd_reimbursement:91:2026-09-17",
        equipmentId: 91,
        description: "HSD recovery · TS15UF 4983",
        date: dates[0],
      }],
    }, null, data.dependencies)).resolves.toBeNull();
  });
});
