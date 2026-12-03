type PlantDaySummaryProps = {
  loads: number;
  mt: number | null;
  localSales?: number;
  bitumenNorm: number | null;
  bitumenActual: number | null;
  ldoNorm: number | null;
  ldoActual: number | null;
  ldoSource?: string;
  runHours: number | null;
  idleHours: number | null;
  labour: number;
  manDays: number;
  showNormActual: boolean;
};

export function plantTimeHours(start: string, end: string): number | null {
  if (!start || !end) return null;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  const minutes = eh * 60 + em - sh * 60 - sm;
  return Number.isFinite(minutes) ? Math.round(((minutes < 0 ? minutes + 1440 : minutes) / 60) * 100) / 100 : null;
}

const quantity = (value: number | null, digits: number) =>
  value == null || !Number.isFinite(value) ? "—" : value.toFixed(digits);

function difference(norm: number | null, actual: number | null, unit: string, digits: number) {
  if (norm == null || actual == null) return "";
  const delta = actual - norm;
  return ` · ${quantity(Math.abs(delta), digits)} ${unit} ${delta === 0 ? "same" : delta > 0 ? "more" : "less"}`;
}

/** Presentation only: each screen supplies its existing calculated values. */
export function PlantDaySummary(props: PlantDaySummaryProps) {
  return <div className="min-w-0 space-y-1 rounded-lg border bg-muted/30 p-3 text-sm leading-6" data-testid="plant-day-summary">
    <p data-testid="summary-trucks">Production: {props.loads} loads · {quantity(props.mt, 2)} MT{props.localSales ? ` (incl. ${props.localSales} local sale${props.localSales === 1 ? "" : "s"})` : ""}</p>
    {props.showNormActual && <>
      <p data-testid="summary-bitumen">Bitumen: norm {quantity(props.bitumenNorm, 2)} MT · dips {quantity(props.bitumenActual, 2)} MT{difference(props.bitumenNorm, props.bitumenActual, "MT", 2)}</p>
      <p data-testid="summary-ldo">LDO: norm {quantity(props.ldoNorm, 1)} L · actual {quantity(props.ldoActual, 1)} L{props.ldoSource ? ` ${props.ldoSource}` : ""}{difference(props.ldoNorm, props.ldoActual, "L", 1)}</p>
    </>}
    <p>Plant: run {quantity(props.runHours, 2)} h · idle {quantity(props.idleHours, 2)} h</p>
    <p>Labour: {props.labour} · {quantity(props.manDays, 2)} man-days</p>
  </div>;
}
