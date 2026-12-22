import type { RawRow } from "../../elo/normalize.ts";
import { knownMatches, StageLocks } from "../locks.ts";
import type { BracketMatch, StageConfig } from "../config.ts";
import { LARGE_ROUND } from "./elimination.ts";
import type { EventRole } from "./genericFormat.ts";

const nextPowerOfTwo = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(n, 1)));
const range = (from: number, to: number) => (from === to ? `${from}` : `${from}-${to}`);

const singleElimExits = (teams: number, advance: number): Record<string, string> => {
    const size = nextPowerOfTwo(teams);
    const exits: Record<string, string> = {};
    for (let round = 1, alive = size; alive > Math.max(advance, 1); round++, alive /= 2) {
        const last = round === 1 ? teams : alive;
        exits[`r${round}`] = range(alive / 2 + 1, last);
    }
    if (advance === 0) exits.champion = "1";
    else exits.advance = range(1, advance);
    return exits;
};

const DOUBLE_ELIM_TYPES: Record<string, { size: number; advance: 0 | 2 }> = {
    "Bracket/4U2L1D": { size: 4, advance: 0 },
    "Bracket/4-1Q-U-2L1D-1Q": { size: 4, advance: 2 },
    "Bracket/8U4L2DSL1D": { size: 8, advance: 0 },
    "Bracket/8-1Q-U-4L2DSL1D-1Q": { size: 8, advance: 2 },
    "Bracket/16U8L4DSL2DSL1D": { size: 16, advance: 0 },
    "Bracket/16-1Q-U-8L4DSL2DSL1D-1Q": { size: 16, advance: 2 },
};

const DOUBLE_ELIM_LB_EXITS: Record<number, Record<string, string>> = {
    4: { "lb-r1": "4", "lb-r2": "3" },
    8: { "lb-r1": "7-8", "lb-r2": "5-6", "lb-r3": "4", "lb-r4": "3" },
    16: { "lb-r1": "13-16", "lb-r2": "9-12", "lb-r3": "7-8", "lb-r4": "5-6", "lb-r5": "4", "lb-r6": "3" },
};

interface QualifyingDeSpec {
    size: number;
    advance: number;
    matches: BracketMatch[];
    qualify: string[];
    /** Per-match exit rank interval `[from, to]` within one group of `size` teams. */
    exitRanks: Record<string, [number, number]>;
}

const QUALIFYING_DE_TYPES: Record<string, QualifyingDeSpec> = {
    "Bracket/8-2QL-U-4L2DS-1Q": {
        size: 8,
        advance: 3,
        matches: [
            { id: "u1", teams: ["s1", "s2"] },
            { id: "u2", teams: ["s3", "s4"] },
            { id: "u3", teams: ["s5", "s6"] },
            { id: "u4", teams: ["s7", "s8"] },
            { id: "l1", teams: ["l:u1", "l:u2"] },
            { id: "l2", teams: ["l:u3", "l:u4"] },
            { id: "u5", teams: ["w:u1", "w:u2"] },
            { id: "u6", teams: ["w:u3", "w:u4"] },
            { id: "l3", teams: ["w:l1", "l:u6"] },
            { id: "l4", teams: ["w:l2", "l:u5"] },
            { id: "uf", teams: ["w:u5", "w:u6"] },
            { id: "lf", teams: ["w:l3", "w:l4"] },
        ],
        qualify: ["w:uf", "l:uf", "w:lf"],
        exitRanks: { l1: [7, 8], l2: [7, 8], l3: [5, 6], l4: [5, 6], lf: [4, 4] },
    },
    "Bracket/8-2Q-U-4L2D-2Q": {
        size: 8,
        advance: 4,
        matches: [
            { id: "u1", teams: ["s1", "s2"] },
            { id: "u2", teams: ["s3", "s4"] },
            { id: "u3", teams: ["s5", "s6"] },
            { id: "u4", teams: ["s7", "s8"] },
            { id: "l1", teams: ["l:u1", "l:u2"] },
            { id: "l2", teams: ["l:u3", "l:u4"] },
            { id: "u5", teams: ["w:u1", "w:u2"] },
            { id: "u6", teams: ["w:u3", "w:u4"] },
            { id: "l3", teams: ["w:l1", "l:u6"] },
            { id: "l4", teams: ["w:l2", "l:u5"] },
        ],
        qualify: ["w:u5", "w:u6", "w:l3", "w:l4"],
        exitRanks: { l1: [7, 8], l2: [7, 8], l3: [5, 6], l4: [5, 6] },
    },
    "Bracket/16-4Q-U-8L4D-4Q": {
        size: 16,
        advance: 8,
        matches: [
            { id: "u1", teams: ["s1", "s2"] },
            { id: "u2", teams: ["s3", "s4"] },
            { id: "u3", teams: ["s5", "s6"] },
            { id: "u4", teams: ["s7", "s8"] },
            { id: "u5", teams: ["s9", "s10"] },
            { id: "u6", teams: ["s11", "s12"] },
            { id: "u7", teams: ["s13", "s14"] },
            { id: "u8", teams: ["s15", "s16"] },
            { id: "l1", teams: ["l:u1", "l:u2"] },
            { id: "l2", teams: ["l:u3", "l:u4"] },
            { id: "l3", teams: ["l:u5", "l:u6"] },
            { id: "l4", teams: ["l:u7", "l:u8"] },
            { id: "u9", teams: ["w:u1", "w:u2"] },
            { id: "u10", teams: ["w:u3", "w:u4"] },
            { id: "u11", teams: ["w:u5", "w:u6"] },
            { id: "u12", teams: ["w:u7", "w:u8"] },
            { id: "l5", teams: ["w:l1", "l:u12"] },
            { id: "l6", teams: ["w:l2", "l:u11"] },
            { id: "l7", teams: ["w:l3", "l:u10"] },
            { id: "l8", teams: ["w:l4", "l:u9"] },
        ],
        qualify: ["w:u9", "w:u10", "w:u11", "w:u12", "w:l5", "w:l6", "w:l7", "w:l8"],
        exitRanks: {
            l1: [13, 16],
            l2: [13, 16],
            l3: [13, 16],
            l4: [13, 16],
            l5: [9, 12],
            l6: [9, 12],
            l7: [9, 12],
            l8: [9, 12],
        },
    },
};

