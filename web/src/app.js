// Yazı tipleri siteyle birlikte sunulur: dış sunucuya (Google Fonts) istek gitmez.
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/dm-sans/700.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import { questions, fallback } from './data/bilge-data.js';
import { projectConfig } from './config.js';
import { imageSlots } from './data/images.js';
import { initScene } from './scene.js';
import { loadSummary, renderDataLab, dataQuestions } from './data-lab.js';
import { modelProbability, parseConditions, isModelQuestion, answerModelQuestion } from './bilge-model.js';

// Tarayıcı depolaması kapalıysa (gizli mod, bazı gömülü görünümler) hata vermeden devam et.
const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* yok say */ } },
  del(key) { try { localStorage.removeItem(key); } catch { /* yok say */ } },
};
let dataQs = [];      // Bilge'nin veri soruları (summary.json yüklenince dolar)
let kuleModel = null; // gerçek veriyle eğitilmiş model katsayıları
let kuleSummary = null; // veri hattının ürettiği özet (Bilge'nin modele sor özelliği için)
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Alt bilgi: boş alanları ayırıcısıyla birlikte gizle, bağlantıları ekle.
// (Aynı içerik index.html'de de yazılı; JavaScript çalıştırmayan okuyucular da görsün diye.)
{
  const footerLine = $('#footerLine');
  const parts = [projectConfig.schoolName, projectConfig.className, projectConfig.students].filter((v) => v && v.trim());
  const links = [['GitHub', projectConfig.githubUrl], ['LinkedIn', projectConfig.linkedinUrl], ['Kaynak kod', projectConfig.repoUrl]]
    .filter(([, url]) => /^https:\/\//.test(url || ''));
  footerLine.replaceChildren();
  const sep = () => { const i = document.createElement('i'); i.textContent = '·'; return i; };
  parts.forEach((text, i) => { if (i) footerLine.append(sep()); footerLine.append(document.createTextNode(text)); });
  links.forEach(([label, url]) => {
    const a = document.createElement('a');
    a.href = url; a.rel = 'noopener noreferrer'; a.textContent = `${label} ↗︎`;
    footerLine.append(sep(), a);
  });
}
function setOwlEyes(level) {
  const colors = { g: 'var(--green)', y: 'var(--yellow)', r: 'var(--red)' };
  $$('.owl-eye').forEach(eye => { eye.style.fill = colors[level] || colors.g; });
}
window.addEventListener('level-change', event => setOwlEyes(event.detail));
setOwlEyes('g');

// Keep the complete, user-replaceable photo vocabulary in one place.
document.documentElement.dataset.imageSlots = Object.keys(imageSlots).join(' ');

// Progress, active waypoint, atmosphere and the gently moving forest layers.
const sections = $$('[data-stop]');
const progress = $('#progressFill');
const currentStop = $('#stopCurrent');
const beacons = $$('.trail-beacon');
let activeSection = 1;
let scrollQueued = false;
function setActiveStop(n) {
  activeSection = n;
  currentStop.textContent = String(n).padStart(2, '0');
  beacons.forEach((beacon, i) => beacon.classList.toggle('is-active', i + 1 === n));
  document.documentElement.dataset.activeStop = String(n);
}
function updateJourney() {
  const max = document.documentElement.scrollHeight - innerHeight;
  const p = max > 0 ? scrollY / max : 0;
  progress.style.width = `${Math.min(100, Math.max(0, p * 100))}%`;
  const center = innerHeight * .48;
  let nearest = 1;
  // Önce tüm ölçümleri oku, sonra yaz: okuma-yazma sırayla karışınca tarayıcı her seferinde
  // sayfa yerleşimini yeniden hesaplamak zorunda kalır (kaydırmada takılmanın bir nedeni).
  const rects = sections.map(section => section.getBoundingClientRect());
  sections.forEach((section, i) => {
    const rect = rects[i];
    if (rect.top <= center && rect.bottom > center) nearest = Number(section.dataset.stop);
    const d = Math.max(-1, Math.min(1, (rect.top - center) / innerHeight)).toFixed(3);
    if (section.style.getPropertyValue('--entry') !== d) section.style.setProperty('--entry', d);
  });
  if (nearest !== activeSection) setActiveStop(nearest);
  const trail = $('#trailGlow');
  if (trail) {
    const length = trail.__len || (trail.__len = trail.getTotalLength());  // yol uzunluğu değişmez: bir kez ölç
    trail.style.strokeDasharray = `${length * p} ${length}`;
  }
  scrollQueued = false;
}
window.addEventListener('scroll', () => {
  if (!scrollQueued) { requestAnimationFrame(updateJourney); scrollQueued = true; }
}, { passive: true });
window.addEventListener('resize', updateJourney, { passive: true });
updateJourney();

// Scroll reveals are disabled when reduced motion is requested.
if (reduceMotion || !('IntersectionObserver' in window)) $$('.reveal').forEach(el => el.classList.add('is-visible'));
else {
  const reveal = new IntersectionObserver(entries => entries.forEach(entry => {
    if (entry.isIntersecting) { entry.target.classList.add('is-visible'); reveal.unobserve(entry.target); }
  }), { threshold: .14 });
  $$('.reveal').forEach(el => reveal.observe(el));
}

// Fotoğraf yüklenemezse gizle (eskiden HTML içindeki onerror ile yapılıyordu; CSP buna izin vermez).
$$('img[data-hide-on-error]').forEach(img => {
  const hide = () => { img.hidden = true; };
  if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) hide();
  img.addEventListener('error', hide);
});

// The background canvas shows the scroll-driven diorama journey (see scene.js).
initScene($('#scene'));

