import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Region, Roster } from "../../../src/vrs/types.ts";
import type { Matchdata } from "../vrs/buildMatchdata.ts";
import { freeze } from "../vrs/oneTeam.ts";
import { loadWorld, rerun, type RerunResult } from "../vrs/valveWorld.ts";
import { resolveField, type FieldEntry, type FieldEvent, type FieldSampler, type ListEntry } from "./attendance.ts";
import type { EventConfig } from "./config.ts";
import {
    exactChronologicalRescore,
    extractInviteGates,
    gateOpens,
    type CheckpointSnapshot,
    type ExactChoice,
} from "./dynamicInvites.ts";
import { BANDS, type EventFieldModel } from "./fieldModel.ts";
import { emptyOptimizerTally, optimizeRun, teamUniverse, type OptimizeRunContext, type OptimizerSetup, type OptimizerTeam } from "./optimizer.ts";
import { buildOptions } from "./plan/options.ts";
import { planRun, scoreSchedule } from "./plan/planShard.ts";
import type { SeriesModel } from "./predict.ts";
import { runSeason, type SeasonEvent, type SeasonInput } from "./season.ts";
import type { Subregion } from "./subregion.ts";
import { latestLineups, simulationDelta } from "./vrsProjection.ts";

const makeList = (rows: Array<[string, number, number, Region?, Subregion?]>): ListEntry[] =>
    rows.map(([team, rank, points, region = "Europe", subregion = null]) => ({
        team,
        globalRank: rank,
        regionalRank: rank,
        region,
        subregion,
        points,
    }));

