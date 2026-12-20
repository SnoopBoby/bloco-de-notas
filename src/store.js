// Estado do app: cofre, itens decifrados em memória e gravação cifrada no IndexedDB.
//
// Tipos de item (todos cifrados da mesma forma):
//   note   { title, content (documento do editor), tags, folderId, pinned }
//   sheet  { title, content (dados da planilha), tags, folderId, pinned }
//   folder { title, parentId }
//   asset  { noteId, mime, data (base64) }  imagem usada dentro de uma nota

import * as db from './db.js';
import * as cr from './crypto.js';

const TRASH_DAYS = 30;

const state = {
  header: null,
  dek: null,
  items: new Map(),
};
const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(reason) {
  for (const fn of listeners) fn(reason);
}

export function uuid() {
  return globalThis.crypto.randomUUID();
}

// ---------- cofre ----------

export async function loadHeader() {
  state.header = (await db.meta.get('vault')) || null;
  return state.header;
}

export function hasVault() {
  return !!state.header;
}

export function isUnlocked() {
  return !!state.dek;
}

export function header() {
  return state.header;
}

export async function setHeader(h, { dirty = true } = {}) {
  state.header = h;
  await db.meta.set('vault', h);
  if (dirty) await db.meta.set('vaultDirty', true);
}

export async function createVault(password) {
  const { header, dek, recoveryCode } = await cr.createVault(password);
  await setHeader(header);
  state.dek = dek;
  state.items = new Map();
  emit('unlock');
  return recoveryCode;
}

export async function unlock(password) {
  state.dek = await cr.unlockWithPassword(state.header, password);
  await loadAll();
  emit('unlock');
}

export async function recover(code, newPassword) {
  const { header, dek } = await cr.recoverAndResetPassword(state.header, code, newPassword);
  await setHeader(header);
  state.dek = dek;
  await loadAll();
  emit('unlock');
}

export async function changePassword(oldPassword, newPassword) {
  const h = await cr.changePassword(state.header, oldPassword, newPassword);
  await setHeader(h);
  emit('vault');
}

export function lock() {
  state.dek = null;
  state.items = new Map();
  emit('lock');
}

// ---------- itens ----------

async function loadAll() {
  const rows = await db.items.all();
  const map = new Map();
  for (const row of rows) {
    if (row.deleted || !row.ct) continue;
    try {
      map.set(row.id, await cr.decryptJson(state.dek, row.id, row));
    } catch (e) {
      console.warn('Não foi possível decifrar o item', row.id, e);
    }
  }
  state.items = map;
  await purgeOldTrash();
}

export function all() {
  return [...state.items.values()];
}

export function get(id) {
  return state.items.get(id);
}

// Gravações do mesmo item entram numa fila, e só a versão mais nova é gravada.
// O estado em memória muda na hora, para que duas edições seguidas não se sobrescrevam.
const queues = new Map();
function enqueue(id, job) {
  const prev = queues.get(id) || Promise.resolve();
  const next = prev.then(job, job);
  queues.set(id, next);
  next.finally(() => { if (queues.get(id) === next) queues.delete(id); });
  return next;
}

async function persist(item, { emitReason = 'change' } = {}) {
  state.items.set(item.id, item);
  if (emitReason) emit(emitReason);
  await enqueue(item.id, async () => {
    if (state.items.get(item.id) !== item) return; // já existe versão mais nova (ou foi apagado)
    const box = await cr.encryptJson(state.dek, item.id, item);
    if (state.items.get(item.id) !== item) return;
    const prev = await db.items.get(item.id);
    await db.items.put({ id: item.id, ...box, dirty: true, rev: prev?.rev ?? null, deleted: false });
  });
}

export async function save(item, opts) {
  const now = new Date().toISOString();
  const updated = { ...item, updatedAt: now };
  await persist(updated, opts);
  return updated;
}

export async function create(type, fields = {}) {
  const now = new Date().toISOString();
  const base = {
    id: uuid(),
    type,
    title: '',
    createdAt: now,
    updatedAt: now,
    trashedAt: null,
  };
  if (type === 'note' || type === 'sheet') Object.assign(base, { tags: [], folderId: null, pinned: false, content: null });
  if (type === 'folder') Object.assign(base, { parentId: null });
  const item = { ...base, ...fields };
  await persist(item);
  return item;
}

