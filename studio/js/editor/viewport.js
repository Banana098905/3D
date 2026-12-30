/*
 * Viewport: 編集用の 3D ビュー。MASSIVE ENGINE のインスタンスを 1 つ持ち、シーンデータを SceneInstance で表示する。
 *
 *  操作: 右ドラッグ=視点回転（押している間 W/A/S/D/Q/E で移動）、中ドラッグ=パン、ホイール=ズーム、Alt+左ドラッグ=回転、
 *        F=フォーカス、左クリック=選択（Shift/Ctrl で追加/切替）、空白ドラッグ=矩形選択、ギズモのドラッグ=変形。
 *  描画: 3D はエンジン（グリッド・軸も 3D ノード）、ギズモ・選択枠・アイコン・コライダー表示は 2D オーバーレイ canvas。
 *  編集ビューには物理世界を作らない（コライダーはデータから描画するだけ）。物理は Play で動く。
 */
import { touchPointer } from './viewport-touch.js?v=2026-12-30-bootfix3';
import { ME } from '../core/engine-loader.js?v=2026-12-30-bootfix3';
import { SceneInstance } from '../core/scene-builder.js?v=2026-12-30-bootfix3';
import { EnvironmentController } from '../core/environment.js?v=2026-12-30-bootfix3';
import { TerrainSystem } from '../core/terrain-system.js?v=2026-12-30-bootfix3';
import { PhysicsBinding } from '../core/physics-builder.js?v=2026-12-30-bootfix3';
import { TerrainEditCommand, SetPathCommand } from '../core/commands.js?v=2026-12-30-bootfix3';
import { clone } from '../core/util.js?v=2026-12-30-bootfix3';
import { normalizeTerrainComponent, applyTerrainBrush, sampleTerrainHeight } from '../core/terrain-patch.js?v=2026-12-30-bootfix3';
import { worldMatrix, forEachEntity, PRIMITIVE_KINDS } from '../core/document.js?v=2026-12-30-bootfix3';
import { mDecompose, mPoint, mDir, mInvert, rotateVec, v3, rayPlane, DEG, snap as snapv } from '../core/mathx.js?v=2026-12-30-bootfix3';
import { Gizmo } from './gizmo.js?v=2026-12-30-bootfix3';
import { EffectEmitters } from '../core/effects.js?v=2026-12-30-bootfix3';
import { AnimationPlayer } from '../core/animations.js?v=2026-12-30-bootfix3';
import { ScreenUIOverlay } from '../core/screen-ui.js?v=2026-12-30-bootfix3';
import { FoundationRuntime } from '../core/foundation-runtime.js?v=2026-12-30-bootfix3';
import { playBuiltinPreview } from '../core/sounds.js?v=2026-12-30-bootfix3';
import { findSpawn, buildWalkColliders, checkSpawnClear, WalkController } from '../core/walk-explore.js?v=2026-12-30-bootfix3';
import { estimateScenePerf, summarizeMeasuredPerf } from '../core/publish-check.js?v=2026-12-30-bootfix3';
import { attachWalkTouch, isTouchDevice } from '../runtime/walk-touch.js?v=2026-12-30-bootfix3';

const SHOW_DEFAULT = { grid: true, axes: true, icons: true, localAxes: true, colliders: false, joints: false, bodyInfo: false, wireframe: false, sceneLights: true, stats: true };

export class Viewport {
  constructor(studio, host) {
    this.studio = studio; this.host = host; this.show = Object.assign({}, SHOW_DEFAULT, studio.prefs.viewShow || {});
    this.engine = null; this.instance = null; this.env = null; this.terrain = null; this.gizmo = new Gizmo(this); this.cameraView = null;
    this.markers = []; this.keys = new Set(); this._overlayDirty = true; this._lightsDirty = true; this._lastCamKey = ''; this._drag = null; this._brush = null; this.hoverBrush = null; this.hoverPatch = null; this._scatterQueue = new Set();
    this.w = 1; this.h = 1; this._statsT = 0; this.paused = false; this.walkPreview = null; this._walkKeys = new Set(); this._walkTouch = null; this._perfEstimate = null; this.effects = null; this.animations = null; this._animDt = 0; this.screenUI = null; this.foundation = null;
  }
  get height() { return this.host.clientHeight || 1; }
  get width() { return this.host.clientWidth || 1; }

  /* ---------------- 初期化 ---------------- */
  init() {
    const ME_ = ME(), st = this.studio;
    this.canvas = document.createElement('canvas'); this.canvas.style.cssText = 'width:100%;height:100%;display:block;outline:none'; this.canvas.tabIndex = 0;
    this.overlay = document.createElement('canvas'); this.overlay.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none'; this.octx = this.overlay.getContext('2d');
    this.statsEl = document.createElement('div'); this.statsEl.className = 'vp-stats'; this.host.style.position = 'relative'; this.host.append(this.canvas, this.overlay, this.statsEl);
    this.screenUI = new ScreenUIOverlay(this.host, { edit: true,
      onSelect: (id, ev) => { if (ev && (ev.ctrlKey || ev.metaKey || ev.shiftKey)) st.select([id], 'toggle'); else if (!st.selection.includes(id)) st.select([id]); },
      onMove: (id, x, y, commit) => { const e = st.scene.entities[id]; if (!e || !e.components.ScreenUI) return; this._uiDragging = !commit; st.setEntityPath([id], 'components.ScreenUI', Object.assign({}, e.components.ScreenUI, { x, y }), { name: '画面UIを移動', mergeKey: 'screenui.move' }); } });
    // スマホ／軽量モードでは描画負荷を落とす（iOS Safari のタブ落ち対策）。
    // 環境パネルの品質設定は environment.js 側でも上限を掛ける。
    const lightBoot = !!st.safeBoot || (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) || (typeof innerWidth !== 'undefined' && innerWidth < 820);
    this.lightBoot = lightBoot;
    this.engine = ME_.create({ canvas: this.canvas, controls: { distance: 14 }, defaultLights: false, antialias: !lightBoot, quality: lightBoot ? 'low' : 'medium', maxPixelRatio: lightBoot ? 1 : 1.5, background: '#1b2a3d', autoStart: true, onError: e => st.log.error((e && e.message) || String(e), 'engine') });
    this.controls = this.engine.controls; this.controls.detach(); this.controls.maxPitch = 1.55; this.controls.minPitch = -1.55; this.controls.minDistance = 0.1;
    this.helpers = new ME_.Group('EditorHelpers'); this.engine.scene.add(this.helpers);
    this.headAmbient = new ME_.AmbientLight(0xffffff, 0.35); this.headSun = new ME_.DirectionalLight(0xffffff, 0.85, { castShadow: false }); this.helpers.add(this.headAmbient); this.helpers.add(this.headSun);
    this.terrain = new TerrainSystem({ engine: this.engine, getDoc: () => st.scene.terrain, rigid: null, onWarn: m => st.log.warn(m, 'terrain') }); st.terrain = this.terrain;
    this.effects = new EffectEmitters({ ParticleSystem: ME_.ParticleSystem, addMesh: m => this.engine.add(m), addSystem: ps => this.engine.addSystem(ps), getNode: id => this.instance && this.instance.getNode(id), onWarn: m => st.log.warn(m, 'effect') });
    this.animations = new AnimationPlayer({ getNode: id => this.instance && this.instance.getNode(id) });
    this.foundation = new FoundationRuntime({ ME: ME_, engine: this.engine, mode: 'edit',
      getNode: id => this.instance && this.instance.getNode(id),
      getContent: id => this.instance ? this.instance.contentNodes(id) : [],
      assets: st.assets,
      getInputKeys: () => this.keys,
      onWarn: m => st.log.warn(m, 'foundation'),
      onEvent: ev => { st.log.info('基盤イベント: ' + ev.name + (ev.type === 'state' ? '（状態）' : ''), 'foundation'); if (ev.sound) playBuiltinPreview(ev.sound, 0.9); st.emit('foundationEvent', ev); },
      applyPost: post => this._applyFoundationPost(post) });
    st.foundation = this.foundation;
    this._rect = this.host.getBoundingClientRect(); this._bind(); this.rebuildGrid(); this.onSceneChanged();
    this.engine.addUpdate(dt => this._update(dt)); this.engine.on('beforeRender', () => this._beforeRender()); this.engine.on('afterRender', () => this._afterRender());
    st.on('change', c => this._onChange(c)); st.on('scene', () => this.onSceneChanged()); st.on('selection', () => { this.requestOverlay(); if (this.screenUI) this.screenUI.sync(st.scene, st.selection); }); st.on('tool', () => { this.requestOverlay(); if (st.tool !== 'terrain') { this.hoverBrush = null; this.hoverPatch = null; } });
    st.on('prefs', k => { if (k === 'gridSize' || k === 'gridExtent') this.rebuildGrid(); });
    st.viewport = this; return this;
  }

