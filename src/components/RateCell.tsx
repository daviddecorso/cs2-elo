import type { Rate } from "../war/types.ts";

const signed = (n: number) => (n > 0 ? `+${n.toFixed(2)}` : n.toFixed(2));

/** A per-100 rate, colored when its 90% interval excludes zero. */
export const RateCell = ({ rate }: { rate?: Rate }) =>
    rate ? (
        <span className={`tabular-nums ${rate.p5 > 0 ? "text-up" : rate.p95 < 0 ? "text-down" : "text-fg"}`}>
            {signed(rate.per100)}
        </span>
    ) : (
        <span className="text-muted">–</span>
    );
