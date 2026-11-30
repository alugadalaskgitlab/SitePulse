// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as XLSX from "xlsx";
import DieselRequirements from "../client/src/pages/DieselRequirements";

const fx = vi.hoisted(() => ({
  requirement: {
    id: 95, date: "2026-11-22", status: "approved", raisedBy: "Engineer",
    approvedBy: "Owner", raisedFrom: "office", siteId: null,
    verifiedBy: null, verifiedAt: null, verifyRemarks: null, approvedWithoutVerification: false,
    createdAt: "2026-11-30T04:53:00.000Z", approvedAt: "2026-11-30T05:05:00.000Z",
    purchasedAt: null, filledOn: null, paymentStatus: "pending",
    paidAt: null, paymentRecordedBy: null,
    totalPlanned: 80, totalApproved: 60, filledDirectly: false,
    items: [
      { id: 1, equipmentId: 1, equipmentName: "Vehicle A", purpose: "Haulage", estHours: 6, norm: 10, plannedQty: 60, verifiedQty: null, verifyReason: null, approvedQty: 60 },
      { id: 2, equipmentId: 2, equipmentName: "Vehicle B", purpose: "Standby", plannedQty: 20, verifiedQty: null, verifyReason: null, approvedQty: null },
    ],
  },
  empty: [],
  search: "",
  receiptStatus: {},
  writeFile: vi.fn(),
  apiRequest: vi.fn(),
  mutations: [] as any[],
}));
vi.mock("wouter", async importOriginal => ({ ...await importOriginal<typeof import("wouter")>(), useSearch: () => fx.search }));
vi.mock("xlsx", async importOriginal => ({ ...await importOriginal<typeof import("xlsx")>(), writeFile: fx.writeFile }));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ featureCan: () => true, sectionCan: () => true, isAdmin: true, isOwner: true }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/use-origin", () => ({ useOrigin: () => ({ getPlantBackLink: () => "/plant" }) }));
vi.mock("@/lib/featureFlags", () => ({ useFeatureFlags: () => ({ companyText: "Fixture", rmcEnabled: false }) }));
vi.mock("@/lib/queryClient", () => ({ apiRequest: fx.apiRequest, queryClient: { invalidateQueries: vi.fn() } }));
vi.mock("@/components/AttachmentUploader", () => ({ AttachmentUploader: () => null }));
vi.mock("@/components/AttachmentGallery", () => ({ AttachmentGallery: () => null }));
vi.mock("@/components/EditPermissionButton", () => ({ EditPermissionButton: () => null }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: ({ queryKey: [path, id] }: any) => {
    if (path === "/api/diesel-requirements") return { data: typeof id === "number" ? fx.requirement : [fx.requirement] };
    if (path === "/api/diesel-requirements/summary") return { data: {} };
    if (path === "/api/diesel-requirements/receipt-status") return { data: fx.receiptStatus };
    if (path === "/api/plant-module/equipment") return { data: [
      { id: 1, name: "Vehicle A", ownership: "owned" }, { id: 2, name: "Vehicle B", ownership: "owned" },
    ] };
    return { data: fx.empty };
  },
  useMutation: (options: any) => {
    fx.mutations.push(options);
    return { mutate: vi.fn((variables: any) => options.mutationFn?.(variables)), isPending: false };
  },
}));
afterEach(() => {
  cleanup();
  fx.search = "";
  Object.assign(fx.requirement, {
    status: "approved",
    createdAt: "2026-11-30T04:53:00.000Z",
    verifiedBy: null,
    verifiedAt: null,
    verifyRemarks: null,
    approvedWithoutVerification: false,
    approvedAt: "2026-11-30T05:05:00.000Z",
    purchasedAt: null,
    filledDirectly: false,
    filledOn: null,
    paymentStatus: "pending",
    paidAt: null,
    paymentRecordedBy: null,
  });
  Object.assign(fx.requirement.items[0], { verifiedQty: null, verifyReason: null });
  Object.assign(fx.requirement.items[1], { verifiedQty: null, verifyReason: null });
  fx.receiptStatus = {};
  fx.mutations.length = 0;
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
});

