import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { BracketSlot, LiveBracketMap, LiveBracketMatch, LiveBracketOpponent, LiveBracketStage, StageBracket } from "../sim/types.ts";
import { TeamLogo } from "./TeamLogo.tsx";
import { Tooltip } from "./ui.tsx";
import { percent } from "../utils/format.ts";
import {
    byRound,
    FIXED,
    liveByRound,
    liveRoundHeader,
    matchHasTeam,
    record,
    swissRoundModel,
    type DestinationCarrier,
    type DestinationInfo,
    type TeamRoundStatus,
} from "./bracketModel.ts";

const CANDIDATES = 4;

interface Selection {
    selected: string | null;
    onSelect: (team: string) => void;
}

const TeamName = ({
    team,
    selected,
    onSelect,
    className = "",
    title,
}: { team: string; className?: string; title?: string } & Selection) => (
    <button
        type="button"
        onClick={() => onSelect(team)}
        title={title}
        className={`min-w-0 truncate text-left rounded-sm px-1 -mx-1 cursor-pointer hover:text-accent inline-flex items-center gap-1.5 ${
            team === selected ? "bg-accent/15 text-accent" : ""
        } ${className}`}
    >
        <TeamLogo team={team} size={16} />
        <span className="truncate">{team}</span>
    </button>
);

const Played = ({ result, ...sel }: { result: NonNullable<BracketSlot["results"]>[number] } & Selection) => (
    <div className="space-y-0.5">
        {result.teams.map((team, i) => (
            <div key={team} className="flex items-center justify-between gap-2">
                <TeamName team={team} {...sel} title={team} className={i === result.winner ? "font-medium text-fg" : "text-muted"} />
                <span className={i === result.winner ? "text-up" : "text-muted/50"}>{i === result.winner ? "W" : "L"}</span>
            </div>
        ))}
    </div>
);

const Pairing = ({ teams, slot, ...sel }: { teams: [string, string]; slot: BracketSlot } & Selection) => (
    <div className="space-y-0.5">
        {teams.map((team) => (
            <div key={team} className="flex items-center justify-between gap-2">
                <TeamName team={team} {...sel} title={team} className="text-fg" />
                <span className="text-muted">{percent(slot.teams.find((t) => t.team === team)?.win ?? 0)}</span>
            </div>
        ))}
    </div>
);

const DestinationTooltip = ({
    team,
    destinations,
    round,
}: {
    team: string;
    destinations: DestinationInfo[];
    round: number;
}) => (
    <div className="space-y-1.5 text-xs font-mono">
        <div className="font-semibold text-fg border-b border-line pb-1">
            {team} · Round {round}
        </div>
        <div className="space-y-0.5">
            {destinations.map((d) => (
                <div key={d.label} className="flex items-center justify-between gap-3">
                    <span className={d.isCurrent ? "text-fg font-medium" : "text-muted"}>{d.label}</span>
                    <span className="tabular-nums text-fg">
                        {percent(d.p)}
                        {d.win !== undefined && d.win > 0 && (
                            <span className="text-muted text-[10px] ml-1">({percent(d.win)} win)</span>
                        )}
                    </span>
                </div>
            ))}
        </div>
    </div>
);

const Candidates = ({
    teams,
    round,
    teamStatusMap,
    ...sel
}: {
    teams: Array<{ team: string; here: number; win: number }>;
    round: number;
    teamStatusMap: Map<string, DestinationCarrier>;
} & Selection) => (
    <table className="w-full">
        <thead>
            <tr className="text-muted/70 text-[10px] uppercase tracking-wider">
                <th className="text-left font-normal">Team</th>
                <th className="text-right font-normal">Here</th>
                <th className="text-right font-normal pl-2">Wins</th>
            </tr>
        </thead>
        <tbody>
            {teams.map((t) => (
                <tr key={t.team}>
                    <td className="max-w-0 w-full">
                        <Tooltip
                            content={
                                <DestinationTooltip
                                    team={t.team}
                                    destinations={teamStatusMap.get(t.team)?.destinations ?? []}
                                    round={round}
                                />
                            }
                            hoverOnly
                            className="block min-w-0"
                        >
                            <TeamName team={t.team} {...sel} className="block text-fg" />
                        </Tooltip>
                    </td>
                    <td className="text-right text-muted">{percent(t.here)}</td>
                    <td className="text-right text-muted pl-2">{percent(t.win)}</td>
                </tr>
            ))}
        </tbody>
    </table>
);

