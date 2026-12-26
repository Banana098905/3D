/*
 * PlaySession: 編集用シーンとは完全に分離された実行環境。
 *   - 別の canvas に別の MASSIVE ENGINE インスタンスを作り、シーンデータの「複製」から実行用のノードを組み立てる。
 *     → 実行中の変更（物理で動いた位置・spawn・destroy）は編集用データに一切書き戻されない。Stop = 破棄するだけで編集状態に戻る。
 *   - 物理（RigidBodyWorld）・地形（StreamingWorld）・環境・パーティクル・音声・スクリプト（Worker）を連携させる。
 *   - Studio 内の Play と、エクスポートした単体プレイヤー（player-main.js）で同じクラスを使う。
 */
import { loadEngine, ME } from '../core/engine-loader.js';
import { clone, hexToRgb } from '../core/util.js';
import { SceneInstance } from '../core/scene-builder.js';
import { EnvironmentController } from '../core/environment.js';
import { PhysicsBinding } from '../core/physics-builder.js';
import { TerrainSystem } from '../core/terrain-system.js';
import { ScriptHost } from './script-host.js';
import { validateScene, createEntity, defaultComponent, defaultMaterialProps, removeEntity, subtreeIds, addEntity, instantiatePrefabData, insertClone, worldMatrix } from '../core/document.js';
import { mDecompose, mCompose, mMul, mInvert, eulerToQuat, quatToEuler } from '../core/mathx.js';
import { PRIMITIVE_KINDS } from '../core/document.js';

const FRAME_STRIDE = 13;

