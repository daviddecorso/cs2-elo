import type { Region, Roster, Standings } from "../../../src/vrs/types.ts";
import type { FieldSource } from "../../../src/sim/types.ts";
import { conflicts, feasibleMasks, indicesOf, maskOf, popcount } from "../../../src/sim/schedule.ts";
import type { ValveEvent, ValveMatch } from "../vrs/buildMatchdata.ts";
import { findRoster, freeze, scoreTeam, withEvent, withoutEvents, type FrozenWorld, type Ledger, type LedgerEvent, type LedgerMatch } from "../vrs/oneTeam.ts";
import type { WorldState } from "../vrs/valveWorld.ts";
import type { Subregion } from "./attendance.ts";
import {
    hasDynamicGate,
    matchingGate,
    potentiallyReachable,
    stepsFragmentAt,
    type CheckpointScore,
    type CheckpointSnapshot,
    type InviteGate,
} from "./dynamicInvites.ts";
import { allocateInvites, countAbove, previousMajorSlots, REGIONS, totalSlots, type InviteConfig, type StageSlots } from "./invites.ts";
import { eventGain, GAIN_PARTS, NOT_QUALIFIED } from "./gain.ts";
import { qualifyWalk, type PlanStep } from "./qualifyWalk.ts";
import { makeRng, runSeed, subSeed } from "./rng.ts";
import { positionOf, withField, type RunResult, type SeasonEvent, type SeasonInput } from "./season.ts";
import { runEvent, type EventOutcome } from "./simulate.ts";
import type { TeamId } from "./types.ts";

/** Most optional events per team; its subsets are enumerated. */
export const MAX_UNIVERSE = 10;
/** Share of runs an event must be reachable in to be a candidate. */
export const MIN_REACH = 0.1;
/** Most events per team that are candidates only through a qualifier. */
export const MAX_QUALIFIERS = 2;

export interface OptimizerTeam {
    team: TeamId;
    /** Matchdata team id its simulated matches are played under. */
    teamId: string;
    rosterKey: string;
    teamName: string;
    region: Region;
    subregion?: Subregion | null;
    playerIds: string[];
    nicks: string[];
    /** Indices into the season's events: the optional ones, by start date. */
    universe: number[];
    /** Slugs of events already under way that the team plays; kept in every schedule. */
    committed: string[];
    /** Universe events the team is announced for. */
    announced: Set<string>;
    /** Universe bitmask of the Majors the team is invited to; every mask contains it. */
    required: number;
    /** LANs it plays up to the target on its own habit. */
    habit: { low: number; average: number; high: number };
    /** Feasible subsets of `universe` within the high cap, or `habit.high` when that's more. */
    masks: number[];
    /** Indices into the season's events: LANs the team could qualify for through linked feeders (`qualifyPaths`). */
    paths: number[];
    /** Universe index of each path a schedule can hold → bitmask of the universe events its direct feeders clash with. */
    linked?: Map<number, number>;
}

export interface OptimizerSetup {
    teams: OptimizerTeam[];
    caps: { low: number; average: number; high: number };
    previousMajor: InviteConfig["previousMajor"];
    stage1: Record<Region, number>;
    /** Intact and allowed in its region under the Major rules. */
    eligible: (r: { players: string[]; region: Region }) => boolean;
}

export const isUnderWay = (e: SeasonEvent, asOf: string) => e.config.startDate <= asOf;
/** A place a team can't simply accept; an open slot it reached is one its organizer would invite it to (`welcomes`). */
const notChosen = (source: FieldSource) => source === "qualifier";
export const fieldTeams = (e: SeasonEvent): TeamId[] => (e.fixed ? [...new Set(e.config.stages.flatMap((s) => s.invited ?? []))] : e.field.announced);
export const hasOpenSlots = (e: SeasonEvent) => !e.fixed && e.field.teams > e.field.announced.length;

