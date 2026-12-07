// ThingsBoard geçmişini satırlara ve test oturumlarına çevirir (saf fonksiyonlar, node --test ile test edilir).

const NUM_KEYS = ['temperature', 'humidity', 'smoke1', 'smoke2', 'flame_left', 'flame_right', 'risk_score'];
const num = (v) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

// {anahtar: [{ts, value}]} → zamana göre sıralı satırlar
export function toRows(data) {
  const byTs = new Map();
  for (const [key, arr] of Object.entries(data || {})) {
    if (!Array.isArray(arr)) continue;
    for (const p of arr) {
      const ts = Array.isArray(p) ? p[0] : p?.ts;
      const value = Array.isArray(p) ? p[1] : p?.value;
      if (!Number.isFinite(ts)) continue;
      if (!byTs.has(ts)) byTs.set(ts, { ts });
      byTs.get(ts)[key] = value;
    }
  }
  return [...byTs.values()].sort((a, b) => a.ts - b.ts).map(normalize);
}

export function normalize(o) {
  const r = { ts: o.ts ?? o.__ts };
  for (const k of NUM_KEYS) r[k] = num(o[k]);
  if (o.dht_ok === false || o.dht_ok === 'false') { r.temperature = null; r.humidity = null; }
  r.status = typeof o.status === 'string' ? o.status : null;
  return r;
}

// Aralarında `gapMs`'ten uzun boşluk olan ölçümler ayrı oturum sayılır (maket kapatılıp açılmış).
export function splitSessions(rows, gapMs = 5 * 60 * 1000) {
  const out = [];
  let cur = null;
  for (const r of rows) {
    if (!cur || r.ts - cur.end > gapMs) { cur = { start: r.ts, end: r.ts, rows: [] }; out.push(cur); }
    cur.rows.push(r); cur.end = r.ts;
  }
  return out.map((s) => ({ ...s, ...describe(s.rows) }));
}

export function describe(rows) {
  const counts = { GUVENLI: 0, YUKSEK_RISK: 0, YANGIN: 0 };
  let maxSmoke = null, minFlame = null, maxTemp = null, minHum = null;
  for (const r of rows) {
    if (r.status in counts) counts[r.status]++;
    const s = Math.max(r.smoke1 ?? -1, r.smoke2 ?? -1);
    if (s >= 0) maxSmoke = Math.max(maxSmoke ?? 0, s);
    const f = Math.min(r.flame_left ?? Infinity, r.flame_right ?? Infinity);
    if (Number.isFinite(f)) minFlame = Math.min(minFlame ?? Infinity, f);
    if (r.temperature !== null) maxTemp = Math.max(maxTemp ?? -Infinity, r.temperature);
    if (r.humidity !== null) minHum = Math.min(minHum ?? Infinity, r.humidity);
  }
  return { n: rows.length, counts, maxSmoke, minFlame, maxTemp, minHum };
}

// Hover için: ts'e en yakın satırın indeksi (ikili arama)
export function nearestIndex(rows, ts) {
  let lo = 0, hi = rows.length - 1;
  if (hi < 0) return -1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].ts < ts) lo = mid; else hi = mid;
  }
  return Math.abs(rows[lo].ts - ts) <= Math.abs(rows[hi].ts - ts) ? lo : hi;
}

export function toCSV(rows) {
  const head = ['zaman_utc', 'durum', 'sicaklik_c', 'nem_yuzde', 'duman_bolge1', 'duman_bolge2', 'alev_sol', 'alev_sag', 'risk_skoru'];
  const lines = rows.map((r) => [new Date(r.ts).toISOString(), r.status ?? '', r.temperature ?? '', r.humidity ?? '',
    r.smoke1 ?? '', r.smoke2 ?? '', r.flame_left ?? '', r.flame_right ?? '', r.risk_score ?? ''].join(','));
  return [head.join(','), ...lines].join('\n');
}
