import { describe, expect, it } from "vitest";
import type { WarPlayer } from "../war/types.ts";
import { buildPlayerIndex, resolvePlayer } from "./players.ts";

const index = buildPlayerIndex([
    { name: "ZywOo", lpPlayer: "ZywOo" },
    { name: "m0NESY", lpPlayer: "M0NESY" },
    { name: "donk", lpPlayer: "Donk_(Russian_player)" },
] as WarPlayer[]);

describe("resolvePlayer", () => {
    it("matches the Liquipedia page before the nick", () => {
        expect(resolvePlayer(index, { nick: "someone", page: "Donk_(Russian_player)" })).toBe("donk");
    });

    it("falls back to a case-insensitive nick match", () => {
        expect(resolvePlayer(index, { nick: "zywoo" })).toBe("ZywOo");
        expect(resolvePlayer(index, { nick: "m0nesy", page: "Unknown" })).toBe("m0NESY");
    });

    it("returns undefined for players without a page", () => {
        expect(resolvePlayer(index, { nick: "unrated" })).toBeUndefined();
    });
});
