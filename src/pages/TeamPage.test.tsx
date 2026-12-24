import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TeamPage } from "./TeamPage.tsx";
import { eloData, tactics, teamDuels, teamStats, warPlayers } from "../test/teamFixtures.ts";
import { teamPath } from "../utils/teams.ts";
import type { EloRankings } from "../elo/types.ts";
import type { EventOdds, InviteOdds } from "../sim/types.ts";
import type { TacticsData, TeamDuelsData, TeamStatsData } from "../war/types.ts";

const event: EventOdds = {
    slug: "iem-test-2026",
    name: "IEM Test 2026",
    liquipedia: "IEM/Test",
    startDate: "2026-12-01",
    endDate: "2026-12-07",
    generatedAt: "2026-11-14T00:00:00Z",
    asOf: "2026-11-13",
    n: 10000,
    stages: [{ id: "playoffs", name: "Playoffs" }],
    placements: ["1", "2", "3-4"],
    prizes: null,
    playedMatches: 0,
    teams: [{ team: "Team Vitality", rating: 1950, reach: { playoffs: 0.81 }, placements: { "1": 0.34, "2": 0.2, "3-4": 0.27 } }],
};

const invite: InviteOdds = {
    slug: "test-major-2027",
    name: "Test Major 2027",
    liquipedia: "Test/Major",
    snapshotDate: "2027-04-05",
    snapshotEstimated: true,
    generatedAt: "2026-11-14T00:00:00Z",
    asOf: "2026-11-13",
    n: 10000,
    events: [{ slug: "y", name: "Big LAN", liquipedia: "Y", included: true }],
    slots: {
        stage3: { Europe: 8, Americas: 4, Asia: 4 },
        stage2: { Europe: 8, Americas: 4, Asia: 4 },
        stage1: { Europe: 8, Americas: 4, Asia: 4 },
        source: "test",
        verified: false,
    },
    rosters: [
        {
            rosterKey: "apex,zywoo",
            teamName: "Vitality",
            region: "Europe",
            players: ["ZywOo", "apEX"],
            stage3: 0.92,
            stage2: 0.08,
            stage1: 0,
            miss: 0,
            rank: { p10: 1, p50: 1, p90: 2 },
            intact: true,
        },
    ],
};

const render = (url: string) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["elo", "latest"], eloData);
    queryClient.setQueryData(["war", "team-duels"], teamDuels);
    queryClient.setQueryData(["war", "team-stats"], teamStats);
    queryClient.setQueryData(["war", "tactics"], tactics);
    queryClient.setQueryData(["war", "players"], warPlayers);
    queryClient.setQueryData(["sim", "events"], [{ slug: event.slug, name: event.name, startDate: event.startDate, endDate: event.endDate }]);
    queryClient.setQueryData(["sim", "event", event.slug], event);
    queryClient.setQueryData(["sim", "invites"], [{ slug: invite.slug, name: invite.name, snapshotDate: invite.snapshotDate }]);
    queryClient.setQueryData(["sim", "invites", invite.slug], invite);
    queryClient.setQueryData(["sim", "season", "index"], {
        schedules: [{ team: "Team Vitality", teamName: "Team Vitality", rosterKey: "", region: "Europe", file: "Team_Vitality.json" }],
    });
    return renderToString(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={[url]}>
                <Routes>
                    <Route path="/teams/:team" element={<TeamPage />} />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>
    );
};

