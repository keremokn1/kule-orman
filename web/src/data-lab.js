// "Gerçek veri" bölümü: veri hattının ürettiği data/summary.json dosyasını okur ve çizer.
// Ayrıca Bilge'nin veri sorularını ve simülatördeki model olasılığını sağlar.
import './data-lab.css';
import { projectConfig } from './config.js';

const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const DAYS = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
const BAND_COLOR = { 'Düşük': 'var(--green)', 'Orta': 'var(--yellow)', 'Yüksek': '#f08a4b', 'Çok yüksek': 'var(--red)' };

const $ = s => document.querySelector(s);
// Dışarıdan gelen (summary.json) her metin HTML'e girmeden önce kaçışlanır: XSS'e karşı.
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = v => (Number.isFinite(Number(v)) ? Number(v) : 0); // sayı olmayan değer stile/hesaba giremez
const safeUrl = u => (/^https:\/\/[^\s"'<>]+$/.test(u || '') ? u : '');

// Güvenli HTML şablonu: html`...` içine giren HER değer otomatik kaçışlanır.
// Yalnızca başka bir html`...` sonucu (veya onların dizisi) olduğu gibi eklenir.
class SafeHTML { constructor(value) { this.value = value; } }
const toHTML = v => (v instanceof SafeHTML ? v.value : Array.isArray(v) ? v.map(toHTML).join('') : esc(v));
const html = (strings, ...values) =>
  new SafeHTML(strings.reduce((out, str, i) => out + str + (i < values.length ? toHTML(values[i]) : ''), ''));
// Sayfaya HTML yazan TEK yer: yalnızca html`...` ile üretilmiş (kaçışlanmış) içerik kabul eder.
function render(el, tpl) {
  if (!(tpl instanceof SafeHTML)) throw new TypeError('render() yalnızca html`` şablonu kabul eder');
  // Kaçışlama html`` tarafından garanti edildiği için bu satır tarayıcı uyarısından muaf tutulur.
  el.innerHTML = tpl.value; // nosemgrep
}
const pct = (v, d = 1) => `%${(n0(v) * 100).toLocaleString('tr-TR', { maximumFractionDigits: d })}`;
const num = (v, d = 0) => n0(v).toLocaleString('tr-TR', { maximumFractionDigits: d, minimumFractionDigits: d });
const hourLabel = h => `${String(h).padStart(2, '0')}:00`;
const dayName = iso => DAYS[new Date(`${iso}T12:00`).getDay()];
const dateLabel = iso => new Date(`${iso}T12:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });

// FFWI → renk: 0 koyu yeşil, ~15 sarımsı, 30+ turuncu, 50+ kırmızı
function heat(v) {
  const stops = [[0, [24, 56, 42]], [12, [61, 140, 82]], [22, [242, 193, 78]], [32, [240, 138, 75]], [50, [229, 72, 77]]];
  for (let i = 1; i < stops.length; i++) {
    const [a, ca] = stops[i - 1], [b, cb] = stops[i];
    if (v <= b) { const t = (v - a) / (b - a); return `rgb(${ca.map((c, k) => Math.round(c + (cb[k] - c) * t)).join(',')})`; }
  }
  return 'rgb(229,72,77)';
}

export async function loadSummary() {
  try {
    const res = await fetch('./data/summary.json', { cache: 'no-cache' });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

// Model hesabı bilge-model.js içinde (tek bir yerde, testli).
export { modelProbability } from './bilge-model.js';

function renderPipeline(s) {
  const q = s?.quality;
  render($('#dlFacts'), s ? html`
    <div><b>${num(q.rows_total)}</b><span>saatlik kayıt</span></div>
    <div><b>${pct(q.clean_ratio, 2)}</b><span>kalite kontrolünden geçti</span></div>
    <div><b>${num(q.rows_quarantined)}</b><span>satır karantinada</span></div>
    <div><b>${String(s.data_range[0]).slice(0, 4)}–${String(s.data_range[1]).slice(0, 4)}</b><span>veri aralığı</span></div>` : html``);
  const repo = safeUrl(projectConfig.repoUrl);
  const link = (text) => (repo ? html` · <a href="${repo}" rel="noopener noreferrer">${text}</a>` : html``);
  const qNote = $('#dlQuality');
  if (qNote) qNote.textContent = s && q.rows_quarantined === 0 ? 'Karantinada satır olmaması beklenen bir durum: Open-Meteo’nun ERA5 verisi temiz geliyor. Karantina kuralları (eksik, aralık dışı, tekrar eden saat) sentetik bozuk veriyle testlerde doğrulanıyor.' : '';
  render($('#dlSource'), s
    ? html`Kaynak: ${s.source} · ${s.location.name} · Son güncelleme ${new Date(s.generated_at).toLocaleString('tr-TR', { dateStyle: 'long', timeStyle: 'short' })}${link("Kaynak kodu GitHub'da ↗︎")}`
    : html`Veri hattı GitHub'da ilk kez çalıştığında bu bölüm gerçek Manavgat verisiyle dolacak.${link('Kaynak kodu ↗︎')}`);
}

function renderToday(s) {
  const n = s.now, top = s.next7;
  const color = BAND_COLOR[n.band] || 'var(--green)';
  render($('#dlNow'), html`
    <span class="micro">ŞU AN · ${String(s.location.name).toLocaleUpperCase('tr')}</span>
    <div class="dl-gauge" style="--v:${Math.min(100, n0(n.ffwi))};--c:${color}"><b>${num(n.ffwi)}</b><small>/ 100</small></div>
    <strong style="color:${color}">${n.band} risk</strong>
    <p>${num(n.temperature_c, 1)} °C · nem %${num(n.humidity_pct)} · rüzgâr ${num(n.wind_kmh)} km/sa</p>`);
  const max = Math.max(40, ...top.map(d => n0(d.ffwi_max)));
  render($('#dlWeek'), html`${top.map((d, i) => html`
    <div class="dl-day">
      <span class="dl-day__bar"><i style="height:${(n0(d.ffwi_max) / max) * 100}%;background:${BAND_COLOR[d.band] || 'var(--green)'}"></i></span>
      <b>${num(d.ffwi_max)}</b>
      <span>${i === 0 ? 'Bugün' : dayName(d.day)}</span>
      <small>${num(d.temp_max)}° · %${num(d.humidity_min)}</small>
    </div>`)}`);
}

function renderHeatmap(s) {
  const cells = s.month_hour.map((row, mi) => html`<span class="dl-hm__m">${MONTHS[mi]}</span>${
    row.map((v, h) => html`<i style="background:${heat(n0(v))}" title="${MONTHS[mi]} ${hourLabel(h)} · FFWI ${num(v, 1)}"></i>`)}`);
  const ticks = Array.from({ length: 24 }, (_, h) => html`<span class="dl-hm__h">${h % 6 === 0 ? hourLabel(h) : ''}</span>`);
  render($('#dlHeat'), html`${cells}<span></span>${ticks}`);
  const ins = s.insights;
  render($('#dlHeatNote'), html`En riskli ay <b>${ins.riskiest_month}</b>, en sakin ay <b>${ins.safest_month}</b>. Gün içinde risk en çok <b>${hourLabel(n0(ins.peak_hour))}</b> civarında yükseliyor, en düşük <b>${hourLabel(n0(ins.calmest_hour))}</b> civarında.`);
}

function renderMonth(s) {
  const d = s.last30;
  const max = Math.max(40, ...d.map(x => n0(x.ffwi_max)));
  render($('#dlMonth'), html`${d.map(x => html`<i style="height:${(n0(x.ffwi_max) / max) * 100}%;background:${BAND_COLOR[x.band] || 'var(--green)'}" title="${dateLabel(x.day)} · en yüksek FFWI ${num(x.ffwi_max, 1)}"></i>`)}`);
  $('#dlMonthNote').textContent = `Son 30 günde ${num(s.insights.high_days_last30)} gün yüksek risk eşiğini (FFWI ≥ ${num(s.high_threshold)}) aştı.`;
}

function renderModel(s) {
  const m = s.model;
  const row = (name, r) => html`<tr><td>${name}</td><td>${r.auc != null ? num(r.auc, 2) : '–'}</td><td>${num(r.precision, 2)}</td><td>${num(r.recall, 2)}</td><td>${num(r.f1, 2)}</td></tr>`;
  const maxW = Math.max(1e-9, ...m.importance.map(i => Math.abs(n0(i.weight))));
  render($('#dlModel'), html`
    <p class="dl-q">${m.question}</p>
    <div class="scroll"><table class="dl-table">
      <thead><tr><th>Yöntem</th><th>AUC</th><th>Kesinlik</th><th>Duyarlılık</th><th>F1</th></tr></thead>
      <tbody>
        ${row('Model: sıcaklık + nem + saat + mevsim', m.metrics)}
        ${row(`Maket kuralı: ${String(m.baseline_rule.name).replace(/^./, (c) => c.toLocaleLowerCase('tr'))}`, m.baseline_rule)}
        ${row('Kontrol: rüzgâr da eklenirse', m.with_wind)}
      </tbody></table></div>
    <p class="dl-small">Eğitim ${String(m.train_period[0]).slice(0, 4)}–${String(m.train_period[1]).slice(0, 4)}, test ${m.test_period[0]} → ${m.test_period[1]} (${num(m.test_rows)} saat, model bu dönemi hiç görmedi). Test döneminde saatlerin ${pct(m.base_rate)}'i yüksek riskli.</p>
    <div class="dl-imp">${m.importance.map(i => html`<div><span>${i.feature}</span><i style="width:${(Math.abs(n0(i.weight)) / maxW) * 100}%;background:${n0(i.weight) > 0 ? '#f08a4b' : 'var(--green)'}"></i><b>${n0(i.weight) > 0 ? '+' : '−'}${num(Math.abs(n0(i.weight)), 2)}</b></div>`)}</div>
    <p class="dl-small">Turuncu çubuk riski artıran, yeşil çubuk azaltan etkiyi gösterir.</p>
    <p class="dl-small dl-caveat"><b>Son satıra dikkat:</b> rüzgâr eklenince AUC ${num(m.with_wind.auc, 2)}'e çıkıyor. Bu bir başarı değil: etiket (FFWI ≥ 30) zaten sıcaklık, nem ve rüzgârdan hesaplanıyor, model üçünü birden görünce riski değil formülü öğreniyor (etiket sızıntısı). Satır yalnızca bir kontrol olarak duruyor. Asıl model de bu yüzden gerçek yangın değil, yangın hava indeksi tahmin ediyor. Sonraki adım: etiketi gerçek yangın kayıtlarıyla (NASA FIRMS) değiştirmek.</p>`);
}

export function renderDataLab(s) {
  const root = $('#veri');
  if (!root) return;
  root.classList.toggle('is-empty', !s);
  const wait = root.querySelector('.dl-wait');
  if (wait && !s) {
    wait.replaceChildren();
    const h = document.createElement('h3'); h.textContent = 'Veri yüklenemedi';
    const p = document.createElement('p'); p.className = 'dl-note'; p.textContent = 'Güncel veri şu an alınamadı. Sayfayı yenilemeyi deneyin.';
    wait.append(h, p);
  }
  renderPipeline(s);
  if (!s) return;
  renderToday(s); renderHeatmap(s); renderMonth(s);
  if (s.model) renderModel(s);
  else $('#dlModel').textContent = 'Model, eğitim ve test için yeterli geçmiş veri biriktiğinde otomatik olarak eğitilecek. Veri hattı her gün eksik ayları tamamlıyor.';
}

// Bilge'nin veri soruları: cevaplar her açılışta güncel rakamlardan üretilir.
export function dataQuestions(s) {
  const ins = s.insights, m = s.model, n = s.now;
  const peakDay = [...s.next7].sort((a, b) => b.ffwi_max - a.ffwi_max)[0];
  return [
    { q: 'Bugün yangın riski ne?', keys: ['bugün', 'şu an', 'şimdi', 'bugünkü', 'risk ne'], target: 'veri',
      answer: `Şu an ${s.location.name} için Fosberg Yangın Hava İndeksi ${num(n.ffwi)} / 100, yani ${n.band.toLowerCase()} risk. Hava ${num(n.temperature_c, 1)} °C, nem %${num(n.humidity_pct)}, rüzgâr ${num(n.wind_kmh)} km/sa.` },
    { q: 'Önümüzdeki günlerde risk nasıl?', keys: ['yarın', 'hafta', 'önümüzdeki', 'gelecek gün', 'tahmin'], target: 'veri',
      answer: `Önümüzdeki 7 günün en riskli günü ${dateLabel(peakDay.day)}: en yüksek indeks ${num(peakDay.ffwi_max)} (${peakDay.band.toLowerCase()}), en riskli saat ${hourLabel(peakDay.peak_hour)} civarı. Bu değerler hava tahmininden hesaplanıyor.` },
    { q: 'En riskli ay hangisi?', keys: ['hangi ay', 'aylar', 'mevsim', 'yaz', 'kış'], target: 'veri',
      answer: `${s.data_range[0].slice(0, 4)}'dan beri verilere göre en riskli ay ${ins.riskiest_month}: saatlerin ${pct(ins.riskiest_month_high_share)}'i yüksek riskli. En sakin ay ${ins.safest_month}. Yaz aylarında (Haziran–Eylül) yüksek riskli saat oranı ${pct(ins.summer_high_share)}, kışın ${pct(ins.winter_high_share)}.` },
    { q: 'Günün hangi saati daha riskli?', keys: ['saat', 'öğlen', 'gece', 'sabah', 'akşam', 'hangi saat'], target: 'veri',
      answer: `Risk gün içinde en çok ${hourLabel(ins.peak_hour)} civarında yükseliyor: sıcaklık en yüksek, nem en düşük ve rüzgâr güçlü. En düşük risk ${hourLabel(ins.calmest_hour)} civarında, gece nem yükselince.` },
    ...(m ? [{ q: 'Yapay zekâ modeli ne kadar doğru?', keys: ['model', 'doğru', 'yapay', 'zeka', 'zekâ', 'ai', 'öğren'], target: 'veri',
      answer: `Model yalnızca maketin ölçebildiği sıcaklık ve nemle, saat ve mevsimi de kullanarak yangın hava indeksinin yüksek olduğu saatleri tahmin ediyor. Hiç görmediği test döneminde AUC ${num(m.metrics.auc, 2)}, F1 ${num(m.metrics.f1, 2)}; maketin kendi kuralı (sıcaklık > 40 °C ya da risk skoru > 50) bu saatlerin yalnızca %${Math.round(m.baseline_rule.recall * 100)}'ünü işaretliyor, çünkü o kural hava riski için değil, yangını algılamak için kurulmuş. Dürüst bir not: etiket gerçek yangın kaydı değil, sıcaklık, nem ve rüzgârdan hesaplanan bir indeks. Rüzgârı da verince model formülü neredeyse birebir öğreniyor (F1 ${num(m.with_wind.f1, 2)}), bu bir başarı değil, etiket sızıntısı. Sonraki adım gerçek yangın kayıtlarıyla (NASA FIRMS) eğitmek.` }] : []),
    { q: 'Veriler nereden geliyor?', keys: ['veri', 'nereden', 'kaynak', 'open-meteo', 'pipeline', 'github', 'nasıl toplan'], target: 'veri',
      answer: `GitHub Actions günde dört kez ${s.location.name}'ın saatlik sıcaklık, nem, rüzgâr ve yağış verisini Open-Meteo'dan çekiyor. Veri doğrulanıyor (bozuk satırlar silinmeden karantinaya alınıyor), DuckDB veri ambarına yükleniyor, SQL ile risk indeksi hesaplanıyor, model yeniden eğitiliyor ve bu sayfa güncelleniyor. Şu an ${num(s.quality.rows_total)} saatlik kayıt var.` },
    { q: 'Rekor riskli gün hangisiydi?', keys: ['rekor', 'en yüksek', 'en kötü', 'en tehlikeli'], target: 'veri',
      answer: `Verilerdeki en yüksek indeks ${dateLabel(ins.record_day.day)} gününde görüldü: ${num(ins.record_day.ffwi_max)} / 100. O gün sıcaklık ${num(ins.record_day.temp_max, 1)} °C'ye çıktı, nem %${num(ins.record_day.humidity_min)}'e düştü, rüzgâr ${num(ins.record_day.wind_max)} km/sa'e ulaştı.` },
  ];
}
