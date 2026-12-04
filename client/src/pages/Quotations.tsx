import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ArrowLeft, FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth-context";
import { readEstimatorRole } from "@/lib/estimatorAuth";

type Quotation = {
  id: number;
  quoteNo: string | null;
  estimateId: number;
  estimateVersionNo: number;
  estimateName: string | null;
  content: Record<string, unknown>;
  status: "submitted" | "returned" | "estimate_changed" | "approved";
  submittedByName: string;
  submittedAt: string | Date;
  returnedByName: string | null;
  returnedAt: string | Date | null;
  returnNote: string | null;
  approvedByName: string | null;
  approvedAt: string | Date | null;
  estimateChangedByName: string | null;
  estimateChangedAt: string | Date | null;
  signed: boolean;
  markedDraft: boolean;
};

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, { credentials: "include", ...init });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message ?? data.error ?? `Request failed (${response.status})`);
  return data;
}

function formatTimestamp(value: string | Date | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

function valueText(value: unknown): string {
  if (value == null || value === "") return "—";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value, null, 2);
}

function partyText(content: Record<string, unknown>) {
  const party = content.party;
  if (typeof party === "string") return party;
  if (party && typeof party === "object") {
    const record = party as Record<string, unknown>;
    const name = record.name ?? record.partyName ?? record.businessName ?? record.contractor ?? record.contractorList;
    if (typeof name === "string") return name;
  }
  return typeof content.partyName === "string" ? content.partyName : "—";
}

const STATUS_LABELS: Record<Quotation["status"], string> = {
  submitted: "Submitted for approval",
  returned: "Returned",
  estimate_changed: "Estimate changed after submission",
  approved: "Approved",
};

