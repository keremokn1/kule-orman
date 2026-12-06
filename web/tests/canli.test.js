import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, assess, lineSplitter } from '../src/canli-parse.js';

test('ESP32 kodunun gönderdiği satır okunur', () => {
  const r = parseLine('{"temperature_c":28.4,"humidity_pct":52,"smoke_ppm":180,"flame":0,"level":0}');
  assert.deepEqual(r, { temperature: 28.4, humidity: 52, smoke: 180, flame: false, deviceLevel: 'green' });
});

test('kısa anahtarlar, önek ve metin seviye de kabul edilir', () => {
  const r = parseLine('KULE {"t":"36,5","h":40,"smoke":320,"flame":true,"level":"SARI"}');
  assert.equal(r.temperature, 36.5);
  assert.equal(r.flame, true);
  assert.equal(r.deviceLevel, 'yellow');
});

test('JSON olmayan ve boş satırlar atlanır', () => {
  assert.equal(parseLine('DHT22 okunamadı'), null);
  assert.equal(parseLine('{bozuk'), null);
  assert.equal(parseLine('{"x":1}'), null);
  assert.equal(parseLine('[1,2]'), null);
});

test('seviye eşiklerden hesaplanır, neden yazılır', () => {
  assert.equal(assess({ temperature: 25, humidity: 50, smoke: 100, flame: false }).level, 'green');
  const y = assess({ temperature: 37, humidity: 30, smoke: 100, flame: false });
  assert.equal(y.level, 'yellow');
  assert.match(y.reasons[0], /Sıcaklık/);
  const r = assess({ temperature: 25, humidity: 50, smoke: 900, flame: true });
  assert.equal(r.level, 'red');
  assert.equal(r.reasons.length, 2);
});

test('cihaz seviye gönderdiyse o esas alınır', () => {
  const a = assess({ temperature: 25, humidity: 50, smoke: 100, flame: false, deviceLevel: 'red' });
  assert.equal(a.level, 'red');
  assert.equal(a.computed, 'green');
  assert.equal(a.fromDevice, true);
});

test('parçalı gelen veri satırlara bölünür', () => {
  const lines = [];
  const feed = lineSplitter((l) => lines.push(l));
  feed('{"t":2'); feed('5}\r\n{"t":'); feed('26}\n\nyarım');
  assert.deepEqual(lines, ['{"t":25}', '{"t":26}']);
});
