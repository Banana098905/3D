/* UI の基本部品: DOM ヘルパ h()、ポップアップメニュー、モーダルダイアログ、トースト。フレームワーク不使用。 */
import { icon, hasIcon } from './icons.js?v=2026-12-30-bootfix3';

/** h('div.cls#id', {onclick, style:{}, title}, ...children) */
export function h(spec, attrs, ...children) {
  const m = /^([a-zA-Z0-9]+)?((?:[.#][\w-]+)*)$/.exec(spec) || [null, 'div', ''];
  const el = document.createElement(m[1] || 'div');
  for (const t of (m[2].match(/[.#][\w-]+/g) || [])) { if (t[0] === '.') el.classList.add(t.slice(1)); else el.id = t.slice(1); }
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { children.unshift(attrs); attrs = null; }
  if (attrs) for (const k in attrs) {
    const v = attrs[k]; if (v === undefined || v === null || v === false) continue;
    if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && k !== 'list' && k !== 'type' && typeof v !== 'object') { try { el[k] = v; } catch (_) { el.setAttribute(k, v); } }
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = c => { if (c === null || c === undefined || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c))); };
  children.forEach(add); return el;
}
export const clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
export function on(el, type, fn, opts) { el.addEventListener(type, fn, opts); return () => el.removeEventListener(type, fn, opts); }

/* ---------------- ポップアップメニュー ---------------- */
let openMenuEl = null, closeHook = null;
export function closeMenus() { if (openMenuEl) { openMenuEl.remove(); openMenuEl = null; } for (const m of document.querySelectorAll('.menu.submenu')) m.remove(); if (closeHook) { window.removeEventListener('pointerdown', closeHook, true); window.removeEventListener('keydown', closeHook, true); closeHook = null; } }

/**
 * items: [{label, shortcut, run, enabled, checked, items(サブメニュー), separator:true, disabled}]
 * anchor: {x, y} か 要素（下に展開）
 */
export function showMenu(items, anchor, { onClose } = {}) {
  closeMenus();
  const root = buildMenu(items, () => { closeMenus(); if (onClose) onClose(); });
  document.body.appendChild(root); openMenuEl = root;
  let x, y;
  if (anchor instanceof Element) { const r = anchor.getBoundingClientRect(); x = r.left; y = r.bottom; } else { x = anchor.x; y = anchor.y; }
  root.style.left = '0px'; root.style.top = '0px'; const w = root.offsetWidth, hh = root.offsetHeight;
  root.style.left = Math.max(4, Math.min(x, window.innerWidth - w - 4)) + 'px'; root.style.top = Math.max(4, Math.min(y, window.innerHeight - hh - 4)) + 'px';
  closeHook = e => { if (e.type === 'keydown') { if (e.key === 'Escape') closeMenus(); return; } if (!(e.target.closest && e.target.closest('.menu'))) closeMenus(); };
  setTimeout(() => { window.addEventListener('pointerdown', closeHook, true); window.addEventListener('keydown', closeHook, true); }, 0);
  return root;
}
function buildMenu(items, close) {
  const root = h('div.menu', { role: 'menu' });
  for (const it of items) {
    if (!it) continue;
    if (it.separator) { root.appendChild(h('div.menu-sep')); continue; }
    const enabled = it.disabled ? false : it.enabled ? it.enabled() : true;
    const row = h('div.menu-item' + (enabled ? '' : '.disabled'), { role: 'menuitem' }, h('span.menu-check', it.checked && it.checked() ? icon('check') : null), h('span.menu-label', it.label), it.items ? h('span.menu-key', icon('chevron-right')) : h('span.menu-key', it.shortcut || ''));
    if (it.items) {
      let sub = null;
      row.addEventListener('pointerenter', () => { if (sub && sub.isConnected) return; sub = buildMenu(it.items, close); sub.classList.add('submenu'); document.body.appendChild(sub); const r = row.getBoundingClientRect(); sub.style.left = Math.min(r.right - 2, window.innerWidth - sub.offsetWidth - 4) + 'px'; sub.style.top = Math.min(r.top - 4, window.innerHeight - sub.offsetHeight - 4) + 'px'; row._sub = sub; });
      const kill = () => { if (sub) { sub.remove(); sub = null; } };
      row.addEventListener('pointerleave', e => { if (e.pointerType === 'touch') return; setTimeout(() => { if (sub && !sub.matches(':hover') && !row.matches(':hover')) kill(); }, 150); });
      root.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') setTimeout(() => { if (sub && !sub.matches(':hover')) kill(); }, 200); });
    } else if (enabled) row.addEventListener('click', () => { close(); if (it.run) it.run(); });
    root.appendChild(row);
  }
  return root;
}

/* ---------------- ダイアログ ---------------- */
export function dialog({ title, body, buttons = [{ label: 'OK', primary: true, value: true }], width = 420, onOpen, dismissable = true }) {
  return new Promise(resolve => {
    const back = h('div.modal-backdrop'), box = h('div.modal', { style: { width: width + 'px' }, role: 'dialog', 'aria-label': title });
    const done = v => { back.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    const key = e => { if (e.key === 'Escape' && dismissable) { e.stopPropagation(); done(undefined); } else if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') { const p = buttons.find(b => b.primary); if (p) { e.preventDefault(); done(typeof p.value === 'function' ? p.value() : p.value); } } };
    box.append(h('div.modal-title', title), h('div.modal-body', body), h('div.modal-buttons', buttons.map(b => h('button' + (b.primary ? '.primary' : '') + (b.danger ? '.danger' : ''), { onclick: () => done(typeof b.value === 'function' ? b.value() : b.value) }, b.label))));
    back.appendChild(box); if (dismissable) back.addEventListener('pointerdown', e => { if (e.target === back) done(undefined); });
    document.body.appendChild(back); document.addEventListener('keydown', key, true);
    const f = box.querySelector('input,textarea,select,button.primary'); if (f) { f.focus(); if (f.select && f.tagName === 'INPUT') f.select(); }
    if (onOpen) onOpen(box, done);
  });
}
export async function promptDialog(title, label, value = '', { placeholder = '' } = {}) {
  const input = h('input', { type: 'text', value, placeholder, style: { width: '100%' } });
  const r = await dialog({ title, body: [h('label', label), input], buttons: [{ label: 'キャンセル', value: null }, { label: 'OK', primary: true, value: () => input.value }] });
  return r === undefined ? null : r;
}
export async function confirmDialog(title, message, { danger = false, okLabel = 'OK' } = {}) {
  const r = await dialog({ title, body: h('div', { style: { whiteSpace: 'pre-wrap' } }, message), buttons: [{ label: 'キャンセル', value: false }, { label: okLabel, primary: true, danger, value: true }] });
  return r === true;
}
export function alertDialog(title, message) { return dialog({ title, body: h('div', { style: { whiteSpace: 'pre-wrap' } }, message), buttons: [{ label: '閉じる', primary: true, value: true }] }); }

/* ---------------- トースト ---------------- */
let toastRoot = null;
export function toast(msg, kind = 'info', ms = 3200) {
  if (!toastRoot) { toastRoot = h('div.toasts'); document.body.appendChild(toastRoot); }
  const t = h('div.toast.' + kind, msg); toastRoot.appendChild(t); setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}

/* ---------------- ツールチップ（title 属性をそのまま利用） ---------------- */
export function btn(label, onclick, { title = '', cls = '', icon: iconName = '' } = {}) { return h('button' + (cls ? '.' + cls.split(' ').join('.') : ''), { onclick, title }, iconName && hasIcon(iconName) ? icon(iconName) : null, label); }
