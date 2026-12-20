import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Section } from "../components/ui.tsx";
import { StintCredit, StintTable } from "../components/StintTable.tsx";
import { teamDuelsQuery } from "../data/queries.ts";
import { duelColumns, duelCount, stintMatches } from "../war/teamColumns.ts";

/** Renders nothing until `team-duels.json` is published. */
export const TeamDuels = ({ query }: { query: string }) => {
    const { data } = useQuery(teamDuelsQuery);
    const columns = useMemo(() => (data ? duelColumns(data) : []), [data]);
    const rows = useMemo(() => (data ? data.teams.filter((t) => stintMatches(t, query)) : []), [data, query]);

    if (!data || columns.length === 0) return null;

    return (
        <Section
            id="team-duels"
            title="Duels"
            subtitle="Per 100 duels, by team and IGL stint."
            actions={<span className="text-xs font-mono text-muted">{data.generated_at.slice(0, 10)}</span>}
        >
            <StintTable rows={rows} columns={columns} count={duelCount} emptyMessage={`No teams match “${query.trim()}”`} />
            <StintCredit />
        </Section>
    );
};
