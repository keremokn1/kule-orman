// Bilge'nin "modele sor" özelliği.
//
// Kullanıcı serbest bir cümle yazar: "Ağustosta öğleden sonra 38 derece ve %20 nemde risk ne olur?"
// Bu dosya üç iş yapar, hepsi tarayıcıda, harici bir yapay zekâ servisi olmadan:
//   1. ayıkla   → cümleden sıcaklık, nem, ay ve saati düzenli ifadelerle (regex) çıkar
//   2. hesapla  → veri hattının eğittiği lojistik regresyonu bu değerlerle çalıştır
//   3. açıkla   → olasılığı en çok hangi özelliğin artırdığını/azalttığını bul ve cümle kur
//
// Saf fonksiyonlardan oluşur (DOM'a dokunmaz), bu yüzden `node --test` ile test edilebilir.

export const MONTH_NAMES = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

// Türkçe karakterleri sadeleştirip küçük harfe çevirir: "Ağustos'ta" → "agustos'ta"
export function normalize(text) {
  return String(text).toLocaleLowerCase('tr')
    .replace(/ı/g, 'i').replace(/ç/g, 'c').replace(/ğ/g, 'g')
    .replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u').replace(/â/g, 'a');
}

const MONTH_STEMS = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];
const SEASONS = [[/\b(ilkbahar|bahar)/, 4], [/\byaz/, 7], [/\bsonbahar|\bguz/, 10], [/\bkis/, 1]];
const DAY_PARTS = [
  [/gece ?yarisi/, 0], [/ogleden sonra|ikindi/, 15], [/\bogle/, 13], [/\bsabah/, 8],
  [/\baksam/, 19], [/\bgece/, 2], [/\bseher|safak/, 6],
];
const NUM = '(-?\\d{1,3}(?:[.,]\\d+)?)';
const toNum = s => Number(String(s).replace(',', '.'));

