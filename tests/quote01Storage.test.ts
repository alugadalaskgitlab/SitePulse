import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../shared/schema";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("../server/db", () => ({ get db() { return holder.db; }, pool: {} }));

let pg: PGlite;
let storage: typeof import("../server/storage").storage;

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`
    CREATE TABLE mix_estimates (
      id serial PRIMARY KEY,
      name text NOT NULL,
      state text NOT NULL,
      total_mt real DEFAULT 0,
      total_amt real DEFAULT 0,
      contractor_list text DEFAULT '',
      contractor text,
      created_by integer,
      created_at timestamp DEFAULT now(),
      updated_at timestamp DEFAULT now()
    );
  `);
  await pg.exec(readFileSync("migrations/0092_quote_approval_and_estimate_versions.sql", "utf8"));
  await pg.exec(readFileSync("migrations/0093_quotation_signature_audit.sql", "utf8"));
  await pg.exec(readFileSync("migrations/0094_quote_revision_shares.sql", "utf8"));
  holder.db = drizzle(pg, {
    schema: {
      mixEstimates: schema.mixEstimates,
      quotations: schema.quotations,
      quotationShares: schema.quotationShares,
      mixEstimateVersions: schema.mixEstimateVersions,
    },
  });
  ({ storage } = await import("../server/storage"));
}, 60_000);

afterAll(async () => pg?.close());

beforeEach(async () => {
  await pg.exec("TRUNCATE mix_estimate_versions, quotations, mix_estimates RESTART IDENTITY CASCADE");
});

async function createEstimate(name = "Estimate A") {
  return storage.createMixEstimate({
    name,
    state: JSON.stringify({ inputs: { projName: name }, sites: [{ name: "Road A" }] }),
    totalMt: 120,
    totalAmt: 450000,
    contractorList: "Contractor A",
    contractor: "Contractor A",
    createdBy: 10,
    updatedByName: "Estimator One",
  });
}