// Maketin karar kuralı (firmware/kule_esp32 ile birebir aynı; canli-parse.js'deki eşikler).
const temp = $('#tempRange'), humidity = $('#humidityRange'), smoke = $('#smokeRange'), flame = $('#flameToggle');
let priorLevel = null; let toastTimer;
const levelImage = $('#levelImage');
function showLevelImage(code) {
  const files = { g: 'yesil', y: 'sari', r: 'kirmizi' };
  levelImage.hidden = true;
  levelImage.onload = () => { levelImage.hidden = false; };
  levelImage.onerror = () => { levelImage.hidden = true; };
  levelImage.src = `./img/${files[code]}.webp`;
}
// Arduino map(): tam sayı aritmetiği
const amap = (x, a, b, c, d) => Math.trunc(((x - a) * (d - c)) / (b - a)) + c;
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
function firmwareRisk(smoke, t, h, flame) {
  if (flame) return 95;
  const smokeScore = amap(clamp(smoke, 300, 3500), 300, 3500, 0, 100);
  const dryScore = amap(clamp(Math.trunc(h), 15, 80), 80, 15, 0, 100);
  const tempScore = amap(clamp(Math.trunc(t), 20, 50), 20, 50, 0, 100);
  return Math.trunc(smokeScore * 0.4 + dryScore * 0.3 + tempScore * 0.3);
}
function updateSimulation(allowToast = true) {
  const t = +temp.value, h = +humidity.value, s = +smoke.value, f = flame.checked;
  $('#tempValue').value = `${t} °C`; $('#humidityValue').value = `${h} %`; $('#smokeValue').value = `${s} / 4095`;
  const risk = firmwareRisk(s, t, h, f);
  const level = f ? 'red' : s > 1200 || t > 40 || risk > 50 ? 'yellow' : 'green';
  const names = { green: 'Güvenli', yellow: 'Yüksek risk', red: 'Yangın' };
  const why = s > 1200 ? `duman ${s} > 1200` : t > 40 ? `sıcaklık ${t} °C > 40` : `risk skoru ${risk} > 50`;
  const messages = {
    green: `Değerler eşiklerin altında (risk skoru ${risk}/100). Yeşil LED yanıyor.`,
    yellow: `Yüksek risk: ${why}. Mavi LED yanıyor, ThingsBoard'a bildiriliyor.`,
    red: 'Alev algılandı. Kırmızı LED ve siren çalışıyor, ThingsBoard\'a bildiriliyor.'
  };
  const panel = $('#simReadout'); panel.dataset.level = level; $('#simulator').dataset.level = level;
  $('#levelName').textContent = names[level]; $('#levelMessage').textContent = messages[level];
  $$('[data-led]').forEach(led => led.classList.toggle('is-on', led.dataset.led === level));
  document.body.dataset.level = level;
  if (priorLevel !== level) {
    const code = { green: 'g', yellow: 'y', red: 'r' }[level];
    window.dispatchEvent(new CustomEvent('level-change', { detail: code }));
    showLevelImage(code);
  }
  if (allowToast && level === 'red' && priorLevel !== 'red') {
    const toast = $('#toast'); toast.classList.add('show'); clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3600);
  }
  priorLevel = level;
  updateModelLine();
}
function updateModelLine() {
  const line = $('#modelLine');
  if (!kuleModel || !line) return;
  const now = new Date();
  const p = modelProbability(kuleModel, +temp.value, +humidity.value, now.getHours(), now.getMonth() + 1);
  line.hidden = false;
  const strong = document.createElement('b');
  strong.textContent = `%${Math.round(p * 100)}`;
  line.replaceChildren('Gerçek Manavgat verisiyle eğitilen model, bu sıcaklık ve nemde şu saat için yüksek yangın hava riski olasılığını ', strong, ' buluyor.');
}
[temp, humidity, smoke, flame].forEach(input => input.addEventListener('input', () => updateSimulation()));
updateSimulation(false);

