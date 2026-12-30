/*
 * PlaySession: 編集用シーンとは完全に分離された実行環境。
 *   - 別の canvas に別の MASSIVE ENGINE インスタンスを作り、シーンデータの「複製」から実行用のノードを組み立てる。
 *     → 実行中の変更（物理で動いた位置・spawn・destroy）は編集用データに一切書き戻されない。Stop = 破棄するだけで編集状態に戻る。
 *   - 物理（RigidBodyWorld）・地形（StreamingWorld）・環境・パーティクル・音声・スクリプト（Worker）を連携させる。
 *   - Studio 内の Play と、エクスポートした単体プレイヤー（player-main.js）で同じクラスを使う。
 */
import { loadEngine, ME } from '../core/engine-loader.js?v=2026-12-30-bootfix3';
import { clone, hexToRgb } from '../core/util.js?v=2026-12-30-bootfix3';
import { SceneInstance } from '../core/scene-builder.js?v=2026-12-30-bootfix3';
import { EnvironmentController } from '../core/environment.js?v=2026-12-30-bootfix3';
import { PhysicsBinding } from '../core/physics-builder.js?v=2026-12-30-bootfix3';
import { TerrainSystem } from '../core/terrain-system.js?v=2026-12-30-bootfix3';
import { ScriptHost } from './script-host.js?v=2026-12-30-bootfix3';
import { validateScene, createEntity, defaultComponent, defaultMaterialProps, removeEntity, subtreeIds, addEntity, instantiatePrefabData, insertClone, worldMatrix } from '../core/document.js?v=2026-12-30-bootfix3';
import { mDecompose, mCompose, mMul, mInvert, eulerToQuat, quatToEuler } from '../core/mathx.js?v=2026-12-30-bootfix3';
import { PRIMITIVE_KINDS } from '../core/document.js?v=2026-12-30-bootfix3';
import { EffectEmitters } from '../core/effects.js?v=2026-12-30-bootfix3';
import { AnimationPlayer } from '../core/animations.js?v=2026-12-30-bootfix3';
import { ScreenUIOverlay } from '../core/screen-ui.js?v=2026-12-30-bootfix3';
import { normalizeAudio, audioSource, registerBuiltinSounds, SoundRepeater, soundKind, builtinSoundName, isBuiltinSoundName } from '../core/sounds.js?v=2026-12-30-bootfix3';
import { RuleEngine, describeRule } from '../core/rules.js?v=2026-12-30-bootfix3';
import { FoundationRuntime } from '../core/foundation-runtime.js?v=2026-12-30-bootfix3';
import { normalizeSceneFoundation } from '../core/foundation.js?v=2026-12-30-bootfix3';
import { findSpawn, hasExplicitSpawn, buildWalkColliders, checkSpawnClear, autoColliderIds, WalkController } from '../core/walk-explore.js?v=2026-12-30-bootfix3';
import { runPublishChecks, summarizeMeasuredPerf, explainError } from '../core/publish-check.js?v=2026-12-30-bootfix3';
import { attachWalkTouch, isTouchDevice } from './walk-touch.js?v=2026-12-30-bootfix3';

const FRAME_STRIDE = 13;

export class PlaySession {
  /**
   * @param {{container:HTMLElement, project:object, sceneId:string, assets:any, onLog?:Function, onState?:Function, standalone?:boolean}} o
   * onLog(level, text, source, extra) / onState('running'|'paused'|'stopped'|'error')
   */
  constructor(o) {
    this.container = o.container; this.project = o.project; this.sceneId = o.sceneId; this.assets = o.assets; this.standalone = !!o.standalone;
    // 歩行モード: walk:true で強制ON、false でOFF、未指定(auto)は開始位置がある時だけON
    this.walkOpt = o.walk === undefined ? 'auto' : !!o.walk;
    this.autoColliders = o.autoColliders !== false;
    this.walk = null; this._walkTouch = null; this._walkInput = { moveX: 0, moveY: 0, run: false, jump: false, lookDX: 0, lookDY: 0 };
    this._perfSamples = []; this._perfT = 0; this._lookDrag = null;
    this.onLog = o.onLog || (() => {}); this.onState = o.onState || (() => {});
    this.state = 'idle'; this.engine = null; this.canvas = null; this.hud = null; this.debugOpts = { colliders: false, contacts: false, normals: false, velocity: false, angularVelocity: false, centerOfMass: false, aabb: false, joints: false };
    this._listeners = []; this._keysPrev = new Set(); this._mouse = { x: 0, y: 0, dx: 0, dy: 0, buttons: 0, wheel: 0 }; this._rayResults = []; this._events = []; this.frameCount = 0; this._hudT = 0;
    this._runtime = null;
  }
  log(level, text, src, extra) { try { this.onLog(level, text, src || 'play', extra); } catch (_) { /* 無視 */ } }

  async start() {
    await loadEngine(); const ME_ = ME();
    const scene = this.project.scenes[this.sceneId]; if (!scene) throw new Error('シーンが見つかりません: ' + this.sceneId);
    this.canvas = document.createElement('canvas'); this.canvas.tabIndex = 0; this.canvas.style.cssText = 'width:100%;height:100%;display:block;outline:none;background:#000';
    this.container.innerHTML = ''; this.container.style.position = 'relative'; this.container.appendChild(this.canvas);
    const hasCam = Object.values(scene.entities).some(e => e.components.Camera);
    this.engine = ME_.create({ canvas: this.canvas, controls: hasCam ? false : { distance: 14 }, defaultLights: false, autoStart: false, antialias: true, maxPixelRatio: 1.5, quality: scene.environment.quality || 'medium', onError: e => { const x = explainError(e); this.log('error', x.text + '（原文: ' + x.raw + '）', 'engine'); } });
    this.engine.on('warning', w => this.log('warn', w.message, 'engine'));
    this._bindInput();
    await this._buildScene(this.sceneId);
    this.engine.addUpdate(dt => this._update(dt));
    this.engine.on('beforeRender', () => this._beforeRender());
    this.engine.start(); this.canvas.focus();
    this._setState('running');
    if (this.standalone) this._makeHud();
    return this;
  }

