// Sincronização com o Supabase. Só blocos cifrados saem do navegador.
//
// Tabelas (ver supabase/schema.sql):
//   vaults(user_id, header)                 cabeçalho do cofre (chave de dados embrulhada)
//   items(user_id, id, iv, ct, deleted, rev) um bloco cifrado por item
// "rev" é um contador do servidor: cada gravação recebe um número maior,
// então basta pedir "tudo com rev maior que o último que eu vi".

import { createClient } from '@supabase/supabase-js';
import * as db from './db.js';
import * as store from './store.js';

let client = null;
let config = null;
let timer = null;
let running = null;
const listeners = new Set();

export const status = { state: 'off', message: 'Sincronização desligada', lastSync: null, email: null };

function setStatus(state, message) {
  Object.assign(status, { state, message });
  for (const fn of listeners) fn(status);
}

export function onStatus(fn) {
  listeners.add(fn);
  fn(status);
  return () => listeners.delete(fn);
}

const ENV_URL = import.meta.env?.VITE_SUPABASE_URL || '';
const ENV_KEY = import.meta.env?.VITE_SUPABASE_ANON_KEY || '';

export async function loadConfig() {
  const saved = await db.meta.get('supabase');
  config = saved || (ENV_URL && ENV_KEY ? { url: ENV_URL, anonKey: ENV_KEY } : null);
  if (config) makeClient();
  return config;
}

export function getConfig() {
  return config;
}

export async function saveConfig(url, anonKey) {
  config = { url: url.trim().replace(/\/+$/, ''), anonKey: anonKey.trim() };
  await db.meta.set('supabase', config);
  makeClient();
}

function makeClient() {
  client = createClient(config.url, config.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'bloco-de-notas-auth' },
  });
}

export async function currentUser() {
  if (!client) return null;
  const { data } = await client.auth.getSession();
  status.email = data.session?.user?.email || null;
  return data.session?.user || null;
}

export async function signIn(email, password) {
  if (!client) throw new Error('Configure o Supabase primeiro.');
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(traduzir(error.message));
  status.email = data.user.email;
  return data.user;
}

export async function signUp(email, password) {
  if (!client) throw new Error('Configure o Supabase primeiro.');
  const { data, error } = await client.auth.signUp({ email, password });
  if (error) throw new Error(traduzir(error.message));
  return { user: data.user, needsConfirmation: !data.session };
}

export async function signOut() {
  stop();
  if (client) await client.auth.signOut();
  await db.meta.del('lastRev');
  status.email = null;
  setStatus('off', 'Sincronização desligada');
}

function traduzir(msg) {
  if (/invalid login/i.test(msg)) return 'E-mail ou senha da conta incorretos.';
  if (/email not confirmed/i.test(msg)) return 'Confirme o e-mail pelo link que o Supabase enviou.';
  if (/already registered/i.test(msg)) return 'Esse e-mail já tem conta. Use "Entrar".';
  if (/password should be/i.test(msg)) return 'A senha da conta precisa ter pelo menos 6 caracteres.';
  return msg;
}

// Busca o cabeçalho do cofre guardado na nuvem (para abrir o cofre num dispositivo novo).
export async function fetchRemoteHeader() {
  const user = await currentUser();
  if (!user) return null;
  const { data, error } = await client.from('vaults').select('header').eq('user_id', user.id).maybeSingle();
  if (error) throw error;
  return data?.header || null;
}

export class VaultMismatchError extends Error {
  constructor() {
    super('Essa conta já tem outro cofre na nuvem. Para usá-lo, apague os dados deste navegador em Configurações e entre de novo.');
  }
}

async function syncHeader(user) {
  const local = store.header();
  const remote = await fetchRemoteHeader();
  const dirty = await db.meta.get('vaultDirty');
  if (remote && remote.id !== local.id) throw new VaultMismatchError();
  if (!remote || (dirty && (remote.updatedAt || remote.createdAt) <= (local.updatedAt || local.createdAt))) {
    const { error } = await client.from('vaults').upsert({ user_id: user.id, header: local, updated_at: new Date().toISOString() });
    if (error) throw error;
    await db.meta.set('vaultDirty', false);
  } else if ((remote.updatedAt || remote.createdAt) > (local.updatedAt || local.createdAt)) {
    // A senha foi trocada em outro dispositivo.
    await store.setHeader(remote, { dirty: false });
    await db.meta.set('vaultDirty', false);
  }
}

async function pull(user) {
  let lastRev = (await db.meta.get('lastRev')) || 0;
  for (;;) {
    const { data, error } = await client
      .from('items')
      .select('id, iv, ct, deleted, rev')
      .eq('user_id', user.id)
      .gt('rev', lastRev)
      .order('rev', { ascending: true })
      .limit(200);
    if (error) throw error;
    if (!data.length) break;
    await store.applyRemote(data);
    lastRev = data[data.length - 1].rev;
    await db.meta.set('lastRev', lastRev);
    if (data.length < 200) break;
  }
}

async function push(user) {
  const rows = await store.dirtyRows();
  // Sobe em lotes pequenos: imagens podem deixar cada bloco grande.
  let batch = [];
  let size = 0;
  const flush = async () => {
    if (!batch.length) return;
    const payload = batch.map((r) => ({ user_id: user.id, id: r.id, iv: r.iv, ct: r.ct, deleted: !!r.deleted }));
    const { data, error } = await client.from('items').upsert(payload, { onConflict: 'user_id,id' }).select('id, rev');
    if (error) throw error;
    const revs = new Map(data.map((d) => [d.id, d.rev]));
    for (const r of batch) await store.markSynced(r.id, revs.get(r.id), r.ct);
    batch = [];
    size = 0;
  };
  for (const r of rows) {
    batch.push(r);
    size += (r.ct || '').length;
    if (batch.length >= 50 || size > 2_000_000) await flush();
  }
  await flush();
}

export async function syncNow() {
  if (running) return running;
  running = (async () => {
    if (!client || !store.isUnlocked()) return;
    const user = await currentUser();
    if (!user) {
      setStatus('off', 'Sincronização desligada');
      return;
    }
    if (!navigator.onLine) {
      setStatus('offline', 'Sem internet. As alterações ficam salvas aqui.');
      return;
    }
    setStatus('syncing', 'Sincronizando...');
    try {
      await syncHeader(user);
      await pull(user);
      await push(user);
      // O push devolve revs novos; atualiza o cursor para não baixar o que acabou de subir.
      await pull(user);
      status.lastSync = new Date();
      setStatus('ok', 'Sincronizado');
    } catch (e) {
      console.error(e);
      setStatus('error', e.message || 'Falha ao sincronizar');
    }
  })();
  try {
    await running;
  } finally {
    running = null;
  }
}

let debounce = null;
export function scheduleSync(delay = 2000) {
  clearTimeout(debounce);
  debounce = setTimeout(syncNow, delay);
}

export function start() {
  stop();
  syncNow();
  timer = setInterval(syncNow, 60_000);
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
}

export function stop() {
  clearInterval(timer);
  clearTimeout(debounce);
  timer = null;
  window.removeEventListener('online', onOnline);
  document.removeEventListener('visibilitychange', onVisible);
}

function onOnline() { syncNow(); }
function onVisible() { if (document.visibilityState === 'visible') syncNow(); }
