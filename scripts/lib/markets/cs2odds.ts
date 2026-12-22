import fs from "node:fs";
import path from "node:path";

export const CS2ODDS_DIR = path.resolve(import.meta.dirname, "../../../data/markets/cs2odds");
export const LISTING_PATH = path.join(CS2ODDS_DIR, "listing.json");
export const ODDS_DIR = path.join(CS2ODDS_DIR, "odds");

const BASE = "https://cs2odds.com/api";
/** CS2Odds asks every client to identify itself with a name, version and project URL. */
const USER_AGENT = "cs2-elo/1.0 (+https://github.com/daviddecorso/cs2-elo)";

export class HttpStop extends Error {}

export interface ListedMatch {
    slug: string;
    /** ISO time. */
    start: string;
    status: string;
    teams: [string, string];
    tournament: string | null;
    books: number;
    hasClose: boolean;
}

/** One bookmaker's match-winner prices, decimal odds in [teamA, teamB] order. */
export interface BookQuote {
    book: string;
    close: [number, number] | null;
    /** ISO times the two closing prices were observed; null when missing. */
    closeAt: [string, string] | null;
    validClose: boolean;
    open: [number, number] | null;
    openAt: [string, string] | null;
}

/** Slim copy of `/api/matches/:slug/odds`, match-winner market only. */
export interface OddsFile {
    slug: string;
    fetchedAt: string;
    start: string;
    status: string;
    teams: [string, string];
    tournament: string | null;
    bestOf: number | null;
    /** 0 = teamA won, 1 = teamB won. */
    winner: 0 | 1 | null;
    quotes: BookQuote[];
}

async function get(url: string): Promise<unknown> {
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } });
    if (res.status === 429 || res.status >= 500) throw new HttpStop(`HTTP ${res.status} from ${url}`);
    if (!res.ok) return null;
    return res.json();
}

/** Undocumented cursor format, copied from `pagination.past.nextCursor`: base64url JSON with a microsecond start time. */
const pastCursor = (iso: string) =>
    Buffer.from(JSON.stringify({ t: new Date(iso).toISOString().replace("Z", "000Z"), id: "ffffffff-ffff-ffff-ffff-ffffffffffff", dir: "desc" })).toString("base64url");

interface RawTeam {
    name: string;
}
interface RawListed {
    slug: string;
    scheduledStartAt: string;
    status: string;
    teamA: RawTeam | null;
    teamB: RawTeam | null;
    tournamentName: string | null;
    bookmakerBrandCount: number;
    closing: { teamA: unknown; teamB: unknown } | null;
}
interface RawListing {
    sections: Array<{ key: string; matches: RawListed[] }>;
    pagination: { past: { hasMore: boolean; nextCursor: string | null } };
}

const toListed = (m: RawListed): ListedMatch | null =>
    m.teamA && m.teamB
        ? {
              slug: m.slug,
              start: m.scheduledStartAt,
              status: m.status,
              teams: [m.teamA.name, m.teamB.name],
              tournament: m.tournamentName,
              books: m.bookmakerBrandCount,
              hasClose: m.closing?.teamA != null && m.closing?.teamB != null,
          }
        : null;

/** Past matches newest first, from `before` (default now) back to `from` (ISO date). */
export async function fetchPastMatches(from: string, before: string | null, delayMs: number, onPage?: (n: number, oldest: string) => void): Promise<ListedMatch[]> {
    const out: ListedMatch[] = [];
    let cursor: string | null = before ? pastCursor(before) : null;
    for (let page = 1; ; page++) {
        const body = (await get(`${BASE}/matches${cursor ? `?pastCursor=${cursor}` : ""}`)) as RawListing | null;
        if (!body) throw new HttpStop("Match listing returned no body");
        const past = body.sections.find((s) => s.key === "recent_results")?.matches ?? [];
        out.push(...past.map(toListed).filter((m): m is ListedMatch => m !== null));
        const oldest = past.at(-1)?.scheduledStartAt;
        onPage?.(page, oldest ?? "");
        if (!body.pagination.past.hasMore || !oldest || oldest < from) break;
        cursor = body.pagination.past.nextCursor;
        await new Promise((r) => setTimeout(r, delayMs));
    }
    return out.filter((m) => m.start >= from);
}

interface RawQuote {
    bookmakerSlug: string;
    openingOdds: number | null;
    openingAt: string | null;
    closingEvidence: { decimalOdds: number | null; observedAt: string | null; isValidClose: boolean } | null;
}
interface RawSelection {
    outcomeKey: string;
    quotes: RawQuote[];
}
interface RawOdds {
    slug: string;
    match: {
        scheduledStartAt: string;
        status: string;
        bestOf: number | null;
        teamA: RawTeam;
        teamB: RawTeam;
        tournamentName: string | null;
        result: { winnerSide: string | null } | null;
    };
    sections: Array<{ key: string; markets: Array<{ marketType: string; mapNumber: number | null; period: string; lines: Array<{ selections: RawSelection[] }> }> }>;
}

