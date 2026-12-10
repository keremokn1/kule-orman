import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBuffer, features, probability, judge, sessionSummary, yearSummary, evaluateReal } from '../src/yavru.js';

const y = JSON.parse(readFileSync(new URL('../public/data/yavru.json', import.meta.url)));
const model = y.model;

function feed(buf, steps, stepMs = 2000, t0 = 0) {
  steps.forEach((r, i) => buf.push(r, t0 + i * stepMs));
  return features(buf);
}
// gerçek maketin temiz hava ölçeği: bölge 1 ~320, bölge 2 ~230 (ham ADC)
const calm = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({
  smoke1: 320 + ((i * 7) % 25), smoke2: 230 + ((i * 5) % 20), temperature: 24, humidity: 45, flame: false, ...extra }));

test('yavru.json sentetik ve konsept olarak işaretli, model alanları tam', () => {
  assert.equal(y.synthetic, true);
  assert.equal(y.label, 'ÖRNEK SİMÜLASYON / KONSEPT');
  assert.equal(model.features.length, model.coef.length);
  assert.ok(model.threshold > 0 && model.threshold < 1);
  assert.equal(y.evaluation.kural, undefined, 'maketle hız karşılaştırması yapılmaz');
});

test('gerçek maketin temiz hava değerlerinde olasılık düşük, yorum sakin', () => {
  const f = feed(createBuffer(), calm(300));
  const p = probability(model, f);
  assert.ok(p < model.threshold * 0.5, `p=${p}`);
  assert.equal(judge(model, f, p, 'green').mood, 'calm');
});

test('farklı taban değerli MQ-2 (ör. 600) tek başına yangın sanılmaz', () => {
  const f = feed(createBuffer(), calm(300, { smoke1: 600 }));
  assert.ok(probability(model, f) < model.threshold, 'mutlak değer değil, tabana göre artış önemli');
});

test('yangın: duman tabanın çok üstüne çıkıp kalıcı olunca, ısınma ve nem düşüşüyle birlikte', () => {
  const steps = calm(300);
  for (let k = 1; k <= 90; k++) {
    steps.push({ smoke1: 320 + Math.min(1800, 30 * k), smoke2: 230 + Math.min(900, 15 * k),
      temperature: 24 + 0.05 * k, humidity: 45 - 0.06 * k, flame: false });
  }
  const f = feed(createBuffer(), steps);
  const p = probability(model, f);
  assert.ok(p >= model.threshold, `p=${p}`);
  const j = judge(model, f, p, 'yellow');
  assert.equal(j.mood, 'fire');
  assert.doesNotMatch(j.text, /önce|erken/, 'hız iddiası yok');
});

test('yemek dumanı: kısa duman tümseği, sıcaklık sabit → yangın değil', () => {
  const steps = calm(300);
  for (let k = 1; k <= 10; k++) steps.push({ smoke1: 320 + 60 * k, smoke2: 230, temperature: 24, humidity: 45, flame: false });
  const f = feed(createBuffer(), steps);
  const p = probability(model, f);
  assert.notEqual(judge(model, f, p, 'yellow').mood, 'fire', `p=${p}`);
});

test('gerçek kayıt değerlendirmesi: maketin YANGIN olaylarını sayar ve yavruyla karşılaştırır', () => {
  const rows = calm(200).map((r, i) => ({ ts: i * 2000, smoke1: r.smoke1, smoke2: r.smoke2, temperature: 24, humidity: 45,
    flame_left: i >= 100 && i < 110 ? 300 : 4095, flame_right: 4095, status: i >= 100 && i < 110 ? 'YANGIN' : 'GUVENLI' }));
  const e = evaluateReal(model, rows);
  assert.equal(e.readings, 200);
  assert.equal(e.makerFires, 1);
  assert.ok(e.agreed <= 1 && e.cubOnly === 0);
  // panelden alarm testi (YANGIN ama alev yok) maketin alev olayı sayılmaz
  const test2 = rows.map((r, i) => (i >= 150 && i < 152 ? { ...r, status: 'YANGIN' } : r));
  assert.equal(evaluateReal(model, test2).makerFires, 1);
});

test('oturum ve simülasyon özetleri cümle üretir, hız iddiası içermez', () => {
  assert.match(sessionSummary({ readings: 0 }), /Henüz/);
  const s = sessionSummary({ readings: 120, durationS: 240, maxSmoke: 900, maxTemp: 31.2, alerts: [{}], watches: 2, makerRed: 1 });
  assert.match(s, /Maket 1 kez YANGIN/);
  const ys = yearSummary(y);
  assert.match(ys, /simülasyon/);
  assert.doesNotMatch(ys, /sn önce|erken/);
});
