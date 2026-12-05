-- ADIM 4d · Örüntüler: hangi ay, günün hangi saati daha riskli?
-- Yalnızca gerçekleşmiş (tahmin olmayan) saatler kullanılır.
CREATE OR REPLACE TABLE mart.month_hour AS
SELECT month, hour,
       round(avg(ffwi), 1)                                  AS ffwi_mean,
       round(avg(CASE WHEN ffwi >= {{high}} THEN 1 ELSE 0 END), 3) AS high_share
FROM core.hourly_risk
WHERE NOT is_forecast
GROUP BY 1, 2
ORDER BY 1, 2;

CREATE OR REPLACE TABLE mart.monthly AS
SELECT month,
       round(avg(ffwi), 1)                                  AS ffwi_mean,
       round(avg(CASE WHEN ffwi >= {{high}} THEN 1 ELSE 0 END), 3) AS high_share,
       round(avg(temperature_c), 1)                         AS temp_mean,
       round(avg(humidity_pct), 0)                          AS humidity_mean
FROM core.hourly_risk
WHERE NOT is_forecast
GROUP BY 1
ORDER BY 1;

CREATE OR REPLACE TABLE mart.yearly AS
SELECT extract(year FROM ts)::INT AS year,
       count(*) FILTER (WHERE ffwi >= {{high}}) AS high_hours,
       round(max(ffwi), 1) AS ffwi_max
FROM core.hourly_risk
WHERE NOT is_forecast
GROUP BY 1
ORDER BY 1;
