import { useState, useEffect, useRef, useMemo } from "react";
import { useDprCorrections } from "@/hooks/use-dpr-corrections";
import { DprCorrectionDialog } from "@/components/DprCorrectionDialog";
import { DprCorrectionHistory } from "@/components/DprCorrectionHistory";
import { correctionErrorMessage, snapshotCorrectionForm, type DprCorrectionForm } from "@/lib/dprCorrections";
import { isFilledLabourRow } from "@shared/labourEntry";
import { LabourContractorInput, LabourHoursInput } from "@/components/LabourEntryFields";
import { ResourceWorkItemSelect } from "@/components/ResourceWorkItemSelect";
import { useResourceSuggestions } from "@/hooks/use-resource-suggestions";
import { equipmentReadinessAttribution, remapAttributionAdvisories } from "@/lib/resourceReadiness";
import { chooseResourceItem, newResourceRow, todaysResourceActivities, resourceSuggestion, type SuggestionRow } from "@/lib/resourceSuggestions";
import { readDprWriteTokens, requireDprWriteTokens, type DprWriteTokens } from "@/lib/dprSectionTokens";
import { useLocation, useRoute, Link } from "wouter";
import { useAuth } from "@/lib/auth-context";
import {
  canRestoreDprLocalDraft,
  dprLocalDraftKey,
  parseDprLocalDraft,
  removeDprLocalDrafts,
} from "@/lib/dprLocalDraft";
import { useFeatureFlags } from "@/lib/featureFlags";
import { ChevronLeft, Plus, Trash2, Save, Loader2, UserPlus, X, Shield, Check, Send, Camera, Image as ImageIcon, Paperclip } from "lucide-react";
import { useUpload } from "@/hooks/use-upload";
import { EditPermissionButton } from "@/components/EditPermissionButton";
import { LabourWorkerNames, readLabourWorkerNames, prepareLabourWorkerRow, adoptLabourRowIds, newLabourRowKey } from "@/components/LabourWorkerNames";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { deriveDprUom, computeDprQty } from "@/lib/dprUom";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { CompactedLooseReminder } from "@/components/CompactedLooseReminder";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { InsufficientDieselDialog, parseInsufficientPlantStock, type InsufficientPlantStockPayload } from "@/components/InsufficientDieselDialog";
import { format } from "date-fns";
import { useDpr } from "@/hooks/use-dprs";
import type { EquipmentMasterType, Site, Personnel } from "@shared/schema";
import { PERSONNEL_ROLES } from "@shared/schema";
import { STRUCTURE_TYPES, STRUCTURE_ITEMS, getSubTypes, getStages } from "@shared/structureHierarchy";
import { calculateDprQuantity, quantitiesMatch, MANUAL_QUANTITY_SOURCES, calculateLengthFromChainage, resolveBoqUomProfile, boqProgressQty, dprMeasurementSummary, resolveBoqDisplayUnit, resolveDprUnitConversion } from "@shared/dprGeometry";
import { evaluateDprSubmitReadiness, type DprReadinessIssue, type DprReadinessResult } from "@shared/dprSubmitReadiness";
import { DprReadinessDialog } from "@/components/DprReadinessDialog";
import { isBarSide, parseChainageKm, QUANTITY_SOURCES, QUANTITY_SOURCE_LABELS } from "@shared/barSide";
import { normalizeDprSideKey } from "@shared/dprProgrammeLink";
import { ProgrammeBarPicker, BarLinkFeedback } from "@/components/ProgrammeBarPicker";
import { ActivityReceiptStrip } from "@/components/ActivityReceiptStrip";
import { DprDayTripsPanel } from "@/components/DprDayTripsPanel";
import { useChainageOverlapContext, useChainageOverlapHits, ChainageOverlapWarning } from "@/components/ChainageOverlapGuard";
import { unchangedChainageRowKeys, type CandidateChainageRow } from "@shared/chainageOverlap";
import { layerFieldLabel } from "@shared/layerDisplay";
import { newEntryKey, MAX_ACTIVITY_PHOTOS, activityPhotoCapacity, countEntryAttachments } from "@shared/dprPhotos";
import { fetchLatestPriorClosing } from "@/lib/equipmentContinuity";
import { parseDprError } from "@/lib/dprErrors";
import { DPR_REGISTER_PATH, resolveDprCompletionReturnTo, resolveReturnTo, withDprFocus, withReturnTo } from "@/lib/progressReportNav";
import { refreshDprDerivedQueries } from "@/lib/dprQueryInvalidation";
import { BillItemPicker, type BillItem } from "@/components/BillItemPicker";
import { useDprBoqItems } from "@/hooks/use-dpr-boq-items";
import {
  collectDprBoqItemIds,
  dprBoqItemDisplayName,
  dprSelectableBoqItems,
  hasDprBoqReferences,
  hasDprMeaningfulNonBoqWork,
  normalizeDprSiteName,
} from "@shared/dprBoqSelection";
import { extractNotReadyRowTarget, scrollAndHighlightRow, dprRowKey } from "@/lib/dprNotReadyHighlight";
import {
  adoptOpenUsageIntoDprRow,
  resolveOpenUsageRowMatch,
  unlinkedOpenUsages,
  usageToDprEquipmentRow,
  openUsageHandoffContext,
  type OpenUsageLike,
} from "@shared/dprPlantLink";
import { CutFillOutcomeControls } from "@/components/CutFillOutcomeControls";
import { BreakdownStoppageEditor, type StagedBreakdown } from "@/components/BreakdownStoppageEditor";
import { classifyWorkType } from "@shared/workTypeRecipes";
import {
  flattenCutFillConsumptions,
  hydrateCutFillConsumptions,
  validateCutFillForm,
  withCutFillReadinessContext,
} from "@/lib/cutFillLedger";
import { normalizeExcavationMaterialOutcome } from "@shared/cutFillReconciliation";
import { APPLICABLE_ARRANGEMENT_STATUSES, blocksExternalReceiptsForBoqItem } from "@shared/materialReceiptSummary";
import { DprEquipmentCompact } from "@/components/DprEquipmentCompact";
import { EquipmentRowRemove, resolveEquipmentRemovalIndex } from "@/components/EquipmentRowRemove";
import { DprSiteActivitiesEditor, type DprSiteActivity } from "@/components/DprSiteActivitiesEditor";
import { DPR_SITE_ACTIVITY_DEFAULT_LAYERS, parseDprChainageKm } from "@shared/dprSiteActivities";
import { computeEquipmentUsage } from "@/lib/equipmentUsage";
import { equipmentStatusRequiresReason } from "@shared/equipmentStatus";
import { withNewEquipmentWorkingDefault, meaningfulEquipmentRows, isMeaningfulEquipmentRow, isVisibleEquipmentRow } from "@shared/equipmentUsage";
import { arrangementStatusAsOf, isArrangementOperationalAsOf } from "@shared/arrangementStatusHistory";
import { transitionDieselSource, validateDieselTankBalance } from "@shared/dieselEntryValidation";
import { normalizeSiteEditEquipmentPayload, normalizeSiteEditProgressPayload } from "@/lib/siteEditPayload";
import { boqItemDisplayText as boqItemDisplayName } from "@shared/boqItemName";

interface ProgressEntry {
  /** Persisted row id used as a server-validated legacy-facts fallback. */
  persistedId?: number;
  // Batch 06C §22: stable photo-link key (same semantics as Guided/New DPR).
  entryKey: string;
  activity: string;
  side: string;
  chainageFrom: string;
  chainageTo: string;
  length: number | null;
  width: number | null;
  thickness: number | null;
  quantity: number | null;
  uom: string;
  noSiteWork: boolean;
  noSiteWorkDescription: string;
  personnelIds: number[];
  boqItemId: number | null;
  // 030A: direct programme-bar linkage
  programmeBarId: number | null;
  // 06T �3: resolved execution arrangement persisted as a historical fact
  earthworkArrangementId: number | null;
  quantitySource: string;
  quantitySourceNote: string;
  chainageOverrideReason: string;
  // Admin-only physical length correction.  The stored length remains a
  // historical fact; ordinary editors continue to use the chainage span.
  lengthOverrideReason: string;
  // Admin-only evidence for a normalized UOM conversion.
  uomOverrideReason: string;
  executedBy: string;
  // 06P: optional physical layer/lift number; null = not multi-layer.
  layerNo: number | null;
  // Batch 06V: Incidental / Non-BOQ — recorded but earns no BOQ credit.
  isIncidental: boolean;
  incidentalDescription: string;
  reworkNoNewMaterial: boolean;
  materialOutcome?: string | null;
  reusableQty?: number | null;
  allocations?: Array<{ sourceEntryKey?: string | null; openingBalanceId?: number | null; quantity: number }>;
}

interface EquipmentEntry extends SuggestionRow {
  /** Existing equipment_logs id; retained solely to relink stoppages after replacement. */
  persistedId?: number;
  machine: string;
  vehicleNo: string;
  operator: string;
  task: string;
  entryType: string;
  startTime: string;
  endTime: string;
  openingReading: number | null;
  closingReading: number | null;
  diesel: number | null;
  openingDiesel?: number | null;
  openingDipCm?: number | null;
  closingDipCm?: number | null;
  dieselBalanceInTank?: number | null;
  dieselBalanceConfirmed?: boolean | null;
  dieselNorm?: number | null;
  equipmentId: number | null;
  plantUsageId: number | null;
  usageStatus?: "working" | "idle_no_work" | "idle_no_operator" | "breakdown" | null;
  usageStatusReason?: string | null;
  dieselSource: string;
  fuelStation: string;
  billNumber: string;
  amountPaid: number | null;
  numberOfTrips: number | null;
  tripDistance: number | null;
  totalKm: number | null;
  waterQuantity: number | null;
  boqItemId: number | null;
  structureId: string | null;
  breakdowns?: StagedBreakdown[];
  activitySegments?: Array<{ persistedId?: number; startTime: string; endTime: string; hoursWorked?: number; boqItems: Array<{ persistedId?: number; boqItemId: number; programmeBarId?: number | null }> }>;
  activityAllocations?: Array<{ persistedId?: number; boqItemId: number; programmeBarId?: number | null; startTime: string; endTime: string; hoursWorked?: number }>;
  workAssignmentEdited?: boolean;
  // Client-only provenance for rows created in this mounted editor. Neither
  // persisted DPRs nor restored drafts are new machine days.
  isNew?: boolean;
  editCreationKey?: string;
}

const equipmentEditIdentity = (row: EquipmentEntry) => row.persistedId != null
  ? `saved:${row.persistedId}` : row.editCreationKey != null ? `new:${row.editCreationKey}` : undefined;

const contractorDieselTankFieldsCleared = (row: EquipmentEntry): EquipmentEntry =>
  row.dieselSource === "contractor"
    ? {
        ...row,
        openingDiesel: null,
        ...(row.openingDipCm !== undefined ? { openingDipCm: null } : {}),
        ...(row.closingDipCm !== undefined ? { closingDipCm: null } : {}),
        dieselBalanceInTank: null,
        dieselBalanceConfirmed: null,
      }
    : row;

interface LabourEntry extends SuggestionRow {
  persistedId?: number;
  editCreationKey?: string;
  workerNames?: string[];
  category: string;
  gender: string;
  count: number | null;
  hours?: number | null;
  task: string;
  contractor: string;
  boqItemId: number | null;
  structureId: string | null;
}

interface MaterialEntry extends SuggestionRow {
  persistedId?: number;
  type: string;
  material: string;
  quantity: number | null;
  uom: string;
  vehicleNumber: string;
  supplier: string;
  location: string;
  receiptNumber: string;
  boqItemId: number | null;
  structureId: string | null;
}

interface SitePurchaseEntry {
  itemDescription: string;
  vendor: string;
  billNo: string;
  amount: number | null;
  quantity: number | null;
  uom: string;
}

const SIDE_OPTIONS = ["LHS", "RHS", "Both Sides", "Full Width"];
const UOM_OPTIONS = ["SQM", "CUM", "RMT", "MT", "NOS"];
const LABOUR_CATEGORIES = ["Skilled", "Semi-Skilled", "Unskilled"];
const GENDER_OPTIONS = ["Male", "Female"];

interface StructureItem {
  persistedId?: number;
  structureType: string;
  structureSubType: string;
  structureName: string;
  stage: string;
  itemOfWork: string;
  quantity: number | null;
  uom: string;
  remarks: string;
  boqItemId?: number | null;
  dprConversionFactor?: number | null;
  structureId?: string | null;
}

const STRUCTURE_UOM_OPTIONS = ["m³", "m²", "m", "MT", "Nos", "RM"];

// Shared mapping from a raw DPR object to typed form state.
// Used for initial load, draft comparison, and discard-draft restore.
export function mapDprToFormState(dpr: any) {
  const baseSite = dpr.site.replace(/ – (Edited by|Copy by) .+$/, '').trim();
  const header = {
    date: dpr.date,
    site: baseSite,
    engineer: dpr.engineer,
    engineerPersonnelId: dpr.engineerPersonnelId == null ? null : Number(dpr.engineerPersonnelId),
    remarks: dpr.remarks || "",
    ...(Object.prototype.hasOwnProperty.call(dpr, "boqProjectId")
      ? { boqProjectId: dpr.boqProjectId ?? null }
      : {}),
  };
  const workType: "road" | "structure" = dpr.workType === "structure" ? "structure" : "road";
  const structureItems: StructureItem[] = dpr.structureItems?.length
    ? dpr.structureItems.map((s: any) => ({
        persistedId: s.id != null ? Number(s.id) : undefined,
        structureType: s.structureType || "Other",
        structureSubType: s.structureSubType || "",
        structureName: s.structureName || "",
        stage: s.stage || "",
        itemOfWork: s.itemOfWork || "",
        quantity: s.quantity ?? null,
        uom: s.uom || "m³",
        remarks: s.remarks || "",
        boqItemId: s.boqItemId ?? null,
        dprConversionFactor: s.dprConversionFactor ?? null,
        structureId: s.structureId ?? null,
      }))
    : [{ structureType: "Culvert", structureSubType: "Pipe Culvert", structureName: "", stage: "Excavation", itemOfWork: "Excavation", quantity: null, uom: "m³", remarks: "", boqItemId: null, dprConversionFactor: null, structureId: null }];

  const progress: ProgressEntry[] = dpr.progress?.length
    ? dpr.progress.map((p: any) => ({
        // Batch 06C §22: keep the row's entryKey through edits — photos are
        // linked to it, and progress rows are wholesale-replaced on save.
        entryKey: p.entryKey || newEntryKey(),
        persistedId: p.id != null ? Number(p.id) : undefined,
        activity: p.activity || "",
        side: p.side || "",
        chainageFrom: p.chainageFrom || "",
        chainageTo: p.chainageTo || "",
        // Road-progress length is a chainage-derived physical measurement.
        length: p.length ?? calculateLengthFromChainage(p.chainageFrom || "", p.chainageTo || ""),
        width: p.width,
        thickness: p.thickness,
        quantity: p.quantity,
        uom: p.uom || "SQM",
        noSiteWork: p.noSiteWork || false,
        noSiteWorkDescription: p.noSiteWorkDescription || "",
        personnelIds: p.personnelIds || [],
        boqItemId: p.boqItemId ?? null,
        programmeBarId: p.programmeBarId ?? null,
        earthworkArrangementId: p.earthworkArrangementId ?? null,
        quantitySource: p.quantitySource || "",
        quantitySourceNote: p.quantitySourceNote || "",
        chainageOverrideReason: p.chainageOverrideReason || "",
        lengthOverrideReason: p.lengthOverrideReason || "",
        uomOverrideReason: p.uomOverrideReason || "",
        executedBy: p.executedBy || "",
        layerNo: p.layerNo != null ? Number(p.layerNo) : null,
        isIncidental: !!p.isIncidental,
        incidentalDescription: p.incidentalDescription || "",
        reworkNoNewMaterial: p.reworkNoNewMaterial === true,
        ...normalizeExcavationMaterialOutcome(p.quantity, p.materialOutcome, p.reusableQty),
        allocations: [],
      }))
      : [{ entryKey: newEntryKey(), activity: "", side: "", chainageFrom: "", chainageTo: "", length: null, width: null, thickness: null, quantity: null, uom: "SQM", noSiteWork: false, noSiteWorkDescription: "", personnelIds: [], boqItemId: null, programmeBarId: null, earthworkArrangementId: null, quantitySource: "", quantitySourceNote: "", chainageOverrideReason: "", lengthOverrideReason: "", uomOverrideReason: "", executedBy: "", layerNo: null, isIncidental: false, incidentalDescription: "", reworkNoNewMaterial: false, materialOutcome: null, reusableQty: null, allocations: [] }];

  const equipment: EquipmentEntry[] = dpr.equipment?.length
    ? dpr.equipment.map((e: any) => ({
        persistedId: e.id != null ? Number(e.id) : undefined,
        ...(e.id == null ? { editCreationKey: newEntryKey() } : {}),
        machine: e.machine || "",
        vehicleNo: e.vehicleNo || "",
        operator: e.operator || "",
        task: e.task || "",
        entryType: e.entryType ?? "time_meter",
        startTime: e.startTime || "",
        endTime: e.endTime || "",
        openingReading: e.openingReading ?? null,
        closingReading: e.closingReading ?? null,
        diesel: e.diesel ?? null,
        openingDiesel: e.openingDiesel ?? null,
        ...(e.openingDipCm != null ? { openingDipCm: e.openingDipCm } : {}),
        ...(e.closingDipCm != null ? { closingDipCm: e.closingDipCm } : {}),
        dieselBalanceInTank: e.dieselBalanceInTank ?? null,
        dieselBalanceConfirmed: e.dieselBalanceConfirmed ?? null,
        dieselNorm: e.dieselNorm ?? null,
        expectedDiesel: e.expectedDiesel ?? null,
        hoursWorked: e.hoursWorked ?? null,
        equipmentId: e.equipmentId ?? null,
        plantUsageId: e.plantUsageId ?? null,
        usageStatus: e.usageStatus ?? null,
        usageStatusReason: e.usageStatusReason ?? null,
        dieselSource: e.dieselSource ?? "",
        fuelStation: e.fuelStation ?? "",
        billNumber: e.billNumber ?? "",
        amountPaid: e.amountPaid ?? null,
        numberOfTrips: e.numberOfTrips ?? null,
        tripDistance: e.tripDistance ?? null,
        totalKm: e.totalKm ?? null,
        waterQuantity: e.waterQuantity ?? null,
        boqItemId: e.boqItemId ?? null,
        resourceScope: e.resourceScope ?? null,
        structureId: e.structureId ?? null,
        activitySegments: Array.isArray(e.activitySegments)
          && (e.activitySegments.length > 0 || !Array.isArray(e.activityAllocations) || e.activityAllocations.length === 0)
          ? e.activitySegments.map((segment: any) => ({
          persistedId: segment.id != null ? Number(segment.id) : undefined,
          startTime: segment.startTime || "", endTime: segment.endTime || "",
          hoursWorked: segment.hoursWorked != null ? Number(segment.hoursWorked) : undefined,
          boqItems: Array.isArray(segment.boqItems) ? segment.boqItems.map((item: any) => ({
            persistedId: item.id != null ? Number(item.id) : undefined,
            boqItemId: Number(item.boqItemId), programmeBarId: item.programmeBarId != null ? Number(item.programmeBarId) : null,
          })) : [],
        })) : undefined,
        activityAllocations: (!Array.isArray(e.activitySegments) || e.activitySegments.length === 0)
          && Array.isArray(e.activityAllocations) && e.activityAllocations.length > 0 ? e.activityAllocations.map((a: any) => ({
          persistedId: a.id != null ? Number(a.id) : undefined,
          boqItemId: Number(a.boqItemId), programmeBarId: a.programmeBarId != null ? Number(a.programmeBarId) : null,
          startTime: a.startTime || "", endTime: a.endTime || "", hoursWorked: a.hoursWorked != null ? Number(a.hoursWorked) : undefined,
        })) : undefined,
        breakdowns: e.breakdowns ?? [],
      }))
    : [{ machine: "", vehicleNo: "", operator: "", task: "", entryType: "time_meter", startTime: "", endTime: "", openingReading: null, closingReading: null, diesel: null, openingDiesel: null, dieselBalanceInTank: null, dieselBalanceConfirmed: false, equipmentId: null, plantUsageId: null, dieselSource: "", fuelStation: "", billNumber: "", amountPaid: null, numberOfTrips: null, tripDistance: null, totalKm: null, waterQuantity: null, boqItemId: null, structureId: null, isNew: true, editCreationKey: newEntryKey() }];

  const labour: LabourEntry[] = dpr.labour?.length
    ? dpr.labour.map((l: any) => ({
        persistedId: l.id != null ? Number(l.id) : undefined,
        editCreationKey: l.id == null ? newLabourRowKey() : undefined,
        workerNames: readLabourWorkerNames(l),
        category: l.category || "Skilled",
        gender: l.gender || "Male",
        count: l.count,
        hours: l.hours ?? null,
        task: l.task || "",
        contractor: l.contractor || "",
        boqItemId: l.boqItemId ?? null,
        resourceScope: l.resourceScope ?? null,
        structureId: l.structureId ?? null,
      }))
    : [{ category: "Skilled", gender: "Male", count: null, task: "", contractor: "", boqItemId: null, structureId: null, workerNames: [], editCreationKey: newLabourRowKey() }];

  const materials: MaterialEntry[] = dpr.materials
    ? dpr.materials.map((m: any) => ({
        persistedId: m.id != null ? Number(m.id) : undefined,
        type: m.type || "Received",
        material: m.material || "",
        quantity: m.quantity != null ? Number(m.quantity) : null,
        uom: m.uom || "",
        vehicleNumber: m.vehicleNumber || "",
        supplier: m.supplier || "",
        location: m.location || "",
        receiptNumber: m.receiptNumber || "",
        boqItemId: m.boqItemId ?? null,
        resourceScope: m.resourceScope ?? null,
        structureId: m.structureId ?? null,
      }))
    : [];

  const sitePurchases: SitePurchaseEntry[] = dpr.sitePurchases
    ? dpr.sitePurchases.map((sp: any) => ({
        itemDescription: sp.itemDescription || "",
        vendor: sp.vendor || "",
        billNo: sp.billNo || "",
        amount: sp.amount != null ? Number(sp.amount) : null,
        quantity: sp.quantity != null ? Number(sp.quantity) : null,
        uom: sp.uom || "",
      }))
    : [];

  const siteActivities: DprSiteActivity[] = (dpr.siteActivities ?? []).map((activity: any) => ({
    ...activity,
    id: activity.id,
    persistedId: activity.id != null ? Number(activity.id) : undefined,
    activityType: activity.activityType,
    chainageFrom: activity.chainageFrom == null ? null : Number(activity.chainageFrom),
    chainageTo: activity.chainageTo == null ? null : Number(activity.chainageTo),
    personnelIds: activity.personnelIds ?? activity.staff?.map((person: any) => person.id) ?? [],
    attachment: activity.objectPath ? activity.attachment ?? {
      fileName: activity.fileName ?? "Attachment",
      objectPath: activity.objectPath,
      mimeType: activity.mimeType ?? undefined,
      fileSize: activity.fileSize ?? undefined,
    } : null,
  }));

  return {
    header, workType, structureItems, progress: hydrateCutFillConsumptions(progress, dpr.cutFillConsumptions),
    equipment, labour, labourBlocks: dpr.labourBlocks ?? [], materials, sitePurchases, siteActivities,
  };
}