/** Events a team can choose: announced for it, with open slots it could plausibly enter (`canEnter`), or reachable through online feeders in `region`, not yet started; capped at `MAX_UNIVERSE`, Majors first, then announced, then enterable, then by prize pool. An invited team always plays the Major. */
export const teamUniverse = (
    events: SeasonEvent[],
    team: TeamId,
    asOf: string,
    caps: OptimizerSetup["caps"],
    canEnter: (e: SeasonEvent) => boolean = () => true,
    region: Region | null = null
) => {
    const announced = new Set<string>();
    const committed: string[] = [];
    const options: number[] = [];
    const direct = new Set<number>();
    const paths = region === null ? [] : qualifyPaths(events, team, region, asOf);
    const under = events.filter((e) => e.stint.kind !== "online" && isUnderWay(e, asOf) && fieldTeams(e).includes(team));
    const feedersOf = (e: SeasonEvent) => (region === null ? [] : feedersFor(events, e.config.slug, region));
    const allOnline = (e: SeasonEvent, depth = 0): boolean =>
        depth >= MAX_PATH_DEPTH || feedersOf(e).every((f) => f.stint.kind === "online" && allOnline(f, depth + 1));
    const enterable = new Set(paths.filter((i) => allOnline(events[i]) && !feedersOf(events[i]).some((f) => under.some((u) => conflicts(f.stint, u.stint)))));
    const majors = events.filter((e) => e.projection.major && fieldTeams(e).includes(team));
    const clashesMajor = (e: SeasonEvent) => majors.some((m) => m !== e && conflicts(m.stint, e.stint));
    events.forEach((e, i) => {
        if (e.stint.kind === "online" || e.unannounced) return;
        const inField = fieldTeams(e).includes(team);
        if (isUnderWay(e, asOf)) {
            if (inField) committed.push(e.config.slug);
            return;
        }
        if (inField) announced.add(e.config.slug);
        // An announced clash stays in, so schedules subtract it from the team's ledger and report it as dropped.
        if (inField || (hasOpenSlots(e) && canEnter(e) && !clashesMajor(e))) {
            direct.add(i);
            options.push(i);
        } else if (enterable.has(i) && !clashesMajor(e) && !feedersOf(e).some(clashesMajor)) options.push(i);
    });
    const prize = (i: number) => [...events[i].projection.prizes.values()].reduce((a, b) => a + b, 0);
    const universe = options
        .sort(
            (a, b) =>
                Number(majors.includes(events[b])) - Number(majors.includes(events[a])) ||
                Number(announced.has(events[b].config.slug)) - Number(announced.has(events[a].config.slug)) ||
                Number(direct.has(b)) - Number(direct.has(a)) ||
                prize(b) - prize(a)
        )
        .slice(0, MAX_UNIVERSE)
        .sort((a, b) => events[a].config.startDate.localeCompare(events[b].config.startDate));
    const required = maskOf(universe.flatMap((i, u) => (majors.includes(events[i]) ? [u] : [])));
    const masks = feasibleMasks(
        universe.map((i) => events[i].stint),
        Math.max(popcount(required), caps.high - committed.length)
    ).filter((mask) => (mask & required) === required && indicesOf(mask).every((u) => !clashesMajor(events[universe[u]])));
    const linked = new Map(
        universe.flatMap((i, u): Array<[number, number]> => {
            if (!enterable.has(i)) return [];
            const feeders = feedersOf(events[i]);
            return [[u, maskOf(universe.flatMap((j, v) => (v !== u && feeders.some((f) => conflicts(f.stint, events[j].stint)) ? [v] : [])))]];
        })
    );
    return { universe, committed, announced, required, masks, paths, linked };
};

/** Whether the schedule holds a LAN that keeps the team out of `u`'s feeders. */
export const feederBlocked = (team: Pick<OptimizerTeam, "linked">, u: number, mask: number) => ((team.linked?.get(u) ?? 0) & mask) !== 0;

/** Universe events a schedule may hold at this volume, never fewer than the Majors it must hold. */
export const scheduleCap = (team: OptimizerTeam, cap: number) => Math.max(popcount(team.required), cap - team.committed.length);

/** A feeder the team could enter for the event it feeds: in its region, or with none. */
export const feedersFor = (events: SeasonEvent[], slug: string, region: Region) =>
    events
        .filter((e) => e.feeds?.slug === slug && (e.field.region === null || e.field.region === region))
        .sort((a, b) => a.config.startDate.localeCompare(b.config.startDate) || a.config.slug.localeCompare(b.config.slug));

/** LANs not yet started, and not announced for the team, that its region's linked feeders qualify teams for. */
export const qualifyPaths = (events: SeasonEvent[], team: TeamId, region: Region, asOf: string): number[] =>
    events.flatMap((e, i) =>
        e.stint.kind !== "online" && !e.unannounced && !isUnderWay(e, asOf) && !fieldTeams(e).includes(team) && feedersFor(events, e.config.slug, region).length > 0
            ? [i]
            : []
    );

export interface TeamTally {
    /** Points per (mask index × n + run). */
    points: Float32Array;
    /** 1 when invited to the Major, same layout. */
    invited: Uint8Array;
    /** 1 for runs the team's roster was found in. */
    seen: Uint8Array;
    /** Points and invite under the season's own attendance rules, per run. */
    rulesPoints: Float32Array;
    rulesInvited: Uint8Array;
    /** Per universe event: runs it was reachable, attended under the rules, and reachable only through a qualifier. */
    reach: Uint32Array;
    /** Runs it was reachable at baseline or under a `PROMOTE_PROBE`-point climb. */
    potentialReach: Uint32Array;
    attended: Uint32Array;
    qualifierOnly: Uint32Array;
    /** Runs it was reachable through an open slot: an invitation the model assumes, not one a rule gives. */
    viaOpen: Uint32Array;
    /** Per path: runs the team could enter a feeder without a place of its own, and runs it then qualified. */
    pathEntered: Uint32Array;
    pathQualified: Uint32Array;
    /** Per (universe index × n + run): the team's finishing position there when it played or reached it, else 0. */
    place: Uint16Array;
    /** Per ((universe index × n + run) × parts): what the event alone adds to the team's points, by `GAIN_PARTS`. */
    gain: Float32Array;
}

export interface OptimizerTally {
    n: number;
    teams: TeamTally[];
    /** 1 for runs whose invite slots are known. */
    slotsKnown: Uint8Array;
    inexactTargets: number;
    replays: number;
    skippedReplays: number;
    /** Events replayed with a team in them by way of a feeder: the feeders, and the event they lead to. */
    pathReplays: number;
    missingRosters: number;
    scores: number;
}

