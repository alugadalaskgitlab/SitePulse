type RateCardRepeatRow = {
  id: number;
  vendorId?: number | null;
  vendorName?: string | null;
  category: string;
  unit: string;
  itemLabel?: string | null;
  itemKey?: string | null;
};

type VendorIdentityRow = { id: number; name: string };
type VendorAliasRow = { canonicalName: string; alias: string };

const nameKey = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
const itemKey = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

function withinTwoEdits(left: string, right: string): boolean {
  if (!left || !right || Math.abs(left.length - right.length) > 2) return false;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    let rowMinimum = i;
    for (let j = 1; j <= right.length; j++) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1));
      rowMinimum = Math.min(rowMinimum, current[j]);
    }
    if (rowMinimum > 2) return false;
    previous = current;
  }
  return previous[right.length] <= 2;
}

function vendorGroupKey(
  card: RateCardRepeatRow,
  vendors: VendorIdentityRow[],
  aliases: VendorAliasRow[],
): string | null {
  if (card.vendorId != null) return `vendor:${Number(card.vendorId)}`;

  const spelling = nameKey(card.vendorName);
  const canonicalNames = new Set<string>();
  for (const vendor of vendors) {
    if (nameKey(vendor.name) === spelling) canonicalNames.add(nameKey(vendor.name));
  }
  for (const alias of aliases) {
    if (nameKey(alias.alias) === spelling || nameKey(alias.canonicalName) === spelling) {
      canonicalNames.add(nameKey(alias.canonicalName));
    }
  }
  const matched = vendors.filter(vendor => canonicalNames.has(nameKey(vendor.name)));
  const matchedIds = new Set(matched.map(vendor => Number(vendor.id)));
  if (matchedIds.size === 1) return `vendor:${matched[0].id}`;
  return null;
}

/** Returns clusters of likely duplicate saved cards; it never chooses a card to delete. */
export function findVendorRateCardRepeatGroups(
  cards: RateCardRepeatRow[],
  vendors: VendorIdentityRow[],
  aliases: VendorAliasRow[],
): number[][] {
  const buckets = new Map<string, Array<{ id: number; name: string }>>();
  for (const card of cards) {
    const id = Number(card.id);
    const name = itemKey(card.itemLabel || card.itemKey);
    if (!Number.isSafeInteger(id) || id <= 0 || !name) continue;
    const vendorKey = vendorGroupKey(card, vendors, aliases);
    if (!vendorKey) continue;
    const bucket = [
      vendorKey,
      String(card.category ?? "").trim().toLowerCase(),
      String(card.unit ?? "").trim().toUpperCase(),
    ].join("|");
    const rows = buckets.get(bucket) ?? [];
    rows.push({ id, name });
    buckets.set(bucket, rows);
  }

  const groups: number[][] = [];
  for (const rows of buckets.values()) {
    const parent = rows.map((_, index) => index);
    const root = (index: number): number => {
      if (parent[index] !== index) parent[index] = root(parent[index]);
      return parent[index];
    };
    for (let left = 0; left < rows.length; left++) {
      for (let right = left + 1; right < rows.length; right++) {
        if (withinTwoEdits(rows[left].name, rows[right].name)) {
          parent[root(right)] = root(left);
        }
      }
    }
    const components = new Map<number, number[]>();
    rows.forEach((row, index) => {
      const key = root(index);
      components.set(key, [...(components.get(key) ?? []), row.id]);
    });
    for (const group of components.values()) {
      if (group.length > 1) groups.push(group.sort((a, b) => a - b));
    }
  }
  return groups.sort((a, b) => a[0] - b[0]);
}
