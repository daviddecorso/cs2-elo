"""Expected duels: each kill's win probability from weapons, peeker vs holder, flashes, HP and distance (Phase 6, item 5)."""

import numpy as np
import polars as pl

from . import evaluate as ev
from .data import MapRef, catalog
from .paths import DUEL_AIM, DUEL_SIDES, DUELS, DUELS_WIDE, EXCHANGES, ROLE_ROUNDS, WAR_REPORTS
from .states import CT, SIDE_CODE, TICK_RATE, T

GUN_CLASS = {
    "awp": "AWP", "ssg08": "Scout", "g3sg1": "Auto", "scar20": "Auto",
    **dict.fromkeys(("ak47", "m4a1", "m4a1_silencer", "aug", "sg556"), "Rifle"),
    **dict.fromkeys(("galilar", "famas"), "Cheap rifle"),
    **dict.fromkeys(("mp9", "mac10", "mp7", "mp5sd", "ump45", "p90", "bizon"), "SMG"),
    **dict.fromkeys(("deagle", "revolver"), "Deagle"),
    **dict.fromkeys(("glock", "usp_silencer", "hkp2000", "p250", "fiveseven", "tec9", "cz75a", "elite"), "Pistol"),
    **dict.fromkeys(("nova", "xm1014", "mag7", "sawedoff", "m249", "negev"), "Heavy"),
}
GUNS = sorted(set(GUN_CLASS.values()))
# The first damage between the two players within this many ticks before the kill starts the duel.
DUEL_WINDOW = 3 * TICK_RATE
# Speed is the fastest 4 Hz sample in the second before the duel starts: peekers counter-strafe before they shoot.
PEEK_WINDOW = TICK_RATE
PLAYER = ["gun", "hp", "armor", "helmet", "speed", "blind"]
GROUPS = {"weapons": ["x_gun", "y_gun"], "peeker vs holder": ["x_speed", "y_speed"], "flashed": ["x_blind", "y_blind"],
          "HP and armor": ["x_hp", "y_hp", "x_armor", "y_armor", "x_helmet", "y_helmet"], "distance": ["distance"],
          "side": ["x_ct"]}
FEATURES = [c for cols in GROUPS.values() for c in cols]
# Nested baselines for duel quality (`cs2wp duel-stats`): each adds one group, and FEATURES adds HP last.
BASE = [*GROUPS["weapons"], "x_armor", "y_armor", "x_helmet", "y_helmet", *GROUPS["side"]]
POSITION = [*BASE, *GROUPS["peeker vs holder"], *GROUPS["distance"]]
FLASH = [*POSITION, *GROUPS["flashed"]]
NESTED = {"p_base": ("Base: weapons, armor, side", BASE), "p_pos": ("Base + peeker vs holder, distance", POSITION),
          "p_flash": ("Base + position + flashed", FLASH)}
# Experiment: kept out of FEATURES unless it beats noise (docs/war.md).
SMOKE = ["x_smoke", "y_smoke"]
# `cs2wp duels --aim` (docs/war.md, Expected duels): speed from positions where the demo has no velocity, then aim.
SPD_FEATURES = [f"{c}_fix" if c in GROUPS["peeker vs holder"] else c for c in FEATURES]
AIM = ["x_aim_off", "y_aim_off", "x_dz", "x_scoped", "y_scoped"]
AIM0 = [f"{c}0" for c in AIM]
# Aim is read at the last 4 Hz sample at least this many ticks before `start`: closer in, the eventual winner is
# often already on target, which leaks the result.
AIM_LAG = TICK_RATE // 2
SAMPLE_TICKS = 16
EYE, EYE_CROUCHED = 64.0, 46.0
SPEED_EXTRA = ["speed_pos", "speed_fix"]
AIM_PLAYER = ["aim_off", "dz", "scoped"]
PLAYER_EXTRA = [*SPEED_EXTRA, *AIM_PLAYER, *(f"{c}0" for c in AIM_PLAYER)]
MONOTONE = {"x_hp": 1, "y_hp": -1, "x_blind": -1, "y_blind": 1}
PARAMS = dict(max_depth=4, learning_rate=0.05, subsample=0.8, colsample_bytree=0.8, min_child_weight=50)
MAX_TREES = 2000
FOLDS = 5
MIN_MONTH_DUELS = 40
MIN_PLAYER_DUELS = 300
CAL_BINS = 20


def _guns(col: str) -> pl.Expr:
    return pl.col(col).replace_strict(GUN_CLASS, default=None)


def has_velocity(ticks: pl.DataFrame) -> bool:
    """False for demos whose `velocity` is all 0 or null (every map before August 2025)."""
    return bool((ticks["velocity"].fill_null(0.0).abs() > 0).any())


def _player_state(ticks: pl.DataFrame) -> pl.DataFrame:
    """Per 4 Hz tick and player: the last gun held this round, HP, armor and the top speed over the past second.

    With x and y, also `speed_pos`, the same top speed from horizontal moves between consecutive samples, and
    `speed_fix`: `speed` where the demo has velocity, else `speed_pos`."""
    window = PEEK_WINDOW // SAMPLE_TICKS + 1
    by = ("steamid", "round_num")
    out = (ticks.filter(pl.col("steamid") > 0).sort("steamid", "tick")
           .with_columns(_guns("active_weapon").forward_fill().over(*by).alias("gun"),
                         pl.col("velocity").rolling_max(window, min_samples=1).over(*by).alias("speed")))
    extra = []
    if "x" in ticks.columns:
        step = pl.col("tick").diff().over(*by)
        moved = (pl.col("x").diff().over(*by) ** 2 + pl.col("y").diff().over(*by) ** 2).sqrt()
        out = (out.with_columns(pl.when(step == SAMPLE_TICKS).then(moved * TICK_RATE / SAMPLE_TICKS).alias("_step"))
               .with_columns(pl.col("_step").rolling_max(window, min_samples=1).over(*by).alias("speed_pos"))
               .with_columns((pl.col("speed") if has_velocity(ticks) else pl.col("speed_pos")).alias("speed_fix")))
        extra = SPEED_EXTRA
    return out.select("tick", "steamid", pl.col("round_num").alias("tick_round"), "gun",
                      pl.col("health").alias("hp"), "armor", pl.col("has_helmet").alias("helmet"), "speed", *extra)


