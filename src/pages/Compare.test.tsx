import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { CompareTeams } from "./CompareTeams.tsx";
import { ComparePlayers } from "./ComparePlayers.tsx";
import type { EloGameLog } from "../elo/types.ts";
import { eloData, teamDuels, warPlayers } from "../test/teamFixtures.ts";

const log = (team: string, games: EloGameLog["games"]): EloGameLog => ({
    generatedAt: "2026-10-20T12:00:00Z",
    team,
    from: "2026-06-23",
    games,
    history: [["2026-10-15", 1900]],
});

const render = (url: string, page: ReactNode, data: Array<[readonly unknown[], unknown]>) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    for (const [key, value] of data) queryClient.setQueryData(key, value);
    return renderToString(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={[url]}>{page}</MemoryRouter>
        </QueryClientProvider>
    ).replaceAll("<!-- -->", "");
};

const renderTeams = (url: string) =>
    render(url, <CompareTeams />, [
        [["elo", "latest"], eloData],
        [["war", "team-duels"], teamDuels],
        [["elo", "games", "Team Vitality"], log("Team Vitality", [])],
        [["elo", "games", "Team Spirit"], log("Team Spirit", [])],
    ]);

const renderPlayers = (url: string) => render(url, <ComparePlayers />, [[["war", "players"], warPlayers]]);

describe("Compare teams page", () => {
    it("shows ratings, maps and stats for the pair, with Liquipedia credit", () => {
        const html = renderTeams("/compare/teams?a=Team+Vitality&b=team+spirit");
        expect(html).toContain("Team Vitality rated 30 Elo higher.");
        expect(html).toContain("No meetings since Jun 23.");
        expect(html).toContain("mirage");
        expect(html).toContain("Execution");
        expect(html).toContain("Liquipedia");
    });

    it("asks for a second team", () => {
        expect(renderTeams("/compare/teams?a=Team+Vitality")).toContain("Pick a second team to compare.");
    });

    it("names a team it can't find", () => {
        expect(renderTeams("/compare/teams?a=Nobody&b=Team+Spirit")).toContain("No rated team called “Nobody”.");
    });
});

describe("Compare players page", () => {
    it("ranks each player within their own pool", () => {
        const html = renderPlayers("/compare/players?a=ZywOo&b=apex");
        expect(html).toContain("#1 of 2 non-IGLs");
        expect(html).toContain("#1 of 1 IGLs");
        expect(html).toContain("AWP buy share");
        expect(html).toContain("Liquipedia");
    });

    it("asks for two different players", () => {
        expect(renderPlayers("/compare/players?a=donk&b=DONK")).toContain("Pick two different players.");
    });
});