const scaleExitRanks = (exitRanks: Record<string, [number, number]>, groupCount: number, advanceLabel?: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [id, [from, to]] of Object.entries(exitRanks)) {
        out[id] = range((from - 1) * groupCount + 1, to * groupCount);
    }
    if (advanceLabel) out.advance = advanceLabel;
    return out;
};

const thirdPlaceBracket = (size: 4 | 8, finalBo?: number): { matches: BracketMatch[]; exits: Record<string, string> } => {
    const gf = (a: string, b: string): BracketMatch => (finalBo ? { id: "gf", teams: [a, b], bestOf: finalBo } : { id: "gf", teams: [a, b] });
    if (size === 4) {
        return {
            matches: [
                { id: "sf1", teams: ["s1", "s4"] },
                { id: "sf2", teams: ["s2", "s3"] },
                { id: "third", teams: ["l:sf1", "l:sf2"] },
                gf("w:sf1", "w:sf2"),
            ],
            exits: { third: "4", "w:third": "3", gf: "2", "w:gf": "1" },
        };
    }
    return {
        matches: [
            { id: "qf1", teams: ["s1", "s8"] },
            { id: "qf2", teams: ["s4", "s5"] },
            { id: "qf3", teams: ["s2", "s7"] },
            { id: "qf4", teams: ["s3", "s6"] },
            { id: "sf1", teams: ["w:qf1", "w:qf2"] },
            { id: "sf2", teams: ["w:qf3", "w:qf4"] },
            { id: "third", teams: ["l:sf1", "l:sf2"] },
            gf("w:sf1", "w:sf2"),
        ],
        exits: { qf1: "5-8", qf2: "5-8", qf3: "5-8", qf4: "5-8", third: "4", "w:third": "3", gf: "2", "w:gf": "1" },
    };
};

type BracketData = {
    type?: unknown;
    bracketType?: unknown;
    bracketsection?: unknown;
    bracketindex?: unknown;
    upperMatchId?: unknown;
    lowerMatchIds?: unknown;
    loweredges?: unknown;
    thirdplace?: unknown;
    coordinates?: { roundIndex?: unknown; matchIndexInRound?: unknown };
};

const bracketDataOf = (row: RawRow): BracketData => (row.match2bracketdata && typeof row.match2bracketdata === "object" ? (row.match2bracketdata as BracketData) : {});
const isThirdPlaceMatch = (row: RawRow) => /_RxMTP$/.test(String(row.match2id ?? ""));
const positiveBo = (row: RawRow) => {
    const n = Number(row.bestof);
    return Number.isInteger(n) && n > 0 ? n : null;
};

