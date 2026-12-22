import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Region } from "../src/vrs/types.ts";
import { loadHistory } from "./lib/sim/history.ts";

/** Which way of charging trip cost makes the planner pick the LANs teams actually went to, at what cost in invite odds; see `docs/vrs-simulator.md`, "Travel cost". */

const VALVE_ROOT = path.resolve("vendor/counter-strike_regional_standings");
const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const ORIGINS = option("origins", "2026-06-01,2026-07-06,2026-08-03,2026-09-07,2026-10-05").split(",");
/** Origins before this tune λ and caps; later ones score the tuned variants. */
const TEST_FROM = option("test-from", "2026-09-01");
const TEAMS = Number(option("teams", "30"));
const N = option("n", "40");
const LAMBDAS = option("lambdas", "100000,200000,400000,800000,1600000");
const CAPS = option("caps", "20000,40000,80000");
const OUT_DIR = path.resolve(option("out", ".cache/backtest-travel"));
const reuse = args.includes("--reuse");

const { editions, lists, lastDay } = loadHistory(VALVE_ROOT);
fs.mkdirSync(OUT_DIR, { recursive: true });

interface Pick {
    model: string;
    lambda: number;
    cap: number;
    covered: boolean;
    lan: string[];
    smooth: number;
    invite: number;
    net: number;
}
interface TeamResult {
    team: string;
    teamName: string;
    region: Region;
    nicks: string[];
    globalRank: number | null;
    base: string;
    locked: string[];
    committed: string[];
    offered: string[];
    picks: Pick[];
}
interface VariantFile {
    asOf: string;
    horizonEnd: string;
    teams: TeamResult[];
}

/** Ranks 15–80 on the latest list before the origin, every few ranks so all regions show up. */
const focalTeams = (origin: string) => {
    const list = [...lists].filter((l) => l.date <= origin).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!list) throw new Error(`No VRS list before ${origin}`);
    const pool = list.rosters.filter((r) => r.globalRank !== null && r.globalRank >= 15 && r.globalRank <= 80).sort((a, b) => a.globalRank! - b.globalRank!);
    const stride = Math.max(1, pool.length / TEAMS);
    return Array.from({ length: Math.min(TEAMS, pool.length) }, (_, i) => pool[Math.floor(i * stride)].teamName);
};

const files: VariantFile[] = [];
for (const origin of ORIGINS) {
    const out = path.join(OUT_DIR, `${origin}.json`);
    if (!reuse || !fs.existsSync(out)) {
        const started = Date.now();
        const ok =
            spawnSync(
                "npm",
                ["run", "plan-schedule", "--", "--as-of", origin, "--teams", focalTeams(origin).join(","), "--n", N, "--holdout-n", "0", "--beam", "8", "--restarts", "2", "--cost-model", "none", "--variants-out", out, "--lambdas", LAMBDAS, "--caps", CAPS, "--out", path.join(OUT_DIR, "plans")],
                { stdio: "inherit" }
            ).status === 0;
        if (!ok) throw new Error(`plan-schedule failed at ${origin}`);
        console.log(`${origin}: ${Math.round((Date.now() - started) / 1000)} s`);
    }
    files.push(JSON.parse(fs.readFileSync(out, "utf8")) as VariantFile);
}

// --- What each team actually attended after the origin, among the LANs the planner could have picked

const regionOfPage = new Map(editions.map((e) => [e.page, e.region]));
const startOfPage = new Map(editions.map((e) => [e.page, e.startDate]));
const attended = (nicks: string[], from: string, to: string) => {
    const lower = new Set(nicks.map((n) => n.toLowerCase()));
    return new Set(
        editions
            .filter((e) => e.kind === "lan" && e.startDate > from && e.startDate <= to)
            .filter((e) => e.attendees.some((a) => (a.players ?? []).filter((p) => lower.has(p.nick)).length >= 3))
            .map((e) => e.page)
    );
};

