import { describe, expect, it } from "vitest";
import { availableOtherBillItems, buildHireActivityDays, calculateEquipmentHireFinancials, calculateEquipmentHireFinancialsLegacy, calculateHireBilling, calculateHireDieselPricing, calculateHireGroup, calculateVendorHlcReimbursement, duplicateBillItemPayload, getHireReviewGaps, isEquipmentHireBillEligible, materialTripsCoveredByBilledHire, mergeOtherBillItems, normalizeHireActivities, planHireRegisterRows, rawAutoItemCoveredByHireGroup, resolveVendorHlcReimbursementDecision, uniqueDuplicateBillMatches } from "../shared/hireBilling";
import { computeEquipmentUsage } from "../shared/equipmentUsage";

describe("hire billing calculator", () => {
  it("prices vendor-filled HSD at the latest prior rate, lists no-run dates and requires an explicit decision", () => {
    const suggestion = calculateVendorHlcReimbursement([
      { source: "dpr_log", sourceId: 1, equipmentId: 7, businessDate: "2026-09-01", equipmentName: "TIPPER TS15UF7763", hoursOrKmRun: 67, expectedDiesel: 26.8, expectedDieselAvailable: true },
      { source: "dpr_log", sourceId: 2, equipmentId: 7, businessDate: "2026-09-02", equipmentName: "TIPPER TS15UF7763", hoursOrKmRun: 25, expectedDiesel: 10, expectedDieselAvailable: true },
      { source: "dpr_log", sourceId: 3, equipmentId: 7, businessDate: "2026-09-03", equipmentName: "TIPPER TS15UF7763", hoursOrKmRun: 0, expectedDiesel: 0, expectedDieselAvailable: true },
    ], [
      { id: 1, date: "2026-08-31", rate: 90, qtyPurchased: 100 },
      { id: 2, date: "2026-09-02", rate: 100, qtyPurchased: 100 },
    ], "2026-09-01", "2026-09-03");
    expect(suggestion.days).toEqual([
      expect.objectContaining({ date: "2026-09-01", expectedDiesel: 26.8, rate: 90, rateDate: "2026-08-31", amount: 2412 }),
      expect.objectContaining({ date: "2026-09-02", expectedDiesel: 10, rate: 100, rateDate: "2026-09-02", amount: 1000 }),
      expect.objectContaining({ date: "2026-09-03", noRun: true }),
    ]);
    expect(suggestion).toMatchObject({ expectedDiesel: 36.8, suggestedAmount: 3412, noRunDates: ["2026-09-03"], canAccept: true });
    expect(resolveVendorHlcReimbursementDecision(suggestion, undefined)).toEqual({ amount: 0 });
    expect(resolveVendorHlcReimbursementDecision(suggestion, { decision: "accept" })).toEqual({ amount: 3412 });
    expect(resolveVendorHlcReimbursementDecision(suggestion, { decision: "edit", finalAmount: 3300 })).toMatchObject({ amount: 0, error: expect.any(String) });
    expect(resolveVendorHlcReimbursementDecision(suggestion, { decision: "edit", finalAmount: 3300, remarks: "AGREED BY OWNER" })).toEqual({ amount: 3300 });
    expect(resolveVendorHlcReimbursementDecision(suggestion, { decision: "ignore" })).toEqual({ amount: 0 });
  });
  it("never applies an HLC stock-recovery decision to vendor-filled-at-norm equipment", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "daily", rate: 5000, hireStartDate: "2026-09-01", dieselResponsibility: "vendor_hlc_norm" },
      periodFrom: "2026-09-01", periodTo: "2026-09-01",
      activities: [{ source: "dpr_log", sourceId: 1, equipmentId: 91, businessDate: "2026-09-01", hoursOrKmRun: 67, expectedDiesel: 26.8, expectedDieselAvailable: true }],
      dieselPurchases: [{ id: 1, date: "2026-08-31", rate: 100, qtyPurchased: 500 }],
      dieselRecovery: { decision: "accept" },
    });
    expect(result.diesel).toMatchObject({ finalRecoveryAmount: 0, recoveryDecision: undefined });
  });
  it("projects duplicate checks using the existing endpoint contract", () => {
    expect(duplicateBillItemPayload({
      date: "2026-07-21",
      equipmentId: 7,
      description: "ROLLER",
      category: "equipment",
      siteName: "",
    })).toEqual({
      date: "2026-07-21",
      equipmentId: 7,
      description: "ROLLER",
      category: "equipment",
      siteName: null,
    });
  });

  it("counts one duplicate per candidate when a source item matches multiple bills", () => {
    const matches = [
      { index: 1, billNo: "VB-1", billStatus: "approved" },
      { index: 1, billNo: "VB-2", billStatus: "paid" },
      { index: 3, billNo: "VB-3", billStatus: "verified" },
    ];
    expect(uniqueDuplicateBillMatches(matches)).toEqual([matches[0], matches[2]]);
  });

  it("appends Pull Other Items without replacing hire-group or manual lines", () => {
    const existing = [
      { source: "hire_group", sourceId: "group:7", date: "2026-07-19", description: "TRACTOR DOZER MONTHLY HIRE" },
      { source: "manual", date: "2026-07-20", description: "MANUAL ADJUSTMENT" },
    ];
    const candidates = [
      { source: "auto", sourceId: "material:1", date: "2026-07-21", category: "material", description: "AGGREGATE" },
      { source: "auto", sourceId: "trip:2", date: "2026-07-22", category: "transport", description: "TRUCK TRIP" },
    ];

    const available = availableOtherBillItems(candidates, existing, []);
    expect(available).toHaveLength(2);
    expect(mergeOtherBillItems(existing, available)).toEqual([...existing, ...candidates]);
  });

  it("suppresses same-day material trips while a matching vendor hire row is billed", () => {
    const trip = {
      source: "auto:site_material_trip_transport:31", sourceType: "site_material_trip_transport",
      sourceId: 31, category: "transport", date: "2026-09-02", qty: 3,
      vehicleNumber: "TG-15 UF 7763", vendorName: "Haul Vendor",
    };
    const hiredLine = {
      source: "auto:dpr_equipment:15", sourceId: 15, category: "equipment",
      date: "2026-09-02", equipmentId: 7, vehicleNumber: "TS 15 UF 7763", vendorName: "Haul Vendor",
    };
    expect(materialTripsCoveredByBilledHire([trip], [hiredLine])).toEqual([{ item: trip, count: 3 }]);
    expect(availableOtherBillItems([trip], [hiredLine], [])).toEqual([]);
    expect(availableOtherBillItems([trip], [], [])).toEqual([trip]);
    expect(materialTripsCoveredByBilledHire([trip], [{
      ...hiredLine,
      source: "auto:hire_hsd_reimbursement:group-7:2026-09-02",
    }])).toEqual([]);
    expect(materialTripsCoveredByBilledHire([trip], [{ ...hiredLine, vendorName: "Different Vendor" }])).toEqual([]);
  });

  it("uses identical pull eligibility for count and insertion and ignores repeated pulls", () => {
    const group = [{ equipmentId: 7, periodFrom: "2026-07-19", periodTo: "2026-07-31" }];
    const existing = [{ source: "manual", date: "2026-07-19", description: "KEEP ME" }];
    const candidates = [
      { source: "auto", sourceId: "equipment:1", category: "equipment", equipmentId: 7, date: "2026-07-20", description: "TRACTOR DOZER - DAILY HIRE" },
      { source: "auto", sourceId: "equipment:2", category: "equipment", equipmentId: 8, date: "2026-07-20", description: "ROLLER - DAILY HIRE" },
      { source: "auto", sourceId: "equipment:3", category: "equipment", equipmentId: 9, date: "2026-07-20", entryType: "monthly", description: "PAVER - MONTHLY HIRE" },
      { source: "auto", sourceId: "trip:4", date: "2026-07-21", category: "transport", description: "TRUCK TRIP" },
    ];

    const available = availableOtherBillItems(candidates, existing, group);
    expect(available.map(item => item.sourceId)).toEqual(["equipment:2", "trip:4"]);
    const once = mergeOtherBillItems(existing, available);
    expect(once).toHaveLength(existing.length + available.length);
    expect(mergeOtherBillItems(once, available)).toEqual(once);
  });

  it("deduplicates the same auto row after save/reload when sourceId is not persisted", () => {
    const saved = [{ source: "auto:material:1", date: "2026-07-21", category: "material", description: "AGGREGATE", siteName: "PLANT" }];
    const refetched = [{ source: "auto", sourceId: "material:1", date: "2026-07-21", category: "material", description: "AGGREGATE", siteName: "PLANT" }];
    expect(availableOtherBillItems(refetched, saved, [])).toEqual([]);
  });

  it("keeps distinct source rows eligible when their displayed fields are identical", () => {
    const candidates = [
      { source: "auto", sourceId: "material_receipt:1", date: "2026-07-21", category: "material", description: "AGGREGATE (PLANT)", siteName: "PLANT" },
      { source: "auto", sourceId: "material_receipt:2", date: "2026-07-21", category: "material", description: "AGGREGATE (PLANT)", siteName: "PLANT" },
    ];
    expect(availableOtherBillItems(candidates, [], [])).toEqual(candidates);
    expect(availableOtherBillItems(candidates, [{ ...candidates[0], source: "auto:material_receipt:1", sourceId: undefined }], []))
      .toEqual([candidates[1]]);
  });
  it("matches only raw auto equipment rows inside a hire-group period", () => {
    const groups = [{ equipmentId: 7, periodFrom: "2026-08-01", periodTo: "2026-08-15" }];

    expect(rawAutoItemCoveredByHireGroup({ source: "auto", category: "equipment", equipmentId: 7, date: "2026-08-01" }, groups)).toBeTruthy();
    expect(rawAutoItemCoveredByHireGroup({ source: "auto", category: "equipment", equipmentId: 7, date: "2026-08-15" }, groups)).toBeTruthy();
    expect(rawAutoItemCoveredByHireGroup({ source: "auto", category: "equipment", equipmentId: 7, date: "2026-08-16" }, groups)).toBeUndefined();
    expect(rawAutoItemCoveredByHireGroup({ source: "auto", category: "equipment", equipmentId: 8, date: "2026-08-10" }, groups)).toBeUndefined();
    expect(rawAutoItemCoveredByHireGroup({ source: "manual", category: "equipment", equipmentId: 7, date: "2026-08-10" }, groups)).toBeUndefined();
    expect(rawAutoItemCoveredByHireGroup({ source: "auto", category: "equipment", equipmentId: null, date: "2026-08-10" }, groups)).toBeUndefined();
    expect(rawAutoItemCoveredByHireGroup({ source: "auto", category: "transport", equipmentId: 7, date: "2026-08-10" }, groups)).toBeUndefined();
  });

  it("constrains monthly billing to hire dates and prorates partial calendar months", () => {
    const result = calculateHireBilling({
      terms: { billingBasis: "monthly", rate: 31_000, hireStartDate: "2025-01-16", hireEndDate: "2025-02-10", monthlyDivisorType: "calendar" },
      periodFrom: "2025-01-01", periodTo: "2025-02-28",
    });
    expect(result).toMatchObject({ billablePeriodFrom: "2025-01-16", billablePeriodTo: "2025-02-10", grossAmount: 27_071.43, netAmount: 27_071.43 });
  });

  it("uses 30 and custom monthly partial-period divisors but does not overcharge a full 31-day month", () => {
    expect(calculateHireBilling({ terms: { billingBasis: "monthly", rate: 30_000, monthlyDivisorType: "30" }, periodFrom: "2025-01-01", periodTo: "2025-01-31" }).grossAmount).toBe(30_000);
    expect(calculateHireBilling({ terms: { billingBasis: "monthly", rate: 30_000, monthlyDivisorType: "custom", monthlyDivisor: 20 }, periodFrom: "2025-01-11", periodTo: "2025-01-20" }).grossAmount).toBe(15_000);
  });

  it("does not deduct monthly HLC idle/no-work days", () => {
    const result = calculateHireBilling({ terms: { billingBasis: "monthly", rate: 30_000 }, periodFrom: "2025-04-01", periodTo: "2025-04-30", usage: [] });
    expect(result).toMatchObject({ grossAmount: 30_000, deductionAmount: 0, requiresReview: false });
  });

  it("deduplicates daily segments into full payable days", () => {
    const result = calculateHireBilling({ terms: { billingBasis: "daily", rate: 1000 }, periodFrom: "2025-04-01", periodTo: "2025-04-03", usage: [{ id: 1, date: "2025-04-01" }, { id: 2, date: "2025-04-01" }, { id: 3, date: "2025-04-02" }] });
    expect(result).toMatchObject({ quantity: 2, grossAmount: 2000, netAmount: 2000 });
  });

  it("allows an explicit daily half-day decision with a reason", () => {
    const result = calculateHireBilling({ terms: { billingBasis: "daily", rate: 1000 }, periodFrom: "2025-04-01", periodTo: "2025-04-01", usage: [{ date: "2025-04-01" }], dailyDecisions: [{ date: "2025-04-01", decision: "half_day", reason: "released at noon" }] });
    expect(result).toMatchObject({ quantity: 0.5, grossAmount: 500, payableDays: [{ date: "2025-04-01", fraction: 0.5, reason: "released at noon" }] });
  });

  it("allows excluding an otherwise suggested daily activity", () => {
    const result = calculateHireBilling({ terms: { billingBasis: "daily", rate: 1000 }, periodFrom: "2025-04-01", periodTo: "2025-04-01", usage: [{ date: "2025-04-01" }], dailyDecisions: [{ date: "2025-04-01", decision: "exclude" }] });
    expect(result).toMatchObject({ quantity: 0, grossAmount: 0, payableDays: [{ date: "2025-04-01", fraction: 0 }] });
  });

  it("only totals positive reliable hourly values and emits exceptions rather than guessing", () => {
    const result = calculateHireBilling({ terms: { billingBasis: "hourly", rate: 100 }, periodFrom: "2025-04-01", periodTo: "2025-04-02", usage: [{ id: 1, date: "2025-04-01", hoursOrKmRun: 4 }, { id: 2, date: "2025-04-02", hoursOrKmRun: 0 }, { id: 3, date: "2025-04-02" }] });
    expect(result).toMatchObject({ quantity: 4, grossAmount: 400, requiresReview: true });
    expect(result.exceptions.map(x => x.exceptionType)).toEqual(["missing_hours", "missing_hours"]);
  });

  it("does not bill an open operational usage row", () => {
    const result = calculateHireBilling({
      terms: { billingBasis: "daily", rate: 1000 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      usage: [{ id: 9, date: "2025-04-01", status: "open" }],
    });
    expect(result).toMatchObject({ quantity: 0, grossAmount: 0, requiresReview: true });
    expect(result.exceptions[0].exceptionType).toBe("open_usage");
  });

  it("accepts only valid trip_based trip counts", () => {
    const result = calculateHireBilling({ terms: { billingBasis: "trip", rate: 500 }, periodFrom: "2025-04-01", periodTo: "2025-04-03", usage: [{ id: 1, date: "2025-04-01", entryType: "trip_based", numberOfTrips: 3 }, { id: 2, date: "2025-04-02", entryType: "daily", numberOfTrips: 9 }, { id: 3, date: "2025-04-03", entryType: "trip_based", numberOfTrips: 0 }] });
    expect(result).toMatchObject({ quantity: 3, grossAmount: 1500, requiresReview: true });
    expect(result.exceptions).toHaveLength(2);
  });

  it("makes breakdowns review exceptions and applies only explicit full/half/none/manual decisions", () => {
    const base = { terms: { billingBasis: "monthly" as const, rate: 30_000, monthlyDivisorType: "30" as const, breakdownDeductionEnabled: true }, periodFrom: "2025-04-01", periodTo: "2025-04-30", maintenance: [{ id: 7, date: "2025-04-11", eventType: "breakdown", downtimeHours: 0.25 }] };
    const pending = calculateHireBilling(base);
    expect(pending).toMatchObject({ deductionAmount: 0, requiresReview: true, workflow: ["draft", "reviewed", "approved", "billed"] });
    expect(pending.exceptions[0]).toMatchObject({ downtimeHours: 0.25, deductionAmount: 0 });
    const decided = calculateHireBilling({ ...base, exceptionDecisions: [{ sourceType: "maintenance", sourceId: 7, exceptionType: "breakdown", date: "2025-04-11", decision: "half_day" }] });
    expect(decided).toMatchObject({ deductionAmount: 500, netAmount: 29_500 });
  });

  it("does not deduct breakdowns when the hire agreement disables vendor-breakdown deductions", () => {
    const result = calculateHireBilling({
      terms: { billingBasis: "monthly", rate: 30_000, monthlyDivisorType: "30", breakdownDeductionEnabled: false },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-30",
      maintenance: [{ id: 8, date: "2025-04-11", eventType: "breakdown" }],
      exceptionDecisions: [{ sourceType: "maintenance", sourceId: 8, exceptionType: "breakdown", date: "2025-04-11", decision: "full_day" }],
    });
    expect(result).toMatchObject({ deductionAmount: 0, netAmount: 30_000, requiresReview: true });
  });

  it("rejects manual adjustments outside the active billed period", () => {
    expect(() => calculateHireBilling({
      terms: { billingBasis: "daily", rate: 1000, hireStartDate: "2025-04-05" },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-30",
      exceptionDecisions: [{ sourceType: "manual", date: "2025-04-02", decision: "manual", manualDeductionAmount: 100 }],
    })).toThrow("active billed period");
  });

  it("caps deductions at the statement gross amount", () => {
    const result = calculateHireBilling({
      terms: { billingBasis: "daily", rate: 1000 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      usage: [{ date: "2025-04-01" }],
      exceptionDecisions: [{ sourceType: "manual", date: "2025-04-01", decision: "manual", manualDeductionAmount: 5000, remarks: "CONTRACTUAL ADJUSTMENT" }],
    });
    expect(result).toMatchObject({ grossAmount: 1000, deductionAmount: 1000, netAmount: 0 });
  });

  it("allows clean statements to skip reviewed", () => {
    expect(calculateHireBilling({ terms: { billingBasis: "daily", rate: 1 }, periodFrom: "2025-01-01", periodTo: "2025-01-01" }).workflow).toEqual(["draft", "approved", "billed"]);
  });
});