export const emptyOptimizerTally = (opt: OptimizerSetup, n: number): OptimizerTally => ({
    n,
    teams: opt.teams.map((t) => ({
        points: new Float32Array(t.masks.length * n),
        invited: new Uint8Array(t.masks.length * n),
        seen: new Uint8Array(n),
        rulesPoints: new Float32Array(n),
        rulesInvited: new Uint8Array(n),
        reach: new Uint32Array(t.universe.length),
        potentialReach: new Uint32Array(t.universe.length),
        attended: new Uint32Array(t.universe.length),
        qualifierOnly: new Uint32Array(t.universe.length),
        viaOpen: new Uint32Array(t.universe.length),
        pathEntered: new Uint32Array(t.paths.length),
        pathQualified: new Uint32Array(t.paths.length),
        place: new Uint16Array(t.universe.length * n),
        gain: new Float32Array(t.universe.length * n * GAIN_PARTS.length),
    })),
    slotsKnown: new Uint8Array(n),
    inexactTargets: 0,
    replays: 0,
    skippedReplays: 0,
    pathReplays: 0,
    missingRosters: 0,
    scores: 0,
});

/** Shards write disjoint runs into zeroed arrays, so adding them merges. */
export const mergeOptimizerTallies = (into: OptimizerTally, from: OptimizerTally) => {
    const add = (a: Float32Array | Uint8Array | Uint16Array | Uint32Array, b: typeof a) => {
        for (let i = 0; i < a.length; i++) a[i] += b[i];
    };
    into.teams.forEach((t, k) => {
        const f = from.teams[k];
        add(t.points, f.points);
        add(t.invited, f.invited);
        add(t.seen, f.seen);
        add(t.rulesPoints, f.rulesPoints);
        add(t.rulesInvited, f.rulesInvited);
        add(t.reach, f.reach);
        add(t.potentialReach, f.potentialReach);
        add(t.attended, f.attended);
        add(t.qualifierOnly, f.qualifierOnly);
        add(t.viaOpen, f.viaOpen);
        add(t.pathEntered, f.pathEntered);
        add(t.pathQualified, f.pathQualified);
        add(t.place, f.place);
        add(t.gain, f.gain);
    });
    add(into.slotsKnown, from.slotsKnown);
    into.inexactTargets += from.inexactTargets;
    into.replays += from.replays;
    into.skippedReplays += from.skippedReplays;
    into.pathReplays += from.pathReplays;
    into.missingRosters += from.missingRosters;
    into.scores += from.scores;
};

export type Delta = { matches: ValveMatch[]; events: ValveEvent[] };

/** What the exact re-score of one run needs, kept by the shard that ran it. */
export interface RescoreRun {
    delta: Delta;
    eventIds: Map<string, string[]>;
    /** `${slug}|${team}` → the full event replayed with the team in it. */
    replays: Map<string, Delta>;
    /** `${slug}|${team}` → what the team plays when it goes through the event's feeders. */
    qualifySteps: Map<string, PlanStep[]>;
    /** `${slug}|${team}` → direct-invite gates for chronological exact rescore. */
    gates: Map<string, InviteGate[]>;
    /** Per team (`team.team`), habitual checkpoint scores to short-circuit unchanged checkpoints. */
    habitualScores: Map<TeamId, CheckpointScore[]>;
    slots: StageSlots | null;
}

export interface Fragment {
    matches: LedgerMatch[];
    events: LedgerEvent[];
}

export const compose =(base: Ledger, parts: Fragment[]): Ledger => {
    if (parts.length === 0) return base;
    return {
        roster: base.roster,
        matches: [...base.matches, ...parts.flatMap((p) => p.matches)].sort((a, b) => a.t - b.t),
        events: [...base.events, ...parts.flatMap((p) => p.events)],
    };
};

const rosterMatching = (rosters: Roster[], nicks: string[]): Roster | undefined => {
    const wanted = new Set(nicks.map((n) => n.toLowerCase()));
    let best: Roster | undefined;
    let bestShared = 2;
    for (const r of rosters) {
        const shared = r.players.filter((p) => wanted.has(p.toLowerCase())).length;
        if (shared > bestShared || (shared === bestShared && best && r.points > best.points)) {
            best = r;
            bestShared = shared;
        }
    }
    return best;
};

/** Whether `rosterKey` gets any Major invite from these standings. */
export const invitedIn = (rosters: Roster[], slots: StageSlots, eligible: OptimizerSetup["eligible"], rosterKey: string): boolean =>
    allocateInvites(rosters, slots, eligible).has(rosterKey);

export interface OptimizeRunContext {
    input: SeasonInput;
    opt: OptimizerSetup;
    asOf: string;
    previousSlug: string | null;
    /** Region a team's roster is listed in, for the previous Major's slots. */
    regionOf: (standings: Standings) => (team: TeamId) => Region;
}

