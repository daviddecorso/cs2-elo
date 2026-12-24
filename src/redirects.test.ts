import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf-8");

const rewrites = read("site/_redirects")
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([, to, status]) => to === "/cs2/" && status === "200")
    .map(([from]) => from);

const isRewritten = (url: string) =>
    rewrites.some((from) => (from.endsWith("/*") ? url.startsWith(from.slice(0, -1)) : url === from));

const routes = [...read("src/App.tsx").matchAll(/<Route path="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((route) => route !== "/" && route !== "*");

describe("site/_redirects", () => {
    it("serves the app for a direct visit to every route", () => {
        expect(routes.length).toBeGreaterThan(10);
        const missing = routes.filter((route) => !isRewritten(`/cs2${route.replace(/:\w+/g, "x")}`));
        expect(missing).toEqual([]);
    });

    it("leaves published data and assets alone", () => {
        expect(isRewritten("/cs2/data/elo/latest.json")).toBe(false);
        expect(isRewritten("/cs2/assets/index.js")).toBe(false);
    });
});
