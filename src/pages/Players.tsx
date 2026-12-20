import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { useTableSort } from "../hooks/useTableSort.ts";
import { columnOrder, rankOrder } from "../utils/tableSort.ts";
import { textMatches } from "../utils/search.ts";
import { DataTable, Row, SortHeader, TableBody, TableHead, Td } from "../components/DataTable.tsx";
import { Badge, EmptyState, HeaderHint, LoadingBar, PageHeader, Section, Segmented, TextInput } from "../components/ui.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { TeamLogo } from "../components/TeamLogo.tsx";
import { TeamLink } from "../components/TeamLink.tsx";
import { HltvGapValue, MapWinsValue, PlayerLink, RateValue, WaaRateValue } from "../components/WarValues.tsx";
import { WAA_CREDIT, rankPlayers, signed, type RankedPlayer } from "../war/players.ts";
import { teamPath } from "../utils/teams.ts";
import { playerWarQuery } from "../data/queries.ts";
import { PlayerClutch } from "./PlayerClutch.tsx";
import type { PlayerWarData, WarPlayer } from "../war/types.ts";

const VIEWS = ["war", "clutch"] as const;
type View = (typeof VIEWS)[number];
const VIEW_OPTIONS: Array<{ value: View; label: string }> = [
    { value: "war", label: "WAA" },
    { value: "clutch", label: "Clutch" },
];

const ROLE_FILTERS = ["all", "awp", "entry", "rifle"] as const;
type RoleFilter = (typeof ROLE_FILTERS)[number];

const ROLE_OPTIONS: Array<{ value: RoleFilter; label: string }> = [
    { value: "all", label: "All" },
    { value: "awp", label: "AWP" },
    { value: "entry", label: "Entry" },
    { value: "rifle", label: "Rifle" },
];

const SORT_KEYS = [
    "rank",
    "player",
    "team",
    "tRole",
    "ctRole",
    "rounds",
    "per100",
    "waa",
    "usage",
    "conversion",
    "killsAbove",
    "rating3",
    "hltvGap",
] as const;
type SortKey = (typeof SORT_KEYS)[number];
const COLUMN_COUNT = 13;

const matchesRole = (p: WarPlayer, role: RoleFilter): boolean => {
    switch (role) {
        case "awp":
            return p.tRole === "AWPer" || p.ctRole === "AWPer";
        case "entry":
            return p.tRole === "Entry";
        case "rifle":
            return p.tRole === "Rifler";
        default:
            return true;
    }
};

const matchesQuery = (p: WarPlayer, q: string): boolean => {
    const trimmed = q.trim();
    if (!trimmed) return true;
    return (
        textMatches(p.name, trimmed) ||
        (p.lpPlayer !== null && textMatches(p.lpPlayer, trimmed)) ||
        (p.lpTeam !== null && textMatches(p.lpTeam, trimmed))
    );
};

const sortRankedRows = (list: RankedPlayer[], sort: { key: SortKey; reversed: boolean }): RankedPlayer[] => {
    const opts = (ascending: boolean) => ({ ascending, reversed: sort.reversed });
    return [...list].sort((a, b) => {
        switch (sort.key) {
            case "player":
                return columnOrder(a.player.name, b.player.name, opts(true));
            case "team":
                return columnOrder(a.player.lpTeam, b.player.lpTeam, opts(true));
            case "tRole":
            case "ctRole":
                return columnOrder(a.player[sort.key], b.player[sort.key], opts(true));
            case "rounds":
                return columnOrder(a.player.rounds, b.player.rounds, opts(false));
            case "waa":
                return columnOrder(a.player.metrics[WAA_CREDIT].waa, b.player.metrics[WAA_CREDIT].waa, opts(false));
            case "per100":
                return columnOrder(a.rate, b.rate, opts(false));
            case "usage":
            case "conversion":
                return columnOrder(
                    a.player.metrics[WAA_CREDIT][sort.key]?.per100 ?? null,
                    b.player.metrics[WAA_CREDIT][sort.key]?.per100 ?? null,
                    opts(false)
                );
            case "killsAbove":
                return columnOrder(a.player.killsAbove, b.player.killsAbove, opts(false));
            case "rating3":
                return columnOrder(a.player.rating3, b.player.rating3, opts(false));
            case "hltvGap":
                return columnOrder(a.player.metrics[WAA_CREDIT].hltvGap?.z ?? null, b.player.metrics[WAA_CREDIT].hltvGap?.z ?? null, opts(false));
            default:
                return rankOrder(a.rank, b.rank, sort.reversed);
        }
    });
};

