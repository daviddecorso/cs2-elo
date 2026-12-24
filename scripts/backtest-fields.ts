import path from "node:path";
import type { Region, Roster } from "../src/vrs/types.ts";
import { ACTIVITY_PRIOR_DAYS, ACTIVITY_WINDOW_DAYS, fitActivity, type ActivityTeam, type Rates } from "./lib/sim/activity.ts";
import { BAND_LABELS, BANDS, bandOf, fitFieldModel } from "./lib/sim/fieldModel.ts";
import { CATEGORIES, HISTORY_FROM, loadHistory, nickCountries, readHistoryRows } from "./lib/sim/history.ts";
import { AFFINITY_FEATURES, AffinityIndex, affinityLogLikelihood, affinitySamples, fitAffinity, type AffinityFeature } from "./lib/sim/affinity.ts";
import { DEFAULT_TREND, RATE_DAYS, unannouncedCell, unannouncedEvents } from "./lib/sim/unannounced.ts";
import { clubPartOf, locationOf, parseVrsLabel, qualifierTargets, rankedRules, roleOf } from "./lib/sim/catalog.ts";
import { qualifierLinks, type LinkEnd } from "./lib/sim/qualifierLinks.ts";
import { readJson } from "./lib/sim/inputs.ts";
import { backtestProjections } from "./lib/sim/series.ts";
import { addDays } from "./lib/liquipedia/rawStore.ts";
import { liveEngine } from "./lib/elo/adjustments.ts";
import { loadFeed } from "./lib/elo/history.ts";
import { DEFAULT_PARAMS } from "./lib/elo/params.ts";
import { shiftedAcceptance } from "./lib/sim/attendance.ts";
import { acceptanceLogLikelihood, acceptanceShift, ALL_FEATURES, CHOICE_FEATURES, CHOICE_USE, choiceLogLikelihood, EloTimeline, fitAcceptance, fitChoice, fitTripWeight, HABIT_ONLY, PICK_GAIN, pickSamples, valueSamples } from "./lib/sim/value.ts";
import { BaseIndex } from "./lib/sim/travel.ts";

/** Leave-future-out gate for the season simulation's field and activity models; see `docs/vrs-simulator.md`, "Field and activity models". */

const VALVE_ROOT = path.resolve("vendor/counter-strike_regional_standings");
const TEST_FROM = "2026-01-01";
const MIN_ATTENDEES = 4;
/** Probability floor that keeps the best-remaining rule's log loss finite for bands its top-N never reaches. */
const RULE_FLOOR = 0.01;
const WINDOW_DAYS = 180;
const TOLERANCE = 0.15;
const PROJECTION_WINDOW = 60;

const started = Date.now();
const { editions, lists, lastDay, countryRegion } = loadHistory(VALVE_ROOT);
console.log(`${editions.length} ranked editions ${editions[0]?.startDate} … ${lastDay}, loaded in ${((Date.now() - started) / 1000).toFixed(1)} s.`);

const months = [...new Set(editions.filter((e) => e.startDate >= TEST_FROM).map((e) => e.startDate.slice(0, 7)))].sort();
const listByDate = new Map(lists.map((l) => [l.date, l.rosters]));
const regional = (region: Region | null) => (r: Roster) => !region || r.region === region;

// --- Fields: log loss of attendee bands

const loss = { model: 0, fallback: 0, uniform: 0, rule: 0, n: 0, events: 0 };
const byCategory = new Map<string, typeof loss>();
for (const month of months) {
    const model = fitFieldModel(editions, lists, { asOf: `${month}-01` });
    for (const e of editions.filter((x) => x.startDate.startsWith(month) && x.attendees.length >= MIN_ATTENDEES && x.listDate)) {
        const ev = { page: e.page, name: e.name, category: e.category, region: e.region, prizePool: e.prizePool, publisherTier: e.publisherTier, startDate: e.startDate };
        const withSeries = model.forEvent(ev, e.teams);
        const fallback = model.forEvent(ev, e.teams, { series: false });
        const pool = listByDate.get(e.listDate!)!.filter(regional(withSeries.region)).filter((r) => r.globalRank !== null);
        const poolBands = new Array<number>(BANDS).fill(0);
        for (const r of pool) poolBands[bandOf(r.globalRank)]++;
        // Off-list attendees outnumber the list's tail; give the last band at least as many teams as the attendees it took.
        poolBands[BANDS - 1] += e.attendees.filter((a) => a.globalRank === null).length;
        const poolTotal = poolBands.reduce((a, b) => a + b, 0);
        const top = pool.sort((a, b) => a.globalRank! - b.globalRank!).slice(0, e.attendees.length);
        const ruleBands = new Array<number>(BANDS).fill(RULE_FLOOR);
        for (const r of top) ruleBands[bandOf(r.globalRank)]++;
        const ruleTotal = ruleBands.reduce((a, b) => a + b, 0);
        const cat = byCategory.get(e.category) ?? { model: 0, fallback: 0, uniform: 0, rule: 0, n: 0, events: 0 };
        for (const into of [loss, cat]) into.events++;
        for (const a of e.attendees) {
            const b = bandOf(a.globalRank);
            for (const into of [loss, cat]) {
                into.model -= Math.log(withSeries.open[b]);
                into.fallback -= Math.log(fallback.open[b]);
                into.uniform -= Math.log(Math.max(poolBands[b], 1) / poolTotal);
                into.rule -= Math.log(ruleBands[b] / ruleTotal);
                into.n++;
            }
        }
        byCategory.set(e.category, cat);
    }
}
const per = (x: typeof loss) => ({ model: x.model / x.n, fallback: x.fallback / x.n, uniform: x.uniform / x.n, rule: x.rule / x.n });
const fmt = (x: typeof loss) => {
    const p = per(x);
    return `model ${p.model.toFixed(3)}, fallback ${p.fallback.toFixed(3)}, uniform ${p.uniform.toFixed(3)}, best remaining ${p.rule.toFixed(3)} (${x.events} events, ${x.n} attendees)`;
};
console.log(`\nField log loss per attendee band, ${months[0]} … ${months.at(-1)}, refit monthly:`);
console.log(`  all        ${fmt(loss)}`);
for (const [category, x] of [...byCategory].sort()) console.log(`  ${category.padEnd(10)} ${fmt(x)}`);
const f = per(loss);
const fieldPass = f.model < f.fallback && f.fallback < f.uniform && f.model < f.rule;

