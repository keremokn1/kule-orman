// ThingsBoard'a herkese açık (public) müşteri olarak bağlanır: yalnızca OKUMA izni.
// Burada şifre ya da cihaz anahtarı yok; publicId ThingsBoard panosunda herkese açıktır.
// Cihaza komut (RPC) göndermez.
export const TB = {
  host: 'eu.thingsboard.cloud',
  publicId: '77035bc0-f26a-11f1-9c60-69ef0c4fdb88',
  deviceId: '1e703dc0-effe-11f1-baf8-553532a6c409',
  keys: ['temperature', 'humidity', 'dht_ok', 'smoke1', 'smoke2', 'flame_left', 'flame_right', 'flame_detected',
    'fire_sector', 'status', 'risk_score', 'siren_active'],
};

let token = null;

export async function tbToken(fresh = false) {
  if (token && !fresh) return token;
  const r = await fetch(`https://${TB.host}/api/auth/login/public`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ publicId: TB.publicId }),
  });
  if (!r.ok) throw new Error(`giriş ${r.status}`);
  const j = await r.json();
  if (typeof j.token !== 'string') throw new Error('token yok');
  token = j.token;
  return token;
}

// Zaman serisi: { anahtar: [{ts, value}] }. params boşsa son değerler gelir.
export async function tbTimeseries(params = {}) {
  const q = new URLSearchParams({ keys: TB.keys.join(','), ...params });
  const url = `https://${TB.host}/api/plugins/telemetry/DEVICE/${TB.deviceId}/values/timeseries?${q}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(url, { headers: { 'X-Authorization': `Bearer ${await tbToken(attempt > 0)}` } });
    if (r.status === 401) continue;
    if (!r.ok) throw new Error(`telemetri ${r.status}`);
    return r.json();
  }
  throw new Error('yetki');
}
