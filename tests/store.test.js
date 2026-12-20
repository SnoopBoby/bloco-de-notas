import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/crypto.js', async (orig) => {
  const m = await orig();
  return { ...m, createVault: (pw) => m.createVault(pw, { iterations: 1, memorySize: 1024, parallelism: 1 }) };
});
const store = await import('../src/store.js');

describe('store', () => {
  it('salva cifrado, tranca, abre, lixeira e conflito', async () => {
    await store.loadHeader();
    await store.createVault('senha muito boa 123');
    const n = await store.create('note', { title: 'Mercado', tags: ['casa'] });
    expect(store.get(n.id).title).toBe('Mercado');
    const rows = await store.dirtyRows();
    expect(rows.some((r) => r.id === n.id && !r.ct.includes('Mercado'))).toBe(true);

    store.lock();
    expect(store.all()).toEqual([]);
    await store.loadHeader();
    await store.unlock('senha muito boa 123');
    expect(store.get(n.id).tags).toEqual(['casa']);

    await store.trash(n.id);
    expect(store.get(n.id).trashedAt).toBeTruthy();
    await store.restore(n.id);
    expect(store.get(n.id).trashedAt).toBeNull();

    // Simula sincronização: marca como enviado na rev 5, edita localmente e chega outra versão do servidor.
    const row = (await store.dirtyRows()).find((r) => r.id === n.id);
    await store.markSynced(n.id, 5, row.ct);
    await store.save({ ...store.get(n.id), title: 'Mercado local' });
    const { encryptJson } = await import('../src/crypto.js');
    // Bloco remoto: mesma chave não está acessível aqui, então reaproveita o ct local como "versão remota".
    const remoteRow = (await store.dirtyRows()).find((r) => r.id === n.id);
    await store.applyRemote([{ id: n.id, iv: remoteRow.iv, ct: remoteRow.ct, deleted: false, rev: 9 }]);
    const titles = store.all().map((i) => i.title).sort();
    expect(titles).toContain('Mercado local (conflito)');
    expect(encryptJson).toBeTypeOf('function');

    // Apagar de vez gera marcador sem conteúdo.
    await store.destroy(n.id);
    const tomb = (await store.dirtyRows()).find((r) => r.id === n.id);
    expect(tomb.deleted).toBe(true);
    expect(tomb.ct).toBeNull();
  });
});
