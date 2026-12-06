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
  getQuotationApproverNames: vi.fn(),
  recordQuotationShare: vi.fn(),
  deleteQuotation: vi.fn(),
  approveQuotation: vi.fn(),
  addQuotationSignature: vi.fn(),
  returnQuotation: vi.fn(),
  getSetting: vi.fn(),
  setSetting: vi.fn(),
}));

vi.mock("../server/storage", () => {
  const methods: Record<string, any> = {
    createQuotation: fx.createQuotation,
    getQuotations: fx.getQuotations,
    getQuotation: fx.getQuotation,
    getQuotationApproverNames: fx.getQuotationApproverNames,
    recordQuotationShare: fx.recordQuotationShare,
    deleteQuotation: fx.deleteQuotation,
    approveQuotation: fx.approveQuotation,
    addQuotationSignature: fx.addQuotationSignature,
    returnQuotation: fx.returnQuotation,
    getSetting: fx.getSetting,
    setSetting: fx.setSetting,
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
  fx.getQuotationApproverNames.mockResolvedValue(["Sunil Kumar"]);
  fx.recordQuotationShare.mockResolvedValue(undefined);
  fx.deleteQuotation.mockResolvedValue(true);
  fx.approveQuotation.mockResolvedValue({ id: 41, status: "approved" });
  fx.addQuotationSignature.mockResolvedValue({ id: 41, status: "approved", signed: true, markedDraft: false });
  fx.returnQuotation.mockResolvedValue({ id: 41, status: "returned" });
  fx.getSetting.mockResolvedValue(null);
  fx.setSetting.mockResolvedValue(undefined);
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

  it("refuses edits to approved quotations", async () => {
    const update = await request(app).put("/api/quotations/41").send({ content: {} });
    expect(update.status).toBe(409);
    expect(update.body.message).toContain("Approved quotations are locked");
  });

  it("allows only the Owner to add a signature to an approved quotation", async () => {
    fx.authUser = { id: 10, fullName: "Site Owner", isOwner: true, role: "owner" };
    fx.getSetting.mockResolvedValue(JSON.stringify({ signatureDataUrl: "data:image/png;base64,c2ln" }));
    const response = await request(app).post("/api/quotations/41/sign");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ signed: true, markedDraft: false });
    expect(fx.addQuotationSignature).toHaveBeenCalledWith(41, { signedByName: "Site Owner" });

    fx.authUser = { id: 12, fullName: "Estimator", isOwner: false, role: "manager" };
    const denied = await request(app).post("/api/quotations/41/sign");
    expect(denied.status).toBe(403);
    expect(denied.body.message).toContain("Sunil Kumar");
    expect(denied.body.message).not.toContain("Owner");
    expect(fx.addQuotationSignature).toHaveBeenCalledTimes(1);
  });

  it("does not mark a quotation signed when no saved signature is available", async () => {
    fx.authUser = { id: 10, fullName: "Site Owner", isOwner: true, role: "owner" };
    const response = await request(app).post("/api/quotations/41/sign");
    expect(response.status).toBe(409);
    expect(response.body.message).toContain("Save your signature");
    expect(fx.addQuotationSignature).not.toHaveBeenCalled();
  });

  it("keeps other approved quotation mutations blocked", async () => {
    const update = await request(app).patch("/api/quotations/41").send({ signed: true });
    expect(update.status).toBe(409);
    expect(update.body.error).toBe("QUOTATION_IMMUTABLE");
    expect(fx.addQuotationSignature).not.toHaveBeenCalled();
  });

  it("requires estimate-edit access to submit a revision", async () => {
    fx.authUser = null as any;
    const adminSignature = createHmac("sha256", process.env.SESSION_SECRET || "")
      .update("admin").digest("hex");
    const content = { savedState: { inputs: {}, sites: [] }, inputs: { party: { name: "Client" } } };
    const response = await request(app).post("/api/quotations")
      .set("Cookie", `hlc_est_role=admin.${adminSignature}`)
      .send({ estimateId: 7, content, revisionOf: 40 });
    expect(response.status).toBe(201);
    expect(fx.createQuotation).toHaveBeenCalledWith({
      estimateId: 7,
      content,
      submittedBy: null,
      submittedByName: "Estimator Admin",
      revisionOf: 40,
    });
  });

  it("omits a single signatory name when several Owner accounts exist", async () => {
    fx.getQuotations.mockResolvedValue([{ id: 41, status: "submitted", content: {} }]);
    fx.getQuotationApproverNames.mockResolvedValue(["Sunil Kumar", "Second Signatory"]);
    const response = await request(app).get("/api/quotations");
    expect(response.status).toBe(200);
    expect(response.body[0].approverName).toBeNull();
  });

  it("records share actions and refuses a superseded quotation export", async () => {
    fx.authUser = null as any;
    const roleSignature = createHmac("sha256", process.env.SESSION_SECRET || "")
      .update("manager").digest("hex");
    const recorded = await request(app).post("/api/quotations/41/shares")
      .set("Cookie", `hlc_est_role=manager.${roleSignature}`)
      .send({ action: "share" });
    expect(recorded.status).toBe(201);
    expect(fx.recordQuotationShare).toHaveBeenCalledWith(41, {
      action: "share",
      byUserId: null,
      byName: "Estimator Manager",
    });

    fx.authUser = { id: 10, fullName: "Sunil Kumar", isOwner: true, role: "owner" };
    fx.getQuotation.mockResolvedValue({
      id: 41,
      status: "approved",
      supersededByQuotationId: 42,
      content: { print: { party: {}, items: [], terms: [] } },
    });
    const exportResponse = await request(app).get("/api/quotations/41/export");
    expect(exportResponse.status).toBe(409);
    expect(exportResponse.body.message).toContain("superseded");
  });

  it("allows only the isOwner account to delete quotations", async () => {
    fx.authUser = { id: 12, fullName: "Estimator", isOwner: false, role: "manager" };
    const denied = await request(app).delete("/api/quotations/41");
    expect(denied.status).toBe(403);
    expect(denied.body.message).toContain("Sunil Kumar");
    expect(denied.body.message).not.toContain("Owner");
    expect(fx.deleteQuotation).not.toHaveBeenCalled();

    fx.authUser = { id: 10, fullName: "Site Owner", isOwner: true, role: "owner" };
    const deleted = await request(app).delete("/api/quotations/41");
    expect(deleted.status).toBe(200);
    expect(fx.deleteQuotation).toHaveBeenCalledWith(41);
  });
});

