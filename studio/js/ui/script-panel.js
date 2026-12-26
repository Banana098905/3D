/*
 * Script パネル: スクリプトアセットを複数タブで編集する。編集内容は即座にアセットへ反映され（Play で使われる）、
 * Ctrl+S でプロジェクトをブラウザ内保存する。構文エラーは入力のたびに「コンパイルのみ」（実行はしない）でチェックして表示する。
 */
import { h, confirmDialog } from './dom.js';
import { CodeEditor } from './code-editor.js';
import { debounce } from '../core/util.js';
import { icon } from './icons.js';

export function checkSyntax(src) {
  const s = String(src).replace(/(^|\n)\s*export\s+default\b/, '$1module.exports =');
  if (/(^|\n)\s*(import|export)\s/.test(s)) return { message: 'import / export 文は使えません（export default { ... } のみ）。' };
  try { new Function('module', 'exports', 'game', 'console', s); return null; } // 実行せず、構文解析（コンパイル）だけ行う
  catch (e) { return { message: e.name + ': ' + e.message, line: e.lineNumber ? Math.max(1, e.lineNumber - 2) : null }; }
}

export class ScriptPanel {
  constructor(studio, el) {
    this.studio = studio; this.el = el; this.tabs = new Map(); this.active = null;
    this.tabBar = h('div.stabs'); this.host = h('div.shost');
    this.empty = h('div.empty', h('div.empty-ico', icon('script')), h('div', 'スクリプトを開いていません。'), h('div.small', 'Project パネルでスクリプトをダブルクリックするか、Inspector の Scripts から「新規スクリプト」を作成してください。'));
    this.toolbar = h('div.panel-toolbar', h('button', { onclick: () => this.save(), title: 'Ctrl+S' }, icon('save'), ' 保存'), h('button', { onclick: () => studio.runAction('play'), title: 'Play で実行して確認' }, icon('play'), ' 実行'), h('span.tspacer'), h('span.dim', 'Ctrl+F 検索 / Ctrl+H 置換 / Ctrl+/ コメント'));
    el.append(this.toolbar, this.tabBar, this.host, this.empty);
    studio.on('openScript', d => this.open(d.id, d.line, d.col)); studio.on('assets', () => this.sync()); studio.on('project', () => this.sync());
    this.render();
  }
  open(id, line, col) {
    const a = this.studio.assets.get(id); if (!a || a.type !== 'script') return;
    if (!this.tabs.has(id)) {
      const ed = new CodeEditor({ value: a.text || '', onChange: v => this._changed(id, v), onSave: () => this.save() });
      this.tabs.set(id, { id, ed, dirty: false, check: debounce(() => this._check(id), 350) }); this._check(id);
    }
    this.active = id; this.studio.emit('showPanel', 'script'); this.render();
    const t = this.tabs.get(id); if (line) setTimeout(() => t.ed.goto(line, col || 1), 30); else setTimeout(() => t.ed.focus(), 30);
  }
  _changed(id, v) { const t = this.tabs.get(id); this.studio.assets.setScript(id, v); this.studio.markDirty(); t.dirty = true; t.check(); this.renderTabs(); }
  _check(id) { const t = this.tabs.get(id); if (!t) return; const r = checkSyntax(t.ed.value); t.ed.setError(r ? r.message : '', r && r.line); this.renderTabs(); }
  async save() { const ok = await this.studio.saveProject(); if (ok) { for (const t of this.tabs.values()) t.dirty = false; this.renderTabs(); } }
  sync() {
    let changed = false; for (const id of Array.from(this.tabs.keys())) { if (!this.studio.assets.get(id)) { this.tabs.delete(id); if (this.active === id) this.active = null; changed = true; } }
    if (changed || this.tabs.size) this.render();
  }
  async close(id) {
    const t = this.tabs.get(id); if (!t) return; this.tabs.delete(id); if (this.active === id) this.active = this.tabs.size ? Array.from(this.tabs.keys()).pop() : null; this.render();
  }
  renderTabs() {
    this.tabBar.innerHTML = '';
    for (const t of this.tabs.values()) {
      const a = this.studio.assets.get(t.id); if (!a) continue; const err = t.ed._msg;
      const tab = h('div.stab' + (t.id === this.active ? '.sel' : '') + (err ? '.err' : ''), { onclick: () => { this.active = t.id; this.render(); } }, err ? icon('warn') : null, h('span', a.name + (t.dirty ? ' ●' : '')), h('button.icon', { title: '閉じる', onclick: e => { e.stopPropagation(); this.close(t.id); } }, icon('x')));
      this.tabBar.appendChild(tab);
    }
  }
  render() {
    this.renderTabs(); this.host.innerHTML = ''; const t = this.active && this.tabs.get(this.active);
    this.empty.style.display = t ? 'none' : ''; this.tabBar.style.display = t ? '' : 'none'; this.host.style.display = t ? '' : 'none';
    if (t) { const a = this.studio.assets.get(t.id); if (a && a.text !== t.ed.value) t.ed.setValue(a.text); this.host.appendChild(t.ed.el); }
  }
}
void confirmDialog;
