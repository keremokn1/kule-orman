"""Maket simülatörü: K.U.L.E. maketi bir yıl boyunca Manavgat'ta sahada dursaydı
sensörleri ne ölçerdi?

BU VERİ SENTETİKTİR (simülasyon). Gerçek olan tek girdi, ortam sıcaklığı/nemi ve
yangın riskini belirleyen saatlik Manavgat hava verisidir (Open-Meteo, core.hourly_risk).
Üstüne fiziksel olarak makul, etiketli olaylar eklenir:

  fire      yangın başlangıcı: duman üstel yükselir, sıcaklık artar, nem düşer, alev
            sensörü bir süre sonra görür; riskli (yüksek FFWI) saatlerde daha sık
  nuisance  yanlış alarm kaynağı: yemek dumanı, toz, egzoz; kısa duman tümseği
  glare     güneş yansıması: alev sensörü gündüz 1–3 örnek boyunca yanlışlıkla 1
  spike     sensör sıçraması: tek örneklik fiziksel olmayan değer (karantinaya gider)
  dropout   DHT22 okunamadı (NaN) ya da Wi-Fi kopması (satır hiç yok)

Çıktı: data/sim/maket/ altında aylık bölümlenmiş Parquet + olay kataloğu.
Aynı tohumla (seed) her çalıştırmada birebir aynı veri üretilir.
"""
from __future__ import annotations

import argparse
import shutil
from dataclasses import dataclass
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

from pipeline import config

SIM_DIR = config.ROOT / "data" / "sim" / "maket"
EVENTS_FILE = config.ROOT / "data" / "sim" / "events.parquet"


@dataclass(frozen=True)
class SimConfig:
    days: int = 365
    step_s: int = 5                 # 5 saniyede bir ölçüm
    fires: int = 220                # yılda yangın başlangıcı
    nuisance_per_day: float = 2.0   # yemek dumanı, toz...
    glare_per_week: float = 0.6
    spikes_per_day: float = 4.0
    dht_dropouts_per_day: float = 1.0
    wifi_gaps_per_week: float = 3.0
    seed: int = 42


def hourly_weather(con: duckdb.DuckDBPyConnection, days: int) -> pd.DataFrame:
    """Son `days` günün gerçek (tahmin olmayan) saatlik havası."""
    df = con.sql(
        """
        SELECT ts, temperature_c, humidity_pct::DOUBLE AS humidity_pct, wind_kmh, ffwi
        FROM core.hourly_risk
        WHERE NOT is_forecast AND temperature_c IS NOT NULL AND humidity_pct IS NOT NULL
        ORDER BY ts
        """
    ).df()
    end = df["ts"].max().floor("D")
    df = df[(df["ts"] >= end - pd.Timedelta(days=days)) & (df["ts"] < end)].reset_index(drop=True)
    if len(df) < 24 * 7:
        raise ValueError("Simülasyon için yeterli saatlik hava verisi yok (önce veri hattını çalıştırın).")
    return df


