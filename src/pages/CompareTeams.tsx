import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { SeriesLineChart } from "../components/charts/SeriesLineChart.tsx";
import { ComparePickers } from "../components/ComparePicker.tsx";
import { CompareRow, CompareRows } from "../components/CompareRow.tsx";
import { DataTable, Row, TableBody, TableHead, Td, Th } from "../components/DataTable.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { ProbBar } from "../components/ProbBar.tsx";
import { TeamLogo } from "../components/TeamLogo.tsx";
import { EmptyState, Label, LoadingBar, PageHeader, Section } from "../components/ui.tsx";
import { clutchQuery, eloGamesQuery, eloMatchesQuery, eloRankingsQuery, tacticsQuery, teamDuelsQuery, teamStatsQuery } from "../data/queries.ts";
import type { EloGame, EloGameLog, EloRoster } from "../elo/types.ts";
import { usePageTitle } from "../hooks/usePageTitle.ts";
import { useQueryParams } from "../hooks/useQueryParams.ts";
import { betterSide, compareMaps, comparePrompt } from "../utils/compare.ts";
import { shortDate } from "../utils/format.ts";
import { liquipediaUrl, readablePageName } from "../utils/liquipedia.ts";
import { formatMatchTime } from "../utils/matches.ts";
import { halfYearStarts, mergedRatingHistory, monthYear } from "../utils/teamCharts.ts";
import { mapRecords, meetings, nextMatchFor, sideName } from "../utils/teamForm.ts";
import { teamPath } from "../utils/teams.ts";
import { signed } from "../war/players.ts";
import { clutchColumns, duelColumns, roundColumns, tacticsColumns, type StintBase, type StintColumn } from "../war/teamColumns.ts";
import type { Rate } from "../war/types.ts";

interface Pair {
    left: EloRoster;
    right: EloRoster;
}

interface Logs {
    logs: [EloGameLog | null | undefined, EloGameLog | null | undefined];
}

const toneFor = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "text-muted");

/** A name can cover several rosters; the first is the highest ranked, as on the team page. */
const findRoster = (rosters: EloRoster[], name: string | null) =>
    name === null ? undefined : (rosters.find((r) => r.team === name) ?? rosters.find((r) => r.team.toLowerCase() === name.toLowerCase()));

const Ratings = ({ left, right }: Pair) => {
    const gap = Math.round(left.rating) - Math.round(right.rating);
    return (
        <Section title="Ratings">
            <CompareRows>
                <CompareRow
                    label="Elo"
                    left={Math.round(left.rating)}
                    right={Math.round(right.rating)}
                    better={betterSide(Math.round(left.rating), Math.round(right.rating))}
                />
                <CompareRow
                    label="Elo rank"
                    left={`#${left.rank}`}
                    right={`#${right.rank}`}
                    better={betterSide(left.rank, right.rank, { lowerIsBetter: true })}
                />
                <CompareRow
                    label="VRS rank"
                    left={left.vrs ? `#${left.vrs.rank}` : "–"}
                    right={right.vrs ? `#${right.vrs.rank}` : "–"}
                    better={betterSide(left.vrs?.rank, right.vrs?.rank, { lowerIsBetter: true })}
                />
            </CompareRows>
            <div className="text-xs text-muted">
                {gap === 0 ? "Level on Elo." : `${gap > 0 ? left.team : right.team} rated ${Math.abs(gap)} Elo higher.`}
            </div>
            <LiquipediaCredit what="Match, roster and team logo data" />
        </Section>
    );
};

const NextMeeting = ({ left, right }: Pair) => {
    const matches = useQuery(eloMatchesQuery);
    const [now] = useState(() => Date.now());
    const between = (matches.data?.upcoming ?? []).filter((m) => m.sides.some((s) => sideName(s) === right.team));
    const next = nextMatchFor(left.team, between, now);
    if (!next) return null;
    const { match, p } = next;
    const { localDate, localTime } = formatMatchTime(match.t, match.dateExact);
    return (
        <Section
            title="Next meeting"
            actions={
                <Link to={`/matches?match=${encodeURIComponent(match.id)}`} className="text-xs font-mono text-accent hover:underline">
                    Match details →
                </Link>
            }
        >
            <div className="text-xs font-mono text-muted">
                {match.eventName} · {localDate}
                {match.t !== null && ` · ${localTime}`}
                {match.bestOf > 0 && ` · Bo${match.bestOf}`}
            </div>
            {p !== null && <ProbBar leftName={left.team} rightName={right.team} leftProb={p} />}
            <LiquipediaCredit what="Match schedule" />
        </Section>
    );
};

