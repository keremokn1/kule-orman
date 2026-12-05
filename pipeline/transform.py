"""
ADIM 4 · DÖNÜŞTÜRME (transform)

sql/ klasöründeki dosyaları ad sırasıyla çalıştırır:
  01 → tek saatlik seri   02 → saatlik risk indeksi   03 → günlük özet   04 → örüntüler

İş mantığı SQL'de durur, Python sadece "sırayla çalıştır" der. Böylece bir analist
Python bilmeden de hesaplamayı okuyup değiştirebilir.
"""
from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

from . import config


def render(sql: str, now_local: datetime) -> str:
    return (sql.replace("{{now_local}}", now_local.strftime("%Y-%m-%d %H:%M:%S"))
               .replace("{{high}}", str(config.HIGH_RISK_THRESHOLD)))


def transform(con, now_local: datetime | None = None) -> None:
    now_local = now_local or datetime.now(ZoneInfo(config.TIMEZONE)).replace(tzinfo=None)
    for path in sorted(config.SQL_DIR.glob("*.sql")):
        print(f"  ▸ {path.name}")
        con.execute(render(path.read_text(encoding="utf-8"), now_local))
