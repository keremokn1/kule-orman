// Canlı panel: maketteki ESP32'yi USB üzerinden (Web Serial) okur, değerleri ve maketin
// kararını gerçek zamanlı gösterir. Maket yoksa açıkça etiketlenmiş deneme verisi üretir.
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import { parseLine, assess, lineSplitter, fromTelemetry, fromObject } from './canli-parse.js';
import { createHistory } from './canli-history.js';
import { TB, tbToken as tbLogin, tbTimeseries } from './tb-client.js';
import { createBuffer, features, probability, judge, sessionSummary, yearSummary, evaluateReal } from './yavru.js';

const $ = (s) => document.querySelector(s);
const LEVEL_TEXT = { green: 'GÜVENLİ', yellow: 'YÜKSEK RİSK', red: 'YANGIN' };  // maketin kendi durum adları
const LEVEL_LED = { green: 'Kulede yeşil LED · GÜVENLİ', yellow: 'Kulede mavi LED · YÜKSEK RİSK', red: 'Kulede kırmızı LED + siren · YANGIN' };
const HISTORY = 90;  // her karo son 90 ölçümü çizer

const state = { source: null, port: null, reader: null, last: 0, level: null, flame: null, demoTimer: null };
const series = { tTemp: [], tHum: [], tSmoke: [], tFlame: [] };

// ---------- görünüm ----------
function setStatus(text, kind) {
  const s = $('#status');
  s.dataset.kind = kind;
  s.querySelector('span').textContent = text;
}

function log(text, kind = '') {
  const li = document.createElement('li');
  li.className = kind;
  const time = document.createElement('time');
  time.textContent = new Date().toLocaleTimeString('tr-TR');
  li.append(time, document.createTextNode(text));
  const list = $('#log');
  list.prepend(li);
  while (list.children.length > 60) list.lastElementChild.remove();
}

function spark(id, value, max, color) {
  const arr = series[id];
  arr.push(value);
  if (arr.length > HISTORY) arr.shift();
  const c = document.querySelector(`#${id} canvas`);
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  g.strokeStyle = color; g.lineWidth = 2; g.lineJoin = 'round';
  g.beginPath();
  arr.forEach((v, i) => {
    const x = (i / (HISTORY - 1)) * w;
    const y = h - 3 - (Math.max(0, Math.min(max, v ?? 0)) / max) * (h - 6);
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  });
  g.stroke();
}

function setSub(id, text) {
  const t = document.getElementById(id);
  let el = t.querySelector('.sub');
  if (!el) { el = document.createElement('span'); el.className = 'sub'; t.querySelector('b').after(el); }
  el.textContent = text;
}

function setTile(id, text, level) {
  const t = document.getElementById(id);
  t.querySelector('.v').textContent = text;
  t.dataset.level = level || '';
}

const SRC_BADGE = { tb: ['GERÇEK SENSÖR · THINGSBOARD', 'real'], usb: ['GERÇEK SENSÖR · USB', 'real'], demo: ['DENEME VERİSİ · SİMÜLASYON', 'sim'] };

