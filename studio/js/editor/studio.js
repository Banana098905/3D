/*
 * Studio: エディターの中枢。プロジェクト/シーン/選択/Undo/アセット/コンソール/設定を保持し、
 * パネル（Hierarchy, Inspector, Viewport ...）は Studio のイベントを購読して表示を更新する。
 *
 * イベント（studio.on(name, fn)）:
 *   'change' (change)  データ変更（commands.js の通知形式）    'selection' ()   選択が変わった
 *   'project' ()       プロジェクトが開かれた/保存された       'scene' ()       編集中のシーンが切り替わった
 *   'tool' ()          ツール・スナップ・空間などの変更        'play' (state)   Play の状態が変わった
 *   'prefs' ()         設定が変わった                          'dirty' ()       未保存状態が変わった   'assets' ()  アセットが変わった
 */
import { Emitter, uid, clone, deepEqual, getPath, uniqueName, debounce, fmtTime } from '../core/util.js?v=2026-12-30-bootfix2';
import { loadEngine, engineInfo } from '../core/engine-loader.js?v=2026-12-30-bootfix2';
import { UndoStack, SetPathCommand, GroupCommand, AddEntitiesCommand, RemoveEntitiesCommand, ReparentCommand, TransformCommand, FnCommand } from '../core/commands.js?v=2026-12-30-bootfix2';
import { createProject, createScene, createEntity, defaultComponent, defaultMaterialProps, getEntity, subtreeIds, snapshotSubtree, cloneSubtree, instantiatePrefabData, makePrefabData, siblingsOf, isAncestor, worldMatrix, worldTRS, parentWorldMatrix, setWorldMatrix, moveEntity, validateScene, siblingNames, PRIMITIVE_KINDS, FORMAT_VERSION, PROJECT_FORMAT } from '../core/document.js?v=2026-12-30-bootfix2';
import { mDecompose, mMul, mInvert, mCompose, eulerToQuat, quatToEuler, mPoint } from '../core/mathx.js?v=2026-12-30-bootfix2';
import { AssetLibrary } from '../core/assets.js?v=2026-12-30-bootfix2';
import { ProjectStore } from '../core/store.js?v=2026-12-30-bootfix2';

export const DEFAULT_PREFS = {
  theme: 'dark', fontSize: 13, autosave: true, autosaveSec: 30, gridSize: 1, gridExtent: 200, cameraSpeed: 1, scriptTimeoutMs: 2000,
  snap: { enabled: false, move: 0.5, rotate: 15, scale: 0.1 }, shortcuts: {}, showStatsOverlay: true, confirmDelete: false, layout: null, guideAutoShow: true
};

class ConsoleLog extends Emitter {
  constructor() { super(); this.entries = []; this.max = 5000; this.counts = { info: 0, warn: 0, error: 0 }; }
  add(level, text, source = 'studio', extra = null) {
    const e = { id: this.entries.length ? this.entries[this.entries.length - 1].id + 1 : 1, level, text: String(text), source, time: Date.now(), extra };
    this.entries.push(e); this.counts[level === 'log' ? 'info' : level] = (this.counts[level === 'log' ? 'info' : level] || 0) + 1;
    if (this.entries.length > this.max) this.entries.splice(0, this.entries.length - this.max);
    this.emit('add', e); return e;
  }
  info(t, s, x) { return this.add('info', t, s, x); } warn(t, s, x) { return this.add('warn', t, s, x); } error(t, s, x) { return this.add('error', t, s, x); }
  clear() { this.entries.length = 0; this.counts = { info: 0, warn: 0, error: 0 }; this.emit('clear'); }
}

export class Studio extends Emitter {
  constructor(opts = {}) {
    super();
    this.safeBoot = !!opts.safeBoot;
    this.project = null; this.scene = null; this.selection = []; this.assets = new AssetLibrary(); this.undo = new UndoStack();
    this.store = new ProjectStore(); this.log = new ConsoleLog(); this.viewport = null; this.terrain = null; this.play = null; this.plugins = null;
    this.tool = 'move'; this.space = 'world'; this.dirty = false; this.clipboard = null; this.engineVersion = null; this.storeOk = true;
    this.prefs = this._loadPrefs(); this.actions = new Map(); this.sceneUndo = new Map();
    this.assets.on('changed', () => { this.markDirty(); this.emit('assets'); });
    this.undo.on('change', () => this.emit('undo'));
    this._autosave = debounce(() => this.autosave(), 1000);
  }

