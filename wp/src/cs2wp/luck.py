"""Luck-adjusted map results (Phase 7): the round margin had every duel gone at its expected rate, a hot-hand check
on whether duel residuals carry over from one map to the next, and a test of whether Elo carries past luck forward."""

import json
import math

import numpy as np
import polars as pl
from sklearn.linear_model import LogisticRegression

from . import credit, data, warcheck
from .duels import FOLDS, event_folds
from .duelstats import _mults, _z_ci, duel_values, player_split_half
from .paths import (CLUTCH_ENTRIES, CREDITS, DUEL_AIM, DUEL_PLAYERS, DUEL_TEAM_MAPS, DUELS, ELO_LUCK, ELO_LUCK_LIVE,
                    EXCHANGES, LUCK_MAPS, PLAYER_SKILL, PLAYER_SKILL_ADJ, ROLE_ROUNDS, STATES, TEAM_MAP_RESIDUALS, TEAM_STAT_MAPS, WAR_REPORTS)
from .states import CT, T

RESAMPLES = 1000
MIN_MAP_DUELS = 8
# Duels a player (or stint) needs outside the event for its baseline to count.
MIN_OTHER_DUELS = 150
# The treated rule of `backtest-elo --luck`: both teams need this many maps in the window before the series.
MIN_TRAILING_MAPS = 5
TRAILING_SECONDS = 120 * 86400
# Exploratory θ half-lives in days for the `value` variant, written to luck-maps.jsonl as `xMarginValueH<days>`.
HALF_LIVES = (180, 365, 730)
# Passes of `opponent_adjusted` behind the exploratory `adj` variant (`xMarginValueAdj`, player-skill-adj.json).
ADJUST_PASSES = 2
# Damage exchanges a player needs for the `dmg` split-half.
MIN_EXCHANGES = 100
# Trailing per-map means in rounds of margin, team minus opponent.
CARRY = {"exec": "Execution (skill + luck)", "exec_skill": "Skill part", "exec_luck": "Luck part",
         "exec_luck_value": "Luck part, value-weighted", "conv": "Round conversion over duels",
         "luck_full": "Value-weighted luck + round conversion"}


def kill_stakes(states: pl.DataFrame, tables: dict[str, pl.DataFrame]) -> pl.DataFrame:
    """Adds `stake`, the round win probability riding on a duel: the man-count value of the attacker's kill plus that
    of the victim's had it gone the other way. `states` has attacker_side, pre_bomb_planted, pre_ct_alive, pre_t_alive."""
    def value(side: pl.Expr, name: str) -> pl.DataFrame:
        events = states.with_row_index("_i").select("_i", "pre_bomb_planted", "pre_ct_alive", "pre_t_alive",
                                                    side.cast(pl.Int64).alias("actor_side"), pl.lit("kill").alias("event"),
                                                    pl.lit(None, dtype=pl.Float64).alias("v"))
        return credit.neutral_values(events, tables).sort("_i").select(pl.col("v_mancount").alias(name))

    a_side = pl.col("attacker_side")
    return pl.concat([states, value(a_side, "_a"), value(pl.when(a_side == CT).then(T).otherwise(CT), "_v")],
                     how="horizontal").with_columns((pl.col("_a") + pl.col("_v")).alias("stake")).drop("_a", "_v")


def duel_stakes(duels: pl.DataFrame) -> pl.DataFrame:
    """(key, kill, stake) for every duel whose kill is in its map's state events."""
    tables = {n: pl.read_parquet(CREDITS / f"neutral-{n}.parquet") for n in ("coarse", "fine", "base")}
    cols = ["key", "round_num", "tick", "victim", "pre_bomb_planted", "pre_ct_alive", "pre_t_alive"]
    frames = []
    for (key,) in duels.select("key").unique().iter_rows():
        path = STATES / key.replace("/", "-") / "events.parquet"
        if path.exists():
            frames.append(pl.read_parquet(path, columns=[*cols, "kind", "lethal"])
                          .filter((pl.col("kind") == "damage") & pl.col("lethal")).select(cols))
    states = pl.concat(frames).with_columns(pl.col("round_num").cast(pl.Int32), pl.col("victim").cast(pl.UInt64))
    joined = (duels.select("key", "kill", "round_num", "tick", "victim", "attacker_side")
              .join(states.unique(["key", "round_num", "tick", "victim"]), on=["key", "round_num", "tick", "victim"]))
    return kill_stakes(joined, tables).select("key", "kill", "stake")


def map_rows(team_maps: pl.DataFrame, residuals: pl.DataFrame, elo: list[tuple[str, dict, dict]]) -> pl.DataFrame:
    """One row per demo map, from the Elo feed's teams[0] view: signed round margin, result, execution and duels."""
    keys = pl.DataFrame({"key": [k for k, _, _ in elo], "match2id": [r["match2id"] for _, _, r in elo],
                         "index": [r["index"] for _, _, r in elo], "team0": [r["teams"][0] for _, _, r in elo],
                         "t": [r["t"] for _, _, r in elo]})
    score = residuals.select("key", "lp_team", "rounds", "rounds_won", "elo")
    opp = residuals.select("key", pl.col("lp_team").alias("opponent"), pl.col("elo").alias("elo_opp"))
    return (team_maps.select("key", "series", "event", "date", "lp_team", "opponent", "exec", "exec_skill", "exec_luck",
                             "exec_value", "exec_skill_value", "exec_luck_value", pl.col("conv").fill_null(0.0), "duels",
                             pl.col(r"^exec_luck_value_(h\d+|adj|spd|aim)$"), pl.col(r"^(adv|dmg)_luck$"),
                             pl.col(r"^(spd|aim)_part$"))
            .join(score, on=["key", "lp_team"])
            .join(opp, on=["key", "opponent"])
            .join(keys, left_on=["key", "lp_team"], right_on=["key", "team0"])
            .with_columns((2 * pl.col("rounds_won") - pl.col("rounds")).alias("margin"),
                          ((pl.col("elo") - pl.col("elo_opp")) * math.log(10) / 400).alias("elo_logit"))
            .with_columns((pl.col("margin") > 0).cast(pl.Int64).alias("y"))
            .drop("elo", "elo_opp")
            .sort("t", "key"))


def skill_k() -> float:
    """The player split-half `k` in duels that `cs2wp duel-stats` used, recovered from `reliability = n / (n + k)`."""
    players = pl.read_parquet(DUEL_PLAYERS).filter(pl.col("reliability") > 0)
    if players.height == 0:
        raise ValueError(f"{DUEL_PLAYERS} has no finite split-half k; rerun `cs2wp duel-stats`")
    first = players.row(0, named=True)
    return first["duels"] * (1 - first["reliability"]) / first["reliability"]


