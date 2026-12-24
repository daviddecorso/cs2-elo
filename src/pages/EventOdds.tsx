import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { usePageTitle } from "../hooks/usePageTitle.ts";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { useMediaQuery } from "../hooks/useMediaQuery.ts";
import { useTableSort } from "../hooks/useTableSort.ts";
import { columnOrder } from "../utils/tableSort.ts";
import { textMatches } from "../utils/search.ts";
import { DataTable, ExpandButton, Row, SortHeader, TableBody, TableHead, Td, Th } from "../components/DataTable.tsx";
import { StatusChip, TeamGrid } from "../components/EventField.tsx";
import { Button, DataRow, EmptyState, HeaderHint, Inset, Label, LoadingBar, PageHeader, Section, Segmented, TextInput, Toolbar } from "../components/ui.tsx";
import { Bracket, LiveBracket } from "../components/Bracket.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { TeamLink } from "../components/TeamLink.tsx";
import { EventLogo, EventTitle } from "../components/EventLogo.tsx";
import { liquipediaUrl } from "../utils/liquipedia.ts";
import { buttonClasses } from "../components/buttonStyles.ts";
import { percent, shortDate, usd } from "../utils/format.ts";
import type { EloEntry } from "../sim/calendar.ts";
import { fetchSimJson } from "../sim/fetch.ts";
import type { EventIndexEntry, EventOdds as EventOddsData, EventOddsTeam, LiveBracketStage, SeasonEvent, SeasonImpact, SeasonImpactTeam, StageBracket } from "../sim/types.ts";
import { eloRankingsQuery, eventBracketQuery, seasonIndexQuery } from "../data/queries.ts";
import { SeasonEventPage, WhoShouldGo } from "./SeasonEvent.tsx";


/** Probability of finishing at or above `label` in the event's best-first placement list. */
const atLeast = (team: EventOddsTeam, labels: string[], label: string) =>
    labels.slice(0, labels.indexOf(label) + 1).reduce((sum, l) => sum + (team.placements[l] ?? 0), 0);

/** Chevron toggles this event's detail row; the name goes to the team page. */
const ExpandableTeam = ({ team, expanded, onToggle }: { team: string; expanded: boolean; onToggle: () => void }) => (
    <span className="inline-flex items-center gap-2">
        <ExpandButton expanded={expanded} label={`${team} placement odds`} onToggle={onToggle} />
        <TeamLink team={team} />
    </span>
);

const Pct = ({ p, strong = false }: { p: number; strong?: boolean }) => (
    <span className={p === 0 ? "text-muted/50" : strong ? "text-fg" : "text-muted"}>{percent(p)}</span>
);

const Placements = ({ team, data }: { team: EventOddsTeam; data: EventOddsData }) => (
    <Inset className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4 text-xs font-mono">
        <dl className="space-y-0.5">
            <Label>Placement</Label>
            {data.placements.map((l) => (
                <DataRow key={l} label={l}>
                    <Pct p={team.placements[l] ?? 0} strong />
                    {data.prizes && <span className="text-muted"> / ${(data.prizes[l] ?? 0).toLocaleString("en-US")}</span>}
                </DataRow>
            ))}
        </dl>
        <div className="space-y-1">
            <Label>Team</Label>
            <DataRow label="Elo">{team.rating === null ? "Unrated (tier 2 mean)" : Math.round(team.rating)}</DataRow>
        </div>
    </Inset>
);

