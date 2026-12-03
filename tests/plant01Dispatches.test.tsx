// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

const mocks = vi.hoisted(() => ({
  dispatches: [] as any[],
  parties: [
    { id: 3, name: "Test Party", dispatchProSiteId: "site-12" },
    { id: 5, name: "One-off Party", dispatchProSiteId: null },
  ],
  templates: [
    { id: 4, name: "BC Mix", mixType: "BC", bitumenPercent: 5.2, partyId: 3 },
    { id: 7, name: "DBM Mix", mixType: "DBM", bitumenPercent: 4.8, partyId: 3 },
    { id: 6, name: "WMM Mix", mixType: "WMM", bitumenPercent: 0, partyId: 5 },
  ],
  orderContext: null as any,
  empty: [] as any[],
  featureCan: vi.fn((_feature: string, action: string) => action !== "verify"),
  toast: vi.fn(),
  mutationError: null as string | null,
  mutationOptions: [] as any[],
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey?: unknown[] }) => {
    const key = options.queryKey?.[0];
    if (key === "/api/plant-module/dispatches") return { data: mocks.dispatches, isLoading: false };
    if (key === "/api/plant-module/parties") return { data: mocks.parties, isLoading: false };
    if (key === "/api/plant-module/mix-templates") return { data: mocks.templates, isLoading: false };
    if (key === "/api/plant-module/supply-orders/dispatch-context") return { data: mocks.orderContext, isLoading: false };
    if (key === "/api/plant-module/bitumen-tank-balances") return { data: { tank1: 0, tank2: 0, total: 0 }, isLoading: false };
    return { data: mocks.empty, isLoading: false };
  },
  useMutation: (options: any) => {
    mocks.mutationOptions.push(options);
    return {
      isPending: false,
      mutate: vi.fn((variables: any) => {
        if (mocks.mutationError) {
          options.onError?.(new Error(mocks.mutationError), variables);
          return;
        }
        if (options.onSuccess) {
          void options.onSuccess({ dispatch: { id: 900, ...variables } }, variables);
        }
      }),
      mutateAsync: vi.fn(),
    };
  },
}));

