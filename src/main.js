import './styles.css';
import * as store from './store.js';
import * as sync from './sync.js';
import * as db from './db.js';
import { mountEditor } from './editor.js';
import { mountSheet, emptySheet } from './sheet.js';
import { h, icon, iconButton, toast, modal, confirmBox, promptBox, relativeDate } from './ui.js';

const app = document.getElementById('app');

const ui = {
  view: { kind: 'all' }, // all | pinned | notes | sheets | folder | tag | trash
  search: '',
  selectedId: null,
  sort: localStorage.getItem('sort') || 'updated',
  openFolders: new Set(JSON.parse(localStorage.getItem('openFolders') || '[]')),
  mobilePane: 'list', // sidebar | list | editor
};
let mounted = null; // editor ou planilha aberta: { id, api }
let autoLockTimer = null;

// ================= início =================

async function boot() {
  app.replaceChildren(h('div.center-screen', {}, h('div.spinner')));
  await sync.loadConfig();
  await store.loadHeader();
  store.subscribe(onStoreChange);
  if (store.hasVault()) showUnlock();
  else showWelcome();
}

function onStoreChange(reason) {
  if (reason === 'lock') return;
  if (!store.isUnlocked()) return;
  if (reason === 'change' || reason === 'vault') sync.scheduleSync();
  if (reason === 'remote') {
    // Se a nota aberta mudou em outro dispositivo e não está sendo editada aqui, recarrega.
    if (mounted && store.get(mounted.id) && mounted.updatedAt !== store.get(mounted.id).updatedAt && !mounted.dirty) {
      renderEditor(true);
    } else if (mounted && !store.get(mounted.id)) {
      ui.selectedId = null;
      renderEditor(true);
    }
  }
  renderSidebar();
  renderList();
}

// ================= telas do cofre =================

function authShell(...children) {
  return h('div.auth-screen', {},
    h('div.auth-card', {},
      h('div.brand.big', {}, icon('NotebookPen', 28), h('span', {}, 'Bloco de notas')),
      ...children,
    ),
  );
}

function passwordField(label, autocomplete = 'current-password') {
  const input = h('input.input', { type: 'password', autocomplete, required: true });
  const toggle = iconButton('Eye', 'Mostrar senha', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    toggle.replaceChildren(icon(show ? 'EyeOff' : 'Eye'));
  });
  return { input, el: h('label.field', {}, h('span', {}, label), h('div.pw-wrap', {}, input, toggle)) };
}

function strength(pw) {
  let score = 0;
  if (pw.length >= 10) score++;
  if (pw.length >= 14) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  return score;
}

function showWelcome() {
  app.replaceChildren(authShell(
    h('p.lead', {}, 'Suas notas e planilhas ficam cifradas no seu dispositivo. Só quem tem a senha mestra consegue ler.'),
    h('button.btn.primary.block', { type: 'button', onclick: showCreateVault }, icon('ShieldCheck', 18), 'Criar meu cofre'),
    h('button.btn.block', { type: 'button', onclick: showConnectExisting }, icon('Cloud', 18), 'Já uso em outro dispositivo'),
  ));
}

function showCreateVault() {
  const p1 = passwordField('Senha mestra', 'new-password');
  const p2 = passwordField('Repita a senha', 'new-password');
  const meter = h('div.meter', {}, h('div.meter-fill'));
  const meterText = h('small.hint', {}, 'Use pelo menos 10 caracteres. Uma frase longa é ótima.');
  p1.input.addEventListener('input', () => {
    const s = strength(p1.input.value);
    meter.firstChild.style.width = `${(s / 5) * 100}%`;
    meter.dataset.level = s <= 1 ? 'weak' : s <= 3 ? 'ok' : 'strong';
    meterText.textContent = s <= 1 ? 'Fraca' : s <= 3 ? 'Razoável' : 'Forte';
  });
  const err = h('p.error', { hidden: true });
  const submit = h('button.btn.primary.block', { type: 'submit' }, 'Criar cofre');
  app.replaceChildren(authShell(
    h('h1', {}, 'Crie sua senha mestra'),
    h('p.lead', {}, 'Ela cifra tudo. Não existe "esqueci minha senha" sem a chave de recuperação que vem a seguir.'),
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true;
        if (p1.input.value.length < 10) { err.textContent = 'A senha precisa ter pelo menos 10 caracteres.'; err.hidden = false; return; }
        if (p1.input.value !== p2.input.value) { err.textContent = 'As senhas não são iguais.'; err.hidden = false; return; }
        submit.disabled = true;
        submit.textContent = 'Criando...';
        try {
          const code = await store.createVault(p1.input.value);
          showRecoveryCode(code, () => enterApp());
        } catch (ex) {
          console.error(ex);
          err.textContent = 'Não foi possível criar o cofre.';
          err.hidden = false;
          submit.disabled = false;
          submit.textContent = 'Criar cofre';
        }
      },
    }, p1.el, meter, meterText, p2.el, err, submit),
    h('button.link-btn', { type: 'button', onclick: showWelcome }, 'Voltar'),
  ));
  p1.input.focus();
}

