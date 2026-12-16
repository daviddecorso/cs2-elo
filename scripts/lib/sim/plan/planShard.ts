import type { ValveMatch } from "../../vrs/buildMatchdata.ts";
import { findRoster, freeze, scoreTeam, slimFrozen, withoutEvents, type FrozenWorld, type Ledger } from "../../vrs/oneTeam.ts";
import { loadWorld, rerun, type RerunResult, type WorldState } from "../../vrs/valveWorld.ts";
import {
    exactChronologicalRescore,
    hasDynamicGate,
    matchingGate,
    potentiallyReachable,
    stepsFragmentAt,
    type CheckpointScore,
    type CheckpointSnapshot,
    type ExactChoice,
    type InviteGate,
} from "../dynamicInvites.ts";
import { allocateInvites, previousMajorSlots, totalSlots, type StageSlots } from "../invites.ts";
import {
    compose,
    cutFragment,
    feedersFor,
    ledgerFragment,
    MAX_PATH_DEPTH,
    replayEvent,
    type Delta,
    type Fragment,
    type OptimizeRunContext,
    type OptimizerTeam,
} from "../optimizer.ts";
import { eventGain, GAIN_PARTS, NOT_QUALIFIED } from "../gain.ts";
import { positionOf, runSeason, type RunResult, type SeasonEvent, type SeasonInput } from "../season.ts";
import type { SeasonSetup } from "../seasonSetup.ts";
import type { TeamId } from "../types.ts";
import { applyDelta } from "../vrsProjection.ts";
import type { OptionSet } from "./options.ts";

/** Points over the cutoff that move the smoothed invite from 0.5 to about 0.73. */
export const SMOOTH_POINTS = 10;

/** One event an option puts the team in: as the run played it, or replayed with the team in the field. */
export interface PlanStep {
    slug: string;
    replay?: Delta;
}

/** What one run says about the team and its options, sent back to the main thread. */
export interface PlanRunInfo {
    run: number;
    /** False when the team's roster isn't in the target world; such runs score nothing. */
    seen: boolean;
    slotsKnown: boolean;
    eligible: boolean;
    /** Points at or above which the team is invited, with other rosters frozen; Infinity when its region has no slots. */
    cutoff: number;
    /** Under the season's own attendance rules. */
    rules: { points: number; invited: boolean };
    /** Per option: the team had a place (or played), entered a feeder, qualified through one. */
    reached: Uint8Array;
    entered: Uint8Array;
    qualified: Uint8Array;
    /** Per option: 1 when reachable at baseline or under a `PROMOTE_PROBE`-point climb. */
    potentialReach: Uint8Array;
    replays: number;
    /** Options whose events the frozen world couldn't place, so they score nothing this run. */
    skipped: number;
    /** Qualifications through a feeder whose slot the target didn't fill from it, so there's no place to take. */
    noSlot: number;
    /** Per option: the team's finish at its event (0 = none, `NOT_QUALIFIED` = entered a feeder and failed). */
    place: Uint16Array;
    /** Per (option × parts): what the option alone adds to the team's points, by `GAIN_PARTS`. */
    gain: Float32Array;
}

export interface OptionBranchFrags {
    /** Fragments for each active intermediate checkpoint (`cp < last`). */
    byCp: Map<number, Fragment>;
    /** Fragment at the target checkpoint (`last`). */
    target: Fragment | null;
}

export interface PlanOptionData {
    startDate: string;
    gates: InviteGate[];
    direct: OptionBranchFrags | null;
    qualify: (OptionBranchFrags & { entered: boolean; qualified: boolean }) | null;
}

export interface PlanCheckpointData {
    date: string;
    world: FrozenWorld;
    base: Ledger;
}

/** A run's scoring inputs, kept by the worker that played it. */
export interface PlanRunData {
    info: PlanRunInfo;
    world: FrozenWorld;
    base: Ledger;
    /** Per option: baseline fragment (kept for callers inspecting static fragments). */
    fragments: Array<Fragment | null>;
    /** Per option: dynamic-invite gates and direct/qualify fragments across checkpoints. */
    options: PlanOptionData[];
    /** Intermediate checkpoints referenced by at least one option's dynamic gate. */
    checkpoints: Map<number, PlanCheckpointData>;
    exact: ExactData | null;
}

