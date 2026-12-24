import type { Region, Roster } from "../../../src/vrs/types.ts";
import { teamPage, type RawRow } from "../elo/normalize.ts";
import type { EventConfig, StageConfig } from "./config.ts";
import { REGIONS, type InviteConfig, type InviteStage } from "./invites.ts";

export interface ResolveContext {
    matchRows: RawRow[];
    placementRows: RawRow[];
    invites: InviteConfig[];
    /** Valve's published standings at a snapshot date, or null when it isn't in the vendored repo. */
    snapshot: (date: string) => Roster[] | null;
    /** Valve's most recent published standings, which seed announced Swiss fields. */
    latest: () => Roster[] | null;
}

export interface ResolvedEvent {
    config: EventConfig;
    /** Stage id → `config`, `draw`, `announced` or `vrs <date>`. */
    sources: Record<string, string>;
    /** Why stages left pending couldn't be filled. */
    unresolved: string[];
    /** Participant's current team page → its earlier pages, from Liquipedia's `opponentaliases`. */
    previousNames: Map<string, string[]>;
}

/** Earlier pages per participant of `parent`, so a renamed team keeps the rating built under its old page. */
export const previousNames = (placementRows: RawRow[], parent: string, pages: Map<string, string>): Map<string, string[]> => {
    const out = new Map<string, string[]>();
    for (const row of placementRows) {
        if (row.parent !== parent || row.opponenttype !== "team" || !row.opponenttemplate) continue;
        const current = pages.get(String(row.opponenttemplate).toLowerCase()) ?? String(row.opponentname);
        const aliases = Object.values(((row.extradata ?? {}) as RawRow).opponentaliases ?? {}).map((t) => String(t).toLowerCase());
        const earlier = [String(row.opponentname), ...aliases.map((t) => pages.get(t)).filter((p): p is string => !!p)];
        const names = [...new Set(earlier)].filter((n) => n && n !== current && n !== "TBD");
        if (names.length) out.set(current, names);
    }
    return out;
};

const opponents = (m: RawRow): RawRow[] => (Array.isArray(m.match2opponents) ? (m.match2opponents as RawRow[]) : []);
const isSeed = (ref: string) => /^s\d+$/.test(ref);

/** Liquipedia team template → team page, as the Elo feed keys teams. */
export const templatePages = (matchRows: RawRow[]): Map<string, string> => {
    const pages = new Map<string, string>();
    for (const m of matchRows) {
        for (const o of opponents(m)) {
            const tt = o.teamtemplate as RawRow | undefined;
            if (tt?.template && tt.page) pages.set(String(tt.template).toLowerCase(), String(tt.page));
        }
    }
    return pages;
};

/** Seeds from round 1 of a posted bracket: the config's all-seed matches, in order, against Liquipedia's first round-1 matches (or matchlist opening rows) by `match2id`. */
export const drawSeeds = (stage: StageConfig, matchRows: RawRow[]): string[] | string => {
    const seedMatches = (stage.matches ?? []).filter((m) => m.teams.every(isSeed));
    if (seedMatches.length === 0) return "no all-seed matches in config";
    const bracketById = new Map<string, RawRow>();
    const matchlistById = new Map<string, RawRow>();
    for (const m of matchRows) {
        if (m.pagename !== stage.page) continue;
        if (stage.sections && !stage.sections.includes(String(m.section ?? ""))) continue;
        const id = String(m.match2id ?? "");
        if (/_R0*1-M\d+$/.test(id)) bracketById.set(id, m);
        else if (/_\d+$/.test(id)) matchlistById.set(id, m);
    }
    const source = bracketById.size > 0 ? bracketById : matchlistById;
    const round1 = [...source.values()].sort((a, b) => String(a.match2id).localeCompare(String(b.match2id)));
    if (round1.length < seedMatches.length) return "draw not posted";

    const seeds: string[] = [];
    for (let i = 0; i < seedMatches.length; i++) {
        const opps = opponents(round1[i]);
        if (opps.length !== 2 || opps.some((o) => String(o.template ?? "").toLowerCase() === "tbd")) return "draw not posted";
        seedMatches[i].teams.forEach((ref, side) => {
            seeds[Number(ref.slice(1)) - 1] = teamPage(opps[side]);
        });
    }
    if (seeds.some((t) => !t || t === "TBD")) return "draw not posted";
    if (seeds.length !== seedMatches.length * 2 || new Set(seeds).size !== seeds.length) return "draw doesn't fill every seed once";
    return seeds;
};