const Meeting = ({ game, left, right }: Pair & { game: EloGame }) => (
    <li className="py-3 space-y-1.5">
        <div className="flex justify-between gap-3 text-xs font-mono text-muted">
            <span className="shrink-0">
                {shortDate(game.date)} · {game.lan ? "LAN" : "Online"}
            </span>
            <a href={liquipediaUrl(game.event)} target="_blank" rel="noopener noreferrer" className="truncate hover:text-accent hover:underline">
                {readablePageName(game.event)}
            </a>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 text-sm">
            <span className={`truncate text-right ${game.won ? "font-semibold text-fg" : "text-muted"}`}>{left.team}</span>
            <span className="font-mono font-bold tabular-nums text-fg">
                {game.score[0]}–{game.score[1]}
            </span>
            <span className={`truncate ${game.won ? "text-muted" : "font-semibold text-fg"}`}>{right.team}</span>
        </div>
        <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs font-mono text-muted">
            {game.maps.map((m, i) => (
                <span key={i}>
                    {m.map}{" "}
                    <span className="text-fg">
                        {m.rounds[0]}–{m.rounds[1]}
                    </span>
                </span>
            ))}
        </div>
    </li>
);

const PastMeetings = ({ left, right, logs: [leftLog, rightLog] }: Pair & Logs) => {
    const played = leftLog ? meetings(leftLog, right.team) : [];
    const from = leftLog?.from ?? rightLog?.from;
    return (
        <Section title="Past meetings">
            {played.length === 0 ? (
                <div className="text-xs font-mono text-muted">{from ? `No meetings since ${shortDate(from)}.` : "No meetings on record."}</div>
            ) : (
                <>
                    <ul className="divide-y divide-line/60">
                        {played.map((game, i) => (
                            <Meeting key={i} game={game} left={left} right={right} />
                        ))}
                    </ul>
                    <LiquipediaCredit what="Match and map results" />
                </>
            )}
        </Section>
    );
};

const Maps = ({ left, right, logs }: Pair & Logs) => {
    const sides = [left, right] as const;
    const [a, b] = sides.map((roster, i) => ({ ...roster, records: mapRecords(logs[i]?.games ?? []) }));
    const rows = compareMaps(a, b);
    const from = logs[0]?.from ?? logs[1]?.from;
    if (rows.length === 0) return null;
    return (
        <Section title="Maps">
            <DataTable>
                <TableHead>
                    <Th align="left">Map</Th>
                    {sides.map((s) => (
                        <Th key={s.team}>
                            <span className="inline-flex items-center gap-1.5" title={s.team}>
                                <TeamLogo team={s.team} size={16} />
                                <span className="sr-only sm:not-sr-only">{s.team}</span>
                            </span>
                        </Th>
                    ))}
                    <Th>Edge</Th>
                </TableHead>
                <TableBody>
                    {rows.map((row) => (
                        <Row key={row.map}>
                            <Td align="left" className="text-fg">
                                {row.map}
                            </Td>
                            {sides.map((s, i) => {
                                const record = row.records[i];
                                const offset = row.offsets[i];
                                return (
                                    <Td key={s.team} className="tabular-nums whitespace-nowrap">
                                        <span className="text-fg">{record ? `${record.won}-${record.lost}` : "–"}</span>
                                        {offset !== undefined && <span className={`ml-2 ${toneFor(offset)}`}>{signed(offset, 0)}</span>}
                                    </Td>
                                );
                            })}
                            <Td className="tabular-nums whitespace-nowrap">
                                {row.edge === null ? (
                                    <span className="text-muted">–</span>
                                ) : Math.round(row.edge) === 0 ? (
                                    <span className="text-muted">Even</span>
                                ) : (
                                    <span className="inline-flex items-center justify-end gap-1.5 text-fg" title={sides[row.edge > 0 ? 0 : 1].team}>
                                        <TeamLogo team={sides[row.edge > 0 ? 0 : 1].team} size={16} />+{Math.abs(Math.round(row.edge))}
                                    </span>
                                )}
                            </Td>
                        </Row>
                    ))}
                </TableBody>
            </DataTable>
            <div className="text-xs text-muted">
                Each team's cell shows its map record{from && ` since ${shortDate(from)}`} and Elo offset on that map. Edge is the Elo gap on
                that map, counting both overall ratings and offsets.
            </div>
            <LiquipediaCredit what="Match and map results" />
        </Section>
    );
};

const History = ({ left, right, logs: [leftLog, rightLog] }: Pair & Logs) => {
    const data = useMemo(() => mergedRatingHistory(leftLog, rightLog), [leftLog, rightLog]);
    const ticks = useMemo(() => halfYearStarts(data.map((p) => p.label)), [data]);
    if (data.length < 2) return null;
    return (
        <div>
            <SeriesLineChart
                title="Team Elo history"
                data={data}
                series={[
                    { key: "a", label: left.team, color: "var(--color-accent)", width: 2 },
                    { key: "b", label: right.team, color: "var(--color-heat)", width: 2 },
                ]}
                format={(v) => String(Math.round(v))}
                ticks={ticks}
                tickFormatter={monthYear}
                dividers={ticks.filter((label) => label.slice(5, 7) === "01")}
            />
            <LiquipediaCredit what="Match results" />
        </div>
    );
};