const modeOf = (values: number[]): number | undefined => {
    const counts = new Map<number, number>();
    for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0];
};

const inferBestOf = (rows: RawRow[], singleElim: boolean, hasFinal: boolean): StageConfig["bestOf"] => {
    const finalMatch = hasFinal
        ? rows.find((r) => !isThirdPlaceMatch(r) && String(bracketDataOf(r).upperMatchId ?? "") === "")
        : undefined;
    const byRound = new Map<number, RawRow[]>();
    for (const r of rows) {
        if (isThirdPlaceMatch(r)) continue;
        const round = Number(bracketDataOf(r).coordinates?.roundIndex);
        if (Number.isInteger(round)) byRound.set(round, [...(byRound.get(round) ?? []), r]);
    }
    const largeMatches = singleElim ? [...byRound.values()].filter((rs) => rs.length > LARGE_ROUND).flat() : [];
    const largeSet = new Set(largeMatches);
    const regularBos = rows
        .filter((r) => r !== finalMatch && !largeSet.has(r))
        .map(positiveBo)
        .filter((v): v is number => v !== null);
    const allBos = rows.map(positiveBo).filter((v): v is number => v !== null);
    const def = modeOf(regularBos) ?? modeOf(allBos) ?? 3;
    const finalBo = finalMatch ? positiveBo(finalMatch) : null;
    const largeBo = modeOf(largeMatches.map(positiveBo).filter((v): v is number => v !== null));
    return {
        default: def,
        ...(finalBo && finalBo !== def ? { final: finalBo } : {}),
        ...(largeBo && largeBo !== def ? { largeRound: largeBo } : {}),
    };
};

const localId = (row: RawRow): string => {
    const full = String(row.match2id ?? "");
    const bid = String(row.match2bracketid ?? "");
    return bid && full.startsWith(`${bid}_`) ? full.slice(bid.length + 1) : full;
};

