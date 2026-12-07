// Bilge'nin yavrusu: canlı sensör akışından özellik hesaplar, eğitilmiş modeli (yavru.json)
// tarayıcıda çalıştırır ve kısa yorumlar üretir. Saf fonksiyonlar: node --test ile test edilir.
//
// Model SENTETİK maket verisiyle eğitildi (gerçek Manavgat havası + simüle edilmiş olaylar).
// Özellikler simülasyondakiyle aynı tanımlanır: son 30 sn / 2 dk içindeki değişim, zamana göre.

const SIM_STEP_S = 5;  // eğitim verisinde ölçüm aralığı

export function createBuffer(maxAgeS = 130) {
  const items = [];
  return {
    push(r, tMs) {
      items.push({ t: tMs, smoke: r.smoke, temp: r.temperature, rh: r.humidity, flame: r.flame ? 1 : 0 });
      while (items.length && tMs - items[0].t > maxAgeS * 1000) items.shift();
    },
    items,
  };
}

// Pencerenin en eski değeriyle şimdiki değer arasındaki fark (SQL'deki first_value ile aynı).
function delta(items, key, windowS) {
  const now = items[items.length - 1];
  if (now[key] === null || now[key] === undefined) return 0;
  const from = now.t - windowS * 1000;
  const first = items.find((it) => it.t >= from && it[key] !== null && it[key] !== undefined);
  return first ? now[key] - first[key] : 0;
}

export function features(buffer) {
  const it = buffer.items;
  if (!it.length) return null;
  const now = it[it.length - 1];
  const recent = it.filter((x) => now.t - x.t <= 20000);
  // Eğitimde 5 sn'de bir ölçüm vardı; farklı hızda gelen veriyi aynı ölçeğe çevir.
  const flame20 = recent.length ? (recent.reduce((s, x) => s + x.flame, 0) / recent.length) * (20 / SIM_STEP_S + 1) : 0;
  return {
    log_smoke: Math.log(1 + Math.max(0, now.smoke ?? 0)),
    smoke_d30: delta(it, 'smoke', 30),
    smoke_d120: delta(it, 'smoke', 120),
    temp_d120: delta(it, 'temp', 120),
    rh_d120: delta(it, 'rh', 120),
    flame_20s: flame20,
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
export function judge(model, f, p, ruleLevel) {
  if (p === null) return { mood: 'calm', text: 'Veri bekliyorum…' };
  const thr = model.threshold;
  const smokeRise = f.smoke_d30, tempRise = f.temp_d120;
  if (p >= thr) {
    const parts = [];
    if (smokeRise > 40) parts.push(`duman 30 sn'de +${fmt(smokeRise)}`);
    if (tempRise > 0.5) parts.push(`sıcaklık 2 dk'da +${fmt(tempRise, 1)} °C`);
    if (f.rh_d120 < -1) parts.push(`nem ${fmt(f.rh_d120, 1)} puan`);
    if (f.flame_20s > 0.5) parts.push('alev görüldü');
    const why = parts.length ? parts.join(', ') : 'değerler birlikte değişiyor';
    const early = ruleLevel !== 'red' ? ' Maketin kuralı henüz alarm vermedi, ben şimdiden uyarıyorum!' : '';
    return { mood: 'fire', text: `Yangın başlangıcına benziyor: ${why}.${early}` };
  }
  if (smokeRise > 80 && tempRise < 0.5) {
    return { mood: 'watch', text: `Duman hızla arttı (+${fmt(smokeRise)}) ama sıcaklık değişmiyor. Yemek dumanı ya da toza benziyor, izliyorum.` };
  }
  if (f.flame_20s > 0.5 && smokeRise < 30 && tempRise < 0.5) {
    return { mood: 'watch', text: 'Alev sensörü bir şey gördü ama duman ve sıcaklık değişmedi. Güneş yansıması olabilir.' };
  }
  if (smokeRise < -60 || tempRise < -1) return { mood: 'cooling', text: 'Değerler düşüyor, orman sakinleşiyor.' };
  if (p > thr * 0.5) return { mood: 'watch', text: `Bir şeyler kıpırdıyor (olasılık %${fmt(p * 100)}). Gözüm üzerinde.` };
  return { mood: 'calm', text: 'Her şey sakin. Duman ve sıcaklık sabit.' };
}

// Oturum özeti: canlı sayfada olanları yavru kendi cümleleriyle anlatır.
export function sessionSummary(s) {
  if (!s.readings) return 'Henüz hiç ölçüm almadım. Maketi bağlayınca anlatacak çok şeyim olacak.';
  const mins = Math.max(1, Math.round(s.durationS / 60));
  const out = [`${mins} dakikadır izliyorum, ${s.readings} ölçüm aldım.`];
  out.push(s.maxSmoke !== null ? `En yüksek duman ${fmt(s.maxSmoke)}, en yüksek sıcaklık ${fmt(s.maxTemp, 1)} °C.` : '');
  if (!s.alerts.length) out.push('Hiç yangın uyarısı vermedim.');
  else {
    out.push(`${s.alerts.length} kez yangın uyarısı verdim.`);
    const leads = s.alerts.filter((a) => a.leadS !== null);
    if (leads.length) {
      const avg = leads.reduce((x, a) => x + a.leadS, 0) / leads.length;
      out.push(avg > 0 ? `Bunların ${leads.length} tanesinde maketin kuralından ortalama ${fmt(avg)} sn önce davrandım.`
        : 'Kural benimle aynı anda ya da benden önce alarm verdi.');
    }
  }
  if (s.watches) out.push(`${s.watches} kez şüphelendim ama yangın demedim (duman tek başına arttığında).`);
  return out.filter(Boolean).join(' ');
}

// Simüle edilmiş yılın yorumu (yavru.json'daki değerlendirmeden).
export function yearSummary(y) {
  const e = y.evaluation, m = e.yavru, k = e.kural, d = y.data;
  const fa = (v) => fmt(v * 30, 0);
  return [
    `Simülasyonda maket ${fmt(d.rows)} ölçüm boyunca (${d.period[0]} → ${d.period[1]}) sahada durdu.`,
    `Son ${fmt(m.days)} günü sınav olarak hiç görmeden izledim: ${m.fires} yangının ${m.detected} tanesini yakaladım.`,
    `Yangınların yarısını ilk ${fmt(m.median_delay_s)} saniyede fark ettim; maketin kuralı için bu süre ${fmt(k.median_delay_s)} saniye.`,
    `${e.compared} yangının ${e.earlier_in} tanesinde kuraldan önce davrandım (ortanca ${fmt(e.median_gain_s)} sn erken).`,
    `Boşa alarmım ayda ~${fa(m.false_alarms_per_day)}, kuralınki ~${fa(k.false_alarms_per_day)}. Beni en çok egzoz ve toz kandırdı.`,
  ].join(' ');
}
