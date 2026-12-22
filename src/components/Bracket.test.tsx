import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { LiveBracketMatch, LiveBracketStage, StageBracket } from "../sim/types.ts";
import { liveByRound, liveRoundHeader, matchHasTeam, swissRoundModel } from "./bracketModel.ts";

const file = path.resolve(process.env.SIM_DIR ?? "public/data/sim", "events/pgl-major-singapore-2026.json");
const stages = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { bracket: StageBracket[] }).bracket : [];
const exportsSize = stages.some((s) => s.slots.some((slot) => slot.size !== undefined));

describe("swissRoundModel", () => {
    it.skipIf(!exportsSize)("fills every 16-team Major Swiss pool to its exact size", () => {
        const swiss = stages.filter((s) => s.format === "swiss");
        expect(swiss).toHaveLength(3);
        for (const stage of swiss) {
            const last = new Map<string, string>();
            for (const [round, teams] of swissRoundModel(stage)) {
                for (const [team, { bestKey }] of teams) {
                    const before = last.get(team);
                    if (before === "adv" || before === "elim") expect(bestKey, `${team} round ${round}`).toBe(before);
                    if (bestKey) last.set(team, bestKey);
                }
                const counts: Record<string, number> = {};
                for (const { bestKey } of teams.values()) if (bestKey) counts[bestKey] = (counts[bestKey] ?? 0) + 1;
                const expected: Record<string, number> = Object.fromEntries(
                    stage.slots.filter((s) => s.round === round).map((s) => [s.id, Math.round(s.size!)])
                );
                if (round === 4) Object.assign(expected, { adv: 2, elim: 2 });
                if (round === 5) Object.assign(expected, { adv: 5, elim: 5 });
                expect(counts, `${stage.id} round ${round}`).toEqual(expected);
            }
        }
    });
});

describe("liveBracket helpers", () => {
    const match = (id: string, round: number, matchIndex: number, teams: [string | null, string | null]): LiveBracketMatch => ({
        id,
        round,
        matchIndex,
        lane: "upper",
        bestOf: 3,
        finished: false,
        winner: null,
        opponents: [
            { team: teams[0], score: null },
            { team: teams[1], score: null },
        ],
    });

    it("groups and orders live bracket rounds and resolves headers", () => {
        const stage: LiveBracketStage = {
            id: "b1",
            name: "Playoffs",
            page: "Event/2027",
            roundHeaders: { "upper:0": "Semifinals" },
            matches: [
                match("R02-M001", 1, 0, [null, null]),
                match("R01-M002", 0, 1, ["MOUZ", "G2 Esports"]),
                match("R01-M001", 0, 0, ["Team Vitality", "FaZe Clan"]),
            ],
        };
        const rounds = liveByRound(stage.matches);
        expect(rounds.map(([r]) => r)).toEqual([0, 1]);
        expect(rounds[0][1].map((m) => m.id)).toEqual(["R01-M001", "R01-M002"]);
        expect(liveRoundHeader(stage, "upper", 0, 2)).toBe("Semifinals");
        expect(liveRoundHeader(stage, "upper", 1, 2)).toBe("Final");
        expect(liveRoundHeader(stage, "lower", 0, 2)).toBe("Lower Round 1");
        expect(matchHasTeam(rounds[0][1][0], "Team Vitality")).toBe(true);
        expect(matchHasTeam(rounds[0][1][0], "MOUZ")).toBe(false);
    });
});