/** Compiles any pure upper-lane single-elimination / stepladder DAG from `lowerMatchIds` + `loweredges` into a `bracket` stage. */
const compileSingleElimGraph = (
    rows: RawRow[],
    page: string,
    teams: number,
    opts: { id?: string; name?: string; sections?: string[]; from?: string[] } = {}
): StageConfig | null => {
    const tpRow = rows.find(isThirdPlaceMatch);
    const regular = rows.filter((r) => !isThirdPlaceMatch(r));
    if (regular.length === 0) return null;
    if (regular.some((r) => String(bracketDataOf(r).bracketsection ?? "upper") === "lower")) return null;

    const sorted = [...regular].sort((a, b) => {
        const ca = bracketDataOf(a).coordinates;
        const cb = bracketDataOf(b).coordinates;
        const ra = Number(ca?.roundIndex ?? 0);
        const rb = Number(cb?.roundIndex ?? 0);
        if (ra !== rb) return ra - rb;
        const ma = Number(ca?.matchIndexInRound ?? 0);
        const mb = Number(cb?.matchIndexInRound ?? 0);
        if (ma !== mb) return ma - mb;
        return localId(a).localeCompare(localId(b));
    });

    const allBos = rows.map(positiveBo).filter((v): v is number => v !== null);
    const defaultBo = modeOf(allBos) ?? 3;

    const seen = new Set<string>();
    const consumedWinners = new Set<string>();
    const matches: BracketMatch[] = [];
    const roundById = new Map<string, number>();
    const feedsById = new Map<string, string[]>();
    let nextSeed = 1;

    for (const row of sorted) {
        const id = localId(row);
        if (!id || seen.has(id)) return null;
        const bd = bracketDataOf(row);
        const lowerIds = Array.isArray(bd.lowerMatchIds) ? bd.lowerMatchIds.map(String) : [];
        const edges = Array.isArray(bd.loweredges) ? (bd.loweredges as Array<{ opponentIndex?: unknown; lowerMatchIndex?: unknown }>) : [];
        const bid = String(row.match2bracketid ?? "");

        const slotRefs: [string | null, string | null] = [null, null];
        const feeds: string[] = [];
        for (const edge of edges) {
            const slot = Number(edge.opponentIndex);
            const idx = Number(edge.lowerMatchIndex);
            if ((slot !== 0 && slot !== 1) || !Number.isInteger(idx) || idx < 0 || idx >= lowerIds.length) return null;
            const rawFrom = lowerIds[idx];
            const fromId = bid && rawFrom.startsWith(`${bid}_`) ? rawFrom.slice(bid.length + 1) : rawFrom;
            if (!seen.has(fromId) || consumedWinners.has(fromId) || slotRefs[slot] !== null) return null;
            slotRefs[slot] = `w:${fromId}`;
            consumedWinners.add(fromId);
            feeds.push(fromId);
        }

        const teamsTuple: [string, string] = [
            slotRefs[0] ?? `s${nextSeed++}`,
            slotRefs[1] ?? `s${nextSeed++}`,
        ];
        const bo = positiveBo(row);
        matches.push({ id, teams: teamsTuple, ...(bo && bo !== defaultBo ? { bestOf: bo } : {}) });
        seen.add(id);
        roundById.set(id, Number(bd.coordinates?.roundIndex ?? 0));
        feedsById.set(id, feeds);
    }

    if (nextSeed - 1 !== teams) return null;

    const terminals = matches.filter((m) => !consumedWinners.has(m.id));
    if (terminals.length === 0) return null;

    const exits: Record<string, string> = {};
    let advance = 0;
    let qualify: string[] | undefined;

    if (terminals.length === 1) {
        const final = terminals[0];
        const finalFeeds = feedsById.get(final.id) ?? [];
        if (tpRow) {
            if (finalFeeds.length !== 2) return null;
            const tpBo = positiveBo(tpRow);
            const finalIdx = matches.indexOf(final);
            matches.splice(finalIdx, 0, {
                id: "third",
                teams: [`l:${finalFeeds[0]}`, `l:${finalFeeds[1]}`],
                ...(tpBo && tpBo !== defaultBo ? { bestOf: tpBo } : {}),
            });
            exits.third = "4";
            exits["w:third"] = "3";
        }
        exits[final.id] = "2";
        exits[`w:${final.id}`] = "1";
    } else {
        if (tpRow) return null;
        advance = terminals.length;
        qualify = terminals.map((m) => `w:${m.id}`);
        exits.advance = range(1, advance);
    }

    const eliminated = matches.filter((m) => {
        if (m.id === "third") return false;
        if (terminals.length === 1 && m.id === terminals[0].id) return false;
        if (tpRow && terminals.length === 1 && (feedsById.get(terminals[0].id) ?? []).includes(m.id)) return false;
        return true;
    });

    const byRound = new Map<number, BracketMatch[]>();
    for (const m of eliminated) {
        const r = roundById.get(m.id) ?? 0;
        byRound.set(r, [...(byRound.get(r) ?? []), m]);
    }
    let bottom = teams;
    for (const [, rMatches] of [...byRound.entries()].sort((a, b) => a[0] - b[0])) {
        const top = bottom - rMatches.length + 1;
        const label = range(top, bottom);
        for (const m of rMatches) exits[m.id] = label;
        bottom = top - 1;
    }

    return {
        id: opts.id ?? "main",
        name: opts.name ?? "Single elimination",
        page,
        ...(opts.sections ? { sections: opts.sections } : {}),
        ...(opts.from ? { from: opts.from } : {}),
        format: "bracket",
        bestOf: { default: defaultBo },
        ...(opts.from ? {} : { invited: [] }),
        advance,
        matches,
        ...(qualify ? { qualify } : {}),
        exits,
    };
};

