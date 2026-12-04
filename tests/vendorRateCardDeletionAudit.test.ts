import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => {
  const state = {
    rows: [
      { id: 101, vendorName: "AUDIT VENDOR", vendorId: 1, category: "material", itemKey: "MAT_SAND_MT", itemLabel: "SAND", unit: "MT", rate: 100, notes: null },
      { id: 102, vendorName: "AUDIT VENDOR", vendorId: 1, category: "equipment", itemKey: "EQ_ROLLER_DAY", itemLabel: "ROLLER", unit: "DAY", rate: 500, notes: null },
    ],
    auditRows: [] as any[],
  };

  const selectQuery = () => {
    const query: any = {
      from: () => query,
      where: () => query,
      for: () => query,
      then: (resolve: any, reject: any) => Promise.resolve([...state.rows]).then(resolve, reject),
    };
    return query;
  };

  const executor: any = {
    select: vi.fn(() => selectQuery()),
    delete: vi.fn(() => {
      const query: any = {
        where: () => query,
        returning: () => {
          const deleted = [...state.rows];
          state.rows = [];
          return Promise.resolve(deleted);
        },
      };
      return query;
    }),
    insert: vi.fn(() => ({
      values: (entry: any) => ({
        returning: () => {
          const row = { ...entry, id: state.auditRows.length + 1, createdAt: new Date() };
          state.auditRows.push(row);
          return Promise.resolve([row]);
        },
      }),
    })),
  };
  executor.transaction = vi.fn((callback: (tx: any) => Promise<unknown>) => callback(executor));

  return { state, executor };
});

vi.mock("../server/db", () => ({ db: fixture.executor }));

describe("vendor rate-card deletion audit", () => {
  beforeEach(() => {
    fixture.state.rows = [
      { id: 101, vendorName: "AUDIT VENDOR", vendorId: 1, category: "material", itemKey: "MAT_SAND_MT", itemLabel: "SAND", unit: "MT", rate: 100, notes: null },
      { id: 102, vendorName: "AUDIT VENDOR", vendorId: 1, category: "equipment", itemKey: "EQ_ROLLER_DAY", itemLabel: "ROLLER", unit: "DAY", rate: 500, notes: null },
    ];
    fixture.state.auditRows = [];
    vi.clearAllMocks();
  });

  it("deletes selected cards together and records one actor/time audit entry per card", async () => {
    const { DatabaseStorage } = await import("../server/storage");
    const actor = { userId: 51, userName: "Synthetic User", userRole: "Owner" };
    const deleted = await new DatabaseStorage().deleteVendorRateCards([101, 102], actor);

    expect(deleted.map(card => card.id)).toEqual([101, 102]);
    expect(fixture.state.rows).toEqual([]);
    expect(fixture.executor.transaction).toHaveBeenCalledTimes(1);
    expect(fixture.state.auditRows).toHaveLength(2);
    expect(fixture.state.auditRows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        module: "vendor_rate_cards", transactionId: 101, action: "delete",
        userId: 51, userName: "Synthetic User", userRole: "Owner",
        oldValues: expect.objectContaining({ itemLabel: "SAND", rate: 100 }),
        newValues: null,
      }),
      expect.objectContaining({
        module: "vendor_rate_cards", transactionId: 102, action: "delete",
        userId: 51, userName: "Synthetic User", userRole: "Owner",
        oldValues: expect.objectContaining({ itemLabel: "ROLLER", rate: 500 }),
        newValues: null,
      }),
    ]));
    expect(fixture.state.auditRows.every(row => row.createdAt instanceof Date)).toBe(true);
  });
});
