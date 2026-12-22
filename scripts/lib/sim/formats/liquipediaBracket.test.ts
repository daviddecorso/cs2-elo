import { describe, expect, it } from "vitest";
import type { RawRow } from "../../elo/normalize.ts";
import { bracketStagesFromMatches, liveFormat } from "./liquipediaBracket.ts";

const matchRow = (
    page: string,
    id: string,
    bracketType: string,
    opts: {
        bracketId?: string;
        section?: string;
        bracketindex?: number;
        bestof?: number;
        roundIndex?: number;
        matchIndexInRound?: number;
        upperMatchId?: string;
        lowerMatchIds?: string[];
        loweredges?: Array<{ opponentIndex: number; lowerMatchIndex: number }>;
        type?: string;
        thirdplace?: string;
    } = {}
): RawRow => ({
    pagename: page,
    section: opts.section ?? "Playoffs",
    match2id: `${opts.bracketId ?? "b1"}_${id}`,
    match2bracketid: opts.bracketId ?? "b1",
    bestof: opts.bestof ?? 3,
    match2bracketdata: {
        type: opts.type ?? "bracket",
        bracketType,
        bracketindex: opts.bracketindex ?? 0,
        upperMatchId: opts.upperMatchId ?? "b1_R99-M001",
        lowerMatchIds: opts.lowerMatchIds ?? [],
        loweredges: opts.loweredges ?? [],
        thirdplace: opts.thirdplace ?? "",
        coordinates: { roundIndex: opts.roundIndex ?? 0, matchIndexInRound: opts.matchIndexInRound ?? 0 },
    },
});

