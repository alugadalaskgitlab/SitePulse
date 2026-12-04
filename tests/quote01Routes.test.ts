import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer } from "http";
import request from "supertest";

const fx = vi.hoisted(() => ({
  authUser: { id: 10, fullName: "Site Owner", isOwner: true, role: "owner" },
  createQuotation: vi.fn(),
  getQuotations: vi.fn(),
  getQuotation: vi.fn(),
  approveQuotation: vi.fn(),
  returnQuotation: vi.fn(),
}));

vi.mock("../server/storage", () => {
  const methods: Record<string, any> = {
    createQuotation: fx.createQuotation,
    getQuotations: fx.getQuotations,
    getQuotation: fx.getQuotation,
    approveQuotation: fx.approveQuotation,
    returnQuotation: fx.returnQuotation,
  };
  const storage = new Proxy(methods, {
    get(target, key: string) {
      if (!(key in target)) target[key] = vi.fn().mockResolvedValue([]);
      return target[key];
    },
  });
  class WorkflowError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) {
      super(message);
    }
  }
  class GenericError extends Error {}
  return {
    storage,
    QuotationWorkflowError: WorkflowError,
    StockShortageError: GenericError,
    DispatchToleranceError: GenericError,
    DispatchBorrowingSettledError: GenericError,
    EquipmentIncomingConflictError: GenericError,
    InsufficientPlantStockError: GenericError,
    InvalidDieselPhysicalStockError: GenericError,
    InvalidStockTransferQuantityError: GenericError,
    InvalidDieselSourceError: GenericError,
    DieselReceiptExceedsRemainingError: GenericError,
    InvalidLinkedDieselRequirementError: GenericError,
    CutFillInsufficientAvailabilityError: GenericError,
    CutFillValidationError: GenericError,
    AttachmentReferenceError: GenericError,
    InitialScopeCorrectionBlockedError: GenericError,
    ScopeChangedDuringPlanningError: GenericError,
    DprProjectMismatchError: GenericError,
    PushSubscriptionOwnershipError: GenericError,
    PurchaseIndentRouteCorrectionConflictError: GenericError,
    assertValidDieselPhysicalStock: vi.fn(),
    assertValidDieselSourceForQuantity: vi.fn(),
    isRecipeManualOverrideError: vi.fn().mockReturnValue(false),
  };
});

const query = () => {
  const builder: any = {
    from: () => builder,
    innerJoin: () => builder,
    leftJoin: () => builder,
    where: () => builder,
    orderBy: () => builder,
    groupBy: () => builder,
    limit: () => builder,
    for: () => builder,
    then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve([]).then(resolve, reject),
  };
  return builder;
};

vi.mock("../server/db", () => ({
  db: {
    select: vi.fn(() => query()),
    execute: vi.fn().mockResolvedValue({ rows: [] }),
    insert: vi.fn(() => ({ values: () => ({ returning: vi.fn().mockResolvedValue([]) }) })),
    update: vi.fn(() => ({ set: () => ({ where: () => ({ returning: vi.fn().mockResolvedValue([]) }) }) })),
    delete: vi.fn(() => ({ where: vi.fn().mockResolvedValue({ rowCount: 0 }) })),
    transaction: vi.fn(),
  },
}));

vi.mock("../server/push", () => ({
  sendPushToAll: vi.fn().mockResolvedValue(undefined),
  sendPushToAudience: vi.fn().mockResolvedValue(undefined),
  sendPushToSection: vi.fn().mockResolvedValue(undefined),
  sendPushToRaiser: vi.fn().mockResolvedValue(undefined),
  sendTestPush: vi.fn().mockResolvedValue(undefined),
  initPush: vi.fn(),
}));

vi.mock("../server/auth", () => ({
  requireAuth: (req: Request, _res: Response, next: NextFunction) => {
    (req as any).authUser = fx.authUser;
    (req as any).authPermissions = {};
    next();
  },
  isPublicApiPath: vi.fn().mockReturnValue(false),
  isOptionalAuthPath: vi.fn().mockReturnValue(false),
  optionalAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  lookupSessionFromCookie: vi.fn(),
  loadUserPermissionsMatrix: vi.fn(),
}));

