"""
Veri hattını baştan sona çalıştırır.

    python -m pipeline.run              # indir + işle (GitHub Actions bunu her gün çalıştırır)
    python -m pipeline.run --offline    # internete çıkmadan, diskteki ham veriyle işle

Adımlar:  1 toplama → 2 doğrulama → 3 yükleme → 4 dönüştürme → 5 model → 6 dışa aktarma
"""
from __future__ import annotations

import argparse
import time

from . import export, ingest, load, model, transform, validate


def main() -> None:
    parser = argparse.ArgumentParser(description="K.U.L.E. yangın riski veri hattı")
    parser.add_argument("--offline", action="store_true", help="indirme yapma, diskteki ham veriyi kullan")
    args = parser.parse_args()
    t0 = time.time()

    print("1 · Toplama")
    if args.offline:
        print("  (atlandı: --offline)")
    else:
        new = ingest.fetch_archive()
        print(f"  {len(new)} ay indirildi")
        ingest.fetch_forecast()

    print("2 · Doğrulama")
    raw = validate.read_all_raw()
    clean, quarantine = validate.validate(raw)
    quality = validate.quality_report(raw, clean, quarantine)
    print(f"  {quality['rows_clean']:,} temiz · {quality['rows_quarantined']:,} karantina")

    print("3 · Yükleme")
    con = load.load(clean, quarantine)

    print("4 · Dönüştürme")
    transform.transform(con)

    print("5 · Model")
    m = model.train(con)
    if m:
        print(f"  AUC {m['metrics'].get('auc')} · F1 {m['metrics']['f1']} (maket kuralı F1 {m['baseline_rule']['f1']})")

    print("6 · Dışa aktarma")
    export.export(export.build_summary(con, m, quality))
    con.close()
    print(f"Bitti ({time.time() - t0:.1f} sn)")


if __name__ == "__main__":
    main()
