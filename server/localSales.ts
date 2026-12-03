import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "./db";
import {
  appSettings, auditLogs, materialReceipts, mixTemplateComponents, mixTemplates, parties,
  plantLocalSaleBorrowingEvents, plantLocalSaleBorrowingReplacements, plantLocalSaleBorrowings,
  plantLocalSalePayments, plantLocalSales, plantMaterials, plantMoneyHeldMovements,
  sites, stockLedger, truckDispatches,
} from "../shared/schema";
import { lockStockBalanceKeys, readStockBalanceFromLedger, syncStockBalancesFromLedger } from "./stockLedgerBalance";
import { tankPositionBalance } from "@shared/packedStock";
import { convertStockQuantity } from "@shared/stockUnits";
import { localSaleFinancialYear, localSalePaymentBalance, localSaleTotals, localSaleAggregateShares, localSaleMixTotal, type LocalSaleAggregateShare } from "@shared/localSales";

export type LocalSaleActor = { userId: number; name: string };
export type LocalSaleInput = {
  date: string;
  time: string;
  buyerName: string;
  buyerPhone?: string | null;
  placeWork?: string | null;
  buyerGstin?: string | null;
  truckNumber: string;
  driverName?: string | null;
  mixTemplateId: number;
  bitumenPercent: number;
  loadWeight: number;
  bitumenTankNumber: 1 | 2;
  ldoTankNumber: 1 | 2;
  ratePerMt: number;
  gstBill: boolean;
  gstPercent: number;
  remarks?: string | null;
  borrowFromPartyByMaterial?: Record<number, number>;
  aggregateShares?: LocalSaleAggregateShare[] | null;
};

type PlannedMaterial = {
  materialId: number;
  materialName: string;
  quantity: number;
  uom: string;
  tankNumber: number | null;
  density: number | null;
  percent: number | null;
  ldoNorm?: number;
};

export class LocalSaleStockShortageError extends Error {
  payload: {
    needsConfirmation: true;
    shortages: Array<{
      materialId: number;
      materialName: string;
      quantity: number;
      available: number;
      shortfall: number;
      uom: string;
      tankNumber: number | null;
      candidates: Array<{ partyId: number; partyName: string; available: number }>;
    }>;
  };
  constructor(shortages: LocalSaleStockShortageError["payload"]["shortages"]) {
    super("HLC stock is short for this local sale.");
    this.name = "LocalSaleStockShortageError";
    this.payload = { needsConfirmation: true, shortages };
  }
}

