/* Studio 共通ユーティリティ。DOM/エンジンに依存しない関数が中心（download など一部のみブラウザ API を使う）。 */

export function uid(prefix = 'e') {
  let s = '';
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const a = new Uint8Array(6); crypto.getRandomValues(a); for (const b of a) s += b.toString(16).padStart(2, '0');
  } else s = Math.random().toString(16).slice(2, 14).padEnd(12, '0');
  return prefix + '_' + s;
}

export function clone(o) {
  if (o === undefined) return undefined;
  if (typeof structuredClone === 'function') { try { return structuredClone(o); } catch (_) { /* フォールバック */ } }
  return JSON.parse(JSON.stringify(o));
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!deepEqual(a[k], b[k])) return false;
  return true;
}

/** 'components.RigidBody.mass' / 'position.1' のようなパスで値を読む。存在しなければ undefined。 */
export function getPath(obj, path) {
  if (!path) return obj;
  const parts = Array.isArray(path) ? path : String(path).split('.');
  let o = obj;
  for (const p of parts) { if (o === undefined || o === null) return undefined; o = o[p]; }
  return o;
}

/** パスに値を書く。途中のオブジェクトは作る。value === undefined なら削除。 */
export function setPath(obj, path, value) {
  const parts = Array.isArray(path) ? path : String(path).split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (o[p] === undefined || o[p] === null || typeof o[p] !== 'object') o[p] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    o = o[p];
  }
  const last = parts[parts.length - 1];
  if (value === undefined) { if (Array.isArray(o)) o.splice(+last, 1); else delete o[last]; } else o[last] = value;
  return obj;
}

export class Emitter {
  constructor() { this._h = new Map(); }
  on(type, fn) { let a = this._h.get(type); if (!a) this._h.set(type, a = []); a.push(fn); return () => this.off(type, fn); }
  off(type, fn) { const a = this._h.get(type); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } }
  emit(type, payload) {
    const a = this._h.get(type); if (!a) return;
    for (const fn of a.slice()) { try { fn(payload); } catch (e) { console.error('[Studio] イベントハンドラ例外 (' + type + '):', e); } }
  }
}

export function debounce(fn, ms) {
  let t = 0;
  const d = (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  d.flush = (...args) => { clearTimeout(t); fn(...args); };
  d.cancel = () => clearTimeout(t);
  return d;
}

export function rafThrottle(fn) {
  let pending = false, last;
  return (...args) => { last = args; if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; fn(...last); }); };
}

export const fmtNum = (v, d = 3) => (typeof v === 'number' && isFinite(v) ? String(Math.round(v * Math.pow(10, d)) / Math.pow(10, d)) : '—');
export function fmtBytes(n) {
  if (!(n >= 0)) return '—';
  if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'; if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}
export function fmtTime(ts) {
  const d = new Date(ts); const p = n => String(n).padStart(2, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}
export function fmtDate(ts) { const d = new Date(ts); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); }

/* ---- 色: データ上は '#rrggbb' の文字列 ---- */
export function hexToRgb(hex) {
  let h = String(hex || '#ffffff').trim(); if (h[0] === '#') h = h.slice(1);
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16); if (!isFinite(n)) return [1, 1, 1];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
export function rgbToHex(rgb) {
  const c = v => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0');
  return '#' + c(rgb[0]) + c(rgb[1]) + c(rgb[2]);
}

/* ---- ファイル ---- */
export function sanitizeFileName(name) { return String(name || 'untitled').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'untitled'; }
export function download(filename, data, mime = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 2000);
}
export function pickFiles({ accept = '', multiple = false } = {}) {
  return new Promise(resolve => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = multiple; i.style.display = 'none';
    let done = false;
    i.addEventListener('change', () => { done = true; resolve(Array.from(i.files || [])); i.remove(); });
    window.addEventListener('focus', () => setTimeout(() => { if (!done) { resolve([]); i.remove(); } }, 600), { once: true });
    document.body.appendChild(i); i.click();
  });
}
export const readText = file => file.text();
export const readBuffer = file => file.arrayBuffer();

export function extOf(name) { const i = String(name).lastIndexOf('.'); return i < 0 ? '' : String(name).slice(i + 1).toLowerCase(); }
export function baseName(name) { const s = String(name); const i = s.lastIndexOf('.'); return i <= 0 ? s : s.slice(0, i); }

/** 名前の重複を避ける: 'Cube' → 'Cube (1)' */
export function uniqueName(base, exists) {
  if (!exists(base)) return base;
  const m = /^(.*?)(?: \((\d+)\))?$/.exec(base); const stem = m[1];
  for (let i = 1; i < 100000; i++) { const n = stem + ' (' + i + ')'; if (!exists(n)) return n; }
  return base + ' ' + Date.now();
}

export function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
