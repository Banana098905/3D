/*
 * シーン管理とゲーム状態。
 *
 *   game.scenes.register('title', { onEnter(ctx) { ... }, onUpdate(ctx, dt) { ... }, onExit(ctx) { ... } });
 *   game.scenes.register('level', class extends GameScene { async onLoad(ctx) { this.map = await ctx.loadJSON(ctx.params.url); } onEnter(ctx) { ... } });
 *   await game.scenes.load('level', { url: 'maps/1.json', difficulty: 2 });      // 切り替え（読み込み → 入場）
 *
 * ライフサイクル（フックはすべて省略可。ctx はこのシーン専用のコンテキスト）:
 *   onLoad(ctx)        非同期可。アセットの読み込み・データ準備。ctx.params に渡されたデータ。
 *   onEnter(ctx)       読み込み完了後に 1 回。ここでオブジェクトを生成する。
 *   onFixedUpdate / onUpdate / onLateUpdate (ctx, dt)
 *   onExit(ctx)        シーンを離れる直前（まだオブジェクトは残っている）
 *   onUnload(ctx)      解放の後
 *
 * 解放の保証: ctx 経由で作ったもの（ctx.spawn / addNode / addBody / addCollider / loadTexture / loadOBJ / own / on / addSystem）と、
 *   シーン有効中に生成されたエンティティ（persistent を除く）は、シーンを離れるときにすべて解放される:
 *   エンティティ破棄 → 剛体削除 → Node をシーンから外して GPU バッファ解放 → 参照カウント解放 → リスナー解除。
 *
 * 切り替えは「旧シーンを完全に解放してから新シーンを読み込む」方式（メモリが少ない端末向け）。読み込み中はシーンなし（描画は継続）。
 * load() は必ずマイクロタスク境界の後で破壊的な操作を始めるので、Update の途中から呼んでも安全。
 */
import { Emitter, MassiveEngineError } from '../util.js';

/** クラスでシーンを書くための基底。フックは (ctx, ...) を受け取る。this.ctx にも入る。 */
export class GameScene { }

/** シーンをまたいで保持するゲーム状態（セーブデータ・スコア・所持品など）。値は JSON 化できるもの推奨。 */
export class GameState extends Emitter {
  constructor(initial = {}) { super(); this.data = Object.assign({}, initial); this._initial = JSON.parse(JSON.stringify(initial)); }
  get(key, fallback) { return key in this.data ? this.data[key] : fallback; }
  has(key) { return key in this.data; }
  set(key, value) { const old = this.data[key]; this.data[key] = value; if (old !== value) this.emit('change', { key, value, old }); return this; }
  patch(obj) { for (const k of Object.keys(obj)) this.set(k, obj[k]); return this; }
  delete(key) { if (!(key in this.data)) return false; const old = this.data[key]; delete this.data[key]; this.emit('change', { key, value: undefined, old }); return true; }
  /** JSON へ書き出せるコピー。 */
  snapshot() { return JSON.parse(JSON.stringify(this.data)); }
  restore(snap, { merge = false } = {}) { const o = typeof snap === 'string' ? JSON.parse(snap) : snap; if (!merge) for (const k of Object.keys(this.data)) delete this.data[k]; Object.assign(this.data, JSON.parse(JSON.stringify(o))); this.emit('restore', this.data); return this; }
  reset() { for (const k of Object.keys(this.data)) delete this.data[k]; Object.assign(this.data, JSON.parse(JSON.stringify(this._initial))); this.emit('restore', this.data); return this; }
}

let _sceneId = 0;

export class SceneContext {
  constructor(manager, name, params, from) {
    this.manager = manager; this.game = manager.game; this.name = name; this.id = ++_sceneId; this.params = params || {}; this.from = from || null;
    this.cancelled = false; this.progress = 0;
    this._cleanups = []; this._nodes = []; this._bodies = []; this._colliders = []; this._released = []; this._listeners = [];
  }
  get world() { return this.game.world; }
  get objects() { return this.game.objects; }
  get input() { return this.game.input; }
  get state() { return this.game.state; }
  get resources() { return this.game.resources; }
  get engine() { return this.game.engine; }
  /** 破棄済み・読み込み中に取り消されたシーンか（非同期処理の途中で確認する）。 */
  get alive() { return !this.cancelled; }
  _check() { if (this.cancelled) throw new MassiveEngineError('このシーン（' + this.name + '）は既に解放されています。', 'E_SCENE_GONE'); }

