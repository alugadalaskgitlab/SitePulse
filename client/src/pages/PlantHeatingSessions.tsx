import { useState, useEffect, useMemo, useRef, useCallback } from "react";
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
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EditPermissionButton } from "@/components/EditPermissionButton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { ChevronLeft, ChevronDown, Plus, Save, Loader2, Trash2, Flame, FolderOpen } from "lucide-react";
import { format, parseISO, subDays } from "date-fns";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { HEATING_SESSION_TYPE_LABELS, heatingSessionTypeLabel } from "@shared/schema";
import type { BitumenHeatingSession, GeneratorLog } from "@shared/schema";
import DryerSourceFixDialog from "@/components/DryerSourceFixDialog";
import type { DryerSourceFixTarget } from "@/components/DryerSourceFixDialog";
import { getLdoVolumeAtDepth, getLdoDeadStockVolume } from "@shared/ldo-dip-chart";
import { useAuth } from "@/lib/auth-context";
import { SavedByLine } from "@/components/SavedByLine";
import { useFeatureFlags } from "@/lib/featureFlags";

type DgMode = "none" | "inline" | "link";

function emptyForm(date: string, plantName = "Main Plant") {
  return {
    id: undefined as number | undefined,
    date,
    sessionType: "NIGHT_PREHEAT",
    plantName,
    staffName: "",
    staffRole: "",
    startTime: "",
    endTime: "",
    hotOilTempStart: "",
    hotOilTempEnd: "",
    hotOilSupplyTemp: "",
    hotOilReturnTemp: "",
    bitumenTank1TempStart: "",
    bitumenTank1TempEnd: "",
    bitumenTank2TempStart: "",
    bitumenTank2TempEnd: "",
    ldoTank1OpeningMeter: "",
    ldoTank1ClosingMeter: "",
    ldoTank1OpeningDip: "",
    ldoTank1ClosingDip: "",
    ldoTank2OpeningDip: "",
    ldoTank2ClosingDip: "",
    autoFilledDipT1: false,
    autoFilledDipT1Source: "",
    autoFilledDipT2: false,
    autoFilledDipT2Source: "",
    dgMode: "inline" as DgMode,
    dgGeneratorName: "",
    dgStartTime: "",
    dgEndTime: "",
    dgOpeningHourMeter: "",
    dgClosingHourMeter: "",
    dgOpeningDiesel: "",
    dgIssuedDiesel: "",
    dgClosingDiesel: "",
    generatorLogId: null as number | null,
    linkSelection: "" as string,
    dryerFedFrom: null as "TANK_1" | "TANK_2" | null,
    remarks: "",
    isFinalized: 0,
    autoFilledOpening: false,
    autoFilledSource: "" as string,
    autoFilledDgOpening: false,
  };
}

type FormState = ReturnType<typeof emptyForm>;

export function heatingSessionMissingCloseFields(form: FormState): string[] {
  const missing: string[] = [];
  if (!form.endTime.trim()) missing.push("End time");
  const pairs: Array<[string, string, string]> = [
    [form.ldoTank1OpeningMeter, form.ldoTank1ClosingMeter, "LDO tank 1 closing meter"],
    [form.ldoTank1OpeningDip, form.ldoTank1ClosingDip, "LDO tank 1 closing dip"],
    [form.ldoTank2OpeningDip, form.ldoTank2ClosingDip, "LDO tank 2 closing dip"],
    [form.hotOilTempStart, form.hotOilTempEnd, "Hot-oil closing temperature"],
    [form.bitumenTank1TempStart, form.bitumenTank1TempEnd, "Bitumen tank 1 closing temperature"],
    [form.bitumenTank2TempStart, form.bitumenTank2TempEnd, "Bitumen tank 2 closing temperature"],
  ];
  for (const [opening, closing, label] of pairs) {
    if (opening.trim() && !closing.trim()) missing.push(label);
  }
  if (form.dgMode === "inline") {
    if (form.dgStartTime.trim() && !form.dgEndTime.trim()) missing.push("DG end time");
    if (form.dgOpeningHourMeter.trim() && !form.dgClosingHourMeter.trim()) missing.push("DG closing hour meter");
    if (form.dgOpeningDiesel.trim() && !form.dgClosingDiesel.trim()) missing.push("DG closing diesel level");
  }
  return missing;
}

function durationHrs(start: string, end: string): number | null {
  if (!start || !end) return null;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  if (isNaN(sh) || isNaN(eh)) return null;
  let mins = (eh * 60 + (em || 0)) - (sh * 60 + (sm || 0));
  if (mins < 0) mins += 24 * 60;
  return Math.round((mins / 60) * 100) / 100;
}

