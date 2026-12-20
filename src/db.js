// Armazenamento local no navegador (IndexedDB).
// "meta" guarda configurações e o cabeçalho do cofre; "items" guarda os blocos cifrados.
// Nada legível é gravado aqui: só blocos { id, iv, ct } e marcadores de sincronização.

const DB_NAME = 'bloco-de-notas';
const DB_VERSION = 1;

let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode);
        const s = t.objectStore(store);
        let result;
        Promise.resolve(fn(s)).then((r) => { result = r; });
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export const meta = {
  get: (key) => tx('meta', 'readonly', (s) => req(s.get(key))),
  set: (key, value) => tx('meta', 'readwrite', (s) => { s.put(value, key); }),
  del: (key) => tx('meta', 'readwrite', (s) => { s.delete(key); }),
};

export const items = {
  all: () => tx('items', 'readonly', (s) => req(s.getAll())),
  get: (id) => tx('items', 'readonly', (s) => req(s.get(id))),
  put: (row) => tx('items', 'readwrite', (s) => { s.put(row); }),
  putMany: (rows) => tx('items', 'readwrite', (s) => { for (const r of rows) s.put(r); }),
  del: (id) => tx('items', 'readwrite', (s) => { s.delete(id); }),
};

export async function wipeAll() {
  const db = await open();
  db.close();
  dbPromise = null;
  await new Promise((resolve, reject) => {
    const r = indexedDB.deleteDatabase(DB_NAME);
    r.onsuccess = resolve;
    r.onerror = () => reject(r.error);
    r.onblocked = resolve;
  });
}