describe("DIESEL-02 requisition screen fixtures (no database)", () => {
  it("renders the same number on list and purchase update", () => {
    render(<DieselRequirements />);
    expect(screen.getByTestId("card-requirement-95").textContent).toContain("DSL-REQ/26-27/0095");
    fireEvent.click(screen.getByTestId("card-requirement-95"));
    expect(screen.getByTestId("text-update-title").textContent).toContain("DSL-REQ/26-27/0095");
    expect(screen.getByTestId("workflow-raised").textContent).toContain("Engineer");
    expect(screen.getByTestId("workflow-raised").textContent).toContain("30 Nov 2026, 10:23 AM");
    fireEvent.click(screen.getByTestId("button-back-update"));
  });
  it("renders the same number in the requirement details header", () => {
    fx.search = "?dieselReqId=95";
    render(<DieselRequirements />);
    expect(screen.getByTestId("text-detail-title").textContent).toContain("DSL-REQ/26-27/0095");
  });
  it("exports the same number as the first workbook column", () => {
    render(<DieselRequirements />);
    fireEvent.click(screen.getByTestId("button-export-requirements"));
    const book = fx.writeFile.mock.calls[0][0];
    const rows = XLSX.utils.sheet_to_json(book.Sheets.Requirements, { header: 1 });
    expect((rows[0] as string[])[0]).toBe("Requisition no.");
    expect((rows[1] as string[])[0]).toBe("DSL-REQ/26-27/0095");
    expect(rows[0]).toEqual(expect.arrayContaining([
      "Raised at", "Verified by", "Verified at", "Verified litres",
      "Approved at", "Purchased at", "Paid at",
    ]));
  });
  it("exports verified actor, India-formatted time and total verified litres", () => {
    Object.assign(fx.requirement, {
      status: "verified",
      verifiedBy: "Surveyor",
      verifiedAt: "2026-11-30T04:58:00.000Z",
      items: [
        { ...fx.requirement.items[0], verifiedQty: 55, verifyReason: "Checked at site" },
        { ...fx.requirement.items[1], verifiedQty: 20, verifyReason: null },
      ],
    });
    render(<DieselRequirements />);
    fireEvent.click(screen.getByTestId("button-export-requirements"));
    const book = fx.writeFile.mock.calls[0][0];
    const rows = XLSX.utils.sheet_to_json(book.Sheets.Requirements, { header: 1 }) as any[][];
    const verifiedByIndex = (rows[0] as string[]).indexOf("Verified by");
    const verifiedAtIndex = (rows[0] as string[]).indexOf("Verified at");
    const verifiedLitresIndex = (rows[0] as string[]).indexOf("Verified litres");
    expect(rows[1][verifiedByIndex]).toBe("Surveyor");
    expect(rows[1][verifiedAtIndex]).toBe("30 Nov 2026, 10:28 AM");
    expect(rows[1][verifiedLitresIndex]).toBe(75);
  });
  it("shows every completed workflow actor and India-formatted time, plus pending steps", () => {
    fx.search = "?dieselReqId=95";
    Object.assign(fx.requirement, {
      status: "purchased",
      verifiedBy: "Surveyor",
      verifiedAt: "2026-11-30T04:58:00.000Z",
      purchasedAt: "2026-11-30T05:23:00.000Z",
      items: [
        { ...fx.requirement.items[0], verifiedQty: 55, verifyReason: "Checked at site" },
        { ...fx.requirement.items[1], verifiedQty: 20, verifyReason: null },
      ],
      paymentStatus: "paid",
      paidAt: "2026-11-30T05:53:00.000Z",
      paymentRecordedBy: "Accounts",
    });
    fx.receiptStatus = {
      95: {
        purchasedQty: 60,
        receivedQty: 60,
        pendingQty: 0,
        overReceiptQty: 0,
        status: "fully_received",
        validReceiptCount: 1,
        cancelledReceiptCount: 0,
        receipts: [{
          id: 7, date: "2026-11-30", time: "11:05", finalSubmittedBy: "Store Keeper",
          isCancelled: false,
        }],
      },
    };
    render(<DieselRequirements />);
    expect(screen.getByTestId("workflow-raised").textContent).toBe("Raised by Engineer · 30 Nov 2026, 10:23 AM");
    expect(screen.getByTestId("workflow-verified").textContent).toBe("Verified by Surveyor · 30 Nov 2026, 10:28 AM");
    expect(screen.getByTestId("workflow-approved").textContent).toBe("Approved by Owner · 30 Nov 2026, 10:35 AM");
    expect(screen.getByTestId("workflow-purchased").textContent).toBe("30 Nov 2026, 10:53 AM");
    expect(screen.getByTestId("workflow-received").textContent).toBe("Received by Store Keeper · 30 Nov 2026, 11:05 AM");
    expect(screen.getByTestId("workflow-paid").textContent).toBe("Paid by Accounts · 30 Nov 2026, 11:23 AM");
  });
  it("marks unfinished workflow steps Pending and formats direct-fill dates without raw ISO", () => {
    fx.search = "?dieselReqId=95";
    Object.assign(fx.requirement, { status: "approved", filledDirectly: false });
    render(<DieselRequirements />);
    expect(screen.getByTestId("workflow-purchased").textContent).toBe("Pending");
    expect(screen.getByTestId("workflow-verified").textContent).toBe("Pending");
    expect(screen.getByTestId("workflow-received").textContent).toBe("Pending");
    expect(screen.getByTestId("workflow-paid").textContent).toBe("Pending");
    cleanup();
    Object.assign(fx.requirement, {
      status: "purchased",
      filledDirectly: true,
      filledOn: "2026-11-30",
    });
    render(<DieselRequirements />);
    expect(screen.getByTestId("workflow-received").textContent).toBe("Filled directly · 30 Nov 2026");
    expect(screen.getByTestId("workflow-received").textContent).not.toContain("2026-11-30");
  });
  it("shows the completed step summary on each requirement list row", () => {
    render(<DieselRequirements />);
    const summary = screen.getByTestId("text-workflow-summary-95").textContent ?? "";
    expect(summary).toContain("Raised by Engineer · 30 Nov 2026, 10:23 AM");
    expect(summary).toContain("Approved by Owner · 30 Nov 2026, 10:35 AM");
    expect(summary).not.toContain("Purchased");
  });
  it("shows send-back actor, time and remark, and marks Owner bypass as skipped", () => {
    fx.search = "?dieselReqId=95";
    Object.assign(fx.requirement, {
      status: "sent_back",
      verifiedBy: "Verifier",
      verifiedAt: "2026-11-30T05:05:00.000Z",
      verifyRemarks: "Check the vehicle litres",
    });
    render(<DieselRequirements />);
    expect(screen.getByTestId("workflow-verified").textContent).toBe("Sent back by Verifier · 30 Nov 2026, 10:35 AM · Check the vehicle litres");
    cleanup();
    Object.assign(fx.requirement, {
      status: "approved",
      verifiedBy: null,
      verifiedAt: null,
      verifyRemarks: null,
      approvedWithoutVerification: true,
    });
    render(<DieselRequirements />);
    expect(screen.getByTestId("workflow-verified").textContent).toBe("Skipped — approved by Owner without verification");
  });
  it("provides distinct filters for verification workflow states", () => {
    render(<DieselRequirements />);
    fireEvent.click(screen.getByTestId("filter-status"));
    expect(screen.getAllByText("Waiting for verification").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Sent back")).toBeTruthy();
    expect(screen.getByText("Verified — waiting for approval")).toBeTruthy();
  });
  it("shows read-only facts and equipment quantities before the purchase fields", () => {
    render(<DieselRequirements />);
    fireEvent.click(screen.getByTestId("card-requirement-95"));
    expect(screen.getByTestId("text-detail-raised-by").textContent).toBe("Engineer");
    expect(screen.getByText("Owner")).toBeTruthy();
    expect(screen.getByTestId("text-detail-location").textContent).toBeTruthy();
    expect(screen.getByTestId("text-equip-name-1").textContent).toBe("Vehicle A");
    expect(screen.getByTestId("text-approved-qty-1").textContent).toBe("60");
    expect(screen.getByTestId("text-approval-total").textContent).toBe("60 L");
    expect(screen.getByText("Haulage")).toBeTruthy();
    expect(screen.getByText("6 hrs")).toBeTruthy();
    expect(screen.getByText(/10 L\/hr/)).toBeTruthy();
    expect(screen.queryByTestId("input-approve-qty-1")).toBeNull();
    expect(screen.getByTestId("table-equipment-detail").compareDocumentPosition(screen.getByTestId("input-purchase-qty")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it("prefills approved direct litres and leaves missing approved litres empty", () => {
    render(<DieselRequirements />);
    fireEvent.click(screen.getByTestId("card-requirement-95"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Filled directly into the vehicle at the pump" }));
    expect((screen.getByLabelText("Vehicle A (L)") as HTMLInputElement).value).toBe("60");
    expect((screen.getByLabelText("Vehicle B (L)") as HTMLInputElement).value).toBe("");
  });
  it("shows verification inputs before any approval inputs", () => {
    fx.requirement.status = "pending";
    render(<DieselRequirements />);
    fireEvent.click(screen.getByTestId("card-requirement-95"));
    const input = screen.getByTestId("input-verify-qty-1") as HTMLInputElement;
    expect(input.value).toBe("60");
    expect(screen.getByTestId("button-verify")).toBeTruthy();
    expect(screen.queryByTestId("input-approve-qty-1")).toBeNull();
    fireEvent.change(input, { target: { value: "40" } });
    expect(screen.getByTestId("input-verify-reason-1")).toBeTruthy();
  });
  it("shows planned versus verified litres and defaults approval to verified litres", () => {
    fx.requirement.status = "verified";
    fx.requirement.items[0].verifiedQty = 45;
    fx.requirement.items[0].verifyReason = "Confirmed quantity";
    render(<DieselRequirements />);
    fireEvent.click(screen.getByTestId("card-requirement-95"));
    const input = screen.getByTestId("input-approve-qty-1") as HTMLInputElement;
    expect(input.value).toBe("45");
    expect(input.max).toBe("45");
    expect(screen.getByTestId("text-verified-qty-1").textContent).toBe("45");
    expect(screen.getByText("Confirmed quantity")).toBeTruthy();
  });
  it("requires an Owner confirmation and sends the explicit bypass flag", () => {
    fx.requirement.status = "pending";
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<DieselRequirements />);
    fireEvent.click(screen.getByTestId("card-requirement-95"));
    fireEvent.click(screen.getByTestId("button-approve-without-verification"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("without verification"));
    expect(fx.apiRequest).toHaveBeenCalledWith("PATCH", "/api/diesel-requirements/95/approve", expect.objectContaining({
      approveWithoutVerification: true,
      approvedItems: [{ itemId: 1, approvedQty: 60 }, { itemId: 2, approvedQty: 20 }],
    }));
  });
});
