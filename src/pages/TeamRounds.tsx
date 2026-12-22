import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Section } from "../components/ui.tsx";
import { StintCredit, StintTable } from "../components/StintTable.tsx";
import { teamStatsQuery } from "../data/queries.ts";
import { roundColumns, roundCount, stintMatches, teamEstimateMatches } from "../war/teamColumns.ts";

/** Renders nothing until `team-stats.json` is published. */
export const TeamRounds = ({ query, grouping }: { query: string; grouping: "stint" | "team" }) => {
    const { data } = useQuery(teamStatsQuery);
    const columns = useMemo(() => (data ? roundColumns(data) : []), [data]);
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
            id="team-rounds"
            title="Rounds"
            subtitle={teamOnly ? "Per 100 rounds, by team." : "Per 100 rounds, by team and IGL stint."}
            actions={<span className="text-xs font-mono text-muted">{data.generated_at.slice(0, 10)}</span>}
        >
            <StintTable
                rows={rows}
                columns={columns}
                count={roundCount}
                teamOnly={teamOnly}
                emptyMessage={teamOnly && !data.team_estimates?.length
                    ? "No team estimates are available"
                    : `No teams match “${query.trim()}”`}
            />
            <StintCredit />
        </Section>
    );
};
