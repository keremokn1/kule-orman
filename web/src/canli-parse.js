// Canlı sayfa: maketin (SilvaGuard / K.U.L.E.) verisini okur ve seviyeyi belirler.
// Üç kaynak aynı biçime çevrilir: ThingsBoard telemetrisi, USB'den gelen seri satır, deneme verisi.
// Tarayıcıdan bağımsız saf fonksiyonlar (node --test ile test edilir).

// Maketteki kodun (kule_esp32.ino) karar kuralları:
//   YANGIN       alev sensörlerinden biri < 2500 (ham)
//   YUKSEK_RISK  duman > 1200 (ham, 0–4095) ya da sıcaklık > 40 °C ya da risk skoru > 50
//   GUVENLI      diğer durumlar
export const THRESHOLDS = { smokeYellow: 1200, tempYellow: 40, riskYellow: 50, flameRaw: 2500 };
export const LEVELS = ['green', 'yellow', 'red'];
const STATUS_LEVEL = { GUVENLI: 'green', YUKSEK_RISK: 'yellow', YANGIN: 'red' };

const pick = (o, keys) => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  return undefined;
};
const num = (v) => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const bool = (v) => (v === undefined ? null : v === true || v === 1 || v === '1' || v === 'true');

export function levelOf(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return LEVELS[v] ?? null;
  const s = String(v).trim();
  if (STATUS_LEVEL[s.toUpperCase()]) return STATUS_LEVEL[s.toUpperCase()];
  const l = s.toLocaleLowerCase('tr');
  if (['0', 'g', 'green', 'yesil', 'yeşil', 'normal'].includes(l)) return 'green';
  if (['1', 'y', 'yellow', 'sari', 'sarı', 'dikkat'].includes(l)) return 'yellow';
  if (['2', 'r', 'red', 'kirmizi', 'kırmızı', 'alarm'].includes(l)) return 'red';
  return null;
}

// Düz bir anahtar-değer nesnesini (ThingsBoard ya da JSON satırı) okumaya çevirir.
export function fromObject(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const dhtOk = bool(pick(o, ['dht_ok']));
  const smoke1 = num(pick(o, ['smoke1'])), smoke2 = num(pick(o, ['smoke2']));
  const flameL = num(pick(o, ['flame_left'])), flameR = num(pick(o, ['flame_right']));
  const zones = [smoke1, smoke2].filter((v) => v !== null);
  const flameRaw = [flameL, flameR].filter((v) => v !== null);
  let flame = bool(pick(o, ['flame_detected', 'flame', 'alev', 'fire']));
  if (flame === null && flameRaw.length) flame = Math.min(...flameRaw) < THRESHOLDS.flameRaw;
  const r = {
    temperature: dhtOk === false ? null : num(pick(o, ['temperature_c', 'temperature', 'temp', 't', 'sicaklik'])),
    humidity: dhtOk === false ? null : num(pick(o, ['humidity_pct', 'humidity', 'hum', 'h', 'nem'])),
    smoke: zones.length ? Math.max(...zones) : num(pick(o, ['smoke_ppm', 'smoke', 'duman', 'mq2', 'gas'])),
    flame,
    deviceLevel: levelOf(pick(o, ['status', 'level', 'seviye'])),
    smoke1, smoke2, flameL, flameR,
    sector: pick(o, ['fire_sector']) ?? null,
    risk: num(pick(o, ['risk_score'])),
    dhtOk,
    sirenActive: bool(pick(o, ['siren_active'])),
  };
  if (r.temperature === null && r.humidity === null && r.smoke === null && r.flame === null && !r.deviceLevel) return null;
  return r;
}