function showRecoveryCode(code, next) {
  const check = h('input', { type: 'checkbox' });
  const go = h('button.btn.primary.block', { type: 'button', disabled: true, onclick: next }, 'Continuar');
  check.addEventListener('change', () => { go.disabled = !check.checked; });
  app.replaceChildren(authShell(
    h('h1', {}, 'Guarde sua chave de recuperação'),
    h('p.lead', {}, 'Se esquecer a senha mestra, só esta chave abre o cofre. Anote em papel ou num gerenciador de senhas. Ela não aparece de novo.'),
    h('div.recovery-code', {}, code),
    h('div.row-actions', {},
      h('button.btn', { type: 'button', onclick: () => navigator.clipboard.writeText(code).then(() => toast('Chave copiada.')) }, icon('Copy', 16), 'Copiar'),
      h('button.btn', {
        type: 'button',
        onclick: () => {
          const blob = new Blob([`Chave de recuperação do Bloco de notas\n\n${code}\n\nGuarde em local seguro.\n`], { type: 'text/plain' });
          const a = h('a', { href: URL.createObjectURL(blob), download: 'chave-de-recuperacao.txt' });
          a.click();
        },
      }, icon('Download', 16), 'Baixar .txt'),
    ),
    h('label.check', {}, check, h('span', {}, 'Guardei a chave num lugar seguro')),
    go,
  ));
}

function showUnlock() {
  const pw = passwordField('Senha mestra');
  const err = h('p.error', { hidden: true });
  const submit = h('button.btn.primary.block', { type: 'submit' }, icon('Lock', 18), 'Abrir cofre');
  app.replaceChildren(authShell(
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true;
        submit.disabled = true;
        submit.lastChild.textContent = 'Abrindo...';
        try {
          await store.unlock(pw.input.value);
          enterApp();
        } catch (ex) {
          err.textContent = ex instanceof Error && /incorreta/.test(ex.message) ? 'Senha incorreta.' : 'Não foi possível abrir o cofre.';
          if (!/incorreta/.test(ex.message)) console.error(ex);
          err.hidden = false;
          submit.disabled = false;
          submit.lastChild.textContent = 'Abrir cofre';
          pw.input.select();
        }
      },
    }, pw.el, err, submit),
    h('button.link-btn', { type: 'button', onclick: showRecover }, 'Esqueci a senha'),
  ));
  pw.input.focus();
}

function showRecover() {
  const code = h('input.input.mono', { type: 'text', placeholder: 'XXXXX-XXXXX-XXXXX-XXXXX-XXXXX', autocomplete: 'off', required: true });
  const p1 = passwordField('Nova senha mestra', 'new-password');
  const err = h('p.error', { hidden: true });
  const submit = h('button.btn.primary.block', { type: 'submit' }, 'Recuperar e trocar a senha');
  app.replaceChildren(authShell(
    h('h1', {}, 'Recuperar o cofre'),
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true;
        if (p1.input.value.length < 10) { err.textContent = 'A nova senha precisa ter pelo menos 10 caracteres.'; err.hidden = false; return; }
        submit.disabled = true;
        try {
          await store.recover(code.value, p1.input.value);
          toast('Senha trocada. Use a nova senha daqui em diante.');
          enterApp();
        } catch {
          err.textContent = 'Chave de recuperação incorreta.';
          err.hidden = false;
          submit.disabled = false;
        }
      },
    }, h('label.field', {}, h('span', {}, 'Chave de recuperação'), code), p1.el, err, submit),
    h('button.link-btn', { type: 'button', onclick: showUnlock }, 'Voltar'),
  ));
  code.focus();
}

// Dispositivo novo: entra na conta do Supabase e baixa o cabeçalho do cofre.
function showConnectExisting() {
  const form = supabaseForm(async () => {
    const remote = await sync.fetchRemoteHeader();
    if (!remote) {
      toast('Essa conta ainda não tem cofre. Crie um novo.', 'error');
      showCreateVault();
      return;
    }
    await store.setHeader(remote, { dirty: false });
    toast('Cofre encontrado. Digite sua senha mestra.');
    showUnlock();
  });
  app.replaceChildren(authShell(
    h('h1', {}, 'Conectar ao seu cofre na nuvem'),
    form,
    h('button.link-btn', { type: 'button', onclick: showWelcome }, 'Voltar'),
  ));
}