  /* ---------------- シーン構築 / 破棄 ---------------- */
  async _buildScene(sceneId) {
    const ME_ = ME(), eng = this.engine, src = this.project.scenes[sceneId];
    const doc = clone(src), warns = validateScene(doc, this.project.assets); for (const w of warns) this.log('warn', 'シーン検証: ' + w, 'scene');
    this.sceneId = sceneId; this.doc = doc;
    // 歩行モード準備（編集用データは書き換えず、Play 用クローンだけに手を入れる）
    const walkOn = this.walkOpt === true || (this.walkOpt === 'auto' && hasExplicitSpawn(doc));
    this._walkOn = walkOn;
    if (walkOn) {
      const spawn = findSpawn(doc);
      if (spawn.entityId && doc.entities[spawn.entityId]) doc.entities[spawn.entityId].visible = false; // 開始位置の目印は遊ぶ時に隠す
      if (this.autoColliders) {
        const ids = autoColliderIds(doc);
        for (const id of ids) doc.entities[id].components.Collider = defaultComponent('Collider');
        if (ids.length) this.log('info', '歩行モード: 当たり判定を ' + ids.length + ' 個自動生成しました（付けたくない物は tag に no-collider）。', 'walk');
        if (ids.length && !doc.physics.enabled) { doc.physics.enabled = true; this.log('info', '歩行モード: 自動生成した当たり判定を使うため物理を有効にしました（Play 中だけ）。', 'walk'); }
      }
    }
    const rt = this._runtime = { doc, scripts: null, particles: [], audioEntities: [], cameraId: null, idOrder: [], disposed: false };
    const warn = m => this.log('warn', m, 'play');
    // 物理
    rt.physics = null;
    if (doc.physics.enabled) {
      rt.physics = new PhysicsBinding({ engine: eng, instance: null, doc, assets: this.assets, onEvent: ev => { this._events.push(ev); if (ev.type === 'enter' && rt.rules) rt.rules.contact(ev.a, ev.b); }, onWarn: warn });
    } else if (Object.values(doc.entities).some(e => e.components.RigidBody)) warn('シーンの物理設定が無効のため RigidBody は無視されます。');
    // 地形
    rt.terrain = new TerrainSystem({ engine: eng, getDoc: () => doc.terrain, rigid: rt.physics ? rt.physics.rigid : null, onWarn: warn });
    rt.terrain.sync();
    // シーンノード
    rt.instance = new SceneInstance({ engine: eng, scene: doc, assets: this.assets, mode: 'play', heightAt: (x, z) => rt.terrain.heightAt(x, z), onWarn: warn });
    if (rt.physics) rt.physics.instance = rt.instance;
    rt.instance.build();
    rt.env = new EnvironmentController(eng, rt.instance, { onWarn: warn }); rt.env.animate = true; rt.env.apply(doc.environment);
    if (rt.physics) rt.physics.buildAll();
    if (walkOn) this._setupWalk(rt, doc);
    // カメラ
    const cam = Object.values(doc.entities).find(e => e.components.Camera && e.components.Camera.primary) || Object.values(doc.entities).find(e => e.components.Camera);
    rt.cameraId = cam ? cam.id : null;
    // パーティクル・エフェクト・音声
    this._setupParticles(rt); this._setupEffects(rt); this._setupAnimations(rt); this._setupFoundation(rt); this._setupScreenUI(rt); this._setupRules(rt); await this._setupAudio(rt);
    // スクリプト
    await this._setupScripts(rt);
    this.log('info', 'Play 開始: シーン「' + doc.name + '」（エンティティ ' + Object.keys(doc.entities).length + '、物理 ' + (rt.physics ? 'ON' : 'OFF') + '、地形 ' + (doc.terrain.enabled ? 'ON' : 'OFF') + '）', 'play');
  }

  _teardownScene() {
    const rt = this._runtime; if (!rt) return; rt.disposed = true;
    if (this._walkTouch) { this._walkTouch.dispose(); this._walkTouch = null; } this.walk = null;
    if (rt.scripts) rt.scripts.stop();
    for (const p of rt.particles) { try { p.remove(); } catch (_) { /* 無視 */ } }
    if (rt.effects) { try { rt.effects.dispose(); } catch (_) { /* 無視 */ } }
    if (rt.foundation) { try { rt.foundation.dispose(); } catch (_) { /* 無視 */ } rt.foundation = null; }
    if (rt.animations) { try { rt.animations.reset(); } catch (_) { /* 無視 */ } }
    if (rt.screenUI) { try { rt.screenUI.dispose(); } catch (_) { /* 無視 */ } rt.screenUI = null; }
    if (rt.rules) { rt.rules.reset(); rt.rules = null; } rt.ruleTweens = [];
    if (rt.soundRepeater) { rt.soundRepeater.stopAll(); rt.soundRepeater = null; }
    if (this.engine && this.engine.audio) { this._stopAllVoices(rt); try { this.engine.audio.stopMusic(0); } catch (_) { /* 無視 */ } }
    rt.terrain.dispose(); if (rt.physics) rt.physics.dispose(); rt.env.dispose(); rt.instance.dispose();
    this._runtime = null; this._events.length = 0; this._rayResults.length = 0;
  }

  async switchScene(name) {
    const sc = Object.values(this.project.scenes).find(s => s.name === name || s.id === name);
    if (!sc) { this.log('error', 'loadScene: シーンが見つかりません: ' + name, 'script'); return; }
    this._teardownScene(); await this._buildScene(sc.id);
  }

