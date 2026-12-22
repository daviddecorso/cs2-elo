import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppShell } from "../components/AppShell.tsx";
import { Standings } from "./Standings.tsx";
import type { Standings as StandingsData } from "../vrs/types.ts";

const latestData = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), "public/data/vrs/latest.json"), "utf8")
) as StandingsData;

const render = (live: StandingsData | null, url = "/") => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["standings", "latest"], latestData);
    queryClient.setQueryData(["standings", "live"], live);
    return renderToString(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={[url]}>
                <Routes>
                    <Route element={<AppShell />}>
                        <Route path="/" element={<Standings />} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>
    );
};

const topRoster = latestData.rosters.find((r) => r.globalRank === 1)!;
const vitality = latestData.rosters.find((r) => r.teamName === "Vitality" && r.globalRank !== null)!;

const liveData: StandingsData = {
    ...latestData,
    source: "model",
    snapshotDate: "2026-10-20",
    asOf: "2026-10-19",
    previousSnapshot: latestData.snapshotDate,
    rosters: latestData.rosters.map((r) => ({
        ...r,
        previousRank: r.rosterKey === topRoster.rosterKey ? 3 : r.globalRank,
    })),
};

describe("Standings Page", () => {
    it("renders region tabs, rows and footer against latest.json", () => {
        const html = render(null);

        // Region tabs
        expect(html).toContain("Global");
        expect(html).toContain("Europe");
        expect(html).toContain("Americas");
        expect(html).toContain("Asia");

        // Top team row
        expect(html).toContain(topRoster.teamName);
        expect(html).toContain(String(Math.round(topRoster.points)));
        for (const player of topRoster.players) expect(html).toContain(player);

        // Footer elements
        expect(html).toContain(latestData.snapshotDate);
        expect(html).toContain("Event data for Regional Standings provided by HLTV.org");
        expect(html).toContain("CS2 Regional Standings model");
        expect(html).not.toContain("Standings source");
    });

    it("defaults to live standings with rank change when live.json exists", () => {
        const html = render(liveData);
        expect(html).toContain("Standings source");
        expect(html).toContain("2026-10-19");
        expect(html).toContain("▲2");
        expect(html).toContain("Liquipedia");
        expect(html).toContain(`Valve&#x27;s code at ${liveData.modelCommit.slice(0, 7)}`);
        const mainHtml = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
        expect(mainHtml).not.toContain("Updated ");
    });

    it("shows the published snapshot when asked", () => {
        const html = render(liveData, "/?view=published");
        expect(html).toContain(latestData.snapshotDate);
        expect(html).not.toContain("▲2");
    });

    it("renders the first 100 rows with a button for the rest", () => {
        const html = render(null);
        const ranked = latestData.rosters.filter((r) => r.globalRank !== null);
        if (ranked.length > 100) expect(html).toMatch(new RegExp(`Show all (<!-- -->)?${ranked.length}(<!-- -->)? teams`));
        else expect(html).not.toContain("Show all");
    });

    it("filters rosters by query and shows empty state when nothing matches", () => {
        const query =
            topRoster.players.find(
                (p) =>
                    latestData.rosters.filter(
                        (r) =>
                            r.teamName.toLowerCase().includes(p.toLowerCase()) ||
                            r.players.some((q) => q.toLowerCase().includes(p.toLowerCase()))
                    ).length === 1
            ) ?? topRoster.teamName;
        const topHtml = render(null, `/?q=${encodeURIComponent(query)}`);
        expect(topHtml).toContain(topRoster.teamName);
        expect(topHtml).not.toContain("Show all");

        const emptyHtml = render(null, "/?q=nonexistentteamxyz");
        expect(emptyHtml).toContain("No teams match “nonexistentteamxyz”");
    });

    it("matches a roster with player changes against published snapshot instead of marking new", () => {
        const liveWithModifiedVitality: StandingsData = {
            ...liveData,
            rosters: liveData.rosters.map((r) => {
                if (r.rosterKey === vitality.rosterKey) {
                    const nextPlayers = [...vitality.players.slice(0, 4), "jL"];
                    return {
                        ...r,
                        globalRank: vitality.globalRank! - 1,
                        players: nextPlayers,
                        rosterKey: nextPlayers.map((p) => p.toLowerCase()).sort().join(","),
                        previousRank: null,
                    };
                }
                return r;
            }),
        };
        const html = render(liveWithModifiedVitality, "/?q=Vitality");
        expect(html).toContain("Vitality");
        expect(html).toContain("▲1");
        expect(html).not.toContain(">new<");
    });
});
