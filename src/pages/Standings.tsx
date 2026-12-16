import { useState, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { useTableSort } from "../hooks/useTableSort.ts";
import { columnOrder, rankOrder } from "../utils/tableSort.ts";
import { rosterMatches } from "../utils/search.ts";
import {
    DataTable,
    TableHead,
    TableBody,
    Row,
    Td,
    Th,
    SortHeader,
} from "../components/DataTable.tsx";
import {
    Button,
    DataFreshness,
    EmptyState,
    HeaderHint,
    LoadingBar,
    PageHeader,
    Section,
    Segmented,
    TextInput,
    Tooltip,
} from "../components/ui.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { RosterPlayers } from "../components/RosterPlayers.tsx";
import { TeamLink } from "../components/TeamLink.tsx";
import { eloRankingsQuery } from "../data/queries.ts";
import { matchPreviousRanks } from "../vrs/rankMatching.ts";
import { standingsQuery, vrsTeamPages } from "../data/standings.ts";
import type { Region } from "../vrs/types.ts";

const REGIONS: Array<"Global" | Region> = ["Global", "Europe", "Americas", "Asia"];
const SORT_KEYS = [
    "rank",
    "team",
    "players",
    "points",
    "bountyOffered",
    "bountyCollected",
    "opponentNetwork",
    "lanFactor",
] as const;

type SortKey = (typeof SORT_KEYS)[number];

type View = "Live" | "Published";
const VIEWS: View[] = ["Live", "Published"];
const ROW_LIMIT = 100;

const RankChange = ({ now, before }: { now: number | null; before: number | null | undefined }) => {
    if (now === null) return null;
    if (before === null || before === undefined) {
        return (
            <Tooltip content="New to standings this snapshot">
                <span className="text-accent">new</span>
            </Tooltip>
        );
    }
    const diff = before - now;
    if (diff === 0) return <span className="text-muted/50">–</span>;
    return (
        <Tooltip content={diff > 0 ? `Up ${diff} places from #${before}` : `Down ${-diff} places from #${before}`}>
            <span className={diff > 0 ? "text-up" : "text-down"}>{diff > 0 ? `▲${diff}` : `▼${-diff}`}</span>
        </Tooltip>
    );
};

export const Standings = () => {
    const [queryParams, setQueryParams] = useQueryParams();
    const currentRegion = (queryParams.get("region") as "Global" | Region) || "Global";
    const selectedRegion = REGIONS.includes(currentRegion) ? currentRegion : "Global";

    const [query, setQuery] = useState(queryParams.get("q") ?? "");
    const urlQuery = queryParams.get("q") ?? "";
    useEffect(() => {
        setQuery(urlQuery);
    }, [urlQuery]);

    const handleQueryChange = (q: string) => {
        setQuery(q);
        setQueryParams({ q: q || null });
    };

    const published = useQuery(standingsQuery("latest"));
    const liveQuery = useQuery(standingsQuery("live"));
    const hasLive = !!liveQuery.data;
    const view: View = hasLive && queryParams.get("view") !== "published" ? "Live" : "Published";
    const { data, isLoading, error } = view === "Live" ? liveQuery : published;
    const isLive = view === "Live";

    const { sort, onSort } = useTableSort<SortKey>(SORT_KEYS);
    const elo = useQuery(eloRankingsQuery);
    const teamPages = useMemo(
        () => vrsTeamPages(data?.rosters ?? [], elo.data?.rosters ?? []),
        [data, elo.data]
    );

    const filteredRosters = useMemo(() => {
        if (!data?.rosters) return [];
        if (selectedRegion === "Global") return data.rosters;
        return data.rosters.filter((r) => r.region === selectedRegion);
    }, [data, selectedRegion]);

    const matchingRosters = useMemo(() => {
        if (!query.trim()) return filteredRosters;
        return filteredRosters.filter((r) =>
            rosterMatches(r.teamName, r.players, query)
        );
    }, [filteredRosters, query]);

    const sortedRosters = useMemo(() => {
        const rosters = [...matchingRosters];
        const isGlobal = selectedRegion === "Global";

        rosters.sort((a, b) => {
            const aRank = isGlobal ? a.globalRank : a.regionalRank;
            const bRank = isGlobal ? b.globalRank : b.regionalRank;

            switch (sort.key) {
                case "rank":
                    return rankOrder(aRank, bRank, sort.reversed);
                case "team":
                    return columnOrder(a.teamName, b.teamName, {
                        ascending: true,
                        reversed: sort.reversed,
                    });
                case "players":
                    return columnOrder(a.players.join(", "), b.players.join(", "), {
                        ascending: true,
                        reversed: sort.reversed,
                    });
                case "points":
                    return columnOrder(a.points, b.points, {
                        ascending: false,
                        reversed: sort.reversed,
                    });
                case "bountyOffered":
                    return columnOrder(a.factors.bountyOffered, b.factors.bountyOffered, {
                        ascending: false,
                        reversed: sort.reversed,
                    });
                case "bountyCollected":
                    return columnOrder(a.factors.bountyCollected, b.factors.bountyCollected, {
                        ascending: false,
                        reversed: sort.reversed,
                    });
                case "opponentNetwork":
                    return columnOrder(a.factors.opponentNetwork, b.factors.opponentNetwork, {
                        ascending: false,
                        reversed: sort.reversed,
                    });
                case "lanFactor":
                    return columnOrder(a.factors.lanFactor, b.factors.lanFactor, {
                        ascending: false,
                        reversed: sort.reversed,
                    });
                default:
                    return rankOrder(aRank, bRank, false);
            }
        });

        return rosters;
    }, [matchingRosters, selectedRegion, sort]);

    const handleSelectRegion = (region: "Global" | Region) => {
        setQueryParams({ region: region === "Global" ? null : region });
    };

    const isGlobal = selectedRegion === "Global";
    const showChange = isLive && isGlobal;
    const columnCount = showChange ? 9 : 8;

    // Keyed by view and region so switching either collapses the list again.
    const listKey = `${view}/${selectedRegion}`;
    const [expandedList, setExpandedList] = useState<string | null>(null);
    const truncated = !query.trim() && expandedList !== listKey && sortedRosters.length > ROW_LIMIT;
    const shownRosters = truncated ? sortedRosters.slice(0, ROW_LIMIT) : sortedRosters;

    const rankFallback = useMemo(() => {
        if (!showChange || !data?.rosters || !published.data?.rosters) return null;
        return matchPreviousRanks(data.rosters, published.data.rosters);
    }, [showChange, data?.rosters, published.data?.rosters]);

    if (isLoading || (!hasLive && liveQuery.isLoading)) {
        return <LoadingBar label="Loading standings…" />;
    }

    if (error || !data) {
        return (
            <EmptyState className="text-down">
                Error loading standings: {error instanceof Error ? error.message : "Unknown error"}
            </EmptyState>
        );
    }

    return (
        <div className="space-y-10">
            <PageHeader
                title="VRS"
                subtitle={
                    <>
                        Valve Regional Standings /{" "}
                        <DataFreshness
                            date={(liveQuery.data ?? data).generatedAt.slice(0, 10)}
                            items={[
                                ...(liveQuery.data?.asOf ? [{ label: "Live", value: `matches through ${liveQuery.data.asOf}` }] : []),
                                ...(published.data ? [{ label: "Published", value: `Valve snapshot ${published.data.snapshotDate}` }] : []),
                                { label: "Model", value: `Valve's code at ${data.modelCommit.slice(0, 7)}` },
                                ...(hasLive
                                    ? [{ label: "Note", value: "Live runs Valve's model on Liquipedia results. It places about 45 of Valve's top 50 within two ranks." }]
                                    : []),
                            ]}
                        />
                    </>
                }
                actions={
                    <div className="flex flex-wrap gap-2">
                        <TextInput
                            value={query}
                            onChange={(e) => handleQueryChange(e.target.value)}
                            placeholder="Team or player"
                            aria-label="Filter rosters by team or player"
                            className="w-44"
                        />
                        {hasLive && (
                            <Segmented
                                aria-label="Standings source"
                                options={VIEWS}
                                value={view}
                                onChange={(v) => setQueryParams({ view: v === "Live" ? null : "published" })}
                            />
                        )}
                        <Segmented
                            aria-label="Region"
                            options={REGIONS}
                            value={selectedRegion}
                            onChange={handleSelectRegion}
                        />
                    </div>
                }
            />

            <Section
                title={selectedRegion}
                actions={
                    <span className="text-xs font-mono text-muted">
                        {isLive ? (data.asOf ?? data.snapshotDate) : data.snapshotDate}
                    </span>
                }
            >
                <DataTable>
                    <TableHead>
                        <SortHeader
                            sortKey="rank"
                            sort={sort}
                            onSort={onSort}
                            ascending
                            className="w-px"
                        >
                            #
                        </SortHeader>
                        {showChange && (
                            <Th scope="col" className="w-px">
                                <Tooltip content={`Global rank change since the ${data.previousSnapshot} snapshot`}>
                                    ±
                                </Tooltip>
                            </Th>
                        )}
                        <SortHeader sortKey="team" sort={sort} onSort={onSort} ascending align="left">
                            Team
                        </SortHeader>
                        <SortHeader
                            sortKey="players"
                            sort={sort}
                            onSort={onSort}
                            ascending
                            align="left"
                            className="hidden md:table-cell"
                        >
                            Players
                        </SortHeader>
                        <SortHeader sortKey="points" sort={sort} onSort={onSort}>
                            <HeaderHint hint="VRS points: the four factors to the right set a starting rating, then match results move it.">
                                Points
                            </HeaderHint>
                        </SortHeader>
                        <SortHeader
                            sortKey="bountyOffered"
                            sort={sort}
                            onSort={onSort}
                            className="hidden lg:table-cell"
                        >
                            <HeaderHint hint="Prize money this roster has won recently. The more it has won, the more beating it is worth.">
                                Bounty Off.
                            </HeaderHint>
                        </SortHeader>
                        <SortHeader
                            sortKey="bountyCollected"
                            sort={sort}
                            onSort={onSort}
                            className="hidden lg:table-cell"
                        >
                            <HeaderHint hint="How valuable the teams this roster has beaten are, by their bounty and the event's prize pool.">
                                Bounty Col.
                            </HeaderHint>
                        </SortHeader>
                        <SortHeader
                            sortKey="opponentNetwork"
                            sort={sort}
                            onSort={onSort}
                            className="hidden xl:table-cell"
                        >
                            <HeaderHint hint="How many different teams this roster has beaten recently.">Opp. Net.</HeaderHint>
                        </SortHeader>
                        <SortHeader
                            sortKey="lanFactor"
                            sort={sort}
                            onSort={onSort}
                            className="hidden xl:table-cell"
                        >
                            <HeaderHint hint="Recent wins on LAN.">LAN</HeaderHint>
                        </SortHeader>
                    </TableHead>
                    <TableBody>
                        {sortedRosters.length === 0 ? (
                            <tr>
                                <td colSpan={columnCount}>
                                    <EmptyState>
                                        {query.trim() ? `No teams match “${query.trim()}”` : "No teams found"}
                                    </EmptyState>
                                </td>
                            </tr>
                        ) : (
                            shownRosters.map((roster, i) => {
                                const rank = isGlobal ? roster.globalRank : roster.regionalRank;
                                const players = <RosterPlayers players={roster.players.map((nick) => ({ nick }))} />;

                                return (
                                    <Row key={roster.rosterKey || `unkeyed-${i}`}>
                                        <Td align="right" className="text-muted">
                                            {rank ?? "–"}
                                        </Td>
                                        {showChange && (
                                            <Td align="right" className="text-[10px]">
                                                <RankChange
                                                    now={roster.globalRank}
                                                    before={roster.previousRank ?? rankFallback?.get(roster.rosterKey)}
                                                />
                                            </Td>
                                        )}
                                        <Td className="font-sans">
                                            <TeamLink
                                                team={teamPages.get(roster.rosterKey) ?? roster.teamName}
                                                label={roster.teamName}
                                            />
                                            <span className="md:hidden block pl-7 text-[10px] font-mono text-muted">
                                                {players}
                                            </span>
                                        </Td>
                                        <Td className="hidden md:table-cell font-sans text-muted">{players}</Td>
                                        <Td align="right" className="text-fg">
                                            {Math.round(roster.points)}
                                        </Td>
                                        <Td align="right" className="hidden lg:table-cell text-muted">
                                            {roster.factors.bountyOffered.toFixed(3)}
                                        </Td>
                                        <Td align="right" className="hidden lg:table-cell text-muted">
                                            {roster.factors.bountyCollected.toFixed(3)}
                                        </Td>
                                        <Td align="right" className="hidden xl:table-cell text-muted">
                                            {roster.factors.opponentNetwork.toFixed(3)}
                                        </Td>
                                        <Td align="right" className="hidden xl:table-cell text-muted">
                                            {roster.factors.lanFactor.toFixed(3)}
                                        </Td>
                                    </Row>
                                );
                            })
                        )}
                    </TableBody>
                </DataTable>
                {truncated && (
                    <Button variant="ghost" size="sm" onClick={() => setExpandedList(listKey)}>
                        Show all {sortedRosters.length} teams
                    </Button>
                )}
                <LiquipediaCredit what="Standings, roster and team logo data" />
            </Section>
        </div>
    );
};
