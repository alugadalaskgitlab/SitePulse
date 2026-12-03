import { useEffect, useState } from "react";
import { labourBlockTotals, labourSectionSummary, duplicateLabourNames, type LabourBlockInput, type LabourDayType, type LabourGender } from "@shared/labourBlocks";

export type LabourBlockDraft = LabourBlockInput & {
  id?: number;
  createdByName?: string;
  createdAt?: string | Date;
  updatedByName?: string | null;
  updatedAt?: string | Date;
  workers: Array<{ id?: number; name: string; gender: LabourGender; dayType: LabourDayType }>;
};

type LabourSuggestions = { contractors: string[]; workers: string[]; groups: string[] };

const DAY_OPTIONS: Array<{ value: LabourDayType; label: string }> = [
  { value: "full_day", label: "Full day" },
  { value: "half_day", label: "Half day" },
  { value: "four_hours", label: "4 hrs" },
  { value: "two_hours", label: "2 hrs" },
];

const emptyBlock = (): LabourBlockDraft => ({
  kind: "contractor", contractorName: "", workDone: "", groupForBilling: false,
  groupName: "", workers: [{ name: "", gender: "M", dayType: "full_day" }],
});

function upper(value: string) {
  return value.replace(/\s+/g, " ").toLocaleUpperCase("en");
}

function formatAddedAt(value?: string | Date) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  }).format(date);
}