export async function trash(id) {
  const item = get(id);
  if (!item) return;
  if (item.type === 'folder') {
    // Ao apagar uma pasta, o conteúdo dela sobe para a pasta de cima.
    for (const child of all()) {
      if (child.type === 'folder' && child.parentId === id) await save({ ...child, parentId: item.parentId ?? null }, { emitReason: null });
      if (child.type !== 'folder' && child.folderId === id) await save({ ...child, folderId: item.parentId ?? null }, { emitReason: null });
    }
    await destroy(id);
    return;
  }
  await save({ ...item, trashedAt: new Date().toISOString(), pinned: false });
}

export async function restore(id) {
  const item = get(id);
  if (!item) return;
  const folderExists = item.folderId && get(item.folderId);
  await save({ ...item, trashedAt: null, folderId: folderExists ? item.folderId : null });
}

// Apaga de vez. Fica só um marcador sem conteúdo, para os outros dispositivos apagarem também.
export async function destroy(id) {
  const item = get(id);
  if (item && item.type !== 'asset') {
    for (const a of all()) if (a.type === 'asset' && a.noteId === id) await destroy(a.id);
  }
  state.items.delete(id);
  emit('change');
  await enqueue(id, async () => {
    const prev = await db.items.get(id);
    await db.items.put({ id, iv: null, ct: null, dirty: true, rev: prev?.rev ?? null, deleted: true });
  });
}

export async function purgeOldTrash() {
  const limit = Date.now() - TRASH_DAYS * 24 * 3600 * 1000;
  for (const item of all()) {
    if (item.trashedAt && Date.parse(item.trashedAt) < limit) await destroy(item.id);
  }
  // Imagens que saíram da nota há mais de um dia.
  const dayAgo = Date.now() - 24 * 3600 * 1000;
  for (const a of all()) {
    if (a.type !== 'asset' || Date.parse(a.createdAt) > dayAgo) continue;
    const note = get(a.noteId);
    if (!note || !JSON.stringify(note.content || '').includes(a.id)) await destroy(a.id);
  }
}

export async function emptyTrash() {
  for (const item of all()) if (item.trashedAt) await destroy(item.id);
}

// ---------- sincronização ----------

export async function dirtyRows() {
  return (await db.items.all()).filter((r) => r.dirty);
}

export async function markSynced(id, rev, sentCt) {
  const row = await db.items.get(id);
  if (!row) return;
  // Se o item mudou enquanto subia, continua pendente.
  if (row.ct !== sentCt) {
    await db.items.put({ ...row, rev });
    return;
  }
  await db.items.put({ ...row, rev, dirty: false });
}

// Aplica blocos vindos do servidor. Se o mesmo item mudou aqui e lá,
// a versão local vira uma cópia "(conflito)" e a do servidor fica no lugar.
export async function applyRemote(rows) {
  let changed = false;
  for (const r of rows) {
    const local = await db.items.get(r.id);
    // Já temos essa versão (ou uma edição local mais nova feita em cima dela).
    if (local && local.rev === r.rev) continue;
    if (local && local.dirty) {
      const mine = state.items.get(r.id);
      if (mine && !r.deleted) {
        const copy = { ...mine, id: uuid(), title: `${mine.title || 'Sem título'} (conflito)` };
        await persist(copy, { emitReason: null });
      }
    }
    if (r.deleted) {
      await db.items.put({ id: r.id, iv: null, ct: null, dirty: false, rev: r.rev, deleted: true });
      state.items.delete(r.id);
    } else {
      await db.items.put({ id: r.id, iv: r.iv, ct: r.ct, dirty: false, rev: r.rev, deleted: false });
      if (state.dek) {
        try {
          state.items.set(r.id, await cr.decryptJson(state.dek, r.id, r));
        } catch (e) {
          console.warn('Bloco remoto ilegível', r.id, e);
        }
      }
    }
    changed = true;
  }
  if (changed) emit('remote');
  return changed;
}

// ---------- exportação / importação ----------

export function exportPlain() {
  return {
    app: 'bloco-de-notas',
    version: 1,
    exportedAt: new Date().toISOString(),
    items: all(),
  };
}

export async function importPlain(data) {
  if (!data || !Array.isArray(data.items)) throw new Error('Arquivo inválido.');
  let n = 0;
  for (const item of data.items) {
    if (!item || !item.id || !['note', 'sheet', 'folder', 'asset'].includes(item.type)) continue;
    await persist(item, { emitReason: null });
    n++;
  }
  emit('change');
  return n;
}
