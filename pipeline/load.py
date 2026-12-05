"""
ADIM 3 · YÜKLEME (load)

Temiz ve karantina tablolarını DuckDB veri ambarına yükler.

DuckDB, tek bir dosyada çalışan bir SQL veritabanıdır (SQLite gibi, ama analiz için).
Sunucu kurmak gerekmez; aynı SQL'i ileride PostgreSQL veya BigQuery'ye taşıyabilirsin.

Ambar her çalıştırmada SIFIRDAN kurulur. Ham veri diskte durduğu için bu ucuzdur
ve en güvenli idempotency yöntemidir: aynı ham veri → her zaman aynı ambar.
"""
from __future__ import annotations

import duckdb
import pandas as pd

from . import config


def load(clean: pd.DataFrame, quarantine: pd.DataFrame, path=None) -> duckdb.DuckDBPyConnection:
    path = path or config.WAREHOUSE_FILE
    if path != ":memory:" and path.exists():
        path.unlink()  # sıfırdan kur
    con = duckdb.connect(str(path))
    con.execute("CREATE SCHEMA staging; CREATE SCHEMA quality; CREATE SCHEMA core; CREATE SCHEMA mart;")
    con.register("clean_df", clean)
    con.register("quarantine_df", quarantine)
    con.execute("""
        CREATE TABLE staging.hourly_weather AS
        SELECT CAST(ts AS TIMESTAMP) AS ts, temperature_c, humidity_pct, wind_kmh,
               precipitation_mm, source, partition
        FROM clean_df
    """)
    con.execute("CREATE TABLE quality.quarantine AS SELECT * FROM quarantine_df")
    con.unregister("clean_df")
    con.unregister("quarantine_df")
    return con
