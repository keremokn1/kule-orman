"""Build işinden gelen veri dosyalarını depoya almadan önce tek tek doğrular.

save-data işi depoya yazabildiği için, artifact'ta ne olursa olsun körü körüne commit etmez:
- Yalnızca beklenen yollar kabul edilir (aylık arşiv, tahmin, site özeti).
- Bağlantı (symlink) ya da normal olmayan dosya kabul edilmez.
- Her dosya boyut sınırının altında, geçerli UTF-8 JSON ve beklenen yapıda olmalıdır.
Beklenmeyen tek bir şey bile varsa iş durur ve hiçbir dosya kopyalanmaz.

Yalnızca Python standart kütüphanesini kullanır; hiçbir paket kurulmaz.

Kullanım: python .github/scripts/accept_data.py <artifact_klasörü> <depo_kökü>
"""
from __future__ import annotations

import json
import re
import shutil
import sys
from pathlib import Path

MAX_BYTES = 10 * 1024 * 1024

RAW_SOURCES = {
    "archive": "https://archive-api.open-meteo.com/",
    "forecast": "https://api.open-meteo.com/",
}
ARCHIVE_RE = re.compile(r"^data/raw/archive/(19|20)\d{2}-(0[1-9]|1[0-2])\.json$")
FORECAST_PATH = "data/raw/forecast/latest.json"
SUMMARY_PATH = "web/public/data/summary.json"
PLACEHOLDERS = {"data/raw/archive/.gitkeep", "data/raw/forecast/.gitkeep"}  # boş klasör tutucuları: atlanır
SUMMARY_KEYS = {"generated_at", "location", "source", "data_range", "quality", "now"}


def _check_raw(doc: object, kind: str) -> str | None:
    if not isinstance(doc, dict) or set(doc) != {"meta", "payload"}:
        return "beklenen yapı {meta, payload} değil"
    source = doc["meta"].get("source") if isinstance(doc["meta"], dict) else None
    if not isinstance(source, str) or not source.startswith(RAW_SOURCES[kind]):
        return f"kaynak adresi beklenmiyor: {source!r}"
    hourly = doc["payload"].get("hourly") if isinstance(doc["payload"], dict) else None
    if not isinstance(hourly, dict) or not isinstance(hourly.get("time"), list):
        return "payload.hourly.time listesi yok"
    return None


def _check_summary(doc: object) -> str | None:
    if not isinstance(doc, dict):
        return "JSON nesnesi değil"
    missing = SUMMARY_KEYS - set(doc)
    return f"eksik alanlar: {sorted(missing)}" if missing else None


def validate(incoming: Path) -> tuple[list[str], list[str]]:
    accepted, problems = [], []
    for path in sorted(incoming.rglob("*")):
        rel = path.relative_to(incoming).as_posix()
        if path.is_symlink():
            problems.append(f"{rel}: bağlantı (symlink) kabul edilmez")
            continue
        if path.is_dir():
            continue
        if not path.is_file():
            problems.append(f"{rel}: normal bir dosya değil")
            continue
        if rel in PLACEHOLDERS and path.stat().st_size == 0:
            continue
        if ARCHIVE_RE.match(rel):
            kind = "archive"
        elif rel == FORECAST_PATH:
            kind = "forecast"
        elif rel == SUMMARY_PATH:
            kind = "summary"
        else:
            problems.append(f"{rel}: beklenmeyen dosya")
            continue
        if path.stat().st_size > MAX_BYTES:
            problems.append(f"{rel}: {MAX_BYTES:,} bayt sınırını aşıyor")
            continue
        try:
            doc = json.loads(path.read_bytes().decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as exc:
            problems.append(f"{rel}: geçerli UTF-8 JSON değil ({exc.__class__.__name__})")
            continue
        error = _check_summary(doc) if kind == "summary" else _check_raw(doc, kind)
        if error:
            problems.append(f"{rel}: {error}")
        else:
            accepted.append(rel)
    return accepted, problems


def main(argv: list[str]) -> int:
    incoming, repo = Path(argv[1]), Path(argv[2])
    accepted, problems = validate(incoming)
    if problems:
        print("Veri reddedildi, hiçbir dosya kopyalanmadı:")
        for p in problems:
            print("  ✗", p)
        return 1
    for rel in accepted:
        target = repo / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(incoming / rel, target)
    print(f"{len(accepted)} dosya doğrulandı ve kabul edildi.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
