// Hörbücher: zwei mitgelieferte Testbücher und eigene Dateien vom iPhone.
import { audioFiles, ownBooks, progress } from './store.js';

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

let books = demos;
export const allBooks = () => books;
export const findBook = (id) => books.find((b) => b.id === id);
export async function loadBooks() {
  books = [...(await ownBooks.all()), ...demos];
}

/** „Prinz 07.mp3“ wird zu Lesung 7: Es zählt die letzte Zahl im Dateinamen. */
export function chapterInfo(filename) {
  const name = filename.normalize('NFC').replace(/\.[a-z0-9]{2,4}$/i, '');
  const number = name.match(/\d+/g)?.at(-1);
  return number === undefined
    ? { number: Infinity, title: name }
    : { number: Number(number), title: `Lesung ${Number(number)}` };
}

export async function addOwnBook(title, files) {
  const id = `own-${Date.now()}`;
  const chapters = files
    .map((file) => ({ file, ...chapterInfo(file.name) }))
    .sort((a, b) => (a.number === b.number ? 0 : a.number - b.number) || a.file.name.localeCompare(b.file.name, 'de', { numeric: true }))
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

/** Liefert die ganze Audiodatei, vom Gerät oder aus dem Netz. Danach geht sie auch offline. */
export async function chapterBlob(chapter) {
  const stored = await audioFiles.get(chapter.id).catch(() => undefined);
  if (stored) return stored;
  if (!chapter.url) throw new Error('Datei ist nicht mehr auf dem Gerät');
  const response = await fetch(chapter.url);
  if (!response.ok) throw new Error(`Laden fehlgeschlagen (${response.status})`);
  const blob = await response.blob();
  audioFiles.put(chapter.id, blob).catch(() => {});
  return blob;
}