/** Scores every team's subsets in one run against that run's frozen target and intermediate worlds; returns what its re-score needs. */
export const optimizeRun = (
    ctx: OptimizeRunContext,
    tally: OptimizerTally,
    run: number,
    result: RunResult,
    state: WorldState,
    keepForRescore: boolean,
    frozen: FrozenWorld = freeze(state),
    checkpoints?: Array<CheckpointSnapshot | null>
): RescoreRun | null => {
    const { input, opt } = ctx;
    const { n } = tally;
    const last = input.checkpoints.length - 1;
    const eventStartBySlug = new Map(input.events.map((e) => [e.config.slug, e.config.startDate]));
    const standings = result.standings.at(-1)!;
    const byKey = new Map(standings.rosters.map((r) => [r.rosterKey, r]));

    const major = ctx.previousSlug ? result.events.get(ctx.previousSlug) : undefined;
    const reached = major && major.field !== null ? major.outcome.reached : null;
    const knowsSlots = "slots" in opt.previousMajor || reached !== null;
    const slots: StageSlots | null = knowsSlots ? { ...previousMajorSlots(opt.previousMajor, reached, ctx.regionOf(standings)), 1: opt.stage1 } : null;
    if (slots) tally.slotsKnown[run] = 1;

    const rivals = new Map<Region, Float64Array>();
    const eligibleKeys = new Set<string>();
    for (const region of REGIONS) {
        const list = standings.rosters.filter((r) => r.region === region && r.regionalRank !== null && opt.eligible(r));
        for (const r of list) eligibleKeys.add(r.rosterKey);
        rivals.set(region, Float64Array.from(list.map((r) => r.points).sort((a, b) => b - a)));
    }

    const rulesInvites = slots ? allocateInvites(standings.rosters, slots, opt.eligible) : null;
    const rescore: RescoreRun | null = keepForRescore ? { delta: result.delta, eventIds: result.eventIds, replays: new Map(), qualifySteps: new Map(), gates: new Map(), habitualScores: new Map(), slots } : null;

    opt.teams.forEach((team, k) => {
        const t = tally.teams[k];
        const self = findRoster(frozen, team.playerIds);
        if (self < 0) {
            tally.missingRosters++;
            return;
        }
        t.seen[run] = 1;
        const own = frozen.rosters[self];
        const listed = byKey.get(own.rosterKey);
        const region = listed?.region ?? team.region;
        const subregion = team.subregion ?? null;
        const eligible = opt.eligible({ players: listed?.players ?? team.nicks, region });
        const regionRivals = rivals.get(region)!;
        const selfRival = listed !== undefined && eligibleKeys.has(listed.rosterKey);
        const invitedAt = (points: number, ranked: boolean) => {
            if (!slots || !ranked || !eligible) return false;
            const above = countAbove(regionRivals, points) - (selfRival && listed!.points > points ? 1 : 0);
            return above < totalSlots(slots, region);
        };

        t.rulesPoints[run] = listed && listed.globalRank !== null ? listed.points : 0;
        t.rulesInvited[run] = Number(listed !== undefined && listed.globalRank !== null && rulesInvites !== null && rulesInvites.has(listed.rosterKey));

        const habitualAt = (cp: number): CheckpointScore => {
            const snap = checkpoints?.[cp];
            if (!snap) return { points: 0, ranked: false };
            const s = findRoster(snap.frozen, team.playerIds);
            if (s < 0) return { points: 0, ranked: false };
            const r = snap.frozen.rosters[s];
            return { points: r.points, ranked: r.ranked };
        };

        if (rescore) rescore.habitualScores.set(team.team, input.checkpoints.map((_, cp) => habitualAt(cp)));
        const ledger = frozen.ledgers[self];
        const attendedSlugs: string[] = [];
        const attendedIds = new Set<string>();
        const gatesByU: InviteGate[][] = [];
        const activeCps = new Set<number>();
        const walk = qualifyWalk(ctx, run, result, team, { replay: () => tally.pathReplays++, noSlot: () => {} });

        const fragmentOf = (steps: PlanStep[]): Fragment | null => {
            const parts = steps.map((s) =>
                s.replay ? ledgerFragment(frozen, state, team.teamId, self, s.replay) : cutFragment(ledger, result.eventIds.get(s.slug) ?? [])
            );
            if (parts.some((p) => p === null)) return null;
            return { matches: parts.flatMap((p) => p!.matches), events: parts.flatMap((p) => p!.events) };
        };

        /** The team's way in through `e`'s feeders. Feeder matches the run already played stay in the base ledger, so they aren't steps. */
        const viaFeeders = (e: SeasonEvent): (Branch & { qualified: boolean }) | null => {
            const slug = e.config.slug;
            const q = walk.through(e);
            if (!q) return null;
            const steps = q.steps.filter((s) => s.replay);
            let position = NOT_QUALIFIED;
            if (q.qualified) {
                const played = result.events.get(slug);
                if (played && played.field !== null && played.field.some((f) => f.team === team.team)) {
                    position = positionOf(played.outcome.placements.get(team.team));
                    steps.push({ slug });
                } else {
                    const r = walk.replay(e, q.field!);
                    position = positionOf(r.outcome.placements.get(team.team));
                    steps.push({ slug, replay: r.part });
                }
            }
            const fragment = fragmentOf(steps);
            if (!fragment) {
                tally.skippedReplays++;
                return null;
            }
            return { steps, fragment, position, qualified: q.qualified };
        };

        /** With `linked`, a place drawn in a qualifier slot isn't a way in: the team has to come through the feeders. */
        const directAt = (ei: number, u: number, linked: boolean): { branch: Branch | null; atBaseline: boolean; qualifier: boolean } => {
            const e = input.events[ei];
            const slug = e.config.slug;
            const played = result.events.get(slug);
            const ids = result.eventIds.get(slug) ?? [];
            const gates = result.gates?.get(slug)?.(team.team, region, subregion) ?? [];
            gatesByU.push(gates);
            rescore?.gates.set(`${slug}|${team.team}`, gates);
            for (const g of gates) if (g.checkpoint !== null && g.checkpoint < last && checkpoints?.[g.checkpoint]) activeCps.add(g.checkpoint);

            if (played && played.field !== null && played.field.some((f) => f.team === team.team)) {
                t.reach[u]++;
                t.potentialReach[u]++;
                t.attended[u]++;
                const source = played.field.find((f) => f.team === team.team)!.source;
                if (notChosen(source)) t.qualifierOnly[u]++;
                if (source === "open") t.viaOpen[u]++;
                attendedSlugs.push(slug);
                for (const id of ids) attendedIds.add(id);
                const branch = { steps: [{ slug }], fragment: cutFragment(ledger, ids), position: positionOf(played.outcome.placements.get(team.team)) };
                return { branch, atBaseline: true, qualifier: notChosen(source) };
            }
            const field = result.reach.get(slug)?.(team.team) ?? null;
            const source = field?.find((f) => f.team === team.team)!.source;
            if (field && source && !(linked && notChosen(source))) {
                t.reach[u]++;
                t.potentialReach[u]++;
                if (notChosen(source)) t.qualifierOnly[u]++;
                if (source === "open") t.viaOpen[u]++;
                return { branch: replay(ctx, tally, frozen, state, run, e, team, field.map((f) => f.team), self, rescore), atBaseline: true, qualifier: notChosen(source) };
            }
            if (hasDynamicGate(gates)) {
                const promoted = gates.find((g) => g.field !== null)?.field ?? null;
                if (promoted) {
                    const branch = replay(ctx, tally, frozen, state, run, e, team, promoted, self, rescore);
                    if (branch && potentiallyReachable(gates, habitualAt)) t.potentialReach[u]++;
                    return { branch, atBaseline: false, qualifier: false };
                }
            }
            return { branch: null, atBaseline: false, qualifier: false };
        };

        const direct: Array<Branch | null> = [];
        const qualify: Array<Branch | null> = [];
        const baseline: Array<Branch | null> = [];
        team.universe.forEach((ei, u) => {
            const p = team.linked?.has(u) ? team.paths.indexOf(ei) : -1;
            const d = directAt(ei, u, p >= 0);
            if (p < 0) {
                direct.push(d.branch);
                qualify.push(null);
                baseline.push(d.branch);
                return;
            }
            const e = input.events[ei];
            const invited = d.atBaseline && !d.qualifier;
            const viaQualifier = d.atBaseline && d.qualifier;
            const walked = !viaQualifier && (!invited || hasDynamicGate(gatesByU[u])) ? viaFeeders(e) : null;
            const q = viaQualifier ? d.branch : walked;
            if (q && !invited) {
                t.pathEntered[p]++;
                if (viaQualifier || walked!.qualified) t.pathQualified[p]++;
            }
            if (q) rescore?.qualifySteps.set(`${e.config.slug}|${team.team}`, q.steps);
            direct.push(viaQualifier && gatesByU[u].length === 0 ? null : d.branch);
            qualify.push(q);
            baseline.push(invited ? d.branch : q ?? d.branch);
        });

        const base = attendedIds.size ? withoutEvents(ledger, attendedIds) : ledger;
        const before = scoreTeam(frozen, base, { rank: false });
        baseline.forEach((branch, u) => {
            if (!branch || !Number.isFinite(branch.position)) return;
            const cell = u * n + run;
            t.place[cell] = Math.min(branch.position, NOT_QUALIFIED);
            eventGain(frozen, base, branch.fragment, before).parts.forEach((v, p) => (t.gain[cell * GAIN_PARTS.length + p] = v));
        });
        const openQualify = (u: number, mask: number) => (feederBlocked(team, u, mask) ? null : qualify[u]);

        if (activeCps.size === 0) {
            team.masks.forEach((mask, m) => {
                const parts = indicesOf(mask).flatMap((u) => (direct[u] ?? openQualify(u, mask))?.fragment ?? []);
                const score = scoreTeam(frozen, compose(base, parts), { rank: false });
                const ranked = score.globalRank !== null;
                t.points[m * n + run] = ranked ? score.points : 0;
                t.invited[m * n + run] = Number(invitedAt(score.points, ranked));
            });
            tally.scores += team.masks.length;
        } else {
            // Active branches are a bitmask: bit u for a direct place, bit u + MAX_UNIVERSE for one through feeders.
            const branches = [...pad(direct), ...pad(qualify)];
            const fragmentsIn = (frags: Array<Fragment | null>, active: number) => indicesOf(active).flatMap((b) => frags[b] ?? []);
            const targetFrags = branches.map((b) => b?.fragment ?? null);
            const cpWorlds = new Map<number, { world: FrozenWorld; base: Ledger; beforeMask: number; frags: Array<Fragment | null> }>();
            for (const cp of activeCps) {
                const snap = checkpoints?.[cp];
                if (!snap) continue;
                const cpSelf = findRoster(snap.frozen, team.playerIds);
                if (cpSelf < 0) continue;
                const date = input.checkpoints[cp].date;
                const playedBefore = attendedSlugs
                    .filter((slug) => (eventStartBySlug.get(slug) ?? "") <= date)
                    .flatMap((slug) => result.eventIds.get(slug) ?? []);
                const cpLedger = snap.frozen.ledgers[cpSelf];
                const cpBase = playedBefore.length ? withoutEvents(cpLedger, new Set(playedBefore)) : cpLedger;
                let beforeMask = 0;
                const frags: Array<Fragment | null> = branches.map((branch, b) => {
                    const ei = team.universe[b % MAX_UNIVERSE];
                    if (ei === undefined || input.events[ei].config.startDate > date) return null;
                    beforeMask |= 1 << b;
                    return branch && stepsFragmentAt(snap, cpSelf, team.teamId, branch.steps, eventStartBySlug, result.eventIds, date);
                });
                cpWorlds.set(cp, { world: snap.frozen, base: cpBase, beforeMask, frags });
            }

            const cpCache = new Map<number, Map<number, CheckpointScore>>();
            for (const cp of cpWorlds.keys()) cpCache.set(cp, new Map());
            const targetCache = new Map<number, { points: number; ranked: boolean }>();

            const scoreAtCp = (cp: number, activeMask: number): CheckpointScore => {
                const info = cpWorlds.get(cp);
                if (!info) return { points: 0, ranked: false };
                const prefix = activeMask & info.beforeMask;
                const cache = cpCache.get(cp)!;
                const hit = cache.get(prefix);
                if (hit) return hit;
                const s = scoreTeam(info.world, compose(info.base, fragmentsIn(info.frags, prefix)), { rank: false });
                const out: CheckpointScore = { points: s.globalRank === null ? 0 : s.points, ranked: s.globalRank !== null };
                cache.set(prefix, out);
                return out;
            };

            team.masks.forEach((mask, m) => {
                let activeMask = 0;
                for (const u of indicesOf(mask)) {
                    const gates = gatesByU[u];
                    if (direct[u] && (!hasDynamicGate(gates) || matchingGate(gates, (cp) => scoreAtCp(cp, activeMask)) !== null)) activeMask |= 1 << u;
                    else if (openQualify(u, mask)) activeMask |= 1 << (u + MAX_UNIVERSE);
                }
                let score = targetCache.get(activeMask);
                if (!score) {
                    const s = scoreTeam(frozen, compose(base, fragmentsIn(targetFrags, activeMask)), { rank: false });
                    score = { points: s.globalRank === null ? 0 : s.points, ranked: s.globalRank !== null };
                    targetCache.set(activeMask, score);
                }
                t.points[m * n + run] = score.ranked ? score.points : 0;
                t.invited[m * n + run] = Number(invitedAt(score.points, score.ranked));
            });
            tally.scores += targetCache.size;
        }

        team.paths.forEach((ti, p) => {
            if (team.linked?.has(team.universe.indexOf(ti))) return;
            const target = input.events[ti];
            if (result.events.get(target.config.slug)?.field?.some((f) => f.team === team.team)) return;
            const q = walk.through(target);
            if (!q) return;
            t.pathEntered[p]++;
            if (q.qualified) t.pathQualified[p]++;
        });
    });
    return rescore;
};