def player_priors(values: pl.DataFrame, k: float, half_life: float | None = None) -> pl.DataFrame:
    """Per (steamid, event): θ, execution per duel shrunk by `k` duels, from duels dated before the event's first day,
    and `n`, those duels. With `half_life` (days) each duel counts `0.5^(age / half_life)` in both sums."""
    day = pl.col("date").str.to_date().alias("day")
    daily = values.group_by("steamid", day).agg(pl.col("exec").sum().alias("e"), pl.len().cast(pl.Float64).alias("d"))
    # Decay as a running sum of 2^(x/h)-scaled values, divided by 2^(x/h) at the event; x counts days from the first duel.
    origin = daily["day"].min()
    growth = (2.0 ** ((pl.col("day") - origin).dt.total_days() / half_life)) if half_life else pl.lit(1.0)
    daily = (daily.with_columns(pl.col("e", "d") * growth).sort("steamid", "day")
             .with_columns(pl.col("e", "d").cum_sum().over("steamid")).sort("day"))
    starts = values.group_by("event").agg(day.min())
    units = values.select("steamid", "event").unique().join(starts, on="event").sort("day")
    return (units.join_asof(daily, on="day", by="steamid", strategy="backward", allow_exact_matches=False,
                            check_sortedness=False)
            .with_columns(pl.col("e", "d").fill_null(0.0) / growth)
            .with_columns((pl.col("e") / (pl.col("d") + k)).alias("theta"), pl.col("d").alias("n"))
            .select("steamid", "event", "theta", "n"))


def opponent_adjusted(values: pl.DataFrame, priors: pl.DataFrame) -> pl.DataFrame:
    """`values` with each duel view's `exec` plus the opponent's θ, so θ from it is skill against an average opponent
    rather than against whoever a player happened to face. Duels within a closed pool (a tier-2 scene, say) would
    otherwise average 0 like the tier-1 pool, since execution is zero-sum within a duel."""
    opp = priors.select(pl.col("steamid").alias("opponent"), "event", pl.col("theta").alias("_theta_opp"))
    return (values.join(opp, on=["opponent", "event"], how="left")
            .with_columns(pl.col("exec") + pl.col("_theta_opp").fill_null(0.0)).drop("_theta_opp"))


def adjusted_priors(values: pl.DataFrame, k: float, passes: int = ADJUST_PASSES) -> tuple[pl.DataFrame, pl.DataFrame]:
    """(priors, values) after `passes` rounds of `opponent_adjusted`, each from the previous round's θ."""
    priors, adjusted = player_priors(values, k), values
    for _ in range(passes):
        adjusted = opponent_adjusted(values, priors)
        priors = player_priors(adjusted, k)
    return priors, adjusted


def map_reliability(values: pl.DataFrame, priors: pl.DataFrame, k: float) -> pl.DataFrame:
    """Per map `key`: `reliability`, the mean over duel views of both players' `n / (n + k)`, the share of θ that is
    their own record rather than the prior. 1 when every θ rests on many duels, 0 when none has history."""
    r = (pl.col("n") / (pl.col("n") + k)).alias("r")
    own = priors.select("steamid", "event", r)
    return (values.select("key", "event", "steamid", "opponent")
            .join(own, on=["steamid", "event"])
            .join(own.rename({"steamid": "opponent", "r": "r_opp"}), on=["opponent", "event"])
            .group_by("key").agg(((pl.col("r") + pl.col("r_opp")) / 2).mean().alias("reliability")))


def player_skill(values: pl.DataFrame, players: pl.DataFrame, times: pl.DataFrame) -> tuple[dict[str, list], dict]:
    """Per Liquipedia player page, `[t, exec, duels]` for each demo series sorted by `t`, the Elo feed's series time.
    `players` maps (key, steamid) to `lp_player`, `times` maps key to `t`. Also returns the share of duels dropped for
    having no page, and of the rest, for having no Elo row."""
    per = (values.select("key", "steamid", "exec").join(players, on=["key", "steamid"], how="left")
           .join(times, on="key", how="left"))
    paged = per.filter(pl.col("lp_player").is_not_null())
    timed = paged.filter(pl.col("t").is_not_null())
    series = (timed.group_by("lp_player", "t").agg(pl.col("exec").sum(), pl.len().alias("duels"))
              .sort("lp_player", "t"))
    out: dict[str, list] = {}
    for player, t, e, d in series.iter_rows():
        out.setdefault(player, []).append([t, round(e, 4), d])
    return out, {"unmapped": 1 - paged.height / max(1, per.height), "untimed": 1 - timed.height / max(1, paged.height)}


def with_skill(team_maps: pl.DataFrame, values: pl.DataFrame, teams: pl.DataFrame, priors: pl.DataFrame) -> pl.DataFrame:
    """Adds `exec_skill`, the execution a team's duels should yield given both players' θ, and
    `exec_luck = exec − exec_skill`. Halved differences as in `duelstats.pair_maps`, so the two teams sum to zero.

    `exec_value`, `exec_skill_value` and `exec_luck_value` are the same sums with each duel weighted by `stake` (1 where
    `values` has none), so they are in rounds."""
    if "stake" not in values.columns:
        values = values.with_columns(pl.lit(1.0).alias("stake"))
    skill = pl.col("theta_self") - pl.col("theta_opp")
    sums = ["s", "ev", "sv"]
    priors = priors.select("steamid", "event", "theta")
    per = (values.join(priors.rename({"theta": "theta_self"}), on=["steamid", "event"])
           .join(priors.rename({"steamid": "opponent", "theta": "theta_opp"}), on=["opponent", "event"])
           .join(teams, on=["key", "steamid"])
           .group_by("key", "lp_team").agg(skill.sum().alias("s"), (pl.col("exec") * pl.col("stake")).sum().alias("ev"),
                                           (skill * pl.col("stake")).sum().alias("sv")))

    def halved(c: str) -> pl.Expr:
        return (pl.col(c).fill_null(0.0) - pl.col(f"{c}_opp").fill_null(0.0)) / 2

    return (team_maps.join(per, on=["key", "lp_team"], how="left")
            .join(per.rename({"lp_team": "opponent", **{c: f"{c}_opp" for c in sums}}), on=["key", "opponent"], how="left")
            .with_columns(halved("s").alias("exec_skill"), halved("ev").alias("exec_value"),
                          halved("sv").alias("exec_skill_value"), (halved("ev") - halved("sv")).alias("exec_luck_value"))
            .with_columns((pl.col("exec") - pl.col("exec_skill")).alias("exec_luck"))
            .drop(*sums, *(f"{c}_opp" for c in sums)))


def win_prob(x_margin: np.ndarray, y: np.ndarray, folds: np.ndarray) -> np.ndarray:
    """Out-of-fold P(win | x_margin), with no intercept: every row is one team's view and the other's is its negative."""
    y_hat = np.empty(len(y))
    for f in range(folds.max() + 1):
        test = folds == f
        fit = LogisticRegression(fit_intercept=False, C=1e4).fit(x_margin[~test, None], y[~test])
        y_hat[test] = fit.predict_proba(x_margin[test, None])[:, 1]
    return y_hat


