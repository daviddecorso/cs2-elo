import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { EventList, EventOdds } from "./EventOdds.tsx";
import { Major } from "./Major.tsx";
import { MajorHistory } from "./MajorHistory.tsx";
import { VrsSim } from "./VrsSim.tsx";
import { movedToEvents } from "../sim/legacyLinks.ts";
import type {
    EventOdds as EventOddsData,
    EventWhy,
    InviteOdds,
    MajorHistory as MajorHistoryData,
    PlanEvents,
    SeasonEventFile,
    SeasonImpact,
    SeasonIndex,
    SeasonStandings,
    SeasonTeamSchedule,
} from "../sim/types.ts";

const render = (path: string, route: string, element: React.ReactNode, ...entries: Array<[unknown[], unknown]>) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    for (const [key, data] of entries) queryClient.setQueryData(key, data);
    return renderToString(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={[path]}>
                <Routes>
                    <Route path={route} element={element} />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>
    );
};

describe("simulator pages", () => {
    it("renders event odds with stage, final and win columns", () => {
        const event: EventOddsData = {
            slug: "test",
            name: "Test Major",
            liquipedia: "Test/Major",
            startDate: "2026-11-25",
            endDate: "2026-12-13",
            generatedAt: "",
            asOf: "2026-10-19",
            n: 10000,
            stages: [{ id: "po", name: "Playoffs" }],
            placements: ["1", "2", "3-4"],
            prizes: null,
            playedMatches: 0,
            teams: [{ team: "Team Vitality", rating: 1900, reach: { po: 0.8 }, placements: { "1": 0.31, "2": 0.2, "3-4": 0.005 } }],
        };
        const html = render("/events/test", "/events/:slug", <EventOdds />, [["sim", "event", "test"], event]);
        expect(html).toContain("Test Major");
        expect(html).toContain("Playoffs");
        expect(html).toContain("80%");
        expect(html).toContain("51%");
        expect(html).toContain("Liquipedia");
        expect(html).not.toContain(">Bracket<");
        expect(html).not.toContain("VRS impact");

        const impact: SeasonImpact = {
            generatedAt: "",
            asOf: "2026-10-19",
            slug: "test",
            name: "Test Major",
            liquipedia: "Test/Major",
            checkpoint: "2027-01-04",
            n: 300,
            minRuns: 20,
            check: { n: 20, mean: 0.4, p95: 1.2, max: 2 },
            teams: [
                {
                    team: "Team Vitality",
                    attend: 1,
                    expected: 42.3,
                    placements: [
                        { placement: "1", p: 0.31, runs: 93, delta: 88.4, start: 30.1, h2h: 58.3 },
                        { placement: "3-4", p: 0.02, runs: 6, delta: -12.5, start: 1, h2h: -13.5 },
                    ],
                },
            ],
        };
        const withImpact = render("/events/test", "/events/:slug", <EventOdds />, [["sim", "event", "test"], event], [["sim", "season", "impact", "test"], impact]);
        expect(withImpact).toContain("VRS impact");
        expect(withImpact).toContain("+42.3");
        expect(withImpact).toContain("+88.4");
        expect(withImpact).toContain("Only 6 runs");
    });

    it("renders the bracket's played results and likeliest matchups", () => {
        const event: EventOddsData = {
            slug: "test",
            name: "Test Cup",
            liquipedia: "Test/Cup",
            startDate: "2026-11-25",
            endDate: "2026-11-30",
            generatedAt: "",
            asOf: "2026-10-19",
            n: 10000,
            stages: [],
            placements: ["1", "2", "3-4"],
            prizes: null,
            playedMatches: 1,
            teams: [],
            bracket: [
                {
                    id: "po",
                    name: "Playoffs",
                    format: "single_elim",
                    slots: [
                        {
                            id: "r1-m1",
                            round: 1,
                            lane: "upper",
                            bestOf: 3,
                            reach: 1,
                            teams: [],
                            matchups: [],
                            results: [{ teams: ["Team Vitality", "MOUZ"], winner: 1 }],
                        },
                        {
                            id: "r2-m1",
                            round: 2,
                            lane: "upper",
                            bestOf: 5,
                            reach: 1,
                            teams: [
                                { team: "MOUZ", here: 1, win: 0.55 },
                                { team: "FURIA", here: 0.62, win: 0.3 },
                            ],
                            matchups: [{ teams: ["FURIA", "MOUZ"], p: 0.62 }],
                        },
                    ],
                },
            ],
        };
        const html = render("/events/test", "/events/:slug", <EventOdds />, [["sim", "event", "test"], event]);
        expect(html).toContain(">Bracket<");
        expect(html).toContain("Team Vitality");
        expect(html).toContain("FURIA v MOUZ");
        expect(html).toContain("62%");
        expect(html).toMatch(/Bo(<!-- -->)?5/);
    });

    it("renders Swiss stage with most likely destinations and status cards", () => {
        const event: EventOddsData = {
            slug: "test-swiss",
            name: "Test Swiss Major",
            liquipedia: "Test/Swiss",
            startDate: "2026-11-25",
            endDate: "2026-11-30",
            generatedAt: "",
            asOf: "2026-10-19",
            n: 1000,
            stages: [],
            placements: ["1", "2"],
            prizes: null,
            playedMatches: 0,
            teams: [],
            bracket: [
                {
                    id: "swiss",
                    name: "Swiss stage",
                    format: "swiss",
                    slots: [
                        {
                            id: "r1:0-0",
                            round: 1,
                            lane: "upper",
                            bestOf: 1,
                            reach: 1,
                            teams: [
                                { team: "Team Vitality", here: 1, win: 0.8 },
                                { team: "9z Team", here: 1, win: 0.2 },
                            ],
                            matchups: [],
                        },
                        {
                            id: "r2:1-0",
                            round: 2,
                            lane: "upper",
                            bestOf: 1,
                            reach: 1,
                            teams: [
                                { team: "Team Vitality", here: 0.8, win: 0.6 },
                                { team: "9z Team", here: 0.2, win: 0.05 },
                            ],
                            matchups: [],
                        },
                        {
                            id: "r2:0-1",
                            round: 2,
                            lane: "upper",
                            bestOf: 1,
                            reach: 1,
                            teams: [
                                { team: "9z Team", here: 0.8, win: 0.4 },
                                { team: "Team Vitality", here: 0.2, win: 0.15 },
                            ],
                            matchups: [],
                        },
                    ],
                },
            ],
        };
        const html = render("/events/test-swiss", "/events/:slug", <EventOdds />, [["sim", "event", "test-swiss"], event]);
        expect(html).toContain(">Bracket<");
        expect(html).toMatch(/Round (<!-- -->)?1/);
        expect(html).toMatch(/Round (<!-- -->)?2/);
        expect(html).toContain("0-0");
        expect(html).toContain("1-0");
        expect(html).toContain("0-1");
    });

    it("renders upper/lower brackets with candidates assigned to their likeliest slot", () => {
        const event: EventOddsData = {
            slug: "test-gsl",
            name: "Test GSL Event",
            liquipedia: "Test/GSL",
            startDate: "2026-11-25",
            endDate: "2026-11-30",
            generatedAt: "",
            asOf: "2026-10-19",
            n: 1000,
            stages: [],
            placements: ["1", "2"],
            prizes: null,
            playedMatches: 0,
            teams: [],
            bracket: [
                {
                    id: "g1",
                    name: "Group A",
                    format: "bracket",
                    slots: [
                        {
                            id: "u1",
                            round: 1,
                            lane: "upper",
                            bestOf: 3,
                            reach: 1,
                            teams: [
                                { team: "HEROIC", here: 1, win: 0.65 },
                                { team: "B8", here: 1, win: 0.35 },
                            ],
                            matchups: [{ teams: ["HEROIC", "B8"], p: 1 }],
                        },
                        {
                            id: "u5",
                            round: 2,
                            lane: "upper",
                            bestOf: 3,
                            reach: 1,
                            teams: [
                                { team: "HEROIC", here: 0.65, win: 0.38 },
                                { team: "B8", here: 0.35, win: 0.16 },
                            ],
                            matchups: [],
                        },
                        {
                            id: "l1",
                            round: 2,
                            lane: "lower",
                            bestOf: 3,
                            reach: 1,
                            teams: [
                                { team: "B8", here: 0.65, win: 0.31 },
                                { team: "HEROIC", here: 0.35, win: 0.22 },
                            ],
                            matchups: [],
                        },
                        {
                            id: "l2",
                            round: 2,
                            lane: "lower",
                            bestOf: 3,
                            reach: 1,
                            teams: [
                                { team: "B8", here: 0.1, win: 0.05 },
                            ],
                            matchups: [],
                        },
                    ],
                },
            ],
        };
        const html = render("/events/test-gsl", "/events/:slug", <EventOdds />, [["sim", "event", "test-gsl"], event]);
        expect(html).toContain("Upper bracket");
        expect(html).toContain("Lower bracket");
        expect(html).toContain("HEROIC");
        expect(html).toContain("B8");
    });

    it("renders invite odds with the announced-events caveat and unverified slots", () => {
        const invites: InviteOdds = {
            slug: "ba",
            name: "FiRe Major Buenos Aires 2027",
            liquipedia: "FiRe/2027/Buenos_Aires",
            snapshotDate: "2027-04-05",
            snapshotEstimated: true,
            generatedAt: "",
            asOf: "2026-10-19",
            n: 1000,
            events: [
                { slug: "y", name: "Big LAN", liquipedia: "Y", included: true },
                { slug: "x", name: "Small LAN", liquipedia: "X", included: false, reason: "No prize distribution on Liquipedia yet" },
            ],
            slots: {
                stage3: { Europe: 6, Americas: 1.5, Asia: 0.5 },
                stage2: { Europe: 5, Americas: 2, Asia: 1 },
                stage1: { Europe: 6, Americas: 6, Asia: 4 },
                source: "Cologne 2026",
                verified: false,
            },
            rosters: [
                {
                    rosterKey: "a",
                    teamName: "Vitality",
                    region: "Europe",
                    players: ["ZywOo"],
                    stage3: 0.9,
                    stage2: 0.1,
                    stage1: 0,
                    miss: 0,
                    rank: { p10: 1, p50: 1, p90: 3 },
                    intact: false,
                    regionLocked: true,
                },
            ],
        };
        const index = [
            { slug: "sg", name: "PGL Major Singapore 2026", snapshotDate: "2026-11-02" },
            { slug: "ba", name: invites.name, snapshotDate: invites.snapshotDate },
        ];
        const html = render(
            "/major/ba",
            "/major/:slug",
            <Major />,
            [["sim", "events"], []],
            [["sim", "invites"], index],
            [["sim", "invites", "ba"], invites]
        );
        expect(html).toContain("PGL Major Singapore 2026");
        expect(html).toContain("Announced events only");
        expect(html).toContain("not yet checked against");
        expect(html).toContain("No prize distribution on Liquipedia yet");
        expect(html).toContain("not intact");
        expect(html).toContain("region locked");
        expect(html).toContain("90%");
    });

    it("hides invite odds when no event is left to simulate", () => {
        const invites: InviteOdds = {
            slug: "ba",
            name: "FiRe Major Buenos Aires 2027",
            liquipedia: "",
            snapshotDate: "2027-04-05",
            snapshotEstimated: true,
            generatedAt: "",
            asOf: "2026-12-20",
            n: 5000,
            events: [{ slug: "l", name: "PGL Łódź 2027", liquipedia: "PGL/2027/Łódź", included: false, reason: "Swiss stage: no teams announced yet" }],
            slots: {
                stage3: { Europe: 7, Americas: 1, Asia: 0 },
                stage2: { Europe: 7, Americas: 1, Asia: 0 },
                stage1: { Europe: 6, Americas: 6, Asia: 4 },
                source: "rulebook",
                verified: true,
            },
            rosters: [
                {
                    rosterKey: "a",
                    teamName: "Team Vitality",
                    region: "Europe",
                    players: ["apEX"],
                    stage3: 1,
                    stage2: 0,
                    stage1: 0,
                    miss: 0,
                    rank: { p10: 1, p50: 1, p90: 1 },
                    intact: true,
                },
            ],
        };
        const html = render(
            "/major/ba",
            "/major/:slug",
            <Major />,
            [["sim", "events"], []],
            [["sim", "invites"], [{ slug: "ba", name: invites.name, snapshotDate: invites.snapshotDate }]],
            [["sim", "invites", "ba"], invites]
        );
        expect(html).toContain("No odds yet");
        expect(html).toContain("Swiss stage: no teams announced yet");
        expect(html).toContain("Team Vitality");
        expect(html).not.toContain("100%");
    });

    it("filters event odds teams by search query", () => {
        const event: EventOddsData = {
            slug: "test",
            name: "Test Major",
            liquipedia: "Test/Major",
            startDate: "2026-11-25",
            endDate: "2026-12-13",
            generatedAt: "",
            asOf: "2026-10-19",
            n: 10000,
            stages: [{ id: "po", name: "Playoffs" }],
            placements: ["1", "2"],
            prizes: null,
            playedMatches: 0,
            teams: [
                { team: "Team Vitality", rating: 1900, reach: { po: 0.8 }, placements: { "1": 0.5, "2": 0.5 } },
                { team: "FaZe Clan", rating: 1850, reach: { po: 0.6 }, placements: { "1": 0.3, "2": 0.3 } },
            ],
        };
        const vitHtml = render("/events/test?q=vitality", "/events/:slug", <EventOdds />, [["sim", "event", "test"], event]);
        expect(vitHtml).toContain("Team Vitality");
        expect(vitHtml).not.toContain("FaZe Clan");
        expect(vitHtml).toContain("1 of 2 teams");

        const emptyHtml = render("/events/test?q=nonexistent", "/events/:slug", <EventOdds />, [["sim", "event", "test"], event]);
        expect(emptyHtml).toContain("No teams match “nonexistent”");
        expect(emptyHtml).toContain("0 of 2 teams");
    });

    it("renders the Major simulator once the field is set", () => {
        const event = JSON.parse(
            fs.readFileSync(path.resolve(process.cwd(), "public/data/sim/events/pgl-major-singapore-2026.json"), "utf8")
        ) as EventOddsData;
        if (!event.pickem) return;
        const entry = { slug: event.slug, name: event.name, startDate: event.startDate, endDate: "2999-01-01", major: true };
        const html = render(
            "/major",
            "/major",
            <Major />,
            [["sim", "events"], [entry]],
            [["sim", "invites"], []],
            [["sim", "event", event.slug], event]
        );
        expect(html).toContain("Major simulator");
        expect(html).toContain("Round 5");
        expect(html).toContain("Final results");
        expect(html).toContain("Your Pick&#x27;em");
        expect(html).toContain("Model Pick&#x27;em");
        expect(html).toContain(event.pickem.stages[0].seeds[0]);

        const playoffs = render(
            "/major?stage=playoffs",
            "/major",
            <Major />,
            [["sim", "events"], [entry]],
            [["sim", "invites"], []],
            [["sim", "event", event.slug], event]
        );
        expect(playoffs).toContain("Quarterfinals");
        expect(playoffs).toContain("Champion");
    });

    it("renders past Majors with the model comparison and Elo's stage forecast", () => {
        const history: MajorHistoryData = {
            generatedAt: "2026-11-20T00:00:00Z",
            n: 10000,
            tuningYear: "2025",
            external: { name: "Luz's Major Supercomputer" },
            models: [
                { model: "Coin", stages: 1, logLoss: 1.26, advanceLogLoss: 0.69, advanceBrier: 0.25, pickem: null },
                { model: "Elo", stages: 1, logLoss: 1.13, advanceLogLoss: 0.6, advanceBrier: 0.2, pickem: { stages: 1, meanCorrect: 6, coins: 1 } },
                { model: "Supercomputer", stages: 1, logLoss: null, advanceLogLoss: 0.61, advanceBrier: 0.21, pickem: { stages: 1, meanCorrect: 5, coins: 1 } },
            ],
            diffs: [{ a: "Elo", b: "Coin", metric: "stage", diff: -0.13, lo: -0.2, hi: -0.05, stages: 1 }],
            majors: [
                {
                    slug: "cologne",
                    name: "IEM Cologne Major 2026",
                    liquipedia: "Intel_Extreme_Masters/2026/Cologne",
                    startDate: "2026-06-02",
                    endDate: "2026-06-21",
                    champion: "Team Falcons",
                    inSample: false,
                    stages: [
                        {
                            id: "stage1",
                            name: "Stage 1",
                            swiss: true,
                            startDate: "2026-06-02",
                            scores: [
                                { model: "Elo", logLoss: 1.13, advanceLogLoss: 0.6, pChampion: 0.08, championRank: 4, pickem: 6 },
                                { model: "Supercomputer", logLoss: null, advanceLogLoss: 0.61, pChampion: null, championRank: null, pickem: 5 },
                            ],
                            outcomes: ["3-0", "3-X", "0-3", "out"],
                            picks: { threeZero: ["Team Falcons"], advance: [], zeroThree: ["Lynn Vision Gaming"] },
                            teams: [
                                { team: "Team Falcons", outcome: "3-0", p: { "3-0": 0.4, "3-X": 0.4, "0-3": 0.02, out: 0.18 }, advance: 0.8, advanced: true },
                                { team: "Lynn Vision Gaming", outcome: "3-X", p: { "3-0": 0.02, "3-X": 0.2, "0-3": 0.4, out: 0.38 }, advance: 0.22, advanced: true },
                            ],
                        },
                    ],
                },
            ],
        };
        const html = render("/major/history", "/major/history", <MajorHistory />, [["sim", "past-majors"], history]);
        expect(html).toContain("Model comparison");
        expect(html).toContain("Luz&#x27;s Major Supercomputer");
        expect(html).toContain("0.610 adv.");
        expect(html).toContain("6/10 Pick&#x27;em");
        expect(html).toContain("Elo&#x27;s Stage 1 forecast");
        expect(html).toContain("3-0 pick");
        expect(html).toContain("Team Falcons 8% to win");
    });

    it("filters major invite rosters by search query", () => {
        const invites: InviteOdds = {
            slug: "ba",
            name: "FiRe Major Buenos Aires 2027",
            liquipedia: "FiRe/2027/Buenos_Aires",
            snapshotDate: "2027-04-05",
            snapshotEstimated: true,
            generatedAt: "",
            asOf: "2026-10-19",
            n: 1000,
            events: [{ slug: "y", name: "Big LAN", liquipedia: "Y", included: true }],
            slots: {
                stage3: { Europe: 6, Americas: 1.5, Asia: 0.5 },
                stage2: { Europe: 5, Americas: 2, Asia: 1 },
                stage1: { Europe: 6, Americas: 6, Asia: 4 },
                source: "Cologne 2026",
                verified: false,
            },
            rosters: [
                {
                    rosterKey: "a",
                    teamName: "Vitality",
                    region: "Europe",
                    players: ["ZywOo"],
                    stage3: 0.9,
                    stage2: 0.1,
                    stage1: 0,
                    miss: 0,
                    rank: { p10: 1, p50: 1, p90: 3 },
                    intact: true,
                },
                {
                    rosterKey: "b",
                    teamName: "FaZe Clan",
                    region: "Europe",
                    players: ["karrigan"],
                    stage3: 0.8,
                    stage2: 0.2,
                    stage1: 0,
                    miss: 0,
                    rank: { p10: 2, p50: 2, p90: 4 },
                    intact: true,
                },
            ],
        };
        const index = [{ slug: "ba", name: invites.name, snapshotDate: invites.snapshotDate }];

        const vitHtml = render(
            "/major/ba?q=ZywOo",
            "/major/:slug",
            <Major />,
            [["sim", "events"], []],
            [["sim", "invites"], index],
            [["sim", "invites", "ba"], invites]
        );
        expect(vitHtml).toContain("Vitality");
        expect(vitHtml).not.toContain("FaZe Clan");
        expect(vitHtml).toContain("1 of 2 rosters");

        const emptyHtml = render(
            "/major/ba?q=nonexistent",
            "/major/:slug",
            <Major />,
            [["sim", "events"], []],
            [["sim", "invites"], index],
            [["sim", "invites", "ba"], invites]
        );
        expect(emptyHtml).toContain("No rosters match “nonexistent”");
        expect(emptyHtml).toContain("0 of 2 rosters");
    });

    const seasonIndex: SeasonIndex = {
        generatedAt: "",
        asOf: "2026-11-12",
        target: { slug: "ba", name: "FiRe Major Buenos Aires 2027", date: "2027-04-05", estimated: true },
        n: 300,
        seed: 1,
        checkpoints: ["2026-12-07", "2027-04-05"],
        inexactReruns: 0,
        volume: { low: 6, average: 6, high: 7, horizonDays: 144, teamsCounted: 40 },
        unmatchedRosters: [],
        events: [
            {
                slug: "lodz",
                name: "PGL Łódź 2027",
                liquipedia: "PGL/2027/Łódź",
                startDate: "2027-03-18",
                endDate: "2027-03-28",
                location: { region: "Europe", country: "pl" },
                tier: 1,
                prizePool: 1000000,
                prizeSource: "table",
                generic: false,
                kind: "lan",
                assumed: ["field"],
                simulated: true,
                shortRuns: 0,
                field: [
                    { team: "MOUZ", attend: 1, source: "vrs", win: 0.3 },
                    { team: "HEROIC", attend: 0.4, source: "qualifier", win: 0.02 },
                ],
            },
            {
                slug: "iem-us",
                name: "IEM United States 2027",
                liquipedia: "Intel_Extreme_Masters/2027/United_States",
                startDate: "2027-04-05",
                endDate: "2027-04-11",
                location: { region: "Americas", country: "us" },
                tier: 1,
                prizePool: 1000000,
                prizeSource: "estimate",
                generic: true,
                kind: "lan",
                assumed: ["format", "prizes"],
                simulated: false,
                reason: "field unknown: 16 of 16 slots have no invite rule",
                shortRuns: 0,
                field: [],
            },
            {
                slug: "cct-europe-series-17",
                name: "CCT Europe 2026 Series #17",
                liquipedia: "CCT/2026/Europe/Series_17",
                startDate: "2026-12-25",
                endDate: "2027-01-04",
                location: { region: "Europe", country: "" },
                tier: 3,
                prizePool: 25000,
                prizeSource: "estimate",
                generic: true,
                kind: "online",
                projection: { editions: 16, gapDays: 15, lastPage: "CCT/2026/Europe/Series_16", lastStart: "2026-12-01", chance: 0.58 },
                assumed: ["format", "prizes", "field", "dates"],
                simulated: true,
                shortRuns: 0,
                field: [{ team: "Sashi", attend: 0.3, source: "open", win: 0.05 }],
                fedBy: [{ slug: "cct-play-in", name: "CCT Series #17 Play-In", slots: 1 }],
            },
        ],
    };
    const seasonStandings: SeasonStandings = {
        generatedAt: "",
        asOf: "2026-11-12",
        todayDate: "2026-11-17",
        n: 300,
        checkpoints: ["2026-12-07", "2027-04-05"],
        rosters: [
            {
                rosterKey: "mouz",
                teamName: "MOUZ",
                region: "Europe",
                players: ["torzsi"],
                today: { points: 1988.9, globalRank: 1, regionalRank: 1 },
                checkpoints: [
                    { points: { p10: 1900, p50: 1960, p90: 2000 }, globalRank: { p10: 1, p50: 1, p90: 3 }, regionalRank: { p10: 1, p50: 1, p90: 3 }, ranked: 1 },
                    { points: { p10: 1850, p50: 1940, p90: 1990 }, globalRank: { p10: 1, p50: 2, p90: 5 }, regionalRank: { p10: 1, p50: 2, p90: 4 }, ranked: 1 },
                ],
            },
            {
                rosterKey: "furia",
                teamName: "FURIA",
                region: "Americas",
                players: ["yuurih"],
                today: null,
                checkpoints: [
                    { points: { p10: 1800, p50: 1880, p90: 1900 }, globalRank: { p10: 2, p50: 3, p90: 6 }, regionalRank: { p10: 1, p50: 1, p90: 1 }, ranked: 1 },
                    { points: { p10: 1700, p50: 1800, p90: 1900 }, globalRank: { p10: 3, p50: 6, p90: null }, regionalRank: { p10: 1, p50: 1, p90: 2 }, ranked: 0.95 },
                ],
            },
        ],
    };

    const eventList = (path: string, index: SeasonIndex = { ...seasonIndex, fields: seasonIndex.events.map((e) => e.slug) }) => {
        vi.useFakeTimers({ now: new Date(`${seasonIndex.asOf}T12:00:00Z`), toFake: ["Date"] });
        try {
            return render(path, "/events", <EventList />, [["sim", "events"], []], [["sim", "season", "index"], index]);
        } finally {
            vi.useRealTimers();
        }
    };

    it("lists upcoming events with one status chip each and the favourites", () => {
        const html = eventList("/events");
        expect(html).toContain("PGL Łódź 2027");
        expect(html).toContain("March 2027");
        expect(html).toContain(">estimated<");
        expect(html).toContain(">not simulated<");
        expect(html).not.toMatch(/assumed (<!-- -->)?field/);
        expect(html).toContain("LAN · Tier 1 · Europe · $1,000,000");
        expect(html).toMatch(/aria-label="MOUZ"[^>]*href="\/teams\/MOUZ"/);
        expect(html).toMatch(/aria-label="HEROIC"[^>]*opacity-50/);
        expect(html).not.toMatch(/aria-label="MOUZ"[^>]*opacity-50/);
        expect(html).not.toContain("CCT Europe 2026 Series #17");
    });

    it("shows ten teams per event and links the rest to the event page", () => {
        const field = Array.from({ length: 12 }, (_, i) => ({ team: `Team ${i}`, attend: 1, source: "vrs" as const, win: (12 - i) / 100 }));
        const html = eventList("/events", { ...seasonIndex, events: [{ ...seasonIndex.events[0], field }], fields: ["lodz"] }).replaceAll("<!-- -->", "");
        expect(html).toContain('aria-label="Team 9"');
        expect(html).not.toContain('aria-label="Team 10"');
        expect(html).toMatch(/aria-label="2 more teams at PGL Łódź 2027"[^>]*href="\/events\/lodz"/);
    });

    it("sends old calendar links to the events page and leaves the rest alone", () => {
        const moved = (query: string) => movedToEvents(new URLSearchParams(query));
        expect(moved("view=events")).toBe("/events");
        expect(moved("view=calendar&kind=projected")).toBe("/events?show=projected");
        expect(moved("kind=lan")).toBe("/events?show=lan");
        expect(moved("kind=all&tier=3")).toBe("/events?show=all");
        expect(moved("kind=bogus")).toBe("/events");
        for (const kept of ["", "view=teams&team=MOUZ", "view=plan", "view=schedules", "view=projections", "view=standings"]) expect(moved(kept)).toBeNull();
    });

    it("shows projected editions under the Projected filter, with their chance and a link to the last edition", () => {
        const html = eventList("/events?show=projected");
        expect(html).toContain("CCT Europe 2026 Series #17");
        expect(html).toMatch(/projected (<!-- -->)?58%/);
        expect(html).toContain("Europe%2FSeries_16");
        expect(html).not.toContain("Series_17");
        expect(html).not.toContain("PGL Łódź 2027");
    });

    it("renders season projections at the target checkpoint, filtered by region", () => {
        const html = render(
            "/vrs-sim?view=projections&region=Americas",
            "/vrs-sim",
            <VrsSim />,
            [["sim", "season", "index"], seasonIndex],
            [["sim", "season", "standings"], seasonStandings]
        );
        expect(html).toContain(">Americas</h2>");
        expect(html).toContain('value="2027-04-05" selected');
        expect(html).toContain("FURIA");
        expect(html).not.toContain("torzsi");
        expect(html).toContain("95%");
    });

    it("sorts season projections by column, keeping rosters without a value last", () => {
        const order = (params: string) => {
            const html = render(
                `/vrs-sim?view=standings${params}`,
                "/vrs-sim",
                <VrsSim />,
                [["sim", "season", "index"], seasonIndex],
                [["sim", "season", "standings"], seasonStandings]
            );
            return html.indexOf("yuurih") < html.indexOf("torzsi") ? ["FURIA", "MOUZ"] : ["MOUZ", "FURIA"];
        };
        expect(order("")).toEqual(["MOUZ", "FURIA"]);
        expect(order("&rev=1")).toEqual(["FURIA", "MOUZ"]);
        expect(order("&sort=team")).toEqual(["FURIA", "MOUZ"]);
        expect(order("&sort=change")).toEqual(["MOUZ", "FURIA"]);
        expect(order("&sort=change&rev=1")).toEqual(["MOUZ", "FURIA"]);
    });

    it("renders one route per team: the borderline default, other goals and LAN counts, and a custom schedule", () => {
        const summary = (mean: number, invite: number | null) => ({ mean, p10: mean - 100, p90: mean + 100, invite });
        const schedule: SeasonTeamSchedule = {
            generatedAt: "",
            team: "MOUZ",
            teamName: "MOUZ",
            rosterKey: "mouz",
            region: "Europe",
            asOf: "2026-11-12",
            target: seasonIndex.target,
            n: 300,
            rescoreN: 50,
            volume: seasonIndex.volume,
            committed: [],
            candidates: [
                { slug: "lodz", name: "PGL Łódź 2027", startDate: "2027-03-18", endDate: "2027-03-28", region: "Europe", announced: true, reach: 1, attend: 1, generic: false, assumedInvite: false },
                { slug: "iem-us", name: "IEM United States 2027", startDate: "2027-04-05", endDate: "2027-04-11", region: "Americas", announced: false, reach: 0.4, attend: 0.3, generic: false, assumedInvite: false },
                { slug: "cup-9", name: "Cup 9", startDate: "2027-04-08", endDate: "2027-04-12", region: "Europe", announced: false, reach: 0.5, attend: 0.1, generic: true, projected: 0.6, assumedInvite: true },
            ],
            requiresQualifying: [
                { slug: "q", name: "Qualifier Cup", startDate: "2027-02-01", endDate: "2027-02-05", reach: 0.2 },
                {
                    slug: "epl",
                    name: "ESL Pro League Season 25",
                    startDate: "2027-03-06",
                    endDate: "2027-03-14",
                    reach: 0.9,
                    via: [{ slug: "ecl-eu", name: "ECL S52 Europe" }],
                    qualified: 0.18,
                },
            ],
            habit: { low: 1, average: 1, high: 2 },
            rules: summary(1900, 1),
            expected: summary(1900, 0.5),
            recommended: [],
            subsets: [
                [0, 1800, 1700, 1900, 0.5],
                [1, 1850, 1750, 1950, 0.55],
                [2, 1941, 1841, 2041, 0.6],
                [4, 1820, 1720, 1920, 0.52],
                [3, 1990, 1890, 2090, 0.66],
                [5, 1870, 1770, 1970, 0.57],
            ],
        };
        const page = (params: string, file: SeasonTeamSchedule = schedule) =>
            render(
                `/vrs-sim?view=teams&team=MOUZ${params}`,
                "/vrs-sim",
                <VrsSim />,
                [["sim", "season", "index"], { ...seasonIndex, schedules: [{ team: "MOUZ", teamName: "MOUZ", rosterKey: "mouz", region: "Europe", file: "MOUZ.json" }] }],
                [["sim", "season", "team", "MOUZ.json"], file]
            ).replaceAll("<!-- -->", "");

        const moved = page("");
        expect(moved).toContain("Optimal route");
        expect(moved).toContain("2 LANs instead of the usual 1: +6 Major odds");
        expect(moved).toContain("66%");
        expect(moved).toContain("+16 vs expected");
        expect(moved).toContain("+90 vs expected");
        expect(moved).toContain("range 1890–2090");
        expect(moved).toContain('aria-label="Remove PGL Łódź 2027"');
        expect(moved).toContain('aria-label="Swap in Cup 9"');
        expect(moved).toContain("clashes with IEM United States 2027");
        expect(moved).toContain("ESL Pro League Season 25");
        expect(moved).toContain("via ECL S52 Europe");
        expect(moved).toContain(">18%</td>");
        expect(moved).toContain("Qualifier Cup");
        expect(moved).toContain("projected 60%");
        expect(moved).toContain("assumed invite");

        const oneLan = page("&lans=1");
        expect(oneLan).not.toContain("instead of the usual");
        expect(oneLan).toContain('aria-label="Remove IEM United States 2027"');
        expect(oneLan).toContain('aria-label="Add PGL Łódź 2027"');

        expect(page("&goal=points")).toContain("Most points");
        const expected = page("&goal=expected");
        expect(expected).toContain("Expected route");
        expect(expected).toContain('aria-label="Remove PGL Łódź 2027"');

        const custom = page("&picks=gone,lodz");
        expect(custom).toContain("Custom schedule");
        expect(custom).toContain("Reset");
        expect(custom).toContain('aria-label="Remove PGL Łódź 2027"');
        expect(custom).toContain('aria-label="Add IEM United States 2027"');

        const why: EventWhy = {
            n: 120,
            points: 64.2,
            parts: [20, 5, 10, 15, 14],
            place: [
                ["1", 0.1, 150],
                ["3-4", 0.5, 70],
                ["5-8", 0.4, 30],
            ],
            prize: 42000,
        };
        const major = page("", {
            ...schedule,
            candidates: schedule.candidates.map((c) => (c.slug === "lodz" ? { ...c, required: true } : c.slug === "iem-us" ? { ...c, why } : c)),
            subsets: schedule.subsets.filter((s) => s[0] & 1),
        });
        expect(major).toContain("always attends");
        expect(major).not.toContain('aria-label="Remove PGL Łódź 2027"');
        expect(major).toContain(">3-4</td>");
        expect(major).toContain("Points by source (+64 in all)");
        expect(major).toContain("LAN wins");
        expect(major).toContain("Expected prize $42,000");
        expect(major).not.toContain("to the club");
        expect(major).not.toContain("Est. travel");

        const split = page("", {
            ...schedule,
            candidates: schedule.candidates.map((c) => (c.slug === "iem-us" ? { ...c, why: { ...why, clubShare: 27500 } } : c)),
        });
        expect(split).toContain("Expected prize $42,000, $27,500 of it to the club");

        const viaQualifier = page("&picks=lodz,iem-us", {
            ...schedule,
            tripWeight: -1.4,
            candidates: schedule.candidates.map((c) =>
                c.slug === "lodz"
                    ? {
                          ...c,
                          announced: false,
                          viaQualifier: true as const,
                          qualify: { entered: 0.8, qualified: 0.5, feeders: [{ slug: "lodz-eu", name: "Łódź Europe Qualifier", startDate: "2027-01-09", endDate: "2027-01-12" }] },
                          trip: 10000,
                          why: { ...why, place: [["1", 0.1, 150], ["5-8", 0.3, 30], ["DNQ", 0.6, 2]] },
                      }
                    : { ...c, trip: c.slug === "iem-us" ? 21000 : null }
            ),
        });
        expect(viaQualifier).toContain("40% to qualify");
        expect(viaQualifier).toMatch(/>5-8<span[^>]*>if it qualifies/);
        expect(viaQualifier).toContain("Only through Łódź Europe Qualifier (Jan 9–Jan 12): can enter in 80% of");
        expect(viaQualifier).toContain("no qual.");
        expect(viaQualifier).toContain("$10k");
        expect(viaQualifier).toContain("Est. travel");
        expect(viaQualifier).toContain(">$25k<");
    });

    const fieldFile: SeasonEventFile = {
        generatedAt: "",
        asOf: "2026-11-19",
        target: seasonIndex.target,
        n: 300,
        event: { ...seasonIndex.events[2], slug: "cup-9", name: "Cup 9", kind: "lan", startDate: "2027-01-10", endDate: "2027-01-12" },
        teams: 8,
        announced: 2,
        field: [
            { team: "MOUZ", attend: 0.9, source: "announced", win: 0.4, finish: "1" },
            { team: "Sashi", attend: 0.3, source: "open", win: 0.02, finish: "5-8" },
        ],
        optimal: [
            { team: "HEROIC", teamName: "HEROIC", region: "Europe", attend: 0.2, reach: 0.7, route: false, pointsRoute: true, dropped: false, points: 55.5, invite: 0.08, finish: "3-4" },
            { team: "MOUZ", teamName: "MOUZ", region: "Europe", attend: 0.9, reach: 1, route: false, pointsRoute: false, dropped: true, points: 3, invite: 0, finish: "1" },
            { team: "BIG", teamName: "BIG", region: "Europe", attend: 0.3, reach: 0, qualifies: 0.37, route: true, pointsRoute: true, dropped: false, points: 12, invite: 0.02, finish: "5-8" },
        ],
        demand: 1,
    };

    it("renders an unsimulated event's announced teams and why it isn't simulated", () => {
        const stub: SeasonEventFile = {
            ...fieldFile,
            event: { ...fieldFile.event, simulated: false, reason: "starts after the target snapshot" },
            field: [{ team: "MOUZ", attend: 1, source: "announced", win: null, finish: null }],
            optimal: [],
            demand: 0,
        };
        const html = render("/events/cup-9", "/events/:slug", <EventOdds />, [["sim", "event", "cup-9"], null], [["sim", "season", "field", "cup-9"], stub]).replaceAll(
            "<!-- -->",
            ""
        );
        expect(html).toContain("Announced teams");
        expect(html).toContain('/teams/MOUZ"');
        expect(html).not.toContain("Likely field");
    });

    it("renders an upcoming season event without a bracket: likely field and who should go", () => {
        const planEvents: PlanEvents = { generatedAt: "", events: { "cup-9": [{ team: "100 Thieves", teamName: "100 Thieves", region: "Europe", route: "inviteOrQualify", worth: 0.031 }] } };
        const html = render(
            "/events/cup-9",
            "/events/:slug",
            <EventOdds />,
            [["sim", "event", "cup-9"], null],
            [["sim", "season", "field", "cup-9"], fieldFile],
            [["sim", "plan", "events"], planEvents]
        ).replaceAll("<!-- -->", "");
        expect(html).toContain("Cup 9");
        expect(html).toContain("Likely field");
        expect(html).toContain("Who should go");
        expect(html).toContain("On a best route, but usually elsewhere");
        expect(html).toContain("+56 pts");
        expect(html).toContain("Usually there, but not on the best route for Major odds");
        expect(html).toContain("announced, not on route");
        expect(html.split("On a best route through its qualifier")).toHaveLength(2);
        expect(html.split("On a best route through its qualifier")[0]).not.toContain("/teams/BIG");
        expect(html.split("On a best route through its qualifier")[1]).toContain("37%");
        expect(html).toContain("invite or qualifier");
        expect(html).toContain("worth +3.1 invite");
        expect(html).toContain("Last edition on Liquipedia");
        expect(html).toContain("Liquipedia");

        const listAt = (path: string) =>
            render(
                path,
                "/events",
                <EventList />,
                [["sim", "events"], [{ slug: "past-masters", name: "Past Masters", startDate: "2026-01-05", endDate: "2026-01-12", lan: true }]],
                [["sim", "season", "index"], { ...seasonIndex, events: [...seasonIndex.events, { ...(fieldFile.event as SeasonIndex["events"][number]), endDate: "2999-01-01" }], fields: ["cup-9"] }]
            );
        const all = listAt("/events?show=all");
        expect(all).toContain('/events/cup-9"');
        expect(all).not.toContain('/events/lodz"');
        expect(all).not.toContain('/events/past-masters"');
        expect(listAt("/events")).not.toContain('/events/cup-9"');
        expect(listAt("/events?show=lan")).toContain('/events/cup-9"');
        expect(listAt("/events?q=cup")).not.toContain('/events/cup-9"');
        expect(listAt("/events?show=all&q=cup")).toContain('/events/cup-9"');
        const past = listAt("/events?view=past");
        expect(past).toContain('/events/past-masters"');
        expect(past).not.toContain('/events/cup-9"');
    });

    it("renders the default route of every published team", () => {
        const dir = path.resolve(__dirname, "../../public/data/sim/season");
        const read = (file: string) => (fs.existsSync(path.join(dir, file)) ? JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8")) : undefined);
        const season: SeasonIndex | undefined = read("index.json");
        for (const entry of season?.schedules ?? []) {
            const html = render(
                `/vrs-sim?view=teams&team=${entry.team.replace(/ /g, "_")}`,
                "/vrs-sim",
                <VrsSim />,
                [["sim", "season", "index"], season],
                [["sim", "season", "team", entry.file], read(`teams/${entry.file}`)]
            );
            expect(html).toMatch(/Optimal route|No schedules for/);
        }
    });

    it("says when the simulation has no team schedules", () => {
        const html = render("/vrs-sim?view=teams", "/vrs-sim", <VrsSim />, [["sim", "season", "index"], seasonIndex]);
        expect(html).toContain("No team schedules in this simulation.");
    });
});