function show(r) {
  const b = $('#srcBadge'), src = SRC_BADGE[state.source];
  b.hidden = !src;
  if (src) { b.textContent = src[0]; b.dataset.kind = src[1]; }
  state.last = performance.now();
  const a = assess(r);
  const col = { green: '#3dbe6b', yellow: '#f2c14e', red: '#e5484d' };

  if (r.temperature !== null) {
    setTile('tTemp', r.temperature.toFixed(1).replace('.', ','), r.temperature > 40 ? 'yellow' : 'green');
    spark('tTemp', r.temperature, 60, '#f2b48c');
  }
  if (r.humidity !== null) {
    setTile('tHum', Math.round(r.humidity), '');
    spark('tHum', r.humidity, 100, '#8bbbc0');
  }
  if (r.smoke !== null) {
    setTile('tSmoke', Math.round(r.smoke), r.smoke > 1200 ? 'yellow' : 'green');
    setSub('tSmoke', r.smoke1 !== null && r.smoke1 !== undefined ? `Bölge 1: ${r.smoke1} · Bölge 2: ${r.smoke2 ?? '–'}` : '');
    spark('tSmoke', r.smoke, Math.max(1000, ...series.tSmoke.map((v) => v || 0)), '#dce3dd');
  }
  if (r.flame !== null) {
    setTile('tFlame', r.flame ? 'VAR' : 'YOK', r.flame ? 'red' : 'green');
    setSub('tFlame', r.flameL !== null && r.flameL !== undefined ? `Sol: ${r.flameL} · Sağ: ${r.flameR ?? '–'}${r.flame && r.sector && r.sector !== 'YOK' ? ' · ' + (r.sector === 'SAG' ? 'SAĞ' : r.sector) + ' SEKTÖR' : ''}` : '');
    spark('tFlame', r.flame ? 1 : 0, 1, '#e5484d');
    if (state.flame !== null && r.flame !== state.flame) log(r.flame ? 'Alev algılandı' : 'Alev kayboldu', r.flame ? 'red' : '');
    state.flame = r.flame;
  }

  document.body.dataset.level = a.level;
  $('#levelName').textContent = LEVEL_TEXT[a.level];
  $('#levelReason').textContent = a.reasons.length ? a.reasons.join(' · ') : 'Tüm değerler eşiklerin altında.';
  $('#levelSource').textContent = `${LEVEL_LED[a.level]}${a.fromDevice ? ' · seviyeyi maket belirledi' : ' · seviye eşiklerden hesaplandı'}${r.risk !== null && r.risk !== undefined ? ` · risk skoru ${r.risk}/100` : ''}${r.sirenActive ? ' · SİREN ÇALIYOR' : ''}`;
  $('#levelBox').style.setProperty('--c', col[a.level]);

  cubUpdate(r, a.level);

  if (a.level !== state.level) {
    if (state.level) log(`${LEVEL_TEXT[state.level]} → ${LEVEL_TEXT[a.level]}${a.reasons.length ? ' · ' + a.reasons[0] : ''}`, a.level);
    else log(`İlk ölçüm: ${LEVEL_TEXT[a.level]}`, a.level);
    state.level = a.level;
    alarm.update(a.level);
  }
}

// Son veri ne kadar önce geldi? 5 sn'den eskiyse uyar.
setInterval(() => {
  if (!state.last) return;
  const s = (performance.now() - state.last) / 1000;
  const ago = s < 1 ? 'az önce' : s < 90 ? `${s.toFixed(0)} sn önce` : s < 5400 ? `${Math.round(s / 60)} dk önce` : s < 172800 ? `${Math.round(s / 3600)} saat önce` : `${Math.round(s / 86400)} gün önce`;
  $('#lastSeen').textContent = `Son ölçüm ${ago}`;
  if (state.source && s > (state.source === 'tb' ? 10 : 5)) setStatus(state.source === 'tb' ? `ThingsBoard bağlı · maketin son ölçümü ${ago} (maket kapalı ya da Wi-Fi'ye bağlı değil)` : 'Veri gelmiyor: kabloyu ve maketi kontrol edin', 'warn');
  else if (state.source === 'usb') setStatus('Maket USB ile bağlı · canlı', 'ok');
  else if (state.source === 'tb') setStatus('ThingsBoard · canlı', 'ok');
}, 500);

// ---------- sesli alarm (maketteki buzzer gibi: kırmızıda 1 sn açık / 1 sn kapalı) ----------
const alarm = {
  ctx: null, on: false, timer: null,
  toggle() {
    this.on = !this.on;
    const b = $('#sound');
    b.setAttribute('aria-pressed', String(this.on));
    b.textContent = `Sesli alarm: ${this.on ? 'açık' : 'kapalı'}`;
    if (this.on) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) { this.ctx ||= new AC(); this.ctx.resume(); }
    }
    this.update(state.level);
  },
  beep(freq, dur) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.ctx.currentTime;
    o.frequency.value = freq; o.type = 'square';
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.ctx.destination); o.start(t); o.stop(t + dur + 0.02);
  },
  update(level) {
    clearInterval(this.timer); this.timer = null;
    if (!this.on || !level) return;
    if (level === 'red') { this.beep(1900, 0.9); this.timer = setInterval(() => this.beep(1900, 0.9), 2000); }
    else if (level === 'yellow') this.beep(1500, 0.12);
  },
};

// ---------- USB (Web Serial) ----------
const feedLine = (line) => {
  const r = parseLine(line);
  if (r) show(r);
};

async function connectUSB() {
  if (!navigator.serial) { $('#unsupported').hidden = false; return; }
  stopDemo();
  let port;
  try {
    port = await navigator.serial.requestPort();
  } catch {
    return;  // kullanıcı pencereyi kapattı
  }
  try {
    await port.open({ baudRate: 115200 });
  } catch (e) {
    setStatus('Port açılamadı: Arduino IDE\'nin seri monitörü açıksa kapatın', 'warn');
    log('Port açılamadı (başka bir program kullanıyor olabilir)', 'red');
    return;
  }
  state.port = port; state.source = 'usb'; state.last = 0;
  setStatus('Maket bağlı · veri bekleniyor', 'ok');
  log('Maket USB ile bağlandı');
  $('#connect').textContent = 'Bağlantıyı kes';
  readLoop(port);
}

