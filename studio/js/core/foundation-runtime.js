/*
 * 基盤ランタイム: scene に置いた基盤 component（発生器・ビーム・クリップ・制約・
 * 状態グラフ・カメラ追従）と scene 全体の基盤（名前付き数値・入力・全体
 * タイムライン・ポスト）を、編集プレビューと Play の両方で同じコードで駆動する。
 *
 * - データ（document.js の scene / entity component）は書き換えない。
 *   姿勢・マテリアル・光への適用は描画直前（applyPose）にノードへだけ書く。
 * - 粒は自前のシミュレーション（InstancedMesh 1つ）。色グラデーション・大きさ曲線・
 *   透明度曲線・回転・風・渦・引力・ばらつき・画像（透過）を粒ごとに効かせる。
 *   通常合成では粒ごとの透明度はエンジンが受け付けないため、加算発光では色の
 *   暗さで、通常合成では大きさの曲線で消え方を作る（偽装しない）。
 * - ビームは区間ごとの円柱（外側＋芯）で描く。太さ曲線・色グラデーション・
 *   流れの帯・揺れ・包絡（出る/出ている/消える）が効く。
 */
import { normalizeEmitter, normalizeBeam, normalizeClip, normalizeConstraint, normalizeStateGraph, normalizeCameraRig, normalizeSceneFoundation, sampleCurve, sampleGradient, evalTrack, wrapTime, beamEnvelope, resolveValues, evalExpression, inputTriggered, isColorProperty } from './foundation.js?v=2026-12-30-bootfix2';
import { eulerToQuat, quatToEuler, mDecompose, mPoint, mDir, mInvert, rotateVec, DEG } from './mathx.js?v=2026-12-30-bootfix2';

const clamp01 = v => Math.min(1, Math.max(0, v));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/* ------------------------------------------------------------------ 粒 */
class FoundationParticles {
  constructor(ME_, comp, texture) {
    this.capacity = comp.capacity;
    this.count = 0;
    const cap = this.capacity;
    this.px = new Float32Array(cap); this.py = new Float32Array(cap); this.pz = new Float32Array(cap);
    this.vx = new Float32Array(cap); this.vy = new Float32Array(cap); this.vz = new Float32Array(cap);
    this.life = new Float32Array(cap); this.maxLife = new Float32Array(cap);
    this.size0 = new Float32Array(cap); this.angle = new Float32Array(cap); this.spin = new Float32Array(cap);
    this.tint = new Float32Array(cap);
    this.rand = rng(987654321);
    const geo = ME_.Geometry.plane(1, 1, 1, 1);
    const mat = new ME_.Material({
      color: 0xffffff, unlit: true, transparent: true, depthWrite: false,
      blending: comp.glow ? 'additive' : 'normal',
      map: texture || null, alphaTest: comp.alphaMode === 'cutout' ? comp.alphaTest : 0,
      doubleSided: true
    });
    this.mesh = new ME_.InstancedMesh(geo, mat, { capacity: cap, count: 0, frustumCulled: false, dynamic: true });
    this.mesh.name = 'FoundationEmitter';
    this.mesh.userData.noPick = true;
    this.mesh.renderOrder = 800;
  }
  emit(n, origin, basis, comp, targetPos) {
    const rand = this.rand;
    for (let k = 0; k < n; k++) {
      if (this.count >= this.capacity) break;
      const i = this.count++;
      // 発生の形
      let ox = 0, oy = 0, oz = 0;
      if (comp.shape === 'sphere' || comp.shape === 'point') {
        const u = rand() * 2 - 1, th = rand() * Math.PI * 2, r = Math.sqrt(1 - u * u), rr = comp.radius * Math.cbrt(rand());
        ox = r * Math.cos(th) * rr; oy = u * rr; oz = r * Math.sin(th) * rr;
      } else if (comp.shape === 'box') {
        ox = (rand() - 0.5) * comp.boxSize[0]; oy = (rand() - 0.5) * comp.boxSize[1]; oz = (rand() - 0.5) * comp.boxSize[2];
      } else if (comp.shape === 'line' && targetPos) {
        const t = rand();
        this.px[i] = origin[0] + (targetPos[0] - origin[0]) * t;
        this.py[i] = origin[1] + (targetPos[1] - origin[1]) * t;
        this.pz[i] = origin[2] + (targetPos[2] - origin[2]) * t;
      }
      if (comp.shape !== 'line' || !targetPos) {
        const off = basis ? mDir(basis, [ox, oy, oz]) : [ox, oy, oz];
        this.px[i] = origin[0] + off[0]; this.py[i] = origin[1] + off[1]; this.pz[i] = origin[2] + off[2];
      }
      // 初速: 方向（ローカル）＋広がり。line 形は始点→終点へ流す
      let dir;
      if (comp.shape === 'line' && targetPos) dir = norm(sub(targetPos, origin));
      else {
        const d = comp.direction;
        const u = rand() * 2 - 1, th = rand() * Math.PI * 2, r = Math.sqrt(1 - u * u);
        const local = norm([d[0] + r * Math.cos(th) * comp.spread, d[1] + u * comp.spread, d[2] + r * Math.sin(th) * comp.spread]);
        dir = basis ? norm(mDir(basis, local)) : local;
      }
      const sp = comp.speed * (1 - comp.speedVar + comp.speedVar * 2 * rand());
      this.vx[i] = dir[0] * sp; this.vy[i] = dir[1] * sp; this.vz[i] = dir[2] * sp;
      const lf = comp.life * (1 - comp.lifeVar + comp.lifeVar * 2 * rand());
      this.life[i] = this.maxLife[i] = Math.max(0.01, lf);
      this.size0[i] = comp.size * (1 - comp.sizeVar + comp.sizeVar * 2 * rand());
      this.angle[i] = rand() * Math.PI * 2;
      this.spin[i] = comp.spin * (1 - comp.spinVar + comp.spinVar * 2 * rand());
      this.tint[i] = 1 - comp.colorVar * rand();
    }
  }
  update(dt, comp, origin, attractorPos, camQuat) {
    const damp = comp.drag > 0 ? Math.max(0, 1 - comp.drag * dt) : 1;
    const g = comp.gravity, wind = comp.wind, mass = Math.max(0.001, comp.mass);
    const axis = norm(comp.vortexAxis);
    let n = this.count;
    for (let i = 0; i < n;) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        const t = --n;
        if (i !== t) for (const arr of [this.px, this.py, this.pz, this.vx, this.vy, this.vz, this.life, this.maxLife, this.size0, this.angle, this.spin, this.tint]) arr[i] = arr[t];
        continue;
      }
      let ax = (g[0] + wind[0]) / mass, ay = (g[1] + wind[1]) / mass, az = (g[2] + wind[2]) / mass;
      if (comp.vortex !== 0) {
        const rel = [this.px[i] - origin[0], this.py[i] - origin[1], this.pz[i] - origin[2]];
        const tang = cross(axis, rel);
        const tl = len(tang) || 1;
        ax += tang[0] / tl * comp.vortex / mass; ay += tang[1] / tl * comp.vortex / mass; az += tang[2] / tl * comp.vortex / mass;
      }
      if (comp.attractor !== 0 && attractorPos) {
        const to = [attractorPos[0] - this.px[i], attractorPos[1] - this.py[i], attractorPos[2] - this.pz[i]];
        const d = len(to) || 1;
        ax += to[0] / d * comp.attractor / mass; ay += to[1] / d * comp.attractor / mass; az += to[2] / d * comp.attractor / mass;
      }
      this.vx[i] = (this.vx[i] + ax * dt) * damp;
      this.vy[i] = (this.vy[i] + ay * dt) * damp;
      this.vz[i] = (this.vz[i] + az * dt) * damp;
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      const u = 1 - this.life[i] / this.maxLife[i]; // 0→1
      this.angle[i] += this.spin[i] * sampleCurve(comp.spinCurve, u) * dt;
      i++;
    }
    this.count = n;
    // 行列と色を書く（カメラ向きビルボード）
    const right = rotateVec(camQuat, [1, 0, 0]), up = rotateVec(camQuat, [0, 1, 0]);
    const M = this.mesh.matrices, C = this.mesh.colors;
    for (let i = 0; i < n; i++) {
      const u = 1 - this.life[i] / this.maxLife[i];
      const s = this.size0[i] * sampleCurve(comp.sizeCurve, u);
      const cos = Math.cos(this.angle[i]), sin = Math.sin(this.angle[i]);
      const rx = (right[0] * cos + up[0] * sin) * s, ry = (right[1] * cos + up[1] * sin) * s, rz = (right[2] * cos + up[2] * sin) * s;
      const ux = (-right[0] * sin + up[0] * cos) * s, uy = (-right[1] * sin + up[1] * cos) * s, uz = (-right[2] * sin + up[2] * cos) * s;
      const o = i * 16;
      M[o] = rx; M[o + 1] = ry; M[o + 2] = rz; M[o + 3] = 0;
      M[o + 4] = ux; M[o + 5] = uy; M[o + 6] = uz; M[o + 7] = 0;
      M[o + 8] = 0; M[o + 9] = 0; M[o + 10] = s; M[o + 11] = 0;
      M[o + 12] = this.px[i]; M[o + 13] = this.py[i]; M[o + 14] = this.pz[i]; M[o + 15] = 1;
      const col = sampleGradient(comp.gradient, u);
      const alpha = clamp01(comp.opacity * sampleCurve(comp.opacityCurve, u) * col[3]);
      const f = (comp.glow ? alpha : 1) * this.tint[i];
      const c = i * 4;
      C[c] = col[0] * f; C[c + 1] = col[1] * f; C[c + 2] = col[2] * f; C[c + 3] = alpha;
    }
    this.mesh.count = n;
    if (this.mesh.markInstancesDirty) this.mesh.markInstancesDirty(0, Math.max(1, n));
  }
  dispose() { this.count = 0; if (this.mesh.parent) this.mesh.removeFromParent(); }
}

