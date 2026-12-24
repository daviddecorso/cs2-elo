import { describe, expect, it } from "vitest";
import type { EloGameLog } from "../elo/types.ts";
import { betterSide, compareMaps, comparePath, comparePrompt } from "./compare.ts";
import { mergedRatingHistory } from "./teamCharts.ts";

describe("comparePath", () => {
    it("encodes names and leaves out a missing second side", () => {
        expect(comparePath("team", "Natus Vincere", "MIBR")).toBe("/compare/teams?a=Natus+Vincere&b=MIBR");
        expect(comparePath("player", "donk")).toBe("/compare/players?a=donk");
    });
});

describe("comparePrompt", () => {
    it("asks for whatever is missing", () => {
        expect(comparePrompt("team", [null, null], [undefined, undefined])).toBe("Pick two teams to compare.");
        expect(comparePrompt("team", ["FURIA", null], ["FURIA", undefined])).toBe("Pick a second team to compare.");
        expect(comparePrompt("player", ["nobody", "donk"], [undefined, "donk"])).toBe("No rated player called “nobody”. Pick another above.");
        expect(comparePrompt("player", ["donk", "DONK"], ["donk", "donk"])).toBe("Pick two different players.");
        expect(comparePrompt("player", ["donk", "ZywOo"], ["donk", "ZywOo"])).toBeNull();
    });
});

describe("betterSide", () => {
    it("picks the higher value unless lower is better", () => {
        expect(betterSide(2, 1)).toBe(0);
        expect(betterSide(2, 1, { lowerIsBetter: true })).toBe(1);
        expect(betterSide(1, 1)).toBeNull();
        expect(betterSide(1, undefined)).toBeNull();
    });
});

describe("compareMaps", () => {
    it("counts the rating gap and both offsets, treating a missing offset as 0", () => {
        const rows = compareMaps(
            { rating: 2000, mapOffsets: { Nuke: -10 }, records: [{ map: "Mirage", won: 3, lost: 1, roundDiff: 8 }] },
            { rating: 1950, mapOffsets: { Nuke: 20 }, records: [{ map: "Cache", won: 0, lost: 1, roundDiff: -3 }] }
        );
        expect(rows.map((r) => [r.map, r.edge])).toEqual([
            ["Mirage", null],
            ["Cache", null],
            ["Nuke", 20],
        ]);
        expect(compareMaps({ rating: 2000, mapOffsets: { Nuke: 5 }, records: [] }, { rating: 1950, mapOffsets: {}, records: [] })[0].edge).toBe(55);
    });
});

describe("mergedRatingHistory", () => {
    it("lines up both histories by week, oldest first", () => {
        const log = (history: EloGameLog["history"]) => ({ generatedAt: "", team: "", from: "", games: [], history });
        expect(mergedRatingHistory(log([["2026-01-08", 1900]]), log([["2026-01-01", 1800], ["2026-01-08", 1810]]))).toEqual([
            { label: "2026-01-01", b: 1800 },
            { label: "2026-01-08", a: 1900, b: 1810 },
        ]);
    });
});