// --- Activity: each team's events in a half year, predicted from before it; two back-to-back half years so seasons cancel

const day = (date: string, offset: number) => new Date(Date.parse(date) + offset * 86400000).toISOString().slice(0, 10);
const splits = [day(lastDay, -2 * WINDOW_DAYS), day(lastDay, -WINDOW_DAYS)].map((testFrom) => {
    const testTo = day(testFrom, WINDOW_DAYS);
    // The simulation only draws teams that exist at its start, so the population is teams seen in the half year before the split, at their last rank.
    const population = new Map<string, ActivityTeam>();
    for (const e of editions) {
        if (e.startDate < day(testFrom, -WINDOW_DAYS) || e.endDate > testFrom) continue;
        for (const a of e.attendees) population.set(a.teamId, { teamId: a.teamId, globalRank: a.globalRank, region: a.region });
    }
    const actual = new Map<string, Rates>();
    for (const e of editions) {
        if (e.startDate <= testFrom || e.endDate > testTo) continue;
        for (const a of e.attendees) {
            const c = actual.get(a.teamId) ?? { lan1: 0, lan2: 0, lan34: 0, online: 0, qualifier: 0 };
            c[e.category]++;
            actual.set(a.teamId, c);
        }
    }
    return { testFrom, testTo, population, actual };
});
/** Coarse rank groups for the share check: top 20, 21–60, 61–150, below or unranked. */
const GROUPS = [20, 60, 150, Infinity];
const GROUP_LABELS = ["1-20", "21-60", "61-150", "151+"];
const groupOf = (rank: number | null) => (rank === null ? GROUPS.length - 1 : GROUPS.findIndex((g) => rank <= g));
/** Groups below this share of a category's attendances in both half years are too thin to check. */
const MIN_GROUP_SHARE = 0.1;
const deviance = (y: number, mu: number) => 2 * ((y > 0 ? y * Math.log(y / Math.max(mu, 1e-9)) : 0) - (y - mu));
const score = (windowDays: number, priorDays: number) => {
    const dev = { model: 0, band: 0 };
    const devBySplit: Array<{ model: number; band: number }> = [];
    const totals = new Map(CATEGORIES.map((c) => [c, { predicted: 0, actual: 0 }]));
    const groups = new Map(CATEGORIES.map((c) => [c, GROUPS.map(() => ({ predicted: 0, actual: 0 }))]));
    for (const { testFrom, population, actual } of splits) {
        const activity = fitActivity(editions, [...population.values()], { asOf: testFrom, windowDays, priorDays });
        const split = { model: 0, band: 0 };
        for (const t of population.values()) {
            const own = activity.rates(t.teamId);
            const band = activity.bandRates(t.globalRank, t.region);
            const y = actual.get(t.teamId);
            const g = groupOf(t.globalRank);
            for (const c of CATEGORIES) {
                const yc = y?.[c] ?? 0;
                split.model += deviance(yc, own[c] * WINDOW_DAYS);
                split.band += deviance(yc, band[c] * WINDOW_DAYS);
                totals.get(c)!.predicted += own[c] * WINDOW_DAYS;
                totals.get(c)!.actual += yc;
                groups.get(c)![g].predicted += own[c] * WINDOW_DAYS;
                groups.get(c)![g].actual += yc;
            }
        }
        devBySplit.push(split);
        dev.model += split.model;
        dev.band += split.band;
    }
    return { windowDays, priorDays, dev, devBySplit, totals, groups };
};
const shareMisses = (s: ReturnType<typeof score>) =>
    [...s.totals].flatMap(([c, t]) =>
        s.groups.get(c)!.filter((x) => {
            const observed = x.actual / Math.max(1, t.actual);
            return observed >= MIN_GROUP_SHARE && Math.abs(x.predicted / Math.max(1e-9, t.predicted) / observed - 1) > TOLERANCE;
        })
    ).length;