describe("QUOTE-01 estimate and quotation storage", () => {
  it("overwrites the same working estimate and creates no version on ordinary saves", async () => {
    const estimate = await createEstimate();
    const first = await storage.updateMixEstimate(estimate.id, {
      name: "Estimate A",
      state: JSON.stringify({ rev: 1 }),
      updatedByName: "Estimator Two",
    });
    const second = await storage.updateMixEstimate(estimate.id, {
      name: "Estimate A",
      state: JSON.stringify({ rev: 2 }),
      updatedByName: "Estimator Three",
    });

    expect(first?.id).toBe(estimate.id);
    expect(second).toMatchObject({
      id: estimate.id,
      state: JSON.stringify({ rev: 2 }),
      updatedByName: "Estimator Three",
      currentVersionNo: 1,
      lockedByQuotationId: null,
    });
    expect(second?.updatedAt).toBeInstanceOf(Date);
    expect(await holder.db.select().from(schema.mixEstimateVersions)).toHaveLength(0);
  });

  it("submits a saved estimate, approves it with an FY number, and locks version one", async () => {
    const estimate = await createEstimate();
    const quotation = await storage.createQuotation({
      estimateId: estimate.id,
      content: {
        savedState: JSON.parse(estimate.state),
        party: { name: "Roads Client" },
        specificationText: "BC 30 mm",
        terms: ["Valid 30 days"],
      },
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    expect(quotation).toMatchObject({
      status: "submitted",
      estimateVersionNo: 1,
      estimateState: estimate.state,
      submittedByName: "Estimator One",
    });

    const approved = await storage.approveQuotation(quotation.id, {
      approvedByName: "Site Owner",
      signed: true,
      markedDraft: false,
    });
    expect(approved).toMatchObject({
      status: "approved",
      quoteNo: "HLC/QTN/2026-27/0001",
      approvedByName: "Site Owner",
      signed: true,
      markedDraft: false,
    });
    const [lockedEstimate] = await holder.db.select().from(schema.mixEstimates);
    const [version] = await holder.db.select().from(schema.mixEstimateVersions);
    expect(lockedEstimate).toMatchObject({ currentVersionNo: 1, lockedByQuotationId: quotation.id });
    expect(version).toMatchObject({
      estimateId: estimate.id,
      versionNo: 1,
      state: estimate.state,
      totalMt: 120,
      totalAmt: 450000,
      quotationId: quotation.id,
      lockedByName: "Site Owner",
    });
    expect(version.versionName).toMatch(/^v1 · \d{2}-[A-Za-z]{3}-\d{4} \d{1,2}:\d{2} (AM|PM) · Site Owner$/);

    const nextSave = await storage.updateMixEstimate(estimate.id, {
      state: JSON.stringify({ rev: 2 }),
      updatedByName: "Estimator Two",
    });
    expect(nextSave).toMatchObject({ currentVersionNo: 2, lockedByQuotationId: null, updatedByName: "Estimator Two" });
    const laterSave = await storage.updateMixEstimate(estimate.id, {
      state: JSON.stringify({ rev: 3 }),
      updatedByName: "Estimator Three",
    });
    expect(laterSave).toMatchObject({ currentVersionNo: 2, lockedByQuotationId: null, updatedByName: "Estimator Three" });
    expect(await holder.db.select().from(schema.mixEstimateVersions)).toHaveLength(1);
  });

  it("adds an Owner signature later without changing approved quotation content", async () => {
    const estimate = await createEstimate();
    const submitted = await storage.createQuotation({
      estimateId: estimate.id,
      content: { savedState: JSON.parse(estimate.state), print: { subject: "Road rates" }, rates: [1200] },
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    const approved = await storage.approveQuotation(submitted.id, {
      approvedByName: "Site Owner",
      signed: false,
      markedDraft: true,
    });
    expect(approved).toMatchObject({
      status: "approved",
      signed: false,
      markedDraft: true,
      approvedSigned: false,
      approvedMarkedDraft: true,
      signedByName: null,
      signedAt: null,
    });

    const signed = await storage.addQuotationSignature(approved.id, { signedByName: "Site Owner" });
    expect(signed).toMatchObject({
      id: approved.id,
      quoteNo: approved.quoteNo,
      status: "approved",
      signed: true,
      markedDraft: false,
      approvedSigned: false,
      approvedMarkedDraft: true,
      signedByName: "Site Owner",
    });
    expect(signed.signedAt).toBeInstanceOf(Date);
    expect(signed.approvedAt).toEqual(approved.approvedAt);
    expect(signed.approvedByName).toBe(approved.approvedByName);
    expect(signed.content).toEqual(approved.content);
    expect(signed.estimateState).toBe(approved.estimateState);
    await expect(storage.addQuotationSignature(approved.id, { signedByName: "Site Owner" }))
      .rejects.toMatchObject({ code: "QUOTATION_ALREADY_SIGNED" });
  });

  it("records the original signed and draft choices made during approval", async () => {
    const estimate = await createEstimate();
    const submitted = await storage.createQuotation({
      estimateId: estimate.id,
      content: { savedState: JSON.parse(estimate.state), print: { subject: "Signed rates" } },
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    const approved = await storage.approveQuotation(submitted.id, {
      approvedByName: "Site Owner",
      signed: true,
      markedDraft: false,
    });
    expect(approved).toMatchObject({
      signed: true,
      markedDraft: false,
      approvedSigned: true,
      approvedMarkedDraft: false,
      signedByName: "Site Owner",
    });
    expect(approved.signedAt).toEqual(approved.approvedAt);
  });

  it("approves successive revisions as R1 and R2 and supersedes each prior quote", async () => {
    const estimate = await createEstimate("Revision estimate");
    const content = {
      savedState: JSON.parse(estimate.state),
      inputs: { party: { name: "Roads Client" }, mixes: [{ name: "BC", bitumenPercentages: [4.5] }] },
      rates: [{ mix: "BC", rate: 461.13 }],
    };
    const original = await storage.createQuotation({
      estimateId: estimate.id,
      content,
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    const approvedOriginal = await storage.approveQuotation(original.id, {
      approvedByName: "Site Owner",
      signed: false,
      markedDraft: false,
    });

    await expect(storage.createQuotation({
      estimateId: estimate.id,
      content: { savedState: JSON.parse(estimate.state) },
      submittedBy: 11,
      submittedByName: "Estimator Two",
      revisionOf: original.id,
    })).rejects.toMatchObject({ code: "QUOTATION_REVISION_INPUTS_REQUIRED" });

    const firstRevision = await storage.createQuotation({
      estimateId: estimate.id,
      content,
      submittedBy: 11,
      submittedByName: "Estimator Two",
      revisionOf: original.id,
    });
    expect(firstRevision.revisionOf).toBe(original.id);
    const approvedFirst = await storage.approveQuotation(firstRevision.id, {
      approvedByName: "Site Owner",
      signed: false,
      markedDraft: false,
    });
    expect(approvedFirst.quoteNo).toBe(`${approvedOriginal.quoteNo}-R1`);
    expect(approvedFirst.content.rates).toEqual(content.rates);
    expect((await storage.getQuotation(original.id))?.supersededByQuotationId).toBe(firstRevision.id);

    const secondRevision = await storage.createQuotation({
      estimateId: estimate.id,
      content,
      submittedBy: 12,
      submittedByName: "Estimator Three",
      revisionOf: firstRevision.id,
    });
    const approvedSecond = await storage.approveQuotation(secondRevision.id, {
      approvedByName: "Site Owner",
      signed: false,
      markedDraft: false,
    });
    expect(approvedSecond.quoteNo).toBe(`${approvedOriginal.quoteNo}-R2`);
    expect((await storage.getQuotation(firstRevision.id))?.supersededByQuotationId).toBe(secondRevision.id);
    expect((await holder.db.select().from(schema.mixEstimateVersions))).toHaveLength(1);
  });

  it("records downloads and shares and returns the latest action and count", async () => {
    const estimate = await createEstimate("Sent quotation");
    const submitted = await storage.createQuotation({
      estimateId: estimate.id,
      content: {
        savedState: JSON.parse(estimate.state),
        print: { party: { name: "Client" }, items: [], terms: [] },
        rates: [100],
      },
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    const approved = await storage.approveQuotation(submitted.id, {
      approvedByName: "Site Owner",
      signed: false,
      markedDraft: false,
    });
    await storage.recordQuotationShare(approved.id, {
      action: "download",
      byUserId: 10,
      byName: "K V Babu",
    });
    await storage.recordQuotationShare(approved.id, {
      action: "share",
      byUserId: 11,
      byName: "Estimator Two",
    });
    const saved = await storage.getQuotation(approved.id);
    expect(saved?.shareSummary.count).toBe(2);
    expect(saved?.shareSummary.latest).toMatchObject({ action: "share", byName: "Estimator Two" });
    expect(saved?.shareSummary.latest?.at).toBeInstanceOf(Date);
  });

  it("deletes only unapproved statuses and refuses approved quotes", async () => {
    const submittedEstimate = await createEstimate("Delete submitted");
    const submitted = await storage.createQuotation({
      estimateId: submittedEstimate.id,
      content: { savedState: JSON.parse(submittedEstimate.state) },
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    expect(await storage.deleteQuotation(submitted.id)).toBe(true);

    const returnedEstimate = await createEstimate("Delete returned");
    const returned = await storage.createQuotation({
      estimateId: returnedEstimate.id,
      content: { savedState: JSON.parse(returnedEstimate.state) },
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    await storage.returnQuotation(returned.id, { returnedByName: "Site Owner", note: "Update rates." });
    expect(await storage.deleteQuotation(returned.id)).toBe(true);

    const changedEstimate = await createEstimate("Delete changed");
    const changed = await storage.createQuotation({
      estimateId: changedEstimate.id,
      content: { savedState: JSON.parse(changedEstimate.state) },
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    await storage.updateMixEstimate(changedEstimate.id, {
      state: JSON.stringify({ revision: 2 }),
      updatedByName: "Estimator Two",
    });
    expect((await storage.getQuotation(changed.id))?.status).toBe("estimate_changed");
    expect(await storage.deleteQuotation(changed.id)).toBe(true);

    const approvedEstimate = await createEstimate("Keep approved");
    const approvedPending = await storage.createQuotation({
      estimateId: approvedEstimate.id,
      content: { savedState: JSON.parse(approvedEstimate.state) },
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    const approved = await storage.approveQuotation(approvedPending.id, {
      approvedByName: "Site Owner",
      signed: false,
      markedDraft: false,
    });
    await expect(storage.deleteQuotation(approved.id))
      .rejects.toMatchObject({ code: "QUOTATION_CANNOT_DELETE" });
  });

  it("refuses to add a signature before approval", async () => {
    const estimate = await createEstimate();
    const submitted = await storage.createQuotation({
      estimateId: estimate.id,
      content: { savedState: JSON.parse(estimate.state), print: { subject: "Pending rates" } },
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    await expect(storage.addQuotationSignature(submitted.id, { signedByName: "Site Owner" }))
      .rejects.toMatchObject({ code: "QUOTATION_NOT_APPROVED" });
  });

  it("marks pending quotes changed on save and keeps returned quotes returned", async () => {
    const estimate = await createEstimate();
    const pending = await storage.createQuotation({
      estimateId: estimate.id,
      content: { savedState: JSON.parse(estimate.state), party: "Client A" },
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    await storage.updateMixEstimate(estimate.id, { state: JSON.stringify({ rev: 2 }), updatedByName: "Estimator Two" });
    const changed = await storage.getQuotation(pending.id);
    expect(changed).toMatchObject({ status: "estimate_changed", estimateChangedByName: "Estimator Two" });
    await expect(storage.approveQuotation(pending.id, {
      approvedByName: "Site Owner", signed: false, markedDraft: false,
    })).rejects.toMatchObject({ code: "QUOTATION_NOT_SUBMITTED" });

    const returnedEstimate = await createEstimate("Estimate B");
    const returnedQuote = await storage.createQuotation({
      estimateId: returnedEstimate.id,
      content: { savedState: JSON.parse(returnedEstimate.state), party: "Client B" },
      submittedBy: 10,
      submittedByName: "Estimator One",
    });
    await storage.returnQuotation(returnedQuote.id, { returnedByName: "Site Owner", note: "Please review the rates." });
    await storage.updateMixEstimate(returnedEstimate.id, { state: JSON.stringify({ rev: 2 }), updatedByName: "Estimator Two" });
    const returned = await storage.getQuotation(returnedQuote.id);
    expect(returned).toMatchObject({
      status: "returned",
      returnedByName: "Site Owner",
      returnNote: "Please review the rates.",
    });
    await expect(storage.approveQuotation(returnedQuote.id, {
      approvedByName: "Site Owner", signed: false, markedDraft: false,
    })).rejects.toMatchObject({ code: "QUOTATION_NOT_SUBMITTED" });
  });

  it("rejects a quotation snapshot if the saved estimate changes after it was loaded", async () => {
    const estimate = await createEstimate();
    const staleState = JSON.parse(estimate.state);
    await storage.updateMixEstimate(estimate.id, {
      state: JSON.stringify({ rev: 2 }),
      updatedByName: "Estimator Two",
    });
    await expect(storage.createQuotation({
      estimateId: estimate.id,
      content: { savedState: staleState, party: "Client A" },
      submittedBy: 10,
      submittedByName: "Estimator One",
    })).rejects.toMatchObject({ code: "ESTIMATE_CHANGED_WHILE_SUBMITTING" });
  });
});
