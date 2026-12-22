import fs from "node:fs";
import path from "node:path";
import type { EloGame, EloGameLog, EloRankings, EloRoster } from "../src/elo/types.ts";
import { teamSlug } from "../src/utils/teams.ts";
import type { Region } from "../src/vrs/types.ts";
import { liveEngine } from "./lib/elo/adjustments.ts";
import { loadFeed } from "./lib/elo/history.ts";
import { buildMatches } from "./lib/elo/matches.ts";
import type { RawRow } from "./lib/elo/normalize.ts";
import { DEFAULT_PARAMS } from "./lib/elo/params.ts";
import { publishRating } from "./lib/elo/publish.ts";
import { rankRatings, ratingAt, ratingTimelines } from "./lib/elo/rankHistory.ts";
import { fitRoundMargin, roundMarginSamples } from "./lib/elo/roundMargin.ts";
import { strengthOfSchedule } from "./lib/elo/schedule.ts";
import { findVrsRoster, makeNickLookup, readGlobalSnapshots, type VrsRoster } from "./lib/elo/vrsBaseline.ts";
import { readUpcoming } from "./lib/liquipedia/upcoming.ts";
import { loadEventConfigs } from "./lib/sim/config.ts";
import { loadVetoWeights, VETO_WEIGHTS } from "./lib/sim/veto.ts";
import { makeVetoForecaster } from "./lib/sim/vetoForecast.ts";
import type { Overrides } from "./lib/vrs/buildMatchdata.ts";
import { saveJson, writeJsonIfChanged } from "./lib/writeJson.ts";

const ACTIVE_DAYS = 90;
const GAME_LOG_DAYS = 180;
const MIN_MAPS = 15;
const MOVE_DAYS = 7;
const CHANGE_DAYS = 30;
const HISTORY_WEEKS = 13;
const SOS_MIN_SERIES = 5;
const ROUND_MARGIN_DAYS = 365;
const DAY = 86400;
const REGIONS: Region[] = ["Europe", "Americas", "Asia"];
const TEAM_MAP_PATH = path.resolve("data/elo/vrsTeamMap.json");

type TeamMap = Record<string, { vrsTeam: string; reason: string }>;

const updateTeamMap = process.argv.includes("--update-team-map");

const feed = loadFeed();
const engine = liveEngine(DEFAULT_PARAMS, feed.players);
const predictions = engine.run(feed.matches);
const matchById = new Map(feed.matches.map((m) => [m.id, m]));

const lastT = feed.matches.at(-1)!.t;
const asOf = new Date(lastT * 1000).toISOString().slice(0, 10);
// Oceania's prior is in the update, so its raw ratings sit on their own scale; publish rating + prior.
const ratingWithPrior = (l: (typeof engine.lineages)[number]) => l.rating + engine.regionPrior(l);
const active = engine.lineages
    .filter((l) => l.lastT >= lastT - ACTIVE_DAYS * 86400 && l.maps >= MIN_MAPS)
    .sort((a, b) => ratingWithPrior(b) - ratingWithPrior(a));

const overrides = JSON.parse(fs.readFileSync(path.resolve("data/overrides.json"), "utf8")) as Overrides;
const nicksOf = makeNickLookup(feed.players, overrides.playerAliases);
const snapshot = readGlobalSnapshots().at(-1)!;
const teamMap: TeamMap = fs.existsSync(TEAM_MAP_PATH) ? JSON.parse(fs.readFileSync(TEAM_MAP_PATH, "utf8")) : {};

// Player overlap first, as Valve does; the committed team map covers rosters that changed since the snapshot.
const vrsFor = (team: string, core: string[]): VrsRoster | null => {
    const byPlayers = findVrsRoster(snapshot, core, nicksOf);
    if (byPlayers) {
        if (updateTeamMap && !teamMap[team]) {
            teamMap[team] = { vrsTeam: byPlayers.teamName, reason: `3+ of 5 players on ${byPlayers.teamName}, ${snapshot.date}` };
        }
        return byPlayers;
    }
    const mapped = teamMap[team]?.vrsTeam;
    return mapped ? (snapshot.rosters.find((r) => r.teamName === mapped) ?? null) : null;
};

