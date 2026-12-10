# K.U.L.E. · Forest-Fire Early Warning & Data Pipeline

**English** · [Türkçe](README.tr.md)

An ESP32-based forest-fire early-warning diorama, plus an end-to-end data project that takes the same idea to **real data**.

- **Diorama:** an ESP32 circuit that reads a DHT22 (temperature, humidity), an MQ-2 (smoke) and an IR flame sensor every 2 seconds and raises a green / yellow / red alarm.
- **Data pipeline:** collects hourly weather for Manavgat (Antalya, Türkiye) automatically, validates it, computes a fire-weather index in SQL and retrains a machine-learning model.
- **Website:** a scroll-driven journey through the diorama that shows live data and model results, with "Bilge", a rule-based assistant that answers questions about them.

**Live site → [keremokn1.github.io/kule-orman](https://keremokn1.github.io/kule-orman/)** · School project, Sakarya University, December 2026

<p align="center">
  <a href="https://keremokn1.github.io/kule-orman/"><img src="media/demo.gif" alt="Scrolling through the site moves the camera through the diorama: forest entrance, sensor field, river, the ESP32 in the cave, simulator and tests" width="560"></a>
</p>

## Hardware

<p>
  <img src="hardware/foto/maket-kablolama.jpg" alt="The ESP32 and sensor wiring under the diorama" height="400">
  <img src="hardware/foto/kablo-etiketleri.jpg" alt="Labels on the wires: flame, smoke, humidity, green, blue" height="400">
</p>

Wiring diagram, bill of materials with cost, test log and calibration notes (in Turkish): **[hardware/README.md](hardware/README.md)**.

- **ESP32** · **DHT22** (temperature, humidity) · **2 × MQ-2** (smoke in zones 1 and 2, raw ADC 0–4095) · **2 × infrared flame sensors** (left, right; raw value below 2500 = flame) · green, blue, red LEDs · buzzer (siren).
- Sensors are read every 0.5 s and the decision is made on the diorama itself: **FIRE** (flame), **HIGH RISK** (smoke > 1200, temperature > 40 °C or risk score > 50), **SAFE**. Code: `firmware/kule_esp32/kule_esp32.ino` (Wi-Fi password and device token live in `secrets.h`, never committed).
- Readings go to **ThingsBoard** over **MQTT** every 2 s. The site reads ThingsBoard with public **read-only** access: the live page (`/canli/`) shows the latest values and **real history charts**, downloadable as CSV. The site never sends commands to the diorama.
- The site keeps three kinds of content apart: **real sensor data** (live page, test log), **real weather data** (the pipeline, Open-Meteo) and **example simulation / concept** (the `/simulasyon/` page and the cub model). Each is labelled on the page.

## Results

As of 7 December 2026. The model is retrained on every run; current numbers are on the site's "Gerçek veri" (real data) section and in `web/public/data/summary.json`.

Test period: 1 Jan 2025 – 7 Dec 2026 (16,942 hours the model never saw). Only **1.8%** of these hours are high-risk.

| Method | Inputs | AUC | Precision | Recall | F1 |
|---|---|---:|---:|---:|---:|
| Diorama's rule (weather part) | temperature > 40 °C or risk score > 50 | – | 0.32 | 0.03 | 0.06 |
| **Model (logistic regression)** | temperature, humidity, hour, season | **0.95** | **0.23** | **0.58** | **0.33** |
| Check: add wind too (label leakage) | + wind | 1.00 | 0.92 | 1.00 | 0.96 |

How to read it:
- The diorama's rule is built to **detect** a fire (flame, smoke), not to flag fire weather, so it marks only 3% of the high-risk hours. With the same two sensors (temperature, humidity) plus hour and season, the model catches 58%. It is a "how risky is the weather today" indicator to sit next to the diorama's alarm, not a replacement for it.
- Precision looks low because the positive class is rare (1.8%). An AUC of 0.95 means the model ranks risky and safe hours well.
- **The "add wind too" row is a leakage check, not a result.** The target label (FFWI ≥ 30) is itself computed from temperature, humidity and wind, so a model that sees all three simply re-learns the formula (AUC 1.00). It is kept on purpose to make that visible.
- For the same reason the main model predicts a **fire-weather index, not fires**: it measures how much of the index the diorama's two sensors can recover. The next step is to replace the label with real fire detections (NASA FIRMS).

## Example simulation / concept: synthetic sensor data and the "cub" model

> **The data in this section is not a real measurement.** It is labelled "ÖRNEK SİMÜLASYON / KONSEPT" (example simulation / concept) everywhere on the site. Real measurements live in ThingsBoard and are charted on the live page (`/canli/`).

The diorama's real records are a few test sessions (4 sessions, 1,463 readings). To try big-data methods, a full year of the diorama standing in Manavgat is **simulated**:

- **Real inputs:** hourly temperature, humidity and fire weather index from the pipeline above; sensor scales from the real diorama (MQ-2 raw value ~200–600 in clean air, flame sensor 4095 with no flame).
- **Simulated (every 5 s, 6,300,460 rows, monthly Parquet):** 220 fire starts, 705 nuisance sources (cooking smoke, dust, exhaust), 2,206 humidity swings, sun glare, sensor spikes, DHT22 errors and Wi-Fi gaps. The diorama's own decision rule is applied to every row (`status`, `risk_score`). Same seed → same data (`pipeline/simulate.py`).
- **Same engineering as the real pipeline:** bad readings are quarantined with a reason (3,966 rows), features are computed in SQL with time-based window functions (`sql/sim/01_features.sql`).
- **The cub model** (`pipeline/yavru.py`): logistic regression on smoke height above its own baseline and how long it stays there, how fast smoke rises, temperature rise, humidity drop and flame. **It does not raise the alarm; the diorama does** (its flame sensors are read every 0.5 s). The cub comments on the pattern it sees on the live page.

On the last 91 simulated days it never saw, it noticed 45 of 45 simulated fires and said "fire" 0 times when there was none. These numbers only measure the simulation's own assumptions; there is **no** speed comparison with the diorama.

**Exam on real data:** the live page button runs the cub over every real ThingsBoard record in the browser and compares it with the diorama's own decision. As of 7 December: the diorama saw a flame 24 times and said FIRE; these short flame tests had no lasting smoke or warming, so the cub called none of them a fire start, and it raised no false "fire" while the diorama said SAFE. The first version raised false alarms on real humidity swings; humidity swings like the real diorama's were added to the simulation and the model was retrained. That is how the real data exposed a gap in the simulation.

## Architecture

```mermaid
flowchart LR
    A[Open-Meteo API<br/>hourly weather] -->|1 · Ingest| B[(data/raw<br/>monthly raw JSON)]
    B -->|2 · Validate| C{Rules}
    C -->|clean| D[(DuckDB<br/>staging)]
    C -->|bad| Q[(quality.quarantine<br/>with reason)]
    D -->|4 · SQL| E[(core.hourly_risk<br/>Fosberg FFWI)]
    E --> F[(mart.daily_risk<br/>mart.month_hour)]
    E -->|5 · Model| M[Logistic regression]
    F & M -->|6 · Export| S[summary.json]
    S --> W[Site + Bilge]
    G[GitHub Actions<br/>4 times a day] -.runs.-> A
```

| Step | File | What it does |
|---|---|---|
| 1 · Ingest | `pipeline/ingest.py` | Pulls data from Open-Meteo month by month and writes it **unchanged** to `data/raw/`. Retries with back-off on rate limits, server errors and dropped connections; caps response size; resumes where it left off. |
| 2 · Validate | `pipeline/validate.py` | Finds missing values, physically impossible values and duplicate timestamps. Bad rows are never silently dropped: they are **quarantined with a reason**. |
| 3 · Load | `pipeline/load.py` | Loads clean and quarantine tables into a DuckDB warehouse that is rebuilt from raw data on every run, so the pipeline is **idempotent**. |
| 4 · Transform | `sql/*.sql` | Hourly series → Fosberg Fire Weather Index → daily summary → month × hour patterns. Business logic lives in SQL. |
| 5 · Model | `pipeline/model.py` | Logistic regression that predicts high-risk hours from what the DHT22 can measure (temperature, humidity) plus hour and season. Time-based split, compared against a baseline. |
| 6 · Export | `pipeline/export.py` | A small summary the site reads: `web/public/data/summary.json`. |

## Engineering decisions

- **Raw data is immutable**, everything downstream can be rebuilt from it.
- **Quarantine instead of drop:** data quality is measured and visible (rows checked, rows quarantined, reasons). On the real data the quarantine is currently empty because Open-Meteo's ERA5 data arrives clean; the rules (missing, out-of-range, duplicate timestamp) are verified with synthetic bad data in `tests/test_validate.py`.
- **Idempotent runs:** re-running produces the same warehouse; partial downloads resume on the next run.
- **Time-based evaluation** (train 2019–2024, test 2025→) instead of a random split, so the model is tested on the future, and **always against a baseline**.
- **One formula, two implementations:** FFWI is written in SQL and independently in Python; tests check they agree.
- **Least privilege CI:** the job that runs third-party packages is read-only and gets no token; only a small job that installs nothing can write to the repo, and it validates every incoming file first. Dependencies are pinned with hashes. See `SECURITY.md`.

## How risk is computed

The **Fosberg Fire Weather Index (FFWI)**, used by the US Forest Service, is a 0–100 index computed from hourly temperature, relative humidity and wind (Fosberg, 1978). It first finds the equilibrium moisture content of dead fuel, then combines how much that moisture dampens burning with wind speed. Risk bands (Low < 15 ≤ Moderate < 30 ≤ High < 50 ≤ Very high) were chosen for readability in this project and are not an official classification.

## Running it

```bash
# Data pipeline (Python 3.13)
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt   # every package pinned with hashes (generated from requirements.in)
python -m pytest -q               # 22 tests, synthetic data, no internet needed
python -m pipeline.run            # download and process
python -m pipeline.run --offline  # process the raw data already on disk
python -m pipeline.simulate      # synthetic diorama sensors, 1 year (needs the warehouse)
python -m pipeline.yavru         # train and evaluate the cub model → web/public/data/yavru.json

# Website (Node 20+)
cd web
npm ci
npm run dev                       # http://localhost:5173
```

## Automation

`.github/workflows/pipeline.yml` runs four times a day (and on every push): tests, the pipeline, saving new data to the repo, and deploying the site to GitHub Pages. CodeQL scans the code and Dependabot proposes updates weekly.

## Folders

```
pipeline/        Python steps of the pipeline (1–6)
sql/             transformations: core and analysis tables
tests/           pytest tests + synthetic test-data generator
data/raw/        raw data (monthly JSON, kept in the repo)
web/             website (Vite): diorama journey, simulator, data section, Bilge
firmware/        the diorama's real ESP32 code (secrets in secrets.h)
hardware/        wiring diagram, bill of materials, test log, photos
media/           demo GIF
```

## Limitations

- The data comes from Open-Meteo's reanalysis (ERA5-based) and forecast models, not from a weather station; it represents the area at roughly 10 km resolution.
- FFWI ignores precipitation and long-term drought, so it can overstate risk right after rain.
- The model is trained on a label derived from FFWI ("high fire-weather hour"), not on real fire records. Adding real fire detections (e.g. NASA FIRMS) is a natural next step.
- The simulator on the site is not connected to the hardware; it shows how the diorama behaves.

## License

MIT
