import { describe, expect, it } from "vitest";
import type { EloGame, ScheduledMatch } from "../elo/types.ts";
import { mapRecords, meetings, nextMatchFor } from "./teamForm.ts";

const game = (opponent: string, maps: EloGame["maps"]): EloGame => ({
    date: "2026-12-13",
    event: "Event/One",
    tier: 1,
    lan: true,
    bestOf: 3,
    opponent,
    won: true,
    score: [2, 0],
    maps,
    elo: 1900,
    oppElo: 1850,
    p: 0.6,
    delta: 10,
});

const games = [
    game("Natus Vincere", [
        { map: "Dust II", rounds: [13, 7] },
        { map: "Nuke", rounds: [9, 13] },
    ]),
    game("Team Spirit", [
        { map: "Dust 2", rounds: [11, 13] },
        { map: "Unknown", rounds: [13, 0] },
    ]),
];

const match = (id: string, t: number | null, a: string, b: string, rated = true): ScheduledMatch => ({
    id,
    t,
    dateExact: true,
    status: "upcoming",
    event: "E",
    eventName: "E",
    eventSlug: "e",
    page: "E",
    tier: 1,
    lan: true,
    bestOf: 3,
    sides: [
        { team: a, rank: 1, vrsRank: 1, rating: 0, rated: true },
        { team: b, rank: 2, vrsRank: 2, rating: 0, rated },
    ],
    p: 0.7,
    maps: [],
});

describe("mapRecords", () => {
    it("totals maps and rounds under one name per map, most played first", () => {
        expect(mapRecords(games)).toEqual([
            { map: "Dust II", won: 1, lost: 1, roundDiff: 4 },
            { map: "Nuke", won: 0, lost: 1, roundDiff: -4 },
        ]);
    });
});

describe("meetings", () => {
    it("keeps only series against the opponent", () => {
        expect(meetings({ games }, "Team Spirit")).toEqual([games[1]]);
        expect(meetings({ games }, "FURIA")).toEqual([]);
    });
});

describe("nextMatchFor", () => {
    const now = Date.parse("2026-12-23T12:00:00Z");
    const hoursFromNow = (hours: number) => now / 1000 + hours * 3600;
    const matches = [
        match("later", hoursFromNow(48), "FURIA", "MOUZ"),
        match("undated", null, "FURIA", "G2 Esports"),
        match("finished", hoursFromNow(-10), "FURIA", "Falcons"),
        match("next", hoursFromNow(5), "Team Vitality", "FURIA"),
    ];

    it("picks the soonest open match and flips the odds for the second side", () => {
        const next = nextMatchFor("FURIA", matches, now);
        expect(next?.match.id).toBe("next");
        expect(next?.opponent.team).toBe("Team Vitality");
        expect(next?.p).toBeCloseTo(0.3);
    });

    it("finds a renamed team by its profile name and omits odds against an unrated side", () => {
        const renamed = match("m", hoursFromNow(1), "Old Name", "Newcomers", false);
        renamed.sides[0].profileTeam = "New Name";
        const next = nextMatchFor("New Name", [renamed], now);
        expect(next?.opponent.team).toBe("Newcomers");
        expect(next?.p).toBeNull();
    });

    it("returns null when the team has nothing scheduled", () => {
        expect(nextMatchFor("Astralis", matches, now)).toBeNull();
    });
});
