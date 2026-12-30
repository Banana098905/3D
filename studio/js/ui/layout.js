/*
 * Layout: ドッキング式のパネル配置。left / center / right / bottom の 4 つのドックに、パネルをタブとして置く。
 *   - 境界（スプリッター）をドラッグしてサイズ変更、ダブルクリックで初期サイズに戻す
 *   - タブの右クリックで別のドックへ移動・非表示、Window メニューで表示/非表示
 *   - 配置は設定（localStorage）に保存し、次回起動時に復元。Window > レイアウトをリセット で初期化
 */
import { h, showMenu } from './dom.js?v=2026-12-30-bootfix2';
import { icon } from './icons.js?v=2026-12-30-bootfix2';
import { isSmall } from './touch.js?v=2026-12-30-bootfix2';

const DOCKS = ['left', 'center', 'right', 'bottom'], DEFAULT_SIZES = { left: 260, right: 360, bottom: 240 };
const LAYOUT_VERSION = 2; // v2: 基盤パネルを中央から右パネルへ移した

export class Layout {
  constructor(root, studio) {
    this.studio = studio; this.root = root; this.panels = new Map(); this.docks = {}; this.sizes = Object.assign({}, DEFAULT_SIZES);
    const mk = name => { const tabs = h('div.dock-tabs'), body = h('div.dock-body'), el = h('div.dock.dock-' + name, tabs, body); this.docks[name] = { name, el, tabs, body, list: [], active: null }; return el; };
    this.left = mk('left'); this.center = mk('center'); this.right = mk('right'); this.bottom = mk('bottom');
    this.sLeft = this._splitter('left', 'x', 1); this.sRight = this._splitter('right', 'x', -1); this.sBottom = this._splitter('bottom', 'y', -1);
    this.row = h('div.ws-row', this.left, this.sLeft, this.center, this.sRight, this.right);
    root.append(this.row, this.sBottom, this.bottom);
    // 小画面: ドックは重ねて表示し、下のボタンで1つずつ開閉する
    this.mbuttons = {}; this.mbar = h('div#mobilebar', ...[['left', '左パネル'], ['right', '右パネル'], ['bottom', '下パネル']].map(([n, label]) => this.mbuttons[n] = h('button', { onclick: () => this.openMobile(n) }, label)));
    root.after(this.mbar); window.matchMedia('(max-width:760px)').addEventListener('change', () => { this.openMobile(null); this.apply(); });
    this.apply();
  }
  openMobile(name) {
    const next = name && !this.root.classList.contains('m-' + name) ? name : null;
    for (const n of ['left', 'right', 'bottom']) { this.root.classList.toggle('m-' + n, n === next); this.mbuttons[n].classList.toggle('on', n === next); }
    window.dispatchEvent(new Event('resize'));
  }
  _splitter(name, axis, dir) {
    const s = h('div.splitter.' + axis);
    s.addEventListener('pointerdown', e => {
      e.preventDefault(); s.setPointerCapture(e.pointerId); const start = axis === 'x' ? e.clientX : e.clientY, v0 = this.sizes[name]; s.classList.add('active');
      const mv = ev => { const d = ((axis === 'x' ? ev.clientX : ev.clientY) - start) * dir; this.sizes[name] = Math.max(120, Math.min(axis === 'x' ? window.innerWidth * 0.6 : window.innerHeight * 0.8, v0 + d)); this.apply(); };
      const up = () => { s.removeEventListener('pointermove', mv); s.removeEventListener('pointerup', up); s.removeEventListener('pointercancel', up); s.classList.remove('active'); this.save(); };
      s.addEventListener('pointermove', mv); s.addEventListener('pointerup', up); s.addEventListener('pointercancel', up);
    });
    s.addEventListener('dblclick', () => { this.sizes[name] = DEFAULT_SIZES[name]; this.apply(); this.save(); });
    return s;
  }
  apply() {
    if (this.maximized) { window.dispatchEvent(new Event('resize')); return; }
    for (const n of ['left', 'right', 'bottom']) {
      const d = this.docks[n], empty = d.list.filter(p => p.visible).length === 0, el = d.el;
      el.style.display = empty ? 'none' : ''; if (n === 'bottom') { el.style.height = this.sizes.bottom + 'px'; this.sBottom.style.display = empty ? 'none' : ''; } else { el.style.width = Math.min(this.sizes[n], window.innerWidth * 0.6) + 'px'; /* 保存値は変えず表示だけ制限 */ (n === 'left' ? this.sLeft : this.sRight).style.display = empty ? 'none' : ''; }
    }
    window.dispatchEvent(new Event('resize'));
  }

