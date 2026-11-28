// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import * as XLSX from "xlsx";
import PlantBitumenStock from "../client/src/pages/PlantBitumenStock";
import PlantLdoFlowMeter from "../client/src/pages/PlantLdoFlowMeter";
import { tankDipAlertHref, tankDipAlertType } from "../shared/tankBookStock";

const fx = vi.hoisted(() => ({
  positions: {} as any,
  empty: [],
  materials: [{ id: 1, name: "BITUMEN VG-30", defaultUom: "MT" }],
  writeFile: vi.fn(),
  owner: false,
  verify: false,
  mutate: vi.fn(), toast: vi.fn(),
}));
vi.mock("xlsx", async original => ({ ...await original<typeof import("xlsx")>(), writeFile: fx.writeFile }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({
  featureCan: (_feature: string, action: string) => action === "verify" ? fx.verify : true, sectionCan: () => false, user: { id: 1, fullName: "Fixture", isOwner: fx.owner },
}) }));
vi.mock("@/lib/featureFlags", () => ({ useFeatureFlags: () => ({ companyName: "Fixture", companyShortName: "FIX", defaultPlantName: "Main Plant", ownCompanyPartyId: 7 }) }));
vi.mock("@/hooks/use-origin", () => ({ useOrigin: () => ({
  getPlantBackLink: () => "/plant", appendOrigin: (url: string) => url, appendPlantContext: (url: string) => url,
}) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fx.toast }) }));
vi.mock("@/hooks/use-upload", () => ({ useUpload: () => ({ uploadFile: vi.fn() }) }));
vi.mock("@/lib/queryClient", () => ({ apiRequest: vi.fn(), queryClient: { invalidateQueries: vi.fn() } }));
vi.mock("@/components/NegativeBalanceBanner", () => ({ NegativeBalanceBanner: () => null }));
vi.mock("@/components/LdoUsableStockStrip", () => ({ LdoUsableStockStrip: () => null }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey: [key] }: any) => ({
    isLoading: false,
    data: key === "/api/plant-module/packed-stock-positions" ? fx.positions
      : key === "/api/plant-module/materials" ? fx.materials : fx.empty,
  }),
  useMutation: () => ({ mutate: fx.mutate, isPending: false }),
}));
afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); fx.owner = false; fx.verify = false; vi.clearAllMocks(); });

it.each([["bitumen", PlantBitumenStock], ["LDO", PlantLdoFlowMeter]] as const)("TANK-02 opens the %s dip entry when an alert arrives on the already mounted tracker", (name, Page) => {
  fx.positions = { rows: [] }; render(<Page />);
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => { window.history.pushState(null, "", "/?plant=Main%20Plant&dipEntry=1&tank=2&readingType=opening&dipDate=2026-11-28"); });
  const dialog = screen.getByRole("dialog");
  expect(dialog.textContent).toContain(name === "LDO" ? "Dryer Meter" : "Tank 2");
  expect((dialog.querySelector('input[type="date"]') as HTMLInputElement).value).toBe("2026-11-28");
  expect(window.location.search).not.toContain("dipEntry");
});