export default function Quotations() {
  const [, setLocation] = useLocation();
  const { user, featureCan, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const estimatorRole = readEstimatorRole();
  const canRead = !!estimatorRole || featureCan("estimating", "view");
  const isOwner = user?.isOwner === true;
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [signed, setSigned] = useState(false);
  const [markedDraft, setMarkedDraft] = useState(false);
  const [returnNote, setReturnNote] = useState("");
  const [pendingAction, setPendingAction] = useState<"approve" | "return" | null>(null);

  useEffect(() => {
    if (!authLoading && !canRead) {
      setLocation(`/estimator-login?returnTo=${encodeURIComponent("/admin/quotations")}`);
    }
  }, [authLoading, canRead, setLocation]);

  const listQuery = useQuery<Quotation[]>({
    queryKey: ["/api/quotations"],
    enabled: canRead,
    queryFn: () => requestJson("/api/quotations"),
  });
  const detailQuery = useQuery<Quotation>({
    queryKey: ["/api/quotations", selectedId],
    enabled: selectedId != null && canRead,
    queryFn: () => requestJson(`/api/quotations/${selectedId}`),
  });

  async function submitDecision(action: "approve" | "return") {
    if (selectedId == null) return;
    setPendingAction(action);
    try {
      const body = action === "approve" ? { signed, markedDraft } : { note: returnNote.trim() };
      await requestJson(`/api/quotations/${selectedId}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/quotations"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/quotations", selectedId] }),
      ]);
      setReturnNote("");
      toast({ title: action === "approve" ? "Quotation approved" : "Quotation returned" });
    } catch (error) {
      toast({
        title: action === "approve" ? "Approval failed" : "Return failed",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPendingAction(null);
    }
  }

  const selected = detailQuery.data;
  const content = selected?.content ?? {};
  const sections: Array<[string, unknown]> = [
    ["Party", content.party ?? content.partyName],
    ["Items", content.items],
    ["Specification", content.specificationText ?? content.specification_text ?? content.specification],
    ["Rate tables", content.rateTables ?? content.rates],
    ["Prime / tack tables", content.primeTackTables ?? content.primeTack],
    ["Terms", content.terms],
    ["Layout options", content.layoutOptions ?? content.layout],
  ];

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6" data-testid="quotations-page">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="sm" onClick={() => setLocation("/estimator-hub")} data-testid="button-quotations-back">
          <ArrowLeft className="mr-1 h-4 w-4" /> Estimator
        </Button>
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <FileText className="h-6 w-6 text-primary" /> Quotations
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">Review submitted quotations and their approval history.</p>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-sm">
              <thead className="bg-muted/60 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Quote no.</th>
                  <th className="px-4 py-3">Party</th>
                  <th className="px-4 py-3">Estimate + version</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Prepared by + date/time</th>
                  <th className="px-4 py-3">Approved / returned by + date/time</th>
                </tr>
              </thead>
              <tbody>
                {listQuery.isLoading ? (
                  <tr><td colSpan={6} className="px-4 py-12 text-center text-muted-foreground">Loading quotations…</td></tr>
                ) : listQuery.error ? (
                  <tr><td colSpan={6} className="px-4 py-12 text-center text-destructive">Could not load quotations.</td></tr>
                ) : !listQuery.data?.length ? (
                  <tr><td colSpan={6} className="px-4 py-12 text-center text-muted-foreground">No quotations yet.</td></tr>
                ) : listQuery.data.map(quotation => {
                  const statusActor = quotation.approvedByName
                    ? `${quotation.approvedByName} · ${formatTimestamp(quotation.approvedAt)}`
                    : quotation.returnedByName
                      ? `${quotation.returnedByName} · ${formatTimestamp(quotation.returnedAt)}`
                      : quotation.estimateChangedByName
                        ? `${quotation.estimateChangedByName} · ${formatTimestamp(quotation.estimateChangedAt)}`
                        : "—";
                  return (
                    <tr
                      key={quotation.id}
                      className="border-t hover:bg-muted/30"
                      data-testid={`quotation-row-${quotation.id}`}
                    >
                      <td className="px-4 py-3 font-medium">
                        <button className="text-primary underline-offset-4 hover:underline" onClick={() => setSelectedId(quotation.id)}>
                          {quotation.quoteNo || "—"}
                        </button>
                      </td>
                      <td className="px-4 py-3">{partyText(quotation.content)}</td>
                      <td className="px-4 py-3">{quotation.estimateName || `Estimate ${quotation.estimateId}`} · v{quotation.estimateVersionNo}</td>
                      <td className="px-4 py-3">{STATUS_LABELS[quotation.status]}</td>
                      <td className="px-4 py-3">{quotation.submittedByName} · {formatTimestamp(quotation.submittedAt)}</td>
                      <td className="px-4 py-3">{statusActor}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={selectedId != null} onOpenChange={open => { if (!open) setSelectedId(null); }}>
        <DialogContent className="max-h-[88vh] max-w-3xl overflow-y-auto" data-testid="quotation-detail">
          <DialogHeader>
            <DialogTitle>{selected?.quoteNo || "Quotation"} — {selected ? STATUS_LABELS[selected.status] : ""}</DialogTitle>
          </DialogHeader>
          {detailQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading quotation…
            </div>
          ) : selected ? (
            <div className="space-y-5">
              <div className="grid gap-3 rounded-md border bg-muted/20 p-3 text-sm sm:grid-cols-2">
                <div><span className="text-muted-foreground">Party:</span> {partyText(content)}</div>
                <div><span className="text-muted-foreground">Estimate:</span> {selected.estimateName || `Estimate ${selected.estimateId}`} · v{selected.estimateVersionNo}</div>
                <div><span className="text-muted-foreground">Prepared by:</span> {selected.submittedByName} · {formatTimestamp(selected.submittedAt)}</div>
                {selected.quoteNo && <div><span className="text-muted-foreground">Quotation no.:</span> {selected.quoteNo}</div>}
              </div>
              <div className="space-y-3">
                {sections.filter(([, value]) => value != null && value !== "").map(([label, value]) => (
                  <section key={label} className="rounded-md border p-3">
                    <h3 className="mb-2 text-sm font-semibold">{label}</h3>
                    <pre className="whitespace-pre-wrap break-words font-sans text-sm text-muted-foreground">{valueText(value)}</pre>
                  </section>
                ))}
              </div>
              <section className="rounded-md border p-3" data-testid="quotation-status-history">
                <h3 className="mb-2 text-sm font-semibold">Status history</h3>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  <li>Submitted by {selected.submittedByName} · {formatTimestamp(selected.submittedAt)}</li>
                  {selected.returnedAt && <li>Returned by {selected.returnedByName || "Owner"} · {formatTimestamp(selected.returnedAt)}{selected.returnNote ? ` — ${selected.returnNote}` : ""}</li>}
                  {selected.estimateChangedAt && <li>Estimate changed by {selected.estimateChangedByName || "Unknown"} · {formatTimestamp(selected.estimateChangedAt)}</li>}
                  {selected.approvedAt && <li>Approved by {selected.approvedByName || "Owner"} · {formatTimestamp(selected.approvedAt)}</li>}
                  {selected.approvedAt && <li>Signature: {selected.signed ? "included" : "not included"} · Marked draft: {selected.markedDraft ? "yes" : "no"}</li>}
                </ul>
              </section>
              {isOwner && selected.status === "submitted" && (
                <section className="space-y-4 rounded-md border border-amber-300 bg-amber-50/60 p-4">
                  <h3 className="font-semibold">Owner decision</h3>
                  <div className="flex flex-wrap gap-x-6 gap-y-3">
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox checked={signed} onCheckedChange={value => setSigned(value === true)} />
                      Put my signature
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox checked={markedDraft} onCheckedChange={value => setMarkedDraft(value === true)} />
                      Mark as DRAFT
                    </label>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="quotation-return-note">Return note</Label>
                    <Textarea
                      id="quotation-return-note"
                      value={returnNote}
                      onChange={event => setReturnNote(event.target.value)}
                      maxLength={500}
                      placeholder="Short reason for returning"
                      data-testid="input-quotation-return-note"
                    />
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="outline"
                      disabled={!returnNote.trim() || pendingAction != null}
                      onClick={() => submitDecision("return")}
                      data-testid="button-return-quotation"
                    >
                      {pendingAction === "return" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Return
                    </Button>
                    <Button
                      disabled={pendingAction != null}
                      onClick={() => submitDecision("approve")}
                      data-testid="button-approve-quotation"
                    >
                      {pendingAction === "approve" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Approve
                    </Button>
                  </div>
                </section>
              )}
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">Quotation not found.</p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
