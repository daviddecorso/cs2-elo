import { Link } from "react-router-dom";
import { Tooltip } from "./ui.tsx";
import { playerPath } from "../utils/players.ts";
import { WAA_CREDIT, signed, waaRate } from "../war/players.ts";
import type { HltvGap, WarEstimate, WarPlayer, WarRate } from "../war/types.ts";

export const PlayerLink = ({ name }: { name: string }) => (
    <Link to={playerPath(name)} className="font-medium text-fg hover:text-accent transition-colors">
        {name}
    </Link>
);

const ciText = (lo: number, hi: number) => `90% CI ${signed(lo)} to ${signed(hi)}`;

export const WaaRateValue = ({ player }: { player: WarPlayer }) => {
    const est = player.metrics[WAA_CREDIT];
    const tone = est.per100P5 > 0 ? "text-up" : est.per100P95 < 0 ? "text-down" : "text-fg";
    return (
        <Tooltip content={`Unshrunk ${signed(est.per100)}, ${ciText(est.per100P5, est.per100P95)}`}>
            <span className={`font-semibold tabular-nums ${tone}`}>{signed(waaRate(player))}</span>
        </Tooltip>
    );
};

export const MapWinsValue = ({ est }: { est: WarEstimate }) => (
    <Tooltip content={ciText(est.waaP5, est.waaP95)}>
        <span className="tabular-nums text-fg">{signed(est.waa)}</span>
    </Tooltip>
);

export const RateValue = ({ est }: { est?: WarRate }) =>
    est ? (
        <Tooltip content={ciText(est.per100P5, est.per100P95)}>
            <span className="tabular-nums text-fg">{signed(est.per100)}</span>
        </Tooltip>
    ) : (
        <span className="text-muted">–</span>
    );

export const HltvGapValue = ({ gap }: { gap?: HltvGap | null }) =>
    gap ? (
        <Tooltip content={ciText(gap.zP5, gap.zP95)}>
            <span className={`tabular-nums ${gap.z > 0 ? "text-up" : gap.z < 0 ? "text-down" : "text-fg"}`}>{signed(gap.z)}</span>
        </Tooltip>
    ) : (
        <span className="text-muted">–</span>
    );
