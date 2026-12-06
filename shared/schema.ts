import { pgTable, text, serial, real, integer, timestamp, date, boolean, index, jsonb, uniqueIndex, numeric, check, foreignKey, unique, type AnyPgColumn } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import type { TankDipEvidence } from "./tankBookStock";
import { relations, sql } from "drizzle-orm";
import { equipmentStatusInputError, equipmentStatusRequiresReason } from "./equipmentStatus";
import { transportPricingSchema, type TransportPricing } from "./vendorBillTransport";
import { arrangementBillingTermsSchema, arrangementPricingSchema, type ArrangementBillingTerms, type ArrangementPricing } from "./vendorBillArrangement";
import { arrangementTripRatesSchema, type ArrangementTripRate } from "./arrangementTripRates";

// === TABLE DEFINITIONS ===

// Owner/Admin transaction controls & audit trail (spec: cancel/void without
// hard-deleting submitted/approved/stock-affecting records). Spread into any
// transaction table that needs Delete-vs-Cancel semantics.
const cancellationFields = {
  isDeleted: boolean("is_deleted").notNull().default(false),
  deletedAt: timestamp("deleted_at"),
  deletedBy: integer("deleted_by"),
  isCancelled: boolean("is_cancelled").notNull().default(false),
  cancelledAt: timestamp("cancelled_at"),
  cancelledBy: integer("cancelled_by"),
  cancellationReason: text("cancellation_reason"),
};

// Draft / Pending Document / Final Submit workflow (spec: allow saving a
// transaction before supporting documents/photos are available, then lock
// normal-user edits once Final Submit is clicked). "Pending Document" is a
// derived UI state (documentStatus === 'draft' AND required docs missing),
// not a stored value, to avoid a second source of truth. Owner/Admin always
// bypass the edit lock (see assertEdit/isOwner) regardless of documentStatus.
// Default 'submitted' so pre-existing historical rows are unaffected.
const documentWorkflowFields = {
  documentStatus: text("document_status").notNull().default("submitted"), // "draft" | "submitted"
  finalSubmittedAt: timestamp("final_submitted_at"),
  finalSubmittedBy: integer("final_submitted_by"),
};

// Generic cross-module audit trail. Every create/edit/delete/cancel/approve
// action on a transaction should write one row here (see server/storage.ts
// logAudit()). Deliberately module-agnostic (module + transactionId) instead
// of one audit table per module, so History UI can be a single reusable
// component across the whole app.
export const auditLogs = pgTable("audit_logs", {
  id: serial("id").primaryKey(),
  module: text("module").notNull(), // e.g. "dpr", "material_receipt", "site_purchase"
  transactionId: integer("transaction_id").notNull(),
  action: text("action").notNull(), // "create" | "edit" | "delete" | "cancel" | "approve" | "reopen"
  userId: integer("user_id"),
  userName: text("user_name").notNull(),
  userRole: text("user_role"), // "owner" | "admin" | "manager" | "engineer" etc, snapshot at time of action
  oldValues: jsonb("old_values"),
  newValues: jsonb("new_values"),
  reason: text("reason"),
  stockImpact: text("stock_impact"), // free-text note on stock/ledger effect, if any
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  moduleTxnIdx: index("audit_logs_module_txn_idx").on(table.module, table.transactionId),
}));

export const insertAuditLogSchema = createInsertSchema(auditLogs).omit({ id: true, createdAt: true });
export type AuditLog = typeof auditLogs.$inferSelect;
export type InsertAuditLog = z.infer<typeof insertAuditLogSchema>;

// Main DPR Header
export const dprs = pgTable("dprs", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  site: text("site").notNull(),
  engineer: text("engineer").notNull(),
  engineerPersonnelId: integer("engineer_personnel_id").references(() => personnel.id),
  role: text("role").default("engineer"), // "engineer", "manager", or "admin"
  submittedAt: text("submitted_at"), // Timestamp when report was submitted (local time format)
  createdAt: timestamp("created_at").defaultNow(),
  isSuperseded: boolean("is_superseded").default(false),
  // Per-user record locking (Task #229). Newly saved DPRs auto-lock; users
  // with site_dprs.edit + can_unlock_records can unlock with reason. Next
  // save atomically re-locks the record.
  authorUserId: integer("author_user_id"),
  lastEditedByUserId: integer("last_edited_by_user_id"),
  lastEditedAt: timestamp("last_edited_at"),
  submittedByUserId: integer("submitted_by_user_id"),
  lockStatus: text("lock_status").notNull().default("locked"), // "locked" | "unlocked"
  unlockedByUserId: integer("unlocked_by_user_id"),
  unlockedAt: timestamp("unlocked_at"),
  unlockReason: text("unlock_reason"),
  workType: text("work_type").default("road").notNull(),
  // Explicit link to the BOQ project this DPR reports against.
  // Prevents orphaned progress entries when a site has multiple BOQ projects.
  boqProjectId: integer("boq_project_id"),
  // Free-text remarks captured from the mobile guided DPR flow (Phase 1 UX facelift).
  remarks: text("remarks"),
  // Draft / submitted status. Drafts are saved without triggering approval flows
  // or notifications. Existing rows default to "submitted" for backward compatibility.
  dprStatus: text("dpr_status").notNull().default("submitted"), // "draft" | "submitted"
  ...cancellationFields,
}, (table) => ({
  dateIdx: index("dprs_date_idx").on(table.date),
  engineerPersonnelIdx: index("dprs_engineer_personnel_id_idx").on(table.engineerPersonnelId),
}));

// Activity Progress
export const progressEntries = pgTable("progress_entries", {
  id: serial("id").primaryKey(),
  dprId: integer("dpr_id").notNull(),
  activity: text("activity").notNull(), // Scarifying, BC laying, etc.
  chainageFrom: text("chainage_from"),
  chainageTo: text("chainage_to"),
  side: text("side"), // LHS, RHS, etc.
  length: real("length"),
  width: real("width"),
  thickness: real("thickness"),
  quantity: real("quantity"),
  uom: text("uom"),
  noSiteWork: boolean("no_site_work").default(false),
  noSiteWorkDescription: text("no_site_work_description"),
  // Task #1409: stable client-generated key (uuid) that survives the
  // wholesale progress-row replacement on draft PATCH — per-activity photo
  // attachments reference this key, never the serial id.
  entryKey: text("entry_key"),
  // Optional link to a BOQ item for Plan vs Actual tracking
  boqItemId: integer("boq_item_id"),
  // Optional link to an earthwork arrangement for progress tracking (Instruction 024)
  earthworkArrangementId: integer("earthwork_arrangement_id"),
  // ── Instruction 030A: direct DPR → programme-bar linkage ─────────────────
  // Naming follows earthwork_arrangement_programme_allocations.programmeBarId,
  // but deliberately NOT its cascade: DPR progress is historical site record —
  // ON DELETE SET NULL, never destroyed as a side effect of programme changes.
  // App-level deletion protection blocks ordinary bar deletion when submitted
  // DPR progress is linked; an authorised exceptional deletion clears this to
  // null and sets linkReviewRequired below.
  programmeBarId: integer("programme_bar_id").references(() => workProgramBars.id, { onDelete: "set null" }),
  // "Programme Link Missing / Review Required" — set when an exceptional
  // authorised bar deletion severed the link (030A Part C point 9).
  linkReviewRequired: boolean("link_review_required").default(false),
  // Normalised numeric chainage (km) — canonical for sorting/filter/range math.
  // Legacy text chainageFrom/chainageTo above are preserved for display.
  chainageFromKm: real("chainage_from_km"),
  chainageToKm: real("chainage_to_km"),
  // How the reported quantity was determined.
  quantitySource: text("quantity_source"), // calculated | measured | weighment_mt | survey | other
  quantitySourceNote: text("quantity_source_note"), // required when quantitySource = "other"
  // Reasoned exceptions (030A): actual range outside the bar's planned range,
  // or physically measured length differing from chainage difference.
  chainageOverrideReason: text("chainage_override_reason"),
  lengthOverrideReason: text("length_override_reason"),
  // ── Instruction 031 ──
  // Part G: rows whose chainage falls outside the linked bar are preserved but
  // flagged for review and excluded from the bar's completed quantity until
  // approved. null = normal in-range row.
  chainageReviewStatus: text("chainage_review_status"), // null | "review_required" | "approved"
  // Part H: who physically executed this row when the linked bar has an
  // execution arrangement — never silently assumed from the DPR author.
  executedBy: text("executed_by"), // null | "hlc" | "agency"
  // ── Instruction 032 Part N: lightweight scope validation trail ───────────
  // Persisted when the row's chainage hit a scope finding at save/submit:
  // temporary_block (continued with reason) | no_scope | withdrawn (authorised
  // override). null = normal in-scope row.
  scopeWarningType: text("scope_warning_type"),
  scopeOverrideReason: text("scope_override_reason"),
  scopeOverrideBy: integer("scope_override_by"),
  scopeOverrideAt: timestamp("scope_override_at"),
  // ── Batch 06P: multi-layer / lift execution tracking ─────────────────────
  // Optional physical layer/lift number (1, 2, 3…) at the same chainage.
  // null = "not a multi-layer entry" — NEVER coerced to 1; null falls back to
  // the pre-06P overlap rule. Display words like "Lift" are client-side only.
  layerNo: integer("layer_no"),
  // ── Batch 06V: incidental progress tracking ──────────────────────────────
  // Incidental work reported here does NOT earn BOQ credit (entryBoqCredit
  // returns numeric 0). Physical quantity is preserved for site records but
  // excluded from cumulatives, overlap guard, and coverage strips' recorded
  // depth. Coverage strips show incidental spans in a third state: "incidental".
  isIncidental: boolean("is_incidental").notNull().default(false),
  incidentalDescription: text("incidental_description"),
  // Cut/fill material reconciliation. These are physical-material facts and
  // intentionally never alter the progress row's BOQ-credited quantity.
  materialOutcome: text("material_outcome"), // fully_reusable | partly_reusable | unsuitable
  reusableQty: real("reusable_qty"),
  // SOIL-VALUE-01: a rework row records work already carried out but must not
  // consume new material. Nullable for legacy rows; NULL means not rework.
  reworkNoNewMaterial: boolean("rework_no_new_material"),
});

// Structure DPR Items (for workType = "structure")
export const dprStructureItems = pgTable("dpr_structure_items", {
  id: serial("id").primaryKey(),
  dprId: integer("dpr_id").notNull(),
  structureType: text("structure_type").notNull(),
  structureSubType: text("structure_sub_type"),
  structureName: text("structure_name"),
  stage: text("stage"),
  itemOfWork: text("item_of_work").notNull(),
  quantity: real("quantity"),
  uom: text("uom"),
  remarks: text("remarks"),
  // Plan vs Actual link: the BOQ line this structure item reports against.
  boqItemId: integer("boq_item_id"),
  dprConversionFactor: real("dpr_conversion_factor"),
  // Phase 2 programme linkage: the imported Structure Schedule location
  // (work_program_bars.structureId) this row was entered against, if any.
  structureId: text("structure_id"),
});

// Optional survey, test, office, visit and other site work recorded with a DPR.
export const dprSiteActivities = pgTable("dpr_site_activities", {
  id: serial("id").primaryKey(),
  dprId: integer("dpr_id").notNull().references(() => dprs.id, { onDelete: "cascade" }),
  activityType: text("activity_type", { enum: ["levels", "test", "office", "visit", "other"] }).notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  chainageFrom: real("chainage_from"),
  chainageTo: real("chainage_to"),
  side: text("side", { enum: ["Centre", "LHS", "RHS"] }),
  layer: text("layer"),
  levelsKind: text("levels_kind", { enum: ["Own check", "Joint levels with department", "Initial ground levels (OGL)", "Setting out / centre line"] }),
  deptPerson: text("dept_person"),
  testName: text("test_name"),
  testPlace: text("test_place", { enum: ["On site (field test)", "Site lab", "Outside lab"] }),
  resultValue: text("result_value"),
  requiredValue: text("required_value"),
  resultPass: boolean("result_pass"),
  officeWork: text("office_work", { enum: ["MB entry", "RA bill preparation", "Drawings / cross sections", "Reports", "Letters / correspondence", "Stores / records"] }),
  visitorName: text("visitor_name"),
  visitorDesignation: text("visitor_designation"),
  note: text("note"),
  fileName: text("file_name"),
  objectPath: text("object_path"),
  mimeType: text("mime_type"),
  fileSize: integer("file_size"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  dprSortIdx: index("dpr_site_activities_dpr_sort_idx").on(table.dprId, table.sortOrder, table.id),
}));

export const dprSiteActivityStaff = pgTable("dpr_site_activity_staff", {
  id: serial("id").primaryKey(),
  siteActivityId: integer("site_activity_id").notNull().references(() => dprSiteActivities.id, { onDelete: "cascade" }),
  personnelId: integer("personnel_id").notNull().references(() => personnel.id),
}, table => ({
  activityIdx: index("dpr_site_activity_staff_activity_idx").on(table.siteActivityId),
  personnelIdx: index("dpr_site_activity_staff_personnel_idx").on(table.personnelId),
}));

// Daily office/plant work notes are separate from DPR progress. They are
// attributed to both the linked personnel record and the authenticated user.
export const dailyWorkEntries = pgTable("daily_work_entries", {
  id: serial("id").primaryKey(),
  personnelId: integer("personnel_id").notNull().references(() => personnel.id),
  createdByUserId: integer("created_by_user_id").notNull().references(() => users.id),
  workDate: date("work_date").notNull(),
  place: text("place", { enum: ["Site office", "Plant office", "Head office", "Plant"] }).notNull(),
  workType: text("work_type", { enum: [
    "MB entry", "RA bill preparation", "Drawings / cross sections", "Reports",
    "Letters / correspondence", "Stores / records", "Accounts", "Purchase",
    "Plant cleaning", "Wear and tear check", "P&M maintenance", "Breakdown repair", "Calibration", "Stock check", "Plant idle (no work)",
    "Attendance", "Payroll", "Recruitment / joining", "Labour compliance", "Meetings", "Other",
  ] }).notNull(),
  siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
  durationMinutes: integer("duration_minutes"),
  details: text("details").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  datePersonnelIdx: index("daily_work_entries_date_personnel_idx").on(table.workDate, table.personnelId),
  creatorDateIdx: index("daily_work_entries_creator_date_idx").on(table.createdByUserId, table.workDate),
  placeCheck: check("daily_work_entries_place_check", sql`${table.place} IN ('Site office', 'Plant office', 'Head office', 'Plant')`),
  workTypeCheck: check("daily_work_entries_work_type_check", sql`${table.workType} IN ('MB entry', 'RA bill preparation', 'Drawings / cross sections', 'Reports', 'Letters / correspondence', 'Stores / records', 'Accounts', 'Purchase', 'Plant cleaning', 'Wear and tear check', 'P&M maintenance', 'Breakdown repair', 'Calibration', 'Stock check', 'Plant idle (no work)', 'Attendance', 'Payroll', 'Recruitment / joining', 'Labour compliance', 'Meetings', 'Other')`),
  durationCheck: check("daily_work_entries_duration_range", sql`${table.durationMinutes} IS NULL OR ${table.durationMinutes} BETWEEN 1 AND 1440`),
}));

export const officeVisits = pgTable("office_visits", {
  id: serial("id").primaryKey(),
  recordedByPersonnelId: integer("recorded_by_personnel_id").notNull().references(() => personnel.id),
  recordedByUserId: integer("recorded_by_user_id").notNull().references(() => users.id),
  visitDate: date("visit_date").notNull(),
  place: text("place", { enum: ["HLC plant", "Head office"] }).notNull(),
  visitorName: text("visitor_name").notNull(),
  visitorDesignation: text("visitor_designation"),
  organisation: text("organisation"),
  purpose: text("purpose", { enum: ["Inspection", "Meeting", "Audit", "Other"] }).notNull(),
  pointsDiscussed: text("points_discussed").notNull(),
  fileName: text("file_name"),
  objectPath: text("object_path"),
  mimeType: text("mime_type"),
  fileSize: integer("file_size"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  dateRecorderIdx: index("office_visits_date_recorder_idx").on(table.visitDate, table.recordedByPersonnelId),
  userDateIdx: index("office_visits_user_date_idx").on(table.recordedByUserId, table.visitDate),
  placeCheck: check("office_visits_place_check", sql`${table.place} IN ('HLC plant', 'Head office')`),
  purposeCheck: check("office_visits_purpose_check", sql`${table.purpose} IN ('Inspection', 'Meeting', 'Audit', 'Other')`),
  fileSizeCheck: check("office_visits_attachment_size", sql`${table.fileSize} IS NULL OR ${table.fileSize} BETWEEN 0 AND 15728640`),
}));

// Level sheets are independent survey records. Chainages are stored in the
// project's own system; the site setting supplies the consultant offset for
// display and input conversion.
export const levelSheetSiteSettings = pgTable("level_sheet_site_settings", {
  siteId: integer("site_id").primaryKey().references(() => sites.id, { onDelete: "cascade" }),
  bookChainageSystem: text("book_chainage_system", { enum: ["ours", "consultant"] }).notNull().default("ours"),
  consultantOffsetM: real("consultant_offset_m").notNull().default(0),
  updatedByUserId: integer("updated_by_user_id").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  systemCheck: check("level_sheet_site_settings_system_check", sql`${table.bookChainageSystem} IN ('ours', 'consultant')`),
}));

export const levelSheetTbms = pgTable("level_sheet_tbms", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  chainageOursKm: real("chainage_ours_km").notNull(),
  rl: real("rl").notNull(),
  easting: real("easting"),
  northing: real("northing"),
  description: text("description"),
  active: boolean("active").notNull().default(true),
  createdByUserId: integer("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  updatedByUserId: integer("updated_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  siteNameUq: uniqueIndex("level_sheet_tbms_site_name_uq").on(table.siteId, sql`lower(trim(${table.name}))`),
}));

export const levelSheetLayerDefaults = pgTable("level_sheet_layer_defaults", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
  layerName: text("layer_name").notNull(),
  crossfallLeftPct: real("crossfall_left_pct").notNull().default(0),
  crossfallRightPct: real("crossfall_right_pct").notNull().default(0),
  topWidthLeftM: real("top_width_left_m").notNull().default(0),
  topWidthRightM: real("top_width_right_m").notNull().default(0),
  updatedByUserId: integer("updated_by_user_id").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  siteLayerUq: uniqueIndex("level_sheet_layer_defaults_site_layer_uq").on(table.siteId, table.layerName),
}));

export const levelSheetDesignRows = pgTable("level_sheet_design_rows", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
  layerName: text("layer_name").notNull(),
  chainageOursKm: real("chainage_ours_km").notNull(),
  centreLevel: real("centre_level").notNull(),
  crossfallLeftPct: real("crossfall_left_pct").notNull(),
  crossfallRightPct: real("crossfall_right_pct").notNull(),
  topWidthLeftM: real("top_width_left_m").notNull(),
  topWidthRightM: real("top_width_right_m").notNull(),
  source: text("source", { enum: ["EXCEL", "TYPED"] }).notNull(),
  createdByUserId: integer("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  updatedByUserId: integer("updated_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  siteLayerChainageUq: uniqueIndex("level_sheet_design_site_layer_chainage_uq")
    .on(table.siteId, table.layerName, table.chainageOursKm),
  sourceCheck: check("level_sheet_design_source_check", sql`${table.source} IN ('EXCEL', 'TYPED')`),
  widthCheck: check("level_sheet_design_width_check", sql`${table.topWidthLeftM} >= 0 AND ${table.topWidthRightM} >= 0`),
}));

export const levelSheets = pgTable("level_sheets", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
  boqProjectId: integer("boq_project_id").references(() => boqProjects.id, { onDelete: "set null" }),
  boqItemId: integer("boq_item_id").references(() => boqItems.id, { onDelete: "set null" }),
  layerName: text("layer_name").notNull(),
  sheetDate: date("sheet_date").notNull(),
  instrument: text("instrument"),
  toleranceAboveMm: real("tolerance_above_mm").notNull().default(20),
  toleranceBelowMm: real("tolerance_below_mm").notNull().default(25),
  allowedClosingErrorMm: real("allowed_closing_error_mm").notNull().default(10),
  readingMode: text("reading_mode", { enum: ["rl", "staff"] }).notNull().default("rl"),
  tbmName: text("tbm_name"),
  tbmRl: real("tbm_rl"),
  initialBackSight: real("initial_back_sight"),
  closingForeSight: real("closing_fore_sight"),
  closingTbmName: text("closing_tbm_name"),
  closingTbmRl: real("closing_tbm_rl"),
  basis: text("basis", { enum: ["own", "consultant", "assumed"] }),
  readings: jsonb("readings").$type<unknown[]>().notNull().default([]),
  checkedByType: text("checked_by_type", { enum: ["not_checked", "department", "consultant"] }).notNull().default("not_checked"),
  checkedByName: text("checked_by_name"),
  checkedByDesignation: text("checked_by_designation"),
  checkedDate: date("checked_date"),
  checkedPoints: jsonb("checked_points").$type<unknown[]>().notNull().default([]),
  fileName: text("file_name"),
  objectPath: text("object_path"),
  mimeType: text("mime_type"),
  fileSize: integer("file_size"),
  status: text("status", { enum: ["draft", "saved"] }).notNull().default("draft"),
  createdByUserId: integer("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  updatedByUserId: integer("updated_by_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  siteDateIdx: index("level_sheets_site_date_idx").on(table.siteId, table.sheetDate, table.id),
  projectItemIdx: index("level_sheets_project_item_idx").on(table.boqProjectId, table.boqItemId),
  modeCheck: check("level_sheets_reading_mode_check", sql`${table.readingMode} IN ('rl', 'staff')`),
  checkedByCheck: check("level_sheets_checked_by_check", sql`${table.checkedByType} IN ('not_checked', 'department', 'consultant')`),
  statusCheck: check("level_sheets_status_check", sql`${table.status} IN ('draft', 'saved')`),
  toleranceCheck: check("level_sheets_tolerance_check", sql`${table.toleranceAboveMm} >= 0 AND ${table.toleranceBelowMm} >= 0 AND ${table.allowedClosingErrorMm} >= 0`),
  attachmentSizeCheck: check("level_sheets_attachment_size_check", sql`${table.fileSize} IS NULL OR ${table.fileSize} BETWEEN 0 AND 15728640`),
}));

export const levelSheetStaff = pgTable("level_sheet_staff", {
  id: serial("id").primaryKey(),
  levelSheetId: integer("level_sheet_id").notNull().references(() => levelSheets.id, { onDelete: "cascade" }),
  personnelId: integer("personnel_id").notNull().references(() => personnel.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => ({
  sheetPersonnelUq: uniqueIndex("level_sheet_staff_sheet_personnel_uq").on(table.levelSheetId, table.personnelId),
  personnelIdx: index("level_sheet_staff_personnel_idx").on(table.personnelId),
}));

// Soil laboratory / field quality testing. Calculated result JSON is written
// by the server only; readings remain the user's captured source values.
export const labTests = pgTable("lab_tests", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull().references(() => boqProjects.id, { onDelete: "cascade" }),
  siteId: integer("site_id").notNull().references(() => sites.id),
  testType: text("test_type").notNull(),
  testNo: text("test_no").notNull(),
  sampleNo: text("sample_no"),
  dateSampled: date("date_sampled").notNull(),
  dateTested: date("date_tested"),
  place: text("place").notNull(),
  boqItemId: integer("boq_item_id").references(() => boqItems.id, { onDelete: "set null" }),
  layer: text("layer"),
  layerNo: integer("layer_no"),
  chainageFrom: real("chainage_from"),
  chainageTo: real("chainage_to"),
  side: text("side"),
  sampleSourceKind: text("sample_source_kind").notNull(),
  sampleSourceName: text("sample_source_name"),
  materialId: integer("material_id").references(() => plantMaterials.id, { onDelete: "set null" }),
  siteEngineerPersonnelId: integer("site_engineer_personnel_id").references(() => personnel.id, { onDelete: "set null" }),
  sampledByPersonnelId: integer("sampled_by_personnel_id").references(() => personnel.id, { onDelete: "set null" }),
  testedByPersonnelId: integer("tested_by_personnel_id").references(() => personnel.id, { onDelete: "set null" }),
  header: jsonb("header").$type<Record<string, unknown>>().notNull().default({}),
  readings: jsonb("readings").$type<Record<string, unknown>>().notNull().default({}),
  results: jsonb("results").$type<Record<string, unknown>>().notNull().default({}),
  verdict: text("verdict").notNull().default("na"),
  retestOfTestId: integer("retest_of_test_id").references((): AnyPgColumn => labTests.id, { onDelete: "set null" }),
  remarks: text("remarks"),
  status: text("status").notNull().default("draft"),
  createdByUserId: integer("created_by_user_id").notNull().references(() => users.id),
  ...cancellationFields,
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  projectTestNoUq: uniqueIndex("lab_tests_project_test_no_uq").on(table.boqProjectId, table.testNo),
  projectDateIdx: index("lab_tests_project_date_idx").on(table.boqProjectId, table.dateSampled, table.id),
  siteDateIdx: index("lab_tests_site_date_idx").on(table.siteId, table.dateSampled, table.id),
  itemLayerIdx: index("lab_tests_item_layer_idx").on(table.boqItemId, table.layerNo, table.dateTested),
  retestIdx: index("lab_tests_retest_idx").on(table.retestOfTestId),
}));

export const labTestAttachments = pgTable("lab_test_attachments", {
  id: serial("id").primaryKey(),
  labTestId: integer("lab_test_id").notNull().references(() => labTests.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  objectPath: text("object_path").notNull(),
  mimeType: text("mime_type"),
  fileSize: integer("file_size"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const labCalibrations = pgTable("lab_calibrations", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").references(() => sites.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  equipmentNo: text("equipment_no").notNull(),
  values: jsonb("values").$type<Record<string, unknown>>().notNull().default({}),
  calibratedOn: date("calibrated_on").notNull(),
  validUntil: date("valid_until"),
  calibratedByPersonnelId: integer("calibrated_by_personnel_id").references(() => personnel.id, { onDelete: "set null" }),
  fileName: text("file_name"),
  objectPath: text("object_path"),
  mimeType: text("mime_type"),
  fileSize: integer("file_size"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  kindDateIdx: index("lab_calibrations_kind_date_idx").on(table.kind, table.siteId, table.validUntil),
}));

export const materialBenchmarks = pgTable("material_benchmarks", {
  id: serial("id").primaryKey(),
  materialId: integer("material_id").references(() => plantMaterials.id, { onDelete: "set null" }),
  sourceName: text("source_name"),
  boqProjectId: integer("boq_project_id").references(() => boqProjects.id, { onDelete: "cascade" }),
  mddGcc: real("mdd_gcc").notNull(),
  omcPercent: real("omc_percent").notNull(),
  specificGravity: real("specific_gravity"),
  sourceTestId: integer("source_test_id").references(() => labTests.id, { onDelete: "set null" }),
  effectiveFrom: date("effective_from").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  materialSourceDateIdx: index("material_benchmarks_material_source_date_idx").on(table.materialId, table.sourceName, table.effectiveFrom),
  projectDateIdx: index("material_benchmarks_project_date_idx").on(table.boqProjectId, table.effectiveFrom),
}));

export const boqItemQualitySpecs = pgTable("boq_item_quality_specs", {
  id: serial("id").primaryKey(),
  boqItemId: integer("boq_item_id").notNull().references(() => boqItems.id, { onDelete: "cascade" }),
  testType: text("test_type").notNull(),
  minValue: real("min_value"),
  maxValue: real("max_value"),
  targetTolerance: real("target_tolerance"),
  thicknessToleranceBelowMm: real("thickness_tolerance_below_mm"),
  thicknessToleranceAboveMm: real("thickness_tolerance_above_mm"),
  frequencyQty: real("frequency_qty").notNull(),
  frequencyUnit: text("frequency_unit").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  itemTestUq: uniqueIndex("boq_item_quality_specs_item_test_uq").on(table.boqItemId, table.testType),
}));

// Equipment Log
export const equipmentLogs = pgTable("equipment_logs", {
  resourceScope: text("resource_scope"),
  id: serial("id").primaryKey(),
  dprId: integer("dpr_id").notNull(),
  machine: text("machine").notNull(),
  operator: text("operator"),
  vehicleNo: text("vehicle_no"), // Vehicle registration number
  entryType: text("entry_type").default("time_meter"), // time_meter, hourly, daily, trip_based, monthly
  startTime: text("start_time"),
  endTime: text("end_time"),
  // Hour meter fields (optional - user can choose time OR meter OR both)
  openingReading: real("opening_reading"),
  closingReading: real("closing_reading"),
  hoursWorked: real("hours_worked"), // Auto-calculated from time or meter
  // Trip-based tracking
  numberOfTrips: integer("number_of_trips"),
  tripDistance: real("trip_distance"), // One-way distance in km
  totalKm: real("total_km"), // Auto-calculated: trips × distance × 2
  diesel: real("diesel"),
  dieselNorm: real("diesel_norm"), // L/hr norm for efficiency calculation
  expectedDiesel: real("expected_diesel"), // Auto-calculated: hoursWorked * norm
  // Physical tank readings are intentionally nullable: do not manufacture
  // historical tank balances from diesel issued or norms.
  openingDiesel: real("opening_diesel"),
  dieselBalanceInTank: real("diesel_balance_in_tank"),
  openingDipCm: real("opening_dip_cm"),
  closingDipCm: real("closing_dip_cm"),
  dieselBalanceConfirmed: boolean("diesel_balance_confirmed"),
  task: text("task"), // e.g., "Rolling WMM", "Watering shoulders"
  // Optional link to equipment master for unified reporting
  equipmentId: integer("equipment_id"), // Links to equipmentMaster for unified tracking
  // Diesel source tracking
  dieselSource: text("diesel_source"), // plant_stock, direct_purchase, contractor
  // Direct purchase fields (when dieselSource = direct_purchase)
  fuelStation: text("fuel_station"), // Commercial pump name/location
  billNumber: text("bill_number"), // Receipt/bill number
  amountPaid: real("amount_paid"), // Total amount paid for diesel
  // Water tanker tracking
  waterQuantity: real("water_quantity"), // Water delivered in liters
  // Phase 3 Plan vs Actual linkage: optional link to the BOQ item / imported
  // structure location this usage is charged against, for planned vs actual
  // comparison. Nullable — most equipment rows remain unlinked.
  boqItemId: integer("boq_item_id"),
  structureId: text("structure_id"),
  // Batch 6: link back to the equipment_usage row this DPR entry closed
  plantUsageId: integer("plant_usage_id"),
  // DPR-12 explicit daily outcome. Null preserves legacy "not specified".
  usageStatus: text("usage_status"), // working | idle_no_work | idle_no_operator | breakdown
  usageStatusReason: text("usage_status_reason"),
});

// Draft-only evidence. Never read by operational maintenance/hire queries.
export const dprDraftStoppages = pgTable("dpr_draft_stoppages", {
  id: serial("id").primaryKey(),
  equipmentLogId: integer("equipment_log_id").notNull().references(() => equipmentLogs.id, { onDelete: "cascade" }),
  clientKey: text("client_key").notNull(),
  maintenanceLogId: integer("maintenance_log_id"),
  fromTime: text("from_time"),
  toTime: text("to_time"),
  description: text("description"),
  responsibility: text("responsibility"),
  repairScope: text("repair_scope"),
  debitableToVendor: boolean("debitable_to_vendor"),
  remarks: text("remarks"),
  fileName: text("file_name"),
  objectPath: text("object_path"),
  mimeType: text("mime_type"),
  fileSize: integer("file_size"),
});

// One physical equipment row may be attributed across several BOQ activities.
// Machine identity, meters, diesel, hire billing, breakdowns, and plantUsageId
// remain authoritative on equipment_logs and are never duplicated here.
export const equipmentActivityAllocations = pgTable("equipment_activity_allocations", {
  id: serial("id").primaryKey(),
  equipmentLogId: integer("equipment_log_id").notNull().references(() => equipmentLogs.id, { onDelete: "cascade" }),
  // Deliberately follows progress_entries/equipment_logs historical BOQ links:
  // keep the saved integer identity even if the BOQ catalogue later changes.
  boqItemId: integer("boq_item_id").notNull(),
  // Programme linkage is optional and historical. Removing a programme bar
  // must not remove the physical allocation record.
  programmeBarId: integer("programme_bar_id").references(() => workProgramBars.id, { onDelete: "set null" }),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  // Recomputed from start/end by the server; never trusted from the client.
  hoursWorked: real("hours_worked").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  segmentUnique: unique("equipment_activity_allocations_segment_uq").on(table.equipmentLogId, table.startTime, table.endTime),
  boqItemIdx: index("equipment_activity_allocations_boq_item_idx").on(table.boqItemId),
  programmeBarIdx: index("equipment_activity_allocations_programme_bar_idx").on(table.programmeBarId),
  startTimeCheck: check("equipment_activity_allocations_start_time_ck", sql`${table.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  endTimeCheck: check("equipment_activity_allocations_end_time_ck", sql`${table.endTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  timeOrderCheck: check("equipment_activity_allocations_time_order_ck", sql`${table.endTime} > ${table.startTime}`),
  positiveHoursCheck: check("equipment_activity_allocations_hours_positive_ck", sql`${table.hoursWorked} > 0`),
}));

// Normalized activity timing: one physical interval is stored once here and
// may be attributed to multiple BOQ items through the link table below.
export const equipmentActivitySegments = pgTable("equipment_activity_segments", {
  id: serial("id").primaryKey(),
  equipmentLogId: integer("equipment_log_id").notNull().references(() => equipmentLogs.id, { onDelete: "cascade" }),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  hoursWorked: real("hours_worked").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  segmentUnique: unique("equipment_activity_segments_physical_uq").on(table.equipmentLogId, table.startTime, table.endTime),
  equipmentLogIdx: index("equipment_activity_segments_equipment_log_idx").on(table.equipmentLogId),
  startTimeCheck: check("equipment_activity_segments_start_time_ck", sql`${table.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  endTimeCheck: check("equipment_activity_segments_end_time_ck", sql`${table.endTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
  timeOrderCheck: check("equipment_activity_segments_time_order_ck", sql`${table.endTime} > ${table.startTime}`),
  positiveHoursCheck: check("equipment_activity_segments_hours_positive_ck", sql`${table.hoursWorked} > 0`),
}));

export const equipmentActivitySegmentBoqItems = pgTable("equipment_activity_segment_boq_items", {
  id: serial("id").primaryKey(),
  segmentId: integer("segment_id").notNull().references(() => equipmentActivitySegments.id, { onDelete: "cascade" }),
  boqItemId: integer("boq_item_id").notNull(),
  programmeBarId: integer("programme_bar_id").references(() => workProgramBars.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  segmentBoqUnique: unique("equipment_activity_segment_boq_item_uq").on(table.segmentId, table.boqItemId),
  segmentIdx: index("equipment_activity_segment_boq_items_segment_idx").on(table.segmentId),
  boqItemIdx: index("equipment_activity_segment_boq_items_boq_item_idx").on(table.boqItemId),
  programmeBarIdx: index("equipment_activity_segment_boq_items_programme_bar_idx").on(table.programmeBarId),
}));

// Labour Log
export const labourLogs = pgTable("labour_logs", {
  resourceScope: text("resource_scope"),
  hours: real("hours"),
  id: serial("id").primaryKey(),
  dprId: integer("dpr_id").notNull(),
  category: text("category").notNull(), // Skilled, Unskilled
  gender: text("gender"), // Male, Female
  count: integer("count").notNull(),
  task: text("task"), // Task/work performed by the labour
  contractor: text("contractor"), // Labour contractor/gang name
  // Phase 3 Plan vs Actual linkage: optional link to the BOQ item / imported
  // structure location this deployment is charged against, for planned vs
  // actual comparison. Nullable — most labour rows remain unlinked.
  boqItemId: integer("boq_item_id"),
  structureId: text("structure_id"),
});

export const labourLogWorkers = pgTable("labour_log_workers", {
  id: serial("id").primaryKey(),
  labourLogId: integer("labour_log_id").notNull().references(() => labourLogs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => ({
  labourLogIdIdx: index("labour_log_workers_labour_log_id_idx").on(table.labourLogId),
}));

// Materials Log
export const materialLogs = pgTable("material_logs", {
  resourceScope: text("resource_scope"),
  id: serial("id").primaryKey(),
  dprId: integer("dpr_id").notNull(),
  type: text("type").notNull(), // Received, Issued
  material: text("material").notNull(),
  supplier: text("supplier"), // Supplier name for received materials
  quantity: real("quantity"),
  uom: text("uom"),
  vehicleNumber: text("vehicle_number"),
  location: text("location"), // Location/task of unloading
  receiptNumber: text("receipt_number"), // Receipt number for received materials
  // Phase 3 Plan vs Actual linkage: optional link to the BOQ item / imported
  // structure location this consumption is charged against, for planned vs
  // actual comparison. Nullable — most material rows remain unlinked.
  boqItemId: integer("boq_item_id"),
  structureId: text("structure_id"),
});

// Site Purchases (direct purchases at site - diesel for cleaning, small items, etc.)
export const sitePurchases = pgTable("site_purchases", {
  id: serial("id").primaryKey(),
  dprId: integer("dpr_id").notNull(),
  itemDescription: text("item_description").notNull(),
  quantity: real("quantity"),
  uom: text("uom"),
  vendor: text("vendor"),
  billNo: text("bill_no"),
  amount: real("amount"),
  ...cancellationFields,
  ...documentWorkflowFields,
});

// DPR Version History (for manager edits as copies)
export const dprVersions = pgTable("dpr_versions", {
  id: serial("id").primaryKey(),
  originalDprId: integer("original_dpr_id").notNull(),
  dprId: integer("dpr_id").notNull(), // ID of the copied DPR
  editedBy: text("edited_by").notNull(), // "manager" or "admin"
  createdAt: timestamp("created_at").defaultNow(),
});

// Plant Module - Plant Reports
export const plantReports = pgTable("plant_reports", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  siteName: text("site_name").notNull(),
  role: text("role").default("engineer"), // "engineer", "manager", or "admin"
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  dateIdx: index("plant_reports_date_idx").on(table.date),
}));

// Plant Production Log
export const plantProduction = pgTable("plant_production", {
  id: serial("id").primaryKey(),
  plantReportId: integer("plant_report_id").notNull(),
  material: text("material").notNull(),
  quantity: real("quantity"),
  uom: text("uom"),
  supplier: text("supplier"), // Supplier name
});

// Plant Version History (for manager edits as copies)
export const plantVersions = pgTable("plant_versions", {
  id: serial("id").primaryKey(),
  originalPlantId: integer("original_plant_id").notNull(),
  plantId: integer("plant_id").notNull(), // ID of the copied Plant Report
  editedBy: text("edited_by").notNull(), // "manager" or "admin"
  createdAt: timestamp("created_at").defaultNow(),
});

// App Settings (for storing configurable values like Admin PIN)
export const appSettings = pgTable("app_settings", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Task #253 — Per-plant tank calibration. Used to derive bitumen stock in MT
// from the operator's dip readings (cm) on the Plant Shift Log. The dip is
// the single source of truth; derived MT is read-only. Density default is
// applied at compute time (DEFAULT_BITUMEN_DENSITY_KG_PER_L = 1.01) when the
// admin has not set bitumenDensityKgPerL.
export const plantSettings = pgTable("plant_settings", {
  id: serial("id").primaryKey(),
  plantName: text("plant_name").notNull(),
  plantType: text("plant_type").default("hma"), // "hma" | "rmc"
  siteId: integer("site_id").references(() => sites.id), // nullable FK; null = shared/mobile plant
  primaryPartyId: integer("primary_party_id"), // optional default party for dispatches (no FK constraint for flexibility)
  bitumenTank1LitresPerCm: real("bitumen_tank1_litres_per_cm"),
  bitumenTank2LitresPerCm: real("bitumen_tank2_litres_per_cm"),
  bitumenDensityKgPerL: real("bitumen_density_kg_per_l"),
  tankConfig: text("tank_config"), // JSON: PlantTankConfig (see shared/tank-calibration.ts)
  // PLANT-03: explicit generators that run during production. NULL/empty means
  // none are selected; this never guesses from the equipment master.
  dgProductionEquipmentIds: text("dg_production_equipment_ids"),
  // "working" preserves the existing boiler-meter workflow by default.
  boilerFuelMeterMode: text("boiler_fuel_meter_mode").notNull().default("working"),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  plantNameUq: uniqueIndex("plant_settings_plant_name_uq").on(table.plantName),
}));

export const insertPlantSettingsSchema = createInsertSchema(plantSettings).omit({ id: true, updatedAt: true });
export type PlantSettings = typeof plantSettings.$inferSelect;
export type PlantSettingsWithSite = PlantSettings & { siteName: string | null };
export type InsertPlantSettings = z.infer<typeof insertPlantSettingsSchema>;

// ============================================
// PLANT MODULE PHASE-1 - MASTERS
// ============================================

// Party/Job Master
export const parties = pgTable("parties", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  dispatchProSiteId: text("dispatchpro_site_id"),
  notes: text("notes"),
  contactPerson: text("contact_person"),
  mobile: text("mobile"),
  gstNo: text("gst_no"),
  panNo: text("pan_no"),
  address: text("address"),
  isActive: integer("is_active").default(1),
  createdAt: timestamp("created_at").defaultNow(),
});

// Material Master (dynamic materials with UOM)
export const plantMaterials = pgTable("plant_materials", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category"), // Aggregate, Bitumen, Utility, etc.
  allowedUoms: text("allowed_uoms"), // JSON array: ["MT", "Cum", "Liters", etc.]
  defaultUom: text("default_uom"),
  conversionFactor: real("conversion_factor"), // Auto-derived from bulkDensity; do not set manually
  conversionFromUom: text("conversion_from_uom"), // Volume UOM used at receipt (e.g., "CFT", "Cum")
  conversionToUom: text("conversion_to_uom"), // Always "MT" when bulkDensity is set
  bulkDensity: real("bulk_density"), // MT/m³ (T/Cum); user-entered; drives conversionFactor
  rolledDensity: real("rolled_density"),
  rollingPct: real("rolling_pct"),
  looseFactor: real("loose_factor"),
  wastagePct: real("wastage_pct"),
  isActive: integer("is_active").default(1),
  createdAt: timestamp("created_at").defaultNow(),
  // 06S §1: NO implicit default — null means "not configured yet" and must
  // never silently behave as Stores. Users pick the route in Material Master.
  procurementRoute: text("procurement_route"), // 'stores' | 'bulk_plant' | 'material' | null (unconfigured)
  // Instruction 019B §1 — typed alias column (physical column already exists via ALTER TABLE migration)
  aliases: text("aliases"),                                       // JSON array of approved alias strings
  packedUnitName: text("packed_unit_name"), // e.g. Barrel or Drum; null means ordinary loose receipt
  packedUnitNetWeightKg: real("packed_unit_net_weight_kg"), // standard net weight per packed unit
  packedUnitVolumeLiters: real("packed_unit_volume_liters"), // optional standard volume per packed unit
});

// Material Opening Stocks (per material, per party/stock owner)
export const materialOpeningStocks = pgTable("material_opening_stocks", {
  id: serial("id").primaryKey(),
  materialId: integer("material_id").notNull(),
  partyId: integer("party_id"), // NULL for PLANT COMMON
  isPlantCommon: integer("is_plant_common").default(0),
  quantity: real("quantity").notNull(),
  uom: text("uom").notNull(),
  date: date("date").notNull(), // Date of opening stock entry
  tankNumber: integer("tank_number"), // For bitumen/LDO: which physical tank (1 or 2)
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Mix Types Master
export const mixTypes = pgTable("mix_types", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  isActive: integer("is_active").default(1),
  createdAt: timestamp("created_at").defaultNow(),
});

// Mix Template Master
export const mixTemplates = pgTable("mix_templates", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  mixType: text("mix_type").notNull(), // BC, DBM, etc.
  bitumenPercent: real("bitumen_percent"), // Approved/theoretical bitumen %
  binderGrade: text("binder_grade"), // VG-10 / VG-30 / VG-40 / CRMB / PMB / Emulsion
  ldoNorm: real("ldo_norm").default(6), // Liters per ton (default 6 L/ton)
  densityTPerCum: real("density_t_per_cum"), // Compacted mix density (T/m³); BC/SDBC≈2.40, DBM/BM≈2.35
  rolledDensity: real("rolled_density"),
  rollingPct: real("rolling_pct"),
  looseFactor: real("loose_factor"),
  wastagePct: real("wastage_pct"),
  isStandard: integer("is_standard").default(1), // 1 = Standard, 0 = Job-specific
  partyId: integer("party_id"), // Only for job-specific templates
  baseTemplateId: integer("base_template_id"), // For variants, reference to standard template
  notes: text("notes"),
  isActive: integer("is_active").default(1),
  createdAt: timestamp("created_at").defaultNow(),
});

// Mix Template Components (aggregate proportions - % of total mix including bitumen)
export const mixTemplateComponents = pgTable("mix_template_components", {
  id: serial("id").primaryKey(),
  templateId: integer("template_id").notNull(),
  materialId: integer("material_id").notNull(),
  percent: real("percent"), // % of total mix (all components + bitumen = 100%)
  uom: text("uom"),
  moistureContent: real("moisture_content").default(0), // % water in as-received aggregate
  wastageFactor: real("wastage_factor").default(0),   // % lost during handling/rehandling
});

// Equipment Master
export const equipmentMaster = pgTable("equipment_master", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  registrationNumber: text("registration_number"), // Unique ID like KA05AB1234 for tippers/JCBs
  equipmentType: text("equipment_type").default("Equipment"), // Deprecated - kept for backward compatibility
  ownership: text("ownership").default("owned"), // "owned" or "hired"
  vendorName: text("vendor_name"), // Vendor/contractor name for hired equipment
  tallyCostCentreName: text("tally_cost_centre_name"),
  // Hire commercial terms.  These deliberately remain nullable so owned and
  // historical equipment records continue to be valid without a migration.
  hireBillingBasis: text("hire_billing_basis"), // monthly | daily | hourly | trip
  hireRate: real("hire_rate"),
  hireStartDate: date("hire_start_date"),
  hireEndDate: date("hire_end_date"),
  hireDieselResponsibility: text("hire_diesel_responsibility"), // hlc | vendor
  hireOperatorResponsibility: text("hire_operator_responsibility"), // hlc | vendor
  hireAgreementRemarks: text("hire_agreement_remarks"),
  hireBreakdownDeductionEnabled: boolean("hire_breakdown_deduction_enabled"),
  hireMonthlyDivisorType: text("hire_monthly_divisor_type"), // calendar | 30 | custom
  hireMonthlyDivisor: real("hire_monthly_divisor"), // required when type is custom
  meterType: text("meter_type").notNull(), // hour_meter, odometer
  consumptionNorm: real("consumption_norm"), // Liters/hour OR liters/km
  dieselNormBasis: text("diesel_norm_basis"), // per_hour | per_km; null preserves legacy interpretation
  kmPerLitre: real("km_per_litre"),
  dipLitersPerCm: real("dip_liters_per_cm"),
  deadStockDepthCm: real("dead_stock_depth_cm"),
  tankCapacityLiters: real("tank_capacity_liters"),
  plantName: text("plant_name"), // nullable; references plant_settings.plant_name; null = shared/unassigned
  isActive: integer("is_active").default(1),
  // Planning/productivity fields (used by Work Programme auto-duration)
  outputUnit: text("output_unit"),           // e.g. "CUM", "SQM", "MT", "RM"
  outputTheoretical: real("output_theoretical"), // raw output per hour in outputUnit
  outputEfficiency: real("output_efficiency"),   // 0–1 factor (default 0.75)
  standardOutputs: jsonb("standard_outputs"),    // [{unit: string, outputPerHr: number}] for multi-unit machines
  fuelType: text("fuel_type"),                   // "Diesel" | "Petrol" | "Electric" | "None"
  createdAt: timestamp("created_at").defaultNow(),
});

