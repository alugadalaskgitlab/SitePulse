// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import VendorBills from "@/pages/VendorBills";

const authTestState = vi.hoisted(() => ({ isOwner: false, isAdmin: true }));
const pdfTestMocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("jspdf", async importOriginal => {
  const actual = await importOriginal<typeof import("jspdf")>();
  const RealJsPDF = (actual as any).jsPDF;
  class TestJsPDF extends RealJsPDF {
    constructor(...args: any[]) {
      super(...args);
      (this as any).save = (filename: string) => {
        pdfTestMocks.save(filename, this.output("arraybuffer"));
        return this;
      };
    }
  }
  return { ...actual, jsPDF: TestJsPDF };
});
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({
  isAdmin: authTestState.isAdmin, isOwner: authTestState.isOwner,
  user: { id: 9, isAdmin: authTestState.isAdmin, isOwner: authTestState.isOwner },
  sectionCan: () => true, featureCan: () => true, sectionVisible: () => true,
}) }));
vi.mock("@/lib/featureFlags", () => ({ useFeatureFlags: () => ({ companyName: "Demo", logoFile: null }) }));
vi.mock("@/hooks/use-origin", () => ({ useOrigin: () => ({ getPlantBackLink: () => "/plant" }) }));
vi.mock("@/hooks/use-persisted-filters", () => ({ usePersistedFilters: (_key: string, defaults: any) => [defaults, vi.fn(), vi.fn()] }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const discoveredVendor = { vendorName: "ABC EQUIPMENT", recordCount: 1, categories: ["equipment"] };
const autoEquipmentItem = {
  date: "2026-09-15", category: "equipment", description: "ABC ROLLER · HOURLY HIRE",
  qty: 2, unit: "HRS", rate: 100, amount: 200, source: "auto:plant_usage", equipmentId: 81,
};
const historicalEquipment = {
  id: 81, name: "HISTORICAL ROLLER", registrationNumber: "DEMO-81",
  hireBillingBasis: "monthly", hireRate: 90000, hireStartDate: "2026-07-01", hireEndDate: null,
  hireDieselResponsibility: "vendor", hireOperatorResponsibility: "vendor",
  hireAgreementRemarks: "DEMO ACTIVE HIRE", hireBreakdownDeductionEnabled: false,
  hireMonthlyDivisorType: "30", hireMonthlyDivisor: null, meterType: "hour_meter", consumptionNorm: 3.5,
};
const historicalBill = {
  id: 81, billDate: "2026-09-30", billNo: "VB-0081", billType: "equipment",
  vendorName: "HISTORICAL HIRE", periodFrom: "2026-09-01", periodTo: "2026-09-30",
  status: "draft", totalAmount: 90000, notes: "HISTORICAL SNAPSHOT", items: [{
    id: 8101, hireStatementId: 810, source: "hire_statement", category: "equipment",
    description: "HISTORICAL ROLLER MONTHLY HIRE", qty: 1, unit: "MONTH", rate: 90000, amount: 90000,
  }], hireStatements: [{
    id: 810, equipmentId: 81, periodFrom: "2026-09-01", periodTo: "2026-09-30",
    billingBasis: "monthly", rate: 90000, quantity: 1, grossAmount: 90000,
    deductionAmount: 0, netAmount: 90000, status: "draft",
    calculationSnapshot: {
      terms: { billingBasis: "monthly", rate: 90000 }, quantity: 1, grossAmount: 90000,
      netAmount: 90000, diesel: { actualDiesel: 0, expectedDiesel: 0, suggestedExcess: 0, finalRecoveryAmount: 0 },
      workingSheet: [{ date: "2026-09-15", activity: "worked", hours: 2, actualDiesel: 0 }],
    },
  }],
};
const itemizedEquipmentBill = {
  id: 82, billDate: "2026-09-30", billNo: "VB-0082", billType: "equipment",
  vendorName: "ITEMIZED EQUIPMENT", periodFrom: "2026-09-01", periodTo: "2026-09-30",
  status: "verified", totalAmount: 200, gstRateEquipment: 18, items: [{
    id: 8201, source: "auto:plant_usage", category: "equipment",
    description: "ITEMIZED ROLLER · HOURLY HIRE", qty: 2, unit: "HRS", rate: 100, amount: 200,
  }], hireStatements: [],
};
let vendorBillWrites: Array<{ method: string; body: any }> = [];
let autoItemsForTest: any[] = [autoEquipmentItem];
let rateCardsForTest: any[] = [];
let duplicateRowsForTest: Array<{ index: number; billNo: string; billStatus: string }> = [];
let possibleDoubleMatchesForTest: any[] = [];
let deferredDuplicateChecks: Promise<Response>[] = [];
let deferredRateCards: Promise<Response> | null = null;
let hireActivityRowsForTest: any[] = [];
let hireDiscoveryForTest: any[] | null = null;
let deferredHireActivities: Promise<Response> | null = null;
let billDetailOverrideForTest: any = null;
let billListOverrideForTest: any[] | null = null;
let vendorBillSaveErrorForTest: string | null = null;
let vendorNamesForTest: string[] = [];
let billingIdentitiesForTest: Array<{ id: number; name: string; businessName?: string | null }> = [];
let discoveredVendorsForTest: any[] = [discoveredVendor];

beforeEach(() => {
  queryClient.clear();
  discoveredVendor.vendorName = "ABC EQUIPMENT";
  pdfTestMocks.save.mockReset();
  Object.defineProperty(Element.prototype, "hasPointerCapture", { configurable: true, value: () => false });
  Object.defineProperty(Element.prototype, "setPointerCapture", { configurable: true, value: () => {} });
  Object.defineProperty(Element.prototype, "releasePointerCapture", { configurable: true, value: () => {} });
  vendorBillWrites = [];
  autoItemsForTest = [autoEquipmentItem];
  rateCardsForTest = [];
  duplicateRowsForTest = [];
  possibleDoubleMatchesForTest = [];
  deferredDuplicateChecks = [];
  deferredRateCards = null;
  hireActivityRowsForTest = [];
  hireDiscoveryForTest = null;
  deferredHireActivities = null;
  billDetailOverrideForTest = null;
  billListOverrideForTest = null;
  vendorBillSaveErrorForTest = null;
  vendorNamesForTest = [];
  discoveredVendorsForTest = [discoveredVendor];
  billingIdentitiesForTest = [
    { id: 81, name: "ABC EQUIPMENT" },
    { id: 82, name: "HISTORICAL HIRE" },
    { id: 83, name: "ITEMIZED EQUIPMENT" },
    { id: 84, name: "G SANGANNA" },
  ];
  authTestState.isOwner = false;
  authTestState.isAdmin = true;
  Object.defineProperty(window, "matchMedia", { configurable: true, value: vi.fn().mockReturnValue({ matches: false, addListener: vi.fn(), removeListener: vi.fn() }) });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/vendor-bills/financial-review")) {
      return new Response(JSON.stringify(billListOverrideForTest || [historicalBill, itemizedEquipmentBill]));
    }
    if (url.endsWith("/bill-date") && init?.method === "PATCH") {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      vendorBillWrites.push({ method: init.method, body });
      billDetailOverrideForTest = { ...billDetailOverrideForTest, billDate: body.billDate };
      return new Response(JSON.stringify({ id: billDetailOverrideForTest.id, billDate: body.billDate }), { status: 200 });
    }
    if (url.endsWith("/status") && init?.method === "PATCH") {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      vendorBillWrites.push({ method: init.method, body });
      billDetailOverrideForTest = { ...billDetailOverrideForTest, status: body.status };
      return new Response(JSON.stringify(billDetailOverrideForTest), { status: 200 });
    }
    if (url.endsWith("/api/vendor-bills")) {
      if (init?.method === "POST" || init?.method === "PUT") {
        vendorBillWrites.push({ method: init.method, body: init.body ? JSON.parse(String(init.body)) : null });
        if (vendorBillSaveErrorForTest) {
          return new Response(JSON.stringify({ message: vendorBillSaveErrorForTest }), { status: 400 });
        }
        return new Response(JSON.stringify(historicalBill), { status: 200 });
      }
      return new Response(JSON.stringify(billListOverrideForTest || [historicalBill, itemizedEquipmentBill]));
    }
    if (url.includes("/api/vendor-bills/summary")) return new Response(JSON.stringify({ total: 0, totalAmount: 0, draft: 0, draftAmount: 0, verified: 0, verifiedAmount: 0, approved: 0, approvedAmount: 0, paid: 0, paidAmount: 0, gstByCategory: {}, totalGst: 0 }));
    if (url.includes("/api/vendor-bills/vendor-names")) return new Response(JSON.stringify(vendorNamesForTest));
    if (url.includes("/api/vendor-bills/vendor-identities")) return new Response(JSON.stringify(billingIdentitiesForTest));
    if (url.includes("/api/vendor-aliases")) return new Response(JSON.stringify([]));
    if (url.includes("/api/vendor-bills/discover-vendors")) return new Response(JSON.stringify(discoveredVendorsForTest));
    if (url.includes("/api/vendor-bills/equipment-hire-discovery")) return new Response(JSON.stringify(hireDiscoveryForTest || [{ vendorName: "HISTORICAL HIRE", equipmentCount: 1, equipment: [historicalEquipment] }]));
    if (url.includes("/api/vendor-bills/81")) {
      if (init?.method === "PUT") {
        vendorBillWrites.push({ method: init.method, body: init.body ? JSON.parse(String(init.body)) : null });
      }
      return new Response(JSON.stringify(billDetailOverrideForTest?.id === 81 ? billDetailOverrideForTest : historicalBill), { status: 200 });
    }
    if (url.includes("/api/vendor-bills/82")) {
      if (init?.method === "PUT") {
        vendorBillWrites.push({ method: init.method, body: init.body ? JSON.parse(String(init.body)) : null });
      }
      return new Response(JSON.stringify(billDetailOverrideForTest?.id === 82 ? billDetailOverrideForTest : itemizedEquipmentBill), { status: 200 });
    }
    if (/\/api\/vendor-bills\/\d+$/.test(url)) {
      return new Response(JSON.stringify(billDetailOverrideForTest), { status: 200 });
    }
    if (url.includes("/api/audit-logs")) return new Response(JSON.stringify([]));
    if (url.includes("/api/vendor-bills/hire-activities")) return deferredHireActivities || new Response(JSON.stringify(hireActivityRowsForTest));
    if (url.includes("/api/vendor-bills/auto-items")) return new Response(JSON.stringify(autoItemsForTest));
    if (url.includes("/api/vendor-rate-cards")) return deferredRateCards || new Response(JSON.stringify(rateCardsForTest));
    if (url.includes("/api/vendor-bills/check-duplicates")) {
      return deferredDuplicateChecks.shift() || new Response(JSON.stringify(duplicateRowsForTest));
    }
    if (url.includes("/api/vendor-bills/check-possible-doubles")) {
      return new Response(JSON.stringify(possibleDoubleMatchesForTest));
    }
    if (url.includes("/api/reports/equipment-performance")) return new Response(JSON.stringify({ fleet: [{ equipmentId: 81, dieselConsumed: null, expectedDiesel: null, difference: null, consumptionIncomplete: true, dailyRows: [] }] }));
    throw new Error(`Unexpected request ${url}`);
  }));
});

afterEach(() => { cleanup(); queryClient.clear(); vi.unstubAllGlobals(); });

async function openFreshPullBill(items: any[], selectedVendor = "ABC EQUIPMENT") {
  autoItemsForTest = items;
  discoveredVendor.vendorName = selectedVendor;
  render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
  fireEvent.click(await screen.findByTestId("button-new-bill"));
  expect(screen.getByTestId("select-bill-type").textContent).toBe("All Types (Combined)");
  fireEvent.change(screen.getByTestId("input-period-from"), { target: { value: "2026-09-01" } });
  fireEvent.change(screen.getByTestId("input-period-to"), { target: { value: "2026-09-30" } });
  fireEvent.click(await screen.findByTestId("button-show-vendors"));
  fireEvent.click(await screen.findByTestId(`button-select-vendor-${selectedVendor}`));
  await screen.findByTestId("button-auto-populate");
}

async function openVendorDiscoveryCard() {
  render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
  fireEvent.click(await screen.findByTestId("button-new-bill"));
  fireEvent.change(screen.getByTestId("input-period-from"), { target: { value: "2026-09-01" } });
  fireEvent.change(screen.getByTestId("input-period-to"), { target: { value: "2026-09-30" } });
  fireEvent.click(await screen.findByTestId("button-show-vendors"));
  await screen.findByTestId("card-vendor-discovery");
  await screen.findByTestId("row-vendor-GANGARAM NARSIMULU");
}

