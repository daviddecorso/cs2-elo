import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppShell } from "../components/AppShell.tsx";
import { Rankings } from "./Rankings.tsx";
import { tacticsColumns } from "../war/teamColumns.ts";
import { clutch, eloData, tactics, teamDuels, teamStats } from "../test/teamFixtures.ts";
import type { TeamDuelsData } from "../war/types.ts";

const render = (url = "/rankings", duelsData: TeamDuelsData = teamDuels) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["elo", "latest"], eloData);
    queryClient.setQueryData(["war", "team-duels"], duelsData);
    queryClient.setQueryData(["war", "team-stats"], teamStats);
    queryClient.setQueryData(["war", "tactics"], tactics);
    queryClient.setQueryData(["war", "clutch"], clutch);
    return renderToString(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={[url]}>
                <Routes>
                    <Route path="/rankings" element={<Rankings />} />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>
    );
};

const renderWithAppShell = (url = "/rankings") => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["elo", "latest"], eloData);
    return renderToString(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={[url]}>
                <Routes>
                    <Route element={<AppShell />}>
                        <Route path="/rankings" element={<Rankings />} />
                    </Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>
    );
};

describe("Rankings page", () => {
    it("renders the Elo table with search input and team-page links, no expander", () => {
        const html = render();
        expect(html).toContain(">Rankings<");
        expect(html).toContain('placeholder="Team or player"');
        expect(html).toContain('href="/teams/Team_Vitality"');
        expect(html).not.toContain("aria-expanded");
        expect(html).not.toContain('id="team-duels"');
    });

    it("exposes Elo freshness details through the application shell", () => {
        const html = renderWithAppShell();
        expect(html).toContain(eloData.asOf);
    });

    it("filters rosters by search query", () => {
        const html = render("/rankings?q=donk");
        expect(html).toContain("Team Spirit");
        expect(html).not.toContain("Team Vitality");
    });

    it("shows empty state when no rosters match", () => {
        const html = render("/rankings?q=nonexistent");
        expect(html).toContain("No rosters match “nonexistent”");
    });

    it("duels tab shows only published stats, sorted by execution, filtered by the search", () => {
        const html = render("/rankings?view=duels");
        const table = html.slice(html.indexOf('id="team-duels"'));
        expect(html).not.toContain('aria-label="Region"');
        expect(table).toContain("Per 100 duels, by team and IGL stint.");
        expect(table).toContain("Positioning");
        expect(table).not.toContain("Flashes");
        expect(table).toContain("+2.32");
        expect(table).toContain("(FalleN)");
        expect(table).not.toContain("Descriptive");
        expect(table).toContain('href="/teams/Team_Spirit"');
        expect(table.indexOf("Team Spirit")).toBeLessThan(table.indexOf("FURIA"));

        const filtered = render("/rankings?view=duels&q=fallen");
        expect(filtered.slice(filtered.indexOf('id="team-duels"'))).toContain("FURIA");
        expect(filtered.slice(filtered.indexOf('id="team-duels"'))).not.toContain("Team Spirit");
    });

    it("duels can show team fits and an IGL search still selects the complete team row", () => {
        const html = render("/rankings?view=duels&group=team");
        const table = html.slice(html.indexOf('id="team-duels"'));
        expect(html).toContain("IGL splits");
        expect(html).toContain("By team");
        expect(table).toContain("Per 100 duels, by team.");
        expect(table).toContain("+6.66");
        expect(table).not.toContain("Chopper");

        const filtered = render("/rankings?view=duels&group=team&q=chopper");
        const filteredTable = filtered.slice(filtered.indexOf('id="team-duels"'));
        expect(filteredTable).toContain("Team Spirit");
        expect(filteredTable).toContain("+6.66");
        expect(filteredTable).not.toContain("FURIA");
    });

    it("does not present IGL rows as team estimates when team data is missing", () => {
        const html = render("/rankings?view=duels&group=team", { ...teamDuels, team_estimates: undefined });
        const table = html.slice(html.indexOf('id="team-duels"'));
        expect(table).toContain("No team estimates are available");
        expect(table).not.toContain("FURIA");
        expect(table).not.toContain("Chopper");
    });

    it("rounds tab shows only published stats, sorted by round wins over economy", () => {
        const html = render("/rankings?view=rounds");
        const table = html.slice(html.indexOf('id="team-rounds"'));
        expect(table).toContain("RW over econ");
        expect(table).toContain("Adj. CT");
        expect(table).not.toContain("Conversion");
        expect(table).not.toContain("Post-plant T");
        expect(table).toContain("+7.19");
        expect(table.indexOf("Team Vitality")).toBeLessThan(table.indexOf("FURIA"));
    });

    it("rounds tab shows team fits when grouping by team", () => {
        const html = render("/rankings?view=rounds&group=team");
        const table = html.slice(html.indexOf('id="team-rounds"'));
        expect(table).toContain("Per 100 rounds, by team.");
        expect(table).toContain("+12.00");
        expect(table).not.toContain("apEX");

        const filtered = render("/rankings?view=rounds&group=team&q=apex");
        expect(filtered.slice(filtered.indexOf('id="team-rounds"'))).toContain("+12.00");
    });

    it("tactics tab shows post-plant and contact columns from tactics.json", () => {
        const html = render("/rankings?view=tactics");
        const table = html.slice(html.indexOf('id="team-tactics"'));
        expect(table).toContain("Post-plant T");
        expect(table).toContain("Retake CT");
        expect(table).toContain("Numbers at contact");
        expect(table).toContain("+6.60");
        expect(table.indexOf("Team Vitality")).toBeLessThan(table.indexOf("FURIA"));
        expect(tacticsColumns(tactics)[0].tooltip).toBe("T rounds won after planting, above what the site, men alive and buys predict.");
    });

    it("tactics and clutch tables can show team-level estimates", () => {
        const html = render("/rankings?view=tactics&group=team");
        const tacticsTable = html.slice(html.indexOf('id="team-tactics"'), html.indexOf('id="team-clutch"'));
        const clutchTable = html.slice(html.indexOf('id="team-clutch"'));
        expect(tacticsTable).toContain("by team.");
        expect(tacticsTable).toContain("+9.90");
        expect(tacticsTable).not.toContain("apEX");
        expect(clutchTable).toContain("Per 100 situations, by team.");
        expect(clutchTable).toContain("+4.00");
        expect(clutchTable).not.toContain("apEX");
    });
});
