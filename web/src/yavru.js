// Bilge'nin yavrusu: canlı sensör akışından özellik hesaplar, eğitilmiş modeli (yavru.json)
// tarayıcıda çalıştırır ve kısa yorumlar üretir. Saf fonksiyonlar: node --test ile test edilir.
//
// Model SENTETİK maket verisiyle eğitildi (gerçek Manavgat havası + simüle edilmiş olaylar).
// Özellikler simülasyondakiyle aynı tanımlanır: son 30 sn / 2 dk içindeki değişim, zamana göre.

// Özellikler sql/sim/01_features.sql ile birebir aynı tanımlanır (zaman pencereleri saniye cinsinden):
//   smoke     = max(bölge 1, bölge 2), 15 sn ortalamayla yumuşatılmış
//   smoke_rel = duman − son 30 dk'nın en düşük dumanı (her MQ-2'nin kendi temiz hava tabanı farklı)
//   smoke_rel_60 = son 60 sn'deki en düşük smoke_rel (kısa tümsekleri eler)
//   *_up / rh_drop = son 30 sn / 2 dk içindeki ARTIŞ (düşüş sıfır sayılır)
//   flame_20s = son 20 sn'de alevin görüldüğü ölçümlerin payı (0–1)
const BASE_S = 1800;

const smokeOf = (r) => {
  const a = r.smoke1 ?? null, b = r.smoke2 ?? null;
  if (a === null && b === null) return r.smoke ?? null;
  return Math.max(a ?? -Infinity, b ?? -Infinity);
};

export function createBuffer(maxAgeS = BASE_S + 10) {
  const items = [];
  return {
    push(r, tMs) {
      const smoke = smokeOf(r);
      const it = { t: tMs, smoke, temp: r.temperature ?? null, rh: r.humidity ?? null, flame: r.flame ? 1 : 0 };
      items.push(it);
      while (items.length && tMs - items[0].t > maxAgeS * 1000) items.shift();
      // yumuşatılmış duman ve tabana göre yükseklik, ölçüm geldiği anda hesaplanıp saklanır
      const w15 = items.filter((x) => tMs - x.t <= 15000 && x.smoke !== null);
      it.ss = w15.length ? w15.reduce((s, x) => s + x.smoke, 0) / w15.length : null;
      let min = Infinity;
      for (const x of items) if (x.ss !== null && x.ss !== undefined && tMs - x.t <= BASE_S * 1000) min = Math.min(min, x.ss);
      it.rel = it.ss === null ? null : it.ss - min;
    },
    items,
  };
}

// Pencerenin en eski değerinden bu yana artış (SQL'deki first_value; düşüş 0)
function rise(items, key, windowS, sign = 1) {
  const now = items[items.length - 1];
  if (now[key] === null || now[key] === undefined) return 0;
  const from = now.t - windowS * 1000;
  const first = items.find((it) => it.t >= from && it[key] !== null && it[key] !== undefined);
  return first ? Math.max(0, sign * (now[key] - first[key])) : 0;
}

export function features(buffer) {
  const it = buffer.items;
  if (!it.length) return null;
  const now = it[it.length - 1];
  const last = (s) => it.filter((x) => now.t - x.t <= s * 1000);
  const rel60 = last(60).map((x) => x.rel).filter((v) => v !== null && v !== undefined);
  const f20 = last(20);
  return {
    smoke_rel: now.rel ?? 0,
    smoke_rel_60: rel60.length ? Math.min(...rel60) : 0,
    smoke_up30: rise(it, 'ss', 30),
    smoke_up120: rise(it, 'ss', 120),
    temp_up120: rise(it, 'temp', 120),
    rh_drop120: rise(it, 'rh', 120, -1),
    flame_20s: f20.length ? f20.reduce((s, x) => s + x.flame, 0) / f20.length : 0,
  };
}

export function probability(model, f) {
  if (!model || !f) return null;
  let z = model.intercept;
  model.features.forEach((name, i) => { z += model.coef[i] * ((f[name] - model.mean[i]) / model.scale[i]); });
  return 1 / (1 + Math.exp(-z));
}

const fmt = (v, d = 0) => (Math.round(v * 10 ** d) / 10 ** d).toLocaleString('tr-TR');

// Yavru ne diyor? Durum: 'calm' | 'watch' | 'fire' | 'cooling'
// Yavru alarm vermez (alarmı maket verir); gördüğü örüntüyü yorumlar.
export function judge(model, f, p, makerLevel) {
  if (p === null) return { mood: 'calm', text: 'Veri bekliyorum…' };
  const thr = model.threshold;
  const parts = [];
  if (f.smoke_rel > 150) parts.push(`duman tabanının ${fmt(f.smoke_rel)} üstünde`);
  if (f.temp_up120 > 0.5) parts.push(`sıcaklık 2 dk'da +${fmt(f.temp_up120, 1)} °C`);
  if (f.rh_drop120 > 1) parts.push(`nem 2 dk'da −${fmt(f.rh_drop120, 1)} puan`);
  if (f.flame_20s > 0.3) parts.push('alev sensörü bir şey görüyor');
  const why = parts.length ? parts.join(', ') : 'değerler birlikte değişiyor';
  if (p >= thr) {
    const agree = makerLevel === 'red' ? ' Maket de YANGIN diyor.' : makerLevel === 'yellow' ? ' Maket YÜKSEK RİSK diyor.' : '';
    return { mood: 'fire', text: `Bu, simülasyonda öğrendiğim yangın başlangıçlarına benziyor: ${why}.${agree}` };
  }
  if (makerLevel === 'red') {
    return { mood: 'watch', text: `Maket alev gördü ve alarmı verdi. Ben ${f.smoke_rel > 150 ? 'dumanı da görüyorum' : 'henüz duman ya da ısınma görmüyorum: çakmak gibi küçük bir alev olabilir'}.` };
  }
  if (f.smoke_up30 > 80 && f.temp_up120 < 0.5 && f.smoke_rel_60 < 100) {
    return { mood: 'watch', text: `Duman hızla arttı ama sıcaklık değişmiyor. Kısa sürerse yemek dumanı ya da toz olabilir, izliyorum.` };
  }
  if (f.flame_20s > 0 && f.smoke_rel < 100) {
    return { mood: 'watch', text: 'Alev sensörü kısa bir şey gördü ama duman yok. Güneş yansıması olabilir.' };
  }
  if (p > thr * 0.5) return { mood: 'watch', text: `Bir şeyler kıpırdıyor (${why}). Gözüm üzerinde.` };
  return { mood: 'calm', text: 'Her şey sakin. Duman tabanında, sıcaklık sabit.' };
}

