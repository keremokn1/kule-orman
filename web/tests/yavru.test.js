import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBuffer, features, probability, judge, sessionSummary, yearSummary } from '../src/yavru.js';

const y = JSON.parse(readFileSync(new URL('../public/data/yavru.json', import.meta.url)));
const model = y.model;

function feed(buf, steps, stepMs = 2000, t0 = 0) {
  steps.forEach((r, i) => buf.push(r, t0 + i * stepMs));
  return features(buf);
}
const calm = (n, extra = {}) => Array.from({ length: n }, () => ({ smoke: 115, temperature: 24, humidity: 55, flame: false, ...extra }));

test('yavru.json sentetik olarak işaretli ve model alanları tam', () => {
  assert.equal(y.synthetic, true);
  assert.equal(model.features.length, model.coef.length);
  assert.ok(model.threshold > 0 && model.threshold < 1);
});

test('sakin veride olasılık düşük, yorum sakin', () => {
  const f = feed(createBuffer(), calm(60));
  const p = probability(model, f);
  assert.ok(p < model.threshold, `p=${p}`);
  assert.equal(judge(model, f, p, 'green').mood, 'calm');
});

test('yangın: duman + sıcaklık + nem birlikte değişince kural alarmından önce uyarır', () => {
  const steps = calm(30);
  for (let k = 1; k <= 25; k++) {
    // 50 sn içinde duman ~700'e (henüz 800 kuralı altında), sıcaklık +5 °C, nem -6
    steps.push({ smoke: 115 + 24 * k, temperature: 24 + 0.2 * k, humidity: 55 - 0.25 * k, flame: false });
  }
  const f = feed(createBuffer(), steps);
  const p = probability(model, f);
  assert.ok(p >= model.threshold, `p=${p}`);
  const j = judge(model, f, p, 'yellow');
  assert.equal(j.mood, 'fire');
  assert.match(j.text, /henüz alarm vermedi/);
});

test('yemek dumanı: duman artıyor ama sıcaklık sabit → şüphe, yangın değil', () => {
  const steps = calm(40);
  for (let k = 1; k <= 8; k++) steps.push({ smoke: 115 + 45 * k, temperature: 24, humidity: 55, flame: false });
  const f = feed(createBuffer(), steps);
  const p = probability(model, f);
  const j = judge(model, f, p, 'yellow');
  assert.notEqual(j.mood, 'fire', `p=${p}`);
});

test('oturum ve yıl özetleri cümle üretir', () => {
  assert.match(sessionSummary({ readings: 0 }), /Henüz/);
  const s = sessionSummary({ readings: 120, durationS: 240, maxSmoke: 900, maxTemp: 31.2, alerts: [{ leadS: 12 }], watches: 2 });
  assert.match(s, /12 sn önce/);
  assert.match(yearSummary(y), /yangının/);
});