const squadsPath = path.resolve("data/raw/squads.json");
const squads = new Map<string, Set<string>>();
if (fs.existsSync(squadsPath)) {
    const { rows } = JSON.parse(fs.readFileSync(squadsPath, "utf8")) as { rows: Array<{ pagename: string; link: string }> };
    for (const { pagename, link } of rows) {
        const team = pagename.replace(/_/g, " ");
        if (!squads.has(team)) squads.set(team, new Set());
        squads.get(team)!.add(link.toLowerCase());
    }
}
const departedFrom = (team: string, core: string[]): string[] => {
    const squad = squads.get(team);
    return squad ? core.filter((p) => !squad.has(p.toLowerCase().replace(/_/g, " "))).map((p) => feed.players[p]?.nick ?? p) : [];
};

const pool = engine.activePool(lastT);
const timelines = ratingTimelines(predictions);
const daysAgo = (days: number) => lastT - days * DAY + 1;
const prevRanks = rankRatings(active.map((l) => ratingAt(timelines.get(l.id), daysAgo(MOVE_DAYS))));
const schedules = strengthOfSchedule(predictions, daysAgo(ACTIVE_DAYS), SOS_MIN_SERIES);
const sosRanks = rankRatings(active.map((l) => schedules.get(l.id)?.elo ?? null));
const rosters: EloRoster[] = active.map((l, i) => {
    const vrs = vrsFor(l.team, l.core);
    const rating = publishRating(ratingWithPrior(l));
    const timeline = timelines.get(l.id);
    const schedule = schedules.get(l.id);
    const monthAgo =ratingAt(timeline, daysAgo(CHANGE_DAYS));
    const history: number[] = [];
    for (let week = HISTORY_WEEKS; week > 0; week--) {
        const past = ratingAt(timeline, daysAgo(week * 7));
        if (past !== null) history.push(Math.round(past));
    }
    history.push(Math.round(rating));
    return {
        rank: i + 1,
        team: l.team,
        players: l.core.map((page) => ({ page, nick: feed.players[page]?.nick ?? page })),
        rating,
        mapOffsets: Object.fromEntries(pool.map((m) => [m, Math.round((l.mapOffsets.get(m) ?? 0) * 10) / 10])),
        maps: l.maps,
        lastMatch: new Date(l.lastT * 1000).toISOString().slice(0, 10),
        region: l.region === null ? null : REGIONS[l.region],
        vrs: vrs ? { rank: vrs.rank, points: vrs.points, teamName: vrs.teamName } : null,
        departed: departedFrom(l.team, l.core),
        prevRank: prevRanks[i],
        change: monthAgo === null ? 0 : Math.round((rating - monthAgo) * 10) / 10,
        history,
        sos: schedule && sosRanks[i] !== null ? { elo: Math.round(schedule.elo), series: schedule.series, rank: sosRanks[i] } : null,
    };
});

if (updateTeamMap) {
    const sorted = Object.fromEntries(Object.entries(teamMap).sort(([a], [b]) => a.localeCompare(b)));
    fs.mkdirSync(path.dirname(TEAM_MAP_PATH), { recursive: true });
    fs.writeFileSync(TEAM_MAP_PATH, `${JSON.stringify(sorted, null, 4)}\n`);
    console.log(`Wrote ${Object.keys(sorted).length} entries to ${path.relative(process.cwd(), TEAM_MAP_PATH)}`);
}

const out: EloRankings = { generatedAt: new Date().toISOString(), asOf, vrsSnapshot: snapshot.date, pool, rosters };
saveJson(
    path.resolve("public/data/elo/latest.json"),
    JSON.stringify(out),
    `${rosters.length} rosters, ${rosters.filter((r) => r.vrs).length} with VRS`
);