export class PlaySession {
  /**
   * @param {{container:HTMLElement, project:object, sceneId:string, assets:any, onLog?:Function, onState?:Function, standalone?:boolean}} o
   * onLog(level, text, source, extra) / onState('running'|'paused'|'stopped'|'error')
   */
  constructor(o) {
    this.container = o.container; this.project = o.project; this.sceneId = o.sceneId; this.assets = o.assets; this.standalone = !!o.standalone;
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
    this.engine = ME_.create({ canvas: this.canvas, controls: hasCam ? false : { distance: 14 }, defaultLights: false, autoStart: false, antialias: true, quality: scene.environment.quality || 'high', onError: e => this.log('error', (e && e.message) || String(e), 'engine' ) });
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
    const rt = this._runtime = { doc, scripts: null, particles: [], audioEntities: [], cameraId: null, idOrder: [], disposed: false };
    const warn = m => this.log('warn', m, 'play');
    // 物理
    rt.physics = null;
    if (doc.physics.enabled) {
      rt.physics = new PhysicsBinding({ engine: eng, instance: null, doc, assets: this.assets, onEvent: ev => this._events.push(ev), onWarn: warn });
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
    // カメラ
    const cam = Object.values(doc.entities).find(e => e.components.Camera && e.components.Camera.primary) || Object.values(doc.entities).find(e => e.components.Camera);
    rt.cameraId = cam ? cam.id : null;
    // パーティクル・音声
    this._setupParticles(rt); await this._setupAudio(rt);
    // スクリプト
    await this._setupScripts(rt);
    this.log('info', 'Play 開始: シーン「' + doc.name + '」（エンティティ ' + Object.keys(doc.entities).length + '、物理 ' + (rt.physics ? 'ON' : 'OFF') + '、地形 ' + (doc.terrain.enabled ? 'ON' : 'OFF') + '）', 'play');
  }

  _teardownScene() {
    const rt = this._runtime; if (!rt) return; rt.disposed = true;
    if (rt.scripts) rt.scripts.stop();
    for (const p of rt.particles) { try { p.remove(); } catch (_) { /* 無視 */ } }
    if (this.engine && this.engine.audio) { try { this.engine.audio.stopMusic(0); } catch (_) { /* 無視 */ } }
    rt.terrain.dispose(); if (rt.physics) rt.physics.dispose(); rt.env.dispose(); rt.instance.dispose();
    this._runtime = null; this._events.length = 0; this._rayResults.length = 0;
  }

  async switchScene(name) {
    const sc = Object.values(this.project.scenes).find(s => s.name === name || s.id === name);
    if (!sc) { this.log('error', 'loadScene: シーンが見つかりません: ' + name, 'script'); return; }
    this._teardownScene(); await this._buildScene(sc.id);
  }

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
  async _setupAudio(rt) {
    const list = Object.values(rt.doc.entities).filter(e => e.components.Audio && e.components.Audio.asset);
    rt.audioNames = new Map(); for (const a of Object.values(this.assets.assets)) if (a.type === 'audio') rt.audioNames.set(a.name, a.id);
    if (!list.length && !rt.audioNames.size) return;
    const audio = this.engine.enableAudio(); if (!audio.supported) { this.log('warn', 'このブラウザでは音声を利用できません。', 'play'); return; }
    audio.unlock();
    for (const aid of rt.audioNames.values()) { const url = this.assets.objectUrl(aid); if (url) { try { await audio.load(aid, url); } catch (e) { this.log('warn', '音声を読み込めません (' + aid + '): ' + e.message, 'play'); } } }
    for (const e of list) {
      const A = e.components.Audio; if (!A.playOnStart) continue; const W = mDecompose(worldMatrix(rt.doc, e.id));
      audio.play(A.asset, { volume: A.volume, loop: !!A.loop, position: A.spatial ? W.p : undefined });
    }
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
    await host.start({ entities: ents.map(e => this._descriptor(rt, e)), scripts, idOrder: rt.idOrder });
  }

  _fatal(err) { this._setState('error'); this.stop(true); }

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
      case 'visible': { const g = inst.getNode(c.id); if (g) g.visible = !!c.v; break; }
      case 'destroy': this._destroyEntity(rt, c.id); break;
      case 'spawn': this._spawn(rt, c); break;
      case 'raycast': this._rayResults.push(this._raycast(rt, c)); break;
      case 'audio': { const a = this.engine.audio, id = rt.audioNames && rt.audioNames.get(c.name); if (a && id) a.play(id, c.o || {}); else this.log('warn', 'audio.play: 音声アセット「' + c.name + '」がありません。', 'script'); break; }
      case 'audioStop': if (this.engine.audio) this.engine.audio.stopMusic(0); break;
      case 'pointerLock': try { if (c.v) this.canvas.requestPointerLock(); else document.exitPointerLock(); } catch (_) { /* ユーザー操作が必要 */ } break;
      case 'loadScene': setTimeout(() => this.switchScene(c.name).catch(e => this.log('error', e.message, 'script')), 0); break;
      default: break;
    }
  }
  _raycast(rt, c) {
    const ME_ = ME(), ray = new ME_.Ray(c.o, c.d), hits = this.engine.raycast(ray, { maxDistance: c.max, filter: n => !!rt.instance.entityIdFromNode(n) && !n.userData.noPick });
    for (const h of hits) { const id = rt.instance.entityIdFromNode(h.object); if (id) return { rid: c.rid, hit: { id, distance: h.distance, point: h.point, normal: h.normal } }; }
    return { rid: c.rid, hit: null };
  }
  _destroyEntity(rt, id) {
    if (!rt.doc.entities[id]) return; const ids = subtreeIds(rt.doc, id);
    for (const x of ids) { if (rt.physics) rt.physics.removeEntity(x); const i = rt.particles.findIndex(p => p.id === x); if (i >= 0) { rt.particles[i].remove(); rt.particles.splice(i, 1); } }
    removeEntity(rt.doc, id); rt.instance.syncStructure(); rt.idOrder = Object.keys(rt.doc.entities);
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
    rt.instance.syncStructure(); if (rt.physics) rt.physics.addEntities(ids);
    rt.idOrder = Object.keys(doc.entities);
    if (rt.scripts) rt.scripts.send({ type: 'entities', entities: ids.map(id => this._descriptor(rt, doc.entities[id])), idOrder: rt.idOrder });
  }

  /* ---------------- 毎フレーム ---------------- */
  _bindInput() {
    const c = this.canvas, on = (t, ty, fn, o) => { t.addEventListener(ty, fn, o); this._listeners.push(() => t.removeEventListener(ty, fn, o)); };
    on(c, 'pointermove', e => { const r = c.getBoundingClientRect(); this._mouse.x = e.clientX - r.left; this._mouse.y = e.clientY - r.top; this._mouse.dx += e.movementX || 0; this._mouse.dy += e.movementY || 0; });
    on(c, 'pointerdown', e => { this._mouse.buttons = e.buttons; c.focus(); if (this.engine.audio) this.engine.audio.unlock(); });
    on(c, 'pointerup', e => { this._mouse.buttons = e.buttons; });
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
    rt.instance.updateAnimations(dt);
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
    const m = this._mouse, ok = rt.scripts.tick({ dt, time: this.engine._time, xf, idOrder: undefined, events: this._events.splice(0), rayResults: this._rayResults.splice(0), input: { down: Array.from(keys), pressed, released, mouse: { x: m.x, y: m.y, dx: m.dx, dy: m.dy, buttons: m.buttons, wheel: m.wheel } } });
    void ok;
  }
  _beforeRender() {
    const rt = this._runtime; if (!rt) return; const cam = this.engine.camera;
    if (rt.cameraId) {
      const g = rt.instance.getNode(rt.cameraId), e = rt.doc.entities[rt.cameraId];
      if (g && e) { const C = e.components.Camera, d = mDecompose(Array.from(g.updateWorldMatrix())); cam.fov = C.fov; cam.near = C.near; cam.far = C.far; cam.setPosition(d.p[0], d.p[1], d.p[2]); cam.setQuaternion(d.q[0], d.q[1], d.q[2], d.q[3]); }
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
    return { fps: st.fps, drawCalls: st.drawCalls, triangles: st.triangles, entities: rt ? Object.keys(rt.doc.entities).length : 0, bodies: rt && rt.physics ? rt.physics.rigid.bodyCount : 0, scriptMs: rt && rt.scripts ? rt.scripts.lastMs : 0, terrain: rt && rt.terrain.active ? rt.terrain.stats() : null };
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
