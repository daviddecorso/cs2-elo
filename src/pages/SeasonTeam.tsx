import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { DataTable, ExpandButton, Row, TableBody, TableHead, Td, Th } from "../components/DataTable.tsx";
import { EventName } from "../components/EventField.tsx";
import { EventLogo } from "../components/EventLogo.tsx";
import { TeamLink } from "../components/TeamLink.tsx";
import { Badge, Button, EmptyState, HeaderHint, Inset, Label, LoadingBar, Section, Segmented, Select, StatTile, Toolbar, Tooltip } from "../components/ui.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { percent, shortDate, usd } from "../utils/format.ts";
import { teamFromParam } from "../utils/teams.ts";
import { fetchSimJson } from "../sim/fetch.ts";
import { indicesOf } from "../sim/schedule.ts";
import {
    chanceToQualify,
    habitOf,
    lanCount,
    lanRange,
    maskFromPicks,
    picksParam,
    ROUTE_GOALS,
    routeFor,
    subsetOf,
    toggle,
    travelTotal,
    type RouteGoal,
} from "../sim/route.ts";
import { DID_NOT_QUALIFY, gainBetween, likelyFinish, marginalGain, PART_LABEL, signed, type Gain } from "../sim/why.ts";
import { WHY_PARTS } from "../sim/types.ts";
import type { EventWhy, ScheduleCandidate, SeasonEvent, SeasonIndex, SeasonTeamSchedule } from "../sim/types.ts";

const GOAL_OPTIONS: Array<{ value: RouteGoal; label: string }> = [
    { value: "invite", label: "Major odds" },
    { value: "points", label: "Points" },
    { value: "expected", label: "Expected" },
];
const ROUTE_TITLE: Record<RouteGoal, string> = { invite: "Optimal route", points: "Most points", expected: "Expected route" };

const thousands = (n: number) => `$${Math.round(n / 1000)}k`;
const datesOf = (e: { startDate: string; endDate: string }) => `${shortDate(e.startDate)}–${shortDate(e.endDate)}`;

const EventCredit = () => <LiquipediaCredit what="Event dates, locations, logos, prize pools and participant data" />;

const PartBars = ({ why }: { why: EventWhy }) => {
    const largest = Math.max(...why.parts.map(Math.abs), 1);
    return (
        <ul className="space-y-0.5">
            {WHY_PARTS.map((part, p) => (
                <li key={part} className="grid grid-cols-[minmax(0,1fr)_3.5rem_4.5rem] items-center gap-2">
                    <span className="text-muted">{PART_LABEL[part]}</span>
                    <span className="text-right">{signed(why.parts[p])}</span>
                    <span className="h-1.5 rounded-sm bg-line overflow-hidden">
                        <span
                            className={`block h-full rounded-sm ${why.parts[p] >= 0 ? "bg-accent" : "bg-down"}`}
                            style={{ width: `${(Math.abs(why.parts[p]) / largest) * 100}%` }}
                        />
                    </span>
                </li>
            ))}
        </ul>
    );
};

const EntryText = ({ candidate: c }: { candidate: ScheduleCandidate }) => (
    <p className="text-muted">
        {!c.viaQualifier && `Could get a place in ${percent(c.reach)} of simulations. `}
        {c.qualify && (
            <>
                {c.viaQualifier ? "Only through " : "Otherwise through "}
                {c.qualify.feeders.map((f) => `${f.name} (${datesOf(f)})`).join(" or ")}: can enter in {percent(c.qualify.entered)} of simulations and qualifies in{" "}
                {percent(c.qualify.qualified)} of those.{" "}
            </>
        )}
        Expected to attend in {percent(c.attend)}.{c.generic && " Format assumed from the team count."}
    </p>
);

const WhyDetails = ({ candidate: c }: { candidate: ScheduleCandidate }) => (
    <Inset className="space-y-3 text-xs font-mono">
        <EntryText candidate={c} />
        {c.why && (
            <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
                <div>
                    <Label className="mb-1">Finish, and points it adds</Label>
                    <ul className="space-y-0.5">
                        {c.why.place.map(([place, share, pts]) => (
                            <li key={place} className="grid grid-cols-[4rem_3rem_5rem] gap-2">
                                <span>{place === DID_NOT_QUALIFY ? "no qual." : place}</span>
                                <span className="text-muted text-right">{percent(share)}</span>
                                <span className="text-right">{signed(pts)} pts</span>
                            </li>
                        ))}
                    </ul>
                    {c.why.prize > 0 && (
                        <div className="mt-1.5 text-muted">
                            Expected prize {usd(c.why.prize)}
                            {c.why.clubShare ? `, ${usd(c.why.clubShare)} of it to the club` : ""}
                        </div>
                    )}
                </div>
                <div>
                    <Label className="mb-1">Points by source ({signed(c.why.points)} in all)</Label>
                    <PartBars why={c.why} />
                </div>
            </div>
        )}
    </Inset>
);

