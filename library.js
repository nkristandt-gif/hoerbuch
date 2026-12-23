// Hörbücher aus Google Drive, eigene Dateien vom iPhone und (ohne Drive) zwei Testbücher.
import { AHEAD_BYTES } from './config.js';
import * as drive from './drive.js';
import { audioFiles, driveLibrary, log, offlineBooks, ownBooks, progress } from './store.js';

const demo = (id, title, prefix, count, wash) => ({
  id, title, wash, demo: true,
  chapters: Array.from({ length: count }, (_, i) => ({
    id: `${id}/${i + 1}`, title: `Lesung ${i + 1}`, url: `audio/${prefix}-0${i + 1}.mp3`,
  })),
});
const demos = [
  demo('demo-kurz', 'Testbuch kurz', 'test', 5, 2),
  demo('demo-lang', 'Testbuch lang', 'lang', 3, 4),
];

let own = [];
let books = demos;
export const covers = new Map(); // Buch-ID -> Bildadresse
export const status = { loading: false, error: null, needsLogin: false, rootMissing: false };
export const allBooks = () => books;
export const findBook = (id) => books.find((b) => b.id === id);

const arrange = () => { books = drive.connected() ? [...driveLibrary.get(), ...own] : [...own, ...demos]; };

export async function loadBooks() {
  arrange();
  own = await ownBooks.all();
  arrange();
}

/** „Prinz 07.mp3“ wird zu Lesung 7: Es zählt die letzte Zahl im Dateinamen. */
export function chapterInfo(filename) {
  const name = filename.normalize('NFC').replace(/\.[a-z0-9]{2,4}$/i, '');
  const number = name.match(/\d+/g)?.at(-1);
  return number === undefined
    ? { number: Infinity, title: name.replaceAll('_', ' ').trim() }
    : { number: Number(number), title: `Lesung ${Number(number)}` };
}

const byNumber = (a, b) => (a.number === b.number ? 0 : a.number - b.number)
  || a.path.localeCompare(b.path, 'de', { numeric: true });

// ---------- Google Drive ----------
const washFor = (id) => [...id].reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) % 2147483647, 0) % 6;

/** Liest den Drive-Ordner neu ein. */
export async function refresh() {
  if (!drive.connected() || status.loading) return;
  status.loading = true;
  try {
    const folders = await drive.readFolders();
    status.rootMissing = !folders;
    driveLibrary.set((folders ?? []).map((f) => ({
      id: f.id, title: f.title, cover: f.cover, wash: washFor(f.id), drive: true,
      chapters: f.files.map((a) => ({ ...a, ...chapterInfo(a.name) })).sort(byNumber)
        .map(({ id, title, size }) => ({ id, title, size, drive: true })),
    })));
    status.error = null;
    status.needsLogin = false;
  } catch (error) {
    status.needsLogin = error instanceof drive.NeedsLogin;
    status.error = status.needsLogin ? null : error.message;
  } finally {
    status.loading = false;
    arrange();
  }
}

/** Cover laden, verkleinern und merken. Meldet jedes neue Bild. */
export async function loadCovers(onNew) {
  for (const book of books) {
    if (!book.cover || covers.has(book.id)) continue;
    try {
      const key = `cover/${book.cover}`;
      let image = await audioFiles.get(key);
      if (!image) {
        image = await shrink(await drive.download(book.cover));
        await audioFiles.put(key, image);
      }
      covers.set(book.id, image);
      onNew();
    } catch { /* ohne Cover gibt es die Aquarellkachel */ }
  }
}

async function shrink(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(600, side);
    canvas.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}

// ---------- Eigene Dateien ----------
export async function addOwnBook(title, files) {
  const id = `own-${Date.now()}`;
  const chapters = files
    .map((file) => ({ file, path: file.name, ...chapterInfo(file.name) }))
    .sort(byNumber)
    .map((c, i) => ({ file: c.file, id: `${id}/${i + 1}`, title: c.title }));
  const stored = [];
  try {
    for (const c of chapters) {
      await audioFiles.put(c.id, c.file);
      stored.push(c.id);
    }
    await ownBooks.put({
      id, title, wash: books.length % 6,
      chapters: chapters.map(({ id: chapterId, title: t }) => ({ id: chapterId, title: t })),
    });
  } catch (error) {
    await Promise.allSettled(stored.map(audioFiles.remove));
    throw error;
  }
  await loadBooks();
}

export async function removeOwnBook(book) {
  await ownBooks.remove(book.id);
  await Promise.allSettled(book.chapters.map((c) => audioFiles.remove(c.id)));
  progress.forget(book.id);
  await loadBooks();
}

// ---------- Audiodateien ----------
const running = new Map(); // Kapitel-ID -> laufender Ladevorgang

/** Liefert die ganze Audiodatei, vom Gerät oder aus dem Netz. */
export function chapterBlob(chapter) {
  let job = running.get(chapter.id);
  if (!job) {
    job = loadBlob(chapter).finally(() => running.delete(chapter.id));
    running.set(chapter.id, job);
  }
  return job;
}

async function loadBlob(chapter) {
  const stored = await audioFiles.get(chapter.id).catch(() => undefined);
  if (stored) return stored;
  let blob;
  if (chapter.drive) blob = await drive.download(chapter.id);
  else if (chapter.url) {
    const response = await fetch(chapter.url);
    if (!response.ok) throw new Error(`Laden fehlgeschlagen (${response.status})`);
    blob = await response.blob();
  } else throw new Error('Die Datei ist nicht mehr auf dem Gerät.');
  await audioFiles.put(chapter.id, blob).catch((error) => log.add('speichern-fehler', { info: error?.name }));
  return blob;
}

let aheadTicket = 0;
/** Lädt die nächsten Lesungen im Voraus, damit es auch ohne Netz oder Google-Zugang weitergeht. */
export async function loadAhead(book, index) {
  if (!book.drive) return;
  const mine = ++aheadTicket;
  const stored = new Set(await audioFiles.keys());
  // Schon Gehörtes aufräumen, außer das Buch soll ganz offline bleiben
  if (!offlineBooks.has(book.id)) {
    for (const c of book.chapters.slice(0, Math.max(0, index - 2))) {
      if (stored.has(c.id)) await audioFiles.remove(c.id);
    }
  }
  let bytes = 0;
  for (const c of book.chapters.slice(index + 1)) {
    if (mine !== aheadTicket || bytes >= AHEAD_BYTES) return;
    if (!stored.has(c.id)) {
      try { await chapterBlob(c); } catch (error) { log.add('vorladen-fehler', { info: error.message }); return; }
    }
    bytes += c.size || 10e6;
  }
}

/** Ganzes Hörbuch aufs Gerät laden. Meldet nach jeder Lesung, wie viele da sind. */
export async function downloadBook(book, onStep) {
  offlineBooks.set(book.id, true);
  await navigator.storage?.persist?.().catch(() => {});
  for (const c of book.chapters) {
    if (!offlineBooks.has(book.id)) return;
    await chapterBlob(c);
    if (!(await audioFiles.keys()).includes(c.id)) throw new Error('Auf dem iPhone ist nicht genug Platz.');
    await onStep();
  }
}

export const storedChapters = async (book) => {
  const keys = new Set(await audioFiles.keys());
  return book.chapters.filter((c) => keys.has(c.id)).length;
};

export async function clearDownloads(only) {
  const list = only ? [only] : driveLibrary.get();
  for (const book of list) {
    offlineBooks.set(book.id, false);
    await Promise.allSettled(book.chapters.map((c) => audioFiles.remove(c.id)));
  }
}
