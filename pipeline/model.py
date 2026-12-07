"""
ADIM 5 · YAPAY ZEKÂ MODELİ (model)

Soru: Maketteki DHT22 sensörü yalnızca SICAKLIK ve NEM ölçer, rüzgâr ölçmez.
      Bu iki değer + günün saati + mevsim, gerçek yangın hava riskini
      ne kadar iyi tahmin edebilir?

Hedef (target): o saatin FFWI değeri "yüksek risk" eşiğinin (config) üstünde mi? → 1 / 0
Model: lojistik regresyon. Basit, hızlı ve AÇIKLANABİLİR: her özelliğin etkisi
       bir katsayı olarak okunur. Katsayılar JSON'a yazılır ve sitede tarayıcı içinde
       çalıştırılır (sunucu gerekmez).

Değerlendirme dürüst olsun diye zamana göre bölünür:
  eğitim = geçmiş yıllar, test = en yeni dönem (model geleceği hiç görmeden test edilir).
Karşılaştırma:
  - Maketin kendi kuralı (firmware/kule_esp32): sıcaklık > 40 °C ya da risk skoru > 50
    ise YÜKSEK RİSK. Hava verisinde duman ve alev yok, duman temiz hava değerinde sayılır.
  - Rüzgârlı model: rüzgâr sensörü eklesek ne kazanırdık?
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import f1_score, precision_score, recall_score, roc_auc_score
from sklearn.preprocessing import StandardScaler

from . import config

def maket_weather_rule(temp: np.ndarray, rh: np.ndarray) -> np.ndarray:
    """Maketin YÜKSEK RİSK kararı, yalnızca hava için: duman temiz havada (300), alev yok."""
    from .simulate import firmware_decision
    n = len(temp)
    status, _ = firmware_decision(np.full(n, 300), np.full(n, 230), np.full(n, 4095), np.full(n, 4095), temp, rh)
    return (status != "GUVENLI").astype(int)


BASE_FEATURES = ["temperature_c", "humidity_pct", "hour_sin", "hour_cos", "month_sin", "month_cos"]
FEATURE_LABELS = {
    "temperature_c": "Sıcaklık",
    "humidity_pct": "Nem",
    "hour_sin": "Günün saati (sin)",
    "hour_cos": "Günün saati (cos)",
    "month_sin": "Mevsim (sin)",
    "month_cos": "Mevsim (cos)",
    "wind_kmh": "Rüzgâr",
}


def add_features(df: pd.DataFrame) -> pd.DataFrame:
    """Saat ve ay döngüseldir (23 ile 0 komşudur), bu yüzden sinüs/kosinüs ile kodlanır."""
    df = df.copy()
    df["hour_sin"] = np.sin(2 * np.pi * df["hour"] / 24)
    df["hour_cos"] = np.cos(2 * np.pi * df["hour"] / 24)
    df["month_sin"] = np.sin(2 * np.pi * (df["month"] - 1) / 12)
    df["month_cos"] = np.cos(2 * np.pi * (df["month"] - 1) / 12)
    df["target"] = (df["ffwi"] >= config.HIGH_RISK_THRESHOLD).astype(int)
    return df


def _scores(y_true, y_pred, y_prob=None) -> dict:
    out = {
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 3),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 3),
        "f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 3),
    }
    if y_prob is not None and len(set(y_true)) > 1:
        out["auc"] = round(float(roc_auc_score(y_true, y_prob)), 3)
    return out


def _fit(train: pd.DataFrame, features: list[str]):
    scaler = StandardScaler().fit(train[features])
    clf = LogisticRegression(class_weight="balanced", max_iter=1000)
    clf.fit(scaler.transform(train[features]), train["target"])
    # Karar eşiğini eğitim verisinde F1'i en yüksek yapan değere ayarla
    prob = clf.predict_proba(scaler.transform(train[features]))[:, 1]
    grid = np.linspace(0.2, 0.9, 71)
    best = max(grid, key=lambda t: f1_score(train["target"], prob >= t, zero_division=0))
    return scaler, clf, float(best)


def train(con) -> dict | None:
    """Modeli eğitir. Henüz yeterli geçmiş veri yoksa (ilk günler) None döner; hat durmaz."""
    df = con.execute("SELECT * FROM core.hourly_risk WHERE NOT is_forecast").df()
    df = add_features(df)
    split = pd.Timestamp(config.TEST_FROM)
    tr, te = df[df["ts"] < split], df[df["ts"] >= split]
    if tr["target"].nunique() < 2 or te["target"].nunique() < 2:
        print("  (model atlandı: eğitim ve test için henüz yeterli geçmiş veri yok)")
        return None

    scaler, clf, threshold = _fit(tr, BASE_FEATURES)
    prob = clf.predict_proba(scaler.transform(te[BASE_FEATURES]))[:, 1]
    metrics = _scores(te["target"], prob >= threshold, prob)

    rule = maket_weather_rule(te["temperature_c"].to_numpy(float), te["humidity_pct"].to_numpy(float))
    baseline = _scores(te["target"], rule)

    wind_feats = BASE_FEATURES + ["wind_kmh"]
    w_scaler, w_clf, w_thr = _fit(tr, wind_feats)
    w_prob = w_clf.predict_proba(w_scaler.transform(te[wind_feats]))[:, 1]
    with_wind = _scores(te["target"], w_prob >= w_thr, w_prob)

    # Standartlaştırılmış katsayının büyüklüğü = özelliğin etkisi
    importance = sorted(
        ({"feature": FEATURE_LABELS[f], "weight": round(float(c), 3)}
         for f, c in zip(BASE_FEATURES, clf.coef_[0])),
        key=lambda d: -abs(d["weight"]),
    )
    return {
        "question": "Maketin ölçebildiği sıcaklık ve nem, saat ve mevsimle birlikte yüksek yangın hava riskini ne kadar tahmin eder?",
        "target": f"FFWI ≥ {config.HIGH_RISK_THRESHOLD}",
        "features": BASE_FEATURES,
        "mean": [round(float(v), 6) for v in scaler.mean_],
        "scale": [round(float(v), 6) for v in scaler.scale_],
        "coef": [round(float(v), 6) for v in clf.coef_[0]],
        "intercept": round(float(clf.intercept_[0]), 6),
        "threshold": round(threshold, 3),
        "train_period": [str(tr["ts"].min().date()), str(tr["ts"].max().date())],
        "test_period": [str(te["ts"].min().date()), str(te["ts"].max().date())],
        "test_rows": int(len(te)),
        "base_rate": round(float(te["target"].mean()), 4),
        "metrics": metrics,
        "baseline_rule": {"name": "Sıcaklık > 40 °C ya da risk skoru > 50", **baseline},
        "with_wind": with_wind,
        "importance": importance,
    }


def predict_proba(model: dict, temperature_c: float, humidity_pct: float, hour: int, month: int) -> float:
    """Sitedeki JavaScript'in yaptığının aynısı: katsayılarla olasılık hesabı."""
    x = {
        "temperature_c": temperature_c,
        "humidity_pct": humidity_pct,
        "hour_sin": np.sin(2 * np.pi * hour / 24),
        "hour_cos": np.cos(2 * np.pi * hour / 24),
        "month_sin": np.sin(2 * np.pi * (month - 1) / 12),
        "month_cos": np.cos(2 * np.pi * (month - 1) / 12),
    }
    z = model["intercept"] + sum(
        c * (x[f] - m) / s for f, c, m, s in zip(model["features"], model["coef"], model["mean"], model["scale"])
    )
    return float(1 / (1 + np.exp(-z)))