const GainCell = ({ value }: { value: number | null | undefined }) => {
    if (value === null || value === undefined) return <span className="text-muted">–</span>;
    const rounded = Math.round(value);
    return <span className={rounded > 0 ? "text-up" : rounded < 0 ? "text-down" : "text-muted"}>{signed(value)}</span>;
};

const FinishCell = ({ candidate: c }: { candidate: ScheduleCandidate }) => {
    const finish = c.why ? likelyFinish(c.why) : null;
    if (finish === null) return <span className="text-muted">–</span>;
    return (
        <>
            {finish}
            {chanceToQualify(c) !== null && <span className="block text-[10px] text-muted">if it qualifies</span>}
        </>
    );
};

const CandidateBadges = ({ candidate: c }: { candidate: ScheduleCandidate }) => {
    const qualifies = chanceToQualify(c);
    return (
        <>
            {qualifies !== null && <Badge tone="heat">{percent(qualifies)} to qualify</Badge>}
            {c.announced && !c.required && <Badge tone="accent">announced</Badge>}
            {c.projected !== undefined && (
                <Tooltip content="Not listed on Liquipedia yet; stepped from its series' past editions">
                    <Badge tone="heat">projected {percent(c.projected)}</Badge>
                </Tooltip>
            )}
            {c.assumedInvite && (
                <Tooltip content="No known invite rule: assumes the organizer invites a team ranked at least as well as half its past attendees">
                    <Badge>assumed invite</Badge>
                </Tooltip>
            )}
        </>
    );
};

interface CandidateRow {
    candidate: ScheduleCandidate;
    gain: Gain | null;
    note?: string;
    action?: React.ReactNode;
}

interface CandidateTableProps {
    rows: CandidateRow[];
    committed?: SeasonTeamSchedule["committed"];
    events: ReadonlyMap<string, SeasonEvent>;
    showTrip: boolean;
    expanded: ReadonlySet<string>;
    onToggle: (slug: string) => void;
}

