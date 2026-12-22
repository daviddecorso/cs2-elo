import fs from "node:fs";
import path from "node:path";
import type { EventBracketFile, LiveBracketMap, LiveBracketMatch, LiveBracketOpponent, LiveBracketStage } from "../../../src/sim/types.ts";
import { parseTime, teamPage, type RawRow } from "../elo/normalize.ts";
import type { SeriesModel } from "./predict.ts";

interface BracketData {
    type?: unknown;
    bracketType?: unknown;
    bracketsection?: unknown;
    bracketindex?: unknown;
    header?: unknown;
    lowerMatchIds?: unknown;
    loweredges?: unknown;
    coordinates?: {
        roundIndex?: unknown;
        matchIndexInRound?: unknown;
    };
}

const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

const bracketDataOf = (row: RawRow): BracketData =>
    row.match2bracketdata && typeof row.match2bracketdata === "object" ? (row.match2bracketdata as BracketData) : {};

const localMatchId = (fullId: string, bracketId: string): string =>
    fullId.startsWith(`${bracketId}_`) ? fullId.slice(bracketId.length + 1) : fullId;

const HEADER_CODES: Record<string, string> = {
    "!tp": "3rd Place",
    "!r1": "Final",
    "!r2": "Semifinals",
    "!r3": "Quarterfinals",
    "!r4": "Round of 16",
    "!r5": "Round of 32",
    "!r6": "Round of 64",
    "!u1": "Grand Final",
    "!u2": "Upper Final",
    "!u3": "Upper Semifinals",
    "!u4": "Upper Quarterfinals",
    "!u5": "Upper Round of 16",
    "!l1": "Lower Final",
    "!l2": "Lower Final",
    "!l3": "Lower Semifinals",
    "!l4": "Lower Quarterfinals",
    "!l5": "Lower Round of 16",
    "!lx": "Lower Round",
};

/** Decodes Liquipedia's `!u3!x`-style header tokens into readable round labels. */
export const decodeRoundHeader = (raw: unknown): string | undefined => {
    const text = str(raw).trim();
    if (!text) return undefined;
    if (!text.startsWith("!")) return text;
    const match = /^!([a-z]+\d*|lx)(?:!(\d+|x))?$/i.exec(text);
    if (!match) return undefined;
    const code = `!${match[1].toLowerCase()}`;
    const base = HEADER_CODES[code];
    if (!base) return undefined;
    if (code === "!lx" && match[2] && match[2] !== "x") return `Lower Round ${match[2]}`;
    return base;
};

const parseOpponent = (raw: RawRow | undefined, walkover: boolean): LiveBracketOpponent => {
    if (!raw) return { team: null, label: "TBD", score: null };
    const template = str(raw.template).toLowerCase();
    const page = teamPage(raw);
    const isTbd = template === "tbd" || !page || page.toUpperCase() === "TBD";
    const status = str(raw.status).toUpperCase();
    const rawScore = Number(raw.score);
    const score = !walkover && Number.isFinite(rawScore) && rawScore >= 0 ? rawScore : null;
    const out: LiveBracketOpponent = {
        team: isTbd ? null : page,
        score,
    };
    if (isTbd) {
        const label = str(raw.name).trim();
        out.label = label && label.toUpperCase() !== "TBD" ? label : "TBD";
    }
    if (status && status !== "S") out.status = status;
    return out;
};

const parseMaps = (row: RawRow): LiveBracketMap[] | undefined => {
    const games = Array.isArray(row.match2games) ? (row.match2games as RawRow[]) : [];
    const maps: LiveBracketMap[] = [];
    for (const g of games) {
        if (str(g.resulttype).toLowerCase() === "np") continue;
        const map = str(g.map).trim();
        if (!map || map.toLowerCase() === "default") continue;
        const scores = Array.isArray(g.scores) ? g.scores.map(Number) : [];
        if (scores.length < 2 || !Number.isFinite(scores[0]) || !Number.isFinite(scores[1])) continue;
        const winner = g.winner === "1" ? 0 : g.winner === "2" ? 1 : null;
        maps.push({ map, scores: [scores[0], scores[1]], winner });
    }
    return maps.length > 0 ? maps : undefined;
};

