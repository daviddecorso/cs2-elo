import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { rosterMatches } from "../utils/search.ts";
import { DataTable, Row, TableBody, TableHead, Td, Th } from "../components/DataTable.tsx";
import { Button, EmptyState, HeaderHint, LoadingBar, PageHeader, Section, Segmented, Select, TextInput, Tooltip } from "../components/ui.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { SeriesLineChart, type Series, type SeriesPoint } from "../components/charts/SeriesLineChart.tsx";
import { percent } from "../utils/format.ts";
import { fetchSimJson } from "../sim/fetch.ts";
import { useVrsTeamPage } from "../hooks/useVrsTeamPage.ts";
import { RosterPlayers } from "../components/RosterPlayers.tsx";
import { TeamLink } from "../components/TeamLink.tsx";
import { Calendar } from "./SeasonCalendar.tsx";
import { SeasonTeam } from "./SeasonTeam.tsx";
import type { SeasonIndex, SeasonRange, SeasonRoster, SeasonStandings } from "../sim/types.ts";

const VIEWS = ["events", "standings", "teams"] as const;
type View = (typeof VIEWS)[number];
const VIEW_OPTIONS: Array<{ value: View; label: string }> = [
    { value: "events", label: "Events" },
    { value: "standings", label: "Standings" },
    { value: "teams", label: "Teams" },
];
/** Old `view` values, kept so shared links still land on the right tab. */
const LEGACY_VIEWS: Record<string, View> = { calendar: "events", projections: "standings", schedules: "teams", plan: "teams" };
const ROW_LIMIT = 100;
const REGIONS = ["Global", "Europe", "Americas", "Asia"] as const;
type RegionFilter = (typeof REGIONS)[number];
const SERIES_COLORS = ["var(--color-accent)", "var(--color-series-2)", "var(--color-series-3)", "var(--color-series-4)", "var(--color-violet)", "var(--color-heat)"];
const RangeCell = ({ range, label, digits = 0 }: { range: SeasonRange; label: string; digits?: number }) => {
    const fmt = (v: number | null) => (v === null ? "unranked" : v.toFixed(digits));
    return (
        <Tooltip content={`Median ${label}, with the 10th–90th percentile range`}>
            <span>
                <span className="text-fg">{fmt(range.p50)}</span>
                <span className="text-muted text-[10px]">
                    {" "}
                    ({fmt(range.p10)}–{fmt(range.p90)})
                </span>
            </span>
        </Tooltip>
    );
};

const rankOf = (r: SeasonRoster, cp: number, region: RegionFilter) =>
    (region === "Global" ? r.checkpoints[cp].globalRank.p50 : r.checkpoints[cp].regionalRank.p50) ?? Infinity;

