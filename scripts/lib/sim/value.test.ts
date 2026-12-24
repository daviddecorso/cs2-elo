import { describe, expect, it } from "vitest";
import type { Roster } from "../../../src/vrs/types.ts";
import type { SeriesPrediction } from "../elo/engine.ts";
import { AffinityIndex } from "./affinity.ts";
import type { PastEdition } from "./history.ts";
import { makeRng } from "./rng.ts";
import { BaseIndex } from "./travel.ts";
import {
    acceptanceLogLikelihood,
    acceptanceShift,
    choiceLogLikelihood,
    choiceRow,
    EloTimeline,
    fitAcceptance,
    fitChoice,
    fitTripWeight,
    HABIT_ONLY,
    pickSamples,
    type ChoiceSample,
    type OfferSample,
    valueSamples,
} from "./value.ts";

const draw = (weights: number[], u: number) => {
    let left = u * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < weights.length; i++) if ((left -= weights[i]) <= 0) return i;
    return weights.length - 1;
};

describe("fitChoice", () => {
    it("recovers a planted repeat effect and a preference for fields near a team's level", () => {
        const rng = makeRng(5);
        const planted = [1.2, 0, 0, 0, -0.4, 0, 0, 0, 0];
        const samples: ChoiceSample[] = Array.from({ length: 2500 }, () => {
            const rows = Array.from({ length: 15 }, () => choiceRow(Math.floor(rng() * 8), 1500 + (rng() - 0.5) * 600, 1500));
            return { date: "2026-01-01", chosen: draw(rows.map((r) => Math.exp(r.reduce((s, x, i) => s + x * planted[i], 0))), rng()), rows };
        });
        const beta = fitChoice(samples);
        expect(beta[0]).toBeCloseTo(1.2, 0);
        expect(beta[4]).toBeCloseTo(-0.4, 0);
        expect(Math.abs(beta[3])).toBeLessThan(0.15);
        expect(choiceLogLikelihood(beta, samples)).toBeGreaterThan(choiceLogLikelihood(fitChoice(samples, HABIT_ONLY), samples));
        expect(fitChoice(samples, HABIT_ONLY).slice(3)).toEqual([0, 0, 0, 0, 0, 0]);
    });
});

describe("pickSamples", () => {
    const players = ["p1", "p2", "p3", "p4", "p5"].map((nick) => ({ nick, country: "dk" }));
    const attendee = (teamId: string, extra = {}) => ({ teamId, label: "invite", globalRank: 5, region: "Europe", players, ...extra });
    const lan = (page: string, startDate: string, country: string, attendees: unknown[]) =>
        ({ page, series: page, organizer: "", kind: "lan", listDate: "2026-01-01", labeled: true, region: "Europe", country, startDate, endDate: startDate, attendees }) as unknown as PastEdition;
    const other = attendee("other", { players: [] });
    const samplesOf = (editions: PastEdition[]) =>
        pickSamples(editions, new AffinityIndex(editions), new BaseIndex(editions, new Map(players.map((p) => [p.nick, p.country]))), { from: "2026-01-01", to: "2027-01-01" });

    it("sets the LAN a team played against others within 10 days that took a team of its band", () => {
        const played = lan("played", "2026-03-10", "dk", [attendee("t")]);
        const [sample, ...rest] = samplesOf([
            played,
            lan("near", "2026-03-20", "br", [other]),
            lan("late", "2026-03-21", "br", [other]),
            lan("deeper", "2026-03-12", "br", [{ ...other, globalRank: 140 }]),
            lan("vrs only", "2026-03-12", "br", [{ ...other, label: "vrs" }]),
        ]);
        expect(rest).toEqual([]);
        expect(sample).toMatchObject({ date: "2026-03-10", chosen: 0 });
        expect(sample.rows).toHaveLength(2);
        expect(sample.rows[1][6]).toBeGreaterThan(sample.rows[0][6]);
    });

    it("leaves out tier 1, as the pick and as an alternative", () => {
        const tiered = (e: PastEdition, tier: number) => ({ ...e, tier });
        const played = lan("a", "2026-03-10", "dk", [attendee("t")]);
        const near = lan("near", "2026-03-12", "br", [other]);
        expect(samplesOf([tiered(played, 2), tiered(near, 2)])).toHaveLength(1);
        expect(samplesOf([tiered(played, 1), tiered(near, 2)])).toEqual([]);
        expect(samplesOf([tiered(played, 2), tiered(near, 1)])).toEqual([]);
    });

    it("leaves out VRS invites and teams past rank 150", () => {
        const near = lan("near", "2026-03-12", "br", [other]);
        expect(samplesOf([lan("a", "2026-03-10", "dk", [attendee("t", { label: "vrs" })]), near])).toEqual([]);
        expect(samplesOf([lan("a", "2026-03-10", "dk", [attendee("t", { globalRank: 151 })]), near])).toEqual([]);
    });
});