// Fixed widths at lg+ keep the route's columns in line with the other-events table below it.
const CandidateTable = ({ rows, committed = [], events, showTrip, expanded, onToggle }: CandidateTableProps) => {
    const columns = showTrip ? 7 : 6;
    return (
        <DataTable className="lg:table-fixed">
            <TableHead>
                <Th align="left" className="hidden sm:table-cell lg:w-36">
                    Dates
                </Th>
                <Th align="left">Event</Th>
                <Th align="left" className="hidden sm:table-cell lg:w-36">
                    <HeaderHint hint="The single likeliest finish when it plays the event.">Likely finish</HeaderHint>
                </Th>
                <Th className="hidden sm:table-cell lg:w-24">
                    <HeaderHint hint="Mean VRS points the event adds to this route.">Points</HeaderHint>
                </Th>
                <Th className="hidden sm:table-cell lg:w-32">
                    <HeaderHint hint="Percentage points of Major invite odds the event adds to this route.">Major odds</HeaderHint>
                </Th>
                {showTrip && (
                    <Th className="hidden sm:table-cell lg:w-24">
                        <HeaderHint hint="Estimated flights and lodging for the main event. Whether the organizer pays isn't known.">Trip</HeaderHint>
                    </Th>
                )}
                <Th className="lg:w-28">
                    <span className="sr-only">Change route</span>
                </Th>
            </TableHead>
            <TableBody>
                {committed.map((c) => {
                    const event = events.get(c.slug);
                    return (
                        <Row key={c.slug}>
                            <Td className="hidden sm:table-cell text-muted">{event ? datesOf(event) : "–"}</Td>
                            <Td colSpan={columns - 1} className="whitespace-normal!">
                                <div className="flex flex-wrap items-center gap-2 pl-5 font-sans">
                                    <EventLogo slug={c.slug} reserveSpace />
                                    <EventName slug={c.slug} name={event?.name ?? c.name} liquipedia={event?.liquipedia ?? null} className="font-medium text-fg" />
                                    <Badge>under way</Badge>
                                </div>
                            </Td>
                        </Row>
                    );
                })}
                {rows.map(({ candidate: c, gain, note, action }) => {
                    const event = events.get(c.slug);
                    const isExpanded = expanded.has(c.slug);
                    return (
                        <Fragment key={c.slug}>
                            <Row>
                                <Td className="hidden sm:table-cell text-muted">{datesOf(c)}</Td>
                                <Td className="whitespace-normal!">
                                    <div className="flex items-center gap-2">
                                        <ExpandButton expanded={isExpanded} label={`details for ${c.name}`} onToggle={() => onToggle(c.slug)} />
                                        <EventLogo slug={c.slug} reserveSpace />
                                        <div className="min-w-0">
                                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-sans">
                                                <EventName slug={c.slug} name={c.name} liquipedia={!event || event.projection ? null : event.liquipedia} className="font-medium text-fg" />
                                                <CandidateBadges candidate={c} />
                                            </div>
                                            <div className="sm:hidden mt-0.5 text-[11px] text-muted">{datesOf(c)}</div>
                                            {gain && (
                                                <div className="sm:hidden mt-0.5 text-[11px] text-muted">
                                                    <GainCell value={gain.points} /> pts
                                                    {gain.invite !== null && (
                                                        <>
                                                            {" · "}
                                                            <GainCell value={gain.invite * 100} /> Major odds
                                                        </>
                                                    )}
                                                </div>
                                            )}
                                            {note && <div className="mt-0.5 text-[11px] text-muted">{note}</div>}
                                        </div>
                                    </div>
                                </Td>
                                <Td className="hidden sm:table-cell">
                                    <FinishCell candidate={c} />
                                </Td>
                                <Td align="right" className="hidden sm:table-cell">
                                    <GainCell value={gain?.points} />
                                </Td>
                                <Td align="right" className="hidden sm:table-cell">
                                    <GainCell value={gain && gain.invite !== null ? gain.invite * 100 : null} />
                                </Td>
                                {showTrip && (
                                    <Td align="right" className="hidden sm:table-cell text-muted">
                                        {typeof c.trip === "number" ? thousands(c.trip) : "–"}
                                    </Td>
                                )}
                                <Td align="right">{action}</Td>
                            </Row>
                            <tr hidden={!isExpanded}>
                                <td colSpan={columns} className="px-3 pt-1 pb-3">
                                    <WhyDetails candidate={c} />
                                </td>
                            </tr>
                        </Fragment>
                    );
                })}
            </TableBody>
        </DataTable>
    );
};

const Qualifiers = ({ schedule }: { schedule: SeasonTeamSchedule }) => (
    <Section title={<HeaderHint hint="Also possible, but not scored as route options.">Only through a qualifier</HeaderHint>}>
        <DataTable>
            <TableHead>
                <Th align="left" className="hidden sm:table-cell w-36">
                    Dates
                </Th>
                <Th align="left">Event</Th>
                <Th>
                    <HeaderHint hint="Share of simulations in which the team could enter.">Can enter</HeaderHint>
                </Th>
                <Th>
                    <HeaderHint hint="Share of entered qualifiers it gets through.">Qualifies</HeaderHint>
                </Th>
            </TableHead>
            <TableBody>
                {schedule.requiresQualifying.map((q) => (
                    <Row key={q.slug}>
                        <Td className="hidden sm:table-cell text-muted">{datesOf(q)}</Td>
                        <Td className="whitespace-normal!">
                            <div className="flex items-center gap-2 sm:pl-5">
                                <EventLogo slug={q.slug} reserveSpace />
                                <div className="min-w-0">
                                    <EventName slug={q.slug} name={q.name} liquipedia={null} className="font-sans font-medium text-fg" />
                                    <div className="sm:hidden mt-0.5 text-[11px] text-muted">{datesOf(q)}</div>
                                    {q.via && <div className="mt-0.5 text-[11px] text-muted">via {q.via.map((v) => v.name).join(" or ")}</div>}
                                </div>
                            </div>
                        </Td>
                        <Td align="right">{percent(q.reach)}</Td>
                        <Td align="right">{q.via ? percent(q.qualified ?? 0) : <span className="text-muted">–</span>}</Td>
                    </Row>
                ))}
            </TableBody>
        </DataTable>
        <EventCredit />
    </Section>
);

const useRoute = (schedule: SeasonTeamSchedule) => {
    const [queryParams, setQueryParams] = useQueryParams();
    const goal = ROUTE_GOALS.find((g) => g === queryParams.get("goal")) ?? "invite";
    const requestedLans = /^\d+$/.test(queryParams.get("lans") ?? "") ? Number(queryParams.get("lans")) : null;
    const route = useMemo(() => routeFor(schedule, goal, requestedLans), [schedule, goal, requestedLans]);
    const mask = maskFromPicks(schedule, queryParams.get("picks")) ?? route.mask;
    return { goal, route, mask, custom: mask !== route.mask, setQueryParams };
};