// ============================================
// PLANT MODULE PHASE-1 - TRANSACTIONS
// ============================================

// Material Receipts (party/job-wise OR plant-common)
export const materialReceipts = pgTable("material_receipts", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  time: text("time"),
  partyId: integer("party_id"), // NULL for PLANT COMMON
  isPlantCommon: integer("is_plant_common").default(0),
  materialId: integer("material_id").notNull(),
  quantity: real("quantity").notNull(),
  uom: text("uom").notNull(),
  packedCount: real("packed_count"), // count at receipt time; nullable for ordinary receipts
  packedUnitName: text("packed_unit_name"), // receipt-time snapshot of the material's pack label
  packedStockQuantity: real("packed_stock_quantity"), // packed contents in the material's stock unit
  actualNetWeightKg: real("actual_net_weight_kg"), // optional total net weight override at receipt
  supplier: text("supplier"),
  transporter: text("transporter"), // Who transported the material (separate from supplier)
  vehicleNumber: text("vehicle_number"),
  challanNumber: text("challan_number"),
  receiptNo: text("receipt_no"),
  invoiceNo: text("invoice_no"),
  invoiceDate: date("invoice_date"),
  indentRef: text("indent_ref"),
  tankNumber: integer("tank_number"),
  notes: text("notes"),
  driverName: text("driver_name"),
  receivedByName: text("received_by_name"),
  enteredByUserId: integer("entered_by_user_id"),
  slipSharedAt: timestamp("slip_shared_at"),
  slipSharedByUserId: integer("slip_shared_by_user_id"),
  // 06M-C: links a Diesel receipt back to the Daily Diesel Requirement purchase
  // it fulfils (nullable — only set for receipts recorded against a purchase).
  linkedDieselRequirementId: integer("linked_diesel_requirement_id"),
  // Task #1433: retained audit reason for an authorised standalone Diesel/HSD
  // receipt. Pending regularisation is derived when this is non-null and the
  // Daily Diesel Requirement link above is null.
  dieselExceptionReason: text("diesel_exception_reason"),
  plantName: text("plant_name").notNull().default("Main Plant"),
  createdAt: timestamp("created_at").defaultNow(),
  ...cancellationFields,
  ...documentWorkflowFields,
}, (table) => ({
  dateIdx: index("material_receipts_date_idx").on(table.date),
}));

// Truck/Load Dispatch Entry
export const truckDispatches = pgTable("truck_dispatches", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  time: text("time"),
  partyId: integer("party_id").notNull(),
  mixTemplateId: integer("mix_template_id").notNull(),
  truckNumber: text("truck_number").notNull(),
  loadWeight: real("load_weight").notNull(), // Tons/MT
  deliveryLocation: text("delivery_location"),
  // Theoretical consumption (auto-calculated from template)
  theoreticalBitumenQty: real("theoretical_bitumen_qty"),
  theoreticalBitumenPercent: real("theoretical_bitumen_percent"),
  theoreticalLdoQty: real("theoretical_ldo_qty"), // Liters (loadWeight * ldoNorm)
  theoreticalAggregates: text("theoretical_aggregates"), // JSON: {materialId: qty, ...}
  // Actual consumption (operator/manager override)
  actualBitumenQty: real("actual_bitumen_qty"),
  actualBitumenPercent: real("actual_bitumen_percent"),
  actualLdoQty: real("actual_ldo_qty"),
  bitumenTankNumber: integer("bitumen_tank_number"),
  ldoTankNumber: integer("ldo_tank_number"),
  // Stock deduction tracking
  stockDeducted: integer("stock_deducted").default(0), // 1=deducted, 0=pending
  deductionSource: text("deduction_source"), // "party" or "plant_common" or "mixed"
  shortageWarning: text("shortage_warning"), // JSON array of materials with shortage
  // Variance tracking for audit
  bitumenVariancePercent: real("bitumen_variance_percent"), // (actual - theoretical) / theoretical * 100
  ldoVariancePercent: real("ldo_variance_percent"),
  adjustedBy: text("adjusted_by"), // "operator" or role who made the adjustment
  adjustedAt: timestamp("adjusted_at"), // When actual was changed from theoretical
  ownerName: text("owner_name"),
  driverName: text("driver_name"),
  driverMobile: text("driver_mobile"),
  transportEquipmentId: integer("transport_equipment_id"), // FK to equipment_master for truck/tipper
  notes: text("notes"),
  plantName: text("plant_name").notNull().default("Main Plant"),
  dispatchProId: text("dispatchpro_id"),
  dispatchProChallanNo: text("dispatchpro_challan_no"),
  dispatchProStatus: text("dispatchpro_status"),
  dispatchProSyncStatus: text("dispatchpro_sync_status"),
  dispatchProArrivedAt: timestamp("dispatchpro_arrived_at"),
  dispatchProArrivedByName: text("dispatchpro_arrived_by_name"),
  dispatchProLeftAt: timestamp("dispatchpro_left_at"),
  dispatchProLeftByName: text("dispatchpro_left_by_name"),
  dispatchProLastError: text("dispatchpro_last_error"),
  supplyOrderId: integer("supply_order_id").references(() => plantSupplyOrders.id, { onDelete: "set null" }),
  supplyOrderMixVersionId: integer("supply_order_mix_version_id")
    .references(() => plantSupplyOrderMixVersions.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  dateIdx: index("truck_dispatches_date_idx").on(table.date),
  supplyOrderIdx: index("truck_dispatches_supply_order_idx").on(table.supplyOrderId),
  supplyOrderMixVersionIdx: index("truck_dispatches_supply_order_mix_version_idx").on(table.supplyOrderMixVersionId),
}));

// HMP supply orders are a forward-looking plan. Existing dispatches are not
// backfilled; only new dispatches within an open order's period are linked.
export const plantSupplyOrders = pgTable("plant_supply_orders", {
  id: serial("id").primaryKey(),
  orderNo: text("order_no").unique(),
  partyId: integer("party_id").notNull().references(() => parties.id),
  siteId: integer("site_id").references(() => sites.id),
  periodFrom: date("period_from").notNull(),
  periodTo: date("period_to").notNull(),
  workName: text("work_name"),
  division: text("division"),
  mandal: text("mandal"),
  district: text("district"),
  agreementEstimateRef: text("agreement_estimate_ref"),
  estimateSorYear: text("estimate_sor_year"),
  mtPerCumFactor: numeric("mt_per_cum_factor", { precision: 12, scale: 6 }),
  remarks: text("remarks"),
  status: text("status").notNull().default("open"), // open | closed
  createdByUserId: integer("created_by_user_id"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  closedAt: timestamp("closed_at"),
  closedByUserId: integer("closed_by_user_id"),
  closedByName: text("closed_by_name"),
}, (table) => ({
  partyPeriodIdx: index("plant_supply_orders_party_period_idx").on(table.partyId, table.periodFrom, table.periodTo),
  oneOpenOrderPerParty: uniqueIndex("plant_supply_orders_one_open_party_uq")
    .on(table.partyId)
    .where(sql`${table.status} = 'open'`),
}));

export const plantSupplyOrderLines = pgTable("plant_supply_order_lines", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => plantSupplyOrders.id, { onDelete: "cascade" }),
  mixTemplateId: integer("mix_template_id").notNull().references(() => mixTemplates.id),
  enteredQuantity: numeric("entered_quantity", { precision: 20, scale: 6 }),
  enteredUnit: text("entered_unit"), // MT | cum; orderedMt remains the canonical dispatch balance unit.
  orderedMt: numeric("ordered_mt", { precision: 20, scale: 6, mode: "number" }).notNull(),
  plannedMtPerDay: numeric("planned_mt_per_day", { precision: 20, scale: 6, mode: "number" }),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  orderIdx: index("plant_supply_order_lines_order_idx").on(table.orderId, table.sortOrder),
  orderMixUq: uniqueIndex("plant_supply_order_lines_order_mix_uq").on(table.orderId, table.mixTemplateId),
}));

export const plantSupplyOrderMixSpecs = pgTable("plant_supply_order_mix_specs", {
  id: serial("id").primaryKey(),
  orderLineId: integer("order_line_id").notNull()
    .references(() => plantSupplyOrderLines.id, { onDelete: "cascade" }),
  mixName: text("mix_name").notNull(),
  sourceBitumenPercent: real("source_bitumen_percent").notNull(),
  bitumenPercent: real("bitumen_percent").notNull(),
  ldoNorm: real("ldo_norm"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  orderLineUq: uniqueIndex("plant_supply_order_mix_specs_line_uq").on(table.orderLineId),
}));

export const plantSupplyOrderMixComponents = pgTable("plant_supply_order_mix_components", {
  id: serial("id").primaryKey(),
  orderMixId: integer("order_mix_id").notNull()
    .references(() => plantSupplyOrderMixSpecs.id, { onDelete: "cascade" }),
  materialId: integer("material_id").notNull().references(() => plantMaterials.id),
  aggregateSharePercent: real("aggregate_share_percent").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
}, (table) => ({
  orderMixSortIdx: index("plant_supply_order_mix_components_sort_idx").on(table.orderMixId, table.sortOrder, table.id),
}));

// Effective-dated snapshots let an order's mix change without rewriting any
// past dispatch or the original order-mix snapshot above.
export const plantSupplyOrderMixVersions = pgTable("plant_supply_order_mix_versions", {
  id: serial("id").primaryKey(),
  orderLineId: integer("order_line_id").notNull()
    .references(() => plantSupplyOrderLines.id, { onDelete: "cascade" }),
  effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
  mixName: text("mix_name").notNull(),
  sourceBitumenPercent: real("source_bitumen_percent").notNull(),
  bitumenPercent: real("bitumen_percent").notNull(),
  ldoNorm: real("ldo_norm"),
  reason: text("reason").notNull(),
  createdByUserId: integer("created_by_user_id"),
  createdByName: text("created_by_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  lineEffectiveIdx: index("plant_supply_order_mix_versions_line_effective_idx")
    .on(table.orderLineId, table.effectiveAt, table.id),
  lineEffectiveUq: uniqueIndex("plant_supply_order_mix_versions_line_effective_uq")
    .on(table.orderLineId, table.effectiveAt),
}));

export const plantSupplyOrderMixVersionComponents = pgTable("plant_supply_order_mix_version_components", {
  id: serial("id").primaryKey(),
  mixVersionId: integer("mix_version_id").notNull()
    .references(() => plantSupplyOrderMixVersions.id, { onDelete: "cascade" }),
  materialId: integer("material_id").notNull().references(() => plantMaterials.id),
  aggregateSharePercent: real("aggregate_share_percent").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
}, (table) => ({
  versionSortIdx: index("plant_supply_order_mix_version_components_sort_idx")
    .on(table.mixVersionId, table.sortOrder, table.id),
}));

export const plantSupplyOrderMaterialScopes = pgTable("plant_supply_order_material_scopes", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => plantSupplyOrders.id, { onDelete: "cascade" }),
  materialId: integer("material_id").notNull().references(() => plantMaterials.id),
  scope: text("scope").notNull().default("hlc"), // hlc | party
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedByUserId: integer("updated_by_user_id"),
}, (table) => ({
  orderMaterialUq: uniqueIndex("plant_supply_order_material_scopes_order_material_uq").on(table.orderId, table.materialId),
}));

export const plantSupplyBorrowings = pgTable("plant_supply_borrowings", {
  id: serial("id").primaryKey(),
  orderId: integer("order_id").notNull().references(() => plantSupplyOrders.id),
  dispatchId: integer("dispatch_id").notNull().references(() => truckDispatches.id),
  partyId: integer("party_id").notNull().references(() => parties.id),
  materialId: integer("material_id").notNull().references(() => plantMaterials.id),
  quantity: numeric("quantity", { precision: 20, scale: 6, mode: "number" }).notNull(),
  uom: text("uom").notNull(),
  tankNumber: integer("tank_number"),
  status: text("status").notNull().default("pending"), // pending | approved | party_will_replace
  borrowedByUserId: integer("borrowed_by_user_id"),
  borrowedByName: text("borrowed_by_name"),
  borrowedAt: timestamp("borrowed_at").defaultNow(),
  decisionByUserId: integer("decision_by_user_id"),
  decisionByName: text("decision_by_name"),
  decisionAt: timestamp("decision_at"),
  decisionNote: text("decision_note"),
  cancelledAt: timestamp("cancelled_at"),
  cancelledByUserId: integer("cancelled_by_user_id"),
  cancelledByName: text("cancelled_by_name"),
  cancellationReason: text("cancellation_reason"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  dispatchMaterialUq: uniqueIndex("plant_supply_borrowings_dispatch_material_uq").on(table.dispatchId, table.materialId),
  partyMaterialStatusIdx: index("plant_supply_borrowings_party_material_status_idx").on(table.partyId, table.materialId, table.status),
  orderIdx: index("plant_supply_borrowings_order_idx").on(table.orderId),
}));

export const plantSupplyBorrowingEvents = pgTable("plant_supply_borrowing_events", {
  id: serial("id").primaryKey(),
  borrowingId: integer("borrowing_id").notNull().references(() => plantSupplyBorrowings.id, { onDelete: "cascade" }),
  action: text("action").notNull(), // borrowed | approved | party_will_replace | replaced
  actorUserId: integer("actor_user_id"),
  actorName: text("actor_name"),
  quantity: numeric("quantity", { precision: 20, scale: 6, mode: "number" }),
  uom: text("uom"),
  note: text("note"),
  relatedReceiptId: integer("related_receipt_id"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  borrowingIdx: index("plant_supply_borrowing_events_borrowing_idx").on(table.borrowingId, table.createdAt),
}));

export const plantSupplyBorrowingReplacements = pgTable("plant_supply_borrowing_replacements", {
  id: serial("id").primaryKey(),
  borrowingId: integer("borrowing_id").notNull().references(() => plantSupplyBorrowings.id),
  receiptId: integer("receipt_id").references(() => materialReceipts.id, { onDelete: "set null" }),
  quantity: numeric("quantity", { precision: 20, scale: 6, mode: "number" }).notNull(),
  uom: text("uom").notNull(),
  markedByUserId: integer("marked_by_user_id"),
  markedByName: text("marked_by_name"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  borrowingIdx: index("plant_supply_borrowing_replacements_borrowing_idx").on(table.borrowingId),
  receiptIdx: index("plant_supply_borrowing_replacements_receipt_idx").on(table.receiptId),
}));

export const plantLocalSales = pgTable("plant_local_sales", {
  id: serial("id").primaryKey(),
  saleNo: text("sale_no").notNull().unique(),
  date: date("date").notNull(),
  time: text("time").notNull(),
  buyerName: text("buyer_name").notNull(),
  buyerPhone: text("buyer_phone"),
  placeWork: text("place_work"),
  buyerGstin: text("buyer_gstin"),
  truckNumber: text("truck_number").notNull(),
  driverName: text("driver_name"),
  mixTemplateId: integer("mix_template_id").notNull().references(() => mixTemplates.id),
  mixName: text("mix_name").notNull(),
  bitumenPercent: numeric("bitumen_percent", { precision: 8, scale: 4, mode: "number" }).notNull(),
  aggregateShares: text("aggregate_shares"),
  loadWeight: numeric("load_weight", { precision: 20, scale: 6, mode: "number" }).notNull(),
  bitumenTankNumber: integer("bitumen_tank_number").notNull(),
  ldoTankNumber: integer("ldo_tank_number").notNull(),
  ratePerMt: numeric("rate_per_mt", { precision: 20, scale: 2, mode: "number" }).notNull(),
  amount: numeric("amount", { precision: 20, scale: 2, mode: "number" }).notNull(),
  gstBill: boolean("gst_bill").notNull().default(false),
  gstPercent: numeric("gst_percent", { precision: 8, scale: 4, mode: "number" }),
  gstAmount: numeric("gst_amount", { precision: 20, scale: 2, mode: "number" }).notNull().default(0),
  totalAmount: numeric("total_amount", { precision: 20, scale: 2, mode: "number" }).notNull(),
  remarks: text("remarks"),
  dispatchId: integer("dispatch_id").references(() => truckDispatches.id),
  createdByUserId: integer("created_by_user_id"),
  createdByName: text("created_by_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedByUserId: integer("updated_by_user_id"),
  updatedByName: text("updated_by_name"),
  updatedAt: timestamp("updated_at"),
  isCancelled: boolean("is_cancelled").notNull().default(false),
  cancelledByUserId: integer("cancelled_by_user_id"),
  cancelledByName: text("cancelled_by_name"),
  cancelledAt: timestamp("cancelled_at"),
  cancellationReason: text("cancellation_reason"),
}, (table) => ({
  dateIdx: index("plant_local_sales_date_idx").on(table.date, table.id),
  dispatchUq: uniqueIndex("plant_local_sales_dispatch_uq").on(table.dispatchId),
  buyerIdx: index("plant_local_sales_buyer_idx").on(table.buyerName),
}));

export const plantLocalSalePayments = pgTable("plant_local_sale_payments", {
  id: serial("id").primaryKey(),
  saleId: integer("sale_id").notNull().references(() => plantLocalSales.id),
  date: date("date").notNull(),
  amount: numeric("amount", { precision: 20, scale: 2, mode: "number" }).notNull(),
  mode: text("mode").notNull(),
  receivedBy: text("received_by").notNull(),
  referenceNo: text("reference_no"),
  photoUrl: text("photo_url"),
  enteredByUserId: integer("entered_by_user_id"),
  enteredByName: text("entered_by_name").notNull(),
  enteredAt: timestamp("entered_at").notNull().defaultNow(),
  isCancelled: boolean("is_cancelled").notNull().default(false),
  cancelledByUserId: integer("cancelled_by_user_id"),
  cancelledByName: text("cancelled_by_name"),
  cancelledAt: timestamp("cancelled_at"),
  cancellationReason: text("cancellation_reason"),
}, (table) => ({
  saleIdx: index("plant_local_sale_payments_sale_idx").on(table.saleId, table.date, table.id),
}));

export const plantMoneyHeldMovements = pgTable("plant_money_held_movements", {
  id: serial("id").primaryKey(),
  movementType: text("movement_type").notNull(), // spent_site | handover
  holder: text("holder").notNull(), // babu | sunil
  date: date("date").notNull(),
  amount: numeric("amount", { precision: 20, scale: 2, mode: "number" }).notNull(),
  purpose: text("purpose"),
  siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
  siteName: text("site_name"),
  mode: text("mode"),
  handedTo: text("handed_to"), // sunil | hlc_bank
  status: text("status").notNull().default("posted"), // posted | waiting | received
  billPhotoUrl: text("bill_photo_url"),
  enteredByUserId: integer("entered_by_user_id"),
  enteredByName: text("entered_by_name").notNull(),
  enteredAt: timestamp("entered_at").notNull().defaultNow(),
  receivedByUserId: integer("received_by_user_id"),
  receivedByName: text("received_by_name"),
  receivedAt: timestamp("received_at"),
  isCancelled: boolean("is_cancelled").notNull().default(false),
  cancelledByUserId: integer("cancelled_by_user_id"),
  cancelledByName: text("cancelled_by_name"),
  cancelledAt: timestamp("cancelled_at"),
  cancellationReason: text("cancellation_reason"),
}, (table) => ({
  holderDateIdx: index("plant_money_held_movements_holder_date_idx").on(table.holder, table.date, table.id),
  statusIdx: index("plant_money_held_movements_status_idx").on(table.status, table.isCancelled),
}));

export const plantLocalSaleBorrowings = pgTable("plant_local_sale_borrowings", {
  id: serial("id").primaryKey(),
  saleId: integer("sale_id").notNull().references(() => plantLocalSales.id),
  dispatchId: integer("dispatch_id").notNull().references(() => truckDispatches.id),
  partyId: integer("party_id").notNull().references(() => parties.id),
  materialId: integer("material_id").notNull().references(() => plantMaterials.id),
  quantity: numeric("quantity", { precision: 20, scale: 6, mode: "number" }).notNull(),
  uom: text("uom").notNull(),
  tankNumber: integer("tank_number"),
  status: text("status").notNull().default("pending"), // pending | approved | party_will_replace | cancelled
  borrowedByUserId: integer("borrowed_by_user_id"),
  borrowedByName: text("borrowed_by_name"),
  borrowedAt: timestamp("borrowed_at").notNull().defaultNow(),
  decisionByUserId: integer("decision_by_user_id"),
  decisionByName: text("decision_by_name"),
  decisionAt: timestamp("decision_at"),
  decisionNote: text("decision_note"),
  cancelledByUserId: integer("cancelled_by_user_id"),
  cancelledByName: text("cancelled_by_name"),
  cancelledAt: timestamp("cancelled_at"),
  cancellationReason: text("cancellation_reason"),
}, (table) => ({
  saleMaterialUq: uniqueIndex("plant_local_sale_borrowings_sale_material_uq").on(table.saleId, table.materialId),
  partyMaterialStatusIdx: index("plant_local_sale_borrowings_party_material_status_idx").on(table.partyId, table.materialId, table.status),
}));

export const plantLocalSaleBorrowingEvents = pgTable("plant_local_sale_borrowing_events", {
  id: serial("id").primaryKey(),
  borrowingId: integer("borrowing_id").notNull().references(() => plantLocalSaleBorrowings.id, { onDelete: "cascade" }),
  action: text("action").notNull(), // borrowed | approved | party_will_replace | replaced | cancelled
  actorUserId: integer("actor_user_id"),
  actorName: text("actor_name").notNull(),
  quantity: numeric("quantity", { precision: 20, scale: 6, mode: "number" }),
  uom: text("uom"),
  note: text("note"),
  relatedReceiptId: integer("related_receipt_id").references(() => materialReceipts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  borrowingIdx: index("plant_local_sale_borrowing_events_borrowing_idx").on(table.borrowingId, table.createdAt),
}));

export const plantLocalSaleBorrowingReplacements = pgTable("plant_local_sale_borrowing_replacements", {
  id: serial("id").primaryKey(),
  borrowingId: integer("borrowing_id").notNull().references(() => plantLocalSaleBorrowings.id),
  receiptId: integer("receipt_id").references(() => materialReceipts.id, { onDelete: "set null" }),
  quantity: numeric("quantity", { precision: 20, scale: 6, mode: "number" }).notNull(),
  uom: text("uom").notNull(),
  markedByUserId: integer("marked_by_user_id"),
  markedByName: text("marked_by_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  borrowingIdx: index("plant_local_sale_borrowing_replacements_borrowing_idx").on(table.borrowingId),
  receiptIdx: index("plant_local_sale_borrowing_replacements_receipt_idx").on(table.receiptId),
}));

// One recipient row per alert and user: delivery is idempotent and read-state
// stays private to that recipient rather than changing every user's bell item.
export const plantSupplyAlertDeliveries = pgTable("plant_supply_alert_deliveries", {
  id: serial("id").primaryKey(),
  dedupeKey: text("dedupe_key").notNull(),
  recipientUserId: integer("recipient_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  alertType: text("alert_type").notNull(), // running_low | exhausted | borrowed | morning_summary
  orderId: integer("order_id").references(() => plantSupplyOrders.id, { onDelete: "set null" }),
  partyId: integer("party_id").references(() => parties.id, { onDelete: "set null" }),
  materialId: integer("material_id").references(() => plantMaterials.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  message: text("message").notNull(),
  isRead: boolean("is_read").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  recipientDedupeUq: uniqueIndex("plant_supply_alert_deliveries_dedupe_user_uq").on(table.dedupeKey, table.recipientUserId),
  recipientCreatedIdx: index("plant_supply_alert_deliveries_recipient_created_idx").on(table.recipientUserId, table.createdAt),
}));

export const tankDipAlertDeliveries = pgTable("tank_dip_alert_deliveries", {
  id: serial("id").primaryKey(),
  dedupeKey: text("dedupe_key").notNull(),
  recipientUserId: integer("recipient_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  alertType: text("alert_type").notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  isRead: boolean("is_read").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
}, table => ({
  recipientDedupeUq: uniqueIndex("tank_dip_alert_deliveries_dedupe_user_uq").on(table.dedupeKey, table.recipientUserId),
  recipientCreatedIdx: index("tank_dip_alert_deliveries_recipient_created_idx").on(table.recipientUserId, table.createdAt),
}));

export const dispatchProOutbox = pgTable("dispatchpro_outbox", {
  id: serial("id").primaryKey(),
  dispatchId: integer("dispatch_id").notNull(),
  supplyOrderId: integer("supply_order_id").references(() => plantSupplyOrders.id, { onDelete: "set null" }),
  externalRef: text("external_ref").notNull(),
  operation: text("operation").notNull(), // create | patch | cancel | order
  payload: jsonb("payload").notNull(),
  status: text("status").notNull().default("pending"), // pending | sending | retry | sent | failed
  attemptCount: integer("attempt_count").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at").notNull().defaultNow(),
  lastAttemptAt: timestamp("last_attempt_at"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
  responseSiteId: text("response_site_id"),
  responseSiteName: text("response_site_name"),
  linkChoice: text("link_choice"),
}, (table) => ({
  dueIdx: index("dispatchpro_outbox_due_idx").on(table.status, table.nextAttemptAt, table.id),
  dispatchIdx: index("dispatchpro_outbox_dispatch_idx").on(table.dispatchId, table.id),
  externalRefIdx: index("dispatchpro_outbox_external_ref_idx").on(table.externalRef),
  supplyOrderIdx: index("dispatchpro_outbox_supply_order_idx").on(table.supplyOrderId, table.id),
  operationCheck: check(
    "dispatchpro_outbox_operation_check",
    sql`${table.operation} IN ('create', 'patch', 'cancel', 'order')`,
  ),
}));

// Equipment Usage Entry (with meter readings and diesel tank tracking)
export const equipmentUsage = pgTable("equipment_usage", {
  openingDipCm: real("opening_dip_cm"),
  closingDipCm: real("closing_dip_cm"),
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  equipmentId: integer("equipment_id").notNull(),
  entryType: text("entry_type").default("time_meter"), // time_meter, hourly, daily, trip_based, monthly, shifting
  // Hour meter fields (optional if using time entry)
  openingReading: real("opening_reading"), // Hours or KM (meter) - now optional
  closingReading: real("closing_reading"), // now optional
  // Time entry fields (optional - user can choose time OR meter OR both)
  startTime: text("start_time"),
  endTime: text("end_time"),
  hoursOrKmRun: real("hours_or_km_run"), // Auto-calculated: from meter OR time
  // Trip-based tracking (for water tankers, etc.)
  tripBasedEntry: boolean("trip_based_entry").default(false), // Flag to use trip-based calculation (backward compat)
  numberOfTrips: integer("number_of_trips"), // Number of round trips
  tripDistance: real("trip_distance"), // One-way distance to source (km)
  totalKm: real("total_km"), // Auto-calculated: trips × distance × 2
  dieselIssued: real("diesel_issued"), // Liters added to tank
  expectedDiesel: real("expected_diesel"), // Auto-calculated: hoursOrKmRun * norm (consumed)
  openingDiesel: real("opening_diesel"), // Tank level at start (from previous closing)
  closingDiesel: real("closing_diesel"), // Tank level at end = opening + issued - consumed
  variance: real("variance"), // For backwards compatibility
  dieselIncluded: boolean("diesel_included").default(false), // True when diesel is provided by contractor (hired equipment)
  remarks: text("remarks"),
  // Site/DPR context for site equipment entries
  dprId: integer("dpr_id"), // Optional link to DPR for site equipment
  siteName: text("site_name"), // Site name when used for site equipment
  operator: text("operator"), // Equipment operator name
  task: text("task"), // Task performed by equipment
  // Diesel source tracking
  dieselSource: text("diesel_source"), // plant_stock, direct_purchase, contractor
  // Direct purchase fields (when dieselSource = direct_purchase)
  fuelStation: text("fuel_station"), // Commercial pump name/location
  billNumber: text("bill_number"), // Receipt/bill number
  amountPaid: real("amount_paid"), // Total amount paid for diesel
  // Diesel balance tracking (informational, no stock adjustment)
  dieselBalanceInTank: real("diesel_balance_in_tank"), // Liters remaining in equipment tank at end of work
  dieselBalanceConfirmed: boolean("diesel_balance_confirmed").default(false), // Whether balance was physically verified
  shiftFrom: text("shift_from"), // Origin site/location for mobilization
  shiftTo: text("shift_to"), // Destination site/location for mobilization
  transportEquipmentId: integer("transport_equipment_id"), // FK to equipment_master for transport vehicle
  transportDistance: real("transport_distance"), // One-way distance in km for mobilization
  hireAmount: real("hire_amount"), // Hire charge for this entry (hourly/daily/monthly hire entries)
  plantName: text("plant_name").notNull().default("Main Plant"),
  // Set when this row is auto-created by a heating session inline-DG entry,
  // so it can be updated/deleted in lockstep without duplicating data.
  sourceHeatingSessionId: integer("source_heating_session_id"),
  createdAt: timestamp("created_at").defaultNow(),
  // Per-user record locking (Task #229).
  authorUserId: integer("author_user_id"),
  lockStatus: text("lock_status").notNull().default("locked"),
  unlockedByUserId: integer("unlocked_by_user_id"),
  unlockedAt: timestamp("unlocked_at"),
  unlockReason: text("unlock_reason"),
  // Batch 6: single shared record — audit trail & lifecycle status
  status: text("status").notNull().default("closed"), // 'open' (pending site closure) | 'closed'
  openedByUserId: integer("opened_by_user_id"),
  openedByUserName: text("opened_by_user_name"),
  openedAt: timestamp("opened_at"),
  closedByDprId: integer("closed_by_dpr_id"),
  closedByUserId: integer("closed_by_user_id"),
  closedByUserName: text("closed_by_user_name"),
  closedAt: timestamp("closed_at"),
  verificationStatus: text("verification_status"),
  verifiedByUserId: integer("verified_by_user_id"),
  verifiedByUserName: text("verified_by_user_name"),
  verifiedAt: timestamp("verified_at"),
  verificationReason: text("verification_reason"),
  destinationSite: text("destination_site"), // where equipment is sent when status='open'
  // 06Y: a movement creates a new, linked pending usage at its destination.
  // Null destinationType is retained for pre-06Y records.
  destinationType: text("destination_type"), // site | hmp | rmc
  sourceUsageId: integer("source_usage_id"), // immutable closed predecessor
  // DPR-12 explicit daily outcome. Kept separate from lifecycle status above.
  usageStatus: text("usage_status"), // working | idle_no_work | idle_no_operator | breakdown
  usageStatusReason: text("usage_status_reason"),
}, (table) => ({
  dateIdx: index("equipment_usage_date_idx").on(table.date),
  sourceHeatingSessionIdx: index("equipment_usage_source_heating_session_idx").on(table.sourceHeatingSessionId),
  // PostgreSQL permits many nulls; a source can have exactly one successor.
  sourceUsageSuccessorUq: uniqueIndex("equipment_usage_source_usage_successor_uq")
    .on(table.sourceUsageId)
    .where(sql`${table.sourceUsageId} IS NOT NULL`),
  destinationTypeCheck: check(
    "equipment_usage_destination_type_check",
    sql`${table.destinationType} IS NULL OR ${table.destinationType} IN ('site', 'hmp', 'rmc')`,
  ),
  verificationStatusCheck: check(
    "equipment_usage_verification_status_check",
    sql`${table.verificationStatus} IS NULL OR ${table.verificationStatus} IN ('running', 'awaiting_verification', 'verified')`,
  ),
}));

export const equipmentUsageDieselTopups = pgTable("equipment_usage_diesel_topups", {
  id: serial("id").primaryKey(),
  equipmentUsageId: integer("equipment_usage_id").notNull()
    .references(() => equipmentUsage.id, { onDelete: "cascade" }),
  litres: real("litres").notNull(),
  source: text("source").notNull(),
  recordedAt: timestamp("recorded_at").notNull().defaultNow(),
  recordedByUserId: integer("recorded_by_user_id"),
  recordedByUserName: text("recorded_by_user_name"),
}, (table) => ({
  usageIdx: index("equipment_usage_diesel_topups_usage_id_idx").on(table.equipmentUsageId),
  litresCheck: check("equipment_usage_diesel_topups_litres_check", sql`${table.litres} > 0`),
  sourceCheck: check(
    "equipment_usage_diesel_topups_source_check",
    sql`${table.source} IN ('plant_stock', 'direct_purchase', 'contractor')`,
  ),
}));

export type EquipmentUsageDieselTopup = typeof equipmentUsageDieselTopups.$inferSelect;
export type InsertEquipmentUsageDieselTopup = typeof equipmentUsageDieselTopups.$inferInsert;

// Generator Diesel Tracking
export const generatorLogs = pgTable("generator_logs", {
  openingDipCm: real("opening_dip_cm"),
  closingDipCm: real("closing_dip_cm"),
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  generatorName: text("generator_name").notNull(), // "600 KVA", "40-30 KVA"
  startTime: text("start_time"),
  endTime: text("end_time"),
  hoursRun: real("hours_run"), // Auto-calculated from start/end
  openingDiesel: real("opening_diesel"), // Liters in tank
  dieselIssued: real("diesel_issued"), // Liters added
  closingDiesel: real("closing_diesel"), // Liters in tank
  dieselConsumed: real("diesel_consumed"), // opening + issued - closing
  efficiency: real("efficiency"), // Liters/hour
  plantName: text("plant_name").notNull().default("Main Plant"),
  sourceHeatingSessionId: integer("source_heating_session_id"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  dateIdx: index("generator_logs_date_idx").on(table.date),
  sourceHeatingIdx: uniqueIndex("generator_logs_source_heating_session_uq").on(table.sourceHeatingSessionId),
}));

// LDO Consumption Tracking
export const ldoLogs = pgTable("ldo_logs", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  partyId: integer("party_id"), // For party-wise tracking, NULL for plant
  openingStock: real("opening_stock"), // Liters
  ldoReceived: real("ldo_received"), // Liters
  ldoConsumed: real("ldo_consumed"), // Liters
  closingStock: real("closing_stock"), // Liters
  tonsProduced: real("tons_produced"), // Sum of dispatches that day
  efficiency: real("efficiency"), // Liters/ton
  expectedLdo: real("expected_ldo"), // tonsProduced * norm (default 6 L/ton)
  variance: real("variance"), // expectedLdo - ldoConsumed
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  dateIdx: index("ldo_logs_date_idx").on(table.date),
  dateUniq: uniqueIndex("ldo_logs_date_uq").on(table.date),
}));

// Stock Balances (for real-time stock tracking)
export const stockBalances = pgTable("stock_balances", {
  id: serial("id").primaryKey(),
  partyId: integer("party_id"), // NULL for plant-common stock
  materialId: integer("material_id").notNull(),
  balance: numeric("balance", { precision: 20, scale: 6, mode: 'number' }).notNull().default(0),
  uom: text("uom"),
  lastUpdated: timestamp("last_updated").defaultNow(),
});

// Stock Ledger (detailed log of all stock movements)
export const stockLedger = pgTable("stock_ledger", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  partyId: integer("party_id"), // NULL for plant-common
  materialId: integer("material_id").notNull(),
  transactionType: text("transaction_type").notNull(), // "receipt", "dispatch", "issue", "opening", "adjustment"
  referenceId: integer("reference_id"), // ID of receipt, dispatch, or issue
  quantityIn: numeric("quantity_in", { precision: 20, scale: 6, mode: 'number' }).default(0),
  quantityOut: numeric("quantity_out", { precision: 20, scale: 6, mode: 'number' }).default(0),
  balanceAfter: numeric("balance_after", { precision: 20, scale: 6, mode: 'number' }),
  uom: text("uom"),
  notes: text("notes"),
  tankNumber: integer("tank_number"), // For bitumen: which physical tank (1 or 2) this movement belongs to
  stockPosition: text("stock_position"), // packed | tank_1 | tank_2; null for legacy / unlocated stock
  packedCountIn: real("packed_count_in"),
  packedCountOut: real("packed_count_out"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  dieselDirectFillItemIdx: uniqueIndex("stock_ledger_diesel_direct_fill_item_idx")
    .on(table.referenceId).where(sql`${table.transactionType} = 'diesel_direct_fill'`),
  dateIdx: index("stock_ledger_date_idx").on(table.date),
  dateMaterialPartyIdx: index("stock_ledger_date_material_party_idx").on(table.date, table.materialId, table.partyId),
  // Unique partial index — prevents duplicate dispatch ledger rows for the same
  // (material, party, dispatch) triple.  Uses COALESCE so NULL party_id is
  // treated as -1 (a sentinel that never clashes with a real party row).
  // Created via raw SQL at startup (see server/index.ts, step 2 of the
  // "Dispatch ledger deduplication + unique index" block) because drizzle-kit
  // push does not support expression-based columns inside uniqueIndex.on().
  // Index name: stock_ledger_dispatch_dedup_idx
}));

// A physical packed-stock decant moves stock between positions without changing
// the party's total balance. The corresponding pair of stock_ledger rows is the
// quantity history; this row retains the barrel/drum count for the packed position.
export const packedStockDecants = pgTable("plant_stock_decants", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  time: text("time"),
  partyId: integer("party_id").references(() => parties.id, { onDelete: "set null" }),
  materialId: integer("material_id").notNull().references(() => plantMaterials.id),
  packedCount: real("packed_count").notNull(),
  stockQuantity: real("stock_quantity").notNull(),
  stockUom: text("stock_uom").notNull(),
  tankNumber: integer("tank_number").notNull(),
  createdByUserId: integer("created_by_user_id"),
  createdByName: text("created_by_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => ({
  dateIdx: index("plant_stock_decants_date_idx").on(table.date),
  materialPartyIdx: index("plant_stock_decants_material_party_idx").on(table.materialId, table.partyId, table.date),
}));