// Formulário de configuração do Supabase + login. Chama onDone quando a conta estiver conectada.
function supabaseForm(onDone) {
  const cfg = sync.getConfig() || {};
  const url = h('input.input', { type: 'url', placeholder: 'https://xxxx.supabase.co', value: cfg.url || '', required: true });
  const key = h('input.input.mono', { type: 'text', placeholder: 'Chave pública (anon / publishable)', value: cfg.anonKey || '', required: true, autocomplete: 'off' });
  const email = h('input.input', { type: 'email', autocomplete: 'email', required: true });
  const pw = passwordField('Senha da conta Supabase');
  const err = h('p.error', { hidden: true });
  const info = h('p.hint', { hidden: true });
  const signin = h('button.btn.primary', { type: 'submit', value: 'in' }, 'Entrar');
  const signup = h('button.btn', { type: 'submit', value: 'up' }, 'Criar conta');
  return h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.hidden = true;
      info.hidden = true;
      const mode = e.submitter?.value || 'in';
      signin.disabled = signup.disabled = true;
      try {
        await sync.saveConfig(url.value, key.value);
        if (mode === 'up') {
          const r = await sync.signUp(email.value.trim(), pw.input.value);
          if (r.needsConfirmation) {
            info.textContent = 'Conta criada. Abra o e-mail de confirmação do Supabase e depois clique em "Entrar".';
            info.hidden = false;
            return;
          }
        } else {
          await sync.signIn(email.value.trim(), pw.input.value);
        }
        await onDone();
      } catch (ex) {
        err.textContent = ex.message || 'Não foi possível conectar.';
        err.hidden = false;
      } finally {
        signin.disabled = signup.disabled = false;
      }
    },
  },
  h('label.field', {}, h('span', {}, 'Endereço do projeto Supabase'), url),
  h('label.field', {}, h('span', {}, 'Chave pública do projeto'), key),
  h('p.hint', {}, 'Os dois estão em Supabase > Project Settings > API. A chave pública pode ficar no navegador; nunca use a service_role.'),
  h('label.field', {}, h('span', {}, 'E-mail da conta'), email),
  pw.el,
  h('p.hint', {}, 'Use uma senha diferente da senha mestra. Ela só serve para entrar na conta; quem cifra as notas é a senha mestra.'),
  err, info,
  h('div.modal-actions', {}, signup, signin));
}

// ================= app principal =================

let layout = null;

async function enterApp() {
  ui.selectedId = null;
  layout = {
    sidebar: h('aside.sidebar'),
    list: h('section.list-pane'),
    editor: h('main.editor-pane'),
  };
  app.replaceChildren(h('div.app', { dataset: { pane: ui.mobilePane } }, layout.sidebar, layout.list, layout.editor));
  renderSidebar();
  renderList();
  renderEditor();
  setupAutoLock();
  sync.onStatus(() => renderSyncChip());
  if (await sync.currentUser()) sync.start();
}

function setMobilePane(p) {
  ui.mobilePane = p;
  app.querySelector('.app')?.setAttribute('data-pane', p);
}

function lockNow() {
  flushEditor();
  mounted?.api.destroy();
  mounted = null;
  sync.stop();
  store.lock();
  clearTimeout(autoLockTimer);
  showUnlock();
}

function setupAutoLock() {
  const minutes = Number(localStorage.getItem('autoLock') || 15);
  const reset = () => {
    clearTimeout(autoLockTimer);
    if (minutes > 0 && store.isUnlocked()) autoLockTimer = setTimeout(lockNow, minutes * 60_000);
  };
  for (const ev of ['mousemove', 'keydown', 'touchstart', 'scroll']) window.addEventListener(ev, reset, { passive: true });
  reset();
}

// ----- dados derivados -----

const docs = () => store.all().filter((i) => i.type === 'note' || i.type === 'sheet');
const folders = () => store.all().filter((i) => i.type === 'folder').sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));

function allTags() {
  const count = new Map();
  for (const d of docs()) if (!d.trashedAt) for (const t of d.tags || []) count.set(t, (count.get(t) || 0) + 1);
  return [...count.entries()].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
}

function folderDescendants(id) {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders()) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; }
  }
  return out;
}

function folderPath(id) {
  const parts = [];
  let f = id && store.get(id);
  let guard = 0;
  while (f && guard++ < 20) { parts.unshift(f.title); f = f.parentId && store.get(f.parentId); }
  return parts.join(' / ');
}

