-- ADIM 4b · Fosberg Yangın Hava İndeksi (FFWI)
-- ABD Orman Servisi'nin kullandığı, saatlik sıcaklık, nem ve rüzgârdan hesaplanan indeks.
-- Kaynak: Fosberg, M.A. (1978), "Weather in wildland fire management: the fire weather index".
--   1) Denge nem içeriği (EMC): ölü yanıcı maddenin havadaki neme göre tutacağı nem (%)
--   2) Nem sönümleme katsayısı (eta): yakıt ne kadar kuruysa 1'e o kadar yakın
--   3) FFWI = eta * sqrt(1 + rüzgâr²) / 0.3002   → 0-100 arasına kırpılır
-- {{now_local}} : çalıştırma anının yerel saati (Python doldurur); sonrası "tahmin" sayılır.
CREATE OR REPLACE TABLE core.hourly_risk AS
WITH units AS (
    SELECT *,
           temperature_c * 9 / 5 + 32 AS temp_f,       -- formül Fahrenheit ister
           wind_kmh * 0.621371        AS wind_mph,     -- ve mil/saat
           humidity_pct               AS h
    FROM core.hourly
),
emc AS (
    SELECT *,
           CASE
               WHEN h < 10 THEN 0.03229 + 0.281073 * h - 0.000578 * h * temp_f
               WHEN h < 50 THEN 2.22749 + 0.160107 * h - 0.01478 * temp_f
               ELSE 21.0606 + 0.005565 * h * h - 0.00035 * h * temp_f - 0.483199 * h
           END / 30.0 AS m
    FROM units
)
SELECT ts, temperature_c, humidity_pct, wind_kmh, precipitation_mm, source,
       round(least(100, greatest(0,
           (1 - 2 * m + 1.5 * m * m - 0.5 * m * m * m) * sqrt(1 + wind_mph * wind_mph) / 0.3002
       )), 2) AS ffwi,
       ts > TIMESTAMP '{{now_local}}' AS is_forecast,
       extract(month FROM ts)::INT AS month,
       extract(hour FROM ts)::INT AS hour
FROM emc;