  /* ---------------- 歩行モード ---------------- */
  _setupWalk(rt, doc) {
    const terrainH = rt.terrain && rt.terrain.active ? (x, z) => rt.terrain.heightAt(x, z) : null;
    const colliders = buildWalkColliders(doc, { boundsOf: id => rt.instance.localBounds(id) });
    const spawn = findSpawn(doc);
    this.walk = new WalkController({ spawn, colliders, terrainHeightAt: terrainH });
    rt.walkSpawn = spawn;
    for (const p of checkSpawnClear(doc, colliders, terrainH).problems) this.log('warn', p, 'walk');
    this.log('info', '歩行モード: 開始位置から歩けます（WASD/矢印=移動、Shift=走る、Space=ジャンプ、ドラッグ=視点、R=開始位置へ戻る）。当たり判定 ' + colliders.length + ' 個。', 'walk');
    if (isTouchDevice() && !this._walkTouch) {
      this._walkTouch = attachWalkTouch(this.container, st => { this._walkInput = Object.assign({}, st); });
    }
  }
  /** 歩行モードの ON/OFF（Play 中に切替可。ON にすると開始位置へ戻る）。 */
  setWalkMode(on) {
    this.walkOpt = !!on;
    const rt = this._runtime;
    if (!rt) return;
    if (on && !this.walk) { this._walkOn = true; this._setupWalk(rt, rt.doc); }
    else if (!on) { this.walk = null; this._walkOn = false; if (this._walkTouch) { this._walkTouch.dispose(); this._walkTouch = null; } }
    else if (on && this.walk) this.walk.reset();
  }
  get walkMode() { return !!this.walk; }
  respawn() { if (this.walk) { this.walk.reset(); this.log('info', '開始位置へ戻りました。', 'walk'); } }
  /** 外部（パネル/テスト）から歩行入力を渡す。lookDX/DY は次フレームで消費される。 */
  setWalkInput(patch) { Object.assign(this._walkInput, patch || {}); }
  _updateWalk(dt) {
    const w = this.walk; if (!w) return;
    const keys = (this.engine.input && this.engine.input.keys) || new Set();
    const t = this._walkInput;
    let mx = t.moveX || 0, mz = -(t.moveY || 0);
    if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
    if (keys.has('KeyW') || keys.has('ArrowUp')) mz += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) mz -= 1;
    if (keys.has('KeyR')) { keys.delete('KeyR'); this.respawn(); }
    const r = w.update(dt, { moveX: mx, moveZ: mz, run: !!(t.run || keys.has('ShiftLeft') || keys.has('ShiftRight')),
      jump: !!(t.jump || keys.has('Space')), lookDX: t.lookDX || 0, lookDY: t.lookDY || 0 });
    t.lookDX = 0; t.lookDY = 0;
    if (r.fell) this.log('warn', '落下したため開始位置へ戻りました。床の切れ目や当たり判定不足を確認してください。', 'walk');
  }
  /** 公開前チェック（実測サンプル付き）。 */
  publishCheck() {
    const rt = this._runtime;
    return runPublishChecks({ project: this.project, scene: rt ? rt.doc : this.project.scenes[this.sceneId],
      boundsOf: rt && rt.instance ? id => rt.instance.localBounds(id) : null,
      terrainHeightAt: rt && rt.terrain && rt.terrain.active ? (x, z) => rt.terrain.heightAt(x, z) : null,
      measured: summarizeMeasuredPerf(this._perfSamples) });
  }
  perfSamples() { return this._perfSamples.slice(); }
  measuredPerf() { return summarizeMeasuredPerf(this._perfSamples); }

  /* ---------------- パーティクル・音声 ---------------- */
  _setupParticles(rt) {
    const ME_ = ME(), eng = this.engine;
    for (const e of Object.values(rt.doc.entities)) {
      const P = e.components.Particles; if (!P) continue;
      try {
        const ps = new ME_.ParticleSystem({ capacity: P.capacity, glow: !!P.glow, gravity: P.gravity, drag: P.drag, size: P.size, color: hexToRgb(P.color), sizeOverLife: P.sizeOverLife });
        eng.add(ps.mesh); const off = eng.addSystem(ps);
        const rec = { id: e.id, ps, P, acc: 0, playing: P.playOnStart !== false, remove() { off(); ps.mesh.removeFromParent(); } };
        rt.particles.push(rec);
      } catch (err) { this.log('warn', 'パーティクル「' + e.name + '」: ' + err.message, 'play'); }
    }
  }
  _setupEffects(rt) {
    const ME_ = ME(), eng = this.engine;
    rt.effects = new EffectEmitters({ ParticleSystem: ME_.ParticleSystem, addMesh: m => eng.add(m), addSystem: ps => eng.addSystem(ps), getNode: id => rt.instance && rt.instance.getNode(id), onWarn: m => this.log('warn', m, 'effect') });
    rt.effects.sync(rt.doc);
  }
  _setupAnimations(rt) {
    rt.animations = new AnimationPlayer({ getNode: id => rt.instance && rt.instance.getNode(id) });
    rt.animDt = 0;
    rt.animations.sync(rt.doc);
  }
  _setupFoundation(rt) {
    rt.foundation = new FoundationRuntime({ ME: ME(), engine: this.engine, mode: 'play',
      getNode: id => rt.instance && rt.instance.getNode(id),
      getContent: id => rt.instance ? rt.instance.contentNodes(id) : [],
      assets: this.assets,
      getInputKeys: () => (this.engine.input && this.engine.input.keys) || new Set(),
      onWarn: m => this.log('warn', m, 'foundation'),
      onEvent: ev => {
        this.log('info', '基盤イベント: ' + ev.name + (ev.type === 'state' ? '（状態）' : ''), 'foundation');
        this._events.push({ type: 'foundation', foundationType: ev.type, name: ev.name, id: ev.entityId, from: ev.from || null, sound: ev.sound || '' });
        if (ev.sound) {
          const audio = this.engine.audio || this.engine.enableAudio();
          if (audio && audio.supported) { audio.unlock(); registerBuiltinSounds(audio); audio.play(builtinSoundName(ev.sound), {}); }
        }
      },
      applyPost: post => this._applyFoundationPost(rt, post) });
    rt.foundation.sync(rt.doc);
  }
  _applyFoundationPost(rt, post) {
    const base = rt.doc.environment;
    const active = post.bloom > 0 || post.vignette > 0 || post.contrast !== 1 || post.saturation !== 1 || post.warm !== 0;
    if (!active) { rt.env.apply(base); return; }
    const env = JSON.parse(JSON.stringify(base));
    env.post = env.post || {};
    if (post.bloom > 0) env.post.bloom = { ...(env.post.bloom || {}), enabled: true, intensity: post.bloom };
    if (post.vignette > 0) env.post.vignette = { ...(env.post.vignette || {}), enabled: true, strength: post.vignette };
    if (post.contrast !== 1 || post.saturation !== 1 || post.warm !== 0) env.post.colorGrade = { ...(env.post.colorGrade || {}), enabled: true, contrast: post.contrast, saturation: post.saturation, temperature: post.warm };
    rt.env.apply(env);
  }
  /** 画面UIの名前付き数値接続（bindValue）と {名前} 差し込みを反映する。 */
  _updateBoundUI(rt) {
    if (!rt.foundation) return;
    let changed = false;
    for (const e of Object.values(rt.doc.entities)) {
      const ui = e.components.ScreenUI; if (!ui) continue;
      if (ui.bindValue && Object.prototype.hasOwnProperty.call(rt.foundation.values, ui.bindValue)) {
        const v = Math.min(1, Math.max(0, rt.foundation.values[ui.bindValue] / (ui.bindMax || 100)));
        if (Math.abs((ui.value || 0) - v) > 0.0001) { ui.value = v; changed = true; }
      }
      if (typeof ui.text === 'string' && ui.text.includes('{')) {
        if (!rt.uiTemplates) rt.uiTemplates = new Map();
        if (!rt.uiTemplates.has(e.id)) rt.uiTemplates.set(e.id, ui.text);
        const tpl = rt.uiTemplates.get(e.id);
        const next = tpl.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m, name) => name === 'score' ? String(rt.rules ? rt.rules.score : 0) : (Object.prototype.hasOwnProperty.call(rt.foundation.values, name) ? String(Math.round(rt.foundation.values[name] * 100) / 100) : m));
        if (ui.text !== next) { ui.text = next; changed = true; }
      }
    }
    if (changed) this._syncScreenUI(rt);
  }
  _setupScreenUI(rt) {
    rt.screenUI = new ScreenUIOverlay(this.container, { onButton: entry => {
      this.log('info', '画面UIボタン「' + (entry.item.text || entry.name) + '」が押されました', 'ui');
      this._events.push({ type: 'ui', id: entry.id, name: entry.name, text: entry.item.text });
      if (rt.rules) rt.rules.button(entry.id, rt.doc);
      if (this.canvas) this.canvas.focus();
    } });
    rt.screenUI.sync(rt.doc);
  }
  _syncScreenUI(rt) { if (rt && rt.screenUI) rt.screenUI.sync(rt.doc); }

  /* ---------------- ゲームのルール ---------------- */
  _setupRules(rt) {
    rt.ruleTweens = [];
    // 画面UIの文字の {score} は点の表示場所。元の文字を控えておく
    rt.scoreTemplates = new Map();
    for (const e of Object.values(rt.doc.entities)) {
      const ui = e.components.ScreenUI;
      if (ui && typeof ui.text === 'string' && ui.text.includes('{score}')) rt.scoreTemplates.set(e.id, ui.text);
    }
    rt.rules = new RuleEngine({ onAction: ev => this._ruleAction(rt, ev) });
    rt.rules.sync(rt.doc);
    this._applyScoreText(rt);
  }
  _applyScoreText(rt) {
    if (!rt.scoreTemplates || !rt.scoreTemplates.size) return;
    let changed = false;
    for (const [id, tpl] of rt.scoreTemplates) {
      const e = rt.doc.entities[id]; if (!e || !e.components.ScreenUI) continue;
      const next = tpl.split('{score}').join(String(rt.rules ? rt.rules.score : 0));
      if (e.components.ScreenUI.text !== next) { e.components.ScreenUI.text = next; changed = true; }
    }
    if (changed) this._syncScreenUI(rt);
  }
  _ruleAction(rt, { ownerId, rule, score }) {
    const owner = rt.doc.entities[ownerId];
    const targetId = rule.target && rt.doc.entities[rule.target] ? rule.target : ownerId;
    const target = rt.doc.entities[targetId];
    this.log('info', 'ルール: ' + describeRule(rule, target && target.name) + '（' + (owner ? owner.name : ownerId) + '）', 'rule');
    switch (rule.action) {
      case 'score': this._applyScoreText(rt); break;
      case 'hide': case 'show': {
        if (!target) break;
        const v = rule.action === 'show';
        target.visible = v;
        const g = rt.instance.getNode(targetId); if (g) g.visible = v;
        this._syncScreenUI(rt);
        if (!v) this._stopEntityAudio(rt, targetId);
        else if (target.components.Audio && audioSource(target.components.Audio)) this._startEntityAudio(rt, target);
        break;
      }
      case 'open': {
        if (!target) break;
        // 扉が開く: 対象を Y 軸まわりに rule.value 度、0.8 秒かけて回す
        rt.ruleTweens = (rt.ruleTweens || []).filter(t => t.id !== targetId);
        rt.ruleTweens.push({ id: targetId, from: target.rotation[1], to: target.rotation[1] + rule.value, t: 0, dur: 0.8 });
        break;
      }
      case 'sound': {
        const audio = this.engine.audio || this.engine.enableAudio();
        if (audio && audio.supported) { audio.unlock(); registerBuiltinSounds(audio); audio.play(builtinSoundName(rule.sound), {}); }
        break;
      }
      case 'text': {
        if (!target) break;
        const text = String(rule.text || '').split('{score}').join(String(score));
        if (target.components.ScreenUI) { target.components.ScreenUI.text = text; rt.scoreTemplates.set(targetId, String(rule.text || '')); this._syncScreenUI(rt); }
        else this.log('warn', 'ルール: 「' + target.name + '」には画面UIが無いため文字を変えられません。', 'rule');
        break;
      }
      case 'bar': {
        if (!target) break;
        if (target.components.ScreenUI) { const ui = target.components.ScreenUI; ui.value = Math.min(1, Math.max(0, (ui.value || 0) + rule.value)); this._syncScreenUI(rt); }
        else this.log('warn', 'ルール: 「' + target.name + '」には画面UIが無いためバーを変えられません。', 'rule');
        break;
      }
      default: break;
    }
  }
  /** 毎フレーム: ルールの timer・近さ判定と、扉の開きアニメーション。 */
  _updateRules(rt, dt) {
    if (rt.rules && rt.rules.active) {
      const positions = new Map();
      for (const e of Object.values(rt.doc.entities)) {
        if (!e.components.Mesh || e.visible === false) continue;
        if (e.components.Mesh.primitive === 'plane') continue; // 地面は触れた相手にしない
        const g = rt.instance.getNode(e.id); if (!g) continue;
        const m = g.worldMatrix; positions.set(e.id, [m[12], m[13], m[14]]);
      }
      rt.rules.update(dt, positions, rt.doc);
    }
    if (rt.ruleTweens && rt.ruleTweens.length) {
      for (const tw of rt.ruleTweens) {
        tw.t += dt;
        const k = Math.min(1, tw.t / tw.dur), ease = 1 - Math.pow(1 - k, 3);
        const e = rt.doc.entities[tw.id]; if (!e) continue;
        e.rotation[1] = tw.from + (tw.to - tw.from) * ease;
        const g = rt.instance.getNode(tw.id);
        if (g) { const q = eulerToQuat(e.rotation); g.setQuaternion(q[0], q[1], q[2], q[3]); }
      }
      rt.ruleTweens = rt.ruleTweens.filter(tw => tw.t < tw.dur && rt.doc.entities[tw.id]);
    }
  }
  async _setupAudio(rt) {
    const list = Object.values(rt.doc.entities).filter(e => e.components.Audio && audioSource(e.components.Audio));
    rt.audioNames = new Map(); for (const a of Object.values(this.assets.assets)) if (a.type === 'audio') rt.audioNames.set(a.name, a.id);
    rt.soundRepeater = new SoundRepeater();
    rt.audioVoices = new Map(); // entityId -> 声（破棄時に止める）
    rt.scriptVoices = new Map(); // スクリプトが鳴らした声（名前 -> Set）
    if (!list.length && !rt.audioNames.size) return;
    const audio = this.engine.enableAudio(); if (!audio.supported) { this.log('warn', 'このブラウザでは音声を利用できません。', 'play'); return; }
    audio.unlock();
    registerBuiltinSounds(audio); // 内蔵の音（ファイル不要）。スクリプトからも builtin:成功 等で鳴らせる
    for (const aid of rt.audioNames.values()) { const url = this.assets.objectUrl(aid); if (url) { try { await audio.load(aid, url); } catch (e) { this.log('warn', '音声を読み込めません (' + aid + '): ' + e.message, 'play'); } } }
    for (const e of list) this._startEntityAudio(rt, e);
  }
  _entityHidden(rt, e) {
    for (let x = e; x; x = x.parent ? rt.doc.entities[x.parent] : null) if (x.visible === false) return true;
    return false;
  }
  /** オブジェクトの音を 1 回鳴らす。戻り値は声（鳴らせなければ null）。 */
  _playEntityAudio(rt, e) {
    const audio = this.engine && this.engine.audio; if (!audio || !audio.supported) return null;
    const A = normalizeAudio(e.components.Audio), src = audioSource(A); if (!src) return null;
    const W = mDecompose(worldMatrix(rt.doc, e.id));
    const foundation = normalizeSceneFoundation(rt.doc.foundation);
    const group = foundation.mixer.groups.find(g => g.name === A.group);
    let volume = A.volume * foundation.mixer.master * (group ? group.volume : 1);
    if (A.spatial && rt.cameraId) {
      const cg = rt.instance.getNode(rt.cameraId);
      if (cg) {
        const cm = cg.worldMatrix, d = Math.hypot(W.p[0] - cm[12], W.p[1] - cm[13], W.p[2] - cm[14]);
        if (d > A.range) return null; // 届く範囲の外では鳴らさない
        volume *= Math.max(0, 1 - d / Math.max(0.1, A.range)) * 0.7 + 0.3;
      }
    }
    const rate = A.pitch * (A.pitchVar > 0 ? 1 - A.pitchVar + Math.random() * A.pitchVar * 2 : 1);
    const voice = audio.play(src.type === 'asset' ? src.id : src.name, {
      volume, loop: A.loop && !(A.repeatInterval > 0), rate,
      position: A.spatial ? W.p : undefined,
    });
    if (voice) {
      if (!rt.audioVoices) rt.audioVoices = new Map();
      if (!rt.audioVoices.has(e.id)) rt.audioVoices.set(e.id, new Set());
      rt.audioVoices.get(e.id).add(voice);
    }
    return voice;
  }
  /** 開始時の再生（繰り返し間隔があればタイマーで鳴らし直す）。 */
  _startEntityAudio(rt, e) {
    const A = normalizeAudio(e.components.Audio);
    if (!A.playOnStart || this._entityHidden(rt, e)) return;
    this._playEntityAudio(rt, e);
    if (A.loop && A.repeatInterval > 0) {
      if (!rt.soundRepeater) rt.soundRepeater = new SoundRepeater();
      rt.soundRepeater.start(e.id, A.repeatInterval, () => {
        const cur = rt.doc.entities[e.id];
        if (!cur || rt.disposed || this.state !== 'running' || this._entityHidden(rt, cur)) return;
        this._playEntityAudio(rt, cur);
      });
    }
  }
  _stopEntityAudio(rt, id) {
    if (rt.soundRepeater) rt.soundRepeater.stop(id);
    const voices = rt.audioVoices && rt.audioVoices.get(id);
    if (voices && this.engine && this.engine.audio) for (const v of voices) { try { this.engine.audio.stop(v); } catch (_) { /* 無視 */ } }
    if (rt.audioVoices) rt.audioVoices.delete(id);
  }
  _stopAllVoices(rt) {
    if (!this.engine || !this.engine.audio) return;
    if (rt.audioVoices) for (const id of Array.from(rt.audioVoices.keys())) this._stopEntityAudio(rt, id);
    if (rt.scriptVoices) for (const voices of rt.scriptVoices.values()) for (const v of voices) { try { this.engine.audio.stop(v); } catch (_) { /* 無視 */ } }
    if (rt.scriptVoices) rt.scriptVoices.clear();
  }

  /* ---------------- スクリプト ---------------- */
  _descriptor(rt, e) {
    const W = mDecompose(worldMatrix(rt.doc, e.id)), S = e.components.Scripts;
    return { id: e.id, name: e.name, tag: e.tag, layer: e.layer, p: W.p, q: W.q, s: W.s, visible: e.visible, body: !!(e.components.RigidBody), scripts: S ? S.items.filter(i => i.enabled !== false).map(i => ({ script: i.script, props: i.props || {} })) : [] };
  }
  async _setupScripts(rt) {
    const ents = Object.values(rt.doc.entities), scripted = ents.filter(e => e.components.Scripts && e.components.Scripts.items.some(i => i.enabled !== false));
    rt.idOrder = Object.keys(rt.doc.entities);
    if (!scripted.length) { rt.scripts = null; return; }
    const ids = new Set(); for (const e of scripted) for (const i of e.components.Scripts.items) ids.add(i.script);
    // Prefab から生成されうるスクリプトも含める（全 script アセットを渡す）
    for (const a of Object.values(this.assets.assets)) if (a.type === 'script') ids.add(a.id);
    const scripts = Array.from(ids).map(id => this.assets.get(id)).filter(a => a && a.type === 'script').map(a => ({ id: a.id, name: a.name, source: a.text }));
    const host = new ScriptHost({
      onLog: l => this.log(l.level, l.text, l.src ? 'script:' + l.src : 'script'),
      onError: m => this.log('error', (m.script ? '[' + m.script + (m.entity ? '@' + m.entity : '') + (m.where ? ' ' + m.where : '') + '] ' : '') + m.message, 'script', { scriptId: m.scriptId, line: m.line, col: m.col, stack: m.stack }),
      onFatal: err => { this.log('error', err.message, 'script'); this._fatal(err); },
      onCommands: cmds => { if (this._runtime === rt) for (const c of cmds) this._command(rt, c); },
      timeoutMs: this.project.settings && this.project.settings.scriptTimeoutMs || 2000
    });
    rt.scripts = host;
    await host.start({ entities: ents.map(e => this._descriptor(rt, e)), scripts, idOrder: rt.idOrder, foundation: rt.foundation ? rt.foundation.snapshot(rt.doc) : { values: {}, entities: {} } });
  }

  _fatal(err) { const x = explainError(err); this.log('error', x.text + '（原文: ' + x.raw + '）', 'play'); this._setState('error'); this.stop(true); }

  /* ---------------- コマンド（Worker → 本体） ---------------- */
  _setNodeWorld(rt, id, p, q, s) {
    const g = rt.instance.getNode(id); if (!g) return;
    let T = { p, q, s };
    if (g.parent && g.parent !== rt.instance.root && !g.userData.detached) {
      const pw = g.parent.updateWorldMatrix(), inv = mInvert(Array.from(pw)); if (inv) { const l = mMul(inv, mCompose(p, q, s)); T = mDecompose(l); }
    }
    g.setPosition(T.p[0], T.p[1], T.p[2]); g.setQuaternion(T.q[0], T.q[1], T.q[2], T.q[3]); g.setScale(T.s[0], T.s[1], T.s[2]);
  }
  _command(rt, c) {
    const phys = rt.physics, inst = rt.instance;
    switch (c.t) {
      case 'xf': { if (phys && phys.handleOf(c.id) !== null) phys.setTransform(c.id, c.p, c.q); this._setNodeWorld(rt, c.id, c.p, c.q, c.s); break; }
      case 'vel': if (phys) phys.setVelocity(c.id, c.v); break;
      case 'angvel': if (phys) phys.setAngularVelocity(c.id, c.v); break;
      case 'force': if (phys) phys.applyForce(c.id, c.v); break;
      case 'impulse': if (phys) phys.applyImpulse(c.id, c.v); break;
      case 'gravity': if (phys) phys.setGravity(c.v); break;
      case 'color': for (const n of inst.contentNodes(c.id)) if (n.material && !n.userData.noPick) { try { n.material.setColor(c.v); } catch (_) { /* 不正な色は無視 */ } } break;
      case 'visible': { const g = inst.getNode(c.id); if (g) g.visible = !!c.v; const e = rt.doc.entities[c.id]; if (e) { e.visible = !!c.v; this._syncScreenUI(rt); if (!c.v) this._stopEntityAudio(rt, c.id); else if (e.components.Audio && audioSource(e.components.Audio)) this._startEntityAudio(rt, e); } break; }
      case 'destroy': this._destroyEntity(rt, c.id); break;
      case 'spawn': this._spawn(rt, c); break;
      case 'raycast': this._rayResults.push(this._raycast(rt, c)); break;
      case 'audio': {
        const builtin = isBuiltinSoundName(c.name) ? c.name : (soundKind(c.name) ? builtinSoundName(c.name) : null);
        const a = this.engine.audio || (builtin ? this.engine.enableAudio() : null);
        if (a && builtin) a.unlock();
        const id = builtin || (rt.audioNames && rt.audioNames.get(c.name));
        if (a && a.supported && builtin) registerBuiltinSounds(a);
        if (a && id) {
          const v = a.play(id, c.o || {});
          if (v) { if (!rt.scriptVoices) rt.scriptVoices = new Map(); if (!rt.scriptVoices.has(c.name)) rt.scriptVoices.set(c.name, new Set()); rt.scriptVoices.get(c.name).add(v); }
        } else this.log('warn', 'audio.play: 音「' + c.name + '」がありません（音声アセット名か内蔵音 builtin:success 等）。', 'script');
        break;
      }
      case 'audioStop': {
        if (this.engine.audio) {
          const voices = c.name && rt.scriptVoices && rt.scriptVoices.get(c.name);
          if (voices) { for (const v of voices) { try { this.engine.audio.stop(v); } catch (_) { /* 無視 */ } } rt.scriptVoices.delete(c.name); }
          else if (!c.name) { this._stopAllVoices(rt); this.engine.audio.stopMusic(0); }
          else this.engine.audio.stopMusic(0);
        }
        break;
      }
      case 'foundation': this._foundationCommand(rt, c); break;
      case 'pointerLock': try { if (c.v) this.canvas.requestPointerLock(); else document.exitPointerLock(); } catch (_) { /* ユーザー操作が必要 */ } break;
      case 'loadScene': setTimeout(() => this.switchScene(c.name).catch(e => this.log('error', e.message, 'script')), 0); break;
      default: break;
    }
  }
  /** スクリプト → 基盤（発生器・ビーム・クリップ・状態・名前付き数値・イベント）。 */
  _foundationCommand(rt, c) {
    const f = rt.foundation;
    if (!f) { this.log('warn', '基盤が無いためスクリプトの基盤操作を無視しました: ' + c.op, 'script'); return; }
    const id = c.id && rt.doc.entities[c.id] ? c.id : null;
    const needId = () => { if (!id) this.log('warn', '基盤操作の対象がありません: ' + c.op + '（' + c.id + '）', 'script'); return !!id; };
    switch (c.op) {
      case 'value.set': if (!f.setValue(c.name, c.value)) this.log('warn', '名前付き数値の名前が不正です: ' + c.name + '（英字と _ で始めてください）', 'script'); break;
      case 'event.fire': f.fireEvent(c.name); break;
      case 'emitter.play': if (needId()) f.setEmitterEnabled(id, true); break;
      case 'emitter.stop': if (needId()) f.setEmitterEnabled(id, false); break;
      case 'emitter.burst': if (needId()) f.burstEmitter(id, c.count); break;
      case 'emitter.rateMul': if (needId()) f.setEmitterRateMul(id, c.value); break;
      case 'beam.play': if (needId()) f.setBeamEnabled(id, true); break;
      case 'beam.stop': if (needId()) f.setBeamEnabled(id, false); break;
      case 'beam.restart': if (needId()) f.restartBeam(id); break;
      case 'beam.widthMul': if (needId()) f.setBeamWidthMul(id, c.value); break;
      case 'clip.play': if (needId()) f.playClip(id, c.restart); break;
      case 'clip.pause': if (needId()) f.pauseClip(id); break;
      case 'clip.stop': if (needId()) f.stopClip(id); break;
      case 'clip.seek': if (needId()) f.seekClip(id, c.value); break;
      case 'clip.speed': if (needId()) f.setClipSpeed(id, c.value); break;
      case 'clip.weight': if (needId()) f.setClipWeight(id, c.value); break;
      case 'state.set': if (needId() && !f.setState(id, c.name)) this.log('warn', '状態グラフに状態「' + c.name + '」がありません（' + (rt.doc.entities[id] || {}).name + '）。', 'script'); break;
      default: this.log('warn', '知らない基盤操作です: ' + c.op, 'script'); break;
    }
  }
  _raycast(rt, c) {
    const ME_ = ME(), ray = new ME_.Ray(c.o, c.d), hits = this.engine.raycast(ray, { maxDistance: c.max, filter: n => !!rt.instance.entityIdFromNode(n) && !n.userData.noPick });
    for (const h of hits) { const id = rt.instance.entityIdFromNode(h.object); if (id) return { rid: c.rid, hit: { id, distance: h.distance, point: h.point, normal: h.normal } }; }
    return { rid: c.rid, hit: null };
  }
  _destroyEntity(rt, id) {
    if (!rt.doc.entities[id]) return; const ids = subtreeIds(rt.doc, id);
    for (const x of ids) { this._stopEntityAudio(rt, x); if (rt.physics) rt.physics.removeEntity(x); const i = rt.particles.findIndex(p => p.id === x); if (i >= 0) { rt.particles[i].remove(); rt.particles.splice(i, 1); } }
    removeEntity(rt.doc, id); rt.instance.syncStructure(); if (rt.effects) rt.effects.sync(rt.doc); if (rt.animations) rt.animations.sync(rt.doc); if (rt.foundation) rt.foundation.sync(rt.doc); if (rt.rules) rt.rules.sync(rt.doc); this._syncScreenUI(rt); rt.idOrder = Object.keys(rt.doc.entities);
    if (rt.scripts) rt.scripts.send({ type: 'idOrder', idOrder: rt.idOrder });
  }
  _spawn(rt, c) {
    const doc = rt.doc; let ids = [];
    const parent = c.parent && doc.entities[c.parent] ? c.parent : null;
    if (PRIMITIVE_KINDS.includes(c.kind)) {
      const C = { Mesh: Object.assign(defaultComponent('Mesh'), { primitive: c.kind }), Material: Object.assign(defaultComponent('Material'), { props: Object.assign(defaultMaterialProps(), c.color ? { color: c.color } : {}) }) };
      if (c.physics) { const ph = typeof c.physics === 'object' ? c.physics : {}; C.RigidBody = Object.assign(defaultComponent('RigidBody'), { type: ph.type || 'dynamic', mass: ph.mass || 1, restitution: ph.restitution || 0, friction: ph.friction === undefined ? 0.5 : ph.friction }); }
      const e = createEntity({ id: c.id, name: c.name, tag: c.tag, position: c.p, rotation: c.r, scale: c.s, components: C }); addEntity(doc, e, parent); ids = [e.id];
    } else {
      const a = Object.values(this.assets.assets).find(x => x.type === 'prefab' && x.name === c.kind);
      if (!a) { this.log('error', 'spawn: 「' + c.kind + '」はプリミティブ名でも Prefab 名でもありません。', 'script'); return; }
      const cl = instantiatePrefabData(a.data), root = cl.entities[0], old = root.id;
      for (const e of cl.entities) { if (e.parent === old) e.parent = c.id; }
      root.id = c.id; root.name = c.name || root.name; root.position = c.p.slice(); root.rotation = c.r.slice(); if (c.s) root.scale = c.s.slice();
      insertClone(doc, cl, parent, -1, { renameRoot: false }); ids = cl.entities.map(e => e.id);
      if (c.color) { const M = root.components.Material; if (M) { M.asset = null; M.props = Object.assign({}, M.props, { color: c.color }); } }
    }
    rt.instance.syncStructure(); if (rt.effects) rt.effects.sync(doc); if (rt.animations) rt.animations.sync(doc); if (rt.foundation) rt.foundation.sync(doc); if (rt.rules) rt.rules.sync(doc); this._syncScreenUI(rt); if (rt.physics) rt.physics.addEntities(ids);
    for (const id of ids) { const e = doc.entities[id]; if (e && e.components.Audio && audioSource(e.components.Audio)) { if (!this.engine.audio) this._setupAudio(rt).catch(() => {}); else this._startEntityAudio(rt, e); } }
    rt.idOrder = Object.keys(doc.entities);
    if (rt.scripts) rt.scripts.send({ type: 'entities', entities: ids.map(id => this._descriptor(rt, doc.entities[id])), idOrder: rt.idOrder });
  }

  /* ---------------- 毎フレーム ---------------- */
  _bindInput() {
    const c = this.canvas, on = (t, ty, fn, o) => { t.addEventListener(ty, fn, o); this._listeners.push(() => t.removeEventListener(ty, fn, o)); };
    on(c, 'pointermove', e => { const r = c.getBoundingClientRect(); this._mouse.x = e.clientX - r.left; this._mouse.y = e.clientY - r.top; this._mouse.dx += e.movementX || 0; this._mouse.dy += e.movementY || 0;
      if (this.walk && this._lookDrag && e.pointerId === this._lookDrag.id) { this._walkInput.lookDX += (e.clientX - this._lookDrag.x) * 2.2; this._walkInput.lookDY += (e.clientY - this._lookDrag.y) * 2.2; this._lookDrag.x = e.clientX; this._lookDrag.y = e.clientY; } });
    on(c, 'pointerdown', e => { this._mouse.buttons = e.buttons; c.focus(); if (this.walk && e.pointerType !== 'touch') this._lookDrag = { id: e.pointerId, x: e.clientX, y: e.clientY }; if (this.engine.audio) this.engine.audio.unlock(); else if (Object.values((this._runtime && this._runtime.doc.entities) || {}).some(x => x.components.Audio && audioSource(x.components.Audio))) this._setupAudio(this._runtime).catch(() => {}); });
    on(c, 'pointerup', e => { this._mouse.buttons = e.buttons; if (this._lookDrag && e.pointerId === this._lookDrag.id) this._lookDrag = null; });
    on(c, 'wheel', e => { this._mouse.wheel += e.deltaY; }, { passive: true });
    on(c, 'contextmenu', e => e.preventDefault());
    on(window, 'keydown', e => { if (this.state === 'running' && document.activeElement === c && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault(); });
  }
  _update(dt) {
    const rt = this._runtime; if (!rt || this.state !== 'running') return;
    this.frameCount++;
    // 地形ストリーミングの中心: カメラ（無ければ軌道カメラの注視点）
    if (rt.terrain.active) { const cp = this.engine.camera.position; rt.terrain.update([cp[0], cp[1], cp[2]], this.engine.camera); }
    // パーティクル
    for (const r of rt.particles) {
      if (!r.playing) continue; const g = rt.instance.getNode(r.id); if (!g) continue; const m = g.worldMatrix, P = r.P;
      r.acc += P.rate * dt; const n = Math.floor(r.acc); r.acc -= n; if (n <= 0) continue;
      r.ps.emit({ x: m[12], y: m[13], z: m[14], count: n, speed: P.speed, spread: P.spread, direction: P.direction, life: P.life, size: P.size, color: hexToRgb(P.color), radius: P.radius });
    }
    rt.animDt = (rt.animDt || 0) + dt;
    this._updateRules(rt, dt);
    if (rt.effects) rt.effects.update(dt, rt.doc);
    if (rt.foundation) { rt.foundation.update(dt, rt.doc); this._updateBoundUI(rt); }
    rt.instance.updateAnimations(dt);
    this._updateWalk(dt);
    if ((this._perfT += dt) > 0.25) { this._perfT = 0; try { const st = this.engine.getStats(); this._perfSamples.push({ fps: st.fps, drawCalls: st.drawCalls, triangles: st.triangles }); if (this._perfSamples.length > 240) this._perfSamples.shift(); } catch (_) { /* 実測できない時は入れない */ } }
    rt.env.update(dt);
    if (this.engine.audio && rt.cameraId) { const g = rt.instance.getNode(rt.cameraId); if (g) { const m = g.worldMatrix; this.engine.audio.setListener([m[12], m[13], m[14]], [-m[8], -m[9], -m[10]], [m[4], m[5], m[6]]); } }
    if (rt.scripts) this._tickScripts(rt, dt);
    this._mouse.dx = 0; this._mouse.dy = 0; this._mouse.wheel = 0;
    if (this._hudEl && (this._hudT += dt) > 0.5) { this._hudT = 0; this._hudEl.textContent = this._hudText(); }
  }
  _tickScripts(rt, dt) {
    const keys = this.engine.input.keys, pressed = [], released = [];
    for (const k of keys) if (!this._keysPrev.has(k)) pressed.push(k);
    for (const k of this._keysPrev) if (!keys.has(k)) released.push(k);
    this._keysPrev = new Set(keys);
    const ids = rt.idOrder, xf = new Float64Array(ids.length * FRAME_STRIDE);
    for (let i = 0; i < ids.length; i++) {
      const g = rt.instance.getNode(ids[i]); if (!g) continue; const m = g.worldMatrix, o = i * FRAME_STRIDE, d = mDecompose(m);
      xf[o] = d.p[0]; xf[o + 1] = d.p[1]; xf[o + 2] = d.p[2]; xf[o + 3] = d.q[0]; xf[o + 4] = d.q[1]; xf[o + 5] = d.q[2]; xf[o + 6] = d.q[3]; xf[o + 7] = d.s[0]; xf[o + 8] = d.s[1]; xf[o + 9] = d.s[2];
      if (rt.physics) { const v = rt.physics.velocityOf(ids[i]); if (v) { xf[o + 10] = v[0]; xf[o + 11] = v[1]; xf[o + 12] = v[2]; } }
    }
    const m = this._mouse, ok = rt.scripts.tick({ dt, time: this.engine._time, xf, idOrder: undefined, events: this._events.splice(0), rayResults: this._rayResults.splice(0), foundation: rt.foundation ? rt.foundation.snapshot(rt.doc) : undefined, input: { down: Array.from(keys), pressed, released, mouse: { x: m.x, y: m.y, dx: m.dx, dy: m.dy, buttons: m.buttons, wheel: m.wheel } } });
    void ok;
  }
  _beforeRender() {
    const rt = this._runtime; if (!rt) return; const cam = this.engine.camera;
    // アニメーションは物理の姿勢同期の後・描画直前に適用する（物理で動いた姿勢を基準に相対オフセットを重ねる）
    if (rt.animations) { rt.animations.update(rt.animDt || 0, rt.doc); rt.animDt = 0; }
    if (rt.foundation) rt.foundation.applyPose(rt.doc);
    if (this.walk) {
      const p = this.walk.eyePosition(), q = this.walk.eyeQuaternion();
      cam.fov = 68; cam.near = 0.08; cam.far = 4000;
      cam.setPosition(p[0], p[1], p[2]); cam.setQuaternion(q[0], q[1], q[2], q[3]);
    } else if (rt.foundation && rt.foundation.cameraPose) {
      const pose = rt.foundation.cameraPose;
      cam.fov = pose.fov; cam.near = 0.1; cam.far = 4000;
      cam.setPosition(pose.p[0], pose.p[1], pose.p[2]); cam.setQuaternion(pose.q[0], pose.q[1], pose.q[2], pose.q[3]);
    } else if (rt.cameraId) {
      const g = rt.instance.getNode(rt.cameraId), e = rt.doc.entities[rt.cameraId];
      if (g && e) { const C = e.components.Camera, d = mDecompose(Array.from(g.updateWorldMatrix())); cam.fov = rt.foundation && rt.foundation.fovOverride !== null ? rt.foundation.fovOverride : C.fov; cam.near = C.near; cam.far = C.far; cam.setPosition(d.p[0], d.p[1], d.p[2]); cam.setQuaternion(d.q[0], d.q[1], d.q[2], d.q[3]); }
    }
    rt.instance.syncAllLights();
    this._drawDebug(rt);
  }
  _drawDebug(rt) {
    const o = this.debugOpts, any = Object.values(o).some(Boolean), eng = this.engine;
    if (!any) { if (eng.debug) eng.debug.enabled = false; return; }
    const dbg = eng.enableDebugDraw(); dbg.enabled = true;
    if (rt.physics && (o.colliders || o.contacts || o.normals || o.velocity || o.angularVelocity || o.centerOfMass || o.aabb)) dbg.rigidBodyWorld(rt.physics.rigid, { shapes: o.colliders, contacts: o.contacts, normals: o.normals, depth: o.contacts, velocity: o.velocity, angularVelocity: o.angularVelocity, centerOfMass: o.centerOfMass, aabb: o.aabb });
    if (o.joints && rt.physics) for (const c of rt.physics.constraints.values()) { if (c.pa && c.pb) { dbg.line(c.pa[0], c.pa[1], c.pa[2], c.pb[0], c.pb[1], c.pb[2], '#facc15'); dbg.point(c.pa[0], c.pa[1], c.pa[2], 0.08, '#facc15'); } }
  }
  setDebug(opts) { Object.assign(this.debugOpts, opts); }

  /* ---------------- 状態 ---------------- */
  pause() {
    if (this.state !== 'running') return; this._setState('paused'); const rt = this._runtime;
    if (rt && rt.physics) rt.physics.rigid.pause(); if (this.engine.audio) this.engine.audio.pause();
  }
  resume() {
    if (this.state !== 'paused') return; const rt = this._runtime;
    if (rt && rt.physics) rt.physics.rigid.resume(); if (this.engine.audio) this.engine.audio.resume(); this._setState('running'); if (this.canvas) this.canvas.focus();
  }
  _setState(s) { this.state = s; try { this.onState(s); } catch (_) { /* 無視 */ } }
  stats() {
    const rt = this._runtime, e = this.engine; if (!e) return null; const st = e.getStats();
    return { fps: st.fps, drawCalls: st.drawCalls, triangles: st.triangles, walk: !!this.walk, walkPosition: this.walk ? this.walk.pos.slice() : null, measured: this.measuredPerf(), entities: rt ? Object.keys(rt.doc.entities).length : 0, bodies: rt && rt.physics ? rt.physics.rigid.bodyCount : 0, scriptMs: rt && rt.scripts ? rt.scripts.lastMs : 0, terrain: rt && rt.terrain.active ? rt.terrain.stats() : null };
  }
  _hudText() { const s = this.stats(); return s ? 'FPS ' + s.fps.toFixed(0) + ' | draw ' + s.drawCalls + ' | tri ' + s.triangles + ' | bodies ' + s.bodies : ''; }
  _makeHud() { const h = document.createElement('div'); h.style.cssText = 'position:absolute;left:8px;top:8px;font:12px monospace;color:#fff;background:#0008;padding:2px 6px;border-radius:3px;pointer-events:none'; this.container.appendChild(h); this._hudEl = h; }

  stop(fromError = false) {
    if (this.state === 'stopped') return;
    for (const off of this._listeners) off(); this._listeners.length = 0;
    if (this._runtime) this._teardownScene();
    if (this.engine) { try { this.engine.dispose(); } catch (e) { this.log('warn', 'エンジン破棄: ' + e.message, 'play'); } this.engine = null; }
    if (this.canvas) { this.canvas.remove(); this.canvas = null; } if (this._hudEl) { this._hudEl.remove(); this._hudEl = null; }
    if (!fromError) this._setState('stopped'); else this.state = 'stopped';
    this.onState(fromError ? 'error-stopped' : 'stopped');
  }
}

export { eulerToQuat, quatToEuler };
