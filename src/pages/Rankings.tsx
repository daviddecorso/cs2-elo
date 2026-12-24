import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Sparkline } from "../components/charts/Sparkline.tsx";
import { fetchSimJson } from "../sim/fetch.ts";
import { hasSimulatedEvents, inviteRostersFor } from "../sim/inviteMatch.ts";
import type { InviteIndexEntry, InviteOdds, InviteOddsRoster } from "../sim/types.ts";
import { getRosterKey } from "../vrs/types.ts";
import { usePageTitle } from "../hooks/usePageTitle.ts";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { useTableSort } from "../hooks/useTableSort.ts";
import { columnOrder, rankOrder } from "../utils/tableSort.ts";
import { rosterMatches } from "../utils/search.ts";
import { FavoriteStar } from "../components/FavoriteStar.tsx";
import { useFavorites } from "../store/favorites.ts";
import { DataTable, Row, SortHeader, TableBody, TableHead, Td, Th } from "../components/DataTable.tsx";
import { EmptyState, HeaderHint, LoadingBar, PageHeader, Section, Segmented, Select, TextInput, Tooltip } from "../components/ui.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { TeamLink } from "../components/TeamLink.tsx";
import { eloRankingsQuery } from "../data/queries.ts";
import { TeamDuels } from "./TeamDuels.tsx";
import { TeamRounds } from "./TeamRounds.tsx";
import { TeamTactics } from "./TeamTactics.tsx";
import { TeamClutch } from "./TeamClutch.tsx";
import type { EloRankings as EloRankingsData, EloRoster } from "../elo/types.ts";
import type { Region } from "../vrs/types.ts";

type RegionFilter = "Global" | Region | "Favorites";
const REGIONS: RegionFilter[] = ["Global", "Europe", "Americas", "Asia", "Favorites"];
const VIEWS = ["elo", "duels", "rounds", "tactics"] as const;
type View = (typeof VIEWS)[number];
type Grouping = "stint" | "team";
const VIEW_OPTIONS: Array<{ value: View; label: string }> = [
    { value: "elo", label: "Elo" },
    { value: "duels", label: "Duels" },
    { value: "rounds", label: "Rounds" },
    { value: "tactics", label: "Tactics" },
];
const GROUPING_OPTIONS: Array<{ value: Grouping; label: string }> = [
    { value: "stint", label: "IGL splits" },
    { value: "team", label: "By team" },
];
const SORT_KEYS = ["rank", "move", "team", "region", "rating", "change", "sos", "vrsRank", "gap", "invite", "vrsPoints"] as const;
type SortKey = (typeof SORT_KEYS)[number];
const COLUMN_COUNT = 12;

const pct = (p: number) => `${Math.round(p * 100)}%`;

/** Positive when the roster climbed since last week. */
const rankMove = (r: EloRoster): number | null => (r.prevRank === null ? null : r.prevRank - r.rank);

const RankMove = ({ roster }: { roster: EloRoster }) => {
    const move = rankMove(roster);
    if (move === null) return <span className="text-heat">NEW</span>;
    if (move === 0) return <span className="text-muted">–</span>;
    return (
        <Tooltip content={`#${roster.prevRank} → #${roster.rank} since last week`}>
            <span className={move > 0 ? "text-up" : "text-down"}>
                {move > 0 ? "▲" : "▼"} {Math.abs(move)}
            </span>
        </Tooltip>
    );
};

const Change = ({ change }: { change: number }) => {
    const rounded = Math.round(change);
    if (rounded === 0) return <span className="text-muted">0</span>;
    return <span className={rounded > 0 ? "text-up" : "text-down"}>{rounded > 0 ? `+${rounded}` : rounded}</span>;
};

/** The upcoming Major's invite odds, keyed by Elo team; null while loading or when none is simulated. */
const useInviteOdds = (rosters: readonly EloRoster[]) => {
    const index = useQuery({ queryKey: ["sim", "invites"], queryFn: () => fetchSimJson<InviteIndexEntry[]>("invites/index.json") });
    const slug = index.data?.at(-1)?.slug;
    const invite = useQuery({
        queryKey: ["sim", "invites", slug],
        queryFn: () => fetchSimJson<InviteOdds>(`invites/${slug}.json`),
        enabled: !!slug,
    });
    return useMemo(() => {
        if (!invite.data || !hasSimulatedEvents(invite.data)) return null;
        const byTeam = new Map<string, InviteOddsRoster>();
        for (const r of rosters) {
            const [match] = inviteRostersFor(invite.data, r.team, new Set([getRosterKey(r.players.map((p) => p.nick))]));
            if (match) byTeam.set(r.team, match);
        }
        return { name: invite.data.name, byTeam };
    }, [invite.data, rosters]);
};