async function readLoop(port) {
  const decoder = new TextDecoderStream();
  const done = port.readable.pipeTo(decoder.writable).catch(() => {});
  const reader = decoder.readable.getReader();
  state.reader = reader;
  const feed = lineSplitter(feedLine);
  try {
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      if (value) feed(value);
    }
  } catch {
    /* kablo çekildi ya da bağlantı kesildi */
  } finally {
    reader.releaseLock();
    await done;
    if (state.port === port) disconnected('Bağlantı kesildi');
  }
}

async function disconnectUSB() {
  const port = state.port;
  state.port = null;
  try { await state.reader?.cancel(); } catch { /* yok say */ }
  try { await port?.close(); } catch { /* yok say */ }
  disconnected('Bağlantı kapatıldı');
}

function disconnected(msg) {
  state.source = null; state.port = null;
  setStatus('Maket bağlı değil', 'off');
  $('#connect').textContent = 'Maketi bağla';
  log(msg);
}

if (navigator.serial) {
  navigator.serial.addEventListener('disconnect', (e) => { if (e.target === state.port) disconnected('USB kablosu çıkarıldı'); });
} else {
  $('#unsupported').hidden = false;
}

// ---------- deneme verisi (maket yokken paneli göstermek için; açıkça etiketli) ----------
function startDemo() {
  if (state.source === 'usb' || state.source === 'tb') return;
  stopDemo();
  state.source = 'demo';
  $('#demoBanner').hidden = false;
  document.body.classList.add('is-demo');
  setStatus('Deneme verisi', 'demo');
  $('#demo').textContent = 'Denemeyi durdur';
  log('Deneme verisi başladı (maket bağlı değil)');
  let k = 0;
  // 100 sn'lik senaryo (2 sn'de bir ölçüm): sakin → yemek dumanı (yanlış alarm) → sakin → yangın → söndürme
  const tick = () => {
    k++;
    const ph = k % 75;
    let smoke = 115 + Math.random() * 8, temp = 24 + Math.random() * 0.2, hum = 55 + Math.random() * 0.6, flame = false;
    if (ph >= 8 && ph < 16) smoke += 380 * Math.sin(Math.PI * (ph - 7) / 9) ** 2;        // yemek dumanı
    if (ph >= 28 && ph < 60) {                                                          // yangın
      const s = (ph - 28) * 2;
      smoke += 1400 * (1 - Math.exp(-s / 40));
      temp += 9 * (1 - Math.exp(-s / 70));
      hum -= 9 * (1 - Math.exp(-s / 70));
      flame = s > 36;
    }
    if (ph >= 60) {                                                                     // söndürüldü
      const s = (ph - 60) * 2;
      smoke += 1300 * Math.exp(-s / 25); temp += 8 * Math.exp(-s / 40); hum -= 8 * Math.exp(-s / 40);
    }
    const s1 = Math.round(smoke * 1.6 + 120), s2 = Math.round(smoke * 1.2 + 80);  // maketin ham ADC ölçeğine yakın
    show({ temperature: temp, humidity: hum, smoke: Math.max(s1, s2), smoke1: s1, smoke2: s2, flame,
      flameL: flame ? 180 : 4095, flameR: 4095, sector: flame ? 'SOL' : 'YOK', risk: null, deviceLevel: null });
  };
  tick();
  state.demoTimer = setInterval(tick, 2000);
}
function stopDemo() {
  if (state.source !== 'demo') return;
  clearInterval(state.demoTimer);
  state.source = null;
  $('#demoBanner').hidden = true;
  document.body.classList.remove('is-demo');
  setStatus('Maket bağlı değil', 'off');
  $('#demo').textContent = 'Deneme verisi';
  log('Deneme verisi durdu');
}

// ---------- düğmeler ----------
$('#connect').addEventListener('click', () => (state.source === 'usb' ? disconnectUSB() : connectUSB()));
$('#demo').addEventListener('click', () => (state.source === 'demo' ? stopDemo() : startDemo()));
$('#sound').addEventListener('click', () => alarm.toggle());
$('#full').addEventListener('click', () => {
  const el = document.documentElement;
  try { (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen?.())?.catch?.(() => {}); } catch { /* yok say */ }
});
if (!document.documentElement.requestFullscreen) $('#full').hidden = true;

