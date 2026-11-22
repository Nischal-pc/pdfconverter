/**
 * Browser-only storage for PdfFlow. Everything lives in this browser's IndexedDB:
 *  - "history": one entry per processed result, including the output file itself,
 *    so downloads still work after a reload. Nothing is sent to a server.
 *  - "saved_documents": kept for older saved files (unchanged API).
 *
 * The user can clear all of it from the History page at any time.
 */

const DB_NAME = 'pdfflow_local_db';
const DB_VERSION = 2;
const LEGACY_STORE = 'saved_documents';
const HISTORY_STORE = 'history';
export const HISTORY_LIMIT = 100;
/** Entries (and their files) are deleted this long after they were created. */
export const HISTORY_TTL_MS = 24 * 60 * 60 * 1000;

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      return reject(new Error('This browser does not support local storage (IndexedDB).'));
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(LEGACY_STORE)) {
        db.createObjectStore(LEGACY_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(HISTORY_STORE)) {
        const store = db.createObjectStore(HISTORY_STORE, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt');
      }
    };
    request.onsuccess = (e) => resolve(e.target.result);
    request.onerror = (e) => {
      dbPromise = null;
      reject(e.target.error);
    };
  });
  return dbPromise;
}

function run(storeName, mode, action) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = action(store);
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Storage transaction aborted'));
      })
  );
}

const newId = () =>
  (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

/**
 * Saves one finished result. `blob` is the output file; `size` is its byte length.
 * Oldest entries beyond HISTORY_LIMIT are removed so storage stays bounded.
 */
export async function addHistoryEntry({ toolId, toolLabel, inputFiles, outputFile, mime, blob }) {
  const entry = {
    id: newId(),
    toolId,
    toolLabel,
    inputFiles: inputFiles || '',
    outputFile: outputFile || 'output',
    mime: mime || blob?.type || 'application/octet-stream',
    size: blob?.size || 0,
    blob: blob || null,
    createdAt: new Date().toISOString(),
    status: 'success',
  };
  await run(HISTORY_STORE, 'readwrite', (store) => store.put(entry));
  await trimHistory();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('pdfflow:history'));
  return entry.id;
}

/** Lists history without the file bodies (fast, for the list view). */
export async function listHistory() {
  const all = await run(HISTORY_STORE, 'readonly', (store) => store.getAll());
  const cutoff = Date.now() - HISTORY_TTL_MS;
  const expired = (all || []).filter((e) => new Date(e.createdAt).getTime() < cutoff);
  for (const e of expired) await deleteHistoryEntry(e.id);
  return (all || [])
    .filter((e) => new Date(e.createdAt).getTime() >= cutoff)
    .map(({ blob, ...meta }) => ({ ...meta, hasFile: !!blob }))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/** Returns a fresh object URL for a stored file, or null if it was removed. */
export async function getHistoryDownloadUrl(id) {
  const entry = await run(HISTORY_STORE, 'readonly', (store) => store.get(id));
  if (!entry || !entry.blob) return null;
  return URL.createObjectURL(entry.blob);
}

export async function deleteHistoryEntry(id) {
  await run(HISTORY_STORE, 'readwrite', (store) => store.delete(id));
}

export async function clearHistory() {
  await run(HISTORY_STORE, 'readwrite', (store) => store.clear());
}

async function trimHistory() {
  const all = await run(HISTORY_STORE, 'readonly', (store) => store.getAllKeys());
  // getAllKeys returns keys in key order, not age order, so load the dates first
  if (!all || all.length <= HISTORY_LIMIT) return;
  const metas = await listHistory();
  const excess = metas.slice(HISTORY_LIMIT);
  for (const item of excess) await deleteHistoryEntry(item.id);
}

/* ---- legacy helpers (kept so existing callers keep working) ---- */

export async function saveDocumentToBrowser(id, filename, fileData, mimeType = 'application/pdf') {
  try {
    await run(LEGACY_STORE, 'readwrite', (store) =>
      store.put({ id, filename, data: fileData, mimeType, savedAt: new Date().toISOString() })
    );
    return true;
  } catch (err) {
    console.warn('Failed to save to browser IndexedDB:', err);
    return false;
  }
}

export async function getDocumentFromBrowser(id) {
  try {
    return await run(LEGACY_STORE, 'readonly', (store) => store.get(id));
  } catch (err) {
    console.warn('Failed to load from browser IndexedDB:', err);
    return null;
  }
}

export async function openDocumentFromBrowser(id) {
  const doc = await getDocumentFromBrowser(id);
  if (!doc || !doc.data) return false;
  const url = URL.createObjectURL(new Blob([doc.data], { type: doc.mimeType || 'application/pdf' }));
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}
