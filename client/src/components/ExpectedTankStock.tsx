import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";

export type ExpectedTankView = {
  tank: 1 | 2; kind: "bitumen" | "ldo"; checker: boolean; dipDue: boolean; calibrationNeeded: boolean;
  expected?: number | null; expectedDip?: number | null; received?: number; used?: number; reason?: string | null;
  latest?: { date: string; time?: string | null } | null;
};
export function ExpectedTankStock({ kind, tank, plantName, active = true }: {
  kind: "bitumen" | "ldo"; tank: 1 | 2; plantName: string; active?: boolean;
}) {
  const { user, featureCan } = useAuth();
  const endpoint = `/api/plant-module/${kind}-dip-readings`;
  const query = useQuery<ExpectedTankView[]>({
    queryKey: [endpoint, { expected: true, plantName }], enabled: active,
    queryFn: async () => {
      const params = new URLSearchParams({ expected: "1", [kind === "ldo" ? "plant" : "plantName"]: plantName });
      const response = await fetch(`${endpoint}?${params}`, { credentials: "include" });
      if (!response.ok) throw new Error("Expected stock unavailable");
      return response.json();
    },
  });
  if (!active) return null;
  const row = query.data?.find(value => value.tank === tank);
  if (!row) return query.isError && (user?.isOwner || featureCan("hmp_rmc", "verify")) ? <p className="text-xs text-muted-foreground">Expected stock unavailable</p> : null;
  if (!row.checker || !(user?.isOwner || featureCan("hmp_rmc", "verify"))) return row.dipDue ? <p className="text-xs">Dip due for Tank {tank}</p> : null;
  const unit = kind === "bitumen" ? "MT" : "L", decimals = kind === "bitumen" ? 3 : 1;
  return <div className="mt-2 text-xs" data-testid={`${kind}-expected-tank-${tank}`}>
    {row.reason || row.expected == null || row.expectedDip == null ? <p>Expected now: {row.reason || "Unavailable"}</p> : <>
      <p>Expected now: {row.expected.toFixed(decimals)} {unit}, about {row.expectedDip.toFixed(1)} cm — since last dip {row.latest?.date} {row.latest?.time}</p>
      <p className="text-muted-foreground">+{row.received?.toFixed(decimals)} {unit} received/decanted, −{row.used?.toFixed(decimals)} {unit} used</p>
    </>}
  </div>;
}

export function savedTankDipMessage(kind: "bitumen" | "ldo", reading: any) {
  if (!reading?.expectedComparison) return { title: "Saved" };
  const stock = kind === "ldo" ? reading.volumeLiters : reading.weightKg == null ? null : reading.weightKg / 1000;
  if (!Number.isFinite(stock) || !Number.isFinite(reading.depthCm)) return { title: "Saved", description: "Expected comparison unavailable" };
  const decimals = kind === "bitumen" ? 3 : 1, unit = kind === "bitumen" ? "MT" : "L";
  const comparison = reading.expectedComparison, difference = comparison.difference;
  return { title: `Saved: ${reading.depthCm} cm = ${stock.toFixed(decimals)} ${unit}.`,
    description: typeof difference === "number" && Number.isFinite(difference) ?
      `${Math.abs(difference).toFixed(decimals)} ${unit} ${difference >= 0 ? "more" : "less"} than expected` :
      comparison.reason || "Expected comparison unavailable" };
}