console.log(
    `\nActivity, tested ${splits.map((s) => `${s.testFrom} … ${s.testTo} (${s.population.size} teams)`).join(" and ")}; deviance of own rates shrunk to the band (band mean alone):`
);
for (const windowDays of [180, 365]) {
    for (const priorDays of [90, 180, 365, 730]) {
        const s = score(windowDays, priorDays);
        const ratios = [...s.totals].map(([c, t]) => `${c} ×${(t.predicted / Math.max(1, t.actual)).toFixed(2)}`).join(", ");
        console.log(`  train ${windowDays} d, prior ${priorDays} d: ${s.dev.model.toFixed(0)} (${s.dev.band.toFixed(0)}), ${shareMisses(s)} share misses; totals ${ratios}`);
    }
}
const { devBySplit, totals, groups } = score(ACTIVITY_WINDOW_DAYS, ACTIVITY_PRIOR_DAYS);
console.log(
    `Chosen: train ${ACTIVITY_WINDOW_DAYS} d, prior ${ACTIVITY_PRIOR_DAYS} d: deviance ${devBySplit.map((d) => `${d.model.toFixed(0)} vs band mean ${d.band.toFixed(0)}`).join("; ")}`
);
console.log(
    `  A season run's attendance totals come from its calendar's slots, and habits only pace teams against their own budgets, so totals and rank-group shares (predicted/actual, ✗ past ±${TOLERANCE * 100}%) are reported, not gated:`
);
for (const [c, t] of totals) {
    const cells = groups.get(c)!.map((x, i) => {
        const predicted = x.predicted / Math.max(1e-9, t.predicted);
        const observed = x.actual / Math.max(1, t.actual);
        const flag = observed < MIN_GROUP_SHARE ? " –" : Math.abs(predicted / observed - 1) > TOLERANCE ? " ✗" : "";
        return `${GROUP_LABELS[i]} ${(predicted * 100).toFixed(0)}/${(observed * 100).toFixed(0)}%${flag}`;
    });
    console.log(`  ${c.padEnd(10)} total ${t.predicted.toFixed(0).padStart(5)} predicted, ${String(t.actual).padStart(5)} actual (×${(t.predicted / Math.max(1, t.actual)).toFixed(2)}); share ${cells.join(", ")}`);
}
const activityPass = devBySplit.every((d) => d.model < d.band);

// --- Projected editions: precision, recall and date error, reported not gated

const projectionStarts = months.filter((m) => addDays(`${m}-01`, PROJECTION_WINDOW) <= lastDay).length;
const scores = backtestProjections(readHistoryRows().tournamentRows, countryRegion, {
    asOf: lastDay,
    rules: rankedRules(readJson("data/overrides.json", {})),
    window: PROJECTION_WINDOW,
    months: projectionStarts,
});
console.log(`\nProjected editions, ${PROJECTION_WINDOW} days ahead from each of ${projectionStarts} month starts, nothing listed ahead:`);
for (const [category, s] of [...scores].sort()) {
    const sorted = [...s.dateErrors].sort((a, b) => a - b);
    console.log(
        `  ${category.padEnd(10)} ${String(s.projected).padStart(4)} projected, precision ${(s.matched / Math.max(1, s.projected)).toFixed(2)}; recall ${(s.matched / Math.max(1, s.actual)).toFixed(2)} of ${s.actual} ranked editions, ${(s.matched / Math.max(1, s.actualInSeries)).toFixed(2)} of ${s.actualInSeries} in projected series; date error median ${sorted[Math.floor(sorted.length / 2)] ?? "–"} d`
    );
}

// --- Unannounced stand-ins: expected volume vs what started, nothing listed ahead; reported not gated

const rules = rankedRules(readJson("data/overrides.json", {}));
const latestRows = [...new Map(readHistoryRows().tournamentRows.map((r) => [String(r.pagename), r])).values()];
const cells = latestRows.flatMap((r) => {
    const c = unannouncedCell(r, rules, countryRegion);
    return c ? [{ ...c, start: String(r.startdate) }] : [];
});
const volume = new Map<string, { predicted: number; average: number; actual: number }>();
let volumeDeviance = { model: 0, average: 0 };
for (const month of months.filter((m) => addDays(`${m}-01`, PROJECTION_WINDOW) <= lastDay)) {
    const from = `${month}-01`;
    const asOf = addDays(from, -1);
    const to = addDays(from, PROJECTION_WINDOW);
    const predicted = unannouncedEvents(
        latestRows.filter((r) => String(r.startdate) <= asOf),
        countryRegion,
        { asOf, until: to, rules }
    );
    const keys = new Set([...predicted.map((e) => `${e.category}|${e.region}`), ...cells.map((c) => `${c.category}|${c.region}`)]);
    for (const key of keys) {
        const [category, region] = key.split("|");
        const inCell = cells.filter((c) => c.category === category && c.region === region);
        const p = predicted.filter((e) => e.category === category && e.region === region).reduce((s, e) => s + e.chance, 0);
        const a = (inCell.filter((c) => c.start > addDays(asOf, -365) && c.start <= asOf).length * PROJECTION_WINDOW) / 365;
        const y = inCell.filter((c) => c.start >= from && c.start < to).length;
        volumeDeviance = { model: volumeDeviance.model + deviance(y, p), average: volumeDeviance.average + deviance(y, a) };
        const v = volume.get(category) ?? { predicted: 0, average: 0, actual: 0 };
        volume.set(category, { predicted: v.predicted + p, average: v.average + a, actual: v.actual + y });
    }
}
console.log(`\nUnannounced stand-ins, ${PROJECTION_WINDOW} days from each 2026 month start with nothing listed ahead (predicted / past-year average / actual):`);
for (const [category, v] of [...volume].sort()) {
    console.log(`  ${category.padEnd(10)} ${v.predicted.toFixed(0).padStart(5)} / ${v.average.toFixed(0).padStart(5)} / ${String(v.actual).padStart(5)} (×${(v.predicted / Math.max(1, v.actual)).toFixed(2)})`);
}
console.log(`  Poisson deviance per category and region: ${volumeDeviance.model.toFixed(0)} vs ${volumeDeviance.average.toFixed(0)} for the past-year average.`);