// Bilge: fixed-data only, keyword matching, typewriter replies, focus management.
const launcher = $('#owlLauncher'), chatPanel = $('#chatPanel'), chatClose = $('#chatClose'), chatMessages = $('#chatMessages'), questionList = $('#questionList'), form = $('#chatForm'), input = $('#chatInput');
let typingTimer;
function renderQuestions() {
  // Öneriler her zaman son mesajın altında dursun; üstte kalırsa yeniden dolunca cevabı aşağı iter.
  chatMessages.append(questionList);
  questionList.replaceChildren();
  [...questions, ...dataQs].forEach(item => {
    const button = document.createElement('button'); button.className = 'question-chip'; button.type = 'button'; button.textContent = item.q;
    button.addEventListener('click', () => ask(item)); questionList.append(button);
  });
  if (kuleModel) {
    // Modele serbest soru: örnek cümleyi kutuya yazar, kullanıcı değerleri değiştirip gönderir
    const tryModel = document.createElement('button'); tryModel.className = 'question-chip question-chip--model'; tryModel.type = 'button';
    tryModel.textContent = 'Modele kendi koşulunu sor ✎';
    tryModel.addEventListener('click', () => {
      input.value = 'Ağustosta öğleden sonra 38 derece ve %20 nemde risk ne olur?';
      input.focus(); input.select();
    });
    questionList.append(tryModel);
  }
}
renderQuestions();
function openChat() {
  chatPanel.classList.add('is-open'); chatPanel.setAttribute('aria-hidden', 'false'); launcher.setAttribute('aria-expanded', 'true');
  setTimeout(() => input.focus(), 220);
}
function closeChat() { chatPanel.classList.remove('is-open'); chatPanel.setAttribute('aria-hidden', 'true'); launcher.setAttribute('aria-expanded', 'false'); launcher.focus(); }
launcher.addEventListener('click', () => chatPanel.classList.contains('is-open') ? closeChat() : openChat());
chatClose.addEventListener('click', closeChat);
$$('[data-open-chat]').forEach(button => button.addEventListener('click', openChat));
document.addEventListener('keydown', event => { if (event.key === 'Escape' && chatPanel.classList.contains('is-open')) closeChat(); });
function addBubble(text, kind) { const bubble = document.createElement('div'); bubble.className = `chat-bubble ${kind}`; bubble.textContent = text; chatMessages.append(bubble); chatMessages.scrollTop = chatMessages.scrollHeight; return bubble; }
// Cevabın sonu görünür kalsın, öneriler hemen altında başlasın.
function keepInView(bubble) {
  const box = chatMessages.getBoundingClientRect(), b = bubble.getBoundingClientRect();
  if (b.bottom > box.bottom - 8) chatMessages.scrollTop += b.bottom - box.bottom + 40;
}
function ask(item, userText = item.q) {
  addBubble(userText, 'user'); questionList.replaceChildren();
  const answer = addBubble('', 'bot'); let i = 0; clearInterval(typingTimer);
  typingTimer = setInterval(() => {
    answer.textContent += item.answer.slice(i, i + 2); i += 2; chatMessages.scrollTop = chatMessages.scrollHeight;
    if (i >= item.answer.length) {
      clearInterval(typingTimer);
      const jump = document.createElement('button'); jump.type = 'button'; jump.className = 'jump-button'; jump.textContent = 'Bu bölüme götür ↗︎';
      jump.addEventListener('click', () => { closeChat(); document.getElementById(item.target)?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' }); });
      answer.append(document.createElement('br'), jump); renderQuestions(); keepInView(answer);
    }
  }, 18);
}
function normalize(text) { return text.toLocaleLowerCase('tr').replace(/[ıİ]/g, 'i').replace(/[ç]/g, 'c').replace(/[ğ]/g, 'g').replace(/[ö]/g, 'o').replace(/[ş]/g, 's').replace(/[ü]/g, 'u'); }
function findAnswer(text) {
  const clean = normalize(text);
  return [...dataQs, ...questions].find(item => item.keys.some(key => clean.includes(normalize(key)))) || null;
}
form.addEventListener('submit', event => {
  event.preventDefault(); const text = input.value.trim(); if (!text) return;
  input.value = '';
  // Önce: cümlede sıcaklık/nem varsa ve risk soruluyorsa modeli çalıştır
  if (isModelQuestion(parseConditions(text), text)) {
    ask({ q: text, answer: answerModelQuestion(text, kuleSummary), target: 'veri' }, text);
    return;
  }
  const match = findAnswer(text);
  if (match) ask(match, text);
  else { const bubble = addBubble(fallback, 'bot'); renderQuestions(); keepInView(bubble); }
});

// Cursor-following firefly and magnetic CTA (desktop pointer only).
if (matchMedia('(pointer:fine)').matches && !reduceMotion) {
  const cursor = $('#cursor'); let mx = 0, my = 0, cx = 0, cy = 0;
  document.addEventListener('pointermove', event => { mx = event.clientX; my = event.clientY; cursor.style.opacity = '1'; }, { passive: true });
  function moveCursor() { cx += (mx - cx) * .22; cy += (my - cy) * .22; cursor.style.left = `${cx}px`; cursor.style.top = `${cy}px`; requestAnimationFrame(moveCursor); }
  moveCursor();
  $$('.magnetic').forEach(button => {
    button.addEventListener('pointermove', event => { const r = button.getBoundingClientRect(); button.style.transform = `translate(${(event.clientX - r.left - r.width / 2) * .08}px,${(event.clientY - r.top - r.height / 2) * .12}px) scale(1.03)`; });
    button.addEventListener('pointerleave', () => { button.style.transform = ''; });
  });
  document.addEventListener('pointermove', event => {
    const r = $('.owl-launcher').getBoundingClientRect();
    const dx = Math.max(-2, Math.min(2, (event.clientX - r.left - r.width / 2) / 20));
    $$('.owl-pupil').forEach(pupil => pupil.style.transform = `translateX(${dx}px)`);
    const cave = $('#caveLight'); cave.style.setProperty('--mx', `${event.clientX}px`); cave.style.setProperty('--my', `${event.clientY}px`);
  }, { passive: true });
}

// Ambient forest audio (wind bed and bird notes), started only by explicit user gesture.
const soundToggle = $('#soundToggle'), soundMode = $('#soundMode'), soundVolume = $('#soundVolume');
let audioContext = null, soundOn = false, soundTimer = null, ambientNodes = [], masterGain = null, windGainNode = null;
let savedAudio = {};try{savedAudio=JSON.parse(store.get('kule-audio')||'{}')||{}}catch{store.del('kule-audio')}
if (savedAudio.mode) soundMode.value = savedAudio.mode;
if (Number.isFinite(savedAudio.volume)) soundVolume.value = String(savedAudio.volume);
$('#volumeValue').value = `${soundVolume.value}%`;
function persistAudio() { store.set('kule-audio', JSON.stringify({ mode: soundMode.value, volume: Number(soundVolume.value) })); }
function applyAudioSettings() {
  $('#volumeValue').value = `${soundVolume.value}%`;
  if (!audioContext || !masterGain) return;
  const now = audioContext.currentTime, rawVolume = Number(soundVolume.value) / 100;
  const master = rawVolume === 0 ? 0 : .12 + .78 * rawVolume * rawVolume;
  masterGain.gain.cancelScheduledValues(now); masterGain.gain.setTargetAtTime(master, now, .18);
  const mode = soundMode.value;
  windGainNode.gain.setTargetAtTime(mode === 'wind' ? .42 : .27, now, .28);
  persistAudio();
}
soundVolume.addEventListener('input', applyAudioSettings);
soundMode.addEventListener('change', () => { persistAudio(); applyAudioSettings(); if (soundOn && soundMode.value === 'forest') birdCall(); });
function birdCall() {
  if (!soundOn || !audioContext || soundMode.value !== 'forest') return;
  const now = audioContext.currentTime;
  [[1500, 2050, 0], [1830, 2380, .18], [1420, 1900, .39]].forEach(([from, to, delay]) => {
    const osc = audioContext.createOscillator(), gain = audioContext.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(from, now + delay);
    osc.frequency.exponentialRampToValueAtTime(to, now + delay + .09);
    osc.frequency.exponentialRampToValueAtTime(from * .88, now + delay + .22);
    gain.gain.setValueAtTime(.0001, now + delay); gain.gain.exponentialRampToValueAtTime(.2, now + delay + .025);
    gain.gain.exponentialRampToValueAtTime(.0001, now + delay + .24);
    osc.connect(gain); gain.connect(masterGain); osc.start(now + delay); osc.stop(now + delay + .25);
  });
}
function startForestAmbience() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) throw new Error('Bu tarayıcı Web Audio desteği sunmuyor.');
  audioContext ||= new AudioCtx();
  const now = audioContext.currentTime;
  masterGain = audioContext.createGain(); masterGain.gain.value = 0; masterGain.connect(audioContext.destination);
  // Soft filtered noise provides an actually continuous wind layer, rather than isolated beeps.
  const buffer = audioContext.createBuffer(1, audioContext.sampleRate * 3, audioContext.sampleRate);
  const samples = buffer.getChannelData(0); let brown = 0;
  for (let i = 0; i < samples.length; i++) { brown = (brown + .035 * (Math.random() * 2 - 1)) / 1.035; samples[i] = Math.max(-1, Math.min(1, brown * 13)); }
  const noise = audioContext.createBufferSource(), filter = audioContext.createBiquadFilter(), windGain = audioContext.createGain(); windGainNode = windGain;
  noise.buffer = buffer; noise.loop = true; filter.type = 'lowpass'; filter.frequency.value = 580;
  windGain.gain.setValueAtTime(.0001, now); windGain.gain.exponentialRampToValueAtTime(.32, now + 1.2);
  noise.connect(filter); filter.connect(windGain); windGain.connect(masterGain); noise.start();
  ambientNodes.push(noise, filter, windGain);
  applyAudioSettings(); birdCall(); soundTimer = setInterval(birdCall, 5200);
}
function stopForestAmbience() {
  clearInterval(soundTimer); soundTimer = null;
  ambientNodes.forEach(node => { try { if (node.stop) node.stop(); node.disconnect(); } catch {} });
  ambientNodes = [];
}
// iPhone'da yan taraftaki sessiz anahtarı açıksa Web Audio susar. Safari 16.4+ için oturumu
// "playback" yapmak bunu aşar; daha eski iOS'ta sessiz bir <audio> çalmak aynı işi görür.
let unlockAudio = null;
function unlockIOSAudio() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* yok say */ }
  if (unlockAudio) return;
  try {
    const rate = 8000, n = rate / 10, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, str) => [...str].forEach((c, k) => v.setUint8(o + k, c.charCodeAt(0)));
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    unlockAudio = new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/wav' })));
    unlockAudio.loop = true; unlockAudio.setAttribute('playsinline', '');
    unlockAudio.play().catch(() => {});
  } catch { /* yok say */ }
}
// Telefon kilitlenip açılınca ya da sekme değişince iOS sesi "interrupted" yapar: geri gelince sürdür.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && soundOn && audioContext && audioContext.state !== 'running') audioContext.resume().catch(() => {});
});
soundToggle.addEventListener('click', async () => {
  try {
    if (!soundOn) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) throw new Error('Bu tarayıcı Web Audio desteği sunmuyor.');
      unlockIOSAudio();
      audioContext ||= new AudioCtx();
      if (audioContext.state !== 'running') await audioContext.resume();
      soundOn = true;
      startForestAmbience();
    } else { soundOn = false; stopForestAmbience(); unlockAudio?.pause(); unlockAudio = null; }
    soundToggle.setAttribute('aria-pressed', String(soundOn));
    $('.sound-label', soundToggle).textContent = soundOn ? 'SES AÇIK' : 'SES KAPALI';
    soundToggle.setAttribute('aria-label', soundOn ? 'Ortam sesini kapat' : 'Ortam sesini aç');
  } catch (error) {
    soundOn = false; stopForestAmbience();
    $('.sound-label', soundToggle).textContent = 'SES DESTEKLENMİYOR';
    soundToggle.setAttribute('aria-label', 'Tarayıcı ortam sesini desteklemiyor');
    console.error('Orman ortam sesi başlatılamadı:', error);
  }
});


