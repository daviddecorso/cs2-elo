import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { usePageTitle } from "../hooks/usePageTitle.ts";
import { slugify, useScrollToHash } from "../hooks/useScrollToHash.ts";
import { LiquipediaCredit } from "../components/LiquipediaCredit.tsx";

type Example = { tone: "up" | "down" | "flat"; text: string };

const EXAMPLES: Example[] = [
    { tone: "up", text: "Beating a top-5 team as a big underdog" },
    { tone: "up", text: "Winning 13-4 moves more than winning 13-11" },
    { tone: "flat", text: "Beating a far weaker team barely moves anything" },
    { tone: "down", text: "Dropping a map as a 90% favorite" },
    { tone: "down", text: "Winning mostly on lucky duels (maps with demos)" },
];

const VALUED = [
    "Who you played",
    "Who won the map, scaled by round margin",
    "How the duels went, to strip out luck (maps with demos)",
    "Event tier: lower tiers count for less",
    "The five players, not the logo",
    "Each team's better and worse maps",
];

const NOT_VALUED = [
    "Prize money or prize pools",
    "LAN over online: a map counts the same, since testing found no fixed LAN effect",
    "Finals and elimination games: no big-match bonus",
    "Trophies and placements, only the maps played",
    "Home crowd: tested, no advantage",
    "Head-to-head history: tested, it didn't improve forecasts",
    "Momentum: a burst of results at one event counts for less",
    "Organization name or reputation",
    "VRS and HLTV rankings",
    "Forfeits and unplayed maps",
];

const toneClass: Record<Example["tone"], string> = {
    up: "text-up",
    down: "text-down",
    flat: "text-muted",
};

const toneSymbol: Record<Example["tone"], string> = {
    up: "[+]",
    down: "[-]",
    flat: "[=]",
};

const REVISED_ON = "12-23-2026";

const Section = ({
    id,
    title,
    children,
}: {
    id?: string;
    title: string;
    children: ReactNode;
}) => {
    const sectionId = id ?? slugify(title);
    return (
        <section id={sectionId} className="space-y-3 scroll-mt-20">
            <h2 className="flex items-baseline gap-3 font-bold uppercase tracking-wider">
                <a href={`#${sectionId}`} className="group hover:underline underline-offset-2">
                    {title}
                    <span
                        className="ml-2 text-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                        aria-hidden
                    >
                        #
                    </span>
                </a>
                <span className="flex-1 border-b border-dotted border-muted/60" />
            </h2>
            <div className="space-y-3">{children}</div>
        </section>
    );
};

const WhyItMatters = ({ children }: { children: ReactNode }) => (
    <div className="border-l-2 border-accent pl-3">
        <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Why it matters</div>
        <p>{children}</p>
    </div>
);

const TractorStrip = ({ side }: { side: "left" | "right" }) => (
    <div
        aria-hidden
        className={`tractor-feed hidden sm:block w-8 shrink-0 border-dashed border-line ${
            side === "left" ? "border-r" : "border-l"
        }`}
    />
);

const TOC = [
    { title: "Elo", id: "elo" },
    { title: "What counts", id: "what-counts" },
    { title: "Rosters & forecasts", id: "rosters-and-forecasts" },
    { title: "Simulators", id: "simulators" },
    { title: "Player WAA", id: "player-war" },
    { title: "Is it any good?", id: "accuracy" },
];

