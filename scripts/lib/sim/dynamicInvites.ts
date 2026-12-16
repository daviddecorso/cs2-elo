import type { Region, Roster, Standings } from "../../../src/vrs/types.ts";
import type { FieldSource } from "../../../src/sim/types.ts";
import type { ValveMatch } from "../vrs/buildMatchdata.ts";
import type { FrozenWorld } from "../vrs/oneTeam.ts";
import { computeStandings } from "../vrs/valveModel.ts";
import { rerun } from "../vrs/valveWorld.ts";
import {
    isLowerTier,
    LOWER_TIER_TOP_RANK,
    onList,
    ordered,
    rankOn,
    shiftedAcceptance,
    welcomes,
    type FieldEntry,
    type FieldEvent,
    type FieldSampler,
    type LinkedSlots,
    type ListEntry,
    type Subregion,
} from "./attendance.ts";
import { slotKey } from "./catalog.ts";
import type { VrsList } from "./config.ts";
import { BAND_EDGES, BANDS, bandOf } from "./fieldModel.ts";
import type { StageSlots } from "./invites.ts";
import { cutFragment, ledgerFragment, rescoreOne, type Delta, type Fragment, type OptimizerSetup, type OptimizerTeam } from "./optimizer.ts";
import { makeRng, subSeed } from "./rng.ts";
import type { SeasonInput } from "./season.ts";
import type { TeamId } from "./types.ts";
import { applyDelta } from "./vrsProjection.ts";

/** Direct-invite condition for one slot of an event, with rivals frozen at the habitual run. */
export interface InviteGate {
    /** Index into `input.checkpoints` governing this slot; null when immutable (announced or pre-as-of published list). */
    checkpoint: number | null;
    /** Strictly greater than `minPoints` required at `checkpoint` (-Infinity when any ranked score suffices). */
    minPoints: number;
    /** At most `maxPoints` at `checkpoint` (for `startRank > 1` or Tier 2 `globalRank > 12`; Infinity when unbounded). */
    maxPoints: number;
    /** Whether the team must satisfy Valve's ranking criteria (5+ matches, 1+ win) at `checkpoint`. */
    needsRanked: boolean;
    /** Field to replay with when this gate opens and the team wasn't in `played.field`; null when using as-played. */
    field: TeamId[] | null;
    /** True when the gate comes from an open slot ("assumed invite") rather than a VRS invite rule. */
    viaOpen: boolean;
}

export interface CheckpointEventInfo {
    lan: boolean;
    prizePool: number;
    lastMatchTime: number;
}

export interface CheckpointSnapshot {
    frozen: FrozenWorld;
    events: Record<string, CheckpointEventInfo>;
}

export interface CheckpointScore {
    points: number;
    ranked: boolean;
}

/** Points lift probe used to decide whether a baseline-unreachable event could plausibly be earned by climbing. */
export const PROMOTE_PROBE = 200;

export const gateOpens = (gate: InviteGate, points: number, ranked: boolean): boolean =>
    (!gate.needsRanked || ranked) && points > gate.minPoints && points <= gate.maxPoints;

/** First gate that opens given checkpoint scores, or null when none does. */
export const matchingGate = (gates: InviteGate[], scoreAt: (cp: number) => CheckpointScore): InviteGate | null => {
    for (const gate of gates) {
        if (gate.checkpoint === null) return gate;
        const s = scoreAt(gate.checkpoint);
        if (gateOpens(gate, s.points, s.ranked)) return gate;
    }
    return null;
};

/** Whether any gate can change with the schedule (depends on a simulated checkpoint). */
export const hasDynamicGate = (gates: InviteGate[]): boolean => gates.some((g) => g.checkpoint !== null);

/** Whether any gate opens at baseline or under a `PROMOTE_PROBE`-point climb. */
export const potentiallyReachable = (gates: InviteGate[], habitualAt: (cp: number) => CheckpointScore): boolean =>
    gates.some((gate) => {
        if (gate.checkpoint === null) return true;
        const h = habitualAt(gate.checkpoint);
        if (gateOpens(gate, h.points, h.ranked)) return true;
        const lifted = h.ranked ? h.points + PROMOTE_PROBE : 1000 + PROMOTE_PROBE;
        return gateOpens(gate, lifted, true);
    });

