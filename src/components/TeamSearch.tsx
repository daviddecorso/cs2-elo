import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useOutsidePress } from "../hooks/useOutsidePress.ts";
import type { SearchEntry } from "../utils/globalSearch.ts";
import { playerPath } from "../utils/players.ts";
import { teamPath } from "../utils/teams.ts";
import { Button } from "./ui.tsx";

const LazySearchMenu = lazy(() => import("./SearchMenu.tsx"));

const LABEL = "Search teams, players, events";

const isTypingTarget = (target: EventTarget | null) =>
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

const SearchIcon = ({ className }: { className: string }) => (
    <svg className={className} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
    </svg>
);

export const TeamSearch = ({
    variant = "icon",
    shortcutEnabled = true,
}: {
    variant?: "icon" | "bar";
    shortcutEnabled?: boolean;
}) => {
    const navigate = useNavigate();
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const close = useCallback(() => setOpen(false), []);
    useOutsidePress(containerRef, open, close);

    useEffect(() => {
        if (!shortcutEnabled) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            const isK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k";
            const isSlash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !isTypingTarget(e.target);
            if (!isK && !isSlash) return;
            e.preventDefault();
            setOpen((prev) => !prev);
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [shortcutEnabled]);

    const onSelect = (entry: SearchEntry) => {
        if (entry.kind === "team") navigate(teamPath(entry.team));
        else if (entry.kind === "player") navigate(playerPath(entry.name));
        else navigate(`/events/${entry.slug}`);
    };

    return (
        <div ref={containerRef} className={variant === "bar" ? "relative w-full" : "sm:relative"}>
            {variant === "bar" ? (
                <button
                    type="button"
                    onClick={() => setOpen((prev) => !prev)}
                    aria-label={LABEL}
                    aria-expanded={open}
                    className="w-full h-8 px-2.5 rounded-sm border border-line bg-surface text-muted text-xs font-mono flex items-center justify-between hover:text-fg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-accent"
                >
                    <span className="flex items-center gap-2 truncate">
                        <SearchIcon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{LABEL}</span>
                    </span>
                    <kbd className="px-1.5 py-0.5 rounded-xs border border-line text-[10px] font-mono text-muted/80 bg-surface-2 leading-none">
                        /
                    </kbd>
                </button>
            ) : (
                <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setOpen((prev) => !prev)}
                    aria-label={LABEL}
                    aria-expanded={open}
                    title={`${LABEL} (⌘K or /)`}
                >
                    <SearchIcon className="w-4 h-4" />
                </Button>
            )}
            {open && (
                <Suspense fallback={null}>
                    <LazySearchMenu
                        onSelect={onSelect}
                        onClose={close}
                        className={
                            variant === "bar"
                                ? "absolute top-full mt-1.5 left-0 right-0 w-full"
                                : "absolute top-full mt-1.5 left-4 right-4 sm:left-auto sm:right-0 sm:w-72"
                        }
                    />
                </Suspense>
            )}
        </div>
    );
};