// Oturum özeti: canlı sayfada olanları yavru kendi cümleleriyle anlatır.
export function sessionSummary(s) {
  if (!s.readings) return 'Henüz hiç ölçüm almadım. Maketi bağlayınca anlatacak çok şeyim olacak.';
  const mins = Math.max(1, Math.round(s.durationS / 60));
  const out = [`${mins} dakikadır izliyorum, ${s.readings} ölçüm aldım.`];
  out.push(s.maxSmoke !== null ? `En yüksek duman ${fmt(s.maxSmoke)}${s.maxTemp !== null ? `, en yüksek sıcaklık ${fmt(s.maxTemp, 1)} °C` : ''}.` : '');
  out.push(s.makerRed ? `Maket ${s.makerRed} kez YANGIN dedi.` : 'Maket hiç YANGIN demedi.');
  out.push(s.alerts.length ? `Ben ${s.alerts.length} kez "yangın başlangıcına benziyor" dedim.` : 'Ben hiç "yangın başlangıcı" demedim.');
  if (s.watches) out.push(`${s.watches} kez şüphelendim ama yangın demedim.`);
  return out.filter(Boolean).join(' ');
}

// Simülasyon yılının yorumu (yavru.json'daki değerlendirmeden). Yalnızca simülasyon.
export function yearSummary(y) {
  const m = y.evaluation.yavru, d = y.data;
  return [
    `Ben bir örnek simülasyon modeliyim. Gerçek bir yangın görmedim: maketin sensörlerini taklit eden ${fmt(d.rows)} satırlık sentetik veriyle (${d.period[0]} → ${d.period[1]}, 5 sn'de bir) eğitildim.`,
    `Simülasyonun son ${fmt(m.days)} gününü sınav olarak hiç görmeden izledim: ${m.fires} simüle yangının ${m.detected} tanesini fark ettim, yangın yokken ${m.false_alarms} kez boşa "yangın" dedim.`,
    'Bu sayılar simülasyonun varsayımlarına bağlıdır. Alarmı maketin kendisi verir; ben yalnızca yorum yaparım.',
  ].join(' ');
}

// Gerçek maket kayıtlarında (ThingsBoard) yavru ne derdi? Maketin kendi kararıyla karşılaştırır.
// rows: zamana göre sıralı {ts, temperature, humidity, smoke1, smoke2, flame_left, flame_right, status}
export function evaluateReal(model, rows, { gapMs = 5 * 60 * 1000, confirmMs = 10000, tolMs = 60000 } = {}) {
  let buf = createBuffer(), prev = null, since = null, on = false;
  const alarms = [], fires = [];
  let fire = null;
  for (const r of rows) {
    if (prev !== null && r.ts - prev > gapMs) { buf = createBuffer(); since = null; on = false; }
    const flame = (r.flame_left ?? 4095) < 2500 || (r.flame_right ?? 4095) < 2500;
    buf.push({ ...r, flame }, r.ts);
    const p = probability(model, features(buf));
    if (p >= model.threshold) {
      since ??= r.ts;
      if (!on && r.ts - since >= confirmMs) { on = true; alarms.push({ start: r.ts, end: r.ts }); }
      if (on) alarms[alarms.length - 1].end = r.ts;
    } else { since = null; on = false; }
    if (r.status === 'YANGIN') {
      if (fire && r.ts - fire.end <= 10000) fire.end = r.ts; else { fire = { start: r.ts, end: r.ts, flame: false }; fires.push(fire); }
      if (flame) fire.flame = true;   // panelden yapılan alarm testinde alev yok: sayılmaz
    }
    prev = r.ts;
  }
  const near = (a, b) => a.start <= b.end + tolMs && b.start <= a.end + tolMs;
  const flameFires = fires.filter((f) => f.flame);
  const riskTs = rows.filter((r) => r.status === 'YANGIN' || r.status === 'YUKSEK_RISK').map((r) => r.ts);
  return {
    readings: rows.length,
    makerFires: flameFires.length,
    agreed: flameFires.filter((f) => alarms.some((a) => near(a, f))).length,
    cubAlarms: alarms.length,
    cubOnly: alarms.filter((a) => !riskTs.some((t) => t >= a.start - tolMs && t <= a.end + tolMs)).length,
  };
}