def cross_fit(rows: pl.DataFrame, folds: np.ndarray,
              col: str | list[str] = "exec") -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Out-of-fold β (rounds of margin per unit of `col`), x_margin and P(win | x_margin). A list of columns is fit
    jointly and returns one β column each. No intercept, as in `win_prob`."""
    margin, y = rows["margin"].to_numpy().astype(float), rows["y"].to_numpy()
    X = rows.select([col] if isinstance(col, str) else col).to_numpy().astype(float)
    beta = np.empty(X.shape)
    for f in range(folds.max() + 1):
        test = folds == f
        beta[test] = np.linalg.lstsq(X[~test], margin[~test], rcond=None)[0]
    x_margin = margin - (beta * X).sum(axis=1)
    return (beta[:, 0] if isinstance(col, str) else beta), x_margin, win_prob(x_margin, y, folds)


def other_event_residuals(per_map: pl.DataFrame, unit: str) -> pl.DataFrame:
    """Execution per duel on each map minus the unit's rate on every other event.

    Removing the mean of the same event would make a map's residual and its neighbour's negatively correlated."""
    totals = per_map.group_by(unit).agg(pl.col("exec").sum().alias("e_all"), pl.col("duels").sum().alias("d_all"))
    by_event = per_map.group_by(unit, "event").agg(pl.col("exec").sum().alias("e_ev"), pl.col("duels").sum().alias("d_ev"))
    other_d = pl.col("d_all") - pl.col("d_ev")
    return (per_map.join(totals, on=unit).join(by_event, on=[unit, "event"])
            .filter((other_d >= MIN_OTHER_DUELS) & (pl.col("duels") >= MIN_MAP_DUELS))
            .with_columns((pl.col("exec") / pl.col("duels") - (pl.col("e_all") - pl.col("e_ev")) / other_d).alias("resid")))


def consecutive_pairs(resid: pl.DataFrame, unit: str) -> pl.DataFrame:
    """Each map paired with the unit's next map in the same event, flagged when both are in one series."""
    ordered = resid.with_columns(pl.col("key").str.split("/m").list.get(1).cast(pl.Int64).alias("map_number"),
                                 pl.col("series").cast(pl.Int64).alias("series_n")).sort(unit, "date", "series_n", "map_number")
    nxt = [pl.col(c).shift(-1).over(unit, "event").alias(f"{c}_next") for c in ("resid", "series", "duels")]
    return (ordered.with_columns(*nxt).filter(pl.col("resid_next").is_not_null())
            .with_columns((pl.col("series") == pl.col("series_next")).alias("same_series")))


def pair_corr(pairs: pl.DataFrame, resamples: int, seed: int = 0) -> dict:
    """Pearson r of a map's residual with the next one's, with a 90% interval from resampling events."""
    if pairs.height < 20:
        return {"pairs": pairs.height, "events": pairs["event"].n_unique(), "r": None, "r_ci": (None, None)}
    a, b = pairs["resid"].to_numpy(), pairs["resid_next"].to_numpy()
    _, ev = np.unique(pairs["event"].to_numpy(), return_inverse=True)
    r = float(np.corrcoef(a, b)[0, 1])

    def weighted(w: np.ndarray) -> float | None:
        if w.sum() < 3:
            return None
        ma, mb = (w @ a) / w.sum(), (w @ b) / w.sum()
        va, vb = w @ (a - ma) ** 2, w @ (b - mb) ** 2
        return None if va <= 0 or vb <= 0 else float((w @ ((a - ma) * (b - mb))) / np.sqrt(va * vb))

    boot = [weighted(m[ev]) for m in _mults(int(ev.max()) + 1, resamples, seed)]
    return {"pairs": pairs.height, "events": int(ev.max()) + 1, "r": r, "r_ci": _z_ci(r, boot)}


def hot_hand(values: pl.DataFrame, team_maps: pl.DataFrame, resamples: int) -> dict:
    per_player = (values.group_by("key", "steamid").agg(pl.col("exec").sum(), pl.len().cast(pl.Float64).alias("duels"),
                                                        pl.col("event", "date").first())
                  .with_columns(pl.col("key").str.split("/").list.first().alias("series")))
    per_team = team_maps.select("key", "series", "event", "date", "lp_team", "stint_id", "exec", "duels")
    out = {}
    for level, frame, unit, pair_unit in (("player", per_player, "steamid", "steamid"),
                                         ("team", per_team, "stint_id", "lp_team")):
        pairs = consecutive_pairs(other_event_residuals(frame, unit), pair_unit)
        out[level] = {name: pair_corr(pairs.filter(sel), resamples)
                      for name, sel in (("same_series", pl.col("same_series")), ("next_series", ~pl.col("same_series")))}
    return out


def trailing_rows(rows: pl.DataFrame, long: pl.DataFrame, stats: list[str]) -> pl.DataFrame:
    """`rows` restricted to maps where both teams have `MIN_TRAILING_MAPS` maps in the window before the series, with
    each stat's trailing per-map mean as team minus opponent. `long` has one row per (key, lp_team) with `t`."""
    history: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    for (team,), g in long.sort("t").group_by("lp_team", maintain_order=True):
        history[team] = (g["t"].to_numpy(), g.select(stats).to_numpy().astype(float))

    def mean_before(team: str, t: int) -> np.ndarray | None:
        ts, x = history[team]
        # Maps of one series share `t`, so a series is never in its own window.
        lo, hi = np.searchsorted(ts, t - TRAILING_SECONDS, side="left"), np.searchsorted(ts, t, side="left")
        return x[lo:hi].mean(axis=0) if hi - lo >= MIN_TRAILING_MAPS else None

    keep, diffs = [], []
    for team, opponent, t in rows.select("lp_team", "opponent", "t").iter_rows():
        a, b = mean_before(team, t), mean_before(opponent, t)
        keep.append(a is not None and b is not None)
        if keep[-1]:
            diffs.append(a - b)
    d = np.array(diffs).reshape(-1, len(stats))
    return rows.filter(pl.Series(keep)).with_columns(*(pl.Series(f"trail_{s}", d[:, i]) for i, s in enumerate(stats)))


def margin_coef(rows: pl.DataFrame, feature: str, resamples: int, seed: int = 0) -> dict:
    """No-intercept OLS of the round margin on Elo and the trailing feature: the feature's coefficient, in rounds of
    margin per round of trailing per-map mean, with a 90% interval from resampling events."""
    X = rows.select("elo_logit", feature).to_numpy().astype(float)
    y = rows["margin"].to_numpy().astype(float)
    _, ev = np.unique(rows["event"].to_numpy(), return_inverse=True)

    def coef(w: np.ndarray) -> float:
        return float(np.linalg.solve(X.T @ (X * w[:, None]), X.T @ (w * y))[1])

    boot = np.array([coef(m[ev]) for m in _mults(int(ev.max()) + 1, resamples, seed)])
    return {"coef": coef(np.ones(len(y))), "ci": (float(np.quantile(boot, 0.05)), float(np.quantile(boot, 0.95)))}


