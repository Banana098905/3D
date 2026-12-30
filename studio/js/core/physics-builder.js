/*
 * PhysicsBinding: シーンデータの RigidBody / Collider / Joint を MASSIVE ENGINE の RigidBodyWorld へ登録する（Play 用）。
 *
 *  - コライダーはメッシュ形状とスケールから自動算出（Collider.shape='auto'）か、手動指定（box/sphere/capsule/plane）。
 *    エンジンの剛体は「形状の中心 = ボディ位置」で、コライダーのオフセットは持てない（モデルの原点が中心にないと見た目とずれる）。
 *  - Collider のみ（RigidBody なし）のエンティティは static ボディになる。
 *  - 動的/キネマティックなボディのノードは Play 開始時にシーンルートへ付け替える（親の変換から独立して物理に従う）。
 *  - Joint: fixed / ball / hinge / spring / distance / slider / cone（いずれもエンジンの「実験的」拘束）。
 *    connected が空なら、ワールド上の固定点（見えない static ボディ）にアンカーされる。
 */
import { ME } from './engine-loader.js?v=2026-12-30-bootfix1';
import { eulerToQuat, quatMul, quatInv, rotateVec, mDecompose, DEG, v3 } from './mathx.js?v=2026-12-30-bootfix1';
import { worldMatrix } from './document.js?v=2026-12-30-bootfix1';
import { primitiveHalfExtents } from './primitives.js?v=2026-12-30-bootfix1';
import { normalizeTerrainComponent } from './terrain-patch.js?v=2026-12-30-bootfix1';

export class PhysicsBinding {
  constructor({ engine, instance, doc, assets, onEvent = () => {}, onWarn = () => {} }) {
    this.engine = engine; this.instance = instance; this.doc = doc; this.assets = assets; this.onEvent = onEvent; this.onWarn = onWarn;
    this.handles = new Map(); this.entityByHandle = new Map(); this.constraints = new Map(); this.anchorBodies = new Map();
    const P = doc.physics, o = { gravity: P.gravity.slice(), fixedTimeStep: P.fixedTimeStep, maxSubSteps: P.maxSubSteps, solverIterations: P.solverIterations, positionIterations: P.positionIterations, ccd: !!P.ccd, enableSleeping: !!P.enableSleeping, frictionCombine: P.frictionCombine, restitutionCombine: P.restitutionCombine, broadphase: P.broadphase, interpolate: !!P.interpolate };
    o.onContactBegin = (a, b, sensor) => this._contact('enter', a, b, sensor);
    o.onContactEnd = (a, b, sensor) => this._contact('exit', a, b, sensor);
    this.rigid = engine.enableRigidBodyPhysics(o);
  }
  _contact(type, a, b, sensor) {
    const ea = this.entityByHandle.get(a), eb = this.entityByHandle.get(b); if (!ea || !eb) return;
    this.onEvent({ type, a: ea, b: eb, sensor: !!sensor });
  }
  buildAll() {
    const ids = Object.keys(this.doc.entities);
    for (const id of ids) { const C = this.doc.entities[id].components; if (C.RigidBody || C.Collider || C.Terrain) this._addBody(id); }
    for (const id of ids) if (this.doc.entities[id].components.Joint) this._addJoint(id);
  }
  addEntity(id) { this.addEntities([id]); }
  /** 複数エンティティを 2 パスで登録（先に全ボディ、次に Joint）。実行中の spawn 用。 */
  addEntities(ids) {
    for (const id of ids) { const e = this.doc.entities[id]; if (e && (e.components.RigidBody || e.components.Collider || e.components.Terrain)) this._addBody(id); }
    for (const id of ids) { const e = this.doc.entities[id]; if (e && e.components.Joint) this._addJoint(id); }
  }
  handleOf(id) { return this.handles.has(id) ? this.handles.get(id) : null; }