  /** panel: {id, title, icon?, el, dock, closable?, onShow?, onHide?} */
  register(panel) {
    const p = Object.assign({ visible: true, closable: true }, panel); this.panels.set(p.id, p); p.el.classList.add('panel-content');
    const savedLayout = this.studio.prefs.layout;
    const saved = savedLayout && savedLayout.panels && savedLayout.panels[p.id];
    if (saved) { p.dock = DOCKS.includes(saved.dock) ? saved.dock : p.dock; p.visible = saved.visible !== false; }
    // 旧レイアウト（v1以前）で中央に置かれていた基盤は、右パネルへ移す。
    // それ以外のパネルの保存済み配置・表示はそのまま尊重する。
    if (p.id === 'foundation' && (!savedLayout || (savedLayout.version || 1) < LAYOUT_VERSION)) { p.dock = 'right'; p.visible = true; }
    p.defaultDock = panel.dock; this.docks[p.dock].list.push(p); this.docks[p.dock].body.appendChild(p.el); p.el.style.display = 'none'; return p;
  }
  finish() {
    const L = this.studio.prefs.layout; if (L && L.sizes) Object.assign(this.sizes, L.sizes);
    if (L && (L.version || 1) < LAYOUT_VERSION && this.sizes.right <= 330) this.sizes.right = DEFAULT_SIZES.right;
    for (const d of Object.values(this.docks)) { const want = L && L.active && L.active[d.name]; const cand = d.list.find(p => p.id === want && p.visible) || d.list.find(p => p.visible); d.active = cand ? cand.id : null; this.renderDock(d); }
    this.apply();
  }
  renderDock(d) {
    d.tabs.innerHTML = '';
    for (const p of d.list) {
      if (!p.visible) { p.el.style.display = 'none'; continue; }
      const t = h('div.dtab' + (d.active === p.id ? '.sel' : ''), { title: p.title, onclick: () => this.activate(p.id) }, p.icon ? icon(p.icon) : null, p.title);
      t.addEventListener('contextmenu', e => { e.preventDefault(); this.tabMenu(p, { x: e.clientX, y: e.clientY }); }); d.tabs.appendChild(t);
      const show = d.active === p.id; if (show && p.el.style.display === 'none' && p.onShow) setTimeout(() => p.onShow(), 0); if (!show && p.el.style.display !== 'none' && p.onHide) p.onHide(); p.el.style.display = show ? '' : 'none';
    }
    d.el.classList.toggle('no-tabs', d.name === 'center' && d.list.filter(p => p.visible).length <= 1);
  }
  activate(id) { const p = this.panels.get(id); if (!p) return; if (!p.visible) p.visible = true; const d = this.docks[p.dock]; d.active = id; this.renderDock(d); this.apply(); this.save(); }
  show(id) { this.activate(id); if (isSmall()) { const p = this.panels.get(id); if (p && p.dock !== 'center' && !this.root.classList.contains('m-' + p.dock)) this.openMobile(p.dock); } }
  toggle(id) { const p = this.panels.get(id); if (!p) return; p.visible = !p.visible; const d = this.docks[p.dock]; if (p.visible) d.active = id; else if (d.active === id) { const o = d.list.find(x => x.visible); d.active = o ? o.id : null; } this.renderDock(d); this.apply(); this.save(); }
  isVisible(id) { const p = this.panels.get(id); return !!(p && p.visible); }
  move(id, dock) {
    const p = this.panels.get(id); if (!p || p.dock === dock) return; const od = this.docks[p.dock]; od.list = od.list.filter(x => x !== p); if (od.active === id) { const o = od.list.find(x => x.visible); od.active = o ? o.id : null; }
    p.dock = dock; const nd = this.docks[dock]; nd.list.push(p); nd.body.appendChild(p.el); p.visible = true; nd.active = id; this.renderDock(od); this.renderDock(nd); this.apply(); this.save();
  }
  tabMenu(p, pos) {
    showMenu([{ label: '左へ移動', run: () => this.move(p.id, 'left') }, { label: '右へ移動', run: () => this.move(p.id, 'right') }, { label: '下へ移動', run: () => this.move(p.id, 'bottom') }, { label: '中央へ移動', run: () => this.move(p.id, 'center') }, { separator: true }, { label: '非表示', enabled: () => p.closable, run: () => this.toggle(p.id) }], pos);
  }
  save() { const panels = {}, active = {}; for (const p of this.panels.values()) panels[p.id] = { dock: p.dock, visible: p.visible }; for (const d of Object.values(this.docks)) active[d.name] = d.active; this.studio.prefs.layout = { version: LAYOUT_VERSION, sizes: Object.assign({}, this.sizes), panels, active }; this.studio.savePrefs(); }
  reset() {
    this.sizes = Object.assign({}, DEFAULT_SIZES);
    for (const d of Object.values(this.docks)) d.list = [];
    for (const p of this.panels.values()) { p.dock = p.defaultDock; p.visible = true; this.docks[p.dock].list.push(p); this.docks[p.dock].body.appendChild(p.el); }
    this.studio.prefs.layout = null; for (const d of Object.values(this.docks)) { const f = d.list.find(p => p.visible); d.active = f ? f.id : null; this.renderDock(d); } this.apply(); this.studio.savePrefs();
  }
  /** ビューポート最大化（ドックを隠して中央だけにする）。 */
  setMaximized(on) { this.maximized = on; for (const n of ['left', 'right', 'bottom']) this.docks[n].el.style.display = on ? 'none' : ''; for (const s of [this.sLeft, this.sRight, this.sBottom]) s.style.display = on ? 'none' : ''; if (!on) this.apply(); window.dispatchEvent(new Event('resize')); }
}