export default function SiteEdit() {
  const { companyShortName } = useFeatureFlags();
  const [, params] = useRoute("/site/edit/:id");
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { featureCan, user: authUser } = useAuth();
  const id = parseInt(params?.id || "0");
  const backToReport = withReturnTo(`/site/report/${id}`, DPR_REGISTER_PATH);
  const DRAFT_KEY = dprLocalDraftKey(id, authUser?.id);
  const _searchParams = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
  const _returnTo = _searchParams.get("returnTo");
  const _validatedReturnTo = resolveReturnTo(
    typeof window !== "undefined" ? window.location.search : "",
    backToReport,
  );
  const editBackHref = _returnTo ? _validatedReturnTo : backToReport;
  const _progressEntryId = _searchParams.get("progressEntryId");
  const _rowSection = _searchParams.get("rowSection");
  const _rowIndexRaw = _searchParams.get("rowIndex");
  const _rowIndex = _rowIndexRaw == null ? Number.NaN : Number(_rowIndexRaw);

  const isCompleteMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('complete');

  // Keep the edit credential in sessionStorage until successful save to
  // handle page refresh. Admin status is always read from authenticated user
  // data below; a stored route role is never used to unlock fields.
  const [pin] = useState(() => {
    if (isCompleteMode) return "complete";
    return sessionStorage.getItem(`edit_pin_${id}`) || "";
  });
  // If the user navigated directly (bookmark/share/refresh), sessionStorage may be empty.
  // Fall back to the live permission check so authorised users are never locked out.
  const canEditLive = featureCan("dpr", "edit");
  const canOverrideGeometry = featureCan("dpr", "verify");
  const canApproveDprCorrections = featureCan("dpr", "approve");
  // Owner-only overrides remain separate from a normal DPR Edit grant.
  const ownerOverride = authUser?.isOwner === true;
  const effectivePin = pin || (canEditLive ? (ownerOverride ? "admin" : "manager") : "");
  const effectiveRole: "manager" | "admin" | "engineer" =
    ownerOverride ? "admin" : isCompleteMode ? "engineer" : "manager";

  // editGranted: gates the edit form for submitted DPRs.
  // True if: came through EditPermissionButton flow (token already in sessionStorage),
  // in complete mode, user is admin, or the Permission Panel grants site_dprs.edit
  // (direct editors never need a request).
  // 06M-B: structured shortage from the server's plant-stock diesel guard
  const [dieselShortage, setDieselShortage] = useState<InsufficientPlantStockPayload | null>(null);
  const [editGranted, setEditGranted] = useState(() => {
    if (isCompleteMode) return true;
    if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(`edit_pin_${id}`)) return true;
    if (ownerOverride) return true;
    if (canEditLive) return true;
    return false;
  });
  const { data: dpr, isLoading } = useDpr(id);
  const isSubmittedCorrection = dpr?.dprStatus === "submitted";
  const corrections = useDprCorrections(id, isSubmittedCorrection && editGranted);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const correctionFormRef = useRef<DprCorrectionForm | null>(null);
  const [correctionError, setCorrectionError] = useState("");
  const [ownerCorrectionProjectId, setOwnerCorrectionProjectId] = useState<number | null>(null);
  const [pendingCorrectionId, setPendingCorrectionId] = useState<number | null>(null);
  const [splitProgress, setSplitProgress] = useState<{
    sourcePersistedId: number; splitAt: string; secondIsIncidental: boolean;
    secondIncidentalDescription: string; secondReworkNoNewMaterial: boolean;
  } | null>(null);
  const correctionBusy = corrections.preview.isPending || corrections.save.isPending || corrections.withdraw.isPending;
  const pendingOwnCorrection = corrections.history.data?.find(request =>
    request.status === "pending" && Number(request.requestedBy) === Number(authUser?.id));
  const awaitingCorrectionApproval = pendingOwnCorrection != null || pendingCorrectionId != null;
  useEffect(() => {
    if (pendingCorrectionId == null) return;
    const request = corrections.history.data?.find(item => item.id === pendingCorrectionId);
    if (request && request.status !== "pending") setPendingCorrectionId(null);
  }, [corrections.history.data, pendingCorrectionId]);

  // Auto-grant for draft DPRs, admins, and Permission-Panel direct editors
  // when DPR/auth data arrives (permissions may load after mount).
  useEffect(() => {
    if (editGranted || !dpr) return;
    const isDraft = (dpr as any).dprStatus === "draft";
    if (isDraft || ownerOverride || canEditLive) setEditGranted(true);
  }, [dpr, editGranted, ownerOverride, canEditLive]);

  // Auto-issue sessionStorage token when derived from live permission — but only
  // once edit has been granted (prevents bypassing the EditPermissionButton flow).
  useEffect(() => {
    if (!pin && effectivePin && editGranted) {
      sessionStorage.setItem(`edit_pin_${id}`, effectivePin);
    }
  }, [id, pin, effectivePin, effectiveRole, editGranted]);

  // Clear credentials and draft after successful save
  const clearCredentials = () => {
    sessionStorage.removeItem(`edit_pin_${id}`);
    removeDprLocalDrafts(sessionStorage, id);
  };

  const [draftRestored, setDraftRestored] = useState(false);
  const formInitializedRef = useRef(false);
  const formInitializedForIdRef = useRef<number | null>(null);
  // JSON snapshot of the server-provided form state; used to detect real user edits before saving a draft
  const serverSnapshotRef = useRef<string | null>(null);
  const draftWriteTokensRef = useRef<DprWriteTokens | null>(null);
  const draftSnapshotHydratedRef = useRef(false);

  const { data: equipmentMaster } = useQuery<EquipmentMasterType[]>({
    queryKey: ["/api/plant-module/equipment", "all"],
    queryFn: async () => {
      const res = await fetch("/api/plant-module/equipment?includeInactive=true");
      if (!res.ok) throw new Error("Failed to fetch");
      return res.json();
    },
  });
  const activeEquipment = equipmentMaster?.filter(e => e.isActive) || [];

  const sitesQuery = useQuery<Site[]>({
    queryKey: ["/api/sites"],
  });
  const { data: sitesList = [] } = sitesQuery;
  const activeSites = sitesList.filter(s => s.isActive);
  const ownerCorrectionSiteId = sitesList.find(site =>
    normalizeDprSiteName(site.name) === normalizeDprSiteName(String(dpr?.site ?? "")),
  )?.id ?? null;
  const ownerCorrectionProjectsQuery = useQuery<any[]>({
    queryKey: ["/api/boq/projects", "owner-correction", ownerCorrectionSiteId],
    queryFn: async () => {
      const response = await fetch(`/api/boq/projects?siteId=${ownerCorrectionSiteId}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load projects for this site.");
      return response.json();
    },
    enabled: authUser?.isOwner === true && isSubmittedCorrection && dpr?.boqProjectId == null && ownerCorrectionSiteId != null,
  });
  const ownerCorrectionTargetProjectId = ownerCorrectionProjectId ?? (dpr?.boqProjectId == null ? null : Number(dpr.boqProjectId));

  const [header, setHeader] = useState({
    date: format(new Date(), "yyyy-MM-dd"),
    site: "",
    engineer: "",
    engineerPersonnelId: null as number | null,
    remarks: "",
  });
  // Legacy DPRs may not have a saved project field. Once their existing rows
  // reference BOQ items, pin the deterministic fallback so a later project
  // refetch cannot silently reorder the selected project under the disabled
  // project UI.
  const [boqProjectPreference, setBoqProjectPreference] = useState<{
    resolved: boolean;
    projectId: number | null;
  }>({ resolved: false, projectId: null });
  // Keep catalogue preview fail-closed until the saved/local form has
  // hydrated; eligibility is recalculated from all live persisted sections.
  const [boqCataloguePreviewReady, setBoqCataloguePreviewReady] = useState(false);
  const [boqCataloguePreviewEligible, setBoqCataloguePreviewEligible] = useState(false);
  const evidenceRecoveredProjectRef = useRef<number | null>(null);

  type SiteEditBoqItem = BillItem & {
    dprMeasurementMethod?: string | null;
    layerConfig?: Record<string, unknown> | null;
  };
  const {
    projectId: siteBoqProjectId,
    siteResolutionError,
    items: siteBoqItems,
    catalogueItems: siteBoqCatalogueItems,
    projectsLoaded: boqProjectsLoaded,
    projectsLoading: boqProjectsLoading,
    projectsError: boqProjectsError,
    itemsLoaded: boqItemsLoaded,
    itemsLoading: boqItemsLoading,
    itemsError: boqItemsError,
    evidenceProjectId,
    requestEvidenceRecovery,
  } = useDprBoqItems<SiteEditBoqItem>({
    siteName: header.site,
    sites: sitesList,
    // Preserve the distinction between a saved null and a project preference
    // that is not available yet; the shared resolver treats undefined as the
    // normal new/edit fallback.
    preferredProjectId: boqProjectPreference.resolved
      ? boqProjectPreference.projectId
      : dpr?.boqProjectId,
    allowEvidenceBasedRecovery: true,
    recoveryEvidence: dpr,
    cataloguePreviewEligible: boqCataloguePreviewEligible,
  });
  const ownerCorrectionItemsQuery = useQuery<any[]>({
    queryKey: ["/api/boq/projects", ownerCorrectionTargetProjectId, "owner-correction-items"],
    queryFn: async () => {
      const response = await fetch(`/api/boq/projects/${ownerCorrectionTargetProjectId}/items`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load items for the selected project.");
      return response.json();
    },
    enabled: authUser?.isOwner === true && isSubmittedCorrection && ownerCorrectionTargetProjectId != null
      && Number(ownerCorrectionTargetProjectId) !== Number(siteBoqProjectId),
  });
  const ownerCorrectionItems = Number(ownerCorrectionTargetProjectId) === Number(siteBoqProjectId)
    ? siteBoqItems
    : ownerCorrectionItemsQuery.data ?? [];
  const { data: bomProfileData } = useQuery<{ items: Array<any>; bars: Array<any> }>({
    queryKey: ["/api/boq/projects", siteBoqProjectId, "bom"],
    queryFn: async () => {
      const res = await fetch(`/api/boq/projects/${siteBoqProjectId}/bom`, { credentials: "include" });
      return res.ok ? res.json() : { items: [], bars: [] };
    },
    enabled: !!siteBoqProjectId,
  });
  const handleEditSiteChange = (nextSite: string) => {
    const hasSavedDpr = dpr != null;
    if (nextSite !== header.site && hasSavedDpr) {
      toast({
        title: "Saved DPR site is preserved",
        description: "A saved DPR remains tied to its original site. Start a new DPR to report work at another site.",
        variant: "destructive",
      });
      return;
    }
    if (nextSite !== header.site) {
      // An unlinked legacy DPR may be corrected to another site. Do not carry
      // a locally pinned fallback into that newly selected site.
      evidenceRecoveredProjectRef.current = null;
      setBoqProjectPreference({ resolved: false, projectId: null });
    }
    setHeader((current) => ({ ...current, site: nextSite }));
  };
  // Keep labour/material BOQ mappings aligned with BillItemPicker: an item is
  // available to DPR only unless the BOQ explicitly opts it out. Programme
  // dates/bars do not filter this list.
  const dprBoqItemsForMapping = useMemo(
    () => dprSelectableBoqItems(siteBoqItems),
    [siteBoqItems],
  );
  const { data: cutFillArrangements = [] } = useQuery<any[]>({
    queryKey: ["/api/boq/projects", siteBoqProjectId, "earthwork-arrangements"],
    queryFn: async () => {
      const res = await fetch(`/api/boq/projects/${siteBoqProjectId}/earthwork-arrangements`, { credentials: "include" });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : (data.arrangements ?? []);
    },
    enabled: !!siteBoqProjectId,
  });
  const dateEffectiveCutFillArrangements = useMemo(
    () => cutFillArrangements
      .filter((arrangement) => isArrangementOperationalAsOf(arrangement, header.date, APPLICABLE_ARRANGEMENT_STATUSES))
      .map((arrangement) => ({ ...arrangement, status: arrangementStatusAsOf(arrangement, header.date) })),
    [cutFillArrangements, header.date],
  );
  const usesCutMaterialSource = (boqItemId: number | null) =>
    boqItemId != null && blocksExternalReceiptsForBoqItem(dateEffectiveCutFillArrangements, boqItemId, header.date);
  const operationalCutFillArrangementId = (arrangementId: number | null) =>
    arrangementId != null && dateEffectiveCutFillArrangements.some((arrangement) => arrangement.id === arrangementId)
      ? arrangementId
      : null;

  const { data: personnelList } = useQuery<Personnel[]>({
    queryKey: ["/api/personnel"],
  });
  const { data: personnelIncludingInactive } = useQuery<Personnel[]>({
    queryKey: ["/api/personnel", "includeInactive"],
    queryFn: async () => {
      const response = await fetch("/api/personnel?includeInactive=true", { credentials: "include" });
      if (!response.ok) throw new Error("Could not load site staff.");
      return response.json();
    },
  });
  const activeEngineerChoices = (personnelList ?? []).filter(person => person.isActive === 1);
  const existingEngineer = header.engineerPersonnelId == null ? undefined
    : personnelIncludingInactive?.find(person => person.id === Number(header.engineerPersonnelId));
  const engineerChoices = [
    ...activeEngineerChoices,
    ...(existingEngineer && existingEngineer.isActive !== 1 ? [existingEngineer] : []),
  ];
  const siteActivityLayers = useMemo(() => {
    const found = new Set<string>();
    const add = (value: unknown) => {
      if (typeof value === "string" && value.trim()) found.add(value.trim());
      if (Array.isArray(value)) value.forEach(add);
    };
    for (const item of siteBoqItems) {
      const config = item.layerConfig;
      if (!config) continue;
      for (const key of ["layers", "layerNames", "layerName", "layerType", "layerLabel", "mixType"]) add(config[key]);
    }
    return found.size ? Array.from(found) : [...DPR_SITE_ACTIVITY_DEFAULT_LAYERS];
  }, [siteBoqItems]);

  const [addPersonnelOpen, setAddPersonnelOpen] = useState(false);
  const [newPersonnelName, setNewPersonnelName] = useState("");
  const [newPersonnelRole, setNewPersonnelRole] = useState("Engineer");
  const [newPersonnelPhone, setNewPersonnelPhone] = useState("");

  const createPersonnelMutation = useMutation({
    mutationFn: (data: { name: string; role: string; phone?: string }) =>
      apiRequest("POST", "/api/personnel", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/personnel"] });
      setAddPersonnelOpen(false);
      setNewPersonnelName("");
      setNewPersonnelRole("Engineer");
      setNewPersonnelPhone("");
      toast({ title: "Personnel added" });
    },
  });

  const [progress, setProgress] = useState<ProgressEntry[]>([
    { entryKey: newEntryKey(), activity: "", side: "", chainageFrom: "", chainageTo: "", length: null, width: null, thickness: null, quantity: null, uom: "SQM", noSiteWork: false, noSiteWorkDescription: "", personnelIds: [], boqItemId: null, programmeBarId: null, earthworkArrangementId: null, quantitySource: "", quantitySourceNote: "", chainageOverrideReason: "", lengthOverrideReason: "", uomOverrideReason: "", executedBy: "", layerNo: null, isIncidental: false, incidentalDescription: "", reworkNoNewMaterial: false }
  ]);
  const isDraftDpr = (dpr as any)?.dprStatus === "draft" || draftSnapshotHydratedRef.current;

  // Batch 06B — chainage duplicate/overlap guard (same neutral shared helper
  // as Guided/Detailed entry, Progress Report and the server recheck). The
  // DPR being edited is excluded from the prior-progress comparison.
  const overlapCandidateRows: CandidateChainageRow[] = progress.map((p, i) => ({
    rowKey: i,
    boqItemId: p.boqItemId,
    side: p.side || null,
    fromKm: parseChainageKm(p.chainageFrom),
    toKm: parseChainageKm(p.chainageTo),
    chainageOverrideReason: p.chainageOverrideReason,
    label: p.activity,
    noSiteWork: p.noSiteWork,
    isIncidental: p.isIncidental,
    layerNo: p.layerNo,
  }));
  const { priors: overlapPriors } = useChainageOverlapContext(
    progress.map((p) => p.boqItemId).filter((bid): bid is number => bid != null),
    id,
  );
  // Submitted-version edits use the same persisted-claim exemption as the
  // server: equipment, remarks and quantity-only edits must not revive an old
  // chainage warning. A changed/new claim still receives the warning.
  const persistedOverlapRows: CandidateChainageRow[] = Array.isArray(dpr?.progress)
    ? dpr.progress.map((p: any, i: number) => ({
        rowKey: p.id ?? `persisted-${i}`,
        boqItemId: p.boqItemId != null ? Number(p.boqItemId) : null,
        side: p.side ?? null,
        fromKm: p.chainageFromKm != null ? Number(p.chainageFromKm) : parseChainageKm(p.chainageFrom),
        toKm: p.chainageToKm != null ? Number(p.chainageToKm) : parseChainageKm(p.chainageTo),
        chainageOverrideReason: p.chainageOverrideReason ?? null,
        label: p.activity ?? null,
        noSiteWork: !!p.noSiteWork,
        isIncidental: !!p.isIncidental,
        layerNo: p.layerNo != null && Number.isFinite(Number(p.layerNo)) ? Number(p.layerNo) : null,
      }))
    : [];
  // A draft has not made a submitted chainage claim yet. Its hydrated rows
  // must therefore remain actionable against prior submitted DPRs; applying
  // the submitted-version exemption here made the inline warning disappear
  // while the server's final-submit recheck still required its reason.
  const unchangedOverlapRowKeys = isDraftDpr
    ? new Set<string | number>()
    : unchangedChainageRowKeys(overlapCandidateRows, persistedOverlapRows);
  const overlapHits = useChainageOverlapHits(overlapCandidateRows, overlapPriors, unchangedOverlapRowKeys);

  const [equipment, setEquipment] = useState<EquipmentEntry[]>([
    { machine: "", vehicleNo: "", operator: "", task: "", entryType: "time_meter", startTime: "", endTime: "", openingReading: null, closingReading: null, diesel: null, openingDiesel: null, dieselBalanceInTank: null, dieselBalanceConfirmed: false, equipmentId: null, plantUsageId: null, dieselSource: "", fuelStation: "", billNumber: "", amountPaid: null, numberOfTrips: null, tripDistance: null, totalKm: null, waterQuantity: null, boqItemId: null, structureId: null, isNew: true, editCreationKey: newEntryKey() }
  ]);
  const equipmentRowsRef = useRef(equipment);
  equipmentRowsRef.current = equipment;
  // 06X-HF6: submitted DPRs can pre-date a later dispatch to the same
  // site/date. Reuse the Guided/Detailed open-today discovery contract.
  const { data: openUsages = [] } = useQuery<OpenUsageLike[]>({
    queryKey: ["/api/plant-module/equipment-usage/open-today", header.date, header.site],
    queryFn: async () => {
      if (!header.site) return [];
      let res: Response;
      try {
        res = await fetch(
          `/api/plant-module/equipment-usage/open-today?date=${encodeURIComponent(header.date)}&site=${encodeURIComponent(header.site)}`,
          { credentials: "include" },
        );
      } catch (error) {
        console.warn("SiteEdit: open-usage discovery network error:", error);
        toast({
          title: "Equipment linkage unavailable",
          description: "Could not check dispatched equipment. You can continue with manual equipment entry.",
          variant: "destructive",
        });
        return [];
      }
      if (!res.ok) {
        let serverMsg = "";
        try { serverMsg = (await res.json()).message ?? ""; } catch { /* ignore */ }
        console.warn(`SiteEdit: open-usage discovery failed (${res.status}): ${serverMsg}`);
        toast({
          title: "Equipment linkage unavailable",
          description: serverMsg || "Could not check dispatched equipment. You can continue with manual equipment entry.",
          variant: "destructive",
        });
        return [];
      }
      return res.json();
    },
    enabled: !!header.date && !!header.site,
  });
  const unlinkedDispatchedUsages = unlinkedOpenUsages(openUsages, equipment);
  const masterForUsage = (usage: OpenUsageLike) =>
    equipmentMaster?.find((item) => item.id === usage.equipmentId);

  // 06X-HF6 follow-up: old DPRs may already contain the dispatched machine.
  // Adopt unique canonical matches in place; never add a second row. If more
  // than one row matches, leave the dispatch pending for an explicit review.
  useEffect(() => {
    if (!openUsages.length) return;
    setEquipment((current) => {
      let next = current;
      for (const usage of openUsages) {
        const master = masterForUsage(usage);
        const match = resolveOpenUsageRowMatch(usage, next, master);
        if (match.kind !== "adopt") continue;
        if (next === current) next = [...current];
        next[match.rowIndex] = adoptOpenUsageIntoDprRow(next[match.rowIndex], usage, master);
      }
      return next;
    });
  }, [openUsages, equipmentMaster]);

  const useDispatchedUsage = (usage: OpenUsageLike) => {
    const master = masterForUsage(usage);
    const linkedBase = usageToDprEquipmentRow(usage, master);
    const linkedRow: EquipmentEntry = {
      ...linkedBase,
      dieselSource: linkedBase.dieselSource ?? "",
      boqItemId: null,
      structureId: null,
      isNew: true,
    };
    setEquipment((current) => {
      const match = resolveOpenUsageRowMatch(usage, current, master);
      if (match.kind === "already_linked" || match.kind === "ambiguous") return current;
      if (match.kind === "adopt") {
        const next = [...current];
        next[match.rowIndex] = adoptOpenUsageIntoDprRow(next[match.rowIndex], usage, master);
        return next;
      }
      if (current.length === 1 && !current[0].machine) return [linkedRow];
      return [...current, linkedRow];
    });
  };

  const [labour, setLabour] = useState<LabourEntry[]>([
    { category: "Skilled", gender: "Male", count: null, task: "", contractor: "", boqItemId: null, structureId: null, workerNames: [], editCreationKey: newLabourRowKey() }
  ]);

  const [materials, setMaterials] = useState<MaterialEntry[]>([]);
  useResourceSuggestions(progress, labour, setLabour);
  useResourceSuggestions(progress, materials, setMaterials, true);
  // Batch 04: consolidated submit-readiness panel (one dialog, not N toasts).
  const [readiness, setReadiness] = useState<DprReadinessResult | null>(null);

  const [sitePurchases, setSitePurchases] = useState<SitePurchaseEntry[]>([]);
  const [siteActivities, setSiteActivities] = useState<DprSiteActivity[]>([]);

  const [workType, setWorkType] = useState<"road" | "structure">("road");
  const [structureItems, setStructureItems] = useState<StructureItem[]>([
    { structureType: "Culvert", structureSubType: "Pipe Culvert", structureName: "", stage: "Excavation", itemOfWork: "Excavation", quantity: null, uom: "m³", remarks: "", boqItemId: null, dprConversionFactor: null, structureId: null }
  ]);
  const siteEditHasBoqReferences = useMemo(
    () => hasDprBoqReferences([progress, structureItems, equipment, labour, materials]),
    [progress, structureItems, equipment, labour, materials],
  );
  const siteEditBoqEvidenceIds = useMemo(
    () => collectDprBoqItemIds([progress, structureItems, equipment, labour, materials]),
    [progress, structureItems, equipment, labour, materials],
  );
  const siteEditHasMeaningfulNonBoqWork = useMemo(
    () => hasDprMeaningfulNonBoqWork([progress, structureItems, equipment, labour, materials, sitePurchases]),
    [progress, structureItems, equipment, labour, materials, sitePurchases],
  );
  const siteEditNullCataloguePreview = boqProjectPreference.resolved
    && boqProjectPreference.projectId === null
    && !siteEditHasBoqReferences
    && !siteEditHasMeaningfulNonBoqWork;
  useEffect(() => {
    setBoqCataloguePreviewEligible(
      boqCataloguePreviewReady
      && !siteEditHasBoqReferences
      && !siteEditHasMeaningfulNonBoqWork,
    );
  }, [
    boqCataloguePreviewReady,
    siteEditHasBoqReferences,
    siteEditHasMeaningfulNonBoqWork,
  ]);
  const siteEditBoqItemsForPicker = siteBoqItems.length > 0
    ? siteBoqItems
    : siteEditNullCataloguePreview || siteEditHasBoqReferences
      ? siteBoqCatalogueItems
      : [];
  useEffect(() => {
    if (dpr?.boqProjectId != null) {
      // A positive server pin supersedes any transient local recovery that
      // might have completed while the DPR query was still loading.
      evidenceRecoveredProjectRef.current = null;
      return;
    }
    if (!siteEditHasBoqReferences && evidenceRecoveredProjectRef.current != null) {
      const recoveredProjectId = evidenceRecoveredProjectRef.current;
      if (boqProjectPreference.projectId === recoveredProjectId) {
        setBoqProjectPreference({
          resolved: dpr != null && Object.prototype.hasOwnProperty.call(dpr, "boqProjectId"),
          projectId: null,
        });
      }
      evidenceRecoveredProjectRef.current = null;
      return;
    }
    // Positive saved pins remain authoritative. A null/omitted legacy pin is
    // recoverable only after the hook validates live item ownership.
    if (boqProjectPreference.projectId != null) return;
    requestEvidenceRecovery(siteEditBoqEvidenceIds);
  }, [
    dpr?.boqProjectId,
    boqProjectPreference.projectId,
    requestEvidenceRecovery,
    siteEditBoqEvidenceIds,
    siteEditHasBoqReferences,
  ]);
  useEffect(() => {
    if (
      !boqProjectsLoaded
      || siteBoqProjectId == null
      || !siteEditHasBoqReferences
      || evidenceProjectId == null
      || dpr?.boqProjectId != null
      || boqProjectPreference.resolved
    ) return;
    evidenceRecoveredProjectRef.current = siteBoqProjectId;
    setBoqProjectPreference({ resolved: true, projectId: siteBoqProjectId });
  }, [
    boqProjectsLoaded,
    siteBoqProjectId,
    evidenceProjectId,
    siteEditHasBoqReferences,
    boqProjectPreference.resolved,
    dpr,
  ]);

  useEffect(() => {
    if (!dpr || authUser?.id == null) return;
    // Submitted corrections retain mounted raw input across history refreshes,
    // pending submissions and administrative decisions.
    if (dpr.dprStatus === "submitted" && formInitializedForIdRef.current === id) return;
    // Do not silently advance a mounted draft's baseline on query refetch.
    // Its fields and tokens must describe the same snapshot the user reviewed.
    if (draftSnapshotHydratedRef.current && formInitializedRef.current) return;
    if (dpr.dprStatus === "draft") {
      draftSnapshotHydratedRef.current = true;
      draftWriteTokensRef.current = readDprWriteTokens(dpr);
    }

    // Compute and store the canonical server-side form state for dirty-checking
    const serverState = mapDprToFormState(dpr);
    const serverJson = JSON.stringify({
      ...serverState,
      ...(Object.prototype.hasOwnProperty.call(dpr, "boqProjectId")
        ? { boqProjectId: dpr.boqProjectId ?? null }
        : {}),
    });
    serverSnapshotRef.current = serverJson;

    // Older keys did not identify the user, so they are never restored.
    sessionStorage.removeItem(`dpr_draft_${id}`);
    if (dpr.dprStatus === "submitted") {
      // Submitted reports always use the server snapshot. Remove stale local
      // edits so they cannot blank or corrupt a later correction screen.
      removeDprLocalDrafts(sessionStorage, id);
    }

    // Only a saved server draft for this user can restore browser-local edits.
    const savedDraft = dpr.dprStatus === "draft" && DRAFT_KEY
      ? sessionStorage.getItem(DRAFT_KEY)
      : null;
    if (savedDraft && DRAFT_KEY) {
      const parsedDraft = parseDprLocalDraft(savedDraft);
      if (parsedDraft && canRestoreDprLocalDraft(dpr.dprStatus, parsedDraft)) {
        const { _writeTokens, ...draft } = parsedDraft as any;
        // Only restore the draft if it actually differs from the server state
        if (JSON.stringify(draft) !== serverJson) {
          // A restored local form must carry its own original server baseline,
          // never borrow newer tokens from today's GET.
          if (dpr.dprStatus === "draft") draftWriteTokensRef.current = readDprWriteTokens(_writeTokens);
          setHeader(draft.header || serverState.header);
          const hasDraftProject = Object.prototype.hasOwnProperty.call(draft, "boqProjectId");
          const draftProjectId = draft.boqProjectId;
          const validDraftProject = draftProjectId === null
            || (typeof draftProjectId === "number" && Number.isInteger(draftProjectId) && draftProjectId > 0);
          if (hasDraftProject && validDraftProject) {
            // A restored null is an explicit saved pin, not an instruction to
            // re-guess a project from the current site's project ordering.
            setBoqProjectPreference({ resolved: true, projectId: draftProjectId });
          } else {
            setBoqProjectPreference({ resolved: false, projectId: null });
          }
          if (draft.progress?.length) setProgress(
            (draft.progress as any[]).map((p: any) => ({
              ...p,
              noSiteWorkDescription: p.noSiteWorkDescription ?? "",
              isIncidental: p.isIncidental ?? false,
              reworkNoNewMaterial: p.reworkNoNewMaterial ?? false,
              incidentalDescription: p.incidentalDescription ?? "",
              ...normalizeExcavationMaterialOutcome(p.quantity, p.materialOutcome, p.reusableQty),
            })),
          );
          if (draft.equipment?.length) setEquipment((draft.equipment as EquipmentEntry[]).map(({ isNew: _isNew, editCreationKey: _key, ...row }) =>
            ({ ...row, ...(row.persistedId == null ? { editCreationKey: newEntryKey() } : {}) })));
          if (draft.labour?.length) setLabour(draft.labour);
          setMaterials(draft.materials || []);
          setSitePurchases(draft.sitePurchases || []);
          setSiteActivities(draft.siteActivities || []);
          if (draft.workType) setWorkType(draft.workType);
          if (draft.structureItems?.length) setStructureItems(draft.structureItems);
          setDraftRestored(true);
          formInitializedRef.current = true;
          formInitializedForIdRef.current = id;
           setBoqCataloguePreviewReady(true);
          return;
        }
        // Draft matches server — treat as stale, remove it
        sessionStorage.removeItem(DRAFT_KEY);
      } else {
        // Empty or malformed drafts are not useful recovery data. Discard them
        // quietly and hydrate the saved server state instead.
        sessionStorage.removeItem(DRAFT_KEY);
      }
    }

    const { header: h, workType: wt, structureItems: si, progress: prog, equipment: eq, labour: lab, materials: mat, sitePurchases: sp } = serverState;
    setHeader(h);
    setWorkType(wt);
    setStructureItems(si);
    setProgress(prog);
    setEquipment(eq);
    setLabour(lab);
    setMaterials(mat);
    setSitePurchases(sp);
    setSiteActivities(serverState.siteActivities);
    formInitializedRef.current = true;
    formInitializedForIdRef.current = id;
    setBoqCataloguePreviewReady(true);
  }, [dpr, id, DRAFT_KEY, authUser?.id]);

  // Auto-save draft to sessionStorage whenever form state changes (only after initial load,
  // and only when the state actually differs from what the server provided — prevents stale drafts)
  useEffect(() => {
    if (!formInitializedRef.current) return;
    if (!DRAFT_KEY || authUser?.id == null) return;
    if (dpr && dpr.dprStatus !== "draft") {
      removeDprLocalDrafts(sessionStorage, id);
      return;
    }
    // Keep project recovery context alongside row edits. In particular, a
    // pending positive target must survive reload without being mistaken for
    // a confirmed server project; this prevents restoring linked rows with an
    // unrelated/null project pin.
    const savedDprHasProject = dpr != null
      && Object.prototype.hasOwnProperty.call(dpr, "boqProjectId");
    const liveRecoveredProjectId = siteEditHasBoqReferences
      && siteBoqProjectId != null
      && dpr?.boqProjectId == null
      && boqProjectPreference.projectId == null
      ? siteBoqProjectId
      : undefined;
    const recoveryRevokedBeforeEffect = !siteEditHasBoqReferences
      && evidenceRecoveredProjectRef.current != null;
    const draftProjectId = recoveryRevokedBeforeEffect
      ? (savedDprHasProject ? dpr.boqProjectId ?? null : undefined)
      : boqProjectPreference.resolved
        ? boqProjectPreference.projectId
        : liveRecoveredProjectId
          ?? (savedDprHasProject
            ? dpr.boqProjectId ?? null
            : undefined);
    const draft = {
      header,
      workType,
      structureItems,
      progress,
      equipment: equipment.map(({ isNew: _isNew, editCreationKey: _editCreationKey, ...row }) => row),
      labour,
      materials,
      sitePurchases,
      siteActivities,
      ...(draftProjectId !== undefined ? { boqProjectId: draftProjectId } : {}),
    };
    const draftJson = JSON.stringify(draft);
    if (draftJson === serverSnapshotRef.current) {
      // Form matches server state — no real edits, remove any stale draft
      sessionStorage.removeItem(DRAFT_KEY);
      return;
    }
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, _writeTokens: draftWriteTokensRef.current }));
  }, [
    dpr,
    id,
    DRAFT_KEY,
    authUser?.id,
    header,
    workType,
    structureItems,
    progress,
    equipment,
    labour,
    materials,
    sitePurchases,
    siteActivities,
    boqProjectPreference.resolved,
    boqProjectPreference.projectId,
  ]);

  // Batch 06V: ?progressEntryId= deep-link — scroll to and briefly highlight
  // the named row after the form is loaded (identified by DB id or entryKey).
  const [highlightedEntry, setHighlightedEntry] = useState<string | null>(null);
  const [expandedActivities, setExpandedActivities] = useState<string[]>([]);
  const [receiptReveal, setReceiptReveal] = useState<string[]>([]);
  const [incidentalConfirm, setIncidentalConfirm] = useState<{ idx: number; qty: number | null; uom: string } | null>(null);
  const overlapIntentAppliedRef = useRef(false);
  useEffect(() => {
    if (!_progressEntryId || !formInitializedRef.current) return;
    // Find by entryKey first, then fall back to a DB id match (stored as entryKey)
    const idx = progress.findIndex(
      (p) => p.entryKey === _progressEntryId || String(p.persistedId ?? "") === _progressEntryId,
    );
    if (idx < 0) return;
    const key = progress[idx].entryKey;
    setHighlightedEntry(key);
    setTimeout(() => {
      const el = document.querySelector(`[data-entry-key="${key}"]`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 300);
    const timer = setTimeout(() => setHighlightedEntry(null), 3000);
    if (!overlapIntentAppliedRef.current) {
      overlapIntentAppliedRef.current = true;
      const incidentalIntent = _searchParams.get("isIncidental") === "1";
      const reasonIntent = _searchParams.get("reason");
      if (incidentalIntent && !progress[idx].isIncidental) {
        setIncidentalConfirm({
          idx,
          qty: progress[idx].quantity ?? calculateQuantity(progress[idx]),
          uom: progress[idx].uom,
        });
      } else if (reasonIntent) {
        setProgress((prev) => prev.map((p, i) => i === idx ? { ...p, chainageOverrideReason: reasonIntent } : p));
        toast({ title: "Overlap reason added", description: "Review the activity, then save the DPR to record it." });
      }
    }
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [_progressEntryId, formInitializedRef.current, progress.length]);

  // 06X: generic row deep-link used when Guided DPR exposes a preserved
  // material row that must be corrected in the Detailed editor.
  useEffect(() => {
    if (!formInitializedRef.current) return;
    if (!["activities", "equipment", "labour", "materials"].includes(_rowSection ?? "")) return;
    if (!Number.isInteger(_rowIndex) || _rowIndex < 0) return;
    const timer = setTimeout(() => {
      scrollAndHighlightRow({
        section: _rowSection!,
        rowIndex: _rowIndex,
        rowKey: null,
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [_rowSection, _rowIndex, progress.length, equipment.length, labour.length, materials.length]);

  // Batch 06C §22: per-activity photos while editing — existing attached
  // photos count toward the 3-per-activity cap; newly staged files are
  // uploaded (with progressEntryKey) against whichever DPR id the save
  // produces (new version id, or the draft id itself).
  const { uploadFile, isUploading: isUploadingActivity } = useUpload();
  const uploadSiteActivityAttachment = async (index: number, file: File) => {
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (file.size > 15 * 1024 * 1024) {
      toast({ title: "File too large", description: `${file.name} exceeds 15 MB.`, variant: "destructive" });
      return;
    }
    if (!file.type.startsWith("image/") && !isPdf) {
      toast({ title: "Unsupported file", description: "Choose an image or PDF file.", variant: "destructive" });
      return;
    }
    setSiteActivities(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, file } : row));
    const uploaded = await uploadFile(file);
    if (!uploaded) {
      setSiteActivities(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, file: undefined } : row));
      toast({ title: "Upload failed", description: "The activity was not saved. Try the attachment again.", variant: "destructive" });
      return;
    }
    setSiteActivities(current => current.map((row, rowIndex) => rowIndex === index ? {
      ...row,
      file: undefined,
      attachment: {
        fileName: file.name,
        objectPath: uploaded.objectPath,
        mimeType: file.type || (isPdf ? "application/pdf" : undefined),
        fileSize: file.size,
      },
      fileName: file.name,
      objectPath: uploaded.objectPath,
      mimeType: file.type || (isPdf ? "application/pdf" : undefined),
      fileSize: file.size,
    } : row));
  };
  const prepareBreakdownAttachments = async (rows: EquipmentEntry[]) => Promise.all(rows.map(async (row) => ({
    ...row,
    breakdowns: await Promise.all((row.breakdowns ?? []).map(async (breakdown) => {
      if (!breakdown.file || breakdown.attachment) return breakdown;
      const uploaded = await uploadFile(breakdown.file);
      if (!uploaded) throw new Error(`Failed to upload breakdown attachment: ${breakdown.file.name}`);
      const attachment = {
        fileName: breakdown.file.name, objectPath: uploaded.objectPath,
        mimeType: breakdown.file.type || "application/octet-stream", fileSize: breakdown.file.size,
      };
      setEquipment(current => current.map(item => ({
        ...item, breakdowns: (item.breakdowns ?? []).map(candidate =>
          candidate.clientKey === breakdown.clientKey ? { ...candidate, attachment, file: undefined } : candidate),
      })));
      return { ...breakdown, attachment, file: undefined };
    })),
  })));
  const { data: existingAttachments = [] } = useQuery<Array<{ id: number; fileName: string; objectPath: string; progressEntryKey?: string | null }>>({
    queryKey: ["/api/attachments", "dpr_progress", id],
    queryFn: async () => {
      const res = await fetch(`/api/attachments?moduleType=dpr_progress&linkedRecordId=${id}`, { credentials: "include" });
      return res.ok ? res.json() : [];
    },
    enabled: id != null,
  });
  const [entryPhotos, setEntryPhotos] = useState<Record<string, File[]>>({});
  const entryPhotoTargetRef = useRef<string | null>(null);
  const entryCameraInputRef = useRef<HTMLInputElement>(null);
  const entryGalleryInputRef = useRef<HTMLInputElement>(null);
  const entryFileInputRef = useRef<HTMLInputElement>(null);
  const addEntryPhotos = (files: FileList | null) => {
    const key = entryPhotoTargetRef.current;
    if (!key || !files || files.length === 0) return;
    const MAX_FILE_SIZE = 15 * 1024 * 1024;
    const valid = Array.from(files).filter((f) => {
      if (f.size > MAX_FILE_SIZE) { toast({ title: "File too large", description: `${f.name} exceeds 15MB.`, variant: "destructive" }); return false; }
      if (!f.type.startsWith("image/")) { toast({ title: "Unsupported file", description: `${f.name} must be an image.`, variant: "destructive" }); return false; }
      return true;
    });
    if (valid.length === 0) return;
    const capacity = activityPhotoCapacity(countEntryAttachments(existingAttachments, key), (entryPhotos[key] ?? []).length);
    if (capacity <= 0) {
      toast({ title: "Photo limit reached", description: `Maximum ${MAX_ACTIVITY_PHOTOS} photos per activity.`, variant: "destructive" });
      return;
    }
    if (valid.length > capacity) {
      toast({ title: "Some photos not added", description: `Only ${capacity} more allowed — maximum ${MAX_ACTIVITY_PHOTOS} photos per activity.`, variant: "destructive" });
    }
    setEntryPhotos((prev) => ({ ...prev, [key]: [...(prev[key] ?? []), ...valid.slice(0, capacity)] }));
  };
  const removeEntryPhoto = (key: string, pIdx: number) =>
    setEntryPhotos((prev) => ({ ...prev, [key]: (prev[key] ?? []).filter((_, i) => i !== pIdx) }));
  // Batch 06D: report failures so explicit Save Draft can keep failed files
  // staged instead of navigating away and silently dropping them.
  const uploadEntryPhotos = async (targetDprId: number): Promise<{ failedByEntry: Record<string, File[]>; failedCount: number }> => {
    const failedByEntry: Record<string, File[]> = {};
    let failedCount = 0;
    const markFailed = (key: string, file: File) => {
      (failedByEntry[key] ??= []).push(file);
      failedCount += 1;
    };
    for (const [key, files] of Object.entries(entryPhotos)) {
      for (const file of files) {
        const uploadResponse = await uploadFile(file);
        if (!uploadResponse) { markFailed(key, file); continue; }
        try {
          await apiRequest("POST", "/api/attachments", {
            moduleType: "dpr_progress",
            linkedRecordId: targetDprId,
            siteId: null,
            boqProjectId: null,
            fileName: file.name,
            objectPath: uploadResponse.objectPath,
            mimeType: file.type || "application/octet-stream",
            fileSize: file.size,
            progressEntryKey: key,
          });
        } catch {
          toast({ title: "Some photos failed to attach", description: file.name, variant: "destructive" });
          markFailed(key, file);
        }
      }
    }
    queryClient.invalidateQueries({ queryKey: ["/api/attachments", "dpr_progress", targetDprId] });
    return { failedByEntry, failedCount };
  };

  const updateMutation = useMutation({
    mutationFn: async (data: any) => {
      // Create a new version instead of overwriting original
      // Send client's local timestamp for accurate time display
      const clientTimestamp = format(new Date(), "yyyy-MM-dd HH:mm:ss");
      
      const response = await apiRequest("POST", `/api/dprs/${id}/version`, { 
        pin: effectivePin, 
        editedBy: effectiveRole,
        data: { ...data, equipment: await prepareBreakdownAttachments(data.equipment ?? []) },
        clientTimestamp,
      });
      return response.json();
    },
    onSuccess: async (newVersion) => {
      // Clear credentials after successful save
      clearCredentials();
      // Batch 06C §22: attachments were carried to the new version server-side;
      // newly staged per-activity photos upload against the new version's id.
      if (Object.values(entryPhotos).some((f) => f.length > 0)) {
        await uploadEntryPhotos(newVersion.id);
      }
      await refreshDprDerivedQueries(queryClient);
      toast({
        title: "New Version Created",
        description: "Your edited version has been saved successfully.",
      });
      // Redirect to the new version's report
      setLocation(withReturnTo(`/site/report/${newVersion.id}`, _validatedReturnTo));
    },
    onError: (error: any) => {
      const shortage = parseInsufficientPlantStock(error);
      if (shortage) { setDieselShortage(shortage); return; }
      // Batch 06V: normalised DPR error
      const dprErr = parseDprError(error);
      toast({ title: dprErr.title, description: dprErr.lines.join("\n") || undefined, variant: "destructive" });
      // Instruction 06X: scroll+highlight the exact row from DPR_NOT_READY.
      const target = extractNotReadyRowTarget(error);
      scrollAndHighlightRow(target);
    },
  });

  // Ordinary editors use the physical chainage span. DPR verifiers may
  // retain an explicit physical length override; invalid/incomplete
  // chainage still deliberately produces no derived length.
  const getEffectiveLength = (entry: ProgressEntry): number | null =>
    canOverrideGeometry && entry.length != null
      ? entry.length
      : calculateLengthFromChainage(entry.chainageFrom, entry.chainageTo);

  const changeChainage = (idx: number, field: "chainageFrom" | "chainageTo", value: string) => {
    const updated = [...progress];
    const entry = updated[idx];
    entry[field] = value;
    entry.length = calculateLengthFromChainage(entry.chainageFrom, entry.chainageTo);
    applyCalc(entry);
    setProgress(updated);
  };

  // Geometry quantity via the SAME shared BOQ-profile-aware formula used by
  // SiteEntry, Guided and the server (calculateDprQuantity) — a manual-
  // measurement BOQ item (MT/NOS/LS) never produces a "calculated" quantity.
  const entryBoqItem = (entry: ProgressEntry) =>
    entry.boqItemId != null
      ? (siteEditBoqItemsForPicker.find(i => i.id === entry.boqItemId) as any) ?? null
      : null;

  const progressUom = (entry: ProgressEntry): string =>
    canOverrideGeometry && entry.uom?.trim()
      ? entry.uom
      : entryBoqItem(entry)
      ? resolveBoqUomProfile(entryBoqItem(entry)).uom
      : (deriveDprUom(getEffectiveLength(entry), entry.width, entry.thickness) ?? entry.uom);

  const calculateQuantity = (entry: ProgressEntry): number | null => {
    const length = getEffectiveLength(entry);
    const boqItem = entryBoqItem(entry);
    const geo = calculateDprQuantity(length, entry.width, entry.thickness, boqItem);
    if (geo != null) {
      if (!canOverrideGeometry) {
        entry.uom = boqItem
          ? resolveBoqUomProfile(boqItem).uom
          : (deriveDprUom(length, entry.width, entry.thickness) ?? entry.uom);
      }
      return geo;
    }
    return entry.quantity ?? null;
  };

  // Set source = "calculated" at the moment the geometry calc runs (same
  // mechanism as SiteEntry — a geometry-derived qty must never look manual).
  const applyCalc = (entry: ProgressEntry) => {
    const length = getEffectiveLength(entry);
    const boqItem = entryBoqItem(entry);
    const geo = calculateDprQuantity(length, entry.width, entry.thickness, boqItem);
    if (geo != null) {
      if (!canOverrideGeometry) {
        entry.uom = boqItem
          ? resolveBoqUomProfile(boqItem).uom
          : (deriveDprUom(length, entry.width, entry.thickness) ?? entry.uom);
      }
      entry.quantity = geo;
      entry.quantitySource = "calculated";
      entry.quantitySourceNote = "";
    } else if (entry.quantitySource === "calculated") {
      // Calculated quantities must never survive invalid/incomplete geometry.
      // Approved manual overrides carry a non-calculated source and are kept.
      entry.quantity = null;
      entry.quantitySource = "";
      entry.quantitySourceNote = "";
    }
    Object.assign(
      entry,
      normalizeExcavationMaterialOutcome(entry.quantity, entry.materialOutcome, entry.reusableQty),
    );
  };

  const getTotalDiesel = (): number => {
    return equipment.reduce((sum, e) => sum + (e.diesel || 0), 0);
  };

  const dieselTankValidationError = (): string | null => {
    for (let index = 0; index < equipment.length; index += 1) {
      const row = equipment[index];
      const label = row.machine?.trim() || `Equipment row ${index + 1}`;
      const error = validateDieselTankBalance(row, label);
      if (error) return error;
    }
    return null;
  };

  const validateDieselBeforeSave = (): boolean => {
    const error = dieselTankValidationError();
    if (!error) return true;
    toast({
      title: "Diesel tank balance required",
      description: error,
      variant: "destructive",
    });
    return false;
  };

  const addRow = (section: 'progress' | 'equipment' | 'labour') => {
    if (section === 'progress') {
      setProgress([...progress, { entryKey: newEntryKey(), activity: "", side: "", chainageFrom: "", chainageTo: "", length: null, width: null, thickness: null, quantity: null, uom: "SQM", noSiteWork: false, noSiteWorkDescription: "", personnelIds: [], boqItemId: null, programmeBarId: null, earthworkArrangementId: null, quantitySource: "", quantitySourceNote: "", chainageOverrideReason: "", lengthOverrideReason: "", uomOverrideReason: "", executedBy: "", layerNo: null, isIncidental: false, incidentalDescription: "", reworkNoNewMaterial: false }]);
    } else if (section === 'equipment') {
      // 06Q: rows added during the edit session are flagged isNew — they get
      // opening-reading continuity when equipment is selected.
      setEquipment([...equipment, newResourceRow({ machine: "", vehicleNo: "", operator: "", task: "", entryType: "time_meter", startTime: "", endTime: "", openingReading: null, closingReading: null, diesel: null, openingDiesel: null, dieselBalanceInTank: null, dieselBalanceConfirmed: false, equipmentId: null, plantUsageId: null, dieselSource: "", fuelStation: "", billNumber: "", amountPaid: null, numberOfTrips: null, tripDistance: null, totalKm: null, waterQuantity: null, boqItemId: null, structureId: null, isNew: true, editCreationKey: newEntryKey() })]);
    } else if (section === 'labour') {
      setLabour([...labour, newResourceRow({ category: "Skilled", gender: "Male", count: null, task: "", contractor: "", boqItemId: null, structureId: null, workerNames: [], editCreationKey: newLabourRowKey() })]);
    }
  };

  const removeRow = (section: 'progress' | 'equipment' | 'labour', index: number, expectedEquipmentIdentity?: string) => {
    if (section === 'progress' && progress.length > 1) {
      setProgress(progress.filter((_, i) => i !== index));
    } else if (section === 'equipment' && equipmentRowsRef.current.length > 1
      && expectedEquipmentIdentity != null && equipmentEditIdentity(equipmentRowsRef.current[index]) === expectedEquipmentIdentity) {
      setEquipment(rows => rows.length > 1 && equipmentEditIdentity(rows[index]) === expectedEquipmentIdentity
        ? rows.filter((_, i) => i !== index) : rows);
    } else if (section === 'labour' && labour.length > 1) {
      setLabour(labour.filter((_, i) => i !== index));
    }
  };

  const addSitePurchase = () => {
    setSitePurchases([...sitePurchases, { itemDescription: "", vendor: "", billNo: "", amount: null, quantity: null, uom: "" }]);
  };
  const removeSitePurchase = (index: number) => {
    setSitePurchases(sitePurchases.filter((_, i) => i !== index));
  };
  const updateSitePurchase = (index: number, field: keyof SitePurchaseEntry, value: any) => {
    const updated = [...sitePurchases];
    (updated[index] as any)[field] = value;
    setSitePurchases(updated);
  };

  const addMaterial = () => {
    setMaterials([...materials, newResourceRow({ type: "Received", material: "", quantity: null, uom: "", vehicleNumber: "", supplier: "", location: "", receiptNumber: "", boqItemId: null, structureId: null })]);
  };
  const removeMaterial = (index: number) => {
    setMaterials(materials.filter((_, i) => i !== index));
  };
  const updateMaterial = (index: number, field: keyof MaterialEntry, value: any) => {
    const updated = [...materials];
    (updated[index] as any)[field] = value;
    setMaterials(updated);
  };

  const isDraftMode = isDraftDpr;

  // Classic → Guided is only offered when the draft carries nothing the
  // Guided screen can't represent — otherwise a later Guided save would
  // silently drop materials/site purchases/meter readings/etc.
  const guidedCompatible = useMemo(() => {
    const d = dpr as any;
    if (!d) return false;
    if (d.materials?.length || d.sitePurchases?.length || d.structureItems?.length) return false;
    for (const p of d.progress ?? []) {
      if (p.noSiteWork) return false;
      if (p.personnelIds?.length) return false;
      if (p.length != null) return false;
    }
    for (const e of d.equipment ?? []) {
      if (!e.machine) continue;
      if (e.startTime || e.endTime || e.openingReading != null || e.closingReading != null || e.diesel != null ||
          e.numberOfTrips != null || e.totalKm != null || e.waterQuantity != null || e.amountPaid != null) return false;
    }
    for (const l of d.labour ?? []) {
      if (l.boqItemId != null || l.structureId != null) return false;
    }
    return true;
  }, [dpr]);

  const isEditFormComplete = (): boolean => {
    for (const p of progress) {
      if (p.chainageFrom && !p.chainageTo) return false;
    }
    for (const e of equipment) {
      if (!e.machine) continue;
      if (equipmentStatusRequiresReason(e.usageStatus, true) && !e.usageStatusReason?.trim()) return false;
      if (e.openingReading !== null && e.closingReading === null) return false;
      if (e.startTime && !e.endTime) return false;
    }
    return true;
  };

  const savedDprBoqProjectId = dpr && Object.prototype.hasOwnProperty.call(dpr, "boqProjectId")
    ? dpr.boqProjectId
    : undefined;

  const labourSubmissionRef = useRef(new WeakMap<object, LabourEntry[]>());
  const buildPayload = () => {
    const payload = ({
    ...header,
    // Preserve the server link while the site/project request is loading or
    // has failed. This is the previous contract with a saved-DPR fallback:
    // boqProjectId: siteBoqProjectId ?? dpr?.boqProjectId ?? undefined
    boqProjectId: !siteEditHasBoqReferences && evidenceRecoveredProjectRef.current != null
      ? (savedDprBoqProjectId ?? null)
      : siteBoqProjectId ?? savedDprBoqProjectId,
    workType,
    structureItems: workType === "structure" ? structureItems.filter(s => s.itemOfWork) : [],
    progress: workType === "road" ? progress.filter(p => p.activity).map(p => {
      // Keep the persisted row id as a server-validated fallback when legacy
      // progress rows have no stable entryKey. It is never inserted as a DB
      // column, but lets versioning retain review/scope facts safely.
      const { allocations: _allocations, ...persisted } = p;
      if (p.noSiteWork) {
        return normalizeSiteEditProgressPayload({
          ...persisted,
          side: "", chainageFrom: "", chainageTo: "",
          length: null, width: null, thickness: null, quantity: null,
          chainageFromKm: null, chainageToKm: null,
          quantitySource: null, quantitySourceNote: null,
          chainageOverrideReason: null, lengthOverrideReason: null, uomOverrideReason: null, executedBy: null,
          isIncidental: false, incidentalDescription: null, reworkNoNewMaterial: false,
        });
      }
      const effectiveLength = canOverrideGeometry
        ? getEffectiveLength(p)
        : calculateLengthFromChainage(p.chainageFrom, p.chainageTo);
      const effectiveQuantity = p.quantity ?? calculateQuantity(p);
      return normalizeSiteEditProgressPayload({
        ...persisted,
        length: effectiveLength,
        quantity: effectiveQuantity,
        uom: progressUom(p),
        // 030A: numeric chainage (Km) alongside the display text
        chainageFromKm: parseChainageKm(p.chainageFrom),
        chainageToKm: parseChainageKm(p.chainageTo),
        quantitySource: p.quantitySource || null,
        quantitySourceNote: p.quantitySourceNote?.trim() || null,
        chainageOverrideReason: p.chainageOverrideReason || null,
        lengthOverrideReason: p.lengthOverrideReason?.trim() || null,
        uomOverrideReason: p.uomOverrideReason?.trim() || null,
        executedBy: p.executedBy || null,
        // Batch 06V: incidental fields
        isIncidental: p.isIncidental,
        incidentalDescription: p.isIncidental ? (p.incidentalDescription?.trim() || null) : null,
        reworkNoNewMaterial: p.isIncidental ? p.reworkNoNewMaterial : false,
        ...normalizeExcavationMaterialOutcome(effectiveQuantity, p.materialOutcome, p.reusableQty),
      });
    }) : [],
    cutFillConsumptions: flattenCutFillConsumptions(progress),
    equipment: meaningfulEquipmentRows(
      equipment.map(contractorDieselTankFieldsCleared),
    ).map(eq => {
      // 06Q: isNew is client-session state only — never sent to the server.
      const {
        isNew: _isNew,
        editCreationKey: _editCreationKey,
        workAssignmentEdited,
        activitySegments,
        activityAllocations,
        ...rest
      } = eq;
      const preview = computeEquipmentUsage(
        activeEquipment.find((item) => item.id === eq.equipmentId) ??
          (eq.dieselNorm != null ? { consumptionNorm: eq.dieselNorm } : null),
        eq,
      );
      return normalizeSiteEditEquipmentPayload({
        ...rest,
        ...(workAssignmentEdited || eq.persistedId == null
          ? { activitySegments, activityAllocations }
          : {}),
        totalKm: preview.totalKm ?? (eq.entryType === "trip_based" && eq.numberOfTrips && eq.tripDistance
          ? Number(eq.numberOfTrips) * Number(eq.tripDistance) * 2 : eq.totalKm || null),
        hoursWorked: preview.hoursWorked,
        expectedDiesel: preview.expectedDiesel,
        dieselNorm: preview.efficiencyValue ?? eq.dieselNorm ?? null,
      });
    }),
    labour: labour.filter(row => row.persistedId != null || isFilledLabourRow(row)).map(prepareLabourWorkerRow),
    materials: materials.filter(m => m.material).map(m => ({
      type: m.type, material: m.material, quantity: m.quantity, uom: m.uom,
      vehicleNumber: m.vehicleNumber || undefined, supplier: m.supplier || undefined,
      location: m.location || undefined, receiptNumber: m.receiptNumber || undefined,
      boqItemId: m.boqItemId ?? null, resourceScope: m.resourceScope ?? null, structureId: m.structureId ?? null,
    })),
    sitePurchases: sitePurchases.filter(sp => sp.itemDescription),
    siteActivities: siteActivities.map((activity, index) => {
      const { id: _id, staffNames: _staffNames, staff: _staff, file: _file, ...row } = activity as any;
      return {
        ...row,
        persistedId: activity.persistedId ?? (typeof activity.id === "number" ? activity.id : undefined),
        sortOrder: index,
        chainageFrom: parseDprChainageKm(activity.chainageFrom),
        chainageTo: parseDprChainageKm(activity.chainageTo),
        resultValue: activity.resultValue == null || activity.resultValue === "" ? null : String(activity.resultValue),
        requiredValue: activity.requiredValue == null || activity.requiredValue === "" ? null : String(activity.requiredValue),
        personnelIds: activity.personnelIds ?? [],
      };
    }),
    });
    labourSubmissionRef.current.set(payload, labour.filter(row => row.persistedId != null || isFilledLabourRow(row)));
    return payload;
  };

  const adoptPersistedDraft = (data: any, sentLabour?: LabourEntry[]) => {
    draftWriteTokensRef.current = readDprWriteTokens(data);
    const state = mapDprToFormState(data);
    setHeader(state.header);
    setWorkType(state.workType);
    setStructureItems(state.structureItems);
    setProgress(state.progress);
    setEquipment(state.equipment);
    if (sentLabour) setLabour(current => adoptLabourRowIds(current, sentLabour, data.labour ?? []));
    else setLabour(state.labour);
    setMaterials(state.materials);
    setSitePurchases(state.sitePurchases);
    setSiteActivities(state.siteActivities);
    setBoqProjectPreference({ resolved: true, projectId: data.boqProjectId ?? null });
    serverSnapshotRef.current = JSON.stringify({ ...state, boqProjectId: data.boqProjectId ?? null });
    setDraftRestored(false);
  };

  const draftSaveMutation = useMutation({
    mutationFn: async (payload: any) => {
      if (isUploadingActivity) throw new Error("Wait for the site activity attachment to finish uploading before saving.");
      const response = await apiRequest("PATCH", `/api/dprs/${id}/draft`, {
        ...payload, ...requireDprWriteTokens(draftWriteTokensRef.current), equipment: await prepareBreakdownAttachments(payload.equipment),
      });
      return response.json();
    },
    onSuccess: async (data, payload) => {
      adoptPersistedDraft(data, labourSubmissionRef.current.get(payload));
      removeDprLocalDrafts(sessionStorage, id);
      // Batch 06C §22: draft saves keep the same DPR id — upload staged
      // per-activity photos now so they survive close/reopen.
      let failedPhotoCount = 0;
      if (Object.values(entryPhotos).some((f) => f.length > 0)) {
        const { failedByEntry, failedCount } = await uploadEntryPhotos(id as number);
        // Keep only failed files staged so a retry never double-uploads.
        setEntryPhotos(failedByEntry);
        failedPhotoCount = failedCount;
      }
      await refreshDprDerivedQueries(queryClient);
      // Batch 06D: never exit while failed photos remain staged — leaving
      // would unmount and silently lose them. Retrying Save Progress here is
      // safe (PATCHes the same draft id).
      if (failedPhotoCount > 0) {
        toast({
          title: "Draft saved — photos need retry",
          description: `${failedPhotoCount} photo${failedPhotoCount !== 1 ? "s" : ""} failed to upload and ${failedPhotoCount !== 1 ? "are" : "is"} still attached here. Save again to retry.`,
          variant: "destructive",
        });
        return;
      }
      toast({ title: "Draft Saved", description: "You can complete today's DPR later from Field Home." });
      // Batch 06D §5: explicit Save Draft exits to the originating context
      // (returnTo when provided, otherwise Field Home), same expectation as
      // the Guided wizard. Navigation happens only after the server save.
      {
        setLocation(resolveReturnTo(
          typeof window !== "undefined" ? window.location.search : "",
          DPR_REGISTER_PATH,
        ));
      }
    },
    onError: (error: any) => {
      const shortage = parseInsufficientPlantStock(error);
      if (shortage) { setDieselShortage(shortage); return; }
      const dprErr = parseDprError(error);
      toast({ title: dprErr.title, description: dprErr.lines.join("\n") || undefined, variant: "destructive" });
      // Instruction 06X: scroll+highlight the exact row from DPR_NOT_READY.
      const target = extractNotReadyRowTarget(error);
      scrollAndHighlightRow(target);
    },
  });

  const submitDraftMutation = useMutation({
    mutationFn: async (payload: any) => {
      if (isUploadingActivity) throw new Error("Wait for the site activity attachment to finish uploading before submitting.");
      const clientTimestamp = format(new Date(), "yyyy-MM-dd HH:mm:ss");
      const saved = await apiRequest("PATCH", `/api/dprs/${id}/draft`, {
        ...payload, ...requireDprWriteTokens(draftWriteTokensRef.current),
        equipment: await prepareBreakdownAttachments(payload.equipment),
      });
      adoptPersistedDraft(await saved.json(), labourSubmissionRef.current.get(payload));
      const response = await apiRequest("POST", `/api/dprs/${id}/submit`, {
        ...requireDprWriteTokens(draftWriteTokensRef.current), clientTimestamp,
      });
      return response.json();
    },
    onSuccess: async (data) => {
      removeDprLocalDrafts(sessionStorage, id);
      // Batch 06C §22: upload any still-staged per-activity photos against
      // the submitted DPR's id before navigating away.
      if (Object.values(entryPhotos).some((f) => f.length > 0)) {
        await uploadEntryPhotos(data.id);
      }
      await refreshDprDerivedQueries(queryClient);
      toast({ title: `DPR #${data.id} submitted` });
      setLocation(withDprFocus(resolveDprCompletionReturnTo(
        typeof window !== "undefined" ? window.location.search : "",
        DPR_REGISTER_PATH,
      ), Number(data.id)));
    },
    onError: (error: any) => {
      const shortage = parseInsufficientPlantStock(error);
      if (shortage) { setDieselShortage(shortage); return; }
      const dprErr = parseDprError(error);
      toast({ title: dprErr.title, description: dprErr.lines.join("\n") || undefined, variant: "destructive" });
      // Instruction 06X: scroll+highlight the exact row from DPR_NOT_READY.
      const target = extractNotReadyRowTarget(error);
      scrollAndHighlightRow(target);
    },
  });

  const handleDraftSave = () => {
    if (isUploadingActivity) {
      toast({ title: "Wait for the activity attachment to finish uploading", variant: "destructive" });
      return;
    }
    if (equipment.some((row) => Number(row.diesel || 0) > 0 && !row.dieselSource)) {
      toast({ title: "Select diesel source for every equipment row with positive diesel", variant: "destructive" });
      return;
    }
    if (!validateDieselBeforeSave()) return;
    if (!header.date || !header.site || !header.engineer) {
      toast({ title: "Missing Fields", description: "Please fill in date, site name, and engineer name.", variant: "destructive" });
      return;
    }
    const payload = buildPayload();
    draftSaveMutation.mutate(payload);
  };

  const validateCutFillForFinal = () => {
    const issues = validateCutFillForm(progress as any, siteBoqItems, dateEffectiveCutFillArrangements, [], true);
    if (issues.length === 0) return true;
    toast({ title: "Cut / fill reconciliation needed", description: issues[0], variant: "destructive" });
    return false;
  };

  const handleSubmitDraft = () => {
    if (isUploadingActivity) {
      toast({ title: "Wait for the activity attachment to finish uploading", variant: "destructive" });
      return;
    }
    if (equipment.some((row) => Number(row.diesel || 0) > 0 && !row.dieselSource)) {
      toast({ title: "Select diesel source for every equipment row with positive diesel", variant: "destructive" });
      return;
    }
    if (!validateDieselBeforeSave()) return;
    if (!header.date || !header.site || !header.engineer) {
      toast({ title: "Missing Fields", description: "Please fill in date, site name, and engineer name.", variant: "destructive" });
      return;
    }
    // Batch 06B — a real chainage overlap needs a reason before Final Submit
    // (draft save stays lenient).
    for (let i = 0; i < progress.length; i++) {
      const p = progress[i];
      if (p.noSiteWork) continue;
      if ((overlapHits.get(i) ?? []).length > 0 && !p.chainageOverrideReason.trim()) {
        toast({ title: `Row ${i + 1}: reason required`, description: "Possible chainage overlap requires a reason before submission — tap \u201cGive reason\u201d on the overlap warning.", variant: "destructive" });
        return;
      }
    }
    // Batch 04: same shared readiness rule as Guided/Detailed/server.
    const payload = buildPayload();
    const readinessEquipment = equipment.map((row, index) => ({ row: contractorDieselTankFieldsCleared(row), index }))
      .filter(({ row }) => isMeaningfulEquipmentRow({ ...row }));
    const r = remapAttributionAdvisories(evaluateDprSubmitReadiness({
      ...payload,
      equipment: payload.equipment.map((row, index) => equipmentReadinessAttribution(row, readinessEquipment[index].row)),
      progress: withCutFillReadinessContext(payload.progress as any, siteBoqItems),
    } as any), {
      equipment: readinessEquipment.map(({ index }) => index),
      labour: labour.flatMap((row, index) => row.persistedId != null || isFilledLabourRow(row) ? [index] : []),
      materials: materials.flatMap((row, index) => row.material ? [index] : []),
    });
    if (r.mandatory.length > 0) {
      setReadiness(r);
      return;
    }
    if (!validateCutFillForFinal()) return;
    if (r.advisories.length > 0) {
      setReadiness(r);
      return;
    }
    submitDraftMutation.mutate(payload);
  };

  const handleSave = () => {
    if (isUploadingActivity) {
      toast({ title: "Wait for the activity attachment to finish uploading", variant: "destructive" });
      return;
    }
    if (isSubmittedCorrection) {
      // Legacy facts must be reviewed as entered, not recomputed, filtered or
      // forced through new-DPR readiness checks.
      if (correctionBusy || awaitingCorrectionApproval) return;
      setCorrectionError("");
      corrections.preview.reset();
      correctionFormRef.current = snapshotCorrectionForm({
        header: { ...header, boqProjectId: ownerCorrectionTargetProjectId ?? (dpr?.boqProjectId ?? null) },
        workType, progress, equipment, labour, materials, sitePurchases,
        siteActivities,
        splitProgress,
        structureItems: workType === "structure" || dpr?.structureItems?.length ? structureItems : [],
      });
      setCorrectionOpen(true);
      void reviewCorrection();
      return;
    }
    if (equipment.some((row) => Number(row.diesel || 0) > 0 && !row.dieselSource)) {
      toast({ title: "Select diesel source for every equipment row with positive diesel", variant: "destructive" });
      return;
    }
    if (!validateDieselBeforeSave()) return;
    if (!header.date || !header.site || !header.engineer) {
      toast({
        title: "Missing Fields",
        description: "Please fill in date, site name, and engineer name.",
        variant: "destructive",
      });
      return;
    }

    if (!validateCutFillForFinal()) return;
    const payload = buildPayload();
    updateMutation.mutate(payload);
  };

  const reviewCorrection = async () => {
    if (!correctionFormRef.current) return;
    setCorrectionError("");
    corrections.preview.reset();
    try {
      await corrections.preview.mutateAsync(correctionFormRef.current);
      if (Object.values(entryPhotos).some(files => files.length)
          || equipment.some(row => row.breakdowns?.some(item => item.file))) {
        setCorrectionError("New staged photos or equipment files cannot be submitted through this correction contract. Keep them staged or remove them before reviewing again. Existing attachments are preserved.");
      }
    } catch (error) {
      setCorrectionError(correctionErrorMessage(error));
    }
  };

  const submitCorrection = async (reason: string) => {
    const review = corrections.preview.data;
    if (!review || !correctionFormRef.current || correctionBusy || review.blocked.length || !reason.trim()) return;
    setCorrectionError("");
    try {
      const result = await corrections.save.mutateAsync({
        form: correctionFormRef.current, baseHash: review.baseHash, reason, confirmImpact: true,
      });
      if (result.pending) {
        // A request is not a save. Retain credentials, draft and all live
        // input, and do not upload attachments or navigate to a "saved" report.
        setPendingCorrectionId(result.requestId ?? -1);
        setCorrectionOpen(false);
        toast({ title: "Sent for approval", description: "Your correction was submitted for Administrator review. The recorded DPR is unchanged; your edits remain here." });
        return;
      }
      clearCredentials();
      setSplitProgress(null);
      removeDprLocalDrafts(sessionStorage, id);
      toast({ title: `DPR #${result.id} corrected` });
      setLocation(withDprFocus(resolveDprCompletionReturnTo(
        typeof window !== "undefined" ? window.location.search : "",
        DPR_REGISTER_PATH,
      ), Number(result.id)));
    } catch (error) {
      setCorrectionError(correctionErrorMessage(error));
    }
  };

  // Display-only: use the same normalized physical quantities and BOQ cut/fill
  // context as final submit. calculateQuantity can set a UOM on its argument,
  // so pass a copy; rendering the banner must never edit the live form.
  const readinessBoqReady = formInitializedRef.current && boqProjectsLoaded && !boqProjectsLoading
    && !boqProjectsError && !boqItemsLoading && !boqItemsError
    && (siteBoqProjectId == null || boqItemsLoaded)
    && progress.every(p => p.boqItemId == null || siteBoqItems.some(item => Number(item.id) === Number(p.boqItemId)));
  const liveReadiness = readinessBoqReady
    ? evaluateDprSubmitReadiness({
      workType,
      progress: workType === "road" ? withCutFillReadinessContext(progress.map(p => {
        const quantity = p.quantity ?? calculateQuantity({ ...p });
        return {
          ...p,
          length: getEffectiveLength(p),
          quantity,
          uom: progressUom(p),
          ...normalizeExcavationMaterialOutcome(quantity, p.materialOutcome, p.reusableQty),
        };
      }), siteBoqItems) : [],
      equipment, labour, materials,
    }) : null;
  const focusReadinessIssue = (issue: DprReadinessIssue) => {
    const rowIndex = issue.rowIndex ?? (typeof issue.rowKey === "number" ? issue.rowKey : null);
    if (rowIndex == null) return;
    const row = document.querySelector<HTMLElement>(`[data-dpr-row-key="${dprRowKey(issue.section, rowIndex)}"]`);
    if (!row) return;
    const entryKey = issue.section === "activities" ? progress[rowIndex]?.entryKey : null;
    const equipmentIdentity = row.getAttribute("data-dpr-equipment-identity");
    if (issue.section === "activities") {
      if (!entryKey || row.getAttribute("data-entry-key") !== entryKey) return;
      setExpandedActivities(previous => previous.includes(entryKey) ? previous : [...previous, entryKey]);
    } else if (issue.section === "equipment") {
      row.querySelector<HTMLButtonElement>(`[data-testid="equipment-compact-${rowIndex}"] button[aria-label^="Expand"]`)?.click();
    }
    window.setTimeout(() => {
      if (!row.isConnected || row.getAttribute("data-dpr-row-key") !== dprRowKey(issue.section, rowIndex)
        || (entryKey && row.getAttribute("data-entry-key") !== entryKey)
        || (issue.section === "equipment" && row.getAttribute("data-dpr-equipment-identity") !== equipmentIdentity)) return;
      scrollAndHighlightRow({ section: issue.section, rowIndex, rowKey: issue.rowKey ?? null });
      if (issue.section === "activities") {
        row.querySelector<HTMLElement>(`[data-testid="input-qty-${rowIndex}"], [data-testid="input-progress-activity-${rowIndex}"]`)?.focus({ preventScroll: true });
      }
    }, 80);
  };

  if (isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Loader2 className="animate-spin w-8 h-8" />
      </div>
    );
  }

  if (!dpr) {
    return <div className="p-20 text-center text-red-500">Report not found.</div>;
  }

  if (!editGranted && !isDraftMode) {
    return (
      <div className="max-w-4xl mx-auto space-y-6 pb-20">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => setLocation(editBackHref)} data-testid="button-back-to-report">
            <ChevronLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold font-display">Edit report</h1>
            <p className="text-muted-foreground text-sm">{(dpr as any)?.date} — {(dpr as any)?.site}</p>
          </div>
        </div>
        <Card>
          <CardContent className="pt-6 flex flex-col items-center gap-4 text-center">
            <Shield className="w-8 h-8 text-muted-foreground" />
            <div>
              <p className="font-semibold">This report has been submitted</p>
              <p className="text-sm text-muted-foreground mt-1">Request edit access to make changes to this DPR</p>
            </div>
            <EditPermissionButton
              recordType="dpr"
              recordId={id}
              onEditGranted={() => {
                const r = authUser?.isOwner ? "admin" : "manager";
                sessionStorage.setItem(`edit_pin_${id}`, r);
                setEditGranted(true);
              }}
              label="Request Edit"
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const draftBackHref = _returnTo ? _validatedReturnTo : DPR_REGISTER_PATH;

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-20 animate-in fade-in duration-300">
      <InsufficientDieselDialog payload={dieselShortage} onClose={() => setDieselShortage(null)} />
      {isSubmittedCorrection && <>
        {authUser?.isOwner === true && <Card data-testid="owner-dpr-project-item-correction">
          <CardHeader><CardTitle className="text-base">Owner correction · BOQ project and item links</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {dpr?.boqProjectId == null && <>
              <Label>BOQ project for this site</Label>
              <Select value={ownerCorrectionProjectId == null ? "" : String(ownerCorrectionProjectId)}
                onValueChange={value => setOwnerCorrectionProjectId(Number(value))}>
                <SelectTrigger data-testid="select-owner-correction-project"><SelectValue placeholder="Choose a project at this site" /></SelectTrigger>
                <SelectContent>
                  {(ownerCorrectionProjectsQuery.data ?? []).map(project => (
                    <SelectItem key={project.id} value={String(project.id)}>{project.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>}
            {ownerCorrectionTargetProjectId != null && <div className="space-y-3">
              <p className="text-xs text-muted-foreground">Choose BOQ items for saved progress lines below. The project and item links are reviewed and saved together as one Owner correction.</p>
              {progress.filter(row => row.persistedId != null).map((entry, index) => (
                <div key={entry.persistedId} className="grid gap-2 sm:grid-cols-[minmax(150px,1fr)_minmax(220px,2fr)] sm:items-center">
                  <Label htmlFor={`owner-correction-item-${entry.persistedId}`} className="text-xs">
                    {entry.activity || `Progress line ${index + 1}`} · {entry.side || "Side not recorded"} · Ch {entry.chainageFrom || "—"}–{entry.chainageTo || "—"}
                  </Label>
                  <Select value={entry.boqItemId == null ? "__unlinked__" : String(entry.boqItemId)}
                    onValueChange={value => setProgress(previous => previous.map(row =>
                      row.persistedId === entry.persistedId ? { ...row, boqItemId: value === "__unlinked__" ? null : Number(value) } : row,
                    ))}>
                    <SelectTrigger id={`owner-correction-item-${entry.persistedId}`} data-testid={`select-owner-correction-item-${entry.persistedId}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__unlinked__">Not linked</SelectItem>
                      {ownerCorrectionItems.map((item: any) => (
                        <SelectItem key={item.id} value={String(item.id)}>
                          {item.itemCode ? `[${item.itemCode}] ` : ""}{boqItemDisplayName(item)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>}
            {ownerCorrectionProjectsQuery.isError && <p role="alert" className="text-sm text-destructive">{(ownerCorrectionProjectsQuery.error as Error).message}</p>}
            {ownerCorrectionItemsQuery.isError && <p role="alert" className="text-sm text-destructive">{(ownerCorrectionItemsQuery.error as Error).message}</p>}
            <p className="text-xs text-muted-foreground">No project or BOQ data is saved until you use Save and confirm the correction review.</p>
          </CardContent>
        </Card>}
        <DprCorrectionDialog key={correctionOpen ? "open-review" : "closed-review"} open={correctionOpen} dprId={id}
          review={corrections.preview.data ?? null} loading={corrections.preview.isPending} saving={corrections.save.isPending}
          error={correctionError} ownerDirect={corrections.preview.data?.ownerDirectAllowed === true}
          onClose={() => setCorrectionOpen(false)} onRetry={() => void reviewCorrection()}
          onSubmit={reason => void submitCorrection(reason)} />
        {awaitingCorrectionApproval && <aside role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950" data-testid="correction-awaiting-approval">
          <h2 className="font-semibold">DPR #{id} · Awaiting approval</h2>
          <p className="mt-1">The correction request is pending, not saved. The recorded report remains unchanged. Your entered edits are retained below; another authorized reviewer must review the consequences.</p>
        </aside>}
        <DprCorrectionHistory requests={corrections.history.data ?? []} loading={corrections.history.isLoading}
          error={corrections.history.error?.message} canApprove={canApproveDprCorrections} userId={authUser?.id} busy={corrections.decide.isPending || corrections.withdraw.isPending}
          onRetry={() => void corrections.history.refetch()}
          onDecide={async (requestId, approve, reason) => {
            await corrections.decide.mutateAsync({ requestId, approve, reason, confirmImpact: true });
            toast({ title: approve ? "Correction approved" : "Correction denied", description: "Decision recorded. Current entered edits have been retained; open the report to see recorded facts." });
           }}
          onWithdraw={async requestId => {
            await corrections.withdraw.mutateAsync({ requestId });
            setPendingCorrectionId(null);
            toast({ title: "Correction request withdrawn", description: "The saved DPR was not changed." });
          }} />
      </>}
      {!isSubmittedCorrection && (liveReadiness ? liveReadiness.mandatory.length > 0 && (
        <aside role="status" aria-label="Items needed before submission" className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-2" data-testid="classic-edit-readiness-banner">
          <h2 className="font-semibold">{liveReadiness.mandatory.length} {liveReadiness.mandatory.length === 1 ? "item" : "items"} to resolve before submission</h2>
          {liveReadiness.mandatory.map((issue, index) => <div key={`${issue.section}-${issue.rowIndex ?? issue.rowKey ?? index}-${issue.message}`} className="flex flex-wrap items-center gap-2 text-sm">
            <span>• {issue.label}: {issue.message}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => focusReadinessIssue(issue)}>Fix →</Button>
          </div>)}
        </aside>
      ) : <p role="status" className="rounded border p-3 text-sm" data-testid="classic-edit-readiness-unavailable">
        {sitesQuery.error || boqProjectsError || boqItemsError || siteResolutionError
          ? `Submission readiness unavailable: ${String(sitesQuery.error ?? boqProjectsError ?? boqItemsError ?? siteResolutionError)}`
          : boqItemsLoaded && progress.some(p => p.boqItemId != null && !siteBoqItems.some(item => Number(item.id) === Number(p.boqItemId)))
            ? "An activity's BOQ item could not be resolved; submission readiness is unavailable."
            : "Checking submission readiness against BOQ items…"}
      </p>)}
      {isDraftMode && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          <Shield className="w-4 h-4 shrink-0" />
          <span><strong>Draft DPR</strong> — Fill in closing readings and quantities, then tap <strong>Submit DPR</strong> when done.</span>
        </div>
      )}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => setLocation(isDraftMode ? draftBackHref : editBackHref)} data-testid="button-back">
            <ChevronLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold font-display">{isDraftMode ? "Complete DPR" : "Edit Report"} · DPR #{id}</h1>
            <p className="text-muted-foreground text-sm">{isDraftMode ? "Add closing details and submit when ready" : "Modify and save your changes"}</p>
            {/* Batch 06V: "Back to Progress Report" link when returnTo is set
                from a SiteReport deep-link (e.g. /site/report/123) */}
            {_returnTo && (
              <a
                href={_validatedReturnTo}
                className="text-xs text-primary underline-offset-2 hover:underline"
                data-testid="link-back-to-report"
              >
                ← Back to Progress Report
              </a>
            )}
          </div>
        </div>
        {isDraftMode ? (
          <div className="flex items-center gap-2">
            {workType === "road" && guidedCompatible && (
              <Button
                variant="ghost"
                onClick={() => {
                  // Batch 05 (spec §4): view switch only — never changes the
                  // persistent default entry mode.
                  setLocation(`/site/guided/combined?draftId=${id}${_returnTo ? `&returnTo=${encodeURIComponent(_validatedReturnTo)}` : ""}`);
                }}
                className="gap-2"
                data-testid="button-switch-guided"
              >
                Guided DPR
              </Button>
            )}
            <Button
              variant="outline"
              onClick={handleDraftSave}
              disabled={draftSaveMutation.isPending || submitDraftMutation.isPending || isUploadingActivity}
              className="gap-2"
              data-testid="button-save-draft-progress"
            >
              {draftSaveMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Save Progress
            </Button>
            {isEditFormComplete() && (
              <Button
                onClick={handleSubmitDraft}
                disabled={submitDraftMutation.isPending || draftSaveMutation.isPending || isUploadingActivity}
                className="gap-2 bg-green-600 hover:bg-green-700 text-white"
                data-testid="button-submit-dpr"
              >
                {submitDraftMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Submit DPR
              </Button>
            )}
          </div>
        ) : (
          <Button onClick={handleSave} disabled={updateMutation.isPending || correctionBusy || awaitingCorrectionApproval} className="gap-2" data-testid="button-save">
            {updateMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save Changes
          </Button>
        )}
      </div>

      {draftRestored && (
        <div
          className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-700 px-4 py-3 text-sm text-amber-800 dark:text-amber-300"
          data-testid="banner-draft-restored"
        >
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 shrink-0" />
            <span><strong>Unsaved draft restored.</strong> Your in-progress edits were recovered after the page refresh. Save when ready or discard below.</span>
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="shrink-0 text-amber-700 hover:text-amber-900 dark:text-amber-400 h-7 px-2"
            onClick={() => {
              removeDprLocalDrafts(sessionStorage, id);
              setDraftRestored(false);
              if (dpr) {
                if (dpr.dprStatus === "draft") {
                  adoptPersistedDraft(dpr);
                  return;
                }
                const serverState = mapDprToFormState(dpr);
                const hasSavedProject = Object.prototype.hasOwnProperty.call(dpr, "boqProjectId");
                setBoqProjectPreference(
                  hasSavedProject
                    ? { resolved: true, projectId: dpr.boqProjectId ?? null }
                    : { resolved: false, projectId: null },
                );
                setHeader(serverState.header);
                setProgress(serverState.progress);
                setEquipment(serverState.equipment);
                setLabour(serverState.labour);
                setMaterials(serverState.materials);
                setSitePurchases(serverState.sitePurchases);
              }
            }}
            data-testid="button-discard-draft"
          >
            <X className="w-3 h-3 mr-1" />
            Discard draft
          </Button>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Report Details</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <Label>Date</Label>
            <Input
              type="date"
              value={header.date}
              onChange={(e) => setHeader({ ...header, date: e.target.value })}
              data-testid="input-date"
            />
          </div>
          <div>
            <Label>Site name</Label>
            <Select value={header.site} onValueChange={handleEditSiteChange}>
              <SelectTrigger data-testid="input-site">
                <SelectValue placeholder="Select Site" />
              </SelectTrigger>
              <SelectContent>
                {activeSites.map((s) => (
                  <SelectItem key={s.id} value={s.name} className="entity-name">{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Engineer</Label>
            <div className="flex gap-2">
              {activeEngineerChoices.length > 0 || existingEngineer ? <Select
                value={header.engineerPersonnelId != null
                  ? `staff:${header.engineerPersonnelId}`
                  : header.engineer ? `legacy:${header.engineer}` : ""}
                onValueChange={value => {
                  if (value.startsWith("staff:")) {
                    const person = engineerChoices.find(candidate => candidate.id === Number(value.slice(6)));
                    setHeader(current => ({
                      ...current,
                      engineer: person ? `${person.name} - ${person.role}` : current.engineer,
                      engineerPersonnelId: person?.id ?? null,
                    }));
                  } else if (value.startsWith("legacy:")) {
                    setHeader(current => ({ ...current, engineer: value.slice(7), engineerPersonnelId: null }));
                  }
                }}
              >
                <SelectTrigger className="uppercase" data-testid="select-engineer">
                  <SelectValue placeholder="Choose staff member" />
                </SelectTrigger>
                <SelectContent>
                  {header.engineer && header.engineerPersonnelId == null && (
                    <SelectItem value={`legacy:${header.engineer}`}>Existing text — {header.engineer}</SelectItem>
                  )}
                  {engineerChoices.map(p => (
                    <SelectItem key={p.id} value={`staff:${p.id}`}>
                       {p.name.toUpperCase()} — {p.role}{p.isActive !== 1 ? " (inactive, existing link)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select> : personnelList ? <Input
                value={header.engineer}
                onChange={event => setHeader(current => ({ ...current, engineer: event.target.value, engineerPersonnelId: null }))}
                placeholder="Engineer name"
                data-testid="input-engineer-fallback"
              /> : <p role="status" className="py-2 text-sm text-muted-foreground">Loading staff…</p>}
              <Button
                type="button"
                size="icon"
                variant="outline"
                onClick={() => setAddPersonnelOpen(true)}
                title="Add new personnel"
                data-testid="button-add-engineer-personnel"
              >
                <UserPlus className="w-4 h-4" />
              </Button>
            </div>
          </div>
          <div>
            <Label>Remarks</Label>
            <Textarea
              value={header.remarks}
              onChange={(e) => setHeader({ ...header, remarks: e.target.value })}
              placeholder="Optional report remarks"
              rows={2}
              data-testid="input-dpr-remarks"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 flex-wrap">
          <CardTitle>{workType === "structure" ? "Structure Works Progress" : "Work done"}</CardTitle>
          <div className="flex items-center gap-2">
            <div className="flex items-center border rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => setWorkType("road")}
                className={`px-3 py-1.5 text-sm font-medium transition-colors ${workType === "road" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                data-testid="button-worktype-road"
              >Road</button>
              <button
                type="button"
                onClick={() => setWorkType("structure")}
                className={`px-3 py-1.5 text-sm font-medium transition-colors ${workType === "structure" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                data-testid="button-worktype-structure"
              >Structure</button>
            </div>
            {workType === "road" && (
              <Button size="sm" variant="outline" onClick={() => addRow('progress')} data-testid="button-add-progress">
                <Plus className="w-4 h-4 mr-1" /> Add Row
              </Button>
            )}
            {workType === "structure" && (
              <Button size="sm" variant="outline" onClick={() => setStructureItems(prev => [...prev, { structureType: "Culvert", structureSubType: "Pipe Culvert", structureName: "", stage: "Excavation", itemOfWork: "Excavation", quantity: null, uom: "m³", remarks: "", boqItemId: null, dprConversionFactor: null, structureId: null }])} data-testid="button-add-structure">
                <Plus className="w-4 h-4 mr-1" /> Add Item
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {workType === "structure" ? (
            structureItems.map((item, idx) => {
              const subTypes = getSubTypes(item.structureType);
              const selectType = STRUCTURE_TYPES.includes(item.structureType) ? item.structureType : "Other";
              const isOtherType = selectType === "Other";
              const selectSubType = item.structureSubType === "" ? subTypes[0] : (subTypes.includes(item.structureSubType) ? item.structureSubType : "Other");
              const isOtherSubType = selectSubType === "Other";
              const stages = getStages(item.structureType, isOtherSubType ? "Other" : selectSubType);
              const selectStage = item.stage === "" ? stages[0] : (stages.includes(item.stage) ? item.stage : "Other");
              const isOtherStage = selectStage === "Other";
              const selectItem = STRUCTURE_ITEMS.includes(item.itemOfWork) ? item.itemOfWork : "Other";
              const isOtherItem = selectItem === "Other";
              const updateField = (field: keyof StructureItem, val: any) => {
                setStructureItems(structureItems.map((s, i) => i === idx ? { ...s, [field]: val } : s));
              };
              const handleTypeChange = (val: string) => {
                if (val === "Other") {
                  setStructureItems(structureItems.map((s, i) => i === idx ? { ...s, structureType: "Other", structureSubType: "Other", stage: "Other" } : s));
                } else {
                  const subs = getSubTypes(val);
                  const sub = subs[0];
                  const stgs = getStages(val, sub);
                  setStructureItems(structureItems.map((s, i) => i === idx ? { ...s, structureType: val, structureSubType: sub, stage: stgs[0] } : s));
                }
              };
              const handleSubTypeChange = (val: string) => {
                if (val === "Other") {
                  setStructureItems(structureItems.map((s, i) => i === idx ? { ...s, structureSubType: "Other", stage: "Other" } : s));
                } else {
                  const stgs = getStages(item.structureType, val);
                  setStructureItems(structureItems.map((s, i) => i === idx ? { ...s, structureSubType: val, stage: stgs[0] } : s));
                }
              };
              return (
              <div key={idx} className="p-4 border rounded-lg bg-muted/30 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-muted-foreground">Structure Item #{idx + 1}</span>
                  <Button size="icon" variant="ghost" onClick={() => setStructureItems(prev => prev.filter((_, i) => i !== idx))} disabled={structureItems.length === 1} data-testid={`button-remove-structure-${idx}`}>
                    <Trash2 className="w-4 h-4 text-destructive" />
                  </Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="space-y-1">
                    <Label className="text-sm">Structure type</Label>
                    <Select value={selectType} onValueChange={handleTypeChange}>
                      <SelectTrigger data-testid={`select-structure-type-${idx}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{STRUCTURE_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                    </Select>
                    {isOtherType && <Input placeholder="Specify type…" value={item.structureType !== "Other" ? item.structureType : ""} onChange={(e) => updateField("structureType", e.target.value || "Other")} data-testid={`input-structure-type-other-${idx}`} />}
                  </div>
                  <div className="space-y-1">
                    <Label className="text-sm">Sub-type</Label>
                    <Select value={selectSubType} onValueChange={handleSubTypeChange}>
                      <SelectTrigger data-testid={`select-structure-subtype-${idx}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{subTypes.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                    </Select>
                    {isOtherSubType && <Input placeholder="Specify sub-type…" value={item.structureSubType !== "Other" ? item.structureSubType : ""} onChange={(e) => updateField("structureSubType", e.target.value || "Other")} data-testid={`input-structure-subtype-other-${idx}`} />}
                  </div>
                  <div className="sm:col-span-2">
                    <Label className="text-sm">Structure name / location</Label>
                    <Input placeholder="e.g. Culvert at Ch. 5+200" value={item.structureName} onChange={(e) => updateField("structureName", e.target.value)} data-testid={`input-structure-name-${idx}`} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-sm">Stage / Part</Label>
                    <Select value={selectStage} onValueChange={(val) => updateField("stage", val)}>
                      <SelectTrigger data-testid={`select-structure-stage-${idx}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{stages.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                    </Select>
                    {isOtherStage && <Input placeholder="Specify stage…" value={item.stage !== "Other" ? item.stage : ""} onChange={(e) => updateField("stage", e.target.value || "Other")} data-testid={`input-structure-stage-other-${idx}`} />}
                  </div>
                  <div className="space-y-1">
                    <Label className="text-sm">Item of Work</Label>
                    <Select value={selectItem} onValueChange={(val) => updateField("itemOfWork", val)}>
                      <SelectTrigger data-testid={`select-item-work-${idx}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{STRUCTURE_ITEMS.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                    </Select>
                    {isOtherItem && <Input placeholder="Specify item…" value={item.itemOfWork !== "Other" ? item.itemOfWork : ""} onChange={(e) => updateField("itemOfWork", e.target.value || "Other")} data-testid={`input-structure-item-other-${idx}`} />}
                  </div>
                  {siteEditBoqItemsForPicker.length > 0 && (
                    <div className="sm:col-span-2 md:col-span-4">
                      <Label className="text-sm">BOQ Item (Plan vs Actual link)</Label>
                      <BillItemPicker
                        items={siteEditBoqItemsForPicker}
                        value={item.boqItemId ?? null}
                        testidPrefix={`edit-structure-${idx}`}
                        reviewPath={siteBoqProjectId ? `/work-program/${siteBoqProjectId}/item-review` : undefined}
                        onChange={(boqItemId, boqItem) => {
                          setStructureItems((current) => current.map((structure, structureIndex) =>
                            structureIndex === idx
                              ? {
                                  ...structure,
                                  boqItemId,
                                  dprConversionFactor: boqItem?.dprConversionFactor ?? structure.dprConversionFactor ?? null,
                                }
                              : structure,
                          ));
                        }}
                      />
                    </div>
                  )}
                  <div>
                    <Label className="text-sm">Quantity</Label>
                    <Input type="number" placeholder="0" value={item.quantity ?? ""} onChange={(e) => updateField("quantity", e.target.value ? parseFloat(e.target.value) : null)} data-testid={`input-structure-qty-${idx}`} />
                  </div>
                  <div>
                    <Label className="text-sm">Unit</Label>
                    <Select value={item.uom} onValueChange={(v) => updateField("uom", v)}>
                      <SelectTrigger data-testid={`select-structure-uom-${idx}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{STRUCTURE_UOM_OPTIONS.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  {item.boqItemId != null && (() => {
                    const boqItem = siteBoqItems.find((candidate) => candidate.id === item.boqItemId);
                    if (!boqItem) return null;
                    const conversion = resolveDprUnitConversion(
                      { ...item, kind: "structure" },
                      boqItem,
                      item.dprConversionFactor,
                    );
                    return (
                      <div className="sm:col-span-2 md:col-span-4 text-xs">
                        {item.quantity != null && conversion.factor != null ? (
                          <span className="font-medium text-teal-700" data-testid={`text-structure-boq-qty-${idx}`}>
                            BOQ Qty: {(Number(item.quantity) * conversion.factor).toLocaleString(undefined, { maximumFractionDigits: 6 })} {conversion.targetUom}
                          </span>
                        ) : (
                          <span className="font-medium text-amber-700">BOQ credit incomplete — {conversion.warnings[0] ?? "unit review required"}</span>
                        )}
                        {conversion.warnings.map((warning) => <p key={warning} className="text-amber-700">{warning}</p>)}
                      </div>
                    );
                  })()}
                  <div className="sm:col-span-2 md:col-span-4">
                    <Label className="text-sm">Remarks (optional)</Label>
                    <Input placeholder="Any remarks..." value={item.remarks} onChange={(e) => updateField("remarks", e.target.value)} data-testid={`input-structure-remarks-${idx}`} />
                  </div>
                </div>
              </div>
              );
            })
          ) : null}
          {workType === "road" && progress.map((entry, idx) => (
            <div
              key={entry.entryKey}
              className={`p-4 border rounded-lg bg-muted/30 space-y-3 transition-all duration-500${highlightedEntry === entry.entryKey ? " ring-2 ring-primary ring-offset-2" : ""}`}
              data-entry-key={entry.entryKey}
              data-testid={`progress-row-${idx}`}
              data-dpr-row-key={dprRowKey("activities", idx)}
            >
              <button type="button" className="w-full flex flex-wrap items-center gap-3 text-left py-2"
                aria-expanded={expandedActivities.includes(entry.entryKey)} aria-controls={`edit-activity-details-${entry.entryKey}`}
                onClick={() => setExpandedActivities(previous => previous.includes(entry.entryKey) ? previous.filter(key => key !== entry.entryKey) : [...previous, entry.entryKey])}
                data-testid={`edit-activity-toggle-${idx}`}>
                <span className="font-semibold flex-1 min-w-36">{entry.activity || `Activity ${idx + 1}`}</span>
                <span className="text-sm text-muted-foreground">Chainage: {entry.chainageFrom || "—"} – {entry.chainageTo || "—"}</span>
                <span className="text-sm tabular-nums">Physical qty: {(entry.quantity ?? calculateQuantity({ ...entry }))?.toLocaleString() ?? "—"} {progressUom(entry)}</span>
                <span className={`text-xs rounded-full border px-2 py-1 ${liveReadiness?.mandatory.some(issue => issue.section === "activities" && issue.rowIndex === idx) ? "border-amber-300 text-amber-800" : "border-emerald-300 text-emerald-800"}`}>
                  {!liveReadiness ? "Checking…" : liveReadiness.mandatory.some(issue => issue.section === "activities" && issue.rowIndex === idx) ? "Needs attention" : "Recorded"}
                </span>
                <span aria-hidden="true">{expandedActivities.includes(entry.entryKey) ? "⌃" : "⌄"}</span>
              </button>
              <div id={`edit-activity-details-${entry.entryKey}`} className={`space-y-3 ${!expandedActivities.includes(entry.entryKey) ? "hidden" : ""}`}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`no-site-work-${idx}`}
                      checked={entry.noSiteWork}
                      onCheckedChange={(checked) => {
                        const updated = [...progress];
                        updated[idx].noSiteWork = checked === true;
                        if (checked) {
                          updated[idx].activity = updated[idx].activity || "NO SITE WORK";
                          // Mutually exclusive with isIncidental
                          updated[idx].isIncidental = false;
                          updated[idx].reworkNoNewMaterial = false;
                        }
                        setProgress(updated);
                      }}
                      data-testid={`checkbox-no-site-work-${idx}`}
                    />
                    <Label htmlFor={`no-site-work-${idx}`} className="text-sm cursor-pointer">No site work</Label>
                  </div>
                  {/* Batch 06V: Incidental / Non-BOQ (compact, mutually exclusive) */}
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`incidental-${idx}`}
                      checked={entry.isIncidental}
                      onCheckedChange={(checked) => {
                        const willCheck = checked === true;
                        const creditedQty = entry.quantity ?? calculateQuantity(entry);
                        if (willCheck && !entry.isIncidental && creditedQty != null && creditedQty > 0) {
                          setIncidentalConfirm({ idx, qty: creditedQty, uom: entry.uom });
                        } else {
                          setProgress((prev) => prev.map((p, i) => i === idx
                            ? { ...p, isIncidental: willCheck, reworkNoNewMaterial: willCheck ? p.reworkNoNewMaterial : false, noSiteWork: willCheck ? false : p.noSiteWork }
                            : p));
                        }
                      }}
                      data-testid={`checkbox-incidental-${idx}`}
                    />
                    <Label htmlFor={`incidental-${idx}`} className="text-sm cursor-pointer">Incidental / Non-BOQ</Label>
                  </div>
                </div>
                <Button 
                  size="icon" 
                  variant="ghost" 
                  onClick={() => removeRow('progress', idx)}
                  disabled={isSubmittedCorrection || progress.length === 1}
                  data-testid={`button-remove-progress-${idx}`}
                >
                  <Trash2 className="w-4 h-4 text-destructive" />
                </Button>
              </div>

              {entry.noSiteWork ? (
                <div className="space-y-3">
                  <div>
                    <Label className="text-sm">Activity</Label>
                    <Input
                      placeholder="e.g., MACHINERY SHIFTING, OFFICE WORK"
                      value={entry.activity}
                      onChange={(e) => {
                        const updated = [...progress];
                        updated[idx].activity = e.target.value;
                        setProgress(updated);
                      }}
                      className="uppercase"
                      data-testid={`input-nowork-activity-${idx}`}
                    />
                  </div>
                  <div>
                    <Label className="text-sm">Description</Label>
                    <Textarea
                      placeholder="Describe what was done..."
                      value={entry.noSiteWorkDescription}
                      onChange={(e) => {
                        const updated = [...progress];
                        updated[idx].noSiteWorkDescription = e.target.value;
                        setProgress(updated);
                      }}
                      className="uppercase"
                      rows={3}
                      data-testid={`input-description-${idx}`}
                    />
                  </div>
                </div>
              ) : (
                <>
                {entry.isIncidental && (
                  <div className="space-y-2">
                    <Badge variant="outline" className="text-[10px] border-amber-400 text-amber-700 dark:text-amber-400">
                      Incidental / Non-BOQ · No BOQ Credit
                    </Badge>
                    <div>
                      <Label className="text-sm">Description <span className="text-destructive">*</span></Label>
                      <Textarea
                        placeholder="Describe this incidental / Non-BOQ work…"
                        value={entry.incidentalDescription}
                        onChange={(e) => {
                          const updated = [...progress];
                          updated[idx].incidentalDescription = e.target.value;
                          setProgress(updated);
                        }}
                        rows={2}
                        data-testid={`input-incidental-description-${idx}`}
                      />
                    </div>
                    <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50/60 p-2">
                      <Checkbox
                        id={`rework-no-material-${idx}`}
                        checked={entry.reworkNoNewMaterial}
                        onCheckedChange={checked => setProgress(prev => prev.map((row, rowIndex) => rowIndex === idx
                          ? { ...row, reworkNoNewMaterial: checked === true }
                          : row))}
                        data-testid={`checkbox-rework-no-material-${idx}`}
                      />
                      <Label htmlFor={`rework-no-material-${idx}`} className="cursor-pointer text-sm">
                        Rework — no new material used
                      </Label>
                    </div>
                  </div>
                )}
                {isSubmittedCorrection && authUser?.isOwner === true && entry.persistedId != null && (
                  <div className="space-y-3 rounded-md border border-indigo-200 bg-indigo-50/40 p-3" data-testid={`owner-split-progress-${idx}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground">Split this saved line into two chainage ranges. Quantity is divided proportionally; no stock or financial posting is made.</p>
                      <Button type="button" size="sm" variant="outline" onClick={() => setSplitProgress(current =>
                        current?.sourcePersistedId === entry.persistedId
                          ? null
                          : {
                              sourcePersistedId: Number(entry.persistedId),
                              splitAt: "",
                              secondIsIncidental: false,
                              secondIncidentalDescription: "",
                              secondReworkNoNewMaterial: false,
                            },
                      )}>
                        {splitProgress?.sourcePersistedId === entry.persistedId ? "Cancel split" : "Split this line"}
                      </Button>
                    </div>
                    {splitProgress?.sourcePersistedId === entry.persistedId && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <Label htmlFor={`split-chainage-${idx}`} className="text-xs">Split chainage</Label>
                          <Input
                            id={`split-chainage-${idx}`}
                            value={splitProgress.splitAt}
                            onChange={event => setSplitProgress(current => current?.sourcePersistedId === entry.persistedId
                              ? { ...current, splitAt: event.target.value }
                              : current)}
                            placeholder="e.g. 1+450"
                            data-testid={`input-split-chainage-${idx}`}
                          />
                        </div>
                        <div className="flex items-start gap-2 pt-5">
                          <Checkbox
                            id={`split-incidental-${idx}`}
                            checked={splitProgress.secondIsIncidental}
                            onCheckedChange={checked => setSplitProgress(current => current?.sourcePersistedId === entry.persistedId
                              ? {
                                  ...current,
                                  secondIsIncidental: checked === true,
                                  secondReworkNoNewMaterial: false,
                                  secondIncidentalDescription: checked ? current.secondIncidentalDescription : "",
                                }
                              : current)}
                          />
                          <Label htmlFor={`split-incidental-${idx}`} className="cursor-pointer text-xs">Second line is incidental / Non-BOQ</Label>
                        </div>
                        {splitProgress.secondIsIncidental && (
                          <>
                            <div>
                              <Label htmlFor={`split-incidental-description-${idx}`} className="text-xs">Second line description</Label>
                              <Textarea
                                id={`split-incidental-description-${idx}`}
                                value={splitProgress.secondIncidentalDescription}
                                onChange={event => setSplitProgress(current => current?.sourcePersistedId === entry.persistedId
                                  ? { ...current, secondIncidentalDescription: event.target.value }
                                  : current)}
                                rows={2}
                              />
                            </div>
                            <div className="flex items-start gap-2 pt-5">
                              <Checkbox
                                id={`split-rework-${idx}`}
                                checked={splitProgress.secondReworkNoNewMaterial}
                                onCheckedChange={checked => setSplitProgress(current => current?.sourcePersistedId === entry.persistedId
                                  ? { ...current, secondReworkNoNewMaterial: checked === true }
                                  : current)}
                              />
                              <Label htmlFor={`split-rework-${idx}`} className="cursor-pointer text-xs">Rework — no new material used</Label>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3" data-testid={`activity-identity-block-${idx}`}>
                  <div className="col-span-2">
                    {/* When site has a BOQ project:
                        - If boqItemId is set: show BOQ dropdown pre-selected (allows switching item)
                        - If activity is empty: show BOQ dropdown for new selection
                        - If free-text activity exists (legacy data): show text input with option to switch to BOQ
                        boqItemId is saved with the DPR payload and persisted to progress_entries.boq_item_id */}
                    <Label className="text-sm">{siteEditBoqItemsForPicker.length > 0 ? "BOQ Item / Activity" : "Activity"}</Label>
                    {siteEditBoqItemsForPicker.length > 0 && (entry.boqItemId != null || !entry.activity) ? (
                      <BillItemPicker
                        items={siteEditBoqItemsForPicker}
                        value={entry.boqItemId}
                        stacked
                        labels={false}
                        testidPrefix={`edit-progress-${idx}`}
                        reviewPath={siteBoqProjectId ? `/work-program/${siteBoqProjectId}/item-review` : undefined}
                        onChange={(boqItemId, boqItem) => {
                          const updated = [...progress];
                          updated[idx].boqItemId = boqItemId;
                          updated[idx].activity = boqItem ? dprBoqItemDisplayName(boqItem) : "";
                          if (boqItem) updated[idx].uom = resolveBoqUomProfile(boqItem).uom;
                          // Deliberate BOQ context change: arrangement and bar
                          // links must be resolved again for the selected item.
                          updated[idx].earthworkArrangementId = null;
                          updated[idx].programmeBarId = null;
                          setProgress(updated);
                        }}
                      />
                    ) : (
                      <div className="space-y-1">
                        <Input
                          placeholder="Activity description"
                          value={entry.activity}
                          onChange={(e) => {
                            const updated = [...progress];
                            updated[idx].activity = e.target.value;
                            setProgress(updated);
                          }}
                          className="uppercase"
                          data-testid={`input-activity-${idx}`}
                        />
                        {siteEditBoqItemsForPicker.length > 0 && (
                          <p className="text-[12px] text-muted-foreground">
                            Free-text entry.{" "}
                            <button
                              className="underline text-blue-600"
                              type="button"
                              onClick={() => {
                                const updated = [...progress];
                                updated[idx].activity = "";
                                setProgress(updated);
                              }}
                              data-testid={`button-switch-to-boq-${idx}`}
                            >
                              Switch to BOQ item
                            </button>
                          </p>
                        )}
                      </div>
                    )}
                    {/* 030A: programme-bar linkage (parity with SiteEntry) */}
                    {siteBoqItems.length > 0 && entry.boqItemId != null && siteBoqProjectId != null && (
                      <div data-testid={`activity-execution-status-block-${idx}`}>
                      <ProgrammeBarPicker
                        projectId={siteBoqProjectId}
                        boqItemId={entry.boqItemId}
                        dprDate={header.date}
                        value={entry.programmeBarId}
                        sideLabel={entry.side || null}
                        fromKm={parseChainageKm(entry.chainageFrom)}
                        toKm={parseChainageKm(entry.chainageTo)}
                        testidPrefix={`progress-${idx}`}
                        onSelect={(bar) => {
                          const updated = [...progress];
                          // 06T §3: bar context changed — arrangement re-resolves.
                          updated[idx].earthworkArrangementId = null;
                          if (!bar) {
                            updated[idx].programmeBarId = null;
                            setProgress(updated);
                            return;
                          }
                          updated[idx].programmeBarId = bar.id;
                          if (bar.chainageFrom != null && !updated[idx].chainageFrom) updated[idx].chainageFrom = String(bar.chainageFrom);
                          if (bar.chainageTo != null && !updated[idx].chainageTo) updated[idx].chainageTo = String(bar.chainageTo);
                          if (!updated[idx].side && bar.side) {
                            // Batch 1: Both-Sides/Full-Width bars never preset the actual side.
                            if (bar.side === "lhs") updated[idx].side = "LHS";
                            else if (bar.side === "rhs") updated[idx].side = "RHS";
                          }
                          if (updated[idx].width == null && bar.plannedWidthM != null) updated[idx].width = Number(bar.plannedWidthM);
                          const calc = calculateLengthFromChainage(updated[idx].chainageFrom, updated[idx].chainageTo);
                          if (calc !== null) updated[idx].length = calc;
                          applyCalc(updated[idx]);
                          setProgress(updated);
                        }}
                      />
                      </div>
                    )}
                    {entry.programmeBarId != null && (() => {
                      const sideKey = (() => { const k = normalizeDprSideKey(entry.side); return k && isBarSide(k) ? k : null; })();
                      const fromKm = parseChainageKm(entry.chainageFrom);
                      const toKm = parseChainageKm(entry.chainageTo);
                      return (
                        <BarLinkFeedback
                          projectId={siteBoqProjectId}
                          boqItemId={entry.boqItemId}
                          programmeBarId={entry.programmeBarId}
                          sideKey={sideKey}
                          sideLabel={entry.side}
                          fromKm={fromKm}
                          toKm={toKm}
                          overrideReason={entry.chainageOverrideReason}
                          onOverrideReason={(v) => {
                            const updated = [...progress];
                            updated[idx].chainageOverrideReason = v;
                            setProgress(updated);
                          }}
                          boqQty={boqProgressQty(entry.quantity ?? calculateQuantity(entry), entryBoqItem(entry), entry)}
                          warnOverBalance
                          executedBy={entry.executedBy || null}
                          onExecutedBy={(v) => {
                            const updated = [...progress];
                            updated[idx].executedBy = v;
                            setProgress(updated);
                          }}
                          testidPrefix={`progress-${idx}`}
                        />
                      );
                    })()}
                    {/* Batch 06B: possible-overlap advisory — reuses this row's
                        chainageOverrideReason; prior DPRs open read-only in a
                        modal over this form. */}
                    <ChainageOverlapWarning
                      hits={overlapHits.get(idx) ?? []}
                      overrideReason={entry.chainageOverrideReason}
                      onOverrideReason={(v) => {
                        const updated = [...progress];
                        updated[idx].chainageOverrideReason = v;
                        setProgress(updated);
                      }}
                      testidPrefix={`progress-${idx}`}
                    />
                  </div>
                  <div className="col-span-full grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8" data-testid={`edit-activity-geometry-${idx}`}>
                  <div>
                    <Label className="text-sm">Side</Label>
                    <Select
                      value={entry.side}
                      onValueChange={(val) => {
                        const updated = [...progress];
                        updated[idx].side = val;
                        setProgress(updated);
                      }}
                    >
                      <SelectTrigger data-testid={`select-side-${idx}`}>
                        <SelectValue placeholder="Select" />
                      </SelectTrigger>
                      <SelectContent>
                        {SIDE_OPTIONS.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-sm">From (Km)</Label>
                    <Input
                      placeholder="0+000"
                      value={entry.chainageFrom}
                      onChange={(e) => {
                        changeChainage(idx, "chainageFrom", e.target.value);
                      }}
                      className="uppercase"
                      data-testid={`input-chainage-from-${idx}`}
                    />
                  </div>
                  <div>
                    <Label className="text-sm">To (Km)</Label>
                    <Input
                      placeholder="0+000"
                      value={entry.chainageTo}
                      onChange={(e) => {
                        changeChainage(idx, "chainageTo", e.target.value);
                      }}
                      className="uppercase"
                      data-testid={`input-chainage-to-${idx}`}
                    />
                  </div>
                  <div>
                    <Label className="text-sm">Length (m)</Label>
                    <Input
                      type={canOverrideGeometry ? "number" : "text"}
                      step="0.01"
                      readOnly={!canOverrideGeometry}
                      tabIndex={canOverrideGeometry ? undefined : -1}
                      className={canOverrideGeometry ? undefined : "bg-muted/50"}
                      value={canOverrideGeometry
                        ? (entry.length ?? calculateLengthFromChainage(entry.chainageFrom, entry.chainageTo)?.toFixed(2) ?? "")
                        : (calculateLengthFromChainage(entry.chainageFrom, entry.chainageTo)?.toFixed(2) ?? "")}
                      placeholder="—"
                      onChange={(e) => {
                        if (!canOverrideGeometry) return;
                        const updated = [...progress];
                        updated[idx].length = e.target.value === "" ? null : parseFloat(e.target.value);
                        applyCalc(updated[idx]);
                        setProgress(updated);
                      }}
                      data-testid={`input-length-${idx}`}
                    />
                    {canOverrideGeometry && (
                      <Input
                        className="mt-1 h-8 text-xs"
                        value={entry.lengthOverrideReason}
                        onChange={(e) => {
                          const updated = [...progress];
                          updated[idx].lengthOverrideReason = e.target.value;
                          setProgress(updated);
                        }}
                        placeholder="Verifier correction reason (optional)"
                        data-testid={`input-length-override-reason-${idx}`}
                      />
                    )}
                  </div>
                  <div>
                    <Label className="text-sm">Width (m)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      placeholder="0"
                      value={entry.width ?? ""}
                      onChange={(e) => {
                        const updated = [...progress];
                        updated[idx].width = e.target.value ? parseFloat(e.target.value) : null;
                        applyCalc(updated[idx]);
                        setProgress(updated);
                      }}
                      data-testid={`input-width-${idx}`}
                    />
                  </div>
                  <div>
                    <Label className="text-sm">Thickness (m)</Label>
                    <Input
                      type="number"
                      step="0.01"
                      placeholder="0"
                      value={entry.thickness ?? ""}
                      onChange={(e) => {
                        const updated = [...progress];
                        updated[idx].thickness = e.target.value ? parseFloat(e.target.value) : null;
                        applyCalc(updated[idx]);
                        setProgress(updated);
                      }}
                      data-testid={`input-thickness-${idx}`}
                    />
                    {entry.boqItemId != null && (() => {
                      const linkedItem = bomProfileData?.items.find(item => item.id === entry.boqItemId);
                      return (
                        <CompactedLooseReminder
                          thicknessMm={entry.thickness != null ? entry.thickness * 1000 : linkedItem?.layerConfig?.thicknessMm}
                          profile={linkedItem?.layerQuantityProfile}
                        />
                      );
                    })()}
                  </div>
                  <div>
                    {/* 06P: optional layer/lift number — blank = today's behaviour. */}
                    <Label className="text-sm">{layerFieldLabel(entry.activity)}</Label>
                    <Input
                      type="number"
                      inputMode="numeric"
                      step={1}
                      min={1}
                      placeholder="—"
                      value={entry.layerNo ?? ""}
                      onChange={(e) => {
                        const updated = [...progress];
                        updated[idx].layerNo = e.target.value === "" ? null : Math.trunc(Number(e.target.value));
                        setProgress(updated);
                      }}
                      data-testid={`input-layer-no-${idx}`}
                    />
                  </div>
                  <div>
                    <Label className="text-sm">Physical quantity ({progressUom(entry)})</Label>
                    <Input
                      type="number"
                      step="0.01"
                      placeholder={calculateQuantity(entry)?.toFixed(3) || "Auto"}
                      value={entry.quantity ?? ""}
                      onChange={(e) => {
                        const updated = [...progress];
                        const v = e.target.value ? parseFloat(e.target.value) : null;
                        updated[idx].quantity = v;
                        const calc = calculateQuantity(updated[idx]);
                        if (v == null) {
                          if (updated[idx].quantitySource === "calculated") updated[idx].quantitySource = "";
                        } else if (calc != null && calc !== v && !quantitiesMatch(v, calc)) {
                          if (updated[idx].quantitySource === "calculated") updated[idx].quantitySource = "";
                        } else if (calc != null && quantitiesMatch(v, calc)) {
                          updated[idx].quantitySource = "calculated";
                          updated[idx].quantitySourceNote = "";
                        }
                        Object.assign(
                          updated[idx],
                          normalizeExcavationMaterialOutcome(
                            updated[idx].quantity,
                            updated[idx].materialOutcome,
                            updated[idx].reusableQty,
                          ),
                        );
                        setProgress(updated);
                      }}
                      data-testid={`input-qty-${idx}`}
                    />
                    {(() => {
                      const boqItem = entryBoqItem(entry);
                      if (!boqItem) return null;
                      const physicalQty = entry.quantity ?? calculateQuantity(entry);
                      const measurement = dprMeasurementSummary(
                        {
                          ...entry,
                          length: getEffectiveLength(entry),
                          quantity: physicalQty,
                          uom: progressUom(entry),
                        },
                        boqItem,
                      );
                      if (measurement.boqQty == null) return (
                        <p className="text-[11px] font-medium text-amber-700 mt-1" data-testid={`warning-boq-unit-${idx}`}>
                          BOQ credit incomplete — {measurement.warnings[0] ?? "physical and contract units need review"}
                        </p>
                      );
                      return (
                        <>
                          <p className="text-[11px] font-medium text-teal-700 mt-1" data-testid={`text-boq-qty-${idx}`}>
                            BOQ Qty: {measurement.boqQty.toLocaleString(undefined, { maximumFractionDigits: 6 })} {measurement.boqUom ?? "(BOQ unit unavailable)"}
                          </p>
                          {measurement.warnings.map((warning) => <p key={warning} className="text-[11px] text-amber-700">{warning}</p>)}
                        </>
                      );
                    })()}
                    {/* Calculated quantities are labelled read-only; only a manual
                        or overridden quantity asks for a real source. */}
                    {entry.quantitySource === "calculated" ? (
                      <p className="text-[10px] text-muted-foreground mt-1" data-testid={`text-qty-source-auto-${idx}`}>
                        Quantity source: Calculated from geometry (automatic)
                      </p>
                    ) : entry.quantity != null ? (
                      <>
                        <Select
                          value={entry.quantitySource || undefined}
                          onValueChange={(val) => {
                            const updated = [...progress];
                            updated[idx].quantitySource = val;
                            if (val !== "other") updated[idx].quantitySourceNote = "";
                            setProgress(updated);
                          }}
                        >
                          <SelectTrigger className="h-7 mt-1 text-xs" data-testid={`select-qty-source-${idx}`}>
                            <SelectValue placeholder="Qty source (required)" />
                          </SelectTrigger>
                          <SelectContent>
                            {MANUAL_QUANTITY_SOURCES.map(qs => (
                              <SelectItem key={qs} value={qs}>{QUANTITY_SOURCE_LABELS[qs]}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {entry.quantitySource === "other" && (
                          <Input className="h-7 mt-1 text-xs" placeholder="How was this quantity determined? (required)"
                            value={entry.quantitySourceNote}
                            onChange={(e) => {
                              const updated = [...progress];
                              updated[idx].quantitySourceNote = e.target.value;
                              setProgress(updated);
                            }}
                            data-testid={`input-qty-source-note-${idx}`} />
                        )}
                      </>
                    ) : null}
                  </div>
                  </div>
                  <div className="col-span-full max-w-xs">
                    <Label className="text-sm flex items-center gap-1">
                      UOM
                      {deriveDprUom(getEffectiveLength(entry), entry.width, entry.thickness) && (
                        <span className="text-[10px] font-semibold px-1 py-0.5 rounded bg-teal-50 border border-teal-200 text-teal-700">auto</span>
                      )}
                    </Label>
                    <Select
                      value={progressUom(entry)}
                      disabled={!canOverrideGeometry && (!!entryBoqItem(entry) || !!deriveDprUom(getEffectiveLength(entry), entry.width, entry.thickness))}
                      onValueChange={(val) => {
                        const updated = [...progress];
                        updated[idx].uom = val;
                        applyCalc(updated[idx]);
                        setProgress(updated);
                      }}
                    >
                      <SelectTrigger data-testid={`select-uom-${idx}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {UOM_OPTIONS.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    {canOverrideGeometry && (
                      <Input
                        className="mt-1 h-8 text-xs"
                        value={entry.uomOverrideReason}
                        onChange={(e) => {
                          const updated = [...progress];
                          updated[idx].uomOverrideReason = e.target.value;
                          setProgress(updated);
                        }}
                        placeholder="Verifier UOM conversion reason (optional)"
                        data-testid={`input-uom-override-reason-${idx}`}
                      />
                    )}
                  </div>
                </div>
                {entry.boqItemId != null && (
                  <div className="space-y-2 border-t pt-2" data-testid={`activity-material-source-block-${idx}`}>
                    {entry.boqItemId != null && classifyWorkType(String(siteBoqItems.find(i => i.id === entry.boqItemId)?.description ?? ""), String(siteBoqItems.find(i => i.id === entry.boqItemId)?.unit ?? "")) === "roadway_excavation" ? (
                      <CutFillOutcomeControls quantity={entry.quantity} uom={progressUom(entry)} outcome={entry.materialOutcome ?? null} reusableQty={entry.reusableQty ?? null}
                        onOutcomeChange={(materialOutcome, reusableQty) => { const updated = [...progress]; updated[idx] = { ...updated[idx], materialOutcome, reusableQty }; setProgress(updated); }} />
                    ) : usesCutMaterialSource(entry.boqItemId) ? (
                    <>
                    <CutFillOutcomeControls fillMode projectId={siteBoqProjectId} arrangementId={operationalCutFillArrangementId(entry.earthworkArrangementId)}
                      condensedFill onViewSource={() => setReceiptReveal(previous => previous.includes(entry.entryKey) ? previous : [...previous, entry.entryKey])}
                      boqItemDescription={entry.boqItemId != null ? String(siteBoqItems.find(i => i.id === entry.boqItemId)?.description ?? siteBoqItems.find(i => i.id === entry.boqItemId)?.displayName ?? "") : ""}
                      quantity={entry.quantity} outcome={null} reusableQty={null} allocations={entry.allocations as any}
                      currentEntryKey={entry.entryKey} formRows={progress as any} boqItems={siteBoqItems}
                      editOriginalConsumptions={(dpr as any)?.dprStatus === "submitted" ? ((dpr as any)?.cutFillConsumptions ?? []) : []}
                      onOutcomeChange={() => undefined} onAllocationsChange={allocations => { const updated = [...progress]; updated[idx] = { ...updated[idx], allocations: allocations as any }; setProgress(updated); }} />
                    {receiptReveal.includes(entry.entryKey) && siteBoqProjectId != null && header.site && (
                      <ActivityReceiptStrip siteName={header.site} date={header.date} boqProjectId={siteBoqProjectId}
                        boqItemId={entry.boqItemId} programmeBarId={entry.programmeBarId}
                        readOnly persistedArrangementId={entry.earthworkArrangementId}
                        activityMaterialHint={entry.activity || null} testIdPrefix={`edit-fill-source-${idx}`} />
                    )}
                    </>
                    ) : siteBoqProjectId != null && header.site ? (
                      <ActivityReceiptStrip siteName={header.site} date={header.date} boqProjectId={siteBoqProjectId}
                        boqItemId={entry.boqItemId} programmeBarId={entry.programmeBarId}
                        executedQty={boqProgressQty(
                          entry.quantity ?? calculateQuantity(entry),
                          entryBoqItem(entry),
                          entry,
                        )}
                        executedUom={resolveBoqDisplayUnit(siteBoqItems.find((it) => it.id === entry.boqItemId))}
                        readOnly={!ownerOverride} persistedArrangementId={entry.earthworkArrangementId}
                        onArrangementResolved={(id) => setProgress((prev) => prev.map((p, i) => (i === idx ? { ...p, earthworkArrangementId: id } : p)))}
                        activityMaterialHint={entry.activity || null} testIdPrefix={`detailed-receipt-${idx}`} />
                    ) : null}
                  </div>
                )}
                </>
              )}

              <div className="space-y-2 border-t pt-2" data-testid={`activity-resources-block-${idx}`}>
              <div className="flex items-center gap-2 flex-wrap">
                <Label className="text-sm text-muted-foreground">Personnel:</Label>
                {entry.personnelIds.map(pid => {
                  const person = personnelList?.find(p => p.id === pid);
                  return person ? (
                    <Badge key={pid} variant="secondary" className="text-sm gap-1">
                      {person.name}
                      <X className="w-3 h-3 cursor-pointer" onClick={() => {
                        const updated = [...progress];
                        updated[idx].personnelIds = updated[idx].personnelIds.filter(id => id !== pid);
                        setProgress(updated);
                      }} />
                    </Badge>
                  ) : null;
                })}
                <Select
                  value=""
                  onValueChange={(val) => {
                    if (val === "__add_new__") {
                      setAddPersonnelOpen(true);
                      return;
                    }
                    const pid = parseInt(val);
                    if (!entry.personnelIds.includes(pid)) {
                      const updated = [...progress];
                      updated[idx].personnelIds = [...updated[idx].personnelIds, pid];
                      setProgress(updated);
                    }
                  }}
                >
                  <SelectTrigger className="w-[140px] h-7 text-sm" data-testid={`select-personnel-${idx}`}>
                    <SelectValue placeholder="+ Add person" />
                  </SelectTrigger>
                  <SelectContent>
                    {personnelList?.filter(p => !entry.personnelIds.includes(p.id)).map(p => (
                      <SelectItem key={p.id} value={String(p.id)}>{p.name} ({p.role})</SelectItem>
                    ))}
                    <SelectItem value="__add_new__" className="text-primary font-medium">
                      <span className="flex items-center gap-1"><UserPlus className="h-3 w-3" /> New Personnel</span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Batch 06C §22: per-activity photos while editing — already
                  attached ones shown (server-counted) + newly staged, max 3. */}
              <div className="mt-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <Label className="text-sm text-muted-foreground">
                    Photos ({countEntryAttachments(existingAttachments, entry.entryKey) + (entryPhotos[entry.entryKey] ?? []).length}/{MAX_ACTIVITY_PHOTOS}):
                  </Label>
                  <Button type="button" variant="outline" size="sm" className="h-7 gap-1"
                    disabled={activityPhotoCapacity(countEntryAttachments(existingAttachments, entry.entryKey), (entryPhotos[entry.entryKey] ?? []).length) <= 0}
                    onClick={() => { entryPhotoTargetRef.current = entry.entryKey; entryCameraInputRef.current?.click(); }}
                    data-testid={`button-entry-photo-camera-${idx}`}>
                    <Camera className="w-3.5 h-3.5" /> Camera
                  </Button>
                  <Button type="button" variant="outline" size="sm" className="h-7 gap-1"
                    disabled={activityPhotoCapacity(countEntryAttachments(existingAttachments, entry.entryKey), (entryPhotos[entry.entryKey] ?? []).length) <= 0}
                    onClick={() => { entryPhotoTargetRef.current = entry.entryKey; entryGalleryInputRef.current?.click(); }}
                    data-testid={`button-entry-photo-gallery-${idx}`}>
                    <ImageIcon className="w-3.5 h-3.5" /> Gallery
                  </Button>
                  <Button type="button" variant="outline" size="sm" className="h-7 gap-1"
                    disabled={activityPhotoCapacity(countEntryAttachments(existingAttachments, entry.entryKey), (entryPhotos[entry.entryKey] ?? []).length) <= 0}
                    onClick={() => { entryPhotoTargetRef.current = entry.entryKey; entryFileInputRef.current?.click(); }}
                    data-testid={`button-entry-photo-file-${idx}`}>
                    <Paperclip className="w-3.5 h-3.5" /> File
                  </Button>
                </div>
                {(existingAttachments.filter((a) => a.progressEntryKey === entry.entryKey).length > 0 || (entryPhotos[entry.entryKey] ?? []).length > 0) && (
                  <div className="flex gap-2 mt-1.5 flex-wrap">
                    {existingAttachments.filter((a) => a.progressEntryKey === entry.entryKey).map((a) => (
                      <img key={a.id} src={a.objectPath} alt={a.fileName} className="w-14 h-14 object-cover rounded-md border" />
                    ))}
                    {(entryPhotos[entry.entryKey] ?? []).map((file, pIdx) => (
                      <div key={pIdx} className="relative">
                        <img src={URL.createObjectURL(file)} alt={file.name} className="w-14 h-14 object-cover rounded-md border" />
                        <button type="button" className="absolute -top-1.5 -right-1.5 bg-destructive text-destructive-foreground rounded-full p-0.5"
                          onClick={() => removeEntryPhoto(entry.entryKey, pIdx)} data-testid={`button-remove-entry-photo-${idx}-${pIdx}`}>
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              </div>
              </div>
            </div>
          ))}
          {workType === "road" && (
            <>
              <input ref={entryCameraInputRef} type="file" accept="image/*" capture="environment" className="hidden"
                onChange={(e) => { addEntryPhotos(e.target.files); if (entryCameraInputRef.current) entryCameraInputRef.current.value = ""; }} />
              <input ref={entryGalleryInputRef} type="file" accept="image/*" multiple className="hidden"
                onChange={(e) => { addEntryPhotos(e.target.files); if (entryGalleryInputRef.current) entryGalleryInputRef.current.value = ""; }} />
              <input ref={entryFileInputRef} type="file" accept="image/*" multiple className="hidden"
                onChange={(e) => { addEntryPhotos(e.target.files); if (entryFileInputRef.current) entryFileInputRef.current.value = ""; }} />
            </>
          )}
          {workType === "road" && (
            <Button size="sm" variant="outline" className="w-full border-dashed" onClick={() => addRow('progress')} data-testid="button-add-progress-bottom">
              <Plus className="w-4 h-4 mr-1" /> Add Row
            </Button>
          )}
          {workType === "structure" && (
            <Button size="sm" variant="outline" className="w-full border-dashed" onClick={() => setStructureItems(prev => [...prev, { structureType: "Culvert", structureSubType: "Pipe Culvert", structureName: "", stage: "Excavation", itemOfWork: "Excavation", quantity: null, uom: "m³", remarks: "", boqItemId: null, dprConversionFactor: null, structureId: null }])} data-testid="button-add-structure-bottom">
              <Plus className="w-4 h-4 mr-1" /> Add Item
            </Button>
          )}
        </CardContent>
      </Card>

      <DprSiteActivitiesEditor
        activities={siteActivities}
        personnel={(personnelIncludingInactive ?? personnelList ?? []).map(person => ({
          id: person.id,
          name: person.name,
          isActive: Number(person.isActive ?? 1) !== 0,
        }))}
        layers={siteActivityLayers}
        disabled={isUploadingActivity}
        uploading={isUploadingActivity}
        onChange={setSiteActivities}
        onRemove={index => setSiteActivities(current => current.filter((_row, rowIndex) => rowIndex !== index))}
        onFileSelected={uploadSiteActivityAttachment}
        onRemoveAttachment={index => setSiteActivities(current => current.map((row, rowIndex) => rowIndex === index
          ? { ...row, attachment: null, fileName: null, objectPath: null, mimeType: null, fileSize: null }
          : row))}
      />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>Equipment Log</CardTitle>
          <Button size="sm" variant="outline" onClick={() => addRow('equipment')} data-testid="button-add-equipment">
            <Plus className="w-4 h-4 mr-1" /> Add Row
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {unlinkedDispatchedUsages.length > 0 && (
            <div
              className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 space-y-2 dark:border-blue-800 dark:bg-blue-950/20"
              data-testid="site-edit-open-dispatches"
            >
              <div>
                <p className="font-medium text-blue-900 dark:text-blue-200">Dispatched equipment ready to complete</p>
                <p className="text-xs text-blue-700 dark:text-blue-300">
                  These open Equipment &amp; Fleet records match this report's site and date.
                </p>
              </div>
              {unlinkedDispatchedUsages.map((usage) => {
                const master = masterForUsage(usage);
                const match = resolveOpenUsageRowMatch(usage, equipment, master);
                const isAmbiguous = match.kind === "ambiguous";
                const dieselIssued = usage.diesel ?? usage.dieselIssued;
                return (
                  <div
                    key={usage.id}
                    className={`flex flex-col gap-2 rounded-md border bg-background p-3 sm:flex-row sm:items-center sm:justify-between ${isAmbiguous ? "border-amber-300" : ""}`}
                  >
                    <div className="text-sm">
                      <p className="font-medium">
                        {master?.name || `Equipment #${usage.equipmentId}`}
                        {master?.registrationNumber ? ` (${master.registrationNumber})` : ""}
                      </p>
                      <p className="text-muted-foreground">
                        Opening {usage.openingReading ?? "—"}
                        {usage.startTime ? ` · Start ${usage.startTime}` : ""}
                        {dieselIssued != null ? ` · Diesel ${dieselIssued} L` : ""}
                        {usage.dieselSource ? ` · ${usage.dieselSource.replace(/_/g, " ")}` : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {master?.ownership === "hired"
                          ? `HIRED: ${master.vendorName || "VENDOR"}`
                          : `${companyShortName} OWN`}
                      </p>
                      {isAmbiguous && (
                        <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300" data-testid={`dispatch-ambiguity-${usage.id}`}>
                          Multiple unlinked DPR rows match this dispatch. Resolve the duplicate rows before linking; no row was selected automatically.
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      disabled={isAmbiguous}
                      onClick={() => useDispatchedUsage(usage)}
                      data-testid={`button-use-dispatch-${usage.id}`}
                    >
                      {isAmbiguous ? "Review duplicate rows" : "Use in this report"}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
          {equipment.map((entry, idx) => {
            const isTripBased = entry.entryType === "trip_based";
            const calculatedTotalKm = (entry.numberOfTrips && entry.tripDistance) ? entry.numberOfTrips * entry.tripDistance * 2 : 0;
            const isWaterTanker = (entry.machine || '').toUpperCase().includes('WATER') || (entry.machine || '').toUpperCase().includes('TANKER');

            const equipmentPickerSlot = (
              <div>
                <Label className="text-sm">Equipment</Label>
                <Select
                  value={entry.equipmentId ? String(entry.equipmentId) : ""}
                   // Ordinary editors cannot replace a linked plant row, but
                   // an authenticated admin may correct every equipment fact.
                   disabled={entry.plantUsageId != null && !ownerOverride}
                  onValueChange={(val) => {
                    const updated = [...equipment];
                    const selectedEquip = activeEquipment.find(e => e.id === Number(val));
                    if (selectedEquip) {
                      const wasExistingWithReading = !entry.isNew && entry.openingReading != null && entry.equipmentId !== selectedEquip.id;
                      if (entry.equipmentId !== selectedEquip.id) updated[idx].plantUsageId = null;
                      updated[idx].equipmentId = selectedEquip.id;
                      updated[idx].machine = selectedEquip.name;
                      updated[idx].vehicleNo = selectedEquip.registrationNumber || "";
                      if (updated[idx].isNew && updated[idx].editCreationKey) {
                        updated[idx] = withNewEquipmentWorkingDefault(
                          updated[idx],
                          { isNew: true },
                        );
                      }
                      if (selectedEquip.ownership !== "hired") {
                        updated[idx].entryType = "time_meter";
                        updated[idx].numberOfTrips = null;
                        updated[idx].tripDistance = null;
                        updated[idx].totalKm = null;
                      }
                      setEquipment(updated);
                      // 06Q: opening-reading continuity for rows added during
                      // this edit session (isNew). Existing historical rows are
                      // NEVER silently recalculated — changing equipment on an
                      // existing row asks for explicit confirmation first.
                      const creationKey = entry.editCreationKey;
                      const runContinuity = entry.isNew && creationKey
                        ? true
                        : wasExistingWithReading
                          ? window.confirm("You changed the equipment on an existing entry. Replace its stored Opening Reading with this equipment's latest prior closing reading? Cancel keeps the stored value.")
                          : false;
                      if (runContinuity && header.date) {
                        // Inclusive continuity carries a prior same-day segment
                        // into a newly selected, unlinked master row.
                        fetchLatestPriorClosing(selectedEquip.id, header.date, header.site, { inclusive: true }).then((latest) => {
                          if (latest.closingReading == null) return;
                          setEquipment(prev => {
                            const next = [...prev];
                            const row = next[idx];
                            // Stale guard: only apply if this row still shows
                            // this equipment. New rows only fill a blank
                            // opening (manual entry is never overwritten);
                            // confirmed existing-row changes replace it.
                            if (!row || row.equipmentId !== selectedEquip.id || row.plantUsageId != null
                              || row.editCreationKey !== creationKey
                              || row.persistedId !== entry.persistedId) return prev;
                            if (row.isNew && row.openingReading != null) return prev;
                            next[idx] = { ...row, openingReading: latest.closingReading };
                            return next;
                          });
                        });
                      }
                      return;
                    }
                    setEquipment(updated);
                  }}
                >
                  <SelectTrigger data-testid={`select-equipment-${idx}`}>
                    <SelectValue placeholder="Select equipment...">
                      {entry.equipmentId ? activeEquipment.find(eq => eq.id === entry.equipmentId)?.name || entry.machine : undefined}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {activeEquipment.map((eq) => (
                      <SelectItem key={eq.id} value={String(eq.id)}>
                        {eq.name} {eq.registrationNumber ? `(${eq.registrationNumber})` : ""} — {eq.ownership === "hired" ? `HIRED: ${eq.vendorName}` : `${companyShortName} OWN`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {entry.equipmentId && entry.vehicleNo && (
                  <p className="text-sm text-muted-foreground mt-1" data-testid={`text-equipment-reg-${idx}`}>Reg: {entry.vehicleNo}</p>
                )}
                {entry.plantUsageId != null && (
                  <Badge variant="outline" className="mt-1 bg-blue-50 text-blue-700 border-blue-200">
                    Linked dispatch #{entry.plantUsageId}
                  </Badge>
                )}
                {entry.plantUsageId != null && (() => {
                  const usage = openUsages.find((u) => u.id === entry.plantUsageId);
                  const handoff = usage && openUsageHandoffContext(usage);
                  return handoff ? <p className="mt-1 text-xs text-blue-700 dark:text-blue-300">{handoff}</p> : null;
                })()}
              </div>
            );
            const ownerTypeSlot = (
              <>
              {(() => {
                const selectedEquipForType = activeEquipment.find(e => e.id === entry.equipmentId);
                if (!selectedEquipForType || selectedEquipForType.ownership !== "hired") return null;
                return (
                  <div>
                    <Label className="text-sm">Entry type</Label>
                    <div className="flex items-center gap-2">
                      <Select
                        value={entry.entryType ?? "time_meter"}
                        onValueChange={(val) => {
                          const updated = [...equipment];
                          updated[idx].entryType = val;
                          if (val !== "trip_based") {
                            updated[idx].numberOfTrips = null;
                            updated[idx].tripDistance = null;
                            updated[idx].totalKm = null;
                          }
                          setEquipment(updated);
                        }}
                      >
                        <SelectTrigger data-testid={`select-entry-type-${idx}`} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="time_meter">Time / Meter Reading</SelectItem>
                          <SelectItem value="hourly">Hourly Hire</SelectItem>
                          <SelectItem value="daily">Daily Hire</SelectItem>
                          <SelectItem value="trip_based">Trip Based</SelectItem>
                          <SelectItem value="monthly">Monthly Hire</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                );
              })()}
              <div>
                <Label className="text-sm">Operator</Label>
                <Input
                  placeholder="Operator name"
                  value={entry.operator}
                  onChange={(e) => {
                    const updated = [...equipment];
                    updated[idx].operator = e.target.value;
                    setEquipment(updated);
                  }}
                  className="uppercase"
                  data-testid={`input-operator-${idx}`}
                />
              </div>
              </>
            );
            const dieselSourceSlot = (
              <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <Label className="text-sm">Diesel source</Label>
                  <Select
                    value={entry.dieselSource ?? ""}
                     disabled={entry.plantUsageId != null && !ownerOverride}
                    onValueChange={(value) => {
                      const updated = [...equipment];
                      updated[idx] = transitionDieselSource(updated[idx], value);
                      setEquipment(updated);
                    }}
                  >
                    <SelectTrigger data-testid={`select-diesel-source-${idx}`}>
                      <SelectValue placeholder="Select diesel source" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="plant_stock">Plant Stock</SelectItem>
                      <SelectItem value="direct_purchase">Direct Site Purchase</SelectItem>
                      <SelectItem value="contractor">Contractor</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {entry.dieselSource === "direct_purchase" && (
                  <>
                    <div>
                      <Label className="text-sm">Fuel station</Label>
                      <Input
                        placeholder="HP / BPCL"
                        value={entry.fuelStation ?? ""}
                        onChange={(e) => {
                          const updated = [...equipment];
                          updated[idx].fuelStation = e.target.value;
                          setEquipment(updated);
                        }}
                        className="uppercase"
                        data-testid={`input-fuel-station-${idx}`}
                      />
                    </div>
                    <div>
                      <Label className="text-sm">Bill no.</Label>
                      <Input
                        placeholder="Receipt #"
                        value={entry.billNumber ?? ""}
                        onChange={(e) => {
                          const updated = [...equipment];
                          updated[idx].billNumber = e.target.value.toUpperCase();
                          setEquipment(updated);
                        }}
                        className="uppercase"
                        data-testid={`input-bill-number-${idx}`}
                      />
                    </div>
                    <div>
                      <Label className="text-sm">Amount (Rs)</Label>
                      <Input
                        type="number"
                        step="0.01"
                        placeholder="0"
                        value={entry.amountPaid ?? ""}
                        onChange={(e) => {
                          const updated = [...equipment];
                          updated[idx].amountPaid = e.target.value ? parseFloat(e.target.value) : null;
                          setEquipment(updated);
                        }}
                        data-testid={`input-amount-paid-${idx}`}
                      />
                    </div>
                  </>
                )}
              </div>
              {isTripBased && (
                <>
                  <p className="text-sm font-semibold text-muted-foreground border-b pb-1">Trip Based Entry</p>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div>
                      <Label className="text-sm">No. of Trips</Label>
                      <Input
                        type="number"
                        step="1"
                        placeholder="0"
                        value={entry.numberOfTrips ?? ""}
                        onChange={(e) => {
                          const updated = [...equipment];
                          updated[idx].numberOfTrips = e.target.value ? parseInt(e.target.value) : null;
                          const trips = updated[idx].numberOfTrips || 0;
                          const dist = updated[idx].tripDistance || 0;
                          updated[idx].totalKm = trips * dist * 2;
                          setEquipment(updated);
                        }}
                        data-testid={`input-equipment-trips-${idx}`}
                      />
                    </div>
                    <div>
                      <Label className="text-sm">Trip distance (km one-way)</Label>
                      <Input
                        type="number"
                        step="0.1"
                        placeholder="0"
                        value={entry.tripDistance ?? ""}
                        onChange={(e) => {
                          const updated = [...equipment];
                          updated[idx].tripDistance = e.target.value ? parseFloat(e.target.value) : null;
                          const trips = updated[idx].numberOfTrips || 0;
                          const dist = updated[idx].tripDistance || 0;
                          updated[idx].totalKm = trips * dist * 2;
                          setEquipment(updated);
                        }}
                        data-testid={`input-equipment-trip-distance-${idx}`}
                      />
                    </div>
                    <div>
                      <Label className="text-sm">Total KM (round trip)</Label>
                      <div className="bg-primary/10 px-3 py-2 rounded border border-primary/20 font-semibold text-primary text-sm" data-testid={`display-total-km-${idx}`}>
                        {calculatedTotalKm > 0 ? `${calculatedTotalKm.toFixed(1)} km` : "-"}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {isWaterTanker && (
                <>
                  <p className="text-sm font-semibold text-blue-600 border-b border-blue-200 pb-1">Water Delivery</p>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div>
                      <Label className="text-sm">Water quantity (liters)</Label>
                      <Input
                        type="number"
                        step="1"
                        placeholder="0"
                        value={entry.waterQuantity ?? ""}
                        onChange={(e) => {
                          const updated = [...equipment];
                          updated[idx].waterQuantity = e.target.value ? parseFloat(e.target.value) : null;
                          setEquipment(updated);
                        }}
                        data-testid={`input-equipment-water-qty-${idx}`}
                      />
                    </div>
                    <div>
                      <Label className="text-sm">No. of Trips</Label>
                      <Input
                        type="number"
                        step="1"
                        placeholder="0"
                        value={entry.numberOfTrips ?? ""}
                        onChange={(e) => {
                          const updated = [...equipment];
                          updated[idx].numberOfTrips = e.target.value ? parseInt(e.target.value) : null;
                          setEquipment(updated);
                        }}
                        data-testid={`input-equipment-water-trips-${idx}`}
                      />
                    </div>
                  </div>
                </>
              )}
              </>
            );
            const stoppageSlot = (
              <BreakdownStoppageEditor usageStatus={entry.usageStatus} companyShortName={companyShortName}
                draftOnly={isDraftMode}
                value={entry.breakdowns ?? []}
                onChange={(breakdowns) => setEquipment(rows => rows.map((row, rowIndex) => rowIndex === idx ? { ...row, breakdowns } : row))}
                testId={`edit-equipment-breakdown-${idx}`}
              />
            );
            const rowIdentity = equipmentEditIdentity(entry);
            const visible = isVisibleEquipmentRow({ ...entry });
            return (
            <EquipmentRowRemove key={rowIdentity ?? idx} identity={rowIdentity} index={idx}
              label={entry.machine?.trim() || `Equipment ${idx + 1}`} disabled={equipment.length <= 1}
              onRemove={() => {
                const latest = equipmentRowsRef.current;
                const currentIndex = resolveEquipmentRemovalIndex(latest, rowIdentity, equipmentEditIdentity);
                if (rowIdentity != null && currentIndex >= 0 && latest.length > 1) removeRow("equipment", currentIndex, rowIdentity);
              }}>
            {({ action, prompt, dismiss }) => <div className="p-4 border rounded-lg bg-muted/30 space-y-4 transition-all duration-500" data-dpr-row-key={dprRowKey("equipment", idx)}
              data-dpr-equipment-identity={JSON.stringify([entry.persistedId, entry.equipmentId, entry.plantUsageId, entry.machine, entry.vehicleNo, entry.openingReading, entry.startTime])}
              data-testid={"equipment-row-" + idx}>
              {/* The compact card hides itself for untouched placeholders; their
                  picker must remain available until an actual row is identified. */}
              {!visible && equipmentPickerSlot}
              {!visible && <div className="rounded-lg border bg-background">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="text-sm font-medium">Equipment {idx + 1}</span>{action}
                </div>{prompt}
              </div>}
                <DprEquipmentCompact
                  row={entry}
                  headerActionSlot={visible ? action : undefined}
                  headerConfirmationSlot={visible ? prompt : undefined}
                  onToggle={dismiss}
                  equipment={activeEquipment.find((item) => item.id === entry.equipmentId)}
                  hideIdentity
                  sectionPresentation
                  equipmentPickerSlot={visible ? equipmentPickerSlot : undefined}
                  ownerTypeSlot={ownerTypeSlot}
                  dieselSourceSlot={dieselSourceSlot}
                  stoppageSlot={stoppageSlot}
                  index={idx}
                  beforeDate={header.date}
                  site={header.site}
                  boqItems={siteBoqItems}
                  activityIds={todaysResourceActivities(progress)}
                  suggestNewRow={entry[resourceSuggestion] != null && entry.persistedId == null}
                  programmeBars={progress.flatMap((entry) => !entry.noSiteWork && entry.programmeBarId != null && entry.boqItemId != null ? [{
                    id: entry.programmeBarId,
                    boqItemId: entry.boqItemId,
                    reachLabel: [entry.chainageFrom, entry.chainageTo].filter(Boolean).join("–") || null,
                    side: entry.side || null,
                  }] : [])}
                    enableTankContinuity={!isSubmittedCorrection && entry.dieselSource === "plant_stock"}
                   historicalCorrection={isSubmittedCorrection}
                   allowLinkedSourceEdit={canOverrideGeometry}
                   onChange={(patch) => setEquipment((rows) => rows.map((row, rowIndex) => rowIndex === idx ? { ...row, ...patch } as EquipmentEntry : row))}
                  onWorkAssignmentChange={(activitySegments, source) => setEquipment((rows) => rows.map((row, rowIndex) => rowIndex === idx ? {
                    ...row,
                    activitySegments,
                    activityAllocations: undefined,
                    resourceScope: null,
                    [resourceSuggestion]: source === "suggestion" ? "suggested" : "manual",
                    workAssignmentEdited: true,
                  } : row))}
                />
            </div>}
            </EquipmentRowRemove>
            );
          })}
          <div className="p-4 bg-primary/5 border border-primary/20 rounded-lg">
            <p className="text-sm text-muted-foreground">Total Diesel</p>
            <p className="text-2xl font-bold text-primary">{getTotalDiesel().toFixed(3)} L</p>
          </div>
          <Button size="sm" variant="outline" className="w-full border-dashed" onClick={() => addRow('equipment')} data-testid="button-add-equipment-bottom">
            <Plus className="w-4 h-4 mr-1" /> Add Row
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>Labour Strength</CardTitle>
          <Button size="sm" variant="outline" onClick={() => addRow('labour')} data-testid="button-add-labour">
            <Plus className="w-4 h-4 mr-1" /> Add Row
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {labour.map((entry, idx) => (
            <div key={idx} className="grid grid-cols-2 md:grid-cols-7 gap-3 p-4 border rounded-lg bg-muted/30 [&_label]:text-xs [&_label]:normal-case [&_label]:text-slate-700 dark:[&_label]:text-slate-200 [&_input]:placeholder:text-slate-500" data-dpr-row-key={dprRowKey("labour", idx)} data-testid={"labour-row-" + idx}>
              <div>
                <Label className="text-sm">Category</Label>
                <Select
                  value={entry.category}
                  onValueChange={(val) => {
                    const updated = [...labour];
                    updated[idx].category = val;
                    setLabour(updated);
                  }}
                >
                  <SelectTrigger data-testid={`select-labour-category-${idx}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LABOUR_CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-sm">Gender</Label>
                <Select
                  value={entry.gender}
                  onValueChange={(val) => {
                    const updated = [...labour];
                    updated[idx].gender = val;
                    setLabour(updated);
                  }}
                >
                  <SelectTrigger data-testid={`select-labour-gender-${idx}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GENDER_OPTIONS.map(g => <SelectItem key={g} value={g}>{g}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-sm">Count</Label>
                <Input
                  type="number"
                  min="0"
                  value={entry.count ?? ""}
                  onChange={(e) => {
                    const updated = [...labour];
                    updated[idx].count = e.target.value === "" ? null : Number(e.target.value);
                    setLabour(updated);
                  }}
                  data-testid={`input-labour-count-${idx}`}
                />
              </div>
              <LabourHoursInput value={entry.hours} contractor={entry.contractor} rowIndex={idx}
                onChange={hours => setLabour(rows => rows.map((row, i) => i === idx ? { ...row, hours } : row))} />
              <div>
                <Label className="text-sm">Task/Work</Label>
                <Input
                  placeholder="e.g. Spreading WMM"
                  value={entry.task}
                  onChange={(e) => {
                    const updated = [...labour];
                    updated[idx].task = e.target.value;
                    setLabour(updated);
                  }}
                  className="uppercase"
                  data-testid={`input-labour-task-${idx}`}
                />
              </div>
              <div>
                <Label className="text-sm">Contractor / gang</Label>
                <LabourContractorInput value={entry.contractor} rowIndex={idx} site={header.site}
                  suggestions={labour.map(row => row.contractor)}
                  onChange={contractor => setLabour(rows => rows.map((row, i) => i === idx ? { ...row, contractor } : row))} />
              </div>
              <div className="flex items-end">
                <Button 
                  size="icon" 
                  variant="ghost" 
                  onClick={() => removeRow('labour', idx)}
                  disabled={labour.length === 1}
                  data-testid={`button-remove-labour-${idx}`}
                >
                  <Trash2 className="w-4 h-4 text-destructive" />
                </Button>
              </div>
                <div className="col-span-2 md:col-span-7">
                  <Label className="text-sm text-muted-foreground">Link to work item (optional)</Label>
                  <ResourceWorkItemSelect row={entry} items={dprBoqItemsForMapping} activityIds={todaysResourceActivities(progress)}
                    testId={`select-labour-boqitem-${idx}`}
                    onChange={value => setLabour(rows => rows.map((row, index) => index === idx ? chooseResourceItem(row, value) : row))} />
                </div>
              <div className="col-span-2 md:col-span-7">
                <LabourWorkerNames names={entry.workerNames} count={entry.count} rowIndex={idx}
                  onChange={workerNames => setLabour(rows => rows.map((row, i) => i === idx ? { ...row, workerNames } : row))} />
              </div>
            </div>
          ))}
          <Button size="sm" variant="outline" className="w-full border-dashed" onClick={() => addRow('labour')} data-testid="button-add-labour-bottom">
            <Plus className="w-4 h-4 mr-1" /> Add Row
          </Button>
        </CardContent>
      </Card>

      {/* Materials */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-orange-600">Materials Log</CardTitle>
          <Button size="sm" variant="outline" onClick={addMaterial} data-testid="button-add-material-top">
            <Plus className="w-4 h-4 mr-1" /> Add
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* 06T §5: today's Site Material Trips — read-only, so engineers
              never re-enter bulk deliveries that already exist as trips. */}
          {header.site && header.date && (
            <DprDayTripsPanel siteName={header.site} date={header.date} testIdPrefix="edit-materials" />
          )}
          {materials.length === 0 ? (
            <p className="text-muted-foreground text-sm text-center py-4">No manually-added materials for today.</p>
          ) : (
            materials.map((m, idx) => (
              <div key={idx} className="grid grid-cols-1 md:grid-cols-8 gap-3 items-end p-4 bg-muted/30 rounded-lg relative transition-all duration-500" data-dpr-row-key={dprRowKey("materials", idx)} data-testid={`material-row-${idx}`}>
                <Button size="icon" variant="ghost" className="absolute right-0 top-0 text-muted-foreground hover:text-destructive" onClick={() => removeMaterial(idx)} data-testid={`button-remove-material-${idx}`}>
                  <Trash2 className="w-4 h-4" />
                </Button>
                <div>
                  <Label>Type</Label>
                  <Select value={m.type} onValueChange={(v) => updateMaterial(idx, 'type', v)}>
                    <SelectTrigger data-testid={`select-material-type-${idx}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Received">Received</SelectItem>
                      <SelectItem value="Issued">Issued</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="md:col-span-2">
                  <Label>Material</Label>
                  <Input placeholder="e.g. 20MM AGGREGATE" value={m.material} onChange={e => updateMaterial(idx, 'material', e.target.value)} data-testid={`input-material-name-${idx}`} />
                </div>
                <div>
                  <Label>Qty</Label>
                  <Input type="number" step="0.001" placeholder="0" value={m.quantity ?? ''} onChange={e => updateMaterial(idx, 'quantity', e.target.value ? parseFloat(e.target.value) : null)} data-testid={`input-material-qty-${idx}`} />
                </div>
                <div>
                  <Label>UOM</Label>
                  <Input placeholder="CFT/MT" value={m.uom} onChange={e => updateMaterial(idx, 'uom', e.target.value.toUpperCase())} className="uppercase" data-testid={`input-material-uom-${idx}`} />
                </div>
                <div>
                  <Label>Vehicle no.</Label>
                  <Input placeholder="Vehicle number" value={m.vehicleNumber} onChange={e => updateMaterial(idx, 'vehicleNumber', e.target.value)} data-testid={`input-material-vehicle-${idx}`} />
                </div>
                <div>
                  <Label>Supplier</Label>
                  <Input placeholder="Supplier name" value={m.supplier} onChange={e => updateMaterial(idx, 'supplier', e.target.value)} data-testid={`input-material-supplier-${idx}`} />
                </div>
                <div>
                  <Label>Location</Label>
                  <Input placeholder="Location" value={m.location} onChange={e => updateMaterial(idx, 'location', e.target.value)} data-testid={`input-material-location-${idx}`} />
                </div>
                <div>
                  <Label>Receipt no.</Label>
                  <Input placeholder="Receipt number" value={m.receiptNumber} onChange={e => updateMaterial(idx, 'receiptNumber', e.target.value.toUpperCase())} className="uppercase" data-testid={`input-material-receipt-${idx}`} />
                </div>
                <div className="md:col-span-8">
                  <Label className="text-sm text-muted-foreground">Link to work item (optional)</Label>
                  <ResourceWorkItemSelect row={m} items={dprBoqItemsForMapping} activityIds={todaysResourceActivities(progress)}
                    testId={`select-material-boqitem-${idx}`}
                    onChange={value => setMaterials(rows => rows.map((row, index) => index === idx ? chooseResourceItem(row, value) : row))} />
                </div>
              </div>
            ))
          )}
          {materials.length > 0 && (
            <Button variant="outline" className="w-full border-dashed" onClick={addMaterial} data-testid="button-add-material-bottom">
              <Plus className="w-4 h-4 mr-1" /> Add Material
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Site Purchases */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-teal-600">Site Purchases</CardTitle>
          <Button size="sm" variant="outline" onClick={addSitePurchase} data-testid="button-add-site-purchase-top">
            <Plus className="w-4 h-4 mr-1" /> Add
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {sitePurchases.length === 0 ? (
            <p className="text-muted-foreground text-sm text-center py-4">No site purchases added.</p>
          ) : (
            sitePurchases.map((sp, idx) => (
              <div key={idx} className="grid grid-cols-1 md:grid-cols-7 gap-3 items-end p-4 bg-muted/30 rounded-lg relative">
                <Button size="icon" variant="ghost" className="absolute right-0 top-0 text-muted-foreground hover:text-destructive" onClick={() => removeSitePurchase(idx)} data-testid={`button-remove-site-purchase-${idx}`}>
                  <Trash2 className="w-4 h-4" />
                </Button>
                <div className="md:col-span-2">
                  <Label>Item description</Label>
                  <Input placeholder="e.g. Diesel for cleaning" value={sp.itemDescription} onChange={e => updateSitePurchase(idx, 'itemDescription', e.target.value)} data-testid={`input-site-purchase-item-${idx}`} />
                </div>
                <div>
                  <Label>Vendor</Label>
                  <Input placeholder="e.g. Local Fuel Station" value={sp.vendor} onChange={e => updateSitePurchase(idx, 'vendor', e.target.value)} data-testid={`input-site-purchase-vendor-${idx}`} />
                </div>
                <div>
                  <Label>Bill no.</Label>
                  <Input placeholder="e.g. INV-001" value={sp.billNo} onChange={e => updateSitePurchase(idx, 'billNo', e.target.value.toUpperCase())} className="uppercase" data-testid={`input-site-purchase-bill-${idx}`} />
                </div>
                <div>
                  <Label>Amount</Label>
                  <Input type="number" step="0.01" placeholder="0.00" value={sp.amount ?? ''} onChange={e => updateSitePurchase(idx, 'amount', e.target.value ? parseFloat(e.target.value) : null)} data-testid={`input-site-purchase-amount-${idx}`} />
                </div>
                <div>
                  <Label>Qty</Label>
                  <Input type="number" step="0.01" placeholder="0" value={sp.quantity ?? ''} onChange={e => updateSitePurchase(idx, 'quantity', e.target.value ? parseFloat(e.target.value) : null)} data-testid={`input-site-purchase-qty-${idx}`} />
                </div>
                <div>
                  <Label>UOM</Label>
                  <Input placeholder="Litres/Nos" value={sp.uom} onChange={e => updateSitePurchase(idx, 'uom', e.target.value.toUpperCase())} className="uppercase" data-testid={`input-site-purchase-uom-${idx}`} />
                </div>
              </div>
            ))
          )}
          {sitePurchases.length > 0 && (
            <Button variant="outline" className="w-full border-dashed" onClick={addSitePurchase} data-testid="button-add-site-purchase-bottom">
              <Plus className="w-4 h-4 mr-1" /> Add Site Purchase
            </Button>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end gap-4 pt-4">
        <Button variant="outline" onClick={() => setLocation(editBackHref)} data-testid="button-cancel">
          Cancel
        </Button>
        {isDraftMode ? (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={handleDraftSave}
              disabled={draftSaveMutation.isPending || submitDraftMutation.isPending || isUploadingActivity}
              className="gap-2"
              data-testid="button-save-bottom"
            >
              {draftSaveMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Save Progress
            </Button>
            {isEditFormComplete() && (
              <Button
                onClick={handleSubmitDraft}
                disabled={submitDraftMutation.isPending || draftSaveMutation.isPending || isUploadingActivity}
                className="gap-2 bg-green-600 hover:bg-green-700 text-white"
                data-testid="button-submit-dpr-bottom"
              >
                {submitDraftMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Submit DPR
              </Button>
            )}
          </div>
        ) : (
          <Button onClick={handleSave} disabled={updateMutation.isPending || correctionBusy || awaitingCorrectionApproval} className="gap-2" data-testid="button-save-bottom">
            {updateMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save Changes
          </Button>
        )}
      </div>

      <Dialog open={addPersonnelOpen} onOpenChange={setAddPersonnelOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Add new personnel</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <Label>Name</Label>
              <Input
                value={newPersonnelName}
                onChange={(e) => setNewPersonnelName(e.target.value)}
                placeholder="Full name"
                className="uppercase"
                data-testid="input-new-personnel-name"
              />
            </div>
            <div>
              <Label>Role</Label>
              <Select value={newPersonnelRole} onValueChange={setNewPersonnelRole}>
                <SelectTrigger data-testid="select-new-personnel-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PERSONNEL_ROLES.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Phone (optional)</Label>
              <Input
                value={newPersonnelPhone}
                onChange={(e) => setNewPersonnelPhone(e.target.value)}
                placeholder="Phone number"
                className="uppercase"
                data-testid="input-new-personnel-phone"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddPersonnelOpen(false)}>Cancel</Button>
            <Button
              disabled={!newPersonnelName.trim() || createPersonnelMutation.isPending}
              onClick={() => createPersonnelMutation.mutate({
                name: newPersonnelName.trim(),
                role: newPersonnelRole,
                phone: newPersonnelPhone.trim() || undefined,
              })}
              data-testid="button-save-new-personnel"
            >
              {createPersonnelMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Batch 04: consolidated submit-readiness panel */}
      <DprReadinessDialog
        readiness={readiness}
        onClose={() => setReadiness(null)}
        onSubmitAnyway={() => {
          if (!validateDieselBeforeSave()) return;
          if (validateCutFillForFinal()) submitDraftMutation.mutate(buildPayload());
        }}
        onSaveDraft={handleDraftSave}
        onAdvisoryIssue={(issue) => {
          setReadiness(null);
          window.setTimeout(() => focusReadinessIssue(issue), 80);
        }}
      />

      <Dialog open={incidentalConfirm != null} onOpenChange={(open) => { if (!open) setIncidentalConfirm(null); }}>
        <DialogContent data-testid="dialog-incidental-confirm">
          <DialogHeader>
            <DialogTitle>Mark this activity as Incidental?</DialogTitle>
            <DialogDescription>
              This activity currently contributes {incidentalConfirm?.qty ?? 0} {incidentalConfirm?.uom ?? ""} to BOQ progress.
              Marking it Incidental removes that quantity from BOQ/RA progress while keeping the physical work record and chainage.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIncidentalConfirm(null)}>Cancel</Button>
            <Button
              onClick={() => {
                if (!incidentalConfirm) return;
                const idx = incidentalConfirm.idx;
                setProgress((prev) => prev.map((p, i) => i === idx
                  ? { ...p, isIncidental: true, reworkNoNewMaterial: false, noSiteWork: false }
                  : p));
                setIncidentalConfirm(null);
              }}
              data-testid="button-confirm-mark-incidental"
            >
              Mark Incidental
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
