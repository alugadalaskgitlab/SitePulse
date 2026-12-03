import { and, eq, isNull, sql } from "drizzle-orm";
import { plantMaterials, stockBalances, stockLedger } from "../shared/schema";
import {
  calculateStockLedgerNet,
  roundStockQuantity,
  stockUnitForMaterial,
} from "../shared/stockUnits";

export type StockBalanceKey = {
  materialId: number;
  partyId: number | null;
};

export type LedgerBackedStockBalance = {
  id: number | null;
  balance: number;
  uom: string;
  bulkDensity: number | null;
  storedBalance: number | null;
  storedUom: string | null;
};

function keyOrder(a: StockBalanceKey, b: StockBalanceKey) {
  return a.materialId - b.materialId
    || (a.partyId ?? -1) - (b.partyId ?? -1);
}

function uniqueSortedKeys(keys: StockBalanceKey[]) {
  const unique = new Map<string, StockBalanceKey>();
  for (const key of keys) unique.set(`${key.materialId}:${key.partyId ?? "common"}`, key);
  return [...unique.values()].sort(keyOrder);
}

function partyCondition(partyId: number | null) {
  return partyId == null ? isNull(stockBalances.partyId) : eq(stockBalances.partyId, partyId);
}

function ledgerPartyCondition(partyId: number | null) {
  return partyId == null ? isNull(stockLedger.partyId) : eq(stockLedger.partyId, partyId);
}

export async function lockStockBalanceKeys(tx: any, keys: StockBalanceKey[]) {
  for (const key of uniqueSortedKeys(keys)) {
    if (!Number.isInteger(key.materialId) || key.materialId <= 0 ||
        (key.partyId != null && (!Number.isInteger(key.partyId) || key.partyId <= 0))) {
      throw new Error("Invalid material or party while locking a stock balance.");
    }
    // The second integer is 0 for plant-common stock; persisted party ids are positive.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${key.materialId}, ${key.partyId ?? 0})`);
  }
}

export async function readStockBalanceFromLedger(
  tx: any,
  key: StockBalanceKey,
  incomingUom?: string | null,
  options: { lock?: boolean } = {},
): Promise<LedgerBackedStockBalance> {
  if (options.lock !== false) await lockStockBalanceKeys(tx, [key]);
  const [material] = await tx.select({
    id: plantMaterials.id,
    name: plantMaterials.name,
    defaultUom: plantMaterials.defaultUom,
    conversionToUom: plantMaterials.conversionToUom,
    bulkDensity: plantMaterials.bulkDensity,
  }).from(plantMaterials).where(eq(plantMaterials.id, key.materialId)).limit(1);
  if (!material) throw new Error(`Plant material #${key.materialId} not found while reading stock.`);

  const balanceQuery = tx.select().from(stockBalances).where(and(
    eq(stockBalances.materialId, key.materialId),
    partyCondition(key.partyId),
  )).orderBy(stockBalances.id);
  const balances = await (options.lock === false ? balanceQuery : balanceQuery.for("update"));
  if (balances.length > 1) {
    throw new Error(`Material #${key.materialId} / party ${key.partyId ?? "common"} has multiple stored balance rows.`);
  }
  const entries = await tx.select({
    transactionType: stockLedger.transactionType,
    quantityIn: stockLedger.quantityIn,
    quantityOut: stockLedger.quantityOut,
    uom: stockLedger.uom,
  }).from(stockLedger).where(and(
    eq(stockLedger.materialId, key.materialId),
    ledgerPartyCondition(key.partyId),
  ));
  const existing = balances[0];
  const fallbackUom = existing?.uom ?? entries.find(entry => entry.uom)?.uom ?? incomingUom ?? null;
  const stockUom = stockUnitForMaterial(material, fallbackUom);
  const balance = calculateStockLedgerNet({
    id: Number(material.id),
    name: String(material.name),
    defaultUom: material.defaultUom ?? null,
    conversionToUom: material.conversionToUom ?? null,
    bulkDensity: material.bulkDensity ?? null,
  }, entries, stockUom);

  return {
    id: existing ? Number(existing.id) : null,
    balance,
    uom: stockUom,
    bulkDensity: Number(material.bulkDensity) || null,
    storedBalance: existing ? Number(existing.balance) : null,
    storedUom: existing?.uom ?? null,
  };
}

export async function syncStockBalancesFromLedger(
  tx: any,
  keys: StockBalanceKey[],
): Promise<{ updated: number; created: number }> {
  const ordered = uniqueSortedKeys(keys);
  await lockStockBalanceKeys(tx, ordered);
  let updated = 0;
  let created = 0;

  for (const key of ordered) {
    const value = await readStockBalanceFromLedger(tx, key);
    if (value.id != null) {
      if (value.storedBalance === value.balance && value.storedUom === value.uom) continue;
      await tx.update(stockBalances).set({
        balance: roundStockQuantity(value.balance),
        uom: value.uom,
        lastUpdated: new Date(),
      }).where(eq(stockBalances.id, value.id));
      updated++;
    } else if (Math.abs(value.balance) >= 0.000001) {
      await tx.insert(stockBalances).values({
        materialId: key.materialId,
        partyId: key.partyId,
        balance: roundStockQuantity(value.balance),
        uom: value.uom,
        lastUpdated: new Date(),
      });
      created++;
    }
  }
  return { updated, created };
}
