import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer } from "http";
import request from "supertest";
import { readFileSync } from "node:fs";
import { recordChange } from "../shared/recordChange";
import { projectVendorLedger, projectVendorPayables } from "../shared/vendorPayables";
import { getBillFinancialTotals } from "../shared/vendorBillFinancialReport";
import { billReviewAmounts } from "../shared/vendorBillReview";

const fx: { role: string; permissions: any; allSitesAccess: boolean; featureAccess?: any } = {
  role: "admin",
  permissions: {},
  allSitesAccess: true,
};

vi.mock("../server/push", () => ({
  sendPushToAll: vi.fn().mockResolvedValue(undefined),
  sendPushToSection: vi.fn().mockResolvedValue(undefined),
  sendTestPush: vi.fn().mockResolvedValue(undefined),
  sendPushToAudience: vi.fn().mockResolvedValue(undefined),
  sendPushToRaiser: vi.fn().mockResolvedValue(undefined),
  initPush: vi.fn(),
}));

vi.mock("../server/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/auth")>();
  const inject = (req: any, _res: any, next: any) => {
    req.authUser = {
      id: 9,
      username: "audit-user",
      fullName: "Audit User",
      role: fx.role,
      isAdmin: fx.role === "admin",
      isOwner: fx.role === "owner",
      isActive: true,
      allSitesAccess: fx.allSitesAccess,
    };
    req.authPermissions = fx.permissions;
    req.authFeatureAccess = fx.featureAccess;
    req.session = { role: fx.role, username: "audit-user", userId: 9 };
    next();
  };
  return { ...actual, requireAuth: inject, optionalAuth: inject };
});

vi.mock("../server/storage", () => {
  const methods: Record<string, any> = {};
  const storageProxy = new Proxy(methods, {
    get(target, prop: string) {
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue([]);
      return target[prop];
    },
  });
  methods.getVendorBill = vi.fn().mockResolvedValue(undefined);
  methods.getVendorBills = vi.fn().mockResolvedValue([]);
  methods.getVendorBillHireSiteActivity = vi.fn().mockResolvedValue([]);
  methods.getAuditLogs = vi.fn().mockResolvedValue([]);
  methods.getSites = vi.fn().mockResolvedValue([]);
  methods.getUserSiteAccess = vi.fn().mockResolvedValue([]);
  methods.getUserPermittedSiteIds = vi.fn().mockResolvedValue([]);
  methods.logAudit = vi.fn(async (entry: any) => entry);
  methods.createVendorBill = vi.fn().mockResolvedValue(undefined);
  methods.updateVendorBill = vi.fn().mockResolvedValue(undefined);
  methods.updateVendorBillDate = vi.fn().mockResolvedValue(undefined);
  methods.updateVendorBillPaymentDetails = vi.fn().mockResolvedValue(undefined);
  methods.updateVendorBillStatus = vi.fn().mockResolvedValue(undefined);
  methods.correctVendorBillSiteScope = vi.fn().mockResolvedValue(undefined);
  methods.correctRecordedVendorBillSiteScope = vi.fn().mockResolvedValue(undefined);
  methods.correctVendorBillPeriod = vi.fn().mockResolvedValue(undefined);
  methods.recordMissingVendorBillPaidAmount = vi.fn().mockResolvedValue(undefined);
  methods.correctRecordedVendorBillPaidAmount = vi.fn().mockResolvedValue(undefined);
  methods.confirmVendorBillAlpsPayer = vi.fn().mockResolvedValue(undefined);
  methods.voidVendorBill = vi.fn().mockResolvedValue(undefined);
  methods.deleteVendorBill = vi.fn().mockResolvedValue(false);
  return { storage: storageProxy };
});

let app: express.Express;
let storage: any;

function makeBill(overrides: Record<string, any> = {}) {
  return {
    id: 7,
    billNo: "VB-007",
    billDate: "2026-10-01",
    billType: "material",
    vendorName: "ACME",
    vendorId: 4,
    siteId: 1,
    status: "approved",
    totalAmount: 100,
    netPayableAmount: 100,
    amountPaid: 40,
    isCancelled: false,
    items: [{ id: 70, billId: 7, amount: 100, siteName: "Site A" }],
    hireStatements: [],
    ...overrides,
  };
}

const billPayload = {
  billDate: "2026-10-01",
  billNo: "VB-007",
  billType: "material",
  vendorName: "ACME",
  status: "draft",
  totalAmount: 100,
  items: [],
};

function vendorBillFeatureState(ticks: Record<string, boolean>) {
  return {
    rolesConfigured: true,
    userRoles: [1],
    roleTicks: { 1: { vendor_bills: ticks } },
    legacyPermissions: {},
  };
}

beforeAll(async () => {
  ({ storage } = await import("../server/storage"));
  const { registerRoutes } = await import("../server/routes");
  app = express();
  app.use(express.json({ limit: "5mb" }));
  await registerRoutes(createServer(app), app);
});

beforeEach(() => {
  vi.clearAllMocks();
  fx.role = "admin";
  fx.permissions = {};
  fx.allSitesAccess = true;
  fx.featureAccess = undefined;
  storage.getVendorBill.mockResolvedValue(undefined);
  storage.getVendorBills.mockResolvedValue([]);
  storage.getVendorBillHireSiteActivity.mockResolvedValue([]);
  storage.getAuditLogs.mockResolvedValue([]);
  storage.getSites.mockResolvedValue([]);
  storage.getUserSiteAccess.mockResolvedValue([]);
  storage.getUserPermittedSiteIds.mockResolvedValue([]);
  storage.logAudit.mockImplementation(async (entry: any) => entry);
  storage.createVendorBill.mockResolvedValue(undefined);
  storage.updateVendorBill.mockResolvedValue(undefined);
  storage.updateVendorBillDate.mockResolvedValue(undefined);
  storage.updateVendorBillPaymentDetails.mockResolvedValue(undefined);
  storage.updateVendorBillStatus.mockResolvedValue(undefined);
  storage.correctVendorBillSiteScope.mockResolvedValue(undefined);
  storage.correctRecordedVendorBillSiteScope.mockResolvedValue(undefined);
  storage.correctVendorBillPeriod.mockResolvedValue(undefined);
  storage.recordMissingVendorBillPaidAmount.mockResolvedValue(undefined);
  storage.correctRecordedVendorBillPaidAmount.mockResolvedValue(undefined);
  storage.voidVendorBill.mockResolvedValue(undefined);
  storage.deleteVendorBill.mockResolvedValue(false);
});