def carryover(rows: pl.DataFrame, long: pl.DataFrame, resamples: int, year: str | None = None,
              stats: dict[str, str] = CARRY) -> dict:
    """Does a team's recent luck predict its next map once Elo is in the model? If Elo has absorbed luck, the luck
    part's coefficient is negative. `year` keeps only that year's maps as outcomes; windows still reach back before it."""
    treated = trailing_rows(rows, long, list(stats))
    if year:
        treated = treated.filter(pl.col("date").str.starts_with(year))
    base = warcheck.cv_losses(treated, ["elo_logit"])
    events = treated["event"].to_numpy()
    out = {"maps": treated.height, "events": int(treated["event"].n_unique()), "elo_loss": float(base.mean()), "stats": {}}
    for stat in stats:
        feature = f"trail_{stat}"
        gain = base - warcheck.cv_losses(treated, ["elo_logit", feature])
        out["stats"][stat] = {**margin_coef(treated, feature, resamples), "sd": float(treated[feature].std()),
                              "gain": float(gain.mean()), "gain_ci": warcheck.paired_ci(gain, events)}
    return out


def carry_verdict(carry: dict) -> str:
    lo, hi = carry["stats"]["exec_luck"]["ci"]
    if hi < 0:
        return ("the luck part's coefficient is negative with its interval below 0, so Elo carries past duel luck "
                "forward. The engine test with the skill variant decides whether `luckWeight` ships.")
    if lo > 0:
        return ("the luck part's coefficient is positive, so what θ leaves behind still predicts winning: Elo "
                "under-reacts to it, and discounting it would hurt.")
    return ("the luck part's interval includes 0, so Elo isn't measurably misled by past duel luck. An engine gain "
            "from discounting it would be too small to detect.")


def _f(v, d=3):
    return "n/a" if v is None else f"{v:+.{d}f}"


def _ci(ci, d=3):
    return "n/a" if ci[0] is None else f"({ci[0]:+.{d}f}, {ci[1]:+.{d}f})"


def carry_table(carry: dict, stats: dict[str, str] = CARRY) -> list[str]:
    lines = ["| Trailing feature | SD (rounds) | Margin coefficient | 90% CI | Log-loss gain | 90% CI |",
             "| --- | --- | --- | --- | --- | --- |"]
    for stat, name in stats.items():
        s = carry["stats"][stat]
        lines.append(f"| {name} | {s['sd']:.2f} | {_f(s['coef'], 2)} | {_ci(s['ci'], 2)} | {_f(s['gain'], 4)} | "
                     f"{_ci(s['gain_ci'], 4)} |")
    return lines


def report_lines(rows: pl.DataFrame, beta_full: float, r2: float, ll: dict, hh: dict, verdict: dict, skill: dict,
                 carry: dict, value: dict, full: dict, carry_2025: dict) -> list[str]:
    lines = [
        "# Luck-adjusted map results", "",
        f"{rows.height:,} demo maps on {rows['event'].n_unique()} events with duel expectations, Elo rows and scores. "
        "`exec` is the teams[0] view of duels won minus expected; `x_margin = margin − β · exec` is the round margin had "
        f"every duel gone at its expected rate. β and `P(win | x_margin)` are cross-fit over {FOLDS} event folds.", "",
        f"- β (full fit): {beta_full:.3f} rounds of margin per duel won above expectation; exec explains "
        f"{100 * r2:.1f}% of the margin's variance.",
        f"- Log loss of the map result from `x_margin` (cross-fit): {ll['x_margin']:.4f}; a coin flip scores 0.6931.",
        f"- Maps whose `x_margin` points the other way from the real result: {ll['flipped']:,} "
        f"({100 * ll['flipped'] / rows.height:.1f}%).", "",
        "## Skill-adjusted luck", "",
        "The duel model has no player identity, so `exec` holds duel skill as well as luck. Each player's θ is their "
        f"execution per duel before the event's first day, shrunk by k = {skill['k']:,.0f} duels (the split-half k of "
        "`cs2wp duel-stats`). `exec_skill` sums `θ_self − θ_opponent` over a team's duels, `exec_luck = exec − "
        "exec_skill`, and `x_margin_skill = margin − β · exec_luck`.", "",
        f"- Slope of `exec` on `exec_skill` per map: {skill['slope']:.2f} (1 means θ is a calibrated forecast).",
        f"- `exec_skill` SD {skill['sd_skill']:.2f} duels per map against {skill['sd_exec']:.2f} for `exec`; it explains "
        f"{100 * skill['r2']:.1f}% of `exec`'s variance.",
        f"- β on `exec_luck`: {skill['beta']:.3f}. Log loss of the map result from `x_margin_skill`: "
        f"{ll['x_margin_skill']:.4f}; it points the other way from the real result on {ll['flipped_skill']:,} maps "
        f"({100 * ll['flipped_skill'] / rows.height:.1f}%).", "",
        "## Value-weighted luck", "",
        "Each duel's luck is weighted by its stake: the man-count value of the attacker's kill plus the value of the "
        "victim's had it gone the other way (`neutral-fine.parquet`, by side, bomb planted and both alive counts). "
        "`exec_luck_value = Σ (win − p − (θ_self − θ_opponent)) · stake` is in rounds, and `x_margin_value = margin − β · "
        "exec_luck_value`.", "",
        f"- Stakes found for {100 * value['matched']:.1f}% of duels; the rest get the mean stake. Mean {value['mean']:.3f}, "
        f"quartiles {value['q25']:.3f} / {value['q50']:.3f} / {value['q75']:.3f}, top 1% above {value['q99']:.3f}.",
        f"- β on `exec_luck_value`: {value['beta']:.3f} rounds of margin per round of luck.",
        f"- Margin variance explained out of fold: {100 * value['r2_value']:.1f}% by `exec_luck_value` against "
        f"{100 * value['r2_luck']:.1f}% by `exec_luck`.",
        f"- Log loss of the map result from `x_margin_value`: {ll['x_margin_value']:.4f}; it points the other way from "
        f"the real result on {ll['flipped_value']:,} maps ({100 * ll['flipped_value'] / rows.height:.1f}%).", "",
        "## Non-duel luck and the skill control", "",
        "`conv` is rounds won minus the rounds expected from each round's buys, gun kills and opening duel (`cs2wp "
        "team-stats`). `x_margin_full = margin − β_v · exec_luck_value − β_c · conv`, with both βs fit jointly. "
        "`x_margin_skillonly = margin + β · exec_skill_value` is the value variant with the luck removal left out.", "",
        f"- `conv` found for {100 * full['covered']:.1f}% of maps; the rest get 0. Its correlation with "
        f"`exec_luck_value` per map is {full['corr']:.2f}.",
        f"- Joint β: {full['beta_value']:.3f} on `exec_luck_value`, {full['beta_conv']:.3f} on `conv`.",
        f"- Margin variance explained out of fold: {100 * full['r2']:.1f}% against {100 * value['r2_value']:.1f}% for "
        "`exec_luck_value` alone.",
        f"- Log loss of the map result from `x_margin_full`: {ll['x_margin_full']:.4f} ({ll['flipped_full']:,} maps "
        f"flipped). `x_margin_skillonly` keeps the real margin, so it flips only {ll['flipped_skillonly']:,}.", "",
        f"Carryover on 2025 maps only ({carry_2025['maps']:,} maps on {carry_2025['events']} events, Elo alone "
        f"{carry_2025['elo_loss']:.4f}), which is the table the full variant is judged on:", "",
        *carry_table(carry_2025), "",
        "## Carryover: does Elo carry luck forward?", "",
        f"{carry['maps']:,} maps on {carry['events']} events where both teams have {MIN_TRAILING_MAPS}+ demo maps in the "
        f"{TRAILING_SECONDS // 86400} days before the series. Each feature is a trailing per-map mean in rounds of margin "
        "(duel stats × β), team minus opponent. The coefficient is from a no-intercept OLS of the map's round margin on "
        "the Elo logit and the feature; the gain is the leave-one-event-out log-loss change from adding the feature to "
        f"Elo (Elo alone: {carry['elo_loss']:.4f}). Intervals are 90%, resampling events. If Elo has absorbed luck, the "
        "luck part's coefficient is negative.", "",
        *carry_table(carry),
    ]
    lines += [
        "", f"**Reading:** {carry_verdict(carry)}", "",
        "## Hot-hand check", "",
        "Execution per duel on each map minus the unit's rate on every other event (players: steamid; teams: IGL stint), "
        f"for maps with {MIN_MAP_DUELS}+ duels and units with {MIN_OTHER_DUELS}+ duels elsewhere. Each map is paired with "
        "the unit's next map in the same event. Same-series pairs share an opponent, whose strength the duel model "
        "doesn't see, so they can correlate without any form; next-series pairs are the test. Intervals are 90%, "
        "resampling events.", "",
        "| Level | Pairs | Events | r | 90% CI |", "| --- | --- | --- | --- | --- |",
    ]
    for level in ("player", "team"):
        for name in ("next_series", "same_series"):
            r = hh[level][name]
            lines.append(f"| {level}, {name.replace('_', ' ')} | {r['pairs']:,} | {r['events']} | {_f(r['r'])} | "
                         f"{_ci(r['r_ci'])} |")
    lines += ["", f"**Reading:** {verdict['text']}"]
    return lines


