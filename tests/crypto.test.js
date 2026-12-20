import { describe, it, expect } from 'vitest';
import * as cr from '../src/crypto.js';

const FAST = { iterations: 1, memorySize: 1024, parallelism: 1 };

describe('cofre', () => {
  it('cria, abre, recupera e troca a senha', async () => {
    const { header, dek, recoveryCode } = await cr.createVault('senha muito boa 123', FAST);
    expect(JSON.stringify(header)).not.toContain('senha muito boa');
    const box = await cr.encryptJson(dek, 'id-1', { title: 'segredo' });
    expect(box.ct).not.toContain('segredo');

    const dek2 = await cr.unlockWithPassword(header, 'senha muito boa 123');
    expect(await cr.decryptJson(dek2, 'id-1', box)).toEqual({ title: 'segredo' });
    await expect(cr.unlockWithPassword(header, 'errada')).rejects.toBeInstanceOf(cr.WrongPasswordError);

    const rec = await cr.recoverAndResetPassword(header, recoveryCode.toLowerCase(), 'nova senha 456');
    expect(await cr.decryptJson(rec.dek, 'id-1', box)).toEqual({ title: 'segredo' });
    const dek3 = await cr.unlockWithPassword(rec.header, 'nova senha 456');
    expect(await cr.decryptJson(dek3, 'id-1', box)).toEqual({ title: 'segredo' });
    await expect(cr.recoverAndResetPassword(header, 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA', 'x')).rejects.toBeInstanceOf(cr.WrongPasswordError);

    const changed = await cr.changePassword(header, 'senha muito boa 123', 'outra senha 789');
    await expect(cr.unlockWithPassword(changed, 'senha muito boa 123')).rejects.toBeInstanceOf(cr.WrongPasswordError);
    expect(changed.id).toBe(header.id);
  });

  it('bloco não pode trocar de id', async () => {
    const { dek } = await cr.createVault('senha muito boa 123', FAST);
    const box = await cr.encryptJson(dek, 'id-1', { a: 1 });
    await expect(cr.decryptJson(dek, 'id-2', box)).rejects.toThrow();
  });
});