describe("fitTripWeight", () => {
    const samples = (cheapest: number): ChoiceSample[] => {
        const rng = makeRng(3);
        return Array.from({ length: 2400 }, (_, i) => {
            const rows = [0.5, 1, 1.5].map((cost) => choiceRow(0, 0, null, { cost: cost * 10000, travelled: 0 }));
            const date = new Date(Date.UTC(2025, i % 24, 1 + (i % 28))).toISOString().slice(0, 10);
            return { date, chosen: draw([cheapest, 1, 1 / cheapest], rng()), rows };
        });
    };

    it("weighs a held-out taste for cheap trips, and returns 0 when there is none", () => {
        const fit = fitTripWeight(samples(3), "2027-01-01");
        expect(fit.months).toBe(12);
        expect(fit.weight).toBeLessThan(-1.5);
        expect(fitTripWeight(samples(1), "2027-01-01").weight).toBe(0);
        expect(fitTripWeight(samples(1 / 3), "2027-01-01").weight).toBe(0);
        expect(fitTripWeight([], "2027-01-01")).toMatchObject({ weight: 0, months: 0 });
    });
});

describe("valueSamples", () => {
    const nicks = (rank: number) => ["a", "b", "c", "d", "e"].map((p) => `${p}${rank}`);
    const country = (rank: number) => (rank % 2 === 0 ? "us" : "br");
    const ranks = [20, 21, 22, 23, 24];
    const rosters = ranks.map((r) => ({ globalRank: r, regionalRank: r, region: "Americas", players: nicks(r) }) as unknown as Roster);
    const countries = new Map(ranks.flatMap((r) => nicks(r).map((n): [string, string] => [n, country(r)])));
    const edition = (page: string, list: string, attending: number[]) =>
        ({
            page,
            series: page,
            kind: "online",
            publisherTier: "Tier 2",
            region: "Americas",
            startDate: "2026-03-10",
            endDate: "2026-03-11",
            listDate: "2026-03-01",
            labeled: true,
            attendees: attending.map((r) => ({
                teamId: `t${r}`,
                globalRank: r,
                regionalRank: r,
                region: "Americas",
                label: "vrs",
                vrs: { list, month: null },
                players: nicks(r).map((nick) => ({ nick, country: country(r) })),
            })),
        }) as unknown as PastEdition;
    const samplesOf = (e: PastEdition) =>
        valueSamples([e], [{ date: "2026-03-01", rosters }], new AffinityIndex([e]), countries, new EloTimeline([], (link) => link), { from: "2026-01-01", to: "2027-01-01" });
    const outcomes = (offers: OfferSample[]) => offers.map((o) => [o.players![0], o.accepted]);

    it("keeps offers from North and South America lists apart, with only teams of that half", () => {
        const north = samplesOf(edition("north", "North America", [22, 24]));
        expect(north.offers).toEqual([]);
        expect(outcomes(north.subregionOffers)).toEqual([["a20", false], ["a22", true], ["a24", true]]);
        const south = samplesOf(edition("south", "South America", [23]));
        expect(outcomes(south.subregionOffers)).toEqual([["a21", false], ["a23", true]]);
        const both = samplesOf(edition("both", "Americas", [22]));
        expect(outcomes(both.offers)).toEqual([["a20", false], ["a21", false], ["a22", true]]);
        expect(both.subregionOffers).toEqual([]);
    });
});

describe("fitAcceptance", () => {
    it("recovers a planted strength effect, centered so each band keeps its rate", () => {
        const rng = makeRng(9);
        const samples: OfferSample[] = Array.from({ length: 4000 }, () => {
            const band = Math.floor(rng() * 4);
            const row = choiceRow(0, 1500 + (rng() - 0.5) * 600, 1500);
            const p = 1 / (1 + Math.exp(-(0.5 - 0.3 * band - 0.8 * row[3])));
            return { date: "2026-01-01", band, accepted: rng() < p, row };
        });
        const model = fitAcceptance(samples);
        expect(model.beta[3]).toBeCloseTo(-0.8, 0);
        const shifts = samples.filter((s) => s.band === 2).map((s) => acceptanceShift(model, 2, s.row));
        expect(Math.abs(shifts.reduce((a, b) => a + b, 0) / shifts.length)).toBeLessThan(1e-9);
        expect(acceptanceLogLikelihood(model, samples)).toBeGreaterThan(acceptanceLogLikelihood(fitAcceptance(samples, []), samples));
    });
});

describe("EloTimeline", () => {
    const series = (t: number, teams: [string, string], lineups: [string[], string[]], after: [number, number]) =>
        ({ t, teams, lineups, after }) as unknown as SeriesPrediction;
    const a = ["a1", "a2", "a3", "a4", "a5"];
    const b = ["b1", "b2", "b3", "b4", "b5"];
    const timeline = new EloTimeline(
        [series(100, ["A", "B"], [a, b], [1550, 1450]), series(86400 * 10, ["A", "B"], [a, b], [1600, 1400])],
        (link) => link
    );

    it("rates a lineup by its team's latest series before the date, and restarts for earlier dates", () => {
        expect(timeline.advanceTo("1970-01-05").ratingOf(["A1", "a2", "a3", "x", "y"])).toBe(1550);
        expect(timeline.advanceTo("1970-01-20").ratingOf(a)).toBe(1600);
        expect(timeline.advanceTo("1970-01-05").ratingOf(b)).toBe(1450);
        expect(timeline.ratingOf(["a1", "a2", "x", "y", "z"])).toBeNull();
    });
});
