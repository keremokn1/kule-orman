"""
Testler için SENTETİK ham veri üretir (gerçek veri DEĞİL, sadece kodu sınamak için).

Open-Meteo'nun dosya biçimini taklit eder ve bilerek birkaç bozuk satır ekler:
eksik değer, aralık dışı değer, tekrar eden saat. Böylece doğrulama adımının
bu satırları karantinaya aldığı test edilebilir.
"""
from __future__ import annotations

import json
import math
import random
from datetime import datetime, timedelta
from pathlib import Path


def make_month(year: int, month: int, rng: random.Random) -> dict:
    start = datetime(year, month, 1)
    end = datetime(year + (month == 12), month % 12 + 1, 1)
    times, temp, rh, wind, rain = [], [], [], [], []
    t = start
    while t < end:
        season = -math.cos(2 * math.pi * (t.timetuple().tm_yday - 15) / 365)  # -1 kış, +1 yaz
        day = math.sin(2 * math.pi * (t.hour - 9) / 24)                        # öğleden sonra tepe
        c = 18 + 9 * season + 6 * day + rng.gauss(0, 1.5)
        h = max(8, min(100, 62 - 14 * season - 18 * day + rng.gauss(0, 7)))
        w = max(0, 7 + 6 * max(0, day) + rng.gauss(0, 3) + (25 if rng.random() < 0.01 else 0))
        r = round(max(0, rng.gauss(-2.5 + 2 * (1 - season), 1.5)), 1) if season < 0.3 else 0.0
        times.append(t.strftime("%Y-%m-%dT%H:%M"))
        temp.append(round(c, 1)); rh.append(round(h)); wind.append(round(w, 1)); rain.append(r)
        t += timedelta(hours=1)
    return {"meta": {"source": "SENTETİK TEST VERİSİ"},
            "payload": {"hourly": {"time": times, "temperature_2m": temp, "relative_humidity_2m": rh,
                                   "wind_speed_10m": wind, "precipitation": rain}}}


def write_fixture(raw_dir: Path, first=(2023, 1), last=(2025, 6), seed=7) -> None:
    rng = random.Random(seed)
    raw_dir.mkdir(parents=True, exist_ok=True)
    y, m = first
    while (y, m) <= last:
        doc = make_month(y, m, rng)
        if (y, m) == first:  # bilerek bozuk satırlar
            hr = doc["payload"]["hourly"]
            hr["temperature_2m"][5] = None
            hr["relative_humidity_2m"][6] = 140
            for k in hr:
                hr[k].append(hr[k][10])  # tekrar eden saat
        (raw_dir / f"{y:04d}-{m:02d}.json").write_text(json.dumps(doc), encoding="utf-8")
        y, m = (y + (m == 12), m % 12 + 1)