const singleBracketStage = (
    rows: RawRow[],
    page: string,
    teams: number,
    role: EventRole,
    qualifying: number | undefined,
    opts: { id?: string; name?: string; sections?: string[]; from?: string[]; groupCount?: number; hasNextStage?: boolean } = {}
): StageConfig | null => {
    const bracketTypes = new Set(rows.map((r) => String(bracketDataOf(r).bracketType ?? "")));
    if (bracketTypes.size !== 1) return null;
    const bracketType = [...bracketTypes][0];

    const de = DOUBLE_ELIM_TYPES[bracketType];
    if (de) {
        if (teams !== de.size) return null;
        const exits: Record<string, string> = {
            ...DOUBLE_ELIM_LB_EXITS[de.size],
            ...(de.advance === 2 ? { advance: "1-2" } : { gf: "2", champion: "1" }),
        };
        return {
            id: opts.id ?? "main",
            name: opts.name ?? "Double elimination",
            page,
            ...(opts.sections ? { sections: opts.sections } : {}),
            ...(opts.from ? { from: opts.from } : {}),
            format: "double_elim",
            bestOf: inferBestOf(rows, false, de.advance === 0),
            ...(opts.from ? {} : { invited: [] }),
            advance: de.advance,
            exits,
        };
    }

    const qde = QUALIFYING_DE_TYPES[bracketType];
    if (qde) {
        if (teams !== qde.size) return null;
        const groupCount = opts.groupCount ?? 1;
        const advanceLabel = opts.hasNextStage ? undefined : range(1, qde.advance * groupCount);
        return {
            id: opts.id ?? "main",
            name: opts.name ?? "Double elimination",
            page,
            ...(opts.sections ? { sections: opts.sections } : {}),
            ...(opts.from ? { from: opts.from } : {}),
            format: "bracket",
            bestOf: { default: inferBestOf(rows, false, false).default },
            ...(opts.from ? {} : { invited: [] }),
            advance: qde.advance,
            matches: qde.matches,
            qualify: qde.qualify,
            exits: scaleExitRanks(qde.exitRanks, groupCount, advanceLabel),
        };
    }

    const se = /^Bracket\/(\d+)(?:-(\d+)Q)?$/.exec(bracketType);
    if (se) {
        const size = Number(se[1]);
        const parsedAdvance = se[2] ? Number(se[2]) : 0;
        if (size >= 2 && (size & (size - 1)) === 0 && nextPowerOfTwo(teams) === size) {
            const hasThirdPlace = rows.some((r) => isThirdPlaceMatch(r) || Boolean(bracketDataOf(r).thirdplace));
            const advance = parsedAdvance > 0 ? parsedAdvance : role === "qualifier" && qualifying === 1 ? 1 : 0;
            const bestOf = inferBestOf(rows, true, advance === 0);

            if (hasThirdPlace) {
                if (advance !== 0 || (teams !== 4 && teams !== 8)) return null;
                const { matches, exits } = thirdPlaceBracket(teams, bestOf.final);
                return {
                    id: opts.id ?? "main",
                    name: opts.name ?? "Single elimination",
                    page,
                    ...(opts.sections ? { sections: opts.sections } : {}),
                    ...(opts.from ? { from: opts.from } : {}),
                    format: "bracket",
                    bestOf: { default: bestOf.default },
                    ...(opts.from ? {} : { invited: [] }),
                    advance: 0,
                    matches,
                    exits,
                };
            }

            return {
                id: opts.id ?? "main",
                name: opts.name ?? "Single elimination",
                page,
                ...(opts.sections ? { sections: opts.sections } : {}),
                ...(opts.from ? { from: opts.from } : {}),
                format: "single_elim",
                bestOf,
                ...(opts.from ? {} : { invited: [] }),
                advance,
                exits: singleElimExits(teams, advance),
            };
        }
    }

    return compileSingleElimGraph(rows, page, teams, opts);
};

/** Multi-stage or single-stage format read from Liquipedia's `match2bracketdata`, or null when unrecognized. */
export const bracketStagesFromMatches = (
    matchRows: RawRow[],
    page: string,
    teams: number,
    role: EventRole,
    qualifying?: number
): StageConfig[] | null => {
    if (teams < 2) return null;
    const byId = new Map<string, RawRow>();
    for (const r of matchRows) {
        if (r.pagename !== page || !r.match2id) continue;
        byId.set(String(r.match2id), r);
    }
    const rows = [...byId.values()];
    if (rows.length === 0) return null;
    if (rows.some((r) => bracketDataOf(r).type !== "bracket")) return null;

    const byBracket = new Map<string, RawRow[]>();
    for (const r of rows) {
        const bid = String(r.match2bracketid ?? "");
        if (!bid) return null;
        byBracket.set(bid, [...(byBracket.get(bid) ?? []), r]);
    }

    if (byBracket.size === 1) {
        const stage = singleBracketStage(rows, page, teams, role, qualifying);
        return stage ? [stage] : null;
    }

    // Multi-bracket: identical qualifying groups feeding an optional playoffs bracket.
    const groups = [...byBracket.values()].sort(
        (a, b) => Number(bracketDataOf(a[0]).bracketindex ?? 999) - Number(bracketDataOf(b[0]).bracketindex ?? 999)
    );
    const typeOf = (rs: RawRow[]) => String(bracketDataOf(rs[0]).bracketType ?? "");
    const firstType = typeOf(groups[0]);
    const qde = QUALIFYING_DE_TYPES[firstType];
    if (!qde) return null;

    const groupBrackets = groups.filter((rs) => typeOf(rs) === firstType);
    const otherBrackets = groups.filter((rs) => typeOf(rs) !== firstType);
    if (groupBrackets.length < 2 || otherBrackets.length > 1) return null;
    if (groupBrackets.length * qde.size !== teams) return null;

    const hasPlayoffs = otherBrackets.length === 1;
    const groupStages: StageConfig[] = [];
    for (let i = 0; i < groupBrackets.length; i++) {
        const rs = groupBrackets[i];
        const section = String(rs[0]?.section ?? "").trim();
        const id = `group${String.fromCharCode(65 + i)}`;
        const name = section || `Group ${String.fromCharCode(65 + i)}`;
        const stage = singleBracketStage(rs, page, qde.size, role, undefined, {
            id,
            name,
            ...(section ? { sections: [section] } : {}),
            groupCount: groupBrackets.length,
            hasNextStage: hasPlayoffs,
        });
        if (!stage) return null;
        groupStages.push(stage);
    }

    if (!hasPlayoffs) return groupStages;

    const playoffRows = otherBrackets[0];
    const playoffSection = String(playoffRows[0]?.section ?? "").trim();
    const playoffTeams = groupBrackets.length * qde.advance;
    const playoffs = singleBracketStage(playoffRows, page, playoffTeams, role, qualifying, {
        id: "playoffs",
        name: playoffSection || "Playoffs",
        ...(playoffSection ? { sections: [playoffSection] } : {}),
        from: groupStages.map((s) => s.id),
    });
    if (!playoffs) return null;
    return [...groupStages, playoffs];
};

