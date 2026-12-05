import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

export type QuotationPrintSection = {
  caption?: string;
  headers?: unknown[];
  rows?: unknown[][];
  note?: string;
};

export type QuotationPrintItem = {
  title?: string;
  spec?: string;
  sections?: QuotationPrintSection[];
};

export type QuotationPrintContent = {
  party?: {
    name?: string;
    address?: string;
    attn?: string;
    enquiryRef?: string;
    enquiryDate?: string;
  };
  subject?: string;
  intro?: string;
  items?: QuotationPrintItem[];
  terms?: string[];
};

export type QuotationLetterhead = {
  companyName?: string;
  address1?: string;
  address2?: string;
  emailLine?: string;
  gstin?: string;
  signatoryName?: string;
  designation?: string;
  phone?: string;
  logoDataUrl?: string | null;
  signatureDataUrl?: string | null;
};

function text(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  return JSON.stringify(value);
}

function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function quotationPdfFileName(quoteNo: string | null | undefined, partyName: string | null | undefined): string {
  const safe = (value: string) => value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/\s+/g, " ").trim();
  const quote = safe(quoteNo || "Awaiting approval");
  const party = safe(partyName || "Quotation");
  return `HLC Quotation ${quote} - ${party}.pdf`;
}

export function buildQuotationPdf(options: {
  print: QuotationPrintContent;
  letterhead: QuotationLetterhead;
  quoteNo: string | null;
  approvedAt: string | Date | null;
  markedDraft: boolean;
}): jsPDF {
  const { print, letterhead, quoteNo, approvedAt, markedDraft } = options;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const left = 18;
  const right = pageWidth - 18;
  const width = right - left;
  const bottom = pageHeight - 23;
  let y = 14;

  doc.setTextColor(0, 0, 0);
  doc.setDrawColor(0, 0, 0);
  doc.setFont("times", "normal");
  doc.setFontSize(10);

  if (letterhead.logoDataUrl) {
    try {
      const props = doc.getImageProperties(letterhead.logoDataUrl);
      const ratio = props.width / Math.max(1, props.height);
      const imageWidth = Math.min(42, 20 * ratio);
      const imageHeight = imageWidth / ratio;
      doc.addImage(letterhead.logoDataUrl, props.fileType, (pageWidth - imageWidth) / 2, y, imageWidth, imageHeight);
      y += imageHeight + 4;
    } catch {
      // An invalid optional logo must not prevent a text quotation from being created.
    }
  }

  doc.setFont("times", "normal");
  doc.setFontSize(9);
  doc.text(`Ref. No.: ${quoteNo || "Awaiting approval"}`, left, y + 4);
  const dateText = `Date: ${formatDate(approvedAt) || "—"}`;
  doc.text(dateText, right, y + 4, { align: "right" });
  if (markedDraft) {
    const draftWidth = 17;
    doc.rect(left + 67, y - 0.5, draftWidth, 6);
    doc.setFont("times", "bold");
    doc.text("DRAFT", left + 75.5, y + 3.5, { align: "center" });
  }
  y += 9;
  if (letterhead.gstin) {
    doc.text(`GSTIN: ${letterhead.gstin}`, pageWidth / 2, y, { align: "center" });
    y += 6;
  }

  const addText = (value: unknown, opts: { bold?: boolean; size?: number; indent?: number; maxWidth?: number; spacing?: number } = {}) => {
    const content = text(value);
    if (!content) return;
    const x = left + (opts.indent ?? 0);
    const available = opts.maxWidth ?? right - x;
    doc.setFont("times", opts.bold ? "bold" : "normal");
    doc.setFontSize(opts.size ?? 10);
    const lines = doc.splitTextToSize(content, available);
    const lineHeight = (opts.size ?? 10) * 0.43;
    const height = lines.length * lineHeight;
    if (y + height > bottom) {
      doc.addPage();
      y = 18;
    }
    doc.text(lines, x, y);
    y += height + (opts.spacing ?? 2);
  };

  addText("To,", { bold: true, spacing: 1 });
  addText(text(print.party?.name).toUpperCase(), { bold: true, spacing: 1 });
  addText(print.party?.address, { spacing: 1 });
  if (print.party?.attn) addText(`Kind Attn.: ${print.party.attn}`, { spacing: 1 });
  y += 1;
  addText(`Subject: ${print.subject || ""}`, { bold: true, spacing: 2 });
  doc.setLineWidth(0.25);
  doc.line(left, y - 1, right, y - 1);
  y += 2;
  const enquiry = [print.party?.enquiryRef, print.party?.enquiryDate].filter(Boolean).join(" · ");
  if (enquiry) addText(`Ref.: ${enquiry}`, { spacing: 3 });
  addText("Dear Sir,", { spacing: 2 });
  addText(print.intro, { spacing: 3 });

  for (const item of print.items ?? []) {
    addText(item.title, { bold: true, size: 11, spacing: 2 });
    if (item.spec) {
      const lines = doc.splitTextToSize(item.spec, width - 4);
      const height = lines.length * 4.4 + 3;
      if (y + height > bottom) {
        doc.addPage();
        y = 18;
      }
      doc.setLineWidth(0.45);
      doc.line(left + 1, y - 2, left + 1, y + height - 2);
      doc.setFont("times", "normal");
      doc.setFontSize(10);
      doc.text(lines, left + 4, y + 1);
      y += height;
    }
    for (const section of item.sections ?? []) {
      if (section.caption) addText(section.caption, { bold: true, spacing: 1 });
      const rows = section.rows ?? [];
      const headerCount = section.headers?.length || Math.max(1, ...rows.map(row => row.length));
      const headers = (section.headers?.length ? section.headers : Array.from({ length: headerCount }, (_, index) => `Column ${index + 1}`)).map(text);
      if (y > bottom - 18) {
        doc.addPage();
        y = 18;
      }
      autoTable(doc, {
        startY: y,
        margin: { left, right: pageWidth - right, top: 16, bottom: 23 },
        head: [headers],
        body: rows.map(row => row.map(text)),
        theme: "plain",
        styles: {
          font: "times",
          fontSize: 8.5,
          textColor: 0,
          lineColor: 0,
          lineWidth: 0.15,
          cellPadding: 1.6,
          fillColor: [255, 255, 255],
          overflow: "linebreak",
        },
        headStyles: { fontStyle: "bold", textColor: 0, fillColor: [255, 255, 255], lineWidth: 0.2 },
        didParseCell: data => {
          if (data.section === "body" && /^-?\d[\d,.]*(\s*%|\s*[a-zA-Z]*)?$/.test(String(data.cell.raw).trim())) {
            data.cell.styles.halign = "right";
          }
        },
      });
      y = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 8;
      y += 2;
      if (section.note) addText(section.note, { size: 9, spacing: 3 });
    }
    y += 3;
  }

  if ((print.terms ?? []).length) {
    addText("Terms and Conditions", { bold: true, size: 11, spacing: 2 });
    (print.terms ?? []).forEach((term, index) => addText(`${index + 1}. ${term}`, { indent: 1, spacing: 1 }));
  }
  addText("We trust our rates are in order and look forward to your valued order.", { spacing: 5 });
  addText("Thanking you,", { spacing: 1 });
  addText("Yours faithfully,", { spacing: 1 });
  addText(`For ${letterhead.companyName || ""}`, { bold: true, spacing: 1 });

  if (letterhead.signatureDataUrl) {
    try {
      const props = doc.getImageProperties(letterhead.signatureDataUrl);
      const ratio = props.width / Math.max(1, props.height);
      const imageWidth = Math.min(35, 14 * ratio);
      const imageHeight = imageWidth / ratio;
      if (y + imageHeight > bottom) {
        doc.addPage();
        y = 18;
      }
      doc.addImage(letterhead.signatureDataUrl, "PNG", left, y, imageWidth, imageHeight);
      y += 18;
    } catch {
      y += 18;
    }
  } else {
    y += 18;
  }
  addText(letterhead.signatoryName, { bold: true, spacing: 1 });
  addText(letterhead.designation, { spacing: 1 });
  addText(letterhead.phone, { spacing: 1 });

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.25);
    doc.line(left, pageHeight - 18, right, pageHeight - 18);
    doc.setFont("times", "normal");
    doc.setFontSize(8);
    const footer = [letterhead.address1, letterhead.address2, letterhead.emailLine].filter(Boolean).join(" · ");
    if (footer) doc.text(doc.splitTextToSize(footer, width - 28), left, pageHeight - 13);
    doc.text(`Page ${page} of ${pageCount}`, right, pageHeight - 8, { align: "right" });
  }
  return doc;
}
