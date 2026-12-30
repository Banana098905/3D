/*
 * Gizmo: 2D オーバーレイ上に描く変形ギズモ。ハンドルは画面座標でヒット判定し、ドラッグ量は「マウスレイと軸/平面の交差」で求める。
 *   move   : 軸矢印（X/Y/Z）、平面ハンドル（XY/YZ/XZ）、中央（画面平面）
 *   rotate : 軸ごとのリング
 *   scale  : 軸ごとの立方体と中央（均一スケール）
 *   transform（統合）: move の矢印 + 平面 + rotate リング + 軸先端の scale 立方体
 * 複数選択では選択群の重心を中心に回転・移動し、スケールは各オブジェクト自身に適用する。
 * 変形はワールド行列を経由して親の変換を考慮してローカル値へ書き戻す（親子関係でもずれない）。
 */
import { v3, quatMul, quatAxisAngle, rotateVec, mCompose, mDecompose, closestParamOnLine, rayPlane, snap, quatToEuler, DEG } from '../core/mathx.js?v=2026-12-30-bootfix3';
import { worldMatrix, setWorldMatrix } from '../core/document.js?v=2026-12-30-bootfix3';

const COL = ['#ef4444', '#22c55e', '#3b82f6'], COL_HI = '#fde047', AX = ['X', 'Y', 'Z'];
const distSeg = (px, py, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy; let t = l2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a[0] + dx * t), py - (a[1] + dy * t));
};
const inQuad = (px, py, q) => { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], c = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]); if (c !== 0) { if (s && Math.sign(c) !== s) return false; s = Math.sign(c); } } return true; };

export class Gizmo {
  constructor(vp) { this.vp = vp; this.hover = null; this.drag = null; this.handles = []; this.layout = null; }
  get studio() { return this.vp.studio; }
  get active() { const t = this.studio.tool; return t === 'move' || t === 'rotate' || t === 'scale' || t === 'transform'; }

  /** 選択からギズモの原点と軸を決める。選択が無い/ロック中は null。 */
  computeLayout() {
    const st = this.studio, ids = st.selection.filter(id => st.scene.entities[id] && !st.isLocked(id));
    if (!ids.length || !this.active || this.vp.cameraView) return (this.layout = null);
    let c = [0, 0, 0]; for (const id of ids) { const p = mDecompose(worldMatrix(st.scene, id)).p; c = v3.add(c, p); } c = v3.scale(c, 1 / ids.length);
    const prim = mDecompose(worldMatrix(st.scene, st.primary)), q = st.space === 'local' ? prim.q : [0, 0, 0, 1];
    const axes = [rotateVec(q, [1, 0, 0]), rotateVec(q, [0, 1, 0]), rotateVec(q, [0, 0, 1])];
    const cam = this.vp.engine.camera, cp = cam.position, d = Math.hypot(c[0] - cp[0], c[1] - cp[1], c[2] - cp[2]) || 1;
    const H = this.vp.height, fov = (cam.fov || 50) * DEG, L = 110 / (H / (2 * d * Math.tan(fov / 2)));
    return (this.layout = { ids, origin: c, axes, L, space: st.space });
  }

