"""
Fosberg Yangın Hava İndeksi'nin Python hâli.

Asıl hesap SQL'de (sql/02_core_hourly_risk.sql) yapılır. Bu dosya iki iş için var:
  - testlerde SQL sonucunu bağımsız bir uygulamayla karşılaştırmak,
  - indeksin nasıl çalıştığını okunaklı biçimde göstermek.
"""
from __future__ import annotations

import math

from . import config


def fosberg_ffwi(temperature_c: float, humidity_pct: float, wind_kmh: float) -> float:
    t_f = temperature_c * 9 / 5 + 32
    u = wind_kmh * 0.621371
    h = humidity_pct
    if h < 10:
        emc = 0.03229 + 0.281073 * h - 0.000578 * h * t_f
    elif h < 50:
        emc = 2.22749 + 0.160107 * h - 0.01478 * t_f
    else:
        emc = 21.0606 + 0.005565 * h * h - 0.00035 * h * t_f - 0.483199 * h
    m = emc / 30
    eta = 1 - 2 * m + 1.5 * m ** 2 - 0.5 * m ** 3
    return max(0.0, min(100.0, eta * math.sqrt(1 + u * u) / 0.3002))


def band(ffwi: float) -> str:
    for lo, hi, name in config.RISK_BANDS:
        if lo <= ffwi < hi:
            return name
    return config.RISK_BANDS[-1][2]
