import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// İçerik Güvenlik Politikası (CSP): tarayıcıya "bu sayfa yalnızca kendi dosyalarını
// yükleyebilir" der. Böylece araya sızdırılmış bir betik dışarıdan kod çekemez,
// veri gönderemez. GitHub Pages başlık (header) eklemeye izin vermediği için
// politika <meta> etiketiyle verilir. KULE_CSP=1 ile derlenince eklenir
// (GitHub Actions bunu açar; Claude önizlemesi kendi politikasını kullanır).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",   // stil özniteliği (style="...") kullanılan grafikler için
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' https://eu.thingsboard.cloud wss://eu.thingsboard.cloud",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "upgrade-insecure-requests",
].join('; ');

const cspPlugin = {
  name: 'kule-csp',
  transformIndexHtml(html) {
    if (process.env.KULE_CSP !== '1') return html;
    return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`);
  },
};

// Ön-işleme (prerender): derleme anındaki gerçek veriyi doğrudan HTML'e yazar.
// JavaScript çalıştırmayan okuyucular (arama motorları, bağlantı önizlemeleri, bazı yapay
// zekâ araçları) da rakamları görür. Tarayıcıda JavaScript, sayfa açılınca güncel veriyle
// bu içeriğin üstüne yazar. Değerler HTML'e girmeden kaçışlanır.
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v)
  ? v.toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');

function fill(html, id, inner) {
  const re = new RegExp(`(<([a-z]+)[^>]*\\sid="${id}"[^>]*>)(</\\2>)`);
  return html.replace(re, `$1${inner}$3`);
}

const prerenderPlugin = {
  name: 'kule-prerender',
  transformIndexHtml(html) {
    const file = new URL('./public/data/summary.json', import.meta.url);
    if (!existsSync(file)) return html;
    let s;
    try { s = JSON.parse(readFileSync(file, 'utf8')); } catch { return html; }
    const q = s.quality || {}, n = s.now || {}, m = s.model;
    const when = String(s.generated_at || '').slice(0, 16).replace('T', ' ');
    html = fill(html, 'dlFacts',
      `<div><b>${nf(q.rows_total)}</b><span>saatlik kayıt</span></div>` +
      `<div><b>%${nf((q.clean_ratio ?? 0) * 100, 0)}</b><span>kalite kontrolünden geçti</span></div>` +
      `<div><b>${nf(q.rows_quarantined)}</b><span>satır karantinada</span></div>` +
      `<div><b>${esc(String(s.data_range?.[0]).slice(0, 4))}–${esc(String(s.data_range?.[1]).slice(0, 4))}</b><span>veri aralığı</span></div>`);
    html = fill(html, 'dlSource', `Kaynak: ${esc(s.source)} · ${esc(s.location?.name)} · Son güncelleme ${esc(when)} · ` +
      `<a href="https://github.com/keremokn1/kule-orman" rel="noopener noreferrer">Kaynak kodu GitHub'da ↗︎</a>`);
    if (q.rows_quarantined === 0) html = fill(html, 'dlQuality', 'Karantinada satır olmaması beklenen bir durum: Open-Meteo’nun ERA5 verisi temiz geliyor. Karantina kuralları (eksik, aralık dışı, tekrar eden saat) sentetik bozuk veriyle testlerde doğrulanıyor.');
    html = fill(html, 'dlNow', `<span class="micro">ŞU AN · ${esc(String(s.location?.name || '').toLocaleUpperCase('tr'))}</span>` +
      `<div class="dl-gauge"><b>${nf(n.ffwi)}</b><small>/ 100</small></div><strong>${esc(n.band)} risk</strong>` +
      `<p>${nf(n.temperature_c, 1)} °C · nem %${nf(n.humidity_pct)} · rüzgâr ${nf(n.wind_kmh)} km/sa</p>`);
    if (m) {
      const row = (name, r) => `<tr><td>${esc(name)}</td><td>${r?.auc != null ? nf(r.auc, 2) : '–'}</td><td>${nf(r?.precision, 2)}</td><td>${nf(r?.recall, 2)}</td><td>${nf(r?.f1, 2)}</td></tr>`;
      html = fill(html, 'dlModel', `<p class="dl-q">${esc(m.question)}</p><div class="scroll"><table class="dl-table">` +
        '<thead><tr><th>Yöntem</th><th>AUC</th><th>Kesinlik</th><th>Duyarlılık</th><th>F1</th></tr></thead><tbody>' +
        row('Model: sıcaklık + nem + saat + mevsim', m.metrics) +
        row(`Maket kuralı: ${String(m.baseline_rule?.name || '').replace(/^./, (c) => c.toLocaleLowerCase('tr'))}`, m.baseline_rule) +
        row('Kontrol: rüzgâr da eklenirse', m.with_wind) + '</tbody></table></div>' +
        `<p class="dl-small">Eğitim ${esc(String(m.train_period?.[0]).slice(0, 4))}–${esc(String(m.train_period?.[1]).slice(0, 4))}, test ${esc(m.test_period?.[0])} → ${esc(m.test_period?.[1])} (${nf(m.test_rows)} saat).</p>` +
        `<p class="dl-small dl-caveat"><b>Son satıra dikkat:</b> rüzgâr eklenince AUC ${nf(m.with_wind?.auc, 2)}'e çıkıyor. Bu bir başarı değil: etiket (FFWI ≥ 30) zaten sıcaklık, nem ve rüzgârdan hesaplanıyor, model üçünü birden görünce riski değil formülü öğreniyor (etiket sızıntısı). Satır yalnızca bir kontrol olarak duruyor. Asıl model de bu yüzden gerçek yangın değil, yangın hava indeksi tahmin ediyor. Sonraki adım: etiketi gerçek yangın kayıtlarıyla (NASA FIRMS) değiştirmek.</p>`);
    }
    return html;
  },
};

export default defineConfig({
  base: './',
  plugins: [cspPlugin, prerenderPlugin],
  build: {
    rollupOptions: {
      // Üç sayfa: ana site, canlı panel (/canli/, gerçek veri) ve simülasyon (/simulasyon/, konsept)
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        canli: fileURLToPath(new URL('./canli/index.html', import.meta.url)),
        simulasyon: fileURLToPath(new URL('./simulasyon/index.html', import.meta.url)),
      },
    },
  },
});
