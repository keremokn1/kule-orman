"""Bilge'nin yavrusu: maketin sensörlerinden yangın başlangıcını erken fark eden model.

Veri: pipeline/simulate.py'nin ürettiği SENTETİK maket verisi (gerçek Manavgat havası
üzerine simüle edilmiş olaylar). Görev: her 5 sn'lik ölçümde "şu an yangın var mı?".

Neden sabit kuraldan iyi olabilir? Kural (duman > 800 ya da alev ya da > 45 °C) dumanın
belli bir seviyeye ulaşmasını bekler. Yavru ise dumanın ne kadar HIZLI arttığına, aynı
anda sıcaklığın artıp nemin düşüp düşmediğine bakar: yemek dumanı hızlı yükselir ama
sıcaklığı değiştirmez, yangın ise üçünü birlikte değiştirir.

Değerlendirme olay bazlıdır: her yangın için kaç saniyede fark edildi, kaç yangın
kaçırıldı, yangın yokken günde kaç kez boşuna alarm verildi.

Çıktı: web/public/data/yavru.json (tarayıcıdaki yavru bu ağırlıklarla çalışır).
"""
from __future__ import annotations

import json
import time
from datetime import datetime

import duckdb
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.preprocessing import StandardScaler

from pipeline import config
from pipeline.simulate import EVENTS_FILE, SIM_DIR

FEATURES = ["log_smoke", "smoke_d30", "smoke_d120", "temp_d120", "rh_d120", "flame_20s"]
FEATURE_LABELS = {
    "log_smoke": "duman seviyesi",
    "smoke_d30": "dumanın son 30 sn'deki artışı",
    "smoke_d120": "dumanın son 2 dk'daki artışı",
    "temp_d120": "sıcaklığın son 2 dk'daki artışı",
    "rh_d120": "nemin son 2 dk'daki değişimi",
    "flame_20s": "son 20 sn'de alev görülmesi",
}
EXPORT_FILE = config.ROOT / "web" / "public" / "data" / "yavru.json"
TEST_MONTHS = 3          # son 3 ay test, öncesi eğitim
CONFIRM = 2              # model alarmı için art arda 2 ölçüm (10 sn) gerekir
QUIET_AFTER_FIRE_S = 900 # yangın söndükten sonraki 15 dk "yanlış alarm" sayılmaz (duman dağılıyor)


def load_features(con) -> pd.DataFrame:
    sql = (config.SQL_DIR / "sim" / "01_features.sql").read_text(encoding="utf-8")
    con.execute("CREATE SCHEMA IF NOT EXISTS staging")
    con.execute(sql.replace("{{sim_glob}}", (SIM_DIR / "**" / "*.parquet").as_posix()))
    df = con.sql("""
        SELECT ts, fire_active::TINYINT AS y, event_id, smoke_ppm::FLOAT AS smoke_ppm,
               ln(1 + smoke_ppm)::FLOAT AS log_smoke, smoke_d30::FLOAT AS smoke_d30,
               smoke_d120::FLOAT AS smoke_d120, temp_d120::FLOAT AS temp_d120,
               rh_d120::FLOAT AS rh_d120, flame_20s::FLOAT AS flame_20s,
               temperature_c::FLOAT AS temperature_c, flame::TINYINT AS flame
        FROM core.sim_features ORDER BY ts
    """).df()
    return df


def runs(mask: np.ndarray, confirm: int = 1) -> list[tuple[int, int]]:
    """Art arda en az `confirm` örnek süren alarm dönemleri: (başlangıç, bitiş) indeksleri."""
    m = np.concatenate([[False], mask, [False]])
    d = np.diff(m.astype(np.int8))
    starts, ends = np.where(d == 1)[0], np.where(d == -1)[0]
    return [(s + confirm - 1, e) for s, e in zip(starts, ends) if e - s >= confirm]


