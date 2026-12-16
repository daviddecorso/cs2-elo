import type { CreditVersion, PlayerWarData, WarPlayer } from "./types.ts";

/** The credit behind WAA. `players.json` carries the other versions as diagnostics only. */
export const WAA_CREDIT: CreditVersion = "wpa_opp";

export const signed = (n: number, digits = 2) => (n > 0 ? `+${n.toFixed(digits)}` : n.toFixed(digits));

export const waaRate = ({ metrics }: WarPlayer) => metrics[WAA_CREDIT].per100Shrunk;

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
