import { describe, expect, it } from "vitest";
import { PUBLISHED_RATING_OFFSET as O } from "./publish.ts";
import { strengthOfSchedule } from "./schedule.ts";

type Pair = [number, number];

describe("strengthOfSchedule", () => {
    const series = [
        { t: 5, lineages: [0, 1] as Pair, ratings: [500, 500] as Pair, regionPriors: [0, 0] as Pair },
        { t: 10, lineages: [0, 1] as Pair, ratings: [10, -20] as Pair, regionPriors: [0, 5] as Pair },
        { t: 20, lineages: [2, 0] as Pair, ratings: [40, 0] as Pair, regionPriors: [0, 0] as Pair },
    ];

    it("averages the opponent's published pre-series rating from either side", () => {
        const sos = strengthOfSchedule(series, 10, 1);
        expect(sos.get(0)).toEqual({ elo: O + (-15 + 40) / 2, series: 2 });
        expect(sos.get(1)).toEqual({ elo: O + 10, series: 1 });
        expect(sos.get(2)).toEqual({ elo: O, series: 1 });
    });

    it("drops lineages under the minimum series", () => {
        expect([...strengthOfSchedule(series, 10, 2).keys()]).toEqual([0]);
    });
});
