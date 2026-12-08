import { describe, expect, it } from "vitest";
import { countRecordedTripsByDate, normalizeEquipmentRegistration } from "../shared/vendorBillRecordedTrips";

describe("recorded trips for saved hire bills", () => {
  it("matches by equipment ID or normalized registration and counts each record once", () => {
    const records = [
      { id: 1, date: "2026-09-18", equipmentId: 70, registrationNumber: "TS15UF 4470", source: "site_material_trips" as const },
      { id: 1, date: "2026-09-18", equipmentId: 70, registrationNumber: "TS15UF 4470", source: "site_material_trips" as const },
      { id: 2, date: "2026-09-18", equipmentId: null, registrationNumber: "TS15UF4470", source: "site_material_trips" as const },
      { id: 3, date: "2026-09-18", equipmentId: null, registrationNumber: "ts15uf-4470", source: "site_material_trips" as const },
      { id: 4, date: "2026-09-18", equipmentId: 70, registrationNumber: "OTHER", source: "truck_dispatches" as const },
      { id: 5, date: "2026-09-18", equipmentId: null, registrationNumber: " TS15UF-4470 ", source: "truck_dispatches" as const },
      { id: 6, date: "2026-09-18", equipmentId: null, registrationNumber: "OTHER", source: "truck_dispatches" as const },
      { id: 7, date: "2026-09-17", equipmentId: 70, registrationNumber: "TS15UF4470", source: "site_material_trips" as const },
      { id: 8, date: "2026-09-20", equipmentId: 70, registrationNumber: "TS15UF4470", source: "truck_dispatches" as const },
    ];

    expect(normalizeEquipmentRegistration("TS15UF 4470")).toBe("TS15UF4470");
    expect(normalizeEquipmentRegistration("ts15uf-4470")).toBe("TS15UF4470");
    expect(countRecordedTripsByDate(records, 70, "TS15UF4470", "2026-09-18", "2026-09-19"))
      .toEqual({ "2026-09-18": 5 });
  });
});