const Summary = ({ schedule }: { schedule: SeasonTeamSchedule }) => {
    const { mask } = useRoute(schedule);
    const [, mean, p10, p90, invite] = subsetOf(schedule, mask)!;
    const expected = schedule.expected ?? null;
    const travel = travelTotal(schedule, mask);
    return (
        <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
            <StatTile
                label="Major odds"
                hint={`Share of ${schedule.n} simulations in which this route earns an invite to the ${schedule.target.name}.`}
                value={invite === null ? "–" : percent(invite)}
                caption={invite !== null && expected !== null && expected.invite !== null && `${signed((invite - expected.invite) * 100)} vs expected`}
            />
            <StatTile
                label="Expected points"
                hint={`Mean VRS points on ${schedule.target.date}, with the 10th–90th percentile range. The Standings tab corrects for past simulation error and this doesn't, so the two can differ; real gaps between events also tend to be smaller than simulated ones.`}
                value={mean}
                caption={
                    <>
                        {expected && <>{signed(mean - expected.mean)} vs expected · </>}
                        range {p10}–{p90}
                    </>
                }
            />
            <StatTile label="LANs" value={lanCount(schedule, mask)} caption={`usually ${habitOf(schedule).average}`} />
            {travel !== null && (
                <StatTile
                    label="Est. travel"
                    hint="Estimated flights and lodging from the team's base, with a qualifier's trip counted by its odds of qualifying. Whether organizers pay isn't known."
                    value={thousands(travel)}
                />
            )}
        </div>
    );
};

const RouteControls = ({ schedule }: { schedule: SeasonTeamSchedule }) => {
    const { goal, mask, setQueryParams } = useRoute(schedule);
    const { min, max } = lanRange(schedule);
    const lans = lanCount(schedule, mask);
    const setLans = (next: number) => setQueryParams({ lans: next === routeFor(schedule, goal, null).lans ? null : String(next), picks: null });
    return (
        <>
            <div className="flex flex-col gap-1">
                <Label as="span">Aim for</Label>
                <Segmented
                    aria-label="Aim for"
                    options={GOAL_OPTIONS}
                    value={goal}
                    onChange={(g) => setQueryParams({ goal: g === "invite" ? null : g, lans: null, picks: null })}
                />
            </div>
            <div className="flex flex-col gap-1">
                <Label as="label" htmlFor="route-lans">
                    LANs
                </Label>
                <div className="flex h-8 items-center gap-3 text-xs font-mono">
                    <input
                        id="route-lans"
                        type="range"
                        min={min}
                        max={max}
                        step={1}
                        value={lans}
                        disabled={min === max}
                        onChange={(e) => setLans(Number(e.target.value))}
                        className="w-40 accent-accent cursor-pointer disabled:cursor-default"
                    />
                    <span>
                        {lans} <span className="text-muted">(usual {habitOf(schedule).average})</span>
                    </span>
                </div>
            </div>
        </>
    );
};

