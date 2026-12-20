import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Section } from "../components/ui.tsx";
import { StintCredit, StintTable } from "../components/StintTable.tsx";
import { clutchQuery } from "../data/queries.ts";
import { clutchColumns, stintMatches } from "../war/teamColumns.ts";

/** Renders nothing until `clutch.json` publishes a team class. */
export const TeamClutch = ({ query }: { query: string }) => {
    const { data } = useQuery(clutchQuery);
    const columns = useMemo(() => (data ? clutchColumns(data) : []), [data]);
    const rows = useMemo(() => (data ? data.teams.filter((t) => stintMatches(t, query)) : []), [data, query]);

    if (!data || columns.length === 0) return null;

    return (
        <Section
            id="team-clutch"
            title="Clutch"
            subtitle="Per 100 situations, by team and IGL stint."
            actions={<span className="text-xs font-mono text-muted">{data.generated_at.slice(0, 10)}</span>}
        >
            <StintTable rows={rows} columns={columns} emptyMessage={`No teams match “${query.trim()}”`} />
            <StintCredit />
        </Section>
    );
};