function money(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function positive(value: unknown, field: string): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${field} must be greater than zero.`);
  return number;
}

async function hlcPartyId(tx: any): Promise<number> {
  const [setting] = await tx.select({ value: appSettings.value }).from(appSettings)
    .where(eq(appSettings.key, "own_company_party_id")).limit(1);
  if (setting?.value && Number.isInteger(Number(setting.value)) && Number(setting.value) > 0) {
    const [party] = await tx.select({ id: parties.id, name: parties.name, isActive: parties.isActive })
      .from(parties).where(eq(parties.id, Number(setting.value))).limit(1);
    if (party && party.isActive !== 0) return party.id;
    throw new Error("Select the active HIGH LANE CONSTRUCTIONS party in Admin Settings before recording a local sale.");
  }
  const matching = await tx.select({ id: parties.id, isActive: parties.isActive }).from(parties)
    .where(sql`UPPER(TRIM(${parties.name})) = 'HIGH LANE CONSTRUCTIONS'`).orderBy(parties.id);
  const active = matching.filter((row: any) => row.isActive !== 0);
  if (active.length === 1) return active[0].id;
  throw new Error("Select the HIGH LANE CONSTRUCTIONS party in Admin Settings before recording a local sale.");
}

type SalePlanInput = Pick<LocalSaleInput, "mixTemplateId" | "bitumenPercent" | "loadWeight" | "bitumenTankNumber" | "ldoTankNumber" | "aggregateShares">;

async function salePlan(tx: any, input: SalePlanInput, validateTotal = true) {
  const [template] = await tx.select().from(mixTemplates).where(eq(mixTemplates.id, input.mixTemplateId)).limit(1);
  if (!template || template.isActive === 0) throw new Error("Choose an active mix template.");
  const components = await tx.select().from(mixTemplateComponents)
    .where(eq(mixTemplateComponents.templateId, template.id)).orderBy(asc(mixTemplateComponents.id));
  const materialIds = [...new Set(components.map((row: any) => row.materialId))];
  const materials = materialIds.length
    ? await tx.select().from(plantMaterials).where(inArray(plantMaterials.id, materialIds))
    : [];
  const materialById = new Map(materials.map((row: any) => [row.id, row]));
  const defaults = localSaleAggregateShares(components, input.bitumenPercent);
  const aggregateShares = input.aggregateShares ?? defaults;
  const ids = new Set(aggregateShares.map(row => row.materialId));
  if (ids.size !== aggregateShares.length || ids.size !== defaults.length ||
    defaults.some(row => !ids.has(row.materialId)) ||
    aggregateShares.some(row => !Number.isFinite(row.percent) || row.percent < 0 || row.percent > 100)) {
    throw new Error("Check the aggregate percentages.");
  }
  const mixTotal = localSaleMixTotal(input.bitumenPercent, aggregateShares);
  if (validateTotal && !mixTotal.valid) throw new Error("Mix must total 100%.");
  const rows: PlannedMaterial[] = [];
  const bitumen = (await tx.select().from(plantMaterials)
    .where(sql`UPPER(${plantMaterials.name}) LIKE '%BITUMEN%'`).orderBy(plantMaterials.id).limit(1))[0];
  const ldo = (await tx.select().from(plantMaterials)
    .where(sql`UPPER(TRIM(${plantMaterials.name})) = 'LDO'`).orderBy(plantMaterials.id).limit(1))[0];
  if (bitumen || input.bitumenPercent > 0) {
    if (!bitumen) throw new Error("Bitumen is not configured in Material Master.");
    rows.push({
      materialId: bitumen.id, materialName: bitumen.name,
      quantity: input.loadWeight * input.bitumenPercent / 100, uom: "MT",
      tankNumber: input.bitumenTankNumber, density: Number(bitumen.bulkDensity) || null,
      percent: input.bitumenPercent,
    });
  }
  const ldoNorm = Number(template.ldoNorm) || 0;
  if (ldo || ldoNorm > 0) {
    if (!ldo) throw new Error("LDO is not configured in Material Master.");
    rows.push({
      materialId: ldo.id, materialName: ldo.name,
      quantity: input.loadWeight * ldoNorm, uom: "Liters",
      tankNumber: input.ldoTankNumber, density: Number(ldo.bulkDensity) || null,
      percent: null, ldoNorm,
    });
  }
  for (let index = 0; index < components.length; index++) {
    const component = components[index];
    const material = materialById.get(component.materialId) as any;
    if (!material) throw new Error("A template material is missing.");
    const materialWeight = components.filter((row: any) => row.materialId === component.materialId)
      .reduce((sum: number, row: any) => sum + Math.max(0, Number(row.percent) || 0), 0);
    const materialCount = components.filter((row: any) => row.materialId === component.materialId).length;
    const percent = aggregateShares.find(row => row.materialId === component.materialId)!.percent *
      (materialWeight > 0 ? Math.max(0, Number(component.percent) || 0) / materialWeight : 1 / materialCount);
    const moisture = Math.max(0, Math.min(Number(component.moistureContent) || 0, 30));
    const wastage = Math.max(0, Math.min(Number(component.wastageFactor) || 0, 20));
    const quantity = input.loadWeight * percent / 100
      * (1 + wastage / 100) / (1 - moisture / 100);
    rows.push({
      materialId: material.id, materialName: material.name, quantity, uom: "MT",
      tankNumber: null, density: Number(material.bulkDensity) || null,
      percent,
    });
  }
  const combined = new Map<number, PlannedMaterial>();
  for (const row of rows) {
    const current = combined.get(row.materialId);
    if (current) {
      current.quantity += row.quantity;
      if (current.percent !== null && row.percent !== null) current.percent += row.percent;
    }
    else combined.set(row.materialId, { ...row });
  }
  const ordered = [...combined.values()].sort((a, b) => Number(a.ldoNorm !== undefined) - Number(b.ldoNorm !== undefined));
  return { template, rows: ordered, aggregateShares, mixTotal };
}

// Read-only equivalent of the existing edit reversal: net postings are available again on edit.
export async function previewLocalSale(input: SalePlanInput & { saleId?: number }) {
  return db.transaction(async tx => {
    const hlcId = await hlcPartyId(tx);
    let oldRows: any[] = [];
    if (input.saleId) {
      const [sale] = await tx.select().from(plantLocalSales).where(eq(plantLocalSales.id, input.saleId)).limit(1);
      if (!sale || sale.isCancelled) throw new Error("Local sale not found or cancelled.");
      oldRows = await tx.select().from(stockLedger).where(and(
        eq(stockLedger.referenceId, sale.dispatchId!),
        eq(stockLedger.partyId, hlcId),
        or(eq(stockLedger.transactionType, "dispatch"), eq(stockLedger.transactionType, "adjustment")),
        sql`${stockLedger.notes} LIKE ${`Local sale ${sale.saleNo}%`}`,
      ));
    }
    const plan = await salePlan(tx, input, false);
    const rows = await Promise.all(plan.rows.map(async item => {
      const released = oldRows.filter(row => row.materialId === item.materialId &&
        (item.tankNumber === null || row.stockPosition === `tank_${item.tankNumber}` ||
          (!row.stockPosition && row.tankNumber === item.tankNumber)))
        .reduce((sum, row) => sum + convertStockQuantity(
          Number(row.quantityOut || 0) - Number(row.quantityIn || 0), row.uom, item.uom, item.density,
        ), 0);
      const available = await sourceAvailable(tx, hlcId, item, true, released);
      return { ...item, available, shortfall: Math.max(0, item.quantity - available) };
    }));
    return { rows, aggregateShares: plan.aggregateShares, mixTotal: plan.mixTotal };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

async function sourceAvailable(tx: any, partyId: number, item: PlannedMaterial, readOnly = false, released = 0): Promise<number> {
  const balance = await readStockBalanceFromLedger(tx, { materialId: item.materialId, partyId }, item.uom, { lock: !readOnly });
  let canonical = balance.balance;
  if (item.tankNumber === 1 || item.tankNumber === 2) {
    const position = item.tankNumber === 1 ? "tank_1" : "tank_2";
    const entries = await tx.select({
      quantityIn: stockLedger.quantityIn,
      quantityOut: stockLedger.quantityOut,
      uom: stockLedger.uom,
      stockPosition: stockLedger.stockPosition,
      tankNumber: stockLedger.tankNumber,
    }).from(stockLedger).where(and(
      eq(stockLedger.materialId, item.materialId),
      eq(stockLedger.partyId, partyId),
      or(
        eq(stockLedger.stockPosition, position),
        and(isNull(stockLedger.stockPosition), eq(stockLedger.tankNumber, item.tankNumber)),
      ),
    )).orderBy(asc(stockLedger.id));
    canonical = tankPositionBalance({
      entries, tankNumber: item.tankNumber, stockUom: balance.uom, bulkDensity: item.density,
    });
  }
  return Math.max(0, convertStockQuantity(canonical, balance.uom, item.uom, item.density) + released);
}

async function allocationForPlan(
  tx: any,
  plan: PlannedMaterial[],
  hlcId: number,
  borrowFromPartyByMaterial?: Record<number, number>,
) {
  const partyRows = await tx.select({ id: parties.id, name: parties.name, isActive: parties.isActive })
    .from(parties).orderBy(asc(parties.id));
  const eligible = partyRows.filter((party: any) => party.id !== hlcId && party.isActive !== 0);
  const shortageRows: LocalSaleStockShortageError["payload"]["shortages"] = [];
  const allocations: Array<{ item: PlannedMaterial; hlcQuantity: number; donorPartyId: number | null; donorQuantity: number }> = [];
  const lockKeys = plan.map(item => ({ materialId: item.materialId, partyId: hlcId }));
  for (const item of plan) {
    const selectedId = Number(borrowFromPartyByMaterial?.[item.materialId] || 0) || null;
    if (selectedId) lockKeys.push({ materialId: item.materialId, partyId: selectedId });
  }
  await lockStockBalanceKeys(tx, lockKeys);

  for (const item of plan) {
    const hlcAvailable = await sourceAvailable(tx, hlcId, item);
    const hlcQuantity = Math.min(item.quantity, hlcAvailable);
    const shortfall = Math.max(0, item.quantity - hlcQuantity);
    if (shortfall <= 0.000001) {
      allocations.push({ item, hlcQuantity: item.quantity, donorPartyId: null, donorQuantity: 0 });
      continue;
    }
    const candidateRows: Array<{ partyId: number; partyName: string; available: number }> = [];
    for (const party of eligible) {
      const available = await sourceAvailable(tx, party.id, item);
      if (available + 0.000001 >= shortfall) {
        candidateRows.push({ partyId: party.id, partyName: party.name, available });
      }
    }
    const selectedId = Number(borrowFromPartyByMaterial?.[item.materialId] || 0) || null;
    if (!candidateRows.length) {
      const tank = item.tankNumber ? `Tank ${item.tankNumber}` : "stock";
      throw new Error(`Not enough ${item.materialName} in ${tank}: short ${shortfall.toFixed(3)} ${item.uom}.`);
    }
    if (!selectedId) {
      shortageRows.push({
        materialId: item.materialId, materialName: item.materialName,
        quantity: item.quantity, available: hlcAvailable, shortfall, uom: item.uom,
        tankNumber: item.tankNumber, candidates: candidateRows,
      });
      continue;
    }
    const selected = candidateRows.find(candidate => candidate.partyId === selectedId);
    if (!selected) {
      throw new Error(`The selected party does not have ${shortfall.toFixed(3)} ${item.uom} of ${item.materialName} available.`);
    }
    allocations.push({ item, hlcQuantity, donorPartyId: selectedId, donorQuantity: shortfall });
  }
  if (shortageRows.length) throw new LocalSaleStockShortageError(shortageRows);
  return allocations;
}

async function newSaleNumber(tx: any, date: string): Promise<string> {
  const financialYear = localSaleFinancialYear(date);
  const prefix = `LS/${financialYear}/`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`plant-local-sales:${financialYear}`}))`);
  const rows = await tx.select({ saleNo: plantLocalSales.saleNo }).from(plantLocalSales)
    .where(sql`${plantLocalSales.saleNo} LIKE ${`${prefix}%`}`);
  const largest = rows.reduce((value: number, row: any) => {
    const suffix = Number(String(row.saleNo).slice(prefix.length));
    return Number.isInteger(suffix) ? Math.max(value, suffix) : value;
  }, 0);
  return `${prefix}${String(largest + 1).padStart(4, "0")}`;
}

