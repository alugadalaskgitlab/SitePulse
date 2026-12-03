import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { usePersistedFilters } from "@/hooks/use-persisted-filters";
import { Link, useLocation, useSearch } from "wouter";
import { useBeforeUnload } from "@/hooks/use-before-unload";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useOrigin } from "@/hooks/use-origin";
import { useAutosave } from "@/hooks/use-autosave";
import { DraftRestoreBanner } from "@/components/DraftRestoreBanner";
import { AutoSaveIndicator } from "@/components/AutoSaveIndicator";
import { ChevronLeft, ChevronRight, Plus, Package, Loader2, Edit, Trash2, Download, Printer, AlertTriangle, ShieldAlert, Camera, X, ImagePlus, History, Ban, CheckCircle2, FileWarning, Lock } from "lucide-react";
import { EditPermissionButton } from "@/components/EditPermissionButton";
import CancelDialog from "@/components/CancelDialog";
import HistoryDialog from "@/components/HistoryDialog";
import AuditHistoryButton from "@/components/AuditHistoryButton";
import { AttachmentUploader } from "@/components/AttachmentUploader";
import { AttachmentGallery } from "@/components/AttachmentGallery";
import { MaterialReceiptSlipActions } from "@/components/MaterialReceiptSlipActions";
import { SavedByLine } from "@/components/SavedByLine";
import { purchaseReceiptDefaults, purchaseReceiptDate } from "@/lib/purchaseReceiptDefaults";
import { VendorMasterNamePicker } from "@/components/VendorMasterNamePicker";
import type { ExistingTripVendor } from "@/components/trip-role-utils";
import { useUpload } from "@/hooks/use-upload";
import * as XLSX from "xlsx";
import { dieselRequisitionNo } from "@shared/dieselRequisitionNo";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth-context";
import { useFeatureFlags } from "@/lib/featureFlags";
import { format } from "date-fns";
import type { Party, PlantMaterial, MaterialReceipt, StockLedgerEntry } from "@shared/schema";
import { UOM_OPTIONS } from "@shared/schema";
import { normalizeWeightUnit } from "@shared/stockUnits";
import { materialReceiptTransactionDate } from "@shared/materialReceiptDates";
import { decidePiAutoSelect, submitBlockedByPi, showPiIndentBlock, showPiPendingBadge, showRegulariseIndentNotice, receiptClosureStatus } from "@shared/dieselReceiptSource";
import { stockOwnerLabel } from "@shared/stockOwnerLabel";
import { isPartyNonPurchaseReceipt } from "@shared/materialReceiptParty";
import { formatPersonName } from "@shared/personName";
import { convertStockQuantity, stockUnitForMaterial } from "@shared/stockUnits";
import type { DieselReceiptState } from "@shared/dieselReceiptStatus";
import { materialTankLabel } from "@shared/materialMasterFields";
import { formatEnteredByDisplay, type MaterialReceiptSlipData } from "@/lib/materialReceiptSlipTypes";
import { dieselTotalIssued } from "@/lib/dieselIssued";

function invalidateDieselRequirementQueries() {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements"] }),
    queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements/receipt-status"] }),
    queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements/summary"] }),
  ]);
}

