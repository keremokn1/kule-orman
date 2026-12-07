// Simülasyon / öngörü sayfası. ÖRNEK SİMÜLASYON / KONSEPT: buradaki hiçbir grafik gerçek ölçüm değildir.
// Tek gerçek girdi: risk göstergesinin başlangıç değerleri (maketin ThingsBoard'daki son sıcaklık ve nemi).
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/instrument-serif/400.css';
import { tbTimeseries } from './tb-client.js';
import { ffwi, emc, spread, volume, INTERVALS, SAMPLE_MESSAGE } from './simulasyon-model.js';

const $ = (s) => document.querySelector(s);
const nf = (v, d = 0) => Number(v).toLocaleString('tr-TR', { maximumFractionDigits: d, minimumFractionDigits: d });
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.append(e);
  return e;
};

// ---------- küçük çizgi grafiği (tek eksen, crosshair + değer kutusu) ----------
function lineChart(host, { series, x, xFmt, yFmt, yTitle }) {
  host.replaceChildren();
  const W = Math.max(280, host.clientWidth), narrow = W < 560, H = narrow ? 240 : 220, ML = 56, MR = 14, MT = narrow ? 46 : 30, MB = 26, LY = narrow ? 32 : 14;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': yTitle }, host);
  const maxY = Math.max(1, ...series.flatMap((s) => s.values)) * 1.08;
  const X = (i) => ML + (i / Math.max(1, x.length - 1)) * (W - ML - MR);
  const Y = (v) => MT + (1 - v / maxY) * (H - MT - MB);
  el('text', { x: 0, y: 14, class: 'h-title' }, svg).textContent = yTitle;
  for (let i = 0; i <= 3; i++) {
    const v = (maxY * i) / 3;
    el('line', { x1: ML, x2: W - MR, y1: Y(v), y2: Y(v), class: 'h-grid' }, svg);
    el('text', { x: ML - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'h-axis' }, svg).textContent = yFmt(v);
  }
  const n = Math.min(narrow ? 3 : 6, x.length - 1);
  for (let k = 0; k <= n; k++) {
    const i = Math.round((k / n) * (x.length - 1));
    el('text', { x: X(i), y: H - 6, 'text-anchor': k === 0 ? 'start' : k === n ? 'end' : 'middle', class: 'h-axis' }, svg).textContent = xFmt(x[i]);
  }
  let lx = W - MR;
  for (const s of series.slice().reverse()) {
    const w = s.name.length * 6.7;
    el('text', { x: lx, y: LY, 'text-anchor': 'end', class: 'h-leg' }, svg).textContent = s.name;
    el('line', { x1: lx - w - 18, x2: lx - w - 4, y1: LY - 4, y2: LY - 4, stroke: s.color, 'stroke-width': 3, 'stroke-dasharray': s.dash || '' }, svg);
    lx -= w + 30;
  }
  for (const s of series) {
    el('path', { d: s.values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(''), fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-dasharray': s.dash || '' }, svg);
  }
  const cross = el('line', { y1: MT, y2: H - MB, class: 'h-cross', visibility: 'hidden' }, svg);
  let tip = host.querySelector('.lv-tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'lv-tip'; tip.hidden = true; host.append(tip); }
  host.onpointermove = (ev) => {
    const r = host.getBoundingClientRect(), px = ev.clientX - r.left;
    if (px < ML || px > W - MR) { host.onpointerleave(); return; }
    const i = Math.round(((px - ML) / (W - ML - MR)) * (x.length - 1));
    cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.setAttribute('visibility', 'visible');
    tip.replaceChildren();
    const row = (a, b) => { const d = document.createElement('div'); const s1 = document.createElement('span'); s1.textContent = a; const s2 = document.createElement('b'); s2.textContent = b; d.append(s1, s2); tip.append(d); };
    row(xFmt(x[i]), '');
    series.forEach((s) => row(s.name, yFmt(s.values[i])));
    tip.hidden = false;
    tip.style.left = `${Math.min(px + 14, r.width - tip.offsetWidth - 4)}px`;
    tip.style.top = '30px';
  };
  host.onpointerleave = () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; };
}

// ---------- 1 · Kuraklık ve tutuşma riski ----------
const real = { t: null, h: null, ts: null };
function updateRisk() {
  const t = +$('#tIn').value, h = +$('#hIn').value, w = +$('#wIn').value;
  $('#tOut').value = `${nf(t, 1)} °C`; $('#hOut').value = `%${nf(h, 1)}`; $('#wOut').value = `${w} km/sa`;
  const f = ffwi(t, h, w), m = emc(t, h);
  $('#ffwi').textContent = nf(f, 1);
  $('#ffwiBar').style.width = `${Math.min(100, f)}%`;
  const band = f >= 50 ? 'extreme' : f >= 30 ? 'high' : f >= 15 ? 'mid' : 'low';
  $('#gauge').dataset.band = band;
  $('#ffwiText').textContent = {
    low: 'Düşük: ince yanıcılar nemli, tutuşma zor.',
    mid: 'Orta: kuru otlar tutuşabilir, rüzgâr artarsa risk yükselir.',
    high: 'Yüksek riskli saat (FFWI ≥ 30): veri hattındaki modelin "yüksek risk" eşiğinin üstünde.',
    extreme: 'Çok yüksek: küçük bir kıvılcım hızla büyüyebilir.',
  }[band];
  $('#emcText').textContent = `Ölü ince yanıcıların denge nemi ≈ %${nf(m, 1)} (kurudukça tutuşma kolaylaşır).`;
  const isReal = real.t !== null && Math.abs(t - real.t) < 0.05 && Math.abs(h - real.h) < 0.05;
  $('#srcLine').dataset.kind = isReal ? 'real' : 'manual';
  if (real.t !== null) {
    $('#srcLine').textContent = isReal
      ? `Sıcaklık ve nem: GERÇEK SENSÖR (maketin ThingsBoard'daki son ölçümü, ${new Date(real.ts).toLocaleString('tr-TR')}). Rüzgâr: varsayım.`
      : 'Değerler elle değiştirildi: şu an gerçek ölçüm gösterilmiyor.';
  }
}
['#tIn', '#hIn', '#wIn'].forEach((s) => $(s).addEventListener('input', updateRisk));
$('#resetReal').addEventListener('click', () => {
  if (real.t === null) return;
  $('#tIn').value = real.t; $('#hIn').value = real.h; updateRisk();
});
tbTimeseries().then((d) => {
  const t = Number(d.temperature?.[0]?.value), h = Number(d.humidity?.[0]?.value);
  if (!Number.isFinite(t) || !Number.isFinite(h) || d.dht_ok?.[0]?.value === 'false') throw new Error('veri yok');
  Object.assign(real, { t, h, ts: d.temperature[0].ts });
  $('#tIn').value = t; $('#hIn').value = h;
  updateRisk();
}).catch(() => {
  $('#srcLine').textContent = 'ThingsBoard\'a ulaşılamadı: değerler elle ayarlanabilir (gerçek ölçüm değil).';
  $('#srcLine').dataset.kind = 'manual';
  updateRisk();
});
updateRisk();

// ---------- 2 · Düğüm senaryosu ----------
function updateNodes() {
  const nodes = +$('#nIn').value, iv = INTERVALS[+$('#iIn').value];
  $('#nOut').value = nf(nodes); $('#nodeLead').textContent = nf(nodes); $('#iOut').value = iv.label;
  const v = volume(nodes, iv.s);
  $('#mDay').textContent = v.msgsDay >= 1e9 ? `${nf(v.msgsDay / 1e9, 2)} milyar` : `${nf(v.msgsDay / 1e6, 1)} milyon`;
  $('#gbDay').textContent = `${nf(v.rawGBDay, 0)} GB`;
  $('#tbYear').textContent = `${nf(v.rawTBYear, 1)} TB`;
  $('#pqYear').textContent = `${nf(v.pqTBYear, 2)} TB`;
  const months = Array.from({ length: 13 }, (_, i) => i);
  lineChart($('#volChart'), {
    x: months, xFmt: (m) => (m === 0 ? 'başlangıç' : `${m}. ay`), yFmt: (t) => `${nf(t, t < 10 ? 1 : 0)} TB`, yTitle: 'Biriken veri (TB)',
    series: [
      { name: 'Ham JSON', color: '#338ced', values: months.map((m) => (v.rawTBYear * m) / 12) },
      { name: 'Parquet + ZSTD', color: '#e76624', values: months.map((m) => (v.pqTBYear * m) / 12) },
    ],
  });
  $('#volNote').textContent = `Hesap: düğüm × (86.400 sn ÷ ${iv.s} sn) mesaj/gün. Mesaj boyutu, maketin kodundaki telemetri mesajının bir örneğinden ölçüldü (${SAMPLE_MESSAGE.length} bayt). `
    + `Parquet + ZSTD boyutu, bu projenin 6,3 milyon satırlık simülasyonunda ölçülen sıkıştırmadan (satır başına ~${nf(v.pqBytesPerRow, 1)} bayt) ölçeklendi. `
    + 'Gerçek bir dağıtımda ağ, pil ve LoRa/hücresel kapsama gibi kısıtlar bu varsayımları değiştirir.';
}
['#nIn', '#iIn'].forEach((s) => $(s).addEventListener('input', updateNodes));
updateNodes();

// ---------- 3 · Yayılma ----------
const COLS = 96, ROWS = 60;
let anim = null;
function spreadParams() {
  const p = { wind: +$('#swIn').value, dir: +$('#sdIn').value, rh: +$('#shIn').value, response: +$('#srIn').value };
  $('#swOut').value = `${p.wind} km/sa`;
  $('#sdOut').value = `${['K', 'KD', 'D', 'GD', 'G', 'GB', 'B', 'KB'][Math.round(p.dir / 45) % 8]} (${p.dir}°)`;
  $('#shOut').value = `%${p.rh}`; $('#srOut').value = `${p.response} dk`;
  return p;
}
function runSpread() {
  cancelAnimationFrame(anim);
  const p = spreadParams();
  const free = spread({ cols: COLS, rows: ROWS, steps: 120, ...p, response: null, seed: 7 });
  const early = spread({ cols: COLS, rows: ROWS, steps: 120, ...p, seed: 7 });
  const c = $('#spreadMap'), g = c.getContext('2d');
  const cw = c.width / COLS, ch = c.height / ROWS;
  let k = 0;
  const frame = () => {
    g.fillStyle = '#10221a'; g.fillRect(0, 0, c.width, c.height);
    const a = free.frames[k], b = early.frames[k];
    for (let i = 0; i < a.length; i++) {
      const x = (i % COLS) * cw, y = Math.floor(i / COLS) * ch;
      let col = null;
      if (a[i] === 3) col = '#2b3a32';                         // yanmaz (kaya, yol)
      else if (b[i] === 1) col = '#ffb347';                    // müdahaleli: yanıyor
      else if (b[i] === 2) col = '#8a2f26';                    // müdahaleli: yandı
      else if (a[i] === 1) col = '#e7662488';                  // müdahalesiz olsaydı: yanıyor
      else if (a[i] === 2) col = '#4a3328';                    // müdahalesiz olsaydı: yandı
      if (col) { g.fillStyle = col; g.fillRect(x, y, cw, ch); }
    }
    $('#spreadNow').textContent = `${k}. dakika · ${p.response}. dakikada müdahaleyle ${nf(early.burned[k])} ha · müdahale olmasaydı ${nf(free.burned[k])} ha`;
    if (++k < free.frames.length) anim = requestAnimationFrame(frame);
  };
  frame();
  lineChart($('#spreadChart'), {
    x: free.burned.map((_, i) => i), xFmt: (m) => `${m}. dk`, yFmt: (v) => `${nf(v)} ha`, yTitle: 'Yanan alan (simülasyon, hektar)',
    series: [
      { name: 'Müdahale yok', color: '#e76624', values: free.burned },
      { name: `${p.response}. dakikada müdahale`, color: '#338ced', values: early.burned },
    ],
  });
}
['#swIn', '#sdIn', '#shIn', '#srIn'].forEach((s) => $(s).addEventListener('input', spreadParams));
$('#spreadRun').addEventListener('click', runSpread);
runSpread();

let rz;
addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { updateNodes(); runSpread(); }, 200); });
