// iO Hub: shows things on RayNeo iO glasses by posting phone notifications,
// which the RayNeo app mirrors to the glasses display.
'use strict';

// ---------- languages ----------
// sr = speech-recognition / TTS locale, tr = translation code
const LANGS = [
  { name: 'Vietnamese', sr: 'vi-VN', tr: 'vi' },
  { name: 'English (US)', sr: 'en-US', tr: 'en' },
  { name: 'English (UK)', sr: 'en-GB', tr: 'en' },
  { name: 'Thai', sr: 'th-TH', tr: 'th' },
  { name: 'Chinese (Mandarin)', sr: 'cmn-Hans-CN', tr: 'zh-CN' },
  { name: 'Cantonese', sr: 'yue-Hant-HK', tr: 'zh-TW' },
  { name: 'Japanese', sr: 'ja-JP', tr: 'ja' },
  { name: 'Korean', sr: 'ko-KR', tr: 'ko' },
  { name: 'Indonesian', sr: 'id-ID', tr: 'id' },
  { name: 'Malay', sr: 'ms-MY', tr: 'ms' },
  { name: 'Filipino', sr: 'fil-PH', tr: 'tl' },
  { name: 'Khmer', sr: 'km-KH', tr: 'km' },
  { name: 'Lao', sr: 'lo-LA', tr: 'lo' },
  { name: 'Hindi', sr: 'hi-IN', tr: 'hi' },
  { name: 'French', sr: 'fr-FR', tr: 'fr' },
  { name: 'German', sr: 'de-DE', tr: 'de' },
  { name: 'Spanish', sr: 'es-ES', tr: 'es' },
  { name: 'Portuguese', sr: 'pt-BR', tr: 'pt' },
  { name: 'Italian', sr: 'it-IT', tr: 'it' },
  { name: 'Russian', sr: 'ru-RU', tr: 'ru' },
  { name: 'Arabic', sr: 'ar-SA', tr: 'ar' },
];
const langBySr = (sr) => LANGS.find((l) => l.sr === sr) || LANGS[0];

// ---------- settings ----------
const DEFAULTS = {
  them: 'vi-VN', me: 'en-US',
  width: 70, lines: 2, gap: 1.5, clear: 45,
  provider: 'auto', original: false, tts: true, wake: true, silent: false,
};
const S = Object.assign({}, DEFAULTS, load('settings', {}));
const saveSettings = () => store('settings', S);

function load(k, d) { try { return JSON.parse(localStorage.getItem('iohub.' + k)) ?? d; } catch { return d; } }
function store(k, v) { try { localStorage.setItem('iohub.' + k, JSON.stringify(v)); } catch {} }

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function toast(msg, ms = 2500) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------- service worker + notifications ----------
let swReg = null;
async function initSW() {
  if (!('serviceWorker' in navigator)) return;
  try { swReg = await navigator.serviceWorker.register('sw.js'); } catch (e) { console.warn('SW failed', e); }
}

function updateStatus() {
  const el = $('status'), txt = el.querySelector('span');
  el.className = '';
  if (!('Notification' in window) || !('serviceWorker' in navigator)) { el.classList.add('warn'); txt.textContent = 'unsupported browser'; return; }
  if (!window.isSecureContext) { el.classList.add('warn'); txt.textContent = 'needs https'; return; }
  const p = Notification.permission;
  if (p === 'granted') { el.classList.add('ok'); txt.textContent = 'ready'; }
  else { el.classList.add('warn'); txt.textContent = p === 'denied' ? 'notifications blocked' : 'tap Settings → Allow'; }
}

async function askPermission() {
  if (!('Notification' in window)) return toast('This browser has no notifications. Use Chrome.');
  const p = await Notification.requestPermission();
  updateStatus();
  toast(p === 'granted' ? 'Notifications allowed ✓' : 'Notifications not allowed. Check Android settings.');
}

// Word-wrap text into lines of `width`, then group `lines` lines per chunk.
function chunkText(text, width = S.width, lines = S.lines) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ');
  const out = []; let cur = '';
  for (let w of words) {
    while (w.length > width) { // hard-break very long words
      if (cur) { out.push(cur); cur = ''; }
      out.push(w.slice(0, width)); w = w.slice(width);
    }
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= width) cur += ' ' + w;
    else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  const chunks = [];
  for (let i = 0; i < out.length; i += lines) chunks.push(out.slice(i, i + lines).join('\n'));
  return chunks.length ? chunks : [''];
}

