import { Link, Outlet, useLocation } from "react-router-dom";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { UpcomingRail } from "./UpcomingRail.tsx";

const NAV_ITEMS = [
    { path: "/rankings", label: "Rankings", alsoActive: ["/teams"] },
    { path: "/matches", label: "Matches" },
    { path: "/", label: "VRS", alsoActive: ["/vrs", "/standings"] },
    { path: "/events", label: "Events" },
    { path: "/major", label: "Major" },
    { path: "/vrs-sim", label: "Season sim" },
    { path: "/players", label: "Players" },
    { path: "/model", label: "Model" },
    { path: "/methodology", label: "Methodology" },
];

const isPathActive = (
    currentPath: string,
    targetPath: string,
    alsoActive: string[] = []
) => {
    if (currentPath === targetPath) return true;
    if (alsoActive.some((p) => currentPath === p || currentPath.startsWith(`${p}/`))) {
        return true;
    }
    if (targetPath === "/") return false;
    return currentPath.startsWith(`${targetPath}/`);
};

const mobileNavLinkClass = (active: boolean) =>
    `h-full inline-flex items-center px-3 text-xs font-mono font-medium border-b-2 whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-[-2px] ${
        active
            ? "border-accent text-fg forced-colors:border-current"
            : "border-transparent text-muted hover:text-fg"
    }`;

const sidebarLinkClass = (active: boolean) =>
    `block rounded-sm px-2.5 py-2 text-xs font-mono transition-colors focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-1 ${
        active
            ? "bg-surface-2 text-fg font-medium forced-colors:border forced-colors:border-current"
            : "text-muted hover:text-fg hover:bg-surface-2/50"
    }`;

const Brand = () => (
    <div className="flex items-center gap-2 sm:gap-2.5">
        <Link
            to="/rankings"
            className="font-mono font-bold text-sm tracking-tight text-fg hover:text-accent transition-colors"
        >
            Davelo
        </Link>
        <span className="rounded-sm border border-line px-1.5 py-0.5 bg-fg text-bg text-[10px] font-mono font-medium uppercase">
            CS2
        </span>
    </div>
);

export const AppShell = () => {
    const { pathname } = useLocation();

    return (
        <div className="min-h-dvh bg-bg text-fg flex flex-col lg:flex-row font-sans">
            <header className="lg:hidden sticky top-0 z-50 bg-surface border-b border-line">
                <div className="max-w-7xl mx-auto px-4 sm:px-6">
                    <div className="flex items-center justify-between h-12">
                        <Brand />
                        <SettingsMenu />
                    </div>
                </div>

                <nav
                    aria-label="Primary"
                    className="h-10 border-t border-line flex px-4 sm:px-6 overflow-x-auto"
                >
                    {NAV_ITEMS.map(({ path, label, alsoActive }) => {
                        const active = isPathActive(pathname, path, alsoActive);
                        return (
                            <Link
                                key={path}
                                to={path}
                                aria-current={active ? "page" : undefined}
                                className={mobileNavLinkClass(active)}
                            >
                                {label}
                            </Link>
                        );
                    })}
                </nav>
            </header>

            <aside className="hidden lg:flex lg:flex-col lg:shrink-0 lg:w-44 xl:w-48 sticky top-0 h-dvh bg-bg px-3 py-6 z-40">
                <div className="shrink-0 px-2.5 mb-5 flex items-center justify-between gap-2">
                    <Brand />
                    <SettingsMenu align="left" />
                </div>

                <nav
                    aria-label="Primary"
                    className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-0.5"
                >
                    {NAV_ITEMS.map(({ path, label, alsoActive }) => {
                        const active = isPathActive(pathname, path, alsoActive);
                        return (
                            <Link
                                key={path}
                                to={path}
                                aria-current={active ? "page" : undefined}
                                className={sidebarLinkClass(active)}
                            >
                                {label}
                            </Link>
                        );
                    })}
                </nav>
            </aside>

            <div className="flex-1 min-w-0 flex flex-col">
                <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 flex-1">
                    <Outlet />
                </main>

                <footer className="border-t border-line py-4 px-4 text-center text-xs font-mono text-muted space-y-1">
                    <div>Davelo / Event data for Regional Standings provided by HLTV.org</div>
                    <div>CS2 Regional Standings model &copy; Valve Corporation</div>
                </footer>
            </div>

            <UpcomingRail />
        </div>
    );
};
