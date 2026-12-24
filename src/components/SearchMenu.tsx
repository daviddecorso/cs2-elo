import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { eloRankingsQuery, eventIndexQuery, playerWarQuery, seasonIndexQuery } from "../data/queries.ts";
import { entryName, eventSearchEntries, searchEntries, type SearchEntry, type SearchKind } from "../utils/globalSearch.ts";
import { useFavorites } from "../store/favorites.ts";
import { waaRate } from "../war/players.ts";
import { EventLogo } from "./EventLogo.tsx";
import { TeamLogo } from "./TeamLogo.tsx";
import { TextInput } from "./ui.tsx";

const ALL_KINDS: readonly SearchKind[] = ["team", "player", "event"];

const describeKinds = (kinds: readonly SearchKind[]) =>
    kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} or ${kinds.at(-1)}` : kinds[0];

export interface SearchMenuProps {
    onSelect: (entry: SearchEntry) => void;
    onClose: () => void;
    kinds?: readonly SearchKind[];
    className?: string;
}

/** Mount only while open, so each opening starts with an empty query and data loads on first use. */
export const SearchMenu = ({
    onSelect,
    onClose,
    kinds = ALL_KINDS,
    className = "absolute right-0 top-full mt-1.5 w-72",
}: SearchMenuProps) => {
    const [query, setQuery] = useState("");
    const [selectedIndex, setSelectedIndex] = useState(0);
    const withTeams = kinds.includes("team");
    const withPlayers = kinds.includes("player");
    const withEvents = kinds.includes("event");
    const rankings = useQuery({ ...eloRankingsQuery, enabled: withTeams });
    const war = useQuery({ ...playerWarQuery, enabled: withPlayers });
    const brackets = useQuery({ ...eventIndexQuery, enabled: withEvents });
    const season = useQuery({ ...seasonIndexQuery, enabled: withEvents });

    const entries = useMemo<SearchEntry[]>(() => {
        // A team name can cover several rosters; the first is the highest ranked.
        const teams = new Map<string, SearchEntry>();
        for (const r of withTeams ? (rankings.data?.rosters ?? []) : []) {
            if (!teams.has(r.team)) teams.set(r.team, { kind: "team", team: r.team, rank: r.rank, region: r.region });
        }
        const players = withPlayers ? [...(war.data?.players ?? [])] : [];
        if (!withTeams) players.sort((a, b) => waaRate(b) - waaRate(a));
        const events = withEvents
            ? eventSearchEntries(brackets.data ?? [], season.data, new Date().toISOString().slice(0, 10))
            : [];
        return [...teams.values(), ...players.map((p) => ({ kind: "player" as const, name: p.name, team: p.lpTeam })), ...events];
    }, [withTeams, withPlayers, withEvents, rankings.data, war.data, brackets.data, season.data]);

    const favorites = useFavorites();
    const results = useMemo(() => searchEntries(entries, query, 8, favorites), [entries, query, favorites]);
    const loading = rankings.isLoading || war.isLoading || brackets.isLoading || season.isLoading;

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
                aria-label={`Search for a ${describeKinds(kinds)}`}
                placeholder={`Search ${describeKinds(kinds)}...`}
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
                        {loading ? "Loading…" : query ? `Nothing matches “${query}”` : "Nothing to show"}
                    </div>
                ) : (
                    results.map((entry, idx) => (
                        <button
                            type="button"
                            key={`${entry.kind}-${entry.kind === "event" ? entry.slug : entryName(entry)}`}
                            onClick={() => choose(entry)}
                            onMouseEnter={() => setSelectedIndex(idx)}
                            className={`w-full flex items-center justify-between px-2 py-1.5 text-xs rounded-sm transition-colors text-left cursor-pointer ${
                                idx === selectedIndex ? "bg-surface-2 text-fg" : "text-fg hover:bg-surface-2"
                            }`}
                        >
                            <div className="flex items-center gap-2 min-w-0">
                                {entry.kind === "event" ? (
                                    <EventLogo slug={entry.slug} size={20} reserveSpace className="shrink-0" />
                                ) : entry.team ? (
                                    <TeamLogo team={entry.team} size={20} className="shrink-0" />
                                ) : (
                                    <span className="w-5 h-5 shrink-0" />
                                )}
                                <span className="font-medium truncate">{entryName(entry)}</span>
                                {entry.kind === "team" && favorites.includes(entry.team) && (
                                    <span className="text-heat text-[11px] leading-none" title="Favorite">
                                        ★
                                    </span>
                                )}
                                {entry.kind === "team" && <span className="font-mono text-muted tabular-nums">#{entry.rank}</span>}
                            </div>
                            <span className="font-mono text-muted text-[11px] shrink-0 ml-2">
                                {entry.kind === "team" && (entry.region ?? "")}
                                {entry.kind === "player" && "Player"}
                                {entry.kind === "event" && (entry.past ? "Past event" : "Event")}
                            </span>
                        </button>
                    ))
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
