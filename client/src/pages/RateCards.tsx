import { useState, useMemo, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Link, useSearch } from "wouter";
import { ChevronLeft, Loader2, Save, Lock, Search, Plus, ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth-context";
import { isManualVendorRateCard, MANUAL_VENDOR_RATE_CARD_NOTE } from "@shared/vendorRateCardIdentity";
import { SITE_MATERIAL_TRIP_MATERIAL_OPTIONS } from "@shared/siteMaterialTripMaterials";
import type { VendorAlias } from "@shared/schema";
import { EQUIPMENT_HIRE_RATE_CARD_CATEGORY, hireRateCardItemKey, usualHireDieselNormUnit, type NonMonthlyHireBasis } from "@shared/hireRateCards";
import { findVendorRateCardRepeatGroups } from "@shared/vendorRateCardRepeats";
import { TransportRateBasis, TransportRateSetup, hasTransportSetup } from "@/components/TransportRateSetup";
import type { TransportRateFields } from "@/components/TransportRateSetup";

type DiscoveredItem = {
  itemKey: string;
  itemLabel: string;
  category: string;
  unit: string;
  rate: number | null;
  rateCardId: number | null;
  isManual?: boolean;
  vendorId?: number | null;
  vendorName?: string | null;
};

type ManualRow = {
  id: string;
  itemKey: string;
  itemLabel: string;
  category: string;
  unit: string;
  rate: number | string;
  rateCardId?: number;
  notes?: string | null;
  isNewMaterialTransport?: boolean;
};
type VendorMasterOption = { id: number; name: string; isActive?: boolean };

const UNIT_OPTIONS = ["HRS", "DAYS", "TRIPS", "MONTHS", "TRIP", "MT", "KL", "NOS", "KGS", "LITERS", "CFT", "CUM", "KM", "HEAD-DAY"];

const BILLING_MODES = [
  { value: "HOURLY HIRE", unit: "HRS" },
  { value: "DAILY HIRE", unit: "DAYS" },
  { value: "TRIP BASED", unit: "TRIPS" },
  { value: "MONTHLY HIRE", unit: "MONTHS" },
  { value: "TIME/METER", unit: "HRS" },
];

const TRANSPORT_MODES = [
  { value: "TRIP", unit: "TRIP" },
  { value: "HOURLY HIRE", unit: "HRS" },
  { value: "DAILY HIRE", unit: "DAYS" },
  { value: "MONTHLY HIRE", unit: "MONTHS" },
];

const LABOUR_CATEGORIES = ["SKILLED", "SEMI-SKILLED", "UNSKILLED", "SUPERVISOR"];
const normalizeItemName = (value: string) => value.trim().toUpperCase().replace(/\s+/g, " ");
const compactItemName = (value: string) => normalizeItemName(value).replace(/\s/g, "");
const normalizeDuplicateIdentity = (category: string, itemKey: string, unit: string) => {
  const upperCategory = category.trim().toUpperCase();
  const upperUnit = unit.trim().toUpperCase().replace(/\s+/g, "_");
  let name = itemKey.trim().toUpperCase();
  if (upperCategory === "MATERIAL" && name.startsWith("MAT_")) name = name.slice(4);
  else if (["EQUIPMENT", "TRANSPORT"].includes(upperCategory) && name.startsWith("EQ_")) name = name.slice(3);
  else if (upperCategory === "LABOUR" && name.startsWith("LAB_")) name = name.slice(4);
  const unitSuffix = `_${upperUnit}`;
  if (name.endsWith(unitSuffix)) name = name.slice(0, -unitSuffix.length);
  return `${upperCategory}:${name.replace(/[\s_]/g, "")}:${upperUnit}`;
};
const rateCardRowStateKey = (item: { itemKey: string; rateCardId?: number | null }) =>
  item.rateCardId != null ? `card_${item.rateCardId}` : `key_${item.itemKey}`;

const getCategoryBadgeClass = (cat: string) => {
  switch (cat) {
    case "equipment": return "bg-blue-600 text-white border-blue-700";
    case "material": return "bg-amber-600 text-white border-amber-700";
    case "transport": return "bg-purple-600 text-white border-purple-700";
    case "labour": return "bg-pink-600 text-white border-pink-700";
    default: return "bg-gray-500 text-white border-gray-600";
  }
};

export default function RateCards({ draftVendor, onReturnToDraft }: { draftVendor?: string; onReturnToDraft?: () => void } = {}) {
  const { toast } = useToast();
  const { featureCan } = useAuth();
  const canViewRateCards = featureCan("rate_cards", "view");
  const canAddRates = featureCan("rate_cards", "add");
  const canEditRates = featureCan("rate_cards", "edit");
  const canCancelRates = featureCan("rate_cards", "cancel");
  const queryClient = useQueryClient();
  const searchString = useSearch();
  const params = new URLSearchParams(searchString);
  const preselectedVendor = draftVendor ?? params.get("vendorName") ?? "";
  const _backHref = params.get("returnTo") || "/finance/hub";

  // The embedded bill workflow also enforces the Rate Cards feature directly.
  const [selectedVendor, setSelectedVendor] = useState(preselectedVendor);
  const [vendorNameInput, setVendorNameInput] = useState(preselectedVendor);
  const [rates, setRates] = useState<Record<string, number | string>>({});
  const [unitOverrides, setUnitOverrides] = useState<Record<string, string>>({});
  const [searchFilter, setSearchFilter] = useState("");
  const [showRepeats, setShowRepeats] = useState(false);
  const [selectedCardIds, setSelectedCardIds] = useState<Set<number>>(() => new Set());

  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [manualRows, setManualRows] = useState<ManualRow[]>([]);
  const [setupRow, setSetupRow] = useState<DiscoveredItem | ManualRow | null>(null);
  const activeVendorRef = useRef(selectedVendor);
  activeVendorRef.current = selectedVendor;

  const [showAddEquipment, setShowAddEquipment] = useState(false);
  const [addEqType, setAddEqType] = useState("");
  const [addEqMode, setAddEqMode] = useState("");
  const [hireCardType, setHireCardType] = useState("");
  const [hireCardBasis, setHireCardBasis] = useState<NonMonthlyHireBasis | "">("");
  const [hireCardRate, setHireCardRate] = useState("");
  const [hireCardDieselScope, setHireCardDieselScope] = useState("vendor");
  const [hireCardDieselNorm, setHireCardDieselNorm] = useState("");
  const [hireCardBata, setHireCardBata] = useState("");
  const [editingHireCardId, setEditingHireCardId] = useState<number | null>(null);
  const [showHireCardForm, setShowHireCardForm] = useState(false);

  const [showAddMaterial, setShowAddMaterial] = useState(false);
  const [addMatName, setAddMatName] = useState("");
  const [addMatUnit, setAddMatUnit] = useState("CFT");

  const [showAddTransport, setShowAddTransport] = useState(false);
  const [addTransKind, setAddTransKind] = useState<"machine" | "material">("machine");
  const [addTransType, setAddTransType] = useState("");
  const [addTransMode, setAddTransMode] = useState("");
  const [addTransMaterial, setAddTransMaterial] = useState("");

  const [showAddLabour, setShowAddLabour] = useState(false);
  const [addLabCategory, setAddLabCategory] = useState("");
  const [addLabGender, setAddLabGender] = useState("");

  const { data: vendorNames = [] } = useQuery<string[]>({
    queryKey: ["/api/vendor-bills/vendor-names"],
    enabled: canViewRateCards,
  });
  const { data: vendorMasters = [], isFetched: isVendorMastersFetched } = useQuery<VendorMasterOption[]>({
    queryKey: ["/api/vendor-master"],
    enabled: canViewRateCards,
  });
  const { data: vendorAliases = [] } = useQuery<VendorAlias[]>({
    queryKey: ["/api/vendor-aliases"],
    enabled: canViewRateCards,
  });
  const vendorKey = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
  const selectedVendorKey = vendorKey(selectedVendor);
  const selectedAliasCanonicals = new Set(vendorAliases
    .filter(alias => vendorKey(alias.alias) === selectedVendorKey || vendorKey(alias.canonicalName) === selectedVendorKey)
    .map(alias => vendorKey(alias.canonicalName)));
  const matchingVendorMasters = vendorMasters.filter(vendor =>
    vendor.isActive !== false && (vendorKey(vendor.name) === selectedVendorKey || selectedAliasCanonicals.has(vendorKey(vendor.name))));
  const selectedVendorMaster = matchingVendorMasters.length === 1 ? matchingVendorMasters[0] : null;
  const isCardLinkedToVendorMaster = (card: { vendorId?: number | null; vendorName?: string | null }) => {
    if (card.vendorId != null && vendorMasters.some(vendor => Number(vendor.id) === Number(card.vendorId))) return true;
    const spelling = vendorKey(card.vendorName);
    if (!spelling) return false;
    if (vendorMasters.some(vendor => vendorKey(vendor.name) === spelling)) return true;
    return vendorAliases.some(alias =>
      vendorKey(alias.alias) === spelling &&
      vendorMasters.some(vendor => vendorKey(vendor.name) === vendorKey(alias.canonicalName)),
    );
  };
  const resetSelectedVendorData = (name: string) => {
    setSelectedVendor(name);
    setVendorNameInput(name);
    setSetupRow(null);
    setRates({});
    setUnitOverrides({});
    setSearchFilter("");
    setManualRows([]);
    setSelectedCardIds(new Set());
    setHireCardType("");
    setHireCardBasis("");
    setHireCardRate("");
    setHireCardDieselScope("vendor");
    setHireCardDieselNorm("");
    setHireCardBata("");
    setEditingHireCardId(null);
  };

  const { data: allRateCards = [], isFetched: isRateCardsFetched } = useQuery<any[]>({
    queryKey: ["/api/vendor-rate-cards", selectedVendor],
    enabled: !!selectedVendor && canViewRateCards,
    queryFn: async () => {
      const r = await fetch(`/api/vendor-rate-cards?vendorName=${encodeURIComponent(selectedVendor)}`);
      return r.ok ? r.json() : [];
    },
  });

  const savedItems = useMemo<DiscoveredItem[]>(() => allRateCards.map(card => ({
    itemKey: String(card.itemKey ?? "").trim().toUpperCase(),
    itemLabel: String(card.itemLabel || card.itemKey || "").trim(),
    category: String(card.category ?? "").trim().toLowerCase(),
    unit: String(card.unit ?? "").trim().toUpperCase(),
    rate: Number(card.rate),
    rateCardId: Number(card.id),
    isManual: isManualVendorRateCard(card.notes),
    vendorId: card.vendorId == null ? null : Number(card.vendorId),
    vendorName: card.vendorName == null ? null : String(card.vendorName),
  })).filter(item => item.itemKey && item.itemLabel && item.category && item.unit && Number.isFinite(item.rate) && Number.isFinite(item.rateCardId)), [allRateCards]);

  const repeatGroups = useMemo(
    () => findVendorRateCardRepeatGroups(allRateCards, vendorMasters, vendorAliases),
    [allRateCards, vendorMasters, vendorAliases],
  );
  const repeatCardIds = useMemo(() => new Set(repeatGroups.flat()), [repeatGroups]);
  const repeatOrder = useMemo(() => {
    const order = new Map<number, number>();
    repeatGroups.forEach((group, index) => group.forEach(id => order.set(id, index)));
    return order;
  }, [repeatGroups]);
  const sortSavedCards = <T extends { rateCardId?: number | null; id?: number; itemLabel?: string | null }>(cards: T[]) => {
    if (!showRepeats) return cards;
    return [...cards].sort((left, right) => {
      const leftId = Number(left.rateCardId ?? left.id);
      const rightId = Number(right.rateCardId ?? right.id);
      const leftOrder = repeatOrder.get(leftId);
      const rightOrder = repeatOrder.get(rightId);
      if (leftOrder !== undefined || rightOrder !== undefined) {
        if (leftOrder === undefined) return 1;
        if (rightOrder === undefined) return -1;
        if (leftOrder !== rightOrder) return leftOrder - rightOrder;
      }
      return String(left.itemLabel ?? "").localeCompare(String(right.itemLabel ?? "")) || leftId - rightId;
    });
  };
  const toggleCardSelection = (id: number, checked: boolean) => {
    setSelectedCardIds(previous => {
      const next = new Set(previous);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const sectionCardIds = (category: string) => allRateCards
    .filter((card: any) => String(card.category).toLowerCase() === category.toLowerCase())
    .map((card: any) => Number(card.id))
    .filter((id: number) => Number.isSafeInteger(id) && id > 0);
  const sectionFullySelected = (category: string) => {
    const ids = sectionCardIds(category);
    return ids.length > 0 && ids.every(id => selectedCardIds.has(id));
  };
  const toggleSectionSelection = (category: string) => {
    const ids = sectionCardIds(category);
    setSelectedCardIds(previous => {
      const next = new Set(previous);
      const remove = ids.length > 0 && ids.every(id => next.has(id));
      ids.forEach(id => remove ? next.delete(id) : next.add(id));
      return next;
    });
  };

  const { data: canonicalTypes = [] } = useQuery<string[]>({
    queryKey: ["/api/equipment-master/canonical-types"],
    enabled: !!selectedVendor && canViewRateCards,
    queryFn: async () => {
      const r = await fetch("/api/equipment-master/canonical-types");
      return r.ok ? r.json() : [];
    },
  });

  const { data: plantMaterials = [], isError: plantMaterialsError } = useQuery<any[]>({
    queryKey: ["/api/plant-module/materials"],
    enabled: !!selectedVendor && canViewRateCards,
    queryFn: async () => {
      const response = await fetch("/api/plant-module/materials", { credentials: "include" });
      if (!response.ok) throw new Error("Couldn't load materials");
      return response.json();
    },
  });

  useEffect(() => {
    if (!isRateCardsFetched || savedItems.length === 0) return;
    setRates(previous => {
      const rateMap = { ...previous };
      savedItems.forEach(item => {
        const stateKey = rateCardRowStateKey(item);
        if (!(stateKey in rateMap)) rateMap[stateKey] = item.rate ?? "";
      });
      return rateMap;
    });
  }, [isRateCardsFetched, savedItems]);

  const bulkSaveMutation = useMutation({
    mutationFn: async ({ updates, creates }: { updates: any[]; creates: any[] }) => {
      const updated = await Promise.all(updates.map(item =>
        apiRequest("PATCH", `/api/vendor-rate-cards/${item.rateCardId}`, {
          itemKey: item.itemKey,
          itemLabel: item.itemLabel,
          unit: item.unit,
          rate: item.rate,
        }),
      ));
      const created = creates.length
        ? await apiRequest("POST", "/api/vendor-rate-cards/bulk-upsert", { items: creates })
        : null;
      return { updated, created };
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-rate-cards"] });
      const savedIdentities = new Set(variables.creates.map((item: any) =>
        normalizeDuplicateIdentity(item.category, item.itemKey, item.unit),
      ));
      setManualRows(previous => previous.filter(row =>
        !savedIdentities.has(normalizeDuplicateIdentity(row.category, row.itemKey, row.unit)),
      ));
      const savedCount = variables.updates.length + variables.creates.filter((i: any) => i.rate && i.rate > 0).length;
      toast({ title: `${savedCount} rate(s) saved` });
      onReturnToDraft?.();
    },
    onError: (err: any) => toast({ title: err.message || "Failed to save rates", variant: "destructive" }),
  });

  const deleteSavedCardMutation = useMutation({
    mutationFn: (item: DiscoveredItem) => apiRequest("DELETE", `/api/vendor-rate-cards/${item.rateCardId}`),
    onSuccess: (_, item) => {
      setSelectedCardIds(previous => {
        const next = new Set(previous);
        if (item.rateCardId != null) next.delete(item.rateCardId);
        return next;
      });
      setRates(previous => ({ ...previous, [rateCardRowStateKey(item)]: "" }));
      setUnitOverrides(previous => {
        const next = { ...previous };
        delete next[rateCardRowStateKey(item)];
        return next;
      });
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-rate-cards"] });
      toast({ title: "Rate card deleted. Saved bills are unchanged." });
    },
    onError: (err: Error) => toast({ title: err.message || "Failed to remove saved rate", variant: "destructive" }),
  });
  const bulkDeleteMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      const response = await apiRequest("POST", "/api/vendor-rate-cards/bulk-delete", { ids });
      return response.json();
    },
    onSuccess: () => {
      setSelectedCardIds(new Set());
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-rate-cards"] });
      toast({ title: "Selected rate cards deleted. Saved bills are unchanged." });
    },
    onError: (error: any) => toast({ title: error?.message || "Could not delete selected rate cards", variant: "destructive" }),
  });

  const equipmentHireCards = sortSavedCards(allRateCards.filter((card: any) => card.category === EQUIPMENT_HIRE_RATE_CARD_CATEGORY));
  const hasEquipmentHireCardForItem = (item: DiscoveredItem) => {
    const legacyMachineName = normalizeItemName(item.itemLabel)
      .replace(/\s*[-–]\s*(HOURLY HIRE|DAILY HIRE|TRIP BASED|MONTHLY HIRE|TIME\/METER|MOBILIZATION).*$/i, "")
      .trim();
    return !!legacyMachineName && equipmentHireCards.some((card: any) =>
      normalizeItemName(String(card.itemLabel || "").split(" · ")[0]) === legacyMachineName,
    );
  };
  const hireCardMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const response = await apiRequest("POST", "/api/vendor-rate-cards/equipment-hire", payload);
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/vendor-rate-cards"] });
      setHireCardType("");
      setHireCardBasis("");
      setHireCardRate("");
      setHireCardDieselScope("vendor");
      setHireCardDieselNorm("");
      setHireCardBata("");
      setEditingHireCardId(null);
      setShowHireCardForm(false);
      toast({ title: "Equipment hire rate card saved" });
    },
    onError: (error: any) => toast({ title: error?.message || "Could not save equipment hire rate card", variant: "destructive" }),
  });

  const handleDeleteSavedCard = (item: DiscoveredItem) => {
    if (!window.confirm("Delete this rate card? Saved bills are not affected.")) return;
    deleteSavedCardMutation.mutate(item);
  };
  const handleDeleteSelectedCards = () => {
    const ids = Array.from(selectedCardIds).sort((a, b) => a - b);
    if (!ids.length || !window.confirm(`Delete ${ids.length} selected rate card${ids.length === 1 ? "" : "s"}? Saved bills are not affected.`)) return;
    bulkDeleteMutation.mutate(ids);
  };

  const visibleDiscoveredItems = useMemo(
    () => savedItems.filter(item =>
      !searchFilter || item.itemLabel.toUpperCase().includes(searchFilter.toUpperCase()),
    ),
    [savedItems, searchFilter],
  );

  const getEffectiveUnit = (item: DiscoveredItem) => unitOverrides[rateCardRowStateKey(item)] || item.unit;

  const getEffectiveKey = (item: DiscoveredItem) => {
    const overriddenUnit = unitOverrides[rateCardRowStateKey(item)];
    if (!overriddenUnit || overriddenUnit === item.unit) return item.itemKey;
    const parts = item.itemKey.split("_");
    if (parts.length >= 2) {
      parts[parts.length - 1] = overriddenUnit;
      return parts.join("_");
    }
    return item.itemKey;
  };

  const findTransportCard = (row: DiscoveredItem | ManualRow) => {
    const byId = row.rateCardId != null ? allRateCards.find(card => Number(card.id) === Number(row.rateCardId)) : undefined;
    return byId || allRateCards.find(card =>
      card.category === row.category && card.itemKey === row.itemKey && card.unit === row.unit);
  };

  const transportSaveFields = (row: DiscoveredItem | ManualRow) => {
    if (row.category !== "transport") return {};
    const card = findTransportCard(row);
    if (!card) return {};
    return {
      ...(card.notes !== undefined ? { notes: card.notes } : {}),
    };
  };

  const saveTransportSetup = async (fields: TransportRateFields) => {
    if (!setupRow) return;
    let row = setupRow;
    const vendor = selectedVendor;
    let card = findTransportCard(row);
    if (row.category === "transport" && "isNewMaterialTransport" in row && row.isNewMaterialTransport && !card) {
      if (!selectedVendorMaster) throw new Error("Choose a Vendor Master record before adding a transport rate.");
      if (!(Number(fields.ratePerKm) > 0) || !(Number(fields.leadDistanceKm) > 0) || !(Number(fields.payloadMt) > 0)) {
        throw new Error("Enter a positive rate, one-way lead and payload.");
      }
      const createResponse = await apiRequest("POST", "/api/vendor-rate-cards", {
        vendorName: selectedVendor,
        vendorId: selectedVendorMaster.id,
        category: "transport",
        itemKey: row.itemKey,
        itemLabel: row.itemLabel,
        unit: "TRIP",
        rate: fields.ratePerKm,
        notes: MANUAL_VENDOR_RATE_CARD_NOTE,
      });
      card = await createResponse.json();
      const updatedRow = { ...row, rateCardId: Number(card.id), isNewMaterialTransport: true } as ManualRow;
      row = updatedRow;
      setSetupRow(current => current && "id" in current && current.id === updatedRow.id ? updatedRow : current);
      queryClient.setQueryData<any[]>(["/api/vendor-rate-cards", vendor], previous => [
        ...(previous ?? []).filter(candidate => Number(candidate.id) !== Number(card.id)),
        card,
      ]);
    }
    if (!card?.id) throw new Error("Rate setup is available only for a saved rate-card row");
    const body = {
      itemKey: card.itemKey,
      ...fields,
    };
    const response = await apiRequest("PATCH", `/api/vendor-rate-cards/${card.id}/transport-setup`, body);
    const saved = await response.json();
    queryClient.setQueryData<any[]>(["/api/vendor-rate-cards", vendor], previous => {
      const nextCard = { ...card, ...body, ...saved };
      return [...(previous ?? []).filter(candidate =>
        Number(candidate.id) !== Number(nextCard.id)), nextCard];
    });
    if (activeVendorRef.current !== vendor) return;
    toast({ title: "Transport rate setup saved" });
  };

  const handleUnitChange = (item: DiscoveredItem, newUnit: string) => {
    const stateKey = rateCardRowStateKey(item);
    setUnitOverrides(prev => ({ ...prev, [stateKey]: newUnit }));
    const parts = item.itemKey.split("_");
    if (parts.length >= 2) {
      parts[parts.length - 1] = newUnit;
      const newKey = parts.join("_");
      const existingCard = allRateCards.find(
        (rc: any) => rc.itemKey.toUpperCase() === newKey.toUpperCase() && rc.category === item.category && rc.unit === newUnit
      );
      if (existingCard && Number(existingCard.rate) > 0) {
        setRates(prev => ({ ...prev, [stateKey]: Number(existingCard.rate) }));
      } else {
        setRates(prev => {
          const updated = { ...prev };
          delete updated[stateKey];
          return updated;
        });
      }
    }
  };

  const handleAddEquipmentRow = () => {
    if (!addEqType || !addEqMode) {
      toast({ title: "Select machine type and billing mode", variant: "destructive" });
      return;
    }
    const mode = BILLING_MODES.find(m => m.value === addEqMode);
    const unit = mode?.unit || "HRS";
    const machine = normalizeItemName(addEqType);
    const key = `EQ_${machine.replace(/\s+/g, "_")}_${unit}`;
    if (hasDuplicateRateCard("equipment", key, unit)) {
      toast({ title: `${addEqType} - ${addEqMode} already exists`, variant: "destructive" });
      return;
    }
    setManualRows(prev => [...prev, {
      id: `manual_eq_${Date.now()}`,
      itemKey: key,
      itemLabel: `${machine} - ${addEqMode}`,
      category: "equipment",
      unit,
      rate: "",
      notes: MANUAL_VENDOR_RATE_CARD_NOTE,
    }]);
    setAddEqType("");
    setAddEqMode("");
    setShowAddEquipment(false);
  };

  const handleAddMaterialRow = () => {
    if (!addMatName || !addMatUnit) {
      toast({ title: "Select material and unit", variant: "destructive" });
      return;
    }
    const material = normalizeItemName(addMatName);
    const unit = addMatUnit.trim().toUpperCase();
    const key = `MAT_${material.replace(/\s+/g, "_")}_${unit}`;
    if (hasDuplicateRateCard("material", key, unit)) {
      toast({ title: `${addMatName} - ${addMatUnit} already exists`, variant: "destructive" });
      return;
    }
    setManualRows(prev => [...prev, {
      id: `manual_mat_${Date.now()}`,
      itemKey: key,
      itemLabel: material,
      category: "material",
      unit,
      rate: "",
      notes: MANUAL_VENDOR_RATE_CARD_NOTE,
    }]);
    setAddMatName("");
    setAddMatUnit("CFT");
    setShowAddMaterial(false);
  };

  const handleAddTransportRow = () => {
    if (addTransKind === "material") {
      if (!addTransMaterial) {
        toast({ title: "Select material", variant: "destructive" });
        return;
      }
      const material = normalizeItemName(addTransMaterial);
      const key = `EQ_${material.replace(/\s+/g, "_")}_TRIP`;
      if (hasDuplicateRateCard("transport", key, "TRIP")) {
        toast({ title: `${material} transport already exists`, variant: "destructive" });
        return;
      }
      if (!canEditRates) {
        setManualRows(prev => [...prev, {
          id: `manual_material_transport_${Date.now()}`,
          itemKey: key,
          itemLabel: `${material} - TRANSPORT`,
          category: "transport",
          unit: "TRIP",
          rate: "",
          notes: MANUAL_VENDOR_RATE_CARD_NOTE,
        }]);
        setAddTransMaterial("");
        setShowAddTransport(false);
        return;
      }
      setSetupRow({
        id: `new_material_transport_${Date.now()}`,
        itemKey: key,
        itemLabel: `${material} - TRANSPORT`,
        category: "transport",
        unit: "TRIP",
        rate: "",
        isNewMaterialTransport: true,
      });
      setAddTransMaterial("");
      setShowAddTransport(false);
      return;
    }
    if (!addTransType || !addTransMode) {
      toast({ title: "Select machine type and billing mode", variant: "destructive" });
      return;
    }
    const machine = normalizeItemName(addTransType);
    const mode = TRANSPORT_MODES.find(m => m.value === addTransMode);
    const unit = mode?.unit || "TRIP";
    const key = `EQ_${machine.replace(/\s+/g, "_")}_${unit}`;
    if (hasDuplicateRateCard("transport", key, unit)) {
      toast({ title: `${machine} - ${addTransMode} already exists`, variant: "destructive" });
      return;
    }
    setManualRows(prev => [...prev, {
      id: `manual_trans_${Date.now()}`,
      itemKey: key,
      itemLabel: `${machine} - ${addTransMode}`,
      category: "transport",
      unit,
      rate: "",
      notes: MANUAL_VENDOR_RATE_CARD_NOTE,
    }]);
    setAddTransType("");
    setAddTransMode("");
    setShowAddTransport(false);
  };

  const handleAddLabourRow = () => {
    if (!addLabCategory) {
      toast({ title: "Select labour category", variant: "destructive" });
      return;
    }
    const cat = addLabCategory.toUpperCase();
    const gender = addLabGender.toUpperCase();
    const key = gender ? `LAB_${cat}_${gender}` : `LAB_${cat}`;
    const label = gender ? `LABOUR ${cat} ${gender}` : `LABOUR ${cat}`;
    if (hasDuplicateRateCard("labour", key, "HEAD-DAY")) {
      toast({ title: `${label} already exists`, variant: "destructive" });
      return;
    }
    setManualRows(prev => [...prev, {
      id: `manual_lab_${Date.now()}`,
      itemKey: key,
      itemLabel: label,
      category: "labour",
      unit: "HEAD-DAY",
      rate: "",
      notes: MANUAL_VENDOR_RATE_CARD_NOTE,
    }]);
    setAddLabCategory("");
    setAddLabGender("");
    setShowAddLabour(false);
  };

  const handleSaveAll = () => {
    if (!selectedVendorMaster) {
      toast({ title: "Choose a Vendor Master record before saving", description: "Add an unknown spelling as an alias or create the vendor first.", variant: "destructive" });
      return;
    }
    const discoveredToSave = (canEditRates ? savedItems : [])
      .filter(item => item.category !== EQUIPMENT_HIRE_RATE_CARD_CATEGORY)
      .map(item => {
      const setupCard = item.category === "transport" ? findTransportCard(item) : undefined;
      const effectiveUnit = hasTransportSetup(setupCard) ? setupCard.unit : getEffectiveUnit(item);
      const effectiveKey = hasTransportSetup(setupCard) ? setupCard.itemKey : getEffectiveKey(item);
      return {
        rateCardId: item.rateCardId,
        category: item.category,
        itemKey: effectiveKey,
        itemLabel: item.itemLabel,
        unit: effectiveUnit,
        rate: parseFloat(String(rates[rateCardRowStateKey(item)] ?? item.rate ?? 0)) || 0,
        ...transportSaveFields(item),
      };
    }).filter(i => i.rate > 0);

    const manualToSave = (canAddRates ? manualRows : []).filter(row =>
      row.category !== EQUIPMENT_HIRE_RATE_CARD_CATEGORY && row.rateCardId == null,
    ).map(row => ({
      vendorName: selectedVendor,
      vendorId: selectedVendorMaster.id,
      category: row.category,
      itemKey: row.itemKey,
      itemLabel: row.itemLabel,
      unit: row.unit,
      rate: parseFloat(String(row.rate || 0)) || 0,
      ...(row.notes !== undefined ? { notes: row.notes } : { notes: MANUAL_VENDOR_RATE_CARD_NOTE }),
      ...transportSaveFields(row),
    })).filter(i => i.rate > 0);

    const allToSave = [...discoveredToSave, ...manualToSave];

    if (allToSave.length === 0) {
      toast({ title: "No rates to save — enter at least one rate", variant: "destructive" });
      return;
    }
    bulkSaveMutation.mutate({
      updates: discoveredToSave.filter(item => item.rateCardId != null),
      creates: manualToSave,
    });
  };

  const handleRemoveManualRow = (row: ManualRow) =>
    setManualRows(previous => previous.filter(candidate => candidate.id !== row.id));

  const toggleSection = (section: string) => {
    setCollapsedSections(prev => ({ ...prev, [section]: !prev[section] }));
  };

  const equipmentItems = useMemo(() => {
    return sortSavedCards(visibleDiscoveredItems.filter(item => {
      if (item.category !== "equipment") return false;
      if (searchFilter && !item.itemLabel.toUpperCase().includes(searchFilter.toUpperCase())) return false;
      return true;
    }));
  }, [visibleDiscoveredItems, searchFilter, showRepeats, repeatOrder]);

  const materialItems = useMemo(() => {
    return sortSavedCards(visibleDiscoveredItems.filter(item => {
      if (item.category !== "material") return false;
      if (searchFilter && !item.itemLabel.toUpperCase().includes(searchFilter.toUpperCase())) return false;
      return true;
    }));
  }, [visibleDiscoveredItems, searchFilter, showRepeats, repeatOrder]);

  const transportItems = useMemo(() => {
    return sortSavedCards(visibleDiscoveredItems.filter(item => {
      if (item.category !== "transport") return false;
      if (searchFilter && !item.itemLabel.toUpperCase().includes(searchFilter.toUpperCase())) return false;
      return true;
    }));
  }, [visibleDiscoveredItems, searchFilter, showRepeats, repeatOrder]);

  const labourItems = useMemo(() => {
    return sortSavedCards(visibleDiscoveredItems.filter(item => {
      if (item.category !== "labour") return false;
      if (searchFilter && !item.itemLabel.toUpperCase().includes(searchFilter.toUpperCase())) return false;
      return true;
    }));
  }, [visibleDiscoveredItems, searchFilter, showRepeats, repeatOrder]);

  const equipmentManualRows = useMemo(() => manualRows.filter(r => r.category === "equipment"), [manualRows]);
  const materialManualRows = useMemo(() => manualRows.filter(r => r.category === "material"), [manualRows]);
  const transportManualRows = useMemo(() => manualRows.filter(r => r.category === "transport"), [manualRows]);
  const labourManualRows = useMemo(() => manualRows.filter(r => r.category === "labour"), [manualRows]);

  const filledCount = useMemo(() => {
    const discoveredFilled = visibleDiscoveredItems.filter(item => parseFloat(String(rates[rateCardRowStateKey(item)])) > 0).length;
    const manualFilled = manualRows.filter(r => parseFloat(String(r.rate)) > 0).length;
    return discoveredFilled + manualFilled;
  }, [rates, manualRows, visibleDiscoveredItems]);

  const materialNameOptions = useMemo(() => {
    const names = [
      ...SITE_MATERIAL_TRIP_MATERIAL_OPTIONS,
      ...plantMaterials
      .map((material: any) => normalizeItemName(String(material.name ?? "")))
      .filter(Boolean),
    ].map(name => normalizeItemName(name)).sort((a, b) => a.localeCompare(b));
    const unique = new Map<string, string>();
    names.forEach((name: string) => {
      if (!unique.has(compactItemName(name))) unique.set(compactItemName(name), name);
    });
    return Array.from(unique.values());
  }, [plantMaterials]);

  const machineTypeOptions = useMemo(() => {
    const names = canonicalTypes
      .map(name => normalizeItemName(name))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    const unique = new Map<string, string>();
    names.forEach(name => {
      if (!unique.has(compactItemName(name))) unique.set(compactItemName(name), name);
    });
    return Array.from(unique.values());
  }, [canonicalTypes]);

  const resetHireCardForm = () => {
    setHireCardType("");
    setHireCardBasis("");
    setHireCardRate("");
    setHireCardDieselScope("vendor");
    setHireCardDieselNorm("");
    setHireCardBata("");
    setEditingHireCardId(null);
    setShowHireCardForm(false);
  };

  const handleSaveEquipmentHireCard = () => {
    if (!selectedVendorMaster || !hireCardType || !hireCardBasis || !(Number(hireCardRate) > 0)) {
      toast({ title: "Choose a vendor, equipment type, rate basis, and positive rate", variant: "destructive" });
      return;
    }
    const requiresNorm = hireCardDieselScope !== "vendor";
    if (requiresNorm && !(Number(hireCardDieselNorm) > 0)) {
      toast({ title: "Enter a positive diesel norm", variant: "destructive" });
      return;
    }
    const itemKey = hireRateCardItemKey(hireCardType, hireCardBasis);
    const unit = hireCardBasis === "daily" ? "DAYS" : hireCardBasis === "hourly" ? "HRS" : "TRIPS";
    const existing = equipmentHireCards.find((card: any) =>
      String(card.itemKey).toUpperCase() === itemKey &&
      String(card.unit).toUpperCase() === unit &&
      String(card.hireBasis).toLowerCase() === hireCardBasis,
    );
    if (existing && Number(existing.id) !== Number(editingHireCardId) &&
        !window.confirm(`A ${hireCardBasis} hire card already exists for ${hireCardType}. Update it?`)) return;
    hireCardMutation.mutate({
      vendorName: selectedVendorMaster.name,
      vendorId: selectedVendorMaster.id,
      category: EQUIPMENT_HIRE_RATE_CARD_CATEGORY,
      itemKey,
      itemLabel: `${hireCardType} · ${hireCardBasis}`,
      unit,
      rate: Number(hireCardRate),
      hireBasis: hireCardBasis,
      hireDieselScope: hireCardDieselScope,
      hireDieselNorm: requiresNorm ? Number(hireCardDieselNorm) : null,
      hireDieselNormUnit: requiresNorm ? usualHireDieselNormUnit(hireCardType) : null,
      hireOperatorBata: hireCardBata === "" ? null : Number(hireCardBata),
    });
  };

  const editEquipmentHireCard = (card: any) => {
    setHireCardType(String(card.itemLabel || "").split(" · ")[0] || "");
    setHireCardBasis(String(card.hireBasis || "").toLowerCase() as NonMonthlyHireBasis);
    setHireCardRate(String(card.rate ?? ""));
    setHireCardDieselScope(String(card.hireDieselScope || "vendor").toLowerCase());
    setHireCardDieselNorm(card.hireDieselNorm == null ? "" : String(card.hireDieselNorm));
    setHireCardBata(card.hireOperatorBata == null ? "" : String(card.hireOperatorBata));
    setEditingHireCardId(Number(card.id));
    setShowHireCardForm(true);
  };

  const hasDuplicateRateCard = (category: string, itemKey: string, unit: string) => {
    const identity = normalizeDuplicateIdentity(category, itemKey, unit);
    return savedItems.some(item => normalizeDuplicateIdentity(item.category, item.itemKey, item.unit) === identity) ||
      manualRows.some(row => normalizeDuplicateIdentity(row.category, row.itemKey, row.unit) === identity);
  };

  const renderItemRow = (item: DiscoveredItem, idx: number) => {
    const isLegacyHireRate = item.category === "equipment" && hasEquipmentHireCardForItem(item);
    return (
    <tr key={item.rateCardId ?? item.itemKey} className={`border-t hover:bg-muted/30 ${isLegacyHireRate ? "bg-muted/50 text-muted-foreground" : ""}`} data-testid={`row-discovered-item-${idx}`}>
      <td className="px-3 py-2">
        <div className="flex items-start gap-2">
          {item.rateCardId != null && <input
            type="checkbox"
            aria-label={`Select ${item.itemLabel}`}
            checked={selectedCardIds.has(item.rateCardId)}
            onChange={event => toggleCardSelection(item.rateCardId!, event.target.checked)}
            data-testid={`checkbox-rate-card-${item.rateCardId}`}
          />}
          <div className="font-medium text-sm">
            {item.itemLabel}
            {isLegacyHireRate && <p className="mt-1 text-xs font-normal text-muted-foreground">Old rate – not used for hire bills</p>}
            {showRepeats && item.rateCardId != null && repeatCardIds.has(item.rateCardId) &&
              <Badge variant="outline" className="ml-2 text-[10px]">Repeat</Badge>}
            {isVendorMastersFetched && !isCardLinkedToVendorMaster(item) &&
              <Badge variant="outline" className="ml-2 text-[10px] text-amber-700">Not in Vendor Master</Badge>}
          </div>
        </div>
      </td>
      <td className="px-3 py-2">
        {item.category === "transport" && hasTransportSetup(findTransportCard(item)) ? (
          <span className="text-sm font-mono px-2 py-1 bg-muted rounded" title="Derived display unit; saved identity is unchanged">TRIP</span>
        ) : <Select value={getEffectiveUnit(item)} onValueChange={(v) => handleUnitChange(item, v)}>
          <SelectTrigger className="h-8 w-24 text-sm" data-testid={`select-unit-${idx}`} disabled={!canEditRates}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {UNIT_OPTIONS.map(u => (
              <SelectItem key={u} value={u}>{u}</SelectItem>
            ))}
          </SelectContent>
        </Select>}
      </td>
      <td className="px-3 py-2">
        {item.category === "transport" && hasTransportSetup(findTransportCard(item)) ? (
          <TransportRateBasis fields={findTransportCard(item)} />
        ) : <Input
          type="number"
          step="0.01"
          min="0"
          value={rates[rateCardRowStateKey(item)] ?? item.rate ?? ""}
          disabled={!canEditRates}
          onChange={e => setRates(prev => ({ ...prev, [rateCardRowStateKey(item)]: e.target.value }))}
          onWheel={e => (e.target as HTMLInputElement).blur()}
          placeholder="0.00"
          className="text-right font-mono w-full"
          data-testid={`input-rate-${idx}`}
        />}
        {item.category === "transport" && <Button type="button" size="sm" variant="outline" className="mt-1.5 h-7 text-xs" onClick={() => setSetupRow(item)} aria-label={`Rate setup for ${item.itemLabel}`} title={!findTransportCard(item) ? "Available only for an existing saved rate-card row; setup never creates rows" : undefined} hidden={!canEditRates} disabled={!isRateCardsFetched || bulkSaveMutation.isPending || !findTransportCard(item)}>RATE SETUP</Button>}
      </td>
      <td className="px-3 py-2 w-16">
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-destructive"
          hidden={!canCancelRates}
          disabled={deleteSavedCardMutation.isPending || bulkDeleteMutation.isPending}
          aria-label={`Remove saved rate for ${item.itemLabel}`}
          title="Delete this rate card"
          onClick={() => handleDeleteSavedCard(item)}
          data-testid={`button-remove-discovered-${idx}`}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </td>
    </tr>
    );
  };

  const renderManualRow = (row: ManualRow, idx: number) => (
    <tr key={row.id} className="border-t hover:bg-muted/30 bg-green-50/50 dark:bg-green-900/10" data-testid={`row-manual-${row.category}-${idx}`}>
      <td className="px-3 py-2">
        <div className="font-medium text-sm flex items-center gap-2">
          {row.itemLabel}
          <Badge variant="outline" className="text-xs bg-green-100 text-green-700 border-green-300 no-default-hover-elevate no-default-active-elevate">NEW</Badge>
        </div>
      </td>
      <td className="px-3 py-2">
        <span className="text-sm font-mono px-2 py-1 bg-muted rounded">{row.category === "transport" && hasTransportSetup(findTransportCard(row)) ? "TRIP" : row.unit}</span>
      </td>
      <td className="px-3 py-2">
        {row.category === "transport" && hasTransportSetup(findTransportCard(row)) ? (
          <TransportRateBasis fields={findTransportCard(row)} />
        ) : <Input
          type="number"
          step="0.01"
          min="0"
          value={row.rate}
          disabled={!canAddRates}
          onChange={e => {
            const val = e.target.value;
            setManualRows(prev => prev.map(r => r.id === row.id ? { ...r, rate: val } : r));
          }}
          onWheel={e => (e.target as HTMLInputElement).blur()}
          placeholder="0.00"
          className="text-right font-mono w-full"
          data-testid={`input-manual-rate-${row.category}-${idx}`}
        />}
        {row.category === "transport" && <Button type="button" size="sm" variant="outline" className="mt-1.5 h-7 text-xs" onClick={() => setSetupRow(row)} aria-label={`Rate setup for ${row.itemLabel}`} title={!findTransportCard(row) ? "Available only for an existing saved rate-card row; setup never creates rows" : undefined} hidden={!canEditRates} disabled={!isRateCardsFetched || bulkSaveMutation.isPending || !findTransportCard(row)}>RATE SETUP</Button>}
      </td>
      <td className="px-3 py-2 w-16 text-center">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="text-destructive hover:text-destructive"
          title="Remove manual rate-card row"
          aria-label={`Remove ${row.itemLabel}`}
          data-testid={`button-remove-manual-${row.category}-${idx}`}
          onClick={() => handleRemoveManualRow(row)}
        >
          <Trash2 className="w-4 h-4" />
        </Button>
      </td>
    </tr>
  );

  const renderSectionHeader = (title: string, category: string, count: number, badgeClass: string) => (
    <div
      className="flex items-center justify-between px-3 py-2 bg-muted/60 cursor-pointer select-none"
      onClick={() => toggleSection(category)}
      data-testid={`section-header-${category}`}
    >
      <div className="flex items-center gap-2">
        <Badge variant="outline" className={`text-[12px] ${badgeClass} no-default-hover-elevate no-default-active-elevate`}>
          {title}
        </Badge>
        <span className="text-sm text-muted-foreground">{count} item(s)</span>
      </div>
      <div className="flex items-center gap-3">
        {sectionCardIds(category).length > 0 && <label className="flex items-center gap-1 text-xs" onClick={event => event.stopPropagation()}>
          <input type="checkbox" aria-label={`Select all in ${title}`} checked={sectionFullySelected(category)}
            onChange={() => toggleSectionSelection(category)} />
          Select all in this section
        </label>}
        {collapsedSections[category] ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
      </div>
    </div>
  );

  if (!canViewRateCards) {
    return <div role="alert" className="mx-auto max-w-md py-20 text-center">
      <h2 className="text-xl font-semibold">No access</h2>
      <p className="mt-2 text-sm text-muted-foreground">Rate cards View access is required.</p>
    </div>;
  }

  return (
    <div className="max-w-5xl mx-auto space-y-4 p-4">
      {setupRow && <TransportRateSetup
        key={`${selectedVendor}:${setupRow.itemKey}`}
        label={setupRow.itemLabel}
        fields={findTransportCard(setupRow)}
        requireRateAndLead={!!("isNewMaterialTransport" in setupRow && setupRow.isNewMaterialTransport)}
        onSave={saveTransportSetup}
        onClose={() => setSetupRow(null)}
      />}
      <div className="flex items-center gap-4 flex-wrap">
        {onReturnToDraft ? (
          <Button variant="ghost" onClick={onReturnToDraft} data-testid="button-back-rate-cards">
            <ChevronLeft className="w-5 h-5" /> BACK TO BILL
          </Button>
        ) : <Link href={_backHref}>
          <Button variant="ghost" size="icon" data-testid="button-back-rate-cards">
            <ChevronLeft className="w-5 h-5" />
          </Button>
        </Link>}
        <h1 className="text-xl font-bold" data-testid="text-rate-cards-title">VENDOR RATE CARDS</h1>
      </div>

      <Card>
        <CardContent className="pt-4 space-y-3">
          <div>
            <Label className="text-sm uppercase font-semibold">Vendor master (preferred)</Label>
            <Select value={selectedVendorMaster ? String(selectedVendorMaster.id) : "unmatched"} onValueChange={value => {
              const vendor = vendorMasters.find(candidate => String(candidate.id) === value);
              if (vendor) resetSelectedVendorData(vendor.name);
            }}>
              <SelectTrigger data-testid="select-vendor-master">
                <SelectValue placeholder="Choose a Vendor Master record..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unmatched">Select a Vendor Master record</SelectItem>
                {vendorMasters.filter(vendor => vendor.isActive !== false).map(vendor => (
                  <SelectItem key={vendor.id} value={String(vendor.id)} className="entity-name">{vendor.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Label htmlFor="input-rate-card-vendor-name" className="mt-3 block text-xs text-muted-foreground">Name or known alias</Label>
            <Input id="input-rate-card-vendor-name" value={vendorNameInput} onChange={event => {
              const value = event.target.value.toUpperCase();
              setVendorNameInput(value);
            }} onBlur={() => {
              const value = vendorNameInput.trim();
              if (value && value !== selectedVendor) resetSelectedVendorData(value);
            }} placeholder="Type a vendor name or alias" data-testid="input-rate-card-vendor-name" />
            <Label className="mt-3 block text-xs text-muted-foreground">Saved vendor-name suggestions</Label>
            <Select value="" onValueChange={resetSelectedVendorData}>
              <SelectTrigger data-testid="select-saved-vendor-suggestion">
                <SelectValue placeholder="Choose a saved name..." />
              </SelectTrigger>
              <SelectContent>
                {vendorNames.map(vendorName => (
                  <SelectItem key={vendorName} value={vendorName} className="entity-name">{vendorName}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedVendor && !selectedVendorMaster && (
              <div role="alert" className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <p className="font-medium">“{selectedVendor}” is not uniquely linked to the Vendor Master.</p>
                <p className="mt-1 text-xs">Add it as an alias of an existing vendor or create a new vendor before saving.</p>
                <div className="mt-2 flex gap-2">
                  <a className="inline-flex items-center rounded-md border px-3 py-1.5 text-xs font-medium" href="/plant/vendor-bills" target="_blank" rel="noreferrer">Manage aliases</a>
                  <a className="inline-flex items-center rounded-md border px-3 py-1.5 text-xs font-medium" href="/masters/vendors" target="_blank" rel="noreferrer">Create vendor</a>
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {selectedVendor && !isRateCardsFetched && (
        <div className="flex justify-center py-8">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span className="ml-2 text-sm text-muted-foreground">Loading saved rate cards for {selectedVendor}...</span>
        </div>
      )}

      {selectedVendor && isRateCardsFetched && (
        <>
          <Card>
            <CardContent className="pt-4">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold">{visibleDiscoveredItems.length + manualRows.length} SAVED / NEW ITEMS</span>
                  <Badge variant="outline" className="text-[12px] bg-green-600 text-white border-green-700 no-default-hover-elevate no-default-active-elevate">
                    {filledCount} RATES SET
                  </Badge>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={showRepeats} onChange={event => setShowRepeats(event.target.checked)} data-testid="checkbox-show-repeats" />
                    Show repeats
                  </label>
                  {canCancelRates && selectedCardIds.size > 0 && <Button type="button" variant="destructive"
                    onClick={handleDeleteSelectedCards} disabled={bulkDeleteMutation.isPending || deleteSavedCardMutation.isPending}
                    data-testid="button-delete-selected-rate-cards">
                    {bulkDeleteMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : `Delete selected (${selectedCardIds.size})`}
                  </Button>}
                  <div className="relative">
                    <Search className="absolute left-2 top-2.5 w-4 h-4 text-muted-foreground" />
                    <Input
                      placeholder="Search items..."
                      value={searchFilter}
                      onChange={e => setSearchFilter(e.target.value)}
                      className="pl-8 uppercase w-48"
                      data-testid="input-search-items"
                    />
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* EQUIPMENT SECTION */}
          <Card>
            <CardContent className="p-0 overflow-x-auto">
              {renderSectionHeader("EQUIPMENT", "equipment", equipmentItems.length + equipmentManualRows.length + equipmentHireCards.length, getCategoryBadgeClass("equipment"))}
              {!collapsedSections["equipment"] && (
                <>
                  <div className="border-b p-3 space-y-3" data-testid="equipment-hire-rate-card-section">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <p className="text-xs font-semibold uppercase text-muted-foreground">Equipment hire cards</p>
                      {equipmentHireCards.length > 0 && <label className="flex items-center gap-1 text-xs">
                        <input type="checkbox" aria-label="Select all in Equipment hire" checked={sectionFullySelected(EQUIPMENT_HIRE_RATE_CARD_CATEGORY)}
                          onChange={() => toggleSectionSelection(EQUIPMENT_HIRE_RATE_CARD_CATEGORY)} />
                        Select all
                      </label>}
                    </div>
                    {equipmentHireCards.length === 0 ? <p className="text-sm text-muted-foreground">No hire cards yet.</p> : (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[1200px] text-sm">
                          <thead className="bg-muted/30">
                            <tr>
                              <th className="px-2 py-2 text-left">Machine</th>
                              <th className="px-2 py-2 text-left">Basis</th>
                              <th className="px-2 py-2 text-right">Rate ₹</th>
                              <th className="px-2 py-2 text-left">Unit</th>
                              <th className="px-2 py-2 text-left">Diesel</th>
                              <th className="px-2 py-2 text-left">Norm</th>
                              <th className="px-2 py-2 text-right">Bata ₹/day</th>
                              <th className="px-2 py-2 text-left">Saved by · time</th>
                              <th className="px-2 py-2 text-right">Edit</th>
                              <th className="px-2 py-2 text-right">Delete</th>
                            </tr>
                          </thead>
                          <tbody>
                            {equipmentHireCards.map((card: any) => (
                              <tr key={card.id} className="border-t" data-testid={`hire-rate-card-${card.id}`}>
                                <td className="px-2 py-2 font-medium">
                                  <div className="flex items-center gap-2">
                                    <input type="checkbox" aria-label={`Select ${card.itemLabel}`}
                                      checked={selectedCardIds.has(Number(card.id))}
                                      onChange={event => toggleCardSelection(Number(card.id), event.target.checked)}
                                      data-testid={`checkbox-rate-card-${card.id}`} />
                                    <span>{String(card.itemLabel || "").split(" · ")[0]}</span>
                                    {showRepeats && repeatCardIds.has(Number(card.id)) && <Badge variant="outline" className="text-[10px]">Repeat</Badge>}
                                    {isVendorMastersFetched && !isCardLinkedToVendorMaster(card) && <Badge variant="outline" className="text-[10px] text-amber-700">Not in Vendor Master</Badge>}
                                  </div>
                                </td>
                                <td className="px-2 py-2 capitalize">{String(card.hireBasis || "").toLowerCase()}</td>
                                <td className="px-2 py-2 text-right tabular-nums">₹{Number(card.rate).toLocaleString("en-IN")}</td>
                                <td className="px-2 py-2">{card.unit}</td>
                                <td className="px-2 py-2">{card.hireDieselScope === "hlc" ? "HLC gives" : card.hireDieselScope === "vendor_hlc_norm" ? "Vendor fills; HLC repays" : "Vendor bears"}</td>
                                <td className="px-2 py-2">{card.hireDieselNorm == null ? "—" : `${card.hireDieselNorm} ${card.hireDieselNormUnit || ""}`}</td>
                                <td className="px-2 py-2 text-right tabular-nums">{card.hireOperatorBata == null ? "—" : `₹${Number(card.hireOperatorBata).toLocaleString("en-IN")}`}</td>
                                <td className="px-2 py-2 text-xs text-muted-foreground">
                                  {card.hireTermsUpdatedBy || "—"} · {card.updatedAt
                                    ? new Date(card.updatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
                                    : "time not recorded"}
                                </td>
                                <td className="px-2 py-2 text-right">
                                  <Button type="button" size="sm" variant="outline" onClick={() => editEquipmentHireCard(card)} hidden={!canEditRates}>Edit</Button>
                                </td>
                                <td className="px-2 py-2 text-right">
                                  <Button type="button" size="icon" variant="ghost" className="text-destructive" aria-label={`Delete ${card.itemLabel}`}
                                    hidden={!canCancelRates} disabled={deleteSavedCardMutation.isPending || bulkDeleteMutation.isPending}
                                    onClick={() => handleDeleteSavedCard({
                                      itemKey: card.itemKey, itemLabel: card.itemLabel, category: card.category, unit: card.unit,
                                      rate: Number(card.rate), rateCardId: Number(card.id), vendorId: card.vendorId, vendorName: card.vendorName,
                                    })}>
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {showHireCardForm && (
                      <div className="space-y-3 rounded border bg-background p-3" data-testid="equipment-hire-rate-card-form">
                        <p className="text-xs font-semibold uppercase text-muted-foreground">{editingHireCardId != null ? "Edit hire card" : "New hire card"}</p>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          <div className="space-y-1">
                            <Label>Vendor</Label>
                            <Select value={selectedVendorMaster ? String(selectedVendorMaster.id) : ""} onValueChange={value => {
                              const vendor = vendorMasters.find(candidate => String(candidate.id) === value);
                              if (vendor) resetSelectedVendorData(vendor.name);
                            }}>
                              <SelectTrigger data-testid="select-hire-card-vendor"><SelectValue placeholder="Choose Vendor Master" /></SelectTrigger>
                              <SelectContent>{vendorMasters.filter(vendor => vendor.isActive !== false).map(vendor =>
                                <SelectItem key={vendor.id} value={String(vendor.id)}>{vendor.name}</SelectItem>,
                              )}</SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label>Equipment type</Label>
                            <Select value={hireCardType} onValueChange={setHireCardType}>
                              <SelectTrigger data-testid="select-hire-card-equipment-type"><SelectValue placeholder="Choose equipment type" /></SelectTrigger>
                              <SelectContent>{machineTypeOptions.map(type => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label>Rate basis</Label>
                            <Select value={hireCardBasis} onValueChange={value => setHireCardBasis(value as NonMonthlyHireBasis)}>
                              <SelectTrigger data-testid="select-hire-card-basis"><SelectValue placeholder="Choose basis" /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="daily">Daily</SelectItem>
                                <SelectItem value="hourly">Hourly</SelectItem>
                                <SelectItem value="trip">Trip</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label>Rate (₹)</Label>
                            <Input type="number" min="0" step="0.01" value={hireCardRate} onChange={event => setHireCardRate(event.target.value)} data-testid="input-hire-card-rate" />
                          </div>
                          <div className="space-y-1">
                            <Label>Diesel scope</Label>
                            <Select value={hireCardDieselScope} onValueChange={setHireCardDieselScope}>
                              <SelectTrigger data-testid="select-hire-card-diesel-scope"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="vendor">Vendor bears</SelectItem>
                                <SelectItem value="hlc">HLC gives</SelectItem>
                                <SelectItem value="vendor_hlc_norm">Vendor fills, HLC repays at norm</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          {hireCardDieselScope !== "vendor" && <div className="space-y-1">
                            <Label>Diesel norm ({usualHireDieselNormUnit(hireCardType)})</Label>
                            <Input type="number" min="0" step="0.01" value={hireCardDieselNorm} onChange={event => setHireCardDieselNorm(event.target.value)} data-testid="input-hire-card-diesel-norm" />
                          </div>}
                          <div className="space-y-1">
                            <Label>Operator / driver bata (₹ per day)</Label>
                            <Input type="number" min="0" step="0.01" value={hireCardBata} onChange={event => setHireCardBata(event.target.value)} data-testid="input-hire-card-bata" />
                          </div>
                        </div>
                        <div className="flex gap-2">
                          <Button type="button" onClick={handleSaveEquipmentHireCard}
                            disabled={(editingHireCardId != null ? !canEditRates : !canAddRates) || hireCardMutation.isPending}
                            data-testid="button-save-equipment-hire-card">
                            {hireCardMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : editingHireCardId ? "Update card" : "Save card"}
                          </Button>
                          <Button type="button" variant="outline" onClick={resetHireCardForm}>Cancel</Button>
                        </div>
                      </div>
                    )}
                  </div>
                  <table className="w-full text-sm">
                    <thead className="bg-muted/30">
                      <tr>
                        <th className="px-3 py-2 text-left text-sm">MACHINE TYPE — BILLING MODE</th>
                        <th className="px-3 py-2 text-left text-sm w-28">UNIT</th>
                        <th className="px-3 py-2 text-right text-sm w-36">RATE (₹)</th>
                        <th className="px-3 py-2 text-center text-sm w-16">REMOVE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {equipmentItems.map((item, idx) => renderItemRow(item, idx))}
                      {equipmentManualRows.map((row, idx) => renderManualRow(row, idx))}
                      {equipmentItems.length === 0 && equipmentManualRows.length === 0 && (
                        <tr><td colSpan={4} className="px-3 py-4 text-center text-muted-foreground text-sm">No rate cards yet. Use ADD ROW to add one.</td></tr>
                      )}
                    </tbody>
                  </table>
                  <div className="px-3 py-2 border-t">
                    <Button variant="outline" size="sm" onClick={() => { resetHireCardForm(); setShowHireCardForm(true); }}
                      data-testid="button-add-equipment-row" hidden={!canAddRates}>
                      <Plus className="w-3 h-3 mr-1" /> ADD ROW
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* MATERIALS SECTION */}
          <Card>
            <CardContent className="p-0 overflow-x-auto">
              {renderSectionHeader("MATERIALS", "material", materialItems.length + materialManualRows.length, getCategoryBadgeClass("material"))}
              {!collapsedSections["material"] && (
                <>
                  <table className="w-full text-sm">
                    <thead className="bg-muted/30">
                      <tr>
                        <th className="px-3 py-2 text-left text-sm">MATERIAL NAME</th>
                        <th className="px-3 py-2 text-left text-sm w-28">UNIT</th>
                        <th className="px-3 py-2 text-right text-sm w-36">RATE (₹)</th>
                        <th className="px-3 py-2 text-center text-sm w-16">REMOVE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {materialItems.map((item, idx) => renderItemRow(item, idx))}
                      {materialManualRows.map((row, idx) => renderManualRow(row, idx))}
                      {materialItems.length === 0 && materialManualRows.length === 0 && (
                        <tr><td colSpan={4} className="px-3 py-4 text-center text-muted-foreground text-sm">No rate cards yet. Use ADD ROW to add one.</td></tr>
                      )}
                    </tbody>
                  </table>
                  <div className="px-3 py-2 border-t">
                    {!showAddMaterial ? (
                      <Button variant="outline" size="sm" onClick={() => setShowAddMaterial(true)} data-testid="button-add-material-row" hidden={!canAddRates}>
                        <Plus className="w-3 h-3 mr-1" /> ADD ROW
                      </Button>
                    ) : (
                      <div className="flex items-end gap-2 flex-wrap">
                        <div className="space-y-1">
                          <Label className="text-[12px] uppercase">Material</Label>
                          <Select value={addMatName} onValueChange={setAddMatName}>
                            <SelectTrigger className="w-48 h-8 text-sm" data-testid="select-add-mat-name" disabled={plantMaterialsError}>
                              <SelectValue placeholder="Select material..." />
                            </SelectTrigger>
                            <SelectContent>
                              {materialNameOptions.map((m: string) => (
                                <SelectItem key={m} value={m}>{m}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {plantMaterialsError && <p role="alert" className="text-sm text-destructive">Couldn't load materials</p>}
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[12px] uppercase">Unit</Label>
                          <Select value={addMatUnit} onValueChange={setAddMatUnit}>
                            <SelectTrigger className="w-28 h-8 text-sm" data-testid="select-add-mat-unit">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {UNIT_OPTIONS.map(u => (
                                <SelectItem key={u} value={u}>{u}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <Button size="sm" onClick={handleAddMaterialRow} data-testid="button-confirm-add-material" hidden={!canAddRates}>ADD</Button>
                        <Button variant="ghost" size="sm" onClick={() => { setShowAddMaterial(false); setAddMatName(""); setAddMatUnit("CFT"); }}>CANCEL</Button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* TRANSPORT SECTION */}
          <Card>
            <CardContent className="p-0 overflow-x-auto">
              {renderSectionHeader("TRANSPORT", "transport", transportItems.length + transportManualRows.length, getCategoryBadgeClass("transport"))}
              {!collapsedSections["transport"] && (
                <>
                  <table className="w-full text-sm">
                    <thead className="bg-muted/30">
                      <tr>
                        <th className="px-3 py-2 text-left text-sm">MACHINE TYPE — BILLING MODE</th>
                        <th className="px-3 py-2 text-left text-sm w-28">UNIT</th>
                        <th className="px-3 py-2 text-right text-sm w-36">RATE (₹)</th>
                        <th className="px-3 py-2 text-center text-sm w-16">REMOVE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {transportItems.map((item, idx) => renderItemRow(item, idx))}
                      {transportManualRows.map((row, idx) => renderManualRow(row, idx))}
                      {transportItems.length === 0 && transportManualRows.length === 0 && (
                        <tr><td colSpan={4} className="px-3 py-4 text-center text-muted-foreground text-sm">No rate cards yet. Use ADD ROW to add one.</td></tr>
                      )}
                    </tbody>
                  </table>
                  <div className="px-3 py-2 border-t">
                    <div className="text-[12px] text-muted-foreground mb-1">TRIP rates use lead distance x 2 (one-way to two-way)</div>
                    {!showAddTransport ? (
                      <Button variant="outline" size="sm" onClick={() => setShowAddTransport(true)} data-testid="button-add-transport-row" hidden={!canAddRates}>
                        <Plus className="w-3 h-3 mr-1" /> ADD ROW
                      </Button>
                    ) : (
                      <div className="flex items-end gap-2 flex-wrap">
                        <div className="space-y-1">
                          <Label className="text-[12px] uppercase">Transport type</Label>
                          <Select value={addTransKind} onValueChange={(value: "machine" | "material") => setAddTransKind(value)}>
                            <SelectTrigger className="w-44 h-8 text-sm" data-testid="select-add-transport-kind">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="machine">Machine type</SelectItem>
                              <SelectItem value="material">By material</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        {addTransKind === "machine" ? (
                          <>
                            <div className="space-y-1">
                              <Label className="text-[12px] uppercase">Machine type</Label>
                              <Select value={addTransType} onValueChange={setAddTransType}>
                                <SelectTrigger className="w-44 h-8 text-sm" data-testid="select-add-trans-type">
                                  <SelectValue placeholder="Select type..." />
                                </SelectTrigger>
                                <SelectContent>
                                  {machineTypeOptions.map(t => (
                                    <SelectItem key={t} value={t}>{t}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[12px] uppercase">Billing mode</Label>
                              <Select value={addTransMode} onValueChange={setAddTransMode}>
                                <SelectTrigger className="w-40 h-8 text-sm" data-testid="select-add-trans-mode">
                                  <SelectValue placeholder="Select mode..." />
                                </SelectTrigger>
                                <SelectContent>
                                  {TRANSPORT_MODES.map(m => (
                                    <SelectItem key={m.value} value={m.value}>{m.value} ({m.unit})</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="space-y-1">
                              <Label className="text-[12px] uppercase">Material</Label>
                              <Select value={addTransMaterial} onValueChange={setAddTransMaterial}>
                                <SelectTrigger className="w-48 h-8 text-sm" data-testid="select-add-trans-material" disabled={plantMaterialsError}>
                                  <SelectValue placeholder="Select material..." />
                                </SelectTrigger>
                                <SelectContent>
                                  {materialNameOptions.map(material => (
                                    <SelectItem key={material} value={material} className="entity-name">{material}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                                {plantMaterialsError && <p role="alert" className="text-sm text-destructive">Couldn't load materials</p>}
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[12px] uppercase">Basis</Label>
                              <span className="inline-flex h-8 items-center rounded border px-3 text-sm">Per km (payload)</span>
                            </div>
                          </>
                        )}
                        <Button size="sm" onClick={handleAddTransportRow} data-testid="button-confirm-add-transport" hidden={!canAddRates}>
                          {addTransKind === "material" && canEditRates ? "SET UP RATE" : "ADD"}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => {
                          setShowAddTransport(false);
                          setAddTransType("");
                          setAddTransMode("");
                          setAddTransMaterial("");
                        }}>CANCEL</Button>
                      </div>
                    )}
                  </div>
                </>
              )}

              {renderSectionHeader("LABOUR", "labour", labourItems.length + labourManualRows.length, getCategoryBadgeClass("labour"))}
              {!collapsedSections["labour"] && (
                <>
                  <table className="w-full text-sm">
                    <thead className="bg-muted/30">
                      <tr>
                        <th className="px-3 py-2 text-left text-sm">LABOUR CATEGORY [GENDER]</th>
                        <th className="px-3 py-2 text-left text-sm w-28">UNIT</th>
                        <th className="px-3 py-2 text-right text-sm w-36">RATE (₹ / HEAD-DAY)</th>
                        <th className="px-3 py-2 text-center text-sm w-16">REMOVE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {labourItems.map((item, idx) => renderItemRow(item, idx))}
                      {labourManualRows.map((row, idx) => renderManualRow(row, idx))}
                      {labourItems.length === 0 && labourManualRows.length === 0 && (
                        <tr><td colSpan={4} className="px-3 py-4 text-center text-muted-foreground text-sm">No rate cards yet. Use ADD ROW to add one.</td></tr>
                      )}
                    </tbody>
                  </table>
                  <div className="px-3 py-2 border-t">
                    <div className="text-[12px] text-muted-foreground mb-1">Rate per head per day. Add gender only if rates differ by gender; otherwise leave blank for combined rate.</div>
                    {!showAddLabour ? (
                      <Button variant="outline" size="sm" onClick={() => setShowAddLabour(true)} data-testid="button-add-labour-row" hidden={!canAddRates}>
                        <Plus className="w-3 h-3 mr-1" /> ADD ROW
                      </Button>
                    ) : (
                      <div className="flex items-end gap-2 flex-wrap">
                        <div className="space-y-1">
                          <Label className="text-[12px] uppercase">Labour category</Label>
                          <Select value={addLabCategory} onValueChange={setAddLabCategory}>
                            <SelectTrigger className="w-44 h-8 text-sm" data-testid="select-add-lab-category">
                              <SelectValue placeholder="Select category..." />
                            </SelectTrigger>
                            <SelectContent>
                              {LABOUR_CATEGORIES.map(c => (
                                <SelectItem key={c} value={c}>{c}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[12px] uppercase">Gender (optional)</Label>
                          <Select value={addLabGender || "ANY"} onValueChange={(v) => setAddLabGender(v === "ANY" ? "" : v)}>
                            <SelectTrigger className="w-36 h-8 text-sm" data-testid="select-add-lab-gender">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="ANY">ANY (combined)</SelectItem>
                              <SelectItem value="MALE">MALE</SelectItem>
                              <SelectItem value="FEMALE">FEMALE</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <Button size="sm" onClick={handleAddLabourRow} data-testid="button-confirm-add-labour" hidden={!canAddRates}>ADD</Button>
                        <Button variant="ghost" size="sm" onClick={() => { setShowAddLabour(false); setAddLabCategory(""); setAddLabGender(""); }}>CANCEL</Button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <div className="flex justify-end">
            <Button
              size="lg"
              onClick={handleSaveAll}
              hidden={!canAddRates && !canEditRates}
              disabled={bulkSaveMutation.isPending || deleteSavedCardMutation.isPending}
              data-testid="button-save-all-rates"
            >
              {bulkSaveMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
              SAVE ALL RATES
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