describe("extractInviteGates", () => {
    it("derives VRS slot minPoints from the last accepting rival and displaces that rival in the promoted field", () => {
        const list = makeList([
            ["A", 1, 1800],
            ["B", 2, 1650],
            ["C", 3, 1500],
            ["D", 4, 1400],
        ]);
        const event: FieldEvent = {
            slug: "lan",
            region: "Europe",
            tier: 1,
            teams: 4,
            announced: ["A", "B"],
            announcedVia: {},
            invites: { slots: [{ list: "Global", month: "2027-02", count: 2 }], qualifiers: [], verified: true },
        };
        const actualField: FieldEntry[] = [
            { team: "A", source: "announced" },
            { team: "B", source: "announced" },
            { team: "C", source: "vrs" },
            { team: "D", source: "vrs" },
        ];
        const gates = extractInviteGates({
            event,
            listFor: () => list,
            checkpointForMonth: () => 0,
            seedList: list,
            latestCheckpoint: 0,
            declines: () => false,
            actualField,
            reachField: () => null,
            team: "Focal",
            region: "Europe",
            subregion: null,
        });
        expect(gates).toHaveLength(1);
        expect(gates[0]).toMatchObject({ checkpoint: 0, minPoints: 1400, maxPoints: Infinity, needsRanked: true, viaOpen: false });
        expect(gates[0].field).toEqual(["A", "B", "C", "Focal"]);
        expect(gateOpens(gates[0], 1400, true)).toBe(false);
        expect(gateOpens(gates[0], 1401, true)).toBe(true);
        expect(gateOpens(gates[0], 1500, false)).toBe(false);
    });

    it("enforces startRank and Tier 2 top-12 upper bounds", () => {
        const list = makeList(Array.from({ length: 16 }, (_, i) => [`T${i + 1}`, i + 1, 2000 - i * 50]));
        const event: FieldEvent = {
            slug: "tier2-lan",
            region: "Europe",
            tier: 2,
            publisherTier: "Tier 2",
            teams: 4,
            announced: [],
            announcedVia: {},
            invites: { slots: [{ list: "Global", month: "2027-02", count: 2, startRank: 5 }], qualifiers: [], verified: true },
        };
        // T1..T12 are barred by Tier 2 rule, so T13 and T14 accept.
        const actualField: FieldEntry[] = [
            { team: "T13", source: "vrs" },
            { team: "T14", source: "vrs" },
            { team: "T15", source: "qualifier" },
            { team: "T16", source: "qualifier" },
        ];
        const gates = extractInviteGates({
            event,
            listFor: () => list,
            checkpointForMonth: () => 0,
            seedList: list,
            latestCheckpoint: 0,
            declines: () => false,
            actualField,
            reachField: () => null,
            team: "Focal",
            region: "Europe",
            subregion: null,
        });
        expect(gates).toHaveLength(1);
        // T14 has 1350 pts (minPoints); T12 has 1450 pts (Tier 2 maxPoints, stricter than startRank=5 cap of T4=1850).
        expect(gates[0].minPoints).toBe(1350);
        expect(gates[0].maxPoints).toBe(1450);
        expect(gateOpens(gates[0], 1400, true)).toBe(true);
        expect(gateOpens(gates[0], 1500, true)).toBe(false);
    });

    it("filters regional and subregional slots", () => {
        const list = makeList([
            ["SA1", 1, 1600, "Americas", "South America"],
            ["NA1", 2, 1550, "Americas", "North America"],
        ]);
        const event: FieldEvent = {
            slug: "sa-lan",
            region: "Americas",
            tier: 1,
            teams: 2,
            announced: [],
            announcedVia: {},
            invites: { slots: [{ list: "South America", month: "2027-02", count: 1 }], qualifiers: [], verified: true },
        };
        const actualField: FieldEntry[] = [{ team: "SA1", source: "vrs" }];
        const naGates = extractInviteGates({
            event,
            listFor: () => list,
            checkpointForMonth: () => 0,
            seedList: list,
            latestCheckpoint: 0,
            declines: () => false,
            actualField,
            reachField: () => null,
            team: "NA2",
            region: "Americas",
            subregion: "North America",
        });
        expect(naGates).toEqual([]);
        const saGates = extractInviteGates({
            event,
            listFor: () => list,
            checkpointForMonth: () => 0,
            seedList: list,
            latestCheckpoint: 0,
            declines: () => false,
            actualField,
            reachField: () => null,
            team: "SA2",
            region: "Americas",
            subregion: "South America",
        });
        expect(saGates).toHaveLength(1);
        expect(saGates[0].minPoints).toBe(1600);
    });

    it("offers a North America slot at the same odds as resolveField", () => {
        const list = makeList(Array.from({ length: 30 }, (_, i) => [`N${i + 1}`, i + 1, 2000 - i * 20, "Americas", "North America"]));
        const flat = new Array<number>(BANDS).fill(1 / BANDS);
        const model: EventFieldModel = {
            region: "Americas",
            subregion: "North America",
            sameRegion: 1,
            acceptance: flat.map(() => 1),
            subregionAcceptance: flat.map(() => 0.4),
            qualifier: flat,
            open: flat,
            learnedRule: null,
            seriesWeight: 1,
        };
        const event: FieldEvent = {
            slug: "na",
            region: "Americas",
            tier: 1,
            teams: 4,
            announced: [],
            announcedVia: {},
            invites: { slots: [{ list: "North America", month: "2027-02", count: 4 }], qualifiers: [], verified: true },
        };
        for (const seed of [1, 2, 3, 4, 5]) {
            const sampler: FieldSampler = { seed, model, unranked: [], pace: () => 1, acceptShift: (team, _, on) => (on === "North America" && Number(team.slice(1)) % 2 ? -1 : 1) };
            const { field } = resolveField(event, () => list, list, () => false, sampler);
            const gates = extractInviteGates({
                event,
                listFor: () => list,
                checkpointForMonth: () => 0,
                seedList: list,
                latestCheckpoint: 0,
                declines: () => false,
                sampler,
                actualField: field,
                reachField: () => null,
                team: "Focal",
                region: "Americas",
                subregion: "North America",
            });
            const lastIn = list.filter((e) => field.some((f) => f.team === e.team)).at(-1)!;
            expect(lastIn.team).not.toBe("N4");
            expect(gates[0]).toMatchObject({ checkpoint: 0, minPoints: lastIn.points, viaOpen: false });
        }
    });

    it("converts open-slot welcomes band into a checkpoint points threshold", () => {
        const list = makeList(Array.from({ length: 25 }, (_, i) => [`T${i + 1}`, i + 1, 2000 - i * 30]));
        const openBands = new Array<number>(BANDS).fill(0);
        // Band 0 (1-10) has 0.4, Band 1 (11-20) has 0.6 -> welcomes(b=0)=1.0, welcomes(b=1)=0.6, welcomes(b=2)=0.0 -> maxWelcomeBand = 1 (edge = rank 20).
        openBands[0] = 0.4;
        openBands[1] = 0.6;
        const model: EventFieldModel = {
            region: null,
            subregion: null,
            sameRegion: null,
            acceptance: new Array<number>(BANDS).fill(1),
            subregionAcceptance: new Array<number>(BANDS).fill(1),
            qualifier: new Array<number>(BANDS).fill(0),
            open: openBands,
            learnedRule: null,
            seriesWeight: 1,
        };
        const sampler: FieldSampler = { seed: 1, model, unranked: [], pace: () => 1 };
        const event: FieldEvent = { slug: "open-lan", region: null, tier: 1, teams: 4, announced: ["T1", "T2"], announcedVia: {} };
        const actualField: FieldEntry[] = [
            { team: "T1", source: "announced" },
            { team: "T2", source: "announced" },
            { team: "T15", source: "open" },
            { team: "T18", source: "open" },
        ];
        const gates = extractInviteGates({
            event,
            listFor: () => list,
            checkpointForMonth: () => 0,
            seedList: list,
            latestCheckpoint: 0,
            declines: () => false,
            sampler,
            actualField,
            reachField: () => null,
            team: "Focal",
            region: "Europe",
            subregion: null,
        });
        expect(gates).toHaveLength(1);
        // 20th global rival is T20 with 2000 - 19*30 = 1430 pts.
        expect(gates[0]).toMatchObject({ checkpoint: 0, minPoints: 1430, maxPoints: Infinity, needsRanked: true, viaOpen: true });
    });

    it("keeps pre-as-of published lists static (checkpoint: null)", () => {
        const list = makeList([
            ["A", 1, 1800],
            ["B", 2, 1600],
        ]);
        const event: FieldEvent = {
            slug: "published-lan",
            region: "Europe",
            tier: 1,
            teams: 2,
            announced: [],
            announcedVia: {},
            invites: { slots: [{ list: "Global", month: "2026-11", count: 1 }], qualifiers: [], verified: true },
        };
        const gates = extractInviteGates({
            event,
            listFor: () => list,
            checkpointForMonth: () => null,
            seedList: list,
            latestCheckpoint: null,
            declines: () => false,
            actualField: [{ team: "A", source: "vrs" }],
            reachField: () => null,
            team: "B",
            region: "Europe",
            subregion: null,
        });
        expect(gates).toEqual([]);
    });
});