const InviteCell = ({ odds }: { odds: InviteOddsRoster | undefined }) => {
    if (!odds) return <span className="text-muted">–</span>;
    return (
        <Tooltip content={`Stage 3 ${pct(odds.stage3)}\nStage 2 ${pct(odds.stage2)}\nStage 1 ${pct(odds.stage1)}`}>
            <span className={odds.miss >= 0.995 ? "text-muted" : "text-fg"}>{pct(1 - odds.miss)}</span>
        </Tooltip>
    );
};

/** Positive when Elo ranks the roster higher than VRS does. */
const rankGap = (r: EloRoster): number | null => (r.vrs ? r.vrs.rank - r.rank : null);

const Gap = ({ roster }: { roster: EloRoster }) => {
    const gap = rankGap(roster);
    if (gap === null) return <span className="text-muted">–</span>;
    if (gap === 0) return <span className="text-muted">0</span>;
    return (
        <Tooltip content={gap > 0 ? `Elo ranks ${gap} places higher than VRS` : `Elo ranks ${-gap} places lower than VRS`}>
            <span className={gap > 0 ? "text-up" : "text-down"}>
                {gap > 0 ? "▲" : "▼"} {Math.abs(gap)}
            </span>
        </Tooltip>
    );
};

const EloTable = ({ data, region, query }: { data: EloRankingsData; region: RegionFilter; query: string }) => {
    const { sort, onSort } = useTableSort<SortKey>(SORT_KEYS);
    const favorites = useFavorites();
    const invites = useInviteOdds(data.rosters);
    const showRegion = region === "Global" || region === "Favorites";

    const regionRosters = useMemo(
        () =>
            data.rosters.filter((r) =>
                region === "Global" ? true : region === "Favorites" ? favorites.includes(r.team) : r.region === region
            ),
        [data, region, favorites]
    );

    const rosters = useMemo(() => {
        const list = regionRosters.filter((r) => rosterMatches(r.team, r.players.map((p) => p.nick), query));
        const opts = (ascending: boolean) => ({ ascending, reversed: sort.reversed });
        return [...list].sort((a, b) => {
            switch (sort.key) {
                case "team":
                    return columnOrder(a.team, b.team, opts(true));
                case "move":
                    return columnOrder(rankMove(a), rankMove(b), opts(false));
                case "region":
                    return columnOrder(a.region, b.region, opts(true));
                case "rating":
                    return columnOrder(a.rating, b.rating, opts(false));
                case "change":
                    return columnOrder(a.change, b.change, opts(false));
                case "sos":
                    return rankOrder(a.sos?.rank, b.sos?.rank, sort.reversed);
                case "invite": {
                    const ia = invites?.byTeam.get(a.team);
                    const ib = invites?.byTeam.get(b.team);
                    return columnOrder(ia ? 1 - ia.miss : null, ib ? 1 - ib.miss : null, opts(false));
                }
                case "vrsRank":
                    return rankOrder(a.vrs?.rank, b.vrs?.rank, sort.reversed);
                case "gap": {
                    const ga = rankGap(a);
                    const gb = rankGap(b);
                    return columnOrder(ga === null ? null : Math.abs(ga), gb === null ? null : Math.abs(gb), opts(false));
                }
                case "vrsPoints":
                    return columnOrder(a.vrs?.points, b.vrs?.points, opts(false));
                default:
                    return rankOrder(a.rank, b.rank, sort.reversed);
            }
        });
    }, [regionRosters, query, sort, invites]);

    return (
        <Section
            title={region}
        >
            <DataTable>
                <TableHead>
                    <SortHeader sortKey="rank" sort={sort} onSort={onSort} ascending className="w-px">
                        #
                    </SortHeader>
                    <SortHeader sortKey="move" sort={sort} onSort={onSort} className="w-px">
                        <HeaderHint hint="Places gained or lost since 7 days ago.">Move</HeaderHint>
                    </SortHeader>
                    <SortHeader sortKey="team" sort={sort} onSort={onSort} ascending align="left">
                        Team
                    </SortHeader>
                    {showRegion && (
                        <SortHeader sortKey="region" sort={sort} onSort={onSort} ascending align="left" className="hidden md:table-cell">
                            Region
                        </SortHeader>
                    )}
                    <SortHeader sortKey="rating" sort={sort} onSort={onSort}>
                        <HeaderHint hint="Our map-level Elo rating for this roster.">Elo</HeaderHint>
                    </SortHeader>
                    <SortHeader sortKey="change" sort={sort} onSort={onSort}>
                        <HeaderHint hint="Elo change over the last 30 days.">30d</HeaderHint>
                    </SortHeader>
                    <Th className="hidden sm:table-cell">
                        <HeaderHint hint="Weekly Elo over the last 13 weeks.">Trend</HeaderHint>
                    </Th>
                    <SortHeader sortKey="sos" sort={sort} onSort={onSort} ascending className="hidden md:table-cell">
                        <HeaderHint hint="Strength of schedule rank: 1 is the hardest schedule, by average opponent Elo going into each series over the last 90 days. Context only; Elo already accounts for opponent strength.">
                            SOS
                        </HeaderHint>
                    </SortHeader>
                    <SortHeader sortKey="vrsRank" sort={sort} onSort={onSort} ascending>
                        <HeaderHint hint="Rank in the latest Valve Regional Standings.">VRS #</HeaderHint>
                    </SortHeader>
                    <SortHeader sortKey="gap" sort={sort} onSort={onSort}>
                        <HeaderHint hint="VRS rank minus Elo rank: positive means Elo rates the roster higher than VRS does.">vs VRS</HeaderHint>
                    </SortHeader>
                    {invites && (
                        <SortHeader sortKey="invite" sort={sort} onSort={onSort}>
                            <HeaderHint hint={`Simulated chance of an invite to any stage of ${invites.name}.`}>Major</HeaderHint>
                        </SortHeader>
                    )}
                    <SortHeader sortKey="vrsPoints" sort={sort} onSort={onSort} className="hidden xl:table-cell">
                        <HeaderHint hint="Points in the latest Valve Regional Standings.">VRS pts</HeaderHint>
                    </SortHeader>
                </TableHead>
                <TableBody>
                    {rosters.length === 0 ? (
                        <tr>
                            <td colSpan={COLUMN_COUNT - (showRegion ? 0 : 1) - (invites ? 0 : 1)}>
                                <EmptyState>{query.trim()
                                    ? `No rosters match “${query.trim()}”`
                                    : region === "Favorites"
                                      ? "No favorites yet. Star a team to pin it here."
                                      : "No rosters found"}</EmptyState>
                            </td>
                        </tr>
                    ) : (
                        rosters.map((r) => (
                            <Row key={r.rank}>
                                <Td align="right" className="text-muted">
                                    {r.rank}
                                </Td>
                                <Td align="right">
                                    <RankMove roster={r} />
                                </Td>
                                <Td className="font-sans">
                                    <span className="inline-flex items-center gap-1.5">
                                        <FavoriteStar team={r.team} />
                                        <Tooltip content={r.players.map((p) => p.nick).join(", ")} hoverOnly>
                                            <TeamLink team={r.team} />
                                        </Tooltip>
                                        {r.departed.length > 0 && (
                                            <Tooltip content={`Left the squad: ${r.departed.join(", ")}`}>
                                                <span className="inline-flex text-heat" role="img" aria-label="Roster change">
                                                    <svg
                                                        viewBox="0 0 20 20"
                                                        className="w-3.5 h-3.5"
                                                        fill="none"
                                                        stroke="currentColor"
                                                        strokeWidth="1.6"
                                                        strokeLinecap="round"
                                                        strokeLinejoin="round"
                                                        aria-hidden="true"
                                                    >
                                                        <path d="M3 7h13M13 4l3 3-3 3" />
                                                        <path d="M17 13H4M7 10l-3 3 3 3" />
                                                    </svg>
                                                </span>
                                            </Tooltip>
                                        )}
                                    </span>
                                </Td>
                                {showRegion && <Td className="hidden md:table-cell font-sans text-muted">{r.region ?? "–"}</Td>}
                                <Td align="right" className="text-fg">
                                    {Math.round(r.rating)}
                                </Td>
                                <Td align="right">
                                    <Change change={r.change} />
                                </Td>
                                <Td className="hidden sm:table-cell">
                                    <Sparkline data={r.history} minWidth={72} height={20} />
                                </Td>
                                <Td align="right" className="hidden md:table-cell text-muted">
                                    {r.sos ? (
                                        <Tooltip content={`Avg opp Elo ${r.sos.elo} over ${r.sos.series} series in the last 90 days`}>
                                            <span>{r.sos.rank}</span>
                                        </Tooltip>
                                    ) : (
                                        "–"
                                    )}
                                </Td>
                                <Td align="right" className="text-muted">
                                    {r.vrs?.rank ?? "–"}
                                </Td>
                                <Td align="right">
                                    <Gap roster={r} />
                                </Td>
                                {invites && (
                                    <Td align="right">
                                        <InviteCell odds={invites.byTeam.get(r.team)} />
                                    </Td>
                                )}
                                <Td align="right" className="hidden xl:table-cell text-muted">
                                    {r.vrs ? Math.round(r.vrs.points) : "–"}
                                </Td>
                            </Row>
                        ))
                    )}
                </TableBody>
            </DataTable>
            <LiquipediaCredit what="Match, roster, map and team logo data" />
        </Section>
    );
};