const LeaderboardTable = ({
    rows,
    emptyMessage,
    sort,
    onSort,
    metric,
}: {
    rows: RankedPlayer[];
    emptyMessage: string;
    sort: { key: SortKey; reversed: boolean };
    onSort: (key: SortKey) => void;
    metric: "WAA" | "WAR";
}) => (
    <DataTable stickyHeader>
        <TableHead>
            <SortHeader sortKey="rank" sort={sort} onSort={onSort} ascending className="w-px">
                #
            </SortHeader>
            <SortHeader sortKey="player" sort={sort} onSort={onSort} ascending align="left">
                Player
            </SortHeader>
            <SortHeader sortKey="team" sort={sort} onSort={onSort} ascending align="left" className="hidden md:table-cell">
                Team
            </SortHeader>
            <SortHeader sortKey="tRole" sort={sort} onSort={onSort} ascending align="left" className="hidden sm:table-cell">
                <HeaderHint hint="Role on the T side, from positions and duels.">T role</HeaderHint>
            </SortHeader>
            <SortHeader sortKey="ctRole" sort={sort} onSort={onSort} ascending align="left" className="hidden sm:table-cell">
                <HeaderHint hint="Role on the CT side, from positions and duels.">CT role</HeaderHint>
            </SortHeader>
            <SortHeader sortKey="rounds" sort={sort} onSort={onSort}>
                <HeaderHint hint="Rounds played in the window.">Rds</HeaderHint>
            </SortHeader>
            <SortHeader sortKey="per100" sort={sort} onSort={onSort}>
                <HeaderHint hint="Round wins added over an average player in the same role per 100 rounds, adjusted for sample size.">
                    {metric} / 100
                </HeaderHint>
            </SortHeader>
            <SortHeader sortKey="waa" sort={sort} onSort={onSort} className="hidden md:table-cell">
                <HeaderHint hint="Total map wins added over an average player across the window.">Map wins</HeaderHint>
            </SortHeader>
            <SortHeader sortKey="usage" sort={sort} onSort={onSort} className="hidden lg:table-cell">
                <HeaderHint hint="Round wins per 100 rounds expected from the player's own equipment and utility.">Usage</HeaderHint>
            </SortHeader>
            <SortHeader sortKey="conversion" sort={sort} onSort={onSort} className="hidden lg:table-cell">
                <HeaderHint hint="Round wins per 100 rounds above what the same resources usually earn.">Conversion</HeaderHint>
            </SortHeader>
            <SortHeader sortKey="killsAbove" sort={sort} onSort={onSort} className="hidden xl:table-cell">
                <HeaderHint hint="Duel wins above what the duel matchups predict.">Kills +/−</HeaderHint>
            </SortHeader>
            <SortHeader sortKey="rating3" sort={sort} onSort={onSort} className="hidden xl:table-cell">
                <HeaderHint hint="HLTV Rating 3.0 over the same maps.">HLTV 3.0</HeaderHint>
            </SortHeader>
            <SortHeader sortKey="hltvGap" sort={sort} onSort={onSort} className="hidden xl:table-cell">
                <HeaderHint hint="How much higher (+) or lower (−) the player ranks on WAA than on HLTV 3.0, in standard deviations.">
                    vs HLTV
                </HeaderHint>
            </SortHeader>
        </TableHead>
        <TableBody>
            {rows.length === 0 ? (
                <tr>
                    <td colSpan={COLUMN_COUNT}>
                        <EmptyState>{emptyMessage}</EmptyState>
                    </td>
                </tr>
            ) : (
                rows.map(({ player: p, rank }) => {
                    const est = p.metrics[WAA_CREDIT];
                    return (
                        <Row key={p.steamid}>
                            <Td align="right" className="text-muted">
                                {rank}
                            </Td>
                            <Td className="font-sans">
                                <div className="inline-flex items-center gap-1.5">
                                    <span className="md:hidden">{p.lpTeam && <TeamLogo team={p.lpTeam} size={16} />}</span>
                                    <PlayerLink name={p.name} />
                                    {p.isIgl && <Badge tone="accent">IGL</Badge>}
                                </div>
                                {p.lpTeam && (
                                    <Link to={teamPath(p.lpTeam)} className="md:hidden block text-[10px] font-mono text-muted hover:text-accent">
                                        {p.lpTeam}
                                    </Link>
                                )}
                            </Td>
                            <Td className="hidden md:table-cell font-sans text-muted">{p.lpTeam ? <TeamLink team={p.lpTeam} /> : "–"}</Td>
                            <Td className="hidden sm:table-cell text-muted">{p.tRole}</Td>
                            <Td className="hidden sm:table-cell text-muted">{p.ctRole}</Td>
                            <Td align="right" className="text-muted tabular-nums">
                                {p.rounds.toLocaleString("en-US")}
                            </Td>
                            <Td align="right">
                                <WaaRateValue player={p} />
                            </Td>
                            <Td align="right" className="hidden md:table-cell">
                                <MapWinsValue est={est} />
                            </Td>
                            <Td align="right" className="hidden lg:table-cell">
                                <RateValue est={est.usage} />
                            </Td>
                            <Td align="right" className="hidden lg:table-cell">
                                <RateValue est={est.conversion} />
                            </Td>
                            <Td align="right" className="hidden xl:table-cell text-muted tabular-nums">
                                {signed(p.killsAbove, 1)}
                            </Td>
                            <Td align="right" className="hidden xl:table-cell text-muted tabular-nums">
                                {p.rating3 !== null ? p.rating3.toFixed(2) : "–"}
                            </Td>
                            <Td align="right" className="hidden xl:table-cell">
                                <HltvGapValue gap={est.hltvGap} />
                            </Td>
                        </Row>
                    );
                })
            )}
        </TableBody>
    </DataTable>
);