async function insertSaleLedgerRow(
  tx: any,
  data: {
    date: string; partyId: number; material: PlannedMaterial; quantity: number;
    dispatchId: number; notes: string; transactionType: "dispatch" | "adjustment";
  },
) {
  if (data.quantity <= 0.000001) return;
  const before = await readStockBalanceFromLedger(tx, { materialId: data.material.materialId, partyId: data.partyId }, data.material.uom);
  const canonicalOut = convertStockQuantity(data.quantity, data.material.uom, before.uom, data.material.density);
  await tx.insert(stockLedger).values({
    date: data.date, partyId: data.partyId, materialId: data.material.materialId,
    transactionType: data.transactionType, referenceId: data.dispatchId,
    quantityOut: data.quantity, quantityIn: 0,
    balanceAfter: before.balance - canonicalOut, uom: data.material.uom,
    notes: data.notes, tankNumber: data.material.tankNumber,
    stockPosition: data.material.tankNumber === 1 ? "tank_1" : data.material.tankNumber === 2 ? "tank_2" : null,
  });
}

export async function createLocalSale(input: LocalSaleInput, actor: LocalSaleActor) {
  const totals = localSaleTotals(input.loadWeight, input.ratePerMt, input.gstBill, input.gstPercent);
  return db.transaction(async tx => {
    const hlcId = await hlcPartyId(tx);
    const { template, rows, aggregateShares } = await salePlan(tx, input);
    const allocations = await allocationForPlan(tx, rows, hlcId, input.borrowFromPartyByMaterial);
    const saleNo = await newSaleNumber(tx, input.date);
    const [sale] = await tx.insert(plantLocalSales).values({
      saleNo, date: input.date, time: input.time,
      buyerName: input.buyerName.trim().toUpperCase(),
      buyerPhone: input.buyerPhone?.trim() || null,
      placeWork: input.placeWork?.trim() || null,
      buyerGstin: input.buyerGstin?.trim().toUpperCase() || null,
      truckNumber: input.truckNumber.trim().toUpperCase(),
      driverName: input.driverName?.trim().toUpperCase() || null,
      mixTemplateId: template.id, mixName: template.name,
      bitumenPercent: input.bitumenPercent, loadWeight: input.loadWeight,
      aggregateShares: JSON.stringify(aggregateShares),
      bitumenTankNumber: input.bitumenTankNumber, ldoTankNumber: input.ldoTankNumber,
      ratePerMt: input.ratePerMt, amount: totals.amount,
      gstBill: input.gstBill, gstPercent: input.gstBill ? input.gstPercent : null,
      gstAmount: totals.gstAmount, totalAmount: totals.totalAmount,
      remarks: input.remarks?.trim() || null,
      createdByUserId: actor.userId || null, createdByName: actor.name,
    }).returning();

    const bitumen = rows.find(row => /BITUMEN/i.test(row.materialName));
    const ldo = rows.find(row => row.materialName.trim().toUpperCase() === "LDO");
    const aggregateRows = rows.filter(row => row !== bitumen && row !== ldo);
    const theoreticalAggregates = Object.fromEntries(aggregateRows.map(row => [row.materialId, row.quantity]));
    const theoreticalBitumenQty = bitumen?.quantity ?? 0;
    const theoreticalLdoQty = ldo?.quantity ?? 0;
    const [dispatch] = await tx.insert(truckDispatches).values({
      date: input.date, time: input.time, partyId: hlcId, mixTemplateId: template.id,
      truckNumber: input.truckNumber.trim().toUpperCase(), loadWeight: input.loadWeight,
      deliveryLocation: input.placeWork?.trim()?.toUpperCase() || "LOCAL SALE",
      theoreticalBitumenPercent: input.bitumenPercent,
      theoreticalBitumenQty, theoreticalLdoQty,
      theoreticalAggregates: JSON.stringify(theoreticalAggregates),
      actualBitumenPercent: input.bitumenPercent, actualBitumenQty: theoreticalBitumenQty,
      actualLdoQty: theoreticalLdoQty,
      bitumenTankNumber: input.bitumenTankNumber, ldoTankNumber: input.ldoTankNumber,
      stockDeducted: 1, notes: `Local sale ${saleNo}`,
      driverName: input.driverName?.trim().toUpperCase() || null,
      ownerName: "LOCAL BUYER",
    }).returning();

    const stockKeys = new Map<string, { materialId: number; partyId: number }>();
    for (const allocation of allocations) {
      const { item, hlcQuantity, donorPartyId, donorQuantity } = allocation;
      if (hlcQuantity > 0.000001) {
        await insertSaleLedgerRow(tx, {
          date: input.date, partyId: hlcId, material: item, quantity: hlcQuantity,
          dispatchId: dispatch.id, notes: `Local sale ${saleNo} · ${template.name}`,
          transactionType: "dispatch",
        });
        stockKeys.set(`${item.materialId}:${hlcId}`, { materialId: item.materialId, partyId: hlcId });
      } else if (donorPartyId) {
        const balance = await readStockBalanceFromLedger(tx, { materialId: item.materialId, partyId: hlcId }, item.uom);
        await tx.insert(stockLedger).values({
          date: input.date, partyId: hlcId, materialId: item.materialId,
          transactionType: "dispatch", referenceId: dispatch.id, quantityOut: 0, quantityIn: 0,
          balanceAfter: balance.balance, uom: item.uom, notes: `Local sale ${saleNo} · ${template.name}`,
          tankNumber: item.tankNumber,
          stockPosition: item.tankNumber === 1 ? "tank_1" : item.tankNumber === 2 ? "tank_2" : null,
        });
      }
      if (donorPartyId && donorQuantity > 0.000001) {
        await insertSaleLedgerRow(tx, {
          date: input.date, partyId: donorPartyId, material: item, quantity: donorQuantity,
          dispatchId: dispatch.id, notes: `Local sale ${saleNo} · borrowed by HLC`,
          transactionType: "dispatch",
        });
        stockKeys.set(`${item.materialId}:${donorPartyId}`, { materialId: item.materialId, partyId: donorPartyId });
        const [borrowing] = await tx.insert(plantLocalSaleBorrowings).values({
          saleId: sale.id, dispatchId: dispatch.id, partyId: donorPartyId,
          materialId: item.materialId, quantity: donorQuantity, uom: item.uom,
          tankNumber: item.tankNumber, status: "pending",
          borrowedByUserId: actor.userId || null, borrowedByName: actor.name,
          borrowedAt: new Date(),
        }).returning();
        await tx.insert(plantLocalSaleBorrowingEvents).values({
          borrowingId: borrowing.id, action: "borrowed", actorUserId: actor.userId || null,
          actorName: actor.name, quantity: donorQuantity, uom: item.uom,
          note: `${saleNo}${item.tankNumber ? ` · Tank ${item.tankNumber}` : ""}`,
        });
      }
    }
    await tx.update(plantLocalSales).set({ dispatchId: dispatch.id }).where(eq(plantLocalSales.id, sale.id));
    if (stockKeys.size) await syncStockBalancesFromLedger(tx, [...stockKeys.values()]);
    return { ...sale, dispatchId: dispatch.id, dispatch, paymentSummary: localSalePaymentBalance(totals.totalAmount, []) };
  });
}