  /* ---------------- シーンとの同期 ---------------- */
  onSceneChanged() {
    const st = this.studio, ME_ = ME();
    if (this.env) this.env.dispose(); if (this.instance) this.instance.dispose();
    this.instance = new SceneInstance({ engine: this.engine, scene: st.scene, assets: st.assets, mode: 'edit', wireframe: this.show.wireframe, heightAt: (x, z) => this.terrain.heightAt(x, z), onWarn: m => st.log.warn(m, 'scene') });
    this.terrain.sync(); this.instance.build();
    this.env = new EnvironmentController(this.engine, this.instance, { onWarn: m => st.log.warn(m, 'environment') }); this.env.apply(st.scene.environment);
    const c = st.scene.editor && st.scene.editor.camera; if (c) { this.controls.target.set(c.target); this.controls.distance = c.distance; this.controls.yaw = c.yaw; this.controls.pitch = c.pitch; }
    this.controls.update(); this.cameraView = null; this._applyLightMode(); this._lightsDirty = true; this.requestOverlay(); void ME_;
    if (this.effects) this.effects.sync(st.scene);
    if (this.animations) { this.animations.reset(); this.animations.sync(st.scene); }
    if (this.foundation) { this.foundation.reset(); this.foundation.sync(st.scene); }
    if (this.screenUI) this.screenUI.sync(st.scene, st.selection);
    try { this._perfEstimate = estimateScenePerf(st.scene, st.project ? st.project.assets : {}); } catch (_) { this._perfEstimate = null; }
    if (this.walkPreview) this._refreshWalkColliders();
  }
  storeCameraInScene() {
    const sc = this.studio.scene; if (!sc || !this.controls) return; sc.editor = sc.editor || {};
    sc.editor.camera = { target: Array.from(this.controls.target), distance: this.controls.distance, yaw: this.controls.yaw, pitch: this.controls.pitch };
  }
  _onChange(c) {
    const inst = this.instance, st = this.studio; if (!inst) return;
    if (c.kind === 'structure') { inst.syncStructure(); this.env.refreshLights(); this._applyLightMode(); this._lightsDirty = true; }
    else if (c.kind === 'entities') {
      let lightChanged = false;
      for (const id of c.ids) {
        const e = st.scene.entities[id]; if (!e) continue; const asp = c.aspects || [];
        if (asp.includes('component')) { inst.rebuildEntity(id); if (e.components.Light) lightChanged = true; inst.syncTransform(id); inst.syncVisibility(id); }
        else { if (asp.includes('transform')) { inst.syncTransform(id); if (this._hasScatter(id)) this._scatterQueue.add(id); } if (asp.includes('meta')) { inst.syncVisibility(id); const g = inst.getNode(id); if (g) g.name = e.name; } }
      }
      if (lightChanged) { this.env.refreshLights(); this._applyLightMode(); } this._lightsDirty = true;
    } else if (c.kind === 'scene') {
      const p = String(c.path || '');
      if (p.startsWith('environment')) this.env.apply(st.scene.environment);
      else if (p.startsWith('terrain')) { this.terrain.sync(); if (p === 'terrain') this.terrain.setJournal(st.scene.terrain.edits); this.rebuildScatters(); }
    } else if (c.kind === 'asset') {
      for (const e of Object.values(st.scene.entities)) { const M = e.components.Material; if (M && (M.asset === c.id || (M.props && (M.props.map === c.id || M.props.normalMap === c.id))) || (e.components.Mesh && e.components.Mesh.asset === c.id)) inst.rebuildEntity(e.id); }
      if (this.foundation) { this.foundation.reset(); this.foundation.sync(st.scene); }
    } else if (c.kind === 'terrainEdit') this.rebuildScatters();
    if (this.effects && (c.kind === 'structure' || c.kind === 'entities')) this.effects.sync(st.scene);
    if (this.animations && (c.kind === 'structure' || c.kind === 'entities')) this.animations.sync(st.scene);
    if (this.foundation && (c.kind === 'structure' || c.kind === 'entities' || c.kind === 'scene')) { this.foundation.sync(st.scene); if (c.kind === 'entities') this.foundation._bases.clear(); }
    if (this.screenUI && !this._uiDragging && (c.kind === 'structure' || c.kind === 'entities')) this.screenUI.sync(st.scene, st.selection);
    if (this.walkPreview && (c.kind === 'structure' || c.kind === 'entities')) this._refreshWalkColliders();
    this.requestOverlay();
  }
  _hasScatter(id) { const st = this.studio; for (let e = st.scene.entities[id]; e; e = e.parent ? st.scene.entities[e.parent] : null) if (e.components.Scatter) return true; return false; }
  /** Scatter（地形スナップ付き）を作り直す。地形編集や地形設定の変更の後に使う。 */
  rebuildScatters() { for (const e of Object.values(this.studio.scene.entities)) if (e.components.Scatter) this.instance.rebuildEntity(e.id); }
  _applyLightMode() {
    const st = this.studio; let any = false; forEachEntity(st.scene, e => { if (e.components.Light && e.visible) any = true; });
    const useScene = this.show.sceneLights && any; this.instance.setLightsEnabled(useScene); this.headSun.visible = !useScene; this.headAmbient.visible = !useScene;
    this.env.ambient.visible = true;
  }

  /* ---------------- 表示設定 ---------------- */
  setShow(key, v) {
    this.show[key] = v; this.studio.prefs.viewShow = Object.assign({}, this.show); this.studio.savePrefs();
    if (key === 'wireframe') this.instance.setWireframe(v); if (key === 'sceneLights') this._applyLightMode(); if (key === 'grid') this.gridRoot.visible = v; if (key === 'axes') this.axesRoot.visible = v;
    this.requestOverlay(); this.studio.emit('viewshow', key);
  }
  rebuildGrid() {
    const ME_ = ME(), p = this.studio.prefs; if (this.gridRoot) { this.gridRoot.removeFromParent(); } if (this.axesRoot) this.axesRoot.removeFromParent();
    const step = Math.max(0.05, p.gridSize), ext = Math.max(10, p.gridExtent), n = Math.min(400, Math.round(ext / step));
    this.gridRoot = new ME_.Group('Grid'); const mat = new ME_.Material({ color: [0.32, 0.36, 0.44], unlit: true }), mat2 = new ME_.Material({ color: [0.45, 0.5, 0.6], unlit: true });
    const g1 = new ME_.Mesh(ME_.Geometry.grid(n * step, n), mat, { name: 'grid' }), g2 = new ME_.Mesh(ME_.Geometry.grid(n * step, Math.max(1, Math.round(n / 10))), mat2, { name: 'grid10' });
    this.gridRoot.add(g1); this.gridRoot.add(g2); this.gridRoot.visible = this.show.grid; this.helpers.add(this.gridRoot);
    this.axesRoot = new ME_.Group('Axes'); const mk = (a, b, col) => { const m = new ME_.Mesh(new ME_.Geometry({ positions: [a[0], a[1], a[2], b[0], b[1], b[2]], indices: [0, 1], mode: 'lines' }), new ME_.Material({ color: col, unlit: true })); this.axesRoot.add(m); };
    mk([-ext, 0, 0], [ext, 0, 0], [0.9, 0.25, 0.25]); mk([0, 0, -ext], [0, 0, ext], [0.25, 0.4, 0.95]); mk([0, 0, 0], [0, ext / 4, 0], [0.3, 0.85, 0.35]);
    this.axesRoot.visible = this.show.axes; this.helpers.add(this.axesRoot);
  }

  /* ---------------- 座標・レイ ---------------- */
  project(p) {
    const m = this.engine.camera.viewProjection, x = p[0], y = p[1], z = p[2], w = m[3] * x + m[7] * y + m[11] * z + m[15]; if (w <= 1e-6) return null;
    const cx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w, cy = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, r = this._rect;
    return [(cx * 0.5 + 0.5) * r.width, (1 - (cy * 0.5 + 0.5)) * r.height, w];
  }
  rayAt(cx, cy) { const r = this.engine.screenRay(cx, cy); return { o: Array.from(r.origin), d: Array.from(r.direction) }; }
  cameraQuat() { return Array.from(this.engine.camera.quaternion); }
  requestOverlay() { this._overlayDirty = true; }

