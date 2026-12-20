import { Tooltip } from "./ui.tsx";
import type { Rate } from "../war/types.ts";

const signed = (n: number) => (n > 0 ? `+${n.toFixed(2)}` : n.toFixed(2));

/** A per-100 rate, colored when its 90% interval excludes zero; the interval shows on hover. */
export const RateCell = ({ rate }: { rate?: Rate }) =>
    rate ? (
        <Tooltip content={`90% CI ${signed(rate.p5)} to ${signed(rate.p95)}`}>
            <span className={`tabular-nums ${rate.p5 > 0 ? "text-up" : rate.p95 < 0 ? "text-down" : "text-fg"}`}>
                {signed(rate.per100)}
            </span>
        </Tooltip>
    ) : (
        <span className="text-muted">–</span>
    );