export const Methodology = () => {
    usePageTitle("Methodology");
    useScrollToHash();

    return (
        <div className="py-2">
            <article className="mx-auto flex max-w-3xl bg-paper border border-line shadow-[0_1px_2px_rgba(0,0,0,0.06),0_8px_24px_-8px_rgba(0,0,0,0.12)] font-mono text-[13px] leading-relaxed text-fg">
                <TractorStrip side="left" />
                <div className="flex-1 min-w-0 px-5 py-8 sm:px-12 sm:py-12 space-y-8">
                    <header className="space-y-3">
                        <div className="flex flex-wrap justify-between gap-x-6 text-[11px] uppercase tracking-wider text-muted">
                            <span>Davelo CS2 Rating System v1.0</span>
                            <span>Revised {REVISED_ON}</span>
                        </div>
                        <div className="border-t-[3px] border-double border-fg" />
                        <h1 className="text-lg font-bold uppercase tracking-[0.2em]">
                            Methodology
                        </h1>
                        <div className="border-t-[3px] border-double border-fg" />
                    </header>

                    <nav
                        aria-label="Table of contents"
                        className="p-3 border border-dashed border-line bg-surface/50 text-xs"
                    >
                        <div className="font-bold uppercase tracking-wider mb-2 text-muted">
                            Table of Contents
                        </div>
                        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
                            {TOC.map(({ id, title }) => (
                                <li key={id}>
                                    <a href={`#${id}`} className="text-accent hover:underline">
                                        {title}
                                    </a>
                                </li>
                            ))}
                        </ul>
                    </nav>

                    <Section title="Elo">
                        <WhyItMatters>
                            &ldquo;But who have they beaten?&rdquo; &ldquo;Was that on LAN?&rdquo; Elo puts the answer
                            in one number. Every map is judged against the opponent, so you don&apos;t need a separate
                            &ldquo;vs top 20&rdquo; record. We tested treating LAN and online differently and it
                            didn&apos;t predict better, so you don&apos;t need an &ldquo;on LAN&rdquo; record either.
                        </WhyItMatters>
                        <p>
                            Before each map, the two ratings give a win probability. Afterwards one rating goes up and
                            the other down, by more the bigger the surprise and the round margin.
                        </p>
                        <ul className="space-y-1.5">
                            {EXAMPLES.map((e) => (
                                <li key={e.text} className="flex gap-3">
                                    <span className={`shrink-0 font-bold ${toneClass[e.tone]}`} aria-hidden>
                                        {toneSymbol[e.tone]}
                                    </span>
                                    <span>{e.text}</span>
                                </li>
                            ))}
                        </ul>
                    </Section>

                    <div id="what-counts" className="grid grid-cols-1 md:grid-cols-2 gap-8 scroll-mt-20">
                        <Section title="What we value">
                            <ul className="space-y-1.5">
                                {VALUED.map((v) => (
                                    <li key={v} className="flex gap-3">
                                        <span className="shrink-0 text-muted" aria-hidden>
                                            +
                                        </span>
                                        <span>{v}</span>
                                    </li>
                                ))}
                            </ul>
                        </Section>
                        <Section title="What we don't">
                            <ul className="space-y-1.5">
                                {NOT_VALUED.map((v) => (
                                    <li key={v} className="flex gap-3">
                                        <span className="shrink-0 text-muted" aria-hidden>
                                            -
                                        </span>
                                        <span>{v}</span>
                                    </li>
                                ))}
                            </ul>
                        </Section>
                    </div>

                    <Section title="Rosters & forecasts">
                        <p>
                            A rating stays with a lineup while three of its five core players remain, whatever the org.
                            A new lineup starts from its players&apos; previous ratings.
                        </p>
                        <p>
                            Match odds blend that team rating with the average of five individual player ratings, then
                            turn map odds into Bo1, Bo3 or Bo5 odds. Series odds are pulled slightly toward even,
                            because maps in one match aren&apos;t independent. Projected scores like 13–9 are averages,
                            not the most likely exact score.
                        </p>
                        <p>
                            Regions rarely play each other. Oceanian teams were consistently overrated as a result, so
                            they take a fixed penalty against everyone else.
                        </p>
                    </Section>

                    <Section id="simulators" title="Simulators">
                        <WhyItMatters>
                            Rankings say where a team stands today. Simulating what&apos;s left shows where it&apos;s
                            likely to end up, and which events are worth attending for a Major invite.
                        </WhyItMatters>
                        <p>
                            Event and Major odds come from playing each bracket thousands of times with Elo odds,
                            letting ratings drift more the further off the event is.
                        </p>
                        <p id="season-sim" className="scroll-mt-20">
                            The season simulator plays upcoming events and qualifiers in date order and reruns
                            Valve&apos;s Regional Standings at each publication date. Invites, declines and schedule
                            clashes follow how teams behaved in past editions. Events that aren&apos;t listed yet are
                            estimated, except on the Major invite odds page.
                        </p>
                    </Section>

                    <Section id="player-war" title="Player WAA">
                        <WhyItMatters>
                            The aim is a number closer to a player&apos;s true value. Box-score ratings count what a
                            player did. Wins Above Average (WAA) asks how much each action changed their team&apos;s
                            chance of winning the round. It only uses tier-1 LAN demos and accounts for opponent
                            strength, so &ldquo;on LAN&rdquo; and &ldquo;vs good teams&rdquo; are already in it.
                        </WhyItMatters>
                        <p>
                            Kills, damage, flash assists, traded deaths, plants and defuses are credited by their change
                            in round win probability. Players are compared with others in the same role on the same map
                            and side, and in-game leaders are centered on the average IGL. Your own team is treated as
                            average, so favorites still earn credit for expected wins.
                        </p>
                        <p>
                            The headline is WAA per 100 rounds, pulled toward average when there are few rounds. It
                            splits into context (what the role earns given both teams&apos; buys), usage (what the
                            player&apos;s own equipment adds) and conversion (what they did beyond that). &ldquo;vs
                            HLTV&rdquo; compares standardized WAA with standardized HLTV Rating 3.0.
                        </p>
                        <p>
                            Limits: it describes value and doesn&apos;t forecast better than box scores. Players on
                            strong teams still tend to rate higher, and bomb plant blame is split evenly among living
                            CTs.
                        </p>
                    </Section>

                    <Section id="accuracy" title="Is it any good?">
                        <p>
                            On matches it wasn&apos;t tuned on, Elo&apos;s forecasts beat ones based on Valve&apos;s
                            standings, and on tier-1 LANs, ones based on HLTV&apos;s ranking. See{" "}
                            <Link to="/model" className="underline underline-offset-2 hover:text-accent font-semibold">
                                Model performance
                            </Link>
                            .
                        </p>
                    </Section>

                    <footer className="pt-6 border-t border-line text-xs text-muted">
                        <LiquipediaCredit what="Match records, tournament tiers, and roster history" />
                    </footer>
                </div>
                <TractorStrip side="right" />
            </article>
        </div>
    );
};