def simulate(weather: pd.DataFrame, cfg: SimConfig = SimConfig()) -> tuple[pd.DataFrame, pd.DataFrame]:
    rng = np.random.default_rng(cfg.seed)
    start = weather["ts"].iloc[0]
    n = int(len(weather) * 3600 / cfg.step_s)
    t = np.arange(n) * cfg.step_s                                   # saniye
    ts = start + pd.to_timedelta(t, unit="s")
    hours = t / 3600.0
    wh = np.arange(len(weather))

    # Ortam: gerçek saatlik değerlerin 5 sn'ye ara değerlemesi + sensör gürültüsü
    temp = np.interp(hours, wh, weather["temperature_c"].to_numpy())
    rh = np.interp(hours, wh, weather["humidity_pct"].to_numpy())
    ffwi_h = weather["ffwi"].to_numpy()
    temp = temp + rng.normal(0, 0.12, n)
    rh = rh + rng.normal(0, 0.7, n)

    # MQ-2 taban değeri: yavaş sürüklenme + gürültü; yüksek nemde biraz düşük okur
    drift = np.cumsum(rng.normal(0, 0.05, n))
    drift -= np.convolve(drift, np.ones(17281) / 17281, mode="same")  # günlük ortalamaya bağla
    smoke = 115 + np.clip(drift, -25, 25) - 0.35 * (rh - 55) + rng.normal(0, 5, n)
    flame = np.zeros(n, dtype=np.int8)
    label = np.zeros(n, dtype=np.int8)          # 1 = yangın aktif (modelin hedefi)
    event_id = np.full(n, -1, dtype=np.int32)

    events = []

    def add_event(kind, i0, i1, **extra):
        events.append({"event_id": len(events), "kind": kind, "start": ts[i0], "end": ts[min(i1, n - 1)], **extra})
        return len(events) - 1

    # --- Yangınlar: yüksek FFWI saatlerinde daha olası ---
    w = np.exp(np.nan_to_num(ffwi_h, nan=0) / 12.0)
    fire_hours = rng.choice(len(weather), size=cfg.fires, replace=False, p=w / w.sum())
    for h in np.sort(fire_hours):
        i0 = int((h * 3600 + rng.uniform(0, 3600)) / cfg.step_s)
        dur = int(rng.uniform(6, 22) * 60 / cfg.step_s)             # müdahaleye kadar 6–22 dk
        i1 = min(n, i0 + dur)
        k = np.arange(i1 - i0) * cfg.step_s
        amp, tau = rng.uniform(900, 2600), rng.uniform(45, 200)      # duman genliği, büyüme süresi
        d_temp, tau_t = rng.uniform(4, 22), rng.uniform(150, 420)
        d_rh = rng.uniform(4, 16)
        smoke[i0:i1] += amp * (1 - np.exp(-k / tau))
        temp[i0:i1] += d_temp * (1 - np.exp(-k / tau_t))
        rh[i0:i1] -= d_rh * (1 - np.exp(-k / tau_t))
        sees_flame = rng.random() < 0.8                              # alev sensörün görüş alanında mı?
        t_flame = rng.uniform(60, 360)
        if sees_flame:
            flame[i0 + int(t_flame / cfg.step_s):i1] = 1
        # söndürme sonrası sönümlenme (etiket 0: yangın bitti)
        j = np.arange(min(n - i1, int(600 / cfg.step_s))) * cfg.step_s
        if len(j):
            smoke[i1:i1 + len(j)] += (smoke[i1 - 1] - smoke[i1]) * np.exp(-j / 140)
            temp[i1:i1 + len(j)] += (temp[i1 - 1] - temp[i1]) * np.exp(-j / 300)
        label[i0:i1] = 1
        eid = add_event("fire", i0, i1, ffwi=float(ffwi_h[h]), smoke_peak=float(amp),
                        flame_seen=bool(sees_flame), flame_after_s=float(t_flame) if sees_flame else None)
        event_id[i0:i1] = eid

    # --- Yanlış alarm kaynakları: kısa duman tümseği, sıcaklık artışı yok ---
    def free_start(span):
        for _ in range(50):
            i0 = int(rng.integers(0, n - span))
            if label[i0:i0 + span].max() == 0 and event_id[i0:i0 + span].max() < 0:
                return i0
        return None

    for _ in range(rng.poisson(cfg.nuisance_per_day * cfg.days)):
        span = int(rng.uniform(30, 240) / cfg.step_s)
        i0 = free_start(span)
        if i0 is None:
            continue
        k = np.arange(span)
        smoke[i0:i0 + span] += rng.uniform(120, 760) * np.sin(np.pi * (k + 1) / (span + 1)) ** 2
        event_id[i0:i0 + span] = add_event("nuisance", i0, i0 + span, source=str(rng.choice(["yemek dumanı", "toz", "egzoz"])))

    for _ in range(rng.poisson(cfg.glare_per_week * cfg.days / 7)):
        day = int(rng.integers(0, cfg.days))
        i0 = int((day * 86400 + rng.uniform(10, 16) * 3600) / cfg.step_s)  # öğlen civarı
        span = int(rng.integers(1, 4))
        if i0 + span < n and label[i0:i0 + span].max() == 0:
            flame[i0:i0 + span] = 1
            event_id[i0:i0 + span] = add_event("glare", i0, i0 + span)

    # --- Sensör hataları (doğrulamada karantinaya gitmeli) ---
    for _ in range(rng.poisson(cfg.spikes_per_day * cfg.days)):
        i = int(rng.integers(0, n))
        if rng.random() < 0.5:
            smoke[i] = 4095.0                                        # ADC tavanı
        else:
            temp[i] = rng.choice([-40.0, 85.0, 125.0])               # DHT22 hata değerleri
        add_event("spike", i, i)

    for _ in range(rng.poisson(cfg.dht_dropouts_per_day * cfg.days)):
        span = int(rng.uniform(10, 60) / cfg.step_s)
        i0 = int(rng.integers(0, n - span))
        temp[i0:i0 + span] = np.nan
        rh[i0:i0 + span] = np.nan
        add_event("dht_dropout", i0, i0 + span)

    keep = np.ones(n, dtype=bool)
    for _ in range(rng.poisson(cfg.wifi_gaps_per_week * cfg.days / 7)):
        span = int(rng.uniform(60, 300) / cfg.step_s)
        i0 = int(rng.integers(0, n - span))
        keep[i0:i0 + span] = False
        add_event("wifi_gap", i0, i0 + span)

    df = pd.DataFrame({
        "ts": ts,
        "temperature_c": np.round(temp, 1),
        "humidity_pct": np.round(np.clip(rh, 0, 100), 1),
        "smoke_ppm": np.round(np.clip(smoke, 0, 4095)),
        "flame": flame,
        "fire_active": label,
        "event_id": event_id,
    })[keep].reset_index(drop=True)
    return df, pd.DataFrame(events)


