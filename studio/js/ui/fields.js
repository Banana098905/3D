/*
 * Inspector 用の入力部品。各部品は { el, set(value) } を返す。
 *   set(value): 外部から値を反映（入力中のときは上書きしない）。
 *   onChange(value, live): ユーザー操作の通知。live=true はドラッグ/スライダー操作中（履歴は呼び出し側でまとめる）。
 */
import { h } from './dom.js?v=2026-12-30-bootfix2';
import { icon } from './icons.js?v=2026-12-30-bootfix2';

const fmt = (v, p) => (typeof v === 'number' && isFinite(v) ? String(Math.round(v * Math.pow(10, p)) / Math.pow(10, p)) : '');

export function numberInput({ value = 0, min = -Infinity, max = Infinity, step = 0.1, precision = 3, int = false, onChange = () => {}, scrubTarget = null, suffix = '' } = {}) {
  const input = h('input.num', { type: 'text', inputMode: 'decimal', value: fmt(value, precision), spellcheck: false }); let cur = value;
  const clampv = v => { v = Math.min(max, Math.max(min, v)); return int ? Math.round(v) : v; };
  const commit = (v, live) => { v = clampv(v); cur = v; input.value = fmt(v, precision); onChange(v, live); };
  input.addEventListener('change', () => { const n = parseFloat(input.value.replace(/,/g, '.')); if (isFinite(n)) commit(n, false); else input.value = fmt(cur, precision); });
  input.addEventListener('keydown', e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); commit(cur + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1), false); } if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = fmt(cur, precision); input.blur(); } e.stopPropagation(); });
  input.addEventListener('focus', () => input.select());
  if (scrubTarget) {
    scrubTarget.classList.add('scrub'); scrubTarget.title = 'ドラッグで数値を変更（Shift: 10倍 / Alt: 0.1倍）';
    scrubTarget.addEventListener('pointerdown', e => {
      e.preventDefault(); scrubTarget.setPointerCapture(e.pointerId); const x0 = e.clientX, v0 = cur; let moved = false;
      const mv = ev => { const dx = ev.clientX - x0; if (Math.abs(dx) > 2) moved = true; if (!moved) return; commit(v0 + dx * step * (ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1) * 0.5, true); };
      const up = ev => { scrubTarget.removeEventListener('pointermove', mv); scrubTarget.removeEventListener('pointerup', up); try { scrubTarget.releasePointerCapture(e.pointerId); } catch (_) { /* 解放済み */ } if (moved) commit(cur, false); };
      scrubTarget.addEventListener('pointermove', mv); scrubTarget.addEventListener('pointerup', up);
    });
  }
  const el = suffix ? h('span.inp-wrap', input, h('span.suffix', suffix)) : input;
  return { el, input, set(v) { cur = v; if (document.activeElement !== input) input.value = fmt(v, precision); } };
}

export function vecInput({ value = [0, 0, 0], step = 0.1, precision = 3, labels = ['X', 'Y', 'Z'], onChange = () => {}, min, max } = {}) {
  let cur = value.slice(); const inputs = [];
  const el = h('div.vec');
  labels.forEach((l, i) => {
    const lab = h('span.vlabel.c' + i, l), n = numberInput({ value: cur[i], step, precision, min, max, scrubTarget: lab, onChange: (v, live) => { cur = cur.slice(); cur[i] = v; onChange(cur.slice(), live); } });
    inputs.push(n); el.append(h('div.vcell', lab, n.el));
  });
  return { el, set(v) { cur = v.slice(); inputs.forEach((n, i) => n.set(v[i])); } };
}

export function checkbox({ value = false, onChange = () => {} } = {}) {
  const el = h('input', { type: 'checkbox', checked: !!value }); el.addEventListener('change', () => onChange(el.checked, false));
  return { el, set(v) { el.checked = !!v; } };
}

export function textInput({ value = '', onChange = () => {}, placeholder = '', multiline = false } = {}) {
  const el = h(multiline ? 'textarea' : 'input', { type: 'text', value, placeholder, spellcheck: false }); if (multiline) el.value = value;
  el.addEventListener('change', () => onChange(el.value, false)); el.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && !multiline) el.blur(); });
  return { el, set(v) { if (document.activeElement !== el) el.value = v === undefined || v === null ? '' : v; } };
}

