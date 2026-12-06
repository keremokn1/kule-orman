// Scroll-driven diorama journey drawn on the fixed background canvas.
// Each stop (section[data-stop]) maps to either a range of video frames or a still image.
// When new videos arrive, replace a { still } entry with { frames: [from, to] } and add the frames.

const FRAME_COUNT = 343;
const TIMELINE = {
  1: { frames: [0, 12] },          // Orman girişi: maketin üstünden bakış
  2: { frames: [12, 36] },         // Neden?: kulenin yanından geçiş
  3: { frames: [36, 80] },         // Gözetleme kulesi: nehir kıyısına iniş
  4: { frames: [80, 160] },        // Sensör sahası: gece çöker, sensörler belirir
  5: { frames: [160, 260] },       // Nehir geçidi: nehir boyunca kayalığa (video 3 + video 4'ün ilk yarısı)
  6: { frames: [261, 310], then: '06', fadeIn: true }, // Mağara girişi aydınlanır, sonra içerideki kart
  7: { still: '01' },              // Alarm anı: simülatör seviyesine göre değişir (bkz. LEVEL_STILL)
  8: { frames: [311, 342], then: '08', fadeIn: true }, // Testler: ağaçların arasındaki yangın söner, şafak doğar
  9: { still: '08' },              // Şafak
};

// Simülatördeki seviye, alarm ve test duraklarının arka planını belirler.
const LEVEL_STILL = { g: '01', y: 'sari', r: '07' };

