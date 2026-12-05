"""
ADIM 2 · DOĞRULAMA (validate)

Ham JSON dosyalarını tabloya çevirir ve her satırı kurallara göre kontrol eder.
Kuralı bozan satır SİLİNMEZ: "karantina" tablosuna, nedenini yazarak taşınır.
Böylece "bu veri neden eksik?" sorusunun cevabı her zaman bellidir.

Kurallar:
  1. Eksik değer      → sensör/servis o saat veri vermemiş
  2. Aralık dışı      → fiziksel olarak imkânsız ya da çok şüpheli değer
  3. Tekrar eden saat → aynı zaman damgası iki kez gelmiş
"""
from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from . import config

# Open-Meteo adı → bizim sütun adımız (birimi adında taşıyan, okunaklı adlar)
RENAME = {
    "time": "ts",
    "temperature_2m": "temperature_c",
    "relative_humidity_2m": "humidity_pct",
    "wind_speed_10m": "wind_kmh",
    "precipitation": "precipitation_mm",
}
MEASURES = ["temperature_c", "humidity_pct", "wind_kmh", "precipitation_mm"]


def read_raw_file(path: Path, source: str) -> pd.DataFrame:
    """Bir ham dosyayı (envelope içindeki payload.hourly) tabloya çevirir.

    Dış kaynaktan gelen veriye güvenmeyiz: beklenen alanlar yoksa ya da dizilerin
    uzunlukları tutmuyorsa dosya reddedilir; sayı olması gereken her değer sayıya
    zorlanır (sayı değilse eksik değer sayılıp karantinaya düşer).
    """
    doc = json.loads(path.read_text(encoding="utf-8"))
    hourly = doc.get("payload", {}).get("hourly")
    expected = {"time", *config.HOURLY_VARIABLES}
    if not isinstance(hourly, dict) or not expected <= hourly.keys():
        raise ValueError(f"{path.name}: beklenen alanlar yok ({sorted(expected)})")
    lengths = {len(hourly[k]) for k in expected}
    if len(lengths) != 1:
        raise ValueError(f"{path.name}: alan uzunlukları tutmuyor {lengths}")
    df = pd.DataFrame({k: hourly[k] for k in expected}).rename(columns=RENAME)
    for col in MEASURES:
        df[col] = pd.to_numeric(df[col], errors="coerce")
    df["ts"] = pd.to_datetime(df["ts"], errors="coerce", format="%Y-%m-%dT%H:%M")
    df = df[df["ts"].notna()]
    df["source"] = source
    df["partition"] = path.stem
    return df[["ts", *MEASURES, "source", "partition"]]


def read_all_raw() -> pd.DataFrame:
    frames = [read_raw_file(p, "archive") for p in sorted(config.RAW_ARCHIVE_DIR.glob("*.json"))]
    if config.RAW_FORECAST_FILE.exists():
        frames.append(read_raw_file(config.RAW_FORECAST_FILE, "forecast"))
    if not frames:
        raise FileNotFoundError("Ham veri yok. Önce toplama adımını çalıştır.")
    return pd.concat(frames, ignore_index=True)


def validate(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Temiz satırları ve (neden sütunuyla) karantina satırlarını ayrı döndürür."""
    df = df.copy()
    df["ts"] = pd.to_datetime(df["ts"])
    reasons = pd.Series("", index=df.index)

    # Kural 1: eksik değer
    for col in MEASURES:
        bad = df[col].isna()
        reasons[bad] += f"eksik değer: {col}; "

    # Kural 2: aralık dışı
    for col, (lo, hi) in config.VALID_RANGES.items():
        bad = df[col].notna() & ~df[col].between(lo, hi)
        reasons[bad] += df.loc[bad, col].map(lambda v, c=col: f"aralık dışı: {c}={v}; ")

    # Kural 3: aynı kaynakta tekrar eden zaman damgası (ilki kalır, diğerleri karantinaya)
    dup = df.duplicated(subset=["source", "ts"], keep="first")
    reasons[dup] += "tekrar eden zaman damgası; "

    df["reason"] = reasons.str.rstrip("; ")
    quarantine = df[df["reason"] != ""].reset_index(drop=True)
    clean = df[df["reason"] == ""].drop(columns="reason").reset_index(drop=True)
    return clean, quarantine


def quality_report(raw: pd.DataFrame, clean: pd.DataFrame, quarantine: pd.DataFrame) -> dict:
    """Siteye ve loglara yazılacak kısa veri kalitesi özeti."""
    top = (
        quarantine["reason"].str.split("; ").explode().str.split(":").str[0]
        .value_counts().head(5).to_dict()
        if len(quarantine) else {}
    )
    return {
        "rows_total": int(len(raw)),
        "rows_clean": int(len(clean)),
        "rows_quarantined": int(len(quarantine)),
        "clean_ratio": round(len(clean) / max(1, len(raw)), 4),
        "top_reasons": {k.strip(): int(v) for k, v in top.items()},
    }
