// Canlı panel: maketteki ESP32'yi USB üzerinden (Web Serial) okur, değerleri ve maketin
// kararını gerçek zamanlı gösterir. Maket yoksa açıkça etiketlenmiş deneme verisi üretir.
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import { parseLine, assess, lineSplitter } from './canli-parse.js';

const $ = (s) => document.querySelector(s);
const LEVEL_TEXT = { green: 'NORMAL', yellow: 'DİKKAT', red: 'ALARM' };
const LEVEL_LED = { green: 'Yeşil LED yanıyor', yellow: 'Sarı LED · kısa bip', red: 'Kırmızı LED · sürekli buzzer' };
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

function setTile(id, text, level) {
  const t = document.getElementById(id);
  t.querySelector('.v').textContent = text;
  t.dataset.level = level || '';
}

function show(r) {
  state.last = performance.now();
  const a = assess(r);
  const col = { green: '#3dbe6b', yellow: '#f2c14e', red: '#e5484d' };

  if (r.temperature !== null) {
    setTile('tTemp', r.temperature.toFixed(1).replace('.', ','), r.temperature > 45 ? 'red' : r.temperature >= 35 ? 'yellow' : 'green');
    spark('tTemp', r.temperature, 60, '#f2b48c');
  }
  if (r.humidity !== null) {
    setTile('tHum', Math.round(r.humidity), '');
    spark('tHum', r.humidity, 100, '#8bbbc0');
  }
  if (r.smoke !== null) {
    setTile('tSmoke', Math.round(r.smoke), r.smoke > 800 ? 'red' : r.smoke >= 300 ? 'yellow' : 'green');
    spark('tSmoke', r.smoke, Math.max(1000, ...series.tSmoke.map((v) => v || 0)), '#dce3dd');
  }
  if (r.flame !== null) {
    setTile('tFlame', r.flame ? 'VAR' : 'YOK', r.flame ? 'red' : 'green');
    spark('tFlame', r.flame ? 1 : 0, 1, '#e5484d');
    if (state.flame !== null && r.flame !== state.flame) log(r.flame ? 'Alev algılandı' : 'Alev kayboldu', r.flame ? 'red' : '');
    state.flame = r.flame;
  }

  document.body.dataset.level = a.level;
  $('#levelName').textContent = LEVEL_TEXT[a.level];
  $('#levelReason').textContent = a.reasons.length ? a.reasons.join(' · ') : 'Tüm değerler eşiklerin altında.';
  $('#levelSource').textContent = `${LEVEL_LED[a.level]}${a.fromDevice ? ' · seviyeyi maket belirledi' : ' · seviye eşiklerden hesaplandı'}`;
  $('#levelBox').style.setProperty('--c', col[a.level]);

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
  $('#lastSeen').textContent = `Son veri ${s < 1 ? 'az önce' : s.toFixed(0) + ' sn önce'}`;
  if (state.source && s > 5) setStatus('Veri gelmiyor: kabloyu ve maketi kontrol edin', 'warn');
  else if (state.source === 'usb') setStatus('Maket bağlı · canlı', 'ok');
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
  if (state.source === 'usb') return;
  stopDemo();
  state.source = 'demo';
  $('#demoBanner').hidden = false;
  document.body.classList.add('is-demo');
  setStatus('Deneme verisi', 'demo');
  $('#demo').textContent = 'Denemeyi durdur';
  log('Deneme verisi başladı (maket bağlı değil)');
  let k = 0;
  const tick = () => {
    k++;
    const phase = k % 40;  // 80 sn'lik senaryo: normal → duman → alev → geri dönüş
    const smoke = phase < 10 ? 120 + Math.random() * 40 : phase < 20 ? 200 + (phase - 10) * 80 : phase < 28 ? 950 : 950 - (phase - 28) * 75;
    const flame = phase >= 22 && phase < 26;
    const temp = 27 + (phase >= 20 && phase < 30 ? 6 : 0) + Math.random() * 0.4;
    show({ temperature: temp, humidity: 48 - (phase >= 20 && phase < 30 ? 10 : 0) + Math.random(), smoke: Math.max(90, smoke), flame, deviceLevel: null });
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
