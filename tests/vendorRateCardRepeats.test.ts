import { describe, expect, it } from "vitest";
import { findVendorRateCardRepeatGroups } from "../shared/vendorRateCardRepeats";

const vendor = [{ id: 1, name: "Plant Vendor" }];
const aliases = [{ canonicalName: "Plant Vendor", alias: "P. Vendor" }];

describe("vendor rate-card repeat suggestions", () => {
  it("groups punctuation and spacing variants, spelling variants, and aliases", () => {
    const cards = [
      { id: 1, vendorName: "Plant Vendor", category: "material", unit: "MT", itemLabel: "20MM" },
      { id: 2, vendorName: "P. Vendor", category: "material", unit: "MT", itemLabel: "20 MM" },
      { id: 3, vendorName: "Plant Vendor", category: "equipment", unit: "DAYS", itemLabel: "PLANT WORK" },
      { id: 4, vendorName: "Plant Vendor", category: "equipment", unit: "DAYS", itemLabel: "PLANTWORK" },
      { id: 5, vendorName: "Plant Vendor", category: "material", unit: "CFT", itemLabel: "SURFACE CLEANIG" },
      { id: 6, vendorName: "P. Vendor", category: "material", unit: "CFT", itemLabel: "SURFACE CLEANING" },
    ];
    expect(findVendorRateCardRepeatGroups(cards, vendor, aliases)).toEqual([[1, 2], [3, 4], [5, 6]]);
  });

  it("keeps different vendors, categories, and units separate", () => {
    const cards = [
      { id: 1, vendorName: "Plant Vendor", category: "material", unit: "MT", itemLabel: "SAND" },
      { id: 2, vendorName: "Other Vendor", category: "material", unit: "MT", itemLabel: "SAND" },
      { id: 3, vendorName: "Plant Vendor", category: "transport", unit: "MT", itemLabel: "SAND" },
      { id: 4, vendorName: "Plant Vendor", category: "material", unit: "CFT", itemLabel: "SAND" },
    ];
    expect(findVendorRateCardRepeatGroups(cards, vendor, aliases)).toEqual([]);
  });

  it("does not group unlinked cards without a Vendor Master identity", () => {
    const cards = [
      { id: 1, vendorName: "Unknown Supplier", category: "material", unit: "MT", itemLabel: "SAND" },
      { id: 2, vendorName: "Unknown Supplier", category: "material", unit: "MT", itemLabel: "SANDD" },
    ];
    expect(findVendorRateCardRepeatGroups(cards, vendor, aliases)).toEqual([]);
  });

  it("marks one- and two-letter differences as suggestions without deleting anything", () => {
    const cards = [
      { id: 1, vendorId: 1, category: "material", unit: "MT", itemLabel: "INTERCARTING" },
      { id: 2, vendorId: 1, category: "material", unit: "MT", itemLabel: "INERCARTIG" },
      { id: 3, vendorId: 1, category: "material", unit: "MT", itemLabel: "UNRELATED" },
    ];
    expect(findVendorRateCardRepeatGroups(cards, vendor, aliases)).toEqual([[1, 2]]);
    expect(cards).toHaveLength(3);
  });
});
