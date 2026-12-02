export type EquipmentUsageWorkflowState =
  | "sent_to_site"
  | "running"
  | "awaiting_verification"
  | "verified";

export function hasEquipmentUsageClosingEvidence(value: {
  endTime?: string | null;
  closingReading?: number | string | null;
  closingDipCm?: number | string | null;
}): boolean {
  return Boolean(value.endTime?.trim()) ||
    value.closingReading != null && value.closingReading !== "" ||
    value.closingDipCm != null && value.closingDipCm !== "";
}

export function equipmentUsageWorkflowState(value: {
  status?: string | null;
  verificationStatus?: string | null;
}): EquipmentUsageWorkflowState {
  if (value.status === "open") return "sent_to_site";
  if (value.verificationStatus === "running") return "running";
  if (value.verificationStatus === "verified") return "verified";
  return "awaiting_verification";
}
