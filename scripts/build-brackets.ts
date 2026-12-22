import fs from "node:fs";
import path from "node:path";
import { liveEngine } from "./lib/elo/adjustments.ts";
import { loadFeed } from "./lib/elo/history.ts";
import type { RawRow } from "./lib/elo/normalize.ts";
import { DEFAULT_PARAMS } from "./lib/elo/params.ts";
import { addDays } from "./lib/liquipedia/rawStore.ts";
import { readUpcoming, UPCOMING_DAYS } from "./lib/liquipedia/upcoming.ts";
import { buildCatalog, fitPrizeSplits, rankedRules, type CountryRegion } from "./lib/sim/catalog.ts";
import { loadEventConfigs } from "./lib/sim/config.ts";
import { buildEventBracketFiles, writeEventBracketFiles } from "./lib/sim/liveBracket.ts";
import { templatePages } from "./lib/sim/participants.ts";
import { Predictor } from "./lib/sim/predict.ts";
import { loadValveCjs } from "./lib/vrs/valveModel.ts";

const readJson = <T>(file: string, fallback: T): T =>
    fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : fallback;

const outArg = process.argv.indexOf("--out");
const outDir = path.resolve(outArg >= 0 && process.argv[outArg + 1] ? process.argv[outArg + 1] : "public/data/sim/brackets");

const feed = loadFeed();
const engine = liveEngine(DEFAULT_PARAMS, feed.players);
engine.run(feed.matches);
const lastT = feed.matches.at(-1)!.t;
const asOf = new Date(lastT * 1000).toISOString().slice(0, 10);
const today = new Date().toISOString().slice(0, 10);

const upcoming = readUpcoming();
const finishedPlacements = readJson<RawRow[]>("data/raw/placements.json", []);
const placementRows = [...finishedPlacements, ...(upcoming?.placements ?? [])];
const tournamentRows = [...readJson<RawRow[]>("data/raw/tournaments.json", []), ...(upcoming?.tournaments ?? [])];
const matchRows = [...readJson<RawRow[]>("data/raw/matches.json", []), ...(upcoming?.matches ?? [])];

const valveRegion = loadValveCjs(path.resolve("vendor/counter-strike_regional_standings/model/util/region.js")) as {
    getCountryRegion: CountryRegion;
};

const configs = loadEventConfigs();
const until = addDays(today, UPCOMING_DAYS);
const rules = rankedRules(readJson("data/overrides.json", {}));
const pages = templatePages(matchRows);
const catalog = buildCatalog({
    configs,
    tournamentRows,
    today,
    until,
    ctx: {
        placementRows,
        matchRows,
        pages,
        countryRegion: valveRegion.getCountryRegion,
        prizeSplits: fitPrizeSplits(finishedPlacements),
        rankedRules: rules,
    },
    scope: "all",
});

const predictor = new Predictor(engine, DEFAULT_PARAMS, lastT, {
    driftPerDay: 0,
    horizons: [0],
    fallbackRating: engine.populatedTierMean(2, lastT),
});

const targets = [
    ...catalog.map((e) => ({
        slug: e.config.slug,
        name: e.config.name,
        liquipedia: e.config.liquipedia,
        tier: e.tier,
    })),
    ...configs.map((c) => ({
        slug: c.slug,
        name: c.name,
        liquipedia: c.liquipedia,
        tier: c.tier ?? null,
    })),
];

const files = buildEventBracketFiles(targets, matchRows, {
    asOf,
    generatedAt: new Date().toISOString(),
    predictor,
});
const { bytes, slugs } = writeEventBracketFiles(outDir, files);
console.log(`Wrote ${slugs.length} event bracket files (${(bytes / 1000).toFixed(1)} KB) to ${outDir}.`);
