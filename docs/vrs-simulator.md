# VRS simulator

## Overview

Phase 8 of [spec.md](spec.md) scores many VRS what-ifs: a team's points with and without an event, over many simulated seasons and many schedules. Built so far: two fast ways to re-run Valve's model (step 1), the [event catalog](#event-catalog) of every upcoming ranked event (step 3), [field and activity models](#field-and-activity-models) learned from past editions, [projected editions](#projected-editions) of recurring series with a [hindcast](#hindcast), [qualifier links](#qualifier-links) that send simulated qualifiers' finishers to the events they feed, the [season simulation](#season-simulation) with its calendar and projections on `/vrs-sim` (step 4), the [schedule optimizer](#schedule-optimizer) with its Schedules view (step 5), the [focal planner](#focal-planner) that searches one team's events and qualifier routes for its best Major invite odds, [why one event beats another](#why-one-event-beats-another), [upcoming-event pages](#upcoming-event-pages) that set the likely field against the schedule search's picks, and, from step 2, [event impact](#event-impact) on `/events/:slug` and the Major invite projection on reruns. The [rolling hindcast](#rolling-hindcast), [oracle ladder](#oracle-ladder), [realized gains](#realized-gains) and [planner against reality](#planner-against-reality) score it all against real seasons, [value in attendance](#value-in-attendance) tests how far rivals choose rationally, and the [calibrated display](#calibrated-display) adjusts what the site shows. The [accuracy review](#accuracy-review) lists what's validated and what isn't.

A full run of Valve's model (`computeStandings`) takes about 0.8 s. Almost all of that is loading. On the 2026-11-02 window (6,879 matches, 983 rosters):

| Part | Time |
| --- | --- |
| `DataLoader.loadData`: JSON, filters, roster linking | ~750 ms |
| `Team.initializeSeedingModifiers` for every roster | ~5 ms |
| Glicko pass over every match | ~1 ms |

That gives two layers:

| Layer | File | Cost | Accuracy |
| --- | --- | --- | --- |
| Exact rerun | `scripts/lib/vrs/valveWorld.ts` | ~0.4 s to load a window, then ~20–25 ms per rerun | Identical to `computeStandings`, or flagged |
| One-team model | `scripts/lib/vrs/oneTeam.ts` | ~50 µs per score (~95 µs with global rank) | Approximate; gated against the exact rerun |

Use the exact rerun for season standings and invite projections. Use the one-team model where the number of scores rules out reruns:

- **Event impact:** one rerun per checkpoint, frozen, then each team's event removed with `withoutEvents`. This is the gate's remove case, which is the most accurate.
- **Schedule search:** about 500 schedules × 300 runs × 60 teams is 9M scores. The recommended schedules are then re-scored with `rerun`.

`npm run backtest-vrs-whatif` checks both. Results are [below](#backtest).

## Exact rerun (`valveWorld.ts`)

`loadWorld(matches, events, snapshotDate, options)` applies Valve's snapshot and loader filters once. It keeps every complete, ranked, in-window match up to the pull, including matches of events still unfinished, and links rosters with a port of Valve's `insertTeam`.

`rerun(world, delta)` returns Valve's standings for the world's input plus `delta`:

- `delta.matches` are added;
- `delta.events` replace events by id, as `applyDelta` does;
- `delta.excludeMatch` drops input matches as if they were never pulled.

The result is the same as `computeStandings(applyDelta(...))` on the combined input. Each rerun:

1. Rebuilds every event with Valve's `Event` class. It re-derives `finished` the way `prepareSnapshotInput` does, then re-applies the linked-prize-pool loop. That loop is ported because it's an inline closure in `loadData`, and it mutates in `for…in` order, so event insertion order matters.
2. Re-filters matches: showmatches, unfinished events and exclusions. This is what brings back an in-progress event's played matches once a delta finishes it.
3. Links new matches to rosters, then checks the whole linking against Valve's rule (below).
4. Resets every roster and replays Valve's own code: `accumulateMatch`, `recordEventParticipation`, `setActiveRoster`, `setPluralityRegion`, `initializeSeedingModifiers`, `seedTeams`, `runMatches`, `applyRanking`.

Valve's module-private functions (`seedTeams`, `runMatches`, `applyRanking`, `Event`, `sortMatches` and the match filters) are exposed by `loadValveCjs`. It appends an `Object.assign(module.exports, …)` line to the module source, so the vendored code stays untouched.

`setPluralityRegion` scans a country table for every player and was most of a rerun's cost. Its result depends only on a roster's 10 newest matches, so it's cached per roster until those change.

A new match side joins the first base roster sharing 3 players with it. Valve finds that with `sharesRoster` over every roster, about 1,000 per window; `rerun` uses a per-world index from player to base roster instead (`firstBaseSharing`), which gives the same first roster. With projected editions a run adds about 3,200 matches, and the scan was half of a 260 ms rerun; with the index it's 135 ms.

**When a rerun isn't exact.** Valve links rosters newest match first, and a side joins the earliest-created existing roster that shares 3 players with it. A delta can change those links:

- A new newest lineup becomes a roster's identity.
- An exclusion removes the match that created a roster.
- A new lineup straddles two rosters.

After linking, `rerun` checks every side against that rule, using the lineup each roster held at that point, so forfeit-pending identity updates are covered too. If any side would link elsewhere, it returns `exact: false` and an `inexact` reason; fall back to `computeStandings`. The check is exact rather than conservative: it passes on every base window and in all 50 backtest deltas. The unit tests build a case that does relink, and there the full model really does differ.

`state` (rosters, ascending matches, events) is only valid until the next `rerun` on the same world, because rosters are reused objects.

## One-team model (`oneTeam.ts`)

`freeze(state)` takes a rerun's state and records:

- every roster's `scaledWinnings`, `distinctTeamsDefeated`, seed value, seed rating, final points, and rating after each match;
- a ledger per roster: its matches with the opponent's rating going in, and its winning events;
- the top 6 of each reference list (winnings, opponents defeated, LAN wins);
- the seed range ends.

`scoreTeam(world, ledger)` re-derives one roster's points with Valve's formulas while other rosters stay frozen, apart from three corrections. Each one fixed a measured error:

1. **References.** Valve normalizes `bountyOffered`, `ownNetwork` and `lanFactor` against the 5th-highest roster. The scored roster's new totals replace its old ones in that list. Opponents' `bountyOffered` and `ownNetwork` are rescaled against the moved references, because a big win can lift a team into the top 5.
2. **Top of the seed range.** Seed values are remapped to 400–2000 between the lowest and highest seed value. The highest belongs to a top roster that has usually played the scored roster. The 4 highest-seeded rosters are re-derived, with their matches against the scored roster mirrored from its ledger.
3. **Opponent shift.** When the seed range moves, every roster's starting rating moves with it. Each opponent's match-time rating, and each roster's points for the global rank, get that shift added.

With an unchanged ledger it reproduces every roster's points, starting value and global rank exactly.

`withEvent` adds an event the roster didn't play in the frozen world. Opponent ratings come from their timelines just before each match. `withoutEvents` removes events.

What it still ignores:

- Opponents don't react to the scored roster's results in the Glicko pass.
- Opponents' own seeds and networks don't update, beyond the top seeds and the reference rescale.
- Other rosters' reference totals stay as they were.

## Backtest

`npm run backtest-vrs-whatif [-- --seed N]` uses local data only. It takes about 80 s and has two windows:

- **Past:** the latest calibrated snapshot (2026-11-02).
- **Future:** a window 64 days after the last match, with `windowEndsAtPull`. Into it, the 6 biggest LANs of the last 75 days are replayed 9 days apart, with each team's latest lineup.

It checks four things:

1. **Rerun vs full model.** 25 random exclusions (one top-60 roster's matches at one event) and 25 random sets of replayed events. Every rerun must equal `computeStandings` on the same input.
2. **One-team vs rerun.** The error is in the roster's points.
   - *Remove*: every event each top-60 roster played.
   - *Add*: each top-60 roster at each replayed event. The rerun without its matches is frozen, then its matches are added back through `withEvent`.
   - *Add simulated*: one [season run](#season-simulation) (seed from `--seed`) at the target snapshot. Each simulated event that starts after as-of is added on top of every other simulated event, which is the optimizer's real case. Events split into Major stages are skipped, because `withEvent` adds one event.
3. **Regret.** For 20 top rosters, 30 random sets of played events are dropped. The set the one-team model scores best is compared with the best under the rerun.
4. **Below the top**, for the focal-team planner. Rosters ranked up to 150 on the past world, events whose last match is within 150 days. The rerun without a roster's matches in some events is frozen, and they're added back with chained `withEvent`, against the full rerun:
   - *One event* by category, up to 60 cases each: an online tier-3 main event, a tier 3–4 LAN, and a linked qualifier (prize rows with `qualifiedEvents`). Categories come from `tournaments.json`.
   - *A schedule*: 5–10 recent events at once, one case per roster ranked 15–80 with at least 5.
   - *Future-choice regret*: for 20 of those rosters, up to 8 recent events are removed; 30 random halves are added back. The half the chained estimate scores best is compared with the best under the rerun. The spread between the best and worst half is printed, so a zero regret isn't a choice between equals.

The gate: reruns identical. The one-team mean error must be ≤ 5 and p95 ≤ 15, separately for removing, adding replayed events, adding simulated ones, each lower-tier category and the schedule. Both mean regrets must be ≤ 5. The run takes about 110 s.

Results on 2026-11-17 data (seeds 1 and 7 gave the same numbers apart from regret):

| Check | Result |
| --- | --- |
| Rerun vs full model | 50 / 50 identical, none flagged, ~25 ms per rerun |
| One-team, remove an event (n 807) | mean 0.65, p95 2.28, max 8.50; global rank agrees 88% |
| One-team, add an event (n 87) | mean 3.59, p95 9.74, max 16.95; global rank agrees 85% |
| Starting value only | remove mean 0.20, p95 1.09; add mean 2.11, p95 7.89 |
| Regret (n 20) | mean 0.04 (seed 7: 0.00), max 0.36 |
| One-team, add a simulated event (n 80) | mean 4.10, p95 10.32, max 16.67; global rank agrees 84% |
| Add an online tier-3 main (n 57 of 358) | mean 0.49, p95 1.95, max 4.25; global rank agrees 90% |
| Add a tier 3–4 LAN (n 59 of 367) | mean 1.97, p95 6.58, max 8.23; global rank agrees 76% |
| Add a linked qualifier (n 56 of 711) | mean 0.35, p95 1.22, max 2.14; global rank agrees 93% |
| Add a 5–10 event schedule, ranks 15–80 (n 57, mean 7.5 events) | mean 4.57, p95 10.78, max 13.60; global rank agrees 51% |
| Future-choice regret (n 19) | mean 0.00, max 0.00; best − worst half mean 212, max 512 |

17 lower-tier cases were skipped because the rerun relinked a roster or an opponent wasn't in the frozen world.

**Gate passed.** The schedule case is closest to the limit: errors compound across chained events, and rank agreement is low because rosters ranked 15–80 sit a few points apart. Choosing among schedules is still exact in this sample, because the errors are shared across a roster's options. The focal search can lean on estimates, with exact re-scores of its top schedules as planned. How the add case got there:

| Version | Add mean | Add p95 |
| --- | --- | --- |
| Frozen opponents and seed range | 8.22 | 34.51 |
| + references rescale opponents | 7.66 | 30.09 |
| + re-derived top seeds | 5.45 | 15.76 |
| + opponent shift | 3.59 | 9.74 |

**Limits of the backtest:**

- Adding is the case the optimizer uses, and it has the fewest samples.
- Section 4 adds past events back on the past world. Simulated lower-tier events in a season run aren't checked until the field model simulates them.
- Rank agreement is lower than the point errors suggest, because top-60 rosters are often within a few points of each other.

## Event catalog

`scripts/lib/sim/catalog.ts` lists every upcoming LAN for the season simulation: the hand-written configs in `data/events/`, plus a generic config for every other one. `npm run catalog [-- --scope all]` prints it from local files only. Nothing here feeds `npm run simulate` or the Major invite projection, which keep their "announced only, never guessed" rule.

**Which events.** `buildCatalog` covers `/tournament` rows (`tournaments.json` plus `upcoming.tournaments`) that end on or after today and start within the 200-day upcoming window. With `scope: "lan"` (the `npm run catalog` default) they must be offline and not a `Qualifier`; with `scope: "all"` online events and qualifiers come in too. The season run and `fetchUpcoming` use `"all"`. `Showmatch` rows never do. It skips subpages of a configured or listed event, except qualifiers under `scope: "all"`. In-progress events stay in. A page is judged by its last row, so a fresh `upcoming` row beats a stale stored one.

**Metadata.** Every catalog event carries:

- `kind`: `lan` when the row's `type` contains "Offline" (so "Online/Offline" leagues with a LAN final count as LANs), else `online`.
- `role`: `qualifier` when `liquipediatiertype` is "Qualifier" or `publishertier` ends in "Qualifier", else `main`.
- `ranked`: Valve's rule below.
- `qualifies` (`qualifierTargets`): for a qualifier, the event whose participant rows name it in `qualifierpage`, with that many slots; else the nearest ancestor page with a tournament row, with as many slots as the qualifier's own Liquipedia bracket sends on, or 1 without a bracket.
- `series`: the row's `seriespage`.
- `projection`: set on a [projected edition](#projected-editions), with its basis and the chance a run plays it.

On 2026-11-18 data, `--scope all` lists 78 events: the same 29 LANs plus 49 online events and qualifiers. ESEA Advanced and Intermediate leagues are "Tier 2 Qualifier" with no target, so they're qualifiers without a link.

`exclusionReason` then drops:

- `status` `cancelled` or `postponed`. A postponed event has no new dates. A hand-written config whose event is cancelled is skipped with a warning.
- Series no club can enter (`EXCLUDED_SERIES`, matched against the page and `seriespage`). Today that's the Esports Nations Cup, which is played by national teams. `npm run catalog` warns when at least half of an event's announced names are countries.
- Events Valve doesn't rank, using `buildMatchdata`'s rule: an empty `publishertier`, unless `overrides.rankedEvents` lists the page, or one in `overrides.unrankedEvents`. On 2026-11-18 data that's 13 tier-4 LANs. They can't move VRS points.

`npm run catalog` prints the exclusions by reason. `fetchUpcoming` applies the same filter, so excluded pages cost no `/match` or `/placement` requests.

**Generic format** (`genericEvent`), by `participantsnumber`. Every match is Bo3 unless noted, and each config has `assumed: ["format"]`. Tier 1–2 LAN main events with 4, 8 or 16 teams keep the templates, so today's simulated events don't move:

| Teams | Format | Placement labels |
| --- | --- | --- |
| 4 | single elimination | 1, 2, 3-4 |
| 8 | single elimination | 1, 2, 3-4, 5-8 |
| 16 | double elimination | 1, 2, 3, 4, 5-6, 7-8, 9-12, 13-16 |

Everything else uses `genericStages` (`formats/genericFormat.ts`):

- **2–3 teams:** one round robin.
- **Main events:** round-robin groups of about 4 (`round(n / 4)` groups), the top 2 of each into single elimination with byes. Labels follow positions, for example 5-6 and 7-8 for two groups' 3rd and 4th.
- **Qualifiers:** single elimination with byes down to `qualifies.slots`, rounded down to a power of two. Rounds of more than 8 matches are Bo1, and the qualified teams are placed with `exits.advance`.

Matches per team, from 200 coin-flip runs: main events 3.75 (8 teams) to 3.92 (24), against 3.4–3.7 observed for tier 3–4 LANs and online events. Qualifiers give 1.88 (32 teams) to 1.97 (128), against 2.0–2.3 observed.

A row with no team count (-1) takes the median of its series' finished editions (`pastTeamCounts`), else of finished events with the same tier, kind and role, and adds `assumed: teams`. An event with no count either way, or fewer than 2 teams, is listed and not simulated.

**Invite rule** (`inviteRuleFromPlacements`). It reads Liquipedia's participant rows: rows on the parent page with no `placement` yet.
- `VRS <list> (<Mon.> <year>)` becomes a slot. The list is `Global`, `Europe`, `Americas`, `Asia`, `North America` or `South America`, and the month is written `YYYY-MM`. Past editions use the looser `parseVrsLabel`, which also reads `VRS Oceania` (as Asia), `VRS North AM`, `VRS CIS` (as Europe) and labels without a month; country lists like `VRS Finland` count as VRS invites with no list.
- The `[[Category:…]]` suffix Liquipedia adds to one row is stripped.
- Any other label becomes a qualifier slot: `Closed Qualifier`, `European Qualifier`, `ECL S52 Europe`, `Global Qualifier`.
- A named team with no label counts as directly invited. An empty TBD row becomes `Unspecified`.
- Counts include slots already filled.
- A parsed rule has `verified: false`. A hand-keyed `invites` in the config wins, and has `verified: true` once checked against the organizer's announcement.

**Field.** An event is simulated when every open slot has a source: either all teams are announced, or the rule's slots and qualifiers cover the field with nothing `Unspecified`. Qualifier slots add `assumed: field`. Without a field model (`CatalogContext.learnsFields` unset, as in `npm run catalog`) anything else is listed as "field unknown". With one, as in the season run, it's simulated with `assumed: field` and the [field model](#field-and-activity-models) fills the open slots.

**Prizes.** Prizes come from the first of these that applies:
1. The Liquipedia prize table, re-cut to the template's labels by position. For example, a table's "5-8" pays positions 5–8.
2. The config's `prizeEstimate`.
3. The tournament's `prizepool` × a fitted split, stored as `prizeEstimate` with `assumed: prizes`.

The split (`fitPrizeSplits`) averages each finished offline event's per-position share of its total in `placements.json`. It uses events of the same tier and field size, then any tier of that size, then a 1/position fallback. On 2026-11-17 data, tier 1 with 16 teams (10 events) pays 1st 31%, 2nd 16%, 3rd 11%, 4th 8.6%, 5–6 5.8%, 7–8 4.4%, 9–12 2.2% and 13–16 1.1% each. A zero prize pool simulates with zero prizes.

**Location.** `location.country` is the row's `country1`. Its region comes from Valve's `getCountryRegion` (`region.js`): EU and MENA are Europe, NA and SA are Americas, and the rest are Asia. An event without a country takes its region from `locations.region1` (`REGION1`: Europe, CIS, MENA, Turkey… → Europe; North/South America, Brazil → Americas; Asia-Pacific, Oceania, China… → Asia), then from its page or name (`regionFromName`: "Europe", "South_America", "Asia-Pacific", "Nordics"…). About 600 rows have a region1 and no country, among them the CyberClash qualifiers. Central Asia, Africa, World, an unknown code and a missing country give `region: null`, which the optimizer treats as cross-region. Central Asia stays null because Valve splits it between Europe and Asia by country. The region1 fallback moved the field backtest: field log loss 1.423 → 1.365, qualifier fields 1.338 → 1.212, activity deviance 406 → 385.

**Team count** (`listedTeamCount`). Liquipedia's `participantsnumber` counts TBD prize rows on top of participant rows. When the prize table's last place equals the participant rows (named plus unplaced TBD), that count wins. CyberClash Season 3 on 2026-11-23 lists 8 for 4 participants and 4 TBD prize rows, so it now simulates with 4.

**Fetch.** `fetchUpcoming` builds its own parent list with `catalogParents` under `scope: "all"`: configured pages first, then catalog LANs by start date, then online events and qualifiers, capped at 100 pages. On 2026-11-18 data that's 78 pages instead of 29 LAN-only, so two batches of 50: one more `/match` request and one or two more `/placement` pages a night.

## Field and activity models

Who fills an event's open slots, and how much each team plays, learned from past editions (planner phase 2). Everything comes from local files: no Liquipedia requests.

**Past editions** (`history.ts`, `pastEditions`). Every finished ranked event (Valve's `publishertier` rule, `isRanked`) since August 2024, when Valve's published lists start. About 1,230 on 2026-11-20 data, built in under 2 s, so it isn't cached. Attendees come from `readAttendance`: frozen months, merged per team with `readMatchHistory` (the archive build when present, else `data/matchdata.json`). Rows come from `readHistoryRows`: frozen months fill only pages the archive, hot store and upcoming store lack, since a page's participant rows read twice would count its slots twice. `npm run freeze-sim-history` writes a month once it has settled for 60 days and a store covers all of it; CI's shape (hot store, `data/matchdata.json`, frozen months) gives the same 1,232 editions as the full archive. Each has:

- page, `series` (`seriesKeyOf`: the page with every number replaced, so `CCT/2026/Europe/Series_14` joins `CCT/2025/Europe/Series_3`), kind, role, Liquipedia and Valve tier, prize pool, region, and the habit `category`: `lan1`, `lan2`, `lan34` by Liquipedia tier, `online`, or `qualifier`;
- attendees: every team with an unforfeited match in matchdata under the event's id;
- each attendee's global and regional rank on the latest published list before the start, matched by 3 or more shared nicks (55–99% matched by category; the rest are unranked), and its region (the list's, else most of its players' countries);
- each attendee's label from the archive's participant rows (2026 onward): `vrs` with list and month, `qualifier`, or `direct`. About half the editions are labeled.

**Field model** (`fieldModel.ts`, `fitFieldModel`). Ranks fall in 8 bands: 1–10, 11–20, 21–35, 36–60, 61–100, 101–150, 151–250, and 251+ or unranked. Editions weigh half as much per year of age.

- **Band histogram.** Shrunk level by level (κ = 16 attendees each): uniform → category → category × region → category × region × prize band (under $10k, $50k, $250k, above) → series. A second histogram counts only attendees labeled `qualifier`, shrunk from the open one.
- **Region.** An event's region is its location's, else its series' if 70% of past attendees came from one region. The share of attendees from that region is learned the same way; a global event has none.
- **VRS acceptance.** For each labeled edition and each Valve list it invited from, the cutoff is the worst list rank that accepted. Every team above it on the list that didn't attend declined, unless the top-12 rule barred it or it played an overlapping event (both are hard declines in the simulation). Acceptance by band is shrunk series → category → all, with a prior of 4 offers at 0.5. North and South America lists are tallied together and apart from the rest (`subregionAcceptance`), walking the Americas rosters of that half by global rank; a roster is South American when most of its players are, by their latest known country (`subregion.ts`). See [North and South America lists](#north-and-south-america-lists).
- **Slot mix** (`learnedRule`). For an event with no rule from Liquipedia or a config, its series' latest labeled edition within 400 days: VRS slots by list, with the same month offset from the start (at most the start month), plus qualifier slots, scaled to the event's team count.

Precedence: announced teams, then the event's own rule, then the learned slot mix, then open draws for whatever is left.

**Activity model** (`activity.ts`). Events per day per team and category over the last 365 days, shrunk toward the mean of the team's rank band and region with 365 days of prior (both chosen by the backtest below). Each run draws a Poisson budget per team and category over the horizon (`Pacer`, seeded per team). A team's *pace* for an event is `(budget − used + 1) / (rate × days left + 1)`, clamped to [0.1, 2]: 1 on habit, lower past its budget, higher when behind. Caps (`capsFor`): LANs at the larger of the top-40 p75 (`volumeBaselines`) and the team's own p90 over the horizon, online events at the larger of 2 and its own p90.

**Draws** (`resolveField` with a `FieldSampler`):

- A VRS slot walks its list as before, but each eligible team accepts with probability `acceptanceOn × pace`, capped at 1: its band's rate, moved by its [value](#value-in-attendance), both from the North and South America fit when the slot invites from one of those lists. `cutoffs` records the last list rank that accepted.
- Qualifier slots and slots no rule explains are drawn from the latest list plus active unranked teams (5+ matches in 120 days, region from players), in two steps. First each place goes to a band and side (own region or not) by the band's probability times the side's region share, from its own stream (`quota|purpose`). Then each cell takes its places without replacement (Efraimidis–Spirakis) among its eligible teams, weighted by [affinity](#rival-affinity) times pace. A cell short of free teams passes its places to lower bands (same side, then the other side), and up only into bands with at least 2% of the event's past attendees (`SPILL_UP_MIN_SHARE`). With no such team left the event is short. Drawn teams have source `open`. See [who attends](#who-attends) for why the places are split before teams are picked.
- Conflicts, caps and the top-12 rule stay hard declines.
- Draws are only from `drawable` teams. Valve names a roster after its newest lineup, so a simulated match by a lineup that shares 3 players with another roster's history, or fewer than 3 with some of its own, relinks rosters and forces a full rerun at every later checkpoint. `lineupKeepsLinks` checks each lineup against every checkpoint world at setup, and of two teams sharing 3 players only the one that played last stays. Today's top 80 and announced teams always stay. On 2026-11-12 data 87 of about 660 teams are kept out.

Each event draws its field from its own seed (`subSeed(run seed, "field|slug")`) and plays from another (`"play|slug"`), so changing one event leaves the rest of a run alone. Within the draw, each team's accept roll and draw key come from their own stream (`slot|team`), not from one sequence. `reach` replays an event's draw with the asked-for team accepting and the paces the real draw saw. It ignores that team's own declines (conflict, cap), so it would shift a shared sequence for everyone after it. With per-team streams it changes only that team and the one it displaces: 97% of reach fields differ from the real one by exactly that, and the rest by at most 4 more teams. The reach field keeps the real field's seed order, with the team in the displaced team's seed (`inPlaceOf`). That keeps every other pairing, at the cost of seeding a higher-ranked team a little low.

With a `seriesSeed`, `runEvent` gives each series its own stream keyed by stage, round and pairing. A replay with one team swapped then repeats every matchup it doesn't change. Season runs and optimizer replays use it; `npm run simulate` doesn't.

**Backtest** (`npm run backtest-fields`, about 2 s). Fields: each ranked event from January 2026 (697 events, 9,097 attendees), scored by the log loss of its attendees' bands under the model refit at the start of its month. Activity: each team's events in a half year, from the year before, for teams seen in the half year before the split (as the simulation only draws teams that exist), over two back-to-back half years so seasons cancel.

| Field log loss per attendee | Model | Without series | Uniform over the list | Best remaining |
| --- | --- | --- | --- | --- |
| All | 1.444 | 1.558 | 1.701 | 6.609 |
| Tier 1 LANs | 1.397 | 1.407 | 3.347 | 2.427 |
| Tier 3–4 LANs | 1.626 | 1.637 | 1.812 | 6.299 |
| Online | 1.441 | 1.508 | 1.648 | 7.050 |
| Qualifiers | 1.368 | 1.563 | 1.543 | 6.779 |

Activity deviance: 6,771 and 6,980 for the two half years, against 7,503 and 7,988 for the rank-band mean. Over both halves that's 13,751; a 180-day window does 14,359 at best, and priors of 90, 180 or 730 days with the 365-day window do 13,883–14,363.

The gate is: model below the fallback, the fallback below uniform, the model below best remaining, and activity deviance below the band mean in both halves. All pass.

Totals and shares are reported, not gated. A season run's attendance totals come from its calendar's slots, and pace only compares a team with its own budget. Over the year, predicted totals are ×0.99 (tier 1 LANs), ×1.00 (tier 2), ×0.79 (tier 3–4: 2026 held more of them), ×0.99 (online) and ×0.92 (qualifiers). Rank-group shares are within 15% except tier 2 LANs (1–20 at 42% vs 31%, 21–60 at 36% vs 46%; 106 attendances) and online (61–150 at 45% vs 39%, 151+ at 34% vs 51%).

## Projected editions

Liquipedia lists most online and tier 3–4 events only weeks ahead, so a season run to a target five months out would see points decay for teams that live on them. `series.ts` (planner phase 3) adds the editions recurring series haven't listed yet. Local files only.

**Series** (`seriesKey`, `seriesClusters`). A page's key replaces seasons (`Spring`, `Fall`…), Roman numerals and every number, so `Stake_Pulse/Beat_II` joins `Beat_III` and `BLAST/Bounty/2025/Spring` joins `…/Fall`. Keys are joined by `previous`/`next` links when both rows have the same organizer, kind and role (Galaxy Battle's "STARTER" → "Phase 1"). A cluster is then one key × kind × role × region. The field model's series level uses the same key; on 2026-11-18 data that moved its log loss from 1.444 to 1.439 (qualifiers 1.368 → 1.356, tier 3–4 LANs 1.626 → 1.630).

**Cadence** (`cadence`), from the editions that started by as-of:

- The gap is the median of the last 8 gaps between starts, at least 7 days: open qualifiers come in bursts a day or two apart, and a daily gap projected one qualifier a day for five months.
- A gap over twice the median is a *break*. A *run* is the editions between breaks. A series that has finished a run of its usual length (the median) waits its usual break before the next one: ESL Challenger League cups, a season's qualifiers.
- A date that falls in a break the series took one or two years before (shifted by 52 weeks) skips to where it resumed: the winter break.
- Duration is the median of the last 5, prize pool and team count the median of the last 3. Tier, `publishertier`, kind, location and series page come from the latest ranked edition.

**Which series** (`projectEditions`): at least 3 ranked editions, and the latest started within two gaps of as-of, or is inside its usual break, or inside last year's break, or a later edition is listed. Left out:
- Liquipedia tier 1. Those are announced well beyond the horizon, so a missing edition is news, not a gap, and a made-up one would pull top teams through its invites.
- More than 64 teams: open leagues (ESEA Open, 565 teams) and big open qualifiers are filled mostly by teams the field model never draws, through unranked Bo1 rounds. They took 3,800 matches a run.
- A series whose newest row is cancelled or postponed, and the catalog's exclusions.

**Dates.** Steps run from the latest edition by as-of through `PROJECTION_DAYS` (150). A step within half a gap of a listed edition re-anchors on it instead of adding one. The page moves on the number that changed between the last two editions (`ESEA/Season_58/Open10/Europe` → `Season_59`), else its last number, else its Roman numeral. A projection whose page exists in any status (a cancelled `Series_8`) is dropped.

**Catalog.** `buildCatalog({ projected })` gives each a generic event (`genericEvent` on the synthetic row), with `assumed` adding `dates`, and sets `projection`. The field model fills it like any event with no rule. Projections need learned fields, so only `loadSeasonSetup` with `learned` and scope `"all"` adds them; `npm run catalog`, `fetchUpcoming` and `npm run simulate` never see them.

**Chance.** Not every projected edition happens. `backtestProjections` projects 60 days from each of the last 10 month starts with only the rows that had started by then, and matches projections to actual editions in the same series, one to one, within half a gap (at least a week). A run plays a projected edition with its category's precision (`projectionChances`), drawn from `subSeed(run seed, "happens|slug")`. Its calendar row shows that chance.

**Backtest** (`npm run backtest-fields`, reported not gated), 60 days ahead from each month start 2026-01 … 2026-09, with nothing listed ahead, which is harder than a real run:

| Category | Projected | Precision | Recall, all ranked editions | Recall, in projected series | Median date error |
| --- | --- | --- | --- | --- | --- |
| All | 383 | 0.48 | 0.15 of 1,249 | 0.67 of 275 | 6 d |
| LANs | 62 | 0.47 | 0.09 of 315 | 0.67 of 43 | 7 d |
| Online main events | 175 | 0.62 | 0.34 of 316 | 0.71 of 152 | 5 d |
| Qualifiers | 146 | 0.32 | 0.07 of 618 | 0.57 of 80 | 6 d |

Most ranked editions aren't in a series with 3 editions: one-off tier 4 LANs and the qualifiers of single events. Misses are series that changed page scheme (CCT's `Season_#` pages became `#` in 2026), bursts of qualifiers on their first season, and series that stopped. Weekly stepping with runs and breaks beat a year-ago template (same dates as last year): precision 0.30 on the 176 editions that template could project.

On 2026-11-18 data, as-of 2026-11-12, it projects 133 editions: 110 online (53 qualifiers) and 23 LANs, 2 of them tier 2 (Stake Ranked), in 0.2 s.

## Unannounced events

Projections cover recurring series, but most ranked events mid-table teams play are one-offs listed a month or so ahead. Without them a season run starves ranks 15–80 of matches, and Valve's normalization against the top sinks their points (see [Hindcast](#hindcast)). That moves the Major invite cutoff, which matters to the focal team even though nobody can plan for these events. `unannounced.ts` fills them in as anonymous stand-ins. Local files only.

**Rate** (`unannouncedEvents`). Per category (tier 2 LANs, tier 3–4 LANs, online main events, qualifiers; never tier 1) and region (Valve's, or "global" for events without one), and per 30-day bucket from as-of to the target: the count that started in the 180 days before as-of, scaled to the bucket, minus the listed events and the projected editions' chances in it, at least 0. Counted rows are ranked, not cancelled, not showmatches, and top-level or qualifiers, like the catalog's. A rate over the past year lagged growth; over 180 days it had the lowest deviance (below).

**Events.** A bucket expecting x gets ⌈x⌉ stand-ins, each played with chance x / ⌈x⌉ through the same `happens|slug` draw as projections. Dates spread evenly through the bucket. Each copies team count, prize pool, venue and duration from a recent event in its cell, walking its prize quantiles, and gets a generic format; at most 64 teams. Its page (`Unannounced/lan34/Europe/2026-12-04/1`) matches no series, so the field model fills it from category, region and prize.

**Where they show.** Rivals play them. They're never schedule options (`teamUniverse` skips them), aren't in the calendar, and `index.json` carries only the expected count per category (`unannounced`), which the page states. `loadSeasonSetup({ unannounced: false })` leaves them out.

**Backtest** (`npm run backtest-fields`, reported not gated): 60 days from each month start 2026-01 … 2026-09, nothing listed ahead, against what started:

| Rate window | Poisson deviance | Tier 2 LANs | Tier 3–4 LANs | Online | Qualifiers |
| --- | --- | --- | --- | --- | --- |
| 180 days (kept) | 373 | ×0.72 | ×0.96 | ×0.92 | ×0.81 |
| 365 days | 413 | ×0.72 | ×0.77 | ×0.83 | ×0.69 |
| Half same window last year, half 365 days | 524 | ×0.69 | ×0.61 | ×0.74 | ×0.64 |
| 90 days | 939 | ×0.67 | ×0.94 | ×0.88 | ×0.80 |

Event counts grew through 2026, so every window still runs low; qualifiers and tier 2 LANs most. On 2026-11-18 data, as-of 2026-07-06 (the hindcast), about 180 stand-ins are expected per run, 41 of them tier 3–4 LANs.

**Growth trend: rejected (2026-11-21).** A trend term scales the 180-day rate by ((last 90 days + k) / (first 90 days + k))^w (`Trend`, `DEFAULT_TREND` keeps w = 0). `npm run backtest-fields` prints the grid. On 2026-11-20 data, from each month start through 2026-09:

| w / k | Deviance | Tier 2 LANs | Tier 3–4 LANs | Online | Qualifiers |
| --- | --- | --- | --- | --- | --- |
| 0 (kept) | 224 | ×0.53 | ×1.17 | ×0.99 | ×0.97 |
| 0.5 / 8 | 312 | ×0.54 | ×1.17 | ×1.03 | ×1.05 |
| 1 / 8 | 502 | ×0.55 | ×1.20 | ×1.10 | ×1.25 |
| 1.5 / 8 | 835 | ×0.56 | ×1.26 | ×1.20 | ×1.59 |

Every trend overshoots, most of all on qualifiers, which come in bursts. With October's data the flat rate already matches online and qualifier volume; only tier 2 LANs run low, on few events (9 predicted, 17 started). The flat 180-day rate now trails the past-year average (deviance 224 vs 189), the reverse of 2026-11-18.

## Rival affinity

Within a rank band and region, the draw used to pick teams at random. Real teams return to series they've played, favor organizers they know, and play at home. `affinity.ts` adds those three (planner phase 3b). Trip cost was tested as a choice feature and didn't ship (below); visas aren't modeled.

**Features** (`AffinityIndex.pattern`), each 0 or 1, from attendance in the 400 days before the event:
- **repeat:** 3 or more of the lineup's players attended an edition of the series (`seriesKey`);
- **organizer:** not repeat, and 3 or more attended an event by the same first organizer;
- **home:** a LAN in the country 3 or more of the players come from.

Past attendees carry their players' nicks and countries (`PastAttendee.players`), and past editions their organizer and venue country.

**Model.** A team's weight in the draw is multiplied by exp(β·x) and divided by its cell's sum instead of its size, so affinity moves weight between teams of a cell, not between bands or regions. β is a conditional logit (`fitAffinity`, Newton with a N(0, 2²) prior): each attendee that didn't come through a VRS invite and was on the list, chosen from the list's rosters in its cell. The season setup fits it on the year before as-of. Stand-ins get no affinity; VRS acceptance doesn't use it yet.

**Backtest** (`npm run backtest-fields`), each 2026 month held out with β fit on the year before it, 2,932 attendees:

| Features | Mean log-likelihood |
| --- | --- |
| None (uniform in the cell) | −3.302 |
| Organizer | −3.276 |
| Repeat | −3.162 |
| Home | −3.151 |
| All but organizer | −3.062 |
| All but home | −3.037 |
| All | −2.980 |

Every feature helps on its own and on top of the others, so all three ship. Fit on the last year: repeat ×9.1, organizer ×4.4, home ×5.2.

**Samples (2026-11-21).** Only labelled editions give samples: before 2026 nothing is labelled, so VRS invitees counted as free choices once full history came in. Candidates with 3 or more players at a clashing edition (overlapping dates, either one a LAN) are left out, as the simulation's hard declines would. On 2026-11-20 data with full history: uniform −2.975, all three −2.738 (2,988 held out); repeat ×7.9, organizer ×4.0, home ×3.8.

### Value in attendance

Habit says who usually goes; value says who should. `value.ts` tests a team's strength against an event's field in both choices the simulation makes for rivals, and fits how much it counts from past attendance, so the blend between history and optimal choice is learned rather than set. It only counts where it holds out.

- **Features per (team, event)** (`CHOICE_FEATURES`): affinity's repeat, organizer and home bits; strength = (team's Elo − the field's mean Elo) / 100, clipped to ±4; strength²; and *unrated*, no Elo lineage for the lineup.
- **Elo at a date** (`EloTimeline`): each Elo team's rating and lineup after its latest series, matched to a roster by 3 or more nicks. In the fit, the field is the other attendees' mean: counting a team in its own field pulls every attendee toward the mean, which reads as a taste for even fields. In a run, it's the announced teams plus the open places at each band's mean rating on today's list, weighted by the event's band histogram. Ratings are as of as-of, without the run's drift, so the closures stay static per event and `reach` replays them.
- **Free choices** (`fitChoice`): the affinity draw's conditional logit with one row per candidate, inside the band and region cell. It uses `CHOICE_USE`, habit plus *unrated*.
- **VRS acceptance** (`fitAcceptance`): a logistic on every offer `fitFieldModel` derives (accepted, or declined while free), with an intercept per band and every feature. In a run, a team's centered β·x shifts its event's shrunk band acceptance in log-odds (`acceptanceShift`, `FieldSampler.acceptShift`), so each band's average offer keeps the band's rate.
- `loadSeasonSetup({ value: false })` keeps the affinity draw alone (`hindcast-rolling --value off`).

**Backtest** (`npm run backtest-fields`, held out by month on the 365 days before, 2026-01 to 2026-11, 2026-11-20 data). Habit here is affinity plus *unrated*; *unrated* alone lifts free choices from −2.734 to −2.676.

| Mean log-likelihood | Habit | + strength, strength² | Months up ≥ 0.01 |
| --- | --- | --- | --- |
| Free choices in a cell (2,724) | −2.684 | −2.680 | 2 of 11 |
| VRS offers accepted (11,609) | −0.493 | −0.460 | 10 of 11 |

**Habit volume, rejected.** A seventh feature, log(1 + the lineup's places in events of the same category over the prior year), added nothing to free choices (−2.6837 → −2.6842, 0 of 11 months up) or offers (−0.4599 → −0.4594). Within a cell, chosen teams averaged 1.67 on it against 1.60 for every candidate: among free teams of a band, past volume doesn't say who goes ([who attends](#who-attends)).

**Trip cost, rejected for the draw.** Two more features (`TRAVEL_FEATURES`, fit and reported by `backtest-fields` only): *travel*, the [trip cost](#travel-cost) from the team's inferred base in units of $10k (0 online, unknown country 0), and *travelHabit*, travel × the lineup's long-trip experience. Free choices: habit −2.5745, + travel −2.5702 (up in 3 of 12 months), + both −2.5707. Fit on the last year: travel −1.21 per $10k, travelHabit +0.36. The sign is right, but it misses the two-in-three-months bar, so field draws don't use it.

**Trip cost, used for the Expected route** (2026-12-21, `pickSamples` and `fitTripWeight` in `value.ts`, printed by `backtest-fields`). The draw asks which team an event gets. This asks the team's side: a top-150 team attended a LAN through something other than a VRS invite, so which of the LANs starting within 10 days, that also took teams of its band outside VRS invites, did it pick? The fit has affinity's three terms, whether the event is in the team's own region, and the trip per $10k. Without the region term the trip weight inflates, because it stands in for "teams play at home".

Tier 1 LANs are left out of the fit, and the route ignores what a trip to one costs. Most tier 1 places are VRS invites, so only 15 of 893 picks were between tier 1 events, and invited teams don't accept less often when the trip is dearer (below). The first version used the weight at every tier.

| Held out by month, 2026 | Without trip | With | Months up ≥ 0.01 | |
| --- | --- | --- | --- | --- |
| Which of several LANs below tier 1 a team picks (759) | −1.1458 | −1.1090 | 9 of 11 | passes |
| The same with tier 1 | −1.2470 | −1.2150 | 8 of 11 | passes |
| VRS offers accepted (12,726) | −0.4403 | −0.4431 | 0 of 11 | fails |
| Free LAN places, by event (1,127) | −1.8273 | −1.8143 | 7 of 11 | just misses |
| All free places (3,063) | −2.5723 | −2.5688 | 3 of 11 | fails |

- **Weight:** −1.33 log-odds per $10k, so a trip $10k dearer has about a quarter of the odds of the same event nearby.
- **Other rows** of this table, and the money and per-event figures below, predate [practice nights](#travel-cost).
- **Gate:** checked again on every `simulate-season`. When it fails, `tripWeight` is 0 and the Expected route goes back to attendance odds alone. It also passed as of 2026-06-01 (4 of 4), 09-01 (7 of 7) and 12-01 (8 of 10). Today's 9 of 11 is one month more than it needs.
- **Rivals' fields don't use it**, since every field test missed the bar. For free LAN places, cost relative to the event's other candidates did no better (−1.8232, 5 of 11; both terms −1.8173, 7 of 11).
- **Prize money, rejected:** added to the team's pick (all tiers) it scored −1.2510, up in 0 of 11 months.
- **Limits:** the alternatives are LANs that took a team like it, not ones known to have invited it. Whether the organizer paid isn't known.

**Organizer loyalty and money at tier 1, rejected** (2026-12-21, reported by `backtest-fields`). Do partner ties (ESL against PGL), the club's share or the prize pool explain who accepts a tier 1 VRS invite? Each was added to the shipped acceptance model, fitted on all offers and scored on 380 tier 1 invites over 8 months:

| Added | Log-likelihood | Months up ≥ 0.01 | Coefficient |
| --- | --- | --- | --- |
| Nothing | −0.6715 | | |
| Organizer loyalty | −0.6730 | 1 of 8 | +0.27 |
| Club share per team, $100k | −0.6658 | 3 of 8 | −2.87 |
| Prize pool per team, $100k | −0.6805 | 3 of 8 | −1.78 |
| Trip cost, $10k | −0.7396 | 3 of 8 | +0.75 |

- **Loyalty** is how much more often the lineup played that organizer's tier 1 LANs than tier 1 LANs in general over 500 days, smoothed. Comparing only teams invited to the same event, a one-off check had it at −0.7350 → −0.7244, up in 7 of 10 months. It adds nothing here because *repeat* and *organizer* already cover most of it.
- **Money has the wrong sign:** teams accept less often where more is paid. Likely an artifact: small invite-only events pay the most per team and also pass over the most teams, while Majors list no club share and nearly everyone goes.
- **Limits:** one year of data, "declined" is inferred from rank, and partner deals aren't in it.

Strength ships where it adds at least 0.01 in two of every three months: **offers yes, free choices no.** With each attendee counted in its own field, free choices first showed +0.025 in 8 of 11 months; that was the artifact above. Fit on the last year, offers: strength −0.50, strength² −0.27, unrated −2.24, repeat +0.91, home +1.30. A team declines an invite more often the further it stands above the field, about −0.5 log-odds per 100 Elo: that's the rational part of who shows up. Which events a team *chooses* is habit as far as the data can tell.

#### North and South America lists

Invites from the North America and South America lists have their own band rates and their own strength fit, pooled across the two halves (2026-12-23). Both fits used to skip these invites, so the simulation priced them off Global and regional lists, where strong teams mostly decline.

The gate scores the chance the simulator draws from: the event's band rate (series → category → all) moved by strength. Held out by month, 1,499 invites (`npm run backtest-fields`, 2026-12-20 data): −0.7040 with the shared rates and fit, −0.6462 with their own, up ≥ 0.01 in 8 of 12 months, the fewest that pass.

| Strength against the field | Invites | Accepted | Shared | Own |
| --- | --- | --- | --- | --- |
| Below −0.5 | 463 | 0.45 | 0.45 | 0.51 |
| −0.5 to 0.5 | 407 | 0.46 | 0.43 | 0.54 |
| 0.5 to 1.5 | 274 | 0.58 | 0.40 | 0.66 |
| 1.5 to 2.5 | 212 | 0.43 | 0.24 | 0.52 |
| Above 2.5 | 143 | 0.15 | 0.05 | 0.25 |

- **Strength counts for less:** −0.20 on strength and −0.17 on its square, so refusal only sets in well above the field.
- **Limit:** it's too generous, by 6 to 10 points at every strength (0.52 against 0.45 overall).
- **Adding them to the shared fit, rejected:** about 13,500 other offers swamp them, and strong teams' predicted acceptance only rose from 8% to 12%.
- **The fit's own band intercepts in place of the event's rates, not adopted:** −0.6271 and better centered (0.47), but the gain over the event's rates is within noise (+0.019, 95% −0.001 to 0.038 resampling 68 events), with 5 months up and 5 down. Learning the event's rates from the last 365 days only changed nothing.
- **BLAST Bounty Season 1 2027's NA qualifier** (4 invites, 100 season runs): the median invited team went from #225 to #100, and the share ranked #40–180 from 0.15 to 0.73. Chance per offer, before pace: Wildcard 0.05 → 0.58, NRG 0.03 → 0.50, Voca 0.01 → 0.14. Wildcard and NRG are that high because #36–60 teams accept 0.79 of invites to such events before strength; it rests on 23 held-out qualifier invites to that band (0.70 accepted).
- **Rolling hindcast** (5 origins, 40 runs): no clear change in any rank group's CRPS (ranks 15–80: −0.25, 95% −0.92 to 0.55). Its gate fails on Spearman and coverage with and without this.
- The backtest prints this gate, and the season setup uses the own fit whether or not it passes.

## Qualifier links

Planner phase 4. A main event's qualifier slots used to be drawn from the qualifier histogram, while its simulated qualifiers sent their winners nowhere. Now a qualifier the run plays fills the slot it feeds with its own finishers. A team's path through a qualifier also gets odds in "Build a schedule".

**Links** (`qualifierLinks.ts`, `qualifierLinks`). These rules apply, in order, to the season's simulated events (stand-ins and fully announced fields excepted). A source must end before its target starts.

1. **`page`.** The target's participant rows give each slot label a `qualifierpage`. The source can be a main event: the "ECL S52 Europe" slot at ESL Pro League S25 is filled by ESL Challenger League S52 Europe.
2. **`ancestor`.** A qualifier whose `qualifies` target is the event, matched to a label no row claims. The match goes by the label's region (`qualifierList`), else to the only label left.
3. **`implicit`.** Otherwise the source gets a slot of its own, keyed by its page, with `qualifies.slots` places. That covers PGL Łódź's Qualifier ← Open/1 and Open/2, which has no participant rows.

The bracket's slot count (2026-12-21) changed one link: Stake Ranked Episode 7's closed qualifier sends 2 teams, not 1. Open qualifiers often have `participantsnumber` -1; their team count comes from the participant rows (2026-12-23), so the posted bracket still matches and its slot count applies.

The labels are those of the event's own invite rule, else its learned slot mix, less slots already announced. On 2026-11-18 data there are 38 links:
- PGL Cluj-Napoca and Łódź (via a closed qualifier fed by two opens);
- the four ECL S52 regions into ESL Pro League S25;
- CCT and NODWIN play-ins;
- RLG regional qualifiers;
- Stake Ranked and Fiesta qualifiers.

Many links are between projected editions: a projected feeder of a projected event uses that event's `happens` draw, so it plays exactly when the edition does.

**In a run** (`runSeason`, with `SeasonEvent.feeds`):

- **Target resolved before its feeder plays.** It resolves with that slot *reserved* (`LinkedSlots.reserved`): held out of `room()` and never offered or drawn.
- **Feeder already played.** Its qualified teams are already in the target (`LinkedSlots.filled`), with source `qualifier`.
- **When the feeder plays.** Its teams go by placement, then seed. The first `count` that aren't already in the target, fit its dates and caps, and aren't barred by the top-12 rule are committed to it.
  - If the target is already resolved, they join its field.
  - Teams that can't go pass the slot down, as 2.7% of past slots did.
- **Leftover places** are drawn at the target's start, on the streams the first draw would have used.
- **Who enters a feeder.** It declines a team already in its target, one whose target dates or LAN cap don't fit, or a top-12 team when the target is Valve Tier 2.
- **Feeder not in the run.** The slot falls back to the qualifier draw.
- **`reach(target)`** adds the run's linked fills, so a team can't take a linked slot through `reach`.
- **`RunResult.qualifiedFrom`** records who each feeder sent.

**Qualifying odds** (`qualifyPaths` in `optimizer.ts`, `qualifyWalk.ts`, shared with the focal planner).
- **Which events.** For each optimizer team, the not-yet-started simulated LANs, not announced for it, that a linked feeder in its region (or with none) qualifies for.
- **Each run.** When the event played without the team, the team enters its feeders in date order until one sends it through:
  - **Played it:** its actual placement counts.
  - **Has a slot in it** (`reach`): it's replayed with the team in it, on the run's `play|slug` streams. A place drawn in a qualifier slot doesn't count when the feeder has feeders of its own, since the team would have to come through them.
  - **Neither:** the team climbs one level to that feeder's own feeders. If it qualifies there, it replays the feeder in place of the team that feeder really sent.
- **Qualifying** means finishing within the link's slot count, when the event took a team from that feeder. Teams that share a finish ("1–2") are ordered by their place in the field, as the run itself does. Without a place to take, the run counts as a failure, so odds are slightly lower than before 2026-12-21, when it counted as a success.
- **Schedule options.** A path is a candidate in the [optimizer](#schedule-optimizer) (`viaQualifier`). `requiresQualifying` keeps what's left: events with no linked feeder, and paths past the two-per-team limit, with `via`, `qualified` and `reach` (share of runs the team could enter). Paths entered in under 10% of runs are left out.

**History check** (`npm run backtest-fields`, reported). The rules are applied to ranked main events since 2025-06, with participant rows read as they stood before each event.

| Rule | Links | Result |
| --- | --- | --- |
| `page` | 323 | 1,092 slot fillers, 31 at sources with no placements. Of the rest, 90.4% finished within the source's slot count, 2.7% lower (the slot passed down), and 6.9% aren't in the source's placements (renamed teams, substitutes). |
| `implicit` | 151 | Untestable: 147 of the sources have no placements in the store. |
| `ancestor` | 0 | Never needed on past events: every label had a `qualifierpage` or none matched. |

Fillers average band 5.40 against 5.68 for their source's whole field: qualifying lifts a team's rank band only a little.

## Hindcast

`npm run hindcast-season [-- --as-of 2026-07-06] [--n 100] [--setup full|projected|listed|lan-only]` runs the season simulation from a past date to the next invite snapshot and compares the target checkpoint with Valve's published points. About 17 minutes for 100 runs of all four setups. Local files only.

**As of** (`loadSeasonSetup({ asOf })`). Elo, matchdata and the field and activity models stop at as-of; lists are Valve's published ones up to it, never `live.json`; lineups are the last played, not today's squads; no hand-written configs, whose fields were keyed after the fact. Events count as listed when they start within 30 days of as-of, or are tier 1–2 LANs. That matches what Liquipedia lists today, against the past year's monthly rate:

| Listed ahead / usual rate | Days 0–30 | 30–60 | 60–90 | 90–150 |
| --- | --- | --- | --- | --- |
| Tier 1–2 LANs | 0.35 | 0.35 | 1.04 | 0.35–1.74 |
| Tier 3–4 LANs | 0.66 | 0.12 | 0 | 0 |
| Online main events | 1.05 | 0.31 | 0 | 0 |
| Qualifiers | 0.25 | 0.16 | 0.10 | 0 |

Later events keep their participant rows' slot labels, which organizers announce early, with the teams, placements and prizes blanked. Projections use only those rows.

**Scored rosters.** Valve's global ranks 15–80 at the target that share 3 players with a roster ranked at as-of (55 of 66 for 2026-07-06 → 2026-11-02); a roster formed later has nothing to project from. Each roster's simulated points are those of the best simulated roster sharing 3 players, 0 when none is ranked. Valve's model on the real matches gives a median error of 1.4 for these rosters, so the comparison itself is sound.

**Gate:** the full setup's median error (simulated p50 − published) within ±30, 70–90% of rosters inside p10–p90, and the LAN-only setup decaying more.

**Result (2026-11-18 data, 100 runs, seed 1): FAIL.**

| Setup | Events | Median error | Inside p10–p90 |
| --- | --- | --- | --- |
| Full, with [qualifier links](#qualifier-links) (the nightly's setup) | 359 | −160 | 51% |
| Full before qualifier links: projections, [stand-ins](#unannounced-events), [affinity](#rival-affinity) | 359 | −147 | 58% |
| Stand-ins without affinity, year-based rate | 334 | −178 | 45% |
| Projected, no stand-ins | 170 | −342 | 29% |
| Listed only | 78 | −439 | 29% |
| LAN-only, no learned fields | 20 | −431 | 40% |
| No events after as-of | 0 | −251 | – |

Without stand-ins, mid-table teams sank below even the no-events floor: the simulated tier 1 LANs paid the top teams, and Valve's model normalizes bounty and network against the top while the middle played almost no LANs. Comparing one run with the real matches from 2026-07-07 to 2026-11-02, median per roster of ranks 15–80 at the target:

| | Real | Projected, no stand-ins | Full |
| --- | --- | --- | --- |
| Ranked matches, all ranks | 5,002 | 2,446 | 3,423 |
| LAN matches, all ranks | 1,588 | 489 | 1,285 |
| Ranks 15–30: matches / LAN | 33 / 23 | – | 34 / 15 |
| Ranks 31–50: matches / LAN | 36 / 21 | – | 38 / 14 |
| Ranks 51–80: matches / LAN | 39 / 14 | – | 35 / 14 |
| Ranks 15–80 with no match | 0 | 9 | 1 |

Volume is now right; what's left is the LAN share of ranks 15–50, about two thirds of real. Stand-in rates still run low for tier 2 LANs (×0.72) and qualifiers (×0.81), and those teams' real LANs were more often tier 2 and invitational. Not tuned to the hindcast: there's one target date with a published list, so a fit to it would test nothing.

**Rerun 2026-11-21 (2026-11-20 data, full setup, 100 runs, seed 1): FAIL.** Median error −178, median |error| 178, 71% inside p10–p90. Coverage now passes and the median doesn't. The data moved under it, so the change isn't attributed to any one fix.

**Invites.** The hindcast now also scores invite odds. It runs Valve's published 2026-11-02 list through the same invite rules and slots (`allocateInvites`, Cologne's fixed stage slots), and compares each roster's simulated invite share:

| Predicted | Rosters | Mean predicted | Invited |
| --- | --- | --- | --- |
| 0–10% | 16 | 3% | 13% |
| 10–30% | 22 | 17% | 23% |
| 30–50% | 11 | 40% | 45% |
| 50–70% | 3 | 57% | 67% |
| 90–100% | 3 | 94% | 67% |

Brier 0.175 against 0.206 for always predicting the 29% base rate, log loss 0.604. Invite odds have some skill, and teams below the line get invited a little more often than predicted. One target with 55 rosters is too few to tune on; the second target the plan asked for needs an invite config for Cologne 2026, which `data/events/` doesn't have.

Qualifier links cost 13 points and 7 points of coverage. The likely cause, not checked: a linked slot now goes to a team that already took the qualifier's points, so LAN places concentrate among fewer mid-table teams, where the old draw handed them to others. Links stay because they make each run consistent, which the qualifying odds need. Projected, listed and LAN-only moved by under 10.

**History fix (2026-11-21).** Every number above from 2026-11-19 data onward ran on starved history. `data/matchdata.json` is built from the hot store only, which keeps about 190 days (2026-05-13 on): older months live in the local `data/raw/archive/`, and only `build-matchdata --include-archive` reads them. A hindcast at 2026-07-06 therefore learned its field, affinity and activity models from 54 days, with activity rates still divided by 365 days (habits at about 15% of real), dropped list rosters that hadn't played since May 13, and checkpoint worlds missed their February–May matches. Production saw about 190 days. Now:

- `npm run build-matchdata-full` writes `data/matchdata-full.json` (gitignored, local only), and `readMatchHistory` splices its older months onto `data/matchdata.json`.
- A hindcast's model input is the full history's last 200 days before as-of (`HINDCAST_BASE_DAYS`), about what production holds; past editions, activity and affinity learn from all of it.
- CI has no archive, so settled months of what past editions need (tournament rows, parent-page participant rows, each event's teams and first lineups) are committed under `data/history/sim/` (`npm run freeze-sim-history`, nightly after `freeze-history`; see [Field and activity models](#field-and-activity-models)).

On the same as-of and target, July cohort (ranks 15–80 at as-of, n 66), 100 runs:

| | Before | Full history | July unchanged |
| --- | --- | --- | --- |
| Spearman | 0.38 | 0.53 | 0.66 |
| Median error | −105 | −81 | −28 |
| Median \|error\| | 229 | 198 | 150 |
| Invite Brier (base rate 0.184) | 0.181 | 0.159 | 0.273 |
| Inside p10–p90 | 59% | 49% | – |

One target date can't separate a model from luck, so the [rolling hindcast](#rolling-hindcast) replaces it as the gate.

## Rolling hindcast

`npm run hindcast-rolling [-- --origins 2026-06-01,… --months 4 --n 40 --workers N --setup full --oracle … --label name]` runs the season simulation from several past as-of dates and scores every checkpoint against Valve's published list that day. Local files only; about 5 minutes for the default 5 origins × 40 runs on 4 workers. `--compare a.json b.json` gives the paired CRPS difference of two saved runs with a bootstrap over rosters; `--report file.json` reprints one.

- **Origins** are published list dates whose checkpoints have clean data: 2026-06-01, 07-06, 08-03, 09-07 and 10-05. Placements are archived from 2026-01 only, so an earlier origin's checkpoint windows would miss prizes. Each runs to at most 4 lists ahead (`until` in `loadSeasonSetup`), which gives 14 origin–horizon pairs.
- **Cohorts** are fixed at as-of from that day's published list: ranks 15–80 (the headline), 1–14 and 81–150. A roster's later points are those of the best-points ranked roster sharing 3 players, 0 when none is ranked. Choosing by the target's rank, as the single-date hindcast did, favours risers.
- **Truth** is Valve's published list at each checkpoint. Replaying the real matches through the same pipeline (the "matches" [oracle](#oracle-ladder)) reproduces it: Spearman 1.00, mean error 5–7 points.
- **Baselines:** persistence (as-of points), decay (the as-of matches alone, rerun at each checkpoint), and a regression per band and horizon from points at one list to points `h` lists later, fit on list pairs from 2025-09 (after Valve's last model change) that end by the origin.
- **Metrics:** Spearman (per origin and date, then averaged), MAE and median error of the p50, CRPS of the run samples (a point forecast's CRPS is its absolute error), p10–p90 coverage, and Brier of "inside the line": regional rank within the Singapore Major's invites per region (18 Europe, 9 Americas, 5 Asia), against persistence and the base rate.
- **Gate** on ranks 15–80 pooled over origins: CRPS below persistence overall and at every horizon, MAE no worse, Spearman at least persistence − 0.02, |median error| ≤ 30, 70–90% inside p10–p90, invite Brier below persistence. A model change is kept when paired CRPS improves with a bootstrap interval that excludes 0.
- **Workers** (`hindcast/hindcastPool.ts`, `hindcastWorker.ts`) load one origin's setup each, one at a time since loading is a setup's memory peak, and return the cohort's points and ranks per checkpoint.

**Full history, before value (2026-11-21, 2026-11-20 data, 40 runs, seed 1).** Ranks 15–80, pooled over origins:

| Horizon | n | Spearman sim / persistence | MAE sim / persistence | Median error sim / persistence | CRPS sim / persistence | Inside p10–p90 | Invite Brier sim / persistence / base |
| --- | --- | --- | --- | --- | --- | --- | --- |
| +1 month | 330 | 0.85 / 0.85 | 79 / 89 | −14 / 24 | 57 / 89 | 64% | 0.073 / 0.124 / 0.197 |
| +2 | 264 | 0.78 / 0.78 | 116 / 114 | −60 / 15 | 86 / 114 | 65% | 0.099 / 0.152 / 0.198 |
| +3 | 198 | 0.68 / 0.72 | 152 / 158 | −60 / 49 | 112 / 158 | 60% | 0.123 / 0.207 / 0.186 |
| +4 | 132 | 0.63 / 0.72 | 196 / 185 | −65 / 13 | 149 / 185 | 55% | 0.148 / 0.182 / 0.198 |
| All | 924 | 0.76 / 0.79 | 122 / 125 | −38 / 21 | 90 / 125 | 62% | 0.102 / 0.158 / 0.195 |

Ranks 1–14 and 81–150 beat persistence on every metric. **Gate: FAIL** on Spearman (by 0.01 past the slack), median error and coverage; CRPS, MAE and invites pass. The single-date failure was mostly the history bug. The shipped configuration ([value](#value-in-attendance) in VRS acceptance) moves the median error to −31 and little else (paired CRPS −0.3, 95% −2.3 to 1.5), and still fails the same checks raw; the [calibrated display](#calibrated-display) passes them out of sample. What's left:

- **Bias grows with horizon** and sits in ranks 31–50 (median error −39, −91, −112, −143 at +1 to +4 months, with 30–40% of outcomes above p90).
- **Region:** Asia runs high (+42 to +188) and Europe and the Americas low.
- **Ranges are too narrow** from the first month (64% inside, 24% above p90).

### Who attends

Places per team over each origin's horizon, real against the mean of 16 runs, by as-of rank (2026-11-22, 2026-11-20 data; scratch diagnostic, not a script). At 2026-07-06 → 2026-11-02:

| Ranks | LAN tier 1 | LAN tier 2 | LAN tier 3–4 | Online | Qualifier |
| --- | --- | --- | --- | --- | --- |
| 1–14 | 4.86 / 4.33 | 0.21 / 0.58 | 0.14 / 0.37 | 0.00 / 0.17 | 0.93 / 2.87 |
| 15–30 | 2.38 / 2.03 | 1.63 / 1.55 | 1.63 / 2.32 | 0.19 / 1.68 | 2.56 / 4.48 |
| 31–50 | 0.47 / 0.63 | 0.79 / 0.70 | 2.68 / 2.71 | 2.32 / 4.38 | 6.58 / 4.65 |
| 51–80 | 0.17 / 0.23 | 0.23 / 0.20 | 2.73 / 2.11 | 2.70 / 4.17 | 5.10 / 5.81 |

The other origins look the same. Three findings:

- **Band totals are right.** Ranks 31–50 get as many LAN places as they really play, and as many online plus qualifier places (8.9 against 8.9). The ranks 31–50 shortfall isn't a shortage of LANs.
- **Top teams were filling stand-in qualifiers.** The old draw ranked every team by one weighted key. By the autumn most lower teams had reached their online cap, so places a band couldn't fill went to whoever was left, ranks 1–14 included; one 15-team Americas stand-in qualifier got 9 top-14 teams. Splitting places by band first (see Draws above) cut ranks 1–14 to 1.3 qualifier places, against 0.9 real. Events left short per run didn't change (about 60 stand-ins and 30 others were already short). Rolling hindcast, paired against the shipped configuration: CRPS −0.8 for ranks 15–80 (95% −1.9 to 0.3), −0.2 for 1–14, +1.2 for 81–150 (−0.4 to 2.8); median error −31 → −24. Kept as a fix that costs nothing.
- **Which band peers go to LANs follows results.** Within ranks 15–80, a team's error rank-correlates with real minus simulated LAN places (−0.26, −0.34, −0.51 at the three origins). The worst misses, such as Eternal Fire, JiJieHao, Nemiga and fnatic, really played 3–6 LANs against 1.5–2.5 simulated. Past volume doesn't predict it ([habit volume](#value-in-attendance) adds nothing held out), so the likely reading is that teams which won their qualifiers both played more LANs and gained points. That is results, which the attendance oracle carries along with fields.

## Oracle ladder

Each rung replaces one part of the model with what happened (`oracle` in `loadSeasonSetup`), so the gaps between rungs say where the error comes from. All rungs use the rolling hindcast's origins and cohorts.

| Rung | `--oracle` | What's real |
| --- | --- | --- |
| L1 | `matches` | Every match after as-of, as played: the reproduction floor |
| L2 | `results` | Every match, pairing, field and prize; winners redrawn from the run's Elo paths (as a Bo3), simulated events off |
| L3 | `attendance` | The calendar and each event's real participants, on generic formats with simulated results |
| L4 | `calendar` | The calendar: every real ranked event to the last checkpoint, no projected editions or stand-ins; fields drawn |
| L5 | – | The full model |

Ranks 15–80, pooled over origins and horizons (40 runs):

| Rung | Spearman | MAE | Median error | CRPS | Inside p10–p90 | Invite Brier |
| --- | --- | --- | --- | --- | --- | --- |
| L1 matches (one origin, 2 months) | 1.00 | 5–7 | 0–2 | – | – | 0.000 |
| L2 results | 0.91 | 62 | −6 | 46 | 70% | 0.077 |
| L3 attendance | 0.81 | 100 | −8 | 75 | 66% | 0.096 |
| L4 calendar | 0.77 | 125 | −48 | 93 | 59% | 0.102 |
| L5 full, habit only | 0.76 | 122 | −37 | 91 | 61% | 0.103 |
| Persistence | 0.79 | 125 | +21 | 125 | – | 0.158 |

L3–L5 are habit only (`--value off`). In L3, an announced participant with no lineup in the last 200 days is left out and its place drawn; at first such teams dropped the whole event, and only 57–85 of about 300 real events per origin were simulated.

- **Results (L2) pass the gate** on every check, by a wide margin, and the regional biases vanish (Asia +11 to −4, Europe −4 to −23). L2 keeps the real match list, so a team's real progression (how many matches it got to play) leaks in: it's an upper bound for results, not a reachable target.
- **Calendar: nothing to gain.** The real calendar (L4) scores like the modelled one (L5): projected editions and stand-ins are as good as knowing which events happen.
- **Attendance is the lever.** Real participants (L3) against drawn ones (L4): paired CRPS −17.7 for ranks 15–80 (95% −23.2 to −12.3), −9.8 for 1–14 and 81–150. Real attendance also removes the bias (−48 → −8) and most of the ranks 31–50 shortfall.
- **Formats, prizes and progression** are the rest (L3 → L2, CRPS 75 → 46). Generic brackets and prize splits are a share of it; real progression is the other, and can't be had ahead of time.

## Realized gains

`npm run realized-gains [-- --from 2026-02-02]` measures, for each published list since `--from` and each roster ranked 1–150 on our reproduction of it, what every event the roster finished since the previous list added to its points: the one-team model's remove case on the real world (`withoutEvents`, mean error 0.65 in the [backtest](#backtest)). Each row also carries the roster's pre-event Elo and its field's (each team's first series there), prize pool, LAN, matches and wins. It writes `.cache/realized-gains.json` in about 20 s, from local files only. It is the reality the planner's "attend X, gain Y" is checked against, and the training data for a value model.

On 2026-11-20 data, 2026-02 to 2026-11: 1,680 roster-events, 1,646 with Elo for the team and its field.

| | Ranks 1–14 | 15–80 | 81–150 |
| --- | --- | --- | --- |
| LAN: n, mean gain | 199, 87 | 603, 67 | 207, 114 |
| Online: n, mean gain | 20, 17 | 336, 32 | 315, 39 |

The seed factors carry the gain (a LAN's seed part averages 119–181); head to head takes some back. Out of sample (fit to 2026-06, scored from 2026-07, 797 rows), what's known before an event explains little of what it's worth:

| Linear model of gain on | R² | Slope of realized on predicted |
| --- | --- | --- |
| LAN, log prize pool | 0.03 | 1.12 |
| + strength against the field's mean and its top 4 | 0.03 | 0.78 |
| + the team's points before | 0.23 | 0.93 |

Placement luck dominates any one event, and a team's existing points cap what it can add (−160 points of gain per 1,000 points held: only its top 10 results count, normalized against the top). A single event's gain is a poor value feature; strength against the field enters attendance [directly](#value-in-attendance) instead.

## Planner against reality

The optimizer and the focal planner rest on two things the season run supplies: who else plays each event, and what playing it is worth. `hindcast-rolling --planner` checks both against what happened. In every run, at every checkpoint, `cohortGains` scores what each event a cohort roster finished since the last checkpoint added to its points (the same remove case as [realized gains](#realized-gains), on the run's world; a relinked checkpoint loads a fresh world). The pairs are every cohort roster (ranks 1–150 at as-of) × every real event the runs simulated that finished in the window, joined to `.cache/realized-gains.json` by event and 3 shared players.

- **Attendance:** the share of runs the roster played the event, against whether it really did (Brier, log loss).
- **Gain:** where the roster really played it and did in 5 or more runs, the mean simulated gain against the realized one. The slope of realized on predicted should be near 1: the planner's choices are differences between these gains.

On 2026-11-20 data, 5 origins × 40 runs, 1–4 months:

| | Value on (shipped) | Value off |
| --- | --- | --- |
| Attendance pairs (really attended) | 34,800 (1,368) | 34,950 (1,369) |
| Brier (base rate 0.038) | 0.032 | 0.031 |
| Log loss | 0.141 | 0.138 |
| Mean odds, teams that went / the rest | 0.275 / 0.027 | 0.259 / 0.028 |
| Gain pairs | 683 | 683 |
| Mean gain, predicted / realized | 50 / 47 | 51 / 46 |
| Slope of realized on predicted (LAN, online) | 0.63 (0.58, 0.31) | 0.59 (0.53, 0.39) |
| Correlation | 0.37 | 0.35 |

- **Who attends:** the run gives a team that really went 10 times the odds of one that didn't, but its Brier only beats the base rate by 15%: most real attendances get odds under a third. Value doesn't change that.
- **What it's worth:** on average right (50 against 47), but too spread out: realized gains move about 0.6 points per point of predicted difference, and online gains barely track (slope 0.3). A recommended event worth 40 more points than another is worth about 25 more in reality. The [oracle ladder](#oracle-ladder) says why: drawn fields, generic formats and estimated prizes make each event's outcome more extreme for a team than real fields do.
- **Gate:** slope between 0.7 and 1.3. **Fail** at 0.63. The planner's rankings of schedules hold up; the size of the gaps it shows doesn't.

## Calibrated display

The rolling hindcast still fails on Spearman (by 0.01 past the slack) and coverage, so the shown numbers are calibrated on it, the guardrail chosen for when structural fixes don't close the gap. `hindcast-rolling --calibrate run.json` fits, per today's rank band (1–14, 15–80, 81–150; unranked and lower take the last) and months ahead:

- **λ**, the weight on the simulated p50 against today's points that minimizes absolute error;
- **widen**, the least factor on p10–p90 around the new centre that covers 80% of outcomes;
- a linear map for Major invite shares, fit by least squares on "inside the line".

It writes `data/sim/season-calibration.json` (committed). `simulate-season` applies it to `standings.json` (points, and global and regional ranks by the same transform from today's ranks, which the hindcast doesn't check separately) and to every invite share in team files (`rules`, recommended schedules and their `inviteCi`, the subset table, `optimal` gains); `plan-schedule` applies it to its invite odds and their differences. Searches run on raw runs. `index.json` names the run it came from. Beyond 4 months the last horizon's factors apply.

Fit on the shipped configuration (2,100 rows):

| Band | λ at +1 / +2 / +3 / +4 months | Widen |
| --- | --- | --- |
| 1–14 | 0.8 / 0.35 / 0.55 / 0.45 | 1.3 / 1.15 / 1.1 / 1 |
| 15–80 | 0.85 / 0.55 / 0.6 / 0.35 | 1.45 / 1.55 / 1.7 / 1.7 |
| 81–150 | 0.85 / 0.95 / 1 / 0.85 | 2 / 1.7 / 1.8 / 2.55 |

Invites: 0.016 + 0.947 × share, so a 0% or 100% simulated share shows as 1.6% or 96%; on the hindcast, simulated 0% came true 4% of the time and 99% came true 92–96%. Refit on `quota-draw` after the [band-first draw](#who-attends); the table and check before it (`planner-offers`) were within 0.01 Spearman and 2 MAE.

**Check, one origin left out at a time** (fit on the other four, scored on it), ranks 15–80:

| | Calibrated | Raw | Persistence |
| --- | --- | --- | --- |
| Spearman | 0.787 | 0.757 | 0.785 |
| MAE | 119 | 120 | 125 |
| Median error | −3 | −24 | +21 |
| Inside p10–p90 | 79% | 61% | – |

Ranks 1–14: inside 80%, MAE 112 against 115 for persistence; 81–150: 79%, MAE 137 against 158. Invite Brier, left out by origin: 0.0558 raw, 0.0556 calibrated. The calibrated numbers pass every check of the gate out of sample. Shrinking toward today concedes that past two months, mid-table projections carry little beyond today's standings and the simulation's direction.

## Accuracy review

Reviewed 2026-11-22 on 2026-11-20 data. The engine checks out:
- the exact rerun matches `computeStandings` (50 of 50), and real matches replayed through a season run reproduce Valve's lists (Spearman 1.00, 5–7 points);
- one-team errors are inside their gates;
- planner regret is 0 against exhaustive search;
- the planner's invite cutoff matches `allocateInvites`.

What the site shows, against real seasons ([rolling hindcast](#rolling-hindcast), 5 origins, 1–4 months):

1. **Raw projections beat persistence on CRPS, MAE and invites, not on order or range.** Ranks 15–80: CRPS 90 against 125, invite Brier 0.102 against 0.158, but Spearman 0.76 against 0.79, median error −24, 61% inside p10–p90. The [calibrated display](#calibrated-display) passes every check out of sample (Spearman 0.787, 79% inside). The old −178 single-date failure was mostly [starved history](#hindcast).
2. **Who attends is the lever.** Real participants instead of drawn ones cut CRPS by 18 for ranks 15–80; the real calendar instead of the modelled one cuts nothing ([oracle ladder](#oracle-ladder)). Ranks 31–50 still run 100–200 points low at 2–4 months. Their band totals of LAN places are right; which band peers get them tracks who won qualifiers, which neither [value](#value-in-attendance) nor past volume predicts ([who attends](#who-attends)).
3. **Event gains are too spread.** Realized gains move about 0.6 per point of simulated difference ([planner against reality](#planner-against-reality)): rankings of schedules hold, the gaps shown don't. The gain figures in "why" and the plan view aren't calibrated yet.
4. **Activity is back near habit.** With full history, ranks 21–250 play 1.04–1.24× habit over the next 30 days and 1.3–1.4× in days 60–90 (2026-11-19 data, CI shape). The 1.9–2.4× of 2026-11-20 was habits computed on 190 days divided by 365.
5. **Relinks make every run slow.** About 5 inexact reruns per run (see Known limits under [Season simulation](#season-simulation)), and every exact re-score at the target falls back to the full model. A run takes about 11 s per worker instead of 2.5 s. Scaled from a 20-run sample on 3 workers, the nightly's 300 runs and 30 re-scores come to about 36 minutes, over the step's 30-minute timeout, so the step would keep yesterday's files. Not fixed.
6. **The nightly's exact invite share comes from 30 runs**, with a Wilson interval of about ±17 points, now shown next to it.
7. **Qualifier series calibration** is fine: 2026 slope 0.93 ([simulator.md](simulator.md)). High qualifying odds such as Cluj's come from the field, not Elo.

## Season simulation

`npm run simulate-season [-- --season-n 300] [--seed 1] [--workers N] [--rescore-n 30] [--impact-check-n 20] [--out <dir>]` plays the catalog's events from Elo up to the next Major invite snapshot. It reruns Valve's model at every VRS publication date along the way, and writes `public/data/sim/season/` for `/vrs-sim`. It reads local files only. This is feature 2 of the spec. The [schedule optimizer](#schedule-optimizer) and [event impact](#event-impact) read the same runs.

**Workers** (`seasonPool.ts`, `seasonWorker.ts`, `seasonShard.ts`). Run r goes to worker r mod W. Each worker loads the setup once, about 7 s, and posts each run's season tally back. The main thread merges those in run order, so every output file is byte-identical for any W apart from `generatedAt`. `--workers` defaults to the core count minus one, up to 8, and no more than memory allows (see [Memory](#schedule-optimizer)). `--workers 1` runs in-process.

**Nightly.** The `Update data` workflow runs `npm run simulate-season` after `npm run simulate`, with default flags. On the 4-core, 16 GB runner that's 3 workers. The step has a 30-minute timeout and `continue-on-error`, so a failure leaves yesterday's season files in place and doesn't block the rest of the data.

**Setup** (`seasonSetup.ts`, `loadSeasonSetup`):

- **Target.** The first `invites-*.json` snapshot after as-of, today the FiRe Major Buenos Aires at 2027-04-05 (estimated).
- **Checkpoints** (`publicationDates`). The first Monday of each month after as-of, through the target. A month with a vendored `invitation/` list uses that list's date. One world per checkpoint is loaded once with `windowEndsAtPull` and shared by every run.
- **Catalog.** `scope: "all"` with `learnsFields`, built from hand-written configs after `resolveParticipants`, so a Major whose stages come from a published snapshot has a fixed field. Events ending before as-of are dropped. `loadSeasonSetup({ learned: false, scope: "lan" })` gives the old LAN-only, deterministic setup.
- **Today.** `public/data/vrs/live.json`, else Valve's latest published list. Every published list up to as-of is loaded once, for past-edition ranks and for slot months.
- **Lineups.** Only teams whose lineup shares 3 players with today's top 80 get their current Liquipedia squad (`preferSquads`); the rest keep their last-played lineup, since a swapped lineup relinks. A current squad that fails `lineupKeepsLinks` at any checkpoint also keeps its last-played lineup, with a warning. On 2026-11-20 data that's FUT and Nuclear TigeRES.
- **Field and activity models**, [above](#field-and-activity-models), fitted at setup.

**Which events play.** A catalog event is simulated when the catalog marks it simulated and it starts before the target. A generic event already under way is simulated only when `liveFormat` can read what's left from its matches: either a recognized bracket format with its draw, or a drawn playoff bracket after every other match is played, with each eliminated team's recorded placement (`settled`). Otherwise (a group stage still running, say) it's skipped, since a generic bracket can't pick up the real pairings. The hindcast skips all of them. Entry stages must be either all drawn or all open, and every announced team needs a match history or all five players on its participant row (`addAnnouncedLineups`; the hindcast skips this). Open entry stages are sized from their bracket seeds, or split the field evenly when unsized. `listMonth` is the latest VRS slot month, of the event's rule or its learned slot mix, that still has open slots.

**One run** (`runSeason`; run `r` uses `makeRng(runSeed(seed, r))` for its rating paths, and per-event streams for draws and play, so any run can be regenerated alone):

1. One rating path per team (`Predictor.resample`) over every event's horizon.
2. Published lists resolve the fields of events whose `listMonth` has already been published.
3. Events and checkpoints go in date order. An event starting on a checkpoint's day plays after it.
   - **Checkpoint:** `rerun` the checkpoint's world with the run's simulated matches so far. If the rerun is inexact, fall back to `computeStandings`. Record the standings, turn them into that month's list, and resolve every event whose `listMonth` is now out.
   - **Event:** resolve its field if no list did. Play it with `runEvent`, with the field snaked across entry stages (1→A, 2→B, 3→B, 4→A). Append `simulationDelta` to the run's matches. An event already under way keeps its played matches as locks, and they stay in the base.

`simulationDelta` applies Valve's ranked rule as `buildMatchdata` does (`isRankedMatch`): every match of an unranked event is `valveRanked: false`, and so is a Bo1 elimination match in a round of more than 8 matches, or in any round of a "Tier 2 Qualifier". A qualifier's prize rows carry `qualifiedEvents: [target]`, so Valve adds half the target's prize pool (capped at $1M) once the target is finished.

Fields and runs use one name per team (`canonical`). Matchdata keys teams by `teamAliases` targets ("Vitality"), Liquipedia by pages ("Team Vitality"), and several pages can alias one id. The name kept is the alias page with the most recent Elo match, or a renamed team's current page. Without this, the same team could fill two slots. Some aliases are keyed by a team template ("33 2025" → "BET-M"), so the template is mapped to its page ("33") both ways: the page resolves to the matchdata id, and the id is named after the page. Before this, 33 was named "33 2025", found no Elo lineage, and took the unrated fallback.

**Attendance** (`attendance.ts`, `resolveField`):

- Announced teams are fixed. Each announced row's `qualifier` says which slot it fills (`announcedSlots`), so only the rest are open.
- A VRS slot walks its list from `startRank`: the global list by global rank, a region by regional rank. North and South America split the Americas list by the majority of the lineup's player countries.
- A team declines, and the slot passes down, when:
  - the event clashes with one it's already in (`conflicts`: two LANs need 2 clear days within a region, 4 across regions or with an unknown region; an online event clashes with a LAN only on shared days, and with other online events never);
  - it already holds its LAN cap, or for an online event its online cap ([`capsFor`](#field-and-activity-models); without learned fields, the average-volume LAN cap and no online cap), or the event would make a day with more than `ONLINE_CONCURRENCY` (2) online events (`fits`);
  - the event is a Valve Tier 2 tournament and the team is in the global top 12 (Tournament Operation Requirements §3.8.4). The tier is Liquipedia's `publishertier` ("Tier 2"); "Tier 1" and "Wildcard" events have no such limit. Liquipedia's own tier is the fallback only when `publishertier` is missing.
  - with learned fields, by chance: see [Draws](#field-and-activity-models).
- A qualifier slot a simulated event feeds takes that event's finishers ([qualifier links](#qualifier-links)).
- Other qualifier slots, and slots no rule explains, are drawn by the field model. Without it, qualifier slots take the best-ranked remaining roster on the qualifier's list (the label's region, else the event's, else global), and an event with unexplained slots isn't simulated.
- Seeds follow global rank on the latest list.
- When the lists can't fill every slot, the event isn't played in that run (`shortRuns`).

Commitments start with every announced and drawn field. Events resolve in list order, so an earlier list's event claims teams first. PGL Łódź (December list) takes the top teams before BLAST Open Spring (January list), which overlaps it. Its field comes mostly from outside the top 10.

**Rosters.** A roster is mapped to a team page through the lineup (`latestLineups` plus `preferSquads`) that shares at least 3 players with it. Results are tallied under a stable id: today's roster sharing 3 or more players, else the roster's own key. Valve gives a roster a new `rosterKey` when a new lineup links into it, so the raw key would split one team across checkpoints.

**Volume baselines** (`schedule.ts`, `volumeBaselines`). LAN events per team over the last 180 days for today's top 40, with a Major's stages counted once, at p25 / p50 / p75. They're scaled to the as-of → target horizon. p75 is the floor of every team's LAN cap; without learned fields, p50 is everyone's cap.

**Activity check.** The script prints, per rank band, the events per team (simulated) against habit in two 30-day windows: the next 30 days, mostly listed events, and days 60–90, where only projected editions fill in. Before projections, the first window was 0.48–0.94 of habit: the catalog only has what Liquipedia lists, and generic events already under way (ESEA, CCT Series 14) are skipped. With them, see below.

**Outputs.**

- `index.json`: target, checkpoints, run count, inexact reruns, volume baselines, unmatched top-80 rosters, and the calendar. Each event has dates, location, tier, prize pool and source, `assumed`, `simulated` or the reason it isn't, `shortRuns`, `fedBy` (the simulated events that fill its qualifier slots), and its field: the 24 likeliest teams for tier 1 events and 10 for the rest, with attendance share, usual source and win share.
- `standings.json`: rosters in the global top 60 today or at p50 at any checkpoint. Each has today's points and ranks, and per checkpoint points, global rank and regional rank at p10 / p50 / p90 plus the share of runs it's ranked. Unranked runs count as 0 points and as no rank, which is null in a percentile.
- The script refuses to write over 1 MB.
- **Calendar on `/events`** (`EventList` in `src/pages/EventOdds.tsx`, `src/components/EventField.tsx`). Each row shows the dates, one meta line (kind, tier, region, prize pool, bracket), at most one status chip and, for upcoming events, the ten likeliest winners from `field`, faded when they attend in under half of runs. The chip is, in order of priority, `projected` with its chance, `not simulated` with the reason in its tooltip, or `estimated` for anything in `assumed`.
- **Budget:** at most 1 MB, and about 15 minutes for the nightly's 300 runs on 3 workers, inside the step's 30-minute timeout.

**Assumptions**, also stated on the page:

- Listed events, projected editions of recurring series, and anonymous stand-ins for events Liquipedia will list later, at the recent rate, add results.
- Open fields, the winners of qualifiers the run doesn't play, and who accepts an invite are drawn the way past editions went, not known, with teams' history at a series, an organizer or at home weighing in. A qualifier the run plays sends its own finishers.
- A schedule may include LANs with an assumed format and an assumed invitation.
- Announced attendance at later events is a commitment, even when a list run would have passed the team over.

**First run (2026-11-17, as-of 2026-11-12, 300 runs, seed 1).**

- The run simulated 7 of the 48 catalog LANs: BLAST Rivals Fall (under way), the Singapore Major, PGL Bucharest, PGL Cluj-Napoca, ESL Pro League S25, PGL Łódź and BLAST Open Spring.
- Checkpoints were 2026-12-07, 2027-01-04, 2027-02-01, 2027-03-01 and 2027-04-05.
- The volume cap was 6 LANs (p25 / p50 / p75 6 / 6 / 7 over 144 days). Only Luminosity, among the top 80, has no team page.
- It took 293 s, about 6 s of loading and then about 1 s per run, mostly the inexact first checkpoint (below). The output is 98 KB.
- At the target, regional ranks roughly agree with `npm run simulate`'s invite projection on the same snapshot. MOUZ is 2nd in Europe, Vitality 3rd and NaVi 5th (4th there). FURIA and The MongolZ are 1st in the Americas and Asia in both.

**With learned fields (2026-11-18, as-of 2026-11-12, 300 runs, seed 1, 3 workers).**

- 64 of 87 catalog events simulated, against 7 before. 214 unranked teams are drawable and 87 teams are kept out of draws to avoid relinks.
- 6 min 37 s in all: 257 s of season runs (about 2.5 s per run per worker), 131 s of exact re-scores. Output is 556 KB.
- The only inexact rerun is still FUT's, once per run. Before the drawable check, low-ranked teams' lineups relinked rosters in 63% of checkpoints.
- The optimizer's estimate error first rose to a mean of 7.9 and a p95 of 20.3 points (n 66), from 0.43 and 2.9, and regret to a mean of 1.0 and a max of 31.6.
  - **Cause.** Learned acceptance lets lists pass further down, so mid-table teams reach about 3 tier-1 LANs per run they didn't play. Replays went from 4.8k to 53k, and most recommended schedules add 1–2 events by replay.
  - **Why replays hurt.** A replay differed from the run far beyond the one team. It used its own stream, so every series was redrawn. Its field was re-sorted by rank. And the forced team shifted the shared field-draw sequence, which changed 3.7 more teams on average and up to 26. The exact re-score swaps in that whole replay, and the one-team estimate can't see any of it.
  - **Fix.** Per-team field draws, reach fields in the real seed order, and per-series streams (above).
  - **Decomposition** (20 runs, per run, schedules that add 1–2 events, n about 1,190). *Graft* keeps the real event and grafts in only the team's replayed matches and prize:

    | Mean per-run gap, points | Before | After |
    | --- | --- | --- |
    | Estimate vs graft (one-team model error) | 10.1 | 4.4 |
    | Graft vs exact (replay noise) | 23.0 | 17.0 |
    | Mean exact − estimate (bias) | +4.1 | −1.9 |

    The remaining noise is real: past the team's first match, Swiss pairings change, and opponents' prize and ratings at the event feed into the team's points. It averages out over runs.
  - **After the fix** (300 runs): estimate error mean 3.6 and p95 8.1 (n 66), inside the backtest's add gate. Regret mean 0.25 and max 14.4. The max is MIBR, whose points pick scores 14 below its invite pick exactly. The run took 6 min 32 s and wrote 555 KB.

**With projected editions (2026-11-18, as-of 2026-11-12, 300 runs, seed 1, 3 workers).**

- 194 of 220 calendar events simulated: 64 of the 87 catalog events as before, plus 130 of the 133 projected editions (3 start after the target). A run plays each projected one with its category's chance (0.32–0.62).
- 4:20 of season runs and 2:23 of exact re-scores, against 4:13 and 2:10 without projections: the [rerun index](#exact-rerun-valveworldts) paid for the extra matches. Output 825 KB.
- Optimizer estimate error mean 2.8, p95 6.7 (n 64); regret mean 0.27, max 15.9. Impact check mean 2.2, p95 8.9 (n 120).
- Activity, simulated / habit by band (1–10, 11–20, 21–35, 36–60, 61–100, 101–150, 151–250, 251+):

  | Window | Before projections | With projections |
  | --- | --- | --- |
  | Days 0–30 | 0.70, 0.63, 0.69, 0.80, 0.69, 0.51, 0.48, 0.94 | 0.70, 0.63, 0.88, 1.01, 0.93, 0.68, 0.62, 1.26 |
  | Days 60–90 | not printed | 1.12, 0.81, 0.74, 0.65, 0.63, 0.62, 0.53, 0.87 |

  Ranks 21–100 reach habit in the next 30 days. Further out, mid-table teams sit at about 0.6: projections cover two thirds of the editions of series they project, but most ranked editions mid-table teams play are one-offs (tier 4 LANs, qualifiers of single events) that no cadence predicts. The 0.8–1.2 the plan hoped for isn't reached past the listing horizon.

**With stand-ins, assumed invites and affinity (2026-11-18, as-of 2026-11-12, 300 runs, seed 1, 3 workers): over budget, nothing written.**

- 429 of 455 calendar events simulated, about 5,800 simulated matches a run against 3,100 without stand-ins.
- 529 s of season runs and 595 s of exact re-scores (5,550 jobs), about 19 minutes in all against 6:43 before. Per run in one process: 1.9 s of season, 3.1 s of optimizer. A 12-event universe took 13 + 9 minutes.
- Output 1.26 MB (index 399 KB, teams 568 KB, impact 228 KB), over the script's 1 MB budget.
- Optimizer estimate error mean 1.9, p95 5.3 (n 111); regret mean 0.18, max 3.0.
- Activity, simulated / habit, overshoots: days 0–30 at 0.67–1.35 for ranks 1–250, days 60–90 at 1.27–2.46. Monthly event counts match 2026's, but every slot goes to the drawable pool (about 580 teams plus 214 active unranked), while real events also draw teams outside it, so each pool team plays more than it used to. Habits also trail 2026's growth.

**With qualifier links and the budget trims (2026-11-18, as-of 2026-11-12, 300 runs, seed 1, 3 workers): within budget.**

- **Trims:**
  - field rows cut to 10 below tier 1;
  - `--rescore-n` 30;
  - the schedule subset table in whole points and invite shares to 0.01;
  - impact rows only for teams attending at least 1% of runs.
- **Time:** about 13 minutes, of which 470 s of season runs (47,409 of them qualifier replays for the odds) and 298 s of exact re-scores (3,240 jobs).
- **Output:** 983 KB written. It took four runs to fit: 1.14, 1.07, 1.01 and 1.006 MB before the last trim.
- **Optimizer:** estimate error mean 2.9 and p95 7.9 (n 108); regret mean 0.2, max 3.4.
- **Linked slots:** filled by their feeders' finishers in every run for listed events. For projected CCT and NODWIN editions in March the share falls to 0.26–0.57. By then teams near their online cap can't take the place, so it's drawn.
- **Qualifying odds** for mid-table teams, share of entered runs:

  | Event | Through | Qualifies |
  | --- | --- | --- |
  | PGL Cluj-Napoca | its closed qualifier | 0.40–0.84 |
  | ESL Pro League S25 | ECL S52 Europe | 0.13–0.22 |
  | PGL Łódź | its Qualifier, or the opens before it | 0.06–0.31 |

  Cluj's run high: 8 teams for 2 places, and Elo below tier 1 is overconfident (see the planner's risks).
- **Activity is unchanged from the run before:** days 60–90 at 1.16–1.44 for ranks 1–150.

**With qualifiers as route options and trip cost (2026-12-21, as-of 2026-12-20, 300 runs, 4 workers): within budget.**

- **Time:** 154 s of season runs and 249 s of exact re-scores, against 151 s and 222 s before. One-team scores went from 658,111 to 1,064,462, and 53,680 replays were qualifiers.
- **Output:** 836 KB, up from 739 KB, of the 1.2 MB budget.
- **Optimizer:** estimate error mean 3.0 and p95 7.8 (n 122); regret mean 0.4, max 22.9. The max is Spirit at the low count, between two invite-only schedules compared over 30 runs, so qualifiers didn't cause it.
- **Routes:** 28 of 58 default routes hold a qualifier-only event (BLAST Bounty Season 1 or PGL Łódź).
- **Trip cost changed 10 of 58 Expected routes.** Astralis (IEM Kraków) and Nemiga (PGL Łódź) move to BLAST Open Singapore, $8.5k against $20.3k. The other 8 mostly swap LANs the team almost never attends. This was the first version, at every tier.
- **Rerun with the trip weight below tier 1 only:** 154 s and 262 s, 845 KB. Against the all-tier rule on the same output, 8 of 58 Expected routes change, and no Major-odds or points route does. Astralis gets IEM Kraków back and Nemiga PGL Łódź. Against no trip cost at all, 5 change.
- **Stale duplicate removed (2026-12-21):** the `blast-open-spring-2027` config pointed at `BLAST/Open/2027/Spring`, which is no longer in the fetched data, and BLAST Open Singapore covers the same dates. Earlier results here that name BLAST Open Spring had both simulated.

**Known limits:**

- Reruns are still inexact in every run on 2026-11-20 data, about 5 per run, at every checkpoint including the target. The cause is teams announced at upcoming events whose own lineups relink Valve rosters: Sökerorg, 5dads and 100RA, and Young TigeRES, which shares 3 players with Nuclear TigeRES. Announced teams can't be left out of their fields, and Valve's model really would relink them, so the fallback to `computeStandings` is correct. It costs about 0.8 s per rerun, and every exact re-score at the target falls back too. FUT's squad caused this before 2026-11-20; the squad check above fixed it.

## Event impact

Feature 1 of the spec. For each simulated event with a config (`impactEvents`), which is every event with a page that shows it, it gives each team's VRS points change by placement: "if Vitality win, how many points do they gain?" It runs inside `simulate-season` on the same runs (`impact.ts`, wired in `seasonShard.ts`). It isn't in `npm run simulate`, because only the season run reruns Valve's model at every publication date with the catalog LANs in between.

**Per run:**

1. The event's checkpoint is the first publication date after it ends (`impactCheckpoint`). Events ending after the target have none.
2. At that checkpoint, `freeze` the run's rerun. When the rerun is inexact, freeze a world freshly loaded from the run's full input instead (`fullLoads` in `index.json`). Today that happens in every run at 2026-12-07, because of the FUT relink above.
3. Find each field team's roster through the event's matches in the rerun state (`teamIdOf` on the simulator team). Then `eventImpact` scores the roster's ledger with `withoutEvents` and `scoreTeam`. The change is the frozen points minus that score. The *starting-value* part is the change in the seed rating; *head to head* is the rest.
4. Tally by team and placement. Tallies merge in run order like the season tally.

**Check** (`--impact-check-n`, default 20 runs). For one random field team per event and run, an exact `rerun` at the checkpoint drops that team's matches at the event (and with them its prize) and compares the exact change with the one-team change. The checkpoint's delta is rebuilt from the run's events that started by that date. A debug pass showed the rebuilt "with" points are identical to the run's.

**Outputs.**

- `impact/<slug>.json`: checkpoint, run count, check error, and per team the attendance share, mean change, and per placement the share, run count, change and its two parts.
- `index.json` `impact`: events with a file, the check's error stats and `fullLoads`.
- Placements with under 20 runs are faded on the page.

**First run (2026-11-17, 50 runs, seed 1).**

- All 7 simulated LANs got a file.
- The check error is a mean of 3.0 and a p95 of 11.5 points (n 120). That's within the gate's ≤ 5 / ≤ 15, but above the backtest's remove case (0.65). A whole simulated LAN is worth 100–400 points to a team, more than most real events the backtest removed, and the one-team error grows with the size of the change.
- Every team that both won and finished second gains more from winning wherever both placements had more than 5 runs. The exceptions all come from 1–5 runs.
- The run took 57 s on 4 workers, against about 45 s without impact. Most of the extra is the full load at the first checkpoint.

**Known limits:**

- The change is measured against the same run without the event. Other teams' results at that event stay in their ledgers, and later events still happen.
- Placement averages are noisy below a few dozen runs. At 300 runs the long-shot placements still are, which is why the low-confidence fade exists.

## Schedule optimizer

Feature 3 of the spec. For each of today's top-60 rosters, it finds the LAN schedule that maximizes expected points at the target snapshot, or Major invite odds, at low, average and high volume. It runs inside `simulate-season` on the same runs. The code is `optimizer.ts`, plus `src/sim/schedule.ts` for conflicts and subset enumeration, which the site shares.

**Choices.** A team's *universe* (`teamUniverse`) is every simulated LAN that hasn't started where it's announced or that has open slots: a known invite rule, a learned slot mix, or a field the model draws. That includes generic events with an assumed format and projected editions; unannounced stand-ins and online events are left out. An open slot is one the team could ask its organizer for, when the organizer would plausibly say yes (`welcomes`): at least half of past open attendees (`WELCOME_SHARE`) ranked in the team's band or below. Then `reach` puts it in an open slot, even past qualifier slots; otherwise it can only qualify, which is a choice when a simulated feeder is linked (see *Qualifiers* below). The Teams tab marks candidates "projected" and "assumed invite" (reached through an open slot in most runs). Before the runs, an event only enters the universe when the team could plausibly get a place (`canEnterEvent` in `attendance.ts`). A VRS slot on a list the team is on (Global, its region or subregion) always lets it in. Otherwise, when the event has a field model, its band must be welcome, the top-12 rule mustn't bar it, and the event must draw at least 10% of its field from other regions when the team is from one (`MIN_CROSS_REGION`). These gates hold whether or not the event has a parsed invite rule: before 2026-12-20 any rule skipped them, which offered Imperial (South America) a place at CyberClash Season 3 in Almaty, a field 97.5% from Europe. The field draw applies the same cross-region floor to forced teams (`tooFarAway`). The universe is capped at 10 events: Majors first, then announced, then by prize pool. With assumed invites nearly every top-60 team filled 12, which cost 69,760 scored subsets a run instead of about 1,440. At 10 it's about 22,000. Events already under way that it plays are *committed*: they're kept in every schedule and count toward the cap. Every subset of the universe with no travel-buffer conflict and at most `max(high, habit.high) − committed` events is scored, where `habit.high` is the team's own p90 LAN count. An invited team always plays the Major (see below). `feasibleMasks` keeps 32-bit masks for this universe; `feasibleSets` returns index arrays with separate LAN and online caps for larger option lists.

**Qualifiers** (2026-12-21). An event the team can only reach through its simulated online feeders is a choice too, at most two per team by the odds of getting in (`MAX_QUALIFIERS`). It takes one of the schedule's LAN places in every run, since it holds the dates, and nothing replaces it after a failure. Per run it adds:

| Run | Added to the ledger |
| --- | --- |
| The team qualified and played it | Those matches |
| The replay qualifies | The feeders' matches and the main event's |
| The replay fails | The feeders' matches only, finish `DNQ` |
| No feeder it can enter | Nothing |

- An event with both an invite and a feeder stays one candidate: the invite in runs that give one, the qualifier in the rest. A place `reach` draws in a qualifier slot is neither; the team still has to come through the feeders.
- A schedule can't hold a qualifier-only event with a LAN that clashes with its feeder. Only the direct feeders' dates are checked, not an open qualifier's behind them.
- A feeder's results count toward a later invite cutoff only once its main event has started.
- Points off the played path carry the one-team model's usual error; a path the run itself played matches the exact rerun.

**Majors are mandatory.** A team in a Major's field never gets a schedule without it, whatever skipping would score:
- An upcoming Major is a `required` bit in every mask and raises a cap that's too small to hold it.
- A Major's dates, plus the travel buffer, are blocked, under way or not. Open events that clash with it aren't choices. Announced ones stay candidates, so they're taken out of the ledger and show under "drops announced", but no schedule takes them.
- "Alone" gains are against the schedule holding only the required events. The Major itself has points alone (`why`), but no invite gain, since there's no schedule without it to compare.
- The Teams tab keeps it in every route and offers no way to remove it.
- The season rules and the focal planner already held it: both commit every announced team before choosing anything else.

**Per run** (`optimizeRun`), after the season run:

1. Freeze the target checkpoint's rerun. When it's inexact, load a world from the run's full input and rerun that instead (`inexactTargets`).
2. Find the team's roster with `findRoster` on its lineup, and take its ledger without every universe event it played.
3. Build one ledger fragment per universe event:
   - **Played this run:** its own matches and prize, cut from the frozen ledger.
   - **Not played, but reachable:** `reach(team)` from the season run gives the field the event would have had if the team took a slot, with the lists and commitments as they stood when it resolved, and the Tournament Operation Requirements kept. Usually that means displacing the last invitee. The event is replayed with that field under the run's rating path, on the run's own per-series streams for the event (`"play|slug"`). Matchups the team doesn't touch come out as the run played them, so the exact re-score, which swaps in the whole replay, differs from the run only along the team's path. The team's ranked matches go in through `withEvent`, once per Valve event, so a split Major works. An event where none of its matches is ranked adds nothing, prize included, because Valve records prize participation only from loaded matches.
   - **Unreachable:** choosing it adds nothing.
4. Score every subset with `scoreTeam(…, { rank: false })`.
5. **Invite check.** The team is invited when it's ranked, intact and region-eligible, and fewer eligible rosters in its region have more points than it has slots. The slots are the previous Major's Stage 3 and 2 slots from this run's simulated Major, plus Stage 1. This is `allocateInvites` (any stage) by binary search, tested equal. Other rosters' points are frozen, without the one-team model's seed-range shift.

**Pick** (`pickSchedules`). These schedules feed the exact re-score and the optimizer's error stats; the site shows [routes](#routes) instead.
- Candidates are announced events plus events reachable in at least 10% of runs.
- An event the team only ever reaches through a qualifier slot with no simulated feeder is listed under "requires qualifying" and left out.
- For each volume cap, the points goal takes the best mean, and the invite goal the best invite share, with ties broken by mean.
- Duplicates merge, so there are at most 6 schedules.

**Exact re-score.** The recommended schedules are rerun exactly on the first `--rescore-n` runs (30; 50 before the nightly hit its time budget), on the worker that played each run. It still holds that run's delta and replays. The schedule's delta (`scheduleDelta`):
- drops the team's matches and prize row from events it played and didn't choose;
- swaps in the full replay for events it chose but didn't play, a qualifier's feeders included.

The **rules** row is the same runs under the season's own attendance rules. `index.json` carries `optimizer.estimateError`, the gap in mean points between exact and one-team over the same runs. It also carries `optimizer.regret`, the best exact mean among a team's re-scored schedules within a cap minus the recommended one's.

**Outputs.**
- `teams/<team>.json` per team, where `<team>` is the page with spaces as `_`. Each holds:
  - candidates with reach and attend shares, `tier`, `generic`, `projected` (chance), `assumedInvite`, `trip` (estimated USD, nearest $100), and for linked qualifiers `qualify` (entered, qualified, feeders) and `viaQualifier`; committed events and "requires qualifying";
  - `tripWeight`, the fitted [trip weight](#value-in-attendance), or 0 when it misses its gate;
  - `habit`: the team's own p10, mean and p90 LAN count up to the target (`lanHabit`);
  - `expected`: points and invite odds under the season's attendance rules, over all runs, so it compares with `subsets`. The rules row covers only the re-scored runs;
  - the rules row;
  - the recommended schedules, with exact and one-team numbers;
  - every feasible candidate subset within the mask cap (required Majors included) as `[mask, mean, p10, p90, invite]`. Every route on the site comes from this table.
  - each recommended schedule's exact invite share with a Wilson 95% interval (`exact.inviteCi`). From 30 runs it spans about ±17 points near even odds, so a smaller gap between exact and estimate is noise;
  - each candidate's `why` ([below](#why-one-event-beats-another)).
- `index.json` lists the teams under `schedules`.

### Routes

The Teams tab shows one route per team. `src/sim/route.ts` picks it from `subsets`, and `simulate-season` uses the same code for the event-page flags, so the two agree.

| Goal | Route at a given LAN count (events under way included) |
| --- | --- |
| `invite` (default) | Highest Major odds. Subsets within 1 point of the best count as tied, and most points wins, so a safe team gets a points route. |
| `points` | Highest mean points. |
| `expected` | The LANs the team attends most often under the season rules, favouring cheaper trips below tier 1: the highest sum of logit(attend), plus `tripWeight` × (trip − the team's mean trip below tier 1) / $10k for events below tier 1. |

- **LAN count.** The default is the team's usual count (`habit.average`), or the nearest feasible one.
- **Borderline teams.** With 10–90% Major odds at the usual count, the default moves to another count within the team's own p10–p90 if that adds at least 3 points of odds. Among counts within 1 point of the best, it takes the one nearest the usual. The page says when a team was moved.
- **Optimal against expected.** The simulated field never follows the optimal route. Rivals attend by learned habit, affinity and slot acceptance, and "vs expected" compares the shown route with the same team under those rules. Full runs also include unlisted events and adapt to each run's invites, so the `expected` route's own numbers don't match `expected` exactly. Prize money, club share and organizer loyalty don't move any route ([tested and rejected](#value-in-attendance)).
- **Trip cost.** Only `expected` uses it, and only below tier 1; a candidate without a `tier` counts as below. Trips are centred on the team's own candidates below tier 1, so they change which LANs it picks and not how many; an unknown trip counts as average. The other two goals show the cost and ignore it. "Est. travel" counts a qualifier's trip by its odds of qualifying. Whether an organizer pays isn't known.
- **Editing.** Adding an event that clashes, or whose qualifier does, swaps the clashing ones out. Any edit makes it a custom schedule, and Reset goes back.
- **URL.** `?goal=`, `?lans=` and `?picks=` (event slugs; unknown ones are ignored). Defaults are left out.
- **Not shown.** Online events as choices need the [focal planner](#focal-planner), which can't score arbitrary edits. Points are raw simulation means, without the Standings tab's calibration.

### Why one event beats another

Each candidate in a team file, and each searched option in a plan, carries `why`: what the event alone adds to the team's points at the target, over the runs it plays or reaches it, with other rosters frozen (`gain.ts`).

- **Per run.** `eventGain` scores the base ledger with and without the event's fragment. `splitGain` splits the change by source. Valve's seed value is the mean of four factors (bounty collected, bounty offered, opponent network, LAN wins), so each factor gets its share of the seed rating's change. Head to head is the rest, including a seed-range shift with no factor change. The parts sum to the change exactly.
- **Finish.** The team's position as played, or in the replay that put it in the field. A qualifier route that entered a feeder and failed counts as `DNQ`.
- **Summary** (`summarizeWhy`): runs counted, mean points, mean parts, each finish with its share and mean points, and the mean prize from the event's prize table. Parts are whole points, to keep the season output under its 1.2 MB budget (raised from 1 MB for this).
- **Club share** (`clubShare`): the mean part of that prize that goes to the club, for display only. Liquipedia's `prizemoney` includes it and `extradata.playershare` gives the players' part (`clubPartOf`). It's absent when the table lists no split, which looks the same as a Major that pays clubs nothing, and when prizes are estimated.

The Teams tab shows each candidate's likeliest finish and what it adds to the shown route (a difference in the subset table), with the breakdown by finish and source in the expanded row. `plan-schedule` still writes `alone` (points and invite odds of each searched option over every search run), but no page shows it.

## Upcoming-event pages

`simulate-season` writes `season/fields/<slug>.json` for every calendar event except stand-ins (`SeasonEventFile`), qualifiers and events under way included, and lists the slugs in `index.json` `fields`. `/events/:slug` renders it when there's no bracket file, so every event in the calendar has a page before anyone writes a bracket config. Each file holds:

- the event as in the calendar;
- for a simulated event, the likely field: up to 32 teams for tier 1 and 16 otherwise, with attendance share, usual source, likeliest finish and win share. An event the season doesn't simulate (a format it can't pick up mid-event, or one starting after the target) lists its announced teams instead, and the page shows why it isn't simulated;
- `optimal`: every top-60 team that has the event as a candidate, with its attendance under the season rules, reach, whether the event is on its default [route](#routes) (`route`) and its most-points one (`pointsRoute`), whether it's announced there but off the default route (`dropped`), and its gain alone in points and invite odds;
- `demand`: teams whose most-points route at their usual LAN count includes it, shown against its open places.

These files have their own 650 KB budget: 211 files came to 472 KB at 8 runs, and about 510 KB with every field at its row cap. `plan-batch` writes `plan/events.json`: per event, the planned teams whose default schedule goes there, with the route and its marginal invite value (`planEvents`).

`/events/:slug` renders this page when no bracket config covers the event, and adds the "Who should go" section to bracket pages too. That section lists teams with the event on either route that attend under half the time, teams that usually attend though it's off their default route, teams whose route goes through its qualifier (`qualifies`, their odds of getting in), and focal-plan routes. Each team's route is its best response with rivals' seasons fixed, so demand can exceed the places. `/events` lists these events under "Upcoming, from the season simulation".

**First run (2026-11-17, as-of 2026-11-12, 300 runs, seed 1, 4 workers).**

- **Cost.** 2:07 in all. The 300 runs took 102 s and the re-score 18 s, for 3,100 jobs at about 25 ms each on 4 workers.
  - That covered 59 teams, 1,440 subsets in all with at most 48 for one team, 432,000 one-team scores and 4,800 replays.
  - Nothing was skipped, every target was exact, and no rescore fell back.
  - The search adds almost nothing to a run: the season alone is about 1 s per run, mostly the inexact first checkpoint.
- **Accuracy.**
  - Estimate error: mean 0.43 points, p95 2.9 and max 5.0 over 62 re-scored schedules, inside the gate's add case.
  - Regret 0 for all 177 (team, volume) pairs.
- **Recommendations.**
  - 37 teams have at least one candidate. The other 22 can't reach any simulated LAN: their fields come from the top of the lists.
  - For 22 teams the best schedule equals the rules row, and Astralis beats it by 8 points.
  - 14 come in below it. 7 of those have a "requires qualifying" event; the rest choose between overlapping events, Łódź and BLAST Open Spring.
  - Only 3 teams get more than one distinct schedule, and one recommendation drops an announced event.
- **Size.** The output is 201 KB.

**Memory.** A loaded setup holds about 2 GB, so `--workers` defaults to at most one worker per 3 GB of RAM, minus one for the main thread. On this 16 GB machine, 8 workers swapped and took 301 s for the runs; 4 workers took 102 s.

**What the comparison with the rules row means:**
- For a team whose every event is a candidate, the rules schedule is one of the subsets. There, the best schedule matches or beats the rules row.
- The rules row can still come out ahead in two cases:
  - It includes events reached through a qualifier with no simulated feeder, which the rules assume the team wins and the search leaves out.
  - It adapts per run: it takes whichever of two overlapping events invites the team, while a schedule commits to one in advance.

**Known limits:**
- Only simulated LANs can be chosen. The volume caps count every LAN a top-40 team plays (6 / 6 / 7 over this horizon), but only 7 LANs are simulated. So today the caps rarely bind, and the low, average and high schedules usually coincide. They'll separate as the catalog simulates more events (see the roadmap's open-field attendance item).
- A dropped event leaves a hole in the bracket the team played. The re-score doesn't replay the event without it.
- Schedules are fixed sets. There's no "Łódź, or BLAST Open Spring if Łódź doesn't invite", which is what the rules row does.
- Rivals' points, acceptance rolls and schedules stay frozen at the baseline run; dynamic invites respond to the focal team's own rank changes at intermediate checkpoints (`dynamicInvites.ts`), with prefix-mask memoization in `optimizer.ts` and chronological exact reruns in `seasonShard.ts`.

## Focal planner

Planner phase 5. For one team, of any rank, it finds the schedule of LANs, online events and qualifier routes that maximizes its Major invite odds at the target snapshot. It runs on demand or in the [weekly plans](#focal-planner) workflow, not in the nightly:

```
npm run plan-schedule -- --team "100 Thieves" [--n 300] [--holdout-n 300] [--exact-n 100] [--seed 1] [--workers N]
    [--lan-cap a,b,c] [--online-cap a,b,c] [--max-options 40] [--beam 16] [--restarts 4] [--check-exhaustive] [--out <dir>]
    [--as-of YYYY-MM-DD] [--cost-model bandTeam] [--lambda 200000] [--cost-cap 60000] [--covered | --no-covered]
```

`--as-of` plans from a past date, as the hindcasts do; the workers load the same setup.

It reads local files only and writes `public/data/sim/plan/<team>.json` plus `plan/index.json`. The code is in `scripts/lib/sim/plan/`.

**Options** (`options.ts`, `buildOptions`). Every not-started simulated event, LAN or online, except stand-ins:

- **`event`:** a place at the event. It needs open slots and, without a known rule, an organizer that would plausibly invite the team (`canEnter`, as in the optimizer).
- **`qualify`:** for an event with linked feeders in the team's region where it can't get a place. The team enters the feeders in date order, climbing to their own feeders (`MAX_PATH_DEPTH`), and plays the event only if it qualifies.
- **`inviteOrQualify`:** the same route where a place is also possible. It takes the place when the run offers one, else it qualifies.
- An event that feeds another isn't an option on its own.
- Announced events are locked into every schedule, and events under way that the team plays count against its caps.

**Feasibility** (`feasible`). Options holding the same event exclude each other. A qualify option holds the main event's dates whether or not the team qualifies, plus every feeder it may enter. The main event and the first feeder count against caps (`fits`). The other feeders only have to avoid clashing with other options. Caps are the team's own habit at p50 / p75 / p90 (`capsFor` with a quantile, at least 1 LAN and 2 online events) for low, average and high volume, or `--lan-cap` / `--online-cap`.

**Per run** (`planShard.ts`, `planRun`). Each run is a season run with the team on its habitual policy, then:

1. Freeze the target checkpoint.
2. Walk each option on the run's own streams, like the optimizer's replays:
   - an event played → its matches as played;
   - a place → a replay with the team in the field;
   - a qualifier route → replays of the feeders the team enters, then of the main event with the team in place of the team the feeder really sent.
3. Turn the steps into one-team ledger fragments.
4. The base ledger drops every option event the team played this run.
5. The invite cutoff is the points of the n-th eligible rival in its region, other rosters frozen, with n the region's slots.
6. Keep a slim frozen world (`slimFrozen`) per run on the worker that played it.

**Objective.** Smoothed invite odds: the mean over runs with known slots of σ((points − cutoff) / 10) (`SMOOTH_POINTS`), less the schedule's out-of-pocket [travel cost](#travel-cost) over the team's λ. The hard invite rate is too flat to search on, so it's reported and used to break ties only. `--cost-model none` searches on invite odds alone.

**Search** (`search.ts`):

1. Options reached, entered or played in under 10% of search runs are dropped.
2. Of the rest, the `--max-options` (40) with the best gain alone are searched. On 100 Thieves, 128 options pass step 1, mostly online cups and open qualifiers with nothing to gain.
3. For each volume: greedy adds, then beam search (16 wide) with adds, removes, and swaps into options that only fit once the removed one is gone, then 4 restarts from randomized greedy starts. A score cache shares every evaluated schedule across volumes.
4. Every evaluation scores the schedule on all search runs, batched across workers. Results don't depend on the worker count.

**Selection.**

- **Hold-out re-rank:** the 50 best schedules on the search runs, plus each volume's best, are scored on separate hold-out runs. Each volume's best hold-out schedule within its caps, and runners-up, up to 8 in all, are kept.
- **Exact re-score:** those are rerun exactly on the first `--exact-n` hold-out runs. `planDelta` swaps in the replays and drops the team's matches from option events it played but didn't choose.
- **Against habitual:** the paired hold-out difference from the habitual schedule, with a 95% interval, for hard and smoothed invites.
- **Marginal value:** the hold-out loss from dropping each option.
- **Branches:** per qualifier route, the share of runs with a place outright, with a feeder entered, and qualified.
- **`--check-exhaustive`** enumerates every feasible schedule when 14 options or fewer are searched (use `--max-options 12`), and reports the search's regret per volume.

**First run (2026-11-18, 100 Thieves, as-of 2026-11-12, seed 1, 3 workers).**

- **Setup:** 134 options, 128 reached in at least 10% of search runs, 40 searched. 1 announced event. Caps (LAN / online) 4 / 6, 6 / 7 and 7 / 9.
- **Cost:** about 10 minutes in all. The 600 runs took 439 s (41,940 replays), the search 78 s (5,760 schedules) and the exact re-score 78 s.
- **Hold-out results:**

  | Schedule | Invite | vs habitual (95%) | Exact invite (100 runs) | Points |
  | --- | --- | --- | --- | --- |
  | Habitual | 54.0% | | | 1,420 |
  | Low: Cluj (invite or qualify), EPL S25 (invite or qualify), BLAST Open Spring | 77.0% | +23.0 (17.9 to 28.1) | 81.0% | 1,544 |
  | Average: Low's LANs plus eXTREMESLAND and EPIC.LAN 50 | 80.0% | +26.0 (20.9 to 31.1) | 83.0% | 1,549 |

  The high-volume schedule adds a projected Roman Imperium Cup IX, which is worth −0.3% on hold-out.
- **Biggest single option:** BLAST Open Spring, worth 13–14% invite.
- **Qualifier routes:** in the low schedule, EPL S25 is a place in 81% of runs and its ECL route qualifies 32% of the rest. Cluj qualifies 81% of entered runs. That's high (8 teams for 2 places), and Cluj's closed qualifier isn't tier 2, so the tier temperature doesn't touch it.
- **Checks:**
  - Estimate error (exact vs one-team mean points over 8 schedules): mean 0.79, p95 1.18. No inexact reruns.
  - With `--max-options 12 --check-exhaustive` (12 + 12 runs), the search's regret is 0 at every volume.
  - 1 and 2 workers give identical output.

**Where plans show.** Only on upcoming-event pages, through `plan/events.json`. Until 2026-12-21 the Teams tab showed a team's plan (planner phase 6) ahead of a separate schedule picker. It now shows one nightly [route](#routes) for every team: plans covered only two teams, were weeks old, and couldn't score edits.

**Weekly plans** (spec Phase 8, step 7). The `Plan schedules` workflow (`.github/workflows/plan-schedules.yml`) runs Mondays at 13:00 UTC, after the nightly, and commits `public/data/sim/plan/`:

```
npm run plan-batch -- [--max N] [--group 10] [--budget-minutes 240] [--min-invite 0.1] [--max-invite 0.9] [--keep-days 21] [--dry-run] [plan-schedule options]
```

- **Which teams** (`selectTeams` in `plan/batch.ts`): those whose invite is most in doubt, every one by default. It reads each nightly team file's season-rules invite share, keeps those in [0.1, 0.9] (40 of 59 on 2026-11-12), orders each region by distance from 0.5, and takes them round-robin across regions. Rosters with no team file join after them when their target regional rank p10–p90 straddles the region's invite line, taken as the worst p50 among the region's teams at even odds or better (`bubbleRosters`). The share comes from the nightly's LAN-and-habit world, not the planner's: 100 Thieves is 0.33 there and 0.54 under the planner's habitual schedule, which adds online events and qualifiers.
- **Shared runs.** The season runs don't depend on the focal team: `loadSeasonSetup({ focal })` only picks the optimizer teams. So `plan-schedule` takes several teams (`--team` repeated or `--teams a,b,c`), plays each run once, and plans every team on it (`createPlanShard` with one option set per team). The batch plans `--group` teams (10) per process, so each group's setups are freed before the next. A failed group is retried one team at a time, skipping teams it already wrote. It starts no group once the elapsed time plus the slowest group so far would pass the budget.
- **Measured (2026-11-21, 40 + 40 runs, 10 exact, 4 workers).** HOTU alone took 219 s, 174 s of it runs. 9z, HOTU and BC.Game together took 432 s, 302 s of runs, with other jobs on the machine. That's about 1.5× cheaper per team, not the 4–5× hoped: each team's replays of its own options (2,000–4,400 per team here) are a large share of a run. HOTU's plan from the group is identical to the solo one apart from timestamps. A full week of every bubble team (about 40, at the default 300 + 300 runs) isn't timed on the runner; the budget guard stops starting groups at 240 minutes, and skipped teams keep last week's plan.
- **Pruning:** index entries generated more than `--keep-days` (21) ago are dropped with their files, so a team the budget skips keeps last week's plan. It then writes `events.json` from every plan left, and warns when the folder is over 3 MB (about 60 KB per team).
- **Data:** the workflow restores the nightly's `data/raw` cache without saving one, and rebuilds `matchdata.json` from it. It makes no Liquipedia requests and needs no API key.
- **Options:** any option the batch doesn't own (`--n`, `--workers`, `--out`…) is passed to every `plan-schedule` run. `--out` also moves the index it prunes.
- **By hand:** `plan-schedule` for one team, without `--out`, still writes into the same folder and index.

**Tests.** `options.test.ts`, `planShard.test.ts` (qualify fragments are the feeder plus the main event when qualified, the feeder only when not; the exact delta reruns identically to a full run; a route's finish and gain parts; planning a second team on the same run leaves the first unchanged), `search.test.ts` (matches the exhaustive optimum on random problems with interactions, deterministic), `batch.test.ts` (selection, the bubble pool, groups, pruning, `events.json`), `gain.test.ts`, `slimFrozen` in `oneTeam.test.ts`, `travelCost.test.ts` and `travel.test.ts`; the view in `src/sim/plan.test.ts` and `SimPages.test.tsx`, which also renders every published plan.

### Travel cost

Before 2026-12-20 a trip to the far side of the world looked free to the planner. Imperial (South America, rank 35) was told to play CyberClash Season 3 in Almaty for about $4k in expected prize. The entry bugs behind that are fixed (see [schedule optimizer](#schedule-optimizer) and [event catalog](#event-catalog)). This part prices the trip.

**Trip cost** (`travel.ts`, `tripCost`). The party is 7 (5 players, coach, manager) in 4 rooms, flying from the team's base to the venue country. Each country is a point in `countryPoints.json`, with large countries moved to their esports hub: Moscow, São Paulo, Shanghai, Toronto, Sydney, Almaty, Buenos Aires, and the central US. The fare per person is $150 within a country, else $100 + $0.10 per great-circle km, plus $300 past 9,000 km. Nights are the event's days plus 2, capped at 10, with one more for long-haul and 3 practice nights past 4,000 km, at $120 per room and $50 per diem per person. Online events cost 0, and an unknown country gives no cost. The planner needs only the shape, since λ sets the scale, but the Teams tab shows the dollars.

**Calibration.** The dollars have one external check: a Wildcard executive said on a podcast that they spent nearly $130k "just going to VRS lands" in the 2026 season. Pricing the roster's ranked LANs of 2026 below tier 1 gives $99k without practice nights and $114k with them. It's one team, the months covered and what the figure includes are unknown, and the 3 nights are an assumption.

**Home base** (`BaseIndex.profile`). The venue country holding at least 40% of the lineup's LAN days over the last 180 days, weighted with a 90-day half-life. A LAN counts when 3 or more of the nicks attended. Otherwise it's the players' plurality country. A Brazilian roster that bootcamps in Serbia and plays its LANs from there is based in Serbia. *Long-trip experience* = k / (k + 2), where k counts the lineup's trips over 4,000 km in the last 365 days.

**Option cost** (`plan/travelCost.ts`, `optionCosts`), the mean over search runs:
- An `event` option pays the main trip whenever the team plays it.
- A qualify route pays the first feeder's trip, and the main trip only when it qualifies.
- Prize is the main event's prize for the place reached, and nothing when the team doesn't qualify.
- *Covered*: with `--covered`, an `event` option at a Liquipedia tier-1 event costs nothing, as organizers pay for teams they invite.

**Objective.** Spend = Σ max(0, trip − prize) over the chosen options. Prize beyond a trip's cost isn't credited: with signed net cost, the search chased prize money, and HEROIC netted −$122k by picking Moscow events.

| Model | Objective |
| --- | --- |
| `none` | smoothed invite odds |
| `gate` | drops an option whose net cost is over its gain alone × λ |
| `cap` | odds, but below −1 when spend is over the cap × band budget |
| `global` | odds − spend / λ |
| `band` | odds − spend / (λ × band budget) |
| `bandTeam` (default) | `band`, with λ × (1 + long-trip experience) |
| `penaltyCap` | `bandTeam` plus `cap` |

The band budget (`BAND_BUDGET`) is 4, 3, 2, 1.5, 1, 0.75, 0.5 and 0.5 for ranks 1–10 … 251+, so a top-10 team pays 4× what a rank 61–100 team would for the same odds. `bandTeam` is the "100 Thieves will fly to Argentina for a Major" term: teams that already make long trips pay up to 2× more.

**Backtest** (`npm run backtest-travel`, 2026-12-22, about 25 minutes). At origins 2026-06-01, 07-06, 08-03, 09-07 and 10-05, it takes 30 teams at ranks 15–80 on the latest list, spread by stride, and skips rosters with no team page. Each origin gets one `plan-schedule --variants-out` run with 40 runs, beam 8 and 2 restarts. Every model is searched at average volume, over λ 100k–1.6M, caps $20k/40k/80k, and covered on or off for `bandTeam`. Picks are scored on the LANs they hold (offered and not announced, up to the horizon and the data's last day) against the LANs 3 or more of the lineup actually attended. The scores are F1, plus smoothed odds lost against `none` and mean net $ per team. Each model is tuned on the origins before 09-01 and scored on the two after. Results are in `.cache/backtest-travel/`.

| Model, tuned | Tuning F1 | Test F1 | Test precision / recall | Test odds lost |
| --- | --- | --- | --- | --- |
| `none` | 0.222 | 0.136 | 14% / 13% | 0 |
| `cap` $20k | 0.222 | 0.136 | 14% / 13% | 0 |
| `global` λ 100k | 0.244 | 0.157 | 17% / 14% | 0.008 |
| `band` λ 100k | 0.239 | 0.168 | 19% / 15% | 0.005 |
| `gate` λ 100k | 0.229 | 0.173 | 18% / 16% | 0.006 |
| `penaltyCap` λ 200k, $20k | 0.234 | 0.175 | 19% / 16% | 0 |
| **`bandTeam` λ 200k, uncovered** | 0.234 | 0.175 | 19% / 16% | 0 |

On tuning, every variant scored F1 0.222–0.244, `bandTeam` 0.229–0.234 covered or not.

- **Every penalty beats no cost** on test, 0.136 → 0.16–0.18. The default ties for best at no measurable cost in odds.
- **Caps never bind.** Mean net cost per team is negative under every model, since prize outweighs the trip on most picks. `cap` matches `none` exactly, and `penaltyCap` matches `bandTeam`.
- **The margins are small.** 2 test origins of about 30 teams; tuning F1 spans 0.222–0.244 across all variants. The penalty mostly drops a few far trips; most options for ranks 15–80 are already in-region.
- **Covered isn't measured here.** Few ranks 15–80 picks are tier-1 invites, so on and off barely differ. It's off by default because only the uncovered setting was validated; turn it on with `--covered`.
- **Caveat:** "best" means closest to what teams did, at the least cost in odds. It isn't proven optimal, since outcomes off the path taken can't be observed.

**Default:** `bandTeam`, λ $200k per 1.0 of smoothed odds, covered off (`DEFAULT_COST`). Plans carry `cost` (model, base, λ, cap, covered); each searched option carries `travel` (trip, prize, net, main trip $ and km, covered); and each schedule carries `net`. No page shows the plans' costs; the Teams tab's [routes](#routes) show `tripCost` for each LAN.

**Dynamic invites** (phase 5b, `dynamicInvites.ts`). Both the nightly schedule optimizer and the focal planner evaluate direct invites dynamically at each simulated intermediate checkpoint:

- During `runSeason`, `resolve` captures per-event `InviteGate`s (`extractInviteGates`) by running `resolveField`'s rival pass with the focal team excluded: each VRS invite slot and open-slot `welcomes` band reduces to `(checkpoint, minPoints, maxPoints, needsRanked, field)` with rivals frozen. Pre-as-of published lists stay static (`checkpoint: null`).
- Events not reached in the habitual run still get a promoted replay (displacing the slot's last accepting rival) and enter the search pool when reachable under a +200-point climb (`PROMOTE_PROBE`).
- Scoring walks chosen events in start-date order, calling `scoreTeam` at each gated intermediate checkpoint (prefix-mask memoized in `optimizer.ts`, per-schedule in `planShard.ts`). Climbing above a cutoff unlocks later direct invites (skipping qualifiers on `inviteOrQualify`); dropping earlier events can close a later gate and fall back to the qualifier.
- Exact re-score (`exactChronologicalRescore`) reruns Valve's model chronologically at every intermediate checkpoint referenced by a dynamic gate (reusing habitual checkpoint scores when the schedule is unchanged up to that date), then at the target checkpoint.
- Plan `branches` (`invited`, `entered`, `qualified`) are tallied per schedule on hold-out runs rather than from static habitual runs.

**Known limits:**

- Rivals are frozen at the habitual run. The team's added matches move opponents only through the one-team model's seed shift (and exact reruns during `exact` / `rescore`).
- A dropped event leaves a hole in its bracket, as in the optimizer.
- A route counts as qualified only when the feeder really sent a team the main event's field took. Otherwise there's no place to take, and `noSlot` counts those cases.
