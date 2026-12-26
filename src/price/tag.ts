export type Price = {
  condition: "new" | "used";
  lowCents: number;
  highCents: number;
  basis: "retail" | "listings" | "guides";
  pricedOn: string;
  sourceUrl: string;
  sourceName: string;
  sourceCredit: string | null;
};

export type Version = {
  id: string;
  details: Record<string, string>;
  prices: Price[];
};

export type Line = {
  condition: "new" | "used";
  amount: string;
  age: string | null;
  onlyFor: string | null;
  sources: {
    name: string;
    url: string;
    credit: string | null;
    checked: string;
  }[];
};

export type Tag = {
  lines: Line[];
  dependsOn: string | null;
};

const MS_PER_DAY = 86_400_000;

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const DETAIL_LABELS: Record<string, string> = {
  mobileData: "mobile data",
  colourway: "colors",
};

const CONDITIONS: readonly ("new" | "used")[] = ["new", "used"];

function parseDateParts(dateStr: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid date: ${dateStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error(`Invalid date: ${dateStr}`);
  }
  return { year, month, day };
}

function toUtcDay(dateStr: string): number {
  const { year, month, day } = parseDateParts(dateStr);
  return Date.UTC(year, month - 1, day);
}

function daysOld(pricedOn: string, today: string): number {
  const diff = Math.round((toUtcDay(today) - toUtcDay(pricedOn)) / MS_PER_DAY);
  return diff < 0 ? 0 : diff;
}

function formatCheckedDate(dateStr: string): string {
  const { year, month, day } = parseDateParts(dateStr);
  const monthName = MONTHS[month - 1];
  return `${monthName} ${day}, ${year}`;
}

function formatAge(days: number): string | null {
  if (days <= 30) return null;
  if (days <= 180) return `${days} days old`;
  return "last known price";
}

function formatDollars(cents: number): string {
  const roundedCents = Math.round(cents);
  if (roundedCents < 1000) {
    if (roundedCents % 100 === 0) {
      return `$${roundedCents / 100}`;
    }
    return `$${(roundedCents / 100).toFixed(2)}`;
  }
  const dollars = Math.round(roundedCents / 100);
  return `$${dollars.toLocaleString("en-US")}`;
}