  /** GameObjects.create のショートカット（このシーンの所有になる）。 */
  spawn(def) { this._check(); return this.game.objects.create(Object.assign({}, def, def && def.persistent ? {} : { owner: this.id })); }
  /** 種別ヘルパー（既定の剛体つき）。GameObjects.character/npc/item/trigger/effect/prop のシーン所有版。 */
  character(def) { this._check(); return this.game.objects.character(Object.assign({}, def, def && def.persistent ? {} : { owner: this.id })); }
  npc(def) { this._check(); return this.game.objects.npc(Object.assign({}, def, def && def.persistent ? {} : { owner: this.id })); }
  item(def) { this._check(); return this.game.objects.item(Object.assign({}, def, def && def.persistent ? {} : { owner: this.id })); }
  trigger(def) { this._check(); return this.game.objects.trigger(Object.assign({}, def, def && def.persistent ? {} : { owner: this.id })); }
  effect(def) { this._check(); return this.game.objects.effect(Object.assign({}, def, def && def.persistent ? {} : { owner: this.id })); }
  prop(def) { this._check(); return this.game.objects.prop(Object.assign({}, def, def && def.persistent ? {} : { owner: this.id })); }
  /** ECS のエンティティをこのシーン所有にする（既に作ったものを後から登録）。 */
  adopt(h) { const i = this.game.world.indexOf(h); if (i >= 0) this.game.world.owner[i] = this.id; return h; }
  /** Node をシーングラフへ追加し、離れるときに外して GPU リソースを解放する。 */
  addNode(node, { parent = null, dispose = true } = {}) { this._check(); (parent || this.game.sceneGraph).add(node); this._nodes.push({ node, dispose }); return node; }
  /** 剛体を追加し、離れるときに削除する。ハンドルを返す。 */
  addBody(def) { this._check(); const h = this.game._needPhysics().addBody(def); this._bodies.push(h); return h; }
  addCollider(def) { this._check(); const w = this.game.collision; if (!w) throw new MassiveEngineError('衝突ワールドが有効ではありません（new Game({ collision: true })）。', 'E_NO_COLLISION'); const h = w.add(def); this._colliders.push(h); return h; }
  /** 解放時に呼ぶ処理を登録する（関数、または dispose() を持つオブジェクト）。解放は登録の逆順。 */
  own(x) { this._check(); if (typeof x !== 'function' && !(x && typeof x.dispose === 'function')) throw new TypeError('own: 関数または dispose() を持つオブジェクトが必要です。'); this._cleanups.push(x); return x; }
  /** イベントエミッタ（Emitter 互換: on が解除関数を返す）へリスナーを登録し、解放時に外す。 */
  on(target, type, fn) { this._check(); const off = target.on(type, fn); this._cleanups.push(typeof off === 'function' ? off : () => target.off(type, fn)); return off; }
  /** このシーン専用の ECS システム（離れると自動で外れる）。 */
  addSystem(sys) { this._check(); return this.game.world.addSystem(Object.assign({}, sys, { owner: this.id })); }
  /** 読み込み進捗 0..1 を報告する（'progress' イベントが出る）。 */
  setProgress(p) { this.progress = Math.max(0, Math.min(1, p)); this.manager.emit('progress', { scene: this.name, progress: this.progress }); return this; }
  /** 参照カウント付きで読み込み、シーンを離れるときに参照を解放する。 */
  loadTexture(url, options) { this._check(); const t = this.game.resources.loadTexture(url, options); this._released.push(() => this.game.resources.releaseTexture(url)); return t; }
  async loadOBJ(url) { this._check(); const g = await this.game.resources.loadOBJ(url); if (this.cancelled) { this.game.resources.releaseOBJ(url); throw new MassiveEngineError('読み込み中にシーンが取り消されました: ' + url, 'E_SCENE_GONE'); } this._released.push(() => this.game.resources.releaseOBJ(url)); return g; }
  loadJSON(url) { this._check(); return this.game.resources.loadJSON(url); }
  loadText(url) { this._check(); return this.game.resources.loadText(url); }