  /* ---------------- 起動 ---------------- */
  async init() {
    const eng = await loadEngine(); this.engineVersion = eng.version;
    this.log.info('MASSIVE ENGINE ' + eng.version + ' を読み込みました（経路: ' + eng.label + '）', 'studio');
    try { await this.store.open(); } catch (e) { this.storeOk = false; this.log.warn('ブラウザ内保存（IndexedDB）を使えません: ' + e.message + ' — ZIP エクスポートで保存してください。', 'studio'); }
    const last = localStorage.getItem('massive-studio-last-project');
    let opened = false;
    if (this.safeBoot) {
      // 軽量モード: 重い前回プロジェクトの復元で再び落ちないよう、新規で開く。
      // 前回プロジェクト自体は消していない（File から開き直せる）。
      this.log.warn('軽量モードで起動しました。前回プロジェクトは自動で開いていません（File メニューから開けます）。通常に戻すには URL の ?safe=0 で開いてください。', 'studio');
    } else if (last && this.storeOk) { try { await this.openProject(last); opened = true; } catch (e) { this.log.warn('前回のプロジェクトを開けませんでした: ' + e.message, 'studio'); } }
    if (!opened) this.newProject('Untitled Project', 'basic');
    window.addEventListener('beforeunload', e => { if (this.dirty) { e.preventDefault(); e.returnValue = ''; } });
    this._lastSave = Date.now();
    setInterval(() => { if (this.prefs.autosave && this.dirty && this.storeOk && !this.play && Date.now() - this._lastSave > Math.max(5, this.prefs.autosaveSec) * 1000) this.autosave(); }, 5000);
  }

  /* ---------------- 設定 ---------------- */
  _loadPrefs() {
    try { const s = JSON.parse(localStorage.getItem('massive-studio-prefs') || 'null'); return Object.assign(clone(DEFAULT_PREFS), s || {}, { snap: Object.assign({}, DEFAULT_PREFS.snap, (s && s.snap) || {}) }); } catch (_) { return clone(DEFAULT_PREFS); }
  }
  setPref(key, value) { this.prefs[key] = value; this.savePrefs(); this.emit('prefs', key); }
  savePrefs() { try { localStorage.setItem('massive-studio-prefs', JSON.stringify(this.prefs)); } catch (_) { /* 容量超過など */ } }

  /* ---------------- 変更通知・コマンド ---------------- */
  notify(change) {
    if (change.kind === 'structure' || change.kind === 'entities') this._pruneSelection();
    this.emit('change', change);
    if (change.kind === 'structure') this.emit('structure');
  }
  markDirty() { if (!this.dirty) { this.dirty = true; this.emit('dirty'); } if (this.prefs.autosave) this._autosave && this._autosave.cancel(); }
  execute(cmd) { cmd.do(this); this.undo.push(cmd); this.markDirty(); return cmd; }
  /** 既に適用済みの操作（ドラッグ中に直接書き換えたもの等）を履歴にだけ積む。 */
  commitExecuted(cmd) { this.undo.push(cmd); this.markDirty(); }
  doUndo() { const c = this.undo.undo(this); if (c) { this.markDirty(); this._pruneSelection(); this.log.info('元に戻す: ' + c.name, 'studio'); } }
  doRedo() { const c = this.undo.redo(this); if (c) { this.markDirty(); this._pruneSelection(); this.log.info('やり直し: ' + c.name, 'studio'); } }

  /** 複数エンティティのパスを設定（Undo 可能）。値が同じなら何もしない。 */
  setEntityPath(ids, path, value, { name = '値の変更', mergeKey = null } = {}) {
    const cmds = [];
    for (const id of ids) { const e = this.scene.entities[id]; if (!e) continue; const old = getPath(e, path); if (deepEqual(old, value)) continue; cmds.push(new SetPathCommand({ kind: 'entity', id }, path, old, value, { name, mergeKey: mergeKey ? mergeKey + ':' + id : null })); }
    if (!cmds.length) return; this.execute(cmds.length === 1 ? cmds[0] : new GroupCommand(cmds, name));
  }
  setScenePath(path, value, { name = 'シーン設定の変更', mergeKey = null } = {}) {
    const old = getPath(this.scene, path); if (deepEqual(old, value)) return;
    this.execute(new SetPathCommand({ kind: 'scene' }, path, old, value, { name, mergeKey }));
  }
  setAssetPath(id, path, value, { name = 'アセットの変更', mergeKey = null } = {}) {
    const a = this.project.assets[id]; if (!a) return; const old = getPath(a, path); if (deepEqual(old, value)) return;
    this.execute(new SetPathCommand({ kind: 'asset', id }, path, old, value, { name, mergeKey }));
  }

