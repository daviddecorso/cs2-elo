import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { useTableSort } from "../hooks/useTableSort.ts";
import { columnOrder } from "../utils/tableSort.ts";
import { DataTable, Row, SortHeader, TableBody, TableHead, Td, Th } from "../components/DataTable.tsx";
import { Badge, EmptyState, HeaderHint, LoadingBar, PageHeader, Section, Segmented, Select, StatTile } from "../components/ui.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { playerWarQuery, positionsQuery } from "../data/queries.ts";
import { formatMapName } from "../war/heatmap.ts";
import { WAA_CREDIT, signed } from "../war/players.ts";
import type { PositionBaselineCell } from "../war/types.ts";

const SIDE_FILTERS = ["all", "CT", "T"] as const;
type SideFilter = (typeof SIDE_FILTERS)[number];

const SIDE_OPTIONS: Array<{ value: SideFilter; label: string }> = [
    { value: "all", label: "All" },
    { value: "CT", label: "CT" },
    { value: "T", label: "T" },
];

const SORT_KEYS = [
    "adjustment",
    "map",
    "side",
    "role",
    "baseline",
    "raw",
    "parent",
    "weight",
    "rounds",
    "events",
] as const;
type SortKey = (typeof SORT_KEYS)[number];

const sortCells = (cells: PositionBaselineCell[], sort: { key: SortKey; reversed: boolean }): PositionBaselineCell[] => {
    const opts = (ascending: boolean) => ({ ascending, reversed: sort.reversed });
    return [...cells].sort((a, b) => {
        switch (sort.key) {
            case "map":
                return columnOrder(a.map, b.map, opts(true)) || columnOrder(a.side, b.side, opts(true)) || columnOrder(a.role, b.role, opts(true));
            case "side":
                return columnOrder(a.side, b.side, opts(true)) || columnOrder(a.adjustmentPer100, b.adjustmentPer100, { ascending: false, reversed: false });
            case "role":
                return columnOrder(a.role, b.role, opts(true)) || columnOrder(a.map, b.map, opts(true));
            case "baseline":
                return columnOrder(a.baselinePer100, b.baselinePer100, opts(false));
            case "raw":
                return columnOrder(a.rawPer100, b.rawPer100, opts(false));
            case "parent":
                return columnOrder(a.parentPer100, b.parentPer100, opts(false));
            case "weight":
                return columnOrder(a.weight, b.weight, opts(false));
            case "rounds":
                return columnOrder(a.rounds, b.rounds, opts(false));
            case "events":
                return columnOrder(a.events, b.events, opts(false));
            default:
                return columnOrder(a.adjustmentPer100, b.adjustmentPer100, opts(false));
        }
    });
};

const signedTone = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "text-fg");

const isAwper = (c: PositionBaselineCell) => c.role === "AWPer";

interface BaselineTableProps {
    label: string;
    groupName: string;
    rows: PositionBaselineCell[];
    sort: { key: SortKey; reversed: boolean };
    onSort: (key: SortKey) => void;
}

