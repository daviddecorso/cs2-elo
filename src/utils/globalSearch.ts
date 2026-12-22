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

export type SearchEntry = TeamSearchEntry | PlayerSearchEntry;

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

/** An empty query lists teams in the order given. Favorite teams come first among equal matches. */
export const searchEntries = (
    entries: readonly SearchEntry[],
    query: string,
    limit = 8,
    favorites: readonly string[] = []
): SearchEntry[] => {
    const favoriteRank = (e: SearchEntry) => (e.kind === "team" && favorites.includes(e.team) ? 0 : 1);
    if (!normalize(query)) {
        return entries
            .filter((e) => e.kind === "team")
            .sort((a, b) => favoriteRank(a) - favoriteRank(b))
            .slice(0, limit);
    }
    const kindRank = (e: SearchEntry) => (e.kind === "team" ? 0 : 1);
    return entries
        .flatMap((entry, order) => {
            const score = matchScore(entry.kind === "team" ? entry.team : entry.name, query);
            return score === null ? [] : [{ entry, score, order }];
        })
        .sort(
            (a, b) =>
                a.score - b.score ||
                favoriteRank(a.entry) - favoriteRank(b.entry) ||
                kindRank(a.entry) - kindRank(b.entry) ||
                a.order - b.order
        )
        .slice(0, limit)
        .map((s) => s.entry);
};
