import test from 'node:test';
import assert from 'node:assert/strict';
import { toRows, splitSessions, nearestIndex, toCSV } from '../src/canli-history-data.js';

const tb = {
  smoke1: [{ ts: 3000, value: '300' }, { ts: 1000, value: '280' }, { ts: 900000, value: '1500' }],
  status: [{ ts: 1000, value: 'GUVENLI' }, { ts: 3000, value: 'GUVENLI' }, { ts: 900000, value: 'YANGIN' }],
  temperature: [{ ts: 1000, value: '24.5' }],
  dht_ok: [{ ts: 3000, value: 'false' }],
};

test('ThingsBoard geçmişi sıralı satırlara çevrilir', () => {
  const rows = toRows(tb);
  assert.deepEqual(rows.map((r) => r.ts), [1000, 3000, 900000]);
  assert.equal(rows[0].smoke1, 280);
  assert.equal(rows[0].temperature, 24.5);
  assert.equal(rows[1].temperature, null, 'DHT okunamadıysa sıcaklık boş');
  assert.equal(rows[2].status, 'YANGIN');
});

test('5 dakikadan uzun boşluk yeni oturum başlatır', () => {
  const s = splitSessions(toRows(tb));
  assert.equal(s.length, 2);
  assert.equal(s[0].n, 2);
  assert.equal(s[1].counts.YANGIN, 1);
  assert.equal(s[1].maxSmoke, 1500);
});

test('en yakın ölçüm ve CSV', () => {
  const rows = toRows(tb);
  assert.equal(nearestIndex(rows, 2900), 1);
  assert.equal(nearestIndex(rows, 10 ** 9), 2);
  const csv = toCSV(rows).split('\n');
  assert.equal(csv.length, 4);
  assert.match(csv[3], /YANGIN,,,1500/);
});