export async function listLocalSales(filters: { dateFrom?: string; dateTo?: string; buyer?: string } = {}) {
  const conditions = [];
  if (filters.dateFrom) conditions.push(gte(plantLocalSales.date, filters.dateFrom));
  if (filters.dateTo) conditions.push(lte(plantLocalSales.date, filters.dateTo));
  if (filters.buyer?.trim()) conditions.push(ilike(plantLocalSales.buyerName, `%${filters.buyer.trim()}%`));
  const sales = await db.select().from(plantLocalSales)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(plantLocalSales.date), desc(plantLocalSales.id));
  if (!sales.length) return [];
  const ids = sales.map(sale => sale.id);
  const payments = await db.select().from(plantLocalSalePayments)
    .where(inArray(plantLocalSalePayments.saleId, ids))
    .orderBy(asc(plantLocalSalePayments.date), asc(plantLocalSalePayments.id));
  const borrowings = await db.select({
    borrowing: plantLocalSaleBorrowings,
    materialName: plantMaterials.name,
    partyName: parties.name,
  }).from(plantLocalSaleBorrowings)
    .innerJoin(plantMaterials, eq(plantMaterials.id, plantLocalSaleBorrowings.materialId))
    .innerJoin(parties, eq(parties.id, plantLocalSaleBorrowings.partyId))
    .where(inArray(plantLocalSaleBorrowings.saleId, ids));
  return sales.map(sale => {
    const salePayments = payments.filter(payment => payment.saleId === sale.id);
    const activePayments = salePayments.filter(payment => !payment.isCancelled);
    const paymentSummary = localSalePaymentBalance(Number(sale.totalAmount), activePayments.map(payment => Number(payment.amount)));
    return {
      ...sale, payments: salePayments, paymentSummary,
      borrowings: borrowings.filter(row => row.borrowing.saleId === sale.id).map(row => ({
        ...row.borrowing, materialName: row.materialName, partyName: row.partyName,
      })),
    };
  });
}

async function appendLocalSaleReversal(tx: any, sale: any, actor: LocalSaleActor, reason: string) {
  if (!sale.dispatchId) return [];
  const prefix = `Local sale ${sale.saleNo}`;
  const rows = await tx.select().from(stockLedger).where(and(
    eq(stockLedger.referenceId, sale.dispatchId),
    or(eq(stockLedger.transactionType, "dispatch"), eq(stockLedger.transactionType, "adjustment")),
    sql`${stockLedger.notes} LIKE ${`${prefix}%`}`,
    sql`${stockLedger.notes} NOT LIKE ${`${prefix} reversal%`}`,
  )).orderBy(asc(stockLedger.id));
  const keys = new Map<string, { materialId: number; partyId: number | null }>();
  for (const row of rows) {
    const quantityIn = Number(row.quantityIn) || 0;
    const quantityOut = Number(row.quantityOut) || 0;
    if (quantityIn <= 0 && quantityOut <= 0) continue;
    const reversalNote = `${prefix} reversal of ledger ${row.id}`;
    const [alreadyReversed] = await tx.select({ id: stockLedger.id }).from(stockLedger).where(and(
      eq(stockLedger.referenceId, sale.dispatchId),
      eq(stockLedger.transactionType, "adjustment"),
      sql`${stockLedger.notes} LIKE ${`${reversalNote}%`}`,
    )).limit(1);
    if (alreadyReversed) continue;
    const [material] = await tx.select({
      name: plantMaterials.name, bulkDensity: plantMaterials.bulkDensity,
      defaultUom: plantMaterials.defaultUom, conversionToUom: plantMaterials.conversionToUom,
    }).from(plantMaterials).where(eq(plantMaterials.id, row.materialId)).limit(1);
    if (!material) throw new Error(`Material #${row.materialId} was not found while cancelling this sale.`);
    const before = await readStockBalanceFromLedger(tx, { materialId: row.materialId, partyId: row.partyId }, row.uom);
    const density = Number(material.bulkDensity) || null;
    const canonicalDelta = convertStockQuantity(quantityOut - quantityIn, row.uom, before.uom, density);
    await tx.insert(stockLedger).values({
      date: sale.date, partyId: row.partyId, materialId: row.materialId,
      transactionType: "adjustment", referenceId: sale.dispatchId,
      quantityIn: quantityOut, quantityOut: quantityIn,
      balanceAfter: before.balance + canonicalDelta, uom: row.uom,
      notes: `${reversalNote} · ${reason}`,
      tankNumber: row.tankNumber, stockPosition: row.stockPosition,
    });
    keys.set(`${row.materialId}:${row.partyId ?? "common"}`, { materialId: row.materialId, partyId: row.partyId ?? null });
  }
  return [...keys.values()];
}

