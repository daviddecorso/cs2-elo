import type { CreditVersion, PlayerWarData, WarPlayer } from "./types.ts";

/** The credit behind WAA. `players.json` carries the other versions as diagnostics only. */
export const WAA_CREDIT: CreditVersion = "wpa_opp";

export const signed = (n: number, digits = 2) => (n > 0 ? `+${n.toFixed(digits)}` : n.toFixed(digits));

export const waaRate = ({ metrics }: WarPlayer) => metrics[WAA_CREDIT].per100Shrunk;

export const pct = (n: number | null) => (n === null ? "–" : `${Math.round(n * 100)}%`);

/** Matches a URL segment against the name, then the name in any case, then the steamid. */
export const findPlayer = (players: WarPlayer[], param: string) =>
    players.find((p) => p.name === param) ??
    players.find((p) => p.name.toLowerCase() === param.toLowerCase()) ??
    players.find((p) => p.steamid === param);

/** 1 is the highest value; items without one aren't counted. */
export const rankIn = <T>(items: T[], target: T | undefined, getValue: (item: T) => number | null) => {
    if (!target || getValue(target) === null) return undefined;
    const scored = items
        .flatMap((item) => {
            const value = getValue(item);
            return value !== null ? [{ item, value }] : [];
        })
        .sort((a, b) => b.value - a.value);
    const index = scored.findIndex((entry) => entry.item === target);
    return index >= 0 ? { rank: index + 1, of: scored.length } : undefined;
};

const SIGNED_STYLE = new Set(["firepower", "openingWin", "clutch"]);

export const styleValue = (key: string, v: number) => {
    const digits = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
    return SIGNED_STYLE.has(key) ? signed(v, digits) : v.toFixed(digits);
};

export type RankedPlayer = { player: WarPlayer; rate: number; rank: number };

/** Ranks by shrunk rate, separately for IGLs and everyone else. */
export const rankPlayers = ({ players }: Pick<PlayerWarData, "players">) => {
    const sorted = players.map((player) => ({ player, rate: waaRate(player) })).sort((a, b) => b.rate - a.rate);
    const ranked = (isIgl: boolean) =>
        sorted.filter(({ player }) => player.isIgl === isIgl).map((row, idx): RankedPlayer => ({ ...row, rank: idx + 1 }));
    return {
        nonIgls: ranked(false),
        igls: ranked(true),
    };
};
