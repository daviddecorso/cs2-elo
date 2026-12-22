import { FactorBar } from "./DataTable.tsx";
import { RosterPlayers } from "./RosterPlayers.tsx";
import { DataRow, Label } from "./ui.tsx";
import type { Roster, RosterFactors } from "../vrs/types.ts";

const FACTOR_LABELS: Record<keyof RosterFactors, string> = {
    bountyOffered: "Bounty Offered",
    bountyCollected: "Bounty Collected",
    opponentNetwork: "Opponent Network",
    lanFactor: "LAN Wins",
};

const signed = (value: number) => (value >= 0 ? `+${value.toFixed(1)}` : value.toFixed(1));

export const VrsRosterDetails = ({ roster }: { roster: Roster }) => (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 text-xs font-mono">
        <div className="space-y-1.5 pb-4 md:pb-5 md:pr-6 lg:pb-0">
            <Label>{roster.teamName}</Label>
            <div className="font-sans text-fg whitespace-normal">
                <RosterPlayers players={roster.players.map((nick) => ({ nick }))} />
            </div>
            <dl className="space-y-1 pt-1">
                <DataRow label="Global">#{roster.globalRank ?? "–"}</DataRow>
                <DataRow label={roster.region}>#{roster.regionalRank ?? "–"}</DataRow>
            </dl>
        </div>

        <div className="space-y-1.5 py-4 border-t border-line md:border-t-0 md:border-l md:pt-0 md:pb-5 md:pl-6 lg:py-0 lg:px-6">
            <Label>Points</Label>
            <dl className="space-y-1">
                <DataRow label="Starting">{roster.startingValue.toFixed(1)}</DataRow>
                <DataRow label="H2H adj.">{signed(roster.h2hAdjustment)}</DataRow>
                <div className="border-t border-line pt-1 font-semibold">
                    <DataRow label="Points">{roster.points.toFixed(1)}</DataRow>
                </div>
            </dl>
        </div>

        <div className="md:col-span-2 space-y-1.5 pt-4 border-t border-line md:pt-5 lg:pt-0 lg:border-t-0 lg:border-l lg:pl-6">
            <Label>Modifier Factors</Label>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2.5">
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
    </div>
);
