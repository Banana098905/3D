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
  for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'SharedWorker', 'Worker', 'postMessage', 'close']) {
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
    log: con.log, warn: con.warn, error: con.error,
    math: { clamp, lerp: (a, b, t) => a + (b - a) * t, deg: DEG, rad: 1 / DEG, random: (a = 0, b = 1) => a + Math.random() * (b - a) }
  };

  /* ---------- スクリプト ---------- */
  function lineOf(err, name) {
    const m = err && err.stack ? new RegExp('studio-script-' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':(\\d+):(\\d+)').exec(err.stack) : null;
    return m ? { line: Math.max(1, +m[1] - 2), col: +m[2] } : null; // new Function はラッパーで 2 行ずれる（V8）
  }
  function reportError(inst, where, err) {
    const loc = inst ? lineOf(err, inst.def.name) : null;
    post({ type: 'error', message: (err && err.message) || String(err), stack: err && err.stack ? String(err.stack).split('\n').slice(0, 4).join('\n') : '', script: inst ? inst.def.name : null, scriptId: inst ? inst.def.id : null, entity: inst ? inst.ent.name : null, entityId: inst ? inst.ent.id : null, where, line: loc ? loc.line : null, col: loc ? loc.col : null });
  }
  function compile(def) {
    if (compiled.has(def.id)) return compiled.get(def.id);
    let src = String(def.source).replace(/(^|\n)\s*export\s+default\b/, '$1module.exports =');
    if (/(^|\n)\s*(import|export)\s/.test(src)) throw new Error('import / export 文は使えません（`export default { ... }` の 1 つだけ使えます）。');
    const module = { exports: null }, fn = new Function('module', 'exports', 'game', 'console', src + '\n//# sourceURL=studio-script-' + def.name);
    fn(module, {}, game, con);
    const tpl = module.exports; if (!tpl || (typeof tpl !== 'object' && typeof tpl !== 'function')) throw new Error('スクリプトは `export default { onUpdate(self, dt) { ... } }` の形で定義してください。');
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
    if (m.idOrder) idOrder = m.idOrder;
    if (m.xf) applyMirror(m.xf);
    input = { down: new Set(m.input.down), pressed: new Set(m.input.pressed), released: new Set(m.input.released), mouse: m.input.mouse };
    for (const r of m.rayResults || []) { const cb = raycastCbs.get(r.rid); raycastCbs.delete(r.rid); if (cb) { try { cb(r.hit ? { entity: ents.get(r.hit.id) || null, distance: r.hit.distance, point: vobj(r.hit.point), normal: vobj(r.hit.normal) } : null); } catch (e) { reportError(null, 'raycast', e); } } }
    dispatchEvents(m.events);
    for (const inst of instances.slice()) if (!inst.started && !inst.disabled) { inst.started = true; call(inst, 'onStart'); }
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
          try { const tpl = compile({ id: '__probe', name: m.name, source: m.source }); props = (typeof tpl === 'object' && tpl.props) || (typeof tpl === 'function' && tpl.prototype && tpl.prototype.props) || null; props = props ? JSON.parse(JSON.stringify(props)) : {}; } catch (e) { error = e.message; }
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