  /* ---------------- 選択 ---------------- */
  get primary() { return this.selection.length ? this.selection[this.selection.length - 1] : null; }
  get selectedEntities() { return this.selection.map(id => this.scene.entities[id]).filter(Boolean); }
  select(ids, mode = 'set') {
    ids = (ids || []).filter(id => this.scene.entities[id]);
    let next;
    if (mode === 'add') next = Array.from(new Set(this.selection.concat(ids)));
    else if (mode === 'toggle') { next = this.selection.slice(); for (const id of ids) { const i = next.indexOf(id); if (i >= 0) next.splice(i, 1); else next.push(id); } }
    else next = ids.slice();
    if (next.length === this.selection.length && next.every((v, i) => v === this.selection[i])) return;
    this.selection = next; this.emit('selection');
  }
  _pruneSelection() { const keep = this.selection.filter(id => this.scene && this.scene.entities[id]); if (keep.length !== this.selection.length) { this.selection = keep; this.emit('selection'); } }
  /** 選択から「祖先も選択されている子」を除いた最上位 ID（移動・複製・削除の対象）。 */
  topLevelSelection(ids = this.selection) { const set = new Set(ids); return ids.filter(id => { for (let e = this.scene.entities[id]; e && e.parent; e = this.scene.entities[e.parent]) if (set.has(e.parent)) return false; return true; }); }
  isLocked(id) { for (let e = this.scene.entities[id]; e; e = e.parent ? this.scene.entities[e.parent] : null) if (e.locked) return true; return false; }

  /* ---------------- ツール ---------------- */
  setTool(t) { this.tool = t; this.emit('tool'); }
  setSpace(s) { this.space = s; this.emit('tool'); }
  setSnap(patch) { this.prefs.snap = Object.assign({}, this.prefs.snap, patch); this.savePrefs(); this.emit('tool'); }

  /* ---------------- プロジェクト ---------------- */
  _attach(project, blobs) {
    const warns = []; for (const id of project.sceneOrder) warns.push(...validateScene(project.scenes[id], project.assets));
    for (const w of warns) this.log.warn('読み込み時の修復: ' + w, 'project');
    this.project = project; this.assets.setProject(project, blobs || new Map()); this.sceneUndo.clear();
    this.dirty = false; this.emit('project'); this.openScene(project.settings.startScene && project.scenes[project.settings.startScene] ? project.settings.startScene : project.sceneOrder[0]);
    this.emit('dirty');
  }
  newProject(name = 'Untitled Project', template = 'basic') {
    const p = createProject(name, template); p.engineVersion = this.engineVersion; this._attach(p, new Map());
    this.log.info('新しいプロジェクト「' + name + '」を作成しました。（Ctrl+S でブラウザ内に保存）', 'project'); this.dirty = true; this.emit('dirty');
  }
  async openProject(id) {
    const { project, blobs } = await this.store.loadProject(id); this._attach(project, blobs);
    localStorage.setItem('massive-studio-last-project', id); this.log.info('プロジェクト「' + project.name + '」を開きました。', 'project');
  }
  /** ブラウザ内（IndexedDB）へ保存。 */
  async saveProject({ silent = false } = {}) {
    if (!this.storeOk) { this.log.warn('ブラウザ内保存は使えません。File > エクスポート（ZIP）を使ってください。', 'project'); return false; }
    this.project.modifiedAt = Date.now(); this.project.engineVersion = this.engineVersion;
    if (this.viewport) this.viewport.storeCameraInScene();
    try {
      await this.store.saveProject(this.project, { blobs: this.assets.blobs, dirty: this.assets.dirty, removed: this.assets.removed });
      this.assets.dirty.clear(); this.assets.removed.clear(); localStorage.setItem('massive-studio-last-project', this.project.id);
      this._lastSave = Date.now(); this.dirty = false; this.emit('dirty'); this.emit('project'); if (!silent) this.log.info('保存しました: ' + this.project.name + ' (' + fmtTime(Date.now()) + ')', 'project'); return true;
    } catch (e) { this.log.error('保存に失敗しました: ' + e.message, 'project'); return false; }
  }
  async autosave() { if (!this.dirty || !this.storeOk) return; await this.saveProject({ silent: true }); }
  renameProject(name) { if (!name) return; this.project.name = name; this.project.settings.playerTitle = this.project.settings.playerTitle || name; this.markDirty(); this.emit('project'); }

  /* ---------------- シーン ---------------- */
  openScene(id) {
    if (this.viewport) this.viewport.storeCameraInScene();
    if (this.scene) this.sceneUndo.set(this.scene.id, this.undo.undoList);
    this.scene = this.project.scenes[id]; this.selection = [];
    this.undo.undoList = this.sceneUndo.get(id) || []; this.undo.redoList = []; this.undo.emit('change');
    this.emit('scene'); this.emit('selection'); this.emit('structure');
  }
  addScene(name, template = 'basic') {
    const s = createScene(name || 'Scene ' + (this.project.sceneOrder.length + 1), template); this.project.scenes[s.id] = s; this.project.sceneOrder.push(s.id); this.markDirty(); this.openScene(s.id); this.emit('project'); return s;
  }
  renameScene(id, name) { const s = this.project.scenes[id]; if (s && name) { s.name = name; this.markDirty(); this.emit('project'); } }
  duplicateScene(id) { const src = this.project.scenes[id], s = clone(src); s.id = uid('s'); s.name = src.name + ' Copy'; this.project.scenes[s.id] = s; this.project.sceneOrder.push(s.id); this.markDirty(); this.emit('project'); return s; }
  deleteScene(id) {
    if (this.project.sceneOrder.length <= 1) { this.log.warn('最後のシーンは削除できません。', 'project'); return false; }
    delete this.project.scenes[id]; this.project.sceneOrder = this.project.sceneOrder.filter(x => x !== id); this.sceneUndo.delete(id);
    if (this.project.settings.startScene === id) this.project.settings.startScene = this.project.sceneOrder[0];
    if (this.scene.id === id) this.openScene(this.project.sceneOrder[0]); this.markDirty(); this.emit('project'); return true;
  }