function formatRange(lowCents: number, highCents: number): string {
  const low = formatDollars(lowCents);
  const high = formatDollars(highCents);
  return low === high ? low : `${low} to ${high}`;
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function detailLabel(key: string): string {
  return DETAIL_LABELS[key] ?? key;
}

function conditionAmount(prices: Price[], condition: "new" | "used"): string | null {
  const matching = prices.filter((p) => p.condition === condition);
  if (matching.length === 0) return null;
  let low = Infinity;
  let high = -Infinity;
  for (const p of matching) {
    if (p.lowCents < low) low = p.lowCents;
    if (p.highCents > high) high = p.highCents;
  }
  return formatRange(low, high);
}

function amountsDiffer(
  a: Record<"new" | "used", string | null>,
  b: Record<"new" | "used", string | null>,
): boolean {
  for (const condition of CONDITIONS) {
    if (a[condition] !== null && b[condition] !== null && a[condition] !== b[condition]) {
      return true;
    }
  }
  return false;
}

function isProperSubset(a: Set<string>, b: Set<string>): boolean {
  if (a.size >= b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function orderDetailKeys(versions: Version[]): string[] {
  const firstSeen: string[] = [];
  const seen = new Set<string>();
  const predecessors = new Map<string, Set<string>>();

  for (const version of versions) {
    const keys = Object.keys(version.details);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (key === undefined) continue;
      if (!seen.has(key)) {
        seen.add(key);
        firstSeen.push(key);
        predecessors.set(key, new Set());
      }
      const before = predecessors.get(key);
      if (before) {
        for (let j = 0; j < i; j++) {
          const prev = keys[j];
          if (prev !== undefined) before.add(prev);
        }
      }
    }
  }

  const ordered: string[] = [];
  const remaining = new Set(firstSeen);
  while (remaining.size > 0) {
    let next: string | undefined;
    for (const key of firstSeen) {
      if (!remaining.has(key)) continue;
      const before = predecessors.get(key);
      let blocked = false;
      if (before) {
        for (const prev of before) {
          if (remaining.has(prev)) {
            blocked = true;
            break;
          }
        }
      }
      if (!blocked) {
        next = key;
        break;
      }
    }
    if (next === undefined) {
      for (const key of firstSeen) {
        if (remaining.has(key)) {
          next = key;
          break;
        }
      }
    }
    if (next === undefined) break;
    remaining.delete(next);
    ordered.push(next);
  }

  return ordered;
}

function computeDependsOn(allVersions: Version[], pricedVersions: Version[]): string | null {
  if (pricedVersions.length <= 1) return null;

  const amounts = pricedVersions.map((version) => ({
    new: conditionAmount(version.prices, "new"),
    used: conditionAmount(version.prices, "used"),
  }));
  const orderedKeys = orderDetailKeys(allVersions);

  const groups: Set<string>[] = [];
  for (let i = 0; i < pricedVersions.length; i++) {
    for (let j = i + 1; j < pricedVersions.length; j++) {
      const aAmounts = amounts[i];
      const bAmounts = amounts[j];
      if (!aAmounts || !bAmounts || !amountsDiffer(aAmounts, bAmounts)) continue;
      const a = pricedVersions[i];
      const b = pricedVersions[j];
      if (!a || !b) continue;
      const group = new Set<string>();
      for (const key of orderedKeys) {
        if (a.details[key] !== b.details[key]) {
          group.add(key);
        }
      }
      if (group.size > 0) {
        groups.push(group);
      }
    }
  }

  const differingKeys = new Set<string>();
  for (const group of groups) {
    if (groups.some((other) => isProperSubset(other, group))) continue;
    for (const key of group) {
      differingKeys.add(key);
    }
  }

  const labels = orderedKeys.filter((key) => differingKeys.has(key)).map(detailLabel);
  if (labels.length === 0) return null;
  return `Depends on ${joinList(labels)}`;
}

function describeVersion(version: Version): string {
  const values = Object.values(version.details);
  if (values.length === 0) return "the basic version";
  return values.join(", ");
}

function computeOnlyFor(versions: Version[], condition: "new" | "used"): string | null {
  const withCondition = versions.filter((v) => v.prices.some((p) => p.condition === condition));
  if (withCondition.length === 0 || withCondition.length === versions.length) {
    return null;
  }
  const hasMultiDetail = withCondition.some((v) => Object.keys(v.details).length >= 2);
  if (withCondition.length >= 4 || (withCondition.length >= 2 && hasMultiDetail)) {
    return `Price is for ${withCondition.length} of ${versions.length} versions`;
  }
  return `Price is for ${joinList(withCondition.map(describeVersion))}`;
}

function buildLine(
  activeVersions: Version[],
  condition: "new" | "used",
  today: string,
  chosen: string | undefined,
): Line | null {
  const prices: Price[] = [];
  for (const version of activeVersions) {
    for (const price of version.prices) {
      if (price.condition === condition) {
        prices.push(price);
      }
    }
  }
  if (prices.length === 0) return null;

  let lowCents = Infinity;
  let highCents = -Infinity;
  let maxAge = 0;
  const sourceByUrl = new Map<
    string,
    { source: Line["sources"][number]; oldestUtcDay: number }
  >();

  for (const price of prices) {
    if (price.lowCents < lowCents) lowCents = price.lowCents;
    if (price.highCents > highCents) highCents = price.highCents;
    const age = daysOld(price.pricedOn, today);
    if (age > maxAge) maxAge = age;
    const utcDay = toUtcDay(price.pricedOn);
    const existing = sourceByUrl.get(price.sourceUrl);
    if (!existing) {
      sourceByUrl.set(price.sourceUrl, {
        source: {
          name: price.sourceName,
          url: price.sourceUrl,
          credit: price.sourceCredit,
          checked: formatCheckedDate(price.pricedOn),
        },
        oldestUtcDay: utcDay,
      });
    } else {
      if (existing.source.credit === null && price.sourceCredit !== null) {
        existing.source.credit = price.sourceCredit;
      }
      if (utcDay < existing.oldestUtcDay) {
        existing.oldestUtcDay = utcDay;
        existing.source.checked = formatCheckedDate(price.pricedOn);
      }
    }
  }

  return {
    condition,
    amount: formatRange(lowCents, highCents),
    age: formatAge(maxAge),
    onlyFor: chosen !== undefined ? null : computeOnlyFor(activeVersions, condition),
    sources: Array.from(sourceByUrl.values(), (entry) => entry.source),
  };
}

export function priceTag(versions: Version[], today: string, chosen?: string): Tag {
  const activeVersions =
    chosen !== undefined ? versions.filter((v) => v.id === chosen) : versions;

  const lines: Line[] = [];
  for (const condition of CONDITIONS) {
    const line = buildLine(activeVersions, condition, today, chosen);
    if (line !== null) lines.push(line);
  }

  if (chosen !== undefined) {
    return { lines, dependsOn: null };
  }

  const pricedVersions = versions.filter((v) => v.prices.length > 0);
  return {
    lines,
    dependsOn: computeDependsOn(versions, pricedVersions),
  };
}