/** Keeps the series match-winner market and drops everything else from the response. */
export function slimOdds(raw: RawOdds, fetchedAt: string): OddsFile {
    const m = raw.match;
    const market = raw.sections
        .flatMap((s) => s.markets)
        .find((mk) => mk.marketType === "match_winner" && mk.mapNumber === null && mk.period === "regulation");
    const sel = (key: string) => market?.lines[0]?.selections.find((s) => s.outcomeKey === key)?.quotes ?? [];
    const a = new Map(sel("team_a").map((q) => [q.bookmakerSlug, q]));
    const b = new Map(sel("team_b").map((q) => [q.bookmakerSlug, q]));
    const quotes: BookQuote[] = [];
    for (const [book, qa] of a) {
        const qb = b.get(book);
        if (!qb) continue;
        const ca = qa.closingEvidence;
        const cb = qb.closingEvidence;
        const hasClose = ca?.decimalOdds != null && cb?.decimalOdds != null;
        quotes.push({
            book,
            close: hasClose ? [ca!.decimalOdds!, cb!.decimalOdds!] : null,
            closeAt: hasClose && ca!.observedAt && cb!.observedAt ? [ca!.observedAt, cb!.observedAt] : null,
            validClose: hasClose && ca!.isValidClose && cb!.isValidClose,
            open: qa.openingOdds != null && qb.openingOdds != null ? [qa.openingOdds, qb.openingOdds] : null,
            openAt: qa.openingAt && qb.openingAt ? [qa.openingAt, qb.openingAt] : null,
        });
    }
    const side = m.result?.winnerSide;
    return {
        slug: raw.slug,
        fetchedAt,
        start: m.scheduledStartAt,
        status: m.status,
        teams: [m.teamA.name, m.teamB.name],
        tournament: m.tournamentName,
        bestOf: m.bestOf,
        winner: side === "team_a" ? 0 : side === "team_b" ? 1 : null,
        quotes,
    };
}

export const oddsPath = (slug: string) => path.join(ODDS_DIR, `${slug}.json`);

export async function fetchOdds(slug: string): Promise<OddsFile | null> {
    const raw = (await get(`${BASE}/matches/${encodeURIComponent(slug)}/odds`)) as RawOdds | null;
    return raw ? slimOdds(raw, new Date().toISOString()) : null;
}

export const readListing = (): ListedMatch[] => (fs.existsSync(LISTING_PATH) ? (JSON.parse(fs.readFileSync(LISTING_PATH, "utf8")) as ListedMatch[]) : []);

export function readAllOdds(): OddsFile[] {
    if (!fs.existsSync(ODDS_DIR)) return [];
    return fs
        .readdirSync(ODDS_DIR)
        .filter((f) => f.endsWith(".json"))
        .map((f) => JSON.parse(fs.readFileSync(path.join(ODDS_DIR, f), "utf8")) as OddsFile);
}

const logit = (p: number) => Math.log(p / (1 - p));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
/** teamA's win probability with the bookmaker margin removed proportionally. */
export const devig = ([oa, ob]: [number, number]) => 1 / oa / (1 / oa + 1 / ob);

/** Earliest a book's first price may be and still count as an open. */
const OPEN_MIN_LEAD = 3 * 3600;

export interface Consensus {
    /** teamA's de-vigged probability, mean logit across independent books. */
    close: number;
    /** Unix seconds of the latest close used. */
    closeAt: number;
    open: number | null;
    /** Independent books behind the close. */
    books: number;
}

/** Skins of one bookmaker (1xBet, 22Bet, 1xBit, Megapari) post identical prices at the same instant, so those count once. */
export function consensus(f: OddsFile, closeLeadSec = 0): Consensus | null {
    const cutoff = Date.parse(f.start) / 1000 - closeLeadSec;
    const seen = new Set<string>();
    const closes: number[] = [];
    let closeAt = 0;
    const opens: number[] = [];
    for (const q of f.quotes) {
        if (!q.validClose || !q.close || !q.closeAt) continue;
        const at = Math.max(...q.closeAt.map((s) => Date.parse(s) / 1000));
        if (!(at < cutoff) || q.close.some((o) => !(o > 1))) continue;
        const key = `${q.close.join("/")}@${q.closeAt.join("/")}`;
        if (seen.has(key)) continue;
        seen.add(key);
        closes.push(logit(devig(q.close)));
        closeAt = Math.max(closeAt, at);
        if (q.open && q.openAt && q.open.every((o) => o > 1) && Math.max(...q.openAt.map((s) => Date.parse(s) / 1000)) <= cutoff - OPEN_MIN_LEAD) {
            opens.push(logit(devig(q.open)));
        }
    }
    if (!closes.length) return null;
    const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
    return { close: sigmoid(mean(closes)), closeAt, open: opens.length ? sigmoid(mean(opens)) : null, books: closes.length };
}
