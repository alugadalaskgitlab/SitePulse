import { GState, jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { hireReviewDisclosureLines, MONTHLY_BILL_HEADERS, hireReviewTable } from "@shared/vendorBillLayout";
import {
  equipmentHireActivitySheetRows,
} from "./EquipmentHireBillOutput";
import { getBaseSiteName } from "@shared/siteName";
import { buildWholeBillEquipmentPdf } from "./wholeBillEquipmentPdf";
import { displayName } from "@shared/displayName";
import { loadPdfLogoDataUrl } from "./pdfExportStyle";
import {
  BILL_EXPORT_SHEET_NAMES, DRAFT_BILL_NOTICE, billExportIsDraft, billExportStatus,
  billSectionTable, billSummaryRows, populatedBillSections, wholeBillFilename, wholeBillPricingNotes,
  type BillExportCell, type WholeBillSnapshot,
} from "./wholeBillSnapshot";
import { vendorBillMasterBottomRows, vendorBillMasterTopRows } from "./vendorBillMasterDetails";
import { vendorBillSettlementLine } from "@shared/vendorBillSettlement";

export type WholeBillExportFormat = "xlsx" | "pdf";
const printable = (value: BillExportCell) => String(value ?? "")
  .replace(/₹/g, "Rs. ").replace(/[−–—→]/g, "-").replace(/×/g, "x").replace(/·/g, " / ");
const exportSummaryRows = (snapshot: WholeBillSnapshot) => billSummaryRows(snapshot).map(row => {
  if (String(row[0] ?? "").trim().toLowerCase() !== "hire earned") return row;
  return ["Gross bill amount", ...row.slice(1)];
});

/** Exactly Summary + populated categories; calendars stay inside Equipment. */
export function buildWholeBillWorkbook(snapshot: WholeBillSnapshot): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new();
  const summary = XLSX.utils.aoa_to_sheet([["VENDOR BILL"], ...exportSummaryRows(snapshot)]);
  summary["!cols"] = [{ wch: 42 }, { wch: 68 }, { wch: 48 }];
  XLSX.utils.book_append_sheet(workbook, summary, "Summary");
  if (snapshot.savedHireTable) {
    const headers = ["#", "Date", "Site", "Description", "Qty", "Unit", "Rate ₹", "Hire ₹", "Diesel ₹", "Total ₹"];
    const rows: BillExportCell[][] = [["Equipment"], headers];
    for (const group of snapshot.savedHireTable.groups) {
      rows.push([`${group.label} · ${group.hireCount} items`]);
      rows.push(...group.rows.map(row => [...row]));
      rows.push([
        `Sub-total ${group.label}`, "", "", "", "", "", "",
        group.hireAmount, group.dieselAmount, group.total,
      ]);
    }
    rows.push(
      ["Total hire / work", "", "", "", "", "", "", "", "", snapshot.savedHireTable.hireAmount],
      ["Total diesel", "", "", "", "", "", "", "", "", snapshot.savedHireTable.dieselAmount],
      ["Gross", "", "", "", "", "", "", "", "", snapshot.savedHireTable.gross],
      [],
      ["Adjustments"],
    );
    for (const row of (snapshot.financialRows || [])
      .filter(value => String(value.label).trim().toLowerCase() !== "gross")) {
      rows.push([
        "", "", "",
        row.reason ? `${row.label} · ${row.reason}` : row.label,
        "", "", "", "", "", row.amount,
      ]);
    }
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet["!cols"] = [7, 18, 24, 60, 12, 12, 16, 16, 16, 16].map(wch => ({ wch }));
    for (const address of Object.keys(sheet)) {
      if (!address.startsWith("!") && sheet[address].t === "n") {
        const column = XLSX.utils.decode_cell(address).c;
        sheet[address].z = column === 0 ? "0" : column === 6 ? "0.############" : "#,##0.00";
      }
    }
    XLSX.utils.book_append_sheet(workbook, sheet, "Equipment");
    return workbook;
  }
  if (snapshot.hireReviews?.length) {
    const rows = snapshot.hireReviews.flatMap(review => [
      [review.name, review.basis, review.rate ?? "—", review.from, review.to],
      ...(review.basis === "monthly" ? [["Monthly divisor", review.divisor]] : []),
      MONTHLY_BILL_HEADERS, ...hireReviewTable(review),
      ...hireReviewDisclosureLines(review).map(line => [line, "", "", "", "", "", ""]),
      ["Recorded period Gross Hire", review.gross ?? "—"], [],
    ]);
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet["!cols"] = [10, 52, 18, 18, 32, 38, 24].map(wch => ({ wch }));
    XLSX.utils.book_append_sheet(workbook, sheet, "Monthly Billing Summary");
  }
  const populated = populatedBillSections(snapshot);
  const sections = snapshot.billType === "all" ? populated : [{
    category: snapshot.billType,
    groups: populated.flatMap(section => section.groups),
    subtotal: snapshot.totals.subtotal,
  }];
  for (const section of sections) {
    const table = billSectionTable(section);
    const values: BillExportCell[][] = [[BILL_EXPORT_SHEET_NAMES[section.category] || section.category], table.headers, ...table.values];
    let calendarColumns: { wch: number }[] = [];
    if (section.category === "equipment" || (snapshot.billType !== "all" && populated.some(value => value.category === "equipment"))) {
      for (const calendar of snapshot.calendars) {
        const activity = equipmentHireActivitySheetRows(calendar.rows, "hlc", calendar.consumptionNorm, calendar.meterType, false);
        calendarColumns = activity.columns;
        values.push([], ["DAILY ACTIVITY", calendar.equipmentName],
          ["Period", `${calendar.periodFrom} to ${calendar.periodTo}`],
          ...(calendar.unavailableReason ? [[calendar.unavailableReason]] : []),
          ...(String(calendar.dieselResponsibility).toLowerCase() === "vendor" ? [["Fuel / Diesel: Contractor Scope"]] : []),
          activity.headers, ...activity.values);
        if (calendar.breakdown && !calendar.rows.some(row => row.workingSheetSource)) {
          values.push([], ["ACTIVITY / BREAKDOWN CALENDAR"], calendar.breakdown.headers, ...calendar.breakdown.rows);
        }
      }
    }
    const sheet = XLSX.utils.aoa_to_sheet(values);
    sheet["!cols"] = Array.from({ length: Math.max(table.headers.length, calendarColumns.length) }, (_, index) =>
      ({ wch: Math.max(calendarColumns[index]?.wch || 14, index === 2 ? 62 : index === table.headers.length - 1 ? 24 : 18) }));
    // Financial cells remain numbers. Text comes through aoa_to_sheet as text,
    // including descriptions/reasons beginning with '=' (never formulas).
    for (const address of Object.keys(sheet)) {
      if (!address.startsWith("!") && sheet[address].t === "n") sheet[address].z = "#,##0.00";
    }
    for (let index = 0; index < table.values.length; index++) {
      const rateCell = sheet[XLSX.utils.encode_cell({ r: index + 2, c: table.headers.length - 2 })];
      if (rateCell?.t === "n") rateCell.z = "0.############";
    }
    XLSX.utils.book_append_sheet(workbook, sheet, BILL_EXPORT_SHEET_NAMES[section.category] || "Other");
  }
  return workbook;
}