const round1 = (n: number) => Math.round(n * 10) / 10;
const gamesFrom = lastT - GAME_LOG_DAYS * 86400;
const ranked = new Set(rosters.map((r) => r.team));
const gamesByTeam = new Map<string, EloGame[]>();
for (let i = predictions.length - 1; i >= 0 && predictions[i].t >= gamesFrom; i--) {
    const s = predictions[i];
    s.teams.forEach((team, side) => {
        if (!ranked.has(team)) return;
        const match = matchById.get(s.id)!;
        const opp = 1 - side;
        const won = (s.y === 1) === (side === 0);
        const mapsWon = s.maps.filter((m) => (m.y === 1) === (side === 0)).length;
        const game: EloGame = {
            date: new Date(s.t * 1000).toISOString().slice(0, 10),
            event: match.event,
            tier: s.tier,
            lan: s.lan,
            bestOf: s.bestOf,
            opponent: s.teams[opp],
            won,
            score: [mapsWon, s.maps.length - mapsWon],
            maps: s.maps.map((m, j) => {
                const rounds = match.maps[j].rounds;
                return { map: m.map, rounds: side === 0 ? rounds : [rounds[1], rounds[0]] };
            }),
            elo: publishRating(s.ratings[side] + s.regionPriors[side]),
            oppElo: publishRating(s.ratings[opp] + s.regionPriors[opp]),
            p: Math.round((side === 0 ? s.p : 1 - s.p) * 1000) / 1000,
            delta: round1(s.after[side] - s.ratings[side]),
        };
        if (!gamesByTeam.has(team)) gamesByTeam.set(team, []);
        gamesByTeam.get(team)!.push(game);
    });
}

const WEEK = 7 * DAY;
// Earlier series are CS:GO warmup, whose ratings sit on a different scale.
const HISTORY_FROM = Date.UTC(2023, 9, 1) / 1000;
const weeklyByTeam = new Map<string, Map<number, number>>();
for (const s of predictions) {
    if (s.t < HISTORY_FROM) continue;
    s.teams.forEach((team, side) => {
        if (!gamesByTeam.has(team)) return;
        if (!weeklyByTeam.has(team)) weeklyByTeam.set(team, new Map());
        weeklyByTeam.get(team)!.set(Math.floor(s.t / WEEK), Math.round(publishRating(s.after[side] + s.regionPriors[side])));
    });
}
const weeklyHistory = (team: string): Array<[string, number]> =>
    [...(weeklyByTeam.get(team) ?? [])].map(([week, rating]) => [new Date(week * WEEK * 1000).toISOString().slice(0, 10), rating]);

const gamesDir = path.resolve("public/data/elo/games");
const slugs = new Set<string>();
let written = 0;
for (const [team, games] of gamesByTeam) {
    const slug = teamSlug(team);
    slugs.add(slug);
    const log: EloGameLog = {
        generatedAt: new Date().toISOString(),
        team,
        from: new Date(gamesFrom * 1000).toISOString().slice(0, 10),
        games,
        history: weeklyHistory(team),
    };
    if (writeJsonIfChanged(path.join(gamesDir, `${slug}.json`), JSON.stringify(log))) written++;
}
let removed = 0;
for (const file of fs.existsSync(gamesDir) ? fs.readdirSync(gamesDir) : []) {
    if (!slugs.has(file.replace(/\.json$/, ""))) {
        fs.rmSync(path.join(gamesDir, file));
        removed++;
    }
}
console.log(`Game logs: ${gamesByTeam.size} teams, ${written} written, ${removed} removed`);

const readRawRows = (file: string): RawRow[] =>
    fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as RawRow[]) : [];

const vetoWeights = loadVetoWeights();
if (!vetoWeights) console.warn(`${VETO_WEIGHTS} is missing; building matches without veto predictions.`);
const upcoming = readUpcoming();
const roundMarginSlope = fitRoundMargin(roundMarginSamples(predictions, matchById, lastT - ROUND_MARGIN_DAYS * 86400));
console.log(`Round margin slope ${roundMarginSlope.toFixed(3)} (trailing ${ROUND_MARGIN_DAYS} days)`);
const matchesData = buildMatches({
    engine,
    predictions,
    matchById,
    players: feed.players,
    rosters,
    lastT,
    asOf,
    upcoming,
    tournamentRows: [...readRawRows(path.resolve("data/raw/tournaments.json")), ...(upcoming?.tournaments ?? [])],
    placementRows: [...readRawRows(path.resolve("data/raw/placements.json")), ...(upcoming?.placements ?? [])],
    finishedRawRows: readRawRows(path.resolve("data/raw/matches.json")),
    configuredEvents: loadEventConfigs(),
    forecastVeto: vetoWeights
        ? makeVetoForecaster({ weights: vetoWeights, predictions, pool, t: lastT, eloScale: DEFAULT_PARAMS.scale })
        : undefined,
    roundMarginSlope,
});
saveJson(
    path.resolve("public/data/elo/matches.json"),
    JSON.stringify(matchesData),
    `${matchesData.upcoming.length} upcoming, ${matchesData.recent.length} recent matches`
);