vi.mock("wouter", () => ({
  Link: ({ href, children }: any) => <a href={href}>{children}</a>,
  useLocation: () => ["/plant/dispatches", vi.fn()],
  useSearch: () => "",
}));
vi.mock("@/lib/queryClient", () => ({
  apiRequest: vi.fn(),
  queryClient: { invalidateQueries: vi.fn() },
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    featureCan: mocks.featureCan,
    sectionCan: () => false,
    user: { id: 901, fullName: "Plant operator", isOwner: false, isAdmin: false },
  }),
}));
vi.mock("@/lib/featureFlags", () => ({
  useFeatureFlags: () => ({ companyName: "Test Company", companyShortName: "Test", logoFile: "" }),
}));
vi.mock("@/hooks/use-origin", () => ({ useOrigin: () => ({ getPlantBackLink: () => "/plant" }) }));
vi.mock("@/hooks/use-before-unload", () => ({ useBeforeUnload: () => ({ confirmLeave: vi.fn() }) }));
vi.mock("@/hooks/use-persisted-filters", () => ({
  usePersistedFilters: (_key: string, initial: any) => [initial, vi.fn(), vi.fn()],
}));
vi.mock("@/hooks/use-autosave", () => ({
  useAutosave: () => ({
    hasDraft: false,
    draftAge: null,
    lastSavedAt: null,
    isDirty: false,
    restoreDraft: vi.fn(),
    discardDraft: vi.fn(),
    clearDraft: vi.fn(),
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock("@/components/EditPermissionButton", () => ({ EditPermissionButton: () => null }));
vi.mock("@/components/AutoSaveIndicator", () => ({ AutoSaveIndicator: () => null }));
vi.mock("@/components/DraftRestoreBanner", () => ({ DraftRestoreBanner: () => null }));
vi.mock("@/components/InsufficientPlantStockDialog", () => ({ InsufficientPlantStockDialog: () => null }));

import PlantDispatches from "../client/src/pages/PlantDispatches";

describe("PLANT-01 operator dispatch entry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dispatches.length = 0;
    mocks.orderContext = null;
    mocks.mutationError = null;
    mocks.mutationOptions.length = 0;
    mocks.featureCan.mockImplementation((_feature, action) => action !== "verify");
    window.history.replaceState({}, "", "/plant/dispatches");
    Object.defineProperties(HTMLElement.prototype, {
      hasPointerCapture: { configurable: true, value: vi.fn(() => false) },
      setPointerCapture: { configurable: true, value: vi.fn() },
      releasePointerCapture: { configurable: true, value: vi.fn() },
      scrollIntoView: { configurable: true, value: vi.fn() },
    });
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as any;
  });

  afterEach(() => cleanup());

  it("keeps actual consumption fields off and does not confirm the first truck", async () => {
    render(<PlantDispatches />);
    fireEvent.click(screen.getByTestId("button-add-dispatch"));

    expect(screen.getByTestId("input-truck-number")).toBeTruthy();
    expect(screen.getByTestId("input-load-weight")).toBeTruthy();
    expect(screen.getByTestId("section-dispatch-party-mix")).toBeTruthy();
    expect(screen.getByTestId("select-dispatch-party").getAttribute("aria-required")).toBe("true");
    expect(screen.getByTestId("select-mix-template").getAttribute("aria-required")).toBe("true");
    expect(screen.getByTestId("button-save-dispatch").hasAttribute("disabled")).toBe(true);
    expect(screen.queryByTestId("input-actual-bitumen")).toBeNull();
    expect(screen.queryByTestId("input-actual-ldo")).toBeNull();
    expect(screen.getByTestId("button-dispatch-more-details")).toBeTruthy();
    fireEvent.click(screen.getByTestId("select-dispatch-party"));
    fireEvent.click(await screen.findByRole("option", { name: /Test Party/ }));
    expect(screen.queryByTestId("dialog-party-change-confirmation")).toBeNull();
  });

  it("preselects the single order line, lists it first, and requires off-order acknowledgement", async () => {
    mocks.orderContext = {
      orderNo: "SO-11",
      workName: "Fixture work",
      lines: [{
        mixTemplateId: 4,
        orderLineId: 81,
        mixName: "BC order mix",
        bitumenPercent: 4.9,
        sourceBitumenPercent: 5.2,
        ldoNorm: 6,
        isOrderMix: true,
        mixVersionId: null,
        effectiveAt: null,
        components: [],
        versionAttachments: [],
      }],
    };
    render(<PlantDispatches />);
    fireEvent.click(screen.getByTestId("button-add-dispatch"));
    fireEvent.click(screen.getByTestId("select-dispatch-party"));
    fireEvent.click(await screen.findByRole("option", { name: /Test Party/ }));

    await waitFor(() => expect(screen.getByTestId("select-mix-template")).toHaveTextContent("BC Mix"));
    fireEvent.click(screen.getByTestId("select-mix-template"));
    const options = await screen.findAllByRole("option");
    expect(options[0]).toHaveTextContent("BC Mix");
    expect(options[1]).toHaveTextContent("DBM Mix");
    fireEvent.click(screen.getByRole("option", { name: /DBM Mix/ }));

    expect(screen.getByTestId("dispatch-off-order-mix-warning")).toHaveTextContent(
      "Not the order mix. Order mix will be used.",
    );
    const confirmation = screen.getByTestId("input-confirm-off-order-mix") as HTMLInputElement;
    expect(confirmation.checked).toBe(false);
    fireEvent.click(confirmation);
    expect(confirmation.checked).toBe(true);

    mocks.orderContext.lines.push({
      mixTemplateId: 6,
      orderLineId: 82,
      mixName: "WMM order mix",
      bitumenPercent: 0,
      sourceBitumenPercent: 0,
      ldoNorm: 0,
      isOrderMix: true,
      mixVersionId: null,
      effectiveAt: null,
      components: [],
      versionAttachments: [],
    });
    fireEvent.change(screen.getByTestId("input-load-weight"), { target: { value: "18" } });
    expect(screen.getByTestId("dispatch-off-order-mix-warning")).toHaveTextContent(
      "Not the order mix. This truck will not count on the order.",
    );
  });

  it("shows an order-linked mix name and saved bitumen percent in the list and edit header", async () => {
    const today = new Date().toISOString().slice(0, 10);
    mocks.dispatches.push({
      id: 501,
      date: today,
      time: "10:30",
      partyId: 3,
      mixTemplateId: 4,
      truckNumber: "MIX-501",
      loadWeight: 10,
      bitumenTankNumber: 1,
      ldoTankNumber: 1,
      actualBitumenPercent: null,
      actualLdoQty: null,
      supplyOrderId: 55,
      supplyOrderMixName: "BC Gr II - Ashok",
      theoreticalBitumenPercent: 4.6,
    });
    render(<PlantDispatches />);

    expect(screen.getByText("BC Gr II - Ashok · 4.6%")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-edit-dispatch-501"));
    expect(screen.getByTestId("text-dispatch-mix-tank")).toHaveTextContent("BC Gr II - Ashok · 4.6%");
    fireEvent.click(screen.getByTestId("select-bitumen-tank"));
    fireEvent.click(await screen.findByRole("option", { name: /tank 2/i }));
    expect(screen.getByText(/need 0\.460 MT/, { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-save-dispatch"));
    await waitFor(() => expect(screen.queryByTestId("button-save-dispatch")).toBeNull());
  });

  it("shows the server error when an edit fails", async () => {
    const today = new Date().toISOString().slice(0, 10);
    mocks.dispatches.push({
      id: 502,
      date: today,
      time: "10:30",
      partyId: 3,
      mixTemplateId: 4,
      truckNumber: "MIX-502",
      loadWeight: 10,
      bitumenTankNumber: 1,
      ldoTankNumber: 1,
      actualBitumenPercent: null,
      actualLdoQty: null,
    });
    mocks.mutationError = "Borrowing already settled — undo it first.";
    render(<PlantDispatches />);

    fireEvent.click(screen.getByTestId("button-edit-dispatch-502"));
    fireEvent.click(screen.getByTestId("button-save-dispatch"));

    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Could not update dispatch",
      description: "Borrowing already settled — undo it first.",
      variant: "destructive",
    }));
  });

  it("shows the server error when a new dispatch fails", async () => {
    render(<PlantDispatches />);
    const message = "The selected order mix is no longer available.";
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 400,
      statusText: "Bad Request",
      json: async () => ({ message }),
    } as Response);
    const createMutationOptions = mocks.mutationOptions[0];
    await expect(createMutationOptions.mutationFn({ truckNumber: "NEW-ERROR" })).rejects.toThrow(message);
    createMutationOptions.onError(new Error(message), { truckNumber: "NEW-ERROR" });

    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Could not create dispatch",
      description: message,
      variant: "destructive",
    }));
  });

  it("defaults party, mix and bitumen tank from today's latest dispatch", () => {
    const today = new Date().toISOString().slice(0, 10);
    mocks.dispatches.push({
      id: 77,
      date: today,
      time: "16:20",
      plantName: "HMP Plant",
      partyId: 3,
      mixTemplateId: 4,
      truckNumber: "TG12UH4799",
      loadWeight: 18,
      bitumenTankNumber: 2,
      ldoTankNumber: 1,
    });
    render(<PlantDispatches />);
    fireEvent.click(screen.getByTestId("button-add-dispatch"));

    expect(screen.getByTestId("text-dispatch-defaults").textContent).toContain("Test Party");
    expect(screen.getByTestId("text-dispatch-defaults").textContent).toContain("BC Mix");
    expect(screen.getByTestId("text-dispatch-defaults").textContent).toContain("Bitumen tank 2");
    expect(screen.getByTestId("text-dispatch-party-name")).toHaveClass("font-bold");
    expect(screen.getByTestId("text-dispatch-party-name").textContent).toBe("Test Party");
    expect(screen.getByTestId("text-party-alert-status").textContent).toBe("Alerts to site: on");
    expect(screen.queryByTestId("select-dispatch-party")).toBeNull();
    fireEvent.click(screen.getByTestId("button-change-dispatch-party-mix"));
    expect(screen.getByTestId("select-dispatch-party")).toBeTruthy();
    expect(screen.getByTestId("select-mix-template")).toBeTruthy();
  });

  it("asks before changing from the previous truck's party and restores it on Go back", async () => {
    const today = new Date().toISOString().slice(0, 10);
    mocks.dispatches.push({
      id: 77,
      date: today,
      time: "16:20",
      plantName: "HMP Plant",
      partyId: 3,
      mixTemplateId: 4,
      truckNumber: "TG12UH4799",
      loadWeight: 18,
    });
    render(<PlantDispatches />);
    fireEvent.click(screen.getByTestId("button-add-dispatch"));
    fireEvent.click(screen.getByTestId("button-change-dispatch-party-mix"));
    fireEvent.click(screen.getByTestId("select-dispatch-party"));
    fireEvent.click(await screen.findByRole("option", { name: /One-off Party/ }));

    expect(screen.getByTestId("dialog-party-change-confirmation")).toBeInTheDocument();
    expect(screen.getByTestId("text-party-change-confirmation").textContent)
      .toContain("This truck is for One-off Party, the last truck was for Test Party. Continue?");

    fireEvent.click(screen.getByTestId("button-party-change-go-back"));
    expect(screen.queryByTestId("dialog-party-change-confirmation")).toBeNull();
    expect(screen.getByTestId("text-dispatch-party-name").textContent).toBe("Test Party");
  });

  it("does not ask again when the selected party matches the previous truck and shows link status", async () => {
    const today = new Date().toISOString().slice(0, 10);
    mocks.dispatches.push({
      id: 78,
      date: today,
      time: "16:20",
      plantName: "HMP Plant",
      partyId: 3,
      mixTemplateId: 4,
      truckNumber: "TG12UH4799",
      loadWeight: 18,
    });
    render(<PlantDispatches />);
    fireEvent.click(screen.getByTestId("button-add-dispatch"));
    expect(screen.getByTestId("text-party-alert-status").textContent).toBe("Alerts to site: on");
    fireEvent.click(screen.getByTestId("button-change-dispatch-party-mix"));
    fireEvent.click(screen.getByTestId("select-dispatch-party"));
    fireEvent.click(await screen.findByRole("option", { name: /Test Party/ }));
    expect(screen.queryByTestId("dialog-party-change-confirmation")).toBeNull();

    fireEvent.click(screen.getByTestId("select-dispatch-party"));
    expect(await screen.findByText("Not linked — no site alert")).toBeInTheDocument();
  });

  it("uses a confirmed one-off party for the next truck without asking again", async () => {
    const today = new Date().toISOString().slice(0, 10);
    mocks.dispatches.push({
      id: 79,
      date: today,
      time: "00:00",
      plantName: "HMP Plant",
      partyId: 3,
      mixTemplateId: 4,
      truckNumber: "TG12UH4799",
      loadWeight: 18,
    });
    render(<PlantDispatches />);
    fireEvent.click(screen.getByTestId("button-add-dispatch"));
    fireEvent.click(screen.getByTestId("button-change-dispatch-party-mix"));
    fireEvent.click(screen.getByTestId("select-dispatch-party"));
    fireEvent.click(await screen.findByRole("option", { name: /One-off Party/ }));
    fireEvent.click(screen.getByTestId("button-party-change-confirm"));
    fireEvent.click(screen.getByTestId("select-mix-template"));
    fireEvent.click(await screen.findByRole("option", { name: /WMM Mix/ }));
    fireEvent.click(screen.getByTestId("input-truck-number"));
    fireEvent.change(screen.getByTestId("input-truck-search"), { target: { value: "TEMPTRUCK01" } });
    fireEvent.click(await screen.findByTestId("button-use-custom-truck"));
    fireEvent.change(screen.getByTestId("input-load-weight"), { target: { value: "10" } });
    fireEvent.click(screen.getByTestId("button-save-dispatch"));

    await waitFor(() => expect(screen.queryByTestId("button-save-dispatch")).toBeNull());
    fireEvent.click(screen.getByTestId("button-add-dispatch"));
    await waitFor(() => expect(screen.getByTestId("text-dispatch-party-name").textContent).toBe("One-off Party"));
    expect(screen.getByTestId("text-dispatch-mix-tank").textContent).toContain("WMM Mix");
    fireEvent.click(screen.getByTestId("button-change-dispatch-party-mix"));
    fireEvent.click(screen.getByTestId("select-dispatch-party"));
    fireEvent.click(await screen.findByRole("option", { name: /One-off Party/ }));
    expect(screen.queryByTestId("dialog-party-change-confirmation")).toBeNull();
  });
});
