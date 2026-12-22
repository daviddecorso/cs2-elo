import { describe, expect, it } from "vitest";
import { favouriteReason, type EloEntry } from "./calendar.ts";
import type { SeasonEvent } from "./types.ts";

const event = (over: Partial<SeasonEvent>): SeasonEvent => ({
    slug: "e",
    name: "Event",
    liquipedia: "Event",
    startDate: "2027-03-18",
    endDate: "2027-03-28",
    location: null,
    tier: 1,
    prizePool: 0,
    prizeSource: "table",
    generic: false,
    kind: "lan",
    assumed: [],
    simulated: true,
    shortRuns: 0,
    field: [],
    ...over,
});

const elo = new Map<string, EloEntry>([
    ["FURIA", { rating: 2070, rank: 1 }],
    ["MOUZ", { rating: 1986, rank: 4 }],
    ["Vitality", { rating: 2100, rank: 0 }],
]);

describe("favouriteReason", () => {
    it("credits the favourite's Elo lead when it rates highest", () => {
        const text = favouriteReason(
            event({
                field: [
                    { team: "MOUZ", attend: 1, source: "announced", win: 0.2 },
                    { team: "FURIA", attend: 1, source: "announced", win: 0.27 },
                ],
            }),
            elo
        );
        expect(text).toBe("Favourite: FURIA, winning 27% of runs. Highest Elo among likely attendees (2070, #1 overall), 84 above MOUZ. Every listed team is announced.");
    });

    it("names a higher-rated rival that often stays home, and how open places fill", () => {
        const text = favouriteReason(
            event({
                field: [
                    { team: "FURIA", attend: 1, source: "announced", win: 0.3 },
                    { team: "Vitality", attend: 0.6, source: "vrs", win: 0.2 },
                    { team: "MOUZ", attend: 0.7, source: "qualifier", win: 0.1 },
                ],
            }),
            elo
        );
        expect(text).toContain("FURIA");
        expect(text).toContain("Vitality rates higher (2100), but attends only 60% of runs.");
        expect(text).toContain("1 listed team announced; the rest get in by VRS invite or qualifier.");
    });

    it("calls a flat field out as having no clear favourite", () => {
        const text = favouriteReason(event({ field: [{ team: "FURIA", attend: 1, source: "announced", win: 0.08 }] }), elo);
        expect(text).toMatch(/^No clear favourite: FURIA wins most often, in 8% of runs\./);
    });

    it("gives the reason for an unsimulated event", () => {
        const text = favouriteReason(
            event({ simulated: false, reason: "field unknown", field: [{ team: "FURIA", attend: 1, source: "announced", win: null }] }),
            elo
        );
        expect(text).toBe("Not simulated: field unknown. 1 team announced so far.");
    });
});