def aim_off(x, y, z, crouched, pitch, yaw, ox, oy, oz, o_crouched) -> np.ndarray:
    """Degrees between a player's view and the line from their eye to the opponent's head. Pitch is positive looking
    down, as demos store it; 180 is facing directly away."""
    eye = np.where(crouched, EYE_CROUCHED, EYE)
    head = np.where(o_crouched, EYE_CROUCHED, EYE)
    dx, dy, dz = ox - x, oy - y, (oz + head) - (z + eye)
    pitch, yaw = np.radians(pitch), np.radians(yaw)
    dot = np.cos(pitch) * np.cos(yaw) * dx + np.cos(pitch) * np.sin(yaw) * dy - np.sin(pitch) * dz
    norm = np.sqrt(dx ** 2 + dy ** 2 + dz ** 2)
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(norm > 0, np.degrees(np.arccos(np.clip(dot / norm, -1, 1))), np.nan)


def _aim(k: pl.DataFrame, ticks: pl.DataFrame, lag: int, suffix: str) -> pl.DataFrame:
    """Per kill: each player's `aim_off`, height above the opponent (`dz`) and `scoped`, both read at the attacker's
    last 4 Hz sample at least `lag` ticks before `start` (at least 1)."""
    cols = ["x", "y", "z", "pitch", "yaw", "is_crouched", "is_scoped"]
    pos = ticks.filter(pl.col("steamid") > 0).select("tick", "steamid", "round_num", *cols).sort("tick")
    q = k.select("kill", "round_num", "attacker", "victim", (pl.col("start") - max(lag, 1)).alias("_at")).sort("_at")
    a = (q.join_asof(pos.rename({"round_num": "_r", **{c: f"a{c}" for c in cols}}), left_on="_at", right_on="tick",
                     by_left="attacker", by_right="steamid", strategy="backward", tolerance=SAMPLE_TICKS)
         .filter(pl.col("_r") == pl.col("round_num"))
         .join(pos.drop("round_num").rename({c: f"v{c}" for c in cols}), left_on=["tick", "victim"],
               right_on=["tick", "steamid"]))
    n = lambda c: a[c].to_numpy().astype(np.float64)
    a_off = aim_off(n("ax"), n("ay"), n("az"), n("ais_crouched") > 0, n("apitch"), n("ayaw"),
                    n("vx"), n("vy"), n("vz"), n("vis_crouched") > 0)
    v_off = aim_off(n("vx"), n("vy"), n("vz"), n("vis_crouched") > 0, n("vpitch"), n("vyaw"),
                    n("ax"), n("ay"), n("az"), n("ais_crouched") > 0)
    return a.select("kill", pl.Series(f"a_aim_off{suffix}", a_off), pl.Series(f"v_aim_off{suffix}", v_off),
                    (pl.col("az") - pl.col("vz")).alias(f"a_dz{suffix}"), (pl.col("vz") - pl.col("az")).alias(f"v_dz{suffix}"),
                    pl.col("ais_scoped").alias(f"a_scoped{suffix}"), pl.col("vis_scoped").alias(f"v_scoped{suffix}"))


def _support(k: pl.DataFrame, flashes: pl.DataFrame, smokes: pl.DataFrame | None) -> pl.DataFrame:
    """Per kill: who was blind during the duel, and which player a teammate's flash or smoke helped.

    `<p>_flash_support`: the opponent was blinded by a flash from the player's teammate (not the player).
    `<p>_self_flash`: by the player's own flash. `<p>_smoke_support`: a teammate's smoke popped in the
    SMOKE_WINDOW before the duel, within SMOKE_RADIUS of either player.
    """
    from .resources import SMOKE_RADIUS, SMOKE_WINDOW

    blind = flashes.filter(pl.col("victim_steamid") > 0).select(
        "round_num", pl.col("victim_steamid").alias("blinded"), pl.col("tick").alias("bfrom"),
        (pl.col("tick") + pl.col("duration") * TICK_RATE).alias("bto"), pl.col("attacker_steamid").alias("thrower"),
        pl.col("attacker_side").replace_strict(SIDE_CODE, default=None).alias("thrower_side"))
    hits = pl.concat([
        k.select("kill", "round_num", "start", "tick", "attacker", "victim", "attacker_side", pl.col(who).alias("blinded"))
        for who in ("attacker", "victim")
    ]).join(blind, on=["round_num", "blinded"]).filter((pl.col("bfrom") <= pl.col("tick")) & (pl.col("bto") >= pl.col("start")))
    on_v, on_a = pl.col("blinded") == pl.col("victim"), pl.col("blinded") == pl.col("attacker")
    a_team = pl.col("thrower_side") == pl.col("attacker_side")
    v_team = pl.col("thrower_side").is_not_null() & ~a_team
    out = hits.group_by("kill").agg(
        on_a.any().alias("a_blind"), on_v.any().alias("v_blind"),
        (on_v & a_team & (pl.col("thrower") != pl.col("attacker"))).any().alias("a_flash_support"),
        (on_v & (pl.col("thrower") == pl.col("attacker"))).any().alias("a_self_flash"),
        (on_a & v_team & (pl.col("thrower") != pl.col("victim"))).any().alias("v_flash_support"),
        (on_a & (pl.col("thrower") == pl.col("victim"))).any().alias("v_self_flash"),
    )
    if smokes is not None and smokes.height:
        near = lambda p: ((pl.col(f"{p}x") - pl.col("x")) ** 2 + (pl.col(f"{p}y") - pl.col("y")) ** 2) <= SMOKE_RADIUS ** 2
        s = (k.select("kill", "round_num", "start", "attacker", "victim", "attacker_side", "_ax", "_ay", "_vx", "_vy")
             .join(smokes.select("round_num", "thrower", "side", "pop_tick", "x", "y"), on="round_num")
             .filter(pl.col("pop_tick").is_between(pl.col("start") - SMOKE_WINDOW, pl.col("start")) & (near("_a") | near("_v"))))
        smoke = s.group_by("kill").agg(
            ((pl.col("side") == pl.col("attacker_side")) & (pl.col("thrower") != pl.col("attacker"))).any()
            .alias("a_smoke_support"),
            ((pl.col("side") != pl.col("attacker_side")) & (pl.col("thrower") != pl.col("victim"))).any()
            .alias("v_smoke_support"))
        out = out.join(smoke, on="kill", how="full", coalesce=True)
    return out


SUPPORT = ["blind", "flash_support", "self_flash", "smoke_support"]


