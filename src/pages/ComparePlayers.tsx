import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ComparePickers } from "../components/ComparePicker.tsx";
import { CompareRow, CompareRows } from "../components/CompareRow.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { PercentileBar } from "../components/PercentileRow.tsx";
import { TeamLink } from "../components/TeamLink.tsx";
import { Badge, EmptyState, Label, LoadingBar, PageHeader, Section } from "../components/ui.tsx";
import { clutchQuery, playerWarQuery, styleQuery } from "../data/queries.ts";
import { usePageTitle } from "../hooks/usePageTitle.ts";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { betterSide, comparePrompt } from "../utils/compare.ts";
import { playerPath } from "../utils/players.ts";
import { formatMapName } from "../war/heatmap.ts";
import { WAA_CREDIT, findPlayer, pct, rankPlayers, signed, styleValue, waaRate } from "../war/players.ts";
import { STAT_HINTS, STYLE_HINTS } from "../war/statHints.ts";
import type { PlayerWarData, StyleData, WarPlayer } from "../war/types.ts";

type Pair = readonly [WarPlayer, WarPlayer];

const sides = [0, 1] as const;

interface Metric {
    label: string;
    hint?: string;
    value: (player: WarPlayer) => number | null | undefined;
    format: (n: number) => string;
    caption?: (player: WarPlayer) => ReactNode;
    /** Set where a higher number reflects volume or resources rather than playing better. */
    neutral?: boolean;
}

const MetricRow = ({ metric: { label, hint, value, format, caption, neutral }, pair }: { metric: Metric; pair: Pair }) => {
    const values = pair.map(value);
    const [a, b] = values;
    const shownEqual = a != null && b != null && format(a) === format(b);
    const [left, right] = pair.map((player, i) => {
        const v = values[i];
        const note = caption?.(player);
        return (
            <>
                <span>{v == null ? "–" : format(v)}</span>
                {note && <span className="block text-[10px] font-normal text-muted">{note}</span>}
            </>
        );
    });
    return (
        <CompareRow label={label} hint={hint} left={left} right={right} better={neutral || shownEqual ? null : betterSide(a, b)} />
    );
};

const MetricRows = ({ metrics, pair }: { metrics: Metric[]; pair: Pair }) => (
    <CompareRows>
        {metrics
            .filter((m) => pair.some((p) => m.value(p) != null))
            .map((m) => (
                <MetricRow key={m.label} metric={m} pair={pair} />
            ))}
    </CompareRows>
);

const Overall = ({ pair, data }: { pair: Pair; data: PlayerWarData }) => {
    const { data: clutch } = useQuery(clutchQuery);
    const { igls, nonIgls } = rankPlayers(data);
    const waaRank = (player: WarPlayer) => {
        const pool = player.isIgl ? igls : nonIgls;
        const rank = pool.find((r) => r.player.steamid === player.steamid)?.rank;
        return rank && `#${rank} of ${pool.length} ${player.isIgl ? "IGLs" : "non-IGLs"}`;
    };
    const clutchFor = (player: WarPlayer) => clutch?.players.find((p) => p.steamid === player.steamid);
    const twoDecimals = (n: number) => n.toFixed(2);

    const metrics: Metric[] = [
        { label: `${data.metric} / 100`, hint: STAT_HINTS.perHundred, value: waaRate, format: signed, caption: waaRank },
        { label: "Map wins", hint: STAT_HINTS.mapWins, value: (p) => p.metrics[WAA_CREDIT].waa, format: signed },
        { label: "Usage", hint: STAT_HINTS.usage, value: (p) => p.metrics[WAA_CREDIT].usage?.per100, format: signed, neutral: true },
        { label: "Conversion", hint: STAT_HINTS.conversion, value: (p) => p.metrics[WAA_CREDIT].conversion?.per100, format: signed },
        { label: "HLTV 3.0", hint: STAT_HINTS.hltv3, value: (p) => p.rating3, format: twoDecimals },
        { label: "ADR", hint: STAT_HINTS.adr, value: (p) => p.adr, format: (n) => n.toFixed(1) },
        { label: "K/D", hint: STAT_HINTS.kd, value: (p) => p.kd, format: twoDecimals },
        {
            label: "Kills over expected",
            hint: "Gun duels won above what the matchups predict, per 100 duels.",
            value: (p) => p.killsAbovePer100,
            format: signed,
        },
        {
            label: "Clutch / 100",
            hint: STAT_HINTS.clutch,
            value: (p) => clutchFor(p)?.clutch.per100,
            format: signed,
            caption: (p) => {
                const row = clutchFor(p);
                return row && `${row.entries} clutches`;
            },
        },
        { label: "Rounds", value: (p) => p.rounds, format: (n) => n.toLocaleString("en-US"), neutral: true },
    ];

    return (
        <Section title="Overall">
            <MetricRows metrics={metrics} pair={pair} />
        </Section>
    );
};

