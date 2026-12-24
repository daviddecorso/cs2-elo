import type { EventIndexEntry, SeasonIndex } from "../sim/types.ts";
import type { Region } from "../vrs/types.ts";
import { normalize, textMatches } from "./search.ts";

export interface TeamSearchEntry {
    kind: "team";
    team: string;
    rank: number;
    region: Region | null;
}

export interface PlayerSearchEntry {
    kind: "player";
    name: string;
    team: string | null;
}

export interface EventSearchEntry {
    kind: "event";
    slug: string;
    name: string;
    past: boolean;
}

export type SearchEntry = TeamSearchEntry | PlayerSearchEntry | EventSearchEntry;

export type SearchKind = SearchEntry["kind"];

const KIND_RANK: Record<SearchKind, number> = { team: 0, player: 1, event: 2 };

export const entryName = (entry: SearchEntry): string => (entry.kind === "team" ? entry.team : entry.name);

/** Events `/events/:slug` can render, current and upcoming ones first. `today` is `YYYY-MM-DD`. */
export const eventSearchEntries = (
    brackets: readonly EventIndexEntry[],
    season: Pick<SeasonIndex, "events" | "fields"> | null | undefined,
    today: string
): EventSearchEntry[] => {
    const fields = new Set(season?.fields ?? []);
    const bySlug = new Map(
        [...(season?.events ?? []).filter((e) => fields.has(e.slug)), ...brackets].map((e) => [e.slug, e])
    );
    const all = [...bySlug.values()];
    const current = all.filter((e) => e.endDate >= today).sort((a, b) => a.startDate.localeCompare(b.startDate));
    const past = all.filter((e) => e.endDate < today).sort((a, b) => b.endDate.localeCompare(a.endDate));
    const toEntry =
        (isPast: boolean) =>
        (e: { slug: string; name: string }): EventSearchEntry => ({ kind: "event", slug: e.slug, name: e.name, past: isPast });
    return [...current.map(toEntry(false)), ...past.map(toEntry(true))];
};

/** Lower is better: 0 exact, 1 prefix, 2 word prefix, 3 any other `textMatches` hit; null when it doesn't match. */
export const matchScore = (text: string, query: string): number | null => {
    const q = normalize(query);
    if (!q) return 0;
    const t = normalize(text);
    if (t === q) return 0;
    if (t.startsWith(q)) return 1;
    if (t.split(" ").some((w) => w.startsWith(q))) return 2;
    return textMatches(text, query) ? 3 : null;
};

/** An empty query lists teams in the order given, or every entry when there are no teams. Favorite teams come first among equal matches. */
export const searchEntries = (
    entries: readonly SearchEntry[],
    query: string,
    limit = 8,
    favorites: readonly string[] = []
): SearchEntry[] => {
    const favoriteRank = (e: SearchEntry) => (e.kind === "team" && favorites.includes(e.team) ? 0 : 1);
    if (!normalize(query)) {
        const teams = entries.filter((e) => e.kind === "team");
        return (teams.length > 0 ? teams : [...entries])
            .sort((a, b) => favoriteRank(a) - favoriteRank(b))
            .slice(0, limit);
    }
    return entries
        .flatMap((entry, order) => {
            const score = matchScore(entryName(entry), query);
            return score === null ? [] : [{ entry, score, order }];
        })
        .sort(
            (a, b) =>
                a.score - b.score ||
                favoriteRank(a.entry) - favoriteRank(b.entry) ||
                KIND_RANK[a.entry.kind] - KIND_RANK[b.entry.kind] ||
                a.order - b.order
        )
        .slice(0, limit)
        .map((s) => s.entry);
};