  /* ---------------- エンティティ作成 ---------------- */
  placementPoint() { return this.viewport ? this.viewport.placementPoint() : [0, 0, 0]; }
  _uniqueNameIn(parentId, base) { const names = siblingNames(this.scene, parentId); return uniqueName(base, n => names.includes(n)); }
  /** kind: PRIMITIVE_KINDS | 'empty' | 'group' | 'directional' | 'point' | 'spot' | 'camera' | 'audio' | 'particles' | 'scatter' | 'terrain' | 'fog-volume' | 'glass' | 'mirror' | 'model' */
  makeEntity(kind, { position, parent = null, asset = null, name = null } = {}) {
    const pos = position || this.placementPoint(), C = {};
    let nm = name;
    if (PRIMITIVE_KINDS.includes(kind)) { C.Mesh = Object.assign(defaultComponent('Mesh'), { primitive: kind }); C.Material = defaultComponent('Material'); nm = nm || kind[0].toUpperCase() + kind.slice(1); if (kind === 'plane') C.Material.props.doubleSided = true; }
    else switch (kind) {
      case 'empty': nm = nm || 'Empty'; break;
      case 'group': nm = nm || 'Group'; break;
      case 'directional': C.Light = Object.assign(defaultComponent('Light'), { kind: 'directional', intensity: 0.9, castShadow: true }); nm = nm || 'Directional Light'; break;
      case 'point': C.Light = Object.assign(defaultComponent('Light'), { kind: 'point' }); nm = nm || 'Point Light'; break;
      case 'spot': C.Light = Object.assign(defaultComponent('Light'), { kind: 'spot', intensity: 2, range: 15, castShadow: true }); nm = nm || 'Spot Light'; break;
      case 'camera': C.Camera = Object.assign(defaultComponent('Camera'), { primary: !Object.values(this.scene.entities).some(e => e.components.Camera) }); nm = nm || 'Camera'; break;
      case 'audio': C.Audio = Object.assign(defaultComponent('Audio'), { builtin: 'click' }); nm = nm || 'Audio Source'; break;
      case 'particles': C.Particles = defaultComponent('Particles'); nm = nm || 'Particle Emitter'; break;
      case 'terrain': C.Terrain = defaultComponent('Terrain'); C.Material = defaultComponent('Material'); C.Material.props = Object.assign(defaultMaterialProps(), { color: '#ffffff', vertexColors: true }); nm = nm || 'Terrain'; break;
      case 'fog-volume': C.FogVolume = defaultComponent('FogVolume'); nm = nm || '局所霧'; break;
      case 'scatter': C.Mesh = Object.assign(defaultComponent('Mesh'), { primitive: 'cone' }); C.Material = Object.assign(defaultComponent('Material'), { props: Object.assign(defaultMaterialProps(), { color: '#3f7a43' }) }); C.Scatter = defaultComponent('Scatter'); nm = nm || 'Scatter'; break;
      case 'ui-text': case 'ui-button': case 'ui-bar': case 'ui-panel': {
        const uiKind = kind.slice(3);
        C.ScreenUI = Object.assign(defaultComponent('ScreenUI'), { kind: uiKind, text: uiKind === 'text' ? 'テキスト' : uiKind === 'button' ? 'ボタン' : '' });
        if (uiKind === 'button') Object.assign(C.ScreenUI, { anchor: 'bottom-center', x: 0, y: -24, width: 180, height: 48, fontSize: 18, background: '#2f7fe0' });
        if (uiKind === 'bar') Object.assign(C.ScreenUI, { width: 220, height: 18, fontSize: 14, color: '#4ade80', background: '#1a212d', value: 0.7 });
        if (uiKind === 'panel') Object.assign(C.ScreenUI, { anchor: 'center', x: 0, y: 0, width: 320, height: 200, fontSize: 16, background: '#141a23', opacity: 0.85 });
        nm = nm || ({ text: 'UI Text', button: 'UI Button', bar: 'UI Bar', panel: 'UI Panel' })[uiKind]; break;
      }
      case 'glass': case 'mirror': {
        C.Mesh = Object.assign(defaultComponent('Mesh'), { primitive: 'plane' });
        C.Material = defaultComponent('Material');
        C.Material.props.surfaceType = kind; C.Material.props.doubleSided = true;
        if (kind === 'glass') C.Material.props.opacity = 0.32;
        nm = nm || (kind === 'glass' ? 'Glass' : 'Mirror'); break;
      }
      case 'model': C.Mesh = Object.assign(defaultComponent('Mesh'), { primitive: 'model', asset }); nm = nm || (this.assets.get(asset) ? this.assets.get(asset).name.replace(/\.[^.]+$/, '') : 'Model'); break;
      // 基盤: scene の物として置けて、プレビュー/Play でそのまま試せる
      case 'emitter': C.Emitter = defaultComponent('Emitter'); nm = nm || '発生器'; break;
      case 'beam': C.Beam = defaultComponent('Beam'); nm = nm || 'ビーム'; break;
      case 'clip': C.Mesh = Object.assign(defaultComponent('Mesh'), { primitive: 'cube' }); C.Material = Object.assign(defaultComponent('Material'), { props: Object.assign(defaultMaterialProps(), { color: '#7dd3fc' }) }); C.Clip = defaultComponent('Clip'); nm = nm || 'クリップ'; break;
      case 'constraint': C.Constraint = defaultComponent('Constraint'); nm = nm || '制約'; break;
      case 'state-graph': C.StateGraph = defaultComponent('StateGraph'); nm = nm || '状態グラフ'; break;
      case 'camera-rig': C.CameraRig = defaultComponent('CameraRig'); nm = nm || 'カメラ追従'; break;
      default: throw new Error('未知のオブジェクト種別: ' + kind);
    }
    const e = createEntity({ name: this._uniqueNameIn(parent, nm), position: pos, components: C });
    if (kind === 'directional') { e.rotation = [-50, -30, 0]; e.position = [pos[0], pos[1] + 5, pos[2]]; }
    if (kind === 'spot') { e.rotation = [-90, 0, 0]; e.position = [pos[0], pos[1] + 5, pos[2]]; }
    if (kind === 'scatter') { e.position = [pos[0], pos[1], pos[2]]; }
    if (kind === 'glass' || kind === 'mirror') { e.rotation = [90, 0, 0]; e.position = [pos[0], pos[1] + 1, pos[2]]; e.scale = [2.4, 1, 2.4]; }
    if (kind === 'fog-volume') { e.scale = [14, 5, 14]; e.position = [pos[0], pos[1] + 2, pos[2]]; } // 霧の塊として見える初期サイズ（大きさは scale）
    if (kind === 'emitter' || kind === 'beam' || kind === 'clip') e.position = [pos[0], pos[1] + 0.6, pos[2]];
    return e;
  }
  /** 関節チェーン: 根（クリップ付き）→関節1→関節2。トラック対象に関節を選んで曲げる。 */
  createJointChain() {
    const pos = this.placementPoint();
    const base = this.makeEntity('clip', { position: pos, name: '関節の根' });
    const mid = this.makeEntity('cube', { position: [0, 0.8, 0], parent: base.id, name: '関節1' });
    mid.parent = base.id; mid.scale = [0.3, 0.8, 0.3];
    const tip = this.makeEntity('cube', { position: [0, 0.8, 0], parent: mid.id, name: '関節2' });
    tip.parent = mid.id; tip.scale = [0.25, 0.8, 0.25];
    base.children = [mid.id]; mid.children = [tip.id];
    const list = this.scene.roots;
    this.execute(new AddEntitiesCommand([{ rootId: base.id, parent: null, index: list.length, entities: [base, mid, tip] }], '関節チェーンを追加'));
    this.select([base.id]);
    this.log.info('関節チェーンを作りました。クリップのトラック対象に関節1・関節2を選ぶと曲げられます。', 'foundation');
    return base;
  }
  create(kind, opts = {}) {
    const e = this.makeEntity(kind, opts), parent = opts.parent || null;
    const list = parent ? this.scene.entities[parent].children : this.scene.roots;
    this.execute(new AddEntitiesCommand([{ rootId: e.id, parent, index: list.length, entities: [e] }], e.name + ' を追加'));
    this.select([e.id]); return e;
  }
  instantiatePrefab(assetId, { position, parent = null } = {}) {
    const a = this.assets.get(assetId); if (!a || a.type !== 'prefab') return null;
    const cl = instantiatePrefabData(a.data), root = cl.entities[0]; root.parent = parent; root.name = this._uniqueNameIn(parent, a.name.replace(/\.[^.]+$/, '')); root.position = (position || this.placementPoint()).slice(); root.prefab = assetId;
    const list = parent ? this.scene.entities[parent].children : this.scene.roots;
    this.execute(new AddEntitiesCommand([{ rootId: cl.rootId, parent, index: list.length, entities: cl.entities }], root.name + ' を配置')); this.select([cl.rootId]); return root;
  }
  createPrefabFromSelection() {
    const id = this.primary; if (!id) return null; const data = makePrefabData(this.scene, id), a = this.assets.addPrefab(this.scene.entities[id].name, data);
    this.log.info('Prefab「' + a.name + '」を作成しました（Project > Prefabs）。', 'assets'); return a;
  }

