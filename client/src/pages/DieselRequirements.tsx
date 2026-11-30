import { useState, useMemo, useEffect } from "react";
import { usePersistedFilters } from "@/hooks/use-persisted-filters";
import { DieselDirectFillReview, directFillStatus } from "@/components/DieselDirectFillReview";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Link, useLocation, useSearch } from "wouter";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DIESEL_RECEIPT_STATUS_LABELS, CANCELLED_RECEIPT_STOCK_NOTE, type DieselReceiptStatus } from "@shared/dieselReceiptStatus";
import { useOrigin } from "@/hooks/use-origin";
import { ChevronLeft, Plus, Loader2, Fuel, X, Check, Trash2, Pencil, AlertTriangle } from "lucide-react";
import { EditPermissionButton } from "@/components/EditPermissionButton";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth-context";
import { format } from "date-fns";
import type { DieselRequirementWithItems, DieselRequirement, DieselRequirementItem, EquipmentMasterType } from "@shared/schema";
import { LocationPicker, locationLabel, SECTION_OPTIONS } from "@/components/LocationPicker";
import type { LocationValue } from "@/components/LocationPicker";
import { useFeatureFlags } from "@/lib/featureFlags";
import { AttachmentUploader } from "@/components/AttachmentUploader";
import { AttachmentGallery } from "@/components/AttachmentGallery";
import type { Attachment } from "@shared/schema";
import { computeEquipmentUsage } from "@shared/equipmentUsage";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import * as XLSX from "xlsx";
import { dieselRequisitionNo } from "@shared/dieselRequisitionNo";
import { DailyDieselReport } from "@/components/DailyDieselReport";
import { DieselSupplierPicker } from "@/components/DieselSupplierPicker";
import {
  findCloseDieselSupplierMatch,
  type DieselSupplierSuggestion,
  type DieselSupplierAlias,
  type DieselSupplierVendor,
} from "@shared/dieselSupplier";

let nextDieselFormRowId = 1;

type ViewMode = "list" | "form" | "detail" | "update" | "report" | "daily-report";

interface FormItem {
  rowId: number;
  equipmentId: number | null;
  equipmentName: string;
  purpose: string;
  estHours: string;
  norm: string;
  normType: "hourly" | "distance";
  plannedQty: string;
  manualQty?: boolean;
}

interface ApprovalItem {
  itemId: number;
  approvedQty: number;
}

interface VerificationItem {
  itemId: number;
  verifiedQty: string;
  reason: string;
}

function RequirementFacts({ requirement, raisedFrom, dateText }: { requirement: DieselRequirementWithItems; raisedFrom: string; dateText: string }) {
  const statusLabel = requirement.status === "pending" ? "Waiting for verification"
    : requirement.status === "verified" ? "Verified — waiting for approval"
      : requirement.status === "sent_back" ? "Sent back" : requirement.status;
  return <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
    <div><p className="text-[12px] font-semibold text-muted-foreground uppercase">DATE</p><p className="font-semibold mt-1" data-testid="text-detail-date">{dateText}</p></div>
    <div><p className="text-[12px] font-semibold text-muted-foreground uppercase">RAISED BY</p><p className="font-semibold mt-1" data-testid="text-detail-raised-by">{requirement.raisedBy}</p></div>
    <div><p className="text-[12px] font-semibold text-muted-foreground uppercase">RAISED FROM</p><p className="font-semibold mt-1" data-testid="text-detail-location">{raisedFrom}</p></div>
    <div><p className="text-[12px] font-semibold text-muted-foreground uppercase">APPROVED BY</p><p className="font-semibold mt-1">{requirement.approvedBy || "\u2014"}</p></div>
    <div><p className="text-[12px] font-semibold text-muted-foreground uppercase">EQUIPMENT</p><p className="font-semibold mt-1">{requirement.items?.length || 0} ITEMS</p></div>
    <div><p className="text-[12px] font-semibold text-muted-foreground uppercase">TOTAL REQUIRED</p><p className="font-semibold mt-1 text-amber-600" data-testid="text-detail-total">{Math.round(requirement.totalPlanned)} L</p></div>
    <div><p className="text-[12px] font-semibold text-muted-foreground uppercase">STATUS</p><p className="font-semibold mt-1">{statusLabel}</p></div>
  </div>;
}

