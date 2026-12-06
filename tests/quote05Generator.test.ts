import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync("client/public/mix-calculator.html", "utf8");

function loadInlineFunction(name: string, nextMarker: string, scope: Record<string, unknown> = {}) {
  const start = html.indexOf(`function ${name}(`);
  const end = html.indexOf(nextMarker, start);
  if (start < 0 || end < 0) throw new Error(`Could not locate ${name} in the Mix Calculator page`);
  const source = html.slice(start, end).trim();
  return new Function("scope", `with(scope){${source};return ${name};}`)(scope) as (...args: any[]) => any;
}

const buildGridSections = loadInlineFunction("qgBuildRateGridSections", "function qgBuildContent(");
const scopeDefaults = loadInlineFunction("qgScopeDefaults", "function qgLoadPreviewLetterhead(");
const lastSavedLabel = loadInlineFunction("formatEstimateLastSavedLabel", "var quotationGeneratorEstimate");

type BuilderOptions = {
  layout?: "single" | "breakup";
  coverage?: "plant" | "delivered" | "laid";
  units?: string[];
  stages?: string[];
  binders?: number[];
  thicknesses?: number[];
  includePrime?: boolean;
  includeTack?: boolean;
  tackSpray?: string;
  laidBase?: number;
  allInBase?: number;
  coatRatePerUnit?: number;
  showPrime?: boolean;
  showTack?: boolean;
};

function buildContent(options: BuilderOptions = {}) {
  const layout = options.layout ?? "single";
  const coverage = options.coverage ?? "laid";
  const units = options.units ?? ["MT", "CUM", "SQM", "SFT"];
  const stages = options.stages ?? ["plant", "delivered", "laid"];
  const binders = options.binders ?? [5.4, 5.8];
  const thicknesses = options.thicknesses ?? [30, 40];
  const checks: Record<string, boolean> = {
    qgUnitMT: units.includes("MT"),
    qgUnitCUM: units.includes("CUM"),
    qgUnitSQM: units.includes("SQM"),
    qgUnitSFT: units.includes("SFT"),
    qgIncludePrime: !!options.includePrime,
    qgIncludeTack: !!options.includeTack,
    qgShowPrime: !!options.showPrime,
    qgShowTack: !!options.showTack,
    qgStageplant: stages.includes("plant"),
    qgStagedelivered: stages.includes("delivered"),
    qgStagelaid: stages.includes("laid"),
    qgStageallIn: stages.includes("allIn"),
  };
  const fields: Record<string, string> = {
    qgPartyName: "Roads Client",
    qgLayout: layout,
    qgCoverage: coverage,
    qgLead: "18",
    qgSpec0: "",
    qgPrimeSpray: "0.50",
    qgTackSpray: options.tackSpray ?? "0.30",
    qgPrimeSprays: "0.50,0.60",
    qgTackSprays: "0.30,0.40",
  };
  const selection = {
    index: 0,
    savedMix: { name: "BC", density: 2.35 },
    binders,
    thicknesses,
  };
  const gridHelper = buildGridSections;
  const scope = {
    qgSelectedMixes: () => [selection],
    qgInput: (id: string) => fields[id] ?? "",
    qgChecked: (id: string) => checks[id] === true,
    qgReadSavedState: () => ({ inputs: { transRate: 0, transPayload: 1, bitPrice: 0 }, transReturnTrip: false }),
    qgHasLayingScope: (stageIds: string[]) => stageIds.some((id) => id === "laid" || id === "allIn"),
    qgParseList: (value: string) => String(value || "").split(/[,;\n]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0),
    qgBuildRateGridSections: gridHelper,
    qgScopeSpecification: (_name: string, scopeName: string) => `Specification for ${scopeName}`,
    qgCoatRate: (_kind: string, spray: number) => spray * (options.coatRatePerUnit ?? 20),
    qgTerms: () => [],
    QuotationGenerator: {
      transportPerMT: () => 0,
      makeVariant: (mix: Record<string, unknown>, binderPct: number) => ({ ...mix, binderPct }),
      rateAtScope: (_compute: unknown, _scopeState: unknown, stage: string, variant: { binderPct: number }) => {
        const base = {
          plant: 100,
          delivered: 120,
          laid: options.laidBase ?? 150,
          allIn: options.allInBase ?? 180,
        }[stage as "plant" | "delivered" | "laid" | "allIn"];
        const perMT_quoted = base + variant.binderPct * 10;
        return { perMT_quoted, perCum: perMT_quoted * 2.35 };
      },
      ratePerArea: (perMT: number, thickness: number, density: number, coat: number) =>
        perMT * (thickness / 1000) * density + coat,
    },
    scopeState: {},
    _computeRate: () => ({}),
    QUOTATION_STAGES: [
      { id: "plant", label: "At plant" },
      { id: "delivered", label: "With transport" },
      { id: "laid", label: "Laid at site" },
      { id: "allIn", label: "All-in" },
    ],
    QUOTATION_MIX_NAMES: { BC: "Bituminous Concrete" },
    quotationGeneratorEstimate: { name: "Sample estimate", currentVersionNo: 1 },
    quotationGeneratorState: { quoteMode: "full_road" },
  };
  const source = html.slice(
    html.indexOf("function qgBuildContent(){"),
    html.indexOf("\nfunction qgPreviewHtml(", html.indexOf("function qgBuildContent(){")),
  ).trim();
  const run = new Function("scope", `with(scope){${source};return qgBuildContent();}`) as (input: unknown) => any;
  return run(scope);
}

