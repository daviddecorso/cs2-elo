import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { Badge, Button, EmptyState, LoadingBar, Section, Segmented, Select, StatTile, Tooltip } from "../components/ui.tsx";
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
    type Route,
    type RouteGoal,
} from "../sim/route.ts";
import { DID_NOT_QUALIFY, gainBetween, likelyFinish, marginalGain, PART_LABEL, signed, type Gain } from "../sim/why.ts";
import { WHY_PARTS } from "../sim/types.ts";
import type { EventWhy, ScheduleCandidate, SeasonEvent, SeasonIndex, SeasonTeamSchedule } from "../sim/types.ts";
import { EventName } from "./SeasonCalendar.tsx";

const GOAL_OPTIONS: Array<{ value: RouteGoal; label: string }> = [
    { value: "invite", label: "Major odds" },
    { value: "points", label: "Points" },
    { value: "expected", label: "Expected" },
];
const ROUTE_TITLE: Record<RouteGoal, string> = { invite: "Optimal route", points: "Most points", expected: "Expected route" };

const PartBars = ({ why }: { why: EventWhy }) => {
    const largest = Math.max(...why.parts.map(Math.abs), 1);
    return (
        <ul className="space-y-0.5">
            {WHY_PARTS.map((part, p) => (
                <li key={part} className="grid grid-cols-[minmax(0,1fr)_3.5rem_4.5rem] items-center gap-2">
                    <span className="text-muted truncate">{PART_LABEL[part]}</span>
                    <span className="text-right">{signed(why.parts[p])}</span>
                    <span className="h-1.5 rounded-sm bg-surface-2 overflow-hidden">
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

const thousands = (n: number) => `$${Math.round(n / 1000)}k`;

const EntryText = ({ candidate: c }: { candidate: ScheduleCandidate }) => (
    <p className="mt-1.5 text-muted">
        {!c.viaQualifier && `Could get a place in ${percent(c.reach)} of simulations. `}
        {c.qualify && (
            <>
                {c.viaQualifier ? "Only through " : "Otherwise through "}
                {c.qualify.feeders.map((f) => `${f.name} (${shortDate(f.startDate)}–${shortDate(f.endDate)})`).join(" or ")}: can enter in {percent(c.qualify.entered)} of
                simulations and qualifies in {percent(c.qualify.qualified)} of those.{" "}
            </>
        )}
        Expected to attend in {percent(c.attend)}.{c.generic && " Format assumed from the team count."}
    </p>
);

const WhyDetails = ({ candidate: c }: { candidate: ScheduleCandidate }) => (
    <details className="text-[11px]">
        <summary className="cursor-pointer text-muted hover:text-fg w-fit">Why</summary>
        <EntryText candidate={c} />
        {c.why && (
            <div className="mt-2 grid gap-4 sm:grid-cols-2">
                <div>
                    <div className="text-muted uppercase tracking-wider text-[10px] mb-1">Finish, and points it adds</div>
                    <ul className="space-y-0.5">
                        {c.why.place.map(([place, share, pts]) => (
                            <li key={place} className="grid grid-cols-[3rem_3rem_minmax(0,1fr)] gap-2">
                                <span>{place === DID_NOT_QUALIFY ? "no qual." : place}</span>
                                <span className="text-muted text-right">{percent(share)}</span>
                                <span>{signed(pts)} pts</span>
                            </li>
                        ))}
                    </ul>
                    {c.why.prize > 0 && (
                        <div className="mt-1 text-muted">
                            Expected prize {usd(c.why.prize)}
                            {c.why.clubShare ? `, ${usd(c.why.clubShare)} of it to the club` : ""}
                        </div>
                    )}
                </div>
                <div>
                    <div className="text-muted uppercase tracking-wider text-[10px] mb-1">Points by source ({signed(c.why.points)} in all)</div>
                    <PartBars why={c.why} />
                </div>
            </div>
        )}
    </details>
);

const GainText = ({ gain }: { gain: Gain | null }) =>
    gain && (
        <span className="whitespace-nowrap">
            <span className={gain.points >= 0 ? "text-fg" : "text-down"}>{signed(gain.points)} pts</span>
            {gain.invite !== null && <span className={gain.invite >= 0 ? "text-muted" : "text-down"}> {signed(gain.invite * 100)} odds</span>}
        </span>
    );

const FinishText = ({ candidate: c }: { candidate: ScheduleCandidate }) => {
    const finish = c.why ? likelyFinish(c.why) : null;
    const qualifies = chanceToQualify(c);
    return (
        <>
            {qualifies !== null && <Badge tone="heat">Qualifier</Badge>}
            {qualifies !== null && <span className="text-muted">{`${percent(qualifies)} to qualify${finish === null ? "" : ","}`}</span>}
            {finish !== null && <span className="text-muted">{`likely ${finish}${qualifies === null ? "" : " if it does"}`}</span>}
        </>
    );
};

const CandidateRow = ({
    candidate: c,
    event,
    gain,
    note,
    action,
}: {
    candidate: ScheduleCandidate;
    event: SeasonEvent | undefined;
    gain: Gain | null;
    note?: string;
    action: React.ReactNode;
}) => (
    <li className="py-2.5 space-y-1 text-xs font-mono">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[7.5rem_minmax(0,1fr)_13rem_5.5rem] items-center gap-x-4 gap-y-1">
            <span className="text-muted whitespace-nowrap max-sm:col-span-2">
                {shortDate(c.startDate)}–{shortDate(c.endDate)}
            </span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 max-sm:col-span-2">
                <EventName slug={c.slug} name={c.name} liquipedia={!event || event.projection ? null : event.liquipedia} />
                <FinishText candidate={c} />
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
                {note && <span className="text-muted">{note}</span>}
            </span>
            <span className="flex items-center gap-x-3 sm:justify-end">
                <GainText gain={gain} />
                {typeof c.trip === "number" && (
                    <Tooltip content="Estimated flights and lodging for the main event. Whether the organizer pays isn't known.">
                        <span className="text-muted sm:min-w-9 text-right">{thousands(c.trip)}</span>
                    </Tooltip>
                )}
            </span>
            <span className="text-right">{action}</span>
        </div>
        <WhyDetails candidate={c} />
    </li>
);

const Qualifiers = ({ schedule }: { schedule: SeasonTeamSchedule }) => {
    const linked = schedule.requiresQualifying.filter((q) => q.via);
    const unlinked = schedule.requiresQualifying.filter((q) => !q.via);
    if (schedule.requiresQualifying.length === 0) return null;
    return (
        <div className="mt-6 text-xs text-muted space-y-1">
            <p>Also possible through a qualifier, but not scored as a route option:</p>
            <ul className="space-y-0.5 font-mono">
                {linked.map((q) => (
                    <li key={q.slug}>
                        <span className="text-fg">{q.name}</span> via {q.via!.map((v) => v.name).join(" or ")}: qualifies in {percent(q.qualified ?? 0)} of runs when entered (can enter in {percent(q.reach)})
                    </li>
                ))}
                {unlinked.map((q) => (
                    <li key={q.slug}>
                        <span className="text-fg">{q.name}</span> (reachable in {percent(q.reach)})
                    </li>
                ))}
            </ul>
        </div>
    );
};

const Summary = ({ schedule, mask }: { schedule: SeasonTeamSchedule; mask: number }) => {
    const [, mean, p10, p90, invite] = subsetOf(schedule, mask)!;
    const expected = schedule.expected ?? null;
    return (
        <div className="grid grid-cols-2 gap-6 sm:grid-cols-3">
            <StatTile
                label="Major odds"
                hint={`Share of ${schedule.n} simulations in which this route earns an invite to the ${schedule.target.name}.`}
                value={invite === null ? "—" : percent(invite)}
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
        </div>
    );
};

const Controls = ({
    schedule,
    goal,
    lans,
    onGoal,
    onLans,
}: {
    schedule: SeasonTeamSchedule;
    goal: RouteGoal;
    lans: number;
    onGoal: (goal: RouteGoal) => void;
    onLans: (lans: number) => void;
}) => {
    const { min, max } = lanRange(schedule);
    return (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3 text-xs font-mono">
            <div className="flex flex-wrap items-center gap-3">
                <span className="text-muted">Aim for</span>
                <Segmented aria-label="Aim for" options={GOAL_OPTIONS} value={goal} onChange={onGoal} />
            </div>
            <label className="flex items-center gap-3">
                <span className="text-muted">LANs</span>
                <input
                    type="range"
                    min={min}
                    max={max}
                    step={1}
                    value={lans}
                    disabled={min === max}
                    onChange={(e) => onLans(Number(e.target.value))}
                    className="w-40 accent-accent cursor-pointer disabled:cursor-default"
                />
                <span>
                    {lans} <span className="text-muted">(usual {habitOf(schedule).average})</span>
                </span>
            </label>
        </div>
    );
};

const movedText = ({ lans, moved }: Route) =>
    moved && `${lans} LANs instead of the usual ${moved.from}: ${signed(moved.gain * 100)} Major odds. Teams on the invite bubble are assumed to play more or fewer events to make it.`;

const RoutePlanner = ({ schedule, names }: { schedule: SeasonTeamSchedule; names: Map<string, SeasonEvent> }) => {
    const [queryParams, setQueryParams] = useQueryParams();
    const goal = ROUTE_GOALS.find((g) => g === queryParams.get("goal")) ?? "invite";
    const requestedLans = /^\d+$/.test(queryParams.get("lans") ?? "") ? Number(queryParams.get("lans")) : null;
    const route = useMemo(() => routeFor(schedule, goal, requestedLans), [schedule, goal, requestedLans]);
    const mask = maskFromPicks(schedule, queryParams.get("picks")) ?? route.mask;
    const custom = mask !== route.mask;

    const edit = (next: number) => setQueryParams({ picks: next === route.mask ? null : picksParam(schedule, next) });
    const setLans = (lans: number) => setQueryParams({ lans: lans === routeFor(schedule, goal, null).lans ? null : String(lans), picks: null });
    const indices = schedule.candidates.map((_, i) => i);
    const chosen = indicesOf(mask);
    const others = indices.filter((i) => !chosen.includes(i));
    const nameOf = (i: number) => schedule.candidates[i].name;
    const travel = travelTotal(schedule, mask);

    return (
        <div className="space-y-8">
            <Summary schedule={schedule} mask={mask} />
            <Controls
                schedule={schedule}
                goal={goal}
                lans={lanCount(schedule, mask)}
                onGoal={(g) => setQueryParams({ goal: g === "invite" ? null : g, lans: null, picks: null })}
                onLans={setLans}
            />

            <div>
                <div className="flex items-center gap-3 min-h-8">
                    <h3 className="font-semibold text-fg">{custom ? "Custom schedule" : ROUTE_TITLE[goal]}</h3>
                    {custom && (
                        <Button size="sm" variant="secondary" onClick={() => setQueryParams({ picks: null })}>
                            Reset
                        </Button>
                    )}
                    {travel !== null && (
                        <Tooltip content="Estimated flights and lodging from the team's base, with a qualifier's trip counted by its odds of qualifying. Whether organizers pay isn't known.">
                            <span className="ml-auto text-xs font-mono text-muted">Est. travel {thousands(travel)}</span>
                        </Tooltip>
                    )}
                </div>
                {!custom && route.moved && <p className="text-xs text-muted">{movedText(route)}</p>}
                {!custom && goal === "expected" && (
                    <p className="text-xs text-muted">
                        The LANs it attends most often when teams follow their past habits{schedule.tripWeight ? ", favouring cheaper trips below tier 1 the way teams did over the past year" : ""}. "Vs expected" compares with full simulations, which also include qualifiers and events not listed here.
                    </p>
                )}
                <ul className="divide-y divide-line">
                    {schedule.committed.map((c) => (
                        <li key={c.slug} className="py-2.5 flex items-center gap-2 text-xs font-mono">
                            <span>{names.get(c.slug)?.name ?? c.name}</span>
                            <Badge>under way</Badge>
                        </li>
                    ))}
                    {chosen.map((i) => {
                        const change = toggle(schedule, mask, i);
                        return (
                            <CandidateRow
                                key={schedule.candidates[i].slug}
                                candidate={schedule.candidates[i]}
                                event={names.get(schedule.candidates[i].slug)}
                                gain={marginalGain(schedule, mask, i)}
                                action={
                                    "blocked" in change ? (
                                        <span className="text-muted">{change.blocked}</span>
                                    ) : (
                                        <Button size="sm" variant="ghost" aria-label={`Remove ${nameOf(i)}`} onClick={() => edit(change.mask)}>
                                            Remove
                                        </Button>
                                    )
                                }
                            />
                        );
                    })}
                </ul>
                {chosen.length + schedule.committed.length === 0 && <p className="py-2.5 text-xs text-muted">No LANs.</p>}
            </div>

            {others.length > 0 && (
                <div>
                    <h3 className="font-semibold text-fg">Other events</h3>
                    <ul className="divide-y divide-line">
                        {others.map((i) => {
                            const change = toggle(schedule, mask, i);
                            const blocked = "blocked" in change;
                            const swaps = blocked ? [] : change.swapsOut;
                            return (
                                <CandidateRow
                                    key={schedule.candidates[i].slug}
                                    candidate={schedule.candidates[i]}
                                    event={names.get(schedule.candidates[i].slug)}
                                    gain={blocked ? null : gainBetween(schedule, change.mask, mask)}
                                    note={blocked ? change.blocked : swaps.length > 0 ? `clashes with ${swaps.map(nameOf).join(" and ")}` : undefined}
                                    action={
                                        !blocked && (
                                            <Button
                                                size="sm"
                                                variant="secondary"
                                                aria-label={`${swaps.length > 0 ? "Swap in" : "Add"} ${nameOf(i)}`}
                                                onClick={() => edit(change.mask)}
                                            >
                                                {swaps.length > 0 ? "Swap in" : "Add"}
                                            </Button>
                                        )
                                    }
                                />
                            );
                        })}
                    </ul>
                </div>
            )}
            <Qualifiers schedule={schedule} />
        </div>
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
    const names = useMemo(() => new Map(index.events.map((e) => [e.slug, e])), [index]);

    if (!entry) return <EmptyState>No team schedules in this simulation.</EmptyState>;
    const schedule = scheduleQuery.data;
    return (
        <Section
            title={entry.teamName}
            subtitle={`LANs up to the ${index.target.name} invite on ${index.target.date}.`}
            actions={
                <Select
                    aria-label="Team"
                    value={entry.team}
                    options={teams.map((t) => ({ value: t.team, label: t.teamName }))}
                    onChange={(e) => setQueryParams({ team: e.target.value.replace(/ /g, "_"), lans: null, picks: null })}
                />
            }
        >
            {scheduleQuery.isLoading && <LoadingBar label="Loading schedules…" />}
            {scheduleQuery.error && <EmptyState className="text-down">Error loading {entry.teamName}'s schedules.</EmptyState>}
            {schedule === null || schedule?.subsets.length === 0 ? <EmptyState>No schedules for {entry.teamName} in this simulation.</EmptyState> : null}
            {schedule && schedule.subsets.length > 0 && <RoutePlanner schedule={schedule} names={names} />}
            <LiquipediaCredit what="Event dates, locations, prize pools and participant data" />
        </Section>
    );
};
