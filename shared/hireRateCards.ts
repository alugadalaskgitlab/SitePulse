import type { HireBillingBasis, HireTerms } from "./hireBilling";

export const EQUIPMENT_HIRE_RATE_CARD_CATEGORY = "equipment_hire";
export const NON_MONTHLY_HIRE_BASES = ["daily", "hourly", "trip"] as const;
export type NonMonthlyHireBasis = typeof NON_MONTHLY_HIRE_BASES[number];

export type EquipmentHireRateCard = {
  id: number;
  vendorName: string;
  category: string;
  itemKey: string;
  itemLabel?: string | null;
  unit: string;
  rate: number | string;
  hireBasis?: string | null;
  hireDieselScope?: string | null;
  hireDieselNorm?: number | string | null;
  hireDieselNormUnit?: string | null;
  hireOperatorBata?: number | string | null;
  hireTermsUpdatedBy?: string | null;
  updatedAt?: string | Date | null;
};

export type EquipmentHireRateCardWrite = {
  vendorName: string;
  vendorId?: number | null;
  itemKey: string;
  itemLabel: string;
  unit: string;
  rate: number;
  hireBasis: NonMonthlyHireBasis;
  hireDieselScope: "vendor" | "hlc" | "vendor_hlc_norm";
  hireDieselNorm: number | null;
  hireDieselNormUnit: "km/L" | "L/hr" | null;
  hireOperatorBata: number | null;
};

export function normalizeHireEquipmentType(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

export function hireRateCardItemKey(equipmentType: unknown, basis: NonMonthlyHireBasis): string {
  return `EQ_HIRE_${normalizeHireEquipmentType(equipmentType)}_${basis.toUpperCase()}`;
}

export function usualHireDieselNormUnit(equipmentType: unknown): "km/L" | "L/hr" {
  const type = String(equipmentType ?? "").toLowerCase();
  return /\b(tipper|truck|lorry|car|vehicle|tanker|tractor|pickup|bus|van|jeep)\b/.test(type)
    ? "km/L"
    : "L/hr";
}

export function matchEquipmentHireRateCard(
  cards: readonly EquipmentHireRateCard[],
  vendorName: string,
  equipmentType: string,
  basis?: NonMonthlyHireBasis,
): { card?: EquipmentHireRateCard; matches: EquipmentHireRateCard[]; ambiguous: boolean } {
  const expectedKeys = basis
    ? [hireRateCardItemKey(equipmentType, basis)]
    : NON_MONTHLY_HIRE_BASES.map(candidate => hireRateCardItemKey(equipmentType, candidate));
  const eligible = cards.filter(card =>
    String(card.category).toLowerCase() === EQUIPMENT_HIRE_RATE_CARD_CATEGORY &&
    expectedKeys.includes(String(card.itemKey).trim().toUpperCase()) &&
    (!basis || String(card.hireBasis || "").toLowerCase() === basis)
  );
  const selectedVendor = vendorName.trim().replace(/\s+/g, " ").toUpperCase();
  const exact = eligible.filter(card => String(card.vendorName || "").trim().replace(/\s+/g, " ").toUpperCase() === selectedVendor);
  const candidates = exact.length ? exact : eligible;
  const unique = candidates.filter((card, index) => candidates.findIndex(other => Number(other.id) === Number(card.id)) === index);
  return {
    card: unique.length === 1 ? unique[0] : undefined,
    matches: unique,
    ambiguous: unique.length > 1,
  };
}

export function hireRateCardTerms(card: EquipmentHireRateCard, appliedBy?: string, appliedAt?: Date) {
  const basis = String(card.hireBasis || "").toLowerCase() as HireBillingBasis;
  const scope = String(card.hireDieselScope || "vendor").toLowerCase();
  const normUnit = String(card.hireDieselNormUnit || "").toLowerCase();
  const norm = Number(card.hireDieselNorm);
  const savedTerms: HireTerms & Record<string, unknown> = {
    billingBasis: basis,
    rate: Number(card.rate),
    dieselResponsibility: scope,
    hireStartDate: null,
    hireEndDate: null,
    breakdownDeductionEnabled: false,
    dieselNorm: Number.isFinite(norm) ? norm : null,
    dieselNormUnit: card.hireDieselNormUnit || null,
    dieselNormBasis: normUnit === "km/l" ? "per_km" : "per_hour",
    operatorBata: card.hireOperatorBata == null ? null : Number(card.hireOperatorBata),
    rateCardId: Number(card.id),
    source: "rate_card",
    ...(appliedBy ? { appliedBy } : {}),
    ...(appliedAt ? { appliedAt: appliedAt.toISOString() } : {}),
  };
  return savedTerms;
}

export function applyHireRateCardExpectedDiesel<T extends {
  hoursOrKmRun?: number | null;
  expectedDiesel?: number | null;
  expectedDieselAvailable?: boolean;
}>(activities: readonly T[], terms: Record<string, unknown>): T[] {
  const norm = Number(terms.dieselNorm);
  const unit = String(terms.dieselNormUnit || "").toLowerCase();
  if (!(norm > 0) || !Number.isFinite(norm) || !["km/l", "l/hr"].includes(unit)) return [...activities];
  return activities.map(activity => {
    const run = Number(activity.hoursOrKmRun);
    if (!Number.isFinite(run) || run < 0) return { ...activity, expectedDiesel: null, expectedDieselAvailable: false };
    const expectedDiesel = unit === "km/l" ? run / norm : run * norm;
    return { ...activity, expectedDiesel: Math.round(expectedDiesel * 100) / 100, expectedDieselAvailable: true };
  });
}