function visibleDocs() {
  const v = ui.view;
  let list = docs();
  if (v.kind === 'trash') list = list.filter((d) => d.trashedAt);
  else {
    list = list.filter((d) => !d.trashedAt);
    if (v.kind === 'pinned') list = list.filter((d) => d.pinned);
    if (v.kind === 'notes') list = list.filter((d) => d.type === 'note');
    if (v.kind === 'sheets') list = list.filter((d) => d.type === 'sheet');
    if (v.kind === 'folder') { const ids = folderDescendants(v.id); list = list.filter((d) => ids.has(d.folderId)); }
    if (v.kind === 'tag') list = list.filter((d) => (d.tags || []).includes(v.id));
  }
  const q = ui.search.trim().toLowerCase();
  if (q) {
    const terms = q.split(/\s+/);
    list = list.filter((d) => {
      const hay = `${d.title} ${(d.tags || []).join(' ')} ${d.text || ''}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }
  const by = {
    updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
    created: (a, b) => b.createdAt.localeCompare(a.createdAt),
    title: (a, b) => (a.title || 'Sem título').localeCompare(b.title || 'Sem título', 'pt-BR'),
  }[ui.sort];
  list.sort((a, b) => (v.kind !== 'trash' && a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : by(a, b)));
  return list;
}

function viewTitle() {
  const v = ui.view;
  if (v.kind === 'all') return 'Tudo';
  if (v.kind === 'pinned') return 'Fixadas';
  if (v.kind === 'notes') return 'Notas';
  if (v.kind === 'sheets') return 'Planilhas';
  if (v.kind === 'trash') return 'Lixeira';
  if (v.kind === 'folder') return store.get(v.id)?.title || 'Pasta';
  if (v.kind === 'tag') return `#${v.id}`;
  return '';
}

function setView(view) {
  ui.view = view;
  renderSidebar();
  renderList();
  setMobilePane('list');
}

// ----- barra lateral -----

function renderSidebar() {
  if (!layout) return;
  const active = (kind, id) => (ui.view.kind === kind && (id === undefined || ui.view.id === id) ? 'active' : '');
  const all = docs();
  const live = all.filter((d) => !d.trashedAt);
  const navItem = (kind, iconName, label, count, id) => h('button.nav-item', {
    type: 'button', class: active(kind, id), onclick: () => setView(id === undefined ? { kind } : { kind, id }),
  }, icon(iconName, 17), h('span.label', {}, label), count ? h('span.count', {}, String(count)) : null);

  const searchInput = h('input.search', {
    type: 'search', placeholder: 'Buscar', value: ui.search, 'aria-label': 'Buscar',
    oninput: (e) => { ui.search = e.target.value; renderList(); },
  });

  const folderTree = h('div.tree');
  const renderFolder = (f, depth) => {
    const children = folders().filter((c) => c.parentId === f.id);
    const open = ui.openFolders.has(f.id);
    const ids = folderDescendants(f.id);
    const count = live.filter((d) => ids.has(d.folderId)).length;
    const row = h('div.folder-row', {
      class: active('folder', f.id),
      style: { paddingLeft: `${8 + depth * 14}px` },
      dataset: { folder: f.id },
    },
    children.length
      ? h('button.caret', { type: 'button', 'aria-label': open ? 'Recolher' : 'Expandir', onclick: (e) => { e.stopPropagation(); toggleFolder(f.id); } }, icon(open ? 'ChevronDown' : 'ChevronRight', 14))
      : h('span.caret-space'),
    h('button.folder-name', { type: 'button', onclick: () => setView({ kind: 'folder', id: f.id }) }, icon(open && children.length ? 'FolderOpen' : 'Folder', 16), h('span.label', {}, f.title || 'Sem nome'), count ? h('span.count', {}, String(count)) : null),
    h('span.row-menu', {},
      iconButton('Pencil', 'Renomear pasta', () => renameFolder(f)),
      iconButton('FolderPlus', 'Nova subpasta', () => newFolder(f.id)),
      iconButton('Trash2', 'Apagar pasta', () => deleteFolder(f)),
    ));
    // Arraste uma nota para a pasta.
    row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('drop'); });
    row.addEventListener('dragleave', () => row.classList.remove('drop'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drop');
      const id = e.dataTransfer.getData('text/x-item');
      if (id) moveToFolder(id, f.id);
    });
    folderTree.append(row);
    if (open) for (const c of children) renderFolder(c, depth + 1);
  };
  for (const f of folders().filter((x) => !x.parentId || !store.get(x.parentId))) renderFolder(f, 0);

  const tags = allTags();
  const trashCount = all.filter((d) => d.trashedAt).length;

  layout.sidebar.replaceChildren(
    h('div.side-head', {},
      h('div.brand', {}, icon('NotebookPen', 20), h('span', {}, 'Bloco de notas')),
      iconButton('Lock', 'Trancar cofre', lockNow),
    ),
    h('div.new-buttons', {},
      h('button.btn.primary', { type: 'button', onclick: () => newDoc('note') }, icon('FileText', 16), 'Nota'),
      h('button.btn', { type: 'button', onclick: () => newDoc('sheet') }, icon('Sheet', 16), 'Planilha'),
    ),
    h('div.search-wrap', {}, icon('Search', 16), searchInput),
    h('nav.nav', {},
      navItem('all', 'Layers', 'Tudo', live.length),
      navItem('pinned', 'Pin', 'Fixadas', live.filter((d) => d.pinned).length),
      navItem('notes', 'FileText', 'Notas', live.filter((d) => d.type === 'note').length),
      navItem('sheets', 'Sheet', 'Planilhas', live.filter((d) => d.type === 'sheet').length),
    ),
    h('div.section-head', {}, h('span', {}, 'Pastas'), iconButton('FolderPlus', 'Nova pasta', () => newFolder(null))),
    folderTree.childElementCount ? folderTree : h('p.empty-hint', {}, 'Crie pastas para organizar.'),
    h('div.section-head', {}, h('span', {}, 'Etiquetas')),
    tags.length
      ? h('div.tag-cloud', {}, tags.map(([t, n]) => h('button.tag-chip', { type: 'button', class: active('tag', t), onclick: () => setView({ kind: 'tag', id: t }) }, `#${t}`, h('span.count', {}, String(n)))))
      : h('p.empty-hint', {}, 'Adicione etiquetas nas notas.'),
    h('div.side-spacer'),
    navItem('trash', 'Trash2', 'Lixeira', trashCount),
    h('div.side-foot', {},
      h('button.sync-chip', { type: 'button', onclick: () => openSettings('sync') }),
      iconButton('Settings', 'Configurações', () => openSettings()),
    ),
  );
  renderSyncChip();
}

function renderSyncChip() {
  const chip = layout?.sidebar.querySelector('.sync-chip');
  if (!chip) return;
  const s = sync.status;
  const map = { off: 'CloudOff', ok: 'Cloud', syncing: 'RefreshCw', error: 'CircleAlert', offline: 'CloudOff' };
  chip.className = `sync-chip ${s.state}`;
  chip.title = s.message;
  chip.replaceChildren(icon(map[s.state] || 'Cloud', 15), h('span', {}, s.state === 'ok' ? 'Sincronizado' : s.state === 'off' ? 'Só neste aparelho' : s.message));
}

function toggleFolder(id) {
  if (ui.openFolders.has(id)) ui.openFolders.delete(id); else ui.openFolders.add(id);
  localStorage.setItem('openFolders', JSON.stringify([...ui.openFolders]));
  renderSidebar();
}

async function newFolder(parentId) {
  const name = await promptBox(parentId ? 'Nova subpasta' : 'Nova pasta', 'Nome', '', 'Criar');
  if (!name) return;
  const f = await store.create('folder', { title: name, parentId });
  if (parentId) { ui.openFolders.add(parentId); localStorage.setItem('openFolders', JSON.stringify([...ui.openFolders])); }
  setView({ kind: 'folder', id: f.id });
}

async function renameFolder(f) {
  const name = await promptBox('Renomear pasta', 'Nome', f.title);
  if (name) await store.save({ ...store.get(f.id), title: name });
}

async function deleteFolder(f) {
  const ok = await confirmBox('Apagar pasta', `A pasta "${f.title}" será apagada. As notas dentro dela não são apagadas: elas sobem para a pasta de cima.`, 'Apagar pasta', true);
  if (!ok) return;
  await store.trash(f.id);
  if (ui.view.kind === 'folder' && ui.view.id === f.id) setView({ kind: 'all' });
}

async function moveToFolder(id, folderId) {
  const item = store.get(id);
  if (!item) return;
  await store.save({ ...item, folderId });
  toast(folderId ? `Movida para "${store.get(folderId).title}".` : 'Movida para fora das pastas.');
  if (mounted?.id === id) renderEditorHeader();
}

async function newDoc(type) {
  flushEditor();
  const fields = { title: '' };
  if (ui.view.kind === 'folder') fields.folderId = ui.view.id;
  if (ui.view.kind === 'tag') fields.tags = [ui.view.id];
  if (type === 'sheet') fields.content = emptySheet();
  const item = await store.create(type, fields);
  if (ui.view.kind === 'trash' || (ui.view.kind === 'notes' && type === 'sheet') || (ui.view.kind === 'sheets' && type === 'note') || ui.view.kind === 'pinned') {
    ui.view = { kind: 'all' };
  }
  ui.search = '';
  select(item.id, { focusTitle: true });
  renderSidebar();
}

// ----- lista -----

function renderList() {
  if (!layout) return;
  const list = visibleDocs();
  const sortSel = h('select.sort-select', {
    'aria-label': 'Ordenar',
    onchange: (e) => { ui.sort = e.target.value; localStorage.setItem('sort', ui.sort); renderList(); },
  },
  h('option', { value: 'updated' }, 'Editadas recentemente'),
  h('option', { value: 'created' }, 'Criadas recentemente'),
  h('option', { value: 'title' }, 'Título (A–Z)'));
  sortSel.value = ui.sort;

  const items = list.map((d) => {
    const row = h('button.list-item', {
      type: 'button',
      class: d.id === ui.selectedId ? 'active' : '',
      draggable: d.trashedAt ? 'false' : 'true',
      onclick: () => select(d.id),
    },
    h('div.li-top', {},
      icon(d.type === 'sheet' ? 'Sheet' : 'FileText', 15),
      h('span.li-title', {}, d.title || 'Sem título'),
      d.pinned ? icon('Pin', 13) : null,
    ),
    h('div.li-snippet', {}, (d.text || '').replace(/\s+/g, ' ').slice(0, 140) || (d.type === 'sheet' ? 'Planilha vazia' : 'Nota vazia')),
    h('div.li-meta', {},
      h('span', {}, relativeDate(d.trashedAt || d.updatedAt)),
      d.folderId && store.get(d.folderId) && ui.view.kind !== 'folder' ? h('span.li-folder', {}, icon('Folder', 12), store.get(d.folderId).title) : null,
      ...(d.tags || []).slice(0, 3).map((t) => h('span.li-tag', {}, `#${t}`)),
    ));
    row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-item', d.id); e.dataTransfer.effectAllowed = 'move'; });
    return row;
  });

  const empty = h('div.empty-list', {},
    icon(ui.view.kind === 'trash' ? 'Trash2' : 'Inbox', 32),
    h('p', {}, ui.search ? 'Nada encontrado.' : ui.view.kind === 'trash' ? 'A lixeira está vazia.' : 'Nenhuma nota aqui ainda.'),
  );

  layout.list.replaceChildren(
    h('div.list-head', {},
      iconButton('Menu', 'Menu', () => setMobilePane('sidebar'), { class: 'mobile-only' }),
      h('h2', {}, viewTitle()),
      h('span.list-count', {}, String(list.length)),
    ),
    h('div.list-tools', {},
      sortSel,
      ui.view.kind === 'trash' && list.length
        ? h('button.text-btn.danger', {
          type: 'button',
          onclick: async () => {
            if (await confirmBox('Esvaziar lixeira', 'Tudo na lixeira será apagado para sempre.', 'Esvaziar', true)) {
              await store.emptyTrash();
              ui.selectedId = null;
              renderEditor();
            }
          },
        }, 'Esvaziar')
        : null,
    ),
    ui.view.kind === 'trash' ? h('p.hint.pad', {}, 'Itens na lixeira são apagados de vez depois de 30 dias.') : '',
    h('div.list-items', {}, items.length ? items : empty),
  );
}

// ----- editor -----

function select(id, opts = {}) {
  if (mounted && mounted.id !== id) flushEditor();
  ui.selectedId = id;
  renderList();
  renderEditor(false, opts);
  setMobilePane('editor');
}

function flushEditor() {
  pendingTitle?.();
  mounted?.api.flush();
}

let headerEl = null;

function renderEditor(force = false, opts = {}) {
  if (!layout) return;
  const item = ui.selectedId && store.get(ui.selectedId);
  if (!item) {
    mounted?.api.destroy();
    mounted = null;
    layout.editor.replaceChildren(h('div.editor-empty', {},
      icon('NotebookPen', 40),
      h('p', {}, 'Escolha uma nota ou crie uma nova.'),
      h('div.row-actions', {},
        h('button.btn.primary', { type: 'button', onclick: () => newDoc('note') }, icon('FileText', 16), 'Nova nota'),
        h('button.btn', { type: 'button', onclick: () => newDoc('sheet') }, icon('Sheet', 16), 'Nova planilha'),
      ),
    ));
    return;
  }
  if (mounted && mounted.id === item.id && !force) { renderEditorHeader(); return; }
  mounted?.api.destroy();

  headerEl = h('div.editor-head');
  const body = h('div.editor-body', { class: item.type === 'sheet' ? 'is-sheet' : 'is-note' });
  const trashedBanner = item.trashedAt
    ? h('div.banner', {},
      h('span', {}, 'Esta nota está na lixeira.'),
      h('button.btn', { type: 'button', onclick: async () => { await store.restore(item.id); renderEditor(true); } }, icon('RotateCcw', 15), 'Restaurar'),
      h('button.btn.danger', {
        type: 'button',
        onclick: async () => {
          if (await confirmBox('Apagar para sempre', 'Esta ação não pode ser desfeita.', 'Apagar', true)) {
            await store.destroy(item.id);
            ui.selectedId = null;
            renderEditor();
          }
        },
      }, 'Apagar para sempre'))
    : null;
  layout.editor.replaceChildren(headerEl, trashedBanner || '', body);

  const state = { id: item.id, updatedAt: item.updatedAt, dirty: false, api: null };
  const onChange = async (patch) => {
    const current = store.get(item.id);
    if (!current) return;
    state.dirty = false;
    const saved = await store.save({ ...current, ...patch });
    state.updatedAt = saved.updatedAt;
    updateSavedLabel();
  };
  const markDirty = () => { state.dirty = true; };
  body.addEventListener('input', markDirty, true);
  body.addEventListener('keydown', markDirty, true);

  state.api = item.type === 'sheet'
    ? mountSheet(body, item, { onChange })
    : mountEditor(body, item, { onChange });
  if (item.trashedAt) {
    state.api.editor?.setEditable(false);
    body.classList.add('readonly');
  }
  mounted = state;
  renderEditorHeader();
  if (opts.focusTitle) headerEl.querySelector('.title-input')?.focus();
}

function updateSavedLabel() {
  const el = headerEl?.querySelector('.saved');
  const item = mounted && store.get(mounted.id);
  if (el && item) el.textContent = `Editado ${relativeDate(item.updatedAt)}`;
}

let pendingTitle = null; // grava o título digitado antes de redesenhar o cabeçalho

function renderEditorHeader() {
  pendingTitle?.();
  const item = mounted && store.get(mounted.id);
  if (!item || !headerEl) return;
  const title = h('input.title-input', {
    type: 'text', value: item.title, placeholder: item.type === 'sheet' ? 'Planilha sem título' : 'Sem título', 'aria-label': 'Título',
    disabled: !!item.trashedAt,
  });
  let t = null;
  const saveTitle = () => {
    clearTimeout(t);
    pendingTitle = null;
    const cur = store.get(item.id);
    if (cur && cur.title !== title.value.trim()) store.save({ ...cur, title: title.value.trim() }).then(updateSavedLabel);
  };
  title.addEventListener('input', () => {
    clearTimeout(t);
    pendingTitle = saveTitle;
    t = setTimeout(saveTitle, 400);
  });
  title.addEventListener('blur', () => { if (pendingTitle === saveTitle) saveTitle(); });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); mounted?.api.focus(); } });

  const folderSel = h('select.folder-select', {
    'aria-label': 'Pasta',
    disabled: !!item.trashedAt,
    onchange: (e) => moveToFolder(item.id, e.target.value || null),
  }, h('option', { value: '' }, 'Sem pasta'), folders().map((f) => h('option', { value: f.id }, folderPath(f.id))));
  folderSel.value = item.folderId && store.get(item.folderId) ? item.folderId : '';

  const tagInput = h('input.tag-input', {
    type: 'text', placeholder: '+ etiqueta', 'aria-label': 'Adicionar etiqueta', disabled: !!item.trashedAt,
  });
  tagInput.setAttribute('list', 'tag-suggestions');
  const tagList = h('datalist', { id: 'tag-suggestions' }, allTags().map(([tg]) => h('option', { value: tg })));
  const addTag = async () => {
    const v = tagInput.value.trim().replace(/^#/, '').replace(/\s+/g, '-').toLowerCase();
    if (!v) return;
    const cur = store.get(item.id);
    if (!(cur.tags || []).includes(v)) await store.save({ ...cur, tags: [...(cur.tags || []), v] });
    renderEditorHeader();
    headerEl.querySelector('.tag-input')?.focus();
  };
  tagInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); }
    if (e.key === 'Backspace' && !tagInput.value && item.tags?.length) {
      store.save({ ...store.get(item.id), tags: item.tags.slice(0, -1) }).then(renderEditorHeader);
    }
  });
  tagInput.addEventListener('change', addTag);

  const tags = h('div.tags', {},
    (item.tags || []).map((tg) => h('span.tag', {}, `#${tg}`,
      item.trashedAt ? null : h('button', {
        type: 'button', 'aria-label': `Remover etiqueta ${tg}`,
        onclick: async () => { const cur = store.get(item.id); await store.save({ ...cur, tags: cur.tags.filter((x) => x !== tg) }); renderEditorHeader(); },
      }, icon('X', 12)))),
    item.trashedAt ? null : tagInput,
    tagList,
  );

  const actions = item.trashedAt ? h('div.head-actions') : h('div.head-actions', {},
    iconButton('Pin', item.pinned ? 'Desafixar' : 'Fixar no topo', async () => { await store.save({ ...store.get(item.id), pinned: !item.pinned }); renderEditorHeader(); }, { class: item.pinned ? 'active' : '' }),
    iconButton('Copy', 'Duplicar', async () => {
      flushEditor();
      const cur = structuredClone(store.get(item.id));
      const { id: _id, createdAt: _c, updatedAt: _u, ...fields } = cur;
      const copy = await store.create(cur.type, { ...fields, title: `${cur.title || 'Sem título'} (cópia)`, pinned: false });
      if (cur.type === 'note') {
        // A cópia ganha cópias próprias das imagens.
        let json = JSON.stringify(cur.content || null);
        for (const a of store.all().filter((x) => x.type === 'asset' && json.includes(x.id))) {
          const { id: _a, createdAt: _ac, updatedAt: _au, ...af } = a;
          const na = await store.create('asset', { ...af, noteId: copy.id });
          json = json.split(a.id).join(na.id);
        }
        await store.save({ ...store.get(copy.id), content: JSON.parse(json) });
      }
      select(copy.id);
    }),
    item.type === 'note' ? iconButton('Download', 'Baixar como HTML', () => downloadNoteHtml(item.id)) : null,
    iconButton('Trash2', 'Mover para a lixeira', async () => {
      flushEditor();
      await store.trash(item.id);
      toast('Movida para a lixeira.');
      ui.selectedId = null;
      renderEditor();
      setMobilePane('list');
    }),
  );

  headerEl.replaceChildren(
    h('div.head-row', {},
      iconButton('ArrowLeft', 'Voltar', () => { flushEditor(); setMobilePane('list'); }, { class: 'mobile-only' }),
      title,
      actions,
    ),
    h('div.head-meta', {},
      h('span.meta-folder', {}, icon('Folder', 14), folderSel),
      tags,
      h('span.saved', {}, `Editado ${relativeDate(item.updatedAt)}`),
    ),
  );
}

