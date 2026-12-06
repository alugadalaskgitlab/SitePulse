import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ArrowLeft, Download, FileText, Loader2, Share2 } from "lucide-react";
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
import { buildQuotationPdf, quotationPdfFileName, type QuotationLetterhead, type QuotationPrintContent } from "@/lib/quotationPdf";

type Quotation = {
  id: number;
  quoteNo: string | null;
  estimateId: number;
  estimateVersionNo: number;
  revisionOf: number | null;
  supersededByQuotationId: number | null;
  supersededByQuoteNo: string | null;
  approverName: string | null;
  shareSummary: {
    count: number;
    latest: { action: "download" | "share"; byName: string; at: string | Date } | null;
  };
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
  signedByName: string | null;
  signedAt: string | Date | null;
  approvedSigned: boolean | null;
  approvedMarkedDraft: boolean | null;
  letterhead?: QuotationLetterhead & { hasSignature?: boolean; savedByName?: string; savedAt?: string };
};

type LetterheadForm = Omit<QuotationLetterhead, "logoDataUrl" | "signatureDataUrl">;

const emptyLetterhead: LetterheadForm = {
  companyName: "",
  address1: "",
  address2: "",
  emailLine: "",
  gstin: "",
  signatoryName: "",
  designation: "",
  phone: "",
};

function asText(value: unknown) {
  if (value == null) return "";
  return typeof value === "string" || typeof value === "number" ? String(value) : JSON.stringify(value);
}

function printableContent(content: Record<string, unknown>): QuotationPrintContent | null {
  const print = content.print;
  if (!print || typeof print !== "object" || Array.isArray(print)) return null;
  const value = print as Record<string, unknown>;
  return value.party && typeof value.party === "object" && Array.isArray(value.items) && Array.isArray(value.terms)
    ? value as QuotationPrintContent
    : null;
}