  pickAt(cx, cy) {
    const r = this.host.getBoundingClientRect(), lx = cx - r.left, ly = cy - r.top; let best = null, bd = 16;
    if (this.show.icons) for (const m of this.markers) { const d = Math.hypot(m.x - lx, m.y - ly); if (d < bd && !this.studio.isLocked(m.id)) { bd = d; best = m.id; } }
    if (best) return { id: best, marker: true };
    const hit = this.engine.pick(cx, cy, { filter: n => !!n.userData.studioId && !n.userData.noPick });
    if (hit) { const id = this.instance.entityIdFromNode(hit.object); if (id && !this.studio.isLocked(id)) return { id, point: hit.point, distance: hit.distance }; }
    return null;
  }
  groundPoint(cx, cy) {
    const ray = this.rayAt(cx, cy), h = this.engine.pick(cx, cy, { filter: n => !!n.userData.studioId && !n.userData.noPick });
    let p = null, dist = Infinity; if (h) { p = Array.from(h.point); dist = h.distance; }
    if (this.terrain.active) { const t = this.terrain.raycast(ray.o, ray.d); if (t && t.distance < dist) { p = t.point; dist = t.distance; } }
    if (!p) { const t = rayPlane(ray.o, ray.d, [0, 0, 0], [0, 1, 0]); if (t !== null && t > 0 && t < 5000) p = v3.add(ray.o, v3.scale(ray.d, t)); }
    if (!p) p = Array.from(this.controls.target);
    const sn = this.studio.prefs.snap; if (sn.enabled) p = [snapv(p[0], sn.move), p[1], snapv(p[2], sn.move)];
    return p;
  }
  placementPoint() { const r = this.host.getBoundingClientRect(); return this.groundPoint(r.left + r.width / 2, r.top + r.height / 2); }

  /* ---------------- 歩行プレビュー（編集画面で一人称で歩く） ---------------- */
  _walkTerrainH() { return this.terrain && this.terrain.active ? (x, z) => this.terrain.heightAt(x, z) : null; }
  _refreshWalkColliders() {
    if (!this.walkPreview) return;
    this.walkPreview.setColliders(buildWalkColliders(this.studio.scene, { boundsOf: id => this.instance.localBounds(id) }));
  }
  /** 開始位置から歩行プレビュー開始。戻り値 { spawn, warnings[] }。Esc / stopWalkPreview() で終了。 */
  startWalkPreview() {
    const st = this.studio;
    const colliders = buildWalkColliders(st.scene, { boundsOf: id => this.instance.localBounds(id) });
    const spawn = findSpawn(st.scene);
    const warnings = checkSpawnClear(st.scene, colliders, this._walkTerrainH()).problems;
    if (spawn.source === 'camera' || spawn.source === 'origin') warnings.push('開始位置が置かれていないため、' + (spawn.source === 'camera' ? 'カメラの足元' : '原点付近') + 'から歩き始めます。「開始位置」を置くと固定できます。');
    this.walkPreview = new WalkController({ spawn, colliders, terrainHeightAt: this._walkTerrainH() });
    this._walkInput = { moveX: 0, moveY: 0, run: false, jump: false, lookDX: 0, lookDY: 0 };
    this._walkKeys.clear(); this.cameraView = null;
    if (isTouchDevice() && !this._walkTouch) this._walkTouch = attachWalkTouch(this.host, s2 => { this._walkInput = Object.assign({}, s2); });
    if (this.canvas) this.canvas.focus();
    this.requestOverlay();
    st.emit('walkPreview', true);
    return { spawn, warnings };
  }
  stopWalkPreview() {
    if (!this.walkPreview) return;
    this.walkPreview = null; this._walkKeys.clear();
    if (this._walkTouch) { this._walkTouch.dispose(); this._walkTouch = null; }
    this.controls.update(); this.requestOverlay();
    this.studio.emit('walkPreview', false);
  }
  toggleWalkPreview() { return this.walkPreview ? (this.stopWalkPreview(), null) : this.startWalkPreview(); }
  /** 重さの実測: ms の間 engine.getStats() を集める。戻り値はサンプル配列（実測）。 */
  measurePerf(ms = 2000) {
    const samples = [], t0 = performance.now();
    return new Promise(resolve => {
      const tick = () => {
        try { const s2 = this.engine.getStats(); samples.push({ fps: s2.fps, drawCalls: s2.drawCalls, triangles: s2.triangles }); } catch (_) { /* 実測できない時は入れない */ }
        if (performance.now() - t0 < ms) setTimeout(tick, 100); else resolve(samples);
      };
      tick();
    });
  }
  measuredPerf(samples) { return summarizeMeasuredPerf(samples); }