const cardClass = (highlighted: boolean) =>
    `rounded-sm border bg-surface p-2 text-xs font-mono space-y-1.5 ${
        highlighted ? "border-accent/60" : "border-line"
    }`;

const slotLabel = (slot: BracketSlot): string => {
    const id = slot.id.toLowerCase();
    if (id === "gf") return "Grand Final";
    if (id === "f") return "Final";
    if (id === "uf") return "Upper Final";
    if (id === "lf") return "Lower Final";
    if (id === "tp") return "3rd Place Match";
    if (id.startsWith("qf")) return `Quarterfinal ${id.slice(2)}`;
    if (id.startsWith("sf")) return `Semifinal ${id.slice(2)}`;
    if (id.startsWith("u")) return `Upper ${id.toUpperCase()}`;
    if (id.startsWith("l")) return `Lower ${id.toUpperCase()}`;
    return slot.id.toUpperCase();
};

interface TeamElimStatus extends DestinationCarrier {
    bestSlotId: string | null;
}

const matchCandidates = (
    slot: BracketSlot,
    roundModel: Map<string, TeamElimStatus>
) => {
    const preferred = slot.teams.filter(
        (t) => roundModel.get(t.team)?.bestSlotId === slot.id
    );
    const candidates = preferred.slice(0, CANDIDATES);
    if (candidates.length < 2) {
        const existing = new Set(candidates.map((t) => t.team));
        for (const t of slot.teams) {
            if (!existing.has(t.team)) {
                candidates.push(t);
                existing.add(t.team);
                if (candidates.length >= 2) break;
            }
        }
    }
    return candidates;
};

const MatchCard = ({
    slot,
    teamStatusMap,
    ...sel
}: {
    slot: BracketSlot;
    teamStatusMap: Map<string, TeamElimStatus>;
} & Selection) => {
    const [likely] = slot.matchups;
    const isFixed = Boolean(likely && likely.p >= FIXED);
    const candidates = slot.results || isFixed ? [] : matchCandidates(slot, teamStatusMap);

    const isSelected = Boolean(
        sel.selected &&
            (slot.results?.some((r) => r.teams.includes(sel.selected!)) ||
                (isFixed && likely.teams.includes(sel.selected!)) ||
                candidates.some((t) => t.team === sel.selected))
    );

    return (
        <div className={`w-56 ${cardClass(isSelected)}`}>
            <div className="flex justify-between text-[10px] uppercase tracking-wider text-muted/70">
                <span>Bo{slot.bestOf}</span>
                {slot.reach < FIXED && <span>Played in {percent(slot.reach)}</span>}
            </div>
            {slot.results ? (
                <Played result={slot.results[0]} {...sel} />
            ) : isFixed ? (
                <Pairing teams={likely.teams} slot={slot} {...sel} />
            ) : (
                <>
                    {likely && (
                        <div className="text-muted">
                            Likeliest: {likely.teams.join(" v ")} <span className="text-fg">{percent(likely.p)}</span>
                        </div>
                    )}
                    {candidates.length > 0 && (
                        <Candidates
                            teams={candidates}
                            round={slot.round}
                            teamStatusMap={teamStatusMap}
                            {...sel}
                        />
                    )}
                </>
            )}
        </div>
    );
};

