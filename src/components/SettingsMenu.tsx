import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Label, Segmented } from "./ui.tsx";
import { getThemeChoice, setTheme, type ThemeChoice } from "../utils/theme.ts";

const MENU_WIDTH = 240;

export function SettingsMenu({ placement = "bottom-end" }: { placement?: "bottom-end" | "top-start" }) {
    const [open, setOpen] = useState(false);
    const [themeChoice, setThemeChoice] = useState<ThemeChoice>(getThemeChoice);
    const triggerRef = useRef<HTMLDivElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const [coords, setCoords] = useState<{ top?: number; bottom?: number; left?: number; right?: number } | null>(null);
    const close = useCallback(() => setOpen(false), []);

    useLayoutEffect(() => {
        if (!open) {
            setCoords(null);
            return;
        }
        if (!triggerRef.current) return;
        const updateCoords = () => {
            const rect = triggerRef.current?.getBoundingClientRect();
            if (!rect || (rect.width === 0 && rect.height === 0)) {
                close();
                return;
            }
            if (placement === "top-start") {
                setCoords({
                    bottom: window.innerHeight - rect.top + 8,
                    left: Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)),
                });
            } else {
                setCoords({
                    top: rect.bottom + 8,
                    right: Math.max(8, window.innerWidth - rect.right),
                });
            }
        };
        updateCoords();
        window.addEventListener("resize", updateCoords);
        window.addEventListener("scroll", updateCoords, true);
        return () => {
            window.removeEventListener("resize", updateCoords);
            window.removeEventListener("scroll", updateCoords, true);
        };
    }, [open, placement, close]);

    useEffect(() => {
        if (!open) return;
        const handleMouseDown = (e: MouseEvent) => {
            const target = e.target as Node;
            if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
            close();
        };
        const onKeyDown = (e: KeyboardEvent) => e.key === "Escape" && close();
        document.addEventListener("mousedown", handleMouseDown);
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("mousedown", handleMouseDown);
            document.removeEventListener("keydown", onKeyDown);
        };
    }, [open, close]);

    return (
        <div ref={triggerRef} className="relative">
            <Button
                variant="ghost"
                size="icon"
                onClick={() => setOpen((o) => !o)}
                aria-expanded={open}
                aria-haspopup="true"
                aria-label="Settings"
                title="Settings"
            >
                <svg
                    className={`w-4 h-4 ${open ? "text-accent" : "text-fg"}`}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                >
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
            </Button>
            {open &&
                createPortal(
                    <div
                        ref={menuRef}
                        role="dialog"
                        aria-label="Settings"
                        style={coords ?? { visibility: "hidden" }}
                        className="fixed w-60 bg-surface border border-line rounded-sm shadow-lg p-3 space-y-3 font-mono z-60"
                    >
                        <div className="space-y-1">
                            <Label>Theme</Label>
                            <Segmented
                                options={[
                                    { value: "system", label: "System" },
                                    { value: "light", label: "Light" },
                                    { value: "dark", label: "Dark" },
                                ]}
                                value={themeChoice}
                                onChange={(v) => {
                                    const choice = v as ThemeChoice;
                                    setTheme(choice);
                                    setThemeChoice(choice);
                                }}
                                className="w-full [&>button]:flex-1"
                            />
                        </div>
                    </div>,
                    document.body
                )}
        </div>
    );
}