export const EventOdds = () => {
    const { slug = "" } = useParams();
    const [queryParams, setQueryParams] = useQueryParams();
    const [query, setQuery] = useState(queryParams.get("q") ?? "");
    const urlQuery = queryParams.get("q") ?? "";
    useEffect(() => {
        setQuery(urlQuery);
    }, [urlQuery]);

    const handleQueryChange = (q: string) => {
        setQuery(q);
        setQueryParams({ q: q || null });
    };

    const { data, isLoading, error } = useQuery({
        queryKey: ["sim", "event", slug],
        queryFn: () => fetchSimJson<EventOddsData>(`events/${slug}.json`),
    });
    const liveBracket = useQuery(eventBracketQuery(slug));
    usePageTitle(data?.name);
    const later = useMemo(() => data?.stages ?? [], [data]);
    const sortKeys = useMemo(() => ["win", "team", "rating", "final", ...later.map((s) => s.id)], [later]);
    const { sort, onSort } = useTableSort<string>(sortKeys);
    const [expanded, setExpanded] = useState<Set<string>>(new Set());

    const teams = useMemo(() => {
        if (!data) return [];
        const matching = data.teams.filter((t) => textMatches(t.team, query));
        const value = (t: EventOddsTeam): number | string | null => {
            if (sort.key === "team") return t.team;
            if (sort.key === "rating") return t.rating;
            if (sort.key === "final") return atLeast(t, data.placements, "2");
            if (sort.key === "win") return t.placements["1"] ?? 0;
            return t.reach[sort.key] ?? 0;
        };
        return [...matching].sort((a, b) =>
            columnOrder(value(a), value(b), { ascending: sort.key === "team", reversed: sort.reversed })
        );
    }, [data, query, sort]);

    if (isLoading) return <LoadingBar label="Loading event odds…" />;
    if (data === null) return <SeasonEventPage slug={slug} />;
    if (error || !data) {
        return <EmptyState className="text-down">Error loading event odds: {error instanceof Error ? error.message : "Unknown error"}</EmptyState>;
    }

    const toggle = (team: string) =>
        setExpanded((prev) => {
            const next = new Set(prev);
            if (next.has(team)) next.delete(team);
            else next.add(team);
            return next;
        });
    const columns = 5 + later.length;

    return (
        <div className="space-y-10">
            <PageHeader
                eyebrow={
                    <Link to="/events" className="hover:text-fg">
                        Events
                    </Link>
                }
                title={<EventTitle slug={slug} name={data.name} />}
                actions={
                    <div className="flex flex-wrap items-end gap-2">
                        <a href={liquipediaUrl(data.liquipedia)} target="_blank" rel="noopener noreferrer" className={buttonClasses({ size: "sm" })}>
                            Liquipedia ↗
                        </a>
                        <TextInput
                            value={query}
                            onChange={(e) => handleQueryChange(e.target.value)}
                            placeholder="Filter teams"
                            aria-label="Filter teams"
                            className="w-44"
                        />
                    </div>
                }
            />
            <Section
                title="Placement odds"
                actions={
                    <span className="text-xs font-mono text-muted">
                        {query.trim()
                            ? `${teams.length} of ${data.teams.length} teams`
                            : `${teams.length} teams`}
                    </span>
                }
            >
                <DataTable>
                    <TableHead>
                        <SortHeader sortKey="team" sort={sort} onSort={onSort} ascending align="left">
                            Team
                        </SortHeader>
                        <SortHeader sortKey="rating" sort={sort} onSort={onSort} className="hidden sm:table-cell">
                            Elo
                        </SortHeader>
                        {later.map((s) => (
                            <SortHeader key={s.id} sortKey={s.id} sort={sort} onSort={onSort}>
                                {s.name}
                            </SortHeader>
                        ))}
                        <SortHeader sortKey="final" sort={sort} onSort={onSort}>
                            Final
                        </SortHeader>
                        <SortHeader sortKey="win" sort={sort} onSort={onSort}>
                            Win
                        </SortHeader>
                    </TableHead>
                    <TableBody>
                        {teams.length === 0 ? (
                            <tr>
                                <td colSpan={columns}>
                                    <EmptyState>
                                        {query.trim() ? `No teams match “${query.trim()}”` : "No teams found"}
                                    </EmptyState>
                                </td>
                            </tr>
                        ) : (
                            teams.map((t) => {
                            const isExpanded = expanded.has(t.team);
                            return (
                                <React.Fragment key={t.team}>
                                    <Row>
                                        <Td className="font-sans">
                                            <ExpandableTeam team={t.team} expanded={isExpanded} onToggle={() => toggle(t.team)} />
                                        </Td>
                                        <Td align="right" className="hidden sm:table-cell text-muted">
                                            {t.rating === null ? "–" : Math.round(t.rating)}
                                        </Td>
                                        {later.map((s) => (
                                            <Td key={s.id} align="right">
                                                <Pct p={t.reach[s.id] ?? 0} />
                                            </Td>
                                        ))}
                                        <Td align="right">
                                            <Pct p={atLeast(t, data.placements, "2")} />
                                        </Td>
                                        <Td align="right">
                                            <Pct p={t.placements["1"] ?? 0} strong />
                                        </Td>
                                    </Row>
                                    {isExpanded && (
                                        <tr>
                                            <td colSpan={columns} className="px-3 pt-1 pb-3">
                                                <Placements team={t} data={data} />
                                            </td>
                                        </tr>
                                    )}
                                </React.Fragment>
                            );
                        })
                    )}
                    </TableBody>
                </DataTable>
                <LiquipediaCredit what="Brackets, results, prize, event and team logo data" />
            </Section>
            <ImpactSection slug={slug} />
            <WhoShouldGo slug={slug} />
            {((data.bracket && data.bracket.length > 0) || (liveBracket.data && liveBracket.data.stages.length > 0)) && (
                <BracketSection stages={data.bracket ?? []} liveStages={liveBracket.data?.stages ?? []} />
            )}
        </div>
    );
};