const regionOf = (qualifier: unknown): Region | null => {
    const m = /VRS (Europe|Americas|Asia)\b/.exec(String(qualifier ?? ""));
    return m ? (m[1] as Region) : null;
};

const playersOf = (row: RawRow): Set<string> => {
    const out = new Set<string>();
    const players = (row.opponentplayers ?? {}) as Record<string, unknown>;
    for (let i = 1; i <= 5; i++) {
        for (const key of [`p${i}`, `p${i}dn`]) if (players[key]) out.add(String(players[key]).toLowerCase());
    }
    return out;
};

/** Each team named on the event page's participant list, once. */
const listedTeams = (placementRows: RawRow[], liquipedia: string, pages: Map<string, string>): Array<{ team: string; row: RawRow }> => {
    const teams = new Map<string, RawRow>();
    for (const row of placementRows) {
        if (row.parent !== liquipedia || row.pagename !== liquipedia) continue;
        if (!row.opponentname || row.opponentname === "TBD" || row.opponenttype !== "team") continue;
        const team = pages.get(String(row.opponenttemplate ?? "").toLowerCase()) ?? String(row.opponentname);
        if (!teams.has(team)) teams.set(team, row);
    }
    return [...teams].map(([team, row]) => ({ team, row }));
};

/** The participant's best global rank among rosters keeping `minRetained` of its players. */
const globalRankOf = (row: RawRow, standings: Roster[], minRetained: number): number | null => {
    const players = playersOf(row);
    const ranks = standings
        .filter((r) => r.players.filter((p) => players.has(p.toLowerCase())).length >= minRetained)
        .flatMap((r) => (r.globalRank === null ? [] : [r.globalRank]));
    return ranks.length ? Math.min(...ranks) : null;
};

const CORE_PLAYERS = 3;

/** A Swiss stage that is the event's only way in takes the whole participant list, seeded by VRS rank; a posted round 1 overrides our pairings. */
export const swissField = (
    stage: StageConfig,
    liquipedia: string,
    placementRows: RawRow[],
    standings: Roster[] | null,
    pages: Map<string, string>
): string[] | string => {
    if ((stage.wins ?? 3) !== (stage.losses ?? 3)) return "field has to be entered by hand";
    const size = stage.advance * 2;
    const listed = listedTeams(placementRows, liquipedia, pages);
    if (listed.length === 0) return "no teams announced yet";
    if (listed.length < size) return `${listed.length} of ${size} teams announced`;
    if (listed.length > size) return `${listed.length} teams listed for ${size} places`;
    if (!standings) return "no published Valve standings to seed from";
    const ranked = listed.map(({ team, row }) => ({ team, rank: globalRankOf(row, standings, CORE_PLAYERS) }));
    const unranked = ranked.filter((t) => t.rank === null).map((t) => t.team);
    if (unranked.length) return `no ranked roster for ${unranked.join(", ")}`;
    return ranked.sort((a, b) => a.rank! - b.rank!).map((t) => t.team);
};

