import { describe, expect, it } from "vitest";
import { matchVendorBillsForDiscovery } from "../server/storage";

describe("vendor bill discovery", () => {
  it("returns every overlapping bill for the canonical vendor and its aliases", () => {
    const bills = [
      { id: 66, vendorName: "GANGARAM NARSIMULU", billNo: "HLC/VB/2026/0066", billType: "material", status: "draft", periodFrom: "2026-09-01", periodTo: "2026-09-15" },
      { id: 69, vendorName: "GANGARAM NARSIMULU", billNo: "HLC/VB/2026/0069", billType: "material", status: "verified", periodFrom: "2026-09-16", periodTo: "2026-09-30" },
      { id: 70, vendorName: "GANGARAM NARSIMULU", billNo: "HLC/VB/2026/0070", billType: "material", status: "draft", periodFrom: "2026-10-01", periodTo: "2026-10-31" },
      { id: 71, vendorName: "GANGARAM NARSIMULU ALIAS", billNo: "HLC/VB/2026/0071", billType: "material", status: "paid", periodFrom: "2026-09-01", periodTo: "2026-09-30" },
      { id: 72, vendorName: "GANGARAM NARSIMULU", billNo: "HLC/VB/2026/0072", billType: "material", status: "voided", periodFrom: "2026-09-01", periodTo: "2026-09-30" },
    ];

    expect(matchVendorBillsForDiscovery(
      bills,
      ["GANGARAM NARSIMULU", "GANGARAM NARSIMULU ALIAS"],
      "material",
      "2026-09-01",
      "2026-09-30",
    )).toEqual([
      { id: 66, billNo: "HLC/VB/2026/0066", status: "draft" },
      { id: 69, billNo: "HLC/VB/2026/0069", status: "verified" },
      { id: 71, billNo: "HLC/VB/2026/0071", status: "paid" },
    ]);
  });
});
