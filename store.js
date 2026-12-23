// Speicher: Fortschritt und Protokoll in localStorage, Audiodateien und eigene Bücher in IndexedDB.

const LONG_PAUSE_MS = 60 * 60 * 1000;
const REWIND_S = 30;

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const write = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Speicher voll */ }
};

export const progress = {
  get: (bookId) => read('progress', {})[bookId],
  lastBook: () => read('lastBook', null),
  save(bookId, chapterId, position, finished = false) {
    const all = read('progress', {});
    all[bookId] = { chapterId, position: Math.max(0, position), at: Date.now(), finished };
    write('progress', all);
    write('lastBook', bookId);
  },
  forget(bookId) {
    const all = read('progress', {});
    delete all[bookId];
    write('progress', all);
    if (this.lastBook() === bookId) write('lastBook', null);
  },
  /** Einstiegsstelle. Nach über einer Stunde Pause geht es 30 Sekunden früher los. */
  resumePoint(book) {
    const saved = this.get(book.id);
    const index = saved ? book.chapters.findIndex((c) => c.id === saved.chapterId) : -1;
    if (index < 0 || saved.finished) return { index: 0, position: 0, rewound: false };
    const rewound = saved.position > 0 && Date.now() - saved.at > LONG_PAUSE_MS;
    return { index, position: rewound ? Math.max(0, saved.position - REWIND_S) : saved.position, rewound };
  },
};

export const log = {
  all: () => read('log', []),
  add(type, data = {}) {
    const entries = read('log', []);
    entries.push({ t: Date.now(), hidden: document.hidden, type, ...data });
    write('log', entries.slice(-400));
  },
  clear: () => write('log', []),
};

/** Zuletzt gelesener Stand des Drive-Ordners, damit die App sofort und offline startet. */
export const driveLibrary = {
  get: () => read('driveLibrary', []),
  set: (books) => write('driveLibrary', books),
};

/** Bücher, die ganz auf dem Gerät bleiben sollen. */
export const offlineBooks = {
  has: (id) => read('offline', []).includes(id),
  set: (id, on) => write('offline', [...read('offline', []).filter((x) => x !== id), ...(on ? [id] : [])]),
};

let opening;
function db() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('hoerbuch', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('audio');
      req.result.createObjectStore('books', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opening = undefined; reject(req.error); };
  });
  return opening;
}

async function tx(store, mode, run) {
  const t = (await db()).transaction(store, mode);
  return new Promise((resolve, reject) => {
    const req = run(t.objectStore(store));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

export const audioFiles = {
  get: (id) => tx('audio', 'readonly', (s) => s.get(id)),
  keys: () => tx('audio', 'readonly', (s) => s.getAllKeys()),
  put: (id, blob) => tx('audio', 'readwrite', (s) => s.put(blob, id)),
  remove: (id) => tx('audio', 'readwrite', (s) => s.delete(id)),
};

export const ownBooks = {
  all: () => tx('books', 'readonly', (s) => s.getAll()),
  put: (book) => tx('books', 'readwrite', (s) => s.put(book)),
  remove: (id) => tx('books', 'readwrite', (s) => s.delete(id)),
};