/** Major stage lists from Liquipedia's participants, ordered by Valve's published standings at the invite snapshot. */
export const vrsStages = (
    invite: InviteConfig,
    placementRows: RawRow[],
    standings: Roster[],
    pages: Map<string, string>
): Record<InviteStage, string[]> | string => {
    const previous = invite.previousMajor;
    if (!("slots" in previous)) return `${previous.event} slots not fixed yet`;
    const slots: Record<InviteStage, Record<Region, number>> = { 3: previous.slots.stage3, 2: previous.slots.stage2, 1: invite.stage1 };

    const participants: Array<{ team: string; region: Region; rank: number }> = [];
    const problems: string[] = [];
    for (const { team, row } of listedTeams(placementRows, invite.liquipedia, pages)) {
        const region = regionOf(row.qualifier);
        if (!region) {
            problems.push(`${team} has no VRS qualifier`);
            continue;
        }
        const rank = globalRankOf(row, standings, invite.minRetained);
        if (rank === null) {
            problems.push(`${team} matches no ranked roster`);
            continue;
        }
        participants.push({ team, region, rank });
    }
    if (problems.length) return problems.join("; ");

    const stages: Record<InviteStage, Array<{ team: string; rank: number }>> = { 3: [], 2: [], 1: [] };
    for (const region of REGIONS) {
        const list = participants.filter((p) => p.region === region).sort((a, b) => a.rank - b.rank);
        const order: InviteStage[] = [3, 2, 1];
        const expected = order.reduce((n, s) => n + slots[s][region], 0);
        if (list.length !== expected) return `${list.length} ${region} participants for ${expected} slots`;
        let next = 0;
        for (const s of order) for (let i = 0; i < slots[s][region]; i++) stages[s].push(list[next++]);
    }
    const ordered = (s: InviteStage) => stages[s].sort((a, b) => a.rank - b.rank).map((p) => p.team);
    return { 3: ordered(3), 2: ordered(2), 1: ordered(1) };
};

/** Fills each stage whose `invited` is `[]` from a posted draw, the announced participants or, for Major stages, Valve's invite snapshot; a non-empty list in the config wins. */
export const resolveParticipants = (config: EventConfig, ctx: ResolveContext): ResolvedEvent => {
    const sources: Record<string, string> = {};
    const unresolved: string[] = [];
    const pages = templatePages(ctx.matchRows);
    const invite = ctx.invites.find((i) => i.liquipedia === config.liquipedia);
    let vrs: Record<InviteStage, string[]> | string | undefined;
    const vrsFor = (inv: InviteConfig) => {
        if (vrs === undefined) {
            const standings = ctx.snapshot(inv.snapshotDate);
            vrs = standings ? vrsStages(inv, ctx.placementRows, standings, pages) : `Valve snapshot ${inv.snapshotDate} not published locally`;
        }
        return vrs;
    };

    const entryStages = config.stages.filter((s) => s.invited !== undefined).length;

    const stages = config.stages.map((stage) => {
        if (stage.invited === undefined) return stage;
        if (stage.invited.length) {
            sources[stage.id] = "config";
            return stage;
        }
        if (stage.format === "bracket") {
            const seeds = drawSeeds(stage, ctx.matchRows);
            if (typeof seeds !== "string") {
                sources[stage.id] = "draw";
                return { ...stage, invited: seeds };
            }
            unresolved.push(`${stage.name}: ${seeds}`);
            return stage;
        }
        if (stage.vrsStage && invite) {
            const result = vrsFor(invite);
            if (typeof result !== "string") {
                sources[stage.id] = `vrs ${invite.snapshotDate}`;
                return { ...stage, invited: result[stage.vrsStage] };
            }
            unresolved.push(`${stage.name}: ${result}`);
            return stage;
        }
        if (stage.format === "swiss" && !stage.vrsStage && !stage.from && entryStages === 1) {
            const field = swissField(stage, config.liquipedia, ctx.placementRows, ctx.latest(), pages);
            if (typeof field !== "string") {
                sources[stage.id] = "announced";
                return { ...stage, invited: field };
            }
            unresolved.push(`${stage.name}: ${field}`);
            return stage;
        }
        unresolved.push(`${stage.name}: field has to be entered by hand`);
        return stage;
    });
    return { config: { ...config, stages }, sources, unresolved, previousNames: previousNames(ctx.placementRows, config.liquipedia, pages) };
};
