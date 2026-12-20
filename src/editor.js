// Editor de notas com formatação (TipTap).
import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import { TableKit } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import { TextStyle, Color } from '@tiptap/extension-text-style';
import * as store from './store.js';
import { compressImage } from './images.js';
import { h, icon, iconButton, toast, modal } from './ui.js';

// Imagem guardada como item cifrado separado ("asset"). O nó só guarda o id.
const SecureImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      asset: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-asset'),
        renderHTML: (a) => (a.asset ? { 'data-asset': a.asset } : {}),
      },
      width: {
        default: null,
        parseHTML: (el) => el.style.width || null,
        renderHTML: (a) => (a.width ? { style: `width:${a.width}` } : {}),
      },
    };
  },
  addNodeView() {
    return ({ node }) => {
      const img = document.createElement('img');
      img.className = 'note-image';
      const apply = (n) => {
        if (n.attrs.asset) {
          const a = store.get(n.attrs.asset);
          if (a) img.src = `data:${a.mime};base64,${a.data}`;
          else { img.removeAttribute('src'); img.alt = 'Imagem ainda não sincronizada'; }
        } else if (n.attrs.src) img.src = n.attrs.src;
        img.alt = n.attrs.alt || img.alt || '';
        img.style.width = n.attrs.width || '';
      };
      apply(node);
      return {
        dom: img,
        update(n) {
          if (n.type.name !== node.type.name) return false;
          apply(n);
          return true;
        },
      };
    };
  },
});

const TEXT_COLORS = [
  ['Padrão', null], ['Cinza', '#6b7280'], ['Vermelho', '#dc2626'], ['Laranja', '#ea580c'],
  ['Verde', '#16a34a'], ['Azul', '#2563eb'], ['Roxo', '#9333ea'], ['Rosa', '#db2777'],
];
const HIGHLIGHTS = [
  ['Sem destaque', null], ['Amarelo', '#fef08a'], ['Verde', '#bbf7d0'], ['Azul', '#bfdbfe'],
  ['Rosa', '#fbcfe8'], ['Laranja', '#fed7aa'],
];