describe("normalized vendor-bill hire groups", () => {
  it("keeps a delivery candidate out of payable trips until an explicit review decision is frozen", () => {
    const base = {
      terms: { billingBasis: "trip" as const, rate: 100 },
      periodFrom: "2026-09-01",
      periodTo: "2026-09-01",
      activities: [{
        source: "site_material_trip" as const, sourceId: 44, equipmentId: 2,
        businessDate: "2026-09-01", entryType: "trip_based", numberOfTrips: 1,
        requiresTripReview: true,
        deliveryEvidence: { material: "AGGREGATE", quantity: 18, uom: "MT", destination: "SITE A", receiptNumber: "DC-44" },
      }],
    };
    const pending = calculateHireGroup(base);
    expect(pending.quantity).toBe(0);
    expect(pending.decisions.trip[0]).toMatchObject({ requiresReview: true, reviewed: false, acceptedTrips: 0 });
    expect(getHireReviewGaps(pending)).toContain("delivery-trip match on 2026-09-01");

    const confirmed = calculateHireGroup({ ...base, tripDecisions: [{ source: "site_material_trip", sourceId: 44, selected: true, remarks: "DC-44 MATCHED TO HIRE VEHICLE" }] });
    expect(confirmed.quantity).toBe(1); // one delivery record, never material quantity
    expect(confirmed.decisions.trip[0]).toMatchObject({ reviewed: true, acceptedTrips: 1 });
    expect(getHireReviewGaps(confirmed)).toEqual([]);
  });

  it("treats a bulk transport dispatch as separate review-only delivery evidence", () => {
    const base = {
      terms: { billingBasis: "trip" as const, rate: 100 },
      periodFrom: "2026-09-01", periodTo: "2026-09-01",
      activities: [{ source: "bulk_transport_trip" as const, sourceId: 88, equipmentId: 2, businessDate: "2026-09-01",
        entryType: "trip_based", numberOfTrips: 1, requiresTripReview: true,
        deliveryEvidence: { material: "BULK PLANT DISPATCH", quantity: 27.5, uom: "MT", receiptNumber: "DISPATCH-88" } }],
    };
    expect(calculateHireGroup(base).quantity).toBe(0);
    const reviewed = calculateHireGroup({ ...base, tripDecisions: [{ source: "bulk_transport_trip", sourceId: 88, selected: false, remarks: "DISPATCH CANCELLED" }] });
    expect(reviewed.quantity).toBe(0);
    expect(getHireReviewGaps(reviewed)).toEqual([]);
  });

  it("removes an explicitly excluded DPR/plant source before the trip engine, without an invalid-trip exception", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "trip", rate: 100 },
      periodFrom: "2026-09-01", periodTo: "2026-09-01",
      activities: [{ source: "dpr_log", sourceId: 5, equipmentId: 2, businessDate: "2026-09-01", entryType: "trip_based", numberOfTrips: 3 }],
      tripDecisions: [{ source: "dpr_log", sourceId: 5, selected: false, remarks: "DPR DUPLICATES PLANT ENTRY" }],
    });
    expect(result.quantity).toBe(0);
    expect(result.exceptions).toEqual([]);
  });

  it("does not double-bill a reviewed Site Trip beside a same-day DPR trip without explicit separation evidence", () => {
    const base = {
      terms: { billingBasis: "trip" as const, rate: 100 },
      periodFrom: "2026-09-01", periodTo: "2026-09-01",
      activities: [
        { source: "dpr_log" as const, sourceId: 5, equipmentId: 2, businessDate: "2026-09-01", entryType: "trip_based", numberOfTrips: 2 },
        { source: "site_material_trip" as const, sourceId: 6, equipmentId: 2, businessDate: "2026-09-01", entryType: "trip_based", numberOfTrips: 1, requiresTripReview: true },
      ],
      tripDecisions: [{ source: "site_material_trip" as const, sourceId: 6, selected: true, remarks: "DC PRESENT" }],
    };
    const unresolved = calculateHireGroup(base);
    expect(unresolved.quantity).toBe(2);
    expect(getHireReviewGaps(unresolved)).toContain("delivery-trip separation evidence on 2026-09-01");

    const separate = calculateHireGroup({ ...base, tripDecisions: [{
      source: "site_material_trip", sourceId: 6, selected: true, separateFromOperational: true,
      remarks: "DC-6 IS A SEPARATE VERIFIED LOAD AFTER DPR TRIPS",
    }] });
    expect(separate.quantity).toBe(3);
    expect(getHireReviewGaps(separate)).toEqual([]);

    const deliveryBasis = calculateHireGroup({ ...base, tripDecisions: [
      { source: "dpr_log", sourceId: 5, selected: false, remarks: "DPR IS NOT THE PAYABLE SOURCE" },
      { source: "site_material_trip", sourceId: 6, selected: true, remarks: "DC-6 IS THE REVIEWED PAYABLE DELIVERY" },
    ] });
    expect(deliveryBasis.quantity).toBe(1);
    expect(getHireReviewGaps(deliveryBasis)).toEqual([]);
  });

  it("uses actual breakdown hours only with an explicit 10–12 hour divisor", () => {
    const base = {
      terms: { billingBasis: "monthly" as const, rate: 30_000, monthlyDivisorType: "30" as const, breakdownDeductionEnabled: true },
      periodFrom: "2026-09-01", periodTo: "2026-09-30",
      maintenance: [{ id: 7, date: "2026-09-10", eventType: "breakdown", downtimeHours: 5 }],
      exceptionDecisions: [{ sourceType: "maintenance" as const, sourceId: 7, exceptionType: "breakdown", date: "2026-09-10", decision: "hours" as const }],
    };
    expect(calculateHireBilling(base).deductionAmount).toBe(0);
    expect(calculateHireBilling({ ...base, terms: { ...base.terms, breakdownHoursPerDay: 10 } }).deductionAmount).toBe(500);
  });

  it("rejects an HSD recovery when the master assigns diesel to the vendor", () => {
    expect(() => calculateHireGroup({
      terms: { billingBasis: "daily", rate: 1000, dieselResponsibility: "vendor" },
      periodFrom: "2026-09-01", periodTo: "2026-09-01",
      activities: [{ source: "plant_usage", sourceId: 1, equipmentId: 2, businessDate: "2026-09-01", actualDiesel: 10, expectedDiesel: 5 }],
      dieselRecovery: { decision: "ignore" },
    })).toThrow("diesel responsibility to HLC");
  });

  it("uses a reliable canonical period tank delta instead of issued-fuel activity totals", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "daily", rate: 1000, dieselResponsibility: "hlc" },
      periodFrom: "2026-09-01", periodTo: "2026-09-02",
      // These issued values deliberately disagree with the performance period.
      activities: [
        { source: "plant_usage", sourceId: 1, equipmentId: 2, businessDate: "2026-09-01", actualDiesel: 90, expectedDiesel: 5 },
        { source: "plant_usage", sourceId: 2, equipmentId: 2, businessDate: "2026-09-02", actualDiesel: 90, expectedDiesel: 5 },
      ],
      authoritativeDieselPeriod: { actualDiesel: 30, expectedDiesel: 20, difference: 10, reliable: true },
      dieselPurchases: [{ id: 1, date: "2026-09-02", rate: 100, qtyPurchased: 100 }],
      dieselRecovery: { decision: "accept" },
    });
    expect(result.diesel).toMatchObject({ actualDiesel: 30, expectedDiesel: 20, suggestedExcess: 10, suggestedRecoveryAmount: 1000 });
    expect(result.netAmount).toBe(1000);
  });

  it("requires a reliable period measurement and one unambiguous relevant HSD rate for acceptance", () => {
    const base = {
      terms: { billingBasis: "daily" as const, rate: 1000, dieselResponsibility: "hlc" },
      periodFrom: "2026-09-01", periodTo: "2026-09-02",
      activities: [],
      authoritativeDieselPeriod: { actualDiesel: 30, expectedDiesel: 20, difference: 10, reliable: true },
      dieselRecovery: { decision: "accept" as const },
    };
    expect(() => calculateHireGroup({ ...base, dieselPurchases: [
      { id: 1, date: "2026-09-02", rate: 90, qtyPurchased: 10 },
      { id: 2, date: "2026-09-02", rate: 100, qtyPurchased: 10 },
    ] })).toThrow("rate is unavailable");
    expect(() => calculateHireGroup({ ...base, authoritativeDieselPeriod: { ...base.authoritativeDieselPeriod, reliable: false },
      dieselPurchases: [{ id: 1, date: "2026-09-02", rate: 90, qtyPurchased: 10 }],
    })).toThrow("rate is unavailable");
  });

  it("collapses daily dates across sources but drops DPR only for an explicit mirrored plant usage", () => {
    const rows = normalizeHireActivities([
      { source: "dpr_log", sourceId: 1, equipmentId: 9, businessDate: "2025-04-01", plantUsageId: 8 },
      { source: "plant_usage", sourceId: 8, equipmentId: 9, businessDate: "2025-04-01" },
      { source: "dpr_log", sourceId: 2, equipmentId: 9, businessDate: "2025-04-02" },
      { source: "plant_usage", sourceId: 9, equipmentId: 9, businessDate: "2025-04-02" },
    ]);
    expect(rows.map(row => `${row.source}:${row.sourceId}`)).toEqual(["plant_usage:8", "dpr_log:2", "plant_usage:9"]);
    const daily = calculateHireGroup({ terms: { billingBasis: "daily", rate: 100 }, periodFrom: "2025-04-01", periodTo: "2025-04-02", activities: rows });
    expect(daily.quantity).toBe(2);
  });

  it("uses only stored/corrected positive trips and records an explicit ignored diesel recovery", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "trip", rate: 10 }, periodFrom: "2025-04-01", periodTo: "2025-04-01",
      activities: [{ source: "dpr_log", sourceId: 1, equipmentId: 2, businessDate: "2025-04-01", entryType: "trip_based", numberOfTrips: 3, actualDiesel: 20, expectedDiesel: 15 }],
      dieselRecovery: { decision: "ignore", remarks: "approved variance" },
    });
    expect(result).toMatchObject({ quantity: 3, grossAmount: 30, netAmount: 30, diesel: { suggestedExcess: 5, finalRecoveryAmount: 0, recoveryDecision: "ignore" } });
  });

  it("keeps unlinked same-date trip rows separate while removing only the explicit DPR mirror", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "trip", rate: 100 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      activities: [
        { source: "plant_usage", sourceId: 20, equipmentId: 2, businessDate: "2025-04-01", entryType: "trip_based", numberOfTrips: 3 },
        { source: "dpr_log", sourceId: 10, equipmentId: 2, businessDate: "2025-04-01", entryType: "trip_based", numberOfTrips: 3, plantUsageId: 20 },
        { source: "dpr_log", sourceId: 11, equipmentId: 2, businessDate: "2025-04-01", entryType: "trip_based", numberOfTrips: 2 },
      ],
      tripDecisions: [
        { source: "plant_usage", sourceId: 20, correctedTrips: 4 },
        { source: "dpr_log", sourceId: 11, selected: false },
      ],
    });
    expect(result).toMatchObject({ quantity: 4, grossAmount: 400, activityIds: ["dpr_log:11", "plant_usage:20"] });
  });

  it("accepts only the period-net auto-priced HSD suggestion and keeps manual edits explicit", () => {
    const input = {
      terms: { billingBasis: "daily" as const, rate: 1000 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      activities: [{ source: "plant_usage" as const, sourceId: 20, equipmentId: 2, businessDate: "2025-04-01", actualDiesel: 20, expectedDiesel: 15 }],
      dieselPurchases: [{ id: 1, date: "2025-04-01", rate: 60, qtyPurchased: 100 }],
    };
    expect(calculateHireGroup({ ...input, dieselRecovery: { decision: "accept" } }))
      .toMatchObject({ grossAmount: 1000, netAmount: 700, diesel: { suggestedExcess: 5, finalRecoveryAmount: 300 } });
    expect(calculateHireGroup({ ...input, dieselRecovery: { decision: "edit", finalAmount: 250 } }))
      .toMatchObject({ netAmount: 750, diesel: { finalRecoveryAmount: 250 } });
    expect(() => calculateHireGroup({ ...input, dieselRecovery: { decision: "edit" } }))
      .toThrow("explicit non-negative diesel recovery amount");
  });

  it("prices period-net excess HSD from a same-day purchase", () => {
    const pricing = calculateHireDieselPricing(
      [{ source: "plant_usage", sourceId: 1, equipmentId: 2, businessDate: "2025-04-01", actualDiesel: 20, expectedDiesel: 15 }],
      [{ id: 10, date: "2025-04-01", rate: 92.4, qtyPurchased: 200 }],
    );
    expect(pricing).toMatchObject({
      actualDiesel: 20,
      expectedDiesel: 15,
      suggestedExcess: 5,
      applicableRate: 92.4,
      suggestedRecoveryAmount: 462,
      rateUnavailable: false,
      dailyPricing: [{ rateDate: "2025-04-01", purchaseSources: [{ id: 10 }] }],
    });
  });

  it("uses a quantity-weighted same-day purchase rate for period-net recovery", () => {
    const pricing = calculateHireDieselPricing(
      [{ source: "plant_usage", sourceId: 1, equipmentId: 2, businessDate: "2025-04-02", actualDiesel: 30, expectedDiesel: 20 }],
      [
        { id: 10, date: "2025-04-02", rate: 90, qtyPurchased: 100 },
        { id: 11, date: "2025-04-02", rate: 100, qtyPurchased: 300 },
      ],
    );
    expect(pricing).toMatchObject({
      actualDiesel: 30,
      expectedDiesel: 20,
      suggestedExcess: 10,
      applicableRate: 97.5,
      suggestedRecoveryAmount: 975,
    });
  });

  it("uses period-net diesel excess so low-consumption days offset high-consumption days", () => {
    const pricing = calculateHireDieselPricing(
      [
        { source: "plant_usage", sourceId: 1, equipmentId: 2, businessDate: "2025-04-01", actualDiesel: 25.25, expectedDiesel: 14.12 },
        { source: "plant_usage", sourceId: 2, equipmentId: 2, businessDate: "2025-04-02", actualDiesel: 15.87, expectedDiesel: 15.88 },
      ],
      [{ id: 10, date: "2025-04-01", rate: 90, qtyPurchased: 100 }],
    );
    expect(pricing).toMatchObject({
      actualDiesel: 41.12,
      expectedDiesel: 30,
      suggestedExcess: 11.12,
      suggestedRecoveryAmount: 1000.8,
    });
    expect(pricing.dailyPricing.map(day => day.variance)).toEqual([11.13, -0.01]);
  });

  it("fully offsets opposite daily variances and keeps both signed audit values", () => {
    const pricing = calculateHireDieselPricing(
      [
        { source: "dpr_log", sourceId: 1, equipmentId: 2, businessDate: "2025-04-01", actualDiesel: 6, expectedDiesel: 4 },
        { source: "plant_usage", sourceId: 2, equipmentId: 2, businessDate: "2025-04-02", actualDiesel: 2, expectedDiesel: 4 },
      ],
      [{ id: 10, date: "2025-04-01", rate: 90, qtyPurchased: 100 }],
    );
    expect(pricing).toMatchObject({ actualDiesel: 8, expectedDiesel: 8, suggestedExcess: 0, suggestedRecoveryAmount: 0 });
    expect(pricing.dailyPricing.map(day => day.variance)).toEqual([2, -2]);
  });

  it("weights the period HSD rate by every priced day's actual litres, not daily excess", () => {
    const pricing = calculateHireDieselPricing(
      [
        { source: "plant_usage", sourceId: 1, equipmentId: 2, businessDate: "2025-04-01", actualDiesel: 10, expectedDiesel: 4 },
        { source: "plant_usage", sourceId: 2, equipmentId: 2, businessDate: "2025-04-02", actualDiesel: 30, expectedDiesel: 35 },
      ],
      [
        { id: 10, date: "2025-04-01", rate: 90, qtyPurchased: 100 },
        { id: 11, date: "2025-04-02", rate: 100, qtyPurchased: 100 },
        { id: 12, date: "2025-04-03", rate: 1, qtyPurchased: 10_000 },
      ],
    );
    expect(pricing).toMatchObject({
      actualDiesel: 40,
      expectedDiesel: 39,
      suggestedExcess: 1,
      applicableRate: 97.5,
      suggestedRecoveryAmount: 97.5,
    });
  });

  it("uses priced actual days when rate coverage is partial and reports every gap", () => {
    const pricing = calculateHireDieselPricing(
      [
        { source: "plant_usage", sourceId: 1, equipmentId: 2, businessDate: "2025-04-01", actualDiesel: 5, expectedDiesel: 2 },
        { source: "plant_usage", sourceId: 2, equipmentId: 2, businessDate: "2025-04-02", actualDiesel: 15, expectedDiesel: 8 },
      ],
      [{ id: 10, date: "2025-04-02", rate: 80, qtyPurchased: 100 }],
    );
    expect(pricing).toMatchObject({
      suggestedExcess: 10,
      applicableRate: 80,
      rateUnavailable: false,
      suggestedRecoveryAmount: 800,
      unpricedActualDates: ["2025-04-01"],
    });
  });

  it("prices period-net recovery from the latest prior purchase and never a future purchase", () => {
    const pricing = calculateHireDieselPricing(
      [{ source: "plant_usage", sourceId: 1, equipmentId: 2, businessDate: "2025-04-05", actualDiesel: 18, expectedDiesel: 10 }],
      [
        { id: 9, date: "2025-04-01", rate: 80, qtyPurchased: 50 },
        { id: 10, date: "2025-04-03", rate: 90, qtyPurchased: 50 },
        { id: 11, date: "2025-04-06", rate: 1, qtyPurchased: 10_000 },
      ],
    );
    expect(pricing).toMatchObject({
      actualDiesel: 18,
      expectedDiesel: 10,
      suggestedExcess: 8,
      applicableRate: 90,
      suggestedRecoveryAmount: 720,
      dailyPricing: [{ rateDate: "2025-04-03", purchaseSources: [{ id: 10 }] }],
    });
  });

  it("reports a period rate unavailable without fabricating recovery and permits a manual edit", () => {
    const input = {
      terms: { billingBasis: "daily" as const, rate: 1000 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      activities: [{ source: "plant_usage" as const, sourceId: 1, equipmentId: 2, businessDate: "2025-04-01", actualDiesel: 20, expectedDiesel: 15 }],
      dieselPurchases: [{ id: 2, date: "2025-04-02", rate: 90, qtyPurchased: 100 }],
    };
    const unpriced = calculateHireGroup(input);
    expect(unpriced.diesel).toMatchObject({ suggestedExcess: 5, rateUnavailable: true });
    expect(unpriced.diesel.suggestedRecoveryAmount).toBeUndefined();
    expect(() => calculateHireGroup({ ...input, dieselRecovery: { decision: "accept" } })).toThrow("rate is unavailable");
    expect(calculateHireGroup({ ...input, dieselRecovery: { decision: "edit", finalAmount: 400 } }).diesel.finalRecoveryAmount).toBe(400);
  });

  it("builds every day of the activity review without treating no activity as a deduction", () => {
    const days = buildHireActivityDays(
      "2025-07-19",
      "2025-07-22",
      [
        { source: "dpr_log", sourceId: 1, equipmentId: 2, businessDate: "2025-07-19", hoursOrKmRun: 8.5, actualDiesel: 24 },
        { source: "plant_usage", sourceId: 2, equipmentId: 2, businessDate: "2025-07-20", hoursOrKmRun: 7, numberOfTrips: 3, actualDiesel: 21, movementReference: "TO YARD" },
      ],
      [{ id: 3, date: "2025-07-22", eventType: "breakdown", downtimeHours: 2.5, description: "HOSE FAILURE" }],
    );
    expect(days).toEqual([
      expect.objectContaining({ date: "2025-07-19", activity: "worked", hours: 8.5, actualDiesel: 24, dieselVariance: 24 }),
      expect.objectContaining({ date: "2025-07-20", activity: "worked", hours: 7, trips: 3, actualDiesel: 21, movementReferences: ["TO YARD"] }),
      expect.objectContaining({ date: "2025-07-21", activity: "not_recorded", activityCount: 0 }),
      expect.objectContaining({ date: "2025-07-22", activity: "breakdown", downtimeHours: 2.5, maintenanceDescriptions: ["HOSE FAILURE"] }),
    ]);
    const monthly = calculateHireBilling({ terms: { billingBasis: "monthly", rate: 30_000 }, periodFrom: "2025-07-19", periodTo: "2025-07-22", usage: [] });
    expect(monthly.deductionAmount).toBe(0);
  });

  it("freezes all 13 calendar dates and reliable measurement fields into a monthly snapshot", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "monthly", rate: 30_000 },
      periodFrom: "2025-07-19",
      periodTo: "2025-07-31",
      activities: [{
        source: "plant_usage", sourceId: 1, equipmentId: 2, equipmentName: "TRACTOR DOZER",
        businessDate: "2025-07-19", site: "ROAD SITE", task: "EARTHWORK",
        hoursOrKmRun: 8, openingReading: 100, closingReading: 108, actualDiesel: 24, expectedDiesel: 20,
      }],
    });
    expect(result.workingSheet).toHaveLength(13);
    expect(result.workingSheet[0]).toMatchObject({
      date: "2025-07-19", equipmentNames: ["TRACTOR DOZER"], siteLocations: ["ROAD SITE"],
      activityDescriptions: ["EARTHWORK"], openingReadings: [100], closingReadings: [108], dieselVariance: 4,
    });
    expect(result.workingSheet.slice(1).every(day => day.activity === "not_recorded")).toBe(true);
    expect(result).toMatchObject({ grossAmount: 13_000, deductionAmount: 0 });
  });

  it("keeps recorded NO WORK distinct from a computed no-activity calendar date", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "monthly", rate: 60_000, monthlyDivisorType: "calendar" },
      periodFrom: "2026-07-19",
      periodTo: "2026-07-31",
      activities: [
        { source: "dpr_log", sourceId: 1, equipmentId: 7, businessDate: "2026-07-19", task: "NO WORK (SITE)", actualDiesel: 41.12, expectedDiesel: 30 },
      ],
      dieselPurchases: [{ id: 1, date: "2026-07-19", rate: 104.6, qtyPurchased: 100 }],
      dieselRecovery: { decision: "accept" },
    });
    expect(result.workingSheet).toHaveLength(13);
    expect(result.workingSheet[0]).toMatchObject({
      activity: "worked",
      activityCount: 1,
      activityDescriptions: ["NO WORK (SITE)"],
    });
    expect(result.workingSheet[1]).toMatchObject({
      activity: "not_recorded",
      activityCount: 0,
      activityDescriptions: [],
    });
    expect(result).toMatchObject({
      calculatedGrossAmount: 25_161.29,
      deductionAmount: 0,
      netAmount: 23_998.14,
      diesel: {
        actualDiesel: 41.12,
        expectedDiesel: 30,
        suggestedExcess: 11.12,
        suggestedRecoveryAmount: 1_163.15,
        finalRecoveryAmount: 1_163.15,
      },
    });
  });

  it("keeps recorded activity visible on a day that also has a breakdown", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "monthly", rate: 30_000, monthlyDivisorType: "30" },
      periodFrom: "2026-07-19",
      periodTo: "2026-07-19",
      activities: [{ source: "dpr_log", sourceId: 1, equipmentId: 7, businessDate: "2026-07-19", task: "NO WORK" }],
      maintenance: [{ id: 2, date: "2026-07-19", eventType: "breakdown", description: "HOSE FAILURE" }],
    });
    expect(result.workingSheet[0]).toMatchObject({
      activity: "breakdown",
      activityCount: 1,
      activityDescriptions: ["NO WORK"],
      maintenanceDescriptions: ["HOSE FAILURE"],
    });
  });

  it("suppresses only an explicit mirror while retaining real unlinked same-day activity in one visible day", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "daily", rate: 1000 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      activities: [
        { source: "dpr_log", sourceId: 1, equipmentId: 2, businessDate: "2025-04-01", plantUsageId: 10, hoursOrKmRun: 5, actualDiesel: 5, expectedDiesel: 4 },
        { source: "plant_usage", sourceId: 10, equipmentId: 2, businessDate: "2025-04-01", hoursOrKmRun: 5, actualDiesel: 5, expectedDiesel: 4 },
        { source: "dpr_log", sourceId: 2, equipmentId: 2, businessDate: "2025-04-01", hoursOrKmRun: 3, actualDiesel: 3, expectedDiesel: 2 },
      ],
    });
    expect(result.quantity).toBe(1);
    expect(result.activityIds).toEqual(["dpr_log:2", "plant_usage:10"]);
    expect(result.workingSheet).toEqual([
      expect.objectContaining({ date: "2025-04-01", activityCount: 2, hours: 8, actualDiesel: 8, expectedDiesel: 6 }),
    ]);
  });

  it("keeps open operational evidence visible but excludes it from daily and trip payable totals", () => {
    const openDaily = calculateHireGroup({
      terms: { billingBasis: "daily", rate: 1000 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      activities: [{
        source: "plant_usage", sourceId: 1, equipmentId: 2, businessDate: "2025-04-01",
        status: "open", entryType: "daily", hoursOrKmRun: 8,
      }],
    });
    expect(openDaily).toMatchObject({
      quantity: 0,
      decisions: { daily: [] },
      workingSheet: [{ date: "2025-04-01", activityCount: 1, billableActivityCount: 0, openActivityCount: 1 }],
    });

    const openTrip = calculateHireGroup({
      terms: { billingBasis: "trip", rate: 100 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      activities: [{
        source: "plant_usage", sourceId: 2, equipmentId: 2, businessDate: "2025-04-01",
        status: "open", entryType: "trip_based", numberOfTrips: 5,
      }],
    });
    expect(openTrip.quantity).toBe(0);
  });

  it("uses hire-agreement bounds for quantity, diesel, evidence rows, and the frozen measurement period", () => {
    const result = calculateHireGroup({
      terms: {
        billingBasis: "daily",
        rate: 1000,
        hireStartDate: "2025-04-02",
        hireEndDate: "2025-04-03",
      },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-04",
      activities: [
        { source: "plant_usage", sourceId: 1, equipmentId: 2, businessDate: "2025-04-01", actualDiesel: 10 },
        { source: "plant_usage", sourceId: 2, equipmentId: 2, businessDate: "2025-04-02", actualDiesel: 5 },
        { source: "plant_usage", sourceId: 3, equipmentId: 2, businessDate: "2025-04-04", actualDiesel: 10 },
      ],
    });
    expect(result).toMatchObject({
      quantity: 1,
      measurementPeriodFrom: "2025-04-02",
      measurementPeriodTo: "2025-04-03",
      activityIds: ["plant_usage:2"],
      diesel: { actualDiesel: 5 },
    });
    expect(result.workingSheet.map(day => day.date)).toEqual(["2025-04-02", "2025-04-03"]);
  });

  it("freezes date, recorded trips, and accepted trips for approved-history audit", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "trip", rate: 100 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      activities: [{
        source: "plant_usage", sourceId: 10, equipmentId: 2, businessDate: "2025-04-01",
        entryType: "trip_based", numberOfTrips: 3,
      }],
      tripDecisions: [{ source: "plant_usage", sourceId: 10, correctedTrips: 4, remarks: "VERIFIED" }],
    });
    expect(result.quantity).toBe(4);
    expect(result.decisions.trip).toEqual([{
      source: "plant_usage",
      sourceId: 10,
      businessDate: "2025-04-01",
      selected: true,
      correctedTrips: 4,
      remarks: "VERIFIED",
      recordedTrips: 3,
      acceptedTrips: 4,
    }]);
  });

  it("keeps a saved period-net recovery snapshot unchanged when a later purchase appears", () => {
    const input = {
      terms: { billingBasis: "daily" as const, rate: 1000 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      activities: [{ source: "plant_usage" as const, sourceId: 1, equipmentId: 2, businessDate: "2025-04-01", actualDiesel: 20, expectedDiesel: 10 }],
      dieselRecovery: { decision: "accept" as const },
    };
    const savedSnapshot = calculateHireGroup({
      ...input,
      dieselPurchases: [{ id: 1, date: "2025-04-01", rate: 90, qtyPurchased: 100 }],
    });
    const frozenCopy = structuredClone(savedSnapshot);
    const recalculatedWithLaterPurchase = calculateHireGroup({
      ...input,
      dieselPurchases: [
        { id: 1, date: "2025-04-01", rate: 90, qtyPurchased: 100 },
        { id: 2, date: "2025-04-02", rate: 1, qtyPurchased: 10_000 },
      ],
    });
    expect(savedSnapshot).toEqual(frozenCopy);
    expect(recalculatedWithLaterPurchase.diesel).toMatchObject({
      suggestedRecoveryAmount: 900,
      finalRecoveryAmount: 900,
      dailyPricing: [{ rateDate: "2025-04-01", purchaseSources: [{ id: 1 }] }],
    });
  });

  it("does not treat actual diesel as excess when expected diesel cannot be derived", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "monthly", rate: 160_000 },
      periodFrom: "2026-08-26",
      periodTo: "2026-08-26",
      activities: [{
        source: "plant_usage", sourceId: 163, equipmentId: 49, businessDate: "2026-08-26",
        actualDiesel: 80, expectedDiesel: null, expectedDieselAvailable: false,
      }],
      dieselPurchases: [{ id: 1, date: "2026-08-26", rate: 90, qtyPurchased: 1_000 }],
    });
    expect(result.diesel).toMatchObject({
      actualDiesel: 80,
      expectedDieselAvailable: false,
      expectedDieselUnavailableDates: ["2026-08-26"],
      suggestedExcess: 0,
      suggestedRecoveryAmount: undefined,
    });
  });

  it("applies recovery only to canonical expected-diesel excess for the excavator-shaped case", () => {
    const usage = computeEquipmentUsage(
      { meterType: "hour_meter", consumptionNorm: 12 },
      { openingReading: 1326.2, closingReading: 1332.3, entryType: "monthly" },
    );
    const result = calculateHireGroup({
      terms: { billingBasis: "monthly", rate: 160_000 },
      periodFrom: "2026-08-26",
      periodTo: "2026-08-26",
      activities: [{
        source: "plant_usage", sourceId: 163, equipmentId: 49, businessDate: "2026-08-26",
        hoursOrKmRun: usage.runtime, actualDiesel: 80, expectedDiesel: usage.expectedDiesel,
        expectedDieselAvailable: true,
      }],
      dieselPurchases: [{ id: 35, date: "2026-08-26", rate: 104.61, qtyPurchased: 145 }],
    });
    expect(result.diesel).toMatchObject({
      actualDiesel: 80,
      expectedDiesel: 73.2,
      expectedDieselAvailable: true,
      suggestedExcess: 6.8,
      suggestedRecoveryAmount: 711.35,
    });
  });

  it("blocks lifecycle review until every exception and excess-HSD disposition is explicit", () => {
    const pending = calculateHireGroup({
      terms: { billingBasis: "daily", rate: 1000 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      activities: [{ source: "plant_usage", sourceId: 20, equipmentId: 2, businessDate: "2025-04-01", status: "open", actualDiesel: 20, expectedDiesel: 15 }],
    });
    expect(getHireReviewGaps(pending)).toEqual([
      "open_usage on 2025-04-01",
      "HSD recovery disposition",
    ]);

    const reviewed = calculateHireGroup({
      terms: { billingBasis: "daily", rate: 1000 },
      periodFrom: "2025-04-01",
      periodTo: "2025-04-01",
      activities: [{ source: "plant_usage", sourceId: 20, equipmentId: 2, businessDate: "2025-04-01", status: "open", actualDiesel: 20, expectedDiesel: 15 }],
      exceptionDecisions: [{ sourceType: "usage", sourceId: 20, exceptionType: "open_usage", date: "2025-04-01", decision: "none" }],
      dieselRecovery: { decision: "ignore" },
    });
    expect(getHireReviewGaps(reviewed)).toEqual([]);
  });

  it("does not turn a zero-activity equipment metadata row into billable activity", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "monthly", rate: 30_000 }, periodFrom: "2025-04-01", periodTo: "2025-04-30",
      activities: [{ source: "equipment_default", sourceId: 2, equipmentId: 2, businessDate: "2025-04-01" }],
    });
    expect(result).toMatchObject({ quantity: 1, grossAmount: 30_000, activityIds: [] });
  });

  it("honors an explicit breakdown decision in a bill group even if the master default is disabled", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "monthly", rate: 30_000, breakdownDeductionEnabled: true },
      periodFrom: "2025-04-01", periodTo: "2025-04-30", activities: [],
      maintenance: [{ id: 7, date: "2025-04-10", eventType: "breakdown" }],
      exceptionDecisions: [{ sourceType: "maintenance", sourceId: 7, exceptionType: "breakdown", date: "2025-04-10", decision: "full_day" }],
    });
    expect(result).toMatchObject({ deductionAmount: 1000, netAmount: 29_000 });
  });
});