// Six restrained side-profile silhouettes, restricted to clear ground/sky bands.
const faunaCanvas = $('#faunaCanvas');
const faunaCtx = faunaCanvas.getContext('2d', { alpha: true });
const faunaKinds = [
  { name: 'Geyik', scientific: 'Cervus elaphus', zones: ['s01', 's02', 's03', 's04', 's08'], flight: false },
  { name: 'Kızıl tilki', scientific: 'Vulpes vulpes', zones: ['s01', 's02', 's03', 's04', 's08'], flight: false },
  { name: 'Tavşan', scientific: 'Lepus europaeus', zones: ['s01', 's02', 's03', 's04', 's08'], flight: false },
  { name: 'Sincap', scientific: 'Sciurus vulgaris', zones: ['s01', 's02', 's03', 's04', 's08'], flight: false },
  { name: 'Kirpi', scientific: 'Erinaceus europaeus', zones: ['s01', 's02', 's03', 's04', 's08'], flight: false },
  { name: 'Kuş sürüsü', scientific: 'Aves', zones: ['s01', 's03', 's07', 's09'], flight: true },
];
let fauna = [];
let lastKind = '';
let lastScrollAt = performance.now();
let lastSpawn = 0;
let lastFrame = 0;
let lastZoneSpawned = '';
let lastZoneObserved = '';
let storedKinds = [];
try {
  const saved = JSON.parse(store.get('kule-fauna-seen') || '[]');
  if (Array.isArray(saved)) storedKinds = saved;
} catch {
  store.del('kule-fauna-seen');
}
const seenKinds = new Set(storedKinds.filter(name => faunaKinds.some(kind => kind.name === name)));
function renderJournal() {
  $('#speciesSeen').textContent = String(seenKinds.size);
  $('#speciesList').textContent = seenKinds.size ? [...seenKinds].slice(-4).join(' · ') : 'Henüz iz yok';
}
renderJournal();
function recordSpecies(name) {
  if (seenKinds.has(name)) return;
  seenKinds.add(name);
  store.set('kule-fauna-seen', JSON.stringify([...seenKinds]));
  renderJournal();
  if (seenKinds.size === faunaKinds.length && !store.get('kule-fauna-complete-six')) {
    store.set('kule-fauna-complete-six', '1');
    addBubble('Altı türün de izini buldun! Orman seni tanıyor artık. Gözlem merakını hiç kaybetme.', 'bot');
    const toast = $('#toast');
    toast.textContent = 'ORMAN DEFTERİ TAMAMLANDI · Bilge seninle gurur duyuyor.';
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 5000);
  }
}
const mapPoints = [[17,9],[43,19],[68,28],[82,35],[98,44],[112,53],[129,61],[145,69],[161,76]];
let pointer = { x: -500, y: -500 };
let faunaObstacles = [];
let obstacleScanAt = 0;
let scrollSampleY = scrollY;
let scrollSampleAt = performance.now();
let scrollVelocity = 0;
const tag = document.createElement('div');
tag.className = 'animal-tag';
document.body.append(tag);
let faunaW = 0, faunaH = 0;
function sizeFaunaCanvas() {
  // Telefonda adres çubuğu yüzünden yükseklik sürekli değişir: yalnızca genişlik ya da
  // büyük bir yükseklik farkı olursa tuvali yeniden kur.
  if (faunaW === innerWidth && Math.abs(faunaH - innerHeight) < 160) return;
  faunaW = innerWidth; faunaH = Math.max(innerHeight, faunaH && faunaW === innerWidth ? faunaH : 0);
  const dpr = Math.min(devicePixelRatio || 1, innerWidth < 760 ? 1.25 : 1.5);
  faunaCanvas.width = Math.round(faunaW * dpr);
  faunaCanvas.height = Math.round(faunaH * dpr);
  faunaCanvas.style.width = `${faunaW}px`;
  faunaCanvas.style.height = `${faunaH}px`;
  faunaCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
sizeFaunaCanvas();
addEventListener('resize', sizeFaunaCanvas, { passive: true });
addEventListener('scroll', () => {
  const now = performance.now();
  const elapsed = Math.max(1, now - scrollSampleAt);
  scrollVelocity = Math.abs(scrollY - scrollSampleY) / elapsed;
  scrollSampleY = scrollY;
  scrollSampleAt = now;
  lastScrollAt = now;
}, { passive: true });
addEventListener('pointermove', event => { pointer = { x: event.clientX, y: event.clientY }; }, { passive: true });
function currentZone() { return sections[Math.max(0, activeSection - 1)]?.id || 's01'; }
const obstacleSelector = [
  'h1', 'h2', 'h3', 'h4', 'p', 'a', 'button', 'input', 'output', 'label', 'figure', 'figcaption',
  'table', 'pre', 'code', 'strong', 'em', 'small', 'blockquote', '.stop-meta', '.section-intro',
  '.signal', '.sensor-row', '.sensor-illustration', '.river-system', '.system-node', '.wiring-notes',
  '.pin-table', '.loop-steps', '.code-panel', '.simulator', '.level-legend', '.test-entry',
  '.future-lines', '.final-thanks', '.hero-note', '.hero-actions', '.dawn-owl', '.site-footer',
].join(',');
function refreshFaunaObstacles(force = false) {
  const now = performance.now();
  if (!force && now - obstacleScanAt < 100) return;
  obstacleScanAt = now;
  faunaObstacles = [];
  for (const section of sections) {
    const sr = section.getBoundingClientRect();
    if (sr.bottom < 0 || sr.top > innerHeight) continue;
    for (const element of section.querySelectorAll(obstacleSelector)) {
      const box = element.getBoundingClientRect();
      if (box.width && box.height) faunaObstacles.push([box.left - 10, box.top - 10, box.right + 10, box.bottom + 10]);
    }
  }
  for (const element of $$('.forest-map,.topbar,.stop-indicator,.owl-launcher,.chat-panel,.toast,.animal-tag')) {
    const box = element.getBoundingClientRect();
    if (box.width && box.height) faunaObstacles.push([box.left - 8, box.top - 8, box.right + 8, box.bottom + 8]);
  }
}
function clearAnimalAt(x, y, size, kind) {
  refreshFaunaObstacles();
  const halfWidth = kind.flight ? size * 1.6 : size * 1.05;
  const top = kind.flight ? y - size * .65 : y - size * 1.12;
  const bottom = kind.flight ? y + size * .42 : y + size * .12;
  return faunaObstacles.some(([left, obstacleTop, right, obstacleBottom]) =>
    x + halfWidth > left && x - halfWidth < right && bottom > obstacleTop && top < obstacleBottom);
}
function spawnAnimal(now, fromScroll = false) {
  if (document.hidden || reduceMotion || fauna.length >= 2) return;
  const zone = currentZone();
  const effectiveScrollSpeed = scrollVelocity * Math.exp(-Math.max(0, now - lastScrollAt) / 240);
  if (effectiveScrollSpeed > 2.5 || (!fromScroll && now - lastScrollAt < 500)) return;
  if (fromScroll && lastZoneSpawned === zone) return;
  if (document.body.dataset.level === 'red' && Math.random() < .82) return;
  if (document.body.dataset.level === 'yellow' && Math.random() < .25) return;
  let options = faunaKinds.filter(kind => kind.zones.includes(zone) && kind.name !== lastKind);
  if (!options.length) options = faunaKinds.filter(kind => kind.name !== lastKind);
  // Orman defterinde henüz olmayan türlere öncelik ver: sayfanın sonuna gelen ziyaretçi çoğunu görmüş olsun.
  const unseen = options.filter(kind => !seenKinds.has(kind.name));
  if (unseen.length && Math.random() < .8) options = unseen;
  const kind = options[Math.floor(Math.random() * options.length)];
  if (!kind) return;
  const size = innerWidth < 620 ? 28 + Math.random() * 7 : 34 + Math.random() * 14;
  const margin = size * 1.8 + 12;
  const x = margin + Math.random() * Math.max(1, innerWidth - margin * 2);
  const y = kind.flight
    ? 86 + Math.random() * 58
    : innerHeight - size * .42 - 14;
  refreshFaunaObstacles(true);
  if (clearAnimalAt(x, y, size, kind)) return;
  const direction = Math.random() < .5 ? -1 : 1;
  lastKind = kind.name;
  lastZoneSpawned = zone;
  fauna.push({ kind, x, y, vx: direction * (kind.flight ? 20 + Math.random() * 12 : 13 + Math.random() * 12), age: 0, duration: 18 + Math.random() * 9, size, phase: Math.random() * Math.PI * 2, recorded: false });
}
function strokeAndFill(ctx) { ctx.fill(); ctx.stroke(); }
function drawGroundAnimal(animal, time) {
  const ctx = faunaCtx;
  const size = animal.size;
  const step = Math.sin(time * 8 + animal.phase) * size * .035;
  ctx.beginPath();
  ctx.ellipse(-size * .03, -size * .36, size * .36, size * .19, 0, 0, Math.PI * 2);
  strokeAndFill(ctx);
  if (animal.kind.name === 'Geyik') {
    ctx.beginPath();
    ctx.moveTo(size * .14, -size * .43); ctx.lineTo(size * .27, -size * .7);
    ctx.lineTo(size * .42, -size * .68); ctx.lineTo(size * .39, -size * .48);
    ctx.quadraticCurveTo(size * .28, -size * .36, size * .14, -size * .43); strokeAndFill(ctx);
    ctx.beginPath(); ctx.ellipse(size * .42, -size * .69, size * .12, size * .085, .15, 0, Math.PI * 2); strokeAndFill(ctx);
    ctx.beginPath(); ctx.moveTo(size * .51, -size * .7); ctx.lineTo(size * .59, -size * .67); ctx.lineTo(size * .51, -size * .64); strokeAndFill(ctx);
    ctx.beginPath(); ctx.moveTo(size * .39, -size * .75); ctx.lineTo(size * .35, -size * .92); ctx.lineTo(size * .29, -size * .98); ctx.moveTo(size * .35, -size * .86); ctx.lineTo(size * .43, -size * .91); ctx.moveTo(size * .45, -size * .75); ctx.lineTo(size * .49, -size * .9); ctx.lineTo(size * .55, -size * .94); ctx.moveTo(size * .49, -size * .83); ctx.lineTo(size * .42, -size * .88); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(-size * .37, -size * .37, size * .075, size * .075, 0, 0, Math.PI * 2); strokeAndFill(ctx);
  } else if (animal.kind.name === 'Kızıl tilki') {
    ctx.beginPath(); ctx.moveTo(-size * .28, -size * .39); ctx.quadraticCurveTo(-size * .65, -size * .83, -size * .89, -size * .58); ctx.quadraticCurveTo(-size * .76, -size * .25, -size * .32, -size * .21); ctx.closePath(); strokeAndFill(ctx);
    ctx.beginPath(); ctx.moveTo(size * .18, -size * .49); ctx.lineTo(size * .32, -size * .78); ctx.lineTo(size * .4, -size * .55); ctx.lineTo(size * .52, -size * .63); ctx.lineTo(size * .59, -size * .52); ctx.lineTo(size * .49, -size * .44); ctx.closePath(); strokeAndFill(ctx);
    ctx.beginPath(); ctx.moveTo(size * .42, -size * .73); ctx.lineTo(size * .35, -size * .88); ctx.lineTo(size * .5, -size * .78); ctx.closePath(); strokeAndFill(ctx);
    ctx.beginPath(); ctx.moveTo(-size * .12, -size * .21); ctx.lineTo(-size * .14 + step, 0); ctx.moveTo(size * .08, -size * .2); ctx.lineTo(size * .1 - step, 0); ctx.moveTo(size * .29, -size * .21); ctx.lineTo(size * .31 + step, 0); ctx.stroke();
  } else if (animal.kind.name === 'Tavşan') {
    ctx.beginPath(); ctx.ellipse(size * .35, -size * .55, size * .13, size * .29, -.18, 0, Math.PI * 2); strokeAndFill(ctx);
    ctx.beginPath(); ctx.ellipse(size * .46, -size * .54, size * .09, size * .23, .22, 0, Math.PI * 2); strokeAndFill(ctx);
    ctx.beginPath(); ctx.arc(size * .34, -size * .51, size * .14, 0, Math.PI * 2); strokeAndFill(ctx);
    ctx.beginPath(); ctx.moveTo(size * .44, -size * .47); ctx.lineTo(size * .58, -size * .43); ctx.lineTo(size * .46, -size * .39); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(-size * .4, -size * .38, size * .09, size * .08, 0, 0, Math.PI * 2); strokeAndFill(ctx);
    ctx.beginPath(); ctx.moveTo(-size * .18, -size * .22); ctx.lineTo(-size * .21 + step, 0); ctx.moveTo(size * .13, -size * .21); ctx.lineTo(size * .18 - step, 0); ctx.stroke();
  } else if (animal.kind.name === 'Sincap') {
    ctx.beginPath(); ctx.moveTo(-size * .28, -size * .3); ctx.bezierCurveTo(-size * .72, -size * .15, -size * .7, -size * .72, -size * .42, -size * .76); ctx.bezierCurveTo(-size * .16, -size * .8, -size * .18, -size * .45, -size * .32, -size * .43); ctx.bezierCurveTo(-size * .42, -size * .42, -size * .43, -size * .57, -size * .34, -size * .61); ctx.stroke();
    ctx.beginPath(); ctx.arc(size * .33, -size * .55, size * .14, 0, Math.PI * 2); strokeAndFill(ctx);
    ctx.beginPath(); ctx.moveTo(size * .26, -size * .66); ctx.lineTo(size * .24, -size * .82); ctx.lineTo(size * .34, -size * .69); ctx.closePath(); strokeAndFill(ctx);
    ctx.beginPath(); ctx.moveTo(-size * .06, -size * .22); ctx.lineTo(-size * .09 + step, 0); ctx.moveTo(size * .18, -size * .22); ctx.lineTo(size * .22 - step, 0); ctx.stroke();
  } else {
    ctx.beginPath();
    for (let i = 0; i <= 9; i++) {
      const x = -size * .33 + i * size * .07;
      const y = -size * (.47 + (i % 2 ? .19 : 0));
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.lineTo(size * .25, -size * .23); ctx.lineTo(-size * .3, -size * .22); ctx.closePath(); strokeAndFill(ctx);
    ctx.beginPath(); ctx.moveTo(size * .28, -size * .34); ctx.quadraticCurveTo(size * .43, -size * .49, size * .56, -size * .36); ctx.lineTo(size * .45, -size * .27); ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(-size * .2, -size * .22); ctx.lineTo(-size * .2 + step, 0);
  ctx.moveTo(size * .05, -size * .2); ctx.lineTo(size * .05 - step, 0);
  ctx.moveTo(size * .25, -size * .22); ctx.lineTo(size * .25 + step, 0);
  ctx.stroke();
  ctx.beginPath(); ctx.arc(size * .45, -size * .55, Math.max(.8, size * .018), 0, Math.PI * 2); ctx.fillStyle = '#d5e4d3'; ctx.fill();
}
function drawFlock(animal, time) {
  const ctx = faunaCtx;
  const size = animal.size;
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * size * .75;
    const y = Math.sin(time * 1.4 + animal.phase + i) * size * .12;
    const flap = Math.sin(time * 7 + animal.phase + i * .7) * size * .2;
    ctx.beginPath();
    ctx.moveTo(x - size * .34, y - flap * .3);
    ctx.quadraticCurveTo(x - size * .14, y - size * .05 - flap, x, y + size * .04);
    ctx.quadraticCurveTo(x + size * .15, y - size * .04 - flap, x + size * .36, y - flap * .18);
    ctx.quadraticCurveTo(x + size * .16, y + size * .12, x, y + size * .1);
    ctx.quadraticCurveTo(x - size * .18, y + size * .12, x - size * .34, y - flap * .3);
    strokeAndFill(ctx);
  }
}
function drawCreature(animal, time) {
  const ctx = faunaCtx;
  const opacity = Math.min(1, animal.age * 1.5, (animal.duration - animal.age) * 1.5);
  ctx.save();
  ctx.translate(animal.x, animal.y);
  ctx.scale(animal.vx < 0 ? -1 : 1, 1);
  ctx.globalAlpha = opacity * .9;
  ctx.fillStyle = '#08150f';
  ctx.strokeStyle = '#afc9b1';
  ctx.lineWidth = Math.max(.8, animal.size * .024);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = '#98b69a55';
  ctx.shadowBlur = 5;
  if (animal.kind.flight) drawFlock(animal, time);
  else drawGroundAnimal(animal, time);
  ctx.restore();
}
let faunaDirty = true;
function faunaLoop(now) {
  if (document.hidden) return;
  if (now - lastFrame > 16) {
    const dt = Math.min(.06, (now - lastFrame) / 1000 || .016);
    lastFrame = now;
    // Ekranda hayvan yoksa ve tuval zaten boşsa her karede silmeye gerek yok.
    if (fauna.length || faunaDirty) faunaCtx.clearRect(0, 0, faunaW || innerWidth, faunaH || innerHeight);
    faunaDirty = fauna.length > 0;
    if (now - lastSpawn > 4200 && now - lastScrollAt > 650) {
      spawnAnimal(now);
      lastSpawn = now;
    }
    fauna = fauna.filter(animal => animal.age < animal.duration && animal.x > -120 && animal.x < innerWidth + 120);
    fauna.forEach(animal => {
      animal.age += dt;
      const distance = Math.hypot(pointer.x - animal.x, pointer.y - animal.y);
      if (distance < 110) animal.vx += (animal.x < pointer.x ? -1 : 1) * 72 * dt;
      if (document.body.dataset.level === 'red') animal.vx += (animal.x < innerWidth * .5 ? -1 : 1) * (animal.kind.flight ? 38 : 18) * dt;
      animal.x += animal.vx * dt;
      if (clearAnimalAt(animal.x, animal.y, animal.size, animal.kind)) return;
      drawCreature(animal, now / 1000);
      if (!animal.recorded && animal.age > .3 && animal.x + animal.size > 0 && animal.x - animal.size < innerWidth) {
        animal.recorded = true;
        recordSpecies(animal.kind.name);
      }
    });
  }
  requestAnimationFrame(faunaLoop);
}
requestAnimationFrame(faunaLoop);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { lastFrame = performance.now(); requestAnimationFrame(faunaLoop); }
});
const animalStopObserver = new IntersectionObserver(entries => entries.forEach(entry => {
  if (entry.isIntersecting && entry.intersectionRatio >= .18) {
    updateJourney();
    const zone = currentZone();
    if (zone !== lastZoneObserved) {
      lastZoneObserved = zone;
      lastZoneSpawned = '';
      if (!reduceMotion) { spawnAnimal(performance.now(), true); lastSpawn = performance.now(); }
    }
  }
}), { threshold: [.18, .45] });
sections.forEach(section => animalStopObserver.observe(section));
document.addEventListener('click', event => {
  const nearest = fauna.map(animal => ({ animal, distance: Math.hypot(event.clientX - animal.x, event.clientY - animal.y) })).sort((a, b) => a.distance - b.distance)[0];
  if (!nearest || nearest.distance > 34) return;
  tag.textContent = `${nearest.animal.kind.name} · ${nearest.animal.kind.scientific}`;
  tag.style.left = `${Math.min(innerWidth - 180, event.clientX + 12)}px`;
  tag.style.top = `${Math.max(10, event.clientY - 28)}px`;
  tag.classList.add('show');
  setTimeout(() => tag.classList.remove('show'), 2400);
  nearest.animal.vx += (nearest.animal.x < innerWidth / 2 ? -1 : 1) * 110;
});
const mapDot = $('#mapPosition');
const mapWatcher = new IntersectionObserver(entries => entries.forEach(entry => {
  if (entry.isIntersecting) {
    const n = Number(entry.target.dataset.stop), point = mapPoints[n - 1];
    $('#mapStop').textContent = `${String(n).padStart(2, '0')} / 09`;
    mapDot.setAttribute('cx', point[0]);
    mapDot.setAttribute('cy', point[1]);
  }
}), { threshold: .45 });
sections.forEach(section => mapWatcher.observe(section));

