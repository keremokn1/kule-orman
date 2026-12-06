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

## Results

As of 6 December 2026. The model is retrained on every run; current numbers are on the site's "Gerçek veri" (real data) section and in `web/public/data/summary.json`.

Test period: 1 Jan 2025 – 6 Dec 2026 (16,911 hours the model never saw). Only **1.8%** of these hours are high-risk.

| Method | Inputs | AUC | Precision | Recall | F1 |
|---|---|---:|---:|---:|---:|
| Diorama's fixed rule | temperature ≥ 35 °C or humidity < 25% | – | 0.20 | 0.45 | 0.28 |
| **Model (logistic regression)** | temperature, humidity, hour, season | **0.95** | **0.23** | **0.58** | **0.33** |
| Check: add wind too (label leakage) | + wind | 1.00 | 0.92 | 1.00 | 0.96 |

How to read it:
- With the same sensors, the model beats the diorama's rule by **20% on F1** (0.28 → 0.33) and catches more of the high-risk hours (recall 0.45 → 0.58).
- Precision looks low because the positive class is rare (1.8%). An AUC of 0.95 means the model ranks risky and safe hours well.
- **The "add wind too" row is a leakage check, not a result.** The target label (FFWI ≥ 30) is itself computed from temperature, humidity and wind, so a model that sees all three simply re-learns the formula (AUC 1.00). It is kept on purpose to make that visible.
- For the same reason the main model predicts a **fire-weather index, not fires**: it measures how much of the index the diorama's two sensors can recover. The next step is to replace the label with real fire detections (NASA FIRMS).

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
python -m pytest -q               # 18 tests, synthetic data, no internet needed
python -m pipeline.run            # download and process
python -m pipeline.run --offline  # process the raw data already on disk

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
firmware/        ESP32 reference code
media/           demo GIF
```

## Limitations

- The data comes from Open-Meteo's reanalysis (ERA5-based) and forecast models, not from a weather station; it represents the area at roughly 10 km resolution.
- FFWI ignores precipitation and long-term drought, so it can overstate risk right after rain.
- The model is trained on a label derived from FFWI ("high fire-weather hour"), not on real fire records. Adding real fire detections (e.g. NASA FIRMS) is a natural next step.
- The simulator on the site is not connected to the hardware; it shows how the diorama behaves.

## License

MIT
