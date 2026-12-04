import { describe, expect, it } from "vitest";
import {
  hireRateCardItemKey,
  applyHireRateCardExpectedDiesel,
  hireRateCardTerms,
  matchEquipmentHireRateCard,
  normalizeHireEquipmentType,
  usualHireDieselNormUnit,
} from "../shared/hireRateCards";

const card = (patch: Record<string, unknown> = {}) => ({
  id: 1,
  vendorName: "Road Haulage",
  category: "equipment_hire",
  itemKey: "EQ_HIRE_TIPPER_DAILY",
  itemLabel: "Tipper · Daily",
  unit: "DAYS",
  rate: 5000,
  hireBasis: "daily",
  ...patch,
});

describe("equipment hire rate cards", () => {
  it("builds a stable type-and-basis key and classifies usual norm units", () => {
    expect(normalizeHireEquipmentType("Road Roller")).toBe("ROAD_ROLLER");
    expect(hireRateCardItemKey("Road Roller", "hourly")).toBe("EQ_HIRE_ROAD_ROLLER_HOURLY");
    expect(usualHireDieselNormUnit("Tipper")).toBe("km/L");
    expect(usualHireDieselNormUnit("Excavator")).toBe("L/hr");
  });

  it("matches exact vendor first and supports a single alias-matched card", () => {
    expect(matchEquipmentHireRateCard([
      card({ id: 2, vendorName: "Road Haulage", rate: 5500 }),
      card({ id: 3, vendorName: "Road Haulage Old Name", rate: 6000 }),
    ], "Road Haulage", "Tipper", "daily").card?.id).toBe(2);
    expect(matchEquipmentHireRateCard([
      card({ vendorName: "Road Haulage Old Name" }),
    ], "Road Haulage", "Tipper", "daily").card?.id).toBe(1);
  });

  it("does not guess a basis when several cards match an unset Master basis", () => {
    const result = matchEquipmentHireRateCard([
      card(),
      card({ id: 2, itemKey: "EQ_HIRE_TIPPER_TRIP", unit: "TRIPS", hireBasis: "trip" }),
    ], "Road Haulage", "Tipper");
    expect(result.card).toBeUndefined();
    expect(result.ambiguous).toBe(true);
  });

  it("freezes card terms and calculates expected diesel from the selected norm unit", () => {
    const terms = hireRateCardTerms(card({
      hireDieselScope: "vendor_hlc_norm",
      hireDieselNorm: 2.5,
      hireDieselNormUnit: "km/L",
      hireOperatorBata: 300,
    }), "Owner", new Date("2026-11-30T04:53:00.000Z"));
    expect(terms).toMatchObject({
      billingBasis: "daily",
      rate: 5000,
      dieselResponsibility: "vendor_hlc_norm",
      dieselNorm: 2.5,
      dieselNormUnit: "km/L",
      operatorBata: 300,
      rateCardId: 1,
      appliedBy: "Owner",
      appliedAt: "2026-11-30T04:53:00.000Z",
    });
    expect(applyHireRateCardExpectedDiesel([
      { equipmentId: 1, hoursOrKmRun: 60 },
    ], terms)).toEqual([
      { equipmentId: 1, hoursOrKmRun: 60, expectedDiesel: 24, expectedDieselAvailable: true },
    ]);
  });
});