export interface ExactOptionData {
    startDate: string;
    gates: InviteGate[];
    directSteps: PlanStep[] | null;
    qualifySteps: PlanStep[] | null;
}

export interface ExactData {
    delta: Delta;
    eventIds: Map<string, string[]>;
    steps: PlanStep[][];
    options: ExactOptionData[];
    /** Every event any option holds. */
    held: string[];
    slots: StageSlots | null;
    habitualScores: CheckpointScore[];
}

export interface ScheduleScore {
    points: number;
    smooth: number;
    invited: boolean;
}

export interface BranchCounts {
    /** Schedule s, option position p: counts over seen runs in the batch. */
    seen: number;
    invited: Uint32Array;
    entered: Uint32Array;
    qualified: Uint32Array;
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** Plays out one run's options for the team against the run's frozen target and intermediate worlds. */
export const planRun = (
    ctx: OptimizeRunContext,
    set: OptionSet,
    team: OptimizerTeam,
    run: number,
    result: RunResult,
    state: WorldState,
    frozen: FrozenWorld,
    keepExact: boolean,
    checkpoints?: Array<CheckpointSnapshot | null>
): PlanRunData => {
    const { input, opt } = ctx;
    const { events } = input;
    const last = input.checkpoints.length - 1;
    const count = set.options.length;
    const info: PlanRunInfo = {
        run,
        seen: false,
        slotsKnown: false,
        eligible: false,
        cutoff: Infinity,
        rules: { points: 0, invited: false },
        reached: new Uint8Array(count),
        entered: new Uint8Array(count),
        qualified: new Uint8Array(count),
        potentialReach: new Uint8Array(count),
        replays: 0,
        skipped: 0,
        noSlot: 0,
        place: new Uint16Array(count),
        gain: new Float32Array(count * GAIN_PARTS.length),
    };
    const empty: Ledger = { roster: -1, matches: [], events: [] };
    const self = findRoster(frozen, team.playerIds);
    if (self < 0) return { info, world: frozen, base: empty, fragments: [], options: [], checkpoints: new Map(), exact: null };
    info.seen = true;

    const standings = result.standings.at(-1)!;
    const major = ctx.previousSlug ? result.events.get(ctx.previousSlug) : undefined;
    const reachedMajor = major && major.field !== null ? major.outcome.reached : null;
    const slots: StageSlots | null =
        "slots" in opt.previousMajor || reachedMajor !== null ? { ...previousMajorSlots(opt.previousMajor, reachedMajor, ctx.regionOf(standings)), 1: opt.stage1 } : null;
    info.slotsKnown = slots !== null;
    const own = frozen.rosters[self];
    const listed = standings.rosters.find((r) => r.rosterKey === own.rosterKey);
    const region = listed?.region ?? team.region;
    const subregion = team.subregion ?? null;
    info.eligible = opt.eligible({ players: listed?.players ?? team.nicks, region });
    if (slots) {
        const places = totalSlots(slots, region);
        const rivals = standings.rosters
            .filter((r) => r.region === region && r.regionalRank !== null && r.rosterKey !== listed?.rosterKey && opt.eligible(r))
            .map((r) => r.points)
            .sort((a, b) => b - a);
        info.cutoff = places === 0 ? Infinity : rivals.length < places ? -Infinity : rivals[places - 1];
    }
    const ranked = listed !== undefined && listed.globalRank !== null;
    info.rules = { points: ranked ? listed.points : 0, invited: ranked && slots !== null && allocateInvites(standings.rosters, slots, opt.eligible).has(listed.rosterKey) };

    const ledger = frozen.ledgers[self];
    const inField = (slug: string) => result.events.get(slug)?.field?.some((f) => f.team === team.team) ?? false;
    const replay = (e: SeasonEvent, field: TeamId[]) => {
        info.replays++;
        return replayEvent(ctx, run, e, field);
    };

    type Walk = { position: number; steps: PlanStep[] } | null;
    type Through = { qualified: boolean; steps: PlanStep[]; field?: TeamId[] } | null;
    /** The team's finish at `e`: as played, through its own place, or by qualifying through `e`'s feeders. */
    const place = (e: SeasonEvent, depth: number): Walk => {
        const slug = e.config.slug;
        const played = result.events.get(slug);
        if (!played || played.field === null) return null;
        if (inField(slug)) return { position: positionOf(played.outcome.placements.get(team.team)), steps: [{ slug }] };
        const reached = result.reach.get(slug)?.(team.team);
        if (reached) {
            const r = replay(e, reached.map((f) => f.team));
            return { position: positionOf(r.outcome.placements.get(team.team)), steps: [{ slug, replay: r.part }] };
        }
        if (depth >= MAX_PATH_DEPTH) return null;
        const q = through(e, depth);
        if (!q) return null;
        if (!q.qualified) return { position: Infinity, steps: q.steps };
        const r = replay(e, q.field!);
        return { position: positionOf(r.outcome.placements.get(team.team)), steps: [...q.steps, { slug, replay: r.part }] };
    };
    /** Enters `target`'s feeders in date order until one sends the team; it then takes the place of the team that feeder really sent. */
    const through = (target: SeasonEvent, depth: number): Through => {
        const played = result.events.get(target.config.slug);
        if (!played || played.field === null) return null;
        const steps: PlanStep[] = [];
        let entered = false;
        for (const feeder of feedersFor(events, target.config.slug, team.region)) {
            const w = place(feeder, depth + 1);
            if (!w) continue;
            entered = true;
            steps.push(...w.steps);
            if (w.position > feeder.feeds!.count) continue;
            const sent = result.qualifiedFrom.get(target.config.slug)?.find((q) => q.from === feeder.config.slug)?.team;
            if (sent === undefined || !played.field.some((f) => f.team === sent)) {
                info.noSlot++;
                continue;
            }
            return { qualified: true, steps, field: played.field.map((f) => (f.team === sent ? team.team : f.team)) };
        }
        return entered ? { qualified: false, steps } : null;
    };

    const habitualAt = (cp: number): CheckpointScore => {
        const snap = checkpoints?.[cp];
        if (!snap) return { points: 0, ranked: false };
        const s = findRoster(snap.frozen, team.playerIds);
        if (s < 0) return { points: 0, ranked: false };
        const r = snap.frozen.rosters[s];
        return { points: r.points, ranked: r.ranked };
    };

    const playedAt = (slug: string) => {
        const played = result.events.get(slug);
        return played && played.field !== null ? positionOf(played.outcome.placements.get(team.team)) : 0;
    };

    const positions = new Array<number>(count).fill(0);
    const baselineSteps: PlanStep[][] = [];
    const exactOptions: ExactOptionData[] = [];
    const activeCps = new Set<number>();

    const rawOptions = set.options.map((option, o) => {
        const e = events[option.event];
        const slug = e.config.slug;
        const gates = option.kind === "qualify" ? [] : (result.gates?.get(slug)?.(team.team, region, subregion) ?? []);
        for (const g of gates) if (g.checkpoint !== null && g.checkpoint < last && checkpoints?.[g.checkpoint]) activeCps.add(g.checkpoint);
        const dynamic = hasDynamicGate(gates);
        let directSteps: PlanStep[] | null = null;
        let directPosition = 0;
        let qualifySteps: PlanStep[] | null = null;
        let qualifyPosition = 0;
        let qEntered = false;
        let qQualified = false;

        if (option.kind !== "qualify") {
            if (inField(slug)) {
                info.reached[o] = 1;
                info.potentialReach[o] = 1;
                directPosition = playedAt(slug);
                directSteps = [{ slug }];
            } else {
                const reached = result.reach.get(slug)?.(team.team);
                if (reached) {
                    info.reached[o] = 1;
                    info.potentialReach[o] = 1;
                    const r = replay(e, reached.map((f) => f.team));
                    directPosition = positionOf(r.outcome.placements.get(team.team));
                    directSteps = [{ slug, replay: r.part }];
                } else if (dynamic && gates.length > 0) {
                    const promotedField = gates.find((g) => g.field !== null)?.field ?? null;
                    if (promotedField) {
                        const r = replay(e, promotedField);
                        directPosition = positionOf(r.outcome.placements.get(team.team));
                        directSteps = [{ slug, replay: r.part }];
                        if (potentiallyReachable(gates, habitualAt)) info.potentialReach[o] = 1;
                    }
                }
            }
        }

        const needQualify =
            option.kind === "qualify" ||
            (option.kind === "inviteOrQualify" && (info.reached[o] === 0 || dynamic));

        if (needQualify) {
            if (option.kind === "qualify" && inField(slug)) {
                info.entered[o] = info.qualified[o] = 1;
                info.potentialReach[o] = 1;
                qEntered = qQualified = true;
                qualifyPosition = playedAt(slug);
                qualifySteps = [{ slug }];
            } else {
                const q = through(e, 0);
                if (q) {
                    qEntered = true;
                    if (info.reached[o] === 0) info.entered[o] = 1;
                    info.potentialReach[o] = 1;
                    if (!q.qualified) {
                        qualifyPosition = NOT_QUALIFIED;
                        qualifySteps = q.steps;
                    } else {
                        qQualified = true;
                        if (info.reached[o] === 0) info.qualified[o] = 1;
                        const r = replay(e, q.field!);
                        qualifyPosition = positionOf(r.outcome.placements.get(team.team));
                        qualifySteps = [...q.steps, { slug, replay: r.part }];
                    }
                }
            }
        }

        const chosenBaseline = info.reached[o] === 1 ? directSteps : qualifySteps ?? (info.potentialReach[o] === 1 ? directSteps : null);
        baselineSteps.push(chosenBaseline ?? []);
        positions[o] = info.reached[o] === 1 ? directPosition : qEntered ? qualifyPosition : directPosition;
        exactOptions.push({ startDate: e.config.startDate, gates, directSteps, qualifySteps });
        return { startDate: e.config.startDate, gates, directSteps, qualifySteps, qEntered, qQualified };
    });

    const eventStartBySlug = new Map(events.map((e) => [e.config.slug, e.config.startDate]));
    const held = [...new Set(set.options.flatMap((o) => o.holds.map((i) => events[i].config.slug)))];
    const playedHeld = held.filter(inField);
    const playedIds = playedHeld.flatMap((slug) => result.eventIds.get(slug) ?? []);
    const base = playedIds.length ? withoutEvents(ledger, new Set(playedIds)) : ledger;

    const cpMap = new Map<number, PlanCheckpointData>();
    const cpSelf = new Map<number, number>();
    for (const cp of activeCps) {
        const snap = checkpoints?.[cp];
        if (!snap) continue;
        const s = findRoster(snap.frozen, team.playerIds);
        if (s < 0) continue;
        const date = input.checkpoints[cp].date;
        const playedBefore = playedHeld
            .filter((slug) => (eventStartBySlug.get(slug) ?? "") <= date)
            .flatMap((slug) => result.eventIds.get(slug) ?? []);
        const cpLedger = snap.frozen.ledgers[s];
        const cpBase = playedBefore.length ? withoutEvents(cpLedger, new Set(playedBefore)) : cpLedger;
        cpMap.set(cp, { date, world: slimFrozen(snap.frozen, s), base: cpBase });
        cpSelf.set(cp, s);
    }

    const targetSnap: CheckpointSnapshot = { frozen, events: state.events };
    const buildTargetFragment = (list: PlanStep[]): Fragment | null => {
        const parts: Fragment[] = [];
        for (const step of list) {
            const part = step.replay ? ledgerFragment(frozen, targetSnap, team.teamId, self, step.replay) : cutFragment(ledger, result.eventIds.get(step.slug) ?? []);
            if (!part) {
                info.skipped++;
                return null;
            }
            parts.push(part);
        }
        return { matches: parts.flatMap((p) => p.matches), events: parts.flatMap((p) => p.events) };
    };

    const buildBranch = (list: PlanStep[] | null): OptionBranchFrags | null => {
        if (!list) return null;
        const target = buildTargetFragment(list);
        const byCp = new Map<number, Fragment>();
        for (const [cp, cpData] of cpMap) {
            const snap = checkpoints![cp]!;
            const frag = stepsFragmentAt(snap, cpSelf.get(cp)!, team.teamId, list, eventStartBySlug, result.eventIds, cpData.date);
            if (frag && (frag.matches.length > 0 || frag.events.length > 0)) byCp.set(cp, frag);
        }
        return { byCp, target };
    };

    const optionsData: PlanOptionData[] = rawOptions.map((r) => {
        const direct = buildBranch(r.directSteps);
        const qBranch = buildBranch(r.qualifySteps);
        return {
            startDate: r.startDate,
            gates: r.gates,
            direct,
            qualify: qBranch ? { ...qBranch, entered: r.qEntered, qualified: r.qQualified } : null,
        };
    });

    const fragments = optionsData.map((optData, o) => (info.reached[o] === 1 ? optData.direct?.target ?? null : optData.qualify?.target ?? optData.direct?.target ?? null));
    const before = scoreTeam(frozen, base, { rank: false });
    fragments.forEach((fragment, o) => {
        if (!fragment || !Number.isFinite(positions[o]) || positions[o] === 0) return;
        info.place[o] = Math.min(positions[o], NOT_QUALIFIED);
        eventGain(frozen, base, fragment, before).parts.forEach((v, p) => (info.gain[o * GAIN_PARTS.length + p] = v));
    });

    const habitualScores = keepExact ? input.checkpoints.map((_, cp) => habitualAt(cp)) : [];
    return {
        info,
        world: slimFrozen(frozen, self),
        base,
        fragments,
        options: optionsData,
        checkpoints: cpMap,
        exact: keepExact ? { delta: result.delta, eventIds: result.eventIds, steps: baselineSteps, options: exactOptions, held, slots, habitualScores } : null,
    };
};

interface ResolvedChoice {
    option: number;
    branch: OptionBranchFrags | null;
    invited: boolean;
    entered: boolean;
    qualified: boolean;
}

/** Resolves a schedule's chosen options chronologically against intermediate checkpoints. */
const resolveSchedule = (data: PlanRunData, chosen: number[]): ResolvedChoice[] => {
    const ordered = [...chosen].sort((a, b) => data.options[a].startDate.localeCompare(data.options[b].startDate) || a - b);
    const resolved: ResolvedChoice[] = [];
    const cpCache = new Map<number, CheckpointScore>();
    const scoreAt = (cp: number): CheckpointScore => {
        const hit = cpCache.get(cp);
        if (hit) return hit;
        const cpData = data.checkpoints.get(cp);
        if (!cpData) return { points: 0, ranked: false };
        const parts: Fragment[] = [];
        for (const r of resolved) {
            const f = r.branch?.byCp.get(cp);
            if (f) parts.push(f);
        }
        const s = scoreTeam(cpData.world, compose(cpData.base, parts), { rank: false });
        const out: CheckpointScore = { points: s.globalRank === null ? 0 : s.points, ranked: s.globalRank !== null };
        cpCache.set(cp, out);
        return out;
    };

    for (const o of ordered) {
        const opt = data.options[o];
        const gate = opt.direct ? matchingGate(opt.gates, scoreAt) : null;
        if (gate !== null && opt.direct) {
            resolved.push({ option: o, branch: opt.direct, invited: true, entered: false, qualified: false });
        } else if (opt.qualify) {
            resolved.push({ option: o, branch: opt.qualify, invited: false, entered: opt.qualify.entered, qualified: opt.qualify.qualified });
        } else {
            resolved.push({ option: o, branch: null, invited: false, entered: false, qualified: false });
        }
    }
    return resolved;
};

/** One schedule's points, smoothed invite and hard invite on one run, other rosters frozen (with dynamic invites at intermediate checkpoints). */
export const scoreSchedule = (data: PlanRunData, chosen: number[]): ScheduleScore => {
    const { info } = data;
    if (!info.seen) return { points: 0, smooth: 0, invited: false };
    let parts: Fragment[];
    if (data.checkpoints.size === 0 || !chosen.some((o) => hasDynamicGate(data.options[o].gates))) {
        parts = chosen.flatMap((o) => {
            const opt = data.options[o];
            const frag = opt.direct && opt.gates.length > 0 ? opt.direct.target : opt.qualify?.target ?? null;
            return frag ? [frag] : [];
        });
    } else {
        parts = resolveSchedule(data, chosen).flatMap((r) => (r.branch?.target ? [r.branch.target] : []));
    }
    const score = scoreTeam(data.world, compose(data.base, parts), { rank: false });
    if (score.globalRank === null) return { points: 0, smooth: 0, invited: false };
    const counts = info.eligible && info.slotsKnown;
    return {
        points: score.points,
        smooth: counts ? sigmoid((score.points - info.cutoff) / SMOOTH_POINTS) : 0,
        invited: counts && score.points >= info.cutoff,
    };
};

/** The run's delta with the team playing the static baseline steps for the chosen options. */
export const planDelta = (exact: ExactData, teamId: string, chosen: number[]): Delta => {
    let { matches, events } = exact.delta;
    const isTeam = (m: ValveMatch) => String(m.team1Id) === teamId || String(m.team2Id) === teamId;
    const kept = new Set<string>();
    const replays: Delta[] = [];
    for (const o of chosen) {
        for (const s of exact.steps[o]) {
            if (s.replay) replays.push(s.replay);
            else kept.add(s.slug);
        }
    }
    for (const slug of exact.held) {
        if (kept.has(slug)) continue;
        const ids = new Set(exact.eventIds.get(slug) ?? []);
        if (!matches.some((m) => ids.has(String(m.eventId)) && isTeam(m))) continue;
        matches = matches.filter((m) => !(ids.has(String(m.eventId)) && isTeam(m)));
        events = events.map((ev) => (ids.has(String(ev.eventId)) ? { ...ev, prizeDistribution: ev.prizeDistribution.filter((p) => String(p.teamId) !== teamId) } : ev));
    }
    for (const r of replays) {
        const replaced = new Set(r.events.map((ev) => String(ev.eventId)));
        matches = [...matches.filter((m) => !replaced.has(String(m.eventId))), ...r.matches];
        events = [...events.filter((ev) => !replaced.has(String(ev.eventId))), ...r.events];
    }
    return { matches, events };
};

export interface ScoreBatch {
    runs: number[];
    /** Schedule s, run j at s × runs.length + j. */
    points: Float32Array;
    smooth: Float32Array;
    invited: Uint8Array;
}

export interface ExactJob {
    run: number;
    chosen: number[];
}

export interface ExactResult extends ExactJob {
    points: number;
    invited: boolean;
    inexact: boolean;
}

export interface PlanShard {
    /** `infos[k]` is focal team k's info for the run. */
    play(runs: number[], onRun?: (infos: PlanRunInfo[]) => void): number;
    /** Scores each of team k's schedules on the requested runs this shard played. */
    score(k: number, schedules: number[][], runs: number[]): ScoreBatch;
    /** Counts per-schedule, per-option direct-invite / feeder-entry / qualify outcomes across seen runs. */
    branches(k: number, schedules: number[][], runs: number[]): BranchCounts[];
    exact(k: number, jobs: ExactJob[]): ExactResult[];
}

/** Runs seasons once for every focal team (`sets[k]` for `opt.teams[k]`) and keeps each run's scoring inputs; `exactRuns` also keep what an exact re-score needs. */
export const createPlanShard = (setup: SeasonSetup, sets: OptionSet[], exactRuns: ReadonlySet<number>): PlanShard => {
    const { input, optimizer: ctx } = setup;
    const teams = ctx.opt.teams;
    const last = input.checkpoints.length - 1;
    const target = input.checkpoints[last];
    const kept = teams.map(() => new Map<number, PlanRunData>());
    let targetResult: RerunResult | null = null;
    let runCheckpoints: Array<CheckpointSnapshot | null> = [];
    const fullInput = (delta: Delta) => applyDelta(input.base, delta);
    const shardInput: SeasonInput = {
        ...input,
        onCheckpoint: (_run, checkpoint, result, _standings, soFar) => {
            if (checkpoint === last) targetResult = result;
            let state = result?.state;
            if (!state) {
                const full = fullInput(soFar.delta);
                state = rerun(loadWorld(full.matches, full.events, input.checkpoints[checkpoint].date, { windowEndsAtPull: true })).state;
            }
            runCheckpoints[checkpoint] = { frozen: freeze(state), events: state.events };
        },
    };
    const runCtx: OptimizeRunContext = { ...ctx, input: shardInput };

    return {
        play(runs, onRun) {
            for (const run of runs) {
                targetResult = null;
                runCheckpoints = new Array<CheckpointSnapshot | null>(input.checkpoints.length).fill(null);
                const result = runSeason(shardInput, run);
                let state = (targetResult as RerunResult | null)?.state;
                let frozen = runCheckpoints[last]?.frozen;
                if (!state) {
                    const full = fullInput(result.delta);
                    state = rerun(loadWorld(full.matches, full.events, target.date, { windowEndsAtPull: true })).state;
                    frozen = freeze(state);
                }
                const infos = teams.map((team, k) => {
                    const data = planRun(runCtx, sets[k], team, run, result, state, frozen!, exactRuns.has(run), runCheckpoints);
                    kept[k].set(run, data);
                    return data.info;
                });
                onRun?.(infos);
            }
            return runs.length;
        },
        score(k, schedules, runs) {
            const own = runs.filter((r) => kept[k].has(r));
            const size = schedules.length * own.length;
            const batch: ScoreBatch = { runs: own, points: new Float32Array(size), smooth: new Float32Array(size), invited: new Uint8Array(size) };
            schedules.forEach((chosen, s) => {
                own.forEach((run, j) => {
                    const v = scoreSchedule(kept[k].get(run)!, chosen);
                    batch.points[s * own.length + j] = v.points;
                    batch.smooth[s * own.length + j] = v.smooth;
                    batch.invited[s * own.length + j] = Number(v.invited);
                });
            });
            return batch;
        },
        branches(k, schedules, runs) {
            const own = runs.filter((r) => kept[k].has(r));
            return schedules.map((chosen) => {
                const counts: BranchCounts = {
                    seen: 0,
                    invited: new Uint32Array(chosen.length),
                    entered: new Uint32Array(chosen.length),
                    qualified: new Uint32Array(chosen.length),
                };
                const posOf = new Map(chosen.map((o, p) => [o, p]));
                for (const run of own) {
                    const data = kept[k].get(run)!;
                    if (!data.info.seen) continue;
                    counts.seen++;
                    for (const r of resolveSchedule(data, chosen)) {
                        const p = posOf.get(r.option)!;
                        if (r.invited) counts.invited[p]++;
                        if (r.entered) counts.entered[p]++;
                        if (r.qualified) counts.qualified[p]++;
                    }
                }
                return counts;
            });
        },
        exact(k, jobs) {
            const team = teams[k];
            return jobs.map((job) => {
                const data = kept[k].get(job.run)?.exact;
                if (!data) throw new Error(`Run ${job.run} wasn't kept for an exact re-score by this shard`);
                const choices: ExactChoice[] = job.chosen.map((o) => data.options[o]);
                const res = exactChronologicalRescore(input, data.delta, data.eventIds, data.held, choices, team, data.slots, ctx.opt, data.habitualScores);
                return { ...job, ...res };
            });
        },
    };
};