const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(1)}`;

const Delta = ({ value, runs, minRuns }: { value: number | undefined; runs?: number; minRuns: number }) => {
    if (value === undefined) return <span className="text-muted/50">–</span>;
    const low = runs !== undefined && runs < minRuns;
    return (
        <span className={low ? "text-muted/50" : value > 0 ? "text-up" : value < 0 ? "text-down" : "text-muted"} title={low ? `Only ${runs} runs` : undefined}>
            {signed(value)}
        </span>
    );
};

const ImpactPlacements = ({ team, minRuns }: { team: SeasonImpactTeam; minRuns: number }) => (
    <Inset className="text-xs font-mono">
        <dl className="space-y-0.5 max-w-md">
            <Label>Placement / share / points change (starting value + head to head)</Label>
            {team.placements.map((p) => (
                <DataRow key={p.placement} label={p.placement}>
                    <Pct p={p.p} strong /> / <Delta value={p.delta} runs={p.runs} minRuns={minRuns} />
                    <span className="text-muted">
                        {" "}
                        ({signed(p.start)} + {signed(p.h2h)})
                    </span>
                </DataRow>
            ))}
        </dl>
    </Inset>
);

const ImpactSection = ({ slug }: { slug: string }) => {
    const { data } = useQuery({
        queryKey: ["sim", "season", "impact", slug],
        queryFn: () => fetchSimJson<SeasonImpact>(`season/impact/${slug}.json`),
    });
    const { sort, onSort } = useTableSort<string>(["expected", "win", "worst", "team"]);
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const lastLabel = (t: SeasonImpactTeam) => t.placements[t.placements.length - 1];
    const teams = useMemo(() => {
        if (!data) return [];
        const value = (t: SeasonImpactTeam): number | string | null => {
            if (sort.key === "team") return t.team;
            if (sort.key === "win") return t.placements.find((p) => p.placement === "1")?.delta ?? null;
            if (sort.key === "worst") return lastLabel(t)?.delta ?? null;
            return t.expected;
        };
        return [...data.teams].sort((a, b) => columnOrder(value(a), value(b), { ascending: sort.key === "team", reversed: sort.reversed }));
    }, [data, sort]);
    if (!data || data.teams.length === 0) return null;

    const toggle = (team: string) =>
        setExpanded((prev) => {
            const next = new Set(prev);
            if (next.has(team)) next.delete(team);
            else next.add(team);
            return next;
        });

    return (
        <Section
            title="VRS impact"
        >
            <DataTable>
                <TableHead>
                    <SortHeader sortKey="team" sort={sort} onSort={onSort} ascending align="left">
                        Team
                    </SortHeader>
                    <SortHeader sortKey="expected" sort={sort} onSort={onSort}>
                        Expected
                    </SortHeader>
                    <SortHeader sortKey="win" sort={sort} onSort={onSort}>
                        If win
                    </SortHeader>
                    <SortHeader sortKey="worst" sort={sort} onSort={onSort}>
                        If last
                    </SortHeader>
                </TableHead>
                <TableBody>
                    {teams.map((t) => {
                        const isExpanded = expanded.has(t.team);
                        const win = t.placements.find((p) => p.placement === "1");
                        const worst = lastLabel(t);
                        return (
                            <React.Fragment key={t.team}>
                                <Row>
                                    <Td className="font-sans">
                                        <ExpandableTeam team={t.team} expanded={isExpanded} onToggle={() => toggle(t.team)} />
                                    </Td>
                                    <Td align="right">
                                        <Delta value={t.expected} minRuns={data.minRuns} />
                                    </Td>
                                    <Td align="right">
                                        <Delta value={win?.delta} runs={win?.runs} minRuns={data.minRuns} />
                                    </Td>
                                    <Td align="right">
                                        <Delta value={worst?.delta} runs={worst?.runs} minRuns={data.minRuns} />
                                    </Td>
                                </Row>
                                {isExpanded && (
                                    <tr>
                                        <td colSpan={4} className="px-3 pt-1 pb-3">
                                            <ImpactPlacements team={t} minRuns={data.minRuns} />
                                        </td>
                                    </tr>
                                )}
                            </React.Fragment>
                        );
                    })}
                </TableBody>
            </DataTable>
            <LiquipediaCredit what="Fields, results and prize data" />
        </Section>
    );
};

/** The first stage with an unplayed match, else the last. */
const currentStage = (stages: StageBracket[]) =>
    (stages.find((s) => s.slots.some((slot) => !slot.results)) ?? stages[stages.length - 1]).id;

const currentLiveStage = (stages: LiveBracketStage[]) =>
    (stages.find((s) => s.matches.some((m) => !m.finished)) ?? stages[stages.length - 1]).id;

const BracketSection = ({ stages, liveStages }: { stages: StageBracket[]; liveStages: LiveBracketStage[] }) => {
    const hasSim = stages.length > 0;
    const hasLive = liveStages.length > 0;
    const [mode, setMode] = useState<"sim" | "live">(hasSim ? "sim" : "live");
    const activeMode = mode === "sim" && !hasSim ? "live" : mode === "live" && !hasLive ? "sim" : mode;
    const [stageId, setStageId] = useState(() => (hasSim ? currentStage(stages) : ""));
    const [liveStageId, setLiveStageId] = useState(() => (hasLive ? currentLiveStage(liveStages) : ""));
    const [selected, setSelected] = useState<string | null>(null);
    const stage = stages.find((s) => s.id === stageId) ?? stages[0];
    const liveStage = liveStages.find((s) => s.id === liveStageId) ?? liveStages[0];

    return (
        <Section
            title="Bracket"
            actions={
                hasSim && hasLive ? (
                    <Segmented
                        aria-label="Bracket view"
                        options={[
                            { value: "sim" as const, label: "Simulated odds" },
                            { value: "live" as const, label: "Liquipedia bracket" },
                        ]}
                        value={activeMode}
                        onChange={setMode}
                    />
                ) : undefined
            }
        >
            {activeMode === "sim" && stage ? (
                <>
                    {stages.length > 1 && (
                        <div className="overflow-x-auto">
                            <Segmented
                                aria-label="Stage"
                                options={stages.map((s) => ({ value: s.id, label: s.name }))}
                                value={stage.id}
                                onChange={setStageId}
                            />
                        </div>
                    )}
                    <Bracket stage={stage} selected={selected} onSelect={(team) => setSelected((prev) => (prev === team ? null : team))} />
                    <LiquipediaCredit what="Brackets, results and team logo data" />
                </>
            ) : liveStage ? (
                <>
                    {liveStages.length > 1 && (
                        <div className="overflow-x-auto">
                            <Segmented
                                aria-label="Bracket stage"
                                options={liveStages.map((s) => ({ value: s.id, label: s.name }))}
                                value={liveStage.id}
                                onChange={setLiveStageId}
                            />
                        </div>
                    )}
                    <LiveBracket stage={liveStage} selected={selected} onSelect={(team) => setSelected((prev) => (prev === team ? null : team))} />
                    <LiquipediaCredit what="Brackets, results, scores and team logo data" page={liveStage.page} />
                </>
            ) : null}
        </Section>
    );
};

type EventView = "upcoming" | "past";
const EVENT_FILTERS = [
    { value: "top", label: "Top events" },
    { value: "lan", label: "LAN" },
    { value: "projected", label: "Projected" },
    { value: "all", label: "All" },
] as const;
type EventFilter = (typeof EVENT_FILTERS)[number]["value"];
/** Tailwind's `md`. */
const TEAMS_COLUMN_QUERY = "(min-width: 48rem)";

interface EventRow {
    slug: string;
    name: string;
    startDate: string;
    endDate: string;
    tier: number | null;
    kind: "lan" | "online" | null;
    hasBracket: boolean;
    hasLiveBracket: boolean;
    /** Its season-simulation entry; null for bracket events the season calendar leaves out. */
    season: SeasonEvent | null;
}

const matchesEventFilter = (e: EventRow, filter: EventFilter): boolean => {
    if (filter === "all") return true;
    if (filter === "lan") return e.kind === "lan";
    if (filter === "projected") return Boolean(e.season?.projection);
    return e.hasBracket || (e.tier !== null && e.tier <= 2);
};

const monthLabel = (month: string) => new Date(`${month}-01T12:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