const trackerForms = [
  { kind: "bitumen" as const, Page: PlantBitumenStock, depthId: "input-depth", buttonId: "button-submit-reading" },
  { kind: "ldo" as const, Page: PlantLdoFlowMeter, depthId: "input-dip-depth", buttonId: "button-dip-submit" },
];
it.each(trackerForms.flatMap(form => ["Owner", "Verify", "Operator"].map(role => ({ ...form, role }))))
  ("$kind receipt reminder opens a blind form and requires camera evidence for $role", ({ kind, Page, depthId, buttonId, role }) => {
    fx.owner = role === "Owner"; fx.verify = role === "Verify"; fx.positions = { rows: [] };
    render(<Page />);
    const href = tankDipAlertHref(tankDipAlertType(kind, 2, "adhoc", "Main Plant", "2026-11-28"))!;
    expect(href).toContain("readingType=receipt");
    act(() => window.history.pushState(null, "", href));
    const dialog = screen.getByRole("dialog"), input = screen.getByTestId(depthId) as HTMLInputElement;
    expect(input.value).toBe("");
    expect(dialog.textContent).not.toMatch(/Expected now|Expected dip|than book/);
    expect(within(dialog).getByText("Dip-stick photo (required for Receipt)")).toBeTruthy();
    expect(dialog.querySelector('input[type="file"]')).toBeNull();
    fireEvent.change(input, { target: { value: "70" } });
    fireEvent.click(screen.getByTestId(buttonId));
    expect(fx.mutate).not.toHaveBeenCalled();
    expect(fx.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Photo required" }));
  });
it.each(trackerForms)("$kind other dips keep photos optional and physical quantity payloads unchanged", ({ Page, depthId, buttonId }) => {
  fx.positions = { rows: [] }; render(<Page />);
  act(() => window.history.pushState(null, "", "/?plant=Main%20Plant&dipEntry=1&tank=2&readingType=adhoc"));
  fireEvent.change(screen.getByTestId(depthId), { target: { value: "70" } });
  fireEvent.click(screen.getByTestId(buttonId));
  expect(fx.mutate).toHaveBeenCalledWith(expect.objectContaining({ depthCm: 70, readingType: "adhoc", cameraPhoto: undefined }));
});

describe("FIX-BIT-01 packed stock response", () => {
  it("renders the real rows envelope and MT positions, not raw stock-unit quantities", () => {
    fx.positions = { rows: [{
      materialId: 1, materialName: "BITUMEN VG-30", partyId: 7, partyName: "Fixture party",
      tank1: 1000, tank1Mt: 1, tank2Mt: 2, packedMt: 3, packedCount: 20, totalMt: 6,
    }], canDecant: false };
    render(<PlantBitumenStock />);
    expect(screen.getByText("Whose bitumen")).toBeTruthy();
    expect(screen.getByText("1.000 MT")).toBeTruthy();
    expect(screen.getByText("6.000 MT")).toBeTruthy();
    fireEvent.click(screen.getByTestId("button-export-excel"));
    const book = fx.writeFile.mock.calls[0][0];
    expect(XLSX.utils.sheet_to_json(book.Sheets["Stock Positions"])).toEqual([{
      Material: "BITUMEN VG-30", Party: "Fixture party", "Tank 1": "1.000 MT", "Tank 2": "2.000 MT",
      Barrels: "20 (3.000 MT)", "Not in a tank": "—", Total: "6.000 MT",
    }]);
  });
  it.each([{ rows: [], canDecant: true }, {}, undefined])("renders safely when rows are empty or missing (%s)", positions => {
    fx.positions = positions;
    render(<PlantBitumenStock />);
    expect(screen.getByText("Whose bitumen")).toBeTruthy();
    expect(screen.getByText("No non-zero stock positions.")).toBeTruthy();
  });
  it("shows dashes for non-numbers, including numeric strings, NaN and infinity", () => {
    fx.positions = { rows: [{
      materialId: 1, materialName: "BITUMEN", partyId: null, partyName: "Plant common",
      tank1Mt: "1.2", tank2Mt: NaN, packedCount: undefined, packedMt: Infinity, totalMt: null,
    }], canDecant: false };
    render(<PlantBitumenStock />);
    const row = screen.getByText("Plant common").closest("tr")!;
    expect(within(row).getAllByText("—").length).toBeGreaterThanOrEqual(3);
    fireEvent.click(screen.getByTestId("button-export-excel"));
    const book = fx.writeFile.mock.calls[0][0];
    expect(XLSX.utils.sheet_to_json(book.Sheets["Stock Positions"])[0]).toMatchObject({
      "Tank 1": "—", "Tank 2": "—", Barrels: "—", "Not in a tank": "—", Total: "—",
    });
  });
  it("exports LDO positions with the same quantity-only layout", () => {
    fx.positions = { rows: [{ materialId:1,materialName:"LDO",partyId:7,partyName:"Fixture party",stockUom:"Liters",
      tank1:4500,tank2:0,packed:2000,packedCount:10,unassigned:0,total:6500 }], canDecant:false };
    render(<PlantLdoFlowMeter />);
    fireEvent.click(screen.getByTestId("button-export-excel"));
    const book = fx.writeFile.mock.calls[0][0];
    expect(XLSX.utils.sheet_to_json(book.Sheets["Stock Positions"])).toEqual([{
      Material:"LDO",Party:"Fixture party","Tank 1":"4,500 L","Tank 2":"0 L",Barrels:"10 (2,000 L)","Not in a tank":"0 L",Total:"6,500 L",
    }]);
  });
  it.each(["BITUMEN", "LDO"])("keeps the expected stock actions on a non-zero %s tracker row", materialName => {
    fx.owner = true;
    fx.positions = { rows: [{
      materialId: 1, materialName, partyId: 7, partyName: "Fixture party", stockUom: "Liters",
      tank1: -1000, tank2: 0, unassigned: 1000, total: 0,
      tank1Mt: -1, tank2Mt: 0, packedMt: 0, packedCount: 0, packed: 0, totalMt: 0,
    }], canDecant: true };
    render(materialName === "LDO" ? <PlantLdoFlowMeter /> : <PlantBitumenStock />);
    expect(screen.queryByRole("button", { name: "Correct tank stock" })).toBeNull();
  });
});
