export function savedByText(record: Record<string, any>): string {
  const name = record.savedByName || record.updatedByName || record.enteredByUserName ||
    record.createdByName || record.createdBy || record.openedByUserName;
  const raw = record.savedAt || (record.updatedByName ? record.updatedAt : null) || record.createdAt || record.openedAt;
  const date = raw ? new Date(raw) : null;
  const time = date && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: true,
  }).format(date) : "Time not recorded";
  return `Saved by ${name || "Not recorded"} · ${time}`;
}

export function SavedByLine({ record }: { record: Record<string, any> }) {
  return <p className="text-xs font-normal text-muted-foreground" data-testid={`saved-by-${record.id}`}>{savedByText(record)}</p>;
}
