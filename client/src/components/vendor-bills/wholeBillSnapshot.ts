import type { BillingDailyRow, EquipmentHireExportData } from "./EquipmentHireBillOutput";
import type { HireReview } from "@shared/vendorBillLayout";
import { getBaseSiteName } from "@shared/siteName";
import type { VendorMasterBillDetails } from "./vendorBillMasterDetails";

export type BillExportCell = string | number | null;
export type BillExportRow = {
  date: string;
  category: string;
  description: string;
  qty: number;
  unit: string;
  /** null means no rate. A deliberate zero may be passed with priced: true. */
  rate: number | null;
  priced?: boolean;
  amount: number;
  siteName?: string | null;
  suppliedTo?: string | null;
  transporter?: string | null;
  vehicleNumber?: string | null;
  receiptNumber?: string | null;
  leadDistance?: number | null;
  /** Already displayed secondary facts, not newly fetched evidence. */
  details?: Record<string, BillExportCell>;
  /** Read-only log facts rendered beneath the bill line in PDF output. */
  equipmentLogLines?: string[];
};
export type BillExportDateGroup = {
  label: string;
  rows: BillExportRow[];
  /** Exact screen subtotal; export never calculates it. */
  subtotal: number;
};
export type BillExportSection = {
  category: string;
  groups: BillExportDateGroup[];
  subtotal: number;
};
export type BillExportAdjustment = { label: string; amount: number; reason?: string };
export type BillExportCalendar = {
  equipmentName: string;
  equipmentType?: string;
  periodFrom: string;
  periodTo: string;
  rows: BillingDailyRow[];
  dieselResponsibility?: string | null;
  consumptionNorm?: number | null;
  meterType?: string | null;
  /** Billing decisions / breakdown calendar already rendered on screen. */
  breakdown?: { headers: string[]; rows: BillExportCell[][] };
  unavailableReason?: string;
};
export type SavedHireBillTableExport = {
  groups: Array<{
    label: string;
    hireCount: number;
    rows: BillExportCell[][];
    hireAmount: number;
    dieselAmount: number;
    total: number;
  }>;
  hireAmount: number;
  dieselAmount: number;
  gross: number;
};
export type HireStatementMonthExport = {
  label: string;
  from: string;
  to: string;
  daysBilled: number | null;
  grossHire: number | null;
  breakdownDeduction: number | null;
  grossBillAmount: number | null;
  advanceAdjustment: number | null;
  netMonth: number | null;
};
export type HireStatementExport = {
  equipmentName: string;
  equipmentType?: string;
  masterReference?: string | number | null;
  basis: string;
  rate: number;
  monthlyDivisorType?: string | null;
  monthlyDivisor?: number | null;
  divisorLabel?: string;
  periodFrom: string;
  periodTo: string;
  site?: string;
  dieselNorm?: number | null;
  dieselNormUnit?: string;
  grossHire: number;
  breakdownDeduction: number;
  grossBillAmount: number | null;
  hsdRecovery: number;
  hsdRecoveryReason?: string;
  otherDebit: number;
  otherDebitReason?: string;
  advanceAdjustment: number;
  advanceAdjustmentDate?: string | null;
  advanceAdjustmentReason?: string;
  otherCredit: number;
  otherCreditReason?: string;
  gstRate: number;
  gstAmount: number | null;
  tdsRate: number;
  tdsAmount: number | null;
  netPayable: number | null;
  months: HireStatementMonthExport[];
};

