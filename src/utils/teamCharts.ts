import type { EloGameLog } from "../elo/types.ts";
import type { SeriesPoint } from "../components/charts/SeriesLineChart.tsx";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `2026-07-24` to `Jul '26`. */
export const monthYear = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} '${date.slice(2, 4)}`;

/** Labels that start a new calendar month, for X-axis ticks. */
export const monthStarts = (labels: string[]) =>
    labels.filter((label, i) => i === 0 || label.slice(0, 7) !== labels[i - 1].slice(0, 7));

/** Labels that start January or July, for multi-year X-axis ticks. */
export const halfYearStarts = (labels: string[]) =>
    monthStarts(labels).filter((label, i) => i === 0 || ["01", "07"].includes(label.slice(5, 7)));

export const weeklyRatingHistory = (log: EloGameLog): SeriesPoint[] =>
    (log.history ?? []).map(([date, elo]) => ({ label: date, elo }));
