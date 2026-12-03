import { useMemo, useState } from "react";
import { useDpr } from "@/hooks/use-dprs";
import { Link, useRoute, useLocation, useSearch } from "wouter";
import { ChevronLeft, Loader2, Printer, Edit, Trash2 } from "lucide-react";
import { ReportHeader } from "@/components/ReportHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/lib/auth-context";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { refreshDprDerivedQueries } from "@/lib/dprQueryInvalidation";
import { InsufficientDieselDialog, parseInsufficientPlantStock, type InsufficientPlantStockPayload } from "@/components/InsufficientDieselDialog";
import { useToast } from "@/hooks/use-toast";
import { DprPhotoGroups } from "@/components/DprPhotoGroups";
import type { EquipmentMasterType, Personnel, Site } from "@shared/schema";
import { boqItemDisplayText as boqItemDisplayName } from "@shared/boqItemName";
import { dprMeasurementSummary, resolveBoqDisplayUnit } from "@shared/dprGeometry";
import { ActivityReceiptStrip } from "@/components/ActivityReceiptStrip";
import { DprEquipmentReadOnlyRow, DprEquipmentReadOnlyTable } from "@/components/DprEquipmentReadOnlyRow";
import { useDprEquipmentPerformance } from "@/hooks/use-dpr-equipment-performance";
import { hasCompleteDprPerformanceContext, resolveDprActualEfficiency } from "@/lib/dprEquipmentEfficiency";
import { DprActivityReadOnly } from "@/components/DprActivityReadOnly";
import { DprMaterialsReceived } from "@/components/DprMaterialsReceived";
import { DprSiteActivitiesReadOnly } from "@/components/DprSiteActivitiesReadOnly";
import { LabourWorkerNamesReadOnly } from "@/components/LabourWorkerNames";
import { LabourBlocksSection, type LabourBlockDraft } from "@/components/LabourBlocksSection";
import { combinedLabourTotals } from "@shared/labourBlocks";
import { visibleEquipmentRows } from "@shared/equipmentUsage";
import { formatDprReference } from "@/lib/dprReference";
import { DPR_REGISTER_PATH, resolveReturnTo, withReturnTo } from "@/lib/progressReportNav";