const eliminationRoundModel = (stage: StageBracket) => {
    const rounds = byRound(stage.slots);
    const roundTeams = new Map<number, Map<string, TeamElimStatus>>();

    const allTeams = new Set<string>();
    for (const s of stage.slots) {
        for (const t of s.teams) allTeams.add(t.team);
        if (s.results) for (const r of s.results) for (const t of r.teams) allTeams.add(t);
        for (const m of s.matchups) for (const t of m.teams) allTeams.add(t);
    }

    for (const [round, currentSlots] of rounds) {
        const teamMap = new Map<string, TeamElimStatus>();

        for (const team of allTeams) {
            let hereSum = 0;
            const dests: Array<{ label: string; p: number; win?: number; key: string }> = [];
            let bestSlotId: string | null = null;
            let maxHere = 0;

            for (const s of currentSlots) {
                const t = s.teams.find((x) => x.team === team);
                if (t && t.here >= 0.005) {
                    hereSum += t.here;
                    dests.push({ label: slotLabel(s), p: t.here, win: t.win, key: s.id });
                    if (t.here > maxHere) {
                        maxHere = t.here;
                        bestSlotId = s.id;
                    }
                }
            }

            const eliminated = Math.max(0, 1 - hereSum);
            if (eliminated >= 0.005 && dests.length > 0) {
                dests.push({ label: "Eliminated", p: eliminated, key: "elim" });
            }

            dests.sort((a, b) => b.p - a.p);
            const destinations = dests.map((d) => ({
                ...d,
                isCurrent: d.key === bestSlotId,
            }));

            if (bestSlotId) teamMap.set(team, { bestSlotId, destinations });
        }
        roundTeams.set(round, teamMap);
    }

    return roundTeams;
};

const Elimination = ({ stage, ...sel }: { stage: StageBracket } & Selection) => {
    const roundModel = useMemo(() => eliminationRoundModel(stage), [stage]);
    const upper = stage.slots.filter((s) => s.lane === "upper");
    const lower = stage.slots.filter((s) => s.lane === "lower");
    const labelled = lower.length > 1;
    const lanes = [
        { name: "Upper bracket", slots: upper },
        { name: labelled ? "Lower bracket" : "", slots: lower },
    ].filter((l) => l.slots.length);

    return (
        <div className="space-y-6">
            {lanes.map((lane) => (
                <div key={lane.name || "lower"} className="space-y-2">
                    {labelled && <div className="text-[11px] font-mono uppercase tracking-wider text-muted">{lane.name}</div>}
                    <div className="flex gap-4 w-max">
                        {byRound(lane.slots).map(([round, slots]) => {
                            const teamStatusMap = roundModel.get(round) ?? new Map<string, TeamElimStatus>();
                            return (
                                <div key={round} className="flex flex-col justify-around gap-3">
                                    {slots.map((s) => (
                                        <MatchCard
                                            key={s.id}
                                            slot={s}
                                            teamStatusMap={teamStatusMap}
                                            {...sel}
                                        />
                                    ))}
                                </div>
                            );
                        })}
                    </div>
                </div>
            ))}
        </div>
    );
};

const wins = (slot: BracketSlot) => Number(record(slot).split("-")[0]);

