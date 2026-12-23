import { log, offlineBooks, progress } from './store.js';
import * as drive from './drive.js';
import { addOwnBook, allBooks, clearDownloads, covers, downloadBook, findBook, loadBooks, loadCovers, refresh as refreshLibrary, removeOwnBook, status, storedChapters } from './library.js';
import * as player from './player.js';

const $ = (id) => document.getElementById(id);
const view = $('view');
const sheet = $('sheet');
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

const icons = {
  more: '<circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.9l12-7.5a1 1 0 0 0 0-1.8l-12-7.5A1 1 0 0 0 7 4.5z"/>',
  pause: '<rect x="6" y="4" width="4.5" height="16" rx="1.5"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.5"/>',
  moon: '<path d="M20.5 14.6A8.8 8.8 0 0 1 9.4 3.5a.7.7 0 0 0-1-.8 10 10 0 1 0 12.9 12.9.7.7 0 0 0-.8-1z"/>',
  back: '<path d="M15.5 4 7.5 12l8 8" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>',
  prev: '<path d="M6 5h2.5v14H6zM19 5.8v12.4a.8.8 0 0 1-1.2.7L9 12.7a.8.8 0 0 1 0-1.4l8.8-6.2a.8.8 0 0 1 1.2.7z"/>',
  next: '<path d="M15.5 5H18v14h-2.5zM5 5.8v12.4a.8.8 0 0 0 1.2.7l8.8-6.2a.8.8 0 0 0 0-1.4L6.2 5.1A.8.8 0 0 0 5 5.8z"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const time = (s) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor(t / 60) % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(t % 60).padStart(2, '0')}`;
};
const cover = (book) => covers.has(book.id) ? `<div class="cover" style="background-image:url(${covers.get(book.id)})"></div>` : `<div class="cover" style="background-image:url(assets/wash${book.wash}.jpg)" aria-hidden="true">${esc([...book.title][0]?.toUpperCase() ?? '♡')}</div>`;

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), 4000);
}
const failed = (error) => toast(`Das hat nicht geklappt: ${error.message ?? error}`);
/** Fehlt der Google-Zugang, holt ihn die App und macht danach mit „intent“ weiter. */
const playFailed = (intent) => (error) => {
  if (error instanceof drive.NeedsLogin && navigator.onLine) drive.login({ intent });
  else failed(error);
};

// ---------- Ansichten ----------
let openBookId = null;
let rise = true;

/** Wo steht das Buch gerade: laufende Stelle oder gespeicherte. */
function place(book) {
  if (player.state.book?.id === book.id) return { title: player.chapter().title, index: player.state.index, position: player.position() };
  const { index, position } = progress.resumePoint(book);
  return { title: book.chapters[index].title, index, position };
}
const playingBook = (book) => player.state.book?.id === book.id && (player.isPlaying() || player.state.loading);
const started = (book) => { const p = progress.get(book.id); return !!p && !p.finished; };

function renderHome() {
  const books = allBooks();
  const last = findBook(progress.lastBook());
  view.innerHTML = `
    <header><h1 class="script">Hörbuch</h1><button class="icon" data-act="menu" aria-label="Menü">${icon('more')}</button></header>
    ${driveCard()}
    ${last ? `<button class="wash big" data-toggle="${last.id}">${icon('play')}<span><b></b><small></small></span></button>` : ''}
    <div class="grid ${rise ? 'rise' : ''}">
      ${books.map((b, i) => `<article class="book" style="--i:${i}">
        <button class="open" data-open="${b.id}">${cover(b)}<b>${esc(b.title)}</b><small data-sub="${b.id}"></small></button>
        <button class="wash" data-toggle="${b.id}"></button>
      </article>`).join('')}
    </div>
    ${drive.connected() ? '' : `<section class="card">
      <h3>Eigenes Hörbuch testen</h3>
      <p>Wähle Audiodateien aus der Dateien-App. Wenn Google Drive auf dem iPhone installiert ist, findest du dort auch deinen Drive-Ordner.</p>
      <button class="wash" data-act="add">Dateien auswählen</button>
      <input type="file" id="files" accept="audio/*,.mp3,.m4a,.m4b,.aac,.wav,.flac" multiple hidden>
    </section>
    <section class="card" id="test"></section>`}`;
  rise = false;
  renderTest();
  refresh();
}

