import test from 'node:test';
import assert from 'node:assert/strict';
import { ffwi, volume, spread, SAMPLE_MESSAGE } from '../src/simulasyon-model.js';

test('FFWI veri hattındaki formülle aynı sonucu verir', () => {
  // sql/02_core_hourly_risk.sql ile elle hesaplanan değerler
  assert.ok(Math.abs(ffwi(35, 15, 30) - 49.85) < 0.01, `ffwi=${ffwi(35, 15, 30)}`);  // Python ile aynı formül: 49,85
  assert.ok(ffwi(10, 95, 0) < 3);
  assert.ok(ffwi(40, 10, 60) <= 100);
});

test('düğüm hesabı: 50.000 düğüm, 2 sn → 2,16 milyar mesaj/gün', () => {
  const v = volume(50000, 2);
  assert.equal(v.msgsDay, 2.16e9);
  assert.ok(Math.abs(v.rawGBDay - (2.16e9 * SAMPLE_MESSAGE.length) / 1e9) < 1e-6);
  assert.ok(v.pqTBYear < v.rawTBYear / 10, 'Parquet ham JSON\'dan çok küçük');
});

test('yayılma: aynı tohum aynı sonuç, erken müdahale daha az alan yakar, nem yavaşlatır', () => {
  const a = spread({ response: null, steps: 60 }), b = spread({ response: null, steps: 60 });
  assert.deepEqual(a.burned, b.burned);
  const early = spread({ response: 10, steps: 60 });
  assert.ok(early.burned.at(-1) < a.burned.at(-1));
  const wet = spread({ response: null, steps: 60, rh: 80 });
  assert.ok(wet.burned.at(-1) < a.burned.at(-1));
});