export async function updateLocalSale(id: number, input: LocalSaleInput & { reason?: string }, actor: LocalSaleActor) {
  return db.transaction(async tx => {
    const [sale] = await tx.select().from(plantLocalSales).where(eq(plantLocalSales.id, id)).for("update");
    if (!sale || sale.isCancelled) throw new Error("Local sale not found or cancelled.");
    input = { ...input, aggregateShares: input.aggregateShares === undefined && sale.aggregateShares
      ? JSON.parse(sale.aggregateShares) : input.aggregateShares };
    const plan = await salePlan(tx, input);
    const previous = sale.aggregateShares ? JSON.parse(sale.aggregateShares) as LocalSaleAggregateShare[]
      : (await salePlan(tx, { ...input, mixTemplateId: sale.mixTemplateId, bitumenPercent: Number(sale.bitumenPercent), aggregateShares: null }, false)).aggregateShares;
    const sharesChanged = previous.length !== plan.aggregateShares.length ||
      plan.aggregateShares.some(row => Math.abs((previous.find(old => old.materialId === row.materialId)?.percent ?? -1) - row.percent) > 0.00000001);
    const stockChanged = sale.date !== input.date || sale.time !== input.time ||
      sale.mixTemplateId !== input.mixTemplateId || Number(sale.loadWeight) !== input.loadWeight ||
      Number(sale.bitumenPercent) !== input.bitumenPercent ||
      sale.bitumenTankNumber !== input.bitumenTankNumber || sale.ldoTankNumber !== input.ldoTankNumber || sharesChanged;
    const reasonRequired = sale.mixTemplateId !== input.mixTemplateId ||
      Number(sale.loadWeight) !== input.loadWeight || Number(sale.bitumenPercent) !== input.bitumenPercent ||
      sale.bitumenTankNumber !== input.bitumenTankNumber || sale.ldoTankNumber !== input.ldoTankNumber || sharesChanged;
    if (reasonRequired && !input.reason?.trim()) throw new Error("A reason is required when quantity, mix, percentages or tank changes.");
    if (stockChanged) {
      const settled = await tx.select({ id: plantLocalSaleBorrowings.id }).from(plantLocalSaleBorrowings)
        .where(and(
          eq(plantLocalSaleBorrowings.saleId, id),
          or(sql`${plantLocalSaleBorrowings.status} <> 'pending'`, sql`${plantLocalSaleBorrowings.cancelledAt} IS NOT NULL`),
        ));
      const replacements = settled.length ? await tx.select({ borrowingId: plantLocalSaleBorrowingReplacements.borrowingId })
        .from(plantLocalSaleBorrowingReplacements)
        .where(inArray(plantLocalSaleBorrowingReplacements.borrowingId, settled.map(row => row.id))) : [];
      if (settled.length || replacements.length) throw new Error("Borrowing already settled — undo it first.");
      const reverseKeys = await appendLocalSaleReversal(tx, sale, actor, input.reason?.trim() || "Sale date or time updated");
      const hlcId = await hlcPartyId(tx);
       const { template, rows } = plan;
      const allocations = await allocationForPlan(tx, rows, hlcId, input.borrowFromPartyByMaterial);
      const aggregates = rows.filter(row => !/BITUMEN|^LDO$/i.test(row.materialName));
      const [updatedDispatch] = await tx.update(truckDispatches).set({
        date: input.date, time: input.time, mixTemplateId: template.id, partyId: hlcId,
        truckNumber: input.truckNumber.trim().toUpperCase(), loadWeight: input.loadWeight,
        deliveryLocation: input.placeWork?.trim()?.toUpperCase() || "LOCAL SALE",
        theoreticalBitumenPercent: input.bitumenPercent,
        theoreticalBitumenQty: rows.find(row => /BITUMEN/i.test(row.materialName))?.quantity ?? 0,
        theoreticalLdoQty: rows.find(row => row.materialName.trim().toUpperCase() === "LDO")?.quantity ?? 0,
        theoreticalAggregates: JSON.stringify(Object.fromEntries(aggregates.map(row => [row.materialId, row.quantity]))),
        actualBitumenPercent: input.bitumenPercent,
        actualBitumenQty: rows.find(row => /BITUMEN/i.test(row.materialName))?.quantity ?? 0,
        actualLdoQty: rows.find(row => row.materialName.trim().toUpperCase() === "LDO")?.quantity ?? 0,
        bitumenTankNumber: input.bitumenTankNumber, ldoTankNumber: input.ldoTankNumber,
        driverName: input.driverName?.trim().toUpperCase() || null,
      }).where(eq(truckDispatches.id, sale.dispatchId!)).returning();
      const stockKeys = new Map(reverseKeys.map(key => [`${key.materialId}:${key.partyId}`, key]));
      for (const allocation of allocations) {
        const { item, hlcQuantity, donorPartyId, donorQuantity } = allocation;
        if (hlcQuantity > 0.000001) {
          await insertSaleLedgerRow(tx, { date: input.date, partyId: hlcId, material: item, quantity: hlcQuantity,
            dispatchId: sale.dispatchId!, notes: `Local sale ${sale.saleNo} edit · ${template.name}`, transactionType: "adjustment" });
          stockKeys.set(`${item.materialId}:${hlcId}`, { materialId: item.materialId, partyId: hlcId });
        }
        if (donorPartyId && donorQuantity > 0.000001) {
          await insertSaleLedgerRow(tx, { date: input.date, partyId: donorPartyId, material: item, quantity: donorQuantity,
            dispatchId: sale.dispatchId!, notes: `Local sale ${sale.saleNo} edit · borrowed by HLC`, transactionType: "adjustment" });
          stockKeys.set(`${item.materialId}:${donorPartyId}`, { materialId: item.materialId, partyId: donorPartyId });
          const [existing] = await tx.select().from(plantLocalSaleBorrowings).where(and(
            eq(plantLocalSaleBorrowings.saleId, sale.id), eq(plantLocalSaleBorrowings.materialId, item.materialId),
          )).limit(1);
          if (existing) {
            await tx.update(plantLocalSaleBorrowings).set({
              partyId: donorPartyId, quantity: donorQuantity, uom: item.uom, tankNumber: item.tankNumber,
              status: "pending", borrowedByUserId: actor.userId || null, borrowedByName: actor.name,
              borrowedAt: new Date(), decisionByUserId: null, decisionByName: null, decisionAt: null,
              decisionNote: null, cancelledByUserId: null, cancelledByName: null, cancelledAt: null, cancellationReason: null,
            }).where(eq(plantLocalSaleBorrowings.id, existing.id));
            await tx.insert(plantLocalSaleBorrowingEvents).values({
              borrowingId: existing.id, action: "borrowed", actorUserId: actor.userId || null,
              actorName: actor.name, quantity: donorQuantity, uom: item.uom, note: "Updated on sale edit",
            });
          } else {
            const [borrowing] = await tx.insert(plantLocalSaleBorrowings).values({
              saleId: sale.id, dispatchId: sale.dispatchId!, partyId: donorPartyId,
              materialId: item.materialId, quantity: donorQuantity, uom: item.uom, tankNumber: item.tankNumber,
              status: "pending", borrowedByUserId: actor.userId || null, borrowedByName: actor.name, borrowedAt: new Date(),
            }).returning();
            await tx.insert(plantLocalSaleBorrowingEvents).values({
              borrowingId: borrowing.id, action: "borrowed", actorUserId: actor.userId || null,
              actorName: actor.name, quantity: donorQuantity, uom: item.uom, note: "Created on sale edit",
            });
          }
        }
      }
      const allBorrowings = await tx.select().from(plantLocalSaleBorrowings).where(eq(plantLocalSaleBorrowings.saleId, sale.id));
      for (const borrowing of allBorrowings) {
        const retained = allocations.some(row => row.item.materialId === borrowing.materialId && row.donorPartyId);
        if (!retained && borrowing.status === "pending" && !borrowing.cancelledAt) {
          const at = new Date();
          await tx.update(plantLocalSaleBorrowings).set({
            status: "cancelled", cancelledByUserId: actor.userId || null, cancelledByName: actor.name,
            cancelledAt: at, cancellationReason: "No stock shortfall after sale edit",
          }).where(eq(plantLocalSaleBorrowings.id, borrowing.id));
          await tx.insert(plantLocalSaleBorrowingEvents).values({
            borrowingId: borrowing.id, action: "cancelled", actorUserId: actor.userId || null,
            actorName: actor.name, quantity: borrowing.quantity, uom: borrowing.uom,
            note: "No stock shortfall after sale edit",
          });
        }
      }
      await syncStockBalancesFromLedger(tx, [...stockKeys.values()]);
      const totals = localSaleTotals(input.loadWeight, input.ratePerMt, input.gstBill, input.gstPercent);
      const [updated] = await tx.update(plantLocalSales).set({
        date: input.date, time: input.time, buyerName: input.buyerName.trim().toUpperCase(),
        buyerPhone: input.buyerPhone?.trim() || null, placeWork: input.placeWork?.trim() || null,
        buyerGstin: input.buyerGstin?.trim().toUpperCase() || null,
        truckNumber: input.truckNumber.trim().toUpperCase(), driverName: input.driverName?.trim().toUpperCase() || null,
        mixTemplateId: template.id, mixName: template.name, bitumenPercent: input.bitumenPercent,
        aggregateShares: JSON.stringify(plan.aggregateShares),
        loadWeight: input.loadWeight, bitumenTankNumber: input.bitumenTankNumber, ldoTankNumber: input.ldoTankNumber,
        ratePerMt: input.ratePerMt, amount: totals.amount, gstBill: input.gstBill,
        gstPercent: input.gstBill ? input.gstPercent : null, gstAmount: totals.gstAmount,
        totalAmount: totals.totalAmount, remarks: input.remarks?.trim() || null,
        updatedByUserId: actor.userId || null, updatedByName: actor.name, updatedAt: new Date(),
      }).where(eq(plantLocalSales.id, sale.id)).returning();
      await tx.insert(auditLogs).values({
        module: "local_sale", transactionId: sale.id, action: "edit",
        userId: actor.userId || null, userName: actor.name, reason: input.reason?.trim() || null,
        oldValues: sale, newValues: updated,
      });
      return { ...updated, dispatch: updatedDispatch };
    }
    const totals = localSaleTotals(input.loadWeight, input.ratePerMt, input.gstBill, input.gstPercent);
    const [updated] = await tx.update(plantLocalSales).set({
      buyerName: input.buyerName.trim().toUpperCase(), buyerPhone: input.buyerPhone?.trim() || null,
      aggregateShares: JSON.stringify(plan.aggregateShares),
      placeWork: input.placeWork?.trim() || null, buyerGstin: input.buyerGstin?.trim().toUpperCase() || null,
      truckNumber: input.truckNumber.trim().toUpperCase(), driverName: input.driverName?.trim().toUpperCase() || null,
      ratePerMt: input.ratePerMt, amount: totals.amount, gstBill: input.gstBill,
      gstPercent: input.gstBill ? input.gstPercent : null, gstAmount: totals.gstAmount,
      totalAmount: totals.totalAmount, remarks: input.remarks?.trim() || null,
      updatedByUserId: actor.userId || null, updatedByName: actor.name, updatedAt: new Date(),
    }).where(eq(plantLocalSales.id, sale.id)).returning();
    await tx.update(truckDispatches).set({
      truckNumber: input.truckNumber.trim().toUpperCase(),
      deliveryLocation: input.placeWork?.trim()?.toUpperCase() || "LOCAL SALE",
      driverName: input.driverName?.trim().toUpperCase() || null,
    }).where(eq(truckDispatches.id, sale.dispatchId!));
    return updated;
  });
}