// Physical Stock Reconciliation — session header (one per posting batch).
// Posted sessions and their items are IMMUTABLE: no update/delete API exists;
// a wrong reconciliation is corrected by posting a new session.
export const stockReconciliationSessions = pgTable("stock_reconciliation_sessions", {
  id: serial("id").primaryKey(),
  refNo: text("ref_no").notNull().default(""),        // e.g. PSR-0001 (set right after insert)
  countDate: date("count_date").notNull(),            // physical count date (user-entered)
  postedBy: text("posted_by").notNull(),
  postedAt: timestamp("posted_at").defaultNow(),
  clientRequestId: text("client_request_id"),         // idempotency key — unique index below
  notes: text("notes"),
  // Draft/approval workflow: draft → submitted → posted | rejected.
  // Posted and rejected sessions are read-only.
  status: text("status").notNull().default("posted"),
  draftRows: text("draft_rows"),                      // JSON array of prepared rows (qty/uom/reason/note/warnings)
  preparedBy: text("prepared_by"),
  preparedAt: timestamp("prepared_at"),
  updatedAt: timestamp("updated_at"),
  rejectionNote: text("rejection_note"),
}, (table) => ({
  clientRequestUq: uniqueIndex("stock_recon_sessions_client_request_uq").on(table.clientRequestId),
}));

// Physical Stock Reconciliation — per-material line (full audit trail).
export const stockReconciliationItems = pgTable("stock_reconciliation_items", {
  id: serial("id").primaryKey(),
  sessionId: integer("session_id").notNull(),
  materialId: integer("material_id").notNull(),
  partyId: integer("party_id"),                       // NULL = plant-common stock
  oldBalance: numeric("old_balance", { precision: 20, scale: 6, mode: 'number' }).notNull(),
  physicalQty: numeric("physical_qty", { precision: 20, scale: 6, mode: 'number' }).notNull(), // in base (stock) UOM
  adjustment: numeric("adjustment", { precision: 20, scale: 6, mode: 'number' }).notNull(),
  sourceQty: numeric("source_qty", { precision: 20, scale: 6, mode: 'number' }).notNull(),     // as counted
  sourceUom: text("source_uom").notNull(),            // UOM the count was taken in
  conversionFactor: numeric("conversion_factor", { precision: 20, scale: 9, mode: 'number' }), // NULL when same UOM
  baseUom: text("base_uom"),                          // stock ledger UOM
  reason: text("reason").notNull(),
  note: text("note"),
  ledgerEntryId: integer("ledger_entry_id"),          // NULL when verified — no adjustment
  verifiedNoChange: integer("verified_no_change").default(0),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  sessionIdx: index("stock_recon_items_session_idx").on(table.sessionId),
}));

// Material Issues (issues to sites/parties from central store)
export const materialIssues = pgTable("material_issues", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  time: text("time"),
  partyId: integer("party_id"), // Stock owner - NULL for PLANT COMMON stock
  isPlantCommon: integer("is_plant_common").default(0), // 1 if issuing from plant common stock
  materialId: integer("material_id").notNull(),
  quantity: real("quantity").notNull(),
  uom: text("uom").notNull(),
  issuedTo: text("issued_to").notNull(), // Site name or party name
  purpose: text("purpose"), // Purpose/remarks
  receivedBy: text("received_by"), // Person receiving the material
  vehicleNumber: text("vehicle_number"),
  notes: text("notes"),
  // Task #592 — When LDO/diesel is issued directly into an LDO tank, record
  // which tank (1=Boiler, 2=Dryer) received the fuel so a receipt row can be
  // auto-created in ldo_flow_readings.
  ldoTankNumber: integer("ldo_tank_number"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  dateIdx: index("material_issues_date_idx").on(table.date),
}));

// Material Returns (returns of issued materials back to plant stock)
export const materialReturns = pgTable("material_returns", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  time: text("time"),
  originalIssueId: integer("original_issue_id").notNull(), // Mandatory link to material_issues.id
  materialId: integer("material_id").notNull(),
  quantity: real("quantity").notNull(),
  uom: text("uom").notNull(),
  returnedBy: text("returned_by"), // Person returning the material
  partyId: integer("party_id"), // Stock owner (copied from original issue)
  isPlantCommon: integer("is_plant_common").default(0),
  vehicleNumber: text("vehicle_number"),
  notes: text("notes"),
  siteId: integer("site_id").references(() => sites.id), // nullable FK → sites.id; inherited from linked issue
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  dateIdx: index("material_returns_date_idx").on(table.date),
}));

// Site Material Trips (quick entry for real-time material receipt logging at site)
export const siteMaterialTrips = pgTable("site_material_trips", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  time: text("time"), // Time of arrival
  site: text("site").notNull(), // Site name
  material: text("material").notNull(), // Material name
  supplier: text("supplier"), // Supplier name
  supplierVendorId: integer("supplier_vendor_id").references(() => vendors.id, { onDelete: "set null" }),
  // The seller/owner of the material is independent from `supplier`, which
  // remains the vehicle/transporter-side vendor.
  materialSourceSupplier: text("material_source_supplier"),
  materialSourceType: text("material_source_type", { enum: ["vendor", "own_source"] }),
  materialSourceLabel: text("material_source_label"),
  materialSourceVendorId: integer("material_source_vendor_id").references(() => vendors.id, { onDelete: "set null" }),
  vehicleNumber: text("vehicle_number"), // Vehicle registration
  // DPR-01 Parts 8/9: null preserves historical trips whose transport source
  // was not recorded. New entries classify the trip without overloading supplier.
  transportType: text("transport_type"), // "in_house" | "agency_vendor"
  // Optional internal fleet/master link for in-house transport. vehicleNumber
  // remains available as a free-text fallback when no master record exists.
  internalEquipmentId: integer("internal_equipment_id"),
  quantity: real("quantity").notNull(),
  uom: text("uom").notNull(),
  location: text("location"), // Chainage/location where dumped
  receiptNumber: text("receipt_number"), // Challan/receipt number
  driverName: text("driver_name"),
  enteredBy: text("entered_by"), // Supervisor name
  enteredByUserId: integer("entered_by_user_id"),
  slipSharedAt: timestamp("slip_shared_at"),
  slipSharedByUserId: integer("slip_shared_by_user_id"),
  notes: text("notes"),
  workType: text("work_type"), // "road" | "structure"
  // PI linkage — set when this trip is logged against a Purchase Indent (material route, site destination)
  indentId: integer("indent_id"),
  indentItemId: integer("indent_item_id"),
  piTransactionId: integer("pi_transaction_id"),
  pendingReceiptId: integer("pending_receipt_id"),
  // Batch 06E linkage — plain nullable IDs (NO DB-level FKs by design; app-level
  // validation on write). Identifies what a bulk receipt was FOR so DPR/
  // arrangement views can display it. DPR id is deliberately NOT a link:
  // a receipt is valid before any DPR exists.
  boqProjectId: integer("boq_project_id"),
  boqItemId: integer("boq_item_id"),
  programmeBarId: integer("programme_bar_id"),
  earthworkArrangementId: integer("earthwork_arrangement_id"),
  // 06S — where the truck ACTUALLY unloaded. This is a permanent physical
  // receipt fact: never rewritten because material was later moved/consumed.
  // null = "stretch" (pre-06S implicit behaviour; existing rows NOT backfilled).
  unloadedAt: text("unloaded_at"), // "stretch" | "yard"
  yardLabel: text("yard_label"),   // free text when unloadedAt = "yard"
  createdAt: timestamp("created_at").defaultNow(),
  ...cancellationFields,
}, (table) => ({
  dateIdx: index("site_material_trips_date_idx").on(table.date),
}));

// === RELATIONS ===

export const dprsRelations = relations(dprs, ({ many }) => ({
  progress: many(progressEntries),
  siteActivities: many(dprSiteActivities),
  equipment: many(equipmentLogs),
  labour: many(labourLogs),
  materials: many(materialLogs),
  sitePurchases: many(sitePurchases),
  versions: many(dprVersions),
  structureItems: many(dprStructureItems),
}));

export const dprStructureItemsRelations = relations(dprStructureItems, ({ one }) => ({
  dpr: one(dprs, { fields: [dprStructureItems.dprId], references: [dprs.id] }),
}));

export const dprSiteActivitiesRelations = relations(dprSiteActivities, ({ one, many }) => ({
  dpr: one(dprs, { fields: [dprSiteActivities.dprId], references: [dprs.id] }),
  staff: many(dprSiteActivityStaff),
}));

export const dprVersionsRelations = relations(dprVersions, ({ one }) => ({
  originalDpr: one(dprs, { fields: [dprVersions.originalDprId], references: [dprs.id] }),
  versionDpr: one(dprs, { fields: [dprVersions.dprId], references: [dprs.id] }),
}));

export const plantReportsRelations = relations(plantReports, ({ many }) => ({
  production: many(plantProduction),
  versions: many(plantVersions),
}));

export const plantVersionsRelations = relations(plantVersions, ({ one }) => ({
  originalPlant: one(plantReports, { fields: [plantVersions.originalPlantId], references: [plantReports.id] }),
  versionPlant: one(plantReports, { fields: [plantVersions.plantId], references: [plantReports.id] }),
}));

export const plantProductionRelations = relations(plantProduction, ({ one }) => ({
  plantReport: one(plantReports, { fields: [plantProduction.plantReportId], references: [plantReports.id] }),
}));

export const progressRelations = relations(progressEntries, ({ one }) => ({
  dpr: one(dprs, { fields: [progressEntries.dprId], references: [dprs.id] }),
}));

export const equipmentRelations = relations(equipmentLogs, ({ one, many }) => ({
  dpr: one(dprs, { fields: [equipmentLogs.dprId], references: [dprs.id] }),
  activitySegments: many(equipmentActivitySegments),
  activityAllocations: many(equipmentActivityAllocations),
}));

export const equipmentActivitySegmentRelations = relations(equipmentActivitySegments, ({ one, many }) => ({
  equipmentLog: one(equipmentLogs, { fields: [equipmentActivitySegments.equipmentLogId], references: [equipmentLogs.id] }),
  boqItems: many(equipmentActivitySegmentBoqItems),
}));

export const equipmentActivitySegmentBoqItemRelations = relations(equipmentActivitySegmentBoqItems, ({ one }) => ({
  segment: one(equipmentActivitySegments, { fields: [equipmentActivitySegmentBoqItems.segmentId], references: [equipmentActivitySegments.id] }),
  programmeBar: one(workProgramBars, { fields: [equipmentActivitySegmentBoqItems.programmeBarId], references: [workProgramBars.id] }),
}));

export const equipmentActivityAllocationRelations = relations(equipmentActivityAllocations, ({ one }) => ({
  equipmentLog: one(equipmentLogs, { fields: [equipmentActivityAllocations.equipmentLogId], references: [equipmentLogs.id] }),
  programmeBar: one(workProgramBars, { fields: [equipmentActivityAllocations.programmeBarId], references: [workProgramBars.id] }),
}));

export const labourRelations = relations(labourLogs, ({ one, many }) => ({
  dpr: one(dprs, { fields: [labourLogs.dprId], references: [dprs.id] }),
  workers: many(labourLogWorkers),
}));

export const labourWorkerRelations = relations(labourLogWorkers, ({ one }) => ({
  labourLog: one(labourLogs, { fields: [labourLogWorkers.labourLogId], references: [labourLogs.id] }),
}));

export const materialRelations = relations(materialLogs, ({ one }) => ({
  dpr: one(dprs, { fields: [materialLogs.dprId], references: [dprs.id] }),
}));

export const sitePurchaseRelations = relations(sitePurchases, ({ one }) => ({
  dpr: one(dprs, { fields: [sitePurchases.dprId], references: [dprs.id] }),
}));

// === SCHEMAS & TYPES ===

export const insertDprSchema = createInsertSchema(dprs).omit({ id: true, createdAt: true });
export const insertProgressSchema = createInsertSchema(progressEntries).omit({ id: true, dprId: true });
export const insertDprStructureItemSchema = createInsertSchema(dprStructureItems).omit({ id: true, dprId: true });
export const insertDprSiteActivitySchema = createInsertSchema(dprSiteActivities)
  .omit({ id: true, dprId: true, createdAt: true, updatedAt: true })
  .extend({
    activityType: z.enum(["levels", "test", "office", "visit", "other"]),
    side: z.enum(["Centre", "LHS", "RHS"]).nullable().optional(),
    levelsKind: z.enum(["Own check", "Joint levels with department", "Initial ground levels (OGL)", "Setting out / centre line"]).nullable().optional(),
    testPlace: z.enum(["On site (field test)", "Site lab", "Outside lab"]).nullable().optional(),
    officeWork: z.enum(["MB entry", "RA bill preparation", "Drawings / cross sections", "Reports", "Letters / correspondence", "Stores / records"]).nullable().optional(),
    fileSize: z.number().int().nonnegative().nullable().optional(),
    resultPass: z.boolean().nullable().optional(),
  });
export const insertLabTestSchema = createInsertSchema(labTests)
  .omit({ id: true, testNo: true, sampleNo: true, results: true, verdict: true, createdByUserId: true, createdAt: true, updatedAt: true })
  .extend({
    testType: z.enum(["field_density_sand", "field_density_core_cutter", "moisture_content", "proctor_light", "proctor_modified", "cbr", "atterberg", "tray_spray_rate", "layer_thickness"]),
    place: z.enum(["on_site", "site_lab", "plant_lab", "outside_lab"]),
    sampleSourceKind: z.enum(["site", "borrow_area", "quarry", "plant", "stockpile", "other"]),
    status: z.enum(["draft", "submitted"]).optional(),
    verdict: z.enum(["pass", "fail", "na"]).optional(),
  });
export const insertLabTestAttachmentSchema = createInsertSchema(labTestAttachments)
  .omit({ id: true, createdAt: true })
  .extend({
    fileSize: z.number().int().nonnegative().max(15 * 1024 * 1024).nullable().optional(),
  });
export const insertLabCalibrationSchema = createInsertSchema(labCalibrations)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    kind: z.enum(["sand_pouring_cylinder", "speedy_moisture_meter", "proving_ring", "core_cutter"]),
    fileSize: z.number().int().nonnegative().max(15 * 1024 * 1024).nullable().optional(),
  });
export const insertMaterialBenchmarkSchema = createInsertSchema(materialBenchmarks)
  .omit({ id: true, sourceTestId: true, createdAt: true, updatedAt: true });
export const insertBoqItemQualitySpecSchema = createInsertSchema(boqItemQualitySpecs)
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend({
    frequencyUnit: z.enum(["sqm", "cum", "MT", "per_layer", "as_required"]),
  });
export const insertEquipmentSchema = createInsertSchema(equipmentLogs).omit({ id: true, dprId: true });
export const insertEquipmentActivityAllocationSchema = createInsertSchema(equipmentActivityAllocations).omit({ id: true, equipmentLogId: true, createdAt: true });
export const insertEquipmentActivitySegmentSchema = createInsertSchema(equipmentActivitySegments).omit({ id: true, equipmentLogId: true, createdAt: true });
export const insertEquipmentActivitySegmentBoqItemSchema = createInsertSchema(equipmentActivitySegmentBoqItems).omit({ id: true, segmentId: true, createdAt: true });
export const insertLabourSchema = createInsertSchema(labourLogs).omit({ id: true, dprId: true }).extend({
  count: z.number({ required_error: "Enter the number of workers", invalid_type_error: "Enter the number of workers" }).int(),
  hours: z.number().finite().min(0.5).max(24).nullable().optional(),
});
export const insertMaterialSchema = createInsertSchema(materialLogs).omit({ id: true, dprId: true });
export const insertSitePurchaseSchema = createInsertSchema(sitePurchases).omit({ id: true, dprId: true, documentStatus: true, finalSubmittedAt: true, finalSubmittedBy: true });
export const insertPlantReportSchema = createInsertSchema(plantReports).omit({ id: true, createdAt: true });
export const insertPlantProductionSchema = createInsertSchema(plantProduction).omit({ id: true, plantReportId: true });

export type Dpr = typeof dprs.$inferSelect;
export type ProgressEntry = typeof progressEntries.$inferSelect;
export type DprStructureItem = typeof dprStructureItems.$inferSelect;
export type DprSiteActivity = typeof dprSiteActivities.$inferSelect;
export type DprSiteActivityStaff = typeof dprSiteActivityStaff.$inferSelect;
export type LabTest = typeof labTests.$inferSelect;
export type LabTestAttachment = typeof labTestAttachments.$inferSelect;
export type LabCalibration = typeof labCalibrations.$inferSelect;
export type MaterialBenchmark = typeof materialBenchmarks.$inferSelect;
export type BoqItemQualitySpec = typeof boqItemQualitySpecs.$inferSelect;
export type EquipmentLog = typeof equipmentLogs.$inferSelect;
export type EquipmentActivityAllocation = typeof equipmentActivityAllocations.$inferSelect;
export type EquipmentActivitySegment = typeof equipmentActivitySegments.$inferSelect;
export type EquipmentActivitySegmentBoqItem = typeof equipmentActivitySegmentBoqItems.$inferSelect;
export type LabourLog = typeof labourLogs.$inferSelect;
export type MaterialLog = typeof materialLogs.$inferSelect;
export type SitePurchase = typeof sitePurchases.$inferSelect;
export type DprVersion = typeof dprVersions.$inferSelect;
export type PlantReport = typeof plantReports.$inferSelect;
export type PlantProduction = typeof plantProduction.$inferSelect;
export type PlantVersion = typeof plantVersions.$inferSelect;

// Composite Request Type for Creating a Full DPR
export const createDprRequestSchema = insertDprSchema.extend({
  // Legacy transient field accepted for payload compatibility. Server
  // recovery never trusts this client assertion; it derives eligibility from
  // BOQ references, project ownership, and the persisted transaction state.
  boqProjectRecoveryConfirmed: z.literal(true).optional(),
  progress: z.array(insertProgressSchema.extend({
    personnelIds: z.array(z.number()).optional(),
    // Existing DPR editors retain this persisted row identity even when a
    // legacy row has no stable entryKey. Storage uses it only to remap
    // server-owned review/scope facts; it is never inserted as a column.
    persistedId: z.number().int().positive().optional(),
    // Transient administrator evidence for a UOM conversion/override. The
    // storage layer records the normalized physical UOM and conversion note,
    // never this client-only control field.
    uomOverrideReason: z.string().trim().max(500).optional(),
  })).optional(),
  // Client-staged stoppages travel with their exact equipment-row position
  // until the transaction has created the equipment_logs serial id. Storage
  // strips this transient property before inserting equipment_logs.
  equipment: z.array(insertEquipmentSchema.extend({
    // Existing equipment_logs identity. It is never inserted; replacement
    // storage uses it to relink its explicitly source-linked stoppages.
    persistedId: z.number().int().positive().optional(),
    activityAllocations: z.array(z.object({
      // Source allocation identity is transient. It authorizes retaining a
      // deleted historical BOQ id only for that same source allocation.
      persistedId: z.number().int().positive().optional(),
      boqItemId: z.number().int().positive(),
      programmeBarId: z.number().int().positive().nullable().optional(),
      startTime: z.string(),
      endTime: z.string(),
      // Display-only client calculation. Storage always recomputes this value.
      hoursWorked: z.number().finite().positive().optional(),
    })).optional(),
    activitySegments: z.array(z.object({
      persistedId: z.number().int().positive().optional(),
      startTime: z.string(),
      endTime: z.string(),
      boqItems: z.array(z.object({
        persistedId: z.number().int().positive().optional(),
        boqItemId: z.number().int().positive(),
        programmeBarId: z.number().int().positive().nullable().optional(),
      })).min(1),
      // Display-only client calculation. Storage always recomputes this value.
      hoursWorked: z.number().finite().positive().optional(),
    })).optional(),
    breakdowns: z.array(z.object({
      clientKey: z.string().min(1),
      maintenanceLogId: z.number().int().positive().optional(),
      fromTime: z.string().optional(),
      toTime: z.string().optional(),
      description: z.string().optional(),
      responsibility: z.enum(["vendor", "hlc"]).or(z.literal("")).optional(),
      repairScope: z.enum(["vendor", "hlc"]).or(z.literal("")).optional(),
      debitableToVendor: z.boolean().optional(),
      remarks: z.string().optional(),
      // Files are uploaded before the DPR transaction.  Only validated object
      // metadata crosses this boundary; File objects never enter the API.
      attachment: z.object({
        fileName: z.string().min(1),
        objectPath: z.string().min(1),
        mimeType: z.string().min(1).optional(),
        fileSize: z.number().int().nonnegative().optional(),
      }).optional(),
    })).optional(),
  })).optional(),
  labour: z.array(insertLabourSchema.extend({
    persistedId: z.number().int().positive().optional(),
    workerNames: z.array(z.string()).optional(),
  }).transform(row => row.resourceScope === "general"
    ? { ...row, boqItemId: null }
    : row.boqItemId != null ? { ...row, resourceScope: null } : row)).optional(),
  labourBlocks: z.array(z.object({
    id: z.number().int().positive().optional(),
    kind: z.enum(["contractor", "individual"]),
    contractorName: z.string().max(160).nullable().optional(),
    workDone: z.string().max(240),
    groupForBilling: z.boolean().optional().default(false),
    groupName: z.string().max(160).nullable().optional(),
    workers: z.array(z.object({
      name: z.string().max(160),
      gender: z.enum(["M", "F"]),
      dayType: z.enum(["full_day", "half_day", "four_hours", "two_hours"]),
    })).optional().default([]),
  })).optional(),
  materials: z.array(insertMaterialSchema.extend({
    persistedId: z.number().int().positive().optional(),
  }).transform(row => row.resourceScope === "general"
    ? { ...row, boqItemId: null }
    : row.boqItemId != null ? { ...row, resourceScope: null } : row)).optional(),
  sitePurchases: z.array(insertSitePurchaseSchema.extend({
    // Transient row identity for independent Materials draft reconciliation.
    persistedId: z.number().int().positive().optional(),
  })).optional(),
  siteActivities: z.array(insertDprSiteActivitySchema.extend({
    persistedId: z.number().int().positive().optional(),
    personnelIds: z.array(z.number().int().positive()).optional(),
    attachment: z.object({
      fileName: z.string().min(1),
      objectPath: z.string().min(1),
      mimeType: z.string().min(1).optional(),
      fileSize: z.number().int().nonnegative().optional(),
    }).nullable().optional(),
  })).optional(),
  structureItems: z.array(insertDprStructureItemSchema.extend({
    persistedId: z.number().int().positive().optional(),
  })).optional(),
  // Stable entry keys are used rather than serial progress IDs because draft
  // replacement and versioning recreate progress rows.
  cutFillConsumptions: z.array(z.object({
    fillEntryKey: z.string().min(1),
    sourceEntryKey: z.string().min(1).nullable().optional(),
    openingBalanceId: z.number().int().positive().nullable().optional(),
    quantity: z.number().finite().positive(),
  })).optional(),
  clientTimestamp: z.string().optional(),
}).superRefine((input, ctx) => {
  input.equipment?.forEach((row, index) => {
    const message = equipmentStatusInputError(row, true);
    if (message) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["equipment", index, equipmentStatusRequiresReason(row.usageStatus, true)
          ? "usageStatusReason" : "usageStatus"],
        message,
      });
    }
  });
});

export type CreateDprRequest = z.infer<typeof createDprRequestSchema>;

export type DprWithDetails = Dpr & {
  authorName?: string;
  lastEditedByName?: string;
  submittedByName?: string;
  progress: ProgressEntry[];
  siteActivities: Array<DprSiteActivity & { personnelIds: number[]; staffNames: string[] }>;
  equipment: Array<EquipmentLog & {
    activitySegments?: Array<EquipmentActivitySegment & { boqItems: EquipmentActivitySegmentBoqItem[] }>;
    activityAllocations?: EquipmentActivityAllocation[];
  }>;
  labour: Array<LabourLog & { workerNames: string[] }>;
  materials: MaterialLog[];
  sitePurchases: SitePurchase[];
  structureItems: DprStructureItem[];
  cutFillConsumptions?: Array<{
    fillEntryKey: string;
    sourceEntryKey: string | null;
    openingBalanceId: number | null;
    quantity: number;
  }>;
};

// Composite Request Type for Creating a Plant Report
export const createPlantReportRequestSchema = insertPlantReportSchema.extend({
  production: z.array(insertPlantProductionSchema).optional(),
});

export type CreatePlantReportRequest = z.infer<typeof createPlantReportRequestSchema>;

export type PlantReportWithDetails = PlantReport & {
  production: PlantProduction[];
};

// App Settings Types
export type AppSetting = typeof appSettings.$inferSelect;
export const insertAppSettingSchema = createInsertSchema(appSettings).omit({ id: true, updatedAt: true });

// ============================================
// PLANT MODULE PHASE-1 - SCHEMAS & TYPES
// ============================================

// Insert Schemas
export const insertPartySchema = createInsertSchema(parties).omit({ id: true, createdAt: true });
export const insertPlantMaterialSchema = createInsertSchema(plantMaterials).omit({ id: true, createdAt: true });
export const insertMaterialOpeningStockSchema = createInsertSchema(materialOpeningStocks).omit({ id: true, createdAt: true });
export const insertMixTypeSchema = createInsertSchema(mixTypes).omit({ id: true, createdAt: true });
export const insertMixTemplateSchema = createInsertSchema(mixTemplates).omit({ id: true, createdAt: true });
export const insertMixTemplateComponentSchema = createInsertSchema(mixTemplateComponents).omit({ id: true });
export const insertEquipmentMasterSchema = createInsertSchema(equipmentMaster).omit({ id: true, createdAt: true });
export const insertMaterialReceiptSchema = createInsertSchema(materialReceipts).omit({ id: true, createdAt: true, documentStatus: true, finalSubmittedAt: true, finalSubmittedBy: true });
export const insertTruckDispatchSchema = createInsertSchema(truckDispatches).omit({ id: true, createdAt: true });
export const insertEquipmentUsageSchema = createInsertSchema(equipmentUsage).omit({ id: true, createdAt: true });
export const insertGeneratorLogSchema = createInsertSchema(generatorLogs).omit({ id: true, createdAt: true });
export const insertLdoLogSchema = createInsertSchema(ldoLogs).omit({ id: true, createdAt: true });
export const insertStockBalanceSchema = createInsertSchema(stockBalances).omit({ id: true, lastUpdated: true });
export const insertStockLedgerSchema = createInsertSchema(stockLedger).omit({ id: true, createdAt: true });
export const insertPackedStockDecantSchema = createInsertSchema(packedStockDecants).omit({ id: true, createdAt: true });
export const insertMaterialIssueSchema = createInsertSchema(materialIssues).omit({ id: true, createdAt: true });
export const insertMaterialReturnSchema = createInsertSchema(materialReturns).omit({ id: true, createdAt: true });
export const insertSiteMaterialTripSchema = createInsertSchema(siteMaterialTrips).omit({ id: true, createdAt: true, supplierVendorId: true, materialSourceVendorId: true });
export const insertStockReconciliationSessionSchema = createInsertSchema(stockReconciliationSessions).omit({ id: true, postedAt: true });
export const insertStockReconciliationItemSchema = createInsertSchema(stockReconciliationItems).omit({ id: true, createdAt: true });