// Growth trend on the stand-in rate: same months and cells, deviance and volume ratio per weight and prior.
const trendMonths = months.filter((m) => addDays(`${m}-01`, PROJECTION_WINDOW) <= lastDay);
console.log(`  Trend on the ${RATE_DAYS}-day rate (weight / prior: deviance, predicted ÷ actual by category):`);
for (const weight of [0, 0.5, 1, 1.5]) {
    for (const prior of weight === 0 ? [DEFAULT_TREND.prior] : [2, 4, 8]) {
        let dev = 0;
        const ratio = new Map<string, { p: number; y: number }>();
        for (const month of trendMonths) {
            const from = `${month}-01`;
            const asOf = addDays(from, -1);
            const to = addDays(from, PROJECTION_WINDOW);
            const predicted = unannouncedEvents(
                latestRows.filter((r) => String(r.startdate) <= asOf),
                countryRegion,
                { asOf, until: to, rules, trend: { weight, prior } }
            );
            const keys = new Set([...predicted.map((e) => `${e.category}|${e.region}`), ...cells.map((c) => `${c.category}|${c.region}`)]);
            for (const key of keys) {
                const [category, region] = key.split("|");
                const p = predicted.filter((e) => e.category === category && e.region === region).reduce((s, e) => s + e.chance, 0);
                const y = cells.filter((c) => c.category === category && c.region === region && c.start >= from && c.start < to).length;
                dev += deviance(y, p);
                const r = ratio.get(category) ?? { p: 0, y: 0 };
                ratio.set(category, { p: r.p + p, y: r.y + y });
            }
        }
        const byCategory = [...ratio].sort().map(([c, r]) => `${c} ×${(r.p / Math.max(1, r.y)).toFixed(2)}`);
        console.log(`    ${weight} / ${prior}: ${dev.toFixed(0)}; ${byCategory.join(", ")}`);
    }
}

// --- Who attends: which team in its rank band and region cell, held out month by month; reported, features ship on improvement

const affinityIndex = new AffinityIndex(editions);
const affinityAll = affinitySamples(editions, lists, affinityIndex, nickCountries(editions), { from: HISTORY_FROM, to: addDays(lastDay, 1) });
const variants: Array<[string, AffinityFeature[]]> = [
    ["uniform", []],
    ...AFFINITY_FEATURES.map((f): [string, AffinityFeature[]] => [f, [f]]),
    ...AFFINITY_FEATURES.map((f): [string, AffinityFeature[]] => [`all but ${f}`, AFFINITY_FEATURES.filter((g) => g !== f)]),
    ["all", [...AFFINITY_FEATURES]],
];
const heldOut = new Map(variants.map(([name]) => [name, 0]));
let heldOutN = 0;
for (const month of months) {
    const from = `${month}-01`;
    const train = affinityAll.filter((s) => s.date >= addDays(from, -365) && s.date < from);
    const test = affinityAll.filter((s) => s.date.startsWith(month));
    if (test.length === 0) continue;
    heldOutN += test.length;
    for (const [name, use] of variants) heldOut.set(name, heldOut.get(name)! + affinityLogLikelihood(fitAffinity(train, use), test) * test.length);
}
const fullBeta = fitAffinity(affinityAll.filter((s) => s.date >= addDays(lastDay, -365)));
console.log(`\nWho attends within a band and region cell, ${heldOutN} held-out attendees, mean log-likelihood (higher is better):`);
for (const [name] of variants) console.log(`  ${name.padEnd(20)} ${(heldOut.get(name)! / heldOutN).toFixed(4)}`);
console.log(`  Coefficients on the last year: ${AFFINITY_FEATURES.map((f, i) => `${f} ${fullBeta[i].toFixed(2)} (×${Math.exp(fullBeta[i]).toFixed(1)})`).join(", ")}.`);

// --- Value: strength against the field next to habit, in free choices and in VRS offers; gated per month

