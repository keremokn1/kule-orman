-- Maket simülasyonu: doğrulama + özellik çıkarımı (SENTETİK VERİ)
-- Girdi: {{sim_glob}} (aylık Parquet). Çıktı: quality.sim_quarantine, core.sim_features
-- Sensör ölçekleri gerçek maketle aynı: MQ-2 ve alev sensörleri ham ADC (0–4095).

CREATE SCHEMA IF NOT EXISTS quality;
CREATE SCHEMA IF NOT EXISTS core;

CREATE OR REPLACE TABLE staging.sim_raw AS
SELECT ts, temperature_c, humidity_pct, smoke1, smoke2, flame_left, flame_right,
       status, risk_score, fire_active, event_id
FROM read_parquet('{{sim_glob}}', hive_partitioning = true);

-- Sıçrama: bir bölgenin tek örnekte ADC tavanına (4095) fırlayıp hemen geri inmesi.
-- Gerçek yangında duman da tavana çıkabilir; o yüzden tavanın kendisi değil,
-- komşuları tavandan çok uzak olan TEK örnek hatalı sayılır.
CREATE OR REPLACE TABLE staging.sim_checked AS
SELECT *,
       (smoke1 >= 4095 AND coalesce(lag(smoke1) OVER o, 0) < 2000 AND coalesce(lead(smoke1) OVER o, 0) < 2000)
    OR (smoke2 >= 4095 AND coalesce(lag(smoke2) OVER o, 0) < 2000 AND coalesce(lead(smoke2) OVER o, 0) < 2000) AS spike
FROM staging.sim_raw
WINDOW o AS (ORDER BY ts);

-- Karantina: fiziksel olmayan ya da eksik okumalar silinmez, nedeniyle ayrılır
CREATE OR REPLACE TABLE quality.sim_quarantine AS
SELECT * EXCLUDE (spike),
       CASE
         WHEN temperature_c IS NULL OR humidity_pct IS NULL THEN 'DHT22 okunamadı'
         WHEN spike THEN 'MQ-2 tek örneklik sıçrama (ADC tavanı)'
         WHEN temperature_c NOT BETWEEN -20 AND 60 THEN 'sıcaklık aralık dışı'
       END AS reason
FROM staging.sim_checked
WHERE temperature_c IS NULL OR humidity_pct IS NULL OR spike
   OR temperature_c NOT BETWEEN -20 AND 60;

-- Özellikler: dumanın kendi tabanına (son 30 dk'nın en düşüğü) göre yüksekliği + son 30 sn / 2 dk içindeki değişim.
-- Duman önce 15 sn'lik ortalamayla yumuşatılır (MQ-2 gürültüsü tek ölçümde ±30 oynar).
-- Tabana göre ölçmek önemli: her MQ-2'nin temiz havadaki değeri farklıdır (maket ~200–600).
-- Zaman aralığı (RANGE) kullanıldığı için Wi-Fi kopmalarında da doğru çalışır.
CREATE OR REPLACE TABLE core.sim_features AS
WITH clean AS (
  SELECT *, greatest(smoke1, smoke2) AS smoke,
         (flame_left < 2500 OR flame_right < 2500)::INTEGER AS flame
  FROM staging.sim_checked
  WHERE temperature_c IS NOT NULL AND humidity_pct IS NOT NULL
    AND NOT spike AND temperature_c BETWEEN -20 AND 60
)
, smooth AS (
  SELECT *, avg(smoke) OVER (ORDER BY ts RANGE BETWEEN INTERVAL 15 SECONDS PRECEDING AND CURRENT ROW) AS smoke_s
  FROM clean
)
, feats AS (
SELECT
  ts, fire_active, event_id, status, smoke, temperature_c, humidity_pct, flame,
  smoke_s - min(smoke_s) OVER w1800 AS smoke_rel,
  -- yalnızca artışlar (düşen duman "yangın" demek değildir; model ters yönde öğrenmesin)
  greatest(smoke_s - first_value(smoke_s) OVER w30, 0)  AS smoke_up30,
  greatest(smoke_s - first_value(smoke_s) OVER w120, 0) AS smoke_up120,
  greatest(temperature_c - first_value(temperature_c) OVER w120, 0) AS temp_up120,
  greatest(first_value(humidity_pct) OVER w120 - humidity_pct, 0) AS rh_drop120,
  avg(flame) OVER w20 AS flame_20s
FROM smooth
WINDOW
  w20  AS (ORDER BY ts RANGE BETWEEN INTERVAL 20 SECONDS PRECEDING AND CURRENT ROW),
  w30  AS (ORDER BY ts RANGE BETWEEN INTERVAL 30 SECONDS PRECEDING AND CURRENT ROW),
  w120 AS (ORDER BY ts RANGE BETWEEN INTERVAL 120 SECONDS PRECEDING AND CURRENT ROW),
  w1800 AS (ORDER BY ts RANGE BETWEEN INTERVAL 1800 SECONDS PRECEDING AND CURRENT ROW)
)
SELECT *,
  -- kalıcılık: son 60 sn boyunca duman tabanın en az ne kadar üstündeydi? (kısa tümsekleri eler)
  min(smoke_rel) OVER (ORDER BY ts RANGE BETWEEN INTERVAL 60 SECONDS PRECEDING AND CURRENT ROW) AS smoke_rel_60
FROM feats;