def verdict_of(hh: dict) -> dict:
    """Next-series r at the player level decides it: a positive interval means part of the residual is form."""
    r = hh["player"]["next_series"]
    lo = r["r_ci"][0]
    if lo is not None and lo > 0:
        return {"form": True, "form_share": r["r"],
                "text": f"next-map player residuals correlate at r = {r['r']:.3f}, so about {100 * r['r']:.0f}% of a "
                        "map's duel residual is form that carries over. Treat the tuned `luckWeight` as an upper bound."}
    return {"form": False, "form_share": 0.0,
            "text": "the next-series interval includes 0, so duel residuals behave like luck and the tuned "
                    "`luckWeight` stands."}


def _log_loss(y: np.ndarray, y_hat: np.ndarray) -> float:
    return float(warcheck._log_loss(y, y_hat).mean())


def variant_values(duels: pl.DataFrame, stakes: pl.DataFrame, col: str) -> pl.DataFrame:
    """`duel_values` with `col` as the duel expectation, each view with its duel's stake (the mean where none)."""
    v = duel_values(duels.with_columns(pl.col(col).alias("p"))).join(stakes, on=["key", "kill"], how="left")
    return v.with_columns(pl.col("stake").fill_null(pl.col("stake").mean()))


def luck_of(team_maps: pl.DataFrame, values: pl.DataFrame, teams: pl.DataFrame, k: float, name: str) -> pl.DataFrame:
    """(key, lp_team, `name`): stake-weighted luck from `values` with θ recomputed from them, as `exec_luck_value`."""
    out = with_skill(team_maps.select("key", "lp_team", "opponent", "exec"), values, teams, player_priors(values, k))
    return out.select("key", "lp_team", pl.col("exec_luck_value").alias(name))


def team_sum(values: pl.DataFrame, teams: pl.DataFrame, team_maps: pl.DataFrame, cols: list[str]) -> pl.DataFrame:
    """(key, lp_team, *cols): each column summed over the team's views, halved team minus opponent."""
    per = values.join(teams, on=["key", "steamid"]).group_by("key", "lp_team").agg(pl.col(cols).sum())
    return (team_maps.select("key", "lp_team", "opponent")
            .join(per, on=["key", "lp_team"], how="left")
            .join(per.rename({"lp_team": "opponent", **{c: f"{c}_opp" for c in cols}}), on=["key", "opponent"], how="left")
            .select("key", "lp_team", *((pl.col(c).fill_null(0.0) - pl.col(f"{c}_opp").fill_null(0.0)) / 2
                                        for c in cols)))


def adv_luck(team_maps: pl.DataFrame, entries: pl.DataFrame) -> pl.DataFrame:
    """(key, lp_team, adv_luck): the team's man-advantage conversion (`conv` over `adv` entries) minus the opponent's.
    Maps without clutch entries get 0."""
    adv = (entries.filter(pl.col("cls") == "adv").group_by("key", pl.col("team").alias("lp_team"))
           .agg(pl.col("conv").sum().alias("a")))
    return (team_maps.select("key", "lp_team", "opponent")
            .join(adv, on=["key", "lp_team"], how="left")
            .join(adv.rename({"lp_team": "opponent", "a": "a_opp"}), on=["key", "opponent"], how="left")
            .select("key", "lp_team", (pl.col("a").fill_null(0.0) - pl.col("a_opp").fill_null(0.0)).alias("adv_luck")))


def exchange_values(ex: pl.DataFrame) -> pl.DataFrame:
    """Each damage exchange (`cs2wp duels --aim`) from both players' views: `exec` is damage share minus its
    expectation, `stake` total damage / 100, so θ and luck reuse the duel machinery."""
    r = pl.col("share") - pl.col("s_hat")
    keep = ["key", "event", "date"]
    return pl.concat([
        ex.select(*keep, pl.col("attacker").alias("steamid"), pl.col("victim").alias("opponent"), r.alias("exec"),
                  pl.col("weight").alias("stake")),
        ex.select(*keep, pl.col("victim").alias("steamid"), pl.col("attacker").alias("opponent"), (-r).alias("exec"),
                  pl.col("weight").alias("stake")),
    ])


def player_halves(values: pl.DataFrame, cols: list[str], min_n: float) -> pl.DataFrame:
    """Per (key, steamid) sums of `cols` and `n` views, for players with `min_n`+ views, in alternating-series halves."""
    pm = (values.group_by("key", "steamid").agg(pl.col(cols).sum(), pl.len().cast(pl.Float64).alias("n"),
                                                pl.col("date").first())
          .with_columns(pl.col("key").str.split("/").list.first().alias("series")))
    eligible = pm.group_by("steamid").agg(pl.col("n").sum()).filter(pl.col("n") >= min_n)["steamid"]
    return warcheck._alternating(pm.filter(pl.col("steamid").is_in(eligible.implode())), ["steamid"])


