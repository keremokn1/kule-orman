-- ADIM 4c · Günlük özet: grafiklerin ve "bugün/yarın" kartlarının kaynağı
CREATE OR REPLACE TABLE mart.daily_risk AS
SELECT CAST(ts AS DATE)                         AS day,
       round(max(ffwi), 1)                      AS ffwi_max,
       round(avg(ffwi), 1)                      AS ffwi_mean,
       count(*) FILTER (WHERE ffwi >= {{high}}) AS high_hours,
       round(max(temperature_c), 1)             AS temp_max,
       round(min(humidity_pct), 0)              AS humidity_min,
       round(max(wind_kmh), 0)                  AS wind_max,
       round(sum(precipitation_mm), 1)          AS precipitation_sum,
       bool_or(is_forecast)                     AS is_forecast,
       arg_max(hour, ffwi)                      AS peak_hour
FROM core.hourly_risk
GROUP BY 1
ORDER BY 1;
