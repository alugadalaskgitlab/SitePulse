import { useQuery } from "@tanstack/react-query";

export type ExpectedTankView = {
  tank: 1 | 2; kind: "bitumen" | "ldo"; checker: boolean; dipDue: boolean; calibrationNeeded: boolean;
  expected?: number | null; expectedDip?: number | null; received?: number; used?: number; reason?: string | null;
  latest?: { date: string; time?: string | null } | null;
};
export function ExpectedTankStock({ kind, tank, plantName, active = true }: {
  kind: "bitumen" | "ldo"; tank: 1 | 2; plantName: string; active?: boolean;
}) {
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
  if (!row) return query.isError ? <p className="text-xs text-muted-foreground">Expected stock unavailable</p> : null;
  if (!row.checker) return row.dipDue ? <p className="text-xs">Dip due for Tank {tank}</p> : null;
  const unit = kind === "bitumen" ? "MT" : "L", decimals = kind === "bitumen" ? 3 : 1;
  return <div className="mt-2 text-xs" data-testid={`${kind}-expected-tank-${tank}`}>
    {row.reason || row.expected == null || row.expectedDip == null ? <p>Expected now: {row.reason || "Unavailable"}</p> : <>
      <p>Expected now: {row.expected.toFixed(decimals)} {unit}, about {row.expectedDip.toFixed(1)} cm — since last dip {row.latest?.date} {row.latest?.time}</p>
      <p className="text-muted-foreground">+{row.received?.toFixed(decimals)} {unit} received/decanted, −{row.used?.toFixed(decimals)} {unit} used</p>
    </>}
  </div>;
}