describe("AUDIT-01 vendor-bill history", () => {
  it("serves a narrow previous-bill projection to bill viewers using only their permitted sites", async () => {
    const current = makeBill({
      id: 10, billNo: "VB-010", billDate: "2026-10-10", siteId: 1, vendorId: 4,
      totalAmount: 1200, netPayableAmount: 1200, amountPaid: 0,
    });
    const earlier = makeBill({
      id: 8, billNo: "VB-008", billDate: "2026-10-09", siteId: 1, vendorId: 4,
      totalAmount: 1000, netPayableAmount: 800, amountPaid: 300,
      adjustmentLabel: "Advance", adjustmentAmount: -200,
      periodFrom: "2026-09-01", periodTo: "2026-09-30",
    });
    const hiddenSiteBill = makeBill({
      id: 7, billNo: "HIDDEN-SITE-BILL", billDate: "2026-10-08", siteId: 2, vendorId: 4,
      totalAmount: 5000, netPayableAmount: 5000, amountPaid: 0,
    });
    const sameDate = makeBill({
      id: 11, billNo: "VB-SAME-DATE", billDate: current.billDate, siteId: 1, vendorId: 4,
      totalAmount: 9000, netPayableAmount: 9000, amountPaid: 0,
    });
    const later = makeBill({
      id: 12, billNo: "VB-LATER", billDate: "2026-10-11", siteId: 1, vendorId: 4,
      totalAmount: 9000, netPayableAmount: 9000, amountPaid: 0,
    });
    const otherVendor = makeBill({
      id: 13, billNo: "OTHER-VENDOR-BILL", billDate: "2026-10-08", siteId: 1, vendorId: 99,
      totalAmount: 4000, netPayableAmount: 4000, amountPaid: 0,
    });
    const voided = makeBill({
      id: 14, billNo: "VOIDED-BILL", billDate: "2026-10-07", siteId: 1, vendorId: 4,
      totalAmount: 3000, netPayableAmount: 3000, amountPaid: 0, isCancelled: true,
    });

    fx.role = "manager";
    fx.allSitesAccess = false;
    fx.permissions = { vendor_bills: { view: true }, vendor_financials: { view: false } };
    storage.getSites.mockResolvedValue([{ id: 1, name: "Site A" }, { id: 2, name: "Site B" }]);
    storage.getUserPermittedSiteIds.mockResolvedValue([1]);
    storage.getVendorBills.mockResolvedValue([current, earlier, hiddenSiteBill, sameDate, later, otherVendor, voided]);

    const withoutFinancialGrant = await request(app).get("/api/vendor-bills/10/previous-bills");
    expect(withoutFinancialGrant.status).toBe(200);
    expect(withoutFinancialGrant.headers["cache-control"]).toContain("no-store");
    expect(withoutFinancialGrant.body).toMatchObject({
      rows: [{
        id: 8, billNo: "VB-008", billDate: "2026-10-09", periodFrom: "2026-09-01",
        periodTo: "2026-09-30", gross: 1000, net: 800, paid: 300, balance: 500,
        runningBalance: 500, adjustments: [{ label: "Advance", amount: -200 }],
      }],
      gross: 1000, paid: 300, balance: 500,
    });
    expect(withoutFinancialGrant.body).not.toHaveProperty("excludedRows");
    expect(JSON.stringify(withoutFinancialGrant.body)).not.toContain("HIDDEN-SITE-BILL");
    expect(JSON.stringify(withoutFinancialGrant.body)).not.toContain("OTHER-VENDOR-BILL");
    expect(JSON.stringify(withoutFinancialGrant.body)).not.toContain("VOIDED-BILL");
    expect(JSON.stringify(withoutFinancialGrant.body)).not.toContain("VB-SAME-DATE");
    expect(JSON.stringify(withoutFinancialGrant.body)).not.toContain("VB-LATER");
    expect(withoutFinancialGrant.body.rows[0]).not.toHaveProperty("items");
    expect(withoutFinancialGrant.body.rows[0]).not.toHaveProperty("vendorName");

    fx.permissions.vendor_financials.view = true;
    const withFinancialGrant = await request(app).get("/api/vendor-bills/10/previous-bills");
    expect(withFinancialGrant.status).toBe(200);
    expect(withFinancialGrant.body).toEqual(withoutFinancialGrant.body);
    expect(storage.updateVendorBill).not.toHaveBeenCalled();
    expect(storage.createVendorBill).not.toHaveBeenCalled();
  });

  it("preserves the published Previous Billing Summary figures for HLC/VB/2026/0054 with or without the financial grant", async () => {
    const current = makeBill({
      id: 54, billNo: "HLC/VB/2026/0054", billDate: "2026-10-09", siteId: 18, vendorId: 3,
      billType: "equipment", status: "approved", totalAmount: 58000, netPayableAmount: 56840,
      amountPaid: 50000, tdsRate: 2, items: [{ id: 782, billId: 54, amount: 58000, category: "equipment" }],
    });
    const previous = makeBill({
      id: 80, billNo: "HLC/VB/2026/0062", billDate: "2026-08-08", siteId: null, vendorId: 3,
      billType: "equipment", status: "approved", totalAmount: 25161.29, netPayableAmount: 25161.29,
      amountPaid: 25155, periodFrom: "2026-07-01", periodTo: "2026-07-31", tdsRate: 0,
      items: [{ id: 870, billId: 80, amount: 25161.29, category: "equipment", siteName: "" }],
      hireStatements: [{
        id: 10, equipmentId: 46, equipmentName: "TRACTOR DOZER",
        calculationSnapshot: { adjustments: {
          breakdownDeduction: 0, hsdRecovery: 0, otherDebit: 0, advanceAdjustment: 0, otherCredit: 0,
        } },
      }],
    });
    const sameDateLater = makeBill({
      id: 55, billNo: "HLC/VB/2026/0055", billDate: "2026-10-09", siteId: null, vendorId: 3,
      billType: "equipment", status: "approved", totalAmount: 56130, netPayableAmount: 5007.4,
      amountPaid: 0, adjustmentAmount: -50000, items: [{ id: 781, billId: 55, amount: 56130, category: "equipment" }],
    });
    const currentFiguresBefore = billReviewAmounts(current, getBillFinancialTotals(current));
    fx.role = "admin";
    fx.allSitesAccess = true;
    fx.permissions = { vendor_financials: { view: false } };
    storage.getVendorBills.mockResolvedValue([current, previous, sameDateLater]);

    const withoutGrant = await request(app).get("/api/vendor-bills/54/previous-bills");
    expect(withoutGrant.status).toBe(200);
    expect(withoutGrant.body.rows).toHaveLength(1);
    expect(withoutGrant.body.rows[0]).toMatchObject({
      id: 80, billNo: "HLC/VB/2026/0062", billDate: "2026-08-08",
      periodFrom: "2026-07-01", periodTo: "2026-07-31", status: "approved",
      gross: 25161.29, net: 25161.29, paid: 25155, credit: 0, provisional: false,
      adjustments: [],
    });
    expect(withoutGrant.body.rows[0].balance).toBeCloseTo(6.29, 2);
    expect(withoutGrant.body.rows[0].runningBalance).toBeCloseTo(6.29, 2);
    expect(withoutGrant.body).toMatchObject({ gross: 25161.29, paid: 25155 });
    expect(withoutGrant.body.balance).toBeCloseTo(6.29, 2);

    fx.permissions.vendor_financials.view = true;
    const withGrant = await request(app).get("/api/vendor-bills/54/previous-bills");
    const currentFiguresAfter = billReviewAmounts(current, getBillFinancialTotals(current));
    expect(withGrant.status).toBe(200);
    expect(withGrant.body).toEqual(withoutGrant.body);
    expect(currentFiguresAfter).toEqual(currentFiguresBefore);
    expect(currentFiguresAfter).toMatchObject({ gross: 58000, net: 56840, paid: 50000 });
    expect(currentFiguresAfter.balance).toBeCloseTo(6840, 2);
    expect(JSON.stringify(withoutGrant.body)).not.toContain("HLC/VB/2026/0055");
  });

  it("requires ordinary bill-view permission for previous-bill context, even when financial reporting is granted", async () => {
    fx.role = "viewer";
    fx.permissions = { vendor_financials: { view: true } };
    const response = await request(app).get("/api/vendor-bills/10/previous-bills");
    expect(response.status).toBe(403);
    expect(storage.getVendorBills).not.toHaveBeenCalled();
  });

  it("changes only a valid bill date, preserves approved bill facts, and records one date audit", async () => {
    const hireSnapshot = { calculationSnapshot: { grossAmount: 56130, netAmount: 5013.69, frozen: true } };
    const before = makeBill({
      billNo: "HLC/VB/2026/0055",
      billType: "equipment",
      status: "approved",
      billDate: "2026-10-09",
      totalAmount: 56130,
      netPayableAmount: 5013.69,
      amountPaid: 0,
      periodFrom: "2026-08-01",
      periodTo: "2026-08-31",
      verifiedBy: "VERIFIER",
      verifiedAt: "2026-09-30 08:00:00",
      approvedBy: "APPROVER",
      approvedAt: "2026-10-01 09:30:00",
      paidAt: null,
      paymentRecordedBy: null,
      paidBy: null,
      hireStatements: [{ id: 11, status: "approved", ...hireSnapshot }],
      items: [{ id: 70, billId: 7, amount: 56130, siteName: "Site A" }],
    });
    const after = { id: before.id, billDate: "2026-08-31" };
    storage.getVendorBill.mockResolvedValue(before);
    storage.updateVendorBillDate.mockResolvedValue(after);

    const response = await request(app).patch("/api/vendor-bills/7/bill-date")
      .send({ billDate: "2026-08-31", reason: "  Correcting the accounting date  " });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: 7, billDate: "2026-08-31" });
    expect(storage.updateVendorBillDate).toHaveBeenCalledWith(7, "2026-08-31", "approved");
    expect(storage.updateVendorBill).not.toHaveBeenCalled();
    expect(storage.updateVendorBillStatus).not.toHaveBeenCalled();
    expect(storage.logAudit).toHaveBeenCalledTimes(1);
    expect(storage.logAudit).toHaveBeenCalledWith(expect.objectContaining({
      module: "vendor_bills",
      transactionId: 7,
      action: "bill_date_changed",
      oldValues: { billDate: "2026-10-09" },
      newValues: { billDate: "2026-08-31" },
      userId: 9,
      userName: "Audit User",
      reason: "Correcting the accounting date",
    }));
    expect(before).toMatchObject({
      status: "approved",
      totalAmount: 56130,
      netPayableAmount: 5013.69,
      amountPaid: 0,
      periodFrom: "2026-08-01",
      periodTo: "2026-08-31",
      verifiedBy: "VERIFIER",
      approvedBy: "APPROVER",
      hireStatements: [{ id: 11, status: "approved", ...hireSnapshot }],
      items: [{ id: 70, amount: 56130 }],
    });
  });

  it("refuses voided bills, malformed dates, and preserves the approved-bill date lock", async () => {
    storage.getVendorBill.mockResolvedValue(makeBill({ isCancelled: true }));
    const voidResponse = await request(app).patch("/api/vendor-bills/7/bill-date").send({ billDate: "2026-10-02" });
    expect(voidResponse.status).toBe(409);
    expect(storage.updateVendorBillDate).not.toHaveBeenCalled();

    storage.getVendorBill.mockResolvedValue(makeBill());
    for (const billDate of ["", "2026-02-29", "2026-13-01", "not-a-date", "2026-1-01"]) {
      const response = await request(app).patch("/api/vendor-bills/7/bill-date").send({ billDate });
      expect(response.status).toBe(400);
    }
    expect(storage.updateVendorBillDate).not.toHaveBeenCalled();

    fx.role = "manager";
    fx.permissions = { vendor_bills: { edit: true } };
    storage.getSites.mockResolvedValue([{ id: 1, name: "Site A" }]);
    storage.getUserPermittedSiteIds.mockResolvedValue([1]);
    const forbidden = await request(app).patch("/api/vendor-bills/7/bill-date").send({ billDate: "2026-10-02" });
    expect(forbidden.status).toBe(409);
    expect(storage.updateVendorBillDate).toHaveBeenCalledWith(7, "2026-10-02", "approved");
  });

  it("lets ordinary bill editors change a draft date without changing status", async () => {
    fx.role = "manager";
    fx.permissions = { vendor_bills: { edit: true } };
    storage.getSites.mockResolvedValue([{ id: 1, name: "Site A" }]);
    storage.getUserPermittedSiteIds.mockResolvedValue([1]);
    const before = makeBill({ status: "draft", billDate: "2026-10-01" });
    storage.getVendorBill.mockResolvedValue(before);
    storage.updateVendorBillDate.mockResolvedValue({ id: 7, billDate: "2026-10-02" });
    const response = await request(app).patch("/api/vendor-bills/7/bill-date").send({ billDate: "2026-10-02" });
    expect(response.status).toBe(200);
    expect(storage.updateVendorBillDate).toHaveBeenCalledWith(7, "2026-10-02", "draft");
    expect(storage.logAudit).toHaveBeenCalledWith(expect.objectContaining({
      action: "bill_date_changed", reason: null,
      oldValues: { billDate: "2026-10-01" }, newValues: { billDate: "2026-10-02" },
    }));
  });

  it("stores full snapshots and the normalized actor/reason through the shared helper", async () => {
    const before = makeBill();
    const after = makeBill({ status: "paid" });
    const writer = { logAudit: vi.fn(async (entry: any) => entry) };

    await recordChange(
      { authUser: { id: 9, fullName: "Audit User", username: "audit-user", role: "manager" } },
      writer,
      { module: "vendor_bills", transactionId: 7, action: "update", before, after, reason: "  reviewed  " },
    );

    expect(writer.logAudit).toHaveBeenCalledWith(expect.objectContaining({
      module: "vendor_bills",
      transactionId: 7,
      action: "update",
      userId: 9,
      userName: "Audit User",
      userRole: "manager",
      oldValues: before,
      newValues: after,
      reason: "reviewed",
    }));
    await expect(recordChange(
      { authUser: { id: 9 } },
      writer,
      { module: "vendor_bills", transactionId: 7, action: "delete", before },
    )).rejects.toThrow(/reason is required/i);
  });

  it("keeps voided bills visible in the vendor ledger without changing its running balance or payable totals", () => {
    const liveBefore = makeBill({ id: 1, billNo: "VB-001", amountPaid: 40 });
    const voided = makeBill({
      id: 2,
      billNo: "VB-002",
      billDate: "2026-10-02",
      totalAmount: 200,
      netPayableAmount: 200,
      amountPaid: 0,
      isCancelled: true,
      items: [{ id: 20, billId: 2, amount: 200, siteName: "Site A" }],
    });
    const liveAfter = makeBill({
      id: 3,
      billNo: "VB-003",
      billDate: "2026-10-03",
      totalAmount: 300,
      netPayableAmount: 300,
      amountPaid: 0,
      items: [{ id: 30, billId: 3, amount: 300, siteName: "Site A" }],
    });

    const report = projectVendorPayables([liveBefore, voided, liveAfter]);
    const ledger = projectVendorLedger(liveBefore, [liveBefore, voided, liveAfter]);

    expect(report.filteredBills.map(bill => bill.id)).toEqual([1, 3]);
    expect(report.totals.billed).toBe(400);
    expect(ledger.map(line => line.bill.id)).toEqual([1, 2, 3]);
    expect(ledger.map(line => line.runningBalance)).toEqual([60, 60, 360]);
  });

  it("audits ordinary bill creation, edits, payment-detail changes, and status transitions", async () => {
    const created = makeBill({ id: 21, status: "draft", items: [] });
    storage.createVendorBill.mockResolvedValue(created);
    const createResponse = await request(app).post("/api/vendor-bills").send({ ...billPayload, siteId: null });
    expect(createResponse.status).toBe(201);
    expect(storage.createVendorBill).toHaveBeenLastCalledWith(
      expect.objectContaining({ siteId: null, siteScopeConfirmed: true }),
      9,
      "Audit User",
    );
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      module: "vendor_bills", transactionId: 21, action: "create", oldValues: null, newValues: created,
    }));

    const before = makeBill({ status: "draft" });
    const edited = makeBill({ status: "draft", totalAmount: 125 });
    storage.getVendorBill.mockResolvedValue(before);
    storage.getSites.mockResolvedValue([{ id: 1, name: "Site A" }]);
    storage.updateVendorBill.mockResolvedValue(edited);
    const editResponse = await request(app).put("/api/vendor-bills/7").send({
      ...billPayload, totalAmount: 125, reason: "  corrected quantity  ",
    });
    expect(editResponse.status).toBe(200);
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      transactionId: 7, action: "update", oldValues: before, newValues: edited, reason: "corrected quantity",
    }));

    const approvedBefore = makeBill({ status: "approved" });
    storage.getVendorBill.mockResolvedValue(approvedBefore);
    const approvedEditResponse = await request(app).put("/api/vendor-bills/7").send({
      ...billPayload, billDate: "2026-10-05",
    });
    expect(approvedEditResponse.status).toBe(409);
    expect(approvedEditResponse.body.message).toBe("This bill is approved/paid. Use Reopen (Owner) or the Owner correction buttons.");
    expect(storage.updateVendorBill).toHaveBeenCalledTimes(1);
    expect(storage.logAudit).toHaveBeenCalledTimes(2);

    storage.getVendorBill.mockResolvedValue(before);
    const paidDetails = makeBill({ ...before, paymentMode: "upi", paidBy: "company" });
    storage.updateVendorBillPaymentDetails.mockResolvedValue(paidDetails);
    const paymentResponse = await request(app).patch("/api/vendor-bills/7/payment-details")
      .send({ paymentMode: "upi", paidBy: "company" });
    expect(paymentResponse.status).toBe(200);
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      transactionId: 7, action: "update", oldValues: before, newValues: paidDetails,
    }));

    const verified = makeBill({ ...before, status: "verified" });
    storage.updateVendorBillStatus.mockResolvedValue(verified);
    const statusResponse = await request(app).patch("/api/vendor-bills/7/status").send({ status: "verified" });
    expect(statusResponse.status).toBe(200);
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      transactionId: 7, action: "update", oldValues: before, newValues: verified,
    }));
  });

  it("audits void before completion and requires an Owner plus a reason for permanent deletion", async () => {
    const bill = makeBill();
    const events: string[] = [];
    storage.voidVendorBill.mockImplementation(async (_id: number, _userId: number, reason: string, onChange: Function) => {
      const after = makeBill({ isCancelled: true, cancellationReason: reason });
      await onChange(bill, after, {});
      events.push("void-complete");
      return after;
    });
    storage.logAudit.mockImplementation(async (entry: any) => {
      events.push(`audit:${entry.action}`);
      return entry;
    });
    const adminVoidResponse = await request(app).post("/api/vendor-bills/7/void").send({ reason: "duplicate" });
    expect(adminVoidResponse.status).toBe(403);
    expect(storage.voidVendorBill).not.toHaveBeenCalled();

    fx.role = "owner";
    const voidResponse = await request(app).post("/api/vendor-bills/7/void").send({ reason: "duplicate" });
    expect(voidResponse.status).toBe(200);
    expect(events).toEqual(["audit:void", "void-complete"]);

    storage.getVendorBill.mockResolvedValue(bill);
    storage.deleteVendorBill.mockImplementation(async (_id: number, onBeforeDelete: Function) => {
      await onBeforeDelete(bill, {});
      events.push("delete-complete");
      return true;
    });
    fx.role = "admin";
    const adminDelete = await request(app).delete("/api/vendor-bills/7").send({ reason: "duplicate" });
    expect(adminDelete.status).toBe(403);
    expect(storage.deleteVendorBill).not.toHaveBeenCalled();

    fx.role = "owner";
    const missingReason = await request(app).delete("/api/vendor-bills/7").send({});
    expect(missingReason.status).toBe(400);
    expect(storage.deleteVendorBill).not.toHaveBeenCalled();

    const deleteResponse = await request(app).delete("/api/vendor-bills/7").send({ reason: "duplicate entry" });
    expect(deleteResponse.status).toBe(200);
    expect(events.slice(-2)).toEqual(["audit:delete", "delete-complete"]);
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      module: "vendor_bills", transactionId: 7, action: "delete", reason: "duplicate entry", oldValues: bill,
    }), {});
  });

  it("requires module view permission and site scope, and redacts snapshots without View Vendor Financials", async () => {
    const bill = makeBill();
    const logs = [{
      id: 1,
      module: "vendor_bills",
      transactionId: 7,
      action: "update",
      oldValues: { ...bill, totalAmount: 90 },
      newValues: bill,
      reason: "corrected",
    }];
    storage.getVendorBill.mockResolvedValue(bill);
    storage.getAuditLogs.mockResolvedValue(logs);

    fx.role = "viewer";
    fx.permissions = {};
    let response = await request(app).get("/api/audit-logs?module=vendor_bills&transactionId=7");
    expect(response.status).toBe(403);

    fx.role = "admin";
    fx.permissions = {};
    response = await request(app).get("/api/audit-logs?module=vendor_bills&transactionId=7");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body[0]).toMatchObject({ oldValues: null, newValues: null, reason: "corrected" });

    fx.role = "owner";
    response = await request(app).get("/api/audit-logs?module=vendor_bills&transactionId=7");
    expect(response.status).toBe(200);
    expect(response.body[0].oldValues.totalAmount).toBe(90);

    fx.role = "viewer";
    fx.allSitesAccess = false;
    fx.permissions = { vendor_bills: { view: true } };
    storage.getUserSiteAccess.mockResolvedValue([{ siteId: 2 }]);
    storage.getUserPermittedSiteIds.mockResolvedValue([2]);
    storage.getSites.mockResolvedValue([{ id: 1, name: "Site A" }, { id: 2, name: "Site B" }]);
    response = await request(app).get("/api/audit-logs?module=vendor_bills&transactionId=7");
    expect(response.status).toBe(403);
  });

  it("refuses audit history for non-admins across all six supported modules", async () => {
    fx.role = "viewer";
    fx.permissions = {};
    const modules = [
      "dprs",
      "site_material_trips",
      "site_purchases",
      "material_receipts",
      "equipment_maintenance_logs",
      "vendor_bills",
    ];

    for (const module of modules) {
      const response = await request(app)
        .get(`/api/audit-logs?module=${module}&transactionId=7`);
      expect(response.status).toBe(403);
      expect(response.body.error).toBe("forbidden");
    }
    expect(storage.getAuditLogs).not.toHaveBeenCalled();
  });

  it("audits the integrated hire-statement bill creation path too", () => {
    const source = readFileSync("server/routes.ts", "utf8");
    const start = source.indexOf('app.post("/api/equipment-hire/statements/:id/create-vendor-bill"');
    const end = source.indexOf('app.get("/api/plant-module/equipment"', start);
    expect(start).toBeGreaterThanOrEqual(0);
    const route = source.slice(start, end);
    expect(route).toContain("recordChange(req, storage");
    expect(route).toContain("siteId: z.union([z.number().int().positive(), z.null()])");
    expect(route).toContain("siteScopeConfirmed: true");
    expect(route).toContain("req.authUser?.id ?? null");
    expect(route).toContain("assertTripSiteAccess");

    const storageSource = readFileSync("server/storage.ts", "utf8");
    const storageStart = storageSource.indexOf("async createHireStatementVendorBill(");
    const storageEnd = storageSource.indexOf("\n  async ", storageStart + 10);
    const storageMethod = storageSource.slice(storageStart, storageEnd);
    expect(storageMethod).toContain("siteId: data.siteId ?? null");
    expect(storageMethod).toContain("siteScopeConfirmed: data.siteScopeConfirmed ?? null");
    expect(storageMethod).toContain("authorUserId: authorUserId ?? null");

    const attentionPage = readFileSync("client/src/pages/VendorBillsAttention.tsx", "utf8");
    expect(attentionPage).toContain('row.kinds.includes("paid_amount") && !row.kinds.includes("negative_net")');
  });

  it("blocks approved/paid bill PUT edits while preserving the verified-to-draft reset", () => {
    const routes = readFileSync("server/routes.ts", "utf8");
    const editStart = routes.indexOf('app.put("/api/vendor-bills/:id"');
    const editEnd = routes.indexOf('app.patch("/api/vendor-bills/:id/payment-details"', editStart);
    const editRoute = routes.slice(editStart, editEnd);
    expect(editRoute).toContain('if (existing.status === "approved" || existing.status === "paid")');
    expect(editRoute).toContain('message: "This bill is approved/paid. Use Reopen (Owner) or the Owner correction buttons."');
    expect(editRoute).toContain('if (existing.status === "verified")');
    expect(editRoute).toContain('if (!assertFeatureAction(req, res, "vendor_bills", "edit")) return;');
    expect(editRoute).toContain('action: "status_reset"');
    const history = readFileSync("client/src/components/HistoryDialog.tsx", "utf8");
    expect(history).toContain('status_reset: "Status reset"');
  });

  it("rejects approved and paid PUT edits but still resets verified edits to draft", async () => {
    for (const status of ["approved", "paid"]) {
      storage.getVendorBill.mockResolvedValue(makeBill({ status, siteId: null }));
      const response = await request(app).put("/api/vendor-bills/7").send({ ...billPayload, siteId: null });
      expect(response.status).toBe(409);
      expect(response.body.message).toBe("This bill is approved/paid. Use Reopen (Owner) or the Owner correction buttons.");
    }
    expect(storage.updateVendorBill).not.toHaveBeenCalled();

    const verified = makeBill({ status: "verified", siteId: null });
    const reopened = makeBill({ status: "draft", siteId: null });
    storage.getVendorBill.mockResolvedValue(verified);
    storage.updateVendorBill.mockResolvedValue(reopened);
    const response = await request(app).put("/api/vendor-bills/7").send({ ...billPayload, siteId: null });
    expect(response.status).toBe(200);
    expect(storage.updateVendorBill.mock.calls.at(-1)?.[1]).toMatchObject({ status: "draft" });
    expect(storage.logAudit).toHaveBeenCalledWith(expect.objectContaining({
      action: "status_reset",
      oldValues: { status: "verified" },
      newValues: { status: "draft" },
    }));
  });

  it("allows only the Owner to reopen a bill with a reason and preserves payment evidence", async () => {
    const paid = makeBill({
      status: "paid", amountPaid: 40,
      paymentMode: "rtgs", paidBy: "Company account",
      settlementType: "carried_forward", settlementAmount: 60, settlementReason: "Paid less",
      settledBy: "Owner",
      settledAt: "2026-10-01 10:00:00",
      paidAt: "2026-10-01 10:00:00",
      paymentRecordedBy: "Cashier",
      paymentRemarks: "Bank transfer",
    });
    storage.getVendorBill.mockResolvedValue(paid);

    const forbidden = await request(app).patch("/api/vendor-bills/7/status").send({ status: "draft", reason: "Reopen for review" });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.message).toBe("Only the Owner can move a bill back.");
    expect(storage.updateVendorBillStatus).not.toHaveBeenCalled();

    fx.role = "owner";
    const reopened = { ...paid, status: "draft" };
    storage.updateVendorBillStatus.mockResolvedValue(reopened);
    const response = await request(app).patch("/api/vendor-bills/7/status").send({
      status: "draft", reason: "Review supporting documents",
    });
    expect(response.status).toBe(200);
    expect(storage.updateVendorBillStatus).toHaveBeenCalledWith(7, "draft", "Audit User", undefined);
    expect(response.body).toMatchObject({
      status: "draft", amountPaid: 40, paymentMode: "rtgs", paidBy: "Company account",
      settlementType: "carried_forward", settlementAmount: 60, settlementReason: "Paid less",
      settledBy: "Owner", settledAt: "2026-10-01 10:00:00",
      paidAt: "2026-10-01 10:00:00", paymentRecordedBy: "Cashier",
      paymentRemarks: "Bank transfer",
    });
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      action: "reopen",
      oldValues: { status: "paid" },
      newValues: { status: "draft" },
      reason: "Review supporting documents",
    }));
  });

  it("requires a reason for an Owner status move backwards", async () => {
    fx.role = "owner";
    storage.getVendorBill.mockResolvedValue(makeBill({ status: "approved" }));
    const response = await request(app).patch("/api/vendor-bills/7/status").send({ status: "draft" });
    expect(response.status).toBe(400);
    expect(response.body.message).toBe("A reason is required to move a bill back.");
    expect(storage.updateVendorBillStatus).not.toHaveBeenCalled();
  });

  it("runs the separate possible-double check without changing the existing per-item duplicate endpoint", async () => {
    const existing = makeBill({
      id: 17, status: "draft", vendorId: 2, vendorName: "HIGH LANE CONSTRUCTIONS",
      billNo: "HLC/VB/2026/0017", billDate: "2026-05-13", totalAmount: 2500,
    });
    storage.getVendorBills.mockResolvedValue([existing]);
    const response = await request(app).post("/api/vendor-bills/check-possible-doubles").send({
      vendorName: "HIGH LANE CONSTRUCTIONS",
      billingVendorId: 2,
      billNo: "HLC/VB/2026/OTHER",
      billDate: "2026-05-20",
      totalAmount: 2500,
    });
    expect(response.status).toBe(200);
    expect(response.body).toEqual([expect.objectContaining({
      id: 17, billNo: "HLC/VB/2026/0017", reason: "amount_and_date",
    })]);
  });

  it("keeps bill-date persistence restricted to the billDate column", () => {
    const storageSource = readFileSync("server/storage.ts", "utf8");
    const start = storageSource.indexOf("async updateVendorBillDate(");
    const end = storageSource.indexOf("private async generateVendorBillNo()", start);
    const method = storageSource.slice(start, end);
    expect(method).toContain(".set({ billDate })");
    expect(method).toContain("vendorBills.status");
    expect(method).toContain("vendorBills.isCancelled");
    expect(method).not.toContain("periodFrom");
    expect(method).not.toContain("totalAmount");
    expect(method).not.toContain("hireStatements");
  });

  it("resolves the bill author by user id on detail only and leaves the stored author id untouched", async () => {
    const storageSource = readFileSync("server/storage.ts", "utf8");
    const createStart = storageSource.indexOf("async createVendorBill(");
    const createEnd = storageSource.indexOf("\n  async ", createStart + 10);
    expect(storageSource.slice(createStart, createEnd)).toContain("authorUserId: authorUserId ?? null");

    const { db } = await import("../server/db");
    const where = vi.fn().mockResolvedValue([{ fullName: "Original Author", username: "author" }]);
    const select = vi.spyOn(db, "select").mockReturnValue({
      from: vi.fn().mockReturnValue({ where }),
    } as any);
    const bill = makeBill({ authorUserId: 44 });
    storage.getVendorBill.mockResolvedValue(bill);

    const detail = await request(app).get("/api/vendor-bills/7");
    expect(detail.status).toBe(200);
    expect(detail.body.authorName).toBe("Original Author");
    expect(where).toHaveBeenCalledTimes(1);
    expect(bill.authorUserId).toBe(44);

    const selectCountAfterDetail = select.mock.calls.length;
    storage.getVendorBills.mockResolvedValue([bill]);
    const list = await request(app).get("/api/vendor-bills");
    expect(list.status).toBe(200);
    expect(select).toHaveBeenCalledTimes(selectCountAfterDetail);
    select.mockRestore();
  });

  it("requires an explicit site answer on new bills and preserves an unknown answer on unchanged edits", async () => {
    storage.createVendorBill.mockResolvedValue(makeBill({ id: 21, status: "draft", siteId: 1 }));
    let response = await request(app).post("/api/vendor-bills").send(billPayload);
    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Choose a site or deliberately select ALL SITES before saving.");
    expect(storage.createVendorBill).not.toHaveBeenCalled();

    storage.getSites.mockResolvedValue([{ id: 1, name: "Site A" }]);
    response = await request(app).post("/api/vendor-bills").send({ ...billPayload, siteId: 1 });
    expect(response.status).toBe(201);
    expect(storage.createVendorBill.mock.calls.at(-1)?.[0]).toMatchObject({
      siteId: 1, siteScopeConfirmed: true,
    });

    response = await request(app).post("/api/vendor-bills").send({ ...billPayload, siteId: null });
    expect(response.status).toBe(201);
    expect(storage.createVendorBill.mock.calls.at(-1)?.[0]).toMatchObject({
      siteId: null, siteScopeConfirmed: true,
    });

    const legacy = makeBill({ siteId: null, siteScopeConfirmed: null, status: "draft" });
    storage.getVendorBill.mockResolvedValue(legacy);
    storage.updateVendorBill.mockResolvedValue(legacy);
    response = await request(app).put("/api/vendor-bills/7").send({
      ...billPayload, totalAmount: 125,
    });
    expect(response.status).toBe(200);
    const updateInput = storage.updateVendorBill.mock.calls.at(-1)?.[1];
    expect(updateInput.siteId).toBeNull();
    expect(updateInput.siteScopeConfirmed).toBeUndefined();
  });

  it("refuses a paid transition without an amount and forwards a deliberately typed zero", async () => {
    storage.getVendorBill.mockResolvedValue(makeBill({ status: "approved", billType: "material" }));
    let response = await request(app).patch("/api/vendor-bills/7/status").send({ status: "paid" });
    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Enter the paid amount before marking the bill paid. Enter 0 only if that is the recorded amount.");
    expect(storage.updateVendorBillStatus).not.toHaveBeenCalled();

    const paid = makeBill({
      status: "paid", billType: "material", amountPaid: 0,
      settlementType: "carried_forward", settlementAmount: 100,
      settlementReason: "No payment; carry forward",
    });
    storage.updateVendorBillStatus.mockResolvedValue(paid);
    response = await request(app).patch("/api/vendor-bills/7/status").send({
      status: "paid", amountPaid: 0,
      settlementType: "carried_forward", settlementReason: "No payment; carry forward",
    });
    expect(response.status).toBe(200);
    expect(storage.updateVendorBillStatus).toHaveBeenCalledWith(7, "paid", "Audit User", 0, {
      type: "carried_forward", amount: 100, reason: "No payment; carry forward",
    });
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      action: "update",
      oldValues: expect.objectContaining({ status: "approved" }),
      newValues: expect.objectContaining({ status: "paid", amountPaid: 0 }),
    }));
  });

  it("uses independent verify and approve ticks and lets the bill raiser verify", async () => {
    fx.role = "engineer";
    fx.featureAccess = vendorBillFeatureState({ technical_verify: true });
    storage.getVendorBill.mockResolvedValue(makeBill({ status: "draft", authorUserId: 9 }));
    storage.updateVendorBillStatus.mockResolvedValue(makeBill({ status: "verified", authorUserId: 9 }));

    const verifyResponse = await request(app).patch("/api/vendor-bills/7/status").send({ status: "verified" });
    expect(verifyResponse.status).toBe(200);
    expect(storage.updateVendorBillStatus).toHaveBeenCalledWith(7, "verified", "Audit User", undefined);

    storage.updateVendorBillStatus.mockClear();
    storage.getVendorBill.mockResolvedValue(makeBill({ status: "verified", authorUserId: 10, verifiedBy: "Verifier" }));
    storage.getAuditLogs.mockResolvedValue([{ userId: 8, newValues: { status: "verified" } }]);
    const approveWithoutTick = await request(app).patch("/api/vendor-bills/7/status").send({ status: "approved" });
    expect(approveWithoutTick.status).toBe(403);
    expect(storage.updateVendorBillStatus).not.toHaveBeenCalled();
  });

  it("blocks bill raiser and verifier approval except for the Owner", async () => {
    fx.role = "engineer";
    fx.featureAccess = vendorBillFeatureState({ approve: true });
    storage.getVendorBill.mockResolvedValue(makeBill({ status: "verified", authorUserId: 9 }));

    let response = await request(app).patch("/api/vendor-bills/7/status").send({ status: "approved" });
    expect(response.status).toBe(403);
    expect(response.body.message).toBe("You cannot approve a bill you created.");

    storage.getVendorBill.mockResolvedValue(makeBill({ status: "verified", authorUserId: 10, verifiedBy: "Audit User" }));
    storage.getAuditLogs.mockResolvedValue([{ userId: 9, newValues: { status: "verified" } }]);
    response = await request(app).patch("/api/vendor-bills/7/status").send({ status: "approved" });
    expect(response.status).toBe(403);
    expect(response.body.message).toBe("You cannot approve a bill you verified.");

    fx.role = "owner";
    storage.updateVendorBillStatus.mockResolvedValue(makeBill({ status: "approved", authorUserId: 9 }));
    response = await request(app).patch("/api/vendor-bills/7/status").send({ status: "approved" });
    expect(response.status).toBe(200);
    expect(storage.updateVendorBillStatus).toHaveBeenCalledWith(7, "approved", "Audit User", undefined);
  });

  it("requires Final access, rather than Approve access, to mark a bill paid", async () => {
    fx.role = "engineer";
    storage.getVendorBill.mockResolvedValue(makeBill({ status: "approved", authorUserId: 10 }));
    fx.featureAccess = vendorBillFeatureState({ final: true });
    storage.updateVendorBillStatus.mockResolvedValue(makeBill({ status: "paid", amountPaid: 100 }));

    let response = await request(app).patch("/api/vendor-bills/7/status").send({ status: "paid", amountPaid: 100 });
    expect(response.status).toBe(200);

    storage.updateVendorBillStatus.mockClear();
    fx.featureAccess = vendorBillFeatureState({ approve: true });
    response = await request(app).patch("/api/vendor-bills/7/status").send({ status: "paid", amountPaid: 100 });
    expect(response.status).toBe(403);
    expect(storage.updateVendorBillStatus).not.toHaveBeenCalled();
  });

  it("limits attention corrections to Owners and audits each isolated correction", async () => {
    fx.role = "manager";
    let response = await request(app).get("/api/vendor-bills/attention");
    expect(response.status).toBe(403);
    expect(storage.getVendorBills).not.toHaveBeenCalled();

    fx.role = "admin";
    response = await request(app).get("/api/vendor-bills/attention");
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: "owner_required" });

    fx.role = "owner";
    const siteBefore = makeBill({ siteId: null, siteScopeConfirmed: null });
    const siteAfter = makeBill({ siteId: null, siteScopeConfirmed: true });
    storage.getVendorBill.mockResolvedValue(siteBefore);
    storage.correctVendorBillSiteScope.mockResolvedValue({ before: siteBefore, after: siteAfter });
    response = await request(app).patch("/api/vendor-bills/7/attention/site").send({ siteId: null });
    expect(response.status).toBe(200);
    expect(storage.correctVendorBillSiteScope).toHaveBeenCalledWith(7, null);
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      module: "vendor_bills", transactionId: 7, action: "site_scope_corrected",
      oldValues: { siteId: null, siteScopeConfirmed: null },
      newValues: { siteId: null, siteScopeConfirmed: true }, userId: 9,
    }));

    const periodBefore = makeBill({ periodFrom: null, periodTo: null });
    const periodAfter = makeBill({ periodFrom: "2026-09-01", periodTo: "2026-09-30" });
    storage.correctVendorBillPeriod.mockResolvedValue({ before: periodBefore, after: periodAfter });
    response = await request(app).patch("/api/vendor-bills/7/attention/period")
      .send({ periodFrom: "2026-09-01", periodTo: "2026-09-30" });
    expect(response.status).toBe(200);
    expect(storage.correctVendorBillPeriod).toHaveBeenCalledWith(7, "2026-09-01", "2026-09-30");
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      action: "billing_period_corrected",
      oldValues: { periodFrom: null, periodTo: null },
      newValues: { periodFrom: "2026-09-01", periodTo: "2026-09-30" },
    }));

    const paidBefore = makeBill({ status: "paid", amountPaid: null, totalAmount: 100, netPayableAmount: 90 });
    const paidAfter = makeBill({ status: "paid", amountPaid: 0, totalAmount: 100, netPayableAmount: 90 });
    storage.recordMissingVendorBillPaidAmount.mockResolvedValue({ before: paidBefore, after: paidAfter });
    response = await request(app).patch("/api/vendor-bills/7/attention/paid-amount").send({ amountPaid: 0 });
    expect(response.status).toBe(200);
    expect(storage.recordMissingVendorBillPaidAmount).toHaveBeenCalledWith(7, 0);
    expect(response.body.status).toBe("paid");
    expect(response.body.totalAmount).toBe(100);
    expect(response.body.netPayableAmount).toBe(90);
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      action: "paid_amount_recorded",
      oldValues: { amountPaid: null },
      newValues: { amountPaid: 0 },
    }));
  });

  it("returns flagged payer text and audits the per-bill ALPS confirmation", async () => {
    fx.role = "manager";
    let response = await request(app).patch("/api/vendor-bills/7/attention/payer-confirmation")
      .send({ paymentAccountKey: "alps_infra_works" });
    expect(response.status).toBe(403);
    expect(storage.confirmVendorBillAlpsPayer).not.toHaveBeenCalled();

    fx.role = "owner";
    const before = makeBill({
      paidBy: " ALPS INFRA WORKS ",
      paymentAccountKey: null,
      status: "paid",
      amountPaid: 40,
      netPayableAmount: 90,
      siteScopeConfirmed: true,
      periodFrom: "2026-09-01",
      periodTo: "2026-09-30",
      calculationSnapshot: { frozenTotal: 90 },
    });
    const after = {
      ...before,
      paidBy: "alps",
      paymentAccountKey: "alps_infra_works",
    };
    storage.getVendorBills.mockResolvedValueOnce([before]);
    response = await request(app).get("/api/vendor-bills/attention");
    expect(response.status).toBe(200);
    expect(response.body.rows[0]).toMatchObject({
      paidBy: " ALPS INFRA WORKS ",
      kinds: ["payer_text_needs_confirming"],
    });

    response = await request(app).patch("/api/vendor-bills/7/attention/payer-confirmation")
      .send({ paymentAccountKey: "alps_infra_works", amountPaid: 0 });
    expect(response.status).toBe(400);
    expect(storage.confirmVendorBillAlpsPayer).not.toHaveBeenCalled();

    storage.confirmVendorBillAlpsPayer.mockResolvedValueOnce({ before, after });
    response = await request(app).patch("/api/vendor-bills/7/attention/payer-confirmation")
      .send({ paymentAccountKey: "alps_infra_works" });
    expect(response.status).toBe(200);
    expect(storage.confirmVendorBillAlpsPayer).toHaveBeenLastCalledWith(7, "alps_infra_works");
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      module: "vendor_bills",
      transactionId: 7,
      action: "alps_payer_confirmed",
      oldValues: { paidBy: " ALPS INFRA WORKS ", paymentAccountKey: null },
      newValues: { paidBy: "alps", paymentAccountKey: "alps_infra_works" },
      userId: 9,
    }));
  });

  it("reserves recorded amount and site corrections for Owners, requires reasons, and audits the narrow changes", async () => {
    fx.role = "admin";
    let response = await request(app).patch("/api/vendor-bills/7/owner-correction/paid-amount")
      .send({ amountPaid: 60, reason: "Corrected from bank advice." });
    expect(response.status).toBe(403);
    response = await request(app).patch("/api/vendor-bills/7/owner-correction/site")
      .send({ siteId: 2, reason: "Corrected site." });
    expect(response.status).toBe(403);
    expect(storage.correctRecordedVendorBillPaidAmount).not.toHaveBeenCalled();
    expect(storage.correctRecordedVendorBillSiteScope).not.toHaveBeenCalled();

    fx.role = "owner";
    response = await request(app).patch("/api/vendor-bills/7/owner-correction/paid-amount")
      .send({ amountPaid: 60 });
    expect(response.status).toBe(400);
    response = await request(app).patch("/api/vendor-bills/7/owner-correction/site")
      .send({ siteId: 2, reason: "   " });
    expect(response.status).toBe(400);
    expect(storage.correctRecordedVendorBillPaidAmount).not.toHaveBeenCalled();
    expect(storage.correctRecordedVendorBillSiteScope).not.toHaveBeenCalled();

    const paidAt = "2026-10-03T08:00:00.000Z";
    const verifiedAt = "2026-10-02T08:00:00.000Z";
    const approvedAt = "2026-10-02T09:00:00.000Z";
    const amountBefore = makeBill({
      status: "paid", amountPaid: 40, netPayableAmount: 90,
      paidAt, verifiedAt, approvedAt, calculationSnapshot: { frozenTotal: 90 },
    });
    const amountAfter = { ...amountBefore, amountPaid: 60 };
    storage.correctRecordedVendorBillPaidAmount.mockResolvedValue({ before: amountBefore, after: amountAfter });
    response = await request(app).patch("/api/vendor-bills/7/owner-correction/paid-amount")
      .send({ amountPaid: 60, reason: "Matched the signed bank advice." });
    expect(response.status).toBe(200);
    expect(storage.correctRecordedVendorBillPaidAmount).toHaveBeenCalledWith(7, 60);
    expect(storage.updateVendorBill).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({ amountPaid: 60, status: "paid", paidAt, verifiedAt, approvedAt });
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      module: "vendor_bills",
      transactionId: 7,
      action: "recorded_paid_amount_corrected",
      oldValues: { amountPaid: 40 },
      newValues: { amountPaid: 60 },
      reason: "Matched the signed bank advice.",
      userId: 9,
      userRole: "owner",
    }));

    const siteBefore = makeBill({
      status: "paid", amountPaid: 60, siteId: 1, siteScopeConfirmed: true,
      paidAt, verifiedAt, approvedAt, calculationSnapshot: { frozenTotal: 90 },
      items: [{ id: 70, billId: 7, amount: 100, siteName: "Site A" }],
    });
    const siteAfter = { ...siteBefore, siteId: 2, siteScopeConfirmed: true };
    storage.getSites.mockResolvedValue([{ id: 2, name: "Site B" }]);
    storage.correctRecordedVendorBillSiteScope.mockResolvedValue({ before: siteBefore, after: siteAfter });
    response = await request(app).patch("/api/vendor-bills/7/owner-correction/site")
      .send({ siteId: 2, reason: "The invoice belongs to Site B." });
    expect(response.status).toBe(200);
    expect(storage.correctRecordedVendorBillSiteScope).toHaveBeenCalledWith(7, 2);
    expect(storage.updateVendorBill).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      siteId: 2, siteScopeConfirmed: true, status: "paid", amountPaid: 60, paidAt, verifiedAt, approvedAt,
    });
    expect(storage.logAudit).toHaveBeenLastCalledWith(expect.objectContaining({
      module: "vendor_bills",
      transactionId: 7,
      action: "recorded_site_scope_corrected",
      oldValues: { siteId: 1, siteScopeConfirmed: true },
      newValues: { siteId: 2, siteScopeConfirmed: true },
      reason: "The invoice belongs to Site B.",
      userId: 9,
      userRole: "owner",
    }));
  });
});
