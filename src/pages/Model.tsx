import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalibrationChart, type CalibrationSeries } from "../components/charts/CalibrationChart.tsx";
import { DataTable, Row, TableBody, TableHead, Td, Th } from "../components/DataTable.tsx";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";
import { EmptyState,LoadingBar, PageHeader, Section, Segmented, StatTile, Tooltip } from "../components/ui.tsx";
import { usePageTitle } from "../hooks/usePageTitle.ts";
import type { EloCalibration, EloCalibrationSplit, EloScore } from "../elo/types.ts";

const fetchCalibration = async (): Promise<EloCalibration> => {
    const res = await fetch(`${import.meta.env.BASE_URL}data/elo/calibration.json`);
    if (!res.ok) throw new Error(`Failed to load calibration: HTTP ${res.status}`);
    return res.json();
};

const COIN_FLIP_LOG_LOSS = Math.LN2;
const COIN_FLIP_BRIER = 0.25;

const Hint = ({ tip, children }: { tip: string; children: React.ReactNode }) => (
    <Tooltip content={tip} className="underline decoration-dotted decoration-muted underline-offset-4">
        {children}
    </Tooltip>
);

const LogLossHeader = ({ children = "Log loss" }: { children?: React.ReactNode }) => (
    <Hint tip="Penalizes confident misses heavily. Lower is better; a coin flip scores 0.693.">{children}</Hint>
);
const BrierHeader = () => (
    <Hint tip="Mean squared error of the win probability. Lower is better; a coin flip scores 0.250.">Brier</Hint>
);
const FavoritesHeader = () => <Hint tip="Share of series the predicted favorite won.">Favorites won</Hint>;

/** Flags bins whose win rate misses the prediction by more than two standard errors. */
const calibrationTone = (miss: number, n: number) => {
    const se = Math.sqrt(0.25 / n);
    return Math.abs(miss) > 2 * se ? (miss > 0 ? "text-up" : "text-down") : "text-fg";
};

const ScoreTableHead = ({ firstCol }: { firstCol: string }) => (
    <TableHead>
        <Th align="left">{firstCol}</Th>
        <Th>Series</Th>
        <Th>
            <LogLossHeader />
        </Th>
        <Th>
            <BrierHeader />
        </Th>
        <Th>
            <FavoritesHeader />
        </Th>
    </TableHead>
);

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

const ScoreRow = ({ label, s, highlight = false }: { label: string; s: EloScore; highlight?: boolean }) => (
    <Row highlighted={highlight}>
        <Td className="text-fg">{label}</Td>
        <Td align="right" className="text-muted">
            {s.n.toLocaleString()}
        </Td>
        <Td align="right">{s.logLoss.toFixed(4)}</Td>
        <Td align="right">{s.brier.toFixed(4)}</Td>
        <Td align="right">{pct(s.accuracy)}</Td>
    </Row>
);

type SplitKey = keyof NonNullable<EloCalibration["splits"]>;
const SPLIT_OPTIONS: Array<{ value: SplitKey; label: string }> = [
    { value: "year", label: "Year" },
    { value: "tier", label: "Tier" },
    { value: "region", label: "Region" },
    { value: "venue", label: "LAN / online" },
];

const SplitTable = ({ rows }: { rows: EloCalibrationSplit[] }) => (
    <DataTable>
        <TableHead>
            <Th align="left">Split</Th>
            <Th>Series</Th>
            <Th>
                <LogLossHeader />
            </Th>
            <Th className="hidden sm:table-cell">
                <BrierHeader />
            </Th>
            <Th className="hidden sm:table-cell">
                <FavoritesHeader />
            </Th>
            <Th className="hidden md:table-cell">
                <Hint tip="Series where both rosters are VRS-ranked, scored for Elo and VRS on the same set.">
                    Both VRS-ranked
                </Hint>
            </Th>
            <Th>
                <LogLossHeader>Elo</LogLossHeader>
            </Th>
            <Th>
                <LogLossHeader>VRS</LogLossHeader>
            </Th>
        </TableHead>
        <TableBody>
            {rows.map((r) => (
                <Row key={r.label}>
                    <Td className="text-fg">{r.label}</Td>
                    <Td align="right" className="text-muted">
                        {r.elo.n.toLocaleString()}
                    </Td>
                    <Td align="right">{r.elo.logLoss.toFixed(4)}</Td>
                    <Td align="right" className="hidden sm:table-cell">
                        {r.elo.brier.toFixed(4)}
                    </Td>
                    <Td align="right" className="hidden sm:table-cell">
                        {pct(r.elo.accuracy)}
                    </Td>
                    <Td align="right" className="hidden md:table-cell text-muted">
                        {r.vrs ? r.vrs.n.toLocaleString() : "–"}
                    </Td>
                    <Td align="right">{r.vrs ? r.vrs.elo.logLoss.toFixed(4) : "–"}</Td>
                    <Td align="right">{r.vrs ? r.vrs.vrs.logLoss.toFixed(4) : "–"}</Td>
                </Row>
            ))}
        </TableBody>
    </DataTable>
);

const AccuracySplits = ({ splits }: { splits: NonNullable<EloCalibration["splits"]> }) => {
    const [key, setKey] = useState<SplitKey>("year");
    return (
        <Section
            title="Accuracy splits"
            actions={<Segmented aria-label="Split by" options={SPLIT_OPTIONS} value={key} onChange={setKey} />}
        >
            <SplitTable rows={splits[key]} />
        </Section>
    );
};