/** What the team plays when it takes one way into an event, and where it finishes. */
interface Branch {
    steps: PlanStep[];
    fragment: Fragment;
    position: number;
}

const pad = (branches: Array<Branch | null>) => [...branches, ...new Array<null>(MAX_UNIVERSE - branches.length).fill(null)];

/** Most feeder levels a qualifying path climbs: open qualifier → closed qualifier → event. */
export const MAX_PATH_DEPTH = 2;

/** Plays `e` with this field under the run's rating path, on the run's own per-series streams, so matchups the team doesn't change replay exactly as the run played them. */
export const replayEvent = (ctx: OptimizeRunContext, run: number, e: SeasonEvent, field: TeamId[]): { outcome: EventOutcome; part: Delta } => {
    const { input } = ctx;
    const config = withField(e.config, field, e.entryStages);
    const playSeed = subSeed(runSeed(input.seed, run), `play|${e.config.slug}`);
    input.predictor.setHorizon(e.horizon);
    const outcome = runEvent({ config, known: e.known, horizon: e.horizon, seriesSeed: playSeed }, input.predictor, makeRng(playSeed));
    return { outcome, part: input.toDelta({ ...e.projection, config }, outcome) };
};

/** The team's ranked matches and prize in a replayed event's delta, against frozen opponents; null when the world can't place an event or an opponent. */
export const ledgerFragment = (
    frozen: FrozenWorld,
    state: { events: Record<string, { lan: boolean; prizePool: number; lastMatchTime: number }> },
    teamId: string,
    self: number,
    part: Delta
): Fragment | null => {
    const fragment: Fragment = { matches: [], events: [] };
    for (const ev of part.events) {
        const id = String(ev.eventId);
        const info = state.events[id];
        const own = part.matches.filter((m) => String(m.eventId) === id && m.valveRanked !== false && (String(m.team1Id) === teamId || String(m.team2Id) === teamId));
        if (!info) return null;
        // Valve credits an event's prize only through a ranked match in it.
        if (own.length === 0) continue;
        const opponents = own.map((m) => findRoster(frozen, (String(m.team1Id) === teamId ? m.team2Players : m.team1Players).map((p) => String(p.playerId))));
        if (opponents.some((o) => o < 0)) return null;
        const row = ev.prizeDistribution.find((p) => String(p.teamId) === teamId);
        const added = withEvent(frozen, { roster: self, matches: [], events: [] }, {
            eventId: id,
            lan: info.lan,
            prizePool: info.prizePool,
            lastMatchTime: info.lastMatchTime,
            prize: row ? row.prize + row.clubShare : 0,
            matches: own.map((m, k) => ({ t: m.matchStartTime, opponent: opponents[k], won: m.winningTeam === (String(m.team1Id) === teamId ? 1 : 2) })),
        });
        fragment.matches.push(...added.matches);
        fragment.events.push(...added.events);
    }
    return fragment;
};

