import { feedersFor, MAX_PATH_DEPTH, replayEvent, type Delta, type OptimizeRunContext, type OptimizerTeam } from "./optimizer.ts";
import { positionOf, type RunResult, type SeasonEvent } from "./season.ts";
import type { TeamId } from "./types.ts";

/** One event a schedule puts the team in: as the run played it, or replayed with the team in the field. */
export interface PlanStep {
    slug: string;
    replay?: Delta;
}

/** `field` is the target's field with the team in the place its feeder sent it to; only set when it qualified. */
export type Through = { qualified: boolean; steps: PlanStep[]; field?: TeamId[] } | null;

export interface QualifyWalk {
    /** Enters `target`'s feeders in date order until one sends the team; it then takes the place of the team that feeder really sent. Null when it can enter none. */
    through: (target: SeasonEvent) => Through;
    replay: (e: SeasonEvent, field: TeamId[]) => ReturnType<typeof replayEvent>;
}

/** Walks one run's linked qualifiers for a team. */
export const qualifyWalk = (
    ctx: OptimizeRunContext,
    run: number,
    result: RunResult,
    team: Pick<OptimizerTeam, "team" | "region">,
    count: { replay: () => void; noSlot: () => void }
): QualifyWalk => {
    const replay = (e: SeasonEvent, field: TeamId[]) => {
        count.replay();
        return replayEvent(ctx, run, e, field);
    };

    /** Field teams ahead of the team, shared finishes in field order, as the season run hands out places. */
    const teamsAhead = (field: TeamId[], placements: Map<TeamId, string>) => {
        const own = positionOf(placements.get(team.team));
        const seat = field.indexOf(team.team);
        return field.filter((f, i) => {
            const position = positionOf(placements.get(f));
            return position < own || (position === own && i < seat);
        }).length;
    };

    /** How the team does at `e`: as played, through its own place, or through `e`'s feeders, which also replace a place drawn in a qualifier slot. */
    const place = (e: SeasonEvent, depth: number): { ahead: number; steps: PlanStep[] } | null => {
        const slug = e.config.slug;
        const played = result.events.get(slug);
        if (!played || played.field === null) return null;
        const playedField = played.field.map((f) => f.team);
        if (playedField.includes(team.team)) return { ahead: teamsAhead(playedField, played.outcome.placements), steps: [{ slug }] };
        const playIn = (field: TeamId[], before: PlanStep[]) => {
            const r = replay(e, field);
            return { ahead: teamsAhead(field, r.outcome.placements), steps: [...before, { slug, replay: r.part }] };
        };
        const reached = result.reach.get(slug)?.(team.team);
        const drawn = reached?.find((f) => f.team === team.team)?.source === "qualifier";
        const climbs = depth < MAX_PATH_DEPTH && feedersFor(ctx.input.events, slug, team.region).length > 0;
        if (reached && !(drawn && climbs)) return playIn(reached.map((f) => f.team), []);
        const q = climbs ? through(e, depth) : null;
        if (!q) return null;
        return q.qualified ? playIn(q.field!, q.steps) : { ahead: Infinity, steps: q.steps };
    };

    const through = (target: SeasonEvent, depth: number): Through => {
        const slug = target.config.slug;
        const played = result.events.get(slug);
        if (!played || played.field === null) return null;
        const steps: PlanStep[] = [];
        let entered = false;
        for (const feeder of feedersFor(ctx.input.events, slug, team.region)) {
            const w = place(feeder, depth + 1);
            if (!w) continue;
            entered = true;
            steps.push(...w.steps);
            if (w.ahead >= feeder.feeds!.count) continue;
            const sent = result.qualifiedFrom.get(slug)?.find((q) => q.from === feeder.config.slug)?.team;
            if (sent === undefined || !played.field.some((f) => f.team === sent)) {
                count.noSlot();
                continue;
            }
            return { qualified: true, steps, field: played.field.map((f) => (f.team === sent ? team.team : f.team)) };
        }
        return entered ? { qualified: false, steps } : null;
    };

    return { through: (target) => through(target, 0), replay };
};