export interface ExtractGateInput {
    event: FieldEvent;
    listFor: (month: string) => ListEntry[];
    checkpointForMonth: (month: string) => number | null;
    seedList: ListEntry[];
    latestCheckpoint: number | null;
    declines: (team: TeamId) => boolean;
    sampler?: FieldSampler;
    linked?: LinkedSlots;
    actualField: FieldEntry[];
    reachField: () => FieldEntry[] | null;
    team: TeamId;
    region: Region;
    subregion: Subregion | null;
}

const uniform = (s: FieldSampler, purpose: string, team: TeamId) => makeRng(subSeed(s.seed, `${purpose}|${team}`))();

/** Extracts the direct-invite gates for `team` at `event`, running `resolveField`'s rival pass with `team` excluded. */
export const extractInviteGates = (args: ExtractGateInput): InviteGate[] => {
    const { event, listFor, checkpointForMonth, seedList, latestCheckpoint, declines, sampler, linked, actualField, reachField, team, region, subregion } = args;
    if (event.announced.includes(team)) {
        return [{ checkpoint: null, minPoints: -Infinity, maxPoints: Infinity, needsRanked: false, field: null, viaOpen: false }];
    }

    const taken = new Map<TeamId, FieldSource>(event.announced.map((t) => [t, "announced"]));
    for (const t of linked?.filled.keys() ?? []) if (!taken.has(t)) taken.set(t, "qualifier");
    const linkedFills = [...(linked?.filled.values() ?? [])];
    const filledVia = (key: string) =>
        Object.values(event.announcedVia).filter((k) => k === key).length + linkedFills.filter((k) => k === key).length + (linked?.reserved.get(key) ?? 0);
    const held = [...(linked?.reserved.values() ?? [])].reduce((a, b) => a + b, 0);
    const lowerTier = isLowerTier(event);
    const room = () => event.teams - taken.size - held;
    const initialRoom = room();
    const eligibleRival = (e: ListEntry) =>
        e.team !== team && !taken.has(e.team) && !(lowerTier && e.globalRank !== null && e.globalRank <= LOWER_TIER_TOP_RANK) && !declines(e.team);

    const tier2CapAt = (list: ListEntry[]): number => {
        const rivals = list
            .filter((e) => e.team !== team && e.globalRank !== null && e.points !== undefined)
            .sort((a, b) => a.globalRank! - b.globalRank!);
        return rivals.length >= LOWER_TIER_TOP_RANK ? rivals[LOWER_TIER_TOP_RANK - 1].points! : -Infinity;
    };

    const startRankCapAt = (list: ListEntry[], listName: VrsList, startRank: number): number => {
        const rivals = list
            .filter((e) => e.team !== team && onList(e, listName) && rankOn(e, listName) !== null && e.points !== undefined)
            .sort((a, b) => rankOn(a, listName)! - rankOn(b, listName)!);
        return rivals.length >= startRank - 1 ? rivals[startRank - 2].points! : -Infinity;
    };

    const inActual = actualField.some((f) => f.team === team);
    let cachedReach: FieldEntry[] | null | undefined;
    const getReach = () => (cachedReach === undefined ? (cachedReach = reachField()) : cachedReach);

    const fieldFor = (displaced: TeamId | null, fallbackSource: "vrs" | "open"): TeamId[] | null => {
        if (inActual) return null;
        if (displaced !== null && actualField.some((f) => f.team === displaced)) {
            return actualField.map((f) => (f.team === displaced ? team : f.team));
        }
        const rf = getReach();
        if (rf) return rf.map((f) => f.team);
        let idx = -1;
        for (let i = actualField.length - 1; i >= 0; i--) {
            if (actualField[i].source === fallbackSource) {
                idx = i;
                break;
            }
        }
        if (idx < 0) {
            for (let i = actualField.length - 1; i >= 0; i--) {
                if (actualField[i].source !== "announced") {
                    idx = i;
                    break;
                }
            }
        }
        if (idx < 0 && actualField.length > 0) idx = actualField.length - 1;
        if (idx < 0) return null;
        return actualField.map((f, i) => (i === idx ? team : f.team));
    };

    const rule = event.invites ?? sampler?.model.learnedRule ?? undefined;
    const ruled = [...(rule?.slots ?? []), ...(rule?.qualifiers ?? [])].reduce((n, s) => n + s.count - filledVia(slotKey(s)), 0);
    const gates: InviteGate[] = [];
    const probe: ListEntry = { team, globalRank: 1, regionalRank: 1, region, subregion };
    const drawableOk = !sampler?.drawable || sampler.drawable.has(team);

    for (const slot of rule?.slots ?? []) {
        const key = slotKey(slot);
        const count = Math.min(slot.count - filledVia(key), room());
        const rawList = listFor(slot.month);
        const entries = ordered(rawList, slot.list, slot.startRank);
        const accepted: ListEntry[] = [];
        for (const e of entries) {
            if (accepted.length >= count) break;
            if (!eligibleRival(e) || (sampler?.drawable && !sampler.drawable.has(e.team))) continue;
            if (sampler) {
                const u = uniform(sampler, key, e.team);
                const band = bandOf(e.globalRank);
                const accept = sampler.acceptShift ? shiftedAcceptance(sampler.model.acceptance[band], sampler.acceptShift(e.team, band)) : sampler.model.acceptance[band];
                if (u >= Math.min(1, accept * sampler.pace(e.team))) continue;
            }
            taken.set(e.team, "vrs");
            accepted.push(e);
        }
        if (count <= 0 || !onList(probe, slot.list) || !drawableOk) continue;

        const cp = checkpointForMonth(slot.month);
        const hasPoints = rawList.some((e) => e.points !== undefined);
        if (cp !== null && hasPoints) {
            const lastAccepted = accepted.length >= count ? accepted[count - 1] : null;
            const minPoints = lastAccepted?.points ?? -Infinity;
            let maxPoints = Infinity;
            if (slot.startRank && slot.startRank > 1) maxPoints = Math.min(maxPoints, startRankCapAt(rawList, slot.list, slot.startRank));
            if (lowerTier) maxPoints = Math.min(maxPoints, tier2CapAt(rawList));
            if (minPoints < maxPoints) {
                const field = fieldFor(lastAccepted?.team ?? null, "vrs");
                if (inActual || field !== null) gates.push({ checkpoint: cp, minPoints, maxPoints, needsRanked: true, field, viaOpen: false });
            }
        } else {
            const selfEntry = entries.find((e) => e.team === team);
            const selfOk = !!selfEntry && !(lowerTier && selfEntry.globalRank !== null && selfEntry.globalRank <= LOWER_TIER_TOP_RANK);
            const beats =
                selfOk &&
                (accepted.length < count || rankOn(selfEntry!, slot.list)! <= rankOn(accepted[count - 1], slot.list)!);
            if (beats) {
                const field = inActual ? null : (getReach()?.map((f) => f.team) ?? fieldFor(accepted[count - 1]?.team ?? null, "vrs"));
                if (inActual || field !== null) gates.push({ checkpoint: null, minPoints: -Infinity, maxPoints: Infinity, needsRanked: false, field, viaOpen: false });
            }
        }
    }

    if (sampler && initialRoom - ruled > 0 && drawableOk) {
        let maxWelcomeBand = -1;
        for (let b = 0; b < BANDS; b++) if (welcomes(sampler.model.open, b)) maxWelcomeBand = b;
        if (maxWelcomeBand >= 0) {
            const hasPoints = seedList.some((e) => e.points !== undefined);
            if (latestCheckpoint !== null && hasPoints) {
                let minPoints = -Infinity;
                let needsRanked = false;
                if (maxWelcomeBand < BAND_EDGES.length) {
                    const edge = BAND_EDGES[maxWelcomeBand];
                    const rivals = seedList
                        .filter((e) => e.team !== team && e.globalRank !== null && e.points !== undefined)
                        .sort((a, b) => a.globalRank! - b.globalRank!);
                    minPoints = rivals.length >= edge ? rivals[edge - 1].points! : -Infinity;
                    needsRanked = true;
                }
                const maxPoints = lowerTier ? tier2CapAt(seedList) : Infinity;
                if (minPoints < maxPoints) {
                    const field = fieldFor(null, "open");
                    if (inActual || field !== null) gates.push({ checkpoint: latestCheckpoint, minPoints, maxPoints, needsRanked, field, viaOpen: true });
                }
            } else {
                const rf = inActual ? actualField : getReach();
                const selfEntry = rf?.find((f) => f.team === team);
                if (selfEntry && selfEntry.source === "open") {
                    const field = inActual ? null : rf!.map((f) => f.team);
                    gates.push({ checkpoint: null, minPoints: -Infinity, maxPoints: Infinity, needsRanked: false, field, viaOpen: true });
                }
            }
        }
    }

    return gates;
};

