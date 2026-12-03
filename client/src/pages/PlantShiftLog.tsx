import { useState, useEffect, useMemo, useRef, useCallback, type ReactNode } from "react";
import { useFormDraft } from "@/hooks/use-form-draft";
import { AutoSaveIndicator } from "@/components/AutoSaveIndicator";
import { DraftRestoredBanner } from "@/components/DraftRestoredBanner";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link, useRoute, useLocation } from "wouter";
import { useOrigin } from "@/hooks/use-origin";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Camera, Check, ChevronLeft, ChevronDown, Plus, Trash2, Save, FileText, Loader2, Pencil, Users, FolderOpen, X, Download } from "lucide-react";
import { EditPermissionButton } from "@/components/EditPermissionButton";
import * as XLSX from "xlsx";
import { format, parseISO, subDays } from "date-fns";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { ToastAction } from "@/components/ui/toast";
import { Switch } from "@/components/ui/switch";
import { SHIFT_IDLE_REASONS, LABOUR_CATEGORIES, LABOUR_GENDERS } from "@shared/schema";
import type { PlantShiftLog as PlantShiftLogRow, PlantShiftLogWithDetails, BitumenHeatingSession, Personnel } from "@shared/schema";
import { getVolumeAtDepth, BITUMEN_DENSITY_KG_PER_LITER, LDO_DENSITY_KG_PER_LITER } from "@shared/bitumen-dip-chart";
import { getLdoVolumeAtDepth } from "@shared/ldo-dip-chart";
import { calculateHeatingSessionConsumedLitres, calculatePlantLdo } from "@shared/plantLdoAccounting";
import DryerSourceFixDialog from "@/components/DryerSourceFixDialog";
import type { DryerSourceFixTarget } from "@/components/DryerSourceFixDialog";
import { TankDipCamera } from "@/components/TankDipCamera";
import { requiredDipTanks, tankStockAtDip, type TankDipPhoto, type TankPlantSettings } from "@shared/tankBookStock";

