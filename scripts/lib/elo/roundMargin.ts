import type { SeriesPrediction } from "./engine.ts";
import type { EloMatch } from "./types.ts";

export interface RoundMarginSample {
    /** Pre-map win probability for side 0. */
    p: number;
    /** Raw round difference for side 0, overtime included. */
    diff: number;
}

/** A regulation map can't be won by more than 13 rounds, so the link saturates there. */
const MAX_MARGIN = 13;

const logit = (p: number) => {
    const q = Math.min(1 - 1e-6, Math.max(1e-6, p));
    return Math.log(q / (1 - q));
};

/** CS2 maps in [from, to] (unix seconds) with their pre-map p, joined to the feed's round scores by series id. */
export const roundMarginSamples = (
    predictions: SeriesPrediction[],
    matchById: Map<string, EloMatch>,
    from: number,
    to = Infinity
): RoundMarginSample[] => {
    const out: RoundMarginSample[] = [];
    for (const s of predictions) {
        if (s.t < from || s.t > to) continue;
        const match = matchById.get(s.id);
        if (!match || match.game === "csgo") continue;
        s.maps.forEach((m, i) => {
            const rounds = match.maps[i]?.rounds;
            if (rounds && rounds[0] + rounds[1] > 0) out.push({ p: m.p, diff: rounds[0] - rounds[1] });
        });
    }
    return out;
};

/** Expected signed round difference for side 0 on a map it wins with probability `p`: `13·tanh(slope·logit(p)/13)`. */
export const projectMargin = (p: number, slope: number): number => MAX_MARGIN * Math.tanh((slope * logit(p)) / MAX_MARGIN);

/** Least-squares `slope` for `projectMargin` (rounds per logit unit near a coin flip), by golden-section search. */
export const fitRoundMargin = (samples: RoundMarginSample[]): number => {
    if (samples.length === 0) return 0;
    const xs = samples.map((s) => logit(s.p));
    const sse = (slope: number) => samples.reduce((n, s, i) => n + (s.diff - MAX_MARGIN * Math.tanh((slope * xs[i]) / MAX_MARGIN)) ** 2, 0);
    const ratio = (Math.sqrt(5) - 1) / 2;
    let lo = 0;
    let hi = 20;
    for (let iter = 0; iter < 60; iter++) {
        const a = hi - ratio * (hi - lo);
        const b = lo + ratio * (hi - lo);
        if (sse(a) <= sse(b)) hi = b;
        else lo = a;
    }
    return (lo + hi) / 2;
};
