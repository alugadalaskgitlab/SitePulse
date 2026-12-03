import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import * as XLSX from "xlsx";
import { format } from "date-fns";
import { Download, Printer, Plus } from "lucide-react";
import { Link } from "wouter";
import { HubShell } from "@/components/HubShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AttachmentUploader } from "@/components/AttachmentUploader";
import { AttachmentGallery } from "@/components/AttachmentGallery";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";

function money(value: unknown) {
  return `₹${Number(value ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char] ?? char));
}

async function requestJson(url: string, method = "GET", data?: unknown) {
  const response = await fetch(url, {
    method, credentials: "include",
    headers: data === undefined ? undefined : { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.message || "The request could not be completed.");
  return result;
}

function ownHolder(user: any): "babu" | "sunil" | null {
  const identity = `${user?.name ?? ""} ${user?.fullName ?? ""} ${user?.email ?? ""}`.toLowerCase();
  if (identity.includes("babu")) return "babu";
  if (identity.includes("sunil")) return "sunil";
  return null;
}

export default function MoneyHeld() {
  const { featureCan, user } = useAuth();
  const { toast } = useToast();
  const canAll = featureCan("money_held", "view_all");
  const canOwn = featureCan("money_held", "view_own");
  const canAdd = featureCan("money_held", "add");
  const canConfirm = featureCan("money_held", "confirm_received");
  const canCancel = !!user?.isOwner && featureCan("money_held", "cancel");
  const own = ownHolder(user);
  const [holderFilter, setHolderFilter] = useState(canAll ? "all" : own ?? "");
  const [formOpen, setFormOpen] = useState(false);
  const [cancelRow, setCancelRow] = useState<any>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [form, setForm] = useState({
    type: "spent_site", holder: own ?? "babu", date: new Date().toISOString().slice(0, 10),
    amount: "", purpose: "", siteId: "plant", mode: "Cash", handedTo: "sunil",
  });

  const statementUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (canAll && holderFilter !== "all") params.set("holder", holderFilter);
    return `/api/plant/money-held${params.size ? `?${params.toString()}` : ""}`;
  }, [canAll, holderFilter]);
  const { data, isLoading } = useQuery<any>({
    queryKey: ["/api/plant/money-held", holderFilter, canAll],
    queryFn: () => requestJson(statementUrl),
    enabled: canAll || canOwn || canAdd || canConfirm,
  });
  const { data: sites = [] } = useQuery<any[]>({
    queryKey: ["/api/sites"],
    queryFn: () => requestJson("/api/sites"),
    enabled: canAdd,
  });

  const statements = data?.statements ?? [];
  const pendingConfirmations = data?.pendingConfirmations ?? [];
  const visibleStatements = canAll && holderFilter === "all"
    ? statements
    : statements.filter((statement: any) => statement.holder === holderFilter || !holderFilter);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["/api/plant/money-held"] });
  const saveMutation = useMutation({
    mutationFn: () => requestJson("/api/plant/money-held", "POST", {
      type: form.type, holder: canAll ? form.holder : own,
      date: form.date, amount: Number(form.amount),
      purpose: form.type === "spent_site" ? form.purpose : null,
      siteId: form.type === "spent_site" && form.siteId !== "plant" ? Number(form.siteId) : null,
      siteName: form.type === "spent_site" && form.siteId === "plant" ? "Plant" : null,
      mode: form.type === "handover" ? form.mode : null,
      handedTo: form.type === "handover" ? form.handedTo : null,
    }),
    onSuccess: () => {
      refresh(); setFormOpen(false);
      setForm(current => ({ ...current, amount: "", purpose: "" }));
      toast({ title: "Money entry recorded." });
    },
    onError: (error: Error) => toast({ title: "Could not save entry", description: error.message, variant: "destructive" }),
  });
  const confirmMutation = useMutation({
    mutationFn: (id: number) => requestJson(`/api/plant/money-held/${id}/received`, "POST", {}),
    onSuccess: () => { refresh(); toast({ title: "Handover received." }); },
    onError: (error: Error) => toast({ title: "Could not confirm handover", description: error.message, variant: "destructive" }),
  });
  const cancelMutation = useMutation({
    mutationFn: () => {
      if (cancelRow?.sourceType === "payment") return requestJson(`/api/plant/local-sales/payments/${cancelRow.sourceId}`, "DELETE", { reason: cancelReason });
      return requestJson(`/api/plant/money-held/${cancelRow.sourceId}/cancel`, "POST", { reason: cancelReason });
    },
    onSuccess: () => {
      refresh(); queryClient.invalidateQueries({ queryKey: ["/api/plant/local-sales"] });
      setCancelRow(null); setCancelReason(""); toast({ title: "Entry cancelled with the reason recorded." });
    },
    onError: (error: Error) => toast({ title: "Could not cancel entry", description: error.message, variant: "destructive" }),
  });

  const exportStatement = (statement: any) => {
    const rows = statement.rows.map((row: any) => ({
      Date: row.date, Details: row.details, "Money in (₹)": row.in, "Money out (₹)": row.out,
      "Balance (₹)": row.balance, "Entered by": row.enteredByName,
      "System time": row.enteredAt ? format(new Date(row.enteredAt), "dd MMM yyyy, h:mm a") : "",
    }));
    const sheet = XLSX.utils.json_to_sheet(rows);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, statement.holderName.slice(0, 31));
    XLSX.writeFile(book, `Money-held-${statement.holder}.xlsx`);
  };

  const printStatement = (statement: any) => {
    const htmlRows = statement.rows.map((row: any) => `<tr>
      <td>${escapeHtml(row.date)}</td><td>${escapeHtml(row.details)}</td><td class="right">${row.in ? money(row.in) : "—"}</td>
      <td class="right">${row.out ? money(row.out) : "—"}</td><td class="right">${money(row.balance)}</td>
      <td>${escapeHtml(row.enteredByName || "")} · ${row.enteredAt ? escapeHtml(format(new Date(row.enteredAt), "dd MMM yyyy, h:mm a")) : ""}</td>
      </tr>`).join("");
    const popup = window.open("", "_blank", "noopener,noreferrer");
    if (!popup) { toast({ title: "Allow pop-ups to print this statement.", variant: "destructive" }); return; }
    popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Money held · ${statement.holderName}</title>
      <style>@page{size:A4 landscape;margin:12mm}body{font:11px Arial;color:#111}h1{font-size:17px}table{width:100%;border-collapse:collapse}
      th,td{border:1px solid #777;padding:5px;text-align:left}.right{text-align:right} .summary{font-weight:bold;margin:12px 0}</style></head>
      <body><h1>Money held · ${statement.holderName}</h1><div class="summary">Balance: ${money(statement.balance)}</div>
      <table><thead><tr><th>Date</th><th>Details</th><th>In (₹)</th><th>Out (₹)</th><th>Balance (₹)</th><th>Who / system date-time</th></tr></thead>
      <tbody>${htmlRows}</tbody></table></body></html>`);
    popup.document.close(); popup.focus(); setTimeout(() => popup.print(), 250);
  };

  return (
    <HubShell title="Money held" subtitle="Track sale payments, site spending and handovers" backHref="/plant/local-sales" backLabel="Local sales">
      <div className="mx-auto max-w-6xl space-y-5 p-4 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="outline" asChild><Link href="/plant/local-sales">Local sales</Link></Button>
          {canAdd && <Button onClick={() => setFormOpen(true)}><Plus className="mr-2 h-4 w-4" />Add spend / handover</Button>}
        </div>

        {canAll && <div className="max-w-sm space-y-1"><Label>Money account</Label>
          <Select value={holderFilter} onValueChange={setHolderFilter}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
            <SelectItem value="all">Both accounts</SelectItem><SelectItem value="babu">K V Babu</SelectItem><SelectItem value="sunil">Sunil kumar</SelectItem>
          </SelectContent></Select>
        </div>}

        {pendingConfirmations.length > 0 && <Card className="border-amber-300 bg-amber-50/50">
          <CardHeader className="pb-2"><CardTitle className="text-base">Waiting for Sunil kumar to confirm</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {pendingConfirmations.map((row: any) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded border bg-white p-3">
              <span>{row.date} · {row.enteredByName} handed over {money(row.amount)} by {row.mode} · entered {row.enteredAt ? format(new Date(row.enteredAt), "dd MMM yyyy, h:mm a") : ""}</span>
              {canConfirm && <Button size="sm" onClick={() => confirmMutation.mutate(row.id)} disabled={confirmMutation.isPending}>Received</Button>}
            </div>)}
          </CardContent>
        </Card>}

        {isLoading ? <Card><CardContent className="py-8 text-center">Loading statements…</CardContent></Card> :
          visibleStatements.map((statement: any) => <Card key={statement.holder} data-testid={`money-held-${statement.holder}`}>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
              <div><CardTitle>{statement.holderName}</CardTitle><p className="mt-1 text-sm text-muted-foreground">Balance: <strong>{money(statement.balance)}</strong></p></div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => exportStatement(statement)}><Download className="mr-1 h-4 w-4" />Excel</Button>
                <Button size="sm" variant="outline" onClick={() => printStatement(statement)}><Printer className="mr-1 h-4 w-4" />Print</Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="mb-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                <p>In: <strong>{money(statement.totalIn)}</strong></p><p>Out: <strong>{money(statement.totalOut)}</strong></p><p>Balance: <strong>{money(statement.balance)}</strong></p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-sm">
                  <thead><tr className="border-y text-left"><th className="p-2">Date</th><th className="p-2">Details</th><th className="p-2 text-right">In</th><th className="p-2 text-right">Out</th><th className="p-2 text-right">Balance</th><th className="p-2">Who / system date-time</th><th className="p-2">Action</th></tr></thead>
                  <tbody>{statement.rows.map((row: any) => <tr key={row.id} className={`border-b align-top ${row.isCancelled ? "bg-red-50/60 text-muted-foreground" : ""}`}>
                    <td className="p-2 whitespace-nowrap">{row.date}</td><td className="p-2">{row.details}</td>
                    <td className="p-2 text-right">{row.in ? money(row.in) : "—"}</td><td className="p-2 text-right">{row.out ? money(row.out) : "—"}</td>
                    <td className="p-2 text-right">{money(row.balance)}</td>
                    <td className="p-2"><span>{row.enteredByName || "User"}</span><br /><span className="text-xs text-muted-foreground">{row.enteredAt ? format(new Date(row.enteredAt), "dd MMM yyyy, h:mm a") : ""}</span></td>
                    <td className="p-2">
                      {!row.isCancelled && row.sourceType === "movement" && row.movementType === "spent_site" && <details className="min-w-44">
                        <summary className="cursor-pointer text-xs text-muted-foreground">Bill / photo</summary>
                        <div className="mt-2 space-y-2">
                          {canAdd && <AttachmentUploader moduleType="money_held_movement" linkedRecordId={row.sourceId} docType="bill" label="Add bill / photo" />}
                          <AttachmentGallery moduleType="money_held_movement" linkedRecordId={row.sourceId} docType="bill" />
                        </div>
                      </details>}
                      {!row.isCancelled && canCancel && row.sourceType === "movement" && <Button className="mt-1" size="sm" variant="ghost" onClick={() => setCancelRow(row)}>Cancel</Button>}
                    </td>
                  </tr>)}</tbody>
                </table>
              </div>
              {!statement.rows.length && <p className="py-6 text-center text-sm text-muted-foreground">No money entries recorded yet.</p>}
            </CardContent>
          </Card>)}

        {!isLoading && !visibleStatements.length && pendingConfirmations.length === 0 && (
          <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">No money account is available for this login.</CardContent></Card>
        )}
      </div>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add spend / handover</DialogTitle><DialogDescription>Record money out of the selected holder's account.</DialogDescription></DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            {canAll && <div className="space-y-1"><Label>Holder</Label><Select value={form.holder} onValueChange={holder => setForm(current => ({ ...current, holder }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="babu">K V Babu</SelectItem><SelectItem value="sunil">Sunil kumar</SelectItem></SelectContent></Select></div>}
            <div className="space-y-1"><Label>Entry type</Label><Select value={form.type} onValueChange={type => setForm(current => ({ ...current, type, purpose: "" }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="spent_site">Spent at site</SelectItem><SelectItem value="handover">Handed over</SelectItem></SelectContent></Select></div>
            <div className="space-y-1"><Label>Date</Label><Input type="date" value={form.date} onChange={event => setForm(current => ({ ...current, date: event.target.value }))} /></div>
            <div className="space-y-1"><Label>Amount (₹)</Label><Input type="number" min="0.01" step="0.01" value={form.amount} onChange={event => setForm(current => ({ ...current, amount: event.target.value }))} /></div>
            {form.type === "spent_site" ? <>
              <div className="space-y-1"><Label>Purpose</Label><Input value={form.purpose} onChange={event => setForm(current => ({ ...current, purpose: event.target.value }))} /></div>
              <div className="space-y-1"><Label>Site</Label><Select value={form.siteId} onValueChange={siteId => setForm(current => ({ ...current, siteId }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
                <SelectItem value="plant">Plant</SelectItem>{sites.filter((site: any) => site.isActive !== 0).map((site: any) => <SelectItem key={site.id} value={String(site.id)}>{site.name}</SelectItem>)}
              </SelectContent></Select></div>
            </> : <>
              <div className="space-y-1"><Label>Mode</Label><Select value={form.mode} onValueChange={mode => setForm(current => ({ ...current, mode }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Cash">Cash</SelectItem><SelectItem value="UPI">UPI</SelectItem><SelectItem value="Bank transfer">Bank transfer</SelectItem></SelectContent></Select></div>
              <div className="space-y-1"><Label>Handed to</Label><Select value={form.handedTo} onValueChange={handedTo => setForm(current => ({ ...current, handedTo }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="sunil">Sunil kumar</SelectItem><SelectItem value="hlc_bank">HLC bank account</SelectItem></SelectContent></Select></div>
            </>}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button disabled={!form.amount || saveMutation.isPending || (form.type === "spent_site" && !form.purpose.trim())} onClick={() => saveMutation.mutate()}>{saveMutation.isPending ? "Saving…" : "Save entry"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!cancelRow} onOpenChange={open => { if (!open) { setCancelRow(null); setCancelReason(""); } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Cancel money entry</DialogTitle><DialogDescription>The line remains in history but no longer counts in the balance.</DialogDescription></DialogHeader>
          <div className="space-y-1"><Label>Reason *</Label><Textarea value={cancelReason} onChange={event => setCancelReason(event.target.value)} /></div>
          <DialogFooter><Button variant="outline" onClick={() => setCancelRow(null)}>Keep entry</Button>
            <Button variant="destructive" disabled={!cancelReason.trim() || cancelMutation.isPending} onClick={() => cancelMutation.mutate()}>{cancelMutation.isPending ? "Cancelling…" : "Cancel entry"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </HubShell>
  );
}
