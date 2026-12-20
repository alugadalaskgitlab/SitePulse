// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { readFileSync } from "node:fs";
import { deliveryQuantities, deliveryProgress, DestinationFields, PurchaseIndentDeliveryPanel } from "@/components/purchase-indent-delivery";
import { isBulkPiDeliveryItem } from "@shared/purchaseIndentDelivery";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const renderWithQueryClient = (element: ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rendered = render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
  return {
    ...rendered,
    rerender: (next: ReactElement) => rendered.rerender(<QueryClientProvider client={client}>{next}</QueryClientProvider>),
  };
};
const item = { id: 12, description: "WMM", qty: 1500, uom: "MT", requiredBy: "2026-02-10", purchaseStatus: "ordered", deliveredQty: 600 };
const today = new Date(2026, 1, 20);
describe("PI-01 delivery display", () => {
  it("routes linked bulk regardless of parent role/type while preserving catalog Stores", () => {
    for (const role of ["stores", "purchaser", "pm"]) {
      const bulk = { procurementRoute: "stores", catalogProcurementRoute: "bulk_plant", piType: "stores", role };
      expect(isBulkPiDeliveryItem(bulk)).toBe(true);
      expect(isBulkPiDeliveryItem({ ...bulk, procurementRoute: null })).toBe(true);
      expect(isBulkPiDeliveryItem({ ...bulk, procurementRoute: "material", catalogProcurementRoute: "stores" })).toBe(true);
      expect(isBulkPiDeliveryItem({ ...bulk, procurementRoute: "stores", catalogProcurementRoute: "stores" })).toBe(false);
    }
  });
  it("keeps partial overdue progress informative and prioritizes Delivered over dates", () => {
    expect(deliveryProgress(item, null, today)).toBe("600 of 1,500 MT delivered — partially delivered · past required date");
    expect(deliveryProgress({ ...item, deliveredQty: 1500 }, null, today)).toMatch(/^Delivered/);
    expect(deliveryProgress({ ...item, deliveredQty: 0 }, null, today)).toMatch(/^Overdue — 0 of/);
    expect(deliveryProgress({ ...item, qtyPurchased: 600 }, null, today)).toMatch(/^Delivered/);
  });
  it("shows near dates but not every future date as due soon", () => {
    expect(deliveryProgress({ ...item, deliveredQty: 0, requiredBy: "2026-02-20" }, null, today)).toMatch(/^Due today/);
    expect(deliveryProgress({ ...item, deliveredQty: 0, requiredBy: "2026-02-22" }, null, today)).toMatch(/^Due soon/);
    expect(deliveryProgress({ ...item, deliveredQty: 0, requiredBy: "2026-03-22" }, null, today)).toMatch(/^Pending/);
  });
  it("does not preselect a destination and requires a site choice", () => {
    const onChange = vi.fn();
    const { rerender } = render(<DestinationFields value="" siteId="" sites={[{ id: 3, name: "Site A" }]} onChange={onChange} id="new" />);
    expect(screen.getByLabelText("Delivery destination")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Delivery destination"), { target: { value: "site" } });
    expect(onChange).toHaveBeenCalledWith("site", "");
    rerender(<DestinationFields value="site" siteId="" sites={[{ id: 3, name: "Site A" }]} onChange={onChange} id="new" />);
    expect(screen.getByLabelText("Receiving site")).toHaveValue("");
  });
  it("shows receipt and trip quantities together including excluded evidence", () => {
    renderWithQueryClient(<PurchaseIndentDeliveryPanel item={{ ...item, deliveryEvidence: [
      { kind: "receipt", id: 1, date: "2026-02-11", quantity: 400, uom: "MT", status: "active", countedQty: 400 },
      { kind: "trip", id: 2, date: "2026-02-12", quantity: 200, uom: "MT", status: "active", countedQty: 200 },
      { kind: "trip", id: 3, date: "2026-02-12", quantity: 20, uom: "Cum", status: "cancelled", countedQty: 0 },
    ] }} sites={[]} canEdit={false} onSave={vi.fn()} />);
    expect(screen.getByText("Plant receipt #1")).toBeInTheDocument();
    expect(screen.getByText("Site trip #2")).toBeInTheDocument();
    expect(screen.getAllByText("400 MT")).toHaveLength(2);
    expect(screen.getAllByText("200 MT")).toHaveLength(2);
    expect(screen.getByText("cancelled")).toBeInTheDocument();
  });
  it("shows the packed receipt count in the delivered total and Counted column", () => {
    const packed = {
      kind: "receipt" as const, id: 232, date: "2026-12-01", quantity: 5, uom: "Barrel",
      status: "active" as const, packedUnitName: "Barrel", packedStockQuantity: 1000,
      packedStockUom: "Liters", countedQty: 1000,
    };
    renderWithQueryClient(<PurchaseIndentDeliveryPanel
      item={{ ...item, description: "LDO", qty: 1000, uom: "LITERS", orderedQty: 1000, deliveredQty: 1000, deliveryEvidence: [packed] }}
      sites={[]} canEdit={false} onSave={vi.fn()}
    />);
    expect(screen.getByTestId("delivery-progress-12")).toHaveTextContent("Delivered — 1,000 of 1,000 LITERS delivered");
    expect(screen.getByText("1,000 LITERS")).toBeInTheDocument();
  });
  it("allows legacy ordered destination correction and surfaces save errors", async () => {
    const save = vi.fn().mockRejectedValue(new Error("No permission"));
    renderWithQueryClient(<PurchaseIndentDeliveryPanel item={item} sites={[{ id: 3, name: "Site A" }]} canEdit onSave={save} />);
    fireEvent.click(screen.getByText("Confirm destination"));
    expect(screen.getByText("Save destination")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Delivery destination"), { target: { value: "site" } });
    expect(screen.getByText("Save destination")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Receiving site"), { target: { value: "3" } });
    fireEvent.click(screen.getByText("Save destination"));
    await waitFor(() => expect(save).toHaveBeenCalledWith(12, "site", 3));
    expect(await screen.findByRole("alert")).toHaveTextContent("No permission");
  });
  it("routes confirmed destinations to the existing recording paths with PI linkage", () => {
    const props = { sites: [{ id: 3, name: "Site A" }], canEdit: true, onSave: vi.fn(), indentId: 21, indentNo: "HLC/PI/A/2026/0001" };
    const { rerender } = renderWithQueryClient(<PurchaseIndentDeliveryPanel {...props} item={{ ...item, receivingLocation: "site", receivingSiteId: 3 }} />);
    expect(screen.getByText("Log Site Delivery →")).toHaveAttribute("href", expect.stringContaining("/site/material-trips?piIndentId=21&piItemId=12"));
    expect(new URL(screen.getByText("Log Site Delivery →").getAttribute("href")!, "http://fixture").searchParams.get("qty")).toBe("900");
    rerender(<PurchaseIndentDeliveryPanel {...props} item={{ ...item, receivingLocation: "hmp_plant" }} />);
    expect(screen.getByText("Record Plant Receipt →")).toHaveAttribute("href", expect.stringContaining("/plant/material-receipts?autoOpen=1&piRef="));
    expect(screen.queryByText("Log Site Delivery →")).not.toBeInTheDocument();
  });
  it.each([
    [{ qtyPurchased: 100, totalPurchasedQty: 200, orderedQty: 300, approvedQty: 400, deliveredQty: 20 }, 100, 80],
    [{ qtyPurchased: 0, totalPurchasedQty: 200, orderedQty: 300, deliveredQty: 20 }, 200, 180],
    [{ qtyPurchased: null, totalPurchasedQty: 0, orderedQty: 300, deliveredQty: 20 }, 300, 280],
    [{ orderedQty: 0, approvedQty: 400, deliveredQty: null }, 400, 400],
    [{ approvedQty: null, deliveredQty: 600 }, 1500, 900],
    [{ approvedQty: 0, deliveredQty: 0 }, 0, 0],
    [{ orderedQty: 1500, deliveredQty: 1500 }, 1500, 0],
    [{ orderedQty: 1500, deliveredQty: 1600 }, 1500, 0],
    [{ orderedQty: 10.75, deliveredQty: 2.5 }, 10.75, 8.25],
  ])("uses the PI ordered quantity for the site link: %j", (values, target, remainingQty) => {
    const row = { ...item, ...values, description: "WMM & GSB / MIX", receivingLocation: "site", receivingSiteId: 3 };
    expect(deliveryQuantities(row)).toEqual({ target, delivered: Number(row.deliveredQty ?? 0), remainingQty });
    renderWithQueryClient(<PurchaseIndentDeliveryPanel item={row} sites={[{ id: 3, name: "Site A & B" }]} canEdit onSave={vi.fn()} indentId={21} />);
    const url = new URL(screen.getByText("Log Site Delivery →").getAttribute("href")!, "http://fixture");
    const piTarget = Number((Number(row.orderedQty) > 0 ? row.orderedQty : null) ?? row.approvedQty ?? row.qty);
    const piRemaining = Math.max(0, piTarget - Number(row.deliveredQty ?? 0));
    expect(url.pathname).toBe("/site/material-trips");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      piIndentId: "21", piItemId: "12", material: row.description,
      uom: "MT", site: "Site A & B", qty: String(piRemaining),
    });
  });
  it.each(["hmp_plant", "rmc_plant"])("keeps the %s receipt link and includes PI prefill values", receivingLocation => {
    renderWithQueryClient(<PurchaseIndentDeliveryPanel item={{ ...item, materialId: 45, receivingLocation }} 
      sites={[]} canEdit onSave={vi.fn()} indentId={21} indentNo="HLC/PI/A/2026/0001" />);
    const url = new URL(screen.getByText("Record Plant Receipt →").getAttribute("href")!, "http://fixture");
    expect(url.pathname).toBe("/plant/material-receipts");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      autoOpen: "1",
      piRef: "HLC/PI/A/2026/0001",
      piItemId: "12",
      qty: "900",
      uom: "MT",
      materialId: "45",
    });
  });
  it("uses client-side links and sends the purchased balance to plant receipts", () => {
    const pushState = vi.spyOn(window.history, "pushState");
    const props = { sites: [{ id: 3, name: "Site A" }], canEdit: true, onSave: vi.fn(), indentId: 21, indentNo: "PI-21" };
    const { rerender } = renderWithQueryClient(<PurchaseIndentDeliveryPanel
      {...props}
      item={{ ...item, receivingLocation: "site", receivingSiteId: 3 }}
    />);
    fireEvent.click(screen.getByText("Log Site Delivery →"));
    expect(pushState).toHaveBeenCalled();

    rerender(<PurchaseIndentDeliveryPanel
      {...props}
      item={{
        ...item,
        description: "LDO",
        materialId: 41,
        uom: "Liters",
        qtyPurchased: 1000,
        totalPurchasedQty: 1000,
        orderedQty: 1000,
        deliveredQty: 600,
        vendor: "Fixture Fuel Supplier",
        receivingLocation: "hmp_plant",
      }}
    />);
    const link = screen.getByText("Record Plant Receipt →");
    const url = new URL(link.getAttribute("href")!, "http://fixture");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      autoOpen: "1",
      piRef: "PI-21",
      piItemId: "12",
      qty: "400",
      uom: "Liters",
      materialId: "41",
      supplier: "Fixture Fuel Supplier",
    });
    fireEvent.click(link);
    expect(pushState).toHaveBeenCalledTimes(2);
    pushState.mockRestore();
  });
  it("shows existing trip matches, links selected trips, and supports unlink", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = url.includes("/site-trips?") ? {
        canLink: true,
        siteName: "Site A",
        materialName: "WMM",
        piDate: "2026-02-01",
        uom: "MT",
        candidates: [{
          id: 55, date: "2026-02-02", receiptNumber: "CH-55", vehicleNumber: "TG01A1234",
          supplier: "Transporter", quantity: 353.15, uom: "CFT", countedQty: 22.05,
        }],
        linked: [{
          id: 54, date: "2026-02-01", receiptNumber: "CH-54", vehicleNumber: "TG01A1233",
          supplier: "Transporter", quantity: 10, uom: "MT", countedQty: 10,
        }],
      } : {};
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const row = {
      ...item,
      receivingLocation: "site",
      receivingSiteId: 3,
      qtyPurchased: 100,
      orderedQty: 100,
    };
    renderWithQueryClient(<PurchaseIndentDeliveryPanel
      item={row}
      sites={[{ id: 3, name: "Site A" }]}
      canEdit
      canLinkTrips
      onSave={vi.fn()}
      indentId={21}
      indentNo="PI-21"
      piDate="2026-02-01"
    />);

    fireEvent.click(screen.getByRole("button", { name: "Link existing site trips" }));
    expect(await screen.findByText(/CH-55 · 2026-02-02/)).toBeInTheDocument();
    expect(screen.getByText(/Counted: 22\.05 MT/)).toBeInTheDocument();
    expect(screen.getByText(/CH-54/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select trip 55" }));
    fireEvent.click(screen.getByRole("button", { name: "Link selected (1)" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/purchase-indents/21/items/12/site-trips/link"),
      expect.objectContaining({ method: "POST", body: JSON.stringify({ tripIds: [55] }) }),
    ));
    fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/purchase-indents/21/items/12/site-trips/54/unlink"),
      expect.objectContaining({ method: "POST" }),
    ));
  });
  it("shows the saved close-with-balance quantity instead of live progress", () => {
    renderWithQueryClient(<PurchaseIndentDeliveryPanel
      item={{ ...item, receivingLocation: "site", receivingSiteId: 3 }}
      sites={[{ id: 3, name: "Site A" }]}
      canEdit={false}
      onSave={vi.fn()}
      indentId={21}
      closedBalance={{ orderedQty: 100, deliveredQty: 72.5, balanceQty: 27.5, uom: "MT" }}
    />);
    expect(screen.getByTestId("delivery-progress-12")).toHaveTextContent("Closed with balance — 72.5 of 100 MT delivered");
  });
  it("guards bulk spec fields and all legacy spec display surfaces", () => {
    const source = readFileSync("client/src/pages/PurchaseIndents.tsx", "utf8");
    expect(source).toMatch(/formPiType !== "material" && <div[^]*?SPEC \/ DIMENSIONS[^]*?input-item-partno/);
    for (const line of source.split("\n").filter(l => l.includes("(item as any).spec") && (l.includes("<p") || l.includes("<span") || l.includes("{item.description}")))) {
      expect(line).toContain('piType !== "material"');
    }
    expect(source).toContain('data-testid={`list-delivery-progress-${item.id}`}');
    expect(source).toContain("PurchaseIndentDeliveryPanel");
  });
});