$('#unsupportedClose')?.addEventListener('click', () => { $('#unsupported').hidden = true; });


// ---------- Yavru baykuş (ÖRNEK SİMÜLASYON / KONSEPT) ----------
// Yavru alarm vermez: alarmı maket verir. Yavru, sentetik veriyle öğrendiği örüntüye göre yorum yapar.
const cub = {
  model: null, year: null, buf: createBuffer(), mood: null, lastSaid: 0, alarmSince: null, alarmOn: false,
  session: { readings: 0, start: null, maxSmoke: null, maxTemp: null, alerts: [], watches: 0, makerRed: 0 }, lastMaker: null,
};
fetch('../data/yavru.json').then((r) => (r.ok ? r.json() : null)).then((y) => {
  if (!y?.model) return;
  cub.model = y.model; cub.year = y;
}).catch(() => {});

function say(text, mood) {
  $('#cubText').textContent = text;
  $('#cub').dataset.mood = mood;
  cub.lastSaid = performance.now();
}

function cubUpdate(r, makerLevel) {
  const now = performance.now();
  const s = cub.session;
  s.readings++; s.start ??= now;
  if (r.smoke !== null) s.maxSmoke = Math.max(s.maxSmoke ?? 0, r.smoke);
  if (r.temperature !== null) s.maxTemp = Math.max(s.maxTemp ?? -99, r.temperature);
  if (makerLevel === 'red' && cub.lastMaker !== 'red') s.makerRed++;
  cub.lastMaker = makerLevel;
  s.durationS = (now - s.start) / 1000;
  if (!cub.model) return;
  cub.buf.push(r, Date.now());
  const f = features(cub.buf);
  const p = probability(cub.model, f);
  const pct = Math.round(p * 100);
  $('#cubBar').style.width = `${pct}%`;
  $('#cubBar').dataset.hot = String(p >= cub.model.threshold);
  $('#cubProb').textContent = `modelin yangın başlangıcı olasılığı %${pct}`;

  // "Yangın başlangıcı" yorumu: eşiğin üstünde en az 10 sn (eğitimdeki 2 ölçüm onayı)
  const above = p >= cub.model.threshold;
  if (above) cub.alarmSince ??= now; else cub.alarmSince = null;
  if (cub.alarmSince !== null && now - cub.alarmSince >= 10000 && !cub.alarmOn) {
    cub.alarmOn = true;
    s.alerts.push({ at: now });
    log('Yavru (konsept): yangın başlangıcına benziyor', makerLevel === 'red' ? 'red' : 'yellow');
  }
  if (!above && cub.alarmOn) cub.alarmOn = false;

  const j = judge(cub.model, f, p, makerLevel);
  if (j.mood === 'watch' && cub.mood !== 'watch') s.watches++;
  // Konuşmayı sınırla: ruh hâli değişince hemen, yoksa en fazla 12 sn'de bir
  if (j.mood !== cub.mood || now - cub.lastSaid > 12000) say(j.text, j.mood);
  cub.mood = j.mood;
}

$('#cubSession').addEventListener('click', () => say(sessionSummary(cub.session), 'calm'));
$('#cubYear').addEventListener('click', () => {
  const y = cub.year;
  if (!y) { say('Eğitim bilgilerim yüklenemedi.', 'calm'); return; }
  say(yearSummary(y), 'calm');
  const d = y.data;
  $('#yearText').textContent = yearSummary(y);
  const q = d.quarantine.reduce((t, x) => t + x.n, 0);
  $('#yearData').textContent = `Sentetik veri: ${d.rows.toLocaleString('tr-TR')} satır (5 sn'de bir), `
    + `${d.events.fire ?? 0} simüle yangın, ${d.events.nuisance ?? 0} yanlış alarm kaynağı (yemek dumanı, toz, egzoz), `
    + `${d.events.glare ?? 0} güneş yansıması; ${q.toLocaleString('tr-TR')} hatalı ölçüm karantinaya ayrıldı. `
    + 'Ortam sıcaklığı ve nemi gerçek Manavgat hava verisi, sensör ölçekleri gerçek maketten; olaylar simülasyondur. '
    + 'Kod: pipeline/simulate.py ve pipeline/yavru.py (GitHub).';
  const rows = hist.rows();
  const tr = document.createElement('tr');
  if (rows.length) {
    const e = evaluateReal(cub.model, rows);
    [e.readings.toLocaleString('tr-TR'), e.makerFires, `${e.agreed} / ${e.makerFires}`, e.cubOnly].forEach((v) => {
      const td = document.createElement('td'); td.textContent = String(v); tr.append(td);
    });
    $('#realNote').textContent = 'Maketin ThingsBoard\'daki bütün gerçek kayıtları, yavrunun modeli tarayıcıda bu kayıtların üzerinden geçirilerek hesaplandı. '
      + 'Maketin alarmı alev sensörüne dayanır (0,5 sn\'de bir okunur); yavru ise duman ve ısınma örüntüsü arar. '
      + 'Bu yüzden duman ve ısınma olmayan kısa alev testlerinde ikisinin farklı sonuç vermesi şaşırtıcı değildir.';
  } else {
    const td = document.createElement('td'); td.colSpan = 4; td.textContent = 'Gerçek kayıtlar henüz yüklenmedi (ThingsBoard\'a ulaşılamadı).'; tr.append(td);
    $('#realNote').textContent = '';
  }
  $('#yearRows').replaceChildren(tr);
  $('#year').hidden = false;
  $('#year').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});


