import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Positions } from "./Positions.tsx";
import type { PlayerWarData, PositionsData } from "../war/types.ts";

const positionsData: PositionsData = {
    generatedAt: "2026-11-24T04:38:41Z",
    credit: "wpa_opp",
    nonAwperMeansPer100: { ct: 1.996, t: -0.667 },
    awperMeansPer100: { ct: 3.914, t: 1.931 },
    source: {
        demos: "HLTV.org match demos, parsed with awpy",
        attribution: "Events, rosters and player pages from Liquipedia (CC-BY-SA 3.0)",
        liquipedia: "https://liquipedia.net/counterstrike/",
    },
    cells: [
        {
            map: "dust2",
            side: "CT",
            role: "B Doors",
            position: "B",
            rounds: 11372,
            events: 52,
            rawPer100: 1.98,
            parentPer100: 1.67,
            weight: 0.695,
            baselinePer100: 1.886,
            adjustmentPer100: 0.471,
        },
        {
            map: "dust2",
            side: "CT",
            role: "AWPer",
            position: null,
            rounds: 11960,
            events: 52,
            rawPer100: 3.9,
            parentPer100: 3.906,
            weight: 0.464,
            baselinePer100: 3.903,
            adjustmentPer100: -1.546,
        },
        {
            map: "mirage",
            side: "T",
            role: "Entry",
            position: null,
            rounds: 12036,
            events: 52,
            rawPer100: -0.84,
            parentPer100: -0.692,
            weight: 0.708,
            baselinePer100: -0.797,
            adjustmentPer100: 0.606,
        },
    ],
};

const warStub = {
    window: { from: "2025-01-23", to: "2026-10-31", maps: 3112, events: 53 },
    iglAdjustmentPer100: {
        wpa_opp: { ct: 0.829, t: 0.852, nonIglCt: -0.215, nonIglT: -0.227 },
        wpa: { ct: 0.822, t: 0.843, nonIglCt: -0.214, nonIglT: -0.226 },
        nwpa_mancount: { ct: 0.684, t: 0.792, nonIglCt: -0.181, nonIglT: -0.206 },
        nwpa_event: { ct: 0.659, t: 0.839, nonIglCt: -0.172, nonIglT: -0.219 },
    },
} as PlayerWarData;

const renderPositions = (initialEntry = "/positions") => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["war", "positions"], positionsData);
    queryClient.setQueryData(["war", "players"], warStub);
    return renderToString(
        <QueryClientProvider client={queryClient}>
            <MemoryRouter initialEntries={[initialEntry]}>
                <Routes>
                    <Route path="/positions" element={<Positions />} />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>
    );
};

describe("Positions page", () => {
    it("renders role baselines, sub-position parent, and IGL adjustments", () => {
        const html = renderPositions();
        expect(html).toContain("WAA Positional Adjustments");
        expect(html).toContain("B Doors");
        expect(html).toContain("(B)");
        expect(html).toMatch(/>AWPer</);
        expect(html).toContain("+0.47");
        expect(html).toContain("-1.55");
        expect(html).toContain("IGL positional adjustment");
        expect(html).toContain("+0.83");
        expect(html).toContain("+0.85");
        expect(html).toContain("Liquipedia");
    });

    it("filters by side and map via URL query parameters", () => {
        const html = renderPositions("/positions?side=T&map=mirage");
        expect(html).toContain("Mirage");
        expect(html).toContain("Entry");
        expect(html).not.toContain("B Doors");
        expect(html).not.toMatch(/>AWPer</);
    });

    it("published positions.json has valid cells for both sides", () => {
        const filePath = path.resolve(process.cwd(), "public/data/war/positions.json");
        const published = JSON.parse(fs.readFileSync(filePath, "utf8")) as PositionsData;
        expect(published.credit).toBe("wpa_opp");
        expect(published.cells.length).toBeGreaterThan(0);
        expect(published.cells.some((c) => c.side === "CT")).toBe(true);
        expect(published.cells.some((c) => c.side === "T")).toBe(true);
    });
});
