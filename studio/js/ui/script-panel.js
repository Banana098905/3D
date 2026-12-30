/*
 * Script パネル: スクリプトアセットを複数タブで編集する。編集内容は即座にアセットへ反映され（Play で使われる）、
 * Ctrl+S でプロジェクトをブラウザ内保存する。構文エラーは入力のたびに「コンパイルのみ」（実行はしない）でチェックして表示する。
 *
 * 補助（core/script-assist.js）:
 * - 補完: game. / self. / this.props. の直後と Ctrl+Space。↑↓ で選び Enter / Tab で入れる、Esc で閉じる。
 * - 例: ツールバーの「例・部品」からスニペットをカーソル位置へ入れる。
 * - エラー/警告: 構文エラーに加え、知らない game./self. 名前や呼ばれない onXxx を行番号つきで表示。
 * - デバッグ: 構文・静的チェックと、使い捨て Worker での props 評価（probeScript）をまとめて表示。
 */
import { h, showMenu, dialog } from './dom.js?v=2026-12-30-bootfix1';
import { CodeEditor } from './code-editor.js?v=2026-12-30-bootfix1';
import { debounce } from '../core/util.js?v=2026-12-30-bootfix1';
import { icon } from './icons.js?v=2026-12-30-bootfix1';
import { checkScriptSyntax, lintScript, completionsAt, SCRIPT_SNIPPETS, SCRIPT_LIFECYCLE } from '../core/script-assist.js?v=2026-12-30-bootfix1';
import { probeScript } from '../runtime/script-host.js?v=2026-12-30-bootfix1';

/** 既存の公開 API（構文チェックのみ）。詳細は script-assist.js。 */
export function checkSyntax(src) {
  const r = checkScriptSyntax(src);
  return r ? { message: r.message, line: r.line || null, hint: r.hint || '' } : null;
}

export class ScriptPanel {
  constructor(studio, el) {
    this.studio = studio; this.el = el; this.tabs = new Map(); this.active = null;
    this._comp = null; // { id, items, index, replaceFrom }
    this.tabBar = h('div.stabs'); this.host = h('div.shost', { style: { position: 'relative' } });
    this.empty = h('div.empty', h('div.empty-ico', icon('script')), h('div', 'スクリプトを開いていません。'), h('div.small', 'Project パネルでスクリプトをダブルクリックするか、Inspector の Scripts から「新規スクリプト」を作成してください。'));
    this.status = h('div.small', { style: { padding: '3px 8px', display: 'none', whiteSpace: 'pre-wrap' } });
    this.compBox = h('div', { style: { position: 'absolute', zIndex: '30', display: 'none', maxHeight: 'min(320px, 60dvh)', overflow: 'auto', minWidth: 'min(300px, calc(100% - 16px))', maxWidth: 'calc(100% - 16px)', background: 'var(--panel, #1e2430)', border: '1px solid var(--border, #444)', borderRadius: '6px', boxShadow: '0 6px 24px rgba(0,0,0,.35)', WebkitOverflowScrolling: 'touch' } });
    this.toolbar = h('div.panel-toolbar',
      h('button', { onclick: () => this.save(), title: 'Ctrl+S' }, icon('save'), ' 保存'),
      h('button', { onclick: () => studio.runAction('play'), title: 'Play で実行して確認' }, icon('play'), ' 実行'),
      h('button', { onclick: ev => this.snippetMenu(ev.currentTarget), title: '例・部品をカーソル位置へ入れる' }, '例・部品'),
      h('button', { onclick: () => this.showCompletions(true), title: '補完候補 (Ctrl+Space)' }, '補完'),
      h('button', { onclick: () => this.debugActive(), title: '構文・静的チェックと props の評価' }, 'デバッグ'),
      h('span.tspacer'), h('span.dim', 'Ctrl+Space 補完 / Ctrl+F 検索 / Ctrl+H 置換 / Ctrl+/ コメント'));
    el.append(this.toolbar, this.tabBar, this.status, this.host, this.empty);
    this.host.appendChild(this.compBox);
    studio.on('openScript', d => this.open(d.id, d.line, d.col)); studio.on('assets', () => this.sync()); studio.on('project', () => this.sync());
    this.render();
  }
  open(id, line, col) {
    const a = this.studio.assets.get(id); if (!a || a.type !== 'script') return;
    if (!this.tabs.has(id)) {
      const ed = new CodeEditor({ value: a.text || '', onChange: v => this._changed(id, v), onSave: () => this.save() });
      this.tabs.set(id, { id, ed, dirty: false, issues: [], check: debounce(() => this._check(id), 350) });
      this._attachAssist(id, ed);
      this._check(id);
    }
    this.active = id; this.studio.emit('showPanel', 'script'); this.render();
    const t = this.tabs.get(id); if (line) setTimeout(() => t.ed.goto(line, col || 1), 30); else setTimeout(() => t.ed.focus(), 30);
  }
  _changed(id, v) { const t = this.tabs.get(id); this.studio.assets.setScript(id, v); this.studio.markDirty(); t.dirty = true; t.check(); this.renderTabs(); }
  _check(id) {
    const t = this.tabs.get(id); if (!t) return;
    t.issues = lintScript(t.ed.value);
    const err = t.issues.find(i => i.level === 'error');
    t.ed.setError(err ? err.message + (err.hint ? ' — ' + err.hint : '') : '', err && err.line);
    this._renderStatus(); this.renderTabs();
  }
  _renderStatus() {
    const t = this.active && this.tabs.get(this.active);
    const issues = t ? t.issues || [] : [];
    if (!issues.length) { this.status.style.display = 'none'; this.status.textContent = ''; return; }
    this.status.style.display = '';
    const shown = issues.slice(0, 4).map(i => (i.level === 'error' ? 'エラー' : '警告') + (i.line ? ' ' + i.line + '行目' : '') + ': ' + i.message + (i.hint ? '（' + i.hint + '）' : ''));
    if (issues.length > 4) shown.push('…ほか ' + (issues.length - 4) + ' 件（デバッグで全部表示）');
    this.status.textContent = shown.join('\n');
    this.status.style.color = issues.some(i => i.level === 'error') ? 'var(--danger, #e5534b)' : 'var(--warn, #d8a13a)';
  }
  async save() { const ok = await this.studio.saveProject(); if (ok) { for (const t of this.tabs.values()) t.dirty = false; this.renderTabs(); } }
  sync() {
    let changed = false; for (const id of Array.from(this.tabs.keys())) { if (!this.studio.assets.get(id)) { this.tabs.delete(id); if (this.active === id) this.active = null; changed = true; } }
    if (changed || this.tabs.size) this.render();
  }
  async close(id) {
    const t = this.tabs.get(id); if (!t) return; this.tabs.delete(id); if (this.active === id) this.active = this.tabs.size ? Array.from(this.tabs.keys()).pop() : null; this.render();
  }