let noteSeq = 0;
// Send text to the glasses as one or more notifications.
async function toGlasses(title, text) {
  if (Notification.permission !== 'granted') { toast('Allow notifications first (Settings tab)'); return false; }
  const reg = swReg || (await navigator.serviceWorker.ready);
  const chunks = chunkText(text);
  for (let i = 0; i < chunks.length; i++) {
    const tag = 'iohub-' + Date.now() + '-' + (noteSeq++);
    const t = chunks.length > 1 ? `${title} (${i + 1}/${chunks.length})` : title;
    await reg.showNotification(t, {
      body: chunks[i], tag, icon: 'icon-192.png', badge: 'icon-192.png',
      silent: !!S.silent, data: { created: Date.now() },
    });
    if (S.clear > 0) setTimeout(() => closeTag(tag), S.clear * 1000);
    if (i < chunks.length - 1) await sleep(S.gap * 1000);
  }
  return true;
}
async function closeTag(tag) {
  try { const reg = await navigator.serviceWorker.ready; (await reg.getNotifications({ tag })).forEach((n) => n.close()); } catch {}
}

// ---------- translation ----------
const builtinCache = {};
async function viaBuiltin(text, sl, tl) {
  if (!('Translator' in self)) throw new Error('no on-device translator');
  const s = sl.split('-')[0], t = tl.split('-')[0];
  const key = s + '>' + t;
  if (!builtinCache[key]) {
    const avail = await Translator.availability({ sourceLanguage: s, targetLanguage: t });
    if (avail === 'unavailable') throw new Error('pair unavailable on-device');
    builtinCache[key] = await Translator.create({ sourceLanguage: s, targetLanguage: t });
  }
  return builtinCache[key].translate(text);
}
async function builtinReady(sl, tl) {
  try {
    if (!('Translator' in self)) return false;
    return (await Translator.availability({ sourceLanguage: sl.split('-')[0], targetLanguage: tl.split('-')[0] })) === 'available';
  } catch { return false; }
}
async function viaGoogle(text, sl, tl) {
  const u = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`;
  const r = await fetch(u);
  if (!r.ok) throw new Error('Google ' + r.status);
  const j = await r.json();
  return j[0].map((x) => x[0]).join('');
}
async function viaMyMemory(text, sl, tl) {
  const u = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 500))}&langpair=${sl}|${tl}`;
  const r = await fetch(u);
  const j = await r.json();
  if (j.responseStatus != 200) throw new Error('MyMemory: ' + j.responseDetails);
  return j.responseData.translatedText;
}
async function translate(text, fromSr, toSr) {
  const sl = langBySr(fromSr).tr, tl = langBySr(toSr).tr;
  if (sl === tl) return { text, via: 'none' };
  const chain = {
    auto: [(await builtinReady(sl, tl)) && ['on-device', viaBuiltin], ['Google', viaGoogle], ['MyMemory', viaMyMemory]].filter(Boolean),
    google: [['Google', viaGoogle]],
    mymemory: [['MyMemory', viaMyMemory]],
    builtin: [['on-device', viaBuiltin]],
  }[S.provider] || [['Google', viaGoogle]];
  let lastErr;
  for (const [name, fn] of chain) {
    try { return { text: await fn(text, sl, tl), via: name }; } catch (e) { lastErr = e; console.warn(name, e); }
  }
  throw lastErr || new Error('translation failed');
}

// ---------- history ----------
let history = load('history', []);
function addLog(src, dst, dir, via) {
  history.unshift({ src, dst, dir, via, at: Date.now() });
  history = history.slice(0, 100); store('history', history); renderLog();
}
function renderLog() {
  $('log').innerHTML = history.map((h) =>
    `<li><div class="dst">${esc(h.dst)}</div><div class="src">${esc(h.src)}</div>
     <div class="meta">${esc(h.dir)} · ${new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${h.via ? ' · ' + esc(h.via) : ''}</div></li>`
  ).join('') || '<li class="hint">Nothing yet.</li>';
}

