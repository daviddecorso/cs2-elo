import { beforeEach, describe, expect, it, vi } from "vitest";
import { reloadFavorites, toggleFavorite } from "./favorites.ts";

const KEY = "cs2-favorites";
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
});

const stored = () => JSON.parse(storage.get(KEY) ?? "[]");

describe("favorites", () => {
    beforeEach(() => {
        storage.clear();
        reloadFavorites();
    });

    it("adds, persists and removes a team", () => {
        toggleFavorite("Team Vitality");
        toggleFavorite("FaZe Clan");
        expect(stored()).toEqual(["Team Vitality", "FaZe Clan"]);

        toggleFavorite("Team Vitality");
        expect(stored()).toEqual(["FaZe Clan"]);
    });

    it("ignores malformed stored data", () => {
        storage.set(KEY, JSON.stringify(["MOUZ", 3, null]));
        reloadFavorites();
        toggleFavorite("FaZe Clan");
        expect(stored()).toEqual(["MOUZ", "FaZe Clan"]);

        storage.set(KEY, "{not json");
        reloadFavorites();
        toggleFavorite("MOUZ");
        expect(stored()).toEqual(["MOUZ"]);
    });
});
