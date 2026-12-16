import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { eloRankingsQuery } from "../data/queries.ts";
import { matchEloRoster } from "../data/standings.ts";
import type { Roster } from "../vrs/types.ts";

type VrsRosterRef = Pick<Roster, "rosterKey" | "teamName" | "players">;

/** Resolves a VRS roster to the Liquipedia team name its `/teams/` page uses, falling back to the VRS name. */
export const useVrsTeamPage = () => {
    const { data } = useQuery(eloRankingsQuery);
    return useMemo(() => {
        const cache = new Map<string, string>();
        return (roster: VrsRosterRef) => {
            const hit = cache.get(roster.rosterKey);
            if (hit) return hit;
            const team = matchEloRoster(roster, data?.rosters ?? [])?.team ?? roster.teamName;
            cache.set(roster.rosterKey, team);
            return team;
        };
    }, [data]);
};