function downloadNoteHtml(id) {
  flushEditor();
  const item = store.get(id);
  const html = mounted?.api.editor?.getHTML() || '';
  // Imagens cifradas viram data URLs no arquivo baixado.
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  tmp.querySelectorAll('img[data-asset]').forEach((img) => {
    const a = store.get(img.dataset.asset);
    if (a) img.src = `data:${a.mime};base64,${a.data}`;
  });
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const doc = `<!doctype html><meta charset="utf-8"><title>${esc(item.title || 'Nota')}</title><style>body{font-family:system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 16px;line-height:1.6}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}</style><h1>${esc(item.title || 'Nota')}</h1>${tmp.innerHTML}`;
  const a = h('a', { href: URL.createObjectURL(new Blob([doc], { type: 'text/html' })), download: `${item.title || 'nota'}.html` });
  a.click();
}

// ================= configurações =================

function openSettings(tab = 'sync') {
  const tabs = { sync: 'Sincronização', security: 'Segurança', data: 'Dados' };
  const body = h('div');
  const nav = h('div.tabs', { role: 'tablist' });
  const show = (t) => {
    nav.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    body.replaceChildren(t === 'sync' ? syncSettings(m) : t === 'security' ? securitySettings() : dataSettings(m));
  };
  for (const [k, label] of Object.entries(tabs)) nav.append(h('button.tab', { type: 'button', role: 'tab', dataset: { tab: k }, onclick: () => show(k) }, label));
  const m = modal('Configurações', h('div', {}, nav, body), { wide: true });
  show(tab);
}

