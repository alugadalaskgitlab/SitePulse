/**
 * Pure hired-equipment statement calculation.  It deliberately has no
 * database dependency: callers pass canonical operational rows and persist
 * the resulting snapshot/exception decisions themselves.
 */
import { getBaseSiteName, vendorBillItemMatchesSite } from "./siteName";
import { isEquipmentUsageStatus, resolveFleetStatusDay, type EquipmentStatusRecord, type EquipmentUsageStatus } from "./equipmentStatus";

export type HireBillingBasis = "monthly" | "daily" | "hourly" | "trip";
export type MonthlyDivisorType = "calendar" | "30" | "custom";
export type HireExceptionDecision = "full_day" | "half_day" | "hours" | "none" | "manual";

export interface HireTerms {
  billingBasis: HireBillingBasis;
  rate: number;
  hireStartDate?: string | null;
  hireEndDate?: string | null;
  monthlyDivisorType?: MonthlyDivisorType | null;
  monthlyDivisor?: number | null;
  breakdownDeductionEnabled?: boolean | null;
  dieselResponsibility?: "hlc" | "vendor" | string | null;
  /**
   * An expressly chosen commercial day length for a breakdown calculation.
   * It is deliberately never defaulted: a bill reviewer must select 10–12
   * hours when using an actual downtime-hours deduction.
   */
  breakdownHoursPerDay?: number | null;
  /**
   * A bill-specific allowance, not an Equipment Master setting.  It is counted
   * once per breakdown date in the billed period and frozen in the bill
   * snapshot with the reviewer decisions.
   */
  breakdownGraceDays?: number | null;
  /** VB10 availability workflow only; legacy/register calculations retain review semantics. */
  automaticMonthlyBreakdownDeductions?: boolean | null;
  /** New Vendor Bill flow only; legacy statements keep their frozen exception set. */
  includeNewOperationalStatusExceptions?: boolean | null;
}

export interface HireUsage {
  id?: number;
  date: string;
  entryType?: string | null;
  hoursOrKmRun?: number | null;
  numberOfTrips?: number | null;
  status?: string | null;
  source?: "dpr_log" | "plant_usage";
  usageStatus?: EquipmentUsageStatus | null;
  usageStatusReason?: string | null;
  plantUsageId?: number | null;
}

export interface HireMaintenance {
  id?: number;
  date: string;
  eventType?: string | null;
  description?: string | null;
  downtimeHours?: number | null;
}

export interface HireExceptionDecisionInput {
  sourceType: "usage" | "maintenance" | "manual";
  sourceId?: number | null;
  exceptionType?: string;
  date?: string;
  decision?: HireExceptionDecision;
  /** Used only when decision is manual. */
  manualDeductionAmount?: number | null;
  remarks?: string | null;
}

export interface HireDailyDecision {
  date: string;
  decision: "full_day" | "half_day" | "exclude";
  reason?: string | null;
}

export interface HireBillingException {
  sourceType: "usage" | "maintenance" | "manual";
  sourceId?: number;
  exceptionType: "open_usage" | "missing_hours" | "invalid_trips" | "breakdown" | "operator_unavailable" | "manual";
  date?: string;
  description: string;
  downtimeHours?: number;
  decision?: HireExceptionDecision;
  manualDeductionAmount?: number;
  suggestedDeductionAmount?: number;
  suggestionWorkings?: {
    date: string;
    dayRate?: number;
    contractRate?: number;
    divisor?: number;
    divisorLabel?: string;
    amount?: number;
    hours?: number;
    rateCalculation?: string;
    unavailableReason?: string;
  };
  deductionAmount: number;
}

export interface HireBillingInput {
  terms: HireTerms;
  periodFrom: string;
  periodTo: string;
  usage?: readonly HireUsage[];
  maintenance?: readonly HireMaintenance[];
  /** Daily attendance defaults to full; this is its explicit half-day override. */
  dailyDecisions?: readonly HireDailyDecision[];
  exceptionDecisions?: readonly HireExceptionDecisionInput[];
}

export interface HireBillingResult {
  periodFrom: string;
  periodTo: string;
  billablePeriodFrom?: string;
  billablePeriodTo?: string;
  quantity: number;
  payableDays: readonly { date: string; fraction: 1 | 0.5 | 0; reason?: string }[];
  grossAmount: number;
  deductionAmount: number;
  netAmount: number;
  exceptions: HireBillingException[];
  requiresReview: boolean;
  /** The only permitted lifecycle for this calculated statement. */
  workflow: readonly ("draft" | "reviewed" | "approved" | "billed")[];
}

/** The common date-overlap rule for an existing hire agreement. */
export function hirePeriodOverlaps(
  equipment: { hireStartDate?: string | null; hireEndDate?: string | null },
  periodFrom: string,
  periodTo: string,
): boolean {
  return (!equipment.hireStartDate || equipment.hireStartDate <= periodTo) &&
    (!equipment.hireEndDate || equipment.hireEndDate >= periodFrom);
}

/**
 * Normal vendor-bill discovery requires a started hire and active period.
 * Monthly terms still come from Equipment Master; nonmonthly basis and rate
 * are supplied by the vendor's hire rate card. The register retains its legacy
 * treatment of a blank start date.
 */
export function isEquipmentHireBillEligible(
  equipment: {
    ownership?: string | null;
    vendorName?: string | null;
    hireBillingBasis?: string | null;
    hireRate?: number | null;
    hireStartDate?: string | null;
    hireEndDate?: string | null;
  },
  periodFrom: string,
  periodTo: string,
): boolean {
  const isMonthly = String(equipment.hireBillingBasis || "").toLowerCase() === "monthly";
  return equipment.ownership === "hired" &&
    !!equipment.vendorName?.trim() &&
    (!isMonthly || (Number.isFinite(Number(equipment.hireRate)) && Number(equipment.hireRate) > 0)) &&
    !!equipment.hireStartDate &&
    (!equipment.hireEndDate || equipment.hireStartDate <= equipment.hireEndDate) &&
    hirePeriodOverlaps(equipment, periodFrom, periodTo);
}

export function planHireRegisterRows<
  TStatement extends { equipmentId: number; periodFrom: string; periodTo: string },
  TEquipment extends { id: number; hireStartDate?: string | null; hireEndDate?: string | null },
>(
  statements: readonly TStatement[],
  configuredEquipment: readonly TEquipment[],
  periodFrom: string,
  periodTo: string,
): { persistedStatements: TStatement[]; transientEquipment: TEquipment[] } {
  const persistedStatements = statements.filter(statement =>
    statement.periodFrom <= periodTo && statement.periodTo >= periodFrom
  );
  const equipmentWithStatement = new Set(persistedStatements.map(statement => statement.equipmentId));
  const transientEquipment = configuredEquipment.filter(equipment =>
    !equipmentWithStatement.has(equipment.id) &&
    hirePeriodOverlaps(equipment, periodFrom, periodTo)
  );
  return { persistedStatements, transientEquipment };
}

const DAY_MS = 86_400_000;
const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * The one commercial sequence for the equipment-hire straight form.  It is
 * deliberately independent of vendor-bill item rows: those are presentation
 * lines, while these saved figures are the approval/export source of truth.
 * TDS remains on the pre-GST taxable amount, matching the established vendor
 * bill calculation.
 */
export interface EquipmentHireFinancialInput {
  grossHire: number;
  breakdownDeduction?: number | null;
  hsdRecovery?: number | null;
  otherDebit?: number | null;
  advanceAdjustment?: number | null;
  otherCredit?: number | null;
  gstRate?: number | null;
  tdsRate?: number | null;
  paid?: number | null;
}

export interface EquipmentHireFinancials {
  grossHire: number;
  breakdownDeduction: number;
  hsdRecovery: number;
  otherDebit: number;
  advanceAdjustment: number;
  otherCredit: number;
  taxBase: number;
  taxableAmount: number;
  gstRate: number;
  gstAmount: number;
  invoiceTotal: number;
  tdsRate: number;
  tdsAmount: number;
  netPayable: number;
  paid: number;
  balanceThisBill: number;
}

export function calculateHireTaxBase(input: Pick<EquipmentHireFinancialInput, "grossHire" | "breakdownDeduction">): number {
  const nonNegative = (value: number | null | undefined) =>
    Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
  return money(Math.max(0, nonNegative(input.grossHire) - nonNegative(input.breakdownDeduction)));
}

export function sumHireTaxBases(
  groups: ReadonlyArray<Pick<EquipmentHireFinancialInput, "grossHire" | "breakdownDeduction">>,
): number {
  return money(groups.reduce((sum, group) => sum + calculateHireTaxBase(group), 0));
}

export function replaceHireNetAmountsWithTaxBases(
  currentBase: number,
  replacements: ReadonlyArray<{ netAmount: number; taxBase: number }>,
): number {
  if (replacements.length === 0) return currentBase;
  return money(currentBase + replacements.reduce((sum, item) => sum + item.taxBase - item.netAmount, 0));
}

export function calculateEquipmentHireFinancials(input: EquipmentHireFinancialInput): EquipmentHireFinancials {
  const nonNegative = (value: number | null | undefined) => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
  const grossHire = money(nonNegative(input.grossHire));
  const breakdownDeduction = money(nonNegative(input.breakdownDeduction));
  const hsdRecovery = money(nonNegative(input.hsdRecovery));
  const otherDebit = money(nonNegative(input.otherDebit));
  const advanceAdjustment = money(nonNegative(input.advanceAdjustment));
  const otherCredit = money(nonNegative(input.otherCredit));
  const gstRate = money(nonNegative(input.gstRate));
  const tdsRate = money(nonNegative(input.tdsRate));
  const taxBase = calculateHireTaxBase({ grossHire, breakdownDeduction });
  const taxableAmount = money(grossHire - breakdownDeduction - hsdRecovery - otherDebit - advanceAdjustment + otherCredit);
  const gstAmount = money(taxBase * gstRate / 100);
  const invoiceTotal = money(taxableAmount + gstAmount);
  const tdsAmount = money(taxBase * tdsRate / 100);
  const netPayable = money(invoiceTotal - tdsAmount);
  const paid = money(nonNegative(input.paid));
  return {
    grossHire, breakdownDeduction, hsdRecovery, otherDebit, advanceAdjustment, otherCredit,
    taxBase, taxableAmount, gstRate, gstAmount, invoiceTotal, tdsRate, tdsAmount, netPayable, paid,
    balanceThisBill: money(netPayable - paid),
  };
}

