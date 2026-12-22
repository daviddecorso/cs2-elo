import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Section } from "../components/ui.tsx";
import { StintCredit, StintTable } from "../components/StintTable.tsx";
import { tacticsQuery } from "../data/queries.ts";
import { stintMatches, tacticsColumns, teamEstimateMatches } from "../war/teamColumns.ts";

/** Renders nothing until `tactics.json` is published. */
export const TeamTactics = ({ query, grouping }: { query: string; grouping: "stint" | "team" }) => {
    const { data } = useQuery(tacticsQuery);
    const columns = useMemo(() => (data ? tacticsColumns(data) : []), [data]);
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
            id="team-tactics"
            title="Tactics"
            subtitle={teamOnly
                ? "Post-plants per 100 post-plant rounds, contact per 100 rounds, by team."
                : "Post-plants per 100 post-plant rounds, contact per 100 rounds, by team and IGL stint."}
            actions={<span className="text-xs font-mono text-muted">{data.generated_at.slice(0, 10)}</span>}
        >
            <StintTable
                rows={rows}
                columns={columns}
                teamOnly={teamOnly}
                emptyMessage={teamOnly && !data.team_estimates?.length
                    ? "No team estimates are available"
                    : `No teams match “${query.trim()}”`}
            />
            <StintCredit />
        </Section>
    );
};
