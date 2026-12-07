import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, assess, lineSplitter, fromTelemetry, fromObject } from '../src/canli-parse.js';

test('maketin seri özet satırı okunur', () => {
  const r = parseLine('[IP: 192.168.43.7 | TB:OK] Durum: YANGIN | Duman1:754 Duman2:937 | Alev(Sol/Sag): 4095/226 | DHT:OK (25.0C, 48.3%) | Risk:95');
  assert.equal(r.smoke, 937);
  assert.equal(r.flame, true);
  assert.equal(r.deviceLevel, 'red');
  assert.equal(r.temperature, 25);
  assert.equal(r.risk, 95);
});

test('DHT okunamadıysa sıcaklık/nem boş kalır', () => {
  const r = parseLine('[IP: x | TB:YOK] Durum: GUVENLI | Duman1:300 Duman2:220 | Alev(Sol/Sag): 4095/4095 | DHT:HATA (0.0C, 0.0%) | Risk:20');
  assert.equal(r.temperature, null);
  assert.equal(r.flame, false);
});

test('ThingsBoard WebSocket telemetrisi birikerek okumaya çevrilir', () => {
  let flat = fromTelemetry({ smoke1: [[1000, '754']], smoke2: [[1000, '937']], status: [[1000, 'GUVENLI']], flame_left: [[1000, '4095']], flame_right: [[1000, '4095']] });
  flat = fromTelemetry({ temperature: [[1002, '25.4']], humidity: [[1002, '48.3']], dht_ok: [[1002, 'true']] }, flat);
  const r = fromObject(flat);
  assert.equal(r.smoke, 937);
  assert.equal(r.temperature, 25.4);
  assert.equal(r.deviceLevel, 'green');
  assert.equal(flat.__ts, 1002);
});

test('maketin yerel web API biçimi de okunur', () => {
  const r = parseLine('{"status":"YUKSEK_RISK","fire_sector":"YOK","risk_score":36,"dht_ok":true,"temperature":24.7,"humidity":35.7,"smoke":{"zone1":898,"zone2":1213},"flame":{"left":4095,"right":4095},"siren_muted":false}');
  assert.equal(r.smoke, 1213);
  assert.equal(r.deviceLevel, 'yellow');
});

test('JSON olmayan ve boş satırlar atlanır', () => {
  assert.equal(parseLine('[MQTT] Telemetri gonderilemedi!'), null);
  assert.equal(parseLine('{bozuk'), null);
  assert.equal(parseLine('{"x":1}'), null);
});

test('maketin kuralları: alev = kırmızı, duman > 1200 = sarı', () => {
  assert.equal(assess({ temperature: 25, smoke: 300, flame: false, risk: 25 }).level, 'green');
  const y = assess({ temperature: 25, smoke: 1500, flame: false, risk: 30 });
  assert.equal(y.level, 'yellow');
  assert.match(y.reasons[0], /Duman 1500/);
  const r = assess({ temperature: 25, smoke: 400, flame: true, sector: 'SAG', risk: 95 });
  assert.equal(r.level, 'red');
  assert.match(r.reasons[0], /SAĞ/);
});

test('cihaz seviye gönderdiyse o esas alınır', () => {
  const a = assess({ temperature: 25, smoke: 100, flame: false, deviceLevel: 'red' });
  assert.equal(a.level, 'red');
  assert.equal(a.fromDevice, true);
});

test('parçalı gelen veri satırlara bölünür', () => {
  const lines = [];
  const feed = lineSplitter((l) => lines.push(l));
  feed('{"t":2'); feed('5}\r\n{"t":'); feed('26}\n\nyarım');
  assert.deepEqual(lines, ['{"t":25}', '{"t":26}']);
});