const feed = loadFeed();
const timeline = new EloTimeline(liveEngine(DEFAULT_PARAMS, feed.players).run(feed.matches), (link) => feed.players[link]?.nick ?? link);
const countries = nickCountries(editions);
const valueAll = valueSamples(editions, lists, affinityIndex, countries, timeline, { from: addDays(TEST_FROM, -365), to: addDays(lastDay, 1) }, new BaseIndex(editions, countries));
const VALUE_GAIN = 0.01;
const valueMonths: Array<{ month: string; choice: [number, number]; offer: [number, number]; n: [number, number] }> = [];
for (const month of months) {
    const from = `${month}-01`;
    const inTrain = (s: { date: string }) => s.date >= addDays(from, -365) && s.date < from;
    const choiceTest = valueAll.choices.filter((s) => s.date.startsWith(month));
    const offerTest = valueAll.offers.filter((s) => s.date.startsWith(month));
    if (choiceTest.length === 0 && offerTest.length === 0) continue;
    const choiceTrain = valueAll.choices.filter(inTrain);
    const offerTrain = valueAll.offers.filter(inTrain);
    const habit = [...HABIT_ONLY, 5];
    valueMonths.push({
        month,
        choice: [choiceLogLikelihood(fitChoice(choiceTrain, habit), choiceTest), choiceLogLikelihood(fitChoice(choiceTrain), choiceTest)],
        offer: [acceptanceLogLikelihood(fitAcceptance(offerTrain, habit), offerTest), acceptanceLogLikelihood(fitAcceptance(offerTrain), offerTest)],
        n: [choiceTest.length, offerTest.length],    });
}
const pooled = (k: "choice" | "offer", i: 0 | 1, n: 0 | 1) => valueMonths.reduce((s, m) => s + m[k][i] * m.n[n], 0) / Math.max(1, valueMonths.reduce((s, m) => s + m.n[n], 0));
const improved = (k: "choice" | "offer", n: 0 | 1) => valueMonths.filter((m) => m.n[n] > 0 && m[k][1] - m[k][0] >= VALUE_GAIN).length;
const tested = (n: 0 | 1) => valueMonths.filter((m) => m.n[n] > 0).length;
const choiceBeta = fitChoice(valueAll.choices.filter((s) => s.date >= addDays(lastDay, -365)));
const offerModel = fitAcceptance(valueAll.offers.filter((s) => s.date >= addDays(lastDay, -365)));
console.log(`\nStrength against the field (${CHOICE_FEATURES.join(", ")}), held out by month, mean log-likelihood, habit (affinity + unrated) → with strength:`);
console.log(`  free choices in a cell  ${pooled("choice", 0, 0).toFixed(4)} → ${pooled("choice", 1, 0).toFixed(4)}; up ≥ ${VALUE_GAIN} in ${improved("choice", 0)} of ${tested(0)} months`);
console.log(`  VRS offers accepted     ${pooled("offer", 0, 1).toFixed(4)} → ${pooled("offer", 1, 1).toFixed(4)}; up ≥ ${VALUE_GAIN} in ${improved("offer", 1)} of ${tested(1)} months`);
console.log(`  Coefficients on the last year: choice ${choiceBeta.map((b) => b.toFixed(2)).join(", ")}; offers ${offerModel.beta.map((b) => b.toFixed(2)).join(", ")}.`);
const choicePass = improved("choice", 0) * 3 >= tested(0) * 2;
const offerPass = improved("offer", 1) * 3 >= tested(1) * 2;
console.log(`  Ships where it passes (strength adds ≥ ${VALUE_GAIN} in 2 of every 3 months): choices ${choicePass ? "yes" : "no"}, offers ${offerPass ? "yes" : "no"}.`);

// --- North and South America lists: the acceptance the simulator draws from (event rates moved by strength), on their own rates and fit against the ones every other list shares; same months and gate

const editionByPage = new Map(editions.map((e) => [e.page, e]));
const strengthOf = (s: { row: number[] }) => s.row[CHOICE_FEATURES.indexOf("strength")];
const STRENGTH_EDGES = [-0.5, 0.5, 1.5, 2.5, Infinity];
const STRENGTH_LABELS = ["below -0.5", "-0.5 to 0.5", "0.5 to 1.5", "1.5 to 2.5", "above 2.5"];
const subregionTests = months.flatMap((month) => {
    const from = `${month}-01`;
    const inTrain = (s: { date: string }) => s.date >= addDays(from, -365) && s.date < from;
    const test = valueAll.subregionOffers.filter((s) => s.date.startsWith(month));
    if (test.length === 0) return [];
    const [shared, own] = [valueAll.offers, valueAll.subregionOffers].map((offers) => fitAcceptance(offers.filter(inTrain)));
    const fields = fitFieldModel(editions, lists, { asOf: from });
    const predicted = test.map((s) => {
        const e = editionByPage.get(s.page!)!;
        const rates = fields.forEvent(e, e.teams);
        return [
            shiftedAcceptance(rates.acceptance[s.band], acceptanceShift(shared, s.band, s.row)),
            shiftedAcceptance(rates.subregionAcceptance[s.band], acceptanceShift(own, s.band, s.row)),
        ];
    });
    const ll = [0, 1].map((i) => test.reduce((sum, s, j) => sum + Math.log(s.accepted ? predicted[j][i] : 1 - predicted[j][i]), 0) / test.length);
    return [{ month, test, ll, predicted }];
});
const subregionN = subregionTests.reduce((n, m) => n + m.test.length, 0);
const subregionLl = [0, 1].map((i) => subregionTests.reduce((s, m) => s + m.ll[i] * m.test.length, 0) / Math.max(1, subregionN));
const subregionUp = subregionTests.filter((m) => m.ll[1] - m.ll[0] >= VALUE_GAIN).length;
const subregionPass = subregionTests.length > 0 && subregionUp * 3 >= subregionTests.length * 2;
console.log(`\nInvites from North and South America lists, held out by month (${subregionN}), mean log-likelihood, shared fit → their own:`);
console.log(`  ${subregionLl.map((x) => x.toFixed(4)).join(" → ")}; up ≥ ${VALUE_GAIN} in ${subregionUp} of ${subregionTests.length} months`);
console.log(`  by month (invites): ${subregionTests.map((m) => `${m.month} ${m.ll.map((x) => x.toFixed(3)).join(" → ")} (${m.test.length})`).join(", ")}`);
const subregionRows = subregionTests.flatMap((m) => m.test.map((s, i) => ({ s, p: m.predicted[i] })));
STRENGTH_LABELS.forEach((label, b) => {
    const inBucket = subregionRows.filter(({ s }) => STRENGTH_EDGES.findIndex((edge) => strengthOf(s) <= edge) === b);
    if (inBucket.length === 0) return;
    const share = (of: (x: (typeof inBucket)[number]) => number) => (inBucket.reduce((n, x) => n + of(x), 0) / inBucket.length).toFixed(2);
    console.log(`  strength ${label.padEnd(11)} accepted ${share((x) => Number(x.s.accepted))}, shared ${share((x) => x.p[0])}, own ${share((x) => x.p[1])} (${inBucket.length})`);
});
const subregionBeta = fitAcceptance(valueAll.subregionOffers.filter((s) => s.date >= addDays(lastDay, -365))).beta;
console.log(`  Coefficients on the last year: ${subregionBeta.map((b) => b.toFixed(2)).join(", ")}. Own fit ships: ${subregionPass ? "yes" : "no"}.`);

