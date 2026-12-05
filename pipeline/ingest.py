"""
ADIM 1 · TOPLAMA (ingest)

Open-Meteo'dan saatlik hava verisini çekip HİÇ DEĞİŞTİRMEDEN diske yazar.
Bu klasöre "landing zone" (iniş alanı) denir: ham veri olduğu gibi saklanır,
böylece ileride bir hata bulursak her şeyi ham veriden yeniden üretebiliriz.

Veri ay ay bölünür (partition): data/raw/archive/2024-07.json gibi.
  - Geçmiş aylar bir kere indirilir, sonra dokunulmaz.
  - Son iki ay her çalıştırmada yeniden indirilir (arşiv birkaç gün geriden gelir).
Aynı ayı iki kez indirmek aynı dosyayı üretir: adım "idempotent"tir.
"""
from __future__ import annotations

import json
import time
from datetime import date, datetime, timedelta, timezone

import requests

from . import config

# Arşiv verisi genelde ~5 gün geriden gelir; son günleri tahmin servisinden alırız.
ARCHIVE_LAG_DAYS = 6


def month_partitions(start: date, end: date) -> list[tuple[str, date, date]]:
    """[start, end] aralığını aylara böler: [("2024-07", 1 Tem, 31 Tem), ...]"""
    parts = []
    cur = date(start.year, start.month, 1)
    while cur <= end:
        nxt = date(cur.year + (cur.month == 12), cur.month % 12 + 1, 1)
        first, last = max(cur, start), min(nxt - timedelta(days=1), end)
        parts.append((cur.strftime("%Y-%m"), first, last))
        cur = nxt
    return parts


def _get_json(url: str, params: dict, attempts: int = 6) -> dict:
    """İsteği yapar; limit (429) veya sunucu hatasında bekleyip tekrar dener."""
    for i in range(attempts):
        resp = requests.get(url, params=params, timeout=60)
        if resp.status_code == 200:
            return resp.json()
        if resp.status_code in (429, 500, 502, 503, 504):
            wait = 10 * (i + 1)
            print(f"  ! {resp.status_code}, {wait} sn sonra tekrar denenecek")
            time.sleep(wait)
            continue
        resp.raise_for_status()
    raise RuntimeError(f"{url} {attempts} denemede de yanıt vermedi")


def _write_atomic(path, obj) -> None:
    """Önce geçici dosyaya yazar, sonra adını değiştirir: yarım dosya kalmaz."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def _envelope(url: str, params: dict, payload: dict) -> dict:
    """Ham yanıtı, nereden ve ne zaman geldiği bilgisiyle sarar (veri kökeni / lineage)."""
    return {
        "meta": {
            "source": url,
            "params": params,
            "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        },
        "payload": payload,
    }


def fetch_archive(today: date | None = None, refresh_recent: int = 2) -> list[str]:
    """Eksik ayları ve son `refresh_recent` ayı indirir. İndirilen ayları döndürür."""
    today = today or date.today()
    end = today - timedelta(days=ARCHIVE_LAG_DAYS)
    start = date.fromisoformat(config.BACKFILL_START)
    parts = month_partitions(start, end)
    recent = {p[0] for p in parts[-refresh_recent:]}
    fetched = []
    for key, first, last in parts:
        path = config.RAW_ARCHIVE_DIR / f"{key}.json"
        if path.exists() and key not in recent:
            continue  # geçmiş ay zaten var, dokunma
        params = {
            "latitude": config.LATITUDE,
            "longitude": config.LONGITUDE,
            "start_date": first.isoformat(),
            "end_date": last.isoformat(),
            "hourly": ",".join(config.HOURLY_VARIABLES),
            "wind_speed_unit": "kmh",
            "timezone": config.TIMEZONE,
        }
        print(f"  ↓ arşiv {key}")
        payload = _get_json(config.ARCHIVE_URL, params)
        _write_atomic(path, _envelope(config.ARCHIVE_URL, params, payload))
        fetched.append(key)
        time.sleep(1)  # servise nazik ol
    return fetched


def fetch_forecast() -> None:
    """Son 7 günü ve önümüzdeki 7 günü tek dosyada indirir (her çalıştırmada yenilenir)."""
    params = {
        "latitude": config.LATITUDE,
        "longitude": config.LONGITUDE,
        "hourly": ",".join(config.HOURLY_VARIABLES),
        "wind_speed_unit": "kmh",
        "past_days": 7,
        "forecast_days": 7,
        "timezone": config.TIMEZONE,
    }
    print("  ↓ tahmin (geçmiş 7 gün + gelecek 7 gün)")
    payload = _get_json(config.FORECAST_URL, params)
    _write_atomic(config.RAW_FORECAST_FILE, _envelope(config.FORECAST_URL, params, payload))
