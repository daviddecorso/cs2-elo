import numpy as np
import polars as pl
import pytest

from cs2wp.duels import (BASE, DUEL_WINDOW, FEATURES, FLASH, POSITION, aim_off, duels, event_folds, exchanges, fit,
                         oriented, predict, share_fit, side_totals)
from cs2wp.duels import opening as duels_opening
from cs2wp.states import CT, T

A, V = 1, 2


def _kill(tick=1000, weapon="ak47"):
    return pl.DataFrame({"tick": [tick], "round_num": [1], "attacker_steamid": [A], "attacker_side": ["terrorist"],
                         "victim_steamid": [V], "victim_side": ["counter-terrorist"], "weapon": [weapon],
                         "attacker_x": [0.0], "attacker_y": [0.0], "attacker_z": [0.0], "victim_x": [300.0],
                         "victim_y": [400.0], "victim_z": [0.0]},
                        schema_overrides={"attacker_steamid": pl.UInt64, "victim_steamid": pl.UInt64})


def _ticks():
    rows = []
    for tick in range(0, 1001, 16):
        rows.append({"tick": tick, "round_num": 1, "steamid": A, "health": 100 if tick < 900 else 60, "armor": 100,
                     "has_helmet": True, "velocity": 250.0 if tick == 880 else 0.0,
                     "active_weapon": "ak47" if tick < 800 else "knife"})
        rows.append({"tick": tick, "round_num": 1, "steamid": V, "health": 100, "armor": 0, "has_helmet": False,
                     "velocity": 0.0, "active_weapon": "glock"})
    return pl.DataFrame(rows, schema_overrides={"steamid": pl.UInt64})


def _damages(ticks):
    return pl.DataFrame({"tick": ticks, "round_num": [1] * len(ticks), "attacker_steamid": [V] * len(ticks),
                         "victim_steamid": [A] * len(ticks)},
                        schema_overrides={"tick": pl.Int64, "round_num": pl.Int64, "attacker_steamid": pl.UInt64,
                                          "victim_steamid": pl.UInt64})


def _flashes(tick, duration, who=V, thrower=A, thrower_side="terrorist"):
    return pl.DataFrame({"tick": [tick], "round_num": [1], "victim_steamid": [who], "duration": [duration],
                         "attacker_steamid": [thrower], "attacker_side": [thrower_side]},
                        schema_overrides={"victim_steamid": pl.UInt64, "attacker_steamid": pl.UInt64})


def test_state_is_read_before_the_first_damage_between_the_pair():
    d = duels(_kill(), _damages([900, 950, 1000 - DUEL_WINDOW - 1]), _flashes(0, 0.1), _ticks()).row(0, named=True)
    assert d["start"] == 900
    assert d["a_hp"] == 100 and d["a_speed"] == 250.0 and d["a_gun"] == "Rifle" and d["v_gun"] == "Pistol"
    assert d["distance"] == pytest.approx(500.0)
    assert not d["v_blind"]


def test_flash_counts_only_if_it_overlaps_the_duel():
    assert duels(_kill(), _damages([900]), _flashes(800, 2.0), _ticks())["v_blind"].item()
    assert not duels(_kill(), _damages([900]), _flashes(800, 1.0), _ticks())["v_blind"].item()


def test_non_gun_kills_and_teamkills_are_dropped():
    assert duels(_kill(weapon="hegrenade"), _damages([]), _flashes(0, 0.1), _ticks()).height == 0
    tk = _kill().with_columns(pl.lit("terrorist").alias("victim_side"))
    assert duels(tk, _damages([]), _flashes(0, 0.1), _ticks()).height == 0


def _synthetic(n, seed=0):
    rng = np.random.default_rng(seed)
    hp_a, hp_b = rng.integers(1, 101, n), rng.integers(1, 101, n)
    win = rng.random(n) < 1 / (1 + np.exp(-(hp_a - hp_b) / 25))
    a = {"gun": "Rifle", "armor": 100, "helmet": True, "speed": 0.0, "blind": False}
    cols = {f"{p}_{c}": [v] * n for p in ("a", "v") for c, v in a.items()}
    return pl.DataFrame({**cols, "a_hp": np.where(win, hp_a, hp_b), "v_hp": np.where(win, hp_b, hp_a),
                         "distance": np.full(n, 800.0), "attacker_side": np.where(rng.random(n) < 0.5, CT, T)})


