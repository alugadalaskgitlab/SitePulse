import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createServer } from "node:http";
import request from "supertest";

const actor = {
  permissions: {} as Record<string, Record<string, boolean>>,
  featureAccess: null as any,
  id: 51,
  admin: false,
  owner: false,
};
vi.mock("../server/auth", async (importOriginal) => {
  const original = await importOriginal<typeof import("../server/auth")>();
  const inject = (req: any, _res: any, next: any) => {
    req.authUser = { id: actor.id, username: "synthetic-user", fullName: "Synthetic User", isAdmin: actor.admin, isOwner: actor.owner };
    req.authPermissions = actor.permissions;
    if (actor.featureAccess) req.authFeatureAccess = actor.featureAccess;
    next();
  };
  return { ...original, requireAuth: inject, optionalAuth: inject };
});
vi.mock("../server/push", () => ({
  sendPushToAll: vi.fn().mockResolvedValue(undefined),
  sendPushToAudience: vi.fn().mockResolvedValue(undefined),
  sendPushToSection: vi.fn().mockResolvedValue(undefined),
  sendPushToRaiser: vi.fn().mockResolvedValue(undefined),
  sendTestPush: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../server/vendorNameResolution", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../server/vendorNameResolution")>();
  return {
    ...actual,
    resolveVendorNameMatch: async (name: string, executor?: any) =>
      String(name).trim().toUpperCase() === "SYNTHETIC SUPPLIER"
        ? { vendorId: 99, canonicalName: "Synthetic supplier", variants: ["SYNTHETIC SUPPLIER"] }
        : null,
  };
});
vi.mock("../server/storage", () => {
  const methods: Record<string, ReturnType<typeof vi.fn>> = {};
  const storage = new Proxy(methods, {
    get(target, key: string) {
      if (!(key in target)) target[key] = vi.fn().mockResolvedValue([]);
      return target[key];
    },
  });
  methods.createSite = vi.fn(async input => ({ id: 7, ...input }));
  methods.updateSite = vi.fn(async (id, input) => ({ id, ...input }));
  methods.getSites = vi.fn(async () => [{ id: 7, name: "Synthetic site", tallyCostCentreName: null }]);
  methods.seedSitesFromDprs = vi.fn(async () => 0);
  methods.createPlantReport = vi.fn(async input => ({ id: 7, ...input }));
  methods.updatePlantReport = vi.fn(async (id, input) => ({ id, ...input }));
  methods.createNotification = vi.fn(async input => ({ id: 7, ...input }));
  methods.addVendorAlias = vi.fn(async (canonicalName, alias) => ({ id: 7, canonicalName, alias }));
  methods.upsertVendorRateCard = vi.fn(async input => ({ id: 7, ...input }));
  methods.updateVendorRateCardById = vi.fn(async (id, fields) => ({ id, category: "equipment", ...fields }));
  methods.deleteVendorRateCard = vi.fn(async () => true);
  methods.deleteVendorRateCards = vi.fn(async (ids: number[]) => ids.map(id => ({ id })));
  methods.createConcreteEstimate = vi.fn(async input => ({ id: 7, ...input }));
  methods.getConcreteEstimate = vi.fn(async () => ({ id: 7, createdBy: 51 }));
  methods.updateConcreteEstimate = vi.fn(async (id, input) => ({ id, ...input }));
  methods.createConcreteEstimateV2 = vi.fn(async input => ({ id: 7, ...input }));
  methods.getConcreteEstimateV2 = vi.fn(async () => ({ id: 7, createdBy: 51 }));
  methods.updateConcreteEstimateV2 = vi.fn(async (id, input) => ({ id, ...input }));
  return { storage };
});

let app: express.Express;
let storage: any;
beforeAll(async () => {
  ({ storage } = await import("../server/storage"));
  const { registerRoutes } = await import("../server/routes");
  app = express();
  app.use(express.json());
  await registerRoutes(createServer(app), app);
}, 30_000);
beforeEach(() => {
  actor.permissions = {};
  actor.id = 51;
  actor.admin = false;
  actor.owner = false;
  actor.featureAccess = null;
  vi.clearAllMocks();
});