  /* ---------------- 描画 ---------------- */
  draw(ctx) {
    const lay = this.computeLayout(); this.handles = []; if (!lay) return;
    const mode = this.studio.tool, vp = this.vp, O = lay.origin, L = lay.L, P = p => vp.project(p), po = P(O); if (!po) return;
    const mk = (type, axis, extra) => { const h = Object.assign({ type, axis }, extra); this.handles.push(h); return h; };
    const isHot = h => (this.drag && this.drag.handle.type === h.type && this.drag.handle.axis === h.axis) || (!this.drag && this.hover && this.hover.type === h.type && this.hover.axis === h.axis);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const doMove = mode === 'move' || mode === 'transform', doRot = mode === 'rotate' || mode === 'transform', doScale = mode === 'scale' || mode === 'transform';
    // 回転リング（奥に描く）
    if (doRot) for (let i = 0; i < 3; i++) {
      const u = lay.axes[(i + 1) % 3], w = lay.axes[(i + 2) % 3], r = L * (mode === 'transform' ? 0.8 : 1), pts = [];
      for (let k = 0; k <= 64; k++) { const a = k / 64 * Math.PI * 2, p = P(v3.add(O, v3.add(v3.scale(u, Math.cos(a) * r), v3.scale(w, Math.sin(a) * r)))); pts.push(p); }
      const h = mk('rotate', i, { pts }); ctx.strokeStyle = isHot(h) ? COL_HI : COL[i]; ctx.lineWidth = isHot(h) ? 3.5 : 2; ctx.globalAlpha = 0.9; ctx.beginPath(); let first = true;
      for (const p of pts) { if (!p) { first = true; continue; } if (first) { ctx.moveTo(p[0], p[1]); first = false; } else ctx.lineTo(p[0], p[1]); } ctx.stroke(); ctx.globalAlpha = 1;
    }
    // 平面ハンドル
    if (doMove) for (let i = 0; i < 3; i++) {
      const a = lay.axes[(i + 1) % 3], b = lay.axes[(i + 2) % 3], s0 = L * 0.28, s1 = L * 0.5;
      const corners = [[s0, s0], [s1, s0], [s1, s1], [s0, s1]].map(([x, y]) => P(v3.add(O, v3.add(v3.scale(a, x), v3.scale(b, y))))); if (corners.some(c => !c)) continue;
      const h = mk('plane', i, { quad: corners }); ctx.fillStyle = isHot(h) ? 'rgba(253,224,71,.55)' : COL[i] + '55'; ctx.strokeStyle = isHot(h) ? COL_HI : COL[i]; ctx.lineWidth = 1;
      ctx.beginPath(); corners.forEach((c, k) => (k ? ctx.lineTo(c[0], c[1]) : ctx.moveTo(c[0], c[1]))); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    // 軸
    for (let i = 0; i < 3; i++) {
      const a = lay.axes[i];
      if (doMove) {
        const tip = P(v3.add(O, v3.scale(a, L)));
        if (tip) {
          const h = mk('move', i, { a: po, b: tip }); const hot = isHot(h); ctx.strokeStyle = hot ? COL_HI : COL[i]; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = hot ? 4 : 2.5;
          ctx.beginPath(); ctx.moveTo(po[0], po[1]); ctx.lineTo(tip[0], tip[1]); ctx.stroke();
          const ang = Math.atan2(tip[1] - po[1], tip[0] - po[0]); ctx.beginPath(); ctx.moveTo(tip[0] + Math.cos(ang) * 12, tip[1] + Math.sin(ang) * 12); ctx.lineTo(tip[0] + Math.cos(ang + 2.6) * 8, tip[1] + Math.sin(ang + 2.6) * 8); ctx.lineTo(tip[0] + Math.cos(ang - 2.6) * 8, tip[1] + Math.sin(ang - 2.6) * 8); ctx.closePath(); ctx.fill();
          ctx.font = 'bold 11px sans-serif'; ctx.fillText(AX[i], tip[0] + Math.cos(ang) * 18 - 4, tip[1] + Math.sin(ang) * 18 + 4);
        }
      }
      if (doScale) {
        const k = mode === 'transform' ? 1.22 : 1, end = P(v3.add(O, v3.scale(a, L * k)));
        if (end) {
          const h = mk('scale', i, { a: po, b: end, c: end }), hot = isHot(h); ctx.strokeStyle = hot ? COL_HI : COL[i]; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = hot ? 3 : 2;
          if (mode === 'scale') { ctx.beginPath(); ctx.moveTo(po[0], po[1]); ctx.lineTo(end[0], end[1]); ctx.stroke(); }
          ctx.fillRect(end[0] - 5, end[1] - 5, 10, 10);
        }
      }
    }
    // 中央ハンドル
    const hc = mk(mode === 'scale' ? 'scale' : 'free', 'all', { c: po }); const hot = isHot(hc);
    ctx.fillStyle = hot ? COL_HI : 'rgba(255,255,255,.85)'; ctx.fillRect(po[0] - 6, po[1] - 6, 12, 12); ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(po[0] - 6, po[1] - 6, 12, 12);
    if (this.drag && this.drag.label) { ctx.font = '12px sans-serif'; ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.strokeText(this.drag.label, po[0] + 16, po[1] - 16); ctx.fillText(this.drag.label, po[0] + 16, po[1] - 16); }
  }

  /* ---------------- ヒット判定 ---------------- */
  hitTest(x, y) {
    if (!this.layout) return null; let best = null, bestD = 1e9;
    const t = this.touch, R = { c: t ? 25 : 8, s: t ? 25 : 10, m: t ? 20 : 7 }; // タッチ時だけ判定を広げる（描画は同じ）
    const consider = (h, d, prio) => { const s = d - prio; if (s < bestD) { bestD = s; best = h; } };
    for (const h of this.handles) {
      if (h.type === 'free' || (h.type === 'scale' && h.axis === 'all')) { if (Math.abs(x - h.c[0]) < R.c && Math.abs(y - h.c[1]) < R.c) consider(h, 0, 100); }
      else if (h.type === 'scale') { const d = Math.hypot(x - h.c[0], y - h.c[1]); if (d < R.s) consider(h, d, 30); }
      else if (h.type === 'move') { const d = distSeg(x, y, h.a, h.b); if (d < R.m) consider(h, d, 20); }
      else if (h.type === 'plane') { if (inQuad(x, y, h.quad)) consider(h, 0, 10); }
      else if (h.type === 'rotate') { let d = 1e9; for (let i = 0; i + 1 < h.pts.length; i++) if (h.pts[i] && h.pts[i + 1]) d = Math.min(d, distSeg(x, y, h.pts[i], h.pts[i + 1])); if (d < R.m) consider(h, d, 0); }
    }
    return best;
  }
  setHover(h) { const k = h ? h.type + h.axis : ''; const o = this.hover ? this.hover.type + this.hover.axis : ''; if (k !== o) { this.hover = h; this.vp.requestOverlay(); } }

  /* ---------------- ドラッグ ---------------- */
  begin(handle, cx, cy) {
    const lay = this.layout, st = this.studio, vp = this.vp; if (!lay) return false;
    const ray = vp.rayAt(cx, cy), O = lay.origin, cam = vp.engine.camera;
    const fwd = rotateVec(vp.cameraQuat(), [0, 0, -1]);
    const items = lay.ids.map(id => { const W = mDecompose(worldMatrix(st.scene, id)), e = st.scene.entities[id]; return { id, W, local: { position: e.position.slice(), rotation: e.rotation.slice(), scale: e.scale.slice() } }; });
    const d = { handle, lay, items, before: st.snapshotTransforms(lay.ids), O: O.slice(), label: '', fwd, cam, ray0: ray, sx: cx, sy: cy };
    if (handle.type === 'move') { const a = lay.axes[handle.axis]; d.axis = a; d.t0 = closestParamOnLine(O, a, ray.o, ray.d) || 0; }
    else if (handle.type === 'plane') { const n = lay.axes[handle.axis]; d.normal = n; const t = rayPlane(ray.o, ray.d, O, n); d.hit0 = t === null ? O : v3.add(ray.o, v3.scale(ray.d, t)); }
    else if (handle.type === 'free') { d.normal = fwd; const t = rayPlane(ray.o, ray.d, O, fwd); d.hit0 = t === null ? O : v3.add(ray.o, v3.scale(ray.d, t)); }
    else if (handle.type === 'rotate') {
      const a = lay.axes[handle.axis]; d.axis = a; d.u = lay.axes[(handle.axis + 1) % 3]; d.w = lay.axes[(handle.axis + 2) % 3]; const t = rayPlane(ray.o, ray.d, O, a); if (t === null) return false;
      const h0 = v3.sub(v3.add(ray.o, v3.scale(ray.d, t)), O); d.a0 = Math.atan2(v3.dot(h0, d.w), v3.dot(h0, d.u));
    } else if (handle.type === 'scale') {
      if (handle.axis === 'all') { const po = vp.project(O); d.s0 = Math.max(10, Math.hypot(cx - po[0], cy - po[1])); d.po = po; }
      else { const a = lay.axes[handle.axis]; d.axis = a; d.t0 = closestParamOnLine(O, a, ray.o, ray.d) || lay.L; if (Math.abs(d.t0) < lay.L * 0.1) d.t0 = lay.L; }
    }
    this.drag = d; vp.requestOverlay(); return true;
  }

  move(cx, cy, ctrl) {
    const d = this.drag; if (!d) return; const st = this.studio, vp = this.vp, sn = st.prefs.snap, snapOn = sn.enabled !== !!ctrl, ray = vp.rayAt(cx, cy), h = d.handle;
    const apply = (fn) => { const ids = []; for (const it of d.items) { fn(it); ids.push(it.id); } st.notify({ kind: 'entities', ids, aspects: ['transform'] }); };
    const setW = (it, p, q, s) => setWorldMatrix(st.scene, it.id, mCompose(p, q, s));
    if (h.type === 'move' || h.type === 'plane' || h.type === 'free') {
      let delta;
      if (h.type === 'move') { const t = closestParamOnLine(d.O, d.axis, ray.o, ray.d); if (t === null) return; let v = t - d.t0; if (snapOn) v = snap(v, sn.move); delta = v3.scale(d.axis, v); d.label = AX[h.axis] + ' ' + v.toFixed(3); }
      else {
        const t = rayPlane(ray.o, ray.d, d.O, d.normal); if (t === null) return; delta = v3.sub(v3.add(ray.o, v3.scale(ray.d, t)), d.hit0);
        if (snapOn) { if (h.type === 'plane') { const A = d.lay.axes; for (let k = 1; k <= 2; k++) { const ax = A[(h.axis + k) % 3], c = v3.dot(delta, ax); delta = v3.add(v3.sub(delta, v3.scale(ax, c)), v3.scale(ax, snap(c, sn.move))); } } else delta = delta.map(v => snap(v, sn.move)); }
        d.label = delta.map(v => v.toFixed(2)).join(', ');
      }
      apply(it => setW(it, v3.add(it.W.p, delta), it.W.q, it.W.s));
    } else if (h.type === 'rotate') {
      const t = rayPlane(ray.o, ray.d, d.O, d.axis); if (t === null) return; const hv = v3.sub(v3.add(ray.o, v3.scale(ray.d, t)), d.O); let ang = Math.atan2(v3.dot(hv, d.w), v3.dot(hv, d.u)) - d.a0;
      if (snapOn) ang = snap(ang / DEG, sn.rotate) * DEG; d.label = (ang / DEG).toFixed(1) + '°';
      const dq = quatAxisAngle(d.axis, ang); apply(it => { const off = v3.sub(it.W.p, d.O); setW(it, v3.add(d.O, rotateVec(dq, off)), quatMul(dq, it.W.q), it.W.s); });
    } else if (h.type === 'scale') {
      let f;
      if (h.axis === 'all') { f = Math.hypot(cx - d.po[0], cy - d.po[1]) / d.s0; } else { const t = closestParamOnLine(d.O, d.axis, ray.o, ray.d); if (t === null) return; f = t / d.t0; }
      f = Math.max(0.001, f); if (snapOn) f = Math.max(0.001, snap(f, sn.scale));
      d.label = '×' + f.toFixed(3);
      for (const it of d.items) {
        const e = st.scene.entities[it.id], s = it.local.scale.slice();
        if (h.axis === 'all') { e.scale = s.map(v => v * f); } else {
          // 選択軸に最も近いローカル軸を拡縮（ワールド軸と物体の向きが一致しない場合の近似）
          const q = it.W.q, la = [rotateVec(q, [1, 0, 0]), rotateVec(q, [0, 1, 0]), rotateVec(q, [0, 0, 1])]; let bi = 0, bd = -1; for (let k = 0; k < 3; k++) { const dd = Math.abs(v3.dot(la[k], d.axis)); if (dd > bd) { bd = dd; bi = k; } }
          s[bi] *= f; e.scale = s;
        }
      }
      st.notify({ kind: 'entities', ids: d.items.map(i => i.id), aspects: ['transform'] });
    }
    vp.requestOverlay();
  }

  end(cancel = false) {
    const d = this.drag; if (!d) return; this.drag = null;
    if (cancel) { const st = this.studio; for (const [id, b] of d.before) { const e = st.scene.entities[id]; if (e) { e.position = b.position.slice(); e.rotation = b.rotation.slice(); e.scale = b.scale.slice(); } } st.notify({ kind: 'entities', ids: Array.from(d.before.keys()), aspects: ['transform'] }); }
    else this.studio.commitTransforms(d.before, { move: '移動', plane: '移動', free: '移動', rotate: '回転', scale: '拡大縮小' }[d.handle.type] || '変形');
    this.vp.requestOverlay();
  }
}
export { quatToEuler };
