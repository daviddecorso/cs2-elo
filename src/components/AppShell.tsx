import { Suspense, useEffect, useLayoutEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useLocation } from "react-router-dom";
import { useMediaQuery, WIDE_DESKTOP_QUERY } from "../hooks/useMediaQuery.ts";
import { useScrollToTopOnNavigate } from "../hooks/useScrollToTopOnNavigate.ts";
import { PageErrorBoundary } from "./PageErrorBoundary.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { TeamSearch } from "./TeamSearch.tsx";
import { UpcomingRail } from "./UpcomingRail.tsx";
import { eloMatchesQuery, eloRankingsQuery, playerWarQuery, positionsQuery, seasonIndexQuery } from "../data/queries.ts";
import { standingsQuery } from "../data/standings.ts";
import { DataFreshness, LoadingBar } from "./ui.tsx";

interface NavItem {
    path: string;
    label: string;
    alsoActive?: string[];
}

const NAV_ITEMS: NavItem[] = [
    { path: "/rankings", label: "Rankings", alsoActive: ["/teams", "/compare/teams"] },
    { path: "/matches", label: "Matches" },
    { path: "/", label: "VRS", alsoActive: ["/vrs", "/standings"] },
    { path: "/events", label: "Events" },
    { path: "/major", label: "Major" },
    { path: "/vrs-sim", label: "Season sim" },
    { path: "/players", label: "Players", alsoActive: ["/compare/players"] },
    { path: "/positions", label: "Positions" },
    { path: "/model", label: "Model" },
    { path: "/methodology", label: "Methodology" },
];

const isPathActive = (currentPath: string, { path, alsoActive = [] }: NavItem) => {
    if (currentPath === path) return true;
    if (alsoActive.some((p) => currentPath === p || currentPath.startsWith(`${p}/`))) return true;
    if (path === "/") return false;
    return currentPath.startsWith(`${path}/`);
};

const focusRing = "focus-visible:outline-2 focus-visible:outline-accent";
const externalLinkClass = "hover:text-fg underline underline-offset-2";

const Brand = ({ size }: { size: "sm" | "base" }) => (
    <div className="flex items-center gap-2">
        <Link
            to="/rankings"
            className={`font-mono font-bold ${size === "sm" ? "text-sm leading-none" : "text-base"} tracking-tight text-fg hover:text-accent transition-colors rounded-sm ${focusRing} focus-visible:outline-offset-2`}
        >
            Davelo
        </Link>
        <span className="font-mono text-[9px] font-semibold uppercase tracking-wider text-bg bg-fg rounded-sm px-1 py-px">
            CS2
        </span>
    </div>
);

const ExternalLink = ({ href, children }: { href: string; children: string }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className={externalLinkClass}>
        {children}
    </a>
);

const FreshnessText = ({ date, items }: { date: string; items: Array<{ label: string; value: string }> }) => (
    <span className="text-[11px] font-mono text-muted whitespace-nowrap">
        <DataFreshness date={date} items={items} />
    </span>
);

const VrsFreshness = () => {
    const published = useQuery(standingsQuery("latest")).data;
    const live = useQuery(standingsQuery("live")).data;
    const active = live ?? published;
    if (!active) return null;
    return (
        <FreshnessText
            date={active.generatedAt.slice(0, 10)}
            items={[
                ...(live?.asOf ? [{ label: "Live", value: `matches through ${live.asOf}` }] : []),
                ...(published ? [{ label: "Published", value: `Valve snapshot ${published.snapshotDate}` }] : []),
                { label: "Model", value: `Valve's code at ${active.modelCommit.slice(0, 7)}` },
                ...(live
                    ? [{ label: "Note", value: "Live runs Valve's model on Liquipedia results. It places about 45 of Valve's top 50 within two ranks." }]
                    : []),
            ]}
        />
    );
};

const SeasonSimFreshness = () => {
    const index = useQuery(seasonIndexQuery).data;
    if (!index) return null;
    return (
        <FreshnessText
            date={index.generatedAt.slice(0, 10)}
            items={[
                { label: "Elo and results", value: `as of ${index.asOf}` },
                { label: "Invite snapshot", value: `${index.target.date}${index.target.estimated ? " (estimated)" : ""}` },
                { label: "Simulations", value: index.n.toLocaleString("en-US") },
                { label: "Fields", value: "partly assumed where not yet announced" },
            ]}
        />
    );
};