const WarTables = ({ data, role, query }: { data: PlayerWarData; role: RoleFilter; query: string }) => {
    const { sort, onSort } = useTableSort<SortKey>(SORT_KEYS);
    const ranked = useMemo(() => rankPlayers(data), [data]);
    const roleFiltered = useMemo(() => ranked.nonIgls.filter(({ player }) => matchesRole(player, role)), [ranked, role]);
    const rows = useMemo(
        () => sortRankedRows(roleFiltered.filter(({ player }) => matchesQuery(player, query)), sort),
        [roleFiltered, query, sort]
    );
    const iglRows = useMemo(
        () => sortRankedRows(ranked.igls.filter(({ player }) => matchesQuery(player, query)), sort),
        [ranked, query, sort]
    );
    const table = { sort, onSort, metric: data.metric };

    return (
        <>
            <Section
                title="Players"
                subtitle="Round wins a player adds over an average player in the same role, per 100 rounds."
                actions={
                    <span className="text-xs font-mono text-muted">
                        {query.trim() || role !== "all" ? `${rows.length} of ${ranked.nonIgls.length} players` : `${rows.length} players`}
                    </span>
                }
            >
                <LeaderboardTable
                    rows={rows}
                    emptyMessage={query.trim() ? `No players match “${query.trim()}”` : "No players match filter"}
                    {...table}
                />
            </Section>

            <Section
                title="IGLs"
                subtitle="In-game leaders, taken from each team's known caller over time, ranked separately."
                actions={
                    <span className="text-xs font-mono text-muted">
                        {query.trim() ? `${iglRows.length} of ${ranked.igls.length} IGLs` : `${iglRows.length} IGLs`}
                    </span>
                }
            >
                <LeaderboardTable rows={iglRows} emptyMessage={query.trim() ? `No IGLs match “${query.trim()}”` : "No IGLs"} {...table} />

                <div className="space-y-1">
                    <LiquipediaCredit what="Tournament, team, roster and player page data" />
                    <div className="text-xs text-muted">Match demos from HLTV.org, parsed with awpy.</div>
                </div>
            </Section>
        </>
    );
};

export const Players = () => {
    const [queryParams, setQueryParams] = useQueryParams();
    const requestedView = queryParams.get("view") as View | null;
    const view: View = requestedView && VIEWS.includes(requestedView) ? requestedView : "war";
    const rawRole = queryParams.get("role") as RoleFilter | null;
    const role: RoleFilter = rawRole && ROLE_FILTERS.includes(rawRole) ? rawRole : "all";

    const [query, setQuery] = useState(queryParams.get("q") ?? "");
    const urlQuery = queryParams.get("q") ?? "";
    useEffect(() => {
        setQuery(urlQuery);
    }, [urlQuery]);

    const handleQueryChange = (q: string) => {
        setQuery(q);
        setQueryParams({ q: q || null });
    };

    const { data, isLoading, error } = useQuery(playerWarQuery);

    if (isLoading) return <LoadingBar label="Loading players…" />;
    if (error || !data) {
        return (
            <EmptyState className="text-down">
                Error loading player WAA: {error instanceof Error ? error.message : "Unknown error"}
            </EmptyState>
        );
    }

    return (
        <div className="space-y-10">
            <PageHeader
                title="CS2 Player Rankings"
                actions={
                    <div className="flex flex-wrap gap-2">
                        <TextInput
                            value={query}
                            onChange={(e) => handleQueryChange(e.target.value)}
                            placeholder="Player or team"
                            aria-label="Filter players by name or team"
                            className="w-44"
                        />
                        <Segmented
                            aria-label="Stat type"
                            options={VIEW_OPTIONS}
                            value={view}
                            onChange={(v) => setQueryParams({ view: v === "war" ? null : v, sort: null, rev: null })}
                        />
                        {view === "war" && (
                            <Segmented
                                aria-label="Role filter"
                                options={ROLE_OPTIONS}
                                value={role}
                                onChange={(r) => setQueryParams({ role: r === "all" ? null : r })}
                            />
                        )}
                    </div>
                }
            />

            {view === "war" && <WarTables data={data} role={role} query={query} />}
            {view === "clutch" && <PlayerClutch query={query} />}
        </div>
    );
};
