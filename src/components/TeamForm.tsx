import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { DataTable, Row, TableBody, TableHead, Td, Th } from "./DataTable.tsx";
import { LiquipediaCredit } from "./LiquipediaCredit.tsx";
import { TeamLink } from "./TeamLink.tsx";
import { Label, Section } from "./ui.tsx";
import { eloMatchesQuery } from "../data/queries.ts";
import type { EloGameLog } from "../elo/types.ts";
import { percent, shortDate } from "../utils/format.ts";
import { formatMatchTime } from "../utils/matches.ts";
import { mapRecords, nextMatchFor, type MapRecord, type NextMatch } from "../utils/teamForm.ts";
import { teamPath } from "../utils/teams.ts";
import { signed } from "../war/players.ts";

const LINK_CLASS = "text-xs font-mono text-accent hover:underline";

const toneFor = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "text-muted");

const LastFive = ({ team, log }: { team: string; log: EloGameLog }) => (
    <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-3">
            <Label>Last five</Label>
            <Link to={`${teamPath(team)}?tab=matches`} className={LINK_CLASS}>
                All matches →
            </Link>
        </div>
        <ul className="divide-y divide-line/60">
            {log.games.slice(0, 5).map((g, i) => (
                <li key={i} className="flex items-center gap-3 py-1.5 text-xs">
                    <span className="font-mono tabular-nums w-10 shrink-0">
                        <span className={g.won ? "text-up" : "text-down"}>{g.won ? "W" : "L"}</span>{" "}
                        <span className="text-fg">
                            {g.score[0]}-{g.score[1]}
                        </span>
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                        <TeamLink team={g.opponent} logoSize={16} />
                    </span>
                    <span className="font-mono text-muted shrink-0">{shortDate(g.date)}</span>
                    <span className={`font-mono tabular-nums w-12 text-right shrink-0 ${toneFor(g.delta)}`}>{signed(g.delta, 1)}</span>
                </li>
            ))}
        </ul>
    </div>
);

const Next = ({ next: { match, opponent, p } }: { next: NextMatch }) => {
    const { localDate, localTime, utcTooltip } = formatMatchTime(match.t, match.dateExact);
    return (
        <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-3">
                <Label>Next match</Label>
                <Link to={`/matches?match=${encodeURIComponent(match.id)}`} className={LINK_CLASS}>
                    Match details →
                </Link>
            </div>
            <div className="text-base font-semibold">
                <TeamLink team={opponent.profileTeam ?? opponent.team} logoSize={24} />
            </div>
            <div className="text-xs text-muted">{match.eventName}</div>
            <div className="text-xs font-mono text-muted" title={utcTooltip}>
                {localDate}
                {match.t !== null && ` · ${localTime}`}
                {match.bestOf > 0 && ` · Bo${match.bestOf}`}
            </div>
            {p !== null && (
                <div className="text-xs font-mono text-muted">
                    <span className="text-2xl font-bold text-fg tabular-nums">{percent(p)}</span> to win
                </div>
            )}
        </div>
    );
};

const MapRecordTable = ({ records, from }: { records: MapRecord[]; from: string }) => (
    <div className="space-y-2">
        <Label>Maps since {shortDate(from)}</Label>
        <DataTable>
            <TableHead>
                <Th align="left">Map</Th>
                <Th>W-L</Th>
                <Th>Win %</Th>
                <Th>Rounds</Th>
            </TableHead>
            <TableBody>
                {records.map((r) => (
                    <Row key={r.map}>
                        <Td align="left" className="text-fg">
                            {r.map}
                        </Td>
                        <Td className="text-fg">
                            {r.won}-{r.lost}
                        </Td>
                        <Td className="text-fg">{Math.round((r.won / (r.won + r.lost)) * 100)}%</Td>
                        <Td className={toneFor(r.roundDiff)}>{signed(r.roundDiff, 0)}</Td>
                    </Row>
                ))}
            </TableBody>
        </DataTable>
    </div>
);

export const TeamForm = ({ team, log }: { team: string; log?: EloGameLog | null }) => {
    const matches = useQuery(eloMatchesQuery);
    const [now] = useState(() => Date.now());
    const next = useMemo(() => nextMatchFor(team, matches.data?.upcoming ?? [], now), [team, matches.data, now]);
    const records = useMemo(() => mapRecords(log?.games ?? []), [log]);
    const played = log?.games.length ? log : null;
    if (!played && !next) return null;
    return (
        <Section title="Form">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-10 gap-y-6">
                {played && <LastFive team={team} log={played} />}
                {next && <Next next={next} />}
                {played && records.length > 0 && <MapRecordTable records={records} from={played.from} />}
            </div>
            <LiquipediaCredit what="Match schedule and results" />
        </Section>
    );
};
