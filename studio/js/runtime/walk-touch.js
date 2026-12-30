/*
 * 歩行モードのスマホ操作 UI（左ジョイスティック・右半分ドラッグで視点・ジャンプボタン）。
 * PlaySession（単体プレイヤー含む）と編集画面の歩行プレビューで共用する。
 * attachWalkTouch(container, onInput) → { el, dispose, state }
 *   onInput(state) は変化のたびに呼ばれる。state = { moveX, moveY(上=-1), run, jump, lookDX, lookDY }
 *   lookDX/DY は消費型（読んだら 0 に戻す想定で、ここでも送信後に 0 にする）。
 */
export function attachWalkTouch(container, onInput) {
  const state = { moveX: 0, moveY: 0, run: false, jump: false, lookDX: 0, lookDY: 0 };
  const emit = () => { try { onInput && onInput(state); } catch (_) { /* 無視 */ } state.lookDX = 0; state.lookDY = 0; };
  const root = document.createElement('div');
  root.className = 'walk-touch';
  root.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:30;touch-action:none;-webkit-user-select:none;user-select:none';
  const base = document.createElement('div');
  base.style.cssText = 'position:absolute;left:18px;bottom:22px;width:118px;height:118px;border-radius:50%;background:rgba(10,16,26,.38);border:2px solid rgba(255,255,255,.45);pointer-events:auto;touch-action:none';
  const knob = document.createElement('div');
  knob.style.cssText = 'position:absolute;left:50%;top:50%;width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;background:rgba(255,255,255,.75);pointer-events:none';
  base.appendChild(knob);
  const jumpBtn = document.createElement('button');
  jumpBtn.type = 'button'; jumpBtn.textContent = 'ジャンプ';
  jumpBtn.style.cssText = 'position:absolute;right:20px;bottom:34px;width:84px;height:84px;border-radius:50%;border:2px solid rgba(255,255,255,.5);background:rgba(10,16,26,.45);color:#fff;font-size:14px;pointer-events:auto;touch-action:none';
  const look = document.createElement('div');
  look.style.cssText = 'position:absolute;right:0;top:0;width:55%;height:70%;pointer-events:auto;touch-action:none';
  const hint = document.createElement('div');
  hint.textContent = '左: 移動 / 右: ドラッグで視点';
  hint.style.cssText = 'position:absolute;left:50%;bottom:8px;transform:translateX(-50%);color:rgba(255,255,255,.85);font-size:12px;background:rgba(0,0,0,.35);padding:2px 8px;border-radius:8px;pointer-events:none;white-space:nowrap';
  root.append(look, base, jumpBtn, hint);
  container.appendChild(root);

  const cleanups = [];
  const on = (el, type, fn) => { el.addEventListener(type, fn, { passive: false }); cleanups.push(() => el.removeEventListener(type, fn)); };
  let joyId = null, lookId = null, lookLast = null;
  const setKnob = (dx, dy) => { knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)'; };
  on(base, 'pointerdown', e => { e.preventDefault(); joyId = e.pointerId; try { base.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ } moveJoy(e); });
  on(base, 'pointermove', e => { if (e.pointerId === joyId) { e.preventDefault(); moveJoy(e); } });
  const endJoy = e => { if (e.pointerId !== joyId) return; joyId = null; state.moveX = 0; state.moveY = 0; state.run = false; setKnob(0, 0); emit(); };
  on(base, 'pointerup', endJoy); on(base, 'pointercancel', endJoy);
  function moveJoy(e) {
    const r = base.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = (e.clientX - cx) / (r.width / 2), dy = (e.clientY - cy) / (r.height / 2);
    const mag = Math.hypot(dx, dy);
    if (mag > 1) { dx /= mag; dy /= mag; }
    state.moveX = dx; state.moveY = dy; state.run = mag > 0.92; // 倒し切ると走る
    setKnob(dx * 34, dy * 34); emit();
  }
  on(look, 'pointerdown', e => { e.preventDefault(); lookId = e.pointerId; lookLast = { x: e.clientX, y: e.clientY }; try { look.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ } });
  on(look, 'pointermove', e => {
    if (e.pointerId !== lookId || !lookLast) return; e.preventDefault();
    state.lookDX += (e.clientX - lookLast.x) * 2.2; state.lookDY += (e.clientY - lookLast.y) * 2.2;
    lookLast = { x: e.clientX, y: e.clientY }; emit();
  });
  const endLook = e => { if (e.pointerId === lookId) { lookId = null; lookLast = null; } };
  on(look, 'pointerup', endLook); on(look, 'pointercancel', endLook);
  on(jumpBtn, 'pointerdown', e => { e.preventDefault(); state.jump = true; emit(); });
  const endJump = () => { state.jump = false; emit(); };
  on(jumpBtn, 'pointerup', endJump); on(jumpBtn, 'pointercancel', endJump); on(jumpBtn, 'pointerleave', endJump);
  return { el: root, state, dispose() { for (const f of cleanups) f(); root.remove(); } };
}

/** タッチ端末らしいか（歩行UIを出す判断用）。 */
export function isTouchDevice() {
  return typeof window !== 'undefined' && (('ontouchstart' in window) || (navigator && navigator.maxTouchPoints > 0));
}