export function selectInput({ value, options = [], onChange = () => {} } = {}) {
  const el = h('select'); const fill = opts => { el.innerHTML = ''; for (const o of opts) { const [v, l, dis] = Array.isArray(o) ? o : [o, o]; el.appendChild(h('option', { value: String(v), disabled: !!dis }, l)); } };
  fill(options); const sync = v => { el.value = String(v); };
  sync(value); el.addEventListener('change', () => { const o = options.find(x => String(Array.isArray(x) ? x[0] : x) === el.value); onChange(o === undefined ? el.value : (Array.isArray(o) ? o[0] : o), false); });
  return { el, set: sync, setOptions(opts, v) { options = opts; fill(opts); sync(v); } };
}

export function colorInput({ value = '#ffffff', onChange = () => {} } = {}) {
  const c = h('input', { type: 'color', value: toHex(value) }), t = h('input.hex', { type: 'text', value: toHex(value), spellcheck: false, maxLength: 7 });
  c.addEventListener('input', () => { t.value = c.value; onChange(c.value, true); }); c.addEventListener('change', () => onChange(c.value, false));
  t.addEventListener('change', () => { const v = t.value.startsWith('#') ? t.value : '#' + t.value; if (/^#[0-9a-fA-F]{6}$/.test(v)) { c.value = v.toLowerCase(); onChange(v.toLowerCase(), false); } else t.value = c.value; });
  t.addEventListener('keydown', e => e.stopPropagation());
  return { el: h('div.color', c, t), set(v) { v = toHex(v); c.value = v; if (document.activeElement !== t) t.value = v; } };
}
function toHex(v) { return /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : '#ffffff'; }

export function sliderInput({ value = 0, min = 0, max = 1, step = 0.01, onChange = () => {}, precision = 2, numMin = min, numMax = max } = {}) {
  const r = h('input', { type: 'range', min, max, step, value }), n = numberInput({ value, min: numMin, max: numMax, step, precision, onChange: (v, live) => { r.value = v; onChange(v, live); } });
  r.addEventListener('input', () => { n.set(+r.value); onChange(+r.value, true); }); r.addEventListener('change', () => onChange(+r.value, false));
  return { el: h('div.slider', r, n.el), set(v) { r.value = v; n.set(v); } };
}

/** アセット/エンティティ参照の選択（ドロップダウン + ドラッグ＆ドロップ受け入れ）。 */
export function refInput({ value = null, options = () => [], onChange = () => {}, noneLabel = '(なし)', dropType = null, dropAssetTypes = null } = {}) {
  const sel = h('select'); let cur = value;
  const fill = () => { sel.innerHTML = ''; sel.appendChild(h('option', { value: '' }, noneLabel)); for (const [v, l] of options()) sel.appendChild(h('option', { value: v }, l)); sel.value = cur || ''; if (cur && sel.value !== cur) { const o = h('option', { value: cur }, '見つかりません (' + cur + ')'); sel.appendChild(o); sel.value = cur; } };
  fill(); sel.addEventListener('focus', fill); sel.addEventListener('change', () => { cur = sel.value || null; onChange(cur, false); });
  const el = h('div.ref', sel);
  if (dropAssetTypes) {
    el.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('application/x-studio-asset')) { e.preventDefault(); el.classList.add('drop'); } });
    el.addEventListener('dragleave', () => el.classList.remove('drop'));
    el.addEventListener('drop', e => { e.preventDefault(); el.classList.remove('drop'); const id = e.dataTransfer.getData('application/x-studio-asset'); const ok = options().some(o => o[0] === id); if (ok) { cur = id; fill(); onChange(id, false); } });
  }
  void dropType;
  return { el, set(v) { cur = v || null; fill(); } };
}

/** ラベル付き行。 */
export function row(label, control, { tip = '', cls = '' } = {}) {
  const lab = h('label.flabel', { title: tip }, label); return { el: h('div.field' + (cls ? '.' + cls : ''), lab, h('div.fctl', control.el || control)), label: lab };
}
export function section(title, body, { collapsed = false, actions = null, key = '' } = {}) {
  const head = h('div.sec-head', h('span.sec-arrow', icon(collapsed ? 'chevron-right' : 'chevron-down')), h('span.sec-title', title), h('span.sec-actions', actions)), content = h('div.sec-body', body); if (collapsed) content.style.display = 'none';
  const el = h('div.section', { dataset: { key } }, head, content);
  head.addEventListener('click', e => { if (e.target.closest('.sec-actions')) return; const c = content.style.display === 'none'; content.style.display = c ? '' : 'none'; head.firstChild.replaceChildren(icon(c ? 'chevron-down' : 'chevron-right')); });
  return el;
}