// Types
export type Party = typeof parties.$inferSelect;
export type PlantMaterial = typeof plantMaterials.$inferSelect;
export type MaterialOpeningStock = typeof materialOpeningStocks.$inferSelect;
export type MixType = typeof mixTypes.$inferSelect;
export type MixTemplate = typeof mixTemplates.$inferSelect;
export type MixTemplateComponent = typeof mixTemplateComponents.$inferSelect;
export type EquipmentMasterType = typeof equipmentMaster.$inferSelect;
export type MaterialReceipt = typeof materialReceipts.$inferSelect;
export type TruckDispatch = typeof truckDispatches.$inferSelect;
export type EquipmentUsage = typeof equipmentUsage.$inferSelect & {
  usageDieselIssued?: number;
  directFillLitres?: number;
  directFills?: DieselDirectFillView[];
  dieselTopups?: EquipmentUsageDieselTopup[];
};
export type GeneratorLog = typeof generatorLogs.$inferSelect;
export type LdoLog = typeof ldoLogs.$inferSelect;
export type StockBalance = typeof stockBalances.$inferSelect;
export type StockLedgerEntry = typeof stockLedger.$inferSelect;
export type PackedStockDecant = typeof packedStockDecants.$inferSelect;
export type MaterialIssue = typeof materialIssues.$inferSelect;
export type MaterialReturn = typeof materialReturns.$inferSelect;
// Insert Types
export type InsertParty = z.infer<typeof insertPartySchema>;
export type InsertPlantMaterial = z.infer<typeof insertPlantMaterialSchema>;
export type InsertMaterialOpeningStock = z.infer<typeof insertMaterialOpeningStockSchema>;
export type InsertMixType = z.infer<typeof insertMixTypeSchema>;
export type InsertMixTemplate = z.infer<typeof insertMixTemplateSchema>;
export type InsertMixTemplateComponent = z.infer<typeof insertMixTemplateComponentSchema>;
export type InsertEquipmentMaster = z.infer<typeof insertEquipmentMasterSchema>;
export type InsertMaterialReceipt = z.infer<typeof insertMaterialReceiptSchema>;
export type InsertTruckDispatch = z.infer<typeof insertTruckDispatchSchema>;
export type InsertEquipmentUsage = z.infer<typeof insertEquipmentUsageSchema>;
export type InsertGeneratorLog = z.infer<typeof insertGeneratorLogSchema>;
export type InsertLdoLog = z.infer<typeof insertLdoLogSchema>;
export type InsertStockBalance = z.infer<typeof insertStockBalanceSchema>;
export type InsertStockLedger = z.infer<typeof insertStockLedgerSchema>;
export type InsertPackedStockDecant = z.infer<typeof insertPackedStockDecantSchema>;
export type InsertMaterialIssue = z.infer<typeof insertMaterialIssueSchema>;
export type InsertMaterialReturn = z.infer<typeof insertMaterialReturnSchema>;
export type SiteMaterialTrip = typeof siteMaterialTrips.$inferSelect;
export type InsertSiteMaterialTrip = z.infer<typeof insertSiteMaterialTripSchema>;
export type StockReconciliationSession = typeof stockReconciliationSessions.$inferSelect;
export type StockReconciliationItem = typeof stockReconciliationItems.$inferSelect;
export type InsertStockReconciliationSession = z.infer<typeof insertStockReconciliationSessionSchema>;
export type InsertStockReconciliationItem = z.infer<typeof insertStockReconciliationItemSchema>;

// Constants for UOM options
export const UOM_OPTIONS = ["MT", "Cum", "Liters", "Kgs", "CFT", "Barrels", "Nos"] as const;
export const EQUIPMENT_TYPES = ["Generator", "JCB", "Loader", "Tipper", "Truck", "Tractor"] as const;
export const METER_TYPES = ["hour_meter", "odometer"] as const;
export const MIX_TYPES = ["BC", "DBM"] as const;

// Default LDO norm (liters per ton)
export const DEFAULT_LDO_NORM = 6;

export const PERSONNEL_ROLES = [
  "Engineer", "Supervisor", "Assistant", "Foreman", "Other",
  "Technician", "Surveyor", "Lab technician", "Storekeeper", "Driver",
  "Operator", "Mason", "Carpenter", "Helper", "Office admin",
  "Plant in-charge", "Accountant",
] as const;

// Personnel Master
export const personnel = pgTable("personnel", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  role: text("role").notNull(), // Engineer, Supervisor, Assistant, Foreman, Other
  phone: text("phone"),
  isActive: integer("is_active").default(1),
  createdAt: timestamp("created_at").defaultNow(),
});

export const dprSiteActivityStaffRelations = relations(dprSiteActivityStaff, ({ one }) => ({
  siteActivity: one(dprSiteActivities, { fields: [dprSiteActivityStaff.siteActivityId], references: [dprSiteActivities.id] }),
  personnel: one(personnel, { fields: [dprSiteActivityStaff.personnelId], references: [personnel.id] }),
}));

// Activity-Personnel junction (tracks who was present per activity row)
export const activityPersonnel = pgTable("activity_personnel", {
  id: serial("id").primaryKey(),
  progressEntryId: integer("progress_entry_id").notNull(),
  personnelId: integer("personnel_id").notNull(),
});

export const insertPersonnelSchema = createInsertSchema(personnel).omit({ id: true, createdAt: true });
export const insertActivityPersonnelSchema = createInsertSchema(activityPersonnel).omit({ id: true });

export type Personnel = typeof personnel.$inferSelect;
export type InsertPersonnel = z.infer<typeof insertPersonnelSchema>;
export type ActivityPersonnel = typeof activityPersonnel.$inferSelect;
export type InsertActivityPersonnel = z.infer<typeof insertActivityPersonnelSchema>;

// ============================================
// FUEL STOCK TRACKING - BITUMEN & LDO
// ============================================

export const bitumenDipReadings = pgTable("bitumen_dip_readings", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  time: text("time"),
  tankNumber: integer("tank_number").notNull(),
  depthCm: real("depth_cm").notNull(),
  volumeLiters: real("volume_liters").notNull(),
  weightKg: real("weight_kg").notNull(),
  readingType: text("reading_type").notNull(),
  notes: text("notes"),
  plantName: text("plant_name").notNull().default("Main Plant"),
  sourceShiftLogId: integer("source_shift_log_id"),
  entryEvidence: jsonb("entry_evidence").$type<TankDipEvidence>(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  uniqDateTankTypePlant: uniqueIndex("bitumen_dip_readings_date_tank_type_plant_uq").on(
    table.date, table.tankNumber, table.readingType, table.plantName
  ),
}));