vi.mock("../server/auth-routes", () => ({
  registerAuthRoutes: vi.fn(),
  assertAdmin: () => true,
  assertEdit: () => true,
  assertView: () => true,
  assertViewEither: () => true,
  assertAuthed: () => true,
  assertCreate: () => true,
  assertCreateOrEdit: () => true,
  assertCreateEither: () => true,
  assertApprove: () => true,
  assertDeleteOrCancel: () => true,
  currentUserName: () => "Site Owner",
}));

import { registerRoutes, setEarthworkSchemaReady } from "../server/routes";

let app: express.Express;
beforeEach(async () => {
  vi.clearAllMocks();
  fx.authUser = { id: 10, fullName: "Site Owner", isOwner: true, role: "owner" };
  fx.createQuotation.mockResolvedValue({ id: 41, estimateId: 7, status: "submitted", submittedByName: "Site Owner" });
  fx.getQuotations.mockResolvedValue([]);
  fx.getQuotation.mockResolvedValue({ id: 41, quoteNo: "HLC/QTN/2026-27/0001", status: "approved" });
  fx.approveQuotation.mockResolvedValue({ id: 41, status: "approved" });
  fx.returnQuotation.mockResolvedValue({ id: 41, status: "returned" });
  app = express();
  app.use(express.json());
  setEarthworkSchemaReady(true);
  await registerRoutes(createServer(), app);
});

describe("QUOTE-01 quotation routes", () => {
  it("allows an estimator to submit a quotation from a saved estimate", async () => {
    fx.authUser = null as any;
    const roleSignature = createHmac("sha256", process.env.SESSION_SECRET || "")
      .update("manager").digest("hex");
    const response = await request(app).post("/api/quotations")
      .set("Cookie", `hlc_est_role=manager.${roleSignature}`)
      .send({
        estimateId: 7,
        content: { savedState: { inputs: {}, sites: [] }, party: "Roads Client", specificationText: "BC 30 mm" },
      });
    expect(response.status).toBe(201);
    expect(response.body.status).toBe("submitted");
    expect(fx.createQuotation).toHaveBeenCalledWith({
      estimateId: 7,
      content: { savedState: { inputs: {}, sites: [] }, party: "Roads Client", specificationText: "BC 30 mm" },
      submittedBy: null,
      submittedByName: "Estimator Manager",
    });
  });

  it("blocks non-Owners from approval and return and permits the Owner actions", async () => {
    fx.authUser = { id: 12, fullName: "Estimator", isOwner: false, role: "manager" };
    const deniedApproval = await request(app).post("/api/quotations/41/approve").send({ signed: false, markedDraft: false });
    const deniedReturn = await request(app).post("/api/quotations/41/return").send({ note: "Please revise." });
    expect(deniedApproval.status).toBe(403);
    expect(deniedReturn.status).toBe(403);
    expect(fx.approveQuotation).not.toHaveBeenCalled();
    expect(fx.returnQuotation).not.toHaveBeenCalled();

    fx.authUser = { id: 10, fullName: "Site Owner", isOwner: true, role: "owner" };
    const approved = await request(app).post("/api/quotations/41/approve").send({ signed: true, markedDraft: true });
    const returned = await request(app).post("/api/quotations/41/return").send({ note: "Please revise." });
    expect(approved.status).toBe(200);
    expect(returned.status).toBe(200);
    expect(fx.approveQuotation).toHaveBeenCalledWith(41, {
      approvedByName: "Site Owner", signed: true, markedDraft: true,
    });
    expect(fx.returnQuotation).toHaveBeenCalledWith(41, {
      returnedByName: "Site Owner", note: "Please revise.",
    });
  });

  it("refuses update and delete requests with an approved-quotation lock message", async () => {
    const update = await request(app).put("/api/quotations/41").send({ content: {} });
    const remove = await request(app).delete("/api/quotations/41");
    expect(update.status).toBe(409);
    expect(remove.status).toBe(409);
    expect(update.body.message).toContain("Approved quotations are locked");
    expect(remove.body.message).toContain("cannot be changed or deleted");
  });
});
