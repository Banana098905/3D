/* Console パネル: Studio / エンジン / スクリプトのログ（情報・警告・エラー）。レベル絞り込み、検索、クリア、発生元と時刻の表示。 */
import { h } from './dom.js';
import { fmtTime } from '../core/util.js';

const ICON = { info: 'ℹ', log: 'ℹ', warn: '⚠', error: '⛔' };

export class ConsolePanel {
  constructor(studio, el) {
    this.studio = studio; this.el = el; this.levels = { info: true, warn: true, error: true }; this.search = ''; this.follow = true; this.max = 1500;
    this.list = h('div.console-list'); this.badges = {};
    const tog = (lv, label) => { const b = h('button.tog.on.' + lv, { onclick: () => { this.levels[lv] = !this.levels[lv]; b.classList.toggle('on', this.levels[lv]); this.rebuild(); } }, label); this.badges[lv] = b; return b; };
    this.tb = h('div.panel-toolbar', h('button', { onclick: () => studio.log.clear(), title: 'ログを消去' }, '🗑 Clear'), tog('info', 'ℹ 0'), tog('warn', '⚠ 0'), tog('error', '⛔ 0'),
      h('input.search', { type: 'search', placeholder: '🔍 ログを検索', oninput: e => { this.search = e.target.value.trim().toLowerCase(); this.rebuild(); } }));
    el.append(this.tb, this.list);
    this.list.addEventListener('scroll', () => { this.follow = this.list.scrollTop + this.list.clientHeight >= this.list.scrollHeight - 24; });
    studio.log.on('add', e => this.add(e)); studio.log.on('clear', () => { this.list.innerHTML = ''; this.counts(); });
    this.rebuild();
  }
  pass(e) { const lv = e.level === 'log' ? 'info' : e.level; return this.levels[lv] !== false && (!this.search || (e.text + ' ' + e.source).toLowerCase().includes(this.search)); }
  counts() { const c = this.studio.log.counts; this.badges.info.textContent = 'ℹ ' + c.info; this.badges.warn.textContent = '⚠ ' + c.warn; this.badges.error.textContent = '⛔ ' + c.error; }
  rowFor(e) {
    const lv = e.level === 'log' ? 'info' : e.level, ex = e.extra || {};
    const r = h('div.log-row.' + lv, h('span.lt', fmtTime(e.time)), h('span.li', ICON[lv]), h('span.ls', e.source), h('span.lm', e.text));
    if (ex.stack) r.title = ex.stack;
    if (ex.scriptId) { r.classList.add('link'); r.title = (ex.stack ? ex.stack + '\n\n' : '') + 'クリックでスクリプトを開く'; r.addEventListener('click', () => this.studio.emit('openScript', { id: ex.scriptId, line: ex.line, col: ex.col })); }
    return r;
  }
  add(e) {
    this.counts(); if (!this.pass(e)) return; this.list.appendChild(this.rowFor(e));
    while (this.list.childElementCount > this.max) this.list.firstChild.remove(); if (this.follow) this.list.scrollTop = this.list.scrollHeight;
  }
  rebuild() { this.list.innerHTML = ''; const es = this.studio.log.entries.filter(e => this.pass(e)).slice(-this.max); for (const e of es) this.list.appendChild(this.rowFor(e)); this.counts(); this.list.scrollTop = this.list.scrollHeight; }
}