interface StatLine {
    key: string;
    header: string;
    tooltip: string;
    rates: [Rate | undefined, Rate | undefined];
}

const statLines = <T extends StintBase>(estimates: T[] | undefined, columns: StintColumn<T>[], { left, right }: Pair): StatLine[] => {
    const [a, b] = [left, right].map((r) => estimates?.find((t) => t.lp_team === r.team));
    return columns
        .map(({ key, header, tooltip, rate }): StatLine => ({ key, header, tooltip, rates: [a && rate(a), b && rate(b)] }))
        .filter((line) => line.rates.some(Boolean));
};

const RateWithInterval = ({ rate }: { rate?: Rate }) =>
    rate ? (
        <>
            <span>{signed(rate.per100)}</span>
            <span className="block text-[10px] font-normal text-muted">
                {signed(rate.p5)} to {signed(rate.p95)}
            </span>
        </>
    ) : (
        "–"
    );

const Stats = ({ left, right }: Pair) => {
    const { data: duels } = useQuery(teamDuelsQuery);
    const { data: rounds } = useQuery(teamStatsQuery);
    const { data: tactics } = useQuery(tacticsQuery);
    const { data: clutch } = useQuery(clutchQuery);
    const pair = { left, right };
    const groups = [
        { title: "Duels", lines: duels ? statLines(duels.team_estimates, duelColumns(duels), pair) : [] },
        { title: "Rounds", lines: rounds ? statLines(rounds.team_estimates, roundColumns(rounds), pair) : [] },
        { title: "Tactics", lines: tactics ? statLines(tactics.team_estimates, tacticsColumns(tactics), pair) : [] },
        { title: "Clutch", lines: clutch ? statLines(clutch.team_estimates, clutchColumns(clutch), pair) : [] },
    ].filter((g) => g.lines.length > 0);
    if (groups.length === 0) return null;
    return (
        <Section title="Team stats">
            {groups.map((group) => (
                <div key={group.title}>
                    <Label className="text-center">{group.title}</Label>
                    <CompareRows>
                        {group.lines.map(({ key, header, tooltip, rates: [a, b] }) => (
                            <CompareRow
                                key={key}
                                label={header}
                                hint={tooltip}
                                left={<RateWithInterval rate={a} />}
                                right={<RateWithInterval rate={b} />}
                                better={betterSide(a?.per100, b?.per100)}
                            />
                        ))}
                    </CompareRows>
                </div>
            ))}
            <div className="text-xs text-muted">
                Bold marks the higher estimate. The ranges are 90% intervals, so a gap between overlapping ranges may be noise.
            </div>
            <div className="space-y-1">
                <LiquipediaCredit what="Team pages, rosters and IGLs" />
                <div className="text-xs text-muted">Match demos from HLTV.org, parsed with awpy.</div>
            </div>
        </Section>
    );
};

const Comparison = ({ left, right }: Pair) => {
    const leftGames = useQuery(eloGamesQuery(left.team));
    const rightGames = useQuery(eloGamesQuery(right.team));
    const logs: Logs["logs"] = [leftGames.data, rightGames.data];
    return (
        <>
            <Ratings left={left} right={right} />
            <NextMeeting left={left} right={right} />
            {leftGames.isLoading || rightGames.isLoading ? (
                <div className="text-xs font-mono text-muted">Loading match history…</div>
            ) : (
                <>
                    <PastMeetings left={left} right={right} logs={logs} />
                    <Maps left={left} right={right} logs={logs} />
                    <History left={left} right={right} logs={logs} />
                </>
            )}
            <Stats left={left} right={right} />
        </>
    );
};

export const CompareTeams = () => {
    const [params, setParams] = useQueryParams();
    const elo = useQuery(eloRankingsQuery);
    const requested = [params.get("a"), params.get("b")] as const;
    const [left, right] = requested.map((name) => findRoster(elo.data?.rosters ?? [], name));
    const prompt = comparePrompt("team", requested, [left?.team, right?.team]);
    usePageTitle(left && right && !prompt ? `${left.team} vs ${right.team}` : "Compare teams");

    if (elo.isLoading) return <LoadingBar label="Loading teams…" />;
    if (elo.error) return <EmptyState className="text-down">Error loading teams: {elo.error.message}</EmptyState>;

    const [leftDetail, rightDetail] = [left, right].map(
        (roster) =>
            roster && (
                <Link to={teamPath(roster.team)} className="block text-xs font-mono text-accent hover:underline">
                    Team page →
                </Link>
            )
    );

    return (
        <div className="space-y-10">
            <PageHeader title="Compare teams" />
            <ComparePickers
                kind="team"
                selected={[left?.team, right?.team]}
                onChange={(a, b) => setParams({ a, b })}
                details={[leftDetail, rightDetail]}
            />
            {prompt || !left || !right ? <EmptyState>{prompt}</EmptyState> : <Comparison left={left} right={right} />}
        </div>
    );
};
