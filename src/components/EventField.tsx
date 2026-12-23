import { Link } from "react-router-dom";
import { Badge, Tooltip } from "./ui.tsx";
import { TeamLogo } from "./TeamLogo.tsx";
import { liquipediaUrl } from "../utils/liquipedia.ts";
import { percent, shortDate } from "../utils/format.ts";
import { teamPath } from "../utils/teams.ts";
import { useEventPages } from "../hooks/useEventPages.ts";
import { ASSUMED_LABEL, SOURCE_LABEL, byWin, listJoin, type EloEntry } from "../sim/calendar.ts";
import type { SeasonEvent } from "../sim/types.ts";

const TEAMS_SHOWN = 10;

/** Our event page when one exists, else the Liquipedia page, else plain text for a projected edition. */
export const EventName = ({ slug, name, liquipedia, className = "text-fg" }: { slug: string; name: string; liquipedia: string | null; className?: string }) => {
    const pages = useEventPages();
    if (pages.has(slug)) {
        return (
            <Link to={`/events/${slug}`} className={`${className} hover:text-accent hover:underline`}>
                {name}
            </Link>
        );
    }
    if (liquipedia === null) return <span className={className}>{name}</span>;
    return (
        <a href={liquipediaUrl(liquipedia)} target="_blank" rel="noopener noreferrer" className={`${className} hover:underline`}>
            {name}
        </a>
    );
};

export const StatusChip = ({ event }: { event: SeasonEvent }) => {
    const { projection } = event;
    if (projection) {
        return (
            <Tooltip
                content={`Not listed on Liquipedia yet. ${projection.editions} past editions, one every ${projection.gapDays} days; stepped from ${projection.lastPage.replace(/_/g, " ")} (${shortDate(projection.lastStart)}). Played in ${percent(projection.chance)} of runs, how often past projections like it came true.`}
            >
                <a href={liquipediaUrl(projection.lastPage)} target="_blank" rel="noopener noreferrer">
                    <Badge tone="heat">projected {percent(projection.chance)}</Badge>
                </a>
            </Tooltip>
        );
    }
    if (!event.simulated) {
        return (
            <Tooltip content={`Not simulated: ${event.reason ?? "no simulated format"}`}>
                <Badge>not simulated</Badge>
            </Tooltip>
        );
    }
    const estimated = event.assumed.filter((a) => a !== "format");
    if (estimated.length > 0) {
        const what = listJoin(estimated.map((a) => ASSUMED_LABEL[a]));
        return (
            <Tooltip content={`${what.charAt(0).toUpperCase()}${what.slice(1)} estimated from past editions`}>
                <Badge>estimated</Badge>
            </Tooltip>
        );
    }
    return null;
};

/** The likeliest winners, dimmed when they attend in under half of simulations. */
export const TeamGrid = ({ event, elo }: { event: SeasonEvent; elo: ReadonlyMap<string, EloEntry> }) => {
    if (event.field.length === 0) return <span className="text-muted">–</span>;
    const more = event.field.length - TEAMS_SHOWN;
    return (
        <ul className="flex flex-wrap gap-1">
            {byWin(event.field)
                .slice(0, TEAMS_SHOWN)
                .map((t) => {
                    const rating = elo.get(t.team);
                    return (
                        <li key={t.team}>
                            <Tooltip
                                hoverOnly
                                content={
                                    <span className="block space-y-0.5 font-mono text-[11px]">
                                        <span className="block font-sans font-medium">{t.team}</span>
                                        {rating && (
                                            <span className="block">
                                                Elo {Math.round(rating.rating)} #{rating.rank}
                                            </span>
                                        )}
                                        <span className="block">{SOURCE_LABEL[t.source]}</span>
                                        <span className="block">Attends {percent(t.attend)}</span>
                                        {event.simulated && <span className="block">Wins {percent(t.win ?? 0)}</span>}
                                    </span>
                                }
                            >
                                <Link
                                    to={teamPath(t.team)}
                                    aria-label={t.team}
                                    className={`flex size-8 items-center justify-center rounded border border-line/60 bg-surface-2 hover:border-accent ${t.attend < 0.5 ? "opacity-50" : ""}`}
                                >
                                    <TeamLogo team={t.team} size={22} />
                                </Link>
                            </Tooltip>
                        </li>
                    );
                })}
            {more > 0 && (
                <li>
                    <Link
                        to={`/events/${event.slug}`}
                        aria-label={`${more} more teams at ${event.name}`}
                        className="flex h-8 items-center px-1.5 text-[11px] font-mono text-muted hover:text-accent"
                    >
                        +{more}
                    </Link>
                </li>
            )}
        </ul>
    );
};