/* ------------------------------------------------------------------ ビーム */
class FoundationBeam {
  constructor(ME_, comp, texture) {
    this.ME = ME_;
    this.group = new ME_.Group('FoundationBeam');
    this.group.userData.noPick = true;
    this.geo = ME_.Geometry.cylinder(0.5, 0.5, 1, 10);
    this.texture = texture || null;
    this.segs = [];
    this._ensure(comp.segments);
  }
  _ensure(n) {
    while (this.segs.length < n) {
      const mk = core => {
        const mat = new this.ME.Material({ color: 0xffffff, unlit: true, transparent: true, depthWrite: false, blending: 'additive', map: this.texture, doubleSided: true });
        const mesh = new this.ME.Mesh(this.geo, mat, { name: core ? 'beam-core' : 'beam', castShadow: false, receiveShadow: false });
        mesh.userData.noPick = true; mesh.renderOrder = core ? 820 : 810;
        this.group.add(mesh);
        return mesh;
      };
      this.segs.push({ outer: mk(false), core: mk(true) });
    }
  }
  _place(mesh, a, b, width) {
    const mid = scale(add(a, b), 0.5), dir = sub(b, a), length = Math.max(0.0001, len(dir));
    const d = scale(dir, 1 / length);
    // Y軸を d へ向けるクォータニオン
    const axis = cross([0, 1, 0], d), al = len(axis);
    let q;
    if (al < 1e-6) q = d[1] >= 0 ? [0, 0, 0, 1] : [1, 0, 0, 0];
    else { const ang = Math.acos(Math.min(1, Math.max(-1, d[1]))), s = Math.sin(ang / 2) / al; q = [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(ang / 2)]; }
    mesh.setPosition(mid[0], mid[1], mid[2]);
    if (mesh.setQuaternion) mesh.setQuaternion(q[0], q[1], q[2], q[3]);
    mesh.setScale(width, length, width);
    mesh.visible = width > 0.0001;
  }
  update(points, comp, time, envelope, widthMul) {
    this._ensure(comp.segments);
    // 折れ線を segments 区間に再サンプル
    const pts = [];
    const total = [];
    let acc = 0;
    for (let i = 1; i < points.length; i++) { acc += len(sub(points[i], points[i - 1])); total.push(acc); }
    const whole = acc || 1;
    for (let s = 0; s <= comp.segments; s++) {
      const d = whole * s / comp.segments;
      let idx = total.findIndex(v => v >= d); if (idx < 0) idx = total.length - 1;
      const prev = idx === 0 ? 0 : total[idx - 1], segLen = (total[idx] - prev) || 1;
      pts.push(lerp3(points[idx], points[idx + 1], Math.min(1, Math.max(0, (d - prev) / segLen))));
    }
    for (let s = 0; s < this.segs.length; s++) {
      const rec = this.segs[s];
      if (s >= comp.segments || envelope <= 0) { rec.outer.visible = false; rec.core.visible = false; continue; }
      const u = (s + 0.5) / comp.segments;
      const taperF = 1 - comp.taper * Math.abs(u - 0.5) * 2 * 0.7;
      const w = comp.width * widthMul * sampleCurve(comp.widthCurve, u) * taperF * envelope;
      const col = sampleGradient(comp.gradient, u);
      const flow = comp.flowBands > 0 ? 0.72 + 0.28 * Math.sin((u * comp.flowBands - time * comp.flowSpeed) * Math.PI * 2) : 1;
      const alpha = clamp01(comp.opacity * col[3] * envelope * flow);
      for (const [mesh, wf, bright] of [[rec.outer, 1, 1], [rec.core, comp.coreWidth, 1.8]]) {
        this._place(mesh, pts[s], pts[s + 1], w * wf);
        const m = mesh.material;
        m.color = [Math.min(1, col[0] * bright), Math.min(1, col[1] * bright), Math.min(1, col[2] * bright)];
        m.opacity = alpha;
        m.blending = comp.glow ? 'additive' : 'normal';
        m.alphaTest = comp.alphaMode === 'cutout' ? comp.alphaTest : 0;
      }
    }
    this.group.visible = envelope > 0;
  }
  dispose() { if (this.group.parent) this.group.removeFromParent(); }
}

