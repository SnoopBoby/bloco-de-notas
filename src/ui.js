// Pequenos utilitários de interface.
import {
  createElement,
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowUpNarrowWide,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Bold,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Cloud,
  CloudOff,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Image,
  Inbox,
  Italic,
  Layers,
  Link,
  List,
  ListOrdered,
  ListTodo,
  Lock,
  LogOut,
  Menu,
  Minus,
  NotebookPen,
  PaintBucket,
  Palette,
  Pencil,
  Pin,
  Plus,
  Quote,
  Redo2,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Sheet,
  ShieldCheck,
  Sigma,
  Strikethrough,
  Table,
  Trash2,
  Underline,
  Undo2,
  Upload,
  X,
} from 'lucide';

const ICONS = { AlignCenter, AlignLeft, AlignRight, ArrowDownWideNarrow, ArrowLeft, ArrowUpNarrowWide, BetweenHorizontalEnd, BetweenHorizontalStart, BetweenVerticalEnd, BetweenVerticalStart, Bold, ChevronDown, ChevronRight, CircleAlert, Cloud, CloudOff, Copy, Download, ExternalLink, Eye, EyeOff, FileText, Folder, FolderOpen, FolderPlus, Image, Inbox, Italic, Layers, Link, List, ListOrdered, ListTodo, Lock, LogOut, Menu, Minus, NotebookPen, PaintBucket, Palette, Pencil, Pin, Plus, Quote, Redo2, RefreshCw, RotateCcw, Search, Settings, Sheet, ShieldCheck, Sigma, Strikethrough, Table, Trash2, Underline, Undo2, Upload, X };

export function icon(name, size = 18) {
  const def = ICONS[name];
  if (!def) return document.createTextNode('');
  const el = createElement(def);
  el.setAttribute('width', size);
  el.setAttribute('height', size);
  el.setAttribute('aria-hidden', 'true');
  el.classList.add('icon');
  return el;
}

// h('button.btn.primary', { onclick, title }, 'Texto', icon('Plus'))
export function h(tag, attrs = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function iconButton(name, title, onclick, extra = {}) {
  return h('button.icon-btn', { type: 'button', title, 'aria-label': title, onclick, ...extra }, icon(name));
}

let toastTimer = null;
export function toast(message, kind = 'info') {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', role: 'status' });
    document.body.append(el);
  }
  el.textContent = message;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

// Janela modal simples. Devolve { close }.
export function modal(title, body, { onClose, wide } = {}) {
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const overlay = h(
    'div.modal-overlay',
    { onmousedown: (e) => { if (e.target === overlay) close(); } },
    h('div.modal' + (wide ? '.wide' : ''), { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div.modal-head', {}, h('h2', {}, title), iconButton('X', 'Fechar', () => close())),
      h('div.modal-body', {}, body),
    ),
  );
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  overlay.querySelector('input, textarea, select, button:not(.icon-btn)')?.focus();
  return { close };
}

// Confirmação dentro da página (sem window.confirm).
export function confirmBox(title, message, confirmLabel = 'Confirmar', danger = false) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; m.close(); resolve(v); } };
    const m = modal(title, h('div', {},
      h('p', {}, message),
      h('div.modal-actions', {},
        h('button.btn', { type: 'button', onclick: () => finish(false) }, 'Cancelar'),
        h('button.btn' + (danger ? '.danger' : '.primary'), { type: 'button', onclick: () => finish(true) }, confirmLabel),
      ),
    ), { onClose: () => { if (!done) { done = true; resolve(false); } } });
  });
}

export function promptBox(title, label, value = '', confirmLabel = 'Salvar') {
  return new Promise((resolve) => {
    let done = false;
    const input = h('input.input', { type: 'text', value });
    const finish = (v) => { if (!done) { done = true; m.close(); resolve(v); } };
    const form = h('form', { onsubmit: (e) => { e.preventDefault(); finish(input.value.trim()); } },
      h('label.field', {}, h('span', {}, label), input),
      h('div.modal-actions', {},
        h('button.btn', { type: 'button', onclick: () => finish(null) }, 'Cancelar'),
        h('button.btn.primary', { type: 'submit' }, confirmLabel),
      ),
    );
    const m = modal(title, form, { onClose: () => { if (!done) { done = true; resolve(null); } } });
    input.focus();
    input.select();
  });
}

export function relativeDate(iso) {
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return 'agora';
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: d.getFullYear() !== today.getFullYear() ? 'numeric' : undefined });
}
