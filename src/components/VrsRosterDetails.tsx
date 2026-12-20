import { FactorBar } from "./DataTable.tsx";
import { RosterPlayers } from "./RosterPlayers.tsx";
import { DataRow, Inset, Label } from "./ui.tsx";
import type { Roster, RosterFactors } from "../vrs/types.ts";

const FACTOR_LABELS: Record<keyof RosterFactors, string> = {
    bountyOffered: "Bounty Offered",
    bountyCollected: "Bounty Collected",
    opponentNetwork: "Opponent Network",
    lanFactor: "LAN Wins",
};

const signed = (value: number) => (value >= 0 ? `+${value.toFixed(1)}` : value.toFixed(1));

export const VrsRosterDetails = ({ roster }: { roster: Roster }) => (
    <Inset className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4 text-xs font-mono">
        <div className="space-y-1">
            <Label>{roster.teamName}</Label>
            <div className="font-sans text-fg whitespace-normal">
                <RosterPlayers players={roster.players.map((nick) => ({ nick }))} />
            </div>
            <dl className="space-y-0.5 pt-1">
                <DataRow label="Global">#{roster.globalRank ?? "–"}</DataRow>
                <DataRow label={roster.region}>#{roster.regionalRank ?? "–"}</DataRow>
            </dl>
        </div>

        <dl className="space-y-0.5">
            <Label>Points</Label>
            <DataRow label="Starting">{roster.startingValue.toFixed(1)}</DataRow>
            <DataRow label="H2H adj.">{signed(roster.h2hAdjustment)}</DataRow>
            <div className="border-t border-line pt-0.5 font-semibold">
                <DataRow label="Points">{roster.points.toFixed(1)}</DataRow>
            </div>
        </dl>

        <div className="md:col-span-2 space-y-1">
            <Label>Modifier Factors</Label>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2">
                {(Object.keys(FACTOR_LABELS) as Array<keyof RosterFactors>).map((key) => (
                    <div key={key} className="space-y-1">
                        <div className="flex justify-between gap-3">
                            <span className="text-muted">{FACTOR_LABELS[key]}</span>
                            <span className="text-fg">{roster.factors[key].toFixed(3)}</span>
                        </div>
                        <FactorBar val={roster.factors[key]} className="w-full" />
                    </div>
                ))}
            </div>
        </div>
    </Inset>
);
