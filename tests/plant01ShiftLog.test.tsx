// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { writeFileSync } from "node:fs";

const mocks = vi.hoisted(() => ({
  personnel: [
    { id: 42, name: "Linked Staff Name", isActive: 1 },
    { id: 43, name: "Inactive Staff Name", isActive: 0 },
  ],
  dgs: [{
    equipmentId: 5,
    equipmentName: "DG-5",
    usage: null,
    openingMeterPrefill: 123.4,
    openingDieselPrefill: 78,
    prefillFrom: "previous closing",
  }],
  noDgs: [] as any[],
  settings: { dgProductionEquipmentIds: "[5]", boilerFuelMeterMode: "working" as "working" | "dips_only", bitumenDensityKgPerL: 1.03 },
  dispatches: [{ loadWeight: 10, plantName: "HMP Plant" }] as any[],
  isList: false,
  previous: null as any,
  featureCan: vi.fn(() => true),
  requiredDipTanks: vi.fn(() => [] as any[]),
  tankStockAtDip: vi.fn(() => null as number | null),
  apiRequest: vi.fn(async (..._args: any[]) => ({})),
  toast: vi.fn(),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey?: unknown[] }) => {
    const key = options.queryKey?.[0];
    if (key === "/api/personnel") return { data: mocks.personnel, isLoading: false };
    if (key === "/api/plant-module/plant-settings") return { data: mocks.settings, isLoading: false };
    if (key === "/api/plant-module/shift-logs/previous-before") return { data: mocks.previous, isLoading: false };
    if (key === "/api/plant-module/shift-logs/by-date") return { data: undefined, isLoading: false };
    if (key === "/api/plant-module/shift-logs/dg-readings") {
      let selected: number[] = [];
      try {
        selected = JSON.parse(mocks.settings.dgProductionEquipmentIds || "[]");
      } catch {}
      const readings = mocks.dgs.every((row: any) => selected.includes(row.equipmentId))
        ? mocks.dgs
        : mocks.noDgs;
      return { data: readings, isLoading: false };
    }
    if (key === "/api/plant-module/dispatches") return {
      data: mocks.dispatches,
      isLoading: false,
    };
    if (key === "/api/plant-module/norm-vs-actual/day") return {
      data: { daily: { bitumenNormMt: 17.1, bitumenActualMt: 16.5, ldoNormL: 2052, ldoActualL: 2100 } },
      isLoading: false,
    };
    if (key === "/api/plant-module/heating-sessions/dryer-source-mismatches") return { data: [], isLoading: false };
    if (key === "/api/plant-module/heating-sessions") return { data: [], isLoading: false };
    if (key === "/api/plant-module/shift-logs/reconciliation") return { data: {}, isLoading: false };
    return { data: [], isLoading: false };
  },
  useMutation: (options: any) => ({
    isPending: false,
    mutate: (variables?: any) => {
      Promise.resolve(options.mutationFn(variables))
        .then((result) => options.onSuccess?.(result, variables))
        .catch((error) => options.onError?.(error, variables));
    },
    mutateAsync: (variables?: any) => options.mutationFn(variables),
  }),
}));

