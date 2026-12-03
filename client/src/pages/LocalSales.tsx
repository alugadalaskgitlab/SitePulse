import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { format } from "date-fns";
import { Printer, Plus, Wallet } from "lucide-react";
import { HubShell } from "@/components/HubShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AttachmentUploader } from "@/components/AttachmentUploader";
import { AttachmentGallery } from "@/components/AttachmentGallery";
import { useAuth } from "@/lib/auth-context";
import { SavedByLine } from "@/components/SavedByLine";
import { useToast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";
import { localSaleTotals, localSaleMixTotal } from "@shared/localSales";

type SaleForm = {
  date: string; time: string; buyerName: string; buyerPhone: string; placeWork: string; buyerGstin: string;
  truckNumber: string; driverName: string; mixTemplateId: string; bitumenPercent: string; loadWeight: string;
  bitumenTankNumber: string; ldoTankNumber: string; ratePerMt: string; gstBill: boolean; gstPercent: string; remarks: string;
  reason: string;
  aggregateShares: Array<{ materialId: number; percent: string }> | null;
};

const localToday = () => {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  const local = new Date(now.getTime() - offset * 60_000);
  return { date: local.toISOString().slice(0, 10), time: local.toISOString().slice(11, 16) };
};

function emptyForm(gstPercent = 0): SaleForm {
  const now = localToday();
  return {
    ...now, buyerName: "", buyerPhone: "", placeWork: "", buyerGstin: "", truckNumber: "", driverName: "",
    mixTemplateId: "", bitumenPercent: "", loadWeight: "", bitumenTankNumber: "1", ldoTankNumber: "1",
    ratePerMt: "", gstBill: false, gstPercent: String(gstPercent), remarks: "", reason: "", aggregateShares: null,
  };
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char] ?? char));
}

