import pytest

from pipeline import config
from tests.fixtures.make_fixture import write_fixture


@pytest.fixture
def sandbox(tmp_path, monkeypatch):
    """Gerçek data/ klasörüne dokunmadan, geçici bir klasörde sentetik veriyle çalış."""
    raw = tmp_path / "raw" / "archive"
    write_fixture(raw)
    monkeypatch.setattr(config, "RAW_ARCHIVE_DIR", raw)
    monkeypatch.setattr(config, "RAW_FORECAST_FILE", tmp_path / "raw" / "forecast" / "yok.json")
    monkeypatch.setattr(config, "WAREHOUSE_FILE", tmp_path / "warehouse.duckdb")
    monkeypatch.setattr(config, "EXPORT_FILE", tmp_path / "summary.json")
    monkeypatch.setattr(config, "TEST_FROM", "2025-01-01")
    return tmp_path