vi.mock("wouter", () => ({
  Link: ({ href, children }: any) => <a href={href}>{children}</a>,
  useRoute: () => [true, mocks.isList ? {} : { date: "2026-11-22" }],
  useLocation: () => ["/plant/shift-log/2026-11-22", vi.fn()],
}));
vi.mock("@/lib/queryClient", () => ({
  apiRequest: mocks.apiRequest,
  queryClient: { invalidateQueries: vi.fn(), getQueryData: vi.fn() },
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: 901, fullName: "Operator User", personnelId: 42, isOwner: false, isAdmin: false },
    featureCan: mocks.featureCan,
    sectionCan: () => false,
  }),
}));
vi.mock("@/lib/featureFlags", () => ({ useFeatureFlags: () => ({ defaultPlantName: "HMP Plant" }) }));
vi.mock("@/hooks/use-origin", () => ({
  useOrigin: () => ({
    isFromPortal: false,
    appendPlantContext: (path: string) => path,
    getPlantBackLink: () => "/plant",
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("@/hooks/use-form-draft", () => ({
  useFormDraft: () => ({
    clearDraft: vi.fn(),
    wasRestoredRef: { current: false },
    lastSavedAt: null,
    draftSavedAt: null,
  }),
}));
vi.mock("@/components/EditPermissionButton", () => ({ EditPermissionButton: () => null }));
vi.mock("@/components/AutoSaveIndicator", () => ({ AutoSaveIndicator: () => null }));
vi.mock("@/components/DraftRestoredBanner", () => ({ DraftRestoredBanner: () => null }));
vi.mock("@/components/ReportExportGate", () => ({ ReportExportGate: ({ children }: any) => <>{children}</> }));
vi.mock("@/components/DryerSourceFixDialog", () => ({ default: () => null }));
vi.mock("@/components/TankDipCamera", () => ({
  TankDipCamera: ({ value, onChange, onBusyChange }: any) => (
    <div>
    {value?.objectPath && <img src={value.objectPath} alt="Dip-stick photo" />}
    <button type="button" data-testid="tank-dip-camera"
      onClick={() => { onBusyChange?.(false); onChange?.({ testPhoto: true }); }}>Photo</button>
    </div>
  ),
}));
vi.mock("@shared/tankBookStock", () => ({
  requiredDipTanks: mocks.requiredDipTanks,
  tankStockAtDip: mocks.tankStockAtDip,
}));

import PlantShiftLog, { ShiftDipPhoto } from "../client/src/pages/PlantShiftLog";

describe("PLANT-01 shift readings entry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.apiRequest.mockReset();
    mocks.apiRequest.mockImplementation(async () => ({}));
    mocks.toast.mockClear();
    mocks.settings = { dgProductionEquipmentIds: "[5]", boilerFuelMeterMode: "working", bitumenDensityKgPerL: 1.03 };
    mocks.dispatches = [{ loadWeight: 10, plantName: "HMP Plant" }];
    mocks.isList = false;
    mocks.requiredDipTanks.mockReset();
    mocks.requiredDipTanks.mockReturnValue([]);
    mocks.tankStockAtDip.mockReset();
    mocks.tankStockAtDip.mockReturnValue(null);
    mocks.previous = null;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/plant-module/shift-logs" && init?.method === "POST") {
        return {
          ok: true,
          json: async () => ({ id: 501, isFinalized: 0, divergenceWarnings: [] }),
        } as Response;
      }
      if (String(input).includes("ldo-meter/last?tank=2")) {
        return {
          ok: true,
          json: async () => ({ value: 246.7, source: "previous closing meter" }),
        } as Response;
      }
      if (String(input).includes("ldo-meter/last?tank=1")) {
        return {
          ok: true,
          json: async () => ({ value: 135.8, source: "previous closing meter" }),
        } as Response;
      }
      if (String(input).includes("/by-date/2026-11-21")) {
        return {
          ok: true,
          json: async () => ({ bitumenTank1ClosingDip: 41.5, bitumenTank2ClosingDip: 37.2 }),
        } as Response;
      }
      if (String(input).includes("previous-before/")) {
        return { ok: true, json: async () => mocks.previous } as Response;
      }
      if (String(input).includes("dips-only-inputs")) {
        return { ok: true, json: async () => ({ receiptLitres: 4000, transferLitres: 200 }) } as Response;
      }
      return { ok: false, status: 404, json: async () => null, text: async () => "" } as Response;
    }));
    Object.defineProperties(HTMLElement.prototype, {
      hasPointerCapture: { configurable: true, value: vi.fn(() => false) },
      setPointerCapture: { configurable: true, value: vi.fn() },
      releasePointerCapture: { configurable: true, value: vi.fn() },
      scrollIntoView: { configurable: true, value: vi.fn() },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("keeps dip rows compact, opening meters folded, and boiler controls under one details row", async () => {
    render(<PlantShiftLog />);
    const card = screen.getByTestId("card-shift-start-end");
    const opening = within(screen.getByTestId("section-opening-readings"));
    const closing = within(screen.getByTestId("section-closing-readings"));

    await waitFor(() => expect(within(card).getByTestId("input-operator")).toHaveTextContent("Linked Staff Name"));
    expect(opening.getByText("LDO tank 1")).toBeInTheDocument();
    expect(opening.queryByTestId("bitumen-book-stock-1")).toBeNull();
    expect(opening.getByTestId("input-bitumen-t1-open").isConnected).toBe(true);
    expect(closing.getByTestId("input-bitumen-t1-close").isConnected).toBe(true);
    expect(opening.getByTestId("input-ldo-dip-t1-open-main").isConnected).toBe(true);
    expect(opening.getByTestId("input-ldo-dip-t2-open-main").isConnected).toBe(true);
    expect(closing.getByTestId("input-ldo-dip-t1-close-main").isConnected).toBe(true);
    expect(closing.getByTestId("input-ldo-dip-t2-close-main").isConnected).toBe(true);
    const boilerOpening = opening.getByTestId("details-boiler-opening-meter") as HTMLDetailsElement;
    expect(boilerOpening.open).toBe(false);
    fireEvent.click(within(boilerOpening).getByText("Boiler meter (if working)"));
    expect(within(boilerOpening).getByTestId("input-ldo-t1-open").isConnected).toBe(true);
    expect(opening.getByTestId("input-ldo-t2-open").isConnected).toBe(true);
    const boilerClosing = closing.getByTestId("details-boiler-closing-meter") as HTMLDetailsElement;
    expect(boilerClosing.open).toBe(false);
    fireEvent.click(within(boilerClosing).getByText("Boiler meter (if working)"));
    expect(within(boilerClosing).getByTestId("input-ldo-t1-close").isConnected).toBe(true);
    expect(closing.getByTestId("input-ldo-t2-close").isConnected).toBe(true);
    expect((opening.getByTestId("input-dg-5-openingReading") as HTMLInputElement).value).toBe("123.4");
    expect((opening.getByTestId("input-dg-5-openingDiesel") as HTMLInputElement).value).toBe("78");
    expect((opening.getByTestId("input-dg-5-dieselFilled") as HTMLInputElement).value).toBe("");
    expect(closing.getByTestId("input-dg-5-closingReading").isConnected).toBe(true);
    expect(closing.getByTestId("input-dg-5-closingDiesel").isConnected).toBe(true);
    expect(closing.getByTestId("text-dg-5-diesel-summary")).toHaveTextContent("DG-5:");
    expect((screen.getByTestId("details-stops") as HTMLDetailsElement).open).toBe(false);
    expect((screen.getByTestId("details-manpower") as HTMLDetailsElement).open).toBe(false);
    expect((screen.getByTestId("details-bitumen-temperatures") as HTMLDetailsElement).open).toBe(false);
    expect((screen.getByTestId("details-weather") as HTMLDetailsElement).open).toBe(false);
    expect(screen.queryByText(/book stock|dead stock|party/i)).toBeNull();
    expect(screen.queryByTestId("shift-log-open-orders")).toBeNull();
    expect(screen.queryByTestId("card-end-of-day-reconciliation")).toBeNull();
    expect(screen.getByTestId("summary-trucks")).toHaveTextContent("Production: 1 loads · 10.00 MT");
    expect(screen.getByTestId("summary-ldo")).toHaveTextContent("LDO: norm 60.0 L · actual — L");
  });

  it("opens New Log straight to the form without tank-stock confirmation", () => {
    mocks.isList = true;
    render(<PlantShiftLog />);
    fireEvent.click(screen.getByTestId("button-new-shift-log"));
    expect(screen.getByTestId("card-shift-start-end")).toBeInTheDocument();
    expect(screen.getByTestId("section-opening-readings")).toBeInTheDocument();
    expect(screen.queryByText("Confirm tank stock")).toBeNull();
  });

  it("aligns one set of headings and four labelled tank rows in each readings card", async () => {
    mocks.previous = { dryerFedFrom: "TANK_1" };
    mocks.requiredDipTanks.mockReturnValue([
      { kind: "bitumen", tank: 1 }, { kind: "bitumen", tank: 2 },
      { kind: "ldo", tank: 1 }, { kind: "ldo", tank: 2 },
    ]);
    const { container } = render(<PlantShiftLog />);
    const opening = within(screen.getByTestId("section-opening-readings"));
    const closing = within(screen.getByTestId("section-closing-readings"));
    for (const [scope, phase] of [[opening, "Opening"], [closing, "Closing"]] as const) {
      const table = within(scope.getByRole("table", { name: `${phase} tank readings` }));
      expect(table.getAllByRole("columnheader").map(header => header.textContent)).toEqual(["Tank", "Dip (cm)", "Stock", "Photo"]);
      expect(table.getAllByRole("row")).toHaveLength(5);
      for (const label of ["Bitumen tank 1", "Bitumen tank 2", "LDO tank 1", "LDO tank 2"]) {
        const input = table.getByLabelText(label);
        const row = input.closest('[role="row"]')!;
        expect(within(row).getAllByRole("cell")).toHaveLength(4);
        expect(input).toHaveClass("text-right");
        if (phase === "Opening") {
          expect(within(row).getByRole("button", { name: `${label} photo` })).toBeInTheDocument();
          expect(within(row).queryByText("*")).toBeNull();
        } else {
          expect(within(row).getByLabelText("Photo not applicable")).toBeInTheDocument();
          expect(within(row).queryByRole("button")).toBeNull();
        }
      }
      expect(scope.queryByText(/\[dip cm\]|\(optional\)/i)).toBeNull();
    }
    const samples: Record<string, string> = {
      "input-bitumen-t1-open": "160", "input-bitumen-t2-open": "120",
      "input-ldo-dip-t1-open-main": "85", "input-ldo-dip-t2-open-main": "75",
      "input-bitumen-t1-close": "155", "input-bitumen-t2-close": "119",
      "input-ldo-dip-t1-close-main": "80", "input-ldo-dip-t2-close-main": "70",
      "input-ldo-t2-close": "450.5",
    };
    for (const [testId, value] of Object.entries(samples)) {
      fireEvent.change(screen.getByTestId(testId), { target: { value } });
    }
    expect(opening.getByTestId("text-bitumen-t1-open-mt")).toHaveTextContent(/MT$/);
    expect(closing.getByTestId("text-ldo-dip-t1-close-litres")).toHaveTextContent(/L$/);
    await waitFor(() => expect(screen.getByTestId("select-dryer-fed-from")).toHaveTextContent("Tank 1"));
    expect((opening.getByTestId("details-boiler-opening-meter") as HTMLDetailsElement).open).toBe(false);
    expect((closing.getByTestId("details-boiler-closing-meter") as HTMLDetailsElement).open).toBe(false);
    for (const id of ["card-shift-start-end", "section-opening-readings", "section-closing-readings"]) {
      expect(screen.getByTestId(id).className).toBe(screen.getByTestId("card-shift-start-end").className);
    }
    expect(mocks.apiRequest).not.toHaveBeenCalled();
    if (process.env.SHIFT_LAYOUT_CAPTURE === "1") {
      const clone = container.cloneNode(true) as HTMLElement;
      container.querySelectorAll("input").forEach((input, index) => {
        clone.querySelectorAll("input")[index].setAttribute("value", input.value);
      });
      const root = clone.firstElementChild!;
      const cards = ["card-shift-start-end", "section-opening-readings", "section-closing-readings"]
        .map(id => clone.querySelector(`[data-testid="${id}"]`)!.outerHTML).join("");
      writeFileSync("client/public/__fix-log-layout.html", `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsaved shift-log layout fixture</title><link rel="stylesheet" href="/src/index.css?direct"></head><body><main class="mx-auto w-full max-w-6xl p-4 md:p-6"><p class="mb-4 text-sm text-muted-foreground">Unsaved new-log test fixture — sample readings only</p><div class="${root.className}">${cards}</div></main></body></html>`);
    }
  });

  it("marks only explicitly required photos and previews a saved photo on tap", () => {
    const photo = { objectPath: "/fixture-photo.jpg", capturedAt: "2026-11-22T08:00:00Z" } as any;
    render(<>
      <ShiftDipPhoto label="Required tank" value={null} required disabled={false} onChange={vi.fn()} onBusyChange={vi.fn()} />
      <ShiftDipPhoto label="Other tank" value={photo} disabled={false} onChange={vi.fn()} onBusyChange={vi.fn()} />
    </>);
    expect(within(screen.getByRole("button", { name: "Required tank photo required" })).getByText("*")).toBeInTheDocument();
    const saved = screen.getByRole("button", { name: "Other tank photo saved" });
    expect(within(saved).queryByText("*")).toBeNull();
    expect(saved.querySelector(".lucide-check")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
    fireEvent.click(saved);
    expect(screen.getByRole("img", { name: "Dip-stick photo" })).toHaveAttribute("src", "/fixture-photo.jpg");
    fireEvent.click(screen.getAllByRole("button", { name: "Close", exact: true })[0]);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("saves the opening dip photo and only shows the verifier comparison after save", async () => {
    mocks.requiredDipTanks.mockReturnValue([{ kind: "bitumen", tank: 1 }]);
    mocks.tankStockAtDip.mockReturnValue(35.87);
    mocks.apiRequest.mockImplementation(async (_method: string, url: string) => ({
      json: async () => url === "/api/plant-module/bitumen-dip-readings"
        ? { expectedComparison: { difference: -0.6 } }
        : {},
    }) as any);
    render(<PlantShiftLog />);

    fireEvent.change(screen.getByTestId("input-bitumen-t1-open"), { target: { value: "42" } });
    fireEvent.click(screen.getByRole("button", { name: "Bitumen tank 1 photo" }));
    fireEvent.click(screen.getByTestId("tank-dip-camera"));
    fireEvent.click(screen.getAllByRole("button", { name: "Close", exact: true })[0]);
    expect(screen.queryByText(/0\.6 MT less than expected/)).toBeNull();
    fireEvent.click(screen.getByTestId("button-save"));
    await waitFor(() => expect(screen.getByTestId("button-dryer-missing-confirm")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("button-dryer-missing-confirm"));

    await waitFor(() => expect(mocks.apiRequest).toHaveBeenCalledWith(
      "POST",
      "/api/plant-module/bitumen-dip-readings",
      expect.objectContaining({
        tankNumber: 1,
        depthCm: 42,
        readingType: "opening",
        cameraPhoto: { testPhoto: true },
      }),
    ));
    await waitFor(() => expect(screen.queryByTestId("button-save")).toBeNull());
    expect(screen.getByTestId("text-divergence-warning-0")).toHaveTextContent("Tank 1: 0.6 MT less than expected.");
  });

  it("keeps the 342 MT example compact in the Day summary", () => {
    mocks.dispatches = [{ loadWeight: 342, plantName: "HMP Plant" }];
    render(<PlantShiftLog />);
    expect(screen.getByTestId("summary-trucks")).toHaveTextContent("Production: 1 loads · 342.00 MT");
    expect(screen.getByTestId("summary-ldo")).toHaveTextContent("LDO: norm 2052.0 L · actual — L");
  });

  it("saves an incomplete Verify-user shift as a draft and shows Save, not Close day", async () => {
    mocks.settings = null as any;
    render(<PlantShiftLog />);
    expect(screen.getByTestId("button-save")).toHaveTextContent("Save");
    fireEvent.click(screen.getByTestId("button-save"));
    await waitFor(() => expect(screen.getByTestId("button-dryer-missing-confirm")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("button-dryer-missing-confirm"));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Saved. Enter closing readings later.",
    })));
    expect(mocks.apiRequest).not.toHaveBeenCalledWith(
      "POST",
      "/api/plant-module/shift-logs/501/finalize",
      expect.anything(),
    );
  });

  it("shows Close day and finalizes only after stop time and required closing readings are entered", async () => {
    render(<PlantShiftLog />);
    fireEvent.change(screen.getByTestId("input-plant-stop"), { target: { value: "18:00" } });
    fireEvent.change(screen.getByTestId("input-ldo-t1-close"), { target: { value: "140" } });
    fireEvent.change(screen.getByTestId("input-ldo-t2-close"), { target: { value: "250" } });
    fireEvent.change(screen.getByTestId("input-dg-5-closingReading"), { target: { value: "130" } });
    fireEvent.change(screen.getByTestId("input-dg-5-closingDiesel"), { target: { value: "60" } });
    expect(screen.getByTestId("button-save")).toHaveTextContent("Close day");
    fireEvent.click(screen.getByTestId("button-save"));
    await waitFor(() => expect(screen.getByTestId("button-dryer-missing-confirm")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("button-dryer-missing-confirm"));
    await waitFor(() => expect(mocks.apiRequest).toHaveBeenCalledWith(
      "POST",
      "/api/plant-module/shift-logs/501/finalize",
      { finalizedBy: "operator" },
    ));
  });

  it("shows boiler meter fields inside the folded boiler details when selected", async () => {
    render(<PlantShiftLog />);
    const opening = within(screen.getByTestId("section-opening-readings"));
    const boilerDetails = opening.getByTestId("details-boiler-opening-meter");
    fireEvent.click(within(boilerDetails).getByText("Boiler meter (if working)"));
    fireEvent.click(screen.getByTestId("switch-boiler-runs-during-production"));

    expect(within(boilerDetails).getByTestId("input-ldo-t1-open").isConnected).toBe(true);
    await waitFor(() => expect((within(boilerDetails).getByTestId("input-ldo-t1-open") as HTMLInputElement).value).toBe("135.8"));
  });

  it("keeps the linked operator prefilled from the personnel master", async () => {
    render(<PlantShiftLog />);
    await waitFor(() => expect(screen.getByTestId("input-operator")).toHaveTextContent("Linked Staff Name"));
    expect(screen.getByTestId("input-supervisor")).toHaveTextContent("Select supervisor");
  });

  it("calculates DG diesel used, litres per hour, and litres per dispatched MT", async () => {
    render(<PlantShiftLog />);
    const change = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId), { target: { value } });
    change("input-dg-5-openingReading", "100");
    change("input-dg-5-closingReading", "105");
    change("input-dg-5-openingDiesel", "80");
    change("input-dg-5-dieselFilled", "12");
    change("input-dg-5-closingDiesel", "65");
    await waitFor(() => {
      expect(screen.getByTestId("text-dg-5-diesel-summary")).toHaveTextContent(
        "DG-5: 5.00 h · diesel used = 80.0 + 12.0 − 65.0 = 27.0 L · 5.40 L/h · 2.70 L/MT",
      );
    });
  });

  it("leaves opening dips blank for a fresh physical confirmation", async () => {
    mocks.previous = {
      date: "2026-11-21",
      ldoTank1ClosingDip: 87.4,
      ldoTank2ClosingDip: 65.2,
    };
    render(<PlantShiftLog />);
    expect((screen.getByTestId("input-ldo-dip-t1-open-main") as HTMLInputElement).value).toBe("");
    expect((screen.getByTestId("input-ldo-dip-t2-open-main") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText(/expected|book stock|dead stock/i)).toBeNull();
  });

  it("opens Plant stopped directly in the idle-event dialog with the current time", () => {
    render(<PlantShiftLog />);
    fireEvent.click(within(screen.getByTestId("details-stops")).getByText("Stops (0)"));
    fireEvent.click(screen.getByTestId("button-add-idle"));
    const start = screen.getByTestId("input-idle-start") as HTMLInputElement;
    expect(start.value).toMatch(/^\d{2}:\d{2}$/);
  });

  it("carries the previous shift's dryer tank without extra explanatory text", async () => {
    mocks.previous = { dryerFedFrom: "TANK_1" };
    render(<PlantShiftLog />);
    await waitFor(() => expect(screen.getByTestId("select-dryer-fed-from").textContent).toContain("Tank 1"));
    expect(screen.queryByText("Same as previous day")).toBeNull();
  });

  it("keeps LDO dips visible, boiler fields folded, and shows only configured DGs", () => {
    mocks.settings = { dgProductionEquipmentIds: "[]", boilerFuelMeterMode: "dips_only", bitumenDensityKgPerL: 1.03 };
    render(<PlantShiftLog />);
    const opening = within(screen.getByTestId("section-opening-readings"));
    const closing = within(screen.getByTestId("section-closing-readings"));
    expect(opening.getByTestId("input-ldo-dip-t1-open-main").isConnected).toBe(true);
    expect(opening.getByTestId("input-ldo-dip-t2-open-main").isConnected).toBe(true);
    expect(closing.getByTestId("input-ldo-dip-t1-close-main").isConnected).toBe(true);
    expect(closing.getByTestId("input-ldo-dip-t2-close-main").isConnected).toBe(true);
    const boilerOpening = within(opening.getByTestId("details-boiler-opening-meter"));
    const boilerClosing = within(closing.getByTestId("details-boiler-closing-meter"));
    expect((opening.getByTestId("details-boiler-opening-meter") as HTMLDetailsElement).open).toBe(false);
    expect((closing.getByTestId("details-boiler-closing-meter") as HTMLDetailsElement).open).toBe(false);
    fireEvent.click(boilerOpening.getByText("Boiler meter (if working)"));
    fireEvent.click(boilerClosing.getByText("Boiler meter (if working)"));
    expect(boilerOpening.getByTestId("input-ldo-t1-open").isConnected).toBe(true);
    expect(boilerClosing.getByTestId("input-ldo-t1-close").isConnected).toBe(true);
    expect(boilerOpening.getByTestId("switch-boiler-runs-during-production").isConnected).toBe(true);
    expect(screen.queryByTestId("input-dg-5-openingReading")).toBeNull();
  });

  it("shows the trial-run fields without production sections and asks for LDO only when the burner is lit", async () => {
    render(<PlantShiftLog />);
    fireEvent.click(screen.getByTestId("select-plant-run-type"));
    fireEvent.click(await screen.findByRole("option", { name: "Trial run (no mix)" }));

    expect(screen.getByTestId("section-nonproduction-run")).toBeInTheDocument();
    expect(screen.getByTestId("text-run-hours")).toHaveTextContent("Trial run — — h");
    expect(screen.getByTestId("checkbox-run-section-dryer-drum")).toBeInTheDocument();
    expect(screen.getByTestId("textarea-problems-found")).toBeInTheDocument();
    expect(screen.getByTestId("input-dg-5-openingReading")).toBeInTheDocument();
    expect(screen.getByTestId("input-dg-5-closingReading")).toBeInTheDocument();
    expect(screen.queryByTestId("input-bitumen-t1-open")).toBeNull();
    expect(screen.queryByTestId("input-bitumen-t1-temp")).toBeNull();
    expect(screen.queryByTestId("ldo-summary-total")).toBeNull();
    expect(screen.queryByTestId("input-remarks")).toBeNull();
    expect(screen.queryByText("Confirm tank stock")).toBeNull();

    fireEvent.change(screen.getByTestId("textarea-problems-found"), { target: { value: "Burner ignition fault" } });
    const maintenanceLink = screen.getByTestId("link-create-maintenance-entry") as HTMLAnchorElement;
    const maintenanceUrl = new URL(maintenanceLink.href, "https://example.test");
    expect(maintenanceUrl.searchParams.get("date")).toBe("2026-11-22");
    expect(maintenanceUrl.searchParams.get("plant")).toBe("HMP Plant");
    expect(maintenanceUrl.searchParams.get("description")).toBe("Burner ignition fault");

    fireEvent.click(screen.getByTestId("select-burner-lit"));
    fireEvent.click(await screen.findByRole("option", { name: "Yes" }));
    await waitFor(() => expect(screen.getByTestId("input-ldo-dip-t1-open-main")).toBeInTheDocument());
    expect(screen.getByTestId("input-ldo-dip-t1-close-main")).toBeInTheDocument();
    expect(screen.queryByTestId("input-bitumen-t1-open")).toBeNull();
  });

  it("ignores a saved dryer tank for a burner-off trial and requires an explicit tank if lit", async () => {
    mocks.previous = { dryerFedFrom: "TANK_1" };
    render(<PlantShiftLog />);
    fireEvent.click(screen.getByTestId("select-plant-run-type"));
    fireEvent.click(await screen.findByRole("option", { name: "Trial run (no mix)" }));

    expect(screen.queryByTestId("select-nonproduction-dryer-fed-from")).toBeNull();
    expect(screen.queryByTestId("input-ldo-dip-t1-open-main")).toBeNull();
    fireEvent.click(screen.getByTestId("button-save"));
    expect(screen.queryByTestId("button-dryer-missing-confirm")).toBeNull();
    expect(screen.queryByText("Dryer feed tank not selected")).toBeNull();

    await waitFor(() => expect(screen.queryByTestId("button-save")).toBeNull());
    fireEvent.click(screen.getByTestId("button-new-shift-log"));
    fireEvent.click(screen.getByTestId("select-plant-run-type"));
    fireEvent.click(await screen.findByRole("option", { name: "Trial run (no mix)" }));
    fireEvent.click(screen.getByTestId("select-burner-lit"));
    fireEvent.click(await screen.findByRole("option", { name: "Yes" }));
    const tankSelect = screen.getByTestId("select-nonproduction-dryer-fed-from");
    expect(tankSelect).toHaveTextContent("Select LDO tank");
    fireEvent.click(screen.getByTestId("button-save"));
    expect(screen.getByTestId("text-dryer-tank-required")).toHaveTextContent("Select Tank 1 or Tank 2 before saving.");
    expect(screen.queryByTestId("button-dryer-missing-confirm")).toBeNull();

    fireEvent.click(tankSelect);
    fireEvent.click(await screen.findByRole("option", { name: "LDO tank 1" }));
    expect(screen.queryByTestId("text-dryer-tank-required")).toBeNull();
  });
});
