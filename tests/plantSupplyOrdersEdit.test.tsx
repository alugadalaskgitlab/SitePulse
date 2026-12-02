// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";

Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
  configurable: true,
  value: vi.fn(),
});

const mock = vi.hoisted(() => ({
  order: {
    id: 101,
    orderNo: "PO-TEST-101",
    partyId: 3,
    partyName: "Fixture party",
    partyContactPerson: "Fixture contact",
    partyMobile: "9876543210",
    partyGstNo: "GST-TEST",
    partyPanNo: "ABCDE1234F",
    partyAddress: "Fixture address",
    dispatchProSiteId: null,
    siteId: 5,
    siteName: "Fixture site",
    siteWorkDetails: {
      workName: "Current master road",
      clientDepartment: "PWD",
      division: "North",
      mandal: "Test mandal",
      district: "Test district",
      agreementEstimateRef: "AG-1",
      estimateSorYear: "2026",
      mtPerCumFactor: "2.400",
    },
    periodFrom: "2026-11-01",
    periodTo: "2026-11-30",
    workName: "Old order snapshot",
    status: "open",
    createdAt: "2026-11-01T04:00:00.000Z",
    mtPerCumFactor: "2.356",
    lines: [{
      id: 12,
      mixTemplateId: 4,
      mixName: "BC fixture",
      enteredQuantity: 100,
      enteredUnit: "MT",
      orderedMt: 100,
      equivalentCum: 42.445,
      plannedMtPerDay: 10,
      dispatchedMt: 0,
      balanceMt: 100,
      orderMix: { bitumenPercent: 5.2, sourceBitumenPercent: 5.2, components: [] },
      mixVersions: [
        {
          versionId: null,
          mixName: "BC fixture",
          bitumenPercent: 5.2,
          effectiveAt: "2026-11-01T04:00:00.000Z",
          dispatchedMt: 0,
          instructionAttached: false,
          createdByName: "Owner",
          components: [],
          materialUsage: [],
        },
        {
          versionId: 77,
          mixName: "BC fixture",
          bitumenPercent: 5.0,
          effectiveAt: "2026-11-10T04:30:00.000Z",
          reason: "Fixture version change",
          dispatchedMt: 0,
          instructionAttached: true,
          createdByName: "Owner",
          components: [{ materialId: 9, materialName: "20MM", aggregateSharePercent: 94 }],
          materialUsage: [{ materialId: 9, materialName: "20MM", allowance: 777, actual: 888, uom: "MT" }],
          attachments: [],
        },
      ],
    }],
    unmatchedDispatches: [{
      id: 55,
      date: "2026-11-23",
      time: "14:10",
      truckNumber: "TRUCK-55",
      mixTemplateId: 99,
      mixName: "Unlisted mix",
      loadWeight: 18,
    }],
    dispatches: [],
    materials: [{
      materialId: 9,
      materialName: "20MM",
      need: 100,
      uom: "MT",
      scope: "hlc",
      stockAvailable: 50,
      stockUom: "MT",
      shortage: 50,
      runningLow: true,
      dailyNeed: 20,
    }],
    materialUsage: [{ materialId: 9, materialName: "20MM", allowance: 777, actual: 888, variance: 111, uom: "MT" }],
    attachments: [],
    history: [],
    borrowings: [],
    alerts: [],
    dispatchPro: null as any,
  },
  search: "?orderId=101",
  invalidate: vi.fn(),
  toast: vi.fn(),
  isOwner: true,
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: any) => {
    const key = options.queryKey?.[0];
    if (key === "/api/plant-module/supply-orders/options") return {
      data: {
        parties: [{ id: 3, name: "Fixture party", dispatchProSiteId: null }],
        sites: [{
          id: 5,
          name: "Fixture site",
          workName: "Current master road",
          clientDepartment: "PWD",
          division: "North",
          mandal: "Test mandal",
          district: "Test district",
          agreementEstimateRef: "AG-1",
          estimateSorYear: "2026",
          mtPerCumFactor: "2.400",
        }],
        mixes: [{ id: 4, name: "BC fixture", mixType: "BC", partyId: null, bitumenPercent: 4.6, ldoNorm: 6 }],
        materials: [
          { id: 9, name: "20MM", defaultUom: "MT" },
          { id: 10, name: "6MM DOWN", defaultUom: "MT" },
          { id: 11, name: "DUST", defaultUom: "MT" },
          { id: 12, name: "10/12MM", defaultUom: "MT" },
          { id: 13, name: "BITUMEN VG-30", defaultUom: "MT" },
        ],
        mixComponents: [
          { templateId: 4, materialId: 12, materialName: "10/12MM", percent: 30, moistureContent: 0, wastageFactor: 0 },
          { templateId: 4, materialId: 10, materialName: "6MM DOWN", percent: 25.4, moistureContent: 0, wastageFactor: 0 },
          { templateId: 4, materialId: 11, materialName: "DUST", percent: 40, moistureContent: 0, wastageFactor: 0 },
        ],
        canManageLifecycle: true,
      },
      isLoading: false,
    };
    if (key === "/api/plant-module/supply-orders" && options.queryKey?.length > 1) return { data: mock.order, isLoading: false };
    if (key === "/api/plant-module/supply-orders") return { data: [mock.order], isLoading: false };
    return { data: [], isLoading: false };
  },
  useMutation: () => ({ isPending: false, mutate: vi.fn(), mutateAsync: vi.fn() }),
  useQueryClient: () => ({ invalidateQueries: mock.invalidate }),
}));
vi.mock("wouter", () => ({
  Link: ({ children, href }: any) => <a href={href}>{children}</a>,
  useSearch: () => mock.search,
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ isOwner: mock.isOwner, sectionVisible: () => true }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mock.toast }) }));
vi.mock("@/hooks/use-upload", () => ({ useUpload: () => ({ uploadFile: vi.fn() }) }));
vi.mock("@/components/HubShell", () => ({
  HubShell: ({ children }: any) => <main>{children}</main>,
}));
vi.mock("@/lib/queryClient", () => ({
  apiRequest: vi.fn(async () => ({ json: async () => ({ id: 101 }) })),
}));