// --- Travel: does trip cost from the inferred base explain free choices beyond habit? Same months and gate as strength

const travelSets: Array<[string, number[]]> = [
    ["habit (shipped)", CHOICE_USE],
    ["+ trip cost", [...CHOICE_USE, 6]],
    ["+ cost × experience", [...CHOICE_USE, 6, 7]],
];
const travelMonths = months.flatMap((month) => {
    const from = `${month}-01`;
    const test = valueAll.choices.filter((s) => s.date.startsWith(month));
    if (test.length === 0) return [];
    const train = valueAll.choices.filter((s) => s.date >= addDays(from, -365) && s.date < from);
    return [{ n: test.length, ll: travelSets.map(([, use]) => choiceLogLikelihood(fitChoice(train, use), test)) }];
});
const travelN = travelMonths.reduce((s, m) => s + m.n, 0);
const travelBeta = fitChoice(
    valueAll.choices.filter((s) => s.date >= addDays(lastDay, -365)),
    travelSets.at(-1)![1]
);
console.log(`\nTrip cost from the inferred base, held out by month (${travelN} free choices), mean log-likelihood and months up ≥ ${VALUE_GAIN} over habit:`);
travelSets.forEach(([name], i) => {
    const ll = travelMonths.reduce((s, m) => s + m.ll[i] * m.n, 0) / Math.max(1, travelN);
    const up = travelMonths.filter((m) => m.ll[i] - m.ll[0] >= VALUE_GAIN).length;
    console.log(`  ${name.padEnd(22)} ${ll.toFixed(4)}${i ? `; up in ${up} of ${travelMonths.length} months` : ""}`);
});
console.log(`  Coefficients on the last year: ${CHOICE_FEATURES.map((f, i) => `${f} ${travelBeta[i].toFixed(2)}`).join(", ")}.`);

// --- Travel, team side: which of several LANs around the same dates a team plays; weighs trips in the season simulator's Expected route

const picks = pickSamples(editions, affinityIndex, new BaseIndex(editions, countries), { from: addDays(TEST_FROM, -365), to: addDays(lastDay, 1) });
const trip = fitTripWeight(picks, addDays(lastDay, 1));
console.log(`\nTrip cost in a team's pick among LANs around the same dates, held out by month (${trip.picks} picks), mean log-likelihood:`);
console.log(`  habit and region ${trip.habit.toFixed(4)} → with trip cost ${trip.withTrip.toFixed(4)}; up ≥ ${PICK_GAIN} in ${trip.up} of ${trip.months} months; ${trip.fitted.toFixed(2)} log-odds per $10k.`);
console.log(`  Expected route weighs trips below tier 1: ${trip.weight ? "yes" : "no"}.`);

// --- Tier 1 VRS invites: do organizer loyalty, money or the trip explain who accepts, beyond the shipped model? Reported, not gated