  /* ---------------- 削除・複製・コピー ---------------- */
  deleteSelection() {
    const ids = this.topLevelSelection().filter(id => !this.isLocked(id)); if (!ids.length) { if (this.selection.length) this.log.warn('ロックされているため削除できません。', 'studio'); return; }
    const cmd = new RemoveEntitiesCommand(this.scene, ids, ids.length === 1 ? this.scene.entities[ids[0]].name + ' を削除' : ids.length + ' 個のオブジェクトを削除');
    this.execute(cmd); this.selection = []; this.emit('selection');
  }
  duplicateSelection() {
    const ids = this.topLevelSelection(); if (!ids.length) return; const snaps = [], newIds = [];
    for (const id of ids) {
      const e = this.scene.entities[id], cl = cloneSubtree(this.scene, id), root = cl.entities[0], list = siblingsOf(this.scene, id);
      root.name = this._uniqueNameIn(e.parent, e.name); snaps.push({ rootId: cl.rootId, parent: e.parent, index: list.indexOf(id) + 1, entities: cl.entities }); newIds.push(cl.rootId);
    }
    this.execute(new AddEntitiesCommand(snaps, ids.length + ' 個を複製')); this.select(newIds);
  }
  copySelection() {
    const ids = this.topLevelSelection(); if (!ids.length) return;
    this.clipboard = ids.map(id => { const s = snapshotSubtree(this.scene, id); return { rootId: s.rootId, entities: s.entities }; });
    this.log.info(ids.length + ' 個をコピーしました。', 'studio');
  }
  paste() {
    if (!this.clipboard || !this.clipboard.length) return; const parent = this.primary && this.scene.entities[this.primary] ? this.primary : null, snaps = [], newIds = [];
    for (const c of this.clipboard) {
      const cl = instantiatePrefabData(c), root = cl.entities[0]; root.parent = parent; root.name = this._uniqueNameIn(parent, root.name);
      const list = parent ? this.scene.entities[parent].children : this.scene.roots; snaps.push({ rootId: cl.rootId, parent, index: list.length + snaps.filter(s => s.parent === parent).length, entities: cl.entities }); newIds.push(cl.rootId);
    }
    this.execute(new AddEntitiesCommand(snaps, '貼り付け')); this.select(newIds);
  }

