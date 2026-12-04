/**
 * Instruction 027 §12-15 — Execution Arrangements register.
 *
 * Project-level commercial/audit register of every execution arrangement:
 * who is doing what, on which stretch, at what rate/value, with which
 * effective status and any pending revision. No duplicate editor — the Open
 * action drives into the same stretch panel / dialog used everywhere else.
 */
import { useMemo, useState } from "react";
import { useParams } from "wouter";
import { ProgrammeLink as Link } from "@/components/ProgrammeLink";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { ArrowLeft, Check, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { executionArrangementCategoryForItem, bituminousItemTypeOf } from "@shared/planningEngine";
import { boqItemDisplayText as boqItemDisplayName } from "@shared/boqItemName";
import { hasRecordedArrangementStatusChange, latestRecordedArrangementStatusChange } from "@shared/arrangementStatusHistory";
import {
  deriveExecutionState,
  EXECUTION_STATE_COLORS,
  EXECUTION_STATE_LABELS,
  type ExecutionState,
} from "@shared/executionState";
import { ArrangementStatusBadge, EarthworkArrangementDialog } from "@/components/EarthworkArrangementDialog";
import { ArrangementTripRatesView } from "@/components/ArrangementTripRates";
import { BarArrangementPanel } from "@/components/BarArrangementPanel";
import { useProjectArrangements, type ProjectArrangement } from "@/components/ExecutionStateBadge";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateArrangementQueries } from "@/lib/arrangementCache";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/hooks/use-toast";
import {
  approveExecutionArrangement,
  canShowExecutionArrangementApprove,
} from "@/lib/executionArrangementApproval";
import { ArrangementOutcomeControl } from "@/components/ArrangementOutcomeControl";

interface ProgrammeBar {
  id: number;
  boqItemId: number;
  reachLabel: string | null;
  side?: string | null;
  chainageFrom: number | null;
  chainageTo: number | null;
  plannedQty: number;
  unit: string | null;
}

interface ArrangementEvidence {
  arrangementId: number;
  boqProjectId: number;
  evidence: Array<{
    programmeBarId: number;
    allocatedQty: number | null;
    allocationUom: string | null;
    dprExecutedQty: number;
    tripCount: number;
    tripOriginal: Array<{ uom: string; quantity: number }>;
    tripConvertedCum: number | null;
    varianceCum: number | null;
    balanceVsAllocation: number | null;
    warnings: string[];
  }>;
}

interface ScopeSegmentRow {
  id: number;
  segmentType: string;
  status?: string | null;
  label?: string | null;
  chainageFrom: number | string;
  chainageTo: number | string;
  side?: string | null;
}

type RegisterArrangement = ProjectArrangement & {
  tripRates?: import("@shared/arrangementTripRates").ArrangementTripRate[] | null;
  materialLabel?: string | null;
  reachLabel?: string | null;
  chainageFrom?: number | null;
  chainageTo?: number | null;
  scopeSegmentIds?: number[] | null;
  agreedRate?: number | null;
  completedQty?: number | null;
  mobilisationDate?: string | null;
  plannedStartDate?: string | null;
  actualStartDate?: string | null;
  targetCompletionDate?: string | null;
  plannedDailyOutput?: number | null;
  components?: Record<string, string> | null;
  uom?: string | null;
  workCategory?: string | null;
  bituminousItemType?: string | null;
  revisionHistory?: unknown[] | null;
};

const CATEGORY_LABELS: Record<string, string> = { earthwork: "Earthwork", bituminous: "Bituminous" };

const STATE_FILTERS: Array<{ value: ExecutionState | "all" | "pending_revision"; label: string }> = [
  { value: "all", label: "All states" },
  ...Object.entries(EXECUTION_STATE_LABELS).map(([value, label]) => ({ value: value as ExecutionState, label })),
  { value: "pending_revision", label: "Pending Revision" },
];

