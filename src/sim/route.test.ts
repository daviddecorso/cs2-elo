import { describe, expect, it } from "vitest";
import { bestRoute, defaultRoute, lanRange, maskFromPicks, picksParam, routeFor, toggle, travelTotal } from "./route.ts";
import type { ScheduleCandidate, SeasonTeamSchedule } from "./types.ts";

const candidate = (slug: string, startDate: string, endDate: string, attend: number, extra: Partial<ScheduleCandidate> = {}): ScheduleCandidate => ({
    slug,
    name: slug.toUpperCase(),
    startDate,
    endDate,
    region: "Europe",
    announced: false,
    reach: 1,
    attend,
    generic: false,
    assumedInvite: false,
    ...extra,
});

// "b" and "c" overlap, so no subset holds both.
const A = 1;
const B = 2;
const C = 4;
const schedule = (extra: Partial<SeasonTeamSchedule> = {}): SeasonTeamSchedule => ({
    generatedAt: "",
    team: "T",
    teamName: "T",
    rosterKey: "t",
    region: "Europe",
    asOf: "2026-12-20",
    target: { date: "2027-04-05", name: "Major" } as SeasonTeamSchedule["target"],
    n: 300,
    rescoreN: 30,
    volume: { low: 1, average: 2, high: 2 } as SeasonTeamSchedule["volume"],
    habit: { low: 1, average: 1, high: 2 },
    committed: [],
    candidates: [candidate("a", "2027-01-10", "2027-01-14", 0.2), candidate("b", "2027-02-10", "2027-02-14", 0.9), candidate("c", "2027-02-12", "2027-02-16", 0.4)],
    requiresQualifying: [],
    rules: { mean: 0, p10: 0, p90: 0, invite: 0 },
    recommended: [],
    subsets: [
        [0, 1000, 900, 1100, 0.3],
        [A, 1050, 950, 1150, 0.4],
        [B, 1040, 940, 1140, 0.41],
        [C, 1010, 910, 1110, 0.35],
        [A | B, 1100, 1000, 1200, 0.42],
        [A | C, 1060, 960, 1160, 0.41],
    ],
    ...extra,
});
const withInvites = (invites: number[], extra: Partial<SeasonTeamSchedule> = {}) => {
    const s = schedule(extra);
    return { ...s, subsets: s.subsets.map(([mask, mean, p10, p90], i) => [mask, mean, p10, p90, invites[i]] as typeof s.subsets[number]) };
};

describe("bestRoute", () => {
    it("takes the highest odds, and most points among routes within a point of it", () => {
        expect(bestRoute(schedule(), 1, "invite").mask).toBe(A);
        expect(bestRoute(withInvites([0.3, 0.4, 0.43, 0.35, 0.42, 0.41]), 1, "invite").mask).toBe(B);
    });

    it("ranks by points or by expected attendance for the other goals", () => {
        expect(bestRoute(schedule(), 1, "points").mask).toBe(A);
        expect(bestRoute(schedule(), 1, "expected").mask).toBe(B);
    });

    it("takes a cheaper trip between similar events when trips carry weight, and leaves unknown trips alone", () => {
        const { candidates } = schedule();
        const close = [0.2, 0.6, 0.55];
        const at = (trips: Array<number | null>, tripWeight?: number) =>
            bestRoute(schedule({ tripWeight, candidates: candidates.map((c, i) => ({ ...c, attend: close[i], trip: trips[i] })) }), 1, "expected").mask;
        expect(at([10_000, 40_000, 10_000], -1.37)).toBe(C);
        expect(at([10_000, 40_000, 10_000])).toBe(B);
        expect(at([10_000, 40_000, 10_000], 0)).toBe(B);
        expect(at([null, null, null], -1.37)).toBe(B);
        expect(at([10_000, null, 10_000], -1.37)).toBe(B);
    });

    it("ignores what a trip to a tier 1 event costs, in its odds and in the average", () => {
        const { candidates } = schedule();
        const at = (tiers: Array<number | undefined>, trips: number[]) =>
            bestRoute(schedule({ tripWeight: -1.4, candidates: candidates.map((c, i) => ({ ...c, attend: [0.2, 0.6, 0.55][i], trip: trips[i], tier: tiers[i] })) }), 1, "expected").mask;
        expect(at([2, 1, 2], [10_000, 40_000, 10_000])).toBe(B);
        expect(at([2, 2, 2], [10_000, 40_000, 10_000])).toBe(C);
        expect(at([undefined, undefined, undefined], [10_000, 40_000, 10_000])).toBe(C);
        // Averaging in A's $90k would make C's $20k trip look cheap and put it ahead of B.
        expect(at([1, 1, 2], [90_000, 20_000, 20_000])).toBe(B);
    });

    it("falls back to the nearest feasible count", () => {
        expect(bestRoute(schedule(), 6, "points")).toMatchObject({ mask: A | B, lans: 2 });
    });

    it("counts events under way", () => {
        const s = schedule({ committed: [{ slug: "now", name: "Now" }] as SeasonTeamSchedule["committed"] });
        expect(lanRange(s)).toEqual({ min: 1, max: 3 });
        expect(bestRoute(s, 1, "points").mask).toBe(0);
    });
});