  /* ---------------- 親子関係 ---------------- */
  /** ids を newParent の index へ移動（ワールド変換は維持）。循環・ロックは拒否。 */
  reparent(ids, newParent, index = -1, name = '親子関係の変更') {
    const items = []; const sc = this.scene; ids = this.topLevelSelection(ids);
    for (const id of ids) {
      if (id === newParent || (newParent && isAncestor(sc, id, newParent))) { this.log.warn('自分自身または子孫の下へは移動できません。', 'studio'); continue; }
      const e = sc.entities[id], W = worldMatrix(sc, id), oldParent = e.parent, list = siblingsOf(sc, id), oldIndex = list.indexOf(id);
      const oldT = { position: e.position.slice(), rotation: e.rotation.slice(), scale: e.scale.slice() };
      let target = index; if (oldParent === (newParent || null) && target > oldIndex) target--;
      moveEntity(sc, id, newParent, target);
      const newIndex = siblingsOf(sc, id).indexOf(id); setWorldMatrix(sc, id, W);
      items.push({ id, oldParent, oldIndex, newParent: newParent || null, newIndex, oldT, newT: { position: e.position.slice(), rotation: e.rotation.slice(), scale: e.scale.slice() } });
      if (index >= 0) index = newIndex + 1;
    }
    if (!items.length) return; this.commitExecuted(new ReparentCommand(items, name)); this.notify({ kind: 'structure' });
  }
  groupSelection() {
    const ids = this.topLevelSelection(); if (!ids.length) return; const sc = this.scene;
    let c = [0, 0, 0]; for (const id of ids) { const p = worldTRS(sc, id).p; c = [c[0] + p[0], c[1] + p[1], c[2] + p[2]]; } c = c.map(v => v / ids.length);
    const first = sc.entities[ids[0]], parent = first.parent, g = createEntity({ name: this._uniqueNameIn(parent, 'Group'), position: parentWorldMatrixInv(sc, parent, c) });
    const list = parent ? sc.entities[parent].children : sc.roots, idx = list.indexOf(ids[0]);
    const add = new AddEntitiesCommand([{ rootId: g.id, parent, index: idx, entities: [g] }], 'グループ化');
    const group = new GroupCommand([add], 'グループ化'); add.do(this); this.notify({ kind: 'structure' });
    const before = this.undo.undoList.length; this.reparent(ids, g.id, -1, 'グループ化');
    const rep = this.undo.undoList.pop(); this.undo.emit('change'); // reparent の履歴を取り出してグループコマンドに束ねる
    if (rep) { group.commands.push(rep); } void before; this.commitExecuted(group); this.select([g.id]);
  }
  ungroupSelection() {
    const id = this.primary; if (!id) return; const e = this.scene.entities[id]; if (!e || !e.children.length) return;
    const kids = e.children.slice(), parent = e.parent, list = parent ? this.scene.entities[parent].children : this.scene.roots, idx = list.indexOf(id);
    this.reparent(kids, parent, idx + 1, 'グループ解除'); const rep = this.undo.undoList.pop(); this.undo.emit('change');
    const rem = new RemoveEntitiesCommand(this.scene, [id], 'グループ解除'); rem.do(this); this.notify({ kind: 'structure' });
    this.commitExecuted(new GroupCommand([rep, rem].filter(Boolean), 'グループ解除')); this.select(kids);
  }

