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
  width: 70, lines: 2, gap: 1.5, clear: 0,
  provider: 'auto', original: false, tts: true, wake: true, silent: false,
  live: true, liveMs: 500,
  v: 2,
};
const S = Object.assign({}, DEFAULTS, load('settings', {}));
// v2: notes stay on the glasses (clearing a phone notification also removes it from the glasses)
if (!(S.v >= 2)) { S.clear = 0; S.v = 2; }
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

// Word-wrap text into lines of at most `width` characters.
function wrapLines(text, width = S.width) {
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
  return out.length ? out : [''];
}

// Split text into glasses "cards", glasses-hub style: the content itself goes in the
// notification title (line 1) and body (the following lines), with no labels or counters.
// If a heading is given, it stays as the title and the text fills the body.
function makeCards(text, heading = '') {
  const lines = wrapLines(text);
  const cards = [];
  if (heading) {
    const per = Math.max(1, S.lines);
    for (let i = 0; i < lines.length; i += per) cards.push({ title: heading, body: lines.slice(i, i + per).join('\n') });
  } else {
    const per = Math.max(1, S.lines - 1); // body lines under the title line
    for (let i = 0; i < lines.length; i += 1 + per) cards.push({ title: lines[i], body: lines.slice(i + 1, i + 1 + per).join('\n') });
  }
  return cards;
}

let noteSeq = 0;
// Send text to the glasses as one or more notifications.
async function toGlasses(heading, text) {
  if (Notification.permission !== 'granted') { toast('Allow notifications first (Settings tab)'); return false; }
  const reg = swReg || (await navigator.serviceWorker.ready);
  const cards = makeCards(text, heading);
  for (let i = 0; i < cards.length; i++) {
    const tag = 'iohub-' + Date.now() + '-' + (noteSeq++);
    await reg.showNotification(cards[i].title, {
      body: cards[i].body, tag, silent: !!S.silent, data: { created: Date.now() },
    });
    if (S.clear > 0) setTimeout(() => closeTag(tag), S.clear * 1000);
    if (i < cards.length - 1) await sleep(S.gap * 1000);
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
    const avail = await withTimeout(Translator.availability({ sourceLanguage: s, targetLanguage: t }), 1000);
    if (avail === 'unavailable') throw new Error('pair unavailable on-device');
    builtinCache[key] = await withTimeout(Translator.create({ sourceLanguage: s, targetLanguage: t }), 5000);
  }
  return builtinCache[key].translate(text);
}
// Chrome's on-device translator check can hang on some devices, so give it a short timeout
// and remember the answer per language pair (live captions translate many times a second).
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
const builtinReadyCache = {};
async function builtinReady(sl, tl) {
  const key = sl + '>' + tl;
  if (key in builtinReadyCache) return builtinReadyCache[key];
  let ok = false;
  try {
    if ('Translator' in self) {
      ok = (await withTimeout(Translator.availability({ sourceLanguage: sl.split('-')[0], targetLanguage: tl.split('-')[0] }), 1000)) === 'available';
    }
  } catch { ok = false; }
  return (builtinReadyCache[key] = ok);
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
  if (!SR) { toast('Speech recognition is not available here. Use Chrome on Android.'); micStatus('This browser has no speech recognition.', true); return; }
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
    if (which === 'them' && S.live && interim.trim()) liveInterim(interim.trim());
  };
  // Show what the speech engine is doing, so problems are visible instead of silent.
  rec.onstart = () => micStatus('mic on, waiting for speech…');
  rec.onaudiostart = () => micStatus('hearing audio…');
  rec.onspeechstart = () => micStatus('speech detected…');
  rec.onerror = (e) => {
    const why = {
      'not-allowed': 'Microphone blocked. Allow the mic for this app in Android Settings → Apps → iO Hub (or Chrome) → Permissions.',
      'service-not-allowed': 'Speech recognition is blocked. Check that the Google app is installed and enabled.',
      'language-not-supported': 'Speech for ' + langBySr(lang).name + ' isn\'t available on this phone.',
      'network': 'Speech recognition needs internet (no connection to Google\'s speech service).',
      'audio-capture': 'No microphone found, or another app is using it.',
      'no-speech': 'No speech heard. Still listening…',
      'aborted': 'Stopped.',
    }[e.error] || ('Speech error: ' + e.error);
    micStatus(why, e.error !== 'no-speech' && e.error !== 'aborted');
    if (['not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture'].includes(e.error)) { toast(why, 5000); stopRec(); }
    if (e.error === 'network') { rec._backoff = 2000; }
  };
  rec.onend = () => {
    const r = rec;
    // "them" mode keeps listening; "me" mode stops after one sentence.
    if (mode === 'them' && r) {
      const wait = r._backoff || 250; r._backoff = 0;
      setTimeout(() => { if (mode === 'them' && rec === r) try { r.start(); } catch (e) { micStatus('Could not restart the mic: ' + e.message, true); } }, wait);
    }
    else if (mode === 'me') { mode = null; setButtons(); holdWake(false); }
  };
  try { rec.start(); } catch (e) { toast('Could not start the mic: ' + e.message); mode = null; }
  setButtons(); holdWake(true);
  $('interim').textContent = which === 'them' ? 'Listening for ' + langBySr(lang).name + '…' : 'Speak now in ' + langBySr(lang).name + '…';
}
function micStatus(msg, bad = false) {
  const el = $('micStatus'); if (!el) return;
  el.textContent = msg; el.style.color = bad ? 'var(--bad)' : 'var(--dim)';
}
function stopRec() {
  const r = rec; mode = null; rec = null;
  if (r) { r.onend = null; try { r.abort(); } catch {} }
  setButtons(); holdWake(false); $('interim').textContent = ''; micStatus('');
}