def duels(kills: pl.DataFrame, damages: pl.DataFrame, flashes: pl.DataFrame, ticks: pl.DataFrame,
          smokes: pl.DataFrame | None = None) -> pl.DataFrame:
    """One row per gun kill between opponents, with each player's state just before the duel started.

    Columns: round_num, tick, start, attacker, victim, attacker_side, kill_gun, distance, a_/v_ copies of PLAYER
    for the attacker and the victim, and a_/v_ flash and smoke support (see `_support`).
    """
    k = (kills.filter(pl.col("attacker_steamid").is_not_null() & (pl.col("attacker_steamid") > 0)
                      & pl.col("attacker_side").is_in(list(SIDE_CODE)) & pl.col("victim_side").is_in(list(SIDE_CODE))
                      & (pl.col("attacker_side") != pl.col("victim_side")) & _guns("weapon").is_not_null())
         .with_row_index("kill")
         .select("kill", "round_num", "tick", pl.col("attacker_steamid").alias("attacker"),
                 pl.col("victim_steamid").alias("victim"),
                 pl.col("attacker_side").replace_strict(SIDE_CODE).alias("attacker_side"),
                 _guns("weapon").alias("kill_gun"),
                 ((pl.col("attacker_x") - pl.col("victim_x")) ** 2 + (pl.col("attacker_y") - pl.col("victim_y")) ** 2
                  + (pl.col("attacker_z") - pl.col("victim_z")) ** 2).sqrt().alias("distance"),
                 pl.col("attacker_x").alias("_ax"), pl.col("attacker_y").alias("_ay"),
                 pl.col("victim_x").alias("_vx"), pl.col("victim_y").alias("_vy")))
    d = damages.select("round_num", pl.col("tick").alias("dtick"), pl.col("attacker_steamid").alias("p"),
                       pl.col("victim_steamid").alias("q"))
    pair = pl.concat([k.join(d, left_on=["round_num", "attacker", "victim"], right_on=["round_num", "p", "q"]),
                      k.join(d, left_on=["round_num", "victim", "attacker"], right_on=["round_num", "p", "q"])])
    first = (pair.filter(pl.col("dtick").is_between(pl.col("tick") - DUEL_WINDOW, pl.col("tick")))
             .group_by("kill").agg(pl.col("dtick").min()))
    k = k.join(first, on="kill", how="left").with_columns(pl.coalesce("dtick", "tick").alias("start")).drop("dtick")
    return _with_state(k, flashes, ticks, smokes)


def _with_state(k: pl.DataFrame, flashes: pl.DataFrame, ticks: pl.DataFrame, smokes: pl.DataFrame | None) -> pl.DataFrame:
    """`k` (kill, round_num, tick, start, attacker, victim, attacker_side, kill_gun, distance, _ax, _ay, _vx, _vy) with
    each player's state at `start − 1`, flash and smoke support, and, where ticks have view angles, aim at both lags."""
    k = k.with_columns((pl.col("start") - 1).alias("_at")).sort("_at")
    state = _player_state(ticks)
    own = [c for c in state.columns if c in PLAYER or c in SPEED_EXTRA]
    support = _support(k, flashes, smokes)
    k = k.join(support, on="kill", how="left").with_columns(
        pl.col(p + c).fill_null(False) if p + c in support.columns else pl.lit(False).alias(p + c)
        for p in ("a_", "v_") for c in SUPPORT).sort("_at")
    for who, p in (("attacker", "a_"), ("victim", "v_")):
        k = (k.join_asof(state, left_on="_at", right_on="tick", by_left=who, by_right="steamid", strategy="backward",
                         tolerance=PEEK_WINDOW, suffix="_s")
             .with_columns(pl.when(pl.col("tick_round") == pl.col("round_num")).then(pl.col(c)).alias(c) for c in own)
             .drop("tick_s", "tick_round")
             .rename({c: p + c for c in own}))
    extra = [c for c in PLAYER_EXTRA if f"a_{c}" in k.columns]
    if "pitch" in ticks.columns and k.height:
        for lag, suffix in ((AIM_LAG, ""), (0, "0")):
            k = k.join(_aim(k, ticks, lag, suffix), on="kill", how="left")
        extra = [c for c in PLAYER_EXTRA if f"a_{c}" in k.columns]
    order = ["kill", "round_num", "tick", "attacker", "victim", "attacker_side", "kill_gun", "distance", "start",
             *(p + c for p in ("a_", "v_") for c in PLAYER), *(p + c for p in ("a_", "v_") for c in SUPPORT if c != "blind"),
             *(p + c for p in ("a_", "v_") for c in extra)]
    return k.select(order).sort("kill")


def oriented(d: pl.DataFrame) -> pl.DataFrame:
    """Each duel twice: x = attacker (win 1), then x = victim (win 0), so the model never sees which side won."""
    smoke = "a_smoke_support" in d.columns
    player = [*PLAYER, *(c for c in PLAYER_EXTRA if f"a_{c}" in d.columns)]

    def side(x: str, y: str, win: int) -> pl.DataFrame:
        x_ct = (pl.col("attacker_side") == CT) if x == "a_" else (pl.col("attacker_side") != CT)
        extra = [pl.col(x + "smoke_support").alias("x_smoke"), pl.col(y + "smoke_support").alias("y_smoke")] if smoke else []
        return d.select(*[pl.col(x + c).alias("x_" + c) for c in player], *[pl.col(y + c).alias("y_" + c) for c in player],
                        "distance", x_ct.alias("x_ct"), *extra, pl.lit(win).alias("win"))
    return pl.concat([side("a_", "v_", 1), side("v_", "a_", 0)])


def _design(o: pl.DataFrame, cols: list[str]):
    import pandas as pd

    x = o.select(pl.col(c) if c.endswith("_gun") else pl.col(c).cast(pl.Float32) for c in cols).to_pandas()
    for c in cols:
        if c.endswith("_gun"):
            x[c] = pd.Categorical(x[c], categories=GUNS)
    return x


def fit(o: pl.DataFrame, cols: list[str], n_estimators: int, val: pl.DataFrame | None = None, device: str = "auto"):
    from .pipeline import _fit_xgb

    kw = {}
    if val is not None:
        kw = dict(eval_set=[(_design(val, cols), val["win"].to_numpy())], early_stopping_rounds=50)
    return _fit_xgb(_design(o, cols), o["win"].to_numpy(), PARAMS, n_estimators=n_estimators,
                    monotone_constraints=tuple(MONOTONE.get(c, 0) for c in cols), device=device, **kw)


def predict(model, d: pl.DataFrame, cols: list[str]) -> np.ndarray:
    """P(attacker wins), averaged over both orientations so P(a beats b) = 1 - P(b beats a) exactly."""
    f = model.predict_proba(_design(oriented(d), cols))[:, 1].astype(np.float64)
    return (f[:d.height] + 1 - f[d.height:]) / 2


def event_folds(d: pl.DataFrame, k: int = FOLDS) -> np.ndarray:
    """Fold per duel, whole events per fold, largest events first onto the emptiest fold."""
    sizes = d.group_by("event").len().sort("len", "event", descending=True)
    load, fold_of = [0] * k, {}
    for event, n in sizes.iter_rows():
        f = load.index(min(load))
        fold_of[event], load[f] = f, load[f] + n
    return d["event"].replace_strict(fold_of).to_numpy()


