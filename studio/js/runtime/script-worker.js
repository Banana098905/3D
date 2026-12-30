/*
 * スクリプト実行 Worker のソース。
 * workerMain() の中身はそのまま Blob Worker として実行される（クロージャの外側の変数は使えない）。
 *
 * ユーザースクリプトはエディター本体と別スレッド（Worker）で動く。DOM・Studio の状態・エンジンには触れられず、
 * 「エンティティのミラー」に対して操作し、結果をコマンドとして main へ返す。
 * メインスレッドの監視タイマーが一定時間応答の無い Worker を terminate() するので、無限ループでもエディターは固まらない。
 * ※ これはサンドボックス「的」な隔離であって、悪意あるコードへの防御ではない（docs/STUDIO_LIMITATIONS.md 参照）。
 */
export function workerMain() {
  'use strict';
  const post = self.postMessage.bind(self);
  const listen = self.addEventListener.bind(self);
  // ネットワーク等の API を既定で塞ぐ（ベストエフォート）
  for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'SharedWorker', 'Worker', 'postMessage', 'close', 'navigator', 'location', 'document', 'window', 'localStorage', 'sessionStorage', 'Notification', 'EventSource']) {
    try { Object.defineProperty(self, k, { value: undefined, configurable: true, writable: true }); } catch (_) { /* 無視 */ }
  }

  /* ---------- 数学 ---------- */
  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function eulerToQuat(e) {
    const x = e[0] * DEG / 2, y = e[1] * DEG / 2, z = e[2] * DEG / 2, c1 = Math.cos(x), c2 = Math.cos(y), c3 = Math.cos(z), s1 = Math.sin(x), s2 = Math.sin(y), s3 = Math.sin(z);
    return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
  }
  function quatToEuler(q) {
    const x = q[0], y = q[1], z = q[2], w = q[3], xx = x * x, yy = y * y, zz = z * z;
    const m11 = 1 - 2 * (yy + zz), m12 = 2 * (x * y - w * z), m13 = 2 * (x * z + w * y), m22 = 1 - 2 * (xx + zz), m23 = 2 * (y * z - w * x), m32 = 2 * (y * z + w * x), m33 = 1 - 2 * (xx + yy);
    const ey = Math.asin(clamp(m13, -1, 1)); let ex, ez;
    if (Math.abs(m13) < 0.9999999) { ex = Math.atan2(-m23, m33); ez = Math.atan2(-m12, m11); } else { ex = Math.atan2(m32, m22); ez = 0; }
    return [ex / DEG, ey / DEG, ez / DEG];
  }
  function qmul(a, b) { return [a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1], a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2], a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]]; }
  function qrot(q, v) {
    const x = q[0], y = q[1], z = q[2], w = q[3], tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
  }
  const vobj = a => ({ x: a[0], y: a[1], z: a[2] });
  const arr3 = (a, b, c) => (Array.isArray(a) ? [a[0], a[1], a[2]] : (a && typeof a === 'object') ? [a.x, a.y, a.z] : [a, b, c]);

  /* ---------- 状態 ---------- */
  const ents = new Map(), defs = new Map(), compiled = new Map(), instances = [];
  let idOrder = [], pending = [], logs = [], frameNo = 0, time = 0, dt = 0, spawnSeq = 0, inFrame = false, currentInstance = null;
  let input = { down: new Set(), pressed: new Set(), released: new Set(), mouse: { x: 0, y: 0, dx: 0, dy: 0, buttons: 0, wheel: 0 } };
  const raycastCbs = new Map(); let raySeq = 0;
  // 基盤（発生器・ビーム・クリップ・状態グラフ・名前付き数値）の現在値。本体から毎フレーム届く。
  let foundationValues = {}, foundationEntities = {};
  const foundationListeners = new Map(); // name -> Set<cb>（'*' は全部）
  function foundationCmd(op, id, extra) { pending.push(Object.assign({ t: 'foundation', op, id: id || null }, extra || {})); }
  function foundationSnap(id, kind) { const e = foundationEntities[id]; return e ? e[kind] || null : null; }

  function fmt(a) {
    return a.map(v => { if (typeof v === 'string') return v; if (v instanceof Error) return v.stack || v.message; try { return typeof v === 'object' ? JSON.stringify(v) : String(v); } catch (_) { return String(v); } }).join(' ');
  }
  const con = {};
  for (const lv of ['log', 'info', 'warn', 'error', 'debug']) con[lv] = (...a) => { logs.push({ level: lv === 'debug' ? 'log' : lv, text: fmt(a), src: currentInstance ? currentInstance.label : null }); if (logs.length > 500) logs.shift(); };

  /* ---------- Entity ---------- */
  function vecRef(ent, key) {
    const o = {};
    for (const [i, n] of ['x', 'y', 'z'].entries()) Object.defineProperty(o, n, { get: () => ent[key][i], set: v => { ent[key][i] = +v; ent._dirty = true; ent._euler = null; }, enumerable: true });
    o.set = (x, y, z) => { const a = arr3(x, y, z); ent[key][0] = a[0]; ent[key][1] = a[1]; ent[key][2] = a[2]; ent._dirty = true; return o; };
    o.toArray = () => ent[key].slice();
    return o;
  }
  class Entity {
    constructor(d) {
      this.id = d.id; this.name = d.name || ''; this.tag = d.tag || ''; this.layer = d.layer || 0; this.hasBody = !!d.body; this.isDestroyed = false;
      this._p = (d.p || [0, 0, 0]).slice(); this._q = (d.q || [0, 0, 0, 1]).slice(); this._s = (d.s || [1, 1, 1]).slice(); this._v = [0, 0, 0]; this._dirty = false; this._euler = null; this._visible = d.visible !== false;
      this.position = vecRef(this, '_p'); this.scale = vecRef(this, '_s');
      const self = this, rot = {};
      for (const [i, n] of ['x', 'y', 'z'].entries()) Object.defineProperty(rot, n, { get: () => (self._euler || (self._euler = quatToEuler(self._q)))[i], set: v => { const e = (self._euler || (self._euler = quatToEuler(self._q))).slice(); e[i] = +v; self._q = eulerToQuat(e); self._euler = e; self._dirty = true; }, enumerable: true });
      rot.set = (x, y, z) => { const a = arr3(x, y, z); self._q = eulerToQuat(a); self._euler = a; self._dirty = true; return rot; };
      this.rotation = rot;
    }
    get visible() { return this._visible; }
    set visible(v) { this._visible = !!v; pending.push({ t: 'visible', id: this.id, v: !!v }); }
    get velocity() { return vobj(this._v); }
    get forward() { return vobj(qrot(this._q, [0, 0, -1])); }
    get right() { return vobj(qrot(this._q, [1, 0, 0])); }
    get up() { return vobj(qrot(this._q, [0, 1, 0])); }
    setPosition(x, y, z) { const a = arr3(x, y, z); this._p = a; this._dirty = true; return this; }
    setRotation(x, y, z) { this._q = eulerToQuat(arr3(x, y, z)); this._euler = null; this._dirty = true; return this; }
    setScale(x, y, z) { const a = arr3(x, y, z); this._s = a; this._dirty = true; return this; }
    translate(x, y, z) { const a = arr3(x, y, z); this._p = [this._p[0] + a[0], this._p[1] + a[1], this._p[2] + a[2]]; this._dirty = true; return this; }
    /** ローカル軸まわりの回転（度）。 */
    rotate(x, y, z) { this._q = qmul(this._q, eulerToQuat(arr3(x, y, z))); this._euler = null; this._dirty = true; return this; }
    /** ローカル座標の移動（向いている方向へ）。 */
    moveLocal(x, y, z) { const a = qrot(this._q, arr3(x, y, z)); return this.translate(a[0], a[1], a[2]); }
    lookAt(x, y, z) {
      const t = arr3(x, y, z); let f = [t[0] - this._p[0], t[1] - this._p[1], t[2] - this._p[2]]; const l = Math.hypot(f[0], f[1], f[2]); if (l < 1e-9) return this; f = f.map(v => v / l);
      const yaw = Math.atan2(-f[0], -f[2]), pitch = Math.asin(clamp(f[1], -1, 1)); this._q = qmul(eulerToQuat([0, yaw / DEG, 0]), eulerToQuat([pitch / DEG, 0, 0])); /* ヨー(ワールド Y) × ピッチ(ローカル X) */ this._euler = null; this._dirty = true; return this;
    }
    distanceTo(o) { const b = o instanceof Entity ? o._p : arr3(o); return Math.hypot(this._p[0] - b[0], this._p[1] - b[1], this._p[2] - b[2]); }
    setVelocity(x, y, z) { const a = arr3(x, y, z); this._v = a; pending.push({ t: 'vel', id: this.id, v: a }); return this; }
    setAngularVelocity(x, y, z) { pending.push({ t: 'angvel', id: this.id, v: arr3(x, y, z) }); return this; }
    addForce(x, y, z) { pending.push({ t: 'force', id: this.id, v: arr3(x, y, z) }); return this; }
    addImpulse(x, y, z) { pending.push({ t: 'impulse', id: this.id, v: arr3(x, y, z) }); return this; }
    setColor(hex) { pending.push({ t: 'color', id: this.id, v: String(hex) }); return this; }
    /** 基盤: 発生器。play/stop/burst/setRateMul、enabled/rate は現在値。 */
    get emitter() {
      const id = this.id;
      return {
        get exists() { return !!foundationSnap(id, 'emitter'); },
        get enabled() { const s = foundationSnap(id, 'emitter'); return s ? !!s.enabled : false; },
        get rate() { const s = foundationSnap(id, 'emitter'); return s ? s.rate : 0; },
        play() { foundationCmd('emitter.play', id); const s = foundationSnap(id, 'emitter'); if (s) s.enabled = true; return this; },
        stop() { foundationCmd('emitter.stop', id); const s = foundationSnap(id, 'emitter'); if (s) s.enabled = false; return this; },
        burst(count) { foundationCmd('emitter.burst', id, { count: count === undefined ? 30 : count }); return this; },
        setRateMul(mul) { foundationCmd('emitter.rateMul', id, { value: mul }); return this; },
      };
    }
    /** 基盤: 点と点のビーム。play/stop/restart/setWidthMul。 */
    get beam() {
      const id = this.id;
      return {
        get exists() { return !!foundationSnap(id, 'beam'); },
        get enabled() { const s = foundationSnap(id, 'beam'); return s ? !!s.enabled : false; },
        play() { foundationCmd('beam.play', id); const s = foundationSnap(id, 'beam'); if (s) s.enabled = true; return this; },
        stop() { foundationCmd('beam.stop', id); const s = foundationSnap(id, 'beam'); if (s) s.enabled = false; return this; },
        restart() { foundationCmd('beam.restart', id); return this; },
        setWidthMul(mul) { foundationCmd('beam.widthMul', id, { value: mul }); return this; },
      };
    }
    /** 基盤: クリップ制アニメーション。play(restart?)/pause/stop/seek/setSpeed/setWeight、time/playing は現在値。 */
    get clip() {
      const id = this.id;
      return {
        get exists() { return !!foundationSnap(id, 'clip'); },
        get playing() { const s = foundationSnap(id, 'clip'); return s ? !!s.playing : false; },
        get time() { const s = foundationSnap(id, 'clip'); return s ? s.time : 0; },
        get duration() { const s = foundationSnap(id, 'clip'); return s ? s.duration : 0; },
        play(restart) { foundationCmd('clip.play', id, { restart: !!restart }); const s = foundationSnap(id, 'clip'); if (s) s.playing = true; return this; },
        pause() { foundationCmd('clip.pause', id); const s = foundationSnap(id, 'clip'); if (s) s.playing = false; return this; },
        stop() { foundationCmd('clip.stop', id); const s = foundationSnap(id, 'clip'); if (s) { s.playing = false; s.time = 0; } return this; },
        seek(t) { foundationCmd('clip.seek', id, { value: t }); return this; },
        setSpeed(mul) { foundationCmd('clip.speed', id, { value: mul }); return this; },
        setWeight(w) { foundationCmd('clip.weight', id, { value: w }); return this; },
      };
    }
    /** 基盤: 状態グラフ。current は現在値、set(name) で遷移。 */
    get state() {
      const id = this.id;
      return {
        get exists() { return !!foundationSnap(id, 'state'); },
        get current() { const s = foundationSnap(id, 'state'); return s ? s.current : null; },
        get states() { const s = foundationSnap(id, 'state'); return s ? s.states.slice() : []; },
        set(name) { foundationCmd('state.set', id, { name: String(name) }); const s = foundationSnap(id, 'state'); if (s) s.current = String(name); return this; },
      };
    }
    destroy() { if (this.isDestroyed) return; this.isDestroyed = true; pending.push({ t: 'destroy', id: this.id }); }
  }

  /* ---------- game API ---------- */
  const KEY_ALIASES = { w: 'KeyW', a: 'KeyA', s: 'KeyS', d: 'KeyD', q: 'KeyQ', e: 'KeyE', r: 'KeyR', f: 'KeyF', space: 'Space', shift: 'ShiftLeft', ctrl: 'ControlLeft', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', enter: 'Enter', escape: 'Escape' };
  const keyCode = k => KEY_ALIASES[String(k).toLowerCase()] || k;
  const down = (set, k) => set.has(keyCode(k));
  const game = {
    get time() { return time; }, get dt() { return dt; }, get frame() { return frameNo; },
    find(name) { for (const e of ents.values()) if (!e.isDestroyed && e.name === name) return e; return null; },
    findAll(name) { const o = []; for (const e of ents.values()) if (!e.isDestroyed && e.name === name) o.push(e); return o; },
    findByTag(tag) { const o = []; for (const e of ents.values()) if (!e.isDestroyed && e.tag === tag) o.push(e); return o; },
    get(id) { return ents.get(id) || null; },
    /** kind: 'cube'|'sphere'|'plane'|'cylinder'|'cone'|'capsule'|'torus' または Prefab アセット名 */
    spawn(kind, o = {}) {
      const id = 'rt_' + (++spawnSeq).toString(36) + '_' + Math.random().toString(36).slice(2, 6);
      const rot = o.rotation ? arr3(o.rotation) : [0, 0, 0], ent = new Entity({ id, name: o.name || String(kind), tag: o.tag || '', p: o.position ? arr3(o.position) : [0, 0, 0], q: eulerToQuat(rot), s: o.scale === undefined ? [1, 1, 1] : (typeof o.scale === 'number' ? [o.scale, o.scale, o.scale] : arr3(o.scale)), body: !!o.physics });
      ents.set(id, ent);
      pending.push({ t: 'spawn', id, kind, name: ent.name, tag: ent.tag, p: ent._p.slice(), r: rot, s: ent._s.slice(), color: o.color || null, physics: o.physics || null, parent: o.parent && o.parent.id ? o.parent.id : null });
      return ent;
    },
    raycast(origin, dir, maxDist, cb) { const rid = ++raySeq; raycastCbs.set(rid, cb); pending.push({ t: 'raycast', rid, o: arr3(origin), d: arr3(dir), max: maxDist || 1000 }); },
    input: {
      isDown: k => down(input.down, k), pressed: k => down(input.pressed, k), released: k => down(input.released, k),
      get mouse() { return Object.assign({}, input.mouse); },
      axis(name) { const d = k => (down(input.down, k) ? 1 : 0); if (name === 'horizontal') return d('KeyD') + d('ArrowRight') - d('KeyA') - d('ArrowLeft'); if (name === 'vertical') return d('KeyW') + d('ArrowUp') - d('KeyS') - d('ArrowDown'); return 0; },
      lockPointer() { pending.push({ t: 'pointerLock', v: true }); }, unlockPointer() { pending.push({ t: 'pointerLock', v: false }); }
    },
    physics: { setGravity(x, y, z) { pending.push({ t: 'gravity', v: arr3(x, y, z) }); } },
    audio: { play(name, o) { pending.push({ t: 'audio', name, o: o || {} }); }, stop(name) { pending.push({ t: 'audioStop', name }); } },
    loadScene(name) { pending.push({ t: 'loadScene', name }); },
    /** 基盤連携: 名前付き数値・イベント。対象は名前か Entity で指定できる。 */
    foundation: {
      getValue(name) { const v = foundationValues[String(name)]; return typeof v === 'number' ? v : 0; },
      setValue(name, value) { foundationValues[String(name)] = Number(value) || 0; foundationCmd('value.set', null, { name: String(name), value: Number(value) || 0 }); },
      addValue(name, delta) { const v = this.getValue(name) + (Number(delta) || 0); this.setValue(name, v); return v; },
      values() { return Object.assign({}, foundationValues); },
      fire(name) { foundationCmd('event.fire', null, { name: String(name) }); },
      on(name, cb) { const k = String(name); if (!foundationListeners.has(k)) foundationListeners.set(k, new Set()); foundationListeners.get(k).add(cb); return () => this.off(name, cb); },
      off(name, cb) { const set = foundationListeners.get(String(name)); if (set) set.delete(cb); },
    },
    /** 試作互換の近道: game.effect.play('名前' | entity) 等。 */
    effect: {
      _ent(target) { return target instanceof Entity ? target : game.find(String(target)); },
      play(target) { const e = this._ent(target); if (e) e.emitter.play(); },
      stop(target) { const e = this._ent(target); if (e) e.emitter.stop(); },
      burst(target, count) { const e = this._ent(target); if (e) e.emitter.burst(count); },
    },
    anim: {
      _ent(target) { return target instanceof Entity ? target : game.find(String(target)); },
      play(target, restart) { const e = this._ent(target); if (e) e.clip.play(restart); },
      pause(target) { const e = this._ent(target); if (e) e.clip.pause(); },
      stop(target) { const e = this._ent(target); if (e) e.clip.stop(); },
    },
    log: con.log, warn: con.warn, error: con.error,
    // deg = ラジアン→度の係数（180/π）、rad = 度→ラジアンの係数（π/180）。関数形も用意する。
    math: { clamp, lerp: (a, b, t) => a + (b - a) * t, deg: 1 / DEG, rad: DEG, toDeg: r => r / DEG, toRad: d => d * DEG, random: (a = 0, b = 1) => a + Math.random() * (b - a) }
  };

  for (const o of [game, game.input, game.physics, game.audio, game.math, game.foundation, game.effect, game.anim]) { try { Object.freeze(o); } catch (_) { /* 無視 */ } }

  /* ---------- スクリプト ---------- */
  function lineOf(err, name) {
    const m = err && err.stack ? new RegExp('studio-script-' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':(\\d+):(\\d+)').exec(err.stack) : null;
    return m ? { line: Math.max(1, +m[1] - 2), col: +m[2] } : null; // new Function はラッパーで 2 行ずれる（V8）
  }
  function reportError(inst, where, err) {
    const loc = inst ? lineOf(err, inst.def.name) : null;
    post({ type: 'error', message: (err && err.message) || String(err), stack: err && err.stack ? String(err.stack).split('\n').slice(0, 4).join('\n') : '', script: inst ? inst.def.name : null, scriptId: inst ? inst.def.id : null, entity: inst ? inst.ent.name : null, entityId: inst ? inst.ent.id : null, where, line: loc ? loc.line : null, col: loc ? loc.col : null });
  }
  const moduleCache = new Map(); // scriptId -> exports
  function resolveScript(name) {
    const want = String(name).replace(/^\.\//, '');
    for (const d of defs.values()) if (d.id === want || d.name === want || d.name === want + '.js' || d.name.replace(/\.js$/, '') === want.replace(/\.js$/, '')) return d;
    return null;
  }
  /**
   * import / export の変換（プロジェクト内のスクリプトアセット同士の分割用）。
   * 対応: import x from '名前' / import {a, b as c} from '名前' / import x, {a} from '名前'
   *       import * as ns from '名前' / import '名前'
   *       export default ... / export const|let|var|function|class 名前 / export {a, b as c}
   * 外部URL・npm等の読み込みはできない（名前はスクリプトアセット名）。
   */
  function transformModule(src) {
    const imports = [], exported = [];
    let out = String(src);
    out = out.replace(/(^|[\n;])[ \t]*import\s+([^'";\n]+?)\s+from\s*['"]([^'"]+)['"];?/g, (m, pre, clause, name) => {
      imports.push({ clause: clause.trim(), name });
      return pre + 'const __imp' + (imports.length - 1) + ' = __require(' + JSON.stringify(name) + ');';
    });
    out = out.replace(/(^|[\n;])[ \t]*import\s*['"]([^'"]+)['"];?/g, (m, pre, name) => pre + '__require(' + JSON.stringify(name) + ');');
    imports.forEach((imp, i) => {
      const tmp = '__imp' + i; let decl = '';
      const clause = imp.clause;
      const ns = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(clause);
      if (ns) decl = 'const ' + ns[1] + ' = ' + tmp + ';';
      else {
        const brace = /\{([^}]*)\}/.exec(clause);
        const defName = clause.replace(/\{[^}]*\}/, '').replace(/,/g, ' ').trim();
        if (defName) decl += 'const ' + defName + ' = (' + tmp + ' && ' + tmp + '.default !== undefined ? ' + tmp + '.default : ' + tmp + ');';
        if (brace) {
          const parts = brace[1].split(',').map(x => x.trim()).filter(Boolean).map(x => {
            const mm = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(x);
            return mm ? (mm[2] ? mm[1] + ': ' + mm[2] : mm[1]) : x;
          });
          decl += 'const { ' + parts.join(', ') + ' } = ' + tmp + ';';
        }
      }
      out = out.replace('const ' + tmp + ' = __require(' + JSON.stringify(imp.name) + ');', 'const ' + tmp + ' = __require(' + JSON.stringify(imp.name) + '); ' + decl);
    });
    out = out.replace(/(^|[\n;])[ \t]*export\s+default\b/, '$1module.exports.default =');
    out = out.replace(/(^|[\n;])[ \t]*export\s+(const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g, (m, pre, kind, name) => { exported.push(name); return pre + kind + ' ' + name; });
    out = out.replace(/(^|[\n;])[ \t]*export\s*\{([^}]*)\};?/g, (m, pre, body) => {
      const assigns = body.split(',').map(x => x.trim()).filter(Boolean).map(x => {
        const mm = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(x);
        return mm ? 'module.exports.' + (mm[2] || mm[1]) + ' = ' + mm[1] + ';' : '';
      });
      return pre + assigns.join(' ');
    });
    if (/(^|\n)[ \t]*(import|export)\s/.test(out)) throw new Error('この import / export の形は使えません。import x from \'スクリプト名\' / export const 名前 / export default { ... } の形を使ってください。');
    if (exported.length) out += '\n' + exported.map(n => 'module.exports.' + n + ' = ' + n + ';').join('\n');
    return out;
  }
  function compileModule(def, stack) {
    if (stack.includes(def.id)) throw new Error('スクリプトの import が循環しています: ' + stack.concat(def.name).join(' → '));
    if (moduleCache.has(def.id)) return moduleCache.get(def.id);
    const module = { exports: {} };
    moduleCache.set(def.id, module.exports); // 循環は上で止めるが、再入時の二重実行を防ぐ
    try {
      const src = transformModule(def.source);
      // 危険なグローバルは引数で影にして渡さない（ベストエフォート。防御の保証ではない）
      const fn = new Function('module', 'exports', 'game', 'console', '__require',
        'fetch', 'XMLHttpRequest', 'WebSocket', 'Worker', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'navigator', 'location', 'document', 'window', 'globalThis', 'self',
        src + '\n//# sourceURL=studio-script-' + def.name);
      const requireFn = name => {
        const dep = resolveScript(name);
        if (!dep) throw new Error('import 先のスクリプトがありません: ' + name + '（プロジェクト内のスクリプトアセット名で指定してください）');
        return compileModule(dep, stack.concat(def.id));
      };
      fn(module, module.exports, game, con, requireFn);
    } catch (e) { moduleCache.delete(def.id); throw e; }
    return module.exports;
  }
  function compile(def) {
    if (compiled.has(def.id)) return compiled.get(def.id);
    const exportsObj = compileModule(def, []);
    const tpl = exportsObj && exportsObj.default !== undefined ? exportsObj.default : exportsObj;
    if (!tpl || (typeof tpl !== 'object' && typeof tpl !== 'function') || !Object.keys(tpl).length) throw new Error('スクリプトは `export default { onUpdate(self, dt) { ... } }` の形で定義してください。');
    compiled.set(def.id, tpl); return tpl;
  }
  function attach(ent, item) {
    const def = defs.get(item.script); if (!def) { post({ type: 'error', message: 'スクリプト定義がありません: ' + item.script, entity: ent.name, entityId: ent.id }); return; }
    let tpl; try { tpl = compile(def); } catch (e) { reportError({ def, ent }, 'compile', e); return; }
    let obj; try { obj = typeof tpl === 'function' ? new tpl() : Object.create(tpl); } catch (e) { reportError({ def, ent }, 'construct', e); return; }
    const base = (typeof tpl === 'object' && tpl.props) || (obj && obj.props) || {};
    obj.props = Object.assign({}, JSON.parse(JSON.stringify(base)), item.props || {});
    instances.push({ obj, def, ent, started: false, errors: 0, disabled: false, label: def.name + '@' + ent.name });
  }
  function call(inst, method, ...args) {
    if (inst.disabled || inst.ent.isDestroyed && method !== 'onDestroy') return;
    const f = inst.obj[method]; if (typeof f !== 'function') return;
    currentInstance = inst;
    try { f.call(inst.obj, inst.ent, ...args); } catch (e) { inst.errors++; reportError(inst, method, e); if (inst.errors >= 10) { inst.disabled = true; con.error('スクリプト「' + inst.label + '」はエラーが 10 回に達したため無効化しました。'); } }
    currentInstance = null;
  }

  function dispatchEvents(events) {
    for (const ev of events || []) {
      if (ev.type === 'foundation') {
        const target = ev.id ? ents.get(ev.id) || null : null;
        const payload = { name: ev.name, type: ev.foundationType || 'foundation', from: ev.from || null, entity: target, entityId: ev.id || null, sound: ev.sound || '' };
        for (const key of [ev.name, '*']) {
          const set = foundationListeners.get(key);
          if (set) for (const cb of Array.from(set)) { try { cb(payload); } catch (e) { reportError(null, 'foundation.on', e); } }
        }
        for (const inst of instances) if (inst.started) call(inst, 'onFoundationEvent', payload);
        continue;
      }
      if (ev.type === 'ui') { const target = ents.get(ev.id); for (const inst of instances) if (inst.started) call(inst, 'onUIButton', target || null); continue; }
      const A = ents.get(ev.a), B = ents.get(ev.b), name = ev.sensor ? (ev.type === 'enter' ? 'onTriggerEnter' : 'onTriggerExit') : (ev.type === 'enter' ? 'onCollisionEnter' : 'onCollisionExit');
      for (const inst of instances) { if (inst.ent === A && B) call(inst, name, B); else if (inst.ent === B && A) call(inst, name, A); }
    }
  }

  function applyMirror(buf) {
    for (let i = 0; i < idOrder.length; i++) {
      const e = ents.get(idOrder[i]); if (!e) continue; const o = i * 13;
      e._p[0] = buf[o]; e._p[1] = buf[o + 1]; e._p[2] = buf[o + 2]; e._q[0] = buf[o + 3]; e._q[1] = buf[o + 4]; e._q[2] = buf[o + 5]; e._q[3] = buf[o + 6];
      e._s[0] = buf[o + 7]; e._s[1] = buf[o + 8]; e._s[2] = buf[o + 9]; e._v[0] = buf[o + 10]; e._v[1] = buf[o + 11]; e._v[2] = buf[o + 12]; e._euler = null;
    }
  }

  function runFrame(m) {
    inFrame = true; const t0 = Date.now();
    dt = m.dt; time = m.time; frameNo = m.frame;
    if (m.foundation) { foundationValues = m.foundation.values || {}; foundationEntities = m.foundation.entities || {}; }
    if (m.idOrder) idOrder = m.idOrder;
    if (m.xf) applyMirror(m.xf);
    input = { down: new Set(m.input.down), pressed: new Set(m.input.pressed), released: new Set(m.input.released), mouse: m.input.mouse };
    for (const r of m.rayResults || []) { const cb = raycastCbs.get(r.rid); raycastCbs.delete(r.rid); if (cb) { try { cb(r.hit ? { entity: ents.get(r.hit.id) || null, distance: r.hit.distance, point: vobj(r.hit.point), normal: vobj(r.hit.normal) } : null); } catch (e) { reportError(null, 'raycast', e); } } }
    for (const inst of instances.slice()) if (!inst.started && !inst.disabled) { inst.started = true; call(inst, 'onStart'); }
    dispatchEvents(m.events);
    for (const k of input.pressed) for (const inst of instances) if (inst.started) call(inst, 'onKeyDown', k);
    for (const inst of instances.slice()) if (inst.started) call(inst, 'onUpdate', dt);
    for (const inst of instances) if (inst.ent.isDestroyed && !inst.destroyedCalled) { inst.destroyedCalled = true; call(inst, 'onDestroy'); }
    for (const e of ents.values()) if (e._dirty && !e.isDestroyed) { e._dirty = false; pending.push({ t: 'xf', id: e.id, p: e._p.slice(), q: e._q.slice(), s: e._s.slice() }); }
    for (const [id, e] of ents) if (e.isDestroyed) ents.delete(id);
    for (let i = instances.length - 1; i >= 0; i--) if (instances[i].ent.isDestroyed) instances.splice(i, 1);
    const cmds = pending, lg = logs; pending = []; logs = []; inFrame = false;
    post({ type: 'frameDone', frame: m.frame, cmds, logs: lg, ms: Date.now() - t0 });
  }

  listen('message', ev => {
    const m = ev.data;
    try {
      switch (m.type) {
        case 'init':
          for (const d of m.scripts) defs.set(d.id, d);
          if (m.foundation) { foundationValues = m.foundation.values || {}; foundationEntities = m.foundation.entities || {}; }
          for (const d of m.entities) ents.set(d.id, new Entity(d));
          idOrder = m.idOrder;
          for (const d of m.entities) for (const it of d.scripts || []) attach(ents.get(d.id), it);
          post({ type: 'ready', logs: (() => { const l = logs; logs = []; return l; })() });
          break;
        case 'entities': // 実行中に増えたエンティティ（Prefab 生成など）
          for (const d of m.entities) { let e = ents.get(d.id); if (!e) { e = new Entity(d); ents.set(d.id, e); } else { e.hasBody = !!d.body; } for (const it of d.scripts || []) attach(e, it); }
          idOrder = m.idOrder; break;
        case 'idOrder': idOrder = m.idOrder; break;
        case 'frame': runFrame(m); break;
        case 'probe': { // スクリプトの既定 props を取り出す（Inspector 用）
          let props = null, error = null;
          try {
            for (const d of m.scripts || []) if (!defs.has(d.id)) defs.set(d.id, d);
            moduleCache.delete('__probe'); compiled.delete('__probe');
            const tpl = compile({ id: '__probe', name: m.name, source: m.source }); props = (typeof tpl === 'object' && tpl.props) || (typeof tpl === 'function' && tpl.prototype && tpl.prototype.props) || null; props = props ? JSON.parse(JSON.stringify(props)) : {}; } catch (e) { error = e.message; }
          post({ type: 'probeResult', rid: m.rid, props, error }); break;
        }
        default: break;
      }
    } catch (e) { post({ type: 'error', message: e && e.message ? e.message : String(e), stack: e && e.stack ? e.stack : '', where: 'worker:' + m.type }); }
  });
  void inFrame;
}

/** Worker を起動する Blob URL を作る。 */
export function createWorkerUrl() {
  const src = '(' + workerMain.toString() + ')();';
  return URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
}