export function initScene(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const sections = [...document.querySelectorAll('[data-stop]')];
  // Dikey telefonda 16:9 karenin yalnızca ortadaki dar şeridi görünür ve büyütülür.
  // Bu yüzden karar ekranın genişliğine değil, karenin ne kadar büyütüleceğine göre verilir.
  const coverW = Math.max(innerWidth, innerHeight * 16 / 9) * Math.min(devicePixelRatio || 1, 2);
  const hd = coverW > 1500;
  const frameDir = hd ? './frames-hd/' : './frames/';
  const stillDir = hd ? './scene-hd/' : './scene/';
  const SRC_W = hd ? 1920 : 1280, SRC_H = hd ? 1080 : 720;  // tüm kareler 16:9 ve aynı boyutta
  const MAX_BACKING = 1920;  // arka plan tuvali en fazla bu genişlikte çizilir (Retina'da 4 kat piksel yerine)

  // Akıcılık için üç katman:
  // 1) Kareler sıkıştırılmış hâlde (Blob) belleğe indirilir: ucuz, ~20 MB.
  // 2) Yalnızca o anki karenin çevresindeki birkaç kare, tuval boyutunda ve ana iş parçacığını
  //    kilitlemeden (createImageBitmap) açılır; uzaktakiler bellekten atılır.
  // 3) Çizim sırasında hiçbir zaman kare açılmaz: hazır değilse en yakın açılmış kare gösterilir.
  const blobs = new Array(FRAME_COUNT);
  const bitmaps = new Map();      // kare no → ImageBitmap
  const decoding = new Set();     // açılmakta olan kareler
  const stillBlobs = {}, stillBitmaps = {};
  let target = { w: 1, h: 1 };    // açılan karelerin boyutu
  let crop = { x: 0, y: 0, w: 1, h: 1 };  // karenin ekranda görünen kısmı (yalnızca o açılır)
  let generation = 0;             // boyut değişince eski açılmış kareler geçersiz
  let queued = false;
  let shown = null, goal = 1, lastTime = 0;  // ekranda gösterilen ve hedeflenen konum
  let lastFrame = null;           // ekranda son çizilen kare

  const canResize = (() => {
    try { return typeof createImageBitmap === 'function'; } catch { return false; }
  })();

  async function toBitmap(blob) {
    if (!canResize) {  // çok eski tarayıcı: <img> + decode()
      const im = new Image();
      im.src = URL.createObjectURL(blob);
      await im.decode();
      return im;
    }
    // Yalnızca ekranda görünen kısmı aç: dikey telefonda bellek ~3 kat azalır, netlik artar.
    try {
      return await createImageBitmap(blob, crop.x, crop.y, crop.w, crop.h,
        { resizeWidth: target.w, resizeHeight: target.h, resizeQuality: 'high' });
    } catch {
      try { return await createImageBitmap(blob, crop.x, crop.y, crop.w, crop.h); } catch { /* sonraki */ }
      return createImageBitmap(blob);  // kırpma/boyutlandırma desteklemeyen tarayıcı
    }
  }
  const dims = b => ({ w: b.width || b.naturalWidth, h: b.height || b.naturalHeight });
  const release = b => { try { b.close?.(); } catch { /* yok say */ } };

  function decodeFrame(i) {
    if (i < 0 || i >= FRAME_COUNT || bitmaps.has(i) || decoding.has(i) || !blobs[i] || decoding.size >= 3) return;
    const gen = generation;
    decoding.add(i);
    toBitmap(blobs[i]).then(b => {
      decoding.delete(i);
      if (gen !== generation) { release(b); return; }
      bitmaps.set(i, b);
      request();
    }, () => decoding.delete(i));
  }

  function stillAt(key) {
    if (stillBitmaps[key]) return stillBitmaps[key];
    if (!stillBlobs[key]) {
      stillBlobs[key] = 'loading';
      fetch(`${stillDir}${key}.webp`).then(r => r.blob()).then(b => { stillBlobs[key] = b; stillAt(key); }, () => { delete stillBlobs[key]; });
    } else if (stillBlobs[key] instanceof Blob && !stillBlobs[key].decoding) {
      const gen = generation;
      stillBlobs[key].decoding = true;
      toBitmap(stillBlobs[key]).then(b => {
        stillBlobs[key].decoding = false;
        if (gen !== generation) { release(b); return; }
        stillBitmaps[key] = b;
        request();
      });
    }
    return null;
  }

  // Gösterilen karenin çevresini önceden aç, uzaktakileri bellekten at.
  const small = innerWidth < 760;  // telefonda bellek az: daha dar pencere
  function keepWindow(center, direction) {
    const far = small ? 7 : 10, near = small ? 3 : 4;
    const ahead = direction >= 0 ? far : near, behind = direction >= 0 ? near : far;
    for (let k = 0; k <= Math.max(ahead, behind); k++) {
      if (k <= ahead) decodeFrame(center + k);
      if (k && k <= behind) decodeFrame(center - k);
    }
    for (const [i, b] of bitmaps) {
      // ekranda son çizilen kare yedek olarak kalır (yeni kare açılana kadar o gösterilir)
      if ((i < center - behind - 4 || i > center + ahead + 4) && b !== lastFrame) { release(b); bitmaps.delete(i); }
    }
  }

  // Telefonlarda adres çubuğu kaydırırken açılıp kapanır ve pencere yüksekliği değişir.
  // Tuval CSS'te sabit (büyük) ekran yüksekliğinde durur; yalnızca gerçekten değiştiğinde
  // (döndürme, pencere boyutu) yeniden kurulur. Aksi hâlde her seferinde açılmış kareler
  // atılıp yeniden açılıyor ve görüntü takılıyordu.
  let cssW = 0, cssH = 0;
  function size() {
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    if (w === cssW && Math.abs(h - cssH) < 2) { measure(); request(); return; }
    cssW = w; cssH = h;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const scale = Math.min(1, MAX_BACKING / (w * dpr));
    canvas.width = Math.round(w * dpr * scale);
    canvas.height = Math.round(h * dpr * scale);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    // Görünen kısım: tuvalin en-boy oranında, karenin ortası.
    const aspect = canvas.width / canvas.height;
    const cw = Math.min(SRC_W, Math.round(SRC_H * aspect)), ch = Math.min(SRC_H, Math.round(SRC_W / aspect));
    crop = { x: Math.round((SRC_W - cw) / 2), y: Math.round((SRC_H - ch) / 2), w: cw, h: ch };
    // Açılan kare tuvalden büyük olmasın (bellek), kaynaktan da büyük olmasın (büyütmeyi çizim yapar).
    const k = Math.min(1, canvas.width / cw);
    const next = { w: Math.round(cw * k), h: Math.round(ch * k) };
    if (next.w !== target.w || next.h !== target.h) {
      target = next;
      generation++;
      for (const b of bitmaps.values()) release(b);
      bitmaps.clear();
      lastFrame = null;
      for (const k of Object.keys(stillBitmaps)) { release(stillBitmaps[k]); delete stillBitmaps[k]; }
    }
    measure();
    draw();
  }

  // Bölümlerin sayfadaki yeri bir kez ölçülür; kaydırırken yalnızca scrollY kullanılır (yerleşim hesabı yok).
  let tops = [];
  function measure() {
    tops = sections.map(s => {
      const r = s.getBoundingClientRect();
      return { n: Number(s.dataset.stop), top: r.top + scrollY, h: r.height };
    });
  }

  // Position along the journey: 1.0 = start of stop 1, 9.999 = end of stop 9.
  function position() {
    const c = scrollY + innerHeight * 0.5;
    for (const s of tops) {
      if (s.top <= c && s.top + s.h > c) return s.n + Math.min(0.999, (c - s.top) / s.h);
    }
    return tops[0] && tops[0].top > c ? 1 : 9.999;
  }

  function cover(im, alpha, zoom = 1) {
    if (!im) return false;
    const W = canvas.width, H = canvas.height;
    const d = dims(im);
    const s = Math.max(W / d.w, H / d.h) * zoom;
    const w = d.w * s, h = d.h * s;
    ctx.globalAlpha = alpha;
    try {
      ctx.drawImage(im, (W - w) / 2, (H - h) / 2, w, h);
    } catch {
      return false;  // bellekten atılmış kare: bu sefer atla
    } finally {
      ctx.globalAlpha = 1;
    }
    return true;
  }

  function nearestFrame(i) {
    if (bitmaps.has(i)) return bitmaps.get(i);
    let best = null, bestD = Infinity;
    for (const [k, b] of bitmaps) { const d = Math.abs(k - i); if (d < bestD) { bestD = d; best = b; } }
    return best || lastFrame;
  }

  function drawFrames(f) {
    const i = Math.floor(f), t = f - i;
    const a = nearestFrame(i);
    if (!cover(a, 1)) return false;
    lastFrame = a;
    const b = bitmaps.get(Math.min(i + 1, FRAME_COUNT - 1));
    if (t > 0.02 && b && bitmaps.has(i)) cover(b, t);
    return true;
  }

  // What one stop shows at local progress t (0..1).
  function frameOf(n, t) {
    const item = TIMELINE[n];
    if (!item?.frames) return null;
    const [a, b] = item.frames;
    const ft = item.then ? Math.min(1, t / 0.7) : t;
    return a + (b - a) * ft;
  }
  function drawStop(n, t, alpha = 1) {
    const item = TIMELINE[n];
    if (!item) return;
    if (item.frames) {
      // 'then' varsa: kareler durağın ilk %70'inde oynar, sonra sabit görsele yumuşak geçer
      const f = frameOf(n, t);
      if (alpha < 1) cover(nearestFrame(Math.round(f)), alpha);
      else drawFrames(f);
      const mix = item.then ? Math.min(1, Math.max(0, (t - 0.6) / 0.3)) : 0;
      if (mix > 0) cover(stillAt(item.then), alpha * mix, 1 + 0.07 * (t - 0.6));
      return;
    }
    const zoom = 1 + 0.07 * t;
    const first = stillAt(item.still);
    if (!item.then) { cover(first, alpha, zoom); return; }
    const mix = Math.min(1, Math.max(0, (t - 0.45) / 0.3));
    cover(first, alpha, zoom);
    if (mix > 0) cover(stillAt(item.then), alpha * mix, 1 + 0.07 * (t - 0.45));
  }

  function draw() {
    const p = shown ?? position();
    const n = Math.floor(p), t = p - n;
    const f = frameOf(n, t);
    if (f !== null) keepWindow(Math.round(f), goal - p);
    else if (TIMELINE[n + 1]?.frames) keepWindow(TIMELINE[n + 1].frames[0], 1);  // sonraki durağın karelerini hazırla
    ctx.fillStyle = '#07110d';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // Still stops (and frame stops marked fadeIn) fade in from the end of the previous stop during their first 18%.
    if ((TIMELINE[n]?.still || TIMELINE[n]?.fadeIn) && n > 1 && t < 0.18) {
      drawStop(n - 1, 0.999);
      drawStop(n, t, t / 0.18);
    } else {
      drawStop(n, t);
    }
  }

  // Yumuşatma: ekrandaki konum, kaydırma konumuna kısa bir gecikmeyle süzülerek yaklaşır.
  // Fare tekerleğinin kademeli adımları bile akıcı bir kamera hareketine dönüşür.
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function tick(now) {
    queued = false;
    goal = position();
    const dt = lastTime ? Math.min(64, now - lastTime) : 16;
    lastTime = now;
    if (shown === null || reduceMotion) shown = goal;
    else shown += (goal - shown) * (1 - Math.exp(-dt / 90));
    if (Math.abs(goal - shown) < 0.0004) shown = goal;
    draw();
    if (shown !== goal) request();
    else lastTime = 0;
  }
  function request() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(tick);
  }

  // Kareleri sıkıştırılmış hâlde indir: önce seyrek (her 16. kare), sonra aradakiler.
  const order = [];
  const seen = new Set();
  for (let step = 16; step >= 1; step = Math.floor(step / 2)) {
    for (let i = 0; i < FRAME_COUNT; i += step) if (!seen.has(i)) { seen.add(i); order.push(i); }
  }
  let next = 0;
  const pump = () => {
    if (next >= order.length) { ['06', '01', '07', 'sari', '08'].forEach(stillAt); return; }
    const i = order[next++];
    fetch(`${frameDir}f${String(i).padStart(3, '0')}.webp`)
      .then(r => (r.ok ? r.blob() : null))
      .then(b => { if (b) { blobs[i] = b; request(); } }, () => {})
      .finally(pump);
  };
  for (let k = 0; k < 4; k++) pump();

  addEventListener('level-change', e => {
    const key = LEVEL_STILL[e.detail] || '01';
    TIMELINE[7].still = key;
    stillAt(key);
    request();
  });
  addEventListener('scroll', request, { passive: true });
  addEventListener('resize', size, { passive: true });
  // Yazı tipleri ya da görseller yüklenince sayfa uzunluğu değişebilir: bölüm konumlarını yeniden ölç.
  if ('ResizeObserver' in window) new ResizeObserver(() => { measure(); request(); }).observe(document.body);
  addEventListener('load', () => { measure(); request(); });
  size();
}