function PrintableQuotation({ quotation, print, letterhead }: {
  quotation: Quotation;
  print: QuotationPrintContent;
  letterhead: QuotationLetterhead | undefined;
}) {
  const party = print.party ?? {};
  return (
    <article className="mx-auto flex min-h-[297mm] w-full max-w-[210mm] flex-col border border-neutral-300 bg-white px-[18mm] py-[14mm] font-serif text-[13px] leading-relaxed text-black shadow-sm" data-testid="quotation-print-view">
      <header className="text-center">
        {letterhead?.logoDataUrl && <img src={letterhead.logoDataUrl} alt="" className="mx-auto mb-3 max-h-[20mm] max-w-[42mm] object-contain" />}
        <div className="flex items-center justify-between gap-3 text-left text-xs">
          <div className="flex items-center gap-3">
            <span>Ref. No.: {quotation.quoteNo || "Awaiting approval"}</span>
            {quotation.markedDraft && <span className="border border-black px-2 py-0.5 text-[10px] font-bold">DRAFT</span>}
          </div>
          <span>Date: {formatTimestamp(quotation.approvedAt)}</span>
        </div>
        {letterhead?.gstin && <div className="mt-2 text-xs">GSTIN: {letterhead.gstin}</div>}
      </header>
      <div className="mt-6">
        <p className="font-bold">To,</p>
        <p className="font-bold uppercase">{party.name || "—"}</p>
        {party.address && <p className="whitespace-pre-line">{party.address}</p>}
        {party.attn && <p>Kind Attn.: {party.attn}</p>}
        <p className="mt-4 inline-block border-b border-black font-bold">Subject: {print.subject || ""}</p>
        {(party.enquiryRef || party.enquiryDate) && (
          <p className="mt-2">Ref.: {[party.enquiryRef, party.enquiryDate].filter(Boolean).join(" · ")}</p>
        )}
        <p className="mt-3">Dear Sir,</p>
        {print.intro && <p className="mt-2 whitespace-pre-line">{print.intro}</p>}
      </div>
      <div className="mt-4 space-y-5">
        {(print.items ?? []).map((item, itemIndex) => (
          <section key={`${item.title || "item"}-${itemIndex}`}>
            <h3 className="font-bold">{item.title}</h3>
            {item.spec && <p className="my-2 whitespace-pre-line border-l-2 border-black pl-3">{item.spec}</p>}
            <div className="space-y-3">
              {(item.sections ?? []).map((section, sectionIndex) => (
                <div key={`${section.caption || "section"}-${sectionIndex}`}>
                  {section.caption && <h4 className="mb-1 font-bold">{section.caption}</h4>}
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      {section.headers?.length ? (
                        <thead><tr>{section.headers.map((header, index) => (
                          <th key={index} className={`border-y border-black px-2 py-1 text-left font-bold ${index > 0 ? "text-right" : ""}`}>{asText(header)}</th>
                        ))}</tr></thead>
                      ) : null}
                      <tbody>{(section.rows ?? []).map((row, rowIndex) => (
                        <tr key={rowIndex}>{row.map((cell, cellIndex) => (
                          <td key={cellIndex} className={`border-b border-neutral-400 px-2 py-1 ${cellIndex > 0 ? "text-right" : ""}`}>{asText(cell)}</td>
                        ))}</tr>
                      ))}</tbody>
                    </table>
                  </div>
                  {section.note && <p className="mt-1 text-xs">{section.note}</p>}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
      {!!print.terms?.length && (
        <section className="mt-5">
          <h3 className="mb-1 font-bold">Terms and Conditions</h3>
          <ol className="list-decimal space-y-1 pl-5">{print.terms.map((term, index) => <li key={index}>{term}</li>)}</ol>
        </section>
      )}
      <div className="mt-5 space-y-1">
        <p>We trust our rates are in order and look forward to your valued order.</p>
        <p>Thanking you,</p>
        <p>Yours faithfully,</p>
        <p className="font-bold">For {letterhead?.companyName || ""}</p>
        <div className="flex h-[18mm] items-end">
          {quotation.status === "approved" && quotation.signed && letterhead?.signatureDataUrl && (
            <img src={letterhead.signatureDataUrl} alt={`Signature of ${letterhead.signatoryName || "signatory"}`} className="max-h-[16mm] max-w-[38mm] object-contain object-bottom" />
          )}
        </div>
        {letterhead?.signatoryName && <p className="font-bold">{letterhead.signatoryName}</p>}
        {letterhead?.designation && <p>{letterhead.designation}</p>}
        {letterhead?.phone && <p>{letterhead.phone}</p>}
      </div>
      <footer className="mt-auto pt-6">
        <div className="border-t border-black pt-2 text-center text-[10px]">
          {[letterhead?.address1, letterhead?.address2, letterhead?.emailLine].filter(Boolean).join(" · ")}
        </div>
      </footer>
    </article>
  );
}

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
  const print = content.print;
  if (print && typeof print === "object" && !Array.isArray(print)) {
    const printParty = (print as Record<string, unknown>).party;
    if (printParty && typeof printParty === "object" && !Array.isArray(printParty)) {
      const printName = (printParty as Record<string, unknown>).name;
      if (typeof printName === "string" && printName.trim()) return printName;
    }
  }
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
  submitted: "Waiting for sign",
  returned: "Returned",
  estimate_changed: "Estimate changed after submission",
  approved: "Approved",
};

function quotationStatusLabel(quotation: Quotation) {
  if (quotation.supersededByQuotationId != null) {
    return `Superseded by ${quotation.supersededByQuoteNo || "the revised quotation"}`;
  }
  if (quotation.status === "submitted") {
    return quotation.approverName
      ? `Waiting for ${quotation.approverName} to sign`
      : "Waiting for sign";
  }
  return STATUS_LABELS[quotation.status];
}

function formatSentTimestamp(value: string | Date) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value || "";
  return `${part("day")}-${part("month")}-${part("year")} ${part("hour")}:${part("minute")} ${part("dayPeriod").toLowerCase()}`;
}

function quotationSentLabel(quotation: Quotation) {
  const latest = quotation.shareSummary?.latest;
  if (!latest) return "—";
  const action = latest.action === "share" ? "shared by" : "downloaded by";
  const count = quotation.shareSummary.count > 1 ? ` · ${quotation.shareSummary.count} times` : "";
  return `Sent: ${action} ${latest.byName}, ${formatSentTimestamp(latest.at)}${count}`;
}

export default function Quotations() {
  const [, setLocation] = useLocation();
  const { user, featureCan, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const estimatorRole = readEstimatorRole();
  const canRead = !!estimatorRole || featureCan("estimating", "view");
  const canEditEstimates = estimatorRole === "admin" || featureCan("estimating", "edit");
  const isOwner = user?.isOwner === true;
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [signed, setSigned] = useState(false);
  const [markedDraft, setMarkedDraft] = useState(false);
  const [returnNote, setReturnNote] = useState("");
  const [pendingAction, setPendingAction] = useState<"approve" | "return" | "sign" | "delete" | null>(null);
  const [letterheadForm, setLetterheadForm] = useState<LetterheadForm>(emptyLetterhead);
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [newSignatureDataUrl, setNewSignatureDataUrl] = useState<string | null>(null);
  const [savingLetterhead, setSavingLetterhead] = useState(false);
  const [exporting, setExporting] = useState<"download" | "share" | null>(null);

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
  const letterheadQuery = useQuery<QuotationLetterhead & {
    hasSignature?: boolean;
    savedByName?: string;
    savedAt?: string;
  }>({
    queryKey: ["/api/quotations/letterhead"],
    enabled: isOwner,
    queryFn: () => requestJson("/api/quotations/letterhead"),
  });

  useEffect(() => {
    const saved = letterheadQuery.data;
    if (!saved) return;
    setLetterheadForm({
      companyName: saved.companyName || "",
      address1: saved.address1 || "",
      address2: saved.address2 || "",
      emailLine: saved.emailLine || "",
      gstin: saved.gstin || "",
      signatoryName: saved.signatoryName || "",
      designation: saved.designation || "",
      phone: saved.phone || "",
    });
    setLogoDataUrl(saved.logoDataUrl || null);
  }, [letterheadQuery.data]);

  async function readImageFile(file: File | undefined, kind: "logo" | "signature") {
    if (!file) return;
    const allowed = kind === "logo" ? ["image/png", "image/jpeg"] : ["image/png"];
    if (!allowed.includes(file.type)) {
      toast({ title: kind === "logo" ? "Choose a PNG or JPEG logo" : "Choose a PNG signature", variant: "destructive" });
      return;
    }
    if (file.size > 500 * 1024) {
      toast({ title: "Image must be 500 KB or smaller", variant: "destructive" });
      return;
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read image."));
      reader.onerror = () => reject(new Error("Could not read image."));
      reader.readAsDataURL(file);
    }).catch(error => {
      toast({ title: error instanceof Error ? error.message : "Could not read image.", variant: "destructive" });
      return "";
    });
    if (kind === "logo") setLogoDataUrl(dataUrl || null);
    else setNewSignatureDataUrl(dataUrl || null);
  }

  async function saveLetterhead() {
    setSavingLetterhead(true);
    try {
      await requestJson("/api/quotations/letterhead", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...letterheadForm,
          ...(logoDataUrl ? { logoDataUrl } : {}),
          ...(newSignatureDataUrl ? { signatureDataUrl: newSignatureDataUrl } : {}),
        }),
      });
      setNewSignatureDataUrl(null);
      await queryClient.invalidateQueries({ queryKey: ["/api/quotations/letterhead"] });
      toast({ title: "Letterhead and signature saved" });
    } catch (error) {
      toast({
        title: "Could not save letterhead",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSavingLetterhead(false);
    }
  }

  async function createPdfPayload(id: number) {
    const result = await requestJson(`/api/quotations/${id}/export`);
    const quote = result.quotation as Quotation;
    const print = printableContent(quote.content);
    if (!print) throw new Error("Created before the quotation generator — generate again.");
    const doc = buildQuotationPdf({
      print,
      letterhead: result.letterhead as QuotationLetterhead,
      quoteNo: quote.quoteNo,
      approvedAt: quote.approvedAt,
      markedDraft: quote.markedDraft,
    });
    return {
      doc,
      fileName: quotationPdfFileName(quote.quoteNo, partyText(quote.content)),
    };
  }

  async function recordSentAction(id: number, action: "download" | "share") {
    await requestJson(`/api/quotations/${id}/shares`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["/api/quotations"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/quotations", id] }),
    ]);
  }

  async function downloadPdf(id: number) {
    setExporting("download");
    let downloaded = false;
    try {
      const { doc, fileName } = await createPdfPayload(id);
      doc.save(fileName);
      downloaded = true;
      await recordSentAction(id, "download");
    } catch (error) {
      toast({
        title: downloaded ? "PDF downloaded, but history could not be recorded" : "Could not create PDF",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setExporting(null);
    }
  }

  async function sharePdf(id: number) {
    setExporting("share");
    let shared = false;
    try {
      const { doc, fileName } = await createPdfPayload(id);
      const blob = doc.output("blob");
      const file = new File([blob], fileName, { type: "application/pdf" });
      if (typeof navigator.share === "function" && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: fileName });
      } else {
        doc.save(fileName);
      }
      shared = true;
      await recordSentAction(id, "share");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      toast({
        title: shared ? "PDF shared, but history could not be recorded" : "Could not share PDF",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setExporting(null);
    }
  }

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

  async function addSignature() {
    if (selectedId == null) return;
    setPendingAction("sign");
    try {
      await requestJson(`/api/quotations/${selectedId}/sign`, { method: "POST" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/quotations"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/quotations", selectedId] }),
      ]);
      toast({ title: "Signature added to quotation" });
    } catch (error) {
      toast({
        title: "Could not add signature",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPendingAction(null);
    }
  }

  async function deleteQuotation(id: number) {
    if (!window.confirm("Delete this unapproved quotation? This cannot be undone.")) return;
    setPendingAction("delete");
    try {
      await requestJson(`/api/quotations/${id}`, { method: "DELETE" });
      await queryClient.invalidateQueries({ queryKey: ["/api/quotations"] });
      setSelectedId(null);
      toast({ title: "Quotation deleted" });
    } catch (error) {
      toast({
        title: "Could not delete quotation",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setPendingAction(null);
    }
  }

  function reviseQuotation(quotation: Quotation) {
    window.location.href = `/mix-calculator?reviseQuotationId=${quotation.id}&estimateId=${quotation.estimateId}`;
  }

  const selected = detailQuery.data;
  const content = selected?.content ?? {};
  const print = printableContent(content);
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

      {isOwner && (
        <Card data-testid="quotation-letterhead-settings">
          <CardContent className="space-y-4 p-4">
            <div>
              <h2 className="text-lg font-semibold">Letterhead &amp; signature</h2>
              <p className="text-sm text-muted-foreground">Set the company details used on approved quotation PDFs.</p>
            </div>
            {letterheadQuery.isError && <p className="text-sm text-destructive">Could not load letterhead settings.</p>}
            <div className="grid gap-3 md:grid-cols-2">
              {([
                ["companyName", "Company name"],
                ["address1", "Address line 1"],
                ["address2", "Address line 2"],
                ["emailLine", "E-mail line"],
                ["gstin", "GSTIN"],
                ["signatoryName", "Signatory name"],
                ["designation", "Designation"],
                ["phone", "Phone"],
              ] as const).map(([key, label]) => (
                <div key={key} className="space-y-1">
                  <Label htmlFor={`quotation-letterhead-${key}`}>{label}</Label>
                  <Input
                    id={`quotation-letterhead-${key}`}
                    value={letterheadForm[key] || ""}
                    onChange={event => setLetterheadForm(current => ({ ...current, [key]: event.target.value }))}
                    data-testid={`input-letterhead-${key}`}
                  />
                </div>
              ))}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="quotation-letterhead-logo">Letterhead logo (PNG/JPEG, max 500 KB)</Label>
                <Input id="quotation-letterhead-logo" type="file" accept="image/png,image/jpeg"
                  onChange={event => void readImageFile(event.target.files?.[0], "logo")} data-testid="input-letterhead-logo" />
                {logoDataUrl && <img src={logoDataUrl} alt="Letterhead logo preview" className="max-h-16 max-w-48 object-contain" />}
              </div>
              <div className="space-y-2">
                <Label htmlFor="quotation-letterhead-signature">Signature of {letterheadForm.signatoryName.trim() || "signatory"} (transparent PNG, max 500 KB)</Label>
                <Input id="quotation-letterhead-signature" type="file" accept="image/png"
                  onChange={event => void readImageFile(event.target.files?.[0], "signature")} data-testid="input-letterhead-signature" />
                <p className="text-xs text-muted-foreground">
                  {newSignatureDataUrl ? "New signature selected." : letterheadQuery.data?.hasSignature ? "A signature is saved. Choose a PNG to replace it." : "No signature saved."}
                </p>
              </div>
            </div>
            {letterheadQuery.data?.savedByName && (
              <p className="text-xs text-muted-foreground">
                Saved by {letterheadQuery.data.savedByName} · {formatTimestamp(letterheadQuery.data.savedAt)}
              </p>
            )}
            <div className="flex justify-end">
              <Button onClick={() => void saveLetterhead()} disabled={savingLetterhead || letterheadQuery.isLoading} data-testid="button-save-letterhead">
                {savingLetterhead && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save letterhead
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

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
                  <th className="px-4 py-3">Sent</th>
                </tr>
              </thead>
              <tbody>
                {listQuery.isLoading ? (
                  <tr><td colSpan={7} className="px-4 py-12 text-center text-muted-foreground">Loading quotations…</td></tr>
                ) : listQuery.error ? (
                  <tr><td colSpan={7} className="px-4 py-12 text-center text-destructive">Could not load quotations.</td></tr>
                ) : !listQuery.data?.length ? (
                  <tr><td colSpan={7} className="px-4 py-12 text-center text-muted-foreground">No quotations yet.</td></tr>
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
                      <td className="px-4 py-3">{quotationStatusLabel(quotation)}</td>
                      <td className="px-4 py-3">{quotation.submittedByName} · {formatTimestamp(quotation.submittedAt)}</td>
                      <td className="px-4 py-3">{statusActor}</td>
                      <td className="px-4 py-3">{quotationSentLabel(quotation)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={selectedId != null} onOpenChange={open => { if (!open) setSelectedId(null); }}>
        <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto" data-testid="quotation-detail">
          <DialogHeader>
            <DialogTitle>{selected?.quoteNo || "Quotation"} — {selected ? quotationStatusLabel(selected) : ""}</DialogTitle>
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
                {selected.revisionOf != null && <div><span className="text-muted-foreground">Revision of:</span> {selected.revisionOf}</div>}
                {selected.supersededByQuotationId != null && (
                  <div className="sm:col-span-2 font-medium">Superseded by {selected.supersededByQuoteNo || "the revised quotation"}</div>
                )}
              </div>
              <p className="text-sm text-muted-foreground" data-testid="quotation-sent-summary">{quotationSentLabel(selected)}</p>
              {isOwner && selected.status === "approved" && !selected.signed && (
                <div className="flex justify-end">
                  <Button
                    variant="outline"
                    onClick={() => void addSignature()}
                    disabled={pendingAction != null}
                    data-testid="button-add-quotation-signature"
                  >
                    {pendingAction === "sign" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Add my signature
                  </Button>
                </div>
              )}
              {selected.status === "approved" && selected.supersededByQuotationId == null && print && (
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" onClick={() => void downloadPdf(selected.id)} disabled={exporting != null} data-testid="button-download-quotation-pdf">
                    {exporting === "download" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
                    Download PDF
                  </Button>
                  <Button variant="outline" onClick={() => void sharePdf(selected.id)} disabled={exporting != null} data-testid="button-share-quotation-pdf">
                    {exporting === "share" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Share2 className="mr-2 h-4 w-4" />}
                    Share
                  </Button>
                </div>
              )}
              {selected.status === "approved" && selected.supersededByQuotationId == null && canEditEstimates && (
                <div className="flex justify-end">
                  <Button
                    variant="outline"
                    onClick={() => reviseQuotation(selected)}
                    data-testid="button-revise-quotation"
                  >
                    Revise
                  </Button>
                </div>
              )}
              {isOwner && ["submitted", "returned", "estimate_changed"].includes(selected.status) && (
                <div className="flex justify-end">
                  <Button
                    variant="destructive"
                    onClick={() => void deleteQuotation(selected.id)}
                    disabled={pendingAction != null}
                    data-testid="button-delete-quotation"
                  >
                    {pendingAction === "delete" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Delete
                  </Button>
                </div>
              )}
              {print ? (
                <PrintableQuotation quotation={selected} print={print} letterhead={selected.letterhead} />
              ) : (
                <>
                  <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="quotation-pre-generator-note">
                    Created before the quotation generator — generate again. PDF and sharing are unavailable for this quotation.
                  </p>
                  <div className="space-y-3">
                    {sections.filter(([, value]) => value != null && value !== "").map(([label, value]) => (
                      <section key={label} className="rounded-md border p-3">
                        <h3 className="mb-2 text-sm font-semibold">{label}</h3>
                        <pre className="whitespace-pre-wrap break-words font-sans text-sm text-muted-foreground">{valueText(value)}</pre>
                      </section>
                    ))}
                  </div>
                </>
              )}
              <section className="rounded-md border p-3" data-testid="quotation-status-history">
                <h3 className="mb-2 text-sm font-semibold">Status history</h3>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  <li>Submitted by {selected.submittedByName} · {formatTimestamp(selected.submittedAt)}</li>
                  {selected.returnedAt && <li>Returned by {selected.returnedByName || selected.approverName || "Approver"} · {formatTimestamp(selected.returnedAt)}{selected.returnNote ? ` — ${selected.returnNote}` : ""}</li>}
                  {selected.estimateChangedAt && <li>Estimate changed by {selected.estimateChangedByName || "Unknown"} · {formatTimestamp(selected.estimateChangedAt)}</li>}
                  {selected.approvedAt && selected.approvedSigned != null && selected.approvedMarkedDraft != null ? (
                    <li>Approved — {selected.approvedSigned ? "signed" : "unsigned"}{selected.approvedMarkedDraft ? ", marked DRAFT" : ""} — {selected.approvedByName || selected.approverName || "Approver"} · {formatTimestamp(selected.approvedAt)}</li>
                  ) : selected.approvedAt ? (
                    <>
                      <li>Approved by {selected.approvedByName || selected.approverName || "Approver"} · {formatTimestamp(selected.approvedAt)}</li>
                      <li>Signature: {selected.signed ? "included" : "not included"} · Marked draft: {selected.markedDraft ? "yes" : "no"}</li>
                    </>
                  ) : null}
                  {selected.signed && selected.approvedSigned === false && selected.signedAt && (
                    <li>Signature added — {selected.signedByName || selected.approverName || "Approver"}, {formatTimestamp(selected.signedAt)}</li>
                  )}
                </ul>
              </section>
              {isOwner && selected.status === "submitted" && (
                <section className="space-y-4 rounded-md border border-amber-300 bg-amber-50/60 p-4">
                  <h3 className="font-semibold">Approval decision</h3>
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
