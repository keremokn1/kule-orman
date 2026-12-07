// Canlı sayfadaki "Gerçek geçmiş" bölümü: ThingsBoard'daki gerçek maket ölçümlerini
// test oturumlarına ayırır ve sıcaklık, nem, duman, alev grafiklerini çizer. Sıfır simülasyon.
import { tbTimeseries } from './tb-client.js';
import { toRows, normalize, splitSessions, describe, nearestIndex, toCSV } from './canli-history-data.js';

const NS = 'http://www.w3.org/2000/svg';
const HOUR = 3600 * 1000;
const STATUS = {
  GUVENLI: { label: 'Güvenli', color: 'var(--green)' },
  YUKSEK_RISK: { label: 'Yüksek risk', color: 'var(--yellow)' },
  YANGIN: { label: 'Yangın', color: 'var(--red)' },
};
const C1 = '#338ced', C2 = '#e76624';   // iki seri: mavi / turuncu (renk körlüğü testinden geçti)
const CHARTS = [
  { id: 'temp', title: 'Sıcaklık (°C)', unit: '°C', series: [{ key: 'temperature', name: 'DHT22', color: C1 }], threshold: 40, thrText: 'yüksek risk > 40 °C', pad: 1 },
  { id: 'hum', title: 'Bağıl nem (%)', unit: '%', series: [{ key: 'humidity', name: 'DHT22', color: C1 }], pad: 2 },
  { id: 'smoke', title: 'Duman (MQ-2, ham 0–4095)', unit: '', series: [{ key: 'smoke1', name: 'Bölge 1', color: C1 }, { key: 'smoke2', name: 'Bölge 2', color: C2 }], threshold: 1200, thrText: 'yüksek risk > 1200', floor0: true },
  { id: 'flame', title: 'Alev sensörü (ham; düşük = alev)', unit: '', series: [{ key: 'flame_left', name: 'Sol', color: C1 }, { key: 'flame_right', name: 'Sağ', color: C2 }], threshold: 2500, thrText: '2500 altı = alev → YANGIN', fixed: [0, 4095] },
];