// 1 · AYIKLA: cümlede bulunanları döndürür; bulunamayan alan undefined kalır.
export function parseConditions(text) {
  const t = normalize(text);
  const out = {};

  // Sıcaklık: "38 derece", "38°", "38 °C", "sıcaklık 38"
  const temp = t.match(new RegExp(`${NUM}\\s*(?:°\\s*c?|derece|santigrat|c\\b)`)) || t.match(new RegExp(`sicaklik\\D{0,12}${NUM}`));
  if (temp) out.temperature = toNum(temp[1]);

  // Nem: "%20", "% 20", "20%", "nem 20", "yüzde 20"
  const hum = t.match(new RegExp(`%\\s*${NUM}`)) || t.match(new RegExp(`${NUM}\\s*%`)) || t.match(new RegExp(`(?:nem|yuzde)\\D{0,12}${NUM}`));
  if (hum) out.humidity = toNum(hum[1]);

  // Ay: "ağustosta", "temmuz ayında"; yoksa mevsim: "yazın" → temmuz
  const mi = MONTH_STEMS.findIndex(stem => new RegExp(`\\b${stem}`).test(t));
  if (mi >= 0) out.month = mi + 1;
  else for (const [re, m] of SEASONS) if (re.test(t)) { out.month = m; break; }

  // Saat: "saat 15", "15:00", "15'te"; yoksa gün bölümü: "öğleden sonra" → 15
  const hour = t.match(/saat\s*(\d{1,2})/) || t.match(/\b(\d{1,2})[:.]\d{2}\b/) || t.match(/\b(\d{1,2})\s*'\s*(?:te|ta|de|da)\b/);
  if (hour && Number(hour[1]) <= 23) out.hour = Number(hour[1]);
  else for (const [re, h] of DAY_PARTS) if (re.test(t)) { out.hour = h; break; }

  return out;
}

// Bir mesaj modele soru mu? En az sıcaklık ya da nem verilmiş OLMALI ve risk sorulmalı.
// ("Testlerde nem %80'e çıkınca ne oldu?" gibi sorular modele değil, hazır cevaba gider.)
const INTENT = /risk|olur|olasilik|tahmin|tehlike|yangin|ihtimal/;
export function isModelQuestion(parsed, text = '') {
  const hasValue = parsed.temperature !== undefined || parsed.humidity !== undefined;
  return hasValue && INTENT.test(normalize(text));
}

// 2 · HESAPLA: lojistik regresyon. z = b + Σ wᵢ·(xᵢ − ortalamaᵢ)/ölçekᵢ,  p = 1 / (1 + e^(−z))
export function featuresOf(temperature, humidity, hour, month) {
  return {
    temperature_c: temperature,
    humidity_pct: humidity,
    hour_sin: Math.sin(2 * Math.PI * hour / 24),
    hour_cos: Math.cos(2 * Math.PI * hour / 24),
    month_sin: Math.sin(2 * Math.PI * (month - 1) / 12),
    month_cos: Math.cos(2 * Math.PI * (month - 1) / 12),
  };
}

export function contributions(model, temperature, humidity, hour, month) {
  const x = featuresOf(temperature, humidity, hour, month);
  return model.features.map((f, i) => ({ feature: f, value: model.coef[i] * (x[f] - model.mean[i]) / model.scale[i] }));
}

export function modelProbability(model, temperature, humidity, hour, month) {
  const z = contributions(model, temperature, humidity, hour, month).reduce((sum, c) => sum + c.value, model.intercept);
  return 1 / (1 + Math.exp(-z));
}

// 3 · AÇIKLA: sin/cos çiftlerini tek "saat" ve "mevsim" etkisi olarak topla, en güçlüsünü seç.
const GROUPS = { temperature_c: 'temp', humidity_pct: 'hum', hour_sin: 'hour', hour_cos: 'hour', month_sin: 'month', month_cos: 'month' };
const PHRASE = {
  temp: [v => `sıcaklığın ${v} °C olması`, v => `sıcaklığın ${v} °C ile düşük kalması`],
  hum: [v => `nemin %${v} ile düşük olması`, v => `nemin %${v} ile yüksek olması`],
  hour: [() => 'günün bu saati (öğleden sonraları hava en kuru ve en sıcak)', () => 'günün bu saati (gece ve sabah nem yükselir)'],
  month: [() => 'mevsim (yaz ayları daha kurak)', () => 'mevsim (bu dönem daha nemli ve serin)'],
};

export function explain(model, temperature, humidity, hour, month) {
  const sums = {};
  for (const c of contributions(model, temperature, humidity, hour, month)) {
    const g = GROUPS[c.feature];
    sums[g] = (sums[g] || 0) + c.value;
  }
  const ranked = Object.entries(sums).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const [group, value] = ranked[0];
  const raises = value > 0;
  const shown = { temp: Math.round(temperature), hum: Math.round(humidity) };
  return { group, raises, text: PHRASE[group][raises ? 0 : 1](shown[group]) };
}

// Hepsini birleştirip Bilge'nin cevabını kurar. `now` testlerde sabit tarih vermek için.
export function answerModelQuestion(text, summary, now = new Date()) {
  const model = summary?.model;
  if (!model) return 'Modelim henüz yüklenmedi. Veri hattı ilk kez çalıştığında bu tür soruları cevaplayabileceğim.';
  const p = parseConditions(text);
  const month = p.month ?? now.getMonth() + 1;
  const hour = p.hour ?? now.getHours();
  const assumed = [];

  // Verilmeyen değer o ayın gerçek ortalamasıyla tamamlanır (ve bu kullanıcıya söylenir).
  const monthly = (summary.monthly || []).find(r => r.month === month) || {};
  let { temperature, humidity } = p;
  if (temperature === undefined) { temperature = monthly.temp_mean ?? 20; assumed.push(`sıcaklığı ${MONTH_NAMES[month - 1]} ortalaması ${Math.round(temperature)} °C`); }
  if (humidity === undefined) { humidity = monthly.humidity_mean ?? 50; assumed.push(`nemi ${MONTH_NAMES[month - 1]} ortalaması %${Math.round(humidity)}`); }
  if (p.month === undefined) assumed.push(`ayı ${MONTH_NAMES[month - 1]}`);
  if (p.hour === undefined) assumed.push(`saati ${String(hour).padStart(2, '0')}:00`);

  if (temperature < -20 || temperature > 55) return `${temperature} °C bu bölge için gerçekçi değil. −20 ile 55 °C arasında bir değer dener misin?`;
  if (humidity < 1 || humidity > 100) return `Bağıl nem %1 ile %100 arasında olabilir. Başka bir değer dener misin?`;

  const prob = modelProbability(model, temperature, humidity, hour, month);
  const pct = Math.round(prob * 100);
  const verdict = prob >= model.threshold ? 'yüksek riskli bir saat olarak işaretliyor' : 'yüksek riskli saat eşiğinin altında görüyor';
  const why = explain(model, temperature, humidity, hour, month);
  // Maketin kodundaki kural (duman temiz havada, alev yok): sıcaklık > 40 °C ya da risk skoru > 50 → YÜKSEK RİSK
  const amap = (x, a, b, c, d) => Math.trunc(((x - a) * (d - c)) / (b - a)) + c;
  const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
  const risk = Math.trunc(amap(clamp(Math.trunc(humidity), 15, 80), 80, 15, 0, 100) * 0.3 + amap(clamp(Math.trunc(temperature), 20, 50), 20, 50, 0, 100) * 0.3);
  const rule = temperature > 40 || risk > 50 ? `YÜKSEK RİSK (mavi LED) derdi; risk skoru ${risk}` : `GÜVENLİ derdi; risk skoru ${risk}`;

  return [
    `${MONTH_NAMES[month - 1]}, saat ${String(hour).padStart(2, '0')}:00, ${Math.round(temperature)} °C ve %${Math.round(humidity)} nem için model yüksek yangın hava riski olasılığını %${pct} buluyor ve bu saati ${verdict}.`,
    `Sonucu en çok ${why.text} ${why.raises ? 'yukarı çekiyor' : 'aşağı çekiyor'}.`,
    `Maket bu değerlerde ${rule}.`,
    assumed.length ? `Belirtmediğin için ${assumed.join(', ')} kabul ettim.` : '',
    'Not: model rüzgârı bilmiyor; rüzgârlı bir günde gerçek risk daha yüksek olabilir.',
  ].filter(Boolean).join(' ');
}