function syncSettings(m) {
  const box = h('div');
  (async () => {
    const user = await sync.currentUser();
    if (user) {
      const s = sync.status;
      box.replaceChildren(
        h('p', {}, 'Conectado como ', h('strong', {}, user.email), '.'),
        h('p.hint', {}, s.lastSync ? `Última sincronização: ${relativeDate(s.lastSync.toISOString())}. ${s.state === 'error' ? s.message : ''}` : s.message),
        h('div.modal-actions', {},
          h('button.btn', { type: 'button', onclick: async () => { await sync.signOut(); toast('Sincronização desligada neste aparelho.'); m.close(); renderSyncChip(); } }, icon('LogOut', 16), 'Sair da conta'),
          h('button.btn.primary', { type: 'button', onclick: async () => { await sync.syncNow(); toast(sync.status.message); m.close(); } }, icon('RefreshCw', 16), 'Sincronizar agora'),
        ),
      );
    } else {
      box.replaceChildren(
        h('p.hint', {}, 'Conecte um projeto do Supabase para ter as notas em vários aparelhos. Só blocos cifrados vão para lá. Veja o passo a passo no README do repositório.'),
        supabaseForm(async () => {
          sync.start();
          await sync.syncNow();
          if (sync.status.state === 'error') toast(sync.status.message, 'error');
          else toast('Sincronização ligada.');
          m.close();
        }),
      );
    }
  })();
  return box;
}

