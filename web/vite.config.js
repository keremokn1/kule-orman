import { readFileSync, existsSync } from 'node:fs';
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
  "connect-src 'self'",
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
      `<a href="https://github.com/keremokn1/kule-orman" rel="noopener noreferrer">Kaynak kodu GitHub'da ↗</a>`);
    html = fill(html, 'dlNow', `<span class="micro">ŞU AN · ${esc(String(s.location?.name || '').toLocaleUpperCase('tr'))}</span>` +
      `<div class="dl-gauge"><b>${nf(n.ffwi)}</b><small>/ 100</small></div><strong>${esc(n.band)} risk</strong>` +
      `<p>${nf(n.temperature_c, 1)} °C · nem %${nf(n.humidity_pct)} · rüzgâr ${nf(n.wind_kmh)} km/sa</p>`);
    if (m) {
      const row = (name, r) => `<tr><td>${esc(name)}</td><td>${r?.auc != null ? nf(r.auc, 2) : '–'}</td><td>${nf(r?.precision, 2)}</td><td>${nf(r?.recall, 2)}</td><td>${nf(r?.f1, 2)}</td></tr>`;
      html = fill(html, 'dlModel', `<p class="dl-q">${esc(m.question)}</p><div class="scroll"><table class="dl-table">` +
        '<thead><tr><th>Yöntem</th><th>AUC</th><th>Kesinlik</th><th>Duyarlılık</th><th>F1</th></tr></thead><tbody>' +
        row('Model: sıcaklık + nem + saat + mevsim', m.metrics) +
        row(`Maket kuralı: ${String(m.baseline_rule?.name || '').toLocaleLowerCase('tr')}`, m.baseline_rule) +
        row('Rüzgâr sensörü de olsaydı', m.with_wind) + '</tbody></table></div>' +
        `<p class="dl-small">Eğitim ${esc(String(m.train_period?.[0]).slice(0, 4))}–${esc(String(m.train_period?.[1]).slice(0, 4))}, test ${esc(m.test_period?.[0])} → ${esc(m.test_period?.[1])} (${nf(m.test_rows)} saat).</p>`);
    }
    // Bekleme metni yalnızca veri gerçekten yoksa görünür; derlemede veri varsa ona göre yazılır.
    html = html.replace(/<h3>İlk veri bekleniyor<\/h3><p class="dl-note">[^<]*<\/p>/,
      '<h3>Veri yüklenemedi</h3><p class="dl-note">Güncel veri şu an alınamadı. Sayfayı yenilemeyi deneyin.</p>');
    return html;
  },
};

export default defineConfig({
  base: './',
  plugins: [cspPlugin, prerenderPlugin],
});