/** The ledger's matches and events at these Valve event ids. */
export const cutFragment = (ledger: Ledger, ids: Iterable<string>): Fragment => {
    const idSet = new Set(ids);
    return { matches: ledger.matches.filter((m) => idSet.has(m.eventId)), events: ledger.events.filter((ev) => idSet.has(ev.eventId)) };
};

/** An event the team didn't play this run, replayed with it in the field. */
const replay = (
    ctx: OptimizeRunContext,
    tally: OptimizerTally,
    frozen: FrozenWorld,
    state: WorldState,
    run: number,
    e: SeasonEvent,
    team: OptimizerTeam,
    field: TeamId[],
    self: number,
    rescore: RescoreRun | null
): Branch | null => {
    const { outcome, part } = replayEvent(ctx, run, e, field);
    tally.replays++;
    const fragment = ledgerFragment(frozen, state, team.teamId, self, part);
    if (!fragment) {
        tally.skippedReplays++;
        return null;
    }
    rescore?.replays.set(`${e.config.slug}|${team.team}`, part);
    return { steps: [{ slug: e.config.slug, replay: part }], fragment, position: positionOf(outcome.placements.get(team.team)) };
};

/** The run's delta with `team` playing exactly the universe events in `chosen`, where it can reach them. */
export const scheduleDelta = (data: RescoreRun, input: SeasonInput, team: OptimizerTeam, chosen: Set<string>): Delta => {
    let { matches, events } = data.delta;
    const isTeam = (m: ValveMatch) => String(m.team1Id) === team.teamId || String(m.team2Id) === team.teamId;
    for (const ei of team.universe) {
        const slug = input.events[ei].config.slug;
        const ids = new Set(data.eventIds.get(slug) ?? []);
        if (ids.size === 0) continue;
        const attended = matches.some((m) => ids.has(String(m.eventId)) && isTeam(m));
        if (attended && !chosen.has(slug)) {
            matches = matches.filter((m) => !(ids.has(String(m.eventId)) && isTeam(m)));
            events = events.map((ev) =>
                ids.has(String(ev.eventId)) ? { ...ev, prizeDistribution: ev.prizeDistribution.filter((p) => String(p.teamId) !== team.teamId) } : ev
            );
        }
        if (attended || !chosen.has(slug)) continue;
        const key = `${slug}|${team.team}`;
        const direct = data.replays.get(key);
        for (const replayed of direct ? [direct] : (data.qualifySteps.get(key) ?? []).flatMap((s) => s.replay ?? [])) {
            const replaced = new Set(replayed.events.map((ev) => String(ev.eventId)));
            matches = [...matches.filter((m) => !replaced.has(String(m.eventId))), ...replayed.matches];
            events = [...events.filter((ev) => !replaced.has(String(ev.eventId))), ...replayed.events];
        }
    }
    return { matches, events };
};

