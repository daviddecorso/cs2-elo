import { describe, expect, it } from "vitest";
import type { RawRow } from "../elo/normalize.ts";
import { decodeRoundHeader, extractLiveBrackets } from "./liveBracket.ts";

const makeOpp = (name: string, opts: { score?: number; status?: string; template?: string } = {}): RawRow => ({
    name,
    template: opts.template ?? name.toLowerCase(),
    score: opts.score ?? -1,
    status: opts.status ?? "",
    teamtemplate: opts.template === "tbd" ? undefined : { page: name },
});

const makeMatch = (
    page: string,
    id: string,
    opts: {
        parent?: string;
        bracketId?: string;
        section?: string;
        bracketType?: string;
        lane?: string;
        roundIndex?: number;
        matchIndexInRound?: number;
        header?: string;
        bestof?: number;
        finished?: number;
        winner?: string;
        walkover?: string;
        resulttype?: string;
        date?: string;
        dateexact?: number;
        opponents?: RawRow[];
        games?: RawRow[];
        lowerMatchIds?: string[];
        loweredges?: Array<{ opponentIndex: number; lowerMatchIndex: number }>;
    } = {}
): RawRow => {
    const bracketId = opts.bracketId ?? "b1";
    return {
        pagename: page,
        parent: opts.parent ?? page,
        section: opts.section ?? "Playoffs",
        match2id: `${bracketId}_${id}`,
        match2bracketid: bracketId,
        bestof: opts.bestof ?? 3,
        finished: opts.finished ?? 0,
        winner: opts.winner ?? "",
        walkover: opts.walkover ?? "",
        resulttype: opts.resulttype ?? "",
        date: opts.date ?? "2027-01-15 15:00:00",
        dateexact: opts.dateexact ?? 1,
        match2opponents: opts.opponents ?? [makeOpp("TBD", { template: "tbd" }), makeOpp("TBD", { template: "tbd" })],
        match2games: opts.games ?? [],
        match2bracketdata: {
            type: "bracket",
            bracketType: opts.bracketType ?? "Bracket/4",
            bracketsection: opts.lane ?? "upper",
            header: opts.header ?? "",
            lowerMatchIds: opts.lowerMatchIds ?? [],
            loweredges: opts.loweredges ?? [],
            coordinates: {
                roundIndex: opts.roundIndex ?? 0,
                matchIndexInRound: opts.matchIndexInRound ?? 0,
            },
        },
    };
};

describe("decodeRoundHeader", () => {
    it("decodes standard Liquipedia round tokens and preserves plain labels", () => {
        expect(decodeRoundHeader("!r3!x")).toBe("Quarterfinals");
        expect(decodeRoundHeader("!r2!3")).toBe("Semifinals");
        expect(decodeRoundHeader("!r1!4")).toBe("Final");
        expect(decodeRoundHeader("!u1!5")).toBe("Grand Final");
        expect(decodeRoundHeader("!l2!4")).toBe("Lower Final");
        expect(decodeRoundHeader("!lx!1")).toBe("Lower Round 1");
        expect(decodeRoundHeader("!tp")).toBe("3rd Place");
        expect(decodeRoundHeader("Round of 12")).toBe("Round of 12");
        expect(decodeRoundHeader("")).toBeUndefined();
    });
});

describe("extractLiveBrackets", () => {
    it("extracts played scores, map breakdown, third-place lane, feeds, and Elo odds", () => {
        const rows = [
            makeMatch("Event/2027", "R01-M001", {
                roundIndex: 0,
                matchIndexInRound: 0,
                header: "!r2!x",
                finished: 1,
                winner: "1",
                opponents: [makeOpp("Team Vitality", { score: 2, status: "S" }), makeOpp("MOUZ", { score: 0, status: "S" })],
                games: [
                    { map: "Nuke", scores: [13, 5], winner: "1", resulttype: "" },
                    { map: "Inferno", scores: [13, 9], winner: "1", resulttype: "" },
                    { map: "Dust II", scores: [], winner: "", resulttype: "np" },
                ],
            }),
            makeMatch("Event/2027", "R01-M002", {
                roundIndex: 0,
                matchIndexInRound: 1,
                finished: 0,
                opponents: [makeOpp("Natus Vincere"), makeOpp("G2 Esports")],
            }),
            makeMatch("Event/2027", "R02-M001", {
                roundIndex: 1,
                matchIndexInRound: 0,
                header: "!r1!x",
                bestof: 5,
                lowerMatchIds: ["b1_R01-M001", "b1_R01-M002"],
                loweredges: [
                    { opponentIndex: 0, lowerMatchIndex: 0 },
                    { opponentIndex: 1, lowerMatchIndex: 1 },
                ],
                opponents: [makeOpp("Team Vitality"), makeOpp("TBD", { template: "tbd" })],
            }),
            makeMatch("Event/2027", "RxMTP", {
                roundIndex: 1,
                matchIndexInRound: 1,
                header: "!tp",
            }),
        ];

        const stages = extractLiveBrackets(rows, "Event/2027", {
            oddsFn: (a, b) => (a === "Natus Vincere" && b === "G2 Esports" ? 0.62346 : null),
        });

        expect(stages).toHaveLength(1);
        const [stage] = stages;
        expect(stage.name).toBe("Playoffs");
        expect(stage.roundHeaders).toEqual({
            "upper:0": "Semifinals",
            "upper:1": "Final",
            "third:1": "3rd Place",
        });

        const sf1 = stage.matches.find((m) => m.id === "R01-M001")!;
        expect(sf1.finished).toBe(true);
        expect(sf1.winner).toBe(0);
        expect(sf1.opponents[0]).toEqual({ team: "Team Vitality", score: 2 });
        expect(sf1.maps).toEqual([
            { map: "Nuke", scores: [13, 5], winner: 0 },
            { map: "Inferno", scores: [13, 9], winner: 0 },
        ]);
        expect(sf1.odds).toBeUndefined();

        const sf2 = stage.matches.find((m) => m.id === "R01-M002")!;
        expect(sf2.finished).toBe(false);
        expect(sf2.odds).toEqual([0.6235, 0.3765]);

        const final = stage.matches.find((m) => m.id === "R02-M001")!;
        expect(final.feeds).toEqual([
            { from: "R01-M001", slot: 0 },
            { from: "R01-M002", slot: 1 },
        ]);
        expect(final.opponents[1]).toEqual({ team: null, label: "TBD", score: null });

        const tp = stage.matches.find((m) => m.id === "RxMTP")!;
        expect(tp.lane).toBe("third");
    });

    it("prefers finished rows over unfinished duplicates and handles walkovers", () => {
        const unfinished = makeMatch("Cup", "R01-M001", {
            finished: 0,
            opponents: [makeOpp("G2 Esports"), makeOpp("FaZe Clan")],
        });
        const forfeit = makeMatch("Cup", "R01-M001", {
            finished: 1,
            winner: "1",
            walkover: "ff",
            resulttype: "default",
            opponents: [
                makeOpp("G2 Esports", { score: -1, status: "W" }),
                makeOpp("FaZe Clan", { score: -1, status: "FF" }),
            ],
        });

        const [stage] = extractLiveBrackets([unfinished, forfeit], "Cup");
        expect(stage.matches).toHaveLength(1);
        expect(stage.matches[0]).toMatchObject({
            finished: true,
            winner: 0,
            walkover: true,
            opponents: [
                { team: "G2 Esports", score: null, status: "W" },
                { team: "FaZe Clan", score: null, status: "FF" },
            ],
        });
    });
});