export async function cancelLocalSale(id: number, reason: string, actor: LocalSaleActor) {
  return db.transaction(async tx => {
    const [sale] = await tx.select().from(plantLocalSales).where(eq(plantLocalSales.id, id)).for("update");
    if (!sale || sale.isCancelled) return null;
    const borrowings = await tx.select().from(plantLocalSaleBorrowings).where(eq(plantLocalSaleBorrowings.saleId, id));
    for (const borrowing of borrowings) {
      const [replacement] = await tx.select({ id: plantLocalSaleBorrowingReplacements.id })
        .from(plantLocalSaleBorrowingReplacements)
        .where(eq(plantLocalSaleBorrowingReplacements.borrowingId, borrowing.id)).limit(1);
      if (borrowing.status === "approved" || replacement) {
        throw new Error("Borrowing already settled — undo it first.");
      }
    }
    const keys = await appendLocalSaleReversal(tx, sale, actor, reason);
    const at = new Date();
    for (const borrowing of borrowings) {
      if (borrowing.status === "cancelled" || borrowing.cancelledAt) continue;
      await tx.update(plantLocalSaleBorrowings).set({
        status: "cancelled", cancelledByUserId: actor.userId || null, cancelledByName: actor.name,
        cancelledAt: at, cancellationReason: reason,
      }).where(eq(plantLocalSaleBorrowings.id, borrowing.id));
      await tx.insert(plantLocalSaleBorrowingEvents).values({
        borrowingId: borrowing.id, action: "cancelled", actorUserId: actor.userId || null,
        actorName: actor.name, quantity: borrowing.quantity, uom: borrowing.uom, note: reason,
      });
    }
    if (keys.length) await syncStockBalancesFromLedger(tx, keys);
    const [updated] = await tx.update(plantLocalSales).set({
      isCancelled: true, cancelledByUserId: actor.userId || null, cancelledByName: actor.name,
      cancelledAt: at, cancellationReason: reason,
    }).where(eq(plantLocalSales.id, id)).returning();
    await tx.insert(auditLogs).values({
      module: "local_sale", transactionId: id, action: "cancel",
      userId: actor.userId || null, userName: actor.name, reason, oldValues: sale, newValues: updated,
    });
    return updated;
  });
}

export async function recordLocalSalePayment(
  saleId: number,
  input: { date: string; amount: number; mode: string; receivedBy: string; referenceNo?: string | null; photoUrl?: string | null },
  actor: LocalSaleActor,
) {
  positive(input.amount, "Payment amount");
  return db.transaction(async tx => {
    const [sale] = await tx.select().from(plantLocalSales).where(eq(plantLocalSales.id, saleId)).for("update");
    if (!sale || sale.isCancelled) throw new Error("Local sale not found or cancelled.");
    const [payment] = await tx.insert(plantLocalSalePayments).values({
      saleId, date: input.date, amount: money(input.amount), mode: input.mode,
      receivedBy: input.receivedBy, referenceNo: input.referenceNo?.trim() || null,
      photoUrl: input.photoUrl?.trim() || null, enteredByUserId: actor.userId || null, enteredByName: actor.name,
    }).returning();
    return payment;
  });
}

export async function cancelLocalSalePayment(id: number, reason: string, actor: LocalSaleActor) {
  const [payment] = await db.select().from(plantLocalSalePayments).where(eq(plantLocalSalePayments.id, id)).limit(1);
  if (!payment || payment.isCancelled) return null;
  const [updated] = await db.update(plantLocalSalePayments).set({
    isCancelled: true, cancelledByUserId: actor.userId || null, cancelledByName: actor.name,
    cancelledAt: new Date(), cancellationReason: reason,
  }).where(eq(plantLocalSalePayments.id, id)).returning();
  return updated;
}

export async function listLocalSaleBorrowings(partyId?: number) {
  const rows = await db.select({
    borrowing: plantLocalSaleBorrowings, saleNo: plantLocalSales.saleNo, materialName: plantMaterials.name,
    partyName: parties.name,
  }).from(plantLocalSaleBorrowings)
    .innerJoin(plantLocalSales, eq(plantLocalSales.id, plantLocalSaleBorrowings.saleId))
    .innerJoin(plantMaterials, eq(plantMaterials.id, plantLocalSaleBorrowings.materialId))
    .innerJoin(parties, eq(parties.id, plantLocalSaleBorrowings.partyId))
    .where(partyId ? eq(plantLocalSaleBorrowings.partyId, partyId) : undefined)
    .orderBy(desc(plantLocalSaleBorrowings.borrowedAt), desc(plantLocalSaleBorrowings.id));
  if (!rows.length) return [];
  const ids = rows.map(row => row.borrowing.id);
  const [events, replacements] = await Promise.all([
    db.select().from(plantLocalSaleBorrowingEvents).where(inArray(plantLocalSaleBorrowingEvents.borrowingId, ids)).orderBy(asc(plantLocalSaleBorrowingEvents.createdAt)),
    db.select().from(plantLocalSaleBorrowingReplacements).where(inArray(plantLocalSaleBorrowingReplacements.borrowingId, ids)),
  ]);
  return rows.map(row => {
    const totalReplaced = replacements.filter(item => item.borrowingId === row.borrowing.id)
      .reduce((sum, item) => sum + Number(item.quantity), 0);
    return {
      ...row.borrowing, saleNo: row.saleNo, materialName: row.materialName, partyName: row.partyName,
      replaced: money(totalReplaced), owed: Math.max(0, Number(row.borrowing.quantity) - totalReplaced),
      events: events.filter(event => event.borrowingId === row.borrowing.id),
    };
  });
}