const MatchesFreshness = () => {
    const data = useQuery(eloMatchesQuery).data;
    if (!data) return null;
    return (
        <FreshnessText
            date={data.generatedAt.slice(0, 10)}
            items={[
                { label: "Results", value: `through ${data.asOf}` },
                ...(data.upcomingFetched ? [{ label: "Upcoming", value: `fetched ${data.upcomingFetched}` }] : []),
            ]}
        />
    );
};

const PlayersFreshness = () => {
    const data = useQuery(playerWarQuery).data;
    if (!data) return null;
    return (
        <FreshnessText
            date={data.generatedAt.slice(0, 10)}
            items={[
                { label: "Window", value: `${data.window.from} to ${data.window.to}` },
                { label: "Sample", value: `${data.window.maps.toLocaleString("en-US")} maps, ${data.window.events.toLocaleString("en-US")} events` },
            ]}
        />
    );
};

const PositionsFreshness = () => {
    const data = useQuery(positionsQuery).data;
    if (!data) return null;
    return (
        <FreshnessText
            date={data.generatedAt.slice(0, 10)}
            items={[
                { label: "Credit", value: data.credit },
                { label: "Source", value: data.source.demos },
            ]}
        />
    );
};

const EloFreshness = () => {
    const data = useQuery(eloRankingsQuery).data;
    if (!data) return null;
    return (
        <FreshnessText
            date={data.generatedAt.slice(0, 10)}
            items={[
                { label: "Elo", value: `matches through ${data.asOf}` },
                { label: "VRS", value: `snapshot ${data.vrsSnapshot}` },
            ]}
        />
    );
};

const matchesPath = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

const SiteFreshness = ({ pathname }: { pathname: string }) => {
    if (pathname === "/" || matchesPath(pathname, "/vrs") || matchesPath(pathname, "/standings")) return <VrsFreshness />;
    if (pathname === "/events" || matchesPath(pathname, "/vrs-sim")) return <SeasonSimFreshness />;
    if (matchesPath(pathname, "/matches")) return <MatchesFreshness />;
    if (matchesPath(pathname, "/players") || matchesPath(pathname, "/compare/players")) return <PlayersFreshness />;
    if (matchesPath(pathname, "/positions")) return <PositionsFreshness />;
    return <EloFreshness />;
};