function securitySettings() {
  const old = passwordField('Senha atual');
  const nw = passwordField('Nova senha', 'new-password');
  const err = h('p.error', { hidden: true });
  const lockSel = h('select.input', {
    onchange: (e) => { localStorage.setItem('autoLock', e.target.value); setupAutoLock(); toast('Preferência salva.'); },
  }, [5, 15, 30, 60, 0].map((n) => h('option', { value: String(n) }, n ? `${n} minutos sem uso` : 'Nunca')));
  lockSel.value = localStorage.getItem('autoLock') || '15';
  return h('div', {},
    h('label.field', {}, h('span', {}, 'Trancar sozinho depois de'), lockSel),
    h('h3', {}, 'Trocar a senha mestra'),
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true;
        if (nw.input.value.length < 10) { err.textContent = 'A nova senha precisa ter pelo menos 10 caracteres.'; err.hidden = false; return; }
        try {
          await store.changePassword(old.input.value, nw.input.value);
          toast('Senha trocada. A chave de recuperação continua a mesma.');
          old.input.value = nw.input.value = '';
        } catch {
          err.textContent = 'Senha atual incorreta.';
          err.hidden = false;
        }
      },
    }, old.el, nw.el, err, h('div.modal-actions', {}, h('button.btn.primary', { type: 'submit' }, 'Trocar senha'))),
  );
}