def fold_models(d: pl.DataFrame, cols: list[str], folds: np.ndarray, device: str = "auto") -> tuple[list, int]:
    """One model per fold, fit without it. The tree count is early-stopped once, holding out fold 0."""
    probe = fit(oriented(d.filter(folds != 0)), cols, MAX_TREES, oriented(d.filter(folds == 0)), device=device)
    n = probe.best_iteration + 1
    return [fit(oriented(d.filter(folds != f)), cols, n, device=device) for f in range(folds.max() + 1)], n


def out_of_fold(models: list, d: pl.DataFrame, cols: list[str], folds: np.ndarray) -> np.ndarray:
    p = np.empty(d.height)
    for f, m in enumerate(models):
        if (folds == f).any():
            p[folds == f] = predict(m, d.filter(folds == f), cols)
    return p


def cross_fit(d: pl.DataFrame, cols: list[str], folds: np.ndarray, device: str = "auto") -> tuple[np.ndarray, int]:
    """Out-of-fold P(attacker wins) for every duel."""
    models, n = fold_models(d, cols, folds, device)
    return out_of_fold(models, d, cols, folds), n


def opening(d: pl.DataFrame) -> pl.Series:
    """True for the first duel of each round, by start tick, then kill tick."""
    first = (d.select("key", "round_num", "start", "tick", "kill").sort("start", "tick", "kill")
             .group_by("key", "round_num", maintain_order=True).agg(pl.col("kill").first()))
    hit = d.select("key", "round_num", "kill").join(first.with_columns(pl.lit(True).alias("opening")),
                                                    on=["key", "round_num", "kill"], how="left")
    return hit["opening"].fill_null(False)


def side_totals(d: pl.DataFrame, p: np.ndarray) -> pl.DataFrame:
    """Per (key, steamid, side): duels, wins and expected wins, counting each duel once for each player."""
    side = pl.col("attacker_side").cast(pl.Int32)
    per = pl.concat([
        d.select("key", pl.col("attacker").alias("steamid"), side.alias("side"), pl.lit(1.0).alias("win"),
                 pl.Series("expected", p)),
        d.select("key", pl.col("victim").alias("steamid"), pl.when(side == CT).then(T).otherwise(CT).cast(pl.Int32)
                 .alias("side"), pl.lit(0.0).alias("win"), pl.Series("expected", 1 - p)),
    ])
    return per.group_by("key", "steamid", "side").agg(pl.len().cast(pl.Int64).alias("duels"),
                                                      pl.col("win").sum().alias("wins"), pl.col("expected").sum())


def _scores(p: np.ndarray) -> dict:
    y, pp = np.r_[np.ones(len(p)), np.zeros(len(p))], np.r_[p, 1 - p]
    return {**ev.scores(y, pp), **{k: ev.calibration(y, pp, CAL_BINS)[k] for k in ("max_gap", "slope")}}


def flash_gifts(model, d: pl.DataFrame, cols: list[str], p: np.ndarray) -> pl.DataFrame:
    """Per (key, steamid, side): duels won with a teammate's flash on the opponent minus those the model expects
    without it, i.e. the summed rise in the player's P(win) from teammates' flashes."""
    p_a = predict(model, d.with_columns(pl.lit(False).alias("v_blind")), cols)
    p_v = predict(model, d.with_columns(pl.lit(False).alias("a_blind")), cols)
    side = pl.col("attacker_side").cast(pl.Int32)
    per = pl.concat([
        d.select("key", pl.col("attacker").alias("steamid"), side.alias("side"),
                 pl.when(pl.col("a_flash_support")).then(pl.Series(p - p_a)).otherwise(0.0).alias("flash_gift")),
        d.select("key", pl.col("victim").alias("steamid"), pl.when(side == CT).then(T).otherwise(CT).cast(pl.Int32)
                 .alias("side"), pl.when(pl.col("v_flash_support")).then(pl.Series(p_v - p)).otherwise(0.0)
                 .alias("flash_gift")),
    ])
    return per.group_by("key", "steamid", "side").agg(pl.col("flash_gift").sum())


def smoke_experiment(d: pl.DataFrame, p: np.ndarray, folds: np.ndarray, device: str) -> tuple[tuple, list[str]]:
    """Cross-fits FEATURES + SMOKE and compares per-duel log loss with FEATURES alone, resampling whole events."""
    from .resources import SMOKE_RADIUS, SMOKE_WINDOW
    from .warcheck import paired_ci

    ps, ns = cross_fit(d, FEATURES + SMOKE, folds, device=device)
    gain = np.log(np.clip(ps, 1e-9, 1)) - np.log(np.clip(p, 1e-9, 1))
    lo, hi = paired_ci(gain, d["event"].to_numpy())
    lines = [f"- Smoke support (experiment): a teammate's smoke within {SMOKE_RADIUS} units of either player, popped "
             f"in the {SMOKE_WINDOW // TICK_RATE} s before the duel, on {d['a_smoke_support'].mean():.1%} of winners' "
             f"and {d['v_smoke_support'].mean():.1%} of losers' sides. Log-loss gain per duel {gain.mean():+.5f} "
             f"(90% CI {lo:+.5f}, {hi:+.5f}, resampling events): **{'keep' if lo > 0 else 'reject'}**."]
    return ("All + smoke support (experiment)", _scores(ps), ns), lines


def loss_gain(new: np.ndarray, old: np.ndarray, events: np.ndarray, mask: np.ndarray | None = None) -> dict:
    """Mean per-duel log-loss gain of `new` over `old` (P(attacker wins)), with a 90% CI resampling events."""
    from .warcheck import paired_ci

    g = np.log(np.clip(new, 1e-9, 1)) - np.log(np.clip(old, 1e-9, 1))
    if mask is not None:
        g, events = g[mask], events[mask]
    if len(g) == 0:
        return {"gain": None, "ci": (None, None), "duels": 0}
    return {"gain": float(g.mean()), "ci": paired_ci(g, events), "duels": int(len(g))}


def _gain_text(r: dict) -> str:
    if r["gain"] is None:
        return "no duels"
    return f"{r['gain']:+.5f} (90% CI {r['ci'][0]:+.5f}, {r['ci'][1]:+.5f}; {r['duels']:,} duels)"