  /** 登録されたものをすべて解放する（何度呼んでも安全。取り消し後に増えた分も次の呼び出しで解放される）。 */
  _cleanup() {
    const g = this.game, errs = [];
    const safe = (fn) => { try { fn(); } catch (e) { errs.push(e); g._reportError(e, 'scene-cleanup'); } };
    for (let k = this._cleanups.length - 1; k >= 0; k--) { const c = this._cleanups[k]; safe(() => typeof c === 'function' ? c() : c.dispose()); } this._cleanups.length = 0;
    const rb = g.rigid; for (let k = this._bodies.length - 1; k >= 0; k--) { const h = this._bodies[k]; if (rb && rb.isValid(h)) safe(() => rb.removeBody(h)); } this._bodies.length = 0;
    const cw = g.collision; for (let k = this._colliders.length - 1; k >= 0; k--) { const h = this._colliders[k]; if (cw && cw.isValid(h)) safe(() => cw.remove(h)); } this._colliders.length = 0;
    for (let k = this._nodes.length - 1; k >= 0; k--) { const { node, dispose } = this._nodes[k]; safe(() => { if (dispose) node.traverse(n => { if (n.disposeResources) n.disposeResources(); }); node.removeFromParent(); }); } this._nodes.length = 0;
    for (let k = this._released.length - 1; k >= 0; k--) safe(this._released[k]); this._released.length = 0;
    return errs;
  }
  getStats() { return { id: this.id, name: this.name, nodes: this._nodes.length, bodies: this._bodies.length, colliders: this._colliders.length, resources: this._released.length, cleanups: this._cleanups.length }; }
}