/* ------------------------------------------------------------------ ランタイム本体 */
export class FoundationRuntime {
  /**
   * @param {{ME:object, engine:object, getNode:Function, getContent:Function, assets:object,
   *          mode:'edit'|'play', onEvent?:Function, onWarn?:Function, getInputKeys?:Function,
   *          applyPost?:Function}} o
   */
  constructor(o) {
    this.ME = o.ME; this.engine = o.engine; this.getNode = o.getNode; this.getContent = o.getContent || (() => []);
    this.assets = o.assets; this.mode = o.mode || 'edit';
    this.onEvent = o.onEvent || (() => {}); this.onWarn = o.onWarn || (() => {});
    this.getInputKeys = o.getInputKeys || (() => new Set());
    this.applyPost = o.applyPost || null;
    this.time = 0; this.playing = true; this.timelineTime = 0;
    this.values = {}; this.valueErrors = {}; this.stateValues = {};
    this.simulatedInputs = new Set();
    this.emitters = new Map(); this.beams = new Map();
    this.clipState = new Map(); this.graphState = new Map();
    this.inputState = new Map(); this.prevKeys = new Set();
    this.pendingEvents = [];
    this.rateMul = new Map(); this.widthMul = new Map();
    // スクリプトからの上書き（編集データは書き換えず、Play 中だけ効く）
    this.scriptRateMul = new Map(); this.scriptWidthMul = new Map();
    this.scriptEnabled = new Map(); // 'emitter:id'|'beam:id'|'clip:id' -> bool
    this._burstQueue = new Map(); // emitterId -> count
    this.cameraPose = null; this.cameraPreview = false; this.fovOverride = null;
    this.debugLines = [];
    this._bases = new Map(); // entityId -> {material:[...], light:[...]}
    this._camSmooth = null;
    this._postKey = '';
    this.doc = null;
  }
  seek(t) { this.time = Math.max(0, t); this.timelineTime = Math.max(0, t); for (const rec of this.clipState.values()) rec.prevT = null; }
  fireEvent(name) { this.pendingEvents.push(String(name)); }
  /* ---------- スクリプト連携（Play 中の上書き。編集データは書き換えない） ---------- */
  setValue(name, value) { const n = String(name || ''); if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) return false; const v = Number(value); if (!Number.isFinite(v)) return false; this.stateValues[n] = v; this.values[n] = v; return true; }
  getValue(name) { const v = this.values[String(name)]; return typeof v === 'number' ? v : 0; }
  _scriptOn(kind, id, fallback) { const k = kind + ':' + id; return this.scriptEnabled.has(k) ? this.scriptEnabled.get(k) : fallback; }
  setEmitterEnabled(id, on) { this.scriptEnabled.set('emitter:' + id, !!on); const rec = this.emitters.get(id); if (rec && on) rec.age = 0; return !!rec; }
  burstEmitter(id, count) { const n = Math.max(0, Math.min(100000, Math.round(Number(count) || 0))); if (!n) return false; this._burstQueue.set(id, (this._burstQueue.get(id) || 0) + n); return true; }
  setEmitterRateMul(id, mul) { const v = Number(mul); if (!Number.isFinite(v)) return false; this.scriptRateMul.set(id, Math.max(0, v)); return true; }
  setBeamEnabled(id, on) { this.scriptEnabled.set('beam:' + id, !!on); const rec = this.beams.get(id); if (rec && on) rec.age = 0; return !!rec; }
  restartBeam(id) { const rec = this.beams.get(id); if (rec) rec.age = 0; this.scriptEnabled.set('beam:' + id, true); return !!rec; }
  setBeamWidthMul(id, mul) { const v = Number(mul); if (!Number.isFinite(v)) return false; this.scriptWidthMul.set(id, Math.max(0, v)); return true; }
  _clipRec(id) { let rec = this.clipState.get(id); if (!rec) { rec = { elapsed: 0, prevT: null }; this.clipState.set(id, rec); } return rec; }
  playClip(id, restart) { const rec = this._clipRec(id); rec.playing = true; if (restart) { rec.elapsed = 0; rec.prevT = null; } return true; }
  pauseClip(id) { this._clipRec(id).playing = false; return true; }
  stopClip(id) { const rec = this._clipRec(id); rec.playing = false; rec.elapsed = 0; rec.prevT = null; return true; }
  seekClip(id, t) { const e = this.doc && this.doc.entities[id]; const clip = e && e.components.Clip ? normalizeClip(e.components.Clip) : null; const rec = this._clipRec(id); const speed = (clip ? clip.speed : 1) * (rec.speedMul || 1); rec.elapsed = (clip ? clip.delay : 0) + Math.max(0, Number(t) || 0) / (speed || 1); rec.prevT = null; return true; }
  setClipSpeed(id, mul) { const v = Number(mul); if (!Number.isFinite(v)) return false; this._clipRec(id).speedMul = v; return true; }
  setClipWeight(id, w) { const v = Number(w); if (!Number.isFinite(v)) return false; this._clipRec(id).weightOverride = Math.max(0, v); return true; }
  setState(id, name) {
    const e = this.doc && this.doc.entities[id]; if (!e || !e.components.StateGraph) return false;
    const g = normalizeStateGraph(e.components.StateGraph);
    if (!g.states.some(st => st.name === name)) return false;
    let rec = this.graphState.get(id); if (!rec) { rec = { current: g.initial, elapsed: 0 }; this.graphState.set(id, rec); }
    const from = rec.current; rec.current = name; rec.elapsed = 0; this._enterState(g, name);
    this.onEvent({ type: 'state', entityId: id, name, from });
    return true;
  }
  /** スクリプト Worker へ渡す基盤の現在値（値・状態・各componentの状態）。 */
  snapshot(doc) {
    const d = doc || this.doc; const entities = {};
    if (d) for (const e of Object.values(d.entities)) {
      const o = {};
      if (e.components.Emitter) { const c = normalizeEmitter(e.components.Emitter); o.emitter = { enabled: this._scriptOn('emitter', e.id, c.enabled), rate: c.rate, rateMul: this.scriptRateMul.get(e.id) === undefined ? 1 : this.scriptRateMul.get(e.id), name: c.name }; }
      if (e.components.Beam) { const c = normalizeBeam(e.components.Beam); o.beam = { enabled: this._scriptOn('beam', e.id, c.enabled), width: c.width, widthMul: this.scriptWidthMul.get(e.id) === undefined ? 1 : this.scriptWidthMul.get(e.id), name: c.name }; }
      if (e.components.Clip) { const c = normalizeClip(e.components.Clip); const rec = this.clipState.get(e.id); o.clip = { enabled: c.enabled, playing: rec && rec.playing !== undefined ? !!rec.playing : !!(c.enabled && c.autoplay), time: rec ? this._clipLocalTime(c, rec) : 0, duration: c.duration, speed: c.speed * ((rec && rec.speedMul) || 1), weight: rec && rec.weightOverride !== undefined ? rec.weightOverride : c.weight, name: c.name }; }
      if (e.components.StateGraph) { const g = normalizeStateGraph(e.components.StateGraph); const rec = this.graphState.get(e.id); o.state = { current: (rec && rec.current) || g.initial, states: g.states.map(st => st.name), name: g.name }; }
      if (Object.keys(o).length) entities[e.id] = o;
    }
    return { values: { ...this.values }, entities };
  }
  mixerGain(doc, groupName) {
    const f = normalizeSceneFoundation(doc && doc.foundation);
    const g = f.mixer.groups.find(x => x.name === groupName);
    return f.mixer.master * (g ? g.volume : 1);
  }

  _worldPos(doc, id) {
    const node = id && this.getNode(id);
    if (!node) return null;
    const m = node.updateWorldMatrix ? node.updateWorldMatrix() : node.worldMatrix;
    return m ? [m[12], m[13], m[14]] : null;
  }
  _hidden(doc, id) {
    for (let e = doc.entities[id]; e; e = e.parent ? doc.entities[e.parent] : null) if (e.visible === false) return true;
    return false;
  }

  /** シーンデータに合わせて発生器・ビームの実体を作る/外す。 */
  sync(doc) {
    this.doc = doc;
    const wantE = new Map(), wantB = new Map();
    for (const e of Object.values(doc.entities)) {
      if (e.components.Emitter) wantE.set(e.id, normalizeEmitter(e.components.Emitter));
      if (e.components.Beam) wantB.set(e.id, normalizeBeam(e.components.Beam));
    }
    for (const [id, rec] of Array.from(this.emitters)) {
      const comp = wantE.get(id);
      if (!comp || rec.key !== this._emitterKey(comp)) { rec.ps.dispose(); this.emitters.delete(id); }
    }
    for (const [id, comp] of wantE) {
      let rec = this.emitters.get(id);
      if (!rec) {
        try {
          const tex = comp.image && this.assets && this.assets.texture ? this.assets.texture(comp.image) : null;
          const ps = new FoundationParticles(this.ME, comp, tex);
          this.engine.scene.add(ps.mesh);
          rec = { ps, comp, key: this._emitterKey(comp), acc: 0, burstAcc: 0, age: 0 };
          this.emitters.set(id, rec);
        } catch (err) { this.onWarn('発生器: ' + err.message); continue; }
      }
      rec.comp = comp;
    }
    for (const [id, rec] of Array.from(this.beams)) {
      const comp = wantB.get(id);
      if (!comp || rec.key !== this._beamKey(comp)) { rec.beam.dispose(); this.beams.delete(id); }
    }
    for (const [id, comp] of wantB) {
      let rec = this.beams.get(id);
      if (!rec) {
        try {
          const tex = comp.image && this.assets && this.assets.texture ? this.assets.texture(comp.image) : null;
          const beam = new FoundationBeam(this.ME, comp, tex);
          this.engine.scene.add(beam.group);
          rec = { beam, comp, key: this._beamKey(comp), age: 0 };
          this.beams.set(id, rec);
        } catch (err) { this.onWarn('ビーム: ' + err.message); continue; }
      }
      rec.comp = comp;
    }
  }
  _emitterKey(c) { return [c.capacity, c.glow, c.image, c.alphaMode].join('|'); }
  _beamKey(c) { return [c.image].join('|'); }

  _suppressed(doc) {
    // 状態グラフが参照する clip/emitter/beam のうち、現在の状態でないものは止める
    const suppressed = new Set();
    for (const e of Object.values(doc.entities)) {
      if (!e.components.StateGraph) continue;
      const g = normalizeStateGraph(e.components.StateGraph);
      if (!g.enabled) continue;
      const cur = (this.graphState.get(e.id) || {}).current || g.initial;
      for (const st of g.states) {
        if (st.name === cur) continue;
        for (const id of [st.clip, st.emitter, st.beam]) if (id) suppressed.add(id);
      }
      const curState = g.states.find(st => st.name === cur);
      if (curState) for (const id of [curState.clip, curState.emitter, curState.beam]) if (id) suppressed.delete(id);
    }
    return suppressed;
  }

  _inputDown(name, foundation) {
    if (this.simulatedInputs.has(name)) return true;
    const binding = foundation.inputs.find(i => i.name === name);
    if (!binding) return false;
    return this.getInputKeys().has(binding.key);
  }

  /** 毎フレーム（更新）: 時間・数値・入力・状態・イベント・粒・ビーム。 */
  update(dt, doc) {
    if (!doc) return;
    this.doc = doc;
    const step = this.playing && typeof dt === 'number' && dt > 0 ? Math.min(dt, 0.25) : 0;
    this.time += step;
    const foundation = normalizeSceneFoundation(doc.foundation);
    // 名前付き数値（式・状態・トラックの上書きを重ねる）
    const resolved = resolveValues(foundation.values, this.time);
    this.values = { ...resolved.values, ...this.stateValues };
    this.valueErrors = resolved.errors;
    const suppressed = this._suppressed(doc);
    this._updateStateGraphs(doc, foundation, step);
    this._updateTimelineEvents(doc, foundation, step);
    this._updateClipEvents(doc, step, suppressed);
    this._updateEmitters(doc, step, suppressed);
    this._updateBeams(doc, step, suppressed);
    this._updatePost(doc, foundation);
    this.prevKeys = new Set(this.getInputKeys());
    this.pendingEvents.length = 0;
  }

  _updateStateGraphs(doc, foundation, dt) {
    for (const e of Object.values(doc.entities)) {
      if (!e.components.StateGraph) continue;
      const g = normalizeStateGraph(e.components.StateGraph);
      let rec = this.graphState.get(e.id);
      if (!rec) { rec = { current: g.initial, elapsed: 0 }; this.graphState.set(e.id, rec); this._enterState(g, rec.current); }
      if (!g.enabled || dt <= 0) continue;
      rec.elapsed += dt;
      for (const tr of g.transitions) {
        if (tr.from !== rec.current) continue;
        if (rec.elapsed < tr.delay) continue;
        let fire = false;
        if (tr.type === 'input') {
          const binding = foundation.inputs.find(i => i.name === tr.input);
          const mode = binding ? binding.mode : 'pressed';
          const down = this._inputDown(tr.input, foundation);
          const was = binding ? this.prevKeys.has(binding.key) : false;
          const st = this.inputState.get(tr.input) || {};
          if (down && !was) { st.downSince = performance.now(); }
          fire = inputTriggered(mode, down, was, performance.now(), st) || this.simulatedInputs.has(tr.input);
          if (down && !was) st.lastTap = performance.now();
          this.inputState.set(tr.input, st);
        } else if (tr.type === 'time') fire = rec.elapsed >= tr.threshold;
        else if (tr.type === 'value') {
          const v = this.values[tr.valueName] || 0;
          fire = tr.op === '>=' ? v >= tr.threshold : tr.op === '<=' ? v <= tr.threshold : tr.op === '>' ? v > tr.threshold : tr.op === '<' ? v < tr.threshold : v === tr.threshold;
        } else if (tr.type === 'event') fire = this.pendingEvents.includes(tr.input);
        if (fire) {
          rec.current = tr.to; rec.elapsed = 0;
          this._enterState(g, tr.to);
          this.onEvent({ type: 'state', entityId: e.id, name: tr.to, from: tr.from });
          break;
        }
      }
    }
  }
  _enterState(g, name) {
    const st = g.states.find(s => s.name === name);
    if (st) for (const sv of st.setValues) this.stateValues[sv.name] = sv.value;
  }

  _eventsCrossed(events, prevT, nextT, duration, loop) {
    const out = [];
    for (const ev of events) {
      if (loop === 'loop' && nextT < prevT) { if (ev.t > prevT || ev.t <= nextT) out.push(ev); }
      else if (ev.t > prevT && ev.t <= nextT) out.push(ev);
    }
    void duration;
    return out;
  }
  _fireClipEvent(ev, entityId) {
    if (ev.conditionName) {
      const v = this.values[ev.conditionName] || 0;
      const ok = ev.conditionOp === '>=' ? v >= ev.conditionValue : ev.conditionOp === '<=' ? v <= ev.conditionValue : ev.conditionOp === '>' ? v > ev.conditionValue : ev.conditionOp === '<' ? v < ev.conditionValue : v === ev.conditionValue;
      if (!ok) return;
    }
    if (ev.valueName) this.stateValues[ev.valueName] = ev.value;
    this.onEvent({ type: 'foundation', entityId, name: ev.name, sound: ev.sound });
  }
  _updateTimelineEvents(doc, foundation, dt) {
    const tl = foundation.timeline;
    if (!tl.enabled) return;
    const prev = wrapTime(this.timelineTime, tl.duration, tl.loop);
    if (tl.autoplay) this.timelineTime += dt;
    const next = wrapTime(this.timelineTime, tl.duration, tl.loop);
    if (dt > 0) for (const ev of this._eventsCrossed(tl.events, prev, next, tl.duration, tl.loop)) this._fireClipEvent(ev, null);
  }
  _clipLocalTime(clip, rec) {
    return wrapTime(Math.max(0, rec.elapsed - clip.delay) * clip.speed * (rec.speedMul || 1), clip.duration, clip.loop);
  }
  _updateClipEvents(doc, dt, suppressed) {
    for (const e of Object.values(doc.entities)) {
      if (!e.components.Clip) continue;
      const clip = normalizeClip(e.components.Clip);
      let rec = this.clipState.get(e.id);
      if (!rec) { rec = { elapsed: 0, prevT: null }; this.clipState.set(e.id, rec); }
      const active = clip.enabled && (rec.playing !== undefined ? rec.playing : clip.autoplay) && !suppressed.has(e.id) && !this._hidden(doc, e.id);
      const prevT = this._clipLocalTime(clip, rec);
      if (active) rec.elapsed += dt;
      const nextT = this._clipLocalTime(clip, rec);
      if (active && dt > 0 && rec.prevT !== null) {
        for (const ev of this._eventsCrossed(clip.events, prevT, nextT, clip.duration, clip.loop)) this._fireClipEvent(ev, e.id);
      }
      rec.prevT = nextT;
      rec.clip = clip; rec.active = active;
    }
  }

  _updateEmitters(doc, dt, suppressed) {
    const camQuat = this.engine.camera && this.engine.camera.quaternion ? Array.from(this.engine.camera.quaternion) : [0, 0, 0, 1];
    for (const [id, rec] of this.emitters) {
      const comp = rec.comp, e = doc.entities[id];
      if (!e) continue;
      const node = this.getNode(id);
      const origin = this._worldPos(doc, id) || [0, 0, 0];
      const basis = node && node.updateWorldMatrix ? node.updateWorldMatrix() : null;
      const targetPos = comp.target ? this._worldPos(doc, comp.target) : null;
      const attractorPos = comp.attractorTarget ? this._worldPos(doc, comp.attractorTarget) : origin;
      const active = this._scriptOn('emitter', id, comp.enabled) && !suppressed.has(id) && !this._hidden(doc, id);
      const queued = this._burstQueue.get(id) || 0;
      if (queued) { this._burstQueue.delete(id); rec.ps.emit(queued, origin, basis, comp, targetPos); }
      if (active && dt > 0) {
        rec.age += dt;
        const inWindow = rec.age >= comp.delay && (comp.duration === 0 || rec.age <= comp.delay + comp.duration);
        if (inWindow) {
          let rate = comp.rate * (this.rateMul.get(id) === undefined ? 1 : this.rateMul.get(id)) * (this.scriptRateMul.get(id) === undefined ? 1 : this.scriptRateMul.get(id));
          if (comp.rateExpr) {
            const r = evalExpression(comp.rateExpr, this.values, this.time);
            if (!r.error) rate = Math.max(0, r.value);
          }
          rec.acc += rate * dt;
          const n = Math.floor(rec.acc); rec.acc -= n;
          if (n > 0) rec.ps.emit(n, origin, basis, comp, targetPos);
          if (comp.burst > 0) {
            rec.burstAcc += dt;
            while (rec.burstAcc >= comp.burstInterval) { rec.burstAcc -= comp.burstInterval; rec.ps.emit(Math.round(comp.burst), origin, basis, comp, targetPos); }
          }
        }
      }
      rec.ps.update(dt, comp, origin, attractorPos, camQuat);
      rec.ps.mesh.visible = !this._hidden(doc, id);
    }
  }

  _beamPoints(doc, id, comp) {
    const start = this._worldPos(doc, id) || [0, 0, 0];
    const end = comp.target && this._worldPos(doc, comp.target) ? this._worldPos(doc, comp.target) : add(start, comp.endOffset);
    const pts = [start];
    for (const m of comp.mids) pts.push(add(start, m));
    pts.push(end);
    // 揺れ・ギザギザ（両端は固定）
    if (comp.sway > 0 || comp.jitter > 0) {
      const dir = norm(sub(end, start));
      const perp = norm(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
      const perp2 = cross(dir, perp);
      const n = Math.max(2, Math.round(comp.segments / 4));
      const out = [];
      for (let i = 0; i <= n; i++) {
        const u = i / n, base = lerp3(start, end, u);
        // 中間の点を寄せる（近い中間点へ引き寄せる簡易形）
        let p = base;
        if (comp.mids.length) {
          let best = null, bd = Infinity;
          for (const m of comp.mids) { const mp = add(start, m); const d = Math.abs(u - 0.5); if (d < bd) { bd = d; best = mp; } }
          if (best) p = lerp3(base, best, Math.sin(u * Math.PI) * 0.7);
        }
        const swayAmt = comp.sway * Math.sin(u * Math.PI) * Math.sin(this.time * comp.swaySpeed + u * 6);
        const jit = comp.jitter * Math.sin(u * Math.PI) * Math.sin(this.time * 37 + i * 12.9898);
        out.push(add(p, add(scale(perp, swayAmt + jit), scale(perp2, jit * 0.6))));
      }
      out[0] = start; out[out.length - 1] = end;
      return out;
    }
    return pts;
  }
  _updateBeams(doc, dt, suppressed) {
    for (const [id, rec] of this.beams) {
      const comp = rec.comp;
      const active = this._scriptOn('beam', id, comp.enabled) && !suppressed.has(id) && !this._hidden(doc, id);
      if (active) rec.age += dt;
      const env = active ? beamEnvelope(comp, rec.age) : 0;
      const pts = this._beamPoints(doc, id, comp);
      rec.beam.update(pts, comp, this.time, env, (this.widthMul.get(id) === undefined ? 1 : this.widthMul.get(id)) * (this.scriptWidthMul.get(id) === undefined ? 1 : this.scriptWidthMul.get(id)));
      rec.points = pts;
      // 終点の着弾粒は発生器側で作る形にし、ここでは点だけ公開する
      rec.endPoint = pts[pts.length - 1];
    }
  }

  _updatePost(doc, foundation) {
    if (!this.applyPost) return;
    const post = { ...foundation.post, ...(this._postOverride || {}) };
    const key = JSON.stringify(post);
    if (key !== this._postKey) { this._postKey = key; this.applyPost(post); }
  }

  /* ---------------- 描画直前: クリップ・タイムライン・制約・カメラ ---------------- */
  applyPose(doc) {
    if (!doc) return;
    this.doc = doc;
    const foundation = normalizeSceneFoundation(doc.foundation);
    const suppressed = this._suppressed(doc);
    this.rateMul.clear(); this.widthMul.clear(); this.fovOverride = null; this._postOverride = {};
    // クリップ
    for (const e of Object.values(doc.entities)) {
      if (!e.components.Clip) continue;
      const rec = this.clipState.get(e.id);
      const clip = normalizeClip(e.components.Clip);
      if (!clip.enabled || suppressed.has(e.id) || this._hidden(doc, e.id)) continue;
      const t = rec ? this._clipLocalTime(clip, rec) : 0;
      for (const track of clip.tracks) this._applyTrack(doc, e.id, track, t, rec && rec.weightOverride !== undefined ? rec.weightOverride : clip.weight);
    }
    // 全体タイムライン
    if (foundation.timeline.enabled) {
      const t = wrapTime(this.timelineTime, foundation.timeline.duration, foundation.timeline.loop);
      for (const track of foundation.timeline.tracks) this._applyTrack(doc, track.target, track, t, 1);
    }
    // 制約（複数回解いて安定させる）
    for (let iter = 0; iter < 3; iter++) {
      for (const e of Object.values(doc.entities)) {
        if (!e.components.Constraint) continue;
        const c = normalizeConstraint(e.components.Constraint);
        if (c.enabled && !this._hidden(doc, e.id)) this._applyConstraint(doc, e, c);
      }
    }
    this._updateCameraRig(doc, suppressed);
    this._buildDebugLines(doc, foundation);
  }

  _baseFor(doc, id) {
    let base = this._bases.get(id);
    if (!base) {
      base = { materials: [], lights: [] };
      for (const n of this.getContent(id)) {
        if (n.material) base.materials.push({ node: n, color: n.material.color.slice(), emissive: n.material.emissive ? n.material.emissive.slice() : [0, 0, 0], opacity: n.material.opacity, roughness: n.material.roughness, metallic: n.material.metallic });
        if (typeof n.intensity === 'number' && n.color) base.lights.push({ node: n, intensity: n.intensity, color: Array.isArray(n.color) ? n.color.slice() : n.color });
      }
      this._bases.set(id, base);
    }
    return base;
  }
  _applyTrack(doc, ownerId, track, t, weight) {
    const prop = track.property;
    const value = evalTrack(track, t);
    if (prop.startsWith('value:')) { this.stateValues[prop.slice(6)] = value; this.values[prop.slice(6)] = value; return; }
    if (prop.startsWith('post.')) { this._postOverride[prop.slice(5)] = value; return; }
    const targetId = track.target || ownerId;
    const e = targetId && doc.entities[targetId];
    if (!e) return;
    if (prop === 'emitter.rate') { this.rateMul.set(targetId, value); return; }
    if (prop === 'beam.width') { this.widthMul.set(targetId, value); return; }
    if (prop === 'camera.fov') { this.fovOverride = value; return; }
    const node = this.getNode(targetId);
    if (!node) return;
    const w = weight === undefined ? 1 : weight;
    const mix = (base, v) => base + (v - base) * w;
    if (prop.startsWith('position.') || prop.startsWith('rotation.') || prop.startsWith('scale.')) {
      const [kind, axis] = prop.split('.');
      const idx = 'xyz'.indexOf(axis);
      const curP = [node.position[0], node.position[1], node.position[2]];
      const curS = [node.scale[0], node.scale[1], node.scale[2]];
      if (kind === 'position') {
        const base = e.position[idx];
        curP[idx] = mix(base, value);
        node.setPosition(curP[0], curP[1], curP[2]);
      } else if (kind === 'scale') {
        curS[idx] = mix(e.scale[idx], value);
        node.setScale(curS[0], curS[1], curS[2]);
      } else {
        const euler = quatToEuler([node.quaternion[0], node.quaternion[1], node.quaternion[2], node.quaternion[3]]);
        euler[idx] = mix(e.rotation[idx], value);
        const q = eulerToQuat(euler);
        if (node.setQuaternion) node.setQuaternion(q[0], q[1], q[2], q[3]);
      }
      return;
    }
    if (prop === 'visible') { node.visible = value >= 0.5; return; }
    const base = this._baseFor(doc, targetId);
    if (prop.startsWith('material.')) {
      const key = prop.slice(9);
      for (const rec of base.materials) {
        const m = rec.node.material;
        if (key === 'color') m.color = [mix(rec.color[0], value[0]), mix(rec.color[1], value[1]), mix(rec.color[2], value[2])];
        else if (key === 'emissive') m.emissive = [mix(rec.emissive[0], value[0]), mix(rec.emissive[1], value[1]), mix(rec.emissive[2], value[2])];
        else if (key === 'opacity') { m.opacity = mix(rec.opacity, value); m.transparent = m.opacity < 1; }
        else if (key === 'roughness') m.roughness = mix(rec.roughness === undefined ? 0.5 : rec.roughness, value);
        else if (key === 'metallic') { m.metallic = mix(rec.metallic === undefined ? 0 : rec.metallic, value); if (value > 0) m.pbr = true; }
      }
      return;
    }
    if (prop.startsWith('light.')) {
      for (const rec of base.lights) {
        if (prop === 'light.intensity') rec.node.intensity = mix(rec.intensity, value);
        else if (prop === 'light.color' && Array.isArray(rec.color)) rec.node.color = [mix(rec.color[0], value[0]), mix(rec.color[1], value[1]), mix(rec.color[2], value[2])];
      }
    }
    void isColorProperty;
  }

  _applyConstraint(doc, e, c) {
    const node = this.getNode(e.id);
    if (!node) return;
    const targetPos = c.target ? this._worldPos(doc, c.target) : null;
    const myPos = this._worldPos(doc, e.id) || [0, 0, 0];
    const setWorld = world => {
      // 親のワールド行列で割ってローカルへ戻す
      const parent = e.parent ? this.getNode(e.parent) : null;
      if (!parent) { node.setPosition(world[0], world[1], world[2]); return; }
      const pm = parent.updateWorldMatrix ? parent.updateWorldMatrix() : parent.worldMatrix;
      // 逆行列は mathx の mInvert 相当をここで使う（循環 import 回避のため簡易に使う）
      const inv = mInvert(pm);
      const local = inv ? mPoint(inv, world) : world;
      node.setPosition(local[0], local[1], local[2]);
    };
    if (c.type === 'attach' && targetPos) {
      setWorld(lerp3(myPos, add(targetPos, c.offset), c.stiffness));
    } else if (c.type === 'distance' && targetPos) {
      const dir = sub(myPos, targetPos), d = len(dir) || 1;
      const want = add(targetPos, scale(dir, c.distance / d));
      setWorld(lerp3(myPos, want, c.stiffness));
    } else if (c.type === 'range') {
      const clamped = [Math.min(c.max[0], Math.max(c.min[0], myPos[0])), Math.min(c.max[1], Math.max(c.min[1], myPos[1])), Math.min(c.max[2], Math.max(c.min[2], myPos[2]))];
      setWorld(lerp3(myPos, clamped, c.stiffness));
    } else if (c.type === 'axis') {
      const idx = 'xyz'.indexOf(c.axis);
      const euler = quatToEuler([node.quaternion[0], node.quaternion[1], node.quaternion[2], node.quaternion[3]]);
      for (let i = 0; i < 3; i++) if (i !== idx) euler[i] = e.rotation[i];
      const q = eulerToQuat(euler);
      if (node.setQuaternion) node.setQuaternion(q[0], q[1], q[2], q[3]);
      const p = [node.position[0], node.position[1], node.position[2]];
      for (let i = 0; i < 3; i++) if (i !== idx) p[i] = e.position[i];
      node.setPosition(p[0], p[1], p[2]);
    } else if (c.type === 'lookAt' && targetPos) {
      const look = add(targetPos, c.offset);
      const fwd = norm(sub(look, myPos));
      const yaw = Math.atan2(-fwd[0], -fwd[2]) / DEG;
      const pitch = Math.asin(Math.min(1, Math.max(-1, fwd[1]))) / DEG;
      const q = eulerToQuat([pitch, yaw, 0]);
      if (node.setQuaternion) node.setQuaternion(q[0], q[1], q[2], q[3]);
    }
  }

  _updateCameraRig(doc, suppressed) {
    this.cameraPose = null;
    if (this.mode === 'edit' && !this.cameraPreview) return;
    const rigs = [];
    for (const e of Object.values(doc.entities)) {
      if (!e.components.CameraRig) continue;
      const rig = normalizeCameraRig(e.components.CameraRig);
      if (rig.enabled && rig.weight > 0 && !suppressed.has(e.id)) rigs.push({ e, rig });
    }
    if (!rigs.length) return;
    let pos = [0, 0, 0], look = [0, 0, 0], fov = 0, wsum = 0;
    for (const { e, rig } of rigs) {
      const followPos = rig.follow ? this._worldPos(doc, rig.follow) : this._worldPos(doc, e.id);
      if (!followPos) continue;
      const target = add(followPos, rig.offset);
      const camPos = [
        target[0] + Math.sin(rig.yaw) * Math.cos(rig.pitch) * rig.distance,
        target[1] + Math.sin(rig.pitch) * rig.distance,
        target[2] + Math.cos(rig.yaw) * Math.cos(rig.pitch) * rig.distance
      ];
      const lookPos = rig.lookAt ? (this._worldPos(doc, rig.lookAt) || target) : target;
      pos = add(pos, scale(camPos, rig.weight));
      look = add(look, scale(lookPos, rig.weight));
      fov += rig.fov * rig.weight; wsum += rig.weight;
    }
    if (!wsum) return;
    pos = scale(pos, 1 / wsum); look = scale(look, 1 / wsum); fov /= wsum;
    const rig0 = rigs[0].rig;
    if (rig0.lag > 0) {
      if (!this._camSmooth) this._camSmooth = { pos: pos.slice(), look: look.slice() };
      const k = 1 - Math.exp(-1 / Math.max(0.001, rig0.lag) / 60);
      this._camSmooth.pos = lerp3(this._camSmooth.pos, pos, k);
      this._camSmooth.look = lerp3(this._camSmooth.look, look, k);
      pos = this._camSmooth.pos; look = this._camSmooth.look;
    } else this._camSmooth = null;
    if (rig0.shake > 0) {
      const t = this.time * rig0.shakeFreq;
      pos = add(pos, [Math.sin(t * 1.7) * rig0.shake, Math.sin(t * 2.3 + 1) * rig0.shake, Math.cos(t * 1.3) * rig0.shake]);
    }
    const fwd = norm(sub(look, pos));
    const right = norm(cross(fwd, Math.abs(fwd[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0]));
    const up = cross(right, fwd);
    const m = [right[0], right[1], right[2], 0, up[0], up[1], up[2], 0, -fwd[0], -fwd[1], -fwd[2], 0, pos[0], pos[1], pos[2], 1];
    const d = mDecompose(m);
    this.cameraPose = { p: pos, q: d.q, fov: this.fovOverride === null ? fov : this.fovOverride, look };
  }

  _buildDebugLines(doc, foundation) {
    const lines = [];
    const dbg = foundation.debug;
    if (dbg.constraints) {
      for (const e of Object.values(doc.entities)) {
        if (!e.components.Constraint) continue;
        const c = normalizeConstraint(e.components.Constraint);
        const a = this._worldPos(doc, e.id), b = c.target ? this._worldPos(doc, c.target) : null;
        if (a && b) lines.push({ a, b, color: '#facc15' });
      }
    }
    if (dbg.emitters) {
      for (const [id, rec] of this.emitters) {
        const c = this._worldPos(doc, id); if (!c) continue;
        const r = Math.max(0.1, rec.comp.radius);
        for (let k = 0; k < 24; k++) {
          const a1 = k / 24 * Math.PI * 2, a2 = (k + 1) / 24 * Math.PI * 2;
          lines.push({ a: [c[0] + Math.cos(a1) * r, c[1], c[2] + Math.sin(a1) * r], b: [c[0] + Math.cos(a2) * r, c[1], c[2] + Math.sin(a2) * r], color: '#7dd3fc' });
        }
      }
    }
    if (dbg.beams) {
      for (const rec of this.beams.values()) {
        if (!rec.points) continue;
        for (let i = 1; i < rec.points.length; i++) lines.push({ a: rec.points[i - 1], b: rec.points[i], color: '#93c5fd' });
      }
    }
    if (dbg.camera && this.cameraPose) lines.push({ a: this.cameraPose.p, b: this.cameraPose.look, color: '#fde047' });
    if (dbg.sound) {
      for (const e of Object.values(doc.entities)) {
        if (!e.components.Audio) continue;
        const c = this._worldPos(doc, e.id); if (!c) continue;
        const r = e.components.Audio.range || 8;
        for (let k = 0; k < 24; k++) {
          const a1 = k / 24 * Math.PI * 2, a2 = (k + 1) / 24 * Math.PI * 2;
          lines.push({ a: [c[0] + Math.cos(a1) * r, c[1], c[2] + Math.sin(a1) * r], b: [c[0] + Math.cos(a2) * r, c[1], c[2] + Math.sin(a2) * r], color: '#a7f3d0' });
        }
      }
    }
    if (dbg.joints) {
      for (const e of Object.values(doc.entities)) {
        if (!e.components.Joint || !e.components.Joint.connected) continue;
        const a = this._worldPos(doc, e.id), b = this._worldPos(doc, e.components.Joint.connected);
        if (a && b) lines.push({ a, b, color: '#fca5a5' });
      }
    }
    this.debugLines = lines;
  }

  /** ノードが作り直される時（シーン切替）: 実体を捨てる。 */
  reset() {
    for (const rec of this.emitters.values()) rec.ps.dispose();
    for (const rec of this.beams.values()) rec.beam.dispose();
    this.emitters.clear(); this.beams.clear(); this.clipState.clear(); this.graphState.clear();
    this._bases.clear(); this._camSmooth = null; this.time = 0; this.timelineTime = 0;
    this.stateValues = {}; this.values = {}; this.scriptRateMul.clear(); this.scriptWidthMul.clear(); this.scriptEnabled.clear(); this._burstQueue.clear(); this.cameraPose = null; this.debugLines = [];
  }
  dispose() { this.reset(); }
}

