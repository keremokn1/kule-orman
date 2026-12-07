// Simülasyon sayfasının saf hesapları (node --test ile test edilir). ÖRNEK SİMÜLASYON / KONSEPT.

// Fosberg Yangın Hava İndeksi: veri hattındaki sql/02_core_hourly_risk.sql ile birebir aynı formül.
export function emc(tempC, rh) {
  const f = (tempC * 9) / 5 + 32, h = rh;
  if (h < 10) return 0.03229 + 0.281073 * h - 0.000578 * h * f;
  if (h < 50) return 2.22749 + 0.160107 * h - 0.01478 * f;
  return 21.0606 + 0.005565 * h * h - 0.00035 * h * f - 0.483199 * h;
}
export function ffwi(tempC, rh, windKmh) {
  const m = emc(tempC, rh) / 30;
  const mph = windKmh * 0.621371;
  const eta = 1 - 2 * m + 1.5 * m * m - 0.5 * m * m * m;
  return Math.min(100, Math.max(0, (eta * Math.sqrt(1 + mph * mph)) / 0.3002));
}

// Maketin kodundaki ThingsBoard telemetri mesajının bir örneği (alanlar ve tipler firmware'den).
export const SAMPLE_MESSAGE = JSON.stringify({
  status: 'GUVENLI', risk_score: 21, temperature: 24.5, humidity: 45.2, dht_ok: true, smoke1: 320, smoke2: 230,
  flame_left: 4095, flame_right: 4095, flame_detected: false, smoke_detected: false, fire_sector: 'YOK',
  siren_muted: false, siren_active: false,
});
// Bu projenin simülasyonunda ölçülen: 6.300.460 satır → 49,3 MB Parquet (ZSTD)
export const PARQUET_BYTES_PER_ROW = 49322055 / 6300460;
export const INTERVALS = [
  { s: 2, label: '2 sn (maketle aynı)' }, { s: 5, label: '5 sn' }, { s: 10, label: '10 sn' }, { s: 60, label: '1 dk' }, { s: 300, label: '5 dk' },
];

export function volume(nodes, intervalS) {
  const msgsDay = nodes * (86400 / intervalS);
  const rawBytesDay = msgsDay * SAMPLE_MESSAGE.length;
  return {
    msgsDay,
    rawGBDay: rawBytesDay / 1e9,
    rawTBYear: (rawBytesDay * 365) / 1e12,
    pqTBYear: (msgsDay * 365 * PARQUET_BYTES_PER_ROW) / 1e12,
    pqBytesPerRow: PARQUET_BYTES_PER_ROW,
  };
}

// Tohumlu rastgele sayı (aynı ayar → aynı sonuç)
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Hücresel yayılma: 0 yanıcı, 1 yanıyor, 2 yandı, 3 yanmaz (kaya, yol, su).
// response: müdahale başladığı dakika (null = müdahale yok).
export function spread({ cols = 96, rows = 60, steps = 120, wind = 20, dir = 45, rh = 25, response = 15, seed = 7 } = {}) {
  const rnd = mulberry32(seed);
  const n = cols * rows;
  const grid = new Uint8Array(n);
  const age = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (rnd() < 0.08) grid[i] = 3;
  const start = Math.floor(rows / 2) * cols + Math.floor(cols / 2);
  grid[start] = 1;
  const hum = Math.min(1.3, Math.max(0.12, 1.45 - rh / 55));
  const rad = ((dir - 90) * Math.PI) / 180;        // 0° = kuzey (yukarı), saat yönünde
  const wx = Math.cos(rad), wy = Math.sin(rad);
  const nb = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) nb.push([dx, dy]);
  const frames = [grid.slice()], burned = [1];
  for (let s = 1; s <= steps; s++) {
    const next = grid.slice();
    const fighting = response !== null && s >= response;
    for (let i = 0; i < n; i++) {
      if (grid[i] !== 1) continue;
      const x = i % cols, y = (i / cols) | 0;
      for (const [dx, dy] of nb) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= cols || yy >= rows) continue;
        const j = yy * cols + xx;
        if (grid[j] !== 0 || next[j] !== 0) continue;
        const len = Math.hypot(dx, dy);
        const align = (dx * wx + dy * wy) / len;
        let p = 0.12 * hum * Math.exp(0.045 * wind * align) / len;
        if (fighting) p *= 0.25;
        if (rnd() < Math.min(0.95, p)) next[j] = 1;
      }
      age[i]++;
      if (age[i] >= 3 || (fighting && rnd() < 0.3)) next[i] = 2;
    }
    grid.set(next);
    frames.push(grid.slice());
    let b = 0;
    for (let i = 0; i < n; i++) if (grid[i] === 1 || grid[i] === 2) b++;
    burned.push(b);
  }
  return { frames, burned };
}