const BaselineTable = ({ label, groupName, rows, sort, onSort }: BaselineTableProps) => (
    <DataTable stickyHeader aria-label={label}>
        <TableHead>
            <SortHeader sortKey="map" sort={sort} onSort={onSort} ascending align="left" sticky>
                Map
            </SortHeader>
            <SortHeader sortKey="side" sort={sort} onSort={onSort} ascending align="left">
                Side
            </SortHeader>
            <SortHeader sortKey="role" sort={sort} onSort={onSort} ascending align="left">
                Position / Role
            </SortHeader>
            <SortHeader sortKey="adjustment" sort={sort} onSort={onSort}>
                <HeaderHint
                    hint={`Positional adjustment per 100 rounds relative to the side's ${groupName} average (mean − baseline). Positive values credit tougher, lower-WPA spots; negative values offset easier, higher-WPA ones.`}
                >
                    Adj / 100
                </HeaderHint>
            </SortHeader>
            <SortHeader sortKey="baseline" sort={sort} onSort={onSort}>
                <HeaderHint hint="Empirically shrunk expected WPA per 100 rounds subtracted from a player's credit in WAA.">
                    Baseline / 100
                </HeaderHint>
            </SortHeader>
            <SortHeader sortKey="raw" sort={sort} onSort={onSort} className="hidden sm:table-cell">
                <HeaderHint hint="Observed average WPA per 100 rounds before pooling toward the parent baseline.">
                    Raw / 100
                </HeaderHint>
            </SortHeader>
            <SortHeader sortKey="parent" sort={sort} onSort={onSort} className="hidden md:table-cell">
                <HeaderHint hint="Shrinkage target: same role across maps for T roles and CT AWPer, map CT non-AWPer mean for CT positions, or parent position for sub-positions.">
                    Parent / 100
                </HeaderHint>
            </SortHeader>
            <SortHeader sortKey="weight" sort={sort} onSort={onSort} className="hidden sm:table-cell">
                <HeaderHint hint="Share of the shrunk baseline from its own rounds versus its parent: rounds / (rounds + k).">
                    Weight
                </HeaderHint>
            </SortHeader>
            <SortHeader sortKey="rounds" sort={sort} onSort={onSort}>
                Rounds
            </SortHeader>
            <SortHeader sortKey="events" sort={sort} onSort={onSort} className="hidden md:table-cell">
                Events
            </SortHeader>
        </TableHead>
        <TableBody>
            {rows.length === 0 ? (
                <Row>
                    <Td colSpan={10} className="py-10 text-center text-muted">
                        No positions match the current filter.
                    </Td>
                </Row>
            ) : (
                rows.map((c) => (
                    <Row key={`${c.map}-${c.side}-${c.role}`}>
                        <Td sticky className="font-medium text-fg">
                            {formatMapName(c.map)}
                        </Td>
                        <Td>
                            <Badge tone={c.side === "CT" ? "accent" : "neutral"}>{c.side}</Badge>
                        </Td>
                        <Td className="text-fg">
                            {c.role}
                            {c.position && <span className="ml-1.5 text-[11px] text-muted">{`(${c.position})`}</span>}
                        </Td>
                        <Td align="right" className={`font-semibold tabular-nums ${signedTone(c.adjustmentPer100)}`}>
                            {signed(c.adjustmentPer100)}
                        </Td>
                        <Td align="right" className="tabular-nums text-fg">
                            {signed(c.baselinePer100)}
                        </Td>
                        <Td align="right" className="hidden sm:table-cell tabular-nums text-muted">
                            {signed(c.rawPer100)}
                        </Td>
                        <Td align="right" className="hidden md:table-cell tabular-nums text-muted">
                            {signed(c.parentPer100)}
                        </Td>
                        <Td align="right" className="hidden sm:table-cell tabular-nums text-muted">
                            {Math.round(c.weight * 100)}%
                        </Td>
                        <Td align="right" className="tabular-nums text-muted">
                            {c.rounds.toLocaleString("en-US")}
                        </Td>
                        <Td align="right" className="hidden md:table-cell tabular-nums text-muted">
                            {c.events}
                        </Td>
                    </Row>
                ))
            )}
        </TableBody>
    </DataTable>
);

const baselineCount = (shown: number, total: number) => (
    <span className="text-xs font-mono text-muted">
        {shown === total ? `${shown} baselines` : `${shown} of ${total} baselines`}
    </span>
);