export const Rankings = () => {
    usePageTitle("Rankings");
    const [queryParams, setQueryParams] = useQueryParams();
    const requestedRegion = (queryParams.get("region") as RegionFilter) || "Global";
    const region = REGIONS.includes(requestedRegion) ? requestedRegion : "Global";
    const requestedView = queryParams.get("view") as View | null;
    const view: View = requestedView && VIEWS.includes(requestedView) ? requestedView : "elo";
    const requestedGrouping = queryParams.get("group") as Grouping | null;
    const grouping: Grouping = requestedGrouping === "team" ? "team" : "stint";

    const [query, setQuery] = useState(queryParams.get("q") ?? "");
    const urlQuery = queryParams.get("q") ?? "";
    useEffect(() => {
        setQuery(urlQuery);
    }, [urlQuery]);

    const handleQueryChange = (q: string) => {
        setQuery(q);
        setQueryParams({ q: q || null });
    };

    const { data, isLoading, error } = useQuery(eloRankingsQuery);

    if (isLoading) return <LoadingBar label="Loading rankings…" />;
    if (error || !data) {
        return (
            <EmptyState className="text-down">
                Error loading Elo rankings: {error instanceof Error ? error.message : "Unknown error"}
            </EmptyState>
        );
    }

    return (
        <div className="space-y-10">
            <PageHeader
                title="Rankings"
                actions={
                    <div className="flex flex-wrap gap-2">
                        {view === "elo" && (
                            <Select
                                aria-label="Region"
                                value={region}
                                options={REGIONS.map((r) => ({ value: r, label: r }))}
                                onChange={(e) => setQueryParams({ region: e.target.value === "Global" ? null : e.target.value })}
                            />
                        )}
                        {view !== "elo" && (
                            <Segmented
                                aria-label="Team stat grouping"
                                options={GROUPING_OPTIONS}
                                value={grouping}
                                onChange={(v) => setQueryParams({ group: v === "stint" ? null : v })}
                            />
                        )}
                        <TextInput
                            value={query}
                            onChange={(e) => handleQueryChange(e.target.value)}
                            placeholder={view === "elo" ? "Team or player" : "Team or IGL"}
                            aria-label={view === "elo" ? "Filter rosters by team or player" : "Filter teams by name or IGL"}
                            className="w-44"
                        />
                        <Segmented
                            aria-label="Stat type"
                            options={VIEW_OPTIONS}
                            value={view}
                            onChange={(v) => setQueryParams({ view: v === "elo" ? null : v, sort: null, rev: null })}
                        />
                    </div>
                }
            />

            {view === "elo" && <EloTable data={data} region={region} query={query} />}
            {view === "duels" && <TeamDuels query={query} grouping={grouping} />}
            {view === "rounds" && <TeamRounds query={query} grouping={grouping} />}
            {view === "tactics" && <TeamTactics query={query} grouping={grouping} />}
            {view === "tactics" && <TeamClutch query={query} grouping={grouping} />}
        </div>
    );
};
