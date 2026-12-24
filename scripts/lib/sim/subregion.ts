import type { VrsList } from "./config.ts";

export type Subregion = "North America" | "South America";

const SOUTH_AMERICA = new Set(["ar", "bo", "br", "cl", "co", "ec", "gy", "pe", "py", "sr", "uy", "ve"]);

/** The half of the Americas most of a lineup's players come from, unknown countries counting as North; null without players. */
export const subregionOfCountries = (countries: Array<string | undefined>): Subregion | null => {
    if (countries.length === 0) return null;
    const south = countries.filter((c) => SOUTH_AMERICA.has((c ?? "").toLowerCase())).length;
    return south * 2 > countries.length ? "South America" : "North America";
};

export const isSubregionList = (list: VrsList): list is Subregion => list === "North America" || list === "South America";