describe("QUOTE-05 quotation grid", () => {
  it("groups one-rate MT/cum rows and area rows without changing raw rates", () => {
    const content = buildContent();
    const mix = content.print.items[0];
    expect(mix.sections.map((section: any) => section.caption)).toEqual([
      "A. Rate per MT and per cum",
      "B. Rate per sqm and per sft, by compacted thickness",
    ]);
    expect(mix.sections[0].headers).toEqual([
      "Bitumen % by weight of mix",
      "Rate ₹ / MT",
      "Rate ₹ / cum",
    ]);
    expect(mix.sections[0].rows).toEqual([
      [5.4, 204, 479],
      [5.8, 208, 489],
    ]);
    expect(mix.sections[1].headers).toEqual([
      "Bitumen %",
      "Thickness",
      "Rate ₹ / sqm",
      "Rate ₹ / sft",
    ]);
    expect(mix.sections[1].rows).toHaveLength(4);
    expect(mix.sections[1].rows.map((row: unknown[]) => row.slice(0, 2))).toEqual([
      [5.4, "30 mm"],
      ["", "40 mm"],
      [5.8, "30 mm"],
      ["", "40 mm"],
    ]);
    expect(JSON.stringify(mix.sections)).not.toMatch(/\"Unit\"|\"Scope\"/);

    const expectedRates = [5.4, 5.8].flatMap((binderPct) => {
      const perMT = 150 + binderPct * 10;
      const areaAt30 = perMT * 0.03 * 2.35;
      const areaAt40 = perMT * 0.04 * 2.35;
      return [
        { mix: "BC", bitumenPct: binderPct, thicknessMm: 30, unit: "SQM", stage: "laid", rate: areaAt30 },
        { mix: "BC", bitumenPct: binderPct, thicknessMm: 30, unit: "SFT", stage: "laid", rate: areaAt30 / 10.7639 },
        { mix: "BC", bitumenPct: binderPct, thicknessMm: 40, unit: "SQM", stage: "laid", rate: areaAt40 },
        { mix: "BC", bitumenPct: binderPct, thicknessMm: 40, unit: "SFT", stage: "laid", rate: areaAt40 / 10.7639 },
        { mix: "BC", bitumenPct: binderPct, thicknessMm: null, unit: "MT", stage: "laid", rate: perMT },
        { mix: "BC", bitumenPct: binderPct, thicknessMm: null, unit: "CUM", stage: "laid", rate: perMT * 2.35 },
      ];
    });
    expect(content.rates).toEqual(expectedRates);
  });

  it("shows only area rates when prime/tack is included and formats coat tables", () => {
    const content = buildContent({ includePrime: true, includeTack: true, showPrime: true, showTack: true });
    const mixSections = content.print.items[0].sections;
    expect(mixSections).toHaveLength(1);
    expect(mixSections[0].caption).toBe("Rate per sqm and per sft, by compacted thickness");
    expect(mixSections[0].note).toBe("Rates are given per area only, as they include prime / tack coat.");
    for (const coatItem of content.print.items.slice(1)) {
      expect(coatItem.sections[0].headers).toEqual(["Spray rate", "₹ / sqm", "₹ / sft"]);
      expect(coatItem.sections[0].rows[0][0]).toMatch(/^\d+\.\d{2} kg\/sqm$/);
      expect(coatItem.sections[0].rows[0]).toHaveLength(3);
    }
  });

  it("keeps breakup MT rates with coats and adds coats only to all-in area rates", () => {
    const content = buildContent({
      layout: "breakup",
      units: ["MT", "CUM", "SQM"],
      stages: ["plant", "laid", "allIn"],
      binders: [4.5],
      thicknesses: [30],
      includeTack: true,
    });
    const sections = content.print.items[0].sections;
    expect(sections.map((section: any) => section.caption)).toEqual([
      "A. Rate per MT and per cum (lead to site taken as 18 km)",
      "B. Rate per sqm and per sft, by compacted thickness",
    ]);
    expect(sections[0].headers).toEqual([
      "Bitumen % by weight of mix",
      "At plant ₹ / MT",
      "Laid at site ₹ / MT",
      "Laid at site ₹ / cum",
    ]);
    expect(sections[0].rows[0]).toEqual([4.5, 145, 195, 458]);

    const laidArea = content.rates.find((rate: any) =>
      rate.unit === "SQM" && rate.stage === "laid");
    const allInArea = content.rates.find((rate: any) =>
      rate.unit === "SQM" && rate.stage === "allIn");
    expect(laidArea.rate).toBeCloseTo(195 * 0.03 * 2.35, 8);
    expect(allInArea.rate).toBeCloseTo(225 * 0.03 * 2.35 + 6, 8);

    const expectedNumbers = buildContent({
      layout: "breakup",
      units: ["SQM"],
      stages: ["laid", "allIn"],
      binders: [4.5],
      thicknesses: [30],
      includeTack: true,
      tackSpray: "0.5205",
      laidBase: 6495.851063829787,
      allInBase: 6495.851063829787,
    });
    expect(expectedNumbers.rates.find((rate: any) => rate.unit === "SQM" && rate.stage === "laid").rate)
      .toBeCloseTo(461.13, 2);
    expect(expectedNumbers.rates.find((rate: any) => rate.unit === "SQM" && rate.stage === "allIn").rate)
      .toBeCloseTo(471.54, 2);
  });

  it("makes breakup columns follow selected stages and unit ticks", () => {
    const content = buildContent({
      layout: "breakup",
      units: ["MT", "CUM", "SQM", "SFT"],
      stages: ["plant", "laid", "allIn"],
    });
    const sections = content.print.items[0].sections;
    expect(sections[0].headers).toEqual([
      "Bitumen % by weight of mix",
      "At plant ₹ / MT",
      "Laid at site ₹ / MT",
      "Laid at site ₹ / cum",
    ]);
    expect(sections[0].caption).toBe("A. Rate per MT and per cum (lead to site taken as 18 km)");
    expect(sections[1].headers).toEqual([
      "Bitumen %",
      "Thickness",
      "Laid at site ₹ / sqm",
      "Laid at site ₹ / sft",
      "All-in ₹ / sqm",
      "All-in ₹ / sft",
    ]);
    expect(sections[1].caption).toBe("B. Rate per sqm and per sft, by compacted thickness");

    const areaOnly = buildContent({ layout: "breakup", units: ["SQM"], stages: ["laid"] }).print.items[0].sections;
    expect(areaOnly).toHaveLength(1);
    expect(areaOnly[0].caption).toBe("Rate per sqm and per sft, by compacted thickness");
    expect(areaOnly[0].headers).toEqual(["Bitumen %", "Thickness", "Laid at site ₹ / sqm"]);
  });

  it("uses saved quote mode defaults, letterhead preview details, and omits unknown saver names", () => {
    expect(scopeDefaults("supply_only")).toEqual({ coverage: "plant", stages: ["plant"] });
    expect(scopeDefaults("supply_transport")).toEqual({ coverage: "delivered", stages: ["plant", "delivered"] });
    expect(scopeDefaults("supply_laying")).toEqual({ coverage: "laid", stages: ["plant", "delivered", "laid"] });
    expect(scopeDefaults("full_road")).toEqual({ coverage: "laid", stages: ["plant", "delivered", "laid"] });
    expect(html).toContain("var scopeDefaults=qgScopeDefaults(state.quoteMode||quoteMode||'full_road')");

    const previewScope = {
      quotationPreviewLetterhead: {
        companyName: "Highlane Constructions Pvt Ltd",
        address1: "Road 1",
        address2: "Hyderabad",
        emailLine: "office@example.test",
        logoDataUrl: "data:image/png;base64,bG9nbw==",
        signatoryName: "Site Owner",
        designation: "Director",
        phone: "040-12345678",
        signatureDataUrl: "must-not-be-shown",
      },
      qgEscape: (value: unknown) => String(value ?? "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"),
    };
    const preview = loadInlineFunction("qgPreviewHtml", "function qgRenderPreview(", previewScope)({
      print: {
        party: { name: "Roads Client", address: "" },
        subject: "Rates",
        intro: "",
        items: [],
        terms: [],
      },
    });
    expect(preview).toContain("For Highlane Constructions Pvt Ltd");
    expect(preview).toContain("data:image/png;base64,bG9nbw==");
    expect(preview).toContain("Road 1");
    expect(preview).toContain("Site Owner");
    expect(preview).not.toContain("must-not-be-shown");
    expect(lastSavedLabel("", "03-Dec-2026 11:20 am")).toBe("Last saved 03-Dec-2026 11:20 am");
    expect(lastSavedLabel("Sunil Kumar", "03-Dec-2026 11:20 am")).toBe("Last saved by Sunil Kumar, 03-Dec-2026 11:20 am");
  });
});