export class SceneManager extends Emitter {
  constructor(game) {
    super(); this.game = game; this.defs = new Map(); this._current = null; this._loading = null; this._token = 0; this.previousName = null; this.transitions = 0; this.resetInputOnChange = true;
    this._errorHandler = (e, s) => game._reportError(e, s);
  }
  /** シーンを登録（生成）。def: フックのオブジェクト / GameScene を継承したクラス / (ctx) => フック を返す関数。 */
  register(name, def) {
    if (typeof name !== 'string' || !name) throw new TypeError('シーン名が必要です。');
    if (!def || (typeof def !== 'object' && typeof def !== 'function')) throw new TypeError('シーン定義はオブジェクト・クラス・関数のいずれか。');
    if (this.defs.has(name)) throw new MassiveEngineError('同名のシーンが登録済みです: ' + name, 'E_SCENE_EXISTS'); this.defs.set(name, def); return this;
  }
  create(name, def) { return this.register(name, def); }
  has(name) { return this.defs.has(name); }
  /** 登録を外す（現在のシーンなら先に解放する）。 */
  unregister(name) { if (this._current && this._current.name === name) this._teardown(this._current); return this.defs.delete(name); }
  get current() { return this._current ? this._current.name : null; }
  get currentContext() { return this._current ? this._current.ctx : null; }
  get loading() { return this._loading ? this._loading.name : null; }
  get isLoading() { return !!this._loading; }
  _instantiate(def, ctx) {
    if (typeof def === 'function') { if (def.prototype instanceof GameScene) { const o = new def(); o.ctx = ctx; return o; } return def(ctx) || {}; }
    return def;
  }
  /**
   * シーンを切り替える。旧シーンを解放 → 新シーンを読み込み（onLoad）→ 入場（onEnter）。
   * 読み込み中に別の load() が呼ばれたら、古い方は取り消されて false を返す。
   * @returns {Promise<boolean>} 入場できたら true
   */
  async load(name, params = {}) {
    if (!this.defs.has(name)) throw new MassiveEngineError('未登録のシーン: ' + name, 'E_SCENE_MISSING');
    const token = ++this._token;
    await Promise.resolve(); // フレーム処理の途中での破壊的操作を避ける
    if (token !== this._token) return false;
    const g = this.game, from = this._current ? this._current.name : null;
    if (this._loading) this._cancelLoading();
    if (this._current) this._teardown(this._current);
    const ctx = new SceneContext(this, name, params, from), entry = { name, ctx, inst: null }; this._loading = entry; g.world.defaultOwner = ctx.id;
    this.emit('loading', { scene: name, from });
    try {
      entry.inst = this._instantiate(this.defs.get(name), ctx);
      if (entry.inst.onLoad) await entry.inst.onLoad(ctx);
    } catch (e) {
      this._abort(entry); if (token === this._token || !ctx.cancelled) this._reportLoadError(e, name); throw e;
    }
    if (token !== this._token || ctx.cancelled) { this._abort(entry); return false; }
    this._loading = null; this._current = entry; this.transitions++; ctx.setProgress(1);
    if (this.resetInputOnChange && g.input) g.input.reset();
    try { if (entry.inst.onEnter) entry.inst.onEnter(ctx); } catch (e) { g._reportError(e, 'scene-enter'); }
    this.emit('enter', { scene: name, from }); g.emit('sceneChange', { scene: name, from });
    return true;
  }
  _reportLoadError(e, name) { this.emit('loadError', { scene: name, error: e }); }
  /** シーン所有のエンティティを破棄する。このとき Node の GPU バッファも解放する（通常の destroy では共有ジオメトリを守るため解放しない）。 */
  _destroyOwned(id) { const go = this.game.objects; const prev = go._disposeGPU; go._disposeGPU = true; try { return this.game.world.destroyOwnedBy(id); } finally { go._disposeGPU = prev; } }
  _cancelLoading() { const e = this._loading; if (!e) return; this._abort(e); }
  _abort(entry) {
    const ctx = entry.ctx; ctx.cancelled = true; const g = this.game;
    g.world.removeSystemsOwnedBy(ctx.id); this._destroyOwned(ctx.id); ctx._cleanup();
    if (this._loading === entry) { this._loading = null; g.world.defaultOwner = 0; }
  }
  /** 現在のシーンを解放して「シーンなし」にする。 */
  async unload() { ++this._token; await Promise.resolve(); if (this._loading) this._cancelLoading(); if (this._current) this._teardown(this._current); }
  _teardown(entry) {
    const g = this.game, ctx = entry.ctx, inst = entry.inst;
    if (this._current === entry) { this._current = null; this.previousName = entry.name; }
    try { if (inst.onExit) inst.onExit(ctx); } catch (e) { g._reportError(e, 'scene-exit'); }
    ctx.cancelled = true;
    g.world.removeSystemsOwnedBy(ctx.id); this._destroyOwned(ctx.id); ctx._cleanup();
    try { if (inst.onUnload) inst.onUnload(ctx); } catch (e) { g._reportError(e, 'scene-unload'); }
    ctx._cleanup(); g.world.defaultOwner = 0;
    this.emit('exit', { scene: entry.name });
  }
  /* フレームごとのフック（Game から呼ばれる。例外はシーン単位で捕捉して続行）。 */
  _fixed(dt) { const e = this._current; if (e && e.inst.onFixedUpdate) { try { e.inst.onFixedUpdate(e.ctx, dt); } catch (x) { this.game._reportError(x, 'scene-fixed'); } } }
  _update(dt) { const e = this._current; if (e && e.inst.onUpdate) { try { e.inst.onUpdate(e.ctx, dt); } catch (x) { this.game._reportError(x, 'scene-update'); } } }
  _late(dt) { const e = this._current; if (e && e.inst.onLateUpdate) { try { e.inst.onLateUpdate(e.ctx, dt); } catch (x) { this.game._reportError(x, 'scene-late'); } } }
  getStats() { return { current: this.current, loading: this.loading, registered: this.defs.size, transitions: this.transitions, tracked: this._current ? this._current.ctx.getStats() : null }; }
  dispose() { ++this._token; if (this._loading) this._cancelLoading(); if (this._current) this._teardown(this._current); this.defs.clear(); this.clearListeners(); }
}
