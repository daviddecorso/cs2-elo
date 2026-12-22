import { Suspense, lazy, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";

const MapTendencies = lazy(() => import("../components/heatmap/MapTendencies.tsx"));
const PlayerProtocols = lazy(() => import("../components/protocols/PlayerProtocols.tsx"));
import { Badge, EmptyState, Label, LoadingBar, PageHeader, Section, StatTile, Tooltip } from "../components/ui.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { PercentileRow } from "../components/PercentileRow.tsx";
import { RateCell } from "../components/RateCell.tsx";
import { TeamLink } from "../components/TeamLink.tsx";
import { HltvGapValue, MapWinsValue, PlayerLink, RateValue, WaaRateValue } from "../components/WarValues.tsx";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { formatMapName } from "../war/heatmap.ts";
import { WAA_CREDIT, rankPlayers, signed } from "../war/players.ts";
import { STAT_HINTS, STYLE_HINTS } from "../war/statHints.ts";
import { clutchQuery, heatmapIndexQuery, playerWarQuery, styleQuery } from "../data/queries.ts";
import { liquipediaUrl } from "../utils/liquipedia.ts";
import type { PlayerWarData, StyleComp, StyleData, StyleMetric, StylePlayer, WarPlayer } from "../war/types.ts";

const pct = (n: number | null) => (n === null ? "–" : `${Math.round(n * 100)}%`);

const findPlayer = (players: WarPlayer[], param: string) =>
    players.find((p) => p.name === param) ??
    players.find((p) => p.name.toLowerCase() === param.toLowerCase()) ??
    players.find((p) => p.steamid === param);

const ProfileRow = ({ label, hint, children }: { label: React.ReactNode; hint?: string; children: React.ReactNode }) => (
    <div className="flex items-baseline justify-between gap-3 py-1">
        <dt className="text-xs text-muted shrink-0">{hint ? <Tooltip content={hint}>{label}</Tooltip> : label}</dt>
        <dd className="text-xs font-mono tabular-nums text-fg text-right min-w-0 truncate">{children}</dd>
    </div>
);

const BreakdownCell = ({ label, hint, value }: { label: string; hint: string; value: React.ReactNode }) => (
    <div className="min-w-0">
        <Label hint={hint}>{label}</Label>
        <div className="text-sm font-mono font-semibold tabular-nums text-fg mt-0.5">{value}</div>
    </div>
);

const rankIn = <T,>(items: T[], target: T | undefined, getValue: (item: T) => number | null) => {
    if (!target || getValue(target) === null) return undefined;
    const scored = items
        .flatMap((item) => {
            const value = getValue(item);
            return value !== null ? [{ item, value }] : [];
        })
        .sort((a, b) => b.value - a.value);
    const index = scored.findIndex((entry) => entry.item === target);
    return index >= 0 ? { rank: index + 1, of: scored.length } : undefined;
};

const HeroStrip = ({
    player,
    data,
    rank,
    of,
}: {
    player: WarPlayer;
    data: PlayerWarData;
    rank?: number;
    of: number;
}) => {
    const { data: clutch } = useQuery(clutchQuery);
    const clutchRow = clutch?.players.find((p) => p.steamid === player.steamid);
    const poolLabel = player.isIgl ? "IGLs" : "non-IGLs";
    const hltvRank = useMemo(() => rankIn(data.players, player, (p) => p.rating3), [data.players, player]);
    const adrRank = useMemo(() => rankIn(data.players, player, (p) => p.adr), [data.players, player]);
    const kdRank = useMemo(() => rankIn(data.players, player, (p) => p.kd), [data.players, player]);
    const clutchRank = useMemo(
        () => rankIn(clutch?.players ?? [], clutchRow, (p) => p.clutch.per100),
        [clutch?.players, clutchRow]
    );
    const rankCaption = (r?: { rank: number; of: number }) => (r ? `Rank ${r.rank} / ${r.of}` : undefined);

    return (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <StatTile
                label={`${data.metric} / 100`}
                hint={STAT_HINTS.perHundred}
                value={<WaaRateValue player={player} />}
                caption={rank ? `Rank ${rank} / ${of} ${poolLabel}` : `${player.rounds.toLocaleString("en-US")} rounds`}
            />
            <StatTile
                label="HLTV 3.0"
                hint={STAT_HINTS.hltv3}
                value={<span className="tabular-nums">{player.rating3 !== null ? player.rating3.toFixed(2) : "–"}</span>}
                caption={rankCaption(hltvRank)}
            />
            <StatTile
                label="ADR"
                hint={STAT_HINTS.adr}
                value={<span className="tabular-nums">{player.adr !== null ? player.adr.toFixed(1) : "–"}</span>}
                caption={rankCaption(adrRank)}
            />
            <StatTile
                label="K/D"
                hint={STAT_HINTS.kd}
                value={<span className="tabular-nums">{player.kd !== null ? player.kd.toFixed(2) : "–"}</span>}
                caption={rankCaption(kdRank)}
            />
            <StatTile
                label="Clutch / 100"
                hint={STAT_HINTS.clutch}
                value={<RateCell rate={clutchRow?.clutch} />}
                caption={
                    clutchRow
                        ? clutchRank
                            ? `Rank ${clutchRank.rank} / ${clutchRank.of} · ${clutchRow.entries} clutches`
                            : `${clutchRow.entries} clutches`
                        : "No data"
                }
            />
        </div>
    );
};

const MetricsSection = ({ player, data }: { player: WarPlayer; data: PlayerWarData }) => {
    const est = player.metrics[WAA_CREDIT];

    return (
        <Section title={`${data.metric} breakdown`}>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                <BreakdownCell label="Map wins" hint={STAT_HINTS.mapWins} value={<MapWinsValue est={est} />} />
                <BreakdownCell label="Unshrunk / 100" hint={STAT_HINTS.unshrunk} value={<RateValue est={est} />} />
                <BreakdownCell
                    label="Context"
                    hint={STAT_HINTS.context}
                    value={
                        <span className="text-muted">
                            {est.context !== undefined ? signed(est.context) : "–"}
                        </span>
                    }
                />
                <BreakdownCell label="Usage" hint={STAT_HINTS.usage} value={<RateValue est={est.usage} />} />
                <BreakdownCell label="Conversion" hint={STAT_HINTS.conversion} value={<RateValue est={est.conversion} />} />
                <BreakdownCell label="vs HLTV" hint={STAT_HINTS.hltvGap} value={<HltvGapValue gap={est.hltvGap} />} />
            </div>
        </Section>
    );
};

const SIGNED_STYLE = new Set(["firepower", "openingWin", "clutch"]);

const styleValue = (key: string, v: number) => {
    const digits = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
    return SIGNED_STYLE.has(key) ? signed(v, digits) : v.toFixed(digits);
};

const CompList = ({
    title,
    items,
    teamById,
}: {
    title: string;
    items: Array<StyleComp & { name: string }>;
    teamById: Map<string, string | null>;
}) => (
    <div className="space-y-1">
        <Label>{title}</Label>
        <ul className="divide-y divide-line/60">
            {items.map((c, idx) => {
                const team = teamById.get(c.steamid);
                return (
                    <li key={c.steamid} className="flex items-center justify-between gap-3 py-2 text-xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-4 font-mono tabular-nums text-[11px] text-muted shrink-0">{idx + 1}</span>
                            <PlayerLink name={c.name} />
                            {team && <span className="text-muted truncate hidden sm:inline">{team}</span>}
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                            <div className="w-16 h-1.5 bg-bg border border-line/70 rounded-full overflow-clip hidden sm:block" aria-hidden="true">
                                <div className="h-full bg-accent/70 rounded-full" style={{ width: `${Math.max(0, Math.min(100, c.similarity))}%` }} />
                            </div>
                            <span className="w-6 text-right font-mono tabular-nums text-fg font-medium">{c.similarity}</span>
                        </div>
                    </li>
                );
            })}
        </ul>
    </div>
);

const StyleSection = ({
    player,
    data,
    row,
    war,
}: {
    player: WarPlayer;
    data?: StyleData | null;
    row?: StylePlayer;
    war?: PlayerWarData;
}) => {
    if (!data || !row) return null;

    const archetype = row.archetype ? data.archetypes[row.archetype] : undefined;
    const runnerUp = row.runnerUp ? data.archetypes[row.runnerUp] : undefined;
    const rolePool = player.tRole === "AWPer" ? "AWPers" : "non-AWPers";
    const nameById = new Map(war?.players.map((p) => [p.steamid, p.name]));
    const teamById = new Map(war?.players.map((p) => [p.steamid, p.lpTeam]));
    const resolveComps = (items: StyleComp[]) =>
        items.flatMap((c) => {
            const name = nameById.get(c.steamid);
            return name ? [{ ...c, name }] : [];
        });
    const prodComps = resolveComps(row.comps?.production ?? []);
    const styleComps = resolveComps(row.comps?.style ?? []);
    const bars = (group: "production" | "style") =>
        Object.entries(data.metrics)
            .filter(([key, m]) => m.group === group && row.values[key])
            .map(([key, m]: [string, StyleMetric]) => {
                const { value, pct: pctVal } = row.values[key];
                const formatted = styleValue(key, value);
                return (
                    <PercentileRow
                        key={key}
                        label={m.label}
                        value={formatted}
                        pct={pctVal}
                        tone={group}
                        detail={[STYLE_HINTS[key], `${formatted} ${m.unit}`].filter(Boolean).join("\n")}
                    />
                );
            });

    return (
        <Section id="style" className="scroll-mt-4" title="Style">
            {archetype && (
                <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                    <div className="space-y-1 min-w-0 max-w-2xl">
                        <Label>Archetype</Label>
                        <div className="text-xl font-bold tracking-tight text-accent">{archetype.label}</div>
                        <div className="text-sm text-fg/90 leading-relaxed">{archetype.description}</div>
                    </div>
                    {runnerUp && (
                        <div className="space-y-1 shrink-0">
                            <Label>Next closest</Label>
                            <Badge tone="neutral" className="text-xs px-2 py-0.5 normal-case">
                                {runnerUp.label}
                            </Badge>
                        </div>
                    )}
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-10 gap-y-6">
                <div className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 pb-1.5 border-b border-line/70">
                        <Label>Production</Label>
                        <span className="text-[10px] font-mono text-muted">Value · 0–100 pct</span>
                    </div>
                    <div>{bars("production")}</div>
                </div>
                <div className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 pb-1.5 border-b border-line/70">
                        <Label>Style ({rolePool})</Label>
                        <span className="text-[10px] font-mono text-muted">Value · vs role median</span>
                    </div>
                    <div>{bars("style")}</div>
                </div>
            </div>

            {(prodComps.length > 0 || styleComps.length > 0) && (
                <div className="pt-2">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {prodComps.length > 0 && <CompList title="Production comps" items={prodComps} teamById={teamById} />}
                        {styleComps.length > 0 && <CompList title="Style comps" items={styleComps} teamById={teamById} />}
                    </div>
                </div>
            )}
        </Section>
    );
};

const EquipShareBar = ({ eco, force, full }: { eco: number | null; force: number | null; full: number | null }) => {
    const e = eco ?? 0;
    const f = force ?? 0;
    const g = full ?? 0;
    const total = e + f + g;
    if (total <= 0) return null;
    return (
        <div className="h-1.5 w-full rounded-full bg-bg border border-line/70 overflow-clip flex" aria-hidden="true">
            <div className="h-full bg-muted/50" style={{ width: `${(e / total) * 100}%` }} />
            <div className="h-full bg-heat/75" style={{ width: `${(f / total) * 100}%` }} />
            <div className="h-full bg-accent/80" style={{ width: `${(g / total) * 100}%` }} />
        </div>
    );
};

const ProfileSection = ({
    player,
    availableMaps,
    onOpenMap,
}: {
    player: WarPlayer;
    availableMaps: Set<string>;
    onOpenMap: (map: string) => void;
}) => {
    const r = player.resources;
    return (
        <Section title="Profile">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-6">
                <div className="space-y-1">
                    <Label>Roles</Label>
                    <dl className="divide-y divide-line/60">
                        <ProfileRow label="T / CT role" hint={`T: ${STAT_HINTS.tRole}\nCT: ${STAT_HINTS.ctRole}`}>
                            {player.tRole} / {player.ctRole}
                        </ProfileRow>
                        <ProfileRow label="AWP buy share" hint={STAT_HINTS.awpShare}>{pct(player.awpShare)}</ProfileRow>
                        <ProfileRow label="Opening duel share" hint={STAT_HINTS.entryShare}>{pct(player.entryShare)}</ProfileRow>
                        <ProfileRow label="IGL rounds" hint={STAT_HINTS.iglShare}>{pct(player.iglShare)}</ProfileRow>
                    </dl>
                </div>

                <div className="space-y-1">
                    <Label>CT positions</Label>
                    {player.ctByMap.length === 0 ? (
                        <div className="text-xs font-mono text-muted py-1">–</div>
                    ) : (
                        <dl className="divide-y divide-line/60">
                            {player.ctByMap.map((m) => {
                                const hasHeatmap = availableMaps.has(m.map);
                                const mapLabel = (
                                    <>
                                        <span>{formatMapName(m.map)}</span>
                                        <span className="ml-1 font-mono text-[11px] text-muted">{`(${m.maps}m)`}</span>
                                    </>
                                );
                                return (
                                    <ProfileRow
                                        key={m.map}
                                        label={
                                            hasHeatmap ? (
                                                <button
                                                    type="button"
                                                    onClick={() => onOpenMap(m.map)}
                                                    className="text-fg hover:text-accent hover:underline cursor-pointer text-left"
                                                >
                                                    {mapLabel}
                                                </button>
                                            ) : (
                                                <span className="text-fg">{mapLabel}</span>
                                            )
                                        }
                                    >
                                        {m.role}
                                    </ProfileRow>
                                );
                            })}
                        </dl>
                    )}
                </div>

                <div className="space-y-1">
                    <Label>Duels &amp; box score</Label>
                    <dl className="divide-y divide-line/60">
                        <ProfileRow label="Gun duels" hint={STAT_HINTS.gunDuels}>{player.duels.toLocaleString("en-US")}</ProfileRow>
                        <ProfileRow label="Rating 2.0 (approx)" hint={STAT_HINTS.rating2}>
                            {player.rating2Approx !== null ? player.rating2Approx.toFixed(2) : "–"}
                        </ProfileRow>
                        <ProfileRow label="HLTV Swing" hint={STAT_HINTS.swing}>{player.swing !== null ? signed(player.swing) : "–"}</ProfileRow>
                        <ProfileRow label="K/D · ADR" hint={STAT_HINTS.kdAdr}>
                            {player.kd !== null ? player.kd.toFixed(2) : "–"} · {player.adr !== null ? player.adr.toFixed(1) : "–"}
                        </ProfileRow>
                    </dl>
                </div>

                <div className="space-y-1">
                    <Label>Resources &amp; support</Label>
                    {!r ? (
                        <div className="text-xs font-mono text-muted py-1">–</div>
                    ) : (
                        <dl className="divide-y divide-line/60">
                            <div className="py-1 space-y-1.5">
                                <div className="flex items-baseline justify-between gap-3">
                                    <dt className="text-xs text-muted shrink-0">
                                        <Tooltip content={STAT_HINTS.equipShare}>Eco / force / full</Tooltip>
                                    </dt>
                                    <dd className="text-xs font-mono tabular-nums text-fg text-right">
                                        {pct(r.equipShare.eco)} / {pct(r.equipShare.force)} / {pct(r.equipShare.full)}
                                    </dd>
                                </div>
                                <EquipShareBar eco={r.equipShare.eco} force={r.equipShare.force} full={r.equipShare.full} />
                            </div>
                            <ProfileRow label="AWP rounds" hint={STAT_HINTS.awpRounds}>{pct(r.awpRate)}</ProfileRow>
                            <ProfileRow label="Drops in / out (per 100)" hint={STAT_HINTS.drops}>
                                {r.dropsReceivedPer100?.toFixed(1) ?? "–"} / {r.dropsGivenPer100?.toFixed(1) ?? "–"}
                            </ProfileRow>
                            <ProfileRow label="Flash / smoke duels" hint={STAT_HINTS.support}>
                                {pct(r.flashSupportShare)} / {pct(r.smokeSupportShare)}
                            </ProfileRow>
                            <ProfileRow label="Deaths traded" hint={STAT_HINTS.tradedDeaths}>{pct(r.tradedDeathRate)}</ProfileRow>
                            {r.flashGift !== null && (
                                <ProfileRow label="Kills off team flashes" hint={STAT_HINTS.flashGift}>{signed(r.flashGift, 1)}</ProfileRow>
                            )}
                        </dl>
                    )}
                </div>
            </div>
        </Section>
    );
};

export const PlayerPage = () => {
    const { player: param = "" } = useParams();
    const [queryParams, setQueryParams] = useQueryParams();
    const selectedMap = queryParams.get("map") ?? undefined;

    const { data, isLoading, error } = useQuery(playerWarQuery);
    const { data: styleData } = useQuery(styleQuery);
    const player = useMemo(() => (data ? findPlayer(data.players, param) : undefined), [data, param]);

    const { data: heatmapIndex } = useQuery({
        ...heatmapIndexQuery(player?.steamid ?? ""),
        enabled: Boolean(player?.steamid),
    });

    const availableMaps = useMemo(
        () => new Set((heatmapIndex?.maps ?? []).map((m) => m.map)),
        [heatmapIndex]
    );

    const { rank, of } = useMemo(() => {
        if (!data || !player) return { rank: undefined, of: 0 };
        const { igls, nonIgls } = rankPlayers(data);
        const group = player.isIgl ? igls : nonIgls;
        return { rank: group.find((r) => r.player.steamid === player.steamid)?.rank, of: group.length };
    }, [data, player]);

    const styleRow = useMemo(
        () => (player ? styleData?.players.find((p) => p.steamid === player.steamid) : undefined),
        [styleData, player]
    );

    if (isLoading) return <LoadingBar label="Loading player…" />;
    if (error || !data) {
        return (
            <EmptyState className="text-down">
                Error loading players: {error instanceof Error ? error.message : "Unknown error"}
            </EmptyState>
        );
    }
    if (!player) {
        return (
            <EmptyState>
                {`No rated data for “${param}”. `}
                <Link to="/players" className="text-accent hover:underline">
                    Back to players
                </Link>
            </EmptyState>
        );
    }

    const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

    const handleOpenMap = (map: string) => {
        setQueryParams({ map });
        scrollTo("map-tendencies");
    };

    return (
        <div className="space-y-10">
            <div className="space-y-2">
                <Link
                    to="/players"
                    className="text-xs font-mono text-muted hover:text-fg transition-colors inline-flex items-center gap-1"
                >
                    ← Players
                </Link>
                <PageHeader title={player.name} />
                <div className="flex flex-wrap items-center gap-2">
                    {player.lpTeam ? (
                        <div className="flex items-center gap-1.5 text-xs text-muted">
                            <TeamLink team={player.lpTeam} logoSize={20} />
                        </div>
                    ) : (
                        <span className="text-xs text-muted">No current team</span>
                    )}
                    <span className="font-mono text-muted text-xs">/</span>
                    <Badge>{player.tRole} (T)</Badge>
                    <Badge>{player.ctRole} (CT)</Badge>
                    {player.isIgl && <Badge tone="accent">IGL</Badge>}
                    {player.lpPlayer && (
                        <a
                            href={liquipediaUrl(player.lpPlayer)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono text-xs text-accent hover:underline"
                        >
                            Liquipedia ↗
                        </a>
                    )}
                </div>
            </div>

            <div className="space-y-8">
                <HeroStrip player={player} data={data} rank={rank} of={of} />
                <MetricsSection player={player} data={data} />
                <ProfileSection player={player} availableMaps={availableMaps} onOpenMap={handleOpenMap} />
            </div>

            <StyleSection player={player} data={styleData} row={styleRow} war={data} />

            <Suspense fallback={<div className="text-xs font-mono text-muted">Loading map tendencies…</div>}>
                <div id="map-tendencies" className="space-y-10 scroll-mt-4">
                    <MapTendencies
                        steamid={player.steamid}
                        selectedMap={selectedMap}
                        onSelectMap={(map) => setQueryParams({ map })}
                        showEmpty
                    />
                    {player.lpTeam && <PlayerProtocols steamid={player.steamid} team={player.lpTeam} />}
                </div>
            </Suspense>

            <div className="pt-2 border-t border-line/60">
                <LiquipediaCredit what="Team, roster and player page data" />
            </div>
        </div>
    );
};
