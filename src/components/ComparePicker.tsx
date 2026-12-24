import { useCallback, useRef, useState, type ReactNode } from "react";
import { useOutsidePress } from "../hooks/useOutsidePress.ts";
import type { CompareKind } from "../utils/compare.ts";
import { entryName } from "../utils/globalSearch.ts";
import { buttonClasses } from "./buttonStyles.ts";
import { SearchMenu } from "./SearchMenu.tsx";
import { TeamLogo } from "./TeamLogo.tsx";

const ComparePicker = ({
    kind,
    selected,
    onPick,
    align,
}: {
    kind: CompareKind;
    selected?: string;
    onPick: (name: string) => void;
    align: "left" | "right";
}) => {
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const close = useCallback(() => setOpen(false), []);
    useOutsidePress(containerRef, open, close);

    return (
        <div ref={containerRef} className="relative min-w-0">
            <button
                type="button"
                onClick={() => setOpen((prev) => !prev)}
                aria-expanded={open}
                className={buttonClasses({ className: "w-full justify-between gap-2 min-w-0" })}
            >
                <span className="flex items-center gap-2 min-w-0">
                    {kind === "team" && selected && <TeamLogo team={selected} size={20} className="shrink-0" />}
                    <span className="truncate">{selected ?? `Pick a ${kind}`}</span>
                </span>
                <span aria-hidden="true">▾</span>
            </button>
            {open && (
                <SearchMenu
                    kinds={[kind]}
                    onSelect={(entry) => onPick(entryName(entry))}
                    onClose={close}
                    className={`absolute top-full mt-1.5 w-72 max-w-[calc(100vw-2rem)] ${align === "right" ? "right-0" : "left-0"}`}
                />
            )}
        </div>
    );
};

export const ComparePickers = ({
    kind,
    selected,
    onChange,
    details,
}: {
    kind: CompareKind;
    selected: readonly [string | undefined, string | undefined];
    onChange: (a: string | null, b: string | null) => void;
    /** Shown under each picker. */
    details: readonly [ReactNode, ReactNode];
}) => {
    const [a, b] = selected;
    return (
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 sm:gap-4">
            <div className="space-y-2 min-w-0">
                <ComparePicker kind={kind} selected={a} onPick={(name) => onChange(name, b ?? null)} align="left" />
                {details[0]}
            </div>
            <button
                type="button"
                onClick={() => onChange(b ?? null, a ?? null)}
                disabled={!a && !b}
                aria-label="Swap sides"
                className={buttonClasses({ variant: "ghost" })}
            >
                ⇄
            </button>
            <div className="space-y-2 min-w-0">
                <ComparePicker kind={kind} selected={b} onPick={(name) => onChange(a ?? null, name)} align="right" />
                {details[1]}
            </div>
        </div>
    );
};
