// Planilha: grade com fórmulas, formatação simples, copiar/colar e CSV.
import { evaluateSheet, formatValue, cellId, parseCellId, indexToCol, FUNCTION_NAMES } from './formula.js';
import { h, icon, iconButton, toast } from './ui.js';
import { popoverButton, closePopovers } from './editor.js';

export function emptySheet() {
  return { rows: 30, cols: 10, cells: {}, styles: {}, colWidths: {} };
}

const FILLS = [null, '#fef9c3', '#dcfce7', '#dbeafe', '#fce7f3', '#ffedd5', '#e5e7eb'];
const MAX_ROWS = 2000;
const MAX_COLS = 100;

export function mountSheet(container, item, { onChange }) {
  const data = structuredClone(item.content || emptySheet());
  data.cells ||= {};
  data.styles ||= {};
  data.colWidths ||= {};

  let values = {};
  let anchor = { col: 0, row: 0 };
  let focus = { col: 0, row: 0 };
  let editing = null; // { col, row, input }
  const undoStack = [];
  const redoStack = [];

  // ----- estrutura -----
  const nameBox = h('div.cell-name', {}, 'A1');
  const formulaInput = h('input.formula-input', {
    type: 'text', placeholder: 'Valor ou fórmula, ex.: =SOMA(A1:A10)', 'aria-label': 'Conteúdo da célula', spellcheck: false,
  });
  const fnList = h('datalist', { id: `fn-${item.id}` }, FUNCTION_NAMES.map((n) => h('option', { value: `=${n}(` })));
  formulaInput.setAttribute('list', fnList.id);

  const tb = (iconName, title, fn) => {
    const b = iconButton(iconName, title, fn);
    b.addEventListener('mousedown', (e) => e.preventDefault());
    return b;
  };

  const fillMenu = popoverButton('PaintBucket', 'Cor de fundo', () => h('div.palette', {},
    h('div.palette-label', {}, 'Cor de fundo'),
    h('div.swatches', {}, FILLS.map((c) => h('button.swatch', {
      type: 'button', title: c ? 'Cor' : 'Sem cor', class: c ? '' : 'none', style: { background: c || 'transparent' },
      onclick: () => { applyStyle({ bg: c }); closePopovers(); },
    }))),
  ));

  const toolbar = h('div.toolbar', { role: 'toolbar', 'aria-label': 'Planilha' },
    tb('Undo2', 'Desfazer (Ctrl+Z)', () => undo()),
    tb('Redo2', 'Refazer (Ctrl+Y)', () => redo()),
    h('span.sep'),
    tb('Bold', 'Negrito (Ctrl+B)', () => toggleStyle('b')),
    tb('Italic', 'Itálico (Ctrl+I)', () => toggleStyle('i')),
    tb('AlignLeft', 'Alinhar à esquerda', () => applyStyle({ align: 'left' })),
    tb('AlignCenter', 'Centralizar', () => applyStyle({ align: 'center' })),
    tb('AlignRight', 'Alinhar à direita', () => applyStyle({ align: 'right' })),
    fillMenu,
    h('span.sep'),
    tb('BetweenHorizontalEnd', 'Inserir linha abaixo', () => insertRow(focus.row + 1)),
    tb('BetweenVerticalEnd', 'Inserir coluna à direita', () => insertCol(focus.col + 1)),
    h('button.text-btn', { type: 'button', onclick: () => deleteRow(focus.row) }, 'Apagar linha'),
    h('button.text-btn', { type: 'button', onclick: () => deleteCol(focus.col) }, 'Apagar coluna'),
    h('span.sep'),
    tb('ArrowUpNarrowWide', 'Ordenar coluna (crescente)', () => sortBy(focus.col, 1)),
    tb('ArrowDownWideNarrow', 'Ordenar coluna (decrescente)', () => sortBy(focus.col, -1)),
    h('span.sep'),
    tb('Download', 'Baixar como CSV', () => exportCsv()),
    tb('Upload', 'Importar CSV', () => csvInput.click()),
  );
  const csvInput = h('input', { type: 'file', accept: '.csv,text/csv,text/plain', hidden: true });
  const formulaBar = h('div.formula-bar', {}, nameBox, h('span.fx', {}, icon('Sigma', 16)), formulaInput, fnList);
  const grid = h('div.sheet-grid', { tabindex: 0, 'aria-label': 'Grade da planilha' });
  const status = h('div.sheet-status');
  container.append(toolbar, formulaBar, grid, status, csvInput);

  // ----- utilidades -----
  const sel = () => ({
    c1: Math.min(anchor.col, focus.col), c2: Math.max(anchor.col, focus.col),
    r1: Math.min(anchor.row, focus.row), r2: Math.max(anchor.row, focus.row),
  });
  const inSel = (c, r) => { const s = sel(); return c >= s.c1 && c <= s.c2 && r >= s.r1 && r <= s.r2; };

  let saveTimer = null;
  function changed({ record = true } = {}) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => onChange({ content: structuredClone(data), text: plainText() }), 500);
    recompute();
    render();
  }

  function snapshot() {
    undoStack.push(JSON.stringify(data));
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
  }
  function restoreFrom(json) {
    const d = JSON.parse(json);
    Object.keys(data).forEach((k) => delete data[k]);
    Object.assign(data, d);
    clampSelection();
    changed();
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify(data));
    restoreFrom(undoStack.pop());
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify(data));
    restoreFrom(redoStack.pop());
  }

  function clampSelection() {
    for (const p of [anchor, focus]) {
      p.col = Math.max(0, Math.min(data.cols - 1, p.col));
      p.row = Math.max(0, Math.min(data.rows - 1, p.row));
    }
  }

  function setCell(id, raw) {
    if (raw === '' || raw == null) delete data.cells[id];
    else data.cells[id] = raw;
  }

  function recompute() {
    values = evaluateSheet(data.cells);
  }

  function plainText() {
    return Object.entries(data.cells).map(([, v]) => v).join(' ').slice(0, 5000);
  }

  // ----- desenho -----
  function render() {
    const s = sel();
    const table = h('table.sheet');
    const colgroup = h('colgroup', {}, h('col', { style: { width: '44px' } }));
    for (let c = 0; c < data.cols; c++) colgroup.append(h('col', { style: { width: (data.colWidths[c] || 110) + 'px' } }));
    table.append(colgroup);

    const head = h('tr', {}, h('th.corner', { onclick: () => { anchor = { col: 0, row: 0 }; focus = { col: data.cols - 1, row: data.rows - 1 }; render(); } }));
    for (let c = 0; c < data.cols; c++) {
      const resizer = h('span.col-resizer', { onmousedown: (e) => startResize(e, c) });
      head.append(h('th.col-head', {
        class: c >= s.c1 && c <= s.c2 ? 'hl' : '',
        onmousedown: (e) => {
          if (e.target === resizer) return;
          anchor = { col: c, row: 0 }; focus = { col: c, row: data.rows - 1 }; afterSelect();
        },
      }, indexToCol(c), resizer));
    }
    table.append(h('thead', {}, head));

    const body = h('tbody');
    for (let r = 0; r < data.rows; r++) {
      const tr = h('tr', {}, h('th.row-head', {
        class: r >= s.r1 && r <= s.r2 ? 'hl' : '',
        onmousedown: () => { anchor = { col: 0, row: r }; focus = { col: data.cols - 1, row: r }; afterSelect(); },
      }, String(r + 1)));
      for (let c = 0; c < data.cols; c++) {
        const id = cellId(c, r);
        const v = values[id];
        const st = data.styles[id] || {};
        const td = h('td', { dataset: { c, r } });
        td.textContent = formatValue(v);
        if (typeof v === 'number') td.classList.add('num');
        if (v && typeof v === 'object' && v.error) td.classList.add('err');
        if (st.b) td.classList.add('b');
        if (st.i) td.classList.add('i');
        if (st.align) td.style.textAlign = st.align;
        if (st.bg) td.style.background = st.bg;
        if (inSel(c, r)) td.classList.add('sel');
        if (c === focus.col && r === focus.row) td.classList.add('focus');
        if (typeof v === 'string' && /^https?:\/\/\S+$/.test(v)) {
          td.textContent = '';
          td.append(h('a', { href: v, target: '_blank', rel: 'noopener noreferrer', title: 'Ctrl+clique para abrir', onclick: (e) => { if (!(e.ctrlKey || e.metaKey)) e.preventDefault(); } }, v));
        }
        tr.append(td);
      }
      body.append(tr);
    }
    table.append(body);
    const scroll = { top: grid.scrollTop, left: grid.scrollLeft };
    grid.replaceChildren(table);
    grid.scrollTop = scroll.top;
    grid.scrollLeft = scroll.left;

    const id = cellId(focus.col, focus.row);
    nameBox.textContent = s.c1 === s.c2 && s.r1 === s.r2 ? id : `${cellId(s.c1, s.r1)}:${cellId(s.c2, s.r2)}`;
    if (document.activeElement !== formulaInput) formulaInput.value = data.cells[id] ?? '';
    renderStatus();
  }

  function renderStatus() {
    const s = sel();
    if (s.c1 === s.c2 && s.r1 === s.r2) { status.textContent = `${data.rows} linhas × ${data.cols} colunas`; return; }
    const nums = [];
    for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) {
      const v = values[cellId(c, r)];
      if (typeof v === 'number') nums.push(v);
    }
    if (!nums.length) { status.textContent = ''; return; }
    const sum = nums.reduce((a, b) => a + b, 0);
    status.textContent = `Soma: ${formatValue(sum)} · Média: ${formatValue(sum / nums.length)} · Contagem: ${nums.length}`;
  }

  function afterSelect() {
    clampSelection();
    render();
    scrollIntoView();
    grid.focus({ preventScroll: true });
  }

  function scrollIntoView() {
    const td = grid.querySelector(`td[data-c="${focus.col}"][data-r="${focus.row}"]`);
    td?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ----- edição -----
  function startEdit(initial) {
    const td = grid.querySelector(`td[data-c="${focus.col}"][data-r="${focus.row}"]`);
    if (!td) return;
    const id = cellId(focus.col, focus.row);
    const input = h('input.cell-input', { type: 'text', spellcheck: false });
    input.setAttribute('list', fnList.id);
    input.value = initial !== undefined ? initial : (data.cells[id] ?? '');
    td.textContent = '';
    td.classList.add('editing');
    td.append(input);
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    editing = { col: focus.col, row: focus.row, input };
    input.addEventListener('input', () => { formulaInput.value = input.value; });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commitEdit(); move(0, e.shiftKey ? -1 : 1); }
      else if (e.key === 'Tab') { e.preventDefault(); commitEdit(); move(e.shiftKey ? -1 : 1, 0); }
      else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
      e.stopPropagation();
    });
    input.addEventListener('blur', () => { if (editing && editing.input === input) commitEdit(); });
  }

  function commitEdit() {
    if (!editing) return;
    const { col, row, input } = editing;
    editing = null;
    const id = cellId(col, row);
    const v = input.value;
    if ((data.cells[id] ?? '') !== v) {
      snapshot();
      setCell(id, v);
      changed();
    } else render();
    grid.focus({ preventScroll: true });
  }

  function cancelEdit() {
    editing = null;
    render();
    grid.focus({ preventScroll: true });
  }

  function move(dc, dr, extend = false) {
    focus = { col: focus.col + dc, row: focus.row + dr };
    if (focus.row >= data.rows && data.rows < MAX_ROWS) { data.rows = focus.row + 1; changed(); }
    if (!extend) anchor = { ...focus };
    afterSelect();
  }

  function clearSelection() {
    const s = sel();
    snapshot();
    for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) setCell(cellId(c, r), '');
    changed();
  }

  function applyStyle(patch) {
    const s = sel();
    snapshot();
    for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) {
      const id = cellId(c, r);
      const next = { ...(data.styles[id] || {}), ...patch };
      for (const k of Object.keys(next)) if (next[k] === null || next[k] === false) delete next[k];
      if (Object.keys(next).length) data.styles[id] = next; else delete data.styles[id];
    }
    changed();
  }

  function toggleStyle(key) {
    const id = cellId(focus.col, focus.row);
    applyStyle({ [key]: !(data.styles[id]?.[key]) });
  }

  // ----- linhas e colunas (ajusta referências nas fórmulas) -----
  function shiftRefs(fn) {
    const re = /(\$?)([A-Z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(])/g;
    for (const [id, raw] of Object.entries(data.cells)) {
      if (typeof raw !== 'string' || !raw.startsWith('=')) continue;
      // Não mexe no que está entre aspas.
      const parts = raw.split('"');
      for (let i = 0; i < parts.length; i += 2) {
        parts[i] = parts[i].replace(re, (m, d1, col, d2, row) => {
          const p = parseCellId(col + row);
          const np = fn(p);
          if (!np) return '#REF!';
          return d1 + indexToCol(np.col) + d2 + (np.row + 1);
        });
      }
      data.cells[id] = parts.join('"');
    }
  }

  function remap(mapFn) {
    const cells = {}, styles = {};
    for (const [id, v] of Object.entries(data.cells)) { const n = mapFn(parseCellId(id)); if (n) cells[cellId(n.col, n.row)] = v; }
    for (const [id, v] of Object.entries(data.styles)) { const n = mapFn(parseCellId(id)); if (n) styles[cellId(n.col, n.row)] = v; }
    data.cells = cells;
    data.styles = styles;
  }

  function insertRow(at) {
    if (data.rows >= MAX_ROWS) return;
    snapshot();
    const f = (p) => ({ col: p.col, row: p.row >= at ? p.row + 1 : p.row });
    shiftRefs(f); remap(f);
    data.rows++;
    changed();
  }
  function deleteRow(at) {
    if (data.rows <= 1) return;
    snapshot();
    const f = (p) => (p.row === at ? null : { col: p.col, row: p.row > at ? p.row - 1 : p.row });
    shiftRefs(f); remap(f);
    data.rows--;
    clampSelection();
    changed();
  }
  function insertCol(at) {
    if (data.cols >= MAX_COLS) return;
    snapshot();
    const f = (p) => ({ col: p.col >= at ? p.col + 1 : p.col, row: p.row });
    shiftRefs(f); remap(f);
    const w = {};
    for (const [c, v] of Object.entries(data.colWidths)) w[Number(c) >= at ? Number(c) + 1 : c] = v;
    data.colWidths = w;
    data.cols++;
    changed();
  }
  function deleteCol(at) {
    if (data.cols <= 1) return;
    snapshot();
    const f = (p) => (p.col === at ? null : { col: p.col > at ? p.col - 1 : p.col, row: p.row });
    shiftRefs(f); remap(f);
    const w = {};
    for (const [c, v] of Object.entries(data.colWidths)) { const n = Number(c); if (n !== at) w[n > at ? n - 1 : n] = v; }
    data.colWidths = w;
    data.cols--;
    clampSelection();
    changed();
  }

  // Ordena as linhas pela coluna escolhida. A primeira linha fica parada se parecer cabeçalho.
  function sortBy(col, dir) {
    let last = -1;
    for (const id of Object.keys(data.cells)) last = Math.max(last, parseCellId(id).row);
    if (last < 1) return;
    const firstVal = values[cellId(col, 0)];
    const start = typeof firstVal === 'string' && typeof values[cellId(col, 1)] === 'number' ? 1 : 0;
    const hasFormula = Object.values(data.cells).some((v) => typeof v === 'string' && v.startsWith('='));
    if (hasFormula) toast('Fórmulas mantêm as referências originais depois de ordenar. Confira os resultados.');
    snapshot();
    const rows = [];
    for (let r = start; r <= last; r++) {
      const cells = {}, styles = {};
      for (let c = 0; c < data.cols; c++) {
        const id = cellId(c, r);
        if (id in data.cells) cells[c] = data.cells[id];
        if (id in data.styles) styles[c] = data.styles[id];
      }
      rows.push({ key: values[cellId(col, r)], cells, styles });
    }
    const rank = (v) => (v === null || v === undefined || v === '' ? 2 : typeof v === 'number' ? 0 : 1);
    rows.sort((a, b) => {
      const ra = rank(a.key), rb = rank(b.key);
      if (ra !== rb) return ra - rb;
      if (ra === 2) return 0;
      if (ra === 0) return (a.key - b.key) * dir;
      return String(formatValue(a.key)).localeCompare(String(formatValue(b.key)), 'pt-BR', { numeric: true }) * dir;
    });
    rows.forEach((row, i) => {
      const r = start + i;
      for (let c = 0; c < data.cols; c++) {
        const id = cellId(c, r);
        if (c in row.cells) data.cells[id] = row.cells[c]; else delete data.cells[id];
        if (c in row.styles) data.styles[id] = row.styles[c]; else delete data.styles[id];
      }
    });
    changed();
  }

  // ----- largura das colunas -----
  function startResize(e, c) {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = data.colWidths[c] || 110;
    const colEl = grid.querySelectorAll('col')[c + 1];
    const onMove = (ev) => {
      const w = Math.max(40, Math.min(600, startW + ev.clientX - startX));
      data.colWidths[c] = w;
      colEl.style.width = w + 'px';
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      changed();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  // ----- copiar, colar, CSV -----
  function selectionToRows() {
    const s = sel();
    const out = [];
    for (let r = s.r1; r <= s.r2; r++) {
      const row = [];
      for (let c = s.c1; c <= s.c2; c++) row.push(formatValue(values[cellId(c, r)]));
      out.push(row);
    }
    return out;
  }

  function pasteRows(rows) {
    if (!rows.length) return;
    snapshot();
    const needRows = focus.row + rows.length;
    const needCols = focus.col + Math.max(...rows.map((r) => r.length));
    data.rows = Math.min(MAX_ROWS, Math.max(data.rows, needRows));
    data.cols = Math.min(MAX_COLS, Math.max(data.cols, needCols));
    rows.forEach((row, i) => row.forEach((v, j) => {
      const c = focus.col + j, r = focus.row + i;
      if (c < data.cols && r < data.rows) setCell(cellId(c, r), v);
    }));
    anchor = { ...focus };
    focus = { col: Math.min(data.cols - 1, focus.col + Math.max(...rows.map((r) => r.length)) - 1), row: Math.min(data.rows - 1, focus.row + rows.length - 1) };
    changed();
  }

  function exportCsv() {
    let lastR = 0, lastC = 0;
    for (const id of Object.keys(data.cells)) { const p = parseCellId(id); lastR = Math.max(lastR, p.row); lastC = Math.max(lastC, p.col); }
    const lines = [];
    for (let r = 0; r <= lastR; r++) {
      const row = [];
      for (let c = 0; c <= lastC; c++) {
        const v = values[cellId(c, r)];
        let s = typeof v === 'number' ? String(v).replace('.', ',') : formatValue(v);
        if (/[";\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
        row.push(s);
      }
      lines.push(row.join(';'));
    }
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `${item.title || 'planilha'}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  csvInput.addEventListener('change', async () => {
    const file = csvInput.files[0];
    csvInput.value = '';
    if (!file) return;
    const text = await file.text();
    const rows = parseCsv(text);
    anchor = { col: 0, row: 0 };
    focus = { col: 0, row: 0 };
    pasteRows(rows);
    toast(`${rows.length} linhas importadas.`);
  });

  // ----- eventos -----
  let dragging = false;
  grid.addEventListener('mousedown', (e) => {
    const td = e.target.closest('td');
    if (!td || td.classList.contains('editing')) return;
    if (e.target.closest('a') && (e.ctrlKey || e.metaKey)) return;
    if (editing) commitEdit();
    const p = { col: Number(td.dataset.c), row: Number(td.dataset.r) };
    if (e.shiftKey) focus = p; else { anchor = p; focus = { ...p }; }
    dragging = true;
    afterSelect();
    e.preventDefault();
  });
  grid.addEventListener('mouseover', (e) => {
    if (!dragging) return;
    const td = e.target.closest('td');
    if (!td) return;
    const p = { col: Number(td.dataset.c), row: Number(td.dataset.r) };
    if (p.col !== focus.col || p.row !== focus.row) { focus = p; render(); }
  });
  window.addEventListener('mouseup', () => { dragging = false; });
  grid.addEventListener('dblclick', (e) => { if (e.target.closest('td')) startEdit(); });

  grid.addEventListener('keydown', (e) => {
    if (editing) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (k === 'ArrowUp') { e.preventDefault(); move(0, -1, e.shiftKey); }
    else if (k === 'ArrowDown') { e.preventDefault(); move(0, 1, e.shiftKey); }
    else if (k === 'ArrowLeft') { e.preventDefault(); move(-1, 0, e.shiftKey); }
    else if (k === 'ArrowRight') { e.preventDefault(); move(1, 0, e.shiftKey); }
    else if (k === 'Tab') { e.preventDefault(); move(e.shiftKey ? -1 : 1, 0); }
    else if (k === 'Enter' || k === 'F2') { e.preventDefault(); startEdit(); }
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); clearSelection(); }
    else if (mod && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && k.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if (mod && k.toLowerCase() === 'b') { e.preventDefault(); toggleStyle('b'); }
    else if (mod && k.toLowerCase() === 'i') { e.preventDefault(); toggleStyle('i'); }
    else if (mod && k.toLowerCase() === 'a') { e.preventDefault(); anchor = { col: 0, row: 0 }; focus = { col: data.cols - 1, row: data.rows - 1 }; render(); }
    else if (!mod && !e.altKey && k.length === 1) { e.preventDefault(); startEdit(k); }
  });

  grid.addEventListener('copy', (e) => {
    if (editing) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', selectionToRows().map((r) => r.join('\t')).join('\n'));
  });
  grid.addEventListener('cut', (e) => {
    if (editing) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', selectionToRows().map((r) => r.join('\t')).join('\n'));
    clearSelection();
  });
  grid.addEventListener('paste', (e) => {
    if (editing) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    const rows = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
    pasteRows(rows);
  });

  formulaInput.addEventListener('focus', () => { if (editing) commitEdit(); });
  formulaInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const id = cellId(focus.col, focus.row);
      if ((data.cells[id] ?? '') !== formulaInput.value) { snapshot(); setCell(id, formulaInput.value); changed(); }
      formulaInput.blur();
      if (e.key === 'Enter') move(0, 1); else move(1, 0);
    } else if (e.key === 'Escape') {
      formulaInput.value = data.cells[cellId(focus.col, focus.row)] ?? '';
      grid.focus();
    }
  });

  recompute();
  render();

  return {
    focus: () => grid.focus(),
    flush: () => {
      if (editing) commitEdit();
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
        onChange({ content: structuredClone(data), text: plainText() });
      }
    },
    destroy: () => { container.innerHTML = ''; },
  };
}

// CSV com ";" ou "," (detecta pelo cabeçalho) e aspas.
export function parseCsv(text) {
  text = text.replace(/^\ufeff/, '');
  const firstLine = text.split(/\r?\n/)[0] || '';
  const delim = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length && firstLine.includes(';') ? ';' : (firstLine.includes('\t') ? '\t' : ',');
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