const routes = [
  { method: "post", path: "/api/sites", action: "create", key: "sites_plants_manage", storage: "createSite", body: { name: "Synthetic site" } },
  { method: "patch", path: "/api/sites/7", action: "edit", key: "sites_plants_manage", storage: "updateSite", body: { name: "Synthetic edited site" } },
  { method: "post", path: "/api/sites/seed", action: "create", key: "sites_plants_manage", storage: "seedSitesFromDprs", body: {} },
  { method: "post", path: "/api/plant", action: "create", key: "sites_plants_manage", storage: "createPlantReport", body: { date: "2026-08-15", siteName: "Synthetic site", production: [] } },
  { method: "patch", path: "/api/plant/7", action: "edit", key: "sites_plants_manage", storage: "updatePlantReport", body: { date: "2026-08-15", siteName: "Synthetic site", production: [] } },
  { method: "post", path: "/api/vendor-aliases", action: "create", key: "vendor_masters_manage", storage: "addVendorAlias", body: { canonicalName: "Synthetic supplier", alias: "Synthetic alternate" } },
  { method: "post", path: "/api/vendor-rate-cards", action: "create", key: "vendor_masters_manage", storage: "upsertVendorRateCard", body: { vendorName: "Synthetic supplier", rate: 10 } },
  { method: "post", path: "/api/vendor-rate-cards/bulk-upsert", action: "create", key: "vendor_masters_manage", storage: "upsertVendorRateCard", body: { items: [{ vendorName: "Synthetic supplier", rate: 10 }] } },
  { method: "post", path: "/api/concrete-estimates", action: "create", key: "concrete_estimates_manage", storage: "createConcreteEstimate", body: { name: "Synthetic estimate", state: {} } },
  { method: "patch", path: "/api/concrete-estimates/7", action: "edit", key: "concrete_estimates_manage", storage: "updateConcreteEstimate", body: { name: "Synthetic revision" } },
  { method: "post", path: "/api/concrete/v2/estimates", action: "create", key: "concrete_estimates_manage", storage: "createConcreteEstimateV2", body: { name: "Synthetic estimate v2", state: {} } },
  { method: "patch", path: "/api/concrete/v2/estimates/7", action: "edit", key: "concrete_estimates_manage", storage: "updateConcreteEstimateV2", body: { name: "Synthetic revision v2" } },
  { method: "post", path: "/api/notifications", action: "create", key: "admin_notifications_manage", ownerOnly: true, storage: "createNotification", body: { type: "info", title: "Synthetic notice", message: "Synthetic message" } },
] as const;

async function call(route: typeof routes[number]) {
  return request(app)[route.method](route.path).send(route.body);
}