const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.append(e);
  return e;
};
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
const fmtDate = (ts) => new Date(ts).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtNum = (v, d = 0) => (v === null || v === undefined ? '–' : Number(v).toFixed(d).replace('.', ','));
const dur = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${Math.max(1, m)} dk` : `${Math.floor(m / 60)} sa ${m % 60} dk`; };

// Sağa yaslı lejant: renk işareti + isim (renk tek başına anlam taşımaz)
function legend(svg, items, right, yRow) {
  let lx = right;
  for (const it of items.slice().reverse()) {
    const w = it.label.length * 6.7;
    el('text', { x: lx, y: yRow, 'text-anchor': 'end', class: 'h-leg' }, svg).textContent = it.label;
    if (it.line) el('line', { x1: lx - w - 18, x2: lx - w - 4, y1: yRow - 4, y2: yRow - 4, stroke: it.color, 'stroke-width': 3 }, svg);
    else el('rect', { x: lx - w - 15, y: yRow - 9, width: 10, height: 10, rx: 2, fill: it.color }, svg);
    lx -= w + 30;
  }
}

export function createHistory(root) {
  const $ = (s) => root.querySelector(s);
  const st = { all: [], sessions: [], view: null, rows: [], live: [] };

  async function load() {
    $('#histState').textContent = 'ThingsBoard\'dan gerçek ölçümler alınıyor…';
    try {
      const now = Date.now();
      const data = await tbTimeseries({ startTs: String(now - 60 * 24 * HOUR), endTs: String(now), limit: '5000', orderBy: 'DESC', agg: 'NONE' });
      st.all = toRows(data);
    } catch {
      $('#histState').textContent = 'ThingsBoard\'a ulaşılamadı. İnternet bağlantısını kontrol edip "Yenile"ye basın.';
      return;
    }
    st.sessions = splitSessions(st.all);
    renderSummary();
    renderChips();
    const hour = st.all.filter((r) => r.ts >= Date.now() - HOUR);
    if (hour.length > 10) select('hour');
    else if (st.sessions.length) select(st.sessions.length - 1);
    else $('#histState').textContent = 'ThingsBoard\'da henüz ölçüm yok.';
  }

  function renderSummary() {
    const a = st.all, s = st.sessions, d = describe(a);
    if (!a.length) return;
    $('#histSummary').textContent =
      `ThingsBoard'da kayıtlı ${a.length.toLocaleString('tr-TR')} gerçek ölçüm (her biri 12 değer, 2 sn arayla) · ` +
      `${s.length} test oturumu · ${fmtDate(a[0].ts)} – ${fmtDate(a.at(-1).ts)} · ` +
      `maketin kararları: ${d.counts.GUVENLI} güvenli, ${d.counts.YUKSEK_RISK} yüksek risk, ${d.counts.YANGIN} yangın` +
      (a.length >= 5000 ? ' · (son 5000 ölçüm gösteriliyor)' : '');
  }

  function renderChips() {
    const box = $('#histChips');
    box.replaceChildren();
    const mk = (key, text, title) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'lv-chip'; b.dataset.key = key; b.textContent = text; b.title = title || '';
      b.addEventListener('click', () => select(key === 'hour' ? 'hour' : Number(key)));
      box.append(b);
    };
    mk('hour', 'Son 1 saat (canlı)');
    st.sessions.map((s, i) => [s, i]).reverse().forEach(([s, i]) => {
      const fire = s.counts.YANGIN ? ` · ${s.counts.YANGIN} yangın ölçümü` : '';
      mk(String(i), `${fmtDate(s.start)} · ${dur(s.end - s.start)}${fire}`, `${s.n} ölçüm`);
    });
  }

  function select(key) {
    st.view = key;
    root.querySelectorAll('.lv-chip').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.key === String(key))));
    if (key === 'hour') {
      const from = Date.now() - HOUR;
      st.rows = [...st.all, ...st.live].filter((r) => r.ts >= from);
      $('#histState').textContent = st.rows.length
        ? `Son 1 saatte ${st.rows.length} gerçek ölçüm. ThingsBoard'a bağlıyken yeni ölçümler buraya eklenir.`
        : 'Son 1 saatte ölçüm yok: maket şu an kapalı ya da Wi-Fi\'ye bağlı değil. Aşağıdan geçmiş bir test oturumu seçin.';
    } else {
      const s = st.sessions[key];
      st.rows = s.rows;
      const parts = [`${s.n} ölçüm`, `en yüksek duman ${fmtNum(s.maxSmoke)}`];
      if (s.maxTemp !== null) parts.push(`en yüksek sıcaklık ${fmtNum(s.maxTemp, 1)} °C`);
      if (s.minHum !== null) parts.push(`en düşük nem %${fmtNum(s.minHum)}`);
      parts.push(s.counts.YANGIN ? `alev ${s.counts.YANGIN} ölçümde görüldü` : 'alev görülmedi');
      $('#histState').textContent = `Test oturumu ${fmtDate(s.start)}: ${parts.join(' · ')}.`;
    }
    draw();
  }

  // ---------- çizim ----------
  function draw() {
    const host = $('#histCharts');
    const tip = $('#histTip');
    host.replaceChildren(tip);
    tip.hidden = true;
    const rows = st.rows;
    if (rows.length < 2) return;
    const W = Math.max(280, host.clientWidth), narrow = W < 560, ML = 46, MR = 12, MT = narrow ? 34 : 22, H = 112 + MT, MB = 6;
    const legY = narrow ? 28 : 13;
    const t0 = rows[0].ts, t1 = rows.at(-1).ts;
    const x = (ts) => ML + ((ts - t0) / Math.max(1, t1 - t0)) * (W - ML - MR);
    const svgs = [];

    // Maketin kararı şeridi
    const SH = narrow ? 54 : 40, SY = SH - 22;
    const strip = el('svg', { viewBox: `0 0 ${W} ${SH}`, width: W, height: SH, role: 'img', 'aria-label': 'Maketin her ölçümdeki kararı' }, host);
    el('text', { x: 0, y: 12, class: 'h-title' }, strip).textContent = 'Maketin kararı';
    for (let i = 0; i < rows.length; i++) {
      const s = STATUS[rows[i].status];
      if (!s) continue;
      const xa = x(rows[i].ts), xb = i + 1 < rows.length && rows[i + 1].ts - rows[i].ts < 10000 ? x(rows[i + 1].ts) : xa + 2;
      el('rect', { x: xa, y: SY, width: Math.max(1, xb - xa), height: 14, fill: s.color }, strip);
    }
    legend(strip, ['GUVENLI', 'YUKSEK_RISK', 'YANGIN'].map((k) => ({ label: STATUS[k].label, color: STATUS[k].color })), W - MR, legY);
    svgs.push({ svg: strip });

    CHARTS.forEach((c, ci) => {
      const last = ci === CHARTS.length - 1;
      const h = H + (last ? 20 : 0);
      const vals = rows.flatMap((r) => c.series.map((s) => r[s.key])).filter((v) => v !== null);
      const svg = el('svg', { viewBox: `0 0 ${W} ${h}`, width: W, height: h, role: 'img', 'aria-label': `${c.title} grafiği` }, host);
      el('text', { x: 0, y: 13, class: 'h-title' }, svg).textContent = c.title;
      if (!vals.length) {
        el('text', { x: ML, y: 60, class: 'h-axis' }, svg).textContent = 'Bu aralıkta okunamadı (sensör hatası)';
        svgs.push({ svg }); return;
      }
      let lo = Math.min(...vals), hi = Math.max(...vals);
      if (c.fixed) [lo, hi] = c.fixed;
      else {
        if (c.floor0) lo = 0;
        if (c.threshold && hi > c.threshold * 0.85) hi = Math.max(hi, c.threshold * 1.08);
        lo -= c.pad || 0; hi += c.pad || (hi - lo) * 0.08 || 1;
      }
      const y = (v) => MT + (1 - (v - lo) / (hi - lo)) * (H - MT - MB);
      // ızgara ve eksen
      for (let i = 0; i <= 2; i++) {
        const v = lo + ((hi - lo) * i) / 2, yy = y(v);
        el('line', { x1: ML, x2: W - MR, y1: yy, y2: yy, class: 'h-grid' }, svg);
        el('text', { x: ML - 6, y: yy + 4, 'text-anchor': 'end', class: 'h-axis' }, svg).textContent = fmtNum(v, hi - lo < 10 ? 1 : 0);
      }
      if (c.threshold !== undefined) {
        if (c.threshold >= lo && c.threshold <= hi) {
          const ty = y(c.threshold);
          el('line', { x1: ML, x2: W - MR, y1: ty, y2: ty, class: 'h-thr' }, svg);
          el('text', { x: W - MR, y: ty - 4, 'text-anchor': 'end', class: 'h-axis' }, svg).textContent = c.thrText;
        } else {
          el('text', { x: W - MR, y: legY, 'text-anchor': 'end', class: 'h-axis' }, svg).textContent = `${c.thrText} · ulaşılmadı`;
        }
      }
      // seriler: 10 sn'den uzun boşlukta çizgi kırılır
      for (const s of c.series) {
        let d = '', pen = false, prevTs = null;
        for (const r of rows) {
          const v = r[s.key];
          if (v === null || (prevTs !== null && r.ts - prevTs > 10000)) pen = false;
          if (v !== null) { d += `${pen ? 'L' : 'M'}${x(r.ts).toFixed(1)},${y(v).toFixed(1)}`; pen = true; }
          prevTs = r.ts;
        }
        el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg);
      }
      if (c.series.length > 1) legend(svg, c.series.map((x2) => ({ label: x2.name, color: x2.color, line: true })), W - MR, legY);
      if (last) {
        const n = Math.max(2, Math.min(6, Math.floor(W / 140)));
        for (let i = 0; i <= n; i++) {
          const ts = t0 + ((t1 - t0) * i) / n;
          el('text', { x: x(ts), y: h - 4, 'text-anchor': i === 0 ? 'start' : i === n ? 'end' : 'middle', class: 'h-axis' }, svg).textContent = fmtTime(ts);
        }
      }
      svgs.push({ svg, c, y });
    });

    // Fareyle üzerine gelince: tüm grafiklerde aynı anda dikey çizgi + değer kutusu
    const marks = svgs.map(({ svg }) => el('line', { y1: 0, y2: 400, class: 'h-cross', visibility: 'hidden' }, svg));
    const move = (ev) => {
      const rect = host.getBoundingClientRect();
      const px = ev.clientX - rect.left;
      if (px < ML || px > W - MR) { leave(); return; }
      const ts = t0 + ((px - ML) / (W - ML - MR)) * (t1 - t0);
      const r = rows[nearestIndex(rows, ts)];
      const xx = x(r.ts);
      marks.forEach((m) => { m.setAttribute('x1', xx); m.setAttribute('x2', xx); m.setAttribute('visibility', 'visible'); });
      tip.hidden = false;
      tip.replaceChildren();
      const line = (a, b) => { const p = document.createElement('div'); const s1 = document.createElement('span'); s1.textContent = a; const s2 = document.createElement('b'); s2.textContent = b; p.append(s1, s2); tip.append(p); };
      line(new Date(r.ts).toLocaleTimeString('tr-TR'), STATUS[r.status]?.label ?? '–');
      line('Sıcaklık', `${fmtNum(r.temperature, 1)} °C`);
      line('Nem', `%${fmtNum(r.humidity)}`);
      line('Duman B1 / B2', `${fmtNum(r.smoke1)} / ${fmtNum(r.smoke2)}`);
      line('Alev sol / sağ', `${fmtNum(r.flame_left)} / ${fmtNum(r.flame_right)}`);
      if (r.risk_score !== null) line('Risk skoru', `${fmtNum(r.risk_score)}/100`);
      const left = Math.min(px + 14, rect.width - tip.offsetWidth - 4);
      tip.style.left = `${left < px - 10 ? px - tip.offsetWidth - 14 : left}px`;
      tip.style.top = `${Math.max(0, ev.clientY - rect.top - 40)}px`;
    };
    const leave = () => { marks.forEach((m) => m.setAttribute('visibility', 'hidden')); tip.hidden = true; };
    host.onpointermove = move;
    host.onpointerleave = leave;
  }

  // ThingsBoard'a canlı bağlıyken gelen her yeni ölçüm "Son 1 saat" görünümüne eklenir
  let pending = null;
  function addLive(flat) {
    const r = normalize(flat);
    if (!r.ts || st.live.some((l) => l.ts === r.ts) || st.all.some((l) => l.ts === r.ts)) return;
    st.live.push(r);
    if (st.view === 'hour' && !pending) pending = setTimeout(() => { pending = null; select('hour'); }, 1500);
  }

  $('#histReload').addEventListener('click', () => { st.live = []; load(); });
  $('#histCsv').addEventListener('click', () => {
    if (!st.rows.length) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([toCSV(st.rows)], { type: 'text/csv' }));
    a.download = `kule-gercek-olcum-${new Date(st.rows[0].ts).toISOString().slice(0, 16).replace(':', '')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  let rz = null;
  new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(draw, 150); }).observe($('#histCharts'));

  load();
  return { addLive, rows: () => st.all };
}
