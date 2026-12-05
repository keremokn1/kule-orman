// Çalıştır: npm test   (Node'un yerleşik test aracı, ek paket gerekmez)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseConditions, isModelQuestion, modelProbability, answerModelQuestion } from '../src/bilge-model.js';

// Testler için elle yazılmış basit bir model: sıcaklık riski artırır, nem azaltır.
const model = {
  features: ['temperature_c', 'humidity_pct', 'hour_sin', 'hour_cos', 'month_sin', 'month_cos'],
  mean: [20, 55, 0, 0, 0, 0], scale: [7, 18, 0.7, 0.7, 0.7, 0.7],
  coef: [0.8, -1.4, 0.1, -0.3, 0.05, -0.2], intercept: -3, threshold: 0.5,
};
const summary = { model, monthly: [{ month: 8, temp_mean: 29, humidity_mean: 52 }, { month: 1, temp_mean: 11, humidity_mean: 68 }] };

test('cümleden sıcaklık, nem, ay ve saat ayıklanır', () => {
  assert.deepEqual(parseConditions("Ağustosta öğleden sonra 38 derece ve %20 nemde risk ne olur?"),
    { temperature: 38, humidity: 20, month: 8, hour: 15 });
  assert.deepEqual(parseConditions('Temmuz saat 14:00, sıcaklık 31,5 ve nem 40'),
    { temperature: 31.5, humidity: 40, month: 7, hour: 14 });
  assert.deepEqual(parseConditions('Kışın gece 5°C ve 90% nemde yangın riski?'),
    { temperature: 5, humidity: 90, month: 1, hour: 2 });
});

test('sadece risk sorulan sayısal cümleler modele gider', () => {
  const q1 = '38 derece ve %20 nemde risk ne olur?';
  const q2 = "Testlerde nem %80'e çıkınca ne oldu?";
  assert.equal(isModelQuestion(parseConditions(q1), q1), true);
  assert.equal(isModelQuestion(parseConditions(q2), q2), false);
  assert.equal(isModelQuestion(parseConditions('Bugün risk ne?'), 'Bugün risk ne?'), false);
});

test('sıcak ve kuru koşul, serin ve nemliden daha riskli', () => {
  assert.ok(modelProbability(model, 38, 15, 15, 8) > modelProbability(model, 8, 90, 3, 1));
});

test('cevap olasılığı, gerekçeyi ve varsayımları söyler', () => {
  const a = answerModelQuestion('Ağustosta öğleden sonra 38 derece ve %20 nemde risk ne olur?', summary);
  assert.match(a, /Ağustos, saat 15:00, 38 °C ve %20 nem/);
  assert.match(a, /%\d+/);
  assert.match(a, /en çok/);
  const b = answerModelQuestion('35 derecede yangın riski ne olur?', summary, new Date(2026, 7, 10, 16));
  assert.match(b, /nemi Ağustos ortalaması %52/);
});

test('gerçek dışı değerler reddedilir', () => {
  assert.match(answerModelQuestion('300 derecede risk ne olur?', summary), /gerçekçi değil/);
});
