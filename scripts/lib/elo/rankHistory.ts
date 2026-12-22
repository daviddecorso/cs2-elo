import type { SeriesPrediction } from "./engine.ts";
import { publishRating } from "./publish.ts";

type Series = Pick<SeriesPrediction, "t" | "lineages" | "after" | "regionPriors">;

/** Published rating timelines per lineage id, oldest first. */
export const ratingTimelines = (predictions: readonly Series[]): Map<number, Array<{ t: number; rating: number }>> => {
    const timelines = new Map<number, Array<{ t: number; rating: number }>>();
    for (const s of predictions) {
        s.lineages.forEach((id, side) => {
            if (!timelines.has(id)) timelines.set(id, []);
            timelines.get(id)!.push({ t: s.t, rating: publishRating(s.after[side] + s.regionPriors[side]) });
        });
    }
    return timelines;
};

/** Rating after the last series strictly before `t`, or null if the lineage hadn't played by then. */
export const ratingAt = (timeline: ReadonlyArray<{ t: number; rating: number }> | undefined, t: number): number | null => {
    if (!timeline) return null;
    let rating: number | null = null;
    for (const point of timeline) {
        if (point.t >= t) break;
        rating = point.rating;
    }
    return rating;
};

/** 1-based ranks by rating, descending; null ratings get a null rank. */
export const rankRatings = (ratings: ReadonlyArray<number | null>): Array<number | null> => {
    const order = ratings
        .map((rating, i) => ({ rating, i }))
        .filter((x): x is { rating: number; i: number } => x.rating !== null)
        .sort((a, b) => b.rating - a.rating);
    const ranks: Array<number | null> = ratings.map(() => null);
    order.forEach(({ i }, rank) => (ranks[i] = rank + 1));
    return ranks;
};