export const Model = () => {
    usePageTitle("Model accuracy");
    const { data, isLoading, error } = useQuery({
        queryKey: ["elo", "calibration"],
        queryFn: fetchCalibration,
    });

    if (isLoading) return <LoadingBar label="Loading model accuracy…" />;
    if (error || !data) {
        return (
            <EmptyState className="text-down">
                Error loading calibration: {error instanceof Error ? error.message : "Unknown error"}
            </EmptyState>
        );
    }

    const hltvPoints = data.hltv?.points;
    const chartSeries: CalibrationSeries[] = [
        { label: "Elo", color: "var(--color-accent)", shape: "circle", bins: data.bins.elo },
        { label: "VRS", color: "var(--color-series-2)", shape: "square", bins: data.bins.vrs },
        ...(hltvPoints ? [{ label: "HLTV", color: "var(--color-series-3)", bins: hltvPoints.bins }] : []),
    ];

    return (
        <div className="space-y-10">
            <PageHeader title="Model accuracy" />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <StatTile
                    label={<Hint tip="Share of series the predicted favorite won. Ignores how confident the pick was.">Favorites won</Hint>}
                    value={pct(data.all.accuracy)}
                    caption={`${data.all.n.toLocaleString()} series since ${data.testFrom}`}
                />
                <StatTile
                    label={<BrierHeader />}
                    value={data.all.brier.toFixed(3)}
                    caption={`Coin flip ${COIN_FLIP_BRIER.toFixed(3)}`}
                />
                <StatTile
                    label={<LogLossHeader />}
                    value={data.all.logLoss.toFixed(3)}
                    caption={`Coin flip ${COIN_FLIP_LOG_LOSS.toFixed(3)}`}
                />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-8 items-start">
                <Section
                    title="Calibration"
                    subtitle="How often favorites won at each predicted probability; the dashed line is perfect"
                >
                    <CalibrationChart series={chartSeries} />
                </Section>

                <Section title="Calibration by band">
                    <DataTable className="[&_th]:px-2 [&_td]:px-2">
                        <TableHead>
                            <Th align="left">Favorite band</Th>
                            <Th>
                                <Hint tip="Average win probability Elo gave favorites in this range.">Elo pred.</Hint>
                            </Th>
                            <Th>
                                <Hint tip="How often those favorites actually won. Green or red means the gap from predicted is bigger than chance alone would explain.">
                                    Elo won
                                </Hint>
                            </Th>
                            <Th>Elo n</Th>
                            <Th>VRS won</Th>
                            <Th>VRS n</Th>
                            {hltvPoints && (
                                <>
                                    <Th>HLTV won</Th>
                                    <Th>HLTV n</Th>
                                </>
                            )}
                        </TableHead>
                        <TableBody>
                            {data.bins.elo.map((eb, i) => {
                                const vb = data.bins.vrs[i];
                                const hb = hltvPoints?.bins[i];
                                return (
                                    <Row key={eb.lo}>
                                        <Td className="font-mono text-muted">
                                            {(eb.lo * 100).toFixed(0)}%–{(eb.hi * 100).toFixed(0)}%
                                        </Td>
                                        <Td align="right" className="text-muted">
                                            {pct(eb.predicted)}
                                        </Td>
                                        <Td align="right" className={calibrationTone(eb.actual - eb.predicted, eb.n)}>
                                            {pct(eb.actual)}
                                        </Td>
                                        <Td align="right" className="text-muted">
                                            {eb.n.toLocaleString()}
                                        </Td>
                                        <Td align="right">{vb && vb.n > 0 ? pct(vb.actual) : "–"}</Td>
                                        <Td align="right" className="text-muted">
                                            {vb && vb.n > 0 ? vb.n.toLocaleString() : "–"}
                                        </Td>
                                        {hltvPoints && (
                                            <>
                                                <Td align="right">{hb && hb.n >= 20 ? pct(hb.actual) : "–"}</Td>
                                                <Td align="right" className="text-muted">
                                                    {hb && hb.n >= 20 ? hb.n.toLocaleString() : "–"}
                                                </Td>
                                            </>
                                        )}
                                    </Row>
                                );
                            })}
                        </TableBody>
                    </DataTable>
                </Section>
            </div>

            <Section title="Elo vs. VRS" subtitle="Lower log loss is better.">
                <DataTable>
                    <ScoreTableHead firstCol="Model" />
                    <TableBody>
                        <ScoreRow label="Elo" s={data.gate.elo} highlight />
                        <ScoreRow label="VRS" s={data.gate.vrs} />
                    </TableBody>
                </DataTable>
            </Section>

            {data.hltv && (
                <Section title="Elo vs. HLTV">
                    <DataTable>
                        <ScoreTableHead firstCol="Model" />
                        <TableBody>
                            <ScoreRow label="Elo" s={data.hltv.elo} highlight />
                            <ScoreRow label="HLTV" s={hltvPoints ? hltvPoints.score : data.hltv.hltv} />
                            <ScoreRow label="VRS" s={data.hltv.vrs} />
                        </TableBody>
                    </DataTable>
                    <div className="text-xs text-muted">
                        World rankings from{" "}
                        <a
                            href="https://www.hltv.org/ranking/teams"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline hover:text-fg transition-colors"
                        >
                            HLTV.org
                        </a>
                        .
                    </div>
                </Section>
            )}

            {data.splits && <AccuracySplits splits={data.splits} />}

            <LiquipediaCredit what="Match, map, and roster data" />
        </div>
    );
};
