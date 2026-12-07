-- Maket simülasyonu: doğrulama + özellik çıkarımı (SENTETİK VERİ)
-- Girdi: {{sim_glob}} (aylık Parquet). Çıktı: quality.sim_quarantine, core.sim_features

CREATE SCHEMA IF NOT EXISTS quality;
CREATE SCHEMA IF NOT EXISTS core;

CREATE OR REPLACE TABLE staging.sim_raw AS
SELECT ts, temperature_c, humidity_pct, smoke_ppm, flame, fire_active, event_id
FROM read_parquet('{{sim_glob}}', hive_partitioning = true);

-- Karantina: fiziksel olmayan ya da eksik okumalar silinmez, nedeniyle ayrılır
CREATE OR REPLACE TABLE quality.sim_quarantine AS
SELECT *,
       CASE
         WHEN temperature_c IS NULL OR humidity_pct IS NULL THEN 'DHT22 okunamadı'
         WHEN smoke_ppm >= 4095 THEN 'MQ-2 ADC tavanı (sıçrama)'
         WHEN temperature_c NOT BETWEEN -20 AND 60 THEN 'sıcaklık aralık dışı'
       END AS reason
FROM staging.sim_raw
WHERE temperature_c IS NULL OR humidity_pct IS NULL OR smoke_ppm >= 4095
   OR temperature_c NOT BETWEEN -20 AND 60;

-- Özellikler: ölçümün kendisi + son 30 sn / 2 dk içindeki değişim (pencere fonksiyonları).
-- Zaman aralığı (RANGE) kullanıldığı için Wi-Fi kopmalarında da doğru çalışır.
CREATE OR REPLACE TABLE core.sim_features AS
WITH clean AS (
  SELECT * FROM staging.sim_raw
  WHERE temperature_c IS NOT NULL AND humidity_pct IS NOT NULL
    AND smoke_ppm < 4095 AND temperature_c BETWEEN -20 AND 60
)
SELECT
  ts, fire_active, event_id, smoke_ppm, temperature_c, humidity_pct, flame,
  smoke_ppm - first_value(smoke_ppm) OVER w30  AS smoke_d30,
  smoke_ppm - first_value(smoke_ppm) OVER w120 AS smoke_d120,
  temperature_c - first_value(temperature_c) OVER w120 AS temp_d120,
  humidity_pct - first_value(humidity_pct) OVER w120 AS rh_d120,
  sum(flame) OVER w20 AS flame_20s
FROM clean
WINDOW
  w20  AS (ORDER BY ts RANGE BETWEEN INTERVAL 20 SECONDS PRECEDING AND CURRENT ROW),
  w30  AS (ORDER BY ts RANGE BETWEEN INTERVAL 30 SECONDS PRECEDING AND CURRENT ROW),
  w120 AS (ORDER BY ts RANGE BETWEEN INTERVAL 120 SECONDS PRECEDING AND CURRENT ROW);