function buildSavedHireTablePdf(snapshot: WholeBillSnapshot): jsPDF {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const table = snapshot.savedHireTable!;
  const headers = ["#", "Date", "Site", "Description", "Qty", "Unit", "Rate ₹", "Hire ₹", "Diesel ₹", "Total ₹"];
  const money = (value: number) => Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  const drawHeader = () => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(25, 25, 25);
    doc.text(printable(`${snapshot.companyName} / VENDOR BILL`), 10, 9);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    const lines = [
      `Vendor: ${snapshot.vendorName} | Bill: ${snapshot.saved ? snapshot.billNo : "Not yet saved"} | Status: ${billExportStatus(snapshot)}`,
      `Bill date: ${snapshot.billDate} | Period: ${snapshot.periodFrom} to ${snapshot.periodTo}`,
      `Site: ${snapshot.site} | Bill type: ${snapshot.billTypeLabel}`,
    ];
    lines.forEach((line, index) => doc.text(printable(line), 10, 15 + index * 4));
  };
  const body: any[] = [];
  for (const group of table.groups) {
    body.push([{
      content: printable(`${group.label} · ${group.hireCount} items`),
      colSpan: headers.length,
      styles: { fillColor: [240, 240, 240], fontStyle: "bold" },
    }]);
    body.push(...group.rows.map(row => row.map((value, index) =>
      index >= 6 && index <= 9 && typeof value === "number" ? money(value) : printable(value))));
    body.push([
      { content: printable(`Sub-total ${group.label}`), colSpan: 7, styles: { halign: "right", fontStyle: "bold" } },
      money(group.hireAmount), money(group.dieselAmount), money(group.total),
    ]);
  }
  body.push([
    { content: "Total hire / work", colSpan: 9, styles: { halign: "right", fontStyle: "bold" } },
    money(table.hireAmount),
  ]);
  body.push([
    { content: "Total diesel", colSpan: 9, styles: { halign: "right", fontStyle: "bold" } },
    money(table.dieselAmount),
  ]);
  body.push([
    { content: "Gross", colSpan: 9, styles: { halign: "right", fontStyle: "bold", fillColor: [180, 83, 9], textColor: 255 } },
    money(table.gross),
  ]);
  const adjustmentRows = (snapshot.financialRows || [])
    .filter(row => String(row.label).trim().toLowerCase() !== "gross");

  drawHeader();
  autoTable(doc, {
    startY: 30,
    head: [headers.map(printable)],
    body,
    theme: "grid",
    styles: { font: "helvetica", fontSize: 5.9, cellPadding: 1.2, overflow: "linebreak" },
    headStyles: { fillColor: [180, 83, 9], fontSize: 5.8 },
    columnStyles: {
      0: { cellWidth: 7, halign: "center" },
      1: { cellWidth: 19 },
      2: { cellWidth: 22 },
      3: { cellWidth: 94 },
      4: { cellWidth: 13, halign: "right" },
      5: { cellWidth: 12 },
      6: { cellWidth: 20, halign: "right" },
      7: { cellWidth: 20, halign: "right" },
      8: { cellWidth: 20, halign: "right" },
      9: { cellWidth: 20, halign: "right" },
    },
    margin: { left: 10, right: 10, top: 29, bottom: 12 },
    showHead: "everyPage",
    didDrawPage: drawHeader,
  });
  if (adjustmentRows.length) {
    autoTable(doc, {
      startY: Number((doc as any).lastAutoTable?.finalY || 30) + 4,
      head: [[{ content: "Adjustments", colSpan: 2 }]],
      body: adjustmentRows.map(row => [
        printable(row.reason ? `${row.label} · ${row.reason}` : row.label),
        money(row.amount),
      ]),
      theme: "grid",
      styles: { font: "helvetica", fontSize: 7, cellPadding: 1.5, overflow: "linebreak" },
      headStyles: { fillColor: [180, 83, 9] },
      tableWidth: 247,
      columnStyles: { 0: { cellWidth: 227 }, 1: { cellWidth: 20, halign: "right" } },
      margin: { left: 10, right: 10, top: 29, bottom: 12 },
      didParseCell: cell => {
        if (cell.section === "body" && String((cell.row.raw as string[])?.[0]) === "NET PAYABLE") {
          cell.cell.styles.fontStyle = "bold";
        }
      },
      didDrawPage: drawHeader,
    });
  }
  if (snapshot.notes?.trim()) {
    const notes = doc.splitTextToSize(printable(`Notes / remarks: ${snapshot.notes.trim()}`), width - 20);
    const y = Number((doc as any).lastAutoTable?.finalY || 30) + 4;
    if (y + notes.length * 3 < height - 15) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.text(notes, 10, y);
    }
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(80, 80, 80);
    doc.text(`Page ${page} of ${pages}`, width - 10, height - 5, { align: "right" });
  }
  return doc;
}

