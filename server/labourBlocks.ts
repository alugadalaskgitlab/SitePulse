import { and, asc, eq, inArray } from "drizzle-orm";
import { labourBlockWorkers, labourBlocks, sites } from "@shared/schema";
import { normalizeDprSiteName } from "@shared/dprBoqSelection";
import { LABOUR_DAY_MAN_DAYS, type LabourBlockInput, type LabourBlockRecord } from "@shared/labourBlocks";

export type LabourSourceType = "dpr" | "plant_shift_log" | "day_work_log";

export async function resolveLabourSiteId(tx: any, siteName: string) {
  const target = normalizeDprSiteName(siteName);
  if (!target) return null;
  const rows = await tx.select({ id: sites.id, name: sites.name }).from(sites);
  const matches = rows.filter((site: any) => normalizeDprSiteName(site.name) === target);
  return matches.length === 1 ? matches[0].id : null;
}

function cleanUpper(value: unknown, label: string, required = false, max = 240): string | null {
  const text = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (required && !text) throw Object.assign(new Error(`${label} is required.`), { status: 422 });
  if (text.length > max) throw Object.assign(new Error(`${label} must be ${max} characters or fewer.`), { status: 422 });
  return text ? text.toLocaleUpperCase("en") : null;
}

export function validateLabourBlocks(value: unknown): LabourBlockInput[] {
  if (!Array.isArray(value)) throw Object.assign(new Error("Labour blocks must be a list."), { status: 422 });
  return value.map((raw: any) => {
    if (!raw || (raw.kind !== "contractor" && raw.kind !== "individual")) {
      throw Object.assign(new Error("Choose Contractor gang or Individual labour."), { status: 422 });
    }
    const workDone = cleanUpper(raw.workDone, "Work done", true)!;
    const contractorName = raw.kind === "contractor"
      ? cleanUpper(raw.contractorName, "Contractor name", true, 160)
      : null;
    const groupForBilling = raw.kind === "individual" && raw.groupForBilling === true;
    const groupName = groupForBilling ? cleanUpper(raw.groupName, "Group name", true, 160) : null;
    if (!Array.isArray(raw.workers) || raw.workers.length === 0) {
      throw Object.assign(new Error("Add at least one worker to each labour block."), { status: 422 });
    }
    const workers = raw.workers.map((worker: any) => {
      const name = cleanUpper(worker?.name, "Worker name", true, 160)!;
      if (!["M", "F"].includes(worker?.gender)) {
        throw Object.assign(new Error("Choose M or F for each worker."), { status: 422 });
      }
      if (!Object.hasOwn(LABOUR_DAY_MAN_DAYS, worker?.dayType)) {
        throw Object.assign(new Error("Choose a valid day value for each worker."), { status: 422 });
      }
      return { name, gender: worker.gender as "M" | "F", dayType: worker.dayType as keyof typeof LABOUR_DAY_MAN_DAYS };
    });
    const id = raw.id == null ? undefined : Number(raw.id);
    if (id != null && (!Number.isInteger(id) || id <= 0)) {
      throw Object.assign(new Error("Invalid labour block."), { status: 422 });
    }
    return {
      ...(id ? { id } : {}),
      kind: raw.kind,
      contractorName,
      workDone,
      groupForBilling,
      groupName,
      workers,
    };
  });
}

export async function getLabourBlocks(executor: any, sourceType: LabourSourceType, sourceId: number): Promise<LabourBlockRecord[]> {
  const rows = await executor.select().from(labourBlocks)
    .where(and(eq(labourBlocks.sourceType, sourceType), eq(labourBlocks.sourceId, sourceId)))
    .orderBy(asc(labourBlocks.id));
  if (!rows.length) return [];
  const workerRows = await executor.select().from(labourBlockWorkers)
    .where(inArray(labourBlockWorkers.blockId, rows.map((row: any) => row.id)))
    .orderBy(asc(labourBlockWorkers.id));
  const workersByBlock = new Map<number, typeof workerRows>();
  for (const worker of workerRows) {
    const list = workersByBlock.get(worker.blockId) ?? [];
    list.push(worker);
    workersByBlock.set(worker.blockId, list);
  }
  return rows.map((row: any) => ({
    ...row,
    workers: (workersByBlock.get(row.id) ?? []).map(worker => ({
      id: worker.id,
      name: worker.name,
      gender: worker.gender,
      dayType: worker.dayType,
      manDays: worker.manDays,
    })),
  }));
}

