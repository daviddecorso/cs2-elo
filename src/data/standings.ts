import type { EloRoster } from "../elo/types.ts";
import { getPlayerOverlap } from "../vrs/rankMatching.ts";
import { getRosterKey, type Roster, type Standings } from "../vrs/types.ts";

/** Null for a missing file: a 404, or the HTML page Vite's dev server returns instead. */
export const fetchStandings = async (file: string): Promise<Standings | null> => {
    const res = await fetch(`${import.meta.env.BASE_URL}data/vrs/${file}.json`);
    if (res.status === 404 || !res.headers.get("content-type")?.includes("json")) return null;
    if (!res.ok) {
        throw new Error(`Failed to load standings: HTTP ${res.status}`);
    }
    return res.json();
};

export const standingsQuery = (file: "latest" | "live") => ({
    queryKey: ["standings", file],
    queryFn: () => fetchStandings(file),
    staleTime: 1000 * 60 * 10,
});

const eloKey = (r: EloRoster) => getRosterKey(r.players.map((p) => p.nick));

/** The Elo roster a VRS roster belongs to: same five players, else the roster Elo already pairs with that VRS name, else 3+ shared players. */
export const matchEloRoster = (
    vrs: Pick<Roster, "rosterKey" | "teamName" | "players">,
    eloRosters: readonly EloRoster[]
): EloRoster | undefined => {
    if (vrs.rosterKey) {
        const exact = eloRosters.find((r) => eloKey(r) === vrs.rosterKey);
        if (exact) return exact;
    }
    const named = eloRosters.find((r) => r.vrs?.teamName === vrs.teamName);
    if (named) return named;
    let best: EloRoster | undefined;
    let bestOverlap = 2;
    for (const r of eloRosters) {
        const overlap = getPlayerOverlap(
            vrs.players,
            r.players.map((p) => p.nick)
        );
        if (overlap > bestOverlap) {
            best = r;
            bestOverlap = overlap;
        }
    }
    return best;
};

/** Liquipedia team names keyed by VRS roster key, for linking VRS rows to team pages. */
export const vrsTeamPages = (
    vrsRosters: ReadonlyArray<Pick<Roster, "rosterKey" | "teamName" | "players">>,
    eloRosters: readonly EloRoster[]
): Map<string, string> => new Map(vrsRosters.map((v) => [v.rosterKey, matchEloRoster(v, eloRosters)?.team ?? v.teamName]));
