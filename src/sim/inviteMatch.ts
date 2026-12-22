import type { InviteOdds, InviteOddsRoster } from "./types.ts";

/** VRS names often differ from Liquipedia's, so rosters match by player key first and by name only as a fallback. */
export const inviteRostersFor = (invite: InviteOdds, team: string, rosterKeys: ReadonlySet<string>): InviteOddsRoster[] =>
    invite.rosters.filter((r) => rosterKeys.has(r.rosterKey) || r.teamName === team);
