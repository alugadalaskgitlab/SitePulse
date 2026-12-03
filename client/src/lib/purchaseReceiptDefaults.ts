export function purchaseReceiptDate(value?: string | null): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(date) : "";
}

export function purchaseReceiptDefaults(
  items: Array<Record<string, any>>,
  transactions: Array<Record<string, any>>,
  itemId: number | null,
  materialId: number,
) {
  const candidates = itemId != null
    ? items.filter(item => item.id === itemId)
    : items.filter(item => Number(item.materialId) === materialId);
  // An indent can cover several deliveries: never guess between its items.
  const item = candidates.length === 1 ? candidates[0] : items.length === 1 && itemId == null ? items[0] : null;
  if (!item) return null;
  const purchase = transactions.filter(row => row.indentItemId === item.id &&
    row.transactionType === "purchaser_action" && Number(row.qty) > 0)
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")) || Number(b.id) - Number(a.id))[0];
  return {
    invoiceNo: item.billNo || purchase?.billNo || "",
    // The current purchase form stores its purchase date in expectedDeliveryDate
    // for already-purchased transactions. Never use the indent's raised date.
    invoiceDate: purchaseReceiptDate(item.billDate || purchase?.billDate || item.purchaseDate || purchase?.purchaseDate ||
      purchase?.expectedDeliveryDate),
    vehicleNumber: item.vehicleNumber || item.vehicleNo || purchase?.vehicleNumber || purchase?.vehicleNo || "",
  };
}