const metaOf = ({ kind, tier, season, hasBracket, hasLiveBracket }: EventRow) =>
    [
        kind === "lan" ? "LAN" : kind === "online" ? "Online" : null,
        tier !== null ? `Tier ${tier}` : null,
        season?.location?.region ?? null,
        season && season.prizePool > 0 ? usd(season.prizePool) : null,
        hasBracket ? "bracket odds" : hasLiveBracket ? "bracket" : null,
    ]
        .filter(Boolean)
        .join(" · ");

interface EventTableRowProps {
    event: EventRow;
    showTeams: boolean;
    teamsColumn: boolean;
    elo: ReadonlyMap<string, EloEntry>;
}

const EventTableRow = ({ event: e, showTeams, teamsColumn, elo }: EventTableRowProps) => {
    const dates = `${shortDate(e.startDate)}–${shortDate(e.endDate)}`;
    const simulated = e.hasBracket || Boolean(e.season?.simulated);
    return (
        <Row className={simulated ? "" : "opacity-60"}>
            <Td className="hidden sm:table-cell align-top text-muted">{dates}</Td>
            <Td className="align-top whitespace-normal!">
                <div className="flex items-start gap-2.5">
                    <EventLogo slug={e.slug} reserveSpace />
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-sans">
                            <Link to={`/events/${e.slug}`} className="font-medium text-fg hover:text-accent">
                                {e.name}
                            </Link>
                            {e.season && (e.season.simulated || !e.hasBracket) && <StatusChip event={e.season} />}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted">
                            <span className="sm:hidden">{dates} · </span>
                            {metaOf(e)}
                        </div>
                        {showTeams && !teamsColumn && e.season && e.season.field.length > 0 && (
                            <div className="mt-2">
                                <TeamGrid event={e.season} elo={elo} />
                            </div>
                        )}
                    </div>
                </div>
            </Td>
            {teamsColumn && (
                <Td className="align-top whitespace-normal!">{e.season ? <TeamGrid event={e.season} elo={elo} /> : <span className="text-muted">–</span>}</Td>
            )}
        </Row>
    );
};

