"""Maket simülatörü: K.U.L.E. maketi bir yıl boyunca Manavgat'ta sahada dursaydı
sensörleri ne ölçerdi?

BU VERİ SENTETİKTİR (simülasyon). Gerçek olan tek girdi, ortam sıcaklığı/nemi ve
yangın riskini belirleyen saatlik Manavgat hava verisidir (Open-Meteo, core.hourly_risk).
Üstüne fiziksel olarak makul, etiketli olaylar eklenir:

  fire      yangın başlangıcı: yakın bölgedeki MQ-2'de duman yükselir (ADC tavanına
            kadar çıkabilir), sıcaklık biraz artar, nem düşer; alev sensörlerden birinin
            görüş alanına girerse ham değeri 2500'ün altına iner. Riskli saatlerde daha sık
  nuisance  yanlış alarm kaynağı: yemek dumanı, toz, egzoz; tek bölgede kısa duman tümseği
  rh_swing  nem dalgalanması: DHT22'nin nemi dakikalar içinde 5–18 puan oynar (rüzgâr, nefes,
            kapı); gerçek maket kayıtlarında görüldüğü için eklendi. Yangın değildir.
  glare     güneş yansıması: alev sensörü gündüz 1–3 örnek boyunca yanlışlıkla düşük okur
  spike     sensör sıçraması: tek örneklik fiziksel olmayan değer (karantinaya gider)
  dropout   DHT22 okunamadı (NaN) ya da Wi-Fi kopması (satır hiç yok)

Sensör ölçekleri gerçek maketten (ThingsBoard'daki test kayıtları) alındı: MQ-2 ham
değerleri temiz havada ~200–600, alev sensörleri alev yokken 4095. Her satıra maketin
kodundaki (firmware/kule_esp32) karar kuralı uygulanır: status ve risk_score sütunları
"bu ölçümde gerçek maket ne derdi?" sorusunun cevabıdır.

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
    rh_swings_per_day: float = 6.0  # nem dalgalanması (gerçek maketin DHT22'sinde dakikada ±15 puan görüldü)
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
    rh = rh + rng.normal(0, 1.5, n)

    # İki MQ-2 (bölge 1 ve 2), ham ADC 0–4095. Taban değerler gerçek maketin temiz hava
    # kayıtlarına göre (bölge 1 ortanca ~320, bölge 2 ~230): yavaş sürüklenme + gürültü,
    # yüksek nemde biraz düşük okur.
    def baseline(level, spread):
        drift = np.cumsum(rng.normal(0, 0.15, n))
        drift -= np.convolve(drift, np.ones(17281) / 17281, mode="same")  # günlük ortalamaya bağla
        return level + np.clip(drift, -spread, spread) - 1.2 * (rh - 45) + rng.normal(0, 12, n)
    smoke = np.vstack([baseline(320, 90), baseline(230, 60)])      # [bölge, zaman]
    flame_raw = np.full((2, n), 4095.0)                             # [sol/sağ, zaman]; alev yok = 4095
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
        amp, tau = rng.uniform(700, 3600), rng.uniform(45, 200)      # duman genliği (ham), büyüme süresi
        zone = int(rng.integers(0, 2))                               # duman hangi bölgeye daha yakın
        other = rng.uniform(0.25, 0.7)                               # diğer bölgeye ulaşan pay
        d_temp, tau_t = rng.uniform(0, 10), rng.uniform(150, 420)    # maketin DHT22'si ateşten uzakta
        d_rh = rng.uniform(2, 12)
        grow = 1 - np.exp(-k / tau)
        smoke[zone, i0:i1] += amp * grow
        smoke[1 - zone, i0:i1] += amp * other * grow
        temp[i0:i1] += d_temp * (1 - np.exp(-k / tau_t))
        rh[i0:i1] -= d_rh * (1 - np.exp(-k / tau_t))
        sees_flame = rng.random() < 0.8                              # alev sensörün görüş alanında mı?
        t_flame = rng.uniform(60, 360)
        if sees_flame:
            side = int(rng.integers(0, 2))
            a = i0 + int(t_flame / cfg.step_s)
            if a < i1:
                flame_raw[side, a:i1] = rng.uniform(0, 2400, i1 - a)  # alev görülünce ham değer düşer
        # söndürme sonrası sönümlenme (etiket 0: yangın bitti)
        j = np.arange(min(n - i1, int(600 / cfg.step_s))) * cfg.step_s
        if len(j):
            for z in range(2):
                smoke[z, i1:i1 + len(j)] += (smoke[z, i1 - 1] - smoke[z, i1]) * np.exp(-j / 140)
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
        smoke[int(rng.integers(0, 2)), i0:i0 + span] += rng.uniform(150, 1100) * np.sin(np.pi * (k + 1) / (span + 1)) ** 2
        event_id[i0:i0 + span] = add_event("nuisance", i0, i0 + span, source=str(rng.choice(["yemek dumanı", "toz", "egzoz"])))

    for _ in range(rng.poisson(cfg.rh_swings_per_day * cfg.days)):
        span = int(rng.uniform(30, 240) / cfg.step_s)
        i0 = free_start(span)
        if i0 is None:
            continue
        k = np.arange(span)
        shape = np.sin(np.pi * (k + 1) / (span + 1))
        rh[i0:i0 + span] += rng.uniform(5, 18) * rng.choice([-1, 1]) * shape
        temp[i0:i0 + span] += rng.uniform(-0.3, 1.2) * shape        # bazen biraz ısınma da (el, güneş)
        event_id[i0:i0 + span] = add_event("rh_swing", i0, i0 + span)

    for _ in range(rng.poisson(cfg.glare_per_week * cfg.days / 7)):
        day = int(rng.integers(0, cfg.days))
        i0 = int((day * 86400 + rng.uniform(10, 16) * 3600) / cfg.step_s)  # öğlen civarı
        span = int(rng.integers(1, 4))
        if i0 + span < n and label[i0:i0 + span].max() == 0:
            flame_raw[int(rng.integers(0, 2)), i0:i0 + span] = rng.uniform(1200, 2450, span)
            event_id[i0:i0 + span] = add_event("glare", i0, i0 + span)

    # --- Sensör hataları (doğrulamada karantinaya gitmeli) ---
    for _ in range(rng.poisson(cfg.spikes_per_day * cfg.days)):
        i = int(rng.integers(0, n))
        if rng.random() < 0.5:
            smoke[int(rng.integers(0, 2)), i] = 4095.0               # tek örneklik ADC tavanı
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

    smoke = np.round(np.clip(smoke, 0, 4095)).astype(np.int16)
    flame_raw = np.round(flame_raw).astype(np.int16)
    temperature = np.round(temp, 1)
    humidity = np.round(np.clip(rh, 0, 100), 1)
    status, risk = firmware_decision(smoke[0], smoke[1], flame_raw[0], flame_raw[1], temperature, humidity)
    df = pd.DataFrame({
        "ts": ts,
        "temperature_c": temperature,
        "humidity_pct": humidity,
        "smoke1": smoke[0],
        "smoke2": smoke[1],
        "flame_left": flame_raw[0],
        "flame_right": flame_raw[1],
        "status": status,
        "risk_score": risk,
        "fire_active": label,
        "event_id": event_id,
    })[keep].reset_index(drop=True)
    return df, pd.DataFrame(events)


def _arduino_map(x, in_lo, in_hi, out_lo, out_hi):
    """Arduino map(): tam sayı aritmetiği (C'deki gibi sıfıra doğru keser)."""
    return np.trunc((x - in_lo) * (out_hi - out_lo) / (in_hi - in_lo)) + out_lo


def firmware_decision(s1, s2, fl, fr, temp, rh):
    """Maketin kodundaki karar (firmware/kule_esp32/kule_esp32.ino, loop()) birebir:
    YANGIN: alev sensörlerinden biri < 2500
    YUKSEK_RISK: duman > 1200 ya da sıcaklık > 40 °C ya da risk skoru > 50
    risk = duman·0,4 + kuruluk·0,3 + sıcaklık·0,3 (her biri 0–100), alev varsa 95."""
    dht_ok = ~(np.isnan(temp) | np.isnan(rh))
    t = np.nan_to_num(temp).astype(np.int32)                     # C'deki (int) dönüşümü
    h = np.nan_to_num(rh).astype(np.int32)
    smoke_score = _arduino_map(np.clip(np.maximum(s1, s2), 300, 3500), 300, 3500, 0, 100)
    dry_score = np.where(dht_ok, _arduino_map(np.clip(h, 15, 80), 80, 15, 0, 100), 0)
    temp_score = np.where(dht_ok, _arduino_map(np.clip(t, 20, 50), 20, 50, 0, 100), 0)
    risk = np.trunc(smoke_score * 0.4 + dry_score * 0.3 + temp_score * 0.3)
    flame = (fl < 2500) | (fr < 2500)
    risk = np.where(flame, 95, risk).astype(np.int16)
    high = (s1 > 1200) | (s2 > 1200) | (dht_ok & (np.nan_to_num(temp) > 40.0)) | (risk > 50)
    status = np.where(flame, "YANGIN", np.where(high, "YUKSEK_RISK", "GUVENLI"))
    return status, risk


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