export interface RescoreJob {
    run: number;
    team: number;
    mask: number;
}

export interface RescoreResult extends RescoreJob {
    points: number;
    invited: boolean;
    inexact: boolean;
}

/** One exact re-score: the team's points and invite in Valve's model with the schedule's matches. */
export const rescoreOne = (
    standings: Standings,
    slots: StageSlots | null,
    opt: OptimizerSetup,
    team: Pick<OptimizerTeam, "nicks">
): { points: number; invited: boolean } => {
    const roster = rosterMatching(standings.rosters, team.nicks);
    if (!roster || roster.globalRank === null) return { points: 0, invited: false };
    return { points: roster.points, invited: slots !== null && invitedIn(standings.rosters, slots, opt.eligible, roster.rosterKey) };
};

export interface Summary {
    mean: number;
    p10: number;
    p90: number;
    invite: number | null;
}

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;

/** Points and invite share over `runs` for one mask index. */
export const summarize = (tally: OptimizerTally, k: number, m: number | "rules", runs: number[]): Summary => {
    const t = tally.teams[k];
    const points = runs.map((r) => (m === "rules" ? t.rulesPoints[r] : t.points[m * tally.n + r]));
    const invited = runs.filter((r) => (m === "rules" ? t.rulesInvited[r] : t.invited[m * tally.n + r]));
    const known = runs.filter((r) => tally.slotsKnown[r]).length;
    const sorted = [...points].sort((a, b) => a - b);
    return {
        mean: points.reduce((a, b) => a + b, 0) / Math.max(1, points.length),
        p10: quantile(sorted, 0.1),
        p90: quantile(sorted, 0.9),
        invite: known === 0 ? null : invited.length / known,
    };
};

