import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { VendorDieselAdvanceRecoveryDay } from "@shared/hireBilling";

type Decision = "accept" | "edit" | "ignore" | undefined;

export function VendorDieselRecoveryReview({
  days,
  suggestedAmount,
  rateUnavailable,
  decision,
  finalAmount,
  remarks,
  decidedBy,
  decidedAt,
  testId,
  onDecision,
  onFinalAmount,
  onRemarks,
}: {
  days: readonly VendorDieselAdvanceRecoveryDay[];
  suggestedAmount?: number;
  rateUnavailable: boolean;
  decision?: Decision;
  finalAmount?: number;
  remarks?: string;
  decidedBy?: string;
  decidedAt?: string;
  testId: string;
  onDecision: (decision: Exclude<Decision, undefined>) => void;
  onFinalAmount: (amount: number | undefined) => void;
  onRemarks: (reason: string) => void;
}) {
  const totalLitres = days.reduce((sum, day) => sum + Number(day.actualDiesel || 0), 0);
  const decidedAtLabel = decidedAt ? new Date(decidedAt).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: true,
  }) : "";

  return <section className="space-y-2 rounded border border-amber-300 bg-amber-50/60 p-3 text-xs dark:border-amber-800 dark:bg-amber-950/20"
    data-testid={testId}>
    <div>
      <strong>Vendor-diesel advance recovery</strong>
      <p className="mt-1 text-muted-foreground">
        Recorded diesel issued to this vendor-responsibility machine is proposed for recovery, regardless of source.
      </p>
    </div>
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-left">
        <thead><tr className="border-b text-muted-foreground">
          <th className="py-1 pr-2">Date</th><th className="py-1 pr-2 text-right">Diesel</th>
          <th className="py-1 pr-2 text-right">HSD rate</th><th className="py-1 pr-2 text-right">Amount</th>
          <th className="py-1 text-right">Rate date</th>
        </tr></thead>
        <tbody>{days.map(day => <tr key={day.date} className="border-b last:border-0" data-testid={`${testId}-day-${day.date}`}>
          <td className="py-1 pr-2">{day.date}</td>
          <td className="py-1 pr-2 text-right tabular-nums">{Number(day.actualDiesel).toFixed(2)} L</td>
          <td className="py-1 pr-2 text-right tabular-nums">{day.rate == null ? "Rate not available" : `₹${Number(day.rate).toFixed(2)} / L`}</td>
          <td className="py-1 pr-2 text-right tabular-nums">{day.amount == null ? "—" : `₹${Number(day.amount).toFixed(2)}`}</td>
          <td className="py-1 text-right">{day.rateDate || "—"}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <p className="font-semibold" data-testid={`${testId}-total`}>
      Total: {totalLitres.toFixed(2)} L · Suggested recovery: {rateUnavailable || suggestedAmount == null ? "Rate not available" : `₹${Number(suggestedAmount).toFixed(2)}`}
    </p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant={decision === "accept" ? "default" : "outline"}
        disabled={rateUnavailable || suggestedAmount == null || suggestedAmount <= 0}
        onClick={() => onDecision("accept")}>Accept suggested</Button>
      <Button type="button" size="sm" variant={decision === "edit" ? "default" : "outline"}
        onClick={() => onDecision("edit")}>Edit</Button>
      <Button type="button" size="sm" variant={decision === "ignore" ? "default" : "outline"}
        onClick={() => onDecision("ignore")}>Ignore</Button>
    </div>
    {decision === "edit" && <div className="grid gap-2 sm:grid-cols-2">
      <div><Label className="text-[10px]">Final recovery ₹</Label>
        <Input aria-label="Vendor diesel final recovery amount" type="number" min="0" step="0.01"
          value={finalAmount ?? ""} onChange={event => onFinalAmount(event.target.value === "" ? undefined : Number(event.target.value))} />
      </div>
      <div><Label className="text-[10px]">Reason / reference (required)</Label>
        <Input aria-label="Vendor diesel recovery reason" value={remarks || ""}
          onChange={event => onRemarks(event.target.value)} />
      </div>
    </div>}
    {decision === "ignore" && <div>
      <Label className="text-[10px]">Reason for ignoring (required)</Label>
      <Input aria-label="Vendor diesel ignore reason" value={remarks || ""}
        onChange={event => onRemarks(event.target.value)} />
    </div>}
    {decision && (decidedBy && decidedAtLabel
      ? <p className="text-muted-foreground" data-testid={`${testId}-decision-audit`}>Decision recorded by {decidedBy} · {decidedAtLabel}</p>
      : <p className="text-muted-foreground">Decision will be recorded when the draft is saved.</p>)}
  </section>;
}