  /* ---------------- カメラ ---------------- */
  focusEntities(ids) {
    const st = this.studio; let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], any = false;
    const list = ids && ids.length ? ids : Object.keys(st.scene.entities);
    for (const id of list) {
      const e = st.scene.entities[id]; if (!e) continue; const W = worldMatrix(st.scene, id), b = this.instance.localBounds(id);
      const pts = b ? [0, 1, 2, 3, 4, 5, 6, 7].map(i => mPoint(W, [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]])) : [mPoint(W, [0, 0, 0])];
      for (const p of pts) { any = true; for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); } }
    }
    if (!any) { min = [-5, 0, -5]; max = [5, 2, 5]; }
    const c = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], r = Math.max(0.5, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
    this.controls.frame(c, r); this.requestOverlay();
  }
  setView(name) {
    const c = this.controls, P = Math.PI, v = { top: [0, 1.55], bottom: [0, -1.55], front: [0, 0], back: [P, 0], right: [P / 2, 0], left: [-P / 2, 0], persp: [0.68, 0.45] }[name]; if (!v) return;
    c.yaw = v[0]; c.pitch = v[1]; c.update(); this.requestOverlay();
  }
  toggleCameraView() {
    if (this.cameraView) { this.cameraView = null; this.controls.update(); this.requestOverlay(); return; }
    const st = this.studio; let id = st.selection.find(i => st.scene.entities[i] && st.scene.entities[i].components.Camera);
    if (!id) id = Object.keys(st.scene.entities).find(i => st.scene.entities[i].components.Camera && st.scene.entities[i].components.Camera.primary) || Object.keys(st.scene.entities).find(i => st.scene.entities[i].components.Camera);
    if (!id) { st.log.warn('カメラ視点: シーンに Camera がありません（GameObject > Camera で追加）。', 'viewport'); return; }
    this.cameraView = id; this.requestOverlay();
  }

  /* ---------------- 入力 ---------------- */
  _bind() {
    const h = this.host, on = (t, ty, fn, o) => t.addEventListener(ty, fn, o);
    const via = (type, mouse) => e => { if (e.pointerType === 'touch') touchPointer(this, e, type); else { if (type === 'down' || type === 'move') this.gizmo.touch = false; mouse(e); } };
    on(h, 'pointerdown', via('down', e => this._down(e))); on(h, 'pointermove', via('move', e => this._move(e))); on(h, 'pointerup', via('up', e => this._up(e))); on(h, 'pointercancel', via('cancel', e => this._up(e, true)));
    on(h, 'wheel', e => { e.preventDefault(); if (this.cameraView) return; this.controls.zoom(e.deltaY > 0 ? 1.12 : 1 / 1.12); this.controls.update(); this.requestOverlay(); }, { passive: false });
    on(h, 'contextmenu', e => e.preventDefault());
    on(h, 'dragover', e => { const t = e.dataTransfer && e.dataTransfer.types; if (t && (t.includes('application/x-studio-create') || t.includes('application/x-studio-asset'))) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    on(h, 'drop', e => this._drop(e));
    on(window, 'keydown', e => {
      if (this.walkPreview) {
        const tg = e.target;
        if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.tagName === 'SELECT' || tg.isContentEditable)) return;
        if (e.code === 'Escape') { this.stopWalkPreview(); return; }
        this._walkKeys.add(e.code);
        if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
        return;
      }
      if (this._drag && this._drag.kind === 'orbit-fly') this.keys.add(e.code);
    });
    on(window, 'keyup', e => { this.keys.delete(e.code); this._walkKeys.delete(e.code); });
    on(window, 'blur', () => { this.keys.clear(); this._walkKeys.clear(); });
  }
  _down(e) {
    if (this.paused) return; this.canvas.focus();
    if (this.walkPreview) { this._drag = { kind: 'walk-look', sx: e.clientX, sy: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false, id: e.pointerId }; try { this.host.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ } return; } const st = this.studio; this.host.setPointerCapture(e.pointerId); this._rect = this.host.getBoundingClientRect();
    const lx = e.clientX - this._rect.left, ly = e.clientY - this._rect.top, base = { sx: e.clientX, sy: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, id: e.pointerId };
    if (this.cameraView) { this._drag = { kind: 'none', ...base }; return; }
    if (e.button === 1) { this._drag = { kind: 'pan', ...base }; e.preventDefault(); return; }
    if (e.button === 2) { this._drag = { kind: 'orbit-fly', ...base, button: 2 }; return; }
    if (e.button !== 0) return;
    if (e.altKey) { this._drag = { kind: 'orbit', ...base }; return; }
    if (st.tool === 'terrain') { this._startBrush(e, base); return; }
    const hit = this.gizmo.hitTest(lx, ly);
    if (hit && this.gizmo.begin(hit, e.clientX, e.clientY)) { this._drag = { kind: 'gizmo', ...base }; return; }
    const tool = st.plugins && st.plugins.activeTool; if (tool && tool.onPointerDown && tool.onPointerDown(e, this)) { this._drag = { kind: 'plugin', ...base }; return; }
    this._drag = { kind: 'select', ...base, pick: this.pickAt(e.clientX, e.clientY) };
  }
  _move(e) {
    this._rect = this.host.getBoundingClientRect(); const d = this._drag, lx = e.clientX - this._rect.left, ly = e.clientY - this._rect.top, st = this.studio;
    if (!d) {
      if (!this.cameraView && this.gizmo.active) this.gizmo.setHover(this.gizmo.hitTest(lx, ly));
      if (st.tool === 'terrain') this._brushHover(e);
      return;
    }
    const dx = e.clientX - d.lastX, dy = e.clientY - d.lastY; d.lastX = e.clientX; d.lastY = e.clientY;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.moved = true;
    const c = this.controls;
    switch (d.kind) {
      case 'orbit': case 'orbit-fly': if (d.moved) { c.rotate(dx, dy); c.update(); this.requestOverlay(); } break;
      case 'walk-look': if (this.walkPreview) this.walkPreview.look(dx * 2.2, dy * 2.2); this.requestOverlay(); break;
      case 'pan': c.pan(dx, dy); c.update(); this.requestOverlay(); break;
      case 'gizmo': this.gizmo.move(e.clientX, e.clientY, e.ctrlKey || e.metaKey); break;
      case 'select': this.requestOverlay(); break;
      case 'brush': this._brushMove(e); break;
      case 'plugin': { const t = st.plugins && st.plugins.activeTool; if (t && t.onPointerMove) t.onPointerMove(e, this); break; }
      default: break;
    }
  }
  _up(e, cancel = false) {
    const d = this._drag; if (!d) return; this._drag = null; try { this.host.releasePointerCapture(d.id); } catch (_) { /* 既に解放済み */ }
    const st = this.studio;
    switch (d.kind) {
      case 'gizmo': this.gizmo.end(cancel); break;
      case 'brush': this._endBrush(d); break;
      case 'orbit-fly': if (!d.moved && !cancel) { const pk = this.pickAt(e.clientX, e.clientY); if (pk && !st.selection.includes(pk.id)) st.select([pk.id]); st.emit('viewportContext', { x: e.clientX, y: e.clientY, entityId: pk ? pk.id : null }); } this.keys.clear(); break;
      case 'select':
        if (cancel) break;
        if (!d.moved) { const mode = d.ctrl || d.shift ? 'toggle' : 'set'; if (d.pick) st.select([d.pick.id], mode); else if (mode === 'set') st.select([]); }
        else this._marquee(d, e);
        this.requestOverlay(); break;
      case 'plugin': { const t = st.plugins && st.plugins.activeTool; if (t && t.onPointerUp) t.onPointerUp(e, this); break; }
      default: break;
    }
  }
  _marquee(d, e) {
    const r = this.host.getBoundingClientRect(), x0 = Math.min(d.sx, e.clientX) - r.left, x1 = Math.max(d.sx, e.clientX) - r.left, y0 = Math.min(d.sy, e.clientY) - r.top, y1 = Math.max(d.sy, e.clientY) - r.top, st = this.studio, ids = [];
    this._rect = r;
    for (const [id, g] of this.instance.nodes) {
      const ent = st.scene.entities[id]; if (!ent || !ent.visible || st.isLocked(id)) continue; const m = g.updateWorldMatrix(), p = this.project([m[12], m[13], m[14]]);
      if (p && p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1) ids.push(id);
    }
    st.select(ids, d.ctrl || d.shift ? 'add' : 'set');
  }

  /* ---------------- 地形ブラシ（置ける地形 / 大きなストリーミング地形 共通） ---------------- */
  _brushPoint(e) { if (!this.terrain.active) return null; const ray = this.rayAt(e.clientX, e.clientY), t = this.terrain.raycast(ray.o, ray.d); return t ? t.point : null; }
  /** ポインタの下にある置ける地形 { id, local:[x,z], point }。無ければ null。 */
  _patchAt(e, onlyId = null) {
    const st = this.studio;
    const hit = this.engine.pick(e.clientX, e.clientY, { filter: n => !!n.userData.studioId && !n.userData.noPick });
    if (hit) {
      const id = this.instance.entityIdFromNode(hit.object), ent = id && st.scene.entities[id];
      if (ent && ent.components.Terrain && (!onlyId || id === onlyId)) {
        const inv = mInvert(worldMatrix(st.scene, id));
        if (inv) { const lp = mPoint(inv, Array.from(hit.point)); return { id, local: [lp[0], lp[2]], point: Array.from(hit.point) }; }
      }
      if (!onlyId) return null; // 他の物の下にある地形は彫らない
    }
    if (!onlyId) return null;
    // ドラッグ中にメッシュから外れたら、地形のローカル平面との交点で続ける
    const ent = st.scene.entities[onlyId]; if (!ent || !ent.components.Terrain) return null;
    const inv = mInvert(worldMatrix(st.scene, onlyId)); if (!inv) return null;
    const ray = this.rayAt(e.clientX, e.clientY), o = mPoint(inv, ray.o), d = mDir(inv, ray.d);
    if (Math.abs(d[1]) < 1e-6) return null;
    const t = -o[1] / d[1]; if (t < 0) return null;
    const comp = normalizeTerrainComponent(ent.components.Terrain), half = comp.size / 2 + comp.brush.radius;
    const lx = o[0] + d[0] * t, lz = o[2] + d[2] * t;
    if (Math.abs(lx) > half || Math.abs(lz) > half) return null;
    const local = [Math.max(-comp.size / 2, Math.min(comp.size / 2, lx)), Math.max(-comp.size / 2, Math.min(comp.size / 2, lz))];
    return { id: onlyId, local, point: mPoint(worldMatrix(st.scene, onlyId), [local[0], sampleTerrainHeight(comp, local[0], local[1]), local[1]]) };
  }
  _brushHover(e) {
    const patch = this._patchAt(e);
    this.hoverPatch = patch; this.hoverBrush = patch ? null : this._brushPoint(e);
    this.requestOverlay();
  }
  _startBrush(e, base) {
    const st = this.studio, patch = this._patchAt(e);
    if (patch) {
      const ent = st.scene.entities[patch.id];
      ent.components.Terrain = normalizeTerrainComponent(ent.components.Terrain);
      if (!st.selection.includes(patch.id)) st.select([patch.id]);
      this._drag = { kind: 'brush', ...base, patchId: patch.id, before: clone(ent.components.Terrain), lastLocal: null, lastT: 0 };
      this._patchApply(patch, e.shiftKey);
      return;
    }
    if (!this.terrain.active) {
      const anyPatch = Object.values(st.scene.entities).some(x => x.components.Terrain);
      st.log.warn(anyPatch ? '筆は地形の上でドラッグしてください。' : '地形がありません。GameObject > 地形（筆で盛る・削る）で置くか、Terrain > 大きな地形を作成 を実行してください。', 'terrain');
      return;
    }
    const p = this._brushPoint(e); this._drag = { kind: 'brush', ...base, n0: st.scene.terrain.edits.length, lastP: null, lastT: 0 }; if (p) this._brushApply(p, e.shiftKey);
  }
  _patchApply(patch, invert) {
    const d = this._drag, st = this.studio, ent = st.scene.entities[patch.id];
    if (!ent || !ent.components.Terrain) return;
    applyTerrainBrush(ent.components.Terrain, patch.local[0], patch.local[1], invert);
    this.instance.rebuildEntity(patch.id);
    d.lastLocal = patch.local; d.lastT = performance.now(); this.hoverPatch = patch; this.hoverBrush = null; this.requestOverlay();
  }
  _brushApply(p, invert) {
    const d = this._drag, st = this.studio, b = st.scene.terrain.brush;
    this.terrain.applyBrush(p[0], p[2], b, invert); d.lastP = p; d.lastT = performance.now(); this.hoverBrush = p; this.requestOverlay();
  }
  _brushMove(e) {
    const d = this._drag;
    if (d.patchId) {
      const patch = this._patchAt(e, d.patchId); if (!patch) return;
      this.hoverPatch = patch; this.requestOverlay();
      const ent = this.studio.scene.entities[d.patchId], radius = ent ? normalizeTerrainComponent(ent.components.Terrain).brush.radius : 3;
      const spacing = Math.max(0.1, radius * 0.25);
      if (!d.lastLocal || Math.hypot(patch.local[0] - d.lastLocal[0], patch.local[1] - d.lastLocal[1]) >= spacing || performance.now() - d.lastT > 120) this._patchApply(patch, e.shiftKey);
      return;
    }
    const p = this._brushPoint(e); if (!p) return; this.hoverBrush = p; this.requestOverlay();
    const b = this.studio.scene.terrain.brush, spacing = Math.max(0.5, b.radius * 0.25);
    if (!d.lastP || Math.hypot(p[0] - d.lastP[0], p[2] - d.lastP[2]) >= spacing || performance.now() - d.lastT > 120) this._brushApply(p, e.shiftKey);
  }
  _endBrush(d) {
    const st = this.studio;
    if (d.patchId) {
      const ent = st.scene.entities[d.patchId];
      if (ent && ent.components.Terrain && JSON.stringify(d.before) !== JSON.stringify(ent.components.Terrain)) {
        st.commitExecuted(new SetPathCommand({ kind: 'entity', id: d.patchId }, 'components.Terrain', d.before, clone(ent.components.Terrain), { name: '地形を彫る' }));
        st.notify({ kind: 'entities', ids: [d.patchId], aspects: ['component'] });
      }
      return;
    }
    const edits = st.scene.terrain.edits;
    if (edits.length > d.n0) { st.commitExecuted(new TerrainEditCommand(d.n0, edits.slice(d.n0), '地形編集')); st.notify({ kind: 'terrainEdit' }); }
  }

  /* ---------------- ドラッグ＆ドロップ ---------------- */
  _drop(e) {
    e.preventDefault(); const st = this.studio, dt = e.dataTransfer; const kind = dt.getData('application/x-studio-create'), assetId = dt.getData('application/x-studio-asset');
    const pt = this.groundPoint(e.clientX, e.clientY);
    if (kind) { try { st.create(kind, { position: pt }); } catch (err) { st.log.error(err.message, 'viewport'); } return; }
    const a = st.assets.get(assetId); if (!a) return;
    if (a.type === 'model') st.create('model', { asset: a.id, position: pt });
    else if (a.type === 'prefab') st.instantiatePrefab(a.id, { position: pt });
    else if (a.type === 'material' || a.type === 'texture' || a.type === 'script' || a.type === 'physmaterial' || a.type === 'audio') {
      const pk = this.pickAt(e.clientX, e.clientY); if (!pk) { st.log.warn('「' + a.name + '」はオブジェクトの上にドロップしてください。', 'viewport'); return; }
      st.select([pk.id]); st.emit('assetDropOnEntity', { assetId: a.id, entityId: pk.id });
    }
  }

  /* ---------------- 毎フレーム ---------------- */
  _update(dt) {
    const st = this.studio, c = this.controls;
    if (this.walkPreview && !this.paused) {
      const k = this._walkKeys, t = this._walkInput || {};
      let mx = t.moveX || 0, mz = -(t.moveY || 0);
      if (k.has('KeyA') || k.has('ArrowLeft')) mx -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) mx += 1;
      if (k.has('KeyW') || k.has('ArrowUp')) mz += 1;
      if (k.has('KeyS') || k.has('ArrowDown')) mz -= 1;
      if (k.has('KeyR')) { k.delete('KeyR'); this.walkPreview.reset(); }
      const r = this.walkPreview.update(dt, { moveX: mx, moveZ: mz, run: !!(t.run || k.has('ShiftLeft') || k.has('ShiftRight')),
        jump: !!(t.jump || k.has('Space')), lookDX: t.lookDX || 0, lookDY: t.lookDY || 0 });
      if (this._walkInput) { this._walkInput.lookDX = 0; this._walkInput.lookDY = 0; }
      if (r.fell) st.log.warn('落下したため開始位置へ戻りました。床の切れ目や当たり判定不足を確認してください。', 'walk');
      this.terrain.update(this.walkPreview.pos, this.engine.camera);
      this.requestOverlay();
    }
    // 右ボタン中の WASD 飛行
    if (this._drag && this._drag.kind === 'orbit-fly' && this._drag.moved && this.keys.size) {
      const sp = st.prefs.cameraSpeed * Math.max(3, c.distance * 0.8) * dt * (this.keys.has('ShiftLeft') ? 3 : 1), yaw = c.yaw, pitch = c.pitch;
      const fwd = [-Math.cos(pitch) * Math.sin(yaw), -Math.sin(pitch), -Math.cos(pitch) * Math.cos(yaw)], right = [Math.cos(yaw), 0, -Math.sin(yaw)]; let mv = [0, 0, 0];
      if (this.keys.has('KeyW')) mv = v3.add(mv, fwd); if (this.keys.has('KeyS')) mv = v3.sub(mv, fwd); if (this.keys.has('KeyD')) mv = v3.add(mv, right); if (this.keys.has('KeyA')) mv = v3.sub(mv, right);
      if (this.keys.has('KeyE')) mv[1] += 1; if (this.keys.has('KeyQ')) mv[1] -= 1;
      if (mv[0] || mv[1] || mv[2]) { mv = v3.scale(v3.norm(mv), sp); c.target[0] += mv[0]; c.target[1] += mv[1]; c.target[2] += mv[2]; c.update(); this.requestOverlay(); }
    }
    if (this._lightsDirty) { this.instance.syncAllLights(); this._lightsDirty = false; }
    if (this._scatterQueue.size) { for (const id of this._scatterQueue) { for (let e = st.scene.entities[id]; e; e = e.parent ? st.scene.entities[e.parent] : null) if (e.components.Scatter) this.instance.rebuildEntity(e.id); } this._scatterQueue.clear(); }
    const t = c.target; if (!this.walkPreview) this.terrain.update([t[0], t[1], t[2]], this.engine.camera); this.env.update(dt);
    if (!this.paused) this._animDt += dt;
    if (this.effects && !this.paused) this.effects.update(dt, st.scene);
    if (this.foundation) { this.foundation.playing = !this.paused; this.foundation.update(dt, st.scene); if (this.foundation.debugLines.length) this.requestOverlay(); }
    // ヘッドライトの向きをカメラに追従
    const cp = this.engine.camera.position; this.headSun.direction[0] = t[0] - cp[0] + 0.3 * c.distance; this.headSun.direction[1] = -c.distance * 0.8 - 1; this.headSun.direction[2] = t[2] - cp[2] - 0.2 * c.distance;
    // 統計表示
    if ((this._statsT += dt) > 0.25) { this._statsT = 0; this._updateStats(); }
  }
  _updateStats() {
    if (!this.show.stats) { this.statsEl.style.display = 'none'; return; } this.statsEl.style.display = '';
    const s = this.engine.getStats(), st = this.studio, tw = this.terrain.active ? this.terrain.stats() : null;
    const est = this._perfEstimate;
    this.statsEl.textContent = 'FPS ' + s.fps.toFixed(0) + '（実測）  描画 ' + s.drawCalls + '  三角形 ' + s.triangles + '  オブジェクト ' + Object.keys(st.scene.entities).length
      + (est ? '  重さ: ' + est.gradeLabel + '（見積もり）' : '') + (tw ? '  チャンク ' + ((tw.chunks && tw.chunks.loaded) ?? '?') : '');
  }
  _beforeRender() {
    // アニメーションは描画直前に適用する（編集操作で戻された姿勢を基準に相対オフセットを重ねる）
    if (this.animations && !this.paused) { this.animations.update(this._animDt, this.studio.scene); this._animDt = 0; if (this.animations.affectsLights) this.instance.syncAllLights(); if (this.animations.active) this.requestOverlay(); }
    if (this.foundation) this.foundation.applyPose(this.studio.scene);
    const cam = this.engine.camera;
    if (this.walkPreview) {
      const p = this.walkPreview.eyePosition(), q = this.walkPreview.eyeQuaternion();
      cam.fov = 68; cam.near = 0.08; cam.far = 4000;
      cam.setPosition(p[0], p[1], p[2]); cam.setQuaternion(q[0], q[1], q[2], q[3]);
    } else if (this.cameraView) {
      const g = this.instance.getNode(this.cameraView), e = this.studio.scene.entities[this.cameraView];
      if (g && e && e.components.Camera) { const C = e.components.Camera, d = mDecompose(Array.from(g.updateWorldMatrix())); cam.fov = C.fov; cam.near = C.near; cam.far = C.far; cam.setPosition(d.p[0], d.p[1], d.p[2]); cam.setQuaternion(d.q[0], d.q[1], d.q[2], d.q[3]); }
      else this.cameraView = null;
    } else if (this.foundation && this.foundation.cameraPose) {
      const pose = this.foundation.cameraPose;
      cam.fov = pose.fov; cam.near = 0.1; cam.far = 4000;
      cam.setPosition(pose.p[0], pose.p[1], pose.p[2]); cam.setQuaternion(pose.q[0], pose.q[1], pose.q[2], pose.q[3]);
    } else { cam.fov = this.foundation && this.foundation.fovOverride !== null ? this.foundation.fovOverride : 50; cam.near = 0.1; cam.far = 4000; }
    const key = Array.from(cam.position).concat(Array.from(cam.quaternion), [this.host.clientWidth, this.host.clientHeight, cam.fov]).join(',');
    if (key !== this._lastCamKey) { this._lastCamKey = key; this._overlayDirty = true; }
    this._drawColliderLines();
  }

  /* ---------------- オーバーレイ描画 ---------------- */
  _afterRender() {
    if (!this._overlayDirty && !this.hasPhysicsOverlay) return; this._overlayDirty = false;
    const r = this._rect = this.host.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, this.lightBoot ? 1 : 1.5), W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
    if (this.overlay.width !== W || this.overlay.height !== H) { this.overlay.width = W; this.overlay.height = H; }
    const ctx = this.octx; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, r.width, r.height);
    const st = this.studio; this.markers.length = 0;
    this._drawIcons(ctx); this._drawSelection(ctx); this._drawPhysics(ctx); this._drawFoundationDebug(ctx);
    if (!this.cameraView) { this.gizmo.draw(ctx); this._drawBrush(ctx); }
    this._drawAxisWidget(ctx, r); this._drawMarquee(ctx);
    this._drawSpawnMarker(ctx);
    if (this.walkPreview) { ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(8, 8, 330, 24); ctx.fillStyle = '#fff'; ctx.font = '12px sans-serif'; ctx.fillText('歩行プレビュー中: WASD移動 / ドラッグ視点 / Spaceジャンプ / R戻る / Esc終了', 14, 24); }
    if (this.cameraView) { ctx.strokeStyle = '#fde047'; ctx.lineWidth = 3; ctx.strokeRect(2, 2, r.width - 4, r.height - 4); ctx.fillStyle = '#fde047'; ctx.font = '12px sans-serif'; ctx.fillText('カメラ視点: ' + (st.scene.entities[this.cameraView] ? st.scene.entities[this.cameraView].name : ''), 10, 20); }
  }
  _line3(ctx, a, b) { const pa = this.project(a), pb = this.project(b); if (!pa || !pb) return; ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); }
  _drawFoundationDebug(ctx) {
    if (!this.foundation || !this.foundation.debugLines.length) return;
    ctx.lineWidth = 1.5;
    let color = null;
    for (const line of this.foundation.debugLines) {
      if (line.color !== color) { if (color) ctx.stroke(); color = line.color; ctx.strokeStyle = color; ctx.beginPath(); }
      this._line3(ctx, line.a, line.b);
    }
    if (color) ctx.stroke();
  }
  /** 基盤のポスト数値を環境のポストへ重ねる（scene データは書き換えない）。 */
  _applyFoundationPost(post) {
    const st = this.studio;
    if (!this.env) return;
    const base = st.scene.environment;
    const active = post.bloom > 0 || post.vignette > 0 || post.contrast !== 1 || post.saturation !== 1 || post.warm !== 0;
    if (!active) { this.env.apply(base); return; }
    const env = JSON.parse(JSON.stringify(base));
    env.post = env.post || {};
    if (post.bloom > 0) env.post.bloom = { ...(env.post.bloom || {}), enabled: true, intensity: post.bloom };
    if (post.vignette > 0) env.post.vignette = { ...(env.post.vignette || {}), enabled: true, strength: post.vignette };
    if (post.contrast !== 1 || post.saturation !== 1 || post.warm !== 0) env.post.colorGrade = { ...(env.post.colorGrade || {}), enabled: true, contrast: post.contrast, saturation: post.saturation, temperature: post.warm };
    this.env.apply(env);
  }
  _drawSpawnMarker(ctx) {
    if (this.walkPreview || !this.studio.scene) return;
    const spawn = findSpawn(this.studio.scene);
    if (spawn.source !== 'entity' && spawn.source !== 'scene') return;
    const p = this.project([spawn.position[0], spawn.position[1] + 0.9, spawn.position[2]]);
    const feet = this.project(spawn.position);
    if (!p || !feet) return;
    ctx.strokeStyle = '#4ade80'; ctx.fillStyle = '#4ade80'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(feet[0], feet[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
    ctx.beginPath(); ctx.arc(p[0], p[1], 7, 0, 7); ctx.stroke();
    const yaw = (spawn.yawDeg || 0) * Math.PI / 180;
    const tip = this.project([spawn.position[0] - Math.sin(yaw) * 1.2, spawn.position[1] + 0.05, spawn.position[2] - Math.cos(yaw) * 1.2]);
    if (tip) { ctx.beginPath(); ctx.moveTo(feet[0], feet[1]); ctx.lineTo(tip[0], tip[1]); ctx.stroke(); }
    ctx.font = '12px sans-serif'; ctx.fillText('開始位置', p[0] + 10, p[1] + 4);
  }
  _drawAxisWidget(ctx, r) {
    const q = this.cameraQuat(), cx = 44, cy = r.height - 44, L = 26, axes = [[1, 0, 0, '#ef4444', 'X'], [0, 1, 0, '#22c55e', 'Y'], [0, 0, 1, '#3b82f6', 'Z']], inv = [-q[0], -q[1], -q[2], q[3]];
    ctx.font = 'bold 11px sans-serif'; ctx.lineWidth = 2;
    const arr = axes.map(a => { const v = rotateVec(inv, [a[0], a[1], a[2]]); return { v, c: a[3], n: a[4] }; }).sort((a, b) => a.v[2] - b.v[2]);
    for (const a of arr) { ctx.strokeStyle = a.c; ctx.fillStyle = a.c; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + a.v[0] * L, cy - a.v[1] * L); ctx.stroke(); ctx.fillText(a.n, cx + a.v[0] * (L + 8) - 3, cy - a.v[1] * (L + 8) + 4); }
  }
  _drawMarquee(ctx) {
    const d = this._drag; if (!d || d.kind !== 'select' || !d.moved) return; const r = this._rect;
    ctx.strokeStyle = '#60a5fa'; ctx.fillStyle = 'rgba(96,165,250,.15)'; ctx.lineWidth = 1; const x = Math.min(d.sx, d.lastX) - r.left, y = Math.min(d.sy, d.lastY) - r.top, w = Math.abs(d.lastX - d.sx), h = Math.abs(d.lastY - d.sy); ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
  }
  _drawIcons(ctx) {
    const st = this.studio, inst = this.instance;
    for (const [id, g] of inst.nodes) {
      const e = st.scene.entities[id]; if (!e || !e.visible) continue; const C = e.components;
      if (C.ScreenUI) continue; // 画面UIはオーバーレイで見えるので3Dアイコン不要
      if ((C.Mesh || C.Terrain) && !C.Light) continue; // メッシュ・地形は本体が見えるのでアイコン不要
      if (!this.show.icons && !st.selection.includes(id)) continue;
      const m = g.updateWorldMatrix(), p = this.project([m[12], m[13], m[14]]); if (!p) continue; const sel = st.selection.includes(id);
      this.markers.push({ id, x: p[0], y: p[1] }); ctx.lineWidth = 1.5; ctx.strokeStyle = sel ? '#ff9d2e' : 'rgba(220,230,245,.85)'; ctx.fillStyle = ctx.strokeStyle;
      if (C.Light) { ctx.beginPath(); ctx.arc(p[0], p[1], 7, 0, 7); ctx.stroke(); for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; ctx.moveTo(p[0] + Math.cos(a) * 10, p[1] + Math.sin(a) * 10); ctx.lineTo(p[0] + Math.cos(a) * 14, p[1] + Math.sin(a) * 14); } ctx.stroke(); }
      else if (C.Camera) { ctx.strokeRect(p[0] - 9, p[1] - 6, 14, 12); ctx.beginPath(); ctx.moveTo(p[0] + 5, p[1] - 3); ctx.lineTo(p[0] + 11, p[1] - 6); ctx.lineTo(p[0] + 11, p[1] + 6); ctx.lineTo(p[0] + 5, p[1] + 3); ctx.stroke(); }
      else if (C.Audio) { ctx.beginPath(); ctx.moveTo(p[0] - 6, p[1] - 3); ctx.lineTo(p[0] - 2, p[1] - 3); ctx.lineTo(p[0] + 3, p[1] - 8); ctx.lineTo(p[0] + 3, p[1] + 8); ctx.lineTo(p[0] - 2, p[1] + 3); ctx.lineTo(p[0] - 6, p[1] + 3); ctx.closePath(); ctx.stroke(); }
      else if (C.Particles || C.Emitter) { for (let k = 0; k < 6; k++) { ctx.beginPath(); ctx.arc(p[0] + Math.cos(k * 1.1) * 7, p[1] + Math.sin(k * 1.7) * 7, 1.8, 0, 7); ctx.fill(); } }
      else if (C.Beam) { ctx.beginPath(); ctx.moveTo(p[0] - 10, p[1] + 4); ctx.lineTo(p[0] + 10, p[1] - 4); ctx.stroke(); ctx.beginPath(); ctx.arc(p[0] - 10, p[1] + 4, 2.5, 0, 7); ctx.arc(p[0] + 10, p[1] - 4, 2.5, 0, 7); ctx.fill(); }
      else if (C.Clip || C.StateGraph || C.Constraint || C.CameraRig) { ctx.strokeRect(p[0] - 8, p[1] - 8, 16, 16); ctx.beginPath(); ctx.moveTo(p[0] - 4, p[1] + 4); ctx.lineTo(p[0], p[1] - 5); ctx.lineTo(p[0] + 4, p[1] + 4); ctx.stroke(); }
      else { ctx.beginPath(); ctx.moveTo(p[0] - 6, p[1]); ctx.lineTo(p[0] + 6, p[1]); ctx.moveTo(p[0], p[1] - 6); ctx.lineTo(p[0], p[1] + 6); ctx.stroke(); if (g.children.length || e.children.length) { ctx.beginPath(); ctx.rect(p[0] - 8, p[1] - 8, 16, 16); ctx.stroke(); } }
    }
  }
  _entityCorners(id) {
    const b = this.instance.localBounds(id); if (!b) return null; const g = this.instance.getNode(id); if (!g) return null; const m = Array.from(g.updateWorldMatrix());
    return [0, 1, 2, 3, 4, 5, 6, 7].map(i => mPoint(m, [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]));
  }
  _drawSelection(ctx) {
    const st = this.studio, EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    for (const id of st.selection) {
      const e = st.scene.entities[id]; if (!e) continue; const prim = id === st.primary, col = prim ? '#ffb347' : '#ff8a1f'; ctx.strokeStyle = col; ctx.lineWidth = prim ? 2 : 1.4;
      const cs = this._entityCorners(id);
      if (cs) { ctx.beginPath(); for (const [a, b] of EDGES) this._line3(ctx, cs[a], cs[b]); ctx.stroke(); }
      const g = this.instance.getNode(id); if (!g) continue; const m = Array.from(g.updateWorldMatrix()), d = mDecompose(m), o = d.p;
      if (this.show.localAxes) { const len = 0.8; [[1, 0, 0, '#ef4444'], [0, 1, 0, '#22c55e'], [0, 0, 1, '#3b82f6']].forEach(a => { ctx.strokeStyle = a[3]; ctx.lineWidth = 1.5; ctx.beginPath(); this._line3(ctx, o, v3.add(o, rotateVec(d.q, [a[0] * len, a[1] * len, a[2] * len]))); ctx.stroke(); }); }
      const C = e.components;
      if (C.Light) { ctx.strokeStyle = '#fde68a'; ctx.lineWidth = 1.2; ctx.beginPath();
        if (C.Light.kind === 'directional') { const f = rotateVec(d.q, [0, 0, -3]); this._line3(ctx, o, v3.add(o, f)); for (const off of [[0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]) this._line3(ctx, v3.add(o, rotateVec(d.q, [off[0], off[1], 0])), v3.add(v3.add(o, rotateVec(d.q, [off[0], off[1], 0])), f)); }
        else { for (const ax of [0, 1, 2]) { let prev = null; for (let k = 0; k <= 32; k++) { const a = k / 32 * Math.PI * 2, c = Math.cos(a) * C.Light.range, s = Math.sin(a) * C.Light.range, p = ax === 0 ? [c, s, 0] : ax === 1 ? [c, 0, s] : [0, c, s], w = v3.add(o, p); if (prev) this._line3(ctx, prev, w); prev = w; } } }
        ctx.stroke(); }
      if (C.Camera) { ctx.strokeStyle = '#fde047'; ctx.lineWidth = 1.2; const cm = C.Camera, h = Math.tan(cm.fov * DEG / 2) * 2, w = h * (this.width / this.height), pts = [[-w / 2, h / 2], [w / 2, h / 2], [w / 2, -h / 2], [-w / 2, -h / 2]].map(p => v3.add(o, rotateVec(d.q, [p[0], p[1], -2]))); ctx.beginPath(); for (let k = 0; k < 4; k++) { this._line3(ctx, o, pts[k]); this._line3(ctx, pts[k], pts[(k + 1) % 4]); } ctx.stroke(); }
    }
  }
  _drawBrush(ctx) {
    const st = this.studio; if (st.tool !== 'terrain') return;
    if (this.hoverPatch) {
      const ent = st.scene.entities[this.hoverPatch.id]; if (!ent || !ent.components.Terrain) return;
      const comp = normalizeTerrainComponent(ent.components.Terrain), b = comp.brush, [lx, lz] = this.hoverPatch.local, W = worldMatrix(st.scene, ent.id);
      ctx.strokeStyle = b.mode === 'lower' ? '#f87171' : b.mode === 'flatten' ? '#facc15' : b.mode === 'smooth' ? '#c084fc' : '#4ade80';
      ctx.lineWidth = 2; ctx.beginPath(); let first = true;
      for (let k = 0; k <= 48; k++) {
        const a = k / 48 * Math.PI * 2, x = lx + Math.cos(a) * b.radius, z = lz + Math.sin(a) * b.radius;
        const s = this.project(mPoint(W, [x, sampleTerrainHeight(comp, x, z) + 0.08, z]));
        if (!s) { first = true; continue; }
        if (first) { ctx.moveTo(s[0], s[1]); first = false; } else ctx.lineTo(s[0], s[1]);
      }
      ctx.stroke();
      const c = this.project(mPoint(W, [lx, sampleTerrainHeight(comp, lx, lz) + 0.12, lz]));
      if (c) { ctx.beginPath(); ctx.arc(c[0], c[1], 3, 0, 7); ctx.fillStyle = ctx.strokeStyle; ctx.fill(); }
      return;
    }
    if (!this.hoverBrush || !this.terrain.active) return;
    const b = st.scene.terrain.brush, p = this.hoverBrush; ctx.strokeStyle = b.mode === 'lower' ? '#f87171' : b.mode === 'flatten' ? '#facc15' : '#4ade80'; ctx.lineWidth = 2; ctx.beginPath(); let first = true;
    for (let k = 0; k <= 48; k++) { const a = k / 48 * Math.PI * 2, x = p[0] + Math.cos(a) * b.radius, z = p[2] + Math.sin(a) * b.radius, y = this.terrain.heightAt(x, z) + 0.15, s = this.project([x, y, z]); if (!s) { first = true; continue; } if (first) { ctx.moveTo(s[0], s[1]); first = false; } else ctx.lineTo(s[0], s[1]); } ctx.stroke();
    const c = this.project([p[0], p[1] + 0.2, p[2]]); if (c) { ctx.beginPath(); ctx.arc(c[0], c[1], 3, 0, 7); ctx.fillStyle = ctx.strokeStyle; ctx.fill(); }
  }

  /* ---------------- 物理デバッグ（編集時: データから描画） ---------------- */
  get hasPhysicsOverlay() { return false; }
  _drawColliderLines() { /* 編集時の物理表示は 2D オーバーレイ（_drawPhysics）で行う */ if (this.show.colliders || this.show.joints || this.show.bodyInfo) this._overlayDirty = true; }
  _drawPhysics(ctx) {
    const st = this.studio; if (!this.show.colliders && !this.show.joints && !this.show.bodyInfo) return;
    const doc = st.scene, shaper = { doc, instance: this.instance };
    forEachEntity(doc, e => {
      const C = e.components; if (!e.visible || !(C.RigidBody || C.Collider || C.Terrain)) return;
      const W = mDecompose(worldMatrix(doc, e.id)); let sh; try { sh = PhysicsBinding.prototype.shapeFor.call(shaper, e); } catch (_) { return; }
      const type = C.RigidBody ? C.RigidBody.type : 'static', trig = C.Collider && C.Collider.isTrigger;
      const col = trig ? '#e879f9' : type === 'dynamic' ? '#4ade80' : type === 'kinematic' ? '#facc15' : '#60a5fa';
      if (this.show.colliders) { ctx.strokeStyle = col; ctx.lineWidth = 1.2; ctx.beginPath(); this._shapeLines(ctx, sh, W); ctx.stroke(); }
      if (this.show.bodyInfo && C.RigidBody) { const p = this.project(W.p); if (p) { ctx.fillStyle = '#fff'; ctx.font = '11px monospace'; ctx.fillText(C.RigidBody.type + ' m=' + C.RigidBody.mass + (C.RigidBody.lockRotation ? ' ⟲lock' : ''), p[0] + 10, p[1] - 10); } }
    });
    if (this.show.joints) forEachEntity(doc, e => {
      const J = e.components.Joint; if (!J || !e.visible) return; const WA = mDecompose(worldMatrix(doc, e.id)), pa = v3.add(WA.p, rotateVec(WA.q, J.anchorA.map((v, i) => v * WA.s[i])));
      let pb = pa; if (J.connected && doc.entities[J.connected]) { const WB = mDecompose(worldMatrix(doc, J.connected)); pb = v3.add(WB.p, rotateVec(WB.q, J.anchorB.map((v, i) => v * WB.s[i]))); }
      ctx.strokeStyle = '#facc15'; ctx.lineWidth = 1.5; ctx.beginPath(); this._line3(ctx, WA.p, pa); this._line3(ctx, pa, pb); if (J.connected) this._line3(ctx, pb, mDecompose(worldMatrix(doc, J.connected)).p); ctx.stroke();
      const s = this.project(pa); if (s) { ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.moveTo(s[0], s[1] - 6); ctx.lineTo(s[0] + 6, s[1]); ctx.lineTo(s[0], s[1] + 6); ctx.lineTo(s[0] - 6, s[1]); ctx.closePath(); ctx.fill(); ctx.font = '11px monospace'; ctx.fillText(J.type, s[0] + 9, s[1] - 7); }
      if (['hinge', 'slider', 'cone'].includes(J.type)) { ctx.strokeStyle = '#38bdf8'; ctx.beginPath(); const ax = rotateVec(WA.q, J.axisA); this._line3(ctx, v3.sub(pa, v3.scale(ax, 0.6)), v3.add(pa, v3.scale(ax, 0.6))); ctx.stroke(); }
    });
  }
  _shapeLines(ctx, sh, W) {
    const q = W.q, o = W.p, rot = v => v3.add(o, rotateVec(q, v));
    if (sh.shape === 'box') { const h = sh.halfExtents, c = [0, 1, 2, 3, 4, 5, 6, 7].map(i => rot([i & 1 ? h[0] : -h[0], i & 2 ? h[1] : -h[1], i & 4 ? h[2] : -h[2]])); for (const [a, b] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]) this._line3(ctx, c[a], c[b]); }
    else if (sh.shape === 'sphere') { for (const ax of [0, 1, 2]) this._circle(ctx, o, v3.norm(rotateVec(q, [ax === 0 ? 1 : 0, ax === 1 ? 1 : 0, ax === 2 ? 1 : 0])), sh.radius, null); }
    else if (sh.shape === 'capsule') {
      const ay = rotateVec(q, [0, 1, 0]), top = v3.add(o, v3.scale(ay, sh.halfLength)), bot = v3.sub(o, v3.scale(ay, sh.halfLength)), r = sh.radius;
      this._circle(ctx, top, ay, r, null); this._circle(ctx, bot, ay, r, null);
      for (const d of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) { const s = v3.scale(rotateVec(q, d), r); this._line3(ctx, v3.add(top, s), v3.add(bot, s)); }
      for (const d of [[1, 0, 0], [0, 0, 1]]) { const dd = rotateVec(q, d); for (const [c, sgn] of [[top, 1], [bot, -1]]) { let prev = null; for (let k = 0; k <= 12; k++) { const a = k / 12 * Math.PI, p = v3.add(c, v3.add(v3.scale(dd, Math.cos(a) * r), v3.scale(ay, sgn * Math.sin(a) * r))); if (prev) this._line3(ctx, prev, p); prev = p; } } }
    } else if (sh.shape === 'heightfield') {
      const hf = sh.heightfield, x0 = sh.position[0], z0 = sh.position[2], x1 = x0 + hf.nx * hf.cell, z1 = z0 + hf.nz * hf.cell;
      let lo = Infinity, hi = -Infinity; for (const h of hf.heights) { if (h < lo) lo = h; if (h > hi) hi = h; }
      const c = [[x0, lo, z0], [x1, lo, z0], [x1, lo, z1], [x0, lo, z1], [x0, hi, z0], [x1, hi, z0], [x1, hi, z1], [x0, hi, z1]];
      for (const [a, b] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]) this._line3(ctx, c[a], c[b]);
    } else if (sh.shape === 'plane') { const n = sh.normal, t = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], u = v3.norm(v3.cross(n, t)), w = v3.cross(n, u), c = v3.scale(n, sh.offset), E = 5; const pts = [[-E, -E], [E, -E], [E, E], [-E, E]].map(p => v3.add(c, v3.add(v3.scale(u, p[0]), v3.scale(w, p[1])))); for (let k = 0; k < 4; k++) this._line3(ctx, pts[k], pts[(k + 1) % 4]); }
  }
  _circle(ctx, c, axis, r) {
    const t = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], u = v3.norm(v3.cross(axis, t)), w = v3.cross(axis, u); let prev = null;
    for (let k = 0; k <= 32; k++) { const a = k / 32 * Math.PI * 2, p = v3.add(c, v3.add(v3.scale(u, Math.cos(a) * r), v3.scale(w, Math.sin(a) * r))); if (prev) this._line3(ctx, prev, p); prev = p; }
  }

  /* ---------------- 切替・破棄 ---------------- */
  /** Play 中は編集用エンジンを止めて GPU を空ける。 */
  suspend() { this.stopWalkPreview(); this.paused = true; try { this.engine.stop(); } catch (_) { /* 無視 */ } }
  resume() { this.paused = false; try { this.engine.start(); } catch (_) { /* 無視 */ } this.requestOverlay(); }
  dispose() { this.stopWalkPreview(); if (this.screenUI) this.screenUI.dispose(); if (this.animations) this.animations.dispose(); if (this.effects) this.effects.dispose(); if (this.env) this.env.dispose(); if (this.instance) this.instance.dispose(); this.terrain.dispose(); this.engine.dispose(); this.host.innerHTML = ''; }
}
export { PRIMITIVE_KINDS };