export default function PlantMaterialReceipts() {
  const { toast } = useToast();
  const { getPlantBackLink } = useOrigin();
  const { featureCan, user } = useAuth();
  const { companyName, companyInfo, logoFile, companyShortName, defaultPlantName, ownCompanyPartyId } = useFeatureFlags();
  const canCreate = featureCan("plant_receipts", "add");
  const canEdit = featureCan("plant_receipts", "edit");
  const canDirectEditSubmittedReceipt = canEdit;
  const canExport = featureCan("plant_receipts", "export");
  const backLink = getPlantBackLink({ defaultTab: "operations" });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingReceipt, setEditingReceipt] = useState<MaterialReceipt | null>(null);
  // React Query's isPending state is updated after the click handler returns.
  // Keep a synchronous guard as well so two same-tick clicks can never enqueue
  // two receipt requests before the disabled button has rendered.
  const submitLockRef = useRef(false);
  const [submissionLocked, setSubmissionLocked] = useState(false);
  const [submissionFeedback, setSubmissionFeedback] = useState<{
    kind: "success" | "error";
    title: string;
    description: string;
  } | null>(null);
  const [savedReceiptForSlip, setSavedReceiptForSlip] = useState<any | null>(null);
  const [savedReceiptAction, setSavedReceiptAction] = useState<"created" | "updated" | null>(null);
  const submittedSummaryRef = useRef<{ date: string; quantity: string; uom: string } | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  // Photos are staged locally while creating a new receipt (no DB id yet to
  // link an attachment to), then uploaded in one batch once the receipt is saved.
  const [stagedPhotos, setStagedPhotos] = useState<File[]>([]);
  const { uploadFile } = useUpload();
  const receiptCameraInputRef = useRef<HTMLInputElement>(null);
  const receiptGalleryInputRef = useRef<HTMLInputElement>(null);
  const addStagedReceiptPhotos = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const MAX_FILE_SIZE = 15 * 1024 * 1024;
    const valid = Array.from(files).filter((f) => {
      if (f.size > MAX_FILE_SIZE) {
        toast({ title: "File too large", description: `${f.name} exceeds 15MB.`, variant: "destructive" });
        return false;
      }
      if (!f.type.startsWith("image/") && f.type !== "application/pdf") {
        toast({ title: "Unsupported file", description: `${f.name} must be an image or PDF.`, variant: "destructive" });
        return false;
      }
      return true;
    });
    setStagedPhotos((prev) => [...prev, ...valid]);
  };
  const removeStagedReceiptPhoto = (idx: number) => setStagedPhotos((prev) => prev.filter((_, i) => i !== idx));
  const uploadStagedReceiptPhotos = async (receiptId: number) => {
    for (const file of stagedPhotos) {
      const uploadResponse = await uploadFile(file);
      if (!uploadResponse) continue;
      try {
        await apiRequest("POST", "/api/attachments", {
          moduleType: "material_receipt",
          linkedRecordId: receiptId,
          materialId: materialId ? Number(materialId) : null,
          fileName: file.name,
          objectPath: uploadResponse.objectPath,
          mimeType: file.type || "application/octet-stream",
          fileSize: file.size,
          docType: "challan",
        });
      } catch {
        toast({ title: "Some photos failed to attach", description: file.name, variant: "destructive" });
      }
    }
    setStagedPhotos([]);
  };

  // Deep-link highlight support: ?highlight=<receiptId>
  // Deep-link edit support: ?edit=<receiptId>
  const searchString = useSearch();
  const highlightId = useMemo(() => {
    const params = new URLSearchParams(searchString);
    const v = params.get("highlight");
    return v ? parseInt(v, 10) : null;
  }, [searchString]);
  const editId = useMemo(() => {
    const params = new URLSearchParams(searchString);
    const v = params.get("edit");
    return v ? parseInt(v, 10) : null;
  }, [searchString]);
  const autoOpenParams = useMemo(() => {
    const params = new URLSearchParams(searchString);
    if (!params.get("autoOpen")) return null;
    return {
      date: params.get("date") ?? "",
      plantName: params.get("plant") ?? "",
      piRef: params.get("piRef") ?? "",
      piItemId: params.get("piItemId") ? parseInt(params.get("piItemId")!, 10) : null,
      materialId: params.get("materialId") ?? "",
      qty: params.get("qty") ?? "",
      supplier: params.get("supplier") ?? "",
      uom: params.get("uom") ?? "",
      partyId: params.get("partyId") ?? "",
      // 06M-C: link a Diesel receipt back to its Daily Diesel Purchase
      dieselReqId: params.get("dieselReqId") ? parseInt(params.get("dieselReqId")!, 10) : null,
    };
  }, [searchString]);
  const autoOpenKey = useMemo(
    () => autoOpenParams ? JSON.stringify(autoOpenParams) : null,
    [autoOpenParams],
  );
  const highlightRowRef = useRef<HTMLDivElement | null>(null);
  const [localHighlightId, setLocalHighlightId] = useState<number | null>(null);
  const [autoEditDone, setAutoEditDone] = useState(false);
  const [handledAutoOpenKey, setHandledAutoOpenKey] = useState<string | null>(null);

  const { data: materials } = useQuery<PlantMaterial[]>({
    queryKey: ["/api/plant-module/materials"],
  });
  // When true the receipt dialog was opened from a PI "Record Receipt" link — indent ref is locked
  const [indentLockedFromPi, setIndentLockedFromPi] = useState(false);
  useEffect(() => {
    if (highlightId != null) {
      setLocalHighlightId(highlightId);
      setExpandedIds(prev => { const s = new Set(prev); s.add(highlightId); return s; });
    }
  }, [highlightId]);
  // Filter state — date filters are session-only (not persisted) to avoid
  // hiding historical data on the next plain visit. Non-date filters are
  // persisted via usePersistedFilters so the page re-opens with the last-used set.
  const [filterDateFrom, setFilterDateFrom] = useState("");
  const [filterDateTo, setFilterDateTo] = useState("");

  const [receiptPersistedFilters, setReceiptPersistedFilters, resetReceiptPersistedFilters] = usePersistedFilters(
    "plant-material-receipts:filters:v1",
    {
      filterPartyId: "all",
      filterMaterialId: "all",
      filterUnapprovedIndent: false,
    },
  );
  const filterPartyId = receiptPersistedFilters.filterPartyId;
  const filterMaterialId = receiptPersistedFilters.filterMaterialId;
  const filterUnapprovedIndent = receiptPersistedFilters.filterUnapprovedIndent as boolean;
  const setFilterPartyId = (v: string) => setReceiptPersistedFilters((f) => ({ ...f, filterPartyId: v }));
  const setFilterMaterialId = (v: string) => setReceiptPersistedFilters((f) => ({ ...f, filterMaterialId: v }));
  const setFilterUnapprovedIndent = (v: boolean) => setReceiptPersistedFilters((f) => ({ ...f, filterUnapprovedIndent: v }));

  // Stock is a current balance, not a historical balance as of the date filter.
  // No site filter exists on this receipt log; avoid showing global figures when
  // a party/indent filter would make the adjacent receipt totals narrower.
  const selectedDieselMaterial = materials?.find(
    m => String(m.id) === filterMaterialId && /^(diesel|hsd)$/i.test(m.name.trim()),
  );
  const showDieselFigures = !!selectedDieselMaterial && filterPartyId === "all" && !filterUnapprovedIndent;
  const { data: dieselBalances, isPending: balancesPending, isFetching: balancesFetching, isError: balancesError } = useQuery<
    { materialId: number; balance: number; uom: string | null }[]
  >({
    queryKey: ["/api/plant-module/stock-balances"],
    enabled: showDieselFigures,
  });
  const { data: dieselLedger, isPending: ledgerPending, isFetching: ledgerFetching, isError: ledgerError } = useQuery<StockLedgerEntry[]>({
    queryKey: ["/api/plant-module/stock-ledger", selectedDieselMaterial?.id, filterDateFrom, filterDateTo],
    queryFn: async () => {
      const params = new URLSearchParams({ materialId: String(selectedDieselMaterial!.id) });
      if (filterDateFrom) params.set("dateFrom", filterDateFrom);
      if (filterDateTo) params.set("dateTo", filterDateTo);
      const response = await fetch(`/api/plant-module/stock-ledger?${params}`);
      if (!response.ok) throw new Error(`Diesel issue data unavailable (${response.status})`);
      return response.json();
    },
    enabled: showDieselFigures,
  });
  const isLiters = (uom: string | null | undefined) => !!uom && /^(l|liters?|ltr|ltrs)$/i.test(uom.trim());
  const stockRows = dieselBalances?.filter(row => row.materialId === selectedDieselMaterial?.id) ?? [];
  const scopedLedger = dieselLedger?.filter(row => row.materialId === selectedDieselMaterial?.id) ?? [];
  const stockInvalid = stockRows.some(row => !isLiters(row.uom) || !Number.isFinite(Number(row.balance)));
  const issuedInvalid = scopedLedger.some(row =>
    !isLiters(row.uom) || !Number.isFinite(Number(row.quantityIn ?? 0)) || !Number.isFinite(Number(row.quantityOut ?? 0)),
  );
  const presentStock = stockRows.reduce((sum, row) => sum + Number(row.balance), 0);
  const issued = dieselTotalIssued(scopedLedger);
  const issuedDisplay = ledgerError ? "Unavailable" : ledgerPending || ledgerFetching ? "Loading…" : issuedInvalid ? "Unavailable (units/data)" : `${issued.toFixed(3)} Liters`;
  const stockDisplay = balancesError ? "Unavailable" : balancesPending || balancesFetching ? "Loading…" : stockInvalid ? "Unavailable (units/data)" : `${presentStock.toFixed(3)} Liters`;
  
  // Form state
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [receiptPlantName, setReceiptPlantName] = useState("");
  const [time, setTime] = useState(format(new Date(), "HH:mm"));
  const [partyId, setPartyId] = useState<string>("");
  const [materialId, setMaterialId] = useState<string>("");
  const [quantity, setQuantity] = useState("");
  const [uom, setUom] = useState("MT");
  const [receiveAsPacked, setReceiveAsPacked] = useState(false);
  const [actualNetWeightKg, setActualNetWeightKg] = useState("");
  const [supplier, setSupplier] = useState("");
  const [transporter, setTransporter] = useState("");
  const [vehicleNumber, setVehicleNumber] = useState("");
  const [driverName, setDriverName] = useState("");
  const [receivedByName, setReceivedByName] = useState(user?.fullName || "");
  const receivedByTouchedRef = useRef(false);
  const [challanNumber, setChallanNumber] = useState("");
  const [tankNumber, setTankNumber] = useState<string>("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const invoiceDateDefaultSourceRef = useRef<string>("standalone");
  const invoiceNoDefaultSourceRef = useRef<string>("standalone");
  const vehicleDefaultSourceRef = useRef<string>("standalone");
  const [indentRef, setIndentRef] = useState("");
  const [indentComboSearch, setIndentComboSearch] = useState("");
  const [indentComboOpen, setIndentComboOpen] = useState(false);
  const indentComboRef = useRef<HTMLDivElement>(null);
  const [indentOverride, setIndentOverride] = useState(false);
  // tracks the PI item id from a pending Material Indent so we can close the loop after receipt creation
  const [selectedPendingPiItemId, setSelectedPendingPiItemId] = useState<number | null>(null);
  // 06M-C: when opened from a Daily Diesel Purchase, this links the new
  // receipt back to that purchase (audit / Purchased-vs-Received tracking).
  const [linkedDieselRequirementId, setLinkedDieselRequirementId] = useState<number | null>(null);
  const [dieselExceptionReason, setDieselExceptionReason] = useState("");
  // For a Final Submitted receipt, retain the authorization that opened this
  // edit session. Direct editors are represented by 0; request-flow editors
  // provide their approved request id via EditPermissionButton.
  const [editPermissionRequestId, setEditPermissionRequestId] = useState<number | null>(null);

  interface ReceiptFormData {
    date: string;
    time: string;
    partyId: string;
    materialId: string;
    quantity: string;
    uom: string;
    receiveAsPacked?: boolean;
    actualNetWeightKg?: string;
    supplier: string;
    transporter: string;
    vehicleNumber: string;
    driverName: string;
    receivedByName?: string;
    challanNumber: string;
    tankNumber: string;
    invoiceNo: string;
    invoiceDate: string;
    indentRef: string;
    dieselExceptionReason: string;
  }

  const formData = useMemo<ReceiptFormData>(() => ({
    date, time, partyId, materialId, quantity, uom, receiveAsPacked, actualNetWeightKg, supplier, transporter, vehicleNumber, driverName, receivedByName, challanNumber, tankNumber, invoiceNo, invoiceDate, indentRef, dieselExceptionReason
  }), [date, time, partyId, materialId, quantity, uom, receiveAsPacked, actualNetWeightKg, supplier, transporter, vehicleNumber, driverName, receivedByName, challanNumber, tankNumber, invoiceNo, invoiceDate, indentRef, dieselExceptionReason]);

  const handleRestoreDraft = useCallback((data: ReceiptFormData) => {
    setDate(data.date);
    setTime(data.time);
    setPartyId(data.partyId);
    setMaterialId(data.materialId);
    setQuantity(data.quantity);
    setUom(data.uom);
    setReceiveAsPacked(data.receiveAsPacked === true);
    setActualNetWeightKg(data.actualNetWeightKg || "");
    setSupplier(data.supplier);
    setTransporter(data.transporter || "");
    setVehicleNumber(data.vehicleNumber);
    setDriverName(data.driverName || "");
    receivedByTouchedRef.current = data.receivedByName !== undefined;
    setReceivedByName(data.receivedByName === undefined ? (user?.fullName || "") : data.receivedByName);
    setChallanNumber(data.challanNumber);
    setTankNumber(data.tankNumber || "");
    setInvoiceNo(data.invoiceNo || "");
    setInvoiceDate(data.invoiceDate || data.date || format(new Date(), "yyyy-MM-dd"));
    invoiceDateDefaultSourceRef.current = "restored";
    invoiceNoDefaultSourceRef.current = "restored";
    setIndentRef(data.indentRef || "");
    setDieselExceptionReason(data.dieselExceptionReason || "");
  }, [user?.fullName]);

  useEffect(() => {
    if (dialogOpen && !editingReceipt && !receivedByTouchedRef.current && !receivedByName) {
      setReceivedByName(user?.fullName || "");
    }
  }, [dialogOpen, editingReceipt, receivedByName, user?.fullName]);

  const { hasDraft, draftAge, lastSavedAt, isDirty, restoreDraft, discardDraft, clearDraft } = useAutosave<ReceiptFormData>({
    formKey: "plant-material-receipt-new",
    data: formData,
    enabled: dialogOpen && !editingReceipt,
    onRestore: handleRestoreDraft,
  });

  const [, setLocation] = useLocation();
  const { confirmLeave } = useBeforeUnload(isDirty);

  const { data: receipts, isLoading } = useQuery<(MaterialReceipt & { enteredByUserName?: string | null; latestEditAt?: string | Date | null })[]>({
    queryKey: ["/api/plant-module/material-receipts"],
  });

  // Purchase evidence belongs to the Daily Diesel Purchase, not this receipt.
  // Use the common attachments API so the linked source document remains
  // viewable without copying or re-uploading it onto the GRN.
  const dieselPurchaseAttachmentId = linkedDieselRequirementId ?? (editingReceipt as any)?.linkedDieselRequirementId ?? null;

  // Fetch all purchase indents to resolve indentRef → status in the list view
  const { data: allIndents = [] } = useQuery<{ id: number; indentNo: string; status: string }[]>({
    queryKey: ["/api/purchase-indents"],
  });
  const indentStatusMap = useMemo<Record<string, string>>(() => {
    const m: Record<string, string> = {};
    allIndents.forEach(pi => { m[pi.indentNo] = pi.status; });
    return m;
  }, [allIndents]);

  useEffect(() => {
    if (localHighlightId != null && highlightRowRef.current) {
      highlightRowRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
      const timer = setTimeout(() => {
        const url = new URL(window.location.href);
        url.searchParams.delete("highlight");
        history.replaceState(null, "", url.toString());
        setLocalHighlightId(null);
      }, 2000);
      return () => clearTimeout(timer);
    }
  }, [localHighlightId, receipts]);

  // Auto-open edit dialog from ?edit=<id> deep link
  useEffect(() => {
    if (editId != null && receipts && !autoEditDone) {
      const target = receipts.find(r => r.id === editId);
      if (target) {
        setAutoEditDone(true);
        openEditDialog(target);
        const url = new URL(window.location.href);
        url.searchParams.delete("edit");
        history.replaceState(null, "", url.toString());
      }
    }
  }, [editId, receipts, autoEditDone]);

  // Auto-open "new receipt" dialog from ?autoOpen=1&piRef=...&piItemId=...&materialId=...
  useEffect(() => {
    if (autoOpenParams && autoOpenKey && handledAutoOpenKey !== autoOpenKey && !editingReceipt) {
      if (autoOpenParams.date) setDate(autoOpenParams.date);
      if (autoOpenParams.plantName) setReceiptPlantName(autoOpenParams.plantName);
      if (autoOpenParams.materialId) setMaterialId(autoOpenParams.materialId);
      if (autoOpenParams.piRef) { setIndentRef(autoOpenParams.piRef); setIndentLockedFromPi(true); }
      if (autoOpenParams.piItemId) setSelectedPendingPiItemId(autoOpenParams.piItemId);
      if (autoOpenParams.qty) setQuantity(autoOpenParams.qty);
      if (autoOpenParams.supplier && !autoOpenParams.dieselReqId) setSupplier(autoOpenParams.supplier);
      if (autoOpenParams.partyId && !autoOpenParams.dieselReqId) {
        setPartyId(autoOpenParams.partyId);
      } else if (autoOpenParams.piRef && !autoOpenParams.dieselReqId && ownCompanyPartyId != null) {
        setPartyId(String(ownCompanyPartyId));
      }
      // 06M-C: deep links set materialId programmatically, bypassing the
      // Select's onChange (which normally applies defaultUom) — apply the
      // material's default UoM here so litres never get saved as Tons.
      if (autoOpenParams.uom) {
        setUom(autoOpenParams.uom);
      } else if (autoOpenParams.materialId) {
        const mat = materials?.find((m) => m.id === parseInt(autoOpenParams.materialId, 10));
        if (mat?.defaultUom) setUom(mat.defaultUom);
      }
      if (autoOpenParams.dieselReqId) {
        setLinkedDieselRequirementId(autoOpenParams.dieselReqId);
        // 06M-C-HF: entering diesel mode clears any PI state that arrived via
        // combined URL params or a restored draft — the Diesel Requirement is
        // the source; no indent ref or PI-item link may ride along.
        setIndentRef("");
        setSelectedPendingPiItemId(null);
        setIndentOverride(false);
      }
      setDialogOpen(true);
      setHandledAutoOpenKey(autoOpenKey);
    }
  }, [autoOpenParams, autoOpenKey, handledAutoOpenKey, editingReceipt, materials, ownCompanyPartyId]);

  // Keep the handoff in the URL until the dialog has rendered open. This
  // makes a direct reload/remount safe while still allowing a fresh PI link
  // to open the form again later in the same session.
  useEffect(() => {
    if (!autoOpenParams || !autoOpenKey || !dialogOpen || handledAutoOpenKey !== autoOpenKey) return;
    const cleanupTimer = window.setTimeout(() => {
      const url = new URL(window.location.href);
      url.searchParams.delete("autoOpen");
      url.searchParams.delete("date");
      url.searchParams.delete("plant");
      url.searchParams.delete("piRef");
      url.searchParams.delete("piItemId");
      url.searchParams.delete("materialId");
      url.searchParams.delete("dieselReqId");
      url.searchParams.delete("qty");
      url.searchParams.delete("supplier");
      url.searchParams.delete("uom");
      url.searchParams.delete("partyId");
      history.replaceState(null, "", url.toString());
    }, 0);
    return () => window.clearTimeout(cleanupTimer);
  }, [autoOpenParams, autoOpenKey, dialogOpen, handledAutoOpenKey]);

  useEffect(() => {
    if (dialogOpen && indentLockedFromPi && !partyId && ownCompanyPartyId != null) {
      setPartyId(String(ownCompanyPartyId));
    }
  }, [dialogOpen, indentLockedFromPi, partyId, ownCompanyPartyId]);

  // When the page was opened via a deep-link ?edit= (e.g. from the stock ledger),
  // navigate back to the origin page once the user closes the dialog.
  useEffect(() => {
    if (autoEditDone && !dialogOpen) {
      setLocation(backLink);
    }
  }, [autoEditDone, dialogOpen]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (indentComboRef.current && !indentComboRef.current.contains(e.target as Node)) {
        setIndentComboOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const { data: parties } = useQuery<Party[]>({
    queryKey: ["/api/plant-module/parties"],
  });
  const selectedHlcPartyId = ownCompanyPartyId;
  const isSelectedPartyNonPurchase = isPartyNonPurchaseReceipt(
    { partyId: partyId ? Number(partyId) : null, isPlantCommon: 0 },
    selectedHlcPartyId,
  );
  const isPartyReceipt = (receipt: MaterialReceipt) =>
    isPartyNonPurchaseReceipt(receipt, selectedHlcPartyId);
  const isHlcOwnedReceipt = !!partyId && selectedHlcPartyId != null && Number(partyId) === selectedHlcPartyId;
  const vendorMasterQuery = useQuery<ExistingTripVendor[]>({
    queryKey: ["/api/vendor-master"],
    enabled: dialogOpen && isHlcOwnedReceipt,
  });

  const selectedMaterialName = useMemo(() => {
    const m = materials?.find(m => m.id === parseInt(materialId || "0"));
    return m?.name || "";
  }, [materials, materialId]);
  const isSelectedDiesel = /^(diesel|hsd)$/i.test(selectedMaterialName.trim());
  useEffect(() => {
    if (!isSelectedDiesel) return;
    setReceiveAsPacked(false);
    setActualNetWeightKg("");
    setUom("Liters");
  }, [isSelectedDiesel]);
  const canRecordStandaloneDiesel = featureCan("plant_receipts", "add") || featureCan("diesel_issue", "edit");
  const { data: dieselRequirements = [], isLoading: dieselRequirementsLoading } = useQuery<any[]>({
    queryKey: ["/api/diesel-requirements"],
    enabled: dialogOpen && isSelectedDiesel,
  });
  const linkedDieselPurchase = linkedDieselRequirementId == null
    ? null
    : dieselRequirements.find((row) => row.id === linkedDieselRequirementId) ?? null;
  const purchasedDieselRequirementIds = dieselRequirements
    .filter((row) => row.status === "purchased" && Number(row.qtyPurchased) > 0)
    .map((row) => row.id);
  const dieselReceiptStatusKey = purchasedDieselRequirementIds.join(",");
  const { data: dieselReceiptStatusMap = {} } = useQuery<Record<number, DieselReceiptState>>({
    queryKey: ["/api/diesel-requirements/receipt-status", dieselReceiptStatusKey],
    queryFn: async () => {
      const response = await apiRequest("GET", `/api/diesel-requirements/receipt-status?ids=${dieselReceiptStatusKey}`);
      return response.json();
    },
    enabled: dialogOpen && isSelectedDiesel && purchasedDieselRequirementIds.length > 0,
  });
  const purchasedDieselRequirements = dieselRequirements.filter((r) =>
    r.status === "purchased" &&
    Number(r.qtyPurchased) > 0 &&
    (
      dieselReceiptStatusMap[r.id] == null ||
      dieselReceiptStatusMap[r.id].pendingQty > 0 ||
      (!!editingReceipt && r.id === linkedDieselRequirementId)
    ),
  );

  const { data: allPurchaseIndents = [] } = useQuery<{id: number; indentNo: string; status: string; date?: string; raisedBy?: string; items: Array<Record<string, any>>}[]>({
    queryKey: ["/api/purchase-indents/for-material", selectedMaterialName],
    queryFn: () => {
      const url = selectedMaterialName
        ? `/api/purchase-indents/for-material?name=${encodeURIComponent(selectedMaterialName)}`
        : "/api/purchase-indents/for-material";
      return fetch(url).then(r => r.json());
    },
    select: (data: any[]) => data.map(d => ({
      id: d.id,
      indentNo: d.indentNo,
      status: d.status,
      date: d.date,
      raisedBy: d.raisedBy,
      items: d.items || [],
    })),
  });

  // materialId-based query for Material Indent PI items pending receipt (more precise than name-based)
  const parsedMaterialId = materialId ? parseInt(materialId) : 0;
  const { data: pendingMaterialIndents = [] } = useQuery<{indentId: number; indentNo: string; itemId: number; description: string; approvedQty: number; uom: string; status: string; vendor: string | null; expectedDelivery: string | null; orderedQty: number | null}[]>({
    queryKey: ["/api/purchase-indents/pending-for-material", parsedMaterialId],
    queryFn: () => fetch(`/api/purchase-indents/pending-for-material/${parsedMaterialId}`).then(r => r.json()),
    enabled: parsedMaterialId > 0 && dialogOpen,
  });

  const prefillIndent = allPurchaseIndents.find(row => row.indentNo === indentRef);
  const { data: purchaseTransactions = [], isFetched: purchaseTransactionsReady } = useQuery<Array<Record<string, any>>>({
    queryKey: ["/api/purchase-indents", prefillIndent?.id, "transactions"],
    queryFn: async () => (await apiRequest("GET", `/api/purchase-indents/${prefillIndent!.id}/transactions`)).json(),
    enabled: dialogOpen && !editingReceipt && !!prefillIndent && linkedDieselRequirementId == null,
  });

  // REC-01: default a new receipt's invoice date from its selected purchase
  // once. Later user edits remain untouched, including after query refetches.
  useEffect(() => {
    if (editingReceipt || invoiceDateDefaultSourceRef.current === "restored") return;

    if (linkedDieselRequirementId != null) {
      const requirement = purchasedDieselRequirements.find((row) => row.id === linkedDieselRequirementId);
      if (!requirement) return;
      const source = `diesel:${linkedDieselRequirementId}`;
      if (invoiceDateDefaultSourceRef.current !== source && invoiceDateDefaultSourceRef.current !== "manual") {
        const purchase = requirement as typeof requirement & { billDate?: string; purchaseDate?: string; purchasedAt?: string };
        setInvoiceDate(purchaseReceiptDate(purchase.billDate || purchase.purchaseDate || purchase.purchasedAt) || date);
        invoiceDateDefaultSourceRef.current = source;
      }
      if (invoiceNoDefaultSourceRef.current !== source && invoiceNoDefaultSourceRef.current !== "manual") {
        setInvoiceNo(requirement.billNo?.trim() || "");
        invoiceNoDefaultSourceRef.current = source;
      }
      return;
    }

    if (indentRef) {
      const purchaseIndent = allPurchaseIndents.find((row) => row.indentNo === indentRef);
      if (!purchaseIndent) return;
      const defaults = purchaseReceiptDefaults(purchaseIndent.items, purchaseTransactions, selectedPendingPiItemId, Number(materialId));
      if (!defaults || (!purchaseTransactionsReady && !defaults.invoiceDate)) return;
      const source = `pi:${purchaseIndent.id}:${selectedPendingPiItemId ?? materialId}`;
      if (invoiceDateDefaultSourceRef.current !== source && invoiceDateDefaultSourceRef.current !== "manual") {
        setInvoiceDate(defaults.invoiceDate || date);
        invoiceDateDefaultSourceRef.current = source;
      }
      if (invoiceNoDefaultSourceRef.current !== source && invoiceNoDefaultSourceRef.current !== "manual") {
        setInvoiceNo(defaults.invoiceNo);
        invoiceNoDefaultSourceRef.current = source;
      }
      if (vehicleDefaultSourceRef.current !== source && vehicleDefaultSourceRef.current !== "manual") {
        setVehicleNumber(defaults.vehicleNumber);
        vehicleDefaultSourceRef.current = source;
      }
      return;
    }

    if (invoiceDateDefaultSourceRef.current !== "standalone" && invoiceDateDefaultSourceRef.current !== "manual") {
      setInvoiceDate(date);
      invoiceDateDefaultSourceRef.current = "standalone";
    }
    if (invoiceNoDefaultSourceRef.current !== "standalone" && invoiceNoDefaultSourceRef.current !== "manual") {
      setInvoiceNo("");
      invoiceNoDefaultSourceRef.current = "standalone";
    }
    if (vehicleDefaultSourceRef.current !== "standalone" && vehicleDefaultSourceRef.current !== "manual") {
      setVehicleNumber("");
      vehicleDefaultSourceRef.current = "standalone";
    }
  }, [
    editingReceipt,
    linkedDieselRequirementId,
    purchasedDieselRequirements,
    indentRef,
    allPurchaseIndents,
    purchaseTransactions,
    purchaseTransactionsReady,
    selectedPendingPiItemId,
    materialId,
    date,
  ]);

  // Auto-select indent: prefer pending Material Indents (by materialId) over name-based matches.
  // 06M-C-HF §8: never fires for a diesel-sourced receipt — a coincidental Diesel
  // PI/indent must not replace the Diesel Requirement source context.
  useEffect(() => {
    if (isSelectedPartyNonPurchase && !editingReceipt) {
      setIndentRef("");
      setIndentComboSearch("");
      setIndentOverride(false);
      setSelectedPendingPiItemId(null);
      return;
    }
    const decision = decidePiAutoSelect({
      linkedDieselRequirementId,
      editing: !!editingReceipt,
      currentIndentRef: indentRef,
      pendingIndents: pendingMaterialIndents,
      activeIndents: allPurchaseIndents.filter(pi => pi.status === "approved" || pi.status === "ordered"),
    });
    if (decision.action === "skip") return;
    if (decision.action === "select") {
      setIndentRef(decision.indentNo);
      setSelectedPendingPiItemId(decision.pendingItemId);
      return;
    }
    setSelectedPendingPiItemId(null);
  }, [allPurchaseIndents, pendingMaterialIndents, editingReceipt, linkedDieselRequirementId, isSelectedPartyNonPurchase]);

  const { data: nextReceiptNoData } = useQuery<{ number: string }>({
    queryKey: ["/api/plant-module/next-receipt-number", materialId],
    queryFn: () => fetch(`/api/plant-module/next-receipt-number?materialId=${materialId}`).then(r => r.json()),
    enabled: dialogOpen && !editingReceipt && !!materialId,
    staleTime: 0,
  });

  const getReceiptSubmissionError = (error: any, fallback: string) => {
    const rawMessage = typeof error?.message === "string" ? error.message : "";
    try {
      const parsed = JSON.parse(rawMessage.replace(/^\d+:\s*/, ""));
      return parsed.message || rawMessage || fallback;
    } catch {
      return rawMessage || fallback;
    }
  };

  const createMutation = useMutation({
    mutationFn: async (data: any) => {
      const res = await apiRequest("POST", "/api/plant-module/material-receipts", data);
      return res.json() as Promise<{ id: number; [key: string]: any }>;
    },
    onSuccess: async (receipt: any) => {
      // If a pending Material Indent item was identified, close the PI loop
      if (selectedPendingPiItemId && receipt?.id && linkedDieselRequirementId == null && !isSelectedPartyNonPurchase) {
        try {
          await apiRequest("PATCH", `/api/purchase-indents/items/${selectedPendingPiItemId}/link-receipt`, { receiptId: receipt.id });
          queryClient.invalidateQueries({ queryKey: ["/api/purchase-indents"] });
        } catch (e) {
          console.error("Failed to link receipt to Material Indent item:", e);
          toast({ title: "Receipt saved — PI link failed", description: "Receipt was recorded but could not be linked to the Purchase Indent automatically. Open the PI and use Record Receipt to link it manually.", variant: "destructive" });
        }
      }
      await clearDraft();
      setSavedReceiptForSlip({
        kind: "plant",
        id: receipt.id,
        date: receipt.date,
        time: receipt.time,
        materialName: getMaterialName(receipt.materialId),
        quantity: receipt.quantity,
        uom: receipt.uom,
        plantName: receipt.plantName || defaultPlantName,
        partyName: getPartyName(receipt.partyId, receipt.materialId),
        vehicleNumber: receipt.vehicleNumber,
        driverName: receipt.driverName,
        receivedByName: receipt.receivedByName,
        supplier: receipt.supplier,
        transporter: receipt.transporter,
        challanNumber: receipt.challanNumber,
        receiptNo: receipt.receiptNo,
        invoiceNo: receipt.invoiceNo,
        invoiceDate: receipt.invoiceDate,
        tankNumber: receipt.tankNumber,
        createdAt: receipt.createdAt,
        latestEditAt: receipt.latestEditAt,
        slipSharedAt: receipt.slipSharedAt,
        slipSharedByUserName: receipt.slipSharedByUserName,
        slipSendWindowOpen: receipt.slipSendWindowOpen,
        slipSendTrackingEnabled: receipt.slipSendTrackingEnabled,
        conversionFactor: materials?.find(material => material.id === receipt.materialId)?.conversionFactor,
        conversionFromUom: materials?.find(material => material.id === receipt.materialId)?.conversionFromUom,
        conversionToUom: materials?.find(material => material.id === receipt.materialId)?.conversionToUom,
        bulkDensity: materials?.find(material => material.id === receipt.materialId)?.bulkDensity,
      } as MaterialReceiptSlipData);
      if (stagedPhotos.length > 0 && receipt?.id) {
        await uploadStagedReceiptPhotos(receipt.id);
        queryClient.invalidateQueries({ queryKey: ["/api/attachments", "material_receipt", receipt.id] });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/material-receipts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/stock-balances"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/stock-ledger"] });
      await invalidateDieselRequirementQueries();
      resetForm();
      setDialogOpen(false);
      setSavedReceiptAction("created");
      const summary = submittedSummaryRef.current;
      const receiptDate = receipt?.date || summary?.date || "the selected date";
      const receiptQuantity = receipt?.quantity ?? summary?.quantity;
      const receiptUom = receipt?.uom || summary?.uom || "";
      const receiptReference = receipt?.receiptNo ? `GRN ${receipt.receiptNo}` : `receipt #${receipt?.id ?? "saved"}`;
      setSubmissionFeedback({
        kind: "success",
        title: "Material receipt saved",
        description: `${receiptReference} saved for ${receiptDate}: ${receiptQuantity} ${receiptUom}. Next: choose New Receipt when you are ready to record another delivery.`,
      });
      toast({ title: "Material receipt saved" });
    },
    onError: (error: any) => {
      const message = getReceiptSubmissionError(error, "Failed to save material receipt");
      setSubmissionFeedback({
        kind: "error",
        title: "Material receipt was not saved",
        description: message,
      });
      toast({ title: "Cannot save receipt", description: message, variant: "destructive" });
    },
    onSettled: () => {
      submitLockRef.current = false;
      setSubmissionLocked(false);
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: any }) => {
      const response = await apiRequest("PUT", `/api/plant-module/material-receipts/${id}`, data);
      return response.json() as Promise<{ id: number; [key: string]: any }>;
    },
    onSuccess: async (receipt: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/material-receipts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/stock-balances"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/stock-ledger"] });
      await invalidateDieselRequirementQueries();
      setEditingReceipt(null);
      setSavedReceiptForSlip({
        kind: "plant",
        id: receipt.id,
        date: receipt.date,
        time: receipt.time,
        materialName: getMaterialName(receipt.materialId),
        quantity: receipt.quantity,
        uom: receipt.uom,
        plantName: receipt.plantName || defaultPlantName,
        partyName: getPartyName(receipt.partyId, receipt.materialId),
        vehicleNumber: receipt.vehicleNumber,
        driverName: receipt.driverName,
        receivedByName: receipt.receivedByName,
        supplier: receipt.supplier,
        transporter: receipt.transporter,
        challanNumber: receipt.challanNumber,
        receiptNo: receipt.receiptNo,
        invoiceNo: receipt.invoiceNo,
        invoiceDate: receipt.invoiceDate,
        tankNumber: receipt.tankNumber,
        createdAt: receipt.createdAt,
        latestEditAt: receipt.latestEditAt,
        slipSharedAt: receipt.slipSharedAt,
        slipSharedByUserName: receipt.slipSharedByUserName,
        slipSendWindowOpen: receipt.slipSendWindowOpen,
        slipSendTrackingEnabled: receipt.slipSendTrackingEnabled,
        conversionFactor: materials?.find(material => material.id === receipt.materialId)?.conversionFactor,
        conversionFromUom: materials?.find(material => material.id === receipt.materialId)?.conversionFromUom,
        conversionToUom: materials?.find(material => material.id === receipt.materialId)?.conversionToUom,
        bulkDensity: materials?.find(material => material.id === receipt.materialId)?.bulkDensity,
      } as MaterialReceiptSlipData);
      setSavedReceiptAction("updated");
      resetForm();
      setDialogOpen(false);
      const summary = submittedSummaryRef.current;
      const receiptDate = receipt?.date || summary?.date || "the selected date";
      const receiptQuantity = receipt?.quantity ?? summary?.quantity;
      const receiptUom = receipt?.uom || summary?.uom || "";
      setSubmissionFeedback({
        kind: "success",
        title: "Material receipt updated",
        description: `Receipt #${receipt?.id ?? editingReceipt?.id ?? "saved"} saved for ${receiptDate}: ${receiptQuantity} ${receiptUom}. Next: choose New Receipt when you are ready to record another delivery.`,
      });
      toast({ title: "Material receipt saved" });
    },
    onError: (error: any) => {
      const msg = getReceiptSubmissionError(error, "Failed to update material receipt");
      setSubmissionFeedback({
        kind: "error",
        title: "Material receipt was not updated",
        description: msg,
      });
      toast({ title: "Cannot update receipt", description: msg, variant: "destructive" });
    },
    onSettled: () => {
      submitLockRef.current = false;
      setSubmissionLocked(false);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) =>
      apiRequest("DELETE", `/api/plant-module/material-receipts/${id}`),
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/material-receipts"] });
      await invalidateDieselRequirementQueries();
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/stock-balances"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/stock-ledger"] });
      setDeleteConfirmId(null);
      toast({ title: "Receipt deleted successfully" });
    },
    onError: (err: any) => {
      setDeleteConfirmId(null);
      toast({ title: "Cannot delete receipt", description: err?.message || "Failed to delete material receipt", variant: "destructive" });
    },
  });

  const finalSubmitMutation = useMutation({
    mutationFn: (id: number) =>
      apiRequest("POST", `/api/plant-module/material-receipts/${id}/final-submit`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/material-receipts"] });
      toast({ title: "Receipt Final Submitted", description: "This receipt is now locked from further edits." });
    },
    onError: (error: any) => {
      let msg = "Failed to final-submit receipt";
      try {
        const parsed = JSON.parse(error.message.replace(/^\d+:\s*/, ""));
        msg = parsed.message || msg;
      } catch { msg = error.message || msg; }
      toast({ title: "Error", description: msg, variant: "destructive" });
    },
  });

  const resetForm = () => {
    const now = new Date();
    setStagedPhotos([]);
    setDate(format(now, "yyyy-MM-dd"));
    setReceiptPlantName("");
    setTime(format(now, "HH:mm"));
    setPartyId("");
    setMaterialId("");
    setQuantity("");
    setUom("MT");
    setReceiveAsPacked(false);
    setActualNetWeightKg("");
    setSupplier("");
    setTransporter("");
    setVehicleNumber("");
    setDriverName("");
    receivedByTouchedRef.current = false;
    setReceivedByName(user?.fullName || "");
    setChallanNumber("");
    setTankNumber("");
    setInvoiceNo("");
    setInvoiceDate(format(now, "yyyy-MM-dd"));
    invoiceDateDefaultSourceRef.current = "standalone";
    invoiceNoDefaultSourceRef.current = "standalone";
    vehicleDefaultSourceRef.current = "standalone";
    setIndentRef("");
    setIndentComboSearch("");
    setIndentOverride(false);
    setSelectedPendingPiItemId(null);
    setIndentLockedFromPi(false);
    setLinkedDieselRequirementId(null);
    setDieselExceptionReason("");
    setEditPermissionRequestId(null);
  };

  const openEditDialog = (receipt: MaterialReceipt) => {
    setSavedReceiptAction(null);
    setSavedReceiptForSlip(null);
    setSubmissionFeedback(null);
    setEditingReceipt(receipt);
    setDate(receipt.date);
    setTime(receipt.time || "");
    setPartyId(receipt.partyId ? String(receipt.partyId) : "");
    setMaterialId(String(receipt.materialId));
    setQuantity(String(receipt.quantity));
    setUom(receipt.uom);
    setReceiveAsPacked((receipt as any).packedCount != null);
    setActualNetWeightKg((receipt as any).actualNetWeightKg != null ? String((receipt as any).actualNetWeightKg) : "");
    setSupplier(receipt.supplier || "");
    setTransporter(receipt.transporter || "");
    setVehicleNumber(receipt.vehicleNumber || "");
    setDriverName(formatPersonName(receipt.driverName));
    receivedByTouchedRef.current = true;
    setReceivedByName(formatPersonName(receipt.receivedByName));
    setChallanNumber(receipt.challanNumber || "");
    setTankNumber(receipt.tankNumber ? String(receipt.tankNumber) : "");
    setInvoiceNo((receipt as any).invoiceNo || "");
    setInvoiceDate((receipt as any).invoiceDate || receipt.date);
    invoiceDateDefaultSourceRef.current = "editing";
    invoiceNoDefaultSourceRef.current = "editing";
    // 06M-C-HF: restore the diesel source link so an existing diesel-linked
    // receipt edits in diesel mode (PI block hidden, PI validation skipped)
    // and an ordinary edit explicitly resets it.
    const dieselLink = (receipt as any).linkedDieselRequirementId ?? null;
    setLinkedDieselRequirementId(dieselLink);
    setDieselExceptionReason((receipt as any).dieselExceptionReason || "");
    setIndentRef(dieselLink != null ? "" : ((receipt as any).indentRef || ""));
    setSelectedPendingPiItemId(null);
    setIndentComboSearch("");
    setIndentOverride(false);
    setDialogOpen(true);
  };

  const handleSubmit = () => {
    // This ref is intentionally checked before any state-based pending flag:
    // React may not render the disabled button until after this handler returns.
    if (submitLockRef.current) return;
    if (!materialId || !quantity || !partyId) return;
    if (isHlcOwnedReceipt) {
      const activeVendorName = (name: string) => !!name.trim() && (vendorMasterQuery.data || []).some(vendor =>
        (vendor.isActive == null || vendor.isActive === true || Number(vendor.isActive) === 1) &&
        vendor.name.trim().toUpperCase() === name.trim().toUpperCase()
      );
      const supplierUnchanged = !!editingReceipt && supplier.trim() === (editingReceipt.supplier || "").trim();
      const transporterUnchanged = !!editingReceipt && transporter.trim() === (editingReceipt.transporter || "").trim();
      if ((linkedDieselRequirementId == null && supplier.trim() && !activeVendorName(supplier) && !supplierUnchanged) ||
          (transporter.trim() && !activeVendorName(transporter) && !transporterUnchanged)) {
        toast({
          title: "Select a Vendor Master entry",
          description: linkedDieselRequirementId == null
            ? `For ${companyShortName} stock, supplier and transporter names must be selected from Vendor Master.`
            : `For ${companyShortName} stock, the transporter name must be selected from Vendor Master.`,
          variant: "destructive",
        });
        return;
      }
    }
    if (isSelectedDiesel && linkedDieselRequirementId == null) {
      if (!canRecordStandaloneDiesel) {
        toast({ title: "Daily Diesel Requirement required", description: "Select a purchased Daily Diesel Requirement. Only Owner/Admin/PM may use the standalone exception.", variant: "destructive" });
        return;
      }
      if (!dieselExceptionReason.trim()) {
        toast({ title: "Exception reason required", description: "Explain why this Diesel/HSD receipt cannot yet be linked to a purchased Daily Diesel Requirement.", variant: "destructive" });
        return;
      }
    }
    // 06M-C-HF §5: PI validation is skipped only for diesel-sourced receipts;
    // ordinary receipts keep the existing rule exactly.
    const selectedPI = indentRef ? allPurchaseIndents.find(pi => pi.indentNo === indentRef) : null;
    if (!isSelectedPartyNonPurchase && submitBlockedByPi({ linkedDieselRequirementId, selectedPiStatus: selectedPI?.status ?? null, indentOverride })) {
      toast({ title: "Indent not approved", description: "Tick the override checkbox to proceed.", variant: "destructive" });
      return;
    }
    
    const selectedMaterial = materials?.find(m => m.id === parseInt(materialId));
    const packed = receiveAsPacked && !isSelectedDiesel;
    if (packed) {
      if (!selectedMaterial?.packedUnitName) {
        toast({ title: "Packed unit not configured", description: "Set Barrel or Drum in Material Master before recording this packed receipt.", variant: "destructive" });
        return;
      }
      if (linkedDieselRequirementId != null) {
        toast({ title: "Linked Diesel receipts use Liters", description: "Record this purchased Diesel receipt in Liters into store stock.", variant: "destructive" });
        return;
      }
      const hasStandard = Number(selectedMaterial.packedUnitNetWeightKg) > 0 || Number(selectedMaterial.packedUnitVolumeLiters) > 0;
      if (!hasStandard && !(Number(actualNetWeightKg) > 0)) {
        toast({ title: "Packed profile missing", description: "Set the packed-unit weight or volume in Material Master, or enter actual total net weight for this receipt.", variant: "destructive" });
        return;
      }
      if (actualNetWeightKg.trim() && !(Number(actualNetWeightKg) > 0)) {
        toast({ title: "Invalid actual net weight", description: "Enter a value greater than zero or leave it blank.", variant: "destructive" });
        return;
      }
    }
    const tankManagedMaterial = !isSelectedDiesel && selectedMaterial && /bitumen|emulsion|ldo|diesel|hsd/i.test(`${selectedMaterial.category ?? ""} ${selectedMaterial.name ?? ""}`);
    if (tankManagedMaterial && !packed && tankNumber !== "1" && tankNumber !== "2") {
      toast({ title: "Receiving tank required", description: "Bulk fuel deliveries must be assigned to Tank 1 or Tank 2. Use the packed-unit option for barrels or drums.", variant: "destructive" });
      return;
    }
    const receiptUom = isSelectedDiesel ? "Liters" : packed && selectedMaterial?.packedUnitName ? selectedMaterial.packedUnitName : uom;
    submittedSummaryRef.current = { date: materialReceiptTransactionDate(invoiceDate, date), quantity, uom: receiptUom };
    const isTankMaterial = selectedMaterial && /bitumen|emulsion|ldo|diesel|hsd/i.test(`${selectedMaterial.category ?? ""} ${selectedMaterial.name ?? ""}`);
    
    const effectiveInvoiceDate = materialReceiptTransactionDate(invoiceDate, date);
    submitLockRef.current = true;
    setSubmissionLocked(true);
    setSubmissionFeedback(null);
    if (editingReceipt) {
      const updateData = {
        date,
        time,
        plantName: editingReceipt.plantName || defaultPlantName,
        partyId: parseInt(partyId),
        isPlantCommon: 0,
        materialId: parseInt(materialId),
        quantity: parseFloat(quantity),
        uom: receiptUom,
        packedCount: packed ? parseFloat(quantity) : null,
        packedUnitName: packed ? selectedMaterial?.packedUnitName ?? null : null,
        actualNetWeightKg: packed && actualNetWeightKg.trim() ? Number(actualNetWeightKg) : null,
        supplier,
        transporter,
        vehicleNumber,
        driverName,
        receivedByName: formatPersonName(receivedByName) || null,
        challanNumber,
        invoiceNo: invoiceNo || null,
        invoiceDate: effectiveInvoiceDate,
        indentRef: linkedDieselRequirementId != null ? null : (indentRef || null),
        tankNumber: isSelectedDiesel ? (editingReceipt.materialId === parseInt(materialId) ? editingReceipt.tankNumber ?? null : null) : (isTankMaterial && tankNumber && tankNumber !== "none") ? parseInt(tankNumber) : null,
        ...((editingReceipt as any).documentStatus === "submitted" && editPermissionRequestId !== null
          ? { editPermissionRequestId }
          : {}),
        ...(linkedDieselRequirementId != null ? { linkedDieselRequirementId } : {}),
        dieselExceptionReason: dieselExceptionReason.trim() || null,
      };
      updateMutation.mutate({ id: editingReceipt.id, data: updateData });
    } else {
      const data = {
        date,
        time,
        plantName: receiptPlantName || defaultPlantName,
        partyId: parseInt(partyId),
        isPlantCommon: 0,
        materialId: parseInt(materialId),
        quantity: parseFloat(quantity),
        uom: receiptUom,
        packedCount: packed ? parseFloat(quantity) : null,
        packedUnitName: packed ? selectedMaterial?.packedUnitName ?? null : null,
        actualNetWeightKg: packed && actualNetWeightKg.trim() ? Number(actualNetWeightKg) : null,
        supplier,
        transporter,
        vehicleNumber,
        driverName,
        receivedByName: formatPersonName(receivedByName) || null,
        challanNumber,
        invoiceNo: invoiceNo || null,
        invoiceDate: effectiveInvoiceDate,
        indentRef: linkedDieselRequirementId != null ? null : (isSelectedPartyNonPurchase ? null : (indentRef || null)),
        tankNumber: (!isSelectedDiesel && isTankMaterial && tankNumber && tankNumber !== "none") ? parseInt(tankNumber) : null,
        // 06M-C: purchase↔receipt audit linkage (never inferred, only deep-linked)
        linkedDieselRequirementId: linkedDieselRequirementId ?? null,
        dieselExceptionReason: dieselExceptionReason.trim() || null,
      };
      createMutation.mutate(data);
    }
  };

  const handleEditClick = (receipt: MaterialReceipt, permissionRequestId: number | null = null) => {
    setEditPermissionRequestId(permissionRequestId);
    openEditDialog(receipt);
  };

  const handleDeleteClick = (receiptId: number) => {
    setDeleteConfirmId(receiptId);
  };

  const [cancelReceiptId, setCancelReceiptId] = useState<number | null>(null);
  const [historyReceiptId, setHistoryReceiptId] = useState<number | null>(null);

  const handleExportExcelClick = () => exportToExcel();
  const handleExportPdfClick = () => exportToPDF();
  const handlePrintClick = () => handlePrint();

  const getMaterialName = (id: number) => materials?.find(m => m.id === id)?.name || "Unknown";
  const getMaterialTankLabel = (id: number, tank: number) => {
    const material = materials?.find(m => m.id === id);
    return materialTankLabel(material?.name, tank, material?.category);
  };
  const getPartyName = (id: number | null, receiptMaterialId: number) => stockOwnerLabel({
    partyId: id,
    materialName: materials?.find((m) => m.id === receiptMaterialId)?.name,
    resolvedPartyName: id == null ? null : parties?.find((p) => p.id === id)?.name,
    unresolvedPartyPrefix: "Party #",
  });
  const toReceiptSlipData = (receipt: MaterialReceipt & { latestEditAt?: string | Date | null }): MaterialReceiptSlipData => {
    const material = materials?.find(row => row.id === receipt.materialId);
    return {
      kind: "plant",
      id: receipt.id,
      date: receipt.date,
      time: receipt.time,
      materialName: material?.name || "Unknown",
      quantity: receipt.quantity,
      uom: receipt.uom,
      plantName: (receipt as any).plantName || defaultPlantName,
      partyName: getPartyName(receipt.partyId, receipt.materialId),
      vehicleNumber: receipt.vehicleNumber,
      driverName: receipt.driverName,
      receivedByName: receipt.receivedByName,
      supplier: receipt.supplier,
      transporter: receipt.transporter,
      challanNumber: receipt.challanNumber,
      receiptNo: (receipt as any).receiptNo,
      invoiceNo: (receipt as any).invoiceNo,
      invoiceDate: (receipt as any).invoiceDate,
      tankNumber: receipt.tankNumber,
      createdAt: receipt.createdAt,
      latestEditAt: receipt.latestEditAt,
      slipSharedAt: (receipt as any).slipSharedAt,
      slipSharedByUserName: (receipt as any).slipSharedByUserName,
      slipSendWindowOpen: (receipt as any).slipSendWindowOpen,
      slipSendTrackingEnabled: (receipt as any).slipSendTrackingEnabled,
      conversionFactor: material?.conversionFactor,
      conversionFromUom: material?.conversionFromUom,
      conversionToUom: material?.conversionToUom,
      bulkDensity: material?.bulkDensity,
    };
  };
  const getReceiptTransactionDate = (receipt: MaterialReceipt): string =>
    materialReceiptTransactionDate((receipt as any).invoiceDate, receipt.date);

  // Filter receipts
  const filteredReceipts = receipts?.filter(r => {
    const transactionDate = getReceiptTransactionDate(r);
    if (filterDateFrom && transactionDate < filterDateFrom) return false;
    if (filterDateTo && transactionDate > filterDateTo) return false;
    if (filterPartyId !== "all") {
      if (r.partyId !== parseInt(filterPartyId)) return false;
    }
    if (filterMaterialId !== "all" && r.materialId !== parseInt(filterMaterialId)) return false;
    if (filterUnapprovedIndent) {
      if (isPartyReceipt(r)) return false;
      const ref = (r as any).indentRef;
      if (!ref) return false;
      const status = indentStatusMap[ref];
      if (status === "approved") return false;
    }
    return true;
  }) || [];

  // Group filtered receipts by invoice/purchase date.
  const groupedReceipts = filteredReceipts.reduce((acc, receipt) => {
    const dateKey = getReceiptTransactionDate(receipt);
    if (!acc[dateKey]) acc[dateKey] = [];
    acc[dateKey].push(receipt);
    return acc;
  }, {} as Record<string, MaterialReceipt[]>);

  // Sort dates descending
  const sortedDates = Object.keys(groupedReceipts).sort((a, b) => new Date(b).getTime() - new Date(a).getTime());

  // Calculate totals for filtered receipts (grouped by material)
  const filteredTotals = useMemo(() => {
    if (!filteredReceipts.length) return [];
    const totalsMap: Record<string, { materialId: number; materialName: string; uom: string; total: number }> = {};
    filteredReceipts.forEach(r => {
      const key = `${r.materialId}-${r.uom}`;
      if (!totalsMap[key]) {
        totalsMap[key] = { materialId: r.materialId, materialName: getMaterialName(r.materialId), uom: r.uom, total: 0 };
      }
      totalsMap[key].total += r.quantity;
    });
    return Object.values(totalsMap);
  }, [filteredReceipts, materials]);

  // Build filename with date range and filters
  const buildFilename = (extension: string) => {
    const timestamp = format(new Date(), "yyyyMMdd_HHmm");
    const fromDate = filterDateFrom || "All";
    const toDate = filterDateTo || "All";
    const partyFilter = filterPartyId !== "all" 
      ? (parties?.find(p => p.id === parseInt(filterPartyId))?.name?.replace(/\s+/g, '') || "")
      : "";
    const materialFilter = filterMaterialId !== "all" 
      ? materials?.find(m => m.id === parseInt(filterMaterialId))?.name?.replace(/\s+/g, '') || ""
      : "";
    const filters = [partyFilter, materialFilter].filter(Boolean).join("_");
    return `SiteLog_Plant_MaterialReceipts_${fromDate}_to_${toDate}${filters ? "_" + filters : ""}_${timestamp}.${extension}`;
  };

  // Universal download function that works on all devices including iPad
  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  // Export functions
  const exportToExcel = async () => {
    try {
      const data = filteredReceipts.map(r => ({
        "Entry Date": r.date,
        "Entry Time": r.time || "",
        Material: getMaterialName(r.materialId),
        "RECV No": (r as any).receiptNo || "",
        Quantity: r.quantity,
        UOM: r.uom,
        "Vehicle No": r.vehicleNumber || "",
        Driver: (r as any).driverName || "",
        "Entered By": formatEnteredByDisplay((r as any).enteredByUserName, r.createdAt),
        "Challan No": r.challanNumber || "",
        "Invoice No": (r as any).invoiceNo || "",
        "Invoice Date": getReceiptTransactionDate(r),
        "Indent Ref": (r as any).indentRef || "",
        Supplier: r.supplier || "",
        Transporter: r.transporter || "",
        "Party/Job": getPartyName(r.partyId, r.materialId),
      }));
      const ws = XLSX.utils.json_to_sheet(data);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Material Receipts");
      
      const filename = buildFilename("xlsx");
      
      // Try File System Access API for save dialog (Chrome/Edge desktop)
      if ('showSaveFilePicker' in window) {
        try {
          const handle = await (window as any).showSaveFilePicker({
            suggestedName: filename,
            types: [{
              description: 'Excel Files',
              accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] }
            }]
          });
          const writable = await handle.createWritable();
          const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
          await writable.write(buffer);
          await writable.close();
          toast({ title: "File saved successfully" });
          return;
        } catch (err: any) {
          if (err.name === 'AbortError') return;
          // Fall through to standard download
        }
      }
      
      // Standard download for Safari, mobile, and other browsers
      const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      triggerDownload(blob, filename);
      toast({ title: "File download started", description: "Check your Downloads or Files app." });
    } catch (err) {
      toast({ title: "Export failed", description: "Please try again.", variant: "destructive" });
    }
  };

  const exportToPDF = async () => {
    try {
      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      doc.setFontSize(16);
      doc.text("Material Receipts Report", 14, 15);
      doc.setFontSize(10);
      doc.text(`Generated: ${format(new Date(), "dd MMM yyyy HH:mm")}`, 14, 22);
      if (filterDateFrom || filterDateTo) {
        doc.text(`Date Range: ${filterDateFrom || "Start"} to ${filterDateTo || "End"}`, 14, 28);
      }
      
      const tableData = filteredReceipts.map(r => [
        (r as any).receiptNo || "-",
        r.date,
        r.time || "-",
        getMaterialName(r.materialId),
        `${r.quantity} ${r.uom}`,
        r.vehicleNumber || "-",
        (r as any).driverName || "-",
        r.challanNumber || "-",
        (r as any).invoiceNo || "-",
        getReceiptTransactionDate(r),
        r.supplier || "-",
        r.transporter || "-",
        getPartyName(r.partyId, r.materialId),
        (r as any).indentRef || "-",
      ]);
      
      autoTable(doc, {
        startY: filterDateFrom || filterDateTo ? 34 : 28,
        head: [["RECV No", "Entry Date", "Entry Time", "Material", "Quantity", "Vehicle No", "Driver", "Challan", "Invoice No", "Invoice Date", "Supplier", "Transporter", "Party/Job", "Indent Ref"]],
        body: tableData,
        theme: "striped",
        headStyles: { fillColor: [59, 130, 246] },
        styles: { fontSize: 6 },
        margin: { left: 14, right: 14 },
      });
      
      const filename = buildFilename("pdf");
      
      // Try File System Access API for save dialog (Chrome/Edge desktop)
      if ('showSaveFilePicker' in window) {
        try {
          const handle = await (window as any).showSaveFilePicker({
            suggestedName: filename,
            types: [{
              description: 'PDF Files',
              accept: { 'application/pdf': ['.pdf'] }
            }]
          });
          const writable = await handle.createWritable();
          const pdfBlob = doc.output('blob');
          await writable.write(pdfBlob);
          await writable.close();
          toast({ title: "File saved successfully" });
          return;
        } catch (err: any) {
          if (err.name === 'AbortError') return;
          // Fall through to standard download
        }
      }
      
      // Standard download for Safari, mobile, and other browsers
      const pdfBlob = doc.output('blob');
      triggerDownload(pdfBlob, filename);
      toast({ title: "File download started", description: "Check your Downloads or Files app." });
    } catch (err) {
      toast({ title: "Export failed", description: "Please try again.", variant: "destructive" });
    }
  };

  const handlePrint = () => {
    // Create a printable version formatted for A4 portrait
    const printContent = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Material Receipts Report</title>
          <style>
            @page { size: A4 portrait; margin: 15mm; }
            * { box-sizing: border-box; }
            body { font-family: Arial, sans-serif; padding: 15px; margin: 0; font-size: 11px; }
            .header { margin-bottom: 15px; }
            h1 { color: #333; margin: 0 0 5px 0; font-size: 18px; }
            .date { color: #666; margin: 0; font-size: 10px; }
            table { width: 100%; border-collapse: collapse; margin-top: 10px; page-break-inside: auto; }
            tr { page-break-inside: avoid; page-break-after: auto; }
            th, td { border: 1px solid #ccc; padding: 6px 4px; text-align: left; font-size: 9px; }
            th { background-color: #f0f0f0; font-weight: bold; }
            tr:nth-child(even) { background-color: #fafafa; }
            @media print {
              body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            }
          </style>
        </head>
        <body>
          <div class="company-header" style="text-align: center; border-bottom: 2px solid #333; padding-bottom: 12px; margin-bottom: 12px;">
            <img src="${window.location.origin}/${logoFile}" style="height: 50px; margin-bottom: 5px;" onerror="this.style.display='none'" />
            <h2 style="margin: 0; font-size: 14px; font-weight: bold;">${companyName}</h2>
          </div>
          <div class="header">
            <h1>Material receipts report</h1>
            <p class="date">Generated: ${format(new Date(), "dd MMM yyyy HH:mm")}${filterDateFrom || filterDateTo ? ` | Range: ${filterDateFrom || "Start"} to ${filterDateTo || "End"}` : ""}</p>
          </div>
          <table>
            <thead>
              <tr>
                <th>Receipt no.</th>
                <th>Entry date</th>
                <th>Entry time</th>
                <th>Material</th>
                <th>Qty</th>
                <th>UOM</th>
                <th>Vehicle</th>
                <th>Driver</th>
                <th>Challan</th>
                <th>Invoice no.</th>
                <th>Invoice date</th>
                <th>Indent ref.</th>
                <th>Supplier</th>
                <th>Transporter</th>
                <th>Party/job</th>
              </tr>
            </thead>
            <tbody>
              ${filteredReceipts.map(r => `
                <tr>
                  <td>${(r as any).receiptNo || '-'}</td>
                  <td>${r.date}</td>
                  <td>${r.time || '-'}</td>
                  <td>${getMaterialName(r.materialId)}</td>
                  <td>${r.quantity}</td>
                  <td>${r.uom}</td>
                  <td>${r.vehicleNumber || '-'}</td>
                  <td>${(r as any).driverName || '-'}</td>
                  <td>${r.challanNumber || '-'}</td>
                  <td>${(r as any).invoiceNo || '-'}</td>
                  <td>${getReceiptTransactionDate(r)}</td>
                  <td>${(r as any).indentRef || '-'}</td>
                  <td>${r.supplier || '-'}</td>
                  <td>${r.transporter || '-'}</td>
                  <td>${getPartyName(r.partyId, r.materialId)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        <script>window.onload=function(){setTimeout(function(){window.print();},300);}</script>
        </body>
      </html>
    `;
    
    const iframe = document.createElement('iframe');
    iframe.style.position = 'absolute';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = 'none';
    iframe.style.left = '-9999px';

    document.body.appendChild(iframe);
    iframe.srcdoc = printContent;
    setTimeout(() => { if (iframe.parentNode) iframe.parentNode.removeChild(iframe); }, 30000);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => confirmLeave(() => setLocation(backLink))} data-testid="button-back">
            <ChevronLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold">Material receipts</h1>
            <p className="text-muted-foreground">Record incoming materials at plant</p>
          </div>
        </div>
        <Dialog open={dialogOpen} onOpenChange={(open) => {
          setDialogOpen(open);
          if (open) setSubmissionFeedback(null);
          if (open) { setSavedReceiptAction(null); setSavedReceiptForSlip(null); }
          if (!open) {
            setSavedReceiptAction(null);
            setSavedReceiptForSlip(null);
            setEditingReceipt(null);
            resetForm();
          }
        }}>
          {canCreate && (
            <DialogTrigger asChild>
              <Button className="gap-2" onClick={() => setSubmissionFeedback(null)} data-testid="button-add-receipt">
                <Plus className="w-4 h-4" /> New Receipt
              </Button>
            </DialogTrigger>
          )}
          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className={savedReceiptAction ? "truncate text-base font-semibold" : "flex items-center gap-2 flex-wrap"}>
                {savedReceiptAction && savedReceiptForSlip ? (
                  <>
                    {savedReceiptAction === "updated" ? "Receipt updated" : "✓ Receipt saved"}
                    {" · "}
                    {savedReceiptForSlip.receiptNo
                      ? `GRN ${savedReceiptForSlip.receiptNo}`
                      : savedReceiptForSlip.challanNumber || `#${savedReceiptForSlip.id}`}
                  </>
                ) : (
                  <>
                    {editingReceipt ? "Edit Receipt" : "Record Material Receipt"}
                    {!editingReceipt && nextReceiptNoData?.number && (
                      <span className="text-sm font-mono font-normal text-muted-foreground bg-muted px-2 py-0.5 rounded" data-testid="text-recv-preview-number">
                        {nextReceiptNoData.number}
                      </span>
                    )}
                  </>
                )}
              </DialogTitle>
            </DialogHeader>
            {savedReceiptAction && savedReceiptForSlip ? (
              <div className="space-y-3 pt-2" data-testid="plant-receipt-saved-view">
                <div className="rounded-md bg-muted/60 px-3 py-2 text-sm space-y-1" data-testid="plant-receipt-saved-summary">
                  <p className="font-semibold">
                    <span className="entity-name">{savedReceiptForSlip.materialName}</span> · {savedReceiptForSlip.quantity} {savedReceiptForSlip.uom}
                  </p>
                  {Boolean(savedReceiptForSlip.vehicleNumber || savedReceiptForSlip.driverName || savedReceiptForSlip.receivedByName) && (
                    <p className="text-muted-foreground">
                      {[
                        savedReceiptForSlip.vehicleNumber,
                        savedReceiptForSlip.driverName ? `Driver ${formatPersonName(savedReceiptForSlip.driverName)}` : null,
                        savedReceiptForSlip.receivedByName ? `Received by ${formatPersonName(savedReceiptForSlip.receivedByName)}` : null,
                      ].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  {savedReceiptForSlip.partyName && (
                    <p className="text-muted-foreground">Stock of: <span className="entity-name">{savedReceiptForSlip.partyName}</span></p>
                  )}
                </div>
                {(savedReceiptAction === "created" || savedReceiptForSlip.slipSendWindowOpen) && (
                  <MaterialReceiptSlipActions
                    record={savedReceiptForSlip as MaterialReceiptSlipData}
                    company={{ ...companyInfo, shortName: companyShortName, defaultPlantName }}
                    logoFile={logoFile}
                    sendLabel={savedReceiptAction === "updated" ? "Send revised on WhatsApp" : "Send on WhatsApp"}
                  />
                )}
                <div className="flex justify-end gap-2 pt-1">
                  {savedReceiptAction === "created" && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setSavedReceiptAction(null);
                        setSavedReceiptForSlip(null);
                        setSubmissionFeedback(null);
                        setEditingReceipt(null);
                        resetForm();
                      }}
                      data-testid="button-new-receipt-from-saved"
                    >
                      New Receipt
                    </Button>
                  )}
                  <Button type="button" onClick={() => setDialogOpen(false)} data-testid="button-done-receipt-saved">
                    Done
                  </Button>
                </div>
              </div>
            ) : (
              <>
            {hasDraft && !editingReceipt && (
              <DraftRestoreBanner
                draftAge={draftAge}
                onRestore={restoreDraft}
                onDiscard={discardDraft}
              />
            )}
            <div className="space-y-4 pt-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Date</Label>
                  <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="input-receipt-date" />
                </div>
                <div>
                  <Label>Time</Label>
                  <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} data-testid="input-receipt-time" />
                </div>
              </div>

              <div>
                <Label>Material{linkedDieselRequirementId != null && <span className="text-muted-foreground text-sm"> (canonical Diesel source)</span>}</Label>
                <Select value={materialId} onValueChange={(v) => { setMaterialId(v); setTankNumber(""); setIndentRef(""); setIndentComboSearch(""); setReceiveAsPacked(false); setActualNetWeightKg(""); const m = materials?.find(x => x.id === parseInt(v)); if (m) setUom(normalizeWeightUnit(m.defaultUom || "MT")); }} disabled={linkedDieselRequirementId != null}>
                  <SelectTrigger data-testid="select-material" aria-describedby={linkedDieselRequirementId != null ? "diesel-canonical-source" : undefined}>
                    <SelectValue placeholder="Select material" />
                  </SelectTrigger>
                  <SelectContent>
                    {materials?.map((material) => (
                      <SelectItem key={material.id} value={String(material.id)} className="entity-name">{material.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {(() => {
                const selectedMat = materials?.find(m => m.id === parseInt(materialId));
                const isFuel = selectedMat && /bitumen|emulsion|ldo|diesel|hsd/i.test(`${selectedMat.category ?? ""} ${selectedMat.name ?? ""}`);
                const showTank = !!isFuel && !isSelectedDiesel;
                if (!showTank) return null;
                return (
                  <div>
                    <Label>Receiving tank{!receiveAsPacked && <span className="text-destructive"> *</span>}</Label>
                    <Select value={tankNumber} onValueChange={setTankNumber}>
                      <SelectTrigger data-testid="select-tank-number">
                        <SelectValue placeholder="Select tank" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="1">{materialTankLabel(selectedMat?.name, 1, selectedMat?.category)}</SelectItem>
                        <SelectItem value="2">{materialTankLabel(selectedMat?.name, 2, selectedMat?.category)}</SelectItem>
                      </SelectContent>
                    </Select>
                    {isFuel && (
                      <p className="text-sm text-muted-foreground mt-1">
                        Bulk fuel must go into a tank. For barrels or drums, choose the packed-unit option below; it stays in packed stock until decanted.
                      </p>
                    )}
                  </div>
                );
              })()}

              <div>
                <Label>Party/Job</Label>
                <Select value={partyId} onValueChange={setPartyId}>
                  <SelectTrigger data-testid="select-party">
                    <SelectValue placeholder="Select party" />
                  </SelectTrigger>
                  <SelectContent>
                    {parties?.map((party) => (
                      <SelectItem key={party.id} value={String(party.id)} className="entity-name">{party.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>{receiveAsPacked && !isSelectedDiesel ? `Packed unit count (${materials?.find(m => m.id === Number(materialId))?.packedUnitName || "unit"})` : "Quantity"}</Label>
                  <Input type="number" step="0.01" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="0.00" data-testid="input-quantity" />
                </div>
                <div>
                  {receiveAsPacked && !isSelectedDiesel ? (
                    <>
                      <Label>UOM</Label>
                      <div className="h-10 rounded-md border bg-muted px-3 py-2 text-sm" data-testid="text-packed-receipt-uom">{materials?.find(m => m.id === Number(materialId))?.packedUnitName}</div>
                    </>
                  ) : (
                    <>
                      <Label>UOM{linkedDieselRequirementId != null && <span className="text-muted-foreground text-sm"> (canonical Liters)</span>}</Label>
                      <Select value={uom} onValueChange={setUom} disabled={isSelectedDiesel}>
                        <SelectTrigger data-testid="select-uom" aria-describedby={linkedDieselRequirementId != null ? "diesel-canonical-source" : undefined}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {UOM_OPTIONS.map(u => (
                            <SelectItem key={u} value={u}>{u}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </>
                  )}
                </div>
              </div>
              {(() => {
                const packedMaterial = materials?.find(material => material.id === Number(materialId));
                if (!packedMaterial || isSelectedDiesel) return null;
                const isKnownFuel = /bitumen|emulsion|ldo|diesel|hsd/i.test(`${packedMaterial.category ?? ""} ${packedMaterial.name}`);
                if (!packedMaterial.packedUnitName && !isKnownFuel) return null;
                const packedCount = Number(quantity) || 0;
                const actualKg = Number(actualNetWeightKg) || 0;
                const stockUom = stockUnitForMaterial(packedMaterial);
                const stockQuantity = (quantity: number, uom: string) => {
                  try {
                    return convertStockQuantity(quantity, uom, stockUom, Number(packedMaterial.bulkDensity) || null);
                  } catch {
                    return null;
                  }
                };
                const derivedStock = actualKg > 0
                  ? stockQuantity(actualKg, "kg")
                  : Number(packedMaterial.packedUnitNetWeightKg) > 0
                    ? stockQuantity(packedCount * Number(packedMaterial.packedUnitNetWeightKg), "kg")
                    : Number(packedMaterial.packedUnitVolumeLiters) > 0
                      ? stockQuantity(packedCount * Number(packedMaterial.packedUnitVolumeLiters), "Liters")
                      : null;
                const hasPackedProfile = !!packedMaterial.packedUnitName && (
                  Number(packedMaterial.packedUnitNetWeightKg) > 0 || Number(packedMaterial.packedUnitVolumeLiters) > 0
                );
                return (
                  <div className="rounded-md border p-3 space-y-2" data-testid="packed-receipt-fields">
                    {packedMaterial.packedUnitName ? (
                      <label className="flex items-center gap-2 text-sm font-medium">
                        <input type="checkbox" checked={receiveAsPacked}
                          disabled={linkedDieselRequirementId != null}
                          onChange={event => { setReceiveAsPacked(event.target.checked); setActualNetWeightKg(""); setQuantity(""); setTankNumber(""); }}
                          data-testid="checkbox-receive-as-packed" />
                        Received in {packedMaterial.packedUnitName.toLowerCase()}s
                      </label>
                    ) : (
                      <p className="text-sm text-amber-700">Set barrel weight in Material Master before receiving this material in barrels or drums.</p>
                    )}
                    {receiveAsPacked && (
                      <div className="space-y-2">
                        <p className="text-xs text-muted-foreground">
                          {Number(packedMaterial.packedUnitNetWeightKg) > 0
                            ? `Standard net weight: ${packedMaterial.packedUnitNetWeightKg} kg per ${packedMaterial.packedUnitName?.toLowerCase()}`
                            : Number(packedMaterial.packedUnitVolumeLiters) > 0
                              ? `Standard volume: ${packedMaterial.packedUnitVolumeLiters} L per ${packedMaterial.packedUnitName?.toLowerCase()}`
                              : isKnownFuel ? "Set barrel weight in Material Master, or enter actual total net weight." : "Packed profile is incomplete."}
                        </p>
                        <div>
                          <Label htmlFor="packed-actual-net-weight">Actual total net weight, kg (optional; overrides standard)</Label>
                          <Input id="packed-actual-net-weight" type="number" min="0.001" step="0.1" value={actualNetWeightKg}
                            onChange={event => setActualNetWeightKg(event.target.value)} data-testid="input-packed-actual-net-weight" />
                        </div>
                        {packedCount > 0 && derivedStock != null && (
                          <p className="text-sm font-medium" data-testid="packed-stock-conversion">
                            Stock addition = {derivedStock.toFixed(3)} {stockUom}
                            {actualKg > 0 ? " (actual net weight)" : ""}
                          </p>
                        )}
                      </div>
                    )}
                    {!hasPackedProfile && packedMaterial.packedUnitName && (
                      <p className="text-xs text-amber-700">
                        {isKnownFuel ? "Set barrel weight in Material Master before receiving this material in barrels or drums." : "Complete the packed-unit profile in Material Master."}
                      </p>
                    )}
                  </div>
                );
              })()}

              {isSelectedDiesel && (
                <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50/60 dark:border-amber-700 dark:bg-amber-900/10 p-3" data-testid="section-diesel-receipt-control">
                  <div className="space-y-1.5">
                    <Label>Daily diesel requirement <span className="text-destructive">*</span></Label>
                    <Select
                      value={linkedDieselRequirementId != null ? String(linkedDieselRequirementId) : "standalone"}
                      onValueChange={(value) => setLinkedDieselRequirementId(value === "standalone" ? null : Number(value))}
                      disabled={(editingReceipt as any)?.linkedDieselRequirementId != null}
                    >
                      <SelectTrigger data-testid="select-diesel-requirement">
                        <SelectValue placeholder="Select purchased requirement" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="standalone" disabled={!canRecordStandaloneDiesel}>
                          Standalone exception — regularisation pending
                        </SelectItem>
                        {purchasedDieselRequirements.map((requirement) => (
                          <SelectItem key={requirement.id} value={String(requirement.id)}>
                            {dieselRequisitionNo(requirement)} · {requirement.date} · Purchased {requirement.qtyPurchased} L
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      Ordinary Diesel/HSD receipts must use a purchased requirement with quantity remaining.
                    </p>
                  </div>
                  {linkedDieselRequirementId == null && (
                    canRecordStandaloneDiesel ? (
                      <div className="space-y-1.5">
                        <Label>Standalone exception reason <span className="text-destructive">*</span></Label>
                        <Textarea
                          value={dieselExceptionReason}
                          onChange={(e) => setDieselExceptionReason(e.target.value)}
                          placeholder="Why is this receipt not linked to a purchased Daily Diesel Requirement?"
                          data-testid="input-diesel-exception-reason"
                        />
                        <p className="text-xs font-medium text-amber-700 dark:text-amber-300">This receipt will remain Pending Regularisation until linked.</p>
                      </div>
                    ) : (
                      <p className="text-sm text-destructive" data-testid="notice-diesel-link-required">
                        Select a purchased Daily Diesel Requirement. Standalone receipts are restricted to Owner/Admin/PM.
                      </p>
                    )
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                {linkedDieselRequirementId != null ? (
                  <div className="col-span-2 rounded-md border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-800 dark:bg-emerald-900/10" data-testid="diesel-purchase-details-readonly">
                    <h3 className="text-sm font-semibold">Purchase details</h3>
                    {dieselRequirementsLoading ? (
                      <p role="status" className="mt-2 text-sm text-muted-foreground">Loading linked purchase…</p>
                    ) : linkedDieselPurchase ? (
                      <dl className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2 lg:grid-cols-5">
                        <div><dt className="text-xs text-muted-foreground">Fuel station / vendor</dt><dd className="font-medium">{linkedDieselPurchase.supplier || "—"}</dd></div>
                        <div><dt className="text-xs text-muted-foreground">Bill no.</dt><dd className="font-medium">{linkedDieselPurchase.billNo || "—"}</dd></div>
                        <div><dt className="text-xs text-muted-foreground">Rate</dt><dd className="font-medium">{linkedDieselPurchase.rate == null ? "—" : `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(Number(linkedDieselPurchase.rate))} / L`}</dd></div>
                        <div><dt className="text-xs text-muted-foreground">Payment mode</dt><dd className="font-medium">{linkedDieselPurchase.paymentMode ? linkedDieselPurchase.paymentMode.charAt(0).toUpperCase() + linkedDieselPurchase.paymentMode.slice(1) : "—"}</dd></div>
                        <div><dt className="text-xs text-muted-foreground">Paid by</dt><dd className="font-medium">{linkedDieselPurchase.paidBy ? linkedDieselPurchase.paidBy === "company" ? "Company" : linkedDieselPurchase.paidBy : "—"}</dd></div>
                      </dl>
                    ) : (
                      <p className="mt-2 text-sm text-muted-foreground">Linked purchase details are unavailable.</p>
                    )}
                  </div>
                ) : isHlcOwnedReceipt ? (
                  <VendorMasterNamePicker
                    label="Supplier/Vendor"
                    value={supplier}
                    vendors={vendorMasterQuery.data || []}
                    loading={vendorMasterQuery.isLoading}
                    error={vendorMasterQuery.isError}
                    testId="input-supplier"
                    onSelect={setSupplier}
                  />
                ) : (
                  <div>
                    <Label>Source (for record)</Label>
                    <Input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="e.g. Own stock / crusher name" data-testid="input-supplier" />
                  </div>
                )}
                {isHlcOwnedReceipt ? (
                  <VendorMasterNamePicker
                    label="Transporter (optional)"
                    value={transporter}
                    vendors={vendorMasterQuery.data || []}
                    loading={vendorMasterQuery.isLoading}
                    error={vendorMasterQuery.isError}
                    testId="input-transporter"
                    onSelect={setTransporter}
                  />
                ) : (
                  <div>
                    <Label>Transporter (for record) <span className="text-muted-foreground text-sm">(optional)</span></Label>
                    <Input value={transporter} onChange={(e) => setTransporter(e.target.value)} placeholder="e.g. Own stock / crusher name" data-testid="input-transporter" />
                  </div>
                )}
              </div>

              {!editingReceipt && (
                <div>
                  <Label className="text-sm text-muted-foreground">System receipt no. (auto-assigned)</Label>
                  <div className="flex items-center h-9 px-3 border rounded-md bg-muted/50 text-sm font-mono text-muted-foreground" data-testid="text-system-recv-no">
                    {nextReceiptNoData?.number || (materialId ? "…" : "Select material first")}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Vehicle no.</Label>
                  <Input value={vehicleNumber} onChange={(e) => { vehicleDefaultSourceRef.current = "manual"; setVehicleNumber(e.target.value); }} placeholder="e.g., KA-01-XX-1234" data-testid="input-vehicle" />
                </div>
                <div>
                  <Label>Driver (optional)</Label>
                  <Input value={driverName} onChange={(e) => setDriverName(e.target.value)} placeholder="Driver name" data-testid="input-driver-name" />
                </div>
                <div>
                  <Label>Received by</Label>
                  <Input
                    value={receivedByName}
                    onChange={(e) => {
                      receivedByTouchedRef.current = true;
                      setReceivedByName(e.target.value);
                    }}
                    placeholder="Name"
                    data-testid="input-received-by-name"
                  />
                </div>
                <div>
                  <Label>Challan / DN No. <span className="text-muted-foreground text-sm">(optional)</span></Label>
                  <Input value={challanNumber} onChange={(e) => setChallanNumber(e.target.value.toUpperCase())} placeholder="Supplier challan / delivery note no." data-testid="input-challan" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Invoice no. <span className="text-muted-foreground text-sm">(optional)</span></Label>
                  <Input value={invoiceNo} onChange={(e) => { invoiceNoDefaultSourceRef.current = "manual"; setInvoiceNo(e.target.value.toUpperCase()); }} placeholder="e.g. INV-2024-001" data-testid="input-invoice-no" />
                </div>
                <div>
                  <Label>Invoice date</Label>
                  <Input type="date" value={invoiceDate} onChange={(e) => { invoiceDateDefaultSourceRef.current = "manual"; setInvoiceDate(e.target.value); }} data-testid="input-invoice-date" />
                </div>
              </div>

              {editingReceipt ? (
                <div className="space-y-1.5">
                  <Label>Attachments <span className="text-muted-foreground text-sm">(supporting document required for closure)</span></Label>
                  <AttachmentUploader
                    moduleType="material_receipt"
                    linkedRecordId={editingReceipt.id}
                    materialId={materialId ? Number(materialId) : null}
                    docType="challan"
                  />
                  <AttachmentGallery moduleType="material_receipt" linkedRecordId={editingReceipt.id} />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label>Attachments <span className="text-muted-foreground text-sm">(supporting document required for closure)</span></Label>
                  <input
                    ref={receiptCameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    data-testid="input-receipt-photo-camera"
                    onChange={(e) => { addStagedReceiptPhotos(e.target.files); if (receiptCameraInputRef.current) receiptCameraInputRef.current.value = ""; }}
                  />
                  <input
                    ref={receiptGalleryInputRef}
                    type="file"
                    accept="image/*,application/pdf"
                    multiple
                    className="hidden"
                    data-testid="input-receipt-photo-gallery"
                    onChange={(e) => { addStagedReceiptPhotos(e.target.files); if (receiptGalleryInputRef.current) receiptGalleryInputRef.current.value = ""; }}
                  />
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => receiptCameraInputRef.current?.click()} data-testid="button-receipt-photo-camera">
                      <Camera className="w-4 h-4" /> Camera
                    </Button>
                    <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => receiptGalleryInputRef.current?.click()} data-testid="button-receipt-photo-gallery">
                      <ImagePlus className="w-4 h-4" /> Gallery
                    </Button>
                  </div>
                  {stagedPhotos.length > 0 && (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                      {stagedPhotos.map((file, idx) => (
                        <div key={idx} className="relative border rounded-md overflow-hidden bg-muted aspect-square" data-testid={`card-staged-receipt-photo-${idx}`}>
                          {file.type.startsWith("image/") ? (
                            <img src={URL.createObjectURL(file)} alt={file.name} className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex items-center justify-center h-full w-full text-xs text-center p-1 truncate">{file.name}</div>
                          )}
                          <button
                            type="button"
                            className="absolute top-1 right-1 bg-background/90 rounded-full p-1"
                            onClick={() => removeStagedReceiptPhoto(idx)}
                            data-testid={`button-remove-staged-receipt-photo-${idx}`}
                          >
                            <X className="h-3.5 w-3.5 text-destructive" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">Photos are uploaded once you save the receipt.</p>
                </div>
              )}

              {/* 06M-C-HF §3/§4: diesel-sourced receipt — the Daily Diesel Requirement
                  IS the approved source document; hide the entire PI/Indent block. */}
              {!showPiIndentBlock(linkedDieselRequirementId) && (
                <div className="rounded-md border border-emerald-300 bg-emerald-50 dark:border-emerald-700 dark:bg-emerald-900/20 px-3 py-2.5" data-testid="notice-diesel-source">
                  <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 uppercase tracking-wide">Source</p>
                  <p className="text-sm text-emerald-800 dark:text-emerald-200 font-medium">Daily Diesel Requirement #{linkedDieselRequirementId}</p>
                  <p id="diesel-canonical-source" className="text-sm text-emerald-700 dark:text-emerald-300">Canonical Diesel / Liters source — material and UOM are locked. Purchased / Approved — no Purchase Indent needed for this receipt.</p>
                  {dieselPurchaseAttachmentId != null && (
                    <div className="mt-2 border-t border-emerald-200 dark:border-emerald-800 pt-2">
                      <p className="text-xs font-medium text-emerald-800 dark:text-emerald-200 mb-1">Purchase document linked ✓</p>
                      <AttachmentGallery
                        moduleType="diesel_purchase"
                        linkedRecordId={dieselPurchaseAttachmentId}
                        allowDelete={false}
                        emptyText="No purchase document has been attached to this Daily Diesel Purchase."
                        className="grid grid-cols-3 gap-2 max-w-sm"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Indent Ref — searchable combobox + status card */}
              {isSelectedPartyNonPurchase ? (
                <p className="text-xs text-muted-foreground" data-testid="notice-party-stock-no-pi">
                  Party-owned material — no Purchase Indent needed.
                </p>
              ) : showPiIndentBlock(linkedDieselRequirementId) && (() => {
                const approvedPIs = allPurchaseIndents.filter(pi => pi.status === "approved" || pi.status === "ordered");
                const noPiForMaterial = !!materialId && approvedPIs.length === 0;
                const selectedPI = indentRef ? allPurchaseIndents.find(pi => pi.indentNo === indentRef) : null;
                const isNotApproved = selectedPI && selectedPI.status !== "approved" && selectedPI.status !== "ordered";
                const filteredPIs = approvedPIs.filter(pi =>
                  !indentComboSearch || pi.indentNo.toLowerCase().includes(indentComboSearch.toLowerCase())
                );
                const getStatusBadge = (status: string) => {
                  switch (status) {
                    case "approved": return <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-700 text-[12px] px-1.5 py-0">APPROVED</Badge>;
                    case "pending": return <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-700 text-[12px] px-1.5 py-0">PENDING</Badge>;
                    case "completed": return <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-300 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-700 text-[12px] px-1.5 py-0">COMPLETED</Badge>;
                    case "rejected": return <Badge variant="outline" className="bg-red-50 text-red-700 border-red-300 dark:bg-red-900/30 dark:text-red-300 dark:border-red-700 text-[12px] px-1.5 py-0">REJECTED</Badge>;
                    default: return <Badge variant="outline" className="text-[12px] px-1.5 py-0">{status.toUpperCase()}</Badge>;
                  }
                };
                return (
                  <div className="space-y-1.5">
                    <Label>Indent ref. <span className="text-muted-foreground text-sm">(optional — link to purchase indent)</span></Label>
                    {noPiForMaterial && !indentRef ? (
                      <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-900/20 px-3 py-2.5" data-testid="notice-pending-pi">
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                        <p className="text-sm text-amber-700 dark:text-amber-300">
                          No approved Purchase Indent for <strong>{selectedMaterialName}</strong> — save the receipt and regularise the indent later.
                        </p>
                      </div>
                    ) : (
                      <div ref={indentComboRef} className="relative">
                        <div className="flex items-center gap-1">
                          <Input
                            value={indentRef || indentComboSearch}
                            onChange={e => {
                              if (indentLockedFromPi) return;
                              const v = e.target.value;
                              if (indentRef) {
                                setIndentRef("");
                                setIndentComboSearch(v);
                              } else {
                                setIndentComboSearch(v);
                              }
                              setIndentComboOpen(true);
                              setIndentOverride(false);
                            }}
                            onFocus={() => { if (!indentLockedFromPi) setIndentComboOpen(true); }}
                            placeholder="Type PI number to search…"
                            data-testid="input-indent-ref"
                            autoComplete="off"
                            readOnly={indentLockedFromPi}
                            className={indentLockedFromPi ? "bg-muted cursor-not-allowed" : undefined}
                          />
                          {indentRef && !indentLockedFromPi && (
                            <Button type="button" variant="ghost" size="icon" className="h-9 w-9 flex-shrink-0"
                              onClick={() => { setIndentRef(""); setIndentComboSearch(""); setIndentOverride(false); setSelectedPendingPiItemId(null); }}
                            >
                              <span className="sr-only">Clear</span>✕
                            </Button>
                          )}
                          {indentLockedFromPi && (
                            <span className="text-sm text-muted-foreground whitespace-nowrap px-1">🔒 locked</span>
                          )}
                        </div>
                        {indentComboOpen && !indentRef && filteredPIs.length > 0 && (
                          <div className="absolute z-50 w-full mt-1 bg-white dark:bg-zinc-900 border rounded-md shadow-lg max-h-48 overflow-y-auto text-sm">
                            {filteredPIs.map(pi => (
                              <div
                                key={pi.id}
                                className="px-3 py-2 cursor-pointer hover:bg-violet-50 dark:hover:bg-violet-900/20 flex items-center justify-between gap-2"
                                onMouseDown={e => {
                                  e.preventDefault();
                                  setIndentRef(pi.indentNo);
                                  setIndentComboSearch("");
                                  setIndentComboOpen(false);
                                  const pendingMatch = pendingMaterialIndents.find(p => p.indentNo === pi.indentNo);
                                  setSelectedPendingPiItemId(pendingMatch?.itemId ?? null);
                                }}
                                data-testid={`option-indent-${pi.indentNo}`}
                              >
                                <span className="font-semibold text-sm">{pi.indentNo}</span>
                                {getStatusBadge(pi.status)}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {selectedPI && (
                      <div className={`rounded-md border p-2.5 space-y-1 text-sm ${isNotApproved ? "border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-900/20" : "border-emerald-300 bg-emerald-50 dark:border-emerald-700 dark:bg-emerald-900/20"}`}>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold">{selectedPI.indentNo}</span>
                          {getStatusBadge(selectedPI.status)}
                          <span className="text-muted-foreground">{selectedPI.items.length} item{selectedPI.items.length !== 1 ? "s" : ""}</span>
                          {selectedPI.date && <span className="text-muted-foreground">· {selectedPI.date}</span>}
                          {selectedPI.raisedBy && <span className="text-muted-foreground">by {selectedPI.raisedBy}</span>}
                        </div>
                        {selectedPI.items.slice(0, 3).map((it, i) => (
                          <div key={i} className="text-muted-foreground">{it.description} — {it.qty} {it.uom}</div>
                        ))}
                        {selectedPI.items.length > 3 && <div className="text-muted-foreground">+{selectedPI.items.length - 3} more</div>}
                      </div>
                    )}
                    {isNotApproved && (
                      <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-900/20 px-3 py-2">
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                        <div className="flex-1 space-y-1">
                          <p className="text-sm font-medium text-amber-700 dark:text-amber-300">
                            This indent is <strong>{selectedPI.status.toUpperCase()}</strong> — not yet approved.
                          </p>
                          <label className="flex items-center gap-2 text-sm cursor-pointer">
                            <input
                              type="checkbox"
                              checked={indentOverride}
                              onChange={e => setIndentOverride(e.target.checked)}
                              data-testid="checkbox-indent-override"
                            />
                            <span className="text-amber-700 dark:text-amber-300">Override — proceed with unapproved indent</span>
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {submissionFeedback?.kind === "error" && (
                <div
                  role="alert"
                  aria-live="assertive"
                  className="flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2.5 text-red-800 dark:border-red-700 dark:bg-red-900/20 dark:text-red-200"
                  data-testid="receipt-submission-error"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                  <div>
                    <p className="text-sm font-semibold">{submissionFeedback.title}</p>
                    <p className="text-sm">{submissionFeedback.description}</p>
                  </div>
                </div>
              )}
              <div className="space-y-1.5">
                <Button onClick={handleSubmit} className="w-full" disabled={submissionLocked || createMutation.isPending || updateMutation.isPending || !materialId || !quantity} data-testid="button-save-receipt">
                  {(submissionLocked || createMutation.isPending || updateMutation.isPending) ? <Loader2 className="w-4 h-4 animate-spin" /> : editingReceipt ? "Update Receipt" : "Save Receipt"}
                </Button>
                {!editingReceipt && <AutoSaveIndicator lastSavedAt={lastSavedAt} className="justify-center w-full" />}
              </div>
            </div>
              </>
            )}
          </DialogContent>
        </Dialog>
      </div>

      {submissionFeedback && (!dialogOpen || submissionFeedback.kind === "success") && (
        <div
          role={submissionFeedback.kind === "error" ? "alert" : "status"}
          aria-live={submissionFeedback.kind === "error" ? "assertive" : "polite"}
          className={`flex items-start gap-2 rounded-md border px-3 py-2.5 ${
            submissionFeedback.kind === "success"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-200"
              : "border-red-300 bg-red-50 text-red-800 dark:border-red-700 dark:bg-red-900/20 dark:text-red-200"
          }`}
          data-testid={`receipt-submission-${submissionFeedback.kind}`}
        >
          {submissionFeedback.kind === "success"
            ? <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" />
            : <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />}
          <div>
            <p className="text-sm font-semibold">{submissionFeedback.title}</p>
            <p className="text-sm">{submissionFeedback.description}</p>
          </div>
        </div>
      )}

      {/* Export/Print Actions */}
      {canExport && (
        <div className="flex flex-wrap items-center gap-4 p-4 rounded-lg bg-muted/50">
          <div className="flex items-center gap-2 ml-auto flex-wrap">
            <Button size="sm" variant="outline" className="gap-1" onClick={handleExportExcelClick} disabled={!filteredReceipts.length} data-testid="button-export-excel">
              <Download className="w-4 h-4" /> Export Excel
            </Button>
            <Button size="sm" variant="outline" className="gap-1" onClick={handleExportPdfClick} disabled={!filteredReceipts.length} data-testid="button-export-pdf">
              <Download className="w-4 h-4" /> Export PDF
            </Button>
            <Button size="sm" variant="outline" className="gap-1" onClick={handlePrintClick} data-testid="button-print">
              <Printer className="w-4 h-4" /> Print
            </Button>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <Card>
        <CardContent className="pt-6">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <Label className="text-sm text-muted-foreground">DATE FROM</Label>
              <Input
                type="date"
                value={filterDateFrom}
                onChange={(e) => setFilterDateFrom(e.target.value)}
                data-testid="input-filter-date-from"
              />
            </div>
            <div>
              <Label className="text-sm text-muted-foreground">DATE TO</Label>
              <Input
                type="date"
                value={filterDateTo}
                onChange={(e) => setFilterDateTo(e.target.value)}
                data-testid="input-filter-date-to"
              />
            </div>
            <div>
              <Label className="text-sm text-muted-foreground">PARTY</Label>
              <Select value={filterPartyId} onValueChange={setFilterPartyId}>
                <SelectTrigger data-testid="select-filter-party">
                  <SelectValue placeholder="All Parties" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Parties</SelectItem>
                  {parties?.map((party) => (
                    <SelectItem key={party.id} value={String(party.id)} className="entity-name">{party.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-sm text-muted-foreground">MATERIAL</Label>
              <Select value={filterMaterialId} onValueChange={setFilterMaterialId}>
                <SelectTrigger data-testid="select-filter-material">
                  <SelectValue placeholder="All Materials" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Materials</SelectItem>
                  {materials?.map((material) => (
                    <SelectItem key={material.id} value={String(material.id)} className="entity-name">{material.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <Button
              size="sm"
              variant={filterUnapprovedIndent ? "default" : "outline"}
              className={filterUnapprovedIndent ? "bg-amber-600 hover:bg-amber-700 text-white border-amber-600" : ""}
              onClick={() => setFilterUnapprovedIndent(!filterUnapprovedIndent)}
              data-testid="btn-filter-unapproved-indent"
            >
              <ShieldAlert className="w-3.5 h-3.5 mr-1.5" />
              Unapproved Indent Only
            </Button>
            {filterUnapprovedIndent && (
              <span className="text-sm text-amber-600 dark:text-amber-400" data-testid="text-unapproved-filter-active">
                Showing receipts linked to pending or rejected indents
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteConfirmId !== null} onOpenChange={(open) => !open && setDeleteConfirmId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm delete</DialogTitle>
          </DialogHeader>
          <p>
            {(() => {
              const r = receipts?.find((x) => x.id === deleteConfirmId);
              const qtyText = r ? `${r.quantity} ${r.uom}` : "its quantity";
              return r?.isCancelled
                ? `This receipt is already cancelled — its stock was reversed at cancellation. Deleting removes the record permanently. This cannot be undone.`
                : `This receipt added ${qtyText} to Plant Stock. The stock effect will be reversed before deletion. This cannot be undone.`;
            })()}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteConfirmId(null)}>Cancel</Button>
            <Button variant="destructive" onClick={() => deleteConfirmId && deleteMutation.mutate(deleteConfirmId)} disabled={deleteMutation.isPending}>
              {deleteMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Totals Summary */}
      {(filteredTotals.length > 0 || showDieselFigures) && (
        <Card className="bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800">
          <CardContent className="py-4">
            <div className="flex flex-wrap items-center gap-4">
              <span className="font-semibold text-green-700 dark:text-green-300">Filtered Totals:</span>
              {filteredTotals.map((t, i) => (
                <Badge key={i} variant="outline" className="text-green-700 dark:text-green-300 border-green-400 dark:border-green-600 text-sm px-3 py-1">
                  <span className="entity-name">{t.materialName}</span>: {t.total.toFixed(3)} {t.uom}
                </Badge>
              ))}
              {showDieselFigures && (
                <>
                  <Badge variant="outline" data-testid="diesel-issued-badge" title="Diesel issued to equipment plus direct site purchases; all parties/sites, within the selected receipt date range (ledger dates)." className="text-green-700 dark:text-green-300 border-green-400 dark:border-green-600 text-sm px-3 py-1">
                    Issued (all sites, selected dates): {issuedDisplay}
                  </Badge>
                  <Badge variant="outline" data-testid="diesel-stock-badge" title="Current diesel plant stock across all parties (not direct-purchase site stock); not restricted by the receipt date range. Includes receipts immediately on creation, even before Final Submit." className="text-green-700 dark:text-green-300 border-green-400 dark:border-green-600 text-sm px-3 py-1">
                    Present Stock (current plant, all parties): {stockDisplay}
                  </Badge>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Package className="w-5 h-5" />
            Receipt Log
            {filteredReceipts.length > 0 && (
              <Badge variant="secondary">{filteredReceipts.length} records</Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center p-8">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
          ) : !filteredReceipts.length ? (
            <p className="text-muted-foreground text-center py-8">
              {receipts?.length ? "No receipts match the current filters." : "No receipts recorded yet."}
            </p>
          ) : (
            <div className="space-y-6">
              {sortedDates.map((dateKey) => {
                const dayReceipts = groupedReceipts[dateKey].sort((a, b) =>
                  `${b.date}T${b.time || ""}`.localeCompare(`${a.date}T${a.time || ""}`),
                );
                const dayTotal = filterMaterialId !== "all"
                  ? dayReceipts.reduce((sum, r) => sum + r.quantity, 0)
                  : null;
                const dayUom = dayTotal !== null && dayReceipts.length > 0 ? dayReceipts[0].uom : null;
                return (
                  <div key={dateKey}>
                    <div className="sticky top-14 z-10 bg-background border-b pb-2 mb-3 pt-1">
                      <h3 className="font-semibold text-lg flex items-center justify-between gap-2">
                        <span>Invoice date — {format(new Date(dateKey), "EEEE, dd MMM yyyy")}</span>
                        {dayTotal !== null && (
                          <span className="text-sm font-medium text-primary bg-primary/10 px-2 py-0.5 rounded">
                            Total: {dayTotal.toFixed(3)} {dayUom}
                          </span>
                        )}
                      </h3>
                    </div>
                    <div className="space-y-2">
                      {dayReceipts.map((receipt) => {
                        const isExpanded = expandedIds.has(receipt.id);
                        return (
                          <div
                            key={receipt.id}
                            ref={receipt.id === localHighlightId ? highlightRowRef : null}
                            className={`rounded-lg overflow-hidden transition-all duration-500 ${receipt.id === localHighlightId ? "bg-yellow-100 dark:bg-yellow-900/40 ring-2 ring-yellow-400 dark:ring-yellow-600" : "bg-muted/50"}`}
                          >
                            <div
                              className="flex items-center gap-2 px-3 py-2.5 cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                              onClick={() => setExpandedIds(prev => { const s = new Set(prev); s.has(receipt.id) ? s.delete(receipt.id) : s.add(receipt.id); return s; })}
                            >
                              <ChevronRight className={`w-4 h-4 shrink-0 text-muted-foreground transition-transform duration-150 ${isExpanded ? "rotate-90" : ""}`} />
                              <div className="flex-1 flex items-center gap-x-4 gap-y-1 flex-wrap text-sm min-w-0">
                                {(receipt as any).receiptNo && (
                                  <span className="text-[12px] font-mono font-semibold bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-700 px-1.5 py-0.5 rounded" data-testid={`text-recv-no-${receipt.id}`}>
                                    {(receipt as any).receiptNo}
                                  </span>
                                )}
                                 <span className="text-sm font-medium">Invoice {getReceiptTransactionDate(receipt)}</span>
                                <span className="text-sm text-muted-foreground">
                                  Entered {receipt.date}{receipt.time ? ` ${receipt.time}` : ""}
                                </span>
                                <div className="text-xs text-muted-foreground" data-testid={`text-entered-by-${receipt.id}`}>
                                  <SavedByLine record={receipt} />
                                </div>
                                <span className="font-semibold">{getMaterialName(receipt.materialId)}</span>
                                <span className="font-medium">
                                  {receipt.packedCount != null
                                    ? `${receipt.packedCount} ${receipt.packedUnitName || receipt.uom}${receipt.packedStockQuantity != null ? ` (= ${Number(receipt.packedStockQuantity).toFixed(3)} ${normalizeWeightUnit(materials?.find(material => material.id === receipt.materialId)?.defaultUom || "MT")})` : ""}`
                                    : `${receipt.quantity} ${receipt.uom}`}
                                </span>
                                {receipt.vehicleNumber && <span className="entity-name text-sm text-muted-foreground">{receipt.vehicleNumber}</span>}
                                {receipt.driverName && <span className="text-sm text-muted-foreground">Driver: {formatPersonName(receipt.driverName)}</span>}
                                {receipt.receivedByName && <span className="text-sm text-muted-foreground">Received by: {formatPersonName(receipt.receivedByName)}</span>}
                                <div className="ml-auto" onClick={event => event.stopPropagation()}>
                                  <MaterialReceiptSlipActions
                                    mode="row"
                                    record={toReceiptSlipData(receipt)}
                                    company={{ ...companyInfo, shortName: companyShortName, defaultPlantName }}
                                    logoFile={logoFile}
                                  />
                                </div>
                                {receipt.supplier && <span className="entity-name text-sm text-muted-foreground">{receipt.supplier}</span>}
                                {isPartyReceipt(receipt) && (
                                  <Badge
                                    variant="outline"
                                    className="text-[12px] px-1.5 py-0 border-slate-300 text-slate-600 dark:border-slate-600 dark:text-slate-300"
                                    data-testid={`badge-party-stock-${receipt.id}`}
                                  >
                                    {getPartyName(receipt.partyId, receipt.materialId)} stock
                                  </Badge>
                                )}
                                 {!isPartyReceipt(receipt) && showPiPendingBadge({
                                   linkedDieselRequirementId: (receipt as any).linkedDieselRequirementId,
                                   indentRef: (receipt as any).indentRef,
                                   indentStatus: indentStatusMap[(receipt as any).indentRef],
                                 }) && (
                                  <Badge variant="outline" className="text-[12px] px-1.5 py-0 border-amber-400 text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20" data-testid={`badge-pi-pending-${receipt.id}`}>PI Pending</Badge>
                                )}
                                 {(receipt as any).dieselExceptionReason && (receipt as any).linkedDieselRequirementId == null && (
                                   <Badge variant="outline" className="text-[12px] px-1.5 py-0 border-orange-500 text-orange-700 dark:text-orange-300 bg-orange-50 dark:bg-orange-900/20" data-testid={`badge-diesel-regularisation-${receipt.id}`}>
                                     Diesel Pending Regularisation
                                   </Badge>
                                 )}
                                {(() => {
                                   const closureStatus = receiptClosureStatus((receipt as any).documentStatus, (receipt as any).hasRequiredDoc);
                                   if (closureStatus === "Final Submitted") {
                                    return (
                                      <Badge variant="outline" className="text-[12px] px-1.5 py-0 border-emerald-400 text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 gap-1" data-testid={`badge-doc-status-${receipt.id}`}>
                                        <Lock className="w-3 h-3" /> Final Submitted
                                      </Badge>
                                    );
                                  }
                                   if (isPartyReceipt(receipt)) return null;
                                   if (closureStatus === "Pending Document") {
                                    return (
                                      <Badge variant="outline" className="text-[12px] px-1.5 py-0 border-red-400 text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/20 gap-1" data-testid={`badge-doc-status-${receipt.id}`}>
                                        <FileWarning className="w-3 h-3" /> Pending Document
                                      </Badge>
                                    );
                                  }
                                  return (
                                    <Badge variant="outline" className="text-[12px] px-1.5 py-0 border-sky-400 text-sky-700 dark:text-sky-400 bg-sky-50 dark:bg-sky-900/20" data-testid={`badge-doc-status-${receipt.id}`}>
                                       Ready to Final Submit
                                    </Badge>
                                  );
                                })()}
                              </div>
                              <div className="flex gap-1 shrink-0 ml-2" onClick={e => e.stopPropagation()}>
                                <AuditHistoryButton size="icon" variant="ghost" onClick={() => setHistoryReceiptId(receipt.id)} data-testid={`button-history-receipt-${receipt.id}`} title="History">
                                  <History className="w-4 h-4 text-muted-foreground" />
                                </AuditHistoryButton>
                                {canEdit && (receipt as any).documentStatus !== "submitted" && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    onClick={() => finalSubmitMutation.mutate(receipt.id)}
                                    disabled={finalSubmitMutation.isPending || (!(receipt as any).hasRequiredDoc && !isPartyReceipt(receipt))}
                                    data-testid={`button-final-submit-receipt-${receipt.id}`}
                                       title={(receipt as any).hasRequiredDoc || isPartyReceipt(receipt) ? "Final Submit" : "Upload a bill/challan/DC/invoice/receipt document first"}
                                  >
                                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                                  </Button>
                                )}
                                {(receipt as any).documentStatus === "submitted" && canDirectEditSubmittedReceipt && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleEditClick(receipt, 0)}
                                    data-testid={`button-correct-submitted-receipt-${receipt.id}`}
                                    title="Correct this locked receipt"
                                    className="gap-1"
                                  >
                                    <Edit className="w-3.5 h-3.5" />
                                    Correct
                                  </Button>
                                )}
                                {(receipt as any).documentStatus === "submitted" && !canDirectEditSubmittedReceipt && (
                                  <EditPermissionButton
                                    recordType="material_receipt"
                                    recordId={receipt.id}
                                    onEditGranted={(requestId) => handleEditClick(receipt, requestId)}
                                     deferConsumeUntilSave
                                    size="sm"
                                  />
                                )}
                                {(canEdit || featureCan("plant_receipts", "cancel")) && (receipt as any).documentStatus !== "submitted" && (
                                  <>
                                    {/* 06M-D: a cancelled receipt is terminal — no edit or re-cancel;
                                        its stock was already reversed. Delete stays (admin-gated). */}
                                    {!(receipt as any).isCancelled && (
                                      <>
                                        {canEdit && <Button size="icon" variant="ghost" onClick={() => handleEditClick(receipt)} data-testid={`button-edit-receipt-${receipt.id}`}>
                                          <Edit className="w-4 h-4" />
                                        </Button>}
                                        {featureCan("plant_receipts", "cancel") && <Button size="icon" variant="ghost" onClick={() => setCancelReceiptId(receipt.id)} data-testid={`button-cancel-receipt-${receipt.id}`} title="Cancel">
                                          <Ban className="w-4 h-4 text-amber-600" />
                                        </Button>}
                                      </>
                                    )}
                                    {featureCan("plant_receipts", "cancel") && <Button size="icon" variant="ghost" onClick={() => handleDeleteClick(receipt.id)} data-testid={`button-delete-receipt-${receipt.id}`}>
                                      <Trash2 className="w-4 h-4 text-destructive" />
                                    </Button>}
                                  </>
                                )}
                              </div>
                            </div>
                            {isExpanded && (
                              <div className="px-4 pb-4 pt-3 border-t border-border/50">
                                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2 text-sm">
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Receipt no.</span>
                                    <span className="font-medium font-mono text-sm">{(receipt as any).receiptNo || "—"}</span>
                                  </div>
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Entry date</span>
                                    <span className="font-medium">{receipt.date}</span>
                                  </div>
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Entry time</span>
                                    <span className="font-medium">{receipt.time || "-"}</span>
                                  </div>
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Material</span>
                                    <span className="font-medium">{getMaterialName(receipt.materialId)}</span>
                                  </div>
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Quantity</span>
                                    <span className="font-medium">{receipt.quantity} {receipt.uom}</span>
                                  </div>
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Vehicle</span>
                                    <span className="font-medium">{receipt.vehicleNumber || "-"}</span>
                                  </div>
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Driver</span>
                                    <span className="font-medium">{formatPersonName(receipt.driverName) || "—"}</span>
                                  </div>
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Received by</span>
                                    <span className="font-medium">{formatPersonName(receipt.receivedByName) || "—"}</span>
                                  </div>
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Supplier challan</span>
                                    <span className="font-medium">{receipt.challanNumber || "-"}</span>
                                  </div>
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Supplier/Vendor</span>
                                    <span className="font-medium">{receipt.supplier || "-"}</span>
                                  </div>
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Transporter</span>
                                    <span className="font-medium">{receipt.transporter || "-"}</span>
                                  </div>
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Party/job</span>
                                    <span className="font-medium">{getPartyName(receipt.partyId, receipt.materialId)}</span>
                                  </div>
                                  {(receipt as any).invoiceNo && (
                                    <div>
                                      <span className="text-muted-foreground text-sm block">Invoice no.</span>
                                      <span className="font-medium">{(receipt as any).invoiceNo}</span>
                                    </div>
                                  )}
                                  <div>
                                    <span className="text-muted-foreground text-sm block">Invoice date</span>
                                    <span className="font-medium">{getReceiptTransactionDate(receipt)}</span>
                                  </div>
                                  {(receipt as any).indentRef && !isPartyReceipt(receipt) && (
                                    <div>
                                      <span className="text-muted-foreground text-sm block">Indent Ref</span>
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <Badge variant="outline" className="text-sm border-violet-400 text-violet-700 dark:text-violet-400" data-testid={`badge-indent-ref-${receipt.id}`}>{(receipt as any).indentRef}</Badge>
                                        {(() => {
                                          const status = indentStatusMap[(receipt as any).indentRef];
                                          if (!status) return null;
                                          switch (status) {
                                            case "approved": return <Badge variant="outline" className="text-[12px] px-1.5 py-0 bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-700" data-testid={`badge-indent-status-${receipt.id}`}>APPROVED</Badge>;
                                            case "pending": return <Badge variant="outline" className="text-[12px] px-1.5 py-0 bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-700" data-testid={`badge-indent-status-${receipt.id}`}>PENDING</Badge>;
                                            case "rejected": return <Badge variant="outline" className="text-[12px] px-1.5 py-0 bg-red-50 text-red-700 border-red-300 dark:bg-red-900/30 dark:text-red-300 dark:border-red-700" data-testid={`badge-indent-status-${receipt.id}`}>REJECTED</Badge>;
                                            default: return <Badge variant="outline" className="text-[12px] px-1.5 py-0" data-testid={`badge-indent-status-${receipt.id}`}>{status.toUpperCase()}</Badge>;
                                          }
                                        })()}
                                      </div>
                                    </div>
                                  )}
                                  {receipt.tankNumber && (
                                    <div>
                                      <span className="text-muted-foreground text-sm block">Tank</span>
                                      <Badge variant="outline">{getMaterialTankLabel(receipt.materialId, receipt.tankNumber)}</Badge>
                                    </div>
                                  )}
                                </div>
                                <div className="mt-3">
                                  <span className="text-muted-foreground text-sm block mb-1.5">Attachments</span>
                                  <AttachmentGallery
                                    moduleType="material_receipt"
                                    linkedRecordId={receipt.id}
                                    allowDelete={false}
                                    emptyText="No photos attached."
                                    className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 gap-2 max-w-2xl"
                                  />
                                </div>
                                 {(() => {
                                   if (isPartyReceipt(receipt)) return null;
                                   const closureStatus = receiptClosureStatus((receipt as any).documentStatus, (receipt as any).hasRequiredDoc);
                                   if (closureStatus !== "Pending Document") return null;
                                   return (
                                     <div className="mt-3 flex items-start gap-2 rounded-md border border-red-300 bg-red-50 dark:bg-red-900/20 dark:border-red-700 px-3 py-2" data-testid={`notice-document-required-${receipt.id}`}>
                                       <FileWarning className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                                       <span className="text-sm text-red-700 dark:text-red-300">Supporting bill/challan/receipt document pending. Add it using Edit before final submission.</span>
                                     </div>
                                   );
                                 })()}
                                {(receipt as any).linkedDieselRequirementId != null && (
                                  <div className="mt-3 flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 dark:border-emerald-700 px-3 py-2" data-testid={`notice-diesel-source-${receipt.id}`}>
                                    <div className="flex-1">
                                       <span className="text-sm text-emerald-700 dark:text-emerald-300">Purchase document linked ✓ from <Link href={`/plant/diesel-requirements?dieselReqId=${(receipt as any).linkedDieselRequirementId}`} className="font-semibold underline underline-offset-2 hover:text-emerald-900 dark:hover:text-emerald-100" data-testid={`link-diesel-requirement-${(receipt as any).linkedDieselRequirementId}`}>Daily Diesel Requirement #{(receipt as any).linkedDieselRequirementId}</Link>. It appears once under Attachments above.</span>
                                    </div>
                                  </div>
                                )}
                                 {(receipt as any).dieselExceptionReason && (receipt as any).linkedDieselRequirementId == null && (
                                   <div className="mt-3 flex items-start gap-2 rounded-md border border-orange-400 bg-orange-50 dark:bg-orange-900/20 dark:border-orange-700 px-3 py-2" data-testid={`notice-diesel-regularisation-${receipt.id}`}>
                                     <AlertTriangle className="w-4 h-4 text-orange-600 dark:text-orange-300 shrink-0 mt-0.5" />
                                     <div>
                                       <p className="text-sm font-semibold text-orange-800 dark:text-orange-200">Diesel receipt pending regularisation</p>
                                       <p className="text-sm text-orange-700 dark:text-orange-300">Exception reason: {(receipt as any).dieselExceptionReason}</p>
                                     </div>
                                   </div>
                                 )}
                                {(() => {
                                  const indentRef = (receipt as any).indentRef;
                                  const indentStatus = indentRef ? indentStatusMap[indentRef] : undefined;
                                  const needsNotice = showRegulariseIndentNotice({
                                    linkedDieselRequirementId: (receipt as any).linkedDieselRequirementId,
                                    indentRef,
                                    indentStatus,
                                  });
                                 if (!needsNotice || isPartyReceipt(receipt)) return null;
                                  return (
                                    <div className="mt-3 flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 px-3 py-2" data-testid={`notice-pi-pending-${receipt.id}`}>
                                      <svg className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" /></svg>
                                      <span className="text-sm text-amber-700 dark:text-amber-300 flex-1">No approved indent linked — regularise this receipt through its Edit action.</span>
                                    </div>
                                  );
                                })()}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <CancelDialog
        open={cancelReceiptId !== null}
        onOpenChange={(v) => !v && setCancelReceiptId(null)}
        cancelUrl={`/api/plant-module/material-receipts/${cancelReceiptId}/cancel`}
        recordLabel={`Material Receipt #${cancelReceiptId}`}
        invalidateQueryKeys={[
          "/api/plant-module/material-receipts",
          "/api/plant-module/stock-balances",
          "/api/plant-module/stock-ledger",
          "/api/diesel-requirements/receipt-status",
        ]}
        warningText={(() => {
          const r = receipts?.find((x) => x.id === cancelReceiptId);
          if (!r) return undefined;
          const matName = materials?.find((m) => m.id === r.materialId)?.name ?? "this material";
          return `Cancelling this receipt will reverse ${r.quantity} ${r.uom} of ${matName} from recorded Plant Stock.`;
        })()}
      />
      <HistoryDialog
        open={historyReceiptId !== null}
        onOpenChange={(v) => !v && setHistoryReceiptId(null)}
        module="material_receipts"
        transactionId={historyReceiptId}
        recordLabel={`Material Receipt #${historyReceiptId}`}
      />
    </div>
  );
}
