import { bandOf } from "../fieldModel.ts";
import { NOT_QUALIFIED } from "../gain.ts";
import type { SeasonEvent } from "../season.ts";
import { daysBetween, distanceKm, tripCost } from "../travel.ts";
import type { PlanOption } from "./options.ts";
import type { PlanRunInfo } from "./planShard.ts";

/** How trip cost enters the planner's objective; see `docs/vrs-simulator.md`, "Travel cost". */
export type CostModel = "none" | "gate" | "cap" | "global" | "band" | "bandTeam" | "penaltyCap";
export const COST_MODELS: CostModel[] = ["none", "gate", "cap", "global", "band", "bandTeam", "penaltyCap"];

/** USD per 1.0 of smoothed invite odds a rank band will pay, relative to `lambda`: better teams have bigger budgets. */
const BAND_BUDGET = [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.5];

export interface CostParams {
    model: CostModel;
    /** USD per 1.0 of smoothed invite odds, for a band-61–100 team (`BAND_BUDGET` 1). */
    lambda: number;
    /** Season net spend in USD a band-61–100 team won't exceed, for `cap` and `penaltyCap`. */
    cap: number;
    /** An organizer pays for teams it gives a place at a Liquipedia tier-1 event. */
    covered: boolean;
}

/** Chosen by `npm run backtest-travel`; see `docs/vrs-simulator.md`, "Travel cost". */
export const DEFAULT_COST: CostParams = { model: "bandTeam", lambda: 200_000, cap: 60_000, covered: false };

export interface OptionCost {
    /** Expected over search runs: trip USD paid (net of covered trips), prize USD won, and their difference. */
    trip: number;
    prize: number;
    net: number;
    /** The main event's trip: USD from the base and great-circle km; null online or when the base is unknown. */
    mainTrip: number | null;
    km: number | null;
    covered: boolean;
}

const tripTo = (base: string, e: SeasonEvent) =>
    e.config.lan ? tripCost(base, e.config.location?.country ?? "", daysBetween(e.config.startDate, e.config.endDate) + 1) : 0;

const prizeAt = (e: SeasonEvent) => {
    const byPlace = new Map<number, number>();
    for (const [label, usd] of e.projection.prizes) {
        const place = Number(/^(\d+)/.exec(label)?.[1] ?? NaN);
        if (Number.isFinite(place)) byPlace.set(place, usd);
    }
    return (place: number) => byPlace.get(place) ?? 0;
};

/** Each option's expected trip, prize and net cost over `runs`, with the option played alone; an unknown base costs nothing. */
export const optionCosts = (options: PlanOption[], events: SeasonEvent[], base: string, infos: PlanRunInfo[], runs: number[], covered: boolean): OptionCost[] =>
    options.map((o, k) => {
        const main = events[o.event];
        const isCovered = covered && o.kind === "event" && main.config.tier === 1;
        const mainTrip = base ? tripTo(base, main) : null;
        const feeder = o.counts[1] === undefined ? null : events[o.counts[1]];
        const feederTrip = base && feeder ? (tripTo(base, feeder) ?? 0) : 0;
        const prize = prizeAt(main);
        let trip = 0;
        let won = 0;
        for (const r of runs) {
            const place = infos[r].place[k];
            if (!place) continue;
            if (o.kind !== "event") trip += feederTrip;
            if (place === NOT_QUALIFIED) continue;
            if (!isCovered) trip += mainTrip ?? 0;
            won += prize(place);
        }
        const n = Math.max(1, runs.length);
        const km = base && main.config.lan ? distanceKm(base, main.config.location?.country ?? "") : null;
        return { trip: trip / n, prize: won / n, net: (trip - won) / n, mainTrip, km, covered: isCovered };
    });

/** USD per 1.0 of smoothed invite odds for a team at `globalRank` whose long-trip experience is `travelled`. */
export const teamLambda = (params: CostParams, globalRank: number | null, travelled: number): number => {
    if (params.model === "global") return params.lambda;
    const band = BAND_BUDGET[bandOf(globalRank)] ?? 1;
    return params.lambda * band * (params.model === "bandTeam" || params.model === "penaltyCap" ? 1 + travelled : 1);
};

/** Turns a schedule's smoothed invite odds into the objective, and says which options the team would consider at all. */
export interface Objective {
    value(smooth: number, chosen: number[]): number;
    allowed(option: number, aloneSmooth: number): boolean;
}

export const objectiveFor = (params: CostParams, costs: OptionCost[], globalRank: number | null, travelled: number): Objective => {
    const lambda = teamLambda(params, globalRank, travelled);
    const budget = params.cap * (BAND_BUDGET[bandOf(globalRank)] ?? 1);
    // Prize beyond a trip's cost isn't credited, or the search would chase prize money instead of invites.
    const net = (chosen: number[]) => chosen.reduce((s, o) => s + Math.max(0, costs[o].net), 0);
    const penalized = params.model === "global" || params.model === "band" || params.model === "bandTeam" || params.model === "penaltyCap";
    const capped = params.model === "cap" || params.model === "penaltyCap";
    return {
        value: (smooth, chosen) => {
            const spend = net(chosen);
            if (capped && spend > budget) return -1 - spend / budget;
            return penalized ? smooth - spend / lambda : smooth;
        },
        allowed: (option, aloneSmooth) => params.model !== "gate" || costs[option].net <= aloneSmooth * lambda,
    };
};
