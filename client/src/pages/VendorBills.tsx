import { useState, useMemo, useRef, useEffect, Fragment } from "react";
import { usePersistedFilters } from "@/hooks/use-persisted-filters";
import { useQuery, useQueries, useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import CancelDialog from "@/components/CancelDialog";
import HistoryDialog from "@/components/HistoryDialog";
import AuditHistoryButton from "@/components/AuditHistoryButton";
import { VendorBillOwnerCorrections, VendorBillSiteCorrection } from "@/components/VendorBillOwnerCorrections";
import { Link, useLocation } from "wouter";
import { useOrigin } from "@/hooks/use-origin";
import { ChevronLeft, Plus, Loader2, Trash2, FileText, Printer, ArrowRight, Check, Circle, Info, Fuel, Settings, Copy, X, Download, Search, Edit, PlusCircle, BarChart2, Calculator, History } from "lucide-react";
import { queryClient, apiRequest, isForbiddenError, NO_PERMISSION_DESCRIPTION } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { vendorBillHsdRecoveryMonths, vendorBillStatusError, type HsdRecoveryVerificationMonth } from "@/lib/vendorBillStatusError";
import { vendorBillingIdentityLabel, type VendorBillingIdentity } from "@/components/vendor-bills/vendorBillingIdentityLabel";
import { hasCumulativeVendorPayment } from "@shared/vendorBillPayment";
import {
  canRoundOffVendorBill,
  hasVendorBillCentPrecision,
  vendorBillBalance,
  vendorBillDifference,
  vendorBillSettlementLine,
} from "@shared/vendorBillSettlement";
import { normalizeVendorBillActorName, vendorBillStatusAction } from "@shared/vendorBillAccess";
import {
  buildPossibleDoubleBillIndex,
  type PossibleDoubleBillMatch,
} from "@shared/vendorBillPossibleDouble";
import { hasFrozenTripDailyHire, FROZEN_TRIP_DAILY_MESSAGE } from "@shared/vendorBillRecovery";
import { isAlpsLikeFreeTextPayer } from "@shared/vendorBillAttention";
export { hasCumulativeVendorPayment } from "@shared/vendorBillPayment";
import { useAuth } from "@/lib/auth-context";
import { derivedEquipmentType } from "@shared/equipmentMasterRules";
import { useFeatureFlags } from "@/lib/featureFlags";
import { format } from "date-fns";
import type { VendorBillWithItems, VendorAlias, Site, AuditLog } from "@shared/schema";
import { siteMatchesPermitted } from "@shared/siteName";
import { displayName } from "@shared/displayName";
import { filterFinancialBills, billPaymentPosition, getBillFinancialTotals, type BillScope } from "@shared/vendorBillFinancialReport";
import { VendorBillTaxesSummary } from "@/components/vendor-bills/VendorBillTaxesSummary";
import { defaultConvertedQuantity, isDifferentBillingUnit, matchingRateCardsForGroup, normalizeRateCardPart, selectAutoMaterialRateConversion, type RateCardUnitOption, type VendorRateCardRecord } from "@/lib/vendorBillRateSelection";
import { authoritativeHireDieselPeriod, autoBillItemIdentity, availableOtherBillItems, buildHireActivityDays, calculateEquipmentHireFinancials, calculateEquipmentHireFinancialsLegacy, calculateHireGroup, calculateVendorHlcReimbursement, duplicateBillItemPayload, hireActivityMatchesPulledSite, materialTripsCoveredByBilledHire, mergeOtherBillItems, monthlyHireSegments, normalizeHireActivities, rawAutoItemCoveredByHireGroup, resolveVendorHlcReimbursementDecision, sumHireTaxBases, uniqueDuplicateBillMatches, type DuplicateBillItemMatch, type HireActivity, type HireBillingBasis } from "@shared/hireBilling";
import { calculationTermsForBill as savedCalculationTermsForBill, type BillHireTerms } from "@/components/vendor-bills/hireBillTerms";
import type { EquipmentPerformanceReport } from "@shared/equipmentPerformance";
import { vendorHireEquipmentLabel as formatEquipmentOptionLabel } from "@/components/trip-master-selection";
import { authoritativeDieselPeriodFromFleet, hasIncludedOperationalTripOnSameDay, initialVendorBillPaidAmount, isPerformanceReadyForHireSubmission } from "@/components/vendor-bills/equipmentHireUi";
import {
  buildBillingDailyRows,
  buildSavedEquipmentHireBillOutput,
  EquipmentHireDailyActivity,
  EquipmentHireBillDetailOutput,
  EquipmentHireExportButtons,
  exportEquipmentHireBill,
  type EquipmentHireExportData,
} from "@/components/vendor-bills/EquipmentHireBillOutput";
import { loadPdfLogoDataUrl } from "@/components/vendor-bills/pdfExportStyle";
import DraftEquipmentHireCalendar, { SavedEquipmentCalendarExport } from "@/components/vendor-bills/DraftEquipmentHireCalendar";
import SavedBillCalendars from "@/components/vendor-bills/SavedBillCalendars";
import { calendarMonths, projectBillHireReviews, projectHireReview } from "@shared/vendorBillLayout";
import { buildSavedBillPresentationRows } from "@shared/vendorBillPresentation";
import { vendorIdentityDisplayName } from "@shared/vendorIdentityDisplay";
import { formatPersonName } from "@shared/personName";
import { VendorBillFinancialSummary, VendorRunningStatement } from "@/components/vendor-bills/VendorBillReview";
import { vendorBillMasterBottomRows, vendorBillMasterTopRows } from "@/components/vendor-bills/vendorBillMasterDetails";
import HireActivityBreakdownCalendar, { hireActivityBreakdownSheetRows } from "@/components/vendor-bills/HireActivityBreakdownCalendar";
import { VendorDieselRecoveryReview } from "@/components/vendor-bills/VendorDieselRecoveryReview";
import WholeBillExportButtons from "@/components/vendor-bills/WholeBillExportButtons";
import CompleteVendorBillExportMenu, { downloadCompleteVendorBillExport, type CompleteVendorBillExportFormat } from "@/components/vendor-bills/CompleteVendorBillExportMenu";
import EquipmentLogFacts from "@/components/vendor-bills/EquipmentLogFacts";
import { mapAutoBillItemWithEvidence, type EquipmentLogEvidence } from "@/components/vendor-bills/equipmentLogEvidence";
import { useWholeBillCalendarSnapshots } from "@/components/vendor-bills/useWholeBillCalendarSnapshots";
import { displayedHireTotals, historicalHireSheetRows, projectVendorBillPageItems } from "@/components/vendor-bills/wholeBillPageProjection";
import { hireStatementExportFromData, type WholeBillSnapshot } from "@/components/vendor-bills/wholeBillSnapshot";
import {
  deduplicateEquipmentHireTerms,
  projectSavedHireDetailFinancials,
  reconcileDraftHireNetPayableRows,
} from "@/components/vendor-bills/savedBillDetailFinancials";
import { BillDateGroupControls, BillDateGroupRows, type BillDateGroup } from "@/components/vendor-bills/BillDateGroups";
import { ArrangementBillGroupRow, ArrangementBillOverallTotals } from "@/components/vendor-bills/ArrangementBillGroups";
import { isTrulyBlankManualBillRow } from "@/lib/vendorBillBlankRows";
import RateCards from "@/pages/RateCards";
import { applyTransportCard } from "@shared/vendorBillTransport";
import { applyHireRateCardExpectedDiesel, hireRateCardTerms, matchEquipmentHireRateCard, type EquipmentHireRateCard, type NonMonthlyHireBasis } from "@shared/hireRateCards";
import { TransportPricingRow, transportPricingGroups } from "@/components/vendor-bills/TransportPricingRow";
import { UnconfirmedTripOffers, TransportPricingNote } from "@/components/vendor-bills/TripCandidateWarnings";
import { type ArrangementPricing } from "@shared/vendorBillArrangement";
import { billableTripCandidates, isUnconfirmedTrip, isSiteTripTransport } from "@/components/vendor-bills/tripCandidateSafety";
import { calcCandidateAmount, groupRateItems, type RateGroup as SharedRateGroup } from "@shared/vendorBillCandidates";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

const formatDate = (dateStr: string | null | undefined) => {
  if (!dateStr) return "-";
  try {
    const d = new Date(dateStr + (dateStr.length === 10 ? "T00:00:00" : ""));
    if (Number.isNaN(d.getTime())) return dateStr;
    return format(d, "dd-MMM-yyyy").toUpperCase();
  } catch { return dateStr; }
};
const SAVED_HIRE_GROUP_PREFIX = "auto:hire_group:";
const SAVED_HIRE_DIESEL_PREFIX = "auto:hire_hsd_reimbursement:";
const NON_MONTHLY_HIRE_BASES = new Set(["daily", "hourly", "trip"]);
const allowsHireDieselRecovery = (responsibility: unknown) =>
  ["hlc", "vendor"].includes(String(responsibility || "").toLowerCase());
const recordedNonMonthlyHireBasis = (activity: HireActivity): NonMonthlyHireBasis | null => {
  if (activity.source === "site_material_trip" || activity.source === "bulk_transport_trip") return "trip";
  const entryType = String(activity.entryType || "").toLowerCase().replace(/[\s-]+/g, "_");
  if (entryType === "daily" || entryType === "daily_hire") return "daily";
  if (entryType === "hourly" || entryType === "hourly_hire") return "hourly";
  if (entryType === "trip" || entryType === "trip_based") return "trip";
  return null;
};
const savedHireStatementForItem = (bill: any, item: any) => {
  const statements = Array.isArray(bill?.hireStatements) ? bill.hireStatements : [];
  if (item?.hireStatementId != null) {
    const linked = statements.find((statement: any) => Number(statement?.id) === Number(item.hireStatementId));
    if (linked) return linked;
  }
  const equipmentId = Number(item?.equipmentId || 0);
  const date = String(item?.date || "").slice(0, 10);
  return statements.find((statement: any) => {
    if (Number(statement?.equipmentId || 0) !== equipmentId) return false;
    const from = String(statement?.periodFrom || "").slice(0, 10);
    const to = String(statement?.periodTo || "").slice(0, 10);
    return !date || !from || !to || (from <= date && date <= to);
  });
};
const savedHireItemTerms = (item: any) => {
  const snapshot = item?.hireTermsSnapshot || {};
  return snapshot.terms && typeof snapshot.terms === "object" ? snapshot.terms : snapshot;
};
const savedHireBasis = (bill: any, item: any) => {
  const statement = savedHireStatementForItem(bill, item);
  return String(
    statement?.billingBasis ??
    statement?.calculationSnapshot?.terms?.billingBasis ??
    savedHireItemTerms(item)?.billingBasis ??
    "",
  ).toLowerCase();
};
const isSavedHireLine = (bill: any, item: any) => {
  const source = String(item?.source || "").toLowerCase();
  return source.startsWith(SAVED_HIRE_GROUP_PREFIX) ||
    (source === "hire_statement" && NON_MONTHLY_HIRE_BASES.has(savedHireBasis(bill, item)));
};
const savedHireDisplayDescription = (bill: any, item: any, trips = 0) => {
  if (String(item?.source || "").toLowerCase() !== "hire_statement") {
    const description = String(item?.description || "").replace(/\s*(?:[·|]\s*)?0(?:\.0+)?\s+trips?\b/gi, "");
    const tripSuffix = trips > 0 && !/\d+(?:\.\d+)?\s+trips?\b/i.test(description)
      ? ` · ${formatSavedHireTrips(trips)} ${trips === 1 ? "trip" : "trips"}` : "";
    return description + tripSuffix;
  }
  const statement = savedHireStatementForItem(bill, item);
  const equipment = statement?.equipment || {};
  const terms = savedHireItemTerms(item);
  const savedType = String(statement?.equipmentType || equipment.equipmentType || terms.equipmentType || item?.equipmentType || "").trim();
  const equipmentName = equipment.name || statement?.equipmentName || item?.equipmentName || "";
  const type = !savedType || savedType.toLowerCase() === "equipment"
    ? derivedEquipmentType(String(equipmentName)) : savedType;
  const vehicle = String(
    equipment.registrationNumber || statement?.registrationNumber || item?.registrationNumber ||
    equipmentName ||
    (item?.equipmentId ? `Equipment #${item.equipmentId}` : "Equipment"),
  ).trim();
  const owner = String(statement?.vendorName || terms.vendorName || bill?.vendorName || "Owner").trim();
  const basis = savedHireBasis(bill, item);
  const mode = `${basis.charAt(0).toUpperCase()}${basis.slice(1)} hire`;
  const tripSuffix = trips > 0 ? ` · ${formatSavedHireTrips(trips)} ${trips === 1 ? "trip" : "trips"}` : "";
  return `${type} | ${vehicle} | Hired — ${owner} · ${mode}${tripSuffix}`;
};
const formatSavedHireTrips = (value: number) =>
  Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
const savedHireTripCount = (bill: any, item: any) => {
  const date = String(item?.date || "").slice(0, 10);
  const equipmentId = Number(item?.equipmentId || 0);
  const statements = (bill?.hireStatements || []).filter((statement: any) =>
    Number(statement?.equipmentId || statement?.calculationSnapshot?.equipmentId || 0) === equipmentId);
  for (const statement of statements) {
    const snapshot = statement.calculationSnapshot || {};
    const tripDecisions = [
      ...(Array.isArray(snapshot.tripDecisions) ? snapshot.tripDecisions : []),
      ...(Array.isArray(snapshot.decisions?.trip) ? snapshot.decisions.trip : []),
    ].filter((decision: any) => String(decision.businessDate || decision.date || decision.key || "").slice(0, 10) === date);
    if (tripDecisions.length) {
      const decisionCount = tripDecisions.reduce((sum: number, decision: any) => {
        if (decision.selected === false || decision.cancelled || decision.isCancelled ||
            ["cancelled", "deleted", "void"].includes(String(decision.status || "").toLowerCase())) return sum;
        const count = Number(decision.acceptedTrips ?? decision.numberOfTrips ?? decision.trips ?? decision.recordedTrips);
        return sum + (Number.isFinite(count) && count > 0 ? count : 0);
      }, 0);
      if (decisionCount > 0) return decisionCount;
    }
    const dailyRows = [
      ...(Array.isArray(snapshot.performanceDailyRows) ? snapshot.performanceDailyRows : []),
      ...(Array.isArray(snapshot.dailyRows) ? snapshot.dailyRows : []),
      ...(Array.isArray(snapshot.workingSheet) ? snapshot.workingSheet : []),
    ];
    const daily = dailyRows.find((row: any) => String(row.date || "").slice(0, 10) === date);
    const count = Number(daily?.trips);
    if (daily && Number.isFinite(count) && count > 0) return count;
    const recordedCount = Number(statement.recordedTripsByDate?.[date]);
    if (Number.isFinite(recordedCount) && recordedCount > 0) return recordedCount;
  }
  const explicit = Number(item?.tripCount ?? item?.numberOfTrips ?? item?.trips);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const described = String(item?.description || "").match(/(?:·|\|)\s*(\d+(?:\.\d+)?)\s+trips?\b/i);
  if (described && Number(described[1]) > 0) return Number(described[1]);
  return String(item?.unit || "").toLowerCase().includes("trip") ? Math.max(0, Number(item?.qty) || 0) : 0;
};
const savedHireBillRows = (bill: any) => {
  const items = Array.isArray(bill?.items) ? bill.items : [];
  const hireItems = items.map((item: any, index: number) => ({ item, index }))
    .filter(({ item }: any) => isSavedHireLine(bill, item));
  const dieselItems = items.map((item: any, index: number) => ({ item, index }))
    .filter(({ item }: any) => String(item?.source || "").startsWith(SAVED_HIRE_DIESEL_PREFIX));
  const usedDiesel = new Set<number>();
  const pairedByHireIndex = new Map<number, any>();
  for (const { item, index } of hireItems) {
    const date = String(item?.date || "").slice(0, 10);
    const match = dieselItems.find(({ item: diesel, index: dieselIndex }: any) =>
      !usedDiesel.has(dieselIndex) &&
      Number(diesel?.equipmentId || 0) > 0 &&
      Number(diesel?.equipmentId || 0) === Number(item?.equipmentId || 0) &&
      String(diesel?.date || "").slice(0, 10) === date);
    if (match) {
      usedDiesel.add(match.index);
      pairedByHireIndex.set(index, match.item);
    }
  }
  const entries: Array<{ item: any; index: number; pairedDiesel?: any; tripCount?: number }> = [];
  for (const { item, index } of items.map((item: any, index: number) => ({ item, index }))) {
    if (isSavedHireLine(bill, item)) {
      entries.push({ item, index, pairedDiesel: pairedByHireIndex.get(index), tripCount: savedHireTripCount(bill, item) });
    } else if (String(item?.source || "").startsWith(SAVED_HIRE_DIESEL_PREFIX)) {
      if (!usedDiesel.has(index)) entries.push({ item, index });
    } else {
      entries.push({ item, index });
    }
  }
  const byDate = new Map<string, typeof entries>();
  for (const entry of entries) {
    const date = String(entry.item?.date || "").slice(0, 10) || "unknown";
    byDate.set(date, [...(byDate.get(date) || []), entry]);
  }
  return Array.from(byDate, ([date, rows]) => ({
    date,
    rows: rows.sort((a, b) => a.index - b.index),
    hireCount: rows.filter(({ item }) => isSavedHireLine(bill, item)).length,
    hireAmount: items.reduce((sum: number, item: any) =>
      sum + (String(item?.date || "").slice(0, 10) === date &&
        !String(item?.source || "").startsWith(SAVED_HIRE_DIESEL_PREFIX) ? Number(item?.amount) || 0 : 0), 0),
    dieselAmount: items.reduce((sum: number, item: any) =>
      sum + (String(item?.date || "").slice(0, 10) === date &&
        String(item?.source || "").startsWith(SAVED_HIRE_DIESEL_PREFIX) ? Number(item?.amount) || 0 : 0), 0),
    total: items.reduce((sum: number, item: any) =>
      sum + (String(item?.date || "").slice(0, 10) === date ? Number(item?.amount) || 0 : 0), 0),
  })).sort((a, b) => a.date.localeCompare(b.date));
};
const isSavedNonMonthlyHireBill = (bill: any) =>
  Array.isArray(bill?.items) && bill.items.some((item: any) =>
    isSavedHireLine(bill, item) ||
    String(item?.source || "").startsWith(SAVED_HIRE_DIESEL_PREFIX));
const savedBillContentsTypeLabel = (bill: any) => {
  const labels: Record<string, string> = {
    equipment: "Equipment hire", material: "Material supply", transport: "Transport", labour: "Labour", other: "Other",
  };
  const order = ["equipment", "material", "transport", "labour", "other"];
  const categories = new Set((Array.isArray(bill?.items) ? bill.items : [])
    .map((item: any) => String(item?.category || "other").toLowerCase()));
  return order.filter(category => categories.has(category)).map(category => labels[category]).join(" + ") || "Other";
};
const formatHireAuditAt = (value: string | null | undefined) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
};
const dailyDieselAuditKey = (equipmentId: number, date: string) => `${equipmentId}|${date}`;
const roundHireMoney = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;
const formatHireMeasure = (value: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);
const vendorBillErrorMessage = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error || "Could not save vendor bill.");
  const separator = message.indexOf(": ");
  if (!/^\d{3}$/.test(message.slice(0, separator)) || separator < 0) return message;
  try {
    const body = JSON.parse(message.slice(separator + 2));
    return typeof body?.message === "string" && body.message.trim() ? body.message : message;
  } catch {
    return message;
  }
};
const isActiveHireSiteTrip = (activity: any) =>
  activity?.source === "site_material_trip" &&
  !activity.isDeleted && !activity.deleted && !activity.deletedAt && !activity.cancelled && !activity.cancelledAt && !activity.isCancelled &&
  !["cancelled", "deleted", "void"].includes(String(activity.status || "").toLowerCase());

const formatTimestamp = (ts: string | Date | null | undefined): string => {
  if (!ts) return "";
  try {
    let d: Date;
    if (typeof ts === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ts)) {
      d = new Date(`${ts}T00:00:00`);
      if (Number.isNaN(d.getTime()) || format(d, "yyyy-MM-dd") !== ts) return "";
      return format(d, "dd-MMM-yy");
    }
    if (typeof ts === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(ts)) {
      d = new Date(ts.replace(" ", "T") + "Z");
    } else {
      d = new Date(ts as string);
    }
    if (Number.isNaN(d.getTime())) return "";
    return format(d, "dd-MMM-yy HH:mm");
  } catch { return ""; }
};

type ViewMode = "list" | "form" | "detail";

interface LineItem {
  rolesUnconfirmed?: boolean;
  tripId?: number | null;
  roleWarning?: string | null;
  transportPricingNote?: string | null;
  arrangementPricing?: ArrangementPricing | null;
  transportPricing?: import("@shared/vendorBillTransport").TransportPricing | null;
  actualMt?: number | null;
  equipmentLogEvidence?: EquipmentLogEvidence | null;
  date: string;
  category: string;
  description: string;
  qty: number;
  unit: string;
  rate: number;
  amount: number;
  source: string;
  sourceType?: string | null;
  sourceId?: number | string | null;
  equipmentId: number | null;
  leadDistance: number | null;
  siteName?: string | null;
  billedIn?: { billNo: string; billStatus: string } | null;
  suppliedTo?: string | null;
  transporter?: string | null;
  vehicleNumber?: string | null;
  receiptNumber?: string | null;
  initialBlank?: boolean;
  vendorName?: string | null;
  reimbursementReason?: string;
  hireGroupId?: string;
  physicalQuantity?: number;
  physicalUnit?: string;
  unitRateWarning?: string;
}

type AdditionalAdjustment = { label: string; amount: number };

/**
 * Older bills have no additional_adjustments value (and the additive backend
 * column is nullable), so keep all readers tolerant of null/undefined while
 * always giving the editor a stable array to work with.
 */
function normalizeAdditionalAdjustments(value: unknown): AdditionalAdjustment[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry: any) => ({
    label: String(entry?.label ?? entry?.reason ?? ""),
    amount: Number.isFinite(Number(entry?.amount)) ? Number(entry.amount) : 0,
  }));
}

function billAdditionalAdjustments(bill: any): AdditionalAdjustment[] {
  return normalizeAdditionalAdjustments(bill?.additionalAdjustments ?? bill?.additional_adjustments);
}

const categoryOrder: Record<string, number> = { equipment: 0, material: 1, transport: 2, labour: 3, other: 4 };

const isAutoLineSource = (source: string) => source === "auto" || source.startsWith("auto:");
const isGeneratedEvidenceLine = (source: string) =>
  isAutoLineSource(source) || ["hire_group", "hire_statement"].includes(source);

/**
 * Keep the banner preflight and the authoritative post-conversion check on
 * the same source-qualified projection. The latter receives `mapped`, so it
 * checks the exact candidates that will be merged after pull-time conversion.
 */
function sourceQualifiedDuplicateBillItemPayload(item: LineItem) {
  return {
    ...duplicateBillItemPayload(item),
    source: item.source,
    sourceType: item.sourceType ?? null,
    sourceId: item.sourceId ?? null,
  };
}

type HireDecision = { date: string; decision: "full_day" | "half_day" | "exclude"; reason?: string };
type DailyDieselAudit = {
  ignored?: boolean;
  ignoredBy?: string;
  ignoredAt?: string;
  restoredBy?: string;
  restoredAt?: string;
  originalUsage?: number;
  editedUsage?: number;
  editReason?: string;
  editedBy?: string;
  editedAt?: string;
};
type HireGroup = BillHireTerms & {
  id: string; hireStatementId?: number; hasFrozenTaxBase?: boolean; equipmentId: number; periodFrom: string; periodTo: string;
  basis: HireBillingBasis; rate: number; quantityOverride?: number;
  includeInBill?: boolean;
  grossAmountOverride?: number; dailyDecisions: HireDecision[];
  tripDecisions: { source: "dpr_log" | "plant_usage" | "site_material_trip" | "bulk_transport_trip"; sourceId: number; selected?: boolean; correctedTrips?: number; remarks?: string; separateFromOperational?: boolean }[];
  exceptionDecisions: any[]; dieselNormOverride?: number; dieselNormBasisOverride?: string;
  dieselRecoveryDecision?: "accept" | "edit" | "ignore"; dieselRecoveryFinalAmount?: number; dieselRecoveryRemarks?: string;
  dieselRecoveryDecidedBy?: string; dieselRecoveryDecidedAt?: string;
  breakdownHoursPerDay?: number; breakdownGraceDays?: number;
  rateCardId?: number;
  rateCardUpdateReason?: string;
  projectSite?: string;
  siteName?: string | null;
  adjustments?: {
    otherDebit?: number;
    otherDebitReason?: string;
    advanceAdjustment?: number;
    advanceAdjustmentReason?: string;
    advanceAdjustmentDate?: string | null;
    otherCredit?: number;
    otherCreditReason?: string;
  };
};

function hireEquipmentType(equipment: any): string {
  const explicit = String(equipment?.equipmentType || "").trim();
  return !explicit || explicit.toLowerCase() === "equipment"
    ? derivedEquipmentType(equipment?.name)
    : explicit;
}

const HIRE_BASIS_LABELS: Record<HireBillingBasis, string> = {
  monthly: "Monthly Hire Available",
  daily: "Daily Hire Available",
  trip: "Trip Hire Available",
  hourly: "Hourly Hire Available",
};
// New bill previews use the restored Master contract; historical selections
// continue to use saved bill-specific terms rather than today's Master values.
function calculationTermsForBill(group: HireGroup, equipment: any) {
  if (group.hireStatementId || group.savedTerms) return savedCalculationTermsForBill(group, equipment);
  return {
    billingBasis: group.basis, rate: group.rate,
    hireStartDate: equipment.hireStartDate, hireEndDate: equipment.hireEndDate,
    monthlyDivisorType: equipment.hireMonthlyDivisorType || "30",
    monthlyDivisor: equipment.hireMonthlyDivisor,
    dieselResponsibility: equipment.hireDieselResponsibility,
    breakdownDeductionEnabled: !!equipment.hireBreakdownDeductionEnabled,
  };
}
const validHireDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const HIRE_HSD_REIMBURSEMENT_PREFIX = "auto:hire_hsd_reimbursement:";
const isHireHsdReimbursementLine = (item: { source?: string | null }) =>
  String(item.source || "").toLowerCase().startsWith(HIRE_HSD_REIMBURSEMENT_PREFIX);
const dailyHsdSourceParts = (item: { source?: string | null; date?: string | null }) => {
  const source = String(item.source || "");
  if (!source.toLowerCase().startsWith(HIRE_HSD_REIMBURSEMENT_PREFIX)) return null;
  const tail = source.slice(HIRE_HSD_REIMBURSEMENT_PREFIX.length);
  const separator = tail.lastIndexOf(":");
  const date = separator >= 0 ? tail.slice(separator + 1) : "";
  if (separator <= 0 || !validHireDate(date) || date !== String(item.date || "").slice(0, 10)) return null;
  return { groupId: tail.slice(0, separator), date };
};

const BILL_TYPES = [
  { value: "equipment", label: "EQUIPMENT HIRE" },
  { value: "material", label: "MATERIAL SUPPLY" },
  { value: "transport", label: "TRANSPORT" },
  { value: "labour", label: "LABOUR" },
  { value: "all", label: "All Types (Combined)" },
  { value: "other", label: "OTHER / MISCELLANEOUS" },
];
const FRESH_BILL_TYPE = "all";

const LINE_ITEM_UNITS = ["HRS", "DAYS", "TRIP", "TRIPS", "MT", "KL", "NOS", "KGS", "LITERS", "CFT", "CUM", "MONTHS", "KM", "HEAD-DAY"];

function getCategoryBadgeClass(category: string) {
  switch (category) {
    case "equipment": return "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400 border-orange-300";
    case "material": return "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-blue-300";
    case "transport": return "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 border-green-300";
    case "labour": return "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400 border-purple-300";
    default: return "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400 border-gray-300";
  }
}

function getCategoryLabel(category: string) {
  switch (category) {
    case "equipment": return "EQUIP";
    case "material": return "MATL";
    case "transport": return "TRNS";
    case "labour": return "LABOUR";
    default: return "OTHER";
  }
}


function extractDiesel(description: string): number {
  const match = description.match(/DIESEL:\s*(\d+(?:\.\d+)?)L/i);
  return match ? parseFloat(match[1]) : 0;
}

/** Mirrors the server's period tank reconciliation for the review preview. */
function hclMonthlyDieselPeriod(activities: readonly any[], equipment: any) {
  const periodActivities = normalizeHireActivities(activities as HireActivity[])
    .filter(row => (!equipment?.hireStartDate || row.businessDate >= equipment.hireStartDate) &&
      (!equipment?.hireEndDate || row.businessDate <= equipment.hireEndDate))
    .sort((a, b) =>
    a.businessDate.localeCompare(b.businessDate) || String(a.occurredAt || "").localeCompare(String(b.occurredAt || "")));
  const runtime = periodActivities.reduce((sum, row: any) => sum + Math.max(0, Number(row.hoursOrKmRun) || 0), 0);
  const expectedDiesel = Number.isFinite(Number(equipment?.consumptionNorm))
    ? Math.round(runtime * Number(equipment.consumptionNorm) * 100) / 100 : null;
  const stockRows = periodActivities.filter((row: any) => String(row.dieselSource || "").toLowerCase() === "plant_stock");
  const opening = stockRows.length ? Number((stockRows[0] as any).openingDiesel) : NaN;
  const closing = stockRows.length ? Number((stockRows.at(-1) as any).closingDiesel) : NaN;
  const actualDiesel = stockRows.length && Number.isFinite(opening) && opening >= 0 && Number.isFinite(closing) && closing >= 0 &&
    stockRows.every((row: any) => Number.isFinite(Number(row.actualDiesel)))
    ? Math.round(Math.max(0, opening + stockRows.reduce((sum, row: any) => sum + Number(row.actualDiesel || 0), 0) - closing) * 100) / 100
    : null;
  const reliable = String(equipment?.hireDieselResponsibility || "").toLowerCase() === "hlc" && actualDiesel != null && expectedDiesel != null;
  return { actualDiesel, expectedDiesel, difference: reliable ? actualDiesel! - expectedDiesel! : null, reliable, dailyRows: [] };
}

function inferSiteNameFromDescription(description: string | undefined, existingSiteName: string | null | undefined): string | null {
  if (existingSiteName) return existingSiteName;
  if (!description) return null;
  const d = description.toUpperCase();
  if (d.includes("(SITE-UNLINKED)")) return "SITE*";
  if (d.includes("(SITE TRIP)")) return "SITE: TRIP";
  if (d.includes("(PLANT)")) return "PLANT";
  if (d.includes("(SITE)")) return "SITE";
  return null;
}

function parseSiteBadge(item: { siteName?: string | null; description?: string }): { type: "site" | "plant" | "site-unlinked"; label: string } | null {
  const resolved = inferSiteNameFromDescription(item.description, item.siteName);
  if (!resolved) return null;
  const sn = resolved.toUpperCase();
  if (sn === "PLANT") return { type: "plant", label: "PLANT" };
  if (sn.startsWith("PLANT:") || sn.startsWith("PLANT ")) {
    const name = sn.replace(/^PLANT[:\s]\s*/, "").trim();
    return { type: "plant", label: name ? `PLANT · ${name}` : "PLANT" };
  }
  if (sn.startsWith("SITE*")) {
    const name = sn.replace(/^SITE\*:?\s*/, "").trim();
    return { type: "site-unlinked", label: name ? `SITE* · ${name}` : "SITE*" };
  }
  if (sn.startsWith("SITE")) {
    const name = sn.replace(/^SITE:?\s*/, "").trim();
    return { type: "site", label: name ? `SITE · ${name}` : "SITE" };
  }
  return { type: "site", label: sn };
}

function getLabourSource(item: { siteName?: string | null; description?: string; category?: string }): "plant" | "site" | "other" {
  const resolved = inferSiteNameFromDescription(item.description, item.siteName);
  if (!resolved) return "other";
  const sn = resolved.toUpperCase();
  if (sn === "PLANT" || sn.startsWith("PLANT:") || sn.startsWith("PLANT ")) return "plant";
  if (sn.startsWith("SITE")) return "site";
  return "other";
}

function getSiteBadgeClass(type: "site" | "plant" | "site-unlinked"): string {
  switch (type) {
    case "site": return "bg-blue-50 text-blue-700 border-blue-300 dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-700";
    case "plant": return "bg-green-50 text-green-700 border-green-300 dark:bg-green-900/30 dark:text-green-400 dark:border-green-700";
    case "site-unlinked": return "bg-orange-50 text-orange-700 border-orange-300 dark:bg-orange-900/30 dark:text-orange-400 dark:border-orange-700";
  }
}

type RateGroup<T extends Pick<LineItem, "category" | "description" | "unit" | "equipmentId"> = LineItem> = SharedRateGroup<T>;

type BulkRateSelection = {
  rate: number;
  leadDistance: number;
  targetUnit: string;
  unitOptions: RateCardUnitOption[];
};

const STATUS_ORDER = ["draft", "verified", "approved", "paid"] as const;

function getStatusBadgeClass(status: string) {
  switch (status) {
    case "voided": return "bg-red-600 text-white border-red-700";
    case "draft": return "bg-amber-500 text-white border-amber-600";
    case "verified": return "bg-emerald-600 text-white border-emerald-700";
    case "approved": return "bg-indigo-600 text-white border-indigo-700";
    case "paid": return "bg-blue-600 text-white border-blue-700";
    default: return "bg-gray-500 text-white border-gray-600";
  }
}

function getStatusColor(status: string) {
  switch (status) {
    case "draft": return "text-amber-600 dark:text-amber-400";
    case "verified": return "text-emerald-600 dark:text-emerald-400";
    case "approved": return "text-indigo-600 dark:text-indigo-400";
    case "paid": return "text-blue-600 dark:text-blue-400";
    default: return "";
  }
}

function formatCurrency(amount: number | null | undefined) {
  if (amount == null) return "0.00";
  return Number(amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatQty(qty: number | null | undefined) {
  if (qty == null) return "0.00";
  return Number(qty).toFixed(2);
}

function getBillTypeLabel(type: string) {
  return BILL_TYPES.find(t => t.value === type.toLowerCase())?.label || type.toUpperCase();
}

// 06M-A: Payment Mode / Paid By on a vendor bill — same option semantics as
// PI/diesel. Entry preferred once the bill is PAID; values display read-only
// otherwise. Deliberately NO payment evidence / QR / screenshot upload.
const VB_MODE_LABELS: Record<string, string> = { cash: "CASH", credit: "CREDIT", advance: "ADVANCE", upi: "UPI", cheque: "CHEQUE", rtgs: "RTGS / NEFT" };

function useVendorBillCompanyAccounts(enabled: boolean, paymentAccountKey?: string | null) {
  const query = useQuery<{ id: string; name: string; type: string; source?: string }[]>({
    queryKey: ["/api/vendor-bills/company-accounts", "vendor-bill-payment"],
    queryFn: () => fetch("/api/vendor-bills/company-accounts?includeThirdParty=true", { credentials: "include" }).then(async response => {
      if (!response.ok) throw new Error((await response.text()) || "Could not load company accounts");
      return response.json();
    }),
    enabled,
  });
  return { ...query, selectedAccount: query.data?.find(account => account.id === paymentAccountKey) };
}

export function VendorBillPaidAccount({ paymentAccountKey }: { paymentAccountKey?: string | null }) {
  const { selectedAccount } = useVendorBillCompanyAccounts(!!paymentAccountKey, paymentAccountKey);
  return selectedAccount ? (
    <span data-testid="status-paid-account" className="text-[12px] font-medium text-muted-foreground whitespace-nowrap leading-tight">{selectedAccount.name}</span>
  ) : null;
}

function vendorBillPaidByLabel(paidBy: unknown): string {
  if (typeof paidBy !== "string" || paidBy.length === 0) return "\u2014";
  const normalized = paidBy.trim().toUpperCase();
  if (normalized === "COMPANY") return "Company";
  if (normalized === "ALPS") return "ALPS";
  if (isAlpsLikeFreeTextPayer(paidBy)) return `${paidBy} (recorded as text \u2014 needs confirming)`;
  if (normalized === "PERSONAL") return "PERSONAL";
  return `PERSONAL \u2014 ${paidBy}`;
}

export function VendorBillPaymentDetails({
  bill,
  canEditPayment,
  canRecordMissingPaidAmount = false,
}: {
  bill: any;
  canEditPayment: boolean;
  canRecordMissingPaidAmount?: boolean;
}) {
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<string>(bill.paymentMode || "");
  const [paidByKind, setPaidByKind] = useState<"" | "company" | "alps" | "personal">(
    !bill.paidBy ? "" : bill.paidBy === "company" || bill.paidBy === "alps" ? bill.paidBy : "personal");
  const [payerName, setPayerName] = useState<string>(
    bill.paidBy && bill.paidBy !== "company" && bill.paidBy !== "alps" && bill.paidBy !== "PERSONAL" ? bill.paidBy : "");
  const [amountPaid, setAmountPaid] = useState<string>(() => initialVendorBillPaidAmount(bill));
  const [missingPaidAmount, setMissingPaidAmount] = useState("");
  const [paymentAccountKey, setPaymentAccountKey] = useState<string>(bill.paymentAccountKey || "");
  const isEquipmentHire = hasCumulativeVendorPayment(bill.billType);
  const accountsQuery = useVendorBillCompanyAccounts(
    (editing && (paidByKind === "company" || paidByKind === "alps")) || !!bill.paymentAccountKey,
    bill.paymentAccountKey,
  );
  const netPayable = bill.netPayableAmount != null
    ? Number(bill.netPayableAmount)
    : getBillFinancialTotals(bill).netTotal;
  // A Paid status is not evidence of the cash/bank amount. Display only the
  // recorded cumulative figure; keep the existing payment-entry workflow.
  const effectivePaid = bill.amountPaid != null && bill.amountPaid !== "" && Number.isFinite(Number(bill.amountPaid))
    ? Number(bill.amountPaid) : null;
  const settlementLine = vendorBillSettlementLine(bill);
  const displayBalance = vendorBillBalance(netPayable, effectivePaid, bill.settlementType);
  const isMissingPaidAmount = bill.status === "paid" && effectivePaid == null;
  const needsMissingPaidAmount = isMissingPaidAmount && Number.isFinite(netPayable) && netPayable >= 0;
  const missingPaidAmountValue = Number(missingPaidAmount);
  const selectedAccount = accountsQuery.selectedAccount;
  const invalidatePaidAmountViews = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/vendor-bills"] });
    queryClient.invalidateQueries({ queryKey: [`/api/vendor-bills/${bill.id}`] });
    queryClient.invalidateQueries({ queryKey: ["/api/vendor-bills/attention"] });
  };

  const saveMutation = useMutation({
    mutationFn: () => apiRequest("PATCH", `/api/vendor-bills/${bill.id}/payment-details`, {
      paymentMode: mode || null,
      paidBy: paidByKind === "" ? null : paidByKind === "company" || paidByKind === "alps"
        ? paidByKind : (payerName.trim() ? payerName.trim().toUpperCase() : "PERSONAL"),
      ...(isEquipmentHire && amountPaid !== "" ? { amountPaid: Number(amountPaid) } : {}),
      paymentAccountKey: paidByKind === "company" || paidByKind === "alps" ? paymentAccountKey || null : null,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-bills"] });
      queryClient.invalidateQueries({ queryKey: [`/api/vendor-bills/${bill.id}`] });
      toast({ title: "Payment details saved" });
      setEditing(false);
    },
    onError: (err: any) => {
      toast({
        title: "Failed to save payment details",
        description: isForbiddenError(err) ? NO_PERMISSION_DESCRIPTION : err.message,
        variant: "destructive",
      });
    },
  });
  const missingPaidAmountMutation = useMutation({
    mutationFn: () => apiRequest("PATCH", `/api/vendor-bills/${bill.id}/attention/paid-amount`, {
      amountPaid: missingPaidAmountValue,
    }),
    onSuccess: () => {
      invalidatePaidAmountViews();
      if (isEquipmentHire) setAmountPaid(missingPaidAmount);
      setMissingPaidAmount("");
      toast({ title: "Paid amount recorded" });
    },
    onError: (err: any) => toast({
      title: "Failed to record paid amount",
      description: isForbiddenError(err) ? NO_PERMISSION_DESCRIPTION : err.message,
      variant: "destructive",
    }),
  });

  return (
    <div className="border-t pt-4" data-testid="section-payment-details">
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider">Payment Details</p>
        {canEditPayment && !editing && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)} data-testid="button-edit-payment-details">
            <Edit className="w-3 h-3 mr-1" /> {bill.paymentMode || bill.paidBy ? "EDIT" : "ADD"}
          </Button>
        )}
      </div>
      {!editing ? (
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline" data-testid="badge-vb-payment-mode">
            MODE: {bill.paymentMode ? (VB_MODE_LABELS[bill.paymentMode] || String(bill.paymentMode).toUpperCase()) : "\u2014"}
          </Badge>
          <Badge variant="outline" data-testid="badge-vb-paid-by">
            PAID BY: {vendorBillPaidByLabel(bill.paidBy)}
          </Badge>
          <Badge variant="outline">PAID: {effectivePaid == null ? "—" : `₹${formatCurrency(effectivePaid)}`}</Badge>
          <Badge variant="outline">BALANCE THIS BILL: {displayBalance == null ? "—" : bill.settlementType === "carried_forward"
            ? settlementLine
            : `₹${formatCurrency(displayBalance)}`}</Badge>
          {settlementLine && bill.settlementType === "rounded_off" &&
            <Badge variant="outline">SETTLEMENT: {settlementLine}</Badge>}
          {selectedAccount && <Badge variant="outline">ACCOUNT: {selectedAccount.name}</Badge>}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Payment Mode</p>
            <Select value={mode} onValueChange={setMode}>
              <SelectTrigger data-testid="select-vb-payment-mode"><SelectValue placeholder="SELECT MODE" /></SelectTrigger>
              <SelectContent>
                {Object.entries(VB_MODE_LABELS).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Paid By</p>
            <Select value={paidByKind} onValueChange={(v) => {
              setPaidByKind(v as any);
              setPaymentAccountKey("");
            }}>
              <SelectTrigger data-testid="select-vb-paid-by"><SelectValue placeholder="SELECT PAYER" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="company">Company</SelectItem>
                <SelectItem value="alps">ALPS</SelectItem>
                <SelectItem value="personal">PERSONAL</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {paidByKind === "personal" && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Payer Name</p>
              <Input
                value={payerName}
                onChange={(e) => setPayerName(e.target.value)}
                onBlur={(e) => setPayerName(e.target.value)}
                placeholder="WHO PAID?"
                className="uppercase"
                data-testid="input-vb-payer-name"
              />
            </div>
          )}
          {(paidByKind === "company" || paidByKind === "alps") && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Bank / Account</p>
              <Select value={paymentAccountKey} onValueChange={setPaymentAccountKey}>
                <SelectTrigger data-testid="select-vb-payment-account"><SelectValue placeholder="SELECT ACCOUNT" /></SelectTrigger>
                <SelectContent>
                  {(accountsQuery.data || [])
                    .filter(account => (account.source ?? "own") === (paidByKind === "alps" ? "third_party" : "own"))
                    .map(account => <SelectItem key={account.id} value={account.id}>{account.name} · {account.type}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {isEquipmentHire && !isMissingPaidAmount && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Paid This Bill (cumulative ₹)</p>
              <Input
                type="number" min="0" step="0.01" value={amountPaid}
                onChange={e => setAmountPaid(e.target.value)}
                data-testid="input-vb-amount-paid"
              />
              <p className="mt-1 text-[10px] text-muted-foreground">
                Net payable ₹{formatCurrency(netPayable)} · {amountPaid === "" ? "balance —" : (() => {
                  const difference = vendorBillDifference(netPayable, Number(amountPaid));
                  return difference < 0
                    ? `credit ₹${formatCurrency(Math.abs(difference))}`
                    : `balance ₹${formatCurrency(difference)}`;
                })()}
              </p>
            </div>
          )}
          <div className="sm:col-span-3 flex gap-2 justify-end">
            <Button variant="outline" size="sm" onClick={() => setEditing(false)} data-testid="button-cancel-payment-details">CANCEL</Button>
            <Button size="sm" onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending || (isEquipmentHire && amountPaid !== "" && !hasVendorBillCentPrecision(Number(amountPaid)))}
              data-testid="button-save-payment-details">
              {saveMutation.isPending && <Loader2 className="w-3 h-3 animate-spin mr-1" />} SAVE
            </Button>
          </div>
        </div>
      )}
      {canRecordMissingPaidAmount && isMissingPaidAmount && (
        <p className="mt-3 text-sm font-medium text-amber-800 dark:text-amber-300" data-testid="text-paid-amount-not-recorded">
          Paid amount not recorded
        </p>
      )}
      {canRecordMissingPaidAmount && needsMissingPaidAmount && !missingPaidAmountMutation.isSuccess && (
        <div className="mt-3 rounded-md border p-3" data-testid="section-vb-missing-paid-amount">
          <div className="space-y-1">
            <Label htmlFor={`vb-missing-paid-amount-${bill.id}`}>Paid amount (₹)</Label>
            <p className="text-xs text-muted-foreground" data-testid="text-vb-paid-amount-net-reference">
              Net payable: ₹{formatCurrency(netPayable)}
              {missingPaidAmount !== "" && Number.isFinite(missingPaidAmountValue) &&
                ` · Balance after entry: ₹${formatCurrency(netPayable - missingPaidAmountValue)}`}
            </p>
          </div>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
            <Input
              id={`vb-missing-paid-amount-${bill.id}`}
              type="number"
              min="0"
              step="0.01"
              value={missingPaidAmount}
              onChange={event => setMissingPaidAmount(event.target.value)}
              data-testid="input-vb-missing-paid-amount"
            />
            <Button
              type="button"
              onClick={() => missingPaidAmountMutation.mutate()}
              disabled={missingPaidAmount === "" || !Number.isFinite(missingPaidAmountValue) ||
                missingPaidAmountValue < 0 || missingPaidAmountMutation.isPending}
              data-testid="button-record-vb-missing-paid-amount"
            >
              {missingPaidAmountMutation.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
              RECORD AMOUNT
            </Button>
          </div>
        </div>
      )}
      {canRecordMissingPaidAmount && isMissingPaidAmount && Number.isFinite(netPayable) && netPayable < 0 && (
        <p className="mt-3 text-xs text-amber-700 dark:text-amber-300" data-testid="text-vb-negative-net-paid-review-only">
          Negative-net bills are review-only; an amount cannot be recorded here.
        </p>
      )}
    </div>
  );
}

export default function VendorBills() {
  const [, setLocation] = useLocation();
  const [billScope, setBillScope] = useState<BillScope>("unpaid");
  const { toast } = useToast();
  const { getPlantBackLink } = useOrigin();
  const backLink = getPlantBackLink({ defaultTab: "stock" });
  const { featureCan, user } = useAuth();
  const canReadAuditHistory = user?.isOwner === true;
  const canViewFinancials = featureCan("payables", "view");
  const canExportFinancials = featureCan("payables", "export");
  useEffect(() => {
    if (!canViewFinancials) queryClient.removeQueries({ predicate: query =>
      (query.queryKey[0] === "/api/vendor-bills" && query.queryKey[1] === "financial-review") });
  }, [canViewFinancials]);
  const financialReview = useQuery<VendorBillWithItems[]>({
    queryKey: ["/api/vendor-bills", "financial-review", user?.id],
    queryFn: async () => {
      const response = await fetch("/api/vendor-bills/financial-review", { credentials: "include", cache: "no-store" });
      if (!response.ok) throw new Error("Financial information is not available.");
      return response.json();
    },
    enabled: canViewFinancials,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const { companyName, companyShortName, logoFile } = useFeatureFlags();
  const canCreate = featureCan("vendor_bills", "add");
  const canEdit = featureCan("vendor_bills", "edit");
  const canViewBills = featureCan("vendor_bills", "view");
  const canDelete = featureCan("vendor_bills", "cancel");
  const canVoid = !!user?.isOwner;
  const canMarkPaid = featureCan("vendor_bills", "final");
  const canExport = featureCan("vendor_bills", "export");
  const { data: settlementSettings } = useQuery<{ roundOffLimit: number }>({
    queryKey: ["/api/vendor-bills/settlement-settings"],
    enabled: canMarkPaid,
  });
  const roundOffLimit = settlementSettings?.roundOffLimit ?? 100;

  const [view, setView] = useState<ViewMode>("list");
  const [selectedBillId, setSelectedBillId] = useState<number | null>(null);
  const [hireVerificationHsdNotice, setHireVerificationHsdNotice] = useState<{
    billId: number;
    months: HsdRecoveryVerificationMonth[];
  } | null>(null);
  const [pendingHsdReconciliation, setPendingHsdReconciliation] = useState<{
    billId: number;
    monthKey: string;
  } | null>(null);
  const scrolledHsdReconciliationRef = useRef<string | null>(null);
  const requestedReturnTo = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("returnTo") : null;
  const payablesReturnTo = requestedReturnTo === "/reports/vendor-payables" || requestedReturnTo?.startsWith("/reports/vendor-payables/")
    ? requestedReturnTo
    : null;
  useEffect(() => {
    const id = Number(new URLSearchParams(window.location.search).get("billId"));
    if (Number.isSafeInteger(id) && id > 0) { setSelectedBillId(id); setView("detail"); }
  }, []);
  const [editingBillId, setEditingBillId] = useState<number | null>(null);
  const [editingBillStatus, setEditingBillStatus] = useState("draft");
  const [editingBillOriginalNo, setEditingBillOriginalNo] = useState("");
  const [paidAmountMissingOnly, setPaidAmountMissingOnly] = useState(false);
  const [checkingPossibleDoubles, setCheckingPossibleDoubles] = useState(false);
  const [pendingPossibleDoubleSave, setPendingPossibleDoubleSave] = useState<{
    billId: number | null;
    data: any;
    matches: PossibleDoubleBillMatch[];
    checkError?: string;
  } | null>(null);
  const [reopenBillAction, setReopenBillAction] = useState<{ billId: number; billNo: string } | null>(null);
  const [reopenBillReason, setReopenBillReason] = useState("");
  const { rememberCalendar, readCalendars } = useWholeBillCalendarSnapshots();
  const renderedHireOutputs = useRef(new Map<string, EquipmentHireExportData>());
  const [historicalHireBillId, setHistoricalHireBillId] = useState<number | null>(null);
  const _vbSp = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const mgmtReportSite = _vbSp?.get("from") === "management-report" ? (_vbSp?.get("site") || null) : null;

  const VB_FILTER_URL_KEYS = ["dateFrom", "dateTo", "site"];
  const vbUrlHasFilterParams = VB_FILTER_URL_KEYS.some((k) => _vbSp?.has(k));
  const vbUrlFilterDefaults = vbUrlHasFilterParams ? {
    dateFrom: _vbSp?.get("dateFrom") ?? "",
    dateTo: _vbSp?.get("dateTo") ?? "",
    site: _vbSp?.get("site") ?? "",
  } : {};

  const [vbFilters, setVbFilters, resetVbFilters] = usePersistedFilters(
    "vendor-bills:filters:v1",
    {
      dateFrom: "",
      dateTo: "",
      vendor: "all",
      status: "all",
      category: "all",
      party: "all",
      site: "",
      ...vbUrlFilterDefaults,
    },
    { shouldHydrate: !vbUrlHasFilterParams },
  );

  const filterDateFrom = vbFilters.dateFrom;
  const filterDateTo = vbFilters.dateTo;
  const filterVendor = vbFilters.vendor;
  const filterStatus = vbFilters.status;
  const filterCategory = vbFilters.category;
  const filterParty = vbFilters.party;
  const filterSite = vbFilters.site;

  const setFilterDateFrom = (v: string) => setVbFilters((f) => ({ ...f, dateFrom: v }));
  const setFilterDateTo = (v: string) => setVbFilters((f) => ({ ...f, dateTo: v }));
  const setFilterVendor = (v: string) => setVbFilters((f) => ({ ...f, vendor: v }));
  const setFilterStatus = (v: string) => setVbFilters((f) => ({ ...f, status: v }));
  const setFilterCategory = (v: string) => setVbFilters((f) => ({ ...f, category: v }));
  const setFilterParty = (v: string) => setVbFilters((f) => ({ ...f, party: v }));
  const setFilterSite = (v: string) => setVbFilters((f) => ({ ...f, site: v }));

  const [billDate, setBillDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [billNo, setBillNo] = useState("");
  const [billType, setBillType] = useState(FRESH_BILL_TYPE);
  const [selectedSiteId, setSelectedSiteId] = useState<string>("");
  const [siteAnswerAtEdit, setSiteAnswerAtEdit] = useState<string | null>(null);
  const [vendorName, setVendorName] = useState("");
  const [periodFrom, setPeriodFrom] = useState("");
  const [periodTo, setPeriodTo] = useState("");
  const [notes, setNotes] = useState("");
  const defaultManualItem: LineItem = { date: "", category: "equipment", description: "", qty: 0, unit: "HRS", rate: 0, amount: 0, source: "manual", equipmentId: null, leadDistance: null, suppliedTo: null, transporter: null, initialBlank: true };
  const [lineItems, setLineItems] = useState<LineItem[]>(canCreate ? [defaultManualItem] : []);
  const [adjustmentLabel, setAdjustmentLabel] = useState("");
  const [adjustmentAmount, setAdjustmentAmount] = useState<number>(0);
  const [additionalAdjustments, setAdditionalAdjustments] = useState<AdditionalAdjustment[]>([]);
  const [gstRateEquipment, setGstRateEquipment] = useState<number>(0);
  const [gstRateMaterial, setGstRateMaterial] = useState<number>(0);
  const [gstRateTransport, setGstRateTransport] = useState<number>(0);
  const [gstRateLabour, setGstRateLabour] = useState<number>(0);
  const [tdsRate, setTdsRate] = useState<number>(0);
  const [labourFilter, setLabourFilter] = useState<"all" | "site" | "plant">("all");
  const [dateGroupExpansionMode, setDateGroupExpansionMode] = useState<"auto" | "expanded" | "collapsed">("auto");
  const [dateGroupExpansionOverrides, setDateGroupExpansionOverrides] = useState<Record<string, boolean>>({});
  const [hireGroups, setHireGroups] = useState<HireGroup[]>([]);
  const [hireBasisChoices, setHireBasisChoices] = useState<Record<string, NonMonthlyHireBasis>>({});
  const [dailyDieselAudits, setDailyDieselAudits] = useState<Record<string, DailyDieselAudit>>({});
  const [dailyDieselEditDrafts, setDailyDieselEditDrafts] = useState<Record<string, { usage: string; reason: string }>>({});
  const [dailyDieselEditErrors, setDailyDieselEditErrors] = useState<Record<string, string>>({});
  const [billSaveError, setBillSaveError] = useState("");
  const [rateCardUpdate, setRateCardUpdate] = useState<{ group: HireGroup; card: EquipmentHireRateCard } | null>(null);
  const [rateCardUpdateReason, setRateCardUpdateReason] = useState("");
  const [vendorHsdDecisions, setVendorHsdDecisions] = useState<Record<string, {
    decision: "accept" | "edit" | "ignore"; finalAmount?: number; remarks?: string;
  }>>({});
  const monthlyHireSeedRef = useRef("");
  const [monthlyHireSeedKey, setMonthlyHireSeedKey] = useState("");
  const contractorAdvanceSeedRef = useRef("");
  const generatedBillAdjustmentRef = useRef("");
  const suppressedAutoItemsRef = useRef(new Set<string>());
  // Source rows are owned by the vendor/period/category query that inserted
  // them. Keeping that context separately lets a changed form reconcile
  // stale auto rows without touching manual evidence.
  const autoItemsContextRef = useRef("");
  const [showEquipmentDailyActivity, setShowEquipmentDailyActivity] = useState(false);
  const dailyDieselAuditContextRef = useRef("");
  useEffect(() => {
    const context = `${view}|${editingBillId ?? "new"}|${vendorName}|${periodFrom}|${periodTo}|${selectedSiteId}`;
    if (dailyDieselAuditContextRef.current === context) return;
    dailyDieselAuditContextRef.current = context;
    setDailyDieselAudits({});
    setDailyDieselEditDrafts({});
    setDailyDieselEditErrors({});
  }, [editingBillId, periodFrom, selectedSiteId, vendorName, view, periodTo]);
  // This identity is pinned when a persisted bill with hire statements is
  // loaded. Do not derive it from mutable working groups: clearing or
  // reloading a group's details must never switch the editor into the new
  // itemized flow mid-edit.
  const isHistoricalHireEdit = editingBillId !== null && historicalHireBillId === editingBillId;


  useEffect(() => {
    setLabourFilter("all");
  }, [vendorName, periodFrom, periodTo]);

  useEffect(() => {
    setDateGroupExpansionMode("auto");
    setDateGroupExpansionOverrides({});
  }, [editingBillId, selectedBillId]);

  const setAllDateGroupsExpanded = (mode: "expanded" | "collapsed") => {
    setDateGroupExpansionMode(mode);
    setDateGroupExpansionOverrides({});
  };
  const toggleDateGroup = (key: string, expanded: boolean) => {
    setDateGroupExpansionOverrides(previous => ({ ...previous, [key]: expanded }));
  };

  const [pendingDeleteAction, setPendingDeleteAction] = useState<{ billId: number; billNo?: string; status?: string } | null>(null);
  const [pendingPaidStatus, setPendingPaidStatus] = useState<{ billId: number; billNo: string; netPayable: number } | null>(null);
  const [paidStatusAmount, setPaidStatusAmount] = useState("");
  const [paidSettlementType, setPaidSettlementType] = useState<"rounded_off" | "carried_forward">("carried_forward");
  const [paidSettlementReason, setPaidSettlementReason] = useState("");
  const paidStatusAmountNumber = Number(paidStatusAmount);
  const paidStatusDifference = pendingPaidStatus && paidStatusAmount !== "" && Number.isFinite(paidStatusAmountNumber)
    ? vendorBillDifference(pendingPaidStatus.netPayable, paidStatusAmountNumber)
    : 0;
  const paidStatusNeedsSettlement = !!pendingPaidStatus && paidStatusAmount !== "" && paidStatusDifference !== 0;
  const paidStatusRoundOffAllowed = canRoundOffVendorBill(!!user?.isOwner, paidStatusDifference, roundOffLimit);

  useEffect(() => {
    if (paidStatusNeedsSettlement && !paidStatusRoundOffAllowed && paidSettlementType !== "carried_forward") {
      setPaidSettlementType("carried_forward");
    }
  }, [paidStatusNeedsSettlement, paidStatusRoundOffAllowed, paidSettlementType]);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [voidBillAction, setVoidBillAction] = useState<{ billId: number; billNo: string } | null>(null);
  const [showBillHistory, setShowBillHistory] = useState(false);
  const [showBillDateDialog, setShowBillDateDialog] = useState(false);
  const [billDateDraft, setBillDateDraft] = useState("");
  const [billDateReason, setBillDateReason] = useState("");
  const [showAliasDialog, setShowAliasDialog] = useState(false);
  const [aliasCanonical, setAliasCanonical] = useState("");
  const [aliasValue, setAliasValue] = useState("");
  const [showSetRatesDialog, setShowSetRatesDialog] = useState(false);
  const [showDraftRateCards, setShowDraftRateCards] = useState(false);
  const draftScrollRef = useRef(0);
  const pendingRateToastRef = useRef<{ title: string; description?: string } | null>(null);
  const [bulkRates, setBulkRates] = useState<Record<string, BulkRateSelection>>({});
  const [showBulkRateConfirmation, setShowBulkRateConfirmation] = useState(false);
  const unitEditGeneration = useRef(0);
  const unitEditContext = `${view}|${editingBillId ?? ""}|${billType}|${selectedSiteId}|${vendorName}|${periodFrom}|${periodTo}`;
  const unitEditContextRef = useRef(unitEditContext);
  unitEditContextRef.current = unitEditContext;
  useEffect(() => { unitEditGeneration.current++; }, [vendorName, editingBillId, view, billType, selectedSiteId, periodFrom, periodTo]);
  const activePullContextRef = useRef("");
  const pullInFlightRef = useRef(false);
  const [pullInFlight, setPullInFlight] = useState(false);
  const formGenerationRef = useRef(0);
  const activeEditingBillIdRef = useRef<number | null>(null);
  const pullTokenRef = useRef<{ context: string; controller: AbortController } | null>(null);
  const cancelActivePull = () => {
    const activePull = pullTokenRef.current;
    if (activePull) {
      activePull.controller.abort();
      pullTokenRef.current = null;
    }
    pullInFlightRef.current = false;
    setPullInFlight(false);
  };
  const updateActivePullContext = (
    type = billType,
    vendor = vendorName,
    from = periodFrom,
    to = periodTo,
  ) => {
    cancelActivePull();
    activePullContextRef.current = `${view}|${editingBillId ?? ""}|${type}|${vendor}|${from}|${to}`;
  };

  const { data: bills, isLoading, isError: billListError } = useQuery<VendorBillWithItems[]>({
    queryKey: filterStatus === "voided" ? ["/api/vendor-bills", "voided-list"] : ["/api/vendor-bills"],
    queryFn: async () => {
      const path = filterStatus === "voided" ? "/api/vendor-bills?status=voided" : "/api/vendor-bills";
      const response = await fetch(path, { credentials: "include" });
      if (!response.ok) throw new Error("Failed to fetch vendor bills.");
      return response.json();
    },
  });


  const { data: billDetail } = useQuery<VendorBillWithItems>({
    queryKey: ["/api/vendor-bills", selectedBillId],
    enabled: !!selectedBillId,
  });
  const billAuditHistory = useQuery<AuditLog[]>({
    queryKey: ["/api/audit-logs", { module: "vendor_bills", transactionId: selectedBillId }],
    queryFn: async () => {
      const response = await fetch(
        `/api/audit-logs?module=vendor_bills&transactionId=${selectedBillId}`,
        { credentials: "include" },
      );
      if (!response.ok) throw new Error("Failed to fetch vendor-bill audit history.");
      return response.json();
    },
    enabled: view === "detail" && !!selectedBillId && canViewBills && canReadAuditHistory,
  });

  const { data: vendorNamesData } = useQuery<string[]>({
    queryKey: ["/api/vendor-bills/vendor-names"],
  });

  const vendorNames = vendorNamesData || [];
  const billingIdentities = useQuery<VendorBillingIdentity[]>({ queryKey: ["/api/vendor-bills/vendor-identities"] });
  const { data: vendorAliasesData } = useQuery<VendorAlias[]>({
    queryKey: ["/api/vendor-aliases"],
  });
  const normalizedVendorName = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
  const selectedVendorKey = normalizedVendorName(vendorName);
  const aliasCanonicalKeys = new Set((vendorAliasesData || [])
    .filter(alias => normalizedVendorName(alias.alias) === selectedVendorKey || normalizedVendorName(alias.canonicalName) === selectedVendorKey)
    .map(alias => normalizedVendorName(alias.canonicalName)));
  const matchingBillingIdentities = (billingIdentities.data || []).filter(identity =>
    normalizedVendorName(identity.name) === selectedVendorKey || aliasCanonicalKeys.has(normalizedVendorName(identity.name)));
  const vendorDisplayName = (bill: any) => vendorIdentityDisplayName({
    recordedName: bill.vendorName,
    vendorId: bill.vendorId,
    linkedVendorName: bill.linkedVendorName ??
      billingIdentities.data?.find(identity => identity.id === Number(bill.vendorId))?.name,
  });
  const isHireVendorDisplay = ["equipment", "all"].includes(billType);
  const selectedHireVendorLabel = vendorBillingIdentityLabel(vendorName, billingIdentities.data);
  const { data: sites = [] } = useQuery<Site[]>({ queryKey: ["/api/sites"] });

  const addAliasMutation = useMutation({
    mutationFn: (data: { canonicalName: string; alias: string }) =>
      apiRequest("POST", "/api/vendor-aliases", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-aliases"] });
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-bills/vendor-names"] });
      toast({ title: "Vendor alias added" });
      setAliasCanonical("");
      setAliasValue("");
    },
    onError: (err: Error) => {
      toast({ title: "Failed to add alias", description: err.message, variant: "destructive" });
    },
  });

  const deleteAliasMutation = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/vendor-aliases/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-aliases"] });
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-bills/vendor-names"] });
      toast({ title: "Alias removed" });
    },
    onError: (error: any) => {
      if (isForbiddenError(error)) {
        toast({ title: "Permission denied", description: NO_PERMISSION_DESCRIPTION, variant: "destructive" });
      } else {
        toast({ title: "Error", description: error.message, variant: "destructive" });
      }
    },
  });

  const [showVendorDiscovery, setShowVendorDiscovery] = useState(false);
  const [vendorBillStatusFilter, setVendorBillStatusFilter] = useState("all");

  const [vendorSearch, setVendorSearch] = useState("");
  const [vendorFilterSearch, setVendorFilterSearch] = useState("");
  const [vendorEditing, setVendorEditing] = useState(false);
  const [showVendorDropdown, setShowVendorDropdown] = useState(false);
  const [vendorActiveIndex, setVendorActiveIndex] = useState(-1);
  const vendorInputRef = useRef<HTMLInputElement>(null);
  const vendorDropdownRef = useRef<HTMLDivElement>(null);
  const vendorInputDirtyRef = useRef(false);

  const filteredVendorNames = useMemo(() => {
    if (!vendorFilterSearch) return vendorNames;
    return vendorNames.filter(n => n.includes(vendorFilterSearch.toUpperCase()) ||
      (isHireVendorDisplay && vendorBillingIdentityLabel(n, billingIdentities.data).toUpperCase().includes(vendorFilterSearch.toUpperCase())));
  }, [vendorNames, vendorFilterSearch, isHireVendorDisplay, billingIdentities.data]);

  useEffect(() => {
    if (!showVendorDropdown || vendorActiveIndex < 0) return;
    vendorDropdownRef.current
      ?.querySelector<HTMLElement>(`[data-index="${vendorActiveIndex}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [showVendorDropdown, vendorActiveIndex]);

  const selectVendorOption = (name: string) => {
    const selectedVendor = name.trim().toUpperCase();
    if (selectedVendor !== vendorName) {
      setHireGroups([]);
      monthlyHireSeedRef.current = "";
      setMonthlyHireSeedKey("");
    }
    updateActivePullContext(billType, selectedVendor, periodFrom, periodTo);
    setVendorName(selectedVendor);
    setVendorSearch(selectedVendor);
    setVendorFilterSearch(selectedVendor);
    setVendorEditing(false);
    vendorInputDirtyRef.current = false;
    setShowVendorDropdown(false);
    setVendorActiveIndex(-1);
  };

  interface DiscoveredVendor {
    vendorName: string;
    recordCount?: number;
    categories?: string[];
    existingBill?: { id: number; billNo: string; status: string } | null;
    existingBills?: { id: number; billNo: string; status: string }[];
    equipmentCount?: number;
    equipment?: any[];
  }

  const discoveryPeriodReady = !!periodFrom && !!periodTo;
  // New Equipment Hire bills deliberately use the same activity-backed
  // discovery endpoint as every other itemized bill. The legacy
  // hire-specific endpoint is queried only to hydrate the historical
  // calculation editor for bills that already contain hire statements.
  const discoverUrl = discoveryPeriodReady && billType !== "other"
    ? isHistoricalHireEdit
      ? `/api/vendor-bills/equipment-hire-discovery?periodFrom=${encodeURIComponent(periodFrom)}&periodTo=${encodeURIComponent(periodTo)}`
      : `/api/vendor-bills/discover-vendors?billType=${encodeURIComponent(billType)}&periodFrom=${encodeURIComponent(periodFrom)}&periodTo=${encodeURIComponent(periodTo)}`
    : null;

  const { data: discoveredVendors, isFetching: discoveryLoading } = useQuery<DiscoveredVendor[]>({
    queryKey: [isHistoricalHireEdit ? "/api/vendor-bills/equipment-hire-discovery" : "/api/vendor-bills/discover-vendors", billType, periodFrom, periodTo],
    queryFn: () => discoverUrl ? fetch(discoverUrl).then(r => r.json()) : Promise.resolve([]),
    enabled: !!discoverUrl && (showVendorDiscovery || isHistoricalHireEdit),
  });
  const visibleDiscoveredVendors = useMemo(() => {
    const vendors = discoveredVendors ?? [];
    if (vendorBillStatusFilter === "all") return vendors;
    return vendors.filter(vendor => {
      const existingBills = vendor.existingBills ?? (vendor.existingBill ? [vendor.existingBill] : []);
      if (vendorBillStatusFilter === "no_bill") return existingBills.length === 0;
      return existingBills.some(bill => bill.status.toLowerCase() === vendorBillStatusFilter);
    });
  }, [discoveredVendors, vendorBillStatusFilter]);

  const autoItemsUrl = vendorName && periodFrom && periodTo && billType !== "other"
    ? `/api/vendor-bills/auto-items?vendorName=${encodeURIComponent(vendorName)}&billType=${encodeURIComponent(billType)}&periodFrom=${encodeURIComponent(periodFrom)}&periodTo=${encodeURIComponent(periodTo)}${!selectedSiteId || selectedSiteId === "all" ? "" : `&siteId=${encodeURIComponent(selectedSiteId)}`}`
    : null;

  const { data: autoItemsResult, isFetching: autoItemsLoading } = useQuery<{ items: any[]; hlcPartyMissing: boolean }>({
    queryKey: ["/api/vendor-bills/auto-items", vendorName, billType, periodFrom, periodTo, selectedSiteId],
    queryFn: async () => {
      if (!autoItemsUrl) return { items: [], hlcPartyMissing: false };
      const response = await fetch(autoItemsUrl, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load vendor bill activities.");
      return {
        items: await response.json(),
        hlcPartyMissing: response.headers.get("X-HLC-Party-Not-Found") === "true",
      };
    },
    enabled: !!autoItemsUrl,
  });
  const autoItems = autoItemsResult?.items ?? [];
  const mappedAutoItems = useMemo(() => (autoItems || []).map(mapAutoBillItemWithEvidence), [autoItems]);
  const billableAutoItems = useMemo(() => billableTripCandidates(mappedAutoItems), [mappedAutoItems]);
  const unconfirmedTripOffers = useMemo(() => mappedAutoItems.filter(isUnconfirmedTrip), [mappedAutoItems]);
  const siteTripTransportCandidates = useMemo(
    () => mappedAutoItems.filter(isSiteTripTransport),
    [mappedAutoItems],
  );
  const transportRateCardPreview = useQuery<any[]>({
    queryKey: ["/api/vendor-rate-cards", "transport-preview", vendorName],
    queryFn: async () => {
      const response = await fetch(`/api/vendor-rate-cards?vendorName=${encodeURIComponent(vendorName)}`);
      if (!response.ok) throw new Error((await response.text()) || "Could not load transport rate cards");
      return response.json();
    },
    enabled: view === "form" && !!vendorName && siteTripTransportCandidates.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const hireRateCardsQuery = useQuery<EquipmentHireRateCard[]>({
    queryKey: ["/api/vendor-rate-cards", vendorName],
    queryFn: async () => {
      const response = await fetch(`/api/vendor-rate-cards?vendorName=${encodeURIComponent(vendorName)}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load hire rate cards.");
      return response.json();
    },
    enabled: view === "form" && !!vendorName && ["equipment", "all"].includes(billType),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const hireRateCards = hireRateCardsQuery.data ?? [];

  const hireEvidenceFrom = [periodFrom, ...hireGroups.map(group => group.periodFrom)].filter(validHireDate).sort()[0] || periodFrom;
  const hireEvidenceTo = [periodTo, ...hireGroups.map(group => group.periodTo)].filter(validHireDate).sort().at(-1) || periodTo;
  const hireActivitiesUrl = vendorName && hireEvidenceFrom && hireEvidenceTo
    ? `/api/vendor-bills/hire-activities?vendorName=${encodeURIComponent(vendorName)}&periodFrom=${encodeURIComponent(hireEvidenceFrom)}&periodTo=${encodeURIComponent(hireEvidenceTo)}`
    : "";
  const { data: hireActivityRows = [], isFetching: hireActivitiesLoading, isError: hireActivitiesError, refetch: reloadHireActivities } = useQuery<any[]>({
    queryKey: ["/api/vendor-bills/hire-activities", vendorName, hireEvidenceFrom, hireEvidenceTo],
    queryFn: async () => {
      const response = await fetch(hireActivitiesUrl);
      if (!response.ok) throw new Error("Could not load hire evidence. Retry before preparing the bill.");
      return response.json();
    },
    staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: true,
    // Monthly lines are generated in the shared itemized bill flow too.  This
    // feed is evidence only; the server re-reads it before saving.
    enabled: !!hireActivitiesUrl && (isHistoricalHireEdit || billType === "equipment" || billType === "all"),
  });
  const hireEquipment = useMemo(() => {
    if (isHistoricalHireEdit && ["equipment", "all"].includes(billType)) {
      return discoveredVendors?.find(v => v.vendorName === vendorName)?.equipment || [];
    }
    const byId = new Map<number, any>();
    hireActivityRows.filter((row: any) => row.source === "equipment_default").forEach((row: any) => {
      byId.set(Number(row.equipmentId), { id: Number(row.equipmentId), ...(row.equipment || {}) });
    });
    return Array.from(byId.values());
  }, [billType, discoveredVendors, hireActivityRows, vendorName, isHistoricalHireEdit]);
  useEffect(() => {
    if (
      view !== "form" ||
      !pendingHsdReconciliation ||
      pendingHsdReconciliation.billId !== editingBillId
    ) return;
    const targetKey = `${pendingHsdReconciliation.billId}:${pendingHsdReconciliation.monthKey}`;
    if (scrolledHsdReconciliationRef.current === targetKey) return;
    const target = Array.from(document.querySelectorAll<HTMLElement>("[data-hire-diesel-months]"))
      .find(element => element.dataset.hireDieselMonths?.split(/\s+/).includes(pendingHsdReconciliation.monthKey));
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      scrolledHsdReconciliationRef.current = targetKey;
    }
  }, [view, pendingHsdReconciliation, editingBillId, hireGroups, hireEquipment]);
  const currentMonthlySeedKey = `${vendorName}|${periodFrom}|${periodTo}`;
  const monthlyHireExclusions = useMemo(() => {
    if (!vendorName || !validHireDate(periodFrom) || !validHireDate(periodTo) || periodFrom > periodTo ||
      !["equipment", "all"].includes(billType) || monthlyHireSeedKey !== currentMonthlySeedKey) return [];
    return hireEquipment.flatMap((equipment: any) => {
      if (String(equipment.hireBillingBasis || "").toLowerCase() !== "monthly") return [];
      const id = Number(equipment.id);
      if (hireGroups.some(group => Number(group.equipmentId) === id && group.basis === "monthly")) return [];
      let reason: string | null = null;
      if (!validHireDate(equipment.hireStartDate)) reason = "Equipment Master has no valid hire start date.";
      else if (equipment.hireStartDate > periodTo) reason = "The Master hire period starts after this bill period.";
      else if (equipment.hireEndDate && equipment.hireEndDate < periodFrom) {
        reason = "The Master hire period ends before this bill period.";
      } else if (!(Number(equipment.hireRate) > 0)) reason = "Equipment Master has no positive hire rate.";
      else if (String(equipment.hireMonthlyDivisorType || "30").toLowerCase() === "custom" &&
        !(Number(equipment.hireMonthlyDivisor) > 0)) reason = "Equipment Master has a custom monthly divisor that is missing or not positive.";
      else reason = "This bill already contains hire lines, so automatic seeding preserved the existing lines.";
      return [{
        id,
        name: [equipment.equipmentType, equipment.equipmentSpec].filter(Boolean).join(" ") || equipment.name || `Equipment #${id}`,
        reason,
      }];
    });
  }, [billType, currentMonthlySeedKey, hireEquipment, hireGroups, monthlyHireSeedKey, periodFrom, periodTo, vendorName]);
  const normalizedHireActivities = useMemo(
    () => normalizeHireActivities(hireActivityRows.filter((row: any) =>
      row.source === "dpr_log" || row.source === "plant_usage" || row.source === "site_material_trip" || row.source === "bulk_transport_trip"
    ) as HireActivity[]),
    [hireActivityRows],
  );
  const hireBasisChoiceKey = (equipmentId: number, date: string) => `${vendorName}|${equipmentId}|${date}`;
  const recordedBasisForDay = (equipmentId: number, date: string): NonMonthlyHireBasis | null => {
    const bases = new Set(normalizedHireActivities
      .filter(activity => Number(activity.equipmentId) === equipmentId && activity.businessDate === date)
      .map(recordedNonMonthlyHireBasis)
      .filter((basis): basis is NonMonthlyHireBasis => basis != null));
    return bases.size === 1 ? Array.from(bases)[0] : null;
  };
  const hireCardsForEquipment = (equipment: any) =>
    matchEquipmentHireRateCard(hireRateCards, vendorName, hireEquipmentType(equipment)).matches;
  const hireBasisForDay = (equipment: any, date: string): NonMonthlyHireBasis | null => {
    const cards = hireCardsForEquipment(equipment);
    if (cards.length === 1) return String(cards[0].hireBasis).toLowerCase() as NonMonthlyHireBasis;
    return recordedBasisForDay(Number(equipment.id), date) ||
      hireBasisChoices[hireBasisChoiceKey(Number(equipment.id), date)] || null;
  };
  const hireCardForDay = (equipment: any, date: string) => {
    const cards = hireCardsForEquipment(equipment);
    if (cards.length === 1) return cards[0];
    const basis = hireBasisForDay(equipment, date);
    return basis
      ? matchEquipmentHireRateCard(hireRateCards, vendorName, hireEquipmentType(equipment), basis).card
      : undefined;
  };
  const nonMonthlyHireBasisChoices = useMemo(() => hireEquipment.flatMap((equipment: any) => {
    if (equipment.ownership !== "hired" || String(equipment.hireBillingBasis || "").toLowerCase() === "monthly") return [];
    const cards = hireCardsForEquipment(equipment);
    if (cards.length < 2) return [];
    const dates = Array.from(new Set(normalizedHireActivities
      .filter(activity => Number(activity.equipmentId) === Number(equipment.id) &&
        activity.businessDate >= periodFrom && activity.businessDate <= periodTo)
      .map(activity => activity.businessDate)));
    return dates.flatMap(date => {
      if (recordedBasisForDay(Number(equipment.id), date) ||
          hireBasisChoices[hireBasisChoiceKey(Number(equipment.id), date)]) return [];
      const choices = Array.from(new Set(cards.map(card =>
        String(card.hireBasis || "").toLowerCase(),
      ).filter((basis): basis is NonMonthlyHireBasis => NON_MONTHLY_HIRE_BASES.has(basis))));
      return choices.length < 2 ? [] : [{
        id: Number(equipment.id),
        type: hireEquipmentType(equipment),
        name: equipment.name || hireEquipmentType(equipment),
        date,
        key: hireBasisChoiceKey(Number(equipment.id), date),
        choices,
      }];
    });
  }), [hireEquipment, hireRateCards, vendorName, normalizedHireActivities, periodFrom, periodTo, hireBasisChoices]);
  const nonMonthlyHireCardIssues = useMemo(() => {
    if (!vendorName || !["equipment", "all"].includes(billType)) return [];
    return hireEquipment.flatMap((equipment: any) => {
      if (equipment.ownership !== "hired" || String(equipment.hireBillingBasis || "").toLowerCase() === "monthly" ||
          hireGroups.some(group => Number(group.equipmentId) === Number(equipment.id))) return [];
      const type = hireEquipmentType(equipment);
      if (!type) return [];
      const evidence = normalizedHireActivities.filter(activity =>
        Number(activity.equipmentId) === Number(equipment.id) &&
        activity.businessDate >= periodFrom && activity.businessDate <= periodTo &&
        ["dpr_log", "plant_usage", "site_material_trip", "bulk_transport_trip"].includes(activity.source)
      );
      if (!evidence.length) return [];
      const cards = matchEquipmentHireRateCard(hireRateCards, vendorName, type).matches;
      if (!cards.length) return [{ id: Number(equipment.id), message: `No hire rate card for ${vendorName} · ${type}` }];
      if (cards.length === 1) return [];
      const dates = Array.from(new Set(evidence.map(activity => activity.businessDate)));
      return dates.flatMap(date => {
        const basis = recordedBasisForDay(Number(equipment.id), date) ||
          hireBasisChoices[hireBasisChoiceKey(Number(equipment.id), date)];
        if (!basis) return [];
        const match = matchEquipmentHireRateCard(hireRateCards, vendorName, type, basis);
        if (match.card) return [];
        return [{
          id: Number(equipment.id),
          date,
          message: match.ambiguous
            ? `More than one ${basis} hire rate card matches ${type} on ${formatDate(date)}.`
            : `No ${basis} hire rate card for ${vendorName} · ${type}`,
        }];
      });
    });
  }, [billType, hireEquipment, hireRateCards, hireGroups, normalizedHireActivities, periodFrom, periodTo, vendorName, hireBasisChoices]);
  const hasHirePricingIssueForItem = (item: LineItem) => {
    if (item.category !== "equipment" || !item.equipmentId) return false;
    const equipment = hireEquipmentFor(Number(item.equipmentId));
    if (!equipment || equipment.ownership !== "hired" ||
        String(equipment.hireBillingBasis || "").toLowerCase() === "monthly") return false;
    const cards = hireCardsForEquipment(equipment);
    if (cards.length === 1) return false;
    if (!cards.length) return true;
    const basis = hireBasisForDay(equipment, item.date);
    if (!basis) return true;
    const match = matchEquipmentHireRateCard(hireRateCards, vendorName, hireEquipmentType(equipment), basis);
    return !match.card;
  };
  const selectedHireEquipmentId = hireGroups[0]?.equipmentId;
  const equipmentPerformanceQueries = useQueries({
    queries: hireGroups.map(group => {
      const url = `/api/reports/equipment-performance?dateFrom=${encodeURIComponent(group.periodFrom)}&dateTo=${encodeURIComponent(group.periodTo)}&equipmentId=${group.equipmentId}`;
      return {
        queryKey: ["/api/reports/equipment-performance", group.equipmentId, group.periodFrom, group.periodTo],
        queryFn: async (): Promise<EquipmentPerformanceReport> => {
          const response = await fetch(url, { credentials: "include" });
          if (!response.ok) throw new Error((await response.text()) || "Could not load daily equipment activity");
          return response.json();
        },
        enabled: validHireDate(group.periodFrom) && validHireDate(group.periodTo) && group.periodFrom <= group.periodTo,
      };
    }),
  });
  const performanceForGroup = (group: HireGroup) =>
    equipmentPerformanceQueries[hireGroups.findIndex(candidate => candidate.id === group.id)];
  const equipmentPerformanceRevision = equipmentPerformanceQueries
    .map(query => query.dataUpdatedAt)
    .join("|");
  const reimbursementDecisionKey = (equipmentId: number) =>
    `${vendorName}|${periodFrom}|${periodTo}|${equipmentId}`;
  const vendorHsdReimbursementRows = useMemo(() => {
    if (!vendorName || !validHireDate(periodFrom) || !validHireDate(periodTo) ||
        periodFrom > periodTo || !["equipment", "all"].includes(billType)) return [];
    const purchases = hireActivityRows.filter((row: any) => row.source === "diesel_rate" &&
      (!row.businessDate || row.businessDate <= periodTo)).map((row: any) => ({
        id: Number(row.sourceId), date: row.date || row.businessDate,
        rate: Number(row.rate), qtyPurchased: Number(row.qtyPurchased), purchasedAt: row.purchasedAt,
      }));
    return hireEquipment.flatMap((equipment: any) => {
      const matchingGroups = hireGroups.filter(candidate => Number(candidate.equipmentId) === Number(equipment.id));
      const groups = String(equipment.hireBillingBasis || "").toLowerCase() === "monthly"
        ? matchingGroups.slice(0, 1) : matchingGroups.filter(candidate => candidate.includeInBill !== false);
      const group = groups[0];
      if (equipment.ownership === "hired" && String(equipment.hireBillingBasis || "").toLowerCase() !== "monthly" && !group) return [];
      const terms = group?.savedTerms;
      const dieselScope = String(terms?.dieselResponsibility || equipment.hireDieselResponsibility || "").toLowerCase();
      if (dieselScope !== "vendor_hlc_norm") return [];
      const activities = applyHireRateCardExpectedDiesel(
        normalizedHireActivities.filter(activity =>
          Number(activity.equipmentId) === Number(equipment.id) &&
          (!group || groups.some(selected => activity.businessDate >= selected.periodFrom && activity.businessDate <= selected.periodTo &&
            hireActivityMatchesPulledSite(activity, selected.siteName)))
        ),
        terms || {},
      );
      const from = groups.length ? groups.map(selected => selected.periodFrom).sort()[0] : periodFrom;
      const to = groups.length ? groups.map(selected => selected.periodTo).sort().at(-1)! : periodTo;
      return {
        equipment,
        key: reimbursementDecisionKey(Number(equipment.id)),
        suggestion: calculateVendorHlcReimbursement(activities, purchases, from, to),
        decision: vendorHsdDecisions[reimbursementDecisionKey(Number(equipment.id))],
      };
    });
  }, [billType, hireActivityRows, hireEquipment, hireGroups, normalizedHireActivities, periodFrom, periodTo, vendorHsdDecisions, vendorName]);
  const vendorHsdReimbursementItems = useMemo(() => vendorHsdReimbursementRows.flatMap(({ equipment, key, suggestion, decision }) => {
    if (editingBillId === null && hireGroups.some(group =>
      Number(group.equipmentId) === Number(equipment.id) && group.basis !== "monthly"
    )) return [];
    if (!decision || decision.decision === "ignore") return [];
    const resolved = resolveVendorHlcReimbursementDecision(suggestion, decision);
    if (resolved.error || resolved.amount <= 0 || suggestion.expectedDiesel <= 0) return [];
    const rate = resolved.amount / suggestion.expectedDiesel;
    const vehicle = equipment.registrationNumber || equipment.name || `Equipment #${equipment.id}`;
    const reason = decision.decision === "edit" ? ` · OWNER ADJUSTMENT: ${decision.remarks?.trim()}` : "";
    return [{
      date: periodFrom,
      category: "equipment",
      description: `HSD REIMBURSED AT NORM · ${vehicle} · ${periodFrom}–${periodTo}${reason}`,
      qty: suggestion.expectedDiesel,
      unit: "L",
      rate,
      amount: resolved.amount,
      source: `auto:hire_hsd_reimbursement:${equipment.id}`,
      sourceType: "hire_hsd_reimbursement",
      sourceId: equipment.id,
      equipmentId: Number(equipment.id),
      leadDistance: null,
      siteName: null,
      vendorName,
      reimbursementReason: decision.decision === "edit" ? decision.remarks : undefined,
    } satisfies LineItem];
  }), [editingBillId, hireGroups, periodFrom, periodTo, vendorHsdReimbursementRows, vendorName]);
  // Monthly availability retains the established automatic Equipment Master
  // path. Daily/hourly/trip hire is added only by an explicit activity pull.
  useEffect(() => {
    if (isHistoricalHireEdit || editingBillId !== null || !vendorName || !validHireDate(periodFrom) || !validHireDate(periodTo) || periodFrom > periodTo || !["equipment", "all"].includes(billType) || hireActivitiesLoading || hireRateCardsQuery.isFetching) return;
    const monthly = hireEquipment.filter((equipment: any) =>
      String(equipment.hireBillingBasis || "").toLowerCase() === "monthly" &&
      validHireDate(equipment.hireStartDate) && equipment.hireStartDate <= periodTo &&
      (!equipment.hireEndDate || equipment.hireEndDate >= periodFrom) &&
      Number(equipment.hireRate) > 0 &&
      (String(equipment.hireMonthlyDivisorType || "30").toLowerCase() !== "custom" || Number(equipment.hireMonthlyDivisor) > 0),
    );
    const seedKey = `${vendorName}|${periodFrom}|${periodTo}`;
    if (monthlyHireSeedRef.current === seedKey) return;
    const previousVendor = monthlyHireSeedRef.current.split("|")[0];
    monthlyHireSeedRef.current = seedKey;
    setMonthlyHireSeedKey(seedKey);
    if (hireGroups.length && (!previousVendor || previousVendor === vendorName)) return;
    const monthlyGroups = monthly.flatMap((equipment: any) =>
      monthlyHireSegments(
        Date.parse(`${periodFrom}T00:00:00.000Z`),
        Date.parse(`${periodTo}T00:00:00.000Z`),
      ).map(segment => {
        const segmentFrom = new Date(segment.from).toISOString().slice(0, 10);
        const segmentTo = new Date(segment.to).toISOString().slice(0, 10);
        return {
          id: `monthly-auto-${equipment.id}-${segmentFrom}-${segmentTo}`, equipmentId: Number(equipment.id),
          periodFrom: segmentFrom, periodTo: segmentTo, basis: "monthly" as const, rate: Number(equipment.hireRate),
          includeInBill: true, dailyDecisions: [], tripDecisions: [], exceptionDecisions: [], breakdownGraceDays: 0,
        };
      }),
    );
    setHireGroups(monthlyGroups);
  }, [billType, editingBillId, hireActivitiesLoading, hireEquipment, hireGroups.length, hireRateCardsQuery.isFetching, isHistoricalHireEdit, periodFrom, periodTo, vendorName]);

  // A category switch must not leave invisible generated availability lines in
  // an ordinary material/transport/labour bill.
  useEffect(() => {
    if (billType === "equipment" || billType === "all") return;
    monthlyHireSeedRef.current = "";
    setMonthlyHireSeedKey("");
    // The monthly adjustment bucket is gone; revisiting Equipment/All must
    // not suppress a contractor-diesel suggestion with a stale seed key.
    contractorAdvanceSeedRef.current = "";
    setHireGroups([]);
    setLineItems(items => items.filter(item => !["hire_group", "hire_statement"].includes(item.source)));
  }, [billType]);

  const contractorAdvanceSuggestion = useMemo(() => {
    if (!vendorName || !periodFrom || !periodTo || !["equipment", "all"].includes(billType)) return null;
    const advances = normalizedHireActivities.filter((row: any) =>
      String(row.dieselSource || "").toLowerCase() === "contractor" && Number(row.actualDiesel || 0) > 0,
    );
    if (!advances.length) return null;
    const litres = advances.reduce((total, row: any) => total + Number(row.actualDiesel || 0), 0);
    const purchases = hireActivityRows.filter((row: any) => row.source === "diesel_rate" && Number(row.rate) > 0 && Number(row.qtyPurchased) > 0);
    const quantity = purchases.reduce((total: number, row: any) => total + Number(row.qtyPurchased), 0);
    const rate = quantity > 0 ? purchases.reduce((total: number, row: any) => total + Number(row.rate) * Number(row.qtyPurchased), 0) / quantity : undefined;
    const dates = Array.from(new Set(advances.map((row: any) => row.businessDate))).sort();
    return { litres, rate, amount: rate == null ? undefined : Math.round(litres * rate * 100) / 100,
      reason: `DIESEL ADVANCE · ${dates.join(", ")} · ${litres.toFixed(2)} L` };
  }, [billType, hireActivityRows, normalizedHireActivities, periodFrom, periodTo, vendorName]);

  useEffect(() => {
    if (!contractorAdvanceSuggestion || isHistoricalHireEdit) return;
    const key = `${vendorName}|${periodFrom}|${periodTo}|${contractorAdvanceSuggestion.reason}`;
    if (contractorAdvanceSeedRef.current === key) return;
    // Wait for the monthly availability groups to seed, then put the recovery
    // in the existing per-hire snapshot adjustment bucket. A non-monthly
    // ordinary bill retains the established bill-level adjustment seam.
    const hasPendingMonthly = hireEquipment.some((equipment: any) => String(equipment.hireBillingBasis || "").toLowerCase() === "monthly");
    if (hasPendingMonthly && hireGroups.length === 0) return;
    contractorAdvanceSeedRef.current = key;
    const reason = contractorAdvanceSuggestion.rate == null
      ? `${contractorAdvanceSuggestion.reason} · MANUAL PRICE REQUIRED`
      : `${contractorAdvanceSuggestion.reason} · SUGGESTED @ ₹${contractorAdvanceSuggestion.rate.toFixed(2)}/L`;
    if (hireGroups.length) {
      setHireGroups(groups => groups.map((group, index) => index === 0 ? {
        ...group, adjustments: { ...(group.adjustments || {}), otherDebit: contractorAdvanceSuggestion.amount, otherDebitReason: reason },
      } : group));
    } else {
      setAdjustmentLabel(reason);
      setAdjustmentAmount(contractorAdvanceSuggestion.amount == null ? 0 : -contractorAdvanceSuggestion.amount);
      generatedBillAdjustmentRef.current = key;
    }
  }, [contractorAdvanceSuggestion, hireEquipment, hireGroups.length, isHistoricalHireEdit, periodFrom, periodTo, vendorName]);

  useEffect(() => {
    if (!generatedBillAdjustmentRef.current) return;
    const context = `${vendorName}|${periodFrom}|${periodTo}|`;
    if (!generatedBillAdjustmentRef.current.startsWith(context) || !["equipment", "all"].includes(billType)) {
      generatedBillAdjustmentRef.current = "";
      setAdjustmentLabel("");
      setAdjustmentAmount(0);
    }
  }, [billType, periodFrom, periodTo, vendorName]);

  const createMutation = useMutation({
    mutationFn: (data: any) => apiRequest("POST", "/api/vendor-bills", data),
    onSuccess: () => {
      setBillSaveError("");
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-bills"] });
      toast({ title: "Vendor bill created successfully" });
      resetForm();
      setView("list");
    },
    onError: (err: Error) => {
      const message = vendorBillErrorMessage(err);
      setBillSaveError(message);
      toast({ title: "Failed to create bill", description: message, variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: any }) => apiRequest("PUT", `/api/vendor-bills/${id}`, data),
    onSuccess: (_data, variables) => {
      setBillSaveError("");
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-bills"] });
      toast({ title: "Vendor bill updated successfully" });
      resetForm();
      setEditingBillId(null);
      if (payablesReturnTo) {
        setSelectedBillId(variables.id);
        setView("detail");
      } else {
        setView("list");
      }
    },
    onError: (err: Error) => {
      const message = vendorBillErrorMessage(err);
      setBillSaveError(message);
      toast({ title: "Failed to update bill", description: message, variant: "destructive" });
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status, amountPaid, settlementType, settlementReason, reason }: {
      id: number; status: string; amountPaid?: number;
      settlementType?: "rounded_off" | "carried_forward"; settlementReason?: string;
      reason?: string;
    }) =>
      apiRequest("PATCH", `/api/vendor-bills/${id}/status`, {
        status,
        ...(amountPaid === undefined ? {} : { amountPaid }),
        ...(settlementType ? { settlementType, settlementReason } : {}),
        ...(reason === undefined ? {} : { reason }),
      }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-bills"] });
      if (selectedBillId) {
        queryClient.invalidateQueries({ queryKey: ["/api/vendor-bills", selectedBillId] });
      }
      setHireVerificationHsdNotice(current =>
        current?.billId === variables.id ? null : current,
      );
      setPendingPaidStatus(null);
      setPaidStatusAmount("");
      setPaidSettlementType("carried_forward");
      setPaidSettlementReason("");
      if (variables.status === "draft" && reopenBillAction?.billId === variables.id) {
        setReopenBillAction(null);
        setReopenBillReason("");
      }
      toast({ title: "Bill status updated" });
    },
    onError: (err: Error, variables) => {
      const months = vendorBillHsdRecoveryMonths(err);
      if (months.length) setHireVerificationHsdNotice({ billId: variables.id, months });
      toast({ ...vendorBillStatusError(err, companyShortName), variant: "destructive" });
    },
  });

  const billDateMutation = useMutation({
    mutationFn: ({ id, billDate, reason }: { id: number; billDate: string; reason: string }) =>
      apiRequest("PATCH", `/api/vendor-bills/${id}/bill-date`, {
        billDate,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-bills"] });
      queryClient.invalidateQueries({ queryKey: ["/api/audit-logs", { module: "vendor_bills", transactionId: variables.id }] });
      toast({ title: "Bill accounting date updated" });
      setShowBillDateDialog(false);
      setBillDateReason("");
    },
    onError: (err: Error) => {
      toast({ title: "Failed to change bill date", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) =>
      apiRequest("DELETE", `/api/vendor-bills/${id}`, { reason }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-bills"] });
      toast({ title: "Bill deleted" });
      setSelectedBillId(null);
      setShowDeleteConfirm(false);
      setPendingDeleteAction(null);
      setDeleteReason("");
      setView("list");
    },
    onError: (err: Error) => {
      toast({ title: "Failed to delete bill", description: err.message, variant: "destructive" });
    },
  });

  const resetForm = () => {
    cancelActivePull();
    setBillSaveError("");
    formGenerationRef.current++;
    activeEditingBillIdRef.current = null;
    activePullContextRef.current = "";
    setBillDate(format(new Date(), "yyyy-MM-dd"));
    setBillNo("");
    setBillType(FRESH_BILL_TYPE);
    setSelectedSiteId("");
    setSiteAnswerAtEdit(null);
    setVendorName("");
    setPeriodFrom("");
    setPeriodTo("");
    setNotes("");
    setLineItems(canCreate ? [defaultManualItem] : []);
    setHireGroups([]);
    monthlyHireSeedRef.current = "";
    setMonthlyHireSeedKey("");
    contractorAdvanceSeedRef.current = "";
    generatedBillAdjustmentRef.current = "";
    suppressedAutoItemsRef.current.clear();
    autoItemsContextRef.current = "";
    setAdjustmentLabel("");
    setAdjustmentAmount(0);
    setAdditionalAdjustments([]);
    setGstRateEquipment(0);
    setGstRateMaterial(0);
    setGstRateTransport(0);
    setGstRateLabour(0);
    setTdsRate(0);
    setEditingBillId(null);
    setEditingBillOriginalNo("");
    setHistoricalHireBillId(null);
    setVendorSearch("");
    setVendorFilterSearch("");
    setVendorEditing(false);
    setVendorActiveIndex(-1);
    vendorInputDirtyRef.current = false;
    setShowVendorDropdown(false);
    setShowVendorDiscovery(false);
    setShowSetRatesDialog(false);
    setShowBulkRateConfirmation(false);
  };

  const handleSelectDiscoveredVendor = (vendor: DiscoveredVendor) => {
    if (vendor.vendorName !== vendorName) {
      setHireGroups([]);
      monthlyHireSeedRef.current = "";
      setMonthlyHireSeedKey("");
    }
    updateActivePullContext(billType, vendor.vendorName, periodFrom, periodTo);
    setVendorName(vendor.vendorName);
    setVendorSearch(vendor.vendorName);
    setVendorFilterSearch(vendor.vendorName);
    setVendorEditing(false);
    vendorInputDirtyRef.current = false;
    setShowVendorDiscovery(false);
  };

  const handleEditExistingBill = (billId: number) => {
    const bill = bills?.find(b => b.id === billId);
    if (bill) {
      loadBillForEdit(bill);
      setShowVendorDiscovery(false);
    } else {
      setSelectedBillId(billId);
      setView("detail");
      setShowVendorDiscovery(false);
    }
  };

  const loadBillForEdit = (bill: VendorBillWithItems) => {
    if (hasFrozenTripDailyHire(bill as any)) {
      toast({ title: "Historical bill preserved", description: FROZEN_TRIP_DAILY_MESSAGE });
      setSelectedBillId(bill.id);
      setView("detail");
      return;
    }
    cancelActivePull();
    formGenerationRef.current++;
    activeEditingBillIdRef.current = bill.id;
    updateActivePullContext(bill.billType.toLowerCase(), bill.vendorName, bill.periodFrom || "", bill.periodTo || "");
    setBillDate(bill.billDate);
    setBillNo(bill.billNo);
    setBillType(bill.billType.toLowerCase());
    const siteAnswer = bill.siteId == null
      ? (bill.siteScopeConfirmed === true ? "all" : "")
      : String(bill.siteId);
    setSelectedSiteId(siteAnswer);
    setSiteAnswerAtEdit(siteAnswer);
    setVendorName(bill.vendorName);
    setVendorSearch(bill.vendorName);
    setVendorFilterSearch(bill.vendorName);
    setVendorEditing(false);
    vendorInputDirtyRef.current = false;
    setPeriodFrom(bill.periodFrom || "");
    setPeriodTo(bill.periodTo || "");
    setNotes(bill.notes || "");
    setLineItems(
      bill.items.filter(item =>
        !item.hireStatementId &&
        !["hire_statement", "hire_group"].includes((item.source || "").toLowerCase()) &&
        !String(item.source || "").startsWith("auto:hire_operator_bata:")
      ).map(item => {
        const source = item.source || "manual";
        return {
          date: item.date || "",
          category: item.category || "other",
          description: item.description,
          equipmentLogEvidence: item.equipmentLogEvidence as EquipmentLogEvidence | null | undefined,
          qty: item.qty || 0,
          unit: item.unit || "HRS",
          rate: item.rate || 0,
          amount: item.amount || 0,
          source,
          sourceType: (item as any).sourceType ?? (isHireHsdReimbursementLine({ source }) ? "hire_hsd_reimbursement" : null),
          sourceId: (item as any).sourceId ?? null,
          equipmentId: item.equipmentId || null,
          hireGroupId: (item as any).hireGroupId ?? dailyHsdSourceParts({ source, date: item.date })?.groupId,
          leadDistance: item.leadDistance ?? null,
          transportPricing: item.transportPricing ?? null,
          arrangementPricing: item.arrangementPricing ?? null,
          siteName: inferSiteNameFromDescription(item.description, item.siteName) || null,
          suppliedTo: item.suppliedTo ?? null,
          transporter: item.transporter ?? null,
          vendorName: (item as any).vendorName ?? null,
        };
      })
    );
    const persisted = ((bill as any).hireStatements || []).map((s: any, index: number): HireGroup => {
      const snap = s.calculationSnapshot || {};
      const statementItem = ((bill as any).items || []).find((item: any) => Number(item.hireStatementId) === Number(s.id));
      return { id: `loaded-${s.id || index}`, hireStatementId: s.id ? Number(s.id) : undefined, hasFrozenTaxBase: snap.financials?.taxBase != null && Number.isFinite(Number(snap.financials.taxBase)), equipmentId: Number(s.equipmentId), periodFrom: s.periodFrom || bill.periodFrom || "", periodTo: s.periodTo || bill.periodTo || "",
        basis: (s.billingBasis || snap.terms?.billingBasis || "daily") as HireGroup["basis"], rate: Number(s.rate ?? snap.terms?.rate ?? 0),
        savedTerms: snap.terms,
        rateCardId: snap.terms?.rateCardId ? Number(snap.terms.rateCardId) : undefined,
        monthlyDivisorType: snap.terms?.monthlyDivisorType || "30",
        monthlyDivisor: snap.terms?.monthlyDivisor ?? null,
        quantityOverride: snap.quantityOverride, grossAmountOverride: snap.grossAmountOverride, dailyDecisions: snap.dailyDecisions || [],
        tripDecisions: snap.tripDecisions || [], exceptionDecisions: snap.exceptionDecisions || [],
        dieselNormOverride: snap.dieselNormOverride, dieselNormBasisOverride: snap.dieselNormBasisOverride,
        dieselRecoveryDecision: snap.dieselRecoveryDecision ?? snap.diesel?.recoveryDecision,
        dieselRecoveryFinalAmount: snap.dieselRecoveryFinalAmount ?? snap.diesel?.finalRecoveryAmount,
         dieselRecoveryRemarks: snap.dieselRecoveryRemarks ?? snap.diesel?.remarks,
         dieselRecoveryDecidedBy: snap.diesel?.recoveryAudit?.decidedBy,
         dieselRecoveryDecidedAt: snap.diesel?.recoveryAudit?.decidedAt,
         breakdownHoursPerDay: snap.breakdownHoursPerDay ?? undefined,
          breakdownGraceDays: snap.breakdownGraceDays ?? snap.terms?.breakdownGraceDays ?? 0,
          projectSite: snap.projectSite ?? undefined,
          siteName: statementItem?.siteName ?? null,
         adjustments: snap.adjustments ?? undefined };
    });
    setHireGroups(persisted);
    // VB10 integrated statements remain in the shared Equipment/All form on
    // edit. Legacy statements alone use the historical straight-form editor.
    const isVb10 = ((bill as any).hireStatements || []).some((statement: any) =>
      statement.calculationSnapshot?.billingIntegration === "vb10_automatic");
    // Legacy behavior was: setHistoricalHireBillId(persisted.length > 0 ? bill.id : null);
    // VB10 markers deliberately keep their shared editor instead.
    setHistoricalHireBillId(persisted.length > 0 && !isVb10 ? bill.id : null);
    const savedAdjustmentLabel = (bill as any).adjustmentLabel || "";
    const savedAdjustmentAmount = (bill as any).adjustmentAmount || 0;
    // Itemized-only contractor diesel recovery has no hire-group snapshot.
    // Its exact generated evidence suffix is the durable marker; do not
    // classify a reviewer-written "diesel advance" label as generated.
    const isGeneratedContractorAdvance = savedAdjustmentLabel.includes("DIESEL ADVANCE · ") &&
      (savedAdjustmentLabel.includes(" · SUGGESTED @ ₹") || savedAdjustmentLabel.endsWith(" · MANUAL PRICE REQUIRED"));
    const savedContext = `${bill.billType.toLowerCase()}|${bill.vendorName}|${bill.periodFrom || ""}|${bill.periodTo || ""}`;
    const savedGeneratedReason = savedAdjustmentLabel
      .replace(/ · SUGGESTED @ ₹[^·]+\/L$/, "")
      .replace(/ · MANUAL PRICE REQUIRED$/, "");
    contractorAdvanceSeedRef.current = isGeneratedContractorAdvance ? `${bill.vendorName}|${bill.periodFrom || ""}|${bill.periodTo || ""}|${savedGeneratedReason}` : "";
    generatedBillAdjustmentRef.current = isGeneratedContractorAdvance ? `${bill.vendorName}|${bill.periodFrom || ""}|${bill.periodTo || ""}|${savedAdjustmentLabel}` : "";
    // A persisted edit must not be reseeded merely because its activity query
    // finishes after this form is populated.
    autoItemsContextRef.current = savedContext;
    setAdjustmentLabel(savedAdjustmentLabel);
    setAdjustmentAmount(savedAdjustmentAmount);
    setAdditionalAdjustments(normalizeAdditionalAdjustments(
      (bill as any).additionalAdjustments ?? (bill as any).additional_adjustments,
    ));
    setGstRateEquipment((bill as any).gstRateEquipment || 0);
    setGstRateMaterial((bill as any).gstRateMaterial || 0);
    setGstRateTransport((bill as any).gstRateTransport || 0);
    setGstRateLabour((bill as any).gstRateLabour || 0);
    setTdsRate((bill as any).tdsRate || 0);
    setEditingBillId(bill.id);
    setEditingBillStatus(bill.status);
    setEditingBillOriginalNo(bill.billNo);
    setView("form");
  };

  const handleAutoPopulate = async (items = availableOtherItems) => {
    // Guard the action itself as well as discovery/group/preflight projections.
    // Saved lineItems are deliberately not filtered by this discovery rule.
    const billableItems = billableTripCandidates(items);
    if (
      billableItems.length === 0 ||
      pullInFlightRef.current ||
      (availableOtherItems.length > 0 && (!duplicatePreflight.isSuccess || duplicatePreflight.isFetching))
    ) return;

    const pullContext = `${view}|${editingBillId ?? ""}|${billType}|${vendorName}|${periodFrom}|${periodTo}|${selectedSiteId}`;
    const pullGeneration = formGenerationRef.current;
    const pullEditingBillId = editingBillId;
    const pullToken = { context: pullContext, controller: new AbortController() };
    const isCurrentPull = () =>
      formGenerationRef.current === pullGeneration &&
      activeEditingBillIdRef.current === pullEditingBillId &&
      activePullContextRef.current === pullContext &&
      pullTokenRef.current === pullToken;

    pullTokenRef.current = pullToken;
    pullInFlightRef.current = true;
    setPullInFlight(true);

    try {
      let mapped: LineItem[] = billableItems.map(item => ({ ...item }));
      const hireCardForItem = (item: LineItem) => {
        if (item.category !== "equipment" || !item.equipmentId) return null;
        const equipment = hireEquipmentFor(Number(item.equipmentId));
        if (!equipment || equipment.ownership !== "hired" ||
          String(equipment.hireBillingBasis || "").toLowerCase() === "monthly") return null;
        const card = hireCardForDay(equipment, item.date);
        return card && NON_MONTHLY_HIRE_BASES.has(String(card.hireBasis).toLowerCase()) ? card : null;
      };
      const pulledHireItems = new Map(
        mapped.flatMap(item => {
          const card = hireCardForItem(item);
          return card ? [[autoBillItemIdentity(item), card] as const] : [];
        }),
      );
      const markTransportRatesUnavailable = () => {
        mapped = mapped.map(item => {
          if (!isSiteTripTransport(item)) return item;
          const group = groupRateItems([item])[0];
          return {
            ...item,
            rate: 0,
            amount: 0,
            transportPricingNote: `Could not check the transport rate card for ${vendorName} – ${group?.groupName || "material"}.`,
          };
        });
      };

      try {
        const rcRes = await fetch(`/api/vendor-rate-cards?vendorName=${encodeURIComponent(vendorName)}`, {
          signal: pullToken.controller.signal,
        });
        if (!isCurrentPull()) return;
        if (rcRes.ok) {
          const rateCards: any[] = await rcRes.json();
          if (!isCurrentPull()) return;
          let appliedCount = 0;
          let convertedCount = 0;
          let ambiguousConversionCount = 0;
          let manualConversionCount = 0;
          for (let i = 0; i < mapped.length; i++) {
            const item = mapped[i];
            if (pulledHireItems.has(autoBillItemIdentity(item))) continue;
            if (item.arrangementPricing) continue;
            const priced = applyTransportCard(item, rateCards, vendorName);
            if (isSiteTripTransport(item)) {
              mapped[i] = priced;
              if (priced.transportPricing) appliedCount++;
              // Retain the helper's unpriced rate/note when no unique exact
              // card exists. Never try material conversion for this source.
              continue;
            }
            if (priced !== item) {
              mapped[i] = priced;
              appliedCount++;
              continue;
            }
            if (item.rate === 0) {
              const group = groupRateItems([item])[0];
              const conversion = group
                ? selectAutoMaterialRateConversion(item, group, rateCards, vendorName)
                : { status: "not_applicable" as const };
              if (conversion.status === "converted") {
                mapped[i] = {
                  ...item,
                  unit: conversion.targetUnit,
                  qty: conversion.quantity,
                  rate: conversion.rate,
                };
                mapped[i].amount = calcAmount(mapped[i]);
                appliedCount++;
                convertedCount++;
              } else if (conversion.status === "same_unit") {
                mapped[i] = { ...item, rate: conversion.rate };
                mapped[i].amount = calcAmount(mapped[i]);
                appliedCount++;
              } else if (conversion.status === "ambiguous") {
                ambiguousConversionCount++;
              } else if (conversion.status === "manual_conversion_required") {
                manualConversionCount++;
              }
            }
          }
          if (appliedCount > 0) {
            toast({
              title: `Applied ${appliedCount} rates from rate card`,
              description: convertedCount > 0
                ? `${convertedCount} row${convertedCount === 1 ? "" : "s"} converted to the configured billing unit.`
                : undefined,
            });
          }
          if (ambiguousConversionCount > 0) {
            toast({
              title: `Skipped automatic conversion for ${ambiguousConversionCount} row${ambiguousConversionCount === 1 ? "" : "s"}`,
              description: "Multiple matching rate cards are available. Use Set Rates to choose the billing unit.",
            });
          }
          if (manualConversionCount > 0) {
            toast({
              title: `Manual conversion needed for ${manualConversionCount} row${manualConversionCount === 1 ? "" : "s"}`,
              description: "A different-unit rate card exists, but the quantity cannot be derived safely. Logged quantity and unit were retained with rate ₹0; use Set Rates to confirm the billing quantity.",
            });
          }
        } else {
          markTransportRatesUnavailable();
        }
      } catch (_e) {
        // Rate-card lookup has always been advisory; the duplicate check below
        // remains authoritative for whether this pull may proceed.
        markTransportRatesUnavailable();
      }

      // A rate-card response can resolve after the preparer has selected
      // another vendor or period. Never submit stale source evidence.
      if (!isCurrentPull()) return;

      const duplicatePayload = mapped.map(sourceQualifiedDuplicateBillItemPayload);
      const dupRes = await fetch("/api/vendor-bills/check-duplicates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: pullToken.controller.signal,
        body: JSON.stringify({
          vendorName,
          excludeBillId: editingBillId || undefined,
          items: duplicatePayload,
        }),
      });
      if (!isCurrentPull()) return;
      if (!dupRes.ok) {
        throw new Error((await dupRes.text()) || "Could not check duplicate billed items");
      }
      const duplicateBody: unknown = await dupRes.json();
      if (!Array.isArray(duplicateBody) || duplicateBody.some((match: any) =>
        !match || !Number.isInteger(match.index) || match.index < 0 || match.index >= mapped.length ||
        typeof match.billNo !== "string" || typeof match.billStatus !== "string"
      )) {
        throw new Error("Duplicate check returned an invalid response");
      }
      if (!isCurrentPull()) return;

      const dups = uniqueDuplicateBillMatches(duplicateBody as DuplicateBillItemMatch[]);
      const alreadyOnBillIndexes = new Set(dups.map(match => match.index));

      const uniqueMapped = mapped.filter((item, index, all) =>
        !alreadyOnBillIndexes.has(index) &&
        !suppressedAutoItemsRef.current.has(autoBillItemIdentity(item)) &&
        all.findIndex(candidate => autoBillItemIdentity(candidate) === autoBillItemIdentity(item)) === index
      );

      const pulledCount = uniqueMapped.length;
      if (pulledCount > 0) {
        uniqueMapped.sort((a, b) => {
          const catA = categoryOrder[a.category] ?? 3;
          const catB = categoryOrder[b.category] ?? 3;
          if (catA !== catB) return catA - catB;
          return (a.date || "").localeCompare(b.date || "");
        });
        const groupsByVehicleDate = new Map<string, { equipment: any; card: any; date: string; items: LineItem[] }>();
        const hireItemIdentities = new Set<string>();
        for (const item of uniqueMapped) {
          const card = pulledHireItems.get(autoBillItemIdentity(item));
          if (!card || !item.equipmentId || !item.date) continue;
          const equipment = hireEquipmentFor(Number(item.equipmentId));
          if (!equipment) continue;
          const key = `${equipment.id}|${item.date}`;
          const current = groupsByVehicleDate.get(key) || { equipment, card, date: item.date, items: [] };
          current.items.push(item);
          groupsByVehicleDate.set(key, current);
          hireItemIdentities.add(autoBillItemIdentity(item));
        }
        const addedHireGroups: HireGroup[] = Array.from(groupsByVehicleDate.values()).flatMap(({ equipment, card, date, items }) => {
          if (hireGroups.some(group => Number(group.equipmentId) === Number(equipment.id) &&
            group.periodFrom <= date && group.periodTo >= date)) return [];
          const savedTerms = hireRateCardTerms(card);
          savedTerms.breakdownDeductionEnabled = !!equipment.hireBreakdownDeductionEnabled;
          const siteNames = Array.from(new Set(items.map(item => String(item.siteName || "").trim()).filter(Boolean)));
          const projectSite = siteNames.length === 1
            ? siteNames[0].replace(/^SITE:\s*/i, "").trim() || undefined
            : undefined;
          return [{
            id: `hire-pull-${equipment.id}-${date}-${card.id}`,
            equipmentId: Number(equipment.id),
            rateCardId: Number(card.id),
            periodFrom: date,
            periodTo: date,
            basis: String(card.hireBasis).toLowerCase() as HireBillingBasis,
            rate: Number(card.rate),
            savedTerms,
            siteName: siteNames.length ? siteNames.join(" · ") : null,
            projectSite: siteNames.length === 1 && /^SITE:/i.test(siteNames[0]) ? projectSite : undefined,
            dailyDecisions: [],
            tripDecisions: [],
            exceptionDecisions: [],
            breakdownGraceDays: 0,
            includeInBill: true,
          }];
        });
        if (addedHireGroups.length) setHireGroups(previous => [...previous, ...addedHireGroups]);
        const ordinaryMapped = uniqueMapped.filter(item => !hireItemIdentities.has(autoBillItemIdentity(item)));
        if (ordinaryMapped.length) setLineItems(prev => mergeOtherBillItems(
          // The initial manual row is only a blank editor affordance. Any
          // successful activity pull, not only a material pull, replaces it.
          prev.filter(item => !item.initialBlank),
          ordinaryMapped,
        ));
        else setLineItems(prev => prev.filter(item => !item.initialBlank));
      }

      const alreadyOnBillNos = Array.from(new Set(dups.map(match => `#${match.billNo}`)));
      toast({
        title: `${pulledCount} item(s) added from records`,
        description: dups.length
          ? `Skipped ${dups.length} item${dups.length === 1 ? "" : "s"} already on ${alreadyOnBillNos.join(", ")}.`
          : undefined,
      });
    } catch (error: any) {
      // A failed duplicate preflight/fresh check must not fall through to a
      // merge: treating an unknown response as zero duplicates is unsafe.
      if (isCurrentPull()) {
        toast({
          title: "Could not check duplicate billed items",
          description: error?.message || "Retry the pull after the duplicate check succeeds.",
          variant: "destructive",
        });
      }
    } finally {
      if (pullTokenRef.current === pullToken) {
        pullTokenRef.current = null;
        pullInFlightRef.current = false;
        setPullInFlight(false);
      }
    }
  };

  const getDefaultCategory = () => {
    if (billType === "transport" || billType === "equipment" || billType === "material" || billType === "labour") return billType;
    return "other";
  };

  const getDefaultUnit = () => {
    if (billType === "transport") return "TRIP";
    if (billType === "labour") return "HEAD-DAY";
    return "HRS";
  };

  const addLineItem = () => {
    setLineItems(prev => [
      // The seeded row is only an untouched editor affordance. A deliberate
      // Add Item replaces it, while preserving any row the user has edited.
      ...prev.filter(item => !item.initialBlank),
      { date: "", category: getDefaultCategory(), description: "", qty: 0, unit: getDefaultUnit(), rate: 0, amount: 0, source: "manual", equipmentId: null, leadDistance: null, suppliedTo: null, transporter: null },
    ]);
  };

  const patchHireGroup = (id: string, patch: Partial<HireGroup>) => {
    const current = hireGroups.find(g => g.id === id);
    if (!current) return;
    const changesRecovery = ["dieselRecoveryDecision", "dieselRecoveryFinalAmount", "dieselRecoveryRemarks"]
      .some(key => Object.hasOwn(patch, key));
    const next = {
      ...current, ...patch,
      ...(changesRecovery ? { dieselRecoveryDecidedBy: undefined, dieselRecoveryDecidedAt: undefined } : {}),
    };
    if (next.periodFrom && next.periodTo && next.periodFrom <= next.periodTo &&
        hireGroups.some(g => g.id !== id && g.equipmentId === next.equipmentId && next.periodFrom <= g.periodTo && next.periodTo >= g.periodFrom)) {
      toast({ title: "THIS EQUIPMENT HIRE PERIOD OVERLAPS ANOTHER SELECTION", variant: "destructive" });
      return;
    }
    const nextGroups = hireGroups.map(g => g.id === id ? next : g);
    setHireGroups(nextGroups);
    const covered = lineItems.filter(item => rawAutoItemCoveredByHireGroup(item, [next]));
    if (covered.length) {
      setLineItems(prev => prev.filter(item => !rawAutoItemCoveredByHireGroup(item, [next])));
      const equipment = hireEquipmentFor(next.equipmentId);
      toast({ title: `Removed ${covered.length} raw activity row${covered.length === 1 ? "" : "s"} now covered by ${equipment?.name || "equipment"} hire` });
    }
  };
  const renderVendorDieselRecoveryReview = (group: HireGroup, diesel: any, testId: string) => (
    <VendorDieselRecoveryReview
      testId={testId}
      days={diesel?.vendorRecoveryDays || []}
      suggestedAmount={diesel?.suggestedRecoveryAmount}
      rateUnavailable={!!diesel?.rateUnavailable}
      decision={group.dieselRecoveryDecision}
      finalAmount={group.dieselRecoveryFinalAmount}
      remarks={group.dieselRecoveryRemarks}
      decidedBy={group.dieselRecoveryDecidedBy}
      decidedAt={group.dieselRecoveryDecidedAt}
      onDecision={decision => patchHireGroup(group.id, {
        dieselRecoveryDecision: decision,
        dieselRecoveryFinalAmount: decision === "accept"
          ? Number(diesel?.suggestedRecoveryAmount || 0)
          : decision === "ignore" ? 0 : undefined,
      })}
      onFinalAmount={dieselRecoveryFinalAmount => patchHireGroup(group.id, { dieselRecoveryFinalAmount })}
      onRemarks={dieselRecoveryRemarks => patchHireGroup(group.id, { dieselRecoveryRemarks: dieselRecoveryRemarks.toUpperCase() })}
    />
  );

  const removeLineItem = (index: number) => {
    unitEditGeneration.current++;
    setLineItems(prev => {
      const item = prev[index];
      if (item && String(item.source || "").toLowerCase().startsWith("auto")) {
        suppressedAutoItemsRef.current.add(autoBillItemIdentity(item));
      }
      return prev.filter((_, i) => i !== index);
    });
  };

  const removeItemGroup = (items: Array<{ item: LineItem; idx: number }>, label: string) => {
    if (items.some(({ item }) => ["hire_group", "hire_statement"].includes(item.source))) {
      toast({ title: "Remove generated hire items through their hire selection", variant: "destructive" });
      return;
    }
    if (!window.confirm(`Remove all ${items.length} items from ${label}?`)) return;
    // Each functional update sees the prior removal. Descending original indices
    // keep later removals stable and reuse per-row auto-source suppression.
    [...items].sort((a, b) => b.idx - a.idx).forEach(({ idx }) => removeLineItem(idx));
  };

  const calcAmount = calcCandidateAmount;

  const hireEquipmentFor = (id: number) => hireEquipment.find((e: any) => Number(e.id) === id);
  const activityForGroup = (group: HireGroup) => normalizedHireActivities.filter((a: any) =>
    Number(a.equipmentId) === group.equipmentId && a.businessDate >= group.periodFrom && a.businessDate <= group.periodTo &&
    hireActivityMatchesPulledSite(a, group.siteName)
  );
  const maintenanceForGroup = (group: HireGroup) => hireActivityRows.filter((a: any) =>
    a.source === "maintenance" && Number(a.equipmentId) === group.equipmentId && a.businessDate >= group.periodFrom && a.businessDate <= group.periodTo
  );
  const dieselPurchasesForGroup = (group: HireGroup) => hireActivityRows.filter((a: any) =>
    a.source === "diesel_rate" && (!a.businessDate || a.businessDate <= group.periodTo)
  ).map((a: any) => ({
    id: Number(a.sourceId),
    date: a.date || a.businessDate,
    rate: Number(a.rate),
    qtyPurchased: Number(a.qtyPurchased),
    purchasedAt: a.purchasedAt,
  }));
  const hireResult = (group: HireGroup) => {
    const eq = hireEquipmentFor(group.equipmentId) || {};
    const terms = calculationTermsForBill(group, eq);
    const activities = applyHireRateCardExpectedDiesel(activityForGroup(group), group.savedTerms || {});
    const dieselEquipment = {
      ...eq,
      ...terms,
      consumptionNorm: group.savedTerms?.dieselNormUnit === "L/hr" ? group.savedTerms.dieselNorm : eq.consumptionNorm,
      dieselNormBasis: group.savedTerms?.dieselNormBasis || eq.dieselNormBasis,
      kmPerLitre: group.savedTerms?.dieselNormUnit === "km/L" ? group.savedTerms.dieselNorm : eq.kmPerLitre,
      hireDieselResponsibility: terms.dieselResponsibility,
    };
    return calculateHireGroup({
      companyShortName,
      terms: {
        ...terms,
        automaticMonthlyBreakdownDeductions: !isHistoricalHireEdit,
        includeNewOperationalStatusExceptions: !isHistoricalHireEdit,
        breakdownHoursPerDay: group.breakdownHoursPerDay,
        breakdownGraceDays: group.breakdownGraceDays ?? 0,
      },
      periodFrom: group.periodFrom, periodTo: group.periodTo, activities,
      vendorDieselActivities: normalizedHireActivities.filter((activity: any) =>
        Number(activity.equipmentId) === group.equipmentId &&
        activity.businessDate >= group.periodFrom && activity.businessDate <= group.periodTo &&
        (activity.source === "dpr_log" || activity.source === "plant_usage")
      ),
      maintenance: maintenanceForGroup(group).map((m: any) => ({ id: m.sourceId, date: m.businessDate, eventType: m.eventType, description: m.description, downtimeHours: m.downtimeHours })),
      dailyDecisions: group.dailyDecisions, tripDecisions: group.tripDecisions,
      exceptionDecisions: group.exceptionDecisions, quantityOverride: group.quantityOverride, grossAmountOverride: group.grossAmountOverride,
       dieselNormOverride: group.savedTerms?.dieselNorm ?? group.dieselNormOverride,
       dieselNormBasisOverride: group.savedTerms?.dieselNormBasis ?? group.dieselNormBasisOverride,
      dieselPurchases: dieselPurchasesForGroup(group),
      // Keep preview and save on the same Plant Stock tank equation. The
      // server independently re-reads these source records before persisting.
       authoritativeDieselPeriod: String(terms.dieselResponsibility || "").toLowerCase() === "hlc"
         ? authoritativeHireDieselPeriod(activities, dieselEquipment, group.periodFrom, group.periodTo)
        : undefined,
        dieselRecovery: allowsHireDieselRecovery(terms.dieselResponsibility) && group.dieselRecoveryDecision
        ? { decision: group.dieselRecoveryDecision, finalAmount: group.dieselRecoveryFinalAmount, remarks: group.dieselRecoveryRemarks }
        : undefined,
    });
  };
  const hireCalculated = useMemo(() => hireGroups.map(group => {
    try {
      const calculated = hireResult(group);
      const adjustments = group.adjustments;
      const calculateFinancials = group.hireStatementId && !group.hasFrozenTaxBase
        ? calculateEquipmentHireFinancialsLegacy
        : calculateEquipmentHireFinancials;
      const financials = calculateFinancials({
        grossHire: calculated.grossAmount,
        breakdownDeduction: calculated.deductionAmount,
        hsdRecovery: calculated.diesel.finalRecoveryAmount,
        otherDebit: Number(adjustments?.otherDebit || 0),
        advanceAdjustment: Number(adjustments?.advanceAdjustment || 0),
        otherCredit: Number(adjustments?.otherCredit || 0),
      });
      return { group, result: { ...calculated, netAmount: financials.taxableAmount } };
    } catch { return { group, result: null }; }
  }), [hireGroups, hireActivityRows, hireEquipment, equipmentPerformanceRevision]);
  const includedHireGroups = useMemo(
    () => hireGroups.filter(group => group.includeInBill !== false),
    [hireGroups],
  );
  const includedHireCalculated = useMemo(
    () => hireCalculated.filter(({ group }) => group.includeInBill !== false),
    [hireCalculated],
  );
  const dailyHireDieselDetails = useMemo(() => {
    if (view !== "form" || editingBillId !== null || !["equipment", "all"].includes(billType)) return [];
    return includedHireCalculated.flatMap(({ group, result }) => {
      if (!result || group.basis === "monthly") return [];
      const equipment = hireEquipmentFor(group.equipmentId) || {};
      const terms = group.savedTerms || {};
      const dieselScope = String(terms.dieselResponsibility || equipment.hireDieselResponsibility || "").toLowerCase();
      const normUnitSource = String(terms.dieselNormUnit || "").toLowerCase();
      const normBasis = String(terms.dieselNormBasis || equipment.dieselNormBasis || "").toLowerCase();
      const meterType = String(equipment.meterType || "").toLowerCase();
      const usesHours = normUnitSource
        ? normUnitSource.includes("/h") || normUnitSource.includes("hour")
        : normBasis.includes("hour") || meterType.includes("hour");
      const normValue = Number(terms.dieselNorm ?? (usesHours ? equipment.consumptionNorm : equipment.kmPerLitre ?? equipment.consumptionNorm));
      const norm = Number.isFinite(normValue) && normValue > 0 ? normValue : null;
      const normUnit = usesHours ? "L/h" : "km/L";
      const unitLabel = usesHours ? "h" : "km";
      const activities = normalizeHireActivities(activityForGroup(group));
      const expectedDieselActivities = applyHireRateCardExpectedDiesel(activities, terms);
      const runRows = activities.filter(activity =>
        (activity.source === "dpr_log" || activity.source === "plant_usage") &&
        activity.businessDate >= group.periodFrom && activity.businessDate <= group.periodTo,
      );
      const dateValues = Array.from(new Set([group.periodFrom, ...runRows.map(activity => activity.businessDate)]))
        .filter(date => date >= group.periodFrom && date <= group.periodTo)
        .sort();
      const reimbursement = calculateVendorHlcReimbursement(
        expectedDieselActivities,
        dieselPurchasesForGroup(group),
        group.periodFrom,
        group.periodTo,
      );
      return dateValues.map(date => {
        const key = dailyDieselAuditKey(Number(equipment.id), date);
        const audit = dailyDieselAudits[key] || {};
        const dayActivities = runRows.filter(activity => activity.businessDate === date);
        const originalUsage = dayActivities.reduce(
          (sum, activity) => sum + Math.max(0, Number(activity.hoursOrKmRun) || 0), 0,
        );
        const currentUsage = audit.editedUsage ?? originalUsage;
        const suggestionDay = reimbursement?.days.find(day => day.date === date);
        const rawLitres = audit.editedUsage !== undefined && norm
          ? usesHours ? currentUsage * norm : currentUsage / norm
          : suggestionDay?.expectedDiesel;
        const dieselLitres = rawLitres == null ? null : roundHireMoney(Number(rawLitres));
        const rate = suggestionDay?.rate == null ? null : Number(suggestionDay.rate);
        const dieselAmount = dieselLitres != null && rate != null
          ? roundHireMoney(dieselLitres * rate)
          : null;
        const trips = activities.filter(activity =>
          activity.businessDate === date && isActiveHireSiteTrip(activity),
        ).reduce((sum, activity) => {
          const trips = activity.numberOfTrips == null ? 1 : Number(activity.numberOfTrips);
          return sum + Math.max(0, Number.isFinite(trips) ? trips : 0);
        }, 0);
        return {
          key, group, result, equipment, terms, dieselScope, norm, normUnit, usesHours, unitLabel,
          date, originalUsage, currentUsage, trips, dieselLitres, rate, dieselAmount,
          audit, suggestionDay,
          hireAmount: date === group.periodFrom ? Number(result.netAmount || 0) : 0,
          dailyDecision: group.dailyDecisions?.find(decision => decision.date === date),
        };
      });
    });
  }, [
    billType, dailyDieselAudits, editingBillId, includedHireCalculated,
    normalizedHireActivities, hireEquipment, periodFrom, periodTo, view,
  ]);
  const vendorHsdDailyItems = useMemo(() => dailyHireDieselDetails.flatMap(row => {
    if (row.dieselScope !== "vendor_hlc_norm" || !row.norm || row.audit.ignored ||
        !(Number(row.dieselLitres) > 0) || row.rate == null || row.dieselAmount == null) return [];
    const description = row.usesHours
      ? `Diesel reimbursement · ${formatHireMeasure(row.currentUsage)} h × ${formatHireMeasure(Number(row.norm || 0))} L/h`
      : `Diesel reimbursement · ${formatHireMeasure(row.currentUsage)} km ÷ ${formatHireMeasure(Number(row.norm || 0))} km/L`;
    const editAudit = row.audit.editedAt
      ? ` · EDITED FROM ${formatHireMeasure(Number(row.audit.originalUsage || 0))} ${row.unitLabel} BY ${row.audit.editedBy || "User"}, ${formatHireAuditAt(row.audit.editedAt)} · REASON: ${row.audit.editReason || ""}`
      : "";
    const restoreAudit = row.audit.restoredAt
      ? ` · RESTORED BY ${row.audit.restoredBy || "User"}, ${formatHireAuditAt(row.audit.restoredAt)}`
      : "";
    return [{
      date: row.date,
      category: "equipment",
      description: `${description}${editAudit}${restoreAudit}`,
      qty: Number(row.dieselLitres),
      unit: "L",
      rate: Number(row.rate),
      amount: Number(row.dieselAmount),
      source: `auto:hire_hsd_reimbursement:${row.group.id}:${row.date}`,
      sourceType: "hire_hsd_reimbursement",
      sourceId: Number(row.equipment.id),
      equipmentId: Number(row.equipment.id),
      leadDistance: null,
      siteName: row.group.siteName || null,
      vendorName,
      reimbursementReason: row.audit.editReason,
      hireGroupId: row.group.id,
    } satisfies LineItem];
  }), [dailyHireDieselDetails, vendorName]);
  const pulledHireEquipmentIds = useMemo(
    () => new Set(includedHireGroups.map(group => Number(group.equipmentId))),
    [includedHireGroups],
  );
  const hireOperatorBataItems = useMemo(() => includedHireCalculated.flatMap(({ group, result }) => {
    const bata = Number(group.savedTerms?.operatorBata);
    if (!group.savedTerms?.rateCardId || !(bata > 0) || !result) return [];
    const activities = activityForGroup(group);
    let workedDates: string[] = [];
    let dayQuantity = 0;
    if (group.basis === "daily") {
      workedDates = Array.from(new Set(activities.filter(activity =>
        (activity.source === "dpr_log" || activity.source === "plant_usage") &&
        activity.status !== "open" &&
        group.dailyDecisions?.find(decision => decision.date === activity.businessDate)?.decision !== "exclude"
      ).map(activity => activity.businessDate)));
      dayQuantity = workedDates.reduce((sum, date) =>
        sum + (group.dailyDecisions?.find(decision => decision.date === date)?.decision === "half_day" ? 0.5 : 1), 0);
    } else if (group.basis === "hourly") {
      workedDates = Array.from(new Set(activities.filter(activity =>
        (activity.source === "dpr_log" || activity.source === "plant_usage") &&
        activity.status !== "open" && Number(activity.hoursOrKmRun) > 0
      ).map(activity => activity.businessDate)));
      dayQuantity = workedDates.length;
    } else {
      workedDates = Array.from(new Set(result.decisions.trip.filter(decision => Number(decision.acceptedTrips) > 0)
        .map(decision => decision.businessDate)));
      dayQuantity = workedDates.length;
    }
    if (dayQuantity <= 0) return [];
    const equipment = hireEquipmentFor(group.equipmentId) || {};
    return [{
      date: group.periodTo,
      category: "equipment",
      description: `OPERATOR / DRIVER BATA · ${formatEquipmentOptionLabel(equipment)} · ${group.periodFrom}–${group.periodTo}`,
      qty: dayQuantity,
      unit: "DAYS",
      rate: bata,
      amount: Math.round(dayQuantity * bata * 100) / 100,
      source: `auto:hire_operator_bata:${group.equipmentId}:${group.periodFrom}:${group.periodTo}`,
      equipmentId: Number(group.equipmentId),
      siteName: group.siteName || null,
      vendorName,
    } satisfies LineItem];
  }), [includedHireCalculated, hireActivityRows, hireEquipment, vendorName]);
  const visibleLineItems = useMemo(() => {
    const dailyItemsByGroup = new Map<string, LineItem[]>();
    for (const item of vendorHsdDailyItems) {
      if (!item.hireGroupId) continue;
      const groupItems = dailyItemsByGroup.get(item.hireGroupId) || [];
      groupItems.push(item);
      dailyItemsByGroup.set(item.hireGroupId, groupItems);
    }
    const linkedGroups = new Set<string>();
    const orderedItems = lineItems.flatMap(item => {
      if (item.source !== "hire_group" || !item.hireGroupId) return [item];
      linkedGroups.add(item.hireGroupId);
      return [item, ...(dailyItemsByGroup.get(item.hireGroupId) || [])];
    });
    const notInserted = vendorHsdDailyItems.filter(item => !item.hireGroupId || !linkedGroups.has(item.hireGroupId));
    return [...orderedItems, ...notInserted, ...vendorHsdReimbursementItems, ...hireOperatorBataItems];
  }, [lineItems, vendorHsdDailyItems, vendorHsdReimbursementItems, hireOperatorBataItems]);
  const billedHireGroupDayRows = useMemo(() => includedHireGroups.flatMap(group => {
    const equipment = hireEquipment.find((row: any) => Number(row.id) === Number(group.equipmentId));
    if (!equipment) return [];
    return normalizedHireActivities
      .filter(activity => activity.source === "dpr_log" &&
        Number(activity.equipmentId) === Number(group.equipmentId) &&
        activity.businessDate >= group.periodFrom && activity.businessDate <= group.periodTo &&
        hireActivityMatchesPulledSite(activity, group.siteName) &&
        (group.basis !== "daily" || group.dailyDecisions?.find(decision => decision.date === activity.businessDate)?.decision !== "exclude"))
      .map(activity => ({
        source: `auto:hire_group:${group.id}:${activity.sourceId}`,
        sourceId: activity.sourceId,
        sourceType: "dpr_hire_group",
        category: "equipment",
        date: activity.businessDate,
        equipmentId: Number(group.equipmentId),
        vehicleNumber: equipment.registrationNumber ?? null,
        vendorName: vendorName || null,
      }));
  }), [includedHireGroups, hireEquipment, normalizedHireActivities, vendorName]);
  const coveredMaterialTripRows = useMemo(
    () => materialTripsCoveredByBilledHire(billableAutoItems, [...visibleLineItems, ...billedHireGroupDayRows]),
    [billableAutoItems, visibleLineItems, billedHireGroupDayRows],
  );
  const coveredMaterialTripIds = useMemo(
    () => new Set(coveredMaterialTripRows.map(({ item }) => autoBillItemIdentity(item))),
    [coveredMaterialTripRows],
  );
  const coveredMaterialTripCounts = useMemo(
    () => new Map(coveredMaterialTripRows.map(({ item, count }) => [autoBillItemIdentity(item), count])),
    [coveredMaterialTripRows],
  );
  const coveredMaterialTripGroups = useMemo(() => {
    const groups = new Map<string, { date: string; vehicleNumber: string; trips: number }>();
    for (const { item, count } of coveredMaterialTripRows) {
      const date = String(item.date || "");
      const vehicleNumber = String(item.vehicleNumber || "Matched vehicle");
      const key = `${vehicleNumber}|${date}`;
      const group = groups.get(key) || { date, vehicleNumber, trips: 0 };
      group.trips += Number(count) || 0;
      groups.set(key, group);
    }
    return Array.from(groups.values()).sort((a, b) =>
      a.date.localeCompare(b.date) || a.vehicleNumber.localeCompare(b.vehicleNumber),
    );
  }, [coveredMaterialTripRows]);
  const availableOtherItems = useMemo(
    () => availableOtherBillItems(billableAutoItems, [...lineItems, ...billedHireGroupDayRows], includedHireGroups)
      .filter(item => !suppressedAutoItemsRef.current.has(autoBillItemIdentity(item)))
      .filter(item => !nonMonthlyHireCardIssues.some(issue => Number(issue.id) === Number(item.equipmentId))),
    [billableAutoItems, billedHireGroupDayRows, lineItems, includedHireGroups, nonMonthlyHireCardIssues],
  );
  const billableLineItems = useMemo(
    () => visibleLineItems.filter(item => !coveredMaterialTripIds.has(autoBillItemIdentity(item))),
    [visibleLineItems, coveredMaterialTripIds],
  );
  const billedLineItemCount = useMemo(
    () => lineItems.filter(item => !!item.billedIn).length,
    [lineItems],
  );
  const duplicatePreflightItems = useMemo(
    () => availableOtherItems.map(sourceQualifiedDuplicateBillItemPayload),
    [availableOtherItems],
  );
  const duplicatePreflight = useQuery<DuplicateBillItemMatch[]>({
    // Include the exact candidate payload and bill identity in the key. A
    // changed vendor/period/edit target must never reuse an old preflight.
    queryKey: [
      "/api/vendor-bills/check-duplicates",
      "preflight",
      view,
      billType,
      selectedSiteId,
      vendorName,
      periodFrom,
      periodTo,
      editingBillId ?? null,
      duplicatePreflightItems,
    ],
    queryFn: async () => {
      const response = await fetch("/api/vendor-bills/check-duplicates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorName,
          excludeBillId: editingBillId || undefined,
          items: duplicatePreflightItems,
        }),
      });
      if (!response.ok) {
        throw new Error((await response.text()) || "Could not check duplicate billed items");
      }
      const body: unknown = await response.json();
      if (!Array.isArray(body) || body.some((match: any) =>
        !match || !Number.isInteger(match.index) || match.index < 0 || match.index >= duplicatePreflightItems.length ||
        typeof match.billNo !== "string" || typeof match.billStatus !== "string"
      )) {
        throw new Error("Duplicate check returned an invalid response");
      }
      return uniqueDuplicateBillMatches(body as DuplicateBillItemMatch[]);
    },
    enabled: view === "form" && billType !== "other" && !!vendorName && !!periodFrom && !!periodTo && availableOtherItems.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const duplicatePreflightBlocked = availableOtherItems.length > 0 &&
    (!duplicatePreflight.isSuccess || duplicatePreflight.isFetching);
  const preflightBilledMatches = useMemo(() => {
    const matches = new Map<string, DuplicateBillItemMatch>();
    if (!duplicatePreflight.isSuccess) return matches;
    for (const match of duplicatePreflight.data || []) {
      const item = availableOtherItems[match.index];
      if (item) matches.set(autoBillItemIdentity(item), match);
    }
    return matches;
  }, [availableOtherItems, duplicatePreflight.data, duplicatePreflight.isSuccess]);
  const availableToPullItems = useMemo(
    () => duplicatePreflight.isSuccess
      ? availableOtherItems.filter(item => !preflightBilledMatches.has(autoBillItemIdentity(item)))
      : [],
    [availableOtherItems, duplicatePreflight.isSuccess, preflightBilledMatches],
  );
  // Deleted source identities remain suppressed for this draft context.
  const candidatePullGroups = useMemo(() => {
    const candidates = availableOtherBillItems(billableAutoItems, [], [])
      .filter(item => !suppressedAutoItemsRef.current.has(autoBillItemIdentity(item)));
    return groupRateItems(candidates).map(group => {
      const pendingFromRecords = availableOtherBillItems(group.items, [...lineItems, ...billedHireGroupDayRows], includedHireGroups);
      const billedMatches = duplicatePreflight.isSuccess
        ? pendingFromRecords.map(item => preflightBilledMatches.get(autoBillItemIdentity(item))).filter((match): match is DuplicateBillItemMatch => !!match)
        : [];
      const pendingItems = duplicatePreflight.isSuccess
        ? pendingFromRecords.filter(item => !preflightBilledMatches.has(autoBillItemIdentity(item)))
        : pendingFromRecords;
      return {
        ...group,
        coveredTrips: coveredMaterialTripGroups.filter(covered => group.items.some(item =>
          coveredMaterialTripIds.has(autoBillItemIdentity(item)) &&
          String(item.vehicleNumber || "Matched vehicle") === covered.vehicleNumber &&
          String(item.date || "") === covered.date,
        )),
        coveredCount: group.items.filter(item => coveredMaterialTripIds.has(autoBillItemIdentity(item))).length,
        pendingItems,
        alreadyBilledCount: duplicatePreflight.isSuccess ? billedMatches.length : null,
        alreadyBilledBillNos: Array.from(new Set(billedMatches.map(match => match.billNo))),
        toPullCount: duplicatePreflight.isSuccess ? pendingItems.length : null,
      };
    }).sort((a, b) => {
      const categoryDifference = (categoryOrder[a.category] ?? 3) - (categoryOrder[b.category] ?? 3);
      return categoryDifference || a.groupName.localeCompare(b.groupName) || a.entryType.localeCompare(b.entryType);
    });
  }, [duplicatePreflight.isSuccess, includedHireGroups, lineItems, billableAutoItems, billedHireGroupDayRows, preflightBilledMatches, coveredMaterialTripGroups, coveredMaterialTripIds]);

  // Keep asynchronous Pull work scoped to the form identity that started it.
  useEffect(() => {
    const context = `${view}|${editingBillId ?? ""}|${billType}|${vendorName}|${periodFrom}|${periodTo}|${selectedSiteId}`;
    if (pullTokenRef.current && pullTokenRef.current.context !== context) {
      cancelActivePull();
    }
    activePullContextRef.current = context;
  }, [billType, editingBillId, periodFrom, periodTo, selectedSiteId, vendorName, view]);

  useEffect(() => {
    if (!vendorName || !periodFrom || !periodTo) return;
    const context = `${billType}|${vendorName}|${periodFrom}|${periodTo}`;
    const priorContext = autoItemsContextRef.current;
    const [priorType, priorVendor, priorFrom, priorTo] = priorContext.split("|");
    const keepsSharedEvidence = !!priorContext &&
      priorVendor === vendorName && priorFrom === periodFrom && priorTo === periodTo &&
      ["equipment", "all"].includes(priorType) && ["equipment", "all"].includes(billType);
    // Equipment and All present the same itemized evidence. A mode switch
    // therefore preserves saved ordinary rows; vendor/period changes remain
    // a genuine context change.
    const contextChanged = !!priorContext && priorContext !== context && !keepsSharedEvidence;
    autoItemsContextRef.current = context;
    if (contextChanged) {
      suppressedAutoItemsRef.current.clear();
    }
    setLineItems(previous => {
      // Auto source rows belong to their discovery context, including the
      // ordinary hourly/daily/trip rows which are not hire statements. VB-11
      // deliberately does not seed ordinary activity: it remains selectable in
      // the grouped Pull UI below.
      return contextChanged
        ? previous.filter(item => !isAutoLineSource(String(item.source || "").toLowerCase()))
        : previous;
    });
  }, [billType, periodFrom, periodTo, vendorName]);

  useEffect(() => {
    const generated = includedHireCalculated.filter(x => x.result).map(({ group, result }) => {
      const eq = hireEquipmentFor(group.equipmentId);
      const unit = group.basis === "monthly" ? "MONTHS" : group.basis === "daily" ? "DAYS" : group.basis === "hourly" ? "HRS" : "TRIPS";
      const effectiveFrom = result!.billablePeriodFrom || group.periodFrom;
      const effectiveTo = result!.billablePeriodTo || group.periodTo;
      const effectiveEnd = new Date(`${effectiveTo}T00:00:00`);
      const partMonth = group.basis === "monthly" && (
        effectiveFrom.slice(8, 10) !== "01" ||
        effectiveEnd.getDate() !== new Date(effectiveEnd.getFullYear(), effectiveEnd.getMonth() + 1, 0).getDate()
      );
      const legacyDescription = `${group.basis === "monthly" || (group.hireStatementId && !group.siteName) ? eq?.name || "EQUIPMENT" : formatEquipmentOptionLabel(eq || {})} · ${formatDate(effectiveFrom)}–${formatDate(effectiveTo)} · ${group.basis.toUpperCase()} HIRE${partMonth ? " · PART-MONTH PRORATED" : ""}`;
      const ownerName = [
        eq?.hireOwnerName, eq?.ownerName, eq?.ownerDisplayName, eq?.vendorName, vendorName,
      ].find(value => typeof value === "string" && value.trim())?.trim() || "Unknown owner";
      const vehicleNumber = eq?.registrationNumber || eq?.name || `Equipment #${group.equipmentId}`;
      const hireMode = `${group.basis.charAt(0).toUpperCase()}${group.basis.slice(1)} hire`;
      const description = editingBillId === null && group.basis !== "monthly"
        ? `${hireEquipmentType(eq || {}) || "Equipment"} | ${vehicleNumber} | Hired — ${ownerName} · ${hireMode}`
        : legacyDescription;
      return { date: group.periodFrom, category: "equipment", equipmentId: group.equipmentId,
        description,
        qty: result!.quantity, unit, rate: group.basis === "monthly" || (group.hireStatementId && !group.siteName) ? result!.netAmount / (result!.quantity || 1) : group.rate, amount: result!.netAmount,
        source: "hire_group", leadDistance: null, siteName: group.siteName || null, suppliedTo: null, transporter: null,
        hireGroupId: group.id } as LineItem;
    });
    setLineItems(prev => {
      const withoutGenerated = prev.filter(i => !["hire_group", "hire_statement"].includes(i.source));
      // A generated monthly line is a real item, so remove only the untouched
      // seed. User-owned manual rows (including edited seed rows) stay intact.
      return generated.length
        ? [...withoutGenerated.filter(i => !i.initialBlank), ...generated]
        : withoutGenerated;
    });
  }, [includedHireCalculated.length, includedHireCalculated.map(x => `${x.group.id}:${x.group.basis}:${x.group.rate}:${x.group.periodFrom}:${x.group.periodTo}:${x.result?.netAmount}:${x.result?.quantity}`).join("|")]);

  const updateLineItem = (index: number, field: keyof LineItem, value: any) => {
    if (lineItems[index]?.arrangementPricing) return;
    unitEditGeneration.current++;
    if (field === "unit") {
      const before = lineItems[index];
      if (!before || !isDifferentBillingUnit(before.unit, value)) return;
      const generation = unitEditGeneration.current;
      const contextAtEdit = unitEditContextRef.current;
      const selectedVendor = before.vendorName?.trim() || vendorName;
      const warning = "Unit changed — qty/rate may no longer match this vendor's rate card; use Set Rates to review.";
      setLineItems(prev => prev.map((item, i) => i === index ? {
        ...item, unit: value, initialBlank: false,
        physicalQuantity: item.physicalQuantity ?? item.qty,
        physicalUnit: item.physicalUnit ?? item.unit,
        unitRateWarning: warning,
      } : item));
      const physicalUnit = before.physicalUnit ?? before.unit;
      const group = groupRateItems([{ ...before, unit: physicalUnit }])[0];
      if (!group || !selectedVendor) return;
      void (async () => {
        try {
          const response = await fetch(`/api/vendor-rate-cards?vendorName=${encodeURIComponent(selectedVendor)}`);
          if (!response.ok) throw new Error(`Rate-card lookup failed (${response.status})`);
          const cards: VendorRateCardRecord[] = await response.json();
          const matches = matchingRateCardsForGroup(group, value, cards, selectedVendor, { allowVendorAliases: true })
            .filter(card => Number(card.rate) > 0);
          if (matches.length !== 1) return;
          // Use VB-22/VB-25's conversion gate: one source trip can be
          // billed as one commercial trip; hours→days and CFT→MT cannot
          // be inferred. Returning to the physical unit restores its qty.
          const conversion = selectAutoMaterialRateConversion(
            { category: before.category, unit: physicalUnit, sourceType: before.sourceType },
            group, [matches[0]], selectedVendor,
          );
          const restoringPhysical = !isDifferentBillingUnit(physicalUnit, value);
          if (!restoringPhysical && (conversion.status !== "converted" || conversion.targetUnit !== normalizeRateCardPart(value))) return;
          if (generation !== unitEditGeneration.current || contextAtEdit !== unitEditContextRef.current) return;
          setLineItems(prev => prev.map((item, i) => {
            if (i !== index || item.unit !== value || item.source !== before.source ||
                item.sourceId !== before.sourceId || item.description !== before.description) return item;
            const next = {
              ...item,
              qty: restoringPhysical ? (item.physicalQuantity ?? before.qty) : defaultConvertedQuantity(value),
              rate: Number(matches[0].rate),
              unitRateWarning: undefined,
            };
            return { ...next, amount: calcAmount(next) };
          }));
        } catch {
          // Keep the explicit row warning when the advisory lookup fails.
        }
      })();
      return;
    }
    setLineItems(prev => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value, initialBlank: false };
      if (field === "qty" || field === "rate") {
        updated[index].unitRateWarning = undefined;
        if (field === "qty" && !updated[index].transportPricing) {
          updated[index].physicalQuantity = value;
          updated[index].physicalUnit = updated[index].unit;
        }
      }
      if (field === "category" && value !== "transport") {
        updated[index].leadDistance = null;
        updated[index].transportPricing = null;
      }
      if (field === "qty" || field === "rate" || field === "leadDistance" || field === "category") {
        updated[index].amount = calcAmount(updated[index]);
      }
      return updated;
    });
  };

  const totalAmount = useMemo(() => billableLineItems.reduce((sum, item) => sum + (item.amount || 0), 0), [billableLineItems]);

  const categorySubtotals = useMemo(() => {
    const cats: Record<string, number> = {};
    billableLineItems.forEach(item => {
      const cat = item.category || "other";
      cats[cat] = (cats[cat] || 0) + (item.amount || 0);
    });
    return cats;
  }, [billableLineItems]);

  const taxBaseLineItems = useMemo(
    () => billableLineItems.filter(item => isHistoricalHireEdit || !["hire_group", "hire_statement"].includes(item.source)),
    [billableLineItems, isHistoricalHireEdit],
  );
  const monthlyHireTaxBase = useMemo(
    () => {
      if (isHistoricalHireEdit) return 0;
      const newTaxBase = sumHireTaxBases(includedHireCalculated.flatMap(({ group, result }) =>
        result && (!group.hireStatementId || group.hasFrozenTaxBase)
          ? [{ grossHire: result.grossAmount, breakdownDeduction: result.deductionAmount }]
          : [],
      ));
      const legacyTaxBase = includedHireCalculated.reduce((sum, { group, result }) =>
        result && group.hireStatementId && !group.hasFrozenTaxBase ? sum + result.netAmount : sum, 0);
      return newTaxBase + legacyTaxBase;
    },
    [includedHireCalculated, isHistoricalHireEdit],
  );
  const totalTaxBase = useMemo(
    () => taxBaseLineItems.reduce((sum, item) => sum + (item.amount || 0), 0) + monthlyHireTaxBase,
    [taxBaseLineItems, monthlyHireTaxBase],
  );
  const equipmentTaxBase = useMemo(
    () => taxBaseLineItems.filter(item => String(item.category || "other").toLowerCase() === "equipment")
      .reduce((sum, item) => sum + (item.amount || 0), 0) + monthlyHireTaxBase,
    [taxBaseLineItems, monthlyHireTaxBase],
  );

  const gstAmountEquipment = useMemo(() => gstRateEquipment ? equipmentTaxBase * gstRateEquipment / 100 : 0, [equipmentTaxBase, gstRateEquipment]);
  const gstAmountMaterial = useMemo(() => gstRateMaterial ? (categorySubtotals["material"] || 0) * gstRateMaterial / 100 : 0, [categorySubtotals, gstRateMaterial]);
  const gstAmountTransport = useMemo(() => gstRateTransport ? (categorySubtotals["transport"] || 0) * gstRateTransport / 100 : 0, [categorySubtotals, gstRateTransport]);
  const gstAmountLabour = useMemo(() => gstRateLabour ? (categorySubtotals["labour"] || 0) * gstRateLabour / 100 : 0, [categorySubtotals, gstRateLabour]);
  const totalGstAmount = useMemo(() => gstAmountEquipment + gstAmountMaterial + gstAmountTransport + gstAmountLabour, [gstAmountEquipment, gstAmountMaterial, gstAmountTransport, gstAmountLabour]);
  // The shared itemized flow applies TDS to the same subtotal basis for every
  // new bill type, including Equipment Hire. Historical hire statements keep
  // their frozen calculation snapshot separately.
  const tdsAmount = useMemo(() => tdsRate ? totalTaxBase * tdsRate / 100 : 0, [totalTaxBase, tdsRate]);
  const additionalAdjustmentTotal = useMemo(
    () => additionalAdjustments.reduce((sum, adjustment) => sum + (Number(adjustment.amount) || 0), 0),
    [additionalAdjustments],
  );
  const netTotal = useMemo(
    () => totalAmount + totalGstAmount + (adjustmentAmount || 0) + additionalAdjustmentTotal - tdsAmount,
    [totalAmount, totalGstAmount, adjustmentAmount, additionalAdjustmentTotal, tdsAmount],
  );

  const calendarKey = (group: HireGroup) =>
    `form|${editingBillId ?? "new"}|${vendorName}|${group.id}|${group.equipmentId}|${group.periodFrom}|${group.periodTo}`;
  const getCurrentFormSnapshot = (): WholeBillSnapshot => {
    const labourRows = lineItems.filter(item => item.category === "labour");
    const showLabourFilter = labourRows.some(item => getLabourSource(item) === "site") &&
      labourRows.some(item => getLabourSource(item) === "plant");
    const shouldGroup = computeCategorySubTotals(lineItems).length > 1;
    const rates: Record<string, number> = {
      equipment: gstRateEquipment, material: gstRateMaterial, transport: gstRateTransport, labour: gstRateLabour,
    };
    const amounts: Record<string, number> = {
      equipment: gstAmountEquipment, material: gstAmountMaterial, transport: gstAmountTransport, labour: gstAmountLabour,
    };
    const groupedGst = billType === "all" || billType === "equipment";
    const gstCategories = groupedGst
      ? Object.keys(rates).filter(category => (categorySubtotals[category] || 0) !== 0)
      : ["material", "transport", "labour"].includes(billType) ? [billType] : [];
    const included = hireGroups.filter(group => group.includeInBill !== false);
    const hireOutputs = included.flatMap(group => {
      const output = renderedHireOutputs.current.get(calendarKey(group));
      return output ? [output] : [];
    });
    const sections = projectVendorBillPageItems({
      items: [...lineItems, ...vendorHsdReimbursementItems, ...vendorHsdDailyItems],
      subtotals: categorySubtotals, shouldGroup, labourFilter, showLabourFilter,
      billType, total: totalAmount,
      companyShortName,
      getLabourSource: item => getLabourSource({ siteName: item.siteName, description: item.description || "" }),
      getSiteLabel: item => parseSiteBadge({ ...item, description: item.description || "" })?.label || null,
      formatDate,
    });
    // Historical hire does not use the ordinary form adjustments path. Read
    // the very same output objects prepared by that rendered branch below.
    if (isHistoricalHireEdit && hireOutputs.length) {
      sections.unshift({
        category: "equipment", subtotal: hireOutputs.reduce((sum, output) => sum + output.grossHire, 0),
        groups: hireOutputs.map((output, index) => ({
          label: `${formatDate(output.periodFrom)} – ${formatDate(output.periodTo)}`,
          subtotal: output.grossHire,
          rows: [{
            date: output.periodFrom, category: "equipment", description: `${output.equipmentName} · ${output.hireBasis}`,
            qty: Number(hireCalculated.find(entry => entry.group.id === included[index]?.id)?.result?.quantity || 0),
            unit: included[index]?.basis || "", rate: output.rate || null, amount: output.grossHire,
          }],
        })),
      });
    }
    const filterNote = !isHistoricalHireEdit && labourFilter !== "all" &&
      (showLabourFilter || (shouldGroup && new Set(labourRows.map(getLabourSource)).size > 1))
      ? `Active labour view filter: ${labourFilter}. Exported rows follow the displayed filter; category subtotals, GST, TDS and net payable retain the broader whole-bill screen totals, including hidden rows.`
      : "";
    return {
      companyName, companyShortName, logoFile, vendorName, billNo, billDate, periodFrom, periodTo,
      site: selectedSiteId === "all"
        ? "All sites"
        : sites?.find(site => String(site.id) === selectedSiteId)?.name || "Site answer not recorded",
      billType, billTypeLabel: getBillTypeLabel(billType), saved: editingBillId !== null,
      status: editingBillId !== null ? editingBillStatus : "unsaved", generatedAt: new Date().toISOString(),
      sections,
      calendars: included.flatMap(group => {
        const calendar = readCalendars([calendarKey(group)])[0];
        return [calendar || {
          equipmentName: formatEquipmentOptionLabel(hireEquipmentFor(group.equipmentId) || {}),
          periodFrom: group.periodFrom, periodTo: group.periodTo, rows: [],
          unavailableReason: "Daily activity is not available in the current rendered bill.",
        }];
      }),
      hireStatementDetails: hireOutputs.map(hireStatementExportFromData),
      totals: isHistoricalHireEdit ? displayedHireTotals(hireOutputs) : {
        subtotal: totalAmount, totalGst: totalGstAmount,
        gst: gstCategories.map(category => ({
          label: `${groupedGst ? `GST ON ${category.toUpperCase()}` : "GST"} @ ${rates[category]}%`,
          amount: amounts[category],
        })),
        adjustments: [
          { label: adjustmentLabel || "ADVANCE DEDUCTION", amount: adjustmentAmount },
          ...additionalAdjustments.map(adjustment => ({
            label: adjustment.label || "ADDITIONAL DEDUCTION / CREDIT", amount: adjustment.amount,
          })),
        ],
        tds: { label: `IT TDS @ ${tdsRate}%`, amount: -tdsAmount }, netPayable: netTotal,
      },
      notes: [notes, filterNote].filter(Boolean).join("\n"),
    };
  };

  const computeCategorySubTotals = (items: { category?: string | null; amount?: number | null }[]) => {
    const cats: Record<string, number> = {};
    items.forEach(item => {
      const cat = item.category || "other";
      cats[cat] = (cats[cat] || 0) + (item.amount || 0);
    });
    return Object.entries(cats).filter(([, amt]) => amt !== 0).sort(([a], [b]) => a.localeCompare(b));
  };

  const applyRateToSimilar = (sourceIdx: number) => {
    const source = lineItems[sourceIdx];
    if (source.transportPricing || source.arrangementPricing) return;
    if (!source.rate || source.rate <= 0) return;
    const sourceEntryType = source.description.match(/(?:- )?(HOURLY HIRE|DAILY HIRE|TRIP BASED|MONTHLY HIRE|TIME\/METER|MOBILIZATION)/)?.[1] || "";
    let applied = 0;
    let skipped = 0;
    setLineItems(prev => {
      const updated = [...prev];
      for (let i = 0; i < updated.length; i++) {
        if (i === sourceIdx) continue;
        if (updated[i].transportPricing || updated[i].arrangementPricing) continue;
        const itemEntryType = updated[i].description.match(/(?:- )?(HOURLY HIRE|DAILY HIRE|TRIP BASED|MONTHLY HIRE|TIME\/METER|MOBILIZATION)/)?.[1] || "";
        const sameEquipment = source.equipmentId && updated[i].equipmentId === source.equipmentId;
        const sameType = sourceEntryType && itemEntryType === sourceEntryType;
        if (sameEquipment && sameType) {
          if (!updated[i].rate || updated[i].rate === 0) {
            const newItem = { ...updated[i], rate: source.rate };
            newItem.amount = calcAmount(newItem);
            updated[i] = newItem;
            applied++;
          } else {
            skipped++;
          }
        }
      }
      return updated;
    });
    toast({
      title: applied > 0 ? `Rate applied to ${applied} row${applied > 1 ? "s" : ""}` : "No matching rows to apply",
      description: skipped > 0 ? `${skipped} row${skipped > 1 ? "s" : ""} skipped (already have rates)` : undefined,
    });
  };

  const uniqueRateGroups = useMemo(() => {
    return groupRateItems(lineItems.filter(item => !item.arrangementPricing && !["hire_group", "hire_statement"].includes(item.source)));
  }, [lineItems]);
  const bulkUnitConversions = useMemo(() => uniqueRateGroups.flatMap(group => {
    const selection = bulkRates[group.key];
    if (!selection?.targetUnit || !isDifferentBillingUnit(selection.targetUnit, group.unit)) return [];
    const newTotal = group.items.reduce((sum, item) => sum + calcAmount({
      ...item,
      unit: selection.targetUnit,
      qty: defaultConvertedQuantity(selection.targetUnit),
      rate: selection.rate,
      leadDistance: item.category === "transport" && selection.leadDistance > 0
        ? selection.leadDistance
        : item.leadDistance,
    }), 0);
    const quantities = group.items.map(item => Number(item.qty) || 0);
    const sameQuantity = quantities.every(quantity => quantity === quantities[0]);
    const beforeQuantity = sameQuantity
      ? formatQty(quantities[0])
      : `${formatQty(Math.min(...quantities))}–${formatQty(Math.max(...quantities))}`;
    return [{
      group,
      selection,
      beforeQuantity,
      beforeTotal: group.items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0),
      newTotal,
    }];
  }), [bulkRates, uniqueRateGroups]);

  const openSetRatesDialog = async () => {
    const initialRates: Record<string, BulkRateSelection> = {};

    let rateCards: VendorRateCardRecord[] = [];
    if (vendorName) {
      try {
        const res = await fetch(`/api/vendor-rate-cards?vendorName=${encodeURIComponent(vendorName)}`);
        if (res.ok) rateCards = await res.json();
      } catch (_e) {}
    }

    uniqueRateGroups.forEach(group => {
      const currentUnit = normalizeRateCardPart(group.unit);
      const existing = group.items.find(item =>
        Number(item.rate) > 0 &&
        (!group.equipmentId || item.description.includes(group.entryType)),
      );
      const currentCards = matchingRateCardsForGroup(group, currentUnit, rateCards, vendorName, { allowVendorAliases: true });
      const currentCard = currentCards[0] ||
        matchingRateCardsForGroup(group, currentUnit, rateCards, vendorName, {
          allowBlankUnitFallback: true,
          allowVendorAliases: true,
        })[0];
      const currentRate = Number(existing?.rate) || Number(currentCard?.rate) || 0;
      const candidateUnits = Array.from(new Set(
        rateCards
          .filter(card => Number(card.rate) > 0)
          .map(card => normalizeRateCardPart(card.unit))
          .filter(unit => unit && matchingRateCardsForGroup(group, unit, rateCards, vendorName, { allowVendorAliases: true }).length > 0),
      ));
      const unitOptions: RateCardUnitOption[] = [
        { unit: currentUnit, rate: currentRate, card: currentCard || {} },
        ...candidateUnits
          .filter(unit => unit !== currentUnit)
          .map(unit => {
            const card = matchingRateCardsForGroup(group, unit, rateCards, vendorName, { allowVendorAliases: true })[0];
            return { unit, rate: Number(card?.rate) || 0, card };
          })
          .filter(option => option.rate > 0),
      ];
      initialRates[group.key] = {
        rate: currentRate,
        leadDistance: Number(existing?.leadDistance) || 0,
        targetUnit: currentUnit,
        unitOptions,
      };
    });
    setBulkRates(initialRates);
    setShowBulkRateConfirmation(false);
    setShowSetRatesDialog(true);
  };

  const applyBulkRates = () => {
    if (bulkUnitConversions.length > 0) {
      if (bulkUnitConversions.some(({ selection }) => selection.rate <= 0)) {
        toast({ title: "Enter a positive rate for every selected billing unit", variant: "destructive" });
        return;
      }
      setShowBulkRateConfirmation(true);
      return;
    }
    confirmBulkRateApplication();
  };

  const confirmBulkRateApplication = () => {
    unitEditGeneration.current++;
    let applied = 0;
    const hasUnitConversion = uniqueRateGroups.some(group => {
      const selection = bulkRates[group.key];
      return selection?.targetUnit && isDifferentBillingUnit(selection.targetUnit, group.unit);
    });
    const updated = [...lineItems];
    for (let i = 0; i < updated.length; i++) {
      const item = updated[i];
      if (item.transportPricing || item.arrangementPricing) continue;
      if (["hire_group", "hire_statement"].includes(String(item.source || "").toLowerCase())) continue;
      const key = groupRateItems([item])[0]?.key;
      if (!key) continue;
      const rateData = bulkRates[key];
      if (rateData && rateData.rate > 0) {
        const convertingUnit = rateData.targetUnit && isDifferentBillingUnit(rateData.targetUnit, item.unit);
        const newItem = {
          ...item,
          ...(convertingUnit ? {
            unit: rateData.targetUnit,
            qty: defaultConvertedQuantity(rateData.targetUnit),
            // Set Rates is itself a reviewed conversion. Retain the
            // original physical evidence for later inline restoration,
            // without changing its existing qty/rate/application rules.
            physicalQuantity: item.physicalQuantity ?? item.qty,
            physicalUnit: item.physicalUnit ?? item.unit,
          } : {}),
          rate: rateData.rate,
          unitRateWarning: undefined,
        };
        if (item.category === "transport" && rateData.leadDistance > 0) {
          newItem.leadDistance = rateData.leadDistance;
        }
        newItem.amount = calcAmount(newItem);
        updated[i] = newItem;
        applied++;
      }
    }
    setLineItems(updated);
    setShowSetRatesDialog(false);
    pendingRateToastRef.current = {
      title: hasUnitConversion
        ? `Rates and billing units applied to ${applied} item${applied !== 1 ? "s" : ""}`
        : `Rates applied to ${applied} item${applied !== 1 ? "s" : ""}`,
      description: hasUnitConversion ? "Changes remain in this bill until you save it." : undefined,
    };

    // Set Rates is a bill-editor operation only. Both rate-only and
    // unit-conversion selections stay in memory; the ordinary Save action
    // below is the single existing path that upserts the final rates.
  };

  const saveVendorBill = (billId: number | null, data: any) => {
    setPendingPossibleDoubleSave(null);
    if (billId != null) {
      updateMutation.mutate({ id: billId, data });
    } else {
      createMutation.mutate(data);
    }
  };

  const handleSubmit = async () => {
    setBillSaveError("");
    if (!vendorName || !billDate) {
      toast({ title: "Please fill vendor name and bill date", variant: "destructive" });
      return;
    }
    if (editingBillId === null && matchingBillingIdentities.length !== 1) {
      toast({
        title: "Choose a Vendor Master record before saving",
        description: "If this is a new spelling, add it as an alias or create the vendor first.",
        variant: "destructive",
      });
      return;
    }
    if (editingBillId === null && !selectedSiteId) {
      toast({
        title: "Choose a site or deliberately select ALL SITES before saving.",
        variant: "destructive",
      });
      return;
    }
    const missingAdditionalReasonIndex = additionalAdjustments.findIndex(adjustment =>
      Number(adjustment.amount) !== 0 && !adjustment.label.trim(),
    );
    if (missingAdditionalReasonIndex >= 0) {
      toast({
        title: "Additional adjustment needs a reason / reference",
        description: `Enter a reason/reference for additional adjustment ${missingAdditionalReasonIndex + 1}.`,
        variant: "destructive",
      });
      return;
    }
    if (includedHireGroups.some(group => !Number.isFinite(group.rate) || group.rate <= 0 ||
        (group.basis === "monthly" && group.monthlyDivisorType === "custom" && !(Number(group.monthlyDivisor) > 0)))) {
      toast({ title: "Enter a positive hire rate and valid monthly divisor for each equipment charge", variant: "destructive" });
      return;
    }
    if (nonMonthlyHireCardIssues.length > 0) {
      toast({
        title: "Hire rate card required",
        description: nonMonthlyHireCardIssues[0].message,
        variant: "destructive",
      });
      return;
    }
    // Historical hire edits are persisted through hireGroups/statements and
    // intentionally strip the generated hire line before those groups are
    // rehydrated. The itemized flow requires at least one meaningful row;
    // quantity-only/manual metadata and source evidence are not blank rows.
    if (includedHireGroups.length === 0 && (lineItems.length === 0 || lineItems.every(isTrulyBlankManualBillRow))) {
      toast({ title: "Please add at least one line item", variant: "destructive" });
      return;
    }
    if (includedHireGroups.some(group => !validHireDate(group.periodFrom) || !validHireDate(group.periodTo) || group.periodFrom > group.periodTo)) {
      toast({ title: "Correct the equipment hire date range", variant: "destructive" });
      return;
    }
    if (includedHireGroups.some(group => !isPerformanceReadyForHireSubmission(performanceForGroup(group)))) {
      toast({ title: "Wait for authoritative Equipment Performance data before saving equipment hire", variant: "destructive" });
      return;
    }
    if (includedHireCalculated.some(({ result }) => !result)) {
      toast({ title: "Complete every equipment hire review before saving", variant: "destructive" });
      return;
    }
    for (let i = 0; i < includedHireGroups.length; i++) {
      const group = includedHireGroups[i];
      if (includedHireGroups.some((other, j) => j !== i && other.equipmentId === group.equipmentId &&
          group.periodFrom <= other.periodTo && group.periodTo >= other.periodFrom)) {
        toast({ title: "Equipment hire periods cannot overlap", variant: "destructive" });
        return;
      }
      if ((group.dieselRecoveryDecision === "accept" || group.dieselRecoveryDecision === "edit") &&
          (group.dieselRecoveryFinalAmount === undefined || group.dieselRecoveryFinalAmount < 0)) {
        toast({ title: "Enter the final HSD recovery amount for every accepted or edited recovery", variant: "destructive" });
        return;
      }
      if (group.dieselRecoveryDecision === "edit" && !group.dieselRecoveryRemarks?.trim()) {
        toast({ title: "Enter a reason/reference for the manually edited HSD recovery", variant: "destructive" });
        return;
      }
      const dieselScope = String(hireEquipmentFor(group.equipmentId)?.hireDieselResponsibility || "").toLowerCase();
      const recordedDiesel = Number(includedHireCalculated[i]?.result?.diesel.actualDiesel || 0);
      if (dieselScope === "vendor" && recordedDiesel > 0 && !group.dieselRecoveryDecision) {
        toast({ title: "Choose accept, edit, or ignore for vendor-diesel recovery", variant: "destructive" });
        return;
      }
      if (dieselScope === "vendor" && group.dieselRecoveryDecision === "ignore" && !group.dieselRecoveryRemarks?.trim()) {
        toast({ title: "Enter a reason for ignoring vendor-diesel recovery", variant: "destructive" });
        return;
      }
      if (group.basis === "trip") {
        const tripCandidates = activityForGroup(group).filter(activity => activity.entryType === "trip_based");
        const unresolvedTripCandidate = tripCandidates.some(activity => {
          const decision = group.tripDecisions.find(item => item.source === activity.source && item.sourceId === activity.sourceId);
          return decision?.selected !== true && decision?.selected !== false;
        });
        if (unresolvedTripCandidate) {
          toast({ title: "Accept or explicitly exclude every trip candidate before saving", variant: "destructive" });
          return;
        }
        const unresolvedTripReason = tripCandidates.some(activity => {
          const decision = group.tripDecisions.find(item => item.source === activity.source && item.sourceId === activity.sourceId);
          const recorded = Number(activity.numberOfTrips || 0);
          const deliveryCandidate = activity.source === "site_material_trip" || activity.source === "bulk_transport_trip";
          return (deliveryCandidate || decision?.selected === false || (decision?.correctedTrips != null && Number(decision.correctedTrips) !== recorded)) && !decision?.remarks?.trim();
        });
        if (unresolvedTripReason) {
          toast({ title: "Enter a reason/reference for every delivery trip decision and every excluded or corrected trip", variant: "destructive" });
          return;
        }
        const unverifiedSeparateTrip = tripCandidates.some(activity => {
          if (activity.source !== "site_material_trip" && activity.source !== "bulk_transport_trip") return false;
          const operationalOnSameDay = hasIncludedOperationalTripOnSameDay(activityForGroup(group), group.tripDecisions, activity);
          const decision = group.tripDecisions.find(item => item.source === activity.source && item.sourceId === activity.sourceId);
          return operationalOnSameDay && decision?.selected === true && decision.separateFromOperational !== true;
        });
        if (unverifiedSeparateTrip) {
          toast({ title: "Confirm each accepted delivery is a separate trip from same-day operational usage, or exclude the duplicate", variant: "destructive" });
          return;
        }
      }
      if (group.exceptionDecisions.some((decision: any) => decision.decision === "hours") &&
          !(group.breakdownHoursPerDay && group.breakdownHoursPerDay >= 10 && group.breakdownHoursPerDay <= 12)) {
        toast({ title: "Choose an explicit 10–12 hour breakdown divisor before applying actual downtime hours", variant: "destructive" });
        return;
      }
      if (group.exceptionDecisions.some((decision: any) => decision.sourceType === "maintenance" && decision.decision === "manual" && !decision.remarks?.trim())) {
        toast({ title: "Enter a reason/reference for every manual breakdown deduction", variant: "destructive" });
        return;
      }
      const operatorExceptions = (includedHireCalculated.find(item => item.group.id === group.id)?.result?.exceptions || [])
        .filter((exception: any) => exception.exceptionType === "operator_unavailable");
      const unreviewedOperatorException = operatorExceptions.find((exception: any) =>
        !group.exceptionDecisions.some((decision: any) =>
          decision.sourceType === exception.sourceType &&
          decision.sourceId === exception.sourceId &&
          decision.exceptionType === exception.exceptionType &&
          decision.date === exception.date &&
          ["none", "full_day", "half_day", "manual"].includes(decision.decision)));
      if (unreviewedOperatorException) {
        toast({ title: `Choose or confirm the operator-unavailable deduction for ${formatDate(unreviewedOperatorException.date)}`, variant: "destructive" });
        return;
      }
      const unavailableSuggestedOperatorException = operatorExceptions.find((exception: any) => {
        const decision = group.exceptionDecisions.find((item: any) =>
          item.sourceType === exception.sourceType && item.sourceId === exception.sourceId &&
          item.exceptionType === exception.exceptionType && item.date === exception.date);
        return (decision?.decision === "full_day" || decision?.decision === "half_day") &&
          exception.suggestedDeductionAmount == null;
      });
      if (unavailableSuggestedOperatorException) {
        toast({ title: `No applicable daily rate/divisor is configured for ${formatDate(unavailableSuggestedOperatorException.date)}; choose no deduction or a manual amount`, variant: "destructive" });
        return;
      }
      if (group.exceptionDecisions.some((decision: any) =>
        decision.sourceType === "usage" && decision.exceptionType === "operator_unavailable" &&
        decision.decision === "manual" &&
        (!Number.isFinite(Number(decision.manualDeductionAmount)) || Number(decision.manualDeductionAmount) < 0))) {
        toast({ title: "Enter a non-negative manual operator-unavailability deduction", variant: "destructive" });
        return;
      }
      if (group.exceptionDecisions.some((decision: any) =>
        decision.sourceType === "usage" && decision.exceptionType === "operator_unavailable" &&
        decision.decision === "manual" && !decision.remarks?.trim())) {
        toast({ title: "Enter a reason/reference for every manual operator-unavailability deduction", variant: "destructive" });
        return;
      }
      const adjustments = group.adjustments;
      if ((Number(adjustments?.otherDebit || 0) > 0 && !adjustments?.otherDebitReason?.trim()) ||
          (Number(adjustments?.advanceAdjustment || 0) > 0 && !adjustments?.advanceAdjustmentReason?.trim()) ||
          (Number(adjustments?.otherCredit || 0) > 0 && !adjustments?.otherCreditReason?.trim())) {
        toast({ title: "Every manual adjustment needs a reason or reference", variant: "destructive" });
        return;
      }
    }
    const dailyHsdEquipmentIds = new Set(dailyHireDieselDetails
      .filter(row => row.dieselScope === "vendor_hlc_norm")
      .map(row => Number(row.equipment.id)));
    for (const row of vendorHsdReimbursementRows) {
      if (dailyHsdEquipmentIds.has(Number(row.equipment.id))) continue;
      if (!row.decision || row.decision.decision === "ignore") continue;
      const resolved = resolveVendorHlcReimbursementDecision(row.suggestion, row.decision);
      if (resolved.error) {
        toast({ title: resolved.error, variant: "destructive" });
        return;
      }
    }

    // Generated monthly lines use the same itemized bill payload, with the
    // existing immutable hire-statement snapshot solely as their auditable
    // calculation evidence. Historical non-monthly groups retain their flow.
    const includeHireGroups = includedHireGroups.length > 0 &&
      (billType === "equipment" || billType === "all") && !!periodFrom && !!periodTo;
    const vendorHsdReimbursementDecisions = [
      ...vendorHsdReimbursementRows
        .filter(({ equipment, decision }) => decision && !dailyHsdEquipmentIds.has(Number(equipment.id)))
        .map(({ equipment, decision }) => ({
          equipmentId: Number(equipment.id),
          decision: decision!.decision,
          finalAmount: decision!.finalAmount,
          remarks: decision!.remarks,
        })),
      ...dailyHireDieselDetails
        .filter(row => row.dieselScope === "vendor_hlc_norm")
        .map(row => {
          const decision = row.audit.ignored ? "ignore" : row.audit.editedUsage !== undefined ? "edit" : "accept";
          return {
            equipmentId: Number(row.equipment.id),
            date: row.date,
            decision,
            ...(decision === "edit" ? {
              usage: Number(row.audit.editedUsage),
              reason: String(row.audit.editReason || "").trim(),
            } : {}),
            ...(decision !== "ignore" && row.audit.restoredAt ? { restored: true } : {}),
          };
        }),
    ];
    const data = {
      billDate,
      billNo: billNo || `AUTO-${Date.now()}`,
      billType,
      ...(editingBillId === null || selectedSiteId !== siteAnswerAtEdit
        ? { siteId: selectedSiteId === "all" ? null : Number(selectedSiteId) }
        : {}),
      vendorName,
      ...(matchingBillingIdentities.length === 1 ? { billingVendorId: matchingBillingIdentities[0].id } : {}),
      periodFrom: periodFrom || null,
      periodTo: periodTo || null,
      ...(vendorHsdReimbursementDecisions.length > 0 ? { vendorHsdReimbursementDecisions } : {}),
      status: "draft",
      notes: notes ? notes.toUpperCase() : null,
      totalAmount,
      adjustmentLabel: adjustmentLabel || null,
      adjustmentAmount: adjustmentAmount || 0,
      additionalAdjustments: additionalAdjustments
        .filter(adjustment => adjustment.label.trim() !== "" || Number(adjustment.amount) !== 0)
        .map(adjustment => ({
          label: adjustment.label.trim(),
          amount: Number(adjustment.amount) || 0,
        })),
      gstRateEquipment: gstRateEquipment || null,
      gstRateMaterial: gstRateMaterial || null,
      gstRateTransport: gstRateTransport || null,
      gstRateLabour: gstRateLabour || null,
      tdsRate: tdsRate || null,
      hireBillingMode: !isHistoricalHireEdit && includedHireGroups.length > 0 ? "vb10_automatic" : "historical",
      ...(includeHireGroups ? { hireGroups: includedHireCalculated.map(({ group, result }) => ({
        ...(group.basis === "monthly" ? {} : { id: group.id }),
        hireStatementId: group.hireStatementId, equipmentId: group.equipmentId, periodFrom: group.periodFrom, periodTo: group.periodTo, basis: group.basis,
        rateCardId: group.rateCardId, rateCardUpdateReason: group.rateCardUpdateReason,
        rate: group.rate, dailyDecisions: group.dailyDecisions, tripDecisions: group.tripDecisions,
        monthlyDivisorType: group.monthlyDivisorType, monthlyDivisor: group.monthlyDivisor,
        exceptionDecisions: group.exceptionDecisions, quantityOverride: group.quantityOverride, grossAmountOverride: group.grossAmountOverride,
        dieselNormOverride: group.dieselNormOverride, dieselNormBasisOverride: group.dieselNormBasisOverride,
        dieselRecoveryDecision: allowsHireDieselRecovery(hireEquipment.find((equipment: any) => Number(equipment.id) === Number(group.equipmentId))?.hireDieselResponsibility)
          ? group.dieselRecoveryDecision : undefined,
        dieselRecoveryFinalAmount: allowsHireDieselRecovery(hireEquipment.find((equipment: any) => Number(equipment.id) === Number(group.equipmentId))?.hireDieselResponsibility)
          ? group.dieselRecoveryFinalAmount : undefined,
          dieselRecoveryRemarks: allowsHireDieselRecovery(hireEquipment.find((equipment: any) => Number(equipment.id) === Number(group.equipmentId))?.hireDieselResponsibility)
            ? group.dieselRecoveryRemarks : undefined, breakdownHoursPerDay: group.breakdownHoursPerDay,
          breakdownGraceDays: group.breakdownGraceDays ?? 0,
          projectSite: group.projectSite,
          siteName: group.siteName,
         adjustments: group.adjustments, calculatedQuantity: result!.calculatedQuantity,
        calculatedGrossAmount: result!.calculatedGrossAmount, netAmount: result!.netAmount,
      })) } : {}),
      items: billableLineItems.filter(i => !isTrulyBlankManualBillRow(i)).map(item => ({
        date: item.date || null,
        category: item.category || null,
        description: item.description.toUpperCase(),
        qty: item.qty,
        unit: item.unit,
        rate: item.rate,
        amount: item.amount,
        source: item.source,
        sourceType: item.sourceType ?? null,
        sourceId: item.sourceId ?? null,
        equipmentId: item.equipmentId,
        leadDistance: item.leadDistance,
        transportPricing: item.transportPricing ?? null,
        arrangementPricing: item.arrangementPricing ?? null,
        siteName: item.siteName ||
          (selectedSiteId === "all" ? null : sites.find(site => String(site.id) === selectedSiteId)?.name) ||
          null,
        suppliedTo: item.suppliedTo ?? null,
        transporter: item.transporter ?? null,
      })),
    };

    if (editingBillId !== null && editingBillStatus === "verified") {
      const confirmed = window.confirm(
        `Bill ${editingBillOriginalNo} is currently verified. Saving this edit will return it to draft, require it to be verified and approved again, and remove it from Payable now until it is approved again. Continue?`,
      );
      if (!confirmed) return;
    }

    const billId = editingBillId;
    setCheckingPossibleDoubles(true);
    try {
      const response = await fetch("/api/vendor-bills/check-possible-doubles", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorName: data.vendorName,
          billingVendorId: data.billingVendorId ?? null,
          billNo: data.billNo,
          billDate: data.billDate,
          totalAmount: data.totalAmount,
          ...(billId == null ? {} : { excludeBillId: billId }),
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message || "Possible-double check failed");
      }
      const matches = await response.json() as PossibleDoubleBillMatch[];
      if (matches.length) {
        setPendingPossibleDoubleSave({ billId, data, matches });
      } else {
        saveVendorBill(billId, data);
      }
    } catch (error) {
      setPendingPossibleDoubleSave({
        billId,
        data,
        matches: [],
        checkError: error instanceof Error ? error.message : "Possible-double check failed",
      });
    } finally {
      setCheckingPossibleDoubles(false);
    }
  };

  const openBillDetail = (bill: VendorBillWithItems) => {
    setSelectedBillId(bill.id);
    setView("detail");
  };

  const handleStatusChange = (billId: number, newStatus: string) => {
    if (newStatus === "paid") {
      const bill = bills?.find(row => row.id === billId);
      const netPayable = bill?.netPayableAmount == null
        ? (bill ? getBillFinancialTotals(bill).netTotal : 0)
        : Number(bill.netPayableAmount);
      setPaidStatusAmount(bill?.amountPaid == null ? "" : String(bill.amountPaid));
      setPaidSettlementType("carried_forward");
      setPaidSettlementReason("");
      setPendingPaidStatus({ billId, billNo: bill?.billNo || `#${billId}`, netPayable });
      return;
    }
    statusMutation.mutate({ id: billId, status: newStatus });
  };

  const handleEditBill = (bill: VendorBillWithItems) => {
    if (bill.isCancelled) {
      toast({ title: "Voided bills cannot be edited", variant: "destructive" });
      return;
    }
    if (bill.status === "approved" || bill.status === "paid") {
      toast({
        title: "This bill is approved/paid. Use Reopen (Owner) or the Owner correction buttons.",
        variant: "destructive",
      });
      return;
    }
    loadBillForEdit(bill);
  };

  const handleDeleteBill = (bill: VendorBillWithItems) => {
    setPendingDeleteAction({ billId: bill.id, billNo: bill.billNo, status: bill.status });
    setDeleteReason("");
    setShowDeleteConfirm(true);
  };

  const partyNames = useMemo(() => {
    if (!bills) return [];
    const set = new Set<string>();
    bills.forEach(bill => bill.items?.forEach((it: any) => { if (it.suppliedTo) set.add(it.suppliedTo); }));
    return Array.from(set).sort();
  }, [bills]);

  const scopeIndependentBills = useMemo(() => {
    // Financial viewers use the very same authorised snapshot for list and totals.
    // Ordinary viewers retain their normal bill access and workflows.
    const source = canViewFinancials ? (financialReview.data || []) : (bills || []);
    return filterFinancialBills(source, {
      scope: "all", dateFrom: filterDateFrom, dateTo: filterDateTo, vendor: filterVendor,
      status: filterStatus, category: filterCategory, party: filterParty, site: filterSite,
    }, sites);
  }, [bills, financialReview.data, canViewFinancials, sites, filterDateFrom, filterDateTo, filterVendor, filterStatus, filterCategory, filterParty, filterSite]);
  const filteredBillsBeforePaidAmountFilter = useMemo(() => billScope === "all" ? scopeIndependentBills : filterFinancialBills(
    canViewFinancials ? (financialReview.data || []) : (bills || []),
    {
      scope: billScope, dateFrom: filterDateFrom, dateTo: filterDateTo, vendor: filterVendor,
      status: filterStatus, category: filterCategory, party: filterParty, site: filterSite,
    }, sites,
  ), [scopeIndependentBills, bills, financialReview.data, canViewFinancials, billScope, sites, filterDateFrom, filterDateTo, filterVendor, filterStatus, filterCategory, filterParty, filterSite]);
  const filteredBills = useMemo(() => paidAmountMissingOnly
    ? filteredBillsBeforePaidAmountFilter.filter(bill =>
      bill.status === "paid" && (bill.amountPaid == null || bill.amountPaid === "") &&
      bill.isCancelled !== true && (bill as any).isDeleted !== true)
    : filteredBillsBeforePaidAmountFilter,
  [paidAmountMissingOnly, filteredBillsBeforePaidAmountFilter]);
  const billsHiddenByUnpaid = billScope === "unpaid" ? Math.max(0, scopeIndependentBills.length - filteredBills.length) : 0;
  const paidAmountMissingCount = useMemo(() => filterFinancialBills(
    canViewFinancials ? (financialReview.data || []) : (bills || []),
    {
      scope: "all", dateFrom: filterDateFrom, dateTo: filterDateTo, vendor: filterVendor,
      status: "all", category: filterCategory, party: filterParty, site: filterSite,
    }, sites,
  ).filter(bill => bill.status === "paid" && (bill.amountPaid == null || bill.amountPaid === "") &&
    bill.isCancelled !== true && (bill as any).isDeleted !== true).length,
  [bills, financialReview.data, canViewFinancials, sites, filterDateFrom, filterDateTo, filterVendor, filterCategory, filterParty, filterSite]);
  const possibleDoubleBillIndex = useMemo(() => buildPossibleDoubleBillIndex(
    (bills || []) as any[],
    (billingIdentities.data || []).map(identity => ({ id: identity.id, name: identity.name })),
    (vendorAliasesData || []).map(alias => ({ canonicalName: alias.canonicalName, alias: alias.alias })),
  ), [bills, billingIdentities.data, vendorAliasesData]);

  const financialBills = useMemo(() => {
    if (!canViewFinancials || financialReview.isError) return [];
    const visibleIds = new Set(filteredBills.map(b => b.id));
    return (financialReview.data || []).filter(b => visibleIds.has(b.id));
  }, [canViewFinancials, financialReview.data, financialReview.isError, filteredBills]);
  const handleGstRegisterExport = async (fmt: "pdf" | "xlsx") => {
    if (!canViewFinancials || financialReview.isError) return;
    if (!filteredBills.length) {
      toast({ title: "Nothing to export", description: "Adjust the filters to include some bills." });
      return;
    }
    try {
      const params = new URLSearchParams();
      if (filterDateFrom) params.set("dateFrom", filterDateFrom);
      if (filterDateTo) params.set("dateTo", filterDateTo);
      if (filterVendor && filterVendor !== "all") params.set("vendor", filterVendor);
      if (filterStatus && filterStatus !== "all") params.set("status", filterStatus);
      if (filterCategory && filterCategory !== "all") params.set("category", filterCategory);
      if (filterParty !== "all") params.set("party", filterParty);
      if (filterSite) {
        const selectedSite = sites.find(site => siteMatchesPermitted(site.name, [filterSite]));
        if (!selectedSite) throw new Error("Select a registered site before exporting this site filter.");
        params.set("siteId", String(selectedSite.id));
      }
      params.set("format", fmt);
      params.set("report", "financial-summary");
      params.set("scope", billScope);
      params.set("billIds", filteredBills.map(b => b.id).join(","));
      const res = await fetch(`/api/vendor-bills/export?${params.toString()}`, { credentials: "include" });
      if (!res.ok) {
        const msg = await res.text().catch(() => "");
        throw new Error(msg || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const sortedDates = filteredBills.map(b => b.billDate).filter(Boolean).sort();
      const fromD = filterDateFrom || sortedDates[0] || "";
      const toD = filterDateTo || sortedDates[sortedDates.length - 1] || "";
      const range = !fromD && !toD ? "all-dates" : (fromD === toD ? fromD : `${fromD || "…"}_to_${toD || "…"}`);
      const isLedger = filterVendor && filterVendor !== "all";
      const scope = isLedger ? `vendor-ledger-${filterVendor}` : "taxes-register";
      const filename = `${scope}-${range}.${fmt}`.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/_(pdf|xlsx)$/, ".$1");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({
        title: `Exported ${fmt.toUpperCase()}`,
        description: `${filteredBills.length} bill${filteredBills.length === 1 ? "" : "s"} included with summary cover.`,
      });
    } catch (err: any) {
      toast({ title: "Export failed", description: err?.message || "Unknown error", variant: "destructive" });
    }
  };

  const handleCompleteVendorBillExport = async (format: CompleteVendorBillExportFormat) => {
    try {
      await downloadCompleteVendorBillExport(format);
      toast({
        title: `Complete ${format.toUpperCase()} export downloaded`,
        description: "All bills in your permitted scope were included; page filters were ignored.",
      });
    } catch (err: any) {
      toast({ title: "Export failed", description: err?.message || "Unknown error", variant: "destructive" });
    }
  };

  const escHtml = (str: string) => {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  };

  const handlePrint = (bill: VendorBillWithItems) => {
    const hasSavedHireTable = isSavedNonMonthlyHireBill(bill);
    const savedHireGroups = hasSavedHireTable ? savedHireBillRows(bill) : [];
    const hasLeadDistance = bill.items.some((it: any) => it.leadDistance && it.leadDistance > 0);
    const hasSuppliedOrTransporter = canViewBills && bill.items.some((it: any) => it.suppliedTo || it.transporter);
    const catSubs = computeCategorySubTotals(bill.items);
    const shouldGroup = catSubs.length > 1;
    const printCategories = ["equipment", "material", "transport", "labour", "other"];
    const printCatLabels: Record<string, string> = { equipment: "EQUIPMENT", material: "MATERIAL", transport: "TRANSPORT", labour: "LABOUR", other: "OTHER" };
    const colCount = hasSavedHireTable ? 10 : hasLeadDistance ? (hasSuppliedOrTransporter ? 11 : 9) : (hasSuppliedOrTransporter ? 10 : 8);
    const labelColCount = hasSavedHireTable ? 9 : hasLeadDistance ? (hasSuppliedOrTransporter ? 10 : 8) : (hasSuppliedOrTransporter ? 9 : 7);
    const printValueColSpan = 1;
    const isPrintedDieselReimbursement = (item: any) =>
      String(item?.source || "").toLowerCase().startsWith(HIRE_HSD_REIMBURSEMENT_PREFIX);
    const hasPrintedDieselLineNext = (item: any, index: number) => {
      const next = bill.items[index + 1];
      return !!next && isPrintedDieselReimbursement(next) &&
        Number(next.equipmentId) === Number(item.equipmentId) &&
        String(next.date || "").slice(0, 10) === String(item.date || "").slice(0, 10);
    };

    const renderPrintRow = (item: any, i: number) => {
      const badge = parseSiteBadge(item);
      const siteHtml = badge ? `<div style="font-size:10px;color:#555;font-style:italic;margin-top:2px;">${escHtml(badge.label)}</div>` : "";
      return `
      <tr class="${i % 2 === 0 ? "even" : "odd"}${hasPrintedDieselLineNext(item, i) ? " hire-diesel-pair-first" : ""}">
        <td style="text-align:center">${i + 1}</td>
        <td>${escHtml(formatDate(item.date))}</td>
        <td style="text-align:center">${item.category ? escHtml(getCategoryLabel(item.category).toUpperCase()) : "-"}</td>
        <td>${escHtml(item.description)}${siteHtml}</td>
        ${hasSuppliedOrTransporter ? `<td>${item.suppliedTo ? escHtml(displayName(item.suppliedTo)) : "—"}</td><td>${item.transporter ? escHtml(displayName(item.transporter)) : "—"}</td>` : ""}
        <td style="text-align:center">${formatQty(item.qty)}</td>
        <td style="text-align:center">${item.unit || ""}</td>
        ${hasLeadDistance ? `<td style="text-align:center">${item.leadDistance ? `${formatQty(item.leadDistance)} (RT: ${formatQty(item.leadDistance * 2)})` : "-"}</td>` : ""}
        <td style="text-align:right">${formatCurrency(item.rate)}</td>
        <td style="text-align:right">${formatCurrency(item.amount)}</td>
      </tr>
    `;
    };

    let rows = "";
    if (hasSavedHireTable) {
      let number = 0;
      const printDateLabel = (date: string) => {
        return escHtml(formatDate(date));
      };
      const printHireLine = (entry: any) => {
        const item = entry.item;
        const trips = Number(entry.tripCount || 0);
        const description = savedHireDisplayDescription(bill, item, trips);
        const site = parseSiteBadge(item)?.label || item.siteName || "";
        return `<tr class="hire-row">
          <td style="text-align:center">${++number}</td>
          <td>${escHtml(formatDate(item.date))}</td>
          <td>${escHtml(site)}</td>
          <td>${escHtml(description)}</td>
          <td style="text-align:right">${formatQty(item.qty)}</td>
          <td>${escHtml(item.unit || "")}</td>
          <td style="text-align:right">${formatCurrency(item.rate)}</td>
          <td style="text-align:right">${formatCurrency(item.amount)}</td>
          <td></td>
          <td style="text-align:right">${entry.pairedDiesel ? "" : formatCurrency(item.amount)}</td>
        </tr>${entry.pairedDiesel ? (() => {
          const diesel = entry.pairedDiesel;
          const pairTotal = (Number(item.amount) || 0) + (Number(diesel.amount) || 0);
          return `<tr class="hire-diesel-row">
            <td></td><td></td><td></td>
            <td style="padding-left:18px">${escHtml(diesel.description || "Diesel reimbursement")}</td>
            <td style="text-align:right">${Number(diesel.qty || 0).toFixed(2)}</td>
            <td>${escHtml(diesel.unit || "L")}</td>
            <td style="text-align:right">${formatCurrency(diesel.rate)}</td>
            <td></td>
            <td style="text-align:right">${formatCurrency(diesel.amount)}</td>
            <td style="text-align:right">${formatCurrency(pairTotal)}</td>
          </tr>`;
        })() : ""}`;
      };
      const printOrdinaryLine = (entry: any) => {
        const item = entry.item;
        if (String(item.source || "").startsWith(SAVED_HIRE_DIESEL_PREFIX)) {
          return `<tr class="hire-diesel-row">
            <td></td><td>${escHtml(formatDate(item.date))}</td><td>${escHtml(parseSiteBadge(item)?.label || item.siteName || "")}</td>
            <td>${escHtml(item.description || "Diesel reimbursement")}</td>
            <td style="text-align:right">${Number(item.qty || 0).toFixed(2)}</td><td>${escHtml(item.unit || "L")}</td>
            <td style="text-align:right">${formatCurrency(item.rate)}</td><td></td>
            <td style="text-align:right">${formatCurrency(item.amount)}</td><td style="text-align:right">${formatCurrency(item.amount)}</td>
          </tr>`;
        }
        return `<tr>
          <td style="text-align:center">${++number}</td><td>${escHtml(formatDate(item.date))}</td>
          <td>${escHtml(parseSiteBadge(item)?.label || item.siteName || "")}</td>
          <td>${escHtml(item.description || "")}</td>
          <td style="text-align:right">${formatQty(item.qty)}</td><td>${escHtml(item.unit || "")}</td>
          <td style="text-align:right">${formatCurrency(item.rate)}</td><td></td><td></td>
          <td style="text-align:right">${formatCurrency(item.amount)}</td>
        </tr>`;
      };
      rows = savedHireGroups.map(group => {
        const itemRows = group.rows.map((entry: any) =>
          isSavedHireLine(bill, entry.item)
            ? printHireLine(entry) : printOrdinaryLine(entry)).join("");
        return `<tr class="cat-header"><td colspan="10">${printDateLabel(group.date)} · ${group.hireCount} items</td></tr>
          ${itemRows}
          <tr class="summary-row"><td colspan="7" style="text-align:right">Sub-total ${printDateLabel(group.date)}</td>
            <td style="text-align:right">Rs. ${formatCurrency(group.hireAmount)}</td>
            <td style="text-align:right">Rs. ${formatCurrency(group.dieselAmount)}</td>
            <td style="text-align:right">Rs. ${formatCurrency(group.total)}</td></tr>`;
      }).join("");
    } else if (shouldGroup) {
      for (const cat of printCategories) {
        const catItems = bill.items.filter((it: any) => it.category === cat).map((item: any, origIdx: number) => ({
          item, origIdx: bill.items.indexOf(item)
        }));
        if (catItems.length === 0) continue;
        const catTotal = catItems.reduce((sum: number, { item }: any) => sum + (item.amount || 0), 0);
        const catGstRate = cat === "equipment" ? (bill as any).gstRateEquipment : cat === "material" ? (bill as any).gstRateMaterial : cat === "transport" ? (bill as any).gstRateTransport : cat === "labour" ? (bill as any).gstRateLabour : 0;
        const catGstAmt = catGstRate ? catTotal * catGstRate / 100 : 0;
        rows += `<tr class="cat-header"><td colspan="${colCount}" style="background:#f0f0f0;font-weight:bold;font-size:12px;text-transform:uppercase;letter-spacing:1px;padding:8px;">${printCatLabels[cat]} (${catItems.length} items)</td></tr>`;
        rows += catItems.map(({ item, origIdx }: any) => renderPrintRow(item, origIdx)).join("");
        rows += `<tr class="summary-row"><td colspan="${labelColCount}" style="text-align:right">${printCatLabels[cat]} Sub-total</td><td style="text-align:right">Rs. ${formatCurrency(catTotal)}</td></tr>`;
        if (cat === "labour") {
          let siteAmt = 0, plantAmt = 0;
          for (const { item } of catItems as any[]) {
            const src = getLabourSource(item);
            if (src === "site") siteAmt += item.amount || 0;
            else if (src === "plant") plantAmt += item.amount || 0;
          }
          if (siteAmt > 0 && plantAmt > 0) {
            rows += `<tr class="summary-row"><td colspan="${colCount}" style="text-align:right;font-weight:normal;font-style:italic;font-size:11px;color:#444;">of which DPR Site: Rs. ${formatCurrency(siteAmt)} &nbsp;·&nbsp; Plant Shift: Rs. ${formatCurrency(plantAmt)}</td></tr>`;
          }
        }
        if (catGstRate > 0) {
          rows += `<tr class="summary-row"><td colspan="${labelColCount}" style="text-align:right;color:#15803d;">GST ON ${printCatLabels[cat]} @ ${catGstRate}%</td><td style="text-align:right;color:#15803d;">+ Rs. ${formatCurrency(catGstAmt)}</td></tr>`;
        }
      }
    } else {
      rows = bill.items.map((item: any, i: number) => renderPrintRow(item, i)).join("");
      const onlyLabour = bill.items.length > 0 && bill.items.every((it: any) => (it.category || "other") === "labour");
      if (onlyLabour) {
        let siteAmt = 0, plantAmt = 0;
        for (const item of bill.items as any[]) {
          const src = getLabourSource(item);
          if (src === "site") siteAmt += item.amount || 0;
          else if (src === "plant") plantAmt += item.amount || 0;
        }
        if (siteAmt > 0 && plantAmt > 0) {
          rows += `<tr class="summary-row"><td colspan="${colCount}" style="text-align:right;font-weight:normal;font-style:italic;font-size:11px;color:#444;">of which DPR Site: Rs. ${formatCurrency(siteAmt)} &nbsp;·&nbsp; Plant Shift: Rs. ${formatCurrency(plantAmt)}</td></tr>`;
        }
      }
    }

    const totalQty = bill.items.reduce((s: number, it: any) => s + (it.qty || 0), 0);
    const totalItems = bill.items.length;
    const savedHireTotal = savedHireGroups.reduce((sum, group) => sum + group.total, 0);
    const savedHireWorkTotal = savedHireGroups.reduce((sum, group) => sum + group.hireAmount, 0);
    const savedHireDieselTotal = savedHireGroups.reduce((sum, group) => sum + group.dieselAmount, 0);

    const printAdjustmentsHtml = (() => {
      const pb = bill as any;
      const pCatSubs: Record<string, number> = {};
      bill.items.forEach((it: any) => { const c = it.category || "other"; pCatSubs[c] = (pCatSubs[c] || 0) + (it.amount || 0); });
      const pGstEq = pb.gstRateEquipment ? (pCatSubs["equipment"] || 0) * pb.gstRateEquipment / 100 : 0;
      const pGstMat = pb.gstRateMaterial ? (pCatSubs["material"] || 0) * pb.gstRateMaterial / 100 : 0;
      const pGstTr = pb.gstRateTransport ? (pCatSubs["transport"] || 0) * pb.gstRateTransport / 100 : 0;
      const pGstLab = pb.gstRateLabour ? (pCatSubs["labour"] || 0) * pb.gstRateLabour / 100 : 0;
      const pIsAllType = bill.billType?.toLowerCase() === "all";
      const pUsePerGroupGst = pIsAllType || shouldGroup;
      const pSingleGstRate = !pUsePerGroupGst
        ? (bill.billType?.toLowerCase() === "equipment" ? pb.gstRateEquipment
          : bill.billType?.toLowerCase() === "material" ? pb.gstRateMaterial
          : bill.billType?.toLowerCase() === "transport" ? pb.gstRateTransport
          : bill.billType?.toLowerCase() === "labour" ? pb.gstRateLabour : 0) || 0
        : 0;
      const pSingleGstAmt = pSingleGstRate ? (bill.totalAmount || 0) * pSingleGstRate / 100 : 0;
      const pTotalGst = pUsePerGroupGst ? pGstEq + pGstMat + pGstTr + pGstLab : pSingleGstAmt;
      const pAdvAmt = pb.adjustmentAmount || 0;
      const pAdvLabel = pb.adjustmentLabel || "ADVANCE DEDUCTION";
      const pAdditionalAdjustments = billAdditionalAdjustments(pb);
      const pAdditionalTotal = pAdditionalAdjustments.reduce((sum, adjustment) => sum + (Number(adjustment.amount) || 0), 0);
      const pTdsR = pb.tdsRate || 0;
      const pTdsAmt = pTdsR ? (bill.totalAmount || 0) * pTdsR / 100 : 0;
      const pHasAny = pTotalGst !== 0 || pAdvAmt !== 0 || pAdditionalAdjustments.length > 0 || pTdsAmt !== 0;
      if (!pHasAny) return "";
      const pNetTotal = (bill.totalAmount || 0) + pTotalGst + pAdvAmt + pAdditionalTotal - pTdsAmt;
      let adjRows = "";
      if (!pUsePerGroupGst && pSingleGstRate > 0) {
        adjRows += `<tr class="summary-row"><td colspan="${labelColCount}" style="text-align:right;color:#15803d;">GST @ ${pSingleGstRate}%</td><td colspan="${printValueColSpan}" style="text-align:right;color:#15803d;">+ Rs. ${formatCurrency(pSingleGstAmt)}</td></tr>`;
      }
      if (pUsePerGroupGst && pTotalGst > 0) {
        adjRows += `<tr class="summary-row"><td colspan="${labelColCount}" style="text-align:right;color:#15803d;">TOTAL GST</td><td colspan="${printValueColSpan}" style="text-align:right;color:#15803d;">+ Rs. ${formatCurrency(pTotalGst)}</td></tr>`;
      }
      if (pAdvAmt !== 0) {
        adjRows += `<tr class="summary-row"><td colspan="${labelColCount}" style="text-align:right">${escHtml(pAdvLabel)}</td><td colspan="${printValueColSpan}" style="text-align:right">Rs. ${formatCurrency(pAdvAmt)}</td></tr>`;
      }
      pAdditionalAdjustments.forEach((adjustment, index) => {
        const label = adjustment.label || "ADDITIONAL DEDUCTION / CREDIT";
        adjRows += `<tr class="summary-row" data-additional-adjustment="${index}"><td colspan="${labelColCount}" style="text-align:right">${escHtml(label)}</td><td colspan="${printValueColSpan}" style="text-align:right">Rs. ${formatCurrency(adjustment.amount)}</td></tr>`;
      });
      if (pTdsAmt > 0) {
        adjRows += `<tr class="summary-row"><td colspan="${labelColCount}" style="text-align:right;color:#dc2626;">IT TDS @ ${pTdsR}%</td><td colspan="${printValueColSpan}" style="text-align:right;color:#dc2626;">- Rs. ${formatCurrency(pTdsAmt)}</td></tr>`;
      }
      adjRows += `<tr class="total-row"><td colspan="${labelColCount}" style="text-align:right">NET TOTAL</td><td colspan="${printValueColSpan}" style="text-align:right">Rs. ${formatCurrency(pNetTotal)}</td></tr>`;
      return adjRows;
    })();

    const printContent = `
      <!DOCTYPE html><html><head><title>Vendor Bill - ${bill.billNo}</title>
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: Arial, sans-serif; padding: 24px; color: #000; }
        .header { text-align: center; margin-bottom: 16px; border-bottom: 3px solid #d97706; padding-bottom: 12px; }
        .header img { height: 50px; margin-bottom: 5px; }
        .header h1 { font-size: 22px; letter-spacing: 2px; margin-bottom: 4px; color: #000; }
        .header .subtitle { font-size: 14px; color: #333; text-transform: uppercase; letter-spacing: 1px; }
        .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 16px; }
        .meta-grid .item { padding: 4px 0; }
        .meta-grid .label { color: #333; text-transform: uppercase; font-size: 10px; letter-spacing: 0.5px; font-weight: bold; }
        .meta-grid .value { font-weight: bold; font-size: 13px; color: #000; }
        .status-badge { display: inline-block; padding: 2px 10px; border-radius: 4px; font-size: 11px; font-weight: bold; text-transform: uppercase; background: #d97706; color: white; }
        table { width: 100%; border-collapse: collapse; margin-top: 12px; }
        th, td { border: 1px solid #999; padding: 6px 8px; text-align: left; font-size: 12px; color: #000; }
        tr.hire-diesel-pair-first td { border-bottom: 0; }
        tr.hire-diesel-row td { border-top: 0; }
        .hire-date-header td { background: #f0f0f0; font-weight: bold; font-size: 12px; letter-spacing: 0.5px; padding: 8px; }
        th { background: #d97706; color: white; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; }
        tr.odd { background: #f9f9f9; }
        .cat-header td { border-left: 4px solid #d97706; }
        .summary-row td { font-weight: bold; font-size: 12px; background: #f5f5f5; color: #000; border-color: #999; }
        .total-row { background: #d97706 !important; }
        .total-row td { color: white; font-weight: bold; font-size: 13px; border-color: #b45309; }
        .notes { margin-top: 16px; padding: 10px 14px; background: #fffbeb; border-left: 3px solid #d97706; font-size: 12px; color: #000; }
        .notes strong { font-size: 11px; text-transform: uppercase; color: #92400e; }
        .signatures { margin-top: 60px; display: flex; justify-content: space-between; align-items: flex-start; page-break-inside: avoid; }
        .sig-block { width: 220px; text-align: center; }
        .sig-block.vendor { margin-top: 30px; }
        .sig-line { border-top: 1px solid #000; margin-top: 50px; padding-top: 6px; font-size: 11px; color: #000; }
        .sig-label { font-size: 11px; font-weight: bold; color: #000; }
        .footer { margin-top: 30px; font-size: 10px; color: #555; text-align: center; border-top: 1px solid #ccc; padding-top: 8px; }
        @media print { body { padding: 12px; } .signatures { page-break-inside: avoid; } }
      </style></head><body>
      <div class="header">
        <img src="${window.location.origin}/${logoFile}" style="height: 50px; margin-bottom: 6px;" onerror="this.style.display='none'" />
        <h1>${companyName.toUpperCase()}</h1>
        <div class="subtitle">Vendor Bill</div>
      </div>
      <div class="meta-grid">
        <div class="item"><div class="label">Bill Number</div><div class="value">${escHtml(bill.billNo)}</div></div>
        <div class="item"><div class="label">Bill Date</div><div class="value">${escHtml(formatDate(bill.billDate))}</div></div>
        <div class="item"><div class="label">Vendor</div><div class="value">${escHtml(bill.vendorName)}</div></div>
        <div class="item"><div class="label">Bill Type</div><div class="value">${escHtml(savedBillContentsTypeLabel(bill))}</div></div>
        ${bill.periodFrom && bill.periodTo ? `<div class="item"><div class="label">Period</div><div class="value">${escHtml(formatDate(bill.periodFrom))} to ${escHtml(formatDate(bill.periodTo))}</div></div>` : ""}
        <div class="item"><div class="label">Status</div><div class="value"><span class="status-badge">${escHtml(bill.status.toUpperCase())}</span></div></div>
      </div>
      <table><thead><tr>${hasSavedHireTable
        ? "<th>#</th><th>Date</th><th>Site</th><th>Description</th><th>Qty</th><th>Unit</th><th style='text-align:right'>Rate ₹</th><th style='text-align:right'>Hire ₹</th><th style='text-align:right'>Diesel ₹</th><th style='text-align:right'>Total ₹</th>"
        : `<th>#</th><th>Date</th><th>Type</th><th>Description</th>${hasSuppliedOrTransporter ? "<th>Supplied To</th><th>Transporter</th>" : ""}<th>Qty</th><th>Unit</th>${hasLeadDistance ? "<th>Lead (KM)</th>" : ""}<th style="text-align:right">Rate (₹)</th><th style="text-align:right">Amount (₹)</th>`}</tr></thead>
      <tbody>${rows}</tbody>
      <tfoot>
        ${hasSavedHireTable
          ? `<tr class="summary-row"><td colspan="9" style="text-align:right">Total hire / work</td><td style="text-align:right">Rs. ${formatCurrency(savedHireWorkTotal)}</td></tr>
             <tr class="summary-row"><td colspan="9" style="text-align:right">Total diesel</td><td style="text-align:right">Rs. ${formatCurrency(savedHireDieselTotal)}</td></tr>
             <tr class="total-row"><td colspan="9" style="text-align:right">Gross</td><td style="text-align:right">Rs. ${formatCurrency(savedHireTotal)}</td></tr>`
          : `<tr class="summary-row"><td colspan="${(hasLeadDistance ? 5 : 4) + (hasSuppliedOrTransporter ? 2 : 0)}" style="text-align:right">TOTAL ITEMS: ${totalItems}</td><td style="text-align:center">${formatQty(totalQty)}</td><td colspan="${hasLeadDistance ? 4 : 3}"></td></tr>
        <tr class="total-row"><td colspan="${labelColCount}" style="text-align:right">TOTAL AMOUNT</td><td style="text-align:right">Rs. ${formatCurrency(bill.totalAmount)}</td></tr>`}
        ${hasSavedHireTable ? "" : printAdjustmentsHtml}
      </tfoot>
      </table>
      ${hasSavedHireTable && printAdjustmentsHtml
        ? `<table class="adjustments-table"><thead><tr><th colspan="10" style="text-align:left">Adjustments</th></tr></thead><tbody>${printAdjustmentsHtml}</tbody></table>` : ""}
      ${bill.notes ? `<div class="notes"><strong>Notes / Remarks:</strong><br/>${escHtml(bill.notes)}</div>` : ""}
      <div class="signatures">
        <div class="sig-block vendor">
          <div class="sig-label">Vendor Acknowledgement</div>
          <div class="sig-line">${escHtml(bill.vendorName)}</div>
        </div>
        <div class="sig-block">
          <div class="sig-label">For ${companyName.toUpperCase()}</div>
          <div class="sig-line">Authorized Signatory</div>
        </div>
      </div>
      <div class="footer">Generated on ${new Date().toLocaleString("en-IN")} | ${companyName.toUpperCase()}</div>
      <script>window.onload=function(){setTimeout(function(){window.print();},300);}</script>
      </body></html>
    `;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'absolute';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = 'none';
    iframe.style.left = '-9999px';

    document.body.appendChild(iframe);
    iframe.srcdoc = printContent;
    setTimeout(() => { if (iframe.parentNode) iframe.parentNode.removeChild(iframe); }, 30000);
  };

  const renderStatusSteps = (currentStatus: string, meta?: {
    createdAt?: string | Date | null;
    authorName?: string | null;
    verifiedAt?: string | null;
    verifiedBy?: string | null;
    approvedAt?: string | null;
    approvedBy?: string | null;
    paidAt?: string | null;
    paymentRecordedBy?: string | null;
    paymentAccountKey?: string | null;
  }) => {
    const currentIdx = STATUS_ORDER.indexOf(currentStatus as any);
    const stepMeta: Record<string, { timestamp?: string | null; actor?: string | null }> = {
      draft: {
        timestamp: formatTimestamp(meta?.createdAt),
        actor: formatPersonName(meta?.authorName),
      },
      verified: { timestamp: formatTimestamp(meta?.verifiedAt), actor: formatPersonName(meta?.verifiedBy) },
      approved: { timestamp: formatTimestamp(meta?.approvedAt), actor: formatPersonName(meta?.approvedBy) },
      // 06M-F §7A: show who marked it paid, same as verified/approved actors.
      paid: { timestamp: formatTimestamp(meta?.paidAt), actor: formatPersonName(meta?.paymentRecordedBy) },
    };
    return (
      <div className="flex items-start gap-1 flex-wrap" data-testid="status-steps">
        {STATUS_ORDER.map((step, idx) => {
          const isDone = idx < currentIdx;
          const isActive = idx === currentIdx;
          const sm = stepMeta[step];
          return (
            <div key={step} className="flex items-start gap-1">
              {idx > 0 && <ArrowRight className="w-3 h-3 text-muted-foreground mt-1.5" />}
              <div className="flex flex-col items-center gap-0.5">
                <Badge
                  variant={isDone ? "default" : isActive ? "secondary" : "outline"}
                  className={`text-sm uppercase ${isDone ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 no-default-hover-elevate no-default-active-elevate" : ""}`}
                  data-testid={`status-step-${step}`}
                >
                  {isDone && <Check className="w-3 h-3 mr-1" />}
                  {isActive && <Circle className="w-2 h-2 mr-1 fill-current" />}
                  {step}
                </Badge>
                {(isDone || isActive) && (sm.timestamp || sm.actor) && (
                  <div className="flex flex-col items-center gap-0.5" data-testid={`status-step-meta-${step}`}>
                    {sm.timestamp && <span className="text-[12px] text-muted-foreground whitespace-nowrap leading-tight">{sm.timestamp}</span>}
                    {sm.actor && <span className="text-[12px] font-medium text-muted-foreground whitespace-nowrap leading-tight">{sm.actor}</span>}
                  </div>
                )}
                {step === "paid" && (isDone || isActive) && <VendorBillPaidAccount paymentAccountKey={meta?.paymentAccountKey} />}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const monthlyVendorHsdRows = vendorHsdReimbursementRows.filter(({ equipment }) =>
    (
      String(equipment.hireBillingBasis || "").toLowerCase() === "monthly" ||
      hireGroups.some(group => Number(group.equipmentId) === Number(equipment.id) && group.basis === "monthly")
    ),
  );
  const nonMonthlyVendorHsdRows = vendorHsdReimbursementRows.filter(({ equipment }) =>
    pulledHireEquipmentIds.has(Number(equipment.id)) && !(
      String(equipment.hireBillingBasis || "").toLowerCase() === "monthly" ||
      hireGroups.some(group => Number(group.equipmentId) === Number(equipment.id) && group.basis === "monthly")
    ),
  );
  const renderVendorHsdReview = (rows: typeof vendorHsdReimbursementRows, hasPrimaryTestId: boolean) => rows.length > 0 && (
    <Card className="border-emerald-200 dark:border-emerald-900" data-testid={hasPrimaryTestId ? "vendor-hsd-reimbursement-card" : undefined}>
      <CardHeader className="py-3">
        <CardTitle className="flex items-center gap-2 text-sm uppercase tracking-wider">
          <Fuel className="h-4 w-4 text-emerald-700" />Vendor-filled HSD reimbursement
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 pt-0">
        <p className="text-xs text-muted-foreground">
          Expected diesel is priced using the latest same-day or earlier HSD purchase rate. This is a proposed bill item, not an HLC stock recovery; no amount is added until you accept or edit it.
        </p>
        {rows.map(({ equipment, key, suggestion, decision }) => {
          const vehicle = equipment.registrationNumber || equipment.name || `Equipment #${equipment.id}`;
          const resolved = resolveVendorHlcReimbursementDecision(suggestion, decision);
          const hasBillItem = vendorHsdReimbursementItems.some(item => Number(item.sourceId) === Number(equipment.id));
          const hasPersistedBillItem = lineItems.some(item =>
            isHireHsdReimbursementLine(item) && Number(item.equipmentId) === Number(equipment.id)
          );
          return (
            <div key={key} className="rounded-md border bg-background p-3 space-y-2" data-testid={`vendor-hsd-reimbursement-${equipment.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm">{vehicle}</strong>
                {(hasBillItem || hasPersistedBillItem) && <Badge variant="outline" className="text-xs">Added to bill</Badge>}
              </div>
              {suggestion.days.length === 0 && <p className="text-xs text-muted-foreground">No DPR or Plant usage entries in this bill period.</p>}
              <ul className="space-y-1 text-xs">
                {suggestion.days.map(day => (
                  <li key={day.date} className={day.noRun ? "text-muted-foreground" : ""} data-testid={`vendor-hsd-day-${equipment.id}-${day.date}`}>
                    {day.noRun
                      ? `No km recorded — ${day.date}, ${vehicle}`
                      : day.expectedDiesel == null
                        ? `${day.date} · Expected litres unavailable; check the recorded usage and norm.`
                        : day.expectedDiesel <= 0
                          ? `${day.date} · No diesel due at norm.`
                          : day.rate == null
                            ? `${day.date} · ${day.expectedDiesel.toFixed(2)} L · no HSD purchase rate on or before this date`
                            : `${day.date} · ${day.expectedDiesel.toFixed(2)} L × ₹${formatCurrency(day.rate)}/L (rate date ${day.rateDate}) = ₹${formatCurrency(day.amount || 0)}`}
                  </li>
                ))}
              </ul>
              <p className="text-xs font-medium">
                Expected: {suggestion.expectedDiesel.toFixed(2)} L · Suggested reimbursement: ₹{formatCurrency(suggestion.suggestedAmount)}
              </p>
              {decision?.decision === "edit" && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <div><Label className="text-xs">Final reimbursement ₹</Label><Input type="number" min="0" step="0.01"
                    value={decision.finalAmount ?? ""}
                    onChange={event => setVendorHsdDecisions(previous => ({ ...previous, [key]: { ...decision, finalAmount: event.target.value === "" ? undefined : Number(event.target.value) } }))}
                    data-testid={`input-vendor-hsd-final-${equipment.id}`} /></div>
                  <div><Label className="text-xs">Reason for edit</Label><Input value={decision.remarks || ""}
                    onChange={event => setVendorHsdDecisions(previous => ({ ...previous, [key]: { ...decision, remarks: event.target.value } }))}
                    data-testid={`input-vendor-hsd-reason-${equipment.id}`} /></div>
                </div>
              )}
              {resolved.error && decision?.decision === "edit" && (
                <p role="alert" className="text-xs text-destructive">{resolved.error}</p>
              )}
              {!hasPersistedBillItem && <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant={decision?.decision === "accept" ? "default" : "outline"}
                  disabled={!suggestion.canAccept}
                  onClick={() => setVendorHsdDecisions(previous => ({ ...previous, [key]: { decision: "accept" } }))}
                  data-testid={`button-vendor-hsd-accept-${equipment.id}`}>Accept suggested</Button>
                <Button type="button" size="sm" variant={decision?.decision === "edit" ? "default" : "outline"}
                  disabled={suggestion.expectedDiesel <= 0}
                  onClick={() => setVendorHsdDecisions(previous => ({ ...previous, [key]: { decision: "edit" } }))}
                  data-testid={`button-vendor-hsd-edit-${equipment.id}`}>Edit</Button>
                <Button type="button" size="sm" variant={decision?.decision === "ignore" || !decision ? "default" : "outline"}
                  onClick={() => setVendorHsdDecisions(previous => ({ ...previous, [key]: { decision: "ignore" } }))}
                  data-testid={`button-vendor-hsd-ignore-${equipment.id}`}>Ignore</Button>
              </div>}
              {hasPersistedBillItem && <p className="text-xs text-muted-foreground">An HSD reimbursement line is already on this bill. Remove that line before preparing a replacement.</p>}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );

  const draftHireModeGroups = (() => {
    const groups = new Map<string, { key: string; equipmentType: string; basis: HireBillingBasis; rows: typeof dailyHireDieselDetails }>();
    for (const row of dailyHireDieselDetails) {
      const equipmentType = hireEquipmentType(row.equipment);
      const key = `${equipmentType.toLowerCase()}|${row.group.basis}`;
      const current = groups.get(key) || { key, equipmentType, basis: row.group.basis, rows: [] };
      current.rows.push(row);
      groups.set(key, current);
    }
    return Array.from(groups.values()).sort((a, b) =>
      a.equipmentType.localeCompare(b.equipmentType) || a.basis.localeCompare(b.basis),
    );
  })();

  const currentDailyDieselActor = () =>
    normalizeVendorBillActorName(user?.fullName) || "Current user";
  const setDailyDieselIgnored = (row: (typeof dailyHireDieselDetails)[number], ignored: boolean) => {
    const at = new Date().toISOString();
    const actor = currentDailyDieselActor();
    setDailyDieselAudits(previous => ({
      ...previous,
      [row.key]: {
        ...previous[row.key],
        ignored,
        ...(ignored ? { ignoredBy: actor, ignoredAt: at } : { restoredBy: actor, restoredAt: at }),
      },
    }));
  };
  const beginDailyDieselEdit = (row: (typeof dailyHireDieselDetails)[number]) => {
    setDailyDieselEditDrafts(previous => ({
      ...previous,
      [row.key]: { usage: String(row.currentUsage), reason: "" },
    }));
    setDailyDieselEditErrors(previous => ({ ...previous, [row.key]: "" }));
  };
  const saveDailyDieselEdit = (row: (typeof dailyHireDieselDetails)[number]) => {
    const draft = dailyDieselEditDrafts[row.key];
    const usage = Number(draft?.usage);
    const reason = String(draft?.reason || "").trim();
    if (!draft || draft.usage.trim() === "" || !Number.isFinite(usage) || usage < 0) {
      setDailyDieselEditErrors(previous => ({ ...previous, [row.key]: `Enter a valid ${row.unitLabel} value.` }));
      return;
    }
    if (!reason) {
      setDailyDieselEditErrors(previous => ({ ...previous, [row.key]: "Enter a short reason." }));
      return;
    }
    if (!row.norm) {
      setDailyDieselEditErrors(previous => ({ ...previous, [row.key]: "The saved diesel norm is unavailable." }));
      return;
    }
    const previous = dailyDieselAudits[row.key] || {};
    setDailyDieselAudits(current => ({
      ...current,
      [row.key]: {
        ...previous,
        ignored: false,
        originalUsage: previous.originalUsage ?? row.originalUsage,
        editedUsage: roundHireMoney(usage),
        editReason: reason,
        editedBy: currentDailyDieselActor(),
        editedAt: new Date().toISOString(),
      },
    }));
    setDailyDieselEditDrafts(current => {
      const next = { ...current };
      delete next[row.key];
      return next;
    });
    setDailyDieselEditErrors(current => ({ ...current, [row.key]: "" }));
  };
  const exportDailyHireAnnexure = () => {
    if (dailyHireDieselDetails.length === 0) return;
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const billLabel = billNo.trim() || "Draft";
    const siteLabel = !selectedSiteId || selectedSiteId === "all"
      ? "All sites"
      : sites?.find(site => String(site.id) === selectedSiteId)?.name || "Site not recorded";
    doc.setFont("helvetica", "normal");
    doc.setFontSize(14);
    doc.text(companyShortName || companyName || "HLC", 10, 12);
    doc.setFontSize(9);
    doc.text(`Vendor: ${vendorName || "Not recorded"}`, 10, 18);
    doc.text(`Bill no: ${billLabel}`, 10, 23);
    doc.text(`Period: ${formatDate(periodFrom)} to ${formatDate(periodTo)}`, 10, 28);
    doc.text(`Site: ${siteLabel}`, 10, 33);
    let cursorY = 40;
    for (const mode of draftHireModeGroups) {
      const vehicles = Array.from(new Map(mode.rows.map(row =>
        [Number(row.equipment.id), mode.rows.filter(candidate => Number(candidate.equipment.id) === Number(row.equipment.id))],
      )).values());
      for (const vehicleRows of vehicles) {
        const first = vehicleRows[0];
        if (cursorY > 180) {
          doc.addPage();
          cursorY = 14;
        }
        doc.setFontSize(11);
        doc.text(`${mode.equipmentType} — ${mode.basis} hire`, 10, cursorY);
        cursorY += 5;
        doc.setFontSize(9);
        const vehicleLabel = first.equipment.registrationNumber || first.equipment.name || `Equipment #${first.equipment.id}`;
        doc.text(`Vehicle: ${vehicleLabel}`, 10, cursorY);
        cursorY += 5;
        const dieselLabel = first.dieselScope === "vendor_hlc_norm"
          ? "Vendor fills, HLC repays"
          : first.dieselScope === "hlc" ? "HLC fills" : "Vendor bears";
        doc.text(
          `Terms: ${first.group.basis} ₹${formatCurrency(first.group.rate)} · ${dieselLabel}` +
          (first.norm ? ` · ${formatHireMeasure(first.norm)} ${first.normUnit}` : ""),
          10, cursorY,
        );
        cursorY += 3;
        const sortedRows = [...vehicleRows].sort((a, b) => a.date.localeCompare(b.date));
        const tripsTotal = sortedRows.reduce((sum, row) => sum + row.trips, 0);
        const usageTotal = roundHireMoney(sortedRows.reduce((sum, row) => sum + row.currentUsage, 0));
        const litresTotal = roundHireMoney(sortedRows.reduce((sum, row) =>
          sum + (!row.audit.ignored ? Number(row.dieselLitres || 0) : 0), 0,
        ));
        const dieselTotal = roundHireMoney(sortedRows.reduce((sum, row) =>
          sum + (!row.audit.ignored ? Number(row.dieselAmount || 0) : 0), 0,
        ));
        const hireTotal = roundHireMoney(sortedRows.reduce((sum, row) => sum + row.hireAmount, 0));
        const dayTotal = roundHireMoney(sortedRows.reduce((sum, row) =>
          sum + (row.group.basis === "daily" ? Number(row.result.quantity || 0) : 0), 0,
        ));
        autoTable(doc, {
          startY: cursorY,
          theme: "grid",
          head: [["Date", "Day", "Trips", first.usesHours ? "Hours" : "Km", "Diesel reimbursement L", "₹/L", "Diesel reimbursement ₹", "Hire ₹", "Diesel reimbursement action"]],
          body: sortedRows.map(row => [
            formatDate(row.date),
            row.group.basis === "daily"
              ? (row.dailyDecision?.decision === "half_day" ? "Half" : row.dailyDecision?.decision === "exclude" ? "Excluded" : "Full")
              : "—",
            String(row.trips),
            formatHireMeasure(row.currentUsage),
            row.dieselLitres == null ? "—" : Number(row.dieselLitres).toFixed(2),
            row.rate == null ? "—" : formatCurrency(row.rate),
            row.audit.ignored ? "—" : row.dieselAmount == null ? "—" : formatCurrency(row.dieselAmount),
            formatCurrency(row.hireAmount),
            row.audit.ignored ? "Ignored" : row.audit.editedAt ? "Edited" : "",
          ]),
          foot: [[
            "TOTAL",
            dayTotal ? `${formatHireMeasure(dayTotal)} days` : "—",
            String(tripsTotal),
            formatHireMeasure(usageTotal),
            litresTotal.toFixed(2),
            "",
            formatCurrency(dieselTotal),
            formatCurrency(hireTotal),
            "",
          ]],
          styles: { font: "helvetica", fontSize: 8, textColor: 0, lineColor: 0, lineWidth: 0.1, cellPadding: 1.5 },
          headStyles: { fillColor: [255, 255, 255], textColor: 0, lineColor: 0, lineWidth: 0.15, fontStyle: "bold" },
          footStyles: { fillColor: [255, 255, 255], textColor: 0, lineColor: 0, lineWidth: 0.15, fontStyle: "bold" },
          alternateRowStyles: { fillColor: [255, 255, 255] },
          margin: { left: 10, right: 10 },
        });
        cursorY = Number((doc as any).lastAutoTable?.finalY || cursorY + 22) + 7;
      }
    }
    if (cursorY > 195) {
      doc.addPage();
      cursorY = 14;
    }
    doc.setFontSize(9);
    doc.text(`Annexure to bill ${billLabel}`, 10, cursorY);
    const safeVendor = (vendorName || "Vendor").replace(/[\\/:*?"<>|]+/g, "-").trim();
    const safeBill = billLabel.replace(/[\\/:*?"<>|]+/g, "-").trim();
    doc.save(`Annexure ${safeBill} - ${safeVendor}.pdf`);
  };

  if (view === "form") {
    return (
      <>
      {showDraftRateCards && <RateCards draftVendor={vendorName} onReturnToDraft={() => {
        setShowDraftRateCards(false);
        requestAnimationFrame(() => window.scrollTo(0, draftScrollRef.current));
      }} />}
      {/* Keep the complete editor subtree mounted, including child-local state,
          refs and unsaved inputs. No route change or dirty-guard bypass. */}
      <div className="max-w-5xl mx-auto space-y-4 p-4" hidden={showDraftRateCards}>
        <div className="flex items-center gap-4 flex-wrap">
          <Button variant="ghost" size="icon" onClick={() => { resetForm(); setView("list"); }} data-testid="button-back-form">
            <ChevronLeft className="w-5 h-5" />
          </Button>
          <h1 className="text-xl font-bold" data-testid="text-form-title">
            {editingBillId ? "EDIT VENDOR BILL" : "NEW VENDOR BILL"}
          </h1>
        </div>

        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">BILL DETAILS</CardTitle>
            <Badge variant="secondary" className="uppercase" data-testid="badge-status-draft">DRAFT</Badge>
            <WholeBillExportButtons canExport={canExport} position="header" getSnapshot={getCurrentFormSnapshot} />
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <Label className="text-sm">{isHistoricalHireEdit ? "Invoice date" : "Bill date"}</Label>
                <Input type="date" value={billDate} onChange={e => setBillDate(e.target.value)} data-testid="input-bill-date" />
              </div>
              <div>
                <Label className="text-sm">{isHistoricalHireEdit ? "Vendor invoice no." : "Bill number"}</Label>
                <Input value={billNo} onChange={e => setBillNo(e.target.value)} onBlur={e => setBillNo(e.target.value.toUpperCase())} placeholder="AUTO-GENERATED" className="uppercase" data-testid="input-bill-no" />
              </div>
              <div>
                <Label className="text-sm">Bill type</Label>
                  <Select value={billType} disabled={isHistoricalHireEdit} onValueChange={(val) => {
                  updateActivePullContext(val, vendorName, periodFrom, periodTo);
                  setBillType(val);
                  const newCat = (val === "transport" || val === "equipment" || val === "material" || val === "labour") ? val : "other";
                  const newUnit = val === "transport" ? "TRIP" : val === "labour" ? "HEAD-DAY" : undefined;
                  setLineItems(prev => prev.map(item => {
                    if (item.source === "manual") {
                      const updated = { ...item, category: newCat };
                      if (newUnit) updated.unit = newUnit;
                      if (newCat !== "transport") { updated.leadDistance = null; updated.transportPricing = null; }
                      updated.amount = calcAmount(updated);
                      return updated;
                    }
                    return item;
                  }));
                }}>
                  <SelectTrigger data-testid="select-bill-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BILL_TYPES.map(t => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <Label className="text-sm">Site</Label>
                <Select value={selectedSiteId} onValueChange={(value) => {
                  cancelActivePull();
                  const selectedName = sites.find(site => String(site.id) === value)?.name ?? null;
                  const previousScopeIsUnfiltered = !selectedSiteId || selectedSiteId === "all";
                  const nextScopeIsUnfiltered = value === "all";
                  const scopeChanged = selectedSiteId !== value &&
                    !(previousScopeIsUnfiltered && nextScopeIsUnfiltered);
                  setSelectedSiteId(value);
                  if (scopeChanged) setHireGroups(groups => groups.filter(group =>
                    group.basis === "monthly" || group.hireStatementId != null,
                  ));
                  setLineItems(items => items
                    .filter(item => !scopeChanged || !isGeneratedEvidenceLine(item.source))
                    .map(item => item.initialBlank && !item.siteName
                      ? { ...item, siteName: selectedName }
                      : item));
                }}>
                  <SelectTrigger data-testid="select-bill-site">
                  <SelectValue placeholder="SELECT SITE OR ALL SITES" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">ALL SITES</SelectItem>
                    {sites.map(site => <SelectItem key={site.id} value={String(site.id)} className="entity-name">{site.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              {editingBillId !== null && !selectedSiteId && (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-300" data-testid="text-site-answer-missing">
                  No site answer is recorded for this bill. Choose a site or ALL SITES to correct it; leaving this blank preserves the existing record.
                </p>
              )}
              </div>
              <div className="relative">
                <Label htmlFor="input-vendor-name" className="text-sm">Vendor / supplier name</Label>
                {editingBillId === null && (
                  <div className="mb-2">
                    <Label htmlFor="select-bill-vendor-master" className="text-xs text-muted-foreground">Vendor master (preferred)</Label>
                    <Select
                      value={matchingBillingIdentities.length === 1 ? String(matchingBillingIdentities[0].id) : "manual"}
                      onValueChange={value => {
                        const identity = billingIdentities.data?.find(item => String(item.id) === value);
                        if (identity) selectVendorOption(identity.name);
                      }}
                      disabled={billingIdentities.isLoading || billingIdentities.isError}
                    >
                      <SelectTrigger id="select-bill-vendor-master" data-testid="select-bill-vendor-master">
                        <SelectValue placeholder="Select a Vendor Master record" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="manual">Type a name or choose a saved suggestion</SelectItem>
                        {(billingIdentities.data || []).map(identity => (
                          <SelectItem key={identity.id} value={String(identity.id)} className="entity-name">{identity.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <Input
                  id="input-vendor-name"
                  ref={vendorInputRef}
                  role="combobox"
                  autoComplete="off"
                  aria-autocomplete="list"
                  aria-expanded={showVendorDropdown}
                  aria-controls={showVendorDropdown ? "vendor-name-options" : undefined}
                  aria-activedescendant={showVendorDropdown && vendorActiveIndex >= 0 ? `vendor-name-option-${vendorActiveIndex}` : undefined}
                  value={vendorEditing ? vendorSearch : (vendorName && isHireVendorDisplay ? selectedHireVendorLabel : vendorName) || vendorSearch}
                  disabled={isHistoricalHireEdit}
                  onChange={e => {
                    const v = e.target.value.toUpperCase();
                    setVendorSearch(v);
                    setVendorFilterSearch(v);
                    setVendorEditing(true);
                    vendorInputDirtyRef.current = true;
                    setShowVendorDropdown(true);
                    setVendorActiveIndex(-1);
                  }}
                  onFocus={() => {
                    const selectedText = vendorName && isHireVendorDisplay ? selectedHireVendorLabel : vendorName;
                    setVendorEditing(true);
                    setVendorSearch(selectedText || vendorSearch);
                    setVendorFilterSearch(vendorName ? "" : vendorSearch);
                    vendorInputDirtyRef.current = false;
                    setShowVendorDropdown(true);
                    setVendorActiveIndex(-1);
                  }}
                  onBlur={() => {
                    setTimeout(() => {
                      setShowVendorDropdown(false);
                      setVendorActiveIndex(-1);
                      setVendorEditing(false);
                    }, 200);
                    if (vendorInputDirtyRef.current) {
                      selectVendorOption(vendorSearch.trim());
                    } else {
                      setVendorSearch(vendorName);
                      setVendorFilterSearch(vendorName);
                    }
                  }}
                  onKeyDown={e => {
                    if (e.key === "Escape" && showVendorDropdown) {
                      e.preventDefault();
                      e.stopPropagation();
                      setShowVendorDropdown(false);
                      setVendorActiveIndex(-1);
                      if (vendorName) {
                        setVendorSearch(vendorName);
                        setVendorFilterSearch(vendorName);
                        setVendorEditing(false);
                        vendorInputDirtyRef.current = false;
                      }
                    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      setShowVendorDropdown(true);
                      setVendorActiveIndex(current => {
                        if (!filteredVendorNames.length) return -1;
                        if (e.key === "ArrowDown") return current < 0 ? 0 : (current + 1) % filteredVendorNames.length;
                        return current < 0 ? filteredVendorNames.length - 1 : (current - 1 + filteredVendorNames.length) % filteredVendorNames.length;
                      });
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                      const highlighted = filteredVendorNames[vendorActiveIndex];
                      if (showVendorDropdown && highlighted) {
                        selectVendorOption(highlighted);
                      } else if (vendorInputDirtyRef.current) {
                        selectVendorOption(vendorSearch.trim());
                      } else {
                        setShowVendorDropdown(false);
                        setVendorActiveIndex(-1);
                      }
                    }
                  }}
                  placeholder="SEARCH VENDOR..."
                  className="uppercase"
                  data-testid="input-vendor-name"
                />
                {editingBillId === null && vendorName && matchingBillingIdentities.length !== 1 && (
                  <div role="alert" className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                    <p className="font-medium">“{vendorName}” is not uniquely linked to the Vendor Master.</p>
                    <p className="mt-1 text-xs">Add it as an alias of an existing vendor or create a new vendor before saving.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => {
                        setAliasValue(vendorName);
                        setShowAliasDialog(true);
                      }}>Add as alias</Button>
                      <a className="inline-flex items-center rounded-md border px-3 py-1.5 text-xs font-medium" href="/masters/vendors" target="_blank" rel="noreferrer">
                        Create vendor
                      </a>
                    </div>
                  </div>
                )}
                {vendorEditing && vendorInputDirtyRef.current && (
                  <p role="status" className="mt-1 text-xs text-muted-foreground">
                    {vendorName
                      ? `Current selection: ${vendorName}. It stays selected until you choose a suggestion or accept this typed name.`
                      : "No vendor selected. Choose a suggestion or keep this typed name."}
                  </p>
                )}
                {showVendorDropdown && filteredVendorNames.length > 0 && (
                  <div ref={vendorDropdownRef} id="vendor-name-options" role="listbox" aria-labelledby="input-vendor-name" className="absolute z-50 top-full left-0 right-0 mt-1 max-h-48 overflow-y-auto bg-white dark:bg-zinc-900 border rounded-md shadow-lg" data-testid="vendor-dropdown">
                    {filteredVendorNames.map((name, index) => (
                      <button
                        key={name}
                        id={`vendor-name-option-${index}`}
                        type="button"
                        role="option"
                        aria-selected={vendorName === name}
                        data-index={index}
                        className={`w-full text-left px-3 py-2 text-sm hover:bg-amber-50 dark:hover:bg-amber-900/20 truncate ${vendorActiveIndex === index ? "bg-amber-50 dark:bg-amber-900/20" : ""}`}
                        onMouseDown={event => {
                          event.preventDefault();
                          selectVendorOption(name);
                        }}
                        data-testid={`vendor-option-${name}`}
                      >
                        {isHireVendorDisplay ? vendorBillingIdentityLabel(name, billingIdentities.data) : name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <Label className="text-sm">Period from</Label>
                <Input type="date" value={periodFrom} onChange={e => {
                  const value = e.target.value;
                   updateActivePullContext(billType, vendorName, value, periodTo);
                  setPeriodFrom(value);
                  if (isHistoricalHireEdit) {
                    setHireGroups(prev => prev.map(group => ({ ...group, periodFrom: value })));
                  }
                }} data-testid="input-period-from" />
              </div>
              <div>
                <Label className="text-sm">Period to</Label>
                <Input type="date" value={periodTo} onChange={e => {
                  const value = e.target.value;
                   updateActivePullContext(billType, vendorName, periodFrom, value);
                  setPeriodTo(value);
                  if (isHistoricalHireEdit) {
                    setHireGroups(prev => prev.map(group => ({ ...group, periodTo: value })));
                  }
                }} data-testid="input-period-to" />
              </div>
            </div>
             {discoveryPeriodReady && billType !== "other" && !vendorName && (
              <div className="border-t pt-4">
                <Button
                  variant="default"
                  className="w-full bg-amber-600 hover:bg-amber-700 text-white"
                  onClick={() => setShowVendorDiscovery(true)}
                  disabled={discoveryLoading}
                  data-testid="button-show-vendors"
                >
                  {discoveryLoading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Search className="w-4 h-4 mr-2" />}
                  SHOW AVAILABLE VENDORS
                </Button>
              </div>
            )}

            <div className="border-t pt-4">
              <p className="text-sm font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider mb-2">Bill Status</p>
              {renderStatusSteps("draft")}
            </div>
          </CardContent>
        </Card>

        {showVendorDiscovery && discoveryPeriodReady && billType !== "other" && (
          <Card data-testid="card-vendor-discovery">
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-base">AVAILABLE VENDORS</CardTitle>
              <Button variant="ghost" size="icon" onClick={() => setShowVendorDiscovery(false)} data-testid="button-close-discovery">
                <X className="w-4 h-4" />
              </Button>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-2 mb-3">
                <Label htmlFor="select-vendor-bill-status" className="text-sm whitespace-nowrap">Bill status:</Label>
                <Select value={vendorBillStatusFilter} onValueChange={setVendorBillStatusFilter}>
                  <SelectTrigger id="select-vendor-bill-status" data-testid="select-vendor-bill-status" className="w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    <SelectItem value="no_bill">No bill</SelectItem>
                    <SelectItem value="draft">Draft</SelectItem>
                    <SelectItem value="verified">Verified</SelectItem>
                    <SelectItem value="approved">Approved</SelectItem>
                    <SelectItem value="paid">Paid</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {discoveryLoading ? (
                <div className="flex items-center justify-center py-8 gap-2">
                  <Loader2 className="w-5 h-5 animate-spin text-amber-600" />
                  <span className="text-sm text-muted-foreground">Scanning records...</span>
                </div>
              ) : !discoveredVendors || discoveredVendors.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground text-sm" data-testid="text-no-vendors">
                  No records found for this type and period
                </div>
              ) : visibleDiscoveredVendors.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground text-sm" data-testid="text-no-vendors-match-status">
                  No vendors match this bill status
                </div>
              ) : (
                <div className="space-y-2">
                  {visibleDiscoveredVendors.map((vendor) => {
                    const existingBills = vendor.existingBills ?? (vendor.existingBill ? [vendor.existingBill] : []);
                    return (
                      <div
                        key={vendor.vendorName}
                        className="flex items-center justify-between gap-3 p-3 border rounded-md flex-wrap"
                        data-testid={`row-vendor-${vendor.vendorName}`}
                      >
                        <div className="flex flex-col gap-1 min-w-0 flex-1">
                          <span className="font-semibold text-sm truncate" data-testid={`text-vendor-name-${vendor.vendorName}`}>
                             <span className="entity-name">{isHireVendorDisplay ? vendorBillingIdentityLabel(vendor.vendorName, billingIdentities.data) : vendor.vendorName}</span>
                          </span>
                          <div className="flex items-center gap-2 flex-wrap">
                             <span className="text-sm text-muted-foreground" data-testid={`text-record-count-${vendor.vendorName}`}>
                              {`${vendor.recordCount || 0} record${vendor.recordCount !== 1 ? "s" : ""}`}
                             </span>
                            {(vendor.categories || []).map(cat => (
                              <Badge
                                key={cat}
                                variant="outline"
                                className={`text-[12px] ${getCategoryBadgeClass(cat)} no-default-hover-elevate no-default-active-elevate`}
                                data-testid={`badge-cat-${vendor.vendorName}-${cat}`}
                              >
                                {getCategoryLabel(cat)}
                              </Badge>
                            ))}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-2">
                          {existingBills.length > 0 ? (
                            existingBills.map(bill => (
                              <div key={bill.id} className="flex items-center justify-end gap-2 flex-wrap">
                                <Badge
                                  variant="outline"
                                  className={`text-sm uppercase ${getStatusBadgeClass(bill.status)} no-default-hover-elevate no-default-active-elevate`}
                                  data-testid={`badge-bill-status-${vendor.vendorName}-${bill.id}`}
                                >
                                  {bill.status} - {bill.billNo}
                                </Badge>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleEditExistingBill(bill.id)}
                                  data-testid={`button-edit-bill-${vendor.vendorName}-${bill.id}`}
                                >
                                  <Edit className="w-3 h-3 mr-1" />
                                  EDIT
                                </Button>
                              </div>
                            ))
                          ) : (
                            <span className="text-sm text-muted-foreground">NO BILL</span>
                          )}
                          <Button
                            variant={existingBills.length > 0 ? "outline" : "default"}
                            size="sm"
                            className={existingBills.length > 0 ? "h-8 px-2 text-xs" : undefined}
                            onClick={() => handleSelectDiscoveredVendor(vendor)}
                            data-testid={`button-select-vendor-${vendor.vendorName}`}
                          >
                            <PlusCircle className="w-3 h-3 mr-1" />
                            SELECT &amp; CREATE
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {hireActivitiesError && ["equipment", "all"].includes(billType) && (
          <p role="alert">Could not load equipment activity. <Button type="button" onClick={() => reloadHireActivities()}>Retry</Button></p>
        )}

        {/* The former equipment-only guard was
            isHistoricalHireEdit && billType === "equipment"; ALL bills with
            legacy hire statements must retain the same read-only evidence. */}
        {isHistoricalHireEdit && ["equipment", "all"].includes(billType) && (
          <Card className="border-orange-200 dark:border-orange-800" data-testid="equipment-hire-straight-form">
            <CardHeader className="py-3">
              <CardTitle className="flex items-center gap-2 text-sm uppercase tracking-wider"><Calculator className="h-4 w-4 text-orange-600" />Equipment Hire</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-0">
              {!vendorName || !periodFrom || !periodTo ? (
                <p className="rounded border border-dashed p-3 text-xs text-muted-foreground">Choose the vendor and bill period, then select one equipment item. Its stored hire terms will be prepared automatically.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                  <div>
                    <Label className="text-xs uppercase">Equipment</Label>
                    <Select value={selectedHireEquipmentId ? String(selectedHireEquipmentId) : ""} disabled>
                      <SelectTrigger data-testid="select-equipment-hire"><SelectValue placeholder={hireActivitiesLoading ? "Loading equipment…" : "Select equipment"} /></SelectTrigger>
                      <SelectContent>
                        {hireEquipment.map((equipment: any) => {
                          return <SelectItem key={equipment.id} value={String(equipment.id)}>{formatEquipmentOptionLabel(equipment)}</SelectItem>;
                        })}
                      </SelectContent>
                    </Select>
                    {!hireActivitiesLoading && !hireEquipment.length && <p className="mt-1 text-xs text-muted-foreground">No hired equipment is linked to this vendor for the selected period.</p>}
                  </div>
                  {hireGroups.length > 0 && !isHistoricalHireEdit && <Button type="button" variant="ghost" size="sm" onClick={() => {
                    contractorAdvanceSeedRef.current = "";
                    setHireGroups([]);
                  }} data-testid="button-clear-equipment-hire">Clear equipment</Button>}
                </div>
              )}
              {hireGroups.map((selection, index) => {
                const equipment = hireEquipmentFor(selection.equipmentId);
                const selectionTerms = calculationTermsForBill(selection, equipment || {});
                const result = hireCalculated[index]?.result;
                const equipmentPerformance = performanceForGroup(selection);
                const maintenance = maintenanceForGroup(selection);
                const hireExceptions = (result?.exceptions || []).filter((exception: any) =>
                  exception.exceptionType === "breakdown" || exception.exceptionType === "operator_unavailable");
                const operatorDates = Array.from(new Set(hireExceptions
                  .filter((exception: any) => exception.exceptionType === "operator_unavailable" && exception.suggestedDeductionAmount != null)
                  .map((exception: any) => exception.date).filter(Boolean)));
                const possibleAdjustmentOverlap = operatorDates.length > 0
                  ? additionalAdjustments.filter(adjustment => adjustment.label.trim() !== "" || Number(adjustment.amount) !== 0)
                  : [];
                const diesel = result?.diesel;
                const vendorDieselScope = String(selectionTerms.dieselResponsibility || "").toLowerCase() === "vendor";
                const recoveryAcceptUnavailable = diesel?.rateUnavailable ||
                  (!vendorDieselScope && diesel?.expectedDieselAvailable === false);
                const dailyRows = buildBillingDailyRows(
                  equipmentPerformance.data?.fleet.find(row => row.equipmentId === selection.equipmentId)?.dailyRows || [],
                  selection.periodFrom,
                  selection.periodTo,
                  maintenance,
                );
                const projectSites = Array.from(new Set(dailyRows.map(row => row.performance?.projectSite).filter((value): value is string => !!value)));
                const adjustments = selection.adjustments || {};
                const hsdRecovery = Number(selection.dieselRecoveryFinalAmount || 0);
                const otherDebit = Number(adjustments.otherDebit || 0);
                const advanceAdjustment = Number(adjustments.advanceAdjustment || 0);
                const otherCredit = Number(adjustments.otherCredit || 0);
                 const financials = calculateEquipmentHireFinancialsLegacy({
                   grossHire: Number(result?.grossAmount || 0),
                   breakdownDeduction: Number(result?.deductionAmount || 0),
                   hsdRecovery, otherDebit, advanceAdjustment, otherCredit,
                   gstRate: gstRateEquipment, tdsRate, paid: 0,
                 });
                const exportData: EquipmentHireExportData = {
                  billNo, billDate, billStatus: editingBillId !== null ? editingBillStatus : "Draft",
                   companyName, companyShortName, logoFile,
                  vendorName, equipmentName: formatEquipmentOptionLabel(equipment || {}),
                  equipmentType: equipment?.equipmentType,
                  equipmentMasterReference: equipment?.registrationNumber || equipment?.equipmentNumber || selection.equipmentId,
                  projectSite: selection.projectSite,
                  periodFrom: selection.periodFrom, periodTo: selection.periodTo, hireBasis: HIRE_BASIS_LABELS[selection.basis],
                  rate: selection.rate, monthlyDivisorType: selection.monthlyDivisorType,
                  monthlyDivisor: selection.monthlyDivisor,
                  grossHire: Number(result?.grossAmount || 0), breakdownDeduction: Number(result?.deductionAmount || 0),
                  hsdRecovery, otherDebit, otherDebitReason: adjustments.otherDebitReason, advanceAdjustment,
                  hsdRecoveryReason: selection.dieselRecoveryRemarks,
                  advanceAdjustmentReason: adjustments.advanceAdjustmentReason,
                  advanceAdjustmentDate: adjustments.advanceAdjustmentDate,
                  otherCredit, otherCreditReason: adjustments.otherCreditReason,
                    gstRate: financials.gstRate, gstAmount: financials.gstAmount, taxableAmount: financials.taxableAmount,
                    taxBase: financials.taxBase,
                   invoiceTotal: financials.invoiceTotal, tdsRate: financials.tdsRate, tdsAmount: financials.tdsAmount,
                   netPayable: financials.netPayable, paid: financials.paid,
                   dieselResponsibility: equipment?.hireDieselResponsibility, consumptionNorm: equipment?.consumptionNorm,
                };
                renderedHireOutputs.current.set(calendarKey(selection), exportData);
                rememberCalendar(calendarKey(selection), {
                  equipmentName: exportData.equipmentName, periodFrom: selection.periodFrom, periodTo: selection.periodTo,
                  rows: dailyRows, dieselResponsibility: exportData.dieselResponsibility,
                  consumptionNorm: exportData.consumptionNorm,
                  unavailableReason: equipmentPerformance.isFetching ? "Loading daily equipment activity…" : undefined,
                });
                return <div key={selection.id} className="space-y-4 rounded border bg-muted/20 p-3">
                  <div className="grid gap-3 text-sm sm:grid-cols-4">
                    <div><p className="text-[10px] font-semibold uppercase text-muted-foreground">Hire Basis</p><p className="font-semibold">{HIRE_BASIS_LABELS[selection.basis]}</p></div>
                    <div><p className="text-[10px] font-semibold uppercase text-muted-foreground">Rate</p><p className="font-semibold">₹{formatCurrency(selection.rate)}</p></div>
                    <div><p className="text-[10px] font-semibold uppercase text-muted-foreground">Hire Period</p><p className="font-semibold">{formatDate(selection.periodFrom)} – {formatDate(selection.periodTo)}</p></div>
                    <div><p className="text-[10px] font-semibold uppercase text-muted-foreground">Gross Hire</p><p className="font-semibold text-orange-700">₹{formatCurrency(result?.grossAmount || 0)}</p></div>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="w-full sm:w-72"><Label className="text-[10px] uppercase">Project / Site (optional)</Label><Select value={selection.projectSite || "__all__"} onValueChange={value => patchHireGroup(selection.id, { projectSite: value === "__all__" ? undefined : value })}><SelectTrigger data-testid="select-equipment-hire-project"><SelectValue placeholder="All report sites" /></SelectTrigger><SelectContent><SelectItem value="__all__">All report sites</SelectItem>{projectSites.map(projectSite => <SelectItem key={projectSite} value={projectSite}>{projectSite}</SelectItem>)}</SelectContent></Select></div>
                    {selection.projectSite && <Button type="button" variant="ghost" size="sm" onClick={() => patchHireGroup(selection.id, { projectSite: undefined })}>Clear site</Button>}
                  </div>
                  <div className="rounded bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                    Master terms · {String(equipment?.hireDieselResponsibility || "").toLowerCase() === "vendor" ? "Fuel / Diesel: Contractor Scope" : `Diesel: ${String(equipment?.hireDieselResponsibility || "Not recorded")}`} · Breakdown deductions: {equipment?.hireBreakdownDeductionEnabled ? "Enabled" : "Not enabled"}
                  </div>
                  {billType === "equipment" ? (
                    <DraftEquipmentHireCalendar
                      onExportSnapshot={calendar => rememberCalendar(calendarKey(selection), calendar)}
                      equipmentId={selection.equipmentId}
                      equipmentName={formatEquipmentOptionLabel(equipment || {})}
                      periodFrom={selection.periodFrom}
                      periodTo={selection.periodTo}
                      maintenance={maintenance}
                      dieselResponsibility={equipment?.hireDieselResponsibility}
                      consumptionNorm={equipment?.consumptionNorm}
                      exceptionDecisions={selection.exceptionDecisions}
                      dieselRecoveryDecision={selection.dieselRecoveryDecision}
                      exportData={exportData}
                      canExport={canExport}
                      disabled={equipmentPerformance.isFetching}
                      mode="detail"
                    />
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => setShowEquipmentDailyActivity(true)} disabled={equipmentPerformance.isFetching} data-testid="button-view-daily-activity">{equipmentPerformance.isFetching ? "Loading daily activity…" : "View daily activity"}</Button>
                        {canExport && <Button type="button" variant="outline" size="sm" disabled={equipmentPerformance.isFetching} onClick={async () => exportEquipmentHireBill({
                          ...exportData,
                          logoDataUrl: exportData.logoDataUrl ?? (exportData.logoFile ? await loadPdfLogoDataUrl(exportData.logoFile) : null),
                        }, dailyRows, "pdf")} data-testid="button-export-equipment-hire-pdf">EXPORT PDF</Button>}
                        {canExport && <Button type="button" variant="outline" size="sm" disabled={equipmentPerformance.isFetching} onClick={() => exportEquipmentHireBill(exportData, dailyRows, "xlsx")} data-testid="button-export-equipment-hire-excel">EXPORT EXCEL</Button>}
                      </div>
                      <EquipmentHireDailyActivity open={showEquipmentDailyActivity} onOpenChange={setShowEquipmentDailyActivity} rows={dailyRows} dieselResponsibility={equipment?.hireDieselResponsibility} consumptionNorm={equipment?.consumptionNorm} />
                    </>
                  )}
                  {selection.basis === "trip" && <div className="space-y-2 border-t pt-3">
                    <div><p className="text-xs font-semibold uppercase tracking-wide">Trip Candidate Review</p><p className="text-xs text-muted-foreground">Confirm each recorded trip before it is billed. If you exclude or correct a trip count, enter the reason/reference.</p></div>
                    {activityForGroup(selection).filter(activity => activity.entryType === "trip_based").map((activity: any) => {
                      const current = selection.tripDecisions.find(decision => decision.source === activity.source && decision.sourceId === activity.sourceId);
                      const without = selection.tripDecisions.filter(decision => !(decision.source === activity.source && decision.sourceId === activity.sourceId));
                      const selected = current?.selected === true;
                      const recordedTrips = Number(activity.numberOfTrips || 0);
                      const operationalOnSameDay = (activity.source === "site_material_trip" || activity.source === "bulk_transport_trip") &&
                        hasIncludedOperationalTripOnSameDay(activityForGroup(selection), selection.tripDecisions, activity);
                      const update = (patch: Partial<HireGroup["tripDecisions"][number]>) => patchHireGroup(selection.id, {
                        tripDecisions: [...without, { ...current, source: activity.source, sourceId: activity.sourceId, selected: current?.selected ?? false, ...patch }],
                      });
                      return <div key={`${activity.source}:${activity.sourceId}`} className="grid gap-2 rounded border p-2 text-xs sm:grid-cols-[minmax(0,1fr)_88px_80px_110px_minmax(160px,1fr)] sm:items-end">
                        <label className="flex items-start gap-2"><input type="checkbox" checked={selected} onChange={event => update({ selected: event.target.checked })} data-testid={`checkbox-trip-candidate-${activity.sourceId}`} /><span><strong>{formatDate(activity.businessDate)} · {activity.description || "Recorded trip"}</strong><span className="block text-muted-foreground">Recorded: {recordedTrips} trip{recordedTrips === 1 ? "" : "s"} · {String(activity.source).replace(/_/g, " ")}</span><span className="block font-semibold">{current?.selected === true ? "Accepted for billing" : current?.selected === false ? "Explicitly excluded" : "Review required"}</span></span></label>
                        <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => update({ selected: false })} disabled={current?.selected === false}>Exclude</Button>
                        <div><Label className="text-[10px] uppercase">Recorded</Label><p className="h-9 pt-2 font-semibold">{recordedTrips}</p></div>
                        <div><Label className="text-[10px] uppercase">Billable trips</Label><Input type="number" min="0" step="1" value={current?.correctedTrips ?? ""} placeholder={String(recordedTrips)} disabled={!selected} onChange={event => update({ correctedTrips: event.target.value === "" ? undefined : Number(event.target.value) })} /></div>
                        <div><Label className="text-[10px] uppercase">Decision reason / reference</Label><Input value={current?.remarks || ""} placeholder={activity.source === "site_material_trip" || activity.source === "bulk_transport_trip" ? "Required for every decision" : selected ? "Required if corrected" : "Required if excluded"} onChange={event => update({ remarks: event.target.value.toUpperCase() })} />{operationalOnSameDay && <label className="mt-2 flex items-start gap-2 font-medium"><input type="checkbox" checked={current?.separateFromOperational === true} disabled={!selected} onChange={event => update({ separateFromOperational: event.target.checked })} data-testid={`checkbox-separate-trip-${activity.sourceId}`} /><span>Verified: this delivery is a separate trip from same-day operational usage</span></label>}</div>
                      </div>;
                    })}
                  </div>}
                  {hireExceptions.length > 0 && <div className="space-y-3 border-t pt-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide">Availability / Breakdown Exception Review</p>
                      <p className="text-xs text-muted-foreground">No amount is deducted unless a deduction decision is recorded. Idle · No Work Available and dates without recorded status remain deduction-free.</p>
                    </div>
                    {equipment?.hireBreakdownDeductionEnabled && hireExceptions.some((exception: any) => exception.exceptionType === "breakdown" && exception.downtimeHours != null) && <div className="flex flex-wrap items-center gap-2 text-xs"><span>Actual downtime divisor</span><Select value={selection.breakdownHoursPerDay ? String(selection.breakdownHoursPerDay) : ""} onValueChange={value => patchHireGroup(selection.id, { breakdownHoursPerDay: Number(value) })}><SelectTrigger className="h-8 w-48"><SelectValue placeholder="Choose 10–12 hours / day" /></SelectTrigger><SelectContent><SelectItem value="10">10 hours / day</SelectItem><SelectItem value="11">11 hours / day</SelectItem><SelectItem value="12">12 hours / day</SelectItem></SelectContent></Select><span className="text-muted-foreground">Required before actual downtime deduction.</span></div>}
                    {possibleAdjustmentOverlap.length > 0 && <div className="rounded border border-amber-400 bg-amber-50 p-3 text-xs text-amber-950" role="alert" data-testid={`operator-adjustment-warning-${selection.id}`}>
                      <strong>Possible double-counting:</strong> operator-unavailable suggestions for {operatorDates.map(formatDate).join(", ")} appear alongside these manual bill adjustments: {possibleAdjustmentOverlap.map(adjustment => `${adjustment.label || "Unlabelled adjustment"} (₹${formatCurrency(Number(adjustment.amount) || 0)})`).join("; ")}. Review both lines; neither has been suppressed.
                    </div>}
                    {hireExceptions.map((exception: any) => {
                      const sourceType = exception.sourceType as "usage" | "maintenance";
                      const exceptionType = exception.exceptionType as "breakdown" | "operator_unavailable";
                      const current = selection.exceptionDecisions.find((decision: any) =>
                        decision.sourceType === sourceType && decision.sourceId === exception.sourceId &&
                        decision.exceptionType === exceptionType && decision.date === exception.date);
                      const without = selection.exceptionDecisions.filter((decision: any) =>
                        !(decision.sourceType === sourceType && decision.sourceId === exception.sourceId &&
                          decision.exceptionType === exceptionType && decision.date === exception.date));
                      const setDecision = (decision: string, patch: Record<string, any> = {}) => patchHireGroup(selection.id, {
                        exceptionDecisions: [...without, {
                          ...current, sourceType, sourceId: exception.sourceId, exceptionType, date: exception.date, ...patch, decision,
                        }],
                      });
                      const isOperator = exceptionType === "operator_unavailable";
                      const choiceRequired = isOperator && !current?.decision;
                      const currentDecision = isOperator
                        ? current?.decision ?? "__review__"
                        : current?.decision ?? exception.decision ?? "none";
                      const duplicate = String(exception.remarks || "").startsWith("DUPLICATE BREAKDOWN SOURCE");
                      const relatedMaintenance = sourceType === "maintenance"
                        ? maintenance.find((row: any) => Number(row.sourceId) === Number(exception.sourceId))
                        : undefined;
                      const workings = exception.suggestionWorkings;
                      const unavailable = workings?.unavailableReason;
                      const sourceName = sourceType === "maintenance" ? "Maintenance log" : "Recorded DPR / Plant status";
                      return <div key={`${sourceType}:${exception.sourceId}:${exceptionType}:${exception.date}`} className="space-y-2 rounded border bg-white p-3 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong>{formatDate(exception.date)} · {isOperator ? "Operator / Driver Unavailable" : "Breakdown"}</strong>
                          <span className="rounded border px-2 py-0.5 text-[10px] text-slate-600">{sourceName}</span>
                          {relatedMaintenance?.downtimeHours != null && <span className="text-muted-foreground">{Number(relatedMaintenance.downtimeHours)} actual downtime hours{relatedMaintenance.fromTime || relatedMaintenance.toTime ? ` · ${relatedMaintenance.fromTime || "?"}–${relatedMaintenance.toTime || "?"}` : ""}</span>}
                        </div>
                        <p className="text-muted-foreground">{exception.description}</p>
                        {workings?.amount != null && <p className="rounded bg-slate-50 p-2" data-testid={`hire-exception-workings-${sourceType}-${exception.sourceId}`}>
                          <strong>Suggestion workings — {workings.date}:</strong>{" "}
                          {isOperator
                            ? workings.divisorLabel?.includes("no conversion")
                              ? `Agreed rate ₹${formatCurrency(workings.contractRate)} used directly; resulting amount ₹${formatCurrency(workings.amount)}.`
                              : `Day rate ₹${formatCurrency(workings.dayRate)} = contract rate ₹${formatCurrency(workings.contractRate)} ÷ ${workings.divisor} (${workings.divisorLabel}); suggested amount ₹${formatCurrency(workings.amount)}.`
                            : `${workings.rateCalculation}; day rate ₹${formatCurrency(workings.dayRate)} from contract rate ₹${formatCurrency(workings.contractRate)}; divisor ${workings.divisorLabel}; actual downtime ${workings.hours} hours; suggested amount ₹${formatCurrency(workings.amount)}.`}
                        </p>}
                        {unavailable && <p className="rounded bg-amber-50 p-2 text-amber-900">No amount suggested for {formatDate(exception.date)}. {unavailable} Choose no deduction or enter a manual amount; a half/full-day suggestion cannot be accepted.</p>}
                        {duplicate ? <p className="font-semibold text-amber-800">{exception.remarks} · No second deduction is applied.</p> : (
                          <div className="grid gap-2 sm:grid-cols-[minmax(170px,220px)_minmax(150px,1fr)_minmax(180px,1fr)] sm:items-end">
                            <Select value={currentDecision} onValueChange={value => setDecision(value)} disabled={exceptionType === "breakdown" && !equipment?.hireBreakdownDeductionEnabled}>
                              <SelectTrigger className="h-8"><SelectValue placeholder="Choose or confirm a decision" /></SelectTrigger>
                              <SelectContent>
                                {choiceRequired && <SelectItem value="__review__" disabled>Choose or confirm a decision</SelectItem>}
                                <SelectItem value="none">No deduction</SelectItem>
                                {isOperator ? <>
                                  <SelectItem value="half_day">Half day</SelectItem>
                                  <SelectItem value="full_day">Full day</SelectItem>
                                  <SelectItem value="manual">Manual amount</SelectItem>
                                </> : <>
                                  <SelectItem value="hours" disabled={sourceType !== "maintenance" || !selection.breakdownHoursPerDay || relatedMaintenance?.downtimeHours == null}>Actual downtime</SelectItem>
                                  <SelectItem value="half_day">Half day</SelectItem>
                                  <SelectItem value="full_day">Full day</SelectItem>
                                  <SelectItem value="manual">Manual amount</SelectItem>
                                </>}
                              </SelectContent>
                            </Select>
                            {choiceRequired && <p className="text-amber-800">No deduction is currently applied. Confirm “No deduction” or choose a deduction before saving.</p>}
                            {currentDecision === "manual" && <Input type="number" min="0" step="0.01" placeholder="Manual deduction ₹" value={current?.manualDeductionAmount ?? ""} onChange={event => setDecision("manual", { manualDeductionAmount: event.target.value === "" ? undefined : Number(event.target.value) })} />}
                            {currentDecision === "manual" && <Input placeholder="Reason / reference" value={current?.remarks || ""} onChange={event => setDecision("manual", { remarks: event.target.value.toUpperCase() })} />}
                            {currentDecision !== "manual" && exception.deductionAmount > 0 && <p className="font-semibold text-slate-700">Applied deduction: ₹{formatCurrency(exception.deductionAmount)}</p>}
                          </div>
                        )}
                      </div>;
                    })}
                  </div>}
                  <div className="space-y-3 border-t pt-3">
                    <p className="text-xs font-semibold uppercase tracking-wide">Adjustments / Recoveries</p>
                    {String(equipment?.hireDieselResponsibility || "").toLowerCase() === "hlc" && <div className="space-y-3 rounded border p-3 text-xs">
                      <strong>HSD supplied by {companyShortName}</strong>
                      <div className="grid gap-2 sm:grid-cols-5">
                        <div><span className="text-muted-foreground">Actual Diesel Consumed</span><strong className="block">{diesel?.actualDiesel == null ? "Tank Readings N/A" : `${Number(diesel.actualDiesel).toFixed(2)} L`}</strong></div>
                        <div><span className="text-muted-foreground">Expected Diesel</span><strong className="block">{diesel?.expectedDieselAvailable === false || diesel?.expectedDiesel == null ? "Tank Readings N/A" : `${Number(diesel.expectedDiesel).toFixed(2)} L`}</strong></div>
                        <div><span className="text-muted-foreground">Net Excess</span><strong className="block">{diesel?.expectedDieselAvailable === false ? "Tank Readings N/A" : `${Number(diesel?.suggestedExcess || 0).toFixed(2)} L`}</strong></div>
                        <div><span className="text-muted-foreground">Applicable HSD Rate</span><strong className="block">{diesel?.rateUnavailable ? "Rate unavailable" : diesel?.applicableRate == null ? "Rate unavailable" : `₹${formatCurrency(diesel.applicableRate)} / L`}</strong></div>
                        <div><span className="text-muted-foreground">Suggested HSD Recovery</span><strong className="block">{diesel?.expectedDieselAvailable === false ? "Tank Readings N/A" : diesel?.rateUnavailable ? "Rate unavailable" : `₹${formatCurrency(diesel?.suggestedRecoveryAmount || 0)}`}</strong></div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant={selection.dieselRecoveryDecision === "accept" ? "default" : "outline"} disabled={recoveryAcceptUnavailable || !diesel?.suggestedRecoveryAmount} onClick={() => patchHireGroup(selection.id, { dieselRecoveryDecision: "accept", dieselRecoveryFinalAmount: Number(diesel?.suggestedRecoveryAmount || 0) })}>Accept suggested</Button>
                        <Button type="button" size="sm" variant={selection.dieselRecoveryDecision === "edit" ? "default" : "outline"} onClick={() => patchHireGroup(selection.id, { dieselRecoveryDecision: "edit" })}>Edit</Button>
                        <Button type="button" size="sm" variant={selection.dieselRecoveryDecision === "ignore" || !selection.dieselRecoveryDecision ? "default" : "outline"} onClick={() => patchHireGroup(selection.id, { dieselRecoveryDecision: "ignore", dieselRecoveryFinalAmount: 0 })}>No recovery</Button>
                      </div>
                      {selection.dieselRecoveryDecision === "edit" && <div className="grid gap-2 sm:grid-cols-2"><div><Label className="text-[10px]">Final recovery ₹</Label><Input type="number" min="0" placeholder="Enter agreed ₹ amount" value={selection.dieselRecoveryFinalAmount ?? ""} onChange={event => patchHireGroup(selection.id, { dieselRecoveryFinalAmount: event.target.value === "" ? undefined : Number(event.target.value) })} /></div><div><Label className="text-[10px]">Reason / reference (required)</Label><Input value={selection.dieselRecoveryRemarks || ""} onChange={event => patchHireGroup(selection.id, { dieselRecoveryRemarks: event.target.value.toUpperCase() })} /></div></div>}
                    </div>}
                    {vendorDieselScope && renderVendorDieselRecoveryReview(selection, diesel, `vendor-diesel-recovery-${selection.id}`)}
                    <div className="grid gap-2 sm:grid-cols-3">
                      {[["Other Debit / Recovery", "otherDebit", "otherDebitReason"], ["Advance Adjustment", "advanceAdjustment", "advanceAdjustmentReason"], ["Other Credit", "otherCredit", "otherCreditReason"]].map(([label, amountKey, reasonKey]) => (
                        <div key={amountKey}>
                          <Label className="text-[10px] uppercase">{label} ₹</Label>
                          <Input type="number" min="0" step="0.01" value={(adjustments as any)[amountKey] ?? ""} onChange={event => patchHireGroup(selection.id, { adjustments: { ...adjustments, [amountKey]: event.target.value === "" ? undefined : Number(event.target.value) } })} />
                          <Input className="mt-1" placeholder="Reason / reference" value={(adjustments as any)[reasonKey] || ""} onChange={event => patchHireGroup(selection.id, { adjustments: { ...adjustments, [reasonKey]: event.target.value.toUpperCase() } })} />
                          {amountKey === "advanceAdjustment" && <>
                            <Label className="mt-2 block text-[10px] uppercase">Advance payment date</Label>
                            <Input
                              className="mt-1"
                              type="date"
                              aria-label="Advance payment date"
                              value={adjustments.advanceAdjustmentDate || ""}
                              onChange={event => patchHireGroup(selection.id, { adjustments: { ...adjustments, advanceAdjustmentDate: event.target.value || undefined } })}
                              data-testid="input-advance-adjustment-date"
                            />
                          </>}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="grid gap-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm dark:bg-amber-950/20 sm:grid-cols-2">
                    <div className="space-y-1">
                      {[["Gross Hire", financials.grossHire], ["− Breakdown Deduction", financials.breakdownDeduction], ...(String(selectionTerms.dieselResponsibility || "").toLowerCase() === "vendor_hlc_norm" ? [] : [["− HSD Recovery", financials.hsdRecovery]]), ["− Other Debit / Recovery", financials.otherDebit], ["− Advance Adjustment", financials.advanceAdjustment], ["+ Other Credit", financials.otherCredit], ["= Taxable / Bill Amount", financials.taxableAmount], [`+ GST @ ${financials.gstRate}%`, financials.gstAmount], ["= Invoice Total", financials.invoiceTotal], [`− TDS @ ${financials.tdsRate}%`, financials.tdsAmount], ["= NET PAYABLE", financials.netPayable], ["Paid", financials.paid], ["= BALANCE THIS BILL", financials.balanceThisBill]].map(([label, amount]) => <div key={String(label)} className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3"><span>{label}</span><strong className="text-right tabular-nums">₹{formatCurrency(Number(amount))}</strong></div>)}
                    </div>
                    <div className="space-y-3">
                      <div><Label className="text-[10px] uppercase">GST Rate %</Label><Input type="number" min="0" step="0.01" value={gstRateEquipment || ""} placeholder="0" onChange={event => setGstRateEquipment(Number(event.target.value) || 0)} data-testid="input-gst-equipment-rate" /></div>
                      <div><Label className="text-[10px] uppercase">TDS Rate %</Label><Input type="number" min="0" step="0.01" value={tdsRate || ""} placeholder="0" onChange={event => setTdsRate(Number(event.target.value) || 0)} data-testid="input-tds-rate" /></div>
                    </div>
                  </div>
                </div>;
              })}
            </CardContent>
          </Card>
        )}

        {!isHistoricalHireEdit && (nonMonthlyHireCardIssues.length > 0 || nonMonthlyHireBasisChoices.length > 0) && (
          <Card className="border-amber-300" data-testid="missing-hire-rate-card-warning">
            <CardHeader className="py-3"><CardTitle className="text-sm">Hire rate cards needed</CardTitle></CardHeader>
            <CardContent className="space-y-2 pt-0 text-sm">
              {nonMonthlyHireCardIssues.map((issue: any, index: number) => <p key={`${issue.id}-${issue.date || index}`}>{issue.message}</p>)}
              {nonMonthlyHireBasisChoices.map(choice => (
                <div key={choice.key} className="flex flex-wrap items-center gap-2" data-testid={`hire-basis-choice-${choice.id}-${choice.date}`}>
                  <Label className="text-sm">{choice.name} · {formatDate(choice.date)} basis</Label>
                  <Select value={hireBasisChoices[choice.key] || ""} onValueChange={value => setHireBasisChoices(previous => ({
                    ...previous,
                    [choice.key]: value as NonMonthlyHireBasis,
                  }))}>
                    <SelectTrigger className="h-8 w-36" data-testid={`select-hire-basis-${choice.id}-${choice.date}`}>
                      <SelectValue placeholder="Choose basis" />
                    </SelectTrigger>
                    <SelectContent>
                      {choice.choices.map(basis => (
                        <SelectItem key={basis} value={basis}>{basis[0].toUpperCase() + basis.slice(1)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">These hired equipment lines are not priced until a matching card is saved.</p>
              <Button type="button" size="sm" variant="outline" disabled={!featureCan("rate_cards", "add")}
                onClick={() => setShowDraftRateCards(true)} data-testid="button-add-missing-hire-rate-card">Add rate card</Button>
            </CardContent>
          </Card>
        )}
        {!isHistoricalHireEdit && (hireGroups.some(g => g.basis === "monthly") || monthlyHireExclusions.length > 0) && (
          <Card className="border-orange-200 dark:border-orange-800" data-testid="monthly-hire-auto-summary">
            <CardHeader className="py-3">
              <CardTitle className="flex items-center gap-2 text-sm uppercase tracking-wider"><Calculator className="h-4 w-4 text-orange-600" />Auto-generated monthly hire</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-0">
              <p className="text-xs text-muted-foreground">Monthly equipment is billed for its active hire-date overlap even with no DPR/Plant log. Only recorded breakdowns reduce the line; the server recalculates and freezes this evidence on save.</p>
              {monthlyHireExclusions.length > 0 && <div className="rounded border border-orange-200 bg-orange-50 p-3 text-xs dark:bg-orange-950/20" data-testid="monthly-hire-exclusions">
                <p className="font-semibold">Monthly equipment not auto-added</p>
                <ul className="mt-2 space-y-1">
                  {monthlyHireExclusions.map(item => <li key={item.id} data-testid={`monthly-hire-excluded-item-${item.id}`}>
                    <strong>{item.name}</strong>: {item.reason}
                  </li>)}
                </ul>
                <p className="mt-2 text-muted-foreground">These notices explain the current bill-period filter; they do not change Equipment Master or bill-seeding rules.</p>
              </div>}
              {hireGroups.filter(g => g.basis === "monthly").map((group) => {
                const equipment = hireEquipmentFor(group.equipmentId);
                const result = hireCalculated.find(c => c.group.id === group.id)?.result;
                const isMultiMonth = hireGroups.filter(candidate =>
                  candidate.equipmentId === group.equipmentId && candidate.basis === "monthly",
                ).length > 1;
                const monthlyTestSuffix = isMultiMonth ? `${group.equipmentId}-${group.periodFrom}` : String(group.equipmentId);
                const maintenance = maintenanceForGroup(group);
                const diesel = result?.diesel;
                const activeFrom = result?.billablePeriodFrom || group.periodFrom;
                const activeTo = result?.billablePeriodTo || group.periodTo;
                const reconciliationMonthKeys = calendarMonths(group.periodFrom, group.periodTo)
                  .map(month => month.key);
                const calendar = buildHireActivityDays(activeFrom, activeTo, activityForGroup(group), maintenance.map((row: any) => ({
                  id: row.sourceId, date: row.businessDate, eventType: row.eventType, description: row.description, downtimeHours: row.downtimeHours,
                })));
                 const adjustments = group.adjustments || {};
                 const hsdRecovery = Number(group.dieselRecoveryFinalAmount || 0);
                 const otherDebit = Number(adjustments.otherDebit || 0);
                 const advanceAdjustment = Number(adjustments.advanceAdjustment || 0);
                 const otherCredit = Number(adjustments.otherCredit || 0);
                  const usesGrossBreakdownTaxBase = !group.hireStatementId || group.hasFrozenTaxBase === true;
                  const calculateFinancials = usesGrossBreakdownTaxBase
                    ? calculateEquipmentHireFinancials
                    : calculateEquipmentHireFinancialsLegacy;
                  const financials = calculateFinancials({
                   grossHire: Number(result?.grossAmount || 0),
                   breakdownDeduction: Number(result?.deductionAmount || 0),
                   hsdRecovery, otherDebit, advanceAdjustment, otherCredit,
                   gstRate: gstRateEquipment, tdsRate, paid: 0,
                 });
                 const vendorDieselScope = String(equipment?.hireDieselResponsibility || "").toLowerCase() === "vendor";
                 const groupActivities = activityForGroup(group);
                 const tripApplicable = group.basis === "trip" || groupActivities.some(activity =>
                   String(activity.entryType || "").toLowerCase().replace(/[\s-]+/g, "_") === "trip_based" ||
                   activity.source === "site_material_trip" ||
                   activity.source === "bulk_transport_trip"
                 );
                 const suggestedExcess = Number.isFinite(Number(diesel?.suggestedExcess)) && Number(diesel?.suggestedExcess) > 0
                   ? Number(diesel?.suggestedExcess)
                   : undefined;
                 const suggestedRecoveryAmount = Number.isFinite(Number(diesel?.suggestedRecoveryAmount))
                   ? Number(diesel?.suggestedRecoveryAmount)
                   : undefined;
                 // Use only the recovery suggestion returned by the shared
                 // calculation. Never infer a price from raw diesel rows.
                 const suggestedRate = suggestedExcess && suggestedRecoveryAmount != null && suggestedRecoveryAmount > 0
                   ? suggestedRecoveryAmount / suggestedExcess
                   : undefined;
                 const excessFuelQuantity = suggestedExcess == null ? "Qty unavailable" : `${suggestedExcess.toFixed(2)} L`;
                 const excessFuelRate = suggestedRate == null || suggestedRate <= 0
                   ? "Rate unavailable"
                   : `₹${formatCurrency(suggestedRate)}`;
                 const showExcessFuelLine = !vendorDieselScope && financials.hsdRecovery > 0;
                 const exportData: EquipmentHireExportData = {
                   billNo, vendorName, equipmentName: formatEquipmentOptionLabel(equipment || {}),
                   periodFrom: group.periodFrom, periodTo: group.periodTo,
                   hireBasis: HIRE_BASIS_LABELS[group.basis], rate: group.rate,
                   grossHire: Number(result?.grossAmount || 0),
                   breakdownDeduction: Number(result?.deductionAmount || 0),
                   hsdRecovery, otherDebit, otherDebitReason: adjustments.otherDebitReason,
                   advanceAdjustment, advanceAdjustmentReason: adjustments.advanceAdjustmentReason,
                   otherCredit, otherCreditReason: adjustments.otherCreditReason,
                   gstRate: financials.gstRate, gstAmount: financials.gstAmount,
                   taxableAmount: financials.taxableAmount,
                   ...(usesGrossBreakdownTaxBase ? { taxBase: financials.taxBase } : {}),
                   invoiceTotal: financials.invoiceTotal,
                   tdsRate: financials.tdsRate, tdsAmount: financials.tdsAmount,
                   netPayable: financials.netPayable, paid: financials.paid,
                   dieselResponsibility: equipment?.hireDieselResponsibility,
                   consumptionNorm: equipment?.consumptionNorm,
                 };
                 if (billType !== "equipment") {
                   rememberCalendar(calendarKey(group), {
                     equipmentName: exportData.equipmentName, periodFrom: group.periodFrom, periodTo: group.periodTo,
                     rows: [], dieselResponsibility: equipment?.hireDieselResponsibility,
                     consumptionNorm: diesel?.consumptionNorm ?? equipment?.consumptionNorm,
                     meterType: equipment?.meterType,
                     breakdown: hireActivityBreakdownSheetRows({
                       days: calendar, consumptionNorm: diesel?.consumptionNorm ?? equipment?.consumptionNorm,
                       normBasis: diesel?.normBasis ?? group.dieselNormBasisOverride, meterType: equipment?.meterType,
                       tripApplicable, showFuel: !vendorDieselScope, formatDate: date => formatDate(date),
                     }),
                   });
                 }
                return (
                  <div
                    key={group.id}
                    className={`rounded border p-3 space-y-3 ${group.includeInBill === false ? "bg-muted/30 opacity-75" : ""}`}
                    data-testid={`monthly-hire-${monthlyTestSuffix}`}
                  >
                    {isMultiMonth && (
                      <label className="flex w-fit items-center gap-2 text-sm font-semibold">
                        <input
                          type="checkbox"
                          checked={group.includeInBill !== false}
                          onChange={event => patchHireGroup(group.id, { includeInBill: event.target.checked })}
                          data-testid={`checkbox-include-monthly-hire-${group.equipmentId}-${group.periodFrom}`}
                        />
                        Include in this bill
                      </label>
                    )}
                    <div className="grid gap-2 text-sm sm:grid-cols-4">
                      <div><span className="block text-[10px] uppercase text-muted-foreground">Machine</span><strong>{formatEquipmentOptionLabel(equipment || {})}</strong></div>
                      <div><span className="block text-[10px] uppercase text-muted-foreground">Active billable range</span><strong>{formatDate(activeFrom)} – {formatDate(activeTo)}</strong></div>
                      <div><span className="block text-[10px] uppercase text-muted-foreground">Monthly rate</span><strong>₹{formatCurrency(group.rate)}</strong></div>
                       <div><span className="block text-[10px] uppercase text-muted-foreground">Gross — active period</span><strong className="text-orange-700 tabular-nums" data-testid={`monthly-hire-gross-${monthlyTestSuffix}`}>₹{formatCurrency(financials.grossHire)}</strong></div>
                    </div>
                    <div className="max-w-xs">
                      <Label className="text-[10px] uppercase">Breakdown grace days for this bill period</Label>
                      <Input type="number" min="0" step="1" value={group.breakdownGraceDays ?? 0}
                        onChange={event => patchHireGroup(group.id, { breakdownGraceDays: Math.max(0, Math.floor(Number(event.target.value) || 0)) })}
                         data-testid={`input-monthly-grace-${monthlyTestSuffix}`} />
                      <p className="mt-1 text-[11px] text-muted-foreground">Total allowance per machine; default 0. Saved in this bill snapshot, not Equipment Master.</p>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-3" data-testid={`monthly-hire-adjustments-${monthlyTestSuffix}`}>
                      {[["Other Debit / Recovery", "otherDebit", "otherDebitReason"], ["Advance Adjustment", "advanceAdjustment", "advanceAdjustmentReason"], ["Other Credit", "otherCredit", "otherCreditReason"]].map(([label, amountKey, reasonKey]) => (
                        <div key={amountKey}>
                          <Label className="text-[10px] uppercase">{label} ₹</Label>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            value={(adjustments as any)[amountKey] ?? ""}
                            onChange={event => patchHireGroup(group.id, { adjustments: { ...adjustments, [amountKey]: event.target.value === "" ? undefined : Number(event.target.value) } })}
                          />
                          <Input
                            className="mt-1"
                            placeholder="Reason / reference"
                            value={(adjustments as any)[reasonKey] || ""}
                            onChange={event => patchHireGroup(group.id, { adjustments: { ...adjustments, [reasonKey]: event.target.value.toUpperCase() } })}
                          />
                          {amountKey === "advanceAdjustment" && <>
                            <Label className="mt-2 block text-[10px] uppercase">Advance payment date</Label>
                            <Input
                              className="mt-1"
                              type="date"
                              aria-label="Advance payment date"
                              value={adjustments.advanceAdjustmentDate || ""}
                              onChange={event => patchHireGroup(group.id, { adjustments: { ...adjustments, advanceAdjustmentDate: event.target.value || undefined } })}
                              data-testid="input-monthly-advance-adjustment-date"
                            />
                          </>}
                        </div>
                      ))}
                    </div>
                    <div className="rounded border border-amber-300 bg-amber-50/60 p-2 text-xs dark:border-amber-800 dark:bg-amber-950/20" data-testid={`monthly-hire-financial-breakdown-${monthlyTestSuffix}`}>
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Monthly hire financial breakdown</p>
                      <div className="space-y-1">
                        <div className="flex justify-between gap-3"><span>Gross Hire</span><strong>₹{formatCurrency(financials.grossHire)}</strong></div>
                        {financials.breakdownDeduction > 0 && <div className="flex justify-between gap-3"><span>− Breakdown Deduction</span><strong>₹{formatCurrency(financials.breakdownDeduction)}</strong></div>}
                        {showExcessFuelLine && <div className="flex justify-between gap-3" data-testid={`monthly-hire-excess-fuel-${monthlyTestSuffix}`}>
                          <span>
                            − Excess Fuel Consumed ({excessFuelQuantity} × {excessFuelRate})
                            {group.dieselRecoveryDecision === "edit" && (
                              <span className="block text-[11px] text-muted-foreground">
                                Original suggested: {suggestedRecoveryAmount == null ? "Unavailable" : `₹${formatCurrency(suggestedRecoveryAmount)}`}
                              </span>
                            )}
                          </span>
                          <strong>₹{formatCurrency(financials.hsdRecovery)}</strong>
                        </div>}
                        {financials.otherDebit > 0 && <div className="flex justify-between gap-3"><span>− Other Debit / Recovery</span><strong>₹{formatCurrency(financials.otherDebit)}</strong></div>}
                        {financials.advanceAdjustment > 0 && <div className="flex justify-between gap-3"><span>− Advance Adjustment</span><strong>₹{formatCurrency(financials.advanceAdjustment)}</strong></div>}
                        {financials.otherCredit > 0 && <div className="flex justify-between gap-3"><span>+ Other Credit</span><strong>₹{formatCurrency(financials.otherCredit)}</strong></div>}
                        <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3 border-t pt-1 font-semibold"><span>{usesGrossBreakdownTaxBase ? "= Net amount - this bill (before GST/TDS)" : "= Taxable / Bill Amount"}</span><strong className="text-right tabular-nums" data-testid={`monthly-hire-taxable-${monthlyTestSuffix}`}>₹{formatCurrency(financials.taxableAmount)}</strong></div>
                        {usesGrossBreakdownTaxBase && <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3 font-semibold"><span>= GST/TDS tax base</span><strong className="text-right tabular-nums">₹{formatCurrency(financials.taxBase)}</strong></div>}
                      </div>
                    </div>
                    {hireGroups.find(g => g.basis === "monthly")?.id === group.id && contractorAdvanceSuggestion && (
                      <div className="rounded border border-amber-200 bg-amber-50/50 p-2 dark:border-amber-900 dark:bg-amber-950/20">
                        <Label className="text-[10px]">Other debit / recovery — contractor diesel advance</Label>
                        <p className="text-[11px] text-muted-foreground">{contractorAdvanceSuggestion.amount == null
                          ? `${contractorAdvanceSuggestion.litres.toFixed(2)} L recorded; purchased diesel rate unavailable. Enter an agreed recovery or remove it.`
                          : `${contractorAdvanceSuggestion.litres.toFixed(2)} L at the period-weighted purchased diesel rate. This is an editable suggestion, not a silent deduction.`}</p>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          <Input type="number" min="0" step="0.01" value={group.adjustments?.otherDebit ?? ""}
                            placeholder="Recovery amount ₹ (0 to remove)"
                            onChange={event => patchHireGroup(group.id, { adjustments: { ...(group.adjustments || {}), otherDebit: event.target.value === "" ? undefined : Number(event.target.value) } })} />
                          <Input value={group.adjustments?.otherDebitReason || ""} placeholder="Reason / reference"
                            onChange={event => patchHireGroup(group.id, { adjustments: { ...(group.adjustments || {}), otherDebitReason: event.target.value.toUpperCase() } })} />
                        </div>
                      </div>
                    )}
                    {String(equipment?.hireDieselResponsibility || "").toLowerCase() === "hlc" && (
                      <div
                        className={`rounded bg-muted/50 p-2 text-xs ${
                          pendingHsdReconciliation?.billId === editingBillId &&
                          reconciliationMonthKeys.includes(pendingHsdReconciliation.monthKey)
                            ? "ring-2 ring-amber-500 ring-offset-2"
                            : ""
                        }`}
                        data-testid={`hire-diesel-reconciliation-${group.id}`}
                        data-hire-diesel-months={reconciliationMonthKeys.join(" ")}
                        tabIndex={-1}
                      >
                        <strong>{companyShortName} diesel reconciliation</strong>
                        <div className="mt-2 grid gap-2 sm:grid-cols-4">
                          <span>Expected: <strong>{diesel?.expectedDieselAvailable === false ? "Tank Readings N/A" : `${Number(diesel?.expectedDiesel || 0).toFixed(2)} L`}</strong></span>
                          <span>Actual: <strong>{diesel?.expectedDieselAvailable === false ? "Tank Readings N/A" : `${Number(diesel?.actualDiesel || 0).toFixed(2)} L`}</strong></span>
                          <span>Excess: <strong>{diesel?.expectedDieselAvailable === false ? "Tank Readings N/A" : `${Number(diesel?.suggestedExcess || 0).toFixed(2)} L`}</strong></span>
                          <span>Recovery: <strong>{diesel?.rateUnavailable ? "Manual pricing required" : `₹${formatCurrency(diesel?.suggestedRecoveryAmount || 0)}`}</strong></span>
                        </div>
                        <p className="mt-2 text-muted-foreground">Expected is norm × logged runtime/KM. Actual uses confirmed tank opening + Plant Stock issued − confirmed closing. The server repeats this reconciliation on save.</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button type="button" size="sm" variant={group.dieselRecoveryDecision === "accept" ? "default" : "outline"}
                            disabled={diesel?.rateUnavailable || diesel?.expectedDieselAvailable === false || !diesel?.suggestedRecoveryAmount}
                            onClick={() => patchHireGroup(group.id, { dieselRecoveryDecision: "accept", dieselRecoveryFinalAmount: Number(diesel?.suggestedRecoveryAmount || 0) })}>Accept Suggested</Button>
                          <Button type="button" size="sm" variant={group.dieselRecoveryDecision === "edit" ? "default" : "outline"}
                            onClick={() => patchHireGroup(group.id, { dieselRecoveryDecision: "edit" })}>Edit</Button>
                          <Button type="button" size="sm" variant={group.dieselRecoveryDecision === "ignore" || !group.dieselRecoveryDecision ? "default" : "outline"}
                            onClick={() => patchHireGroup(group.id, { dieselRecoveryDecision: "ignore", dieselRecoveryFinalAmount: 0 })}>No Recovery</Button>
                        </div>
                        {group.dieselRecoveryDecision === "edit" && <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          <Input type="number" min="0" placeholder="Final recovery ₹" value={group.dieselRecoveryFinalAmount ?? ""}
                            onChange={event => patchHireGroup(group.id, { dieselRecoveryFinalAmount: event.target.value === "" ? undefined : Number(event.target.value) })} />
                          <Input placeholder="Reason / reference (required)" value={group.dieselRecoveryRemarks || ""}
                            onChange={event => patchHireGroup(group.id, { dieselRecoveryRemarks: event.target.value.toUpperCase() })} />
                        </div>}
                      </div>
                    )}
                    {String(equipment?.hireDieselResponsibility || "").toLowerCase() === "vendor" &&
                      renderVendorDieselRecoveryReview(group, diesel, `vendor-diesel-recovery-monthly-${group.id}`)}
                    {billType === "equipment" ? (
                      <DraftEquipmentHireCalendar
                        onExportSnapshot={calendar => rememberCalendar(calendarKey(group), calendar)}
                        equipmentId={group.equipmentId}
                        equipmentName={formatEquipmentOptionLabel(equipment || {})}
                        periodFrom={group.periodFrom}
                        periodTo={group.periodTo}
                        maintenance={maintenance}
                        dieselResponsibility={equipment?.hireDieselResponsibility}
                        consumptionNorm={equipment?.consumptionNorm}
                        exceptionDecisions={group.exceptionDecisions}
                        dieselRecoveryDecision={group.dieselRecoveryDecision}
                        exportData={exportData}
                        canExport={canExport}
                        testId={`draft-equipment-hire-calendar-${monthlyTestSuffix}`}
                      >
                        {maintenance.length > 0 && (
                          <div className="space-y-2" data-testid={`draft-breakdown-controls-${monthlyTestSuffix}`}>
                            <p className="text-xs font-semibold uppercase tracking-wide">Breakdown Deduction Review</p>
                            {maintenance.map((event: any) => {
                              const current = group.exceptionDecisions.find((decision: any) =>
                                decision.sourceType === "maintenance" && Number(decision.sourceId) === Number(event.sourceId),
                              );
                              const without = group.exceptionDecisions.filter((decision: any) =>
                                !(decision.sourceType === "maintenance" && Number(decision.sourceId) === Number(event.sourceId)),
                              );
                              return <div key={event.sourceId} className="flex flex-wrap items-center gap-2 rounded border p-2 text-xs">
                                <span>{formatDate(event.businessDate)} · {event.description || "Breakdown"}{event.downtimeHours ? ` · ${event.downtimeHours}h` : ""}</span>
                                <Select
                                  value={current?.decision || "__automatic__"}
                                  onValueChange={decision => patchHireGroup(group.id, {
                                    exceptionDecisions: decision === "__automatic__"
                                      ? without
                                      : [...without, { sourceType: "maintenance", sourceId: event.sourceId, exceptionType: "breakdown", date: event.businessDate, decision }],
                                  })}
                                >
                                  <SelectTrigger className="h-7 w-44"><SelectValue /></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="__automatic__">Automatic after grace</SelectItem>
                                    <SelectItem value="none">No deduction</SelectItem>
                                    <SelectItem value="half_day">Half day</SelectItem>
                                    <SelectItem value="full_day">Full day</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>;
                            })}
                          </div>
                        )}
                      </DraftEquipmentHireCalendar>
                    ) : (
                    <details>
                      <summary className="cursor-pointer text-xs font-semibold uppercase">View activity / breakdown calendar ({calendar.length} days)</summary>
                      <HireActivityBreakdownCalendar
                        days={calendar}
                        consumptionNorm={diesel?.consumptionNorm ?? equipment?.consumptionNorm}
                        normBasis={diesel?.normBasis ?? group.dieselNormBasisOverride}
                        meterType={equipment?.meterType}
                        tripApplicable={tripApplicable}
                        showFuel={!vendorDieselScope}
                        formatDate={date => formatDate(date)}
                      />
                      {maintenance.some((row: any) => String(row.eventType).toLowerCase() === "breakdown") && (
                        <div className="mt-2 space-y-2" data-testid={`monthly-calendar-breakdown-controls-${monthlyTestSuffix}`}>
                          <p className="text-[10px] font-semibold uppercase text-muted-foreground">Breakdown deduction decisions</p>
                          {maintenance.filter((row: any) => String(row.eventType).toLowerCase() === "breakdown").map((event: any) => {
                            const current = group.exceptionDecisions.find((decision: any) =>
                              decision.sourceType === "maintenance" && Number(decision.sourceId) === Number(event.sourceId));
                            const without = group.exceptionDecisions.filter((decision: any) =>
                              !(decision.sourceType === "maintenance" && Number(decision.sourceId) === Number(event.sourceId)));
                            return <div key={event.sourceId} className="flex flex-wrap items-center gap-2 rounded border p-2 text-xs">
                              <span>{formatDate(event.businessDate)} · {event.description || "Breakdown"}{event.downtimeHours ? ` · ${event.downtimeHours}h` : ""}</span>
                              <Select value={current?.decision || "__automatic__"} onValueChange={decision => patchHireGroup(group.id, {
                                exceptionDecisions: decision === "__automatic__"
                                  ? without
                                  : [...without, { sourceType: "maintenance", sourceId: event.sourceId, exceptionType: "breakdown", date: event.businessDate, decision }],
                              })}>
                                <SelectTrigger className="h-7 w-44"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="__automatic__">Automatic after grace</SelectItem>
                                  <SelectItem value="none">No deduction</SelectItem>
                                  <SelectItem value="half_day">Half day</SelectItem>
                                  <SelectItem value="full_day">Full day</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>;
                          })}
                        </div>
                      )}
                    </details>
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        )}


        {!isHistoricalHireEdit && renderVendorHsdReview(monthlyVendorHsdRows, true)}

        {vendorName && periodFrom && periodTo && billType !== "other" && !isHistoricalHireEdit && (
          <Card className="border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20">
              <CardContent className="py-3 flex items-start gap-3">
              <Info className="w-5 h-5 text-blue-600 dark:text-blue-400 flex-shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1 text-sm text-blue-800 dark:text-blue-200">
                <span className="font-semibold">
                  {billType === "all"
                    ? `All billable records for ${vendorName} (${formatDate(periodFrom)} to ${formatDate(periodTo)}) — equipment, materials, transport & labour.`
                    : billType === "equipment"
                    ? `Equipment usage for ${vendorName} (${formatDate(periodFrom)} to ${formatDate(periodTo)}) from DPR & Plant records.`
                    : billType === "material"
                    ? `Material receipts for ${vendorName} (${formatDate(periodFrom)} to ${formatDate(periodTo)}) from DPR & Plant records.`
                    : billType === "labour"
                    ? `Labour deployment for ${vendorName} (${formatDate(periodFrom)} to ${formatDate(periodTo)}) from DPR labour logs (grouped by date, site, category, gender).`
                    : `Transport dispatches for ${vendorName} (${formatDate(periodFrom)} to ${formatDate(periodTo)}) from truck dispatch records.`}
                </span>
                  {billType !== "equipment" && <span className="mt-1 block text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">Other billable activities for this vendor/period are shown here.</span>}
                  {autoItemsResult?.hlcPartyMissing && (billType === "material" || billType === "transport" || billType === "all") && (
                    <p role="alert" className="mt-2 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200" data-testid="warning-hlc-party-not-found">
                      {companyShortName} party not found — receipts not offered.
                    </p>
                  )}
                  <div className="mt-3 space-y-2">
                    <UnconfirmedTripOffers
                      items={unconfirmedTripOffers}
                      vendorName={vendorName}
                      returnTo={typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/plant/vendor-bills"}
                    />
                    {(billType === "material" || billType === "all") && (
                      <Link href={`/site/material-trips?returnTo=${encodeURIComponent(typeof window !== "undefined" ? window.location.pathname : "/plant/vendor-bills")}`}>
                        <Button type="button" variant="ghost" size="sm" className="h-auto px-0 text-xs" data-testid="link-material-trip-backlog">
                          PREPARE MATERIAL TRIP BACKLOG <ArrowRight className="ml-1 h-3 w-3" />
                        </Button>
                      </Link>
                    )}
                    {availableOtherItems.length > 0 && (
                      <div className="flex flex-wrap items-center gap-3 rounded border border-blue-200 bg-background/60 px-2 py-2 text-[11px] dark:border-blue-800">
                        {duplicatePreflight.isFetching && (
                          <span className="font-semibold text-blue-700 dark:text-blue-300" data-testid="text-duplicate-preflight-checking">
                            CHECKING DUPLICATES…
                          </span>
                        )}
                        {duplicatePreflight.error && !duplicatePreflight.isFetching && (
                          <span className="flex flex-wrap items-center gap-2 font-semibold text-red-700 dark:text-red-400" data-testid="text-duplicate-preflight-error">
                            DUPLICATE CHECK FAILED — PULL DISABLED
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => duplicatePreflight.refetch()}
                              disabled={duplicatePreflight.isFetching || pullInFlight}
                              data-testid="button-retry-duplicate-preflight"
                            >
                              RETRY DUPLICATE CHECK
                            </Button>
                          </span>
                        )}
                      </div>
                    )}
                    {candidatePullGroups.map(group => {
                      const alreadyBilledCount = group.alreadyBilledCount ?? 0;
                      const addedCount = Math.max(0, group.count - group.coveredCount - group.pendingItems.length - alreadyBilledCount);
                      const categoryLabel = group.category === "equipment" ? "EQUIPMENT" : group.category.toUpperCase();
                      const siteNames = Array.from(new Set(group.items.map(item => String(item.siteName || "").trim()).filter(Boolean)));
                      const displaySites = siteNames.map(site => site.replace(/^SITE:\s*/i, "").trim()).filter(Boolean);
                      const hiredEquipment = group.category === "equipment" && group.equipmentId
                        ? hireEquipmentFor(Number(group.equipmentId))
                        : null;
                      const dailyHireDays = hiredEquipment && String(hiredEquipment.hireBillingBasis || "").toLowerCase() === "daily"
                        ? new Set(group.pendingItems.filter(item => item.date).map(item => `${item.equipmentId}|${item.date}`)).size
                        : 0;
                      const transportNotes = Array.from(new Set(group.items
                        .filter(isSiteTripTransport)
                        .map(item => transportRateCardPreview.isError
                          ? `Could not check the transport rate card for ${vendorName} – ${group.groupName}.`
                          : transportRateCardPreview.isSuccess
                            ? applyTransportCard(item, transportRateCardPreview.data || [], vendorName).transportPricingNote
                            : null)
                        .filter((note): note is string => !!note)));
                      return <div key={group.key} className={`flex flex-wrap items-center gap-2 rounded border px-2 py-2 text-xs ${group.pendingItems.length ? "border-blue-200 bg-background/40 dark:border-blue-800" : "border-muted bg-muted/40 text-muted-foreground"}`} data-testid={`pull-group-${group.key}`}>
                        <Badge variant="outline" className={getCategoryBadgeClass(group.category)}>{categoryLabel}</Badge>
                        <span className="min-w-[12rem] flex-1 font-semibold uppercase">{group.groupName}{group.entryType && group.entryType !== group.unit ? ` · ${group.entryType}` : ""}</span>
                        {displaySites.length > 0 && <Badge variant="secondary">SITE: {displaySites.join(", ")}</Badge>}
                        {dailyHireDays > 0 && <span className="font-medium">{dailyHireDays} {dailyHireDays === 1 ? "DAY" : "DAYS"}</span>}
                        <span className="font-medium">
                          {duplicatePreflight.isSuccess
                            ? `${group.count} ITEM${group.count === 1 ? "" : "S"} · ${group.alreadyBilledCount} ALREADY ON BILLS${group.alreadyBilledBillNos.length ? ` (${group.alreadyBilledBillNos.map(billNo => `#${billNo}`).join(", ")})` : ""} · ${group.toPullCount} TO PULL`
                            : `${group.count} ITEM${group.count === 1 ? "" : "S"}`}
                        </span>
                        {addedCount > 0 && <span className="font-semibold text-emerald-700 dark:text-emerald-400">✓ ADDED {addedCount}/{group.count}</span>}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleAutoPopulate(group.pendingItems)}
                          disabled={autoItemsLoading || pullInFlight || duplicatePreflightBlocked || group.pendingItems.length === 0 || group.pendingItems.some(hasHirePricingIssueForItem)}
                          data-testid={`button-pull-group-${group.key}`}
                        >
                          {group.pendingItems.length
                            ? `PULL ${group.pendingItems.length}`
                            : alreadyBilledCount > 0 && !addedCount ? "ALREADY ON BILLS" : "✓ ADDED"}
                        </Button>
                        {transportNotes.map(note =>
                          <div key={note} className="w-full"><TransportPricingNote note={note} vendorName={vendorName} /></div>
                        )}
                        {group.coveredTrips.length > 0 && <details className="w-full rounded border border-muted bg-muted/40 px-2 py-2 text-xs text-muted-foreground" data-testid="material-trips-covered-by-hire">
                          <summary className="cursor-pointer font-medium">
                            Covered by hire: {group.coveredTrips.reduce((sum, covered) => sum + covered.trips, 0)} trips — show
                          </summary>
                          <div className="mt-2 space-y-1">{group.coveredTrips.map(covered =>
                            <p key={`${covered.vehicleNumber}|${covered.date}`}>
                              Covered by hire: {covered.vehicleNumber} · {format(new Date(`${covered.date}T12:00:00`), "d MMM")} · {covered.trips} {covered.trips === 1 ? "trip" : "trips"}
                            </p>,
                          )}</div>
                        </details>}
                      </div>;
                    })}
                    {candidatePullGroups.length > 0 && availableOtherItems.length > 0 && (
                      !duplicatePreflight.isSuccess || availableToPullItems.length > 0
                    ) && <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleAutoPopulate(availableToPullItems)}
                      disabled={autoItemsLoading || pullInFlight || duplicatePreflightBlocked || availableToPullItems.length === 0 || availableToPullItems.some(hasHirePricingIssueForItem)}
                      data-testid="button-auto-populate"
                    >
                      {autoItemsLoading || duplicatePreflight.isFetching || pullInFlight ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                      {duplicatePreflight.isSuccess
                        ? `PULL ALL ${availableToPullItems.length} ITEM${availableToPullItems.length === 1 ? "" : "S"}`
                        : "PULL ALL — CHECKING DUPLICATES"}
                    </Button>}
                    {candidatePullGroups.length === 0 && <span className="text-[11px] font-semibold uppercase">{billType === "equipment" ? "No billable activities available" : "No other billable activities available"}</span>}
                  </div>
              </div>
            </CardContent>
          </Card>
        )}

        {!isHistoricalHireEdit && editingBillId === null && draftHireModeGroups.length > 0 && (
          <Card className="border-orange-200 dark:border-orange-800" data-testid="draft-daily-hire-details">
            <CardContent className="space-y-3 pt-3">
              {draftHireModeGroups.map(mode => {
                const vehicleIds = Array.from(new Set(mode.rows.map(row => Number(row.equipment.id))));
                const modeFirst = mode.rows[0];
                const modeDieselTerms = modeFirst.dieselScope === "vendor_hlc_norm"
                  ? "Vendor fills, HLC repays"
                  : modeFirst.dieselScope === "hlc" ? "HLC fills" : "Vendor bears";
                const modeTerms = `Rate card terms used: ${mode.basis} hire ₹${formatCurrency(modeFirst.group.rate)} · ${modeDieselTerms}` +
                  (modeFirst.norm ? ` · norm ${formatHireMeasure(modeFirst.norm)} ${modeFirst.normUnit}` : "");
                return (
                  <details key={mode.key} className="rounded border bg-background p-3" data-testid={`hire-mode-details-${mode.key.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`}>
                    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{mode.equipmentType} — {mode.basis} hire · details by vehicle and day</span>
                        <span className="mt-1 block text-xs font-normal text-muted-foreground" data-testid={`hire-mode-terms-${mode.key.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`}>
                          {modeTerms}
                        </span>
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid={`button-export-hire-annexure-${mode.key.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`}
                        onClick={event => {
                          event.preventDefault();
                          event.stopPropagation();
                          exportDailyHireAnnexure();
                        }}
                      >
                        <Download className="mr-1 h-4 w-4" /> Export annexure
                      </Button>
                    </summary>
                    <div className="mt-3 space-y-4">
                      {vehicleIds.map(equipmentId => {
                        const vehicleRows = mode.rows.filter(row => Number(row.equipment.id) === equipmentId)
                          .sort((a, b) => a.date.localeCompare(b.date));
                        const first = vehicleRows[0];
                        if (!first) return null;
                        const vehicle = first.equipment.registrationNumber || first.equipment.name || `Equipment #${equipmentId}`;
                        const daysTotal = roundHireMoney(vehicleRows.reduce((sum, row) =>
                          sum + (row.group.basis === "daily" ? Number(row.result.quantity || 0) : 0), 0,
                        ));
                        const tripsTotal = vehicleRows.reduce((sum, row) => sum + row.trips, 0);
                        const usageTotal = roundHireMoney(vehicleRows.reduce((sum, row) => sum + row.currentUsage, 0));
                        const litresTotal = roundHireMoney(vehicleRows.reduce((sum, row) =>
                          sum + (!row.audit.ignored ? Number(row.dieselLitres || 0) : 0), 0,
                        ));
                        const dieselAmountTotal = roundHireMoney(vehicleRows.reduce((sum, row) =>
                          sum + (!row.audit.ignored ? Number(row.dieselAmount || 0) : 0), 0,
                        ));
                        const hireAmountTotal = roundHireMoney(vehicleRows.reduce((sum, row) => sum + row.hireAmount, 0));
                        return (
                          <section key={equipmentId} className="space-y-2 rounded border p-2" data-testid={`hire-vehicle-details-${equipmentId}`}>
                            <h4 className="font-semibold text-sm">{vehicle}</h4>
                            <div className="overflow-x-auto">
                              <table className="w-full min-w-[980px] text-sm">
                                <thead>
                                  <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                                    <th className="p-2">Date</th>
                                    <th className="p-2">Day</th>
                                    <th className="p-2 text-right">Trips</th>
                                    <th className="p-2 text-right">{first.usesHours ? "Hours" : "Km"}</th>
                                    <th className="p-2 text-right">Diesel reimbursement L</th>
                                    <th className="p-2 text-right">₹/L</th>
                                    <th className="p-2 text-right">Diesel reimbursement ₹</th>
                                    <th className="p-2 text-right">Hire ₹</th>
                                    <th className="p-2">Actions</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {vehicleRows.map(row => {
                                    const editingDiesel = !!dailyDieselEditDrafts[row.key];
                                    const draft = dailyDieselEditDrafts[row.key];
                                    const audit = row.audit;
                                    return (
                                      <tr key={`${row.group.id}-${row.date}`} className="border-b align-top" data-testid={`hire-detail-row-${equipmentId}-${row.date}`}>
                                        <td className="p-2 whitespace-nowrap">{formatDate(row.date)}</td>
                                        <td className="p-2">
                                          {row.group.basis === "daily" ? (() => {
                                            const current = row.dailyDecision;
                                            const decision = current?.decision || "full_day";
                                            return <div className="min-w-36 space-y-1">
                                              <Select value={decision} onValueChange={value => {
                                                const updated = (row.group.dailyDecisions || []).filter(item => item.date !== row.date);
                                                updated.push({ date: row.date, decision: value as HireDecision["decision"], reason: current?.reason });
                                                patchHireGroup(row.group.id, { dailyDecisions: updated });
                                              }}>
                                                <SelectTrigger className="h-8" data-testid={`select-daily-hire-decision-${equipmentId}-${row.date}`}><SelectValue /></SelectTrigger>
                                                <SelectContent>
                                                  <SelectItem value="full_day">Full day</SelectItem>
                                                  <SelectItem value="half_day">Half day</SelectItem>
                                                  <SelectItem value="exclude">Exclude</SelectItem>
                                                </SelectContent>
                                              </Select>
                                              {decision !== "full_day" && <Input
                                                aria-label={`Reason for ${decision} on ${row.date}`}
                                                placeholder="Reason required"
                                                value={current?.reason || ""}
                                                onChange={event => {
                                                  const updated = (row.group.dailyDecisions || []).filter(item => item.date !== row.date);
                                                  updated.push({ date: row.date, decision, reason: event.target.value });
                                                  patchHireGroup(row.group.id, { dailyDecisions: updated });
                                                }}
                                                data-testid={`input-daily-hire-reason-${equipmentId}-${row.date}`}
                                              />}
                                            </div>;
                                          })() : "—"}
                                        </td>
                                        <td className="p-2 text-right tabular-nums">{row.trips}</td>
                                        <td className="p-2 text-right tabular-nums">{formatHireMeasure(row.currentUsage)}</td>
                                        <td className="p-2 text-right tabular-nums">
                                          {row.dieselLitres == null ? "—" : `${Number(row.dieselLitres).toFixed(2)}${audit.ignored ? " · ignored" : ""}`}
                                        </td>
                                        <td className="p-2 text-right tabular-nums">{row.rate == null ? "—" : formatCurrency(row.rate)}</td>
                                        <td className="p-2 text-right tabular-nums">
                                          {audit.ignored || row.dieselAmount == null ? "—" : formatCurrency(row.dieselAmount)}
                                        </td>
                                        <td className="p-2 text-right tabular-nums">{formatCurrency(row.hireAmount)}</td>
                                        <td className="p-2">
                                          {row.dieselScope === "vendor_hlc_norm" ? (
                                            <div className="min-w-48 space-y-1">
                                              {editingDiesel ? (
                                                <div className="space-y-1">
                                                  <Input
                                                    type="number"
                                                    min="0"
                                                    step="0.01"
                                                    aria-label={`Edited ${row.unitLabel} ${vehicle} ${row.date}`}
                                                    value={draft?.usage ?? ""}
                                                    onChange={event => setDailyDieselEditDrafts(previous => ({
                                                      ...previous, [row.key]: { ...(previous[row.key] || { reason: "" }), usage: event.target.value },
                                                    }))}
                                                    data-testid={`input-diesel-usage-${equipmentId}-${row.date}`}
                                                  />
                                                  <Input
                                                    maxLength={160}
                                                    aria-label={`Diesel edit reason ${vehicle} ${row.date}`}
                                                    placeholder="Short reason required"
                                                    value={draft?.reason ?? ""}
                                                    onChange={event => setDailyDieselEditDrafts(previous => ({
                                                      ...previous, [row.key]: { ...(previous[row.key] || { usage: "" }), reason: event.target.value },
                                                    }))}
                                                    data-testid={`input-diesel-edit-reason-${equipmentId}-${row.date}`}
                                                  />
                                                  {dailyDieselEditErrors[row.key] && <p role="alert" className="text-xs text-destructive">{dailyDieselEditErrors[row.key]}</p>}
                                                  <div className="flex gap-1">
                                                    <Button type="button" size="sm" onClick={() => saveDailyDieselEdit(row)} data-testid={`button-save-diesel-edit-${equipmentId}-${row.date}`}>Save</Button>
                                                    <Button type="button" size="sm" variant="outline" onClick={() => setDailyDieselEditDrafts(previous => {
                                                      const next = { ...previous }; delete next[row.key]; return next;
                                                    })}>Cancel</Button>
                                                  </div>
                                                </div>
                                              ) : (
                                                <>
                                                  {audit.editedAt && <p className="text-[11px] text-muted-foreground" data-testid={`text-diesel-edited-audit-${equipmentId}-${row.date}`}>
                                                    Edited from {formatHireMeasure(Number(audit.originalUsage || 0))} {row.unitLabel} by {audit.editedBy || "User"}, {formatHireAuditAt(audit.editedAt)}
                                                    {audit.editReason ? ` · ${audit.editReason}` : ""}
                                                  </p>}
                                                  {audit.ignored && <p className="text-[11px] text-muted-foreground" data-testid={`text-diesel-ignored-audit-${equipmentId}-${row.date}`}>
                                                    Ignored by {audit.ignoredBy || "User"}, {formatHireAuditAt(audit.ignoredAt)}
                                                  </p>}
                                                  {!audit.ignored && audit.restoredAt && <p className="text-[11px] text-muted-foreground" data-testid={`text-diesel-restored-audit-${equipmentId}-${row.date}`}>
                                                    Restored by {audit.restoredBy || "User"}, {formatHireAuditAt(audit.restoredAt)}
                                                  </p>}
                                                  <div className="flex flex-wrap gap-1">
                                                    <Button type="button" size="sm" variant="outline" onClick={() => beginDailyDieselEdit(row)} data-testid={`button-edit-diesel-usage-${equipmentId}-${row.date}`}>
                                                      Edit {row.unitLabel}
                                                    </Button>
                                                    {audit.ignored
                                                      ? <Button type="button" size="sm" variant="outline" onClick={() => setDailyDieselIgnored(row, false)} data-testid={`button-restore-diesel-${equipmentId}-${row.date}`}>Restore</Button>
                                                      : <Button type="button" size="sm" variant="outline" onClick={() => setDailyDieselIgnored(row, true)} data-testid={`button-ignore-diesel-${equipmentId}-${row.date}`}>Ignore</Button>}
                                                  </div>
                                                </>
                                              )}
                                            </div>
                                          ) : "—"}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                                <tfoot>
                                  <tr className="border-t-2 font-semibold">
                                    <td className="p-2">TOTAL</td>
                                    <td className="p-2">{daysTotal ? `${formatHireMeasure(daysTotal)} days` : "—"}</td>
                                    <td className="p-2 text-right">{tripsTotal}</td>
                                    <td className="p-2 text-right">{formatHireMeasure(usageTotal)}</td>
                                    <td className="p-2 text-right">{litresTotal.toFixed(2)}</td>
                                    <td className="p-2"></td>
                                    <td className="p-2 text-right">{formatCurrency(dieselAmountTotal)}</td>
                                    <td className="p-2 text-right">{formatCurrency(hireAmountTotal)}</td>
                                    <td className="p-2"></td>
                                  </tr>
                                </tfoot>
                              </table>
                            </div>
                            {Array.from(new Map(vehicleRows
                              .filter(row => row.dieselScope === "hlc")
                              .map(row => [row.group.id, row])).values()).map(row => {
                                const result = row.result;
                                return <div key={`hlc-recovery-${row.group.id}`} className="rounded border bg-muted/30 p-2 text-xs">
                                  <strong>HLC diesel: expected {result.diesel.expectedDiesel.toFixed(2)} L · actual {result.diesel.actualDiesel.toFixed(2)} L · excess {result.diesel.suggestedExcess.toFixed(2)} L</strong>
                                  <div className="mt-2 flex flex-wrap gap-2">
                                    <Button type="button" size="sm" variant={row.group.dieselRecoveryDecision === "accept" ? "default" : "outline"}
                                      disabled={result.diesel.rateUnavailable || !result.diesel.suggestedRecoveryAmount}
                                      onClick={() => patchHireGroup(row.group.id, { dieselRecoveryDecision: "accept", dieselRecoveryFinalAmount: result.diesel.suggestedRecoveryAmount || 0 })}>Accept HSD recovery</Button>
                                    <Button type="button" size="sm" variant={row.group.dieselRecoveryDecision === "edit" ? "default" : "outline"}
                                      onClick={() => patchHireGroup(row.group.id, { dieselRecoveryDecision: "edit" })}>Edit</Button>
                                    <Button type="button" size="sm" variant={row.group.dieselRecoveryDecision === "ignore" || !row.group.dieselRecoveryDecision ? "default" : "outline"}
                                      onClick={() => patchHireGroup(row.group.id, { dieselRecoveryDecision: "ignore", dieselRecoveryFinalAmount: 0 })}>No recovery</Button>
                                  </div>
                                  {row.group.dieselRecoveryDecision === "edit" && <div className="mt-2 grid gap-2 sm:grid-cols-2">
                                    <Input type="number" min="0" placeholder="Final recovery ₹" value={row.group.dieselRecoveryFinalAmount ?? ""}
                                      onChange={event => patchHireGroup(row.group.id, { dieselRecoveryFinalAmount: event.target.value === "" ? undefined : Number(event.target.value) })} />
                                    <Input placeholder="Reason / reference (required)" value={row.group.dieselRecoveryRemarks || ""}
                                      onChange={event => patchHireGroup(row.group.id, { dieselRecoveryRemarks: event.target.value.toUpperCase() })} />
                                  </div>}
                                </div>;
                              })}
                            {Array.from(new Map(vehicleRows
                              .filter(row => row.dieselScope === "vendor")
                              .map(row => [row.group.id, row])).values()).map(row =>
                                <div key={`vendor-diesel-recovery-${row.group.id}`}>
                                  {renderVendorDieselRecoveryReview(row.group, row.result.diesel, `vendor-diesel-recovery-vehicle-${row.group.id}`)}
                                </div>
                              )}
                          </section>
                        );
                      })}
                    </div>
                  </details>
                );
              })}
            </CardContent>
          </Card>
        )}

        {!isHistoricalHireEdit && <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div className="flex gap-2 flex-wrap">
                <Button variant="outline" size="sm" disabled={!featureCan("rate_cards", "view")} onClick={() => {
                  draftScrollRef.current = window.scrollY;
                  setShowDraftRateCards(true);
                  window.scrollTo(0, 0);
                }} data-testid="button-manage-rate-cards">
                  <Settings className="w-4 h-4 mr-1" /> RATE CARDS
                </Button>
              {uniqueRateGroups.length > 0 && (
                <Button variant="outline" size="sm" onClick={openSetRatesDialog} data-testid="button-set-rates">
                  <span className="font-bold mr-1">₹</span> SET RATES
                </Button>
              )}
              {(canCreate || canEdit) && (
                <Button variant="outline" size="sm" onClick={addLineItem} data-testid="button-add-item">
                  <Plus className="w-4 h-4 mr-1" /> ADD ITEM
                </Button>
              )}
              {billedLineItemCount > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setLineItems(prev => prev.filter(item => !item.billedIn))}
                  disabled={pullInFlight}
                  data-testid="button-exclude-already-billed"
                >
                  <X className="w-4 h-4 mr-1" /> EXCLUDE ALREADY-BILLED ROWS ({billedLineItemCount})
                </Button>
              )}
              <BillDateGroupControls
                expansionMode={dateGroupExpansionMode}
                onExpansionModeChange={setAllDateGroupsExpanded}
              />
            </div>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {(() => {
              const hasLead = billType === "transport" || visibleLineItems.some(i => (i.leadDistance ?? 0) > 0);
              const hasSuppliedOrTransporter = canViewBills && visibleLineItems.some(i => i.suppliedTo || i.transporter);
              const extraColumnCount = Number(hasSuppliedOrTransporter) * 2 + Number(hasLead);
              const totalColSpan = 10 + extraColumnCount;
              const labelColSpan = 8;
              const trailingColSpan = 1 + extraColumnCount;
              const isDailyHireDieselItem = (item: LineItem) =>
                isHireHsdReimbursementLine(item) && !!(item.hireGroupId || dailyHsdSourceParts(item));
              const hireDateKey = (item: LineItem) => `${Number(item.equipmentId) || ""}|${item.date || ""}`;
              const dailyDieselByHireDate = new Map<string, LineItem[]>();
              visibleLineItems.forEach(item => {
                if (!isDailyHireDieselItem(item)) return;
                const key = hireDateKey(item);
                dailyDieselByHireDate.set(key, [...(dailyDieselByHireDate.get(key) || []), item]);
              });
              const tableLineNumberByIndex = new Map<number, number>();
              let nextTableLineNumber = 1;
              const tableItems = visibleLineItems
                .map((item, idx) => ({ item, idx }))
                .filter(({ item }) => !isDailyHireDieselItem(item))
                .map(({ item, idx }) => {
                  tableLineNumberByIndex.set(idx, nextTableLineNumber++);
                  const children = item.source === "hire_group" && item.hireGroupId
                    ? dailyDieselByHireDate.get(hireDateKey(item)) || []
                    : [];
                  const childAmount = children.reduce((sum, child) => sum + Number(child.amount || 0), 0);
                  return {
                    item: childAmount > 0 ? { ...item, amount: Number(item.amount || 0) + childAmount } : item,
                    idx,
                  };
                });
              const categories = ["equipment", "material", "transport", "labour", "other"] as const;
              const catLabels: Record<string, string> = { equipment: "EQUIPMENT", material: "MATERIAL", transport: "TRANSPORT", labour: "LABOUR", other: "OTHER" };
              const shouldGroup = computeCategorySubTotals(visibleLineItems).length > 1;
              const transportGroups = transportPricingGroups(visibleLineItems);

              const labourItemsAll = visibleLineItems.filter(i => i.category === "labour");
              const labourSiteCount = labourItemsAll.filter(i => getLabourSource(i) === "site").length;
              const labourPlantCount = labourItemsAll.filter(i => getLabourSource(i) === "plant").length;
              const showLabourFilter = labourSiteCount > 0 && labourPlantCount > 0;
              const labourChips: Array<{ key: "all" | "site" | "plant"; label: string; count: number }> = [
                { key: "all", label: "All", count: labourItemsAll.length },
                { key: "site", label: "DPR Site", count: labourSiteCount },
                { key: "plant", label: "Plant Shift", count: labourPlantCount },
              ];

              const arrangementGroups = groupRateItems(visibleLineItems.filter(item => item.arrangementPricing));
              const renderItemRow = (groupedItem: LineItem, idx: number, dateGroup: BillDateGroup<LineItem>) => {
                const item = visibleLineItems[idx] || groupedItem;
                if (item.arrangementPricing) return (
                  <ArrangementBillGroupRow
                    item={item}
                    idx={idx}
                    dateGroup={dateGroup}
                    allArrangementGroups={arrangementGroups}
                    colSpan={totalColSpan}
                    formatAmount={formatCurrency}
                    onRemoveAll={itemsToRemove => setLineItems(prev => prev.filter(row => !itemsToRemove.includes(row)))}
                  />
                );
                const coveredTripCount = coveredMaterialTripCounts.get(autoBillItemIdentity(item)) || 0;
                const lockedHireLine = isHireHsdReimbursementLine(item) ||
                  ["hire_group", "hire_statement"].includes(item.source);
                const linkedDieselLines = item.source === "hire_group" && item.hireGroupId
                  ? dailyDieselByHireDate.get(hireDateKey(item)) || []
                  : [];
                return (
                <Fragment key={idx}>
                <tr className={`${linkedDieselLines.length ? "border-b-0" : "border-b"} ${coveredTripCount ? "bg-muted/40 opacity-60" : item.unitRateWarning ? "bg-amber-100 dark:bg-amber-900/30" : ""}`} data-testid={`bill-item-row-${idx}`} data-covered-by-hire={coveredTripCount ? "true" : undefined}>
                  <td className="px-1 py-1.5 text-muted-foreground text-sm whitespace-nowrap" data-testid={`text-item-number-${idx}`}>{tableLineNumberByIndex.get(idx) ?? ""}</td>
                  <td className="px-1 py-1.5 whitespace-nowrap">
                    {isGeneratedEvidenceLine(item.source) ? (
                      <span className="text-sm font-mono" data-testid={`text-item-date-${idx}`}>{formatDate(item.date)}</span>
                    ) : (
                      <Input
                        type="date"
                        value={item.date}
                        onChange={e => updateLineItem(idx, "date", e.target.value)}
                        className="min-w-0 w-full px-1 text-sm h-8"
                        data-testid={`input-item-date-${idx}`}
                      />
                    )}
                  </td>
                  <td className="px-1 py-1.5 text-sm whitespace-normal break-words" data-testid={`text-item-site-${idx}`}>
                    {parseSiteBadge(item)?.label || item.siteName || "—"}
                  </td>
                  <td className="px-1 py-1.5 text-center">
                    {isGeneratedEvidenceLine(item.source) ? (
                      <Badge
                        variant="outline"
                        className={`text-[12px] ${getCategoryBadgeClass(item.category)} no-default-hover-elevate no-default-active-elevate`}
                        data-testid={`badge-category-${idx}`}
                      >
                        {getCategoryLabel(item.category)}
                      </Badge>
                    ) : (
                      <Select value={item.category} onValueChange={v => updateLineItem(idx, "category", v)}>
                        <SelectTrigger className="min-w-0 h-8 justify-center text-center text-sm" data-testid={`select-item-category-${idx}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="equipment">EQUIP</SelectItem>
                          <SelectItem value="material">MATL</SelectItem>
                          <SelectItem value="transport">TRNS</SelectItem>
                          <SelectItem value="labour">LABOUR</SelectItem>
                          <SelectItem value="other">OTHER</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </td>
                  <td className="min-w-0 px-1 py-1.5">
                    {isGeneratedEvidenceLine(item.source) ? (
                      <div className="space-y-1">
                        {transportGroups.has(idx) && (
                          <TransportPricingRow item={item} groupItems={transportGroups.get(idx)} />
                        )}
                        <span className="text-sm" data-testid={`text-item-desc-${idx}`}>{item.description}</span>
                        {coveredTripCount > 0 && <Badge variant="outline" className="ml-1 text-[11px]" data-testid={`badge-covered-by-hire-${idx}`}>Covered by hire — {coveredTripCount} {coveredTripCount === 1 ? "trip" : "trips"}</Badge>}
                        {(item.vehicleNumber || item.receiptNumber) && (
                          <div className="text-[11px] text-muted-foreground" data-testid={`text-item-trip-reference-${idx}`}>
                            {item.vehicleNumber ? `Vehicle: ${item.vehicleNumber}` : null}
                            {item.vehicleNumber && item.receiptNumber ? " · " : null}
                            {item.receiptNumber ? `Receipt: ${item.receiptNumber}` : null}
                          </div>
                        )}
                        <div className="flex items-center gap-1 flex-wrap">
                          {extractDiesel(item.description) > 0 && (
                            <Badge variant="outline" className="text-[12px] bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-700 no-default-hover-elevate no-default-active-elevate" data-testid={`badge-diesel-${idx}`}>
                              <Fuel className="w-3 h-3 mr-1" />
                              {extractDiesel(item.description)}L DIESEL
                            </Badge>
                          )}
                          {item.billedIn && (
                            <Badge variant="outline" className="text-[12px] bg-red-600 text-white border-red-700 dark:bg-red-700 dark:text-white dark:border-red-800 no-default-hover-elevate no-default-active-elevate" data-testid={`badge-billed-${idx}`}>
                              BILLED ({item.billedIn.billNo} - {item.billedIn.billStatus.toUpperCase()})
                            </Badge>
                          )}
                          {item.transportPricing?.basis === "trip" && item.transportPricing.actualMt == null && (
                            <Badge variant="outline" className="text-[11px] text-amber-800 border-amber-400 dark:text-amber-300" data-testid={`badge-no-transport-weight-${idx}`}>
                              no weight — per trip
                            </Badge>
                          )}
                        </div>
                        </div>
                    ) : (
                      <Input
                        value={item.description}
                        onChange={e => updateLineItem(idx, "description", e.target.value)}
                        onBlur={e => updateLineItem(idx, "description", e.target.value.toUpperCase())}
                        placeholder="ENTER DESCRIPTION"
                        className="min-w-0 w-full uppercase text-sm h-8"
                        data-testid={`input-item-desc-${idx}`}
                      />
                    )}
                    <EquipmentLogFacts
                      category={item.category} evidence={item.equipmentLogEvidence}
                      billedQty={item.qty} billedUnit={item.unit} rowKey={`form-${idx}`}
                    />
                    <TransportPricingNote note={item.transportPricingNote} vendorName={vendorName} />
                  </td>
                  <td className="px-1 py-1.5 whitespace-nowrap">
                    {item.category === "transport" && !item.transportPricing ? (
                      <div className="space-y-0.5">
                        <Input
                          type="number"
                          step="0.01"
                          value={item.qty ? Number(item.qty).toFixed(2) : ""}
                          disabled={["hire_group", "hire_statement"].includes(item.source)}
                          onChange={e => updateLineItem(idx, "qty", parseFloat(e.target.value) || 0)}
                          className="min-w-0 px-1 text-sm h-8 bg-muted/50 text-muted-foreground text-right tabular-nums"
                          onWheel={e => (e.target as HTMLInputElement).blur()}
                          data-testid={`input-item-qty-${idx}`}
                        />
                        <span className="text-xs text-muted-foreground italic">info only</span>
                      </div>
                    ) : (
                      <Input
                        type="number"
                        step="0.01"
                        value={item.qty ? Number(item.qty).toFixed(2) : ""}
                        disabled={!!item.transportPricing || lockedHireLine}
                        onChange={e => updateLineItem(idx, "qty", parseFloat(e.target.value) || 0)}
                        className="min-w-0 px-1 text-sm h-8 text-right tabular-nums"
                        onWheel={e => (e.target as HTMLInputElement).blur()}
                        data-testid={`input-item-qty-${idx}`}
                      />
                    )}
                  </td>
                  <td className="px-1 py-1.5">
                    <Select value={item.unit} onValueChange={v => updateLineItem(idx, "unit", v)} disabled={!!item.transportPricing || lockedHireLine}>
                      <SelectTrigger className={`min-w-0 px-1 h-8 justify-center text-center text-sm ${item.unitRateWarning ? "border-amber-600" : ""}`} data-testid={`select-item-unit-${idx}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {LINE_ITEM_UNITS.map(u => (
                          <SelectItem key={u} value={u}>{u}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {item.unitRateWarning && <p role="alert" title={item.unitRateWarning} className="mt-1 text-xs font-medium text-amber-900 dark:text-amber-200" data-testid={`warning-item-unit-${idx}`}>{item.unitRateWarning}</p>}
                  </td>
                  <td className="px-1 py-1.5 whitespace-nowrap">
                    <div className="flex min-w-0 items-center gap-1">
                      <Input
                        type="number"
                        step="0.01"
                        value={item.rate || ""}
                        disabled={lockedHireLine}
                        onChange={e => updateLineItem(idx, "rate", parseFloat(e.target.value) || 0)}
                        className="min-w-0 px-1 text-sm h-8 text-right tabular-nums"
                        onWheel={e => (e.target as HTMLInputElement).blur()}
                        data-testid={`input-item-rate-${idx}`}
                      />
                      {item.rate > 0 && item.equipmentId && isAutoLineSource(item.source) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 flex-shrink-0"
                          title="Apply rate to similar equipment rows"
                          onClick={() => applyRateToSimilar(idx)}
                          data-testid={`button-apply-rate-${idx}`}
                        >
                          <Copy className="w-3.5 h-3.5 text-blue-600" />
                        </Button>
                      )}
                    </div>
                  </td>
                  <td className="px-1 py-1.5 text-right font-semibold tabular-nums whitespace-nowrap bg-amber-50 dark:bg-amber-900/20">
                    <span className="text-sm tabular-nums" data-testid={`text-item-amount-${idx}`}>{formatCurrency(item.amount)}</span>
                  </td>
                  <td className="px-1 py-1.5 text-center">
                    <Button variant="ghost" size="icon" className="h-7 w-7" disabled={lockedHireLine} onClick={() => removeLineItem(idx)} data-testid={`button-remove-item-${idx}`}>
                      <Trash2 className="w-3.5 h-3.5 text-destructive" />
                    </Button>
                  </td>
                  {hasSuppliedOrTransporter && (
                    <td className="px-1 py-1.5 whitespace-normal break-words">
                      <span className="text-sm text-muted-foreground entity-name whitespace-normal break-words" data-testid={`text-item-supplied-to-${idx}`}>{item.suppliedTo || "—"}</span>
                    </td>
                  )}
                  {hasSuppliedOrTransporter && (
                    <td className="px-1 py-1.5 whitespace-normal break-words">
                      <span className="text-sm text-muted-foreground entity-name whitespace-normal break-words" data-testid={`text-item-transporter-${idx}`}>{item.transporter || "—"}</span>
                    </td>
                  )}
                  {hasLead && (
                    <td className="px-1 py-1.5 whitespace-nowrap">
                      {item.category === "transport" ? (
                        <div className="space-y-0.5">
                          <Input
                            type="number"
                            step="0.01"
                            value={item.leadDistance ? item.leadDistance * 2 : ""}
                            onChange={e => updateLineItem(idx, "leadDistance", (parseFloat(e.target.value) || 0) / 2)}
                            placeholder="2-WAY KM"
                            className="min-w-0 px-1 h-8 text-center text-sm tabular-nums"
                            onWheel={e => (e.target as HTMLInputElement).blur()}
                            data-testid={`input-item-lead-${idx}`}
                          />
                          {item.leadDistance && item.leadDistance > 0 && (
                            <span className="text-[12px] text-muted-foreground">RT: {(item.leadDistance * 2).toFixed(2)} KM</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-sm text-muted-foreground">-</span>
                      )}
                    </td>
                  )}
                </tr>
                {linkedDieselLines.map(dieselItem => {
                  const dieselRow = dailyHireDieselDetails.find(row =>
                    row.group.id === dieselItem.hireGroupId && row.date === dieselItem.date,
                  );
                  return (
                    <tr key={`diesel-${dieselItem.hireGroupId}-${dieselItem.date}`} className="border-b bg-muted/10" data-testid={`hire-diesel-line-${dieselItem.equipmentId}-${dieselItem.date}`}>
                      <td className="px-2 py-1.5" data-testid="hire-diesel-line-number"></td>
                      <td className="px-2 py-1.5" data-testid="hire-diesel-line-date"></td>
                      <td className="px-2 py-1.5" data-testid="hire-diesel-line-site"></td>
                      <td className="px-2 py-1.5" data-testid="hire-diesel-line-type"></td>
                      <td className="px-2 py-1.5 pl-8 text-sm" data-testid="hire-diesel-line-description">{dieselItem.description}</td>
                      <td className="px-2 py-1.5 text-right">
                        <Input type="number" step="0.01" value={Number(dieselItem.qty).toFixed(2)} disabled
                          className="h-8 text-right tabular-nums" data-testid={`input-diesel-qty-${dieselItem.equipmentId}-${dieselItem.date}`} />
                      </td>
                      <td className="px-2 py-1.5 text-center" data-testid="hire-diesel-line-unit">{dieselItem.unit}</td>
                      <td className="px-2 py-1.5 text-right">
                        <Input type="number" step="0.01" value={dieselItem.rate} disabled
                          className="h-8 text-right tabular-nums" data-testid={`input-diesel-rate-${dieselItem.equipmentId}-${dieselItem.date}`} />
                      </td>
                      <td className="px-2 py-1.5 text-right font-semibold tabular-nums">
                        <span className="text-sm" data-testid={`text-diesel-amount-${dieselItem.equipmentId}-${dieselItem.date}`}>{formatCurrency(dieselItem.amount)}</span>
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          disabled={!dieselRow}
                          onClick={() => dieselRow && setDailyDieselIgnored(dieselRow, true)}
                          title="Ignore this day's diesel reimbursement"
                          aria-label={`Delete diesel reimbursement for ${dieselItem.equipmentId} on ${dieselItem.date}`}
                          data-testid={`button-delete-diesel-${dieselItem.equipmentId}-${dieselItem.date}`}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-destructive" />
                        </Button>
                      </td>
                      {extraColumnCount > 0 && <td colSpan={extraColumnCount}></td>}
                    </tr>
                  );
                })}
                </Fragment>
                );
              };

              return (
                <>
                  {showLabourFilter && (
                    <div className="px-3 pt-3 pb-2 flex flex-wrap items-center gap-2 border-b" data-testid="labour-filter-chips">
                      <span className="text-sm uppercase tracking-wider text-muted-foreground mr-1">Labour view:</span>
                      {labourChips.map(chip => {
                        const active = labourFilter === chip.key;
                        return (
                          <Button
                            key={chip.key}
                            type="button"
                            variant={active ? "default" : "outline"}
                            size="sm"
                            className="h-7 text-sm"
                            onClick={() => setLabourFilter(chip.key)}
                            data-testid={`button-labour-filter-${chip.key}`}
                          >
                            {chip.label}
                            <Badge variant="outline" className="ml-1.5 text-[12px] px-1 py-0 no-default-hover-elevate no-default-active-elevate">
                              {chip.count}
                            </Badge>
                          </Button>
                        );
                      })}
                      {labourFilter !== "all" && (
                        <span className="text-xs text-muted-foreground ml-1" data-testid="text-labour-filter-hint">
                          View only — hidden rows are still saved with the bill.
                        </span>
                      )}
                    </div>
                  )}
                  <table className="w-full text-sm" style={{ tableLayout: "fixed" }}>
                  <thead>
                    <tr className="border-b text-sm text-muted-foreground uppercase">
                       <th className="px-1 py-2 text-left" style={{ width: 32 }}>#</th>
                       <th className="px-1 py-2 text-left whitespace-nowrap" style={{ width: 96 }}>Date</th>
                       <th className="px-1 py-2 text-left whitespace-normal" style={{ width: 76 }}>Site</th>
                       <th className="px-1 py-2 text-center whitespace-normal" style={{ width: 64 }}>Type</th>
                       <th className="px-1 py-2 text-left whitespace-normal">Description</th>
                       <th className="px-1 py-2 text-right whitespace-nowrap" style={{ width: 68 }}>Qty</th>
                       <th className="px-1 py-2 text-center whitespace-nowrap" style={{ width: 52 }}>Unit</th>
                       <th className="px-1 py-2 text-right whitespace-nowrap" style={{ width: 100 }}>Rate ₹</th>
                       <th className="px-1 py-2 text-right whitespace-nowrap" style={{ width: 100 }}>Amount ₹</th>
                       <th className="px-1 py-2 text-center whitespace-normal" style={{ width: 36 }}>Delete</th>
                       {hasSuppliedOrTransporter && <th className="px-1 py-2 text-left whitespace-normal" style={{ width: 80 }}>Supplied to</th>}
                       {hasSuppliedOrTransporter && <th className="px-1 py-2 text-left whitespace-normal" style={{ width: 80 }}>Transporter</th>}
                       {hasLead && <th className="px-1 py-2 text-center whitespace-normal" style={{ width: 68 }}>LEAD KM<br />(2-WAY)</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {shouldGroup ? (
                      <>
                        {categories.map(cat => {
                          const catItems = tableItems.filter(({ item }) => item.category === cat);
                          if (catItems.length === 0) return null;
                          const catTotal = catItems.reduce((sum, { item }) => sum + (item.amount || 0), 0);
                          const categoryArrangementGroups = groupRateItems(
                            catItems.map(({ item }) => item).filter(item => item.arrangementPricing),
                          );

                          let labourSubGroups: Array<{ key: "site" | "plant" | "other"; label: string; items: Array<{ item: LineItem; idx: number }> }> | null = null;
                          if (cat === "labour") {
                            const siteItems = catItems.filter(({ item }) => getLabourSource(item) === "site");
                            const plantItems = catItems.filter(({ item }) => getLabourSource(item) === "plant");
                            const otherItems = catItems.filter(({ item }) => getLabourSource(item) === "other");
                            const present = (siteItems.length ? 1 : 0) + (plantItems.length ? 1 : 0) + (otherItems.length ? 1 : 0);
                            if (present > 1) {
                              labourSubGroups = [];
                              if (siteItems.length) labourSubGroups.push({ key: "site", label: "DPR Site Labour", items: siteItems });
                              if (plantItems.length) labourSubGroups.push({ key: "plant", label: "Plant Shift Manpower", items: plantItems });
                              if (otherItems.length) labourSubGroups.push({ key: "other", label: "Manual / Other", items: otherItems });
                              if (labourFilter !== "all") {
                                labourSubGroups = labourSubGroups.filter(g => g.key === labourFilter);
                              }
                            }
                          }

                          return (
                            <Fragment key={cat}>
                              <tr className={`${getCategoryBadgeClass(cat)} border-b`}>
                                <td colSpan={totalColSpan} className="px-3 py-2 font-semibold text-sm uppercase tracking-wider">
                                  <Badge variant="outline" className={`${getCategoryBadgeClass(cat)} mr-2 no-default-hover-elevate no-default-active-elevate`}>
                                    {catLabels[cat]}
                                  </Badge>
                                  {catItems.length} item{catItems.length !== 1 ? "s" : ""}
                                </td>
                              </tr>
                              {labourSubGroups ? (
                                labourSubGroups.map(grp => {
                                  const grpTotal = grp.items.reduce((sum, { item }) => sum + (item.amount || 0), 0);
                                  const badgeClass = grp.key === "other"
                                    ? "bg-gray-100 text-gray-700 border-gray-300 dark:bg-gray-800/40 dark:text-gray-300 dark:border-gray-600"
                                    : getSiteBadgeClass(grp.key);
                                  return (
                                    <Fragment key={grp.key}>
                                      <tr className="border-b bg-muted/20">
                                        <td colSpan={totalColSpan} className="px-3 py-1.5 text-sm uppercase tracking-wider" data-testid={`row-labour-source-${grp.key}`}>
                                          <Badge variant="outline" className={`text-[12px] mr-2 ${badgeClass} no-default-hover-elevate no-default-active-elevate`} data-testid={`badge-labour-source-${grp.key}`}>
                                            {grp.label}
                                          </Badge>
                                          <span className="text-muted-foreground normal-case">
                                            {grp.items.length} row{grp.items.length !== 1 ? "s" : ""} · Rs. {formatCurrency(grpTotal)}
                                          </span>
                                          <div className="mt-3 flex justify-end border-t pt-3">
                                            <Button type="button" variant="ghost" size="sm" className="min-h-11 text-destructive"
                                              data-testid={`button-remove-labour-source-${grp.key}`}
                                              onClick={() => removeItemGroup(grp.items, grp.label)}>Remove Group</Button>
                                          </div>
                                        </td>
                                      </tr>
                                      <BillDateGroupRows
                                        items={grp.items}
                                        scope={`edit-${cat}-labour-${grp.key}`}
                                        hideSubtotalForGroup={group => !isHistoricalHireEdit && billType === "equipment" && group.items.some(({ item }) => item.source === "hire_group")}
                                        onRemoveGroup={removeItemGroup}
                                        totalColumns={totalColSpan}
                                         totalBillItems={tableItems.length}
                                        expansionMode={dateGroupExpansionMode}
                                        expansionOverrides={dateGroupExpansionOverrides}
                                        onToggle={toggleDateGroup}
                                        renderRow={renderItemRow}
                                        formatDate={formatDate}
                                        formatAmount={formatCurrency}
                                      />
                                    </Fragment>
                                  );
                                })
                              ) : (
                                <BillDateGroupRows
                                  items={catItems}
                                  scope={`edit-${cat}`}
                                  hideSubtotalForGroup={group => !isHistoricalHireEdit && billType === "equipment" && group.items.some(({ item }) => item.source === "hire_group")}
                                  onRemoveGroup={removeItemGroup}
                                  totalColumns={totalColSpan}
                                   totalBillItems={tableItems.length}
                                  expansionMode={dateGroupExpansionMode}
                                  expansionOverrides={dateGroupExpansionOverrides}
                                  onToggle={toggleDateGroup}
                                  renderRow={renderItemRow}
                                  formatDate={formatDate}
                                  formatAmount={formatCurrency}
                                />
                              )}
                              <ArrangementBillOverallTotals
                                groups={categoryArrangementGroups}
                                colSpan={totalColSpan}
                                formatAmount={formatCurrency}
                              />
                              <tr className="border-b bg-muted/40">
                                <td colSpan={labelColSpan} className="px-2 py-2 text-right text-sm font-semibold uppercase" data-testid={`text-subtotal-label-${cat}`}>
                                  {catLabels[cat]} Sub-total
                                </td>
                                <td className="px-2 py-2 text-right text-sm font-semibold" data-testid={`text-subtotal-amount-${cat}`}>Rs. {formatCurrency(catTotal)}</td>
                                 <td colSpan={trailingColSpan}></td>
                              </tr>
                            </Fragment>
                          );
                        })}
                      </>
                    ) : (
                      <>
                        <BillDateGroupRows
                          items={tableItems
                            .filter(({ item }) => {
                            if (item.category !== "labour" || labourFilter === "all" || !showLabourFilter) return true;
                            return getLabourSource(item) === labourFilter;
                            })}
                          scope="edit-all"
                          hideSubtotalForGroup={group => !isHistoricalHireEdit && billType === "equipment" && group.items.some(({ item }) => item.source === "hire_group")}
                          onRemoveGroup={removeItemGroup}
                          totalColumns={totalColSpan}
                           totalBillItems={tableItems.length}
                          expansionMode={dateGroupExpansionMode}
                          expansionOverrides={dateGroupExpansionOverrides}
                          onToggle={toggleDateGroup}
                          renderRow={renderItemRow}
                          formatDate={formatDate}
                          formatAmount={formatCurrency}
                        />
                        <ArrangementBillOverallTotals
                          groups={arrangementGroups}
                          colSpan={totalColSpan}
                          formatAmount={formatCurrency}
                        />
                      </>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-amber-500 bg-amber-50 dark:bg-amber-900/20">
                      <td colSpan={labelColSpan} className="px-2 py-3 text-right font-bold text-base">TOTAL</td>
                      <td className="px-2 py-3 text-right font-bold text-base" data-testid="text-total-amount">Rs. {formatCurrency(totalAmount)}</td>
                      <td colSpan={trailingColSpan}></td>
                    </tr>
                  </tfoot>
                </table>
                </>
              );
            })()}
          </CardContent>
        </Card>}

        {!isHistoricalHireEdit && editingBillId !== null && hireGroups.some(group => group.basis !== "monthly") && (
          <Card className="border-orange-200 dark:border-orange-800" data-testid="nonmonthly-hire-card-summary">
            <CardHeader className="py-3"><CardTitle className="text-sm uppercase tracking-wider">Daily, hourly and trip hire</CardTitle></CardHeader>
            <CardContent className="space-y-3 pt-0">
              {hireGroups.filter(group => group.basis !== "monthly").map(group => {
                const equipment = hireEquipmentFor(group.equipmentId) || {};
                const result = hireCalculated.find(entry => entry.group.id === group.id)?.result;
                const terms = group.savedTerms;
                const latestCardMatch = matchEquipmentHireRateCard(hireRateCards, vendorName, hireEquipmentType(equipment), group.basis as NonMonthlyHireBasis);
                const savedRateCardId = Number(terms?.rateCardId ?? group.rateCardId ?? 0);
                const savedRateCardWasDeleted = hireRateCardsQuery.isSuccess && savedRateCardId > 0 &&
                  !hireRateCards.some(card => Number(card.id) === savedRateCardId);
                const normText = terms?.dieselNorm == null ? "" : ` @ ${terms.dieselNorm} ${terms.dieselNormUnit}`;
                const dieselText = terms?.dieselResponsibility === "hlc" ? "HLC gives" :
                  terms?.dieselResponsibility === "vendor_hlc_norm" ? `Vendor fills, HLC repays${normText}` : "Vendor bears";
                const bata = Number(terms?.operatorBata || 0);
                const activitiesByDate = new Map<string, any[]>();
                activityForGroup(group).filter(activity => activity.source === "dpr_log" || activity.source === "plant_usage").forEach(activity => {
                  const rows = activitiesByDate.get(activity.businessDate) || [];
                  rows.push(activity);
                  activitiesByDate.set(activity.businessDate, rows);
                });
                return (
                  <div key={group.id} className="rounded border p-3 space-y-3" data-testid={`nonmonthly-hire-${group.equipmentId}`}>
                    <div className="grid gap-2 text-sm sm:grid-cols-4">
                      <div><span className="block text-[10px] uppercase text-muted-foreground">Equipment</span><strong>{formatEquipmentOptionLabel(equipment)}</strong></div>
                      <div><span className="block text-[10px] uppercase text-muted-foreground">Rate basis</span><strong>{group.basis}</strong></div>
                      <div><span className="block text-[10px] uppercase text-muted-foreground">Hire amount</span><strong>{result ? `${Number(result.quantity).toFixed(2)} ${group.basis === "daily" ? "days" : group.basis === "hourly" ? "h" : "trips"} × ₹${formatCurrency(group.rate)} = ₹${formatCurrency(result.grossAmount)}` : "Not calculated"}</strong></div>
                      <div><span className="block text-[10px] uppercase text-muted-foreground">Diesel scope</span><strong>{dieselText}</strong></div>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Terms used: {group.basis} ₹{formatCurrency(group.rate)} · {dieselText}
                      {bata > 0 ? ` · Bata ₹${formatCurrency(bata)}/day` : ""}
                      {terms?.source === "rate_card" ? ` · from rate card${terms.appliedBy ? ` (applied by ${terms.appliedBy}${terms.appliedAt ? `, ${new Date(terms.appliedAt).toLocaleString("en-IN")}` : ""})` : " (saved with this bill)"}` : ""}
                    </p>
                    {editingBillId !== null && editingBillStatus === "draft" && group.hireStatementId && (
                      <div className="flex items-center gap-2 flex-wrap">
                        {latestCardMatch.card && <Button type="button" size="sm" variant="outline" data-testid={`button-update-hire-rate-card-${group.equipmentId}`}
                          onClick={() => {
                            setRateCardUpdate({ group, card: latestCardMatch.card! });
                            setRateCardUpdateReason("");
                          }}>Update rates from rate card</Button>}
                        {savedRateCardWasDeleted && <span className="text-xs text-muted-foreground" data-testid={`text-deleted-hire-rate-card-${group.equipmentId}`}>
                          Card deleted — rates kept in this bill
                        </span>}
                      </div>
                    )}
                    {group.basis === "daily" && activitiesByDate.size > 0 && (
                      <div className="space-y-2 rounded border bg-muted/20 p-2" data-testid={`daily-hire-decisions-${group.equipmentId}`}>
                        <p className="text-xs font-semibold">Daily hire days</p>
                        {Array.from(activitiesByDate.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([date]) => {
                          const current = group.dailyDecisions?.find(decision => decision.date === date);
                          const decision = current?.decision || "full_day";
                          return <div key={date} className="grid gap-2 sm:grid-cols-[8rem_10rem_1fr] sm:items-center">
                            <span className="text-xs">{formatDate(date)}</span>
                            <Select value={decision} onValueChange={value => {
                              const updated = (group.dailyDecisions || []).filter(item => item.date !== date);
                              updated.push({ date, decision: value as HireDecision["decision"], reason: current?.reason });
                              patchHireGroup(group.id, { dailyDecisions: updated });
                            }}>
                              <SelectTrigger className="h-8" data-testid={`select-daily-hire-decision-${group.equipmentId}-${date}`}><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="full_day">Full day</SelectItem>
                                <SelectItem value="half_day">Half day</SelectItem>
                                <SelectItem value="exclude">Exclude</SelectItem>
                              </SelectContent>
                            </Select>
                            {decision !== "full_day" && <Input aria-label={`Reason for ${decision} on ${date}`} placeholder="Reason required" value={current?.reason || ""}
                              onChange={event => {
                                const updated = (group.dailyDecisions || []).filter(item => item.date !== date);
                                updated.push({ date, decision, reason: event.target.value });
                                patchHireGroup(group.id, { dailyDecisions: updated });
                              }} data-testid={`input-daily-hire-reason-${group.equipmentId}-${date}`} />}
                          </div>;
                        })}
                      </div>
                    )}
                    {group.basis === "trip" && <div className="space-y-2 rounded border p-2" data-testid={`trip-hire-review-${group.id}`}>
                      <p className="text-xs font-semibold">Trip Candidate Review</p>
                      {activityForGroup(group).filter(activity => activity.entryType === "trip_based").map(activity => {
                        const current = group.tripDecisions.find(decision => decision.source === activity.source && decision.sourceId === activity.sourceId);
                        const update = (patch: Partial<HireGroup["tripDecisions"][number]>) => patchHireGroup(group.id, {
                          tripDecisions: [
                            ...group.tripDecisions.filter(decision => !(decision.source === activity.source && decision.sourceId === activity.sourceId)),
                            { ...current, source: activity.source as HireGroup["tripDecisions"][number]["source"], sourceId: activity.sourceId, ...patch },
                          ],
                        });
                        const delivery = activity.source === "site_material_trip" || activity.source === "bulk_transport_trip";
                        return <div key={`${activity.source}-${activity.sourceId}`} className="space-y-2 rounded border p-2 text-xs">
                          <span>{formatDate(activity.businessDate)} · {activity.site || group.siteName || "Site not recorded"} · {activity.numberOfTrips || 0} trips</span>
                          <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant={current?.selected === true ? "default" : "outline"} onClick={() => update({ selected: true })}>Accept trips</Button>
                            <Button type="button" size="sm" variant={current?.selected === false ? "default" : "outline"} onClick={() => update({ selected: false })}>Exclude</Button>
                            <Input className="w-28" type="number" min="0" aria-label={`Corrected trips ${activity.sourceId}`} placeholder="Trips"
                              value={current?.correctedTrips ?? ""} onChange={event => update({ correctedTrips: event.target.value === "" ? undefined : Number(event.target.value) })} />
                          </div>
                          <Input aria-label={`Trip reason ${activity.sourceId}`} placeholder="Reason / reference for corrections, exclusions or delivery trips"
                            value={current?.remarks || ""} onChange={event => update({ remarks: event.target.value })} />
                          {delivery && hasIncludedOperationalTripOnSameDay(activityForGroup(group), group.tripDecisions, activity) &&
                            <label className="flex items-center gap-2"><input type="checkbox" checked={!!current?.separateFromOperational}
                              onChange={event => update({ separateFromOperational: event.target.checked })} />Separately verified delivery trips</label>}
                        </div>;
                      })}
                    </div>}
                    {terms?.dieselResponsibility === "hlc" && result && (
                      <div className="rounded border bg-muted/30 p-2 text-xs">
                        <strong>HLC diesel: expected {result.diesel.expectedDiesel.toFixed(2)} L · actual {result.diesel.actualDiesel.toFixed(2)} L · excess {result.diesel.suggestedExcess.toFixed(2)} L</strong>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button type="button" size="sm" variant={group.dieselRecoveryDecision === "accept" ? "default" : "outline"}
                            disabled={result.diesel.rateUnavailable || !result.diesel.suggestedRecoveryAmount}
                            onClick={() => patchHireGroup(group.id, { dieselRecoveryDecision: "accept", dieselRecoveryFinalAmount: result.diesel.suggestedRecoveryAmount || 0 })}>Accept HSD recovery</Button>
                          <Button type="button" size="sm" variant={group.dieselRecoveryDecision === "edit" ? "default" : "outline"}
                            onClick={() => patchHireGroup(group.id, { dieselRecoveryDecision: "edit" })}>Edit</Button>
                          <Button type="button" size="sm" variant={group.dieselRecoveryDecision === "ignore" || !group.dieselRecoveryDecision ? "default" : "outline"}
                            onClick={() => patchHireGroup(group.id, { dieselRecoveryDecision: "ignore", dieselRecoveryFinalAmount: 0 })}>No recovery</Button>
                        </div>
                        {group.dieselRecoveryDecision === "edit" && <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          <Input type="number" min="0" placeholder="Final recovery ₹" value={group.dieselRecoveryFinalAmount ?? ""}
                            onChange={event => patchHireGroup(group.id, { dieselRecoveryFinalAmount: event.target.value === "" ? undefined : Number(event.target.value) })} />
                          <Input placeholder="Reason / reference (required)" value={group.dieselRecoveryRemarks || ""}
                            onChange={event => patchHireGroup(group.id, { dieselRecoveryRemarks: event.target.value.toUpperCase() })} />
                        </div>}
                      </div>
                    )}
                    {terms?.dieselResponsibility === "vendor" && result &&
                      renderVendorDieselRecoveryReview(group, result.diesel, `vendor-diesel-recovery-summary-${group.id}`)}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        )}
        {!isHistoricalHireEdit && editingBillId !== null && renderVendorHsdReview(nonMonthlyVendorHsdRows, monthlyVendorHsdRows.length === 0)}

        {!isHistoricalHireEdit && <Card>
          <CardContent className="py-4 space-y-4">
            <div className="space-y-3">
              <p className="text-sm font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider">Adjustments</p>

              {(() => {
                // Equipment bills are still shared itemized bills. If a
                // reviewer adds a material/other-category row to one, GST
                // must follow the categories actually present rather than
                // applying the equipment rate to the whole bill.
                const isGrouped = billType === "all" || billType === "equipment";
                const hasEquipmentItems = equipmentTaxBase !== 0;
                const hasMaterialItems = (categorySubtotals["material"] || 0) !== 0;
                const hasTransportItems = (categorySubtotals["transport"] || 0) !== 0;
                const hasLabourItems = (categorySubtotals["labour"] || 0) !== 0;
                const gstRows = isGrouped
                  ? [
                      ...(hasEquipmentItems ? [{ label: "GST ON EQUIPMENT", rate: gstRateEquipment, setRate: setGstRateEquipment, subtotal: equipmentTaxBase, amount: gstAmountEquipment, testId: "gst-equipment" }] : []),
                      ...(hasMaterialItems ? [{ label: "GST ON MATERIAL", rate: gstRateMaterial, setRate: setGstRateMaterial, subtotal: categorySubtotals["material"] || 0, amount: gstAmountMaterial, testId: "gst-material" }] : []),
                      ...(hasTransportItems ? [{ label: "GST ON TRANSPORT", rate: gstRateTransport, setRate: setGstRateTransport, subtotal: categorySubtotals["transport"] || 0, amount: gstAmountTransport, testId: "gst-transport" }] : []),
                      ...(hasLabourItems ? [{ label: "GST ON LABOUR", rate: gstRateLabour, setRate: setGstRateLabour, subtotal: categorySubtotals["labour"] || 0, amount: gstAmountLabour, testId: "gst-labour" }] : []),
                    ]
                  : (() => {
                       const singleType = billType === "material" ? { label: "GST", rate: gstRateMaterial, setRate: setGstRateMaterial, subtotal: totalAmount, amount: gstAmountMaterial, testId: "gst-material" }
                        : billType === "transport" ? { label: "GST", rate: gstRateTransport, setRate: setGstRateTransport, subtotal: totalAmount, amount: gstAmountTransport, testId: "gst-transport" }
                        : billType === "labour" ? { label: "GST", rate: gstRateLabour, setRate: setGstRateLabour, subtotal: totalAmount, amount: gstAmountLabour, testId: "gst-labour" }
                        : null;
                      return singleType ? [singleType] : [];
                    })();
                return (
                  <>
                    {gstRows.map(row => (
                      <div key={row.testId} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                        <div className="md:col-span-2">
                          <Label className="text-sm uppercase">{row.label}</Label>
                          <p className="text-sm text-muted-foreground">On Rs. {formatCurrency(row.subtotal)}</p>
                        </div>
                        <div>
                          <Label className="text-sm uppercase">Rate %</Label>
                          <Input
                            type="number"
                            step="0.01"
                            value={row.rate || ""}
                            onChange={e => row.setRate(parseFloat(e.target.value) || 0)}
                            placeholder="e.g. 18"
                            onWheel={e => (e.target as HTMLInputElement).blur()}
                            data-testid={`input-${row.testId}-rate`}
                          />
                        </div>
                        <div>
                          <Label className="text-sm uppercase">GST Amount</Label>
                          <p className="text-sm font-semibold text-green-700 dark:text-green-400 pt-2" data-testid={`text-${row.testId}-amount`}>
                            {row.rate ? `+ Rs. ${formatCurrency(row.amount)}` : "—"}
                          </p>
                        </div>
                      </div>
                    ))}

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end border-t pt-3">
                      <div className="md:col-span-2">
                        <Label className="text-sm">{contractorAdvanceSuggestion && hireGroups.length === 0 ? "Other debit / recovery — contractor diesel advance" : "Advance deduction"}</Label>
                        {contractorAdvanceSuggestion && hireGroups.length === 0 && <p className="text-xs text-muted-foreground">
                          {contractorAdvanceSuggestion.amount == null
                            ? `${contractorAdvanceSuggestion.litres.toFixed(2)} L recorded. No purchased diesel rate is available; enter an agreed manual recovery or remove it.`
                            : `${contractorAdvanceSuggestion.litres.toFixed(2)} L × period-weighted purchased diesel rate ₹${contractorAdvanceSuggestion.rate!.toFixed(2)}/L. Review, edit, or remove before saving.`}
                        </p>}
                      </div>
                      <div>
                        <Label className="text-sm">Reason / reference</Label>
                        <Input value={adjustmentLabel} onChange={e => setAdjustmentLabel(e.target.value.toUpperCase())}
                          placeholder="DIESEL ADVANCE / OTHER RECOVERY" data-testid="input-adjustment-label" />
                      </div>
                      <div>
                        <Label className="text-sm uppercase">Amount (negative to deduct)</Label>
                        <Input
                          type="number"
                          step="0.01"
                          value={adjustmentAmount || ""}
                          onChange={e => setAdjustmentAmount(parseFloat(e.target.value) || 0)}
                          placeholder="e.g. -50000"
                          onWheel={e => (e.target as HTMLInputElement).blur()}
                          data-testid="input-adjustment-amount"
                        />
                      </div>
                    </div>

                    <div className="space-y-3 border-t pt-3" data-testid="additional-adjustments">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div>
                          <Label className="text-sm uppercase">Additional deductions / credits</Label>
                          <p className="text-xs text-muted-foreground">Add independent signed adjustments without replacing the primary recovery above.</p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setAdditionalAdjustments(previous => [...previous, { label: "", amount: 0 }])}
                          data-testid="button-add-adjustment"
                        >
                          <Plus className="w-3 h-3 mr-1" /> ADD DEDUCTION / CREDIT
                        </Button>
                      </div>
                      {additionalAdjustments.map((adjustment, index) => (
                        <div
                          key={index}
                          className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
                          data-testid={`additional-adjustment-row-${index}`}
                        >
                          <div className="md:col-span-2">
                            <Label className="text-sm uppercase">Reason / reference</Label>
                            <Input
                              value={adjustment.label}
                              onChange={e => setAdditionalAdjustments(previous => previous.map((entry, entryIndex) =>
                                entryIndex === index ? { ...entry, label: e.target.value.toUpperCase() } : entry,
                              ))}
                              placeholder="CASH ADVANCE / DAMAGES / CREDIT"
                              data-testid={`input-additional-adjustment-label-${index}`}
                            />
                          </div>
                          <div>
                            <Label className="text-sm uppercase">Amount (negative to deduct)</Label>
                            <Input
                              type="number"
                              step="0.01"
                              value={adjustment.amount || ""}
                              onChange={e => setAdditionalAdjustments(previous => previous.map((entry, entryIndex) =>
                                entryIndex === index ? { ...entry, amount: parseFloat(e.target.value) || 0 } : entry,
                              ))}
                              placeholder="e.g. -50000"
                              onWheel={e => (e.target as HTMLInputElement).blur()}
                              data-testid={`input-additional-adjustment-amount-${index}`}
                            />
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="text-destructive"
                            onClick={() => setAdditionalAdjustments(previous => previous.filter((_, entryIndex) => entryIndex !== index))}
                            aria-label={`Remove additional adjustment ${index + 1}`}
                            data-testid={`button-remove-adjustment-${index}`}
                          >
                            <X className="w-4 h-4" />
                          </Button>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                      <div className="md:col-span-2">
                        <Label className="text-sm uppercase">IT TDS</Label>
                          <p className="text-sm text-muted-foreground">On Rs. {formatCurrency(totalTaxBase)}</p>
                      </div>
                      <div>
                        <Label className="text-sm uppercase">Rate %</Label>
                        <Input
                          type="number"
                          step="0.01"
                          value={tdsRate || ""}
                          onChange={e => setTdsRate(parseFloat(e.target.value) || 0)}
                          placeholder="e.g. 2"
                          onWheel={e => (e.target as HTMLInputElement).blur()}
                          data-testid="input-tds-rate"
                        />
                      </div>
                      <div>
                        <Label className="text-sm uppercase">TDS Amount</Label>
                        <p className="text-sm font-semibold text-red-600 dark:text-red-400 pt-2" data-testid="text-tds-amount">
                          {tdsRate ? `- Rs. ${formatCurrency(tdsAmount)}` : "—"}
                        </p>
                      </div>
                    </div>
                  </>
                );
              })()}

              {(totalGstAmount !== 0 || adjustmentAmount !== 0 || additionalAdjustmentTotal !== 0 || tdsAmount !== 0) && (
                <div className="space-y-1 p-3 rounded-md bg-amber-100 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-700">
                  {totalGstAmount !== 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="font-semibold uppercase">TOTAL GST</span>
                      <span className="font-semibold text-green-700 dark:text-green-400">+ Rs. {formatCurrency(totalGstAmount)}</span>
                    </div>
                  )}
                  {adjustmentAmount !== 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="font-semibold uppercase">{adjustmentLabel || "ADVANCE DEDUCTION"}</span>
                      <span className="font-semibold">{adjustmentAmount >= 0 ? "+" : ""} Rs. {formatCurrency(adjustmentAmount)}</span>
                    </div>
                  )}
                  {additionalAdjustments.map((adjustment, index) => adjustment.amount !== 0 && (
                    <div className="flex justify-between text-sm" key={index} data-testid={`text-additional-adjustment-${index}`}>
                      <span className="font-semibold uppercase">{adjustment.label || "ADDITIONAL DEDUCTION / CREDIT"}</span>
                      <span className="font-semibold">{adjustment.amount >= 0 ? "+" : ""} Rs. {formatCurrency(adjustment.amount)}</span>
                    </div>
                  ))}
                  {tdsAmount !== 0 && (
                    <div className="flex justify-between text-sm">
                      <span className="font-semibold uppercase">IT TDS @ {tdsRate}%</span>
                      <span className="font-semibold text-red-600 dark:text-red-400">- Rs. {formatCurrency(tdsAmount)}</span>
                    </div>
                  )}
                  <div className="flex justify-end pt-1 border-t border-amber-400 dark:border-amber-600">
                    <span className="text-base font-bold" data-testid="text-net-total">NET TOTAL: Rs. {formatCurrency(netTotal)}</span>
                  </div>
                </div>
              )}
            </div>
            <div>
              <Label className="text-sm uppercase">Notes / Remarks</Label>
              <Textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                onBlur={e => setNotes(e.target.value.toUpperCase())}
                placeholder="ENTER NOTES OR REMARKS"
                className="uppercase"
                data-testid="input-notes"
              />
            </div>
            {billSaveError && <p role="alert" className="text-sm text-destructive text-right" data-testid="text-bill-save-error">{billSaveError}</p>}
            <div className="flex justify-end gap-2 flex-wrap">
              <WholeBillExportButtons canExport={canExport} position="footer" getSnapshot={getCurrentFormSnapshot} />
              <Button variant="outline" onClick={() => { resetForm(); setView("list"); }} data-testid="button-cancel">
                CANCEL
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={createMutation.isPending || updateMutation.isPending || checkingPossibleDoubles || !!pendingPossibleDoubleSave}
                data-testid="button-save-bill"
              >
                {(createMutation.isPending || updateMutation.isPending || checkingPossibleDoubles) && <Loader2 className="w-4 h-4 animate-spin mr-1" />}
                {editingBillId ? "UPDATE BILL" : "SAVE BILL"}
              </Button>
            </div>
          </CardContent>
        </Card>}

        {isHistoricalHireEdit && <Card data-testid="historical-hire-save-card">
          <CardContent className="space-y-4 py-4">
            <div>
              <Label className="text-sm uppercase">Notes / Remarks</Label>
              <Textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                onBlur={e => setNotes(e.target.value.toUpperCase())}
                placeholder="ENTER NOTES OR REMARKS"
                className="uppercase"
                data-testid="input-notes"
              />
            </div>
            {billSaveError && <p role="alert" className="text-sm text-destructive text-right" data-testid="text-bill-save-error">{billSaveError}</p>}
            <div className="flex justify-end gap-2 flex-wrap">
              <WholeBillExportButtons canExport={canExport} position="footer" getSnapshot={getCurrentFormSnapshot} />
              <Button variant="outline" onClick={() => { resetForm(); setView("list"); }} data-testid="button-cancel">
                CANCEL
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={createMutation.isPending || updateMutation.isPending || checkingPossibleDoubles || !!pendingPossibleDoubleSave}
                data-testid="button-save-bill"
              >
                {(createMutation.isPending || updateMutation.isPending || checkingPossibleDoubles) && <Loader2 className="w-4 h-4 animate-spin mr-1" />}
                UPDATE BILL
              </Button>
            </div>
          </CardContent>
        </Card>}

        <Dialog open={showSetRatesDialog} onOpenChange={setShowSetRatesDialog}>
          <DialogContent className={`${showBulkRateConfirmation ? "max-w-2xl" : "max-w-lg"} max-h-[80vh] overflow-y-auto`}
            onCloseAutoFocus={() => {
              // Radix fires after Presence has removed the closing content,
              // including its exit animation. Never toast over confirmation.
              const message = pendingRateToastRef.current;
              pendingRateToastRef.current = null;
              if (message) toast(message);
            }}>
            {!showBulkRateConfirmation ? <>
            <DialogHeader>
              <DialogTitle>SET RATES</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              {(["equipment", "material", "transport", "labour", "other"] as const).map(cat => {
                const catGroups = uniqueRateGroups.filter(g => g.category === cat);
                if (catGroups.length === 0) return null;
                const catLabel = cat === "equipment" ? "EQUIPMENT" : cat === "material" ? "MATERIAL" : cat === "transport" ? "TRANSPORT" : cat === "labour" ? "LABOUR" : "OTHER";
                return (
                  <div key={cat} className="space-y-3">
                    <div className="flex items-center gap-2 border-b pb-1">
                      <Badge variant="outline" className={`text-[12px] ${getCategoryBadgeClass(cat)} no-default-hover-elevate no-default-active-elevate`}>
                        {catLabel}
                      </Badge>
                      <span className="text-sm text-muted-foreground">{catGroups.length} group{catGroups.length !== 1 ? "s" : ""}</span>
                    </div>
                    {catGroups.map(group => (
                      <div key={group.key} className="border rounded-md p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div>
                            <p className="text-sm font-semibold" data-testid={`text-rate-group-${group.key}`}>{group.groupName}</p>
                            <div className="flex items-center gap-2">
                              <span className="text-sm text-muted-foreground">{group.entryType}</span>
                              <Badge variant="outline" className="text-xs px-1 py-0">{group.unit}</Badge>
                              <span className="text-sm text-muted-foreground">({group.count} row{group.count !== 1 ? "s" : ""})</span>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-3 flex-wrap">
                          {bulkRates[group.key]?.unitOptions?.length > 1 && (
                            <div className="flex-1 min-w-[150px]">
                              <Label className="text-sm">Billing unit</Label>
                              <Select
                                value={bulkRates[group.key]?.targetUnit || group.unit}
                                onValueChange={targetUnit => setBulkRates(prev => {
                                  const current = prev[group.key];
                                  if (!current) return prev;
                                  const normalizedTargetUnit = normalizeRateCardPart(targetUnit);
                                  const option = current.unitOptions.find(candidate =>
                                    normalizeRateCardPart(candidate.unit) === normalizedTargetUnit,
                                  );
                                  return {
                                    ...prev,
                                    [group.key]: {
                                      ...current,
                                      targetUnit: option?.unit || normalizedTargetUnit,
                                      rate: option?.rate || 0,
                                    },
                                  };
                                })}
                              >
                                <SelectTrigger className="h-8 text-sm" data-testid={`select-bulk-unit-${group.key}`}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {bulkRates[group.key].unitOptions.map(option => (
                                    <SelectItem key={option.unit} value={option.unit}>{option.unit}{option.rate > 0 ? ` · ₹${formatCurrency(option.rate)}` : ""}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <p className="text-[11px] text-muted-foreground mt-1">Changing unit resets each row to quantity 1; review before saving.</p>
                            </div>
                          )}
                          <div className="flex-1 min-w-[120px]">
                            <Label className="text-sm uppercase">Rate (₹)</Label>
                            <Input
                              type="number"
                              step="0.01"
                              value={bulkRates[group.key]?.rate || ""}
                              onChange={e => setBulkRates(prev => ({ ...prev, [group.key]: { ...prev[group.key], rate: parseFloat(e.target.value) || 0 } }))}
                              placeholder="0"
                              data-testid={`input-bulk-rate-${group.key}`}
                            />
                          </div>
                          {group.category === "transport" && (
                            <div className="flex-1 min-w-[120px]">
                              <Label className="text-sm">Lead distance (km)</Label>
                              <Input
                                type="number"
                                step="0.01"
                                value={bulkRates[group.key]?.leadDistance || ""}
                                onChange={e => setBulkRates(prev => ({ ...prev, [group.key]: { ...prev[group.key], leadDistance: parseFloat(e.target.value) || 0 } }))}
                                placeholder="0"
                                data-testid={`input-bulk-lead-${group.key}`}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
              <div className="flex justify-end gap-2 pt-2 flex-wrap">
                <Button variant="outline" onClick={() => setShowSetRatesDialog(false)} data-testid="button-cancel-rates">
                  CANCEL
                </Button>
                <Button onClick={applyBulkRates} data-testid="button-apply-rates">
                  <Check className="w-4 h-4 mr-1" /> APPLY RATES
                </Button>
              </div>
            </div>
            </> : <>
            <DialogHeader>
              <DialogTitle>CONFIRM BILLING UNIT CONVERSION</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Review these group-wide changes before applying. Each source row becomes one target unit; no conversion factor is inferred.
              </p>
              {bulkUnitConversions.map(({ group, selection, beforeQuantity, beforeTotal, newTotal }) => (
                <div key={group.key} className="rounded-md border p-3 space-y-1" data-testid={`bulk-unit-confirm-${group.key}`}>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-semibold uppercase">{group.groupName}</span>
                    <Badge variant="outline">{group.count} row{group.count !== 1 ? "s" : ""}</Badge>
                  </div>
                  <p className="text-sm">
                    <span className="font-medium">{beforeQuantity} {group.unit}</span>
                    {" → "}
                    <span className="font-medium">{defaultConvertedQuantity(selection.targetUnit)} {selection.targetUnit}</span>
                    {" @ ₹"}{formatCurrency(selection.rate)}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Before group total: ₹{formatCurrency(beforeTotal)} · New group total: ₹{formatCurrency(newTotal)}
                  </p>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                These edits stay in memory and can be adjusted per row. Nothing is written until the ordinary SAVE BILL action.
              </p>
              <div className="flex justify-end gap-2 pt-2 flex-wrap">
                <Button variant="outline" onClick={() => setShowBulkRateConfirmation(false)} data-testid="button-cancel-unit-conversion">
                  CANCEL
                </Button>
                <Button onClick={confirmBulkRateApplication} data-testid="button-confirm-unit-conversion">
                  <Check className="w-4 h-4 mr-1" /> APPLY CONVERSION
                </Button>
              </div>
            </div>
            </>}
          </DialogContent>
        </Dialog>
        <Dialog open={!!pendingPossibleDoubleSave} onOpenChange={open => {
          if (!open) setPendingPossibleDoubleSave(null);
        }}>
          <DialogContent data-testid="dialog-possible-double-bill">
            <DialogHeader>
              <DialogTitle>Possible double bill</DialogTitle>
            </DialogHeader>
            <div className="space-y-2 rounded-md border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
              {pendingPossibleDoubleSave?.checkError ? (
                <p>{pendingPossibleDoubleSave.checkError}. Save anyway?</p>
              ) : (
                <>
                  {pendingPossibleDoubleSave?.matches.map(match => (
                    <p key={`${match.id}-${match.reason}`} data-testid="text-possible-double-warning">
                      Possible double bill: {match.billNo} (same vendor, amount ₹{formatCurrency(Number(match.totalAmount))}, date {match.billDate ? formatDate(match.billDate) : "not recorded"}{match.reason === "invoice_number" ? ", invoice number matches" : ""}). Save anyway?
                    </p>
                  ))}
                </>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setPendingPossibleDoubleSave(null)} data-testid="button-cancel-possible-double-save">
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => pendingPossibleDoubleSave && saveVendorBill(
                  pendingPossibleDoubleSave.billId,
                  pendingPossibleDoubleSave.data,
                )}
                disabled={!pendingPossibleDoubleSave || createMutation.isPending || updateMutation.isPending}
                data-testid="button-save-possible-double-anyway"
              >
                {createMutation.isPending || updateMutation.isPending ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                Save anyway
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
      </>
    );
  }

  if (view === "detail" && (billDetail || selectedBillId)) {
    const bill = billDetail;
    if (!bill) {
      return (
        <div className="max-w-5xl mx-auto p-4 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      );
    }

    const currentStatusIdx = STATUS_ORDER.indexOf(bill.status as any);
    const nextStatus = currentStatusIdx < STATUS_ORDER.length - 1 ? STATUS_ORDER[currentStatusIdx + 1] : null;
    const canEditBill = !bill.isCancelled && !["approved", "paid"].includes(bill.status) &&
      (user?.isOwner || canEdit) &&
      (!bill.hireStatements?.length ||
        (bill.status === "draft" && bill.hireStatements.every(s => s.status === "draft")));
    const canChangeBillDate = !bill.isCancelled && (user?.isOwner || canEdit);
    const auditEntries = billAuditHistory.data || [];
    const voidAudit = auditEntries.find(entry => entry.action === "void");
    const verifierAudit = auditEntries.find(entry =>
      (entry.newValues as Record<string, unknown> | null)?.status === "verified",
    );
    const verifierIsCurrentUser = verifierAudit?.userId != null
      ? verifierAudit.userId === user?.id
      : !!normalizeVendorBillActorName(bill.verifiedBy) &&
        normalizeVendorBillActorName(bill.verifiedBy) ===
          normalizeVendorBillActorName(user?.fullName);
    const isBillRaiser = bill.authorUserId != null && bill.authorUserId === user?.id;
    const canApproveThisBill = !!user?.isOwner || (!isBillRaiser && !verifierIsCurrentUser);
    const canAdvanceStatus = nextStatus != null &&
      featureCan("vendor_bills", vendorBillStatusAction(nextStatus)) &&
      (nextStatus !== "approved" || canApproveThisBill);
    const auditDateLabel = (value: AuditLog["createdAt"]) =>
      value ? new Date(value).toLocaleString() : "time unavailable";
    const hasPersistedHireStatements = Array.isArray((bill as any).hireStatements) && (bill as any).hireStatements.length > 0;
    const savedHireOutputs = ((bill as any).hireStatements || []).map((statement: any, index: number) =>
      buildSavedEquipmentHireBillOutput({
        ...bill, hireStatements: [statement],
        hireReview: projectHireReview(statement, bill),
        // Bill-wide net must not be repeated once for each statement.
        ...(index > 0 ? { netPayableAmount: undefined } : {}),
      }, logoFile, companyShortName, companyName));
    const detailFinancials = getBillFinancialTotals(bill);
    const detailVendorName = vendorDisplayName(bill);
    const detailSiteName = (bill as any).siteName ||
      (bill.siteId == null
        ? (bill as any).siteScopeConfirmed === true ? "ALL SITES" : "Not recorded"
        : sites?.find(site => Number(site.id) === Number(bill.siteId))?.name || `Site #${bill.siteId}`);
    const savedHireTerms = deduplicateEquipmentHireTerms(
      ((bill as any).hireStatements || []).map((statement: any, index: number) => {
        const review = projectHireReview(statement, bill);
        const output = savedHireOutputs[index];
        const data = output?.data;
        const basis = String(review.basis || "").toLowerCase();
        const rateUnit = ({ monthly: "Month", daily: "Day", hourly: "Hour", trip: "Trip" } as Record<string, string>)[basis] || "unit not recorded";
        const norm = data?.consumptionNorm == null ? null : Number(data.consumptionNorm);
        return {
          key: statement.id ?? index,
          equipmentId: statement.equipmentId,
          name: review.name || data?.equipmentName || "Equipment",
          masterReference: review.masterReference,
          basis: basis ? basis[0].toUpperCase() + basis.slice(1) : "Not recorded",
          rate: review.rate,
          rateUnit,
          divisor: basis === "monthly" ? review.divisor : null,
          norm: norm != null && Number.isFinite(norm) ? norm : null,
          normUnit: data?.consumptionRateUnit || "",
        };
      }),
    );
    const screenDetailFinancials = projectSavedHireDetailFinancials(bill, detailFinancials) || detailFinancials;
    const screenFinancialRows = reconcileDraftHireNetPayableRows(
      bill,
      buildSavedBillPresentationRows(bill, screenDetailFinancials).map(sourceRow => {
        const row = { ...sourceRow };
        if (String(bill.billType || "").toLowerCase() !== "equipment") return row;
        if (row.reason) {
          if (row.reason.trim().toLowerCase() === `reason: ${row.label}`.toLowerCase()) row.reason = "";
          row.reason = row.reason
            .replace(/(?:\s*·\s*)?Date\/decision: Not recorded/gi, "")
            .replace(/\s*·\s*·/g, " · ")
            .trim();
        }
        if (row.label.trim().toLowerCase() === "advance adjustment") {
          const advanceDetails = ((bill as any).hireStatements || []).flatMap((statement: any) => {
            const adjustments = statement.calculationSnapshot?.adjustments || {};
            if (Number(adjustments.advanceAdjustment || 0) <= 0) return [];
            const equipment = statement.equipmentName || (statement.equipmentId ? `Equipment #${statement.equipmentId}` : "");
            const details = [
              equipment,
              adjustments.advanceAdjustmentReason ? `Reason: ${adjustments.advanceAdjustmentReason}` : "",
              adjustments.advanceAdjustmentDate ? `Payment date: ${formatDate(adjustments.advanceAdjustmentDate)}` : "",
            ].filter(Boolean);
            return details.length ? [details.join(" · ")] : [];
          });
          if (advanceDetails.length) row.reason = advanceDetails.join("\n");
        }
        return row;
      }),
    );
    const hasNonMonthlyHireBill = isSavedNonMonthlyHireBill(bill);
    const savedHireTableGroups = hasNonMonthlyHireBill ? savedHireBillRows(bill) : [];
    const savedHireDateGroupLabel = (date: string) => {
      return date === "unknown" ? date : formatDate(date);
    };
    const savedHireGross = savedHireTableGroups.reduce((sum, group) => sum + group.total, 0);
    const savedHireWorkTotal = savedHireTableGroups.reduce((sum, group) => sum + group.hireAmount, 0);
    const savedHireDieselTotal = savedHireTableGroups.reduce((sum, group) => sum + group.dieselAmount, 0);
    const renderSavedHireItemsTable = () => {
      let number = 0;
      const adjustmentRows = screenFinancialRows.filter(row => row.kind !== "gross");
      return <table className="w-full min-w-[900px] lg:min-w-0 table-fixed text-sm" style={{ tableLayout: "fixed" }} data-testid="saved-hire-items-table">
        <colgroup>
          <col style={{ width: "4%" }} /><col style={{ width: "10%" }} />
          <col style={{ width: "9%" }} /><col style={{ width: "22%" }} />
          <col style={{ width: "6%" }} /><col style={{ width: "5%" }} />
          <col style={{ width: "10%" }} /><col style={{ width: "10%" }} />
          <col style={{ width: "10%" }} /><col style={{ width: "14%" }} />
        </colgroup>
        <thead>
          <tr className="border-b text-xs text-muted-foreground uppercase">
            <th className="whitespace-nowrap px-1 py-2 text-left">#</th><th className="whitespace-nowrap px-1 py-2 text-left">Date</th>
            <th className="px-1 py-2 text-left">Site</th>
            <th className="px-1 py-2 text-left">Description</th><th className="whitespace-nowrap px-1 py-2 text-right">Qty</th>
            <th className="whitespace-nowrap px-1 py-2 text-left">Unit</th><th className="whitespace-nowrap px-1 py-2 text-right">Rate ₹</th>
            <th className="whitespace-nowrap px-1 py-2 text-right">Hire ₹</th><th className="whitespace-nowrap px-1 py-2 text-right">Diesel ₹</th>
            <th className="whitespace-nowrap px-1 py-2 text-right">Total ₹</th>
          </tr>
        </thead>
        <tbody>
          {savedHireTableGroups.map(group => <Fragment key={group.date}>
            <tr className="border-b bg-muted/40" data-testid={`saved-hire-date-${group.date}`}>
              <td colSpan={10} className="px-3 py-2 font-semibold">{savedHireDateGroupLabel(group.date)} · {group.hireCount} items</td>
            </tr>
            {group.rows.map(entry => {
              const item = entry.item;
              const source = String(item?.source || "");
              const isHire = isSavedHireLine(bill, item);
              const isDiesel = source.startsWith(SAVED_HIRE_DIESEL_PREFIX);
              const site = parseSiteBadge(item)?.label || item.siteName || "";
              if (isHire) {
                const trips = Number(entry.tripCount || 0);
                const description = savedHireDisplayDescription(bill, item, trips);
                return <Fragment key={item.id || entry.index}>
                  <tr className={entry.pairedDiesel ? "border-b-0" : "border-b"} data-testid={`saved-hire-line-${entry.index}`}>
                    <td className="whitespace-nowrap px-1 py-2">{++number}</td>
                    <td className="whitespace-nowrap px-1 py-2">{formatDate(item.date)}</td>
                    <td className="break-words px-1 py-2">{site}</td>
                    <td className="break-words px-1 py-2 font-medium">{description}</td>
                    <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">{formatQty(item.qty)}</td>
                    <td className="whitespace-nowrap px-1 py-2">{item.unit || ""}</td>
                    <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">{formatCurrency(item.rate)}</td>
                    <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">{formatCurrency(item.amount)}</td>
                    <td className="whitespace-nowrap px-1 py-2"></td>
                    <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">{entry.pairedDiesel ? "" : formatCurrency(item.amount)}</td>
                  </tr>
                  {entry.pairedDiesel && <tr className="border-b" data-testid={`saved-hire-diesel-${entry.index}`}>
                    <td className="px-1 py-2"></td><td className="px-1 py-2"></td>
                    <td className="px-1 py-2"></td>
                    <td className="break-words px-1 py-2 pl-3">{entry.pairedDiesel.description || "Diesel reimbursement"}</td>
                    <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">{(Number(entry.pairedDiesel.qty) || 0).toFixed(2)}</td>
                    <td className="whitespace-nowrap px-1 py-2">{entry.pairedDiesel.unit || "L"}</td>
                    <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">{formatCurrency(entry.pairedDiesel.rate)}</td>
                    <td className="px-1 py-2"></td>
                    <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">{formatCurrency(entry.pairedDiesel.amount)}</td>
                    <td className="whitespace-nowrap px-1 py-2 text-right font-semibold tabular-nums">
                      {formatCurrency((Number(item.amount) || 0) + (Number(entry.pairedDiesel.amount) || 0))}
                    </td>
                  </tr>}
                </Fragment>;
              }
              return <tr key={item.id || entry.index} className="border-b" data-testid={`saved-hire-other-line-${entry.index}`}>
                <td className="whitespace-nowrap px-1 py-2">{isDiesel ? "" : ++number}</td>
                <td className="whitespace-nowrap px-1 py-2">{formatDate(item.date)}</td>
                <td className="break-words px-1 py-2">{site}</td>
                <td className={`break-words px-1 py-2 ${isDiesel ? "pl-3" : ""}`}>{item.description || ""}</td>
                <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">{isDiesel ? (Number(item.qty) || 0).toFixed(2) : formatQty(item.qty)}</td>
                <td className="whitespace-nowrap px-1 py-2">{item.unit || (isDiesel ? "L" : "")}</td>
                <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">{formatCurrency(item.rate)}</td>
                <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums"></td>
                <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">{isDiesel ? formatCurrency(item.amount) : ""}</td>
                <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">{formatCurrency(item.amount)}</td>
              </tr>;
            })}
            <tr className="border-b bg-muted/30 font-semibold" data-testid={`saved-hire-subtotal-${group.date}`}>
              <td colSpan={7} className="px-1 py-2 text-right">Sub-total {savedHireDateGroupLabel(group.date)}</td>
              <td className="px-1 py-2 text-right tabular-nums">{formatCurrency(group.hireAmount)}</td>
              <td className="px-1 py-2 text-right tabular-nums">{formatCurrency(group.dieselAmount)}</td>
              <td className="px-1 py-2 text-right tabular-nums">{formatCurrency(group.total)}</td>
            </tr>
          </Fragment>)}
        </tbody>
        <tfoot>
          <tr className="border-t" data-testid="saved-hire-total-hire">
            <td colSpan={9} className="px-1 py-2 text-right font-semibold">Total hire / work</td>
            <td className="px-1 py-2 text-right tabular-nums">{formatCurrency(savedHireWorkTotal)}</td>
          </tr>
          <tr className="border-t" data-testid="saved-hire-total-diesel">
            <td colSpan={9} className="px-1 py-2 text-right font-semibold">Total diesel</td>
            <td className="px-1 py-2 text-right tabular-nums">{formatCurrency(savedHireDieselTotal)}</td>
          </tr>
          <tr className="border-t-2 border-amber-600 bg-amber-50 font-bold dark:bg-amber-900/20" data-testid="saved-hire-total-row">
            <td colSpan={9} className="px-1 py-3 text-right">Gross</td>
            <td className="px-1 py-3 text-right tabular-nums">{formatCurrency(savedHireGross)}</td>
          </tr>
          {adjustmentRows.length > 0 && <>
            <tr data-testid="saved-hire-adjustments-heading">
              <td colSpan={10} className="border-t px-1 py-2 text-sm font-semibold uppercase">Adjustments</td>
            </tr>
            {adjustmentRows.map((row, index) => {
              const negative = row.amount < 0;
              const highlighted = row.kind === "net";
              const tone = row.kind === "gst" || row.kind === "credit"
                ? "text-green-700 dark:text-green-400"
                : row.kind === "deduction" || row.kind === "tds"
                  ? "text-red-600 dark:text-red-400"
                  : "text-foreground";
              return <tr key={`${row.kind}-${index}`}
                className={highlighted ? "border-t-2 border-amber-600 font-bold" : ""}
                data-testid={`saved-hire-adjustment-${row.kind}-${index}`}>
                <td colSpan={9} className={`px-1 py-2 text-right ${tone}`}>
                  <span className="font-semibold uppercase">{row.label}</span>
                  {row.reason && <span className="ml-2 whitespace-pre-line text-xs font-normal normal-case text-muted-foreground">{row.reason}</span>}
                </td>
                <td className={`whitespace-nowrap px-1 py-2 text-right tabular-nums ${tone}`}>
                  {highlighted ? `Rs. ${formatCurrency(row.amount)}` : `${negative ? "−" : "+"} Rs. ${formatCurrency(Math.abs(row.amount))}`}
                </td>
              </tr>;
            })}
          </>}
        </tfoot>
      </table>;
    };
    const detailSubtotals: Record<string, number> = {};
    bill.items.forEach((item: any) => {
      const category = item.category || "other";
      detailSubtotals[category] = (detailSubtotals[category] || 0) + (Number(item.amount) || 0);
    });
    const getCurrentDetailSnapshot = (): WholeBillSnapshot => {
      const b = bill as any;
      const type = String(bill.billType || "").toLowerCase();
      const shouldGroup = computeCategorySubTotals(bill.items).length > 1;
      const historicalHire = type === "equipment" && hasPersistedHireStatements &&
        !b.hireStatements.some((statement: any) => statement.calculationSnapshot?.billingIntegration === "vb10_automatic");
      const outputs = savedHireOutputs.flatMap((output: ReturnType<typeof buildSavedEquipmentHireBillOutput>) =>
        output ? [output.data] : []);
      const savedHireTable = hasNonMonthlyHireBill ? (() => {
        let number = 0;
        return {
          groups: savedHireTableGroups.map(group => ({
            label: savedHireDateGroupLabel(group.date),
            hireCount: group.hireCount,
            hireAmount: group.hireAmount,
            dieselAmount: group.dieselAmount,
            total: group.total,
            rows: group.rows.flatMap(entry => {
              const item = entry.item;
              const source = String(item?.source || "");
              const isHire = isSavedHireLine(bill, item);
              const isDiesel = source.startsWith(SAVED_HIRE_DIESEL_PREFIX);
              const site = parseSiteBadge(item)?.label || item.siteName || "";
              if (isHire) {
                const trips = Number(entry.tripCount || 0);
                const description = savedHireDisplayDescription(bill, item, trips);
                const hireRow = [
                  ++number, formatDate(item.date), site, description,
                  formatQty(item.qty), item.unit || "", item.rate ?? "",
                  Number(item.amount) || 0, "", entry.pairedDiesel ? "" : Number(item.amount) || 0,
                ];
                if (!entry.pairedDiesel) return [hireRow];
                const diesel = entry.pairedDiesel;
                return [hireRow, [
                  "", "", "", diesel.description || "Diesel reimbursement",
                  (Number(diesel.qty) || 0).toFixed(2), diesel.unit || "L", diesel.rate ?? "", "",
                  Number(diesel.amount) || 0, (Number(item.amount) || 0) + (Number(diesel.amount) || 0),
                ]];
              }
              return [[
                isDiesel ? "" : ++number, formatDate(item.date), site, item.description || "",
                isDiesel ? (Number(item.qty) || 0).toFixed(2) : formatQty(item.qty),
                item.unit || (isDiesel ? "L" : ""), item.rate ?? "",
                "", isDiesel ? Number(item.amount) || 0 : "", Number(item.amount) || 0,
              ]];
            }),
          })),
          hireAmount: savedHireWorkTotal,
          dieselAmount: savedHireDieselTotal,
          gross: savedHireGross,
        };
      })() : undefined;
      return {
        companyName, companyShortName, logoFile, vendorName: detailVendorName, billNo: bill.billNo, billDate: bill.billDate,
        periodFrom: bill.periodFrom || "", periodTo: bill.periodTo || "",
        site: b.siteName || (b.siteId == null ? "All sites" : sites?.find(site => site.id === b.siteId)?.name || ""),
        equipmentType: Array.from(new Set((b.hireStatements || [])
          .map((statement: any) => String(statement.equipmentType || "").trim()).filter(Boolean))).join(", ") || undefined,
        billType: type, billTypeLabel: savedBillContentsTypeLabel(bill), saved: true, status: bill.status,
        vendorMasterDetails: b.vendorMasterDetails ?? null,
        paymentInfo: {
          amountPaid: b.amountPaid == null ? null : Number(b.amountPaid),
          balance: vendorBillBalance(
            b.netPayableAmount == null ? detailFinancials.netTotal : Number(b.netPayableAmount),
            b.amountPaid == null ? null : Number(b.amountPaid),
            b.settlementType,
          ),
          settlementType: b.settlementType ?? null,
          settlementAmount: b.settlementAmount == null ? null : Number(b.settlementAmount),
          settlementReason: b.settlementReason ?? null,
        },
        generatedAt: new Date().toISOString(), notes: bill.notes || "",
        financialRows: buildSavedBillPresentationRows(b, detailFinancials),
        hireReviews: projectBillHireReviews(b),
        hireStatementDetails: outputs.map(hireStatementExportFromData),
        sections: projectVendorBillPageItems({
          items: bill.items, subtotals: detailSubtotals, shouldGroup, billType: type, total: detailFinancials.totalAmount,
          companyShortName,
          getLabourSource: item => getLabourSource({ siteName: item.siteName, description: item.description || "" }),
          getSiteLabel: item => parseSiteBadge({ ...item, description: item.description || "" })?.label || null,
          formatDate,
        }),
        calendars: hasPersistedHireStatements
          ? savedHireOutputs.flatMap((output: ReturnType<typeof buildSavedEquipmentHireBillOutput>, index: number) => {
            if (!output) return [{
              equipmentName: b.hireStatements[index]?.equipmentName || "Equipment",
              equipmentType: b.hireStatements[index]?.equipmentType || undefined,
              periodFrom: b.hireStatements[index]?.periodFrom || bill.periodFrom || "",
              periodTo: b.hireStatements[index]?.periodTo || bill.periodTo || "", rows: [],
              unavailableReason: "Frozen daily activity is unavailable for this historical bill.",
            }];
            return [{
              equipmentName: output.data.equipmentName, periodFrom: output.data.periodFrom, periodTo: output.data.periodTo,
              equipmentType: output.data.equipmentType,
              rows: output.rows, dieselResponsibility: output.data.dieselResponsibility,
              consumptionNorm: output.data.consumptionNorm, meterType: output.data.meterType,
              breakdown: String(b.hireStatements[index]?.status || "").toLowerCase() === "approved" || bill.status !== "draft"
                ? historicalHireSheetRows(b.hireStatements[index]?.calculationSnapshot, date => formatDate(date), formatCurrency)
                : undefined,
              unavailableReason: output.hasFrozenDailyRows ? undefined : "Frozen daily activity is unavailable for this historical bill.",
            }];
          })
          : readCalendars([`detail|${bill.id}|${bill.periodFrom}|${bill.periodTo}`]),
        savedHireTable,
        totals: historicalHire && outputs.length
          ? displayedHireTotals(outputs, b.netPayableAmount == null ? undefined : Number(b.netPayableAmount))
          : {
            subtotal: detailFinancials.totalAmount, totalGst: detailFinancials.totalGst,
            gst: detailFinancials.gstRows,
            adjustments: [
              { label: b.adjustmentLabel || "ADVANCE DEDUCTION", amount: detailFinancials.primaryAdjustment },
              ...detailFinancials.additional.map(adjustment => ({
                label: adjustment.label || "ADDITIONAL DEDUCTION / CREDIT", amount: adjustment.amount,
              })),
            ],
            tds: { label: `IT TDS @ ${Number(b.tdsRate) || 0}%`, amount: -detailFinancials.tds },
            netPayable: detailFinancials.netTotal,
          },
      };
    };

    return (
      <div className="max-w-5xl mx-auto space-y-4 p-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="icon" onClick={() => {
              if (payablesReturnTo) setLocation(payablesReturnTo);
              else { setSelectedBillId(null); setView("list"); }
            }} data-testid="button-back-detail">
              <ChevronLeft className="w-5 h-5" />
            </Button>
            <h1 className="text-xl font-bold" data-testid="text-detail-title">BILL DETAIL</h1>
          </div>
          <div className="flex gap-2 flex-wrap items-center">
            {!hasNonMonthlyHireBill && canExport && String(bill.billType || "").toLowerCase() === "equipment" && (bill as any).hireStatements?.length === 1 && <EquipmentHireBillDetailOutput bill={bill} output={savedHireOutputs[0]} showExports={false} />}
            {canExport && <Button variant="outline" size="sm" onClick={() => handlePrint(bill)} data-testid="button-print">
              <Printer className="w-4 h-4 mr-1" /> PRINT
            </Button>}
            {canEditBill && (
              <Button
                variant="default"
                size="sm"
                onClick={() => handleEditBill(bill)}
                data-testid="button-edit-bill"
              >
                <Edit className="w-4 h-4 mr-1" /> EDIT
              </Button>
            )}
          </div>
        </div>
        {!bill.isCancelled && ["approved", "paid"].includes(bill.status) && <p
          role="note"
          className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/20 dark:text-amber-200"
          data-testid="text-approved-paid-edit-locked"
        >
          This bill is approved/paid. Use Reopen (Owner) or the Owner correction buttons.
        </p>}

        <Card>
          <CardContent className="py-4 space-y-4">
            <div className="flex justify-between items-start flex-wrap gap-3">
              <div>
                <p className="text-sm text-muted-foreground uppercase">Vendor</p>
                <p className="text-xl font-bold entity-name" data-testid="text-vendor-name">{detailVendorName}</p>
                {vendorBillMasterTopRows(bill.vendorMasterDetails).length > 0 && (
                  <dl className="mt-1 space-y-0.5 text-sm text-muted-foreground" data-testid="vendor-master-top-details">
                    {vendorBillMasterTopRows(bill.vendorMasterDetails).map(({ label, value }) => (
                      <div key={label} className="flex flex-wrap gap-x-1">
                        <dt className="font-medium">{label}:</dt><dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {savedHireTerms.length > 0 && !hasNonMonthlyHireBill && <div className="mt-2 space-y-1 rounded-md bg-muted/30 p-2 text-xs" data-testid="equipment-hire-header-details">
                  <p className="font-semibold">Equipment hire terms</p>
                  {savedHireTerms.map((term: any) => <div key={term.key} className="flex flex-wrap gap-x-4 gap-y-1">
                    <strong>{term.name}</strong>
                    <span>Equipment Master reference: {term.masterReference ?? "—"}</span>
                    <span>Hire basis: {term.basis}</span>
                    <span>Rate / unit: {term.rate == null ? "—" : `₹${formatCurrency(term.rate)} / ${term.rateUnit}`}</span>
                    {term.divisor && <span>Monthly divisor: {term.divisor}</span>}
                    <span>Diesel norm: {term.norm == null ? "—" : `${formatCurrency(term.norm)}${term.normUnit ? ` ${term.normUnit}` : " (unit not recorded)"}`}</span>
                  </div>)}
                </div>}
              </div>
              <Badge variant="outline" className={`uppercase text-sm ${getStatusBadgeClass(bill.isCancelled ? "voided" : bill.status)} no-default-hover-elevate no-default-active-elevate`} data-testid="badge-bill-status">
                {bill.isCancelled ? "VOID" : bill.status}
              </Badge>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <div>
                <p className="text-sm text-muted-foreground uppercase">Bill Number</p>
                <p className="text-sm font-semibold" data-testid="text-bill-no">{bill.billNo}</p>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-sm text-muted-foreground uppercase">Bill Date</p>
                  {canChangeBillDate && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-1.5 text-xs"
                      onClick={() => {
                        setBillDateDraft(bill.billDate);
                        setBillDateReason("");
                        setShowBillDateDialog(true);
                      }}
                      data-testid="button-change-bill-date"
                    >
                      <Edit className="w-3 h-3 mr-1" /> CHANGE
                    </Button>
                  )}
                </div>
                <p className="text-sm font-semibold" data-testid="text-bill-date">{formatDate(bill.billDate)}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground uppercase">Bill Type</p>
                <p className="text-sm font-semibold" data-testid="text-bill-type">{savedBillContentsTypeLabel(bill)}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground uppercase">Period</p>
                <p className="text-sm font-semibold" data-testid="text-period">
                  {bill.periodFrom && bill.periodTo ? `${formatDate(bill.periodFrom)} to ${formatDate(bill.periodTo)}` : "-"}
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground uppercase">Site</p>
                <div className="flex items-center gap-1">
                  <p className="text-sm font-semibold entity-name" data-testid="text-bill-site">{detailSiteName}</p>
                  <VendorBillSiteCorrection bill={bill} sites={sites || []} isOwner={!!user?.isOwner} />
                </div>
              </div>
            </div>

            <VendorRunningStatement bill={bill} bills={bills || []} />
            {/* 06M-A: Payment Mode / Paid By — entry preferred once PAID, shown
                whenever recorded payment details exist. No payment evidence/QR upload here. */}
            {(hasCumulativeVendorPayment(bill.billType) || bill.status === "paid" || bill.amountPaid != null || (bill as any).paymentMode || (bill as any).paidBy) && (
              <VendorBillPaymentDetails
                key={bill.id}
                bill={bill}
                canEditPayment={canMarkPaid && !bill.isCancelled && ["approved", "paid"].includes(bill.status)}
                canRecordMissingPaidAmount={!!user?.isOwner && !bill.isCancelled}
              />
            )}
            <VendorBillOwnerCorrections bill={bill} isOwner={!!user?.isOwner} />

            {hireVerificationHsdNotice?.billId === bill.id && <div
              role="alert"
              className="space-y-3 rounded border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/20"
              data-testid="hire-verification-hsd-notice"
            >
              <p className="font-semibold">Verification is blocked until the {companyShortName} diesel reconciliation has a disposition for:</p>
              <ul className="list-inside list-disc">
                {hireVerificationHsdNotice.months.map(month => <li key={month.key}>{month.label}</li>)}
              </ul>
              <p>For each listed month, choose Accept Suggested, Edit, or No Recovery in its reconciliation.</p>
              {canEditBill && <div className="flex flex-wrap gap-2">
                {hireVerificationHsdNotice.months.map(month => <Button
                  key={month.key}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    scrolledHsdReconciliationRef.current = null;
                    setPendingHsdReconciliation({ billId: bill.id, monthKey: month.key });
                    handleEditBill(bill);
                  }}
                >
                  Open {month.label} reconciliation
                </Button>)}
              </div>}
            </div>}

            {!bill.isCancelled && <div className="border-t pt-4">
              <p className="text-sm font-semibold text-amber-600 dark:text-amber-400 mb-2">Status Progress</p>
              {renderStatusSteps(bill.status, {
                createdAt: bill.createdAt,
                authorName: bill.authorName,
                verifiedAt: bill.verifiedAt,
                verifiedBy: bill.verifiedBy,
                approvedAt: bill.approvedAt,
                approvedBy: bill.approvedBy,
                paidAt: bill.paidAt,
                paymentRecordedBy: (bill as any).paymentRecordedBy,
                paymentAccountKey: (bill as any).paymentAccountKey,
              })}
            </div>}

            <div className="flex gap-2 pt-2 flex-wrap">
              {canAdvanceStatus && !bill.isCancelled && nextStatus && (
                <Button
                  size="sm"
                  onClick={() => handleStatusChange(bill.id, nextStatus)}
                  disabled={statusMutation.isPending}
                  data-testid="button-advance-status"
                >
                  {statusMutation.isPending && <Loader2 className="w-3 h-3 animate-spin mr-1" />}
                  MARK AS {nextStatus.toUpperCase()}
                </Button>
              )}
              {user?.isOwner && !bill.isCancelled && ["approved", "paid"].includes(bill.status) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setReopenBillReason("");
                    setReopenBillAction({ billId: bill.id, billNo: bill.billNo });
                  }}
                  disabled={statusMutation.isPending}
                  data-testid="button-reopen-bill"
                >
                  REOPEN AS DRAFT
                </Button>
              )}
              {canVoid && !bill.isCancelled && (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => setVoidBillAction({ billId: bill.id, billNo: bill.billNo })}
                  data-testid="button-void-bill"
                >
                  VOID BILL
                </Button>
              )}
              <AuditHistoryButton
                variant="outline"
                size="sm"
                onClick={() => setShowBillHistory(true)}
                data-testid="button-bill-history"
              >
                <History className="w-3 h-3 mr-1" /> HISTORY
              </AuditHistoryButton>
              {canDelete && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive"
                  onClick={() => handleDeleteBill(bill)}
                  disabled={deleteMutation.isPending}
                  data-testid="button-delete-bill"
                >
                  {deleteMutation.isPending && <Loader2 className="w-3 h-3 animate-spin mr-1" />}
                  <Trash2 className="w-3 h-3 mr-1" /> DELETE BILL
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {bill.isCancelled && canReadAuditHistory && <div className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100" data-testid="bill-void-audit">
          <p className="font-semibold">VOID</p>
          <p>
            Voided by <strong>{voidAudit?.userName || "Audit actor unavailable"}</strong>
            {voidAudit && ` · ${auditDateLabel(voidAudit.createdAt)}`}
          </p>
          <p>Reason: {voidAudit?.reason || bill.cancellationReason || "Reason unavailable"}</p>
        </div>}

        {voidBillAction && (
          <CancelDialog
            open
            onOpenChange={(open) => { if (!open) setVoidBillAction(null); }}
            cancelUrl={`/api/vendor-bills/${voidBillAction.billId}/void`}
            recordLabel={`Bill ${voidBillAction.billNo}`}
            invalidateQueryKeys={["/api/vendor-bills", "/api/audit-logs"]}
            onCancelled={() => setVoidBillAction(null)}
            actionLabel="Void"
            actionPastTense="voided"
            dialogTitle="Void vendor bill"
            reasonLabel="Reason for voiding *"
          />
        )}

        <HistoryDialog
          open={showBillHistory}
          onOpenChange={setShowBillHistory}
          module="vendor_bills"
          transactionId={bill.id}
          recordLabel={`Bill ${bill.billNo}`}
        />

        <Dialog open={!!pendingPaidStatus} onOpenChange={(open) => {
          if (!open) {
            setPendingPaidStatus(null);
            setPaidStatusAmount("");
            setPaidSettlementType("carried_forward");
            setPaidSettlementReason("");
          }
        }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Mark bill paid</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              Confirm the actual bank amount for bill {pendingPaidStatus?.billNo}. This amount is saved as entered; bill totals are not changed.
            </p>
            <div className="space-y-2">
              <Label htmlFor="vendor-bill-paid-status-amount">Amount paid (₹)</Label>
              <Input
                id="vendor-bill-paid-status-amount"
                type="number"
                min="0"
                step="0.01"
                value={paidStatusAmount}
                onChange={event => setPaidStatusAmount(event.target.value)}
                data-testid="input-vendor-bill-paid-status-amount"
              />
              {paidStatusAmount !== "" && Number.isFinite(paidStatusAmountNumber) && pendingPaidStatus && (
                <p className="text-xs text-muted-foreground" data-testid="text-vendor-bill-payment-difference">
                  {paidStatusDifference === 0
                    ? `Matches net payable ₹${formatCurrency(pendingPaidStatus.netPayable)}`
                    : paidStatusDifference > 0
                      ? `Short paid by ₹${formatCurrency(paidStatusDifference)}`
                      : `Paid ₹${formatCurrency(Math.abs(paidStatusDifference))} more than net payable`}
                </p>
              )}
            </div>
            {paidStatusNeedsSettlement && (
              <div className="space-y-3 rounded-md border p-3" data-testid="section-vendor-bill-settlement">
                <p className="text-sm font-medium">How should this difference be handled?</p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Settlement choice">
                  {paidStatusRoundOffAllowed && (
                    <Button
                      type="button"
                      size="sm"
                      variant={paidSettlementType === "rounded_off" ? "default" : "outline"}
                      aria-pressed={paidSettlementType === "rounded_off"}
                      onClick={() => setPaidSettlementType("rounded_off")}
                      data-testid="button-settlement-rounded-off"
                    >Round off / settle</Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant={paidSettlementType === "carried_forward" ? "default" : "outline"}
                    aria-pressed={paidSettlementType === "carried_forward"}
                    onClick={() => setPaidSettlementType("carried_forward")}
                    data-testid="button-settlement-carried-forward"
                  >Carry forward</Button>
                </div>
                {!paidStatusRoundOffAllowed && (
                  <p className="text-xs text-muted-foreground">
                    Round off is available only up to ₹{formatCurrency(roundOffLimit)} for non-Owners.
                  </p>
                )}
                {paidStatusAmount !== "" && Number.isFinite(paidStatusAmountNumber) &&
                  !hasVendorBillCentPrecision(paidStatusAmountNumber) && (
                    <p className="text-xs text-destructive">Enter an amount with no more than two decimal places.</p>
                  )}
                <div className="space-y-1">
                  <Label htmlFor="vendor-bill-settlement-reason">Reason *</Label>
                  <Input
                    id="vendor-bill-settlement-reason"
                    value={paidSettlementReason}
                    onChange={event => setPaidSettlementReason(event.target.value)}
                    maxLength={500}
                    placeholder={paidSettlementType === "rounded_off" ? "e.g. Rounded off on payment" : "e.g. Balance with next bill"}
                    data-testid="input-vendor-bill-settlement-reason"
                  />
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => {
                setPendingPaidStatus(null);
                setPaidStatusAmount("");
                setPaidSettlementReason("");
                setPaidSettlementType("carried_forward");
              }}>CANCEL</Button>
              <Button
                onClick={() => pendingPaidStatus && statusMutation.mutate({
                  id: pendingPaidStatus.billId,
                  status: "paid",
                  amountPaid: paidStatusAmountNumber,
                  ...(paidStatusNeedsSettlement ? {
                    settlementType: paidSettlementType,
                    settlementReason: paidSettlementReason.trim(),
                  } : {}),
                })}
                disabled={statusMutation.isPending || paidStatusAmount === "" ||
                  !Number.isFinite(paidStatusAmountNumber) || paidStatusAmountNumber < 0 ||
                  !hasVendorBillCentPrecision(paidStatusAmountNumber) ||
                  (paidStatusNeedsSettlement && (!paidSettlementReason.trim() ||
                    (paidSettlementType === "rounded_off" && !paidStatusRoundOffAllowed)))}
                data-testid="button-confirm-vendor-bill-paid"
              >
                {statusMutation.isPending && <Loader2 className="w-3 h-3 animate-spin mr-1" />} MARK PAID
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={showBillDateDialog} onOpenChange={(open) => {
          setShowBillDateDialog(open);
          if (!open) setBillDateReason("");
        }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Change bill accounting date</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              Changes the accounting date only. Amounts, line items and status are unchanged. This is the date Tally orders the vendor&apos;s ledger by.
            </p>
            <div className="space-y-2">
              <Label htmlFor="bill-accounting-date">Bill date</Label>
              <Input
                id="bill-accounting-date"
                type="date"
                value={billDateDraft}
                onChange={event => setBillDateDraft(event.target.value)}
                data-testid="input-bill-accounting-date"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="bill-date-change-reason">Reason (optional)</Label>
              <Textarea
                id="bill-date-change-reason"
                value={billDateReason}
                onChange={event => setBillDateReason(event.target.value)}
                rows={2}
                maxLength={500}
                data-testid="input-bill-date-reason"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowBillDateDialog(false)} data-testid="button-cancel-bill-date">CANCEL</Button>
              <Button
                onClick={() => billDateMutation.mutate({ id: bill.id, billDate: billDateDraft, reason: billDateReason })}
                disabled={billDateMutation.isPending || !/^\d{4}-\d{2}-\d{2}$/.test(billDateDraft)}
                data-testid="button-save-bill-date"
              >
                {billDateMutation.isPending && <Loader2 className="w-3 h-3 animate-spin mr-1" />} SAVE DATE
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {hasNonMonthlyHireBill ? (
          hasFrozenTripDailyHire(bill as any) && <p className="text-sm text-amber-700">{FROZEN_TRIP_DAILY_MESSAGE}</p>
        ) : hasPersistedHireStatements && <div className="space-y-3">
          {hasFrozenTripDailyHire(bill as any) && <p className="text-sm text-amber-700">{FROZEN_TRIP_DAILY_MESSAGE}</p>}
          <SavedBillCalendars bill={bill} canExport={canExport} logoFile={logoFile} companyName={companyName} companyShortName={companyShortName} />
        </div>}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <span className="font-bold text-amber-600 dark:text-amber-400" data-testid="text-detail-total">
              TOTAL: {formatCurrency(bill.totalAmount)}
            </span>
            {!hasNonMonthlyHireBill && <BillDateGroupControls
                expansionMode={dateGroupExpansionMode}
                onExpansionModeChange={setAllDateGroupsExpanded}
              />}
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {hasNonMonthlyHireBill ? <>
              {renderSavedHireItemsTable()}
            </> : (() => {
              const hasLead = bill.items.some((it: any) => it.category === "transport" || (it.leadDistance && it.leadDistance > 0));
              const hasSuppliedOrTransporter = canViewBills && bill.items.some((it: any) => it.suppliedTo || it.transporter);
              const totalCols = hasLead ? (hasSuppliedOrTransporter ? 11 : 9) : (hasSuppliedOrTransporter ? 10 : 8);
              const labelCols = hasLead ? (hasSuppliedOrTransporter ? 9 : 7) : (hasSuppliedOrTransporter ? 8 : 6);
              const catSubs = computeCategorySubTotals(bill.items);
              const shouldGroup = catSubs.length > 1;
              const categories = ["equipment", "material", "transport", "labour", "other"] as const;
              const catLabels: Record<string, string> = { equipment: "EQUIPMENT", material: "MATERIAL", transport: "TRANSPORT", labour: "LABOUR", other: "OTHER" };
              const transportGroups = transportPricingGroups(bill.items);

              const renderDetailRow = (item: any, idx: number) => (
                <tr key={item.id || idx} className="border-b">
                  <td className="px-1 py-2 text-muted-foreground text-sm whitespace-nowrap">{idx + 1}</td>
                  <td className="px-1 py-2 text-sm font-mono whitespace-nowrap" data-testid={`text-detail-item-date-${idx}`}>{formatDate(item.date)}</td>
                  <td className="px-1 py-2 text-center">
                    {item.category ? (
                      <Badge
                        variant="outline"
                        className={`text-[12px] ${getCategoryBadgeClass(item.category)} no-default-hover-elevate no-default-active-elevate`}
                      >
                        {getCategoryLabel(item.category)}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[12px] text-muted-foreground">
                        {isAutoLineSource(item.source) ? "AUTO" : "-"}
                      </Badge>
                    )}
                  </td>
                  <td className="px-1 py-2 font-medium text-sm whitespace-normal break-words" data-testid={`text-detail-item-desc-${idx}`}>
                    <div className="space-y-1">
                      {transportGroups.has(idx) && (
                        <TransportPricingRow item={item} groupItems={transportGroups.get(idx)} />
                      )}
                      <span>{item.description}</span>
                      <EquipmentLogFacts
                        category={item.category}
                        evidence={item.equipmentLogEvidence as EquipmentLogEvidence | null | undefined}
                        billedQty={item.qty} billedUnit={item.unit} rowKey={`detail-${idx}`}
                      />
                      <div className="flex items-center gap-1 flex-wrap">
                        {item.transportPricing?.basis === "trip" && item.transportPricing.actualMt == null && (
                          <Badge variant="outline" className="text-[11px] text-amber-800 border-amber-400 dark:text-amber-300" data-testid={`badge-detail-no-transport-weight-${idx}`}>
                            no weight — per trip
                          </Badge>
                        )}
                        {(() => {
                          const badge = parseSiteBadge(item);
                          return badge ? (
                            <Badge variant="outline" className={`text-[12px] ${getSiteBadgeClass(badge.type)} no-default-hover-elevate no-default-active-elevate`} data-testid={`badge-site-${idx}`}>
                              {badge.label}
                            </Badge>
                          ) : null;
                        })()}
                        {extractDiesel(item.description) > 0 && (
                          <Badge variant="outline" className="text-[12px] bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-700 no-default-hover-elevate no-default-active-elevate">
                            <Fuel className="w-3 h-3 mr-1" />
                            {extractDiesel(item.description)}L DIESEL
                          </Badge>
                        )}
                      </div>
                    </div>
                  </td>
                  {hasSuppliedOrTransporter && <td className="px-1 py-2 text-sm text-muted-foreground entity-name whitespace-normal break-words" data-testid={`text-detail-item-supplied-to-${idx}`}>{item.suppliedTo || "—"}</td>}
                  {hasSuppliedOrTransporter && <td className="px-1 py-2 text-sm text-muted-foreground entity-name whitespace-normal break-words" data-testid={`text-detail-item-transporter-${idx}`}>{item.transporter || "—"}</td>}
                  <td className="px-1 py-2 text-sm text-right tabular-nums whitespace-nowrap">{formatQty(item.qty)}</td>
                  <td className="px-1 py-2 text-sm whitespace-nowrap">{item.unit}</td>
                  {hasLead && (
                    <td className="px-1 py-2 text-sm whitespace-nowrap">
                      {item.leadDistance && item.leadDistance > 0 ? (
                        <span className="block text-center tabular-nums">{formatQty(item.leadDistance * 2)}</span>
                      ) : "-"}
                    </td>
                  )}
                  <td className="px-1 py-2 text-right text-sm whitespace-nowrap">{formatCurrency(item.rate)}</td>
                  <td className="px-1 py-2 text-right font-semibold bg-amber-50 dark:bg-amber-900/20 text-sm whitespace-nowrap" data-testid={`text-detail-item-amount-${idx}`}>
                    {formatCurrency(item.amount)}
                  </td>
                </tr>
              );

              return (
                <table className="w-full text-sm" style={{ tableLayout: "fixed" }}>
                  <thead>
                    <tr className="border-b text-sm text-muted-foreground uppercase">
                      <th className="px-1 py-2 text-left" style={{ width: 32 }}>#</th>
                      <th className="px-1 py-2 text-left whitespace-nowrap" style={{ width: 96 }}>Date</th>
                      <th className="px-1 py-2 text-center whitespace-normal" style={{ width: 52 }}>Type</th>
                      <th className="px-1 py-2 text-left whitespace-normal">Description</th>
                      {hasSuppliedOrTransporter && <th className="px-1 py-2 text-left whitespace-normal" style={{ width: 80 }}>Supplied to</th>}
                      {hasSuppliedOrTransporter && <th className="px-1 py-2 text-left whitespace-normal" style={{ width: 80 }}>Transporter</th>}
                      <th className="px-1 py-2 text-right whitespace-nowrap" style={{ width: 68 }}>Qty</th>
                      <th className="px-1 py-2 text-left whitespace-nowrap" style={{ width: 52 }}>Unit</th>
                      {hasLead && <th className="px-1 py-2 text-center whitespace-normal" style={{ width: 68 }}>LEAD KM<br />(2-WAY)</th>}
                      <th className="px-1 py-2 text-right whitespace-nowrap" style={{ width: 100 }}>Rate (₹)</th>
                      <th className="px-1 py-2 text-right whitespace-nowrap" style={{ width: 100 }}>Amount (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shouldGroup ? (
                      <>
                        {categories.map(cat => {
                          const catItems = bill.items.map((item: any, idx: number) => ({ item, idx })).filter(({ item }: any) => item.category === cat);
                          if (catItems.length === 0) return null;
                          const catTotal = catItems.reduce((sum: number, { item }: any) => sum + (item.amount || 0), 0);
                          const catGstRate = cat === "equipment" ? (bill as any).gstRateEquipment : cat === "material" ? (bill as any).gstRateMaterial : cat === "transport" ? (bill as any).gstRateTransport : cat === "labour" ? (bill as any).gstRateLabour : 0;
                          const catGstAmount = catGstRate ? catTotal * catGstRate / 100 : 0;
                          return (
                            <Fragment key={cat}>
                              <tr className={`${getCategoryBadgeClass(cat)} border-b`}>
                                <td colSpan={totalCols} className="px-3 py-2 font-semibold text-sm uppercase tracking-wider">
                                  <Badge variant="outline" className={`${getCategoryBadgeClass(cat)} mr-2 no-default-hover-elevate no-default-active-elevate`}>
                                    {catLabels[cat]}
                                  </Badge>
                                  {catItems.length} item{catItems.length !== 1 ? "s" : ""}
                                </td>
                              </tr>
                              {(() => {
                                if (cat !== "labour") return (
                                  <BillDateGroupRows
                                    items={catItems}
                                    scope={`detail-${cat}`}
                                    totalColumns={totalCols}
                                    totalBillItems={bill.items.length}
                                    expansionMode={dateGroupExpansionMode}
                                    expansionOverrides={dateGroupExpansionOverrides}
                                    onToggle={toggleDateGroup}
                                    renderRow={renderDetailRow}
                                    formatDate={formatDate}
                                    formatAmount={formatCurrency}
                                  />
                                );
                                const siteItems = catItems.filter(({ item }: any) => getLabourSource(item) === "site");
                                const plantItems = catItems.filter(({ item }: any) => getLabourSource(item) === "plant");
                                const otherItems = catItems.filter(({ item }: any) => getLabourSource(item) === "other");
                                const present = (siteItems.length ? 1 : 0) + (plantItems.length ? 1 : 0) + (otherItems.length ? 1 : 0);
                                if (present <= 1) return (
                                  <BillDateGroupRows
                                    items={catItems}
                                    scope="detail-labour"
                                    totalColumns={totalCols}
                                    totalBillItems={bill.items.length}
                                    expansionMode={dateGroupExpansionMode}
                                    expansionOverrides={dateGroupExpansionOverrides}
                                    onToggle={toggleDateGroup}
                                    renderRow={renderDetailRow}
                                    formatDate={formatDate}
                                    formatAmount={formatCurrency}
                                  />
                                );
                                const groups: Array<{ key: "site" | "plant" | "other"; label: string; items: any[] }> = [];
                                if (siteItems.length) groups.push({ key: "site", label: "DPR Site Labour", items: siteItems });
                                if (plantItems.length) groups.push({ key: "plant", label: "Plant Shift Manpower", items: plantItems });
                                if (otherItems.length) groups.push({ key: "other", label: "Manual / Other", items: otherItems });
                                return groups.map(grp => {
                                  const grpTotal = grp.items.reduce((s: number, { item }: any) => s + (item.amount || 0), 0);
                                  const badgeClass = grp.key === "other"
                                    ? "bg-gray-100 text-gray-700 border-gray-300 dark:bg-gray-800/40 dark:text-gray-300 dark:border-gray-600"
                                    : getSiteBadgeClass(grp.key);
                                  return (
                                    <Fragment key={grp.key}>
                                      <tr className="border-b bg-muted/20">
                                        <td colSpan={totalCols} className="px-3 py-1.5 text-sm uppercase tracking-wider" data-testid={`row-detail-labour-source-${grp.key}`}>
                                          <Badge variant="outline" className={`text-[12px] mr-2 ${badgeClass} no-default-hover-elevate no-default-active-elevate`} data-testid={`badge-detail-labour-source-${grp.key}`}>
                                            {grp.label}
                                          </Badge>
                                          <span className="text-muted-foreground normal-case">
                                            {grp.items.length} row{grp.items.length !== 1 ? "s" : ""} · Rs. {formatCurrency(grpTotal)}
                                          </span>
                                        </td>
                                      </tr>
                                      <BillDateGroupRows
                                        items={grp.items}
                                        scope={`detail-${cat}-labour-${grp.key}`}
                                        totalColumns={totalCols}
                                        totalBillItems={bill.items.length}
                                        expansionMode={dateGroupExpansionMode}
                                        expansionOverrides={dateGroupExpansionOverrides}
                                        onToggle={toggleDateGroup}
                                        renderRow={renderDetailRow}
                                        formatDate={formatDate}
                                        formatAmount={formatCurrency}
                                      />
                                    </Fragment>
                                  );
                                });
                              })()}
                              <tr className="border-b bg-muted/40">
                                <td colSpan={labelCols} className="px-2 py-2 text-right text-sm font-semibold uppercase">
                                  {catLabels[cat]} Sub-total
                                </td>
                                <td className="px-2 py-2 text-right text-sm font-semibold" colSpan={2}>Rs. {formatCurrency(catTotal)}</td>
                              </tr>
                            </Fragment>
                          );
                        })}
                      </>
                    ) : (
                      <BillDateGroupRows
                        items={bill.items.map((item: any, idx: number) => ({ item, idx }))}
                        scope="detail-all"
                        totalColumns={totalCols}
                        totalBillItems={bill.items.length}
                        expansionMode={dateGroupExpansionMode}
                        expansionOverrides={dateGroupExpansionOverrides}
                        onToggle={toggleDateGroup}
                        renderRow={renderDetailRow}
                        formatDate={formatDate}
                        formatAmount={formatCurrency}
                      />
                    )}
                  </tbody>
                  <tfoot>
                    {screenFinancialRows.map((row, index) => {
                      const negative = row.amount < 0;
                      const highlighted = row.kind === "gross" || row.kind === "net";
                      const tone = row.kind === "gst" || row.kind === "credit"
                        ? "text-green-700 dark:text-green-400"
                        : row.kind === "deduction" || row.kind === "tds"
                          ? "text-red-600 dark:text-red-400"
                          : "text-foreground";
                      return <tr key={`${row.kind}-${index}`}
                        className={`${highlighted ? "border-t-2 border-amber-600 bg-amber-50 dark:bg-amber-900/20" : "border-t bg-muted/10"} ${row.kind === "net" ? "font-bold text-base" : ""}`}
                        data-testid={`row-detail-financial-${row.kind}-${index}`}>
                        <td colSpan={labelCols} className={`px-2 py-2 ${
                          row.kind === "deduction" || row.kind === "tds" ? "text-left" : "text-right"
                        } font-semibold uppercase ${tone}`}>
                          {row.label}
                          {row.reason && <div className="mt-1 whitespace-pre-line text-left text-xs font-normal normal-case text-muted-foreground">{row.reason}</div>}
                        </td>
                        <td colSpan={2} className={`px-2 py-2 text-right font-semibold tabular-nums ${tone}`}>
                          {highlighted
                            ? `Rs. ${formatCurrency(row.amount)}`
                            : `${negative ? "−" : "+"} Rs. ${formatCurrency(Math.abs(row.amount))}`}
                        </td>
                      </tr>;
                    })}
                  </tfoot>
                </table>
              );
            })()}
          </CardContent>
        </Card>

        {vendorBillMasterBottomRows(bill.vendorMasterDetails).length > 0 && (
          <Card data-testid="vendor-master-bottom-details">
            <CardContent className="py-3">
              <dl className="grid grid-cols-1 gap-x-5 gap-y-1 text-sm sm:grid-cols-2">
                {vendorBillMasterBottomRows(bill.vendorMasterDetails).map(({ label, value }) => (
                  <div key={label} className="flex flex-wrap gap-x-1">
                    <dt className="font-medium">{label}:</dt><dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
        )}

        {bill.notes && (
          <Card>
            <CardContent className="py-4">
              <p className="text-sm font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider mb-2">Notes</p>
              <p className="text-sm text-muted-foreground" data-testid="text-notes">{bill.notes}</p>
            </CardContent>
          </Card>
        )}

        <div className="flex justify-end gap-2 flex-wrap">
          <WholeBillExportButtons canExport={canExport} position="footer" getSnapshot={getCurrentDetailSnapshot} />
        </div>

        {showDeleteConfirm && (
          <Dialog open={showDeleteConfirm} onOpenChange={(open) => { if (!open) { setShowDeleteConfirm(false); setPendingDeleteAction(null); setDeleteReason(""); } }}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle className="text-red-600">DELETE VENDOR BILL</DialogTitle>
              </DialogHeader>
              {pendingDeleteAction?.billNo && (
                <p className="text-sm font-semibold">Bill: {pendingDeleteAction.billNo} <span className="uppercase">({pendingDeleteAction.status || "draft"})</span></p>
              )}
              {pendingDeleteAction?.status && ["approved", "paid"].includes(pendingDeleteAction.status) && (
                <div className="bg-red-50 dark:bg-red-950 border border-red-300 dark:border-red-800 rounded p-3 text-sm text-red-700 dark:text-red-300">
                  <strong>WARNING:</strong> This bill is currently <span className="uppercase font-bold">{pendingDeleteAction.status}</span>. Deleting an {pendingDeleteAction.status} bill is a significant action and may affect financial records.
                </div>
              )}
              <p className="text-sm text-muted-foreground">THIS WILL PERMANENTLY DELETE THIS VENDOR BILL AND ALL ITS LINE ITEMS. THIS ACTION CANNOT BE UNDONE.</p>
              <div className="space-y-2">
                <Label htmlFor="delete-vendor-bill-reason">Reason for permanent deletion *</Label>
                <Textarea
                  id="delete-vendor-bill-reason"
                  data-testid="input-delete-bill-reason"
                  value={deleteReason}
                  onChange={(event) => setDeleteReason(event.target.value)}
                  placeholder="Explain why this bill must be permanently removed."
                  rows={3}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => { setShowDeleteConfirm(false); setPendingDeleteAction(null); setDeleteReason(""); }} data-testid="button-delete-dismiss">
                  CANCEL
                </Button>
                <Button
                  variant="destructive"
                  disabled={deleteMutation.isPending || !pendingDeleteAction || !deleteReason.trim()}
                  onClick={() => {
                    if (pendingDeleteAction) {
                      deleteMutation.mutate({ id: pendingDeleteAction.billId, reason: deleteReason.trim() });
                    }
                  }}
                  data-testid="button-confirm-delete"
                >
                  {deleteMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Trash2 className="w-4 h-4 mr-1" />}
                  DELETE PERMANENTLY
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        )}
        <Dialog open={!!reopenBillAction} onOpenChange={open => {
          if (!open) {
            setReopenBillAction(null);
            setReopenBillReason("");
          }
        }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Reopen bill as draft</DialogTitle>
            </DialogHeader>
            <p className="text-sm">Bill {reopenBillAction?.billNo} will return to draft for review. Saved amounts, payment details and payment history will remain unchanged.</p>
            <div className="space-y-2">
              <Label htmlFor="reopen-vendor-bill-reason">Reason *</Label>
              <Textarea
                id="reopen-vendor-bill-reason"
                value={reopenBillReason}
                onChange={event => setReopenBillReason(event.target.value)}
                maxLength={500}
                rows={3}
                data-testid="input-reopen-bill-reason"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => {
                setReopenBillAction(null);
                setReopenBillReason("");
              }} data-testid="button-cancel-reopen-bill">
                CANCEL
              </Button>
              <Button
                type="button"
                disabled={!reopenBillAction || !reopenBillReason.trim() || statusMutation.isPending}
                onClick={() => reopenBillAction && statusMutation.mutate({
                  id: reopenBillAction.billId,
                  status: "draft",
                  reason: reopenBillReason.trim(),
                })}
                data-testid="button-confirm-reopen-bill"
              >
                {statusMutation.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                REOPEN AS DRAFT
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-4 p-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-4">
          <Link href={backLink}>
            <Button variant="ghost" size="icon" data-testid="button-back">
              <ChevronLeft className="w-5 h-5" />
            </Button>
          </Link>
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2" data-testid="text-page-title">
              <FileText className="w-5 h-5 text-amber-500" />
              VENDOR BILLS
            </h1>
            <p className="text-sm text-muted-foreground">Manage vendor/supplier billing and payments</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Link href="/finance/vendor-bills/tally-readiness">
            <Button variant="outline" data-testid="button-tally-readiness">TALLY READINESS</Button>
          </Link>
          {user?.isOwner && (
            <Link href="/finance/vendor-bills/attention">
              <Button variant="outline" data-testid="button-vendor-bill-attention">
                <Info className="w-4 h-4 mr-1" /> ATTENTION
              </Button>
            </Link>
          )}
          {canEdit && (
            <Button variant="outline" size="icon" onClick={() => setShowAliasDialog(true)} title="Vendor aliases" data-testid="button-vendor-aliases">
              <Settings className="w-4 h-4" />
            </Button>
          )}
          {canCreate && (
            <Button onClick={() => { resetForm(); setView("form"); }} data-testid="button-new-bill">
              <Plus className="w-4 h-4 mr-1" /> NEW BILL
            </Button>
          )}
        </div>
      </div>

      {/* Management Report context banner */}
      {mgmtReportSite && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-300" data-testid="banner-management-report">
          <BarChart2 className="w-4 h-4 flex-shrink-0 text-amber-500" />
          <span>From Management Report — Filtered to: <strong>{mgmtReportSite}</strong></span>
        </div>
      )}

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div role="group" aria-label="Bill payment scope" className="inline-flex gap-1">
          <Button size="sm" variant={billScope === "unpaid" ? "default" : "outline"} aria-pressed={billScope === "unpaid"} onClick={() => setBillScope("unpaid")}>Unpaid</Button>
          <Button size="sm" variant={billScope === "all" ? "default" : "outline"} aria-pressed={billScope === "all"} onClick={() => setBillScope("all")}>All bills</Button>
          <Button
            size="sm"
            variant={paidAmountMissingOnly ? "default" : "outline"}
            aria-pressed={paidAmountMissingOnly}
            onClick={() => {
              const next = !paidAmountMissingOnly;
              setPaidAmountMissingOnly(next);
              if (next) {
                setBillScope("all");
                setFilterStatus("all");
              }
            }}
            data-testid="filter-paid-amount-missing"
          >
            Paid, amount missing{paidAmountMissingCount > 0 ? ` (${paidAmountMissingCount})` : ""}
          </Button>
        </div>
        {canViewFinancials && canExportFinancials && <Button variant="outline" size="sm" onClick={() => handleGstRegisterExport("xlsx")}
          disabled={!filteredBills.length || !financialReview.isSuccess || financialReview.isFetching} data-testid="button-export-financial-summary">
          <Download className="w-3 h-3 mr-1" />Export Financial Summary
        </Button>}
        <CompleteVendorBillExportMenu
          canViewFinancials={canViewFinancials}
          canExport={canExport}
          onExport={handleCompleteVendorBillExport}
        />
        {billsHiddenByUnpaid > 0 && <p role="status" className="text-xs text-muted-foreground">
          {billsHiddenByUnpaid} bill{billsHiddenByUnpaid === 1 ? "" : "s"} hidden by the Unpaid view (credit, negative net, or no remaining balance).
          {" "}<Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setBillScope("all")}>Show hidden bills</Button>
        </p>}
      </div>
      {canViewFinancials && (financialReview.isPending ? <p role="status">Loading permitted financial information…</p>
        : financialReview.isError ? <p role="alert">Financial information is unavailable. <Button variant="link" onClick={() => financialReview.refetch()}>Retry</Button></p>
        : <VendorBillFinancialSummary bills={financialBills} totals={getBillFinancialTotals} />)}
      {canViewFinancials && financialReview.isSuccess && <VendorBillTaxesSummary bills={financialBills} />}

      <Card>
        <CardContent className="py-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <p className="col-span-2 md:col-span-4 text-xs text-muted-foreground">
              Dates match the billed period when it overlaps the selected range. Bills without a recorded billed period use the bill date.
            </p>
            <div>
              <Label className="text-sm">Billed period from</Label>
              <div className="relative">
                <Input type="date" value={filterDateFrom} onChange={e => setFilterDateFrom(e.target.value)} data-testid="filter-date-from" />
                {filterDateFrom && (
                  <Button size="icon" variant="ghost" className="absolute right-0 top-0 h-full w-8" onClick={() => setFilterDateFrom("")} data-testid="button-clear-date-from">
                    <X className="w-3 h-3" />
                  </Button>
                )}
              </div>
            </div>
            <div>
              <Label className="text-sm">Billed period to</Label>
              <div className="relative">
                <Input type="date" value={filterDateTo} onChange={e => setFilterDateTo(e.target.value)} data-testid="filter-date-to" />
                {filterDateTo && (
                  <Button size="icon" variant="ghost" className="absolute right-0 top-0 h-full w-8" onClick={() => setFilterDateTo("")} data-testid="button-clear-date-to">
                    <X className="w-3 h-3" />
                  </Button>
                )}
              </div>
            </div>
            <div>
              <Label className="text-sm uppercase">Vendor</Label>
              <div className="flex items-center gap-1">
                <Select value={filterVendor} onValueChange={setFilterVendor}>
                  <SelectTrigger data-testid="filter-vendor" className="flex-1">
                    <SelectValue placeholder="ALL VENDORS" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">ALL VENDORS</SelectItem>
                    {vendorNames.map(name => (
                      <SelectItem key={name} value={name} className="entity-name">{name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {filterVendor !== "all" && (
                  <Button size="icon" variant="ghost" onClick={() => setFilterVendor("all")} data-testid="button-clear-vendor">
                    <X className="w-3 h-3" />
                  </Button>
                )}
              </div>
            </div>
            <div>
              <Label className="text-sm uppercase">Status</Label>
              <div className="flex items-center gap-1">
                <Select value={filterStatus} onValueChange={setFilterStatus}>
                  <SelectTrigger data-testid="filter-status" className="flex-1">
                    <SelectValue placeholder="ALL STATUS" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">ALL STATUS</SelectItem>
                    <SelectItem value="voided">VOIDED</SelectItem>
                    <SelectItem value="draft">DRAFT</SelectItem>
                    <SelectItem value="verified">VERIFIED</SelectItem>
                    <SelectItem value="approved">APPROVED</SelectItem>
                    <SelectItem value="paid">PAID</SelectItem>
                  </SelectContent>
                </Select>
                {filterStatus !== "all" && (
                  <Button size="icon" variant="ghost" onClick={() => setFilterStatus("all")} data-testid="button-clear-status">
                    <X className="w-3 h-3" />
                  </Button>
                )}
              </div>
            </div>
            <div>
              <Label className="text-sm uppercase">Category</Label>
              <div className="flex items-center gap-1">
                <Select value={filterCategory} onValueChange={setFilterCategory}>
                  <SelectTrigger data-testid="filter-category" className="flex-1">
                    <SelectValue placeholder="ALL CATEGORIES" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">ALL CATEGORIES</SelectItem>
                    <SelectItem value="equipment">EQUIPMENT</SelectItem>
                    <SelectItem value="material">MATERIAL</SelectItem>
                    <SelectItem value="transport">TRANSPORT</SelectItem>
                    <SelectItem value="labour">LABOUR</SelectItem>
                    <SelectItem value="combined">ALL TYPES (COMBINED)</SelectItem>
                    <SelectItem value="other">OTHER</SelectItem>
                  </SelectContent>
                </Select>
                {filterCategory !== "all" && (
                  <Button size="icon" variant="ghost" onClick={() => setFilterCategory("all")} data-testid="button-clear-category">
                    <X className="w-3 h-3" />
                  </Button>
                )}
              </div>
            </div>
            {canViewBills && partyNames.length > 0 && (
              <div>
                <Label className="text-sm">Supplied to</Label>
                <div className="flex items-center gap-1">
                  <Select value={filterParty} onValueChange={setFilterParty}>
                    <SelectTrigger data-testid="filter-party" className="flex-1">
                      <SelectValue placeholder="ALL PARTIES" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">ALL PARTIES</SelectItem>
                    {partyNames.map(name => (
                      <SelectItem key={name} value={name} className="entity-name">{name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {filterParty !== "all" && (
                    <Button size="icon" variant="ghost" onClick={() => setFilterParty("all")} data-testid="button-clear-party">
                      <X className="w-3 h-3" />
                    </Button>
                  )}
                </div>
              </div>
            )}
            <div>
              <Label className="text-sm uppercase">Site</Label>
              <div className="flex items-center gap-1">
                <Select value={filterSite || "all"} onValueChange={value => setFilterSite(value === "all" ? "" : value)}>
                  <SelectTrigger data-testid="filter-site" className="flex-1">
                    <SelectValue placeholder="ALL SITES" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">ALL SITES</SelectItem>
                    {filterSite && !sites.some(site => siteMatchesPermitted(site.name, [filterSite])) && (
                      <SelectItem value={filterSite}>{filterSite}</SelectItem>
                    )}
                    {sites.map(site => <SelectItem key={site.id} value={site.name} className="entity-name">{site.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {filterSite && (
                  <Button size="icon" variant="ghost" onClick={() => setFilterSite("")} data-testid="button-clear-site">
                    <X className="w-3 h-3" />
                  </Button>
                )}
              </div>
            </div>
          </div>
          {(filterDateFrom || filterDateTo || filterVendor !== "all" || filterStatus !== "all" || filterCategory !== "all" || filterParty !== "all" || filterSite || paidAmountMissingOnly) && (
            <div className="flex justify-end mt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => { setFilterDateFrom(""); setFilterDateTo(""); setFilterVendor("all"); setFilterStatus("all"); setFilterCategory("all"); setFilterParty("all"); setFilterSite(""); setPaidAmountMissingOnly(false); }}
                data-testid="button-clear-all-filters"
              >
                <X className="w-3 h-3 mr-1" />
                CLEAR FILTERS
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : filteredBills.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <FileText className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
            <p className="text-muted-foreground" data-testid="text-empty">No vendor bills found</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredBills.map(bill => {
            const possibleDoubleMatches = possibleDoubleBillIndex.get(Number(bill.id)) || [];
            const possibleDoubleDetails = possibleDoubleMatches.map(match => {
              const why = match.reason === "invoice_number"
                ? "same normalized invoice number"
                : `same vendor, amount ₹${formatCurrency(Number(match.totalAmount))}, date ${match.billDate ? formatDate(match.billDate) : "not recorded"}`;
              return `${match.billNo} (${why})`;
            });
            let labourSiteAmt = 0, labourPlantAmt = 0, labourTotal = 0;
            for (const item of (bill.items || []) as any[]) {
              if ((item.category || "other") !== "labour") continue;
              const amt = item.amount || 0;
              labourTotal += amt;
              const src = getLabourSource(item);
              if (src === "site") labourSiteAmt += amt;
              else if (src === "plant") labourPlantAmt += amt;
            }
            const showLabourSplit = labourSiteAmt > 0 && labourPlantAmt > 0;
            const billFinancialTotals = getBillFinancialTotals(bill);
            const billPayment = billPaymentPosition(bill);
            const primaryAdjustmentAmount = billFinancialTotals.primaryAdjustment;
            const additionalBillAdjustments = billFinancialTotals.additional;
            const hasBillAdjustments = primaryAdjustmentAmount !== 0 || additionalBillAdjustments.length > 0;
            return (
            <Card
              key={bill.id}
              className="hover-elevate cursor-pointer"
              onClick={() => openBillDetail(bill)}
              data-testid={`card-bill-${bill.id}`}
            >
              <CardContent className="py-3">
                <div className="flex justify-between items-center flex-wrap gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-sm entity-name truncate" title={bill.vendorName !== vendorDisplayName(bill) ? `As recorded: ${bill.vendorName}` : undefined} data-testid={`text-bill-vendor-${bill.id}`}>{vendorDisplayName(bill)}</p>
                    <p className="text-sm text-muted-foreground" data-testid={`text-bill-meta-${bill.id}`}>
                      {bill.billNo} &bull; {getBillTypeLabel(bill.billType)}
                      {` \u2022 Bill date ${bill.billDate ? formatDate(bill.billDate) : "not recorded"}`}
                      {bill.periodFrom && bill.periodTo && ` \u2022 Period ${formatDate(bill.periodFrom)} to ${formatDate(bill.periodTo)}`}
                    </p>
                    {possibleDoubleMatches.length > 0 && <button
                      type="button"
                      className="mt-1 rounded-md border border-amber-500 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                      title={`Possible double bill with ${possibleDoubleDetails.join("; ")}. Tap for details.`}
                      aria-label={`Possible double bill with ${possibleDoubleDetails.join("; ")}`}
                      data-testid={`badge-possible-double-${bill.id}`}
                      onClick={event => {
                        event.stopPropagation();
                        toast({
                          title: "Possible double bill",
                          description: possibleDoubleDetails.join("; "),
                        });
                      }}
                    >
                      Possible double{possibleDoubleMatches.length > 1 ? ` · ${possibleDoubleMatches.length}` : ""}
                    </button>}
                    {showLabourSplit && (
                      <p className="text-xs text-muted-foreground italic mt-0.5" data-testid={`text-bill-labour-split-${bill.id}`}>
                        Labour {formatCurrency(labourTotal)} &mdash; DPR Site {formatCurrency(labourSiteAmt)} &middot; Plant Shift {formatCurrency(labourPlantAmt)}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <p className={`font-bold text-base ${getStatusColor(bill.status)}`} data-testid={`text-bill-amount-${bill.id}`}>
                        {formatCurrency(bill.totalAmount)}
                      </p>
                      {bill.isCancelled && <Badge variant="destructive" data-testid={`badge-void-bill-${bill.id}`}>VOID</Badge>}
                      {hasBillAdjustments && (
                        <div className="text-xs text-muted-foreground space-y-0.5" data-testid={`bill-adjustments-${bill.id}`}>
                          {primaryAdjustmentAmount !== 0 && (
                            <p data-testid={`text-bill-adjustment-${bill.id}`}>
                              {(bill as any).adjustmentLabel || "ADVANCE DEDUCTION"}: {formatCurrency(primaryAdjustmentAmount)}
                            </p>
                          )}
                          {additionalBillAdjustments.map((adjustment, index) => (
                            <p key={index} data-testid={`text-bill-additional-adjustment-${bill.id}-${index}`}>
                              {adjustment.label || "ADDITIONAL DEDUCTION / CREDIT"}: {formatCurrency(adjustment.amount)}
                            </p>
                          ))}
                          <p className="font-semibold text-foreground" data-testid={`text-bill-net-total-${bill.id}`}>
                            Net total: {formatCurrency(billFinancialTotals.netTotal)}
                          </p>
                        </div>
                      )}
                      <p className="text-sm text-muted-foreground">{bill.items?.length || 0} line items</p>
                      {billPayment.paid != null && billPayment.balance != null && (
                        <p className="text-xs text-muted-foreground" data-testid={`text-bill-paid-balance-${bill.id}`}>
                          Paid: ₹{formatCurrency(billPayment.paid)} · Balance: ₹{formatCurrency(billPayment.balance)}
                        </p>
                      )}
                    </div>
                    <Badge variant="outline" className={`uppercase ${getStatusBadgeClass(bill.status)} no-default-hover-elevate no-default-active-elevate`} data-testid={`badge-bill-status-${bill.id}`}>
                      {bill.status}
                    </Badge>
                    {billPayment.unconfirmed && <Badge variant="outline" className="text-amber-700" title={billPayment.contradictory ? "Recorded payments contradict Paid status" : "Payment evidence is missing"}>Unconfirmed</Badge>}
                  </div>
                </div>
              </CardContent>
            </Card>
            );
          })}
        </div>
      )}

      <Dialog open={showAliasDialog} onOpenChange={setShowAliasDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Vendor aliases</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Group vendor name spelling variations so billing pulls records from all variants.
          </p>
          <div className="space-y-3 mt-2">
            <div className="grid grid-cols-5 gap-2 items-end">
              <div className="col-span-2">
                <Label className="text-sm">Canonical name</Label>
                <Select value={aliasCanonical} onValueChange={setAliasCanonical}>
                  <SelectTrigger className="h-8 text-sm" data-testid="select-alias-canonical">
                    <SelectValue placeholder="SELECT VENDOR..." />
                  </SelectTrigger>
                  <SelectContent>
                    {vendorNames.map(name => (
                      <SelectItem key={name} value={name} className="entity-name">{name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="col-span-2">
                <Label className="text-sm">Alias (alternate spelling)</Label>
                <Input
                  value={aliasValue}
                  onChange={e => setAliasValue(e.target.value)}
                  onBlur={e => setAliasValue(e.target.value)}
                  placeholder="ALTERNATE NAME"
                  className="text-sm h-8 uppercase"
                  data-testid="input-alias-value"
                />
              </div>
              <Button
                size="sm"
                className="h-8"
                disabled={!aliasCanonical || !aliasValue || addAliasMutation.isPending}
                onClick={() => addAliasMutation.mutate({ canonicalName: aliasCanonical, alias: aliasValue })}
                data-testid="button-add-alias"
              >
                {addAliasMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
              </Button>
            </div>

            <div className="border rounded-md max-h-60 overflow-y-auto">
              {(!vendorAliasesData || vendorAliasesData.length === 0) ? (
                <p className="text-sm text-muted-foreground text-center py-4">No aliases configured</p>
              ) : (
                <div className="divide-y">
                  {vendorAliasesData.map(a => (
                    <div key={a.id} className="flex items-center justify-between px-3 py-2 text-sm">
                      <div>
                        <span className="font-semibold">{a.canonicalName}</span>
                        <span className="text-muted-foreground mx-2">=</span>
                        <span className="text-amber-600 dark:text-amber-400">{a.alias}</span>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        onClick={() => deleteAliasMutation.mutate(a.id)}
                        data-testid={`button-delete-alias-${a.id}`}
                      >
                        <X className="w-3 h-3 text-destructive" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!rateCardUpdate} onOpenChange={open => { if (!open) setRateCardUpdate(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Update draft hire terms?</DialogTitle></DialogHeader>
          {rateCardUpdate && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">Review the saved bill terms and the current rate card. This updates only this draft bill.</p>
              <div className="rounded border p-3 text-sm space-y-1">
                <p><strong>Basis:</strong> {rateCardUpdate.group.savedTerms?.billingBasis || rateCardUpdate.group.basis} → {rateCardUpdate.card.hireBasis}</p>
                <p><strong>Rate:</strong> ₹{formatCurrency(Number(rateCardUpdate.group.savedTerms?.rate ?? rateCardUpdate.group.rate))} → ₹{formatCurrency(Number(rateCardUpdate.card.rate))}</p>
                <p><strong>Diesel:</strong> {rateCardUpdate.group.savedTerms?.dieselResponsibility || "not recorded"} → {rateCardUpdate.card.hireDieselScope || "vendor"}</p>
                <p><strong>Diesel norm:</strong> {rateCardUpdate.group.savedTerms?.dieselNorm ?? "not recorded"} {rateCardUpdate.group.savedTerms?.dieselNormUnit || ""} → {rateCardUpdate.card.hireDieselNorm ?? "none"} {rateCardUpdate.card.hireDieselNormUnit || ""}</p>
                <p><strong>Operator / driver bata:</strong> ₹{formatCurrency(Number(rateCardUpdate.group.savedTerms?.operatorBata || 0))} → ₹{formatCurrency(Number(rateCardUpdate.card.hireOperatorBata || 0))}</p>
              </div>
              <div>
                <Label htmlFor="hire-rate-card-update-reason">Reason for update</Label>
                <Textarea id="hire-rate-card-update-reason" value={rateCardUpdateReason}
                  onChange={event => setRateCardUpdateReason(event.target.value.slice(0, 2000))}
                  placeholder="Enter why these draft terms are being updated" data-testid="input-hire-rate-card-update-reason" />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setRateCardUpdate(null)}>Keep saved terms</Button>
                <Button type="button" disabled={!rateCardUpdateReason.trim()} data-testid="button-confirm-hire-rate-card-update"
                  onClick={() => {
                    const { group, card } = rateCardUpdate;
                    const savedTerms = hireRateCardTerms(card);
                    savedTerms.breakdownDeductionEnabled = !!group.savedTerms?.breakdownDeductionEnabled;
                    patchHireGroup(group.id, {
                      basis: card.hireBasis as HireBillingBasis,
                      rate: Number(card.rate),
                      rateCardId: Number(card.id),
                      savedTerms,
                      rateCardUpdateReason: rateCardUpdateReason.trim(),
                    });
                    setRateCardUpdate(null);
                  }}>Confirm update</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