export function mountEditor(container, item, { onChange }) {
  const toolbar = h('div.toolbar', { role: 'toolbar', 'aria-label': 'Formatação' });
  const tableBar = h('div.toolbar.sub', { hidden: true, role: 'toolbar', 'aria-label': 'Tabela' });
  const imageBar = h('div.toolbar.sub', { hidden: true, role: 'toolbar', 'aria-label': 'Imagem' });
  const content = h('div.editor-content');
  const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  container.append(toolbar, tableBar, imageBar, content, fileInput);

  let saveTimer = null;
  const emitChange = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => onChange({ content: editor.getJSON(), text: editor.getText().slice(0, 5000) }), 500);
  };

  async function insertFiles(files, pos) {
    const images = [...files].filter((f) => f.type.startsWith('image/'));
    if (!images.length) return false;
    for (const file of images) {
      try {
        const img = await compressImage(file);
        const asset = await store.create('asset', { noteId: item.id, mime: img.mime, data: img.data });
        const chain = editor.chain().focus();
        if (typeof pos === 'number') chain.insertContentAt(pos, { type: 'image', attrs: { asset: asset.id, alt: file.name } });
        else chain.setImage({ asset: asset.id, alt: file.name });
        chain.run();
        // Tira a seleção de cima da imagem, para o próximo comando não substituí-la.
        if (editor.state.selection.node) {
          const to = editor.state.selection.to;
          editor.commands.command(({ tr }) => { tr.setSelection(TextSelection.near(tr.doc.resolve(to))); return true; });
        }
      } catch (e) {
        console.error(e);
        toast('Não foi possível adicionar a imagem.', 'error');
      }
    }
    return true;
  }

  const editor = new Editor({
    element: content,
    extensions: [
      StarterKit.configure({
        link: { openOnClick: false, autolink: true, defaultProtocol: 'https', HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' } },
      }),
      SecureImage.configure({ allowBase64: false }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Highlight.configure({ multicolor: true }),
      TextStyle,
      Color,
      TableKit.configure({ table: { resizable: true } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: 'Comece a escrever...' }),
    ],
    content: item.content || '',
    editorProps: {
      attributes: { class: 'prose', spellcheck: 'true' },
      handlePaste: (view, event) => {
        const files = event.clipboardData?.files;
        if (files && files.length && [...files].some((f) => f.type.startsWith('image/'))) {
          insertFiles(files);
          return true;
        }
        return false;
      },
      handleDrop: (view, event) => {
        const files = event.dataTransfer?.files;
        if (files && files.length && [...files].some((f) => f.type.startsWith('image/'))) {
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
          insertFiles(files, at?.pos);
          return true;
        }
        return false;
      },
      handleClickOn: (view, pos, node, nodePos, event) => {
        // Ctrl/Cmd + clique abre o link numa aba nova.
        const link = event.target.closest?.('a[href]');
        if (link && (event.ctrlKey || event.metaKey)) {
          window.open(link.href, '_blank', 'noopener');
          return true;
        }
        return false;
      },
    },
    onUpdate: emitChange,
    onSelectionUpdate: () => refresh(),
    onTransaction: () => refresh(),
  });

  fileInput.addEventListener('change', () => {
    insertFiles(fileInput.files);
    fileInput.value = '';
  });

  // ----- barra de ferramentas -----
  const buttons = [];
  const btn = (iconName, title, run, isActive) => {
    const b = iconButton(iconName, title, () => { run(); refresh(); });
    b.addEventListener('mousedown', (e) => e.preventDefault()); // mantém a seleção do texto
    buttons.push({ b, isActive });
    return b;
  };
  const sep = () => h('span.sep');
  const chain = () => editor.chain().focus();

  const blockSelect = h('select.block-select', {
    title: 'Estilo do texto',
    'aria-label': 'Estilo do texto',
    onchange: (e) => {
      const v = e.target.value;
      if (v === 'p') chain().setParagraph().run();
      else if (v === 'code') chain().toggleCodeBlock().run();
      else chain().toggleHeading({ level: Number(v) }).run();
    },
  },
  h('option', { value: 'p' }, 'Texto'),
  h('option', { value: '1' }, 'Título 1'),
  h('option', { value: '2' }, 'Título 2'),
  h('option', { value: '3' }, 'Título 3'),
  h('option', { value: 'code' }, 'Código'));

  const colorMenu = popoverButton('Palette', 'Cor do texto e destaque', () => h('div.palette', {},
    h('div.palette-label', {}, 'Cor do texto'),
    h('div.swatches', {}, TEXT_COLORS.map(([name, c]) => h('button.swatch', {
      type: 'button', title: name, style: { background: c || 'var(--text)' },
      onclick: () => { c ? chain().setColor(c).run() : chain().unsetColor().run(); closePopovers(); },
    }))),
    h('div.palette-label', {}, 'Destaque'),
    h('div.swatches', {}, HIGHLIGHTS.map(([name, c]) => h('button.swatch', {
      type: 'button', title: name, style: { background: c || 'transparent' }, class: c ? '' : 'none',
      onclick: () => { c ? chain().setHighlight({ color: c }).run() : chain().unsetHighlight().run(); closePopovers(); },
    }))),
  ));

  toolbar.append(
    btn('Undo2', 'Desfazer (Ctrl+Z)', () => chain().undo().run()),
    btn('Redo2', 'Refazer (Ctrl+Shift+Z)', () => chain().redo().run()),
    sep(),
    blockSelect,
    sep(),
    btn('Bold', 'Negrito (Ctrl+B)', () => chain().toggleBold().run(), () => editor.isActive('bold')),
    btn('Italic', 'Itálico (Ctrl+I)', () => chain().toggleItalic().run(), () => editor.isActive('italic')),
    btn('Underline', 'Sublinhado (Ctrl+U)', () => chain().toggleUnderline().run(), () => editor.isActive('underline')),
    btn('Strikethrough', 'Riscado', () => chain().toggleStrike().run(), () => editor.isActive('strike')),
    colorMenu,
    sep(),
    btn('List', 'Lista', () => chain().toggleBulletList().run(), () => editor.isActive('bulletList')),
    btn('ListOrdered', 'Lista numerada', () => chain().toggleOrderedList().run(), () => editor.isActive('orderedList')),
    btn('ListTodo', 'Lista de tarefas', () => chain().toggleTaskList().run(), () => editor.isActive('taskList')),
    btn('Quote', 'Citação', () => chain().toggleBlockquote().run(), () => editor.isActive('blockquote')),
    sep(),
    btn('AlignLeft', 'Alinhar à esquerda', () => chain().setTextAlign('left').run(), () => editor.isActive({ textAlign: 'left' })),
    btn('AlignCenter', 'Centralizar', () => chain().setTextAlign('center').run(), () => editor.isActive({ textAlign: 'center' })),
    btn('AlignRight', 'Alinhar à direita', () => chain().setTextAlign('right').run(), () => editor.isActive({ textAlign: 'right' })),
    sep(),
    btn('Link', 'Link (Ctrl+K)', () => openLinkDialog(), () => editor.isActive('link')),
    btn('Image', 'Imagem', () => openImageDialog()),
    btn('Table', 'Tabela', () => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()),
    btn('Minus', 'Linha divisória', () => chain().setHorizontalRule().run()),
  );

  const tbtn = (iconName, title, run) => {
    const b = iconButton(iconName, title, () => run());
    b.addEventListener('mousedown', (e) => e.preventDefault());
    return b;
  };
  tableBar.append(
    h('span.sub-label', {}, 'Tabela'),
    tbtn('BetweenHorizontalStart', 'Linha acima', () => chain().addRowBefore().run()),
    tbtn('BetweenHorizontalEnd', 'Linha abaixo', () => chain().addRowAfter().run()),
    tbtn('BetweenVerticalStart', 'Coluna à esquerda', () => chain().addColumnBefore().run()),
    tbtn('BetweenVerticalEnd', 'Coluna à direita', () => chain().addColumnAfter().run()),
    sep(),
    h('button.text-btn', { type: 'button', onmousedown: (e) => e.preventDefault(), onclick: () => chain().deleteRow().run() }, 'Apagar linha'),
    h('button.text-btn', { type: 'button', onmousedown: (e) => e.preventDefault(), onclick: () => chain().deleteColumn().run() }, 'Apagar coluna'),
    h('button.text-btn', { type: 'button', onmousedown: (e) => e.preventDefault(), onclick: () => chain().toggleHeaderRow().run() }, 'Cabeçalho'),
    h('button.text-btn.danger', { type: 'button', onmousedown: (e) => e.preventDefault(), onclick: () => chain().deleteTable().run() }, 'Apagar tabela'),
  );

  const sizeBtn = (label, width) => h('button.text-btn', {
    type: 'button',
    onmousedown: (e) => e.preventDefault(),
    onclick: () => chain().updateAttributes('image', { width }).run(),
  }, label);
  imageBar.append(
    h('span.sub-label', {}, 'Imagem'),
    sizeBtn('Pequena', '25%'), sizeBtn('Média', '50%'), sizeBtn('Grande', '75%'), sizeBtn('Largura total', null),
  );

  function refresh() {
    if (editor.isDestroyed) return;
    for (const { b, isActive } of buttons) if (isActive) b.classList.toggle('active', !!isActive());
    let v = 'p';
    for (const l of [1, 2, 3]) if (editor.isActive('heading', { level: l })) v = String(l);
    if (editor.isActive('codeBlock')) v = 'code';
    blockSelect.value = v;
    tableBar.hidden = !editor.isActive('table');
    imageBar.hidden = !editor.isActive('image');
  }

  // ----- link -----
  function openLinkDialog() {
    const prev = editor.getAttributes('link').href || '';
    const { from, to, empty } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to, ' ');
    const urlInput = h('input.input', { type: 'text', value: prev, placeholder: 'https://exemplo.com' });
    const textInput = h('input.input', { type: 'text', value: selectedText, placeholder: 'Texto do link' });
    const apply = (e) => {
      e.preventDefault();
      let url = urlInput.value.trim();
      if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
      if (url && !/^(https?|mailto|tel):/i.test(url)) { toast('Use um link que comece com http, https, mailto ou tel.', 'error'); return; }
      m.close();
      if (!url) { chain().extendMarkRange('link').unsetLink().run(); return; }
      if (empty && !prev) {
        const text = textInput.value.trim() || url;
        chain().insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href: url } }] }).run();
      } else {
        chain().extendMarkRange('link').setLink({ href: url }).run();
      }
    };
    const m = modal(prev ? 'Editar link' : 'Inserir link', h('form', { onsubmit: apply },
      h('label.field', {}, h('span', {}, 'Endereço'), urlInput),
      empty && !prev ? h('label.field', {}, h('span', {}, 'Texto'), textInput) : null,
      h('div.modal-actions', {},
        prev ? h('button.btn', { type: 'button', onclick: () => window.open(prev, '_blank', 'noopener') }, icon('ExternalLink', 16), 'Abrir') : null,
        prev ? h('button.btn.danger', { type: 'button', onclick: () => { m.close(); chain().extendMarkRange('link').unsetLink().run(); } }, 'Remover') : null,
        h('button.btn.primary', { type: 'submit' }, 'Aplicar'),
      ),
    ));
    urlInput.focus();
  }

  // ----- imagem -----
  function openImageDialog() {
    const urlInput = h('input.input', { type: 'text', placeholder: 'https://.../imagem.png' });
    const m = modal('Inserir imagem', h('div', {},
      h('button.btn.primary.block', { type: 'button', onclick: () => { m.close(); fileInput.click(); } }, icon('Upload', 16), 'Escolher do dispositivo'),
      h('p.hint', {}, 'Imagens do dispositivo são reduzidas e cifradas junto com as notas. Você também pode colar (Ctrl+V) ou arrastar uma imagem para dentro da nota.'),
      h('form', {
        onsubmit: (e) => {
          e.preventDefault();
          const url = urlInput.value.trim();
          if (!/^https?:\/\//i.test(url)) { toast('Informe um endereço que comece com http ou https.', 'error'); return; }
          m.close();
          chain().setImage({ src: url }).run();
        },
      },
      h('label.field', {}, h('span', {}, 'Ou use um endereço da internet'), urlInput),
      h('p.hint', {}, 'Imagens por endereço não ficam guardadas no cofre: se o site sair do ar, a imagem some.'),
      h('div.modal-actions', {}, h('button.btn', { type: 'submit' }, 'Inserir pelo endereço'))),
    ));
  }

  content.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openLinkDialog();
    }
  });

  refresh();

  return {
    editor,
    focus: () => editor.commands.focus('end'),
    flush: () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
        onChange({ content: editor.getJSON(), text: editor.getText().slice(0, 5000) });
      }
    },
    destroy: () => {
      editor.destroy();
      container.innerHTML = '';
    },
  };
}

// ----- menus suspensos -----
const openPopovers = new Set();
export function closePopovers() {
  for (const p of openPopovers) p.hidden = true;
  openPopovers.clear();
}
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest?.('.popover-wrap')) closePopovers();
});

export function popoverButton(iconName, title, render) {
  const panel = h('div.popover', { hidden: true });
  const b = iconButton(iconName, title, () => {
    const willOpen = panel.hidden;
    closePopovers();
    if (willOpen) {
      panel.replaceChildren(render());
      panel.hidden = false;
      openPopovers.add(panel);
    }
  });
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return h('span.popover-wrap', {}, b, panel);
}