/**
 * Preserves the original saved-statement calculation for read-only historical
 * bills and previews. New/draft billing must use calculateEquipmentHireFinancials.
 */
export function calculateEquipmentHireFinancialsLegacy(input: EquipmentHireFinancialInput): EquipmentHireFinancials {
  const nonNegative = (value: number | null | undefined) =>
    Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
  const grossHire = money(nonNegative(input.grossHire));
  const breakdownDeduction = money(nonNegative(input.breakdownDeduction));
  const hsdRecovery = money(nonNegative(input.hsdRecovery));
  const otherDebit = money(nonNegative(input.otherDebit));
  const advanceAdjustment = money(nonNegative(input.advanceAdjustment));
  const otherCredit = money(nonNegative(input.otherCredit));
  const gstRate = money(nonNegative(input.gstRate));
  const tdsRate = money(nonNegative(input.tdsRate));
  const taxableAmount = money(Math.max(0, grossHire - breakdownDeduction - hsdRecovery - otherDebit - advanceAdjustment + otherCredit));
  const gstAmount = money(taxableAmount * gstRate / 100);
  const invoiceTotal = money(taxableAmount + gstAmount);
  const tdsAmount = money(taxableAmount * tdsRate / 100);
  const netPayable = money(invoiceTotal - tdsAmount);
  const paid = money(nonNegative(input.paid));
  return {
    grossHire, breakdownDeduction, hsdRecovery, otherDebit, advanceAdjustment, otherCredit,
    taxBase: taxableAmount, taxableAmount, gstRate, gstAmount, invoiceTotal, tdsRate, tdsAmount, netPayable, paid,
    balanceThisBill: money(Math.max(0, netPayable - paid)),
  };
}
const dateAtUtc = (value: string) => Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`);
const iso = (value: number) => new Date(value).toISOString().slice(0, 10);
const isValidDate = (value: string | null | undefined) =>
  typeof value === "string" && Number.isFinite(dateAtUtc(value));
const overlap = (date: string, from: number, to: number) =>
  isValidDate(date) && dateAtUtc(date) >= from && dateAtUtc(date) <= to;

function exceptionKey(value: Pick<HireBillingException, "sourceType" | "sourceId" | "exceptionType" | "date">) {
  return `${value.sourceType}:${value.sourceId ?? ""}:${value.exceptionType}:${value.date ?? ""}`;
}

export function monthlyHireSegments(from: number, to: number): Array<{ from: number; to: number }> {
  const segments: Array<{ from: number; to: number }> = [];
  let cursor = from;
  while (cursor <= to) {
    const start = new Date(cursor);
    const nextMonth = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
    const monthEnd = nextMonth - DAY_MS;
    const segmentEnd = Math.min(to, monthEnd);
    segments.push({ from: cursor, to: segmentEnd });
    cursor = segmentEnd + DAY_MS;
  }
  return segments;
}

export function monthlyGross(from: number, to: number, terms: HireTerms): number {
  let result = 0;
  for (const segment of monthlyHireSegments(from, to)) {
    const cursor = segment.from;
    const segmentEnd = segment.to;
    const start = new Date(cursor);
    const monthStart = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1);
    const nextMonth = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
    const monthEnd = nextMonth - DAY_MS;
    const days = Math.round((segmentEnd - cursor) / DAY_MS) + 1;
    const daysInMonth = Math.round((monthEnd - monthStart) / DAY_MS) + 1;
    // A complete calendar month always earns its agreed monthly rate.  The
    // divisor applies only to a partial month, avoiding a 31/30 overcharge.
    if (cursor === monthStart && segmentEnd === monthEnd) result += terms.rate;
    else {
      const divisor = terms.monthlyDivisorType === "calendar"
        ? daysInMonth
        : terms.monthlyDivisorType === "custom" && (terms.monthlyDivisor ?? 0) > 0
          ? terms.monthlyDivisor!
          : 30;
      result += terms.rate * days / divisor;
    }
  }
  return money(result);
}

export function monthlyDailyRate(date: string | undefined, terms: HireTerms): number {
  if (terms.monthlyDivisorType === "custom" && (terms.monthlyDivisor ?? 0) > 0) return terms.rate / terms.monthlyDivisor!;
  if (terms.monthlyDivisorType === "calendar" && date && isValidDate(date)) {
    const value = new Date(dateAtUtc(date));
    return terms.rate / new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
  }
  return terms.rate / 30;
}

function operatorUnavailableDayRate(date: string, terms: HireTerms): {
  dayRate?: number;
  contractRate?: number;
  divisor?: number;
  divisorLabel?: string;
  unavailableReason?: string;
} {
  if (!Number.isFinite(terms.rate) || terms.rate <= 0) {
    return { unavailableReason: "The applicable hire rate is unavailable." };
  }
  if (terms.billingBasis !== "monthly") {
    if (terms.billingBasis !== "daily") {
      return { unavailableReason: "A daily conversion is not defined for hourly or trip hire rates." };
    }
    return {
      dayRate: terms.rate,
      contractRate: terms.rate,
      divisor: 1,
      divisorLabel: "1 agreed day",
    };
  }

  let divisor: number | undefined;
  let divisorLabel: string | undefined;
  if (terms.monthlyDivisorType === "30") {
    divisor = 30;
    divisorLabel = "30 days";
  } else if (terms.monthlyDivisorType === "calendar" && isValidDate(date)) {
    const value = new Date(dateAtUtc(date));
    divisor = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
    divisorLabel = `${divisor} calendar days`;
  } else if (terms.monthlyDivisorType === "custom" &&
      Number.isFinite(terms.monthlyDivisor) && (terms.monthlyDivisor ?? 0) > 0) {
    divisor = terms.monthlyDivisor!;
    divisorLabel = `${divisor} custom days`;
  }

  if (!divisor) return { unavailableReason: "The applicable monthly divisor is unavailable." };
  return {
    dayRate: money(terms.rate / divisor),
    contractRate: terms.rate,
    divisor,
    divisorLabel,
  };
}

/** Calculates a constrained statement without mutating any supplied record. */
export function calculateHireBilling(input: HireBillingInput): HireBillingResult {
  const { terms } = input;
  if (!isValidDate(input.periodFrom) || !isValidDate(input.periodTo)) throw new Error("A valid statement period is required.");
  if (dateAtUtc(input.periodFrom) > dateAtUtc(input.periodTo)) throw new Error("Statement periodFrom must be on or before periodTo.");
  if (!Number.isFinite(terms.rate) || terms.rate < 0) throw new Error("Hire rate must be a non-negative number.");
  for (const decision of input.exceptionDecisions ?? []) {
    if (decision.decision === "hours" && (decision.sourceType !== "maintenance" || !decision.sourceId)) {
      throw new Error("Actual downtime hours can be applied only to an identified maintenance breakdown.");
    }
    if (decision.exceptionType === "operator_unavailable" && decision.decision === "manual" &&
        (!Number.isFinite(decision.manualDeductionAmount) || (decision.manualDeductionAmount ?? -1) < 0)) {
      throw new Error("An explicit non-negative operator-unavailability deduction amount is required.");
    }
  }

  if ((terms.hireStartDate && !isValidDate(terms.hireStartDate)) || (terms.hireEndDate && !isValidDate(terms.hireEndDate))) throw new Error("Hire dates must be valid ISO dates.");
  const constrainedFrom = Math.max(dateAtUtc(input.periodFrom), terms.hireStartDate ? dateAtUtc(terms.hireStartDate) : -Infinity);
  const constrainedTo = Math.min(dateAtUtc(input.periodTo), terms.hireEndDate ? dateAtUtc(terms.hireEndDate) : Infinity);
  if (constrainedFrom > constrainedTo) {
    return { periodFrom: input.periodFrom, periodTo: input.periodTo, quantity: 0, payableDays: [], grossAmount: 0, deductionAmount: 0, netAmount: 0, exceptions: [], requiresReview: false, workflow: ["draft", "approved", "billed"] };
  }

  const periodUsage = (input.usage ?? []).filter(row => overlap(row.date, constrainedFrom, constrainedTo));
  const exceptions: HireBillingException[] = [];
  const usage = periodUsage.filter(row => {
    if (terms.billingBasis === "monthly" || row.status !== "open") return true;
    exceptions.push({
      sourceType: "usage",
      sourceId: row.id,
      exceptionType: "open_usage",
      date: row.date,
      description: "Open equipment movement/usage is not billable until it is closed.",
      deductionAmount: 0,
    });
    return false;
  });
  let payableDays: { date: string; fraction: 1 | 0.5 | 0; reason?: string }[] = [];
  let quantity = 0;
  let grossAmount = 0;

  if (terms.billingBasis === "monthly") {
    quantity = 1;
    grossAmount = monthlyGross(constrainedFrom, constrainedTo, terms);
  } else if (terms.billingBasis === "daily") {
    // Segments entered on the same operational date are one payable day.
    const decisions = new Map((input.dailyDecisions ?? []).map(value => [value.date, value]));
    payableDays = Array.from(new Set(usage.map(row => row.date.slice(0, 10)))).sort().map(date => {
      const decision = decisions.get(date);
      return { date, fraction: decision?.decision === "exclude" ? 0 : decision?.decision === "half_day" ? 0.5 : 1, reason: decision?.reason ?? undefined };
    });
    quantity = payableDays.reduce((total, day) => total + day.fraction, 0);
    grossAmount = money(quantity * terms.rate);
  } else if (terms.billingBasis === "hourly") {
    for (const row of usage) {
      if (typeof row.hoursOrKmRun === "number" && Number.isFinite(row.hoursOrKmRun) && row.hoursOrKmRun > 0) quantity += row.hoursOrKmRun;
      else exceptions.push({ sourceType: "usage", sourceId: row.id, exceptionType: "missing_hours", date: row.date, description: "Usage has missing or nonpositive reliable hours/KM.", deductionAmount: 0 });
    }
    grossAmount = money(quantity * terms.rate);
  } else {
    for (const row of usage) {
      if (row.entryType === "trip_based" && typeof row.numberOfTrips === "number" && Number.isFinite(row.numberOfTrips) && row.numberOfTrips > 0) quantity += row.numberOfTrips;
      else exceptions.push({ sourceType: "usage", sourceId: row.id, exceptionType: "invalid_trips", date: row.date, description: "Only trip_based usage with a positive numberOfTrips is billable.", deductionAmount: 0 });
    }
    grossAmount = money(quantity * terms.rate);
  }

  for (const row of input.maintenance ?? []) {
    if (row.eventType === "breakdown" && overlap(row.date, constrainedFrom, constrainedTo)) {
      exceptions.push({ sourceType: "maintenance", sourceId: row.id, exceptionType: "breakdown", date: row.date, description: row.description || "Equipment breakdown requires review.", downtimeHours: row.downtimeHours ?? undefined, deductionAmount: 0 });
    }
  }

  const usageStatusRowsByDate = new Map<string, HireUsage[]>();
  if (terms.includeNewOperationalStatusExceptions === true) {
    for (const row of periodUsage) {
      if (row.status === "open" || !isEquipmentUsageStatus(row.usageStatus) || !row.id) continue;
      const date = row.date.slice(0, 10);
      usageStatusRowsByDate.set(date, [...(usageStatusRowsByDate.get(date) ?? []), row]);
    }
  }
  const maintenanceBreakdownDates = new Set(exceptions
    .filter(item => item.sourceType === "maintenance" && item.exceptionType === "breakdown" && item.date)
    .map(item => item.date!));
  usageStatusRowsByDate.forEach((rows, date) => {
    const plantUsageIds = new Set(rows.filter(row => row.source === "plant_usage").map(row => Number(row.id)));
    const canonicalRows = rows.filter(row =>
      row.source !== "dpr_log" || row.plantUsageId == null || !plantUsageIds.has(Number(row.plantUsageId))
    );
    const statusRecords: EquipmentStatusRecord[] = canonicalRows.map(row => ({
      source: row.source ?? "plant_usage",
      recordId: Number(row.id),
      equipmentId: 0,
      date,
      status: row.usageStatus ?? null,
      reason: row.usageStatusReason ?? null,
      plantUsageId: row.plantUsageId ?? null,
    }));
    const resolved = resolveFleetStatusDay(date, statusRecords);
    if (!isEquipmentUsageStatus(resolved.status)) return;
    const winner = canonicalRows
      .filter(row => row.usageStatus === resolved.status)
      .sort((a, b) => {
        if (a.source !== b.source) return a.source === "dpr_log" ? -1 : 1;
        return Number(b.id) - Number(a.id);
      })[0];
    if (!winner) return;
    if (resolved.status === "idle_no_operator") {
      exceptions.push({
        sourceType: "usage",
        sourceId: winner.id,
        exceptionType: "operator_unavailable",
        date,
        description: resolved.reason || "Recorded DPR status: Operator / Driver Unavailable.",
        deductionAmount: 0,
      });
    } else if (resolved.status === "breakdown" && !maintenanceBreakdownDates.has(date)) {
      exceptions.push({
        sourceType: "usage",
        sourceId: winner.id,
        exceptionType: "breakdown",
        date,
        description: resolved.reason || "Recorded DPR status: Breakdown.",
        deductionAmount: 0,
      });
    }
  });

  // A reviewer may add a non-derived exception (for example an agreed
  // contractual deduction).  Operational exceptions are never fabricated.
  for (const decision of input.exceptionDecisions ?? []) {
    if (decision.sourceType === "manual") {
      if (!decision.date || !overlap(decision.date, constrainedFrom, constrainedTo)) {
        throw Object.assign(new Error("Manual exception dates must fall within the active billed period."), { code: "BAD_REQUEST" });
      }
      if (decision.decision === "manual" && !decision.remarks?.trim()) {
        throw Object.assign(new Error("A manual hire deduction needs a reason/reference."), { code: "BAD_REQUEST" });
      }
      exceptions.push({
        sourceType: "manual",
        sourceId: decision.sourceId ?? undefined,
        exceptionType: "manual",
        date: decision.date,
        description: decision.remarks || "Manual hire billing exception.",
        deductionAmount: 0,
      });
    }
  }

  const decisionByKey = new Map((input.exceptionDecisions ?? []).map(value => [
    exceptionKey({ sourceType: value.sourceType, sourceId: value.sourceId ?? undefined, exceptionType: (value.exceptionType ?? "manual") as HireBillingException["exceptionType"], date: value.date }),
    value,
  ]));
  // Monthly availability is payable on every active hire day.  A positive
  // breakdown is the one exception.  The agreed grace is deliberately
  // per-bill (rather than a mutable master field) and is consumed by dates,
  // not by duplicate maintenance records on the same date.
  const automaticMonthlyBreakdown = terms.billingBasis === "monthly" && terms.automaticMonthlyBreakdownDeductions === true;
  const graceDays = automaticMonthlyBreakdown && terms.breakdownDeductionEnabled
    ? Math.max(0, Math.floor(Number(terms.breakdownGraceDays) || 0))
    : 0;
  const autoMonthlyBreakdownKeys = new Set(
    Array.from(new Set(exceptions
      .filter(item => item.exceptionType === "breakdown" && item.date)
      .map(item => item.date!)))
      .sort()
      .slice(graceDays),
  );
  // A breakdown day is commercially one availability event even when several
  // maintenance records describe it. Select the first submitted explicit
  // source decision for that date, then mark every other source as a resolved
  // zero deduction. This avoids both a double charge and an invisible review
  // gap when the reviewer chose (for example) the second maintenance row.
  const explicitBreakdownDecisionByDate = new Map<string, HireExceptionDecisionInput>();
  for (const value of input.exceptionDecisions ?? []) {
    if (value.exceptionType === "breakdown" && value.date && !explicitBreakdownDecisionByDate.has(value.date)) {
      explicitBreakdownDecisionByDate.set(value.date, value);
    }
  }
  const mixedBreakdownSourceDates = new Set<string>();
  if (!automaticMonthlyBreakdown) {
    const breakdownSourcesByDate = new Map<string, Set<string>>();
    for (const item of exceptions) {
      if (item.exceptionType !== "breakdown" || !item.date) continue;
      const sources = breakdownSourcesByDate.get(item.date) ?? new Set<string>();
      sources.add(item.sourceType);
      breakdownSourcesByDate.set(item.date, sources);
    }
    breakdownSourcesByDate.forEach((sources, date) => {
      if (sources.has("maintenance") && sources.has("usage")) mixedBreakdownSourceDates.add(date);
    });
  }
  const countedMonthlyBreakdownDates = new Set<string>();
  let deductionAmount = 0;
  for (const item of exceptions) {
    let decision = decisionByKey.get(exceptionKey(item));
    if (!automaticMonthlyBreakdown && item.exceptionType === "breakdown" && item.date &&
        mixedBreakdownSourceDates.has(item.date)) {
      const chosen = explicitBreakdownDecisionByDate.get(item.date);
      if (chosen) {
        const chosenKey = exceptionKey({
          sourceType: chosen.sourceType,
          sourceId: chosen.sourceId ?? undefined,
          exceptionType: (chosen.exceptionType ?? "manual") as HireBillingException["exceptionType"],
          date: chosen.date,
        });
        if (exceptionKey(item) !== chosenKey) {
          decision = {
            sourceType: item.sourceType,
            sourceId: item.sourceId,
            exceptionType: item.exceptionType,
            date: item.date,
            decision: "none",
            remarks: "DUPLICATE BREAKDOWN SOURCE — DAY DECISION RECORDED ON LINKED EVENT",
          };
        }
      }
    }
    if (automaticMonthlyBreakdown && item.exceptionType === "breakdown" && item.date) {
      const chosen = explicitBreakdownDecisionByDate.get(item.date);
      const isChosenSource = chosen && exceptionKey(item) === exceptionKey({
        sourceType: chosen.sourceType, sourceId: chosen.sourceId ?? undefined,
        exceptionType: (chosen.exceptionType ?? "manual") as HireBillingException["exceptionType"], date: chosen.date,
      });
      if (chosen) {
        // Do not let source-record ordering discard a decision recorded against
        // a later duplicate maintenance event.
        decision = isChosenSource ? chosen : {
          sourceType: item.sourceType, sourceId: item.sourceId, exceptionType: item.exceptionType, date: item.date,
          decision: "none", remarks: "DUPLICATE BREAKDOWN SOURCE — DAY DECISION RECORDED ON LINKED EVENT",
        };
      } else if (countedMonthlyBreakdownDates.has(item.date)) {
        decision = {
          sourceType: item.sourceType, sourceId: item.sourceId, exceptionType: item.exceptionType, date: item.date,
          decision: "none", remarks: "DUPLICATE BREAKDOWN SOURCE — DAY ALREADY RESOLVED",
        };
      } else {
        // A grace date is still an explicit automatic no-deduction decision.
        // This makes it auditable and prevents an undecided maintenance event
        // passing bill verification merely because it is inside the allowance.
        decision = {
          sourceType: "maintenance", sourceId: item.sourceId, exceptionType: "breakdown", date: item.date,
          decision: autoMonthlyBreakdownKeys.has(item.date) ? "full_day" : "none",
          remarks: autoMonthlyBreakdownKeys.has(item.date)
            ? "AUTOMATIC BREAKDOWN DEDUCTION AFTER BILL GRACE"
            : "AUTOMATIC BILL BREAKDOWN GRACE — NO DEDUCTION",
        };
      }
      countedMonthlyBreakdownDates.add(item.date);
    }
    const operatorRate = item.exceptionType === "operator_unavailable" && item.date
      ? operatorUnavailableDayRate(item.date, terms)
      : undefined;
    if (operatorRate) {
      if (operatorRate.dayRate !== undefined) {
        item.suggestedDeductionAmount = operatorRate.dayRate;
        item.suggestionWorkings = {
          date: item.date!,
          dayRate: operatorRate.dayRate,
          contractRate: operatorRate.contractRate,
          divisor: operatorRate.divisor,
          divisorLabel: operatorRate.divisorLabel,
          amount: operatorRate.dayRate,
        };
      } else {
        item.suggestionWorkings = {
          date: item.date!,
          unavailableReason: operatorRate.unavailableReason,
        };
      }
    }
    if (!decision) continue;
    item.decision = decision.decision;
    item.manualDeductionAmount = decision.manualDeductionAmount ?? undefined;
    const breakdownBlocked = item.exceptionType === "breakdown" && !terms.breakdownDeductionEnabled;
    const dailyDeduction = breakdownBlocked ? 0 : terms.billingBasis === "monthly" ? monthlyDailyRate(item.date, terms) : terms.rate;
    const hourBasedDeduction = item.exceptionType === "breakdown" &&
      item.downtimeHours != null &&
      terms.breakdownHoursPerDay != null &&
      terms.breakdownHoursPerDay >= 10 &&
      terms.breakdownHoursPerDay <= 12
      ? money(dailyDeduction * item.downtimeHours / terms.breakdownHoursPerDay)
      : undefined;
    item.suggestedDeductionAmount = breakdownBlocked ? 0 : hourBasedDeduction;
    if (item.exceptionType === "breakdown" && hourBasedDeduction !== undefined && item.date) {
      let monthlyDivisor = 30;
      let monthlyDivisorLabel = "30 days";
      if (terms.billingBasis === "monthly" && terms.monthlyDivisorType === "calendar" && isValidDate(item.date)) {
        const value = new Date(dateAtUtc(item.date));
        monthlyDivisor = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
        monthlyDivisorLabel = `${monthlyDivisor} calendar days`;
      } else if (terms.billingBasis === "monthly" && terms.monthlyDivisorType === "custom" &&
          Number.isFinite(terms.monthlyDivisor) && (terms.monthlyDivisor ?? 0) > 0) {
        monthlyDivisor = terms.monthlyDivisor!;
        monthlyDivisorLabel = `${monthlyDivisor} custom days`;
      }
      item.suggestionWorkings = {
        date: item.date,
        dayRate: dailyDeduction,
        contractRate: terms.rate,
        divisor: terms.billingBasis === "monthly" ? monthlyDivisor : terms.breakdownHoursPerDay ?? undefined,
        divisorLabel: terms.billingBasis === "monthly"
          ? `${monthlyDivisorLabel}; then ${terms.breakdownHoursPerDay} hours per day`
          : `${terms.breakdownHoursPerDay} hours per day`,
        amount: hourBasedDeduction,
        hours: item.downtimeHours,
        rateCalculation: terms.billingBasis === "monthly"
          ? "monthly rate ÷ monthly divisor × actual downtime hours ÷ breakdown hours per day"
          : "agreed rate × actual downtime hours ÷ breakdown hours per day",
      };
    }
    if (item.exceptionType === "operator_unavailable") {
      item.suggestedDeductionAmount = operatorRate?.dayRate;
    }
    const deductionRate = item.exceptionType === "operator_unavailable"
      ? operatorRate?.dayRate ?? 0
      : dailyDeduction;
    item.deductionAmount = breakdownBlocked
      ? 0
      : money(decision.decision === "full_day" ? deductionRate : decision.decision === "half_day" ? deductionRate / 2 : decision.decision === "hours" ? (hourBasedDeduction ?? 0) : decision.decision === "manual" ? Math.max(0, decision.manualDeductionAmount ?? 0) : 0);
    deductionAmount += item.deductionAmount;
  }
  deductionAmount = money(Math.min(grossAmount, deductionAmount));
  return {
    periodFrom: input.periodFrom, periodTo: input.periodTo, billablePeriodFrom: iso(constrainedFrom), billablePeriodTo: iso(constrainedTo),
    quantity, payableDays, grossAmount, deductionAmount, netAmount: money(Math.max(0, grossAmount - deductionAmount)),
    exceptions, requiresReview: exceptions.length > 0,
    workflow: exceptions.length ? ["draft", "reviewed", "approved", "billed"] : ["draft", "approved", "billed"],
  };
}

/** A stable, source-qualified activity contract for Vendor Bill hire groups. */
export type HireActivitySource = "dpr_log" | "plant_usage" | "site_material_trip" | "bulk_transport_trip" | "equipment_default";
export interface HireActivity {
  source: HireActivitySource;
  sourceId: number;
  equipmentId: number;
  businessDate: string;
  entryType?: string | null;
  status?: string | null;
  usageStatus?: EquipmentUsageStatus | null;
  usageStatusReason?: string | null;
  /** Raw status stored on this exact source row; unlike usageStatus it is not date-resolved. */
  sourceUsageStatus?: EquipmentUsageStatus | null;
  sourceUsageStatusReason?: string | null;
  numberOfTrips?: number | null;
  hoursOrKmRun?: number | null;
  /** A DPR row is a mirror only when this explicit link is present. */
  plantUsageId?: number | null;
  actualDiesel?: number | null;
  /** Provenance is material for hire recovery: HLC stock only uses plant_stock. */
  dieselSource?: "plant_stock" | "contractor" | "direct_purchase" | string | null;
  /** Physical tank boundaries used for full-period reconciliation. */
  openingDiesel?: number | null;
  closingDiesel?: number | null;
  /** Actual recorded chronology; serial/source ids are never chronological. */
  occurredAt?: string | null;
  expectedDiesel?: number | null;
  /** False when actual diesel exists but the activity/norm basis cannot derive expected diesel. */
  expectedDieselAvailable?: boolean;
  consumptionNorm?: number | null;
  normBasis?: string | null;
  task?: string | null;
  site?: string | null;
  equipmentName?: string | null;
  openingReading?: number | null;
  closingReading?: number | null;
  movementReference?: string | null;
  /** Vehicle/text matched delivery evidence always requires bill-review selection. */
  requiresTripReview?: boolean;
  /** Explicit, current, audited identity; never inferred from trip counts. */
  confirmedForDailyHire?: boolean;
  deliveryEvidence?: { material?: string | null; quantity?: number | null; uom?: string | null; source?: string | null; destination?: string | null; receiptNumber?: string | null } | null;
}

/** Restrict a newly pulled hire day to its recorded sites. Legacy/monthly groups
 * without a site label keep their established company-wide evidence scope. */
export function hireActivityMatchesPulledSite(activity: Pick<HireActivity, "site" | "source">, siteName?: string | null): boolean {
  if (!siteName) return true;
  const recordedSite = activity.site || (activity.source === "plant_usage" ? "PLANT" : "");
  return siteName.split(" · ").some(label =>
    vendorBillItemMatchesSite(label, getBaseSiteName(recordedSite)),
  );
}
export interface HireTripDecision {
  source: HireActivitySource;
  sourceId: number;
  selected?: boolean;
  correctedTrips?: number;
  /** Required to bill a delivery candidate beside same-day operational trips. */
  separateFromOperational?: boolean;
  remarks?: string | null;
}
export interface HireDieselRecoveryDecision {
  decision?: "accept" | "edit" | "ignore";
  /** Required for accept/edit; recovery is never implicitly posted. */
  finalAmount?: number | null;
  remarks?: string | null;
}
export interface HireDieselPurchasePrice {
  id: number;
  date: string;
  rate: number;
  qtyPurchased: number;
  purchasedAt?: string | null;
}
export interface VendorHlcReimbursementDay {
  date: string;
  equipmentName: string;
  expectedDiesel: number | null;
  rate?: number;
  rateDate?: string;
  amount?: number;
  noRun: boolean;
}
export interface VendorHlcReimbursement {
  days: readonly VendorHlcReimbursementDay[];
  expectedDiesel: number;
  suggestedAmount: number;
  canAccept: boolean;
  noRunDates: readonly string[];
  unpricedDates: readonly string[];
}
/**
 * The Equipment Performance report's period-boundary tank calculation.
 * When present it supersedes per-activity issued-fuel arithmetic for an HSD
 * recovery. `reliable` is false unless its first/last tank boundaries and all
 * intervening issues were confirmed by that canonical report.
 */
export interface HireAuthoritativeDieselPeriod {
  actualDiesel: number | null;
  expectedDiesel: number | null;
  difference: number | null;
  reliable: boolean;
  dailyRows?: readonly unknown[];
}
/** Canonical save/preview period tank reconciliation; no database operations. */
export function authoritativeHireDieselPeriod(
  activities: readonly HireActivity[],
  equipment: { hireStartDate?: string | null; hireEndDate?: string | null; consumptionNorm?: number | null; dieselNormBasis?: string | null; kmPerLitre?: number | null; hireDieselResponsibility?: string | null },
  periodFrom: string, periodTo: string,
): HireAuthoritativeDieselPeriod {
  const activeFrom = equipment.hireStartDate && equipment.hireStartDate > periodFrom ? equipment.hireStartDate : periodFrom;
  const activeTo = equipment.hireEndDate && equipment.hireEndDate < periodTo ? equipment.hireEndDate : periodTo;
  const periodActivities = normalizeHireActivities(activities).filter(row => row.businessDate >= activeFrom && row.businessDate <= activeTo);
  const expectedRows = periodActivities.filter(row => row.source === "dpr_log" || row.source === "plant_usage");
  const hasCanonicalExpected = expectedRows.length > 0 && expectedRows.every(row =>
    row.expectedDiesel != null && row.expectedDieselAvailable !== false
  );
  const runtime = periodActivities.reduce((sum, row) => sum + Math.max(0, Number(row.hoursOrKmRun) || 0), 0);
  const expectedDiesel = hasCanonicalExpected
    ? Math.round(expectedRows.reduce((sum, row) => sum + Number(row.expectedDiesel || 0), 0) * 100) / 100
    : Number.isFinite(Number(equipment.consumptionNorm)) && equipment.dieselNormBasis !== "per_km"
      ? Math.round(runtime * Number(equipment.consumptionNorm) * 100) / 100
      : null;
  const stockRows = periodActivities.filter(row => String(row.dieselSource || "").toLowerCase() === "plant_stock")
    .sort((a, b) => a.businessDate.localeCompare(b.businessDate) || String(a.occurredAt || "").localeCompare(String(b.occurredAt || "")));
  const opening = stockRows.length ? Number(stockRows[0].openingDiesel) : NaN;
  const closing = stockRows.length ? Number(stockRows[stockRows.length - 1].closingDiesel) : NaN;
  const issuedKnown = stockRows.length > 0 && stockRows.every(row => Number.isFinite(Number(row.actualDiesel)));
  const actualDiesel = Number.isFinite(opening) && opening >= 0 && Number.isFinite(closing) && closing >= 0 && issuedKnown
    ? Math.round(Math.max(0, opening + stockRows.reduce((sum, row) => sum + Number(row.actualDiesel || 0), 0) - closing) * 100) / 100 : null;
  const reliable = String(equipment.hireDieselResponsibility || "").toLowerCase() === "hlc" && actualDiesel != null && expectedDiesel != null;
  return { actualDiesel, expectedDiesel, difference: reliable ? Math.round((actualDiesel! - expectedDiesel!) * 100) / 100 : null, reliable, dailyRows: [] };
}
export interface HireDailyDieselPricing {
  date: string;
  actualDiesel: number;
  expectedDiesel: number;
  expectedDieselAvailable: boolean;
  /** Signed audit variance. Negative values offset positive values period-wide. */
  variance: number;
  /** Backward-compatible alias for variance; no longer positive-only. */
  excessLitres: number;
  applicableRate?: number;
  rateDate?: string;
  suggestedRecovery?: number;
  purchaseSources: readonly {
    id: number;
    date: string;
    rate: number;
    qtyPurchased: number;
    purchasedAt?: string | null;
  }[];
}
export interface VendorDieselAdvanceRecoveryDay {
  date: string;
  actualDiesel: number;
  rate?: number;
  rateDate?: string;
  amount?: number;
}
export interface VendorDieselAdvanceRecovery {
  actualDiesel: number;
  suggestedRecoveryAmount?: number;
  rateUnavailable: boolean;
  unpricedDates: string[];
  days: VendorDieselAdvanceRecoveryDay[];
}
/** Prices all recorded DPR/Plant diesel issues for vendor-responsibility hire.
 * Each activity date uses the latest valid HSD purchase rate on or before it. */
export function calculateVendorDieselAdvanceRecovery(
  activities: readonly HireActivity[],
  purchases: readonly HireDieselPurchasePrice[],
  periodFrom: string,
  periodTo: string,
): VendorDieselAdvanceRecovery {
  const relevant = normalizeHireActivities(activities).filter(activity =>
    (activity.source === "dpr_log" || activity.source === "plant_usage") &&
    activity.businessDate >= periodFrom && activity.businessDate <= periodTo
  );
  const pricing = calculateHireDieselPricing(relevant, purchases, periodFrom, periodTo);
  const days = pricing.dailyPricing.map(day => {
    const litres = money(day.actualDiesel);
    const rate = litres > 0 ? day.applicableRate : undefined;
    return {
      date: day.date,
      actualDiesel: litres,
      rate,
      rateDate: rate == null ? undefined : day.rateDate,
      amount: rate == null ? undefined : money(litres * rate),
    };
  });
  const unpricedDates = days.filter(day => day.actualDiesel > 0 && day.rate == null).map(day => day.date);
  const actualDiesel = money(days.reduce((sum, day) => sum + day.actualDiesel, 0));
  return {
    actualDiesel,
    suggestedRecoveryAmount: unpricedDates.length
      ? undefined
      : money(days.reduce((sum, day) => sum + (day.amount || 0), 0)),
    rateUnavailable: unpricedDates.length > 0,
    unpricedDates,
    days,
  };
}
export interface HireActivityDay {
  date: string;
  /** New snapshots use recorded states; older snapshots retain legacy values. */
  activity: EquipmentUsageStatus | "worked" | "no_activity" | "not_recorded";
  usageStatusReason?: string | null;
  hours: number;
  trips: number;
  actualDiesel: number;
  expectedDiesel: number;
  expectedDieselAvailable: boolean;
  dieselVariance: number;
  downtimeHours: number;
  activityCount: number;
  billableActivityCount: number;
  openActivityCount: number;
  equipmentNames: readonly string[];
  siteLocations: readonly string[];
  activityDescriptions: readonly string[];
  openingReadings: readonly number[];
  closingReadings: readonly number[];
  /** Frozen from the canonical Equipment Performance daily row on fresh saves. */
  openingDiesel?: number | null;
  closingDiesel?: number | null;
  consumptionRate?: number | null;
  consumptionRateUnit?: "L/hr" | "L/km" | null;
  consumptionIncomplete?: boolean;
  maintenanceDescriptions: readonly string[];
  movementReferences: readonly string[];
}
export interface HireGroupCalculationInput {
  companyShortName?: string;
  terms: HireTerms;
  periodFrom: string;
  periodTo: string;
  activities: readonly HireActivity[];
  maintenance?: readonly HireMaintenance[];
  dailyDecisions?: readonly HireDailyDecision[];
  exceptionDecisions?: readonly HireExceptionDecisionInput[];
  tripDecisions?: readonly HireTripDecision[];
  quantityOverride?: number;
  grossAmountOverride?: number;
  dieselNormOverride?: number | null;
  dieselNormBasisOverride?: string | null;
  dieselPurchases?: readonly HireDieselPurchasePrice[];
  /** All equipment/day fuel records, independently of a site's hire-charge filter. */
  vendorDieselActivities?: readonly HireActivity[];
  authoritativeDieselPeriod?: HireAuthoritativeDieselPeriod;
  dieselRecovery?: HireDieselRecoveryDecision;
}
export interface HireGroupCalculationResult extends HireBillingResult {
  activityIds: readonly string[];
  measurementPeriodFrom?: string;
  measurementPeriodTo?: string;
  decisions: {
    daily: readonly HireDailyDecision[];
    trip: readonly (HireTripDecision & {
      businessDate: string;
      recordedTrips: number;
      acceptedTrips: number;
      requiresReview?: boolean;
      reviewed?: boolean;
      hasOperationalCounterpart?: boolean;
      separateFromOperational?: boolean;
    })[];
  };
  diesel: {
    actualDiesel: number;
    expectedDiesel: number;
    expectedDieselAvailable: boolean;
    expectedDieselUnavailableDates: readonly string[];
    consumptionNorm?: number;
    normBasis?: string;
    suggestedExcess: number;
    applicableRate?: number;
    rateUnavailable: boolean;
    suggestedRecoveryAmount?: number;
    dailyPricing: readonly HireDailyDieselPricing[];
    unpricedActualDates: readonly string[];
    vendorRecoveryDays?: readonly VendorDieselAdvanceRecoveryDay[];
    recoveryAudit?: { decidedBy: string; decidedByUserId?: number | null; decidedAt: string };
    recoveryDecision?: "accept" | "edit" | "ignore";
    finalRecoveryAmount: number;
    remarks?: string | null;
  };
  workingSheet: readonly HireActivityDay[];
  calculatedQuantity: number;
  calculatedGrossAmount: number;
  netAmount: number;
}

export interface RawAutoBillItem {
  source?: string | null;
  sourceId?: number | string | null;
  equipmentId?: number | null;
  date?: string | null;
  category?: string | null;
  description?: string | null;
  siteName?: string | null;
  entryType?: string | null;
  qty?: number | null;
  vehicleNumber?: string | null;
  vendorName?: string | null;
}

export interface DuplicateBillItemMatch {
  index: number;
  billNo: string;
  billStatus: string;
}

/** The exact item projection accepted by the existing duplicate-check route. */
export function duplicateBillItemPayload(item: RawAutoBillItem) {
  return {
    date: item.date,
    equipmentId: item.equipmentId,
    description: item.description,
    category: item.category,
    siteName: item.siteName || null,
  };
}

/**
 * A duplicate response can contain more than one matching bill for an item.
 * Pull UX counts and filters are item-based, so retain only the first match
 * for each candidate index while preserving the endpoint's response order.
 */
export function uniqueDuplicateBillMatches(
  matches: readonly DuplicateBillItemMatch[] | null | undefined,
): DuplicateBillItemMatch[] {
  const seen = new Set<number>();
  return (matches || []).filter(match => {
    if (seen.has(match.index)) return false;
    seen.add(match.index);
    return true;
  });
}

const isAutoBillSource = (source: string | null | undefined) => {
  const normalized = (source || "").toLowerCase();
  return normalized === "auto" || normalized.startsWith("auto:");
};

const semanticAutoBillItemIdentity = (item: RawAutoBillItem): string => [
  "auto",
  item.date || "",
  item.category || "",
  item.equipmentId ?? "",
  (item.siteName || "").trim().toUpperCase(),
  (item.description || "").trim().replace(/\s+/g, " ").toUpperCase(),
].join(":");

export interface HireGroupCoverage {
  equipmentId: number;
  periodFrom: string;
  periodTo: string;
}

/** Narrow 07C-HF1 matcher: manual and non-equipment lines are never covered. */
export function rawAutoItemCoveredByHireGroup(
  item: RawAutoBillItem,
  groups: readonly HireGroupCoverage[] | null | undefined,
): HireGroupCoverage | undefined {
  if (!isAutoBillSource(item.source) || item.equipmentId == null || !item.date) return undefined;
  // Transport mobilization may also carry an equipmentId; only raw equipment
  // activity is superseded by a hire-group summary.
  if ((item.category || "").toLowerCase() !== "equipment") return undefined;
  return groups?.find(group =>
    Number(item.equipmentId) === Number(group.equipmentId) &&
    item.date! >= group.periodFrom &&
    item.date! <= group.periodTo
  );
}

const registrationSuffix = (value: unknown) => {
  const cleaned = String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^(TG|TS)/, "");
  return cleaned.slice(-4);
};
const vendorKey = (value: unknown) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const isMaterialTripTransport = (item: RawAutoBillItem) =>
  String(item.sourceType || "").toLowerCase().startsWith("site_material_trip") &&
  (item.category || "").toLowerCase() === "transport";

/** Returns same-day material-trip candidates already covered by a billed DPR
 * equipment row. Suppression requires the specified same vendor, date, and
 * normalized registration suffix; an ID alone is not enough to infer coverage. */
export function materialTripsCoveredByBilledHire(
  candidates: readonly RawAutoBillItem[] | null | undefined,
  existing: readonly RawAutoBillItem[] | null | undefined,
): Array<{ item: RawAutoBillItem; count: number }> {
  const hiredRows = (existing || []).filter(row =>
    (row.category || "").toLowerCase() === "equipment" &&
    row.date && String(row.source || "").toLowerCase().startsWith("auto") &&
    !String(row.source || "").toLowerCase().startsWith("auto:hire_hsd_reimbursement:")
  );
  return (candidates || []).filter(isMaterialTripTransport).flatMap(item => {
    if (!item.date) return [];
    const suffix = registrationSuffix(item.vehicleNumber);
    const matches = hiredRows.filter(row => {
      if (row.date !== item.date) return false;
      const otherSuffix = registrationSuffix(row.vehicleNumber);
      if (!suffix || !otherSuffix || suffix !== otherSuffix) return false;
      const tripVendor = vendorKey(item.vendorName);
      const hireVendor = vendorKey(row.vendorName);
      return !!tripVendor && !!hireVendor && tripVendor === hireVendor;
    });
    return matches.length ? [{ item, count: Math.max(1, Number(item.qty) || 1) }] : [];
  });
}

/** Stable client-side identity for additive Pull Other Items behaviour. */
export function autoBillItemIdentity(item: RawAutoBillItem): string {
  const source = (item.source || "auto").toLowerCase();
  const date = item.date || "";
  if (source.startsWith("auto:")) return `${source}:${date}`;
  if (item.sourceId != null && String(item.sourceId) !== "") return `auto:${String(item.sourceId).toLowerCase()}:${date}`;
  return semanticAutoBillItemIdentity(item);
}

export function isMonthlyRawAutoBillItem(item: RawAutoBillItem): boolean {
  if (!isAutoBillSource(item.source)) return false;
  if ((item.entryType || "").toLowerCase() === "monthly") return true;
  return /\bMONTHLY HIRE\b/i.test(item.description || "");
}

/** One eligibility seam used by both the banner count and Pull action. */
export function availableOtherBillItems<T extends RawAutoBillItem>(
  candidates: readonly T[] | null | undefined,
  existing: readonly RawAutoBillItem[] | null | undefined,
  groups: readonly HireGroupCoverage[] | null | undefined,
): T[] {
  const seen = new Set((existing || []).map(autoBillItemIdentity));
  // Legacy rows saved before source-qualified identities use the visible-field
  // fingerprint. New rows persist provenance in the existing source column.
  const legacySeen = new Set((existing || [])
    .filter(item => (item.source || "").toLowerCase() === "auto" && item.sourceId == null)
    .map(semanticAutoBillItemIdentity));
  const coveredTripIds = new Set(materialTripsCoveredByBilledHire(candidates, existing)
    .map(({ item }) => autoBillItemIdentity(item)));
  const available: T[] = [];
  for (const item of candidates || []) {
    if (isMonthlyRawAutoBillItem(item) || rawAutoItemCoveredByHireGroup(item, groups) || coveredTripIds.has(autoBillItemIdentity(item))) continue;
    const key = autoBillItemIdentity(item);
    if (seen.has(key) || legacySeen.has(semanticAutoBillItemIdentity(item))) continue;
    seen.add(key);
    available.push(item);
  }
  return available;
}

export function mergeOtherBillItems<T extends RawAutoBillItem>(
  existing: readonly T[],
  additions: readonly T[],
): T[] {
  return [...existing, ...availableOtherBillItems(additions, existing, [])];
}

/** Returns the review decisions still required before a linked bill can advance. */
export function getHireReviewGaps(snapshot: Partial<HireGroupCalculationResult> | null | undefined): string[] {
  if (!snapshot) return ["calculation snapshot"];
  const gaps = (snapshot.exceptions ?? [])
    .filter(exception => !exception.decision)
    .map(exception => `${exception.exceptionType} on ${exception.date || "unknown date"}`);
  for (const exception of snapshot.exceptions ?? []) {
    if (exception.exceptionType === "operator_unavailable" &&
        (exception.decision === "full_day" || exception.decision === "half_day") &&
        exception.suggestedDeductionAmount == null) {
      gaps.push(`operator-unavailable rate/divisor on ${exception.date || "unknown date"}`);
    }
    if (exception.exceptionType === "operator_unavailable" && exception.decision === "manual" &&
        (!Number.isFinite(exception.manualDeductionAmount) || (exception.manualDeductionAmount ?? -1) < 0)) {
      gaps.push(`operator-unavailable manual amount on ${exception.date || "unknown date"}`);
    }
  }
  const dieselResponsibility = String((snapshot as any).terms?.dieselResponsibility || "").toLowerCase();
  const vendorIssuedDieselNeedsDecision = dieselResponsibility === "vendor" &&
    Number(snapshot.diesel?.actualDiesel || 0) > 0;
  const hlcExcessNeedsDecision = dieselResponsibility !== "vendor" &&
    Number(snapshot.diesel?.suggestedExcess || 0) > 0;
  if ((vendorIssuedDieselNeedsDecision || hlcExcessNeedsDecision) && !snapshot.diesel?.recoveryDecision) {
    gaps.push("HSD recovery disposition");
  }
  if (dieselResponsibility === "vendor" &&
      ["edit", "ignore"].includes(String(snapshot.diesel?.recoveryDecision || "")) &&
      !snapshot.diesel?.remarks?.trim()) {
    gaps.push("vendor-diesel recovery reason");
  }
  for (const decision of snapshot.decisions?.trip ?? []) {
    if (decision.requiresReview && !decision.reviewed) gaps.push(`delivery-trip match on ${decision.businessDate}`);
    if (decision.requiresReview && decision.reviewed && !decision.remarks?.trim()) {
      gaps.push(`delivery-trip reconciliation reason on ${decision.businessDate}`);
    }
    if (decision.requiresReview && decision.selected !== false && decision.hasOperationalCounterpart && !decision.separateFromOperational) {
      gaps.push(`delivery-trip separation evidence on ${decision.businessDate}`);
    }
  }
  return gaps;
}

export const hireActivityIdentity = (activity: Pick<HireActivity, "source" | "sourceId">) =>
  `${activity.source}:${activity.sourceId}`;

/**
 * Canonically de-duplicates only an explicitly mirrored DPR/plant usage pair.
 * Same-date independent records are retained for trip billing; daily billing
 * collapses dates in calculateHireBilling.
 */
export function normalizeHireActivities(activities: readonly HireActivity[]): HireActivity[] {
  const selectedPlantIds = new Set(activities.filter(a => a.source === "plant_usage").map(a => a.sourceId));
  const seen = new Set<string>();
  return activities.filter(activity => {
    if (activity.source === "dpr_log" && activity.plantUsageId && selectedPlantIds.has(activity.plantUsageId)) return false;
    const key = hireActivityIdentity(activity);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => a.businessDate.localeCompare(b.businessDate) || hireActivityIdentity(a).localeCompare(hireActivityIdentity(b)));
}

/** Day-wise evidence projection. No-activity rows are informational, never deductions. */
export function buildHireActivityDays(
  periodFrom: string,
  periodTo: string,
  activities: readonly HireActivity[],
  maintenance: readonly HireMaintenance[] = [],
): HireActivityDay[] {
  if (!isValidDate(periodFrom) || !isValidDate(periodTo) || dateAtUtc(periodFrom) > dateAtUtc(periodTo)) return [];
  const normalized = normalizeHireActivities(activities).filter(activity =>
    (activity.source === "dpr_log" || activity.source === "plant_usage" || activity.source === "site_material_trip" || activity.source === "bulk_transport_trip") &&
    activity.businessDate >= periodFrom && activity.businessDate <= periodTo
  );
  const days: HireActivityDay[] = [];
  for (let cursor = dateAtUtc(periodFrom); cursor <= dateAtUtc(periodTo); cursor += DAY_MS) {
    const date = iso(cursor);
    const dayActivities = normalized.filter(activity => activity.businessDate === date);
    const statusRecords: EquipmentStatusRecord[] = activities
      .filter(activity =>
        (activity.source === "dpr_log" || activity.source === "plant_usage") &&
        activity.businessDate === date
      )
      .map(activity => ({
        source: activity.source as "dpr_log" | "plant_usage",
        recordId: activity.sourceId,
        equipmentId: activity.equipmentId,
        date,
        status: activity.usageStatus ?? null,
        reason: activity.usageStatusReason ?? null,
        plantUsageId: activity.plantUsageId ?? null,
      }));
    const resolvedStatus = resolveFleetStatusDay(date, statusRecords);
    const recordedStatus = isEquipmentUsageStatus(resolvedStatus.status) ? resolvedStatus.status : null;
    const breakdowns = maintenance.filter(row =>
      row.date.slice(0, 10) === date && (row.eventType || "").toLowerCase() === "breakdown"
    );
    const activity = recordedStatus ?? (breakdowns.length ? "breakdown" : dayActivities.length ? "worked" : "not_recorded");
    days.push({
      date,
      activity,
      usageStatusReason: recordedStatus ? resolvedStatus.reason : null,
      hours: money(dayActivities.reduce((sum, row) => sum + (Number(row.hoursOrKmRun) || 0), 0)),
      trips: money(dayActivities.reduce((sum, row) => sum + (Number(row.numberOfTrips) || 0), 0)),
      actualDiesel: money(dayActivities.reduce((sum, row) => sum + (Number(row.actualDiesel) || 0), 0)),
      expectedDiesel: money(dayActivities.reduce((sum, row) => sum + (Number(row.expectedDiesel) || 0), 0)),
      expectedDieselAvailable: !dayActivities.some(row =>
        Number(row.actualDiesel || 0) > 0 &&
        (row.expectedDieselAvailable === false || row.expectedDiesel == null)
      ),
      dieselVariance: money(
        dayActivities.reduce((sum, row) => sum + (Number(row.actualDiesel) || 0), 0) -
        dayActivities.reduce((sum, row) => sum + (Number(row.expectedDiesel) || 0), 0)
      ),
      downtimeHours: money(breakdowns.reduce((sum, row) => sum + (Number(row.downtimeHours) || 0), 0)),
      activityCount: dayActivities.length,
      billableActivityCount: dayActivities.filter(row => row.status !== "open").length,
      openActivityCount: dayActivities.filter(row => row.status === "open").length,
      equipmentNames: Array.from(new Set(dayActivities.map(row => row.equipmentName).filter((value): value is string => !!value))),
      siteLocations: Array.from(new Set(dayActivities
        .map(row => typeof row.site === "string" ? getBaseSiteName(row.site) : null)
        .filter((value): value is string => !!value))),
      activityDescriptions: Array.from(new Set(dayActivities.map(row => row.task).filter((value): value is string => !!value))),
      openingReadings: Array.from(new Set(dayActivities.map(row => row.openingReading).filter((value): value is number => Number.isFinite(value)))),
      closingReadings: Array.from(new Set(dayActivities.map(row => row.closingReading).filter((value): value is number => Number.isFinite(value)))),
      openingDiesel: null,
      closingDiesel: null,
      consumptionRate: null,
      consumptionRateUnit: null,
      consumptionIncomplete: true,
      maintenanceDescriptions: breakdowns.map(row => row.description || "BREAKDOWN"),
      movementReferences: Array.from(new Set(dayActivities.map(row => row.movementReference).filter((value): value is string => !!value))),
    });
  }
  return days;
}

/** Prices positive daily excess only from same-day or latest-prior purchases. */
export function calculateHireDieselPricing(
  activities: readonly HireActivity[],
  purchases: readonly HireDieselPurchasePrice[] = [],
  periodFrom?: string,
  periodTo?: string,
): {
  actualDiesel: number;
  expectedDiesel: number;
  expectedDieselAvailable: boolean;
  expectedDieselUnavailableDates: string[];
  suggestedExcess: number;
  applicableRate?: number;
  rateUnavailable: boolean;
  suggestedRecoveryAmount?: number;
  dailyPricing: HireDailyDieselPricing[];
  unpricedActualDates: string[];
} {
  const activityRows = normalizeHireActivities(activities).filter(activity =>
    (activity.source === "dpr_log" || activity.source === "plant_usage" || activity.source === "site_material_trip" || activity.source === "bulk_transport_trip") &&
    (!periodFrom || activity.businessDate >= periodFrom) &&
    (!periodTo || activity.businessDate <= periodTo)
  );
  const byActivityDate = new Map<string, HireActivity[]>();
  for (const activity of activityRows) {
    const rows = byActivityDate.get(activity.businessDate) ?? [];
    rows.push(activity);
    byActivityDate.set(activity.businessDate, rows);
  }
  const validPurchases = purchases.filter(purchase =>
    isValidDate(purchase.date) &&
    Number.isFinite(purchase.rate) && purchase.rate > 0 &&
    Number.isFinite(purchase.qtyPurchased) && purchase.qtyPurchased > 0
  );
  const purchaseDates = Array.from(new Set(validPurchases.map(purchase => purchase.date.slice(0, 10)))).sort();
  const dailyPricing = Array.from(byActivityDate.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => {
    const actualDiesel = money(rows.reduce((sum, row) => sum + (Number(row.actualDiesel) || 0), 0));
    const expectedDiesel = money(rows.reduce((sum, row) => sum + (Number(row.expectedDiesel) || 0), 0));
    const expectedDieselAvailable = !rows.some(row =>
      Number(row.actualDiesel || 0) > 0 &&
      (row.expectedDieselAvailable === false || row.expectedDiesel == null)
    );
    const variance = money(actualDiesel - expectedDiesel);
    const excessLitres = variance;
    const rateDate = purchaseDates.filter(purchaseDate => purchaseDate <= date).at(-1);
    const purchaseSources = rateDate
      ? validPurchases.filter(purchase => purchase.date.slice(0, 10) === rateDate).map(purchase => ({
          id: purchase.id,
          date: purchase.date.slice(0, 10),
          rate: purchase.rate,
          qtyPurchased: purchase.qtyPurchased,
          purchasedAt: purchase.purchasedAt ?? undefined,
        }))
      : [];
    const totalQty = purchaseSources.reduce((sum, purchase) => sum + purchase.qtyPurchased, 0);
    const applicableRate = actualDiesel > 0 && totalQty > 0
      ? Math.round((purchaseSources.reduce((sum, purchase) => sum + purchase.rate * purchase.qtyPurchased, 0) / totalQty) * 10_000) / 10_000
      : undefined;
    return {
      date,
      actualDiesel,
      expectedDiesel,
      expectedDieselAvailable,
      variance,
      excessLitres,
      applicableRate,
      rateDate: applicableRate !== undefined ? rateDate : undefined,
      suggestedRecovery: undefined,
      purchaseSources: applicableRate !== undefined ? purchaseSources : [],
    };
  });
  const actualDiesel = money(dailyPricing.reduce((sum, day) => sum + day.actualDiesel, 0));
  const expectedDiesel = money(dailyPricing.reduce((sum, day) => sum + day.expectedDiesel, 0));
  const expectedDieselUnavailableDates = dailyPricing
    .filter(day => !day.expectedDieselAvailable)
    .map(day => day.date);
  const expectedDieselAvailable = expectedDieselUnavailableDates.length === 0;
  const suggestedExcess = expectedDieselAvailable ? money(Math.max(0, actualDiesel - expectedDiesel)) : 0;
  const actualDays = dailyPricing.filter(day => day.actualDiesel > 0);
  const pricedActualDays = actualDays.filter(day => day.applicableRate !== undefined);
  const unpricedActualDates = actualDays.filter(day => day.applicableRate === undefined).map(day => day.date);
  const pricedActualLitres = pricedActualDays.reduce((sum, day) => sum + day.actualDiesel, 0);
  const applicableRate = pricedActualLitres > 0
    ? Math.round((pricedActualDays.reduce((sum, day) => sum + day.actualDiesel * day.applicableRate!, 0) / pricedActualLitres) * 10_000) / 10_000
    : undefined;
  const rateUnavailable = applicableRate === undefined;
  for (const day of dailyPricing) {
    // This is audit-only: recovery is period-net and has no per-day allocation.
    day.suggestedRecovery = undefined;
  }
  return {
    actualDiesel,
    expectedDiesel,
    expectedDieselAvailable,
    expectedDieselUnavailableDates,
    suggestedExcess,
    applicableRate,
    rateUnavailable,
    suggestedRecoveryAmount: !expectedDieselAvailable ? undefined
      : suggestedExcess === 0 ? 0
      : applicableRate === undefined ? undefined
      : money(suggestedExcess * applicableRate),
    dailyPricing,
    unpricedActualDates,
  };
}

/** Calculates an explicit vendor-filled HSD reimbursement without treating it
 * as an HLC stock recovery. It shares the standard latest-on/before purchase
 * date and same-day weighted-rate rule. */
export function calculateVendorHlcReimbursement(
  activities: readonly HireActivity[],
  purchases: readonly HireDieselPurchasePrice[],
  periodFrom: string,
  periodTo: string,
): VendorHlcReimbursement {
  const relevant = normalizeHireActivities(activities).filter(activity =>
    (activity.source === "dpr_log" || activity.source === "plant_usage") &&
    activity.businessDate >= periodFrom && activity.businessDate <= periodTo
  );
  const byDate = new Map<string, HireActivity[]>();
  for (const activity of relevant) {
    const rows = byDate.get(activity.businessDate) ?? [];
    rows.push(activity);
    byDate.set(activity.businessDate, rows);
  }
  const pricedActivities = relevant.filter(activity =>
    Number(activity.expectedDiesel) > 0 && activity.expectedDieselAvailable !== false
  ).map(activity => ({
    ...activity,
    actualDiesel: Number(activity.expectedDiesel),
    expectedDiesel: Number(activity.expectedDiesel),
    expectedDieselAvailable: true,
  }));
  const pricing = calculateHireDieselPricing(pricedActivities, purchases, periodFrom, periodTo);
  const days: VendorHlcReimbursementDay[] = [];
  const noRunDates: string[] = [];
  for (const [date, rows] of Array.from(byDate.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const runRows = rows.filter(row => Number(row.hoursOrKmRun) > 0 || Number(row.expectedDiesel) > 0);
    const expectedDiesel = runRows.every(row => row.expectedDiesel != null && row.expectedDieselAvailable !== false)
      ? money(runRows.reduce((sum, row) => sum + Number(row.expectedDiesel || 0), 0))
      : null;
    const noRun = runRows.length === 0;
    const priced = pricing.dailyPricing.find(row => row.date === date);
    if (noRun) noRunDates.push(date);
    days.push({
      date,
      equipmentName: rows.find(row => row.equipmentName)?.equipmentName || "Equipment",
      expectedDiesel,
      rate: expectedDiesel != null && expectedDiesel > 0 ? priced?.applicableRate : undefined,
      rateDate: expectedDiesel != null && expectedDiesel > 0 ? priced?.rateDate : undefined,
      amount: expectedDiesel != null && expectedDiesel > 0 && priced?.applicableRate != null
        ? money(expectedDiesel * priced.applicableRate)
        : undefined,
      noRun,
    });
  }
  const eligibleDays = days.filter(day => !day.noRun && (day.expectedDiesel ?? 0) > 0);
  const unpricedDates = eligibleDays.filter(day => day.amount == null).map(day => day.date);
  return {
    days,
    expectedDiesel: money(eligibleDays.reduce((sum, day) => sum + Number(day.expectedDiesel || 0), 0)),
    suggestedAmount: money(eligibleDays.reduce((sum, day) => sum + Number(day.amount || 0), 0)),
    canAccept: eligibleDays.length > 0 && unpricedDates.length === 0,
    noRunDates,
    unpricedDates,
  };
}

export function resolveVendorHlcReimbursementDecision(
  suggestion: VendorHlcReimbursement,
  decision: HireDieselRecoveryDecision | undefined,
): { amount: number; error?: string } {
  if (!decision?.decision || decision.decision === "ignore") return { amount: 0 };
  if (decision.decision === "accept") {
    return suggestion.canAccept
      ? { amount: suggestion.suggestedAmount }
      : { amount: 0, error: "An applicable HSD purchase rate is unavailable for one or more run dates." };
  }
  if (!Number.isFinite(decision.finalAmount) || Number(decision.finalAmount) < 0) {
    return { amount: 0, error: "Enter a non-negative HSD reimbursement amount." };
  }
  if (!decision.remarks?.trim()) {
    return { amount: 0, error: "Enter a reason for the edited HSD reimbursement." };
  }
  return { amount: money(Number(decision.finalAmount)) };
}

function applyAuthoritativeDieselPeriod(
  pricing: ReturnType<typeof calculateHireDieselPricing>,
  period: HireAuthoritativeDieselPeriod,
  purchases: readonly HireDieselPurchasePrice[],
  periodTo: string,
) {
  const actualDiesel = Number.isFinite(period.actualDiesel) && (period.actualDiesel ?? 0) >= 0 ? money(period.actualDiesel!) : 0;
  const expectedDiesel = Number.isFinite(period.expectedDiesel) && (period.expectedDiesel ?? 0) >= 0 ? money(period.expectedDiesel!) : 0;
  const expectedDieselAvailable = !!period.reliable && period.expectedDiesel != null && period.actualDiesel != null && period.difference != null;
  const suggestedExcess = expectedDieselAvailable ? money(Math.max(0, period.difference!)) : 0;
  // A report-period recovery uses one unambiguous, contemporaneous rate. We
  // deliberately do not blend per-activity rates or fabricate coverage from
  // an issued-fuel event. Multiple prices on the latest relevant purchase date
  // must be resolved manually.
  const validPurchases = purchases.filter(p => isValidDate(p.date) && p.date <= periodTo &&
    Number.isFinite(p.rate) && p.rate > 0 && Number.isFinite(p.qtyPurchased) && p.qtyPurchased > 0);
  const rateDate = validPurchases.map(p => p.date.slice(0, 10)).sort().at(-1);
  const rateSources = rateDate ? validPurchases.filter(p => p.date.slice(0, 10) === rateDate) : [];
  const rates = Array.from(new Set(rateSources.map(p => Number(p.rate))));
  const applicableRate = expectedDieselAvailable && rates.length === 1 ? rates[0] : undefined;
  return {
    ...pricing,
    actualDiesel,
    expectedDiesel,
    expectedDieselAvailable,
    expectedDieselUnavailableDates: expectedDieselAvailable ? [] : ["PERIOD PERFORMANCE MEASUREMENT"],
    suggestedExcess,
    applicableRate,
    rateUnavailable: applicableRate === undefined,
    suggestedRecoveryAmount: !expectedDieselAvailable ? undefined
      : suggestedExcess === 0 ? 0
      : applicableRate === undefined ? undefined
      : money(suggestedExcess * applicableRate),
    unpricedActualDates: applicableRate === undefined && actualDiesel > 0 ? [periodTo] : [],
  };
}

/** Calculates a bill-group snapshot using the existing statement calculator. */
export function calculateHireGroup(input: HireGroupCalculationInput): HireGroupCalculationResult {
  const periodActivities = normalizeHireActivities(input.activities).filter(a =>
    (a.source === "dpr_log" || a.source === "plant_usage" ||
      ((a.source === "site_material_trip" || a.source === "bulk_transport_trip") && input.terms.billingBasis === "trip")) &&
    a.businessDate >= input.periodFrom && a.businessDate <= input.periodTo
  );
  const decisionMap = new Map((input.tripDecisions ?? []).map(d => [`${d.source}:${d.sourceId}`, d]));
  const usage: HireUsage[] = periodActivities.flatMap(activity => {
    const decision = decisionMap.get(hireActivityIdentity(activity));
    const hasOperationalCounterpart = activity.requiresTripReview && periodActivities.some(other =>
      other.equipmentId === activity.equipmentId && other.businessDate === activity.businessDate &&
      (other.source === "dpr_log" || other.source === "plant_usage") && other.entryType === "trip_based" &&
      decisionMap.get(hireActivityIdentity(other))?.selected !== false
    );
    // An explicitly excluded source is reconciled evidence, not
    // an invalid equipment-usage row requiring a second exception decision.
    if (decision?.selected === false) return [];
    // A delivery matched to an operational trip can only add another payable
    // trip when the reviewer expressly records it as separately verified.
    const needsTripReview = input.terms.billingBasis === "trip" && (activity.requiresTripReview || activity.source === "site_material_trip" || activity.source === "bulk_transport_trip");
    if (needsTripReview && (decision?.selected !== true || (hasOperationalCounterpart && !decision.separateFromOperational))) return [];
    // No inferred trips: only selected positive stored/corrected values reach
    // the shared trip calculator.
    const trips = activity.requiresTripReview && !decision ? 0
      : decision?.correctedTrips !== undefined ? decision.correctedTrips
      : activity.numberOfTrips;
    return [{
      id: activity.sourceId, date: activity.businessDate, entryType: activity.entryType,
      status: activity.status,
      source: activity.source === "dpr_log" || activity.source === "plant_usage" ? activity.source : undefined,
      usageStatus: input.terms.includeNewOperationalStatusExceptions === true
        ? Object.prototype.hasOwnProperty.call(activity, "sourceUsageStatus")
          ? activity.sourceUsageStatus
          : activity.usageStatus
        : undefined,
      usageStatusReason: input.terms.includeNewOperationalStatusExceptions === true
        ? Object.prototype.hasOwnProperty.call(activity, "sourceUsageStatusReason")
          ? activity.sourceUsageStatusReason
          : activity.usageStatusReason
        : undefined,
      plantUsageId: activity.plantUsageId,
      hoursOrKmRun: activity.hoursOrKmRun, numberOfTrips: trips,
    }];
  });
  const calculated = calculateHireBilling({ terms: input.terms, periodFrom: input.periodFrom, periodTo: input.periodTo,
    usage, maintenance: input.maintenance, dailyDecisions: input.dailyDecisions, exceptionDecisions: input.exceptionDecisions });
  const measurementPeriodFrom = input.terms.hireStartDate && input.terms.hireStartDate > input.periodFrom
    ? input.terms.hireStartDate : input.periodFrom;
  const measurementPeriodTo = input.terms.hireEndDate && input.terms.hireEndDate < input.periodTo
    ? input.terms.hireEndDate : input.periodTo;
  const hasMeasurementPeriod = measurementPeriodFrom <= measurementPeriodTo;
  const activities = hasMeasurementPeriod
    ? periodActivities.filter(activity => activity.businessDate >= measurementPeriodFrom && activity.businessDate <= measurementPeriodTo)
    : [];
  const quantity = input.quantityOverride !== undefined ? input.quantityOverride : calculated.quantity;
  const grossAmount = input.grossAmountOverride !== undefined ? input.grossAmountOverride
    : input.quantityOverride !== undefined ? money(quantity * input.terms.rate) : calculated.grossAmount;
  const deductionAmount = money(Math.min(grossAmount, calculated.deductionAmount));
  const activityDieselPricing = calculateHireDieselPricing(
    activities, input.dieselPurchases,
    hasMeasurementPeriod ? measurementPeriodFrom : input.periodFrom,
    hasMeasurementPeriod ? measurementPeriodTo : input.periodTo,
  );
  const dieselResponsibility = String(input.terms.dieselResponsibility || "").toLowerCase();
  const dieselPricing = input.authoritativeDieselPeriod
    ? applyAuthoritativeDieselPeriod(
        activityDieselPricing,
        input.authoritativeDieselPeriod,
        input.dieselPurchases ?? [],
        hasMeasurementPeriod ? measurementPeriodTo : input.periodTo,
      )
    : activityDieselPricing;
  const vendorRecovery = dieselResponsibility === "vendor"
    ? calculateVendorDieselAdvanceRecovery(
        input.vendorDieselActivities ?? activities, input.dieselPurchases ?? [],
        hasMeasurementPeriod ? measurementPeriodFrom : input.periodFrom,
        hasMeasurementPeriod ? measurementPeriodTo : input.periodTo,
      )
    : undefined;
  if (vendorRecovery) {
    dieselPricing.actualDiesel = vendorRecovery.actualDiesel;
    dieselPricing.suggestedExcess = vendorRecovery.actualDiesel;
    dieselPricing.rateUnavailable = vendorRecovery.rateUnavailable;
    dieselPricing.unpricedActualDates = vendorRecovery.unpricedDates;
    dieselPricing.suggestedRecoveryAmount = vendorRecovery.suggestedRecoveryAmount;
  }
  const workingSheet = hasMeasurementPeriod
    ? buildHireActivityDays(measurementPeriodFrom, measurementPeriodTo, activities, input.maintenance)
    : [];
  const recovery = input.dieselRecovery;
  if (dieselResponsibility === "vendor" &&
      (recovery?.decision === "edit" || recovery?.decision === "ignore") &&
      !recovery.remarks?.trim()) {
    throw new Error("A reason is required for an edited or ignored vendor-diesel recovery.");
  }
  const applicableRecovery = dieselResponsibility === "vendor_hlc_norm" ? undefined : recovery;
  if (applicableRecovery?.decision === "accept" && dieselPricing.suggestedRecoveryAmount === undefined) {
    throw new Error("A suggested diesel recovery cannot be accepted because the applicable HSD rate is unavailable.");
  }
  if (applicableRecovery?.decision === "edit" &&
      (!Number.isFinite(applicableRecovery.finalAmount) || (applicableRecovery.finalAmount ?? 0) < 0)) {
    throw new Error("An explicit non-negative diesel recovery amount is required.");
  }
  const finalRecoveryAmount = applicableRecovery?.decision === "accept"
    ? dieselPricing.suggestedRecoveryAmount!
    : applicableRecovery?.decision === "edit" ? money(applicableRecovery.finalAmount!) : 0;
  return {
    ...calculated, quantity, grossAmount, deductionAmount,
    calculatedQuantity: calculated.quantity, calculatedGrossAmount: calculated.grossAmount,
    netAmount: money(Math.max(0, grossAmount - deductionAmount - finalRecoveryAmount)),
    activityIds: activities.map(hireActivityIdentity),
    measurementPeriodFrom: hasMeasurementPeriod ? measurementPeriodFrom : undefined,
    measurementPeriodTo: hasMeasurementPeriod ? measurementPeriodTo : undefined,
    decisions: {
      daily: calculated.payableDays.map(day => ({
        date: day.date,
        decision: day.fraction === 0 ? "exclude" : day.fraction === 0.5 ? "half_day" : "full_day",
        reason: day.reason,
      })),
      trip: activities.filter(activity => activity.entryType === "trip_based").map(activity => {
        const decision = decisionMap.get(hireActivityIdentity(activity));
        const hasOperationalCounterpart = activity.requiresTripReview && activities.some(other =>
          other.equipmentId === activity.equipmentId && other.businessDate === activity.businessDate &&
          (other.source === "dpr_log" || other.source === "plant_usage") && other.entryType === "trip_based" &&
          decisionMap.get(hireActivityIdentity(other))?.selected !== false
        );
        const recordedTrips = Number(activity.numberOfTrips) || 0;
        const acceptedTrips = activity.requiresTripReview && (!decision || (hasOperationalCounterpart && !decision.separateFromOperational)) ? 0
          : decision?.selected === false ? 0 : Number(decision?.correctedTrips ?? recordedTrips) || 0;
        return {
          source: activity.source,
          sourceId: activity.sourceId,
          businessDate: activity.businessDate,
          selected: decision?.selected !== false,
          correctedTrips: decision?.correctedTrips,
          remarks: decision?.remarks,
          recordedTrips,
          acceptedTrips,
          ...(activity.requiresTripReview ? {
            requiresReview: true, reviewed: !!decision, hasOperationalCounterpart,
            separateFromOperational: !!decision?.separateFromOperational,
          } : {}),
        };
      }),
    },
    workingSheet,
    diesel: { ...dieselPricing,
      consumptionNorm: input.dieselNormOverride ?? activities.find(a => a.consumptionNorm != null)?.consumptionNorm ?? undefined,
      normBasis: input.dieselNormBasisOverride ?? activities.find(a => a.normBasis)?.normBasis ?? undefined,
      vendorRecoveryDays: vendorRecovery?.days,
      recoveryDecision: applicableRecovery?.decision, finalRecoveryAmount, remarks: applicableRecovery?.remarks ?? undefined },
  };
}