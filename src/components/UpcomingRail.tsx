import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { eloMatchesQuery } from "../data/queries.ts";
import type { ScheduledMatch } from "../elo/types.ts";
import { sortMatches } from "../utils/matches.ts";
import { TeamLogo } from "./TeamLogo.tsx";
import { labelClass } from "./ui.tsx";

const MAX_ITEMS = 10;

const isNotable = (m: ScheduledMatch): boolean =>
    (m.tier !== null && m.tier <= 2) ||
    m.sides.some((s) => (s.rank !== null && s.rank <= 30) || (s.vrsRank !== null && s.vrsRank <= 30));

const formatCompactTime = (t: number | null, dateExact: boolean): { text: string; tooltip?: string } => {
    if (t === null) return { text: "TBD" };
    const d = new Date(t * 1000);
    if (Number.isNaN(d.getTime())) return { text: "TBD" };
    const day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    if (!dateExact) return { text: day };
    const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    const utc = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false });
    return { text: `${day} · ${time}`, tooltip: `${utc} UTC` };
};

export const UpcomingRail = () => {
    const { data, isError } = useQuery(eloMatchesQuery);

    const matches = useMemo(() => {
        if (!data?.upcoming.length) return [];
        const notable = data.upcoming.filter(isNotable);
        const pool = notable.length > 0 ? notable : data.upcoming;
        return sortMatches(pool, "time", "asc", data.topRating).slice(0, MAX_ITEMS);
    }, [data]);

    if (isError || !data) return null;

    return (
        <aside
            aria-label="Upcoming matches"
            className="hidden xl:flex xl:flex-col xl:shrink-0 xl:w-60 2xl:w-64 sticky top-0 h-dvh bg-bg px-4 py-6 overflow-y-auto"
        >
            <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className={labelClass}>Upcoming</h2>
                <Link
                    to="/matches"
                    className="text-[11px] font-mono text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 rounded-sm"
                >
                    Matches &rarr;
                </Link>
            </div>

            {matches.length === 0 ? (
                <div className="text-xs font-mono text-muted py-4">No upcoming matches</div>
            ) : (
                <ul className="space-y-3.5">
                    {matches.map((m) => {
                        const { text: timeText, tooltip } = formatCompactTime(m.t, m.dateExact);
                        const p0 = Math.round(m.p * 100);
                        const p1 = 100 - p0;
                        const probs: [number, number] = [p0, p1];

                        return (
                            <li key={m.id}>
                                <Link
                                    to={`/matches?match=${encodeURIComponent(m.id)}`}
                                    className="group block rounded-sm -mx-2 px-2 py-1.5 transition-colors hover:bg-surface-2/60 focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-1"
                                >
                                    <div
                                        className="text-[11px] font-mono text-muted mb-1 truncate"
                                        title={tooltip}
                                    >
                                        {timeText}
                                    </div>
                                    <div className="space-y-1">
                                        {m.sides.map((side, i) => {
                                            const prob = probs[i];
                                            const favored = prob >= 50;
                                            return (
                                                <div
                                                    key={side.team}
                                                    className="flex items-center justify-between gap-2 text-xs leading-tight"
                                                >
                                                    <span className="flex items-center gap-1.5 min-w-0">
                                                        <TeamLogo team={side.team} size={14} />
                                                        <span className="truncate text-fg group-hover:text-fg">
                                                            {side.team}
                                                        </span>
                                                    </span>
                                                    <span
                                                        className={`font-mono tabular-nums shrink-0 ${
                                                            favored ? "text-fg/80" : "text-muted"
                                                        }`}
                                                    >
                                                        {prob}%
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </Link>
                            </li>
                        );
                    })}
                </ul>
            )}

            <div className="mt-auto pt-6 text-[10px] font-mono text-muted/80 leading-relaxed">
                Matches via{" "}
                <a
                    href="https://liquipedia.net/counterstrike/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-fg transition-colors"
                >
                    Liquipedia
                </a>{" "}
                (
                <a
                    href="https://creativecommons.org/licenses/by-sa/3.0/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-fg transition-colors"
                >
                    CC-BY-SA
                </a>
                )
            </div>
        </aside>
    );
};
