import { conflicts, indicesOf, maskOf, popcount } from "./schedule.ts";
import type { ScheduleCandidate, SeasonTeamSchedule } from "./types.ts";
import { requiredMask } from "./why.ts";

export const ROUTE_GOALS = ["invite", "points", "expected"] as const;
export type RouteGoal = (typeof ROUTE_GOALS)[number];

/** Routes this close in invite share count as tied, and the one with more points wins. */
export const INVITE_TIE = 0.01;
/** A team whose usual route lands in this invite range may change how many LANs it plays. */
export const BORDERLINE = [0.1, 0.9] as const;
/** Invite share another LAN count must add for a borderline team to move to it. */
export const MOVE_GAIN = 0.03;
/** Published invite shares are rounded to 0.01, so their differences carry float error. */
const EPSILON = 1e-9;

export interface Route {
    /** Candidate bitmask. */
    mask: number;
    /** LANs in it, with those under way. */
    lans: number;
    /** Set when a borderline team leaves its usual count: that count, and the invite share the move adds. */
    moved: { from: number; gain: number } | null;
}

type Subset = SeasonTeamSchedule["subsets"][number];

export const subsetOf = (schedule: SeasonTeamSchedule, mask: number): Subset | undefined => schedule.subsets.find((s) => s[0] === mask);
export const lanCount = (schedule: SeasonTeamSchedule, mask: number): number => popcount(mask) + schedule.committed.length;
export const habitOf = (schedule: SeasonTeamSchedule) => schedule.habit ?? schedule.volume;

export const lanRange = (schedule: SeasonTeamSchedule): { min: number; max: number } => {
    const counts = schedule.subsets.map((s) => lanCount(schedule, s[0]));
    return { min: Math.min(...counts), max: Math.max(...counts) };
};

const mostBy = (rows: Subset[], value: (s: Subset) => number): Subset =>
    rows.reduce((a, b) => (value(b) > value(a) || (value(b) === value(a) && b[1] > a[1]) ? b : a));

const logit = (share: number) => {
    const p = Math.min(0.99, Math.max(0.01, share));
    return Math.log(p / (1 - p));
};

/** Per candidate, how likely the team is to pick it: its attendance odds, adjusted below tier 1 for a trip dearer or cheaper than the team's average option there. */
const appealOf = ({ candidates, tripWeight }: SeasonTeamSchedule): number[] => {
    if (!tripWeight) return candidates.map((c) => c.attend);
    const known = candidates.flatMap((c) => (c.tier === 1 ? [] : (c.trip ?? [])));
    const mean = known.reduce((a, b) => a + b, 0) / Math.max(1, known.length);
    const extraTrip = (c: ScheduleCandidate) => (c.tier === 1 ? 0 : (c.trip ?? mean) - mean);
    return candidates.map((c) => logit(c.attend) + (tripWeight * extraTrip(c)) / 10_000);
};

/** Share of runs a qualifier-only candidate gets into the event. */
export const chanceToQualify = (c: ScheduleCandidate): number | null => (c.viaQualifier && c.qualify ? c.qualify.entered * c.qualify.qualified : null);

/** Trips in the route, a qualifier's counted by its chance of getting there; null when no trip is known. */
export const travelTotal = (schedule: SeasonTeamSchedule, mask: number): number | null => {
    const trips = indicesOf(mask).flatMap((i) => {
        const c = schedule.candidates[i];
        return typeof c.trip === "number" ? [c.trip * (chanceToQualify(c) ?? 1)] : [];
    });
    return trips.length === 0 ? null : trips.reduce((a, b) => a + b, 0);
};

/** The best subset for `goal` with exactly `lans` LANs, or the nearest feasible count (the lower on a tie). */
export const bestRoute = (schedule: SeasonTeamSchedule, lans: number, goal: RouteGoal): Route => {
    const counts = [...new Set(schedule.subsets.map((s) => lanCount(schedule, s[0])))].sort((a, b) => a - b);
    const count = counts.reduce((a, b) => (Math.abs(b - lans) < Math.abs(a - lans) ? b : a));
    let rows = schedule.subsets.filter((s) => lanCount(schedule, s[0]) === count);
    if (goal === "invite" && rows[0][4] !== null) {
        const best = Math.max(...rows.map((s) => s[4]!));
        rows = rows.filter((s) => s[4]! >= best - INVITE_TIE - EPSILON);
    }
    const appeal = appealOf(schedule);
    const expected = (s: Subset) => indicesOf(s[0]).reduce((sum, i) => sum + appeal[i], 0);
    return { mask: mostBy(rows, goal === "expected" ? expected : (s) => s[1])[0], lans: count, moved: null };
};