export type Volume = "low" | "average" | "high";
export type Goal = "points" | "invite";
export const VOLUMES: Volume[] = ["low", "average", "high"];

export interface TeamPick {
    /** Universe indices that are candidates, in universe order. */
    candidates: number[];
    /** Candidates the team only gets into through a qualifier. */
    viaQualifier: Set<number>;
    /** Per candidate with a feeder the team enters in at least `MIN_REACH` of runs: shares of seen runs entered, and of entered runs qualified. */
    qualifying: Map<number, { entered: number; qualified: number }>;
    requiresQualifying: number[];
    /** Qualifying paths entered in at least `MIN_REACH` of runs, for events that aren't candidates: shares of seen runs entered, and of entered runs qualified. */
    paths: Array<{ p: number; entered: number; qualified: number }>;
    /** Mask indices (into `team.masks`) using candidates only, with their summaries over every seen run. */
    subsets: Array<{ m: number; summary: Summary }>;
    recommended: Array<{ m: number; volumes: Volume[]; goals: Goal[] }>;
    runs: number[];
}

/** Candidates and the recommended schedule per volume and goal, from the one-team scores. */
export const pickSchedules = (tally: OptimizerTally, opt: OptimizerSetup, input: SeasonInput, k: number): TeamPick => {
    const team = opt.teams[k];
    const t = tally.teams[k];
    const runs = [...Array(tally.n).keys()].filter((r) => t.seen[r]);
    const seen = Math.max(1, runs.length);
    const candidates: number[] = [];
    const requiresQualifying: number[] = [];
    const odds = new Map<number, { entered: number; qualified: number }>();
    for (const u of team.linked?.keys() ?? []) {
        const p = team.paths.indexOf(team.universe[u]);
        const entered = t.pathEntered[p];
        if (entered / seen >= MIN_REACH) odds.set(u, { entered: entered / seen, qualified: t.pathQualified[p] / entered });
    }
    const chance = (u: number) => odds.get(u)!.entered * odds.get(u)!.qualified;
    const invitedTo = (u: number) => Math.max(t.reach[u], t.potentialReach[u]) - t.qualifierOnly[u] >= MIN_REACH * seen;
    const viaQualifier = new Set(
        [...odds.keys()]
            .filter((u) => !invitedTo(u) && chance(u) > 0)
            .sort((a, b) => chance(b) - chance(a))
            .slice(0, MAX_QUALIFIERS)
    );
    team.universe.forEach((ei, u) => {
        const announced = team.announced.has(input.events[ei].config.slug);
        if (announced) candidates.push(u);
        else if (team.linked?.has(u)) {
            if (invitedTo(u) || viaQualifier.has(u)) candidates.push(u);
        } else if (t.reach[u] / seen < MIN_REACH && t.potentialReach[u] / seen < MIN_REACH) return;
        else if (t.reach[u] > 0 && t.qualifierOnly[u] === t.reach[u] && t.potentialReach[u] <= t.reach[u]) requiresQualifying.push(u);
        else candidates.push(u);
    });
    const candidateEvents = new Set(candidates.map((u) => team.universe[u]));
    const paths = team.paths.flatMap((ei, p) =>
        !candidateEvents.has(ei) && t.pathEntered[p] / seen >= MIN_REACH ? [{ p, entered: t.pathEntered[p] / seen, qualified: t.pathQualified[p] / t.pathEntered[p] }] : []
    );
    const allowed = candidates.reduce((mask, u) => mask | (1 << u), 0);
    const playable = (mask: number) => (mask & ~allowed) === 0 && !indicesOf(mask).some((u) => viaQualifier.has(u) && feederBlocked(team, u, mask));
    const subsets = team.masks.flatMap((mask, m) => (playable(mask) ? [{ m, summary: summarize(tally, k, m, runs) }] : []));
    const qualifying = new Map([...odds].filter(([u]) => candidates.includes(u)));

    const picks = new Map<number, { volumes: Volume[]; goals: Goal[] }>();
    const note = (m: number, volume: Volume, goal: Goal) => {
        const p = picks.get(m) ?? { volumes: [], goals: [] };
        if (!p.volumes.includes(volume)) p.volumes.push(volume);
        if (!p.goals.includes(goal)) p.goals.push(goal);
        picks.set(m, p);
    };
    for (const volume of VOLUMES) {
        const cap = scheduleCap(team, opt.caps[volume]);
        const within = subsets.filter((s) => popcount(team.masks[s.m]) <= cap);
        if (within.length === 0) continue;
        const byPoints = within.reduce((a, b) => (b.summary.mean > a.summary.mean ? b : a));
        note(byPoints.m, volume, "points");
        if (within[0].summary.invite !== null) {
            const byInvite = within.reduce((a, b) =>
                b.summary.invite! > a.summary.invite! || (b.summary.invite === a.summary.invite && b.summary.mean > a.summary.mean) ? b : a
            );
            note(byInvite.m, volume, "invite");
        }
    }
    return { candidates, viaQualifier, qualifying, requiresQualifying, paths, subsets, recommended: [...picks].map(([m, p]) => ({ m, ...p })), runs };
};
