import { Tooltip } from "./ui.tsx";

/** `production` colors high/low percentiles as up/down; `style` marks deviation from the 50th percentile in accent. */
type PercentileTone = "production" | "style";

export interface PercentileRowProps {
    label: string;
    pct: number;
    detail: string;
    value?: string;
    tone?: PercentileTone;
}

const toneState = (pct: number, tone: PercentileTone) => {
    const clamped = Math.max(0, Math.min(100, pct));
    return {
        clamped,
        high: tone === "production" && clamped >= 75,
        low: tone === "production" && clamped <= 25,
    };
};

/** `pct` runs 0 (lowest in the pool) to 100 (highest). `mirrored` puts 0 on the right. */
export const PercentileBar = ({
    label,
    pct,
    tone = "style",
    mirrored = false,
}: {
    label: string;
    pct: number;
    tone?: PercentileTone;
    mirrored?: boolean;
}) => {
    const { clamped, high, low } = toneState(pct, tone);
    const dotColor = high ? "bg-up" : low ? "bg-down" : "bg-accent";
    const fillColor = high ? "bg-up/35" : low ? "bg-down/35" : "bg-accent/35";
    const edge = mirrored ? "right" : "left";

    return (
        <span role="img" aria-label={`${label}: ${pct}th percentile`} className="relative h-3 flex items-center">
            <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-bg border border-line/70 overflow-clip">
                <span
                    className={`absolute inset-y-0 ${fillColor}`}
                    style={{
                        [edge]: `${tone === "style" ? Math.min(50, clamped) : 0}%`,
                        width: `${tone === "style" ? Math.abs(clamped - 50) : clamped}%`,
                    }}
                />
            </span>
            <span className="absolute left-1/2 top-0 bottom-0 w-px bg-muted/40" aria-hidden="true" />
            <span
                className={`absolute top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full border border-surface ${dotColor} ${
                    mirrored ? "translate-x-1/2" : "-translate-x-1/2"
                }`}
                style={{ [edge]: `${clamped}%` }}
            />
        </span>
    );
};

export const PercentileRow = ({ label, pct, detail, value, tone = "style" }: PercentileRowProps) => {
    const { high, low } = toneState(pct, tone);
    const numColor = high ? "text-up font-semibold" : low ? "text-down" : "text-fg";

    return (
        <div
            className={`grid ${
                value !== undefined ? "grid-cols-[minmax(8.25rem,auto)_3.5rem_1fr_2.25rem]" : "grid-cols-[minmax(8.25rem,auto)_1fr_2.25rem]"
            } items-center gap-3 py-1.5 px-1.5 -mx-1.5 rounded-xs hover:bg-surface/70 transition-colors text-xs`}
        >
            <Tooltip content={detail} className="min-w-0">
                <span className="text-fg truncate block">{label}</span>
            </Tooltip>
            {value !== undefined && (
                <span className="text-right font-mono tabular-nums text-[11px] text-muted truncate">{value}</span>
            )}
            <PercentileBar label={label} pct={pct} tone={tone} />
            <span className={`text-right font-mono tabular-nums ${numColor}`}>{pct}</span>
        </div>
    );
};