/** Fills each entry stage from its opening round; null unless that names every team in it. */
const drawnStages = (stages: StageConfig[], matchRows: RawRow[], page: string, teams: number): StageConfig[] | null => {
    const entries = stages.filter((s) => !s.from);
    const perStage = teams / entries.length;
    const drawn = stages.map((s) => {
        if (s.from) return s;
        const invited = new StageLocks(knownMatches(matchRows, page, s.sections)).pairings(1).flat();
        return { ...s, invited };
    });
    return drawn.every((s) => s.from || new Set(s.invited).size === perStage) ? drawn : null;
};

export interface LiveFormat {
    stages: StageConfig[];
    /** Team → placement label for teams already out. */
    settled: Record<string, string>;
}

/** The drawn playoff bracket left once every other match is played and each team outside it has a placement. */
const playoffsOnly = (
    matchRows: RawRow[],
    page: string,
    teams: number,
    role: EventRole,
    placed: Record<string, string>
): LiveFormat | null => {
    const rows = [...new Map(matchRows.filter((r) => r.pagename === page && r.match2id).map((r) => [String(r.match2id), r])).values()];
    const playoffRows = rows.filter((r) => bracketDataOf(r).type === "bracket");
    if (new Set(playoffRows.map((r) => r.match2bracketid)).size !== 1) return null;
    if (rows.some((r) => bracketDataOf(r).type !== "bracket" && Number(r.finished) !== 1)) return null;

    const size = Number(/^Bracket\/(\d+)/.exec(String(bracketDataOf(playoffRows[0]).bracketType ?? ""))?.[1]);
    const section = String(playoffRows[0].section ?? "");
    const stage =
        size > 0 &&
        singleBracketStage(playoffRows, page, size, role, undefined, {
            id: "playoffs",
            name: section || "Playoffs",
            ...(section ? { sections: [section] } : {}),
        });
    const drawn = stage ? drawnStages([stage], playoffRows, page, size) : null;
    if (!drawn) return null;

    const playing = new Set(drawn[0].invited);
    const settled = Object.fromEntries(Object.entries(placed).filter(([team]) => !playing.has(team)));
    return size + Object.keys(settled).length === teams ? { stages: drawn, settled } : null;
};

/** What's left of an event under way, its draw filled in; null when Liquipedia's rows don't determine it. */
export const liveFormat = (
    matchRows: RawRow[],
    page: string,
    teams: number,
    role: EventRole,
    placed: Record<string, string>,
    qualifying?: number
): LiveFormat | null => {
    if (!matchRows.some((r) => r.pagename === page && Number(r.finished) === 1)) return null;
    const brackets = bracketStagesFromMatches(matchRows, page, teams, role, qualifying);
    if (!brackets) return playoffsOnly(matchRows, page, teams, role, placed);
    const stages = drawnStages(brackets, matchRows, page, teams);
    return stages && { stages, settled: {} };
};