describe("hire billing register", () => {
  it("keeps historical statements visible after the current master is no longer hire-configured", () => {
    const historical = { id: 41, equipmentId: 7, periodFrom: "2025-04-01", periodTo: "2025-04-30", status: "approved" };
    const plan = planHireRegisterRows([historical], [], "2025-04-01", "2025-04-30");
    expect(plan.persistedStatements).toEqual([historical]);
    expect(plan.transientEquipment).toEqual([]);
  });

  it("does not offer draft creation outside the agreement or beside an overlapping statement", () => {
    const equipment = { id: 7, hireStartDate: "2025-05-01", hireEndDate: "2025-06-30" };
    expect(planHireRegisterRows([], [equipment], "2025-04-01", "2025-04-30").transientEquipment).toEqual([]);

    const existing = { equipmentId: 7, periodFrom: "2025-05-15", periodTo: "2025-05-31" };
    expect(planHireRegisterRows([existing], [equipment], "2025-05-01", "2025-05-31").transientEquipment).toEqual([]);
  });
});

describe("07B equipment-hire discovery and commercial parity", () => {
  const hiredRoller = {
    ownership: "hired",
    vendorName: "NEMALI JAYARAM",
    hireBillingBasis: "monthly",
    hireRate: 90_000,
    hireStartDate: "2026-07-01",
    hireEndDate: null,
  };

  it("requires a configured start date, accepts an open end, and ignores activity gaps for discovery", () => {
    expect(isEquipmentHireBillEligible(hiredRoller, "2026-09-01", "2026-09-30")).toBe(true);
    expect(isEquipmentHireBillEligible({ ...hiredRoller, hireStartDate: null }, "2026-09-01", "2026-09-30")).toBe(false);
    expect(isEquipmentHireBillEligible({ ...hiredRoller, hireEndDate: "2026-06-30" }, "2026-09-01", "2026-09-30")).toBe(false);
    expect(isEquipmentHireBillEligible({ ...hiredRoller, hireEndDate: "2026-06-01" }, "2026-05-01", "2026-09-30")).toBe(false);
    expect(isEquipmentHireBillEligible({ ...hiredRoller, hireBillingBasis: null, hireRate: 0 }, "2026-09-01", "2026-09-30")).toBe(true);
    expect(isEquipmentHireBillEligible({ ...hiredRoller, hireBillingBasis: "trip", hireRate: 0 }, "2026-09-01", "2026-09-30")).toBe(true);
    expect(isEquipmentHireBillEligible({ ...hiredRoller, hireBillingBasis: "monthly", hireRate: 0 }, "2026-09-01", "2026-09-30")).toBe(false);
    // No activity data is part of this pure master-agreement eligibility seam.
    expect(calculateHireGroup({
      terms: { billingBasis: "monthly", rate: 90_000, hireStartDate: "2026-07-01" },
      periodFrom: "2026-09-01", periodTo: "2026-09-30", activities: [],
    }).grossAmount).toBe(90_000);
  });

  it("uses gross less breakdown for GST/TDS and keeps recoveries in the net amount", () => {
    const withoutGst = calculateEquipmentHireFinancials({
      grossHire: 100_000, breakdownDeduction: 5_000, hsdRecovery: 2_000,
      otherDebit: 1_000, advanceAdjustment: 3_000, otherCredit: 500, tdsRate: 2,
    });
    expect(withoutGst).toMatchObject({
      taxBase: 95_000, taxableAmount: 89_500, gstAmount: 0, invoiceTotal: 89_500,
      tdsAmount: 1_900, netPayable: 87_600,
    });
    const withGst = calculateEquipmentHireFinancials({
      grossHire: 100_000, breakdownDeduction: 5_000, hsdRecovery: 2_000,
      otherDebit: 1_000, advanceAdjustment: 3_000, otherCredit: 500, gstRate: 18, tdsRate: 2,
    });
    expect(withGst).toMatchObject({
      taxBase: 95_000, taxableAmount: 89_500, gstAmount: 17_100, invoiceTotal: 106_600,
      tdsAmount: 1_900, netPayable: 104_700,
    });
  });

  it("reproduces the exact saved commercial snapshot at approval, including GST", () => {
    const saved = calculateEquipmentHireFinancialsLegacy({
      grossHire: 31_000, breakdownDeduction: 1_000, hsdRecovery: 600,
      otherDebit: 200, advanceAdjustment: 1_500, otherCredit: 50,
      gstRate: 18, tdsRate: 1,
    });
    const approved = calculateEquipmentHireFinancialsLegacy({
      grossHire: saved.grossHire, breakdownDeduction: saved.breakdownDeduction,
      hsdRecovery: saved.hsdRecovery, otherDebit: saved.otherDebit,
      advanceAdjustment: saved.advanceAdjustment, otherCredit: saved.otherCredit,
      gstRate: saved.gstRate, tdsRate: saved.tdsRate,
    });
    expect(approved).toMatchObject({
      taxableAmount: saved.taxableAmount,
      gstAmount: saved.gstAmount,
      invoiceTotal: saved.invoiceTotal,
      tdsAmount: saved.tdsAmount,
      netPayable: saved.netPayable,
    });
  });

  it("can freeze the master fuel norm/unit in a zero-activity calculation", () => {
    const result = calculateHireGroup({
      terms: { billingBasis: "monthly", rate: 90_000, hireStartDate: "2026-09-01" },
      periodFrom: "2026-09-01", periodTo: "2026-09-30", activities: [],
      dieselNormOverride: 3.5, dieselNormBasisOverride: "L/hr",
    });
    expect(result.diesel).toMatchObject({ consumptionNorm: 3.5, normBasis: "L/hr" });
  });
});