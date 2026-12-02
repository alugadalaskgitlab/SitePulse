import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Link } from "wouter";
import { useOrigin } from "@/hooks/use-origin";
import { ChevronLeft, ChevronDown, ChevronRight, Fuel, TrendingUp, Package, MapPin, Loader2, Download, Printer } from "lucide-react";
import { format } from "date-fns";
import type { StockLedgerEntry, PlantMaterial, MaterialReceipt, Party } from "@shared/schema";
import { stockOwnerLabel } from "@shared/stockOwnerLabel";
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { dieselTotalIssued } from "@/lib/dieselIssued";

interface DieselProcurementData {
  receipts: Array<{
    date: string;
    quantity: number;
    source: string;
    notes?: string;
  }>;
  directPurchases: Array<{
    date: string;
    quantity: number;
    fuelStation?: string;
    billNumber?: string;
    amountPaid?: number;
    siteName?: string;
    equipmentName?: string;
  }>;
}

import { ReportExportGate } from "@/components/ReportExportGate";

export default function PlantDieselProcurementReport() {
  const { getPlantBackLink } = useOrigin();
  const backLink = getPlantBackLink({ defaultTab: "stock" });
  
  const [filterDateFrom, setFilterDateFrom] = useState("");
  const [filterDateTo, setFilterDateTo] = useState("");
  const [plantReceiptsOpen, setPlantReceiptsOpen] = useState(true);
  const [directPurchasesOpen, setDirectPurchasesOpen] = useState(true);

  const { data: materials } = useQuery<PlantMaterial[]>({
    queryKey: ["/api/plant-module/materials"],
  });

  const { data: parties } = useQuery<Party[]>({
    queryKey: ["/api/plant-module/parties"],
  });

  const dieselMaterial = materials?.find(m => m.name.toLowerCase() === "diesel");
  const dieselMaterialId = dieselMaterial?.id;

  const { data: ledgerEntries, isLoading: isLoadingLedger } = useQuery<StockLedgerEntry[]>({
    queryKey: ["/api/plant-module/stock-ledger", dieselMaterialId, filterDateFrom, filterDateTo],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (dieselMaterialId) params.append("materialId", String(dieselMaterialId));
      if (filterDateFrom) params.append("dateFrom", filterDateFrom);
      if (filterDateTo) params.append("dateTo", filterDateTo);
      const res = await fetch(`/api/plant-module/stock-ledger?${params}`);
      return res.json();
    },
    select: (rows) => rows.map(e => ({
      ...e,
      quantityIn: e.quantityIn == null ? null : Number(e.quantityIn),
      quantityOut: e.quantityOut == null ? null : Number(e.quantityOut),
      balanceAfter: e.balanceAfter == null ? null : Number(e.balanceAfter),
    })),
    enabled: !!dieselMaterialId,
  });

  const { data: receipts, isLoading: isLoadingReceipts } = useQuery<MaterialReceipt[]>({
    queryKey: ["/api/plant-module/material-receipts", filterDateFrom, filterDateTo, dieselMaterialId],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (filterDateFrom) params.append("dateFrom", filterDateFrom);
      if (filterDateTo) params.append("dateTo", filterDateTo);
      const res = await fetch(`/api/plant-module/material-receipts?${params}`);
      return res.json();
    },
    enabled: !!dieselMaterialId,
  });

  const isLoading = isLoadingLedger || isLoadingReceipts;

  const getPartyName = (id: number | null) => {
    return stockOwnerLabel({
      partyId: id,
      materialName: dieselMaterial?.name,
      resolvedPartyName: id == null ? null : parties?.find((p) => p.id === id)?.name,
      unresolvedPartyPrefix: "Party #",
    });
  };

  const plantStockReceipts = (receipts || []).filter(r => r.materialId === dieselMaterialId);
  
  const directPurchaseEntries = (ledgerEntries || []).filter(
    entry => (entry.transactionType === "direct_purchase" || entry.transactionType === "direct_purchase_topup") && entry.quantityIn && entry.quantityIn > 0
  );

  const equipmentUsageEntries = (ledgerEntries || []).filter(
    entry => entry.transactionType === "equipment_usage" || entry.transactionType === "equipment_usage_topup"
  );

  const totalPlantReceipts = plantStockReceipts.reduce((sum, r) => sum + (r.quantity || 0), 0);
  const totalDirectPurchases = directPurchaseEntries.reduce((sum, e) => sum + (e.quantityIn || 0), 0);
  const totalProcured = totalPlantReceipts + totalDirectPurchases;
  const totalIssued = dieselTotalIssued((ledgerEntries || []) as StockLedgerEntry[]);

  const totalAmountPaid = directPurchaseEntries.reduce((sum, entry) => {
    const match = entry.notes?.match(/Rs\.\s*([\d.]+)/);
    return sum + (match ? parseFloat(match[1]) : 0);
  }, 0);

  const handleExportExcel = () => {
    const plantReceiptsSheet = plantStockReceipts.map(r => ({
      Date: r.date,
      "Quantity (L)": r.quantity,
      Party: getPartyName(r.partyId),
      Supplier: r.supplier || "-",
      "Vehicle No": r.vehicleNumber || "-",
      Notes: r.notes || "-"
    }));

    const directPurchasesSheet = directPurchaseEntries.map(e => ({
      Date: e.date,
      "Quantity (L)": e.quantityIn,
      Notes: e.notes || "-"
    }));

    const summarySheet = [{
      "Total Plant Receipts (L)": totalPlantReceipts.toFixed(3),
      "Total Direct Site Purchases (L)": totalDirectPurchases.toFixed(3),
      "Total Procured (L)": totalProcured.toFixed(3),
      "Total Issued (L)": totalIssued.toFixed(3),
      "Direct Site Purchase Amount (Rs)": totalAmountPaid.toFixed(3)
    }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summarySheet), "Summary");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(plantReceiptsSheet), "Plant Receipts");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(directPurchasesSheet), "Direct Site Purchases");
    XLSX.writeFile(wb, `diesel-procurement-report-${format(new Date(), "yyyy-MM-dd")}.xlsx`);
  };

  const handleExportPdf = () => {
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text("Diesel Procurement Report", 14, 20);
    doc.setFontSize(10);
    doc.text(`Generated: ${format(new Date(), "dd/MM/yyyy HH:mm")}`, 14, 30);
    if (filterDateFrom || filterDateTo) {
      doc.text(`Period: ${filterDateFrom || "Start"} to ${filterDateTo || "Now"}`, 14, 36);
    }

    doc.setFontSize(12);
    doc.text("Summary", 14, 48);
    autoTable(doc, {
      startY: 52,
      head: [["Metric", "Value"]],
      body: [
        ["Total Plant Receipts", `${totalPlantReceipts.toFixed(3)} L`],
        ["Total Direct Site Purchases", `${totalDirectPurchases.toFixed(3)} L`],
        ["Total Procured", `${totalProcured.toFixed(3)} L`],
        ["Total Issued to Equipment", `${totalIssued.toFixed(3)} L`],
        ["Direct Site Purchase Amount", `Rs. ${totalAmountPaid.toFixed(3)}`],
      ],
    });

    if (plantStockReceipts.length > 0) {
      doc.addPage();
      doc.text("Plant Stock Receipts", 14, 20);
      autoTable(doc, {
        startY: 26,
        head: [["Date", "Qty (L)", "Party", "Supplier"]],
        body: plantStockReceipts.map(r => [
          r.date,
          r.quantity?.toFixed(3) || "0",
          getPartyName(r.partyId),
          r.supplier || "-"
        ]),
      });
    }

    if (directPurchaseEntries.length > 0) {
      doc.addPage();
      doc.text("Direct Site Purchases", 14, 20);
      autoTable(doc, {
        startY: 26,
        head: [["Date", "Qty (L)", "Details"]],
        body: directPurchaseEntries.map(e => [
          e.date,
          e.quantityIn?.toFixed(3) || "0",
          e.notes || "-"
        ]),
      });
    }

    doc.save(`diesel-procurement-report-${format(new Date(), "yyyy-MM-dd")}.pdf`);
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="min-h-screen bg-background p-4 max-w-6xl mx-auto space-y-6 pb-20 print:p-0 print:space-y-4">
      <div className="flex items-center gap-4 print:hidden">
        <Link href={backLink}>
          <Button variant="ghost" size="icon" data-testid="button-back">
            <ChevronLeft className="w-5 h-5" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold font-display">Diesel procurement report</h1>
          <p className="text-muted-foreground text-sm">Track all diesel sourcing: plant receipts + direct site purchases</p>
        </div>
      </div>

      <div className="hidden print:block text-center mb-4">
        <h1 className="text-xl font-bold">Diesel procurement report</h1>
        <p className="text-sm text-muted-foreground">
          {filterDateFrom || filterDateTo ? `${filterDateFrom || "Start"} - ${filterDateTo || "Today"}` : "All Time"}
        </p>
      </div>

      <Card className="print:hidden">
        <CardHeader className="flex flex-row items-center justify-between gap-4 flex-wrap">
          <CardTitle className="text-base">Filters</CardTitle>
          <div className="flex items-center gap-2">
            <ReportExportGate sections={["plant_diesel_proc"]}><Button size="sm" variant="outline" className="gap-1" onClick={handleExportExcel} data-testid="button-export-excel">
              <Download className="w-4 h-4" /> Excel
            </Button>
            <Button size="sm" variant="outline" className="gap-1" onClick={handleExportPdf} data-testid="button-export-pdf">
              <Download className="w-4 h-4" /> PDF
            </Button>
            <Button size="sm" variant="outline" className="gap-1" onClick={handlePrint} data-testid="button-print">
              <Printer className="w-4 h-4" /> Print
            </Button></ReportExportGate>
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div>
            <Label className="text-sm">From date</Label>
            <Input type="date" value={filterDateFrom} onChange={(e) => setFilterDateFrom(e.target.value)} data-testid="input-date-from" />
          </div>
          <div>
            <Label className="text-sm">To date</Label>
            <Input type="date" value={filterDateTo} onChange={(e) => setFilterDateTo(e.target.value)} data-testid="input-date-to" />
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2 mb-2">
              <Package className="w-4 h-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Plant Receipts</span>
            </div>
            <p className="text-2xl font-bold text-primary">{totalPlantReceipts.toFixed(3)} L</p>
            <p className="text-sm text-muted-foreground">{plantStockReceipts.length} entries</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2 mb-2">
              <MapPin className="w-4 h-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Direct Site Purchases</span>
            </div>
            <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">{totalDirectPurchases.toFixed(3)} L</p>
            <p className="text-sm text-muted-foreground">{directPurchaseEntries.length} entries</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2 mb-2">
              <Fuel className="w-4 h-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Total Procured</span>
            </div>
            <p className="text-2xl font-bold text-green-600 dark:text-green-400">{totalProcured.toFixed(3)} L</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2 mb-2">
              <TrendingUp className="w-4 h-4 text-muted-foreground" />
              <span className="text-sm text-muted-foreground">Direct Site Purchase Cost</span>
            </div>
            <p className="text-2xl font-bold">Rs. {totalAmountPaid.toFixed(0)}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader
          className="cursor-pointer select-none hover:bg-muted/40 transition-colors rounded-t-lg"
          onClick={() => setPlantReceiptsOpen(o => !o)}
          data-testid="toggle-plant-receipts"
        >
          <CardTitle className="text-base flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Package className="w-4 h-4" />
              Plant Stock Receipts
              <span className="text-sm font-normal text-muted-foreground">({plantStockReceipts.length} entries)</span>
            </div>
            {plantReceiptsOpen ? <ChevronDown className="w-4 h-4 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
          </CardTitle>
        </CardHeader>
        {plantReceiptsOpen && (
          <CardContent>
            {isLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              </div>
            ) : plantStockReceipts.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">No plant diesel receipts in selected period</p>
            ) : (
              <div className="space-y-2">
                {plantStockReceipts.map((receipt, idx) => (
                  <div key={idx} className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                    <div className="flex-1">
                      <p className="font-medium">{format(new Date(receipt.date), "dd MMM yyyy")}</p>
                      <p className="text-sm text-muted-foreground">
                        {receipt.supplier || "Unknown Supplier"} | {getPartyName(receipt.partyId)}
                      </p>
                    </div>
                    <Badge variant="outline" className="font-bold">{(receipt.quantity || 0).toFixed(3)} L</Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader
          className="cursor-pointer select-none hover:bg-muted/40 transition-colors rounded-t-lg"
          onClick={() => setDirectPurchasesOpen(o => !o)}
          data-testid="toggle-direct-purchases"
        >
          <CardTitle className="text-base flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4" />
              Direct Site Purchases
              <span className="text-sm font-normal text-muted-foreground">({directPurchaseEntries.length} entries)</span>
            </div>
            {directPurchasesOpen ? <ChevronDown className="w-4 h-4 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
          </CardTitle>
        </CardHeader>
        {directPurchasesOpen && (
          <CardContent>
            {isLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              </div>
            ) : directPurchaseEntries.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">No direct site purchases recorded in selected period</p>
            ) : (
              <div className="space-y-2">
                {directPurchaseEntries.map((entry, idx) => {
                  const fuelStationMatch = entry.notes?.match(/at ([^,]+)/);
                  const billMatch = entry.notes?.match(/Bill: ([^,]+)/);
                  const amountMatch = entry.notes?.match(/Rs\.\s*([\d.]+)/);
                  const equipMatch = entry.notes?.match(/ - ([^-]+) at /);
                  
                  return (
                    <div key={idx} className="flex items-center justify-between p-3 rounded-lg bg-blue-50 dark:bg-blue-900/20">
                      <div className="flex-1">
                        <p className="font-medium">{format(new Date(entry.date), "dd MMM yyyy")}</p>
                        <p className="text-sm text-muted-foreground">
                          {fuelStationMatch ? fuelStationMatch[1] : "Fuel Station"}
                          {billMatch && <span className="ml-2">Bill: {billMatch[1]}</span>}
                          {equipMatch && <span className="ml-2">| {equipMatch[1]}</span>}
                        </p>
                      </div>
                      <div className="text-right">
                        <Badge variant="secondary" className="font-bold">{(entry.quantityIn || 0).toFixed(3)} L</Badge>
                        {amountMatch && (
                          <p className="text-sm text-muted-foreground mt-1">Rs. {parseFloat(amountMatch[1]).toFixed(0)}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        )}
      </Card>
    </div>
  );
}
