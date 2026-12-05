"""
ADIM 6 · DIŞA AKTARMA (export)

Ambardaki analiz tablolarından sitenin ihtiyaç duyduğu KÜÇÜK bir özet çıkarır:
web/public/data/summary.json. Site ve Bilge sadece bu dosyayı okur;
70.000 satırlık veriyi tarayıcıya taşımaya gerek yoktur.
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from . import config
from .risk import band

MONTHS_TR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz",
             "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"]


def _rows(con, sql: str, params=None) -> list[dict]:
    cur = con.execute(sql, params or [])
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def _day(row: dict) -> dict:
    row = {k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in row.items()}
    row["band"] = band(row["ffwi_max"])
    return row


def build_summary(con, model: dict, quality: dict, now_local: datetime | None = None) -> dict:
    now_local = now_local or datetime.now(ZoneInfo(config.TIMEZONE)).replace(tzinfo=None)
    today = now_local.date()

    span = con.execute("SELECT min(ts), max(ts) FROM core.hourly_risk WHERE NOT is_forecast").fetchone()
    now_row = _rows(con, """
        SELECT ts, ffwi, temperature_c, humidity_pct, wind_kmh FROM core.hourly_risk
        WHERE ts <= ? ORDER BY ts DESC LIMIT 1""", [now_local])
    now = None
    if now_row:
        r = now_row[0]
        now = {"ts": r["ts"].isoformat(), "ffwi": r["ffwi"], "band": band(r["ffwi"]),
               "temperature_c": r["temperature_c"], "humidity_pct": r["humidity_pct"],
               "wind_kmh": r["wind_kmh"]}

    next7 = [_day(r) for r in _rows(con, "SELECT * FROM mart.daily_risk WHERE day >= ? ORDER BY day LIMIT 7", [today])]
    last30 = [_day(r) for r in _rows(con, """
        SELECT * FROM mart.daily_risk WHERE day >= ? AND day < ? ORDER BY day""",
        [today - timedelta(days=30), today])]

    mh = _rows(con, "SELECT * FROM mart.month_hour")
    matrix = [[0.0] * 24 for _ in range(12)]
    for r in mh:
        matrix[r["month"] - 1][r["hour"]] = r["ffwi_mean"]
    monthly = _rows(con, "SELECT * FROM mart.monthly")
    yearly = _rows(con, "SELECT * FROM mart.yearly")

    # Bilge'nin ve sitenin kullandığı hazır bulgular
    hour_mean = [sum(matrix[m][h] for m in range(12)) / 12 for h in range(24)]
    riskiest = max(monthly, key=lambda r: r["high_share"])
    safest = min(monthly, key=lambda r: r["ffwi_mean"])
    summer = [r for r in monthly if r["month"] in (6, 7, 8, 9)]
    winter = [r for r in monthly if r["month"] in (12, 1, 2)]
    record = _rows(con, """
        SELECT day, ffwi_max, temp_max, humidity_min, wind_max FROM mart.daily_risk
        WHERE NOT is_forecast ORDER BY ffwi_max DESC LIMIT 1""")[0]
    insights = {
        "riskiest_month": MONTHS_TR[riskiest["month"] - 1],
        "riskiest_month_high_share": riskiest["high_share"],
        "safest_month": MONTHS_TR[safest["month"] - 1],
        "peak_hour": int(max(range(24), key=lambda h: hour_mean[h])),
        "calmest_hour": int(min(range(24), key=lambda h: hour_mean[h])),
        "summer_high_share": round(sum(r["high_share"] for r in summer) / len(summer), 3) if summer else None,
        "winter_high_share": round(sum(r["high_share"] for r in winter) / len(winter), 3) if winter else None,
        "record_day": {k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in record.items()},
        "high_days_last30": sum(1 for d in last30 if d["ffwi_max"] >= config.HIGH_RISK_THRESHOLD),
    }

    return {
        "generated_at": datetime.now(ZoneInfo(config.TIMEZONE)).isoformat(timespec="minutes"),
        "location": {"name": config.LOCATION_NAME, "lat": config.LATITUDE, "lon": config.LONGITUDE},
        "source": "Open-Meteo (ERA5 tabanlı arşiv + tahmin)",
        "data_range": [span[0].date().isoformat(), span[1].date().isoformat()] if span[0] else None,
        "index": "Fosberg Yangın Hava İndeksi (FFWI, 0-100)",
        "bands": [{"from": lo, "to": hi, "name": n} for lo, hi, n in config.RISK_BANDS],
        "high_threshold": config.HIGH_RISK_THRESHOLD,
        "quality": quality,
        "now": now,
        "next7": next7,
        "last30": last30,
        "month_hour": matrix,
        "monthly": [{**r, "name": MONTHS_TR[r["month"] - 1]} for r in monthly],
        "yearly": yearly,
        "insights": insights,
        "model": model,
    }


def export(summary: dict) -> None:
    config.EXPORT_FILE.parent.mkdir(parents=True, exist_ok=True)
    config.EXPORT_FILE.write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"  ✓ {config.EXPORT_FILE.name} yazıldı")
