import type { SeriesPrediction } from "./engine.ts";
import { publishRating } from "./publish.ts";

type Series = Pick<SeriesPrediction, "t" | "lineages" | "ratings" | "regionPriors">;

/** Mean pre-series published opponent rating per lineage over series at or after `since`; lineages under `minSeries` are left out. */
export const strengthOfSchedule = (
    predictions: readonly Series[],
    since: number,
    minSeries: number
): Map<number, { elo: number; series: number }> => {
    const totals = new Map<number, { sum: number; series: number }>();
    for (const s of predictions) {
        if (s.t < since) continue;
        s.lineages.forEach((id, side) => {
            const opp = 1 - side;
            const total = totals.get(id) ?? { sum: 0, series: 0 };
            total.sum += publishRating(s.ratings[opp] + s.regionPriors[opp]);
            total.series++;
            totals.set(id, total);
        });
    }
    const out = new Map<number, { elo: number; series: number }>();
    for (const [id, { sum, series }] of totals) {
        if (series >= minSeries) out.set(id, { elo: sum / series, series });
    }
    return out;
};
