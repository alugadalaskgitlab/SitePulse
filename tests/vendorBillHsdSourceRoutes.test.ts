import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer } from "http";
import request from "supertest";

const fx = vi.hoisted(() => ({
  role: "admin",
  equipment: [] as any[],
  vendors: [] as any[],
  auditLogs: [] as any[],
  activities: [] as any[],
  cards: [] as any[],
  existing: null as any,
  saved: null as any,
}));

vi.mock("../server/push", () => ({
  sendPushToSection: vi.fn().mockResolvedValue(undefined),
  sendPushToAll: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../server/auth", async importOriginal => {
  const actual = await importOriginal<typeof import("../server/auth")>();
  const inject = (req: any, _res: any, next: any) => {
    req.authUser = {
      id: 9, username: "bill-test", fullName: "Bill Test", role: fx.role,
      isAdmin: fx.role === "admin", isOwner: fx.role === "owner", isActive: true,
      allSitesAccess: true,
    };
    req.authPermissions = {};
    req.session = { role: fx.role, username: "bill-test", userId: 9 };
    next();
  };
  return { ...actual, requireAuth: inject, optionalAuth: inject };
});
vi.mock("../server/db", async () => {
  const { getTableName } = await vi.importActual<typeof import("drizzle-orm")>("drizzle-orm");
  return {
    db: {
      select: () => ({
        from: (table: any) => {
          const tableName = getTableName(table);
          if (tableName === "equipment_master") return { where: async () => fx.equipment };
          if (tableName === "vendors") return fx.vendors;
          if (tableName === "audit_logs") return { where: () => ({ orderBy: async () => fx.auditLogs }) };
          return { where: async () => [] };
        },
      }),
    },
  };
});
vi.mock("../server/storage", () => {
  const methods: Record<string, any> = {};
  const storageProxy = new Proxy(methods, {
    get(target, prop: string) {
      if (!(prop in target)) target[prop] = vi.fn().mockResolvedValue([]);
      return target[prop];
    },
  });
  return { storage: storageProxy };
});

const vendor = "G SANGANNA";
const dates = ["2026-09-17", "2026-09-18", "2026-09-19"];
const registrations = ["TS15UF 4983", "TS15UF 4984"];
const dieselAmounts = [920.57, 1900, 1867.25, 1046.1, 1900, 5601.76];
const dieselLitres = [8.8, 10, 10, 10, 10, 30];
const dieselRates = [104.61, 190, 186.7253, 104.61, 190, 186.7253];
const expectedTotal = 43235.68;

function billFixture() {
  const equipment = registrations.map((registrationNumber, index) => ({
    id: 91 + index,
    name: `TIPPER ${4983 + index}`,
    registrationNumber,
    ownership: "hired",
    vendorName: "SANGANNA",
    hireDieselResponsibility: "vendor_hlc_norm",
  }));
  const usage = [[22, 25, 25], [25, 25, 75]];
  const activityRows = [
    ...equipment.flatMap(vehicle => dates.map((date, index) => ({
      source: "dpr_log",
      sourceId: vehicle.id * 100 + index + 1,
      equipmentId: vehicle.id,
      businessDate: date,
      site: "ALLADURG",
      hoursOrKmRun: usage[vehicle.id - 91][index],
    }))),
    { source: "diesel_rate", sourceId: 201, businessDate: "2026-09-16", date: "2026-09-16", rate: 104.61, qtyPurchased: 500 },
    { source: "diesel_rate", sourceId: 202, businessDate: "2026-09-18", date: "2026-09-18", rate: 190, qtyPurchased: 500 },
    { source: "diesel_rate", sourceId: 203, businessDate: "2026-09-19", date: "2026-09-19", rate: 186.7253, qtyPurchased: 500 },
  ];
  const groups = equipment.flatMap(vehicle => dates.map(date => ({
    id: `hire-pull-${vehicle.id}-${date}-91`,
    equipmentId: vehicle.id,
    periodFrom: date,
    periodTo: date,
    basis: "daily",
    rate: 5000,
    rateCardId: 91,
    siteName: "SITE: ALLADURG",
    dailyDecisions: [],
  })));
  const hireLines = groups.map((group, index) => ({
    date: group.periodFrom,
    category: "equipment",
    description: `Tipper | ${registrations[Math.floor(index / 3)]}`,
    qty: 1,
    unit: "DAYS",
    rate: 5000,
    amount: 5000,
    source: "hire_group",
    sourceType: "hire_group",
    equipmentId: group.equipmentId,
    siteName: group.siteName,
    hireGroupId: group.id,
  }));
  const dieselLines = groups.map((group, index) => ({
    date: group.periodFrom,
    category: "equipment",
    description: `Diesel reimbursement · ${registrations[Math.floor(index / 3)]}`,
    qty: dieselLitres[index],
    unit: "L",
    rate: dieselRates[index],
    amount: dieselAmounts[index],
    source: `auto:hire_hsd_reimbursement:${group.id}:${group.periodFrom}`,
    sourceType: "hire_hsd_reimbursement",
    sourceId: group.equipmentId,
    equipmentId: group.equipmentId,
    siteName: group.siteName,
    hireGroupId: group.id,
  }));
  const items = [...hireLines, ...dieselLines];
  const decisions = groups.map(group => ({
    equipmentId: group.equipmentId,
    date: group.periodFrom,
    decision: "accept",
  }));
  return {
    equipment,
    activityRows,
    rateCard: {
      id: 91, vendorName: vendor, category: "equipment_hire", itemKey: "EQ_HIRE_TIPPER_DAILY",
      itemLabel: "Tipper daily", unit: "DAYS", rate: 5000, hireBasis: "daily",
      hireDieselScope: "vendor_hlc_norm", hireDieselNorm: 2.5, hireDieselNormUnit: "km/L",
    },
    groups,
    items,
    decisions,
    body: {
      billNo: "VB-GS-2026-09",
      billDate: "2026-09-30",
      periodFrom: dates[0],
      periodTo: dates[2],
      billType: "equipment",
      vendorName: vendor,
      siteId: null,
      status: "draft",
      totalAmount: expectedTotal,
      items,
      hireGroups: groups,
      vendorHsdReimbursementDecisions: decisions,
    },
  };
}

let app: express.Express;
let storage: any;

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
  const data = billFixture();
  fx.equipment = data.equipment;
  fx.vendors = [{ id: 84, name: vendor, isActive: true }];
  fx.auditLogs = [];
  fx.activities = data.activityRows;
  fx.cards = [data.rateCard];
  fx.existing = null;
  fx.saved = null;

  storage.getVendorBill.mockImplementation(async () => fx.existing);
  storage.getVendorBills.mockResolvedValue([]);
  storage.getVendorBillAutoItems.mockResolvedValue([]);
  storage.getVendorBillHireActivities.mockImplementation(async () => fx.activities);
  storage.getVendorRateCards.mockImplementation(async () => fx.cards);
  storage.resolveVendorAliases.mockResolvedValue([vendor, "SANGANNA"]);
  storage.getHireStatement.mockResolvedValue(null);
  storage.getSites.mockResolvedValue([]);
  storage.getUserSiteAccess.mockResolvedValue([]);
  storage.getUserPermittedSiteIds.mockResolvedValue([]);
  storage.getAuditLogs.mockResolvedValue([]);
  storage.logAudit.mockImplementation(async (entry: any) => entry);
  const persist = async (input: any, id: number) => {
    const saved = {
      ...input,
      id,
      isCancelled: false,
      items: input.items.map((item: any, index: number) => ({ ...item, id: index + 1, billId: id })),
      hireStatements: [],
    };
    fx.saved = saved;
    return saved;
  };
  storage.createVendorBill.mockImplementation((input: any) => persist(input, 301));
  storage.updateVendorBill.mockImplementation((_id: number, input: any) => persist(input, 301));
});