type Key = string;
const keyOf = (p: Pick) => `${p.model}|${p.lambda}|${p.cap}|${p.covered}`;
interface Tally {
    tp: number;
    picked: number;
    actual: number;
    crossPicked: number;
    crossTp: number;
    crossActual: number;
    smoothLost: number;
    net: number;
    teams: number;
}
const empty = (): Tally => ({ tp: 0, picked: 0, actual: 0, crossPicked: 0, crossTp: 0, crossActual: 0, smoothLost: 0, net: 0, teams: 0 });
const tallies = { tune: new Map<Key, Tally>(), test: new Map<Key, Tally>() };

for (const f of files) {
    const split = f.asOf >= TEST_FROM ? tallies.test : tallies.tune;
    const until = f.horizonEnd < lastDay ? f.horizonEnd : lastDay;
    for (const t of f.teams) {
        const fixed = new Set([...t.locked, ...t.committed]);
        const offered = new Set(t.offered.filter((p) => !fixed.has(p)));
        const actual = new Set([...attended(t.nicks, f.asOf, until)].filter((p) => offered.has(p)));
        const cross = (page: string) => {
            const r = regionOfPage.get(page);
            return r !== undefined && r !== null && r !== t.region;
        };
        const none = t.picks.find((p) => p.model === "none");
        for (const p of t.picks) {
            const picked = p.lan.filter((page) => offered.has(page) && (startOfPage.get(page) ?? "") <= until);
            const tally = split.get(keyOf(p)) ?? empty();
            tally.tp += picked.filter((page) => actual.has(page)).length;
            tally.picked += picked.length;
            tally.actual += actual.size;
            tally.crossPicked += picked.filter(cross).length;
            tally.crossTp += picked.filter((page) => cross(page) && actual.has(page)).length;
            tally.crossActual += [...actual].filter(cross).length;
            tally.smoothLost += (none?.smooth ?? p.smooth) - p.smooth;
            tally.net += p.net;
            tally.teams++;
            split.set(keyOf(p), tally);
        }
    }
}

const f1 = (t: Tally) => (t.tp === 0 ? 0 : (2 * t.tp) / (t.picked + t.actual));
const describe = (key: Key, t: Tally) => {
    const [model, lambda, cap, covered] = key.split("|");
    const label = `${model}${Number(lambda) ? ` λ ${Number(lambda) / 1000}k` : ""}${Number(cap) ? ` cap ${Number(cap) / 1000}k` : ""}${covered === "false" ? " uncovered" : ""}`;
    const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(0)}%` : "–");
    return `  ${label.padEnd(34)} F1 ${f1(t).toFixed(3)}  precision ${pct(t.tp, t.picked)}  recall ${pct(t.tp, t.actual)}  cross-region picks ${t.crossPicked} (${t.crossTp} attended; ${t.crossActual} attended in all)  smooth lost ${(t.smoothLost / Math.max(1, t.teams)).toFixed(3)}  net $${Math.round(t.net / Math.max(1, t.teams))}`;
};

console.log(`\nTuning origins (< ${TEST_FROM}), every variant:`);
for (const [key, t] of [...tallies.tune].sort((a, b) => f1(b[1]) - f1(a[1]))) console.log(describe(key, t));

/** Per model, the λ / cap / covered setting with the best tuning F1, scored on the test origins. */
const best = new Map<string, Key>();
for (const [key, t] of tallies.tune) {
    const model = key.split("|")[0];
    const current = best.get(model);
    if (!current || f1(t) > f1(tallies.tune.get(current)!)) best.set(model, key);
}
console.log(`\nTest origins (≥ ${TEST_FROM}), each model at its tuned setting:`);
for (const key of [...best.values()].sort((a, b) => f1(tallies.test.get(b) ?? empty()) - f1(tallies.test.get(a) ?? empty()))) {
    console.log(describe(key, tallies.test.get(key) ?? empty()));
}
