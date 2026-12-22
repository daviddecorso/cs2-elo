import { describe, expect, it } from "vitest";
import { consensus, devig, slimOdds, type BookQuote, type OddsFile } from "./cs2odds.ts";

const START = "2026-09-30T19:00:00.000Z";
const before = (min: number) => new Date(Date.parse(START) - min * 60_000).toISOString();

const quote = (book: string, close: [number, number], closeMin = 30, extra: Partial<BookQuote> = {}): BookQuote => ({
    book,
    close,
    closeAt: [before(closeMin), before(closeMin)],
    validClose: true,
    open: null,
    openAt: null,
    ...extra,
});
const file = (quotes: BookQuote[]): OddsFile => ({
    slug: "a-vs-b",
    fetchedAt: START,
    start: START,
    status: "completed",
    teams: ["A", "B"],
    tournament: null,
    bestOf: 3,
    winner: 0,
    quotes,
});

describe("devig", () => {
    it("removes the margin proportionally", () => {
        expect(devig([1.9, 1.9])).toBeCloseTo(0.5);
        expect(devig([1.5, 2.5])).toBeCloseTo(0.625);
    });
});

describe("consensus", () => {
    it("averages books in logit space", () => {
        const c = consensus(file([quote("x", [1.5, 2.5]), quote("y", [2.5, 1.5])]))!;
        expect(c.close).toBeCloseTo(0.5);
        expect(c.books).toBe(2);
    });

    it("counts skins with identical prices and times once", () => {
        const c = consensus(file([quote("1xbet", [1.5, 2.5]), quote("22bet", [1.5, 2.5]), quote("stake", [1.6, 2.3])]))!;
        expect(c.books).toBe(2);
    });

    it("drops invalid closes and closes at or after the start", () => {
        const c = consensus(file([quote("x", [1.5, 2.5], 0), quote("y", [1.8, 2.0], 30, { validClose: false }), quote("z", [2.0, 1.8])]))!;
        expect(c.books).toBe(1);
        expect(c.close).toBeCloseTo(devig([2.0, 1.8]));
        expect(consensus(file([quote("x", [1.5, 2.5], 0)]))).toBeNull();
    });

    it("honours the close lead", () => {
        expect(consensus(file([quote("x", [1.5, 2.5], 30)]), 60 * 60)).toBeNull();
    });

    it("uses opens only when first priced well before the start", () => {
        const early = quote("x", [1.5, 2.5], 30, { open: [1.8, 2.0], openAt: [before(600), before(600)] });
        const late = quote("y", [1.6, 2.3], 30, { open: [1.2, 4.0], openAt: [before(60), before(60)] });
        expect(consensus(file([early, late]))!.open).toBeCloseTo(devig([1.8, 2.0]));
        expect(consensus(file([late]))!.open).toBeNull();
    });
});

describe("slimOdds", () => {
    const q = (book: string, open: number, close: number) => ({
        bookmakerSlug: book,
        openingOdds: open,
        openingAt: before(600),
        closingEvidence: { decimalOdds: close, observedAt: before(30), isValidClose: true },
    });
    const raw = {
        slug: "a-vs-b",
        match: { scheduledStartAt: START, status: "completed", bestOf: 3, teamA: { name: "A" }, teamB: { name: "B" }, tournamentName: "T", result: { winnerSide: "team_b" } },
        sections: [
            {
                key: "map1",
                markets: [{ marketType: "map_winner", mapNumber: 1, period: "regulation", lines: [{ selections: [{ outcomeKey: "team_a", quotes: [q("x", 9, 9)] }] }] }],
            },
            {
                key: "match",
                markets: [
                    {
                        marketType: "match_winner",
                        mapNumber: null,
                        period: "regulation",
                        lines: [
                            {
                                selections: [
                                    { outcomeKey: "team_a", quotes: [q("x", 2.0, 2.1), q("only-a", 1.5, 1.5)] },
                                    { outcomeKey: "team_b", quotes: [q("x", 1.8, 1.7)] },
                                ],
                            },
                        ],
                    },
                ],
            },
        ],
    };

    it("keeps the series match-winner prices of books quoting both sides", () => {
        const f = slimOdds(raw, START);
        expect(f.winner).toBe(1);
        expect(f.teams).toEqual(["A", "B"]);
        expect(f.quotes).toHaveLength(1);
        expect(f.quotes[0]).toMatchObject({ book: "x", close: [2.1, 1.7], open: [2.0, 1.8], validClose: true });
    });
});
