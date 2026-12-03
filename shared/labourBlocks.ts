export type LabourKind = "contractor" | "individual";
export type LabourGender = "M" | "F";
export type LabourDayType = "full_day" | "half_day" | "four_hours" | "two_hours";

export type LabourBlockWorkerInput = {
  name: string;
  gender: LabourGender;
  dayType: LabourDayType;
};

export type LabourBlockInput = {
  id?: number;
  kind: LabourKind;
  contractorName?: string | null;
  workDone: string;
  groupForBilling?: boolean;
  groupName?: string | null;
  workers?: LabourBlockWorkerInput[];
};

export type LabourBlockRecord = LabourBlockInput & {
  id: number;
  workDate: string;
  siteId: number | null;
  plantName: string | null;
  contractorName: string | null;
  groupName: string | null;
  groupForBilling: boolean;
  createdByUserId: number | null;
  createdByName: string;
  createdAt: string | Date;
  updatedByUserId: number | null;
  updatedByName: string | null;
  updatedAt: string | Date;
  workers: Array<LabourBlockWorkerInput & { id?: number; manDays?: string | number }>;
};

export const LABOUR_DAY_MAN_DAYS: Record<LabourDayType, number> = {
  full_day: 1,
  half_day: 0.5,
  four_hours: 0.5,
  two_hours: 0.25,
};

export function canRecordLabourForWorkPlace(place: string) {
  return place === "Plant" || place === "Site office";
}

export function labourBlockTotals(block: Pick<LabourBlockInput, "workers">) {
  const workers = block.workers ?? [];
  const men = workers.filter(worker => worker.gender === "M").length;
  const women = workers.filter(worker => worker.gender === "F").length;
  const manDays = workers.reduce((total, worker) =>
    total + LABOUR_DAY_MAN_DAYS[worker.dayType], 0);
  return { count: workers.length, men, women, manDays: Math.round(manDays * 100) / 100 };
}

export function labourSectionSummary(blocks: LabourBlockInput[]) {
  const groups = new Map<string, number>();
  let total = 0;
  let manDays = 0;
  for (const block of blocks) {
    const count = block.workers?.length ?? 0;
    total += count;
    manDays += labourBlockTotals(block).manDays;
    const label = block.kind === "contractor"
      ? `${String(block.contractorName ?? "Contractor gang").trim()} gang`
      : block.groupForBilling
        ? String(block.groupName ?? "Group").trim()
        : "Individuals";
    groups.set(label, (groups.get(label) ?? 0) + count);
  }
  const entries = Array.from(groups, ([label, count]) => `${label} ${count}`);
  return `Labour: ${entries.join(" · ")}${entries.length ? " · " : ""}Total ${total} · ${Math.round(manDays * 100) / 100} man-days`;
}

export function combinedLabourTotals(legacyCounts: Array<number | string | null | undefined>, blocks: LabourBlockInput[]) {
  const legacyCount = legacyCounts.reduce((total, value) => total + Number(value ?? 0), 0);
  const blockCount = blocks.reduce((total, block) => total + (block.workers?.length ?? 0), 0);
  const manDays = blocks.reduce((total, block) => total + labourBlockTotals(block).manDays, 0);
  return {
    legacyCount,
    blockCount,
    totalCount: legacyCount + blockCount,
    manDays: Math.round(manDays * 100) / 100,
  };
}

export function combineShiftManpower(
  legacyRows: Array<{ name: string; role?: string | null; contractorName?: string | null; category?: string | null; gender?: string | null; manDays?: number }>,
  blocks: Array<LabourBlockInput & { contractorName?: string | null; groupName?: string | null }>,
) {
  const newRows = blocks.flatMap(block => (block.workers ?? []).map(worker => ({
    name: worker.name,
    role: block.workDone,
    contractorName: block.contractorName || block.groupName || "Individual",
    category: block.workDone,
    gender: worker.gender,
    manDays: LABOUR_DAY_MAN_DAYS[worker.dayType],
  })));
  const manpower = [...legacyRows, ...newRows];
  const grouped = new Map<string, { contractor: string; category: string; gender: string; count: number; manDays: number }>();
  for (const row of manpower) {
    const contractor = row.contractorName?.trim() || "Unassigned";
    const category = row.category?.trim() || "—";
    const gender = row.gender?.trim() || "—";
    const key = `${contractor}||${category}||${gender}`;
    const group = grouped.get(key);
    if (group) {
      group.count += 1;
      group.manDays += Number(row.manDays ?? 0);
    } else {
      grouped.set(key, { contractor, category, gender, count: 1, manDays: Number(row.manDays ?? 0) });
    }
  }
  return {
    manpower,
    manpowerByContractor: Array.from(grouped.values()).sort((a, b) =>
      a.contractor.localeCompare(b.contractor) || a.category.localeCompare(b.category) || a.gender.localeCompare(b.gender)),
  };
}

export function combinedShiftManpowerReviewTotals(
  legacyRows: Array<{ name: string; count: number }>,
  newRows: Array<{ workerName: string }>,
) {
  const names = new Set(
    [...legacyRows.map((row) => row.name), ...newRows.map((row) => row.workerName)]
      .map((name) => String(name || "").trim().toUpperCase())
      .filter(Boolean),
  );
  const legacyItems = legacyRows.reduce((total, row) => total + Number(row.count || 0), 0);
  return {
    workers: names.size,
    legacyItems,
    newItems: newRows.length,
    items: legacyItems + newRows.length,
  };
}

export function duplicateLabourNames(blocks: LabourBlockInput[]) {
  const counts = new Map<string, number>();
  for (const worker of blocks.flatMap(block => block.workers ?? [])) {
    const name = String(worker.name ?? "").trim().replace(/\s+/g, " ").toLocaleUpperCase("en");
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return Array.from(counts).filter(([, count]) => count > 1).map(([name]) => name);
}