function driveCard() {
  if (!drive.available()) return '';
  const card = (text, act, label) => `<section class="card first"><p>${text}</p>${act ? `<button class="wash" data-act="${act}">${label}</button>` : ''}</section>`;
  if (!drive.connected()) return card('Verbinde die App mit deinem Google Drive, dann erscheinen hier deine Hörbücher aus dem Ordner „Hörbuch“.', 'login', 'Mit Google anmelden');
  if (status.needsLogin) return card('Der Google-Zugang ist abgelaufen. Geladene Lesungen kannst du weiter hören.', 'login', 'Neu anmelden');
  if (status.error) return card(esc(status.error), 'refresh', 'Nochmal versuchen');
  if (status.rootMissing) return card('Ich finde den Ordner „Hörbuch“ in deinem Google Drive nicht.', 'refresh', 'Nochmal versuchen');
  if (allBooks().length) return '';
  return status.loading ? card('Hörbücher werden aus Google Drive geladen …') : card('Im Ordner „Hörbuch“ sind noch keine Hörbücher. Lege für jedes Hörbuch einen Unterordner mit den Audiodateien an.', 'refresh', 'Aktualisieren');
}

let shown = '';
async function updateLibrary() {
  if (!drive.connected()) return;
  const before = shown;
  const job = refreshLibrary();
  if (!allBooks().length) render();
  await job;
  shown = JSON.stringify([allBooks(), status]);
  if (shown !== before) render();
  await loadCovers(render);
}

const downloading = new Set();
async function showStored(book) {
  const count = await storedChapters(book);
  const button = $('offline');
  if (!button || openBookId !== book.id) return;
  const total = book.chapters.length;
  const busy = downloading.has(book.id);
  setText(button, busy ? `Wird geladen: ${count} von ${total}` : offlineBooks.has(book.id) && count === total ? 'Offline gespeichert · Entfernen' : 'Ganz offline laden');
  button.disabled = busy;
}

function renderBook(book) {
  view.innerHTML = `
    <header><button class="icon" data-act="home" aria-label="Zurück">${icon('back')}</button>
      ${book.drive ? '<button class="link" id="offline" data-act="offline"></button>' : book.demo ? '' : '<button class="link" data-act="delete">Löschen</button>'}</header>
    <div class="head">${cover(book)}<h2>${esc(book.title)}</h2></div>
    <button class="wash big" data-toggle="${book.id}">${icon('play')}<span><b></b><small></small></span></button>
    <div class="chapters">${book.chapters.map((c, i) => `<button data-chapter="${i}"><span>${esc(c.title)}</span><small></small></button>`).join('')}</div>`;
  if (book.drive) showStored(book);
  refresh();
}

function render() {
  const book = openBookId && findBook(openBookId);
  if (book) renderBook(book); else { openBookId = null; renderHome(); }
}

const setHTML = (el, html) => { if (el && el._html !== html) { el._html = html; el.innerHTML = html; } };
const setText = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };

function refresh() {
  if (view.hidden) return;
  for (const button of view.querySelectorAll('[data-toggle]')) {
    const book = findBook(button.dataset.toggle);
    if (!book) continue;
    const on = playingBook(book);
    const label = on ? 'Pause' : started(book) ? 'Weiter hören' : 'Anhören';
    if (button.classList.contains('big')) {
      const p = place(book);
      setText(button.querySelector('b'), on ? 'Pause' : started(book) ? 'Fortsetzen' : 'Anhören');
      setText(button.querySelector('small'), `${openBookId ? '' : `${book.title} · `}${p.title} · ${time(p.position)}`);
      if (button._on !== on) { button._on = on; button.querySelector('svg').outerHTML = icon(on ? 'pause' : 'play'); }
    } else setHTML(button, `${icon(on ? 'pause' : 'play')}${label}`);
  }
  for (const el of view.querySelectorAll('[data-sub]')) {
    const book = findBook(el.dataset.sub);
    const p = book && place(book);
    if (p) setText(el, started(book) ? `${p.title} · ${time(p.position)}` : `${book.chapters.length} ${book.chapters.length === 1 ? 'Lesung' : 'Lesungen'}`);
  }
  if (openBookId) {
    const book = findBook(openBookId);
    const p = place(book);
    view.querySelectorAll('[data-chapter]').forEach((row, i) => {
      const now = started(book) && i === p.index;
      row.classList.toggle('now', now);
      setText(row.querySelector('small'), now ? `weiter bei ${time(p.position)}` : '');
    });
  }
  const { book, sleep, loading } = player.state;
  $('mini').hidden = !book;
  if (book) {
    setText($('miniOpen').querySelector('b'), book.title);
    setText($('miniOpen').querySelector('span'), loading ? 'Wird geladen …' : `${player.chapter().title} · ${time(player.position())}`);
    setHTML($('miniPlay'), icon(player.isPlaying() ? 'pause' : 'play'));
  }
  const left = sleep?.until ? time((sleep.until - Date.now()) / 1000 + 0.999) : sleep ? 'Ende' : '';
  setHTML($('sleep'), icon('moon') + (left && `<span>${left}</span>`));
  refreshSheet();
}

// ---------- Testprotokoll ----------
function testResults() {
  const entries = log.all();
  const good = entries.filter((e) => e.type === 'läuft' && e.hidden);
  // Wechsel im Sperrbildschirm, auf den kein „läuft“ folgte, bevor das iPhone entsperrt wurde
  let stuck = 0;
  entries.forEach((e, i) => {
    if (e.type !== 'wechsel' || !e.hidden) return;
    const after = entries.slice(i + 1).find((x) => ['läuft', 'entsperrt', 'start-fehler', 'audio-fehler'].includes(x.type));
    if (after && !(after.type === 'läuft' && after.hidden)) stuck++;
  });
  const sleeps = entries.filter((e) => e.type === 'sleeptimer' && e.hidden);
  const late = Math.max(0, ...sleeps.map((e) => e.late));
  const locked = entries.filter((e) => e.type === 'taste-play' && e.hidden);
  return [
    { ok: good.length > 0 && !stuck, bad: stuck > 0, title: 'Nächste Lesung startet bei gesperrtem Bildschirm',
      info: good.length || stuck ? `${good.length}× geklappt${stuck ? `, ${stuck}× hängen geblieben` : ''}` : '„Testbuch kurz“ starten, iPhone sperren, mindestens 3 Minuten hören.' },
    { ok: sleeps.length > 0 && late <= 5, bad: late > 5, title: 'Sleeptimer stoppt bei gesperrtem Bildschirm',
      info: sleeps.length ? (late <= 5 ? 'Pünktlich gestoppt' : `Bis zu ${late} Sekunden zu spät`) : '„Testbuch lang“ starten, Mond antippen, 2 Minuten wählen, iPhone sperren.' },
    { ok: locked.length > 0, title: 'Weiterspielen vom Sperrbildschirm',
      info: locked.length ? 'Play-Taste kam an. Lief der Ton danach wirklich?' : 'Auf dem Sperrbildschirm pausieren, eine Minute warten, wieder auf Play tippen.' },
  ];
}