const LOYALTY_DAYS = 500;
const TIER1_ACCEPTANCE = 0.7;
const MIN_TIER1_TRAIN = 30;
const clubByPage = new Map<string, number>();
const paidByPage = new Map<string, Array<number | null>>();
for (const r of readHistoryRows().placementRows) {
    if (r.pagename !== r.parent || !(Number(r.prizemoney) > 0)) continue;
    const page = String(r.pagename);
    paidByPage.set(page, [...(paidByPage.get(page) ?? []), clubPartOf(r)]);
}
for (const [page, parts] of paidByPage) {
    const known = parts.filter((x) => x !== null);
    if (known.length === parts.length) clubByPage.set(page, known.reduce((a, b) => a + b, 0) / known.length);
}
// A page Liquipedia renamed is in the history under both names.
const uniqueEditions = [
    ...new Map(editions.map((e) => [e.tier === 1 ? [e.startDate, e.endDate, e.organizer, e.prizePool, e.role].join("|") : e.page, e])).values(),
];
const tier1Lans = uniqueEditions.filter((e) => e.tier === 1 && e.kind === "lan" && e.role === "main");
const tier1ByPage = new Map(tier1Lans.map((e) => [e.page, e]));
const sameLineup = (a: string[], b: Set<string>) => a.filter((nick) => b.has(nick.toLowerCase())).length >= 3;
/** Whether the lineup played a past tier 1 LAN; null when it neither played nor ranked with the better 60% of the field. */
const tookPart = (e: (typeof editions)[number], nicks: Set<string>): boolean | null => {
    if (e.attendees.some((a) => sameLineup((a.players ?? []).map((p) => p.nick), nicks))) return true;
    const ranks = e.attendees.flatMap((a) => a.globalRank ?? []).sort((a, b) => a - b);
    const cutoff = ranks[Math.floor((ranks.length - 1) * 0.6)] ?? 0;
    const rank = listByDate.get(e.listDate ?? "")?.find((r) => sameLineup(r.players, nicks))?.globalRank ?? Infinity;
    return rank <= cutoff ? false : null;
};
const smoothedRate = (took: boolean[], weight: number, prior: number) => (took.filter(Boolean).length + weight * prior) / (took.length + weight);
/** How much more often the lineup played this organizer's tier 1 LANs than tier 1 LANs in general, in fifths. */
const loyaltyTo = (e: (typeof editions)[number], players: string[]): number => {
    const nicks = new Set(players.map((p) => p.toLowerCase()));
    const past = tier1Lans
        .filter((x) => x.startDate < e.startDate && x.startDate >= addDays(e.startDate, -LOYALTY_DAYS))
        .flatMap((x) => {
            const took = tookPart(x, nicks);
            return took === null ? [] : [{ organizer: x.organizer, took }];
        });
    const overall = smoothedRate(past.map((x) => x.took), 4, TIER1_ACCEPTANCE);
    return 5 * (smoothedRate(past.filter((x) => x.organizer === e.organizer).map((x) => x.took), 2, overall) - overall);
};
const tier1Offers = valueSamples(
    uniqueEditions,
    lists,
    new AffinityIndex(uniqueEditions),
    countries,
    timeline,
    { from: addDays(TEST_FROM, -365), to: addDays(lastDay, 1) },
    new BaseIndex(uniqueEditions, countries)
).offers.map((s) => ({ ...s, event: tier1ByPage.get(s.page!) }));
type Tier1Offer = (typeof tier1Offers)[number];
const tier1Tests: Array<[string, (s: Tier1Offer, e: (typeof editions)[number]) => number]> = [
    ["today's model", () => 0],
    ["+ organizer loyalty", (s, e) => loyaltyTo(e, s.players!)],
    ["+ club share / team", (_, e) => (clubByPage.has(e.page) ? clubByPage.get(e.page)! / 1e5 - 0.45 : 0)],
    ["+ prize pool / team", (_, e) => e.prizePool / e.teams / 1e5 - 0.75],
    ["+ trip cost", (s) => s.row[6] - 1],
];
const TESTED = CHOICE_FEATURES.indexOf("travel");
const tier1Results = tier1Tests.map(([name, valueOf]) => {
    const samples = tier1Offers.map((s) => ({ ...s, row: s.row.map((x, i) => (i === TESTED ? (s.event ? valueOf(s, s.event) : 0) : x)) }));
    const use = [...ALL_FEATURES, TESTED];
    const byMonth = months.flatMap((month) => {
        const from = `${month}-01`;
        const train = samples.filter((s) => s.date >= addDays(from, -365) && s.date < from);
        const test = samples.filter((s) => s.event && s.date.startsWith(month));
        if (test.length === 0 || train.filter((s) => s.event).length < MIN_TIER1_TRAIN) return [];
        return [{ n: test.length, ll: acceptanceLogLikelihood(fitAcceptance(train, use), test) }];
    });
    const n = byMonth.reduce((s, m) => s + m.n, 0);
    const fitted = fitAcceptance(samples.filter((s) => s.date >= addDays(lastDay, -365)), use).beta[TESTED];
    return { name, byMonth, n, ll: byMonth.reduce((s, m) => s + m.ll * m.n, 0) / Math.max(1, n), fitted };
});
console.log(`\nTier 1 VRS invites accepted, held out by month (${tier1Results[0].n} invites), mean log-likelihood and months up ≥ ${VALUE_GAIN} over today's model:`);
tier1Results.forEach(({ name, byMonth, ll, fitted }, i) => {
    const up = byMonth.filter((m, j) => m.ll - tier1Results[0].byMonth[j].ll >= VALUE_GAIN).length;
    console.log(`  ${name.padEnd(22)} ${ll.toFixed(4)}${i ? `; up in ${up} of ${byMonth.length} months; coefficient ${fitted.toFixed(2)}` : ""}`);
});

// --- Qualifier links: do the rules find who filled past qualifier slots? Reported, not gated

