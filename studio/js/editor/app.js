/*
 * App: Studio のアプリケーションシェル。Studio（状態）・Layout（ドッキング）・各パネル・メニュー・ツールバー・Play 制御を組み立てる。
 * window.MassiveStudio = { studio, app } として公開（コンソールや外部ツールから API を試せる）。
 */
import { installTouch } from '../ui/touch.js?v=2026-12-30-bootfix2';
import { h, showMenu, closeMenus, toast, alertDialog } from '../ui/dom.js?v=2026-12-30-bootfix2';
import { Studio } from './studio.js?v=2026-12-30-bootfix2';
import { Layout } from '../ui/layout.js?v=2026-12-30-bootfix2';
import { HierarchyPanel } from '../ui/hierarchy.js?v=2026-12-30-bootfix2';
import { InspectorPanel } from '../ui/inspector.js?v=2026-12-30-bootfix2';
import { AssetsPanel } from '../ui/assets-panel.js?v=2026-12-30-bootfix2';
import { ConsolePanel } from '../ui/console-panel.js?v=2026-12-30-bootfix2';
import { ScriptPanel } from '../ui/script-panel.js?v=2026-12-30-bootfix2';
import { TerrainPanel, EnvironmentPanel, PhysicsPanel } from '../ui/scene-panels.js?v=2026-12-30-bootfix2';
import { FoundationPanel } from '../ui/foundation-panel.js?v=2026-12-30-bootfix2';
import { createMenuItems, CREATE_ICONS } from '../ui/create-menu.js?v=2026-12-30-bootfix2';
import { Viewport } from './viewport.js?v=2026-12-30-bootfix2';
import { ShortcutManager, prettyCombo } from './shortcuts.js?v=2026-12-30-bootfix2';
import { registerActions, buildMenus } from './actions.js?v=2026-12-30-bootfix2';
import { PluginManager } from './plugins.js?v=2026-12-30-bootfix2';
import { PlaySession } from '../runtime/play-session.js?v=2026-12-30-bootfix2';
import { icon, iconLabel } from '../ui/icons.js?v=2026-12-30-bootfix2';
import { maybeShowBeginnerGuide } from '../ui/guide.js?v=2026-12-30-bootfix2';
import { createWalkPanel } from '../ui/walk-panel.js?v=2026-12-30-bootfix2';
import { AssetBoxPanel } from '../ui/asset-box-panel.js?v=2026-12-30-bootfix2';
import { openShareLinkIfPresent, startRecoveryAutosave } from '../ui/share-panel.js?v=2026-12-30-bootfix2';

export class App {
  constructor(root, opts = {}) { this.root = root; this.session = null; this.playPending = false; this.safeBoot = !!opts.safeBoot; this.studio = new Studio({ safeBoot: this.safeBoot }); }

  async start() {
    const st = this.studio; window.MassiveStudio = { studio: st, app: this };
    this.applyTheme();
    try { await st.init(); } catch (e) { this.fatal(e); return; }
    this.shortcuts = new ShortcutManager(st); this.shortcuts.blocked = () => (!!this.session && this.session.state !== 'stopped' && document.activeElement === (this.session.canvas || null)) || !!(this.viewport && this.viewport._drag && this.viewport._drag.kind === 'orbit-fly');
    st.plugins = this.plugins = new PluginManager(st, this);
    this.buildShell(); registerActions(this);
    installTouch(); this.buildPanels(); this.layout.finish(); this.buildMenubar(); this.buildToolbar(); this.buildStatusbar();
    this.shortcuts.attach(); this.wireEvents();
    this.viewport = new Viewport(st, this.vpHost).init(); this.viewport.paused = false;
    window.addEventListener('error', e => st.log.error((e.message || 'エラー') + (e.filename ? ' (' + e.filename.split('/').pop() + ':' + e.lineno + ')' : ''), 'window'));
    window.addEventListener('unhandledrejection', e => st.log.error('未処理の Promise 拒否: ' + (e.reason && e.reason.message ? e.reason.message : e.reason), 'window'));
    await this.plugins.loadManifest(); this.rebuildMenus(); this.updateTitle(); this.updateStatus();
    st.log.info('MASSIVE ENGINE STUDIO を起動しました。F1 でショートカット一覧、Ctrl+K でコマンドパレット。', 'studio');
    startRecoveryAutosave(st); await openShareLinkIfPresent(this); maybeShowBeginnerGuide(this);
  }

  fatal(e) {
    this.root.innerHTML = ''; this.root.appendChild(h('div.fatal', h('h2', 'MASSIVE ENGINE STUDIO を起動できません'), h('pre', e.message), h('p', '詳細はブラウザの開発者ツールのコンソールを確認してください。')));
    console.error(e);
  }

