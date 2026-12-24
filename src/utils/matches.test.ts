import { describe, expect, it } from "vitest";
import type { ScheduledMatch } from "../elo/types.ts";
import { compactProjection, computeExcitement, getExcitementTier, groupByDay, isStillUpcoming, isUpset, projectedScore, sortMatches } from "./matches.ts";

const makeMatch = (overrides: Partial<ScheduledMatch> = {}): ScheduledMatch => ({
    id: "m1",
    t: Math.floor(Date.parse("2026-11-24T12:00:00Z") / 1000),
    dateExact: true,
    status: "upcoming",
    event: "PGL/2026/Singapore",
    eventName: "PGL Major Singapore 2026",
    eventSlug: "pgl-major-singapore-2026",
    page: "PGL/2026/Singapore/Stage_1",
    tier: 1,
    lan: true,
    bestOf: 3,
    sides: [
        { team: "MOUZ", rank: 1, vrsRank: 1, rating: 168, rated: true },
        { team: "Team Vitality", rank: 2, vrsRank: 2, rating: 136, rated: true },
    ],
    p: 0.52,
    maps: [],
    ...overrides,
});

const TOP_RATING = 168;

describe("match utilities", () => {
    it("rates close elite matchups higher than lopsided or low-tier ones", () => {
        const eliteClose = computeExcitement(makeMatch(), TOP_RATING);
        const eliteLopsided = computeExcitement(makeMatch({ p: 0.92 }), TOP_RATING);
        const lowClose = computeExcitement(
            makeMatch({
                sides: [
                    { team: "Low A", rank: 200, vrsRank: null, rating: -405, rated: true },
                    { team: "Low B", rank: 205, vrsRank: null, rating: -415, rated: true },
                ],
                p: 0.5,
            }),
            TOP_RATING
        );

        expect(eliteClose.score).toBeGreaterThan(85);
        expect(getExcitementTier(eliteClose.score)).toBe("elite");
        expect(eliteClose.score).toBeGreaterThan(eliteLopsided.score);
        expect(eliteClose.score).toBeGreaterThan(lowClose.score);
    });

    it("detects completed upsets only when the pre-match underdog wins", () => {
        expect(isUpset(makeMatch({ status: "upcoming", p: 0.8 }))).toBe(false);
        expect(isUpset(makeMatch({ status: "completed", p: 0.8, winner: 0 }))).toBe(false);
        expect(isUpset(makeMatch({ status: "completed", p: 0.8, winner: 1 }))).toBe(true);
        expect(isUpset(makeMatch({ status: "completed", p: 0.25, winner: 0 }))).toBe(true);
        expect(isUpset(makeMatch({ status: "completed", p: 0.5, winner: 1 }))).toBe(false);
    });

    it("groups by day in ascending or descending order with TBD last", () => {
        const d1 = makeMatch({ id: "d1", t: Math.floor(Date.parse("2026-11-24T12:00:00Z") / 1000) });
        const d2 = makeMatch({ id: "d2", t: Math.floor(Date.parse("2026-11-26T12:00:00Z") / 1000) });
        const tbd = makeMatch({ id: "tbd", t: null, dateExact: false });

        const asc = groupByDay([d2, tbd, d1], "asc");
        expect(asc.map((g) => g.items[0].id)).toEqual(["d1", "d2", "tbd"]);

        const desc = groupByDay([d1, tbd, d2], "desc");
        expect(desc.map((g) => g.items[0].id)).toEqual(["d2", "d1", "tbd"]);
    });

    it("sorts by excitement or time", () => {
        const earlyLow = makeMatch({ id: "early", t: 1000, p: 0.9 });
        const lateHigh = makeMatch({ id: "late", t: 2000, p: 0.5 });

        expect(sortMatches([earlyLow, lateHigh], "excitement", "asc", TOP_RATING).map((m) => m.id)).toEqual(["late", "early"]);
        expect(sortMatches([lateHigh, earlyLow], "time", "asc", TOP_RATING).map((m) => m.id)).toEqual(["early", "late"]);
        expect(sortMatches([earlyLow, lateHigh], "time", "desc", TOP_RATING).map((m) => m.id)).toEqual(["late", "early"]);
    });
});

