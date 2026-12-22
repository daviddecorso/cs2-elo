import fs from "node:fs";
import path from "node:path";
import { addDays } from "../liquipedia/rawStore.ts";
import type { PastEdition } from "./history.ts";

/** Trip costs and home bases; see `docs/vrs-simulator.md`, "Travel cost". */

const POINTS: Record<string, [number, number]> = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "countryPoints.json"), "utf8"));

/** Prices in USD for one trip of the whole party; only their shape matters to the choice model, whose coefficient absorbs scale. */
export const DEFAULT_TRAVEL = {
    party: 7,
    rooms: 4,
    /** One-way-and-back fare per person: base plus per great-circle km, with a surcharge past `longHaulKm` for connections. */
    fareBase: 100,
    farePerKm: 0.1,
    domesticFare: 150,
    longHaulKm: 9000,
    longHaulSurcharge: 300,
    roomNight: 120,
    perDiem: 50,
    /** Nights beyond the event's days: arrival and departure, plus one for jet lag on long-haul. */
    extraNights: 2,
    /** Nights to acclimatize and practice before playing, on trips past `practiceKm`. */
    practiceNights: 3,
    practiceKm: 4000,
    /** Days a team stays at most, since most are out before a long event's playoffs. */
    maxDays: 10,
};
export type TravelPrices = typeof DEFAULT_TRAVEL;

/** Great-circle km between two ISO2 countries' points; null when either is unknown. */
export const distanceKm = (a: string, b: string): number | null => {
    const p = POINTS[a.toLowerCase()];
    const q = POINTS[b.toLowerCase()];
    if (!p || !q) return null;
    const rad = Math.PI / 180;
    const dLat = (q[0] - p[0]) * rad;
    const dLon = (q[1] - p[1]) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(p[0] * rad) * Math.cos(q[0] * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** USD for the party to attend a LAN in `venue` from `base`; 0 online (`venue` ""), null when either country is unknown. */
export const tripCost = (base: string, venue: string, days: number, prices: TravelPrices = DEFAULT_TRAVEL): number | null => {
    if (!venue) return 0;
    const km = distanceKm(base, venue);
    if (km === null) return null;
    const longHaul = km > prices.longHaulKm;
    const fare = base.toLowerCase() === venue.toLowerCase() ? prices.domesticFare : prices.fareBase + prices.farePerKm * km + (longHaul ? prices.longHaulSurcharge : 0);
    const nights = Math.min(Math.max(1, days), prices.maxDays) + prices.extraNights + (longHaul ? 1 : 0) + (km > prices.practiceKm ? prices.practiceNights : 0);
    return prices.party * fare + nights * (prices.rooms * prices.roomNight + prices.party * prices.perDiem);
};

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

/** Days back that venues count toward a base, their half-life, and the share one country needs to be the base. */
export const BASE_DAYS = 180;
const BASE_HALF_LIFE = 90;
const BASE_SHARE = 0.4;
/** Days back, and the km past which a trip counts as long, for how used a team is to travelling. */
const HABIT_DAYS = 365;
const LONG_TRIP_KM = 4000;
const SHARED_PLAYERS = 3;

interface Trip {
    startDate: string;
    days: number;
    country: string;
    nicks: Set<string>;
}

/** Where each lineup is based and how often it has flown far, from the LANs its players attended. */
export class BaseIndex {
    private tripsByNick = new Map<string, Trip[]>();
    private countries: Map<string, string>;
    private cache = new Map<string, { base: string; travelled: number }>();

    /** `countries` maps a lowercase nick to its ISO2 country, the fallback when no venue dominates. */
    constructor(editions: PastEdition[], countries: Map<string, string>) {
        this.countries = countries;
        for (const e of editions) {
            if (e.kind !== "lan" || !e.country) continue;
            const days = Math.max(1, daysBetween(e.startDate, e.endDate) + 1);
            for (const a of e.attendees) {
                const nicks = new Set((a.players ?? []).map((p) => p.nick.toLowerCase()));
                if (nicks.size === 0) continue;
                const trip = { startDate: e.startDate, days, country: e.country.toLowerCase(), nicks };
                for (const n of nicks) this.tripsByNick.set(n, [...(this.tripsByNick.get(n) ?? []), trip]);
            }
        }
    }

    private tripsOf(nicks: string[], from: string, to: string): Trip[] {
        const lower = nicks.map((n) => n.toLowerCase());
        const seen = new Set<Trip>();
        for (const n of lower) {
            for (const t of this.tripsByNick.get(n) ?? []) {
                if (seen.has(t) || t.startDate < from || t.startDate >= to) continue;
                if (lower.filter((x) => t.nicks.has(x)).length >= SHARED_PLAYERS) seen.add(t);
            }
        }
        return [...seen];
    }

    /** ISO2 base ("" when unknown) and long-trip experience in [0, 1) as of `asOf`. */
    profile(nicks: string[], asOf: string): { base: string; travelled: number } {
        const key = `${asOf}|${nicks.map((n) => n.toLowerCase()).sort().join(",")}`;
        const hit = this.cache.get(key);
        if (hit) return hit;
        const weight = new Map<string, number>();
        let total = 0;
        for (const t of this.tripsOf(nicks, addDays(asOf, -BASE_DAYS), asOf)) {
            const w = t.days * 0.5 ** (daysBetween(t.startDate, asOf) / BASE_HALF_LIFE);
            weight.set(t.country, (weight.get(t.country) ?? 0) + w);
            total += w;
        }
        const top = [...weight].sort((a, b) => b[1] - a[1])[0];
        let base = top && top[1] >= BASE_SHARE * total ? top[0] : "";
        if (!base) {
            const votes = new Map<string, number>();
            for (const n of nicks) {
                const c = this.countries.get(n.toLowerCase());
                if (c) votes.set(c.toLowerCase(), (votes.get(c.toLowerCase()) ?? 0) + 1);
            }
            base = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
        }
        const long = base ? this.tripsOf(nicks, addDays(asOf, -HABIT_DAYS), asOf).filter((t) => (distanceKm(base, t.country) ?? 0) > LONG_TRIP_KM).length : 0;
        const out = { base, travelled: long / (long + 2) };
        this.cache.set(key, out);
        return out;
    }
}
