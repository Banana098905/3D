/* ビューポートのタッチ操作。マウス／ペンの経路は viewport.js のまま。
 * 1本指: 8px 未満で離す=選択、8px 以上=orbit（ギズモ上はギズモ、地形ツール中はブラシ）。長押し=メニュー。
 * 2本指: 中点の移動=pan、距離の変化=zoom。 */
const SLOP = 8, HOLD = 500;

export function touchPointer(vp, e, type) {
  if (vp.walkPreview) return; // 歩行中はジョイスティックUI（walk-touch）が受ける
  const map = vp._touches || (vp._touches = new Map()), st = vp.studio, c = vp.controls;
  const clear = () => { clearTimeout(vp._hold); vp._hold = 0; };
  const redraw = () => { c.update(); vp.requestOverlay(); };
  const pair = () => { const [a, b] = [...map.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; };
  const abort = () => {
    clear(); const d = vp._drag; vp._drag = null; if (!d) return;
    if (d.kind === 'gizmo') vp.gizmo.end(true); else if (d.kind === 'brush') vp._endBrush(d);
    else if (d.kind === 'plugin') { const t = st.plugins && st.plugins.activeTool; if (t && t.onPointerUp) t.onPointerUp(e, vp); }
    vp.requestOverlay();
  };

  if (type === 'down') {
    if (vp.paused) return;
    if (e.isPrimary) { abort(); map.clear(); vp._touchDead = false; vp._pinch = null; } // 取りこぼした指が残っていても次の操作で復帰
    map.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { vp.host.setPointerCapture(e.pointerId); } catch (_) { /* 解放済み */ }
    if (map.size >= 2) { abort(); vp._pinch = map.size === 2 && !vp._touchDead ? pair() : null; return; }
    if (vp.cameraView) return;
    const r = vp.host.getBoundingClientRect(); vp._rect = r;
    const base = { sx: e.clientX, sy: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false, shift: false, ctrl: false, id: e.pointerId };
    if (st.tool === 'terrain') { vp._drag = { ...base, kind: 'brush-wait' }; return; } // ピンチで誤って彫らないよう、動くか離すまで待つ
    const hold = () => {
      vp._hold = setTimeout(() => {
        const d = vp._drag; if (!d || d.moved || (d.kind !== 'tap' && d.kind !== 'gizmo')) return;
        if (d.kind === 'gizmo') { vp.gizmo.end(true); vp.gizmo.setHover(null); }
        vp._drag = null; vp._touchDead = true; const pick = vp.pickAt(d.sx, d.sy);
        if (pick && !st.selection.includes(pick.id)) st.select([pick.id]);
        st.emit('viewportContext', { x: d.sx, y: d.sy, entityId: pick ? pick.id : null });
      }, HOLD);
    };
    vp.gizmo.touch = true; const hit = vp.gizmo.hitTest(e.clientX - r.left, e.clientY - r.top);
    if (hit) { vp.gizmo.setHover(hit); if (vp.gizmo.begin(hit, e.clientX, e.clientY)) { vp._drag = { ...base, kind: 'gizmo' }; hold(); return; } }
    const tool = st.plugins && st.plugins.activeTool; if (tool && tool.onPointerDown && tool.onPointerDown(e, vp)) { vp._drag = { ...base, kind: 'plugin' }; return; }
    vp._drag = { ...base, kind: 'tap', pick: vp.pickAt(e.clientX, e.clientY) }; hold();
    return;
  }

  const p = map.get(e.pointerId); if (!p) return;
  if (type === 'move') {
    p.x = e.clientX; p.y = e.clientY;
    if (vp._pinch && map.size === 2) {
      const n = pair(), o = vp._pinch; vp._pinch = n; if (vp.cameraView) return;
      c.pan(n.x - o.x, n.y - o.y); if (n.d > 0 && o.d > 0) c.zoom(Math.max(0.5, Math.min(2, o.d / n.d))); redraw(); return;
    }
    const d = vp._drag; if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.lastX, dy = e.clientY - d.lastY; d.lastX = e.clientX; d.lastY = e.clientY;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) >= SLOP) {
      d.moved = true; clear();
      if (d.kind === 'tap') d.kind = 'orbit';
      else if (d.kind === 'brush-wait') { vp._drag = null; const { kind, ...base } = d; vp._startBrush(e, base); return; }
    }
    if (d.kind === 'orbit' && d.moved) { c.rotate(dx, dy); redraw(); }
    else if (d.kind === 'gizmo') vp.gizmo.move(e.clientX, e.clientY, false);
    else if (d.kind === 'brush') vp._brushMove(e);
    else if (d.kind === 'plugin') { const t = st.plugins && st.plugins.activeTool; if (t && t.onPointerMove) t.onPointerMove(e, vp); }
    return;
  }

  // up / cancel
  map.delete(e.pointerId); const cancel = type === 'cancel';
  if (vp._pinch || vp._touchDead) { vp._pinch = null; vp._touchDead = map.size > 0; return; } // 残った指は次の接地まで無効
  clear(); const d = vp._drag; if (!d || d.id !== e.pointerId) return; vp._drag = null;
  if (d.kind === 'gizmo') { vp.gizmo.end(cancel); vp.gizmo.setHover(null); }
  else if (d.kind === 'brush') vp._endBrush(d);
  else if (d.kind === 'brush-wait' && !cancel) { const { kind, ...base } = d; vp._startBrush(e, base); const b = vp._drag; vp._drag = null; if (b) vp._endBrush(b); }
  else if (d.kind === 'plugin') { const t = st.plugins && st.plugins.activeTool; if (t && t.onPointerUp) t.onPointerUp(e, vp); }
  else if (d.kind === 'tap' && !cancel) st.select(d.pick ? [d.pick.id] : []);
  vp.requestOverlay();
}
