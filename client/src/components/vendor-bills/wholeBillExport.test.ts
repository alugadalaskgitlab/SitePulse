import { describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { equipmentHireActivitySheetRows } from "./EquipmentHireBillOutput";
import { buildWholeBillPdf, buildWholeBillWorkbook, saveWholeBillFile, type BillSaveHandle } from "./wholeBillExport";
import {
  captureWholeBillSnapshot, billExportIsDraft, billSectionTable, billSummaryRows, wholeBillFilename,
  wholeBillPricingNotes, type WholeBillSnapshot,
} from "./wholeBillSnapshot";

export function exampleSnapshot(): WholeBillSnapshot {
  return {
    companyName: "HLC", vendorName: "NARASIMHULU", billNo: "", billDate: "2026-10-04",
    periodFrom: "2026-08-01", periodTo: "2026-10-04", site: "Kondapur", billType: "all",
    billTypeLabel: "All Types (Combined)", saved: false, status: "draft", generatedAt: "04 Oct 2026 14:23",
    sections: [{
      category: "material", subtotal: 3482.57, groups: [{
        label: "04-OCT-2026", subtotal: 3482.57,
        rows: [{
          date: "2026-10-04", category: "material", description: "GSB", qty: 14.3, unit: "MT",
          rate: 243.5364, amount: 3482.57, siteName: "SITE · Kondapur",
          suppliedTo: "HLC", vehicleNumber: "TS 07 UB 4721", receiptNumber: "RK/481",
          details: { "Physical Qty": 524, "Physical Unit": "CFT" },
        }],
      }],
    }],
    calendars: [],
    totals: {
      subtotal: 3482.57,
      gst: [{ label: "GST ON MATERIAL @ 5%", amount: 174.1285 }],
      totalGst: 174.1285,
      adjustments: [{ label: "ADVANCE DEDUCTION", amount: -172.31, reason: "Cash advance reference R-18" },
        { label: "Credit — agreed correction", amount: 42.17 }],
      tds: { label: "IT TDS @ 2%", amount: -69.6514 },
      // Deliberately non-derived input proves exports copy the screen result.
      netPayable: 3431.907100000003,
    },
  };
}
const readSheet = (book: XLSX.WorkBook, name: string) =>
  XLSX.utils.sheet_to_json<(string | number | null)[]>(book.Sheets[name], { header: 1, defval: null });

describe("whole-bill snapshot projection", () => {
  it("detaches all clicked state, including nested calendars and unsaved edits", () => {
    const original = exampleSnapshot();
    const captured = captureWholeBillSnapshot(original);
    original.sections[0].groups[0].rows[0].rate = 877;
    original.totals.adjustments[0].reason = "changed later";
    expect(captured.sections[0].groups[0].rows[0].rate).toBe(243.5364);
    expect(captured.totals.adjustments[0].reason).toContain("R-18");
  });
  it("preserves exact supplied money values and every signed reason without deriving them", () => {
    const snapshot = exampleSnapshot();
    const rows = billSummaryRows(snapshot);
    expect(rows).toContainEqual(["NET PAYABLE", snapshot.totals.netPayable]);
    expect(rows).toContainEqual(["ADVANCE DEDUCTION", -172.31, "Cash advance reference R-18"]);
    expect(rows).toContainEqual(["IT TDS @ 2%", -69.6514, ""]);
  });
  it("exports missing rates as blank and Rate not set, without changing supplied subtotal", () => {
    const snapshot = exampleSnapshot();
    const row = snapshot.sections[0].groups[0].rows[0];
    row.rate = 0;
    row.amount = 0;
    const table = billSectionTable(snapshot.sections[0]);
    expect(table.values[1].slice(-2)).toEqual([null, "Rate not set"]);
    expect(table.values.at(-1)?.at(-1)).toBe(3482.57);
    expect(wholeBillPricingNotes(snapshot)).toEqual(["1 rows have no rate — not included in the total"]);
  });
  it("flags the concrete historic zero-rate/nonzero-amount conflict without changing money", () => {
    const snapshot = exampleSnapshot();
    snapshot.sections[0].groups[0].rows[0].rate = null;
    const before = JSON.stringify(snapshot);
    expect(wholeBillPricingNotes(snapshot)[1]).toContain("nonzero on-screen amounts");
    expect(wholeBillPricingNotes(snapshot).join(" ")).not.toContain("not included in the total");
    expect(JSON.stringify(snapshot)).toBe(before);
  });
  it("allows explicitly priced zero, never converts unknown rate to a guessed number", () => {
    const snapshot = exampleSnapshot();
    snapshot.sections[0].groups[0].rows[0].rate = 0;
    snapshot.sections[0].groups[0].rows[0].priced = true;
    expect(billSectionTable(snapshot.sections[0]).values[1].at(-2)).toBe(0);
    expect(wholeBillPricingNotes(snapshot)).toEqual([]);
  });
  it.each(["draft", "verified", "approved", "paid"])("retains status %s and watermark rule", status => {
    const snapshot = { ...exampleSnapshot(), saved: true, status };
    expect(billExportIsDraft(snapshot)).toBe(status === "draft");
    expect(wholeBillFilename(snapshot, "pdf")).toContain(`_${status.toUpperCase()}.pdf`);
  });
  it("sanitizes vendor filenames and uses UNSAVED, regardless of typed bill number", () => {
    const snapshot = exampleSnapshot();
    snapshot.vendorName = 'NARA/SIM\\HULU:*?"<>|';
    snapshot.billNo = "TEMP-432";
    expect(wholeBillFilename(snapshot, "xlsx")).toBe("NARASIMHULU_2026-08-01_to_2026-10-04_UNSAVED.xlsx");
    expect(billSummaryRows(snapshot)).toContainEqual(["Bill number", "Not yet saved"]);
  });
});

describe("whole-bill workbook and PDF", () => {
  it("includes populated Vendor Master details in PDF headers and omits empty fields", () => {
    const snapshot = exampleSnapshot();
    snapshot.vendorMasterDetails = {
      name: "NARASIMHULU",
      businessName: "Narasimhulu Transport",
      address: "17 Road, Jaipur",
      gstNumber: "08ABCDE1234F1Z5",
      contactPersonName: "Ramesh Sharma",
      contactPhone: "9876543210",
      panNumber: "ABCDE1234F",
      bankAccountName: "Narasimhulu Transport",
      bankName: "State Bank",
      bankAccountNumber: "1234567890",
      bankIfsc: "SBIN0000123",
    };
    const fullPdf = buildWholeBillPdf(snapshot).output();
    for (const detail of [
      "Business name: NARASIMHULU TRANSPORT", "Address: 17 Road, Jaipur",
      "GSTIN: 08ABCDE1234F1Z5", "Contact person: Ramesh Sharma", "Phone: 9876543210",
    ]) expect(fullPdf).toContain(detail);
    for (const detail of [
      "PAN: ABCDE1234F", "Bank account name: NARASIMHULU TRANSPORT", "Bank name: State Bank",
      "Account number: 1234567890", "IFSC: SBIN0000123",
    ]) expect(fullPdf).toContain(detail);

    const nameOnlyPdf = buildWholeBillPdf({
      ...snapshot,
      vendorMasterDetails: { name: "NARASIMHULU" },
    }).output();
    for (const label of ["Business name:", "Address:", "GSTIN:", "Contact person:", "Phone:", "PAN:", "Bank account name:", "Bank name:", "Account number:", "IFSC:"]) {
      expect(nameOnlyPdf).not.toContain(label);
    }
    const workbook = buildWholeBillWorkbook(snapshot);
    const workbookText = Object.values(workbook.Sheets)
      .flatMap(sheet => XLSX.utils.sheet_to_json<(string | number | null)[]>(sheet, { header: 1 }).flat())
      .map(value => String(value ?? ""))
      .join(" ");
    expect(workbookText).not.toContain("Rajesh Equipment Services Pvt Ltd");
    expect(workbookText).not.toContain("ABCDE1234F");
  });

  it("prints settlement amounts and reasons in both generic and equipment bill PDFs", () => {
    const base = {
      ...exampleSnapshot(),
      saved: true,
      status: "paid",
      paymentInfo: {
        amountPaid: 99.5,
        balance: 0,
        settlementType: "rounded_off" as const,
        settlementAmount: 0.5,
        settlementReason: "Agreed rounding",
      },
    };
    const genericPdf = buildWholeBillPdf(base).output();
    expect(genericPdf).toContain("Paid");
    expect(genericPdf).toContain("Rounded off Rs. 0.50 -");
    expect(genericPdf).toContain("Agreed rounding");
    expect(genericPdf).toContain("Balance this bill");
    expect(genericPdf).toContain("Rs. 0.00");

    const equipmentPdf = buildWholeBillPdf({ ...base, billType: "equipment" }).output();
    expect(equipmentPdf).toContain("Paid");
    expect(equipmentPdf).toContain("Rounded off Rs. 0.50 -");
    expect(equipmentPdf).toContain("Agreed rounding");
    expect(equipmentPdf).toContain("Balance this bill");
    expect(equipmentPdf).toContain("Rs. 0.00");
  });

  it("exports the saved nonmonthly hire table without monthly summary or daily activity blocks", () => {
    const snapshot = exampleSnapshot();
    snapshot.saved = true;
    snapshot.status = "approved";
    snapshot.billType = "equipment";
    snapshot.billTypeLabel = "Equipment hire";
    snapshot.savedHireTable = {
      groups: [{
        label: "18-SEP-2026", hireCount: 1,
        rows: [
          [1, "18-SEP-2026", "HLC", "Tipper | TS09AB 1001 | Hired — Owner · Daily hire · 9 trips", 1, "DAYS", 5000, 5000, "", ""],
          ["", "", "", "Diesel reimbursement · 102.5 km ÷ 2.5 km/L", "41.00", "L", 104.61, "", 4289.01, 9289.01],
        ],
        hireAmount: 5000, dieselAmount: 4289.01, total: 9289.01,
      }],
      hireAmount: 5000, dieselAmount: 4289.01, gross: 9289.01,
    };
    snapshot.financialRows = [
      { label: "IT TDS @ 2%", amount: -185.78 },
      { label: "NET PAYABLE", amount: 9103.23 },
    ];
    const savedHirePdf = buildWholeBillPdf(snapshot) as any;
    const pdf = savedHirePdf.output();
    const adjustmentTable = savedHirePdf.lastAutoTable;
    expect(adjustmentTable.columns.map((column: any) => column.width)).toEqual([227, 20]);
    expect(adjustmentTable.body.find((row: any) => row.raw?.[0] === "NET PAYABLE")?.cells[0].styles.fontStyle).toBe("bold");
    expect(pdf).toContain("18-SEP-2026");
    expect(pdf).toContain("Rate Rs.");
    expect(pdf).toContain("Hire Rs.");
    expect(pdf).toContain("Diesel Rs.");
    expect(pdf).toContain("Total Rs.");
    expect(pdf).toContain("Tipper | TS09AB 1001 | Hired - Owner");
    expect(pdf).toContain("Daily hire");
    expect(pdf).toContain("9 trips");
    expect(pdf).toContain("9,289.01");
    expect(pdf).toContain("IT TDS @ 2%");
    expect(pdf).toContain("9,103.23");
    expect(pdf).toContain("Total hire / work");
    expect(pdf).toContain("Total diesel");
    expect(pdf).toContain("Gross");
    expect(pdf.indexOf("Gross")).toBeLessThan(pdf.indexOf("IT TDS @ 2%"));
    expect((pdf.match(/IT TDS @ 2%/g) || [])).toHaveLength(1);
    expect((pdf.match(/NET PAYABLE/g) || [])).toHaveLength(1);
    expect(pdf).not.toContain("(Type)");
    expect(pdf).not.toContain("MONTHLY BILLING SUMMARY");
    expect(pdf).not.toContain("DAILY ACTIVITY");
  });

  it("exports saved hire table rows and adjustments on the Equipment sheet", () => {
    const snapshot = exampleSnapshot();
    snapshot.billType = "equipment";
    snapshot.savedHireTable = {
      groups: [{
        label: "18-SEP-2026", hireCount: 1,
        rows: [
          [1, "18-SEP-2026", "HLC", "Tipper | TS09AB 1001 · Daily hire", 1, "DAYS", 5000, 5000, "", ""],
          ["", "", "", "Diesel reimbursement · 100 km", 41, "L", 104.61, "", 4289.01, 9289.01],
        ],
        hireAmount: 5000, dieselAmount: 4289.01, total: 9289.01,
      }],
      hireAmount: 5000, dieselAmount: 4289.01, gross: 9289.01,
    };
    snapshot.financialRows = [
      { label: "Gross", amount: 9289.01 },
      { label: "IT TDS @ 2%", amount: -185.78, reason: "=1+1" },
      { label: "NET PAYABLE", amount: 9103.23 },
    ];

    const workbook = buildWholeBillWorkbook(snapshot);
    expect(workbook.SheetNames).toEqual(["Summary", "Equipment"]);
    expect(workbook.SheetNames).not.toContain("Monthly Billing Summary");
    const sheet = workbook.Sheets.Equipment;
    const rows = readSheet(workbook, "Equipment");
    expect(rows[0][0]).toBe("Equipment");
    expect(rows[1]).toEqual(["#", "Date", "Site", "Description", "Qty", "Unit", "Rate ₹", "Hire ₹", "Diesel ₹", "Total ₹"]);
    expect(rows[2][0]).toBe("18-SEP-2026 · 1 items");
    expect(rows[3][0]).toBe(1);
    expect(rows[4][0]).toBe("");
    expect(rows[5]).toEqual(["Sub-total 18-SEP-2026", "", "", "", "", "", "", 5000, 4289.01, 9289.01]);
    expect(rows[6][0]).toBe("Total hire / work");
    expect(rows[6][9]).toBe(5000);
    expect(rows[7][0]).toBe("Total diesel");
    expect(rows[7][9]).toBe(4289.01);
    expect(rows[8][0]).toBe("Gross");
    expect(rows[8][9]).toBe(9289.01);
    expect(rows[10][0]).toBe("Adjustments");
    expect(rows[11][3]).toBe("IT TDS @ 2% · =1+1");
    expect(rows[11][9]).toBe(-185.78);
    expect(rows[12][3]).toBe("NET PAYABLE");
    expect(rows[12][9]).toBe(9103.23);
    expect(sheet.G4.z).toBe("0.############");
    expect(sheet.J6.z).toBe("#,##0.00");
    expect(sheet.J12.z).toBe("#,##0.00");
    expect(sheet.D12.t).toBe("s");
    expect(sheet.D12.f).toBeUndefined();
    expect(sheet["!cols"]?.[3].wch).toBe(60);
  });

  it("exports both daily and hourly lines from a mixed-basis saved bill", () => {
    const snapshot = exampleSnapshot();
    snapshot.saved = true;
    snapshot.status = "draft";
    snapshot.billType = "equipment";
    snapshot.billTypeLabel = "Equipment hire";
    snapshot.savedHireTable = {
      groups: [
        {
          label: "16-SEP-2026", hireCount: 1,
          rows: [[1, "16-SEP-2026", "ALLADURG", "JCB | AP21Q7292 · Daily hire", 1, "DAYS", 5500, 5500, "", 5500]],
          hireAmount: 5500, dieselAmount: 0, total: 5500,
        },
        {
          label: "17-SEP-2026", hireCount: 1,
          rows: [[2, "17-SEP-2026", "ALLADURG", "JCB | AP21Q7292 · Hourly hire", 7.92, "HRS", 900, 7128, "", 7128]],
          hireAmount: 7128, dieselAmount: 0, total: 7128,
        },
      ],
      hireAmount: 12628, dieselAmount: 0, gross: 12628,
    };
    snapshot.financialRows = [{ label: "Gross", amount: 12628 }];

    const pdf = buildWholeBillPdf(snapshot).output();
    expect(pdf).toContain("JCB | AP21Q7292  /  Daily hire");
    expect(pdf).toContain("JCB | AP21Q7292  /  Hourly hire");
    expect(pdf).toContain("5,500.00");
    expect(pdf).toContain("7,128.00");

    const rows = readSheet(buildWholeBillWorkbook(snapshot), "Equipment");
    expect(rows.some(row => row.includes("JCB | AP21Q7292 · Daily hire"))).toBe(true);
    expect(rows.some(row => row.includes("JCB | AP21Q7292 · Hourly hire"))).toBe(true);
    expect(rows.some(row => row[0] === "Gross" && row[9] === 12628)).toBe(true);
  });

  it("formats saved hire Equipment row numbers as whole numbers", () => {
    const snapshot = exampleSnapshot();
    snapshot.billType = "equipment";
    snapshot.savedHireTable = {
      groups: [{
        label: "18-SEP-2026", hireCount: 3,
        rows: [1, 2, 3].map(number => [
          number, "18-SEP-2026", "HLC", `Tipper ${number}`, 1, "DAYS", 5000, 5000, "", "",
        ]),
        hireAmount: 15000, dieselAmount: 0, total: 15000,
      }],
      hireAmount: 15000, dieselAmount: 0, gross: 15000,
    };
    const sheet = buildWholeBillWorkbook(snapshot).Sheets.Equipment;
    expect([sheet.A4.v, sheet.A5.v, sheet.A6.v]).toEqual([1, 2, 3]);
    expect([sheet.A4.z, sheet.A5.z, sheet.A6.z]).toEqual(["0", "0", "0"]);
  });

  it("places Summary first and never creates empty combined category sheets", () => {
    const snapshot = exampleSnapshot();
    snapshot.sections.push({ category: "transport", subtotal: 0, groups: [] });
    expect(buildWholeBillWorkbook(snapshot).SheetNames).toEqual(["Summary", "Materials"]);
  });
  it("creates exactly two sheets for a single type, including incidental other-category rows", () => {
    const snapshot = exampleSnapshot();
    snapshot.billType = "material";
    snapshot.sections.push({ category: "other", subtotal: 0, groups: [{ label: "Missing date", subtotal: 0,
      rows: [{ ...snapshot.sections[0].groups[0].rows[0], category: "other", description: "Incidental charge" }] }] });
    const book = buildWholeBillWorkbook(snapshot);
    expect(book.SheetNames).toEqual(["Summary", "Materials"]);
    expect(readSheet(book, "Materials").flat()).toContain("Incidental charge");
  });
  it("keeps grouping/order supplied by the screen and puts sub-lines into separate columns", () => {
    const snapshot = exampleSnapshot();
    const group = snapshot.sections[0].groups[0];
    group.rows.unshift({ ...group.rows[0], description: "First row as displayed" });
    const table = billSectionTable(snapshot.sections[0]);
    expect(table.headers).toContain("Vehicle");
    expect(table.headers).toContain("Receipt");
    expect(table.headers).toContain("Physical Qty");
    expect(table.values[1][2]).toBe("First row as displayed");
    expect(table.values[2][2]).toBe("GSB");
    expect(table.values[0][2]).toBe("04-OCT-2026");
  });
  it("reuses the existing hire daily formatter inside Equipment without a third sheet", () => {
    const snapshot = exampleSnapshot();
    snapshot.billType = "equipment";
    snapshot.sections[0].category = "equipment";
    const calendar = {
      equipmentName: "JCB-SITE", periodFrom: "2026-10-04", periodTo: "2026-10-04",
      rows: [{ date: "2026-10-04", status: "Breakdown" as const, remarks: "Hydraulic seal", downtimeHours: 3.2 }],
      dieselResponsibility: "vendor",
    };
    snapshot.calendars = [calendar];
     const expected = equipmentHireActivitySheetRows(calendar.rows, "hlc", undefined, undefined, false);
    const book = buildWholeBillWorkbook(snapshot);
    expect(book.SheetNames).toEqual(["Summary", "Equipment"]);
    const values = readSheet(book, "Equipment");
    expect(values.some(row => JSON.stringify(row.slice(0, expected.headers.length)) === JSON.stringify(expected.headers))).toBe(true);
    expect(values.some(row => row.includes(expected.values[0].at(-1)!))).toBe(true);
     expect(expected.headers).toEqual(expect.arrayContaining(["Expected", "Difference", "Norm", "Opening Tank", "Closing Tank", "Status / Remarks"]));
  });
  it("preserves spreadsheet values as text, not executable formulas", () => {
    const snapshot = exampleSnapshot();
    snapshot.sections[0].groups[0].rows[0].description = "=HYPERLINK(\"evil\")";
    const sheet = buildWholeBillWorkbook(snapshot).Sheets.Materials;
    expect(sheet.C4.t).toBe("s");
    expect(sheet.C4.f).toBeUndefined();
  });
  it("serializes a real workbook and retains exact totals through read-back", () => {
    const snapshot = exampleSnapshot();
    const bytes = XLSX.write(buildWholeBillWorkbook(snapshot), { type: "array", bookType: "xlsx" });
    const workbook = XLSX.read(bytes, { type: "array" });
    const net = readSheet(workbook, "Summary").find(row => row[0] === "NET PAYABLE");
    expect(net?.[1]).toBe(snapshot.totals.netPayable);
  });
  it.each(["draft", "verified", "approved", "paid"])("makes paginated PDF for %s with repeat headers and correct marks", status => {
    const snapshot = exampleSnapshot();
    snapshot.saved = true;
    snapshot.status = status;
    const row = snapshot.sections[0].groups[0].rows[0];
    snapshot.sections[0].groups[0].rows = Array.from({ length: 93 }, (_, i) => ({ ...row, description: `Material delivery ${i}` }));
    const pdf = buildWholeBillPdf(snapshot);
    const text = pdf.output();
    expect(pdf.getNumberOfPages()).toBeGreaterThan(2);
    expect(text.split("HLC / VENDOR BILL").length - 1).toBe(pdf.getNumberOfPages());
    expect(text).toContain(`Status: ${status.toUpperCase()}`);
    expect(text).toContain(`Page ${pdf.getNumberOfPages()} of ${pdf.getNumberOfPages()}`);
    expect(text.includes("DRAFT - NOT A FINAL BILL")).toBe(status === "draft");
    expect(text).toContain("NET PAYABLE");
  });
});

describe("save picker and download", () => {
  it("invokes picker before generation, writes a real workbook, and leaves input unchanged", async () => {
    const snapshot = exampleSnapshot();
    const before = JSON.stringify(snapshot);
    const write = vi.fn(async (_blob: Blob) => {});
    const close = vi.fn(async () => {});
    const handle: BillSaveHandle = { createWritable: async () => ({ write, close }) };
    const picker = vi.fn(async () => handle);
    const download = vi.fn();
    const saving = saveWholeBillFile(snapshot, "xlsx", { picker, download });
    expect(picker).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
    const result = await saving;
    expect(result.cancelled).toBe(false);
    expect(write.mock.calls[0][0].type).toContain("spreadsheetml");
    expect(close).toHaveBeenCalledOnce();
    expect(download).not.toHaveBeenCalled();
    expect(JSON.stringify(snapshot)).toBe(before);
  });
  it("treats user cancellation as cancellation, not an unsolicited fallback download", async () => {
    const download = vi.fn();
    const result = await saveWholeBillFile(exampleSnapshot(), "pdf", {
      picker: async () => { throw new DOMException("Cancelled", "AbortError"); }, download,
    });
    expect(result.cancelled).toBe(true);
    expect(download).not.toHaveBeenCalled();
  });
  it("falls back to a real file download when the picker is unsupported", async () => {
    const download = vi.fn();
    await saveWholeBillFile(exampleSnapshot(), "pdf", { download });
    expect(download).toHaveBeenCalledOnce();
    expect(download.mock.calls[0][0].type).toBe("application/pdf");
    expect(download.mock.calls[0][1]).toMatch(/_UNSAVED.pdf$/);
  });
  it("falls back for exposed-but-restricted pickers", async () => {
    const download = vi.fn();
    await saveWholeBillFile(exampleSnapshot(), "xlsx", {
      picker: async () => { throw new DOMException("Embedded frame", "SecurityError"); }, download,
    });
    expect(download).toHaveBeenCalledOnce();
  });
  it("reports a real write failure, aborts the stream and never downloads a duplicate", async () => {
    const abort = vi.fn(async () => {});
    const download = vi.fn();
    await expect(saveWholeBillFile(exampleSnapshot(), "pdf", {
      picker: async () => ({ createWritable: async () => ({
        write: async () => { throw new Error("Disk is full"); }, close: async () => {}, abort,
      }) }), download,
    })).rejects.toThrow("Disk is full");
    expect(abort).toHaveBeenCalledOnce();
    expect(download).not.toHaveBeenCalled();
  });
});