describe("VB-07B equipment uses the shared itemized bill flow", () => {
  it("shows every bill, filters vendors by any matching status, and keeps create available", async () => {
    discoveredVendorsForTest = [
      {
        vendorName: "GANGARAM NARSIMULU", recordCount: 5, categories: ["equipment"],
        existingBills: [
          { id: 66, billNo: "HLC/VB/2026/0066", status: "draft" },
          { id: 69, billNo: "HLC/VB/2026/0069", status: "draft" },
        ],
      },
      { vendorName: "VERIFIED VENDOR", recordCount: 4, categories: ["material"], existingBills: [{ id: 70, billNo: "VB-0070", status: "verified" }] },
      { vendorName: "APPROVED VENDOR", recordCount: 3, categories: ["transport"], existingBills: [{ id: 71, billNo: "VB-0071", status: "approved" }] },
      { vendorName: "PAID VENDOR", recordCount: 2, categories: ["labour"], existingBills: [{ id: 72, billNo: "VB-0072", status: "paid" }] },
      { vendorName: "NO BILL VENDOR", recordCount: 1, categories: ["material"], existingBills: [] },
    ];
    await openVendorDiscoveryCard();

    const card = screen.getByTestId("card-vendor-discovery");
    expect(within(card).getAllByTestId(/^row-vendor-/)).toHaveLength(5);
    expect(within(card).getByTestId("badge-bill-status-GANGARAM NARSIMULU-66").textContent)
      .toContain("draft - HLC/VB/2026/0066");
    expect(within(card).getByTestId("badge-bill-status-GANGARAM NARSIMULU-69").textContent)
      .toContain("draft - HLC/VB/2026/0069");
    expect(within(card).getByTestId("button-edit-bill-GANGARAM NARSIMULU-66")).toBeTruthy();
    expect(within(card).getByTestId("button-edit-bill-GANGARAM NARSIMULU-69")).toBeTruthy();
    expect(within(card).getByTestId("button-select-vendor-GANGARAM NARSIMULU")).toBeTruthy();
    expect(within(card).getByText("NO BILL")).toBeTruthy();

    const filterTo = async (label: string, vendor: string) => {
      fireEvent.click(within(card).getByTestId("select-vendor-bill-status"));
      fireEvent.click(await screen.findByText(label, { exact: true }));
      expect(within(card).getAllByTestId(/^row-vendor-/).map(row => row.getAttribute("data-testid")))
        .toEqual([`row-vendor-${vendor}`]);
    };
    await filterTo("No bill", "NO BILL VENDOR");
    await filterTo("Draft", "GANGARAM NARSIMULU");
    await filterTo("Verified", "VERIFIED VENDOR");
    await filterTo("Approved", "APPROVED VENDOR");
    await filterTo("Paid", "PAID VENDOR");

    fireEvent.click(within(card).getByTestId("select-vendor-bill-status"));
    fireEvent.click(await screen.findByText("No bill", { exact: true }));
    fireEvent.click(within(card).getByTestId("button-select-vendor-NO BILL VENDOR"));
    expect((screen.getByTestId("input-vendor-name") as HTMLInputElement).value).toBe("NO BILL VENDOR");
  });

  it("opens each vendor bill from its own Edit button", async () => {
    const bill66 = { ...itemizedEquipmentBill, id: 66, billNo: "HLC/VB/2026/0066", vendorName: "GANGARAM NARSIMULU", status: "draft" };
    const bill69 = { ...itemizedEquipmentBill, id: 69, billNo: "HLC/VB/2026/0069", vendorName: "GANGARAM NARSIMULU", status: "draft" };
    discoveredVendorsForTest = [{
      vendorName: "GANGARAM NARSIMULU", recordCount: 5, categories: ["equipment"],
      existingBills: [
        { id: 66, billNo: bill66.billNo, status: bill66.status },
        { id: 69, billNo: bill69.billNo, status: bill69.status },
      ],
    }];
    billListOverrideForTest = [bill66, bill69];

    await openVendorDiscoveryCard();
    fireEvent.click(screen.getByTestId("button-edit-bill-GANGARAM NARSIMULU-66"));
    expect((await screen.findByTestId("input-bill-no") as HTMLInputElement).value).toBe("HLC/VB/2026/0066");

    cleanup();
    queryClient.clear();
    await openVendorDiscoveryCard();
    fireEvent.click(screen.getByTestId("button-edit-bill-GANGARAM NARSIMULU-69"));
    expect((await screen.findByTestId("input-bill-no") as HTMLInputElement).value).toBe("HLC/VB/2026/0069");
  });

  it("locks approved and paid editing, keeps draft editing, and offers Reopen only to the Owner", async () => {
    const approvedHire = {
      ...historicalBill,
      billNo: "HLC/VB/2026/EDIT-HIRE",
      status: "approved",
      hireStatements: historicalBill.hireStatements.map(statement => ({ ...statement, status: "approved" })),
    };
    billDetailOverrideForTest = approvedHire;
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    expect((await screen.findByTestId("text-bill-no")).textContent).toBe("HLC/VB/2026/EDIT-HIRE");
    expect(screen.queryByTestId("button-edit-bill")).toBeNull();
    expect(screen.getByTestId("text-approved-paid-edit-locked").textContent).toContain("Use Reopen (Owner)");
    expect(screen.queryByTestId("button-void-bill")).toBeNull();

    cleanup();
    queryClient.clear();
    billDetailOverrideForTest = historicalBill;
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    expect(await screen.findByTestId("button-edit-bill")).toBeTruthy();

    cleanup();
    queryClient.clear();
    const approvedMaterial = {
      ...itemizedEquipmentBill,
      billNo: "HLC/VB/2026/EDIT-MATERIAL",
      billType: "material",
      status: "approved",
    };
    billDetailOverrideForTest = approvedMaterial;
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-82"));
    expect((await screen.findByTestId("text-bill-no")).textContent).toBe("HLC/VB/2026/EDIT-MATERIAL");
    expect(screen.queryByTestId("button-edit-bill")).toBeNull();
    expect(screen.getByTestId("text-approved-paid-edit-locked")).toBeTruthy();

    cleanup();
    queryClient.clear();
    authTestState.isOwner = true;
    billDetailOverrideForTest = { ...approvedMaterial, isCancelled: true };
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-82"));
    await screen.findByTestId("badge-bill-status");
    expect(screen.queryByTestId("button-edit-bill")).toBeNull();
    expect(screen.queryByTestId("button-void-bill")).toBeNull();
    expect(await screen.findByTestId("bill-void-audit")).toBeTruthy();

    cleanup();
    queryClient.clear();
    authTestState.isAdmin = false;
    authTestState.isOwner = true;
    billDetailOverrideForTest = approvedMaterial;
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-82"));
    expect(await screen.findByTestId("button-void-bill")).toBeTruthy();
    expect(screen.queryByTestId("button-edit-bill")).toBeNull();
    expect(screen.getByTestId("button-reopen-bill")).toBeTruthy();
    expect(screen.getByTestId("button-bill-history")).toBeTruthy();
  });

  it("uses the Edit feature tick for bill changes while keeping audit content out of non-owner views", async () => {
    authTestState.isAdmin = false;
    authTestState.isOwner = false;
    const draftMaterial = {
      ...itemizedEquipmentBill,
      billType: "material",
      status: "draft",
      isCancelled: false,
      hireStatements: [],
    };
    billDetailOverrideForTest = draftMaterial;
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-82"));
    expect(await screen.findByTestId("button-edit-bill")).toBeTruthy();
    expect(screen.queryByTestId("button-bill-history")).toBeNull();
    expect(screen.queryByTestId("vendor-bill-audit-summary")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("/api/audit-logs"))).toBe(false);

    cleanup();
    queryClient.clear();
    billDetailOverrideForTest = {
      ...draftMaterial,
      status: "approved",
      verifiedBy: "Site Verifier",
      verifiedAt: "2026-10-01 08:00:00",
      approvedBy: "Site Approver",
      approvedAt: "2026-10-01 09:00:00",
    };
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-82"));
    expect(await screen.findByTestId("badge-bill-status")).toBeTruthy();
    expect(screen.queryByTestId("button-edit-bill")).toBeNull();
    expect(screen.queryByTestId("button-bill-history")).toBeNull();
    expect(screen.queryByTestId("vendor-bill-audit-summary")).toBeNull();
    const statusSteps = screen.getByTestId("status-steps").textContent || "";
    expect(statusSteps).toContain("Site Verifier");
    expect(statusSteps).toContain("Site Approver");
    expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes("/api/audit-logs"))).toBe(false);
  });

  it("marks a deleted hire rate card while keeping the saved bill rates intact", async () => {
    const draftWithDeletedCard = {
      ...historicalBill,
      hireStatements: historicalBill.hireStatements.map(statement => ({
        ...statement,
        billingBasis: "daily",
        rate: 100,
        calculationSnapshot: {
          ...statement.calculationSnapshot,
          billingIntegration: "vb10_automatic",
          terms: { ...statement.calculationSnapshot.terms, billingBasis: "daily", rate: 100, rateCardId: 999 },
        },
      })),
    };
    billDetailOverrideForTest = draftWithDeletedCard;
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    fireEvent.click(await screen.findByTestId("button-edit-bill"));

    expect((await screen.findByTestId("text-deleted-hire-rate-card-81")).textContent)
      .toBe("Card deleted — rates kept in this bill");
    expect(vendorBillWrites).toHaveLength(0);
  });

  it("filters to paid bills with missing recorded amounts and labels the missing amount", async () => {
    authTestState.isOwner = true;
    const missingAmountBill = {
      ...historicalBill,
      status: "paid",
      amountPaid: null,
      netPayableAmount: 90000,
      hireStatements: [],
    };
    billListOverrideForTest = [missingAmountBill];
    billDetailOverrideForTest = missingAmountBill;
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("filter-paid-amount-missing"));
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    expect((await screen.findByTestId("text-paid-amount-not-recorded")).textContent).toBe("Paid amount not recorded");
    expect(screen.getByTestId("button-record-vb-missing-paid-amount")).toBeTruthy();
  });

  it("marks both list bills that match the possible-double warning rule", async () => {
    billListOverrideForTest = [
      { ...itemizedEquipmentBill, id: 82, vendorId: 83, status: "draft", billNo: "VB-0082", billDate: "2026-09-15", totalAmount: 5000 },
      { ...itemizedEquipmentBill, id: 83, vendorId: 83, status: "verified", billNo: "VB-0083", billDate: "2026-09-22", totalAmount: 5000 },
    ];
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    expect(await screen.findByTestId("badge-possible-double-82")).toBeTruthy();
    expect(screen.getByTestId("badge-possible-double-83")).toBeTruthy();
  });

  it("asks before saving a possible double bill and Cancel leaves it unsaved", async () => {
    billDetailOverrideForTest = { ...itemizedEquipmentBill, status: "draft" };
    possibleDoubleMatchesForTest = [{
      id: 90, billNo: "HLC/VB/2026/0090", billDate: "2026-09-30", totalAmount: 200, reason: "amount_and_date",
    }];
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-82"));
    fireEvent.click(await screen.findByTestId("button-edit-bill"));
    fireEvent.change(await screen.findByTestId("input-bill-date"), { target: { value: "2026-10-01" } });
    fireEvent.click(screen.getByTestId("button-save-bill"));
    expect(await screen.findByTestId("dialog-possible-double-bill")).toBeTruthy();
    expect(screen.getByTestId("text-possible-double-warning").textContent).toContain("HLC/VB/2026/0090");
    expect(vendorBillWrites).toHaveLength(0);
    fireEvent.click(screen.getByTestId("button-cancel-possible-double-save"));
    expect(vendorBillWrites).toHaveLength(0);
  });

  it("lets the Owner reopen an approved bill as draft with a reason", async () => {
    authTestState.isOwner = true;
    billDetailOverrideForTest = { ...itemizedEquipmentBill, status: "approved", amountPaid: 150 };
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-82"));
    fireEvent.click(await screen.findByTestId("button-reopen-bill"));
    fireEvent.change(await screen.findByTestId("input-reopen-bill-reason"), { target: { value: "Review invoice" } });
    fireEvent.click(screen.getByTestId("button-confirm-reopen-bill"));
    await waitFor(() => expect(vendorBillWrites.some(write => write.method === "PATCH")).toBe(true));
    expect(vendorBillWrites.find(write => write.method === "PATCH")?.body).toEqual({
      status: "draft", reason: "Review invoice",
    });
  });

  it("offers the separate date action for an approved bill and sends only the new date plus an optional reason", async () => {
    billDetailOverrideForTest = {
      ...historicalBill,
      billNo: "HLC/VB/2026/0055",
      status: "approved",
      billDate: "2026-10-09",
      hireStatements: historicalBill.hireStatements.map(statement => ({ ...statement, status: "approved" })),
    };
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    fireEvent.click(await screen.findByTestId("button-change-bill-date"));
    expect((await screen.findByTestId("input-bill-accounting-date") as HTMLInputElement).value).toBe("2026-10-09");
    expect(screen.getByText("Changes the accounting date only. Amounts, line items and status are unchanged. This is the date Tally orders the vendor's ledger by.")).toBeTruthy();
    fireEvent.change(screen.getByTestId("input-bill-accounting-date"), { target: { value: "2026-08-31" } });
    fireEvent.change(screen.getByTestId("input-bill-date-reason"), { target: { value: "Correcting ledger order" } });
    fireEvent.click(screen.getByTestId("button-save-bill-date"));
    await waitFor(() => expect(vendorBillWrites.some(write => write.method === "PATCH")).toBe(true));
    expect(vendorBillWrites.find(write => write.method === "PATCH")?.body).toEqual({
      billDate: "2026-08-31",
      reason: "Correcting ledger order",
    });
  });

  it("shows every paid status event with proper-cased actors and omits missing evidence placeholders", async () => {
    billDetailOverrideForTest = {
      ...historicalBill,
      status: "paid",
      createdAt: "2026-08-01T06:30:00.000Z",
      authorName: "ORIGINAL AUTHOR",
      verifiedAt: "2026-08-02 08:15:00",
      verifiedBy: "SITE VERIFIER",
      approvedAt: "2026-08-03 09:45:00",
      approvedBy: "SITE APPROVER",
      paidAt: "2026-08-04 10:20:00",
      paymentRecordedBy: "CASHIER",
    };
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    const statusSteps = await screen.findByTestId("status-steps");
    for (const text of ["draft", "verified", "approved", "paid", "Original Author", "Site Verifier", "Site Approver", "Cashier",
      "01-Aug-26 06:30", "02-Aug-26 08:15", "03-Aug-26 09:45", "04-Aug-26 10:20"]) {
      expect(statusSteps.textContent).toContain(text);
    }

    cleanup();
    queryClient.clear();
    billDetailOverrideForTest = {
      ...historicalBill,
      status: "paid",
      createdAt: null,
      authorName: null,
      verifiedAt: "2026-08-02",
      verifiedBy: null,
      approvedAt: null,
      approvedBy: null,
      paidAt: "2026-08-04",
      paymentRecordedBy: null,
    };
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    const missingEvidenceSteps = await screen.findByTestId("status-steps");
    expect(missingEvidenceSteps.textContent).not.toMatch(/not recorded/i);
    expect(missingEvidenceSteps.textContent).toContain("02-Aug-26");
    expect(missingEvidenceSteps.textContent).toContain("04-Aug-26");
    expect(screen.queryByTestId("status-step-meta-draft")).toBeNull();
    expect(screen.queryByTestId("status-step-meta-verified")).toBeTruthy();
    expect(screen.queryByTestId("status-step-meta-approved")).toBeNull();
    expect(screen.queryByTestId("status-step-meta-paid")).toBeTruthy();
  });

  it("shows only the raiser on a draft and renders linked Vendor Master details only when populated", async () => {
    billDetailOverrideForTest = {
      ...historicalBill,
      status: "draft",
      createdAt: "2026-08-01T06:30:00.000Z",
      authorName: "SUNIL KUMAR",
      vendorId: 501,
      vendorMasterDetails: {
        name: "HISTORICAL HIRE",
        businessName: "HISTORICAL HIRE EQUIPMENT",
        address: "17 ROAD, JAIPUR",
        gstNumber: "08ABCDE1234F1Z5",
        contactPersonName: "RAJESH SHARMA",
        contactPhone: "9876543210",
        panNumber: "ABCDE1234F",
        bankAccountName: "HISTORICAL HIRE",
        bankName: "STATE BANK",
        bankAccountNumber: "1234567890",
        bankIfsc: "SBIN0000123",
      },
    };
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    const statusSteps = await screen.findByTestId("status-steps");
    expect(statusSteps.textContent).toContain("Sunil Kumar");
    expect(statusSteps.textContent).toContain("01-Aug-26 06:30");
    expect(statusSteps.textContent).not.toMatch(/not recorded/i);
    expect(screen.queryByTestId("status-step-meta-verified")).toBeNull();
    expect(screen.queryByTestId("status-step-meta-approved")).toBeNull();
    expect(screen.queryByTestId("status-step-meta-paid")).toBeNull();

    const topDetails = screen.getByTestId("vendor-master-top-details");
    for (const value of ["HISTORICAL HIRE EQUIPMENT", "17 ROAD, JAIPUR", "08ABCDE1234F1Z5", "Rajesh Sharma", "9876543210"]) {
      expect(topDetails.textContent).toContain(value);
    }
    const bottomDetails = screen.getByTestId("vendor-master-bottom-details");
    for (const value of ["ABCDE1234F", "HISTORICAL HIRE", "STATE BANK", "1234567890", "SBIN0000123"]) {
      expect(bottomDetails.textContent).toContain(value);
    }

    cleanup();
    queryClient.clear();
    billDetailOverrideForTest = { ...historicalBill, status: "draft", vendorId: 502, vendorMasterDetails: { name: "ONLY NAME" } };
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    expect((await screen.findByTestId("text-vendor-name")).textContent).toBe("HISTORICAL HIRE");
    expect(screen.queryByTestId("vendor-master-top-details")).toBeNull();
    expect(screen.queryByTestId("vendor-master-bottom-details")).toBeNull();
  });

  it("confirms a verified edit before writes, keeps cancel inert, and saves drafts without confirmation", async () => {
    billDetailOverrideForTest = {
      ...itemizedEquipmentBill,
      billNo: "HLC/VB/2026/CONFIRM01",
      billType: "material",
      status: "verified",
    };
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-82"));
    fireEvent.click(await screen.findByTestId("button-edit-bill"));
    fireEvent.change(await screen.findByTestId("input-bill-date"), { target: { value: "2026-10-02" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByTestId("button-save-bill"));
    const wording = "Bill HLC/VB/2026/CONFIRM01 is currently verified. Saving this edit will return it to draft, require it to be verified and approved again, and remove it from Payable now until it is approved again. Continue?";
    expect(confirm).toHaveBeenCalledWith(wording);
    expect(vendorBillWrites).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalledWith("/api/vendor-rate-cards/bulk-upsert", expect.anything());

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByTestId("button-save-bill"));
    await waitFor(() => expect(vendorBillWrites.some(write => write.method === "PUT")).toBe(true));
    expect(vendorBillWrites.find(write => write.method === "PUT")?.body.billDate).toBe("2026-10-02");
    expect(fetch).not.toHaveBeenCalledWith("/api/vendor-rate-cards/bulk-upsert", expect.anything());
    confirm.mockRestore();

    cleanup();
    queryClient.clear();
    billDetailOverrideForTest = {
      ...itemizedEquipmentBill,
      billNo: "HLC/VB/2026/DRAFT01",
      billType: "material",
      status: "draft",
    };
    vendorBillWrites = [];
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-82"));
    fireEvent.click(await screen.findByTestId("button-edit-bill"));
    fireEvent.change(await screen.findByTestId("input-bill-date"), { target: { value: "2026-10-03" } });
    const draftConfirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByTestId("button-save-bill"));
    await waitFor(() => expect(vendorBillWrites.some(write => write.method === "PUT")).toBe(true));
    expect(draftConfirm).not.toHaveBeenCalled();
    draftConfirm.mockRestore();
  });

  it("shows a recorded draft author and omits an unrecorded author", async () => {
    billDetailOverrideForTest = {
      ...historicalBill,
      createdAt: "2026-09-01T08:30:00.000Z",
      authorName: "Original Raiser",
    };
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    const statusSteps = await screen.findByTestId("status-steps");
    expect(statusSteps.textContent).toContain("Original Raiser");
    expect(statusSteps.textContent).toMatch(/01-Sep-26/);

    cleanup();
    queryClient.clear();
    billDetailOverrideForTest = { ...historicalBill, authorName: null };
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    expect((await screen.findByTestId("status-steps")).textContent).not.toMatch(/author not recorded|not recorded/i);
  });

  it("Test A: discovers a vendor through the generic activity endpoint and pulls equipment items", async () => {
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("button-new-bill"));
    fireEvent.change(screen.getByTestId("input-period-from"), { target: { value: "2026-09-01" } });
    fireEvent.change(screen.getByTestId("input-period-to"), { target: { value: "2026-09-30" } });
    await waitFor(() => expect((screen.getByTestId("button-show-vendors") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("button-show-vendors"));
    expect(await screen.findByText("ABC EQUIPMENT")).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/vendor-bills/discover-vendors"));
    fireEvent.click(screen.getByTestId("button-select-vendor-ABC EQUIPMENT"));
    const pull = await screen.findByTestId("button-auto-populate");
    expect(pull.textContent).toContain("PULL ALL 1 ITEM");
    fireEvent.click(pull);
    expect(await screen.findByText(/ABC ROLLER · HOURLY HIRE/i)).toBeTruthy();
    expect(screen.queryByTestId("button-exclude-already-billed")).toBeNull();
    expect(screen.queryByTestId("equipment-hire-straight-form")).toBeNull();
    expect(screen.queryByTestId("button-add-hire-81")).toBeNull();
  });

  it("Test B: keeps equipment GST/TDS in the shared per-category adjustments", async () => {
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("button-new-bill"));
    fireEvent.change(screen.getByTestId("input-period-from"), { target: { value: "2026-09-01" } });
    fireEvent.change(screen.getByTestId("input-period-to"), { target: { value: "2026-09-30" } });
    fireEvent.click(await screen.findByTestId("button-show-vendors"));
    fireEvent.click(await screen.findByTestId("button-select-vendor-ABC EQUIPMENT"));
    fireEvent.click(await screen.findByTestId("button-auto-populate"));
    await screen.findByText(/ABC ROLLER · HOURLY HIRE/i);
    const qtyInputs = screen.getAllByTestId(/input-item-qty-/);
    const rateInputs = screen.getAllByTestId(/input-item-rate-/);
    fireEvent.change(qtyInputs[qtyInputs.length - 1], { target: { value: "2" } });
    fireEvent.change(rateInputs[rateInputs.length - 1], { target: { value: "100" } });
    const gst = await screen.findByTestId("input-gst-equipment-rate");
    fireEvent.change(gst, { target: { value: "18" } });
    fireEvent.change(screen.getByTestId("input-tds-rate"), { target: { value: "2" } });
    expect(screen.getByText("GST ON EQUIPMENT")).toBeTruthy();
    expect(screen.getByTestId("text-gst-equipment-amount").textContent).toContain("Rs.");
    expect(screen.getByTestId("text-net-total").textContent).toContain("NET TOTAL");
  });

  it("Test B mixed: applies GST to each present category subtotal and posts the item subtotal", async () => {
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("button-new-bill"));
    fireEvent.change(screen.getByTestId("input-period-from"), { target: { value: "2026-09-01" } });
    fireEvent.change(screen.getByTestId("input-period-to"), { target: { value: "2026-09-30" } });
    fireEvent.click(await screen.findByTestId("button-show-vendors"));
    fireEvent.click(await screen.findByTestId("button-select-vendor-ABC EQUIPMENT"));
    fireEvent.click(await screen.findByTestId("button-auto-populate"));
    await screen.findByText(/ABC ROLLER · HOURLY HIRE/i);
    fireEvent.click(screen.getByTestId("button-add-item"));

    fireEvent.click(screen.getByTestId("select-item-category-1"));
    fireEvent.click(await screen.findByText("MATL"));
    fireEvent.change(screen.getByTestId("input-item-desc-1"), { target: { value: "STONE MATERIAL" } });
    fireEvent.change(screen.getByTestId("input-item-qty-1"), { target: { value: "3" } });
    fireEvent.change(screen.getByTestId("input-item-rate-1"), { target: { value: "100" } });
    fireEvent.change(screen.getByTestId("input-gst-equipment-rate"), { target: { value: "18" } });
    fireEvent.change(screen.getByTestId("input-gst-material-rate"), { target: { value: "5" } });

    expect(screen.getByText("On Rs. 200.00")).toBeTruthy();
    expect(screen.getByText("On Rs. 300.00")).toBeTruthy();
    expect(screen.getByTestId("text-gst-equipment-amount").textContent).toContain("Rs. 36.00");
    expect(screen.getByTestId("text-gst-material-amount").textContent).toContain("Rs. 15.00");
    fireEvent.click(screen.getByTestId("select-bill-site"));
    fireEvent.click(await screen.findByText("ALL SITES"));
    fireEvent.click(screen.getByTestId("button-save-bill"));
    await waitFor(() => expect(vendorBillWrites.some(write => write.method === "POST")).toBe(true));
    const payload = vendorBillWrites.find(write => write.method === "POST")!.body;
    expect(payload.totalAmount).toBe(500);
    expect(payload.gstRateEquipment).toBe(18);
    expect(payload.gstRateMaterial).toBe(5);
    expect(payload.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: "equipment", amount: 200 }),
      expect.objectContaining({ category: "material", amount: 300 }),
    ]));
  });

  it("Test C: allows a manual monthly equipment line without hire-term discovery", async () => {
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("button-new-bill"));
    expect(screen.getByTestId("button-add-item")).toBeTruthy();
    fireEvent.click(screen.getByTestId("button-add-item"));
    const descriptions = screen.getAllByTestId(/input-item-desc-/);
    fireEvent.change(descriptions[descriptions.length - 1], { target: { value: "MONTHLY EQUIPMENT HIRE" } });
    const qtyInputs = screen.getAllByTestId(/input-item-qty-/);
    const rateInputs = screen.getAllByTestId(/input-item-rate-/);
    const qty = qtyInputs[qtyInputs.length - 1];
    const rate = rateInputs[rateInputs.length - 1];
    fireEvent.change(qty, { target: { value: "1" } });
    fireEvent.change(rate, { target: { value: "90000" } });
    expect((descriptions[descriptions.length - 1] as HTMLInputElement).value).toBe("MONTHLY EQUIPMENT HIRE");
    expect(screen.queryByTestId("button-auto-populate")).toBeNull();
  });

  it("keeps the historical hire details near the header and saved activity readable when edited", async () => {
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    expect(await screen.findByTestId("equipment-hire-header-details")).toBeTruthy();
    expect(screen.getByText(/Detailed activity/)).toBeTruthy();
    expect(screen.queryByTestId("saved-hire-items-table")).toBeNull();
    expect(screen.getByText(/Monthly billing summary/)).toBeTruthy();
    expect(screen.queryByText(/EQUIPMENT HIRE CALCULATION SNAPSHOT/)).toBeNull();
    fireEvent.click(screen.getByTestId("button-edit-bill"));
    expect(await screen.findByTestId("equipment-hire-straight-form")).toBeTruthy();
    expect(screen.getByTestId("equipment-hire-straight-form").textContent).toContain("Master terms");
    expect(screen.queryByTestId("button-add-item")).toBeNull();
    expect(screen.queryByTestId("button-auto-populate")).toBeNull();
    expect(screen.queryByTestId("button-clear-equipment-hire")).toBeNull();
  });

  it("shows nonmonthly saved hire as paired vehicle/day rows and keeps print aligned", async () => {
    const savedBill = {
      id: 3069, billDate: "2026-09-30", billNo: "HLC/VB/2026/0069",
      billType: "equipment", vendorName: "Gangaram Narsimulu",
      periodFrom: "2026-09-18", periodTo: "2026-09-19", status: "approved",
      totalAmount: 25339.33, netPayableAmount: 24832.54, tdsRate: 2,
      items: [
        {
          id: 1, date: "2026-09-18", category: "equipment",
          hireStatementId: 30691, hireTermsSnapshot: { terms: { billingBasis: "daily" } },
          description: "HIRE - saved text must not be used · 0 trips",
          qty: 1, unit: "DAYS", rate: 5000, amount: 5000, tripCount: 0,
          source: "hire_statement", equipmentId: 601, siteName: "SITE: HLC",
        },
        {
          id: 2, date: "2026-09-18", category: "equipment",
          description: "Diesel reimbursement · 102.5 km ÷ 2.5 km/L",
          qty: 41, unit: "L", rate: 104.61, amount: 4289.01,
          source: "auto:hire_hsd_reimbursement:group-18a:2026-09-18", equipmentId: 601, siteName: "SITE: HLC",
        },
        {
          id: 3, date: "2026-09-18", category: "equipment",
          hireStatementId: 30693, hireTermsSnapshot: { terms: { billingBasis: "daily" } },
          description: "HIRE - another stored description",
          qty: 1, unit: "DAYS", rate: 5000, amount: 5000, tripCount: 0,
          source: "hire_statement", equipmentId: 602, siteName: "SITE: HLC",
        },
        {
          id: 4, date: "2026-09-18", category: "equipment",
          description: "Diesel reimbursement · 102.5 km ÷ 2.5 km/L",
          qty: 41, unit: "L", rate: 104.61, amount: 4289.01,
          source: "auto:hire_hsd_reimbursement:group-18b:2026-09-18", equipmentId: 602, siteName: "SITE: HLC",
        },
        {
          id: 5, date: "2026-09-19", category: "equipment",
          hireStatementId: 30692, hireTermsSnapshot: { terms: { billingBasis: "daily" } },
          description: "HIRE - saved text is ignored too",
          qty: 1, unit: "DAYS", rate: 5000, amount: 5000, tripCount: 8,
          source: "hire_statement", equipmentId: 601, siteName: "SITE: HLC",
        },
        {
          id: 6, date: "2026-09-19", category: "equipment",
          description: "Diesel reimbursement · 44.03 km ÷ 2.5 km/L",
          qty: 17.61, unit: "L", rate: 100, amount: 1761.31,
          source: "auto:hire_hsd_reimbursement:group-19:2026-09-19", equipmentId: 601, siteName: "SITE: HLC",
        },
        {
          id: 7, date: "2026-09-19", category: "equipment",
          hireStatementId: 30694, hireTermsSnapshot: { terms: { billingBasis: "daily" } },
          description: "HIRE - zero trip text · 0 trips",
          qty: 0, unit: "DAYS", rate: 0, amount: 0, tripCount: 0,
          source: "auto:hire_group:30694:2026-09-19", equipmentId: 603, siteName: "SITE: HLC",
        },
      ],
      hireStatements: [
        {
          id: 30691, equipmentId: 601, equipmentName: "TIPPER 601", registrationNumber: "TS09AB 1001",
          equipmentType: "Tipper", vendorName: "Gangaram Narsimulu",
          periodFrom: "2026-09-18", periodTo: "2026-09-18", billingBasis: "daily", rate: 5000,
          grossAmount: 5000, status: "approved",
          recordedTripsByDate: { "2026-09-18": 9 },
          calculationSnapshot: {
            terms: { billingBasis: "daily", rate: 5000, dieselResponsibility: "hlc", consumptionNorm: 2.5 },
            tripDecisions: [{ date: "2026-09-18", acceptedTrips: 0, selected: true }],
          },
        },
        {
          id: 30692, equipmentId: 601, equipmentName: "TIPPER 601", registrationNumber: "TS09AB 1001",
          equipmentType: "Tipper", vendorName: "Gangaram Narsimulu",
          periodFrom: "2026-09-19", periodTo: "2026-09-19", billingBasis: "daily", rate: 5000,
          grossAmount: 5000, status: "approved",
          recordedTripsByDate: { "2026-09-19": 99 },
          calculationSnapshot: {
            terms: { billingBasis: "daily", rate: 5000, dieselResponsibility: "hlc", consumptionNorm: 2.5 },
            tripDecisions: [
              { date: "2026-09-19", acceptedTrips: 8, selected: true },
              { date: "2026-09-19", acceptedTrips: 4, selected: false },
            ],
          },
        },
        {
          id: 30693, equipmentId: 602, equipmentName: "TIPPER 602", registrationNumber: "TS09AB 1002",
          equipmentType: "Tipper", vendorName: "Gangaram Narsimulu",
          periodFrom: "2026-09-18", periodTo: "2026-09-18", billingBasis: "daily", rate: 5000,
          grossAmount: 5000, status: "approved",
          recordedTripsByDate: { "2026-09-18": 99 },
          calculationSnapshot: {
            terms: { billingBasis: "daily", rate: 5000, dieselResponsibility: "hlc", consumptionNorm: 2.5 },
            tripDecisions: [{ date: "2026-09-18", acceptedTrips: 8, selected: true }],
          },
        },
        {
          id: 30694, equipmentId: 603, equipmentName: "TIPPER 603", registrationNumber: "TS09AB 1003",
          equipmentType: "Tipper", vendorName: "Gangaram Narsimulu",
          periodFrom: "2026-09-19", periodTo: "2026-09-19", billingBasis: "daily", rate: 0,
          grossAmount: 0, status: "approved",
          calculationSnapshot: {
            terms: { billingBasis: "daily", rate: 0, dieselResponsibility: "hlc", consumptionNorm: 2.5 },
            tripDecisions: [{ date: "2026-09-19", acceptedTrips: 0, selected: true }],
          },
        },
      ],
    };
    billDetailOverrideForTest = savedBill;
    billListOverrideForTest = [savedBill];

    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-3069"));
    expect(await screen.findByTestId("saved-hire-items-table")).toBeTruthy();
    expect(screen.queryByTestId("equipment-hire-header-details")).toBeNull();
    expect(screen.queryByText(/Monthly billing summary/)).toBeNull();
    expect(screen.queryByText(/Detailed activity/)).toBeNull();
    expect(screen.getByTestId("text-bill-type").textContent).toBe("Equipment hire");
    expect(screen.queryByTestId("saved-hire-detail-disclosure")).toBeNull();
    expect(screen.queryByTestId("vendor-bill-audit-summary")).toBeNull();
    expect(screen.queryByTestId("saved-hire-annexure-export")).toBeNull();
    expect(screen.queryByText("Export annexure")).toBeNull();
    expect(screen.queryByTestId("button-export-equipment-hire-pdf")).toBeNull();

    const table = screen.getByTestId("saved-hire-items-table");
    expect(table.style.minWidth).toBe("");
    expect(table.className).toContain("table-fixed");
    expect(table.textContent).toContain("18-SEP-2026 · 2 items");
    expect(table.textContent).toContain("19-SEP-2026 · 2 items");
    expect(Array.from(table.querySelectorAll("th")).map(cell => cell.textContent?.trim())).toEqual([
      "#", "Date", "Site", "Description", "Qty", "Unit", "Rate ₹", "Hire ₹", "Diesel ₹", "Total ₹",
    ]);
    expect(table.textContent).toContain("Daily hire · 9 trips");
    expect(table.textContent).toContain("Daily hire · 8 trips");
    expect(table.textContent).toContain("Tipper | TS09AB 1001 | Hired — Gangaram Narsimulu · Daily hire · 9 trips");
    expect(table.textContent).not.toContain("0 trips");
    expect(table.textContent).not.toContain("TS09AB 1003 | Hired — Gangaram Narsimulu · Daily hire · 0 trips");
    expect(table.textContent).not.toContain("HIRE - saved text");
    expect(screen.getByTestId("saved-hire-subtotal-2026-09-18").textContent).toContain("10,000.00");
    expect(screen.getByTestId("saved-hire-subtotal-2026-09-18").textContent).toContain("8,578.02");
    expect(screen.getByTestId("saved-hire-subtotal-2026-09-19").textContent).toContain("1,761.31");
    expect(screen.getByTestId("saved-hire-total-hire").textContent).toContain("15,000.00");
    expect(screen.getByTestId("saved-hire-total-diesel").textContent).toContain("10,339.33");
    expect(screen.getByTestId("saved-hire-total-row").textContent).toContain("Gross");
    expect(screen.getByTestId("saved-hire-total-row").textContent).toContain("25,339.33");
    expect(table.querySelector('[data-testid="saved-hire-diesel-0"]')?.textContent).toContain("9,289.01"); // pair total is shown on its diesel row
    expect(table.textContent).toContain("IT TDS");
    expect(table.textContent).toContain("506.79");
    expect(table.textContent).toContain("NET PAYABLE");
    expect(table.textContent).toContain("24,832.54");
    const adjustmentHeading = screen.getByTestId("saved-hire-adjustments-heading");
    const grossRow = screen.getByTestId("saved-hire-total-row");
    expect(grossRow.compareDocumentPosition(adjustmentHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(adjustmentHeading.closest("table")).toBe(table);
    expect(document.querySelectorAll('[data-testid^="saved-hire-adjustment-tds-"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid^="saved-hire-adjustment-net-"]')).toHaveLength(1);
    expect(document.querySelector('[data-testid^="saved-hire-adjustment-tds-"] td[colspan="9"]')).toBeTruthy();
    expect(document.querySelector('[data-testid^="saved-hire-adjustment-tds-"] td:last-child')?.textContent).toContain("− Rs. 506.79");

    fireEvent.click(screen.getByTestId("button-print"));
    await waitFor(() => {
      const printed = document.querySelector("iframe")?.getAttribute("srcdoc") || "";
      const printDoc = new DOMParser().parseFromString(printed, "text/html");
      const printTables = printDoc.querySelectorAll("table");
      expect(Array.from(printTables[0].querySelectorAll("th")).map(cell => cell.textContent?.trim())).toEqual([
        "#", "Date", "Site", "Description", "Qty", "Unit", "Rate ₹", "Hire ₹", "Diesel ₹", "Total ₹",
      ]);
      expect(printTables[0].textContent).toContain("Gross");
      expect(printTables[0].textContent).not.toContain("IT TDS");
      expect(printTables[0].textContent).not.toContain("NET TOTAL");
      expect(printTables[1].textContent).toContain("IT TDS @ 2%");
      expect(printTables[1].textContent).toContain("NET TOTAL");
      expect((printed.match(/IT TDS @ 2%/g) || [])).toHaveLength(1);
      expect(printed).toContain("18-SEP-2026 · 2 items");
      expect(printed).toContain("10,339.33");
      expect(printed).toContain("Tipper | TS09AB 1001 | Hired — Gangaram Narsimulu · Daily hire · 9 trips");
    });

    let exportedPdf: Blob | null = null;
    const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: (blob: Blob) => { exportedPdf = blob; return "blob:hire-bill-test"; },
    });
    try {
      fireEvent.click(screen.getByTestId("button-export-whole-bill-pdf-footer"));
      await waitFor(() => expect(exportedPdf).toBeTruthy());
      const pdfText = await exportedPdf!.text();
      expect(pdfText).toContain("Tipper | TS09AB 1001 | Hired");
      expect(pdfText).toContain("Daily hire");
      expect(pdfText).toContain("Gross");
    } finally {
      if (originalCreateObjectURL) Object.defineProperty(URL, "createObjectURL", originalCreateObjectURL);
      else delete (URL as any).createObjectURL;
    }
  });

  it("continues to recognize legacy auto hire-group rows", async () => {
    const savedBill = {
      id: 3070, billDate: "2026-09-30", billNo: "VB-LEGACY-HIRE",
      billType: "equipment", vendorName: "ABC EQUIPMENT",
      periodFrom: "2026-09-18", periodTo: "2026-09-18", status: "approved",
      totalAmount: 5000,
      items: [{
        id: 1, date: "2026-09-18", category: "equipment",
        description: "Tipper | TS09AB 1001 | Hired — ABC Equipment · Daily hire",
        qty: 1, unit: "DAYS", rate: 5000, amount: 5000,
        source: "auto:hire_group:legacy-group:activity", equipmentId: 601, siteName: "SITE: HLC",
      }],
      hireStatements: [],
    };
    billDetailOverrideForTest = savedBill;
    billListOverrideForTest = [savedBill];
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-3070"));
    expect(await screen.findByTestId("saved-hire-items-table")).toBeTruthy();
    expect(screen.getByTestId("saved-hire-items-table").textContent).toContain("Tipper | TS09AB 1001");
  });

  it("recognizes saved nonmonthly hire diesel-only bills", async () => {
    const savedBill = {
      id: 3071, billDate: "2026-09-30", billNo: "VB-HIRE-DIESEL",
      billType: "equipment", vendorName: "ABC EQUIPMENT",
      periodFrom: "2026-09-18", periodTo: "2026-09-18", status: "approved",
      totalAmount: 120,
      items: [{
        id: 1, date: "2026-09-18", category: "equipment",
        description: "Diesel reimbursement", qty: 1, unit: "L", rate: 120, amount: 120,
        source: "auto:hire_hsd_reimbursement:group-91:2026-09-18", equipmentId: 601,
      }],
      hireStatements: [],
    };
    billDetailOverrideForTest = savedBill;
    billListOverrideForTest = [savedBill];
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-3071"));
    expect(await screen.findByTestId("saved-hire-items-table")).toBeTruthy();
  });

  it("shows saved bill type from line contents for material-only and mixed bills", async () => {
    const materialBill = {
      id: 1069, billNo: "VB-MATERIAL", billDate: "2026-09-30", billType: "equipment",
      vendorName: "MATERIAL SUPPLIER", periodFrom: "2026-09-01", periodTo: "2026-09-30",
      status: "verified", totalAmount: 300, items: [{
        id: 10691, date: "2026-09-15", category: "material", description: "Aggregate",
        qty: 3, unit: "MT", rate: 100, amount: 300,
      }], hireStatements: [],
    };
    billDetailOverrideForTest = materialBill;
    billListOverrideForTest = [materialBill];
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-1069"));
    expect(await screen.findByTestId("text-bill-type")).toHaveProperty("textContent", "Material supply");

    cleanup();
    queryClient.clear();
    const mixedBill = {
      ...materialBill, id: 1070, billNo: "VB-MIXED",
      items: [
        ...materialBill.items,
        { id: 10701, date: "2026-09-16", category: "transport", description: "Haulage", qty: 1, unit: "TRIP", rate: 200, amount: 200 },
      ],
    };
    billDetailOverrideForTest = mixedBill;
    billListOverrideForTest = [mixedBill];
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-1070"));
    expect(await screen.findByTestId("text-bill-type")).toHaveProperty("textContent", "Material supply + Transport");
  });

  it("uses the shared whole-bill PDF action for verified itemized equipment without hire statements", async () => {
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-82"));
    expect(await screen.findByTestId("button-export-whole-bill-pdf-footer")).toBeTruthy();
    expect(screen.queryByTestId("button-export-pdf")).toBeNull();
    expect(screen.queryByTestId("button-export-equipment-hire-pdf")).toBeNull();
  });

  it("preserves saved ordinary equipment evidence when an itemized edit switches to All", async () => {
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-82"));
    fireEvent.click(await screen.findByTestId("button-edit-bill"));
    expect(await screen.findByText(/ITEMIZED ROLLER · HOURLY HIRE/i)).toBeTruthy();
    fireEvent.click(screen.getByTestId("select-bill-type"));
    fireEvent.click(await screen.findByText("All Types (Combined)"));
    await waitFor(() => expect(screen.getByText(/ITEMIZED ROLLER · HOURLY HIRE/i)).toBeTruthy());
  });

  it("keeps persisted historical hire groups through period edits and PUT save", async () => {
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-81"));
    fireEvent.click(await screen.findByTestId("button-edit-bill"));
    const periodFrom = await screen.findByTestId("input-period-from");
    fireEvent.change(periodFrom, { target: { value: "2026-09-02" } });
    expect(screen.queryByTestId("button-add-item")).toBeNull();
    await waitFor(() => expect((screen.getByTestId("button-view-daily-activity") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("button-save-bill"));
    await waitFor(() => expect(vendorBillWrites.some(write => write.method === "PUT")).toBe(true));
    const payload = vendorBillWrites.find(write => write.method === "PUT")!.body;
    expect(payload.hireGroups).toEqual(expect.arrayContaining([
      expect.objectContaining({
        hireStatementId: 810,
        equipmentId: 81,
        periodFrom: "2026-09-02",
        periodTo: "2026-09-30",
      }),
    ]));
  });
});