async function handleFinal(text, which) {
  if (!text) return;
  if (which === 'them' && S.live) liveStop();
  const from = which === 'them' ? S.them : S.me;
  const to = which === 'them' ? S.me : S.them;
  const dir = `${langBySr(from).tr.toUpperCase()}→${langBySr(to).tr.toUpperCase()}`;
  try {
    const { text: out, via } = await translate(text, from, to);
    addLog(text, out, dir, via);
    if (which === 'them') {
      const shown = S.original ? `${out} (${text})` : out;
      if (S.live) await liveFinal(shown); else await toGlasses('', shown);
    } else {
      $('showText').textContent = out;
      if (S.tts) speak(out, to);
    }
  } catch (e) {
    toast('Translation failed: ' + e.message);
    if (which === 'them') { if (S.live) await liveFinal(text); else toGlasses('', text); }
  }
}

// ---------- live captions ----------
// While they're talking, one notification is updated in place with the translation so far
// (same tag, no sound), so words appear on the glasses as they speak. When the sentence ends,
// that card gets the final translation and the next sentence starts a new card.
let liveSeq = 0, liveTimer = null, liveBusy = false, livePending = '', liveShown = '', liveFinalSeq = -1, livePostedSeq = -1;
const liveTag = () => 'iohub-live-' + liveSeq;