def aim_experiment(d: pl.DataFrame, p: np.ndarray, folds: np.ndarray, device: str) -> tuple[list, list[str], dict, dict]:
    """Speed rebuilt from positions on demos without velocity (`p_spd`), then aim at AIM_LAG (`p_aim`) and at the
    last sample (`p_aim0`, the leak check). Returns report rows, lines, the new columns and the gate readings."""
    events, vel = d["event"].to_numpy(), d["has_velocity"].to_numpy()
    p_spd, n_spd = cross_fit(d, SPD_FEATURES, folds, device)
    p_aim, n_aim = cross_fit(d, SPD_FEATURES + AIM, folds, device)
    p_aim0, n_aim0 = cross_fit(d, SPD_FEATURES + AIM0, folds, device)
    post = d.filter(pl.Series(vel))
    post_folds = event_folds(post)
    p_real, _ = cross_fit(post, FEATURES, post_folds, device)
    pos_cols = [f"{c}_pos" if c in GROUPS["peeker vs holder"] else c for c in FEATURES]
    p_pos, _ = cross_fit(post, pos_cols, post_folds, device)
    post_events = post["event"].to_numpy()

    speed = loss_gain(p_spd, p, events, ~vel)
    equiv = loss_gain(p_pos, p_real, post_events)
    aim = loss_gain(p_aim, p_spd, events)
    leak = loss_gain(p_aim0, p_spd, events)
    gate = {"speed": speed, "equivalence": equiv, "aim": aim, "aim0": leak,
            "speed_keep": speed["ci"][0] is not None and speed["ci"][0] > 0,
            "aim_keep": aim["ci"][0] is not None and aim["ci"][0] > 0}
    med = lambda c: d[c].median()
    lines = [f"- Speed from positions (experiment): on the {(~vel).sum():,} duels from demos without velocity, log-loss "
             f"gain per duel over the live model {_gain_text(speed)}: **{'keep' if gate['speed_keep'] else 'reject'}**. "
             f"On demos with velocity, position speed instead of velocity: {_gain_text(equiv)}; equivalent if within "
             "±0.001.",
             f"- Aim (experiment): view angle to the opponent's head, height and scope at the last sample "
             f"{AIM_LAG / TICK_RATE:.1f}+ s before the duel. Median angle {med('a_aim_off'):.1f}° for winners, "
             f"{med('v_aim_off'):.1f}° for losers ({med('a_aim_off0'):.1f}° and {med('v_aim_off0'):.1f}° at the last "
             f"sample). Gain over speed-fixed {_gain_text(aim)}: **{'keep' if gate['aim_keep'] else 'reject'}**. "
             f"Leak check, aim at the last sample: {_gain_text(leak)}."]
    rows = [("All, speed from positions where no velocity", _scores(p_spd), n_spd),
            (f"Speed-fixed + aim at {AIM_LAG / TICK_RATE:.1f} s (experiment)", _scores(p_aim), n_aim),
            ("Speed-fixed + aim at the last sample (leak check)", _scores(p_aim0), n_aim0)]
    return rows, lines, {"p_spd": p_spd, "p_aim": p_aim, "p_aim0": p_aim0}, gate


EXCHANGE_GAP = DUEL_WINDOW


def exchanges(kills: pl.DataFrame, damages: pl.DataFrame, flashes: pl.DataFrame, ticks: pl.DataFrame,
              smokes: pl.DataFrame | None = None) -> pl.DataFrame | None:
    """Gun damage traded between two opponents with no kill between them: hits in a round clustered while gaps stay
    under EXCHANGE_GAP, dropped when either kills the other from the first hit to EXCHANGE_GAP after the last.

    One row per exchange in `duels`' shape (attacker / victim are the lower / higher steamid, `start` the first hit),
    plus `dmg_a` / `dmg_v`, the health damage each dealt. None when there are none."""
    side = pl.col("attacker_side").replace_strict(SIDE_CODE, default=None)
    g = (damages.filter((pl.col("attacker_steamid") > 0) & (pl.col("victim_steamid") > 0) & (pl.col("dmg_health") > 0)
                        & pl.col("attacker_side").is_in(list(SIDE_CODE)) & pl.col("victim_side").is_in(list(SIDE_CODE))
                        & (pl.col("attacker_side") != pl.col("victim_side")) & _guns("weapon").is_not_null())
         .select("round_num", "tick", pl.col("attacker_steamid").alias("a"), pl.col("victim_steamid").alias("v"),
                 side.alias("side"), pl.col("dmg_health").alias("dmg"),
                 *(pl.col(f"{w}_{c}").alias(f"{w[0]}{c}") for w in ("attacker", "victim") for c in "xyz"))
         .with_columns(pl.min_horizontal("a", "v").alias("lo"), pl.max_horizontal("a", "v").alias("hi"))
         .sort("round_num", "lo", "hi", "tick"))
    pair = ["round_num", "lo", "hi"]
    gap = pl.col("tick").diff().over(pair)
    g = g.with_columns((gap.is_null() | (gap >= EXCHANGE_GAP)).cast(pl.Int32).cum_sum().over(pair).alias("cluster"))
    is_lo = pl.col("a") == pl.col("lo")
    lo_of = lambda c: pl.when(is_lo).then(pl.col(f"a{c}")).otherwise(pl.col(f"v{c}")).first()
    hi_of = lambda c: pl.when(is_lo).then(pl.col(f"v{c}")).otherwise(pl.col(f"a{c}")).first()
    ex = g.group_by(*pair, "cluster").agg(
        pl.col("tick").min().alias("start"), pl.col("tick").max().alias("last"),
        pl.col("dmg").filter(is_lo).sum().alias("dmg_a"), pl.col("dmg").filter(~is_lo).sum().alias("dmg_v"),
        pl.when(is_lo).then(pl.col("side")).otherwise(pl.when(pl.col("side") == CT).then(T).otherwise(CT)).first()
        .alias("attacker_side"),
        *(lo_of(c).alias(f"_a{c}") for c in "xyz"), *(hi_of(c).alias(f"_v{c}") for c in "xyz"))
    kk = (kills.filter(pl.col("attacker_steamid") > 0)
          .select("round_num", pl.col("tick").alias("ktick"),
                  pl.min_horizontal("attacker_steamid", "victim_steamid").alias("lo"),
                  pl.max_horizontal("attacker_steamid", "victim_steamid").alias("hi")))
    killed = (ex.join(kk, on=pair).filter(pl.col("ktick").is_between(pl.col("start"), pl.col("last") + EXCHANGE_GAP))
              .select(*pair, "cluster").unique())
    ex = ex.join(killed, on=[*pair, "cluster"], how="anti").sort(*pair, "cluster").with_row_index("kill")
    if ex.height == 0:
        return None
    k = ex.select("kill", "round_num", pl.col("last").alias("tick"), pl.col("lo").alias("attacker"),
                  pl.col("hi").alias("victim"), "attacker_side", pl.lit(None, dtype=pl.String).alias("kill_gun"),
                  ((pl.col("_ax") - pl.col("_vx")) ** 2 + (pl.col("_ay") - pl.col("_vy")) ** 2
                   + (pl.col("_az") - pl.col("_vz")) ** 2).sqrt().alias("distance"),
                  "start", "_ax", "_ay", "_vx", "_vy")
    return _with_state(k, flashes, ticks, smokes).join(ex.select("kill", "dmg_a", "dmg_v"), on="kill")