  /** コライダー記述（addBody に渡す shape 部分）と本体の種別を返す。 */
  shapeFor(e) {
    const C = e.components, col = C.Collider || { shape: 'auto' }, W = mDecompose(worldMatrix(this.doc, e.id)), s = W.s.map(Math.abs), q = W.q;
    if (C.Terrain) {
      // 置ける地形は高さ場コライダー（静的・軸平行）。高さはワールド Y、原点は格子の左下。
      const T = normalizeTerrainComponent(C.Terrain), cellX = T.size * s[0] / T.resolution, cellZ = T.size * s[2] / T.resolution;
      if (Math.abs(cellX - cellZ) > 1e-6 || Math.abs(q[0]) > 1e-4 || Math.abs(q[1]) > 1e-4 || Math.abs(q[2]) > 1e-4)
        if (this.onWarn) this.onWarn('地形「' + e.name + '」: 回転・縦横で違う拡大では当たり判定が見た目とずれます（高さ場は軸平行のみ）。');
      return { shape: 'heightfield', heightfield: { heights: T.heights.map(h => W.p[1] + h * s[1]), nx: T.resolution, nz: T.resolution, cell: (cellX + cellZ) / 2 },
        position: [W.p[0] - T.size * s[0] / 2, 0, W.p[2] - T.size * s[2] / 2] };
    }
    const maxS = Math.max(s[0], s[1], s[2]);
    if (col.shape === 'sphere') return { shape: 'sphere', radius: Math.max(0.01, col.radius * maxS) };
    if (col.shape === 'capsule') return { shape: 'capsule', radius: Math.max(0.01, col.radius * Math.max(s[0], s[2])), halfLength: Math.max(0, col.halfLength * s[1]) };
    if (col.shape === 'box') return { shape: 'box', halfExtents: [Math.max(0.005, col.size[0] / 2 * s[0]), Math.max(0.005, col.size[1] / 2 * s[1]), Math.max(0.005, col.size[2] / 2 * s[2])] };
    if (col.shape === 'plane') { const n = rotateVec(q, [0, 1, 0]); return { shape: 'plane', normal: n, offset: v3.dot(n, W.p) }; }
    // auto
    const M = C.Mesh;
    if (M && M.primitive === 'sphere') return { shape: 'sphere', radius: Math.max(0.01, 0.5 * maxS) };
    if (M && M.primitive === 'capsule') { const r = 0.5 * Math.max(s[0], s[2]); return { shape: 'capsule', radius: Math.max(0.01, r), halfLength: Math.max(0, s[1] - r) }; }
    let half = M && M.primitive !== 'model' ? primitiveHalfExtents(M.primitive) : null;
    if (!half) { const b = this.instance.localBounds(e.id); half = b ? [(b.max[0] - b.min[0]) / 2, (b.max[1] - b.min[1]) / 2, (b.max[2] - b.min[2]) / 2] : [0.5, 0.5, 0.5]; }
    return { shape: 'box', halfExtents: [Math.max(0.01, half[0] * s[0]), Math.max(0.01, half[1] * s[1]), Math.max(0.01, half[2] * s[2])] };
  }

  _addBody(id) {
    const e = this.doc.entities[id]; if (!e || this.handles.has(id)) return null;
    const C = e.components, rb = C.RigidBody, col = C.Collider, W = mDecompose(worldMatrix(this.doc, id));
    let type = rb ? rb.type : 'static'; const sh = this.shapeFor(e);
    if (sh.shape === 'plane' || sh.shape === 'heightfield') type = 'static';
    const d = Object.assign({ type, position: W.p, orientation: W.q, userData: { entityId: id } }, sh);
    let friction = rb ? rb.friction : 0.5, restitution = rb ? rb.restitution : 0;
    if (col && col.physMaterial) { const pm = this.assets.physMaterial(col.physMaterial); if (pm) { friction = pm.friction; restitution = pm.restitution; } }
    d.friction = friction; d.restitution = restitution;
    if (col && col.isTrigger) d.sensor = true;
    if (rb) {
      d.mass = Math.max(0.0001, rb.mass); d.linearDamping = rb.linearDamping; d.angularDamping = rb.angularDamping; d.gravityScale = rb.gravityScale; d.lockRotation = !!rb.lockRotation;
      d.allowSleep = rb.allowSleep !== false; d.group = rb.group >>> 0; d.mask = rb.mask >>> 0; if (rb.ccd === true || rb.ccd === 'true') d.ccd = true; else if (rb.ccd === false || rb.ccd === 'false') d.ccd = false;
      if (type !== 'static') { d.velocity = rb.velocity.slice(); d.angularVelocity = rb.angularVelocity.slice(); }
    }
    const g = this.instance.getNode(id);
    if (g && type !== 'static') {
      if (g.parent !== this.instance.root) this.instance.root.add(g);
      g.setPosition(W.p[0], W.p[1], W.p[2]); g.setQuaternion(W.q[0], W.q[1], W.q[2], W.q[3]); g.setScale(W.s[0], W.s[1], W.s[2]); g.userData.detached = true; d.node = g;
    }
    let h;
    try { h = this.rigid.addBody(d); } catch (err) { this.onWarn('剛体を作成できません (' + e.name + '): ' + err.message); return null; }
    this.handles.set(id, h); this.entityByHandle.set(h, id); return h;
  }