// Gerçek veri bölümü ve Bilge'nin veri soruları (summary.json varsa)
loadSummary().then(summary => {
  renderDataLab(summary);
  if (!summary) return;
  kuleModel = summary.model;
  kuleSummary = summary;
  dataQs = dataQuestions(summary);
  renderQuestions();
  updateModelLine();
});


// Tam ekran: tarayıcılar sayfanın kendiliğinden tam ekrana geçmesine izin vermez,
// bu yüzden bir tıklama (veya F tuşu) gerekir. Desteklemeyen tarayıcıda düğme gizli kalır.
{
  const fsButton = $('#fullscreenToggle');
  const root = document.documentElement;
  const enter = root.requestFullscreen?.bind(root) || root.webkitRequestFullscreen?.bind(root);
  const exit = document.exitFullscreen?.bind(document) || document.webkitExitFullscreen?.bind(document);
  const current = () => document.fullscreenElement || document.webkitFullscreenElement;
  const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  if (fsButton && enter && exit && !touchOnly && (document.fullscreenEnabled || document.webkitFullscreenEnabled)) {
    fsButton.hidden = false;
    const toggle = () => {
      try {
        const r = current() ? exit() : enter();
        r?.catch?.(() => {});
      } catch { /* tarayıcı reddetti: sessizce geç */ }
    };
    const sync = () => {
      const on = !!current();
      fsButton.setAttribute('aria-pressed', String(on));
      fsButton.setAttribute('aria-label', on ? 'Tam ekrandan çık (F)' : 'Tam ekrana geç (F)');
      fsButton.querySelector('.sound-label').textContent = on ? 'ÇIK' : 'TAM EKRAN';
      fsButton.querySelector('.sound-glyph').textContent = on ? '⤡︎' : '⤢︎';
    };
    fsButton.addEventListener('click', toggle);
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    document.addEventListener('keydown', (e) => {
      const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'f' || e.key === 'F')) toggle();
    });
  }
}


// Telefonda bölümler menüsü: üç çizgili düğme açar, bir bölüme dokununca kapanır.
{
  const topbar = $('.topbar'), menuButton = $('#menuToggle'), nav = $('#mainNav');
  const setMenu = (open) => {
    topbar.classList.toggle('menu-open', open);
    menuButton.setAttribute('aria-expanded', String(open));
    menuButton.setAttribute('aria-label', open ? 'Bölümler menüsünü kapat' : 'Bölümler menüsünü aç');
  };
  menuButton?.addEventListener('click', () => setMenu(!topbar.classList.contains('menu-open')));
  nav?.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.topbar')) setMenu(false); });
}