/** Builds one checkpoint's combined ledger fragment for a list of steps, including only steps starting on or before `checkpointDate`. */
export const stepsFragmentAt = (
    snapshot: CheckpointSnapshot,
    self: number,
    teamId: string,
    steps: Array<{ slug: string; replay?: Delta }>,
    eventStartBySlug: Map<string, string>,
    eventIds: Map<string, string[]>,
    checkpointDate: string
): Fragment | null => {
    const parts: Fragment[] = [];
    const ledger = snapshot.frozen.ledgers[self];
    for (const step of steps) {
        const start = eventStartBySlug.get(step.slug);
        if (start && start > checkpointDate) continue;
        const part = step.replay
            ? ledgerFragment(snapshot.frozen, snapshot, teamId, self, step.replay)
            : cutFragment(ledger, eventIds.get(step.slug) ?? []);
        if (!part) return null;
        parts.push(part);
    }
    return { matches: parts.flatMap((p) => p.matches), events: parts.flatMap((p) => p.events) };
};

export interface ExactChoice {
    startDate: string;
    gates: InviteGate[];
    directSteps: Array<{ slug: string; replay?: Delta }> | null;
    qualifySteps: Array<{ slug: string; replay?: Delta }> | null;
}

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

/** Reruns Valve's model chronologically at every intermediate checkpoint referenced by a dynamic gate, then at the target checkpoint. */
export const exactChronologicalRescore = (
    input: SeasonInput,
    baseDelta: Delta,
    eventIds: Map<string, string[]>,
    heldSlugs: string[],
    choices: ExactChoice[],
    team: Pick<OptimizerTeam, "teamId" | "nicks">,
    slots: StageSlots | null,
    opt: OptimizerSetup,
    habitualScores?: CheckpointScore[]
): { points: number; invited: boolean; inexact: boolean } => {
    const last = input.checkpoints.length - 1;
    const neededCps = new Set<number>();
    for (const c of choices) {
        for (const g of c.gates) {
            if (g.checkpoint !== null && g.checkpoint < last) neededCps.add(g.checkpoint);
        }
    }

    const startBySlug = new Map(input.events.map((e) => [e.config.slug, e.config.startDate]));
    const startByEventId = new Map<string, string>();
    const playedHeld = new Set<string>();
    const isTeam = (m: ValveMatch) => String(m.team1Id) === team.teamId || String(m.team2Id) === team.teamId;
    for (const e of input.events) {
        const ids = eventIds.get(e.config.slug) ?? [];
        for (const id of ids) startByEventId.set(id, e.config.startDate);
    }
    for (const slug of heldSlugs) {
        const ids = new Set(eventIds.get(slug) ?? []);
        if (ids.size > 0 && baseDelta.matches.some((m) => ids.has(String(m.eventId)) && isTeam(m))) playedHeld.add(slug);
    }

    const orderedChoices = choices.map((c, i) => ({ c, i })).sort((a, b) => a.c.startDate.localeCompare(b.c.startDate) || a.i - b.i);
    const applied = new Set<number>();
    const kept = new Set<string>();
    const replays: Array<{ delta: Delta; startDate: string }> = [];
    const cpScores = new Map<number, CheckpointScore>();

    const unchangedUpTo = (upToDate: string): boolean => {
        for (const slug of playedHeld) {
            if ((startBySlug.get(slug) ?? "") <= upToDate && !kept.has(slug)) return false;
        }
        return !replays.some((r) => r.startDate <= upToDate);
    };

    const applyDue = (upToDate: string) => {
        for (const { c, i } of orderedChoices) {
            if (applied.has(i) || c.startDate > upToDate) continue;
            const gate = matchingGate(c.gates, (cp) => cpScores.get(cp) ?? { points: 0, ranked: false });
            const steps = gate ? c.directSteps : c.qualifySteps;
            if (steps) {
                for (const s of steps) {
                    if (s.replay) {
                        const slugStart = input.events.find((e) => e.config.slug === s.slug)?.config.startDate ?? c.startDate;
                        replays.push({ delta: s.replay, startDate: slugStart });
                    } else kept.add(s.slug);
                }
            }
            applied.add(i);
        }
    };

    const buildDelta = (upToDate?: string): Delta => {
        let { matches, events } = baseDelta;
        if (upToDate !== undefined) {
            const allowed = (id: string) => {
                const start = startByEventId.get(id);
                return start === undefined || start <= upToDate;
            };
            matches = matches.filter((m) => allowed(String(m.eventId)));
            events = events.filter((ev) => allowed(String(ev.eventId)));
        }
        for (const slug of heldSlugs) {
            if (kept.has(slug)) continue;
            const ids = new Set(eventIds.get(slug) ?? []);
            if (ids.size === 0) continue;
            if (!matches.some((m) => ids.has(String(m.eventId)) && isTeam(m))) continue;
            matches = matches.filter((m) => !(ids.has(String(m.eventId)) && isTeam(m)));
            events = events.map((ev) =>
                ids.has(String(ev.eventId)) ? { ...ev, prizeDistribution: ev.prizeDistribution.filter((p) => String(p.teamId) !== team.teamId) } : ev
            );
        }
        for (const { delta: r, startDate } of replays) {
            if (upToDate !== undefined && startDate > upToDate) continue;
            const replaced = new Set(r.events.map((ev) => String(ev.eventId)));
            matches = [...matches.filter((m) => !replaced.has(String(m.eventId))), ...r.matches];
            events = [...events.filter((ev) => !replaced.has(String(ev.eventId))), ...r.events];
        }
        return { matches, events };
    };

    let anyInexact = false;
    const runAt = (cp: number, d: Delta): Standings => {
        const checkpoint = input.checkpoints[cp];
        const fast = rerun(checkpoint.world, d);
        if (fast.exact) return fast.standings;
        anyInexact = true;
        const full = applyDelta(input.base, d);
        return computeStandings(full.matches, full.events, checkpoint.date, { windowEndsAtPull: true });
    };

    for (const cp of [...neededCps].sort((a, b) => a - b)) {
        const date = input.checkpoints[cp].date;
        applyDue(date);
        if (habitualScores?.[cp] && unchangedUpTo(date)) {
            cpScores.set(cp, habitualScores[cp]);
            continue;
        }
        const standings = runAt(cp, buildDelta(date));
        const roster = rosterMatching(standings.rosters, team.nicks);
        cpScores.set(cp, roster && roster.globalRank !== null ? { points: roster.points, ranked: true } : { points: 0, ranked: false });
    }

    applyDue("9999-12-31");
    const finalStandings = runAt(last, buildDelta());
    return { ...rescoreOne(finalStandings, slots, opt, team), inexact: anyInexact };
};