const linkRows = readHistoryRows();
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const cleanLabel = (q: unknown) => str(q).replace(/\[\[Category:[^\]]*\]\]/g, "").trim();
const tournamentByPage = new Map(linkRows.tournamentRows.map((r) => [str(r.pagename), r]));
// The rules read participant rows as they stand before an event, when nobody has a placement yet.
const asParticipants = linkRows.placementRows.map((r) => (r.pagename === r.parent ? { ...r, placement: "" } : r));
const placed = new Map<string, Map<string, number>>();
for (const r of linkRows.placementRows) {
    if (r.pagename !== r.parent || r.opponenttype !== "team" || !str(r.placement)) continue;
    const page = str(r.pagename);
    if (!placed.has(page)) placed.set(page, new Map());
    placed.get(page)!.set(str(r.opponentname), Number(/^(\d+)/.exec(str(r.placement))?.[1] ?? Infinity));
}
const labelRows = new Map<string, Array<{ label: string; team: string }>>();
for (const r of asParticipants) {
    const label = cleanLabel(r.qualifier);
    if (r.pagename !== r.parent || r.opponenttype !== "team" || !label || parseVrsLabel(label)) continue;
    const page = str(r.pagename);
    labelRows.set(page, [...(labelRows.get(page) ?? []), { label, team: str(r.opponentname) }]);
}
const linkFrom = "2025-06-01";
const linkPages = [...tournamentByPage.values()].filter((r) => str(r.startdate) >= addDays(linkFrom, -90) && str(r.enddate) <= lastDay);
const targetOf = qualifierTargets(asParticipants, new Set(tournamentByPage.keys()));
const ends: LinkEnd[] = linkPages.map((r) => {
    const page = str(r.pagename);
    const labels = new Map<string, number>();
    for (const { label } of labelRows.get(page) ?? []) labels.set(label, (labels.get(label) ?? 0) + 1);
    const qualifies = roleOf(r) === "qualifier" ? targetOf(page) : undefined;
    return {
        page,
        region: locationOf(r, countryRegion)?.region ?? null,
        startDate: str(r.startdate),
        endDate: str(r.enddate),
        ...(qualifies ? { qualifies } : {}),
        labels: [...labels].map(([label, count]) => ({ label, count })),
    };
});
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const linkStats = new Map<
    string,
    { links: number; fillers: number; within: number; passedDown: number; absent: number; unplaced: number; fillerBand: number[]; fieldBand: number[] }
>();
for (const link of qualifierLinks(ends, asParticipants)) {
    const target = tournamentByPage.get(link.to)!;
    if (str(target.startdate) < linkFrom || !str(target.publishertier) || roleOf(target) !== "main") continue;
    const s = linkStats.get(link.rule) ?? { links: 0, fillers: 0, within: 0, passedDown: 0, absent: 0, unplaced: 0, fillerBand: [], fieldBand: [] };
    linkStats.set(link.rule, s);
    s.links++;
    const finishes = placed.get(link.from) ?? new Map<string, number>();
    const attended = new Set((labelRows.get(link.to) ?? []).map((x) => x.team).concat([...(placed.get(link.to)?.keys() ?? [])]));
    // An implicit slot has no label, so its fillers are the source's top finishers that attended.
    const fillers =
        link.rule === "implicit"
            ? [...finishes].filter(([team, pos]) => pos <= link.count && attended.has(team)).map(([team]) => team)
            : (labelRows.get(link.to) ?? []).filter((x) => `qualifier:${x.label}` === link.slotKey && x.team && x.team.toUpperCase() !== "TBD").map((x) => x.team);
    if (link.rule === "implicit") {
        if (finishes.size === 0) {
            s.unplaced++;
            continue;
        }
        const top = [...finishes].filter(([, pos]) => pos <= link.count).length;
        s.fillers += top;
        s.within += fillers.length;
        s.absent += top - fillers.length;
        continue;
    }
    for (const team of fillers) {
        s.fillers++;
        const pos = finishes.get(team);
        if (pos === undefined && finishes.size === 0) s.unplaced++;
        else if (pos === undefined) s.absent++;
        else if (pos <= link.count) s.within++;
        else s.passedDown++;
    }
    const targetEdition = editionByPage.get(link.to);
    const sourceEdition = editionByPage.get(link.from);
    const qualifiedIds = new Set(targetEdition?.attendees.filter((a) => a.label === "qualifier").map((a) => a.teamId) ?? []);
    if (sourceEdition && targetEdition) {
        s.fillerBand.push(...sourceEdition.attendees.filter((a) => qualifiedIds.has(a.teamId)).map((a) => bandOf(a.globalRank)));
        s.fieldBand.push(...sourceEdition.attendees.map((a) => bandOf(a.globalRank)));
    }
}
console.log(`\nQualifier links on ranked main events since ${linkFrom}, rules applied to participant rows as listed before each event:`);
for (const [rule, s] of [...linkStats].sort()) {
    const band = s.fillerBand.length ? `; mean band of fillers ${mean(s.fillerBand).toFixed(2)} vs the source's field ${mean(s.fieldBand).toFixed(2)}` : "";
    if (rule === "implicit") {
        console.log(`  implicit  ${String(s.links).padStart(4)} links (${s.unplaced} sources without placements): ${s.within} of ${s.fillers} top finishers attended`);
        continue;
    }
    const known = s.fillers - s.unplaced;
    const share = (k: number) => (k / Math.max(1, known)).toFixed(3);
    console.log(
        `  ${rule.padEnd(9)} ${String(s.links).padStart(4)} links, ${s.fillers} slot fillers (${s.unplaced} at sources without placements); of the rest ${share(s.within)} finished in the source's top slots, ${share(s.passedDown)} lower (passed down), ${share(s.absent)} not in the source${band}`
    );
}

console.log(`\nBands: ${BAND_LABELS.join(", ")}.`);
console.log(
    `Gate: fields ${fieldPass ? "PASS" : "FAIL"} (model < fallback < uniform, model < best remaining); activity ${activityPass ? "PASS" : "FAIL"} (deviance below the band mean in both half years); value in offers ${offerPass ? "PASS" : "FAIL"} (strength adds ≥ ${VALUE_GAIN} log-likelihood in 2 of every 3 months); own fit for North and South America lists ${subregionPass ? "PASS" : "FAIL"} (same bar over the shared fit).`
);
console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
if (!fieldPass || !activityPass) process.exit(1);
