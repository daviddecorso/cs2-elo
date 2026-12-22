import { maskOf } from "./schedule.ts";
import type { EventWhy, SeasonTeamSchedule } from "./types.ts";

export const PART_LABEL: Record<string, string> = {
    bountyCollected: "Bounty collected (beating rich teams)",
    bountyOffered: "Bounty offered (own prize money)",
    opponentNetwork: "Opponent network (beating well-connected teams)",
    lanFactor: "LAN wins",
    headToHead: "Head to head (rating)",
};

export type Gain = { points: number; invite: number | null };

const subset = (schedule: SeasonTeamSchedule, mask: number) => schedule.subsets.find((s) => s[0] === mask);

export const gainBetween = (schedule: SeasonTeamSchedule, withMask: number, withoutMask: number): Gain | null => {
    const a = subset(schedule, withMask);
    const b = subset(schedule, withoutMask);
    if (!a || !b) return null;
    return { points: a[1] - b[1], invite: a[4] === null || b[4] === null ? null : a[4] - b[4] };
};

export const requiredMask = (schedule: SeasonTeamSchedule): number => maskOf(schedule.candidates.flatMap((c, i) => (c.required ? [i] : [])));

/** What candidate `i` adds to the rest of `mask`; null when either schedule isn't feasible. */
export const marginalGain = (schedule: SeasonTeamSchedule, mask: number, i: number): Gain | null =>
    gainBetween(schedule, mask | (1 << i), mask & ~(1 << i));

/** The label for entering a qualifier and not getting through. */
export const DID_NOT_QUALIFY = "DNQ";

/** The likeliest finish at the event itself; null when the team never gets there. */
export const likelyFinish = (why: EventWhy): string | null => {
    const finishes = why.place.filter(([label]) => label !== DID_NOT_QUALIFY);
    return finishes.length === 0 ? null : finishes.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
};

export const signed = (x: number, digits = 0) => `${Number(x.toFixed(digits)) >= 0 ? "+" : "−"}${Math.abs(x).toFixed(digits)}`;