export function ShiftDipPhoto({ label, value, onChange, onBusyChange, disabled, required = false }: {
  label: string;
  value: TankDipPhoto | null;
  onChange(value: TankDipPhoto): void;
  onBusyChange(busy: boolean): void;
  disabled: boolean;
  required?: boolean;
}) {
  const busyHandler = useRef(onBusyChange);
  busyHandler.current = onBusyChange;
  const reportBusy = useCallback((busy: boolean) => busyHandler.current(busy), []);
  return <Dialog>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" size="icon" className="relative h-8 w-8 shrink-0"
        aria-label={`${label} photo${required ? " required" : ""}${value ? " saved" : ""}`}>
        <Camera className="h-4 w-4" />
        {required && <span aria-hidden="true" className="absolute -right-1 -top-2 font-bold text-destructive">*</span>}
        {value && <Check aria-hidden="true" className="absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full bg-background text-green-700" />}
      </Button>
    </DialogTrigger>
    <DialogContent className="max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-sm overflow-y-auto [&_[data-testid=tank-dip-camera]>p:first-child]:hidden">
      <DialogHeader><DialogTitle>{label} photo</DialogTitle></DialogHeader>
      <TankDipCamera value={value} onChange={onChange} onBusyChange={reportBusy} disabled={disabled} required={required} />
      <DialogFooter><DialogClose asChild><Button type="button" variant="outline">Close</Button></DialogClose></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function DipTableHead() {
  return <div role="row" className="hidden grid-cols-[minmax(0,1fr)_5rem_7rem_2.5rem] items-center gap-3 pb-1 text-xs text-muted-foreground sm:grid">
    <span role="columnheader">Tank</span>
    <span role="columnheader" className="text-right">Dip (cm)</span>
    <span role="columnheader" className="text-right">Stock</span>
    <span role="columnheader" className="text-right">Photo</span>
  </div>;
}

function DipTableRow({ label, value, set, testId, hint, hintId, rowId, photo }: {
  label: string; value: string; set(value: string): void; testId: string;
  hint: string | null; hintId: string; rowId: string; photo?: ReactNode;
}) {
  return <div role="row" data-testid={rowId}
    className="grid min-w-0 grid-cols-[5rem_minmax(0,1fr)_2.5rem] items-center gap-x-3 gap-y-1 border-b py-1.5 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_5rem_7rem_2.5rem]">
    <div role="cell" className="col-span-3 min-w-0 sm:col-span-1">
      <Label htmlFor={testId} className="text-sm">{label}</Label>
    </div>
    <div role="cell">
      <Input id={testId} className="h-9 w-full min-w-0 px-2 text-right tabular-nums" type="number" step="0.1"
        value={value} onChange={event => set(event.target.value)} data-testid={testId} />
    </div>
    <span role="cell" className="whitespace-nowrap text-right text-sm tabular-nums" data-testid={hintId}>
      {hint && <span className="sm:hidden">= </span>}{hint || "—"}
    </span>
    <div role="cell" className="flex justify-end">{photo ?? <span aria-label="Photo not applicable">—</span>}</div>
  </div>;
}

type ManpowerRow = {
  name: string;
  role?: string | null;
  contractorName?: string | null;
  category?: string | null;
  gender?: string | null;
};
type IdleRow = { startTime: string; endTime?: string | null; reason: string; remarks?: string | null };

import { ReportExportGate } from "@/components/ReportExportGate";
import { useAuth } from "@/lib/auth-context";
import { useFeatureFlags } from "@/lib/featureFlags";
import { personnelNameOptions } from "@/lib/personnelNameOptions";
import { PLANT_RUN_SECTIONS, PLANT_RUN_TYPE_LABELS, type PlantRunType, plantRunHours as calculatePlantRunHours } from "@shared/plantRunType";
import { LabourBlocksSection, type LabourBlockDraft } from "@/components/LabourBlocksSection";
import { combineShiftManpower } from "@shared/labourBlocks";
import { PlantDaySummary, plantTimeHours } from "@/components/PlantDaySummary";
import { SavedByLine } from "@/components/SavedByLine";

export default function PlantShiftLog() {
  const { toast } = useToast();
  const { defaultPlantName } = useFeatureFlags();
  const { featureCan, sectionCan, user } = useAuth();
  const canVerify = featureCan("hmp_rmc", "verify");
  const canViewNormActual = sectionCan("plant_norm_vs_actual", "view");
  const canAddPlantReceipt = featureCan("plant_receipts", "add");
  const canEditPlantDay = featureCan("hmp_rmc", "add") || featureCan("hmp_rmc", "edit");
  const { isFromPortal, appendPlantContext, getPlantBackLink } = useOrigin();
  const [, params] = useRoute("/plant/shift-log/:date");
  const [currentLocation] = useLocation();
  const today = format(new Date(), "yyyy-MM-dd");
  const dateParam = params?.date || today;

  // View mode: list when no :date in URL, edit when specific date.
  const [viewMode, setViewMode] = useState<"list" | "edit">(params?.date ? "edit" : "list");
  const [recordReadOnly, setRecordReadOnly] = useState(!!params?.date);
  const [listDateFrom, setListDateFrom] = useState(format(subDays(new Date(), 30), "yyyy-MM-dd"));
  const [listDateTo, setListDateTo] = useState(today);
  const [listDryerFilter, setListDryerFilter] = useState<"all" | "TANK_1" | "TANK_2">("all");
  // Always return to operations tab — shift logs live on the operations tab regardless
  // of which tab the user may have arrived from.
  const backLink = getPlantBackLink({ defaultTab: "operations" });

  const [date, setDate] = useState(dateParam);
  const [shiftCode, setShiftCode] = useState("DAY");
  const [plantStartTime, setPlantStartTime] = useState("");
  const [plantStopTime, setPlantStopTime] = useState("");
  const [runType, setRunType] = useState<PlantRunType>("production");
  const [sectionsRun, setSectionsRun] = useState<string[]>([]);
  const [burnerLit, setBurnerLit] = useState(false);
  const [problemsFound, setProblemsFound] = useState("");
  const [weather, setWeather] = useState("");
  const [ambientTemp, setAmbientTemp] = useState("");
  const [operatorName, setOperatorName] = useState("");
  const [openingDipPhotos, setOpeningDipPhotos] = useState<Record<string, TankDipPhoto>>({});
  const [openingDipCameraBusy, setOpeningDipCameraBusy] = useState<Record<string, boolean>>({});
  const [openingDipWarnings, setOpeningDipWarnings] = useState<string[]>([]);
  const operatorPrefillRef = useRef<{ date: string; applied: boolean }>({ date: "", applied: false });
  const [supervisorName, setSupervisorName] = useState("");
  const [remarks, setRemarks] = useState("");
  const [closeReason, setCloseReason] = useState("");

  const [bitumenTank1Temp, setBitumenTank1Temp] = useState("");
  const [bitumenTank2Temp, setBitumenTank2Temp] = useState("");
  const [bitumenTank1OpeningDip, setBitumenTank1OpeningDip] = useState("");
  const [bitumenTank1ClosingDip, setBitumenTank1ClosingDip] = useState("");
  const [bitumenTank2OpeningDip, setBitumenTank2OpeningDip] = useState("");
  const [bitumenTank2ClosingDip, setBitumenTank2ClosingDip] = useState("");

  const [ldoTank1OpeningMeter, setLdoTank1OpeningMeter] = useState("");
  const [ldoTank1ClosingMeter, setLdoTank1ClosingMeter] = useState("");
  const [ldoTank2OpeningMeter, setLdoTank2OpeningMeter] = useState("");
  const [ldoTank2ClosingMeter, setLdoTank2ClosingMeter] = useState("");
  const [ldoTank1OpeningDip, setLdoTank1OpeningDip] = useState("");
  const [ldoTank1ClosingDip, setLdoTank1ClosingDip] = useState("");
  const [ldoTank2OpeningDip, setLdoTank2OpeningDip] = useState("");
  const [ldoTank2ClosingDip, setLdoTank2ClosingDip] = useState("");
  // Which physical tank fed the dryer this shift; controls which tank's
  // stock balance the dryer-meter consumption debits.
  const [dryerFedFrom, setDryerFedFrom] = useState<"TANK_1" | "TANK_2" | null>(null);
  const [dryerFedFromNote, setDryerFedFromNote] = useState("");
  // Task #254 — operator toggle: when on, the boiler runs during production
  // and the Boiler Meter opening/closing inputs are shown (auto-fill from the
  // most recent heating session's closing meter). When off, those inputs are
  // hidden and contribute zero to the boiler-LDO total in the daily report.
  const [boilerRunsDuringProduction, setBoilerRunsDuringProduction] = useState(false);
  const [noMainPlantOps, setNoMainPlantOps] = useState(false);
  const [fixDialog, setFixDialog] = useState<{ open: boolean; target: DryerSourceFixTarget | null }>({ open: false, target: null });
  const [postSaveWarnings, setPostSaveWarnings] = useState<string[]>([]);
  // Step 2 — detect ?focus=dryerFedFrom in URL so we can scroll and highlight
  // the "Which tank feeds the dryer?" field when navigated from a mismatch link.
  const focusDryerParam = useMemo(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("focus") === "dryerFedFrom";
  }, []);
  const [dryerHighlighted, setDryerHighlighted] = useState(false);
  const dryerFocusRef = useRef<HTMLDivElement | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const isProductionRun = runType === "production";

  const [manpower, setManpower] = useState<ManpowerRow[]>([]);
  const [labourBlocks, setLabourBlocks] = useState<LabourBlockDraft[]>([]);
  const [idleEvents, setIdleEvents] = useState<IdleRow[]>([]);
  const [dgReadings, setDgReadings] = useState<Array<{
    equipmentId: number;
    equipmentName: string;
    openingReading: string;
    closingReading: string;
    openingDiesel: string;
    dieselFilled: string;
    closingDiesel: string;
    prefillFrom?: string | null;
  }>>([]);

  // Manpower modal
  const [mpDialogOpen, setMpDialogOpen] = useState(false);
  const [mpEditingIdx, setMpEditingIdx] = useState<number | null>(null);
  const [mpDraft, setMpDraft] = useState<ManpowerRow>({ name: "", role: "", contractorName: "", category: "", gender: "" });

  // Idle modal
  const [idleDialogOpen, setIdleDialogOpen] = useState(false);
  const [idleEditingIdx, setIdleEditingIdx] = useState<number | null>(null);
  const [idleDraft, setIdleDraft] = useState<IdleRow>({ startTime: "", endTime: "", reason: "Material Shortage", remarks: "" });

  const openAddManpower = () => {
    setMpEditingIdx(null);
    setMpDraft({ name: "", role: "", contractorName: "", category: "", gender: "" });
    setMpDialogOpen(true);
  };
  const openEditManpower = (idx: number) => {
    setMpEditingIdx(idx);
    setMpDraft({ ...manpower[idx] });
    setMpDialogOpen(true);
  };
  const saveManpowerDraft = () => {
    if (!mpDraft.name?.trim() || !mpDraft.contractorName?.trim() || !mpDraft.category || !mpDraft.gender) {
      toast({ title: "Name, contractor, category, and gender are required", variant: "destructive" });
      return;
    }
    const row: ManpowerRow = {
      name: mpDraft.name.trim(),
      role: mpDraft.role || null,
      contractorName: mpDraft.contractorName.trim(),
      category: (mpDraft.category || "").toUpperCase(),
      gender: (mpDraft.gender || "").toUpperCase(),
    };
    if (mpEditingIdx === null) setManpower([...manpower, row]);
    else {
      const c = [...manpower]; c[mpEditingIdx] = row; setManpower(c);
    }
    setMpDialogOpen(false);
  };
  const removeManpower = (idx: number) => setManpower(manpower.filter((_, i) => i !== idx));
  const rateCardKeyForRow = (m: ManpowerRow) =>
    m.category && m.gender ? `LAB_${m.category}_${m.gender}` : m.category ? `LAB_${m.category}` : "";

  const openAddIdle = () => {
    setIdleEditingIdx(null);
    setIdleDraft({ startTime: format(new Date(), "HH:mm"), endTime: "", reason: "Material Shortage", remarks: "" });
    setIdleDialogOpen(true);
  };
  const openEditIdle = (idx: number) => {
    setIdleEditingIdx(idx);
    setIdleDraft({ ...idleEvents[idx] });
    setIdleDialogOpen(true);
  };
  const saveIdleDraft = () => {
    if (!idleDraft.startTime || !idleDraft.reason) {
      toast({ title: "Start time and reason are required", variant: "destructive" });
      return;
    }
    if (idleEditingIdx === null) setIdleEvents([...idleEvents, idleDraft]);
    else {
      const c = [...idleEvents]; c[idleEditingIdx] = idleDraft; setIdleEvents(c);
    }
    setIdleDialogOpen(false);
  };
  const removeIdle = (idx: number) => setIdleEvents(idleEvents.filter((_, i) => i !== idx));

  const [isFinalized, setIsFinalized] = useState(0);
  const [plantName, setPlantName] = useState(() => {
    if (typeof window === "undefined") return defaultPlantName;
    const sp = new URLSearchParams(window.location.search);
    return sp.get("plant") || defaultPlantName;
  });
  const [savedId, setSavedId] = useState<number | null>(null);
  const [autoFillT1Source, setAutoFillT1Source] = useState<string>("");
  const [autoFillT1ClosingSource, setAutoFillT1ClosingSource] = useState<string>("");
  const [autoFillT2Source, setAutoFillT2Source] = useState<string>("");
  // Track values written by the auto-fill effect so a re-run with a more
  // accurate cutoff (after operator types plantStartTime) can replace them,
  // but a manually-typed value is never overwritten.
  const autoFilledT1ValueRef = useRef<string | null>(null);
  const autoFilledT1ClosingValueRef = useRef<string | null>(null);
  const autoFilledT2ValueRef = useRef<string | null>(null);

  const { data: existing, isLoading } = useQuery<PlantShiftLogWithDetails | undefined>({
    queryKey: ["/api/plant-module/shift-logs/by-date", date, plantName],
    enabled: viewMode === "edit",
    queryFn: async () => {
      const res = await fetch(`/api/plant-module/shift-logs/by-date/${date}?plant=${encodeURIComponent(plantName)}`, { credentials: "include" });
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  const { data: plantSettings } = useQuery<TankPlantSettings & {
    dgProductionEquipmentIds?: string | null;
  }>({
    queryKey: ["/api/plant-module/plant-settings", plantName],
    enabled: viewMode === "edit" && !!plantName,
    queryFn: async () => {
      const response = await fetch(`/api/plant-module/plant-settings/${encodeURIComponent(plantName)}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load plant settings.");
      return response.json();
    },
  });
  const tankDipQueryEnabled = viewMode === "edit" && !isLoading && !existing && !!date && !!plantName && canAddPlantReceipt;
  const { data: existingBitumenOpeningDips = [], isLoading: bitumenDipsLoading, isError: bitumenDipsError } = useQuery<Array<{ date: string; tankNumber: number; readingType: string }>>({
    queryKey: ["/api/plant-module/bitumen-dip-readings", { plantName, date }],
    enabled: tankDipQueryEnabled,
    queryFn: async () => {
      const response = await fetch(`/api/plant-module/bitumen-dip-readings?plantName=${encodeURIComponent(plantName)}&dateFrom=${date}&dateTo=${date}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load opening dips.");
      return response.json();
    },
  });
  const { data: existingLdoOpeningDips = [], isLoading: ldoDipsLoading, isError: ldoDipsError } = useQuery<Array<{ date: string; tankNumber: number; readingType: string }>>({
    queryKey: ["/api/plant-module/ldo-dip-readings", { plantName, date }],
    enabled: tankDipQueryEnabled,
    queryFn: async () => {
      const response = await fetch(`/api/plant-module/ldo-dip-readings?plant=${encodeURIComponent(plantName)}&dateFrom=${date}&dateTo=${date}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load opening dips.");
      return response.json();
    },
  });
  const { data: previousShiftLog } = useQuery<PlantShiftLogRow | null>({
    queryKey: ["/api/plant-module/shift-logs/previous-before", date, plantName],
    enabled: viewMode === "edit" && !isLoading && !existing && !!date && !!plantName,
    queryFn: async () => {
      const response = await fetch(
        `/api/plant-module/shift-logs/previous-before/${encodeURIComponent(date)}?plant=${encodeURIComponent(plantName)}`,
        { credentials: "include" },
      );
      if (!response.ok) throw new Error("Could not load the previous shift log.");
      return response.json();
    },
  });

  const { data: personnelList = [] } = useQuery<Personnel[]>({
    queryKey: ["/api/personnel", "includeInactive"],
    queryFn: async () => {
      const response = await fetch("/api/personnel?includeInactive=true", { credentials: "include" });
      if (!response.ok) throw new Error("Could not load personnel.");
      return response.json();
    },
  });
  const linkedOperatorName = personnelList.find(person => person.id === user?.personnelId)?.name ?? "";
  const operatorNameOptions = personnelNameOptions(personnelList, operatorName);
  const supervisorNameOptions = personnelNameOptions(personnelList, supervisorName);

  // List view query: all shift logs in the chosen date range.
  const { data: shiftLogs, isLoading: listLoading } = useQuery<PlantShiftLogRow[]>({
    queryKey: ["/api/plant-module/shift-logs", listDateFrom, listDateTo],
    enabled: viewMode === "list",
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (listDateFrom) qs.set("dateFrom", listDateFrom);
      if (listDateTo) qs.set("dateTo", listDateTo);
      const res = await fetch(`/api/plant-module/shift-logs?${qs.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  const matchesDryerFilter = (row: PlantShiftLogRow) =>
    listDryerFilter === "all" ||
    ((row.runType === "production" || Boolean(row.burnerLit)) && row.dryerFedFrom === listDryerFilter);

  // Collapsible date groups for the list view — mirrors PlantHeatingSessions.tsx.
  // Sorted date keys drive first-visit default and sessionStorage restoration.
  const listGroupedDates = useMemo(() => {
    const sorted = (shiftLogs || []).slice()
      .filter(matchesDryerFilter)
      .sort((a, b) => b.date.localeCompare(a.date) || (a.shiftCode || "").localeCompare(b.shiftCode || ""));
    const seen = new Set<string>();
    const dates: string[] = [];
    for (const r of sorted) { if (!seen.has(r.date)) { seen.add(r.date); dates.push(r.date); } }
    return dates;
  }, [shiftLogs, listDryerFilter]);

  const SHIFT_LOG_GROUPS_KEY = `open-date-groups:${currentLocation.split("?")[0]}`;
  const [openDateGroups, setOpenDateGroups] = useState<Set<string>>(new Set());
  const initialOpenSetRef = useRef(false);
  useEffect(() => {
    if (initialOpenSetRef.current || listGroupedDates.length === 0) return;
    initialOpenSetRef.current = true;
    try {
      const stored = sessionStorage.getItem(SHIFT_LOG_GROUPS_KEY);
      if (stored !== null) {
        const parsed: string[] = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(d => listGroupedDates.includes(d));
          setOpenDateGroups(new Set(valid));
          return;
        }
      }
    } catch {
      // ignore malformed sessionStorage value
    }
    // Fallback: open most-recent date on first visit
    setOpenDateGroups(new Set([listGroupedDates[0]]));
  }, [listGroupedDates]);

  const toggleDateGroup = (date: string) => {
    setOpenDateGroups(prev => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      try {
        sessionStorage.setItem(SHIFT_LOG_GROUPS_KEY, JSON.stringify([...next]));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Task #300 — Dryer-source mismatch audit: fetch cross-check data for the
  // visible date range so we can flag shift log rows where saved heating
  // sessions have a different dryerFedFrom value.
  type DryerMismatchRow = {
    date: string;
    plantName: string;
    shiftLogId: number | null;
    shiftLogValue: "TANK_1" | "TANK_2" | null;
    conflictingSessions: Array<{ id: number; dryerFedFrom: "TANK_1" | "TANK_2"; sessionType: string; startTime: string | null }>;
    hasMismatch: boolean;
  };
  const { data: dryerMismatchRows } = useQuery<DryerMismatchRow[]>({
    queryKey: ["/api/plant-module/heating-sessions/dryer-source-mismatches", listDateFrom, listDateTo],
    enabled: viewMode === "list" && !!listDateFrom && !!listDateTo,
    queryFn: async () => {
      const qs = new URLSearchParams({ dateFrom: listDateFrom, dateTo: listDateTo });
      const res = await fetch(`/api/plant-module/heating-sessions/dryer-source-mismatches?${qs.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  // Keyed by "date||plantName" for O(1) lookup during row rendering.
  const dryerMismatchByKey = useMemo(() => {
    const map = new Map<string, DryerMismatchRow>();
    for (const r of dryerMismatchRows || []) {
      if (r.hasMismatch) map.set(`${r.date}||${r.plantName}`, r);
    }
    return map;
  }, [dryerMismatchRows]);

  const resetForNew = () => {
    setRecordReadOnly(false);
    setSavedId(null);
    setIsFinalized(0);
    setShiftCode("DAY");
    setPlantStartTime(""); setPlantStopTime("");
    setRunType("production"); setSectionsRun([]); setBurnerLit(false); setProblemsFound("");
    setWeather(""); setAmbientTemp("");
    setOperatorName(""); setSupervisorName(""); setRemarks("");
    operatorPrefillRef.current = { date, applied: false };
    setCloseReason("");
    setBitumenTank1Temp(""); setBitumenTank2Temp("");
    setBitumenTank1OpeningDip(""); setBitumenTank1ClosingDip("");
    setBitumenTank2OpeningDip(""); setBitumenTank2ClosingDip("");
    setLdoTank1OpeningMeter(""); setLdoTank1ClosingMeter("");
    setLdoTank2OpeningMeter(""); setLdoTank2ClosingMeter("");
    setLdoTank1OpeningDip(""); setLdoTank1ClosingDip("");
    setLdoTank2OpeningDip(""); setLdoTank2ClosingDip("");
    setDryerFedFrom(null);
    setDryerFedFromNote("");
    setBoilerRunsDuringProduction(false);
    setNoMainPlantOps(false);
    setManpower([]); setLabourBlocks([]); setIdleEvents([]);
    setOpeningDipPhotos({});
    setOpeningDipCameraBusy({});
    setOpeningDipWarnings([]);
    setAutoFillT1Source(""); setAutoFillT1ClosingSource(""); setAutoFillT2Source("");
    autoFilledT1ValueRef.current = null;
    autoFilledT1ClosingValueRef.current = null;
    autoFilledT2ValueRef.current = null;
  };

  const populateFormFromLog = useCallback((log: PlantShiftLogWithDetails) => {
    setSavedId(log.id);
    setRunType(log.runType === "trial" || log.runType === "maintenance" ? log.runType : "production");
    setSectionsRun(Array.isArray(log.sectionsRun) ? log.sectionsRun : []);
    setBurnerLit(!!log.burnerLit);
    setProblemsFound(log.problemsFound || "");
    setShiftCode(log.shiftCode || "DAY");
    setPlantStartTime(log.plantStartTime || "");
    setPlantStopTime(log.plantStopTime || "");
    setWeather(log.weather || "");
    setAmbientTemp(log.ambientTemp?.toString() || "");
    setOperatorName(log.operatorName || "");
    setSupervisorName(log.supervisorName || "");
    setRemarks(log.remarks || "");
    setCloseReason((log as any).closeReason || "");
    setBitumenTank1Temp(log.bitumenTank1Temp?.toString() || "");
    setBitumenTank2Temp(log.bitumenTank2Temp?.toString() || "");
    setBitumenTank1OpeningDip(log.bitumenTank1OpeningDip?.toString() || "");
    setBitumenTank1ClosingDip(log.bitumenTank1ClosingDip?.toString() || "");
    setBitumenTank2OpeningDip(log.bitumenTank2OpeningDip?.toString() || "");
    setBitumenTank2ClosingDip(log.bitumenTank2ClosingDip?.toString() || "");
    setLdoTank1OpeningMeter(log.ldoTank1OpeningMeter?.toString() || "");
    setLdoTank1ClosingMeter(log.ldoTank1ClosingMeter?.toString() || "");
    setLdoTank2OpeningMeter(log.ldoTank2OpeningMeter?.toString() || "");
    setLdoTank2ClosingMeter(log.ldoTank2ClosingMeter?.toString() || "");
    setLdoTank1OpeningDip(log.ldoTank1OpeningDip?.toString() || "");
    setLdoTank1ClosingDip(log.ldoTank1ClosingDip?.toString() || "");
    setLdoTank2OpeningDip(log.ldoTank2OpeningDip?.toString() || "");
    setLdoTank2ClosingDip(log.ldoTank2ClosingDip?.toString() || "");
    setDryerFedFrom(log.dryerFedFrom === "TANK_1" || log.dryerFedFrom === "TANK_2" ? log.dryerFedFrom : null);
    setDryerFedFromNote("");
    // Task #254 — back-compat: rows saved before the toggle existed default
    // boilerRunsDuringProduction to 0. If they have any T1 reading recorded,
    // treat the toggle as ON so editing+saving doesn't silently null those
    // legacy values (the save payload nulls T1 when the toggle is OFF).
    const legacyHasT1Reading = log.ldoTank1OpeningMeter != null || log.ldoTank1ClosingMeter != null;
    setBoilerRunsDuringProduction(!!log.boilerRunsDuringProduction || legacyHasT1Reading);
    setNoMainPlantOps(!!log.noMainPlantOps);
    setAutoFillT1Source(""); setAutoFillT1ClosingSource(""); setAutoFillT2Source("");
    autoFilledT1ValueRef.current = null;
    autoFilledT1ClosingValueRef.current = null;
    autoFilledT2ValueRef.current = null;
    setManpower(log.manpower.map(m => ({
      name: m.name,
      role: m.role,
      contractorName: m.contractorName ?? null,
      category: m.category ?? null,
      gender: m.gender ?? null,
    })));
    setLabourBlocks((log.labourBlocks ?? []) as LabourBlockDraft[]);
    setIdleEvents(log.idleEvents.map(e => ({
      startTime: e.startTime, endTime: e.endTime, reason: e.reason, remarks: e.remarks,
    })));
    setIsFinalized(log.isFinalized || 0);
    setPlantName(log.plantName || defaultPlantName);
    operatorPrefillRef.current = { date: log.date, applied: true };
  }, [defaultPlantName]);

  useEffect(() => {
    if (operatorPrefillRef.current.date !== date) {
      operatorPrefillRef.current = { date, applied: false };
    }
    if (viewMode !== "edit" || isLoading || existing || !linkedOperatorName || operatorPrefillRef.current.applied) return;
    if (!operatorName.trim()) setOperatorName(linkedOperatorName);
    operatorPrefillRef.current.applied = true;
  }, [date, viewMode, isLoading, existing, linkedOperatorName]);

  useEffect(() => {
    if (viewMode !== "edit" || isLoading || existing || (!isProductionRun && burnerLit) || !previousShiftLog?.dryerFedFrom) return;
    if (dryerFedFrom) return;
    setDryerFedFrom(previousShiftLog.dryerFedFrom as "TANK_1" | "TANK_2");
    setDryerFedFromNote("Same as previous day");
  }, [viewMode, isLoading, existing, previousShiftLog, dryerFedFrom, isProductionRun, burnerLit]);

  type ShiftLogFormData = {
    shiftCode: string; plantStartTime: string; plantStopTime: string;
    runType: PlantRunType; sectionsRun: string[]; burnerLit: boolean; problemsFound: string;
    weather: string; ambientTemp: string; operatorName: string; supervisorName: string; remarks: string; closeReason: string;
    bitumenTank1Temp: string; bitumenTank2Temp: string;
    bitumenTank1OpeningDip: string; bitumenTank1ClosingDip: string;
    bitumenTank2OpeningDip: string; bitumenTank2ClosingDip: string;
    ldoTank1OpeningMeter: string; ldoTank1ClosingMeter: string;
    ldoTank2OpeningMeter: string; ldoTank2ClosingMeter: string;
    ldoTank1OpeningDip: string; ldoTank1ClosingDip: string;
    ldoTank2OpeningDip: string; ldoTank2ClosingDip: string;
    dryerFedFrom: "TANK_1" | "TANK_2" | null; boilerRunsDuringProduction: boolean; noMainPlantOps: boolean;
    manpower: ManpowerRow[]; labourBlocks: LabourBlockDraft[]; idleEvents: IdleRow[];
  };

  const onRestoreDraft = useCallback((d: ShiftLogFormData) => {
    if (d.shiftCode !== undefined) setShiftCode(d.shiftCode);
    if (d.plantStartTime !== undefined) setPlantStartTime(d.plantStartTime);
    if (d.plantStopTime !== undefined) setPlantStopTime(d.plantStopTime);
    if (d.runType !== undefined) setRunType(d.runType);
    if (Array.isArray(d.sectionsRun)) setSectionsRun(d.sectionsRun);
    if (d.burnerLit !== undefined) setBurnerLit(d.burnerLit);
    if (d.problemsFound !== undefined) setProblemsFound(d.problemsFound);
    if (d.weather !== undefined) setWeather(d.weather);
    if (d.ambientTemp !== undefined) setAmbientTemp(d.ambientTemp);
    if (d.operatorName !== undefined) setOperatorName(d.operatorName);
    if (d.supervisorName !== undefined) setSupervisorName(d.supervisorName);
    if (d.remarks !== undefined) setRemarks(d.remarks);
    if (d.closeReason !== undefined) setCloseReason(d.closeReason);
    if (d.bitumenTank1Temp !== undefined) setBitumenTank1Temp(d.bitumenTank1Temp);
    if (d.bitumenTank2Temp !== undefined) setBitumenTank2Temp(d.bitumenTank2Temp);
    if (d.bitumenTank1OpeningDip !== undefined) setBitumenTank1OpeningDip(d.bitumenTank1OpeningDip);
    if (d.bitumenTank1ClosingDip !== undefined) setBitumenTank1ClosingDip(d.bitumenTank1ClosingDip);
    if (d.bitumenTank2OpeningDip !== undefined) setBitumenTank2OpeningDip(d.bitumenTank2OpeningDip);
    if (d.bitumenTank2ClosingDip !== undefined) setBitumenTank2ClosingDip(d.bitumenTank2ClosingDip);
    if (d.ldoTank1OpeningMeter !== undefined) setLdoTank1OpeningMeter(d.ldoTank1OpeningMeter);
    if (d.ldoTank1ClosingMeter !== undefined) setLdoTank1ClosingMeter(d.ldoTank1ClosingMeter);
    if (d.ldoTank2OpeningMeter !== undefined) setLdoTank2OpeningMeter(d.ldoTank2OpeningMeter);
    if (d.ldoTank2ClosingMeter !== undefined) setLdoTank2ClosingMeter(d.ldoTank2ClosingMeter);
    if (d.ldoTank1OpeningDip !== undefined) setLdoTank1OpeningDip(d.ldoTank1OpeningDip);
    if (d.ldoTank1ClosingDip !== undefined) setLdoTank1ClosingDip(d.ldoTank1ClosingDip);
    if (d.ldoTank2OpeningDip !== undefined) setLdoTank2OpeningDip(d.ldoTank2OpeningDip);
    if (d.ldoTank2ClosingDip !== undefined) setLdoTank2ClosingDip(d.ldoTank2ClosingDip);
    if (d.dryerFedFrom !== undefined) setDryerFedFrom(d.dryerFedFrom);
    if (d.boilerRunsDuringProduction !== undefined) setBoilerRunsDuringProduction(d.boilerRunsDuringProduction);
    if (d.noMainPlantOps !== undefined) setNoMainPlantOps(d.noMainPlantOps);
    if (Array.isArray(d.manpower)) setManpower(d.manpower);
    if (Array.isArray(d.labourBlocks)) setLabourBlocks(d.labourBlocks);
    if (Array.isArray(d.idleEvents)) setIdleEvents(d.idleEvents);
    setDraftRestored(true);
  }, []);

  const formData = useMemo<ShiftLogFormData>(() => ({
    shiftCode, plantStartTime, plantStopTime, runType, sectionsRun, burnerLit, problemsFound, weather, ambientTemp,
    operatorName, supervisorName, remarks, closeReason,
    bitumenTank1Temp, bitumenTank2Temp,
    bitumenTank1OpeningDip, bitumenTank1ClosingDip,
    bitumenTank2OpeningDip, bitumenTank2ClosingDip,
    ldoTank1OpeningMeter, ldoTank1ClosingMeter,
    ldoTank2OpeningMeter, ldoTank2ClosingMeter,
    ldoTank1OpeningDip, ldoTank1ClosingDip,
    ldoTank2OpeningDip, ldoTank2ClosingDip,
    dryerFedFrom, boilerRunsDuringProduction, noMainPlantOps,
    manpower, labourBlocks, idleEvents,
  }), [shiftCode, plantStartTime, plantStopTime, runType, sectionsRun, burnerLit, problemsFound, weather, ambientTemp,
    operatorName, supervisorName, remarks, closeReason,
    bitumenTank1Temp, bitumenTank2Temp,
    bitumenTank1OpeningDip, bitumenTank1ClosingDip,
    bitumenTank2OpeningDip, bitumenTank2ClosingDip,
    ldoTank1OpeningMeter, ldoTank1ClosingMeter,
    ldoTank2OpeningMeter, ldoTank2ClosingMeter,
    ldoTank1OpeningDip, ldoTank1ClosingDip,
    ldoTank2OpeningDip, ldoTank2ClosingDip,
    dryerFedFrom, boilerRunsDuringProduction, noMainPlantOps,
    manpower, labourBlocks, idleEvents]);

  const { clearDraft, wasRestoredRef, lastSavedAt, draftSavedAt } = useFormDraft<ShiftLogFormData>(
    `sl-draft:${date}:${plantName}`,
    formData,
    onRestoreDraft,
    { enabled: viewMode === "edit" && !!date && !recordReadOnly, initialized: !isLoading },
  );

  // Auto-dismiss the "Draft restored" banner after 8 seconds.
  useEffect(() => {
    if (!draftRestored) return;
    const t = setTimeout(() => setDraftRestored(false), 8000);
    return () => clearTimeout(t);
  }, [draftRestored]);

  const discardDraft = useCallback(() => {
    clearDraft();
    setDraftRestored(false);
    if (existing) populateFormFromLog(existing);
    else resetForNew();
  }, [clearDraft, existing, populateFormFromLog]);

  const openEditForDate = (d: string, plant: string, row?: PlantShiftLogRow) => {
    setDate(d);
    const resolvedPlant = plant || defaultPlantName;
    setPlantName(resolvedPlant);
    resetForNew();

    const cached = queryClient.getQueryData<PlantShiftLogWithDetails | undefined>([
      "/api/plant-module/shift-logs/by-date",
      d,
      resolvedPlant,
    ]);

    if (cached) {
      populateFormFromLog(cached);
    } else if (row) {
      if (row.shiftCode) setShiftCode(row.shiftCode);
      if (row.plantStartTime) setPlantStartTime(row.plantStartTime);
      if (row.plantStopTime) setPlantStopTime(row.plantStopTime);
      if (row.weather) setWeather(row.weather);
      if (row.ambientTemp != null) setAmbientTemp(String(row.ambientTemp));
      if (row.operatorName) setOperatorName(row.operatorName);
      if (row.supervisorName) setSupervisorName(row.supervisorName);
    }

    setViewMode("edit");
    setRecordReadOnly(true);
  };
  const openNew = () => {
    setOpeningDipWarnings([]);
    setOpeningDipPhotos({});
    setOpeningDipCameraBusy({});
    setDate(today);
    setPlantName(defaultPlantName);
    resetForNew();
    setViewMode("edit");
  };
  const goBackToList = () => {
    setViewMode("list");
    queryClient.invalidateQueries({ queryKey: ["/api/plant-module/shift-logs"] });
  };

  useEffect(() => {
    if (isLoading) return; // Wait until server data has resolved
    if (!existing) {
      setRecordReadOnly(false);
      setSavedId(null);
      setIsFinalized(0);
      return;
    }
    if (wasRestoredRef.current) {
      // Draft from localStorage takes priority over server data. Sync only
      // the identity/finalization fields that the draft doesn't carry.
      setSavedId(existing.id);
      setIsFinalized(existing.isFinalized || 0);
      return;
    }
    populateFormFromLog(existing);
  }, [existing, isLoading, populateFormFromLog]);


  // Scroll + briefly highlight the "Which tank feeds the dryer?" section when
  // navigated here via ?focus=dryerFedFrom (i.e. from a mismatch fix link).
  useEffect(() => {
    if (!focusDryerParam) return;
    // Wait for the form to render before scrolling.
    const timer = setTimeout(() => {
      dryerFocusRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      setDryerHighlighted(true);
      setTimeout(() => setDryerHighlighted(false), 2500);
    }, 400);
    return () => clearTimeout(timer);
  }, [focusDryerParam, viewMode]);

  // Task #325 — fetch today's dispatches to compute live L/MT stats in the
  // LDO Flow Meters card. Only active in edit mode (no new API needed).
  const { data: todayDispatches } = useQuery<Array<{ loadWeight: number; plantName: string }>>({
    queryKey: ["/api/plant-module/dispatches", { dateFrom: date, dateTo: date, plant: plantName }],
    enabled: viewMode === "edit" && !!date && !!plantName,
    queryFn: async () => {
      const res = await fetch(
        `/api/plant-module/dispatches?dateFrom=${encodeURIComponent(date)}&dateTo=${encodeURIComponent(date)}`,
        { credentials: "include" }
      );
      if (!res.ok) throw new Error("Failed to fetch dispatches");
      return res.json();
    },
  });
  const { data: dgServerRows } = useQuery<Array<{
    equipmentId: number;
    equipmentName: string;
    usage: any;
    openingMeterPrefill: number | null;
    openingDieselPrefill: number | null;
    prefillFrom: string | null;
  }>>({
    queryKey: ["/api/plant-module/shift-logs/dg-readings", date, plantName],
    enabled: viewMode === "edit" && !!date && !!plantName,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const response = await fetch(
        `/api/plant-module/shift-logs/${encodeURIComponent(date)}/dg-readings?plant=${encodeURIComponent(plantName)}`,
        { credentials: "include" },
      );
      if (!response.ok) throw new Error("Could not load DG readings.");
      return response.json();
    },
  });
  useEffect(() => {
    if (!dgServerRows) return;
    setDgReadings(dgServerRows.map(({ equipmentId, equipmentName, usage, openingMeterPrefill, openingDieselPrefill, prefillFrom }) => ({
      equipmentId,
      equipmentName,
      openingReading: (usage?.openingReading ?? openingMeterPrefill) == null ? "" : String(usage?.openingReading ?? openingMeterPrefill),
      closingReading: usage?.closingReading == null ? "" : String(usage.closingReading),
      openingDiesel: (usage?.openingDiesel ?? openingDieselPrefill) == null ? "" : String(usage?.openingDiesel ?? openingDieselPrefill),
      dieselFilled: usage?.dieselIssued == null ? "" : String(usage.dieselIssued),
      closingDiesel: usage?.dieselBalanceInTank == null ? "" : String(usage.dieselBalanceInTank),
      prefillFrom,
    })));
  }, [dgServerRows]);
  const numOrNullSafe = (s: string) => (s.trim() === "" ? null : parseFloat(s));
  const dipHint = (cm: string) => {
    if (cm.trim() === "") return null;
    const dipNum = numOrNullSafe(cm);
    if (dipNum === null) return null;
    const totalVol = getVolumeAtDepth(dipNum);
    const totalMt = totalVol * BITUMEN_DENSITY_KG_PER_LITER / 1000;
    return `${totalMt.toFixed(2)} MT`;
  };

  const ldoDipHint = (tank: 1 | 2, cm: string) => {
    if (cm.trim() === "") return null;
    const dipNum = numOrNullSafe(cm);
    if (dipNum === null) return null;
    const totalVol = getLdoVolumeAtDepth(tank, dipNum);
    return `${Math.round(totalVol).toLocaleString()} L`;
  };

  const numOrNull = (s: string) => s.trim() === "" ? null : parseFloat(s);

  const editedBy = "operator";

  const missingClosingReadings = useMemo(() => {
    const missing: string[] = [];
    if (!plantStopTime.trim()) missing.push("Plant stop time");
    if (bitumenTank1OpeningDip.trim() && !bitumenTank1ClosingDip.trim()) missing.push("Bitumen tank 1 closing dip");
    if (bitumenTank2OpeningDip.trim() && !bitumenTank2ClosingDip.trim()) missing.push("Bitumen tank 2 closing dip");
    if (ldoTank1OpeningDip.trim() && !ldoTank1ClosingDip.trim()) missing.push("Tank 1 closing dip");
    if (ldoTank2OpeningDip.trim() && !ldoTank2ClosingDip.trim()) missing.push("Tank 2 closing dip");
    if (ldoTank1OpeningMeter.trim() && !ldoTank1ClosingMeter.trim()) missing.push("Boiler meter closing reading");
    if (ldoTank2OpeningMeter.trim() && !ldoTank2ClosingMeter.trim()) missing.push("Dryer meter closing reading");
    for (const dg of dgReadings) {
      if (dg.openingReading.trim() && !dg.closingReading.trim()) missing.push(`${dg.equipmentName} closing hour meter`);
      if (dg.openingDiesel.trim() && !dg.closingDiesel.trim()) missing.push(`${dg.equipmentName} closing diesel level`);
    }
    return missing;
  }, [
    plantStopTime,
    bitumenTank1OpeningDip,
    bitumenTank2OpeningDip,
    bitumenTank1ClosingDip,
    bitumenTank2ClosingDip,
    ldoTank1OpeningDip,
    ldoTank1ClosingDip,
    ldoTank2OpeningDip,
    ldoTank2ClosingDip,
    ldoTank1OpeningMeter,
    ldoTank1ClosingMeter,
    ldoTank2OpeningMeter,
    ldoTank2ClosingMeter,
    dgReadings,
  ]);
  const canCloseShiftLog = missingClosingReadings.length === 0;

  const saveMutation = useMutation({
    mutationFn: async (extra?: { pin?: string; effectiveDryerFedFrom?: "TANK_1" | "TANK_2" }) => {
      const dipWarnings = await saveOpeningDipReadings();
      const payload: Record<string, unknown> = {
        date, shiftCode, plantName,
        runType, sectionsRun, burnerLit, problemsFound: problemsFound || null,
        plantStartTime: plantStartTime || null,
        plantStopTime: plantStopTime || null,
        // Task #253 — bitumenTank{1,2}StockApproxMt removed from the form.
        // The columns remain on the table for audit; existing values are no
        // longer overwritten on save (server-side upsert preserves them).
        operatorName: operatorName || null,
        supervisorName: supervisorName || null,
        dryerFedFrom: extra?.effectiveDryerFedFrom ?? dryerFedFrom ?? "TANK_2",
        boilerRunsDuringProduction: boilerRunsDuringProduction ? 1 : 0,
        noMainPlantOps,
        closeReason: closeReason.trim() || null,
        ...(isProductionRun ? {
          weather: weather || null,
          ambientTemp: numOrNull(ambientTemp),
          remarks: remarks || null,
          bitumenTank1Temp: numOrNull(bitumenTank1Temp),
          bitumenTank2Temp: numOrNull(bitumenTank2Temp),
          bitumenTank1OpeningDip: numOrNull(bitumenTank1OpeningDip),
          bitumenTank1ClosingDip: numOrNull(bitumenTank1ClosingDip),
          bitumenTank2OpeningDip: numOrNull(bitumenTank2OpeningDip),
          bitumenTank2ClosingDip: numOrNull(bitumenTank2ClosingDip),
          // Complete meter pairs are an automatic fallback/override; they are
          // saved as entered regardless of the legacy display toggle.
          ldoTank1OpeningMeter: numOrNull(ldoTank1OpeningMeter),
          ldoTank1ClosingMeter: numOrNull(ldoTank1ClosingMeter),
          ldoTank2OpeningMeter: numOrNull(ldoTank2OpeningMeter),
          ldoTank2ClosingMeter: numOrNull(ldoTank2ClosingMeter),
        } : {}),
        ...((isProductionRun || burnerLit) ? {
          ldoTank1OpeningDip: numOrNull(ldoTank1OpeningDip),
          ldoTank1ClosingDip: numOrNull(ldoTank1ClosingDip),
          ldoTank2OpeningDip: numOrNull(ldoTank2OpeningDip),
          ldoTank2ClosingDip: numOrNull(ldoTank2ClosingDip),
        } : {}),
        labourBlocks,
        idleEvents: idleEvents.filter(e => e.startTime && e.reason),
        editedBy,
      };
      if (extra?.pin) payload.pin = extra.pin;
      const res = await fetch("/api/plant-module/shift-logs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        if (res.status === 401) {
          if (window.location.pathname !== "/login") window.location.assign("/login");
          throw new Error("Session expired. Please log in again.");
        }
        if (res.status === 403) {
          const body = await res.json().catch(() => ({}));
          if (body.code === "FINALIZED_LOCKED") {
            const e = new Error(body.message || "This shift log is finalized and cannot be edited.") as Error & { locked?: boolean };
            e.locked = true;
            throw e;
          }
          throw new Error(body.message || "Forbidden");
        }
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || body.error || res.statusText);
      }
      return { ...await res.json(), openingDipWarnings: dipWarnings ?? [] };
    },
    onSuccess: async (data: any) => {
      try {
        await apiRequest("POST", `/api/plant-module/shift-logs/${encodeURIComponent(date)}/dg-readings`, {
          plantName,
          readings: dgReadings.map(reading => ({
            equipmentId: reading.equipmentId,
            openingReading: reading.openingReading.trim() === "" ? null : Number(reading.openingReading),
            closingReading: reading.closingReading.trim() === "" ? null : Number(reading.closingReading),
            openingDiesel: reading.openingDiesel.trim() === "" ? null : Number(reading.openingDiesel),
            dieselFilled: reading.dieselFilled.trim() === "" ? null : Number(reading.dieselFilled),
            closingDiesel: reading.closingDiesel.trim() === "" ? null : Number(reading.closingDiesel),
          })),
        });
      } catch (error: any) {
        setSavedId(data.id);
        toast({
          title: "Shift log saved, but DG readings need attention",
          description: error?.message || "Retry saving the DG readings.",
          variant: "destructive",
        });
        return;
      }
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/shift-logs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/shift-logs/dg-readings", date, plantName] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/heating-sessions/dryer-source-mismatches"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/ldo-flow-readings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/bitumen-dip-readings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/ldo-dip-readings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/shift-logs/by-date", date, plantName] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/shift-logs/reconciliation", date, plantName] });
      // Clear the draft now that data is safely on the server.
      clearDraft();
      setSavedId(data.id);
      // Task #434 — surface any LDO dip vs meter divergence warnings
      setPostSaveWarnings([...new Set([
        ...(Array.isArray(data.divergenceWarnings) ? data.divergenceWarnings : []),
        ...(data.openingDipWarnings ?? []),
      ])]);
      let finalized = Number(data.isFinalized) === 1;
      if (!finalized && canVerify && canCloseShiftLog) {
        try {
          await apiRequest("POST", `/api/plant-module/shift-logs/${data.id}/finalize`, { finalizedBy: "operator" });
          finalized = true;
          queryClient.invalidateQueries({ queryKey: ["/api/plant-module/shift-logs/reconciliation", date, plantName] });
        } catch { /* the saved log remains pending verification */ }
      }
      setIsFinalized(finalized ? 1 : 0);
      toast({
        title: finalized
          ? "Shift log saved"
          : !canCloseShiftLog
            ? "Saved. Enter closing readings later."
            : "Shift log saved — pending verification",
      });
      goBackToList();
      // Only compare sources when this run actually uses the dryer tank.
      if (isProductionRun || burnerLit) fetch(
        `/api/plant-module/heating-sessions?date=${encodeURIComponent(date)}&plant=${encodeURIComponent(plantName)}`,
        { credentials: "include" }
      ).then(hsRes => {
        if (!hsRes.ok) return;
        return hsRes.json().then((sessions: Array<{ id?: number; dryerFedFrom?: string }>) => {
          const savedDryerFedFrom: "TANK_1" | "TANK_2" = data.dryerFedFrom === "TANK_1" ? "TANK_1" : "TANK_2";
          const mismatches = sessions.filter(s => s.dryerFedFrom && s.dryerFedFrom !== savedDryerFedFrom && s.id != null);
          if (mismatches.length > 0) {
            const firstMismatch = mismatches[0];
            const slLabel = savedDryerFedFrom === "TANK_1" ? "LDO tank 1 (small vertical)" : "LDO tank 2 (big horizontal)";
            const hsLabel = firstMismatch.dryerFedFrom === "TANK_1" ? "LDO tank 1 (small vertical)" : "LDO tank 2 (big horizontal)";
            const fixTarget: DryerSourceFixTarget = {
              mode: "heating-session",
              sessionIds: mismatches.map(s => s.id as number),
              date,
              suggestedValue: savedDryerFedFrom,
              currentValue: firstMismatch.dryerFedFrom as "TANK_1" | "TANK_2",
            };
            const sessionWord = mismatches.length === 1 ? "a heating session" : `${mismatches.length} heating sessions`;
            const fixLabel = mismatches.length === 1 ? "Fix heating session" : `Fix ${mismatches.length} heating sessions`;
            toast({
              title: "Dryer-source mismatch",
              description: `This shift log says dryer fed from ${slLabel}, but ${sessionWord} for ${date} says ${hsLabel}.`,
              variant: "destructive",
              action: (
                <ToastAction
                  altText={fixLabel}
                  onClick={() => setFixDialog({ open: true, target: fixTarget })}
                >
                  {fixLabel}
                </ToastAction>
              ),
            });
          }
        });
      }).catch(() => { /* non-fatal */ });
    },
    onError: (err: any) => {
      toast({ title: "Save failed", description: err.message, variant: "destructive" });
    },
  });

  const handleSaveShiftLog = (extra?: { effectiveDryerFedFrom?: "TANK_1" | "TANK_2" }) => {
    saveMutation.mutate(extra);
  };

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDryerMissing, setConfirmDryerMissing] = useState(false);
  const [dryerTankRequired, setDryerTankRequired] = useState(false);

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!savedId) throw new Error("Nothing to delete");
      const res = await apiRequest("DELETE", `/api/plant-module/shift-logs/${savedId}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/shift-logs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/heating-sessions/dryer-source-mismatches"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/ldo-flow-readings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/ldo-dip-readings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/bitumen-dip-readings"] });
      toast({ title: "Shift log deleted" });
      goBackToList();
    },
    onError: (err: any) => {
      if (err?.message === "Cancelled") return;
      toast({ title: "Delete failed", description: err.message, variant: "destructive" });
    },
  });


  // Task #254 — Reactive query: roll up every heating session attributed to
  // this production day (i.e. all sessions since the prior production day,
  // overnight pre-heat included). Drives both the Boiler Meter auto-prefill
  // and the "Heating Sessions for this Production" card. Using useQuery
  // ensures the shift log picks up new/edited sessions via cache
  // invalidation (e.g. after saving a session).
  const { data: heatingSessionsForDate } = useQuery<Array<BitumenHeatingSession & { countsForDate?: string | null }>>({
    queryKey: ["/api/plant-module/heating-sessions", { servedByProductionDate: date, plant: plantName }],
    enabled: viewMode === "edit" && !!date,
    queryFn: async () => {
      const res = await fetch(
        `/api/plant-module/heating-sessions?servedByProductionDate=${date}&plant=${encodeURIComponent(plantName)}`,
        { credentials: "include" },
      );
      if (!res.ok) return [];
      return res.json();
    },
  });
  const { data: dipsOnlyFuelInputs } = useQuery<{
    receiptLitres: number;
    transferLitres: number;
    byTank?: Array<{ tankNumber: number; litres: number }>;
  }>({
    queryKey: ["/api/plant-module/shift-logs/dips-only-inputs", date, plantName],
    enabled: viewMode === "edit" && !!date && !!plantName,
    queryFn: async () => {
      const res = await fetch(
        `/api/plant-module/shift-logs/${encodeURIComponent(date)}/dips-only-inputs?plant=${encodeURIComponent(plantName)}`,
        { credentials: "include" },
      );
      if (!res.ok) throw new Error("Could not load LDO receipts and transfers.");
      return res.json();
    },
  });
  const { data: ldoRateHistory = [] } = useQuery<Array<BitumenHeatingSession & { countsForDate?: string | null }>>({
    queryKey: ["/api/plant-module/heating-sessions", "ldo-rate-history", date, plantName],
    enabled: viewMode === "edit" && !!date && !!plantName,
    queryFn: async () => {
      const params = new URLSearchParams({
        dateFrom: format(subDays(parseISO(date), 29), "yyyy-MM-dd"),
        dateTo: date,
        plant: plantName,
      });
      const response = await fetch(`/api/plant-module/heating-sessions?${params}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load recent heating sessions.");
      return response.json();
    },
  });
  const { data: reconciliationData } = useQuery<any>({
    queryKey: ["/api/plant-module/shift-logs/reconciliation", date, plantName],
    enabled: viewMode === "edit" && !!date && canVerify,
    queryFn: async () => {
      const response = await fetch(
        `/api/plant-module/shift-logs/${encodeURIComponent(date)}/reconciliation?plant=${encodeURIComponent(plantName)}`,
        { credentials: "include" },
      );
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message || "Could not load reconciliation.");
      return response.json();
    },
  });
  const { data: dayNormActual } = useQuery<{
    daily: { bitumenNormMt: number; bitumenActualMt: number | null; ldoNormL: number; ldoActualL: number | null };
  }>({
    queryKey: ["/api/plant-module/norm-vs-actual/day", date, plantName],
    enabled: viewMode === "edit" && !!date && !!plantName && canViewNormActual,
    queryFn: async () => {
      const response = await fetch(`/api/plant-module/norm-vs-actual/day/${encodeURIComponent(date)}?plant=${encodeURIComponent(plantName)}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load fuel comparison.");
      return response.json();
    },
  });

  // Task #254 — Auto-fill Boiler Meter opening (only when the operator has
  // toggled "Boiler runs during production" on) from the most recent prior
  // session's closing meter. Falls back to /ldo-meter/last when no session
  // closing is available. Closing is never auto-filled — the operator enters
  // it at end-of-shift. Dryer Meter opening uses yesterday's closing as
  // before (independent of the toggle). Manually-typed values are never
  // overwritten.
  useEffect(() => {
    if (!date) return;
    let cancelled = false;

    // Task #254 — when editing an existing shift log we *normally* never
    // overwrite saved values (`existing` short-circuits below). The one
    // exception is the Boiler Meter Tank-1 opening: if the operator just
    // turned the "Boiler runs during production" toggle ON and the opening
    // field is still empty (e.g. the log was originally saved with the
    // toggle OFF), we still want to auto-fill from the prior session
    // closing. T2 / fallback paths keep the old "skip on edit" behaviour.
    const editingExisting = !!existing;
    const allowT1OpenAutoFillOnEdit =
      editingExisting && boilerRunsDuringProduction && !ldoTank1OpeningMeter;

    // Boiler Meter (Tank-1) opening: only auto-fill when the toggle is on.
    if (boilerRunsDuringProduction && (!editingExisting || allowT1OpenAutoFillOnEdit)) {
      const t1OpenIsEmpty = !ldoTank1OpeningMeter;
      const t1OpenIsAutoFilled = ldoTank1OpeningMeter && ldoTank1OpeningMeter === autoFilledT1ValueRef.current;
      const wantT1Open = t1OpenIsEmpty || t1OpenIsAutoFilled;

      const safe: BitumenHeatingSession[] = Array.isArray(heatingSessionsForDate) ? heatingSessionsForDate : [];
      // Most recent session closing across the production-day attribution
      // window: sort by date desc, then endTime (or startTime) desc.
      const closeCandidates = safe
        .filter(s => s && s.ldoTank1ClosingMeter != null)
        .sort((a, b) => {
          const dCmp = String(b.date || "").localeCompare(String(a.date || ""));
          if (dCmp !== 0) return dCmp;
          return String(b.endTime || b.startTime || "").localeCompare(String(a.endTime || a.startTime || ""));
        });
      const sessClose = closeCandidates[0]?.ldoTank1ClosingMeter;

      if (wantT1Open && typeof sessClose === "number") {
        const next = String(sessClose);
        setLdoTank1OpeningMeter(prev => {
          if (prev && prev !== autoFilledT1ValueRef.current) return prev;
          autoFilledT1ValueRef.current = next;
          setAutoFillT1Source("Last Heating Session Closing");
          return next;
        });
      } else if (wantT1Open && heatingSessionsForDate !== undefined && (!safe.length || closeCandidates.length === 0)) {
        // Fallback: use the most recent meter reading before shift start
        // (yesterday's closing, etc.) once the sessions query has resolved.
        const before = `${date}T${plantStartTime || "23:59"}`;
        type LdoLast = { value: number; source: string };
        fetch(`/api/plant-module/ldo-meter/last?tank=1&before=${encodeURIComponent(before)}&plant=${encodeURIComponent(plantName)}`, { credentials: "include" })
          .then(r => r.ok ? (r.json() as Promise<LdoLast | null>) : null)
          .then((data) => {
            if (cancelled) return;
            if (data && typeof data.value === "number") {
              const next = String(data.value);
              setLdoTank1OpeningMeter(prev => {
                if (prev && prev !== autoFilledT1ValueRef.current) return prev;
                autoFilledT1ValueRef.current = next;
                setAutoFillT1Source(data.source);
                return next;
              });
            }
          })
          .catch(() => {});
      }
    }
    if (!ldoTank2OpeningMeter) {
      const before = `${date}T00:00`;
      type LdoLastT2 = { value: number; source: string };
      fetch(`/api/plant-module/ldo-meter/last?tank=2&before=${encodeURIComponent(before)}&plant=${encodeURIComponent(plantName)}`, { credentials: "include" })
        .then(r => r.ok ? (r.json() as Promise<LdoLastT2 | null>) : null)
        .then((data) => {
          if (cancelled) return;
          if (data && typeof data.value === "number") {
            const next = String(data.value);
            setLdoTank2OpeningMeter(prev => {
              if (prev) return prev;
              autoFilledT2ValueRef.current = next;
              setAutoFillT2Source(data.source);
              return next;
            });
          }
        })
        .catch(() => {});
    }
    return () => { cancelled = true; };
    // Task #254 — include `boilerRunsDuringProduction` so flipping the toggle
    // ON after the heating-session query has already resolved still triggers
    // the auto-fill of the Boiler Meter Opening from the prior session's
    // closing. Without this dep the effect only ran on initial mount / data
    // load and the operator would have to re-edit something to prefill.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing, date, plantName, plantStartTime, heatingSessionsForDate, boilerRunsDuringProduction]);

  // Derived
  // The server applies the single canonical assignment rule to every
  // production-day session query. Do not re-filter it by the calendar date.
  const filteredHeatingSessionsForShiftLog = heatingSessionsForDate || [];

  // Task #325 — plant run hours derived from header start/stop times.
  const plantRunHours = useMemo(() => {
    if (!plantStartTime || !plantStopTime) return null;
    const [sh, sm] = plantStartTime.split(":").map(Number);
    const [eh, em] = plantStopTime.split(":").map(Number);
    if (isNaN(sh) || isNaN(eh)) return null;
    let mins = (eh * 60 + (em || 0)) - (sh * 60 + (sm || 0));
    if (mins < 0) mins += 24 * 60;
    return Math.round((mins / 60) * 100) / 100;
  }, [plantStartTime, plantStopTime]);

  // Total MT dispatched today for this plant.
  const totalDispatchedMt = useMemo(() => {
    if (!todayDispatches) return null;
    const rows = todayDispatches.filter(d => d.plantName === plantName);
    if (!rows.length) return null;
    return rows.reduce((sum, d) => sum + Number(d.loadWeight || 0), 0);
  }, [todayDispatches, plantName]);

  const estimatedBoilerLPerHour = useMemo(() => {
    let measuredLitres = 0;
    let measuredHours = 0;
    for (const session of ldoRateHistory) {
      const litres = calculateHeatingSessionConsumedLitres({
        tank1OpeningDipCm: session.ldoTank1OpeningDip == null ? null : Number(session.ldoTank1OpeningDip),
        tank1ClosingDipCm: session.ldoTank1ClosingDip == null ? null : Number(session.ldoTank1ClosingDip),
        tank2OpeningDipCm: session.ldoTank2OpeningDip == null ? null : Number(session.ldoTank2OpeningDip),
        tank2ClosingDipCm: session.ldoTank2ClosingDip == null ? null : Number(session.ldoTank2ClosingDip),
      });
      if (litres == null) continue;
      let hours = session.durationHours == null ? 0 : Number(session.durationHours);
      if (!(hours > 0) && session.startTime && session.endTime) {
        const [sh, sm] = session.startTime.split(":").map(Number);
        const [eh, em] = session.endTime.split(":").map(Number);
        if (Number.isFinite(sh) && Number.isFinite(eh)) {
          let minutes = eh * 60 + (em || 0) - (sh * 60 + (sm || 0));
          if (minutes < 0) minutes += 1440;
          hours = minutes / 60;
        }
      }
      if (hours > 0) {
        measuredLitres += litres;
        measuredHours += hours;
      }
    }
    return measuredHours > 0 ? measuredLitres / measuredHours : null;
  }, [ldoRateHistory]);

  const hasAnyLdoOpeningDip = numOrNull(ldoTank1OpeningDip) != null || numOrNull(ldoTank2OpeningDip) != null;
  const ldoClosingDipsMissing =
    !hasAnyLdoOpeningDip ||
    (numOrNull(ldoTank1OpeningDip) != null && numOrNull(ldoTank1ClosingDip) == null) ||
    (numOrNull(ldoTank2OpeningDip) != null && numOrNull(ldoTank2ClosingDip) == null);
  const bitumenClosingDipsMissing =
    numOrNull(bitumenTank1ClosingDip) == null || numOrNull(bitumenTank2ClosingDip) == null;

  const ldoAccounting = useMemo(() => {
    const sessions = heatingSessionsForDate || [];
    const preheatHours = sessions.reduce((sum, session) => {
      if (session.durationHours != null) return sum + Number(session.durationHours);
      const start = session.startTime?.split(":").map(Number);
      const end = session.endTime?.split(":").map(Number);
      if (!start || !end || !Number.isFinite(start[0]) || !Number.isFinite(end[0])) return sum;
      let minutes = end[0] * 60 + (end[1] || 0) - (start[0] * 60 + (start[1] || 0));
      if (minutes < 0) minutes += 1440;
      return sum + minutes / 60;
    }, 0);
    const nightsCount = new Set(sessions
      .filter(session => session.date < date ||
        (session.date === date && !!plantStartTime && !!session.endTime && session.endTime <= plantStartTime))
      .map(session => session.date)).size;
    return calculatePlantLdo({
      tank1OpeningDipCm: numOrNull(ldoTank1OpeningDip),
      tank1ClosingDipCm: numOrNull(ldoTank1ClosingDip),
      tank2OpeningDipCm: numOrNull(ldoTank2OpeningDip),
      tank2ClosingDipCm: numOrNull(ldoTank2ClosingDip),
      receiptsLitres: dipsOnlyFuelInputs?.receiptLitres ?? 0,
      tank1ReceiptsLitres: dipsOnlyFuelInputs?.byTank?.find(row => row.tankNumber === 1)?.litres,
      tank2ReceiptsLitres: dipsOnlyFuelInputs?.byTank?.find(row => row.tankNumber === 2)?.litres,
      dryerMeterOpening: numOrNull(ldoTank2OpeningMeter),
      dryerMeterClosing: numOrNull(ldoTank2ClosingMeter),
      boilerMeterOpening: numOrNull(ldoTank1OpeningMeter),
      boilerMeterClosing: numOrNull(ldoTank1ClosingMeter),
      boilerMeterLitres:
        numOrNull(ldoTank1OpeningMeter) != null && numOrNull(ldoTank1ClosingMeter) != null
          ? null
          : sessions.some(session => session.ldoTank1OpeningMeter != null && session.ldoTank1ClosingMeter != null)
            ? sessions.reduce((sum, session) => {
                if (session.ldoTank1OpeningMeter == null || session.ldoTank1ClosingMeter == null) return sum;
                return sum + Math.max(0, Number(session.ldoTank1ClosingMeter) - Number(session.ldoTank1OpeningMeter));
              }, 0)
            : null,
      dryerFedFrom,
      estimatedBoilerLPerHour,
      preheatLitres: sessions.reduce((sum, session) => sum + Number(session.ldoTank1Consumed || 0), 0),
      preheatHours,
      preheatSessionCount: sessions.length,
      nightsCount,
      plantRunHours,
      dispatchedMt: totalDispatchedMt,
    });
  }, [
    heatingSessionsForDate, date, plantStartTime, ldoTank1OpeningDip, ldoTank1ClosingDip,
    ldoTank2OpeningDip, ldoTank2ClosingDip, dipsOnlyFuelInputs, ldoTank1OpeningMeter,
    ldoTank1ClosingMeter, ldoTank2OpeningMeter, ldoTank2ClosingMeter, plantRunHours,
    totalDispatchedMt, dryerFedFrom, estimatedBoilerLPerHour,
  ]);

  const openingDipSpecs = useMemo(
    () => requiredDipTanks(plantSettings).filter(spec =>
      spec.kind === "bitumen" ? isProductionRun : isProductionRun || burnerLit,
    ),
    [plantSettings, isProductionRun, burnerLit],
  );
  const saveOpeningDipReadings = async () => {
    if (existing || !canAddPlantReceipt || (!isProductionRun && !burnerLit)) return;
    const values: Record<string, string> = {
      bitumen1: bitumenTank1OpeningDip,
      bitumen2: bitumenTank2OpeningDip,
      ldo1: ldoTank1OpeningDip,
      ldo2: ldoTank2OpeningDip,
    };
    if (!Object.values(values).some(value => value.trim())) {
      setOpeningDipWarnings([]);
      return;
    }
    if (!plantSettings || bitumenDipsError || ldoDipsError) {
      throw new Error("Could not load opening dip checks. Try again.");
    }
    const warnings: string[] = [];
    for (const spec of openingDipSpecs) {
      const key = `${spec.kind}${spec.tank}`;
      const value = values[key]?.trim();
      if (!value) continue;
      const existingRows = spec.kind === "bitumen" ? existingBitumenOpeningDips : existingLdoOpeningDips;
      if (existingRows.some(row => row.date === date && row.tankNumber === spec.tank && row.readingType === "opening")) continue;
      const depthCm = Number(value);
      const stock = tankStockAtDip(plantSettings, spec.kind, spec.tank, depthCm);
      if (stock == null) {
        throw new Error(`${spec.kind === "bitumen" ? "Bitumen" : "LDO"} tank ${spec.tank}: enter a dip within its calibration.`);
      }
      const response = await apiRequest("POST", `/api/plant-module/${spec.kind}-dip-readings`, {
        date,
        time: format(new Date(), "HH:mm"),
        plantName,
        tankNumber: spec.tank,
        depthCm,
        volumeLiters: spec.kind === "bitumen" ? stock * 1000 / plantSettings.bitumenDensityKgPerL! : stock,
        weightKg: spec.kind === "bitumen" ? stock * 1000 : stock * LDO_DENSITY_KG_PER_LITER,
        readingType: "opening",
        notes: "Opening dip confirmed at plant log start",
        cameraPhoto: openingDipPhotos[key],
      });
      const result = await response.json();
      const difference = result.expectedComparison?.difference;
      if (canVerify && difference != null && Number.isFinite(Number(difference)) && Number(difference) !== 0) {
        warnings.push(`Tank ${spec.tank}: ${Math.abs(Number(difference)).toFixed(spec.kind === "bitumen" ? 1 : 1)} ${spec.kind === "bitumen" ? "MT" : "L"} ${Number(difference) >= 0 ? "more" : "less"} than expected.`);
      }
      queryClient.invalidateQueries({ queryKey: [`/api/plant-module/${spec.kind}-dip-readings`] });
    }
    setOpeningDipWarnings(warnings);
    return warnings;
  };

  const dgUsageDisplay = (reading: typeof dgReadings[number]) => {
    const openingHours = numOrNullSafe(reading.openingReading);
    const closingHours = numOrNullSafe(reading.closingReading);
    const openingDiesel = numOrNullSafe(reading.openingDiesel);
    const filledDiesel = numOrNullSafe(reading.dieselFilled) ?? 0;
    const closingDiesel = numOrNullSafe(reading.closingDiesel);
    const hours = openingHours == null || closingHours == null ? null : closingHours - openingHours;
    const dieselUsed = openingDiesel == null || closingDiesel == null
      ? null
      : openingDiesel + filledDiesel - closingDiesel;
    const dieselText = dieselUsed == null
      ? "—"
      : `${openingDiesel!.toFixed(1)} + ${filledDiesel.toFixed(1)} − ${closingDiesel!.toFixed(1)} = ${dieselUsed.toFixed(1)}`;
    const perHour = dieselUsed != null && hours != null && hours > 0 ? `${(dieselUsed / hours).toFixed(2)} L/h` : "— L/h";
    const perMt = dieselUsed != null && totalDispatchedMt != null && totalDispatchedMt > 0
      ? `${(dieselUsed / totalDispatchedMt).toFixed(2)} L/MT`
      : "— L/MT";
    return `${reading.equipmentName}: ${hours == null ? "—" : hours.toFixed(2)} h · diesel used = ${dieselText} L · ${perHour} · ${perMt}`;
  };

  const exportShiftLogsToExcel = useCallback(() => {
    const rows = (shiftLogs || [])
      .filter(matchesDryerFilter)
      .sort((a, b) => b.date.localeCompare(a.date) || (a.shiftCode || "").localeCompare(b.shiftCode || ""));
    if (!rows.length) return;
    const data = rows.map(r => {
      const ldo1 = (r.ldoTank1OpeningMeter != null && r.ldoTank1ClosingMeter != null)
        ? Math.max(0, r.ldoTank1ClosingMeter - r.ldoTank1OpeningMeter) : null;
      const ldo2 = (r.ldoTank2OpeningMeter != null && r.ldoTank2ClosingMeter != null)
        ? Math.max(0, r.ldoTank2ClosingMeter - r.ldoTank2OpeningMeter) : null;
      const dur = (() => {
        if (!r.plantStartTime || !r.plantStopTime) return null;
        const [sh, sm] = r.plantStartTime.split(":").map(Number);
        const [eh, em] = r.plantStopTime.split(":").map(Number);
        let mins = (eh * 60 + em) - (sh * 60 + sm);
        if (mins < 0) mins += 24 * 60;
        return Math.round((mins / 60) * 100) / 100;
      })();
      const boilerLPerH = (ldo1 != null && dur && dur > 0) ? parseFloat((ldo1 / dur).toFixed(1)) : "";
      const dryerLPerH = (ldo2 != null && dur && dur > 0) ? parseFloat((ldo2 / dur).toFixed(1)) : "";
      return {
        Date: r.date,
        Plant: r.plantName || defaultPlantName,
        Shift: r.shiftCode || "",
        "Plant Start": r.plantStartTime || "",
        "Plant Stop": r.plantStopTime || "",
        "Duration (h)": dur ?? "",
        Operator: r.operatorName || "",
        Supervisor: r.supervisorName || "",
        Weather: r.weather || "",
        Status: r.isFinalized ? "Finalized" : "Draft",
        "Boiler LDO (L)": ldo1 != null ? parseFloat(ldo1.toFixed(0)) : "",
        "Dryer LDO (L)": ldo2 != null ? parseFloat(ldo2.toFixed(0)) : "",
        "Boiler L/h": boilerLPerH,
        "Dryer L/h": dryerLPerH,
      };
    });
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Plant Shift Logs");
    const filename = `PlantShiftLogs_${listDateFrom}_to_${listDateTo}.xlsx`;
    const buffer = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 100);
    toast({ title: "Export started", description: `${rows.length} row${rows.length === 1 ? "" : "s"} exported.` });
  }, [shiftLogs, listDryerFilter, listDateFrom, listDateTo, toast]);

  if (viewMode === "list") {
    const sorted = (shiftLogs || []).slice()
      .filter(matchesDryerFilter)
      .sort(
        (a, b) => b.date.localeCompare(a.date) || (a.shiftCode || "").localeCompare(b.shiftCode || "")
      );
    const grouped: Record<string, PlantShiftLogRow[]> = {};
    for (const r of sorted) (grouped[r.date] = grouped[r.date] || []).push(r);

    return (
      <>
      <div className="space-y-6">
        {postSaveWarnings.length > 0 && (
          <div className="rounded-lg border border-yellow-400 bg-yellow-50 dark:bg-yellow-950/30 dark:border-yellow-600 p-4 flex gap-3 items-start" data-testid="banner-divergence-warnings">
            <span className="text-yellow-600 dark:text-yellow-400 mt-0.5 shrink-0">⚠</span>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-yellow-800 dark:text-yellow-300 text-sm mb-1">Check saved readings</p>
              <ul className="space-y-1">
                {postSaveWarnings.map((w, i) => (
                  <li key={i} className="text-yellow-700 dark:text-yellow-400 text-sm" data-testid={`text-divergence-warning-${i}`}>{w}</li>
                ))}
              </ul>
            </div>
            <button
              onClick={() => setPostSaveWarnings([])}
              className="text-yellow-600 dark:text-yellow-400 hover:text-yellow-800 dark:hover:text-yellow-200 shrink-0"
              aria-label="Dismiss warnings"
              data-testid="button-dismiss-warnings"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <Link href={backLink}>
              <Button variant="ghost" size="icon" data-testid="button-back"><ChevronLeft className="w-5 h-5" /></Button>
            </Link>
            <div>
              <h1 className="text-2xl font-bold">HMP shift logs</h1>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1">
              <Label className="text-sm whitespace-nowrap">From</Label>
              <Input type="date" value={listDateFrom} onChange={e => setListDateFrom(e.target.value)} className="w-40" data-testid="input-list-from" />
            </div>
            <div className="flex items-center gap-1">
              <Label className="text-sm whitespace-nowrap">To</Label>
              <Input type="date" value={listDateTo} onChange={e => setListDateTo(e.target.value)} className="w-40" data-testid="input-list-to" />
            </div>
            <Select value={listDryerFilter} onValueChange={v => setListDryerFilter(v as "all" | "TANK_1" | "TANK_2")}>
              <SelectTrigger className="w-36 h-9 text-sm" data-testid="select-dryer-filter">
                <SelectValue placeholder="Dryer fed from" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All tanks</SelectItem>
                <SelectItem value="TANK_1">LDO tank 1 (small vertical)</SelectItem>
                <SelectItem value="TANK_2">LDO tank 2 (big horizontal)</SelectItem>
              </SelectContent>
            </Select>
            <Link href={appendPlantContext("/plant/shift-log-manpower-review", { forceTab: "operations" })}>
              <Button variant="outline" size="sm" className="border-amber-300 text-amber-700 dark:text-amber-400" data-testid="link-manpower-review">
                <Users className="w-4 h-4 mr-1" />Review UNKNOWN
              </Button>
            </Link>
            <ReportExportGate sections={["plant_shift_logs"]}><Button variant="outline" size="sm" onClick={exportShiftLogsToExcel} disabled={!sorted.length} data-testid="button-export-shift-logs">
              <Download className="w-4 h-4 mr-1" />Excel
            </Button></ReportExportGate>
            <Button onClick={openNew} data-testid="button-new-shift-log"><Plus className="w-4 h-4 mr-1" />New Log</Button>
          </div>
        </div>

        <Card>
          <CardHeader><CardTitle>Plant Logs {listDateFrom} → {listDateTo}</CardTitle></CardHeader>
          <CardContent>
            {listLoading ? <Loader2 className="w-5 h-5 animate-spin" /> :
              !sorted.length ? <p className="text-sm text-muted-foreground">{listDryerFilter !== "all" ? `No plant logs with dryer fed from ${listDryerFilter === "TANK_1" ? "LDO tank 1 (small vertical)" : "LDO tank 2 (big horizontal)"} in this date range.` : "No plant logs in this date range."}</p> :
              <div className="space-y-1">
                {Object.keys(grouped).map(d => {
                  const isOpen = openDateGroups.has(d);
                  return (
                  <div key={d}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      className="sticky top-14 z-10 bg-background w-full flex items-center gap-2 border-b pb-2 mb-3 pt-1 text-left hover:bg-muted/30 transition-colors"
                      onClick={() => toggleDateGroup(d)}
                      data-testid={`button-toggle-date-${d}`}
                    >
                      <ChevronDown
                        className="w-4 h-4 flex-shrink-0 text-muted-foreground transition-transform duration-200"
                        style={{ transform: isOpen ? "rotate(0deg)" : "rotate(-90deg)" }}
                      />
                      <h3 className="font-semibold text-lg">{format(parseISO(d), "EEEE, dd MMM yyyy")}</h3>
                      <span className="text-sm text-muted-foreground ml-1">({grouped[d].length} log{grouped[d].length !== 1 ? "s" : ""})</span>
                    </button>
                    {isOpen && <div className="space-y-2">
                      {grouped[d].map(r => {
                        const ldo1 = (r.ldoTank1OpeningMeter != null && r.ldoTank1ClosingMeter != null)
                          ? Math.max(0, r.ldoTank1ClosingMeter - r.ldoTank1OpeningMeter) : null;
                        const ldo2 = (r.ldoTank2OpeningMeter != null && r.ldoTank2ClosingMeter != null)
                          ? Math.max(0, r.ldoTank2ClosingMeter - r.ldoTank2OpeningMeter) : null;
                        const dur = (() => {
                          if (!r.plantStartTime || !r.plantStopTime) return null;
                          const [sh, sm] = r.plantStartTime.split(":").map(Number);
                          const [eh, em] = r.plantStopTime.split(":").map(Number);
                          let mins = (eh * 60 + em) - (sh * 60 + sm);
                          if (mins < 0) mins += 24 * 60;
                          return Math.round((mins / 60) * 100) / 100;
                        })();
                        const ldoLPerHr = (ldo1 != null && dur && dur > 0) ? (ldo1 / dur).toFixed(1) : null;
                        const ldoLPerHrDryer = (ldo2 != null && dur && dur > 0) ? (ldo2 / dur).toFixed(1) : null;
                        const mismatch = dryerMismatchByKey.get(`${r.date}||${r.plantName}`);
                        return (
                          <div key={r.id} className="flex items-start justify-between p-3 rounded-lg bg-muted/50 hover-elevate gap-3" data-testid={`row-shift-log-${r.id}`}>
                            <div className="flex-1 min-w-0">
                              {/* Line 1 — timing + status */}
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{r.shiftCode}</span>
                                <span className="font-medium text-sm">{r.plantStartTime || "—"} → {r.plantStopTime || "—"}</span>
                                {dur != null && <span className="text-sm text-muted-foreground">({dur} h)</span>}
                                {r.plantName !== defaultPlantName && <span className="text-sm text-muted-foreground">· {r.plantName}</span>}
                                {r.isFinalized
                                  ? <Badge variant="default" className="bg-green-600 text-sm px-1.5 py-0">✓ Done</Badge>
                                  : <Badge variant="secondary" className="text-sm px-1.5 py-0">Draft</Badge>
                                }
                                {(r.runType === "production" || Boolean(r.burnerLit)) && mismatch && mismatch.shiftLogValue && (mismatch.shiftLogId === null || mismatch.shiftLogId === r.id) && (() => {
                                  const slValue = mismatch.shiftLogValue;
                                  const oppValue = slValue === "TANK_1" ? "TANK_2" : "TANK_1";
                                  return (
                                    <button
                                      type="button"
                                      onClick={() => setFixDialog({
                                        open: true,
                                        target: {
                                          mode: "shift-log",
                                          recordId: r.id,
                                          date: r.date,
                                          currentValue: slValue,
                                          suggestedValue: oppValue,
                                        },
                                      })}
                                      className="inline-flex items-center gap-1 rounded px-1.5 py-0 text-sm font-medium bg-orange-100 text-orange-700 border border-orange-300 hover:bg-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-700 dark:hover:bg-orange-900/50 cursor-pointer"
                                      data-testid={`badge-dryer-mismatch-${r.id}`}
                                    >
                                      ⚠ Dryer source conflict
                                    </button>
                                  );
                                })()}
                              </div>
                              {/* Line 2 — consumption metrics */}
                              <SavedByLine record={r} />
                              <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm mt-1.5">
                                <span>
                                  <span className="text-muted-foreground">Boiler LDO: </span>
                                  <span className="font-medium">{ldo1 != null ? `${ldo1.toFixed(0)} L` : "—"}</span>
                                  {ldoLPerHr && <span className="text-muted-foreground ml-1">({ldoLPerHr} L/h)</span>}
                                </span>
                                <span>
                                  <span className="text-muted-foreground">Dryer LDO: </span>
                                  <span className="font-medium">{ldo2 != null ? `${ldo2.toFixed(0)} L` : "—"}</span>
                                  {ldoLPerHrDryer && <span className="text-muted-foreground ml-1">({ldoLPerHrDryer} L/h)</span>}
                                </span>
                                <span className="text-muted-foreground">Op: {r.operatorName || "—"}</span>
                                <span className="text-muted-foreground">Supervisor: {r.supervisorName || "—"}</span>
                                <span className="text-muted-foreground">Weather: {r.weather || "—"}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Link href={appendPlantContext(`/plant/daily-report/${r.date}`, { forceTab: "operations" })}>
                                <Button variant="ghost" size="sm" data-testid={`button-daily-report-${r.id}`}>
                                  <FileText className="w-4 h-4 mr-1" />Report
                                </Button>
                              </Link>
                              <Button variant="outline" size="sm" onClick={() => openEditForDate(r.date, r.plantName, r)} data-testid={`button-open-${r.id}`}>
                                <FolderOpen className="w-4 h-4 mr-1" />Open
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>}
                  </div>
                  );
                })}
              </div>
            }
          </CardContent>
        </Card>
      </div>
      <DryerSourceFixDialog
        open={fixDialog.open}
        onOpenChange={(v) => setFixDialog(f => ({ ...f, open: v }))}
        target={fixDialog.target}
      />
    </>
  );
  }

  return (
    <>
    <div className="min-w-0 w-full space-y-6 [&_input]:min-w-0 [&_[role=combobox]]:min-w-0">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={goBackToList} data-testid="button-back-to-list"><ChevronLeft className="w-5 h-5" /></Button>
          <div>
            <h1 className="text-2xl font-bold">HMP shift log</h1>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isFinalized ? <Badge variant="default" className="bg-green-600">Finalized</Badge> : savedId ? <Badge variant="secondary">Draft saved</Badge> : null}
          {!!isFinalized && savedId && (
            <EditPermissionButton
              recordType="plant_shift_log"
              recordId={savedId}
              onEditGranted={() => { setIsFinalized(0); setRecordReadOnly(false); }}
              label="Request Edit"
              size="sm"
            />
          )}
          {!!savedId && !isFinalized && recordReadOnly && canEditPlantDay && (
            <Button variant="outline" size="sm" onClick={() => setRecordReadOnly(false)} data-testid="button-edit-shift-log">Edit</Button>
          )}
          <AutoSaveIndicator lastSavedAt={lastSavedAt} />
          <Link href={appendPlantContext(`/plant/daily-report/${date}`, { forceTab: "operations" })}>
            <Button variant="outline" size="sm" data-testid="button-view-daily-report"><FileText className="w-4 h-4 mr-1" />Daily Report</Button>
          </Link>
        </div>
      </div>
      <fieldset disabled={recordReadOnly} className="min-w-0 space-y-6">
      <DraftRestoredBanner
        show={draftRestored}
        draftSavedAt={draftSavedAt}
        onDismiss={() => setDraftRestored(false)}
        onDiscard={discardDraft}
        discardLabel="Discard draft"
      />

      {isLoading && (
        <Card data-testid="loading-shift-log-form">
          <CardContent className="flex items-center justify-center gap-3 py-10 text-muted-foreground">
            <Loader2 className="w-7 h-7 animate-spin" />
            <span className="text-sm">Loading saved data…</span>
          </CardContent>
        </Card>
      )}

      <Card data-testid="card-shift-start-end">
        <CardHeader>
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <CardTitle>Day details</CardTitle>
            {isProductionRun && <div className="flex items-center gap-2 rounded border border-dashed border-orange-300 bg-orange-50/40 dark:bg-orange-950/20 px-3 py-2">
              <Switch
                id="no-main-plant-ops"
                checked={noMainPlantOps}
                onCheckedChange={setNoMainPlantOps}
                data-testid="switch-no-main-plant-ops"
              />
              <Label htmlFor="no-main-plant-ops" className="text-sm cursor-pointer">
                No plant work
              </Label>
            </div>}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div><Label>Date</Label><Input type="date" value={date} onChange={e => setDate(e.target.value)} data-testid="input-date" /></div>
            <div><Label>Shift</Label>
              <Select value={shiftCode} onValueChange={setShiftCode}>
                <SelectTrigger data-testid="select-shift"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="DAY">Day</SelectItem>
                  <SelectItem value="NIGHT">Night</SelectItem>
                  <SelectItem value="FULL">Full Day</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Run type</Label>
              <Select value={runType} onValueChange={value => {
                const nextRunType = value as PlantRunType;
                if (runType === "production" && nextRunType !== "production") {
                  setDryerFedFrom(null);
                  setDryerFedFromNote("");
                }
                setRunType(nextRunType);
              }} disabled={isFinalized === 1}>
                <SelectTrigger id="plant-run-type" data-testid="select-plant-run-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(PLANT_RUN_TYPE_LABELS).map(([value, label]) =>
                    <SelectItem key={value} value={value}>{label}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div><Label>Plant</Label><Input value={plantName} onChange={e => setPlantName(e.target.value)} data-testid="input-plant-name" /></div>
            <div>
              <Label>Operator</Label>
              <Select value={operatorName || "__none__"} onValueChange={value => setOperatorName(value === "__none__" ? "" : value)}>
                <SelectTrigger data-testid="input-operator"><SelectValue placeholder="Select operator" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Select operator</SelectItem>
                  {operatorNameOptions.map(name => (
                    <SelectItem key={name} value={name}>{name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Supervisor</Label>
              <Select value={supervisorName || "__none__"} onValueChange={value => setSupervisorName(value === "__none__" ? "" : value)}>
                <SelectTrigger data-testid="input-supervisor"><SelectValue placeholder="Select supervisor" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Select supervisor</SelectItem>
                  {supervisorNameOptions.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label>{isProductionRun && noMainPlantOps ? "Shift start" : "Plant start"}</Label><Input type="time" value={plantStartTime} onChange={e => setPlantStartTime(e.target.value)} data-testid="input-plant-start" /></div>
            <div><Label>{isProductionRun && noMainPlantOps ? "Shift end" : "Plant stop"}</Label><Input type="time" value={plantStopTime} onChange={e => setPlantStopTime(e.target.value)} data-testid="input-plant-stop" /></div>
          </div>
        </CardContent>
      </Card>

      {!isProductionRun && <Card className="space-y-0" data-testid="section-nonproduction-run">
        <CardHeader className="pb-2"><CardTitle>{PLANT_RUN_TYPE_LABELS[runType]}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="burner-lit">Burner lit?</Label>
              <Select value={burnerLit ? "yes" : "no"} onValueChange={value => {
                const nextBurnerLit = value === "yes";
                if (nextBurnerLit && !burnerLit) {
                  setDryerFedFrom(null);
                  setDryerFedFromNote("");
                }
                setBurnerLit(nextBurnerLit);
              }}>
                <SelectTrigger id="burner-lit" data-testid="select-burner-lit"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="no">No</SelectItem>
                  <SelectItem value="yes">Yes</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {burnerLit && <div className="space-y-1">
              <Label htmlFor="nonproduction-dryer-fed-from">Which tank feeds the dryer?</Label>
              <Select value={dryerFedFrom ?? ""} onValueChange={value => {
                setDryerFedFrom(value as "TANK_1" | "TANK_2");
                setDryerFedFromNote("");
                setDryerTankRequired(false);
              }}>
                <SelectTrigger id="nonproduction-dryer-fed-from" data-testid="select-nonproduction-dryer-fed-from">
                  <SelectValue placeholder="Select LDO tank" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="TANK_1">LDO tank 1</SelectItem>
                  <SelectItem value="TANK_2">LDO tank 2</SelectItem>
                </SelectContent>
              </Select>
              {dryerTankRequired && <p className="text-sm text-destructive" role="alert" data-testid="text-dryer-tank-required">
                Select Tank 1 or Tank 2 before saving.
              </p>}
            </div>}
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Sections run</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {PLANT_RUN_SECTIONS.map(section => (
                <label key={section} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={sectionsRun.includes(section)}
                    onChange={event => setSectionsRun(current => event.target.checked
                      ? [...current, section] : current.filter(value => value !== section))}
                    data-testid={`checkbox-run-section-${section.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`} />
                  {section}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="space-y-1">
            <Label htmlFor="problems-found">Problems found</Label>
            <Textarea id="problems-found" rows={2} value={problemsFound} onChange={event => setProblemsFound(event.target.value)}
              data-testid="textarea-problems-found" />
          </div>
          <a href={`/plant/maintenance?prefill=1&date=${encodeURIComponent(date)}&plant=${encodeURIComponent(plantName)}&description=${encodeURIComponent(problemsFound)}`}
            className="inline-flex h-9 items-center justify-center rounded-md border px-3 text-sm font-medium hover:bg-muted"
            data-testid="link-create-maintenance-entry">Create maintenance entry</a>
          <p className="text-sm" data-testid="text-run-hours">
            {runType === "trial" ? "Trial run" : "Maintenance run"} — {calculatePlantRunHours(plantStartTime, plantStopTime) ?? "—"} h
          </p>
        </CardContent>
      </Card>}

          {(!isProductionRun || !noMainPlantOps) && <Card data-testid="section-opening-readings">
            <CardHeader><CardTitle>Opening readings</CardTitle></CardHeader>
            <CardContent className="space-y-4">
            <div role="table" aria-label="Opening tank readings" className="min-w-0 space-y-1">
              <DipTableHead />
              {isProductionRun && [
                { key: "bitumen1", label: "Bitumen tank 1", value: bitumenTank1OpeningDip, set: setBitumenTank1OpeningDip, testId: "input-bitumen-t1-open", hint: dipHint(bitumenTank1OpeningDip), hintId: "text-bitumen-t1-open-mt", kind: "bitumen" as const, tank: 1 as const },
                { key: "bitumen2", label: "Bitumen tank 2", value: bitumenTank2OpeningDip, set: setBitumenTank2OpeningDip, testId: "input-bitumen-t2-open", hint: dipHint(bitumenTank2OpeningDip), hintId: "text-bitumen-t2-open-mt", kind: "bitumen" as const, tank: 2 as const },
              ].map(row => (
                <DipTableRow key={row.key} {...row} rowId={`opening-dip-row-${row.key}`}
                  photo={openingDipSpecs.some(spec => spec.kind === row.kind && spec.tank === row.tank) && canAddPlantReceipt
                    ? <ShiftDipPhoto label={row.label}
                        value={openingDipPhotos[row.key] ?? null}
                        onChange={photo => setOpeningDipPhotos(current => ({ ...current, [row.key]: photo }))}
                        onBusyChange={busy => setOpeningDipCameraBusy(current => ({ ...current, [row.key]: busy }))}
                        disabled={isFinalized === 1}
                      />
                    : undefined} />
              ))}
              {((isProductionRun && !noMainPlantOps) || burnerLit) && [
                { key: "ldo1", label: "LDO tank 1", tank: 1 as const, value: ldoTank1OpeningDip, set: setLdoTank1OpeningDip, testId: "input-ldo-dip-t1-open-main", hintId: "text-ldo-dip-t1-open-litres", hint: ldoDipHint(1, ldoTank1OpeningDip) },
                { key: "ldo2", label: "LDO tank 2", tank: 2 as const, value: ldoTank2OpeningDip, set: setLdoTank2OpeningDip, testId: "input-ldo-dip-t2-open-main", hintId: "text-ldo-dip-t2-open-litres", hint: ldoDipHint(2, ldoTank2OpeningDip) },
              ].map(row => (
                <DipTableRow key={row.key} {...row} rowId={`opening-dip-row-${row.key}`}
                  photo={openingDipSpecs.some(spec => spec.kind === "ldo" && spec.tank === row.tank) && canAddPlantReceipt
                    ? <ShiftDipPhoto label={row.label}
                        value={openingDipPhotos[row.key] ?? null}
                        onChange={photo => setOpeningDipPhotos(current => ({ ...current, [row.key]: photo }))}
                        onBusyChange={busy => setOpeningDipCameraBusy(current => ({ ...current, [row.key]: busy }))}
                        disabled={isFinalized === 1}
                      />
                    : undefined} />
              ))}
            </div>
            {isProductionRun && <div ref={dryerFocusRef} className={`grid grid-cols-[max-content_5rem_max-content_minmax(0,1fr)] items-center gap-1.5 sm:grid-cols-[max-content_8rem_max-content_8rem] sm:gap-2 ${dryerHighlighted ? "rounded border border-red-500 bg-red-50 ring-2 ring-red-400" : ""}`}>
              <Label htmlFor="dryer-fed-from" className="whitespace-nowrap text-xs sm:text-sm">Dryer tank</Label>
              <Select value={dryerFedFrom ?? ""} onValueChange={value => { setDryerFedFrom(value as "TANK_1" | "TANK_2"); setDryerFedFromNote(""); }}>
                <SelectTrigger id="dryer-fed-from" className="h-9 w-full min-w-0 px-1.5 text-xs sm:px-2 sm:text-sm" data-testid="select-dryer-fed-from"><SelectValue placeholder="Tank" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="TANK_1">Tank 1</SelectItem>
                  <SelectItem value="TANK_2">Tank 2</SelectItem>
                </SelectContent>
              </Select>
              <Label htmlFor="input-ldo-t2-open" className="whitespace-nowrap text-xs sm:text-sm">Dryer meter</Label>
              <Input id="input-ldo-t2-open" className="h-9 w-full min-w-0 px-2 text-right" type="number" step="0.01" value={ldoTank2OpeningMeter}
                onChange={event => { setLdoTank2OpeningMeter(event.target.value); setAutoFillT2Source(""); }}
                data-testid="input-ldo-t2-open" />
            </div>}
            {dgReadings.map((reading, index) => <div key={`open-${reading.equipmentId}`} className="grid grid-cols-1 gap-2 rounded border p-2 sm:grid-cols-2">
              <p className="font-medium sm:col-span-2">{reading.equipmentName}</p>
              <div><Label htmlFor={`dg-${reading.equipmentId}-openingReading`}>Opening hour meter</Label><Input id={`dg-${reading.equipmentId}-openingReading`} type="number" min="0" step="0.1" value={reading.openingReading} onChange={event => setDgReadings(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, openingReading: event.target.value } : row))} data-testid={`input-dg-${reading.equipmentId}-openingReading`} /></div>
              <div><Label htmlFor={`dg-${reading.equipmentId}-openingDiesel`}>Opening diesel level (L)</Label><Input id={`dg-${reading.equipmentId}-openingDiesel`} type="number" min="0" step="0.1" value={reading.openingDiesel} onChange={event => setDgReadings(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, openingDiesel: event.target.value } : row))} data-testid={`input-dg-${reading.equipmentId}-openingDiesel`} /></div>
              <div><Label htmlFor={`dg-${reading.equipmentId}-dieselFilled`}>Diesel filled (L)</Label><Input id={`dg-${reading.equipmentId}-dieselFilled`} type="number" min="0" step="0.1" value={reading.dieselFilled} onChange={event => setDgReadings(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, dieselFilled: event.target.value } : row))} data-testid={`input-dg-${reading.equipmentId}-dieselFilled`} /></div>
            </div>)}
            {isProductionRun && <details
              className="rounded-md border px-3 py-2"
              data-testid="details-boiler-opening-meter"
            >
              <summary className="cursor-pointer text-sm font-medium">Boiler meter (if working)</summary>
              <div className="grid grid-cols-1 gap-3 pt-3 sm:grid-cols-2">
                <div className="flex items-center gap-2">
                  <Switch id="boiler-runs-during-production" checked={boilerRunsDuringProduction}
                    onCheckedChange={setBoilerRunsDuringProduction} data-testid="switch-boiler-runs-during-production" />
                  <Label htmlFor="boiler-runs-during-production" className="cursor-pointer">Boiler runs during production</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Label htmlFor="input-ldo-t1-open">Opening meter</Label>
                  <Input id="input-ldo-t1-open" className="w-32" type="number" step="0.01" value={ldoTank1OpeningMeter}
                    onChange={event => setLdoTank1OpeningMeter(event.target.value)} data-testid="input-ldo-t1-open" />
                </div>
              </div>
            </details>}
            </CardContent>
          </Card>}

          {isProductionRun && <>
            <Card><details className="p-6" data-testid="details-stops">
              <summary className="cursor-pointer text-sm font-medium">Stops ({idleEvents.length})</summary>
              <div className="space-y-2 pt-3">
                <Button size="sm" variant="outline" onClick={openAddIdle} data-testid="button-add-idle"><Plus className="mr-1 h-4 w-4" />Add stop</Button>
                {idleEvents.map((event, index) => <div key={index} className="flex items-center justify-between gap-2 border-t pt-2" data-testid={`row-idle-${index}`}>
                  <span className="text-sm">{event.startTime}–{event.endTime || "ongoing"} · {event.reason}</span>
                  <span className="flex shrink-0">
                    <Button variant="ghost" size="icon" onClick={() => openEditIdle(index)} data-testid={`button-edit-idle-${index}`}><Pencil className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" onClick={() => removeIdle(index)} data-testid={`button-remove-idle-${index}`}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                  </span>
                </div>)}
              </div>
            </details></Card>
            <Card><details className="p-6" data-testid="details-bitumen-temperatures">
              <summary className="cursor-pointer text-sm font-medium">Bitumen temperatures ({Number(bitumenTank1Temp !== "") + Number(bitumenTank2Temp !== "")})</summary>
              <div className="grid grid-cols-1 gap-3 pt-3 sm:grid-cols-2">
                <div><Label>Bitumen tank 1 (°C)</Label><Input type="number" step="0.1" value={bitumenTank1Temp} onChange={event => setBitumenTank1Temp(event.target.value)} data-testid="input-bitumen-t1-temp" /></div>
                <div><Label>Bitumen tank 2 (°C)</Label><Input type="number" step="0.1" value={bitumenTank2Temp} onChange={event => setBitumenTank2Temp(event.target.value)} data-testid="input-bitumen-t2-temp" /></div>
              </div>
            </details></Card>
            <Card><details className="p-6" data-testid="details-weather">
              <summary className="cursor-pointer text-sm font-medium">Weather ({Number(!!weather) + Number(!!ambientTemp)})</summary>
              <div className="grid grid-cols-1 gap-3 pt-3 sm:grid-cols-2">
                <div><Label>Weather</Label>
                  <Select value={weather} onValueChange={setWeather}>
                    <SelectTrigger data-testid="select-weather"><SelectValue placeholder="Select" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Sunny">Sunny</SelectItem><SelectItem value="Cloudy">Cloudy</SelectItem>
                      <SelectItem value="Rain">Rain</SelectItem><SelectItem value="Hot">Hot</SelectItem><SelectItem value="Cold">Cold</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div><Label>Air temperature (°C)</Label><Input type="number" step="0.1" value={ambientTemp} onChange={event => setAmbientTemp(event.target.value)} data-testid="input-ambient-temp" /></div>
              </div>
            </details></Card>
          </>}

          <Card><details className="p-6" data-testid="details-manpower">
            <summary className="cursor-pointer text-sm font-medium">Previous manpower ({manpower.length})</summary>
            <div className="space-y-2 pt-3">
              {manpower.map((person, index) => <div key={index} className="flex items-center justify-between gap-2 border-t pt-2" data-testid={`row-manpower-${index}`}>
                <span className="text-sm">
                  {person.name}
                  {[person.contractorName, person.category, person.gender, person.role].filter(Boolean).join(" · ") ? ` · ${[person.contractorName, person.category, person.gender, person.role].filter(Boolean).join(" · ")}` : ""}
                </span>
              </div>)}
              {manpower.length === 0 && <p className="text-sm text-muted-foreground">No earlier manpower rows.</p>}
            </div>
          </details></Card>
          <Card><CardContent className="pt-6">
            <LabourBlocksSection sourceType="plant_shift_log" blocks={labourBlocks}
              onChange={setLabourBlocks} disabled={isFinalized === 1} />
          </CardContent></Card>

          <Card data-testid="section-closing-readings">
            <CardHeader><CardTitle>Closing readings</CardTitle></CardHeader>
            <CardContent className="space-y-4">
            <div role="table" aria-label="Closing tank readings" className="min-w-0 space-y-1">
              <DipTableHead />
              {isProductionRun && !noMainPlantOps && [
                { key: "bitumen1", label: "Bitumen tank 1", value: bitumenTank1ClosingDip, set: setBitumenTank1ClosingDip, testId: "input-bitumen-t1-close", hint: dipHint(bitumenTank1ClosingDip), hintId: "text-bitumen-t1-close-mt" },
                { key: "bitumen2", label: "Bitumen tank 2", value: bitumenTank2ClosingDip, set: setBitumenTank2ClosingDip, testId: "input-bitumen-t2-close", hint: dipHint(bitumenTank2ClosingDip), hintId: "text-bitumen-t2-close-mt" },
                { key: "ldo1", label: "LDO tank 1", value: ldoTank1ClosingDip, set: setLdoTank1ClosingDip, testId: "input-ldo-dip-t1-close-main", hint: ldoDipHint(1, ldoTank1ClosingDip), hintId: "text-ldo-dip-t1-close-litres" },
                { key: "ldo2", label: "LDO tank 2", value: ldoTank2ClosingDip, set: setLdoTank2ClosingDip, testId: "input-ldo-dip-t2-close-main", hint: ldoDipHint(2, ldoTank2ClosingDip), hintId: "text-ldo-dip-t2-close-litres" },
              ].map(row => (
                <DipTableRow key={row.key} {...row} rowId={`closing-dip-row-${row.key}`} />
              ))}
              {!isProductionRun && burnerLit && [
                { key: "ldo1", label: "LDO tank 1", value: ldoTank1ClosingDip, set: setLdoTank1ClosingDip, testId: "input-ldo-dip-t1-close-main", hint: ldoDipHint(1, ldoTank1ClosingDip), hintId: "text-ldo-dip-t1-close-litres" },
                { key: "ldo2", label: "LDO tank 2", value: ldoTank2ClosingDip, set: setLdoTank2ClosingDip, testId: "input-ldo-dip-t2-close-main", hint: ldoDipHint(2, ldoTank2ClosingDip), hintId: "text-ldo-dip-t2-close-litres" },
              ].map(row => (
                <DipTableRow key={row.key} {...row} rowId={`closing-dip-row-${row.key}`} />
              ))}
            </div>
              {isProductionRun && !noMainPlantOps && <div className="grid grid-cols-[max-content_5rem_max-content_minmax(0,1fr)] items-center gap-1.5 sm:grid-cols-[max-content_8rem_max-content_8rem] sm:gap-2">
                <span className="whitespace-nowrap text-xs font-medium sm:text-sm">Dryer tank</span>
                <span className="text-sm">{dryerFedFrom === "TANK_1" ? "Tank 1" : dryerFedFrom === "TANK_2" ? "Tank 2" : "—"}</span>
                <Label htmlFor="input-ldo-t2-close" className="whitespace-nowrap text-xs sm:text-sm">Dryer meter</Label>
                <Input id="input-ldo-t2-close" className="h-9 w-full min-w-0 px-2 text-right" type="number" step="0.01" value={ldoTank2ClosingMeter} onChange={event => setLdoTank2ClosingMeter(event.target.value)} data-testid="input-ldo-t2-close" />
              </div>}
            <div className="space-y-2">
              {dgReadings.map((reading, index) => <div key={`close-${reading.equipmentId}`} className="grid grid-cols-1 gap-2 rounded border p-2 sm:grid-cols-2">
                <p className="font-medium sm:col-span-2">{reading.equipmentName}</p>
                <div><Label htmlFor={`dg-${reading.equipmentId}-closingReading`}>Closing hour meter</Label><Input id={`dg-${reading.equipmentId}-closingReading`} type="number" min="0" step="0.1" value={reading.closingReading} onChange={event => setDgReadings(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, closingReading: event.target.value } : row))} data-testid={`input-dg-${reading.equipmentId}-closingReading`} /></div>
                <div><Label htmlFor={`dg-${reading.equipmentId}-closingDiesel`}>Closing diesel level (L)</Label><Input id={`dg-${reading.equipmentId}-closingDiesel`} type="number" min="0" step="0.1" value={reading.closingDiesel} onChange={event => setDgReadings(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, closingDiesel: event.target.value } : row))} data-testid={`input-dg-${reading.equipmentId}-closingDiesel`} /></div>
                <p className="text-xs sm:col-span-2" data-testid={`text-dg-${reading.equipmentId}-diesel-summary`}>{dgUsageDisplay(reading)}</p>
              </div>)}
            </div>
            {isProductionRun && <details className="mt-3 rounded-md border px-3 py-2" data-testid="details-boiler-closing-meter">
              <summary className="cursor-pointer text-sm font-medium">Boiler meter (if working)</summary>
              <div className="flex flex-wrap items-center gap-2 pt-3">
                <Label htmlFor="input-ldo-t1-close">Closing meter</Label>
                <Input id="input-ldo-t1-close" className="w-32" type="number" step="0.01" value={ldoTank1ClosingMeter} onChange={event => setLdoTank1ClosingMeter(event.target.value)} data-testid="input-ldo-t1-close" />
              </div>
            </details>}
            </CardContent>
          </Card>

      {!isLoading && <>

      {isProductionRun && <>
      <Card data-testid="day-summary">
        <CardHeader className="pb-2"><CardTitle>Day summary</CardTitle></CardHeader>
        <CardContent>
          <PlantDaySummary
            loads={todayDispatches?.filter(row => row.plantName === plantName).length ?? 0}
            mt={totalDispatchedMt}
            localSales={todayDispatches?.filter(row => row.plantName === plantName && row.localSaleNo).length ?? 0}
            bitumenNorm={canViewNormActual ? dayNormActual?.daily?.bitumenNormMt ?? null : null}
            bitumenActual={!canViewNormActual || bitumenClosingDipsMissing ? null : dayNormActual?.daily?.bitumenActualMt ?? null}
            ldoNorm={totalDispatchedMt == null ? null : totalDispatchedMt * 6}
            ldoActual={ldoClosingDipsMissing ? null : ldoAccounting.totalLitres}
            ldoSource={ldoAccounting.productionSource === "combined from dips" ? "not split" : ldoAccounting.productionSource === "est." ? "est." : undefined}
            runHours={reconciliationData?.runningHours ?? plantTimeHours(plantStartTime, plantStopTime)}
            idleHours={idleEvents.reduce((sum, event) => sum + (plantTimeHours(event.startTime, event.endTime || "") ?? 0), 0)}
            labour={combineShiftManpower(manpower, labourBlocks).manpower.length}
            manDays={combineShiftManpower(manpower, labourBlocks).manpowerByContractor.reduce((sum, group) => sum + group.manDays, 0)}
            showNormActual={!noMainPlantOps}
          />
          {(bitumenClosingDipsMissing || ldoClosingDipsMissing) && <p className="mt-2 text-sm">Closing dips missing. <Button type="button" variant="link" className="h-auto p-0" onClick={() => document.querySelector('[data-testid="input-bitumen-t1-close"]')?.scrollIntoView({ block: "center" })}>Enter closing dips</Button></p>}
          {ldoAccounting.checkDipsOrDryerMeter && <p className="mt-2 text-sm">Check dips / dryer meter. <Button type="button" variant="link" className="h-auto p-0" onClick={() => document.querySelector('[data-testid="section-closing-readings"]')?.scrollIntoView({ block: "center" })}>Check readings</Button></p>}
          {(isProductionRun || burnerLit) && dryerMismatchByKey.get(`${date}||${plantName}`)?.hasMismatch && <p className="mt-2 text-sm">Dryer-source conflict. <Link className="underline" href={appendPlantContext(`/plant/daily-report/${date}`, { forceTab: "operations" })}>Check sources</Link></p>}
          {openingDipWarnings.length > 0 && canVerify && <div className="mt-2 space-y-1" data-testid="opening-dip-warnings">
            {openingDipWarnings.map((warning, index) => <p key={index} className="text-sm" data-testid={`opening-dip-warning-${index}`}>{warning} <Button type="button" variant="link" className="h-auto p-0" onClick={() => document.querySelector('[data-testid="section-opening-readings"]')?.scrollIntoView({ block: "center" })}>Check readings</Button></p>)}
          </div>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Heating sessions ({filteredHeatingSessionsForShiftLog.length})</CardTitle>
            {(() => {
              const base = appendPlantContext(`/plant/heating-sessions/${date}`, { forceTab: "operations" });
              const sep = base.includes("?") ? "&" : "?";
              const returnTo = `/plant/shift-log/${date}?plant=${encodeURIComponent(plantName)}`;
              return (
                <Link href={`${base}${sep}returnTo=${encodeURIComponent(returnTo)}`}>
                  <Button size="sm" variant="outline" data-testid="button-open-heating-sessions">
                    <Plus className="mr-1 h-4 w-4" />Add / Edit sessions
                  </Button>
                </Link>
              );
            })()}
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          {!filteredHeatingSessionsForShiftLog.length && (
            <p className="text-sm text-muted-foreground">No sessions.</p>
          )}
          {filteredHeatingSessionsForShiftLog.length > 0 && (
            <div className="space-y-1">
              {filteredHeatingSessionsForShiftLog.slice().sort((a, b) =>
                String(a.date || "").localeCompare(String(b.date || "")) || (a.startTime || "").localeCompare(b.startTime || ""),
              ).map(session => (
                <p key={session.id} className="border-t pt-1 text-sm" data-testid={`row-shift-heating-${session.id}`}>
                  {session.date} · {session.startTime || "—"}–{session.endTime || "—"} · {session.ldoTank1Consumed?.toFixed(1) ?? "—"} L
                </p>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Manpower modal */}
      <Dialog open={mpDialogOpen} onOpenChange={setMpDialogOpen}>
        <DialogContent data-testid="dialog-manpower">
          <DialogHeader><DialogTitle>{mpEditingIdx === null ? "Add manpower" : "Edit manpower"}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><Label>Name *</Label><Input value={mpDraft.name} onChange={e => setMpDraft({ ...mpDraft, name: e.target.value })} data-testid="input-mp-name" /></div>
            <div><Label>Role / Trade</Label><Input value={mpDraft.role || ""} onChange={e => setMpDraft({ ...mpDraft, role: e.target.value })} placeholder="e.g. Plant Operator" data-testid="input-mp-role" /></div>
            <div><Label>Contractor *</Label><Input value={mpDraft.contractorName || ""} onChange={e => setMpDraft({ ...mpDraft, contractorName: e.target.value })} placeholder="e.g. RAMU LABOUR CONTRACTOR" data-testid="input-mp-contractor" /></div>
            <div>
              <Label>Category *</Label>
              <Select value={mpDraft.category || ""} onValueChange={v => setMpDraft({ ...mpDraft, category: v })}>
                <SelectTrigger data-testid="select-mp-category"><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>
                  {LABOUR_CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Gender *</Label>
              <Select value={mpDraft.gender || ""} onValueChange={v => setMpDraft({ ...mpDraft, gender: v })}>
                <SelectTrigger data-testid="select-mp-gender"><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>
                  {LABOUR_GENDERS.map(g => <SelectItem key={g} value={g}>{g}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2">
              <p className="text-sm text-muted-foreground">
                Vendor Bills (Labour) will pull this row using rate-card key:{" "}
                <Badge variant="outline" className="font-mono text-sm ml-1" data-testid="text-mp-rate-card-key">{rateCardKeyForRow(mpDraft) || "—"}</Badge>
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMpDialogOpen(false)} data-testid="button-mp-cancel">Cancel</Button>
            <Button onClick={saveManpowerDraft} data-testid="button-mp-save">Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Idle modal */}
      <Dialog open={idleDialogOpen} onOpenChange={setIdleDialogOpen}>
        <DialogContent data-testid="dialog-idle">
          <DialogHeader><DialogTitle>{idleEditingIdx === null ? "Add idle event" : "Edit idle event"}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Start *</Label><Input type="time" value={idleDraft.startTime} onChange={e => setIdleDraft({ ...idleDraft, startTime: e.target.value })} data-testid="input-idle-start" /></div>
            <div><Label>End</Label><Input type="time" value={idleDraft.endTime || ""} onChange={e => setIdleDraft({ ...idleDraft, endTime: e.target.value })} placeholder="(blank if ongoing)" data-testid="input-idle-end" /></div>
            <div className="col-span-2">
              <Label>Reason *</Label>
              <Select value={idleDraft.reason} onValueChange={v => setIdleDraft({ ...idleDraft, reason: v })}>
                <SelectTrigger data-testid="select-idle-reason"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SHIFT_IDLE_REASONS.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2"><Label>Remarks</Label><Textarea rows={2} value={idleDraft.remarks || ""} onChange={e => setIdleDraft({ ...idleDraft, remarks: e.target.value })} data-testid="input-idle-remarks" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIdleDialogOpen(false)} data-testid="button-idle-cancel">Cancel</Button>
            <Button onClick={saveIdleDraft} data-testid="button-idle-save">Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Card>
        <CardHeader><CardTitle>Remarks</CardTitle></CardHeader>
        <CardContent>
          <Textarea rows={3} value={remarks} onChange={e => setRemarks(e.target.value)} data-testid="input-remarks" />
        </CardContent>
      </Card>
      </>}

      <div className="flex flex-wrap gap-2 justify-end">
        {savedId && !recordReadOnly && (
          <Button variant="outline" onClick={() => setConfirmDelete(true)} disabled={deleteMutation.isPending} data-testid="button-delete">
            <Trash2 className="w-4 h-4 mr-1" />Delete
          </Button>
        )}
        <Button variant="ghost" onClick={goBackToList} data-testid="button-cancel">Cancel</Button>
        {!recordReadOnly && <Button
          onClick={() => {
            if (!isProductionRun && burnerLit && dryerFedFrom === null) {
              setDryerTankRequired(true);
            } else if (isProductionRun && !noMainPlantOps && dryerFedFrom === null) {
              setConfirmDryerMissing(true);
            } else {
              handleSaveShiftLog();
            }
          }}
          disabled={saveMutation.isPending || Object.values(openingDipCameraBusy).some(Boolean)
            || (tankDipQueryEnabled && (bitumenDipsLoading || ldoDipsLoading))}
          data-testid="button-save"
        >
          {saveMutation.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Save className="w-4 h-4 mr-1" />}
          {canVerify && canCloseShiftLog ? "Close day" : "Save"}
        </Button>}
      </div>
      </>}
      </fieldset>
      {recordReadOnly && <Button variant="outline" onClick={goBackToList}>Close</Button>}
    </div>
      <DryerSourceFixDialog
        open={fixDialog.open}
        onOpenChange={(v) => setFixDialog(f => ({ ...f, open: v }))}
        target={fixDialog.target}
      />

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete shift log?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the shift log and all associated records. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-delete-cancel">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { setConfirmDelete(false); deleteMutation.mutate(); }}
              data-testid="button-delete-confirm"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDryerMissing} onOpenChange={setConfirmDryerMissing}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Dryer feed tank not selected</AlertDialogTitle>
            <AlertDialogDescription>
              You haven't selected which tank feeds the dryer this shift. LDO stock consumption will be recorded against LDO tank 2 (big horizontal) by default, which may produce incorrect stock balances if the dryer is actually fed from LDO tank 1 (small vertical).
              <br /><br />
              Please go back and select the correct tank, or confirm to proceed with Tank 2 as the default.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-dryer-missing-cancel">Go back and select</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => { setConfirmDryerMissing(false); handleSaveShiftLog({ effectiveDryerFedFrom: "TANK_2" }); }}
              data-testid="button-dryer-missing-confirm"
            >
              Proceed with Tank 2
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