describe("defaultRoute", () => {
    it("keeps the usual count when another one adds under 3 points of odds", () => {
        expect(defaultRoute(schedule())).toEqual({ mask: A, lans: 1, moved: null });
    });

    it("moves a borderline team up or down when that adds enough", () => {
        const up = defaultRoute(withInvites([0.3, 0.4, 0.4, 0.35, 0.46, 0.41]));
        expect(up).toMatchObject({ mask: A | B, lans: 2, moved: { from: 1 } });
        expect(up.moved!.gain).toBeCloseTo(0.06);
        const down = defaultRoute(withInvites([0.3, 0.5, 0.4, 0.35, 0.42, 0.41], { habit: { low: 1, average: 2, high: 2 } }));
        expect(down).toMatchObject({ mask: A, lans: 1, moved: { from: 2 } });
    });

    it("leaves safe teams and long shots at their usual count, and stays in the habit range", () => {
        expect(defaultRoute(withInvites([0.9, 0.93, 0.92, 0.91, 0.99, 0.98])).moved).toBeNull();
        expect(defaultRoute(withInvites([0, 0.05, 0.04, 0.03, 0.09, 0.08])).moved).toBeNull();
        expect(defaultRoute(withInvites([0.3, 0.4, 0.4, 0.35, 0.46, 0.41], { habit: { low: 1, average: 1, high: 1 } })).moved).toBeNull();
    });

    it("applies only when neither a goal nor a count is set", () => {
        const s = withInvites([0.3, 0.4, 0.4, 0.35, 0.46, 0.41]);
        expect(routeFor(s, "invite", null).lans).toBe(2);
        expect(routeFor(s, "invite", 1)).toMatchObject({ lans: 1, moved: null });
        expect(routeFor(s, "points", null).lans).toBe(1);
    });
});

describe("toggle", () => {
    it("adds, removes, and swaps out clashing events", () => {
        expect(toggle(schedule(), A, 1)).toEqual({ mask: A | B, swapsOut: [] });
        expect(toggle(schedule(), A | B, 1)).toEqual({ mask: A, swapsOut: [] });
        expect(toggle(schedule(), A | B, 2)).toEqual({ mask: A | C, swapsOut: [1] });
    });

    it("refuses to drop or swap out a required event, or to go past the scored counts", () => {
        const base = schedule();
        const major = schedule({ candidates: base.candidates.map((c, i) => (i === 1 ? { ...c, required: true } : c)), subsets: base.subsets.filter((s) => s[0] & B) });
        expect(toggle(major, B, 1)).toEqual({ blocked: "always attends" });
        expect(toggle(major, B, 2)).toEqual({ blocked: "clashes with B" });
        const capped = schedule({ subsets: base.subsets.slice(0, 4) });
        expect(toggle(capped, A, 1)).toEqual({ blocked: "no estimates past 1 LANs" });
    });
});

describe("a qualifier candidate", () => {
    const feeder = { slug: "q", name: "Q", startDate: "2027-01-12", endDate: "2027-01-13" };
    const base = schedule();
    const qualifier = schedule({
        candidates: base.candidates.map((c, i) => ({ ...c, trip: 10_000, ...(i === 1 ? { viaQualifier: true as const, qualify: { entered: 0.8, qualified: 0.5, feeders: [feeder] } } : {}) })),
        subsets: base.subsets.filter((s) => s[0] !== (A | B)),
    });

    it("counts as a LAN, and its trip by the odds of getting there", () => {
        expect(lanRange(qualifier)).toEqual({ min: 0, max: 2 });
        expect(bestRoute(qualifier, 1, "expected")).toMatchObject({ mask: B, lans: 1 });
        expect(travelTotal(qualifier, A | C)).toBe(20_000);
        expect(travelTotal(qualifier, B)).toBe(4_000);
        expect(travelTotal(base, A)).toBeNull();
    });

    it("swaps with a LAN its feeder clashes with, both ways", () => {
        expect(toggle(qualifier, A, 1)).toEqual({ mask: B, swapsOut: [0] });
        expect(toggle(qualifier, B, 0)).toEqual({ mask: A, swapsOut: [1] });
    });
});

describe("picks parameter", () => {
    it("round-trips a route and drops unknown slugs", () => {
        expect(picksParam(schedule(), A | C)).toBe("a,c");
        expect(maskFromPicks(schedule(), "a,c,gone")).toBe(A | C);
        expect(maskFromPicks(schedule(), "")).toBe(0);
        expect(maskFromPicks(schedule(), null)).toBeNull();
        expect(maskFromPicks(schedule(), "b,c")).toBeNull();
    });
});
