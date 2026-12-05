from pipeline import validate


def test_bad_rows_go_to_quarantine_with_reason(sandbox):
    raw = validate.read_all_raw()
    clean, quarantine = validate.validate(raw)
    reasons = " | ".join(quarantine["reason"])
    assert "eksik değer: temperature_c" in reasons
    assert "aralık dışı: humidity_pct=140" in reasons
    assert "tekrar eden zaman damgası" in reasons
    assert len(clean) + len(quarantine) == len(raw)   # hiçbir satır kaybolmaz
    assert clean[["source", "ts"]].duplicated().sum() == 0
