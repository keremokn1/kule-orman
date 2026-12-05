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

export default defineConfig({
  base: './',
  plugins: [cspPlugin],
});
