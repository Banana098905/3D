/*
 * TerrainSystem: scene.terrain（データ）と MASSIVE ENGINE の StreamingWorld を結ぶアダプター。
 *
 *  - 生成: TerrainGenerator（seed・heightScale 等）。size > 0 のときは Studio 側の BoundedGenerator で「島」にする
 *    （エンジンの地形は本来無限。境界の外側を edgeHeight へ滑らかに落とすだけで、外側のチャンクも生成される点に注意）。
 *  - 編集: StreamingWorld.editTerrain() のジャーナル（raise / lower / flatten）。scene.terrain.edits が唯一の保存データ。
 *  - 物理: rigid を渡すと、読み込み済みチャンクの高さ場コライダーが登録される（Play のとき）。見た目と同じ高さ配列なので整合する。
 *  - ストリーミング/LOD: StreamingWorld の loadRadius / lodBias などを scene.terrain から渡す。
 */
import { ME } from './engine-loader.js?v=2026-12-30-bootfix2';
import { hexToRgb } from './util.js?v=2026-12-30-bootfix2';

function makeBoundedGenerator(opts) {
  const { TerrainGenerator } = ME();
  const half = opts.size / 2, margin = Math.max(1, opts.size * opts.edgeMargin), edge = opts.edgeHeight;
  class BoundedGenerator extends TerrainGenerator {
    heightAt(x, z) {
      const d = Math.max(Math.abs(x) - half, Math.abs(z) - half); // 島の縁からの距離（内側が負）
      const base = super.heightAt(x, z);
      if (d <= -margin) return base;
      if (d >= 0) return edge;
      const t = (d + margin) / margin, k = t * t * (3 - 2 * t);
      return base + (edge - base) * k;
    }
  }
  return new BoundedGenerator({ seed: opts.seed, heightScale: opts.heightScale, frequency: opts.frequency, seaLevel: opts.seaLevel, octaves: opts.octaves, treeDensity: opts.treeDensity, rockDensity: opts.rockDensity, warp: opts.warp });
}

export class TerrainSystem {
  /**
   * @param {{engine:any, getDoc:()=>object, rigid?:any, onWarn?:Function}} o  getDoc() は scene.terrain を返す
   */
  constructor(o) { this.engine = o.engine; this.getDoc = o.getDoc; this.rigid = o.rigid || null; this.onWarn = o.onWarn || (() => {}); this.world = null; this._key = ''; this.brushHit = null; }

  get doc() { return this.getDoc(); }
  get active() { return !!this.world; }

  _structuralKey(t) {
    return JSON.stringify([t.seed, t.heightScale, t.frequency, t.seaLevel, t.octaves, t.treeDensity, t.rockDensity, t.warp, t.size, t.edgeHeight, t.edgeMargin, t.chunkSize, t.cells, t.loadRadius, t.unloadRadius, t.maxLoadedChunks, t.physicsRadius, t.lodBias, t.lodHysteresis, t.geomorph, t.props, t.castShadow, t.cacheChunks, t.memoryBudgetMB, t.workers, !!this.rigid]);
  }

