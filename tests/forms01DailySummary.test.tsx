// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import PlantDailyReport from "../client/src/pages/PlantDailyReport";

const fixture = vi.hoisted(() => ({ data: {} as any, normAllowed: true }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: any) => ({ data: queryKey[0] === "/api/plant-module/daily-reports" ? fixture.data : [], isLoading: false }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("wouter", () => ({ Link: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>, useRoute: () => [true, { date: "2026-12-03" }] }));
vi.mock("@/hooks/use-origin", () => ({ useOrigin: () => ({ appendOrigin: (s: string) => s, appendPlantContext: (s: string) => s, getPlantBackLink: () => "/plant" }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/featureFlags", () => ({ useFeatureFlags: () => ({ defaultPlantName: "Main Plant" }) }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ sectionCan: () => fixture.normAllowed }) }));
vi.mock("@/lib/queryClient", () => ({ apiRequest: vi.fn(), queryClient: { invalidateQueries: vi.fn() } }));
vi.mock("@/components/DryerSourceFixDialog", () => ({ default: () => null }));
vi.mock("@/components/ReportExportGate", () => ({ ReportExportGate: ({ children }: any) => children }));
vi.mock("@/components/InstalledDocumentLink", () => ({ InstalledDocumentLink: ({ children }: any) => children }));

beforeEach(() => {
  fixture.normAllowed = true;
  fixture.data = {
    shift: { plantName: "Main Plant", bitumenTank1OpeningDip: 100, bitumenTank1ClosingDip: null },
    runReport: { runType: "production", sections: [] },
    production: { totalLoads: 1, totalProductionMT: 10, theoreticalBitumenMT: 0.46, theoreticalLdoL: 60, byMix: [] },
    dispatches: [{ id: 1, truckNumber: "SAMPLE", loadWeight: 10, localSaleNo: "LS-1" }],
    receipts: { byMaterial: [], totalLines: 0 }, runningHours: 8, productiveHours: 7,
    ldo: { consumedT1L: 300, consumedT2L: null, consumedTotalL: 300, dipDeltaT1L: 900, dipDeltaT2L: null, source: "dips" },
    bitumenDips: [], ldoFlows: [], ldoDips: [], equipment: [], generators: [],
    totalDieselIssued: 0, manpower: [{ name: "One" }, { name: "Two" }],
    manpowerByContractor: [{ contractor: "Gang", category: "Loading", gender: "M", count: 2, manDays: 1.5 }],
    idle: { totalMinutes: 60, events: [], byReason: {} },
  };
});
afterEach(cleanup);

it("renders local-sale production, total labour and one actionable copy of each warning", () => {
  render(<PlantDailyReport />);
  const summary = within(screen.getByTestId("plant-day-summary"));
  expect(summary.getByTestId("summary-trucks").textContent).toContain("incl. 1 local sale");
  expect(summary.getByText("Labour: 2 · 1.50 man-days")).toBeTruthy();
  expect(screen.getAllByText("Dryer routing not set.")).toHaveLength(1);
  expect(screen.getAllByText(/Meter vs dip gap/)).toHaveLength(1);
  expect(within(screen.getByTestId("daily-summary-warnings")).getByText("Enter closing dips")).toBeTruthy();
});

it("keeps restricted norm values hidden and does not double-count legacy plus block labour", () => {
  fixture.normAllowed = false;
  render(<PlantDailyReport />);
  expect(screen.getByTestId("summary-bitumen").textContent).toBe("Bitumen: norm — MT · dips — MT");
  expect(screen.getByTestId("summary-ldo").textContent).toContain("norm — L");
  expect(screen.getByText("Labour: 2 · 1.50 man-days")).toBeTruthy();
});
