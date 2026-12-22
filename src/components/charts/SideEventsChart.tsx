import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, Section } from "../ui.tsx";
import type { TeamSideEvent } from "../../war/types.ts";
import { monthYear } from "../../utils/teamCharts.ts";

const CT_COLOR = "var(--color-accent)";
const T_COLOR = "var(--color-heat)";

const AXIS_TICK = { fill: "var(--color-muted)", fontSize: 11, fontFamily: "var(--font-mono)" };
const BENCHMARK_LABEL = { fill: "var(--color-muted)", fontSize: 10, fontFamily: "var(--font-mono)" };
const GOOD_BENCHMARK = 3;
const POOR_BENCHMARK = -3;

const signed = (n: number) => (n > 0 ? `+${n.toFixed(1)}` : n.toFixed(1));

const eventName = (page: string) => page.replace(/_/g, " ").split("/").join(" ");

const TooltipContent = ({ active, payload }: { active?: boolean; payload?: Array<{ payload: TeamSideEvent }> }) => {
    if (!active || !payload?.length) return null;
    const e = payload[0].payload;
    return (
        <Card className="p-2 text-xs font-mono text-fg">
            <div className="font-sans font-medium">{eventName(e.event)}</div>
            <div className="text-[11px] text-muted mb-1">{e.start === e.end ? e.start : `${e.start} to ${e.end}`}</div>
            {[
                { label: "CT defense", color: CT_COLOR, value: e.ct_def, rounds: e.ct_rounds },
                { label: "T offense", color: T_COLOR, value: e.t_off, rounds: e.t_rounds },
            ].map((row) => (
                <div key={row.label} className="flex items-center justify-between gap-4">
                    <span className="flex items-center gap-1.5 text-muted">
                        <span className="inline-block w-2 h-2 rounded-full" style={{ background: row.color }} />
                        {row.label}
                    </span>
                    <span>
                        <span className="font-semibold text-fg">{signed(row.value)}</span>
                        <span className="text-muted"> / {row.rounds} rds</span>
                    </span>
                </div>
            ))}
        </Card>
    );
};

/** Adjusted T and CT ratings by event, oldest first; 0 is the league average. */
export const SideEventsChart = ({ events }: { events: TeamSideEvent[] }) => {
    const data = [...events].sort((a, b) => a.start.localeCompare(b.start));
    const startByEvent = new Map(data.map((e) => [e.event, e.start]));
    const values = data.flatMap((e) => [e.ct_def, e.t_off]);
    const yMin = Math.min(POOR_BENCHMARK - 1, Math.floor(Math.min(...values) - 1));
    const yMax = Math.max(GOOD_BENCHMARK + 1, Math.ceil(Math.max(...values) + 1));
    return (
        <Section
            title="T and CT ratings by event"
            actions={<span className="text-[11px] font-mono text-muted">Win-rate points per 100 rounds vs league average</span>}
        >
            <div className="w-full h-64">
                <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                        <CartesianGrid stroke="var(--color-line)" vertical={false} />
                        <XAxis
                            dataKey="event"
                            stroke="var(--color-line)"
                            tick={AXIS_TICK}
                            tickLine={{ stroke: "var(--color-line)" }}
                            tickFormatter={(event: string) => monthYear(startByEvent.get(event) ?? "")}
                            minTickGap={24}
                        />
                        <YAxis domain={[yMin, yMax]} stroke="var(--color-line)" tick={AXIS_TICK} tickLine={{ stroke: "var(--color-line)" }} />
                        <ReferenceLine
                            y={GOOD_BENCHMARK}
                            stroke="var(--color-muted)"
                            strokeOpacity={0.6}
                            strokeDasharray="1 4"
                            label={{ value: "Good", position: "insideBottomRight", ...BENCHMARK_LABEL }}
                        />
                        <ReferenceLine
                            y={0}
                            stroke="var(--color-muted)"
                            strokeOpacity={0.8}
                            strokeDasharray="4 3"
                            label={{ value: "Average", position: "insideTopRight", ...BENCHMARK_LABEL }}
                        />
                        <ReferenceLine
                            y={POOR_BENCHMARK}
                            stroke="var(--color-muted)"
                            strokeOpacity={0.6}
                            strokeDasharray="1 4"
                            label={{ value: "Poor", position: "insideTopRight", ...BENCHMARK_LABEL }}
                        />
                        <Tooltip content={<TooltipContent />} cursor={{ stroke: "var(--color-line)" }} />
                        <Line type="monotone" dataKey="ct_def" stroke={CT_COLOR} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} isAnimationActive={false} />
                        <Line type="monotone" dataKey="t_off" stroke={T_COLOR} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} isAnimationActive={false} />
                    </LineChart>
                </ResponsiveContainer>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-muted">
                <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-3 h-0.5" style={{ background: CT_COLOR }} />
                    CT defense
                </span>
                <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block w-3 h-0.5" style={{ background: T_COLOR }} />
                    T offense
                </span>
            </div>
            <div className="text-[11px] text-muted">
                Opponent- and economy-adjusted, shrunk toward the team's own level; events with 100+ demo rounds per side. Match demos from
                HLTV.org, parsed with awpy.
            </div>
        </Section>
    );
};