  /** scene.terrain に合わせて StreamingWorld を作成/再作成/破棄する。構造に関わる設定が変わったときだけ作り直す。 */
  sync() {
    const t = this.doc;
    if (!t.enabled) { this.dispose(); return; }
    const key = this._structuralKey(t);
    if (this.world && key === this._key) { this._applyMaterial(); return; }
    this.dispose(); this._key = key;
    const ME_ = ME();
    const opts = { chunkSize: t.chunkSize, cells: t.cells, loadRadius: t.loadRadius, unloadRadius: Math.max(t.unloadRadius, t.loadRadius), maxLoadedChunks: t.maxLoadedChunks, physicsRadius: t.physicsRadius, lodBias: t.lodBias, lodHysteresis: t.lodHysteresis, geomorph: t.geomorph, props: t.props, castShadow: t.castShadow, cacheChunks: t.cacheChunks, memoryBudgetMB: t.memoryBudgetMB, workers: t.workers === 'auto' ? 'auto' : t.workers === 'off' ? false : true, sceneRoot: this.engine.scene, camera: this.engine.camera, rigid: this.rigid, culling: true };
    if (t.size > 0) opts.generator = makeBoundedGenerator(t); else opts.terrain = { seed: t.seed, heightScale: t.heightScale, frequency: t.frequency, seaLevel: t.seaLevel, octaves: t.octaves, treeDensity: t.treeDensity, rockDensity: t.rockDensity, warp: t.warp };
    try {
      this.world = new ME_.StreamingWorld(opts);
      this.world.root.userData.studioTerrain = true;
      if (t.edits && t.edits.length) this.world.restoreTerrainEdits({ version: 1, edits: t.edits });
      this.world.on('chunkFailed', e => this.onWarn('地形チャンク生成失敗: ' + (e.error && e.error.message)));
      this._applyMaterial();
    } catch (e) { this.world = null; this.onWarn('地形を作成できません: ' + e.message); }
  }
  _applyMaterial() {
    if (!this.world) return; const m = this.world.terrainMaterial, t = this.doc;
    const c = hexToRgb(t.tint || '#ffffff'); m.color[0] = c[0]; m.color[1] = c[1]; m.color[2] = c[2]; m.specular = t.specular;
  }

  /** 毎フレーム。center はストリーミングの中心（編集中は視点の注視点、Play ではプレイヤー/カメラ）。 */
  update(center, camera) {
    if (!this.world) return;
    if (camera) this.world.setCamera(camera);
    this.world.setCenter(center[0], center[1], center[2]);
    this.world.update();
  }

  heightAt(x, z) { return this.world ? this.world.getHeightAt(x, z) : null; }

  /* ---------------- 編集 ---------------- */
  /** ブラシを 1 回適用。ジャーナルへ追記し、適用した edit を返す（Undo 用に呼び出し側が記録）。 */
  applyBrush(x, z, brush, invert = false) {
    if (!this.world) return null;
    let mode = brush.mode; if (invert) mode = mode === 'raise' ? 'lower' : mode === 'lower' ? 'raise' : mode;
    const e = { x, z, radius: Math.max(0.5, brush.radius), mode, strength: Math.max(0.01, brush.strength), targetHeight: brush.targetHeight || 0 };
    try { this.world.editTerrain(e); } catch (err) { this.onWarn('地形編集: ' + err.message); return null; }
    this.doc.edits.push({ x: e.x, z: e.z, radius: e.radius, mode: e.mode, strength: e.strength, targetHeight: e.targetHeight });
    return e;
  }
  /** ジャーナル全体を置き換える（Undo/Redo・読み込み）。ロード済みチャンクは生成器から再構築して再生される。 */
  setJournal(edits) {
    this.doc.edits = edits.map(e => Object.assign({}, e));
    if (this.world) { try { this.world.restoreTerrainEdits({ version: 1, edits: this.doc.edits }); } catch (err) { this.onWarn('地形ジャーナルの復元に失敗: ' + err.message); } }
  }

  /** レイと地形の交点（レイマーチ＋二分法）。見つからなければ null。 */
  raycast(origin, dir, maxDist = 3000) {
    if (!this.world) return null; const w = this.world;
    let t = 0, prevT = 0, step = 1, hit = false;
    const f = tt => { const x = origin[0] + dir[0] * tt, z = origin[2] + dir[2] * tt; return origin[1] + dir[1] * tt - w.getHeightAt(x, z); };
    if (f(0) < 0) return null;
    while (t < maxDist) { prevT = t; t += step; step = Math.min(step * 1.05, 20); if (f(t) <= 0) { hit = true; break; } }
    if (!hit) return null;
    let a = prevT, b = t; for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (f(m) > 0) a = m; else b = m; }
    const tt = (a + b) / 2, x = origin[0] + dir[0] * tt, z = origin[2] + dir[2] * tt;
    return { distance: tt, point: [x, w.getHeightAt(x, z), z] };
  }

  stats() { return this.world ? this.world.getStats() : null; }

  dispose() { if (this.world) { try { this.world.dispose(); } catch (e) { this.onWarn('地形破棄: ' + e.message); } this.world = null; } this._key = ''; }
}