const finiteAmount = (value: unknown): number | null => {
  if (value == null || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
};

/** Projects already-prepared equipment statement values into the export snapshot. */
export function hireStatementExportFromData(data: EquipmentHireExportData): HireStatementExport {
  const reviewMonths = data.hireReview?.months || [];
  const singleMonth = reviewMonths.length === 1;
  const paymentDate = data.advanceAdjustmentDate || null;
  const monthRows = reviewMonths.map(month => {
    const advanceMatchesMonth = paymentDate
      ? paymentDate >= month.from && paymentDate <= month.to
      : singleMonth;
    return {
      label: month.label,
      from: month.from,
      to: month.to,
      daysBilled: finiteAmount(month.daysBilled),
      grossHire: finiteAmount(month.gross) ?? (singleMonth ? finiteAmount(data.grossHire) : null),
      // A period-level amount is not spread across months without saved allocation.
      breakdownDeduction: singleMonth ? finiteAmount(data.breakdownDeduction) : null,
      grossBillAmount: singleMonth ? finiteAmount(data.taxBase ?? data.taxableAmount) : null,
      advanceAdjustment: data.advanceAdjustment === 0
        ? 0
        : advanceMatchesMonth ? finiteAmount(data.advanceAdjustment) : paymentDate ? 0 : null,
      netMonth: singleMonth ? finiteAmount(data.netPayable) : null,
    };
  });
  return {
    equipmentName: data.equipmentName,
    equipmentType: data.equipmentType,
    masterReference: data.equipmentMasterReference ?? data.hireReview?.masterReference ?? null,
    basis: data.hireBasis,
    rate: data.rate,
    monthlyDivisorType: data.monthlyDivisorType,
    monthlyDivisor: finiteAmount(data.monthlyDivisor),
    divisorLabel: data.hireReview?.divisor,
    periodFrom: data.periodFrom,
    periodTo: data.periodTo,
    site: data.projectSite,
    dieselNorm: finiteAmount(data.consumptionNorm),
    dieselNormUnit: data.consumptionRateUnit || "",
    grossHire: finiteAmount(data.grossHire) ?? 0,
    breakdownDeduction: finiteAmount(data.breakdownDeduction) ?? 0,
    grossBillAmount: finiteAmount(data.taxBase ?? data.taxableAmount),
    hsdRecovery: finiteAmount(data.hsdRecovery) ?? 0,
    hsdRecoveryReason: data.hsdRecoveryReason,
    otherDebit: finiteAmount(data.otherDebit) ?? 0,
    otherDebitReason: data.otherDebitReason,
    advanceAdjustment: finiteAmount(data.advanceAdjustment) ?? 0,
    advanceAdjustmentDate: paymentDate,
    advanceAdjustmentReason: data.advanceAdjustmentReason,
    otherCredit: finiteAmount(data.otherCredit) ?? 0,
    otherCreditReason: data.otherCreditReason,
    gstRate: data.gstRate,
    gstAmount: finiteAmount(data.gstAmount),
    tdsRate: data.tdsRate,
    tdsAmount: finiteAmount(data.tdsAmount),
    netPayable: finiteAmount(data.netPayable),
    months: monthRows,
  };
}
export type WholeBillSnapshot = {
  companyName: string;
  companyShortName?: string;
  logoFile?: string;
  /** Set only while building a PDF; the Excel snapshot carries no image data. */
  logoDataUrl?: string | null;
  vendorName: string;
  vendorMasterDetails?: VendorMasterBillDetails | null;
  paymentInfo?: {
    amountPaid: number | null;
    balance: number | null;
    settlementType?: "rounded_off" | "carried_forward" | null;
    settlementAmount?: number | null;
    settlementReason?: string | null;
  };
  billNo: string;
  billDate: string;
  periodFrom: string;
  periodTo: string;
  site: string;
  equipmentType?: string;
  billType: string;
  billTypeLabel: string;
  saved: boolean;
  status: string;
  generatedAt: string;
  sections: BillExportSection[];
  calendars: BillExportCalendar[];
  /** The saved daily/hourly/trip hire table shown in the bill detail view. */
  savedHireTable?: SavedHireBillTableExport;
  hireReviews?: HireReview[];
  hireStatementDetails?: HireStatementExport[];
  hireFinancialRows?: BillExportAdjustment[];
  /** Complete saved-bill financial presentation from the existing detail path. */
  financialRows?: BillExportAdjustment[];
  /** All values are supplied by the current screen financial path. */
  totals: {
    subtotal: number;
    gst: BillExportAdjustment[];
    totalGst: number;
    adjustments: BillExportAdjustment[];
    tds: BillExportAdjustment;
    netPayable: number;
  };
  notes?: string;
};

export const BILL_EXPORT_TYPES = ["equipment", "material", "transport", "labour", "other"] as const;
export const BILL_EXPORT_SHEET_NAMES: Record<string, string> = {
  equipment: "Equipment", material: "Materials", transport: "Transport", labour: "Labour", other: "Other",
};
export const DRAFT_BILL_NOTICE = "DRAFT — NOT A FINAL BILL";
export const billExportStatus = (snapshot: Pick<WholeBillSnapshot, "saved" | "status">) =>
  snapshot.saved ? snapshot.status.toUpperCase() : "UNSAVED";
export const billExportIsDraft = (snapshot: Pick<WholeBillSnapshot, "saved" | "status">) =>
  !snapshot.saved || snapshot.status.toLowerCase() === "draft";
export const isBillExportPriced = (row: BillExportRow) =>
  row.priced ?? (row.rate != null && Number.isFinite(row.rate) && row.rate !== 0);
/** Detach the clicked screen state before a save picker or file generation awaits. */
export function captureWholeBillSnapshot(snapshot: WholeBillSnapshot): WholeBillSnapshot {
  return structuredClone(snapshot);
}

export function wholeBillFilename(snapshot: WholeBillSnapshot, kind: "xlsx" | "pdf") {
  const vendor = snapshot.vendorName.replace(/[/\\:*?"<>|\u0000-\u001f]/g, "")
    .trim().replace(/[. ]+$/g, "").replace(/\s+/g, "_") || "VENDOR";
  // Period fields are normally ISO dates; sanitize incomplete form values too.
  const date = (value: string) => value.replace(/[^0-9-]/g, "") || "NO_DATE";
  const status = billExportStatus(snapshot).replace(/[^A-Z0-9_-]/g, "");
  return `${vendor}_${date(snapshot.periodFrom)}_to_${date(snapshot.periodTo)}_${status}.${kind}`;
}

export function populatedBillSections(snapshot: WholeBillSnapshot) {
  return snapshot.sections.filter(section => section.groups.some(group => group.rows.length));
}

export function unpricedBillRows(snapshot: WholeBillSnapshot) {
  return populatedBillSections(snapshot).flatMap(section => section.groups.flatMap(group => group.rows))
    .filter(row => !isBillExportPriced(row));
}

/**
 * A7 and A3 conflict if a historical unpriced row has a nonzero stored amount.
 * Surface it without altering any amount, GST, deduction or screen total.
 */
export function wholeBillPricingNotes(snapshot: WholeBillSnapshot): string[] {
  const missing = unpricedBillRows(snapshot);
  if (!missing.length) return [];
  const conflicts = missing.filter(row => row.amount !== 0);
  return conflicts.length
    ? [
        `${missing.length} rows have no rate.`,
        `Screen totals retained unchanged: ${conflicts.length} unpriced rows carry nonzero on-screen amounts. These totals cannot be described as excluding those rows.`,
      ]
    : [`${missing.length} rows have no rate — not included in the total`];
}

export function billSummaryRows(snapshot: WholeBillSnapshot): BillExportCell[][] {
  return [
    ["Company", snapshot.companyName], ["Vendor", snapshot.vendorName],
    ["Bill number", snapshot.saved ? snapshot.billNo : "Not yet saved"],
    ["Bill date", snapshot.billDate], ["Period from", snapshot.periodFrom], ["Period to", snapshot.periodTo],
    ["Site", getBaseSiteName(snapshot.site || "")], ["Bill type", snapshot.billTypeLabel],
    ...(snapshot.equipmentType ? [["Equipment type", snapshot.equipmentType]] : []),
    ["Status", snapshot.saved ? snapshot.status.toUpperCase() : "Unsaved"],
    ["Generated", snapshot.generatedAt],
    ...(billExportIsDraft(snapshot) ? [[DRAFT_BILL_NOTICE]] : []),
    [],
    ...(snapshot.billType === "all"
      ? populatedBillSections(snapshot).map(section => [BILL_EXPORT_SHEET_NAMES[section.category] || section.category, section.subtotal])
      : []),
    ...(snapshot.financialRows
      ? snapshot.financialRows.map(row => [row.label, row.amount, row.reason || ""])
      : [
        ...(snapshot.hireFinancialRows?.length
          ? snapshot.hireFinancialRows.map(row => [row.label, row.amount, row.reason || ""])
          : [["Gross", snapshot.totals.subtotal]]),
        ...snapshot.totals.gst.filter(row => Math.abs(Number(row.amount) || 0) >= 0.005).map(row => [row.label, row.amount, row.reason || ""]),
        ...snapshot.totals.adjustments.filter(row => Math.abs(Number(row.amount) || 0) >= 0.005).map(row => [row.label, row.amount, row.reason || ""]),
        ...(Math.abs(Number(snapshot.totals.tds.amount) || 0) >= 0.005
          ? [[snapshot.totals.tds.label, snapshot.totals.tds.amount, snapshot.totals.tds.reason || ""]] : []),
        ["NET PAYABLE", snapshot.totals.netPayable],
      ]),
    ...wholeBillPricingNotes(snapshot).map(note => [note]),
    ...(snapshot.notes ? [["Notes / Remarks", snapshot.notes]] : []),
  ];
}

export const BILL_LINE_HEADERS = [
  "Date", "Type", "Description", "Site", "Supplied To", "Transporter", "Vehicle", "Receipt", "Lead (KM)",
];
export const BILL_LINE_END_HEADERS = ["Qty", "Unit", "Rate", "Amount"];

export function billSectionTable(
  section: BillExportSection,
  options: { equipmentLogLinesInDescription?: boolean } = {},
) {
  const details = Array.from(new Set(section.groups.flatMap(group => group.rows.flatMap(row => Object.keys(row.details || {})))));
  const headers = [...BILL_LINE_HEADERS, ...details, ...BILL_LINE_END_HEADERS];
  const amountIndex = headers.length - 1;
  const subtotalRow = (label: string, amount: number): BillExportCell[] => {
    const row: BillExportCell[] = Array(headers.length).fill(null);
    row[2] = label;
    row[amountIndex] = amount;
    return row;
  };
  const values: BillExportCell[][] = [];
  for (const group of section.groups) {
    if (!group.rows.length) continue;
    values.push(subtotalRow(group.label, group.subtotal));
    for (const row of group.rows) {
      const priced = isBillExportPriced(row);
      const description = options.equipmentLogLinesInDescription && row.equipmentLogLines?.length
        ? `${row.description}\n${row.equipmentLogLines.join("\n")}`
        : row.description;
      values.push([
        row.date, BILL_EXPORT_SHEET_NAMES[row.category] || row.category, description,
        getBaseSiteName(row.siteName || ""), row.suppliedTo || "", row.transporter || "", row.vehicleNumber || "", row.receiptNumber || "",
        row.leadDistance ?? null,
        ...details.map(key => row.details?.[key] ?? null),
        row.qty, row.unit, priced ? row.rate : null, priced ? row.amount : "Rate not set",
      ]);
    }
  }
  values.push(subtotalRow(`${BILL_EXPORT_SHEET_NAMES[section.category] || section.category} TOTAL`, section.subtotal));
  return { headers, values };
}