import PlantSupplyOrders from "../client/src/pages/PlantSupplyOrders";

afterEach(() => {
  cleanup();
  mock.search = "?orderId=101";
});

describe("ORDERS-02 order detail and editing UI", () => {
  it("shows mix changes collapsed and keeps usage figures out of the regular order view", async () => {
    render(<PlantSupplyOrders />);
    const changes = await screen.findByTestId("order-mix-changes");
    expect(changes).toHaveTextContent("Mix changes (1)");
    expect(changes).not.toHaveAttribute("open");
    expect(screen.queryByText(/Material allowance and actual use/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Actually used/)).not.toBeInTheDocument();
    expect(screen.getByText(/Instruction attached/)).toBeInTheDocument();
    expect(document.querySelector("#supply-order-print")?.textContent).not.toContain("888");
    expect(document.querySelector("#supply-order-print")?.textContent).not.toContain("777");
  });

  it("offers order editing and a date-effective mix change to lifecycle managers", async () => {
    render(<PlantSupplyOrders />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Edit order/i })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Change mix from a date and time/i })).toBeInTheDocument();
    expect(screen.getByText(/Order history/)).toBeInTheDocument();
  });

  it("shows current Party and Site master details and hides copying when Site details exist", async () => {
    render(<PlantSupplyOrders />);
    await waitFor(() => expect(screen.getByTestId("order-party-master-details")).toBeInTheDocument());
    expect(screen.getByText("Work name")).toBeInTheDocument();
    expect(screen.queryByText("WORK NAME:")).not.toBeInTheDocument();
    expect(screen.getAllByText("Current master road").length).toBeGreaterThan(0);
    expect(screen.getByTestId("order-party-master-details").textContent).toContain("Fixture contact");
    expect(screen.getByTestId("order-party-master-details").textContent).toContain("PAN no.: ABCDE1234F");
    expect(screen.getByRole("link", { name: "Edit in Party master" })).toHaveAttribute("href", "/plant/dashboard#party-master");
    expect(screen.queryByRole("button", { name: /Copy work details to Site master/i })).not.toBeInTheDocument();
    expect(document.querySelector("#supply-order-print")?.textContent).toContain("PAN no.: ABCDE1234F");
    expect(screen.queryByText("Old order snapshot")).not.toBeInTheDocument();
    expect(screen.getByTestId("dispatchpro-order-status")).toHaveTextContent("DispatchPro: not sent");
    expect(screen.getByTestId("order-material-status")).toHaveTextContent("Available at plant");
    expect(screen.getByTestId("order-material-status")).toHaveTextContent("50.0 MT");
    expect(screen.getByTestId("order-unmatched-dispatches")).toHaveTextContent("Not matched to an order line");
    expect(screen.getByTestId("order-unmatched-dispatches")).toHaveTextContent("TRUCK-55 · 2026-11-23 14:10 · Unlisted mix · 18.0 MT");
    expect(document.querySelector("#supply-order-print")?.textContent).toContain("Not matched to an order line");
    expect(screen.getByTestId("order-material-status")).toHaveTextContent("Raise indent");
    expect(screen.queryByText(/Quantity conversion/)).not.toBeInTheDocument();
    expect(screen.queryByText(/MT · \\d+\\.\\d+ cum/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Material supply for remaining mix/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("order-no-work-documents")).toHaveTextContent("Work documents: none");

  });

  it("shows no mix changes until the order actually has a saved version", async () => {
    const savedVersions = mock.order.lines[0].mixVersions;
    mock.order.lines[0].mixVersions = [mock.order.lines[0].mixVersions[0]];
    render(<PlantSupplyOrders />);
    await waitFor(() => expect(screen.getAllByText("Order quantity").length).toBeGreaterThan(0));
    expect(screen.queryByTestId("order-mix-changes")).not.toBeInTheDocument();
    mock.order.lines[0].mixVersions = savedVersions;
  });

  it("keeps the Edit order form to approved fields and includes each material supplier", async () => {
    render(<PlantSupplyOrders />);
    fireEvent.click(await screen.findByRole("button", { name: /Edit order/i }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Who supplies each material");
    expect(dialog).toHaveTextContent("20MM");
    expect(screen.getByRole("combobox", { name: "Who supplies 20MM" })).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent("MT per cum factor");
    expect(dialog).not.toHaveTextContent("Work details");
    expect(dialog).not.toHaveTextContent("Division");
    expect(dialog).not.toHaveTextContent("Mandal");
    expect(dialog).not.toHaveTextContent("District");
    expect(dialog).not.toHaveTextContent("Agreement / estimate reference");
    expect(dialog).not.toHaveTextContent("Estimate SOR year");
  });

  it("offers copying typed work only when the Site master has no work details", async () => {
    const saved = {
      siteWorkDetails: mock.order.siteWorkDetails,
      workName: mock.order.workName,
      division: mock.order.division,
    };
    mock.order.siteWorkDetails = {
      workName: null,
      clientDepartment: null,
      division: null,
      mandal: null,
      district: null,
      agreementEstimateRef: null,
      estimateSorYear: null,
      mtPerCumFactor: null,
    };
    mock.order.workName = "Legacy typed work";
    mock.order.division = "Legacy division";
    render(<PlantSupplyOrders />);
    expect(await screen.findByTestId("order-no-site-master-details")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy work details to Site master/i })).toBeInTheDocument();
    cleanup();

    mock.order.workName = null;
    mock.order.division = null;
    render(<PlantSupplyOrders />);
    await screen.findByTestId("order-no-site-master-details");
    expect(screen.queryByRole("button", { name: /Copy work details to Site master/i })).not.toBeInTheDocument();
    Object.assign(mock.order, saved);
  });

  it("shows the no-details message when the Party master fields are empty", async () => {
    const saved = {
      partyContactPerson: mock.order.partyContactPerson,
      partyMobile: mock.order.partyMobile,
      partyGstNo: mock.order.partyGstNo,
      partyPanNo: mock.order.partyPanNo,
      partyAddress: mock.order.partyAddress,
    };
    Object.assign(mock.order, {
      partyContactPerson: null,
      partyMobile: null,
      partyGstNo: null,
      partyPanNo: null,
      partyAddress: null,
    });
    render(<PlantSupplyOrders />);
    expect(await screen.findByTestId("order-no-contractor-details")).toHaveTextContent("No contractor details in Party master");
    Object.assign(mock.order, saved);
  });

  it("shows the DispatchPro link status and Owner-only conflict choices", async () => {
    mock.order.dispatchPro = {
      status: "sent",
      lastError: null,
      responseSiteId: "DP-NEW",
      responseSiteName: "NEW-SITE",
      linkedSiteId: "MANUAL-3",
      partyLinkId: "MANUAL-3",
      existingLinkId: "MANUAL-3",
      conflictSource: "party",
      needsOwnerChoice: true,
      hasSite: true,
    };
    mock.isOwner = true;
    render(<PlantSupplyOrders />);
    expect(await screen.findByText(/Party already linked to MANUAL-3 in DispatchPro/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use it" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace" })).toBeInTheDocument();

    cleanup();
    mock.isOwner = false;
    render(<PlantSupplyOrders />);
    expect(screen.getByText("Waiting for the Owner to choose.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use it" })).not.toBeInTheDocument();
    mock.isOwner = true;
    delete mock.order.dispatchPro;
  });

  it("asks for a SitePulse site instead of offering Retry when the order has no site", async () => {
    mock.order.dispatchPro = { status: "not_sent", lastError: null, hasSite: false };
    render(<PlantSupplyOrders />);

    expect(await screen.findByText("DispatchPro: choose a site for this order first")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Retry/ })).not.toBeInTheDocument();
    mock.order.dispatchPro = null;
  });

  it("displays stored shares as total-mix percentages and prefills the mix-change dialog", async () => {
    const line = mock.order.lines[0];
    const saved = { orderMix: line.orderMix, mixVersions: line.mixVersions };
    line.orderMix = {
      mixName: "Old stored order mix name",
      bitumenPercent: 4.6,
      sourceBitumenPercent: 4.6,
      components: [
        { materialId: 9, materialName: "20MM", aggregateSharePercent: 30 * 100 / 95.4 },
        { materialId: 10, materialName: "6MM DOWN", aggregateSharePercent: 25.4 * 100 / 95.4 },
        { materialId: 11, materialName: "DUST", aggregateSharePercent: 40 * 100 / 95.4 },
      ],
    };
    line.mixVersions = [
      line.mixVersions[0],
      {
        ...line.mixVersions[1],
        mixName: "Historical saved mix name",
        bitumenPercent: 5,
        components: [{ materialId: 9, materialName: "20MM", aggregateSharePercent: 30 * 100 / 95 }],
      },
    ];

    render(<PlantSupplyOrders />);
    expect((await screen.findAllByText(/Bitumen 4.6% · 20MM 30%/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText("BC fixture").length).toBeGreaterThan(0);
    expect(screen.queryByText("Old stored order mix name")).not.toBeInTheDocument();
    const mixHistory = screen.getByTestId("order-mix-changes");
    fireEvent.click(within(mixHistory).getByText(/Mix changes/));
    expect(await within(mixHistory).findByText(/Historical saved mix name ·/)).toBeInTheDocument();
    expect(mixHistory).toHaveTextContent("20MM 30%");

    fireEvent.click(await screen.findByRole("button", { name: /Change mix from a date and time/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("spinbutton", { name: "Aggregate % of total mix 1" })).toHaveValue(30);
    expect(within(dialog).getByText(/Mix total: 100\.00%/)).toBeInTheDocument();

    line.orderMix = saved.orderMix;
    line.mixVersions = saved.mixVersions;
  });

  it("shows an Owner-only correction preview without an effective date", async () => {
    const line = mock.order.lines[0];
    const saved = {
      status: mock.order.status,
      mixVersions: line.mixVersions,
      dispatches: mock.order.dispatches,
      isOwner: mock.isOwner,
    };
    mock.order.status = "open";
    line.mixVersions = [
      line.mixVersions[0],
      {
        ...line.mixVersions[1],
        versionId: 77,
        bitumenPercent: 5,
        components: [{ materialId: 9, materialName: "20MM", aggregateSharePercent: 100 }],
      },
    ];
    mock.order.dispatches = [{
      id: 700,
      supplyOrderMixVersionId: 77,
      loadWeight: 18,
      theoreticalBitumenQty: 0.9,
      theoreticalAggregates: { 9: 17.1 },
    }];
    mock.isOwner = true;

    render(<PlantSupplyOrders />);
    const history = await screen.findByTestId("order-mix-changes");
    fireEvent.click(within(history).getByText(/Mix changes/));
    fireEvent.click(await within(history).findByRole("button", { name: "Correct this mix" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByDisplayValue("BC fixture")).toBeInTheDocument();
    expect(within(dialog).queryByText("Effective from (IST)")).not.toBeInTheDocument();
    expect(within(dialog).getByTestId("mix-correction-preview")).toHaveTextContent("Trucks to recalculate: 1 (18.0 MT)");
    const numericFields = within(dialog).getAllByRole("spinbutton");
    fireEvent.change(numericFields[0], { target: { value: "5.5" } });
    fireEvent.change(numericFields[1], { target: { value: "94.5" } });
    expect(within(dialog).getByTestId("mix-correction-preview")).toHaveTextContent("BITUMEN VG-30: +0.090 MT from Fixture party");
    expect(within(dialog).getByTestId("mix-correction-preview")).toHaveTextContent("20MM: −0.090 MT back to HLC");

    fireEvent.change(within(dialog).getByDisplayValue("BC fixture"), { target: { value: "BC 4.6% fixture" } });
    expect(within(dialog).getByText("Leave % out of the name.")).toBeInTheDocument();

    cleanup();
    mock.isOwner = false;
    mock.order.status = "closed";
    render(<PlantSupplyOrders />);
    const closedHistory = await screen.findByTestId("order-mix-changes");
    fireEvent.click(within(closedHistory).getByText(/Mix changes/));
    expect(within(closedHistory).queryByRole("button", { name: "Correct this mix" })).not.toBeInTheDocument();

    mock.order.status = saved.status;
    line.mixVersions = saved.mixVersions;
    mock.order.dispatches = saved.dispatches;
    mock.isOwner = saved.isOwner;
  });

  it("copies template percentages directly as total-mix percentages", async () => {
    mock.search = "";
    render(<PlantSupplyOrders />);
    fireEvent.click(await screen.findByRole("button", { name: /New order/i }));
    const dialog = await screen.findByRole("dialog");
    const selectors = within(dialog).getAllByRole("combobox");
    fireEvent.click(selectors[2]);
    fireEvent.click(await screen.findByRole("option", { name: /BC fixture/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Copy as order mix" }));

    expect(within(dialog).getByRole("spinbutton", { name: "Aggregate % of total mix 1" })).toHaveValue(30);
    expect(within(dialog).getByRole("spinbutton", { name: "Aggregate % of total mix 2" })).toHaveValue(25.4);
    expect(within(dialog).getByRole("spinbutton", { name: "Aggregate % of total mix 3" })).toHaveValue(40);
    expect(within(dialog).getByText(/Mix total: 100\.00%/)).toBeInTheDocument();
  });
});
