import type { EloGame, EloGameLog, MatchSide, ScheduledMatch } from "../elo/types.ts";
import { isStillUpcoming } from "./matches.ts";

export interface MapRecord {
    map: string;
    won: number;
    lost: number;
    /** Rounds won minus rounds lost. */
    roundDiff: number;
}

/** Most played first. */
export const mapRecords = (games: readonly EloGame[]): MapRecord[] => {
    const records = new Map<string, MapRecord>();
    for (const { map, rounds } of games.flatMap((g) => g.maps)) {
        if (map === "Unknown") continue;
        const name = map === "Dust 2" ? "Dust II" : map;
        const record = records.get(name) ?? { map: name, won: 0, lost: 0, roundDiff: 0 };
        records.set(name, record);
        const [own, theirs] = rounds;
        if (own > theirs) record.won++;
        else record.lost++;
        record.roundDiff += own - theirs;
    }
    return [...records.values()].sort((a, b) => b.won + b.lost - (a.won + a.lost) || a.map.localeCompare(b.map));
};

export interface NextMatch {
    match: ScheduledMatch;
    opponent: MatchSide;
    /** The team's series win probability, or null when either side is unrated. */
    p: number | null;
}

export const sideName = (side: MatchSide) => side.profileTeam ?? side.team;

/** The team's soonest match that hasn't finished. `now` is in ms. */
export const nextMatchFor = (team: string, matches: readonly ScheduledMatch[], now: number): NextMatch | null => {
    const [match] = matches
        .filter((m) => isStillUpcoming(m, now) && m.sides.some((s) => sideName(s) === team))
        .sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity));
    if (!match) return null;
    const own = sideName(match.sides[0]) === team ? 0 : 1;
    const rated = match.sides.every((s) => s.rated);
    return { match, opponent: match.sides[1 - own], p: rated ? (own === 0 ? match.p : 1 - match.p) : null };
};

/** Series against `opponent` in the team's log, newest first. */
export const meetings = (log: Pick<EloGameLog, "games">, opponent: string): EloGame[] =>
    log.games.filter((g) => g.opponent === opponent);
