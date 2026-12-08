export type RecordedBillTrip = {
  id: number;
  date: string | Date;
  equipmentId: number | null;
  registrationNumber: string | null;
  source: "site_material_trips" | "truck_dispatches";
};

export const normalizeEquipmentRegistration = (value: unknown) =>
  String(value || "").toUpperCase().replace(/[\s-]/g, "");

const dateKey = (value: string | Date) =>
  value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);

/** Count each recorded row once when either its fleet link or registration matches. */
export function countRecordedTripsByDate(
  records: RecordedBillTrip[],
  equipmentId: number,
  registrationNumber: string | null | undefined,
  periodFrom: string,
  periodTo: string,
): Record<string, number> {
  const normalizedRegistration = normalizeEquipmentRegistration(registrationNumber);
  const seen = new Set<string>();
  const counts: Record<string, number> = {};
  for (const record of records) {
    const date = dateKey(record.date);
    if (date < periodFrom || date > periodTo) continue;
    if (Number(record.equipmentId) !== equipmentId &&
      (!normalizedRegistration ||
        normalizeEquipmentRegistration(record.registrationNumber) !== normalizedRegistration)) continue;
    const identity = `${record.source}:${record.id}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    counts[date] = (counts[date] || 0) + 1;
  }
  return counts;
}