const share = (label: string, hint: string, value: Metric["value"]): Metric => ({ label, hint, value, format: pct, neutral: true });

const PROFILE_METRICS: Metric[] = [
    share("AWP buy share", STAT_HINTS.awpShare, (p) => p.awpShare),
    share("Opening duel share", STAT_HINTS.entryShare, (p) => p.entryShare),
    share("Eco rounds", STAT_HINTS.equipShare, (p) => p.resources?.equipShare.eco),
    share("Force rounds", STAT_HINTS.equipShare, (p) => p.resources?.equipShare.force),
    share("Full buy rounds", STAT_HINTS.equipShare, (p) => p.resources?.equipShare.full),
    share("AWP rounds", STAT_HINTS.awpRounds, (p) => p.resources?.awpRate),
    share("Flash duels", STAT_HINTS.support, (p) => p.resources?.flashSupportShare),
    share("Smoke duels", STAT_HINTS.support, (p) => p.resources?.smokeSupportShare),
    share("Deaths traded", STAT_HINTS.tradedDeaths, (p) => p.resources?.tradedDeathRate),
];

const CtPositions = ({ pair }: { pair: Pair }) => {
    const played = new Map<string, number>();
    for (const m of pair.flatMap((p) => p.ctByMap)) played.set(m.map, (played.get(m.map) ?? 0) + m.maps);
    if (played.size === 0) return null;
    return (
        <Section title="CT positions">
            <CompareRows>
                {[...played]
                    .sort((a, b) => b[1] - a[1])
                    .map(([map]) => {
                        const [left, right] = pair.map((player) => {
                            const position = player.ctByMap.find((m) => m.map === map);
                            return position ? (
                                <>
                                    <span>{position.role}</span>
                                    <span className="block text-[10px] text-muted">{position.maps} maps</span>
                                </>
                            ) : (
                                "–"
                            );
                        });
                        return <CompareRow key={map} label={formatMapName(map)} left={left} right={right} />;
                    })}
            </CompareRows>
        </Section>
    );
};

const StyleSide = ({
    label,
    metricKey,
    entry,
    tone,
    mirrored,
}: {
    label: string;
    metricKey: string;
    entry?: { value: number; pct: number };
    tone: "production" | "style";
    mirrored: boolean;
}) => {
    if (!entry) return "–";
    return (
        <span className={`flex flex-col gap-1 sm:items-center sm:gap-3 ${mirrored ? "sm:flex-row" : "sm:flex-row-reverse"}`}>
            <span className={`sm:w-11 sm:shrink-0 ${mirrored ? "text-right" : "text-left"}`}>{styleValue(metricKey, entry.value)}</span>
            <span className="sm:flex-1 min-w-0">
                <PercentileBar label={label} pct={entry.pct} tone={tone} mirrored={mirrored} />
            </span>
        </span>
    );
};