  /* ---------------- 補完・スニペット ---------------- */
  _attachAssist(id, ed) {
    const ta = ed.ta;
    // host の capture で受ける（CodeEditor 側の keydown より先に補完の Enter/Tab/Esc を処理するため）
    this.host.addEventListener('keydown', e => {
      if (this.active !== id || e.target !== ta) return;
      if ((e.ctrlKey || e.metaKey) && e.code === 'Space') { e.preventDefault(); e.stopPropagation(); this.showCompletions(true); return; }
      if (!this._comp) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation();
        const n = this._comp.items.length;
        this._comp.index = (this._comp.index + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
        this._paintCompletions();
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault(); e.stopPropagation(); this._acceptCompletion();
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation(); this._hideCompletions();
      }
    }, true);
    ta.addEventListener('input', () => {
      if (this.active !== id || this._suppressComp) return;
      const before = ta.value.slice(0, ta.selectionStart);
      if (/(?:game(?:\.(?:input|physics|audio|math|foundation|effect|anim))?|self|other|this\.props|(?:self|other)\.(?:emitter|beam|clip|state))\.[\w$]*$/.test(before)) this.showCompletions(false);
      else this._hideCompletions();
    });
    ta.addEventListener('blur', () => setTimeout(() => this._hideCompletions(), 150));
  }
  showCompletions(force) {
    const t = this.active && this.tabs.get(this.active); if (!t) return;
    const ta = t.ed.ta, r = completionsAt(ta.value, ta.selectionStart);
    if (!r.items.length) { this._hideCompletions(); if (force) this.studio.log.info('ここで出せる補完候補がありません。game. / self. の直後で試してください。', 'script'); return; }
    this._comp = { id: t.id, items: r.items, index: 0, replaceFrom: r.replaceFrom, context: r.context };
    this._paintCompletions();
  }
  _paintCompletions() {
    const c = this._comp; if (!c) return;
    this.compBox.innerHTML = ''; this.compBox.style.display = '';
    // カーソルの近くに出す（下に入らなければ上へ、左右は host 内に収める）
    const t = this.active && this.tabs.get(this.active);
    const hostRect = this.host.getBoundingClientRect();
    let left = 12, top = 8;
    if (t && t.ed.caretPosition) {
      const caret = t.ed.caretPosition();
      left = Math.max(8, Math.min(caret.x - hostRect.left, Math.max(8, hostRect.width - 308)));
      const below = caret.y - hostRect.top + caret.lineHeight + 4;
      const boxH = Math.min(320, 44 * c.items.length + 8);
      top = below + boxH <= hostRect.height ? below : Math.max(8, caret.y - hostRect.top - boxH - 4);
    }
    this.compBox.style.left = left + 'px'; this.compBox.style.top = top + 'px';
    c.items.forEach((it, i) => {
      const row = h('div', {
        style: { padding: '10px 10px', minHeight: '44px', boxSizing: 'border-box', display: 'flex', alignItems: 'center', flexWrap: 'wrap', cursor: 'pointer', background: i === c.index ? 'var(--accent-soft, rgba(90,140,255,.25))' : 'transparent' },
        title: it.detail || '',
        onmousedown: e => { e.preventDefault(); c.index = i; this._acceptCompletion(); },
      }, h('span', it.name), it.detail ? h('span.small.dim', '  ' + it.detail) : null);
      this.compBox.appendChild(row);
    });
  }
  _hideCompletions() { this._comp = null; if (this.compBox) this.compBox.style.display = 'none'; }
  _insertAtCursor(text, replaceFrom = null) {
    const t = this.active && this.tabs.get(this.active); if (!t) return;
    const ta = t.ed.ta, end = ta.selectionStart, start = replaceFrom === null ? end : replaceFrom;
    ta.focus(); ta.setSelectionRange(start, end);
    this._suppressComp = true;
    try {
      if (!document.execCommand || !document.execCommand('insertText', false, text)) {
        ta.setRangeText(text, start, end, 'end'); ta.dispatchEvent(new Event('input'));
      }
    } finally { setTimeout(() => { this._suppressComp = false; }, 0); }
  }
  _acceptCompletion() {
    const c = this._comp; if (!c) return;
    const it = c.items[c.index]; this._hideCompletions();
    if (it) this._insertAtCursor(it.insert || it.name, c.replaceFrom);
  }
  snippetMenu(anchor) {
    const t = this.active && this.tabs.get(this.active);
    if (!t) { this.studio.log.info('先にスクリプトを開いてください。', 'script'); return; }
    showMenu([
      ...SCRIPT_SNIPPETS.map(s => ({ label: s.name + ' — ' + s.detail, run: () => { this._insertAtCursor(s.text); t.ed.focus(); } })),
      { separator: true },
      { label: 'ハンドラを追加', items: SCRIPT_LIFECYCLE.map(hook => ({ label: hook.detail, run: () => { this._insertAtCursor(hook.insert); t.ed.focus(); } })) },
    ], anchor);
  }