def part_values(duels: pl.DataFrame) -> pl.DataFrame:
    """Each duel from both players' views with `spd_part = p_spd − p` and `aim_part = p_aim − p_spd`: what the speed
    fix and aim moved into the expectation, out of the luck residual."""
    keep = ["key", "event", "date"]
    spd, aim = pl.col("p_spd") - pl.col("p"), pl.col("p_aim") - pl.col("p_spd")
    return pl.concat([
        duels.select(*keep, pl.col("attacker").alias("steamid"), spd.alias("spd_part"), aim.alias("aim_part")),
        duels.select(*keep, pl.col("victim").alias("steamid"), (-spd).alias("spd_part"), (-aim).alias("aim_part")),
    ])


def phase2_variants(gate: dict, columns: list[str]) -> dict[str, list[str]]:
    """Name → luck columns, β fit jointly, for every phase-2 variant whose inputs exist. The adv and dmg terms sit on
    the aim luck if the aim gate passed, else on the speed-fixed luck if that passed, else on today's value luck."""
    out = {}
    for name, col in (("ValueSpd", "exec_luck_value_spd"), ("ValueAim", "exec_luck_value_aim")):
        if col in columns:
            out[name] = [col]
    if gate.get("aim_keep") and "exec_luck_value_aim" in columns:
        base, base_col = "ValueAim", "exec_luck_value_aim"
    elif gate.get("speed_keep") and "exec_luck_value_spd" in columns:
        base, base_col = "ValueSpd", "exec_luck_value_spd"
    else:
        base, base_col = "Value", "exec_luck_value"
    terms = [t for t in ("adv_luck", "dmg_luck") if t in columns]
    for t in terms:
        out[f"{base}{t[:3].capitalize()}"] = [base_col, t]
    if len(terms) == 2:
        out[f"{base}All"] = [base_col, *terms]
    return out


P2_CARRY = {"luck_spd": "Luck part, speed-fixed", "luck_aim": "Luck part, aim", "adv": "Man-advantage conversion",
            "dmg": "Damage-exchange luck", "spd_part": "Speed fix part (skill or luck?)",
            "aim_part": "Aim part (skill or luck?)"}


def phase2_lines(p2: dict) -> list[str]:
    if not p2.get("variants"):
        return []
    lines = ["", "## Luck form, phase 2", "",
             "Duel luck on the speed-fixed (`p_spd`) and aim (`p_aim`) duel models from `cs2wp duels --aim`, θ "
             "recomputed from each variant's own residuals with the same k, plus man-advantage conversion (`adv`) "
             f"and damage-exchange luck (`dmg`, θ shrunk by its own split-half k = {_f(p2.get('k_dmg'), 0)} "
             "exchanges). β is fit jointly over each variant's columns, cross-fit as above.", "",
             "| Variant | Columns | β (full fit) | Margin variance explained | Log loss | Flipped |",
             "| --- | --- | --- | --- | --- | --- |"]
    for name, r in p2["variants"].items():
        betas = ", ".join(f"{b:.3f}" for b in r["beta"])
        lines.append(f"| {name} | {', '.join(f'`{c}`' for c in r['cols'])} | {betas} | {100 * r['r2']:.1f}% | "
                     f"{r['ll']:.4f} | {r['flipped']:,} |")
    if p2.get("split"):
        lines += ["", "Player split-half (alternating series, players with enough views). A part whose r has its "
                  "interval above 0 is skill and belongs in `p`; one that doesn't persist but carries over negatively "
                  "below is luck.", "", "| Part | Players | r | 90% CI | k (views) |", "| --- | --- | --- | --- | --- |"]
        for name, s in p2["split"].items():
            k = "n/a" if s["k"] is None else ("∞" if math.isinf(s["k"]) else f"{s['k']:,.0f}")
            lines.append(f"| {name} | {s['players']:,} | {_f(s['r'])} | {_ci(s['r_ci'])} | {k} |")
    if p2.get("carry"):
        c = p2["carry"]
        lines += ["", f"Carryover, as above ({c['maps']:,} maps, Elo alone {c['elo_loss']:.4f}). New terms pass when "
                  "the coefficient's interval is below 0:", "", *carry_table(c, p2["carry_stats"])]
    if p2.get("hot_hand"):
        lines += ["", "Hot-hand check on the aim luck residual:", "", "| Level | Pairs | Events | r | 90% CI |",
                  "| --- | --- | --- | --- | --- |"]
        for level in ("player", "team"):
            r = p2["hot_hand"][level]["next_series"]
            lines.append(f"| {level}, next series | {r['pairs']:,} | {r['events']} | {_f(r['r'])} | {_ci(r['r_ci'])} |")
    return lines


def phase2_team_maps(team_maps: pl.DataFrame, duels: pl.DataFrame, stakes: pl.DataFrame, teams: pl.DataFrame,
                     k: float, resamples: int) -> tuple[pl.DataFrame, dict]:
    """`team_maps` with whichever phase-2 inputs exist (`exec_luck_value_spd`/`_aim`, `adv_luck`, `dmg_luck`,
    `spd_part`/`aim_part` in duels), and the split-half and hot-hand diagnostics."""
    from .duels import MIN_PLAYER_DUELS

    info: dict = {"split": {}}
    key = ["key", "lp_team"]
    for col, name in (("p_spd", "spd"), ("p_aim", "aim")):
        if col in duels.columns:
            vv = variant_values(duels, stakes, col)
            team_maps = team_maps.join(luck_of(team_maps, vv, teams, k, f"exec_luck_value_{name}"), on=key, how="left")
            if name == "aim":
                hh_maps = team_maps.drop("exec").join(team_sum(vv, teams, team_maps, ["exec"]), on=key, how="left")
                info["hot_hand"] = hot_hand(vv, hh_maps, resamples)
    if {"p_spd", "p_aim"} <= set(duels.columns):
        parts = part_values(duels)
        team_maps = team_maps.join(team_sum(parts, teams, team_maps, ["spd_part", "aim_part"]), on=key, how="left")
        halves = player_halves(parts, ["spd_part", "aim_part"], MIN_PLAYER_DUELS)
        for c in ("spd_part", "aim_part"):
            info["split"][c] = player_split_half(halves, c, "n", resamples)
    if CLUTCH_ENTRIES.exists():
        entries = pl.read_parquet(CLUTCH_ENTRIES, columns=["key", "team", "cls", "conv"])
        team_maps = team_maps.join(adv_luck(team_maps, entries), on=key, how="left")
    if EXCHANGES.exists():
        ev = exchange_values(pl.read_parquet(EXCHANGES))
        split = player_split_half(player_halves(ev, ["exec"], MIN_EXCHANGES), "exec", "n", resamples)
        info["split"]["dmg"] = split
        info["k_dmg"] = split["k"] if split["k"] is not None else math.inf
        team_maps = team_maps.join(luck_of(team_maps, ev, teams, info["k_dmg"], "dmg_luck"), on=key, how="left")
    return team_maps, info


