import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Section } from "../components/ui.tsx";
import { StintCredit, StintTable } from "../components/StintTable.tsx";
import { teamDuelsQuery } from "../data/queries.ts";
import { duelColumns, duelCount, stintMatches, teamEstimateMatches } from "../war/teamColumns.ts";

/** Renders nothing until `team-duels.json` is published. */
export const TeamDuels = ({ query, grouping }: { query: string; grouping: "stint" | "team" }) => {
    const { data } = useQuery(teamDuelsQuery);
    const columns = useMemo(() => (data ? duelColumns(data) : []), [data]);
    const teamOnly = grouping === "team";
    const rows = useMemo(() => {
        if (!data) return [];
        return teamOnly
            ? (data.team_estimates ?? []).filter((t) => teamEstimateMatches(t, data.teams, query))
            : data.teams.filter((t) => stintMatches(t, query));
    }, [data, query, teamOnly]);

    if (!data || columns.length === 0) return null;

    return (
        <Section
            id="team-duels"
            title="Duels"
            subtitle={teamOnly ? "Per 100 duels, by team." : "Per 100 duels, by team and IGL stint."}
            actions={<span className="text-xs font-mono text-muted">{data.generated_at.slice(0, 10)}</span>}
        >
            <StintTable
                rows={rows}
                columns={columns}
                count={duelCount}
                teamOnly={teamOnly}
                emptyMessage={teamOnly && !data.team_estimates?.length
                    ? "No team estimates are available"
                    : `No teams match “${query.trim()}”`}
            />
            <StintCredit />
        </Section>
    );
};