// ---------- ThingsBoard (Wi-Fi): maket ThingsBoard'a MQTT ile gönderir, site oradan okur ----------
// Herkese açık (public) müşteri girişi yalnızca OKUMA izni verir; şifre ya da cihaz anahtarı yok.
const tb = { ws: null, poll: null, flat: {}, lastTs: 0, token: null };

const tbToken = () => tbLogin(true);

function tbApply(data) {
  tb.flat = fromTelemetry(data, tb.flat);
  if (!tb.flat.__ts || tb.flat.__ts === tb.lastTs) return;   // yeni ölçüm yoksa gösterme
  tb.lastTs = tb.flat.__ts;
  const r = fromObject(tb.flat);
  if (!r) return;
  const age = Math.max(0, (Date.now() - tb.flat.__ts) / 1000);
  show(r);
  state.last = performance.now() - age * 1000;   // "son ölçüm" ölçümün kendi zamanına göre
  hist.addLive(tb.flat);
}

async function tbPoll() {
  tbApply(await tbTimeseries());
}

async function connectTB() {
  stopDemo();
  if (state.source === 'usb') await disconnectUSB();
  setStatus('ThingsBoard\'a bağlanılıyor…', 'warn');
  try {
    tb.token = await tbToken();
  } catch (e) {
    setStatus('ThingsBoard\'a bağlanılamadı (internet bağlantısını kontrol edin)', 'warn');
    log('ThingsBoard girişi başarısız', 'red');
    return;
  }
  state.source = 'tb'; state.last = 0; tb.flat = {}; tb.lastTs = 0;
  $('#tbConnect').textContent = 'ThingsBoard\'ı kapat';
  log('ThingsBoard\'a bağlandı (Wi-Fi üzerinden, sadece okuma)');
  await tbPoll().catch(() => {});   // son değerleri hemen göster
  try {
    const ws = new WebSocket(`wss://${TB.host}/api/ws`);
    tb.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({
      authCmd: { cmdId: 0, token: tb.token },
      cmds: [{ type: 'TIMESERIES', entityType: 'DEVICE', entityId: TB.deviceId, scope: 'LATEST_TELEMETRY', cmdId: 10, keys: TB.keys.join(',') }],
    }));
    ws.onmessage = (e) => {
      try { const m = JSON.parse(e.data); if (m.data) tbApply(m.data); } catch { /* yok say */ }
    };
    ws.onclose = () => { if (state.source === 'tb' && tb.ws === ws) startPolling(); };
    // Bağlantı 90 sn hareketsiz kalınca kapanır: arada boş bir komut gönder
    tb.keepAlive = setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ cmds: [] })); }, 30000);
  } catch {
    startPolling();
  }
}

function startPolling() {
  if (tb.poll || state.source !== 'tb') return;
  log('Canlı kanal kapandı, 2 sn\'de bir sorgulamaya geçildi');
  tb.poll = setInterval(() => tbPoll().catch(() => {}), 2000);
}

function disconnectTB() {
  const ws = tb.ws; tb.ws = null;
  try { ws?.close(); } catch { /* yok say */ }
  clearInterval(tb.poll); tb.poll = null; clearInterval(tb.keepAlive);
  state.source = null;
  setStatus('Maket bağlı değil', 'off');
  $('#tbConnect').textContent = 'ThingsBoard (Wi-Fi)';
  log('ThingsBoard bağlantısı kapatıldı');
}

$('#tbConnect').addEventListener('click', () => (state.source === 'tb' ? disconnectTB() : connectTB()));

const hist = createHistory(document.getElementById('hist'));
