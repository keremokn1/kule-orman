import json

import pytest

from pipeline import validate


def _write(tmp_path, hourly):
    p = tmp_path / "2024-01.json"
    p.write_text(json.dumps({"meta": {}, "payload": {"hourly": hourly}}), encoding="utf-8")
    return p


def test_non_numeric_values_are_quarantined_not_trusted(tmp_path):
    p = _write(tmp_path, {
        "time": ["2024-01-01T00:00", "2024-01-01T01:00"],
        "temperature_2m": ["<script>alert(1)</script>", 12.0],
        "relative_humidity_2m": [50, 50], "wind_speed_10m": [5, 5], "precipitation": [0, 0],
    })
    clean, quarantine = validate.validate(validate.read_raw_file(p, "archive"))
    assert len(clean) == 1 and len(quarantine) == 1
    assert "eksik değer: temperature_c" in quarantine["reason"].iloc[0]


def test_malformed_file_is_rejected(tmp_path):
    p = _write(tmp_path, {"time": ["2024-01-01T00:00"], "temperature_2m": [1, 2]})
    with pytest.raises(ValueError):
        validate.read_raw_file(p, "archive")
