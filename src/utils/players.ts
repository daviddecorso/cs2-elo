import type { WarPlayer } from "../war/types.ts";

/** Player pages are keyed by the in-game name from the demos, which is unique across published players. */
export const playerPath = (name: string) => `/players/${encodeURIComponent(name)}`;

export interface RosterPlayer {
    nick: string;
    /** Liquipedia player page, when known; matched before the nick. */
    page?: string;
}

export const buildPlayerIndex = (players: readonly WarPlayer[]): Map<string, string> => {
    const index = new Map<string, string>();
    for (const p of players) index.set(p.name.toLowerCase(), p.name);
    for (const p of players) if (p.lpPlayer) index.set(`page:${p.lpPlayer.toLowerCase()}`, p.name);
    return index;
};

export const resolvePlayer = (index: Map<string, string>, { nick, page }: RosterPlayer): string | undefined =>
    (page ? index.get(`page:${page.toLowerCase()}`) : undefined) ?? index.get(nick.toLowerCase());
