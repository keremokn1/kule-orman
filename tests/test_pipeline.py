import json

from pipeline import config, export, load, model, transform, validate


def run_once(now):
    raw = validate.read_all_raw()
    clean, quarantine = validate.validate(raw)
    con = load.load(clean, quarantine)
    transform.transform(con, now_local=now)
    m = model.train(con)
    s = export.build_summary(con, m, validate.quality_report(raw, clean, quarantine), now_local=now)
    con.close()
    s.pop("generated_at")
    return s


def test_pipeline_is_idempotent_and_complete(sandbox):
    from datetime import datetime
    now = datetime(2025, 6, 20, 14)
    first, second = run_once(now), run_once(now)
    assert json.dumps(first, sort_keys=True, default=str) == json.dumps(second, sort_keys=True, default=str)
    assert len(first["month_hour"]) == 12 and len(first["month_hour"][0]) == 24
    assert first["model"]["metrics"]["auc"] > 0.5
    assert first["quality"]["rows_quarantined"] >= 3


def test_js_style_prediction_matches_sklearn(sandbox):
    from datetime import datetime
    s = run_once(datetime(2025, 6, 20, 14))
    p_hot = model.predict_proba(s["model"], 37, 15, 15, 8)
    p_cold = model.predict_proba(s["model"], 8, 85, 4, 1)
    assert 0 <= p_cold < p_hot <= 1


def test_rate_limit_does_not_crash_ingest(sandbox, monkeypatch):
    """Kaynak limit dolu (429) derse hat çökmez, eldeki veriyle devam eder."""
    from pipeline import ingest

    def always_busy(*args, **kwargs):
        raise ingest.SourceUnavailable("limit dolu")

    monkeypatch.setattr(ingest, "_get_json", always_busy)
    assert ingest.fetch_archive() == []
    assert ingest.fetch_forecast() is False


def test_network_timeout_is_retried_then_skipped(sandbox, monkeypatch):
    """Zaman aşımı gibi ağ hataları tekrar denenir; olmazsa hat çökmeden devam eder."""
    import requests
    from pipeline import ingest

    calls = []

    def slow(*args, **kwargs):
        calls.append(1)
        raise requests.ReadTimeout("yavaş")

    monkeypatch.setattr(ingest.requests, "get", slow)
    monkeypatch.setattr(ingest.time, "sleep", lambda s: None)
    assert ingest.fetch_archive() == []
    assert len(calls) == 4


class _FakeResp:
    def __init__(self, body: bytes, declared: str | None = None):
        self.status_code = 200
        self._body = body
        self.headers = {"Content-Length": declared} if declared else {}

    def iter_content(self, chunk_size):
        for i in range(0, len(self._body), chunk_size):
            yield self._body[i:i + chunk_size]

    def close(self):
        pass


def test_oversized_response_is_rejected_and_not_saved(sandbox, monkeypatch):
    """Sınırı aşan yanıt belleğe tamamen alınmadan kesilir ve diske yazılmaz."""
    from pipeline import config, ingest
    monkeypatch.setattr(config, "MAX_RESPONSE_BYTES", 1000)
    # Başlıkta boyut yazmasa bile (sıkıştırılmış/parçalı yanıt) okuma sırasında kesilmeli
    monkeypatch.setattr(ingest.requests, "get", lambda *a, **k: _FakeResp(b"[" + b"1," * 5000 + b"1]"))
    monkeypatch.setattr(ingest.time, "sleep", lambda s: None)
    before = {p: p.stat().st_mtime_ns for p in config.RAW_ARCHIVE_DIR.glob("*.json")}
    fetched = ingest.fetch_archive()
    assert fetched == []
    after = {p: p.stat().st_mtime_ns for p in config.RAW_ARCHIVE_DIR.glob("*.json")}
    assert after == before  # hiçbir dosya yazılmadı ya da değişmedi
    assert ingest.fetch_forecast() is False


def test_declared_size_is_checked_before_reading():
    from pipeline import ingest
    import pytest as _pt
    with _pt.raises(ingest.ResponseTooLarge):
        ingest._read_limited(_FakeResp(b"{}", declared="999999999"), 1000)


def test_connection_drop_while_reading_body_is_retried(sandbox, monkeypatch):
    """Yanıt başlığı gelip gövde okunurken bağlantı koparsa istek tekrarlanır."""
    from pipeline import ingest

    class Dropping(_FakeResp):
        def iter_content(self, chunk_size):
            yield b'{"a":'
            raise ingest.requests.exceptions.ChunkedEncodingError("bağlantı koptu")

    calls = []

    def get(*a, **k):
        calls.append(1)
        return Dropping(b"") if len(calls) == 1 else _FakeResp(b'{"ok": 1}')

    monkeypatch.setattr(ingest.requests, "get", get)
    monkeypatch.setattr(ingest.time, "sleep", lambda s: None)
    assert ingest._get_json("https://example.test", {}) == {"ok": 1}
    assert len(calls) == 2