export async function decideLocalSaleBorrowing(
  id: number, decision: "approved" | "party_will_replace", note: string | undefined, actor: LocalSaleActor,
) {
  return db.transaction(async tx => {
    const [borrowing] = await tx.select().from(plantLocalSaleBorrowings).where(eq(plantLocalSaleBorrowings.id, id)).for("update");
    if (!borrowing || borrowing.status === "cancelled") return null;
    const at = new Date();
    const [updated] = await tx.update(plantLocalSaleBorrowings).set({
      status: decision, decisionByUserId: actor.userId || null, decisionByName: actor.name,
      decisionAt: at, decisionNote: note?.trim() || null,
    }).where(eq(plantLocalSaleBorrowings.id, id)).returning();
    await tx.insert(plantLocalSaleBorrowingEvents).values({
      borrowingId: id, action: decision, actorUserId: actor.userId || null, actorName: actor.name,
      quantity: borrowing.quantity, uom: borrowing.uom, note: note?.trim() || null,
    });
    return updated;
  });
}

export async function markLocalSaleBorrowingReplacement(
  id: number, receiptId: number, quantity: number, actor: LocalSaleActor,
) {
  positive(quantity, "Replacement quantity");
  return db.transaction(async tx => {
    const [borrowing] = await tx.select().from(plantLocalSaleBorrowings).where(eq(plantLocalSaleBorrowings.id, id)).for("update");
    if (!borrowing || borrowing.status === "cancelled") throw new Error("Local-sale borrowing is not active.");
    const [receipt] = await tx.select().from(materialReceipts).where(eq(materialReceipts.id, receiptId)).limit(1);
    if (!receipt || receipt.isCancelled || Number(receipt.partyId) !== borrowing.partyId || receipt.materialId !== borrowing.materialId) {
      throw new Error("Choose a receipt for the same party and material.");
    }
    const replacements = await tx.select().from(plantLocalSaleBorrowingReplacements)
      .where(eq(plantLocalSaleBorrowingReplacements.borrowingId, id));
    const already = replacements.reduce((sum, row) => sum + Number(row.quantity), 0);
    if (already + quantity > Number(borrowing.quantity) + 0.000001) throw new Error("Replacement cannot exceed the quantity owed.");
    const [replacement] = await tx.insert(plantLocalSaleBorrowingReplacements).values({
      borrowingId: id, receiptId, quantity, uom: borrowing.uom,
      markedByUserId: actor.userId || null, markedByName: actor.name,
    }).returning();
    await tx.insert(plantLocalSaleBorrowingEvents).values({
      borrowingId: id, action: "replaced", actorUserId: actor.userId || null, actorName: actor.name,
      quantity, uom: borrowing.uom, relatedReceiptId: receiptId,
    });
    return replacement;
  });
}

export async function cancelLocalSaleBorrowing(id: number, reason: string, actor: LocalSaleActor) {
  return db.transaction(async tx => {
    const [borrowing] = await tx.select().from(plantLocalSaleBorrowings).where(eq(plantLocalSaleBorrowings.id, id)).for("update");
    if (!borrowing || borrowing.status === "cancelled") return null;
    const at = new Date();
    const [updated] = await tx.update(plantLocalSaleBorrowings).set({
      status: "cancelled", cancelledByUserId: actor.userId || null, cancelledByName: actor.name,
      cancelledAt: at, cancellationReason: reason,
    }).where(eq(plantLocalSaleBorrowings.id, id)).returning();
    await tx.insert(plantLocalSaleBorrowingEvents).values({
      borrowingId: id, action: "cancelled", actorUserId: actor.userId || null, actorName: actor.name,
      quantity: borrowing.quantity, uom: borrowing.uom, note: reason,
    });
    return updated;
  });
}

export async function createMoneyHeldMovement(
  input: { type: "spent_site" | "handover"; holder: "babu" | "sunil"; date: string; amount: number;
    purpose?: string | null; siteId?: number | null; siteName?: string | null; mode?: string | null; handedTo?: "sunil" | "hlc_bank" | null;
    billPhotoUrl?: string | null },
  actor: LocalSaleActor,
) {
  positive(input.amount, "Amount");
  if (input.type === "spent_site" && !input.purpose?.trim()) throw new Error("Enter what the money was spent on.");
  if (input.type === "handover" && !input.handedTo) throw new Error("Choose who received the handover.");
  if (input.type === "handover" && !input.mode) throw new Error("Choose the handover mode.");
  if (input.type === "handover" && input.holder === "sunil" && input.handedTo === "sunil") {
    throw new Error("Choose a different handover recipient.");
  }
  return db.transaction(async tx => {
    let siteName: string | null = null;
    if (input.siteId) {
      const [site] = await tx.select({ name: sites.name }).from(sites).where(eq(sites.id, input.siteId)).limit(1);
      if (!site) throw new Error("Choose a valid site.");
      siteName = site.name;
    } else if (input.type === "spent_site") {
      siteName = input.siteName === "Plant" ? "Plant" : null;
    }
    const status = input.type === "handover" && input.handedTo === "sunil" ? "waiting" : "posted";
    const [row] = await tx.insert(plantMoneyHeldMovements).values({
      movementType: input.type, holder: input.holder, date: input.date, amount: money(input.amount),
      purpose: input.purpose?.trim() || null, siteId: input.siteId || null, siteName,
      mode: input.mode || null, handedTo: input.handedTo || null, status,
      billPhotoUrl: input.billPhotoUrl?.trim() || null,
      isCancelled: false,
      enteredByUserId: actor.userId || null, enteredByName: actor.name,
    }).returning();
    return row;
  });
}

export async function confirmMoneyHandover(id: number, actor: LocalSaleActor) {
  return db.transaction(async tx => {
    const [row] = await tx.select().from(plantMoneyHeldMovements).where(eq(plantMoneyHeldMovements.id, id)).for("update");
    if (!row || row.isCancelled || row.movementType !== "handover" || row.handedTo !== "sunil" || row.status !== "waiting") {
      throw new Error("This handover is not waiting for confirmation.");
    }
    const [updated] = await tx.update(plantMoneyHeldMovements).set({
      status: "received", receivedByUserId: actor.userId || null, receivedByName: actor.name, receivedAt: new Date(),
    }).where(eq(plantMoneyHeldMovements.id, id)).returning();
    return updated;
  });
}

