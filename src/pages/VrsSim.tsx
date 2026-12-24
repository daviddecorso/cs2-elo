import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router-dom";
import { usePageTitle } from "../hooks/usePageTitle.ts";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { useTableSort } from "../hooks/useTableSort.ts";
import { rosterMatches } from "../utils/search.ts";
import { columnOrder, rankOrder } from "../utils/tableSort.ts";
import { DataTable, Row, SortHeader, TableBody, TableHead, Td, Th } from "../components/DataTable.tsx";
import { Button, EmptyState, HeaderHint, Label, LoadingBar, PageHeader, Section, Segmented, Select, TextInput, Toolbar } from "../components/ui.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { SeriesLineChart, type Series, type SeriesPoint } from "../components/charts/SeriesLineChart.tsx";
import { percent } from "../utils/format.ts";
import { fetchSimJson } from "../sim/fetch.ts";
import { movedToEvents } from "../sim/legacyLinks.ts";
import { signed } from "../sim/why.ts";
import { seasonIndexQuery } from "../data/queries.ts";
import { useVrsTeamPage } from "../hooks/useVrsTeamPage.ts";
import { RosterPlayers } from "../components/RosterPlayers.tsx";
import { TeamLink } from "../components/TeamLink.tsx";
import { SeasonTeam } from "./SeasonTeam.tsx";
import type { SeasonIndex, SeasonRange, SeasonStandings } from "../sim/types.ts";

type View = "teams" | "standings";
const VIEW_OPTIONS: Array<{ value: View; label: string }> = [
    { value: "teams", label: "Teams" },
    { value: "standings", label: "Standings" },
];
/** Everything either view keeps in the URL, cleared when switching. */
const VIEW_PARAMS = ["q", "at", "region", "sort", "rev", "team", "plan", "goal", "lans", "picks"];
const ROW_LIMIT = 100;
const REGIONS = ["Global", "Europe", "Americas", "Asia"] as const;
type RegionFilter = (typeof REGIONS)[number];
const SERIES_COLORS = ["var(--color-accent)", "var(--color-series-2)", "var(--color-series-3)", "var(--color-series-4)", "var(--color-violet)", "var(--color-heat)"];
const SORT_KEYS = ["rank", "team", "points", "change", "today", "ranked"] as const;
type SortKey = (typeof SORT_KEYS)[number];
const COLUMNS = 7;

const RangeCell = ({ range }: { range: SeasonRange }) => {
    const fmt = (v: number | null) => (v === null ? "unranked" : v.toFixed(0));
    return (
        <>
            <span className="block text-fg">{fmt(range.p50)}</span>
            <span className="block text-[10px] text-muted">
                {fmt(range.p10)}–{fmt(range.p90)}
            </span>
        </>
    );
};

const ChangeCell = ({ change }: { change: number | null }) => {
    if (change === null) return <span className="text-muted">–</span>;
    const rounded = Math.round(change);
    return <span className={rounded > 0 ? "text-up" : rounded < 0 ? "text-down" : "text-muted"}>{signed(change)}</span>;
};