describe("PERM-01 B: actual handlers with mocked storage (no business DB writes)", () => {
  it.each(routes)("$method $path honors the precise action, legacy action, and rejects unrelated grants", async route => {
    actor.permissions = { [route.key]: { [route.action]: true } };
    if ("ownerOnly" in route && route.ownerOnly) {
      expect((await call(route)).status).toBe(403);
      expect(storage[route.storage]).not.toHaveBeenCalled();
    } else {
      expect((await call(route)).status).toBeLessThan(300);
      expect(storage[route.storage]).toHaveBeenCalled();
    }
    vi.clearAllMocks();

    actor.permissions = { admin_settings: { [route.action]: true } };
    expect((await call(route)).status).toBe(403);
    expect(storage[route.storage]).not.toHaveBeenCalled();
    vi.clearAllMocks();

    actor.permissions = { [route.key]: { [route.action === "create" ? "edit" : "create"]: true } };
    expect((await call(route)).status).toBe(403);
    expect(storage[route.storage]).not.toHaveBeenCalled();
    actor.permissions = { sites_plants_manage: { create: true, edit: true } };
    if (route.key !== "sites_plants_manage") {
      const response = await call(route);
      if (route.path === "/api/vendor-aliases") {
        expect(response.status).toBeLessThan(300);
        expect(storage[route.storage]).toHaveBeenCalled();
      } else {
        expect(response.status).toBe(403);
        expect(storage[route.storage]).not.toHaveBeenCalled();
      }
    }
    if ("ownerOnly" in route && route.ownerOnly) {
      actor.owner = true;
      actor.permissions = {};
      expect((await call(route)).status).toBeLessThan(300);
      expect(storage[route.storage]).toHaveBeenCalled();
    }
  });

  it("maps the legacy Masters grant without granting Rate Cards or Owner-only features", async () => {
    actor.permissions = { sites_plants_manage: { create: true, edit: true } };
    for (const route of routes) {
      const expected = route.key === "sites_plants_manage" || route.path === "/api/vendor-aliases"
        ? route.path === "/api/sites/seed" ? 200 : route.action === "create" ? 201 : 200
        : 403;
      expect((await call(route)).status).toBe(expected);
    }
  });

  it("uses Estimating Edit for estimate updates and still requires separate Cancel access for deletion", async () => {
    actor.permissions = { concrete_estimates_manage: { create: true, edit: true }, sites_plants_manage: { create: true, edit: true } };
    actor.id = 52;
    for (const path of ["/api/concrete-estimates/7", "/api/concrete/v2/estimates/7"]) {
      expect((await request(app).patch(path).send({ name: "Synthetic revision" })).status).toBeLessThan(300);
    }
    expect(storage.updateConcreteEstimate).toHaveBeenCalled();
    expect(storage.updateConcreteEstimateV2).toHaveBeenCalled();
    expect((await request(app).delete("/api/sites/7")).status).toBe(403);
    expect((await request(app).delete("/api/concrete-estimates/7")).status).toBe(403);
  });

  it("allows a non-Owner with Estimating View and returns 403 without the View tick", async () => {
    actor.featureAccess = {
      rolesConfigured: true,
      userRoles: [4],
      roleTicks: { 4: { estimating: { view: true } } },
      licensedModules: ["estimating"],
    };
    expect((await request(app).get("/api/concrete-estimates")).status).toBe(200);

    actor.featureAccess = {
      rolesConfigured: true,
      userRoles: [4],
      roleTicks: { 4: {} },
      licensedModules: ["estimating"],
    };
    expect((await request(app).get("/api/concrete-estimates")).status).toBe(403);
  });

  it("requires Rate Cards Cancel for DELETE even when Edit is granted", async () => {
    actor.permissions = { vendor_masters_manage: { edit: true } };
    let response = await request(app).delete("/api/vendor-rate-cards/7");
    expect(response.status).toBe(403);
    expect(storage.deleteVendorRateCard).not.toHaveBeenCalled();

    actor.permissions = { vendor_masters_manage: { delete: true } };
    response = await request(app).delete("/api/vendor-rate-cards/7");
    expect(response.status).toBe(200);
    expect(storage.deleteVendorRateCard).toHaveBeenCalledWith(7, expect.objectContaining({
      userId: 51, userName: "Synthetic User",
    }));
  });

  it("requires Rate Cards Cancel for bulk delete and passes selected IDs with actor", async () => {
    actor.permissions = { vendor_masters_manage: { edit: true } };
    expect((await request(app).post("/api/vendor-rate-cards/bulk-delete").send({ ids: [7, 8] })).status).toBe(403);
    expect(storage.deleteVendorRateCards).not.toHaveBeenCalled();

    actor.permissions = { vendor_masters_manage: { delete: true } };
    const response = await request(app).post("/api/vendor-rate-cards/bulk-delete").send({ ids: [7, 8] });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ deletedCount: 2, deletedIds: [7, 8] });
    expect(storage.deleteVendorRateCards).toHaveBeenCalledWith([7, 8], expect.objectContaining({
      userId: 51, userName: "Synthetic User",
    }));
  });

  it("rejects new rate cards for a name that is not linked to Vendor Master", async () => {
    actor.permissions = { vendor_masters_manage: { create: true } };
    const response = await request(app).post("/api/vendor-rate-cards").send({
      vendorName: "Unlinked supplier", category: "material", itemKey: "MAT_SAND_MT",
      itemLabel: "SAND", unit: "MT", rate: 100,
    });
    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Choose a Vendor Master vendor before saving cards.");
    expect(storage.upsertVendorRateCard).not.toHaveBeenCalled();
  });

  it("stores the Vendor Master ID on a newly saved rate card", async () => {
    actor.permissions = { vendor_masters_manage: { create: true } };
    const response = await request(app).post("/api/vendor-rate-cards").send({
      vendorName: "Synthetic supplier", category: "material", itemKey: "MAT_SAND_MT",
      itemLabel: "SAND", unit: "MT", rate: 100,
    });
    expect(response.status).toBe(201);
    expect(storage.upsertVendorRateCard).toHaveBeenCalledWith(expect.objectContaining({
      vendorName: "Synthetic supplier", vendorId: 99,
    }));
  });

  it("updates a loaded rate-card ID without re-running alias identity matching", async () => {
    actor.permissions = { vendor_masters_manage: { edit: true } };
    const fields = { itemKey: "EQ_ROLLER_HRS", itemLabel: "ROLLER - HOURLY HIRE", unit: "HRS", rate: 110 };
    const response = await request(app).patch("/api/vendor-rate-cards/41").send(fields);
    expect(response.status).toBe(200);
    expect(storage.updateVendorRateCardById).toHaveBeenCalledWith(41, fields);
    expect(storage.upsertVendorRateCard).not.toHaveBeenCalled();
  });
});