function liveInterim(text) {
  livePending = text;
  if (!liveTimer) liveTimer = setTimeout(liveFlush, S.liveMs);
}
async function liveFlush() {
  liveTimer = null;
  const text = livePending, seq = liveSeq;
  if (!text) return;
  if (liveBusy) { liveTimer = setTimeout(liveFlush, 150); return; }
  liveBusy = true;
  try {
    const { text: out } = await translate(text, S.them, S.me);
    if (seq === liveSeq && seq !== liveFinalSeq) await showLive(out, false);
  } catch (e) { console.warn('live', e); }
  finally { liveBusy = false; }
}
// Show the newest part of the text (the last card's worth of lines), like scrolling captions.
async function showLive(text, final) {
  if (Notification.permission !== 'granted') return;
  const lines = wrapLines(text);
  const tail = lines.slice(-Math.max(1, S.lines));
  const title = tail[0] || '…', body = tail.slice(1).join('\n');
  const key = title + '|' + body;
  if (!final && key === liveShown) return;
  liveShown = key;
  const reg = swReg || (await navigator.serviceWorker.ready);
  // The first post of a sentence is a normal notification (so the RayNeo app picks it up);
  // later updates to the same card are silent so the phone doesn't buzz on every word.
  const first = livePostedSeq !== liveSeq;
  livePostedSeq = liveSeq;
  await reg.showNotification(title, {
    body, tag: liveTag(), renotify: false, silent: first ? !!S.silent : true, data: { created: Date.now() },
  });
}
function liveStop() {
  clearTimeout(liveTimer); liveTimer = null; livePending = '';
  liveFinalSeq = liveSeq;
}
async function liveFinal(text) {
  const cards = makeCards(text);
  if (cards.length <= 1) {
    await showLive(text, true);
  } else {
    // Long sentence: put its first card in the live slot and add the rest as normal notes.
    await showLive(cards[0].title + ' ' + cards[0].body, true);
    await toGlasses('', cards.slice(1).map((c) => c.title + ' ' + c.body).join(' '));
  }
  liveSeq++; liveShown = '';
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
    else await toGlasses('', out);
    toast(toThem ? 'Shown on screen' : 'Sent to glasses');
  } catch (e) { toast('Translation failed: ' + e.message); }
}

// ---------- reminders ----------
let timers = load('timers', []);
const live = {};
function scheduleTimer(t) {
  const ms = t.at - Date.now();
  live[t.id] = setTimeout(async () => {
    await toGlasses('', '⏰ ' + t.text);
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
  const cards = makeCards(sample);
  $('preview').textContent = cards.map((c, i) => `Card ${i + 1}\n${c.title}${c.body ? '\n' + c.body : ''}`).join('\n\n');
}
function bindSettings() {
  const num = (id, key) => { const el = $(id); el.value = S[key]; el.onchange = () => { S[key] = +el.value || DEFAULTS[key]; saveSettings(); renderPreview(); }; };
  const chk = (id, key) => { const el = $(id); el.checked = !!S[key]; el.onchange = () => { S[key] = el.checked; saveSettings(); }; };
  num('setWidth', 'width'); num('setLines', 'lines'); num('setGap', 'gap');
  const c = $('setClear'); c.value = S.clear; c.onchange = () => { S.clear = Math.max(0, +c.value || 0); saveSettings(); };
  const p = $('setProvider'); p.value = S.provider; p.onchange = () => { S.provider = p.value; saveSettings(); };
  chk('setOriginal', 'original'); chk('setLive', 'live'); chk('setTTS', 'tts'); chk('setWake', 'wake'); chk('setSilent', 'silent');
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

// ---------- install as an app ----------
// Installed (WebAPK), notifications come from "iO Hub". In a Chrome tab they come from "Chrome".
let installEvt = null;
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; updateInstall(); });
window.addEventListener('appinstalled', () => { installEvt = null; updateInstall(); toast('Installed ✓ Open iO Hub from your home screen.'); });
function updateInstall() {
  const card = $('installCard'); if (!card) return;
  card.hidden = isInstalled();
  $('btnInstall').hidden = !installEvt;
  $('installManual').hidden = !!installEvt;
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
  $('btnInstall').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; updateInstall(); };
  updateInstall();
  $('btnTest').onclick = () => toGlasses('', 'Test ✓ If you can read this on your glasses, you\'re all set.');
  $('btnSend').onclick = async () => {
    const text = $('sendText').value.trim(); if (!text) return;
    if (await toGlasses($('sendTitle').value.trim(), text)) toast('Sent');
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