const Projections = ({ index, standings }: { index: SeasonIndex; standings: SeasonStandings }) => {
    const [queryParams, setQueryParams] = useQueryParams();
    const [query, setQuery] = useState(queryParams.get("q") ?? "");
    const urlQuery = queryParams.get("q") ?? "";
    useEffect(() => {
        setQuery(urlQuery);
    }, [urlQuery]);
    const [expandedList, setExpandedList] = useState<string | null>(null);
    const { sort, onSort } = useTableSort<SortKey>(SORT_KEYS);
    const requestedRegion = queryParams.get("region") as RegionFilter | null;
    const region: RegionFilter = requestedRegion && REGIONS.includes(requestedRegion) ? requestedRegion : "Global";
    const last = standings.checkpoints.length - 1;
    const requestedCheckpoint = standings.checkpoints.indexOf(queryParams.get("at") ?? "");
    const cp = requestedCheckpoint >= 0 ? requestedCheckpoint : last;
    const teamPageOf = useVrsTeamPage();

    const byRank = useMemo(
        () =>
            standings.rosters
                .filter((r) => region === "Global" || r.region === region)
                .filter((r) => rosterMatches(r.teamName, r.players, query))
                .map((roster) => {
                    const at = roster.checkpoints[cp];
                    const rank = region === "Global" ? at.globalRank : at.regionalRank;
                    const change = roster.today && at.points.p50 !== null ? at.points.p50 - roster.today.points : null;
                    return { roster, at, rank, change };
                })
                .sort((a, b) => rankOrder(a.rank.p50, b.rank.p50, false) || columnOrder(a.at.points.p50, b.at.points.p50, {})),
        [standings, region, query, cp]
    );
    const rows = useMemo(() => {
        const value = ({ roster, at, rank, change }: (typeof byRank)[number]): number | string | null | undefined => {
            if (sort.key === "team") return roster.teamName;
            if (sort.key === "points") return at.points.p50;
            if (sort.key === "change") return change;
            if (sort.key === "today") return roster.today?.points;
            if (sort.key === "ranked") return at.ranked;
            return rank.p50;
        };
        const ascending = sort.key === "rank" || sort.key === "team";
        return [...byRank].sort((a, b) => columnOrder(value(a), value(b), { ascending, reversed: sort.reversed }));
    }, [byRank, sort.key, sort.reversed]);

    // Keyed by region and checkpoint so changing either collapses the list again.
    const listKey = `${region}/${cp}`;
    const truncated = !query.trim() && expandedList !== listKey && rows.length > ROW_LIMIT;
    const shown = truncated ? rows.slice(0, ROW_LIMIT) : rows;
    const charted = byRank.slice(0, SERIES_COLORS.length).map((r) => r.roster);
    const series: Series[] = charted.map((r, i) => ({ key: r.rosterKey, label: r.teamName, color: SERIES_COLORS[i] }));
    const points: SeriesPoint[] = [
        { label: "Today", ...Object.fromEntries(charted.map((r) => [r.rosterKey, r.today?.points])) },
        ...standings.checkpoints.map((date, i) => ({
            label: date,
            ...Object.fromEntries(charted.map((r) => [r.rosterKey, r.checkpoints[i].points.p50 ?? undefined])),
        })),
    ];
    const target = index.target;

    return (
        <>
            <Toolbar>
                <div className="flex flex-wrap items-end gap-4">
                    <div className="flex flex-col gap-1">
                        <Label as="span">Region</Label>
                        <Segmented aria-label="Region" options={[...REGIONS]} value={region} onChange={(r) => setQueryParams({ region: r === "Global" ? null : r })} />
                    </div>
                    <Select
                        id="season-checkpoint"
                        label="Standings on"
                        value={standings.checkpoints[cp]}
                        options={standings.checkpoints.map((d) => ({ value: d, label: d === target.date ? `${d} (${target.name} snapshot)` : d }))}
                        onChange={(e) => setQueryParams({ at: e.target.value === standings.checkpoints[last] ? null : e.target.value })}
                        className="max-w-full"
                    />
                    <TextInput
                        id="season-search"
                        label="Search"
                        value={query}
                        onChange={(e) => {
                            setQuery(e.target.value);
                            setQueryParams({ q: e.target.value || null });
                        }}
                        placeholder="Team or player"
                        className="w-44"
                    />
                </div>
            </Toolbar>

            <Section title={region} actions={<span className="text-xs font-mono text-muted">{rows.length} teams</span>}>
                <DataTable>
                    <TableHead>
                        <SortHeader sortKey="rank" sort={sort} onSort={onSort} ascending className="w-px">
                            <HeaderHint hint="Median projected rank, over the 10th–90th percentile range.">Rank</HeaderHint>
                        </SortHeader>
                        <SortHeader sortKey="team" sort={sort} onSort={onSort} ascending align="left">
                            Team
                        </SortHeader>
                        <Th align="left" className="hidden md:table-cell">
                            Players
                        </Th>
                        <SortHeader sortKey="points" sort={sort} onSort={onSort}>
                            <HeaderHint hint="Median projected VRS points, over the 10th–90th percentile range.">Points</HeaderHint>
                        </SortHeader>
                        <SortHeader sortKey="change" sort={sort} onSort={onSort} className="hidden sm:table-cell">
                            <HeaderHint hint="Median projected points minus today's.">Change</HeaderHint>
                        </SortHeader>
                        <SortHeader sortKey="today" sort={sort} onSort={onSort} className="hidden sm:table-cell">
                            <HeaderHint hint="VRS points and rank today.">Today</HeaderHint>
                        </SortHeader>
                        <SortHeader sortKey="ranked" sort={sort} onSort={onSort} className="hidden sm:table-cell">
                            <HeaderHint hint="Share of simulations in which the roster is ranked at this date.">Ranked</HeaderHint>
                        </SortHeader>
                    </TableHead>
                    <TableBody>
                        {rows.length === 0 ? (
                            <tr>
                                <td colSpan={COLUMNS}>
                                    <EmptyState>{query.trim() ? `No rosters match “${query.trim()}”` : "No rosters"}</EmptyState>
                                </td>
                            </tr>
                        ) : (
                            shown.map(({ roster: r, at, rank, change }) => {
                                const todayRank = region === "Global" ? r.today?.globalRank : r.today?.regionalRank;
                                const players = <RosterPlayers players={r.players.map((nick) => ({ nick }))} />;
                                return (
                                    <Row key={r.rosterKey}>
                                        <Td align="right">
                                            <RangeCell range={rank} />
                                        </Td>
                                        <Td className="font-sans">
                                            <TeamLink team={teamPageOf(r)} label={r.teamName} />
                                            <span className="md:hidden block pl-7 text-[10px] font-mono text-muted whitespace-normal">{players}</span>
                                        </Td>
                                        <Td className="hidden md:table-cell text-muted whitespace-normal!">{players}</Td>
                                        <Td align="right">
                                            <RangeCell range={at.points} />
                                            <span className="block sm:hidden text-[10px]">
                                                <ChangeCell change={change} />
                                            </span>
                                        </Td>
                                        <Td align="right" className="hidden sm:table-cell">
                                            <ChangeCell change={change} />
                                        </Td>
                                        <Td align="right" className="text-muted hidden sm:table-cell">
                                            {r.today ? `${Math.round(r.today.points)} (#${todayRank ?? "–"})` : "–"}
                                        </Td>
                                        <Td align="right" className="text-muted hidden sm:table-cell">
                                            {percent(at.ranked)}
                                        </Td>
                                    </Row>
                                );
                            })
                        )}
                    </TableBody>
                </DataTable>
                {truncated && (
                    <Button variant="ghost" size="sm" onClick={() => setExpandedList(listKey)}>
                        Show all {rows.length} teams
                    </Button>
                )}
                <LiquipediaCredit what="Brackets, results, rosters, prize and team logo data" />
            </Section>

            <SeriesLineChart
                title="Median points by publication date"
                data={points}
                series={series}
                format={(v) => String(Math.round(v))}
                empty="No rosters to chart"
            />
        </>
    );
};

