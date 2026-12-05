import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildQuotationPdf, quotationPdfFileName } from "../client/src/lib/quotationPdf";

describe("QUOTE-02 quotation output", () => {
  it("shows the SitePulse login and edit access in the calculator top bar", () => {
    const html = readFileSync("client/public/mix-calculator.html", "utf8");
    const functionMatch = html.match(/function resolveMixCalculatorSignInLine\(authResponse,currentRole\)\s*\{[\s\S]*?\n\}/);
    expect(functionMatch).not.toBeNull();
    const resolveLine = new Function(`return (${functionMatch![0]});`)() as
      (authResponse: unknown, currentRole: string) => string;
    expect(resolveLine({ user: { fullName: "Sunil Kumar", isOwner: true } }, "admin"))
      .toBe("Signed in as Sunil Kumar (Owner) · Can edit");
    expect(resolveLine({ fullName: "Engineer One", isOwner: false }, "manager"))
      .toBe("Signed in as Engineer One · View only");
    expect(resolveLine(null, "admin")).toBe("PIN access — not signed in to SitePulse");
    expect(html).toContain("fetch('/api/auth/me'");
    expect(html).toContain("credentials:'include'");
  });

  it("renders the approval choice and later signature as separate history entries", () => {
    const page = readFileSync("client/src/pages/Quotations.tsx", "utf8");
    expect(page).toContain('isOwner && selected.status === "approved" && !selected.signed');
    expect(page).toContain("Add my signature");
    expect(page).toContain("selected.approvedSigned != null && selected.approvedMarkedDraft != null");
    expect(page).toContain("Approved — ");
    expect(page).toContain("Signature added — ");
    expect(page).toContain("formatTimestamp(selected.signedAt)");
  });

  it("uses the main-app role before a manager PIN and keeps view-only users out of admin mode", () => {
    const html = readFileSync("client/public/mix-calculator.html", "utf8");
    const roleLine = html.match(/var role = ([^;]+);/);
    expect(roleLine).not.toBeNull();
    const resolveRole = new Function("window", "cookieVal", `return ${roleLine![1]};`) as
      (windowValue: { __serverRole?: string }, cookieVal: string) => string;

    expect(resolveRole({ __serverRole: "admin" }, "manager.signed-pin")).toBe("admin");
    expect(resolveRole({}, "manager.signed-pin")).toBe("manager");
    expect(resolveRole({}, "admin.signed-pin")).toBe("admin");
    expect(resolveRole({}, "manager.signed-pin")).not.toBe("admin");
  });

  it("builds a real-text A4 PDF with two items, three tables, and the requested file name", () => {
    const doc = buildQuotationPdf({
      quoteNo: "HLC/QTN/2026-27/0001",
      approvedAt: "2026-11-30T04:53:00.000Z",
      markedDraft: false,
      letterhead: {
        companyName: "HLC Roads",
        address1: "Road 1",
        address2: "Hyderabad",
        emailLine: "office@example.test",
        gstin: "36ABCDE1234F1Z5",
        signatoryName: "Site Owner",
        designation: "Director",
        phone: "040-12345678",
      },
      print: {
        party: { name: "Roads Client", address: "Client address", enquiryRef: "ENQ-4" },
        subject: "Road work rates",
        intro: "We are pleased to submit our rates.",
        items: [
          {
            title: "Bituminous Concrete",
            spec: "30 mm compacted thickness",
            sections: [
              { caption: "Rate summary", headers: ["Description", "Qty", "Rate"], rows: [["BC", "10", "200"]] },
              { caption: "Materials", headers: ["Material", "Unit", "Amount"], rows: [["Aggregate", "MT", "1200"]] },
            ],
          },
          {
            title: "Prime Coat",
            spec: "As per specification",
            sections: [
              { caption: "Rate summary", headers: ["Description", "Qty", "Rate"], rows: [["Prime coat", "20", "50"]] },
            ],
          },
        ],
        terms: ["Rates include labour.", "Valid for 30 days."],
      },
    });
    const output = new Uint8Array(doc.output("arraybuffer"));
    const pdfText = doc.output() || "";
    expect(new TextDecoder().decode(output.slice(0, 8))).toContain("%PDF");
    expect(pdfText).toContain("ROADS CLIENT");
    expect(pdfText).toContain("Terms and Conditions");
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(210, 0);
    expect(quotationPdfFileName("HLC/QTN/2026-27/0001", "Roads Client"))
      .toBe("HLC Quotation HLC-QTN-2026-27-0001 - Roads Client.pdf");
  });

  it("embeds the saved letterhead signature in the approved quotation PDF", () => {
    const doc = buildQuotationPdf({
      quoteNo: "HLC/QTN/2026-27/0002",
      approvedAt: "2026-12-01T04:53:00.000Z",
      markedDraft: false,
      letterhead: {
        companyName: "HLC Roads",
        signatoryName: "Site Owner",
        signatureDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
      },
      print: {
        party: { name: "Roads Client" },
        subject: "Road work rates",
        items: [],
        terms: [],
      },
    });
    const pdf = doc.output() || "";
    expect(new TextDecoder().decode(new Uint8Array(doc.output("arraybuffer")).slice(0, 8))).toContain("%PDF");
    expect(pdf).toContain("/Subtype /Image");
  });
});
