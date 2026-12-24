import { lazy, type ComponentType } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppShell } from "./components/AppShell.tsx";

/** Each page ships as its own chunk; `AppShell` holds the Suspense boundary. */
const lazyPage = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
    lazy(async () => ({ default: (await load())[name] }));

const Standings = lazyPage(() => import("./pages/Standings.tsx"), "Standings");
const Rankings = lazyPage(() => import("./pages/Rankings.tsx"), "Rankings");
const Matches = lazyPage(() => import("./pages/Matches.tsx"), "Matches");
const TeamPage = lazyPage(() => import("./pages/TeamPage.tsx"), "TeamPage");
const Model = lazyPage(() => import("./pages/Model.tsx"), "Model");
const Methodology = lazyPage(() => import("./pages/Methodology.tsx"), "Methodology");
const EventList = lazyPage(() => import("./pages/EventOdds.tsx"), "EventList");
const EventOdds = lazyPage(() => import("./pages/EventOdds.tsx"), "EventOdds");
const Major = lazyPage(() => import("./pages/Major.tsx"), "Major");
const MajorHistory = lazyPage(() => import("./pages/MajorHistory.tsx"), "MajorHistory");
const VrsSim = lazyPage(() => import("./pages/VrsSim.tsx"), "VrsSim");
const Players = lazyPage(() => import("./pages/Players.tsx"), "Players");
const PlayerPage = lazyPage(() => import("./pages/PlayerPage.tsx"), "PlayerPage");
const Positions = lazyPage(() => import("./pages/Positions.tsx"), "Positions");
const CompareTeams = lazyPage(() => import("./pages/CompareTeams.tsx"), "CompareTeams");
const ComparePlayers = lazyPage(() => import("./pages/ComparePlayers.tsx"), "ComparePlayers");

const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            staleTime: 1000 * 60 * 10,
            gcTime: 1000 * 60 * 30,
            retry: 1,
        },
    },
});

/** Keeps the query string, so old `/elo?q=…` links still filter. */
const RedirectKeepingQuery = ({ to }: { to: string }) => {
    const { search } = useLocation();
    return <Navigate to={`${to}${search}`} replace />;
};

/** `/major-invites?major=<slug>&…` → `/major/<slug>?…`. */
const MajorInvitesRedirect = () => {
    const { search } = useLocation();
    const params = new URLSearchParams(search);
    const major = params.get("major");
    params.delete("major");
    const query = params.toString();
    return <Navigate to={`/major${major ? `/${major}` : ""}${query ? `?${query}` : ""}`} replace />;
};

export const App = () => {
    return (
        <QueryClientProvider client={queryClient}>
            <BrowserRouter basename="/cs2">
                <Routes>
                    <Route element={<AppShell />}>
                        <Route path="/" element={<Standings />} />
                        <Route path="/vrs" element={<Standings />} />
                        <Route path="/standings" element={<RedirectKeepingQuery to="/vrs" />} />
                        <Route path="/rankings" element={<Rankings />} />
                        <Route path="/elo" element={<RedirectKeepingQuery to="/rankings" />} />
                        <Route path="/matches" element={<Matches />} />
                        <Route path="/teams/:team" element={<TeamPage />} />
                        <Route path="/events" element={<EventList />} />
                        <Route path="/events/:slug" element={<EventOdds />} />
                        <Route path="/major" element={<Major />} />
                        <Route path="/major/history" element={<MajorHistory />} />
                        <Route path="/major/:slug" element={<Major />} />
                        <Route path="/major-invites" element={<MajorInvitesRedirect />} />
                        <Route path="/vrs-sim" element={<VrsSim />} />
                        <Route path="/players" element={<Players />} />
                        <Route path="/players/:player" element={<PlayerPage />} />
                        <Route path="/positions" element={<Positions />} />
                        <Route path="/war" element={<RedirectKeepingQuery to="/players" />} />
                        <Route path="/compare/teams" element={<CompareTeams />} />
                        <Route path="/compare/players" element={<ComparePlayers />} />
                        <Route path="/model" element={<Model />} />
                        <Route path="/methodology" element={<Methodology />} />
                    </Route>
                    <Route path="*" element={<Navigate to="/rankings" replace />} />
                </Routes>
            </BrowserRouter>
        </QueryClientProvider>
    );
};

export default App;