export const VrsSim = () => {
    usePageTitle("Season simulator");
    const [queryParams, setQueryParams] = useQueryParams();
    const requestedView = queryParams.get("view");
    // "projections" is this tab's old name, kept for shared links.
    const view: View = requestedView === "standings" || requestedView === "projections" ? "standings" : "teams";

    const indexQuery = useQuery(seasonIndexQuery);
    const standingsQuery = useQuery({
        queryKey: ["sim", "season", "standings"],
        queryFn: () => fetchSimJson<SeasonStandings>("season/standings.json"),
        enabled: view === "standings",
    });
    const index = indexQuery.data;
    const error = indexQuery.error ?? standingsQuery.error;

    const eventsPath = movedToEvents(queryParams);
    if (eventsPath) return <Navigate to={eventsPath} replace />;
    if (indexQuery.isLoading) return <LoadingBar label="Loading season simulation…" />;
    if (index === null) return <EmptyState>The season simulation hasn't run yet.</EmptyState>;
    if (error || !index) {
        return <EmptyState className="text-down">Error loading the season simulation: {error instanceof Error ? error.message : "Unknown error"}</EmptyState>;
    }

    const setView = (v: View) => setQueryParams({ ...Object.fromEntries(VIEW_PARAMS.map((key) => [key, null])), view: v === "teams" ? null : v });

    return (
        <div className="space-y-10">
            <PageHeader title="Season simulator" actions={<Segmented aria-label="View" options={VIEW_OPTIONS} value={view} onChange={setView} />} />

            {view === "teams" && <SeasonTeam index={index} />}
            {view === "standings" && standingsQuery.isLoading && <LoadingBar label="Loading projected standings…" />}
            {view === "standings" && standingsQuery.data && <Projections index={index} standings={standingsQuery.data} />}
        </div>
    );
};