def test_prediction_is_antisymmetric_and_learns_hp():
    d = _synthetic(4000)
    model = fit(oriented(d), FEATURES, 50)
    p = predict(model, d, FEATURES)
    swapped = d.rename({c: ("v_" + c[2:] if c.startswith("a_") else "a_" + c[2:]) for c in d.columns
                        if c[:2] in ("a_", "v_")})
    swapped = swapped.with_columns(pl.when(pl.col("attacker_side") == CT).then(T).otherwise(CT).alias("attacker_side"))
    assert predict(model, swapped, FEATURES) == pytest.approx(1 - p)
    hi = d["a_hp"] > d["v_hp"] + 40
    assert p[hi.to_numpy()].mean() > 0.7


def test_side_totals_count_each_duel_for_both_players():
    d = pl.DataFrame({"key": ["k", "k"], "attacker": [A, V], "victim": [V, A], "attacker_side": [T, CT]},
                     schema_overrides={"attacker": pl.UInt64, "victim": pl.UInt64})
    out = {(r["steamid"], r["side"]): r for r in side_totals(d, np.array([0.7, 0.4])).iter_rows(named=True)}
    assert out[(A, T)]["duels"] == 2 and out[(A, T)]["wins"] == 1 and out[(A, T)]["expected"] == pytest.approx(1.3)
    assert out[(V, CT)]["expected"] == pytest.approx(0.7)


def test_opening_is_the_first_duel_of_each_round():
    d = pl.DataFrame({"key": ["k", "k", "k", "k", "j"], "round_num": [1, 1, 2, 2, 1], "kill": [0, 1, 2, 3, 0],
                      "start": [500, 400, 900, 900, 10], "tick": [520, 450, 950, 930, 20]})
    assert duels_opening(d).to_list() == [False, True, False, True, True]


def test_nested_baselines_add_one_group_at_a_time():
    assert set(BASE) < set(POSITION) < set(FLASH) < set(FEATURES)
    assert set(FEATURES) - set(FLASH) == {"x_hp", "y_hp"}


def test_event_folds_keep_events_whole():
    d = pl.DataFrame({"event": ["a"] * 5 + ["b"] * 3 + ["c"] * 2})
    f = event_folds(d, k=2)
    assert len(set(f[:5])) == 1 and len(set(f[5:8])) == 1 and f[0] != f[5]


def test_build_fails_fast_without_role_rounds(monkeypatch, tmp_path):
    import cs2wp.duels as duels_mod

    monkeypatch.setattr(duels_mod, "ROLE_ROUNDS", tmp_path / "missing.parquet")
    with pytest.raises(FileNotFoundError, match="cs2wp baselines"):
        duels_mod.build()


def _aim_ticks(a_yaw=0.0, v_yaw=180.0, velocity=0.0):
    """A walks 50 units per 4 Hz sample along +x until tick 640, ending at the origin; V stands at x 1,000 and scopes
    in at tick 800."""
    rows = []
    for tick in range(0, 1001, 16):
        common = {"tick": tick, "round_num": 1, "health": 100, "armor": 100, "has_helmet": True, "active_weapon": "ak47",
                  "z": 0.0, "pitch": 0.0, "is_crouched": False, "velocity": velocity}
        rows.append({**common, "steamid": A, "x": min(tick, 640) / 16 * 50.0 - 2000.0, "y": 0.0, "yaw": a_yaw,
                     "is_scoped": False})
        rows.append({**common, "steamid": V, "x": 1000.0, "y": 0.0, "yaw": v_yaw, "is_scoped": tick >= 800})
    return pl.DataFrame(rows, schema_overrides={"steamid": pl.UInt64})


def test_aim_off_is_zero_on_target_and_180_facing_away():
    assert aim_off(0.0, 0.0, 0.0, False, 0.0, 0.0, 1000.0, 0.0, 0.0, False) == pytest.approx(0.0, abs=1e-6)
    assert aim_off(0.0, 0.0, 0.0, False, 0.0, 180.0, 1000.0, 0.0, 0.0, False) == pytest.approx(180.0)
    assert aim_off(0.0, 0.0, 0.0, False, 10.0, 0.0, 1000.0, 0.0, 0.0, False) == pytest.approx(10.0)
    assert aim_off(0.0, 0.0, 0.0, False, 0.0, 0.0, 1000.0, 0.0, 0.0, True) == pytest.approx(np.degrees(np.arctan(18 / 1000)))


