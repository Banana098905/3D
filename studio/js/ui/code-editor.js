/*
 * CodeEditor: 依存ライブラリなしの軽量コードエディター（textarea + ハイライト層）。
 *   シンタックスハイライト(JS)、行番号、自動インデント、Tab/Shift+Tab、括弧・引用符の自動補完、Ctrl+/ コメント切替、
 *   検索/置換 (Ctrl+F / Ctrl+H, F3 / Shift+F3)、エラー行マーカー、Ctrl+S 保存。
 * 制限: 補完候補・複数カーソル・折りたたみ・minimap は無し。非常に大きいファイル（数万行）では入力が重くなる。
 */
import { h } from './dom.js?v=2026-12-30-bootfix1';
import { icon } from './icons.js?v=2026-12-30-bootfix1';

const KEYWORDS = new Set('break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new of return super switch this throw try typeof var void while with yield async await static get set null true false undefined'.split(' '));
const BUILTIN = new Set(['game', 'self', 'console', 'Math', 'JSON', 'Array', 'Object', 'Number', 'String', 'Date', 'Map', 'Set', 'Promise', 'Float32Array']);
const RE = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\[\s\S]|[^`\\])*`?)|(\b\d[\w.]*\b)|(\b[A-Za-z_$][\w$]*\b)|([\s\S])/g;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function highlight(src) {
  let out = '', m; RE.lastIndex = 0;
  while ((m = RE.exec(src))) {
    if (m[1] !== undefined) out += '<span class="tk-c">' + esc(m[1]) + '</span>';
    else if (m[2] !== undefined) out += '<span class="tk-s">' + esc(m[2]) + '</span>';
    else if (m[3] !== undefined) out += '<span class="tk-n">' + esc(m[3]) + '</span>';
    else if (m[4] !== undefined) out += KEYWORDS.has(m[4]) ? '<span class="tk-k">' + m[4] + '</span>' : BUILTIN.has(m[4]) ? '<span class="tk-b">' + m[4] + '</span>' : m[4];
    else out += esc(m[5]);
  }
  return out;
}

const PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };

