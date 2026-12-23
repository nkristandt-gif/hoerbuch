// Wiedergabe. Besonderheit iPhone: Endet eine Audiodatei bei gesperrtem Bildschirm von selbst,
// beendet iOS die Audiositzung, und die nächste Datei startet nicht mehr (WebKit-Fehler 261858).
// Deshalb steht das Audio-Element auf „loop“: Am Ende springt es an den Anfang zurück, statt zu enden.
// Diesen Rücksprung erkennen wir und wechseln sofort zur nächsten, schon geladenen Lesung.
import { log, progress } from './store.js';
import { chapterBlob, covers, loadAhead } from './library.js';

const audio = document.getElementById('audio');
audio.loop = true;

const REWIND_AFTER_MS = 60 * 60 * 1000;
export const state = { book: null, index: 0, loading: false, sleep: null };
export const chapter = () => state.book?.chapters[state.index];
export const isPlaying = () => !!state.book && !audio.paused;
export const position = () => (pendingSeek ?? audio.currentTime) || 0;
export const duration = () => (Number.isFinite(audio.duration) ? audio.duration : 0);

const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
const changed = () => listeners.forEach((fn) => fn());

let ticket = 0;         // macht veraltete Ladevorgänge ungültig
let current = null;     // { id, url } der laufenden Lesung
let next = null;        // { id, url, ready } der vorgeladenen Lesung
let pendingSeek = null; // Zielstelle, bis die Datei bereit ist
let lastPos = 0;
let lastSave = 0;
let ownPause = false;
let switchedAt = 0;     // Zeitpunkt des letzten automatischen Wechsels
let pausedAt = 0;

try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* älteres iOS */ }

/** Muss direkt in einem Fingertipp laufen, damit das iPhone spätere Starts erlaubt. */
export function unlock() {
  if (audio.src) return;
  const wav = new Uint8Array(44 + 1600).fill(128);
  const v = new DataView(wav.buffer);
  const text = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + 1600, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  text(36, 'data'); v.setUint32(40, 1600, true);
  audio.src = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
  const mine = ticket;
  audio.play().then(() => { if (mine === ticket) audio.pause(); }).catch(() => {});
}

function save() {
  if (!state.book || pendingSeek !== null || state.loading) return;
  progress.save(state.book.id, chapter().id, audio.currentTime);
  lastSave = Date.now();
}

function dropNext() {
  if (next?.url) URL.revokeObjectURL(next.url);
  next = null;
}

async function preloadNext() {
  const { book, index } = state;
  const following = book?.chapters[index + 1];
  if (!following || next?.id === following.id) return;
  dropNext();
  const entry = { id: following.id, url: null };
  next = entry;
  try {
    const blob = await chapterBlob(following);
    if (next === entry) entry.url = URL.createObjectURL(blob);
    if (state.book === book && state.index === index) loadAhead(book, index).catch(() => {});
  } catch (error) {
    if (next === entry) next = null;
    log.add('vorladen-fehler', { info: String(error.message ?? error) });
  }
}

function start(url, id, at) {
  const old = current;
  current = { id, url };
  state.loading = false;
  pendingSeek = at > 0 ? at : null;
  lastPos = 0;
  audio.src = url;
  audio.play().catch((error) => {
    if (current?.url !== url || error.name === 'AbortError') return;
    log.add('start-fehler', { info: error.name });
    changed();
  });
  if (old) URL.revokeObjectURL(old.url);
  updateSession();
  changed();
  preloadNext();
}

export async function playChapter(book, index, at = 0) {
  if (state.book && !audio.paused) save();
  const mine = ++ticket;
  const target = book.chapters[index];
  state.book = book;
  state.index = index;
  if (next?.id === target.id && next.url) {
    const { url } = next;
    next = null;
    start(url, target.id, at);
    return;
  }
  pauseQuietly();
  state.loading = true;
  pendingSeek = at;
  changed();
  try {
    const blob = await chapterBlob(target);
    if (mine === ticket) start(URL.createObjectURL(blob), target.id, at);
  } catch (error) {
    if (mine !== ticket) return;
    state.loading = false;
    pendingSeek = null;
    state.book = null;
    log.add('laden-fehler', { info: String(error.message ?? error) });
    changed();
    throw error;
  }
}

export function resumeBook(book) {
  if (state.book?.id === book.id && !state.loading) { play(); return Promise.resolve(); }
  const point = progress.resumePoint(book);
  if (point.rewound) log.add('30s-zurück');
  return playChapter(book, point.index, point.position);
}

export function play() {
  if (!state.book || state.loading || !audio.paused) return;
  if (pausedAt && Date.now() - pausedAt > REWIND_AFTER_MS) {
    seek(position() - 30);
    log.add('30s-zurück');
  }
  audio.play().catch((error) => { log.add('start-fehler', { info: error.name }); changed(); });
}

function pauseQuietly() {
  if (audio.paused) return;
  ownPause = true;
  audio.pause();
}

export function pause() {
  save();
  pauseQuietly();
  changed();
}

export function seek(to) {
  if (!state.book) return;
  const target = Math.min(Math.max(0, to), Math.max(0, duration() - 1));
  lastPos = target; // eigener Sprung, kein Ende der Lesung
  if (audio.readyState >= 1) audio.currentTime = target;
  else pendingSeek = target;
  save();
  updatePosition();
  changed();
}

export function skip(step) {
  if (!state.book) return;
  if (step < 0 && (position() > 5 || state.index === 0)) { seek(0); return; }
  const index = state.index + step;
  if (index < state.book.chapters.length) playChapter(state.book, index).catch(() => {});
}

