import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Section } from "../components/ui.tsx";
import { StintCredit, StintTable } from "../components/StintTable.tsx";
import { tacticsQuery } from "../data/queries.ts";
import { stintMatches, tacticsColumns } from "../war/teamColumns.ts";

/** Renders nothing until `tactics.json` is published. */
export const TeamTactics = ({ query }: { query: string }) => {
    const { data } = useQuery(tacticsQuery);
    const columns = useMemo(() => (data ? tacticsColumns(data) : []), [data]);
    const rows = useMemo(() => (data ? data.teams.filter((t) => stintMatches(t, query)) : []), [data, query]);

    if (!data || columns.length === 0) return null;

    return (
        <Section
            id="team-tactics"
            title="Tactics"
            subtitle="Post-plants per 100 post-plant rounds, contact per 100 rounds, by team and IGL stint."
            actions={<span className="text-xs font-mono text-muted">{data.generated_at.slice(0, 10)}</span>}
        >
            <StintTable rows={rows} columns={columns} emptyMessage={`No teams match “${query.trim()}”`} />
            <StintCredit />
        </Section>
    );
};
