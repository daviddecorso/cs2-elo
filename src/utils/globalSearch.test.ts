import { describe, expect, it } from "vitest";
import { matchScore, searchEntries, type SearchEntry } from "./globalSearch.ts";

const entries: SearchEntry[] = [
    { kind: "team", team: "Team Vitality", rank: 1, region: "Europe" },
    { kind: "team", team: "Natus Vincere", rank: 2, region: "Europe" },
    { kind: "team", team: "FaZe Clan", rank: 3, region: "Europe" },
    { kind: "player", name: "ZywOo", team: "Team Vitality" },
    { kind: "player", name: "Vini", team: null },
];

const label = (e: SearchEntry) => (e.kind === "team" ? e.team : e.name);

describe("matchScore", () => {
    it("ranks exact, prefix, word prefix, then other matches", () => {
        expect(matchScore("ZywOo", "zywoo")).toBe(0);
        expect(matchScore("Natus Vincere", "nat")).toBe(1);
        expect(matchScore("Natus Vincere", "vin")).toBe(2);
        expect(matchScore("FaZe Clan", "aze")).toBe(3);
        expect(matchScore("Natus Vincere", "navi")).toBe(3);
        expect(matchScore("FaZe Clan", "xyz")).toBeNull();
    });
});

describe("searchEntries", () => {
    it("lists teams in the given order for an empty query", () => {
        expect(searchEntries(entries, "  ").map(label)).toEqual(["Team Vitality", "Natus Vincere", "FaZe Clan"]);
    });

    it("puts better matches first and teams ahead of players on ties", () => {
        expect(searchEntries(entries, "vi").map(label)).toEqual(["Vini", "Team Vitality", "Natus Vincere"]);
    });

    it("lists favorite teams first for an empty query", () => {
        expect(searchEntries(entries, "", 8, ["FaZe Clan"]).map(label)).toEqual([
            "FaZe Clan",
            "Team Vitality",
            "Natus Vincere",
        ]);
    });

    it("breaks ties toward favorite teams but keeps better matches first", () => {
        expect(searchEntries(entries, "vi", 8, ["Natus Vincere"]).map(label)).toEqual([
            "Vini",
            "Natus Vincere",
            "Team Vitality",
        ]);
    });

    it("respects the limit", () => {
        expect(searchEntries(entries, "a", 2)).toHaveLength(2);
    });
});