// --- End-to-end stepping-stone promotion, demotion, qualifier fallback, and chronological exact rescore ---

const fixture = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "fixtures/matchdata.synthetic.json"), "utf8")) as Matchdata;
const lastMatch = Math.max(...fixture.matches.map((m) => m.matchStartTime));
const day = (offset: number) => new Date((lastMatch + offset * 86400) * 1000).toISOString().slice(0, 10);
const lineups = latestLineups(fixture);
const allTeams = [...lineups.keys()];
const t3 = allTeams[3];

const singleElim = (slug: string, start: number, lan = true): EventConfig => ({
    slug,
    name: slug,
    liquipedia: `Fixture/${slug}`,
    startDate: day(start),
    endDate: day(start + 2),
    lan,
    stages: [
        {
            id: "main",
            name: "Main",
            page: `Fixture/${slug}`,
            format: "single_elim",
            bestOf: { default: 3 },
            invited: [],
            advance: 0,
            exits: { r1: "3-4", r2: "2", champion: "1" },
        },
    ],
});

const makeSeasonEvent = (config: EventConfig, field: SeasonEvent["field"], prizePool: number, extra: Partial<SeasonEvent> = {}): SeasonEvent => ({
    config,
    projection: {
        config,
        eventId: config.slug,
        prizePool: `$${prizePool.toLocaleString("en-US")}`,
        prizes: new Map([
            ["1", Math.round(prizePool * 0.5)],
            ["2", Math.round(prizePool * 0.25)],
            ["3-4", Math.round(prizePool * 0.125)],
        ]),
    },
    known: new Map(),
    horizon: 3,
    stint: { startDate: config.startDate, endDate: config.endDate, region: "Europe", kind: config.lan ? "lan" : "online" },
    field,
    listMonth: null,
    fixed: false,
    entryStages: [{ id: "main", capacity: 4 }],
    category: "lan1",
    ...extra,
});

// Focal team always wins its series so playing Event A produces a clear VRS point lift at cp0.
const focalAlwaysWins = (focal: string): SeriesModel => ({
    resample: () => {},
    setHorizon: () => {},
    seriesProbability: (a, b) => (a === focal ? 1 : b === focal ? 0 : 0.5),
});

