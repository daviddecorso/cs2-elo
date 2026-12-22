import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { eloRankingsQuery, playerWarQuery } from "../data/queries.ts";
import { searchEntries, type SearchEntry } from "../utils/globalSearch.ts";
import { useFavorites } from "../store/favorites.ts";
import { TeamLogo } from "./TeamLogo.tsx";
import { TextInput } from "./ui.tsx";

export interface SearchMenuProps {
    onSelect: (entry: SearchEntry) => void;
    onClose: () => void;
    className?: string;
}

/** Mount only while open, so each opening starts with an empty query and data loads on first use. */
export const SearchMenu = ({ onSelect, onClose, className = "absolute right-0 top-full mt-1.5 w-72" }: SearchMenuProps) => {
    const [query, setQuery] = useState("");
    const [selectedIndex, setSelectedIndex] = useState(0);
    const { data: rankings } = useQuery(eloRankingsQuery);
    const { data: war } = useQuery(playerWarQuery);

    const entries = useMemo<SearchEntry[]>(
        () => [
            ...(rankings?.rosters ?? []).map((r) => ({
                kind: "team" as const,
                team: r.team,
                rank: r.rank,
                region: r.region,
            })),
            ...(war?.players ?? []).map((p) => ({ kind: "player" as const, name: p.name, team: p.lpTeam })),
        ],
        [rankings, war]
    );

    const favorites = useFavorites();
    const results = useMemo(() => searchEntries(entries, query, 8, favorites), [entries, query, favorites]);

    const choose = (entry: SearchEntry) => {
        onSelect(entry);
        onClose();
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            setSelectedIndex((i) => (results.length > 0 ? (i + 1) % results.length : 0));
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setSelectedIndex((i) => (results.length > 0 ? (i - 1 + results.length) % results.length : 0));
        } else if (e.key === "Enter") {
            e.preventDefault();
            const selected = results[selectedIndex];
            if (selected) choose(selected);
        } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
        }
    };

    return (
        <div
            className={`z-60 bg-surface border border-line rounded-sm shadow-md p-2 flex flex-col gap-2 ${className}`}
            onKeyDown={handleKeyDown}
        >
            <TextInput
                autoFocus
                aria-label="Search teams and players"
                placeholder="Search team or player..."
                value={query}
                onChange={(e) => {
                    setQuery(e.target.value);
                    setSelectedIndex(0);
                }}
                className="w-full"
            />

            <div className="flex flex-col gap-0.5 max-h-72 overflow-y-auto">
                {results.length === 0 ? (
                    <div className="px-2 py-4 text-center text-xs font-mono text-muted">
                        {!rankings ? "Loading…" : query ? `Nothing matches “${query}”` : "No teams found"}
                    </div>
                ) : (
                    results.map((entry, idx) => {
                        const rowClass = `w-full flex items-center justify-between px-2 py-1.5 text-xs rounded-sm transition-colors text-left cursor-pointer ${
                            idx === selectedIndex ? "bg-surface-2 text-fg" : "text-fg hover:bg-surface-2"
                        }`;
                        const isTeam = entry.kind === "team";
                        const logoTeam = entry.team;
                        return (
                            <button
                                type="button"
                                key={isTeam ? `team-${entry.team}` : `player-${entry.name}`}
                                onClick={() => choose(entry)}
                                onMouseEnter={() => setSelectedIndex(idx)}
                                className={rowClass}
                            >
                                <div className="flex items-center gap-2 min-w-0">
                                    {logoTeam ? (
                                        <TeamLogo team={logoTeam} size={20} className="shrink-0" />
                                    ) : (
                                        <span className="w-5 h-5 shrink-0" />
                                    )}
                                    <span className="font-medium truncate">{isTeam ? entry.team : entry.name}</span>
                                    {isTeam && favorites.includes(entry.team) && (
                                        <span className="text-heat text-[11px] leading-none" title="Favorite">
                                            ★
                                        </span>
                                    )}
                                    {isTeam && <span className="font-mono text-muted tabular-nums">#{entry.rank}</span>}
                                </div>
                                <span className="font-mono text-muted text-[11px] shrink-0 ml-2">
                                    {isTeam ? (entry.region ?? "") : "Player"}
                                </span>
                            </button>
                        );
                    })
                )}
            </div>
            <div className="pt-1.5 border-t border-line flex items-center justify-between text-[10px] font-mono text-muted px-1 select-none">
                <span>↑↓ navigate</span>
                <span>↵ select</span>
                <span>esc close</span>
            </div>
        </div>
    );
};

export default SearchMenu;