def share_fit(share: np.ndarray, p: np.ndarray, weight: np.ndarray, folds: np.ndarray) -> np.ndarray:
    """Out-of-fold expected damage share: share = sigmoid(b · logit p), b fit by weighted Newton on both orientations
    of each exchange, so the expectation is symmetric and 0.5 at p = 0.5."""
    z = np.log(np.clip(p, 1e-6, 1 - 1e-6) / np.clip(1 - p, 1e-6, 1))
    out = np.empty(len(share))
    for f in np.unique(folds):
        tr = folds != f
        zz, ss, ww = np.r_[z[tr], -z[tr]], np.r_[share[tr], 1 - share[tr]], np.r_[weight[tr], weight[tr]]
        b = 1.0
        for _ in range(50):
            m = 1 / (1 + np.exp(-b * zz))
            step = (ww * (ss - m) * zz).sum() / max((ww * m * (1 - m) * zz ** 2).sum(), 1e-12)
            b += step
            if abs(step) < 1e-10:
                break
        out[folds == f] = 1 / (1 + np.exp(-b * z[folds == f]))
    return out


def score_exchanges(ex: pl.DataFrame, models: list, d: pl.DataFrame, folds: np.ndarray) -> pl.DataFrame:
    """`ex` with `fold` (its event's duel fold), `p` (the duel model's P(attacker wins) at the first hit, from the
    model fit without that fold), `share` (the attacker's damage share), `s_hat` (its out-of-fold expectation) and
    `weight` (total damage / 100). Exchanges on events without duels are dropped."""
    fold_of = dict(zip(d["event"].to_list(), folds.tolist()))
    ex = ex.filter(pl.col("event").is_in(list(fold_of))).with_columns(
        pl.col("event").replace_strict(fold_of, return_dtype=pl.Int64).alias("fold"))
    ef = ex["fold"].to_numpy()
    p = out_of_fold(models, ex, FEATURES, ef)
    total = (ex["dmg_a"] + ex["dmg_v"]).cast(pl.Float64).to_numpy()
    share = ex["dmg_a"].cast(pl.Float64).to_numpy() / np.maximum(total, 1)
    return ex.with_columns(pl.Series("p", p), pl.Series("share", share),
                           pl.Series("s_hat", share_fit(share, p, total / 100, ef)), pl.Series("weight", total / 100))


HOLD_SPEED = 20.0


def online_check(lan: pl.DataFrame, p: np.ndarray, p_spd: np.ndarray, device: str) -> list[str]:
    """Calibration of the LAN-fit duel model on the wide catalog's other maps, by holder (speed under HOLD_SPEED) vs
    peeker. LAN rows are out of fold; the other maps are scored by models fit on every LAN duel."""
    from .warcheck import BOOTSTRAPS

    lan_keys = set(lan["key"].unique().to_list())
    refs = [r for r in catalog(wide=True) if r.key not in lan_keys and (r.dir / "kills.parquet").exists()]
    if not refs:
        return ["- Online check: no tier-1 online or tier-2 demos on this machine."]
    other = pl.concat([map_frames(r)[0] for r in refs], how="diagonal_relaxed")
    models = {c: (fit(oriented(lan), cols, n_trees(lan, cols, device), device=device), cols)
              for c, cols in (("p", FEATURES), ("p_spd", SPD_FEATURES))}
    other = other.with_columns(pl.Series(c, predict(m, other, cols)) for c, (m, cols) in models.items())
    both = pl.concat([lan.select("event", "tier", "lan", "a_speed_fix", "v_speed_fix")
                      .with_columns(pl.Series("p", p), pl.Series("p_spd", p_spd)),
                      other.select("event", "tier", "lan", "a_speed_fix", "v_speed_fix", "p", "p_spd")],
                     how="vertical_relaxed")
    views = pl.concat([
        both.select("event", "tier", "lan", (pl.col("a_speed_fix") < HOLD_SPEED).alias("holder"), pl.lit(1.0).alias("win"),
                    "p", "p_spd"),
        both.select("event", "tier", "lan", (pl.col("v_speed_fix") < HOLD_SPEED).alias("holder"), pl.lit(0.0).alias("win"),
                    (1 - pl.col("p")).alias("p"), (1 - pl.col("p_spd")).alias("p_spd")),
    ]).filter(pl.col("holder").is_not_null())
    rng = np.random.default_rng(0)

    def draws(g: pl.DataFrame, col: str) -> tuple[float, np.ndarray]:
        r = (g["win"] - g[col]).to_numpy()
        ids, inv = np.unique(g["event"].to_numpy(), return_inverse=True)
        sums, counts = np.bincount(inv, weights=r), np.bincount(inv)
        pick = rng.integers(0, len(ids), size=(BOOTSTRAPS, len(ids)))
        return float(r.mean()), sums[pick].sum(axis=1) / counts[pick].sum(axis=1)

    groups = [("Tier-1 LAN (out of fold)", (pl.col("tier") == 1) & pl.col("lan")),
              ("Tier-1 online", (pl.col("tier") == 1) & ~pl.col("lan")),
              ("Tier-2 LAN", (pl.col("tier") != 1) & pl.col("lan")),
              ("Tier-2 online", (pl.col("tier") != 1) & ~pl.col("lan"))]
    lines = ["| Maps | Role | Duel views | Events | Won − p | 90% CI | Won − p_spd | 90% CI |", "|" + " --- |" * 8]
    boot = {}
    for label, sel in groups:
        for holder in (True, False):
            g = views.filter(sel & (pl.col("holder") == holder))
            if g.height == 0:
                continue
            (m, b), (ms, bs) = draws(g, "p"), draws(g, "p_spd")
            boot[(label, holder)] = (ms, bs)
            q = lambda x: f"({np.quantile(x, 0.05):+.3f}, {np.quantile(x, 0.95):+.3f})"
            lines.append(f"| {label} | {'Holder' if holder else 'Peeker'} | {g.height:,} | {g['event'].n_unique()} | "
                         f"{m:+.3f} | {q(b)} | {ms:+.3f} | {q(bs)} |")
    lan_h, onl_h = boot.get(("Tier-1 LAN (out of fold)", True)), boot.get(("Tier-1 online", True))
    if lan_h and onl_h:
        diff = onl_h[1] - lan_h[1]
        lo, hi = np.quantile(diff, [0.05, 0.95])
        verdict = ("holders beat `p_spd` by less online, so an online input is a candidate duel-model change"
                   if hi < 0 else "the sample can't separate an online peeker's advantage yet")
        lines.append(f"\n- Tier-1 online holders minus tier-1 LAN holders, won − p_spd: {onl_h[0] - lan_h[0]:+.4f} "
                     f"(90% CI {lo:+.4f}, {hi:+.4f}): {verdict}.")
    DUELS_WIDE.parent.mkdir(parents=True, exist_ok=True)
    other.write_parquet(DUELS_WIDE)
    return ["## Peeker's advantage online", "",
            f"{other.height:,} duels on {other['key'].n_unique():,} tier-1 online and tier-2 maps, scored by the "
            f"tier-1 LAN fit. A view is a holder below {HOLD_SPEED:.0f} u/s (speed from positions where the demo has "
            "no velocity). Intervals resample events.", "", *lines]


