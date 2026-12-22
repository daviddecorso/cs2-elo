import { textMatches } from "../utils/search.ts";
import type {
    ClutchData,
    ClutchEstimate,
    ClutchKey,
    ClutchStint,
    DuelStatKey,
    Rate,
    TacticsEstimate,
    TacticsData,
    TacticsKey,
    TacticsStint,
    TeamDuelEstimate,
    TeamDuelStint,
    TeamDuelsData,
    TeamStatEstimate,
    TeamStatKey,
    TeamStatStint,
    TeamStatsData,
} from "./types.ts";

export interface StintBase {
    stint_id?: string;
    team_id?: string;
    label: string;
    lp_team: string;
    igl_player?: string | null;
    maps: number;
}

export interface StintColumn<T> {
    key: string;
    header: string;
    tooltip: string;
    rate: (t: T) => Rate | undefined;
    /** Shown below the `lg` breakpoint too. */
    primary: boolean;
}

export interface StintCount<T> {
    header: string;
    value: (t: T) => number | null;
}

export const stintMatches = (t: StintBase, q: string) => {
    const trimmed = q.trim();
    return !trimmed || textMatches(t.lp_team, trimmed) || (t.igl_player != null && textMatches(t.igl_player, trimmed));
};

export const teamEstimateMatches = (team: StintBase, stints: StintBase[], q: string) =>
    !q.trim() || textMatches(team.lp_team, q.trim()) ||
    stints.some((stint) => stint.lp_team === team.lp_team && stintMatches(stint, q));

const DUEL_ORDER: DuelStatKey[] = ["exec", "quality", "q_pos", "q_flash", "q_hp"];
type DuelRow = TeamDuelStint | TeamDuelEstimate;
const DUEL_LABEL: Record<DuelStatKey, string> = {
    exec: "Execution",
    quality: "Quality",
    q_pos: "Positioning",
    q_flash: "Flashes",
    q_hp: "HP",
};
const DUEL_DESCRIPTION: Record<DuelStatKey, string> = {
    exec: "Duels won above what each duel's setup predicts.",
    quality: "How favourable the duels the team takes are, before aim decides them.",
    q_pos: "Duel quality from peeking or holding, and distance.",
    q_flash: "Duel quality from flashes.",
    q_hp: "Duel quality from HP going into the duel.",
};

export const duelCount: StintCount<DuelRow> = { header: "Duels", value: (t) => t.duels ?? t.opening_duels ?? null };

/** Published stats only. */
export const duelColumns = (data: TeamDuelsData): StintColumn<DuelRow>[] =>
    DUEL_ORDER.flatMap((s) => {
        const m = data.stats[s];
        if (!m) return [];
        return [
            {
                key: s,
                header: DUEL_LABEL[s],
                tooltip: DUEL_DESCRIPTION[s],
                rate: (t: DuelRow) => t[s],
                primary: s === "exec" || s === "quality",
            },
        ];
    });

// `tpv` is published but hidden until it's reworked (docs/war.md, Team round stats).
const ROUND_ORDER: TeamStatKey[] = ["rwoe_econ", "ct_def", "t_off", "conv", "rwoe_war"];
type RoundRow = TeamStatStint | TeamStatEstimate;
const ROUND_LABEL: Record<TeamStatKey, string> = {
    rwoe_econ: "RW over econ",
    ct_def: "Adj. CT",
    t_off: "Adj. T",
    tpv: "Time & position",
    conv: "Conversion",
    rwoe_war: "RW over WAR",
};
const ROUND_DESCRIPTION: Record<TeamStatKey, string> = {
    rwoe_econ: "Rounds won above what the map, side and both teams' buys predict.",
    ct_def: "CT rounds won above expectation, adjusted for map, economy and opponent.",
    t_off: "T rounds won above expectation, adjusted for map, economy and opponent.",
    tpv: "Win probability gained between kills and plants.",
    conv: "Rounds won beyond what the round's gun duels predict.",
    rwoe_war: "Rounds won above what the players' individual ratings predict.",
};
const ROUND_PRIMARY: TeamStatKey[] = ["rwoe_econ", "ct_def", "t_off"];

export const roundCount: StintCount<RoundRow> = { header: "Rounds", value: (t) => t.rounds };

/** Published stats only. */
export const roundColumns = (data: TeamStatsData): StintColumn<RoundRow>[] =>
    ROUND_ORDER.flatMap((s) => {
        const m = data.stats[s];
        if (!m) return [];
        return [
            {
                key: s,
                header: ROUND_LABEL[s],
                tooltip: ROUND_DESCRIPTION[s],
                rate: (t: RoundRow) => t[s],
                primary: ROUND_PRIMARY.includes(s),
            },
        ];
    });

const TACTICS_ORDER: TacticsKey[] = ["post_t_off", "post_ct_def", "contact"];
type TacticsRow = TacticsStint | TacticsEstimate;
const TACTICS_LABEL: Record<TacticsKey, string> = {
    post_t_off: "Post-plant T",
    post_ct_def: "Retake CT",
    contact: "Numbers at contact",
};
const TACTICS_DESCRIPTION: Record<TacticsKey, string> = {
    post_t_off: "T rounds won after planting, above what the site, men alive and buys predict.",
    post_ct_def: "CT rounds won after the plant, above what the site, men alive and buys predict.",
    contact: "Extra defenders where the Ts hit on CT side, minus the opponent's extra defenders on T side.",
};

/** Both post-plant columns share the `post` gate in `tactics.json`. */
export const tacticsMetaKey = (s: TacticsKey) => (s === "contact" ? "contact" : "post");

/** Published stats only. */
const CLUTCH_ORDER: ClutchKey[] = ["clutch", "disadv", "adv"];
const CLUTCH_LABEL: Record<ClutchKey, string> = { clutch: "Clutch", disadv: "Behind", adv: "Ahead" };
const CLUTCH_DESCRIPTION: Record<ClutchKey, string> = {
    clutch: "Rounds won from 1vN above what the model expects.",
    disadv: "Rounds won after falling behind in men alive, above what the model expects.",
    adv: "Rounds won after going ahead in men alive, above what the model expects.",
};

/** Published classes only. */
type ClutchRow = ClutchStint | ClutchEstimate;

export const clutchColumns = (data: ClutchData): StintColumn<ClutchRow>[] =>
    CLUTCH_ORDER.flatMap((s) => {
        const m = data.team_stats[s];
        if (!m) return [];
        return [
            {
                key: s,
                header: CLUTCH_LABEL[s],
                tooltip: CLUTCH_DESCRIPTION[s],
                rate: (t: ClutchRow) => t[s],
                primary: true,
            },
        ];
    });

export const tacticsColumns = (data: TacticsData): StintColumn<TacticsRow>[] =>
    TACTICS_ORDER.flatMap((s) => {
        const m = data.stats[tacticsMetaKey(s)];
        if (!m) return [];
        return [
            {
                key: s,
                header: TACTICS_LABEL[s],
                tooltip: TACTICS_DESCRIPTION[s],
                rate: (t: TacticsRow) => t[s],
                primary: true,
            },
        ];
    });