function dataSettings(m) {
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files[0];
    fileIn.value = '';
    if (!f) return;
    try {
      const n = await store.importPlain(JSON.parse(await f.text()));
      toast(`${n} itens importados.`);
      m.close();
    } catch (e) {
      toast(e.message || 'Arquivo inválido.', 'error');
    }
  });
  return h('div', {},
    h('h3', {}, 'Cópia de segurança'),
    h('p.hint', {}, 'O arquivo exportado NÃO é cifrado: qualquer pessoa com ele lê suas notas. Guarde em local seguro.'),
    h('div.modal-actions.left', {},
      h('button.btn', {
        type: 'button',
        onclick: () => {
          flushEditor();
          const blob = new Blob([JSON.stringify(store.exportPlain(), null, 1)], { type: 'application/json' });
          const a = h('a', { href: URL.createObjectURL(blob), download: `bloco-de-notas-${new Date().toISOString().slice(0, 10)}.json` });
          a.click();
        },
      }, icon('Download', 16), 'Exportar tudo (.json)'),
      h('button.btn', { type: 'button', onclick: () => fileIn.click() }, icon('Upload', 16), 'Importar cópia'),
      fileIn,
    ),
    h('h3', {}, 'Apagar dados deste aparelho'),
    h('p.hint', {}, 'Remove o cofre e as notas deste navegador. O que já foi sincronizado continua na nuvem.'),
    h('div.modal-actions.left', {},
      h('button.btn.danger', {
        type: 'button',
        onclick: async () => {
          const pending = (await store.dirtyRows()).length;
          const msg = pending
            ? `Há ${pending} alterações que ainda não foram sincronizadas e serão perdidas. Continuar?`
            : 'O cofre e as notas serão removidos deste navegador.';
          if (!(await confirmBox('Apagar dados deste aparelho', msg, 'Apagar', true))) return;
          sync.stop();
          await sync.signOut().catch(() => {});
          await db.wipeAll();
          localStorage.clear();
          location.reload();
        },
      }, 'Apagar dados deste aparelho'),
    ),
  );
}

// Salva antes de sair da página.
window.addEventListener('beforeunload', () => flushEditor());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushEditor(); });

boot();