function renderTest() {
  const box = $('test');
  if (!box) return;
  box.innerHTML = `<h3>Test bei gesperrtem Bildschirm</h3>
    ${standalone ? '' : '<p><b>Zuerst:</b> In Safari auf Teilen tippen, dann „Zum Home-Bildschirm“. Öffne die App danach über ihr Symbol, sonst zählt der Test nicht.</p>'}
    <ul class="checks">${testResults().map((r) => `<li class="${r.bad ? 'bad' : r.ok ? 'ok' : ''}"><i>${r.bad ? '!' : r.ok ? '✓' : ''}</i><div>${r.title}<small>${r.info}</small></div></li>`).join('')}</ul>
    <button class="link" data-act="report">Testbericht kopieren</button>`;
}

function report() {
  const head = [
    `Hörbuch-Test ${new Date().toLocaleString('de-DE')}`,
    navigator.userAgent,
    `Home-Bildschirm-App: ${standalone ? 'ja' : 'nein'}`,
    ...testResults().map((r) => `${r.bad ? 'FEHLER' : r.ok ? 'OK' : 'offen'}: ${r.title} (${r.info})`),
  ];
  const lines = log.all().slice(-120).map(({ t, hidden, type, ...rest }) =>
    `${new Date(t).toLocaleTimeString('de-DE')} ${hidden ? '[gesperrt] ' : ''}${type} ${Object.entries(rest).map(([k, v]) => `${k}=${v}`).join(' ')}`);
  return [...head, '', ...lines].join('\n');
}

// ---------- Untere Fenster ----------
let sheetKind = null;
let dragging = false;
function openSheet(kind, html) {
  sheetKind = kind;
  sheet.innerHTML = html;
  if (!sheet.open) sheet.showModal();
  refreshSheet();
}
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener('close', () => { sheetKind = null; dragging = false; });
const closeButton = '<button class="link sheetClose" data-act="close">Schließen</button>';

const sleepSheet = () => openSheet('sleep', `<h2>Sleeptimer</h2><div class="opts">
  ${[2, 5, 10, 15, 20, 30, 45, 60, 90].map((m) => `<button data-sleep="${m}">${m} Min</button>`).join('')}
  <button class="wide" data-sleep="chapter">Ende der Lesung</button>
  ${player.state.sleep ? '<button class="wide" data-sleep="off">Ausschalten</button>' : ''}</div>${closeButton}`);

const playerSheet = () => openSheet('player', `<div class="now-playing">${cover(player.state.book)}
  <h2>${esc(player.state.book.title)}</h2><div id="pTitle"></div>
  <input type="range" id="pSeek" min="0" step="1" aria-label="Stelle in der Lesung">
  <div class="times"><span id="pNow"></span><span id="pEnd"></span></div>
  <div class="controls">
    <button data-act="prev" aria-label="Vorherige Lesung">${icon('prev')}</button>
    <button data-act="back30" class="sec" aria-label="30 Sekunden zurück">−30</button>
    <button data-act="toggle" class="wash main" id="pPlay" aria-label="Wiedergabe"></button>
    <button data-act="fwd30" class="sec" aria-label="30 Sekunden vor">+30</button>
    <button data-act="next" aria-label="Nächste Lesung">${icon('next')}</button>
  </div></div>${closeButton}`);

function refreshSheet() {
  if (sheetKind !== 'player') return;
  if (!player.state.book) { sheet.close(); return; }
  const slider = $('pSeek');
  setText($('pTitle'), player.chapter().title);
  slider.max = Math.floor(player.duration()) || 1;
  if (!dragging) slider.value = player.position();
  setText($('pNow'), time(dragging ? slider.value : player.position()));
  setText($('pEnd'), time(player.duration()));
  setHTML($('pPlay'), icon(player.isPlaying() ? 'pause' : 'play'));
}
sheet.addEventListener('input', (e) => { if (e.target.id === 'pSeek') { dragging = true; refreshSheet(); } });
sheet.addEventListener('change', (e) => { if (e.target.id === 'pSeek') { dragging = false; player.seek(Number(e.target.value)); } });

