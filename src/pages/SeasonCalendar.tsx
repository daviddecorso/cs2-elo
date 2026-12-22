import { useMemo, useState, type MouseEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { DataTable, Row, TableBody, TableHead, Td, Th } from "../components/DataTable.tsx";
import { Badge, Section, Segmented, Select, Tooltip } from "../components/ui.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { TeamLogo } from "../components/TeamLogo.tsx";
import { liquipediaUrl } from "../utils/liquipedia.ts";
import { percent, shortDate, usd } from "../utils/format.ts";
import { teamPath } from "../utils/teams.ts";
import { eloRankingsQuery } from "../data/queries.ts";
import { useEventPages } from "../hooks/useEventPages.ts";
import { ASSUMED_LABEL, SOURCE_LABEL, byWin, listJoin, type EloEntry } from "../sim/calendar.ts";
import type { SeasonEvent, SeasonIndex } from "../sim/types.ts";

const KINDS = [
    { value: "lan", label: "LANs" },
    { value: "all", label: "All" },
    { value: "projected", label: "Projected" },
] as const;
type KindFilter = (typeof KINDS)[number]["value"];
const kindMatches = (e: SeasonEvent, kind: KindFilter) => (kind === "all" ? true : kind === "lan" ? e.kind === "lan" : e.projection !== undefined);

const TIERS = [
    { value: "all", label: "All tiers" },
    { value: "1", label: "Tier 1" },
    { value: "2", label: "Tier 2" },
    { value: "3", label: "Tier 3" },
    { value: "4", label: "Tier 4" },
] as const;
type TierFilter = (typeof TIERS)[number]["value"];
const tierMatches = (e: SeasonEvent, tier: TierFilter) => tier === "all" || e.tier === Number(tier);

const COLUMNS = 3;

const monthLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/** Our event page when one exists, else the Liquipedia page, else plain text for a projected edition. */
export const EventName = ({ slug, name, liquipedia, className = "text-fg" }: { slug: string; name: string; liquipedia: string | null; className?: string }) => {
    const pages = useEventPages();
    if (pages.has(slug)) {
        return (
            <Link to={`/events/${slug}`} className={`${className} hover:text-accent hover:underline`}>
                {name}
            </Link>
        );
    }
    if (liquipedia === null) return <span className={className}>{name}</span>;
    return (
        <a href={liquipediaUrl(liquipedia)} target="_blank" rel="noopener noreferrer" className={`${className} hover:underline`}>
            {name}
        </a>
    );
};

const StatusChip = ({ event }: { event: SeasonEvent }) => {
    const { projection } = event;
    if (projection) {
        return (
            <Tooltip
                content={`Not listed on Liquipedia yet. ${projection.editions} past editions, one every ${projection.gapDays} days; stepped from ${projection.lastPage.replace(/_/g, " ")} (${shortDate(projection.lastStart)}). Played in ${percent(projection.chance)} of runs, how often past projections like it came true.`}
            >
                <a href={liquipediaUrl(projection.lastPage)} target="_blank" rel="noopener noreferrer">
                    <Badge tone="heat">projected {percent(projection.chance)}</Badge>
                </a>
            </Tooltip>
        );
    }
    if (!event.simulated) {
        return (
            <Tooltip content={`Not simulated: ${event.reason ?? "no simulated format"}`}>
                <Badge>not simulated</Badge>
            </Tooltip>
        );
    }
    const estimated = event.assumed.filter((a) => a !== "format");
    if (estimated.length > 0) {
        const what = listJoin(estimated.map((a) => ASSUMED_LABEL[a]));
        return (
            <Tooltip content={`${what.charAt(0).toUpperCase()}${what.slice(1)} estimated from past editions`}>
                <Badge>estimated</Badge>
            </Tooltip>
        );
    }
    return null;
};

const TeamGrid = ({ event, elo }: { event: SeasonEvent; elo: ReadonlyMap<string, EloEntry> }) => {
    if (event.field.length === 0) return <span className="text-muted">—</span>;
    return (
        <ul className="flex flex-wrap gap-1">
            {byWin(event.field).map((t) => {
                const rating = elo.get(t.team);
                return (
                    <li key={t.team}>
                        <Tooltip
                            hoverOnly
                            content={
                                <span className="block space-y-0.5 font-mono text-[11px]">
                                    <span className="block font-sans font-medium">{t.team}</span>
                                    {rating && (
                                        <span className="block">
                                            Elo {Math.round(rating.rating)} #{rating.rank}
                                        </span>
                                    )}
                                    <span className="block">{SOURCE_LABEL[t.source]}</span>
                                    <span className="block">Attends {percent(t.attend)}</span>
                                    {event.simulated && <span className="block">Wins {percent(t.win ?? 0)}</span>}
                                </span>
                            }
                        >
                            <Link
                                to={teamPath(t.team)}
                                aria-label={t.team}
                                className={`flex size-8 items-center justify-center rounded border border-line/60 bg-surface-2 hover:border-accent ${t.attend < 0.5 ? "opacity-50" : ""}`}
                            >
                                <TeamLogo team={t.team} size={22} />
                            </Link>
                        </Tooltip>
                    </li>
                );
            })}
        </ul>
    );
};

const EventRow = ({ event, elo }: { event: SeasonEvent; elo: ReadonlyMap<string, EloEntry> }) => {
    const navigate = useNavigate();
    const hasPage = useEventPages().has(event.slug);
    const meta = [
        event.kind === "lan" ? "LAN" : "Online",
        event.tier !== null ? `Tier ${event.tier}` : null,
        event.location?.region ?? null,
        event.prizePool > 0 ? usd(event.prizePool) : null,
    ].filter(Boolean);
    const onRowClick = (e: MouseEvent) => {
        if (hasPage && !(e.target as HTMLElement).closest("a, button")) void navigate(`/events/${event.slug}`);
    };
    return (
        <Row onClick={onRowClick} className={`${hasPage ? "cursor-pointer" : ""} ${event.simulated ? "" : "opacity-60"}`}>
            <Td className="font-mono text-muted align-top whitespace-nowrap">
                {shortDate(event.startDate)}–{shortDate(event.endDate)}
            </Td>
            <Td className="font-sans align-top whitespace-normal">
                <div className="flex flex-wrap items-center gap-2">
                    <EventName slug={event.slug} name={event.name} liquipedia={event.projection ? null : event.liquipedia} className="font-medium text-fg" />
                    <StatusChip event={event} />
                </div>
                <div className="mt-0.5 text-[11px] font-mono text-muted">{meta.join(" · ")}</div>
            </Td>
            <Td className="font-mono align-top whitespace-normal">
                <TeamGrid event={event} elo={elo} />
            </Td>
        </Row>
    );
};

export const Calendar = ({ index }: { index: SeasonIndex }) => {
    const months = useMemo(() => {
        const out = new Map<string, SeasonEvent[]>();
        for (const e of index.events) out.set(e.startDate.slice(0, 7), [...(out.get(e.startDate.slice(0, 7)) ?? []), e]);
        return [...out];
    }, [index]);
    const { data: rankings } = useQuery(eloRankingsQuery);
    const elo = useMemo(() => {
        const out = new Map<string, EloEntry>();
        for (const r of rankings?.rosters ?? []) if (!out.has(r.team)) out.set(r.team, { rating: r.rating, rank: r.rank });
        return out;
    }, [rankings]);
    const [showAll, setShowAll] = useState(false);
    const [queryParams, setQueryParams] = useQueryParams();
    const requestedKind = queryParams.get("kind");
    const kind: KindFilter = KINDS.find((k) => k.value === requestedKind)?.value ?? "lan";
    const requestedTier = queryParams.get("tier");
    const tier: TierFilter = TIERS.find((t) => t.value === requestedTier)?.value ?? "all";
    const hidden = index.events.filter((e) => kindMatches(e, kind) && !e.simulated && e.tier !== null && e.tier > 2).length;
    return (
        <Section
            title="Upcoming events"
            subtitle={`Win odds from ${index.n.toLocaleString("en-US")} season simulations as of ${index.asOf}. Hover a team for its odds; open an event for the full field.`}
            actions={
                <div className="flex flex-wrap items-center gap-3">
                    {hidden > 0 && tier === "all" && (
                        <button type="button" className="text-xs font-mono text-accent hover:underline" onClick={() => setShowAll((s) => !s)}>
                            {showAll ? "Hide" : "Show"} {hidden} unsimulated tier 3–4 events
                        </button>
                    )}
                    <Select aria-label="Tier" options={[...TIERS]} value={tier} onChange={(e) => setQueryParams({ tier: e.target.value === "all" ? null : e.target.value })} />
                    <Segmented aria-label="Kind" options={[...KINDS]} value={kind} onChange={(k) => setQueryParams({ kind: k === "lan" ? null : k })} />
                </div>
            }
        >
            <DataTable>
                <TableHead>
                    <Th align="left" className="w-px">
                        Dates
                    </Th>
                    <Th align="left">Event</Th>
                    <Th align="left">Teams</Th>
                </TableHead>
                <TableBody>
                    {months.map(([month, events]) => {
                        const visible = events.filter(
                            (e) => kindMatches(e, kind) && tierMatches(e, tier) && (showAll || tier !== "all" || e.simulated || e.tier === null || e.tier <= 2)
                        );
                        if (visible.length === 0) return null;
                        return [
                            <tr key={month}>
                                <td colSpan={COLUMNS} className="pt-4 pb-1 text-[11px] font-mono uppercase tracking-wider text-muted">
                                    {monthLabel(`${month}-01`)}
                                </td>
                            </tr>,
                            ...visible.map((e) => <EventRow key={e.slug} event={e} elo={elo} />),
                        ];
                    })}
                </TableBody>
            </DataTable>
            <LiquipediaCredit what="Event dates, locations, prize pools and participant data" />
        </Section>
    );
};