// Maketin seri monitöre her 2 sn'de yazdığı özet satırı:
// [IP: 192.168.1.5 | TB:OK] Durum: GUVENLI | Duman1:754 Duman2:937 | Alev(Sol/Sag): 4095/4095 | DHT:OK (25.0C, 48.3%) | Risk:27
const SUMMARY = /Durum:\s*(\w+).*?Duman1:\s*(\d+)\s+Duman2:\s*(\d+).*?Alev\(Sol\/Sag\):\s*(\d+)\/(\d+).*?DHT:\s*(\w+)\s*\(\s*(-?[\d.]+)C,\s*(-?[\d.]+)%\).*?Risk:\s*(\d+)/;

export function parseLine(line) {
  if (typeof line !== 'string' || line.length > 2000) return null;
  const m = SUMMARY.exec(line);
  if (m) {
    const dhtOk = m[6] === 'OK';
    return fromObject({
      status: m[1], smoke1: m[2], smoke2: m[3], flame_left: m[4], flame_right: m[5],
      dht_ok: dhtOk, temperature: m[7], humidity: m[8], risk_score: m[9],
    });
  }
  const a = line.indexOf('{'), b = line.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let o;
  try { o = JSON.parse(line.slice(a, b + 1)); } catch { return null; }
  // Maketin yerel web sunucusunun /api/data biçimi: smoke.zone1, flame.left ...
  if (o && typeof o.smoke === 'object' && o.smoke) { o.smoke1 = o.smoke.zone1; o.smoke2 = o.smoke.zone2; delete o.smoke; }
  if (o && typeof o.flame === 'object' && o.flame) { o.flame_left = o.flame.left; o.flame_right = o.flame.right; delete o.flame; }
  return fromObject(o);
}

// ThingsBoard WebSocket / REST cevabı: { anahtar: [[ts, "değer"], ...] } ya da [{ts, value}]
export function fromTelemetry(data, prev = {}) {
  const flat = { ...prev };
  for (const [k, arr] of Object.entries(data || {})) {
    const first = Array.isArray(arr) ? arr[0] : null;
    if (!first) continue;
    const v = Array.isArray(first) ? first[1] : first.value;
    const ts = Array.isArray(first) ? first[0] : first.ts;
    flat[k] = v;
    flat.__ts = Math.max(flat.__ts || 0, Number(ts) || 0);
  }
  return flat;
}

// Seviye ve nedeni. Cihaz seviye gönderdiyse o esas alınır (LED'lerle aynı olsun),
// neden maketin kurallarından açıklanır.
export function assess(r, th = THRESHOLDS) {
  const reasons = [];
  let computed = 'green';
  const up = (lvl) => { if (LEVELS.indexOf(lvl) > LEVELS.indexOf(computed)) computed = lvl; };
  if (r.flame) { up('red'); reasons.push(r.sector && r.sector !== 'YOK' ? `Alev algılandı (${r.sector === 'SAG' ? 'SAĞ' : r.sector} sektör)` : 'Alev algılandı'); }
  if (r.smoke !== null && r.smoke > th.smokeYellow) { up('yellow'); reasons.push(`Duman ${Math.round(r.smoke)} > ${th.smokeYellow}`); }
  if (r.temperature !== null && r.temperature > th.tempYellow) { up('yellow'); reasons.push(`Sıcaklık ${r.temperature.toFixed(1)} °C > ${th.tempYellow}`); }
  if (r.risk !== null && r.risk !== undefined && r.risk > th.riskYellow && !r.flame) { up('yellow'); reasons.push(`Risk skoru ${r.risk} > ${th.riskYellow}`); }
  return { level: r.deviceLevel || computed, computed, fromDevice: !!r.deviceLevel, reasons };
}

// Gelen metin parçalarını satırlara böler (seri port veriyi rastgele parçalarla verir).
export function lineSplitter(onLine) {
  let buf = '';
  return (chunk) => {
    buf += chunk;
    if (buf.length > 20000) buf = buf.slice(-2000);
    let i;
    while ((i = buf.search(/\r?\n/)) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(buf[i] === '\r' ? i + 2 : i + 1);
      if (line.trim()) onLine(line.trim());
    }
  };
}