let picked = [];
view.addEventListener('change', (e) => {
  if (e.target.id !== 'files' || !e.target.files.length) return;
  picked = [...e.target.files];
  const guess = picked[0].name.normalize('NFC').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[\s_\-–.]*\d+\s*$/, '').trim() || 'Mein Hörbuch';
  openSheet('add', `<h2>Neues Hörbuch</h2><p>${picked.length} ${picked.length === 1 ? 'Datei' : 'Dateien'} ausgewählt. Wie heißt das Hörbuch?</p>
    <input type="text" id="title" value="${esc(guess)}" maxlength="80" aria-label="Titel">
    <button class="wash" data-act="saveBook">Speichern</button>${closeButton}`);
});

// ---------- Bedienung ----------
const toggleBook = (book) => {
  if (playingBook(book)) player.pause();
  else player.resumeBook(book).catch(playFailed({ book: book.id }));
};
const actions = {
  home() { openBookId = null; render(); scrollTo(0, 0); },
  add() { $('files').click(); },
  login() { drive.login({ silent: false }); },
  menu() {
    openSheet('menu', `<h2>Menü</h2><div class="opts">
      ${drive.connected() ? `<button class="wide" data-act="refresh">Hörbücher aktualisieren</button>
      <button class="wide" data-act="clear">Geladene Lesungen löschen</button>
      <button class="wide" data-act="logout">Von Google abmelden</button>` : ''}
      <button class="wide" data-act="report">Testbericht kopieren</button></div>${closeButton}`);
  },
  async refresh() {
    sheet.close();
    if (!drive.hasToken() && navigator.onLine) { drive.login(); return; }
    toast('Wird aktualisiert …');
    await updateLibrary();
    toast(status.error ?? 'Alles ist auf dem neuesten Stand.');
  },
  async clear() {
    player.stop();
    await clearDownloads();
    sheet.close();
    toast('Gelöscht. Beim Hören werden die Lesungen wieder geladen.');
  },
  async logout() {
    player.stop();
    await clearDownloads();
    drive.logout();
    await loadBooks();
    sheet.close();
    render();
  },
  async offline() {
    const book = findBook(openBookId);
    if (offlineBooks.has(book.id) && await storedChapters(book) === book.chapters.length) {
      if (player.state.book?.id === book.id) player.stop();
      await clearDownloads(book);
      showStored(book);
      return;
    }
    downloading.add(book.id);
    showStored(book);
    try {
      await downloadBook(book, () => showStored(book));
      toast(`„${book.title}“ ist jetzt offline gespeichert.`);
    } catch (error) { playFailed({ open: book.id })(error); }
    downloading.delete(book.id);
    showStored(book);
  },
  close() { sheet.close(); },
  prev() { player.skip(-1); },
  next() { player.skip(1); },
  back30() { player.seek(player.position() - 30); },
  fwd30() { player.seek(player.position() + 30); },
  toggle() { if (player.isPlaying()) player.pause(); else player.play(); },
  async saveBook(button) {
    button.disabled = true;
    button.textContent = 'Wird gespeichert …';
    try {
      await addOwnBook($('title').value.trim() || 'Mein Hörbuch', picked);
      navigator.storage?.persist?.().catch(() => {});
      sheet.close();
      render();
      scrollTo(0, 0);
      toast('Das Hörbuch ist gespeichert.');
    } catch (error) {
      sheet.close();
      failed(error);
    }
  },
  delete() {
    openSheet('delete', `<h2>Hörbuch löschen?</h2><p>Es wird nur aus dieser App entfernt. Deine Originaldateien bleiben erhalten.</p>
      <button class="wash" data-act="reallyDelete">Löschen</button><button class="link sheetClose" data-act="close">Abbrechen</button>`);
  },
  async reallyDelete() {
    const book = findBook(openBookId);
    if (player.state.book?.id === book.id) player.stop();
    sheet.close();
    try { await removeOwnBook(book); } catch (error) { failed(error); }
    actions.home();
  },
  async report() {
    if (sheet.open) sheet.close();
    const text = report();
    try {
      await navigator.clipboard.writeText(text);
      toast('Kopiert. Du kannst den Bericht jetzt in den Chat einfügen.');
    } catch {
      openSheet('report', `<h2>Testbericht</h2><textarea readonly>${esc(text)}</textarea>${closeButton}`);
    }
  },
};
document.addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (!button || button.id === 'splash') return;
  const { open, toggle, chapter, sleep, act } = button.dataset;
  if (open) { openBookId = open; render(); scrollTo(0, 0); }
  else if (toggle) toggleBook(findBook(toggle));
  else if (chapter) {
    const book = findBook(openBookId);
    const p = started(book) ? place(book) : null;
    if (p?.index === Number(chapter)) toggleBook(book);
    else player.playChapter(book, Number(chapter)).catch(playFailed({ book: book.id, index: Number(chapter) }));
  } else if (sleep) {
    player.setSleep(sleep === 'off' ? null : sleep === 'chapter' ? sleep : Number(sleep));
    sheet.close();
  } else if (act) actions[act](button);
});
$('sleep').addEventListener('click', sleepSheet);
$('miniOpen').addEventListener('click', playerSheet);
$('miniPlay').addEventListener('click', actions.toggle);
player.onChange(() => { if (!document.hidden) refresh(); });
document.addEventListener('playererror', () => toast('Diese Datei kann das iPhone nicht abspielen.'));
document.addEventListener('visibilitychange', () => { if (!document.hidden && !view.hidden) { renderTest(); refresh(); updateLibrary(); } });
setInterval(() => { if (!document.hidden && !view.hidden && drive.hasToken()) updateLibrary(); }, 5 * 60e3);

