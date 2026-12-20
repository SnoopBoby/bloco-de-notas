// Criptografia do cofre.
//
// - A senha mestra passa pelo Argon2id e vira a "chave da senha" (KEK).
// - Uma "chave de dados" (DEK) aleatória cifra as notas com AES-256-GCM.
// - A DEK fica guardada duas vezes, embrulhada: pela chave da senha e pela chave de recuperação.
// Trocar a senha só reembrulha a DEK; as notas não precisam ser recifradas.

import { argon2id } from 'hash-wasm';

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const KDF_DEFAULTS = { iterations: 3, memorySize: 65536, parallelism: 1 }; // 64 MiB

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

export function toB64(bytes) {
  let s = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, arr.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function fromB64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function deriveKek(password, salt, params) {
  const raw = await argon2id({
    password: password.normalize('NFKC'),
    salt,
    iterations: params.iterations,
    memorySize: params.memorySize,
    parallelism: params.parallelism,
    hashLength: 32,
    outputType: 'binary',
  });
  return subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// Chave de recuperação: 25 caracteres de um alfabeto de 30 (cerca de 120 bits), mostrados em grupos de 5.
const B32 = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'; // sem I, L, O, U, 0, 1 para evitar confusão
export function generateRecoveryCode() {
  const bytes = randomBytes(32);
  let s = '';
  for (let i = 0; i < 25; i++) s += B32[bytes[i] % B32.length];
  return s.match(/.{5}/g).join('-');
}

export function normalizeRecoveryCode(code) {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function recoveryKey(code, salt) {
  const material = await subtle.importKey('raw', enc.encode(normalizeRecoveryCode(code)), 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('bloco-de-notas/recuperacao') },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function wrap(key, rawDek) {
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, rawDek);
  return { iv: toB64(iv), ct: toB64(new Uint8Array(ct)) };
}

async function unwrap(key, box) {
  const raw = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.ct));
  return new Uint8Array(raw);
}

function importDek(raw) {
  return subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export class WrongPasswordError extends Error {
  constructor() { super('Senha ou chave de recuperação incorreta.'); }
}

// Cria um cofre novo. Devolve o cabeçalho (seguro para guardar e sincronizar),
// a chave de dados e o código de recuperação (para mostrar uma única vez).
export async function createVault(password, kdf = KDF_DEFAULTS) {
  const salt = randomBytes(16);
  const recSalt = randomBytes(16);
  const rawDek = randomBytes(32);
  const recoveryCode = generateRecoveryCode();
  const kek = await deriveKek(password, salt, kdf);
  const rk = await recoveryKey(recoveryCode, recSalt);
  const header = {
    v: 1,
    id: globalThis.crypto.randomUUID(),
    kdf: { name: 'argon2id', ...kdf, salt: toB64(salt) },
    pw: await wrap(kek, rawDek),
    rec: { salt: toB64(recSalt), ...(await wrap(rk, rawDek)) },
    createdAt: new Date().toISOString(),
  };
  return { header, dek: await importDek(rawDek), recoveryCode };
}

export async function unlockWithPassword(header, password) {
  const kek = await deriveKek(password, fromB64(header.kdf.salt), header.kdf);
  try {
    return await importDek(await unwrap(kek, header.pw));
  } catch {
    throw new WrongPasswordError();
  }
}

// Abre o cofre com o código de recuperação e define uma senha nova.
export async function recoverAndResetPassword(header, code, newPassword) {
  const rk = await recoveryKey(code, fromB64(header.rec.salt));
  let rawDek;
  try {
    rawDek = await unwrap(rk, header.rec);
  } catch {
    throw new WrongPasswordError();
  }
  const newHeader = await rewrapPassword(header, rawDek, newPassword);
  return { header: newHeader, dek: await importDek(rawDek) };
}

export async function changePassword(header, oldPassword, newPassword) {
  const kek = await deriveKek(oldPassword, fromB64(header.kdf.salt), header.kdf);
  let rawDek;
  try {
    rawDek = await unwrap(kek, header.pw);
  } catch {
    throw new WrongPasswordError();
  }
  return rewrapPassword(header, rawDek, newPassword);
}

async function rewrapPassword(header, rawDek, newPassword) {
  const salt = randomBytes(16);
  const kdf = { name: 'argon2id', iterations: header.kdf.iterations, memorySize: header.kdf.memorySize, parallelism: header.kdf.parallelism };
  const kek = await deriveKek(newPassword, salt, kdf);
  return { ...header, kdf: { ...kdf, salt: toB64(salt) }, pw: await wrap(kek, rawDek), updatedAt: new Date().toISOString() };
}

// Cifra um objeto. O id entra como dado autenticado: um bloco cifrado
// não pode ser trocado de lugar com outro sem que a decifragem falhe.
export async function encryptJson(dek, id, obj) {
  const iv = randomBytes(12);
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(id) },
    dek,
    enc.encode(JSON.stringify(obj)),
  );
  return { iv: toB64(iv), ct: toB64(new Uint8Array(ct)) };
}

export async function decryptJson(dek, id, box) {
  const pt = await subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(box.iv), additionalData: enc.encode(id) },
    dek,
    fromB64(box.ct),
  );
  return JSON.parse(dec.decode(pt));
}
