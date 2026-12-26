/* タッチの代替操作: 長押し=右クリックメニュー。ビューポートは viewport-touch.js が扱う。 */
export const isSmall = () => window.matchMedia('(max-width:760px)').matches;

export function installTouch() {
  let timer = 0, start = null, fired = false, touching = false, dragEl = null;
  const stop = () => { clearTimeout(timer); timer = 0; };
  const end = () => { stop(); start = null; if (dragEl) { dragEl.draggable = true; dragEl = null; } setTimeout(() => { fired = false; touching = false; }, 400); };
  addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') { touching = false; fired = false; return; }
    touching = true; fired = false; stop();
    if (!e.isPrimary || e.target.closest('.vp-host, input, textarea, select, .menu')) return;
    // 長押しがブラウザ標準のドラッグに奪われないようにする
    dragEl = e.target.closest('[draggable="true"]'); if (dragEl) dragEl.draggable = false;
    const t = e.target; start = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => { fired = true; t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y })); }, 500);
  }, true);
  addEventListener('pointermove', e => { if (timer && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) stop(); }, true);
  addEventListener('pointerup', end, true); addEventListener('pointercancel', end, true);
  // ブラウザ自身が出す長押し contextmenu は二重になるので止める
  addEventListener('contextmenu', e => { if (touching && e.isTrusted) { e.preventDefault(); e.stopPropagation(); } }, true);
  addEventListener('click', e => { if (fired && !e.target.closest('.menu')) { fired = false; e.preventDefault(); e.stopPropagation(); } }, true);
}