export const ldoFlowReadings = pgTable("ldo_flow_readings", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  time: text("time"),
  tankNumber: integer("tank_number").notNull().default(1),
  meterReading: real("meter_reading").notNull(),
  readingType: text("reading_type").notNull(),
  quantityLiters: real("quantity_liters"),
  notes: text("notes"),
  plantName: text("plant_name").notNull().default("Main Plant"),
  sourceShiftLogId: integer("source_shift_log_id"),
  sourceHeatingSessionId: integer("source_heating_session_id").references(() => bitumenHeatingSessions.id, { onDelete: "cascade" }),
  // Task #490 — Links a receipt-type flow reading back to the material_receipts
  // row that created it. Set automatically when an LDO material receipt is
  // created/updated; used to prevent double-counting and to cascade updates.
  sourceMaterialReceiptId: integer("source_material_receipt_id"),
  // Task #592 — Links a receipt-type flow reading back to the material_issues
  // row that created it when diesel/LDO is issued directly into an LDO tank.
  sourceMaterialIssueId: integer("source_material_issue_id"),
  // Task #255 — Denormalised dryer-source tag copied from the originating
  // shift log. Only set on tankNumber=2 (dryer-meter) rows. When present
  // and equal to "TANK_1", the litres recorded by this row are debited from
  // the Tank-1 stock balance instead of Tank-2 (dryer was fed from the boiler
  // tank for that shift). NULL means "treat the row as belonging to its
  // physical tankNumber" — used for manual entries and for boiler-meter
  // (tank=1) rows which always debit Tank-1.
  dryerFedFrom: text("dryer_fed_from"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const ldoDipReadings = pgTable("ldo_dip_readings", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  time: text("time"),
  tankNumber: integer("tank_number").notNull(),
  depthCm: real("depth_cm").notNull(),
  volumeLiters: real("volume_liters").notNull(),
  weightKg: real("weight_kg").notNull(),
  readingType: text("reading_type").notNull(),
  notes: text("notes"),
  plantName: text("plant_name").default("Main Plant"),
  sourceShiftLogId: integer("source_shift_log_id").references(() => plantShiftLogs.id, { onDelete: "set null" }),
  sourceHeatingSessionId: integer("source_heating_session_id").references(() => bitumenHeatingSessions.id, { onDelete: "set null" }),
  entryEvidence: jsonb("entry_evidence").$type<TankDipEvidence>(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  uniqDateTankTypePlant: uniqueIndex("ldo_dip_readings_date_tank_type_plant_uq").on(
    table.date, table.tankNumber, table.readingType, table.plantName
  ),
}));

export const insertBitumenDipReadingSchema = createInsertSchema(bitumenDipReadings).omit({ id: true, createdAt: true });
export const insertLdoFlowReadingSchema = createInsertSchema(ldoFlowReadings).omit({ id: true, createdAt: true });
export const insertLdoDipReadingSchema = createInsertSchema(ldoDipReadings).omit({ id: true, createdAt: true });
export type BitumenDipReading = typeof bitumenDipReadings.$inferSelect;
export type LdoFlowReading = typeof ldoFlowReadings.$inferSelect;
export type LdoDipReading = typeof ldoDipReadings.$inferSelect;
export type InsertBitumenDipReading = z.infer<typeof insertBitumenDipReadingSchema>;
export type InsertLdoFlowReading = z.infer<typeof insertLdoFlowReadingSchema>;
export type InsertLdoDipReading = z.infer<typeof insertLdoDipReadingSchema>;

// ============================================
// PLANT SHIFT LOG (Operator daily log + EoD)
// ============================================

export const SHIFT_IDLE_REASONS = [
  "Material Shortage",
  "Mechanical Breakdown",
  "Electrical",
  "Motor Tripping",
  "No Demand",
  "No Truck",
  "Power Failure",
  "Rain",
  "Other",
] as const;

export const plantShiftLogs = pgTable("plant_shift_logs", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  runType: text("run_type").notNull().default("production"),
  sectionsRun: jsonb("sections_run").$type<string[]>(),
  burnerLit: boolean("burner_lit").notNull().default(false),
  problemsFound: text("problems_found"),
  shiftCode: text("shift_code").notNull().default("DAY"),
  plantName: text("plant_name").notNull().default("Main Plant"),
  plantStartTime: text("plant_start_time"),
  plantStopTime: text("plant_stop_time"),
  weather: text("weather"),
  ambientTemp: real("ambient_temp"),
  bitumenTank1StockApproxMt: real("bitumen_tank1_stock_approx_mt"),
  bitumenTank2StockApproxMt: real("bitumen_tank2_stock_approx_mt"),
  bitumenTank1Temp: real("bitumen_tank1_temp"),
  bitumenTank2Temp: real("bitumen_tank2_temp"),
  bitumenTank1OpeningDip: real("bitumen_tank1_opening_dip"),
  bitumenTank1ClosingDip: real("bitumen_tank1_closing_dip"),
  bitumenTank2OpeningDip: real("bitumen_tank2_opening_dip"),
  bitumenTank2ClosingDip: real("bitumen_tank2_closing_dip"),
  ldoTank1OpeningMeter: real("ldo_tank1_opening_meter"),
  ldoTank1ClosingMeter: real("ldo_tank1_closing_meter"),
  ldoTank2OpeningMeter: real("ldo_tank2_opening_meter"),
  ldoTank2ClosingMeter: real("ldo_tank2_closing_meter"),
  // Task #344 — LDO dip-stick readings (cm) captured each shift; auto-synced
  // into ldo_dip_readings the same way bitumen dips flow through.
  ldoTank1OpeningDip: real("ldo_tank1_opening_dip"),
  ldoTank1ClosingDip: real("ldo_tank1_closing_dip"),
  ldoTank2OpeningDip: real("ldo_tank2_opening_dip"),
  ldoTank2ClosingDip: real("ldo_tank2_closing_dip"),
  // Task #255 — Which physical LDO storage tank fed the dryer on this
  // shift. The dryer flow-meter records litres burned at the dryer, but the
  // litres themselves are debited from whichever tank the supply line was
  // routed to (TANK_1 or TANK_2). Default TANK_2 keeps prior behaviour for
  // legacy rows where this column did not exist.
  dryerFedFrom: text("dryer_fed_from").notNull().default("TANK_2"),
  // Task #254 — operator toggle indicating the boiler runs during production
  // on this shift. When 1, the Boiler Meter opening/closing inputs are shown
  // and (closing − opening) is added to the production day's boiler-LDO total
  // (on top of the LDO rolled up from heating sessions attributed to this
  // production day). When 0, those inputs are hidden and contribute zero.
  boilerRunsDuringProduction: integer("boiler_runs_during_production").notNull().default(0),
  // Task #323 — when true, operator is recording a non-production day
  // (maintenance, inspection, standby). Bitumen Tanks, LDO Flow Meters
  // and Idle Events sections are hidden; Manpower + Remarks remain.
  noMainPlantOps: boolean("no_main_plant_ops").notNull().default(false),
  operatorName: text("operator_name"),
  supervisorName: text("supervisor_name"),
  remarks: text("remarks"),
  closeReason: text("close_reason"),
  isFinalized: integer("is_finalized").notNull().default(0),
  finalizedBy: text("finalized_by"),
  finalizedAt: timestamp("finalized_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  // Per-user record locking (Task #229).
  authorUserId: integer("author_user_id"),
  lockStatus: text("lock_status").notNull().default("locked"),
  unlockedByUserId: integer("unlocked_by_user_id"),
  unlockedAt: timestamp("unlocked_at"),
  unlockReason: text("unlock_reason"),
}, (table) => ({
  dateIdx: index("plant_shift_logs_date_idx").on(table.date),
  uniqDatePlant: uniqueIndex("plant_shift_logs_date_plant_uq").on(table.date, table.plantName),
}));

export const plantShiftLogManpower = pgTable("plant_shift_log_manpower", {
  id: serial("id").primaryKey(),
  shiftLogId: integer("shift_log_id").notNull(),
  name: text("name").notNull(),
  role: text("role"),
  contractorName: text("contractor_name"),
  category: text("category"),
  gender: text("gender"),
});

export const labourBlocks = pgTable("labour_blocks", {
  id: serial("id").primaryKey(),
  sourceType: text("source_type").notNull(),
  sourceId: integer("source_id").notNull(),
  workDate: date("work_date").notNull(),
  siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
  plantName: text("plant_name"),
  kind: text("kind").notNull(),
  contractorName: text("contractor_name"),
  workDone: text("work_done").notNull(),
  groupForBilling: boolean("group_for_billing").notNull().default(false),
  groupName: text("group_name"),
  createdByUserId: integer("created_by_user_id").references(() => users.id),
  createdByName: text("created_by_name").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedByUserId: integer("updated_by_user_id").references(() => users.id),
  updatedByName: text("updated_by_name"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  sourceIdx: index("labour_blocks_source_idx").on(table.sourceType, table.sourceId),
  workDateIdx: index("labour_blocks_work_date_idx").on(table.workDate),
  sourceCheck: check("labour_blocks_source_check", sql`${table.sourceType} IN ('dpr', 'plant_shift_log', 'day_work_log')`),
  kindCheck: check("labour_blocks_kind_check", sql`${table.kind} IN ('contractor', 'individual')`),
  groupCheck: check("labour_blocks_group_check", sql`(${table.groupForBilling} = false AND ${table.groupName} IS NULL) OR (${table.kind} = 'individual' AND ${table.groupForBilling} = true AND ${table.groupName} IS NOT NULL)`),
}));

export const labourBlockWorkers = pgTable("labour_block_workers", {
  id: serial("id").primaryKey(),
  blockId: integer("block_id").notNull().references(() => labourBlocks.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  gender: text("gender").notNull(),
  dayType: text("day_type").notNull(),
  manDays: numeric("man_days", { precision: 5, scale: 2 }).notNull(),
}, table => ({
  blockIdx: index("labour_block_workers_block_idx").on(table.blockId),
  genderCheck: check("labour_block_workers_gender_check", sql`${table.gender} IN ('M', 'F')`),
  dayTypeCheck: check("labour_block_workers_day_type_check", sql`${table.dayType} IN ('full_day', 'half_day', 'four_hours', 'two_hours')`),
}));

export const plantShiftLogIdle = pgTable("plant_shift_log_idle", {
  id: serial("id").primaryKey(),
  shiftLogId: integer("shift_log_id").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time"),
  reason: text("reason").notNull(),
  remarks: text("remarks"),
});

export const plantShiftLogVersions = pgTable("plant_shift_log_versions", {
  id: serial("id").primaryKey(),
  shiftLogId: integer("shift_log_id").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  editedBy: text("edited_by").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

// Audit log of every bulk-relabel/merge done from the worker-cleanup screen.
// Keeps a per-row snapshot of the previous (name, contractor, category, gender)
// so an admin can undo a wrong merge within the retention window (30 days).
export const plantShiftLogManpowerRelabelBatches = pgTable("plant_shift_log_manpower_relabel_batches", {
  id: serial("id").primaryKey(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  actor: text("actor").notNull(),
  fromNames: text("from_names").array().notNull(),
  toName: text("to_name").notNull(),
  contractorName: text("contractor_name").notNull(),
  category: text("category").notNull(),
  gender: text("gender").notNull(),
  rowCount: integer("row_count").notNull(),
  undoneAt: timestamp("undone_at"),
  undoneBy: text("undone_by"),
}, (t) => ({
  createdAtIdx: index("psl_relabel_batch_created_idx").on(t.createdAt),
}));

export const plantShiftLogManpowerRelabelSnapshots = pgTable("plant_shift_log_manpower_relabel_snapshots", {
  id: serial("id").primaryKey(),
  batchId: integer("batch_id").notNull(),
  manpowerId: integer("manpower_id").notNull(),
  prevName: text("prev_name").notNull(),
  prevContractorName: text("prev_contractor_name"),
  prevCategory: text("prev_category"),
  prevGender: text("prev_gender"),
}, (t) => ({
  batchIdx: index("psl_relabel_snap_batch_idx").on(t.batchId),
}));

// Persisted "not a duplicate" decisions made on the worker-cleanup screen.
// Each row is an unordered name-pair (nameA <= nameB after UPPER+trim) that an
// admin has dismissed as a false-positive duplicate suggestion. Subsequent
// loads of the cleanup screen suppress any cluster edge between these names so
// the same noisy pair stops re-appearing forever.
// `plantName` scopes the dismissal to a single plant ("site"). The sentinel
// value `__ALL_PLANTS__` represents the cross-plant view that combines every
// plant's workers (the default on the cleanup screen). Suppression only
// applies to the matching plant view, so dismissing "RAJU vs RAJU K" on Plant
// A never silences the same pair on Plant B.
export const plantShiftLogManpowerDismissedDups = pgTable("plant_shift_log_manpower_dismissed_dups", {
  id: serial("id").primaryKey(),
  plantName: text("plant_name").notNull(),
  nameA: text("name_a").notNull(),
  nameB: text("name_b").notNull(),
  dismissedBy: text("dismissed_by").notNull(),
  dismissedAt: timestamp("dismissed_at").defaultNow().notNull(),
}, (t) => ({
  uniqPair: uniqueIndex("psl_dup_dismiss_pair_uq").on(t.plantName, t.nameA, t.nameB),
  createdAtIdx: index("psl_dup_dismiss_created_idx").on(t.dismissedAt),
}));

export const ALL_PLANTS_SENTINEL = "__ALL_PLANTS__";

export type PlantShiftLogManpowerDismissedDup = typeof plantShiftLogManpowerDismissedDups.$inferSelect;

// Admin-managed custom token-equivalence pairs for the duplicate-suggester.
// `kind = 'alias'` adds an extra token-pair (e.g. CHIKKU↔CHANDRA) on top of the
// hard-coded SHORT_FORM_GROUPS and the auto-mined learned aliases. `kind =
// 'suppress_learned'` mutes a previously-mined learned token-pair without
// having to undo the original merge — useful when a wrong merge taught the
// system a noisy equivalence. Tokens are stored UPPER-cased and sorted
// (tokenA < tokenB) so the pair is unordered.
export const plantShiftLogManpowerCustomAliases = pgTable("plant_shift_log_manpower_custom_aliases", {
  id: serial("id").primaryKey(),
  tokenA: text("token_a").notNull(),
  tokenB: text("token_b").notNull(),
  kind: text("kind").notNull().default("alias"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({
  uniqPair: uniqueIndex("psl_custom_alias_pair_uq").on(t.tokenA, t.tokenB, t.kind),
}));

export type PlantShiftLogManpowerCustomAlias = typeof plantShiftLogManpowerCustomAliases.$inferSelect;

// Audit feed for custom-alias dictionary edits (add/remove of explicit token
// equivalences and add/remove of admin-suppressed learned aliases). Mirrors
// plantShiftLogManpowerDupActivity so the same recent-activity timeline can
// surface alias changes alongside merges and dismissals. Each row snapshots
// the (tokenA, tokenB, kind) tuple so the original entry can still be rendered
// (and re-applied as a one-click revert) even after the underlying custom-
// alias row has been deleted. `action` is one of:
//   - 'add'    → admin added a custom alias or muted a learned alias.
//   - 'remove' → admin removed a custom alias or unmuted a learned alias.
// `kind` carries the same discriminator stored on plantShiftLogManpowerCustomAliases
// ('alias', 'suppress_learned', 'suppress_learned_pair') so a revert knows how
// to round-trip the entry through the existing add/delete endpoints.
export const plantShiftLogManpowerAliasActivity = pgTable("plant_shift_log_manpower_alias_activity", {
  id: serial("id").primaryKey(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  kind: text("kind").notNull(),
  tokenA: text("token_a").notNull(),
  tokenB: text("token_b").notNull(),
}, (t) => ({
  createdAtIdx: index("psl_alias_activity_created_idx").on(t.createdAt),
}));

export type PlantShiftLogManpowerAliasActivity = typeof plantShiftLogManpowerAliasActivity.$inferSelect;

// Audit feed for "not a duplicate" dismissals and their restores (single +
// bulk). Mirrors the merge audit kept in plantShiftLogManpowerRelabelBatches
// so the worker-cleanup screen can show every action in a single recent-
// activity timeline. Each row captures the operator (actor), plant scope, the
// affected name-pairs (snapshotted as JSON so a later delete of the dismissed
// row does not lose the context), and a precomputed pairCount for fast UI
// rendering of bulk operations. `action` is one of:
//   - 'dismiss'      → admin marked one or more pairs as not-a-duplicate.
//   - 'restore'      → admin un-dismissed a single pair.
//   - 'bulk_restore' → admin un-dismissed many pairs in one click (multi-
//                       select restore or "older than N days" purge).
export const plantShiftLogManpowerDupActivity = pgTable("plant_shift_log_manpower_dup_activity", {
  id: serial("id").primaryKey(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  actor: text("actor").notNull(),
  plantName: text("plant_name").notNull(),
  action: text("action").notNull(),
  pairs: jsonb("pairs").notNull(),
  pairCount: integer("pair_count").notNull(),
}, (t) => ({
  createdAtIdx: index("psl_dup_activity_created_idx").on(t.createdAt),
}));

export type PlantShiftLogManpowerDupActivity = typeof plantShiftLogManpowerDupActivity.$inferSelect;

export const insertPlantShiftLogSchema = createInsertSchema(plantShiftLogs).omit({ id: true, createdAt: true, updatedAt: true, finalizedAt: true, isFinalized: true, finalizedBy: true });
export const insertPlantShiftLogManpowerSchema = createInsertSchema(plantShiftLogManpower).omit({ id: true });
export const insertPlantShiftLogIdleSchema = createInsertSchema(plantShiftLogIdle).omit({ id: true });

export type PlantShiftLog = typeof plantShiftLogs.$inferSelect;
export type InsertPlantShiftLog = z.infer<typeof insertPlantShiftLogSchema>;
export type PlantShiftLogManpower = typeof plantShiftLogManpower.$inferSelect;
export type InsertPlantShiftLogManpower = z.infer<typeof insertPlantShiftLogManpowerSchema>;
export type PlantShiftLogIdle = typeof plantShiftLogIdle.$inferSelect;
export type InsertPlantShiftLogIdle = z.infer<typeof insertPlantShiftLogIdleSchema>;
export type PlantShiftLogManpowerRelabelBatch = typeof plantShiftLogManpowerRelabelBatches.$inferSelect;
export type PlantShiftLogManpowerRelabelSnapshot = typeof plantShiftLogManpowerRelabelSnapshots.$inferSelect;

// ============================================
// BITUMEN HEATING SESSIONS
// ============================================

export const HEATING_SESSION_TYPES = ["NIGHT_PREHEAT", "DAY_MAINTENANCE"] as const;

// Task #254 — Display labels for heating session types. Enum values stay
// NIGHT_PREHEAT / DAY_MAINTENANCE (DB + API contract), but everywhere a label
// is shown to the user it must come from this map.
export const HEATING_SESSION_TYPE_LABELS: Record<typeof HEATING_SESSION_TYPES[number], string> = {
  NIGHT_PREHEAT: "Night pre-heat (before production)",
  DAY_MAINTENANCE: "Daytime run (outside production)",
};
export function heatingSessionTypeLabel(t: string | null | undefined): string {
  if (!t) return "—";
  return (HEATING_SESSION_TYPE_LABELS as Record<string, string>)[t] ?? t;
}
export const HEATING_DG_MODES = ["none", "inline", "link"] as const;

export const bitumenHeatingSessions = pgTable("bitumen_heating_sessions", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  sessionType: text("session_type").notNull().default("NIGHT_PREHEAT"),
  plantName: text("plant_name").notNull().default("Main Plant"),
  staffName: text("staff_name"),
  staffRole: text("staff_role"),
  startTime: text("start_time"),
  endTime: text("end_time"),
  durationHours: real("duration_hours"),
  hotOilTempStart: real("hot_oil_temp_start"),
  hotOilTempEnd: real("hot_oil_temp_end"),
  hotOilSupplyTemp: real("hot_oil_supply_temp"),
  hotOilReturnTemp: real("hot_oil_return_temp"),
  bitumenTank1TempStart: real("bitumen_tank1_temp_start"),
  bitumenTank1TempEnd: real("bitumen_tank1_temp_end"),
  bitumenTank2TempStart: real("bitumen_tank2_temp_start"),
  bitumenTank2TempEnd: real("bitumen_tank2_temp_end"),
  ldoTank1OpeningMeter: real("ldo_tank1_opening_meter"),
  ldoTank1ClosingMeter: real("ldo_tank1_closing_meter"),
  ldoTank1Consumed: real("ldo_tank1_consumed"),
  ldoTank1OpeningDip: real("ldo_tank1_opening_dip"),
  ldoTank1ClosingDip: real("ldo_tank1_closing_dip"),
  ldoTank2OpeningDip: real("ldo_tank2_opening_dip"),
  ldoTank2ClosingDip: real("ldo_tank2_closing_dip"),
  // Task #255 — Which physical LDO storage tank fed the dryer at the time
  // of this heating session. Heating sessions only record the Boiler meter
  // (Tank-1 stock), so this field is documentation-only here, but kept on
  // the row so downstream stock-balance code paths have a single, consistent
  // source for the dryer-source choice. Nullable so sessions without an
  // explicit operator choice can be distinguished from deliberate TANK_2 picks.
  dryerFedFrom: text("dryer_fed_from"),
  dgMode: text("dg_mode").notNull().default("none"),
  dgGeneratorName: text("dg_generator_name"),
  dgStartTime: text("dg_start_time"),
  dgEndTime: text("dg_end_time"),
  dgHoursRun: real("dg_hours_run"),
  dgOpeningHourMeter: real("dg_opening_hour_meter"),
  dgClosingHourMeter: real("dg_closing_hour_meter"),
  dgOpeningDiesel: real("dg_opening_diesel"),
  dgOpeningDipCm: real("dg_opening_dip_cm"),
  dgClosingDipCm: real("dg_closing_dip_cm"),
  dgIssuedDiesel: real("dg_issued_diesel"),
  dgClosingDiesel: real("dg_closing_diesel"),
  dgDieselConsumed: real("dg_diesel_consumed"),
  generatorLogId: integer("generator_log_id"),
  remarks: text("remarks"),
  isFinalized: integer("is_finalized").notNull().default(0),
  createdBy: text("created_by"),
  finalizedBy: text("finalized_by"),
  finalizedAt: timestamp("finalized_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  dateIdx: index("bitumen_heating_sessions_date_idx").on(table.date),
}));

export const plantHeatingSessionVersions = pgTable("plant_heating_session_versions", {
  id: serial("id").primaryKey(),
  sessionId: integer("session_id").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  editedBy: text("edited_by").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertBitumenHeatingSessionSchema = createInsertSchema(bitumenHeatingSessions).omit({
  id: true, createdAt: true, updatedAt: true, finalizedAt: true, isFinalized: true, finalizedBy: true,
});
export type BitumenHeatingSession = typeof bitumenHeatingSessions.$inferSelect;
export type InsertBitumenHeatingSession = z.infer<typeof insertBitumenHeatingSessionSchema>;
export type PlantHeatingSessionVersion = typeof plantHeatingSessionVersions.$inferSelect;

// Task #255 — allowed values for the "Dryer fed from" picker. Used to
// constrain the column on both plant_shift_logs and bitumen_heating_sessions
// at the API layer so unknown strings can't reach the stock-routing logic.
export const DRYER_SOURCE_TANKS = ["TANK_1", "TANK_2"] as const;
export type DryerSourceTank = typeof DRYER_SOURCE_TANKS[number];

export const upsertBitumenHeatingSessionSchema = insertBitumenHeatingSessionSchema.extend({
  id: z.number().optional(),
  pin: z.string().optional(),
  editedBy: z.string().optional(),
  sessionType: z.enum(HEATING_SESSION_TYPES),
  dgMode: z.enum(["none", "inline", "link"]),
  // Task #255 / Task #359 — accept either of the two enum values or null
  // (no value selected by the operator). Column is now nullable so null is
  // stored as-is; the list badge only renders for explicit TANK_1/TANK_2 picks.
  dryerFedFrom: z.enum(DRYER_SOURCE_TANKS).nullable().optional(),
});
export type UpsertBitumenHeatingSessionInput = z.infer<typeof upsertBitumenHeatingSessionSchema>;

export const LABOUR_CATEGORIES = ["MASON", "HELPER", "MAZDOOR", "CARPENTER", "BAR-BENDER", "OPERATOR", "DRIVER", "ELECTRICIAN", "MECHANIC", "WATCHMAN", "OTHER"] as const;
export const LABOUR_GENDERS = ["MALE", "FEMALE"] as const;

export const plantShiftLogManpowerInputSchema = z.object({
  name: z.string().min(1, "Name required"),
  role: z.string().optional().nullable(),
  contractorName: z.string().min(1, "Contractor required"),
  category: z.enum(LABOUR_CATEGORIES, { errorMap: () => ({ message: "Category must be one of LABOUR_CATEGORIES" }) }),
  gender: z.enum(LABOUR_GENDERS),
});

export const plantShiftLogIdleInputSchema = z.object({
  startTime: z.string().min(1, "Start time required"),
  endTime: z.string().nullable().optional(),
  reason: z.enum(SHIFT_IDLE_REASONS),
  remarks: z.string().optional().nullable(),
});

export const upsertPlantShiftLogSchema = insertPlantShiftLogSchema.extend({
  runType: z.enum(["production", "trial", "maintenance"]).optional().default("production"),
  sectionsRun: z.array(z.string()).optional().default([]),
  burnerLit: z.boolean().optional().default(false),
  problemsFound: z.string().nullable().optional(),
  manpower: z.array(plantShiftLogManpowerInputSchema).optional(),
  labourBlocks: z.array(z.object({
    id: z.number().int().positive().optional(),
    kind: z.enum(["contractor", "individual"]),
    contractorName: z.string().max(160).nullable().optional(),
    workDone: z.string().max(240),
    groupForBilling: z.boolean().optional().default(false),
    groupName: z.string().max(160).nullable().optional(),
    workers: z.array(z.object({
      name: z.string().max(160),
      gender: z.enum(["M", "F"]),
      dayType: z.enum(["full_day", "half_day", "four_hours", "two_hours"]),
    })).optional().default([]),
  })).optional(),
  idleEvents: z.array(plantShiftLogIdleInputSchema).optional().default([]),
  editedBy: z.string().optional(),
  // Task #255 — constrain dryer-source to the supported enum at the API
  // layer so an unknown string never reaches the stock-routing logic in
  // _syncShiftLogReadings / computeTankStock.
  dryerFedFrom: z.enum(DRYER_SOURCE_TANKS).optional().default("TANK_2"),
});

export type UpsertPlantShiftLogInput = z.infer<typeof upsertPlantShiftLogSchema>;

export type PlantShiftLogWithDetails = PlantShiftLog & {
  manpower: PlantShiftLogManpower[];
  labourBlocks?: Array<{
    id: number; kind: "contractor" | "individual"; contractorName: string | null; workDone: string;
    groupForBilling: boolean; groupName: string | null; createdByName: string; createdAt: Date;
    updatedByName: string | null; updatedAt: Date;
    workers: Array<{ id: number; name: string; gender: string; dayType: string; manDays: string | number }>;
  }>;
  idleEvents: PlantShiftLogIdle[];
};

// ============================================
// ADMIN NOTIFICATIONS
// ============================================

export const adminNotifications = pgTable("admin_notifications", {
  id: serial("id").primaryKey(),
  type: text("type").notNull(), // "info", "warning", "success", "error"
  title: text("title").notNull(),
  message: text("message").notNull(),
  isRead: integer("is_read").default(0),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertAdminNotificationSchema = createInsertSchema(adminNotifications).omit({ id: true, createdAt: true });
export type AdminNotification = typeof adminNotifications.$inferSelect;
export type InsertAdminNotification = z.infer<typeof insertAdminNotificationSchema>;

// ============================================
// CONSUMPTION ADJUSTMENT AUDIT LOG
// ============================================

export const consumptionAuditLog = pgTable("consumption_audit_log", {
  id: serial("id").primaryKey(),
  dispatchId: integer("dispatch_id").notNull(), // Reference to truck_dispatches
  adjustmentType: text("adjustment_type").notNull(), // "bitumen" or "ldo"
  previousValue: real("previous_value"), // Value before adjustment
  newValue: real("new_value").notNull(), // Value after adjustment
  theoreticalValue: real("theoretical_value").notNull(), // Expected value from formula
  variancePercent: real("variance_percent").notNull(), // Deviation from theoretical
  adjustedBy: text("adjusted_by").notNull(), // Role who made the change (operator/manager/admin)
  reason: text("reason"), // Optional reason for adjustment
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertConsumptionAuditLogSchema = createInsertSchema(consumptionAuditLog).omit({ id: true, createdAt: true });
export type ConsumptionAuditLog = typeof consumptionAuditLog.$inferSelect;
export type InsertConsumptionAuditLog = z.infer<typeof insertConsumptionAuditLogSchema>;

// Tolerance constant for consumption validation (±10%)
export const CONSUMPTION_TOLERANCE_PERCENT = 10;

// ============================================
// SITES MASTER
// ============================================

export const sites = pgTable("sites", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  tallyCostCentreName: text("tally_cost_centre_name"),
  partyId: integer("party_id"),
  dispatchProSiteId: text("dispatchpro_site_id"),
  workName: text("work_name"),
  clientDepartment: text("client_department"),
  division: text("division"),
  mandal: text("mandal"),
  district: text("district"),
  agreementEstimateRef: text("agreement_estimate_ref"),
  estimateSorYear: text("estimate_sor_year"),
  mtPerCumFactor: numeric("mt_per_cum_factor", { precision: 12, scale: 6 }),
  isActive: integer("is_active").default(1),
  createdAt: timestamp("created_at").defaultNow(),
  // Module packaging: which optional modules are enabled for this site.
  // Empty array = all modules visible (default / backward-compatible).
  // Use explicit values to restrict: ["hmp"] enables HMP; ["hmp","rmc"] enables both;
  // ["roads"] alone (no "hmp", no "rmc") hides both plant modules.
  enabledModules: text("enabled_modules").array().notNull().default([]),
});

export const insertSiteSchema = createInsertSchema(sites).omit({ id: true, createdAt: true });
export type Site = typeof sites.$inferSelect;
export type InsertSite = z.infer<typeof insertSiteSchema>;

// ============================================
// PUSH SUBSCRIPTIONS
// ============================================

export const pushSubscriptions = pgTable("push_subscriptions", {
  id: serial("id").primaryKey(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  label: text("label"),
  // Deterministic role assigned at subscribe time from the user's session:
  // "admin" | "manager". Used to route targeted alerts to the right audience.
  role: text("role"),
  // FK to the user who subscribed this device. Nullable for legacy anonymous
  // rows so they continue to be delivered as-is.
  userId: integer("user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertPushSubscriptionSchema = createInsertSchema(pushSubscriptions).omit({ id: true, createdAt: true });
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type InsertPushSubscription = z.infer<typeof insertPushSubscriptionSchema>;

// ============================================
// PURCHASE INDENTS
// ============================================

export const purchaseIndents = pgTable("purchase_indents", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  indentNo: text("indent_no").notNull(),
  proposedBy: text("proposed_by").notNull(),
  raisedBy: text("raised_by").notNull(),
  status: text("status").default("pending").notNull(),
  remarks: text("remarks"),
  approvalRemarks: text("approval_remarks"),
  approvedBy: text("approved_by"),
  approvedAt: text("approved_at"),
  rejectionReason: text("rejection_reason"),
  notifyMessage: text("notify_message"),
  createdAt: timestamp("created_at").defaultNow(),
  siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
  raisedFrom: text("raised_from"),
  // Back-reference to the IRN that triggered this PI (if auto-raised).
  sourceIrnId: integer("source_irn_id"),
  // Per-user record locking (Task #229).
  authorUserId: integer("author_user_id"),
  lockStatus: text("lock_status").notNull().default("locked"),
  unlockedByUserId: integer("unlocked_by_user_id"),
  unlockedAt: timestamp("unlocked_at"),
  unlockReason: text("unlock_reason"),
  // Stores verification workflow
  storesStatus: text("stores_status"),
  storesVerifiedBy: text("stores_verified_by"),
  storesVerifiedAt: text("stores_verified_at"),
  // Material Indent type: 'stores' (default) or 'material' — material bypasses stores verification
  piType: text("pi_type").notNull().default("stores"),
  orderedAt: text("ordered_at"),
  // nullable FK to material_requirements.id — column added via ensureMaterialRequirementsTable
  requirementId: integer("requirement_id"),
  // allocationId references material_requirement_allocations.id — column added via ensureMaterialRequirementsTable
  allocationId: integer("allocation_id"),
  // PI-LINK-01: a close-with-balance snapshot preserves the outstanding amount
  // per item and the reason/actor/time. Reopening clears these current-state
  // fields; the audit log retains the close and reopen history.
  closedBalanceReason: text("closed_balance_reason"),
  closedBalanceSnapshot: jsonb("closed_balance_snapshot").$type<{
    priorStatus: string;
    items: Array<{ itemId: number; description: string; orderedQty: number; deliveredQty: number; balanceQty: number; uom: string }>;
  }>(),
  closedBalanceByUserId: integer("closed_balance_by_user_id").references(() => users.id, { onDelete: "set null" }),
  closedBalanceAt: timestamp("closed_balance_at"),
});

export const purchaseIndentItems = pgTable("purchase_indent_items", {
  id: serial("id").primaryKey(),
  indentId: integer("indent_id").notNull(),
  description: text("description").notNull(),
  qty: real("qty").notNull(),
  uom: text("uom").notNull(),
  purpose: text("purpose").notNull(),
  priority: text("priority").default("normal").notNull(),
  materialId: integer("material_id").references(() => plantMaterials.id, { onDelete: "set null" }),
  // nullable FK to store_items.id — set when PI item is linked to a store_item requirement;
  // column added via ensureMaterialRequirementsTable (idempotent ALTER TABLE)
  storeItemId: integer("store_item_id"),
  estRate: real("est_rate"),
  estAmount: real("est_amount"),
  requiredBy: date("required_by"),
  approvedQty: real("approved_qty"),
  purchaseStatus: text("purchase_status"),
  qtyPurchased: real("qty_purchased"),
  deliveredQty: real("delivered_qty").notNull().default(0),
  vendor: text("vendor"),
  vendorId: integer("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
  billNo: text("bill_no"),
  rate: real("rate"),
  amount: real("amount"),
  purchaseRemarks: text("purchase_remarks"),
  cancelledBy: text("cancelled_by"),
  cancelledAt: text("cancelled_at"),
  reviewerNote: text("reviewer_note"),
  // Stores verification per item
  stockStatus: text("stock_status"),
  stockAvailableQty: real("stock_available_qty"),
  storesItemNote: text("stores_item_note"),
  // Procurement tracking per item
  expectedDelivery: date("expected_delivery"),
  orderPlacedAt: text("order_placed_at"),
  paymentMode: text("payment_mode"),
  // Specification / part number
  spec: text("spec"),
  partNo: text("part_no"),
  // Who physically purchased this item
  purchasedBy: text("purchased_by"),
  purchasedByUserId: integer("purchased_by_user_id"),
  // Dual-route procurement fields
  procurementRoute: text("procurement_route"), // 'stores' | 'bulk_plant' — auto-filled from plant_materials
  orderedQty: real("ordered_qty"),             // qty placed on order with supplier
  totalPurchasedQty: real("total_purchased_qty"), // running total across all purchaser_action transactions
  totalAcceptedQty: real("total_accepted_qty"),   // running total across all handover/receipt transactions
  totalRejectedQty: real("total_rejected_qty"),   // running total of rejected/damaged qty
  linkedReceiptId: integer("linked_receipt_id"),   // links to material_receipts.id for Material Indent receipts
  // Batch 11 — Pending Store Receipt
  paidBy: text("paid_by"),                         // "company" | named person for reimbursement tracking
  linkedGrnId: integer("linked_grn_id"),           // auto-created draft store_grn from purchaser action
  // Ordered-awaiting-delivery tracking (Task #1302)
  orderNo: text("order_no"),                       // PO / order reference provided when action = "ordered"
  orderedByUserId: integer("ordered_by_user_id"),  // user who placed the order
  orderedByName: text("ordered_by_name"),          // display name of person who placed the order
});

// Optional, independently editable PO snapshot. Rejected rows remain as history;
// the partial unique index guarantees one active lifecycle per PI item.
export const purchaseOrders = pgTable("purchase_orders", {
  id: serial("id").primaryKey(),
  purchaseIndentId: integer("purchase_indent_id").notNull().references(() => purchaseIndents.id),
  purchaseIndentItemId: integer("purchase_indent_item_id").notNull().references(() => purchaseIndentItems.id),
  status: text("status").notNull().default("draft"),
  orderNo: text("order_no"),
  vendorId: integer("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
  vendorName: text("vendor_name").notNull(),
  vendorBusinessName: text("vendor_business_name"),
  vendorGst: text("vendor_gst"),
  vendorPan: text("vendor_pan"),
  vendorAddress: text("vendor_address"),
  description: text("description").notNull(),
  spec: text("spec"),
  quantity: real("quantity").notNull(),
  unit: text("unit").notNull(),
  rate: real("rate"),
  expectedDelivery: text("expected_delivery"),
  paymentTerms: text("payment_terms"),
  destination: text("destination"),
  raisedByUserId: integer("raised_by_user_id").notNull().references(() => users.id),
  raisedAt: timestamp("raised_at").notNull().defaultNow(),
  submittedAt: timestamp("submitted_at"),
  approvedByUserId: integer("approved_by_user_id").references(() => users.id),
  approvedAt: timestamp("approved_at"),
  rejectionReason: text("rejection_reason"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("purchase_orders_one_active_per_item").on(table.purchaseIndentItemId).where(sql`${table.status} <> 'rejected'`),
  check("purchase_orders_status_check", sql`${table.status} IN ('draft', 'submitted', 'approved', 'rejected')`),
]);
export type PurchaseOrder = typeof purchaseOrders.$inferSelect;

export const purchaseIndentItemHistory = pgTable("purchase_indent_item_history", {
  id: serial("id").primaryKey(),
  itemId: integer("item_id").notNull(),
  action: text("action").notNull(),
  actionBy: text("action_by").notNull(),
  actionAt: timestamp("action_at").defaultNow(),
  notes: text("notes"),
  qtyValue: real("qty_value"),
  vendor: text("vendor"),
  billNo: text("bill_no"),
  rate: real("rate"),
  amount: real("amount"),
});

export const purchaseIndentsRelations = relations(purchaseIndents, ({ many }) => ({
  items: many(purchaseIndentItems),
}));

export const purchaseIndentItemsRelations = relations(purchaseIndentItems, ({ one, many }) => ({
  indent: one(purchaseIndents, { fields: [purchaseIndentItems.indentId], references: [purchaseIndents.id] }),
  history: many(purchaseIndentItemHistory),
}));

export const purchaseIndentItemHistoryRelations = relations(purchaseIndentItemHistory, ({ one }) => ({
  item: one(purchaseIndentItems, { fields: [purchaseIndentItemHistory.itemId], references: [purchaseIndentItems.id] }),
}));

export const insertPurchaseIndentSchema = createInsertSchema(purchaseIndents).omit({ id: true, createdAt: true });
export const insertPurchaseIndentItemSchema = createInsertSchema(purchaseIndentItems).omit({ id: true, deliveredQty: true, vendorId: true });
export const insertPurchaseIndentItemHistorySchema = createInsertSchema(purchaseIndentItemHistory).omit({ id: true, actionAt: true });
export type PurchaseIndent = typeof purchaseIndents.$inferSelect;
export type PurchaseIndentItem = typeof purchaseIndentItems.$inferSelect;
export type PurchaseIndentItemHistoryEntry = typeof purchaseIndentItemHistory.$inferSelect;
export type InsertPurchaseIndent = z.infer<typeof insertPurchaseIndentSchema>;
export type InsertPurchaseIndentItem = z.infer<typeof insertPurchaseIndentItemSchema>;
export type InsertPurchaseIndentItemHistory = z.infer<typeof insertPurchaseIndentItemHistorySchema>;

export type PurchaseIndentWithItems = PurchaseIndent & {
  items: (PurchaseIndentItem & { history?: PurchaseIndentItemHistoryEntry[] })[];
};

export const createPurchaseIndentRequestSchema = insertPurchaseIndentSchema.extend({
  siteId: z.number().int().nullish(),
  raisedFrom: z.string().nullish(),
  requirementId: z.number().int().nullish(), // optional link to material_requirements
  items: z.array(insertPurchaseIndentItemSchema.omit({ indentId: true })),
}).refine(
  (d) => (d.siteId != null && d.siteId > 0) || (d.raisedFrom != null && d.raisedFrom.trim().length > 0),
  { message: "Raised from / location is required", path: ["raisedFrom"] }
);
export type CreatePurchaseIndentRequest = z.infer<typeof createPurchaseIndentRequestSchema>;

// PI edits own planning fields only. Persisted IDs must survive validation;
// purchase/receipt tracking fields are never writable through this contract.
export const updatePurchaseIndentItemSchema = insertPurchaseIndentItemSchema.pick({
  description: true, spec: true, partNo: true, qty: true, uom: true,
  purpose: true, priority: true, materialId: true, estRate: true,
  estAmount: true, requiredBy: true,
}).extend({ id: z.number().int().positive().optional() });
export const updatePurchaseIndentRequestSchema = insertPurchaseIndentSchema.pick({
  date: true, proposedBy: true, raisedBy: true, remarks: true,
}).extend({
  siteId: z.number().int().nullish(),
  raisedFrom: z.string().nullish(),
  items: z.array(updatePurchaseIndentItemSchema),
}).refine(
  (d) => (d.siteId != null && d.siteId > 0) || !!d.raisedFrom?.trim(),
  { message: "Raised from / location is required", path: ["raisedFrom"] },
);
export type UpdatePurchaseIndentRequest = z.infer<typeof updatePurchaseIndentRequestSchema>;

// ============================================
// PI ITEM TRANSACTIONS
// One row per procurement event per item:
//   'purchaser_action' — purchaser fills order/purchase details
//   'handover'         — purchaser physically hands over to Stores (Route A)
//   'bulk_receipt'     — plant material receipt created (Route B)
// ============================================

export const piItemTransactions = pgTable("pi_item_transactions", {
  id: serial("id").primaryKey(),
  indentItemId: integer("indent_item_id").notNull(),
  indentId: integer("indent_id").notNull(),
  transactionType: text("transaction_type").notNull(), // 'purchaser_action' | 'handover' | 'bulk_receipt'
  // Purchaser action fields
  qty: real("qty"),                         // purchased qty (purchaser_action) or received qty (bulk_receipt)
  orderedQty: real("ordered_qty"),
  vendor: text("vendor"),
  rate: real("rate"),
  amount: real("amount"),
  paymentMode: text("payment_mode"),
  paidBy: text("paid_by"),                  // "company" | named person for reimbursement tracking (Batch 11)
  expectedDeliveryDate: date("expected_delivery_date"),
  reasonCode: text("reason_code"),          // mandatory when qty < approvedQty
  // Handover fields (Route A)
  handoverQty: real("handover_qty"),
  acceptedQty: real("accepted_qty"),        // Stores-accepted qty — GRN is based on this
  rejectedQty: real("rejected_qty"),
  handoverDate: date("handover_date"),
  receivedBy: text("received_by"),          // Stores personnel who received
  storesRemarks: text("stores_remarks"),
  // General
  remarks: text("remarks"),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertPiItemTransactionSchema = createInsertSchema(piItemTransactions).omit({ id: true, createdAt: true });
export type PiItemTransaction = typeof piItemTransactions.$inferSelect;
export type InsertPiItemTransaction = z.infer<typeof insertPiItemTransactionSchema>;

// ============================================
// INTERNAL REQUISITION NOTES (IRN)
// ============================================

export const internalRequisitions = pgTable("internal_requisitions", {
  id: serial("id").primaryKey(),
  irnNo: text("irn_no").notNull().unique(),
  date: date("date").notNull(),
  raisedBy: text("raised_by").notNull(),
  raisedByUserId: integer("raised_by_user_id"),
  raisedFrom: text("raised_from").notNull(), // Site Operations | HMP Plant | Equipment & Fleet | RMC Operations
  siteId: integer("site_id"),               // relevant for Site Operations + Equipment & Fleet
  status: text("status").default("pending_stores").notNull(), // pending_stores | stores_verified | approved | rejected | closed
  remarks: text("remarks"),
  storesRemarks: text("stores_remarks"),
  storesVerifiedBy: text("stores_verified_by"),
  storesVerifiedAt: timestamp("stores_verified_at"),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at"),
  approvalRemarks: text("approval_remarks"),
  rejectedBy: text("rejected_by"),
  rejectedAt: timestamp("rejected_at"),
  rejectionReason: text("rejection_reason"),
  closedBy: text("closed_by"),
  closedAt: timestamp("closed_at"),
  linkedIssueId: integer("linked_issue_id"), // FK → store_issues (set when Issue Voucher is recorded)
  createdAt: timestamp("created_at").defaultNow(),
  // nullable FK to material_requirements.id — column added via ensureMaterialRequirementsTable
  requirementId: integer("requirement_id"),
  allocationId: integer("allocation_id"),
});

export const internalRequisitionItems = pgTable("internal_requisition_items", {
  id: serial("id").primaryKey(),
  irnId: integer("irn_id").notNull().references(() => internalRequisitions.id, { onDelete: "cascade" }),
  material: text("material").notNull(),
  qty: real("qty").notNull(),
  uom: text("uom").notNull().default("MT"),
  urgency: text("urgency").notNull().default("normal"), // normal | high | urgent
  purpose: text("purpose").notNull(),
  needByDate: date("need_by_date"),
  stockAvailable: real("stock_available"),
  issueQty: real("issue_qty"),
  procureQty: real("procure_qty"),
  itemStatus: text("item_status").notNull().default("pending"), // pending | issued | queued_procurement | partially_issued
  storesAction: text("stores_action"), // issue | procure | split
  storesNotes: text("stores_notes"),
  storeItemId: integer("store_item_id"), // optional FK → store_items (set when recording issue for store items)
  materialId: integer("material_id").references(() => plantMaterials.id), // optional FK → plant_materials (for bulk material items)
  actualIssuedQty: real("actual_issued_qty"), // what was actually dispatched (may differ from issueQty)
});

export const internalRequisitionsRelations = relations(internalRequisitions, ({ many }) => ({
  items: many(internalRequisitionItems),
}));

export const internalRequisitionItemsRelations = relations(internalRequisitionItems, ({ one }) => ({
  irn: one(internalRequisitions, { fields: [internalRequisitionItems.irnId], references: [internalRequisitions.id] }),
}));

export const insertInternalRequisitionSchema = createInsertSchema(internalRequisitions).omit({ id: true, createdAt: true });
export const insertInternalRequisitionItemSchema = createInsertSchema(internalRequisitionItems).omit({ id: true });

export type InternalRequisition = typeof internalRequisitions.$inferSelect;
export type InternalRequisitionItem = typeof internalRequisitionItems.$inferSelect;
export type InsertInternalRequisition = z.infer<typeof insertInternalRequisitionSchema>;
export type InsertInternalRequisitionItem = z.infer<typeof insertInternalRequisitionItemSchema>;

export type InternalRequisitionWithItems = InternalRequisition & {
  items: InternalRequisitionItem[];
  linkedPiId?: number | null;
  linkedPi?: { id: number; indentNo: string; raisedBy: string; createdAt: Date | string | null } | null;
  linkedIssueNo?: string | null;
};

export const irnAuditLogs = pgTable("irn_audit_logs", {
  id: serial("id").primaryKey(),
  irnId: integer("irn_id").notNull().references(() => internalRequisitions.id, { onDelete: "cascade" }),
  event: text("event").notNull(), // opened | stores_verified | approved | rejected | closed | reopened
  actorName: text("actor_name").notNull(),
  notes: text("notes"),
  timestamp: timestamp("timestamp").defaultNow().notNull(),
});

export type IrnAuditLog = typeof irnAuditLogs.$inferSelect;
export type InsertIrnAuditLog = typeof irnAuditLogs.$inferInsert;

export const createIrnRequestSchema = z.object({
  date: z.string(),
  raisedFrom: z.string().min(1, "Section is required"),
  siteId: z.number().int().nullish(),
  raisedBy: z.string().min(1),
  raisedByUserId: z.number().int().optional(),
  requirementId: z.number().int().nullish(), // optional link to material_requirements
  remarks: z.string().optional(),
  items: z.array(z.object({
    material: z.string().min(1, "Material is required"),
    qty: z.number().positive("Qty must be > 0"),
    uom: z.string().min(1),
    urgency: z.enum(["normal", "high", "urgent"]).default("normal"),
    purpose: z.string().min(1, "Purpose is required"),
    needByDate: z.string().optional(),
    materialId: z.number().int().nullish(),   // optional link to plant_materials (plant_material requirements)
    storeItemId: z.number().int().nullish(),  // optional link to store_items (store_item requirements)
  })).min(1, "At least one item is required"),
});
export type CreateIrnRequest = z.infer<typeof createIrnRequestSchema>;

export const storesVerifyIrnSchema = z.object({
  storesRemarks: z.string().optional(),
  verifiedBy: z.string(),
  items: z.array(z.object({
    itemId: z.number().int(),
    storesAction: z.enum(["issue", "procure", "split"]),
    stockAvailable: z.number().min(0),
    issueQty: z.number().min(0),
    procureQty: z.number().min(0),
    storesNotes: z.string().optional(),
  })),
});
export type StoresVerifyIrnRequest = z.infer<typeof storesVerifyIrnSchema>;

export const approveIrnSchema = z.object({
  action: z.enum(["approve", "reject"]),
  remarks: z.string().optional(),
  actionBy: z.string(),
});
export type ApproveIrnRequest = z.infer<typeof approveIrnSchema>;

export const recordIrnIssueSchema = z.object({
  date: z.string().min(1, "Date is required"),
  issuedBy: z.string().min(1, "Issued By is required"),
  receivedBy: z.string().min(1, "Received By is required"),
  receiverDesignation: z.string().optional(),
  deliveryMode: z.enum(["vehicle", "hand_carried"]),
  vehicleType: z.string().optional(),
  vehicleNo: z.string().optional(),
  driverName: z.string().optional(),
  movementRemarks: z.string().optional(),
  items: z.array(z.object({
    irnItemId: z.number().int(),
    storeItemId: z.number().int().nullable().optional(),
    materialId: z.number().int().nullable().optional(),   // plant_materials FK — bulk material items
    partyId: z.number().int().nullable().optional(),      // whose plant stock to deduct
    actualIssuedQty: z.number().positive("Issued qty must be > 0"),
    uom: z.string(),
    materialText: z.string(),
  })).min(1, "At least one item required"),
});
export type RecordIrnIssueRequest = z.infer<typeof recordIrnIssueSchema>;

// ============================================
// DAILY DIESEL REQUIREMENTS
// ============================================

export const dieselRequirements = pgTable("diesel_requirements", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  raisedBy: text("raised_by").notNull(),
  totalPlanned: real("total_planned").notNull(),
  totalApproved: real("total_approved"),
  status: text("status").default("pending").notNull(),
  remarks: text("remarks"),
  verifiedBy: text("verified_by"),
  verifiedAt: text("verified_at"),
  verifyRemarks: text("verify_remarks"),
  approvedWithoutVerification: boolean("approved_without_verification").notNull().default(false),
  approvedBy: text("approved_by"),
  approvedAt: text("approved_at"),
  rejectionReason: text("rejection_reason"),
  qtyPurchased: real("qty_purchased"),
  filledDirectly: boolean("filled_directly").default(false),
  filledOn: date("filled_on"),
  supplier: text("supplier"),
  vendorId: integer("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
  billNo: text("bill_no"),
  rate: real("rate"),
  amount: real("amount"),
  purchasedAt: text("purchased_at"),
  purchaseRemarks: text("purchase_remarks"),
  // Batch 06M: PI-style payment details on the diesel purchase action.
  // paymentMode mirrors PI options (cash/credit/advance/upi/cheque/rtgs);
  // paidBy mirrors PI semantics: "company" or the payer's name for personal.
  paymentMode: text("payment_mode"),
  paidBy: text("paid_by"),
  // Bank/company account used for a company-paid diesel requirement. Nullable
  // so historical paid requirements remain readable without backfilling.
  paymentAccountKey: text("payment_account_key"),
  // 06M-F: explicit payment status — NEVER inferred from paymentMode/paidBy
  // being filled in. Only the dedicated mark-as-paid action sets "paid".
  paymentStatus: text("payment_status").default("pending"), // "pending" | "paid"
  paidAt: text("paid_at"),                       // server-set at pending→paid, same text convention as purchasedAt
  paymentRecordedBy: text("payment_recorded_by"), // server-set from authenticated user (approvedBy convention)
  createdAt: timestamp("created_at").defaultNow(),
  siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
  raisedFrom: text("raised_from"),
  // Per-user record locking (Task #229).
  authorUserId: integer("author_user_id"),
  lockStatus: text("lock_status").notNull().default("locked"),
  unlockedByUserId: integer("unlocked_by_user_id"),
  unlockedAt: timestamp("unlocked_at"),
  unlockReason: text("unlock_reason"),
});

export const dieselRequirementItems = pgTable("diesel_requirement_items", {
  id: serial("id").primaryKey(),
  requirementId: integer("requirement_id").notNull(),
  equipmentId: integer("equipment_id"),
  equipmentName: text("equipment_name").notNull(),
  purpose: text("purpose"),
  estHours: real("est_hours"),
  norm: real("norm"),
  normType: text("norm_type").default("hourly"),
  plannedQty: real("planned_qty").notNull(),
  verifiedQty: real("verified_qty"),
  verifyReason: text("verify_reason"),
  approvedQty: real("approved_qty"),
  directFillQty: real("direct_fill_qty"),
  directFillChoices: jsonb("direct_fill_choices").$type<Record<string, { signature: string; choice: DieselDirectFillChoice }>>(),
});

export const dieselRequirementsRelations = relations(dieselRequirements, ({ many }) => ({
  items: many(dieselRequirementItems),
}));

export const dieselRequirementItemsRelations = relations(dieselRequirementItems, ({ one }) => ({
  requirement: one(dieselRequirements, { fields: [dieselRequirementItems.requirementId], references: [dieselRequirements.id] }),
}));

export const insertDieselRequirementSchema = createInsertSchema(dieselRequirements).omit({ id: true, createdAt: true });
export const insertDieselRequirementItemSchema = createInsertSchema(dieselRequirementItems).omit({ id: true });
export type DieselRequirement = typeof dieselRequirements.$inferSelect;
export type DieselRequirementItem = typeof dieselRequirementItems.$inferSelect;
export type InsertDieselRequirement = z.infer<typeof insertDieselRequirementSchema>;
export type InsertDieselRequirementItem = z.infer<typeof insertDieselRequirementItemSchema>;

export type DieselRequirementWithItems = DieselRequirement & {
  items: DieselRequirementItem[];
  directFills?: DieselDirectFillView[];
};
export type DieselDirectFillChoice = "keep_purchase" | "keep_usage" | "different";
export type DieselDirectFillView = {
  requirementId: number; itemId: number; equipmentId: number; equipmentName: string;
  requirementDate?: string;
  date: string; quantity: number; appliedQuantity: number;
  usageId?: number | null;
  conflicts: { usageId: number; quantity: number; source: string; signature: string; choice?: DieselDirectFillChoice }[];
};

export const createDieselRequirementRequestSchema = insertDieselRequirementSchema.omit({ vendorId: true }).extend({
  siteId: z.number().int().nullish(),
  raisedFrom: z.string().nullish(),
  items: z.array(insertDieselRequirementItemSchema.omit({ requirementId: true })),
}).refine(
  (d) => (d.siteId != null && d.siteId > 0) || (d.raisedFrom != null && d.raisedFrom.trim().length > 0),
  { message: "Raised from / location is required", path: ["raisedFrom"] }
);
export type CreateDieselRequirementRequest = z.infer<typeof createDieselRequirementRequestSchema>;

// ============================================
// VENDOR BILLS
// ============================================

export const vendorBills = pgTable("vendor_bills", {
  id: serial("id").primaryKey(),
  // Null means ALL SITES; the confirmation flag distinguishes an explicit
  // choice from legacy rows whose original site answer is unknown.
  siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
  siteScopeConfirmed: boolean("site_scope_confirmed"),
  billDate: date("bill_date").notNull(),
  billNo: text("bill_no").notNull(),
  billType: text("bill_type").notNull(),
  vendorName: text("vendor_name").notNull(),
  vendorId: integer("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
  periodFrom: date("period_from"),
  periodTo: date("period_to"),
  status: text("status").default("draft").notNull(),
  notes: text("notes"),
  totalAmount: real("total_amount"),
  verifiedBy: text("verified_by"),
  verifiedAt: text("verified_at"),
  approvedBy: text("approved_by"),
  approvedAt: text("approved_at"),
  paidAt: text("paid_at"),
  // 06M-F §7A: who clicked "Mark as Paid" — same text actor convention as verifiedBy/approvedBy.
  paymentRecordedBy: text("payment_recorded_by"),
  paymentRemarks: text("payment_remarks"),
  // 06M-A: PI/diesel-style payment details — nullable, never backfilled.
  paymentMode: text("payment_mode"),
  paidBy: text("paid_by"),
  adjustmentLabel: text("adjustment_label"),
  adjustmentAmount: real("adjustment_amount").default(0),
  // Additive bill-level deductions/credits.  The nullable column preserves
  // compatibility with pre-VB18 rows; callers normalize NULL/missing values
  // to an empty list.
  additionalAdjustments: jsonb("additional_adjustments").$type<VendorBillAdditionalAdjustment[] | null>().default([]),
  gstRateEquipment: real("gst_rate_equipment"),
  gstRateMaterial: real("gst_rate_material"),
  gstRateTransport: real("gst_rate_transport"),
  gstRateLabour: real("gst_rate_labour"),
  tdsRate: real("tds_rate"),
  // Equipment Hire bills freeze this value at approval and can record a
  // cumulative payment against the individual bill.
  netPayableAmount: numeric("net_payable_amount", { precision: 14, scale: 2, mode: "number" }),
  amountPaid: numeric("amount_paid", { precision: 14, scale: 2, mode: "number" }),
  paymentAccountKey: text("payment_account_key"),
  settlementType: text("settlement_type"),
  settlementAmount: numeric("settlement_amount", { precision: 14, scale: 2 }),
  settlementReason: text("settlement_reason"),
  settledBy: text("settled_by"),
  settledAt: text("settled_at"),
  createdAt: timestamp("created_at").defaultNow(),
  // Per-user record locking (Task #229).
  authorUserId: integer("author_user_id"),
  lockStatus: text("lock_status").notNull().default("locked"),
  unlockedByUserId: integer("unlocked_by_user_id"),
  unlockedAt: timestamp("unlocked_at"),
  unlockReason: text("unlock_reason"),
  ...cancellationFields,
  // Vendor-bill cancellation columns are nullable and intentionally have no
  // defaults: old rows remain unbackfilled and are live unless explicitly voided.
  isDeleted: boolean("is_deleted"),
  isCancelled: boolean("is_cancelled"),
});

export const vendorBillAdditionalAdjustmentSchema = z.object({
  label: z.string().trim().min(1, "Adjustment label is required").max(240, "Adjustment label is too long"),
  // Signed values are intentional: deductions are negative and credits are
  // positive.  finite() rejects NaN and both infinities.
  amount: z.number().finite("Adjustment amount must be finite"),
}).strict();
export type VendorBillAdditionalAdjustment = z.infer<typeof vendorBillAdditionalAdjustmentSchema>;

/** Normalize legacy NULL/missing JSON to the VB18 empty-list contract. */
export function normalizeVendorBillAdditionalAdjustments(value: unknown): VendorBillAdditionalAdjustment[] {
  if (value == null) return [];
  return z.array(vendorBillAdditionalAdjustmentSchema).parse(value);
}

export const vendorBillItems = pgTable("vendor_bill_items", {
  id: serial("id").primaryKey(),
  billId: integer("bill_id").notNull(),
  date: text("date"),
  category: text("category"),
  description: text("description").notNull(),
  qty: real("qty"),
  unit: text("unit"),
  rate: real("rate"),
  amount: real("amount"),
  source: text("source").default("manual"),
  equipmentId: integer("equipment_id"),
  leadDistance: real("lead_distance"),
  transportPricing: jsonb("transport_pricing").$type<TransportPricing | null>(),
  arrangementPricing: jsonb("arrangement_pricing").$type<ArrangementPricing | null>(),
  siteName: text("site_name"),
  suppliedTo: text("supplied_to"),
  transporter: text("transporter"),
  // Nullable: ordinary/manual bill lines deliberately have no hire statement.
  hireStatementId: integer("hire_statement_id"),
  hireTermsSnapshot: jsonb("hire_terms_snapshot"),
}, (table) => ({
  // This is intentionally an explicit deferred FK rather than `.references`:
  // hireStatements is declared below this table.
  hireStatementFk: foreignKey({
    columns: [table.hireStatementId],
    foreignColumns: [hireStatements.id],
    name: "vendor_bill_items_hire_statement_id_hire_statements_id_fk",
  }),
  hireStatementUq: uniqueIndex("vendor_bill_items_hire_statement_uq").on(table.hireStatementId),
}));

// Auditable billing headers for hired equipment.  Contract fields are copied
// here at creation time; Equipment Master remains the source only for a new
// statement, never for an approved historical statement.
export const hireStatements = pgTable("hire_statements", {
  id: serial("id").primaryKey(),
  equipmentId: integer("equipment_id").notNull(),
  vendorName: text("vendor_name").notNull(),
  billingBasis: text("billing_basis").notNull(), // monthly | daily | hourly | trip
  rate: real("rate").notNull(),
  monthlyDivisorType: text("monthly_divisor_type"), // calendar | 30 | custom
  monthlyDivisor: real("monthly_divisor"),
  hireStartDate: date("hire_start_date"),
  hireEndDate: date("hire_end_date"),
  dieselResponsibility: text("diesel_responsibility"),
  operatorResponsibility: text("operator_responsibility"),
  agreementRemarks: text("agreement_remarks"),
  periodFrom: date("period_from").notNull(),
  periodTo: date("period_to").notNull(),
  quantity: real("quantity").notNull().default(0),
  grossAmount: real("gross_amount").notNull().default(0),
  deductionAmount: real("deduction_amount").notNull().default(0),
  netAmount: real("net_amount").notNull().default(0),
  status: text("status").notNull().default("draft"), // draft | reviewed | approved | billed
  revision: integer("revision").notNull().default(0),
  vendorBillId: integer("vendor_bill_id"),
  calculationSnapshot: jsonb("calculation_snapshot"),
  reviewedBy: text("reviewed_by"),
  reviewedAt: timestamp("reviewed_at"),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at"),
  billedAt: timestamp("billed_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  equipmentIdx: index("hire_statements_equipment_idx").on(table.equipmentId),
  periodIdx: index("hire_statements_period_idx").on(table.periodFrom, table.periodTo),
  equipmentPeriodUq: uniqueIndex("hire_statements_equipment_period_uq").on(table.equipmentId, table.periodFrom, table.periodTo),
  vendorBillIdx: index("hire_statements_vendor_bill_idx").on(table.vendorBillId),
  equipmentFk: foreignKey({
    columns: [table.equipmentId],
    foreignColumns: [equipmentMaster.id],
    name: "hire_statements_equipment_id_equipment_master_id_fk",
  }),
  vendorBillFk: foreignKey({
    columns: [table.vendorBillId],
    foreignColumns: [vendorBills.id],
    name: "hire_statements_vendor_bill_id_vendor_bills_id_fk",
  }),
}));

// A compact, persisted review decision for an operational fact.  sourceId is
// intentionally polymorphic (equipment usage, maintenance log, or manual).
export const hireStatementExceptions = pgTable("hire_statement_exceptions", {
  id: serial("id").primaryKey(),
  statementId: integer("statement_id").notNull(),
  sourceType: text("source_type").notNull(), // usage | maintenance | manual
  sourceId: integer("source_id"),
  exceptionType: text("exception_type").notNull(),
  exceptionDate: date("exception_date"),
  description: text("description").notNull(),
  downtimeHours: real("downtime_hours"), // informational only
  decision: text("decision"), // full_day | half_day | none | manual
  manualDeductionAmount: real("manual_deduction_amount"),
  remarks: text("remarks"),
  resolvedBy: text("resolved_by"),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  statementIdx: index("hire_statement_exceptions_statement_idx").on(table.statementId),
  sourceIdx: index("hire_statement_exceptions_source_idx").on(table.sourceType, table.sourceId),
  statementFk: foreignKey({
    columns: [table.statementId],
    foreignColumns: [hireStatements.id],
    name: "hire_statement_exceptions_statement_id_hire_statements_id_fk",
  }),
}));

export const vendorBillsRelations = relations(vendorBills, ({ many }) => ({
  items: many(vendorBillItems),
  hireStatements: many(hireStatements),
}));

export const vendorBillItemsRelations = relations(vendorBillItems, ({ one }) => ({
  bill: one(vendorBills, { fields: [vendorBillItems.billId], references: [vendorBills.id] }),
  hireStatement: one(hireStatements, { fields: [vendorBillItems.hireStatementId], references: [hireStatements.id] }),
}));

export const hireStatementsRelations = relations(hireStatements, ({ one, many }) => ({
  equipment: one(equipmentMaster, { fields: [hireStatements.equipmentId], references: [equipmentMaster.id] }),
  vendorBill: one(vendorBills, { fields: [hireStatements.vendorBillId], references: [vendorBills.id] }),
  exceptions: many(hireStatementExceptions),
  vendorBillItem: one(vendorBillItems),
}));

export const hireStatementExceptionsRelations = relations(hireStatementExceptions, ({ one }) => ({
  statement: one(hireStatements, { fields: [hireStatementExceptions.statementId], references: [hireStatements.id] }),
}));

export const insertVendorBillSchema = createInsertSchema(vendorBills).omit({
  id: true, createdAt: true, vendorId: true,
  isDeleted: true, deletedAt: true, deletedBy: true,
  isCancelled: true, cancelledAt: true, cancelledBy: true, cancellationReason: true,
});
export const insertVendorBillItemSchema = createInsertSchema(vendorBillItems, {
  transportPricing: transportPricingSchema.nullish(),
  arrangementPricing: arrangementPricingSchema.nullish(),
}).omit({ id: true });
export const insertHireStatementSchema = createInsertSchema(hireStatements).omit({ id: true, createdAt: true });
export const insertHireStatementExceptionSchema = createInsertSchema(hireStatementExceptions).omit({ id: true, createdAt: true });
export type VendorBill = typeof vendorBills.$inferSelect;
export type VendorBillItem = typeof vendorBillItems.$inferSelect;
export type InsertVendorBill = z.infer<typeof insertVendorBillSchema>;
export type InsertVendorBillItem = z.infer<typeof insertVendorBillItemSchema>;
export type HireStatement = typeof hireStatements.$inferSelect;
export type HireStatementException = typeof hireStatementExceptions.$inferSelect;
export type InsertHireStatement = z.infer<typeof insertHireStatementSchema>;
export type InsertHireStatementException = z.infer<typeof insertHireStatementExceptionSchema>;

export type VendorBillWithItems = VendorBill & {
  items: (VendorBillItem & {
    /** Read-only source evidence returned by bill detail; never a persisted field. */
    equipmentLogEvidence?: { log: Record<string, unknown>; equipment: Record<string, unknown> | null };
  })[];
  /** Additive detail payload; absent on legacy serialized records. */
  hireStatements?: (HireStatement & { exceptions: HireStatementException[] })[];
  /** Bill Detail-only resolved author display name; never persisted. */
  authorName?: string | null;
  /** Read-only linked Vendor Master fields for bill display and export. */
  vendorMasterDetails?: {
    name: string;
    businessName: string | null;
    address: string | null;
    gstNumber: string | null;
    contactPersonName: string | null;
    contactPhone: string | null;
    panNumber: string | null;
    bankAccountName: string | null;
    bankName: string | null;
    bankAccountNumber: string | null;
    bankIfsc: string | null;
  } | null;
};

const hireGroupDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD");
export const hireGroupRequestSchema = z.object({
  id: z.string().trim().min(1).max(160).optional(),
  hireStatementId: z.number().int().positive().optional(),
  rateCardId: z.number().int().positive().optional(),
  equipmentId: z.number().int().positive(),
  periodFrom: hireGroupDate,
  periodTo: hireGroupDate,
  basis: z.enum(["monthly", "daily", "hourly", "trip"]),
  rate: z.number().finite().nonnegative(),
  monthlyDivisorType: z.enum(["calendar", "30", "custom"]).optional(),
  monthlyDivisor: z.number().finite().positive().nullable().optional(),
  dailyDecisions: z.array(z.object({
    date: hireGroupDate,
    decision: z.enum(["full_day", "half_day", "exclude"]),
    reason: z.string().max(2000).nullable().optional(),
  })).optional(),
  tripDecisions: z.array(z.object({
    source: z.enum(["dpr_log", "plant_usage", "site_material_trip", "bulk_transport_trip"]),
    sourceId: z.number().int().positive(),
    selected: z.boolean().optional(),
    correctedTrips: z.number().finite().nonnegative().optional(),
    separateFromOperational: z.boolean().optional(),
    remarks: z.string().max(2000).nullable().optional(),
  })).optional(),
  exceptionDecisions: z.array(z.object({
    sourceType: z.enum(["usage", "maintenance", "manual"]),
    sourceId: z.number().int().positive().nullable().optional(),
    exceptionType: z.string().max(60).optional(),
    date: hireGroupDate.optional(),
    decision: z.enum(["full_day", "half_day", "hours", "none", "manual"]).optional(),
    manualDeductionAmount: z.number().finite().nonnegative().nullable().optional(),
    remarks: z.string().max(2000).nullable().optional(),
  })).optional(),
  quantityOverride: z.number().finite().nonnegative().optional(),
  grossAmountOverride: z.number().finite().nonnegative().optional(),
  dieselNormOverride: z.number().finite().nonnegative().nullable().optional(),
  dieselNormBasisOverride: z.string().max(60).nullable().optional(),
  dieselRecoveryDecision: z.enum(["accept", "edit", "ignore"]).optional(),
  dieselRecoveryFinalAmount: z.number().finite().nonnegative().nullable().optional(),
  dieselRecoveryRemarks: z.string().max(2000).nullable().optional(),
  // Stored in the existing hire statement calculation snapshot. The hour
  // divisor is a conscious per-bill commercial choice, never a hidden
  // assumed contract term.
  breakdownHoursPerDay: z.number().finite().min(10).max(12).nullable().optional(),
  // Per-bill commercial grace. It is stored only in the existing immutable
  // hire calculation snapshot; no Equipment Master/database field is added.
  breakdownGraceDays: z.number().int().min(0).max(366).optional(),
  rateCardUpdateReason: z.string().trim().max(2000).optional(),
  siteName: z.string().trim().max(200).nullable().optional(),
  adjustments: z.object({
    otherDebit: z.number().finite().nonnegative().optional(),
    otherDebitReason: z.string().max(2000).nullable().optional(),
    advanceAdjustment: z.number().finite().nonnegative().optional(),
    advanceAdjustmentReason: z.string().max(2000).nullable().optional(),
    advanceAdjustmentDate: hireGroupDate.nullable().optional(),
    otherCredit: z.number().finite().nonnegative().optional(),
    otherCreditReason: z.string().max(2000).nullable().optional(),
  }).optional(),
}).refine(value => value.periodFrom <= value.periodTo, { message: "periodFrom must be on or before periodTo" })
  .superRefine((value, ctx) => {
    if (value.dieselRecoveryDecision === "edit" && !value.dieselRecoveryRemarks?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["dieselRecoveryRemarks"], message: "A manual HSD recovery needs a reason/reference." });
    }
    for (const decision of value.dailyDecisions || []) {
      if (decision.decision === "half_day" && !decision.reason?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["dailyDecisions"], message: `A half-day hire decision on ${decision.date} needs a reason.` });
      }
    }
    const adjustments = value.adjustments;
    ([
      ["otherDebit", "otherDebitReason"],
      ["advanceAdjustment", "advanceAdjustmentReason"],
      ["otherCredit", "otherCreditReason"],
    ] as const).forEach(([amountKey, reasonKey]) => {
      if (Number(adjustments?.[amountKey] || 0) > 0 && !adjustments?.[reasonKey]?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["adjustments", reasonKey], message: "Every manual adjustment needs a reason/reference." });
      }
    });
    if (value.exceptionDecisions?.some(decision => decision.decision === "hours") &&
        !(value.breakdownHoursPerDay && value.breakdownHoursPerDay >= 10 && value.breakdownHoursPerDay <= 12)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["breakdownHoursPerDay"], message: "Choose a 10–12 hour breakdown divisor for actual downtime." });
    }
    value.tripDecisions?.forEach((decision, index) => {
      if (["site_material_trip", "bulk_transport_trip"].includes(decision.source) && !decision.remarks?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tripDecisions", index, "remarks"], message: "A reviewed delivery/transport trip needs a reconciliation reason/reference." });
      }
      if (["site_material_trip", "bulk_transport_trip"].includes(decision.source) && decision.separateFromOperational && !decision.remarks?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["tripDecisions", index, "remarks"], message: "Separately verified delivery trips need evidence/reference." });
      }
    });
    value.exceptionDecisions?.forEach((decision, index) => {
      if (decision.decision === "manual" && !decision.remarks?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["exceptionDecisions", index, "remarks"], message: "A manual hire deduction needs a reason/reference." });
      }
    });
  });
export type HireGroupRequest = z.infer<typeof hireGroupRequestSchema>;

export const createVendorBillRequestSchema = insertVendorBillSchema.extend({
  billingVendorId: z.number().int().positive().optional(),
  additionalAdjustments: z.array(vendorBillAdditionalAdjustmentSchema).nullish().transform((value) => value ?? []),
  items: z.array(insertVendorBillItemSchema.omit({ billId: true })),
  hireGroups: z.array(hireGroupRequestSchema).optional(),
  /** Explicit payload marker persisted in the existing statement snapshot. */
  hireBillingMode: z.enum(["vb10_automatic", "historical"]).optional(),
});
export type CreateVendorBillRequest = z.infer<typeof createVendorBillRequestSchema>;

export const vendorAliases = pgTable("vendor_aliases", {
  id: serial("id").primaryKey(),
  canonicalName: text("canonical_name").notNull(),
  alias: text("alias").notNull().unique(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const vendors = pgTable("vendors", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  tallyLedgerName: text("tally_ledger_name"),
  businessName: text("business_name"),
  gstNumber: text("gst_number"),
  panNumber: text("pan_number"),
  address: text("address"),
  bankAccountName: text("bank_account_name"),
  bankAccountNumber: text("bank_account_number"),
  bankIfsc: text("bank_ifsc"),
  bankName: text("bank_name"),
  contactPersonName: text("contact_person_name"),
  contactPhone: text("contact_phone"),
  contactEmail: text("contact_email"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
export const insertVendorSchema = createInsertSchema(vendors).omit({ id: true, createdAt: true, updatedAt: true });
export type Vendor = typeof vendors.$inferSelect;

export const insertVendorAliasSchema = createInsertSchema(vendorAliases).omit({ id: true, createdAt: true });
export type VendorAlias = typeof vendorAliases.$inferSelect;
export type InsertVendorAlias = z.infer<typeof insertVendorAliasSchema>;

export const mixEstimates = pgTable("mix_estimates", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  state: text("state").notNull(),
  totalMt: real("total_mt").default(0),
  totalAmt: real("total_amt").default(0),
  contractorList: text("contractor_list").default(""),
  contractor: text("contractor"),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedByName: text("updated_by_name"),
  currentVersionNo: integer("current_version_no").notNull().default(1),
  lockedByQuotationId: integer("locked_by_quotation_id"),
});

export const insertMixEstimateSchema = createInsertSchema(mixEstimates).omit({ id: true, createdAt: true, updatedAt: true });
export type MixEstimate = typeof mixEstimates.$inferSelect;
export type InsertMixEstimate = z.infer<typeof insertMixEstimateSchema>;

export const quotations = pgTable("quotations", {
  id: serial("id").primaryKey(),
  quoteNo: text("quote_no"),
  estimateId: integer("estimate_id").notNull().references(() => mixEstimates.id),
  estimateVersionNo: integer("estimate_version_no").notNull(),
  estimateState: text("estimate_state").notNull(),
  content: jsonb("content").$type<Record<string, unknown>>().notNull(),
  status: text("status").notNull().default("submitted"),
  submittedBy: integer("submitted_by"),
  submittedByName: text("submitted_by_name").notNull(),
  submittedAt: timestamp("submitted_at").notNull().defaultNow(),
  returnedByName: text("returned_by_name"),
  returnedAt: timestamp("returned_at"),
  returnNote: text("return_note"),
  approvedByName: text("approved_by_name"),
  approvedAt: timestamp("approved_at"),
  signed: boolean("signed").notNull().default(false),
  markedDraft: boolean("marked_draft").notNull().default(false),
  signedByName: text("signed_by_name"),
  signedAt: timestamp("signed_at"),
  approvedSigned: boolean("approved_signed"),
  approvedMarkedDraft: boolean("approved_marked_draft"),
  revisionOf: integer("revision_of"),
  supersededByQuotationId: integer("superseded_by_quotation_id"),
  estimateChangedByName: text("estimate_changed_by_name"),
  estimateChangedAt: timestamp("estimate_changed_at"),
}, (table) => ({
  quoteNoUnique: uniqueIndex("quotations_quote_no_uq").on(table.quoteNo),
  estimateSubmittedIdx: index("quotations_estimate_submitted_idx").on(table.estimateId, table.submittedAt),
  statusCheck: check("quotations_status_check", sql`${table.status} IN ('submitted', 'returned', 'estimate_changed', 'approved')`),
}));
export const insertQuotationSchema = createInsertSchema(quotations).omit({
  id: true, submittedAt: true, returnedAt: true, approvedAt: true, signedByName: true, signedAt: true,
  approvedSigned: true, approvedMarkedDraft: true, estimateChangedAt: true,
});
export type Quotation = typeof quotations.$inferSelect;
export type InsertQuotation = z.infer<typeof insertQuotationSchema>;

export const quotationShares = pgTable("quotation_shares", {
  id: serial("id").primaryKey(),
  quotationId: integer("quotation_id").notNull().references(() => quotations.id, { onDelete: "cascade" }),
  action: text("action").notNull(),
  byUserId: integer("by_user_id"),
  byName: text("by_name").notNull(),
  at: timestamp("at").notNull().defaultNow(),
}, (table) => ({
  actionCheck: check("quotation_shares_action_check", sql`${table.action} IN ('download', 'share')`),
  quotationAtIdx: index("quotation_shares_quotation_at_idx").on(table.quotationId, table.at, table.id),
}));
export type QuotationShare = typeof quotationShares.$inferSelect;

export const mixEstimateVersions = pgTable("mix_estimate_versions", {
  id: serial("id").primaryKey(),
  estimateId: integer("estimate_id").notNull().references(() => mixEstimates.id, { onDelete: "cascade" }),
  versionNo: integer("version_no").notNull(),
  versionName: text("version_name").notNull(),
  state: text("state").notNull(),
  totalMt: real("total_mt"),
  totalAmt: real("total_amt"),
  quotationId: integer("quotation_id").references(() => quotations.id),
  lockedByName: text("locked_by_name").notNull(),
  lockedAt: timestamp("locked_at").notNull().defaultNow(),
}, (table) => ({
  estimateVersionUnique: uniqueIndex("mix_estimate_versions_estimate_version_uq").on(table.estimateId, table.versionNo),
}));
export const insertMixEstimateVersionSchema = createInsertSchema(mixEstimateVersions).omit({ id: true, lockedAt: true });
export type MixEstimateVersion = typeof mixEstimateVersions.$inferSelect;
export type InsertMixEstimateVersion = z.infer<typeof insertMixEstimateVersionSchema>;

export const priceScenarios = pgTable("price_scenarios", {
  id: serial("id").primaryKey(),
  estimateId: integer("estimate_id").references(() => mixEstimates.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  revisedPrices: text("revised_prices").notNull().default("{}"),
  state: text("state"),
  baseState: text("base_state"),
  updatedAt: timestamp("updated_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertPriceScenarioSchema = createInsertSchema(priceScenarios).omit({ id: true, createdAt: true, updatedAt: true });
export type PriceScenario = typeof priceScenarios.$inferSelect;
export type InsertPriceScenario = z.infer<typeof insertPriceScenarioSchema>;

export const concreteEstimates = pgTable("concrete_estimates", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  contractor: text("contractor"),
  structureType: text("structure_type"),
  grade: text("grade"),
  state: text("state").notNull(),
  totalCum: real("total_cum"),
  totalAmt: real("total_amt"),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertConcreteEstimateSchema = createInsertSchema(concreteEstimates).omit({ id: true, createdAt: true, updatedAt: true });
export type ConcreteEstimate = typeof concreteEstimates.$inferSelect;
export type InsertConcreteEstimate = z.infer<typeof insertConcreteEstimateSchema>;

export const concreteEstimatesV2 = pgTable("concrete_estimates_v2", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  contractor: text("contractor"),
  structureType: text("structure_type"),
  state: text("state").notNull(),
  totalLengthM: real("total_length_m"),
  totalRmAmt: real("total_rm_amt"),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertConcreteEstimateV2Schema = createInsertSchema(concreteEstimatesV2).omit({ id: true, createdAt: true, updatedAt: true });
export type ConcreteEstimateV2 = typeof concreteEstimatesV2.$inferSelect;
export type InsertConcreteEstimateV2 = z.infer<typeof insertConcreteEstimateV2Schema>;

export const vendorRateCards = pgTable("vendor_rate_cards", {
  id: serial("id").primaryKey(),
  vendorName: text("vendor_name").notNull(),
  vendorId: integer("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
  category: text("category").notNull(),
  itemKey: text("item_key").notNull(),
  itemLabel: text("item_label"),
  unit: text("unit").notNull(),
  rate: real("rate").notNull(),
  leadDistanceKm: real("lead_distance_km"),
  payloadMt: real("payload_mt"),
  ratePerKm: real("rate_per_km"),
  hireBasis: text("hire_basis"),
  hireDieselScope: text("hire_diesel_scope"),
  hireDieselNorm: real("hire_diesel_norm"),
  hireDieselNormUnit: text("hire_diesel_norm_unit"),
  hireOperatorBata: real("hire_operator_bata"),
  hireTermsUpdatedBy: text("hire_terms_updated_by"),
  notes: text("notes"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertVendorRateCardSchema = createInsertSchema(vendorRateCards).omit({ id: true, updatedAt: true, vendorId: true });
export type VendorRateCard = typeof vendorRateCards.$inferSelect;
export type InsertVendorRateCard = z.infer<typeof insertVendorRateCardSchema>;

// ============================================
// USERS & PERMISSIONS (Task #229)
// ============================================
// Replaces the old localStorage AccessContext + hardcoded ADMIN_PIN with real
// per-user accounts. Estimator-portal PIN-based auth (app_settings rows
// admin_pin / manager_pin + hlc_est_role cookie) is intentionally untouched.

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  personnelId: integer("personnel_id").references(() => personnel.id),
  // Explicit business designation only; never used for authorization.
  businessRole: text("business_role"),
  // Task #280 — email is now nullable so phone-only accounts can be created.
  // At least one of email/phone must be set (enforced at the app layer).
  email: text("email").unique(),
  phone: text("phone").unique(),
  passwordHash: text("password_hash").notNull(),
  fullName: text("full_name").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  // Admins bypass per-section permission checks (still go through device
  // approval). The bootstrap admin starts with isAdmin=true.
  isAdmin: boolean("is_admin").notNull().default(false),
  // Company Owner / Primary Admin — always has full control across every
  // module regardless of permission toggles, and cannot be locked out.
  // Distinct from isAdmin so multiple admins can be permission-limited while
  // exactly one (or a small set of) owners always retain full access.
  isOwner: boolean("is_owner").notNull().default(false),
  // Allows unlocking previously-saved records on sections where the user
  // also has edit permission. Audited via record_unlock_log.
  canUnlockRecords: boolean("can_unlock_records").notNull().default(false),
  // Permission manager: when true this user can edit other users' permissions
  // without being a full admin. Scope controls which users they can manage:
  // "full" = any user, "partial" = only non-admin users (and caps grants to
  // their own permission set so they can't grant more than they have).
  canManagePermissions: boolean("can_manage_permissions").notNull().default(false),
  permissionManagerScope: text("permission_manager_scope").default("partial"),
  // Task #1247 — explicit, admin-settable "Engineer / field user" flag.
  // Independent of isAdmin/isManager (the latter's broken semantics — see
  // auth-context.tsx — are intentionally left untouched by this field). Used
  // to drive FieldHome default routing, the guided-DPR default, and role
  // labels without disturbing any existing isManager-gated behavior.
  isFieldEngineer: boolean("is_field_engineer").notNull().default(false),
  // Admin-controlled flag: when true this user's subscribed devices receive
  // push (and later SMS) notifications. Default off so new users are not
  // disturbed until the admin opts them in.
  notificationsEnabled: boolean("notifications_enabled").notNull().default(false),
  // "strict" = 5min idle + tab-close logout. "sticky" = no idle, tab-close
  // logout, 30-day max session age.
  sessionPolicy: text("session_policy").notNull().default("strict"),
  // Pre-deployment access instruction — company-wide access is an EXPLICIT
  // recorded grant. Zero user_site_access rows no longer means "all sites".
  allSitesAccess: boolean("all_sites_access").notNull().default(false),
  // False while guided user creation hasn't finished permissions + site
  // access. Setup-incomplete non-admin users get NO site-scoped data.
  setupComplete: boolean("setup_complete").notNull().default(true),
  reportsToUserId: integer("reports_to_user_id"),
  entryScope: text("entry_scope"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  lastLoginAt: timestamp("last_login_at"),
}, (table) => ({
  personnelUnique: uniqueIndex("users_personnel_id_uq").on(table.personnelId)
    .where(sql`${table.personnelId} IS NOT NULL`),
}));

export const userPermissions = pgTable("user_permissions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  sectionKey: text("section_key").notNull(),
  canView: boolean("can_view").notNull().default(false),
  canCreate: boolean("can_create").notNull().default(false),
  canEdit: boolean("can_edit").notNull().default(false),
  canDelete: boolean("can_delete").notNull().default(false),
  canViewReports: boolean("can_view_reports").notNull().default(false),
  canExport: boolean("can_export").notNull().default(false),
  canApprove: boolean("can_approve").notNull().default(false),
  canNotify: boolean("can_notify").notNull().default(false),
}, (t) => ({
  userSectionUq: uniqueIndex("user_permissions_user_section_uq").on(t.userId, t.sectionKey),
}));

export const roles = pgTable("roles", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  scopeDefault: text("scope_default").notNull().default("all"),
  sort: integer("sort").notNull().default(0),
});

export const roleTicks = pgTable("role_ticks", {
  id: serial("id").primaryKey(),
  roleId: integer("role_id").notNull().references(() => roles.id, { onDelete: "cascade" }),
  feature: text("feature").notNull(),
  action: text("action").notNull(),
  granted: boolean("granted").notNull().default(true),
}, (t) => ({
  roleFeatureActionUq: uniqueIndex("role_ticks_role_feature_action_uq").on(t.roleId, t.feature, t.action),
}));

export const userRoles = pgTable("user_roles", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  roleId: integer("role_id").notNull().references(() => roles.id, { onDelete: "cascade" }),
}, (t) => ({
  userRoleUq: uniqueIndex("user_roles_user_role_uq").on(t.userId, t.roleId),
}));

export const userTickChanges = pgTable("user_tick_changes", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  feature: text("feature").notNull(),
  action: text("action").notNull(),
  granted: boolean("granted").notNull(),
}, (t) => ({
  userFeatureActionUq: uniqueIndex("user_tick_changes_user_feature_action_uq").on(t.userId, t.feature, t.action),
}));

// ============================================
// USER SITE ACCESS (Permission System v2)
// ============================================
// Explicit selected-site grants. NOTE (pre-deployment access fix): zero rows
// no longer means "all sites" — company-wide access requires the explicit
// users.all_sites_access grant (or isAdmin/isOwner). See shared/siteAccess.ts.
export const userSiteAccess = pgTable("user_site_access", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  siteId: integer("site_id").notNull().references(() => sites.id, { onDelete: "cascade" }),
  accessLevel: text("access_level").notNull().default("full"), // "full" | "view_only"
}, (t) => ({
  userSiteUq: uniqueIndex("user_site_access_user_site_uq").on(t.userId, t.siteId),
}));

export const insertUserSiteAccessSchema = createInsertSchema(userSiteAccess).omit({ id: true });
export type UserSiteAccess = typeof userSiteAccess.$inferSelect;
export type InsertUserSiteAccess = z.infer<typeof insertUserSiteAccessSchema>;

export const userDevices = pgTable("user_devices", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  // Random opaque token (64 hex). Hashed with SESSION_SECRET in the cookie.
  deviceToken: text("device_token").notNull().unique(),
  deviceLabel: text("device_label").notNull(),
  userAgent: text("user_agent"),
  ipAddress: text("ip_address"),
  // "pending" | "approved" | "revoked"
  status: text("status").notNull().default("pending"),
  requestedAt: timestamp("requested_at").defaultNow().notNull(),
  approvedAt: timestamp("approved_at"),
  approvedByUserId: integer("approved_by_user_id"),
  revokedAt: timestamp("revoked_at"),
  revokedByUserId: integer("revoked_by_user_id"),
  lastSeenAt: timestamp("last_seen_at"),
}, (t) => ({
  userIdx: index("user_devices_user_idx").on(t.userId),
  statusIdx: index("user_devices_status_idx").on(t.status),
}));

export const userSessions = pgTable("user_sessions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  deviceId: integer("device_id").notNull().references(() => userDevices.id, { onDelete: "cascade" }),
  sessionToken: text("session_token").notNull().unique(),
  loginAt: timestamp("login_at").defaultNow().notNull(),
  lastActivityAt: timestamp("last_activity_at").defaultNow().notNull(),
  loggedOutAt: timestamp("logged_out_at"),
}, (t) => ({
  userIdx: index("user_sessions_user_idx").on(t.userId),
  activityIdx: index("user_sessions_activity_idx").on(t.lastActivityAt),
}));

export const recordUnlockLog = pgTable("record_unlock_log", {
  id: serial("id").primaryKey(),
  resourceType: text("resource_type").notNull(), // dpr | plant_shift_log | equipment_usage | purchase_indent | diesel_requirement | vendor_bill
  resourceId: integer("resource_id").notNull(),
  unlockedByUserId: integer("unlocked_by_user_id").notNull().references(() => users.id),
  unlockReason: text("unlock_reason").notNull(),
  unlockedAt: timestamp("unlocked_at").defaultNow().notNull(),
  relockedAt: timestamp("relocked_at"),
}, (t) => ({
  resourceIdx: index("record_unlock_log_resource_idx").on(t.resourceType, t.resourceId),
  unlockedAtIdx: index("record_unlock_log_unlocked_at_idx").on(t.unlockedAt),
}));

// ============================================
// STORES / INVENTORY MODULE
// ============================================

export const storeItems = pgTable("store_items", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull(), // Spares, Lubricants, Consumables, Electricals, Tools, Others
  uom: text("uom").notNull(),
  minStockQty: real("min_stock_qty"),
  isActive: integer("is_active").default(1),
  createdAt: timestamp("created_at").defaultNow(),
});

export const storeGrns = pgTable("store_grns", {
  id: serial("id").primaryKey(),
  grnNumber: text("grn_number").notNull().unique(),
  date: date("date").notNull(),
  supplier: text("supplier").notNull(),
  invoiceNo: text("invoice_no"),
  invoiceDate: date("invoice_date"),
  siteId: integer("site_id").references(() => sites.id),
  indentRef: text("indent_ref"),
  remarks: text("remarks"),
  status: text("status").notNull().default("finalized"), // "draft" | "finalized"
  acceptanceStatus: text("acceptance_status").notNull().default("accepted"), // "accepted" | "partial" | "rejected"
  acceptanceRemarks: text("acceptance_remarks"),
  isCancelled: boolean("is_cancelled").notNull().default(false),
  cancelledAt: timestamp("cancelled_at"),
  cancelledBy: integer("cancelled_by"),
  cancellationReason: text("cancellation_reason"),
  createdAt: timestamp("created_at").defaultNow(),
  // PI-sourced GRN tracking (Batch 11)
  createdByUserId: integer("created_by_user_id"),     // userId who triggered auto-creation (the purchaser)
  sourcePiIndentId: integer("source_pi_indent_id"),   // links back to purchase_indents.id
  selfApprovalOverrideReason: text("self_approval_override_reason"),
  selfApprovalOverriddenBy: integer("self_approval_overridden_by"),
  selfApprovalOverriddenAt: timestamp("self_approval_overridden_at"),
}, (t) => ({
  dateIdx: index("store_grns_date_idx").on(t.date),
}));

export const storeGrnItems = pgTable("store_grn_items", {
  id: serial("id").primaryKey(),
  grnId: integer("grn_id").notNull(),
  itemId: integer("item_id"),                         // nullable for PI-sourced items matched at finalization
  qty: real("qty").notNull(),
  rate: real("rate"),
  uom: text("uom").notNull(),
  indentItemId: integer("indent_item_id"),
  // PI-sourced item tracking + item-wise acceptance (Batch 11)
  sourcePiItemId: integer("source_pi_item_id"),       // links to purchase_indent_items.id
  itemDescription: text("item_description"),          // pre-filled PI item description
  acceptedQty: real("accepted_qty"),                  // stores-confirmed accepted quantity
  rejectedQty: real("rejected_qty"),                  // stores-confirmed rejected quantity
  acceptanceNotes: text("acceptance_notes"),          // QC / rejection remarks per line
});

export const storeIssues = pgTable("store_issues", {
  id: serial("id").primaryKey(),
  issueNumber: text("issue_number").notNull().unique(),
  date: date("date").notNull(),
  issuedToSection: text("issued_to_section").notNull(), // plant, site, other
  issuedToDetail: text("issued_to_detail"),
  siteId: integer("site_id").references(() => sites.id), // nullable FK; set when issuedToSection = "site"
  purpose: text("purpose"),
  remarks: text("remarks"),
  irnId: integer("irn_id"),               // nullable FK → internal_requisitions (set when created from IRN flow)
  issuedBy: text("issued_by"),
  issuedAt: timestamp("issued_at"),
  receivedBy: text("received_by"),
  receiverDesignation: text("receiver_designation"),
  vehicleType: text("vehicle_type"),      // "vehicle" | "hand_carried"
  vehicleNo: text("vehicle_no"),
  driverName: text("driver_name"),
  movementRemarks: text("movement_remarks"),
  isCancelled: boolean("is_cancelled").notNull().default(false),
  cancelledAt: timestamp("cancelled_at"),
  cancelledBy: integer("cancelled_by"),
  cancellationReason: text("cancellation_reason"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  dateIdx: index("store_issues_date_idx").on(t.date),
}));

export const storeIssueItems = pgTable("store_issue_items", {
  id: serial("id").primaryKey(),
  issueId: integer("issue_id").notNull(),
  itemId: integer("item_id"),           // nullable — null when issued via IRN for non-store material
  materialText: text("material_text"),  // display name when itemId is null
  qty: real("qty").notNull(),
  uom: text("uom").notNull(),
});

export const insertStoreItemSchema = createInsertSchema(storeItems).omit({ id: true, createdAt: true });
export const insertStoreGrnSchema = createInsertSchema(storeGrns).omit({ id: true, createdAt: true });
export const insertStoreGrnItemSchema = createInsertSchema(storeGrnItems).omit({ id: true });
export const insertStoreIssueSchema = createInsertSchema(storeIssues).omit({ id: true, createdAt: true, issuedAt: true });
export const insertStoreIssueItemSchema = createInsertSchema(storeIssueItems).omit({ id: true });

export type StoreItem = typeof storeItems.$inferSelect;
export type InsertStoreItem = z.infer<typeof insertStoreItemSchema>;
export type StoreGrn = typeof storeGrns.$inferSelect;
export type InsertStoreGrn = z.infer<typeof insertStoreGrnSchema>;
export type StoreGrnItem = typeof storeGrnItems.$inferSelect;
export type InsertStoreGrnItem = z.infer<typeof insertStoreGrnItemSchema>;
export type StoreIssue = typeof storeIssues.$inferSelect;
export type InsertStoreIssue = z.infer<typeof insertStoreIssueSchema>;
export type StoreIssueItem = typeof storeIssueItems.$inferSelect;
export type InsertStoreIssueItem = z.infer<typeof insertStoreIssueItemSchema>;

export type StoreGrnWithItems = StoreGrn & {
  linkedIndentNo?: string | null;
  linkedIndentId?: number | null;
  items: (StoreGrnItem & { itemName: string; category: string })[];
};
export type StoreIssueWithItems = StoreIssue & {
  items: (StoreIssueItem & { itemName: string | null; category: string | null })[];
};
export type StoreStockBalance = {
  itemId: number;
  itemName: string;
  category: string;
  uom: string;
  balance: number;
  minStockQty: number | null;
  isLowStock: boolean;
};
export type StoreLedgerEntry = {
  date: string;
  docNumber: string;
  type: "GRN" | "ISSUE";
  qty: number;
  direction: "in" | "out";
  runningBalance: number;
  counterparty: string;
  purpose?: string;
  irnId?: number | null;
  irnNo?: string | null;
};

// ============================================
// EQUIPMENT MAINTENANCE & BREAKDOWN LOGS (Task #696)
// ============================================

export const equipmentMaintenanceLogs = pgTable("equipment_maintenance_logs", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  equipmentId: integer("equipment_id").notNull(), // FK → equipment_master
  eventType: text("event_type").notNull(), // "breakdown" | "service" | "pm"
  description: text("description").notNull(),
  downtimeHours: real("downtime_hours"),
  // DPR-01: structured stoppage facts. Nullable so historical maintenance
  // records remain valid; source linkage is deliberately exact, never inferred
  // from equipment/date.
  fromTime: text("from_time"),
  toTime: text("to_time"),
  responsibility: text("responsibility"), // vendor | hlc
  repairScope: text("repair_scope"), // vendor | hlc
  debitableToVendor: boolean("debitable_to_vendor"),
  sourceType: text("source_type"), // dpr_log | plant_usage
  sourceRecordId: integer("source_record_id"),
  status: text("status").notNull().default("open"), // "open" | "resolved"
  nextServiceDue: date("next_service_due"),
  servicedBy: text("serviced_by"),
  remarks: text("remarks"),
  reportedBy: text("reported_by"),
  resolvedAt: date("resolved_at"),
  autoIssueId: integer("auto_issue_id"), // FK → store_issues (auto-created)
  createdAt: timestamp("created_at").defaultNow(),
  ...cancellationFields,
}, (t) => ({
  dateIdx: index("eml_date_idx").on(t.date),
  equipmentIdx: index("eml_equipment_idx").on(t.equipmentId),
  sourceLookupIdx: index("eml_source_lookup_idx").on(t.sourceType, t.sourceRecordId),
}));

export const maintenancePartsUsed = pgTable("maintenance_parts_used", {
  id: serial("id").primaryKey(),
  maintenanceLogId: integer("maintenance_log_id").notNull(),
  storeItemId: integer("store_item_id").notNull(), // FK → store_items
  qty: real("qty").notNull(),
  uom: text("uom").notNull(),
  autoIssueItemId: integer("auto_issue_item_id"), // FK → store_issue_items
});

export const insertEquipmentMaintenanceLogSchema = createInsertSchema(equipmentMaintenanceLogs).omit({ id: true, createdAt: true, autoIssueId: true });
export const insertMaintenancePartUsedSchema = createInsertSchema(maintenancePartsUsed).omit({ id: true, autoIssueItemId: true, maintenanceLogId: true });

export type EquipmentMaintenanceLog = typeof equipmentMaintenanceLogs.$inferSelect;
export type InsertEquipmentMaintenanceLog = z.infer<typeof insertEquipmentMaintenanceLogSchema>;
export type MaintenancePartUsed = typeof maintenancePartsUsed.$inferSelect;
export type InsertMaintenancePartUsed = z.infer<typeof insertMaintenancePartUsedSchema>;

export type EquipmentMaintenanceLogWithDetails = EquipmentMaintenanceLog & {
  equipmentName: string;
  parts: (MaintenancePartUsed & { itemName: string; category: string })[];
  autoIssueNumber?: string | null;
};

export type EquipmentHealthSummary = {
  equipmentId: number;
  equipmentName: string;
  registrationNumber: string | null;
  lastServiceDate: string | null;
  nextServiceDue: string | null;
  openBreakdowns: number;
  downtimeHoursThisMonth: number;
  totalMaintenanceEvents: number;
};

// ============================================
// RMC PLANT MODULE (Task #697)
// ============================================

export const rmcMixDesigns = pgTable("rmc_mix_designs", {
  id: serial("id").primaryKey(),
  grade: text("grade").notNull(), // M15, M20, M25, M30, M35, M40, M45, M50
  plantName: text("plant_name").notNull().default("Main Plant"),
  cementContent: real("cement_content"), // kg/m³
  wcr: real("wcr"), // water-cement ratio
  admixtureName: text("admixture_name"),
  admixtureDosage: real("admixture_dosage"), // % of cement weight
  targetStrength: real("target_strength"), // MPa (characteristic compressive strength)
  componentProportions: jsonb("component_proportions"), // { cement, fineAgg, coarseAgg10, coarseAgg20 } in kg/m³
  notes: text("notes"),
  isActive: integer("is_active").default(1),
  createdAt: timestamp("created_at").defaultNow(),
});

export const rmcBatchRecords = pgTable("rmc_batch_records", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  plantName: text("plant_name").notNull().default("Main Plant"),
  mixDesignId: integer("mix_design_id").notNull(),
  batchesCount: integer("batches_count"),
  totalVolumeM3: real("total_volume_m3").notNull(),
  truckNumber: text("truck_number"),
  dcNumber: text("dc_number"),
  customerName: text("customer_name"),
  deliverySite: text("delivery_site"),
  remarks: text("remarks"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  dateIdx: index("rmc_batch_records_date_idx").on(t.date),
}));

export const rmcCubeTests = pgTable("rmc_cube_tests", {
  id: serial("id").primaryKey(),
  batchRecordId: integer("batch_record_id").notNull(),
  sampleId: text("sample_id").notNull(),
  ageDays: integer("age_days").notNull(), // 3, 7, 14, 28
  testDate: date("test_date").notNull(),
  strengthMpa: real("strength_mpa").notNull(),
  targetStrength: real("target_strength"),
  passFail: text("pass_fail"), // "pass" | "fail"
  remarks: text("remarks"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const rmcRawMaterialReceipts = pgTable("rmc_raw_material_receipts", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  plantName: text("plant_name").notNull().default("Main Plant"),
  materialName: text("material_name").notNull(),
  category: text("category"), // Cement, Fine Aggregate, Coarse Aggregate, Admixture, Water
  qty: real("qty").notNull(),
  uom: text("uom").notNull(),
  supplier: text("supplier"),
  vehicleNumber: text("vehicle_number"),
  challanNumber: text("challan_number"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  dateIdx: index("rmc_raw_materials_date_idx").on(t.date),
}));

export const insertRmcMixDesignSchema = createInsertSchema(rmcMixDesigns).omit({ id: true, createdAt: true });
export const insertRmcBatchRecordSchema = createInsertSchema(rmcBatchRecords).omit({ id: true, createdAt: true });
export const insertRmcCubeTestSchema = createInsertSchema(rmcCubeTests).omit({ id: true, createdAt: true });
export const insertRmcRawMaterialReceiptSchema = createInsertSchema(rmcRawMaterialReceipts).omit({ id: true, createdAt: true });

export type RmcMixDesign = typeof rmcMixDesigns.$inferSelect;
export type InsertRmcMixDesign = z.infer<typeof insertRmcMixDesignSchema>;
export type RmcBatchRecord = typeof rmcBatchRecords.$inferSelect;
export type InsertRmcBatchRecord = z.infer<typeof insertRmcBatchRecordSchema>;
export type RmcCubeTest = typeof rmcCubeTests.$inferSelect;
export type InsertRmcCubeTest = z.infer<typeof insertRmcCubeTestSchema>;
export type RmcRawMaterialReceipt = typeof rmcRawMaterialReceipts.$inferSelect;
export type InsertRmcRawMaterialReceipt = z.infer<typeof insertRmcRawMaterialReceiptSchema>;

export type RmcBatchRecordWithDesign = RmcBatchRecord & {
  grade: string;
  targetStrength: number | null;
};

// ============================================
// PLANNING MASTERS (Work Programme — separate from operational Equipment Master)
// ============================================

export const planningEquipmentTypes = pgTable("planning_equipment_types", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull().default("General"),
  standardOutputs: jsonb("standard_outputs").$type<Array<{ unit: string; outputPerHr: number }>>(),
  consumptionNorm: real("consumption_norm"), // fuel liters per hour
  fuelType: text("fuel_type"),               // "Diesel" | "LDO" | "Petrol" | "Electric" | "None"
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

export const planningLabourTypes = pgTable("planning_labour_types", {
  id: serial("id").primaryKey(),
  designation: text("designation").notNull(),
  skillTier: text("skill_tier").notNull().default("Skilled"),
  standardOutputs: jsonb("standard_outputs").$type<Array<{ unit: string; outputPerDay: number }>>(),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

// ============================================
// WORK PROGRAM & BOQ CONTROL
// ============================================

export const boqProjects = pgTable("boq_projects", {
  id: serial("id").primaryKey(),
  siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  contractNo: text("contract_no"),
  client: text("client"),
  clientName: text("client_name"),
  consultantName: text("consultant_name"),
  contractor: text("contractor"),
  roadLengthKm: real("road_length_km"),
  startDate: date("start_date"),
  totalMonths: integer("total_months"),
  status: text("status").notNull().default("draft"), // draft | active | closed
  createdBy: text("created_by"),
  // Planning calendar parameters
  workingDaysPerMonth: integer("working_days_per_month").default(26),
  workingHoursPerDay: integer("working_hours_per_day").default(8),
  // Location anchors for bar-aware haul distance (Task #1100)
  hmpChainageKm: real("hmp_chainage_km"),
  wmmPlantChainageKm: real("wmm_plant_chainage_km"),
  quarryChainageKm: real("quarry_chainage_km"),
  avgTipperSpeedKmHr: real("avg_tipper_speed_km_hr").default(30),
  // Actual project chainage range (e.g. 182.120 to 227.600 km on NH-167)
  chainageFrom: real("chainage_from"),
  chainageTo: real("chainage_to"),
  // ── Instruction 032 Part A: reference corridor metadata ──────────────────
  // chainageFrom/chainageTo above double as the contract/reference corridor.
  // The corridor is NOT automatically the executable denominator — working
  // reaches in project_scope_segments define where work actually happens.
  corridorConfirmed: integer("corridor_confirmed").default(0), // 0 = provisional, 1 = confirmed
  corridorRemarks: text("corridor_remarks"),
  chainageDisplayFormat: text("chainage_display_format"), // e.g. "km+m" | "decimal"
  // Automatic excavation availability starts at this project-controlled date.
  // Null keeps reconciliation inactive until explicitly enabled.
  cutFillReconciliationActivatedOn: date("cut_fill_reconciliation_activated_on"),
  // WP-02: null means the programme is still a freely editable first draft.
  // Once set, schedule-field changes must use the revision workflow.
  programmeBaselinePublishedAt: timestamp("programme_baseline_published_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

// ── Cut/fill material reconciliation ─────────────────────────────────────────
// Kept normalised so one fill row may consume many excavation rows (and/or an
// opening balance), while preserving a durable audit trail.
export const cutFillOpeningBalances = pgTable("cut_fill_opening_balances", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull(),
  sourceExcavationBoqItemId: integer("source_excavation_boq_item_id").notNull(),
  quantity: real("quantity").notNull(),
  uom: text("uom").notNull().default("CUM"),
  remarks: text("remarks"),
  confirmedAt: timestamp("confirmed_at").notNull().defaultNow(),
  confirmedByUserId: integer("confirmed_by_user_id"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  oneConfirmedSource: unique("cut_fill_opening_balance_project_source_uq")
    .on(table.boqProjectId, table.sourceExcavationBoqItemId),
  quantityCheck: check(
    "cut_fill_opening_balances_quantity_check",
    sql`${table.quantity} >= 0`,
  ),
}));

export const cutFillConsumptions = pgTable("cut_fill_consumptions", {
  id: serial("id").primaryKey(),
  // The consuming progress row; source is exactly one of sourceProgressEntryId
  // and openingBalanceId.
  fillProgressEntryId: integer("fill_progress_entry_id").notNull(),
  sourceProgressEntryId: integer("source_progress_entry_id"),
  openingBalanceId: integer("opening_balance_id"),
  quantity: real("quantity").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  fillIdx: index("cut_fill_consumptions_fill_idx").on(table.fillProgressEntryId),
  sourceIdx: index("cut_fill_consumptions_source_idx").on(table.sourceProgressEntryId),
  openingIdx: index("cut_fill_consumptions_opening_idx").on(table.openingBalanceId),
  fillProgressEntryFk: foreignKey({
    name: "cut_fill_consumptions_fill_progress_entry_id_fkey",
    columns: [table.fillProgressEntryId],
    foreignColumns: [progressEntries.id],
  }).onDelete("cascade"),
  sourceProgressEntryFk: foreignKey({
    name: "cut_fill_consumptions_source_progress_entry_id_fkey",
    columns: [table.sourceProgressEntryId],
    foreignColumns: [progressEntries.id],
  }).onDelete("cascade"),
  openingBalanceFk: foreignKey({
    name: "cut_fill_consumptions_opening_balance_id_fkey",
    columns: [table.openingBalanceId],
    foreignColumns: [cutFillOpeningBalances.id],
  }).onDelete("restrict"),
  quantityCheck: check(
    "cut_fill_consumptions_quantity_check",
    sql`${table.quantity} > 0`,
  ),
  oneSourceCheck: check(
    "cut_fill_consumption_one_source_ck",
    sql`(${table.sourceProgressEntryId} IS NOT NULL)::int + (${table.openingBalanceId} IS NOT NULL)::int = 1`,
  ),
}));

// ── Instruction 032 Parts B–F: scope segments ────────────────────────────────
// Independent records (NOT embedded in Auto Sequence stretch rows). A segment
// may overlap any future planning reach and stays valid if reaches are
// redrawn. Types: working_reach | no_scope | temporary_block | withdrawn.
export const projectScopeSegments = pgTable("project_scope_segments", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull().references(() => boqProjects.id, { onDelete: "cascade" }),
  segmentType: text("segment_type").notNull(), // working_reach | no_scope | temporary_block | withdrawn
  label: text("label"),
  chainageFrom: real("chainage_from").notNull(),
  chainageTo: real("chainage_to").notNull(),
  side: text("side"), // barSide vocabulary; null = unspecified (side review required)
  reason: text("reason"),
  status: text("status").notNull().default("draft"), // draft | confirmed | superseded
  // Applicability (Part E): all_linear (default for exclusions) | categories | items
  applicability: text("applicability").notNull().default("all_linear"),
  categoryIds: text("category_ids"),  // JSON array of boq_categories ids
  itemIds: text("item_ids"),          // JSON array of boq_items ids
  effectiveFrom: date("effective_from"), // withdrawal effective date / block start
  effectiveTo: date("effective_to"),     // block release date
  deptReference: text("dept_reference"),
  documentRef: text("document_ref"),
  notes: text("notes"),
  // Withdrawn/omitted extras (Part D) — never required merely to save
  withdrawalOrderRef: text("withdrawal_order_ref"),
  consentRef: text("consent_ref"),
  omittedQty: text("omitted_qty"),
  omittedAmount: text("omitted_amount"),
  originalScopeNote: text("original_scope_note"),
  revisedScopeNote: text("revised_scope_note"),
  // Audit (Part Q). Confirmed records are never silently overwritten — edits
  // after confirmation supersede the old row (revisionOf points back).
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  approvedBy: integer("approved_by"),
  approvedAt: timestamp("approved_at"),
  revisionOf: integer("revision_of"), // id of the superseded row, when revised
});

export const insertProjectScopeSegmentSchema = createInsertSchema(projectScopeSegments)
  .omit({ id: true, createdAt: true, updatedAt: true, approvedBy: true, approvedAt: true });
export type ProjectScopeSegment = typeof projectScopeSegments.$inferSelect;
export type InsertProjectScopeSegment = z.infer<typeof insertProjectScopeSegmentSchema>;

// ── Geometry Batch 01: project-level Road Geometry profile ───────────────────
// One optional record per BOQ project holding the typical/proposed pavement
// section (widths + layer thicknesses). Deliberately SEPARATE from per-bar
// planning fields (work_program_bars.plannedWidthM / plannedThicknessMm) —
// those are per-stretch planning values, this is the project design section.
// Calculated geometry quantities are always derived, never stored.
export const roadGeometryProfiles = pgTable("road_geometry_profiles", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull().unique().references(() => boqProjects.id, { onDelete: "cascade" }),
  enabled: integer("enabled").notNull().default(0), // 0 = off (default for existing projects)
  // 01A — explicit design input: prepared formation/subgrade platform width.
  // Suggested once from carriageway+shoulders when blank; never auto-overwritten.
  formationWidthM: real("formation_width_m"),
  carriagewayWidthM: real("carriageway_width_m"),
  pavedShoulderLhsM: real("paved_shoulder_lhs_m"),
  pavedShoulderRhsM: real("paved_shoulder_rhs_m"),
  softShoulderLhsM: real("soft_shoulder_lhs_m"),
  softShoulderRhsM: real("soft_shoulder_rhs_m"),
  // JSON array of { layerType: "subgrade"|"gsb"|"wmm"|"dbm"|"bc",
  //                 enabled: boolean, thicknessMm: number|null,
  //                 overrideWidthM: number|null }
  layers: jsonb("layers"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type RoadGeometryProfile = typeof roadGeometryProfiles.$inferSelect;

export const boqCategories = pgTable("boq_categories", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull().references(() => boqProjects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sourceBillNo: text("source_bill_no"),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const boqItems = pgTable("boq_items", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull().references(() => boqProjects.id, { onDelete: "cascade" }),
  categoryId: integer("category_id").references(() => boqCategories.id, { onDelete: "set null" }),
  itemCode: text("item_code"),
  description: text("description").notNull(),
  unit: text("unit").notNull(),
  canonicalUnit: text("canonical_unit"),           // normalised unit for logic & display (backfilled by startup migration)
  boqQty: real("boq_qty").notNull().default(0),   // original contract quantity — never overwritten
  currentQty: real("current_qty").notNull().default(0), // updated when a revision is activated
  clientRate: real("client_rate"),
  clientAmount: real("client_amount"),
  sortOrder: integer("sort_order").notNull().default(0),
  workCategory: text("work_category"),
  itemName: text("item_name"),
  mappingStatus: text("mapping_status").notNull().default("unmapped"),
  // True after an explicit recipe-editor save. Automatic recipe rebuilds must
  // leave this item's equipment, labour, and material rows untouched.
  recipeManualOverride: boolean("recipe_manual_override"),
  // Explicit SDB/SNL norm code supplied in the BOQ import (e.g. "5.05").
  // Used for deterministic SNL mapping — bypasses fuzzy description matching.
  snlCode: text("snl_code"),
  // Layer config for auto material derivation (Task #1100)
  layerConfig: jsonb("layer_config"),
  // Multiplier applied to DPR progress entry quantities when summing actuals
  // for Plan vs Actual. Use when the DPR field unit differs from the BOQ unit
  // (e.g., DPR in SQM but BOQ in Hectares → factor = 0.0001). Null = 1.0.
  dprConversionFactor: real("dpr_conversion_factor"),
  // When false, the item is excluded from Gantt, BOM, and auto-build-recipes.
  // Remains in the full BOQ for billing. Default true (all items planned).
  includedInPlanning: boolean("included_in_planning").notNull().default(true),
  // Planning distribution mode. 'road' = linear (qty ∝ chainage length, default).
  // 'structure' = point-location (qty entered directly per bar; chainage used for
  // scheduling only). Auto-detected from description keywords at import time.
  planningWorkType: text("planning_work_type").notNull().default("road"),
  // WORKVALUE-02: NULL uses the work-type default; an Owner can explicitly
  // keep a counted/structure item shared by reach or make a road item fixed.
  fixedQuantity: boolean("fixed_quantity"),
  fixedQuantityReachId: integer("fixed_quantity_reach_id").references(() => projectScopeSegments.id, { onDelete: "set null" }),
  claimedAboveEstimate: boolean("claimed_above_estimate").notNull().default(false),
  claimedAboveEstimateNote: text("claimed_above_estimate_note"),
  // Row number from the BOQ Excel import; stored for exact P1 matching in
  // structure schedule import (boq_excel_row + item_code + boq_sub_item).
  excelRow: integer("excel_row"),
  // True when auto-mapper detected multiple distinct material layers in the description.
  // Composite items are mapped per-component via snl_composite_components.
  isComposite: boolean("is_composite").notNull().default(false),
  // Short work name override (admin-editable). Falls back to shortItemName(description) when null.
  displayName: text("display_name"),
  // How DPR progress quantity is measured: formula-driven (CUM_LWT, SQM_LW, RMT_L) or manual (MT_manual, NOS_manual, LS_manual).
  dprMeasurementMethod: text("dpr_measurement_method"),
  // Exclude from DPR item picker when false.
  includeInDpr: boolean("include_in_dpr").notNull().default(true),
  // Exclude from procurement demand when false.
  includeInProcurement: boolean("include_in_procurement").notNull().default(true),
  // Flagged for admin review — shown in "Needs Mapping" group in DPR picker,
  // skipped from auto-sequence until reviewed.
  needsReview: boolean("needs_review").notNull().default(false),
  // Instruction 024: classification for ambiguous bulk materials (gravel/moorum).
  // Values: "earthwork" | "vendor_supplied" | null (= unclassified, shows Classify prompt)
  bulkMaterialClassification: text("bulk_material_classification"),
  // Shoulder sequencing: planner-confirmed shoulder layer class.
  // Values: "earth" | "gsb" | "wmm" | "dbm" | "bc" | "paved" | null (= auto from description).
  // Remembered across programme regenerations.
  shoulderLayerClass: text("shoulder_layer_class"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  projectIdx: index("boq_items_project_idx").on(t.boqProjectId),
}));

export const boqItemSections = pgTable("boq_item_sections", {
  id: serial("id").primaryKey(),
  boqItemId: integer("boq_item_id").notNull().references(() => boqItems.id, { onDelete: "cascade" }),
  projectId: integer("project_id").notNull().references(() => boqProjects.id, { onDelete: "cascade" }),
  chainageFrom: real("chainage_from").notNull(),
  chainageTo: real("chainage_to").notNull(),
  topWidthM: real("top_width_m").notNull(),
  thicknessMm: real("thickness_mm"),
  sideSlope: real("side_slope").notNull().default(2),
  note: text("note"),
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  projectItemIdx: index("boq_item_sections_project_item_idx").on(table.projectId, table.boqItemId),
  itemChainageIdx: index("boq_item_sections_item_chainage_idx").on(table.boqItemId, table.chainageFrom, table.chainageTo),
}));

export const boqRevisions = pgTable("boq_revisions", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull().references(() => boqProjects.id, { onDelete: "cascade" }),
  revisionNo: integer("revision_no").notNull(),
  label: text("label").notNull(),
  status: text("status").notNull().default("draft"), // draft | active | superseded
  notes: text("notes"),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at"),
});

export const boqRevisionItems = pgTable("boq_revision_items", {
  id: serial("id").primaryKey(),
  revisionId: integer("revision_id").notNull().references(() => boqRevisions.id, { onDelete: "cascade" }),
  boqItemId: integer("boq_item_id").notNull().references(() => boqItems.id, { onDelete: "cascade" }),
  revisedQty: real("revised_qty").notNull(),
  changeReason: text("change_reason").notNull(),
});

export const workProgramBars = pgTable("work_program_bars", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull().references(() => boqProjects.id, { onDelete: "cascade" }),
  boqItemId: integer("boq_item_id").notNull().references(() => boqItems.id, { onDelete: "cascade" }),
  reachLabel: text("reach_label"),
  chainageFrom: real("chainage_from"),
  chainageTo: real("chainage_to"),
  startMonth: real("start_month").notNull(),   // fractional, e.g. 1.5
  endMonth: real("end_month").notNull(),        // fractional
  startDate: date("start_date"),               // real calendar date (nullable; derived from startMonth + projectStartDate)
  endDate: date("end_date"),                   // real calendar date (nullable)
  // 06W: first committed calendar schedule. These are immutable after capture
  // and are display-only context; all reports continue to use start/end above.
  baselineStartDate: date("baseline_start_date"),
  baselineEndDate: date("baseline_end_date"),
  // Append-only schedule_revision / cascade_shift records.
  revisionHistory: jsonb("revision_history").notNull().default(sql`'[]'::jsonb`),
  durationMode: text("duration_mode").default("auto"), // 'auto' | 'fixed'
  plannedQty: real("planned_qty").notNull().default(0),
  isQtyOverride: boolean("is_qty_override").default(false),
  isDurationOverride: boolean("is_duration_override").default(false),
  notes: text("notes"),
  // "auto-sequence" = created by the auto-sequencer; "manual" = hand-placed. Used for non-destructive reruns.
  source: text("source").default("manual"),
  // ── Planning mode (Task #1240 — additive, non-breaking) ────────────────────
  // Historically this column only ever stored null | "structure_location".
  // It is being expanded (additively, no reclassification of existing rows)
  // to describe how a bar/item entered the programme:
  //   - null                          → legacy/road bars (treated as "road_reach")
  //   - "structure_location"          → imported via Structure Schedule Import wizard
  //   - "road_reach"                  → road-style chainage stretch (new explicit value)
  //   - "imported_schedule"           → imported from an external schedule/CSV, not structure wizard
  //   - "manual_planning"             → hand-placed bar with a custom label
  //   - "not_plannable_without_input" → BOQ item that could not be auto-planned (needs user input)
  // Existing rows are NEVER rewritten by this expansion — `derivePlanningMode()`
  // in shared/planningEngine.ts computes the *effective* mode for display when
  // the stored value is null, so old data keeps working unchanged.
  planningMode: text("planning_mode"),               // null | one of PLANNING_MODES (see below)
  structureId: text("structure_id"),                 // e.g. "Bridge at Km 195.400"
  structureLocType: text("structure_loc_type"),      // bridge | culvert | retaining_wall | …
  structureChainageKm: real("structure_chainage_km"), // absolute chainage (km)
  relativeChainageKm: real("relative_chainage_km"),  // chainage relative to project chainageFrom
  durationDays: integer("duration_days"),            // planned duration in working days (stored for traceability)
  boqSubItem: text("boq_sub_item"),                  // sub-item code from Excel (e.g. "2.1a")
  boqExcelRow: integer("boq_excel_row"),             // original Excel row for traceability
  // ── Structure auto-sequencing (imported structure quantities scheduled by the app) ──
  stage: text("stage"),                              // construction stage key, e.g. "excavation" | "pcc" | "rcc_foundation" | …
  sequenceOrder: integer("sequence_order"),          // order of this bar within its structureId group
  durationSource: text("duration_source"),           // 'imported' | 'productivity' | 'default' — how duration was derived
  needsReview: boolean("needs_review").default(false), // true when a default (non-productivity) duration was used
  scheduled: boolean("scheduled").default(true),     // false = imported without a valid date, not yet placed on the programme
  // ── Instruction 030A: side + planned geometry ────────────────────────────
  // side: null = Unspecified (legacy bars — "Side Review Required"; never
  // silently defaulted). New road bars should set an explicit BAR_SIDES value.
  // Structure/location bars are not forced to use road-side values.
  side: text("side"),                                // null | BarSide (see BAR_SIDES below)
  plannedWidthM: real("planned_width_m"),            // planned executed width (m), nullable
  // Bar-level PLANNED thickness — a separate concept from boqItems.layerConfig
  // .thicknessMm (BOQ design reference) and progress_entries.thickness (actual
  // reported). The three are never auto-synchronised (030A Preliminary #7).
  plannedThicknessMm: real("planned_thickness_mm"),
  // Length is DERIVED (chainageTo − chainageFrom) at read time — never stored.
  // lengthOverrideM is the explicit, reasoned exception (e.g. measured curve
  // length differs from straight chainage difference). Reason is mandatory.
  lengthOverrideM: real("length_override_m"),
  lengthOverrideReason: text("length_override_reason"),
  // ── Instruction 029B Part C: Execution Stage + Front ──────────────────────
  // sequenceOrder (above) is reused as the execution STAGE — multiple bars may
  // share a stage (parallel work). executionFront is a free-text front label
  // (e.g. "Front A", "Crew 2"); executionOrder is a stable display-only
  // tiebreaker within a stage — it never implies dates or sequence.
  executionFront: text("execution_front"),
  executionOrder: integer("execution_order"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  projectIdx: index("work_program_bars_project_idx").on(t.boqProjectId),
  itemIdx: index("work_program_bars_item_idx").on(t.boqItemId),
}));

// DPR execution disposition is an immutable event stream, not a mutable bar
// status. A bar can be suspended, rescheduled, and later executed; every
// decision remains auditable while the newest event is its current state.
export const programmeBarOutcomeEvents = pgTable("programme_bar_outcome_events", {
  id: serial("id").primaryKey(),
  programmeBarId: integer("programme_bar_id").notNull().references(() => workProgramBars.id, { onDelete: "restrict" }),
  eventDate: date("event_date").notNull(),
  outcome: text("outcome").notNull(), // executed | partially_executed | not_executed | cancelled | suspended | early_closed | rescheduled
  reason: text("reason").notNull(), // rain | site_not_ready | client_instruction | equipment_breakdown | vendor_unavailable | material_unavailable | work_completed_early | change_in_programme | other
  reasonOther: text("reason_other"),
  rescheduledDate: date("rescheduled_date"),
  actualQuantity: real("actual_quantity"),
  actualUom: text("actual_uom"),
  remarks: text("remarks"),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  barDateIdx: index("programme_bar_outcome_events_bar_date_idx").on(t.programmeBarId, t.eventDate, t.id),
}));

// ─── BOQ Item Recipe Tables (for BOM & Duration calculations) ──────────────

// Equipment deployed per BOQ work item — drives auto-duration + equipment demand
export const boqItemEquipment = pgTable("boq_item_equipment", {
  id: serial("id").primaryKey(),
  boqItemId: integer("boq_item_id").notNull().references(() => boqItems.id, { onDelete: "cascade" }),
  equipmentName: text("equipment_name").notNull(),             // display name
  equipmentMasterId: integer("equipment_master_id").references(() => equipmentMaster.id, { onDelete: "set null" }),
  planningEquipmentTypeId: integer("planning_equipment_type_id").references(() => planningEquipmentTypes.id, { onDelete: "set null" }),
  qtyPerBoqUnit: real("qty_per_boq_unit").notNull().default(0), // hours per 1 BOQ unit
  count: real("count").notNull().default(1),                   // machines deployed simultaneously
  sortOrder: integer("sort_order").notNull().default(0),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  itemIdx: index("boq_item_equipment_item_idx").on(t.boqItemId),
}));

// Labour deployed per BOQ work item — drives labour demand
export const boqItemLabour = pgTable("boq_item_labour", {
  id: serial("id").primaryKey(),
  boqItemId: integer("boq_item_id").notNull().references(() => boqItems.id, { onDelete: "cascade" }),
  planningLabourTypeId: integer("planning_labour_type_id").references(() => planningLabourTypes.id, { onDelete: "set null" }),
  designation: text("designation").notNull(),                  // e.g. "Skilled Labour", "Mason"
  qtyPerBoqUnit: real("qty_per_boq_unit").notNull().default(0), // days per 1 BOQ unit
  count: real("count").notNull().default(1),
  sortOrder: integer("sort_order").notNull().default(0),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  itemIdx: index("boq_item_labour_item_idx").on(t.boqItemId),
}));

// Material recipe per BOQ work item — drives BOM quantities
export const boqItemMaterials = pgTable("boq_item_materials", {
  id: serial("id").primaryKey(),
  boqItemId: integer("boq_item_id").notNull().references(() => boqItems.id, { onDelete: "cascade" }),
  materialName: text("material_name").notNull(),               // e.g. "20mm Aggregate", "Bitumen VG30"
  uom: text("uom"),                                            // "MT", "KL", "CUM" (nullable)
  qtyPerBoqUnit: real("qty_per_boq_unit").notNull().default(0), // qty per 1 BOQ unit
  wastagePct: real("wastage_pct").notNull().default(0),        // wastage %
  isClientSupplied: boolean("is_client_supplied").default(false),
  isAuto: boolean("is_auto").default(false),                   // true = derived from layerConfig
  notes: text("notes"),
  applicationNote: text("application_note"),                   // e.g. "Dilute 1:1 before spraying"
  waterAddedPerPart: real("water_added_per_part").default(0),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  itemIdx: index("boq_item_materials_item_idx").on(t.boqItemId),
}));

export const fundPlans = pgTable("fund_plans", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull().references(() => boqProjects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  projectIdx: index("fund_plans_project_idx").on(table.boqProjectId),
  updatedIdx: index("fund_plans_updated_idx").on(table.boqProjectId, table.updatedAt),
}));
export const insertFundPlanSchema = createInsertSchema(fundPlans).omit({ id: true, createdAt: true, updatedAt: true });
export type FundPlan = typeof fundPlans.$inferSelect;
export type InsertFundPlan = z.infer<typeof insertFundPlanSchema>;

// ─── BOQ Program Settings (per-project planning configuration) ────────────────
export const boqProgramSettings = pgTable("boq_program_settings", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull().references(() => boqProjects.id, { onDelete: "cascade" }).unique(),
  // Schedule
  workingDaysPerMonth: integer("working_days_per_month").notNull().default(25),
  shiftHours: real("shift_hours").notNull().default(8),
  doubleShift: boolean("double_shift").notNull().default(false),
  // Tipper fleet defaults
  tipperCapacityT: real("tipper_capacity_t").notNull().default(8),
  avgTipperSpeedKmHr: real("avg_tipper_speed_km_hr").notNull().default(30),
  loadTimeMin: real("load_time_min").notNull().default(5),
  unloadTimeMin: real("unload_time_min").notNull().default(5),
  // Source chainages (legacy — kept for backward compat, superseded by lead distance fields below)
  hmpChainageKm: real("hmp_chainage_km"),
  wmmPlantChainageKm: real("wmm_plant_chainage_km"),
  quarryChainageKm: real("quarry_chainage_km"),
  borrowChainageKm: real("borrow_chainage_km"),
  disposalChainageKm: real("disposal_chainage_km"),
  rmcChainageKm: real("rmc_chainage_km"),
  // Lead & source distances (directional point-to-point, feeds tipper demand)
  hmpToSiteKm: real("hmp_to_site_km"),
  wmmPlantToSiteKm: real("wmm_plant_to_site_km"),
  quarryToSiteKm: real("quarry_to_site_km"),
  quarryToHmpKm: real("quarry_to_hmp_km"),
  quarryToRmcKm: real("quarry_to_rmc_km"),
  rmcToSiteKm: real("rmc_to_site_km"),
  borrowToSiteKm: real("borrow_to_site_km"),
  disposalDistanceKm: real("disposal_distance_km"),
  // Project start date — sets the calendar date for Month 1 in the Work Programme Gantt
  projectStartDate: date("project_start_date"),
  // Productivity mode: snl = SNL/standard norms, company = company norms, project = per-item overrides
  productivityMode: text("productivity_mode").notNull().default("snl"),
  productivityOverrides: jsonb("productivity_overrides"),
  // Auto-sequence options: { fronts?: number; staggerMonths?: number; lagMonths?: number }
  sequenceOptions: jsonb("sequence_options"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// ─── BOQ Mix Template Links ────────────────────────────────────────────────────
// Per-project mapping: standard mix type (BC/DBM/WMM/SDBC/GSB/M20/M25/M30/M35/RMC/EG)
// → plant mix template. The planning engine uses this to resolve which mix template
// supplies a given layer type when computing material demand and production capacity.
export const boqMixTemplateLinks = pgTable("boq_mix_template_links", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull().references(() => boqProjects.id, { onDelete: "cascade" }),
  mixType: text("mix_type").notNull(),
  mixTemplateId: integer("mix_template_id"),
  mixTemplateName: text("mix_template_name"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Planning masters insert schemas
export const insertPlanningEquipmentTypeSchema = createInsertSchema(planningEquipmentTypes).omit({ id: true, createdAt: true });
export const insertPlanningLabourTypeSchema = createInsertSchema(planningLabourTypes).omit({ id: true, createdAt: true });

// Insert schemas
export const insertBoqProjectSchema = createInsertSchema(boqProjects).omit({ id: true, createdAt: true });
export const insertBoqCategorySchema = createInsertSchema(boqCategories).omit({ id: true });
export const insertBoqItemSchema = createInsertSchema(boqItems).omit({
  id: true,
  createdAt: true,
  recipeManualOverride: true,
});
export const insertBoqItemSectionSchema = createInsertSchema(boqItemSections).omit({ id: true, createdAt: true, updatedAt: true });
export const insertBoqRevisionSchema = createInsertSchema(boqRevisions).omit({ id: true, createdAt: true, approvedAt: true });
export const insertBoqRevisionItemSchema = createInsertSchema(boqRevisionItems).omit({ id: true });
export const insertWorkProgramBarSchema = createInsertSchema(workProgramBars).omit({ id: true, createdAt: true });
export const insertProgrammeBarOutcomeEventSchema = createInsertSchema(programmeBarOutcomeEvents).omit({ id: true, createdAt: true });
export const insertBoqItemEquipmentSchema = createInsertSchema(boqItemEquipment).omit({ id: true, createdAt: true });
export const insertBoqItemLabourSchema = createInsertSchema(boqItemLabour).omit({ id: true, createdAt: true });
export const insertBoqItemMaterialsSchema = createInsertSchema(boqItemMaterials).omit({ id: true, createdAt: true });

// Planning master types
export type PlanningEquipmentType = typeof planningEquipmentTypes.$inferSelect;
export type InsertPlanningEquipmentType = z.infer<typeof insertPlanningEquipmentTypeSchema>;
export type PlanningLabourType = typeof planningLabourTypes.$inferSelect;
export type InsertPlanningLabourType = z.infer<typeof insertPlanningLabourTypeSchema>;

// Types
export type BoqProject = typeof boqProjects.$inferSelect;
export type InsertBoqProject = z.infer<typeof insertBoqProjectSchema>;
export type BoqCategory = typeof boqCategories.$inferSelect;
export type InsertBoqCategory = z.infer<typeof insertBoqCategorySchema>;
export type BoqItem = typeof boqItems.$inferSelect;
export type InsertBoqItem = z.infer<typeof insertBoqItemSchema>;
export type BoqItemSection = typeof boqItemSections.$inferSelect;
export type InsertBoqItemSection = z.infer<typeof insertBoqItemSectionSchema>;
export type BoqRevision = typeof boqRevisions.$inferSelect;
export type InsertBoqRevision = z.infer<typeof insertBoqRevisionSchema>;
export type BoqRevisionItem = typeof boqRevisionItems.$inferSelect;
export type InsertBoqRevisionItem = z.infer<typeof insertBoqRevisionItemSchema>;
export type WorkProgramBar = typeof workProgramBars.$inferSelect;
export type InsertWorkProgramBar = z.infer<typeof insertWorkProgramBarSchema>;
export type ProgrammeBarOutcomeEvent = typeof programmeBarOutcomeEvents.$inferSelect;
export type InsertProgrammeBarOutcomeEvent = z.infer<typeof insertProgrammeBarOutcomeEventSchema>;

// Task #1240 — additive expansion of the planning_mode vocabulary. Existing
// stored values (null | "structure_location") remain valid; the new values
// are only ever *derived* for display (see derivePlanningMode in
// shared/planningEngine.ts) or written on newly created bars going forward.
export const PLANNING_MODES = [
  "road_reach",
  "structure_location",
  "imported_schedule",
  "manual_planning",
  "not_plannable_without_input",
] as const;
export type PlanningMode = typeof PLANNING_MODES[number];
export type BoqItemEquipmentRow = typeof boqItemEquipment.$inferSelect;
export type InsertBoqItemEquipment = z.infer<typeof insertBoqItemEquipmentSchema>;
export type BoqItemLabourRow = typeof boqItemLabour.$inferSelect;
export type InsertBoqItemLabour = z.infer<typeof insertBoqItemLabourSchema>;
export type BoqItemMaterialsRow = typeof boqItemMaterials.$inferSelect;
export type InsertBoqItemMaterials = z.infer<typeof insertBoqItemMaterialsSchema>;
export type BoqProgramSettings = typeof boqProgramSettings.$inferSelect;
export const insertBoqProgramSettingsSchema = createInsertSchema(boqProgramSettings).omit({ id: true, updatedAt: true });
export type InsertBoqProgramSettings = z.infer<typeof insertBoqProgramSettingsSchema>;
export type BoqMixTemplateLink = typeof boqMixTemplateLinks.$inferSelect;
export const insertBoqMixTemplateLinkSchema = createInsertSchema(boqMixTemplateLinks).omit({ id: true, createdAt: true });
export type InsertBoqMixTemplateLink = z.infer<typeof insertBoqMixTemplateLinkSchema>;

// Composite types for API responses
export type BoqItemWithCategory = BoqItem & {
  sections?: BoqItemSection[];
  categoryName: string | null;
  categorySourceBillNo?: string | null;
  categorySortOrder?: number | null;
  workCategory: string | null;
  canonicalUnit?: string | null;
  snlMappingStatus?: string | null;
  snlItemId?: number | null;
  snlItemCode?: string | null;
  snlConfidence?: number | null;
  snlItemDescription?: string | null;
  snlShortLabel?: string | null;
  snlSourceCode?: string | null;
  snlSourceName?: string | null;
  snlMappedBy?: string | null;
  snlMappingIsAuto?: boolean | null;
  canonicalDisplayName?: string | null;
  isComposite?: boolean | null;
};
export type BoqRevisionWithItems = BoqRevision & { items: (BoqRevisionItem & { description: string; unit: string })[] };
export type BoqProjectWithCounts = BoqProject & { siteName: string | null; itemCount: number; activeRevision: string | null; barCount: number };
export type WorkProgramBarWithItem = WorkProgramBar & {
  itemCode: string | null;
  description: string;
  itemName?: string | null;
  displayName?: string | null;
  canonicalDisplayName?: string | null;
  unit: string;
  categoryName: string | null;
  categoryId: number | null;
  sortOrder: number;
};

// Full BOQ item with all recipe data for planning
export type BoqItemEquipmentWithMaster = BoqItemEquipmentRow & {
  outputUnit: string | null;
  outputTheoretical: number | null;
  outputEfficiency: number | null;
  standardOutputs: unknown;
  consumptionNorm: number | null;
  fuelType: string | null;
};
export type BoqItemWithRecipes = BoqItemWithCategory & {
  equipment: BoqItemEquipmentWithMaster[];
  labour: BoqItemLabourRow[];
  materials: BoqItemMaterialsRow[];
};
export type MonthlyTarget = {
  boqItemId: number;
  itemCode: string | null;
  description: string;
  unit: string;
  categoryName: string | null;
  month: number;
  plannedQty: number;
};
export type PlanVsActualRow = {
  boqItemId: number;
  itemCode: string | null;
  description: string;
  unit: string;
  categoryName: string | null;
  currentQty: number;
  totalPlanned: number;
  /** null when one or more eligible evidence rows have unresolved BOQ credit. */
  totalActual: number | null;
  /** null whenever totalActual is incomplete. */
  percentComplete: number | null;
  lastActivityDate: string | null;
  clientRate: number | null;
  boqAmount: number;       // clientRate × currentQty
  plannedAmount: number;   // clientRate × totalPlanned (to date)
  /** null whenever totalActual is incomplete. */
  actualAmount: number | null; // clientRate × totalActual (to date)
  /** True only when at least one eligible row has unresolved BOQ credit. */
  actualIncomplete: boolean;
  /** Informational and blocking conversion diagnostics; warnings alone do not imply incomplete. */
  conversionWarnings: string[];
};

// ============================================
// STANDARD NORMS LIBRARY (SNL)
// Universal multi-source norms engine.
// MoRTH SDB is the first seeded source.
// Supports CPWD DSR, State SSR, Irrigation,
// Electrical, Buildings, company-specific norms.
// ============================================

export const snlSources = pgTable("snl_sources", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  authority: text("authority").notNull(),
  department: text("department"),
  year: integer("year"),
  version: text("version"),
  country: text("country").default("India"),
  notes: text("notes"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

export const snlItems = pgTable("snl_items", {
  id: serial("id").primaryKey(),
  sourceId: integer("source_id").notNull().references(() => snlSources.id, { onDelete: "cascade" }),
  volume: text("volume"),
  chapterNo: text("chapter_no"),
  chapterTitle: text("chapter_title"),
  itemCode: text("item_code").notNull(),
  description: text("description").notNull(),
  shortLabel: text("short_label"),
  unit: text("unit").notNull(),
  workCategory: text("work_category").notNull(),
  workSubCategory: text("work_sub_category"),
  sector: text("sector"),
  sourcePage: text("source_page"),
  specClause: text("spec_clause"),
  isMixSpecific: boolean("is_mix_specific").notNull().default(false),
  hasGradingVariants: boolean("has_grading_variants").notNull().default(false),
  notes: text("notes"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  sourceItemIdx: uniqueIndex("snl_items_source_code_idx").on(t.sourceId, t.itemCode),
  categoryIdx: index("snl_items_category_idx").on(t.workCategory),
}));

export const snlItemProductivity = pgTable("snl_item_productivity", {
  id: serial("id").primaryKey(),
  itemId: integer("item_id").notNull().references(() => snlItems.id, { onDelete: "cascade" }),
  projectCategory: text("project_category").notNull().default("ALL"),
  shiftOutput: real("shift_output").notNull(),
  shiftHours: real("shift_hours").notNull().default(8),
  outputUnit: text("output_unit").notNull(),
  derivedPerHour: real("derived_per_hour"),
  notes: text("notes"),
}, (t) => ({
  itemCatIdx: uniqueIndex("snl_productivity_item_cat_idx").on(t.itemId, t.projectCategory),
}));

export const snlItemEquipment = pgTable("snl_item_equipment", {
  id: serial("id").primaryKey(),
  itemId: integer("item_id").notNull().references(() => snlItems.id, { onDelete: "cascade" }),
  projectCategory: text("project_category").notNull().default("ALL"),
  sortOrder: integer("sort_order").notNull().default(0),
  equipmentType: text("equipment_type").notNull(),
  equipmentSpec: text("equipment_spec"),
  purpose: text("purpose"),
  unit: text("unit").notNull().default("hrs"),
  quantityPerShift: real("quantity_per_shift"),
  formulaType: text("formula_type").notNull().default("FIXED"),
  formulaExpr: text("formula_expr"),
  shiftOutputRef: real("shift_output_ref").notNull(),
  derivedPerUnit: real("derived_per_unit"),
  notes: text("notes"),
});

export const snlItemLabour = pgTable("snl_item_labour", {
  id: serial("id").primaryKey(),
  itemId: integer("item_id").notNull().references(() => snlItems.id, { onDelete: "cascade" }),
  projectCategory: text("project_category").notNull().default("ALL"),
  sortOrder: integer("sort_order").notNull().default(0),
  designation: text("designation").notNull(),
  skillTier: text("skill_tier").notNull().default("UNSKILLED"),
  unit: text("unit").notNull().default("day"),
  quantityPerShift: real("quantity_per_shift").notNull(),
  shiftOutputRef: real("shift_output_ref").notNull(),
  derivedPerUnit: real("derived_per_unit"),
});

export const snlItemMaterials = pgTable("snl_item_materials", {
  id: serial("id").primaryKey(),
  itemId: integer("item_id").notNull().references(() => snlItems.id, { onDelete: "cascade" }),
  projectCategory: text("project_category").notNull().default("ALL"),
  gradingVariant: text("grading_variant"),
  sortOrder: integer("sort_order").notNull().default(0),
  materialName: text("material_name").notNull(),
  materialCategory: text("material_category").notNull().default("OTHER"),
  sieveFromMm: real("sieve_from_mm"),
  sieveToMm: real("sieve_to_mm"),
  pctByWeight: real("pct_by_weight"),
  unit: text("unit").notNull(),
  quantityPerShift: real("quantity_per_shift").notNull(),
  shiftOutputRef: real("shift_output_ref").notNull(),
  derivedPerUnit: real("derived_per_unit"),
  isDesignSpecific: boolean("is_design_specific").notNull().default(false),
  notes: text("notes"),
});

export const snlBoqMappings = pgTable("snl_boq_mappings", {
  id: serial("id").primaryKey(),
  boqItemId: integer("boq_item_id").notNull().unique().references(() => boqItems.id, { onDelete: "cascade" }),
  snlItemId: integer("snl_item_id").notNull().references(() => snlItems.id, { onDelete: "restrict" }),
  projectCategory: text("project_category").notNull().default("MEDIUM"),
  gradingVariant: text("grading_variant"),
  mappedBy: text("mapped_by"),
  mappedAt: timestamp("mapped_at").defaultNow(),
  isAutoMapped: boolean("is_auto_mapped").notNull().default(false),
  confidenceScore: real("confidence_score"),
  notes: text("notes"),
});

export const snlRememberedLinks = pgTable("snl_remembered_links", {
  id: serial("id").primaryKey(),
  normalizedBoqWording: text("normalized_boq_wording").notNull(),
  displayBoqWording: text("display_boq_wording").notNull(),
  snlItemId: integer("snl_item_id").notNull().references(() => snlItems.id, { onDelete: "restrict" }),
  confirmedByUserId: integer("confirmed_by_user_id").references(() => users.id, { onDelete: "set null" }),
  confirmedAt: timestamp("confirmed_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  wordingTargetIdx: uniqueIndex("snl_remembered_links_wording_target_idx")
    .on(t.normalizedBoqWording, t.snlItemId),
  confirmedAtIdx: index("snl_remembered_links_confirmed_at_idx").on(t.confirmedAt),
}));

// Per-component SNL mapping rows for composite BOQ items.
// A composite item (isComposite=true) maps each detected layer/material to its own SNL norm.
// Recipes are merged from all confirmed components when the BOQ item reaches "mapped" status.
export const snlCompositeComponents = pgTable("snl_composite_components", {
  id: serial("id").primaryKey(),
  boqItemId: integer("boq_item_id").notNull().references(() => boqItems.id, { onDelete: "cascade" }),
  componentIndex: integer("component_index").notNull().default(0),
  componentTag: text("component_tag").notNull(),          // BC, PRIME_COAT, PCC_M15, etc.
  componentDescription: text("component_description").notNull(), // extracted phrase
  snlItemId: integer("snl_item_id").references(() => snlItems.id, { onDelete: "set null" }),
  confidenceScore: real("confidence_score"),
  status: text("status").notNull().default("unmapped"),   // unmapped | needs_review | mapped
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  boqItemIdx: index("snl_composite_boq_item_idx").on(t.boqItemId),
}));
export type SnlCompositeComponent = typeof snlCompositeComponents.$inferSelect;
export const insertSnlCompositeComponentSchema = createInsertSchema(snlCompositeComponents).omit({ id: true, createdAt: true });

export const snlMixOverrides = pgTable("snl_mix_overrides", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull().references(() => boqProjects.id, { onDelete: "cascade" }),
  boqItemId: integer("boq_item_id").notNull().references(() => boqItems.id, { onDelete: "cascade" }),
  overrideLabel: text("override_label").notNull(),
  overrideReason: text("override_reason"),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  isActive: boolean("is_active").notNull().default(true),
});

export const snlMixOverrideMaterials = pgTable("snl_mix_override_materials", {
  id: serial("id").primaryKey(),
  overrideId: integer("override_id").notNull().references(() => snlMixOverrides.id, { onDelete: "cascade" }),
  sortOrder: integer("sort_order").notNull().default(0),
  materialName: text("material_name").notNull(),
  materialCategory: text("material_category").notNull().default("OTHER"),
  unit: text("unit").notNull(),
  derivedPerUnit: real("derived_per_unit").notNull(),
  notes: text("notes"),
});

export const snlImportLog = pgTable("snl_import_log", {
  id: serial("id").primaryKey(),
  sourceId: integer("source_id").notNull().references(() => snlSources.id, { onDelete: "cascade" }),
  importedBy: text("imported_by"),
  importedAt: timestamp("imported_at").defaultNow(),
  itemCount: integer("item_count").notNull().default(0),
  method: text("method").notNull().default("MANUAL"),
  notes: text("notes"),
});

// SNL insert schemas
export const insertSnlSourceSchema = createInsertSchema(snlSources).omit({ id: true, createdAt: true });
export const insertSnlItemSchema = createInsertSchema(snlItems).omit({ id: true, createdAt: true });
export const insertSnlItemProductivitySchema = createInsertSchema(snlItemProductivity).omit({ id: true });
export const insertSnlItemEquipmentSchema = createInsertSchema(snlItemEquipment).omit({ id: true });
export const insertSnlItemLabourSchema = createInsertSchema(snlItemLabour).omit({ id: true });
export const insertSnlItemMaterialsSchema = createInsertSchema(snlItemMaterials).omit({ id: true });
export const insertSnlBoqMappingSchema = createInsertSchema(snlBoqMappings).omit({ id: true, mappedAt: true });
export const insertSnlMixOverrideSchema = createInsertSchema(snlMixOverrides).omit({ id: true, createdAt: true });
export const insertSnlMixOverrideMaterialsSchema = createInsertSchema(snlMixOverrideMaterials).omit({ id: true });

// SNL types
export type SnlSource = typeof snlSources.$inferSelect;
export type InsertSnlSource = z.infer<typeof insertSnlSourceSchema>;
export type SnlItem = typeof snlItems.$inferSelect;
export type InsertSnlItem = z.infer<typeof insertSnlItemSchema>;
export type SnlItemProductivity = typeof snlItemProductivity.$inferSelect;
export type SnlItemEquipment = typeof snlItemEquipment.$inferSelect;
export type SnlItemLabour = typeof snlItemLabour.$inferSelect;
export type SnlItemMaterials = typeof snlItemMaterials.$inferSelect;
export type SnlBoqMapping = typeof snlBoqMappings.$inferSelect;
export type SnlMixOverride = typeof snlMixOverrides.$inferSelect;

// Composite SNL types for API
export type SnlItemFull = SnlItem & {
  source: Pick<SnlSource, "code" | "name" | "authority" | "year">;
  productivity: SnlItemProductivity[];
  equipment: SnlItemEquipment[];
  labour: SnlItemLabour[];
  materials: SnlItemMaterials[];
};
export type SnlSourceWithCounts = SnlSource & { itemCount: number };
export type SnlSearchResult = Pick<SnlItem, "id" | "itemCode" | "shortLabel" | "description" | "unit" | "workCategory" | "isMixSpecific" | "hasGradingVariants"> & {
  sourceName: string;
  sourceCode: string;
  sector?: string | null;
  categoryMatchStatus?: "match" | "secondary" | "mismatch" | "unknown";
  shiftOutput: number | null;
  outputUnit: string | null;
};

// ============================================
// REUSABLE ATTACHMENT SYSTEM
// ============================================
// Single generic table for all file attachments across modules (DPR photos,
// material receipt/challan photos, equipment breakdown/maintenance evidence,
// etc). Do not create per-module upload tables — extend moduleType instead.
export const attachmentModuleTypes = [
  "dpr_progress",
  "dpr_material",
  "material_receipt",
  "site_purchase",
  "irn",
  "pi",
  "pi_purchaser_action",
  "store_grn",
  "vendor_bill",
  "plant_production",
  "hmp_rmc_stock_receipt",
  "site_material_trip",
  "equipment_breakdown",
  "equipment_maintenance",
  "equipment_fuel_proof",
  "quality_test",
  // Batch 06M: Daily Diesel Requirement purchase evidence (bill / payment QR).
  // docType distinguishes "bill" vs "payment_evidence" within this moduleType.
  "diesel_purchase",
  "plant_supply_order",
  "plant_supply_order_mix_version",
  "local_sale_payment",
  "money_held_movement",
  "site",
] as const;
export type AttachmentModuleType = typeof attachmentModuleTypes[number];

export const attachments = pgTable("attachments", {
  id: serial("id").primaryKey(),
  moduleType: text("module_type").notNull(),
  linkedRecordId: integer("linked_record_id").notNull(),
  siteId: integer("site_id").references(() => sites.id, { onDelete: "set null" }),
  boqProjectId: integer("boq_project_id").references(() => boqProjects.id, { onDelete: "set null" }),
  boqItemId: integer("boq_item_id"),
  structureId: text("structure_id"),
  equipmentId: integer("equipment_id"),
  materialId: integer("material_id"),
  fileName: text("file_name").notNull(),
  objectPath: text("object_path").notNull(),
  mimeType: text("mime_type"),
  fileSize: integer("file_size"),
  caption: text("caption"),
  // Task #1409: links a dpr_progress photo to a specific activity row via the
  // progress row's stable entryKey (null = general DPR-level photo).
  progressEntryKey: text("progress_entry_key"),
  docType: text("doc_type"), // "challan" | "dc" | "invoice" | "bill" | "receipt" | "photo" | "other" — used for missing-document indicators in the Draft/Pending Document workflow
  uploadedBy: integer("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  uploadedAt: timestamp("uploaded_at").defaultNow(),
});

// Additive evidence links let one uploaded document satisfy the evidence
// requirement for another transaction without copying the object or attachment.
// The target is deliberately generic, matching attachments' module/record model.
export const attachmentLinks = pgTable("attachment_links", {
  id: serial("id").primaryKey(),
  attachmentId: integer("attachment_id").notNull().references(() => attachments.id, { onDelete: "cascade" }),
  targetModuleType: text("target_module_type").notNull(),
  targetLinkedRecordId: integer("target_linked_record_id").notNull(),
  linkedBy: integer("linked_by").references(() => users.id, { onDelete: "set null" }),
  linkedAt: timestamp("linked_at").notNull().defaultNow(),
}, (table) => ({
  attachmentTargetUnique: uniqueIndex("attachment_links_attachment_target_unique")
    .on(table.attachmentId, table.targetModuleType, table.targetLinkedRecordId),
  targetLookupIdx: index("attachment_links_target_lookup_idx")
    .on(table.targetModuleType, table.targetLinkedRecordId),
}));

export const insertAttachmentSchema = createInsertSchema(attachments).omit({
  id: true,
  uploadedAt: true,
});
export type Attachment = typeof attachments.$inferSelect & {
  uploadedByName?: string | null;
  // Read-model metadata only: referenced evidence is never owned by the
  // displayed target record and must be unlinked, not deleted, from that view.
  isLinked?: boolean;
  referenceModuleType?: string | null;
  referenceLinkedRecordId?: number | null;
};
export type InsertAttachment = z.infer<typeof insertAttachmentSchema>;
export type AttachmentLink = typeof attachmentLinks.$inferSelect;

// ============================================
// EDIT PERMISSION REQUEST SYSTEM
// When a record is finalized/submitted/locked, a non-admin user can request
// a one-time edit window. A higher-level approver (Manager/Admin/Owner —
// never the requester themselves) approves or denies via the in-app
// notification system. If approved the requester gets 2 hours to make one
// edit; the permission is then marked "used" or expires automatically.
// ============================================

export const EDIT_PERMISSION_RECORD_TYPES = [
  "dpr",
  "plant_shift_log",
  "heating_session",
  "material_receipt",
  "site_material_trip",
  "site_purchase",
  "store_grn",
  "diesel_requirement",
  "purchase_indent",
  "truck_dispatch",
  "equipment_usage",
] as const;
export type EditPermissionRecordType = typeof EDIT_PERMISSION_RECORD_TYPES[number];

export const editPermissionRequests = pgTable("edit_permission_requests", {
  id: serial("id").primaryKey(),
  recordType: text("record_type").notNull(), // EditPermissionRecordType
  recordId: integer("record_id").notNull(),
  requestedBy: integer("requested_by").notNull().references(() => users.id),
  requestedByName: text("requested_by_name").notNull(),
  requestReason: text("request_reason").notNull(),
  status: text("status").notNull().default("pending"), // "pending" | "approved" | "denied" | "expired" | "used"
  approvedBy: integer("approved_by").references(() => users.id),
  approverName: text("approver_name"),
  approverNote: text("approver_note"),
  expiresAt: timestamp("expires_at"), // set on approval: now + 2 hours
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({
  recordIdx: index("epr_record_idx").on(t.recordType, t.recordId),
  requesterIdx: index("epr_requester_idx").on(t.requestedBy),
  statusIdx: index("epr_status_idx").on(t.status),
}));

export const insertEditPermissionRequestSchema = createInsertSchema(editPermissionRequests).omit({
  id: true, createdAt: true, approvedBy: true, approverName: true, approverNote: true, expiresAt: true, usedAt: true, status: true,
});
export type EditPermissionRequest = typeof editPermissionRequests.$inferSelect;
export type InsertEditPermissionRequest = z.infer<typeof insertEditPermissionRequestSchema>;

// ============================================
// Site Requirements — Tomorrow's Plan (raised by site engineer, reviewed by PM)
// ============================================

export const siteRequirements = pgTable("site_requirements", {
  id: serial("id").primaryKey(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  // Target date this requirement is for (usually tomorrow: yyyy-MM-dd)
  date: text("date").notNull(),
  siteId: integer("site_id"),
  submittedBy: integer("submitted_by").references(() => users.id, { onDelete: "set null" }),
  submittedByName: text("submitted_by_name"),

  // Section A — Planned work description
  plannedWork: jsonb("planned_work"),
  // Section B — Material requirements [{materialName, qty, uom, requiredBy, sourcePreference, urgency}]
  materials: jsonb("materials"),
  // Section C — Equipment requirements [{equipmentType, numberRequired, requiredFromTime, expectedDuration, operatorRequired}]
  equipment: jsonb("equipment"),
  // Section D — Labour requirements [{labourType, count, skilledType, requiredFromTime}]
  labour: jsonb("labour"),
  // Section E — Immediate site requirements [{description, category, urgency, reason}]
  immediateRequirements: jsonb("immediate_requirements"),

  // PM review workflow
  status: text("status").notNull().default("submitted"),
  pmRemarks: text("pm_remarks"),
  reviewedBy: integer("reviewed_by"),
  reviewedAt: timestamp("reviewed_at"),

  // PM / responsible-authority allocation status per section
  // e.g. { materials: "arranged", materialsRemark: "...", equipment: "allocated", ... }
  allocationStatus: jsonb("allocation_status"),

  // Site engineer morning readiness confirmation
  // e.g. { materialStatus: "available", equipmentStatus: "partly_available", labourStatus: "available", immediateStatus: "not_required", remarks: "", confirmedAt: "", confirmedByName: "" }
  readinessConfirmation: jsonb("readiness_confirmation"),
  // "not_confirmed" | "confirmed_ok" | "confirmed_with_shortage"
  readinessStatus: text("readiness_status").default("not_confirmed"),

  // Controlled revision workflow
  // "original" | "revised" | "revision_requested" | "revision_approved" | "revision_rejected"
  revisionStatus: text("revision_status").default("original"),
  revisionRequestReason: text("revision_request_reason"),
  revisionApprovedBy: integer("revision_approved_by"),
  revisionApprovedAt: text("revision_approved_at"),
  revisionRemarks: text("revision_remarks"),
  // consumed = true after the one-time approved edit is saved
  revisionOneTimeUsed: boolean("revision_one_time_used").default(false),
});

export const insertSiteRequirementSchema = createInsertSchema(siteRequirements).omit({
  id: true, createdAt: true,
});
export type SiteRequirement = typeof siteRequirements.$inferSelect;
export type InsertSiteRequirement = z.infer<typeof insertSiteRequirementSchema>;

// ============================================
// PENDING PLANT RECEIPTS
// Bulk-plant PI items awaiting plant-authority confirmation (SoD gap closed)
// ============================================
export const pendingPlantReceipts = pgTable("pending_plant_receipts", {
  id: serial("id").primaryKey(),
  indentId: integer("indent_id").notNull(),
  indentNo: text("indent_no"),
  indentItemId: integer("indent_item_id").notNull(),
  materialName: text("material_name").notNull(),
  materialId: integer("material_id"),
  qty: real("qty").notNull(),
  uom: text("uom").notNull(),
  packedCount: real("packed_count"),
  packedUnitName: text("packed_unit_name"),
  actualNetWeightKg: real("actual_net_weight_kg"),
  tankNumber: integer("tank_number"),
  vendor: text("vendor"),
  rate: real("rate"),
  paymentMode: text("payment_mode"),
  paidBy: text("paid_by"),
  purchaseDate: date("purchase_date"),
  receivingLocation: text("receiving_location").notNull().default("hmp_plant"), // "hmp_plant" | "rmc_plant" | "site"
  receivingSiteId: integer("receiving_site_id"),
  remarks: text("remarks"),
  createdByUserId: integer("created_by_user_id").notNull(),
  createdBy: text("created_by").notNull(),
  siteId: integer("site_id"),
  status: text("status").notNull().default("pending"), // "pending" | "confirmed" | "rejected"
  confirmedByUserId: integer("confirmed_by_user_id"),
  confirmedBy: text("confirmed_by"),
  confirmedAt: timestamp("confirmed_at"),
  rejectionReason: text("rejection_reason"),
  linkedReceiptId: integer("linked_receipt_id"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertPendingPlantReceiptSchema = createInsertSchema(pendingPlantReceipts).omit({ id: true, createdAt: true });
export type PendingPlantReceipt = typeof pendingPlantReceipts.$inferSelect;
export type InsertPendingPlantReceipt = z.infer<typeof insertPendingPlantReceiptSchema>;

// ============================================

// ============================================
// SERVICE COMPLETIONS
// Verification events for service/hire PI items (no GRN — completion verified by non-submitter)
// ============================================
export const serviceCompletions = pgTable("service_completions", {
  id: serial("id").primaryKey(),
  indentId: integer("indent_id").notNull(),
  indentItemId: integer("indent_item_id").notNull(),
  itemDescription: text("item_description"),
  completionStatus: text("completion_status").notNull(), // "completed" | "partly_completed"
  completionDate: date("completion_date"),
  qty: real("qty"),
  hours: real("hours"),
  remarks: text("remarks"),
  documentUrl: text("document_url"),
  verifiedByUserId: integer("verified_by_user_id"),
  verifiedByName: text("verified_by_name"),
  createdByUserId: integer("created_by_user_id"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertServiceCompletionSchema = createInsertSchema(serviceCompletions).omit({ id: true, createdAt: true });
export type ServiceCompletion = typeof serviceCompletions.$inferSelect;
export type InsertServiceCompletion = z.infer<typeof insertServiceCompletionSchema>;

// ============================================

export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
  lastLoginAt: true,
  passwordHash: true,
});
export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;

export type UserPermission = typeof userPermissions.$inferSelect;
export type AccessRole = typeof roles.$inferSelect;
export type AccessRoleTick = typeof roleTicks.$inferSelect;
export type UserAccessRole = typeof userRoles.$inferSelect;
export type UserTickChange = typeof userTickChanges.$inferSelect;
export type UserDevice = typeof userDevices.$inferSelect;
export type UserSession = typeof userSessions.$inferSelect;
export type RecordUnlockLog = typeof recordUnlockLog.$inferSelect;

// Public user shape (no password hash) returned to the client.
export type SafeUser = Omit<User, "passwordHash">;

// ── Material Requirements ────────────────────────────────────────────────────
// Central record created before raising an IRN or PI from the Work Programme
// shortage screen, so procurement can be tracked back to its demand source.
export const materialRequirements = pgTable("material_requirements", {
  id: serial("id").primaryKey(),

  // Identity — exactly one of materialId / storeItemId must be set
  materialType: text("material_type").notNull().default("plant_material"), // "plant_material" | "store_item"
  materialId: integer("material_id").references(() => plantMaterials.id),
  storeItemId: integer("store_item_id").references(() => storeItems.id),

  requiredQty: real("required_qty").notNull(),
  uom: text("uom").notNull(),
  requiredByDate: date("required_by_date"),

  // Destination — use explicit columns, not a polymorphic id
  destinationType: text("destination_type").notNull().default("hmp"), // "store" | "hmp" | "rmc" | "site"
  destinationSiteId: integer("destination_site_id"),   // used when destinationType = "site"
  destinationPlantId: integer("destination_plant_id"), // FK plant_settings.id; used when destinationType = "hmp"|"rmc"

  boqProjectId: integer("boq_project_id"),
  sourceType: text("source_type").notNull().default("manual"), // "bom" | "tomorrow_plan" | "immediate" | "manual"
  sourceBoqItemId: integer("source_boq_item_id"),

  // Idempotency — one UUID per deliberate Raise action; server returns existing row on retry
  clientRequestId: text("client_request_id"),

  // ── Quantity breakdown (unambiguous business meanings) ────────────────────
  // Quantities allocated for internal issue/transfer (via IRN)
  internallyAllocatedQty: real("internally_allocated_qty").notNull().default(0),
  // Quantities actually issued/transferred
  internallyIssuedQty: real("internally_issued_qty").notNull().default(0),
  // Quantities linked to approved PI allocations (PI raised but not yet ordered)
  procurementRequestedQty: real("procurement_requested_qty").notNull().default(0),
  // Quantities actually ordered by purchaser
  orderedQty: real("ordered_qty").notNull().default(0),
  // Quantities physically received and accepted
  receivedQty: real("received_qty").notNull().default(0),
  // max(0, requiredQty - internallyAllocatedQty - procurementRequestedQty)
  unallocatedBalanceQty: real("unallocated_balance_qty").notNull().default(0),
  // max(0, requiredQty - internallyIssuedQty - receivedQty)
  physicallyUnfulfilledQty: real("physically_unfulfilled_qty").notNull().default(0),

  // Legacy fields kept for backward compatibility
  allocatedQty: real("allocated_qty").notNull().default(0),
  balanceQty: real("balance_qty").notNull().default(0),

  // Status derived from allocations and fulfilment
  // "raised" | "awaiting_review" | "partly_allocated" | "fully_allocated" |
  // "internally_committed" | "procurement_in_progress" | "partly_fulfilled" |
  // "fulfilled" | "deferred" | "cancelled" | "reconciliation_required"
  status: text("status").notNull().default("raised"),

  createdByUserId: integer("created_by_user_id"),
  createdAt: timestamp("created_at").defaultNow(),
  reviewedBy: text("reviewed_by"),
  reviewedAt: timestamp("reviewed_at"),
  remarks: text("remarks"),
}, (table) => ({
  clientRequestIdUq: uniqueIndex("material_requirements_client_request_id_uq").on(table.clientRequestId),
}));

export const insertMaterialRequirementSchema = createInsertSchema(materialRequirements).omit({ id: true, createdAt: true });
export type MaterialRequirement = typeof materialRequirements.$inferSelect;
export type InsertMaterialRequirement = z.infer<typeof insertMaterialRequirementSchema>;

// ── Material Requirement Allocations ─────────────────────────────────────────
// One allocation per internal or procurement portion of a requirement.
// Internal (IRN) and procurement (PI) allocations coexist for split fulfilment.
export const materialRequirementAllocations = pgTable("material_requirement_allocations", {
  id: serial("id").primaryKey(),
  requirementId: integer("requirement_id").notNull(),
  allocationType: text("allocation_type").notNull(), // "internal" | "procurement"
  authorizedQty: real("authorized_qty").notNull(),
  // "authorized" | "linked" | "committed" | "partly_fulfilled" | "fulfilled" | "cancelled"
  status: text("status").notNull().default("authorized"),
  linkedDocumentType: text("linked_document_type"),  // "irn" | "pi"
  linkedDocumentId: integer("linked_document_id"),
  linkedDocumentItemId: integer("linked_document_item_id"),
  authorizedByUserId: integer("authorized_by_user_id"),
  authorizedAt: timestamp("authorized_at").defaultNow(),
  reason: text("reason"),
  linkedAt: timestamp("linked_at"),
  committedQty: real("committed_qty").notNull().default(0),
  fulfilledQty: real("fulfilled_qty").notNull().default(0),
  cancelledQty: real("cancelled_qty").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertMaterialRequirementAllocationSchema = createInsertSchema(materialRequirementAllocations).omit({ id: true, createdAt: true, updatedAt: true });
export type MaterialRequirementAllocation = typeof materialRequirementAllocations.$inferSelect;
export type InsertMaterialRequirementAllocation = z.infer<typeof insertMaterialRequirementAllocationSchema>;

// ── BOQ Material Mappings (Instruction 017+019) ───────────────────────────────
// Maps a BOM-derived material label (e.g. "Bitumen VG-30", "10mm Aggregate")
// to a canonical plant_materials.id for procurement intelligence.
// boqProjectId = null means the mapping is global (all projects).
//
// Instruction 019 additive columns (all nullable; added via ensureBoqMaterialMappings migration):
//   sourceUom               — BOM UOM at time of mapping ("Cum", "MT", …)
//   normalizedSourceLabel   — normalizeMaterialLabel(materialLabel) for alias lookup
//   conversionMode          — "direct" | "configured_factor" | "bulk_density"
//   conversionFactorUsed    — actual numeric factor applied (1 for direct)
export const boqMaterialMappings = pgTable("boq_material_mappings", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id"),           // null = global
  materialLabel: text("material_label").notNull(),    // normalised BOM label from planningEngine
  materialId: integer("material_id").notNull(),       // canonical plant_materials.id
  mappedByUserId: integer("mapped_by_user_id"),
  mappedAt: timestamp("mapped_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
  // Instruction 019 audit/context columns (nullable; added via idempotent migration)
  sourceUom: text("source_uom"),
  normalizedSourceLabel: text("normalized_source_label"),
  conversionMode: text("conversion_mode"),     // "direct" | "configured_factor" | "bulk_density" | "conversion_profile"
  conversionFactorUsed: real("conversion_factor_used"),
  // Instruction 021: explicit conversion profile reference and human-readable basis (nullable)
  conversionProfileId: integer("conversion_profile_id"),
  conversionBasis: text("conversion_basis"),
}, (table) => ({
  labelProjectUq: uniqueIndex("boq_material_mappings_label_project_uq").on(table.boqProjectId, table.materialLabel),
}));

export const insertBoqMaterialMappingSchema = createInsertSchema(boqMaterialMappings).omit({ id: true, createdAt: true, mappedAt: true });
export type BoqMaterialMapping = typeof boqMaterialMappings.$inferSelect;
export type InsertBoqMaterialMapping = z.infer<typeof insertBoqMaterialMappingSchema>;

// ── Instruction 021: Explicit per-material UOM conversion profiles ────────────
// Stores auditable conversions between planning UOM (BOQ unit, e.g. Cum)
// and stock/procurement UOM (material canonical, e.g. MT).
// converted_qty = source_qty × conversionFactor
// conversionType: fixed_factor | bulk_density | loose_to_compacted | load_capacity | standard_equivalence
export const materialUomConversions = pgTable("material_uom_conversions", {
  id: serial("id").primaryKey(),
  materialId: integer("material_id").notNull(),
  fromUom: text("from_uom").notNull(),               // source/planning UOM (e.g. "Cum")
  toUom: text("to_uom").notNull(),                   // target/stock UOM (e.g. "MT")
  conversionFactor: real("conversion_factor").notNull(), // quantity(fromUom) × factor = quantity(toUom)
  conversionBasis: text("conversion_basis"),          // human-readable e.g. "2.20 MT per compacted CUM"
  conversionType: text("conversion_type").notNull().default("fixed_factor"),
  isActive: integer("is_active").notNull().default(1),
  effectiveFrom: timestamp("effective_from"),
  effectiveTo: timestamp("effective_to"),
  notes: text("notes"),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export const insertMaterialUomConversionSchema = createInsertSchema(materialUomConversions).omit({ id: true, createdAt: true, updatedAt: true });
export type MaterialUomConversion = typeof materialUomConversions.$inferSelect;
export type InsertMaterialUomConversion = z.infer<typeof insertMaterialUomConversionSchema>;

// ── Instruction 023: Earthwork Execution Arrangements ───────────────────────
// Records the agency/execution arrangement for recognised earthwork/bulk-fill
// BOQ items (Earth, Borrow Soil, Subgrade, Shoulder, Gravel, Moorum, etc.).
// A single BOQ item may be split across multiple arrangements (partial allocation).
//
// arrangementType values:
//   fully_outsourced_composite       — agency provides source, equipment, transport, diesel
//   vendor_material_delivered        — vendor supplies & delivers; HLC handles rest
//   hlc_source_outsourced_execution  — HLC owns source/rights; agency excavates/hauls
//   hlc_in_house                     — HLC arranges everything
//   client_supplied                  — client provides material/source
//   reused_excavated                 — reuse of cut material within project
//   not_decided                      — no commitment yet
//
// status values: draft | submitted | approved | rejected | cancelled
//
// components (jsonb): { material_source, source_identification, excavation, loading,
//   transport, dumping, spreading, watering, compaction, royalty_seigniorage,
//   permits_approvals, equipment, tippers, operators_drivers, diesel_fuel,
//   survey_setting_out, quality_testing }
//   Each value: 'hlc' | 'agency' | 'client' | 'not_applicable' | 'not_decided'
export const earthworkArrangements = pgTable("earthwork_arrangements", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull(),
  boqItemId: integer("boq_item_id"),            // null when arrangement spans multiple BOQ items
  // JSONB array of { boqItemId, qty } — used when one arrangement spans multiple BOQ items/reaches
  boqItemAllocations: jsonb("boq_item_allocations"),
  materialLabel: text("material_label").notNull(), // BOM materialName e.g. "Earth / Borrow Soil"

  // Arrangement type
  arrangementType: text("arrangement_type").notNull().default("not_decided"),

  // Agency / vendor
  agencyName: text("agency_name"),
  agencyVendorId: integer("agency_vendor_id").references(() => vendors.id, { onDelete: "set null" }),
  workDescription: text("work_description"),

  // Location / scope
  reachLabel: text("reach_label"),              // null = whole BOQ item
  chainageFrom: real("chainage_from"),
  chainageTo: real("chainage_to"),
  // Instruction 031 B3: authoritative link to confirmed project_scope_segments
  // working reaches (JSONB array of segment IDs). Chainages above are kept as
  // resolved copies for reporting/audit. Null = whole eligible scope or legacy
  // free-text reach.
  scopeSegmentIds: jsonb("scope_segment_ids"),

  // Quantities
  allocatedQty: real("allocated_qty").notNull().default(0),
  uom: text("uom").notNull().default("CUM"),

  // Commercial
  agreedRate: real("agreed_rate"),              // per UOM (e.g. per CUM)
  tripRates: jsonb("trip_rates").$type<ArrangementTripRate[] | null>(),
  billingTerms: jsonb("billing_terms").$type<ArrangementBillingTerms | null>(),
  borrowSource: text("borrow_source"),
  avgLeadKm: real("avg_lead_km"),

  // Cut-to-fill: optional link to the roadway-excavation BOQ item supplying this fill
  sourceExcavationBoqItemId: integer("source_excavation_boq_item_id"),

  // Schedule
  mobilisationDate: text("mobilisation_date"),       // ISO date YYYY-MM-DD
  plannedStartDate: text("planned_start_date"),       // ISO date YYYY-MM-DD
  actualStartDate: text("actual_start_date"),
  targetCompletionDate: text("target_completion_date"),
  plannedDailyOutput: real("planned_daily_output"),   // CUM/day

  // Equipment
  workingHoursPerShift: integer("working_hours_per_shift"),
  numExcavators: integer("num_excavators"),
  excavatorType: text("excavator_type"),
  numTippers: integer("num_tippers"),
  tipperCapacityCum: real("tipper_capacity_cum"),

  // Instruction 028 — category generalisation
  workCategory: text("work_category").notNull().default("earthwork"), // earthwork | bituminous
  bituminousItemType: text("bituminous_item_type"), // prime_coat | tack_coat | dbm | bc | sdbc | bituminous_macadam | seal_coat | premix_carpet | other_bituminous (null for earthwork)

  // Responsibility
  dieselResponsibility: text("diesel_responsibility"), // agency | hlc | mixed
  components: jsonb("components"),              // per-component responsibility map
  inclusions: text("inclusions"),
  exclusions: text("exclusions"),
  notes: text("notes"),

  // Status / approval flow
  // Valid statuses: draft | submitted | approved | mobilisation_pending | in_progress |
  //                 on_hold | completed | returned | rejected | cancelled
  status: text("status").notNull().default("draft"),
  preparedByUserId: integer("prepared_by_user_id"),
  submittedAt: timestamp("submitted_at"),
  approvedByUserId: integer("approved_by_user_id"),
  approvedAt: timestamp("approved_at"),
  returnedAt: timestamp("returned_at"),
  onHoldReason: text("on_hold_reason"),
  completedAt: timestamp("completed_at"),
  rejectionReason: text("rejection_reason"),
  cancellationReason: text("cancellation_reason"),

  // ── Instruction 026 §17: controlled revision of operational arrangements ──
  // While a revision awaits approval, the OLD approved values keep driving demand.
  pendingRevision: jsonb("pending_revision"),        // proposed field changes (JSONB) or null
  revisionHistory: jsonb("revision_history"),        // append-only audit array of applied revisions

  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertEarthworkArrangementSchema = createInsertSchema(earthworkArrangements, { tripRates: arrangementTripRatesSchema.optional(), billingTerms: arrangementBillingTermsSchema.nullish() }).omit({ id: true, createdAt: true, updatedAt: true });
export type EarthworkArrangement = typeof earthworkArrangements.$inferSelect;
export type InsertEarthworkArrangement = z.infer<typeof insertEarthworkArrangementSchema>;

// ─── Earthwork Arrangement ↔ Programme Bar Allocations (Instruction 026 §4) ───
// Links an execution arrangement to specific Work Programme bars so demand
// exclusion can be phased by the bar's exact quantity and dates. Stable IDs only.
export const earthworkArrangementProgrammeAllocations = pgTable("earthwork_arrangement_programme_allocations", {
  id: serial("id").primaryKey(),
  arrangementId: integer("arrangement_id").notNull().references(() => earthworkArrangements.id, { onDelete: "cascade" }),
  programmeBarId: integer("programme_bar_id").notNull().references(() => workProgramBars.id, { onDelete: "cascade" }),
  boqItemId: integer("boq_item_id").notNull(),
  allocatedQty: real("allocated_qty").notNull(),
  /** "manual" = user-created link (never auto-reconciled); "auto" = created by the Instruction 030 auto-sync (may be moved/removed when the arrangement's scope is revised). */
  source: text("source").notNull().default("manual"),
  createdBy: integer("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertEarthworkArrangementProgrammeAllocationSchema = createInsertSchema(earthworkArrangementProgrammeAllocations).omit({ id: true, createdAt: true, updatedAt: true });
export type EarthworkArrangementProgrammeAllocation = typeof earthworkArrangementProgrammeAllocations.$inferSelect;
export type InsertEarthworkArrangementProgrammeAllocation = z.infer<typeof insertEarthworkArrangementProgrammeAllocationSchema>;

// ─── Earthwork Baselines ──────────────────────────────────────────────────────
// Captures the original approved programme for an earthwork BOQ item.
// Once captured, this record is immutable.
export const earthworkBaselines = pgTable("earthwork_baselines", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull(),
  boqItemId: integer("boq_item_id").notNull(),
  originalStart: text("original_start"),        // ISO date YYYY-MM-DD
  originalFinish: text("original_finish"),
  originalDurationDays: integer("original_duration_days"),
  originalQty: real("original_qty"),
  capturedAt: timestamp("captured_at").defaultNow(),
  capturedByUserId: integer("captured_by_user_id"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertEarthworkBaselineSchema = createInsertSchema(earthworkBaselines).omit({ id: true, createdAt: true, capturedAt: true });
export type EarthworkBaseline = typeof earthworkBaselines.$inferSelect;
export type InsertEarthworkBaseline = z.infer<typeof insertEarthworkBaselineSchema>;

// ─── Earthwork Forecasts ──────────────────────────────────────────────────────
// Working forecast versions for delayed earthwork. Previous versions are kept.
export const earthworkForecasts = pgTable("earthwork_forecasts", {
  id: serial("id").primaryKey(),
  boqProjectId: integer("boq_project_id").notNull(),
  boqItemId: integer("boq_item_id").notNull(),
  versionNumber: integer("version_number").notNull().default(1),
  effectiveDate: text("effective_date"),         // ISO date YYYY-MM-DD
  balanceQty: real("balance_qty"),
  forecastStartDate: text("forecast_start_date"),
  plannedDailyOutput: real("planned_daily_output"),
  expectedWorkingDays: integer("expected_working_days"),
  forecastFinishDate: text("forecast_finish_date"),
  delayReasonCode: text("delay_reason_code"),    // rain_weather | site_suspension | client_instruction | ...
  delayReasonOther: text("delay_reason_other"),  // free text when code = "other"
  notes: text("notes"),
  // Status: draft | approved
  status: text("status").notNull().default("draft"),
  preparedByUserId: integer("prepared_by_user_id"),
  approvedByUserId: integer("approved_by_user_id"),
  approvedAt: timestamp("approved_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertEarthworkForecastSchema = createInsertSchema(earthworkForecasts).omit({ id: true, createdAt: true });
export type EarthworkForecast = typeof earthworkForecasts.$inferSelect;
export type InsertEarthworkForecast = z.infer<typeof insertEarthworkForecastSchema>;