const Projections = ({ index, standings }: { index: SeasonIndex; standings: SeasonStandings }) => {
    const [queryParams, setQueryParams] = useQueryParams();
    const [query, setQuery] = useState(queryParams.get("q") ?? "");
    const urlQuery = queryParams.get("q") ?? "";
    useEffect(() => {
        setQuery(urlQuery);
    }, [urlQuery]);
    const [expandedList, setExpandedList] = useState<string | null>(null);
    const requestedRegion = queryParams.get("region") as RegionFilter | null;
    const region: RegionFilter = requestedRegion && REGIONS.includes(requestedRegion) ? requestedRegion : "Global";
    const last = standings.checkpoints.length - 1;
    const requestedCheckpoint = standings.checkpoints.indexOf(queryParams.get("at") ?? "");
    const cp = requestedCheckpoint >= 0 ? requestedCheckpoint : last;
    const teamPageOf = useVrsTeamPage();

    const rosters = useMemo(
        () =>
            standings.rosters
                .filter((r) => region === "Global" || r.region === region)
                .filter((r) => rosterMatches(r.teamName, r.players, query))
                .sort((a, b) => rankOf(a, cp, region) - rankOf(b, cp, region) || (b.checkpoints[cp].points.p50 ?? 0) - (a.checkpoints[cp].points.p50 ?? 0)),
        [standings, region, query, cp]
    );

    // Keyed by region and checkpoint so changing either collapses the list again.
    const listKey = `${region}/${cp}`;
    const truncated = !query.trim() && expandedList !== listKey && rosters.length > ROW_LIMIT;
    const shown = truncated ? rosters.slice(0, ROW_LIMIT) : rosters;
    const charted = rosters.slice(0, SERIES_COLORS.length);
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
        <div className="space-y-10">
            <Section
                title={region}
                actions={
                    <div className="flex flex-wrap justify-end gap-2">
                        <TextInput
                            value={query}
                            onChange={(e) => {
                                setQuery(e.target.value);
                                setQueryParams({ q: e.target.value || null });
                            }}
                            placeholder="Team or player"
                            aria-label="Filter rosters by team or player"
                            className="w-44"
                        />
                        <Select
                            aria-label="Checkpoint"
                            value={standings.checkpoints[cp]}
                            options={standings.checkpoints.map((d) => ({ value: d, label: d === target.date ? `${d} (${target.name} snapshot)` : d }))}
                            onChange={(e) => setQueryParams({ at: e.target.value === standings.checkpoints[last] ? null : e.target.value })}
                        />
                        <Segmented aria-label="Region" options={[...REGIONS]} value={region} onChange={(r) => setQueryParams({ region: r === "Global" ? null : r })} />
                    </div>
                }
            >
                <DataTable>
                    <TableHead>
                        <Th className="w-px">
                            <HeaderHint hint="Median projected rank, with the 10th–90th percentile range.">Rank</HeaderHint>
                        </Th>
                        <Th align="left">Team</Th>
                        <Th>
                            <HeaderHint hint="Median projected VRS points, with the 10th–90th percentile range.">Points</HeaderHint>
                        </Th>
                        <Th className="hidden sm:table-cell">
                            <HeaderHint hint="VRS points and rank today.">Today</HeaderHint>
                        </Th>
                        <Th className="hidden sm:table-cell">
                            <HeaderHint hint="Share of simulations in which the roster is ranked at this date.">Ranked</HeaderHint>
                        </Th>
                    </TableHead>
                    <TableBody>
                        {rosters.length === 0 ? (
                            <tr>
                                <td colSpan={5}>
                                    <EmptyState>{query.trim() ? `No rosters match “${query.trim()}”` : "No rosters"}</EmptyState>
                                </td>
                            </tr>
                        ) : (
                            shown.map((r) => {
                                const at = r.checkpoints[cp];
                                const todayRank = region === "Global" ? r.today?.globalRank : r.today?.regionalRank;
                                return (
                                    <Row key={r.rosterKey}>
                                        <Td align="right" className="font-mono">
                                            <RangeCell range={region === "Global" ? at.globalRank : at.regionalRank} label={`${region.toLowerCase()} rank`} />
                                        </Td>
                                        <Td className="font-sans">
                                            <TeamLink team={teamPageOf(r)} label={r.teamName} />
                                            <span className="block pl-7 text-[10px] font-mono text-muted whitespace-normal">
                                                <RosterPlayers players={r.players.map((nick) => ({ nick }))} />
                                            </span>
                                        </Td>
                                        <Td align="right" className="font-mono">
                                            <RangeCell range={at.points} label="points" />
                                        </Td>
                                        <Td align="right" className="font-mono text-muted hidden sm:table-cell">
                                            {r.today ? `${Math.round(r.today.points)} (#${todayRank ?? "–"})` : "—"}
                                        </Td>
                                        <Td align="right" className="font-mono text-muted hidden sm:table-cell">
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
                        Show all {rosters.length} teams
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
        </div>
    );
};

export const VrsSim = () => {
    const [queryParams, setQueryParams] = useQueryParams();
    const requestedView = queryParams.get("view") ?? "";
    const view: View = VIEWS.find((v) => v === requestedView) ?? LEGACY_VIEWS[requestedView] ?? "events";

    const indexQuery = useQuery({ queryKey: ["sim", "season", "index"], queryFn: () => fetchSimJson<SeasonIndex>("season/index.json") });
    const standingsQuery = useQuery({
        queryKey: ["sim", "season", "standings"],
        queryFn: () => fetchSimJson<SeasonStandings>("season/standings.json"),
        enabled: view === "standings",
    });
    const index = indexQuery.data;
    const error = indexQuery.error ?? standingsQuery.error;

    if (indexQuery.isLoading || (view === "standings" && standingsQuery.isLoading)) return <LoadingBar label="Loading season simulation…" />;
    if (index === null) return <EmptyState>The season simulation hasn't run yet.</EmptyState>;
    if (error || !index) {
        return <EmptyState className="text-down">Error loading the season simulation: {error instanceof Error ? error.message : "Unknown error"}</EmptyState>;
    }

    const setView = (v: View) => setQueryParams({ view: v === "events" ? null : v, q: null, team: null, plan: null, goal: null, lans: null, picks: null });

    return (
        <div className="space-y-10">
            <PageHeader title="Season simulator" actions={<Segmented aria-label="View" options={VIEW_OPTIONS} value={view} onChange={setView} />} />

            {view === "events" && <Calendar index={index} />}
            {view === "standings" && standingsQuery.data && <Projections index={index} standings={standingsQuery.data} />}
            {view === "teams" && <SeasonTeam index={index} />}
        </div>
    );
};
