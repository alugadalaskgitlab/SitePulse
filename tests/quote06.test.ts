import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const mixCalculator = readFileSync("client/public/mix-calculator.html", "utf8");
const quotationsPage = readFileSync("client/src/pages/Quotations.tsx", "utf8");

function loadInlineFunction(name: string, nextMarker: string, scope: Record<string, unknown> = {}) {
  const start = mixCalculator.indexOf(`function ${name}(`);
  const end = mixCalculator.indexOf(nextMarker, start);
  if (start < 0 || end < 0) throw new Error(`Could not locate ${name} in the Mix Calculator page`);
  const source = mixCalculator.slice(start, end).trim();
  return new Function("scope", `with(scope){${source};return ${name};}`)(scope) as (...args: any[]) => any;
}

describe("QUOTE-06 quotation revisions and labels", () => {
  it("prefills party, mix, layout, coats, units, stages and terms from saved inputs", () => {
    const controls: Record<string, { value: string; checked: boolean }> = {};
    const applyPrefill = loadInlineFunction("qgApplyQuotationPrefill", "function qgChecked(", {
      document: {
        getElementById: (id: string) => controls[id] ??= { value: "", checked: false },
      },
      qgReadSavedState: () => ({ mixTypes: [{ name: "BC" }, { name: "DBM" }] }),
    });

    applyPrefill({
      party: { name: "Roads Client", address: "Main Road", attn: "Project Manager", enquiryRef: "RFQ-7", enquiryDate: "2026-12-01" },
      subject: "BC rates",
      layout: "breakup",
      coverage: "laid",
      stages: ["plant", "laid", "allIn"],
      leadKm: 18,
      includeTack: true,
      tackSpray: 0.25,
      units: ["MT", "SQM"],
      mixes: [{ name: "BC", bitumenPercentages: [4.5, 4.75], thicknessesMm: [30], spec: "Saved specification" }],
      showTackTable: true,
      tackSprays: [0.25, 0.3],
      gst: "included",
      payment: "days",
      paymentDays: 30,
      measurement: "area",
      validityDays: 45,
      siteReady: true,
      extraTerm: "Night work",
    });

    expect(controls.qgPartyName.value).toBe("Roads Client");
    expect(controls.qgPartyAddress.value).toBe("Main Road");
    expect(controls.qgEnquiryRef.value).toBe("RFQ-7");
    expect(controls.qgLayout.value).toBe("breakup");
    expect(controls.qgStageplant.checked).toBe(true);
    expect(controls.qgStagelaid.checked).toBe(true);
    expect(controls.qgStageallIn.checked).toBe(true);
    expect(controls.qgIncludeTack.checked).toBe(true);
    expect(controls.qgUnitMT.checked).toBe(true);
    expect(controls.qgUnitCUM.checked).toBe(false);
    expect(controls.qgMixEnabled0.checked).toBe(true);
    expect(controls.qgMixEnabled1.checked).toBe(false);
    expect(controls.qgBinders0.value).toBe("4.5, 4.75");
    expect(controls.qgThicknesses0.value).toBe("30");
    expect(controls.qgSpec0.value).toBe("Saved specification");
    expect(controls.qgTackSprays.value).toBe("0.25, 0.3");
    expect(controls.qgPayment.value).toBe("days");
    expect(controls.qgPaymentDays.value).toBe("30");
    expect(controls.qgExtra.value).toBe("Night work");
  });

  it("uses the requested sign wording and keeps person labels name-based", () => {
    const signIn = loadInlineFunction("resolveMixCalculatorSignInLine", "function loadMixCalculatorSignInLine(");
    expect(signIn({ user: { fullName: "Sunil Kumar", isOwner: true } }, "admin"))
      .toBe("Signed in as Sunil Kumar · Can edit");
    expect(mixCalculator).toContain(">Submit for sign</button>");
    expect(mixCalculator).not.toContain("Signed in as '+(user.fullName||user.name)+(user.isOwner===true?' (Owner)'");
    expect(mixCalculator.slice(mixCalculator.indexOf("var quotationGeneratorEstimate"), mixCalculator.indexOf("function updateBadge()")))
      .not.toMatch(/\bOwner\b/);
    expect(quotationsPage).not.toMatch(/["'`][^"'`]*\bOwner\b[^"'`]*["'`]/);
  });

  it("exposes revision, superseded, share-history and confirmed-delete behavior", () => {
    expect(mixCalculator).toContain("reviseQuotationId");
    expect(mixCalculator).toContain("var prefill=quotation.content&&quotation.content.inputs");
    expect(mixCalculator).toContain("revisionOf:quotationGeneratorRevisionOf||undefined");
    expect(quotationsPage).toContain("function quotationStatusLabel");
    expect(quotationsPage).toContain('"Waiting for sign"');
    expect(quotationsPage).toContain("Superseded by");
    expect(quotationsPage).toContain("Sent: ${action}");
    expect(quotationsPage).toContain("window.confirm(\"Delete this unapproved quotation? This cannot be undone.\")");
    expect(quotationsPage).toContain("selected.supersededByQuotationId == null && canEditEstimates");
  });

  it("formats sent timestamps in the requested India-time style", () => {
    const start = quotationsPage.indexOf("function formatSentTimestamp(");
    const end = quotationsPage.indexOf("\nfunction quotationSentLabel(", start);
    const source = quotationsPage.slice(start, end)
      .replace("function formatSentTimestamp(value: string | Date)", "function formatSentTimestamp(value)")
      .replace("const part = (type: Intl.DateTimeFormatPartTypes)", "const part = (type)");
    const format = new Function(`${source}; return formatSentTimestamp;`)() as (value: string) => string;
    expect(format("2026-12-06T04:45:00.000Z")).toBe("06-Dec-2026 10:15 am");
  });
});