describe("HIRE-BILL-SAVE-01C HSD source-prefix routing", () => {
  it("creates and updates the six-hire, six-diesel bill after request parsing strips sourceType", async () => {
    const data = billFixture();
    const created = await request(app).post("/api/vendor-bills").send(data.body);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.totalAmount).toBe(expectedTotal);
    expect(created.body.items).toHaveLength(12);
    expect(storage.createVendorBill).toHaveBeenCalledTimes(1);
    const createInput = storage.createVendorBill.mock.calls[0][0];
    expect(createInput.items).toHaveLength(12);
    expect(createInput.items.filter((item: any) =>
      String(item.source || "").startsWith("auto:hire_hsd_reimbursement:"),
    )).toHaveLength(6);
    expect(createInput.items.filter((item: any) => item.sourceType != null)).toHaveLength(0);

    fx.existing = created.body;
    const updated = await request(app).put("/api/vendor-bills/301").send({
      ...data.body,
      reason: "Verified line items",
    });
    expect(updated.status).toBe(200);
    expect(updated.body.totalAmount).toBe(expectedTotal);
    expect(updated.body.items).toHaveLength(12);
    const updateInput = storage.updateVendorBill.mock.calls[0][1];
    expect(updateInput.items.filter((item: any) =>
      String(item.source || "").startsWith("auto:hire_hsd_reimbursement:"),
    )).toHaveLength(6);
    expect(updateInput.items.filter((item: any) => item.sourceType != null)).toHaveLength(0);
  });

  it("accepts equipment linked to the bill vendor even when its typed owner differs", async () => {
    const data = billFixture();
    fx.auditLogs = data.equipment.map((equipment, index) => ({
      id: index + 1,
      module: "equipment_master",
      action: "confirm_vendor_identity",
      transactionId: equipment.id,
      newValues: { vendorId: 84, recordedName: "SANGANNA" },
    }));
    const response = await request(app).post("/api/vendor-bills").send(data.body);
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(response.body.items).toHaveLength(12);
  });

  it("rejects equipment linked to a different vendor with its vehicle and date", async () => {
    const data = billFixture();
    fx.vendors.push({ id: 85, name: "OTHER VENDOR", isActive: true });
    fx.auditLogs = data.equipment.map((equipment, index) => ({
      id: index + 1,
      module: "equipment_master",
      action: "confirm_vendor_identity",
      transactionId: equipment.id,
      newValues: { vendorId: 85, recordedName: "SANGANNA" },
    }));
    const response = await request(app).post("/api/vendor-bills").send(data.body);
    expect(response.status).toBe(400);
    expect(response.body.message).toContain("TS15UF 4983");
    expect(response.body.message).toContain("2026-09-17");
    expect(response.body.message).toContain("no longer matches this vendor");
    expect(storage.createVendorBill).not.toHaveBeenCalled();
  });

  it.each([
    ["litres", (item: any) => ({ ...item, qty: Number(item.qty) + 1 })],
    ["amount", (item: any) => ({ ...item, amount: Number(item.amount) + 1 })],
  ])("rejects tampered diesel %s with vehicle and date", async (_field, tamper) => {
    const data = billFixture();
    const items = data.items.map((item, index) => index === 6 ? tamper(item) : item);
    const response = await request(app).post("/api/vendor-bills").send({ ...data.body, items });
    expect(response.status).toBe(400);
    expect(response.body.message).toContain("TS15UF 4983");
    expect(response.body.message).toContain("2026-09-17");
    expect(storage.createVendorBill).not.toHaveBeenCalled();
  });
});