const RoutePlanner = ({ schedule, events }: { schedule: SeasonTeamSchedule; events: ReadonlyMap<string, SeasonEvent> }) => {
    const { goal, route, mask, custom, setQueryParams } = useRoute(schedule);
    const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
    const toggleExpanded = (slug: string) =>
        setExpanded((prev) => {
            const next = new Set(prev);
            if (!next.delete(slug)) next.add(slug);
            return next;
        });

    const edit = (next: number) => setQueryParams({ picks: next === route.mask ? null : picksParam(schedule, next) });
    const chosen = indicesOf(mask);
    const others = schedule.candidates.map((_, i) => i).filter((i) => !chosen.includes(i));
    const nameOf = (i: number) => schedule.candidates[i].name;

    const chosenRows = chosen.map((i): CandidateRow => {
        const change = toggle(schedule, mask, i);
        const row = { candidate: schedule.candidates[i], gain: marginalGain(schedule, mask, i) };
        if ("blocked" in change) return { ...row, note: change.blocked };
        return {
            ...row,
            action: (
                <Button size="sm" variant="ghost" aria-label={`Remove ${nameOf(i)}`} onClick={() => edit(change.mask)}>
                    Remove
                </Button>
            ),
        };
    });
    const otherRows = others.map((i): CandidateRow => {
        const change = toggle(schedule, mask, i);
        const candidate = schedule.candidates[i];
        if ("blocked" in change) return { candidate, gain: null, note: change.blocked };
        const swaps = change.swapsOut.length > 0;
        const verb = swaps ? "Swap in" : "Add";
        return {
            candidate,
            gain: gainBetween(schedule, change.mask, mask),
            note: swaps ? `clashes with ${change.swapsOut.map(nameOf).join(" and ")}` : undefined,
            action: (
                <Button size="sm" variant="secondary" aria-label={`${verb} ${nameOf(i)}`} onClick={() => edit(change.mask)}>
                    {verb}
                </Button>
            ),
        };
    });

    const title = custom ? "Custom schedule" : ROUTE_TITLE[goal];
    const expectedHint = `The LANs it attends most often when teams follow their past habits${schedule.tripWeight ? ", favouring cheaper trips below tier 1 the way teams did over the past year" : ""}. "Vs expected" compares with full simulations, which also include qualifiers and events not listed here.`;
    const table = { events, showTrip: schedule.candidates.some((c) => typeof c.trip === "number"), expanded, onToggle: toggleExpanded };

    return (
        <>
            <Section
                title={!custom && goal === "expected" ? <HeaderHint hint={expectedHint}>{title}</HeaderHint> : title}
                actions={
                    custom ? (
                        <Button size="sm" variant="secondary" onClick={() => setQueryParams({ picks: null })}>
                            Reset
                        </Button>
                    ) : undefined
                }
            >
                {!custom && route.moved && (
                    <p className="text-xs font-mono text-muted">
                        <HeaderHint hint="Teams on the invite bubble are assumed to play more or fewer events to make it.">
                            {`${route.lans} LANs instead of the usual ${route.moved.from}: ${signed(route.moved.gain * 100)} Major odds`}
                        </HeaderHint>
                    </p>
                )}
                {chosen.length + schedule.committed.length === 0 ? (
                    <EmptyState>No LANs on this route.</EmptyState>
                ) : (
                    <CandidateTable rows={chosenRows} committed={schedule.committed} {...table} />
                )}
                <EventCredit />
            </Section>
            {others.length > 0 && (
                <Section title="Other events">
                    <CandidateTable rows={otherRows} {...table} />
                    <EventCredit />
                </Section>
            )}
            {schedule.requiresQualifying.length > 0 && <Qualifiers schedule={schedule} />}
        </>
    );
};

export const SeasonTeam = ({ index }: { index: SeasonIndex }) => {
    const [queryParams, setQueryParams] = useQueryParams();
    const teams = index.schedules ?? [];
    const requested = teamFromParam(queryParams.get("team") ?? "");
    const entry = teams.find((t) => t.team === requested) ?? teams[0];
    const scheduleQuery = useQuery({
        queryKey: ["sim", "season", "team", entry?.file],
        queryFn: () => fetchSimJson<SeasonTeamSchedule>(`season/teams/${encodeURIComponent(entry!.file)}`),
        enabled: !!entry,
    });
    const events = useMemo(() => new Map(index.events.map((e) => [e.slug, e])), [index]);

    if (!entry) return <EmptyState>No team schedules in this simulation.</EmptyState>;
    const schedule = scheduleQuery.data?.subsets.length ? scheduleQuery.data : null;
    return (
        <>
            <Toolbar>
                <div className="flex flex-wrap items-end gap-4">
                    <Select
                        id="route-team"
                        label="Team"
                        value={entry.team}
                        options={teams.map((t) => ({ value: t.team, label: t.teamName }))}
                        onChange={(e) => setQueryParams({ team: e.target.value.replace(/ /g, "_"), lans: null, picks: null })}
                        className="w-44"
                    />
                    {schedule && <RouteControls schedule={schedule} />}
                </div>
            </Toolbar>
            <Section
                title={<TeamLink team={entry.team} label={entry.teamName} />}
                actions={
                    <span className="text-xs font-mono text-muted text-right">
                        {index.target.name} invite · {index.target.date}
                    </span>
                }
            >
                {scheduleQuery.isLoading && <LoadingBar label="Loading schedules…" />}
                {scheduleQuery.error && <EmptyState className="text-down">Error loading {entry.teamName}'s schedules.</EmptyState>}
                {scheduleQuery.isSuccess && !schedule && <EmptyState>No schedules for {entry.teamName} in this simulation.</EmptyState>}
                {schedule && <Summary schedule={schedule} />}
            </Section>
            {schedule && <RoutePlanner key={entry.team} schedule={schedule} events={events} />}
        </>
    );
};