describe("dynamic invites end-to-end (focal planner, nightly optimizer, chronological exact rescore)", () => {
    // Pick a checkpoint date cp0 after Event A (day 5) and before Event B (day 40), and target cp1 at day 55.
    const cp0Date = day(35);
    const cp1Date = day(55);
    const cp0Month = cp0Date.slice(0, 7);
    const pubMonth = day(0).slice(0, 7);

    // Map Valve rosters back to fixture team ids by 3+ shared players.
    const playersByTeam = new Map(allTeams.map((t) => [t, new Set(lineups.get(t)!.players.map((p) => p.nick.toLowerCase()))]));
    const teamOfRoster = (r: Roster): string | null => {
        for (const [t, nicks] of playersByTeam) {
            if (r.players.filter((p) => nicks.has(p.toLowerCase())).length >= 3) return t;
        }
        return null;
    };
    const listEntries = (rosters: Roster[]): ListEntry[] =>
        rosters
            .filter((r) => r.globalRank !== null)
            .sort((a, b) => a.globalRank! - b.globalRank!)
            .flatMap((r) => {
                const t = teamOfRoster(r);
                return t ? [{ team: t, globalRank: r.globalRank, regionalRank: r.regionalRank, region: r.region, subregion: null, points: r.points }] : [];
            });

    // Determine who ranks 3rd/4th in the base world so we pick a focal team that starts below rank 2 and climbs above rank 2 after winning Event A.
    const baseWorld0 = loadWorld(fixture.matches, fixture.events, cp0Date, { windowEndsAtPull: true });
    const baseStandings0 = rerun(baseWorld0).standings;
    const baseRanked = listEntries(baseStandings0.rosters);
    const top1 = baseRanked[0].team;
    const top2 = baseRanked[1].team;
    const focalTeam = baseRanked[3]?.team ?? t3;
    const others = allTeams.filter((t) => t !== top1 && t !== top2 && t !== focalTeam);

    const buildSeason = (focalPlaysAInHabitual: boolean) => {
        // Event A (day 5): huge LAN before cp0.
        // If focalPlaysAInHabitual is false, focalTeam isn't in A's habitual field (it's behind others on published list),
        // but A has an open published-list slot that focalTeam can reach. Wait: make published list put focalTeam in A when
        // focalPlaysAInHabitual is true, and put focalTeam behind a clashing event when false!
        const clash = makeSeasonEvent(
            singleElim("clash", 5),
            { slug: "clash", region: "Europe", tier: 1, teams: 4, announced: [focalTeam, others[0], others[1], others[2]], announcedVia: {} },
            10_000,
            { listMonth: pubMonth }
        );
        const eventA = makeSeasonEvent(
            singleElim("event-a", 5),
            {
                slug: "event-a",
                region: "Europe",
                tier: 1,
                teams: 4,
                announced: focalPlaysAInHabitual ? [focalTeam, top1, top2, others[3]] : [top1, top2, others[3]],
                announcedVia: {},
                invites: focalPlaysAInHabitual ? undefined : { slots: [{ list: "Global", month: pubMonth, count: 1 }], qualifiers: [], verified: true },
            },
            1_000_000,
            { listMonth: pubMonth }
        );
        // Event B (day 40): invites 1 team from cp0Month's Global VRS list (top1 is announced, so the 1 VRS slot goes to #2 on cp0Month's list!).
        const qualB = makeSeasonEvent(
            singleElim("qual-b", 37, false),
            {
                slug: "qual-b",
                region: "Europe",
                tier: 1,
                teams: 4,
                announced: focalPlaysAInHabitual ? [others[0], others[1], others[2]] : [others[0], others[1], others[2], others[3]],
                announcedVia: {},
                invites: focalPlaysAInHabitual ? { slots: [{ list: "Global", month: pubMonth, count: 1 }], qualifiers: [], verified: true } : undefined,
            },
            10_000,
            { listMonth: pubMonth, feeds: { slug: "event-b", slotKey: "qualifier:Closed Qualifier", count: 1 }, category: "qualifier" }
        );
        const eventB = makeSeasonEvent(
            singleElim("event-b", 40),
            {
                slug: "event-b",
                region: "Europe",
                tier: 1,
                teams: 4,
                announced: [top1, others[3]],
                announcedVia: {},
                invites: {
                    slots: [{ list: "Global", month: cp0Month, count: 1 }],
                    qualifiers: [{ label: "Closed Qualifier", count: 1 }],
                    verified: true,
                },
            },
            500_000,
            { listMonth: cp0Month }
        );

        const events = focalPlaysAInHabitual ? [eventA, qualB, eventB] : [clash, eventA, qualB, eventB];
        const publishedList: ListEntry[] = [
            { team: focalTeam, globalRank: 1, regionalRank: 1, region: "Europe", subregion: null },
            ...others.map((t, i) => ({ team: t, globalRank: i + 2, regionalRank: i + 2, region: "Europe" as const, subregion: null })),
        ];

        const input: SeasonInput = {
            events,
            checkpoints: [
                { date: cp0Date, world: loadWorld(fixture.matches, fixture.events, cp0Date, { windowEndsAtPull: true }) },
                { date: cp1Date, world: loadWorld(fixture.matches, fixture.events, cp1Date, { windowEndsAtPull: true }) },
            ],
            base: fixture,
            predictor: focalAlwaysWins(focalTeam),
            teams: allTeams,
            toDelta: (ev, outcome) => simulationDelta([ev], [outcome], lineups, (t) => t),
            teamIdOf: (t) => t,
            listEntries,
            rosterId: (r) => r.rosterKey,
            published: new Map([[pubMonth, publishedList]]),
            volumeCap: 10,
            n: 1,
            seed: 1,
        };

        const lineup = lineups.get(focalTeam)!;
        const baseTeam: OptimizerTeam = {
            team: focalTeam,
            teamId: focalTeam,
            rosterKey: focalTeam,
            teamName: focalTeam,
            region: "Europe",
            subregion: null,
            playerIds: lineup.players.map((p) => String(p.playerId)),
            nicks: lineup.players.map((p) => p.nick),
            ...teamUniverse(events, focalTeam, day(0), { low: 4, average: 4, high: 4 }),
            paths: [],
            habit: { low: 4, average: 4, high: 4 },
        };
        const opt: OptimizerSetup = {
            teams: [baseTeam],
            caps: { low: 4, average: 4, high: 4 },
            previousMajor: { event: "none", slots: { stage3: { Europe: 4, Americas: 2, Asia: 2 }, stage2: { Europe: 4, Americas: 2, Asia: 2 } } },
            stage1: { Europe: 6, Americas: 6, Asia: 4 },
            eligible: () => true,
        };

        const snapshots: Array<CheckpointSnapshot | null> = [null, null];
        let targetRerun: RerunResult | null = null;
        const hooked: SeasonInput = {
            ...input,
            onCheckpoint: (_run, cp, res) => {
                if (cp === 1) targetRerun = res;
                snapshots[cp] = { frozen: freeze(res!.state), events: res!.state.events };
            },
        };
        const result = runSeason(hooked, 0);
        const ctx: OptimizeRunContext = { input: hooked, opt, asOf: day(0), previousSlug: null, regionOf: () => () => "Europe" };
        return { input: hooked, ctx, opt, team: baseTeam, result, snapshots, state: targetRerun!.state, frozen: snapshots[1]!.frozen };
    };

    it("unlocks a later VRS invite when an earlier event lifts the team above the checkpoint cutoff (focal planner + optimizer + exact rescore)", () => {
        const s = buildSeason(false);
        const { input, ctx, team, result, snapshots, state, frozen } = s;

        // In the habitual run, focalTeam played `clash` (so it declined `event-a`) and missed `event-b`'s direct VRS invite at cp0.
        const bField = result.events.get("event-b")!.field!;
        const bDirectInHabitual = bField.some((f) => f.team === focalTeam && f.source === "vrs");
        expect(bDirectInHabitual).toBe(false);

        // --- Focal planner ---
        const set = buildOptions(input.events, focalTeam, "Europe", day(0), () => true);
        const optA = set.options.findIndex((o) => input.events[o.event].config.slug === "event-a");
        const optB = set.options.findIndex((o) => input.events[o.event].config.slug === "event-b" && o.kind === "event");
        expect(optA).toBeGreaterThanOrEqual(0);
        expect(optB).toBeGreaterThanOrEqual(0);

        const data = planRun(ctx, set, team, 0, result, state, frozen, true, snapshots);
        expect(data.info.reached[optB]).toBe(0);

        const sEmpty = scoreSchedule(data, []);
        const sBOnly = scoreSchedule(data, [optB]);
        const sAOnly = scoreSchedule(data, [optA]);
        const sAB = scoreSchedule(data, [optA, optB]);

        // Without Event A, Event B's gate stays closed -> [B] equals [].
        expect(sBOnly.points).toBeCloseTo(sEmpty.points, 5);
        // With Event A, focalTeam climbs past cp0's cutoff and unlocks Event B -> [A, B] strictly beats [A].
        expect(sAB.points).toBeGreaterThan(sAOnly.points + 1);

        // Chronological exact rescore validates [B] (closed) and [A, B] (unlocked) against Valve's model.
        const exactChoices = (chosen: number[]): ExactChoice[] => chosen.map((o) => data.exact!.options[o]);
        const exBOnly = exactChronologicalRescore(input, data.exact!.delta, data.exact!.eventIds, data.exact!.held, exactChoices([optB]), team, data.exact!.slots, s.opt);
        const exAOnly = exactChronologicalRescore(input, data.exact!.delta, data.exact!.eventIds, data.exact!.held, exactChoices([optA]), team, data.exact!.slots, s.opt);
        const exAB = exactChronologicalRescore(input, data.exact!.delta, data.exact!.eventIds, data.exact!.held, exactChoices([optA, optB]), team, data.exact!.slots, s.opt);
        expect(exAB.points).toBeGreaterThan(exAOnly.points + 1);
        expect(Math.abs(exBOnly.points - sBOnly.points)).toBeLessThan(15);
        expect(Math.abs(exAB.points - sAB.points)).toBeLessThan(15);

        // --- Nightly optimizer ---
        const tally = emptyOptimizerTally(s.opt, 1);
        optimizeRun(ctx, tally, 0, result, state, true, frozen, snapshots);
        const uA = team.universe.findIndex((ei) => input.events[ei].config.slug === "event-a");
        const uB = team.universe.findIndex((ei) => input.events[ei].config.slug === "event-b");
        const maskIdx = (bits: number[]) => team.masks.indexOf(bits.reduce((m, u) => m | (1 << u), 0));
        const pts = (bits: number[]) => tally.teams[0].points[maskIdx(bits)];
        expect(pts([uB])).toBeCloseTo(pts([]), 5);
        expect(pts([uA, uB])).toBeGreaterThan(pts([uA]) + 1);
    });

    it("falls back to qualifier on inviteOrQualify when dropping an earlier event costs the direct invite", () => {
        const s = buildSeason(true);
        const { input, ctx, team, result, snapshots, state, frozen } = s;

        // In the habitual run, focalTeam played `event-a` (announced), climbed to #2 at cp0, and won `event-b`'s direct VRS invite!
        const bField = result.events.get("event-b")!.field!;
        expect(bField.some((f) => f.team === focalTeam && f.source === "vrs")).toBe(true);

        // Build an OptionSet where event-a is optional (not locked) so we can test dropping it, and event-b is inviteOrQualify.
        const idxA = input.events.findIndex((e) => e.config.slug === "event-a");
        const idxQ = input.events.findIndex((e) => e.config.slug === "qual-b");
        const idxB = input.events.findIndex((e) => e.config.slug === "event-b");
        const set = {
            options: [
                { kind: "event" as const, event: idxA, holds: [idxA], counts: [idxA] },
                { kind: "inviteOrQualify" as const, event: idxB, holds: [idxB, idxQ], counts: [idxB, idxQ] },
            ],
            locked: [],
            committed: [],
        };

        const data = planRun(ctx, set, team, 0, result, state, frozen, true, snapshots);
        // Both direct and qualify paths should be prepared for inviteOrQualify with a dynamic gate!
        expect(data.options[1].direct).not.toBeNull();
        expect(data.options[1].qualify).not.toBeNull();

        // With [A, B]: direct invite opens (skips qualifier).
        // With [B] alone (dropping A): direct invite closes -> falls back to qualifier (adds qual-b matches too).
        const sWithA = scoreSchedule(data, [0, 1]);
        const sWithoutA = scoreSchedule(data, [1]);
        const sEmpty = scoreSchedule(data, []);
        expect(sWithA.points).toBeGreaterThan(sWithoutA.points);
        // Because it fell back to qual-b (and focalAlwaysWins wins qual-b + event-b), [B] alone still beats []!
        expect(sWithoutA.points).toBeGreaterThan(sEmpty.points + 10);
    });
});
