export type LocalSalePaymentState = "Paid" | "Part paid" | "Due" | "Advance";

export function roundRupees(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function localSaleTotals(loadMt: number, ratePerMt: number, gstBill: boolean, gstPercent: number) {
  const amount = roundRupees(loadMt * ratePerMt);
  const gstAmount = gstBill ? roundRupees(amount * gstPercent / 100) : 0;
  return { amount, gstAmount, totalAmount: roundRupees(amount + gstAmount) };
}

export function localSalePaymentBalance(totalAmount: number, payments: number[]) {
  const paid = roundRupees(payments.reduce((sum, amount) => sum + Number(amount || 0), 0));
  const balance = roundRupees(totalAmount - paid);
  const state: LocalSalePaymentState = balance < -0.005
    ? "Advance"
    : balance <= 0.005
      ? "Paid"
      : paid > 0
        ? "Part paid"
        : "Due";
  return {
    paid,
    balance: Math.max(0, balance),
    advance: Math.max(0, roundRupees(-balance)),
    state,
  };
}

export function localSaleFinancialYear(value: string): string {
  const [year, month] = value.split("-").map(Number);
  const startYear = month >= 4 ? year : year - 1;
  return `${String(startYear).slice(-2)}-${String(startYear + 1).slice(-2)}`;
}

export function scaledAggregateShares(values: number[]): number[] {
  const safe = values.map(value => Number.isFinite(value) && value > 0 ? value : 0);
  const total = safe.reduce((sum, value) => sum + value, 0);
  if (!total) return safe.map(() => 0);
  return safe.map(value => value / total * 100);
}

export type LocalSaleAggregateShare = { materialId: number; percent: number };

export function localSaleAggregateShares(
  components: LocalSaleAggregateShare[], bitumenPercent: number,
): LocalSaleAggregateShare[] {
  const grouped = new Map<number, number>();
  for (const row of components) grouped.set(row.materialId, (grouped.get(row.materialId) ?? 0) + Math.max(0, Number(row.percent) || 0));
  const ids = [...grouped.keys()];
  const scaled = scaledAggregateShares([...grouped.values()]);
  return ids.map((materialId, index) => ({ materialId, percent: scaled[index] * (100 - bitumenPercent) / 100 }));
}

export function localSaleMixTotal(bitumenPercent: number, shares: LocalSaleAggregateShare[]) {
  const aggregatePercent = shares.reduce((sum, row) => sum + row.percent, 0);
  const total = bitumenPercent + aggregatePercent;
  const valid = Number.isFinite(bitumenPercent) && bitumenPercent >= 0 && bitumenPercent <= 100 &&
    shares.every(row => Number.isFinite(row.percent) && row.percent >= 0 && row.percent <= 100) &&
    Math.abs(total - 100) <= 0.010000001;
  return { aggregatePercent, total, valid };
}
