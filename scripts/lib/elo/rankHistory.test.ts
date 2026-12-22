import { describe, expect, it } from "vitest";
import { PUBLISHED_RATING_OFFSET } from "./publish.ts";
import { rankRatings, ratingAt, ratingTimelines } from "./rankHistory.ts";

describe("ratingTimelines", () => {
    it("records each side's published rating after every series", () => {
        const timelines = ratingTimelines([
            { t: 10, lineages: [0, 1], after: [10, -10], regionPriors: [0, 5] },
            { t: 20, lineages: [1, 2], after: [-4, 3], regionPriors: [5, 0] },
        ]);
        expect(timelines.get(1)).toEqual([
            { t: 10, rating: PUBLISHED_RATING_OFFSET - 5 },
            { t: 20, rating: PUBLISHED_RATING_OFFSET + 1 },
        ]);
        expect(timelines.get(2)).toHaveLength(1);
    });
});

describe("ratingAt", () => {
    const timeline = [
        { t: 10, rating: 1500 },
        { t: 20, rating: 1520 },
    ];
    it("takes the last rating strictly before t", () => {
        expect(ratingAt(timeline, 20)).toBe(1500);
        expect(ratingAt(timeline, 21)).toBe(1520);
    });
    it("is null before the first series or without a timeline", () => {
        expect(ratingAt(timeline, 10)).toBeNull();
        expect(ratingAt(undefined, 30)).toBeNull();
    });
});

describe("rankRatings", () => {
    it("ranks descending and skips nulls", () => {
        expect(rankRatings([1500, null, 1600, 1400])).toEqual([2, null, 1, 3]);
    });
});