def n_trees(d: pl.DataFrame, cols: list[str], device: str) -> int:
    folds = event_folds(d)
    probe = fit(oriented(d.filter(folds != 0)), cols, MAX_TREES, oriented(d.filter(folds == 0)), device=device)
    return probe.best_iteration + 1


def _worth(d: pl.DataFrame, cols: list[str], model) -> list[str]:
    """Average change in the attacker's P(win) when one input is switched for every duel, from a model fit on all."""
    still = {"a_speed": 0.0}
    cases = [("Holding (speed 0) instead of moving at 250", {"a_speed": 0.0}, {"a_speed": 250.0}),
             ("Not flashed instead of flashed", {"a_blind": False}, {"a_blind": True}),
             ("100 HP instead of 50", {"a_hp": 100}, {"a_hp": 50}),
             ("Rifle instead of Pistol", {"a_gun": "Rifle"}, {"a_gun": "Pistol"}),
             ("AWP instead of Rifle", {"a_gun": "AWP"}, {"a_gun": "Rifle"}),
             ("AWP instead of Rifle, holding", {"a_gun": "AWP", **still}, {"a_gun": "Rifle", **still}),
             ("AWP instead of Rifle, holding, duels at 1,500+ units", {"a_gun": "AWP", **still, "distance": 1500.0},
              {"a_gun": "Rifle", **still, "distance": 1500.0})]
    lines = ["| Switch, for the attacker in every duel | Change in P(win) |", "| --- | --- |"]
    for label, good, bad in cases:
        sub = d.filter(pl.col("distance") >= 1500) if "distance" in good else d
        hi, lo = (predict(model, sub.with_columns(pl.lit(v, dtype=d.schema[c]).alias(c) for c, v in case.items()
                                                  if c != "distance"), cols) for case in (good, bad))
        lines.append(f"| {label} | {np.mean(hi - lo):+.3f} |")
    return lines


def _by_role(sides: pl.DataFrame) -> list[str]:
    lines = ["| Side | Role | Player-map-sides | Duels per round | Win rate | Expected | Above per 100 duels | "
             "Above per 100 rounds |", "|" + " --- |" * 8]
    role = pl.when((pl.col("side") == CT) & (pl.col("role") != "AWPer")).then(pl.lit("Position")).otherwise("role")
    g = (sides.filter(pl.col("role").is_not_null()).with_columns(role.alias("group"))
         .group_by("side", "group").agg(pl.len().alias("n"), pl.col("duels", "wins", "expected", "rounds").sum())
         .sort(pl.col("side").neg(), "group"))
    for r in g.iter_rows(named=True):
        above = r["wins"] - r["expected"]
        lines.append(f"| {'CT' if r['side'] == CT else 'T'} | {r['group']} | {r['n']:,} | "
                     f"{r['duels'] / r['rounds']:.2f} | {r['wins'] / r['duels']:.3f} | {r['expected'] / r['duels']:.3f} | "
                     f"{100 * above / r['duels']:+.2f} | {100 * above / r['rounds']:+.2f} |")
    return lines


def stability(sides: pl.DataFrame) -> dict:
    """Month-to-month correlation of each player's win rate, expected rate and kills above expected per duel."""
    pm = (sides.filter(pl.col("lp_player").is_not_null())
          .group_by("lp_player", pl.col("date").str.slice(0, 7).alias("month")).agg(pl.col("duels", "wins", "expected").sum())
          .filter(pl.col("duels") >= MIN_MONTH_DUELS)
          .with_columns((pl.col("wins") / pl.col("duels")).alias("win_rate"),
                        (pl.col("expected") / pl.col("duels")).alias("expected_rate"),
                        ((pl.col("wins") - pl.col("expected")) / pl.col("duels")).alias("above")))
    months = sorted(pm["month"].unique().to_list())
    prev = dict(zip(months[1:], months))
    pairs = pm.join(pm.with_columns(pl.col("month").replace_strict(prev, default=None)), on=["lp_player", "month"],
                    suffix="_next")
    return {"pairs": pairs.height,
            **{c: pairs.select(pl.corr(c, c + "_next")).item() for c in ("win_rate", "expected_rate", "above")}}


def report(d: pl.DataFrame, rows: list[tuple[str, dict, int]], worth: list[str], sides: pl.DataFrame) -> list[str]:
    st = stability(sides)
    players = (sides.filter(pl.col("lp_player").is_not_null()).group_by("lp_player")
               .agg(pl.col("duels", "wins", "expected").sum()).filter(pl.col("duels") >= MIN_PLAYER_DUELS)
               .with_columns((pl.col("wins") / pl.col("duels")).alias("wr"), (pl.col("expected") / pl.col("duels")).alias("er")))
    lines = ["# Expected duels", "",
             f"{d.height:,} gun kills between opponents on {d['key'].n_unique():,} maps from {d['event'].n_unique()} events. "
             f"Predictions are out of fold: {FOLDS} folds of whole events. Scores count each duel from both players' side.",
             "", "| Inputs | Trees | Log loss | AUC | Max bin gap | Slope |", "|" + " --- |" * 6,
             "| None (0.5) | - | 0.6931 | 0.500 | - | - |"]
    lines += [f"| {label} | {n} | {s['log_loss']:.4f} | {s['auc']:.3f} | {s['max_gap']:.3f} | {s['slope']:.3f} |"
              for label, s, n in rows]
    lines += ["", *worth, "", *_by_role(sides), "",
              f"- Players with {MIN_PLAYER_DUELS}+ duels: {players.height}. Correlation of win rate with expected rate: "
              f"{players.select(pl.corr('wr', 'er')).item():.2f}. SD of win rate {players['wr'].std():.3f}, "
              f"of kills above expected per duel {(players['wr'] - players['er']).std():.3f}.",
              f"- Month to month ({st['pairs']} player-month pairs, {MIN_MONTH_DUELS}+ duels each): win rate "
              f"{st['win_rate']:.2f}, expected rate {st['expected_rate']:.2f}, kills above expected per duel "
              f"{st['above']:.2f}."]
    return lines