export class CodeEditor {
  constructor({ value = '', onChange = () => {}, onSave = () => {}, readOnly = false } = {}) {
    this.onChange = onChange; this.onSave = onSave; this.markers = new Map(); this.findState = { q: '', cs: false, idx: -1 };
    this.ta = h('textarea.ce-ta', { spellcheck: false, wrap: 'off', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', inputmode: 'text', enterkeyhint: 'enter', readOnly }); this.ta.value = value;
    this.pre = h('pre.ce-hl'); this.hlWrap = h('div.ce-hlwrap', this.pre); this.gutter = h('div.ce-gutter'); this.gutterInner = h('div.ce-gutter-inner'); this.gutter.appendChild(this.gutterInner);
    this.status = h('div.ce-status'); this.bar = this._findBar();
    this.body = h('div.ce-body', this.gutter, h('div.ce-main', this.hlWrap, this.ta));
    this.el = h('div.code-editor', this.bar, this.body, this.status);
    this.ta.addEventListener('input', () => { this._update(); this.onChange(this.ta.value); });
    this.ta.addEventListener('scroll', () => this._sync());
    this.ta.addEventListener('keydown', e => this._key(e)); this.ta.addEventListener('keyup', () => this._pos()); this.ta.addEventListener('click', () => this._pos());
    this._update();
  }
  get value() { return this.ta.value; }
  setValue(v) { if (v === this.ta.value) return; this.ta.value = v; this._update(); }
  focus() { this.ta.focus(); }
  /** カーソルの画面上の位置（補完ポップアップをカーソルの近くに出すため）。 */
  caretPosition() {
    const ta = this.ta, pos = ta.selectionStart;
    const cs = getComputedStyle(ta);
    const lh = parseFloat(cs.lineHeight) || 18;
    const before = ta.value.slice(0, pos);
    const line = before.split('\n').length - 1;
    const colText = before.slice(before.lastIndexOf('\n') + 1);
    // 等幅フォント前提で文字幅を測る（測れない時は fontSize の 0.6 倍で近似）
    let charW = (parseFloat(cs.fontSize) || 13) * 0.6;
    try {
      const cv = this._measure || (this._measure = document.createElement('canvas'));
      const ctx = cv.getContext('2d'); ctx.font = cs.font;
      const w = ctx.measureText('MMMMMMMMMM').width / 10;
      if (w > 0) charW = w;
    } catch (_) { /* 近似のまま */ }
    const padL = parseFloat(cs.paddingLeft) || 0, padT = parseFloat(cs.paddingTop) || 0;
    const rect = ta.getBoundingClientRect();
    return {
      x: rect.left + padL + colText.length * charW - ta.scrollLeft,
      y: rect.top + padT + line * lh - ta.scrollTop,
      lineHeight: lh,
    };
  }

  _update() {
    this.pre.innerHTML = highlight(this.ta.value) + '\n'; const n = this.ta.value.split('\n').length;
    if (this._lines !== n) { this._lines = n; let s = ''; for (let i = 1; i <= n; i++) s += '<div class="ln" data-l="' + i + '">' + i + '</div>'; this.gutterInner.innerHTML = s; }
    this._paintMarkers(); this._sync(); this._pos();
  }
  _sync() { this.pre.style.transform = 'translate(' + -this.ta.scrollLeft + 'px,' + -this.ta.scrollTop + 'px)'; this.gutterInner.style.transform = 'translateY(' + -this.ta.scrollTop + 'px)'; }
  _pos() { const v = this.ta.value, p = this.ta.selectionStart, before = v.slice(0, p), line = before.split('\n').length, col = p - before.lastIndexOf('\n'); this._cursor = 'Ln ' + line + ', Col ' + col; this._renderStatus(); }
  _renderStatus() { this.status.textContent = (this._msg ? this._msg + '   |   ' : '') + (this._cursor || ''); this.status.classList.toggle('err', !!this._msg); }
  /** エラー表示: line は 1 始まり（null 可）。msg が空ならクリア。 */
  setError(msg, line = null) { this._msg = msg || ''; this.markers.clear(); if (msg && line) this.markers.set(line, msg); this._paintMarkers(); this._renderStatus(); }
  _paintMarkers() { for (const el of this.gutterInner.querySelectorAll('.ln.err')) { el.classList.remove('err'); el.title = ''; } for (const [l, m] of this.markers) { const el = this.gutterInner.querySelector('[data-l="' + l + '"]'); if (el) { el.classList.add('err'); el.title = m; } } }
  goto(line, col = 1) {
    const lines = this.ta.value.split('\n'); line = Math.max(1, Math.min(lines.length, line)); let pos = 0; for (let i = 0; i < line - 1; i++) pos += lines[i].length + 1;
    pos += Math.min(col - 1, lines[line - 1].length); this.ta.focus(); this.ta.setSelectionRange(pos, pos + (col === 1 ? lines[line - 1].length : 0));
    const lh = parseFloat(getComputedStyle(this.ta).lineHeight) || 18; this.ta.scrollTop = Math.max(0, (line - 4) * lh); this._sync(); this._pos();
  }

  _edit(start, end, text, selStart, selEnd) {
    this.ta.focus(); this.ta.setSelectionRange(start, end);
    if (!document.execCommand || !document.execCommand('insertText', false, text)) { this.ta.setRangeText(text, start, end, 'end'); this.ta.dispatchEvent(new Event('input')); }
    if (selStart !== undefined) this.ta.setSelectionRange(selStart, selEnd === undefined ? selStart : selEnd);
  }
  _key(e) {
    const ta = this.ta, v = ta.value, s = ta.selectionStart, en = ta.selectionEnd, mod = e.ctrlKey || e.metaKey;
    e.stopPropagation();
    if (mod && e.key === 's') { e.preventDefault(); this.onSave(); return; }
    if (mod && e.key === 'f') { e.preventDefault(); this.showFind(false); return; }
    if (mod && e.key === 'h') { e.preventDefault(); this.showFind(true); return; }
    if (e.key === 'F3') { e.preventDefault(); this.findNext(e.shiftKey ? -1 : 1); return; }
    if (e.key === 'Escape' && this.bar.style.display !== 'none') { this.bar.style.display = 'none'; ta.focus(); return; }
    if (mod && e.key === '/') { e.preventDefault(); this._toggleComment(); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (s !== en && v.slice(s, en).includes('\n') || e.shiftKey) {
        const ls = v.lastIndexOf('\n', s - 1) + 1, block = v.slice(ls, en), lines = block.split('\n');
        const out = lines.map(l => (e.shiftKey ? l.replace(/^( {1,2}|\t)/, '') : '  ' + l)).join('\n'); this._edit(ls, en, out, ls, ls + out.length);
      } else this._edit(s, en, '  ');
      return;
    }
    if (e.key === 'Enter' && !mod) {
      e.preventDefault(); const ls = v.lastIndexOf('\n', s - 1) + 1, indent = /^[ \t]*/.exec(v.slice(ls, s))[0], before = v[s - 1], after = v[en];
      if (before === '{' && after === '}') this._edit(s, en, '\n' + indent + '  \n' + indent, s + 1 + indent.length + 2);
      else this._edit(s, en, '\n' + indent + (/[{(\[]\s*$/.test(v.slice(ls, s)) ? '  ' : ''));
      return;
    }
    if (!mod && !e.altKey && PAIRS[e.key]) {
      const close = PAIRS[e.key];
      if (s !== en) { e.preventDefault(); this._edit(s, en, e.key + v.slice(s, en) + close, s + 1, en + 1); return; }
      if ((e.key === '"' || e.key === "'" || e.key === '`') && (/\w/.test(v[s - 1] || '') || v[s] === e.key)) { if (v[s] === e.key) { e.preventDefault(); ta.setSelectionRange(s + 1, s + 1); } return; }
      e.preventDefault(); this._edit(s, en, e.key + close, s + 1); return;
    }
    if ((e.key === ')' || e.key === ']' || e.key === '}') && v[s] === e.key && s === en) { e.preventDefault(); ta.setSelectionRange(s + 1, s + 1); return; }
    if (e.key === 'Backspace' && s === en && PAIRS[v[s - 1]] === v[s] && s > 0) { e.preventDefault(); this._edit(s - 1, s + 1, '', s - 1); }
  }
  _toggleComment() {
    const ta = this.ta, v = ta.value, s = ta.selectionStart, en = ta.selectionEnd, ls = v.lastIndexOf('\n', s - 1) + 1, le = v.indexOf('\n', en) < 0 ? v.length : v.indexOf('\n', en), lines = v.slice(ls, le).split('\n');
    const all = lines.every(l => /^\s*\/\//.test(l) || !l.trim()), out = lines.map(l => (all ? l.replace(/^(\s*)\/\/ ?/, '$1') : l.replace(/^(\s*)/, '$1// '))).join('\n'); this._edit(ls, le, out, ls, ls + out.length);
  }

  /* ---------------- 検索・置換 ---------------- */
  _findBar() {
    const q = h('input', { placeholder: '検索', spellcheck: false }), r = h('input', { placeholder: '置換', spellcheck: false }), cs = h('label.chk', h('input', { type: 'checkbox' }), 'Aa'), cnt = h('span.dim', '');
    this.q = q; this.r = r; this.cs = cs.firstChild; this.cnt = cnt; this.rrow = h('span.rrow', r, h('button', { onclick: () => this.replaceOne() }, '置換'), h('button', { onclick: () => this.replaceAll() }, 'すべて置換'));
    for (const i of [q, r]) i.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); if (i === q) this.findNext(e.shiftKey ? -1 : 1); else this.replaceOne(); } if (e.key === 'Escape') { this.bar.style.display = 'none'; this.ta.focus(); } });
    q.addEventListener('input', () => { this.findState.idx = -1; this.findNext(1, true); });
    const bar = h('div.ce-find', { style: { display: 'none' } }, q, h('button', { title: '前へ (Shift+F3)', onclick: () => this.findNext(-1) }, icon('arrow-up')), h('button', { title: '次へ (F3)', onclick: () => this.findNext(1) }, icon('arrow-down')), cs, cnt, this.rrow, h('button.icon', { title: '閉じる', onclick: () => { bar.style.display = 'none'; this.ta.focus(); } }, icon('x')));
    return bar;
  }
  showFind(replace) { this.bar.style.display = ''; this.rrow.style.display = replace ? '' : 'none'; const sel = this.ta.value.slice(this.ta.selectionStart, this.ta.selectionEnd); if (sel && !sel.includes('\n')) this.q.value = sel; this.q.focus(); this.q.select(); this._count(); }
  _matches() { const q = this.q.value; if (!q) return []; const v = this.cs.checked ? this.ta.value : this.ta.value.toLowerCase(), n = this.cs.checked ? q : q.toLowerCase(), out = []; let i = 0; while ((i = v.indexOf(n, i)) >= 0) { out.push(i); i += n.length || 1; } return out; }
  _count() { const m = this._matches(); this.cnt.textContent = this.q.value ? m.length + ' 件' : ''; return m; }
  findNext(dir = 1, keepFocus = false) {
    const m = this._count(); if (!m.length) return; const ta = this.ta, len = this.q.value.length; const from = dir > 0 ? ta.selectionEnd - (keepFocus ? len : 0) : ta.selectionStart - 1;
    let pos = dir > 0 ? m.find(x => x >= Math.max(0, from)) : [...m].reverse().find(x => x <= from); if (pos === undefined) pos = dir > 0 ? m[0] : m[m.length - 1];
    const before = ta.value.slice(0, pos), line = before.split('\n').length; ta.setSelectionRange(pos, pos + len); const lh = parseFloat(getComputedStyle(ta).lineHeight) || 18;
    if ((line - 1) * lh < ta.scrollTop || line * lh > ta.scrollTop + ta.clientHeight) ta.scrollTop = Math.max(0, (line - 4) * lh); this._sync(); if (!keepFocus) ta.focus();
  }
  replaceOne() { const ta = this.ta, sel = ta.value.slice(ta.selectionStart, ta.selectionEnd), q = this.q.value; if (q && (this.cs.checked ? sel === q : sel.toLowerCase() === q.toLowerCase())) this._edit(ta.selectionStart, ta.selectionEnd, this.r.value); this.findNext(1); }
  replaceAll() {
    const m = this._matches(); if (!m.length) return; const q = this.q.value.length, v = this.ta.value; let out = '', last = 0; for (const p of m) { out += v.slice(last, p) + this.r.value; last = p + q; } out += v.slice(last);
    this._edit(0, v.length, out); this._count();
  }
}