const Style = ({ pair, data }: { pair: Pair; data: StyleData }) => {
    const rows = pair.map((player) => data.players.find((p) => p.steamid === player.steamid));
    if (!rows.some(Boolean)) return null;
    const [left, right] = pair;
    const mixedPools = (left.tRole === "AWPer") !== (right.tRole === "AWPer");
    const archetypes = rows.map((row) => (row?.archetype ? data.archetypes[row.archetype] : undefined));

    return (
        <Section title="Style">
            {mixedPools && (
                <div className="text-xs text-muted">
                    Style percentiles rank AWPers against AWPers and everyone else against non-AWPers, so these two are measured against
                    different pools.
                </div>
            )}
            {archetypes.some(Boolean) && (
                <CompareRows>
                    <CompareRow
                        label="Archetype"
                        left={archetypes[0] ? <span title={archetypes[0].description}>{archetypes[0].label}</span> : "–"}
                        right={archetypes[1] ? <span title={archetypes[1].description}>{archetypes[1].label}</span> : "–"}
                    />
                </CompareRows>
            )}
            {(["production", "style"] as const).map((group) => (
                <div key={group}>
                    <Label className="text-center">{group === "production" ? "Production" : "Style"}</Label>
                    <CompareRows>
                        {Object.entries(data.metrics)
                            .filter(([key, m]) => m.group === group && rows.some((row) => row?.values[key]))
                            .map(([key, m]) => {
                                const [a, b] = sides.map((i) => (
                                    <StyleSide
                                        label={m.label}
                                        metricKey={key}
                                        entry={rows[i]?.values[key]}
                                        tone={group}
                                        mirrored={i === 0}
                                    />
                                ));
                                return (
                                    <CompareRow
                                        key={key}
                                        label={m.label}
                                        hint={[STYLE_HINTS[key], m.unit].filter(Boolean).join("\n")}
                                        left={a}
                                        right={b}
                                        better={
                                            group === "production" ? betterSide(rows[0]?.values[key]?.value, rows[1]?.values[key]?.value) : null
                                        }
                                    />
                                );
                            })}
                    </CompareRows>
                </div>
            ))}
            <div className="text-xs text-muted">
                Bars are percentiles that grow out from the center column. Production fills from the lowest; style fills from the role median.
            </div>
        </Section>
    );
};

const Details = ({ player }: { player: WarPlayer }) => (
    <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            {player.lpTeam ? <TeamLink team={player.lpTeam} logoSize={20} /> : <span>No current team</span>}
            <Badge>{player.tRole} (T)</Badge>
            <Badge>{player.ctRole} (CT)</Badge>
            {player.isIgl && <Badge tone="accent">IGL</Badge>}
        </div>
        <Link to={playerPath(player.name)} className="block text-xs font-mono text-accent hover:underline">
            Player page →
        </Link>
    </div>
);

export const ComparePlayers = () => {
    const [params, setParams] = useQueryParams();
    const { data, isLoading, error } = useQuery(playerWarQuery);
    const { data: style } = useQuery(styleQuery);
    const requested = [params.get("a"), params.get("b")] as const;
    const [left, right] = requested.map((name) => (name === null ? undefined : findPlayer(data?.players ?? [], name)));
    const prompt = comparePrompt("player", requested, [left?.name, right?.name]);
    usePageTitle(left && right && !prompt ? `${left.name} vs ${right.name}` : "Compare players");

    if (isLoading) return <LoadingBar label="Loading players…" />;
    if (error || !data) {
        return (
            <EmptyState className="text-down">
                Error loading players: {error instanceof Error ? error.message : "Unknown error"}
            </EmptyState>
        );
    }

    const pair = !prompt && left && right ? ([left, right] as const) : null;

    return (
        <div className="space-y-10">
            <PageHeader title="Compare players" />
            <ComparePickers
                kind="player"
                selected={[left?.name, right?.name]}
                onChange={(a, b) => setParams({ a, b })}
                details={[left && <Details player={left} />, right && <Details player={right} />]}
            />
            {!pair ? (
                <EmptyState>{prompt}</EmptyState>
            ) : (
                <>
                    <Overall pair={pair} data={data} />
                    <Section title="Profile">
                        <MetricRows metrics={PROFILE_METRICS} pair={pair} />
                    </Section>
                    <CtPositions pair={pair} />
                    {style && <Style pair={pair} data={style} />}
                    <div className="space-y-1">
                        <LiquipediaCredit what="Team, roster and player page data" />
                        <div className="text-xs text-muted">Match demos from HLTV.org, parsed with awpy.</div>
                    </div>
                </>
            )}
        </div>
    );
};