export function LabourBlocksSection({
  blocks, onChange, sourceType, disabled = false, rowKeyForBlock,
}: {
  blocks: LabourBlockDraft[];
  onChange: (blocks: LabourBlockDraft[]) => void;
  sourceType: "dpr" | "plant_shift_log" | "day_work_log";
  disabled?: boolean;
  rowKeyForBlock?: (index: number) => string;
}) {
  const [suggestions, setSuggestions] = useState<LabourSuggestions>({ contractors: [], workers: [], groups: [] });
  const [suggestionsUnavailable, setSuggestionsUnavailable] = useState(false);
  useEffect(() => {
    if (disabled) return;
    const controller = new AbortController();
    fetch(`/api/labour-blocks/suggestions?sourceType=${sourceType}`, {
      credentials: "include", signal: controller.signal,
    }).then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!data) throw new Error("Suggestions unavailable");
        setSuggestions(data);
        setSuggestionsUnavailable(false);
      })
      .catch(() => { if (!controller.signal.aborted) setSuggestionsUnavailable(true); });
    return () => controller.abort();
  }, [sourceType, disabled]);

  const updateBlock = (index: number, patch: Partial<LabourBlockDraft>) =>
    onChange(blocks.map((block, i) => i === index ? { ...block, ...patch } : block));
  const updateWorker = (blockIndex: number, workerIndex: number, patch: Partial<LabourBlockDraft["workers"][number]>) =>
    onChange(blocks.map((block, i) => i !== blockIndex ? block : {
      ...block,
      workers: block.workers.map((worker, j) => j === workerIndex ? { ...worker, ...patch } : worker),
    }));
  const duplicateNames = duplicateLabourNames(blocks);

  return <section className="space-y-3 print:text-black" aria-label="Labour">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Labour</h3>
      {!disabled && <button type="button" className="rounded border px-3 py-2 text-sm print:hidden"
        onClick={() => onChange([...blocks, emptyBlock()])}>Add labour</button>}
    </div>
    {blocks.map((block, index) => {
      const totals = labourBlockTotals(block);
      const name = `labour-${sourceType}-${index}`;
      return <fieldset key={block.id ?? `new-${index}`} className="min-w-0 space-y-3 rounded-md border p-3 print:break-inside-avoid"
        data-dpr-row-key={rowKeyForBlock?.(index)} data-testid={`labour-block-${index}`}>
        <legend className="px-1 text-sm font-medium">Labour block {index + 1}</legend>
        <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-3">
          <label className="grid gap-1 text-sm">Type
            <select disabled={disabled} className="min-w-0 rounded border bg-background px-3 py-2"
              value={block.kind} onChange={event => updateBlock(index, {
                kind: event.target.value as LabourBlockDraft["kind"],
                contractorName: event.target.value === "individual" ? null : block.contractorName,
                groupForBilling: event.target.value === "individual" ? block.groupForBilling : false,
                groupName: event.target.value === "individual" ? block.groupName : null,
              })}>
              <option value="contractor">Contractor gang</option>
              <option value="individual">Individual labour</option>
            </select>
          </label>
          {block.kind === "contractor" ? <label className="grid gap-1 text-sm">Contractor name
            <input required disabled={disabled} list={`${name}-contractors`} maxLength={160}
              className="min-w-0 rounded border bg-background px-3 py-2 uppercase"
              value={block.contractorName ?? ""} onChange={event => updateBlock(index, { contractorName: upper(event.target.value) })} />
            <datalist id={`${name}-contractors`}>{suggestions.contractors.map(value => <option key={value} value={value} />)}</datalist>
          </label> : <div className="flex items-end">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled={disabled} checked={!!block.groupForBilling}
                onChange={event => updateBlock(index, {
                  groupForBilling: event.target.checked,
                  groupName: event.target.checked ? block.groupName : null,
                })} />
              Group these for billing / payment
            </label>
          </div>}
          {block.kind === "individual" && block.groupForBilling ? <label className="grid gap-1 text-sm">Group name
            <input required disabled={disabled} list={`${name}-groups`} maxLength={160}
              className="min-w-0 rounded border bg-background px-3 py-2 uppercase"
              value={block.groupName ?? ""} onChange={event => updateBlock(index, { groupName: upper(event.target.value) })} />
            <datalist id={`${name}-groups`}>{suggestions.groups.map(value => <option key={value} value={value} />)}</datalist>
          </label> : null}
          <label className="grid gap-1 text-sm md:col-span-3">Work done
            <input required disabled={disabled} maxLength={240} placeholder="e.g. Plant cleaning"
              className="min-w-0 rounded border bg-background px-3 py-2 uppercase"
              value={block.workDone} onChange={event => updateBlock(index, { workDone: upper(event.target.value) })} />
          </label>
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-medium">Workers</h4>
            {!disabled && <button type="button" className="rounded border px-2 py-1 text-xs print:hidden"
              onClick={() => updateBlock(index, { workers: [...block.workers, { name: "", gender: "M", dayType: "full_day" }] })}>Add row</button>}
          </div>
          {block.workers.map((worker, workerIndex) => <div key={worker.id ?? workerIndex}
            className="grid min-w-0 grid-cols-1 gap-2 border-t pt-2 sm:grid-cols-[minmax(0,2fr)_minmax(5rem,0.7fr)_minmax(7rem,1fr)_auto]">
            <label className="grid gap-1 text-sm">Name
              <input required disabled={disabled} list={`${name}-workers`} maxLength={160}
                className="min-w-0 rounded border bg-background px-3 py-2 uppercase"
                value={worker.name} onChange={event => updateWorker(index, workerIndex, { name: upper(event.target.value) })} />
            </label>
            <label className="grid gap-1 text-sm">Gender
              <select disabled={disabled} className="min-w-0 rounded border bg-background px-3 py-2"
                value={worker.gender} onChange={event => updateWorker(index, workerIndex, { gender: event.target.value as LabourGender })}>
                <option value="M">M</option><option value="F">F</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">Day
              <select disabled={disabled} className="min-w-0 rounded border bg-background px-3 py-2"
                value={worker.dayType} onChange={event => updateWorker(index, workerIndex, { dayType: event.target.value as LabourDayType })}>
                {DAY_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            {!disabled && <button type="button" aria-label={`Remove worker row ${workerIndex + 1}`}
              className="self-end rounded border px-3 py-2 text-sm print:hidden"
              onClick={() => updateBlock(index, { workers: block.workers.filter((_, i) => i !== workerIndex) })}>Remove</button>}
            <datalist id={`${name}-workers`}>{suggestions.workers.map(value => <option key={value} value={value} />)}</datalist>
          </div>)}
        </div>
        <p className="text-sm font-medium" data-testid={`labour-block-total-${index}`}>
          {totals.count} ({totals.men} M, {totals.women} F) · {totals.manDays} man-days
        </p>
        {block.createdByName && <p className="text-xs text-muted-foreground print:text-black">
          Added by {block.createdByName} · {formatAddedAt(block.createdAt)}
          {block.updatedByName ? ` · Updated by ${block.updatedByName} · ${formatAddedAt(block.updatedAt)}` : ""}
        </p>}
        {!disabled && <button type="button" className="rounded border px-2 py-1 text-xs print:hidden"
          onClick={() => onChange(blocks.filter((_, i) => i !== index))}>Remove block</button>}
      </fieldset>;
    })}
    {duplicateNames.length > 0 && <p role="status" className="text-sm text-amber-800">
      Same person entered more than once: {duplicateNames.join(", ")}.
    </p>}
    {!disabled && suggestionsUnavailable && <p role="status" className="text-sm text-muted-foreground">
      Name suggestions are unavailable. New names can still be entered.
    </p>}
    <p className="text-sm font-medium" data-testid="labour-section-summary">{labourSectionSummary(blocks)}</p>
  </section>;
}
