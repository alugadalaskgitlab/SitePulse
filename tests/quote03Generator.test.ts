import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { buildQuotationPdf } from "../client/src/lib/quotationPdf";

const browserWindow: Record<string, any> = {};
vm.runInNewContext(readFileSync("client/public/quotation-generator.js", "utf8"), {
  window: browserWindow,
});
const generator = browserWindow.QuotationGenerator;

describe("QUOTE-03 saved-estimate quotation rates", () => {
  it("uses the estimate mix and its own binder rate, scaling aggregate fractions for a variant", () => {
    const savedMix = {
      name: "BC",
      binderPct: 5.4,
      density: 2.35,
      fractions: { f20mm: 25, f10mm: 20, f6mm: 15, fDust: 30, fFiller: 4.6 },
    };
    const engine = (mix: typeof savedMix) => ({
      perMT_quoted: mix.binderPct * 100 + Object.values(mix.fractions).reduce((sum, value) => sum + value, 0),
      perCum: 0,
    });
    const savedVariant = generator.makeVariant(savedMix, savedMix.binderPct);
    const changedVariant = generator.makeVariant(savedMix, 5.8);

    expect(engine(savedVariant).perMT_quoted).toBeCloseTo(engine(savedMix).perMT_quoted, 8);
    expect(savedVariant).toEqual(savedMix);
    expect(changedVariant.binderPct).toBe(5.8);
    expect(Object.keys(changedVariant)).toEqual(Object.keys(savedMix));
    expect(Object.keys(changedVariant.fractions)).toEqual(Object.keys(savedMix.fractions));
    expect(Object.keys(savedMix.fractions).reduce((sum, key) => sum + changedVariant.fractions[key], 0) + 5.8)
      .toBeCloseTo(100, 8);
    expect(changedVariant.fractions.f20mm / changedVariant.fractions.f10mm)
      .toBeCloseTo(savedMix.fractions.f20mm / savedMix.fractions.f10mm, 8);
  });

  it("passes transport into the existing rate callback and restores scopeState exactly", () => {
    const scopeState = {
      groups: { mixing: false, transport: true, spraying: false, paving: true, extra: "preserve" },
      other: { untouched: true },
    };
    const before = JSON.stringify(scopeState);
    const mix = { name: "BC", binderPct: 5.4, density: 2.35, fractions: { aggregate: 94.6 } };
    const calculateRate = (receivedMix: typeof mix, options: { transPerMT: number }) => ({
      mix: receivedMix,
      options,
      groups: { ...scopeState.groups },
      perMT_quoted: 1234.6,
      perCum: 2901.31,
    });
    const result = generator.rateAtScope(calculateRate, scopeState, "delivered", mix, 18);
    expect(result.perMT_quoted).toBe(1234.6);
    expect(result.options.transPerMT).toBe(18);
    expect(result.groups).toEqual({ mixing: true, transport: true, spraying: false, paving: false });
    expect(JSON.stringify(scopeState)).toBe(before);
  });

  it("calculates area and square-foot rates from the engine rate and coat amount", () => {
    const perMT = 2400;
    const thickness = 40;
    const density = 2.35;
    const coat = 12.5;
    const perSqm = generator.ratePerArea(perMT, thickness, density, coat);
    expect(perSqm).toBeCloseTo(perMT * (thickness / 1000) * density + coat, 8);
    expect(perSqm).toBeCloseTo(238.1, 8);
    expect(perSqm / 10.7639).toBeCloseTo(22.12, 2);
  });

  it("allows only an unchanged saved-state snapshot and rejects edited state", () => {
    const saved = { mixTypes: [{ name: "BC", binderPct: 5.4 }], scopeState: { groups: { mixing: true } } };
    expect(generator.stateMatches(saved, { scopeState: { groups: { mixing: true } }, mixTypes: [{ binderPct: 5.4, name: "BC" }] })).toBe(true);
    expect(generator.stateMatches(saved, { ...saved, mixTypes: [{ name: "BC", binderPct: 5.5 }] })).toBe(false);
  });

  it("keeps the submitted print shape compatible with QUOTE-02 preview and PDF output", () => {
    const html = readFileSync("client/public/mix-calculator.html", "utf8");
    const quotePage = readFileSync("client/src/pages/Quotations.tsx", "utf8");
    expect(html).toContain("print:print,inputs:inputs,rates:rates");
    expect(html).toContain("Submit for approval");
    expect(quotePage).toContain("const print = content.print;");
    expect(quotePage).toContain("data-testid=\"quotation-print-view\"");

    const doc = buildQuotationPdf({
      quoteNo: null,
      approvedAt: null,
      markedDraft: false,
      letterhead: {},
      print: {
        party: { name: "Roads Client" },
        subject: "Quotation for BC",
        items: [{
          title: "BC — Bituminous Concrete",
          spec: "Providing Bituminous Concrete.",
          sections: [{
            caption: "Quotation rates",
            headers: ["Bitumen %", "Thickness (mm)", "Unit", "Rate (₹)", "Scope"],
            rows: [["5.4", "40", "MT", "2,400", "Delivered at site"]],
          }],
        }],
        terms: ["GST extra as applicable."],
      },
    });
    expect(new TextDecoder().decode(new Uint8Array(doc.output("arraybuffer")).slice(0, 8))).toContain("%PDF");
  });

  it("refuses unsaved or locked estimate states before opening the generator", () => {
    const html = readFileSync("client/public/mix-calculator.html", "utf8");
    expect(html).toContain("if(_localDirty||_autoSaveTimer) throw new Error('Save the estimate first.')");
    expect(html).toContain("if(estimate.lockedByQuotationId) throw new Error('This estimate is locked by an approved quotation.')");
    expect(html).toContain("createButton.style.display=est.lockedByQuotationId?'none':''");
  });
});
