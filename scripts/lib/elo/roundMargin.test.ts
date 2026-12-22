import { describe, expect, it } from "vitest";
import type { SeriesPrediction } from "./engine.ts";
import { fitRoundMargin, projectMargin, roundMarginSamples } from "./roundMargin.ts";
import type { EloMatch } from "./types.ts";

describe("fitRoundMargin", () => {
    it("recovers the slope from noiseless data", () => {
        const samples = [0.2, 0.35, 0.5, 0.6, 0.8, 0.95].map((p) => ({ p, diff: projectMargin(p, 3.5) }));
        expect(fitRoundMargin(samples)).toBeCloseTo(3.5, 6);
    });

    it("returns 0 with nothing to fit", () => {
        expect(fitRoundMargin([])).toBe(0);
    });
});

describe("projectMargin", () => {
    it("is antisymmetric in p and zero at a coin flip", () => {
        expect(projectMargin(0.5, 4)).toBe(0);
        expect(projectMargin(0.7, 4)).toBeCloseTo(-projectMargin(0.3, 4), 10);
        expect(projectMargin(0.7, 4)).toBeGreaterThan(0);
    });

    it("never exceeds a 13-round margin", () => {
        expect(projectMargin(0.999999, 10)).toBeLessThan(13);
        expect(projectMargin(0.000001, 10)).toBeGreaterThan(-13);
    });
});

describe("roundMarginSamples", () => {
    it("joins map predictions to round scores and skips CS:GO", () => {
        const pred = (id: string, t: number, ps: number[]) => ({ id, t, maps: ps.map((p) => ({ p })) }) as unknown as SeriesPrediction;
        const match = (id: string, rounds: Array<[number, number]>, game?: "csgo") =>
            ({ id, maps: rounds.map((r) => ({ map: "Nuke", rounds: r })), ...(game ? { game } : {}) }) as unknown as EloMatch;
        const matchById = new Map([
            ["a", match("a", [[13, 7], [10, 13]])],
            ["b", match("b", [[16, 4]], "csgo")],
        ]);
        const samples = roundMarginSamples([pred("a", 100, [0.6, 0.55]), pred("b", 100, [0.7]), pred("a", 5, [0.6])], matchById, 50);
        expect(samples).toEqual([
            { p: 0.6, diff: 6 },
            { p: 0.55, diff: -3 },
        ]);
    });
});
