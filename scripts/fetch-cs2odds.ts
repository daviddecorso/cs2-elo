import fs from "node:fs";
import { HttpStop, LISTING_PATH, ODDS_DIR, fetchOdds, fetchPastMatches, oddsPath, readListing, type ListedMatch } from "./lib/markets/cs2odds.ts";

// Offline benchmark data only: nothing here is published to the site (see docs/elo-model.md, Market benchmark).
const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const from = option("from", "2025-01-01");
const limit = Number(option("limit", "Infinity"));
const DELAY_MS = 1500;
/** Closes and results can still be corrected this long after the start. */
const REFETCH_DAYS = 3;
const DAY = 86400_000;

const cached = readListing();
const newest = cached.reduce((max, m) => (m.start > max ? m.start : max), "");
const listFrom = newest ? new Date(Math.max(Date.parse(from), Date.parse(newest) - REFETCH_DAYS * DAY)).toISOString() : from;
const oldestCached = cached.reduce((min, m) => (m.start < min ? m.start : min), newest);
console.log(`Listing past matches since ${listFrom.slice(0, 10)} (${cached.length} cached)`);

const bySlug = new Map(cached.map((m) => [m.slug, m]));
const merge = (ms: ListedMatch[]) => ms.forEach((m) => bySlug.set(m.slug, m));
const writeListing = () => {
    fs.mkdirSync(ODDS_DIR, { recursive: true });
    fs.writeFileSync(LISTING_PATH, JSON.stringify([...bySlug.values()].sort((a, b) => a.start.localeCompare(b.start))));
};
const progress = (n: number, oldest: string) => process.stdout.write(`\r  page ${n}, back to ${oldest.slice(0, 16)}`);

try {
    merge(await fetchPastMatches(listFrom, null, DELAY_MS, progress));
    // Extends an earlier, shallower backfill when --from moves back.
    if (cached.length && from < oldestCached.slice(0, 10)) merge(await fetchPastMatches(from, oldestCached, DELAY_MS, progress));
} catch (err) {
    if (!(err instanceof HttpStop)) throw err;
    console.log(`\n${err.message}; stopping. Rerun after waiting.`);
    writeListing();
    process.exit(1);
}
process.stdout.write("\n");
writeListing();
console.log(`Listing: ${bySlug.size} matches`);

const refetchAfter = Date.now() - REFETCH_DAYS * DAY;
const todo = [...bySlug.values()]
    .filter((m) => m.hasClose && m.start >= from)
    .filter((m) => !fs.existsSync(oddsPath(m.slug)) || Date.parse(m.start) >= refetchAfter)
    .sort((a, b) => b.start.localeCompare(a.start))
    .slice(0, limit);
console.log(`Odds to fetch: ${todo.length} (about ${Math.ceil((todo.length * DELAY_MS) / 60000)} min)`);

let done = 0;
let missing = 0;
try {
    for (const m of todo) {
        const odds = await fetchOdds(m.slug);
        if (odds) fs.writeFileSync(oddsPath(m.slug), JSON.stringify(odds));
        else missing++;
        process.stdout.write(`\r  odds: ${++done}/${todo.length}`);
        await new Promise((r) => setTimeout(r, DELAY_MS));
    }
} catch (err) {
    if (!(err instanceof HttpStop)) throw err;
    console.log(`\n${err.message}; stopping. Rerun later to resume.`);
}
process.stdout.write("\n");
if (missing) console.log(`  ${missing} matches returned no odds`);