describe("bracketStagesFromMatches", () => {
    it("reads 4-team double elimination and grand final bestOf", () => {
        const rows = [
            matchRow("Cup", "R01-M001", "Bracket/4U2L1D", { roundIndex: 0 }),
            matchRow("Cup", "R01-M002", "Bracket/4U2L1D", { roundIndex: 0 }),
            matchRow("Cup", "R01-M003", "Bracket/4U2L1D", { roundIndex: 0 }),
            matchRow("Cup", "R02-M001", "Bracket/4U2L1D", { roundIndex: 1 }),
            matchRow("Cup", "R02-M002", "Bracket/4U2L1D", { roundIndex: 1 }),
            matchRow("Cup", "R03-M001", "Bracket/4U2L1D", { roundIndex: 2, upperMatchId: "", bestof: 5 }),
        ];
        const stages = bracketStagesFromMatches(rows, "Cup", 4, "main");
        expect(stages).toHaveLength(1);
        expect(stages![0]).toMatchObject({
            format: "double_elim",
            advance: 0,
            bestOf: { default: 3, final: 5 },
            exits: { "lb-r1": "4", "lb-r2": "3", gf: "2", champion: "1" },
        });
    });

    it("reads 2-slot double-elim qualifiers", () => {
        const rows = [matchRow("Q", "R01-M001", "Bracket/8-1Q-U-4L2DSL1D-1Q")];
        const stages = bracketStagesFromMatches(rows, "Q", 8, "qualifier", 2);
        expect(stages![0]).toMatchObject({
            format: "double_elim",
            advance: 2,
            bestOf: { default: 3 },
            exits: { "lb-r1": "7-8", "lb-r2": "5-6", "lb-r3": "4", "lb-r4": "3", advance: "1-2" },
        });
    });

    it("reads single-elim qualifiers with largeRound Bo1", () => {
        const rows = [
            ...Array.from({ length: 16 }, (_, i) => matchRow("Open", `R01-M${i + 1}`, "Bracket/32-2Q", { roundIndex: 0, bestof: 1 })),
            ...Array.from({ length: 8 }, (_, i) => matchRow("Open", `R02-M${i + 1}`, "Bracket/32-2Q", { roundIndex: 1, bestof: 3 })),
        ];
        const stages = bracketStagesFromMatches(rows, "Open", 32, "qualifier", 2);
        expect(stages![0]).toMatchObject({
            format: "single_elim",
            advance: 2,
            bestOf: { default: 3, largeRound: 1 },
            exits: { r1: "17-32", r2: "9-16", r3: "5-8", r4: "3-4", advance: "1-2" },
        });
    });

    it("reads 4-team and 8-team single-elim brackets with a third-place decider", () => {
        const rows = [
            matchRow("Cup", "R01-M001", "Bracket/4", { roundIndex: 0 }),
            matchRow("Cup", "R01-M002", "Bracket/4", { roundIndex: 0 }),
            matchRow("Cup", "R02-M001", "Bracket/4", { roundIndex: 1, upperMatchId: "", thirdplace: "b1_RxMTP", bestof: 5 }),
            matchRow("Cup", "RxMTP", "Bracket/4", { roundIndex: 1, upperMatchId: "" }),
        ];
        const stages = bracketStagesFromMatches(rows, "Cup", 4, "main");
        expect(stages![0]).toMatchObject({
            format: "bracket",
            advance: 0,
            exits: { third: "4", "w:third": "3", gf: "2", "w:gf": "1" },
        });
        expect(stages![0].matches?.find((m) => m.id === "gf")?.bestOf).toBe(5);
    });

    it("compiles graph-based stepladder brackets (Bracket/4L2DS, 6 teams with 2 byes)", () => {
        const rows = [
            matchRow("Open", "R01-M001", "Bracket/4L2DS", { roundIndex: 0, matchIndexInRound: 0 }),
            matchRow("Open", "R01-M002", "Bracket/4L2DS", { roundIndex: 0, matchIndexInRound: 1 }),
            matchRow("Open", "R02-M001", "Bracket/4L2DS", {
                roundIndex: 1,
                matchIndexInRound: 0,
                lowerMatchIds: ["b1_R01-M001"],
                loweredges: [{ opponentIndex: 1, lowerMatchIndex: 0 }],
            }),
            matchRow("Open", "R02-M002", "Bracket/4L2DS", {
                roundIndex: 1,
                matchIndexInRound: 1,
                lowerMatchIds: ["b1_R01-M002"],
                loweredges: [{ opponentIndex: 1, lowerMatchIndex: 0 }],
            }),
            matchRow("Open", "R03-M001", "Bracket/4L2DS", {
                roundIndex: 2,
                matchIndexInRound: 0,
                upperMatchId: "",
                bestof: 5,
                lowerMatchIds: ["b1_R02-M001", "b1_R02-M002"],
                loweredges: [
                    { opponentIndex: 0, lowerMatchIndex: 0 },
                    { opponentIndex: 1, lowerMatchIndex: 1 },
                ],
            }),
        ];
        const stages = bracketStagesFromMatches(rows, "Open", 6, "main");
        expect(stages).toHaveLength(1);
        expect(stages![0]).toMatchObject({
            format: "bracket",
            advance: 0,
            exits: { "R01-M001": "5-6", "R01-M002": "5-6", "R02-M001": "3-4", "R02-M002": "3-4", "R03-M001": "2", "w:R03-M001": "1" },
        });
        expect(stages![0].matches?.find((m) => m.id === "R03-M001")?.bestOf).toBe(5);
    });

    it("reads multi-stage double-elim groups feeding a 6-team stepladder playoffs (BLAST Open)", () => {
        const rows = [
            matchRow("BLAST/Open", "R01-M001", "Bracket/8-2QL-U-4L2DS-1Q", { bracketId: "gA", section: "Group A", bracketindex: 0 }),
            matchRow("BLAST/Open", "R01-M001", "Bracket/8-2QL-U-4L2DS-1Q", { bracketId: "gB", section: "Group B", bracketindex: 1 }),
            matchRow("BLAST/Open", "R01-M001", "Bracket/4L2DS", { bracketId: "po", section: "Playoffs", bracketindex: 2, roundIndex: 0, matchIndexInRound: 0 }),
            matchRow("BLAST/Open", "R01-M002", "Bracket/4L2DS", { bracketId: "po", section: "Playoffs", bracketindex: 2, roundIndex: 0, matchIndexInRound: 1 }),
            matchRow("BLAST/Open", "R02-M001", "Bracket/4L2DS", {
                bracketId: "po",
                section: "Playoffs",
                bracketindex: 2,
                roundIndex: 1,
                matchIndexInRound: 0,
                lowerMatchIds: ["po_R01-M001"],
                loweredges: [{ opponentIndex: 1, lowerMatchIndex: 0 }],
            }),
            matchRow("BLAST/Open", "R02-M002", "Bracket/4L2DS", {
                bracketId: "po",
                section: "Playoffs",
                bracketindex: 2,
                roundIndex: 1,
                matchIndexInRound: 1,
                lowerMatchIds: ["po_R01-M002"],
                loweredges: [{ opponentIndex: 1, lowerMatchIndex: 0 }],
            }),
            matchRow("BLAST/Open", "R03-M001", "Bracket/4L2DS", {
                bracketId: "po",
                section: "Playoffs",
                bracketindex: 2,
                roundIndex: 2,
                matchIndexInRound: 0,
                upperMatchId: "",
                bestof: 5,
                lowerMatchIds: ["po_R02-M001", "po_R02-M002"],
                loweredges: [
                    { opponentIndex: 0, lowerMatchIndex: 0 },
                    { opponentIndex: 1, lowerMatchIndex: 1 },
                ],
            }),
        ];
        const stages = bracketStagesFromMatches(rows, "BLAST/Open", 16, "main");
        expect(stages).toHaveLength(3);
        expect(stages![0]).toMatchObject({ id: "groupA", name: "Group A", advance: 3, exits: { l1: "13-16", l2: "13-16", l3: "9-12", l4: "9-12", lf: "7-8" } });
        expect(stages![1]).toMatchObject({ id: "groupB", name: "Group B", advance: 3 });
        expect(stages![2]).toMatchObject({ id: "playoffs", name: "Playoffs", from: ["groupA", "groupB"], advance: 0 });
    });

    it("returns null for multi-stage pages, matchlists, or mismatched team counts", () => {
        const multi = [
            matchRow("Multi", "R01-M001", "Bracket/4", { bracketId: "g1", type: "matchlist" }),
            matchRow("Multi", "R01-M001", "Bracket/4", { bracketId: "p1", type: "bracket" }),
        ];
        expect(bracketStagesFromMatches(multi, "Multi", 4, "main")).toBeNull();
        expect(bracketStagesFromMatches([matchRow("Cup", "R01-M001", "Bracket/4U2L1D")], "Cup", 8, "main")).toBeNull();
        expect(bracketStagesFromMatches([matchRow("Cup", "R01-M001", "Bracket/8L12DSS")], "Cup", 20, "main")).toBeNull();
    });
});

