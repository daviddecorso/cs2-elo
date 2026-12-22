import { describe, expect, it } from "vitest";
import { objectiveFor, teamLambda, type CostParams, type OptionCost } from "./travelCost.ts";

const cost = (net: number): OptionCost => ({ trip: Math.max(0, net), prize: 0, net, mainTrip: null, km: null, covered: false });
const costs = [cost(20_000), cost(2_000), cost(-5_000)];
const params = (model: CostParams["model"]): CostParams => ({ model, lambda: 400_000, cap: 15_000, covered: true });

describe("objectiveFor", () => {
    it("leaves the odds alone without a cost model", () => {
        expect(objectiveFor(params("none"), costs, 80, 0).value(0.3, [0, 1])).toBe(0.3);
    });

    it("subtracts net cost over the team's budget per invite point", () => {
        expect(objectiveFor(params("global"), costs, 80, 0).value(0.3, [0])).toBeCloseTo(0.3 - 20_000 / 400_000);
        expect(objectiveFor(params("global"), costs, 80, 0).value(0.3, [2])).toBe(0.3);
    });

    it("lets better and well-travelled teams pay more for the same odds", () => {
        expect(teamLambda(params("band"), 5, 0)).toBeGreaterThan(teamLambda(params("band"), 80, 0));
        expect(teamLambda(params("bandTeam"), 80, 0.5)).toBeGreaterThan(teamLambda(params("bandTeam"), 80, 0));
        expect(teamLambda(params("band"), 80, 0.5)).toBe(teamLambda(params("band"), 80, 0));
    });

    it("ranks any schedule over the cap below every schedule within it", () => {
        const o = objectiveFor(params("cap"), costs, 80, 0);
        expect(o.value(0.9, [0])).toBeLessThan(o.value(0, [1]));
        expect(o.value(0.3, [1])).toBe(0.3);
    });

    it("gates out options whose net cost the odds they add alone don't cover", () => {
        const o = objectiveFor(params("gate"), costs, 80, 0);
        expect(o.allowed(0, 0.01)).toBe(false);
        expect(o.allowed(0, 0.1)).toBe(true);
        expect(objectiveFor(params("global"), costs, 80, 0).allowed(0, 0)).toBe(true);
    });
});