export async function saveLabourBlocks(
  tx: any,
  input: {
    sourceType: LabourSourceType;
    sourceId: number;
    workDate: string;
    siteId?: number | null;
    plantName?: string | null;
    blocks: unknown;
    actorUserId: number | null;
    actorName: string;
  },
) {
  const blocks = validateLabourBlocks(input.blocks);
  const existing = await tx.select().from(labourBlocks).where(and(
    eq(labourBlocks.sourceType, input.sourceType),
    eq(labourBlocks.sourceId, input.sourceId),
  ));
  const existingById = new Map<number, any>(existing.map((row: any) => [row.id, row]));
  const retainedIds = new Set<number>();

  for (const block of blocks) {
    const previous = block.id ? existingById.get(block.id) : undefined;
    if (block.id && !previous) {
      throw Object.assign(new Error("A labour block changed. Reload before saving."), { status: 409 });
    }
    const values = {
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      workDate: input.workDate,
      siteId: input.siteId ?? null,
      plantName: input.plantName ?? null,
      kind: block.kind,
      contractorName: block.contractorName ?? null,
      workDone: block.workDone,
      groupForBilling: block.groupForBilling === true,
      groupName: block.groupName ?? null,
    };
    let blockId: number;
    if (previous) {
      blockId = previous.id;
      retainedIds.add(blockId);
      await tx.update(labourBlocks).set({
        ...values, updatedByUserId: input.actorUserId, updatedByName: input.actorName,
        updatedAt: new Date(),
      }).where(eq(labourBlocks.id, blockId));
      await tx.delete(labourBlockWorkers).where(eq(labourBlockWorkers.blockId, blockId));
    } else {
      const [created] = await tx.insert(labourBlocks).values({
        ...values, createdByUserId: input.actorUserId, createdByName: input.actorName,
        createdAt: new Date(), updatedAt: new Date(),
      }).returning({ id: labourBlocks.id });
      blockId = created.id;
      retainedIds.add(blockId);
    }
    await tx.insert(labourBlockWorkers).values(block.workers!.map(worker => ({
      blockId,
      name: worker.name,
      gender: worker.gender,
      dayType: worker.dayType,
      manDays: LABOUR_DAY_MAN_DAYS[worker.dayType],
    })));
  }

  const removedIds = existing.map((row: any) => row.id).filter((id: number) => !retainedIds.has(id));
  if (removedIds.length) await tx.delete(labourBlocks).where(inArray(labourBlocks.id, removedIds));
}

export async function cloneLabourBlocks(
  tx: any,
  sourceType: LabourSourceType,
  sourceId: number,
  targetSourceId: number,
) {
  const original = await getLabourBlocks(tx, sourceType, sourceId);
  const ids = new Map<number, number>();
  for (const block of original) {
    const [created] = await tx.insert(labourBlocks).values({
      sourceType, sourceId: targetSourceId, workDate: block.workDate,
      siteId: block.siteId, plantName: block.plantName, kind: block.kind,
      contractorName: block.contractorName, workDone: block.workDone,
      groupForBilling: block.groupForBilling, groupName: block.groupName,
      createdByUserId: block.createdByUserId, createdByName: block.createdByName,
      createdAt: block.createdAt, updatedByUserId: block.updatedByUserId,
      updatedByName: block.updatedByName, updatedAt: block.updatedAt,
    }).returning({ id: labourBlocks.id });
    ids.set(block.id, created.id);
    if (block.workers.length) await tx.insert(labourBlockWorkers).values(block.workers.map(worker => ({
      blockId: created.id,
      name: worker.name,
      gender: worker.gender,
      dayType: worker.dayType,
      manDays: worker.manDays ?? LABOUR_DAY_MAN_DAYS[worker.dayType],
    })));
  }
  return ids;
}