export default function ExecutionArrangements() {
  const params = useParams<{ id: string }>();
  const projectId = parseInt(params.id ?? "0", 10);
  const queryClient = useQueryClient();
  const { featureCan, user } = useAuth();
  const { toast } = useToast();
  const canEditArrangements = featureCan("boq_programme", "edit");
  const canSetArrangementOutcome = featureCan("boq_programme", "approve");

  const [stateFilter, setStateFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [agencyFilter, setAgencyFilter] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [openPanel, setOpenPanel] = useState<{ barId: number; boqItemId: number; label: string; qty: number; unit: string } | null>(null);
  const [editTarget, setEditTarget] = useState<RegisterArrangement | null>(null);
  // Instruction 031 B1: Open always shows the arrangement detail first.
  const [detailTargetId, setDetailTargetId] = useState<number | null>(null);
  // Instruction 030: the register is now where arrangements are CREATED too.
  const [showCreatePicker, setShowCreatePicker] = useState(false);
  const [createItemId, setCreateItemId] = useState<number | null>(null);
  const [approvalEffectiveFrom, setApprovalEffectiveFrom] = useState(() => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  });
  const [legacyEffectiveFrom, setLegacyEffectiveFrom] = useState("");
  const [legacyEffectiveReason, setLegacyEffectiveReason] = useState("");
  const [correctingEndDateId, setCorrectingEndDateId] = useState<number | null>(null);
  const [correctedEndDate, setCorrectedEndDate] = useState("");

  const { arrangements, allocations } = useProjectArrangements(projectId, projectId > 0);
  const endDateCorrectionQuery = useQuery<any>({
    queryKey: ["/api/earthwork-arrangements", detailTargetId, "detail"],
    enabled: detailTargetId != null,
    queryFn: async () => {
      const response = await fetch(`/api/earthwork-arrangements/${detailTargetId}`, { credentials: "include" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? data.error ?? `Error ${response.status}`);
      return data;
    },
  });
  const approvalMutation = useMutation({
    mutationFn: ({ arrangementId, effectiveFrom }: { arrangementId: number; effectiveFrom: string }) =>
      approveExecutionArrangement(arrangementId, effectiveFrom),
    onSuccess: async () => {
      await invalidateArrangementQueries(queryClient, projectId);
      toast({ title: "Arrangement approved" });
    },
    onError: (err: Error) => {
      toast({ title: "Approval failed", description: err.message, variant: "destructive" });
    },
  });
  const legacyStatusMutation = useMutation({
    mutationFn: async ({ arrangementId, status }: { arrangementId: number; status: string }) => {
      const response = await fetch(`/api/earthwork-arrangements/${arrangementId}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          effectiveFrom: legacyEffectiveFrom,
          statusReason: legacyEffectiveReason || undefined,
          confirmExistingStatus: true,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? data.error ?? `Error ${response.status}`);
      return data;
    },
    onSuccess: async () => {
      await invalidateArrangementQueries(queryClient, projectId);
      toast({ title: "Effective status date confirmed" });
      setLegacyEffectiveFrom("");
      setLegacyEffectiveReason("");
    },
    onError: (err: Error) => toast({ title: "Confirmation failed", description: err.message, variant: "destructive" }),
  });
  const correctEndDateMutation = useMutation({
    mutationFn: async ({ arrangementId, lastWorkingDay }: { arrangementId: number; lastWorkingDay: string }) => {
      const response = await fetch(`/api/earthwork-arrangements/${arrangementId}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ correctEndDate: true, lastWorkingDay }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? data.error ?? `Error ${response.status}`);
      return data;
    },
    onSuccess: async (_data, variables) => {
      await invalidateArrangementQueries(queryClient, projectId);
      await queryClient.invalidateQueries({ queryKey: ["/api/earthwork-arrangements", variables.arrangementId, "detail"] });
      setCorrectingEndDateId(null);
      setCorrectedEndDate("");
      toast({ title: "Arrangement end date corrected" });
    },
    onError: (err: Error) => toast({ title: "End date correction failed", description: err.message, variant: "destructive" }),
  });
  const { data: bars = [], isLoading: barsLoading } = useQuery<ProgrammeBar[]>({
    queryKey: ["/api/boq/projects", projectId, "programme"],
    queryFn: () => fetch(`/api/boq/projects/${projectId}/programme`, { credentials: "include" }).then(r => r.ok ? r.json() : []),
    enabled: projectId > 0,
  });
  const barById = useMemo(() => new Map(bars.map(b => [b.id, b])), [bars]);
  const {
    data: executionEvidence,
    isLoading: evidenceLoading,
    isError: evidenceError,
    refetch: refetchEvidence,
  } = useQuery<ArrangementEvidence>({
    queryKey: ["/api/earthwork-arrangements", detailTargetId, "execution-evidence"],
    queryFn: async () => {
      const response = await fetch(`/api/earthwork-arrangements/${detailTargetId}/execution-evidence`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load execution evidence");
      return response.json();
    },
    enabled: detailTargetId != null,
    refetchInterval: detailTargetId != null ? 30_000 : false,
    refetchOnWindowFocus: true,
  });
  const evidenceByBar = useMemo(
    () => new Map((executionEvidence?.evidence ?? []).map(item => [item.programmeBarId, item])),
    [executionEvidence],
  );

  // Instruction 031 B6: resolve scope_segment_ids → reach labels for the register column.
  const { data: scopeSegments = [] } = useQuery<ScopeSegmentRow[]>({
    queryKey: [`/api/boq/projects/${projectId}/scope-segments`],
    queryFn: () => fetch(`/api/boq/projects/${projectId}/scope-segments`, { credentials: "include" }).then(r => r.ok ? r.json() : []),
    enabled: projectId > 0,
    staleTime: 30_000,
  });
  const segById = useMemo(() => new Map(scopeSegments.map(s => [Number(s.id), s])), [scopeSegments]);

  /** B6 — "Whole eligible scope" / "Reach 1, Reach 2" / "Custom Ch. 2.400–3.100" */
  const applicableScopeLabel = (a: RegisterArrangement): string => {
    const ids = Array.isArray(a.scopeSegmentIds) ? a.scopeSegmentIds.map(Number) : [];
    if (ids.length > 0) {
      return ids.map(id => {
        const s = segById.get(id);
        if (!s) return `Reach #${id}`;
        const name = (s.label && String(s.label).trim()) || `Reach #${id}`;
        // Flag linked reaches that are no longer confirmed (scope was revised
        // after linking) so the register never silently presents stale scope.
        return s.status === "confirmed" ? name : `${name} (${s.status})`;
      }).join(", ");
    }
    if (a.chainageFrom != null && a.chainageTo != null) {
      return `Custom Ch. ${Number(a.chainageFrom).toFixed(3)}–${Number(a.chainageTo).toFixed(3)}`;
    }
    if (a.reachLabel) return a.reachLabel; // legacy free text (B7)
    return "Whole eligible scope";
  };

  // Arrangement-eligible BOQ items for the New-arrangement picker
  interface PickerItem { id: number; itemCode?: string | null; description: string; displayName?: string | null; itemName?: string | null; currentQty?: number; unit?: string | null; canonicalUnit?: string | null; }
  const { data: allItems = [] } = useQuery<PickerItem[]>({
    queryKey: ["/api/boq/projects", projectId, "items"],
    queryFn: () => fetch(`/api/boq/projects/${projectId}/items`, { credentials: "include" }).then(r => r.ok ? r.json() : []),
    // Batch 02: also fetched while editing so the dialog can show the item's
    // contract qty + resolver-based Applicable Qty reference panel.
    enabled: projectId > 0 && (showCreatePicker || editTarget != null),
  });
  const eligibleItems = useMemo(
    () => allItems.filter(it => { try { return executionArrangementCategoryForItem(it as any) != null; } catch { return false; } }),
    [allItems],
  );
  const createItem = createItemId != null ? eligibleItems.find(it => it.id === createItemId) ?? null : null;
  const createCategory = useMemo<"earthwork" | "bituminous">(() => {
    if (!createItem) return "earthwork";
    try { return executionArrangementCategoryForItem(createItem as any) ?? "earthwork"; } catch { return "earthwork"; }
  }, [createItem]);
  const createItemType = useMemo<string | null>(() => {
    if (!createItem || createCategory !== "bituminous") return null;
    try { return bituminousItemTypeOf(createItem as any); } catch { return null; }
  }, [createItem, createCategory]);

  const rows = useMemo(() => {
    return (arrangements as RegisterArrangement[])
      .map(a => {
        const allocs = allocations.filter(al => al.arrangementId === a.id);
        const linkedQty = allocs.reduce((s, al) => s + Number(al.allocatedQty), 0);
        const stretchLabels = allocs.map(al => {
          const b = barById.get(al.programmeBarId);
          if (!b) return `Bar #${al.programmeBarId}`;
          return b.reachLabel || (b.chainageFrom != null ? `Ch ${b.chainageFrom}–${b.chainageTo}` : `Bar #${b.id}`);
        });
        const state = deriveExecutionState(Number(a.allocatedQty) || 0, [{
          id: a.id, status: a.status, arrangementType: a.arrangementType,
          qtyForScope: Number(a.allocatedQty), agencyName: a.agencyName,
          components: a.components ?? null, pendingRevision: a.pendingRevision ?? null,
        }], {
          uom: a.uom ?? "CUM",
          category: (a.workCategory as "earthwork" | "bituminous") ?? "earthwork",
          itemType: a.bituminousItemType ?? null,
        });
        const qty = Number(a.allocatedQty) || 0;
        const rate = a.agreedRate != null ? Number(a.agreedRate) : null;
        const value = rate != null ? qty * rate : null;
        const completed = Number(a.completedQty ?? 0);
        const lifecycleStatusEvent = latestRecordedArrangementStatusChange(a.revisionHistory, a.status);
        return {
          arr: a, allocs, linkedQty, stretchLabels, state, lifecycleStatusEvent,
          qty, rate, value, completed, balance: Math.max(0, qty - completed),
        };
      })
      .filter(r => {
        if (categoryFilter !== "all" && (r.arr.workCategory ?? "earthwork") !== categoryFilter) return false;
        if (stateFilter === "pending_revision") return r.arr.pendingRevision != null;
        if (stateFilter !== "all" && r.state.state !== stateFilter) return false;
        if (agencyFilter && !(r.arr.agencyName ?? "").toLowerCase().includes(agencyFilter.toLowerCase())) return false;
        if (itemFilter && !(`${r.arr.materialLabel ?? ""} ${r.arr.boqItemId ?? ""}`).toLowerCase().includes(itemFilter.toLowerCase())) return false;
        return true;
      });
  }, [arrangements, allocations, barById, stateFilter, categoryFilter, agencyFilter, itemFilter]);

  return (
    <div className="p-4 md:p-6 max-w-[1400px] mx-auto space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <Link href={`/work-program/${projectId}`} className="inline-flex items-center gap-1 text-[12px] text-teal-600 hover:underline">
          <ArrowLeft className="w-3.5 h-3.5" /> Work Programme
        </Link>
        <h1 className="text-lg font-semibold text-slate-800">Execution arrangements</h1>
        <span className="text-[12px] text-slate-500">{rows.length} arrangement{rows.length !== 1 ? "s" : ""}</span>
        <div className="flex-1" />
        <Button
          size="sm"
          className="h-8 text-[12px]"
          onClick={() => { setShowCreatePicker(v => !v); setCreateItemId(null); }}
          data-testid="button-new-arrangement"
        >
          <Plus className="w-3.5 h-3.5 mr-1" /> New arrangement
        </Button>
        <Link href={`/work-program/${projectId}/earthwork`} className="text-[12px] text-teal-600 hover:underline">
          Earthwork Classification & Cut/Fill →
        </Link>
      </div>

      {showCreatePicker && (
        <Card className="p-3 flex items-center gap-2 flex-wrap" data-testid="create-arrangement-picker">
          <span className="text-[12px] font-semibold text-slate-600">Create arrangement for BOQ item:</span>
          <select
            className="h-8 min-w-[280px] max-w-full rounded border border-slate-300 bg-white px-2 text-[12px]"
            value={createItemId ?? ""}
            onChange={e => setCreateItemId(e.target.value ? Number(e.target.value) : null)}
            data-testid="select-create-item"
          >
            <option value="">Select an arrangement-eligible item…</option>
            {eligibleItems.map(it => (
              <option key={it.id} value={it.id}>
                {(it.itemCode ? `${it.itemCode} — ` : "") + boqItemDisplayName(it as any)} ({Number(it.currentQty ?? 0).toLocaleString()} {it.canonicalUnit ?? it.unit ?? ""})
              </option>
            ))}
          </select>
          {eligibleItems.length === 0 && (
            <span className="text-[12px] text-slate-500">No earthwork/bituminous items found in this project.</span>
          )}
        </Card>
      )}

      {/* §14 filters */}
      <div className="flex items-center gap-2 flex-wrap">
        <select
          className="h-8 rounded border border-slate-300 bg-white px-2 text-[12px]"
          value={stateFilter}
          onChange={e => setStateFilter(e.target.value)}
          data-testid="filter-execution-state"
        >
          {STATE_FILTERS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
        {/* Instruction 028 §31: work-category filter */}
        <select
          className="h-8 rounded border border-slate-300 bg-white px-2 text-[12px]"
          value={categoryFilter}
          onChange={e => setCategoryFilter(e.target.value)}
          data-testid="filter-work-category"
        >
          <option value="all">All categories</option>
          <option value="earthwork">Earthwork</option>
          <option value="bituminous">Bituminous</option>
        </select>
        <Input className="h-8 w-44 text-[12px]" placeholder="Filter by agency…" value={agencyFilter} onChange={e => setAgencyFilter(e.target.value)} data-testid="filter-agency" />
        <Input className="h-8 w-44 text-[12px]" placeholder="Filter by BOQ item…" value={itemFilter} onChange={e => setItemFilter(e.target.value)} data-testid="filter-boq-item" />
      </div>

      {barsLoading && <div className="flex items-center gap-2 text-slate-500 text-sm"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>}

      <Card className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="text-[11px]">
              <TableHead>BOQ Item</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Applicable Scope</TableHead>
              <TableHead>Programme Coverage</TableHead>
              <TableHead>Agency</TableHead>
              <TableHead>Execution State</TableHead>
              <TableHead>Type</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead className="text-right">Rate</TableHead>
              <TableHead className="text-right">Value</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Mobilisation</TableHead>
              <TableHead className="text-right">Done</TableHead>
              <TableHead className="text-right">Balance</TableHead>
              <TableHead></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow><TableCell colSpan={15} className="text-center text-slate-400 text-sm py-8">No execution arrangements match the current filters.</TableCell></TableRow>
            )}
            {rows.map(r => {
              const c = EXECUTION_STATE_COLORS[r.state.state];
              const uom = r.arr.uom ?? "CUM";
              return (
                <TableRow key={r.arr.id} className="text-[12px]" data-testid={`register-row-${r.arr.id}`}>
                  <TableCell className="max-w-[200px] truncate" title={r.arr.materialLabel ?? undefined}>
                    {r.arr.materialLabel ?? (r.arr.boqItemId != null ? `BOQ item #${r.arr.boqItemId}` : "—")}
                  </TableCell>
                  <TableCell>
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${(r.arr.workCategory ?? "earthwork") === "bituminous" ? "bg-stone-100 border-stone-300 text-stone-700" : "bg-amber-50 border-amber-200 text-amber-800"}`} data-testid={`register-category-${r.arr.id}`}>
                      {CATEGORY_LABELS[r.arr.workCategory ?? "earthwork"] ?? r.arr.workCategory}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-[180px] truncate" title={applicableScopeLabel(r.arr)} data-testid={`register-scope-${r.arr.id}`}>
                    {applicableScopeLabel(r.arr)}
                  </TableCell>
                  <TableCell className="max-w-[170px]" data-testid={`register-coverage-${r.arr.id}`}>
                    {r.allocs.length > 0 ? (
                      <button
                        className="text-[11px] text-teal-700 hover:underline text-left whitespace-nowrap"
                        onClick={() => setDetailTargetId(r.arr.id)}
                        title={r.stretchLabels.join(", ")}
                        data-testid={`button-view-allocations-${r.arr.id}`}
                      >
                        {r.allocs.length} bar{r.allocs.length !== 1 ? "s" : ""} · {r.linkedQty.toLocaleString()} {uom} allocated
                      </button>
                    ) : (
                      <span className="text-slate-400 text-[11px]">Not linked to programme</span>
                    )}
                  </TableCell>
                  <TableCell>{r.arr.agencyName ?? "—"}</TableCell>
                  <TableCell>
                    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-semibold ${c.bg} ${c.border} ${c.text}`}>
                      {EXECUTION_STATE_LABELS[r.state.state]}
                    </span>
                    {r.arr.pendingRevision != null && (
                      <span className="ml-1 rounded bg-purple-100 border border-purple-300 text-purple-700 px-1 text-[10px] font-semibold" data-testid={`register-pending-${r.arr.id}`}>Rev</span>
                    )}
                  </TableCell>
                  <TableCell className="capitalize">{(r.arr.arrangementType ?? "").replace(/_/g, " ")}</TableCell>
                  <TableCell className="text-right font-mono">{r.qty.toLocaleString()} {uom}</TableCell>
                  <TableCell className="text-right font-mono">{r.rate != null ? `₹${r.rate.toLocaleString()}` : "—"}<ArrangementTripRatesView rates={r.arr.tripRates} /></TableCell>
                  <TableCell className="text-right font-mono">{r.value != null ? `₹${(r.value / 100000).toFixed(2)} L` : "—"}</TableCell>
                  <TableCell>
                    <ArrangementStatusBadge status={r.arr.status} />
                    {r.lifecycleStatusEvent && (
                      <div className="mt-0.5 text-[10px] text-slate-500" data-testid={`register-status-effective-from-${r.arr.id}`}>
                        from {r.lifecycleStatusEvent.effectiveFrom}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>{r.arr.mobilisationDate ?? r.arr.plannedStartDate ?? "—"}</TableCell>
                  <TableCell className="text-right font-mono">{r.completed > 0 ? r.completed.toLocaleString() : "—"}</TableCell>
                  <TableCell className="text-right font-mono">{r.balance.toLocaleString()}</TableCell>
                  <TableCell>
                    {/* Instruction 031 B1: Open always opens the arrangement itself first */}
                    <button
                      className="text-[11px] text-teal-600 hover:underline whitespace-nowrap"
                      onClick={() => setDetailTargetId(r.arr.id)}
                      data-testid={`button-open-${r.arr.id}`}
                    >
                      Open →
                    </button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

      {/* Instruction 031 B1 — arrangement detail: arrangement first, bars as children */}
      {detailTargetId != null && (() => {
        const r = rows.find(x => x.arr.id === detailTargetId)
          ?? (arrangements as RegisterArrangement[]).filter(a => a.id === detailTargetId).map(a => ({
            arr: a,
            allocs: allocations.filter(al => al.arrangementId === a.id),
            linkedQty: allocations.filter(al => al.arrangementId === a.id).reduce((s, al) => s + Number(al.allocatedQty), 0),
          }))[0];
        if (!r) return null;
        const a = r.arr as RegisterArrangement;
        const uom = a.uom ?? "CUM";
        const latestStatusEvent = latestRecordedArrangementStatusChange(a.revisionHistory, a.status);
        const endDateCorrection = endDateCorrectionQuery.data?.id === a.id
          ? endDateCorrectionQuery.data.endDateCorrection
          : null;
        const correctionRecordedAt = endDateCorrection?.recordedAt
          ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })
              .format(new Date(endDateCorrection.recordedAt))
          : null;
        const canCorrectEndDate = !!user?.isOwner
          && ["completed", "cancelled"].includes(a.status)
          && latestStatusEvent?.status === a.status;
        const arrangementStartDate = a.actualStartDate ?? a.plannedStartDate ?? a.mobilisationDate ?? "";
        return (
          <Dialog open onOpenChange={o => { if (!o) setDetailTargetId(null); }}>
            <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto" data-testid="arrangement-detail">
              <DialogHeader>
                <DialogTitle className="text-base">
                  {a.materialLabel ?? `Arrangement #${a.id}`}
                </DialogTitle>
                <p className="text-[12px] text-slate-500">
                  {(a.arrangementType ?? "").replace(/_/g, " ")} · <ArrangementStatusBadge status={a.status} />
                </p>
              </DialogHeader>
              <div className="space-y-3 text-[12px]">
                <ArrangementTripRatesView rates={a.tripRates} />
                <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                  <div><span className="text-slate-500">Agency:</span> {a.agencyName ?? "—"}</div>
                  <div><span className="text-slate-500">Allocated:</span> <span className="font-mono">{Number(a.allocatedQty).toLocaleString()} {uom}</span></div>
                  <div className="col-span-2"><span className="text-slate-500">Applicable Scope:</span> {applicableScopeLabel(a)}</div>
                  {latestStatusEvent && (
                    <div className="col-span-2" data-testid="latest-arrangement-status-event">
                      <span className="text-slate-500">Effective status:</span>{" "}
                      {String(latestStatusEvent.status).replace(/_/g, " ")} from {latestStatusEvent.effectiveFrom}
                      <span className="text-slate-400"> · recorded {String(latestStatusEvent.recordedAt ?? "").slice(0, 10)}</span>
                    </div>
                  )}
                  {endDateCorrection && (
                    <div className="col-span-2 text-slate-600" data-testid="end-date-correction-audit">
                      End date corrected from {endDateCorrection.oldEndDate} to {endDateCorrection.newEndDate}
                      {` · by ${endDateCorrection.userName || "Unknown"}${correctionRecordedAt ? ` · ${correctionRecordedAt}` : ""}`}
                    </div>
                  )}
                </div>
                {canCorrectEndDate && (
                  <div className="rounded border border-amber-300 bg-amber-50 p-2.5 space-y-2" data-testid="correct-arrangement-end-date">
                    {correctingEndDateId === a.id ? (
                      <>
                        <label className="block text-[11px] text-amber-900">
                          Last working day
                          <Input
                            type="date"
                            className="mt-1 h-8 w-44"
                            min={String(arrangementStartDate).slice(0, 10) || undefined}
                            value={correctedEndDate}
                            onChange={event => setCorrectedEndDate(event.target.value)}
                            data-testid="input-correct-arrangement-end-date"
                          />
                        </label>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            className="h-8"
                            disabled={!correctedEndDate || correctEndDateMutation.isPending}
                            onClick={() => correctEndDateMutation.mutate({ arrangementId: a.id, lastWorkingDay: correctedEndDate })}
                            data-testid="button-save-corrected-arrangement-end-date"
                          >
                            {correctEndDateMutation.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                            Save end date
                          </Button>
                          <Button size="sm" variant="outline" className="h-8" onClick={() => { setCorrectingEndDateId(null); setCorrectedEndDate(""); }}>
                            Cancel
                          </Button>
                        </div>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8"
                        disabled={endDateCorrectionQuery.isLoading}
                        onClick={() => {
                          setCorrectedEndDate(endDateCorrection?.newEndDate || latestStatusEvent!.effectiveFrom);
                          setCorrectingEndDateId(a.id);
                        }}
                        data-testid="button-correct-arrangement-end-date"
                      >
                        Correct end date
                      </Button>
                    )}
                  </div>
                )}
                {canSetArrangementOutcome
                  && a.status === "cancelled"
                  && !hasRecordedArrangementStatusChange(a.revisionHistory, "cancelled")
                  && (
                  <div className="rounded border border-amber-300 bg-amber-50 p-2.5 space-y-2" data-testid="legacy-status-effective-date">
                    <p className="font-semibold text-amber-900">Confirm historical effective date</p>
                    <p className="text-[11px] text-amber-800">Adds an append-only status event. It does not edit or remove earlier history.</p>
                    <div className="flex gap-2 flex-wrap items-end">
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Effective from</label>
                        <Input type="date" className="h-8 w-40" value={legacyEffectiveFrom} onChange={e => setLegacyEffectiveFrom(e.target.value)} data-testid="input-legacy-status-effective-from" />
                      </div>
                      <div className="flex-1 min-w-[220px]">
                        <label className="block text-[11px] text-slate-600 mb-1">Reason / reference</label>
                        <Input className="h-8" value={legacyEffectiveReason} onChange={e => setLegacyEffectiveReason(e.target.value)} placeholder={a.status === "cancelled" ? "Cancellation reason or reference" : "Status reason or reference"} data-testid="input-legacy-status-reason" />
                      </div>
                      <Button
                        size="sm"
                        className="h-8"
                        disabled={!legacyEffectiveFrom || legacyStatusMutation.isPending}
                        onClick={() => legacyStatusMutation.mutate({ arrangementId: a.id, status: a.status })}
                        data-testid="button-confirm-legacy-status-effective-date"
                      >
                        {legacyStatusMutation.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}
                        Confirm date
                      </Button>
                    </div>
                  </div>
                  )}

                <div className="space-y-1">
                  <p className="font-semibold text-slate-700">
                    Programme Coverage — {r.allocs.length} bar{r.allocs.length !== 1 ? "s" : ""} · {Number(r.linkedQty).toLocaleString()} {uom} allocated
                  </p>
                  {r.allocs.length === 0 && (
                    <p className="text-slate-400">Not linked to any programme bar{a.reachLabel ? ` — legacy scope: ${a.reachLabel}` : ""}.</p>
                  )}
                  {r.allocs.length > 0 && (
                    <div className="space-y-2" data-testid="detail-bar-list">
                      {evidenceError && (
                        <div className="flex items-center justify-between gap-3 rounded border border-rose-300 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-800" role="alert" data-testid="execution-evidence-error">
                          <span><strong>Execution evidence unavailable.</strong> Derived DPR and trip values could not be refreshed.</span>
                          <Button type="button" variant="outline" size="sm" className="h-6 shrink-0 border-rose-300 bg-rose-50 px-2 text-[11px] text-rose-800 hover:bg-rose-100" onClick={() => refetchEvidence()} data-testid="button-retry-execution-evidence">Retry</Button>
                        </div>
                      )}
                      {r.allocs.map(al => {
                        const b = barById.get(al.programmeBarId);
                        const label = b ? (b.reachLabel || (b.chainageFrom != null ? `Ch ${b.chainageFrom}–${b.chainageTo}` : `Bar #${b.id}`)) : `Bar #${al.programmeBarId}`;
                        const evidence = evidenceByBar.get(al.programmeBarId);
                        const hasWarnings = (evidence?.warnings.length ?? 0) > 0;
                        return (
                          <div key={al.id} className={`rounded border ${hasWarnings ? "border-amber-300 bg-amber-50/50" : "border-slate-200 bg-slate-50/40"} p-2.5`} data-testid={`detail-bar-${al.programmeBarId}`}>
                            <div className="flex items-start gap-2">
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-semibold text-slate-700">{label}</span>
                                  {b?.side && <span className="rounded bg-slate-100 border border-slate-200 px-1 text-[10px] uppercase">{b.side}</span>}
                                  {b?.chainageFrom != null && <span className="text-slate-500 font-mono text-[10px]">Ch. {b.chainageFrom}–{b.chainageTo}</span>}
                                  <span className="rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">Arrangement: {a.status.replace(/_/g, " ")}</span>
                                </div>
                                <div className="mt-1 grid grid-cols-2 md:grid-cols-5 gap-x-3 gap-y-1 text-[11px]">
                                  <span><b className="text-slate-500">Allocated</b><br /><strong className="font-mono">{Number(evidence?.allocatedQty ?? al.allocatedQty).toLocaleString()} {evidence?.allocationUom ?? uom}</strong></span>
                                  <span><b className="text-slate-500">DPR executed</b><br /><strong className="font-mono text-teal-800">{evidence ? evidence.dprExecutedQty.toLocaleString() : "—"} {uom}</strong></span>
                                  <span><b className="text-slate-500">Balance</b><br /><strong className={`font-mono ${evidence?.balanceVsAllocation == null ? "text-slate-500" : "text-slate-800"}`}>{evidence?.balanceVsAllocation == null ? "Review" : `${evidence.balanceVsAllocation.toLocaleString()} ${uom}`}</strong></span>
                                  <span><b className="text-slate-500">Trips</b><br /><strong className="font-mono">{evidence ? evidence.tripCount : "—"}</strong>{evidence?.tripOriginal.length ? <small className="block text-slate-500">{evidence.tripOriginal.map(t => `${t.quantity.toLocaleString()} ${t.uom}`).join(" + ")}{evidence.tripConvertedCum != null ? ` = ${evidence.tripConvertedCum.toLocaleString()} Cum` : " = review Cum"}</small> : null}</span>
                                  <span><b className="text-slate-500">DPR − trips</b><br /><strong className={`font-mono ${evidence?.varianceCum != null && Math.abs(evidence.varianceCum) > 0.01 ? "text-amber-800" : "text-slate-700"}`}>{evidence?.varianceCum == null ? "Review" : `${evidence.varianceCum.toLocaleString()} CUM`}</strong></span>
                                </div>
                                <div className="mt-1 text-[10px] text-slate-500">Balance source: DPR executed quantity{evidence?.tripConvertedCum != null ? " · trip conversion shown for reconciliation" : ""}</div>
                                {evidenceLoading && <div className="mt-1 h-3 w-40 rounded bg-slate-200 animate-pulse" />}
                                {hasWarnings && <div className="mt-1.5 space-y-0.5 text-[10px] font-medium text-amber-800">{evidence?.warnings.map(warning => <div key={warning}>Review: {warning}</div>)}</div>}
                              </div>
                              {b && <button className="text-[11px] text-teal-700 hover:underline shrink-0" onClick={() => { setDetailTargetId(null); setOpenPanel({ barId: b.id, boqItemId: al.boqItemId, label, qty: Number(b.plannedQty ?? 0), unit: b.unit ?? uom }); }} data-testid={`button-open-bar-${al.programmeBarId}`}>Open bar →</button>}
                            </div>
                            {canSetArrangementOutcome && <div className="mt-2 border-t border-slate-200 pt-2"><ArrangementOutcomeControl projectId={projectId} programmeBarId={al.programmeBarId} defaultUom={uom} /></div>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex gap-2 pt-1">
                  {canEditArrangements && (
                    <Button size="sm" className="h-7 text-[11px]" onClick={() => { setDetailTargetId(null); setEditTarget(a); }} data-testid="button-edit-arrangement">
                      Edit arrangement
                    </Button>
                  )}
                  {canShowExecutionArrangementApprove(a.status, canEditArrangements) && (
                    <>
                      <Input type="date" className="h-7 w-36 text-[11px]" value={approvalEffectiveFrom} onChange={e => setApprovalEffectiveFrom(e.target.value)} aria-label="Approval effective from" />
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px] text-emerald-700 border-emerald-300 hover:bg-emerald-50"
                        disabled={approvalMutation.isPending || !approvalEffectiveFrom}
                        onClick={() => approvalMutation.mutate({ arrangementId: a.id, effectiveFrom: approvalEffectiveFrom })}
                        data-testid="button-approve-arrangement"
                      >
                        {approvalMutation.isPending
                          ? <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                          : <Check className="w-3 h-3 mr-1" />}
                        Approve
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setDetailTargetId(null)}>Close</Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        );
      })()}

      {openPanel && (
        <BarArrangementPanel
          open={!!openPanel}
          onClose={() => setOpenPanel(null)}
          projectId={projectId}
          barId={openPanel.barId}
          boqItemId={openPanel.boqItemId}
          barLabel={openPanel.label}
          barPlannedQty={openPanel.qty}
          unit={openPanel.unit}
        />
      )}
      {createItem && (
        <EarthworkArrangementDialog
          open={!!createItem}
          onClose={() => { setCreateItemId(null); setShowCreatePicker(false); }}
          onSaved={() => invalidateArrangementQueries(queryClient, projectId)}
          projectId={projectId}
          boqItemId={createItem.id}
          materialLabel={boqItemDisplayName(createItem as any)}
          boqQty={Number(createItem.currentQty ?? 0)}
          contractQty={Number(createItem.currentQty ?? 0)}
          workCategory={createCategory}
          bituminousItemType={createItemType}
          uom={createItem.canonicalUnit ?? createItem.unit ?? undefined}
        />
      )}
      {editTarget && (
        <EarthworkArrangementDialog
          open={!!editTarget}
          onClose={() => setEditTarget(null)}
          onSaved={() => invalidateArrangementQueries(queryClient, projectId)}
          projectId={projectId}
          boqItemId={editTarget.boqItemId}
          materialLabel={editTarget.materialLabel ?? `Arrangement #${editTarget.id}`}
          contractQty={(() => {
            // Batch 02: contract qty for the reference panel (undefined until
            // the items query resolves — the panel simply stays hidden).
            const it = editTarget.boqItemId != null ? allItems.find(i => i.id === editTarget.boqItemId) : undefined;
            const q = Number(it?.currentQty ?? NaN);
            return isFinite(q) && q > 0 ? q : undefined;
          })()}
          editArrangement={editTarget as any}
          workCategory={(editTarget.workCategory as "earthwork" | "bituminous") ?? "earthwork"}
          bituminousItemType={editTarget.bituminousItemType ?? null}
        />
      )}
    </div>
  );
}
