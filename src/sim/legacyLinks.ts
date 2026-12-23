const KINDS = ["lan", "projected", "all"];

/** Where an old `/vrs-sim` calendar link lives on `/events`, or null for a link that stays on the simulator. */
export const movedToEvents = (params: URLSearchParams): string | null => {
    const view = params.get("view");
    const kind = params.get("kind");
    if (view !== "events" && view !== "calendar" && (view !== null || kind === null)) return null;
    return kind !== null && KINDS.includes(kind) ? `/events?show=${kind}` : "/events";
};