def phase2_fit(rows: pl.DataFrame, team_maps: pl.DataFrame, folds: np.ndarray, gate: dict,
               resamples: int) -> tuple[pl.DataFrame, dict]:
    """Cross-fits every phase-2 variant onto `rows` as `x_margin_p2_<name>` / `y_hat_p2_<name>`, with full-fit βs,
    scores and the carryover of each new term in rounds."""
    variants = phase2_variants(gate, rows.columns)
    if not variants:
        return rows, {}
    cols = sorted({c for v in variants.values() for c in v})
    rows = rows.with_columns(pl.col(cols).fill_null(0.0))
    margin, y = rows["margin"].to_numpy().astype(float), rows["y"].to_numpy()
    out: dict = {"variants": {}}
    beta_of: dict[str, float] = {}
    for name, vc in variants.items():
        _, x, yh = cross_fit(rows, folds, vc if len(vc) > 1 else vc[0])
        rows = rows.with_columns(pl.Series(f"x_margin_p2_{name}", x), pl.Series(f"y_hat_p2_{name}", yh))
        beta = np.linalg.lstsq(rows.select(vc).to_numpy().astype(float), margin, rcond=None)[0]
        out["variants"][name] = {"cols": vc, "beta": [float(b) for b in beta], "r2": 1 - float((x ** 2).sum() / (margin ** 2).sum()),
                                 "ll": _log_loss(y, yh), "flipped": int(((x > 0) != (y == 1)).sum())}
        for c, b in zip(vc, beta):
            beta_of.setdefault(c, float(b))
    in_rounds = {"luck_spd": "exec_luck_value_spd", "luck_aim": "exec_luck_value_aim", "adv": "adv_luck",
                 "dmg": "dmg_luck"}
    stats = {s: P2_CARRY[s] for s, c in in_rounds.items() if c in beta_of}
    exprs = [(beta_of[c] * pl.col(c).fill_null(0.0)).alias(s) for s, c in in_rounds.items() if c in beta_of]
    if "aim_part" in team_maps.columns and "exec_luck_value_aim" in beta_of:
        # Parts are in duels; the aim luck's β puts them in rounds.
        exprs += [(beta_of["exec_luck_value_aim"] * pl.col(c).fill_null(0.0)).alias(c) for c in ("spd_part", "aim_part")]
        stats |= {c: P2_CARRY[c] for c in ("spd_part", "aim_part")}
    if stats:
        long = team_maps.select("key", "lp_team", *exprs).join(rows.select("key", "t"), on="key")
        out["carry"] = carryover(rows, long, resamples, stats=stats)
        out["carry_stats"] = stats
    return rows, out


