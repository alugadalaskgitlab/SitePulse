// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PlantDaySummary } from "../client/src/components/PlantDaySummary";
import { savedByText } from "../client/src/components/SavedByLine";
import { purchaseReceiptDefaults, purchaseReceiptDate } from "../client/src/lib/purchaseReceiptDefaults";
import { readFileSync, writeFileSync } from "node:fs";

afterEach(cleanup);

describe("FORMS-01 summary and purchase defaults", () => {
  it("shows five short lines with local sales, units, differences, run/idle and labour", () => {
    const { container } = render(<PlantDaySummary loads={4} mt={40} localSales={1} bitumenNorm={2} bitumenActual={1.9}
      ldoNorm={240} ldoActual={250} ldoSource="est." runHours={8} idleHours={1.5}
      labour={5} manDays={3.75} showNormActual />);
    expect(screen.getByTestId("plant-day-summary").querySelectorAll("p")).toHaveLength(5);
    for (const text of ["Production: 4 loads · 40.00 MT (incl. 1 local sale)",
      "Bitumen: norm 2.00 MT · dips 1.90 MT · 0.10 MT less",
      "LDO: norm 240.0 L · actual 250.0 L est. · 10.0 L more",
      "Plant: run 8.00 h · idle 1.50 h", "Labour: 5 · 3.75 man-days"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    if (process.env.FORMS01_PREVIEW === "1") {
      writeFileSync("client/public/__forms01-summary.html", `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>FORMS-01 sample summary</title><link rel="stylesheet" href="/src/index.css?direct"></head><body><main class="mx-auto max-w-6xl p-4 md:p-6"><h1 class="mb-4 text-xl font-semibold">Day summary</h1>${container.innerHTML}<p class="mt-3 text-sm text-muted-foreground">Unsaved test sample — no application records changed.</p></main></body></html>`);
    }
  });

  it.each([
    ["PlantShiftLog", "saveMutation", "goBackToList()"],
    ["PlantHeatingSessions", "saveMutation", "setDialogOpen(false)"],
    ["PlantMaterialReceipts", "createMutation", "setDialogOpen(false)"],
    ["PlantMaterialReceipts", "updateMutation", "setDialogOpen(false)"],
    ["PlantDispatches", "createMutation", "setDialogOpen(false)"],
    ["PlantDispatches", "updateMutation", "setDialogOpen(false)"],
    ["PlantEquipmentUsage", "createMutation", "setDialogOpen(false)"],
    ["PlantEquipmentUsage", "updateMutation", "setDialogOpen(false)"],
    ["LocalSales", "saveMutation", "setFormOpen(false)"],
  ])("%s %s closes only after success, leaving failures editable", (page, mutation, close) => {
    const source = readFileSync(`client/src/pages/${page}.tsx`, "utf8");
    const block = source.slice(source.indexOf(`const ${mutation} = useMutation`));
    const success = block.slice(block.indexOf("onSuccess:"), block.indexOf("onError:"));
    const errorStart = block.indexOf("onError:");
    const failure = block.slice(errorStart, block.indexOf("\n  });", errorStart));
    expect(success).toContain(close);
    expect(success).toContain("toast(");
    expect(source).toContain("invalidateQueries");
    expect(failure).not.toContain(close);
    expect(failure).not.toContain("resetForm()");
  });

  it("preserves the norm/actual visibility gate and never invents missing readings", () => {
    const props = { loads: 0, mt: 0, bitumenNorm: null, bitumenActual: null, ldoNorm: null,
      ldoActual: null, runHours: null, idleHours: 0, labour: 0, manDays: 0 };
    const { rerender } = render(<PlantDaySummary {...props} showNormActual={false} />);
    expect(screen.queryByTestId("summary-bitumen")).toBeNull();
    rerender(<PlantDaySummary {...props} showNormActual ldoSource="not split" />);
    expect(screen.getByTestId("summary-ldo").textContent).toBe("LDO: norm — L · actual — L not split");
  });

  it("uses the exact selected purchase item, bill date, and vehicle rather than the indent date", () => {
    const items = [{ id: 1, materialId: 2, billNo: "BILL-1", billDate: "2026-12-02", vehicleNumber: "KA01A1234" }];
    expect(purchaseReceiptDefaults(items, [], 1, 2)).toEqual({
      invoiceNo: "BILL-1", invoiceDate: "2026-12-02", vehicleNumber: "KA01A1234",
    });
    expect(purchaseReceiptDefaults([{ id: 1, billNo: "BILL-1" }], [
      { indentItemId: 1, transactionType: "purchaser_action", qty: 10, expectedDeliveryDate: "2026-12-01" },
    ], 1, 2)?.invoiceDate).toBe("2026-12-01");
    expect(purchaseReceiptDefaults([{ id: 1 }, { id: 2 }], [], null, 3)).toBeNull();
    expect(purchaseReceiptDefaults([{ id: 1, date: "2025-01-01" }], [], 1, 2)?.invoiceDate).toBe("");
    expect(purchaseReceiptDate("2026-12-02T20:00:00Z")).toBe("2026-12-03");
  });

  it("formats saved actors and system timestamps in India time, with honest legacy gaps", () => {
    expect(savedByText({ savedByName: "Operator", savedAt: "2026-12-01T04:53:00Z" }))
      .toMatch(/Saved by Operator · 01 Dec 2026, 10:23 am/i);
    expect(savedByText({})).toBe("Saved by Not recorded · Time not recorded");
  });
});