def evaluate(df: pd.DataFrame, alarm: np.ndarray, fires: pd.DataFrame, confirm: int) -> dict:
    ts = df["ts"].to_numpy()
    y = df["y"].to_numpy()
    episodes = runs(alarm, confirm)
    days = (ts[-1] - ts[0]) / np.timedelta64(1, "D")
    fire_ends = fires["end"].to_numpy()

    # yanlış alarm: yangın yokken başlayan ve yangın sonrası sakin dönemde olmayan alarm dönemi
    false_eps = []
    for s, e in episodes:
        if y[s:e].any():
            continue
        since_end = ts[s] - fire_ends[fire_ends <= ts[s]] if (fire_ends <= ts[s]).any() else None
        if since_end is not None and since_end.min() < np.timedelta64(QUIET_AFTER_FIRE_S, "s"):
            continue
        false_eps.append(s)

    # her yangın: ilk alarm anı
    first_alarm_idx = np.array([s for s, _ in episodes])
    delays = []
    for _, f in fires.iterrows():
        i0 = np.searchsorted(ts, np.datetime64(f["start"]))
        i1 = np.searchsorted(ts, np.datetime64(f["end"]))
        hit = first_alarm_idx[(first_alarm_idx >= i0) & (first_alarm_idx < i1)]
        # alarm yangından önce başlayıp süren dönemse de sayılır
        ongoing = [s for s, e in episodes if s < i0 <= e]
        if ongoing:
            delays.append(0.0)
        elif len(hit):
            delays.append(float((ts[hit[0]] - np.datetime64(f["start"])) / np.timedelta64(1, "s")))
        else:
            delays.append(None)
    found = [d for d in delays if d is not None]
    return {
        "fires": len(fires),
        "detected": len(found),
        "missed": len(delays) - len(found),
        "median_delay_s": float(np.median(found)) if found else None,
        "p90_delay_s": float(np.percentile(found, 90)) if found else None,
        "false_alarms": len(false_eps),
        "false_alarms_per_day": round(len(false_eps) / days, 3),
        "days": round(float(days), 1),
        "delays": delays,
        "false_alarm_idx": false_eps,
    }


def rule_alarm(df: pd.DataFrame) -> np.ndarray:
    """Maketin sabit kuralı (kırmızı seviye): duman > 800 ya da alev ya da sıcaklık > 45 °C."""
    return ((df["smoke_ppm"] > 800) | (df["flame"] == 1) | (df["temperature_c"] > 45)).to_numpy()