function money(value: unknown) {
  return `₹${Number(value ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function requestJson(url: string, method = "GET", data?: unknown) {
  const response = await fetch(url, {
    method, credentials: "include",
    headers: data === undefined ? undefined : { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.message || "The request could not be completed.") as Error & { payload?: any };
    error.payload = result;
    throw error;
  }
  return result;
}

function saleAsForm(sale: any): SaleForm {
  return {
    date: sale.date, time: sale.time, buyerName: sale.buyerName, buyerPhone: sale.buyerPhone || "",
    placeWork: sale.placeWork || "", buyerGstin: sale.buyerGstin || "", truckNumber: sale.truckNumber,
    driverName: sale.driverName || "", mixTemplateId: String(sale.mixTemplateId),
    bitumenPercent: String(sale.bitumenPercent), loadWeight: String(sale.loadWeight),
    bitumenTankNumber: String(sale.bitumenTankNumber), ldoTankNumber: String(sale.ldoTankNumber),
    ratePerMt: String(sale.ratePerMt), gstBill: !!sale.gstBill,
    gstPercent: String(sale.gstPercent ?? 0), remarks: sale.remarks || "", reason: "",
    aggregateShares: sale.aggregateShares ? JSON.parse(sale.aggregateShares).map((row: any) => ({
      materialId: row.materialId, percent: String(row.percent),
    })) : null,
  };
}

export function LocalSaleMaterials({ preview, shares, bitumenPercent, pending, onChange, onReset }: {
  preview: any; shares: SaleForm["aggregateShares"]; bitumenPercent: string; pending: boolean;
  onChange: (materialId: number, percent: string) => void; onReset: () => void;
}) {
  const displayedShares = shares ?? preview.aggregateShares;
  const totals = localSaleMixTotal(Number(bitumenPercent), displayedShares.map((row: any) => ({
    materialId: row.materialId, percent: row.percent === "" ? NaN : Number(row.percent),
  })));
  return <div className="sm:col-span-2 space-y-2 text-sm">
    <div className="overflow-x-auto rounded border">
      <table className="w-full text-sm">
        <thead><tr className="border-b bg-muted/30 text-left">
          {["Material", "% of mix", "Quantity", "HLC has", "Short"].map(label => <th key={label} className="p-2 font-medium">{label}</th>)}
        </tr></thead>
        <tbody>{preview.rows.map((row: any) => {
          const aggregate = displayedShares.find((share: any) => share.materialId === row.materialId);
          const unit = row.uom === "Liters" ? "L" : row.uom;
          return <tr key={row.materialId} className="border-b last:border-0">
            <td className="p-2">{row.materialName}</td>
            <td className="p-2">{aggregate ? <Input aria-label={`${row.materialName} % of mix`} className="min-w-24"
              type="number" min="0" max="100" step="0.01"
              value={typeof aggregate.percent === "string" ? aggregate.percent : Number(aggregate.percent.toFixed(6))}
              onChange={event => onChange(row.materialId, event.target.value)} />
              : row.ldoNorm !== undefined ? `${row.ldoNorm} L/MT` : `${Number(bitumenPercent).toFixed(2)}%`}</td>
            <td className="whitespace-nowrap p-2">{pending ? "…" : `${Number(row.quantity).toFixed(3)} ${unit}`}</td>
            <td className="whitespace-nowrap p-2">{pending ? "…" : `${Number(row.available).toFixed(3)} ${unit}`}</td>
            <td className="whitespace-nowrap p-2">{pending ? "…" : row.shortfall > 0.000001
              ? <strong>{Number(row.shortfall).toFixed(3)} {unit}</strong> : "—"}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <p>Mix total: {totals.total.toFixed(2)}% (Bitumen {Number(bitumenPercent).toFixed(2)}% + Aggregates {totals.aggregatePercent.toFixed(2)}%)</p>
    {!totals.valid && <p role="alert" className="text-destructive">Mix must total 100%.</p>}
    <button type="button" className="text-primary underline" onClick={onReset}>Reset to template</button>
    {!pending && preview.rows.some((row: any) => row.shortfall > 0.000001) &&
      <p>Short items will be borrowed when you save.</p>}
  </div>;
}

export default function LocalSales() {
  const { featureCan, user } = useAuth();
  const { toast } = useToast();
  const canView = featureCan("local_sales", "view");
  const canAdd = featureCan("local_sales", "add");
  const canEdit = featureCan("local_sales", "edit");
  const canCancel = featureCan("local_sales", "cancel");
  const canPay = featureCan("local_sales", "add_payment");
  const canPrint = featureCan("local_sales", "print");
  const canBorrowEdit = featureCan("local_sales", "edit");
  const isOwner = !!user?.isOwner;
  const [tab, setTab] = useState<"sales" | "dues" | "borrowed">("sales");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [buyerFilter, setBuyerFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<SaleForm>(emptyForm());
  const [previewState, setPreviewState] = useState<{ key: string; templateId: string; data?: any; error?: string } | null>(null);
  const [shortage, setShortage] = useState<any>(null);
  const [borrowChoices, setBorrowChoices] = useState<Record<string, string>>({});
  const [paymentSale, setPaymentSale] = useState<any>(null);
  const [payment, setPayment] = useState({ date: localToday().date, amount: "", mode: "Cash", receivedBy: "Babu — K V Babu", referenceNo: "" });
  const [replacement, setReplacement] = useState<any>(null);
  const [replacementRows, setReplacementRows] = useState<any[]>([]);
  const [replacementQty, setReplacementQty] = useState("");
  const [cancelTarget, setCancelTarget] = useState<{ kind: "sale" | "borrowing"; row: any } | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [ownerGstSetting, setOwnerGstSetting] = useState("0");
  const previewBody = {
    mixTemplateId: Number(form.mixTemplateId), bitumenPercent: Number(form.bitumenPercent),
    loadWeight: Number(form.loadWeight), bitumenTankNumber: Number(form.bitumenTankNumber),
    ldoTankNumber: Number(form.ldoTankNumber),
    aggregateShares: form.aggregateShares?.map(row => ({ materialId: row.materialId, percent: row.percent === "" ? NaN : Number(row.percent) })) ?? null,
    ...(editing ? { saleId: editing.id } : {}),
  };
  const previewKey = JSON.stringify(previewBody);
  const previewReady = formOpen && !!form.mixTemplateId && form.bitumenPercent !== "" &&
    Number.isFinite(previewBody.bitumenPercent) && previewBody.bitumenPercent >= 0 && previewBody.bitumenPercent <= 100 &&
    previewBody.loadWeight > 0 && !!form.bitumenTankNumber && !!form.ldoTankNumber &&
    (previewBody.aggregateShares?.every(row => Number.isFinite(row.percent) && row.percent >= 0 && row.percent <= 100) ?? true);
  const previewCurrent = previewReady && previewState?.key === previewKey && !!previewState?.data;
  useEffect(() => {
    if (!previewReady) return;
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        const response = await fetch("/api/plant/local-sales/preview", {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
          body: previewKey, signal: controller.signal,
        });
        const data = await response.json();
        if (!controller.signal.aborted) setPreviewState(response.ok
          ? { key: previewKey, templateId: form.mixTemplateId, data }
          : { key: previewKey, templateId: form.mixTemplateId, error: data.message || "Could not preview materials." });
      } catch {
        if (!controller.signal.aborted) setPreviewState({ key: previewKey, templateId: form.mixTemplateId, error: "Could not preview materials." });
      }
    }, 300);
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [previewKey, previewReady]);

  const { data: options } = useQuery<any>({
    queryKey: ["/api/plant/local-sales/options"],
    queryFn: () => requestJson("/api/plant/local-sales/options"),
  });
  const listUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    if (buyerFilter.trim()) params.set("buyer", buyerFilter.trim());
    return `/api/plant/local-sales${params.size ? `?${params.toString()}` : ""}`;
  }, [dateFrom, dateTo, buyerFilter]);
  const { data: sales = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/plant/local-sales", dateFrom, dateTo, buyerFilter],
    queryFn: () => requestJson(listUrl),
    enabled: canView,
  });
  const { data: borrowings = [] } = useQuery<any[]>({
    queryKey: ["/api/plant/local-sales/borrowings"],
    queryFn: () => requestJson("/api/plant/local-sales/borrowings"),
      enabled: canView && tab === "borrowed",
  });
  useEffect(() => setOwnerGstSetting(String(options?.gstPercent ?? 0)), [options?.gstPercent]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/plant/local-sales"] });
    queryClient.invalidateQueries({ queryKey: ["/api/plant/local-sales/borrowings"] });
    queryClient.invalidateQueries({ queryKey: ["/api/plant-module/dispatches"] });
  };
  const saveMutation = useMutation({
    mutationFn: ({ id, data }: { id?: number; data: any }) => requestJson(
      id ? `/api/plant/local-sales/${id}` : "/api/plant/local-sales", id ? "PATCH" : "POST", data,
    ),
    onSuccess: result => {
      refresh();
      setFormOpen(false); setEditing(null); setShortage(null); setBorrowChoices({});
      toast({ title: `${result.saleNo ?? "Local sale"} saved` });
    },
    onError: (error: Error & { payload?: any }) => {
      if (error.payload?.needsConfirmation) {
        setShortage(error.payload);
        setBorrowChoices({});
        return;
      }
      toast({ title: "Could not save local sale", description: error.message, variant: "destructive" });
    },
  });
  const paymentMutation = useMutation({
    mutationFn: () => requestJson(`/api/plant/local-sales/${paymentSale.id}/payments`, "POST", {
      ...payment, amount: Number(payment.amount), referenceNo: payment.referenceNo || null,
    }),
    onSuccess: paymentRow => {
      refresh(); setPaymentSale(null);
      toast({ title: "Payment recorded", description: "Add an optional photo or receipt on the payment line." });
      queryClient.invalidateQueries({ queryKey: ["/api/plant/money-held"] });
      setPayment({ date: localToday().date, amount: "", mode: "Cash", receivedBy: "Babu — K V Babu", referenceNo: "" });
      setTimeout(() => document.getElementById(`payment-${paymentRow.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
    },
    onError: (error: Error) => toast({ title: "Could not add payment", description: error.message, variant: "destructive" }),
  });
  const cancelMutation = useMutation({
    mutationFn: () => cancelTarget?.kind === "sale"
      ? requestJson(`/api/plant/local-sales/${cancelTarget.row.id}`, "DELETE", { reason: cancelReason })
      : requestJson(`/api/plant/local-sales/borrowings/${cancelTarget?.row.id}/cancel`, "POST", { reason: cancelReason }),
    onSuccess: () => { refresh(); setCancelTarget(null); setCancelReason(""); toast({ title: "Cancelled with a reason recorded." }); },
    onError: (error: Error) => toast({ title: "Could not cancel", description: error.message, variant: "destructive" }),
  });
  const decisionMutation = useMutation({
    mutationFn: ({ id, decision }: { id: number; decision: "approved" | "party_will_replace" }) =>
      requestJson(`/api/plant/local-sales/borrowings/${id}/decision`, "POST", { decision }),
    onSuccess: () => { refresh(); toast({ title: "Borrowing updated" }); },
    onError: (error: Error) => toast({ title: "Could not update borrowing", description: error.message, variant: "destructive" }),
  });
  const replacementMutation = useMutation({
    mutationFn: () => requestJson(`/api/plant/local-sales/borrowings/${replacement.id}/replacements`, "POST", {
      receiptId: Number(replacement.receiptId), quantity: Number(replacementQty),
    }),
    onSuccess: () => { refresh(); setReplacement(null); toast({ title: "Receipt marked as replacement" }); },
    onError: (error: Error) => toast({ title: "Could not mark receipt", description: error.message, variant: "destructive" }),
  });
  const gstSettingMutation = useMutation({
    mutationFn: () => requestJson("/api/plant/local-sales/settings/gst-percent", "PUT", { gstPercent: Number(ownerGstSetting) }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/plant/local-sales/options"] }); toast({ title: "Local-sales GST setting saved." }); },
    onError: (error: Error) => toast({ title: "Could not save GST setting", description: error.message, variant: "destructive" }),
  });

  const visibleSales = useMemo(() => {
    let rows = sales;
    if (statusFilter !== "all") rows = rows.filter(sale => sale.paymentSummary?.state === statusFilter);
    if (tab === "dues") rows = rows.filter(sale => !sale.isCancelled && Number(sale.paymentSummary?.balance) > 0)
      .slice().sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    return rows;
  }, [sales, statusFilter, tab]);

  const openNew = () => {
    setPreviewState(null);
    setEditing(null); setForm(emptyForm(Number(options?.gstPercent) || 0)); setFormOpen(true);
  };
  const openEdit = (sale: any) => {
    setPreviewState(null);
    setEditing(sale); setForm(saleAsForm(sale)); setFormOpen(true);
  };
  const setField = (key: keyof SaleForm, value: string | boolean) => setForm(current => ({ ...current, [key]: value }));
  const rateTotals = form.loadWeight && form.ratePerMt
    ? localSaleTotals(Number(form.loadWeight), Number(form.ratePerMt), form.gstBill, Number(form.gstPercent) || 0)
    : null;
  const submitSale = (borrowFromPartyByMaterial?: Record<string, number>) => {
    if (!previewCurrent || !previewState?.data?.mixTotal.valid) return;
    const data = {
      ...form,
      buyerName: form.buyerName.trim().toUpperCase(), truckNumber: form.truckNumber.trim().toUpperCase(),
      buyerPhone: form.buyerPhone || null, placeWork: form.placeWork || null,
      buyerGstin: form.buyerGstin || null, driverName: form.driverName || null,
      mixTemplateId: Number(form.mixTemplateId), bitumenPercent: Number(form.bitumenPercent),
      loadWeight: Number(form.loadWeight), bitumenTankNumber: Number(form.bitumenTankNumber),
      ldoTankNumber: Number(form.ldoTankNumber), ratePerMt: Number(form.ratePerMt),
      gstPercent: Number(form.gstPercent) || 0, remarks: form.remarks || null,
      reason: form.reason || undefined,
      aggregateShares: previewState.data.aggregateShares,
      borrowFromPartyByMaterial: borrowFromPartyByMaterial
        ? Object.fromEntries(Object.entries(borrowFromPartyByMaterial).map(([key, value]) => [key, Number(value)]))
        : undefined,
    };
    saveMutation.mutate({ id: editing?.id, data });
  };

  const openReplacement = async (row: any) => {
    try {
      const data = await requestJson(`/api/plant/local-sales/borrowings/${row.id}/receipts`);
      setReplacementRows(data.receipts ?? []);
      setReplacement({ id: row.id, receiptId: "" });
      setReplacementQty(String(row.owed));
    } catch (error) {
      toast({ title: "Could not load matching receipts", description: (error as Error).message, variant: "destructive" });
    }
  };

  const printReceipt = async (sale: any) => {
    try {
      const data = await requestJson(`/api/plant/local-sales/${sale.id}/receipt`);
      const record = data.sale;
      const invoice = !!record.gstBill;
      const title = invoice ? "Tax invoice" : "Receipt / delivery slip";
      const payments = (data.payments ?? []).map((row: any) =>
        `<tr><td>${escapeHtml(row.date)}</td><td>${escapeHtml(row.mode)}</td><td>${escapeHtml(row.receivedBy)}</td><td class="right">${money(row.amount)}</td></tr>`
      ).join("");
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title} ${escapeHtml(record.saleNo)}</title>
        <style>@page{size:A5 portrait;margin:10mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#111;margin:0}
        h1{font-size:17px;margin:0 0 4px}h2{font-size:15px;border-bottom:1px solid #111;padding-bottom:5px;margin:8px 0}
        .muted{color:#444;font-size:10px}.line{display:flex;justify-content:space-between;gap:12px;padding:3px 0;border-bottom:1px dotted #bbb}
        table{width:100%;border-collapse:collapse;margin-top:8px}th,td{text-align:left;border-bottom:1px solid #bbb;padding:4px 3px;font-size:10px}.right{text-align:right}
        .total{font-weight:bold;font-size:13px;border-top:1px solid #111;margin-top:8px;padding-top:6px}</style></head><body>
        <h1>HIGH LANE CONSTRUCTIONS PVT LTD</h1><div class="muted">${invoice ? `GSTIN: ${escapeHtml(data.companyGstin || "—")}` : ""}</div>
        <h2>${title} · ${escapeHtml(record.saleNo)}</h2>
        <div class="line"><b>Date / time</b><span>${escapeHtml(record.date)} ${escapeHtml(record.time)}</span></div>
        <div class="line"><b>Buyer</b><span>${escapeHtml(toProperName(record.buyerName))}</span></div>
        ${invoice && record.buyerGstin ? `<div class="line"><b>Buyer GSTIN</b><span>${escapeHtml(record.buyerGstin)}</span></div>` : ""}
        <div class="line"><b>Vehicle</b><span>${escapeHtml(record.truckNumber)}</span></div>
        <div class="line"><b>Mix / bitumen</b><span>${escapeHtml(record.mixName)} · ${Number(record.bitumenPercent).toFixed(2)}%</span></div>
        <div class="line"><b>Load</b><span>${Number(record.loadWeight).toFixed(3)} MT</span></div>
        <div class="line"><b>Rate</b><span>${money(record.ratePerMt)} / MT</span></div>
        <div class="line"><b>Amount</b><span>${money(record.amount)}</span></div>
        ${invoice ? `<div class="line"><b>GST (${Number(record.gstPercent).toFixed(2)}%)</b><span>${money(record.gstAmount)}</span></div>` : ""}
        <div class="total">Total: ${money(record.totalAmount)}</div>
        <p class="muted">Payments received</p><table><thead><tr><th>Date</th><th>Mode</th><th>Received by</th><th class="right">Amount</th></tr></thead><tbody>${payments || `<tr><td colspan="4">No payment recorded</td></tr>`}</tbody></table>
        <div class="line"><b>Balance due</b><span>${money(data.paymentSummary.balance)}</span></div>
        ${data.paymentSummary.advance > 0 ? `<div class="line"><b>Advance received</b><span>${money(data.paymentSummary.advance)}</span></div>` : ""}
        <p class="muted">Received by: ${escapeHtml((data.payments ?? []).map((row: any) => row.receivedBy).join(", ") || "—")}</p>
        </body></html>`;
      const popup = window.open("", "_blank", "noopener,noreferrer");
      if (!popup) throw new Error("Allow pop-ups to print the receipt.");
      popup.document.write(html); popup.document.close(); popup.focus();
      setTimeout(() => popup.print(), 250);
    } catch (error) {
      toast({ title: "Could not print receipt", description: (error as Error).message, variant: "destructive" });
    }
  };

  return (
    <HubShell title="Local sales" subtitle="Hot-mix sales to local buyers" backHref="/plant/hub" backLabel="HMP Operations">
      <div className="mx-auto max-w-6xl space-y-5 p-4 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {canView && (["sales", "dues", "borrowed"] as const).map(value => (
              <Button key={value} variant={tab === value ? "default" : "outline"} onClick={() => setTab(value)}>
                {value === "sales" ? "Sales" : value === "dues" ? "Dues" : "Borrowed"}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {featureCan("money_held", "view_own") || featureCan("money_held", "view_all") || featureCan("money_held", "add") || featureCan("money_held", "confirm_received") || featureCan("money_held", "cancel") ? (
              <Button variant="outline" asChild><Link href="/plant/money-held"><Wallet className="mr-2 h-4 w-4" />Money held</Link></Button>
            ) : null}
            {canAdd && tab !== "borrowed" && <Button onClick={openNew}><Plus className="mr-2 h-4 w-4" />New local sale</Button>}
          </div>
        </div>
        {isOwner && <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
          <div className="space-y-1"><Label>GST % for local sales</Label><Input className="w-36" type="number" min="0" max="100" step="0.1" value={ownerGstSetting} onChange={event => setOwnerGstSetting(event.target.value)} /></div>
          <Button size="sm" variant="outline" disabled={gstSettingMutation.isPending} onClick={() => gstSettingMutation.mutate()}>
            {gstSettingMutation.isPending ? "Saving…" : "Save GST setting"}
          </Button>
        </div>}

        {canView && tab !== "borrowed" && (
          <div className="grid gap-3 rounded-lg border bg-card p-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1"><Label>From</Label><Input type="date" value={dateFrom} onChange={event => setDateFrom(event.target.value)} /></div>
            <div className="space-y-1"><Label>To</Label><Input type="date" value={dateTo} onChange={event => setDateTo(event.target.value)} /></div>
            <div className="space-y-1"><Label>Buyer</Label><Input value={buyerFilter} onChange={event => setBuyerFilter(event.target.value)} placeholder="Search buyer" /></div>
            {tab === "sales" && <div className="space-y-1"><Label>Status</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
                <SelectItem value="all">All statuses</SelectItem><SelectItem value="Paid">Paid</SelectItem><SelectItem value="Part paid">Part paid</SelectItem>
                <SelectItem value="Due">Due</SelectItem><SelectItem value="Advance">Advance</SelectItem>
              </SelectContent></Select>
            </div>}
          </div>
        )}

        {!canView ? (
          <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">You can record a new sale. Viewing existing sales requires the View permission.</CardContent></Card>
        ) : tab === "borrowed" ? (
          <div className="space-y-3">
            {borrowings.map((row: any) => (
              <Card key={row.id} data-testid={`local-sale-borrowing-${row.id}`}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap justify-between gap-3">
                    <div>
                      <p className="font-semibold"><span className="text-blue-800">{row.saleNo}</span> · {row.materialName} · {Number(row.quantity).toFixed(3)} {row.uom}</p>
                      <p className="text-sm text-muted-foreground">Borrowed from {row.partyName} · {row.tankNumber ? `Tank ${row.tankNumber}` : "stock"} · {row.status.replaceAll("_", " ")}</p>
                      <p className="text-sm">Replaced {Number(row.replaced).toFixed(3)} {row.uom} · Owed {Number(row.owed).toFixed(3)} {row.uom}</p>
                      <p className="text-xs text-muted-foreground">{row.borrowedByName} · {row.borrowedAt ? format(new Date(row.borrowedAt), "dd MMM yyyy, h:mm a") : ""}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {row.status === "pending" && canBorrowEdit && <>
                        <Button size="sm" variant="outline" onClick={() => decisionMutation.mutate({ id: row.id, decision: "approved" })}>Approve</Button>
                        <Button size="sm" variant="outline" onClick={() => decisionMutation.mutate({ id: row.id, decision: "party_will_replace" })}>Party will replace</Button>
                      </>}
                      {Number(row.owed) > 0 && row.status !== "cancelled" && canBorrowEdit &&
                        <Button size="sm" variant="outline" onClick={() => void openReplacement(row)}>Mark receipt as replacement</Button>}
                      {isOwner && row.status !== "cancelled" && <Button size="sm" variant="destructive" onClick={() => setCancelTarget({ kind: "borrowing", row })}>Cancel</Button>}
                    </div>
                  </div>
                  {row.events?.length > 0 && <div className="border-t pt-2 text-xs text-muted-foreground">
                    {row.events.map((event: any) => <p key={event.id}>{event.createdAt ? format(new Date(event.createdAt), "dd MMM yyyy, h:mm a") : ""} · {event.actorName} · {event.action.replaceAll("_", " ")}{event.note ? ` · ${event.note}` : ""}</p>)}
                  </div>}
                </CardContent>
              </Card>
            ))}
            {!borrowings.length && <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">No local-sale borrowing recorded.</CardContent></Card>}
          </div>
        ) : (
          <div className="space-y-3">
            {isLoading ? <Card><CardContent className="py-8 text-center">Loading sales…</CardContent></Card> : visibleSales.map((sale: any) => (
              <Card key={sale.id} className={sale.isCancelled ? "border-red-300 bg-red-50/40" : ""} data-testid={`local-sale-${sale.id}`}>
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                        {sale.saleNo} · {sale.buyerName}
                        <Badge variant={sale.isCancelled ? "destructive" : sale.paymentSummary.state === "Paid" ? "default" : "secondary"}>
                          {sale.isCancelled ? "Cancelled" : sale.paymentSummary.state}
                        </Badge>
                      </CardTitle>
                      <p className="mt-1 text-sm text-muted-foreground">{sale.date} {sale.time} · {sale.truckNumber} · {sale.mixName} · {Number(sale.loadWeight).toFixed(3)} MT · {Number(sale.bitumenPercent).toFixed(2)}%</p>
                      {sale.buyerPhone && <p className="text-xs text-muted-foreground">{sale.buyerPhone}</p>}
                      <SavedByLine record={sale} />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {canPrint && <Button size="sm" variant="outline" onClick={() => void printReceipt(sale)}><Printer className="mr-1 h-4 w-4" />{sale.gstBill ? "Tax invoice" : "Receipt / delivery slip"}</Button>}
                      {!sale.isCancelled && canPay && <Button size="sm" variant="outline" onClick={() => { setPaymentSale(sale); setPayment(current => ({ ...current, amount: "" })); }}>Add payment</Button>}
                      {!sale.isCancelled && canEdit && <Button size="sm" variant="outline" onClick={() => openEdit(sale)}>Edit</Button>}
                      {!sale.isCancelled && isOwner && canCancel && <Button size="sm" variant="destructive" onClick={() => setCancelTarget({ kind: "sale", row: sale })}>Cancel sale</Button>}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    <p>Amount: <strong>{money(sale.amount)}</strong></p>
                    {sale.gstBill && <p>GST: <strong>{money(sale.gstAmount)}</strong></p>}
                    <p>Total: <strong>{money(sale.totalAmount)}</strong></p>
                    <p>{sale.paymentSummary.balance > 0 ? `Due: ${money(sale.paymentSummary.balance)}` :
                      sale.paymentSummary.advance > 0 ? `Advance: ${money(sale.paymentSummary.advance)}` : "Balance: Paid"}</p>
                  </div>
                  {sale.isCancelled && <p className="rounded bg-red-100 p-2 text-sm text-red-900">Cancelled by {sale.cancelledByName} · {sale.cancelledAt ? format(new Date(sale.cancelledAt), "dd MMM yyyy, h:mm a") : ""} · {sale.cancellationReason}</p>}
                  {sale.remarks && <p className="text-sm text-muted-foreground">Remarks: {sale.remarks}</p>}
                  {sale.payments?.length > 0 && <div className="border-t pt-3">
                    <p className="mb-2 text-sm font-semibold">Payments</p>
                    <div className="space-y-2">
                      {sale.payments.map((row: any) => (
                        <div key={row.id} id={`payment-${row.id}`} className="rounded border p-2">
                          <div className="flex flex-wrap justify-between gap-2 text-sm">
                            <span>{row.date} · {row.mode} · received by {row.receivedBy} · {money(row.amount)}</span>
                            <span className="text-xs text-muted-foreground">Entered by {row.enteredByName} · {row.enteredAt ? format(new Date(row.enteredAt), "dd MMM yyyy, h:mm a") : ""}</span>
                          </div>
                          {row.isCancelled && <p className="text-xs text-red-700">Cancelled by {row.cancelledByName} · {row.cancellationReason}</p>}
                          {!row.isCancelled && <details className="mt-2">
                            <summary className="cursor-pointer text-xs text-muted-foreground">Payment photo / receipt</summary>
                            <div className="mt-2 space-y-2">
                              {canPay && <AttachmentUploader moduleType="local_sale_payment" linkedRecordId={row.id} docType="payment_evidence" label="Add photo or receipt" />}
                              <AttachmentGallery moduleType="local_sale_payment" linkedRecordId={row.id} docType="payment_evidence" />
                            </div>
                          </details>}
                        </div>
                      ))}
                    </div>
                  </div>}
                  {sale.borrowings?.length > 0 && <div className="border-t pt-3">
                    <p className="mb-2 text-sm font-semibold">Borrowed for this sale</p>
                    {sale.borrowings.map((row: any) => <p key={row.id} className="text-sm">{row.materialName}: {Number(row.quantity).toFixed(3)} {row.uom} from {row.partyName} · {row.status.replaceAll("_", " ")}</p>)}
                  </div>}
                </CardContent>
              </Card>
            ))}
            {!isLoading && !visibleSales.length && <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">{tab === "dues" ? "No unpaid local sales." : "No local sales match these filters."}</CardContent></Card>}
          </div>
        )}
      </div>

      <Dialog open={formOpen} onOpenChange={open => { if (!open) { setFormOpen(false); setEditing(null); } }}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader><DialogTitle>{editing ? `Edit ${editing.saleNo}` : "New local sale"}</DialogTitle>
            <DialogDescription>Record the buyer, mix, load and stock tanks used.</DialogDescription></DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label>Date</Label><Input type="date" value={form.date} onChange={event => setField("date", event.target.value)} /></div>
            <div className="space-y-1"><Label>Time</Label><Input type="time" value={form.time} onChange={event => setField("time", event.target.value)} /></div>
            <div className="space-y-1"><Label>Buyer name *</Label><Input value={form.buyerName} onChange={event => setField("buyerName", event.target.value)} /></div>
            <div className="space-y-1"><Label>Phone</Label><Input value={form.buyerPhone} onChange={event => setField("buyerPhone", event.target.value)} /></div>
            <div className="space-y-1"><Label>Place / work</Label><Input value={form.placeWork} onChange={event => setField("placeWork", event.target.value)} /></div>
            <div className="space-y-1"><Label>Buyer GSTIN</Label><Input value={form.buyerGstin} onChange={event => setField("buyerGstin", event.target.value)} /></div>
            <div className="space-y-1"><Label>Vehicle no. *</Label><Input value={form.truckNumber} onChange={event => setField("truckNumber", event.target.value)} /></div>
            <div className="space-y-1"><Label>Driver</Label><Input value={form.driverName} onChange={event => setField("driverName", event.target.value)} /></div>
            <div className="space-y-1"><Label>Mix *</Label>
              <Select value={form.mixTemplateId} onValueChange={value => {
                const template = options?.templates?.find((row: any) => String(row.id) === value);
                setForm(current => ({ ...current, mixTemplateId: value, bitumenPercent: String(template?.bitumenPercent ?? ""), aggregateShares: null }));
              }}>
                <SelectTrigger><SelectValue placeholder="Choose mix template" /></SelectTrigger><SelectContent>
                  {(options?.templates ?? []).map((template: any) => <SelectItem key={template.id} value={String(template.id)}>{template.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label>Bitumen % *</Label><Input type="number" min="0" max="100" step="0.1" value={form.bitumenPercent} onChange={event => setField("bitumenPercent", event.target.value)} /></div>
            <div className="space-y-1"><Label>Load MT *</Label><Input type="number" min="0.001" step="0.001" value={form.loadWeight} onChange={event => setField("loadWeight", event.target.value)} /></div>
            <div className="space-y-1"><Label>Rate per MT (₹) *</Label><Input type="number" min="0.01" step="0.01" value={form.ratePerMt} onChange={event => setField("ratePerMt", event.target.value)} /></div>
            <div className="space-y-1"><Label>Bitumen tank *</Label><Select value={form.bitumenTankNumber} onValueChange={value => setField("bitumenTankNumber", value)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="1">Tank 1</SelectItem><SelectItem value="2">Tank 2</SelectItem></SelectContent></Select></div>
            <div className="space-y-1"><Label>LDO tank *</Label><Select value={form.ldoTankNumber} onValueChange={value => setField("ldoTankNumber", value)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="1">Tank 1</SelectItem><SelectItem value="2">Tank 2</SelectItem></SelectContent></Select></div>
            {previewState?.data && previewState.templateId === form.mixTemplateId && <LocalSaleMaterials
              preview={previewState.data} shares={form.aggregateShares} bitumenPercent={form.bitumenPercent}
              pending={!previewCurrent}
              onChange={(materialId, percent) => setForm(current => ({
                ...current, aggregateShares: (current.aggregateShares ?? previewState.data.aggregateShares.map((row: any) => ({
                  materialId: row.materialId, percent: String(row.percent),
                }))).map((row: any) => row.materialId === materialId ? { ...row, percent } : row),
              }))}
              onReset={() => setField("aggregateShares", null)} />}
            {previewReady && !previewCurrent && previewState?.key !== previewKey &&
              <p className="sm:col-span-2 text-sm text-muted-foreground">Updating materials…</p>}
            {previewState?.key === previewKey && previewState.error &&
              <p role="alert" className="sm:col-span-2 text-sm text-destructive">{previewState.error}</p>}
            <div className="sm:col-span-2 rounded border bg-muted/30 p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2"><span>Amount ({form.loadWeight || "0"} MT × {money(form.ratePerMt || 0)} / MT)</span><strong>{money(rateTotals?.amount)}</strong></div>
              {form.gstBill && <div className="mt-1 flex flex-wrap justify-between gap-2"><span>GST {form.gstPercent || "0"}%</span><strong>{money(rateTotals?.gstAmount)}</strong></div>}
              {rateTotals && <div className="mt-1 flex justify-between border-t pt-1"><span>Total</span><strong>{money(rateTotals.totalAmount)}</strong></div>}
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.gstBill} onChange={event => setField("gstBill", event.target.checked)} />GST bill</label>
            {form.gstBill && <div className="space-y-1"><Label>GST %</Label><Input type="number" min="0" max="100" step="0.1" value={form.gstPercent} onChange={event => setField("gstPercent", event.target.value)} /></div>}
            <div className="sm:col-span-2 space-y-1"><Label>Remarks</Label><Textarea value={form.remarks} onChange={event => setField("remarks", event.target.value)} /></div>
            {editing && <div className="sm:col-span-2 space-y-1"><Label>Reason for changing quantity, mix, percentages or tank</Label><Input value={form.reason} onChange={event => setField("reason", event.target.value)} /></div>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)}>Close</Button>
            <Button disabled={saveMutation.isPending || !previewCurrent || !previewState?.data?.mixTotal.valid || !form.buyerName.trim() || !form.truckNumber.trim() || !form.mixTemplateId || !form.loadWeight || !form.ratePerMt}
              onClick={() => submitSale()}>{saveMutation.isPending ? "Saving…" : editing ? "Save changes" : "Save local sale"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!shortage} onOpenChange={open => { if (!open) setShortage(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>HLC stock is short</DialogTitle><DialogDescription>Choose a party with enough stock in the same tank or stock location to borrow from.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            {shortage?.shortages?.map((row: any) => <div key={row.materialId} className="space-y-2 rounded border p-3">
              <p className="text-sm font-medium">{row.materialName} · short {Number(row.shortfall).toFixed(3)} {row.uom} · {row.tankNumber ? `Tank ${row.tankNumber}` : "stock"}</p>
              <Select value={borrowChoices[String(row.materialId)] ?? ""} onValueChange={value => setBorrowChoices(current => ({ ...current, [String(row.materialId)]: value }))}>
                <SelectTrigger><SelectValue placeholder="Choose party to borrow from" /></SelectTrigger><SelectContent>
                  {row.candidates.map((candidate: any) => <SelectItem key={candidate.partyId} value={String(candidate.partyId)}>{candidate.partyName} · {Number(candidate.available).toFixed(3)} {row.uom}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>)}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setShortage(null)}>Cancel</Button>
            <Button disabled={saveMutation.isPending || shortage?.shortages?.some((row: any) => !borrowChoices[String(row.materialId)])}
              onClick={() => submitSale(Object.fromEntries(Object.entries(borrowChoices).map(([key, value]) => [key, Number(value)])))}>
              {saveMutation.isPending ? "Saving…" : "Borrow and save"}
            </Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!paymentSale} onOpenChange={open => !open && setPaymentSale(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add payment · {paymentSale?.saleNo}</DialogTitle><DialogDescription>Advance, part or full payment. Photo or receipt can be attached after saving.</DialogDescription></DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label>Date</Label><Input type="date" value={payment.date} onChange={event => setPayment(current => ({ ...current, date: event.target.value }))} /></div>
            <div className="space-y-1"><Label>Amount (₹)</Label><Input type="number" min="0.01" step="0.01" value={payment.amount} onChange={event => setPayment(current => ({ ...current, amount: event.target.value }))} /></div>
            <div className="space-y-1"><Label>Mode</Label><Select value={payment.mode} onValueChange={mode => setPayment(current => ({ ...current, mode }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Cash">Cash</SelectItem><SelectItem value="UPI">UPI</SelectItem><SelectItem value="Bank transfer">Bank transfer</SelectItem></SelectContent></Select></div>
            <div className="space-y-1"><Label>Received by</Label><Select value={payment.receivedBy} onValueChange={receivedBy => setPayment(current => ({ ...current, receivedBy }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Babu — K V Babu">Babu — K V Babu</SelectItem><SelectItem value="Sunil kumar">Sunil kumar</SelectItem><SelectItem value="HLC bank account">HLC bank account</SelectItem></SelectContent></Select></div>
            <div className="sm:col-span-2 space-y-1"><Label>Reference no.</Label><Input value={payment.referenceNo} onChange={event => setPayment(current => ({ ...current, referenceNo: event.target.value }))} /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setPaymentSale(null)}>Cancel</Button><Button disabled={paymentMutation.isPending || !payment.amount} onClick={() => paymentMutation.mutate()}>{paymentMutation.isPending ? "Saving…" : "Save payment"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!replacement} onOpenChange={open => { if (!open) setReplacement(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Mark receipt as replacement</DialogTitle><DialogDescription>Choose the matching receipt from the party and material.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1"><Label>Receipt</Label><Select value={replacement?.receiptId ?? ""} onValueChange={value => setReplacement((current: any) => ({ ...current, receiptId: value }))}><SelectTrigger><SelectValue placeholder="Choose receipt" /></SelectTrigger><SelectContent>
              {replacementRows.map(row => <SelectItem key={row.id} value={String(row.id)}>{row.date} · {row.invoiceNumber || row.id} · {Number(row.quantity).toFixed(3)} {row.uom}</SelectItem>)}
            </SelectContent></Select></div>
            <div className="space-y-1"><Label>Replacement quantity</Label><Input type="number" min="0.001" step="0.001" value={replacementQty} onChange={event => setReplacementQty(event.target.value)} /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setReplacement(null)}>Cancel</Button><Button disabled={!replacement?.receiptId || !replacementQty || replacementMutation.isPending} onClick={() => replacementMutation.mutate()}>{replacementMutation.isPending ? "Saving…" : "Mark replacement"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!cancelTarget} onOpenChange={open => { if (!open) { setCancelTarget(null); setCancelReason(""); } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Cancel {cancelTarget?.kind === "sale" ? cancelTarget.row.saleNo : "borrowing"}</DialogTitle><DialogDescription>This keeps the record and records who cancelled it. A sale cancellation reverses stock.</DialogDescription></DialogHeader>
          <div className="space-y-1"><Label>Reason *</Label><Textarea value={cancelReason} onChange={event => setCancelReason(event.target.value)} /></div>
          <DialogFooter><Button variant="outline" onClick={() => setCancelTarget(null)}>Keep record</Button><Button variant="destructive" disabled={!cancelReason.trim() || cancelMutation.isPending} onClick={() => cancelMutation.mutate()}>{cancelMutation.isPending ? "Cancelling…" : "Cancel record"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </HubShell>
  );
}

function toProperName(value: string) {
  return String(value || "").toLowerCase().replace(/\b\p{L}/gu, letter => letter.toUpperCase());
}
