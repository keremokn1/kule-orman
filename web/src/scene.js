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
  const hd = innerWidth * Math.min(devicePixelRatio || 1, 2) > 1500;
  const frameDir = hd ? './frames-hd/' : './frames/';
  const stillDir = hd ? './scene-hd/' : './scene/';
  const frames = new Array(FRAME_COUNT);
  const stills = {};
  let queued = false;

  const load = (src, onload) => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => { im.ready = true; onload?.(); request(); };
    im.src = src;
    return im;
  };
  const frameAt = i => frames[i] || (frames[i] = load(`${frameDir}f${String(i).padStart(3, '0')}.webp`));
  const stillAt = key => stills[key] || (stills[key] = load(`${stillDir}${key}.webp`));

  function size() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(innerWidth * dpr);
    canvas.height = Math.round(innerHeight * dpr);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    draw();
  }

  // Position along the journey: 1.0 = start of stop 1, 9.999 = end of stop 9.
  function position() {
    const c = innerHeight * 0.5;
    for (const s of sections) {
      const r = s.getBoundingClientRect();
      if (r.top <= c && r.bottom > c) return Number(s.dataset.stop) + Math.min(0.999, (c - r.top) / r.height);
    }
    const first = sections[0]?.getBoundingClientRect();
    return first && first.top > c ? 1 : 9.999;
  }

  function cover(im, alpha, zoom = 1) {
    if (!im?.ready) return false;
    const W = canvas.width, H = canvas.height;
    const s = Math.max(W / im.naturalWidth, H / im.naturalHeight) * zoom;
    const w = im.naturalWidth * s, h = im.naturalHeight * s;
    ctx.globalAlpha = alpha;
    ctx.drawImage(im, (W - w) / 2, (H - h) / 2, w, h);
    ctx.globalAlpha = 1;
    return true;
  }

  function nearestFrame(i) {
    for (let k = 0; k < FRAME_COUNT; k++) {
      if (frames[i - k]?.ready) return frames[i - k];
      if (frames[i + k]?.ready) return frames[i + k];
    }
    return null;
  }

  function drawFrames(f) {
    const i = Math.floor(f), t = f - i;
    const a = frames[i]?.ready ? frames[i] : nearestFrame(i);
    if (!cover(a, 1)) return false;
    const b = frames[Math.min(i + 1, FRAME_COUNT - 1)];
    if (t > 0.02 && b?.ready) cover(b, t);
    return true;
  }

  // What one stop shows at local progress t (0..1).
  function drawStop(n, t, alpha = 1) {
    const item = TIMELINE[n];
    if (!item) return;
    if (item.frames) {
      const [a, b] = item.frames;
      // 'then' varsa: kareler durağın ilk %70'inde oynar, sonra sabit görsele yumuşak geçer
      const ft = item.then ? Math.min(1, t / 0.7) : t;
      const f = a + (b - a) * ft;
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
    const p = position();
    const n = Math.floor(p), t = p - n;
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

  function request() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; draw(); });
  }

  // Load the first frame at once, then the rest coarse-to-fine so scrubbing is never empty.
  frameAt(0);
  const order = [];
  for (let step = 16; step >= 1; step = Math.floor(step / 2)) {
    for (let i = 0; i < FRAME_COUNT; i += step) if (!order.includes(i)) order.push(i);
  }
  let next = 0;
  const pump = () => {
    while (next < order.length && frames[order[next]]) next++;
    if (next >= order.length) { ['06', '01', '07', 'sari', '08'].forEach(stillAt); return; }
    const im = frameAt(order[next++]);
    im.addEventListener('load', pump, { once: true });
    im.addEventListener('error', pump, { once: true });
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
  size();
}
