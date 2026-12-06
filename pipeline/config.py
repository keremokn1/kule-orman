"""
Ayarlar: veri hattının tüm sabitleri tek yerde.

Bir şeyi değiştirmek istediğinde (bölge, eşik, klasör) önce buraya bak.
Diğer dosyalar bu değerleri buradan okur, kendi içlerinde sabit sayı tutmaz.
"""
from pathlib import Path

# --- Konum -------------------------------------------------------------------
# Manavgat, Antalya: Akdeniz iklimli, kızılçam ormanlarıyla çevrili bir bölge.
LOCATION_NAME = "Manavgat, Antalya"
LATITUDE = 36.79
LONGITUDE = 31.44
TIMEZONE = "Europe/Istanbul"

# --- Hangi veriler çekilecek -------------------------------------------------
# Open-Meteo'nun saatlik değişken adları. Sıcaklık ve nem, maketteki DHT22'nin
# ölçtüğü iki değerle aynı; rüzgâr ve yağış ise gerçek risk indeksi için gerekli.
HOURLY_VARIABLES = [
    "temperature_2m",        # °C
    "relative_humidity_2m",  # %
    "wind_speed_10m",        # km/sa
    "precipitation",         # mm
]

# Geçmiş verinin başlangıcı. İlk çalıştırmada buradan bugüne kadar çekilir (backfill).
BACKFILL_START = "2019-01-01"

# Bir çalıştırmada indirmeye en fazla bu kadar süre harcanır; kalan aylar sonraki çalıştırmaya kalır.
INGEST_BUDGET_SECONDS = 600

# Tek bir API yanıtının alabileceği en büyük boyut. Bir aylık saatlik veri ~100 KB tutar;
# sınırın üstü bozuk ya da kötü niyetli yanıt sayılır ve işlenmez.
MAX_RESPONSE_BYTES = 10 * 1024 * 1024

ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"

# --- Klasörler ---------------------------------------------------------------
ROOT = Path(__file__).resolve().parent.parent
RAW_ARCHIVE_DIR = ROOT / "data" / "raw" / "archive"    # her ay bir JSON: 2024-07.json
RAW_FORECAST_FILE = ROOT / "data" / "raw" / "forecast" / "latest.json"
WAREHOUSE_FILE = ROOT / "data" / "warehouse.duckdb"     # her çalıştırmada baştan kurulur
SQL_DIR = ROOT / "sql"
EXPORT_FILE = ROOT / "web" / "public" / "data" / "summary.json"  # sitenin okuduğu özet

# --- Veri kalitesi kuralları -------------------------------------------------
# Bu aralığın dışındaki değerler fiziksel olarak şüphelidir; satır silinmez,
# gerekçesiyle karantinaya alınır (quarantine).
VALID_RANGES = {
    "temperature_c": (-20.0, 55.0),
    "humidity_pct": (0.0, 100.0),
    "wind_kmh": (0.0, 150.0),
    "precipitation_mm": (0.0, 150.0),
}

# --- Risk sınıfları ----------------------------------------------------------
# Fosberg Yangın Hava İndeksi (FFWI) 0-100 arası bir sayıdır. Aşağıdaki sınırlar
# bu projeye özgü, okunabilirlik için seçilmiş bantlardır (resmî bir sınıflama değil).
RISK_BANDS = [
    (0, 15, "Düşük"),
    (15, 30, "Orta"),
    (30, 50, "Yüksek"),
    (50, 101, "Çok yüksek"),
]
HIGH_RISK_THRESHOLD = 30  # model bu eşiğin üstünü "yüksek risk" saati olarak öğrenir

# Modelin eğitim / test ayrımı: geçmişle eğit, en yeni dönemle test et.
TEST_FROM = "2025-01-01"
