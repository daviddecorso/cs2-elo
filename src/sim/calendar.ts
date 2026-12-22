import { percent } from "../utils/format.ts";
import type { FieldSource, SeasonEvent, SeasonFieldTeam } from "./types.ts";

export const SOURCE_LABEL: Record<FieldSource, string> = {
    announced: "announced",
    vrs: "VRS invite",
    qualifier: "qualifier",
    open: "drawn like past editions",
};

const ROUTE_PHRASE: Record<FieldSource, string> = {
    announced: "an announcement",
    vrs: "VRS invite",
    qualifier: "qualifier",
    open: "a draw modelled on past editions",
};

export const ASSUMED_LABEL: Record<SeasonEvent["assumed"][number], string> = {
    format: "format",
    prizes: "prize split",
    field: "field",
    teams: "team count",
    dates: "dates",
};

export const listJoin = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

export interface EloEntry {
    rating: number;
    rank: number;
}

export const byWin = (field: SeasonFieldTeam[]) => [...field].sort((a, b) => (b.win ?? 0) - (a.win ?? 0) || b.attend - a.attend);
export const isLocked = (t: SeasonFieldTeam) => t.source === "announced" && t.attend >= 1;

/** A few sentences on who the simulation favours and what that rests on, or null when there's nothing to say. */
export const favouriteReason = (event: SeasonEvent, elo: ReadonlyMap<string, EloEntry>): string | null => {
    const locked = event.field.filter(isLocked).length;
    if (!event.simulated) {
        const announced = locked > 0 ? ` ${locked} team${locked === 1 ? "" : "s"} announced so far.` : "";
        return `Not simulated: ${event.reason ?? "no simulated format"}.${announced}`;
    }
    if (event.field.length === 0) return null;
    const [fav] = byWin(event.field);
    const favWin = fav.win ?? 0;
    const parts = [
        favWin < 0.15 ? `No clear favourite: ${fav.team} wins most often, in ${percent(favWin)} of runs.` : `Favourite: ${fav.team}, winning ${percent(favWin)} of runs.`,
    ];

    const rated = event.field
        .filter((t) => t.attend >= 0.5)
        .flatMap((t) => {
            const e = elo.get(t.team);
            return e ? [{ team: t, ...e }] : [];
        })
        .sort((a, b) => b.rating - a.rating);
    const favElo = elo.get(fav.team);
    if (favElo && rated.length > 1) {
        const [top, next] = rated;
        if (top.team.team === fav.team) {
            parts.push(`Highest Elo among likely attendees (${Math.round(favElo.rating)}, #${favElo.rank} overall), ${Math.round(favElo.rating - next.rating)} above ${next.team.team}.`);
        } else {
            const attends = top.team.attend < 0.9 ? `, but attends only ${percent(top.team.attend)} of runs` : "";
            parts.push(`Elo ${Math.round(favElo.rating)} (#${favElo.rank} overall); ${top.team.team} rates higher (${Math.round(top.rating)})${attends}.`);
        }
    }

    if (locked === event.field.length) {
        parts.push("Every listed team is announced.");
    } else {
        const routes = [...new Set(event.field.filter((t) => !isLocked(t)).map((t) => ROUTE_PHRASE[t.source]))];
        parts.push(`${locked} listed team${locked === 1 ? "" : "s"} announced; the rest get in by ${listJoin(routes).replace(/ and ([^,]*)$/, " or $1")}.`);
    }
    return parts.join(" ");
};