def write(df: pd.DataFrame, events: pd.DataFrame, con: duckdb.DuckDBPyConnection) -> None:
    """Aylık bölümlenmiş Parquet (DuckDB ile; ek kütüphane gerekmez)."""
    if SIM_DIR.exists():
        shutil.rmtree(SIM_DIR)
    SIM_DIR.parent.mkdir(parents=True, exist_ok=True)
    con.register("sim_df", df)
    con.execute(f"""
        COPY (SELECT *, strftime(ts, '%Y-%m') AS month FROM sim_df)
        TO '{SIM_DIR.as_posix()}' (FORMAT PARQUET, PARTITION_BY (month), COMPRESSION ZSTD)
    """)
    con.register("ev_df", events)
    con.execute(f"COPY ev_df TO '{EVENTS_FILE.as_posix()}' (FORMAT PARQUET)")


def main() -> None:
    ap = argparse.ArgumentParser(description="Maket sensör simülasyonu (sentetik veri)")
    ap.add_argument("--days", type=int, default=SimConfig.days)
    ap.add_argument("--seed", type=int, default=SimConfig.seed)
    a = ap.parse_args()
    cfg = SimConfig(days=a.days, seed=a.seed)
    con = duckdb.connect(str(config.WAREHOUSE_FILE), read_only=True)
    weather = hourly_weather(con, cfg.days)
    con.close()
    df, events = simulate(weather, cfg)
    write(df, events, duckdb.connect())
    print(f"Simülasyon: {len(df):,} satır, {len(events):,} olay "
          f"({(events.kind == 'fire').sum()} yangın) → {SIM_DIR.relative_to(config.ROOT)}")


if __name__ == "__main__":
    main()
