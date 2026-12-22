import { describe, expect, it } from "vitest";
import { addDays } from "../liquipedia/rawStore.ts";
import type { PastEdition } from "./history.ts";
import { BaseIndex, DEFAULT_TRAVEL, distanceKm, tripCost } from "./travel.ts";

const lan = (country: string, startDate: string, nicks: string[], days = 5): PastEdition => ({
    page: `${country}-${startDate}`,
    name: country,
    series: country,
    kind: "lan",
    role: "main",
    tier: 3,
    publisherTier: "Tier 2",
    category: "lan34",
    region: null,
    country,
    prizePool: 10000,
    teams: 8,
    startDate,
    endDate: addDays(startDate, days - 1),
    listDate: null,
    attendees: [{ teamId: "t", globalRank: null, regionalRank: null, region: null, players: nicks.map((nick) => ({ nick, country: "br" })) }],
    labeled: false,
});

const roster = ["a", "b", "c", "d", "e"];
const brazilians = new Map(roster.map((n) => [n, "br"]));

describe("tripCost", () => {
    it("costs nothing online and nothing for unknown countries", () => {
        expect(tripCost("br", "", 5)).toBe(0);
        expect(tripCost("zz", "de", 5)).toBeNull();
    });

    it("rises with distance, so a Brazilian team pays more for Kazakhstan than for Argentina or at home", () => {
        const home = tripCost("br", "br", 5)!;
        const near = tripCost("br", "ar", 5)!;
        const far = tripCost("br", "kz", 5)!;
        expect(home).toBeLessThan(near);
        expect(near).toBeLessThan(far);
        expect(distanceKm("br", "kz")).toBeGreaterThan(9000);
        expect(far - near).toBeGreaterThan(8000);
    });

    it("adds practice nights only past the practice distance", () => {
        const without = { ...DEFAULT_TRAVEL, practiceNights: 0 };
        expect(tripCost("de", "fr", 5)).toBe(tripCost("de", "fr", 5, without));
        expect(tripCost("de", "us", 5)! - tripCost("de", "us", 5, without)!).toBe(3 * (4 * 120 + 7 * 50));
    });

    it("caps the stay at a long event", () => {
        expect(tripCost("de", "fr", 30)).toBe(tripCost("de", "fr", 10));
    });
});

describe("BaseIndex", () => {
    it("falls back to the players' country with no recent LANs", () => {
        expect(new BaseIndex([], brazilians).profile(roster, "2026-06-01")).toEqual({ base: "br", travelled: 0 });
    });

    it("takes the venue country a roster spent most recent LAN days in, as a bootcamp", () => {
        const editions = [lan("rs", "2026-05-01", roster), lan("rs", "2026-04-01", roster), lan("br", "2026-03-01", roster, 2)];
        expect(new BaseIndex(editions, brazilians).profile(roster, "2026-06-01").base).toBe("rs");
    });

    it("keeps the players' country when no venue holds enough of the days", () => {
        const editions = [lan("rs", "2026-05-01", roster), lan("de", "2026-04-20", roster), lan("us", "2026-04-10", roster)];
        const profile = new BaseIndex(editions, brazilians).profile(roster, "2026-06-01");
        expect(profile.base).toBe("br");
        expect(profile.travelled).toBeCloseTo(3 / 5);
    });

    it("ignores LANs fewer than three of the roster played and ones after the date", () => {
        const editions = [lan("rs", "2026-05-01", ["a", "b", "x", "y", "z"]), lan("rs", "2026-07-01", roster)];
        expect(new BaseIndex(editions, brazilians).profile(roster, "2026-06-01").base).toBe("br");
    });
});