export const EventList = () => {
    usePageTitle("Events");
    const [searchParams, setParams] = useQueryParams();
    const { data, isLoading, error } = useQuery({
        queryKey: ["sim", "events"],
        queryFn: () => fetchSimJson<EventIndexEntry[]>("events/index.json"),
    });
    const season = useQuery(seasonIndexQuery);
    const { data: rankings } = useQuery(eloRankingsQuery);
    const elo = useMemo(() => {
        const out = new Map<string, EloEntry>();
        for (const r of rankings?.rosters ?? []) if (!out.has(r.team)) out.set(r.team, { rating: r.rating, rank: r.rank });
        return out;
    }, [rankings]);
    const hasTeamsColumn = useMediaQuery(TEAMS_COLUMN_QUERY);

    const view: EventView = searchParams.get("view") === "past" ? "past" : "upcoming";
    const requestedFilter = searchParams.get("show");
    const filter: EventFilter = EVENT_FILTERS.find((f) => f.value === requestedFilter)?.value ?? "top";
    const urlQuery = searchParams.get("q") ?? "";
    const [query, setQuery] = useState(urlQuery);
    useEffect(() => {
        setQuery(urlQuery);
    }, [urlQuery]);
    const handleQueryChange = (q: string) => {
        setQuery(q);
        setParams({ q: q || null });
    };

    const rows = useMemo<EventRow[]>(() => {
        const calendar = new Map((season.data?.events ?? []).map((e) => [e.slug, e]));
        const withLiveBracket = new Set(season.data?.brackets ?? []);
        const bracketRows = (data ?? []).map((e): EventRow => {
            const c = calendar.get(e.slug);
            return {
                slug: e.slug,
                name: e.name,
                startDate: e.startDate,
                endDate: e.endDate,
                tier: c?.tier ?? (e.major ? 1 : null),
                kind: c?.kind ?? (e.lan === undefined ? null : e.lan ? "lan" : "online"),
                hasBracket: true,
                hasLiveBracket: withLiveBracket.has(e.slug),
                season: c ?? null,
            };
        });
        const bracketSlugs = new Set(bracketRows.map((r) => r.slug));
        const withField = new Set(season.data?.fields ?? []);
        const calendarRows = (season.data?.events ?? [])
            .filter((e) => withField.has(e.slug) && !bracketSlugs.has(e.slug))
            .map(
                (e): EventRow => ({
                    slug: e.slug,
                    name: e.name,
                    startDate: e.startDate,
                    endDate: e.endDate,
                    tier: e.tier,
                    kind: e.kind,
                    hasBracket: false,
                    hasLiveBracket: withLiveBracket.has(e.slug),
                    season: e,
                })
            );
        return [...bracketRows, ...calendarRows];
    }, [data, season.data]);

    const today = new Date().toISOString().slice(0, 10);
    const inView = useMemo(
        () => rows.filter((e) => (view === "upcoming" ? e.endDate >= today : e.endDate < today)),
        [rows, view, today]
    );
    const visible = useMemo(() => {
        const trimmed = query.trim();
        return inView
            .filter((e) => matchesEventFilter(e, filter) && (!trimmed || textMatches(e.name, trimmed)))
            .sort((a, b) => (view === "upcoming" ? a.startDate.localeCompare(b.startDate) : b.endDate.localeCompare(a.endDate)));
    }, [inView, filter, query, view]);
    const showTeams = view === "upcoming";
    const teamsColumn = showTeams && hasTeamsColumn;
    const months = useMemo(() => {
        const out = new Map<string, EventRow[]>();
        for (const e of visible) {
            const month = (view === "upcoming" ? e.startDate : e.endDate).slice(0, 7);
            const events = out.get(month);
            if (events) events.push(e);
            else out.set(month, [e]);
        }
        return [...out];
    }, [visible, view]);

    if (isLoading || season.isLoading) return <LoadingBar label="Loading events…" />;
    if (error) {
        return <EmptyState className="text-down">Error loading events: {error instanceof Error ? error.message : "Unknown error"}</EmptyState>;
    }
    if (rows.length === 0) return <EmptyState>No simulated events yet.</EmptyState>;

    return (
        <div className="space-y-10">
            <PageHeader title="Event odds" />

            <Toolbar>
                <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-end flex-wrap">
                    <div className="flex flex-wrap gap-4 items-end">
                        <div className="flex flex-col gap-1">
                            <Label as="span">View</Label>
                            <Segmented
                                aria-label="Event view"
                                options={[
                                    { value: "upcoming" as const, label: "Upcoming" },
                                    { value: "past" as const, label: "Past" },
                                ]}
                                value={view}
                                onChange={(next) => setParams({ view: next === "upcoming" ? null : next })}
                            />
                        </div>
                        <div className="flex flex-col gap-1">
                            <Label as="span">Filter</Label>
                            <Segmented
                                aria-label="Event filter"
                                options={[...EVENT_FILTERS]}
                                value={filter}
                                onChange={(show) => setParams({ show: show === "top" ? null : show })}
                            />
                        </div>
                        <TextInput
                            id="events-search"
                            label="Search"
                            value={query}
                            onChange={(e) => handleQueryChange(e.target.value)}
                            placeholder="Event"
                            className="w-40"
                        />
                    </div>
                    <div className="text-xs font-mono text-muted sm:self-end pb-1.5">
                        {`Showing ${visible.length} of ${inView.length} events`}
                    </div>
                </div>
            </Toolbar>

            {visible.length === 0 ? (
                <EmptyState>
                    <p>No {view} events fit this filter.</p>
                    <Button
                        variant="ghost"
                        size="sm"
                        className="mt-3"
                        onClick={() => {
                            setQuery("");
                            setParams({ show: "all", q: null });
                        }}
                    >
                        Show all events
                    </Button>
                </EmptyState>
            ) : (
                <Section>
                    <DataTable>
                        <TableHead>
                            <Th align="left" className="hidden sm:table-cell w-36">
                                Dates
                            </Th>
                            <Th align="left">Event</Th>
                            {teamsColumn && (
                                <Th align="left" className="w-104">
                                    <HeaderHint
                                        hint={`Likeliest winners first${season.data ? `, from ${season.data.n.toLocaleString("en-US")} season simulations as of ${season.data.asOf}` : ""}. Faded teams attend in under half of them.`}
                                    >
                                        Likely teams
                                    </HeaderHint>
                                </Th>
                            )}
                        </TableHead>
                        <TableBody>
                            {months.map(([month, events]) => (
                                <React.Fragment key={month}>
                                    <tr>
                                        <th scope="colgroup" colSpan={teamsColumn ? 3 : 2} className="px-3 pt-5 pb-1.5 text-left">
                                            <Label as="span">{monthLabel(month)}</Label>
                                        </th>
                                    </tr>
                                    {events.map((e) => (
                                        <EventTableRow key={e.slug} event={e} showTeams={showTeams} teamsColumn={teamsColumn} elo={elo} />
                                    ))}
                                </React.Fragment>
                            ))}
                        </TableBody>
                    </DataTable>
                    <LiquipediaCredit what="Brackets, results, event dates, logos, prize pools and participant data" />
                </Section>
            )}
        </div>
    );
};