  _addJoint(id) {
    const e = this.doc.entities[id], J = e.components.Joint; const ha = this.handles.get(id);
    if (ha === undefined) { this.onWarn('Joint「' + e.name + '」: このエンティティに RigidBody / Collider がありません。'); return; }
    const ME_ = ME(), WA = mDecompose(worldMatrix(this.doc, id)), sa = WA.s, la = [J.anchorA[0] * sa[0], J.anchorA[1] * sa[1], J.anchorA[2] * sa[2]];
    let hb, lb, qB = [0, 0, 0, 1];
    if (J.connected && this.doc.entities[J.connected]) {
      hb = this.handles.get(J.connected);
      if (hb === undefined) { this.onWarn('Joint「' + e.name + '」: 接続先に RigidBody / Collider がありません。'); return; }
      const WB = mDecompose(worldMatrix(this.doc, J.connected)); qB = WB.q; lb = [J.anchorB[0] * WB.s[0], J.anchorB[1] * WB.s[1], J.anchorB[2] * WB.s[2]];
    } else {
      const wp = v3.add(WA.p, rotateVec(WA.q, la));
      hb = this.rigid.addBody({ type: 'static', shape: 'sphere', radius: 0.05, position: wp, sensor: true, group: 0, mask: 0, userData: { anchor: true } });
      this.anchorBodies.set(id, hb); lb = [0, 0, 0];
    }
    const axisWorld = ax => rotateVec(WA.q, ax), toB = w => rotateVec(quatInv(qB), w);
    const base = { a: ha, b: hb, anchorA: la, anchorB: lb, beta: J.beta };
    let c;
    try {
      switch (J.type) {
        case 'fixed': c = new ME_.FixedConstraint(base); break;
        case 'ball': c = new ME_.BallSocketConstraint(base); break;
        case 'hinge': c = new ME_.HingeConstraint(Object.assign({}, base, { axisA: J.axisA, axisB: toB(axisWorld(J.axisA)), lowerLimit: J.limitEnabled ? J.lowerLimit * DEG : undefined, upperLimit: J.limitEnabled ? J.upperLimit * DEG : undefined, motorEnabled: !!J.motorEnabled, motorSpeed: J.motorSpeed * DEG, maxMotorTorque: J.maxMotor })); break;
        case 'spring': c = new ME_.SpringConstraint(Object.assign({}, base, { length: J.length > 0 ? J.length : undefined, stiffness: J.stiffness, damping: J.damping })); break;
        case 'distance': c = new ME_.DistanceConstraint(Object.assign({}, base, { length: J.length > 0 ? J.length : undefined })); break;
        case 'slider': c = new ME_.SliderConstraint(Object.assign({}, base, { axisA: J.axisA, lowerLimit: J.limitEnabled ? J.lowerLimit : undefined, upperLimit: J.limitEnabled ? J.upperLimit : undefined, motorEnabled: !!J.motorEnabled, motorSpeed: J.motorSpeed, maxMotorForce: J.maxMotor })); break;
        case 'cone': c = new ME_.ConeConstraint(Object.assign({}, base, { axisA: J.axisA, axisB: toB(axisWorld(J.axisA)), maxAngle: J.maxAngle * DEG })); break;
        default: this.onWarn('Joint「' + e.name + '」: 未対応の種別 ' + J.type); return;
      }
      this.rigid.addConstraint(c); this.constraints.set(id, c);
    } catch (err) { this.onWarn('Joint「' + e.name + '」を作成できません: ' + err.message); }
  }

  removeEntity(id) {
    const c = this.constraints.get(id); if (c) { this.rigid.removeConstraint(c); this.constraints.delete(id); }
    for (const [jid, jc] of Array.from(this.constraints)) { const J = this.doc.entities[jid] && this.doc.entities[jid].components.Joint; if (J && J.connected === id) { this.rigid.removeConstraint(jc); this.constraints.delete(jid); } }
    const ab = this.anchorBodies.get(id); if (ab !== undefined) { this.rigid.removeBody(ab); this.anchorBodies.delete(id); }
    const h = this.handles.get(id); if (h !== undefined) { this.rigid.removeBody(h); this.handles.delete(id); this.entityByHandle.delete(h); }
  }

  /* スクリプトからの操作 */
  setTransform(id, p, q) { const h = this.handles.get(id); if (h === undefined) return false; if (p) this.rigid.setPosition(h, p[0], p[1], p[2]); if (q) this.rigid.setOrientation(h, q[0], q[1], q[2], q[3]); return true; }
  setVelocity(id, v) { const h = this.handles.get(id); if (h === undefined) return false; this.rigid.setLinearVelocity(h, v[0], v[1], v[2]); return true; }
  setAngularVelocity(id, v) { const h = this.handles.get(id); if (h === undefined) return false; this.rigid.setAngularVelocity(h, v[0], v[1], v[2]); return true; }
  applyForce(id, f) { const h = this.handles.get(id); if (h === undefined) return false; this.rigid.applyForce(h, f[0], f[1], f[2]); return true; }
  applyImpulse(id, f) { const h = this.handles.get(id); if (h === undefined) return false; this.rigid.applyImpulse(h, f[0], f[1], f[2]); return true; }
  velocityOf(id) { const h = this.handles.get(id); return h === undefined ? null : Array.from(this.rigid.getLinearVelocity(h) || [0, 0, 0]); }
  setGravity(g) { const r = this.rigid; if (r.options) r.options.gravity = [g[0], g[1], g[2]]; }

  dispose() { this.handles.clear(); this.entityByHandle.clear(); this.constraints.clear(); this.anchorBodies.clear(); this.engine.disableRigidBodyPhysics(); }
}

export { quatMul, eulerToQuat };