describe("liveFormat", () => {
    const versus = (row: RawRow, a: string, b: string, finished = 0): RawRow => ({
        ...row,
        finished,
        winner: finished ? "1" : "",
        match2opponents: [a, b].map((name) => ({ name, template: name.toLowerCase() })),
    });
    const groupMatch = (finished: number) => versus(matchRow("Cup", "0001", "", { bracketId: "g", section: "Group A", type: "matchlist" }), "A", "E", finished);
    const playoffs = [
        versus(matchRow("Cup", "R01-M001", "Bracket/4"), "A", "B"),
        versus(matchRow("Cup", "R01-M002", "Bracket/4"), "C", "D"),
        versus(matchRow("Cup", "R02-M001", "Bracket/4", { roundIndex: 1, upperMatchId: "" }), "TBD", "TBD"),
    ];
    const placed = { E: "5-6", F: "5-6" };

    it("draws the playoffs and settles the teams already out", () => {
        const live = liveFormat([groupMatch(1), ...playoffs], "Cup", 6, "main", placed);
        expect(live?.stages).toMatchObject([{ id: "playoffs", invited: ["A", "B", "C", "D"] }]);
        expect(live?.settled).toEqual(placed);
    });

    it("waits for the groups to finish and for every team to be accounted for", () => {
        expect(liveFormat([groupMatch(0), ...playoffs], "Cup", 6, "main", placed)).toBeNull();
        expect(liveFormat([groupMatch(1), ...playoffs], "Cup", 7, "main", placed)).toBeNull();
    });
});