const StatusCard = ({
    title,
    badge,
    teams,
    round,
    teamStatusMap,
    isSelected,
    ...sel
}: {
    title: string;
    badge?: string;
    teams: Array<{ team: string; p: number }>;
    round: number;
    teamStatusMap: Map<string, TeamRoundStatus>;
    isSelected: boolean;
} & Selection) => (
    <div className={`w-56 ${cardClass(isSelected)}`}>
        <div className="flex justify-between text-[10px] uppercase tracking-wider text-muted/70">
            <span className={title === "Qualified" ? "text-up font-medium" : "text-muted font-medium"}>{title}</span>
            {badge && <span>{badge}</span>}
        </div>
        <table className="w-full">
            <thead>
                <tr className="text-muted/70 text-[10px] uppercase tracking-wider">
                    <th className="text-left font-normal">Team</th>
                    <th className="text-right font-normal">Odds</th>
                </tr>
            </thead>
            <tbody>
                {teams.map((t) => (
                    <tr key={t.team}>
                        <td className="max-w-0 w-full">
                            <Tooltip
                                content={
                                    <DestinationTooltip
                                        team={t.team}
                                        destinations={teamStatusMap.get(t.team)?.destinations ?? []}
                                        round={round}
                                    />
                                }
                                hoverOnly
                                className="block min-w-0"
                            >
                                <TeamName team={t.team} {...sel} className="block text-fg" />
                            </Tooltip>
                        </td>
                        <td className="text-right text-muted">{percent(t.p)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
);

const SwissPool = ({
    slot,
    round,
    teamStatusMap,
    ...sel
}: {
    slot: BracketSlot;
    round: number;
    teamStatusMap: Map<string, TeamRoundStatus>;
} & Selection) => {
    const fixed = slot.results ? [] : slot.matchups.filter((m) => m.p >= FIXED);
    const pinned = new Set(fixed.flatMap((m) => m.teams));
    const openTeams = slot.teams.filter(
        (t) => !pinned.has(t.team) && teamStatusMap.get(t.team)?.bestKey === slot.id
    );

    const isSelected = Boolean(
        sel.selected &&
            (slot.results?.some((r) => r.teams.includes(sel.selected!)) ||
                fixed.some((m) => m.teams.includes(sel.selected!)) ||
                openTeams.some((t) => t.team === sel.selected))
    );

    return (
        <div className={`w-56 ${cardClass(isSelected)}`}>
            <div className="flex justify-between text-[10px] uppercase tracking-wider text-muted/70">
                <span className="text-fg">{record(slot)}</span>
                <span>Bo{slot.bestOf}</span>
            </div>
            {slot.results?.map((r) => <Played key={r.teams.join("|")} result={r} {...sel} />)}
            {fixed.map((m) => (
                <Pairing key={m.teams.join("|")} teams={m.teams} slot={slot} {...sel} />
            ))}
            {!slot.results && openTeams.length > 0 && (
                <Candidates teams={openTeams} round={round} teamStatusMap={teamStatusMap} {...sel} />
            )}
        </div>
    );
};

const Swiss = ({ stage, ...sel }: { stage: StageBracket } & Selection) => {
    const roundModel = useMemo(() => swissRoundModel(stage), [stage]);
    const rounds = byRound(stage.slots);

    return (
        <div className="flex gap-4 w-max items-start">
            {rounds.map(([round, slots]) => {
                const teamStatusMap = roundModel.get(round) ?? new Map<string, TeamRoundStatus>();

                const qualifiedTeams: Array<{ team: string; p: number }> = [];
                const eliminatedTeams: Array<{ team: string; p: number }> = [];

                for (const [team, status] of teamStatusMap) {
                    if (status.bestKey === "adv") {
                        const d = status.destinations.find((x) => x.key === "adv");
                        if (d) qualifiedTeams.push({ team, p: d.p });
                    } else if (status.bestKey === "elim") {
                        const d = status.destinations.find((x) => x.key === "elim");
                        if (d) eliminatedTeams.push({ team, p: d.p });
                    }
                }

                qualifiedTeams.sort((a, b) => b.p - a.p);
                eliminatedTeams.sort((a, b) => b.p - a.p);

                return (
                    <div key={round} className="space-y-3">
                        <div className="text-[11px] font-mono uppercase tracking-wider text-muted">Round {round}</div>
                        {qualifiedTeams.length > 0 && (
                            <StatusCard
                                title="Qualified"
                                badge={round === 4 ? "3-0" : undefined}
                                teams={qualifiedTeams}
                                round={round}
                                teamStatusMap={teamStatusMap}
                                isSelected={Boolean(sel.selected && qualifiedTeams.some((t) => t.team === sel.selected))}
                                {...sel}
                            />
                        )}
                        {[...slots]
                            .sort((a, b) => wins(b) - wins(a))
                            .map((s) => (
                                <SwissPool
                                    key={s.id}
                                    slot={s}
                                    round={round}
                                    teamStatusMap={teamStatusMap}
                                    {...sel}
                                />
                            ))}
                        {eliminatedTeams.length > 0 && (
                            <StatusCard
                                title="Eliminated"
                                badge={round === 4 ? "0-3" : undefined}
                                teams={eliminatedTeams}
                                round={round}
                                teamStatusMap={teamStatusMap}
                                isSelected={Boolean(sel.selected && eliminatedTeams.some((t) => t.team === sel.selected))}
                                {...sel}
                            />
                        )}
                    </div>
                );
            })}
        </div>
    );
};

export const Bracket = ({ stage, ...sel }: { stage: StageBracket } & Selection) => {
    if (stage.format === "round_robin") {
        return <p className="text-xs font-mono text-muted">No bracket view for round-robin stages.</p>;
    }
    return (
        <div className="overflow-x-auto pb-2">
            {stage.format === "swiss" ? <Swiss stage={stage} {...sel} /> : <Elimination stage={stage} {...sel} />}
        </div>
    );
};

interface ConnectorSegment {
    key: string;
    d: string;
    highlighted: boolean;
}

const MapScoresTooltip = ({ maps, opponents }: { maps: LiveBracketMap[]; opponents: [LiveBracketOpponent, LiveBracketOpponent] }) => (
    <div className="space-y-1 text-xs font-mono">
        <div className="font-semibold text-fg border-b border-line pb-1">
            {opponents[0].team ?? opponents[0].label ?? "TBD"} vs {opponents[1].team ?? opponents[1].label ?? "TBD"}
        </div>
        {maps.map((m, i) => (
            <div key={`${m.map}-${i}`} className="flex items-center justify-between gap-4">
                <span className="text-muted">{m.map}</span>
                <span className="tabular-nums">
                    <span className={m.winner === 0 ? "text-up font-medium" : "text-fg"}>{m.scores[0]}</span>
                    <span className="text-muted/60 mx-0.5">–</span>
                    <span className={m.winner === 1 ? "text-up font-medium" : "text-fg"}>{m.scores[1]}</span>
                </span>
            </div>
        ))}
    </div>
);

const LiveOpponentRow = ({
    opponent,
    index,
    match,
    ...sel
}: {
    opponent: LiveBracketOpponent;
    index: 0 | 1;
    match: LiveBracketMatch;
} & Selection) => {
    const isWinner = match.finished && match.winner === index;
    const isLoser = match.finished && match.winner !== null && match.winner !== index;

    let rightText: string | null = null;
    let rightClass = "text-muted";
    if (match.finished) {
        if (opponent.status && opponent.score === null) {
            rightText = opponent.status;
            rightClass = isWinner ? "text-up font-medium" : "text-muted/60";
        } else if (opponent.score !== null) {
            rightText = String(opponent.score);
            rightClass = isWinner ? "text-up font-semibold" : "text-muted/60";
        }
    } else if (match.odds) {
        rightText = percent(match.odds[index]);
        rightClass = "text-muted";
    }

    return (
        <div data-slot={`${match.id}:${index}`} className="flex items-center justify-between gap-2 min-h-[20px]">
            {opponent.team ? (
                <TeamName
                    team={opponent.team}
                    {...sel}
                    title={opponent.team}
                    className={isWinner ? "font-medium text-fg" : isLoser ? "text-muted" : "text-fg"}
                />
            ) : (
                <span className="min-w-0 truncate text-muted/60 italic">{opponent.label ?? "TBD"}</span>
            )}
            {rightText !== null && <span className={`tabular-nums shrink-0 ${rightClass}`}>{rightText}</span>}
        </div>
    );
};

const shortDate = (date: string) => {
    const parts = date.split(" ");
    const day = parts[0]?.slice(5) ?? date;
    const time = parts[1];
    return time ? `${day} ${time}` : day;
};

const LiveMatchCard = ({ match, ...sel }: { match: LiveBracketMatch } & Selection) => {
    const highlighted = matchHasTeam(match, sel.selected);
    const body = (
        <div className="space-y-0.5">
            <LiveOpponentRow opponent={match.opponents[0]} index={0} match={match} {...sel} />
            <LiveOpponentRow opponent={match.opponents[1]} index={1} match={match} {...sel} />
        </div>
    );

    return (
        <div data-match-id={match.id} className={`w-56 relative z-10 ${cardClass(highlighted)}`}>
            <div className="flex justify-between text-[10px] uppercase tracking-wider text-muted/70">
                <span>Bo{match.bestOf}</span>
                {match.walkover ? (
                    <span>FF</span>
                ) : match.finished && match.maps ? (
                    <Tooltip content={<MapScoresTooltip maps={match.maps} opponents={match.opponents} />} hoverOnly>
                        <span className="cursor-default underline decoration-dotted underline-offset-2">
                            {match.maps.length} {match.maps.length === 1 ? "map" : "maps"}
                        </span>
                    </Tooltip>
                ) : !match.finished && match.date ? (
                    <span className="tabular-nums">{shortDate(match.date)} UTC</span>
                ) : null}
            </div>
            {body}
        </div>
    );
};

const LiveLane = ({
    stage,
    lane,
    title,
    matches,
    ...sel
}: {
    stage: LiveBracketStage;
    lane: "upper" | "lower";
    title?: string;
    matches: LiveBracketMatch[];
} & Selection) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [connectors, setConnectors] = useState<ConnectorSegment[]>([]);
    const rounds = useMemo(() => liveByRound(matches), [matches]);
    const byId = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);

    useLayoutEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const compute = () => {
            const root = container.getBoundingClientRect();
            const next: ConnectorSegment[] = [];
            for (const target of matches) {
                if (!target.feeds) continue;
                for (const feed of target.feeds) {
                    const source = byId.get(feed.from);
                    if (!source) continue;
                    const fromEl = container.querySelector<HTMLElement>(`[data-match-id="${CSS.escape(source.id)}"]`);
                    const toEl = container.querySelector<HTMLElement>(`[data-slot="${CSS.escape(`${target.id}:${feed.slot}`)}"]`);
                    if (!fromEl || !toEl) continue;
                    const a = fromEl.getBoundingClientRect();
                    const b = toEl.getBoundingClientRect();
                    const x1 = a.right - root.left;
                    const y1 = a.top + a.height / 2 - root.top;
                    const x2 = b.left - root.left - 8;
                    const y2 = b.top + b.height / 2 - root.top;
                    if (x2 <= x1) continue;
                    const midX = x1 + (x2 - x1) / 2;
                    const highlighted = Boolean(sel.selected && matchHasTeam(source, sel.selected) && matchHasTeam(target, sel.selected));
                    next.push({
                        key: `${source.id}->${target.id}:${feed.slot}`,
                        d: `M ${x1} ${y1} H ${midX} V ${y2} H ${x2 + 8}`,
                        highlighted,
                    });
                }
            }
            setConnectors(next);
        };

        compute();
        if (typeof ResizeObserver === "undefined") return;
        const ro = new ResizeObserver(compute);
        ro.observe(container);
        return () => ro.disconnect();
    }, [matches, byId, sel.selected]);

    return (
        <div className="space-y-2">
            {title && <div className="text-[11px] font-mono uppercase tracking-wider text-muted">{title}</div>}
            <div ref={containerRef} className="relative flex gap-8 w-max">
                {connectors.length > 0 && (
                    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 w-full h-full overflow-visible">
                        {connectors.map((c) => (
                            <path
                                key={c.key}
                                d={c.d}
                                fill="none"
                                strokeWidth={c.highlighted ? 1.5 : 1}
                                className={c.highlighted ? "stroke-accent" : "stroke-line"}
                            />
                        ))}
                    </svg>
                )}
                {rounds.map(([round, roundMatches]) => (
                    <div key={round} className="flex flex-col gap-2">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-muted/70">
                            {liveRoundHeader(stage, lane, round, rounds.length)}
                        </div>
                        <div className="flex-1 flex flex-col justify-around gap-3">
                            {roundMatches.map((m) => (
                                <LiveMatchCard key={m.id} match={m} {...sel} />
                            ))}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
};

export const LiveBracket = ({ stage, ...sel }: { stage: LiveBracketStage } & Selection) => {
    const upper = useMemo(() => stage.matches.filter((m) => m.lane === "upper"), [stage.matches]);
    const lower = useMemo(() => stage.matches.filter((m) => m.lane === "lower"), [stage.matches]);
    const third = useMemo(() => stage.matches.filter((m) => m.lane === "third"), [stage.matches]);
    const hasLower = lower.length > 0;

    return (
        <div className="overflow-x-auto pb-2">
            <div className="space-y-6 w-max">
                {upper.length > 0 && (
                    <LiveLane
                        stage={stage}
                        lane="upper"
                        title={hasLower ? "Upper bracket" : undefined}
                        matches={upper}
                        {...sel}
                    />
                )}
                {hasLower && (
                    <LiveLane stage={stage} lane="lower" title="Lower bracket" matches={lower} {...sel} />
                )}
                {third.length > 0 && (
                    <div className="space-y-2">
                        <div className="text-[11px] font-mono uppercase tracking-wider text-muted">3rd place match</div>
                        <div className="flex gap-4">
                            {third.map((m) => (
                                <LiveMatchCard key={m.id} match={m} {...sel} />
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};