  /* ---------------- デバッグ ---------------- */
  async debugActive() {
    const t = this.active && this.tabs.get(this.active);
    if (!t) { this.studio.log.info('先にスクリプトを開いてください。', 'script'); return; }
    const a = this.studio.assets.get(t.id), src = t.ed.value;
    const issues = lintScript(src);
    const lines = [];
    lines.push(issues.length ? issues.map(i => (i.level === 'error' ? '[エラー]' : '[警告]') + (i.line ? ' ' + i.line + '行目' : '') + ' ' + i.message + (i.hint ? '\n  ヒント: ' + i.hint : '')).join('\n') : '構文・静的チェック: 問題なし');
    if (!issues.some(i => i.level === 'error')) {
      const allScripts = Object.values(this.studio.assets.assets || {}).filter(x => x.type === 'script' && x.id !== t.id).map(x => ({ id: x.id, name: x.name, source: x.text }));
      const probe = await probeScript(a ? a.name : 'script.js', src, 1500, allScripts);
      if (probe.error) lines.push('\nprops 評価（使い捨て Worker）: エラー — ' + probe.error);
      else lines.push('\nprops 評価（使い捨て Worker）: ' + JSON.stringify(probe.props || {}, null, 1));
      lines.push('\n実行時の動きは「実行」(Play) で確認してください。エラーは Console にスクリプト名と行番号つきで出ます。');
    }
    dialog({ title: 'デバッグ: ' + (a ? a.name : ''), body: h('div', { style: { whiteSpace: 'pre-wrap' } }, lines.join('\n')), buttons: [{ label: '閉じる', primary: true, value: true }], width: 560 });
  }

  renderTabs() {
    this.tabBar.innerHTML = '';
    for (const t of this.tabs.values()) {
      const a = this.studio.assets.get(t.id); if (!a) continue; const err = t.ed._msg;
      const warn = !err && (t.issues || []).length;
      const tab = h('div.stab' + (t.id === this.active ? '.sel' : '') + (err ? '.err' : ''), { onclick: () => { this.active = t.id; this.render(); }, title: warn ? '警告 ' + t.issues.length + ' 件' : '' }, err || warn ? icon('warn') : null, h('span', a.name + (t.dirty ? ' ●' : '')), h('button.icon', { title: '閉じる', onclick: e => { e.stopPropagation(); this.close(t.id); } }, icon('x')));
      this.tabBar.appendChild(tab);
    }
  }
  render() {
    this.renderTabs(); this._hideCompletions();
    // エディター要素は作り直さず付け替える（補完ボックスは host に残す）
    for (const child of Array.from(this.host.children)) if (child !== this.compBox) child.remove();
    const t = this.active && this.tabs.get(this.active);
    this.empty.style.display = t ? 'none' : ''; this.tabBar.style.display = t ? '' : 'none'; this.host.style.display = t ? '' : 'none';
    if (t) { const a = this.studio.assets.get(t.id); if (a && a.text !== t.ed.value) t.ed.setValue(a.text); this.host.appendChild(t.ed.el); }
    this._renderStatus();
  }
}