def main() -> None:
    t0 = time.time()
    con = duckdb.connect()
    df = load_features(con)
    events = con.sql(f"SELECT * FROM read_parquet('{EVENTS_FILE.as_posix()}')").df()
    quarantine = con.sql("SELECT reason, count(*) AS n FROM quality.sim_quarantine GROUP BY 1 ORDER BY 2 DESC").df()
    raw_rows = con.execute("SELECT count(*) FROM staging.sim_raw").fetchone()[0]
    df[FEATURES] = df[FEATURES].fillna(0)

    split = df["ts"].max() - pd.DateOffset(months=TEST_MONTHS)
    train, test = df[df["ts"] < split], df[df["ts"] >= split].reset_index(drop=True)
    fires = events[events["kind"] == "fire"]
    fires_train, fires_test = fires[fires["start"] < split], fires[fires["start"] >= split]

    # Eğitim: tüm yangın örnekleri + yanlış alarm kaynakları + normal örneklerin %8'i
    rng = np.random.default_rng(7)
    tricky = train["event_id"].isin(events.loc[events["kind"].isin(["nuisance", "glare"]), "event_id"])
    sample = train[(train["y"] == 1) | tricky | (rng.random(len(train)) < 0.08)]
    scaler = StandardScaler().fit(sample[FEATURES])
    clf = LogisticRegression(max_iter=500, class_weight="balanced").fit(scaler.transform(sample[FEATURES]), sample["y"])

    def proba(part):
        return clf.predict_proba(scaler.transform(part[FEATURES]))[:, 1]

    # Eşik: eğitim döneminde kuraldan FAZLA yanlış alarm vermeyen, en hızlı fark eden eşik
    p_train = proba(train)
    rule_train = evaluate(train.reset_index(drop=True), rule_alarm(train), fires_train, 1)
    best = None
    for thr in np.round(np.arange(0.5, 0.995, 0.01), 3):
        ev = evaluate(train.reset_index(drop=True), p_train >= thr, fires_train, CONFIRM)
        ok = ev["false_alarms_per_day"] <= rule_train["false_alarms_per_day"] and ev["missed"] <= rule_train["missed"]
        if ok and (best is None or (ev["median_delay_s"] or 1e9) < (best[1]["median_delay_s"] or 1e9)):
            best = (float(thr), ev)
    threshold = best[0] if best else 0.9

    p_test = proba(test)
    model_ev = evaluate(test, p_test >= threshold, fires_test, CONFIRM)
    rule_ev = evaluate(test, rule_alarm(test), fires_test, 1)
    auc = float(roc_auc_score(test["y"], p_test))

    # Geçmiş yorumu için: her test yangınında yavru kuraldan kaç sn önce fark etti?
    gains, examples = [], []
    for (_, f), dm, dr in zip(fires_test.iterrows(), model_ev["delays"], rule_ev["delays"]):
        if dm is not None and dr is not None:
            gains.append(dr - dm)
        examples.append({"start": f["start"].strftime("%Y-%m-%d %H:%M"), "ffwi": round(float(f["ffwi"]), 1),
                         "yavru_s": dm, "kural_s": dr, "flame_seen": bool(f["flame_seen"])})
    ts_test = test["ts"]
    fa_sources = []
    for idx in model_ev["false_alarm_idx"]:
        eid = int(test.loc[idx, "event_id"])
        fa_sources.append(events.loc[events["event_id"] == eid, "source"].iloc[0] if eid >= 0 and events.loc[events["event_id"] == eid, "kind"].iloc[0] == "nuisance"
                          else ("güneş yansıması" if eid >= 0 else "belirsiz"))
    rule_fa_sources = []
    for idx in rule_ev["false_alarm_idx"]:
        eid = int(test.loc[idx, "event_id"])
        kind = events.loc[events["event_id"] == eid, "kind"].iloc[0] if eid >= 0 else None
        rule_fa_sources.append({"nuisance": events.loc[events["event_id"] == eid, "source"].iloc[0] if kind == "nuisance" else None,
                                "glare": "güneş yansıması"}.get(kind) or "belirsiz")

    monthly = (events[events["kind"] == "fire"].assign(m=lambda d: d["start"].dt.strftime("%Y-%m"))
               .groupby("m").size().reset_index(name="n"))
    kinds = events.groupby("kind").size().to_dict()

    strip = lambda ev: {k: v for k, v in ev.items() if k not in ("delays", "false_alarm_idx")}
    out = {
        "synthetic": True,
        "generated_at": datetime.now().strftime("%Y-%m-%dT%H:%M"),
        "description": "Sentetik maket verisi: gerçek Manavgat saatlik havası üzerine simüle edilmiş sensör olayları.",
        "data": {
            "rows": int(raw_rows),
            "rows_clean": int(len(df)),
            "quarantine": quarantine.to_dict("records"),
            "period": [str(df["ts"].min())[:10], str(df["ts"].max())[:10]],
            "step_s": 5,
            "events": {k: int(v) for k, v in kinds.items()},
            "fires_by_month": monthly.to_dict("records"),
            "fires_in_high_risk_hours": int((fires["ffwi"] >= config.HIGH_RISK_THRESHOLD).sum()),
        },
        "model": {
            "features": FEATURES,
            "feature_labels": FEATURE_LABELS,
            "mean": scaler.mean_.round(5).tolist(),
            "scale": scaler.scale_.round(5).tolist(),
            "coef": clf.coef_[0].round(5).tolist(),
            "intercept": round(float(clf.intercept_[0]), 5),
            "threshold": threshold,
            "confirm_samples": CONFIRM,
            "train_period": [str(train["ts"].min())[:10], str(split)[:10]],
            "test_period": [str(split)[:10], str(test["ts"].max())[:10]],
            "auc": round(auc, 4),
        },
        "evaluation": {
            "yavru": strip(model_ev),
            "kural": strip(rule_ev),
            "median_gain_s": float(np.median(gains)) if gains else None,
            "earlier_in": int(sum(g > 0 for g in gains)),
            "compared": len(gains),
            "yavru_false_alarm_sources": pd.Series(fa_sources).value_counts().to_dict() if fa_sources else {},
            "kural_false_alarm_sources": pd.Series(rule_fa_sources).value_counts().to_dict() if rule_fa_sources else {},
            "fires": examples,
        },
    }
    EXPORT_FILE.write_text(json.dumps(out, ensure_ascii=False, indent=1, default=float), encoding="utf-8")
    m, r = model_ev, rule_ev
    print(f"Yavru (test, {m['days']} gün): {m['detected']}/{m['fires']} yangın, medyan {m['median_delay_s']} sn, "
          f"{m['false_alarms_per_day']} yanlış alarm/gün · AUC {auc:.3f} · eşik {threshold}")
    print(f"Kural (test):            {r['detected']}/{r['fires']} yangın, medyan {r['median_delay_s']} sn, "
          f"{r['false_alarms_per_day']} yanlış alarm/gün")
    print(f"Yavru {out['evaluation']['earlier_in']}/{len(gains)} yangında daha erken; medyan kazanç {out['evaluation']['median_gain_s']} sn")
    print(f"Ağırlıklar: {dict(zip(FEATURES, clf.coef_[0].round(2)))} · {time.time() - t0:.0f} sn")


if __name__ == "__main__":
    main()