export function setSleep(mode) { // Minuten, 'chapter' oder null
  state.sleep = mode === null ? null : mode === 'chapter' ? { chapter: true } : { until: Date.now() + mode * 60000 };
  changed();
}

function checkSleep() {
  if (!state.sleep?.until || Date.now() < state.sleep.until) return;
  const late = Math.round((Date.now() - state.sleep.until) / 1000);
  const wasPlaying = isPlaying();
  state.sleep = null;
  if (wasPlaying) {
    log.add('sleeptimer', { late });
    pause();
  }
  changed();
}

function chapterEnded(via) {
  const { book, index } = state;
  const last = index === book.chapters.length - 1;
  const following = book.chapters[index + 1];
  lastPos = 0;
  if (state.sleep?.chapter || last) {
    const slept = !!state.sleep?.chapter;
    state.sleep = null;
    pauseQuietly();
    if (last) {
      progress.save(book.id, book.chapters[0].id, 0, true);
      log.add('buch-ende', { via });
      stop();
    } else {
      progress.save(book.id, following.id, 0);
      if (slept) log.add('sleeptimer', { late: 0, chapter: true });
      stop();
    }
    return;
  }
  const preloaded = next?.id === following.id && !!next.url;
  log.add('wechsel', { via, preloaded, to: following.title });
  switchedAt = Date.now();
  progress.save(book.id, following.id, 0);
  playChapter(book, index + 1).catch(() => {});
}

/** Nimmt das Buch aus dem Player. „Weiter hören“ lädt es an der gespeicherten Stelle neu. */
export function stop() {
  ticket++;
  pauseQuietly();
  dropNext();
  state.book = null;
  state.loading = false;
  pendingSeek = null;
  pausedAt = 0;
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
  changed();
}

function checkWrap() {
  if (!state.book || pendingSeek !== null || state.loading || audio.src !== current?.url) return;
  const now = audio.currentTime;
  const minimum = Math.min(3, duration() / 2);
  if (lastPos > minimum && now < 1.5 && lastPos - now > minimum / 2) chapterEnded('loop');
  else lastPos = now;
}

audio.addEventListener('seeking', checkWrap);
audio.addEventListener('timeupdate', () => {
  checkWrap();
  if (!state.book) return;
  if (isPlaying() && Date.now() - lastSave > 5000) { save(); updatePosition(); }
  checkSleep();
  changed();
});
audio.addEventListener('ended', () => { if (state.book && audio.src === current?.url) chapterEnded('ended'); });
audio.addEventListener('loadedmetadata', () => {
  if (audio.src !== current?.url) return;
  if (pendingSeek !== null) {
    const target = Math.min(pendingSeek, Math.max(0, duration() - 1));
    lastPos = target;
    audio.currentTime = target;
    pendingSeek = null;
  }
  updatePosition();
  changed();
});
audio.addEventListener('playing', () => {
  if (!state.book) return;
  ownPause = false;
  pausedAt = 0;
  if (switchedAt) {
    log.add('läuft', { gap: Date.now() - switchedAt, title: chapter().title });
    switchedAt = 0;
  }
  registerButtons(); // iOS beachtet die Tasten erst, wenn der Ton wirklich läuft
  updateSession();
  changed();
});
audio.addEventListener('pause', () => {
  if (!state.book) return;
  pausedAt = Date.now();
  if (!ownPause && !state.loading) { save(); log.add('fremde-pause'); }
  ownPause = false;
  updateSession();
  changed();
});
audio.addEventListener('error', () => {
  if (!state.book || audio.src !== current?.url) return;
  log.add('audio-fehler', { info: audio.error?.message || String(audio.error?.code) });
  stop();
  document.dispatchEvent(new CustomEvent('playererror'));
});
setInterval(() => { checkSleep(); if (state.sleep) changed(); }, 1000);
document.addEventListener('visibilitychange', () => {
  if (state.book) log.add(document.hidden ? 'gesperrt' : 'entsperrt', { playing: isPlaying() });
  if (document.hidden && isPlaying()) save();
  checkSleep();
});
window.addEventListener('pagehide', () => { if (isPlaying()) save(); });

function registerButtons() {
  if (!('mediaSession' in navigator)) return;
  const set = (name, fn) => { try { navigator.mediaSession.setActionHandler(name, fn); } catch { /* nicht unterstützt */ } };
  set('play', () => { log.add('taste-play'); play(); });
  set('pause', () => { log.add('taste-pause'); pause(); });
  set('previoustrack', () => skip(-1));
  set('nexttrack', () => skip(1));
  set('seekto', (e) => seek(e.seekTime));
  set('seekbackward', null); // sonst zeigt iOS ±10 s statt Lesung vor/zurück
  set('seekforward', null);
}

function updateSession() {
  if (!('mediaSession' in navigator) || !state.book) return;
  const c = chapter();
  const cover = covers.get(state.book.id);
  const key = `${c.id}${cover ? '+cover' : ''}`;
  if (updateSession.key !== key) {
    updateSession.key = key;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: c.title, artist: state.book.title, album: 'Hörbuch',
      artwork: [{ src: cover ?? new URL(`assets/wash${state.book.wash}.jpg`, location.href).href, sizes: '600x600', type: 'image/jpeg' }],
    });
  }
  navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
}

function updatePosition() {
  if (!navigator.mediaSession?.setPositionState || !duration() || pendingSeek !== null) return;
  try {
    navigator.mediaSession.setPositionState({ duration: duration(), playbackRate: 1, position: Math.min(audio.currentTime, duration()) });
  } catch { /* unwichtig */ }
}