  /* ---------------- テーマ ---------------- */
  applyTheme() {
    const p = this.studio.prefs;
    const themes = ['dark', 'darker', 'light', 'glass', 'mono', 'frutiger'];
    const theme = themes.includes(p.theme) ? p.theme : 'dark';
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = ['light', 'glass', 'frutiger'].includes(theme) ? 'light' : 'dark';
    document.documentElement.style.setProperty('--fs', p.fontSize + 'px');
  }

  /* ---------------- シェル ---------------- */
  buildShell() {
    this.menubar = h('div#menubar'); this.toolbar = h('div#toolbar'); this.work = h('div#workspace'); this.statusbar = h('div#statusbar');
    this.root.replaceChildren(this.menubar, this.toolbar, this.work, this.statusbar); this.layout = new Layout(this.work, this.studio);
  }
  buildPanels() {
    const st = this.studio, L = this.layout, mk = (cls) => h('div.' + cls);
    const hEl = mk('panel-hier'), iEl = mk('panel-insp'), aEl = mk('panel-assets'), cEl = mk('panel-console'), tEl = mk('panel-form'), eEl = mk('panel-form'), pEl = mk('panel-form'), sEl = mk('panel-script'), fEl = mk('panel-foundation'), wEl = mk('panel-walk'), bEl = mk('panel-asset-box');
    this.vpHost = h('div.vp-host'); this.vpPanel = h('div.panel-vp', this.vpHost); this.gameHost = h('div.game-host'); this.gamePanel = h('div.panel-game', this.gameHost, h('div.game-empty', h('div.empty-ico', icon('play')), h('div', 'Play を押すとここでゲームが実行されます。'), h('div.small', '実行用のシーンは編集中のシーンとは別に作られ、Stop で破棄されます。')));
    this.hierarchy = new HierarchyPanel(st, hEl); this.inspector = new InspectorPanel(st, iEl); this.assetsPanel = new AssetsPanel(st, aEl); this.consolePanel = new ConsolePanel(st, cEl); this.scriptPanel = new ScriptPanel(st, sEl);
    this.terrainPanel = new TerrainPanel(st, tEl); this.envPanel = new EnvironmentPanel(st, eEl); this.physPanel = new PhysicsPanel(st, pEl); this.foundationPanel = new FoundationPanel(st, fEl);
    this.walkPanelEl = createWalkPanel(st, { onWalkPlay: () => this.startPlay() }); wEl.appendChild(this.walkPanelEl); this.assetBoxPanel = new AssetBoxPanel(st, bEl);
    L.register({ id: 'hierarchy', title: 'Hierarchy', icon: 'hierarchy', el: hEl, dock: 'left' });
    L.register({ id: 'viewport', title: 'Scene', icon: 'scene', el: this.vpPanel, dock: 'center', closable: false, onShow: () => { if (this.viewport && !this.session) this.viewport.resume(); }, onHide: () => { if (this.viewport) this.viewport.suspend(); } });
    L.register({ id: 'game', title: 'Game', icon: 'game', el: this.gamePanel, dock: 'center' });
    L.register({ id: 'script', title: 'Script', icon: 'script', el: sEl, dock: 'center' });
    // 右パネルはテンプレートの棚ではなく、基盤を調整して自由に作る場所にする。
    // 基盤タブを右ドックの先頭に置き、Inspector は数値調整を主役にする。
    L.register({ id: 'foundation', title: '基盤', icon: 'wrench', el: fEl, dock: 'right' });
    L.register({ id: 'inspector', title: 'Inspector', icon: 'inspector', el: iEl, dock: 'right' });
    L.register({ id: 'terrain', title: 'Terrain', icon: 'terrain', el: tEl, dock: 'right' });
    L.register({ id: 'environment', title: 'Environment', icon: 'environment', el: eEl, dock: 'right' });
    L.register({ id: 'physics', title: 'Physics', icon: 'physics', el: pEl, dock: 'right' });
    L.register({ id: 'walk', title: '歩行・公開前', icon: 'play', el: wEl, dock: 'right' });
    L.register({ id: 'asset-box', title: '素材箱', icon: 'box', el: bEl, dock: 'bottom' });
    L.register({ id: 'assets', title: 'Project', icon: 'assets', el: aEl, dock: 'bottom' });
    L.register({ id: 'console', title: 'Console', icon: 'console', el: cEl, dock: 'bottom' });
    st.on('showPanel', id => L.show(id));
  }