describe("QUOTE-02 quotation letterhead and export routes", () => {
  const signatureDataUrl = "data:image/png;base64,iVBORw0KGgo=";
  const savedLetterhead = {
    companyName: "HLC Roads",
    address1: "Road 1",
    emailLine: "office@example.test",
    logoDataUrl: "data:image/png;base64,bG9nbw==",
    signatoryName: "Site Owner",
    designation: "Director",
    phone: "040-12345678",
    signatureDataUrl,
    savedByName: "Site Owner",
    savedAt: "2026-11-30T04:53:00.000Z",
  };

  it("returns no signature from letterhead settings, even to the Owner", async () => {
    fx.getSetting.mockResolvedValue(JSON.stringify(savedLetterhead));
    const response = await request(app).get("/api/quotations/letterhead");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      companyName: "HLC Roads",
      hasSignature: true,
      savedByName: "Site Owner",
    });
    expect(response.body.signatureDataUrl).toBeUndefined();
  });

  it("lets an estimator read preview letterhead details without the signature", async () => {
    fx.authUser = { id: 12, fullName: "Estimator", isOwner: false, role: "manager" };
    fx.getSetting.mockResolvedValue(JSON.stringify(savedLetterhead));
    const managerSignature = createHmac("sha256", process.env.SESSION_SECRET || "")
      .update("manager").digest("hex");
    const response = await request(app).get("/api/quotations/letterhead")
      .set("Cookie", `hlc_est_role=manager.${managerSignature}`);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      companyName: "HLC Roads",
      address1: "Road 1",
      emailLine: "office@example.test",
      logoDataUrl: "data:image/png;base64,bG9nbw==",
      signatoryName: "Site Owner",
      designation: "Director",
      phone: "040-12345678",
    });
    expect(JSON.stringify(response.body)).not.toContain(signatureDataUrl);
    expect(response.body.signatureDataUrl).toBeUndefined();
  });

  it("lets only the Owner save letterhead details and records who and when", async () => {
    const response = await request(app).put("/api/quotations/letterhead").send({
      companyName: "HLC Roads",
      address1: "Road 1",
      emailLine: "office@example.test",
      logoDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      signatureDataUrl,
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      companyName: "HLC Roads",
      hasSignature: true,
      savedByName: "Site Owner",
    });
    expect(response.body.savedAt).toEqual(expect.any(String));
    const savedValue = JSON.parse(fx.setSetting.mock.calls[0][1]);
    expect(savedValue.signatureDataUrl).toBe(signatureDataUrl);
    expect(savedValue.savedByName).toBe("Site Owner");
    expect(savedValue.savedAt).toEqual(expect.any(String));

    fx.authUser = { id: 12, fullName: "Estimator", isOwner: false, role: "manager" };
    const denied = await request(app).put("/api/quotations/letterhead").send({ companyName: "Wrong" });
    expect(denied.status).toBe(403);
    expect(fx.setSetting).toHaveBeenCalledTimes(1);
  });

  it("sends a saved signature only inside an approved signed quotation", async () => {
    fx.getSetting.mockResolvedValue(JSON.stringify(savedLetterhead));
    for (const quote of [
      { status: "submitted", signed: false },
      { status: "approved", signed: false },
      { status: "approved", signed: true },
    ]) {
      fx.getQuotation.mockResolvedValue({
        id: 41,
        quoteNo: "HLC/QTN/2026-27/0001",
        content: { print: { party: { name: "Roads Client" }, items: [], terms: [] } },
        ...quote,
      });
      const response = await request(app).get("/api/quotations/41");
      expect(response.status).toBe(200);
      if (quote.status === "approved" && quote.signed) {
        expect(response.body.letterhead.signatureDataUrl).toBe(signatureDataUrl);
      } else {
        expect(response.body.letterhead.signatureDataUrl).toBeUndefined();
      }
    }
  });

  it("refuses PDF data for non-approved or pre-generator quotations", async () => {
    fx.getQuotation.mockResolvedValue({ id: 41, status: "submitted", content: { print: { items: [] } } });
    const pending = await request(app).get("/api/quotations/41/export");
    expect(pending.status).toBe(409);
    expect(pending.body.message).toContain("Only approved");

    fx.getQuotation.mockResolvedValue({ id: 41, status: "approved", content: { items: [] } });
    const legacy = await request(app).get("/api/quotations/41/export");
    expect(legacy.status).toBe(409);
    expect(legacy.body.message).toContain("generate again");
    expect(fx.getSetting).not.toHaveBeenCalled();
  });

  it("returns printable PDF data for an approved quotation with saved signature", async () => {
    fx.getSetting.mockResolvedValue(JSON.stringify(savedLetterhead));
    fx.getQuotation.mockResolvedValue({
      id: 41,
      quoteNo: "HLC/QTN/2026-27/0001",
      status: "approved",
      signed: true,
      content: { print: { party: { name: "Roads Client" }, items: [], terms: [] } },
    });
    const response = await request(app).get("/api/quotations/41/export");
    expect(response.status).toBe(200);
    expect(response.body.letterhead.signatureDataUrl).toBe(signatureDataUrl);
    expect(response.body.quotation.content.print.party.name).toBe("Roads Client");
  });

  it("makes the saved signature available to PDF download after the Owner signs", async () => {
    fx.getSetting.mockResolvedValue(JSON.stringify(savedLetterhead));
    const signedQuotation = {
      id: 41,
      quoteNo: "HLC/QTN/2026-27/0001",
      status: "approved",
      signed: true,
      markedDraft: false,
      content: { print: { party: { name: "Roads Client" }, items: [], terms: [] } },
    };
    fx.addQuotationSignature.mockResolvedValue(signedQuotation);
    fx.getQuotation.mockResolvedValue(signedQuotation);

    const signed = await request(app).post("/api/quotations/41/sign");
    const download = await request(app).get("/api/quotations/41/export");
    expect(signed.status).toBe(200);
    expect(download.status).toBe(200);
    expect(download.body.quotation.signed).toBe(true);
    expect(download.body.letterhead.signatureDataUrl).toBe(signatureDataUrl);
  });
});
