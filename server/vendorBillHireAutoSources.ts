import {
  calculateHireGroup,
  hireActivityMatchesPulledSite,
} from "@shared/hireBilling";
import { hireRateCardTerms } from "@shared/hireRateCards";
import { vendorBillItemMatchesSite } from "@shared/siteName";

type HireAutoSourceDependencies = {
  getHireActivities: (vendorName: string, from: string, to: string) => Promise<any[]>;
  getRateCards: (vendorName: string) => Promise<any[]>;
  getHireStatement: (id: number) => Promise<any>;
  resolveVendorAliases: (vendorName: string) => Promise<string[]>;
};

const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const vendorKey = (value: unknown) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const isDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const within = (value: string, from: string, to: string) => value >= from && value <= to;
const close = (left: unknown, right: number) => {
  const value = Number(left);
  return Number.isFinite(value) && Math.abs(value - right) <= 0.01;
};

/**
 * Hire-generated source rows are verified against the same pulled group and
 * operational evidence used to calculate the hire bill, not the generic
 * material/transport auto-item list.
 */
export async function validateVendorBillHireAutoSources(
  input: any,
  selectedSiteName: string | null,
  dependencies: HireAutoSourceDependencies,
): Promise<string | null> {
  const items = input.items || [];
  const hireGroupItems = items.filter((item: any) => String(item.source || "").toLowerCase().startsWith("auto:hire_group:"));
  const operatorBataItems = items.filter((item: any) => String(item.source || "").toLowerCase().startsWith("auto:hire_operator_bata:"));
  const hsdPrefixItems = items.filter((item: any) => String(item.source || "").toLowerCase().startsWith("auto:hire_hsd_reimbursement:"));
  const malformedHsd = hsdPrefixItems.find((item: any) => item.sourceType !== "hire_hsd_reimbursement");
  if (malformedHsd) {
    const vehicle = String(malformedHsd.description || malformedHsd.equipmentId || "vehicle");
    const date = String(malformedHsd.date || "").slice(0, 10) || "unknown date";
    return `HSD reimbursement for ${vehicle} on ${date} must use the HSD reimbursement item type.`;
  }
  if (!hireGroupItems.length && !operatorBataItems.length) return null;

  const groups = input.hireGroups || [];
  const periodFrom = String(input.periodFrom || "");
  const periodTo = String(input.periodTo || "");
  if (!input.vendorName || !isDate(periodFrom) || !isDate(periodTo)) {
    const item = hireGroupItems[0] || operatorBataItems[0];
    return `Hire item for ${item.description || item.equipmentId || "vehicle"} on ${String(item.date || "").slice(0, 10) || "unknown date"} needs a vendor and bill period.`;
  }

  const [activityRows, cards, aliases] = await Promise.all([
    dependencies.getHireActivities(input.vendorName, periodFrom, periodTo),
    dependencies.getRateCards(input.vendorName),
    dependencies.resolveVendorAliases(input.vendorName),
  ]);
  const vendorNames = new Set([input.vendorName, ...aliases].map(vendorKey));
  const equipmentById = new Map<number, any>();
  for (const row of activityRows) {
    if (row.source === "equipment_default" && Number.isInteger(Number(row.equipmentId))) {
      equipmentById.set(Number(row.equipmentId), row.equipment || row);
    }
  }
  const termsByGroup = new Map<any, any>();
  const getTerms = async (group: any) => {
    if (termsByGroup.has(group)) return termsByGroup.get(group);
    const card = cards.find((row: any) =>
      Number(row.id) === Number(group.rateCardId) &&
      row.category === "equipment_hire" &&
      String(row.hireBasis || "").toLowerCase() === group.basis);
    const statement = group.hireStatementId
      ? await dependencies.getHireStatement(Number(group.hireStatementId))
      : null;
    const frozenTerms = (statement?.calculationSnapshot as any)?.terms;
    const cardTerms = card ? hireRateCardTerms(card) : null;
    const terms = group.rateCardId != null ? cardTerms : frozenTerms || cardTerms;
    termsByGroup.set(group, terms);
    return terms;
  };
  const fail = (item: any, equipment: any, date: string, detail: string) =>
    `Hire item for ${equipment?.registrationNumber || equipment?.name || item.description || `equipment ${item.equipmentId}`} on ${date}: ${detail}`;
  const groupSiteMatches = (group: any, item: any) => {
    if (!group.siteName || !item.siteName) return false;
    const labels = String(group.siteName).split(" · ").map((label: string) =>
      label.replace(/^SITE\*?\s*:\s*/i, "").trim());
    return labels.some((label: string) => vendorBillItemMatchesSite(item.siteName, label)) &&
      (!selectedSiteName || vendorBillItemMatchesSite(group.siteName, selectedSiteName));
  };
  const activityIsBillable = (row: any) =>
    (row.source === "dpr_log" || row.source === "plant_usage") &&
    row.status !== "open" && !row.isDeleted && !row.deletedAt && !row.isCancelled && !row.cancelledAt;
  const inSelectedVendor = (equipment: any) =>
    !!equipment && [equipment.vendorName, equipment.linkedVendorName]
      .some(name => name && vendorNames.has(vendorKey(name)));

  const seenDaily = new Set<string>();
  for (const item of hireGroupItems) {
    const date = String(item.date || "").slice(0, 10);
    const equipmentId = Number(item.equipmentId);
    const equipment = equipmentById.get(equipmentId);
    const sourceTail = String(item.source).slice("auto:hire_group:".length);
    const separator = sourceTail.lastIndexOf(":");
    const groupId = separator > 0 ? sourceTail.slice(0, separator) : "";
    const activityId = separator > 0 ? Number(sourceTail.slice(separator + 1)) : NaN;
    const key = `${equipmentId}|${date}`;
    if (seenDaily.has(key)) return fail(item, equipment, date || "unknown date", "only one hire line is allowed per vehicle and date.");
    seenDaily.add(key);

    const matchingGroups = groups.filter((group: any) =>
      String(group.id || "") === groupId &&
      Number(group.equipmentId) === equipmentId &&
      group.basis !== "monthly" &&
      group.periodFrom >= periodFrom && group.periodTo <= periodTo &&
      isDate(group.periodFrom) && isDate(group.periodTo) &&
      isDate(date) && within(date, group.periodFrom, group.periodTo) &&
      groupSiteMatches(group, item));
    if (matchingGroups.length !== 1) {
      return fail(item, equipment, date || "unknown date", "it must match one pulled non-monthly hire group, period and site.");
    }
    if (!inSelectedVendor(equipment)) {
      return fail(item, equipment, date, "the vehicle is not assigned to this vendor.");
    }
    if (!Number.isInteger(activityId) || Number(item.sourceId) !== activityId ||
        item.sourceType !== "dpr_hire_group" ||
        (selectedSiteName && !vendorBillItemMatchesSite(item.siteName, selectedSiteName))) {
      return fail(item, equipment, date, "the source, vehicle or selected site is invalid.");
    }
    const group = matchingGroups[0];
    const activities = activityRows.filter((row: any) =>
      activityIsBillable(row) &&
      Number(row.equipmentId) === equipmentId &&
      Number(row.sourceId) === activityId &&
      String(row.businessDate || "").slice(0, 10) === date &&
      hireActivityMatchesPulledSite(row, group.siteName));
    if (activities.length !== 1) {
      return fail(item, equipment, date, "no single live DPR or plant-usage activity matches this line.");
    }
    const terms = await getTerms(group);
    if (!terms || terms.billingBasis !== group.basis || !(Number(terms.rate) > 0) ||
        !vendorNames.has(vendorKey(terms.vendorName || input.vendorName))) {
      return fail(item, equipment, date, "the pulled hire rate or vendor terms are no longer valid.");
    }
    const activity = activities[0];
    let quantity: number;
    if (group.basis === "daily") {
      const decision = (group.dailyDecisions || []).find((row: any) => row.date === date);
      if (decision?.decision === "exclude") return fail(item, equipment, date, "an excluded day cannot be billed.");
      quantity = decision?.decision === "half_day" ? 0.5 : 1;
    } else if (group.basis === "hourly") {
      quantity = Math.max(0, Number(activity.hoursOrKmRun) || 0);
    } else {
      const decision = (group.tripDecisions || []).find((row: any) =>
        row.source === activity.source && Number(row.sourceId) === activityId);
      if (decision?.selected === false) return fail(item, equipment, date, "an excluded trip activity cannot be billed.");
      quantity = Math.max(0, Number(decision?.correctedTrips ?? activity.numberOfTrips) || 0);
    }
    const rate = Number(terms.rate);
    if (!(quantity > 0) || !close(item.qty, quantity) || !close(item.rate, rate) ||
        !close(item.amount, money(quantity * rate))) {
      return fail(item, equipment, date, `quantity, rate and amount must match the verified ${quantity} × ₹${rate.toFixed(2)} hire charge.`);
    }
  }

  for (const item of operatorBataItems) {
    const match = String(item.source).match(/^auto:hire_operator_bata:(\d+):(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/);
    const equipmentId = Number(match?.[1] || item.equipmentId);
    const periodStart = match?.[2] || "";
    const periodEnd = match?.[3] || "";
    const date = String(item.date || periodEnd).slice(0, 10) || "unknown date";
    const equipment = equipmentById.get(equipmentId);
    const matchingGroups = groups.filter((group: any) =>
      Number(group.equipmentId) === equipmentId &&
      group.basis !== "monthly" &&
      group.periodFrom === periodStart && group.periodTo === periodEnd &&
      group.periodFrom >= periodFrom && group.periodTo <= periodTo &&
      groupSiteMatches(group, item));
    if (!match || matchingGroups.length !== 1 || !inSelectedVendor(equipment)) {
      return fail(item, equipment, date, "it must match one pulled non-monthly hire group, period and site.");
    }
    const group = matchingGroups[0];
    if (selectedSiteName && !vendorBillItemMatchesSite(item.siteName, selectedSiteName)) {
      return fail(item, equipment, date, "the operator-bata site does not match the selected site.");
    }
    const terms = await getTerms(group);
    const rate = Number(terms?.operatorBata);
    if (!terms || terms.billingBasis !== group.basis || !Number.isFinite(rate) || rate <= 0) {
      return fail(item, equipment, date, "the pulled terms do not include a valid operator-bata rate.");
    }
    const activities = activityRows.filter((row: any) =>
      ["dpr_log", "plant_usage", "site_material_trip", "bulk_transport_trip"].includes(row.source) &&
      row.status !== "open" && !row.isDeleted && !row.deletedAt && !row.isCancelled && !row.cancelledAt &&
      Number(row.equipmentId) === equipmentId &&
      within(String(row.businessDate || "").slice(0, 10), periodStart, periodEnd) &&
      hireActivityMatchesPulledSite(row, group.siteName));
    const calculation = calculateHireGroup({
      terms, periodFrom: periodStart, periodTo: periodEnd, activities,
      dailyDecisions: group.dailyDecisions,
      tripDecisions: group.tripDecisions,
      exceptionDecisions: group.exceptionDecisions,
    });
    let quantity = 0;
    if (group.basis === "daily") {
      const workedDates = Array.from(new Set(activities
        .filter((row: any) => row.source === "dpr_log" || row.source === "plant_usage")
        .map((row: any) => String(row.businessDate).slice(0, 10))));
      quantity = workedDates.reduce((sum, workedDate) =>
        sum + (group.dailyDecisions?.find((decision: any) => decision.date === workedDate)?.decision === "exclude"
          ? 0
          : group.dailyDecisions?.find((decision: any) => decision.date === workedDate)?.decision === "half_day" ? 0.5 : 1), 0);
    } else if (group.basis === "hourly") {
      quantity = new Set(activities.filter((row: any) =>
        (row.source === "dpr_log" || row.source === "plant_usage") && Number(row.hoursOrKmRun) > 0,
      ).map((row: any) => String(row.businessDate).slice(0, 10))).size;
    } else {
      quantity = new Set(calculation.decisions.trip
        .filter(decision => Number(decision.acceptedTrips) > 0)
        .map(decision => decision.businessDate)).size;
    }
    if (!(quantity > 0) || !close(item.qty, quantity) || !close(item.rate, rate) ||
        !close(item.amount, money(quantity * rate))) {
      return fail(item, equipment, date, `operator-bata quantity and amount must match ${quantity} worked days at ₹${rate.toFixed(2)}.`);
    }
  }

  return null;
}