describe("score projections", () => {
    it("turns a round margin into a regulation score for the favourite", () => {
        expect(projectedScore(3.6)).toEqual([13, 9]);
        expect(projectedScore(-1.6)).toEqual([11, 13]);
        expect(projectedScore(1.6)).toEqual([13, 11]);
        expect(projectedScore(-1.2)).toBeNull();
        expect(projectedScore(0.4)).toBeNull();
        expect(projectedScore(14)).toEqual([13, 0]);
    });

    it("shows the likeliest series score for Bo3", () => {
        const match = makeMatch({
            seriesScores: [
                { score: [2, 0], p: 0.3 },
                { score: [2, 1], p: 0.32 },
                { score: [1, 2], p: 0.2 },
                { score: [0, 2], p: 0.18 },
            ],
        });
        expect(compactProjection(match)).toBe("2–1");
    });

    it("keeps series projections in team order and does not substitute map scores", () => {
        const match = makeMatch({
            seriesScores: [
                { score: [1, 2], p: 0.6 },
                { score: [2, 1], p: 0.4 },
            ],
            maps: [{ map: "Mirage", p: 0.8, margin: 4 }],
        });
        expect(compactProjection(match)).toBe("1–2");
        expect(compactProjection(makeMatch({ bestOf: 0, seriesScores: match.seriesScores }))).toBe("1–2");
        expect(compactProjection(makeMatch({ seriesScores: [], maps: [{ map: "Mirage", p: 0.8, margin: 4 }] }))).toBeNull();
        expect(compactProjection(makeMatch({ maps: [{ map: "Mirage", p: 0.8, margin: 4 }] }))).toBeNull();
    });

    it("projects a Bo1 on its vetoed map, else the pool mean", () => {
        const bo1: Partial<ScheduledMatch> = {
            bestOf: 1,
            seriesScores: [
                { score: [1, 0], p: 0.6 },
                { score: [0, 1], p: 0.4 },
            ],
            maps: [
                { map: "Mirage", p: 0.7, margin: 4.4 },
                { map: "Nuke", p: 0.6, margin: 1.6 },
            ],
        };
        expect(compactProjection(makeMatch({ ...bo1, veto: { kind: "shortlist", maps: ["Nuke"] } }))).toBe("13–11");
        expect(compactProjection(makeMatch(bo1))).toBe("13–10");
        expect(compactProjection(makeMatch({ ...bo1, maps: [{ map: "Nuke", p: 0.51, margin: 1.4 }] }))).toBe("Even");
        expect(compactProjection(makeMatch({ ...bo1, maps: [{ map: "Nuke", p: 0.51, margin: 0.1 }] }))).toBe("Even");
        expect(compactProjection(makeMatch({ ...bo1, maps: [] }))).toBeNull();
    });
});

describe("isStillUpcoming", () => {
    const start = Date.parse("2026-11-24T12:00:00Z");
    const after = (hours: number) => start + hours * 3600_000;

    it("drops a match once its series should be over", () => {
        for (const [bestOf, hours] of [[1, 2], [3, 4], [5, 6], [0, 4]]) {
            const match = makeMatch({ bestOf });
            expect(isStillUpcoming(match, after(hours - 0.1))).toBe(true);
            expect(isStillUpcoming(match, after(hours))).toBe(false);
        }
    });

    it("keeps a date-only match for a day and an unscheduled one forever", () => {
        expect(isStillUpcoming(makeMatch({ dateExact: false, bestOf: 1 }), after(23))).toBe(true);
        expect(isStillUpcoming(makeMatch({ dateExact: false }), after(24))).toBe(false);
        expect(isStillUpcoming(makeMatch({ t: null }), after(1000))).toBe(true);
    });
});