export const AppShell = () => {
    const { pathname } = useLocation();
    useScrollToTopOnNavigate();
    const isWideDesktop = useMediaQuery(WIDE_DESKTOP_QUERY);

    const activeNavRef = useRef<HTMLAnchorElement>(null);
    useEffect(() => {
        activeNavRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }, [pathname]);

    const headerRef = useRef<HTMLElement>(null);
    useLayoutEffect(() => {
        const header = headerRef.current;
        if (!header) return;
        const root = document.documentElement;
        const observer = new ResizeObserver(() => {
            root.style.setProperty("--app-header-h", `${header.offsetHeight}px`);
        });
        observer.observe(header);
        return () => {
            observer.disconnect();
            root.style.removeProperty("--app-header-h");
        };
    }, []);

    return (
        <div className="min-h-screen bg-bg text-fg flex flex-col font-sans 2xl:grid 2xl:grid-cols-[minmax(12.5rem,1fr)_minmax(0,80rem)_minmax(16.5rem,1fr)]">
            <header ref={headerRef} className="2xl:hidden sticky top-0 z-50 bg-surface border-b border-line">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="flex items-center justify-between h-12 xl:grid xl:grid-cols-[1fr_auto_1fr]">
                        <Brand size="sm" />

                        <nav aria-label="Primary" className="hidden xl:flex h-12 items-center">
                            {NAV_ITEMS.map((item) => {
                                const active = isPathActive(pathname, item);
                                return (
                                    <Link
                                        key={item.path}
                                        to={item.path}
                                        aria-current={active ? "page" : undefined}
                                        className={`h-12 inline-flex items-center px-2.5 text-xs font-mono font-medium border-b-2 transition-colors ${focusRing} focus-visible:outline-offset-[-2px] ${
                                            active
                                                ? "border-accent text-fg forced-colors:border-current"
                                                : "border-transparent text-muted hover:text-fg"
                                        }`}
                                    >
                                        {item.label}
                                    </Link>
                                );
                            })}
                        </nav>

                        <div className="flex items-center justify-end gap-0.5 sm:gap-2">
                            <TeamSearch shortcutEnabled={!isWideDesktop} />
                            <SettingsMenu />
                        </div>
                    </div>
                </div>

                <nav
                    aria-label="Primary"
                    className="xl:hidden border-t border-line flex px-4 sm:px-6 lg:px-8 overflow-x-auto [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] [-webkit-mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)]"
                >
                    {NAV_ITEMS.map((item) => {
                        const active = isPathActive(pathname, item);
                        return (
                            <Link
                                key={item.path}
                                ref={active ? activeNavRef : undefined}
                                to={item.path}
                                aria-current={active ? "page" : undefined}
                                className={`h-10 inline-flex items-center px-3 text-xs font-mono font-medium border-b-2 whitespace-nowrap transition-colors ${focusRing} focus-visible:outline-offset-[-2px] ${
                                    active
                                        ? "border-accent text-fg forced-colors:border-current"
                                        : "border-transparent text-muted hover:text-fg"
                                }`}
                            >
                                {item.label}
                            </Link>
                        );
                    })}
                </nav>
            </header>

            <aside
                aria-label="Sidebar navigation"
                className="hidden 2xl:flex flex-col justify-between sticky top-0 h-dvh w-52 min-[1720px]:w-56 justify-self-start pl-6 pr-4 py-5 overflow-y-auto overscroll-contain select-none z-50 bg-bg"
            >
                <div className="space-y-4">
                    <Brand size="base" />
                    <nav aria-label="Primary" className="flex flex-col space-y-0.5">
                        {NAV_ITEMS.map((item) => {
                            const active = isPathActive(pathname, item);
                            return (
                                <Link
                                    key={item.path}
                                    to={item.path}
                                    aria-current={active ? "page" : undefined}
                                    className={`flex items-center px-2.5 h-8 rounded-sm text-xs font-mono font-medium transition-colors ${focusRing} focus-visible:outline-offset-1 ${
                                        active
                                            ? "bg-surface-2 text-fg font-semibold forced-colors:border forced-colors:border-current"
                                            : "text-muted hover:text-fg hover:bg-surface-2/60"
                                    }`}
                                >
                                    {item.label}
                                </Link>
                            );
                        })}
                    </nav>
                </div>

                <div className="mt-auto pt-4 border-t border-line/60 flex items-center justify-between">
                    <SiteFreshness pathname={pathname} />
                    <SettingsMenu placement="top-start" />
                </div>
            </aside>

            <div className="min-w-0 flex flex-col flex-1 2xl:min-h-dvh">
                <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 flex-1 min-h-[calc(100dvh-var(--app-header-h,5.5rem)-3rem)]">
                    <PageErrorBoundary key={pathname}>
                        <Suspense fallback={<LoadingBar />}>
                            <Outlet />
                        </Suspense>
                    </PageErrorBoundary>
                </main>

                <footer className="border-t border-line py-4 px-4 text-center text-xs font-mono text-muted">
                    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
                        <span className="contents 2xl:hidden">
                            <SiteFreshness pathname={pathname} />
                            <span aria-hidden="true">•</span>
                        </span>
                        <span>Davelo</span>
                        <span aria-hidden="true">•</span>
                        <Link to="/methodology" className={externalLinkClass}>
                            Methodology
                        </Link>
                        <span aria-hidden="true">•</span>
                        <span>
                            Match data from <ExternalLink href="https://liquipedia.net/counterstrike/">Liquipedia</ExternalLink> (
                            <ExternalLink href="https://creativecommons.org/licenses/by-sa/3.0/">CC-BY-SA</ExternalLink>)
                        </span>
                        <span aria-hidden="true">•</span>
                        <span>Event data for Regional Standings provided by HLTV.org</span>
                        <span aria-hidden="true">•</span>
                        <span>CS2 Regional Standings model &copy; Valve Corporation</span>
                    </div>
                </footer>
            </div>

            {isWideDesktop && (
                <aside
                    aria-label="Search and matches"
                    className="hidden 2xl:flex flex-col gap-4 sticky top-0 h-dvh w-68 min-[1800px]:w-72 justify-self-end pl-3 pr-6 py-5 overflow-y-auto overscroll-contain z-50 bg-bg"
                >
                    <TeamSearch variant="bar" />
                    <UpcomingRail />
                </aside>
            )}
        </div>
    );
};
