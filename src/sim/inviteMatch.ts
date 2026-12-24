import type { InviteOdds, InviteOddsRoster } from "./types.ts";

/** With no event left to simulate, every run is identical and the probabilities are all 0 or 1. */
export const hasSimulatedEvents = (invite: InviteOdds) => invite.events.some((e) => e.included);

/** VRS names often differ from Liquipedia's, so rosters match by player key first and by name only as a fallback. */
export const inviteRostersFor = (invite: InviteOdds, team: string, rosterKeys: ReadonlySet<string>): InviteOddsRoster[] =>
    invite.rosters.filter((r) => rosterKeys.has(r.rosterKey) || r.teamName === team);
