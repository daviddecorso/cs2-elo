import { useCallback, useSyncExternalStore } from "react";

const STORAGE_KEY = "cs2-favorites";

const EMPTY: readonly string[] = [];
const listeners = new Set<() => void>();

const readStored = (): readonly string[] => {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
        return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === "string") : EMPTY;
    } catch {
        return EMPTY;
    }
};

// useSyncExternalStore needs a stable snapshot, so the list is only replaced when it changes.
let current = readStored();

const emit = () => listeners.forEach((l) => l());

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

if (typeof window !== "undefined") {
    window.addEventListener("storage", (e) => {
        if (e.key !== STORAGE_KEY && e.key !== null) return;
        current = readStored();
        emit();
    });
}

/** Keyed by the Liquipedia team name used on rankings and team pages. */
export const toggleFavorite = (team: string) => {
    current = current.includes(team) ? current.filter((t) => t !== team) : [...current, team];
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
    } catch {
        // storage unavailable; favorites last for this page only
    }
    emit();
};

export const useFavorites = (): readonly string[] => useSyncExternalStore(subscribe, () => current, () => EMPTY);

export const useIsFavorite = (team: string): boolean => {
    const getSnapshot = useCallback(() => current.includes(team), [team]);
    return useSyncExternalStore(subscribe, getSnapshot, () => false);
};

/** Re-reads storage; tests use it after seeding or clearing localStorage. */
export const reloadFavorites = () => {
    current = readStored();
    emit();
};