// ---------- speech ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let mode = null;      // 'them' | 'me' | null
let rec = null;
let wakeLock = null;

async function holdWake(on) {
  try {
    if (on && S.wake && 'wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); }
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && mode) holdWake(true);
});

function setButtons() {
  const L = $('btnListen'), M = $('btnSpeak');
  L.classList.toggle('live', mode === 'them'); M.classList.toggle('live', mode === 'me');
  L.textContent = mode === 'them' ? '■ Stop listening' : '🎧 Listen to them';
  M.textContent = mode === 'me' ? '■ Stop' : "🎤 I'll speak (show them)";
}

function startRec(which) {
  if (!SR) { toast('Speech recognition is not available. Use Chrome on Android.'); return; }
  stopRec();
  mode = which;
  const lang = which === 'them' ? S.them : S.me;
  rec = new SR();
  rec.lang = lang;
  rec.interimResults = true;
  // continuous=false is more reliable on Android Chrome; we restart on end.
  rec.continuous = false;
  rec.maxAlternatives = 1;
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) handleFinal(r[0].transcript.trim(), which);
      else interim += r[0].transcript;
    }
    $('interim').textContent = interim;
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { toast('Microphone blocked. Allow it for this site.'); stopRec(); }
    else if (e.error === 'language-not-supported') { toast('Speech for ' + langBySr(lang).name + ' isn\'t available on this phone.'); stopRec(); }
  };
  rec.onend = () => {
    const r = rec;
    // "them" mode keeps listening; "me" mode stops after one sentence.
    if (mode === 'them' && r) setTimeout(() => { if (mode === 'them' && rec === r) try { r.start(); } catch {} }, 200);
    else if (mode === 'me') { mode = null; setButtons(); holdWake(false); }
  };
  try { rec.start(); } catch (e) { toast('Could not start the mic: ' + e.message); mode = null; }
  setButtons(); holdWake(true);
  $('interim').textContent = which === 'them' ? 'Listening for ' + langBySr(lang).name + '…' : 'Speak now in ' + langBySr(lang).name + '…';
}
function stopRec() {
  const r = rec; mode = null; rec = null;
  if (r) { r.onend = null; try { r.abort(); } catch {} }
  setButtons(); holdWake(false); $('interim').textContent = '';
}

async function handleFinal(text, which) {
  if (!text) return;
  const from = which === 'them' ? S.them : S.me;
  const to = which === 'them' ? S.me : S.them;
  const dir = `${langBySr(from).tr.toUpperCase()}→${langBySr(to).tr.toUpperCase()}`;
  try {
    const { text: out, via } = await translate(text, from, to);
    addLog(text, out, dir, via);
    if (which === 'them') {
      await toGlasses(dir, S.original ? `${out}\n(${text})` : out);
    } else {
      $('showText').textContent = out;
      if (S.tts) speak(out, to);
    }
  } catch (e) {
    toast('Translation failed: ' + e.message);
    if (which === 'them') toGlasses(dir + ' (untranslated)', text);
  }
}

function speak(text, lang) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  const v = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-').startsWith(lang.split('-')[0]));
  if (v) u.voice = v;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

// ---------- typed translation ----------
async function typed(toThem) {
  const text = $('typeText').value.trim();
  if (!text) return;
  const from = toThem ? S.me : S.them, to = toThem ? S.them : S.me;
  const dir = `${langBySr(from).tr.toUpperCase()}→${langBySr(to).tr.toUpperCase()}`;
  try {
    const { text: out, via } = await translate(text, from, to);
    addLog(text, out, dir, via);
    if (toThem) { $('showText').textContent = out; if (S.tts) speak(out, to); }
    else await toGlasses(dir, out);
    toast(toThem ? 'Shown on screen' : 'Sent to glasses');
  } catch (e) { toast('Translation failed: ' + e.message); }
}