def test_aim_is_read_at_the_lag_from_one_sample():
    d = duels(_kill(), _damages([900]), _flashes(0, 0.1), _aim_ticks(v_yaw=90.0)).row(0, named=True)
    assert d["a_aim_off"] == pytest.approx(0.0, abs=1e-4) and d["v_aim_off"] == pytest.approx(90.0)
    assert d["a_dz"] == 0.0 and d["v_scoped"] and d["v_scoped0"]
    # Start 830: the lagged read is the sample at 784, before V scoped; the last sample, 816, is after.
    early = duels(_kill(), _damages([830]), _flashes(0, 0.1), _aim_ticks()).row(0, named=True)
    assert not early["v_scoped"] and early["v_scoped0"]


def test_speed_from_positions_only_where_the_demo_has_no_velocity():
    still = duels(_kill(), _damages([900]), _flashes(0, 0.1), _aim_ticks()).row(0, named=True)
    assert still["a_speed"] == 0.0 and still["a_speed_pos"] == 0.0 and still["a_speed_fix"] == 0.0
    moving = duels(_kill(tick=750), _damages([700]), _flashes(0, 0.1), _aim_ticks()).row(0, named=True)
    assert moving["a_speed_pos"] == pytest.approx(200.0) and moving["a_speed_fix"] == pytest.approx(200.0)
    real = duels(_kill(tick=750), _damages([700]), _flashes(0, 0.1), _aim_ticks(velocity=5.0)).row(0, named=True)
    assert real["a_speed_fix"] == 5.0 and real["a_speed_pos"] == pytest.approx(200.0)


def _hits(rows):
    """(tick, attacker, victim, damage) rows; A is T, V is CT."""
    side = {A: "terrorist", V: "counter-terrorist"}
    return pl.DataFrame({"tick": [r[0] for r in rows], "round_num": [1] * len(rows),
                         "attacker_steamid": [r[1] for r in rows], "victim_steamid": [r[2] for r in rows],
                         "attacker_side": [side[r[1]] for r in rows], "victim_side": [side[r[2]] for r in rows],
                         "weapon": ["ak47"] * len(rows), "dmg_health": [r[3] for r in rows],
                         **{f"{w}_{c}": [0.0] * len(rows) for w in ("attacker", "victim") for c in "xyz"}},
                        schema_overrides={"tick": pl.Int64, "attacker_steamid": pl.UInt64, "victim_steamid": pl.UInt64})


def test_exchanges_cluster_by_gap_and_drop_those_ending_in_a_kill():
    hits = _hits([(100, A, V, 27), (150, V, A, 10), (150 + DUEL_WINDOW, A, V, 5), (900, V, A, 30)])
    ex = exchanges(_kill(tick=5000), hits, _flashes(0, 0.1), _aim_ticks())
    assert ex.select("start", "dmg_a", "dmg_v").rows() == [(100, 27, 10), (150 + DUEL_WINDOW, 5, 0), (900, 0, 30)]
    assert ex["attacker"].to_list() == [A] * 3 and ex["attacker_side"].to_list() == [T] * 3
    # A kills V at 1,000, within DUEL_WINDOW of the last cluster's last hit, so that cluster was a duel.
    assert exchanges(_kill(), hits, _flashes(0, 0.1), _aim_ticks())["start"].to_list() == [100, 150 + DUEL_WINDOW]


def test_share_fit_is_symmetric():
    rng = np.random.default_rng(0)
    p = rng.uniform(0.05, 0.95, 4000)
    share = np.clip(p + rng.normal(0, 0.1, 4000), 0, 1)
    s = share_fit(share, p, np.ones(4000), np.arange(4000) % 2)
    assert s[np.abs(p - 0.5) < 0.01] == pytest.approx(0.5, abs=0.01)
    assert np.corrcoef(s, p)[0, 1] > 0.99
