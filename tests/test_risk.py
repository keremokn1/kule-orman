import duckdb
import pandas as pd

from pipeline import config, transform
from pipeline.risk import band, fosberg_ffwi


def test_dry_windy_is_riskier_than_humid_calm():
    assert fosberg_ffwi(38, 12, 40) > fosberg_ffwi(20, 85, 5)


def test_index_stays_in_0_100():
    for t, h, w in [(-10, 100, 0), (50, 1, 150), (25, 50, 20)]:
        assert 0 <= fosberg_ffwi(t, h, w) <= 100


def test_bands():
    assert band(5) == "Düşük" and band(20) == "Orta" and band(40) == "Yüksek" and band(80) == "Çok yüksek"


def test_sql_matches_python():
    """SQL'deki formül ile Python'daki bağımsız uygulama aynı sonucu vermeli."""
    rows = pd.DataFrame({
        "ts": pd.to_datetime(["2024-07-01 14:00", "2024-01-01 03:00", "2024-08-10 15:00"]),
        "temperature_c": [36.0, 6.0, 31.0], "humidity_pct": [18.0, 90.0, 45.0],
        "wind_kmh": [30.0, 3.0, 12.0], "precipitation_mm": [0.0, 1.2, 0.0],
    })
    con = duckdb.connect()
    con.execute("CREATE SCHEMA core")
    con.register("r", rows)
    con.execute("CREATE TABLE core.hourly AS SELECT *, 'archive' AS source FROM r")
    sql = (config.SQL_DIR / "02_core_hourly_risk.sql").read_text(encoding="utf-8")
    con.execute(transform.render(sql, pd.Timestamp("2030-01-01").to_pydatetime()))
    got = con.execute("SELECT ffwi FROM core.hourly_risk ORDER BY ts").fetchall()
    expected = sorted(zip(rows["ts"], rows.apply(lambda r: fosberg_ffwi(r.temperature_c, r.humidity_pct, r.wind_kmh), axis=1)))
    for (g,), (_, e) in zip(got, expected):
        assert abs(g - e) < 0.01