function parseAuditTimestamp(value: string | Date | null | undefined, indiaWallTime = false): Date | null {
  if (!value) return null;
  const date = value instanceof Date
    ? value
    : new Date(indiaWallTime
      ? `${value.replace(" ", "T")}${/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? "" : "+05:30"}`
      : /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? `${value}T00:00:00+05:30`
        : /[zZ]|[+-]\d{2}:?\d{2}$/.test(value)
          ? value
          : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatIndiaDateTime(value: string | Date | null | undefined, indiaWallTime = false): string | null {
  const date = parseAuditTimestamp(value, indiaWallTime);
  if (!date) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("day")} ${part("month")} ${part("year")}, ${part("hour")}:${part("minute")} ${part("dayPeriod").toUpperCase()}`;
}

function formatIndiaDate(value: string | Date | null | undefined): string | null {
  const date = parseAuditTimestamp(value);
  if (!date) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("day")} ${part("month")} ${part("year")}`;
}

function getRequirementWorkflowSteps(
  requirement: DieselRequirementWithItems,
  receiptState?: DieselReceiptStatusEntry,
) {
  const validReceipts = (receiptState?.receipts ?? []).filter((receipt) => !receipt.isCancelled);
  const receivedDetails = requirement.filledDirectly
    ? `Filled directly${formatIndiaDate(requirement.filledOn) ? ` · ${formatIndiaDate(requirement.filledOn)}` : ""}`
    : validReceipts.map((receipt) => {
      const timestamp = receipt.time
        ? formatIndiaDateTime(`${receipt.date} ${receipt.time}`, true)
        : formatIndiaDate(receipt.date);
      return [
        receipt.finalSubmittedBy ? `Received by ${receipt.finalSubmittedBy}` : "Received",
        timestamp,
      ].filter(Boolean).join(" · ");
    }).join("; ");
  const paid = (requirement as any).paymentStatus === "paid";
  const purchased = requirement.status === "purchased";
  const approved = requirement.status === "approved" || purchased;
  const received = Boolean(requirement.filledDirectly || validReceipts.length);
  const sentBack = requirement.status === "sent_back";
  const verified = Boolean(requirement.verifiedAt);
  const verificationSkipped = Boolean(requirement.approvedWithoutVerification);
  const verificationDetails = sentBack
    ? [
      requirement.verifiedBy ? `Sent back by ${requirement.verifiedBy}` : "Sent back",
      formatIndiaDateTime(requirement.verifiedAt),
      requirement.verifyRemarks,
    ].filter(Boolean).join(" · ")
    : verificationSkipped
      ? "Skipped — approved by Owner without verification"
      : [
        requirement.verifiedBy ? `Verified by ${requirement.verifiedBy}` : null,
        formatIndiaDateTime(requirement.verifiedAt),
      ].filter(Boolean).join(" · ");
  return [
    {
      key: "raised",
      label: "RAISED",
      done: true,
      detail: [requirement.raisedBy ? `Raised by ${requirement.raisedBy}` : null, formatIndiaDateTime(requirement.createdAt)].filter(Boolean).join(" · "),
      summary: [requirement.raisedBy ? `Raised by ${requirement.raisedBy}` : null, formatIndiaDateTime(requirement.createdAt)].filter(Boolean).join(" · "),
    },
    {
      key: "verified",
      label: "VERIFIED",
      done: verified || verificationSkipped || sentBack,
      detail: verificationDetails,
      summary: verificationDetails,
    },
    {
      key: "approved",
      label: "APPROVED",
      done: approved,
      detail: [requirement.approvedBy ? `Approved by ${requirement.approvedBy}` : null, formatIndiaDateTime(requirement.approvedAt)].filter(Boolean).join(" · "),
      summary: [requirement.approvedBy ? `Approved by ${requirement.approvedBy}` : null, formatIndiaDateTime(requirement.approvedAt)].filter(Boolean).join(" · "),
    },
    {
      key: "purchased",
      label: "PURCHASED",
      done: purchased,
      detail: formatIndiaDateTime(requirement.purchasedAt) ?? "",
      summary: formatIndiaDateTime(requirement.purchasedAt) ?? "",
    },
    {
      key: "received",
      label: "RECEIVED",
      done: received,
      detail: receivedDetails,
      summary: receivedDetails,
    },
    {
      key: "paid",
      label: "PAID",
      done: paid,
      detail: [
        (requirement as any).paymentRecordedBy ? `Paid by ${(requirement as any).paymentRecordedBy}` : null,
        formatIndiaDateTime(requirement.paidAt),
      ].filter(Boolean).join(" · "),
      summary: [
        (requirement as any).paymentRecordedBy ? `Paid by ${(requirement as any).paymentRecordedBy}` : null,
        formatIndiaDateTime(requirement.paidAt),
      ].filter(Boolean).join(" · "),
    },
  ];
}

function RequirementEquipmentTable({ requirement, approvalItems, canApprove, onApprovalChange }: {
  requirement: DieselRequirementWithItems; approvalItems?: ApprovalItem[]; canApprove?: boolean;
  onApprovalChange?: (id: number, quantity: number) => void;
}) {
  const approving = requirement.status === "verified" && !!onApprovalChange && !!canApprove;
  const showApproved = approving || requirement.status === "approved" || requirement.status === "purchased";
  return <CardContent className="p-0 overflow-x-auto">
    <table className="w-full text-sm" data-testid="table-equipment-detail">
      <thead><tr className="border-b">
        {["#", "EQUIPMENT / DG", "PURPOSE", "HRS / KM", "NORM", "PLANNED (L)", ...(requirement.status === "verified" ? ["VERIFIED (L)", "VERIFY REASON"] : []), ...(showApproved ? [approving ? "APPROVE (L)" : "APPROVED (L)"] : [])].map((label, index) =>
          <th key={label} className={`${index >= 5 ? "text-right" : "text-left"} text-[12px] font-bold text-muted-foreground uppercase p-2`}>{label}</th>)}
      </tr></thead>
      <tbody>{requirement.items?.map((item, index) => {
        const approvalItem = approvalItems?.find(row => row.itemId === item.id);
        const approvalMaximum = item.verifiedQty ?? item.plannedQty;
        const isReduced = approvalItem && approvalItem.approvedQty < approvalMaximum;
        return <tr key={item.id} className="border-b last:border-b-0">
          <td className="p-2 text-muted-foreground">{index + 1}</td>
          <td className="p-2 font-semibold" data-testid={`text-equip-name-${item.id}`}>{item.equipmentName}</td>
          <td className="p-2">{item.purpose || "\u2014"}</td>
          <td className="p-2">{item.estHours != null ? `${item.estHours} ${item.normType === "distance" ? "km" : "hrs"}` : "\u2014"}</td>
          <td className="p-2">{item.norm != null ? <span>{item.norm} {item.normType === "distance" ? "L/km" : "L/hr"}
            {item.normType === "distance" && item.norm > 0 && <span className="text-[12px] text-blue-600 ml-1">({(1 / item.norm).toFixed(2)} km/L)</span>}
          </span> : "\u2014"}</td>
          <td className="p-2 text-right text-muted-foreground">{Math.round(item.plannedQty)}</td>
          {requirement.status === "verified" && <>
            <td className="p-2 text-right font-semibold" data-testid={`text-verified-qty-${item.id}`}>{item.verifiedQty != null ? Math.round(item.verifiedQty) : "\u2014"}</td>
            <td className="p-2 text-sm">{item.verifyReason || "\u2014"}</td>
          </>}
          {approving ? <td className="p-2 text-right">
            <Input type="number" className={`w-20 text-center inline-block font-bold ${isReduced ? "border-amber-400 text-amber-600 bg-amber-50 dark:bg-amber-900/20" : "border-green-300 text-green-600 bg-green-50 dark:bg-green-900/20"}`}
              value={approvalItem?.approvedQty ?? approvalMaximum} min={0} max={approvalMaximum}
              onChange={event => onApprovalChange!(item.id, Math.min(parseFloat(event.target.value) || 0, approvalMaximum))}
              data-testid={`input-approve-qty-${item.id}`} />
            {isReduced && <p className="text-[12px] text-amber-600 font-semibold mt-1">Reduced from {Math.round(approvalMaximum)}</p>}
          </td> : showApproved ? <td className="p-2 text-right font-bold text-green-600" data-testid={`text-approved-qty-${item.id}`}>{item.approvedQty != null ? Math.round(item.approvedQty) : "\u2014"}</td> : null}
        </tr>;
      })}</tbody>
      <tfoot><tr className="bg-amber-50 dark:bg-amber-900/10 border-t-2 border-amber-500">
        <td colSpan={5} className="p-3 text-right font-bold">TOTAL PLANNED</td>
        <td className="p-3 text-right text-muted-foreground font-bold">{Math.round(requirement.totalPlanned)} L</td>
        {requirement.status === "verified" && <>
          <td className="p-3 text-right font-semibold">{Math.round(requirement.items?.reduce((sum, item) => sum + (item.verifiedQty ?? 0), 0) || 0)} L</td>
          <td />
        </>}
        {showApproved && <td className="p-3 text-right font-extrabold text-green-600 text-lg" data-testid="text-approval-total">
          {approving ? `${Math.round((approvalItems ?? []).reduce((sum, item) => sum + (item.approvedQty || 0), 0))} L` : requirement.totalApproved != null ? `${Math.round(requirement.totalApproved)} L` : "\u2014"}
        </td>}
      </tr></tfoot>
    </table>
  </CardContent>;
}

function StatusSteps({ requirement, receiptState }: { requirement: DieselRequirementWithItems; receiptState?: DieselReceiptStatusEntry }) {
  const steps = getRequirementWorkflowSteps(requirement, receiptState);
  const activeIndex = steps.findIndex((step) => !step.done);
  return (
    <div className="grid grid-cols-2 md:grid-cols-6 gap-3" data-testid="status-steps">
      {steps.map((step, i) => {
        const isDone = step.done;
        const isActive = i === activeIndex;
        return (
          <div key={step.key} className="min-w-0 space-y-1">
            <Badge
              variant="outline"
              className={
                isDone
                  ? "bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400 border-green-300 dark:border-green-700"
                  : isActive
                    ? "bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-700"
                    : "text-muted-foreground"
              }
            >
              {isDone ? <Check className="w-3 h-3 mr-1" /> : null}
              {step.label}
            </Badge>
            <p className="text-xs text-muted-foreground break-words" data-testid={`workflow-${step.key}`}>
              {isDone ? step.detail || "—" : "Pending"}
            </p>
          </div>
        );
      })}
      {requirement.status === "rejected" && (
        <Badge variant="outline" className="bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 border-red-300 dark:border-red-700">
          <X className="w-3 h-3 mr-1" /> REJECTED
        </Badge>
      )}
    </div>
  );
}

// Batch 06M: compact purchase summary shown on purchased requirements —
// bill/payment evidence indicators + PI-style payment details + evidence viewer.
// 06M-C: derived receipt state served by /api/diesel-requirements/receipt-status
export interface DieselReceiptStatusEntry {
  purchasedQty: number;
  receivedQty: number;
  pendingQty: number;
  overReceiptQty: number;
  status: DieselReceiptStatus;
  validReceiptCount: number;
  cancelledReceiptCount: number;
  receipts: {
    id: number;
    date: string;
    time: string | null;
    invoiceDate: string;
    quantity: number;
    uom: string;
    supplier: string | null;
    challanNumber: string | null;
    receiptNo: string | null;
    isCancelled: boolean;
    finalSubmittedBy: string | null;
  }[];
}

function receiptStatusBadge(state: DieselReceiptStatusEntry | undefined) {
  if (!state) return null;
  const cls =
    state.status === "fully_received"
      ? "bg-green-50 text-green-700 border-green-300 dark:bg-green-900/20 dark:text-green-400 dark:border-green-700"
      : state.status === "partly_received"
        ? "bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-900/20 dark:text-amber-400 dark:border-amber-700"
        : "bg-red-50 text-red-700 border-red-300 dark:bg-red-900/20 dark:text-red-400 dark:border-red-700";
  return (
    <Badge variant="outline" className={cls} data-testid="badge-receipt-status">
      {DIESEL_RECEIPT_STATUS_LABELS[state.status].toUpperCase()}
    </Badge>
  );
}

// 06M-C: PHYSICAL RECEIPT panel on a purchased Daily Diesel Requirement —
// Purchased / Received / Pending / Variance, linked receipts, and the
// persistent Record Material Receipt action (until fully received).
function DieselReceiptPanel({
  state,
  canRecordReceipt,
  onRecordReceipt,
}: {
  state: DieselReceiptStatusEntry | undefined;
  canRecordReceipt: boolean;
  onRecordReceipt: () => void;
}) {
  const [showReceipts, setShowReceipts] = useState(false);
  if (!state) return null;
  return (
    <Card data-testid="card-physical-receipt">
      <CardHeader>
        <CardTitle className="text-base">PHYSICAL RECEIPT</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-3 gap-4">
          <div>
            <p className="text-[12px] font-semibold text-muted-foreground uppercase">PURCHASED</p>
            <p className="font-semibold mt-1" data-testid="text-receipt-purchased">{state.purchasedQty} L</p>
          </div>
          <div>
            <p className="text-[12px] font-semibold text-muted-foreground uppercase">RECEIVED</p>
            <p className="font-semibold mt-1" data-testid="text-receipt-received">{state.receivedQty} L</p>
          </div>
          <div>
            <p className="text-[12px] font-semibold text-muted-foreground uppercase">PENDING</p>
            <p className="font-semibold mt-1" data-testid="text-receipt-pending">{state.pendingQty} L</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {receiptStatusBadge(state)}
          {state.overReceiptQty > 0 && (
            <Badge variant="outline" className="bg-purple-50 text-purple-700 border-purple-300 dark:bg-purple-900/20 dark:text-purple-400 dark:border-purple-700" data-testid="badge-over-receipt">
              VARIANCE +{state.overReceiptQty} L OVER-RECEIVED
            </Badge>
          )}
        </div>
        {state.cancelledReceiptCount > 0 && (
          <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 p-3 text-sm text-amber-800 dark:text-amber-300" data-testid="note-cancelled-receipt">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{CANCELLED_RECEIPT_STOCK_NOTE}</span>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {state.receipts.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setShowReceipts((v) => !v)} data-testid="button-view-receipts">
              {showReceipts ? "HIDE RECEIPTS" : `VIEW RECEIPTS (${state.receipts.length})`}
            </Button>
          )}
          {canRecordReceipt && state.status !== "fully_received" && (
            <Button size="sm" onClick={onRecordReceipt} data-testid="button-record-receipt">
              {state.status === "partly_received" ? "RECORD BALANCE RECEIPT" : "RECORD MATERIAL RECEIPT"}
            </Button>
          )}
        </div>
        {showReceipts && (
          <div className="space-y-2" data-testid="list-linked-receipts">
            {state.receipts.map((r) => (
              <div key={r.id} className={`rounded-md border p-2 text-sm flex flex-wrap gap-x-4 gap-y-1 ${r.isCancelled ? "opacity-60" : ""}`} data-testid={`row-linked-receipt-${r.id}`}>
                <span className="font-medium">Invoice {r.invoiceDate}</span>
                <span className="text-muted-foreground">Entered {r.date}{r.time ? ` ${r.time}` : ""}</span>
                <span className="font-semibold">{r.quantity} {r.uom}</span>
                {r.supplier && <span>{r.supplier}</span>}
                {(r.challanNumber || r.receiptNo) && <span className="text-muted-foreground">{r.challanNumber || r.receiptNo}</span>}
                {r.finalSubmittedBy && <span className="text-muted-foreground">By {r.finalSubmittedBy}</span>}
                <span className={r.isCancelled ? "text-red-600 font-medium" : "text-green-600"}>{r.isCancelled ? "CANCELLED" : "VALID"}</span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// 06M-F §5: explicit, deliberate Mark-as-Paid dialog — its own action so
// filling in Payment Mode while recording the purchase can never flip the
// status. Reuses the same mode/payer options as Edit Purchase Details.
function MarkAsPaidDialog({ requirement, open, onClose }: { requirement: DieselRequirementWithItems; open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const [mode, setMode] = useState<string>((requirement as any).paymentMode || "");
  const existingPaidBy = (requirement as any).paidBy as string | null;
  const existingIsCompany = existingPaidBy?.toLowerCase() === "company";
  const [payer, setPayer] = useState<"company" | "personal">(existingPaidBy && !existingIsCompany ? "personal" : "company");
  const [payerName, setPayerName] = useState<string>(existingPaidBy && !existingIsCompany ? existingPaidBy : "");
  const [paymentAccountKey, setPaymentAccountKey] = useState<string>(
    existingIsCompany ? ((requirement as any).paymentAccountKey || "") : "",
  );
  const accountsQuery = useQuery<{ id: string; name: string; type: string }[]>({
    queryKey: ["/api/vendor-bills/company-accounts"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/vendor-bills/company-accounts");
      return res.json();
    },
    enabled: open && payer === "company",
    retry: false,
  });

  const mutation = useMutation({
    mutationFn: async () => {
      const paidBy = payer === "company" ? "company" : payerName.trim();
      const res = await apiRequest("PATCH", `/api/diesel-requirements/${requirement.id}/payment-status`, {
        paymentStatus: "paid",
        paymentMode: mode,
        paidBy,
        paymentAccountKey: payer === "company" ? paymentAccountKey : null,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements"] });
      toast({ title: "MARKED AS PAID" });
      onClose();
    },
    onError: (err: any) => toast({ title: "COULD NOT MARK AS PAID", description: err?.message, variant: "destructive" }),
  });

  const accounts = accountsQuery.data;
  const accountsLoading = accountsQuery.isLoading || accountsQuery.isFetching;
  const selectedKnownAccount = payer === "company"
    && !!paymentAccountKey
    && !!accounts?.some((account) => account.id === paymentAccountKey);
  const valid = !!mode
    && (payer === "company" ? selectedKnownAccount && !accountsLoading && !accountsQuery.isError : payerName.trim().length > 0);

  return (
    <AlertDialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <AlertDialogContent data-testid="dialog-mark-paid">
        <AlertDialogHeader>
          <AlertDialogTitle>MARK PAYMENT AS PAID</AlertDialogTitle>
          <AlertDialogDescription>
            Confirm this diesel purchase bill has actually been settled. Payment Mode and Paid By are required.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-3">
          <div>
            <Label className="text-sm">PAYMENT MODE</Label>
            <Select value={mode} onValueChange={setMode}>
              <SelectTrigger data-testid="select-markpaid-mode">
                <SelectValue placeholder="SELECT MODE" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cash">CASH</SelectItem>
                <SelectItem value="credit">CREDIT</SelectItem>
                <SelectItem value="advance">ADVANCE</SelectItem>
                <SelectItem value="upi">UPI</SelectItem>
                <SelectItem value="cheque">CHEQUE</SelectItem>
                <SelectItem value="rtgs">RTGS / NEFT</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-sm">PAID BY</Label>
            <Select value={payer} onValueChange={(v) => {
              const nextPayer = v as "company" | "personal";
              setPayer(nextPayer);
              if (nextPayer === "personal") setPaymentAccountKey("");
            }}>
              <SelectTrigger data-testid="select-markpaid-paidby">
                <SelectValue placeholder="SELECT PAYER" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="company">COMPANY ACCOUNT</SelectItem>
                <SelectItem value="personal">PERSONAL</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {payer === "company" && (
            <div>
              <Label className="text-sm">BANK / ACCOUNT</Label>
              <Select
                value={paymentAccountKey || undefined}
                onValueChange={setPaymentAccountKey}
                disabled={accountsLoading || accountsQuery.isError || !accounts?.length}
              >
                <SelectTrigger data-testid="select-markpaid-payment-account">
                  <SelectValue placeholder="SELECT ACCOUNT" />
                </SelectTrigger>
                <SelectContent>
                  {(accounts || []).map((account) => (
                    <SelectItem key={account.id} value={account.id}>{account.name} · {account.type}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {accountsLoading && (
                <p className="mt-1 text-xs text-muted-foreground flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" /> LOADING COMPANY ACCOUNTS...
                </p>
              )}
              {accountsQuery.isError && (
                <div className="mt-1 flex items-center gap-2 text-xs text-destructive">
                  <span>COULD NOT LOAD COMPANY ACCOUNTS.</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => accountsQuery.refetch()} data-testid="button-retry-markpaid-accounts">
                    RETRY
                  </Button>
                </div>
              )}
              {!accountsLoading && !accountsQuery.isError && accounts && accounts.length === 0 && (
                <p className="mt-1 text-xs text-destructive">NO COMPANY ACCOUNTS ARE CONFIGURED.</p>
              )}
              {!accountsLoading && !accountsQuery.isError && paymentAccountKey && !selectedKnownAccount && (
                <p className="mt-1 text-xs text-destructive">SELECT A CURRENTLY CONFIGURED COMPANY ACCOUNT.</p>
              )}
            </div>
          )}
          {payer === "personal" && (
            <div>
              <Label className="text-sm">PAYER NAME</Label>
              <Input value={payerName} onChange={(e) => setPayerName(e.target.value)} placeholder="Who paid?" data-testid="input-markpaid-payer" />
            </div>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="button-markpaid-cancel">CANCEL</AlertDialogCancel>
          <AlertDialogAction disabled={!valid || mutation.isPending} onClick={(e) => { e.preventDefault(); mutation.mutate(); }} data-testid="button-markpaid-confirm">
            {mutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
            MARK AS PAID
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DieselPurchaseSummary({ requirement }: { requirement: DieselRequirementWithItems }) {
  const { data: attachments } = useQuery<Attachment[]>({
    queryKey: ["/api/attachments", "diesel_purchase", requirement.id],
    queryFn: async () => {
      const params = new URLSearchParams({ moduleType: "diesel_purchase", linkedRecordId: String(requirement.id) });
      const res = await apiRequest("GET", `/api/attachments?${params.toString()}`);
      return res.json();
    },
  });
  const hasBill = (attachments || []).some((a) => a.docType === "bill");
  // 06M-F: Payment Evidence UI removed for good (supersedes 06M-E's restore).
  // Historical payment_evidence attachments stay untouched in the database —
  // they are simply no longer surfaced, same principle as 06M-A.
  const paymentMode = (requirement as any).paymentMode as string | null;
  const paidBy = (requirement as any).paidBy as string | null;
  const modeLabels: Record<string, string> = { cash: "CASH", credit: "CREDIT", advance: "ADVANCE", upi: "UPI", cheque: "CHEQUE", rtgs: "RTGS / NEFT" };
  // 06M-F: explicit payment status — pending until the deliberate Mark-as-Paid action.
  const paymentStatus = ((requirement as any).paymentStatus as string | null) || "pending";
  const paidAt = (requirement as any).paidAt as string | null;
  const paymentRecordedBy = (requirement as any).paymentRecordedBy as string | null;
  const [showMarkPaid, setShowMarkPaid] = useState(false);
  const { featureCan } = useAuth();
  const canEditDiesel = featureCan("diesel_requirement", "edit");

  return (
    <Card data-testid="card-purchase-summary">
      <CardHeader>
        <CardTitle className="text-base">PURCHASE SUMMARY</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div>
            <p className="text-[12px] font-semibold text-muted-foreground uppercase">QTY PURCHASED</p>
            <p className="font-semibold mt-1">{requirement.qtyPurchased != null ? `${requirement.qtyPurchased} L` : "\u2014"}</p>
          </div>
          <div>
            <p className="text-[12px] font-semibold text-muted-foreground uppercase">SUPPLIER</p>
            <p className="font-semibold mt-1">{requirement.supplier || "\u2014"}</p>
          </div>
          <div>
            <p className="text-[12px] font-semibold text-muted-foreground uppercase">BILL NO.</p>
            <p className="font-semibold mt-1">{requirement.billNo || "\u2014"}</p>
          </div>
          <div>
            <p className="text-[12px] font-semibold text-muted-foreground uppercase">AMOUNT</p>
            <p className="font-semibold mt-1">{requirement.amount != null ? `\u20B9${requirement.amount.toLocaleString()}` : "\u2014"}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2" data-testid="row-purchase-indicators">
          <Badge variant="outline" className={hasBill ? "bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400 border-green-300 dark:border-green-700" : "text-muted-foreground"} data-testid="badge-bill-attached">
            {hasBill ? <Check className="w-3 h-3 mr-1" /> : null}BILL {hasBill ? "ATTACHED" : "NOT ATTACHED"}
          </Badge>
          {paymentMode && <Badge variant="outline" data-testid="badge-payment-mode">MODE: {modeLabels[paymentMode] || paymentMode.toUpperCase()}</Badge>}
          {paidBy && (
            <Badge variant="outline" data-testid="badge-paid-by">
              PAID BY: {paidBy.toLowerCase() === "company" ? "COMPANY ACCOUNT" : `PERSONAL${paidBy !== "PERSONAL" ? ` \u2014 ${paidBy}` : ""}`}
            </Badge>
          )}
        </div>
        {hasBill && (
          <div>
            <p className="text-[12px] font-semibold text-muted-foreground uppercase mb-2">BILL / INVOICE</p>
            <AttachmentGallery moduleType="diesel_purchase" linkedRecordId={requirement.id} docType="bill" allowDelete={false} />
          </div>
        )}
        <div className="rounded-md border p-3 space-y-2" data-testid="section-payment-status">
          <p className="text-[12px] font-semibold text-muted-foreground uppercase">PAYMENT</p>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={paymentStatus === "paid"
                ? "bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400 border-green-300 dark:border-green-700"
                : "bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400 border-amber-300 dark:border-amber-700"}
              data-testid="badge-payment-status"
            >
              {paymentStatus === "paid" ? <Check className="w-3 h-3 mr-1" /> : null}
              STATUS: {paymentStatus === "paid" ? "PAID" : "PENDING"}
            </Badge>
            {paymentStatus !== "paid" && canEditDiesel && (
              <Button size="sm" variant="outline" onClick={() => setShowMarkPaid(true)} data-testid="button-mark-paid">
                MARK AS PAID
              </Button>
            )}
          </div>
          {paymentStatus === "paid" && (
            <div className="text-sm text-muted-foreground space-y-0.5">
              {paymentMode && <p>MODE: {modeLabels[paymentMode] || paymentMode.toUpperCase()}{paidBy ? ` · PAID BY: ${paidBy === "company" ? "COMPANY ACCOUNT" : paidBy}` : ""}</p>}
              {paidAt && <p data-testid="text-paid-at">PAID AT: {formatIndiaDateTime(paidAt) ?? "—"}</p>}
              {paymentRecordedBy && <p data-testid="text-payment-recorded-by">RECORDED BY: {paymentRecordedBy}</p>}
            </div>
          )}
        </div>
        {showMarkPaid && <MarkAsPaidDialog requirement={requirement} open={showMarkPaid} onClose={() => setShowMarkPaid(false)} />}
      </CardContent>
    </Card>
  );
}

export default function DieselRequirements() {
  const search = useSearch();
  const { toast } = useToast();
  const { getPlantBackLink } = useOrigin();
  const { rmcEnabled, companyText } = useFeatureFlags();
  const backLink = getPlantBackLink({ defaultTab: "operations" });

  const [view, setView] = useState<ViewMode>("list");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const linkedRequirementId = useMemo(() => {
    const value = new URLSearchParams(search).get("dieselReqId");
    if (!value || !/^\d+$/.test(value)) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }, [search]);
  useEffect(() => {
    if (linkedRequirementId == null) return;
    setSelectedId(linkedRequirementId);
    setView("detail");
  }, [linkedRequirementId]);

  const [drFilters, setDrFilters, resetDrFilters] = usePersistedFilters(
    "diesel-requirements:filters:v1",
    {
      dateFrom: "",
      dateTo: "",
      status: "all",
      location: "all",
    },
  );

  const filterDateFrom = drFilters.dateFrom;
  const filterDateTo = drFilters.dateTo;
  const filterStatus = drFilters.status;
  const filterLocation = drFilters.location as string;

  const setFilterDateFrom = (v: string) => setDrFilters((f) => ({ ...f, dateFrom: v }));
  const setFilterDateTo = (v: string) => setDrFilters((f) => ({ ...f, dateTo: v }));
  const setFilterStatus = (v: string) => setDrFilters((f) => ({ ...f, status: v }));
  const setFilterLocation = (v: string) => setDrFilters((f) => ({ ...f, location: v }));

  const [formDate, setFormDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [formRaisedBy, setFormRaisedBy] = useState("");
  const [formRemarks, setFormRemarks] = useState("");
  const [formSiteId, setFormSiteId] = useState<number | null>(null);
  const [formRaisedFrom, setFormRaisedFrom] = useState<string | null>(null);
  const [formItems, setFormItems] = useState<FormItem[]>([
    { rowId: nextDieselFormRowId++, equipmentId: null, equipmentName: "", purpose: "", estHours: "", norm: "", normType: "hourly", plannedQty: "", manualQty: false },
  ]);
  const [normDrafts, setNormDrafts] = useState<Record<string, string>>({});
  const [savingNormRow, setSavingNormRow] = useState<number | null>(null);


  const [editId, setEditId] = useState<number | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const [approvalItems, setApprovalItems] = useState<ApprovalItem[]>([]);
  const [verificationItems, setVerificationItems] = useState<VerificationItem[]>([]);
  const [verificationRemarks, setVerificationRemarks] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");

  const { featureCan, sectionCan, isOwner } = useAuth();
  const canEdit = featureCan("diesel_requirement", "edit");
  const canCreate = featureCan("diesel_requirement", "add");
  const canVerify = featureCan("diesel_requirement", "verify");
  const canApprove = featureCan("diesel_requirement", "approve");
  const canDelete = featureCan("diesel_requirement", "cancel");

  const [purchaseQty, setPurchaseQty] = useState("");
  const [filledDirectly, setFilledDirectly] = useState(false);
  const [filledOn, setFilledOn] = useState("");
  const [directFills, setDirectFills] = useState<Record<number, string>>({});
  const [purchaseSupplier, setPurchaseSupplier] = useState("");
  const [purchaseVendorId, setPurchaseVendorId] = useState<number | null>(null);
  const [closeSupplierMatch, setCloseSupplierMatch] = useState<DieselSupplierSuggestion | null>(null);
  const [purchaseBillNo, setPurchaseBillNo] = useState("");
  const [purchaseRate, setPurchaseRate] = useState("");
  const [purchaseAmount, setPurchaseAmount] = useState("");
  const [purchasedAt, setPurchasedAt] = useState("");
  const [purchaseRemarks, setPurchaseRemarks] = useState("");
  // Batch 06M: PI-style payment details.
  const [purchasePaymentMode, setPurchasePaymentMode] = useState("");
  const [purchasePaidBy, setPurchasePaidBy] = useState<"company" | "personal" | "">("");
  const [purchasePayerName, setPurchasePayerName] = useState("");

  const [reportDateFrom, setReportDateFrom] = useState("");
  const [reportDateTo, setReportDateTo] = useState("");
  const [reportGenerated, setReportGenerated] = useState(false);
  const [drillDate, setDrillDate] = useState<string | null>(null);

  const buildQueryString = () => {
    const params = new URLSearchParams();
    if (filterDateFrom) params.set("dateFrom", filterDateFrom);
    if (filterDateTo) params.set("dateTo", filterDateTo);
    if (filterStatus && filterStatus !== "all") params.set("status", filterStatus);
    const qs = params.toString();
    return qs ? `?${qs}` : "";
  };

  const queryString = buildQueryString();
  const { data: requirements, isLoading } = useQuery<DieselRequirementWithItems[]>({
    queryKey: ["/api/diesel-requirements", queryString],
    queryFn: () => fetch(`/api/diesel-requirements${queryString}`).then(r => r.json()),
  });

  const { data: summary } = useQuery<{ total: number; pending: number; approved: number; rejected: number }>({
    queryKey: ["/api/diesel-requirements/summary"],
  });

  const { data: selectedRequirement, isLoading: detailLoading } = useQuery<DieselRequirementWithItems>({
    queryKey: ["/api/diesel-requirements", selectedId],
    enabled: !!selectedId,
  });

  const { data: equipment } = useQuery<EquipmentMasterType[]>({
    queryKey: ["/api/plant-module/equipment"],
    enabled: canCreate || canEdit || sectionCan("plant_equipment", "view"),
  });

  const { data: recentEquipmentIds = [] } = useQuery<number[]>({
    queryKey: ["/api/diesel-requirements/recent-items"],
    enabled: canCreate || canEdit,
  });

  const { data: sitesList } = useQuery<{ id: number; name: string }[]>({
    queryKey: ["/api/sites"],
  });
  const vendorMasterQuery = useQuery<DieselSupplierVendor[]>({
    queryKey: ["/api/vendor-master"],
    enabled: view === "update",
  });
  const vendorAliasesQuery = useQuery<DieselSupplierAlias[]>({
    queryKey: ["/api/vendor-aliases"],
    queryFn: async () => {
      const response = await fetch("/api/vendor-aliases", { credentials: "include" });
      if (!response.ok) throw new Error("Vendor aliases could not be loaded");
      return response.json();
    },
    enabled: view === "update",
    staleTime: 30_000,
  });
  const previousPurchaseNamesQuery = useQuery<{ name: string }[]>({
    queryKey: ["/api/diesel-requirements/purchase-suppliers"],
    enabled: view === "update",
  });

  // 06M-C: canonical Diesel plant material (for Material Receipt prefill) and
  // derived receipt status for every purchased requirement in view.
  const [, navigate] = useLocation();
  const { data: plantMaterialsList } = useQuery<{ id: number; name: string; defaultUom: string | null }[]>({
    queryKey: ["/api/plant-module/materials"],
    enabled: featureCan("plant_receipts", "add"),
  });
  const dieselMaterial = useMemo(
    () => (plantMaterialsList || []).find((m) => {
      const n = (m.name || "").toUpperCase().trim();
      return n === "DIESEL" || n === "HSD";
    }),
    [plantMaterialsList],
  );
  const purchasedIds = useMemo(
    () => (requirements || []).filter((r) => r.status === "purchased" && r.qtyPurchased).map((r) => r.id),
    [requirements],
  );
  const receiptStatusKey = purchasedIds.join(",");
  const { data: receiptStatusMap } = useQuery<Record<number, DieselReceiptStatusEntry>>({
    queryKey: ["/api/diesel-requirements/receipt-status", receiptStatusKey],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/diesel-requirements/receipt-status?ids=${receiptStatusKey}`);
      return res.json();
    },
    enabled: purchasedIds.length > 0,
  });
  // Matches the server gate on POST /api/plant-module/material-receipts
  // (assertCreate "plant_materials") — do not show an action that would 403.
  const canRecordReceipt = featureCan("plant_receipts", "add");
  // Post-purchase prompt: PURCHASE RECORDED → [RECORD MATERIAL RECEIPT] [NOT NOW]
  const [postPurchase, setPostPurchase] = useState<{ id: number; qty: number; supplier: string } | null>(null);
  const goToMaterialReceipt = (reqId: number, suggestedQty: number) => {
    const params = new URLSearchParams({ autoOpen: "1", dieselReqId: String(reqId) });
    if (dieselMaterial) {
      params.set("materialId", String(dieselMaterial.id));
      // canonical Diesel UoM — diesel_requirements quantities are Liters
      params.set("uom", dieselMaterial.defaultUom || "Liters");
    }
    if (suggestedQty > 0) params.set("qty", String(suggestedQty));
    navigate(`/plant/material-receipts?${params.toString()}`);
  };

  const { data: comparisonReport, isLoading: reportLoading } = useQuery<any>({
    queryKey: ["/api/diesel-requirements/comparison?dateFrom=" + reportDateFrom + "&dateTo=" + reportDateTo],
    enabled: reportGenerated && !!reportDateFrom && !!reportDateTo,
  });
  const { data: datedBreakdown, isLoading: breakdownLoading, isError: breakdownError } = useQuery<any>({
    queryKey: ["/api/diesel-requirements/comparison?dateFrom=" + reportDateFrom + "&dateTo=" + reportDateTo + "&scopeDate=" + drillDate],
    enabled: reportGenerated && !!drillDate && !!comparisonReport,
  });
  const exportComparison = (includeBreakdown: boolean) => {
    if (!comparisonReport) return;
    const wb = XLSX.utils.book_new();
    const dateRows = (comparisonReport.dateWise || []).map((r: any) => ({
      Date: r.date, "Planned (L)": r.planned, "Purchased (L)": r.purchased,
      "Actual Issued (L)": r.actual,
      "Planned vs Purchased (L)": r.purchased - r.planned,
      "Purchased vs Issued (L)": r.purchased - r.actual,
      "Planned vs Actual Issued (L)": r.planned - r.actual,
    }));
    dateRows.push({
      Date: "TOTAL", "Planned (L)": comparisonReport.totals.totalPlanned,
      "Purchased (L)": comparisonReport.totals.totalPurchased,
      "Actual Issued (L)": comparisonReport.totals.totalActual,
      "Planned vs Purchased (L)": comparisonReport.totals.totalPurchased - comparisonReport.totals.totalPlanned,
      "Purchased vs Issued (L)": comparisonReport.totals.totalPurchased - comparisonReport.totals.totalActual,
      "Planned vs Actual Issued (L)": comparisonReport.totals.totalPlanned - comparisonReport.totals.totalActual,
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dateRows), "Date-wise");
    if (includeBreakdown) {
      const rows = drillDate ? datedBreakdown?.equipmentWise : comparisonReport.equipmentWise;
      if (!rows) return;
      const scope = drillDate ? `Date ${drillDate}` : `Range ${reportDateFrom} to ${reportDateTo}`;
      const sheet = XLSX.utils.aoa_to_sheet([
        ["Scope", scope],
        ["Attribution", "Only single-machine requirement purchases attributed; multiple-machine/header purchases remain unattributed. Names matched only when unique; IDs take priority."],
        ["Gap threshold", "Only attributable equipment: Purchased - Issued > max(5 L, 10% of Purchased); informational only."],
      ]);
      XLSX.utils.sheet_add_json(sheet, rows.map((r: any) => ({
        Equipment: r.equipmentName, "Equipment ID": r.equipmentId ?? "",
        Attribution: r.attribution, "Planned (L)": r.planned, "Purchased (L)": r.purchased,
        "Actual Issued (L)": r.actual, "Planned minus Actual (L)": r.planned - r.actual,
        "Purchased not issued flag": r.gapFlag ? "YES" : "",
      })), { origin: "A5" });
      XLSX.utils.book_append_sheet(wb, sheet, "Equipment breakdown");
    }
    XLSX.writeFile(wb, `diesel-comparison-${reportDateFrom}-${reportDateTo}.xlsx`);
  };

  const createMutation = useMutation({
    mutationFn: (data: any) => apiRequest("POST", "/api/diesel-requirements", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements/summary"] });
      toast({ title: "Diesel requirement submitted for approval" });
      resetForm();
      setView("list");
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const approveMutation = useMutation({
    mutationFn: (data: { id: number; approvedItems: ApprovalItem[]; approveWithoutVerification?: boolean }) =>
      apiRequest("PATCH", `/api/diesel-requirements/${data.id}/approve`, {
        approvedItems: data.approvedItems,
        approveWithoutVerification: data.approveWithoutVerification,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements/summary"] });
      if (selectedId) queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements", selectedId] });
      toast({ title: "Diesel requirement approved" });
      setView("list");
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const verifyMutation = useMutation({
    mutationFn: (data: { id: number; items: { itemId: number; verifiedQty: number; reason?: string }[]; remarks?: string }) =>
      apiRequest("PATCH", `/api/diesel-requirements/${data.id}/verify`, {
        items: data.items,
        remarks: data.remarks,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements"] });
      if (selectedId) queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements", selectedId] });
      toast({ title: "Diesel requirement verified" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const sendBackMutation = useMutation({
    mutationFn: (data: { id: number; remarks: string }) =>
      apiRequest("PATCH", `/api/diesel-requirements/${data.id}/send-back`, { remarks: data.remarks }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements/summary"] });
      if (selectedId) queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements", selectedId] });
      toast({ title: "Diesel requirement sent back" });
      setView("list");
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const rejectMutation = useMutation({
    mutationFn: (data: { id: number; reason: string }) =>
      apiRequest("PATCH", `/api/diesel-requirements/${data.id}/reject`, {
        reason: data.reason,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements/summary"] });
      if (selectedId) queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements", selectedId] });
      toast({ title: "Diesel requirement rejected" });
      setView("list");
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const purchaseMutation = useMutation({
    mutationFn: (data: { id: number; purchaseData: any }) =>
      apiRequest("PATCH", `/api/diesel-requirements/${data.id}/purchase-update`, data.purchaseData),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements/summary"] });
      if (selectedId) queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements", selectedId] });
      toast({ title: "Purchase details updated" });
      setView(vars.purchaseData?.filledDirectly ? "detail" : "list");
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/equipment-usage"] });
      // 06M-C: purchase does NOT add stock — prompt for the physical receipt.
      if (!vars.purchaseData?.filledDirectly && vars.purchaseData?.qtyPurchased > 0) {
        setPostPurchase({ id: vars.id, qty: vars.purchaseData.qtyPurchased, supplier: vars.purchaseData.supplier || "" });
      }
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const editMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: any }) =>
      apiRequest("PUT", `/api/diesel-requirements/${id}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements/summary"] });
      toast({ title: "Diesel requirement updated successfully" });
      resetForm();
      setEditId(null);
      setView("list");
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id }: { id: number }) =>
      apiRequest("DELETE", `/api/diesel-requirements/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/diesel-requirements/summary"] });
      toast({ title: "Diesel requirement deleted successfully" });
      setShowDeleteConfirm(false);
      setSelectedId(null);
      setView("list");
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const resetForm = () => {
    setFormDate(format(new Date(), "yyyy-MM-dd"));
    setFormRaisedBy("");
    setFormRemarks("");
    setFormSiteId(null);
    setFormRaisedFrom(null);
    setFormItems([{ rowId: nextDieselFormRowId++, equipmentId: null, equipmentName: "", purpose: "", estHours: "", norm: "", normType: "hourly", plannedQty: "", manualQty: false }]);
  };

  const addFormRow = () => {
    setFormItems([...formItems, { rowId: nextDieselFormRowId++, equipmentId: null, equipmentName: "", purpose: "", estHours: "", norm: "", normType: "hourly", plannedQty: "", manualQty: false }]);
  };

  const removeFormRow = (index: number) => {
    if (formItems.length <= 1) return;
    setFormItems(formItems.filter((_, i) => i !== index));
  };

  const calcPlannedQty = (item: FormItem): string => {
    const workQty = parseFloat(item.estHours) || 0;
    const norm = parseFloat(item.norm) || 0;
    if (!workQty || !norm) return "";
    if (item.normType === "distance") {
      return String(Math.ceil(workQty * norm));
    }
    return String(Math.ceil(workQty * norm));
  };

  const saveEquipmentNorm = async (item: FormItem) => {
    if (!item.equipmentId) return;
    const draftKey = `${item.rowId}:${item.equipmentId}`;
    const draft = normDrafts[draftKey]?.trim() ?? "";
    const value = Number(draft);
    if (!draft || !Number.isFinite(value) || value <= 0) {
      toast({ title: "Invalid consumption norm", description: "Enter a positive, finite number.", variant: "destructive" });
      return;
    }
    setSavingNormRow(item.rowId);
    try {
      const response = await apiRequest("PATCH", `/api/diesel-requirements/equipment/${item.equipmentId}/consumption-norm`, { consumptionNorm: value });
      const saved = await response.json();
      if (saved.id !== item.equipmentId || saved.consumptionNorm !== value) throw new Error("Equipment master did not confirm the saved norm");
      queryClient.invalidateQueries({ queryKey: ["/api/plant-module/equipment"] });
      setFormItems(current => current.map(row => {
        // A pending save must never overwrite a newly selected equipment or a manual quantity.
        if (row.rowId !== item.rowId || row.equipmentId !== item.equipmentId) return row;
        const updated = { ...row, norm: String(saved.consumptionNorm) };
        if (!updated.manualQty) updated.plannedQty = calcPlannedQty(updated);
        return updated;
      }));
      setNormDrafts(current => {
        const next = { ...current };
        delete next[draftKey];
        return next;
      });
      toast({ title: "Consumption norm saved to equipment master" });
    } catch (error) {
      toast({ title: "Could not save consumption norm", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    } finally {
      setSavingNormRow(current => current === item.rowId ? null : current);
    }
  };

  const updateFormItem = (index: number, field: keyof FormItem, value: any) => {
    const updated = [...formItems];
    (updated[index] as any)[field] = value;

    if (field === "equipmentId") {
      setNormDrafts(current => {
        const next = { ...current };
        for (const key of Object.keys(next)) {
          if (key.startsWith(`${updated[index].rowId}:`)) delete next[key];
        }
        return next;
      });
      const eq = equipment?.find((e) => e.id === Number(value));
      if (eq) {
        updated[index].equipmentName = eq.name + (eq.registrationNumber ? ` (${eq.registrationNumber})` : "") + ` | ${(eq as any).ownership === "hired" ? `HIRED: ${(eq as any).vendorName || "—"}` : "HLC OWN"}`;
        updated[index].norm = String(eq.consumptionNorm || "");
        const newNormType = eq.meterType === "odometer" ? "distance" : "hourly";
        updated[index].normType = newNormType;
        updated[index].estHours = "";
        updated[index].plannedQty = "";
        updated[index].manualQty = false;
      }
    }

    if (field === "plannedQty") {
      updated[index].manualQty = true;
    }

    // Clearing estHours resets the manual override so auto-calc re-engages
    // on the next estHours/norm entry.
    if (field === "estHours" && !value) {
      updated[index].manualQty = false;
      updated[index].plannedQty = "";
    } else if ((field === "estHours" || field === "norm") && !updated[index].manualQty) {
      updated[index].plannedQty = calcPlannedQty(updated[index]);
    }

    setFormItems(updated);
  };

  const formTotal = useMemo(
    () => formItems.reduce((sum, item) => sum + (parseFloat(item.plannedQty) || 0), 0),
    [formItems]
  );

  const handleSubmit = () => {
    if (!formSiteId && !formRaisedFrom) {
      toast({ title: "Please select a raised from / location", variant: "destructive" });
      return;
    }
    if (!formRaisedBy || formItems.every((i) => !i.equipmentName)) return;
    const items = formItems
      .filter((i) => i.equipmentName)
      .map((i) => ({
        equipmentId: i.equipmentId ? Number(i.equipmentId) : null,
        equipmentName: i.equipmentName,
        purpose: (i.purpose || "").toUpperCase() || null,
        estHours: parseFloat(i.estHours) || null,
        norm: parseFloat(i.norm) || null,
        normType: i.normType || "hourly",
        plannedQty: parseFloat(i.plannedQty) || 0,
      }));
    const payload = {
      date: formDate,
      raisedBy: formRaisedBy,
      totalPlanned: formTotal,
      status: "pending",
      remarks: formRemarks.toUpperCase() || null,
      siteId: formSiteId ?? null,
      raisedFrom: formRaisedFrom ?? null,
      items,
    };

    if (editId) {
      editMutation.mutate({ id: editId, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  // 06M-A: shared prefill for the purchase-update form — used both when an
  // approved requirement opens for purchase AND when a purchased one is
  // reopened to edit its details retrospectively.
  const openPurchaseForm = (req: DieselRequirementWithItems) => {
    setFilledDirectly(!!req.filledDirectly);
    setFilledOn(req.filledOn || req.purchasedAt?.slice(0, 10) || format(new Date(), "yyyy-MM-dd"));
    setDirectFills(Object.fromEntries(req.items.filter(item => equipment?.some(eq => eq.id === item.equipmentId && eq.ownership === "owned")).map(item => [item.id, item.directFillQty != null ? String(item.directFillQty) : item.approvedQty != null ? String(item.approvedQty) : ""])));
    setSelectedId(req.id);
    setPurchaseQty(req.qtyPurchased ? String(req.qtyPurchased) : "");
    setPurchaseSupplier(req.supplier || "");
    setPurchaseVendorId((req as any).vendorId == null ? null : Number((req as any).vendorId));
    setCloseSupplierMatch(null);
    setPurchaseBillNo(req.billNo || "");
    setPurchaseRate(req.rate ? String(req.rate) : "");
    setPurchaseAmount(req.amount ? String(req.amount) : "");
    setPurchasedAt(req.purchasedAt || "");
    setPurchaseRemarks(req.purchaseRemarks || "");
    setPurchasePaymentMode((req as any).paymentMode || "");
    const existingPaidBy = (req as any).paidBy as string | null;
    if (!existingPaidBy) {
      setPurchasePaidBy("");
      setPurchasePayerName("");
    } else if (existingPaidBy === "company") {
      setPurchasePaidBy("company");
      setPurchasePayerName("");
    } else {
      setPurchasePaidBy("personal");
      setPurchasePayerName(existingPaidBy === "PERSONAL" ? "" : existingPaidBy);
    }
    setView("update");
  };

  const openDetail = (req: DieselRequirementWithItems) => {
    setSelectedId(req.id);
    if (req.status === "pending" || req.status === "verified" || req.status === "sent_back") {
      setApprovalItems(
        req.items.map((item) => ({ itemId: item.id, approvedQty: item.verifiedQty ?? item.plannedQty }))
      );
      setVerificationItems(req.items.map(item => ({
        itemId: item.id,
        verifiedQty: String(item.verifiedQty ?? item.plannedQty),
        reason: item.verifyReason || "",
      })));
      setVerificationRemarks(req.verifyRemarks || "");
      setView("detail");
    } else if (req.status === "approved") {
      openPurchaseForm(req);
    } else {
      setView("detail");
    }
  };

  const handleApproveClick = () => {
    if (!selectedId) return;
    approveMutation.mutate({ id: selectedId, approvedItems: approvalItems });
  };

  const handleVerifyClick = () => {
    if (!selectedId || !selectedRequirement) return;
    const items = verificationItems.map(row => {
      const verifiedQty = Number(row.verifiedQty);
      const original = selectedRequirement.items.find(item => item.id === row.itemId);
      if (!original || !Number.isFinite(verifiedQty) || verifiedQty < 0) return null;
      const changed = Math.abs(verifiedQty - original.plannedQty) > 0.000001;
      if (changed && !row.reason.trim()) return null;
      return { itemId: row.itemId, verifiedQty, ...(changed ? { reason: row.reason.trim() } : {}) };
    });
    if (items.length !== selectedRequirement.items.length || items.some(item => item == null)) {
      toast({ title: "Enter valid verified litres and a reason for every changed line", variant: "destructive" });
      return;
    }
    verifyMutation.mutate({
      id: selectedId,
      items: items as { itemId: number; verifiedQty: number; reason?: string }[],
      remarks: verificationRemarks.trim() || undefined,
    });
  };

  const handleSendBackClick = () => {
    if (!selectedId) return;
    if (!verificationRemarks.trim()) {
      toast({ title: "A remark is required to send this requirement back", variant: "destructive" });
      return;
    }
    sendBackMutation.mutate({ id: selectedId, remarks: verificationRemarks.trim() });
  };

  const handleApproveWithoutVerification = () => {
    if (!selectedId || !selectedRequirement) return;
    if (!window.confirm("Approve this diesel requirement without verification? This will be recorded in the workflow.")) return;
    approveMutation.mutate({
      id: selectedId,
      approvedItems: selectedRequirement.items.map(item => ({ itemId: item.id, approvedQty: item.plannedQty })),
      approveWithoutVerification: true,
    });
  };

  const handleRejectClick = () => {
    if (!selectedId) return;
    if (!rejectionReason.trim()) {
      toast({ title: "Rejection reason is required", variant: "destructive" });
      return;
    }
    rejectMutation.mutate({ id: selectedId, reason: rejectionReason.toUpperCase() });
  };

  const handleEditClick = () => {
    if (!selectedId || !selectedRequirement) return;
    setEditId(selectedId);
    setFormDate(selectedRequirement.date);
    setFormRaisedBy(selectedRequirement.raisedBy);
    setFormRemarks(selectedRequirement.remarks || "");
    setFormSiteId((selectedRequirement as any).siteId ?? null);
    setFormRaisedFrom((selectedRequirement as any).raisedFrom ?? null);
    setFormItems(selectedRequirement.items.map(item => ({
      rowId: nextDieselFormRowId++,
      equipmentId: item.equipmentId,
      equipmentName: item.equipmentName,
      purpose: item.purpose || "",
      estHours: item.estHours != null ? String(item.estHours) : "",
      norm: item.norm != null ? String(item.norm) : "",
      normType: ((item as any).normType || "hourly") as "hourly" | "distance",
      plannedQty: String(item.plannedQty),
      manualQty: false,
    })));
    setView("form");
  };

  const handleDeleteClick = () => {
    if (!selectedId) return;
    deleteMutation.mutate({ id: selectedId });
  };

  const savePurchaseWithSupplier = (supplierName: string, vendorId: number | null) => {
    if (!selectedId) return;
    const qty = parseFloat(purchaseQty);
    if (filledDirectly && (!(qty > 0) || Math.abs(Object.values(directFills).reduce((sum, value) => sum + Number(value || 0), 0) - qty) > 0.000001)) {
      toast({ title: "Vehicle litres must add up exactly to the litres bought.", variant: "destructive" });
      return;
    }
    const rate = parseFloat(purchaseRate);
    const computedAmount = qty && rate ? Math.round(qty * rate * 100) / 100 : parseFloat(purchaseAmount) || undefined;
    purchaseMutation.mutate({
      id: selectedId,
      purchaseData: {
        qtyPurchased: qty || undefined,
        filledDirectly,
        ...(filledDirectly ? { filledOn: filledOn || purchasedAt?.slice(0, 10) || format(new Date(), "yyyy-MM-dd"), directFills: Object.entries(directFills).map(([itemId, quantity]) => ({ itemId: Number(itemId), quantity: Number(quantity || 0) })) } : {}),
        supplier: supplierName.trim() || null,
        vendorId,
        billNo: purchaseBillNo.toUpperCase() || undefined,
        rate: rate || undefined,
        amount: computedAmount,
        purchasedAt: purchasedAt || undefined,
        purchaseRemarks: purchaseRemarks.toUpperCase() || undefined,
        paymentMode: purchasePaymentMode || undefined,
        paidBy: purchasePaidBy === "company"
          ? "company"
          : purchasePaidBy === "personal"
            ? (purchasePayerName.trim().toUpperCase() || "PERSONAL")
            : undefined,
      },
    });
  };

  const handlePurchaseSubmit = () => {
    if (!selectedId) return;
    const vendorList = vendorMasterQuery.data || [];
    const previousNames = (previousPurchaseNamesQuery.data || []).map((row) => row.name);
    const match = findCloseDieselSupplierMatch(purchaseSupplier, vendorList, previousNames);
    if (match) {
      setCloseSupplierMatch(match);
      return;
    }
    savePurchaseWithSupplier(purchaseSupplier, purchaseVendorId);
  };

  const filteredRequirements = useMemo(() => {
    if (!requirements) return [];
    return requirements.filter(req => {
      if (filterLocation === "all") return true;
      const loc = locationLabel({ siteId: (req as any).siteId ?? null, raisedFrom: (req as any).raisedFrom ?? null }, sitesList);
      return loc === filterLocation;
    });
  }, [requirements, filterLocation, sitesList]);

  const approvalTotal = useMemo(
    () => approvalItems.reduce((sum, i) => sum + (i.approvedQty || 0), 0),
    [approvalItems]
  );

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "pending":
        return <Badge variant="outline" className="bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400 border-amber-300 dark:border-amber-700" data-testid={`badge-status-${status}`}>Waiting for verification</Badge>;
      case "verified":
        return <Badge variant="outline" className="bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400 border-blue-300 dark:border-blue-700" data-testid={`badge-status-${status}`}>Verified — waiting for approval</Badge>;
      case "sent_back":
        return <Badge variant="outline" className="bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400 border-amber-300 dark:border-amber-700" data-testid={`badge-status-${status}`}>Sent back</Badge>;
      case "approved":
        return <Badge variant="outline" className="bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400 border-green-300 dark:border-green-700" data-testid={`badge-status-${status}`}>APPROVED</Badge>;
      case "purchased":
        return <Badge variant="outline" className="bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400 border-blue-300 dark:border-blue-700" data-testid={`badge-status-${status}`}>PURCHASED</Badge>;
      case "rejected":
        return <Badge variant="outline" className="bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-400 border-red-300 dark:border-red-700" data-testid={`badge-status-${status}`}>REJECTED</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const formatDate = (dateStr: string) => {
    try {
      const d = new Date(dateStr + "T00:00:00");
      return format(d, "dd-MMM-yyyy").toUpperCase();
    } catch {
      return dateStr;
    }
  };

  const formatPaymentTimestamp = (timestamp: string | null | undefined) => formatIndiaDateTime(timestamp);

  return (
    <div className="max-w-5xl mx-auto space-y-4 p-4">
      {/* 06M-C: purchase recorded — physical receipt still pending */}
      <AlertDialog open={!!postPurchase} onOpenChange={(open) => { if (!open) setPostPurchase(null); }}>
        <AlertDialogContent data-testid="dialog-purchase-recorded">
          <AlertDialogHeader>
            <AlertDialogTitle>PURCHASE RECORDED</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>Purchased: <strong>{postPurchase?.qty} L</strong>{postPurchase?.supplier ? <> · Supplier: <strong>{postPurchase.supplier}</strong></> : null}</p>
                <p>Receipt Status: <strong>Awaiting Physical Receipt</strong></p>
                <p className="text-sm">Plant Stock is NOT increased by the purchase. Stock goes up only when the physical Diesel receipt is recorded through Material Receipt.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-receipt-not-now">NOT NOW</AlertDialogCancel>
            {canRecordReceipt && (
              <AlertDialogAction
                data-testid="button-record-receipt-now"
                onClick={() => {
                  const p = postPurchase!;
                  setPostPurchase(null);
                  goToMaterialReceipt(p.id, p.qty);
                }}
              >
                RECORD MATERIAL RECEIPT
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={!!closeSupplierMatch} onOpenChange={(open) => { if (!open) setCloseSupplierMatch(null); }}>
        <AlertDialogContent data-testid="dialog-diesel-supplier-match">
          <AlertDialogHeader>
            <AlertDialogTitle>Did you mean {closeSupplierMatch?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Use the existing name, or keep the fuel station / vendor name exactly as typed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              type="button"
              variant="outline"
              data-testid="button-keep-new-diesel-supplier"
              onClick={() => {
                setCloseSupplierMatch(null);
                savePurchaseWithSupplier(purchaseSupplier, null);
              }}
            >
              Keep new name
            </Button>
            <Button
              type="button"
              data-testid="button-use-existing-diesel-supplier"
              onClick={() => {
                if (!closeSupplierMatch) return;
                setPurchaseSupplier(closeSupplierMatch.name);
                setPurchaseVendorId(closeSupplierMatch.vendorId);
                setCloseSupplierMatch(null);
                savePurchaseWithSupplier(closeSupplierMatch.name, closeSupplierMatch.vendorId);
              }}
            >
              Use {closeSupplierMatch?.name}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {showDeleteConfirm && (
        <Card className="border-red-200 dark:border-red-800">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-500" />
              <p className="font-bold text-red-600 uppercase">DELETE DIESEL REQUIREMENT</p>
            </div>
            <p className="text-sm text-muted-foreground">THIS WILL PERMANENTLY DELETE THE DIESEL REQUIREMENT AND ALL ITS ITEMS. THIS ACTION CANNOT BE UNDONE.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowDeleteConfirm(false)} data-testid="button-delete-dismiss">
                CANCEL
              </Button>
              <Button
                variant="outline"
                className="text-red-600 border-red-300"
                disabled={deleteMutation.isPending}
                onClick={handleDeleteClick}
                data-testid="button-confirm-delete"
              >
                {deleteMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Trash2 className="w-4 h-4 mr-1" />}
                DELETE PERMANENTLY
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {view === "daily-report" && <DailyDieselReport equipment={equipment || []} onBack={() => setView("list")} />}
      {view === "list" && (
        <>
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3">
              <Link href={backLink}>
                <Button variant="ghost" size="icon" data-testid="button-back">
                  <ChevronLeft className="w-5 h-5" />
                </Button>
              </Link>
              <div>
                <h1 className="text-xl font-bold flex items-center gap-2" data-testid="text-page-title">
                  <Fuel className="w-5 h-5 text-amber-600" />
                  DAILY DIESEL REQUIREMENT
                </h1>
                <p className="text-sm text-muted-foreground">Plan, approve, and track daily diesel purchases</p>
              </div>
            </div>
            <div className="flex gap-2">
              {featureCan("diesel_requirement", "view") || featureCan("issues_stock", "view") || featureCan("diesel_requirement", "add") || featureCan("diesel_requirement", "edit") ? (
                <Button variant="outline" size="sm" onClick={() => setView("daily-report")} data-testid="button-daily-report">DAILY REPORT</Button>
              ) : null}
              {featureCan("diesel_requirement", "export") && (
                <Button variant="outline" size="sm" data-testid="button-export-requirements" onClick={() => {
                  const rows = (requirements ?? []).map(requirement => ({
                    "Requisition no.": dieselRequisitionNo(requirement),
                    Date: requirement.date,
                    "Raised by": requirement.raisedBy,
                    "Raised at": formatIndiaDateTime(requirement.createdAt) ?? "",
                    "Verified by": requirement.verifiedBy || "",
                    "Verified at": formatIndiaDateTime(requirement.verifiedAt) ?? "",
                    "Verified litres": requirement.items?.length && requirement.items.every(item => item.verifiedQty != null)
                      ? requirement.items.reduce((sum, item) => sum + (item.verifiedQty || 0), 0)
                      : "",
                    "Approved at": formatIndiaDateTime(requirement.approvedAt) ?? "",
                    "Purchased at": formatIndiaDateTime(requirement.purchasedAt) ?? "",
                    "Paid at": formatIndiaDateTime(requirement.paidAt) ?? "",
                    Status: requirement.status,
                    "Planned L": requirement.totalPlanned,
                    "Approved L": requirement.totalApproved,
                    "Purchased L": requirement.qtyPurchased,
                  }));
                  const book = XLSX.utils.book_new();
                  const sheet = XLSX.utils.json_to_sheet(rows, { header: ["Requisition no.", "Date", "Raised by", "Raised at", "Verified by", "Verified at", "Verified litres", "Approved at", "Purchased at", "Paid at", "Status", "Planned L", "Approved L", "Purchased L"] });
                  XLSX.utils.book_append_sheet(book, sheet, "Requirements");
                  XLSX.writeFile(book, "diesel-requirements.xlsx");
                }}>Export requirements</Button>
              )}
              {featureCan("diesel_requirement", "export") && (
                <Button variant="outline" size="sm" onClick={() => { setView("report"); setReportGenerated(false); }} data-testid="button-comparison-report">
                  COMPARISON REPORT
                </Button>
              )}
              {canCreate && (
                <Button size="sm" className="gap-1" onClick={() => { resetForm(); setView("form"); }} data-testid="button-raise-requirement">
                  <Plus className="w-4 h-4" /> RAISE REQUIREMENT
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Card data-testid="card-summary-total">
              <CardContent className="p-4 text-center">
                <p className="text-[12px] font-semibold text-muted-foreground uppercase tracking-wide">THIS MONTH</p>
                <p className="text-2xl font-bold mt-1">{summary?.total ?? 0}</p>
                <p className="text-xs text-muted-foreground">Requirements raised</p>
              </CardContent>
            </Card>
            <Card data-testid="card-summary-planned">
              <CardContent className="p-4 text-center">
                <p className="text-[12px] font-semibold text-muted-foreground uppercase tracking-wide">TOTAL PLANNED</p>
                <p className="text-2xl font-bold mt-1 text-amber-600">
                  {requirements ? Math.round(requirements.reduce((s, r) => s + (r.totalPlanned || 0), 0)).toLocaleString() : 0} L
                </p>
                <p className="text-xs text-muted-foreground">Diesel required</p>
              </CardContent>
            </Card>
            <Card data-testid="card-summary-purchased">
              <CardContent className="p-4 text-center">
                <p className="text-[12px] font-semibold text-muted-foreground uppercase tracking-wide">TOTAL PURCHASED</p>
                <p className="text-2xl font-bold mt-1 text-blue-600">
                  {requirements ? Math.round(requirements.reduce((s, r) => s + (r.qtyPurchased || 0), 0)).toLocaleString() : 0} L
                </p>
                <p className="text-xs text-muted-foreground">Actually bought</p>
              </CardContent>
            </Card>
            <Card data-testid="card-summary-pending">
              <CardContent className="p-4 text-center">
                <p className="text-[12px] font-semibold text-muted-foreground uppercase tracking-wide">PENDING</p>
                <p className="text-2xl font-bold mt-1 text-amber-500">{summary?.pending ?? 0}</p>
                <p className="text-xs text-muted-foreground">Waiting for verification</p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="p-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <Label className="text-sm">DATE FROM</Label>
                  <Input type="date" value={filterDateFrom} onChange={(e) => setFilterDateFrom(e.target.value)} data-testid="filter-date-from" />
                </div>
                <div>
                  <Label className="text-sm">DATE TO</Label>
                  <Input type="date" value={filterDateTo} onChange={(e) => setFilterDateTo(e.target.value)} data-testid="filter-date-to" />
                </div>
                <div>
                  <Label className="text-sm">STATUS</Label>
                  <Select value={filterStatus} onValueChange={setFilterStatus}>
                    <SelectTrigger data-testid="filter-status">
                      <SelectValue placeholder="All" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">ALL STATUS</SelectItem>
                      <SelectItem value="pending">Waiting for verification</SelectItem>
                      <SelectItem value="sent_back">Sent back</SelectItem>
                      <SelectItem value="verified">Verified — waiting for approval</SelectItem>
                      <SelectItem value="approved">APPROVED</SelectItem>
                      <SelectItem value="purchased">PURCHASED</SelectItem>
                      <SelectItem value="rejected">REJECTED</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-sm">LOCATION</Label>
                  <Select value={filterLocation} onValueChange={setFilterLocation}>
                    <SelectTrigger data-testid="filter-location">
                      <SelectValue placeholder="All" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">ALL LOCATIONS</SelectItem>
                      {(sitesList ?? []).map(s => (
                        <SelectItem key={`site-${s.id}`} value={s.name} className="entity-name">{s.name}</SelectItem>
                      ))}
                      {SECTION_OPTIONS.filter(o => !o.rmcOnly || rmcEnabled).map(o => (
                        <SelectItem key={`sec-${o.value}`} value={o.value}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardContent>
          </Card>

          {isLoading ? (
            <div className="flex justify-center p-8">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : !filteredRequirements.length ? (
            <Card>
              <CardContent className="p-8 text-center text-muted-foreground">
                No diesel requirements found. Raise a new requirement to get started.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredRequirements.map((req) => {
                const borderColor =
                  req.status === "approved" ? "border-l-green-500" :
                    req.status === "purchased" ? "border-l-blue-500" :
                      req.status === "rejected" ? "border-l-red-500" :
                        "border-l-amber-500";
                const isToday = req.date === format(new Date(), "yyyy-MM-dd");
                return (
                  <Card
                    key={req.id}
                    className={`border-l-4 ${borderColor} cursor-pointer hover-elevate`}
                    onClick={() => openDetail(req)}
                    data-testid={`card-requirement-${req.id}`}
                  >
                    <CardContent className="p-4">
                      <div className="flex justify-between items-center flex-wrap gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-bold text-sm" data-testid={`text-date-${req.id}`}>
                              {dieselRequisitionNo(req)} · {formatDate(req.date)} {isToday && "(TODAY)"}
                            </p>
                            {(() => {
                              const loc = locationLabel({ siteId: (req as any).siteId ?? null, raisedFrom: (req as any).raisedFrom ?? null }, sitesList);
                              return (
                                <Badge variant="outline" className="text-[12px] px-1.5 py-0 bg-violet-50 text-violet-700 border-violet-300 dark:bg-violet-900/20 dark:text-violet-300 dark:border-violet-700" data-testid={`badge-site-${req.id}`}>
                                  {loc}
                                </Badge>
                              );
                            })()}
                          </div>
                          <p className="text-sm text-muted-foreground mt-1">
                            Raised by {req.raisedBy}
                            {req.items && ` \u2022 ${req.items.length} equipment/DGs`}
                            {req.approvedBy && ` \u2022 Approved by ${req.approvedBy}`}
                          </p>
                          <p className="text-xs text-muted-foreground mt-1" data-testid={`text-workflow-summary-${req.id}`}>
                            {getRequirementWorkflowSteps(req, receiptStatusMap?.[req.id])
                              .filter((step) => step.done)
                              .map((step) => step.key === "purchased"
                                ? `Purchased${step.summary ? ` · ${step.summary}` : ""}`
                                : step.summary || step.label)
                              .join(" · ")}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            <p className={`font-bold text-lg ${req.status === "purchased" || req.status === "verified" ? "text-blue-600" : req.status === "approved" ? "text-green-600" : "text-amber-600"}`} data-testid={`text-qty-${req.id}`}>
                              {Math.round(req.totalPlanned)} L
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {req.status === "purchased" && req.qtyPurchased
                                ? `Planned: ${Math.round(req.totalPlanned)} L \u2022 Bought: ${Math.round(req.qtyPurchased)} L`
                                : req.status === "approved" && !req.qtyPurchased
                                  ? "Approved, not yet bought"
                                  : "Planned"}
                            </p>
                          </div>
                          <div className="relative flex flex-col items-end gap-1">
                            {getStatusBadge(req.status)}
                            {req.status === "purchased" && (req.filledDirectly ? <Badge variant="outline">{directFillStatus(req.directFills)}</Badge> : receiptStatusBadge(receiptStatusMap?.[req.id]))}
                            {((req as any).paymentStatus || "pending") === "paid" && (
                              <Badge
                                variant="outline"
                                className="absolute top-full right-0 mt-0.5 text-[10px] leading-3 px-1 py-0 whitespace-nowrap bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400 border-green-300 dark:border-green-700"
                                data-testid={`badge-payment-status-${req.id}`}
                              >
                                PAID{formatPaymentTimestamp((req as any).paidAt) ? ` · ${formatPaymentTimestamp((req as any).paidAt)}` : ""}
                              </Badge>
                            )}
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      {view === "form" && (
        <>
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => { setView("list"); setEditId(null); }} data-testid="button-back-form">
              <ChevronLeft className="w-5 h-5" />
            </Button>
            <h2 className="text-xl font-bold" data-testid="text-form-title">{editId ? "EDIT DIESEL REQUIREMENT" : "RAISE DIESEL REQUIREMENT"}</h2>
          </div>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-base">REQUIREMENT DETAILS</CardTitle>
              {editId ? (
                <Badge variant="outline" className="bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400 border-blue-300 dark:border-blue-700">EDITING</Badge>
              ) : (
                <Badge variant="outline" className="bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400 border-amber-300 dark:border-amber-700">NEW</Badge>
              )}
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <Label className="text-sm">DATE</Label>
                  <Input type="date" value={formDate} onChange={(e) => setFormDate(e.target.value)} data-testid="input-form-date" />
                </div>
                <div>
                  <Label className="text-sm">RAISED BY</Label>
                  <Input value={formRaisedBy} onChange={(e) => setFormRaisedBy(e.target.value)} placeholder="e.g., Raju" data-testid="input-form-raised-by" />
                </div>
                <div>
                  <Label className="text-sm">RAISED FROM <span className="text-red-500">*</span></Label>
                  <LocationPicker
                    value={{ siteId: formSiteId, raisedFrom: formRaisedFrom }}
                    onChange={(val) => { setFormSiteId(val.siteId); setFormRaisedFrom(val.raisedFrom); }}
                    sitesList={sitesList}
                    placeholder="Select location"
                    data-testid="select-form-site"
                  />
                </div>
                <div>
                  <Label className="text-sm">REMARKS</Label>
                  <Input value={formRemarks} onChange={(e) => setFormRemarks(e.target.value)} onBlur={(e) => setFormRemarks(e.target.value.toUpperCase())} placeholder="E.G., HEAVY WORK DAY" className="uppercase" data-testid="input-form-remarks" />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle className="text-base">EQUIPMENT / DG — DIESEL REQUIRED</CardTitle>
              <Button variant="outline" size="sm" onClick={addFormRow} data-testid="button-add-row">
                <Plus className="w-4 h-4 mr-1" /> ADD ROW
              </Button>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm" data-testid="table-equipment-form">
                <thead>
                  <tr className="border-b">
                    <th className="text-left text-[12px] font-bold text-muted-foreground uppercase p-2 w-[5%]">#</th>
                    <th className="text-left text-[12px] font-bold text-muted-foreground uppercase p-2 w-[30%]">EQUIPMENT / DG</th>
                    <th className="text-left text-[12px] font-bold text-muted-foreground uppercase p-2 w-[16%]">PURPOSE</th>
                    <th className="text-left text-[12px] font-bold text-muted-foreground uppercase p-2 w-[12%]">HRS / KM</th>
                    <th className="text-left text-[12px] font-bold text-muted-foreground uppercase p-2 w-[12%]">NORM</th>
                    <th className="text-right text-[12px] font-bold text-muted-foreground uppercase p-2 w-[12%]">DIESEL (L)</th>
                    <th className="p-2 w-[5%]"></th>
                  </tr>
                </thead>
                <tbody>
                  {formItems.map((item, i) => {
                    const isDistance = item.normType === "distance";
                    const normVal = parseFloat(item.norm) || 0;
                    const mileageHint = isDistance && normVal > 0 ? `${(1 / normVal).toFixed(2)} km/L` : null;
                    const master = equipment?.find(e => e.id === item.equipmentId);
                    const normUnit = computeEquipmentUsage(master, {}).efficiencyUnit;
                    return (
                    <tr key={item.rowId} className="border-b last:border-b-0">
                      <td className="p-2 text-muted-foreground">{i + 1}</td>
                      <td className="p-2">
                        <Select
                          value={item.equipmentId ? String(item.equipmentId) : ""}
                          onValueChange={(val) => updateFormItem(i, "equipmentId", Number(val))}
                        >
                          <SelectTrigger data-testid={`select-equipment-${i}`}>
                            <SelectValue placeholder="Select equipment" />
                          </SelectTrigger>
                          <SelectContent>
                            {(() => {
                              const activeEquipment = equipment?.filter(e => e.isActive === 1) ?? [];
                              const recentSet = new Set(recentEquipmentIds);
                              const recentItems = recentEquipmentIds
                                .map(id => activeEquipment.find(e => e.id === id))
                                .filter((e): e is EquipmentMasterType => !!e);
                              const remainingItems = activeEquipment.filter(e => !recentSet.has(e.id));
                              const renderItem = (eq: EquipmentMasterType) => (
                                <SelectItem key={eq.id} value={String(eq.id)} data-testid={`option-equipment-${eq.id}`}>
                                  {companyText(`${eq.name}${eq.registrationNumber ? ` (${eq.registrationNumber})` : ""} | ${(eq as any).ownership === "hired" ? `HIRED: ${(eq as any).vendorName || "—"}` : "HLC OWN"}`)}
                                </SelectItem>
                              );
                              return (
                                <>
                                  {recentItems.length > 0 && (
                                    <SelectGroup>
                                      <SelectLabel className="text-[12px] uppercase tracking-wide text-muted-foreground">Recently Used</SelectLabel>
                                      {recentItems.map(renderItem)}
                                    </SelectGroup>
                                  )}
                                  <SelectGroup>
                                    {recentItems.length > 0 && (
                                      <SelectLabel className="text-[12px] uppercase tracking-wide text-muted-foreground">All Equipment</SelectLabel>
                                    )}
                                    {remainingItems.map(renderItem)}
                                  </SelectGroup>
                                </>
                              );
                            })()}
                          </SelectContent>
                        </Select>
                        {item.equipmentId && (
                          <p className="text-[12px] text-muted-foreground mt-0.5">
                            {isDistance ? "📏 vehicle (km-based)" : "⏱ machinery (hrs-based)"}
                          </p>
                        )}
                      </td>
                      <td className="p-2">
                        <Input
                          value={item.purpose}
                          onChange={(e) => updateFormItem(i, "purpose", e.target.value)}
                          onBlur={(e) => updateFormItem(i, "purpose", e.target.value.toUpperCase())}
                          placeholder="PURPOSE"
                          className="uppercase"
                          data-testid={`input-purpose-${i}`}
                        />
                      </td>
                      <td className="p-2">
                        <Input
                          type="number"
                          value={item.estHours}
                          onChange={(e) => updateFormItem(i, "estHours", e.target.value)}
                          placeholder={isDistance ? "km" : "hrs"}
                          data-testid={`input-hours-${i}`}
                        />
                        <p className="text-[12px] text-muted-foreground mt-0.5">{isDistance ? "Est. km" : "Est. hours"}</p>
                      </td>
                      <td className="p-2 text-muted-foreground text-sm">
                        {normVal > 0 ? <p>{item.norm} {normUnit}</p> : item.equipmentId ? (
                          <div className="space-y-1 min-w-[175px]">
                            <p className="text-amber-700 dark:text-amber-400 font-medium" role="alert" data-testid={`warning-norm-${i}`}>
                              No consumption norm set for this equipment — enter one below to calculate.
                            </p>
                            <div className="flex items-center gap-1">
                              <Input type="number" min="0" step="any" value={normDrafts[`${item.rowId}:${item.equipmentId}`] ?? ""}
                                onChange={e => setNormDrafts(current => ({ ...current, [`${item.rowId}:${item.equipmentId}`]: e.target.value }))}
                                placeholder={`Norm (${normUnit})`} aria-label={`Consumption norm ${normUnit}`}
                                data-testid={`input-norm-${i}`} />
                              <span className="whitespace-nowrap">{normUnit}</span>
                            </div>
                            <Button type="button" size="sm" variant="outline" disabled={savingNormRow !== null}
                              onClick={() => saveEquipmentNorm(item)} data-testid={`save-norm-${i}`}>
                              {savingNormRow === item.rowId ? "Saving…" : "Save to equipment master"}
                            </Button>
                          </div>
                        ) : <p>—</p>}
                        {item.equipmentId && normVal > 0 && !item.estHours && !item.manualQty && (
                          <p className="text-[12px] text-muted-foreground" data-testid={`hint-work-qty-${i}`}>
                            Enter estimated {normUnit === "L/km" ? "km" : "hours"} to calculate.
                          </p>
                        )}
                        {mileageHint && <p className="text-[12px] text-blue-600 font-medium">({mileageHint})</p>}
                      </td>
                      <td className="p-2 bg-amber-50 dark:bg-amber-900/10">
                        <Input
                          type="number"
                          min={0}
                          step={1}
                          value={item.plannedQty}
                          onChange={(e) => updateFormItem(i, "plannedQty", e.target.value)}
                          className="text-right font-bold w-full"
                          placeholder={item.equipmentId && normVal <= 0 && !item.manualQty ? "" : "0"}
                          data-testid={`input-planned-qty-${i}`}
                        />
                      </td>
                      <td className="p-2">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => removeFormRow(i)}
                          disabled={formItems.length <= 1}
                          data-testid={`button-remove-row-${i}`}
                        >
                          <Trash2 className="w-4 h-4 text-red-500" />
                        </Button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-amber-50 dark:bg-amber-900/10 border-t-2 border-amber-500">
                    <td colSpan={5} className="p-3 text-right font-bold text-sm">TOTAL DIESEL REQUIRED</td>
                    <td className="p-3 text-right font-extrabold text-lg text-amber-600" data-testid="text-form-total">
                      {Math.round(formTotal * 100) / 100} L
                    </td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </CardContent>
            <div className="flex justify-end gap-2 p-4 border-t">
              <Button variant="outline" onClick={() => { setView("list"); setEditId(null); }} data-testid="button-cancel">CANCEL</Button>
              <Button
                onClick={handleSubmit}
                disabled={createMutation.isPending || editMutation.isPending || !formRaisedBy || formItems.every((i) => !i.equipmentName)}
                data-testid="button-submit"
              >
                {(createMutation.isPending || editMutation.isPending) ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                {editId ? "UPDATE REQUIREMENT" : "SUBMIT FOR VERIFICATION"}
              </Button>
            </div>
          </Card>
        </>
      )}

      {view === "detail" && (
        <>
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => setView("list")} data-testid="button-back-detail">
              <ChevronLeft className="w-5 h-5" />
            </Button>
            <h2 className="text-xl font-bold" data-testid="text-detail-title">
              {selectedRequirement?.status === "pending" ? "VERIFICATION" : selectedRequirement?.status === "verified" ? "APPROVAL" : "REQUIREMENT DETAILS"} {selectedRequirement && `— ${dieselRequisitionNo(selectedRequirement)}`}
            </h2>
          </div>

          {detailLoading ? (
            <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
          ) : selectedRequirement ? (
            <>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2 flex-wrap">
                  <CardTitle className="text-base">{dieselRequisitionNo(selectedRequirement)} · {formatDate(selectedRequirement.date)} — DIESEL REQUIREMENT</CardTitle>
                  <div className="flex items-center gap-2 flex-wrap">
                    {(selectedRequirement.status === "purchased" || selectedRequirement.status === "rejected") && (
                      <EditPermissionButton
                        recordType="diesel_requirement"
                        recordId={selectedRequirement.id}
                        onEditGranted={() => handleEditClick()}
                        size="sm"
                      />
                    )}
                    {canEdit && selectedRequirement.status !== "purchased" && selectedRequirement.status !== "rejected" && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-blue-600 border-blue-300"
                        onClick={handleEditClick}
                        data-testid="button-edit-requirement"
                      >
                        <Pencil className="w-3 h-3 mr-1" /> EDIT
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-red-600 border-red-300"
                        onClick={() => setShowDeleteConfirm(true)}
                        data-testid="button-delete-requirement"
                      >
                        <Trash2 className="w-3 h-3 mr-1" /> DELETE
                      </Button>
                    )}
                    {getStatusBadge(selectedRequirement.status)}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <RequirementFacts requirement={selectedRequirement} dateText={formatDate(selectedRequirement.date)}
                    raisedFrom={locationLabel({ siteId: selectedRequirement.siteId ?? null, raisedFrom: selectedRequirement.raisedFrom ?? null }, sitesList)} />
                  {selectedRequirement.remarks && (
                    <div>
                      <p className="text-[12px] font-semibold text-muted-foreground uppercase">REMARKS</p>
                      <p className="mt-1 text-sm">{selectedRequirement.remarks}</p>
                    </div>
                  )}
                  {selectedRequirement.rejectionReason && (
                    <div>
                      <p className="text-[12px] font-semibold text-muted-foreground uppercase">REJECTION REASON</p>
                      <p className="mt-1 text-sm text-red-600">{selectedRequirement.rejectionReason}</p>
                    </div>
                  )}
                  {selectedRequirement.status === "sent_back" && selectedRequirement.verifyRemarks && (
                    <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="text-sent-back-remarks">
                      Sent back — {selectedRequirement.verifyRemarks}
                    </div>
                  )}
                  <div>
                    <p className="text-[12px] font-bold text-amber-600 uppercase tracking-wider mb-2">WORKFLOW STATUS</p>
                    <StatusSteps requirement={selectedRequirement} receiptState={receiptStatusMap?.[selectedRequirement.id]} />
                  </div>
                </CardContent>
              </Card>

              {selectedRequirement.status === "pending" && canVerify && (
                <Card data-testid="card-diesel-verification">
                  <CardHeader>
                    <CardTitle className="text-base">Verify vehicle litres</CardTitle>
                    <p className="text-sm text-muted-foreground">Confirm each vehicle line. A reason is required when verified litres differ from planned litres.</p>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-3">
                      {selectedRequirement.items.map(item => {
                        const row = verificationItems.find(candidate => candidate.itemId === item.id);
                        const value = row?.verifiedQty ?? String(item.plannedQty);
                        const changed = Math.abs((Number(value) || 0) - item.plannedQty) > 0.000001;
                        return (
                          <div key={item.id} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_8rem_minmax(12rem,1.5fr)] gap-3 items-end rounded-md border p-3">
                            <div>
                              <p className="font-semibold">{item.equipmentName}</p>
                              <p className="text-xs text-muted-foreground">Planned: {Math.round(item.plannedQty)} L</p>
                            </div>
                            <div>
                              <Label htmlFor={`verify-qty-${item.id}`}>Verified litres</Label>
                              <Input id={`verify-qty-${item.id}`} type="number" min="0" step="0.1" value={value}
                                onChange={event => setVerificationItems(current => current.map(candidate => candidate.itemId === item.id ? { ...candidate, verifiedQty: event.target.value } : candidate))}
                                data-testid={`input-verify-qty-${item.id}`} />
                            </div>
                            {changed && (
                              <div>
                                <Label htmlFor={`verify-reason-${item.id}`}>Reason for change</Label>
                                <Input id={`verify-reason-${item.id}`} value={row?.reason ?? ""}
                                  onChange={event => setVerificationItems(current => current.map(candidate => candidate.itemId === item.id ? { ...candidate, reason: event.target.value } : candidate))}
                                  data-testid={`input-verify-reason-${item.id}`} />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div>
                      <Label htmlFor="verification-remarks">Remarks</Label>
                      <Textarea id="verification-remarks" value={verificationRemarks} onChange={event => setVerificationRemarks(event.target.value)}
                        placeholder="Required when sending the requirement back" data-testid="input-verification-remarks" />
                    </div>
                  </CardContent>
                  <div className="flex justify-between gap-2 p-4 border-t">
                    <Button variant="outline" onClick={handleSendBackClick} disabled={sendBackMutation.isPending} data-testid="button-send-back">
                      Send back
                    </Button>
                    <Button onClick={handleVerifyClick} disabled={verifyMutation.isPending} data-testid="button-verify">
                      {verifyMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Check className="w-4 h-4 mr-1" />}
                      Verify
                    </Button>
                  </div>
                </Card>
              )}

              {selectedRequirement.status === "purchased" && (
                <>
                  <DieselPurchaseSummary requirement={selectedRequirement} />
                  {selectedRequirement.filledDirectly && <DieselDirectFillReview fills={selectedRequirement.directFills} editable={canEdit} requirement={selectedRequirement} />}
                  {/* 06M-C: Purchased ≠ Received — physical receipt tracking */}
                  {selectedRequirement.filledDirectly ? <p>{directFillStatus(selectedRequirement.directFills)}</p> : selectedRequirement.qtyPurchased ? (
                    <DieselReceiptPanel
                      state={receiptStatusMap?.[selectedRequirement.id] ?? {
                        purchasedQty: selectedRequirement.qtyPurchased,
                        receivedQty: 0,
                        pendingQty: selectedRequirement.qtyPurchased,
                        overReceiptQty: 0,
                        status: "receipt_pending",
                        validReceiptCount: 0,
                        cancelledReceiptCount: 0,
                        receipts: [],
                      }}
                      canRecordReceipt={canRecordReceipt}
                      onRecordReceipt={() => {
                        const st = receiptStatusMap?.[selectedRequirement.id];
                        goToMaterialReceipt(
                          selectedRequirement.id,
                          st ? st.pendingQty : selectedRequirement.qtyPurchased!,
                        );
                      }}
                    />
                  ) : null}
                  {/* 06M-A: reopen the SAME purchase-update form on a completed
                      purchase so paymentMode/paidBy can be filled retrospectively.
                      Uses the existing purchase-update endpoint; status stays
                      "purchased" (storage re-asserts it). */}
                  {canEdit && (
                    <div className="flex justify-end">
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-blue-600 border-blue-300"
                        onClick={() => openPurchaseForm(selectedRequirement)}
                        data-testid="button-edit-purchase-details"
                      >
                        <Pencil className="w-3 h-3 mr-1" /> EDIT PURCHASE DETAILS
                      </Button>
                    </div>
                  )}
                </>
              )}

              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <CardTitle className="text-base">
                    {selectedRequirement.status === "verified" ? "EQUIPMENT BREAKDOWN — APPROVE QUANTITIES" : "EQUIPMENT BREAKDOWN"}
                  </CardTitle>
                  {selectedRequirement.status === "verified" && canApprove && (
                    <p className="text-xs text-muted-foreground">Approved litres cannot exceed verified litres.</p>
                  )}
                </CardHeader>
                <RequirementEquipmentTable requirement={selectedRequirement} approvalItems={approvalItems} canApprove={canApprove}
                  onApprovalChange={canApprove ? (id, approvedQty) => setApprovalItems(approvalItems.map(row => row.itemId === id ? { ...row, approvedQty } : row)) : undefined} />

                {selectedRequirement.status === "verified" && canApprove && (
                  <div className="flex justify-between items-center gap-4 p-4 border-t bg-muted/30 flex-wrap">
                    <div className="flex gap-2 items-center">
                      <Input
                        placeholder="REJECTION REASON"
                        value={rejectionReason}
                        onChange={(e) => setRejectionReason(e.target.value)}
                        onBlur={(e) => setRejectionReason(e.target.value.toUpperCase())}
                        className="w-48 uppercase"
                        data-testid="input-rejection-reason"
                      />
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={handleRejectClick}
                        disabled={rejectMutation.isPending}
                        data-testid="button-reject"
                      >
                        {rejectMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <X className="w-4 h-4 mr-1" />}
                        REJECT
                      </Button>
                    </div>
                    <Button
                      className="bg-green-600 hover:bg-green-700 text-white"
                      size="sm"
                      onClick={handleApproveClick}
                      disabled={approveMutation.isPending}
                      data-testid="button-approve"
                    >
                      {approveMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Check className="w-4 h-4 mr-1" />}
                      APPROVE
                    </Button>
                  </div>
                )}
                {(selectedRequirement.status === "pending" || selectedRequirement.status === "sent_back") && isOwner && canApprove && (
                  <div className="flex justify-end p-4 border-t">
                    <Button variant="outline" onClick={handleApproveWithoutVerification} disabled={approveMutation.isPending}
                      data-testid="button-approve-without-verification">
                      Approve without verification
                    </Button>
                  </div>
                )}
              </Card>
            </>
          ) : (
            <Card><CardContent className="p-8 text-center text-muted-foreground">Requirement not found</CardContent></Card>
          )}
        </>
      )}

      {view === "update" && (
        <>
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => setView("list")} data-testid="button-back-update">
              <ChevronLeft className="w-5 h-5" />
            </Button>
            <h2 className="text-xl font-bold" data-testid="text-update-title">
              PURCHASE UPDATE {selectedRequirement ? `\u2014 ${dieselRequisitionNo(selectedRequirement)} · ${formatDate(selectedRequirement.date)}` : ""}
            </h2>
          </div>

          {detailLoading ? (
            <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
          ) : selectedRequirement ? (
            <>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2 flex-wrap">
                  <CardTitle className="text-base">{dieselRequisitionNo(selectedRequirement)} · {formatDate(selectedRequirement.date)} — DIESEL REQUIREMENT</CardTitle>
                  <div className="flex items-center gap-2 flex-wrap">
                    {canEdit && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-blue-600 border-blue-300"
                        onClick={handleEditClick}
                        data-testid="button-edit-requirement-update"
                      >
                        <Pencil className="w-3 h-3 mr-1" /> EDIT
                      </Button>
                    )}
                    {canDelete && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-red-600 border-red-300"
                        onClick={() => setShowDeleteConfirm(true)}
                        data-testid="button-delete-requirement-update"
                      >
                        <Trash2 className="w-3 h-3 mr-1" /> DELETE
                      </Button>
                    )}
                    {getStatusBadge(selectedRequirement.status)}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <RequirementFacts requirement={selectedRequirement} dateText={formatDate(selectedRequirement.date)}
                    raisedFrom={locationLabel({ siteId: selectedRequirement.siteId ?? null, raisedFrom: selectedRequirement.raisedFrom ?? null }, sitesList)} />
                  <div>
                    <p className="text-[12px] font-bold text-amber-600 uppercase tracking-wider mb-2">WORKFLOW STATUS</p>
                    <StatusSteps requirement={selectedRequirement} receiptState={receiptStatusMap?.[selectedRequirement.id]} />
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle className="text-base">EQUIPMENT BREAKDOWN</CardTitle></CardHeader>
                <RequirementEquipmentTable requirement={selectedRequirement} />
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">UPDATE PURCHASE DETAILS</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={filledDirectly} onChange={event => setFilledDirectly(event.target.checked)} />
                    Filled directly into the vehicle at the pump
                  </label>
                  {filledDirectly && <div className="space-y-3">
                    <label>Filled on<Input type="date" value={filledOn} onChange={event => setFilledOn(event.target.value)} /></label>
                    {selectedRequirement.items.filter(item => equipment?.some(eq => eq.id === item.equipmentId && eq.ownership === "owned")).map(item => <label className="block" key={item.id}>
                      {item.equipmentName} (L)
                      <Input type="number" min="0" step="any" value={directFills[item.id] ?? ""} onChange={event => setDirectFills(values => ({ ...values, [item.id]: event.target.value }))} />
                    </label>)}
                    <p>Total {Object.values(directFills).reduce((sum, value) => sum + Number(value || 0), 0)} L of {purchaseQty || 0} L</p>
                  </div>}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <Label className="text-sm">QTY PURCHASED (LITERS)</Label>
                      <Input
                        type="number"
                        value={purchaseQty}
                        onChange={(e) => {
                          setPurchaseQty(e.target.value);
                          const qty = parseFloat(e.target.value) || 0;
                          const rate = parseFloat(purchaseRate) || 0;
                          if (qty && rate) setPurchaseAmount(String(Math.round(qty * rate * 100) / 100));
                        }}
                        className="text-lg font-bold text-center"
                        data-testid="input-purchase-qty"
                      />
                      <p className="text-xs text-muted-foreground mt-1">Planned: {Math.round(selectedRequirement.totalPlanned)} L</p>
                    </div>
                    <div>
                      <DieselSupplierPicker
                        value={purchaseSupplier}
                        vendorId={purchaseVendorId}
                        vendors={vendorMasterQuery.data || []}
                        aliases={vendorAliasesQuery.data || []}
                        previousNames={(previousPurchaseNamesQuery.data || []).map((row) => row.name)}
                        vendorsLoading={vendorMasterQuery.isLoading || vendorAliasesQuery.isLoading || previousPurchaseNamesQuery.isLoading}
                        vendorsError={vendorMasterQuery.isError || vendorAliasesQuery.isError || previousPurchaseNamesQuery.isError}
                        testId="input-purchase-supplier"
                        onChange={(name, vendorId) => {
                          setPurchaseSupplier(name);
                          setPurchaseVendorId(vendorId);
                        }}
                      />
                    </div>
                    <div>
                      <Label className="text-sm">BILL NO.</Label>
                      <Input value={purchaseBillNo} onChange={(e) => setPurchaseBillNo(e.target.value)} onBlur={(e) => setPurchaseBillNo(e.target.value.toUpperCase())} placeholder="HP/KNL/28456" className="uppercase" data-testid="input-purchase-bill" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <Label className="text-sm">RATE PER LITER</Label>
                      <Input
                        type="number"
                        step="0.01"
                        value={purchaseRate}
                        onChange={(e) => {
                          setPurchaseRate(e.target.value);
                          const qty = parseFloat(purchaseQty) || 0;
                          const rate = parseFloat(e.target.value) || 0;
                          if (qty && rate) setPurchaseAmount(String(Math.round(qty * rate * 100) / 100));
                        }}
                        data-testid="input-purchase-rate"
                      />
                    </div>
                    <div>
                      <Label className="text-sm">TOTAL AMOUNT</Label>
                      <Input
                        type="number"
                        value={purchaseAmount}
                        disabled
                        className="bg-muted font-bold"
                        data-testid="text-purchase-amount"
                      />
                      <p className="text-xs text-muted-foreground mt-1">
                        {purchaseQty && purchaseRate ? `Auto: ${purchaseQty} x ${purchaseRate}` : ""}
                      </p>
                    </div>
                    <div>
                      <Label className="text-sm">PURCHASED AT</Label>
                      <Input type="time" value={purchasedAt} onChange={(e) => setPurchasedAt(e.target.value)} data-testid="input-purchased-at" />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <Label className="text-sm">PAYMENT MODE</Label>
                      <Select value={purchasePaymentMode} onValueChange={setPurchasePaymentMode}>
                        <SelectTrigger data-testid="select-payment-mode">
                          <SelectValue placeholder="SELECT MODE" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="cash">CASH</SelectItem>
                          <SelectItem value="credit">CREDIT</SelectItem>
                          <SelectItem value="advance">ADVANCE</SelectItem>
                          <SelectItem value="upi">UPI</SelectItem>
                          <SelectItem value="cheque">CHEQUE</SelectItem>
                          <SelectItem value="rtgs">RTGS / NEFT</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label className="text-sm">PAID BY</Label>
                      <Select value={purchasePaidBy} onValueChange={(v) => setPurchasePaidBy(v as "company" | "personal")}>
                        <SelectTrigger data-testid="select-paid-by">
                          <SelectValue placeholder="SELECT PAYER" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="company">COMPANY ACCOUNT</SelectItem>
                          <SelectItem value="personal">PERSONAL</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {purchasePaidBy === "personal" && (
                      <div>
                        <Label className="text-sm">PAYER NAME</Label>
                        <Input
                          value={purchasePayerName}
                          onChange={(e) => setPurchasePayerName(e.target.value)}
                          onBlur={(e) => setPurchasePayerName(e.target.value)}
                          placeholder="WHO PAID?"
                          className="uppercase"
                          data-testid="input-payer-name"
                        />
                      </div>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm">BILL / INVOICE</Label>
                    <AttachmentUploader
                      moduleType="diesel_purchase"
                      linkedRecordId={selectedRequirement.id}
                      siteId={(selectedRequirement as any).siteId ?? null}
                      docType="bill"
                      label="Add Bill (Gallery / File)"
                    />
                    <AttachmentGallery
                      moduleType="diesel_purchase"
                      linkedRecordId={selectedRequirement.id}
                      docType="bill"
                      emptyText="No bill uploaded yet."
                    />
                  </div>
                  <div>
                    <Label className="text-sm">REMARKS</Label>
                    <Textarea
                      value={purchaseRemarks}
                      onChange={(e) => setPurchaseRemarks(e.target.value)}
                      onBlur={(e) => setPurchaseRemarks(e.target.value.toUpperCase())}
                      placeholder="REASON IF LESS OR MORE THAN PLANNED..."
                      className="resize-none uppercase"
                      data-testid="input-purchase-remarks"
                    />
                  </div>
                </CardContent>
                <div className="flex justify-end gap-2 p-4 border-t">
                  <Button variant="outline" onClick={() => setView("list")} data-testid="button-cancel-purchase">CANCEL</Button>
                  <Button
                    onClick={handlePurchaseSubmit}
                    disabled={purchaseMutation.isPending}
                    data-testid="button-save-purchase"
                  >
                    {purchaseMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                    SAVE PURCHASE UPDATE
                  </Button>
                </div>
              </Card>
            </>
          ) : null}
        </>
      )}

      {view === "report" && (
        <>
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => setView("list")} data-testid="button-back-report">
              <ChevronLeft className="w-5 h-5" />
            </Button>
            <h2 className="text-xl font-bold" data-testid="text-report-title">DIESEL — PLANNED VS PURCHASED VS ACTUAL</h2>
          </div>

          <Card>
            <CardContent className="p-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label className="text-sm">DATE FROM</Label>
                  <Input type="date" value={reportDateFrom} onChange={(e) => { setReportDateFrom(e.target.value); setReportGenerated(false); setDrillDate(null); }} data-testid="input-report-date-from" />
                </div>
                <div>
                  <Label className="text-sm">DATE TO</Label>
                  <Input type="date" value={reportDateTo} onChange={(e) => { setReportDateTo(e.target.value); setReportGenerated(false); setDrillDate(null); }} data-testid="input-report-date-to" />
                </div>
                <div className="flex items-end">
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => setReportGenerated(true)}
                    disabled={!reportDateFrom || !reportDateTo || reportDateFrom > reportDateTo}
                    data-testid="button-generate-report"
                  >
                    GENERATE REPORT
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {reportLoading && reportGenerated ? (
            <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
          ) : comparisonReport && reportGenerated ? (
            <>
              <div className="flex justify-end">
                <Button variant="outline" onClick={() => exportComparison(false)} data-testid="button-export-comparison">EXPORT EXCEL</Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <Card data-testid="card-report-planned">
                  <CardContent className="p-4 text-center">
                    <p className="text-[12px] font-semibold text-muted-foreground uppercase">TOTAL PLANNED</p>
                    <p className="text-2xl font-bold mt-1 text-amber-600">{Math.round(comparisonReport.totals?.totalPlanned || 0).toLocaleString()} L</p>
                    <p className="text-xs text-muted-foreground">{comparisonReport.dateWise?.length || 0} days</p>
                  </CardContent>
                </Card>
                <Card data-testid="card-report-purchased">
                  <CardContent className="p-4 text-center">
                    <p className="text-[12px] font-semibold text-muted-foreground uppercase">TOTAL PURCHASED</p>
                    <p className="text-2xl font-bold mt-1 text-blue-600">{Math.round(comparisonReport.totals?.totalPurchased || 0).toLocaleString()} L</p>
                    <p className="text-xs text-muted-foreground">
                      {comparisonReport.totals?.totalPlanned
                        ? `${((comparisonReport.totals.totalPurchased / comparisonReport.totals.totalPlanned) * 100).toFixed(1)}% of planned`
                        : "\u2014"}
                    </p>
                  </CardContent>
                </Card>
                <Card data-testid="card-report-actual" role="button" tabIndex={0} className="cursor-pointer hover:border-green-500" onClick={() => setDrillDate("")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setDrillDate(""); } }}>
                  <CardContent className="p-4 text-center">
                    <p className="text-[12px] font-semibold text-muted-foreground uppercase">TOTAL ACTUAL ISSUED</p>
                    <p className="text-2xl font-bold mt-1 text-green-600">{Math.round(comparisonReport.totals?.totalActual || 0).toLocaleString()} L</p>
                    <p className="text-xs text-muted-foreground">From equipment logs</p>
                    <p className="text-xs font-semibold">Planned minus Actual: {Math.round((comparisonReport.totals?.totalPlanned || 0) - (comparisonReport.totals?.totalActual || 0))} L · View equipment</p>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <CardTitle className="text-base">DATE-WISE COMPARISON</CardTitle>
                  <p className="text-xs text-muted-foreground">Actual issued = sum of diesel from DPR + Plant equipment</p>
                </CardHeader>
                <CardContent className="p-0 overflow-x-auto">
                  <table className="w-full text-sm" data-testid="table-report-datewise">
                    <thead>
                      <tr className="border-b">
                        <th className="text-left text-[12px] font-bold text-muted-foreground uppercase p-2">DATE</th>
                        <th className="text-right text-[12px] font-bold text-muted-foreground uppercase p-2">PLANNED (L)</th>
                        <th className="text-right text-[12px] font-bold text-muted-foreground uppercase p-2">PURCHASED (L)</th>
                        <th className="text-right text-[12px] font-bold text-muted-foreground uppercase p-2">ACTUAL ISSUED (L)</th>
                        <th className="text-right text-[12px] font-bold text-muted-foreground uppercase p-2">PLANNED VS PURCHASED</th>
                        <th className="text-right text-[12px] font-bold text-muted-foreground uppercase p-2">PURCHASED VS ISSUED</th>
                        <th className="text-right text-[12px] font-bold text-muted-foreground uppercase p-2">PLANNED VS ACTUAL ISSUED (L)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(comparisonReport.dateWise || []).map((row: any) => {
                        const pvp = row.purchased != null ? row.purchased - row.planned : null;
                        const pvi = row.purchased != null && row.actual != null ? row.purchased - row.actual : null;
                        return (
                          <tr key={row.date} className="border-b last:border-b-0">
                            <td className="p-2 font-semibold">{formatDate(row.date)}</td>
                            <td className="p-2 text-right">{Math.round(row.planned)}</td>
                            <td className="p-2 text-right">{row.purchased != null ? Math.round(row.purchased) : "\u2014"}</td>
                            <td className="p-2 text-right"><button type="button" className="text-green-600 underline font-semibold" onClick={() => setDrillDate(row.date)} data-testid={`button-report-actual-${row.date}`}>{row.actual != null ? Math.round(row.actual) : "\u2014"}</button></td>
                            <td className={`p-2 text-right ${pvp == null ? "text-muted-foreground" : pvp >= 0 ? "text-green-600" : "text-red-600"}`}>
                              {pvp == null ? "Pending" : pvp === 0 ? "0 (exact)" : pvp > 0 ? `+${Math.round(pvp)} L` : `${Math.round(pvp)} L`}
                            </td>
                            <td className={`p-2 text-right ${pvi == null ? "text-muted-foreground" : pvi >= 0 ? "text-green-600" : "text-red-600"}`}>
                              {pvi == null ? "\u2014" : pvi === 0 ? "0 (exact)" : pvi > 0 ? `+${Math.round(pvi)} L surplus` : `${Math.round(pvi)} L deficit`}
                            </td>
                            <td className="p-2 text-right font-semibold">{Math.round(row.planned - (row.actual || 0))} L</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {comparisonReport.totals && (
                      <tfoot>
                        <tr className="bg-amber-50 dark:bg-amber-900/10 border-t-2 border-amber-500">
                          <td className="p-3 font-bold">TOTAL</td>
                          <td className="p-3 text-right font-bold text-amber-600">{Math.round(comparisonReport.totals.totalPlanned)}</td>
                          <td className="p-3 text-right font-bold text-blue-600">{Math.round(comparisonReport.totals.totalPurchased)}</td>
                          <td className="p-3 text-right font-bold text-green-600">{Math.round(comparisonReport.totals.totalActual)}</td>
                          <td className={`p-3 text-right font-bold ${(comparisonReport.totals.totalPurchased - comparisonReport.totals.totalPlanned) >= 0 ? "text-green-600" : "text-red-600"}`}>
                            {Math.round(comparisonReport.totals.totalPurchased - comparisonReport.totals.totalPlanned)} L
                          </td>
                          <td className={`p-3 text-right font-bold ${(comparisonReport.totals.totalPurchased - comparisonReport.totals.totalActual) >= 0 ? "text-green-600" : "text-red-600"}`}>
                            {Math.round(comparisonReport.totals.totalPurchased - comparisonReport.totals.totalActual)} L
                          </td>
                          <td className="p-3 text-right font-bold">{Math.round(comparisonReport.totals.totalPlanned - comparisonReport.totals.totalActual)} L</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </CardContent>
              </Card>

              <Dialog open={drillDate !== null} onOpenChange={(open) => { if (!open) setDrillDate(null); }}>
                <DialogContent className="max-w-5xl max-h-[85vh] overflow-y-auto" data-testid="dialog-report-equipment">
                  <DialogHeader>
                    <DialogTitle>EQUIPMENT-WISE DIESEL BREAKDOWN</DialogTitle>
                    <DialogDescription data-testid="text-report-equipment-scope">
                      {drillDate ? `Single date: ${drillDate}` : `Selected range: ${reportDateFrom} to ${reportDateTo}`}
                    </DialogDescription>
                  </DialogHeader>
                  <p className="text-xs text-muted-foreground">
                    Purchased is attributed only when a requirement covers one identifiable machine. Multi-machine purchase totals and unidentified records stay in Unattributed / unassigned; they are not divided across machines. IDs take priority; names match only a unique equipment master. Planned minus Actual is positive when issued is below planned.
                  </p>
                  <p className="text-xs text-muted-foreground">Informational gap flag: attributable purchased minus issued exceeds max(5 L, 10% of purchased). Timing differences may be normal.</p>
                  {breakdownLoading && drillDate ? <Loader2 className="animate-spin" /> : breakdownError && drillDate ? (
                    <p className="text-red-600">Unable to load equipment breakdown.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm" data-testid="table-report-equipment">
                        <thead><tr className="border-b">
                          <th className="p-2 text-left">EQUIPMENT / DG</th>
                          <th className="p-2 text-right">PLANNED (L)</th>
                          <th className="p-2 text-right">PURCHASED (L)</th>
                          <th className="p-2 text-right">ACTUAL ISSUED (L)</th>
                          <th className="p-2 text-right">PLANNED MINUS ACTUAL (L)</th>
                          <th className="p-2 text-left">PURCHASE GAP</th>
                        </tr></thead>
                        <tbody>
                          {((drillDate ? datedBreakdown?.equipmentWise : comparisonReport.equipmentWise) || []).map((eq: any, i: number) => (
                            <tr key={eq.equipmentId ?? `unassigned-${i}`} className={`border-b ${eq.gapFlag ? "bg-amber-50 dark:bg-amber-900/20" : ""}`}>
                              <td className="p-2 font-semibold">{eq.equipmentName}</td>
                              <td className="p-2 text-right">{eq.planned}</td>
                              <td className="p-2 text-right">{eq.purchased}</td>
                              <td className="p-2 text-right">{eq.actual}</td>
                              <td className="p-2 text-right">{eq.planned - eq.actual}</td>
                              <td className="p-2">{eq.gapFlag && <Badge variant="outline" className="text-amber-700">Purchased but not logged as issued</Badge>}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <Button variant="outline" disabled={!!drillDate && (!datedBreakdown || breakdownLoading || breakdownError)} onClick={() => exportComparison(true)} data-testid="button-export-comparison-equipment">EXPORT REPORT + EQUIPMENT EXCEL</Button>
                </DialogContent>
              </Dialog>
            </>
          ) : reportGenerated ? (
            <Card>
              <CardContent className="p-8 text-center text-muted-foreground">
                No comparison data available for the selected period
              </CardContent>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