def build(ablations: bool = False, device: str = "auto", aim: bool = False, online: bool = False) -> int:
    """With `aim`, also writes `p_spd`, `p_aim` and `p_aim0` to DUELS, the gate readings to DUEL_AIM and scored
    damage exchanges to EXCHANGES. With `online`, a calibration check on the wide catalog's other maps."""
    import json
    import warnings

    from .pipeline import resolve_device

    if not ROLE_ROUNDS.exists():
        raise FileNotFoundError(f"{ROLE_ROUNDS} not found; run `cs2wp baselines` first")
    resolved = resolve_device(device)
    warnings.filterwarnings("ignore", message="Sortedness of columns cannot be checked")
    frames = [map_frames(r, with_exchanges=aim) for r in catalog() if (r.dir / "kills.parquet").exists()]
    d = pl.concat([f[0] for f in frames], how="diagonal_relaxed")
    folds = event_folds(d)
    models, n = fold_models(d, FEATURES, folds, device=resolved)
    p = out_of_fold(models, d, FEATURES, folds)
    rows = [("All", _scores(p), n)]
    smoke_row, smoke_lines = smoke_experiment(d, p, folds, resolved)
    rows.append(smoke_row)
    extra_cols, aim_lines = {}, []
    if aim:
        aim_rows, aim_lines, extra_cols, gate = aim_experiment(d, p, folds, resolved)
        rows += aim_rows
        ex = pl.concat([f[1] for f in frames if f[1] is not None], how="diagonal_relaxed")
        ex = score_exchanges(ex, models, d, folds)
        ex.write_parquet(EXCHANGES)
        resid = (ex["share"] - ex["s_hat"]) * ex["weight"]
        aim_lines.append(f"- Damage exchanges without a kill: {ex.height:,}, {ex['weight'].sum() * 100:,.0f} damage. "
                         f"Weighted mean damage share minus expected {resid.sum() / ex['weight'].sum():+.4f}.")
        DUEL_AIM.write_text(json.dumps(gate, indent=2) + "\n", encoding="utf-8")
    if online:
        p_spd = extra_cols.get("p_spd")
        if p_spd is None:
            p_spd, _ = cross_fit(d, SPD_FEATURES, folds, device=resolved)
        aim_lines += ["", *online_check(d, p, p_spd, resolved)]
    nested = {}
    for col, (label, cols) in NESTED.items():
        nested[col], nv = cross_fit(d, cols, folds, device=resolved)
        rows.append((label, _scores(nested[col]), nv))
    variants = [("Weapons only", GROUPS["weapons"])]
    if ablations:
        variants += [(f"All but {g}", [c for c in FEATURES if c not in cols]) for g, cols in GROUPS.items()]
    for label, cols in variants:
        pv, nv = cross_fit(d, cols, folds, device=resolved)
        rows.append((label, _scores(pv), nv))

    model = fit(oriented(d), FEATURES, n, device=resolved)
    d = d.with_columns(pl.Series("p", p), *(pl.Series(c, v) for c, v in {**nested, **extra_cols}.items()),
                       pl.Series("fold", folds))
    d = d.with_columns(opening(d))
    rr = pl.read_parquet(ROLE_ROUNDS).select("key", "date", "map", "event", "lp_team", "lp_player", "steamid", "side",
                                            "role", "rounds")
    sides = (rr.join(side_totals(d, p), on=["key", "steamid", "side"], how="left")
             .join(flash_gifts(model, d, FEATURES, p), on=["key", "steamid", "side"], how="left")
             .with_columns(pl.col("duels").fill_null(0), pl.col("wins", "expected", "flash_gift").fill_null(0.0))
             .with_columns((pl.col("wins") - pl.col("expected")).alias("kills_above")))
    DUELS.parent.mkdir(parents=True, exist_ok=True)
    d.write_parquet(DUELS)
    sides.write_parquet(DUEL_SIDES)
    gifted = sides["flash_gift"].sum()
    support_lines = [*smoke_lines,
                     f"- Teammates' flashes on the opponent: {d['a_flash_support'].mean():.1%} of winners' and "
                     f"{d['v_flash_support'].mean():.1%} of losers' sides; worth {gifted:,.0f} kills over all duels "
                     f"({100 * gifted / sides['rounds'].sum():.2f} per 100 player-rounds)."]
    lines = report(d, rows, _worth(d, FEATURES, model), sides) + support_lines + aim_lines
    WAR_REPORTS.mkdir(parents=True, exist_ok=True)
    (WAR_REPORTS / "duels.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))
    print(f"\nwrote {DUELS} ({d.height} duels) and {DUEL_SIDES} ({sides.height} player-map-sides)")
    return 0


KILL_COLUMNS = ["tick", "round_num", "attacker_steamid", "attacker_side", "victim_steamid", "victim_side", "weapon",
                "attacker_x", "attacker_y", "attacker_z", "victim_x", "victim_y", "victim_z"]
FLASH_COLUMNS = ["tick", "round_num", "victim_steamid", "duration", "attacker_steamid", "attacker_side"]
TICK_COLUMNS = ["tick", "round_num", "steamid", "side", "x", "y", "health", "armor", "has_helmet", "velocity",
                "active_weapon", "smoke_grenades"]
AIM_TICK_COLUMNS = ["z", "pitch", "yaw", "is_crouched", "is_scoped"]
DAMAGE_COLUMNS = ["tick", "round_num", "attacker_steamid", "victim_steamid", "attacker_side", "victim_side", "weapon",
                  "dmg_health", "attacker_x", "attacker_y", "attacker_z", "victim_x", "victim_y", "victim_z"]


def map_frames(ref: MapRef, with_exchanges: bool = False) -> tuple[pl.DataFrame, pl.DataFrame | None]:
    """(duels, damage exchanges or None) for one map, each tagged with key, date, map, event, tier, lan and
    `has_velocity`."""
    from .resources import thrown_smokes

    kills = ref.table("kills", KILL_COLUMNS)
    damages = ref.table("damages", DAMAGE_COLUMNS if with_exchanges else DAMAGE_COLUMNS[:4])
    flashes = ref.table("flashes", FLASH_COLUMNS)
    ticks = ref.table("ticks", TICK_COLUMNS + AIM_TICK_COLUMNS)
    smokes = thrown_smokes(ref, ticks)
    tags = [pl.lit(ref.key).alias("key"), pl.lit(ref.date).alias("date"), pl.lit(ref.map).alias("map"),
            pl.lit(ref.lp_pagename).alias("event"), pl.lit(ref.tier).alias("tier"), pl.lit(ref.lan).alias("lan"),
            pl.lit(has_velocity(ticks)).alias("has_velocity")]
    d = duels(kills, damages, flashes, ticks, smokes).with_columns(tags)
    ex = exchanges(kills, damages, flashes, ticks, smokes) if with_exchanges else None
    return d, ex.with_columns(tags) if ex is not None else None
