"""Maket simülatörü ve yavru değerlendirmesi (küçük, internetsiz)."""
import duckdb
import numpy as np
import pandas as pd

from pipeline import simulate, yavru


def _weather(days=4):
    ts = pd.date_range("2026-07-01", periods=24 * days, freq="h")
    hour = ts.hour.to_numpy()
    return pd.DataFrame({
        "ts": ts,
        "temperature_c": 26 + 6 * np.sin((hour - 9) / 24 * 2 * np.pi),
        "humidity_pct": 55 - 15 * np.sin((hour - 9) / 24 * 2 * np.pi),
        "wind_kmh": 10.0,
        "ffwi": 10 + 20 * (hour == 14),
    })


CFG = simulate.SimConfig(days=4, fires=6, nuisance_per_day=3, spikes_per_day=5, seed=3)


def test_simulation_is_reproducible_and_labelled():
    a, ev_a = simulate.simulate(_weather(), CFG)
    b, _ = simulate.simulate(_weather(), CFG)
    pd.testing.assert_frame_equal(a, b)                      # aynı tohum → aynı veri
    assert (ev_a.kind == "fire").sum() == 6
    fire_rows = a[a.fire_active == 1]
    assert len(fire_rows) > 0
    assert fire_rows.smoke_ppm.median() > a[a.fire_active == 0].smoke_ppm.median() * 2
    assert a.ts.is_monotonic_increasing


def test_bad_readings_are_quarantined_not_dropped(tmp_path, monkeypatch):
    df, ev = simulate.simulate(_weather(), CFG)
    monkeypatch.setattr(simulate, "SIM_DIR", tmp_path / "maket")
    monkeypatch.setattr(simulate, "EVENTS_FILE", tmp_path / "events.parquet")
    monkeypatch.setattr(yavru, "SIM_DIR", tmp_path / "maket")
    simulate.write(df, ev, duckdb.connect())
    con = duckdb.connect()
    feats = yavru.load_features(con)
    quarantined = con.execute("SELECT count(*) FROM quality.sim_quarantine").fetchone()[0]
    raw = con.execute("SELECT count(*) FROM staging.sim_raw").fetchone()[0]
    assert quarantined > 0
    assert len(feats) + quarantined == raw                   # hiçbir satır kaybolmadı
    assert feats.smoke_ppm.max() < 4095                      # sıçramalar özelliklere girmedi


def test_episode_counting_and_detection_delay():
    ts = pd.date_range("2026-01-01", periods=20, freq="5s")
    df = pd.DataFrame({"ts": ts, "y": [0] * 5 + [1] * 10 + [0] * 5})
    fires = pd.DataFrame({"start": [ts[5]], "end": [ts[15]]})
    alarm = np.zeros(20, bool)
    alarm[8:12] = True                                       # yangın başladıktan 15 sn sonra
    ev = yavru.evaluate(df, alarm, fires, confirm=2)
    assert ev["detected"] == 1 and ev["median_delay_s"] == 20.0   # 2 örnek onay: 8+1 → 20 sn
    assert ev["false_alarms"] == 0
