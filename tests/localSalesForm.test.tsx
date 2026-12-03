// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import LocalSales, { LocalSaleMaterials } from "../client/src/pages/LocalSales";

vi.mock("../client/src/lib/auth-context", () => ({
  useAuth: () => ({ featureCan: () => true, user: { isOwner: true } }),
}));
vi.mock("../client/src/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("../client/src/components/AttachmentUploader", () => ({ AttachmentUploader: () => null }));
vi.mock("../client/src/components/AttachmentGallery", () => ({ AttachmentGallery: () => null }));
vi.mock("../client/src/components/HubShell", () => ({ HubShell: ({ children }: any) => <div>{children}</div> }));
vi.mock("../client/src/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: any) => <select value={value} onChange={event => onValueChange(event.target.value)}>{children}</select>,
  SelectTrigger: () => null, SelectValue: () => null,
  SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ children, value }: any) => <option value={value}>{children}</option>,
}));
vi.mock("../client/src/components/ui/dialog", () => {
  const Box = ({ children }: any) => <div>{children}</div>;
  return {
    Dialog: ({ open, children }: any) => open ? <div role="dialog">{children}</div> : null,
    DialogContent: Box, DialogDescription: Box, DialogFooter: Box, DialogHeader: Box, DialogTitle: Box,
  };
});

const preview = {
  rows: [
    { materialId: 1, materialName: "BITUMEN", percent: 4, quantity: 0.2, available: 2, shortfall: 0, uom: "MT" },
    { materialId: 2, materialName: "AGGREGATE", percent: 96, quantity: 4.8, available: 20, shortfall: 0, uom: "MT" },
    { materialId: 3, materialName: "LDO", percent: null, ldoNorm: 6, quantity: 30, available: 5, shortfall: 25, uom: "Liters" },
  ],
  aggregateShares: [{ materialId: 2, percent: 96 }],
  mixTotal: { valid: true, total: 100, aggregatePercent: 96 },
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("LOCAL-SALES-02 form material table", () => {
  it("shows quantities, selected-stock availability, bold shortfall, and percentage/reset controls", () => {
    const onChange = vi.fn(), onReset = vi.fn();
    render(<LocalSaleMaterials preview={preview} shares={null} bitumenPercent="4" pending={false} onChange={onChange} onReset={onReset} />);
    for (const label of ["Material", "% of mix", "Quantity", "HLC has", "Short", "6 L/MT",
      "0.200 MT", "4.800 MT", "30.000 L", "5.000 L", "Mix total: 100.00% (Bitumen 4.00% + Aggregates 96.00%)",
      "Short items will be borrowed when you save."]) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText("25.000 L").tagName).toBe("STRONG");
    fireEvent.change(screen.getByLabelText("AGGREGATE % of mix"), { target: { value: "90" } });
    expect(onChange).toHaveBeenCalledWith(2, "90");
    fireEvent.click(screen.getByText("Reset to template"));
    expect(onReset).toHaveBeenCalledOnce();
  });

  it("marks invalid totals and hides stale quantities while a new preview is pending", () => {
    render(<LocalSaleMaterials preview={preview} shares={[{ materialId: 2, percent: "90" }]}
      bitumenPercent="4" pending onChange={vi.fn()} onReset={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toBe("Mix must total 100%.");
    expect(screen.queryByText("25.000 L")).toBeNull();
    expect(screen.queryByText("Short items will be borrowed when you save.")).toBeNull();
  });

  it("blocks the form for invalid shares, resets to template and opens the existing borrow dialog on save", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/options")) return { ok: true, json: async () => ({
        templates: [{ id: 9, name: "BC", bitumenPercent: 4, ldoNorm: 6 }], gstPercent: 18,
      }) };
      if (url.endsWith("/preview")) {
        const input = JSON.parse(String(init?.body));
        const shares = input.aggregateShares ?? preview.aggregateShares;
        const total = 4 + shares.reduce((sum: number, row: any) => sum + row.percent, 0);
        return { ok: true, json: async () => ({ ...preview, aggregateShares: shares, mixTotal: { total, valid: total === 100 } }) };
      }
      if (init?.method === "POST") return { ok: false, json: async () => ({
        needsConfirmation: true, shortages: [{
          materialId: 3, materialName: "LDO", shortfall: 25, uom: "Liters", tankNumber: 1,
          candidates: [{ partyId: 2, partyName: "Donor", available: 50 }],
        }],
      }) };
      return { ok: true, json: async () => [] };
    });
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(<QueryClientProvider client={client}><LocalSales /></QueryClientProvider>);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/plant/local-sales/options", expect.anything()));
    fireEvent.click(screen.getByRole("button", { name: "New local sale" }));
    const field = (label: string) => screen.getByText(label).parentElement!.querySelector("input,select")!;
    await screen.findByRole("option", { name: "BC" });
    fireEvent.change(field("Buyer name *"), { target: { value: "Buyer" } });
    fireEvent.change(field("Vehicle no. *"), { target: { value: "KA01AB1234" } });
    fireEvent.change(field("Mix *"), { target: { value: "9" } });
    fireEvent.change(field("Load MT *"), { target: { value: "5" } });
    fireEvent.change(field("Rate per MT (₹) *"), { target: { value: "1000" } });
    await screen.findByText("Short items will be borrowed when you save.");
    const save = screen.getByRole("button", { name: "Save local sale" }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("AGGREGATE % of mix"), { target: { value: "90" } });
    expect(save.disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe("Mix must total 100%.");
    fireEvent.click(screen.getByText("Reset to template"));
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await screen.findByText("HLC stock is short");
    const saveCall = fetchMock.mock.calls.find(([url, init]) => url === "/api/plant/local-sales" && init?.method === "POST");
    expect(JSON.parse(String(saveCall?.[1]?.body)).aggregateShares).toEqual(preview.aggregateShares);
    expect(screen.getByRole("button", { name: "Borrow and save" })).toBeTruthy();
    client.clear();
  });
});