export default function DprDetails() {
  const [, params] = useRoute("/dpr/:id");
  const [, setLocation] = useLocation();
  const search = useSearch();
  const returnTo = resolveReturnTo(search, DPR_REGISTER_PATH);
  const id = parseInt(params?.id || "0");
  const { data: dpr, isLoading, error } = useDpr(id);
  const { featureCan, user } = useAuth();
  const canEdit = featureCan("dpr", "edit");
  const canDelete = featureCan("dpr", "cancel");
  const canViewPerformance = featureCan("reports", "view") && featureCan("equipment_usage", "view");
  const completePerformanceContext = hasCompleteDprPerformanceContext(user);
  const performance = useDprEquipmentPerformance(dpr, canViewPerformance, user?.id, completePerformanceContext);
  const { toast } = useToast();
  const { data: personnelList = [] } = useQuery<Personnel[]>({ queryKey: ["/api/personnel"] });
  const { data: dprLabTests = [] } = useQuery<any[]>({
    queryKey: ["/api/lab-tests/dpr", id],
    queryFn: async () => {
      const response = await fetch(`/api/lab-tests/dpr/${id}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load related tests.");
      return response.json();
    },
    enabled: !!dpr,
  });

  const { data: equipmentList = [] } = useQuery<EquipmentMasterType[]>({
    queryKey: ["/api/plant-module/equipment", "all"],
    queryFn: async () => {
      const res = await fetch("/api/plant-module/equipment?includeInactive=true", { credentials: "include" });
      return res.json();
    },
  });

  // Keep persisted legacy rows editable, but do not turn the historical
  // start-time auto-prefill shape into an Operating entry in this read view.
  // Child evidence (allocations, segments, and breakdowns) remains visible.
  const logIds = (dpr?.equipment ?? []).map((row: any) => Number(row.id)).filter(Number.isInteger).join(",");
  const { data: linkedBreakdowns = [] } = useQuery<any[]>({
    queryKey: ["/api/maintenance/logs", "dpr_log", logIds],
    queryFn: async () => {
      const res = await fetch(`/api/maintenance/logs?sourceType=dpr_log&sourceRecordIds=${encodeURIComponent(logIds)}`, { credentials: "include" });
      return res.ok ? res.json() : [];
    },
    enabled: logIds.length > 0,
  });
  const visibleEquipment = useMemo(
    () => visibleEquipmentRows<any>((dpr as any)?.equipment?.map((row: any) => ({
      ...row,
      breakdowns: row.breakdowns ?? linkedBreakdowns.filter(log => Number(log.sourceRecordId) === Number(row.id)),
    }))),
    [dpr, linkedBreakdowns],
  );
  const isActiveDraft = dpr?.dprStatus === "draft" && !dpr.isDeleted && !dpr.isCancelled && !dpr.isSuperseded;
  const labourTotals = combinedLabourTotals(
    (dpr?.labour ?? []).map((row: any) => row.count),
    dpr?.labourBlocks ?? [],
  );

  // BOQ item lookup for progress entries — chain: sites → boq project → items
  const { data: sites = [] } = useQuery<Site[]>({
    queryKey: ["/api/sites"],
    enabled: !!dpr,
  });

  const dprSiteId = useMemo(() => {
    if (!dpr || !sites.length) return null;
    // Strip decoration added to site name on edit/clone:
    // e.g. "SITE NAME – Edited by Admin – 19 Jun 2026 08:00" → "SITE NAME"
    const baseSite = dpr.site
      .replace(/\s*[-–—:]\s*(Edited by|Copy by)\s+.*/i, "")
      .trim()
      .toUpperCase();
    return sites.find((s) => s.name.toUpperCase() === baseSite)?.id ?? null;
  }, [dpr, sites]);
  const resolvedDprSiteName = useMemo(
    () => sites.find((site) => site.id === dprSiteId)?.name ?? dpr?.site ?? "",
    [sites, dprSiteId, dpr?.site],
  );

  const { data: siteBoqProjects = [] } = useQuery<any[]>({
    queryKey: ["/api/boq/projects", { siteId: dprSiteId }],
    queryFn: async () => {
      const res = await fetch(`/api/boq/projects?siteId=${dprSiteId}`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: dprSiteId != null,
  });

  const boqProjectId = siteBoqProjects[0]?.id ?? null;

  const { data: siteBoqItems = [] } = useQuery<any[]>({
    queryKey: ["/api/boq/projects", boqProjectId, "items"],
    queryFn: async () => {
      const res = await fetch(`/api/boq/projects/${boqProjectId}/items`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: boqProjectId != null,
  });

  const boqItemMap = useMemo(() => {
    const map = new Map<number, { itemCode: string | null; description: string; displayName: string | null; itemName: string | null; canonicalDisplayName: string | null; unit: string | null; canonicalUnit: string | null; dprMeasurementMethod: string | null; dprConversionFactor: number | null }>();
    for (const item of siteBoqItems) {
      map.set(item.id, {
        itemCode: item.itemCode ?? null,
        description: item.description,
        displayName: (item as any).displayName ?? null,
        itemName: item.itemName ?? null,
        canonicalDisplayName: (item as any).canonicalDisplayName ?? null,
        // Batch 04: measurement profile for the shared measurement summary
        unit: item.unit ?? null,
        canonicalUnit: (item as any).canonicalUnit ?? null,
        dprMeasurementMethod: (item as any).dprMeasurementMethod ?? null,
        dprConversionFactor: (item as any).dprConversionFactor ?? null,
      });
    }
    return map;
  }, [siteBoqItems]);

  // 06M-B: structured shortage from the server's plant-stock diesel guard
  const [dieselShortage, setDieselShortage] = useState<InsufficientPlantStockPayload | null>(null);

  const cloneMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", `/api/dprs/${id}/clone`, {});
      return response.json();
    },
    onSuccess: async (newDpr) => {
      await refreshDprDerivedQueries(queryClient);
      toast({
        title: "Report Cloned",
        description: "A copy has been created for editing. Redirecting...",
      });
      setLocation(`/dpr/${newDpr.id}`);
    },
    onError: (error: any) => {
      const shortage = parseInsufficientPlantStock(error);
      if (shortage) { setDieselShortage(shortage); return; }
      toast({
        title: "Error",
        description: "Failed to clone report",
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("DELETE", `/api/dprs/${id}`);
    },
    onSuccess: async () => {
      await refreshDprDerivedQueries(queryClient);
      toast({
        title: "Report Deleted",
        description: "The report has been deleted.",
      });
      setLocation("/");
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to delete report",
        variant: "destructive",
      });
    },
  });

  const handleEditClick = () => {
    cloneMutation.mutate();
  };

  const handleDeleteClick = () => {
    if (confirm("Are you sure you want to delete this report? This cannot be undone.")) {
      deleteMutation.mutate();
    }
  };

  if (isLoading) return <div className="flex justify-center p-20"><Loader2 className="animate-spin w-8 h-8" /></div>;
  if (error || !dpr) return <div className="p-20 text-center text-red-500">Failed to load report.</div>;

  // Group materials by Material + UOM + Supplier for detailed abstract
  const materialAbstract = dpr.materials.reduce((acc: any[], m: any) => {
    const key = `${m.material}|${m.uom}|${m.supplier || 'Unknown'}`;
    const existing = acc.find(item => item.key === key);
    if (existing) {
      existing.totalQty += m.quantity || 0;
      existing.trips += 1;
    } else {
      acc.push({
        key,
        material: m.material,
        uom: m.uom,
        supplier: m.supplier || 'Unknown',
        totalQty: m.quantity || 0,
        trips: 1,
      });
    }
    return acc;
  }, []);

  return (
    <div className="max-w-5xl mx-auto space-y-8 animate-in fade-in duration-300 print:p-0">
      <InsufficientDieselDialog payload={dieselShortage} onClose={() => setDieselShortage(null)} />
      {/* Header Actions */}
      <div className="flex items-center justify-between print:hidden flex-col md:flex-row gap-4">
        <div className="flex items-center gap-4">
          <Link href="/">
            <Button variant="ghost" size="icon" data-testid="button-back">
              <ChevronLeft className="w-5 h-5" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-bold font-display">
                Report Details <span className="text-primary whitespace-nowrap">· {formatDprReference(dpr.id)}</span>
              </h1>
              {(dpr as any).dprStatus === "draft" ? (
                <Badge variant="destructive" data-testid="badge-dpr-draft">Draft — not submitted</Badge>
              ) : (
                <Badge variant="secondary" data-testid="badge-dpr-submitted">Submitted</Badge>
              )}
            </div>
            {user?.fullName && (
              <p className="text-sm text-muted-foreground mt-1">
                {user.isOwner ? "Owner" : user.fullName}
              </p>
            )}
          </div>
        </div>
        <div className="flex gap-2 flex-wrap justify-end">
          {canEdit && isActiveDraft ? (
            <Button
              variant="secondary"
              size="sm"
              className="gap-2"
              onClick={() => setLocation(withReturnTo(`/site/edit/${id}`, `/dpr/${id}?returnTo=${encodeURIComponent(returnTo)}`))}
              data-testid="button-open-draft-sections"
            >
              Open sections
            </Button>
          ) : canEdit && (
            <Button
              variant="secondary"
              size="sm"
              className="gap-2"
              onClick={handleEditClick}
              disabled={cloneMutation.isPending}
              data-testid="button-edit-dpr"
            >
              <Edit className="w-4 h-4" />
              {cloneMutation.isPending ? "Cloning..." : "Edit Report"}
            </Button>
          )}
          {canDelete && (
            <Button
              variant="destructive"
              size="sm"
              className="gap-2"
              onClick={handleDeleteClick}
              disabled={deleteMutation.isPending}
              data-testid="button-delete-dpr"
            >
              <Trash2 className="w-4 h-4" />
              {deleteMutation.isPending ? "Deleting..." : "Delete Report"}
            </Button>
          )}
          <Button variant="outline" onClick={() => window.print()} className="gap-2" data-testid="button-print">
            <Printer className="w-4 h-4" /> Print
          </Button>
        </div>
      </div>

      {/* Report Info Header with HLC Logo */}
      <ReportHeader 
        dprId={dpr.id}
        date={dpr.date} 
        site={dpr.site} 
        engineer={dpr.engineer}
        submittedAt={(dpr as any).submittedAt || undefined}
        dprStatus={(dpr as any).dprStatus}
        createdAt={(dpr as any).createdAt}
        authorName={(dpr as any).authorName}
        lastEditedAt={(dpr as any).lastEditedAt}
        lastEditedByName={(dpr as any).lastEditedByName}
        submittedByName={(dpr as any).submittedByName}
        workType={(dpr as any).workType}
      />

      {/* Work done */}
      <Card>
        <CardHeader>
          <CardTitle>Work done</CardTitle>
        </CardHeader>
        <CardContent>
          {dpr.progress.length === 0 ? (
            <p className="text-muted-foreground italic">No activities recorded.</p>
          ) : (
            <div className="space-y-2">
                {dpr.progress.map((item: any, i: number) => {
                  const boqItem = item.boqItemId != null ? boqItemMap.get(item.boqItemId) ?? null : null;
                  const m = dprMeasurementSummary(item, boqItem);
                  return (
                    <DprActivityReadOnly
                      key={item.entryKey ?? item.id ?? i}
                      item={item}
                      index={i}
                      boqItem={boqItem}
                      personnelNames={item.personnelIds?.map((personId: number) => personnelList.find((person) => person.id === personId)?.name).filter(Boolean).join(", ")}
                    >
                      {boqProjectId != null && item.boqItemId != null && (
                        <ActivityReceiptStrip
                          siteName={resolvedDprSiteName}
                          date={dpr.date}
                          boqProjectId={boqProjectId}
                          boqItemId={item.boqItemId}
                          programmeBarId={item.programmeBarId ?? null}
                          persistedArrangementId={item.earthworkArrangementId ?? null}
                          executedQty={m.boqQty ?? null}
                          executedUom={m.boqUom ?? resolveBoqDisplayUnit(boqItem) ?? null}
                          activityMaterialHint={boqItem ? boqItemDisplayName(boqItem) : item.activity}
                          readOnly
                          testIdPrefix={`dpr-detail-${item.entryKey ?? i}`}
                        />
                      )}
                    </DprActivityReadOnly>
                  );
                })}
            </div>
          )}
        </CardContent>
      </Card>

      <DprSiteActivitiesReadOnly activities={(dpr as any).siteActivities ?? []} />

      <Card>
        <CardHeader><CardTitle>Tests</CardTitle></CardHeader>
        <CardContent>
          {dprLabTests.length === 0 ? <p className="text-muted-foreground italic">No tests recorded for this site and date.</p> : (
            <div className="space-y-2">
              {dprLabTests.map(test => (
                <div key={test.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 text-sm last:border-0">
                  <div>
                    <strong>{test.testNo} · {test.testName}</strong>
                    <p>{test.itemLabel ? String(test.itemLabel).toLocaleUpperCase() : "No BOQ item"} · {test.layer || "Layer not set"}{test.layerNo != null ? ` · Layer ${test.layerNo}` : ""} · {test.chainageFrom == null ? "—" : formatOurChainage(test.chainageFrom)}{test.chainageTo == null ? "" : `–${formatOurChainage(test.chainageTo)}`}</p>
                    <p>Site engineer: {test.siteEngineerName ? String(test.siteEngineerName).toLocaleUpperCase() : "—"} · Sampled by: {test.sampledByName ? String(test.sampledByName).toLocaleUpperCase() : "—"} · Tested by: {test.testedByName ? String(test.testedByName).toLocaleUpperCase() : "—"}</p>
                    {test.testType.startsWith("field_density") && <p>Compaction: {test.results?.pits?.map((pit: any) => `${pit.compactionPercent ?? "—"}%`).join(", ") || "—"}</p>}
                    {test.testType === "cbr" && <p>CBR: {test.results?.reportedCbrPercent ?? "—"}%</p>}
                  </div>
                  <span className="border px-2 py-1 font-bold">{String(test.verdict ?? "na").toUpperCase()}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Two Column Layout for Resources */}
      <div className="grid grid-cols-1 gap-8">
        <Card>
          <CardHeader>
            <CardTitle>Equipment Log</CardTitle>
          </CardHeader>
          <CardContent>
            {visibleEquipment.length === 0 ? (
              <p className="text-muted-foreground italic">No equipment usage recorded.</p>
            ) : (
              <DprEquipmentReadOnlyTable rows={visibleEquipment} equipmentFor={row => equipmentList.find(entry => entry.id === row.equipmentId)}
                canonicalFor={row => resolveDprActualEfficiency({
                  dpr, row, report: performance.data, canView: canViewPerformance, hasCompleteContext: completePerformanceContext,
                  isLoading: performance.isLoading || performance.isFetching, error: performance.error,
                })}>
                  {visibleEquipment.map((item: any, i: number) => (
                    <DprEquipmentReadOnlyRow
                      key={item.id ?? i}
                      row={item}
                      equipment={item.equipmentId ? equipmentList.find((entry) => entry.id === item.equipmentId) : null}
                      index={i}
                       linkedRows={linkedBreakdowns.filter(log => Number(log.sourceRecordId) === Number(item.id))}
                       canonical={resolveDprActualEfficiency({
                         dpr, row: item, report: performance.data, canView: canViewPerformance, hasCompleteContext: completePerformanceContext,
                         isLoading: performance.isLoading || performance.isFetching, error: performance.error,
                       })}
                      boqItems={siteBoqItems}
                      programmeBars={(dpr.progress ?? []).flatMap((entry: any) => entry.programmeBarId != null && entry.boqItemId != null ? [{
                        id: Number(entry.programmeBarId),
                        boqItemId: Number(entry.boqItemId),
                        reachLabel: [entry.chainageFrom, entry.chainageTo].filter(Boolean).join("–") || null,
                        side: entry.side || null,
                      }] : [])}
                    />
                  ))}
              </DprEquipmentReadOnlyTable>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Labour Strength</CardTitle>
          </CardHeader>
          <CardContent>
             {dpr.labour.length === 0 ? (
              <p className="text-muted-foreground italic">No labour recorded.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Category</TableHead>
                    <TableHead>Gender</TableHead>
                    <TableHead className="text-right">Count</TableHead>
                     <TableHead className="text-right">Hours</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dpr.labour.map((item: any, i: number) => (
                    <TableRow key={i} data-testid={`row-labour-${i}`}>
                      <TableCell>{item.category}<LabourWorkerNamesReadOnly row={item} /></TableCell>
                      <TableCell>{item.gender}</TableCell>
                      <TableCell className="text-right font-mono font-bold">{item.count}</TableCell>
                       <TableCell className="text-right font-mono">{item.hours == null ? "" : `${item.hours} h`}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <p className="mt-3 text-sm font-medium" data-testid="dpr-labour-combined-total">
              Total recorded: {labourTotals.totalCount} workers
              ({labourTotals.legacyCount} earlier + {labourTotals.blockCount} in labour blocks) · {labourTotals.manDays.toFixed(2)} man-days recorded in labour blocks
            </p>
          </CardContent>
        </Card>
        {(dpr.labourBlocks ?? []).length > 0 && <Card>
          <CardHeader><CardTitle>Contractor and individual labour</CardTitle></CardHeader>
          <CardContent>
            <LabourBlocksSection sourceType="dpr" blocks={dpr.labourBlocks as LabourBlockDraft[]}
              onChange={() => {}} disabled />
          </CardContent>
        </Card>}
      </div>

      {/* Materials Log */}
      <Card>
        <CardHeader>
          <CardTitle>Materials Log</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <DprMaterialsReceived site={dpr.site} date={dpr.date} />
          <section className="border-t pt-4" aria-label="Materials consumed / issued">
            <h3 className="font-semibold mb-2">Materials consumed / issued</h3>
            <p className="text-sm text-muted-foreground mb-4">Bulk vehicle deliveries are tracked separately in Materials Received.</p>
            {dpr.materials.length === 0 ? (
              <p className="text-muted-foreground italic">No materials consumed or issued recorded.</p>
            ) : (
              <div>
                <h4 className="font-medium mb-4">Supplier breakdown</h4>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Material</TableHead>
                      <TableHead>UOM</TableHead>
                      <TableHead>Supplier</TableHead>
                      <TableHead className="text-right">Total Quantity</TableHead>
                      <TableHead className="text-right">Trips</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {materialAbstract.map((item: any, i: number) => (
                      <TableRow key={i} data-testid={`row-material-abstract-${i}`}>
                        <TableCell className="font-medium">{item.material}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{item.uom}</Badge>
                        </TableCell>
                        <TableCell className="text-sm">{item.supplier}</TableCell>
                        <TableCell className="text-right font-semibold">{item.totalQty.toFixed(3)}</TableCell>
                        <TableCell className="text-right">{item.trips}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
        </CardContent>
      </Card>

      {/* Activity Photos */}
      <Card>
        <CardHeader>
          <CardTitle>Activity Photos</CardTitle>
        </CardHeader>
        <CardContent>
          <DprPhotoGroups
            dprId={dpr.id}
            progress={dpr.progress ?? []}
            allowDelete={canEdit}
            emptyText="No photos attached to this report."
          />
        </CardContent>
      </Card>
    </div>
  );
}

function formatOurChainage(value: unknown) {
  const km = Number(value);
  if (!Number.isFinite(km)) return "—";
  const meters = Math.round(km * 1000);
  return `${Math.floor(meters / 1000)}+${String(Math.abs(meters % 1000)).padStart(3, "0")}`;
}