  /**
   * 合体: 選択した物を1つの親の下へまとめる。形だけまとめ、面ごとの色・マテリアルは
   * 子ごとにそのまま残る（共通の1色に潰さない）。描画回数はマテリアルの数だけ残る。
   * くり抜き（subtract）/重なり（intersect）の形の演算は未実装で、ここでは行わない。
   */
  unionSelection() {
    const ids = this.topLevelSelection(); if (ids.length < 2) { this.log.warn('合体するには2つ以上選んでください。', 'studio'); return null; }
    this.groupSelection();
    const g = this.scene.entities[this.primary];
    if (g) {
      g.name = this._uniqueNameIn(g.parent, '合体');
      g.union = { colorMode: 'keep', op: 'union' };
      this.notify({ kind: 'structure' }); this.markDirty();
      this.log.info('合体しました。色とマテリアルは部品ごとに残っています（描画回数はマテリアルの数だけ残ります）。', 'studio');
    }
    return g || null;
  }
  /** 合体の共通色は明示的操作としてだけ行う（既定では色を残す）。 */
  setUnionCommonColor(id, color) {
    const g = this.scene.entities[id]; if (!g) return;
    const cmds = [];
    for (const cid of subtreeIds(this.scene, id)) {
      const e = this.scene.entities[cid];
      if (e && e.components.Material) cmds.push(new SetPathCommand({ kind: 'entity', id: cid }, 'components.Material.props.color', e.components.Material.props.color, color, { name: '合体の共通色' }));
    }
    if (cmds.length) { this.execute(new GroupCommand(cmds, '合体の共通色')); if (g.union) g.union.colorMode = 'common'; }
  }
  /**
   * 部品（Prefab）配置の差分上書きを記録する。今の姿勢とマテリアルの色を
   * prefabOverrides に残し、部品を直して反映しても上書きは残る。
   */
  recordPrefabOverrides(id = this.primary) {
    const e = this.scene.entities[id]; if (!e || !e.prefab) { this.log.warn('部品（Prefab）の配置を選んでください。', 'studio'); return null; }
    const overrides = { position: e.position.slice(), rotation: e.rotation.slice(), scale: e.scale.slice(), colors: {} };
    for (const cid of subtreeIds(this.scene, id)) {
      const x = this.scene.entities[cid];
      if (x && x.components.Material) overrides.colors[x.name] = x.components.Material.props.color;
    }
    this.setEntityPath([id], 'prefabOverrides', overrides, { name: '差分上書きを記録' });
    this.log.info('差分上書きを記録しました（' + Object.keys(overrides.colors).length + ' 色）。部品を直して反映しても残ります。', 'studio');
    return overrides;
  }
  /** 部品の最新データで配置を作り直し、記録した差分上書きを重ね直す。 */
  refreshPrefabInstance(id = this.primary) {
    const e = this.scene.entities[id]; if (!e || !e.prefab) { this.log.warn('部品（Prefab）の配置を選んでください。', 'studio'); return false; }
    const a = this.assets.get(e.prefab); if (!a || a.type !== 'prefab') { this.log.warn('部品データが見つかりません。', 'studio'); return false; }
    const parent = e.parent, list = siblingsOf(this.scene, id), index = list.indexOf(id);
    const overrides = e.prefabOverrides || { position: e.position.slice(), rotation: e.rotation.slice(), scale: e.scale.slice(), colors: {} };
    const name = e.name;
    const before = snapshotSubtree(this.scene, id);
    const apply = () => {
      const cl = instantiatePrefabData(a.data), root = cl.entities[0];
      root.parent = parent; root.name = name; root.prefab = e.prefab; root.prefabOverrides = overrides;
      root.position = overrides.position.slice(); root.rotation = overrides.rotation.slice(); root.scale = overrides.scale.slice();
      for (const x of cl.entities) if (x.components.Material && overrides.colors[x.name]) x.components.Material.props.color = overrides.colors[x.name];
      // 古い配置を消して新しい配置を同じ場所へ
      for (const cid of subtreeIds(this.scene, id)) delete this.scene.entities[cid];
      const lst = parent ? this.scene.entities[parent].children : this.scene.roots;
      const at = lst.indexOf(id); if (at >= 0) lst.splice(at, 1);
      for (const x of cl.entities) this.scene.entities[x.id] = x;
      lst.splice(Math.min(index, lst.length), 0, root.id);
      this.select([root.id]);
      return root.id;
    };
    const undoApply = () => {
      const cur = this.primary;
      if (cur && this.scene.entities[cur]) {
        for (const cid of subtreeIds(this.scene, cur)) delete this.scene.entities[cid];
        const lst = parent ? this.scene.entities[parent].children : this.scene.roots;
        const at = lst.indexOf(cur); if (at >= 0) lst.splice(at, 1);
      }
      for (const x of before.entities) this.scene.entities[x.id] = clone(x);
      const lst = parent ? this.scene.entities[parent].children : this.scene.roots;
      lst.splice(Math.min(index, lst.length), 0, before.rootId);
      this.select([before.rootId]);
    };
    this.execute(new FnCommand('部品を反映（差分上書きを保持）', () => { apply(); }, () => { undoApply(); }));
    this.log.info('部品の最新を反映しました。差分上書きは残っています。', 'studio');
    return true;
  }
  detachPrefab(id = this.primary) {
    const e = this.scene.entities[id]; if (!e || !e.prefab) return;
    this.setEntityPath([id], 'prefab', null, { name: '部品から切り離し' });
    this.log.info('部品から切り離しました。以後は普通の物として編集できます。', 'studio');
  }

