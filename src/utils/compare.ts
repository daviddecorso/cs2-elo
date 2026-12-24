import type { MapRecord } from "./teamForm.ts";

export type CompareKind = "team" | "player";

export const comparePath = (kind: CompareKind, a: string, b?: string) => {
    const params = new URLSearchParams(b === undefined ? { a } : { a, b });
    return `/compare/${kind}s?${params}`;
};

/** What to tell the reader when there isn't a comparable pair yet. `found` holds the names that resolved. */
export const comparePrompt = (
    kind: CompareKind,
    requested: readonly [string | null, string | null],
    found: readonly [string | undefined, string | undefined]
): string | null => {
    const unknown = requested.find((name, i) => name !== null && found[i] === undefined);
    if (unknown !== undefined) return `No rated ${kind} called “${unknown}”. Pick another above.`;
    const [a, b] = found;
    if (a !== undefined && b !== undefined) return a === b ? `Pick two different ${kind}s.` : null;
    return a === undefined && b === undefined ? `Pick two ${kind}s to compare.` : `Pick a second ${kind} to compare.`;
};

/** Index of the side with the better value; null when either is missing or they tie. */
export const betterSide = (
    a: number | null | undefined,
    b: number | null | undefined,
    { lowerIsBetter = false } = {}
): 0 | 1 | null => {
    if (a == null || b == null || a === b) return null;
    return a > b !== lowerIsBetter ? 0 : 1;
};

export interface MapComparisonSide {
    rating: number;
    mapOffsets: Record<string, number>;
    records: readonly MapRecord[];
}

export interface MapComparisonRow {
    map: string;
    offsets: [number | undefined, number | undefined];
    records: [MapRecord | undefined, MapRecord | undefined];
    /** First side's rating on this map minus the second's; null when neither has an offset for it. */
    edge: number | null;
}

/** Most played first. */
export const compareMaps = (a: MapComparisonSide, b: MapComparisonSide): MapComparisonRow[] => {
    const maps = new Set([a, b].flatMap((s) => [...Object.keys(s.mapOffsets), ...s.records.map((r) => r.map)]));
    const played = (row: MapComparisonRow) => row.records.reduce((n, r) => n + (r ? r.won + r.lost : 0), 0);
    return [...maps]
        .map((map): MapComparisonRow => {
            const offsets: MapComparisonRow["offsets"] = [a.mapOffsets[map], b.mapOffsets[map]];
            return {
                map,
                offsets,
                records: [a.records.find((r) => r.map === map), b.records.find((r) => r.map === map)],
                edge:
                    offsets[0] === undefined && offsets[1] === undefined
                        ? null
                        : a.rating + (offsets[0] ?? 0) - (b.rating + (offsets[1] ?? 0)),
            };
        })
        .sort((x, y) => played(y) - played(x) || x.map.localeCompare(y.map));
};