// ---------- Start: Harfe, Schriftzug, dann steigen die Hörbücher auf ----------
const returned = drive.available() ? await drive.begin() : {};
if (returned === null) await new Promise(() => {}); // wechselt gerade zu Google
const ready = loadBooks().catch((error) => log.add('speicher-fehler', { info: String(error) }));
const intent = returned.intent;
document.body.classList.add('ready');
const harp = new Audio('assets/harp.mp3');
harp.preload = 'auto';

function fly() {
  const love = $('love');
  const w = innerWidth;
  const h = innerHeight;
  const bw = love.offsetWidth;
  const bh = love.offsetHeight;
  const frames = Array.from({ length: 41 }, (_, i) => {
    const p = i / 40;
    const x = -w * 0.8 + p * w * 2.6 - bw / 2;
    const y = h * 0.42 - Math.sin(p * 2 * Math.PI) * h * 0.08 - bh / 2;
    return { transform: `translate(${x}px, ${y}px) rotate(${-Math.cos(p * 2 * Math.PI) * 9}deg) scale(${0.8 + 0.3 * Math.sin(p * Math.PI)})` };
  });
  return love.animate(frames, { duration: 3600, easing: 'cubic-bezier(.1,.7,.9,.3)', fill: 'both' }).finished;
}

let phase = 0;
async function enter() {
  if (phase === 2) return;
  phase = 2;
  await ready;
  $('splash').classList.add('gone');
  view.hidden = $('dock').hidden = false;
  if (intent?.open) openBookId = intent.open;
  render();
  if (returned.error) toast(returned.error);
  updateLibrary();
  setTimeout(() => { $('splash').hidden = true; }, 500);
}
$('splash').addEventListener('click', () => {
  if (phase === 1) { enter(); return; } // zweites Tippen überspringt
  if (phase) return;
  phase = 1;
  player.unlock();
  const wanted = intent?.book && findBook(intent.book);
  if (wanted) { // zurück von Google: direkt weiterspielen
    const start = intent.index === undefined ? player.resumeBook(wanted) : player.playChapter(wanted, intent.index);
    start.catch(failed);
    enter();
    return;
  }
  harp.play().catch(() => {});
  $('splash').classList.add('fly');
  fly().then(enter, enter);
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