  /* ---------------- コンポーネント ---------------- */
  addComponent(type, ids = this.selection) {
    const cmds = [];
    for (const id of ids) {
      const e = this.scene.entities[id]; if (!e || e.components[type]) continue; const c = defaultComponent(type);
      if (type === 'Camera') c.primary = !Object.values(this.scene.entities).some(x => x.components.Camera && x.components.Camera.primary);
      if (type === 'Mesh' && !e.components.Material) { cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.Material', undefined, defaultComponent('Material'), { name: 'Material を追加' })); }
      if (type === 'Terrain' && !e.components.Material) { const m = defaultComponent('Material'); m.props = Object.assign(defaultMaterialProps(), { color: '#ffffff', vertexColors: true }); cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.Material', undefined, m, { name: 'Material を追加' })); }
      cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.' + type, undefined, c, { name: type + ' を追加' }));
    }
    if (cmds.length) this.execute(new GroupCommand(cmds, type + ' を追加'));
  }
  removeComponent(type, ids = this.selection) {
    const cmds = []; for (const id of ids) { const e = this.scene.entities[id]; if (e && e.components[type]) cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.' + type, e.components[type], undefined, { name: type + ' を削除' })); }
    if (cmds.length) this.execute(new GroupCommand(cmds, type + ' を削除'));
  }
  rename(id, name) { name = String(name || '').trim(); if (name) this.setEntityPath([id], 'name', name, { name: '名前の変更' }); }
  toggleVisible(id) { const e = this.scene.entities[id]; this.setEntityPath([id], 'visible', !e.visible, { name: '表示切替' }); }
  toggleLocked(id) { const e = this.scene.entities[id]; this.setEntityPath([id], 'locked', !e.locked, { name: 'ロック切替' }); }
  /** 変換を直接書き込んだ後の履歴登録（ギズモ・Inspector のスクラブ等）。 */
  commitTransforms(before, name = '変形') {
    const items = []; for (const [id, b] of before) { const e = this.scene.entities[id]; if (!e) continue; const a = { position: e.position.slice(), rotation: e.rotation.slice(), scale: e.scale.slice() }; if (!deepEqual(a, b)) items.push({ id, before: b, after: a }); }
    if (items.length) this.commitExecuted(new TransformCommand(items, name));
  }
  snapshotTransforms(ids = this.selection) { const m = new Map(); for (const id of ids) { const e = this.scene.entities[id]; if (e) m.set(id, { position: e.position.slice(), rotation: e.rotation.slice(), scale: e.scale.slice() }); } return m; }

  focusSelection() { if (this.viewport) this.viewport.focusEntities(this.selection.length ? this.selection : null); }

  /* ---------------- アクション登録（メニュー・ショートカット・コマンドパレット共通） ---------------- */
  registerAction(a) { this.actions.set(a.id, a); this.emit('actions'); return () => { this.actions.delete(a.id); this.emit('actions'); }; }
  runAction(id) { const a = this.actions.get(id); if (!a) return; if (a.enabled && !a.enabled(this)) return; try { const r = a.run(this); if (r && r.catch) r.catch(e => this.log.error(a.label + ': ' + e.message, 'studio')); } catch (e) { this.log.error((a.label || id) + ': ' + e.message, 'studio'); console.error(e); } }

  engineInfo() { return engineInfo(); }
}

function parentWorldMatrixInv(sc, parentId, worldPos) {
  if (!parentId) return worldPos; const inv = mInvert(worldMatrix(sc, parentId)); return inv ? mPoint(inv, worldPos) : worldPos;
}

export { mDecompose, mMul, mCompose, eulerToQuat, quatToEuler, FnCommand, FORMAT_VERSION, PROJECT_FORMAT, getEntity, subtreeIds, parentWorldMatrix };
