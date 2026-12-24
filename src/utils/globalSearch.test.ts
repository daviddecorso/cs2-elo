import { describe, expect, it } from "vitest";
import { entryName, eventSearchEntries, matchScore, searchEntries, type SearchEntry } from "./globalSearch.ts";

const entries: SearchEntry[] = [
    { kind: "team", team: "Team Vitality", rank: 1, region: "Europe" },
    { kind: "team", team: "Natus Vincere", rank: 2, region: "Europe" },
    { kind: "team", team: "FaZe Clan", rank: 3, region: "Europe" },
    { kind: "player", name: "ZywOo", team: "Team Vitality" },
    { kind: "player", name: "Vini", team: null },
];

const label = entryName;

const bracket = (slug: string, startDate: string, endDate: string) => ({ slug, name: `Cup ${slug}`, startDate, endDate });

describe("eventSearchEntries", () => {
    const season = {
        events: [bracket("season-only", "2027-01-01", "2027-01-05"), bracket("no-page", "2027-01-01", "2027-01-05")],
        fields: ["season-only"],
    };
    const found = eventSearchEntries(
        [
            bracket("old", "2026-03-01", "2026-03-05"),
            bracket("older", "2026-01-01", "2026-01-05"),
            bracket("next", "2026-12-28", "2027-01-02"),
        ],
        season as never,
        "2026-12-23"
    );

    it("lists events with a page, open ones soonest first and then past ones newest first", () => {
        expect(found.map((e) => [e.slug, e.past])).toEqual([
            ["next", false],
            ["season-only", false],
            ["old", true],
            ["older", true],
        ]);
    });

    it("ranks events after teams and players on equal matches", () => {
        const mixed: SearchEntry[] = [...found, { kind: "team", team: "Cup Team", rank: 1, region: null }];
        expect(searchEntries(mixed, "cup").map(label).slice(0, 2)).toEqual(["Cup Team", "Cup next"]);
    });
});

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