const parseFeeds = (bd: BracketData, bracketId: string): LiveBracketMatch["feeds"] => {
    const lowerIds = Array.isArray(bd.lowerMatchIds) ? bd.lowerMatchIds.map(str) : [];
    const edges = Array.isArray(bd.loweredges) ? (bd.loweredges as Array<{ opponentIndex?: unknown; lowerMatchIndex?: unknown }>) : [];
    if (lowerIds.length === 0 || edges.length === 0) return undefined;
    const feeds: Array<{ from: string; slot: 0 | 1 }> = [];
    for (const edge of edges) {
        const slot = Number(edge.opponentIndex);
        const idx = Number(edge.lowerMatchIndex);
        if ((slot !== 0 && slot !== 1) || !Number.isInteger(idx) || idx < 0 || idx >= lowerIds.length) continue;
        const target = lowerIds[idx];
        if (!target) continue;
        feeds.push({ from: localMatchId(target, bracketId), slot });
    }
    return feeds.length > 0 ? feeds : undefined;
};

const parseDate = (row: RawRow): string | undefined => {
    if (Number(row.dateexact) !== 1) return undefined;
    const raw = str(row.date).trim();
    if (!raw || raw.startsWith("0000-") || raw.startsWith("1970-")) return undefined;
    return raw.slice(0, 16);
};

const stageName = (rows: RawRow[], parentPage: string): string => {
    const section = str(rows[0]?.section).trim();
    const page = str(rows[0]?.pagename);
    if (section && section.toLowerCase() !== "results" && section.toLowerCase() !== "bracket") return section;
    if (page && page !== parentPage && page.startsWith(`${parentPage}/`)) {
        return page.slice(parentPage.length + 1).replace(/_/g, " ");
    }
    return section || "Bracket";
};

export interface ExtractLiveBracketsOptions {
    /** Returns P(teamA beats teamB) in a BoN series, or null if unavailable. */
    oddsFn?: (teamA: string, teamB: string, bestOf: number) => number | null;
}

/** Extracts display-ready Liquipedia bracket trees for one event from raw `/match` rows. */
export const extractLiveBrackets = (
    matchRows: RawRow[],
    parentPage: string,
    options: ExtractLiveBracketsOptions = {}
): LiveBracketStage[] => {
    const byMatchId = new Map<string, RawRow>();
    for (const row of matchRows) {
        if (row.parent !== parentPage && row.pagename !== parentPage) continue;
        const id = str(row.match2id);
        if (!id) continue;
        const prev = byMatchId.get(id);
        if (!prev || (Number(row.finished) === 1 && Number(prev.finished) !== 1)) {
            byMatchId.set(id, row);
        }
    }

    const groups = new Map<string, { page: string; bracketId: string; rows: RawRow[] }>();
    for (const row of byMatchId.values()) {
        const bd = bracketDataOf(row);
        if (bd.type !== "bracket") continue;
        const bracketId = str(row.match2bracketid);
        if (!bracketId) continue;
        const page = str(row.pagename) || parentPage;
        const key = `${page}\u0000${bracketId}`;
        const existing = groups.get(key);
        if (existing) existing.rows.push(row);
        else groups.set(key, { page, bracketId, rows: [row] });
    }

    const ordered = [...groups.values()].sort((a, b) => {
        if (a.page === b.page) {
            const biA = Number(bracketDataOf(a.rows[0]).bracketindex ?? 999);
            const biB = Number(bracketDataOf(b.rows[0]).bracketindex ?? 999);
            if (biA !== biB) return biA - biB;
        }
        const tA = Math.min(...a.rows.map((r) => parseTime(r) || Infinity));
        const tB = Math.min(...b.rows.map((r) => parseTime(r) || Infinity));
        if (tA !== tB) return tA - tB;
        return a.bracketId.localeCompare(b.bracketId);
    });

    const nameCounts = new Map<string, number>();
    const rawStages = ordered.map(({ page, bracketId, rows }) => {
        const name = stageName(rows, parentPage);
        nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
        const bracketType = str(bracketDataOf(rows[0]).bracketType) || undefined;
        const roundHeaders: Record<string, string> = {};

        const matches: LiveBracketMatch[] = rows.map((row) => {
            const fullId = str(row.match2id);
            const id = localMatchId(fullId, bracketId);
            const bd = bracketDataOf(row);
            const round = Number.isInteger(Number(bd.coordinates?.roundIndex)) ? Number(bd.coordinates?.roundIndex) : 0;
            const matchIndex = Number.isInteger(Number(bd.coordinates?.matchIndexInRound))
                ? Number(bd.coordinates?.matchIndexInRound)
                : 0;
            const lane: LiveBracketMatch["lane"] =
                id === "RxMTP" ? "third" : str(bd.bracketsection) === "lower" ? "lower" : "upper";

            const header = decodeRoundHeader(bd.header);
            const headerKey = `${lane}:${round}`;
            if (header && !roundHeaders[headerKey]) roundHeaders[headerKey] = header;

            const finished = Number(row.finished) === 1;
            const walkover = Boolean(str(row.walkover)) || str(row.resulttype).toLowerCase() === "default";
            const winner: 0 | 1 | null = finished ? (row.winner === "1" ? 0 : row.winner === "2" ? 1 : null) : null;
            const opps = Array.isArray(row.match2opponents) ? (row.match2opponents as RawRow[]) : [];
            const opponents: [LiveBracketOpponent, LiveBracketOpponent] = [
                parseOpponent(opps[0], walkover),
                parseOpponent(opps[1], walkover),
            ];
            const bestOf = Number.isInteger(Number(row.bestof)) && Number(row.bestof) > 0 ? Number(row.bestof) : 3;
            const date = parseDate(row);
            const maps = parseMaps(row);
            const feeds = parseFeeds(bd, bracketId);

            let odds: [number, number] | undefined;
            if (!finished && opponents[0].team && opponents[1].team && options.oddsFn) {
                const p = options.oddsFn(opponents[0].team, opponents[1].team, bestOf);
                if (p !== null && Number.isFinite(p)) {
                    const p0 = Math.round(p * 10000) / 10000;
                    odds = [p0, Math.round((1 - p0) * 10000) / 10000];
                }
            }

            return {
                id,
                round,
                matchIndex,
                lane,
                bestOf,
                ...(date ? { date } : {}),
                finished,
                winner,
                ...(walkover ? { walkover: true } : {}),
                opponents,
                ...(maps ? { maps } : {}),
                ...(feeds ? { feeds } : {}),
                ...(odds ? { odds } : {}),
            };
        });

        matches.sort((a, b) => a.round - b.round || a.matchIndex - b.matchIndex || a.id.localeCompare(b.id));

        return {
            id: bracketId,
            name,
            page,
            ...(bracketType ? { bracketType } : {}),
            ...(Object.keys(roundHeaders).length > 0 ? { roundHeaders } : {}),
            matches,
        };
    });

    const seenNames = new Map<string, number>();
    return rawStages.map((stage) => {
        if ((nameCounts.get(stage.name) ?? 0) <= 1) return stage;
        const n = (seenNames.get(stage.name) ?? 0) + 1;
        seenNames.set(stage.name, n);
        return { ...stage, name: `${stage.name} ${n}` };
    });
};