  /* ---------------- メニューバー ---------------- */
  buildMenubar() { this.rebuildMenus(); }
  shortcutText(id) { const c = this.shortcuts ? this.shortcuts.combosFor(id)[0] : ''; return c ? prettyCombo(c) : ''; }
  rebuildMenus() {
    if (!this.menubar || !this.studio.actions.size) return; this.menubar.innerHTML = '';
    for (const m of buildMenus(this)) {
      const b = h('div.mb', m.label);
      const open = () => { const fresh = buildMenus(this).find(x => x.label === m.label); showMenu(fresh.items, b); b.classList.add('open'); };
      b.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); open(); });
      b.addEventListener('pointerenter', () => { if (document.querySelector('.menu') && !b.classList.contains('open')) { for (const x of this.menubar.children) x.classList.remove('open'); open(); } });
      this.menubar.appendChild(b);
    }
    this.menubar.appendChild(h('div.mb-title', this.studio.project ? this.studio.project.name : ''));
    window.addEventListener('pointerdown', () => { for (const x of this.menubar.children) x.classList.remove('open'); }, { once: true, capture: true });
  }

  /* ---------------- ツールバー ---------------- */
  rebuildToolbar() { if (this.toolbar) this.buildToolbar(); }
  buildToolbar() {
    const st = this.studio, tb = this.toolbar; tb.innerHTML = '';
    const tools = [['select', 'select', '選択 (Q)'], ['move', 'move', '移動 (W)'], ['rotate', 'rotate', '回転 (E)'], ['scale', 'scale', '拡大縮小 (R)'], ['transform', 'transform', 'Transform: 移動+回転+拡縮 (T)'], ['terrain', 'brush', '地形ブラシ (B)']];
    this.toolBtns = {}; const g1 = h('div.tgroup');
    for (const [id, ic, tip] of tools) { const b = h('button.tbtn.tool', { title: tip, onclick: () => st.runAction('tool.' + id) }, icon(ic)); this.toolBtns[id] = b; g1.appendChild(b); }
    for (const t of this.plugins ? this.plugins.tools.values() : []) { const b = h('button.tbtn.tool', { title: t.label, onclick: () => st.setTool('plugin:' + t.id) }, icon(t.icon || 'wrench')); this.toolBtns['plugin:' + t.id] = b; g1.appendChild(b); }
    this.spaceBtn = h('button.tbtn.wide', { title: '座標系: World / Local (X)', onclick: () => st.runAction('tool.space') }); this.snapBtn = h('button.tbtn.wide', { title: 'スナップ ON/OFF (Shift+G)。値は環境設定で変更', onclick: () => st.runAction('tool.snap') });
    const g2 = h('div.tgroup', this.spaceBtn, this.snapBtn);
    const pal = h('div.tgroup.palette', { title: 'クリックで作成 / ビューポートへドラッグして配置' });
    for (const k of ['cube', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus', 'terrain', 'point', 'camera']) {
      const b = h('button.tbtn.pal', { title: (k === 'terrain' ? '地形（筆で盛る・削る）' : k) + ' を作成（ドラッグで配置）', draggable: true, onclick: () => st.create(k) }, icon(CREATE_ICONS[k]));
      b.addEventListener('dragstart', e => { e.dataTransfer.setData('application/x-studio-create', k); e.dataTransfer.effectAllowed = 'copy'; }); pal.appendChild(b);
    }
    pal.appendChild(h('button.tbtn.pal', { title: 'その他の作成', onclick: e => showMenu(createMenuItems(st), e.currentTarget) }, icon('plus')));
    this.playBtn = h('button.tbtn.play', { title: 'Play / Stop (Ctrl+Enter)', onclick: () => this.togglePlay() }, icon('play')); this.pauseBtn = h('button.tbtn.play', { title: '一時停止 / 再開 (Ctrl+Shift+Enter)', onclick: () => this.togglePause() }, icon('pause')); this.stopBtn = h('button.tbtn.play', { title: 'Stop', onclick: () => this.stopPlay() }, icon('stop'));
    const g3 = h('div.tgroup.playgroup', this.playBtn, this.pauseBtn, this.stopBtn);
    this.undoBtn = h('button.tbtn', { title: '元に戻す (Ctrl+Z)', onclick: () => st.doUndo() }, icon('undo')); this.redoBtn = h('button.tbtn', { title: 'やり直し (Ctrl+Shift+Z)', onclick: () => st.doRedo() }, icon('redo'));
    const viewBtn = h('button.tbtn.wide', { title: 'ビュー設定', onclick: e => showMenu(this.viewMenu(), e.currentTarget) }, icon('eye'), ' View ', icon('chevron-down'));
    this.sceneSel = h('select.scene-sel', { title: '編集中のシーン', onchange: e => st.openScene(e.target.value) });
    this.saveBtn = h('button.tbtn.wide', { title: '保存 (Ctrl+S)', onclick: () => st.saveProject() }, icon('save'));
    this.guideBtn = h('button.tbtn.wide', { title: '初心者ガイド（置く → 動かす → 遊ぶ → 渡す）', onclick: () => st.runAction('help.guide') }, icon('guide'), ' ガイド');
    tb.append(g1, g2, pal, h('div.tspacer'), g3, h('div.tspacer'), this.undoBtn, this.redoBtn, viewBtn, this.sceneSel, this.saveBtn, this.guideBtn);
    this.updateToolbar(); this.updatePlayUi();
  }
  viewMenu() {
    const st = this.studio, v = st.viewport, chk = (k, l) => ({ label: l, checked: () => v.show[k], run: () => v.setShow(k, !v.show[k]) });
    return [{ label: 'パース', run: () => v.setView('persp') }, { label: '上', run: () => v.setView('top') }, { label: '前', run: () => v.setView('front') }, { label: '右', run: () => v.setView('right') }, { label: '後ろ', run: () => v.setView('back') }, { label: '左', run: () => v.setView('left') }, { label: '下', run: () => v.setView('bottom') }, { separator: true },
      chk('wireframe', 'ワイヤーフレーム'), chk('sceneLights', 'シーンのライトを使う'), { label: 'カメラ視点', checked: () => !!v.cameraView, run: () => v.toggleCameraView() }, { separator: true },
      chk('grid', 'グリッド'), chk('axes', 'ワールド座標軸'), chk('localAxes', 'ローカル座標軸'), chk('icons', 'アイコン'), chk('colliders', 'コライダー'), chk('joints', 'Joint'), chk('bodyInfo', 'RigidBody 情報'), chk('stats', '統計'), { separator: true },
      { label: 'ビューポートを最大化', run: () => st.runAction('view.maximize') }];
  }
  updateToolbar() {
    const st = this.studio; if (!this.toolBtns) return;
    for (const [id, b] of Object.entries(this.toolBtns)) b.classList.toggle('on', st.tool === id);
    iconLabel(this.spaceBtn, st.space === 'world' ? 'globe' : 'compass', st.space === 'world' ? ' World' : ' Local'); const s = st.prefs.snap; iconLabel(this.snapBtn, 'magnet', ' ' + (s.enabled ? 'Snap ON' : 'Snap OFF')); this.snapBtn.classList.toggle('on', s.enabled);
    this.snapBtn.title = 'スナップ: 移動 ' + s.move + ' m / 回転 ' + s.rotate + '° / 拡縮 ' + s.scale + '（Shift+G で切替、ドラッグ中 Ctrl で一時反転）';
    this.undoBtn.disabled = !st.undo.canUndo; this.redoBtn.disabled = !st.undo.canRedo; this.undoBtn.title = '元に戻す (Ctrl+Z) ' + st.undo.undoName; this.redoBtn.title = 'やり直し (Ctrl+Shift+Z) ' + st.undo.redoName;
    const p = st.project; if (p) { this.sceneSel.innerHTML = ''; for (const id of p.sceneOrder) this.sceneSel.appendChild(h('option', { value: id, selected: id === st.scene.id }, p.scenes[id].name)); this.sceneSel.value = st.scene.id; }
    this.saveBtn.classList.toggle('dirty', st.dirty); iconLabel(this.saveBtn, 'save', st.dirty ? ' ●' : '');
  }

  /* ---------------- ステータスバー ---------------- */
  buildStatusbar() { this.stLeft = h('span.sl'); this.stMid = h('span.sm'); this.stRight = h('span.sr'); this.statusbar.append(this.stLeft, this.stMid, this.stRight); }
  updateStatus() {
    const st = this.studio; if (!st.scene) return;
    const sel = st.selection.length ? st.selection.length + ' 個選択' + (st.primary ? '（' + st.scene.entities[st.primary].name + '）' : '') : '選択なし';
    this.stLeft.textContent = (this.session ? 'Play 中（編集内容は実行中のシーンへ反映されません） | ' : '') + sel;
    this.stMid.textContent = 'ツール: ' + st.tool + ' | ' + st.space + ' | オブジェクト ' + Object.keys(st.scene.entities).length;
    const c = st.log.counts; this.stRight.textContent = '情報 ' + c.info + '  警告 ' + c.warn + '  エラー ' + c.error + '  |  ' + (st.engineVersion ? 'Engine ' + st.engineVersion : '') + '  |  ' + (st.dirty ? '未保存' : '保存済み');
    this.stRight.classList.toggle('has-error', c.error > 0); this.statusbar.classList.toggle('playing', !!this.session);
  }
  updateTitle() { const st = this.studio; document.title = (st.dirty ? '● ' : '') + (st.project ? st.project.name : '') + ' — MASSIVE ENGINE STUDIO'; }

  wireEvents() {
    const st = this.studio, upd = () => { this.updateToolbar(); this.updateStatus(); this.updateTitle(); };
    for (const ev of ['tool', 'undo', 'dirty', 'project', 'scene', 'selection', 'prefs']) st.on(ev, upd);
    st.log.on('add', () => this.updateStatus()); st.log.on('clear', () => this.updateStatus()); st.on('project', () => this.rebuildMenus());
    st.on('prefs', () => this.applyTheme()); st.on('viewshow', () => {});
    st.on('structure', () => this.updateStatus()); st.on('playDebug', () => { if (this.session) this.session.setDebug(st.prefs.playDebug || {}); });
    st.on('viewportContext', d => showMenu([{ label: 'ここにオブジェクトを作成', items: createMenuItems(st) }, { separator: true }, { label: '複製', shortcut: 'Ctrl+D', enabled: () => st.selection.length > 0, run: () => st.duplicateSelection() }, { label: '削除', shortcut: 'Del', enabled: () => st.selection.length > 0, run: () => st.deleteSelection() }, { label: 'グループ化', enabled: () => st.selection.length > 0, run: () => st.groupSelection() }, { separator: true }, { label: '選択にフォーカス', shortcut: 'F', run: () => st.focusSelection() }], { x: d.x, y: d.y }));
    for (const ev of ['change']) st.on(ev, () => { clearTimeout(this._t); this._t = setTimeout(() => { this.updateStatus(); }, 120); });
  }

  /* ---------------- Play / Pause / Stop ---------------- */
  async togglePlay() { if (this.session || this.playPending) return this.stopPlay(); return this.startPlay(); }
  async startPlay() {
    const st = this.studio; if (this.session || this.playPending) return; this.playPending = true; this.updatePlayUi();
    try {
      if (this.viewport) this.viewport.storeCameraInScene();
      this.layout.show('game'); this.gamePanel.classList.add('running'); this.viewport.suspend();
      const s = new PlaySession({ container: this.gameHost, project: st.project, sceneId: st.scene.id, assets: st.assets, onLog: (lv, t, src, x) => st.log.add(lv === 'log' ? 'info' : lv, t, src, x), onState: state => this.onPlayState(state) });
      s.setDebug(st.prefs.playDebug || {}); this.session = s; st.emit('play', 'starting');
      await s.start();
    } catch (e) { st.log.error('Play を開始できません: ' + e.message, 'play'); console.error(e); toast('Play を開始できません: ' + e.message, 'error', 6000); this.cleanupPlay(); }
    finally { this.playPending = false; this.updatePlayUi(); this.updateStatus(); }
  }
  stopPlay() { if (this.session) { try { this.session.stop(); } catch (e) { this.studio.log.error('Stop 中のエラー: ' + e.message, 'play'); } this.cleanupPlay(); } }
  togglePause() { const s = this.session; if (!s) return; if (s.state === 'running') s.pause(); else if (s.state === 'paused') s.resume(); this.updatePlayUi(); }
  onPlayState(state) {
    this.studio.emit('play', state);
    if (state === 'stopped' || state === 'error-stopped') this.cleanupPlay(); this.updatePlayUi();
  }
  cleanupPlay() {
    if (!this.session && !this.gamePanel.classList.contains('running')) return;
    this.session = null; this.gamePanel.classList.remove('running'); this.gameHost.innerHTML = '';
    if (this.viewport) { this.layout.show('viewport'); this.viewport.resume(); }
    this.updatePlayUi(); this.updateStatus(); this.studio.log.info('Play を停止しました。編集状態に戻りました。', 'play');
  }
  updatePlayUi() {
    if (!this.playBtn) return; const s = this.session, running = !!s;
    this.playBtn.classList.toggle('on', running); iconLabel(this.playBtn, running ? 'stop' : 'play'); this.playBtn.title = running ? 'Stop (Ctrl+Enter)' : 'Play (Ctrl+Enter)';
    this.pauseBtn.disabled = !running; this.pauseBtn.classList.toggle('on', !!s && s.state === 'paused'); this.stopBtn.disabled = !running && !this.playPending;
    this.playBtn.disabled = this.playPending; this.toolbar.classList.toggle('playing', running);
  }
}
void closeMenus; void alertDialog;