// ---------- reminders ----------
let timers = load('timers', []);
const live = {};
function scheduleTimer(t) {
  const ms = t.at - Date.now();
  live[t.id] = setTimeout(async () => {
    await toGlasses('⏰ Reminder', t.text);
    timers = timers.filter((x) => x.id !== t.id); store('timers', timers); renderTimers();
  }, Math.max(0, ms));
}
function renderTimers() {
  $('timers').innerHTML = timers.map((t) =>
    `<li><div class="dst">${esc(t.text)}</div><div class="meta">at ${new Date(t.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
     · <a href="#" data-cancel="${t.id}" style="color:var(--bad)">cancel</a></div></li>`).join('');
}
function addTimer() {
  const text = $('remindText').value.trim() || 'Reminder';
  const mins = +$('remindMins').value;
  const t = { id: 't' + Date.now(), text, at: Date.now() + mins * 60000 };
  timers.push(t); store('timers', timers); scheduleTimer(t); renderTimers();
  $('remindText').value = ''; toast(`Reminder set for ${mins} min`);
}

// ---------- settings UI ----------
function renderPreview() {
  const sample = 'Xin chào! Hôm nay bạn thế nào? → Hello! How are you today? This is a sample of how long text gets split into chunks for your glasses.';
  const chunks = chunkText(sample);
  $('preview').textContent = chunks.map((c, i) => `[${i + 1}/${chunks.length}]\n${c}`).join('\n\n');
}
function bindSettings() {
  const num = (id, key) => { const el = $(id); el.value = S[key]; el.onchange = () => { S[key] = +el.value || DEFAULTS[key]; saveSettings(); renderPreview(); }; };
  const chk = (id, key) => { const el = $(id); el.checked = !!S[key]; el.onchange = () => { S[key] = el.checked; saveSettings(); }; };
  num('setWidth', 'width'); num('setLines', 'lines'); num('setGap', 'gap');
  const c = $('setClear'); c.value = S.clear; c.onchange = () => { S.clear = Math.max(0, +c.value || 0); saveSettings(); };
  const p = $('setProvider'); p.value = S.provider; p.onchange = () => { S.provider = p.value; saveSettings(); };
  chk('setOriginal', 'original'); chk('setTTS', 'tts'); chk('setWake', 'wake'); chk('setSilent', 'silent');
  renderPreview();
}
function bindLangs() {
  const opts = LANGS.map((l) => `<option value="${l.sr}">${l.name}</option>`).join('');
  const a = $('langThem'), b = $('langMe');
  a.innerHTML = opts; b.innerHTML = opts; a.value = S.them; b.value = S.me;
  a.onchange = () => { S.them = a.value; saveSettings(); if (mode) startRec(mode); };
  b.onchange = () => { S.me = b.value; saveSettings(); if (mode) startRec(mode); };
  $('swapLangs').onclick = () => { [S.them, S.me] = [S.me, S.them]; a.value = S.them; b.value = S.me; saveSettings(); if (mode) startRec(mode); };
}

// ---------- wire up ----------
function init() {
  document.querySelectorAll('nav button').forEach((b) => b.onclick = () => {
    document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('section').forEach((s) => s.classList.toggle('active', s.id === 'tab-' + b.dataset.tab));
  });
  bindLangs(); bindSettings(); renderLog();
  timers = timers.filter((t) => t.at > Date.now() - 60000); store('timers', timers);
  timers.forEach(scheduleTimer); renderTimers();

  $('btnListen').onclick = () => (mode === 'them' ? stopRec() : startRec('them'));
  $('btnSpeak').onclick = () => (mode === 'me' ? stopRec() : startRec('me'));
  $('btnTypeToMe').onclick = () => typed(false);
  $('btnTypeToThem').onclick = () => typed(true);
  $('clearLog').onclick = () => { history = []; store('history', history); renderLog(); };
  $('btnPerm').onclick = askPermission;
  $('btnTest').onclick = () => toGlasses('iO Hub', 'Test ✓ If you can read this on your glasses, you\'re all set.');
  $('btnSend').onclick = async () => {
    const text = $('sendText').value.trim(); if (!text) return;
    if (await toGlasses($('sendTitle').value.trim() || 'Note', text)) toast('Sent');
  };
  $('btnRemind').onclick = addTimer;
  $('timers').onclick = (e) => {
    const id = e.target.dataset && e.target.dataset.cancel; if (!id) return;
    e.preventDefault(); clearTimeout(live[id]);
    timers = timers.filter((t) => t.id !== id); store('timers', timers); renderTimers();
  };
  if ('speechSynthesis' in window) speechSynthesis.getVoices(); // warm up voice list
  updateStatus();
}

initSW().then(init);
