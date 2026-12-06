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


def _get_json(url: str, params: dict, attempts: int = 4) -> dict:
    """İsteği yapar; limit (429) veya sunucu hatasında bekleyip tekrar dener."""
    for i in range(attempts):
        try:
            # (bağlanma, okuma) zaman aşımı: servis yavaşsa sonsuza kadar beklemeyiz
            resp = requests.get(url, params=params, timeout=(10, 60), stream=True)
        except requests.RequestException as exc:  # zaman aşımı, bağlantı kopması vb.
            wait = 10 * (i + 1)
            print(f"  ! ağ hatası ({type(exc).__name__}), {wait} sn sonra tekrar denenecek")
            time.sleep(wait)
            continue
        if resp.status_code == 200:
            try:
                body = _read_limited(resp, config.MAX_RESPONSE_BYTES)
            except requests.RequestException as exc:  # gövde okunurken bağlantı koptu
                wait = 10 * (i + 1)
                print(f"  ! okuma sırasında ağ hatası ({type(exc).__name__}), {wait} sn sonra tekrar denenecek")
                time.sleep(wait)
                continue
            finally:
                resp.close()
            return json.loads(body)  # bozuk JSON: ValueError, çağıran bu yanıtı atlar
        resp.close()
        if resp.status_code in (429, 500, 502, 503, 504):
            wait = 10 * (i + 1)
            print(f"  ! {resp.status_code}, {wait} sn sonra tekrar denenecek")
            time.sleep(wait)
            continue
        resp.raise_for_status()
    raise SourceUnavailable(f"{url} {attempts} denemede de yanıt vermedi")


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


class ResponseTooLarge(ValueError):
    """Yanıt beklenenden çok büyük: belleği ve diski korumak için reddedilir."""


def _read_limited(resp, limit: int) -> bytes:
    """Yanıtı parça parça okur; sınırı aşarsa okumayı keser."""
    declared = resp.headers.get("Content-Length")
    if declared and declared.isdigit() and int(declared) > limit:
        raise ResponseTooLarge(f"yanıt {int(declared):,} bayt, sınır {limit:,}")
    body = bytearray()
    for chunk in resp.iter_content(chunk_size=64 * 1024):
        body.extend(chunk)
        if len(body) > limit:
            raise ResponseTooLarge(f"yanıt {limit:,} bayt sınırını aştı")
    return bytes(body)


class SourceUnavailable(RuntimeError):
    """Kaynak (Open-Meteo) şu an yanıt vermiyor veya limit dolu."""


def fetch_archive(today: date | None = None, refresh_recent: int = 2) -> list[str]:
    """Eksik ayları ve son `refresh_recent` ayı indirir. İndirilen ayları döndürür.

    Sıra: önce en yeni aylar (site güncel kalsın), sonra eksik geçmiş aylar yeniden eskiye.
    Servis limiti dolarsa o çalıştırmada durur ama ÇÖKMEZ: indirilenler kalır, eksikler
    bir sonraki çalıştırmada tamamlanır (artımlı geçmiş doldurma / incremental backfill).
    """
    today = today or date.today()
    end = today - timedelta(days=ARCHIVE_LAG_DAYS)
    start = date.fromisoformat(config.BACKFILL_START)
    parts = month_partitions(start, end)
    recent = {p[0] for p in parts[-refresh_recent:]}
    fetched = []
    started = time.monotonic()
    for key, first, last in reversed(parts):
        if time.monotonic() - started > config.INGEST_BUDGET_SECONDS:
            print(f"  ! {config.INGEST_BUDGET_SECONDS} sn süre sınırı doldu. Kalan aylar sonraki çalıştırmada indirilecek.")
            break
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
        try:
            payload = _get_json(config.ARCHIVE_URL, params)
        except SourceUnavailable as exc:
            print(f"  ! {exc}. Kalan aylar bir sonraki çalıştırmada indirilecek.")
            break
        except ValueError as exc:  # çok büyük ya da JSON olmayan yanıt: bu ayı atla, kaydetme
            print(f"  ! {key} geçersiz yanıt ({exc}), atlandı.")
            continue
        _write_atomic(path, _envelope(config.ARCHIVE_URL, params, payload))
        fetched.append(key)
        time.sleep(2)  # servise nazik ol
    return fetched


def fetch_forecast() -> bool:
    """Son 7 günü ve önümüzdeki 7 günü tek dosyada indirir (her çalıştırmada yenilenir).

    Başarısız olursa önceki tahmin dosyası olduğu gibi kalır; hat durmaz.
    """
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
    try:
        payload = _get_json(config.FORECAST_URL, params)
    except SourceUnavailable as exc:
        print(f"  ! {exc}. Önceki tahmin dosyası kullanılacak.")
        return False
    except ValueError as exc:  # çok büyük ya da JSON olmayan yanıt
        print(f"  ! tahmin yanıtı geçersiz ({exc}). Önceki tahmin dosyası kullanılacak.")
        return False
    _write_atomic(config.RAW_FORECAST_FILE, _envelope(config.FORECAST_URL, params, payload))
    return True