export const Positions = () => {
    const [queryParams, setQueryParams] = useQueryParams();
    const { sort, onSort } = useTableSort<SortKey>(SORT_KEYS);

    const rawSide = queryParams.get("side") as SideFilter | null;
    const side: SideFilter = rawSide && SIDE_FILTERS.includes(rawSide) ? rawSide : "all";
    const selectedMap = queryParams.get("map") ?? "all";

    const { data, isLoading, error } = useQuery(positionsQuery);
    const { data: warData } = useQuery(playerWarQuery);

    const mapOptions = useMemo(() => {
        if (!data) return [{ value: "all", label: "All maps" }];
        const maps = Array.from(new Set(data.cells.map((c) => c.map))).sort();
        return [{ value: "all", label: "All maps" }, ...maps.map((m) => ({ value: m, label: formatMapName(m) }))];
    }, [data]);

    const rows = useMemo(() => {
        if (!data) return [];
        const filtered = data.cells.filter(
            (c) => (side === "all" || c.side === side) && (selectedMap === "all" || c.map === selectedMap)
        );
        return sortCells(filtered, sort);
    }, [data, side, selectedMap, sort]);
    const riflerRows = rows.filter((c) => !isAwper(c));
    const awperRows = rows.filter(isAwper);

    if (isLoading) return <LoadingBar label="Loading positional adjustments…" />;
    if (error || !data) {
        return (
            <EmptyState className="text-down">
                Error loading positional adjustments: {error instanceof Error ? error.message : "Unknown error"}
            </EmptyState>
        );
    }

    const iglAdj = warData?.iglAdjustmentPer100[WAA_CREDIT];

    return (
        <div className="space-y-10">
            <PageHeader
                title="WAA Positional Adjustments"
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Select
                            aria-label="Filter by map"
                            options={mapOptions}
                            value={selectedMap}
                            onChange={(e) => setQueryParams({ map: e.target.value === "all" ? null : e.target.value })}
                        />
                        <Segmented
                            aria-label="Filter by side"
                            options={SIDE_OPTIONS}
                            value={side}
                            onChange={(s) => setQueryParams({ side: s === "all" ? null : s })}
                        />
                    </div>
                }
            />

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <StatTile
                    label="CT rifler avg"
                    value={signed(data.nonAwperMeansPer100.ct)}
                    caption="round-wins / 100 rounds"
                    hint="Round-weighted average CT baseline excluding AWPers. Rifle-role Adj / 100 is measured from it."
                />
                <StatTile
                    label="T rifler avg"
                    value={signed(data.nonAwperMeansPer100.t)}
                    caption="round-wins / 100 rounds"
                    hint="Round-weighted average T baseline excluding AWPers. Rifle-role Adj / 100 is measured from it."
                />
                <StatTile
                    label="CT AWPer avg"
                    value={signed(data.awperMeansPer100.ct)}
                    caption="round-wins / 100 rounds"
                    hint="Round-weighted average CT AWPer baseline across maps. AWPer Adj / 100 is measured from it."
                />
                <StatTile
                    label="T AWPer avg"
                    value={signed(data.awperMeansPer100.t)}
                    caption="round-wins / 100 rounds"
                    hint="Round-weighted average T AWPer baseline across maps. AWPer Adj / 100 is measured from it."
                />
            </div>

            <Section
                title="Rifle positions & roles"
                subtitle="Round wins per 100 rounds. Adj / 100 is measured from the side's rifler average."
                actions={baselineCount(riflerRows.length, data.cells.filter((c) => !isAwper(c)).length)}
            >
                <BaselineTable
                    label="WAA positional adjustments for rifle positions by map and side"
                    groupName="rifler"
                    rows={riflerRows}
                    sort={sort}
                    onSort={onSort}
                />
            </Section>

            <Section
                title="AWPers"
                subtitle="Round wins per 100 rounds. Adj / 100 is measured from the side's AWPer average across maps."
                actions={baselineCount(awperRows.length, data.cells.filter(isAwper).length)}
            >
                <BaselineTable
                    label="WAA positional adjustments for AWPers by map and side"
                    groupName="AWPer"
                    rows={awperRows}
                    sort={sort}
                    onSort={onSort}
                />

                <p className="text-xs text-muted">
                    Each player&apos;s round value in{" "}
                    <Link to="/players" className="text-accent hover:underline">
                        Player WAA
                    </Link>{" "}
                    subtracts their map-side-role baseline and adds their IGL adjustment. Adj / 100 only compares spots within
                    a group: a positive value means the spot averages less raw WPA than its group&apos;s mean on that side. WAA
                    itself uses the baseline, so the centering doesn&apos;t change any player&apos;s value.{" "}
                    <Link to="/methodology#player-war" className="text-accent hover:underline">
                        Methodology
                    </Link>
                </p>
            </Section>

            {iglAdj && (
                <Section
                    title="IGL positional adjustment"
                    subtitle="Applied on top of map-side-role baselines so the average IGL and the league overall both center on zero."
                >
                    <DataTable aria-label="IGL positional adjustments by side">
                        <TableHead>
                            <Th align="left">Side</Th>
                            <Th>
                                <HeaderHint hint="Round wins per 100 rounds added to tagged IGL stints.">
                                    IGL / 100
                                </HeaderHint>
                            </Th>
                            <Th>
                                <HeaderHint hint="Offset applied to non-IGL rounds so each side stays zero-sum.">
                                    Non-IGL / 100
                                </HeaderHint>
                            </Th>
                            <Th>
                                <HeaderHint hint="Total gap between an IGL and a non-IGL in the same role.">
                                    IGL − Non-IGL
                                </HeaderHint>
                            </Th>
                        </TableHead>
                        <TableBody>
                            <Row>
                                <Td>
                                    <Badge tone="accent">CT</Badge>
                                </Td>
                                <Td align="right" className={`font-semibold tabular-nums ${signedTone(iglAdj.ct)}`}>
                                    {signed(iglAdj.ct)}
                                </Td>
                                <Td align="right" className={`tabular-nums ${signedTone(iglAdj.nonIglCt)}`}>
                                    {signed(iglAdj.nonIglCt)}
                                </Td>
                                <Td align="right" className="tabular-nums text-fg">
                                    {signed(iglAdj.ct - iglAdj.nonIglCt)}
                                </Td>
                            </Row>
                            <Row>
                                <Td>
                                    <Badge tone="neutral">T</Badge>
                                </Td>
                                <Td align="right" className={`font-semibold tabular-nums ${signedTone(iglAdj.t)}`}>
                                    {signed(iglAdj.t)}
                                </Td>
                                <Td align="right" className={`tabular-nums ${signedTone(iglAdj.nonIglT)}`}>
                                    {signed(iglAdj.nonIglT)}
                                </Td>
                                <Td align="right" className="tabular-nums text-fg">
                                    {signed(iglAdj.t - iglAdj.nonIglT)}
                                </Td>
                            </Row>
                        </TableBody>
                    </DataTable>
                </Section>
            )}

            <div className="space-y-1">
                <LiquipediaCredit what="Tournament, team, roster and player page data" />
                <div className="text-xs text-muted">Match demos from HLTV.org, parsed with awpy.</div>
            </div>
        </div>
    );
};