/** Totals and grouping are projections only; no financial calculation here. */
export function buildWholeBillPdf(snapshot: WholeBillSnapshot): jsPDF {
  if (snapshot.savedHireTable) return buildSavedHireTablePdf(snapshot);
  if (snapshot.billType.toLowerCase() === "equipment" || snapshot.hireStatementDetails?.length || snapshot.hireReviews?.length) {
    return buildWholeBillEquipmentPdf(snapshot);
  }
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const headerLines = [
    `Vendor: ${displayName(snapshot.vendorName)} | Bill: ${snapshot.saved ? snapshot.billNo : "Not yet saved"} | Status: ${billExportStatus(snapshot)}`,
    `Bill date: ${snapshot.billDate} | Period: ${snapshot.periodFrom} to ${snapshot.periodTo}`,
    `Site: ${displayName(getBaseSiteName(snapshot.site || ""))} | Bill type: ${snapshot.billTypeLabel} | Generated: ${snapshot.generatedAt}`,
    ...(snapshot.equipmentType ? [`Equipment type: ${snapshot.equipmentType}`] : []),
    ...vendorBillMasterTopRows(snapshot.vendorMasterDetails).map(({ label, value }) => `${label}: ${value}`),
  ];
  const paymentRows: BillExportCell[][] = [];
  if (snapshot.paymentInfo?.amountPaid != null) {
    paymentRows.push(["PAYMENT DETAILS", "", ""]);
    paymentRows.push(["Paid", `₹${snapshot.paymentInfo.amountPaid.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, ""]);
    const settlementLine = vendorBillSettlementLine({
      settlementType: snapshot.paymentInfo.settlementType,
      settlementAmount: snapshot.paymentInfo.settlementAmount,
      settlementReason: snapshot.paymentInfo.settlementReason,
    });
    if (snapshot.paymentInfo.settlementType === "rounded_off" && settlementLine) {
      paymentRows.push(["Settlement", settlementLine, ""]);
    }
    paymentRows.push([
      "Balance this bill",
      snapshot.paymentInfo.settlementType === "carried_forward" && settlementLine
        ? settlementLine
        : snapshot.paymentInfo.balance == null ? "" : `₹${snapshot.paymentInfo.balance.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      "",
    ]);
  }
  let headerEndY = 16;
  for (const line of headerLines) {
    headerEndY += doc.splitTextToSize(printable(line), pageWidth - 20).length * 3.4 + 1;
  }
  const pageHeaderHeight = Math.max(52, headerEndY + 3);
  const renderTable = (title: string, headers: string[], rows: BillExportCell[][], startY: number, addPage: boolean) => {
    if (addPage) doc.addPage();
    autoTable(doc, {
      startY,
      head: [[{ content: printable(title), colSpan: headers.length }], headers.map(printable)],
      body: rows.map(row => row.length > 1 && row.slice(1).every(value => value === "") && String(row[0]).length > 80
        ? [{ content: printable(row[0]), colSpan: headers.length }]
        : row.map((value, index) => {
        const money = headers[index] === "Amount" || headers[index] === "Gross Amount (₹)" || (headers[index] === "Value / Amount" && typeof value === "number");
        const qty = headers[index] === "Qty";
        const isEntityName = /^(material|materials|equipment|vendor|site|party|transporter|supplier|vehicle)(\s|$)/i.test(headers[index] ?? "");
        return typeof value === "number" && (money || qty)
          ? value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : printable(isEntityName ? displayName(String(value ?? "")) : value);
      })),
      theme: "grid", styles: { fontSize: 6.4, cellPadding: 1.5, overflow: "linebreak" },
      headStyles: { fillColor: [180, 83, 9] },
      ...(headers === MONTHLY_BILL_HEADERS ? { columnStyles: {
        0: { cellWidth: 19 }, 1: { cellWidth: 44 },
        2: { halign: "right" as const, cellWidth: 26 }, 3: { halign: "right" as const, cellWidth: 27 },
        4: { halign: "right" as const, cellWidth: 32 }, 5: { halign: "right" as const, cellWidth: 32 },
        6: { halign: "right" as const, cellWidth: 42 },
        7: { halign: "right" as const, cellWidth: 25 },
        8: { halign: "right" as const, cellWidth: 30 },
      } } : {}),
      margin: { top: pageHeaderHeight, bottom: 14, left: 10, right: 10 },
      showHead: "everyPage",
      didParseCell: cell => {
        if (cell.section === "body" && String((cell.row.raw as string[])?.[0]) === "NET PAYABLE") {
          cell.cell.styles.fontStyle = "bold";
        }
      },
    });
  };
  const table = (title: string, headers: string[], rows: BillExportCell[][]) =>
    renderTable(title, headers, rows, pageHeaderHeight, true);

  const headerLabels = new Set(["Company", "Vendor", "Bill number", "Bill date", "Period from", "Period to", "Site", "Bill type", "Equipment type", "Status", "Generated"]);
  renderTable("BILL SUMMARY / ADJUSTMENTS", ["Detail", "Value / Amount", "Reason / Reference"],
    exportSummaryRows(snapshot).filter(row => row.length && !headerLabels.has(String(row[0])))
      .map(row => [row[0], row[1] ?? "", row[2] ?? ""]).concat(paymentRows),
    pageHeaderHeight, false);
  for (const review of snapshot.hireReviews || []) {
    const grossRow: BillExportCell[] = Array(MONTHLY_BILL_HEADERS.length).fill("");
    grossRow[0] = "Recorded period Gross Hire";
    grossRow[MONTHLY_BILL_HEADERS.indexOf("Gross Amount (₹)")] = review.gross ?? "—";
    const startY = Number((doc as any).lastAutoTable?.finalY || pageHeaderHeight) + 5;
    renderTable(`Monthly Billing Summary: ${review.name} / ${review.basis} / Rate ${review.rate ?? "-"} / ${review.divisor}`,
      MONTHLY_BILL_HEADERS, [...hireReviewTable(review), grossRow,
        ...hireReviewDisclosureLines(review).map(line => [line, ...Array(MONTHLY_BILL_HEADERS.length - 1).fill("")])],
      startY, false);
  }
  const abstractTableEnd = Number((doc as any).lastAutoTable?.finalY || pageHeaderHeight);
  const vendorBottomRows = vendorBillMasterBottomRows(snapshot.vendorMasterDetails);
  let signatureY = Math.min(abstractTableEnd + 9, pageHeight - 27);
  if (vendorBottomRows.length) {
    let detailY = abstractTableEnd + 5;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(45, 45, 45);
    doc.text("VENDOR TAX / BANK DETAILS", 16, detailY);
    detailY += 4;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    for (const { label, value } of vendorBottomRows) {
      const wrapped = doc.splitTextToSize(printable(`${label}: ${value}`), pageWidth - 32);
      doc.text(wrapped, 16, detailY);
      detailY += wrapped.length * 3.2;
    }
    signatureY = Math.min(detailY + 5, pageHeight - 27);
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(70, 70, 70);
  doc.line(16, signatureY + 12, pageWidth * 0.39, signatureY + 12);
  doc.text("Vendor / Contractor Signature", 16, signatureY + 17);
  doc.line(pageWidth * 0.61, signatureY + 12, pageWidth - 16, signatureY + 12);
  doc.text("Authorized Signatory", pageWidth * 0.61, signatureY + 17);

  // Daily activity is deliberately the first detail page, immediately after the signed abstract.
  for (const calendar of snapshot.calendars || []) {
    const activity = equipmentHireActivitySheetRows(calendar.rows, calendar.dieselResponsibility, calendar.consumptionNorm, calendar.meterType, true);
    const activityHeaders = activity.headers.length ? activity.headers : ["Information"];
    const activityRows = activity.headers.length && activity.values.length
      ? activity.values
      : [[calendar.unavailableReason || "No frozen daily activity was saved for this bill."]];
    table(`DAILY ACTIVITY: ${calendar.equipmentName} / ${calendar.periodFrom} to ${calendar.periodTo}${calendar.unavailableReason ? ` / ${calendar.unavailableReason}` : ""}`,
      activityHeaders, activityRows);
    if (calendar.breakdown && !calendar.rows.some(row => row.workingSheetSource)) {
      table(`ACTIVITY / BREAKDOWN CALENDAR: ${calendar.equipmentName}`, calendar.breakdown.headers, calendar.breakdown.rows);
    }
  }
  for (const section of populatedBillSections(snapshot)) {
    const content = billSectionTable(section, { equipmentLogLinesInDescription: true });
    table(BILL_EXPORT_SHEET_NAMES[section.category] || section.category, content.headers, content.values);
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    const width = doc.internal.pageSize.getWidth();
    const height = doc.internal.pageSize.getHeight();
    doc.setTextColor(45, 45, 45);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.text(printable(`${snapshot.companyName} / VENDOR BILL`), 10, 10);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    let y = 16;
    for (const line of headerLines) {
      const wrapped = doc.splitTextToSize(printable(line), width - 20);
      doc.text(wrapped, 10, y);
      y += wrapped.length * 3.4 + 1;
    }
    if (billExportIsDraft(snapshot)) {
      doc.setTextColor(140, 140, 140);
      doc.setFontSize(8);
      doc.text(printable(DRAFT_BILL_NOTICE), 10, Math.min(y + 1, 48));
      doc.saveGraphicsState();
      // The light mark is on every page, without touching table/header content.
      doc.setTextColor(225, 225, 225);
      doc.setGState(new GState({ opacity: 0.25 }));
      doc.setFontSize(30);
      doc.text(printable(DRAFT_BILL_NOTICE), width / 2, height / 2, { angle: 25, align: "center" });
      doc.restoreGraphicsState();
    }
    doc.setTextColor(80, 80, 80);
    doc.setFontSize(7);
    doc.text(`Page ${page} of ${pages}`, width - 10, height - 6, { align: "right" });
  }
  return doc;
}

export type BillSaveHandle = { createWritable(): Promise<{ write(blob: Blob): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }> };
export type BillSavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<BillSaveHandle>;
export type BillExportEnvironment = {
  picker?: BillSavePicker;
  download(blob: Blob, filename: string): void;
};
const browserDownload = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
function browserEnvironment(): BillExportEnvironment {
  const browser = window as Window & { showSaveFilePicker?: BillSavePicker };
  return { picker: browser.showSaveFilePicker?.bind(window), download: browserDownload };
}
const aborted = (error: unknown) => error instanceof Error && error.name === "AbortError";

export async function saveWholeBillFile(
  snapshot: WholeBillSnapshot,
  kind: WholeBillExportFormat,
  environment: BillExportEnvironment = browserEnvironment(),
): Promise<{ cancelled: boolean; filename: string; notes: string[] }> {
  const filename = wholeBillFilename(snapshot, kind);
  const notes = wholeBillPricingNotes(snapshot);
  const mime = kind === "xlsx"
    ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf";
  let handle: BillSaveHandle | undefined;
  if (environment.picker) {
    try {
      // This is called in the click's user-activation stack, before generation.
      handle = await environment.picker({
        suggestedName: filename,
        types: [{ description: kind === "xlsx" ? "Excel workbook" : "PDF document", accept: { [mime]: [`.${kind}`] } }],
      });
    } catch (error) {
      if (aborted(error)) return { cancelled: true, filename, notes };
      // Embedded/unsupported browser contexts may expose the API but reject it.
      if (!(error instanceof Error) || !["SecurityError", "NotAllowedError", "NotSupportedError"].includes(error.name)) throw error;
    }
  }
  const pdfSnapshot = kind === "pdf"
    ? { ...snapshot, logoDataUrl: snapshot.logoDataUrl ?? await loadPdfLogoDataUrl(snapshot.logoFile) }
    : snapshot;
  const blob = kind === "xlsx"
    ? new Blob([XLSX.write(buildWholeBillWorkbook(snapshot), { bookType: "xlsx", type: "array" })], { type: mime })
    : buildWholeBillPdf(pdfSnapshot).output("blob");
  if (handle) {
    const writable = await handle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
    } catch (error) {
      try { await writable.abort?.(); } catch { /* Preserve the original write error. */ }
      if (aborted(error)) return { cancelled: true, filename, notes };
      throw error;
    }
  } else {
    environment.download(blob, filename);
  }
  return { cancelled: false, filename, notes };
}