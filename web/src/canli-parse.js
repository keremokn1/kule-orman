// Canlı sayfa: ESP32'nin seri porttan gönderdiği satırları okur ve seviyeyi belirler.
// Tarayıcıdan bağımsız saf fonksiyonlar (node --test ile test edilir).

export const THRESHOLDS = { tempYellow: 35, tempRed: 45, smokeYellow: 300, smokeRed: 800 };
export const LEVELS = ['green', 'yellow', 'red'];

const pick = (o, keys) => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};
const num = (v) => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

function levelOf(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return LEVELS[v] ?? null;
  const s = String(v).trim().toLocaleLowerCase('tr');
  if (['0', 'g', 'green', 'yesil', 'yeşil', 'normal'].includes(s)) return 'green';
  if (['1', 'y', 'yellow', 'sari', 'sarı', 'dikkat'].includes(s)) return 'yellow';
  if (['2', 'r', 'red', 'kirmizi', 'kırmızı', 'alarm'].includes(s)) return 'red';
  return null;
}

// Bir satırı okumaya çevirir. JSON olmayan satırlar (hata ayıklama yazıları) null döner.
export function parseLine(line) {
  if (typeof line !== 'string' || line.length > 2000) return null;
  const a = line.indexOf('{'), b = line.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let o;
  try { o = JSON.parse(line.slice(a, b + 1)); } catch { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const flameRaw = pick(o, ['flame', 'alev', 'ir', 'fire']);
  const r = {
    temperature: num(pick(o, ['temperature_c', 'temperature', 'temp', 't', 'sicaklik'])),
    humidity: num(pick(o, ['humidity_pct', 'humidity', 'hum', 'h', 'nem'])),
    smoke: num(pick(o, ['smoke_ppm', 'smoke', 'duman', 'mq2', 'gas'])),
    flame: flameRaw === undefined ? null : (flameRaw === true || flameRaw === 1 || flameRaw === '1' || flameRaw === 'true'),
    deviceLevel: levelOf(pick(o, ['level', 'seviye'])),
  };
  if (r.temperature === null && r.humidity === null && r.smoke === null && r.flame === null) return null;
  return r;
}

// Seviye ve nedeni. Cihaz seviye gönderdiyse o esas alınır (LED'lerle aynı olsun diye),
// neden yine eşiklerden açıklanır.
export function assess(r, th = THRESHOLDS) {
  const reasons = [];
  let computed = 'green';
  const up = (lvl) => { if (LEVELS.indexOf(lvl) > LEVELS.indexOf(computed)) computed = lvl; };
  if (r.flame) { up('red'); reasons.push('Alev algılandı'); }
  if (r.smoke !== null) {
    if (r.smoke > th.smokeRed) { up('red'); reasons.push(`Duman ${Math.round(r.smoke)} > ${th.smokeRed}`); }
    else if (r.smoke >= th.smokeYellow) { up('yellow'); reasons.push(`Duman ${Math.round(r.smoke)} ≥ ${th.smokeYellow}`); }
  }
  if (r.temperature !== null) {
    if (r.temperature > th.tempRed) { up('red'); reasons.push(`Sıcaklık ${r.temperature.toFixed(1)} °C > ${th.tempRed}`); }
    else if (r.temperature >= th.tempYellow) { up('yellow'); reasons.push(`Sıcaklık ${r.temperature.toFixed(1)} °C ≥ ${th.tempYellow}`); }
  }
  return { level: r.deviceLevel || computed, computed, fromDevice: !!r.deviceLevel, reasons };
}

// Gelen metin parçalarını satırlara böler (seri port veriyi rastgele parçalarla verir).
export function lineSplitter(onLine) {
  let buf = '';
  return (chunk) => {
    buf += chunk;
    if (buf.length > 20000) buf = buf.slice(-2000);  // satır sonu hiç gelmezse belleği koru
    let i;
    while ((i = buf.search(/\r?\n/)) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(buf[i] === '\r' ? i + 2 : i + 1);
      if (line.trim()) onLine(line.trim());
    }
  };
}