export default function PlantHeatingSessions() {
  const { defaultPlantName } = useFeatureFlags();
  const { toast } = useToast();
  const { featureCan } = useAuth();
  const canVerify = featureCan("hmp_rmc", "verify");
  const { appendPlantContext, getPlantBackLink } = useOrigin();
  const [, params] = useRoute("/plant/heating-sessions/:date");
  const [currentLocation, setLocation] = useLocation();
  const backLink = getPlantBackLink({ forceTab: "operations" });

  const today = format(new Date(), "yyyy-MM-dd");
  const defaultFrom = format(subDays(new Date(), 30), "yyyy-MM-dd");
  // If a /:date is in the URL we still anchor the range there but show 30 days back to today.
  const dateParam = params?.date;
  const [filterDateFrom, setFilterDateFrom] = useState(dateParam || defaultFrom);
  const [filterDateTo, setFilterDateTo] = useState(dateParam || today);
  const [filterDryerSource, setFilterDryerSource] = useState<"all" | "TANK_1" | "TANK_2">("all");

  // Task #238 — when navigated from the heating-mismatch drill-in we accept
  // `?openSession=<id>` and auto-open the edit dialog for that session once
  // the row has loaded, so the operator lands directly on the offending row.
  // currentLocation is included so this re-derives when the URL changes via
  // client-side navigation (e.g. clicking a conflict session link on this page).
  const openSessionIdFromUrl = useMemo(() => {
    if (typeof window === "undefined") return null;
    const sp = new URLSearchParams(window.location.search);
    const raw = sp.get("openSession");
    if (!raw) return null;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentLocation]);
  // When opened from a shift log's "Add/Edit Sessions" button, a returnTo URL
  // is passed so we can navigate back to that shift log after saving.
  // Only internal /plant/shift-log/... paths are accepted to prevent open-redirect.
  const returnToFromUrl = useMemo(() => {
    if (typeof window === "undefined") return null;
    const sp = new URLSearchParams(window.location.search);
    const raw = sp.get("returnTo");
    if (!raw) return null;
    // Accept only same-origin paths starting with /plant/shift-log/
    if (!raw.startsWith("/plant/shift-log/")) return null;
    return raw;
  }, []);
  // Extract the originating plant from the returnTo URL so new sessions are
  // pre-seeded with the correct plant (not always "Main Plant").
  const originPlantFromUrl = useMemo(() => {
    if (!returnToFromUrl) return null;
    try {
      const url = new URL(returnToFromUrl, window.location.origin);
      return url.searchParams.get("plant");
    } catch { return null; }
  }, [returnToFromUrl]);
  const autoOpenedRef = useRef<number | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [recordReadOnly, setRecordReadOnly] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm(today, defaultPlantName));
  const [draftRestored, setDraftRestored] = useState(false);

  // Draft recovery: save the new-session form to localStorage whenever any field
  // changes so that navigating away (e.g. to fix a shift-log mismatch) and returning
  // does not lose the operator's in-progress work.
  const setFormForDraft = useCallback((data: FormState) => {
    setForm(data);
    setDraftRestored(true);
  }, []);
  const { clearDraft: clearHeatingDraft, lastSavedAt: draftLastSavedAt, draftSavedAt: heatingDraftSavedAt } = useFormDraft<FormState>(
    "hs-draft-new",
    form,
    setFormForDraft,
    { enabled: dialogOpen && !form.id }
  );

  // Auto-dismiss the "Draft restored" banner after 8 seconds.
  useEffect(() => {
    if (!draftRestored) return;
    const t = setTimeout(() => setDraftRestored(false), 8000);
    return () => clearTimeout(t);
  }, [draftRestored]);
  const [showTemps, setShowTemps] = useState(false);

  const [dryerFixDialogOpen, setDryerFixDialogOpen] = useState(false);
  const [dryerFixTarget, setDryerFixTarget] = useState<DryerSourceFixTarget | null>(null);

  const { data: sessions, isLoading } = useQuery<Array<BitumenHeatingSession & { countsForDate?: string | null }>>({
    queryKey: ["/api/plant-module/heating-sessions", filterDateFrom, filterDateTo],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (filterDateFrom) qs.set("dateFrom", filterDateFrom);
      if (filterDateTo) qs.set("dateTo", filterDateTo);
      const res = await fetch(`/api/plant-module/heating-sessions?${qs.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });

  // Task #219 — Per-(date, plant) Boiler Meter reconciliation across heating
  // sessions, the shift log meter and the LDO Flow Meter ledger. We surface a
  // warning beside each affected day so operators know which day / plant
  // needs correction before the divergence ages into trend reports.
  type BoilerMeterReconRow = {
    date: string;
    plantName: string;
    sessionsLdoT1L: number | null;
    shiftLogT1L: number | null;
    ledgerSessionsT1L: number | null;
    ledgerShiftT1L: number | null;
    reconciliation: {
      thresholdL: number;
      sessionsVsShiftL: number | null;
      sessionsVsLedgerL: number | null;
      shiftVsLedgerL: number | null;
      anyMismatch: boolean;
      mismatches: Array<{ kind: "sessions_vs_shift" | "sessions_vs_ledger" | "shift_vs_ledger"; deltaL: number }>;
    };
  };
  const { data: reconciliationRows } = useQuery<BoilerMeterReconRow[]>({
    queryKey: ["/api/plant-module/heating-sessions/reconciliation", filterDateFrom, filterDateTo],
    queryFn: async () => {
      const qs = new URLSearchParams();
      qs.set("dateFrom", filterDateFrom);
      qs.set("dateTo", filterDateTo);
      const res = await fetch(`/api/plant-module/heating-sessions/reconciliation?${qs.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    enabled: !!filterDateFrom && !!filterDateTo,
  });
  const reconByDate = useMemo(() => {
    const map = new Map<string, BoilerMeterReconRow[]>();
    for (const r of reconciliationRows || []) {
      if (!r.reconciliation.anyMismatch) continue;
      const arr = map.get(r.date) || [];
      arr.push(r);
      map.set(r.date, arr);
    }
    return map;
  }, [reconciliationRows]);

  // Task #300 — Dryer-source mismatch audit: cross-reference shift logs and
  // heating sessions so mismatches are flagged inline on session rows.
  type DryerMismatchRow = {
    date: string;
    plantName: string;
    shiftLogId: number | null;
    shiftLogValue: "TANK_1" | "TANK_2" | null;
    conflictingSessions: Array<{ id: number; dryerFedFrom: "TANK_1" | "TANK_2"; sessionType: string; startTime: string | null }>;
    intraSessionConflicts: Array<{ id: number; dryerFedFrom: "TANK_1" | "TANK_2"; sessionType: string; startTime: string | null }>;
    hasIntraSessionConflict: boolean;
    hasMismatch: boolean;
  };
  const { data: dryerMismatchRows } = useQuery<DryerMismatchRow[]>({
    queryKey: ["/api/plant-module/heating-sessions/dryer-source-mismatches", filterDateFrom, filterDateTo],
    enabled: !!filterDateFrom && !!filterDateTo,
    queryFn: async () => {
      const qs = new URLSearchParams({ dateFrom: filterDateFrom, dateTo: filterDateTo });
      const res = await fetch(`/api/plant-module/heating-sessions/dryer-source-mismatches?${qs.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
  });
  // Set of session IDs that disagree with their date's shift log.
  const shiftLogConflictIds = useMemo(() => {
    const set = new Set<number>();
    for (const r of dryerMismatchRows || []) {
      if (!r.hasMismatch) continue;
      for (const s of r.conflictingSessions) set.add(s.id);
    }
    return set;
  }, [dryerMismatchRows]);
  // Set of session IDs that are in intra-session conflict (sessions on the
  // same date disagree with each other). A session may appear in both sets.
  const intraSessionConflictIds = useMemo(() => {
    const set = new Set<number>();
    for (const r of dryerMismatchRows || []) {
      if (!r.hasMismatch) continue;
      for (const s of (r.intraSessionConflicts || [])) set.add(s.id);
    }
    return set;
  }, [dryerMismatchRows]);
  // Combined set for backward-compat (any kind of dryer-source conflict).
  const conflictingSessionIds = useMemo(() => {
    const set = new Set<number>([...shiftLogConflictIds, ...intraSessionConflictIds]);
    return set;
  }, [shiftLogConflictIds, intraSessionConflictIds]);
  // Per-date list of mismatching rows (one entry per plant) for header badges.
  const dryerMismatchByDate = useMemo(() => {
    const map = new Map<string, DryerMismatchRow[]>();
    for (const r of dryerMismatchRows || []) {
      if (!r.hasMismatch) continue;
      const arr = map.get(r.date) || [];
      arr.push(r);
      map.set(r.date, arr);
    }
    return map;
  }, [dryerMismatchRows]);
  // Per-(date||plantName) lookup for individual session tooltip details.
  const dryerMismatchByKey = useMemo(() => {
    const map = new Map<string, DryerMismatchRow>();
    for (const r of dryerMismatchRows || []) {
      if (r.hasMismatch) map.set(`${r.date}||${r.plantName}`, r);
    }
    return map;
  }, [dryerMismatchRows]);

  // Generator master entries (id + name) — sourced from Equipment Master so the
  // names line up with Equipment Usage / reports.
  const { data: generatorMasters } = useQuery<{ id: number | null; name: string }[]>({
    queryKey: ["/api/plant-module/generators"],
  });

  // Unified DG-candidate feed: merges generator_logs with Equipment Usage
  // DG entries for the same date/plant so the "Link Existing DG" dropdown
  // shows runs the operator already captured via either flow.
  type DgCandidate = {
    source: "generator_log" | "equipment_usage";
    id: number | null;
    equipmentUsageId: number | null;
    date: string;
    plantName: string;
    generatorName: string;
    startTime: string | null;
    endTime: string | null;
    hoursRun: number | null;
    dieselConsumed: number | null;
    sourceHeatingSessionId: number | null;
  };
  const { data: dgCandidates } = useQuery<DgCandidate[]>({
    queryKey: ["/api/plant-module/generator-candidates", { date: form.date, plant: form.plantName }],
    enabled: dialogOpen && !!form.date && !!form.plantName,
    queryFn: async () => {
      const res = await fetch(
        `/api/plant-module/generator-candidates?date=${encodeURIComponent(form.date)}&plant=${encodeURIComponent(form.plantName)}`,
        { credentials: "include" }
      );
      if (!res.ok) throw new Error("Failed to fetch DG candidates");
      return res.json();
    },
  });

  // For the dropdown: show every equipment_usage candidate (they aren't
  // tied to sessions yet), plus generator_logs that aren't already linked
  // to a *different* heating session. Inline logs from earlier sessions
  // on the same date are still selectable so the operator can re-attach
  // a stray DG run.
  const generatorOptionsForDate = useMemo(
    () => (dgCandidates || []).filter(g =>
      g.source === "equipment_usage" ||
      g.sourceHeatingSessionId == null ||
      g.sourceHeatingSessionId === form.id
    ),
    [dgCandidates, form.id]
  );
  const optionKey = (c: DgCandidate) =>
    c.source === "generator_log" ? `gl-${c.id}` : `eu-${c.equipmentUsageId}`;

  // Resolve the equipment id behind the chosen DG name so we can query its
  // last diesel-tank balance — same data the Equipment Usage form uses.
  const selectedGeneratorEquipmentId = useMemo(() => {
    if (form.dgMode !== "inline") return null;
    const match = (generatorMasters || []).find(g => g.name === form.dgGeneratorName);
    return match?.id ?? null;
  }, [generatorMasters, form.dgGeneratorName, form.dgMode]);

  const { data: dgPrevBalance } = useQuery<{ previousBalance: number; previousClosingReading: number }>({
    queryKey: ["/api/plant-module/equipment-usage/previous-balance", selectedGeneratorEquipmentId],
    enabled: selectedGeneratorEquipmentId != null,
    queryFn: async () => {
      const res = await fetch(`/api/plant-module/equipment-usage/previous-balance/${selectedGeneratorEquipmentId}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch DG tank balance");
      return res.json();
    },
  });

  // Auto-fill DG "HSD Opening (L)" from the previous tank balance whenever the
  // operator picks a generator on a NEW session and the field is still blank
  // (or still holds an unedited auto-filled value). Editing an existing
  // session never overwrites the saved opening.
  const autoFilledDgOpeningRef = useRef<string | null>(null);
  useEffect(() => {
    if (!dialogOpen || form.id) return;
    if (form.dgMode !== "inline") return;
    // If the operator switches to an unmapped generator (no equipment id) or
    // away from inline mode, clear any stale auto-filled opening so the form
    // doesn't carry a balance that belongs to a different DG. Manual edits
    // are preserved.
    if (selectedGeneratorEquipmentId == null) {
      setForm(prev => {
        if (!prev.autoFilledDgOpening) return prev;
        autoFilledDgOpeningRef.current = null;
        return { ...prev, dgOpeningDiesel: "", autoFilledDgOpening: false };
      });
      return;
    }
    if (!dgPrevBalance || typeof dgPrevBalance.previousBalance !== "number") return;
    const next = dgPrevBalance.previousBalance.toFixed(2);
    setForm(prev => {
      if (prev.dgOpeningDiesel && prev.dgOpeningDiesel !== autoFilledDgOpeningRef.current) {
        return prev;
      }
      if (prev.dgOpeningDiesel === next && prev.autoFilledDgOpening) return prev;
      autoFilledDgOpeningRef.current = next;
      return { ...prev, dgOpeningDiesel: next, autoFilledDgOpening: true };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, form.id, form.dgMode, selectedGeneratorEquipmentId, dgPrevBalance?.previousBalance]);

  const setField = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm(prev => ({ ...prev, [k]: v }));
  };

  // Tracks the last dryer-source value auto-filled from the shift log so we
  // don't overwrite a manual operator selection on date/plant change.
  const autoFilledDryerRef = useRef<"TANK_1" | "TANK_2" | null>(null);

  // Auto-populate dryerFedFrom from the matching shift log when the dialog
  // opens for a NEW session. Re-runs when date or plantName change so the
  // displayed value tracks the operator's selection in real-time.
  useEffect(() => {
    if (!dialogOpen || form.id) return;
    const ctrl = new AbortController();
    fetch(
      `/api/plant-module/shift-logs/by-date/${encodeURIComponent(form.date)}?plant=${encodeURIComponent(form.plantName)}`,
      { credentials: "include", signal: ctrl.signal }
    )
      .then(r => r.ok ? r.json() : null)
      .then((log: any) => {
        if (ctrl.signal.aborted) return;
        // Use shift-log value when valid, otherwise fall back to TANK_2
        // so new sessions always have an explicit tank value.
        const src: "TANK_1" | "TANK_2" =
          (log?.dryerFedFrom === "TANK_1" || log?.dryerFedFrom === "TANK_2")
            ? log.dryerFedFrom
            : "TANK_2";
        setForm(prev => {
          // Don't overwrite a manual operator pick.
          if (prev.dryerFedFrom !== null && prev.dryerFedFrom !== autoFilledDryerRef.current) return prev;
          autoFilledDryerRef.current = src;
          return { ...prev, dryerFedFrom: src };
        });
      })
      .catch(() => {});
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, form.id, form.date, form.plantName]);

  // Auto-fill Tank-1 opening meter when opening a NEW form. Re-runs when
  // startTime changes so the cutoff matches the actual heating start.
  const autoFilledOpeningRef = useRef<string | null>(null);
  const fetchSeqRef = useRef(0);
  useEffect(() => {
    if (!dialogOpen || form.id) return;
    const isEmpty = !form.ldoTank1OpeningMeter;
    const isAutoFilled = form.ldoTank1OpeningMeter && form.ldoTank1OpeningMeter === autoFilledOpeningRef.current;
    if (!isEmpty && !isAutoFilled) return;
    const before = form.startTime ? `${form.date}T${form.startTime}` : `${form.date}T23:59`;
    const seq = ++fetchSeqRef.current;
    fetch(`/api/plant-module/ldo-meter/last?tank=1&before=${encodeURIComponent(before)}&plant=${encodeURIComponent(form.plantName)}`, { credentials: "include" })
      .then(r => r.ok ? r.json() : null)
      .then((data: any) => {
        if (seq !== fetchSeqRef.current) return;
        if (data && typeof data.value === "number") {
          const next = String(data.value);
          setForm(prev => {
            if (prev.ldoTank1OpeningMeter && prev.ldoTank1OpeningMeter !== autoFilledOpeningRef.current) return prev;
            autoFilledOpeningRef.current = next;
            return {
              ...prev,
              ldoTank1OpeningMeter: next,
              autoFilledOpening: true,
              autoFilledSource: data.source,
            };
          });
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, form.id, form.date, form.startTime, form.plantName]);

  // Auto-fill Tank-1 and Tank-2 opening dip from the previous session's closing dip.
  const autoFilledDipT1Ref = useRef<string | null>(null);
  const autoFilledDipT2Ref = useRef<string | null>(null);
  const dipSeqRef = useRef(0);
  useEffect(() => {
    if (!dialogOpen || form.id) return;
    const seq = ++dipSeqRef.current;
    fetch(`/api/plant-module/heating-sessions?plant=${encodeURIComponent(form.plantName)}&limit=50`, { credentials: "include" })
      .then(r => r.ok ? r.json() : null)
      .then((data: any[]) => {
        if (seq !== dipSeqRef.current || !Array.isArray(data)) return;
        const past = data
          .filter((s: any) => s.date < form.date || (s.date === form.date && (!form.startTime || (s.endTime && s.endTime < form.startTime))))
          .sort((a: any, b: any) => b.date.localeCompare(a.date) || (b.endTime || "").localeCompare(a.endTime || ""));
        const last = past[0];
        if (!last) return;
        if (last.ldoTank1ClosingDip != null) {
          const next = String(last.ldoTank1ClosingDip);
          setForm(prev => {
            if (prev.ldoTank1OpeningDip && prev.ldoTank1OpeningDip !== autoFilledDipT1Ref.current) return prev;
            autoFilledDipT1Ref.current = next;
            return { ...prev, ldoTank1OpeningDip: next, autoFilledDipT1: true, autoFilledDipT1Source: `${last.date} closing dip` };
          });
        }
        if (last.ldoTank2ClosingDip != null) {
          const next = String(last.ldoTank2ClosingDip);
          setForm(prev => {
            if (prev.ldoTank2OpeningDip && prev.ldoTank2OpeningDip !== autoFilledDipT2Ref.current) return prev;
            autoFilledDipT2Ref.current = next;
            return { ...prev, ldoTank2OpeningDip: next, autoFilledDipT2: true, autoFilledDipT2Source: `${last.date} closing dip` };
          });
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogOpen, form.id, form.date, form.startTime, form.plantName]);

  const numOrNull = (s: string) => s.trim() === "" ? null : parseFloat(s);

  const dur = durationHrs(form.startTime, form.endTime);
  const ldoConsumed = (() => {
    const t1Open = numOrNull(form.ldoTank1OpeningDip);
    const t1Close = numOrNull(form.ldoTank1ClosingDip);
    const t2Open = numOrNull(form.ldoTank2OpeningDip);
    const t2Close = numOrNull(form.ldoTank2ClosingDip);
    const hasT1 = t1Open != null && t1Close != null;
    const hasT2 = t2Open != null && t2Close != null;
    if (hasT1 || hasT2) {
      const tankLitres = (tank: 1 | 2, opening: number | null, closing: number | null) => {
        if (opening == null || closing == null) return 0;
        const openL = getLdoVolumeAtDepth(tank, opening);
        const closeL = getLdoVolumeAtDepth(tank, closing);
        return openL == null || closeL == null ? 0 : openL - closeL;
      };
      return Math.max(0, tankLitres(1, t1Open, t1Close) + tankLitres(2, t2Open, t2Close));
    }
    const meterOpen = numOrNull(form.ldoTank1OpeningMeter);
    const meterClose = numOrNull(form.ldoTank1ClosingMeter);
    return meterOpen == null || meterClose == null ? null : Math.max(0, meterClose - meterOpen);
  })();
  const ldoLPerHr = (ldoConsumed != null && dur && dur > 0) ? ldoConsumed / dur : null;

  const dgDurFromTime = durationHrs(form.dgStartTime, form.dgEndTime);
  const dgDurFromMeter = (() => {
    const o = parseFloat(form.dgOpeningHourMeter), c = parseFloat(form.dgClosingHourMeter);
    if (isNaN(o) || isNaN(c)) return null;
    return Math.max(0, Math.round((c - o) * 100) / 100);
  })();
  // Prefer hour-meter reading if both provided; fall back to clock time.
  const dgHoursUsed = dgDurFromMeter ?? dgDurFromTime;
  const dgConsumed = (() => {
    const o = parseFloat(form.dgOpeningDiesel), c = parseFloat(form.dgClosingDiesel), iss = parseFloat(form.dgIssuedDiesel) || 0;
    if (isNaN(o) || isNaN(c)) return null;
    return Math.max(0, o + iss - c);
  })();
  const dgLPerHr = (dgConsumed != null && dgHoursUsed && dgHoursUsed > 0) ? dgConsumed / dgHoursUsed : null;

  const buildPayload = (overrideGeneratorLogId?: number | null) => {
    const ldoOpen = numOrNull(form.ldoTank1OpeningMeter);
    const ldoClose = numOrNull(form.ldoTank1ClosingMeter);
    if (ldoOpen != null && ldoClose != null && ldoClose < ldoOpen) {
      throw new Error("Closing meter must be ≥ opening meter");
    }
    const dgOpenHM = numOrNull(form.dgOpeningHourMeter);
    const dgCloseHM = numOrNull(form.dgClosingHourMeter);
    if (form.dgMode === "inline" && dgOpenHM != null && dgCloseHM != null && dgCloseHM < dgOpenHM) {
      throw new Error("DG closing hour-meter must be ≥ opening hour-meter");
    }
    const payload: Record<string, unknown> = {
      date: form.date,
      sessionType: form.sessionType,
      plantName: form.plantName,
      staffName: form.staffName || null,
      staffRole: form.staffRole || null,
      startTime: form.startTime || null,
      endTime: form.endTime || null,
      hotOilTempStart: numOrNull(form.hotOilTempStart),
      hotOilTempEnd: numOrNull(form.hotOilTempEnd),
      hotOilSupplyTemp: numOrNull(form.hotOilSupplyTemp),
      hotOilReturnTemp: numOrNull(form.hotOilReturnTemp),
      bitumenTank1TempStart: numOrNull(form.bitumenTank1TempStart),
      bitumenTank1TempEnd: numOrNull(form.bitumenTank1TempEnd),
      bitumenTank2TempStart: numOrNull(form.bitumenTank2TempStart),
      bitumenTank2TempEnd: numOrNull(form.bitumenTank2TempEnd),
      ldoTank1OpeningMeter: ldoOpen,
      ldoTank1ClosingMeter: ldoClose,
      ldoTank1OpeningDip: numOrNull(form.ldoTank1OpeningDip),
      ldoTank1ClosingDip: numOrNull(form.ldoTank1ClosingDip),
      ldoTank2OpeningDip: numOrNull(form.ldoTank2OpeningDip),
      ldoTank2ClosingDip: numOrNull(form.ldoTank2ClosingDip),
      dgMode: form.dgMode,
      dgGeneratorName: form.dgMode === "inline" ? form.dgGeneratorName : null,
      dgStartTime: form.dgMode === "inline" ? (form.dgStartTime || null) : null,
      dgEndTime: form.dgMode === "inline" ? (form.dgEndTime || null) : null,
      dgOpeningHourMeter: form.dgMode === "inline" ? dgOpenHM : null,
      dgClosingHourMeter: form.dgMode === "inline" ? dgCloseHM : null,
      dgOpeningDiesel: form.dgMode === "inline" ? numOrNull(form.dgOpeningDiesel) : null,
      dgIssuedDiesel: form.dgMode === "inline" ? numOrNull(form.dgIssuedDiesel) : null,
      dgClosingDiesel: form.dgMode === "inline" ? numOrNull(form.dgClosingDiesel) : null,
      generatorLogId: form.dgMode === "link"
        ? (overrideGeneratorLogId !== undefined ? overrideGeneratorLogId : form.generatorLogId)
        : null,
      dryerFedFrom: form.dryerFedFrom ?? "TANK_2",
      remarks: form.remarks || null,
      editedBy: "operator",
    };
    if (form.id) payload.id = form.id;
    return payload;
  };

  // Save = save + finalize + close dialog (returns to list).
  const saveMutation = useMutation({
    mutationFn: async () => {
      // If the operator picked an Equipment Usage DG row in "link" mode,
      // materialize it into generator_logs first so the heating-session
      // FK (generator_log_id) has a real row to reference.
      let mirroredId: number | undefined;
      if (form.dgMode === "link" && form.linkSelection?.startsWith("eu-")) {
        const eqUsageId = parseInt(form.linkSelection.slice(3));
        const mirrorRes = await fetch("/api/plant-module/generator-logs/from-equipment-usage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ equipmentUsageId: eqUsageId }),
          credentials: "include",
        });
        if (!mirrorRes.ok) {
          let body: any = {};
          try { body = await mirrorRes.json(); } catch {}
          throw new Error(body?.message || "Failed to mirror equipment usage DG into generator logs");
        }
        const mirrored = await mirrorRes.json();
        mirroredId = mirrored.id;
      }
      const payload = buildPayload(mirroredId);
      const url = form.id ? `/api/plant-module/heating-sessions/${form.id}` : "/api/plant-module/heating-sessions";
      const method = form.id ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "include",
      });
      if (!res.ok) {
        let body: any = {};
        try { body = await res.json(); } catch {}
        const msg = body?.message
          || (body?.error === "forbidden" ? "You don't have permission to edit heating sessions." : null)
          || res.statusText;
        throw new Error(msg);
      }
      const saved: BitumenHeatingSession = await res.json();
      // Verify users close only complete sessions; partial readings stay saved as drafts.
      let finalized = Number(saved.isFinalized) === 1;
      const missingCloseFields = heatingSessionMissingCloseFields(form);
      if (!finalized && canVerify && missingCloseFields.length === 0) {
        try {
          await apiRequest("POST", `/api/plant-module/heating-sessions/${saved.id}/finalize`, { finalizedBy: "operator" });
          finalized = true;
        } catch {
          // Don't block the close — the saved session remains pending verification.
        }
      }
      return { ...saved, isFinalized: finalized ? 1 : 0 };
    },
    onSuccess: (saved) => {
      clearHeatingDraft();
      setDraftRestored(false);
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/heating-sessions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/heating-sessions/dryer-source-mismatches"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/generator-logs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/daily-reports"] });
      toast({
        title: Number(saved.isFinalized) === 1
          ? "Heating session saved"
          : heatingSessionMissingCloseFields(form).length > 0
            ? "Saved. Enter closing readings later."
          : "Heating session saved — pending verification",
      });
      setDialogOpen(false);
    },
    onError: (err: any) => {
      toast({ title: "Save failed", description: err.message, variant: "destructive" });
    },
  });

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("DELETE", `/api/plant-module/heating-sessions/${id}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/heating-sessions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/heating-sessions/dryer-source-mismatches"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/generator-logs"] });
      toast({ title: "Heating session deleted" });
      setDialogOpen(false);
    },
    onError: (err: any) => {
      if (err?.message === "Cancelled") return;
      toast({ title: "Delete failed", description: err.message, variant: "destructive" });
    },
  });

  // Task #332 — Bulk-align dryerFedFrom on conflicting sessions in one click.
  const alignMutation = useMutation({
    mutationFn: async ({ sessionIds, targetValue }: { sessionIds: number[]; targetValue: "TANK_1" | "TANK_2" }) => {
      const res = await apiRequest("PATCH", "/api/plant-module/heating-sessions/align-dryer-source", { sessionIds, targetValue });
      return res.json() as Promise<{ updatedCount: number }>;
    },
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/heating-sessions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/heating-sessions/dryer-source-mismatches"] });
      const label = variables.targetValue === "TANK_1" ? "LDO tank 1 (small vertical)" : "LDO tank 2 (big horizontal)";
      toast({ title: `${data.updatedCount} session${data.updatedCount !== 1 ? "s" : ""} aligned to ${label}` });
    },
    onError: (err: any) => {
      toast({ title: "Align failed", description: err.message, variant: "destructive" });
    },
  });

  // Task #353 — Fix shift log to match sessions (bidirectional quick-fix).

  const openNew = () => {
    // When arriving from a shift log (returnToFromUrl is set), seed the new session
    // with the originating date and plant so it is immediately attributed to the
    // right production day. Direct access keeps the original today/Main Plant defaults.
    const seedDate = returnToFromUrl ? (dateParam || today) : today;
    const seedPlant = (returnToFromUrl && originPlantFromUrl) ? originPlantFromUrl : defaultPlantName;
    setForm(emptyForm(seedDate, seedPlant));
    setRecordReadOnly(false);
    setDialogOpen(true);
  };

  const openNewForDate = (date: string) => {
    const seedPlant = (returnToFromUrl && originPlantFromUrl) ? originPlantFromUrl : defaultPlantName;
    setForm(emptyForm(date, seedPlant));
    setRecordReadOnly(false);
    setDialogOpen(true);
  };

  const openEdit = (s: BitumenHeatingSession, editable = false) => {
    setRecordReadOnly(!editable);
    setForm({
      id: s.id,
      date: s.date,
      sessionType: s.sessionType,
      plantName: s.plantName,
      staffName: s.staffName || "",
      staffRole: s.staffRole || "",
      startTime: s.startTime || "",
      endTime: s.endTime || "",
      hotOilTempStart: s.hotOilTempStart?.toString() || "",
      hotOilTempEnd: s.hotOilTempEnd?.toString() || "",
      hotOilSupplyTemp: s.hotOilSupplyTemp?.toString() || "",
      hotOilReturnTemp: s.hotOilReturnTemp?.toString() || "",
      bitumenTank1TempStart: s.bitumenTank1TempStart?.toString() || "",
      bitumenTank1TempEnd: s.bitumenTank1TempEnd?.toString() || "",
      bitumenTank2TempStart: s.bitumenTank2TempStart?.toString() || "",
      bitumenTank2TempEnd: s.bitumenTank2TempEnd?.toString() || "",
      ldoTank1OpeningMeter: s.ldoTank1OpeningMeter?.toString() || "",
      ldoTank1ClosingMeter: s.ldoTank1ClosingMeter?.toString() || "",
      ldoTank1OpeningDip: s.ldoTank1OpeningDip?.toString() || "",
      ldoTank1ClosingDip: s.ldoTank1ClosingDip?.toString() || "",
      ldoTank2OpeningDip: s.ldoTank2OpeningDip?.toString() || "",
      ldoTank2ClosingDip: s.ldoTank2ClosingDip?.toString() || "",
      autoFilledDipT1: false,
      autoFilledDipT1Source: "",
      autoFilledDipT2: false,
      autoFilledDipT2Source: "",
      dgMode: (s.dgMode as DgMode) || "none",
      dgGeneratorName: s.dgGeneratorName || "",
      dgStartTime: s.dgStartTime || "",
      dgEndTime: s.dgEndTime || "",
      dgOpeningHourMeter: s.dgOpeningHourMeter?.toString() || "",
      dgClosingHourMeter: s.dgClosingHourMeter?.toString() || "",
      dgOpeningDiesel: s.dgOpeningDiesel?.toString() || "",
      dgIssuedDiesel: s.dgIssuedDiesel?.toString() || "",
      dgClosingDiesel: s.dgClosingDiesel?.toString() || "",
      generatorLogId: s.generatorLogId,
      linkSelection: s.generatorLogId ? `gl-${s.generatorLogId}` : "",
      dryerFedFrom: (s.dryerFedFrom as "TANK_1" | "TANK_2" | null) || null,
      remarks: s.remarks || "",
      isFinalized: s.isFinalized,
      autoFilledOpening: false,
      autoFilledSource: "",
      autoFilledDgOpening: false,
    });
    setDialogOpen(true);
  };


  // Group sessions by date for the list.
  const grouped = useMemo(() => {
    const list = (sessions || [])
      .filter(s => filterDryerSource === "all" || s.dryerFedFrom === filterDryerSource)
      .slice()
      .sort((a, b) =>
        (b.countsForDate || b.date).localeCompare(a.countsForDate || a.date) ||
        (a.startTime || "").localeCompare(b.startTime || "")
      );
    const out: Record<string, BitumenHeatingSession[]> = {};
    for (const s of list) {
      const displayDate = s.countsForDate || s.date;
      (out[displayDate] = out[displayDate] || []).push(s);
    }
    return out;
  }, [sessions, filterDryerSource]);
  const groupedDates = Object.keys(grouped);

  // Collapsible date groups: most recent date starts expanded on first load.
  // Previously-open groups are restored from sessionStorage on return visits.
  const SESSION_STORAGE_KEY = `open-date-groups:${currentLocation.split("?")[0]}`;
  const [openDateGroups, setOpenDateGroups] = useState<Set<string>>(new Set());
  const initialOpenSetRef = useRef(false);
  useEffect(() => {
    if (initialOpenSetRef.current || groupedDates.length === 0) return;
    initialOpenSetRef.current = true;
    try {
      const stored = sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (stored !== null) {
        const parsed: string[] = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          // Keep only dates that still exist in the current grouped list.
          // An empty result (user had all groups closed) is valid — apply it.
          const valid = parsed.filter(d => grouped[d]);
          setOpenDateGroups(new Set(valid));
          return;
        }
      }
    } catch {
      // ignore malformed sessionStorage value
    }
    // Fallback only when no stored state exists (first visit or parse error)
    setOpenDateGroups(new Set([groupedDates[0]]));
  }, [groupedDates]);

  const toggleDateGroup = (date: string) => {
    setOpenDateGroups(prev => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      try {
        sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify([...next]));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Task #238 — auto-open the requested session once it loads. The ref tracks
  // the last session ID that was auto-opened so re-clicking a different conflict
  // link (which changes openSessionIdFromUrl) correctly re-triggers the open,
  // while refetches of the same sessions data do not produce duplicate opens.
  useEffect(() => {
    if (openSessionIdFromUrl == null) return;
    if (autoOpenedRef.current === openSessionIdFromUrl) return;
    if (!sessions) return;
    const target = sessions.find(s => s.id === openSessionIdFromUrl);
    if (!target) return;
    autoOpenedRef.current = openSessionIdFromUrl;
    openEdit(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, openSessionIdFromUrl]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          {returnToFromUrl ? (
            <Link href={returnToFromUrl}>
              <Button variant="ghost" size="sm" className="gap-1 pl-1" data-testid="button-back-to-shift-log">
                <ChevronLeft className="w-5 h-5" />
                Back to Shift Log{dateParam ? ` — ${format(parseISO(dateParam), "d MMM yyyy")}` : ""}
              </Button>
            </Link>
          ) : (
            <Link href={backLink}>
              <Button variant="ghost" size="icon" data-testid="button-back"><ChevronLeft className="w-5 h-5" /></Button>
            </Link>
          )}
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2"><Flame className="w-6 h-6 text-orange-600" />Bitumen Heating Sessions</h1>
            <p className="text-sm text-muted-foreground">Per-session boiler runs — night pre-heating + day-time maintenance</p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1">
            <Label className="text-sm whitespace-nowrap">From</Label>
            <Input type="date" value={filterDateFrom} onChange={e => setFilterDateFrom(e.target.value)} className="w-40" data-testid="input-filter-date-from" />
          </div>
          <div className="flex items-center gap-1">
            <Label className="text-sm whitespace-nowrap">To</Label>
            <Input type="date" value={filterDateTo} onChange={e => setFilterDateTo(e.target.value)} className="w-40" data-testid="input-filter-date-to" />
          </div>
          <Select value={filterDryerSource} onValueChange={v => setFilterDryerSource(v as "all" | "TANK_1" | "TANK_2")}>
            <SelectTrigger className="w-36 h-9 text-sm" data-testid="select-dryer-filter">
              <SelectValue placeholder="Dryer fed from" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All tanks</SelectItem>
              <SelectItem value="TANK_1">LDO tank 1 (small vertical)</SelectItem>
              <SelectItem value="TANK_2">LDO tank 2 (big horizontal)</SelectItem>
            </SelectContent>
          </Select>
          <Link href={appendPlantContext("/plant/heating-trends", { forceTab: "operations" })}>
            <Button variant="outline" data-testid="button-view-trends">View trends</Button>
          </Link>
          <Button onClick={openNew} data-testid="button-new-session"><Plus className="w-4 h-4 mr-1" />New Session</Button>
        </div>
      </div>

      <Card>
        <CardHeader><CardTitle>Sessions {filterDateFrom} → {filterDateTo}</CardTitle></CardHeader>
        <CardContent>
          {(() => {
            const groupedDateSet = new Set(groupedDates);
            const reconOnlyDates = Array.from(reconByDate.keys())
              .filter(d => !groupedDateSet.has(d))
              .sort()
              .reverse();
            return reconOnlyDates.length > 0 ? (
              <div className="mb-4 space-y-3" data-testid="section-recon-only-dates">
                {reconOnlyDates.map(date => (
                  <div key={`recon-only-${date}`}>
                    <div className="sticky top-14 z-10 bg-background border-b pb-2 mb-3 pt-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-semibold text-lg">{format(parseISO(date), "EEEE, dd MMM yyyy")}</h3>
                        <span className="text-sm font-medium text-foreground/60">(no sessions logged)</span>
                      {(reconByDate.get(date) || []).map(rec => (
                        <Link
                          key={rec.plantName}
                          href={appendPlantContext(`/plant/ldo-mismatch/${date}?plant=${encodeURIComponent(rec.plantName)}`, { forceTab: "operations" })}
                        >
                          <Badge
                            variant="destructive"
                            className="text-[12px] cursor-pointer"
                            data-testid={`badge-recon-mismatch-${date}-${rec.plantName.replace(/\s+/g, "_")}`}
                          >
                            ⚠ {rec.plantName} Boiler Meter mismatch ({rec.reconciliation.mismatches.length}) →
                          </Badge>
                        </Link>
                      ))}
                      </div>
                    </div>
                    {(reconByDate.get(date) || []).map(rec => (
                      <div
                        key={`detail-${date}-${rec.plantName}`}
                        className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm space-y-0.5 mb-2"
                        data-testid={`panel-recon-${date}-${rec.plantName.replace(/\s+/g, "_")}`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="font-semibold text-destructive">
                            {rec.plantName} — The boiler fuel meter totals don't agree (difference exceeds {rec.reconciliation.thresholdL} L)
                          </div>
                          <Link href={appendPlantContext(`/plant/ldo-mismatch/${date}?plant=${encodeURIComponent(rec.plantName)}`, { forceTab: "operations" })}>
                            <Button variant="destructive" size="sm" className="h-6 text-[12px] px-2" data-testid={`button-review-ldo-mismatch-${date}-${rec.plantName.replace(/\s+/g, "_")}`}>
                              Review →
                            </Button>
                          </Link>
                        </div>
                        <p className="text-muted-foreground italic mb-1">
                          This usually happens when a heating session was deleted or edited after the shift log was saved, or when a meter reading was entered incorrectly. Open the reconciliation report to see the detail and correct whichever record is wrong.
                        </p>
                        <ul className="list-disc list-inside">
                          {rec.reconciliation.mismatches.map(m => {
                            const sign = m.deltaL > 0 ? "+" : "";
                            const fmt = (n: number | null) => n == null ? "—" : n.toFixed(1);
                            const label =
                              m.kind === "sessions_vs_shift"
                                ? `Session meter total (${fmt(rec.sessionsLdoT1L)} L) doesn't match shift log meter (${fmt(rec.shiftLogT1L)} L)`
                                : m.kind === "sessions_vs_ledger"
                                ? `Session meter total (${fmt(rec.sessionsLdoT1L)} L) doesn't match LDO flow ledger (${fmt(rec.ledgerSessionsT1L)} L)`
                                : `Shift log meter (${fmt(rec.shiftLogT1L)} L) doesn't match LDO flow ledger (${fmt(rec.ledgerShiftT1L)} L)`;
                            return (
                              <li key={m.kind} data-testid={`text-recon-mismatch-${date}-${m.kind}`}>
                                {label} — difference: {sign}{m.deltaL} L
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ) : null;
          })()}
          {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> :
            groupedDates.length === 0 ? <p className="text-sm text-muted-foreground">{filterDryerSource !== "all" ? `No heating sessions fed from ${filterDryerSource === "TANK_1" ? "LDO tank 1 (small vertical)" : "LDO tank 2 (big horizontal)"} in this date range.` : "No heating sessions in this date range."}</p> :
            <div className="space-y-1">
              {groupedDates.map(date => {
                const isOpen = openDateGroups.has(date);
                const dateSessions = grouped[date];
                const totalLdo = dateSessions.reduce((sum, s) => sum + (s.ldoTank1Consumed ?? 0), 0);
                const reconMismatches = reconByDate.get(date) || [];
                const dryerMismatches = dryerMismatchByDate.get(date) || [];
                return (
                <div key={date}>
                  {/* Collapsible date header */}
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    className="sticky top-14 z-10 bg-background w-full flex items-center gap-2 flex-wrap border-b py-2 pt-1 text-left hover:bg-muted/30 transition-colors"
                    onClick={() => toggleDateGroup(date)}
                    data-testid={`button-toggle-date-${date}`}
                  >
                    <ChevronDown
                      className="w-4 h-4 flex-shrink-0 text-muted-foreground transition-transform duration-200"
                      style={{ transform: isOpen ? "rotate(0deg)" : "rotate(-90deg)" }}
                    />
                    <h3 className="font-semibold text-lg">{format(parseISO(date), "EEEE, dd MMM yyyy")}</h3>
                    <Badge variant="secondary" className="text-sm">
                      {dateSessions.length} session{dateSessions.length !== 1 ? "s" : ""}
                    </Badge>
                    {totalLdo > 0 && (
                      <span className="text-sm text-muted-foreground">LDO: {totalLdo.toFixed(1)} L</span>
                    )}
                    {reconMismatches.length > 0 && (
                      <Badge
                        variant="destructive"
                        className="text-[12px]"
                        title={reconMismatches.map(r => `${r.plantName}: ${r.reconciliation.mismatches.length} mismatch${r.reconciliation.mismatches.length !== 1 ? "es" : ""}`).join(" • ")}
                      >
                        ⚠ Boiler meter mismatch{reconMismatches.length > 1 ? ` (${reconMismatches.length} plants)` : ""}
                      </Badge>
                    )}
                    {dryerMismatches.length > 0 && (
                      <Badge
                        variant="outline"
                        className="text-[12px] border-orange-400 text-orange-700 dark:text-orange-400"
                        title={dryerMismatches.map(d => `${d.plantName}: ${d.conflictingSessions.length + (d.intraSessionConflicts?.length || 0)} session${d.conflictingSessions.length + (d.intraSessionConflicts?.length || 0) !== 1 ? "s" : ""} in conflict`).join(" • ")}
                      >
                        ⚠ Dryer conflict{dryerMismatches.length > 1 ? ` (${dryerMismatches.length} plants)` : ""}
                      </Badge>
                    )}
                  </button>

                  {/* Collapsible content */}
                  {isOpen && (
                  <div className="space-y-2 pt-2 mb-4">
                    {/* Dryer-source mismatch panels */}
                    {(() => {
                      const dms = dryerMismatches;
                      if (!dms || dms.length === 0) return null;
                      return (
                        <div className="space-y-2" data-testid={`panel-dryer-conflict-${date}`}>
                          {dms.map(dm => {
                            const shiftLogConflictSessions = dm.conflictingSessions;
                            const intraConflictSessions = dm.intraSessionConflicts || [];
                            const hasShiftLogConflict = shiftLogConflictSessions.length > 0 && dm.shiftLogValue != null;
                            const hasIntraConflict = intraConflictSessions.length > 0;

                            return (
                              <div
                                key={`dryer-dm-${dm.plantName}`}
                                className="rounded-md border border-orange-300 bg-orange-50/60 dark:border-orange-800 dark:bg-orange-950/20 px-3 py-2 text-sm space-y-1.5"
                              >
                                {/* Shift-log mismatch: show guided one-click fix */}
                                {hasShiftLogConflict && (() => {
                                  const slValue = dm.shiftLogValue!;
                                  const slLabel = slValue === "TANK_1" ? "LDO tank 1 (small vertical)" : "LDO tank 2 (big horizontal)";
                                  const oppValue = slValue === "TANK_1" ? "TANK_2" : "TANK_1";
                                  const oppLabel = slValue === "TANK_1" ? "LDO tank 2 (big horizontal)" : "LDO tank 1 (small vertical)";
                                  const n = shiftLogConflictSessions.length;
                                  const fixSessionIds = shiftLogConflictSessions.map(s => s.id);
                                  return (
                                    <>
                                      <p className="text-orange-800 dark:text-orange-300 leading-snug">
                                        ⚠ <strong>{dm.plantName}</strong> shift log says <strong>{slLabel}</strong>, but {n} heating session{n !== 1 ? "s" : ""} {n !== 1 ? "say" : "says"} <strong>{oppLabel}</strong>.
                                      </p>
                                      <p className="text-orange-700 dark:text-orange-400 text-xs font-medium" data-testid={`text-dryer-conflict-summary-${date}-${dm.plantName.replace(/\s+/g, "-")}`}>
                                        Shift log: {slLabel} · {n} session{n !== 1 ? "s" : ""} {n !== 1 ? "say" : "says"} {oppLabel}
                                      </p>
                                      <div className="flex flex-wrap items-center gap-2">
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="h-7 text-sm border-orange-500 text-orange-800 dark:text-orange-300 hover:bg-orange-100 dark:hover:bg-orange-900"
                                          onClick={() => {
                                            setDryerFixTarget({
                                              mode: "heating-session",
                                              sessionIds: fixSessionIds,
                                              sessionDetails: shiftLogConflictSessions.map(s => ({ id: s.id, startTime: s.startTime, dryerFedFrom: s.dryerFedFrom })),
                                              date: dm.date,
                                              currentValue: oppValue,
                                              suggestedValue: slValue,
                                            });
                                            setDryerFixDialogOpen(true);
                                          }}
                                          data-testid={`button-fix-sessions-${date}-${dm.plantName.replace(/\s+/g, "-")}`}
                                        >
                                          Fix {n} session{n !== 1 ? "s" : ""} → match shift log ({slLabel})
                                        </Button>
                                        {dm.shiftLogId != null && (
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-7 text-sm border-orange-500 text-orange-800 dark:text-orange-300 hover:bg-orange-100 dark:hover:bg-orange-900"
                                            disabled={alignMutation.isPending}
                                            onClick={() => {
                                              setDryerFixTarget({
                                                mode: "shift-log",
                                                recordId: dm.shiftLogId!,
                                                date: dm.date,
                                                currentValue: slValue,
                                                suggestedValue: oppValue,
                                              });
                                              setDryerFixDialogOpen(true);
                                            }}
                                            data-testid={`button-fix-shiftlog-${date}-${dm.plantName.replace(/\s+/g, "-")}`}
                                          >
                                            Fix shift log → {oppLabel}
                                          </Button>
                                        )}
                                      </div>
                                    </>
                                  );
                                })()}
                                {/* Intra-session conflict: no authoritative source, show two options */}
                                {hasIntraConflict && (() => {
                                  const n = intraConflictSessions.length;
                                  const allIds = intraConflictSessions.map(s => s.id);
                                  return (
                                    <>
                                      {hasShiftLogConflict && (
                                        <hr className="border-orange-300 dark:border-orange-700" />
                                      )}
                                      <p className="text-orange-800 dark:text-orange-300 leading-snug">
                                        ⚠ <strong>{dm.plantName}</strong> — {n} heating session{n !== 1 ? "s" : ""} disagree with each other on dryer source{hasShiftLogConflict ? " (separate from shift-log conflict above)" : ""}. Choose which is correct:
                                      </p>
                                      {!hasShiftLogConflict && (
                                        <p className="text-orange-700 dark:text-orange-400 text-xs font-medium" data-testid={`text-intra-conflict-summary-${date}-${dm.plantName.replace(/\s+/g, "-")}`}>
                                          {n} session{n !== 1 ? "s" : ""} disagree · choose one below
                                        </p>
                                      )}
                                      {!hasShiftLogConflict && dm.shiftLogId == null && (
                                        <p className="text-orange-700 dark:text-orange-400 text-xs">
                                          No shift log exists for this date yet.{" "}
                                          <Link
                                            href={appendPlantContext(`/plant/shift-log/${dm.date}?plant=${encodeURIComponent(dm.plantName)}&focus=dryerFedFrom`, { forceTab: "operations" })}
                                            data-testid={`link-create-shiftlog-intra-${date}-${dm.plantName.replace(/\s+/g, "-")}`}
                                          >
                                            <span className="underline underline-offset-2 cursor-pointer hover:opacity-80">Create a shift log to set the authoritative dryer source →</span>
                                          </Link>
                                        </p>
                                      )}
                                      <ul className="space-y-0.5 pl-1">
                                        {intraConflictSessions.map(s => {
                                          const label = heatingSessionTypeLabel(s.sessionType);
                                          const timeLabel = s.startTime ? ` · ${s.startTime}` : "";
                                          const sourceLabel = s.dryerFedFrom === "TANK_1" ? "LDO tank 1 (small vertical)" : s.dryerFedFrom === "TANK_2" ? "LDO tank 2 (big horizontal)" : s.dryerFedFrom;
                                          return (
                                            <li key={s.id}>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  const suggested: "TANK_1" | "TANK_2" =
                                                    dm.shiftLogValue ?? (s.dryerFedFrom === "TANK_1" ? "TANK_2" : "TANK_1");
                                                  setDryerFixTarget({
                                                    mode: "heating-session",
                                                    sessionIds: [s.id],
                                                    date: dm.date,
                                                    currentValue: s.dryerFedFrom,
                                                    suggestedValue: suggested,
                                                  });
                                                  setDryerFixDialogOpen(true);
                                                }}
                                                data-testid={`link-intra-conflict-session-${s.id}`}
                                                className="underline underline-offset-2 cursor-pointer hover:opacity-80 text-orange-800 dark:text-orange-300"
                                              >
                                                {label}{timeLabel} — {sourceLabel} →
                                              </button>
                                            </li>
                                          );
                                        })}
                                      </ul>
                                      <div className="flex flex-wrap gap-2">
                                        <Button size="sm" variant="outline" className="h-7 text-sm border-orange-500 text-orange-800 dark:text-orange-300 hover:bg-orange-100 dark:hover:bg-orange-900" disabled={alignMutation.isPending} onClick={() => alignMutation.mutate({ sessionIds: allIds, targetValue: "TANK_1" })} data-testid={`button-align-intra-tank1-${date}-${dm.plantName.replace(/\s+/g, "-")}`}>
                                          {alignMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
                                          Set all → LDO tank 1 (small vertical)
                                        </Button>
                                        <Button size="sm" variant="outline" className="h-7 text-sm border-orange-500 text-orange-800 dark:text-orange-300 hover:bg-orange-100 dark:hover:bg-orange-900" disabled={alignMutation.isPending} onClick={() => alignMutation.mutate({ sessionIds: allIds, targetValue: "TANK_2" })} data-testid={`button-align-intra-tank2-${date}-${dm.plantName.replace(/\s+/g, "-")}`}>
                                          {alignMutation.isPending ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
                                          Set all → LDO tank 2 (big horizontal)
                                        </Button>
                                      </div>
                                    </>
                                  );
                                })()}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}

                    {/* Boiler meter recon detail panels */}
                    {reconMismatches.map(rec => (
                      <div
                        key={`detail-${rec.plantName}`}
                        className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm space-y-0.5"
                        data-testid={`panel-recon-${date}-${rec.plantName.replace(/\s+/g, "_")}`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="font-semibold text-destructive">
                            {rec.plantName} — The boiler fuel meter totals don't agree (difference exceeds {rec.reconciliation.thresholdL} L)
                          </div>
                          <Link href={appendPlantContext(`/plant/ldo-mismatch/${date}?plant=${encodeURIComponent(rec.plantName)}`, { forceTab: "operations" })}>
                            <Button variant="destructive" size="sm" className="h-6 text-[12px] px-2" data-testid={`button-review-ldo-mismatch-${date}-${rec.plantName.replace(/\s+/g, "_")}`}>
                              Review →
                            </Button>
                          </Link>
                        </div>
                        <p className="text-muted-foreground italic mb-1">
                          This usually happens when a heating session was deleted or edited after the shift log was saved, or when a meter reading was entered incorrectly. Open the reconciliation report to see the detail and correct whichever record is wrong.
                        </p>
                        <ul className="list-disc list-inside">
                          {rec.reconciliation.mismatches.map(m => {
                            const sign = m.deltaL > 0 ? "+" : "";
                            const fmt = (n: number | null) => n == null ? "—" : n.toFixed(1);
                            const label =
                              m.kind === "sessions_vs_shift"
                                ? `Session meter total (${fmt(rec.sessionsLdoT1L)} L) doesn't match shift log meter (${fmt(rec.shiftLogT1L)} L)`
                                : m.kind === "sessions_vs_ledger"
                                ? `Session meter total (${fmt(rec.sessionsLdoT1L)} L) doesn't match LDO flow ledger (${fmt(rec.ledgerSessionsT1L)} L)`
                                : `Shift log meter (${fmt(rec.shiftLogT1L)} L) doesn't match LDO flow ledger (${fmt(rec.ledgerShiftT1L)} L)`;
                            return (
                              <li key={m.kind} data-testid={`text-recon-mismatch-${date}-${m.kind}`}>
                                {label} — difference: {sign}{m.deltaL} L
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}

                    {/* Session cards */}
                    <div className="space-y-2">
                    {dateSessions.map(s => {
                      const sessLdoLPerHr = (s.ldoTank1Consumed != null && s.durationHours && s.durationHours > 0)
                        ? s.ldoTank1Consumed / s.durationHours : null;
                      const sessDgHrs = (s.dgClosingHourMeter != null && s.dgOpeningHourMeter != null)
                        ? Math.max(0, s.dgClosingHourMeter - s.dgOpeningHourMeter)
                        : (s.dgHoursRun ?? null);
                      const sessDgLPerHr = (s.dgDieselConsumed != null && sessDgHrs && sessDgHrs > 0)
                        ? s.dgDieselConsumed / sessDgHrs : null;
                      return (
                        <div key={s.id} className="flex items-center justify-between p-3 rounded-lg bg-muted/50 hover-elevate" data-testid={`row-session-${s.id}`}>
                          <div className="flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <Badge variant={s.sessionType === "NIGHT_PREHEAT" ? "secondary" : "outline"}>
                                {heatingSessionTypeLabel(s.sessionType)}
                              </Badge>
                              <span className="font-medium">{s.startTime || "—"} → {s.endTime || "—"}</span>
                              <span className="text-sm text-muted-foreground">({s.durationHours ?? 0} h)</span>
                              <span className="text-sm font-medium" data-testid={`text-session-counts-for-${s.id}`}>
                                {s.countsForDate
                                  ? `Counts for: ${format(parseISO(s.countsForDate), "dd MMM yyyy")}`
                                  : "Waiting for next production day"}
                              </span>
                              <span className="text-sm text-muted-foreground">{s.plantName}</span>
                              {s.generatorLogId != null && (
                                <Badge variant="outline" className="text-sm border-emerald-400 text-emerald-700 dark:text-emerald-400" data-testid={`badge-dg-linked-${s.id}`}>
                                  DG #{s.generatorLogId}{s.dgGeneratorName ? ` · ${s.dgGeneratorName}` : ""}
                                </Badge>
                              )}
                              {s.generatorLogId == null && s.dgMode === "inline" && (
                                <Badge variant="outline" className="text-sm border-amber-400 text-amber-700 dark:text-amber-400" data-testid={`badge-dg-pending-${s.id}`}>
                                  DG inline (unsaved)
                                </Badge>
                              )}
                              {(s.dryerFedFrom === "TANK_1" || s.dryerFedFrom === "TANK_2") && (
                                <Badge variant="outline" className="text-sm border-sky-400 text-sky-700 dark:text-sky-400" data-testid={`badge-dryer-fed-${s.id}`}>
                                  Dryer fed from: {s.dryerFedFrom === "TANK_1" ? "LDO tank 1 (small vertical)" : "LDO tank 2 (big horizontal)"}
                                </Badge>
                              )}
                              {conflictingSessionIds.has(s.id) && (() => {
                                const hsLabel = s.dryerFedFrom === "TANK_1" ? "LDO tank 1 (small vertical)" : "LDO tank 2 (big horizontal)";
                                const isShiftLogConflict = shiftLogConflictIds.has(s.id);
                                const isIntraConflict = intraSessionConflictIds.has(s.id);
                                const attributionDate = s.countsForDate || s.date;
                                const dm = dryerMismatchByKey.get(`${attributionDate}||${s.plantName}`);
                                let badgeLabel = "⚠ Dryer conflict";
                                let tooltipText = "";
                                if (isShiftLogConflict) {
                                  const slLabel = dm?.shiftLogValue === "TANK_1" ? "LDO tank 1 (small vertical)" : "LDO tank 2 (big horizontal)";
                                  badgeLabel = "⚠ Dryer mismatch — fix this session";
                                  tooltipText = `This session says dryer fed from ${hsLabel}, but the ${s.plantName} shift log for ${attributionDate} says ${slLabel}. Click to edit this session and correct it.`;
                                  if (isIntraConflict) tooltipText += " Also conflicts with other sessions on this date.";
                                } else if (isIntraConflict) {
                                  badgeLabel = "⚠ Dryer ≠ other session — fix this session";
                                  tooltipText = `Heating sessions counted for ${attributionDate} at ${s.plantName} disagree on dryer source — this session says ${hsLabel}. Click to open and correct it.`;
                                  if (dm?.shiftLogId == null) tooltipText += " No shift log exists yet — create one to set the authoritative dryer source.";
                                }
                                const dm2 = dryerMismatchByKey.get(`${attributionDate}||${s.plantName}`);
                                const slLabel2 = dm2?.shiftLogValue === "TANK_1" ? "LDO tank 1 (small vertical)" : dm2?.shiftLogValue === "TANK_2" ? "LDO tank 2 (big horizontal)" : null;
                                return (
                                  <div className="inline-flex flex-col gap-0.5" key={`dryer-conflict-wrap-${s.id}`}>
                                    <span className="inline-flex items-center gap-1.5">
                                      <Badge
                                        variant="outline"
                                        className="text-[12px] border-orange-400 text-orange-700 dark:text-orange-400 cursor-pointer hover:bg-orange-50 dark:hover:bg-orange-950"
                                        title={tooltipText}
                                        onClick={() => {
                                          const currentVal = s.dryerFedFrom as "TANK_1" | "TANK_2";
                                          const dm3 = dryerMismatchByKey.get(`${attributionDate}||${s.plantName}`);
                                          const suggested: "TANK_1" | "TANK_2" =
                                            dm3?.shiftLogValue ?? (currentVal === "TANK_1" ? "TANK_2" : "TANK_1");
                                          setDryerFixTarget({
                                            mode: "heating-session",
                                            sessionIds: [s.id],
                                            date: attributionDate,
                                            currentValue: currentVal,
                                            suggestedValue: suggested,
                                          });
                                          setDryerFixDialogOpen(true);
                                        }}
                                        data-testid={`badge-dryer-mismatch-session-${s.id}`}
                                      >
                                        {badgeLabel}
                                      </Badge>
                                      {isShiftLogConflict && dm?.shiftLogId != null && (
                                        <Button
                                          variant="outline"
                                          size="sm"
                                          className="h-5 text-[12px] px-1.5 border-orange-400 text-orange-700 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950"
                                          onClick={() => {
                                            const slCurrent = dm!.shiftLogValue ?? (s.dryerFedFrom === "TANK_1" ? "TANK_2" : "TANK_1") as "TANK_1" | "TANK_2";
                                            setDryerFixTarget({
                                              mode: "shift-log",
                                              recordId: dm!.shiftLogId!,
                                              date: s.date,
                                              currentValue: slCurrent,
                                              suggestedValue: s.dryerFedFrom as "TANK_1" | "TANK_2",
                                            });
                                            setDryerFixDialogOpen(true);
                                          }}
                                          data-testid={`button-fix-shiftlog-session-${s.id}`}
                                        >
                                          Fix shift log
                                        </Button>
                                      )}
                                      {isIntraConflict && !isShiftLogConflict && dm?.shiftLogId == null && (
                                        <Link
                                          href={appendPlantContext(`/plant/shift-log/${s.date}?plant=${encodeURIComponent(s.plantName)}&focus=dryerFedFrom`, { forceTab: "operations" })}
                                          data-testid={`link-create-shiftlog-session-${s.id}`}
                                        >
                                          <span className="text-orange-600 dark:text-orange-400 underline underline-offset-2 cursor-pointer hover:opacity-80 text-[12px]">Create shift log →</span>
                                        </Link>
                                      )}
                                    </span>
                                    {isShiftLogConflict && slLabel2 && (
                                      <span className="text-orange-600 dark:text-orange-400 text-[12px] font-medium" data-testid={`text-session-dryer-summary-${s.id}`}>
                                        Shift log: {slLabel2} · This session says {hsLabel}
                                      </span>
                                    )}
                                    {isIntraConflict && !isShiftLogConflict && (
                                      <span className="text-orange-600 dark:text-orange-400 text-[12px] font-medium" data-testid={`text-session-dryer-summary-${s.id}`}>
                                        This session says {hsLabel} · disagrees with other sessions{dm?.shiftLogId == null ? " · no shift log yet" : ""}
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm mt-1 text-muted-foreground">
                              <SavedByLine record={s} />
                              <span>Staff: {s.staffName || "—"}</span>
                              <span>LDO: {s.ldoTank1Consumed?.toFixed(1) ?? "—"} L
                                {sessLdoLPerHr != null && <span className="ml-1">({sessLdoLPerHr.toFixed(2)} L/Hr)</span>}
                              </span>
                              <span>DG Hrs: {sessDgHrs != null ? sessDgHrs.toFixed(2) : "—"}</span>
                              <span>HSD: {s.dgDieselConsumed?.toFixed(1) ?? "—"} L
                                {sessDgLPerHr != null && <span className="ml-1">({sessDgLPerHr.toFixed(2)} L/Hr)</span>}
                              </span>
                              <span>Hot-oil end: {s.hotOilTempEnd ?? "—"} °C</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Button variant="outline" size="sm" onClick={() => openEdit(s)} data-testid={`button-open-${s.id}`}>
                              <FolderOpen className="w-4 h-4 mr-1" />Open
                            </Button>
                            {!!s.isFinalized && (
                              <EditPermissionButton
                                recordType="heating_session"
                                recordId={s.id}
                                onEditGranted={() => openEdit(s, true)}
                                label="Request Edit"
                                size="sm"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                    </div>

                    {/* Add Session for this date */}
                    <div className="pt-2 border-t border-border">
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-sm"
                        onClick={() => openNewForDate(date)}
                        data-testid={`button-add-session-${date}`}
                      >
                        <Plus className="w-3 h-3 mr-1" />
                        Add Session for {format(parseISO(date), "d MMM")}
                      </Button>
                    </div>
                  </div>
                  )}
                </div>
                );
              })}
            </div>
          }
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) setDraftRestored(false); }}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3">
              {form.id ? "Edit" : "New"} Heating Session
              {!form.id && <AutoSaveIndicator lastSavedAt={draftLastSavedAt} />}
            </DialogTitle>
          </DialogHeader>
          {recordReadOnly && form.id && !form.isFinalized && featureCan("hmp_rmc", "edit") && (
            <Button variant="outline" onClick={() => setRecordReadOnly(false)} data-testid="button-edit-heating-session">Edit</Button>
          )}

          <fieldset disabled={recordReadOnly} className="min-w-0">
          <DraftRestoredBanner
            show={draftRestored && !form.id}
            draftSavedAt={heatingDraftSavedAt}
            onDismiss={() => setDraftRestored(false)}
            onDiscard={() => { clearHeatingDraft(); setDraftRestored(false); setForm(emptyForm(today, defaultPlantName)); }}
          />

          <div className="space-y-4 pt-2">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div><Label>Date</Label><Input type="date" value={form.date} onChange={e => setField("date", e.target.value)} data-testid="input-date" /></div>
              <div><Label>Session type</Label>
                <Select value={form.sessionType} onValueChange={v => setField("sessionType", v)}>
                  <SelectTrigger data-testid="select-session-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NIGHT_PREHEAT">{HEATING_SESSION_TYPE_LABELS.NIGHT_PREHEAT}</SelectItem>
                    <SelectItem value="DAY_MAINTENANCE">{HEATING_SESSION_TYPE_LABELS.DAY_MAINTENANCE}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div><Label>Staff name</Label><Input value={form.staffName} onChange={e => setField("staffName", e.target.value)} data-testid="input-staff-name" /></div>
              <div><Label>Staff role</Label><Input value={form.staffRole} onChange={e => setField("staffRole", e.target.value)} placeholder="Boiler operator" data-testid="input-staff-role" /></div>
              <div><Label>Start time</Label><Input type="time" value={form.startTime} onChange={e => setField("startTime", e.target.value)} data-testid="input-start-time" /></div>
              <div><Label>End time</Label><Input type="time" value={form.endTime} onChange={e => setField("endTime", e.target.value)} data-testid="input-end-time" /></div>
              <div><Label>Duration (h)</Label><div className="px-3 py-2 rounded bg-muted text-sm" data-testid="text-duration">{dur ?? "—"}</div></div>
            </div>

            <div>
              <button
                type="button"
                className="flex items-center gap-1.5 text-sm font-semibold text-foreground hover:text-foreground/70 transition-colors"
                onClick={() => setShowTemps(v => !v)}
                data-testid="button-toggle-temps"
              >
                <span className="text-sm">{showTemps ? "▼" : "▶"}</span>
                Hot-Oil & Bitumen Temperatures
                {!showTemps && (
                  <span className="text-sm font-normal text-muted-foreground ml-1">
                    {[form.hotOilTempEnd, form.bitumenTank1TempEnd, form.bitumenTank2TempEnd].some(v => v)
                      ? `(${[form.hotOilTempEnd && `Hot-oil ${form.hotOilTempEnd}°C`, form.bitumenTank1TempEnd && `T1 ${form.bitumenTank1TempEnd}°C`, form.bitumenTank2TempEnd && `T2 ${form.bitumenTank2TempEnd}°C`].filter(Boolean).join(", ")})`
                      : "(not entered)"}
                  </span>
                )}
              </button>
              {showTemps && (
                <Card className="mt-2">
                  <CardContent className="pt-4 space-y-3">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <div><Label>Hot-oil supply °C</Label><Input type="number" step="0.1" value={form.hotOilSupplyTemp} onChange={e => setField("hotOilSupplyTemp", e.target.value)} data-testid="input-hot-oil-supply" /></div>
                      <div><Label>Hot-oil return °C</Label><Input type="number" step="0.1" value={form.hotOilReturnTemp} onChange={e => setField("hotOilReturnTemp", e.target.value)} data-testid="input-hot-oil-return" /></div>
                      <div><Label>Hot-oil start °C</Label><Input type="number" step="0.1" value={form.hotOilTempStart} onChange={e => setField("hotOilTempStart", e.target.value)} data-testid="input-hot-oil-start" /></div>
                      <div><Label>Hot-oil end °C</Label><Input type="number" step="0.1" value={form.hotOilTempEnd} onChange={e => setField("hotOilTempEnd", e.target.value)} data-testid="input-hot-oil-end" /></div>
                    </div>
                    <div className="grid grid-cols-[80px_1fr_1fr] md:grid-cols-[120px_1fr_1fr] gap-3 items-end">
                      <div className="text-sm font-medium text-muted-foreground pb-2">Tank</div>
                      <div className="text-sm font-medium text-muted-foreground pb-2">Start °C</div>
                      <div className="text-sm font-medium text-muted-foreground pb-2">End °C</div>

                      <Label className="pb-2">Bitumen tank 1</Label>
                      <Input type="number" step="0.1" value={form.bitumenTank1TempStart} onChange={e => setField("bitumenTank1TempStart", e.target.value)} data-testid="input-bit-t1-start" />
                      <Input type="number" step="0.1" value={form.bitumenTank1TempEnd} onChange={e => setField("bitumenTank1TempEnd", e.target.value)} data-testid="input-bit-t1-end" />

                      <Label className="pb-2">Bitumen tank 2</Label>
                      <Input type="number" step="0.1" value={form.bitumenTank2TempStart} onChange={e => setField("bitumenTank2TempStart", e.target.value)} data-testid="input-bit-t2-start" />
                      <Input type="number" step="0.1" value={form.bitumenTank2TempEnd} onChange={e => setField("bitumenTank2TempEnd", e.target.value)} data-testid="input-bit-t2-end" />
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>

            <Card>
              <CardHeader className="py-3"><CardTitle className="text-base">Boiler meter (used automatically when both readings are entered)</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <Label>Opening meter</Label>
                  <Input type="number" step="0.01" value={form.ldoTank1OpeningMeter}
                    onChange={e => setForm(p => ({ ...p, ldoTank1OpeningMeter: e.target.value, autoFilledOpening: false }))}
                    data-testid="input-ldo-open" />
                  {form.autoFilledOpening && form.autoFilledSource && (
                    <p className="text-sm text-blue-600 dark:text-blue-400 mt-1" data-testid="text-autofill-hint">
                      Auto-filled from previous closing ({form.autoFilledSource})
                    </p>
                  )}
                </div>
                <div><Label>Closing meter</Label><Input type="number" step="0.01" value={form.ldoTank1ClosingMeter} onChange={e => setField("ldoTank1ClosingMeter", e.target.value)} data-testid="input-ldo-close" /></div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="py-3"><CardTitle className="text-base">LDO tank dip readings</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <Label>LDO tank 1 (small vertical) — opening dip (cm)</Label>
                  <Input type="number" step="0.1" value={form.ldoTank1OpeningDip}
                    onChange={e => setForm(p => ({ ...p, ldoTank1OpeningDip: e.target.value, autoFilledDipT1: false }))}
                    data-testid="input-ldo-dip-t1-open" />
                  {form.autoFilledDipT1 && form.autoFilledDipT1Source ? (
                    <p className="text-sm text-blue-600 dark:text-blue-400 mt-1">Auto-filled from {form.autoFilledDipT1Source}</p>
                  ) : (
                    (() => {
                      const hint = form.ldoTank1OpeningDip ? (() => { const v = getLdoVolumeAtDepth(1, parseFloat(form.ldoTank1OpeningDip)); const dead = getLdoDeadStockVolume(1); return v != null ? `≈ ${(v - (dead ?? 0)).toFixed(0)} L usable` : null; })() : null;
                      return hint ? <p className="text-sm font-medium text-foreground mt-1">{hint}</p> : <p className="text-sm text-muted-foreground mt-1">Dip-stick at session start, in cm</p>;
                    })()
                  )}
                </div>
                <div>
                  <Label>LDO tank 1 (small vertical) — closing dip (cm)</Label>
                  <Input type="number" step="0.1" value={form.ldoTank1ClosingDip}
                    onChange={e => setField("ldoTank1ClosingDip", e.target.value)}
                    data-testid="input-ldo-dip-t1-close" />
                  {(() => {
                    const hint = form.ldoTank1ClosingDip ? (() => { const v = getLdoVolumeAtDepth(1, parseFloat(form.ldoTank1ClosingDip)); const dead = getLdoDeadStockVolume(1); return v != null ? `≈ ${(v - (dead ?? 0)).toFixed(0)} L usable` : null; })() : null;
                    return hint ? <p className="text-sm font-medium text-foreground mt-1">{hint}</p> : <p className="text-sm text-muted-foreground mt-1">Dip-stick at session end, in cm</p>;
                  })()}
                </div>
                <div>
                  <Label>LDO tank 2 (big horizontal) — opening dip (cm)</Label>
                  <Input type="number" step="0.1" value={form.ldoTank2OpeningDip}
                    onChange={e => setForm(p => ({ ...p, ldoTank2OpeningDip: e.target.value, autoFilledDipT2: false }))}
                    data-testid="input-ldo-dip-t2-open" />
                  {form.autoFilledDipT2 && form.autoFilledDipT2Source ? (
                    <p className="text-sm text-blue-600 dark:text-blue-400 mt-1">Auto-filled from {form.autoFilledDipT2Source}</p>
                  ) : (
                    (() => {
                      const hint = form.ldoTank2OpeningDip ? (() => { const v = getLdoVolumeAtDepth(2, parseFloat(form.ldoTank2OpeningDip)); const dead = getLdoDeadStockVolume(2); return v != null ? `≈ ${(v - (dead ?? 0)).toFixed(0)} L usable` : null; })() : null;
                      return hint ? <p className="text-sm font-medium text-foreground mt-1">{hint}</p> : <p className="text-sm text-muted-foreground mt-1">Dip-stick at session start, in cm</p>;
                    })()
                  )}
                </div>
                <div>
                  <Label>LDO tank 2 (big horizontal) — closing dip (cm)</Label>
                  <Input type="number" step="0.1" value={form.ldoTank2ClosingDip}
                    onChange={e => setField("ldoTank2ClosingDip", e.target.value)}
                    data-testid="input-ldo-dip-t2-close" />
                  {(() => {
                    const hint = form.ldoTank2ClosingDip ? (() => { const v = getLdoVolumeAtDepth(2, parseFloat(form.ldoTank2ClosingDip)); const dead = getLdoDeadStockVolume(2); return v != null ? `≈ ${(v - (dead ?? 0)).toFixed(0)} L usable` : null; })() : null;
                    return hint ? <p className="text-sm font-medium text-foreground mt-1">{hint}</p> : <p className="text-sm text-muted-foreground mt-1">Dip-stick at session end, in cm</p>;
                  })()}
                </div>
                <div className="col-span-2 grid grid-cols-2 gap-3 md:col-span-4" data-testid="section-session-ldo-summary">
                  <div>
                    <Label>Total consumed (L)</Label>
                    <div className="px-3 py-2 rounded bg-amber-50 dark:bg-amber-950/30 font-semibold text-sm" data-testid="text-ldo-consumed">{ldoConsumed?.toFixed(1) ?? "—"}</div>
                  </div>
                  <div>
                    <Label>Litres per hour</Label>
                    <div className="px-3 py-2 rounded bg-amber-50 dark:bg-amber-950/30 font-semibold text-sm" data-testid="text-ldo-lphr">{ldoLPerHr != null ? ldoLPerHr.toFixed(2) : "—"}</div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <div>
              <Label>Remarks</Label>
              <Textarea rows={2} value={form.remarks} onChange={e => setField("remarks", e.target.value)} data-testid="input-remarks" />
            </div>

            <div className="flex flex-wrap gap-2 justify-end">
              {form.id && (
                <Button variant="outline" onClick={() => setConfirmDeleteId(form.id!)} disabled={deleteMutation.isPending} data-testid="button-delete">
                  <Trash2 className="w-4 h-4 mr-1" />Delete
                </Button>
              )}
              <Button variant="ghost" onClick={() => setDialogOpen(false)} data-testid="button-cancel">Cancel</Button>
              <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending} data-testid="button-save">
                {saveMutation.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Save className="w-4 h-4 mr-1" />}
                Save & Close
              </Button>
            </div>
          </div>
          </fieldset>
          {recordReadOnly && <Button variant="outline" onClick={() => setDialogOpen(false)}>Close</Button>}
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDeleteId !== null} onOpenChange={(v) => { if (!v) setConfirmDeleteId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete heating session?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the heating session and any linked generator log. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-delete-cancel">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { if (confirmDeleteId !== null) { deleteMutation.mutate(confirmDeleteId); setConfirmDeleteId(null); } }}
              data-testid="button-delete-confirm"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <DryerSourceFixDialog
        open={dryerFixDialogOpen}
        onOpenChange={(v) => {
          setDryerFixDialogOpen(v);
          if (!v) setDryerFixTarget(null);
        }}
        target={dryerFixTarget}
      />
    </div>
  );
}
