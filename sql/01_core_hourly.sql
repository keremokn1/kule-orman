-- ADIM 4a · Tek bir saatlik zaman serisi
-- Arşiv (ölçülmüş/yeniden analiz) verisi esastır. Arşivde henüz olmayan son günler
-- ve gelecek 7 gün tahmin servisinden tamamlanır. Her saat yalnızca bir kez yer alır.
CREATE OR REPLACE TABLE core.hourly AS
SELECT ts, temperature_c, humidity_pct, wind_kmh, precipitation_mm, 'archive' AS source
FROM staging.hourly_weather
WHERE source = 'archive'
UNION ALL
SELECT f.ts, f.temperature_c, f.humidity_pct, f.wind_kmh, f.precipitation_mm, 'forecast' AS source
FROM staging.hourly_weather f
WHERE f.source = 'forecast'
  AND f.ts > (SELECT coalesce(max(ts), TIMESTAMP '1900-01-01') FROM staging.hourly_weather WHERE source = 'archive');
