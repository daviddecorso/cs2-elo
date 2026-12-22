import fs from "node:fs";
import path from "node:path";
import { consensus, readAllOdds } from "./cs2odds.ts";
import { closeAndOpen, type MarketSide } from "./match.ts";
import { parseStart, readEvents, readPrices, type PmMarket } from "./polymarket.ts";

/** Prices for outcome 0 of a market. */
export interface Priced {
    close: number;
    /** Unix seconds. */
    closeAt: number;
    open: number | null;
}

export interface MarketSource {
    name: string;
    aliasesPath: string;
    description: string;
    sides: MarketSide[];
    /** Dollar volume for Polymarket, independent books for CS2Odds; the larger wins when two markets map to one series. */
    depth: (marketId: string) => number;
    formatDepth: (depth: number) => string;
    depthBuckets: Array<{ label: string; test: (depth: number) => boolean }>;
    priced: (marketId: string) => Priced | null;
    /** Index of the winning outcome, null when unresolved. */
    winner: (marketId: string) => 0 | 1 | null;
}

const dayOf = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

export function polymarketSource(testFrom: string, minVolume: number, closeLeadSec: number): MarketSource {
    const markets = new Map<string, PmMarket>();
    for (const e of readEvents()) for (const m of e.markets) if (m.type === "moneyline" && m.volume >= minVolume) markets.set(m.id, m);
    const sides = [...markets.values()]
        .map((m) => ({ marketId: m.id, outcomes: m.outcomes, start: parseStart(m.gameStartTime) ?? NaN }))
        .filter((m) => Number.isFinite(m.start) && dayOf(m.start) >= testFrom);
    return {
        name: "polymarket",
        aliasesPath: path.resolve("data/markets/polymarketAliases.json"),
        description: `Polymarket moneyline, volume ≥ $${minVolume}`,
        sides,
        depth: (id) => markets.get(id)!.volume,
        formatDepth: (v) => `$${Math.round(v / 1000)}k`,
        depthBuckets: [
            { label: "Volume < $10k", test: (v) => v < 10_000 },
            { label: "Volume $10k–100k", test: (v) => v >= 10_000 && v < 100_000 },
            { label: "Volume ≥ $100k", test: (v) => v >= 100_000 },
        ],
        priced: (id) => {
            const prices = readPrices(id);
            const start = parseStart(markets.get(id)!.gameStartTime)!;
            const co = prices && closeAndOpen(prices.history, start);
            const closing = closeLeadSec && prices ? closeAndOpen(prices.history, start - closeLeadSec)?.close : co?.close;
            return co && closing ? { close: closing.p, closeAt: closing.t, open: co.open?.p ?? null } : null;
        },
        winner: (id) => {
            const i = markets.get(id)!.outcomePrices.indexOf("1");
            return i === 0 || i === 1 ? i : null;
        },
    };
}

export function cs2oddsSource(testFrom: string, closeLeadSec: number): MarketSource {
    const files = new Map(readAllOdds().map((f) => [f.slug, f]));
    const sides = [...files.values()]
        .map((f) => ({ marketId: f.slug, outcomes: f.teams, start: Date.parse(f.start) / 1000 }))
        .filter((m) => Number.isFinite(m.start) && dayOf(m.start) >= testFrom);
    const cache = new Map<string, ReturnType<typeof consensus>>();
    const cons = (id: string) => {
        if (!cache.has(id)) cache.set(id, consensus(files.get(id)!, closeLeadSec));
        return cache.get(id)!;
    };
    return {
        name: "cs2odds",
        aliasesPath: path.resolve("data/markets/cs2oddsAliases.json"),
        description: "CS2Odds bookmaker match winner, de-vigged consensus",
        sides,
        depth: (id) => cons(id)?.books ?? 0,
        formatDepth: (n) => `${n} books`,
        depthBuckets: [
            { label: "1 book", test: (n) => n <= 1 },
            { label: "2–3 books", test: (n) => n >= 2 && n <= 3 },
            { label: "4+ books", test: (n) => n >= 4 },
        ],
        priced: (id) => {
            const c = cons(id);
            return c && { close: c.close, closeAt: c.closeAt, open: c.open };
        },
        winner: (id) => files.get(id)!.winner,
    };
}

export const readAliases = (source: MarketSource): Record<string, string> =>
    fs.existsSync(source.aliasesPath) ? (JSON.parse(fs.readFileSync(source.aliasesPath, "utf8")) as Record<string, string>) : {};