export async function getMoneyHeldPendingConfirmations() {
  const rows = await db.select().from(plantMoneyHeldMovements).where(and(
    eq(plantMoneyHeldMovements.movementType, "handover"),
    eq(plantMoneyHeldMovements.handedTo, "sunil"),
    eq(plantMoneyHeldMovements.status, "waiting"),
    eq(plantMoneyHeldMovements.isCancelled, false),
  )).orderBy(asc(plantMoneyHeldMovements.date), asc(plantMoneyHeldMovements.id));
  return rows;
}

export async function cancelMoneyHeldMovement(id: number, reason: string, actor: LocalSaleActor) {
  const [row] = await db.update(plantMoneyHeldMovements).set({
    isCancelled: true, cancelledByUserId: actor.userId || null, cancelledByName: actor.name,
    cancelledAt: new Date(), cancellationReason: reason,
  }).where(and(eq(plantMoneyHeldMovements.id, id), eq(plantMoneyHeldMovements.isCancelled, false))).returning();
  return row ?? null;
}

export async function getMoneyHeldStatement(holder?: "babu" | "sunil") {
  const [payments, movements, sales] = await Promise.all([
    db.select().from(plantLocalSalePayments),
    db.select().from(plantMoneyHeldMovements),
    db.select({ id: plantLocalSales.id, saleNo: plantLocalSales.saleNo, buyerName: plantLocalSales.buyerName })
      .from(plantLocalSales),
  ]);
  const saleById = new Map(sales.map(sale => [sale.id, sale]));
  const result = (["babu", "sunil"] as const)
    .filter(account => !holder || holder === account)
    .map(account => {
      const holderName = account === "babu" ? "K V Babu" : "Sunil kumar";
      const rows: Array<{
        date: string; sortAt: number; details: string; in: number; out: number;
        enteredByName: string; enteredAt: Date | null; id: string;
        sourceType?: "payment" | "movement"; sourceId?: number; movementType?: string; movementStatus?: string;
        isCancelled?: boolean; cancellationReason?: string | null;
      }> = [];
      for (const payment of payments) {
        const matches = account === "babu"
          ? payment.receivedBy === "Babu — K V Babu"
          : payment.receivedBy === "Sunil kumar";
        if (!matches) continue;
        const sale = saleById.get(payment.saleId);
        if (payment.isCancelled) {
          rows.push({
            date: payment.date, sortAt: new Date(payment.cancelledAt ?? payment.date).getTime(),
            details: `Sale ${sale?.saleNo ?? payment.saleId} payment cancelled · entered by ${payment.enteredByName} · ${payment.cancellationReason || ""}`,
            in: 0, out: 0, enteredByName: payment.cancelledByName || "User",
            enteredAt: payment.cancelledAt, id: `payment:${payment.id}`, sourceType: "payment", sourceId: payment.id,
            isCancelled: true, cancellationReason: payment.cancellationReason,
          });
          continue;
        }
        rows.push({
          date: payment.date, sortAt: new Date(payment.enteredAt ?? payment.date).getTime(),
          details: `Sale ${sale?.saleNo ?? payment.saleId} · ${sale?.buyerName ?? "Buyer"} payment · ${payment.mode}`,
          in: Number(payment.amount), out: 0, enteredByName: payment.enteredByName,
          enteredAt: payment.enteredAt, id: `payment:${payment.id}`, sourceType: "payment", sourceId: payment.id,
        });
      }
      for (const movement of movements) {
        if (movement.holder === account && movement.isCancelled) {
          rows.push({
            date: movement.date, sortAt: new Date(movement.cancelledAt ?? movement.date).getTime(),
            details: `${movement.movementType === "spent_site" ? "Site spending" : "Handover"} cancelled · entered by ${movement.enteredByName} · ${movement.cancellationReason || ""}`,
            in: 0, out: 0, enteredByName: movement.cancelledByName || "User",
            enteredAt: movement.cancelledAt, id: `movement:${movement.id}`, sourceType: "movement", sourceId: movement.id,
            movementType: movement.movementType, movementStatus: movement.status, isCancelled: true,
            cancellationReason: movement.cancellationReason,
          });
          continue;
        }
        if (movement.holder === account && movement.movementType === "spent_site") {
          rows.push({
            date: movement.date, sortAt: new Date(movement.enteredAt ?? movement.date).getTime(),
            details: `Spent at site · ${movement.purpose}${movement.siteName ? ` · ${movement.siteName}` : ""}`,
            in: 0, out: Number(movement.amount), enteredByName: movement.enteredByName,
            enteredAt: movement.enteredAt, id: `movement:${movement.id}`, sourceType: "movement", sourceId: movement.id,
            movementType: movement.movementType, movementStatus: movement.status,
          });
        }
        if (movement.holder === account && movement.movementType === "handover") {
          rows.push({
            date: movement.date, sortAt: new Date(movement.enteredAt ?? movement.date).getTime(),
            details: `Handed over · ${movement.handedTo === "sunil" ? "Sunil kumar" : "HLC bank account"} · ${movement.mode}${movement.status === "waiting" ? " · Waiting for Sunil kumar to confirm" : ""}`,
            in: 0, out: Number(movement.amount), enteredByName: movement.enteredByName,
            enteredAt: movement.enteredAt, id: `movement:${movement.id}`, sourceType: "movement", sourceId: movement.id,
            movementType: movement.movementType, movementStatus: movement.status,
          });
        }
        if (account === "sunil" && movement.movementType === "handover" && movement.handedTo === "sunil" && movement.status === "received" && !movement.isCancelled) {
          rows.push({
            date: movement.date, sortAt: new Date(movement.receivedAt ?? movement.date).getTime(),
            details: `Received from ${movement.holder === "babu" ? "K V Babu" : "Sunil kumar"} · ${movement.mode}`,
            in: Number(movement.amount), out: 0, enteredByName: movement.receivedByName || "User",
            enteredAt: movement.receivedAt, id: `handover-in:${movement.id}`, sourceType: "movement", sourceId: movement.id,
            movementType: movement.movementType, movementStatus: movement.status,
          });
        }
      }
      rows.sort((a, b) => a.date.localeCompare(b.date) || a.sortAt - b.sortAt || a.id.localeCompare(b.id));
      let balance = 0;
      const statement = rows.map(row => {
        balance = money(balance + row.in - row.out);
        return { ...row, balance };
      });
      return {
        holder: account, holderName, rows: statement,
        totalIn: money(statement.reduce((sum, row) => sum + row.in, 0)),
        totalOut: money(statement.reduce((sum, row) => sum + row.out, 0)),
        balance: money(balance),
      };
    });
  return result;
}

export async function localSaleReceiptData(saleId: number) {
  const [sale] = await db.select().from(plantLocalSales).where(eq(plantLocalSales.id, saleId)).limit(1);
  if (!sale) return null;
  const [payments, companyGstin] = await Promise.all([
    db.select().from(plantLocalSalePayments).where(and(
      eq(plantLocalSalePayments.saleId, saleId), eq(plantLocalSalePayments.isCancelled, false),
    )).orderBy(asc(plantLocalSalePayments.date), asc(plantLocalSalePayments.id)),
    db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, "company_gstin")).limit(1),
  ]);
  return {
    sale, payments, companyGstin: companyGstin[0]?.value ?? null,
    paymentSummary: localSalePaymentBalance(Number(sale.totalAmount), payments.map(payment => Number(payment.amount))),
  };
}
