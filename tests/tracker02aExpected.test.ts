import { describe, expect, it } from "vitest";
import { calculateVolumeAtDepth } from "../shared/tank-calibration";
import { expectedTankStock, tankStockAtDip, type TankMovement } from "../shared/tankBookStock";

const chart = { shape: "horizontal_cylinder" as const, diameterCm: 250, lengthCm: 1060, deadStockDepthCm: 20 };
const settings = { bitumenDensityKgPerL: 1.02, tankConfig: JSON.stringify({ bitumen1: chart, ldo1: chart }) };
const base = {
  kind: "bitumen" as const, tank: 1 as const, settings, plantName: "Plant A", defaultPlantName: "Plant A",
  readings: [{ id: 1, plantName: "Plant A", tankNumber: 1, date: "2026-11-28", time: "08:00", depthCm: 70, volumeLiters: 11926 }],
  asOf: "2026-11-28T12:00:00", movements: [] as TankMovement[],
};
const move = (extra: Partial<TankMovement>): TankMovement => ({
  id: "receipt:1", kind: "bitumen", tankNumber: 1, plantName: "Plant A", date: "2026-11-28", time: "09:00",
  transactionType: "receipt", quantityIn: 5, quantityOut: 0, uom: "MT", ...extra,
});
describe("TRACKER-02A expected stock", () => {
  it.each([[34, 4245], [70, 11926], [125, 26016], [183, 40815], [250, 52033]])("matches manufacturer dip %s cm", (cm, litres) => {
    expect(Math.round(calculateVolumeAtDepth(chart, cm))).toBe(litres);
  });
  it("inverts the manufacturer chart, not a straight litres-per-cm approximation", () => {
    const exact = calculateVolumeAtDepth(chart, 70);
    const state = expectedTankStock({ ...base, movements: [move({ quantityIn: (11926 - exact) * 1.02 / 1000 })] });
    // A real received quantity is non-negative: use a baseline at a lower dip instead.
    const at = expectedTankStock({ ...base, readings: [{ ...base.readings[0], depthCm: 34 }],
      movements: [move({ quantityIn: (11926 - calculateVolumeAtDepth(chart, 34)) * 1.02 / 1000 })] });
    expect(at.expectedDip).toBeCloseTo(70, 2);
    expect(state.expected).toBeNull(); // invalid negative receipt is never accepted
  });
  it("anchors at the measured dip and adds only later receipts, decants and norm dispatch use", () => {
    const movements = [move({}), move({ id: "dispatch:2", time: "10:00", transactionType: "dispatch", quantityIn: 0, quantityOut: 1 }),
      move({ id: "old", time: "07:59", quantityIn: 999 }), move({ id: "other", tankNumber: 2, quantityIn: 999 }),
      move({ id: "assignment", transactionType: "tank_assignment", quantityIn: 999 }),
      move({ id: "correction", transactionType: "adjustment", quantityIn: 999 })];
    const snapshot = JSON.stringify(movements);
    const state = expectedTankStock({ ...base, movements });
    expect(state.expected).toBeCloseTo(calculateVolumeAtDepth(chart, 70) * 1.02 / 1000 + 4, 9);
    expect(tankStockAtDip(settings, "bitumen", 1, state.expectedDip!)).toBeCloseTo(state.expected!, 9);
    expect(state).toMatchObject({ received: 5, used: 1, dipDue: true });
    expect(JSON.stringify(movements)).toBe(snapshot);
    const decanted = expectedTankStock({ ...base, movements: [move({ transactionType: "packed_stock_decant" })] });
    expect(decanted.expected).toBeCloseTo(calculateVolumeAtDepth(chart, 70) * 1.02 / 1000 + 5, 9);
  });
  it("keeps LDO in litres and deduplicates movement identities", () => {
    const decant = move({ kind: "ldo", uom: "L", transactionType: "packed_stock_decant", quantityIn: 1200 });
    const result = expectedTankStock({ ...base, kind: "ldo", movements: [decant, decant] });
    expect(result.expected).toBe(11926 + 1200);
    expect(result.received).toBe(1200);
  });
  it("fails explicitly for missing timestamps or movement history instead of using ledger totals", () => {
    expect(expectedTankStock({ ...base, movements: [move({ time: null })] })).toMatchObject({ expected: null, reason: "Movement time unavailable", dipDue: true });
    expect(expectedTankStock({ ...base, movements: undefined }).reason).toBe("Movement history unavailable");
    expect(expectedTankStock({ ...base, readings: [] }).reason).toBe("No saved dip");
  });
  it("requires calibration, never substitutes linear calibration for a configured shape", () => {
    expect(expectedTankStock({ ...base, settings: {} }).reason).toBe("Calibration needed");
    expect(expectedTankStock({ ...base, settings: { ...settings, bitumenTank1LitresPerCm: 999 } }).expectedDip).toBeCloseTo(70, 8);
    const linear = expectedTankStock({ ...base, settings: { bitumenDensityKgPerL: 1, bitumenTank1LitresPerCm: 100 } });
    expect(linear.expected).toBe(7); expect(linear.expectedDip).toBe(70);
  });
});