describe("TeamPage", () => {
    beforeAll(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-11-14T12:00:00Z"));
    });
    afterAll(() => {
        vi.useRealTimers();
    });

    it("gathers rosters, event and invite odds, stints and players for one team", () => {
        const html = render("/teams/Team_Vitality");
        expect(html).toContain("Team Vitality");
        expect(html).toContain("1950");
        expect(html).toContain("#1 overall");
        expect(html).toContain("2000 pts");
        expect(html).toContain("ZywOo");
        expect(html).toContain("+12");
        expect(html).toContain("IEM Test 2026");
        expect(html).toContain("81%");
        expect(html).toContain("34%");
        expect(html).toContain("Test Major 2027");
        expect(html).toContain("92%");
        expect(html).toContain("https://liquipedia.net/counterstrike/Team_Vitality");
        expect(html).toContain('href="/vrs-sim?view=teams&amp;team=Team_Vitality"');
        expect(html).not.toContain("RW over econ");

        const stats = render("/teams/Team_Vitality?tab=stats");
        expect(stats).toContain("RW over econ");
        expect(stats).toContain("+7.19");
        expect(stats).toContain("Post-plant T");
        expect(stats).toContain("+6.60");
        expect(stats).not.toContain("IEM Test 2026");

        const players = render("/teams/Team_Vitality?tab=players");
        expect(players).toContain("+2.15");
        expect(players).toContain("IGL");
        expect(players).not.toContain("FURIA");
        expect(players).not.toContain("donk");
    });

    it("omits sections the team has no data for", () => {
        const html = render("/teams/Team_Spirit?tab=stats");
        expect(html).not.toContain("Season route");
        expect(html).toContain("Execution");
        expect(html).not.toContain("RW over econ");
        expect(html).not.toContain("IEM Test 2026");
        expect(html).not.toContain("Test Major 2027");
    });

    it("shows an empty state for an unknown team", () => {
        expect(render("/teams/Nobody")).toContain("No rated data for “Nobody”");
    });

    it("renders live generated public data for a team with several rosters and one with stints only", () => {
        const read = <T,>(file: string): T | undefined => {
            const p = path.resolve(__dirname, "../../public/data", file);
            return fs.existsSync(p) ? (JSON.parse(fs.readFileSync(p, "utf-8")) as T) : undefined;
        };
        const elo = read<EloRankings>("elo/latest.json");
        if (!elo) return;
        const duels = read<TeamDuelsData>("war/team-duels.json") ?? null;
        const stats = read<TeamStatsData>("war/team-stats.json") ?? null;
        const tacticsData = read<TacticsData>("war/tactics.json") ?? null;
        const players = read("war/players.json");
        const renderLive = (url: string) => {
            const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            queryClient.setQueryData(["elo", "latest"], elo);
            queryClient.setQueryData(["war", "team-duels"], duels);
            queryClient.setQueryData(["war", "team-stats"], stats);
            queryClient.setQueryData(["war", "tactics"], tacticsData);
            queryClient.setQueryData(["war", "players"], players);
            queryClient.setQueryData(["sim", "events"], []);
            queryClient.setQueryData(["sim", "invites"], []);
            return renderToString(
                <QueryClientProvider client={queryClient}>
                    <MemoryRouter initialEntries={[url]}>
                        <Routes>
                            <Route path="/teams/:team" element={<TeamPage />} />
                        </Routes>
                    </MemoryRouter>
                </QueryClientProvider>
            );
        };

        expect(elo.rosters.length).toBeGreaterThan(0);
        const rosterCounts = new Map<string, number>();
        for (const r of elo.rosters) rosterCounts.set(r.team, (rosterCounts.get(r.team) ?? 0) + 1);

        const multiRosterTeam = [...rosterCounts.entries()].find(([, count]) => count > 1)?.[0];
        if (multiRosterTeam) {
            const html = renderLive(teamPath(multiRosterTeam));
            expect(html).toContain("Elo rosters");
            expect(html).not.toContain("No rated data");
        }

        const singleRosterTeam = [...rosterCounts.entries()].find(([, count]) => count === 1)?.[0];
        if (singleRosterTeam) {
            const html = renderLive(teamPath(singleRosterTeam));
            expect(html).toContain("Elo roster");
            expect(html).not.toContain("Elo rosters");
            expect(html).not.toContain("No rated data");
        }

        const stintTeams = [...(duels?.teams ?? []), ...(stats?.teams ?? []), ...(tacticsData?.teams ?? [])]
            .map((t) => t.lp_team)
            .filter((t): t is string => Boolean(t));
        const stintsOnlyTeam = stintTeams.find((t) => !rosterCounts.has(t));
        if (stintsOnlyTeam) {
            const html = renderLive(teamPath(stintsOnlyTeam));
            expect(html).toContain("Team stats by IGL stint");
            expect(html).not.toContain("Elo roster");
            expect(html).not.toContain("No rated data");
        }
    });
});