describe("VB-13 fresh bill defaults and initial blank lifecycle", () => {
  it("A/B: defaults fresh bills to All Types, including after an explicit choice and reset", async () => {
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("button-new-bill"));
    expect(screen.getByTestId("select-bill-type").textContent).toBe("All Types (Combined)");

    fireEvent.click(screen.getByTestId("select-bill-type"));
    fireEvent.click(await screen.findByText("EQUIPMENT HIRE"));
    expect(screen.getByTestId("select-bill-type").textContent).toBe("EQUIPMENT HIRE");

    fireEvent.click(screen.getByTestId("button-cancel"));
    fireEvent.click(await screen.findByTestId("button-new-bill"));
    expect(screen.getByTestId("select-bill-type").textContent).toBe("All Types (Combined)");
  });

  it("C: removes the untouched seed after an equipment-only pull", async () => {
    await openFreshPullBill([vb11Items[0]]);
    fireEvent.click(screen.getByTestId("button-auto-populate"));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(1));
    expect(screen.queryByTestId("input-item-desc-0")).toBeNull();
  });

  it("D: removes the untouched seed after a material-only pull", async () => {
    await openFreshPullBill([vb11Items[3]]);
    fireEvent.click(screen.getByTestId("button-auto-populate"));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(1));
    expect(screen.queryByTestId("input-item-desc-0")).toBeNull();
  });

  it("E: removes the seed after each category in a mixed pull sequence", async () => {
    await openFreshPullBill(vb11Items.slice(0, 7));
    fireEvent.click(screen.getByTestId(vb11GroupIds.equipment));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(3));
    expect(screen.queryByTestId("input-item-desc-0")).toBeNull();

    fireEvent.click(screen.getByTestId(vb11GroupIds.soil));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(5));
    expect(screen.queryByTestId("input-item-desc-0")).toBeNull();

    fireEvent.click(screen.getByTestId(vb11GroupIds.transport));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(6));
    expect(screen.queryByTestId("input-item-desc-0")).toBeNull();
  });

  it("F: deliberate Add Item replaces only the untouched seed", async () => {
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("button-new-bill"));
    expect(screen.getAllByTestId(/input-item-desc-/)).toHaveLength(1);
    fireEvent.click(screen.getByTestId("button-add-item"));
    expect(screen.getAllByTestId(/input-item-desc-/)).toHaveLength(1);
  });

  it("preserves automatic monthly hire lines and amounts while retaining a user-owned row", async () => {
    autoItemsForTest = [];
    hireActivityRowsForTest = [{
      source: "equipment_default",
      equipmentId: 81,
      equipment: historicalEquipment,
    }];
    let releaseHireActivities!: (response: Response) => void;
    deferredHireActivities = new Promise<Response>(resolve => { releaseHireActivities = resolve; });

    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("button-new-bill"));
    fireEvent.change(screen.getByTestId("input-period-from"), { target: { value: "2026-09-01" } });
    fireEvent.change(screen.getByTestId("input-period-to"), { target: { value: "2026-09-30" } });
    fireEvent.click(await screen.findByTestId("button-show-vendors"));
    fireEvent.click(await screen.findByTestId("button-select-vendor-ABC EQUIPMENT"));

    const seededDescription = await screen.findByTestId("input-item-desc-0");
    fireEvent.change(seededDescription, { target: { value: "USER OWNED MONTHLY NOTE" } });
    fireEvent.change(screen.getByTestId("input-item-qty-0"), { target: { value: "1" } });
    fireEvent.change(screen.getByTestId("input-item-rate-0"), { target: { value: "100" } });
    releaseHireActivities(new Response(JSON.stringify(hireActivityRowsForTest)));

    await screen.findByTestId("monthly-hire-81");
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(1));
    expect(screen.getByDisplayValue("USER OWNED MONTHLY NOTE")).toBeTruthy();
    expect(screen.getByText(/HISTORICAL ROLLER .* MONTHLY HIRE/i)).toBeTruthy();
    expect(screen.getByTestId("text-item-date-1").textContent).toBe("01-SEP-2026");
    expect((screen.getByTestId("input-item-qty-1") as HTMLInputElement).value).toBe("1.00");
    expect((screen.getByTestId("input-item-rate-1") as HTMLInputElement).value).toBe("90000");
    expect(screen.getByTestId("text-item-amount-1").textContent).toBe("90,000.00");
    expect(screen.queryByTestId("button-pull-monthly-hire-81")).toBeNull();
    fireEvent.click(screen.getByTestId("select-bill-site"));
    fireEvent.click(await screen.findByText("ALL SITES"));
    fireEvent.click(screen.getByTestId("button-save-bill"));
    await waitFor(() => expect(vendorBillWrites.some(write => write.method === "POST")).toBe(true));
    const payload = vendorBillWrites.find(write => write.method === "POST")!.body;
    expect(payload.totalAmount).toBe(90100);
    expect(payload.items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        description: "HISTORICAL ROLLER · 01-SEP-2026–30-SEP-2026 · MONTHLY HIRE",
        qty: 1, unit: "MONTHS", rate: 90000, amount: 90000,
      }),
    ]));
    expect(payload.vendorHsdReimbursementDecisions).toBeUndefined();
  });

  it("adds dated vendor-filled diesel lines, trip details, edit/ignore/restore actions, and an annexure", async () => {
    const equipment = [
      { id: 91, name: "TIPPER 4983", registrationNumber: "TS15UF 4983" },
      { id: 92, name: "TIPPER 4984", registrationNumber: "TS15UF 4984" },
    ].map(row => ({
      ...row, equipmentType: "Tipper", ownership: "hired", vendorName: "G SANGANNA",
      ownerName: "Golla Sanganna",
      hireBillingBasis: "daily", hireRate: 5000, hireStartDate: "2026-09-01",
      hireDieselResponsibility: "vendor_hlc_norm", meterType: "odometer",
      dieselNormBasis: "per_km", kmPerLitre: 2.5,
    }));
    const days = [
      { date: "2026-09-17", runs: [22, 25], trips: [4, 2] },
      { date: "2026-09-18", runs: [25, 25], trips: [10, 10] },
      { date: "2026-09-19", runs: [25, 75], trips: [8, 9] },
    ];
    autoItemsForTest = days.flatMap(day => equipment.map((vehicle, index) => ({
      date: day.date, category: "equipment", description: `${vehicle.name} - DAILY HIRE`,
      qty: 1, unit: "DAYS", rate: 0, source: "auto", sourceId: `dpr_equipment:${vehicle.id}:${day.date}`,
      sourceType: "dpr_equipment", equipmentId: vehicle.id, siteName: "SITE: ALLADURG",
    })));
    hireActivityRowsForTest = [
      ...equipment.map(row => ({
        source: "equipment_default", sourceId: row.id, equipmentId: row.id,
        businessDate: "2026-09-01", equipment: row,
      })),
      ...days.flatMap((day, dayIndex) => equipment.flatMap((vehicle, vehicleIndex) => [
        {
          source: "dpr_log", sourceId: dayIndex * 10 + vehicleIndex + 1, equipmentId: vehicle.id,
          businessDate: day.date, equipmentName: vehicle.name, site: "ALLADURG",
          hoursOrKmRun: day.runs[vehicleIndex], expectedDiesel: day.runs[vehicleIndex] / 2.5,
          expectedDieselAvailable: true,
        },
        {
          source: "site_material_trip", sourceId: dayIndex * 10 + vehicleIndex + 101, equipmentId: vehicle.id,
          businessDate: day.date, equipmentName: vehicle.name, site: "ALLADURG",
          numberOfTrips: day.trips[vehicleIndex], status: "active",
        },
      ])),
      {
        source: "site_material_trip", sourceId: 999, equipmentId: 91, businessDate: "2026-09-17",
        equipmentName: "TIPPER 4983", site: "ALLADURG", numberOfTrips: 99, isDeleted: true,
      },
      { source: "diesel_rate", sourceId: 201, businessDate: "2026-09-16", date: "2026-09-16", rate: 104.61, qtyPurchased: 500 },
      { source: "diesel_rate", sourceId: 202, businessDate: "2026-09-18", date: "2026-09-18", rate: 190, qtyPurchased: 500 },
      { source: "diesel_rate", sourceId: 203, businessDate: "2026-09-19", date: "2026-09-19", rate: 186.7253, qtyPurchased: 500 },
    ];
    rateCardsForTest = [{
      id: 91, vendorName: "G SANGANNA", category: "equipment_hire",
      itemKey: "EQ_HIRE_TIPPER_DAILY", itemLabel: "Tipper · daily", unit: "DAYS", rate: 5000,
      hireBasis: "daily", hireDieselScope: "vendor_hlc_norm", hireDieselNorm: 2.5,
      hireDieselNormUnit: "km/L", hireOperatorBata: null,
    }];

    await openFreshPullBill(autoItemsForTest, "G SANGANNA");
    fireEvent.click(await screen.findByTestId("button-auto-populate"));
    await waitFor(() => {
      const descriptions = screen.getAllByTestId(/text-item-desc-/).map(node => node.textContent || "");
      expect(descriptions.filter(text => /hire/i.test(text)).length).toBe(6);
      expect(screen.getAllByTestId(/^hire-diesel-line-\d+-/)).toHaveLength(6);
    });
    fireEvent.click(screen.getByTestId("select-bill-site"));
    fireEvent.click(await screen.findByText("ALL SITES"));
    const descriptions = screen.getAllByTestId(/text-item-desc-/).map(node => node.textContent || "");
    expect(descriptions).toContain("Tipper | TS15UF 4983 | Hired — Golla Sanganna · Daily hire");
    const firstDieselRow = screen.getByTestId("hire-diesel-line-91-2026-09-17");
    expect((screen.getByTestId("input-diesel-qty-91-2026-09-17") as HTMLInputElement).value).toBe("8.80");
    expect((screen.getByTestId("input-diesel-rate-91-2026-09-17") as HTMLInputElement).value).toBe("104.61");
    expect(screen.getByTestId("text-diesel-amount-91-2026-09-17").textContent).toBe("920.57");
    expect(screen.getByTestId("text-total-amount").textContent).toContain("43,235.68");
    expect(screen.queryAllByTestId(/badge-form-site-/)).toHaveLength(0);
    expect(screen.queryByText(/diesel repaid/i)).toBeNull();

    const itemsTable = screen.getByTestId("bill-item-row-0").closest("table")!;
    expect(Array.from(itemsTable.querySelectorAll("thead tr:first-child th")).map(cell => cell.textContent?.trim()))
      .toEqual(["#", "Date", "Site", "Type", "Description", "Qty", "Unit", "Rate ₹", "Amount ₹", "Delete"]);
    expect(screen.getAllByTestId(/text-item-number-/).map(node => node.textContent)).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(Array.from(firstDieselRow.children).slice(0, 4).map(cell => cell.textContent?.trim())).toEqual(["", "", "", ""]);
    expect(firstDieselRow.querySelector('[data-testid="hire-diesel-line-unit"]')?.textContent).toBe("L");
    expect(firstDieselRow.textContent).toContain("Diesel reimbursement · 22 km ÷ 2.5 km/L");
    const groupHeader = Array.from(itemsTable.querySelectorAll("tr")).find(row =>
      row.textContent?.includes("17-SEP-2026") && row.textContent.includes("2 items"),
    );
    expect(groupHeader?.textContent).toContain("11,966.67");

    const modeDetails = screen.getByTestId("hire-mode-details-tipper-daily") as HTMLDetailsElement;
    expect(modeDetails.open).toBe(false);
    expect(screen.queryByText("Daily, hourly and trip hire details")).toBeNull();
    expect(screen.getAllByText(/Rate card terms used:/)).toHaveLength(1);
    expect(screen.queryAllByTestId(/hire-terms-/)).toHaveLength(0);
    expect(screen.getByTestId("hire-mode-terms-tipper-daily").textContent).toContain("Rate card terms used: daily hire ₹5,000.00");
    expect(screen.getAllByTestId("hire-mode-terms-tipper-daily")).toHaveLength(1);
    fireEvent.click(modeDetails.querySelector("summary")!);
    const tripCounts = days.map((day, index) =>
      (screen.getByTestId(`hire-detail-row-91-${day.date}`).children[2] as HTMLElement).textContent,
    );
    expect(tripCounts).toEqual(["4", "10", "8"]);
    expect(days.map(day => (screen.getByTestId(`hire-detail-row-92-${day.date}`).children[2] as HTMLElement).textContent))
      .toEqual(["2", "10", "9"]);
    expect(screen.getByTestId("select-daily-hire-decision-91-2026-09-17").textContent).toContain("Full day");

    fireEvent.click(screen.getByTestId("button-edit-diesel-usage-91-2026-09-17"));
    fireEvent.change(screen.getByTestId("input-diesel-usage-91-2026-09-17"), { target: { value: "25" } });
    fireEvent.click(screen.getByTestId("button-save-diesel-edit-91-2026-09-17"));
    expect(await screen.findByText("Enter a short reason.")).toBeTruthy();
    fireEvent.change(screen.getByTestId("input-diesel-edit-reason-91-2026-09-17"), { target: { value: "Verified odometer" } });
    fireEvent.click(screen.getByTestId("button-save-diesel-edit-91-2026-09-17"));
    await screen.findByText(/Edited from 22 km by Current user/);
    await waitFor(() => expect(screen.getByTestId("text-total-amount").textContent).toContain("43,361.21"));

    fireEvent.click(screen.getByTestId("button-delete-diesel-92-2026-09-17"));
    await waitFor(() => {
      expect(screen.getAllByTestId(/^hire-diesel-line-\d+-/)).toHaveLength(5);
      expect(screen.getByTestId("text-total-amount").textContent).toContain("42,315.11");
    });
    expect(screen.getByTestId("text-diesel-ignored-audit-92-2026-09-17").textContent).toContain("Ignored by Current user");
    fireEvent.click(screen.getByTestId("button-restore-diesel-92-2026-09-17"));
    await waitFor(() => {
      expect(screen.getAllByTestId(/^hire-diesel-line-\d+-/)).toHaveLength(6);
      expect(screen.getByTestId("text-total-amount").textContent).toContain("43,361.21");
    });
    expect(screen.getByTestId("text-diesel-restored-audit-92-2026-09-17").textContent).toContain("Restored by Current user");

    fireEvent.click(screen.getByTestId("button-export-hire-annexure-tipper-daily"));
    expect(pdfTestMocks.save).toHaveBeenCalledWith("Annexure Draft - G SANGANNA.pdf", expect.any(ArrayBuffer));
    expect((pdfTestMocks.save.mock.calls[0][1] as ArrayBuffer).byteLength).toBeGreaterThan(1000);

    vendorBillSaveErrorForTest = "HSD reimbursement for TS15UF 4983 on 2026-09-17: the line amount must match verified usage.";
    fireEvent.click(screen.getByTestId("button-save-bill"));
    const saveError = await screen.findByTestId("text-bill-save-error");
    expect(saveError.textContent).toBe(vendorBillSaveErrorForTest);
    const saveButton = screen.getByTestId("button-save-bill") as HTMLButtonElement;
    expect(saveButton.disabled).toBe(false);
    expect(saveButton.querySelector(".animate-spin")).toBeNull();
    expect(screen.getAllByTestId(/^hire-diesel-line-\d+-/)).toHaveLength(6);
    const failedPayload = vendorBillWrites.at(-1)?.body;
    expect(failedPayload.items).toHaveLength(12);
    expect(failedPayload.items.filter((item: any) => item.sourceType === "hire_hsd_reimbursement")).toHaveLength(6);
    expect(failedPayload.hireGroups).toHaveLength(6);
    expect(failedPayload.hireGroups.every((group: any) => String(group.id || "").startsWith("hire-pull-"))).toBe(true);
    expect(failedPayload.totalAmount).toBe(43361.21);
    expect(failedPayload.vendorHsdReimbursementDecisions).toHaveLength(6);
    expect(failedPayload.vendorHsdReimbursementDecisions.find((decision: any) =>
      decision.equipmentId === 91 && decision.date === "2026-09-17"))
      .toMatchObject({ decision: "edit", usage: 25, reason: "Verified odometer" });
    expect(failedPayload.vendorHsdReimbursementDecisions.find((decision: any) =>
      decision.equipmentId === 92 && decision.date === "2026-09-17"))
      .toMatchObject({ decision: "accept", restored: true });

    vendorBillSaveErrorForTest = null;
    fireEvent.click(screen.getByTestId("button-save-bill"));
    await waitFor(() => expect(vendorBillWrites.filter(write => write.method === "POST")).toHaveLength(2));
  });

  it("pulls daily hire into dated, site-labeled vehicle lines only for recorded activity", async () => {
    const equipment = [
      { id: 91, name: "TIPPER-91", registrationNumber: "TS15UF 4470" },
      { id: 92, name: "TIPPER-92", registrationNumber: "TS15UF 4471" },
      { id: 93, name: "TIPPER-93", registrationNumber: "TS15UF 4472" },
      { id: 94, name: "TIPPER-94", registrationNumber: "TS15UF 7763" },
    ].map(row => ({
      ...row, equipmentType: "Tipper", ownership: "hired", vendorName: "ABC EQUIPMENT",
      hireBillingBasis: "daily", hireRate: 5000, hireStartDate: "2026-09-01",
      hireDieselResponsibility: "vendor_hlc_norm", meterType: "hour_meter",
      consumptionNorm: 3.5, hireOperatorResponsibility: "vendor",
    }));
    const sourceRows = [
      { equipmentId: 91, date: "2026-09-18", sourceId: 181 },
      { equipmentId: 92, date: "2026-09-18", sourceId: 182 },
      { equipmentId: 93, date: "2026-09-19", sourceId: 193 },
    ];
    autoItemsForTest = sourceRows.map(({ equipmentId, date, sourceId }) => {
      const vehicle = equipment.find(row => row.id === equipmentId)!;
      return {
        date, category: "equipment", description: `${vehicle.name} - DAILY HIRE`,
        qty: 1, unit: "DAYS", rate: 0, source: "auto", sourceId: `dpr_equipment:${sourceId}`,
        sourceType: "dpr_equipment", equipmentId, siteName: "SITE: ALLADURG",
      };
    });
    autoItemsForTest.push(...sourceRows.map(({ equipmentId, date }, index) => ({
      date, category: "transport", description: "SOIL - TRANSPORT", qty: [9, 8, 9][index],
      unit: "TRIP", rate: 0, source: "auto", sourceId: 700 + index,
      sourceType: "site_material_trip_transport", equipmentId,
      vehicleNumber: equipment.find(row => row.id === equipmentId)?.registrationNumber,
      vendorName: "ABC EQUIPMENT", siteName: "SITE: ALLADURG",
    })), {
      date: "2026-09-20", category: "transport", description: "SOIL - TRANSPORT", qty: 1,
      unit: "TRIP", rate: 0, source: "auto", sourceId: 799, sourceType: "site_material_trip_transport",
      equipmentId: null, vehicleNumber: "UNRELATED-9999", vendorName: "ABC EQUIPMENT", siteName: "SITE: ALLADURG",
    });
    hireActivityRowsForTest = [
      ...equipment.map(row => ({
        source: "equipment_default", sourceId: row.id, equipmentId: row.id,
        businessDate: "2026-09-01", equipment: row,
      })),
      ...sourceRows.map(({ equipmentId, date, sourceId }) => ({
        source: "dpr_log", sourceId, equipmentId, businessDate: date,
        equipmentName: equipment.find(row => row.id === equipmentId)?.name,
        entryType: "daily", status: "completed", hoursOrKmRun: 8,
        expectedDiesel: 8, expectedDieselAvailable: true, actualDiesel: 8,
        site: "ALLADURG",
      })),
      { source: "diesel_rate", sourceId: 1, businessDate: "2026-09-01", date: "2026-09-01", rate: 100, qtyPurchased: 500 },
    ];
    rateCardsForTest = [{
      id: 91, vendorName: "ABC EQUIPMENT", category: "equipment_hire",
      itemKey: "EQ_HIRE_TIPPER_DAILY", itemLabel: "Tipper · daily", unit: "DAYS", rate: 5000,
      hireBasis: "daily", hireDieselScope: "vendor_hlc_norm", hireDieselNorm: 3.5,
      hireDieselNormUnit: "L/hr", hireOperatorBata: null,
    }];

    await openFreshPullBill(autoItemsForTest);
    expect(screen.queryAllByTestId(/text-item-desc-/)).toHaveLength(0);
    const group = await screen.findByTestId("pull-group-eq_TIPPER_DAYS");
    expect(group.textContent).toContain("ALLADURG");
    expect(group.textContent).toContain("3 DAYS");
    expect(group.textContent).toContain("0 ALREADY ON BILLS");

    fireEvent.click(screen.getByTestId("button-pull-group-eq_TIPPER_DAYS"));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(3));
    const descriptions = screen.getAllByTestId(/text-item-desc-/).map(node => node.textContent || "");
    expect(descriptions.join(" ")).toContain("TS15UF 4470");
    expect(descriptions.join(" ")).toContain("TS15UF 4471");
    expect(descriptions.join(" ")).toContain("TS15UF 4472");
    expect(descriptions.join(" ")).not.toContain("TS15UF 7763");
    expect(screen.getAllByTestId(/text-item-date-/).map(node => node.textContent).join(" ")).toMatch(/18.*18.*19/);
    expect(screen.getAllByTestId(/input-item-rate-/).map(node => (node as HTMLInputElement).value)).toEqual(["5000", "5000", "5000"]);
    expect(screen.getAllByTestId(/text-item-site-/).every(node => node.textContent?.includes("ALLADURG"))).toBe(true);
    for (const id of [91, 92, 93]) await screen.findByTestId(`hire-vehicle-details-${id}`);
    expect(screen.queryByTestId("hire-vehicle-details-94")).toBeNull();
    expect(screen.getByTestId("draft-daily-hire-details").compareDocumentPosition(screen.getByTestId("text-item-desc-0")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const covered = screen.getByTestId("material-trips-covered-by-hire") as HTMLDetailsElement;
    expect(covered.open).toBe(false);
    expect(covered.querySelector("summary")?.textContent).toContain("Covered by hire: 26 trips — show");
    expect(covered.querySelectorAll("p")).toHaveLength(3);
    expect(covered.textContent).toContain("TS15UF 4470 · 18 Sep · 9 trips");
    const transportGroup = covered.closest('[data-testid^="pull-group-"]')!;
    await waitFor(() => expect(transportGroup.textContent).toContain("1 TO PULL"));
    expect(transportGroup.querySelector("button")?.textContent).toContain("PULL 1");
  });

  it("reopens schema-stripped diesel lines under their saved tippers with litre units and one shared border", async () => {
    const dates = ["2026-09-17", "2026-09-18", "2026-09-19"];
    const equipment = [
      { id: 91, name: "TIPPER 4983", registrationNumber: "TS15UF 4983" },
      { id: 92, name: "TIPPER 4984", registrationNumber: "TS15UF 4984" },
    ].map(row => ({
      ...row, equipmentType: "Tipper", ownership: "hired", vendorName: "G SANGANNA",
      hireBillingBasis: "daily", hireRate: 5000, hireStartDate: "2026-09-01",
      hireDieselResponsibility: "vendor_hlc_norm", meterType: "odometer",
      kmPerLitre: 2.5,
    }));
    const runs = [[22, 25, 25], [25, 25, 75]];
    hireActivityRowsForTest = [
      ...equipment.map(row => ({
        source: "equipment_default", sourceId: row.id, equipmentId: row.id,
        businessDate: dates[0], equipment: row,
      })),
      ...equipment.flatMap((vehicle, vehicleIndex) => dates.map((businessDate, dayIndex) => ({
        source: "dpr_log", sourceId: vehicle.id * 100 + dayIndex + 1,
        equipmentId: vehicle.id, businessDate, site: "ALLADURG",
        status: "closed", hoursOrKmRun: runs[vehicleIndex][dayIndex],
        expectedDiesel: runs[vehicleIndex][dayIndex] / 2.5,
      }))),
      { source: "diesel_rate", sourceId: 201, businessDate: "2026-09-16", date: "2026-09-16", rate: 104.61, qtyPurchased: 500 },
      { source: "diesel_rate", sourceId: 202, businessDate: "2026-09-18", date: "2026-09-18", rate: 190, qtyPurchased: 500 },
      { source: "diesel_rate", sourceId: 203, businessDate: "2026-09-19", date: "2026-09-19", rate: 186.7253, qtyPurchased: 500 },
    ];
    rateCardsForTest = [{
      id: 91, vendorName: "G SANGANNA", category: "equipment_hire",
      itemKey: "EQ_HIRE_TIPPER_DAILY", itemLabel: "Tipper · daily", unit: "DAYS",
      rate: 5000, hireBasis: "daily", hireDieselScope: "vendor_hlc_norm",
      hireDieselNorm: 2.5, hireDieselNormUnit: "km/L",
    }];
    hireDiscoveryForTest = [{ vendorName: "G SANGANNA", equipmentCount: 2, equipment }];
    const statements = equipment.flatMap(vehicle => dates.map(date => ({
      id: vehicle.id * 100 + dates.indexOf(date) + 1,
      equipmentId: vehicle.id,
      periodFrom: date,
      periodTo: date,
      billingBasis: "daily",
      rate: 5000,
      quantity: 1,
      grossAmount: 5000,
      netAmount: 5000,
      deductionAmount: 0,
      status: "draft",
      calculationSnapshot: {
        billingIntegration: "vb10_automatic",
        terms: {
          billingBasis: "daily", rate: 5000, rateCardId: 91,
          dieselResponsibility: "vendor_hlc_norm", dieselNorm: 2.5, dieselNormUnit: "km/L",
        },
        dailyDecisions: [],
      },
    })));
    const hireItems = statements.map(statement => ({
      id: statement.id, billId: 301, hireStatementId: statement.id,
      date: statement.periodFrom, category: "equipment",
      description: `Tipper | ${equipment.find(row => row.id === statement.equipmentId)?.registrationNumber}`,
      qty: 1, unit: "DAYS", rate: 5000, amount: 5000,
      source: "hire_statement", equipmentId: statement.equipmentId, siteName: "SITE: ALLADURG",
    }));
    const dieselItems = statements.map((statement, index) => {
      const equipmentIndex = equipment.findIndex(row => row.id === statement.equipmentId);
      const dayIndex = dates.indexOf(statement.periodFrom);
      const litres = runs[equipmentIndex][dayIndex] / 2.5;
      const rate = dayIndex === 0 ? 104.61 : dayIndex === 1 ? 190 : 186.7253;
      return {
        id: 400 + index, billId: 301, date: statement.periodFrom,
        category: "equipment", description: `Diesel reimbursement · ${equipment[equipmentIndex].registrationNumber}`,
        qty: litres, unit: "L", rate,
        amount: Math.round((litres * rate + Number.EPSILON) * 100) / 100,
        source: `auto:hire_hsd_reimbursement:hire-pull-${statement.equipmentId}-${statement.periodFrom}-91:${statement.periodFrom}`,
        equipmentId: statement.equipmentId, siteName: "SITE: ALLADURG",
      };
    });
    const savedBill = {
      id: 301, billDate: "2026-09-30", billNo: "VB-GS-2026-09",
      billType: "equipment", vendorName: "G SANGANNA",
      periodFrom: dates[0], periodTo: dates[2], status: "draft",
      totalAmount: 43235.68, siteId: null, siteScopeConfirmed: true,
      items: statements.flatMap((_statement, index) => [hireItems[index], dieselItems[index]]),
      hireStatements: statements,
    };
    billDetailOverrideForTest = savedBill;
    billListOverrideForTest = [savedBill];

    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-301"));
    fireEvent.click(await screen.findByTestId("button-print"));
    await waitFor(() => expect(document.querySelector("iframe")?.getAttribute("srcdoc"))
      .toContain("hire-diesel-pair-first"));
    document.querySelectorAll("iframe").forEach(iframe => iframe.remove());
    fireEvent.click(await screen.findByTestId("button-edit-bill"));

    await waitFor(() => expect(screen.getAllByTestId(/^hire-diesel-line-\d+-/)).toHaveLength(6));
    await waitFor(() => expect(
      screen.getByTestId("hire-diesel-line-91-2026-09-17").previousElementSibling?.textContent,
    ).toContain("TS15UF 4983"));
    for (const vehicle of equipment) {
      for (const date of dates) {
        const dieselRow = screen.getByTestId(`hire-diesel-line-${vehicle.id}-${date}`);
        expect(dieselRow.querySelector('[data-testid="hire-diesel-line-unit"]')?.textContent).toBe("L");
        const hireRow = dieselRow.previousElementSibling as HTMLTableRowElement;
        expect(hireRow.textContent).toContain(vehicle.registrationNumber);
        expect(hireRow.className).toContain("border-b-0");
        expect(dieselRow.className).toContain("border-b");
      }
    }
  });

  it.each(["trip", ""] as const)(
    "uses a unique daily card when the Equipment Master basis is %s",
    async masterBasis => {
      const equipment = {
        id: 91, name: "TIPPER-91", registrationNumber: "TS15UF 4983",
        equipmentType: "Tipper", ownership: "hired", vendorName: "ABC EQUIPMENT",
        hireBillingBasis: masterBasis, hireRate: 0, hireStartDate: "2026-09-01",
      };
      autoItemsForTest = [{
        date: "2026-09-15", category: "equipment", description: "TIPPER-91 - TRIP HIRE",
        qty: 1, unit: "TRIPS", rate: 0, source: "auto", sourceId: "site_material_trip:1",
        sourceType: "site_material_trip", equipmentId: 91, siteName: "SITE: ALLADURG",
      }];
      hireActivityRowsForTest = [
        { source: "equipment_default", sourceId: 91, equipmentId: 91, businessDate: "2026-09-01", equipment },
        { source: "site_material_trip", sourceId: 1, equipmentId: 91, businessDate: "2026-09-15", equipmentName: "TIPPER-91", site: "ALLADURG" },
      ];
      rateCardsForTest = [{
        id: 910, vendorName: "ABC EQUIPMENT", category: "equipment_hire",
        itemKey: "EQ_HIRE_TIPPER_DAILY", itemLabel: "Tipper · daily", unit: "DAYS", rate: 5000,
        hireBasis: "daily", hireDieselScope: "vendor", hireDieselNorm: null,
        hireDieselNormUnit: null, hireOperatorBata: null,
      }];

      await openFreshPullBill(autoItemsForTest);
      expect(screen.queryByText(/No hire rate card for ABC EQUIPMENT · Tipper/i)).toBeNull();
      expect(screen.queryByText(/Choose one rate basis for Tipper/i)).toBeNull();
      const pull = screen.getByTestId("button-pull-group-eq_TIPPER_TRIPS");
      fireEvent.click(pull);
      await waitFor(() => expect(screen.getByTestId("input-item-rate-0")).toBeTruthy());
      expect((screen.getByTestId("input-item-rate-0") as HTMLInputElement).value).toBe("5000");
      expect(screen.queryAllByTestId(/^hire-diesel-line-\d+-/)).toHaveLength(0);
    },
  );

  it("prices separate days from their recorded daily and hourly modes", async () => {
    const equipment = {
      id: 91, name: "JCB-91", equipmentType: "JCB", ownership: "hired",
      vendorName: "ABC EQUIPMENT", hireBillingBasis: "daily", hireRate: 0,
      hireStartDate: "2026-09-01",
    };
    autoItemsForTest = [
      { date: "2026-09-16", category: "equipment", description: "JCB-91 - DAILY HIRE", qty: 1, unit: "DAYS", rate: 0, source: "auto", sourceId: "dpr_log:916", sourceType: "dpr_log", equipmentId: 91, siteName: "SITE: ALLADURG" },
      { date: "2026-09-17", category: "equipment", description: "JCB-91 - HOURLY HIRE", qty: 7.92, unit: "HRS", rate: 0, source: "auto", sourceId: "dpr_log:917", sourceType: "dpr_log", equipmentId: 91, siteName: "SITE: ALLADURG" },
    ];
    hireActivityRowsForTest = [
      { source: "equipment_default", sourceId: 91, equipmentId: 91, businessDate: "2026-09-01", equipment },
      { source: "dpr_log", sourceId: 916, equipmentId: 91, businessDate: "2026-09-16", entryType: "daily", status: "completed", hoursOrKmRun: 7, site: "ALLADURG" },
      { source: "dpr_log", sourceId: 917, equipmentId: 91, businessDate: "2026-09-17", entryType: "hourly", status: "completed", hoursOrKmRun: 7.92, site: "ALLADURG" },
    ];
    rateCardsForTest = [
      { id: 911, vendorName: "ABC EQUIPMENT", category: "equipment_hire", itemKey: "EQ_HIRE_JCB_DAILY", itemLabel: "JCB · daily", unit: "DAYS", rate: 5500, hireBasis: "daily", hireDieselScope: "vendor" },
      { id: 912, vendorName: "ABC EQUIPMENT", category: "equipment_hire", itemKey: "EQ_HIRE_JCB_HOURLY", itemLabel: "JCB · hourly", unit: "HRS", rate: 900, hireBasis: "hourly", hireDieselScope: "vendor" },
    ];

    await openFreshPullBill(autoItemsForTest);
    expect(screen.queryByTestId("missing-hire-rate-card-warning")).toBeNull();
    fireEvent.click(screen.getByTestId("button-auto-populate"));
    await waitFor(() => expect(screen.getAllByTestId(/input-item-rate-/)).toHaveLength(2));
    expect(screen.getAllByTestId(/input-item-rate-/).map(input => (input as HTMLInputElement).value)).toEqual(["5500", "900"]);
    fireEvent.click(screen.getByTestId("select-bill-site"));
    fireEvent.click(await screen.findByText("ALL SITES"));
    fireEvent.click(screen.getByTestId("button-save-bill"));
    await waitFor(() => expect(vendorBillWrites.some(write => write.method === "POST")).toBe(true));
    const payload = vendorBillWrites.find(write => write.method === "POST")!.body;
    expect(payload.hireGroups).toEqual(expect.arrayContaining([
      expect.objectContaining({ equipmentId: 91, rateCardId: 911, basis: "daily", periodFrom: "2026-09-16", periodTo: "2026-09-16", rate: 5500 }),
      expect.objectContaining({ equipmentId: 91, rateCardId: 912, basis: "hourly", periodFrom: "2026-09-17", periodTo: "2026-09-17", rate: 900 }),
    ]));
    expect(payload.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ date: "2026-09-16", qty: 1, unit: "DAYS", rate: 5500, amount: 5500 }),
      expect.objectContaining({ date: "2026-09-17", qty: 7.92, unit: "HRS", rate: 900, amount: 7128 }),
    ]));
    expect(payload.totalAmount).toBe(12628);
  });

  it("asks for a basis per day when multiple cards exist but the log has no billing mode", async () => {
    const equipment = {
      id: 91, name: "JCB-91", equipmentType: "JCB", ownership: "hired",
      vendorName: "ABC EQUIPMENT", hireBillingBasis: "daily", hireRate: 0,
      hireStartDate: "2026-09-01",
    };
    autoItemsForTest = [{
      date: "2026-09-15", category: "equipment", description: "JCB-91 - TIME/METER",
      qty: 7, unit: "HRS", rate: 0, source: "auto", sourceId: "plant_usage:1",
      sourceType: "plant_usage", equipmentId: 91, siteName: "SITE: ALLADURG",
    }];
    hireActivityRowsForTest = [
      { source: "equipment_default", sourceId: 91, equipmentId: 91, businessDate: "2026-09-01", equipment },
      { source: "plant_usage", sourceId: 1, equipmentId: 91, businessDate: "2026-09-15", entryType: "time_meter", status: "closed", hoursOrKmRun: 7, site: "ALLADURG" },
    ];
    rateCardsForTest = [
      { id: 911, vendorName: "ABC EQUIPMENT", category: "equipment_hire", itemKey: "EQ_HIRE_JCB_DAILY", itemLabel: "JCB · daily", unit: "DAYS", rate: 5500, hireBasis: "daily" },
      { id: 912, vendorName: "ABC EQUIPMENT", category: "equipment_hire", itemKey: "EQ_HIRE_JCB_HOURLY", itemLabel: "JCB · hourly", unit: "HRS", rate: 900, hireBasis: "hourly" },
    ];

    await openFreshPullBill(autoItemsForTest);
    const choice = await screen.findByTestId("select-hire-basis-91-2026-09-15");
    expect((screen.getByTestId("button-pull-group-eq_JCB_HRS") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(choice);
    fireEvent.click(await screen.findByRole("option", { name: "Hourly" }));
    await waitFor(() => expect((screen.getByTestId("button-pull-group-eq_JCB_HRS") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("button-pull-group-eq_JCB_HRS"));
    await waitFor(() => expect(screen.getByTestId("input-item-rate-0")).toHaveProperty("value", "900"));
  });

  it("reopens a saved mixed daily and hourly bill with both original rates", async () => {
    const savedMixedBill = {
      id: 991, billDate: "2026-09-30", billNo: "VB-0991", billType: "equipment",
      vendorName: "ABC EQUIPMENT", periodFrom: "2026-09-16", periodTo: "2026-09-17",
      status: "draft", totalAmount: 12628, items: [
        { id: 9911, source: "auto:hire_group:hire-pull-91-2026-09-16-911", sourceType: "dpr_hire_group", equipmentId: 91, date: "2026-09-16", category: "equipment", description: "JCB | AP21Q7292 · Daily hire", qty: 1, unit: "DAYS", rate: 5500, amount: 5500, siteName: "SITE: ALLADURG" },
        { id: 9912, source: "auto:hire_group:hire-pull-91-2026-09-17-912", sourceType: "dpr_hire_group", equipmentId: 91, date: "2026-09-17", category: "equipment", description: "JCB | AP21Q7292 · Hourly hire", qty: 7.92, unit: "HRS", rate: 900, amount: 7128, siteName: "SITE: ALLADURG" },
      ],
      hireStatements: [],
    };
    billListOverrideForTest = [savedMixedBill];
    billDetailOverrideForTest = savedMixedBill;
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("card-bill-991"));

    const table = await screen.findByTestId("saved-hire-items-table");
    expect(screen.getByTestId("saved-hire-date-2026-09-16").textContent).toContain("16-SEP-2026");
    expect(screen.getByTestId("saved-hire-date-2026-09-17").textContent).toContain("17-SEP-2026");
    expect(table.textContent).toContain("5,500.00");
    expect(table.textContent).toContain("7,128.00");
    fireEvent.click(await screen.findByTestId("button-edit-bill"));
    await waitFor(() => expect(screen.getAllByTestId(/input-item-rate-/).map(input => (input as HTMLInputElement).value)).toEqual(["5500", "900"]));
  });
});

const vb11Items = [
  { date: "2026-09-05", category: "equipment", description: "JCB-SITE - HOURLY HIRE", qty: 8, unit: "HRS", rate: 0, sourceId: "plant_usage:1", equipmentId: 100, siteName: "SITE" },
  { date: "2026-09-06", category: "equipment", description: "JCB-SITE - HOURLY HIRE", qty: 7, unit: "HRS", rate: 0, sourceId: "plant_usage:2", equipmentId: 100, siteName: "SITE" },
  { date: "2026-09-07", category: "equipment", description: "JCB-SITE - DAILY HIRE", qty: 1, unit: "HRS", rate: 0, sourceId: "plant_usage:3", equipmentId: 100, siteName: "SITE" },
  { date: "2026-09-05", category: "material", description: "SOIL (SITE)", qty: 10, unit: "MT", rate: 0, sourceId: "material:1", equipmentId: null, siteName: "SITE" },
  { date: "2026-09-06", category: "material", description: "SOIL (PLANT)", qty: 12, unit: "MT", rate: 0, sourceId: "material:2", equipmentId: null, siteName: "PLANT" },
  { date: "2026-09-07", category: "material", description: "SAND (SITE)", qty: 8, unit: "MT", rate: 0, sourceId: "material:3", equipmentId: null, siteName: "SITE" },
  { date: "2026-09-08", category: "transport", description: "TRUCK DISPATCH VIA EAST ROAD (SITE)", qty: 2, unit: "TRIP", rate: 0, sourceId: "transport:1", equipmentId: null, siteName: "SITE" },
  { date: "2026-09-09", category: "labour", description: "LABOUR OPERATOR MALE - PLANT", qty: 2, unit: "HEAD-DAY", rate: 0, sourceId: "labour:1", equipmentId: null, siteName: "PLANT" },
];

const vb11GroupIds = {
  equipment: "button-pull-group-eq_JCB_HRS",
  soil: "button-pull-group-desc_material_SOIL_MT",
  sand: "button-pull-group-desc_material_SAND_MT",
  transport: "button-pull-group-transport_EAST_ROAD_TRIP",
  labour: "button-pull-group-lab_LAB_OPERATOR_MALE_HEAD-DAY",
};
const groupRowId = (buttonId: string) => buttonId.replace(/^button-/, "");

async function openVb11MixedBill() {
  render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
  fireEvent.click(await screen.findByTestId("button-new-bill"));
  const billType = screen.getByTestId("select-bill-type");
  if (billType.textContent !== "All Types (Combined)") {
    fireEvent.click(billType);
    fireEvent.click(await screen.findByText("All Types (Combined)"));
  }
  fireEvent.change(screen.getByTestId("input-period-from"), { target: { value: "2026-09-01" } });
  fireEvent.change(screen.getByTestId("input-period-to"), { target: { value: "2026-09-30" } });
  fireEvent.click(await screen.findByTestId("button-show-vendors"));
  fireEvent.click(await screen.findByTestId("button-select-vendor-ABC EQUIPMENT"));
  await screen.findByTestId(vb11GroupIds.equipment);
}

describe("VB-11 grouped ordinary activity pull", () => {
  it("Test A/B/C: groups mixed activity, pulls equipment only, then adds one material group without disturbing it", async () => {
    autoItemsForTest = vb11Items;
    rateCardsForTest = [{ itemKey: "EQ_JCB_HRS", category: "equipment", unit: "HRS", vendorName: "ABC EQUIPMENT", rate: 250 }];
    duplicateRowsForTest = [];
    await openVb11MixedBill();

    // The existing Set Rates key intentionally groups a machine/unit even
    // when source labels call out different hire entry types.
    expect(screen.getByTestId(groupRowId(vb11GroupIds.equipment)).textContent).toContain("3 ITEMS");
    expect(screen.getByTestId(groupRowId(vb11GroupIds.soil)).textContent).toContain("2 ITEMS");
    expect(screen.getByTestId(groupRowId(vb11GroupIds.sand)).textContent).toContain("1 ITEM");
    expect(screen.getByTestId(groupRowId(vb11GroupIds.transport))).toBeTruthy();
    expect(screen.getByTestId(groupRowId(vb11GroupIds.labour))).toBeTruthy();

    fireEvent.click(screen.getByTestId(vb11GroupIds.equipment));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(3));
    expect(screen.getByTestId(groupRowId(vb11GroupIds.equipment)).textContent).toContain("✓ ADDED 3/3");
    expect(screen.getByTestId(groupRowId(vb11GroupIds.soil)).textContent).toContain("PULL 2");
    expect((screen.getAllByTestId(/input-item-rate-/)[0] as HTMLInputElement).value).toBe("250");
    expect(screen.queryByTestId("input-item-desc-0")).toBeNull();

    fireEvent.click(screen.getByTestId(vb11GroupIds.soil));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(5));
    expect(screen.getAllByTestId(/text-item-desc-/).filter(node => node.textContent?.includes("JCB-SITE"))).toHaveLength(3);
    expect(screen.getByTestId(groupRowId(vb11GroupIds.sand)).textContent).toContain("PULL 1");

    // Deliberately removed sources stay suppressed for this draft. Other
    // unpulled sources remain available without restoring the removed row.
    fireEvent.click(screen.getByTestId("button-remove-item-0"));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(4));
    expect(screen.getByTestId(groupRowId(vb11GroupIds.equipment)).textContent).toContain("2 ITEMS");
    expect(screen.getByTestId(groupRowId(vb11GroupIds.equipment)).textContent).toContain("0 TO PULL");
    fireEvent.click(screen.getByTestId(vb11GroupIds.sand));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(5));
    expect(screen.getAllByTestId(/text-item-desc-/).filter(node => node.textContent?.includes("JCB-SITE"))).toHaveLength(2);
  });

  it("shows billed sources and bills in the group, and excludes them from group Pull", async () => {
    autoItemsForTest = [vb11Items[3], vb11Items[4]];
    duplicateRowsForTest = [{ index: 0, billNo: "VB-OTHER-2", billStatus: "approved" }];
    await openFreshPullBill(autoItemsForTest);

    const soilGroup = screen.getByTestId(groupRowId(vb11GroupIds.soil));
    expect(soilGroup.textContent).toContain("2 ITEMS · 1 ALREADY ON BILLS (#VB-OTHER-2) · 1 TO PULL");
    expect(screen.getByTestId(vb11GroupIds.soil).textContent).toContain("PULL 1");
    expect(screen.queryByTestId("button-exclude-already-billed")).toBeNull();

    duplicateRowsForTest = [];
    fireEvent.click(screen.getByTestId(vb11GroupIds.soil));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(1));
    expect(screen.getByTestId("text-item-desc-0").textContent).toContain("SOIL (PLANT)");
  });

  it("Pull All includes only sources not already on another bill", async () => {
    autoItemsForTest = [vb11Items[3], vb11Items[4], vb11Items[5]];
    duplicateRowsForTest = [{ index: 0, billNo: "VB-OTHER-3", billStatus: "verified" }];
    await openFreshPullBill(autoItemsForTest);

    const pullAll = screen.getByTestId("button-auto-populate");
    expect(pullAll.textContent).toContain("PULL ALL 2 ITEMS");
    duplicateRowsForTest = [];
    fireEvent.click(pullAll);
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(2));
    expect(screen.getAllByTestId(/text-item-desc-/).some(node => node.textContent?.includes("SOIL (SITE)"))).toBe(false);
  });

  it("shows the WMM 2-way lead, one group working line, vehicle/receipt, and no-weight trip rate", async () => {
    autoItemsForTest = [{
      date: "2026-09-15", category: "transport", description: "WMM - TRANSPORT",
      qty: 1, unit: "TRIP", rate: 0, amount: 0,
      source: "auto:site_material_trip_transport:101",
      sourceType: "site_material_trip_transport", sourceId: 101, tripId: 101,
      actualMt: null, vehicleNumber: "TRUCK-101", receiptNumber: "RCPT-101",
      siteName: "SITE: TEST",
    }];
    rateCardsForTest = [{
      itemKey: "EQ_WMM_TRIP", category: "transport", unit: "TRIP",
      vendorName: "ABC EQUIPMENT", rate: 90, ratePerKm: 90, leadDistanceKm: 30, payloadMt: 30,
    }];
    await openFreshPullBill(autoItemsForTest);

    fireEvent.click(screen.getByTestId("button-auto-populate"));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(1));
    expect((screen.getByTestId("input-item-lead-0") as HTMLInputElement).value).toBe("60");
    expect(screen.getByTestId("text-item-trip-reference-0").textContent).toContain("TRUCK-101");
    expect(screen.getByTestId("text-item-trip-reference-0").textContent).toContain("RCPT-101");
    expect(screen.getByTestId("badge-no-transport-weight-0").textContent).toBe("no weight — per trip");
    expect(screen.getByTestId("transport-pricing-row").textContent).toContain("₹180/MT");
    expect(screen.getByTestId("transport-pricing-row").textContent).toContain("₹5,400/trip");
    expect(screen.getByTestId("text-item-amount-0").textContent).toContain("5,400");
    expect(screen.queryByRole("button", { name: "Per trip" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Per MT" })).toBeNull();
    expect(vendorBillWrites).toHaveLength(0);
  });

  it("Test D/E/F: Pull All applies rates, skips preflight duplicates, clears the blank row, and retains Added groups", async () => {
    autoItemsForTest = vb11Items;
    rateCardsForTest = [
      { itemKey: "EQ_JCB_HRS", category: "equipment", unit: "HRS", vendorName: "ABC EQUIPMENT", rate: 250 },
      { itemKey: "MAT_SOIL_MT", category: "material", unit: "MT", vendorName: "ABC EQUIPMENT", rate: 80 },
    ];
    duplicateRowsForTest = [{ index: 2, billNo: "VB-OTHER-3", billStatus: "verified" }];
    await openVb11MixedBill();

    expect(screen.getByTestId("button-auto-populate").textContent).toContain("PULL ALL 7 ITEMS");
    duplicateRowsForTest = [];
    fireEvent.click(screen.getByTestId("button-auto-populate"));
    await waitFor(() => expect(screen.getAllByTestId(/text-item-desc-/)).toHaveLength(vb11Items.length - 1));
    expect(screen.queryByTestId("input-item-desc-0")).toBeNull();
    expect(screen.getAllByTestId(/input-item-rate-/).slice(0, 2).every(node => (node as HTMLInputElement).value === "250")).toBe(true);
    expect(screen.queryByTestId("badge-billed-2")).toBeNull();
    Object.values(vb11GroupIds).forEach(id => expect(screen.getByTestId(groupRowId(id)).textContent).toContain("✓ ADDED"));
    expect(screen.getByTestId("button-auto-populate").textContent).toContain("PULL ALL 1 ITEM");
  });

  it("does not leak a deferred pull into a new bill with the same vendor, period, and type", async () => {
    autoItemsForTest = [vb11Items[0]];
    let releaseA!: (response: Response) => void;
    let releaseB!: (response: Response) => void;
    deferredRateCards = new Promise<Response>(resolve => { releaseA = resolve; });
    await openVb11MixedBill();
    fireEvent.click(screen.getByTestId(vb11GroupIds.equipment));
    await waitFor(() => expect(
      (fetch as ReturnType<typeof vi.fn>).mock.calls.some(([url]) => String(url).includes("/api/vendor-rate-cards")),
    ).toBe(true));

    // This deliberately recreates exactly the same fields. Context-string
    // checks alone cannot distinguish it from the first bill instance.
    fireEvent.click(screen.getByTestId("button-cancel"));
    // B has an independent rate-card request. Keep A's response pending so
    // the test proves B can start before A resolves.
    deferredRateCards = null;
    fireEvent.click(await screen.findByTestId("button-new-bill"));
    const nextBillType = screen.getByTestId("select-bill-type");
    if (nextBillType.textContent !== "All Types (Combined)") {
      fireEvent.click(nextBillType);
      fireEvent.click(await screen.findByText("All Types (Combined)"));
    }
    fireEvent.change(screen.getByTestId("input-period-from"), { target: { value: "2026-09-01" } });
    fireEvent.change(screen.getByTestId("input-period-to"), { target: { value: "2026-09-30" } });
    fireEvent.click(await screen.findByTestId("button-show-vendors"));
    fireEvent.click(await screen.findByTestId("button-select-vendor-ABC EQUIPMENT"));
    const bPull = await screen.findByTestId(vb11GroupIds.equipment);
    await waitFor(() => expect((bPull as HTMLButtonElement).disabled).toBe(false));

    deferredDuplicateChecks.push(new Promise<Response>(resolve => { releaseB = resolve; }));
    fireEvent.click(bPull);
    await waitFor(() => expect(deferredDuplicateChecks).toHaveLength(0));
    expect((screen.getByTestId(vb11GroupIds.equipment) as HTMLButtonElement).disabled).toBe(true);

    // A's abandoned response arrives after B already owns the busy token. It
    // must not clear B's lock or merge A's stale result.
    releaseA(new Response(JSON.stringify([])));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect((screen.getByTestId(vb11GroupIds.equipment) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryAllByTestId(/text-item-desc-/)).toHaveLength(0);

    releaseB(new Response(JSON.stringify([])));
    await waitFor(() => expect(screen.queryAllByTestId(/text-item-desc-/)).toHaveLength(1));
  });
});

describe("VB-FIND-01 bill cards and vendor picker", () => {
  it("shows the bill date and period separately and labels missing dates without a substitute", async () => {
    billListOverrideForTest = [
      { ...historicalBill, id: 91, billNo: "HLC/VB/DATE-01" },
      { ...historicalBill, id: 92, billNo: "HLC/VB/DATE-02", periodFrom: null, periodTo: null },
      { ...historicalBill, id: 93, billNo: "HLC/VB/DATE-03", billDate: null, periodFrom: null, periodTo: null },
    ];
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);

    const fullMeta = await screen.findByTestId("text-bill-meta-91");
    expect(fullMeta.textContent).toContain("HLC/VB/DATE-01");
    expect(fullMeta.textContent).toContain("Bill date 30-SEP-2026");
    expect(fullMeta.textContent).toContain("Period 01-SEP-2026 to 30-SEP-2026");

    const noPeriodMeta = screen.getByTestId("text-bill-meta-92");
    expect(noPeriodMeta.textContent).toContain("Bill date 30-SEP-2026");
    expect(noPeriodMeta.textContent).not.toContain("Period");

    const noDateMeta = screen.getByTestId("text-bill-meta-93");
    expect(noDateMeta.textContent).toContain("Bill date not recorded");
    expect(noDateMeta.textContent).not.toContain("Period");
  });

  it("reopens suggestions, supports keyboard selection, and blocks unresolved new vendor names", async () => {
    vendorNamesForTest = ["OLD SUPPLIER", "NEW SUPPLIER"];
    billingIdentitiesForTest = [
      { id: 101, name: "OLD SUPPLIER" },
      { id: 102, name: "NEW SUPPLIER" },
    ];
    queryClient.setQueryData(["/api/vendor-bills/vendor-identities"], billingIdentitiesForTest);
    render(<QueryClientProvider client={queryClient}><VendorBills /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("button-new-bill"));

    const input = await screen.findByTestId("input-vendor-name") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "OLD" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    await waitFor(() => expect(input.value).toBe("OLD SUPPLIER"));
    expect(vendorBillWrites).toHaveLength(0);

    fireEvent.focus(input);
    expect(await screen.findByTestId("vendor-option-OLD SUPPLIER")).toBeTruthy();
    expect(screen.getByTestId("vendor-option-NEW SUPPLIER")).toBeTruthy();
    fireEvent.change(input, { target: { value: "NEW SUPPLIER" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("OLD SUPPLIER");
    expect(screen.queryByTestId("vendor-dropdown")).toBeNull();

    fireEvent.focus(input);
    await screen.findByTestId("vendor-dropdown");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    await waitFor(() => expect(input.value).toBe("NEW SUPPLIER"));
    expect(vendorBillWrites).toHaveLength(0);

    fireEvent.change(input, { target: { value: "UNLISTED SUPPLIER" } });
    expect(screen.getByText(/Current selection: NEW SUPPLIER/)).toBeTruthy();
    fireEvent.blur(input);
    await waitFor(() => expect(input.value).toBe("UNLISTED SUPPLIER"));

    fireEvent.change(screen.getByTestId("input-item-desc-0"), { target: { value: "MANUAL BILL ITEM" } });
    fireEvent.change(screen.getByTestId("input-item-qty-0"), { target: { value: "2" } });
    fireEvent.change(screen.getByTestId("input-item-rate-0"), { target: { value: "50" } });
    fireEvent.click(screen.getByTestId("select-bill-site"));
    fireEvent.click(await screen.findByText("ALL SITES"));
    fireEvent.click(screen.getByTestId("button-save-bill"));
    expect(screen.getByText(/not uniquely linked to the Vendor Master/)).toBeTruthy();
    expect(vendorBillWrites).toHaveLength(0);

    fireEvent.change(input, { target: { value: "NEW SUPPLIER" } });
    fireEvent.mouseDown(await screen.findByTestId("vendor-option-NEW SUPPLIER"), { button: 0 });
    const masterSelect = screen.getByTestId("select-bill-vendor-master");
    await waitFor(() => expect((masterSelect as HTMLButtonElement).disabled).toBe(false));
    await waitFor(() => expect(masterSelect.textContent).toContain("NEW SUPPLIER"));
    fireEvent.click(screen.getByTestId("button-save-bill"));
    await waitFor(() => expect(vendorBillWrites.some(write => write.method === "POST")).toBe(true));
    expect(vendorBillWrites.find(write => write.method === "POST")?.body.vendorName).toBe("NEW SUPPLIER");
  });
});