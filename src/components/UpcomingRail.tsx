import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { eloMatchesQuery } from "../data/queries.ts";
import type { MatchSide, ScheduledMatch } from "../elo/types.ts";
import { compactProjection, isStillUpcoming, sortMatches } from "../utils/matches.ts";
import { useFavorites, useIsFavorite } from "../store/favorites.ts";
import { TeamLogo } from "./TeamLogo.tsx";
import { Label } from "./ui.tsx";

const MAX_UPCOMING = 6;
const MAX_RECENT = 5;

const isNotable = (m: ScheduledMatch): boolean =>
    (m.tier !== null && m.tier <= 2) ||
    m.sides.some((s) => (s.rank !== null && s.rank <= 30) || (s.vrsRank !== null && s.vrsRank <= 30));

const hasFavorite = (m: ScheduledMatch, favorites: readonly string[]) => m.sides.some((s) => favorites.includes(s.team));

/** Favorites' matches always make the cut and are kept ahead of the rest when the list is trimmed. */
const pickMatches = (
    matches: ScheduledMatch[],
    favorites: readonly string[],
    order: "asc" | "desc",
    topRating: number,
    max: number
) => {
    const shown = matches.filter((m) => isNotable(m) || hasFavorite(m, favorites));
    const pool = shown.length > 0 ? shown : matches;
    const ranked = [...pool.filter((m) => hasFavorite(m, favorites)), ...pool.filter((m) => !hasFavorite(m, favorites))];
    return sortMatches(ranked.slice(0, max), "time", order, topRating);
};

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

const RailSection = ({ title, link, children }: { title: string; link: { to: string; label: string }; children: ReactNode }) => (
    <section className="space-y-2">
        <div className="flex items-center justify-between pb-1.5 border-b border-line">
            <Label as="h2" tone="fg" weight="semibold">
                {title}
            </Label>
            <Link
                to={link.to}
                className="font-mono text-[10px] text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 rounded-sm"
            >
                {link.label} →
            </Link>
        </div>
        <ul className="space-y-1">{children}</ul>
    </section>
);

const MatchCard = ({
    to,
    meta,
    metaTooltip,
    projection,
    children,
}: {
    to: string;
    meta: string;
    metaTooltip?: string;
    projection?: string | null;
    children: ReactNode;
}) => (
    <li className="border-b border-line/40 last:border-b-0">
        <Link
            to={to}
            className="block p-2 rounded-sm hover:bg-surface-2 transition-colors focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-1"
        >
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-muted mb-1">
                <span className="truncate" title={metaTooltip}>
                    {meta}
                </span>
                {projection && (
                    <span className="shrink-0 tabular-nums" title="Projected score">
                        Proj. {projection}
                    </span>
                )}
            </div>
            {children}
        </Link>
    </li>
);

const SideRow = ({ side, value, emphasis }: { side: MatchSide; value: ReactNode; emphasis: "win" | "loss" | "neutral" }) => {
    const isFavorite = useIsFavorite(side.team);
    return (
    <div className="flex items-center justify-between gap-2 text-xs py-0.5">
        <span className="flex items-center gap-1.5 min-w-0">
            <TeamLogo team={side.team} size={16} className="shrink-0" />
            <span className={`truncate ${emphasis === "loss" ? "text-muted" : "text-fg"} ${emphasis === "win" ? "font-semibold" : ""}`}>
                {side.team}
            </span>
            {isFavorite && (
                <span className="text-heat text-[11px] leading-none" title="Favorite">
                    ★
                </span>
            )}
        </span>
        <span
            className={`font-mono text-[11px] tabular-nums shrink-0 ${
                emphasis === "win" ? "text-fg font-semibold" : "text-muted"
            }`}
        >
            {value}
        </span>
    </div>
    );
};

export const UpcomingRail = () => {
    const { data, isError } = useQuery(eloMatchesQuery);

    const favorites = useFavorites();

    const [now] = useState(() => Date.now());
    const upcoming = useMemo(() => {
        if (!data) return [];
        const open = data.upcoming.filter((m) => isStillUpcoming(m, now));
        return pickMatches(open, favorites, "asc", data.topRating, MAX_UPCOMING);
    }, [data, favorites, now]);
    const recent = useMemo(
        () => (data ? pickMatches(data.recent, favorites, "desc", data.topRating, MAX_RECENT) : []),
        [data, favorites]
    );

    if (isError || !data) return null;

    return (
        <div className="space-y-6 select-none">
            <RailSection title="Upcoming" link={{ to: "/matches", label: "Matches" }}>
                {upcoming.length === 0 ? (
                    <li className="text-xs font-mono text-muted py-4">No upcoming matches</li>
                ) : (
                    upcoming.map((m) => {
                        const { text, tooltip } = formatCompactTime(m.t, m.dateExact);
                        const p0 = Math.round(m.p * 100);
                        const probs = [p0, 100 - p0];
                        return (
                            <MatchCard
                                key={m.id}
                                to={`/matches?match=${encodeURIComponent(m.id)}`}
                                meta={text}
                                metaTooltip={tooltip}
                                projection={compactProjection(m)}
                            >
                                {m.sides.map((side, i) => (
                                    <SideRow key={side.team} side={side} value={`${probs[i]}%`} emphasis="neutral" />
                                ))}
                            </MatchCard>
                        );
                    })
                )}
            </RailSection>

            {recent.length > 0 && (
                <RailSection title="Recent results" link={{ to: "/matches?view=recent", label: "Results" }}>
                    {recent.map((m) => (
                        <MatchCard
                            key={m.id}
                            to={`/matches?view=recent&match=${encodeURIComponent(m.id)}`}
                            meta={`Final · ${m.eventName}`}
                        >
                            {m.sides.map((side, i) => (
                                <SideRow
                                    key={side.team}
                                    side={side}
                                    value={side.score ?? "–"}
                                    emphasis={m.winner === undefined ? "neutral" : m.winner === i ? "win" : "loss"}
                                />
                            ))}
                        </MatchCard>
                    ))}
                </RailSection>
            )}
        </div>
    );
};
