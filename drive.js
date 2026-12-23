// Google-Anmeldung und Lesezugriff auf den Drive-Ordner. Es wird nie etwas verändert.
//
// Ohne eigenen Server gibt Google nur Zugänge für eine Stunde heraus. Danach holt die App beim
// nächsten Öffnen still einen neuen. Das läuft per Weiterleitung, weil Anmeldefenster (Popups)
// in Home-Bildschirm-Apps auf dem iPhone nicht zuverlässig zurückmelden.
import { CLIENT_ID, ROOT_FOLDER } from './config.js';

const API = 'https://www.googleapis.com/drive/v3/';
const FOLDER = 'application/vnd.google-apps.folder';
const PLAYABLE = new Set(['mp3', 'm4a', 'm4b', 'aac', 'wav', 'aif', 'aiff', 'flac', 'mp4', 'ogg', 'oga', 'opus']);
const home = () => new URL('./', location.href).href;

const get = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const set = (key, value) => localStorage.setItem(key, JSON.stringify(value));

export class NeedsLogin extends Error {
  constructor() { super('Bitte neu bei Google anmelden.'); }
}

export const available = () => !!CLIENT_ID;
export const connected = () => available() && !!get('drive');
export const hasToken = () => (get('driveToken')?.until ?? 0) > Date.now() + 60e3;

let silentFailed = false; // Google will den Nutzer sehen, stilles Erneuern hilft nicht

/** Wechselt zur Google-Anmeldung. „intent“ wird nach der Rückkehr fortgesetzt. */
export function login({ silent = connected() && !silentFailed, intent = null } = {}) {
  const state = crypto.randomUUID();
  set('driveLogin', { state, silent, intent });
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: home(),
    response_type: 'token',
    scope: 'https://www.googleapis.com/auth/drive.readonly',
    state,
  });
  const email = get('drive')?.email;
  if (email) params.set('login_hint', email);
  if (silent) params.set('prompt', 'none');
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

export function logout() {
  ['drive', 'driveToken', 'driveLibrary', 'driveLogin'].forEach((k) => localStorage.removeItem(k));
}

/**
 * Beim Laden der Seite: Antwort von Google auswerten oder den Zugang still erneuern.
 * Ergebnis: { intent, error } oder null, wenn die Seite gerade zu Google wechselt.
 */
export async function begin() {
  const answer = new URLSearchParams(location.hash.slice(1));
  if (answer.has('access_token') || answer.has('error')) {
    history.replaceState(null, '', location.pathname);
    const request = get('driveLogin');
    localStorage.removeItem('driveLogin');
    if (!request || request.state !== answer.get('state')) return { error: 'Die Anmeldung war nicht mehr gültig.' };
    if (answer.has('error')) {
      silentFailed = !!request.silent;
      const denied = answer.get('error') === 'access_denied';
      return { error: request.silent ? null : denied ? 'Google hat den Zugriff nicht erlaubt.' : `Google meldet: ${answer.get('error')}` };
    }
    if (answer.has('scope') && !answer.get('scope').includes('drive.readonly')) {
      return { error: 'Bitte setze bei der Anmeldung den Haken für Google Drive.' };
    }
    set('driveToken', { token: answer.get('access_token'), until: Date.now() + Number(answer.get('expires_in') || 3600) * 1000 });
    if (!get('drive')) set('drive', {});
    return { intent: request.intent };
  }
  if (connected() && !hasToken() && await online()) {
    login({ silent: true });
    return null;
  }
  return {};
}

/** Jede Antwort von Google, auch ein Fehler, beweist eine Verbindung. */
async function online() {
  if (!navigator.onLine) return false;
  try {
    await fetch(`${API}about?fields=kind`, { signal: AbortSignal.timeout(4000) });
    return true;
  } catch { return false; }
}

async function request(path) {
  const token = get('driveToken')?.token;
  if (!token || !hasToken()) throw new NeedsLogin();
  let response;
  try {
    response = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });
  } catch { throw new Error('Keine Internetverbindung.'); }
  if (response.status === 401) {
    localStorage.removeItem('driveToken');
    throw new NeedsLogin();
  }
  if (!response.ok) {
    const reason = await response.json().then((j) => j.error?.message, () => '');
    throw new Error(`Google Drive antwortet mit Fehler ${response.status}. ${reason ?? ''}`.trim());
  }
  return response;
}

export async function download(fileId) {
  const response = await request(`files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`);
  try { return await response.blob(); } catch { throw new Error('Das Laden wurde unterbrochen.'); }
}

async function list(q) {
  const files = [];
  let pageToken;
  do {
    const params = new URLSearchParams({
      q, fields: 'nextPageToken,files(id,name,mimeType,size)', pageSize: '1000',
      supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const page = await (await request(`files?${params}`)).json();
    files.push(...(page.files ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}

const plain = (s) => s.normalize('NFC').trim().toLowerCase();
const isAudio = (f) => {
  const ext = f.name.split('.').pop().toLowerCase();
  return ext !== 'wma' && (f.mimeType.startsWith('audio/') || PLAYABLE.has(ext));
};

async function collect(folderId, prefix, depth, into) {
  for (const f of await list(`'${folderId}' in parents and trashed=false`)) {
    if (f.mimeType === FOLDER) {
      if (depth < 2) await collect(f.id, `${prefix}${f.name}/`, depth + 1, into);
    } else if (isAudio(f)) into.audio.push({ id: f.id, name: f.name, path: prefix + f.name, size: Number(f.size) || 0 });
    else if (f.mimeType.startsWith('image/') && depth === 0) into.images.push(f);
  }
}

/** Alle Hörbuch-Ordner mit ihren Audiodateien, oder null, wenn es den Ordner „Hörbuch“ nicht gibt. */
export async function readFolders() {
  if (!get('drive')?.email) {
    const { user } = await (await request('about?fields=user(emailAddress)')).json();
    set('drive', { email: user.emailAddress });
  }
  // Namen selbst vergleichen, weil „ö“ in Drive unterschiedlich gespeichert sein kann
  const root = (await list(`mimeType='${FOLDER}' and trashed=false`)).find((f) => plain(f.name) === plain(ROOT_FOLDER));
  if (!root) return null;
  const folders = await list(`'${root.id}' in parents and trashed=false and mimeType='${FOLDER}'`);
  const result = [];
  const queue = [...folders];
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let folder = queue.shift(); folder; folder = queue.shift()) {
      const content = { audio: [], images: [] };
      await collect(folder.id, '', 0, content);
      const image = content.images.find((f) => /cover|^folder/i.test(f.name)) ?? content.images[0];
      if (content.audio.length) result.push({ id: folder.id, title: folder.name.normalize('NFC').trim(), files: content.audio, cover: image?.id ?? null });
    }
  }));
  return result.sort((a, b) => a.title.localeCompare(b.title, 'de', { numeric: true }));
}