/** Best invite odds at the team's usual LAN count; a borderline team may take another count within its own habit range. */
export const defaultRoute = (schedule: SeasonTeamSchedule): Route => {
    const habit = habitOf(schedule);
    const usual = bestRoute(schedule, habit.average, "invite");
    const inviteOf = (r: Route) => subsetOf(schedule, r.mask)![4];
    const base = inviteOf(usual);
    if (base === null || base < BORDERLINE[0] || base > BORDERLINE[1]) return usual;
    const { min, max } = lanRange(schedule);
    const others: Route[] = [];
    for (let lans = Math.max(min, habit.low); lans <= Math.min(max, habit.high); lans++) {
        if (lans !== usual.lans) others.push(bestRoute(schedule, lans, "invite"));
    }
    if (others.length === 0) return usual;
    const best = Math.max(...others.map((r) => inviteOf(r)!));
    if (best - base < MOVE_GAIN - EPSILON) return usual;
    const chosen = others
        .filter((r) => inviteOf(r)! >= Math.max(best - INVITE_TIE, base + MOVE_GAIN) - EPSILON)
        .reduce((a, b) => (Math.abs(b.lans - usual.lans) < Math.abs(a.lans - usual.lans) ? b : a));
    return { ...chosen, moved: { from: usual.lans, gain: inviteOf(chosen)! - base } };
};

export const routeFor = (schedule: SeasonTeamSchedule, goal: RouteGoal, lans: number | null): Route =>
    lans === null && goal === "invite" ? defaultRoute(schedule) : bestRoute(schedule, lans ?? habitOf(schedule).average, goal);

const feedersClash = (qualifier: ScheduleCandidate, lan: ScheduleCandidate) =>
    !!qualifier.viaQualifier && !!qualifier.qualify?.feeders.some((f) => conflicts({ ...f, region: null, kind: "online" }, lan));
const clash = (a: ScheduleCandidate, b: ScheduleCandidate) => conflicts(a, b) || feedersClash(a, b) || feedersClash(b, a);

export type Edit = {mask: number; swapsOut: number[] } | { blocked: string };

/** Adds candidate `i` to the route, swapping out what it clashes with, or removes it. */
export const toggle = (schedule: SeasonTeamSchedule, mask: number, i: number): Edit => {
    const { candidates } = schedule;
    const bit = 1 << i;
    if (candidates[i].required) return { blocked: "always attends" };
    if (mask & bit) return subsetOf(schedule, mask & ~bit) ? { mask: mask & ~bit, swapsOut: [] } : { blocked: "no estimate without it" };
    const swapsOut = indicesOf(mask).filter((j) => clash(candidates[i], candidates[j]));
    const fixed = swapsOut.find((j) => candidates[j].required);
    if (fixed !== undefined) return { blocked: `clashes with ${candidates[fixed].name}` };
    const next = (mask & ~maskOf(swapsOut)) | bit;
    if (subsetOf(schedule, next)) return { mask: next, swapsOut };
    const { max } = lanRange(schedule);
    return { blocked: lanCount(schedule, next) > max ? `no estimates past ${max} LANs` : "clashes with an event under way" };
};

export const picksParam = (schedule: SeasonTeamSchedule, mask: number): string =>
    schedule.candidates.flatMap((c, i) => ((mask >> i) & 1 ? [c.slug] : [])).join(",");

/** The mask for a `picks` parameter, ignoring slugs that are no longer candidates; null when the rest can't be scored. */
export const maskFromPicks = (schedule: SeasonTeamSchedule, picks: string | null): number | null => {
    if (picks === null) return null;
    const wanted = new Set(picks.split(","));
    const mask = maskOf(schedule.candidates.flatMap((c, i) => (wanted.has(c.slug) ? [i] : []))) | requiredMask(schedule);
    return subsetOf(schedule, mask) ? mask : null;
};