def build(resamples: int = RESAMPLES) -> int:
    for path, cmd in ((DUELS, "cs2wp duels"), (DUEL_TEAM_MAPS, "cs2wp duel-stats"), (DUEL_PLAYERS, "cs2wp duel-stats"),
                      (TEAM_MAP_RESIDUALS, "cs2wp team-factor"), (TEAM_STAT_MAPS, "cs2wp team-stats"),
                      (ROLE_ROUNDS, "cs2wp baselines")):
        if not path.exists():
            raise FileNotFoundError(f"{path} not found; run `{cmd}` first")
    duels = pl.read_parquet(DUELS)
    stakes = duel_stakes(duels)
    values = duel_values(duels).join(stakes, on=["key", "kill"], how="left")
    matched = 1 - values["stake"].null_count() / values.height
    values = values.with_columns(pl.col("stake").fill_null(pl.col("stake").mean()))
    roles = pl.read_parquet(ROLE_ROUNDS).select("key", "steamid", "lp_team", "lp_player").unique(["key", "steamid"])
    teams = roles.select("key", "steamid", "lp_team")
    k = skill_k()
    conv = pl.read_parquet(TEAM_STAT_MAPS).select("key", "lp_team", "conv")
    priors = player_priors(values, k)
    team_maps = (with_skill(pl.read_parquet(DUEL_TEAM_MAPS), values, teams, priors)
                 .join(conv, on=["key", "lp_team"], how="left"))
    for h in HALF_LIVES:
        decayed = with_skill(team_maps.select("key", "lp_team", "opponent", "exec"), values, teams,
                             player_priors(values, k, h))
        team_maps = team_maps.join(decayed.select("key", "lp_team", pl.col("exec_luck_value").alias(f"exec_luck_value_h{h}")),
                                   on=["key", "lp_team"], how="left")
    priors_adj, values_adj = adjusted_priors(values, k)
    adj = with_skill(team_maps.select("key", "lp_team", "opponent", "exec"), values, teams, priors_adj)
    team_maps = team_maps.join(adj.select("key", "lp_team", pl.col("exec_luck_value").alias("exec_luck_value_adj")),
                               on=["key", "lp_team"], how="left")
    team_maps, p2_info = phase2_team_maps(team_maps, duels, stakes, teams, k, resamples)
    elo = data.elo_rows()
    times = pl.DataFrame({"key": [key for key, _, _ in elo], "t": [r["t"] for _, _, r in elo]}).unique("key")
    player_pages = roles.select("key", "steamid", "lp_player")
    timeline, dropped = player_skill(values, player_pages, times)
    timeline_adj, _ = player_skill(values_adj, player_pages, times)
    rows = (map_rows(team_maps, pl.read_parquet(TEAM_MAP_RESIDUALS), elo)
            .join(map_reliability(values, priors, k), on="key", how="left"))
    folds = event_folds(rows)
    for suffix in [*(f"h{h}" for h in HALF_LIVES), "adj"]:
        _, x_v, y_v = cross_fit(rows, folds, f"exec_luck_value_{suffix}")
        rows = rows.with_columns(pl.Series(f"x_margin_value_{suffix}", x_v), pl.Series(f"y_hat_value_{suffix}", y_v))
    gate = json.loads(DUEL_AIM.read_text(encoding="utf-8")) if DUEL_AIM.exists() else {}
    rows, p2 = phase2_fit(rows, team_maps, folds, gate, resamples)
    p2 |= p2_info
    p2_names = list(p2.get("variants", {}))
    ex, margin = rows["exec"].to_numpy(), rows["margin"].to_numpy().astype(float)
    beta, x_margin, y_hat = cross_fit(rows, folds)
    beta_skill, x_margin_skill, y_hat_skill = cross_fit(rows, folds, "exec_luck")
    beta_value, x_margin_value, y_hat_value = cross_fit(rows, folds, "exec_luck_value")
    full_cols = ["exec_luck_value", "conv"]
    _, x_margin_full, y_hat_full = cross_fit(rows, folds, full_cols)
    x_margin_skillonly = margin + beta_value * rows["exec_skill_value"].to_numpy()
    y_hat_skillonly = win_prob(x_margin_skillonly, rows["y"].to_numpy(), folds)
    rows = rows.with_columns(pl.Series("beta", beta), pl.Series("x_margin", x_margin), pl.Series("y_hat", y_hat),
                             pl.Series("beta_skill", beta_skill), pl.Series("x_margin_skill", x_margin_skill),
                             pl.Series("y_hat_skill", y_hat_skill), pl.Series("beta_value", beta_value),
                             pl.Series("x_margin_value", x_margin_value), pl.Series("y_hat_value", y_hat_value),
                             pl.Series("x_margin_full", x_margin_full), pl.Series("y_hat_full", y_hat_full),
                             pl.Series("x_margin_skillonly", x_margin_skillonly),
                             pl.Series("y_hat_skillonly", y_hat_skillonly))

    sk, lu, lv = rows["exec_skill"].to_numpy(), rows["exec_luck"].to_numpy(), rows["exec_luck_value"].to_numpy()
    beta_full = float(ex @ margin / (ex @ ex))
    r2 = 1 - float(((margin - beta_full * ex) ** 2).sum() / (margin ** 2).sum())
    y = rows["y"].to_numpy()
    ll = {"x_margin": _log_loss(y, y_hat), "flipped": int(((x_margin > 0) != (y == 1)).sum()),
          "x_margin_skill": _log_loss(y, y_hat_skill), "flipped_skill": int(((x_margin_skill > 0) != (y == 1)).sum()),
          "x_margin_value": _log_loss(y, y_hat_value), "flipped_value": int(((x_margin_value > 0) != (y == 1)).sum()),
          "x_margin_full": _log_loss(y, y_hat_full), "flipped_full": int(((x_margin_full > 0) != (y == 1)).sum()),
          "x_margin_skillonly": _log_loss(y, y_hat_skillonly),
          "flipped_skillonly": int(((x_margin_skillonly > 0) != (y == 1)).sum())}
    slope = float(sk @ ex / (sk @ sk))
    skill = {"k": k, "slope": slope, "sd_skill": float(sk.std()), "sd_exec": float(ex.std()),
             "r2": 1 - float(((ex - slope * sk) ** 2).sum() / (ex ** 2).sum()), "beta": float(lu @ margin / (lu @ lu))}
    beta_value_full = float(lv @ margin / (lv @ lv))
    quantile = stakes["stake"].quantile
    value = {"matched": matched, "mean": float(stakes["stake"].mean()), "q25": quantile(0.25), "q50": quantile(0.5),
             "q75": quantile(0.75), "q99": quantile(0.99), "beta": beta_value_full,
             "r2_value": 1 - float((x_margin_value ** 2).sum() / (margin ** 2).sum()),
             "r2_luck": 1 - float((x_margin_skill ** 2).sum() / (margin ** 2).sum())}

    in_rounds = [(beta_full * pl.col(c)).alias(c) for c in ("exec", "exec_skill", "exec_luck")]
    in_rounds.append((beta_value_full * pl.col("exec_luck_value")).alias("exec_luck_value"))
    pair = rows.select(full_cols).to_numpy()
    b_value, b_conv = (float(b) for b in np.linalg.lstsq(pair, margin, rcond=None)[0])
    full = {"beta_value": b_value, "beta_conv": b_conv, "corr": float(np.corrcoef(pair.T)[0, 1]),
            "covered": float(rows["key"].is_in(conv["key"].implode()).mean()),
            "r2": 1 - float((x_margin_full ** 2).sum() / (margin ** 2).sum())}
    in_rounds.append((b_value * pl.col("exec_luck_value") + b_conv * pl.col("conv")).alias("luck_full"))
    long = (team_maps.filter(pl.col("conv").is_not_null()).select("key", "lp_team", *in_rounds, "conv")
            .join(rows.select("key", "t"), on="key"))
    carry = carryover(rows, long, resamples)
    carry_2025 = carryover(rows, long, resamples, "2025")

    hh = hot_hand(values, team_maps, resamples)
    verdict = verdict_of(hh)

    LUCK_MAPS.parent.mkdir(parents=True, exist_ok=True)
    rows.write_parquet(LUCK_MAPS)
    ELO_LUCK.parent.mkdir(parents=True, exist_ok=True)
    with ELO_LUCK.open("w", encoding="utf-8") as f:
        for r in rows.iter_rows(named=True):
            f.write(json.dumps({"match2id": r["match2id"], "index": r["index"], "xMargin": round(r["x_margin"], 3),
                                "yHat": round(r["y_hat"], 4), "xMarginSkill": round(r["x_margin_skill"], 3),
                                "yHatSkill": round(r["y_hat_skill"], 4), "xMarginValue": round(r["x_margin_value"], 3),
                                "yHatValue": round(r["y_hat_value"], 4), "xMarginFull": round(r["x_margin_full"], 3),
                                "yHatFull": round(r["y_hat_full"], 4),
                                "xMarginSkillOnly": round(r["x_margin_skillonly"], 3),
                                "yHatSkillOnly": round(r["y_hat_skillonly"], 4),
                                **{f"{n}Value{s.capitalize()}": round(r[f"{c}_value_{s}"], d)
                                   for s in [*(f"h{h}" for h in HALF_LIVES), "adj"]
                                   for n, c, d in (("xMargin", "x_margin", 3), ("yHat", "y_hat", 4))},
                                **{f"{n}{v}": round(r[f"{c}_p2_{v}"], d) for v in p2_names
                                   for n, c, d in (("xMargin", "x_margin", 3), ("yHat", "y_hat", 4))},
                                "reliability": round(r["reliability"] or 0.0, 4)}) + "\n")
    with ELO_LUCK_LIVE.open("w", encoding="utf-8", newline="\n") as f:
        for r in rows.iter_rows(named=True):
            f.write(json.dumps({"match2id": r["match2id"], "index": r["index"], "xMargin": round(r["x_margin_value"], 3),
                                "yHat": round(r["y_hat_value"], 4)}) + "\n")
    PLAYER_SKILL.write_text(json.dumps({"k": k, "players": timeline}, separators=(",", ":")), encoding="utf-8")
    PLAYER_SKILL_ADJ.write_text(json.dumps({"k": k, "players": timeline_adj}, separators=(",", ":")), encoding="utf-8")

    lines = report_lines(rows, beta_full, r2, ll, hh, verdict, skill, carry, value, full, carry_2025) + phase2_lines(p2)
    WAR_REPORTS.mkdir(parents=True, exist_ok=True)
    (WAR_REPORTS / "luck.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))
    print(f"\nPlayer skill: {len(timeline):,} players; {100 * dropped['unmapped']:.1f}% of duel views have no Liquipedia "
          f"page (θ = 0 in Elo), {100 * dropped['untimed']:.1f}% of the rest have no Elo row.")
    print(f"wrote {LUCK_MAPS}, {ELO_LUCK}, {ELO_LUCK_LIVE}, {PLAYER_SKILL}, {PLAYER_SKILL_ADJ}")
    return 0
