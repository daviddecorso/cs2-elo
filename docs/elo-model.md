# Elo model

## Overview

A map-level team Elo built on the normalized Liquipedia feed. It has to pass one gate: on held-out 2026 series, its log loss beats a baseline that predicts from VRS point differences. Code lives in `scripts/lib/elo/`. `npm run backtest-elo` scores it, `npm run build-elo` publishes `public/data/elo/latest.json`, and the site shows it at `/elo` and `/methodology`.

## Data

- **Feed** (`history.ts`, `normalize.ts`): series keyed by `<tournament page>:<match2id>`, with teams and players keyed on Liquipedia page names. A series carries its date, best-of, LAN flag (match `type`, falling back to the tournament), Liquipedia tier, prize pool, listed lineups, winner, forfeit flag, and every scored map with rounds per side. No VRS rules, aliases or overrides apply here.
- **Sources**: each month comes from exactly one place. Committed `data/history/YYYY-MM.json` comes first. Next is the raw archive in `data/raw/archive/`, filled by `npm run backfill-liquipedia`. Last is the hot store in `data/raw/` (`fetch-liquipedia`'s 190-day window).
- **CS:GO warmup**: 38,016 CS:GO series from 2022-01 to 2023-09 sit in `data/history/csgo/` and run before the CS2 feed, so ratings and new lineages' seeds aren't cold in 2023-10 (elo-experiments.md, 2026-11-21). `npm run backfill-liquipedia -- --game csgo` fetched them into `data/raw/archive-csgo/` (matches and tournaments only, about 5–6 requests a month), and `npm run freeze-history -- --game csgo` froze them. VRS and the hot store never read either directory. CS:GO maps count only if the winner reached 16. `loadFeed({ csgo: false })` or `--no-csgo` gives the cold-start feed.
- **Freezing**: `npm run freeze-history` writes every month that a source covers completely and that ended more than 60 days ago. History is committed, so losing the CI cache never forces a re-backfill. The nightly job freezes from the hot store.
- **Backfill**: one month per chunk (about 4 `/match` pages and 1 `/tournament` page), resumable, stopping at the first 429. Each run is capped by `--max-requests` (default 30), so a full backfill from 2023-10 spans several hourly runs. It uses a `query` field list to drop streams, icons and links. Don't run it back to back with `fetch-liquipedia`.
- **Maps**: a map counts only if its winner reached 13 rounds. `np` (not played), defaulted and abandoned maps are skipped. Forfeit series aren't rated or scored.
- **Lineups**: rosters of 6+ or fewer than 5 players resolve to 5 with the same ±21-day pool rule VRS uses (`scripts/lib/lineups.ts`). The resolver looks at nearby series on both sides of the date. That is identity resolution only and never uses outcomes.
- **Squads**: `fetch-liquipedia` refreshes active `/squadplayer` rows weekly for teams with a tier 1–3 series in the last 90 days (`data/raw/squads.json`). They're used only to flag core players who have left the squad.

## Model (`engine.ts`)

- **Map updates.** Each map is rated: `Δ = K · margin · provisional · (result − expected)`. Expected score is `1/(1+10^(−(Rₐ+offₐ[map]−R_b−off_b[map])/scale))`.
- **Margin.** `1 + marginWeight · ln(1 + rounds)` times 538's autocorrelation damping. An overtime win (loser on 12+) counts as `otMargin` rounds. CS:GO margins are scaled by 12/15, and their overtime starts with the loser on 15.
- **Game switch.** At the first CS2 series, every lineage moves `gameRegress` of the way to its tier mean (tuned to 0).
- **K multipliers.** `onlineK` for online maps, `tierK^(tier−1)` by Liquipedia tier (missing tier counts as 4), `crossRegionK` when the rosters' Valve regions differ, and `standInK` when a lineup has a player outside the core. The region is the majority of core players' countries, through Valve's own `region.js`.
- **Burst damping.** K divides by `1 + load / burstMaps`, where `load` is the lineage's earlier maps decayed with a `burstDays` time constant. A run of maps at one event counts for less than the same maps spread out, because short-term results revert (elo-experiments.md, 2026-11-18).
- **Map offsets.** `kMap` per map. After each update, a roster's offsets are re-centred on the active pool and shrunk by `mapShrink`, so they show map preference, never overall strength.
- **Lineages.** A rating belongs to a lineage. The lineage's core is the 5 players seen most often in its last `coreWindow` series, with ties going to current core members, so a one-off stand-in doesn't change it. A lineup joins whichever candidate lineage (the team's current one, or any player's) it shares 3+ core players with. This follows a roster across org changes.
- **Partial changes.** When the core changes by k players, the rating moves `regress · k/5` of the way to the tier mean. The tier mean is the mean rating of rosters active in the last 120 days whose median tier of their last 10 series matches. With fewer than 5 such rosters, it falls back to `1500 − tierGap·(tier−1)`.
- **New lineages.** The seed is the mean of each player's last core lineage rating (unrated players get the tier mean), then regressed by `newRosterRegress`. `provisionalK` boosts K for a new lineage's first `provisionalMaps` maps.
- **Debut offset.** Lineages made of unknown players lose far more than their tier-mean seed implies. So `debutOffset × unrated seeds / 5` points (300 at five unrated) come off a new lineage's odds, fading linearly to 0 over `debutMaps` (25) maps. It applies to predictions only, including `predictMatchup`. The update keeps the unshifted expectation, so ratings and the tier means are untouched. Lowering the seed itself instead hurt the gate (elo-experiments.md, 2026-11-24).
- **Player Elo blend** (`playerElo.ts`). Each player also has a results-only rating. A side's player strength is the mean of its lineup, with unrated players at the mean of 2+ rated teammates (else `−playerTierGap · (tier − 1)`). Every map moves each player by `playerK · playerTierK^(tier−1) · (1 + playerMarginWeight · ln(1 + |margin|)) · provisional · (y − p)`, from the real result and margin. Predictions use the map gap `(1 − playerBlend) · lineage gap + playerBlend · playerTemp · player gap` (0.45 and 0.65, tuned on 2024). That covers `predictMatchup` (listed lineup when it has 3+ players, else the lineage core) and the simulator's `Predictor` (lineage cores). The lineage update never sees it, so ratings and rankings are lineage-only. `SeriesPrediction.playerGap` keeps the pre-series player gap for diagnostics (elo-experiments.md, 2026-11-24).
- **Duel skill and luck** (`adjustments.ts`, live since 2026-11-27 after the registered 2024 test passed). Only maps with demos are affected. `skillWeight` 8,458 adds `skillWeight · skillGap` to the rating gap, where `skillGap` is the lineups' mean prior duel skill θ difference (`data/elo/player-skill.json`). `luckWeight` 0.6 blends the update target toward the map result had every duel gone at its skill-adjusted expected rate, weighted by its stake (the `value` variant, `data/elo/luck-live.jsonl`). Both files come from `cs2wp luck` on the GPU machine and are committed by hand, so maps played since the last demo run take no luck term ([war.md](war.md#luck-adjusted-elo)). Every production engine is built through `liveEngine`.
- **Oceania.** A lineage with 3+ AU/NZ core players is Oceania, split out of Valve's Asia.
  - Against other regions, Oceania's rating gap gets `regionPriorOceania`, in both predictions and the update's expected score.
  - Oceania v Oceania series odds multiply the map logit by `oceaniaTemp`.
  - The pool's internal gaps are compressed, because its travellers pay the pool's inflated level abroad (elo-experiments.md, 2026-11-20).
  - Oceania's raw ratings carry the prior, so `build-elo` and `simulate` publish rating plus prior.
- **Series probability (v1).** The map probability is averaged over the active pool (maps with at least 3% of plays in the trailing 60 days), then converted to Bo1/Bo3/Bo5. Bo2 counts as Bo3. For Bo3 and Bo5, the map logit is first multiplied by `seriesMapTemp`, because maps within a series aren't independent. Without that step, Bo3 forecasts were overconfident while maps and Bo1 were calibrated.

## Score projections

Upcoming matches show projected scores. Neither projection feeds back into ratings or odds.

- **Series score** (`seriesScoreDistribution`, `series.ts`). Each final score's odds (2–0, 2–1, 1–2, 0–2) come from the same temp-scaled binomial terms as the series probability, so the winning scores sum to the published `p`. Published as `seriesScores` at the scheduled length (Bo3 when unspecified).
- **Round margin** (`roundMargin.ts`). The expected signed round difference on a map is `13·tanh(β·logit(p)/13)`, where `p` is the pre-map probability. The tanh caps the margin at 13, the largest possible regulation margin. β is fit by least squares on raw CS2 round differences (overtime included), on the trailing 365 days at each `build-elo` run, and published per pool map as `margin`. The UI shows it as `13–(13 − round(|margin|))`, or "Even" under half a round. It's an expected value, like a spread, not the modal score.
- **Check** (`npm run backtest-elo -- --round-margin`): fit on 2025 (41,256 maps), β = 3.45. On 2026 (42,479 maps), the mean predicted margin is within 0.2 rounds of the actual in every 0.05 favourite-p bin, including 357 maps above 0.95 (9.32 vs 9.41). MAE is 4.73 rounds, against 5.56 for predicting 0. A plain linear `β·logit(p)` (β 3.22) overshot by 0.53 and 1.64 rounds in the two bins above 0.9. A binned piecewise table missed the top bin by 1.13.

## Vetoes

The Liquipedia API has no veto data, but HLTV vetoes parse for about 1,400 tier-1 series. Pricing those series on their actual veto's maps (v2) loses to v1 on 2026 (−0.0017, CI −0.0047 to +0.0010), and weighting the pool by play share is flat, so series odds stay v1. See the 2026-11-19 entry in [elo-experiments.md](elo-experiments.md). `cs2wp veto` reruns the veto check in its "Series gate" section.

## Backtest and gate (`scripts/backtest-elo.ts`)

- Ratings warm up on CS:GO from 2022-01. `--tune` runs coordinate descent on series log loss from the latest full year before the test year (2025), because recent-only tuning beats all-history tuning out of sample (elo-experiments.md, 2026-11-19). It covers every parameter except `scale`, which is redundant with K. `--write` saves the result to `scripts/lib/elo/params.json`, which overrides `STARTING_PARAMS`. `--set key=value` overrides one parameter for a single run. The report ends with calibration slope and ECE by slice (Bo1/3/5, provisional, idle, tier, LAN), plus a post-hoc temperature that serves as a reference point for calibration.
- Every experiment, kept or rejected, goes in [elo-experiments.md](elo-experiments.md).
- `--region-residual` prints residuals on cross-region maps by Valve region pair and calibration by how stale each side's last cross-region series is. Asia sits about 23 points overrated against the rest, steadily, but correcting it doesn't lower gate log loss enough to keep (2026-11-19). The flag also splits that residual by venue, Oceania, insularity, tier and rating, and reports new lineages' seed error by region. Most of the bias is Oceania (about −130). `--region-walk` scores region priors walk-forward under the region pass rule in [elo-experiments.md](elo-experiments.md). Only `regionPriorOceania` is on; the Americas and Asia priors stay 0.
- `--walk key=v1,v2,…` (repeatable, grids crossed; `--walk-fit all|cross|t1lan`) fits on 2024 and scores 2025, then fits on 2024–25 and scores 2026. It reports paired gains with event CIs on all, cross-region, tier-1 LAN and gate series, and the tier-1 LAN rule's verdict. `--core-change` prints calibration by maps since a core change.
- Round share (`roundWeight`, `roundSlope`, `roundTier1Scale`, `predictionTemp`) and insularity (`insularityPrior`) are in the engine but off. Round share passed the gate but leaned worse at tier-1 LAN and Majors, so it wasn't kept (elo-experiments.md, 2026-11-21).
- **VRS baseline** (`vrsBaseline.ts`): uses the latest Valve global snapshot published strictly before the series' UTC day, from the `invitation/` and `live/` tables. Each side's roster is found by 3+ of 5 player overlap, matching Liquipedia page name, display nick or VRS alias nick against Valve's nicks. `p = 1/(1+10^(−Δpoints/s))`, with `s` fit on training series. Snapshots start 2024-08-06.
- **HLTV baseline** (`hltvBaseline.ts`): uses pre-match HLTV world ranks and points exported from cached match pages and weekly ranking pages (`data/demos/hltv/ranks.jsonl`, via `cs2demos match-pages` and `cs2demos rankings`). `write_ranks` verifies each team's ranking-page position against its match-page badge rank (`points: null` on missing or mismatched teams). Joined by `match2id` on tier-1 LAN series where both HLTV ranks, HLTV points (when any are present) and a VRS points difference exist. Fits one-parameter logistic links on the training series in that set for HLTV rank (`ln rank_b − ln rank_a`), VRS rank, and HLTV points (selecting between `ln pts_a − ln pts_b` and `(pts_a − pts_b) / 100` by training log loss). Reported with event-resampled 90% CIs and a calibration curve on `/model` (`calibration.json` preserves the `hltv` block across CI runs when `ranks.jsonl` is absent) and never gated.
- **Gate**: 2026 series where both rosters have VRS points; Elo series log loss must be below VRS. `--gate` exits non-zero on failure. Shared-param experiments are fit and judged without Oceania-internal series, on **gate ex-Oceania** (9,152 series), under the Oceania rule in [elo-experiments.md](elo-experiments.md). `--compare` prints the standard slices against `params.json`. The report also covers Brier, accuracy, all 2026 series, map log loss, stand-in series and cross-region series. `public/data/elo/calibration.json` holds the scores and calibration bins for the methodology page.

## Market benchmark

An offline check of Elo against Polymarket's CS2 series-winner prices (gamma series id 10310, from 2025-09-24). It's never gated and never published. Prices stay in gitignored `data/markets/polymarket/`, and nothing reaches the site or `calibration.json`, because Liquipedia never approves betting-related projects (`docs/spec.md`).

- `npm run fetch-polymarket` caches closed match events, then the 5-minute price history from 48h before to 1h after each moneyline market's `gameStartTime`. Only markets with $500+ volume are fetched (`--min-volume`). It's incremental: events ending in the last 14 days are refetched, and cached price files are skipped. Gamma rejects offsets past about 2,000, so paging restarts from the last `startDate`.
- `npm run backtest-market` matches markets to feed series by normalized team names (`scripts/lib/markets/match.ts`), plus Valve names from `data/elo/vrsTeamMap.json` and hand aliases in `data/markets/polymarketAliases.json`, within 36h of the series. It drops markets where two series of the pair fall within 6h, and markets whose resolution disagrees with the feed. When several markets map to one series, the highest-volume one is kept. It prints the names that match no feed team, which go into the aliases file.
- **Close** is the last price before the scheduled start. **Open** is the price 24h out, used only when the market was trading off its 0.5 seed by then.
- It reports log loss, Brier, accuracy and calibration slope for Elo, the close and the open, with event-CI gains. It also prints encompassing λ both ways, a blend fit before `--blend-split` (default 2026-07-01) and scored after it, and the slope of the open-to-close move on Elo's disagreement with the open. Slices are volume, tier, LAN, best-of and provisional.

- `--set key=value` runs Elo with overridden parameters, as in `backtest-elo`, and the last line (`Market gap`) gives the gain and λ after `--blend-split`, for experiment entries. `--close-lead <minutes>` takes the close that many minutes before the start.
- `--source cs2odds` scores against bookmaker closes from CS2Odds instead (below). Matching, the result check and every section are shared; the volume slices become book-count slices (1, 2–3, 4+), and the mix control in `--diagnose` uses the same buckets.

### Bookmaker closes (CS2Odds)

CS2Odds (cs2odds.com) publishes free historical match-winner odds from about a dozen soft books (1xBet, Stake, Thunderpick, Cloudbet, BetOnline and others; no Pinnacle). Its archive starts in September 2026, so there is nothing before `--blend-split` to fit a blend on, and the comparison with Polymarket covers only the overlap. What it adds is depth below tier 1: most tier-2 and tier-3 series carry closes from 2–6 books, where Polymarket's $500 volume floor drops them.

- `npm run fetch-cs2odds` pages `/api/matches` back to `--from` (default 2025-01-01; the archive ends earlier), then fetches `/api/matches/:slug/odds` for each past match with a recorded close. It keeps only the series match-winner market, slimmed to one file per match in gitignored `data/markets/cs2odds/odds/`, and the listing in `listing.json`. Requests go out every 1.5s with a User-Agent naming the GitHub repo, which CS2Odds requires; a 429 or 5xx stops the run. Reruns refetch only the last 3 days (closes and results get corrected) and fetch nothing else already cached. `--limit` caps odds requests.
- The listing cursor is undocumented: `?pastCursor=` takes the `pagination.past.nextCursor` value, base64url JSON of a start time, so a fetch can start from any date (`scripts/lib/markets/cs2odds.ts`).
- **Close** is the consensus of every book's valid close observed before the scheduled start: each book's two prices are de-vigged proportionally, then averaged in logit space. 1xBet's skins (22Bet, 1xBit, Megapari) post identical prices at the same instant, so quotes with identical prices and times count once. **Open** is the same consensus over each book's first recorded price, used only when it came at least 3h before the start. That's whenever CS2Odds first saw the market, not a fixed 24h lead, so it isn't comparable with Polymarket's open.
- Team names are GRID's; misses go into `data/markets/cs2oddsAliases.json`.
- Use of the data must credit CS2Odds with a link to the match page. That binds only published use, and like Polymarket nothing from it is published.
- `--diagnose` adds the gap by month, a before/after test with a volume × tier mix control, a bias table orienting each series to the side carrying a feature (core change, stand-in, idle, newer roster, region pair, form, Elo favourite), the worst teams and events, and a catch-up test: whether the market's disagreement predicts each side's rating change over its next 5 series (`scripts/lib/markets/diagnose.ts`).

On 2026 the close beats Elo by 0.008 (0.019 since July) before the debut offset and 0.007 after it, and Elo beats the 24h-out price by 0.017. The July shift is the market sharpening on match-day information, not Elo drifting. Details are in [elo-experiments.md](elo-experiments.md) (2026-11-24).

## Rankings output (`scripts/build-elo.ts`)

Lists rosters with 15+ rated maps and a series in the last 90 days. VRS columns come from the latest snapshot, joined by player overlap first and then by `data/elo/vrsTeamMap.json` (Liquipedia team page → Valve team name). `--update-team-map` adds overlap matches to that file.

Published ratings are `rating + region prior + 2000` (`publish.ts`), which put the median ranked roster near 1500 when it was chosen (2026-11-22). Without it 541 of 551 ranked rosters were negative, because tiers seed from `1500 − tierGap·(tier−1)`. The offset is a fixed constant, so ratings only move when the model moves them and game-log deltas add up. It covers rankings, game logs, match sides and event odds. The engine, backtests, veto forecasts and `export-map-elo` use unshifted ratings, so subtract 2000 before comparing a published rating with those.

Each roster also carries movement fields, read from its lineage's post-series ratings (`rankHistory.ts`):

- `prevRank`: the rank 7 days before `asOf`. It ranks today's ranked rosters only, so a roster that dropped out since doesn't count, and a lineage with no series by then is null (shown as NEW).
- `change`: the rating change over 30 days.
- `history`: weekly ratings over 13 weeks, used for the sparkline.

`sos` is strength of schedule (`schedule.ts`). It averages the published pre-series opponent rating over each series in the last 90 days, the same window as the active filter, and ranks the result among today's ranked rosters, with 1 for the hardest schedule. The UI shows the rank, with the average opponent Elo in a tooltip. Rosters with fewer than 5 series in the window get null. A 30-day window was too thin: in December 2026, top-40 rosters had only 3–7 series in 30 days, against 20–38 in 90. A "since last Major" window would collapse to nothing right after each Major. SOS is descriptive only, since Elo already prices opponent strength into each update. It shows how much of a rating rests on weak or same-region opponents, which leans harder on the region prior. FlyQuest was #25 with an SOS of 1635.

The `/elo` table shows these as Move, 30d, Trend and SOS, next to the upcoming Major's invite odds from `public/data/sim/invites/`.

It also writes a game log per ranked team to `public/data/elo/games/<teamSlug>.json`: every rated series in the last 180 days, newest first, with each side's pre-series rating, the pre-series win probability and the rating change. Logs for teams that drop out of the rankings are deleted. The team page shows it as "Game log". Each file also carries `history`: the published rating after the team's last series of each week since 2023-10 (CS:GO warmup excluded, since its ratings sit on a different scale), matched by team name, which feeds the "Team Elo history" chart. Every entry carries a `reason`, and hand fixes go there. `teamAliases` in `data/overrides.json` stays VRS-only.

## Results

**The gate passes.** The feed held 107,631 series from 2022-01-01 to 2026-11-19, with CS:GO through 2023-09. Parameters were tuned on 2025 (20,934 series) and scored on 2026 series.

| Set | Series | Elo log loss | VRS log loss |
| --- | --- | --- | --- |
| Both rosters VRS-ranked (gate) | 9,375 | **0.6062** | 0.6491 |
| Cross-region | 719 | 0.6206 | 0.6506 |
| Every 2026 series | 18,424 | 0.5751 | – |
| Every 2026 map | 39,018 | 0.6154 | – |

These figures are after the CS:GO warmup and its retune (2026-11-21), the debut offset and the player Elo blend (both 2026-11-24). Before the blend, the gate was 0.6092 and every 2026 series 0.5786. Test series calibration slope is 1.032 and ECE is 0.014, so the blend leaves odds slightly soft (0.937 and 0.009 before it). The VRS baseline's fitted scale is 880 points for 10:1 odds. The HLTV table below predates the warmup.

Tier-1 LAN series with both teams ranked in HLTV's weekly table (with points) and VRS (651 test series through 2026-11-12, fit on 776 training series; HLTV points `(pts_a − pts_b) / 100` `β = 0.26`, HLTV rank `β = 0.70`, VRS rank `β = 0.67`):

| Model | Series | Log loss | Brier | Accuracy |
| --- | --- | --- | --- | --- |
| Elo | 651 | **0.6078** | 0.2098 | 67.7% |
| HLTV points | 651 | 0.6298 | 0.2190 | 65.6% |
| HLTV rank | 651 | 0.6244 | 0.2169 | 65.6% |
| VRS points | 651 | 0.6265 | 0.2182 | 65.6% |
| VRS rank | 651 | 0.6317 | 0.2197 | 65.7% |

Elo − HLTV points log-loss gain is +0.0220 (90% CI +0.0023 to +0.0381, events resampled); Elo − HLTV rank gain is +0.0166 (90% CI +0.0024 to +0.0306). HLTV adds no detectable information beyond Elo: the encompassing λ is 0.11 (90% CI −0.20 to 0.47) for points and 0.14 (−0.15 to 0.45) for rank ([elo-experiments.md](elo-experiments.md), 2026-11-18).

Current parameters (`scripts/lib/elo/params.json`):

- K is 12 per map.
- `seriesMapTemp` is 0.9, and `seriesMapTempOnline` is also 0.9 (a split was rejected 2026-11-18).
- `marginWeight` is 0.75, and OT wins count as a 1-round margin.
- `onlineK` is 1, `tierK` is 0.9, `crossRegionK` is 0.75 and `standInK` is 1.2.
- `regress`, `newRosterRegress` and `gameRegress` are 0.
- `tierGap` is 800 (the search bound), and `provisionalK` 2 applies over 100 maps (the search bound).
- `burstMaps` is 16 and `burstDays` is 16.
- `newLanOffset` takes 160 points off a lineage's LAN predictions, fading to 0 over its first 10 maps (`newLanMaps`). It applies to predictions only. It's judged on unranked series (2026-11-24).
- `kMap` is 8, `mapShrink` is 0.01 and `coreWindow` is 7.
- `regionPriorOceania` is −175 and `oceaniaTemp` is 1.4 (tuned on 2025 alone; 2026 had already been looked at, so they need a recheck on 2027).

What these values assume about the game, and the evidence for each assumption, is in [elo-assumptions.md](elo-assumptions.md).

How each value was reached, and what was rejected, is in [elo-experiments.md](elo-experiments.md). `tierGap`, `kMap` and `seriesMapTemp` move a lot between years, so treat their exact values as soft (2026-11-19 entries).
