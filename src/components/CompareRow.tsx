import type { ReactNode } from "react";
import { Tooltip } from "./ui.tsx";

export const CompareRows = ({ children }: { children: ReactNode }) => <dl className="divide-y divide-line/60">{children}</dl>;

export const CompareRow = ({
    label,
    hint,
    left,
    right,
    better = null,
}: {
    label: ReactNode;
    hint?: string;
    left: ReactNode;
    right: ReactNode;
    /** Index of the side to emphasise. */
    better?: 0 | 1 | null;
}) => {
    const tone = (side: 0 | 1) => (better === null ? "text-fg" : better === side ? "text-fg font-bold" : "text-muted");
    return (
        <div className="grid grid-cols-[minmax(0,1fr)_7rem_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_12rem_minmax(0,1fr)] items-center gap-2 sm:gap-4 py-2 text-xs">
            <dt className="col-start-2 row-start-1 text-center text-muted">{hint ? <Tooltip content={hint}>{label}</Tooltip> : label}</dt>
            <dd className={`col-start-1 row-start-1 min-w-0 text-right font-mono tabular-nums ${tone(0)}`}>{left}</dd>
            <dd className={`col-start-3 row-start-1 min-w-0 font-mono tabular-nums ${tone(1)}`}>{right}</dd>
        </div>
    );
};