export interface BracketEventTarget {
    slug: string;
    name: string;
    liquipedia: string;
    tier: number | null;
}

export const BRACKETS_BUDGET = 1_000_000;

/** Builds `EventBracketFile` entries for every target event that has at least one Liquipedia bracket. */
export const buildEventBracketFiles = (
    targets: BracketEventTarget[],
    matchRows: RawRow[],
    opts: { asOf: string; generatedAt: string; predictor?: SeriesModel }
): Array<[string, EventBracketFile]> => {
    const seen = new Set<string>();
    const out: Array<[string, EventBracketFile]> = [];
    for (const target of targets) {
        if (seen.has(target.slug)) continue;
        seen.add(target.slug);
        if (opts.predictor) {
            opts.predictor.setHorizon(0);
            opts.predictor.setTier?.(target.tier);
        }
        const stages = extractLiveBrackets(matchRows, target.liquipedia, {
            oddsFn: opts.predictor
                ? (a, b, bestOf) => opts.predictor!.seriesProbability(a, b, bestOf)
                : undefined,
        });
        if (stages.length === 0) continue;
        out.push([
            `${target.slug}.json`,
            {
                slug: target.slug,
                name: target.name,
                liquipedia: target.liquipedia,
                asOf: opts.asOf,
                generatedAt: opts.generatedAt,
                stages,
            },
        ]);
    }
    return out;
};

/** Writes `brackets/<slug>.json` under `outDir`, enforcing `budget` and removing stale files. */
export const writeEventBracketFiles = (
    outDir: string,
    files: Array<[string, EventBracketFile]>,
    budget = BRACKETS_BUDGET
): { bytes: number; slugs: string[] } => {
    const serialized = files.map(([name, data]): [string, string] => [name, JSON.stringify(data)]);
    const bytes = serialized.reduce((sum, [, json]) => sum + Buffer.byteLength(json), 0);
    if (bytes > budget) {
        throw new Error(`Event bracket files are ${bytes} bytes, over the ${budget}-byte budget; nothing written.`);
    }
    fs.mkdirSync(outDir, { recursive: true });
    const written = new Set(serialized.map(([name]) => name));
    for (const stale of fs.readdirSync(outDir).filter((f) => f.endsWith(".json") && !written.has(f))) {
        fs.rmSync(path.join(outDir, stale));
    }
    for (const [name, json] of serialized) {
        fs.writeFileSync(path.join(outDir, name), json);
    }
    return { bytes, slugs: files.map(([, f]) => f.slug) };
};
