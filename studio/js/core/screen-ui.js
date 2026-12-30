/*
 * 画面UI: ゲーム画面に重ねる文字・ボタン・バー・パネル。
 *
 * - データは ScreenUI コンポーネント 1 件 = 画面UI 1 個。
 *   { kind, text, anchor, x, y, width, height, fontSize, color, background, opacity, value, enabled }
 *   kind は text / button / bar / panel。anchor は画面の 9 か所（左上〜右下）で、
 *   x / y はその基準点からのずらし（px）。width / height が 0 のときは中身に合わせる（バー・パネルは既定サイズ）。
 *   value はバーの割合（0〜1）。enabled=false のものは表示しない。
 * - ScreenUIOverlay は編集ビューポート（プレビュー＋クリック選択＋ドラッグ移動）と
 *   Play / 単体 HTML（ボタンが押せる）の両方で使う共有ランタイム。
 *   見た目は要素ごとの色で決まり、選択枠だけテーマ変数（--accent）に追従する。
 *   スタイルはこのファイルが要素へ直接書くので、単体 HTML 書き出しでも CSS ファイルなしで表示できる。
 * - 文字は textContent で入れる（HTML として解釈しない）。種類定義と整形は純粋関数なので Node でテストできる。
 */

const K = (id, name, icon, o) => ({ id, name, icon, ...o });

export const SCREEN_UI_KINDS = [
  K('text', '文字', 'ui-text', { text: 'テキスト', anchor: 'top-left', x: 16, y: 16, width: 0, height: 0, fontSize: 24, color: '#ffffff', background: '#000000', opacity: 1, value: 0.7 }),
  K('button', 'ボタン', 'ui-button', { text: 'ボタン', anchor: 'bottom-center', x: 0, y: -24, width: 180, height: 48, fontSize: 18, color: '#ffffff', background: '#2f7fe0', opacity: 1, value: 0.7 }),
  K('bar', 'バー', 'ui-bar', { text: '', anchor: 'top-left', x: 16, y: 16, width: 220, height: 18, fontSize: 14, color: '#4ade80', background: '#1a212d', opacity: 1, value: 0.7 }),
  K('panel', 'パネル', 'ui-panel', { text: '', anchor: 'center', x: 0, y: 0, width: 320, height: 200, fontSize: 16, color: '#ffffff', background: '#141a23', opacity: 0.85, value: 0.7 }),
];
export const SCREEN_UI_KIND_IDS = SCREEN_UI_KINDS.map(k => k.id);
export const screenUIKind = id => SCREEN_UI_KINDS.find(k => k.id === id) || null;

export const SCREEN_UI_ANCHORS = [
  ['top-left', '左上'], ['top-center', '上中央'], ['top-right', '右上'],
  ['center-left', '左中央'], ['center', '中央'], ['center-right', '右中央'],
  ['bottom-left', '左下'], ['bottom-center', '下中央'], ['bottom-right', '右下'],
];
const ANCHOR_IDS = SCREEN_UI_ANCHORS.map(a => a[0]);

const clampNum = (v, min, max, def) => (typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : def);
const hexColor = (v, def) => (/^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : def);

/** 1 件の画面UIを安全な形に整える。未知の種類は null。 */
export function sanitizeScreenUI(input) {
  if (!input || typeof input !== 'object') return null;
  const kind = screenUIKind(input.kind); if (!kind) return null;
  return {
    kind: kind.id,
    text: typeof input.text === 'string' ? input.text.slice(0, 500) : kind.text,
    anchor: ANCHOR_IDS.includes(input.anchor) ? input.anchor : kind.anchor,
    x: clampNum(input.x, -4000, 4000, kind.x),
    y: clampNum(input.y, -4000, 4000, kind.y),
    width: clampNum(input.width, 0, 4000, kind.width),
    height: clampNum(input.height, 0, 4000, kind.height),
    fontSize: clampNum(input.fontSize, 8, 200, kind.fontSize),
    color: hexColor(input.color, kind.color),
    background: hexColor(input.background, kind.background),
    opacity: clampNum(input.opacity, 0, 1, kind.opacity),
    value: clampNum(input.value, 0, 1, kind.value),
    bindValue: typeof input.bindValue === 'string' ? input.bindValue : '',
    bindMax: clampNum(input.bindMax, 0.0001, 1e9, 100),
    enabled: input.enabled !== false,
  };
}

/** ScreenUI コンポーネント全体を整える。不正なら null。 */
export function normalizeScreenUI(comp) { return sanitizeScreenUI(comp); }

export function defaultScreenUI(kindId = 'text') {
  const kind = screenUIKind(kindId) || SCREEN_UI_KINDS[0];
  return sanitizeScreenUI({ kind: kind.id });
}
export function defaultScreenUIComponent() { return defaultScreenUI('text'); }

/** アンカー → 画面内の基準位置（%）と要素自身の寄せ（%）。 */
export function anchorLayout(anchor) {
  const [row, col] = ANCHOR_IDS.includes(anchor) ? anchor.split('-').length === 1 ? ['center', 'center'] : anchor.split('-') : ['top', 'left'];
  const cx = col === 'left' ? 0 : col === 'right' ? 100 : 50;
  const cy = row === 'top' ? 0 : row === 'bottom' ? 100 : 50;
  return { left: cx, top: cy, shiftX: -cx, shiftY: -cy };
}

/**
 * シーンから表示する画面UIを描画順（階層の前順）で集める。
 * 本人か親が非表示、enabled=false のものは除く。
 */
export function collectScreenUI(scene) {
  const out = [];
  if (!scene || !scene.entities || !Array.isArray(scene.roots)) return out;
  const walk = (id, hidden) => {
    const e = scene.entities[id]; if (!e) return;
    const off = hidden || e.visible === false;
    const comp = e.components && e.components.ScreenUI;
    if (comp && !off) { const item = sanitizeScreenUI(comp); if (item && item.enabled) out.push({ id: e.id, name: e.name, item }); }
    for (const c of e.children || []) walk(c, off);
  };
  for (const r of scene.roots) walk(r, false);
  return out;
}

/* ------------------------------------------------------------------ オーバーレイ描画 */
const STYLE_ID = 'ms-screen-ui-style';
const OVERLAY_CSS = [
  '.ms-screen-ui{position:absolute;inset:0;overflow:hidden;pointer-events:none;font-family:system-ui,-apple-system,"Segoe UI","Hiragino Sans","Noto Sans JP",sans-serif}',
  '.ms-screen-ui>*{position:absolute;box-sizing:border-box;margin:0}',
  '.ms-screen-ui>button{cursor:pointer;border:0;font:inherit}',
  '.ms-screen-ui>button:hover{filter:brightness(1.12)}',
  '.ms-screen-ui>button:active{filter:brightness(.92)}',
  '.ms-screen-ui>.ms-ui-selected{outline:2px solid var(--accent,#4da3ff);outline-offset:2px}',
].join('\n');

function ensureStyle(doc) {
  if (!doc || !doc.head || doc.getElementById(STYLE_ID)) return;
  const s = doc.createElement('style'); s.id = STYLE_ID; s.textContent = OVERLAY_CSS; doc.head.appendChild(s);
}

/** 1 件分の要素を作る。edit=true は編集プレビュー（選択・ドラッグ可、ボタンは押せない）。 */
export function createScreenUIElement(entry, { edit = false, selected = false, onButton = null, onSelect = null, onMove = null } = {}, doc = typeof document !== 'undefined' ? document : null) {
  const { id, name, item } = entry;
  const el = doc.createElement(item.kind === 'button' ? 'button' : 'div');
  el.className = 'ms-ui-' + item.kind + (selected ? ' ms-ui-selected' : '');
  if (el.dataset) el.dataset.entityId = id;
  el.title = name || '';
  const a = anchorLayout(item.anchor);
  const st = el.style;
  st.left = a.left + '%'; st.top = a.top + '%';
  st.transform = 'translate(calc(' + a.shiftX + '% + ' + item.x + 'px), calc(' + a.shiftY + '% + ' + item.y + 'px))';
  if (item.width > 0) st.width = item.width + 'px';
  if (item.height > 0) st.height = item.height + 'px';
  st.opacity = String(item.opacity);
  st.color = item.color;
  st.fontSize = item.fontSize + 'px';
  st.lineHeight = '1.35';
  if (item.kind === 'text') {
    el.textContent = item.text;
    st.whiteSpace = 'pre-wrap'; st.wordBreak = 'break-word';
    st.textShadow = '0 1px 4px rgba(0,0,0,.55)';
    if (item.width > 0) st.width = item.width + 'px';
  } else if (item.kind === 'button') {
    el.type = 'button'; el.textContent = item.text;
    st.background = item.background; st.borderRadius = '10px'; st.padding = '10px 18px';
    st.display = 'flex'; st.alignItems = 'center'; st.justifyContent = 'center'; st.textAlign = 'center';
    st.boxShadow = '0 4px 16px rgba(0,0,0,.35)';
    if (!edit && onButton) el.addEventListener('click', ev => { ev.stopPropagation(); onButton(entry); });
  } else if (item.kind === 'bar') {
    st.background = item.background; st.borderRadius = '999px'; st.overflow = 'hidden';
    st.boxShadow = 'inset 0 0 0 1px rgba(255,255,255,.18)';
    const fill = doc.createElement('div');
    fill.className = 'ms-ui-bar-fill';
    fill.style.cssText = 'height:100%;border-radius:999px;background:' + item.color + ';width:' + Math.round(item.value * 1000) / 10 + '%';
    el.appendChild(fill);
    if (item.text) {
      const label = doc.createElement('div');
      label.className = 'ms-ui-bar-label'; label.textContent = item.text;
      label.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.6);pointer-events:none';
      el.appendChild(label);
    }
  } else { // panel
    st.background = item.background; st.borderRadius = '14px'; st.padding = '16px';
    st.boxShadow = '0 10px 32px rgba(0,0,0,.35), inset 0 0 0 1px rgba(255,255,255,.14)';
    if (item.text) { el.textContent = item.text; st.whiteSpace = 'pre-wrap'; st.wordBreak = 'break-word'; }
  }
  if (edit) {
    st.pointerEvents = 'auto'; st.cursor = 'move'; st.touchAction = 'none'; st.userSelect = 'none';
    el.addEventListener('pointerdown', ev => {
      if (ev.button !== undefined && ev.button !== 0) return;
      ev.stopPropagation(); ev.preventDefault();
      if (onSelect) onSelect(id, ev);
      if (!onMove) return;
      const sx = ev.clientX, sy = ev.clientY, ox = item.x, oy = item.y;
      let moved = false;
      try { el.setPointerCapture(ev.pointerId); } catch (_) { /* 既に解放済み */ }
      const mv = e2 => {
        const dx = e2.clientX - sx, dy = e2.clientY - sy;
        if (!moved && Math.hypot(dx, dy) > 3) moved = true;
        if (moved) { const nx = Math.round(ox + dx), ny = Math.round(oy + dy); el.style.transform = 'translate(calc(' + a.shiftX + '% + ' + nx + 'px), calc(' + a.shiftY + '% + ' + ny + 'px))'; onMove(id, nx, ny, false); }
      };
      const up = e2 => {
        el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
        if (moved) onMove(id, Math.round(ox + e2.clientX - sx), Math.round(oy + e2.clientY - sy), true);
      };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  } else if (item.kind === 'button') {
    st.pointerEvents = 'auto';
  }
  return el;
}

/**
 * 画面UIのオーバーレイ。container（position:relative 前提）の上に重ねる。
 * sync(scene, selectedIds) で作り直す。dispose() で外す。
 */
export class ScreenUIOverlay {
  constructor(container, opts = {}) {
    this.container = container; this.opts = opts;
    this.doc = opts.document || (container && container.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    ensureStyle(this.doc);
    this.root = this.doc.createElement('div');
    this.root.className = 'ms-screen-ui';
    if (opts.edit) this.root.style.zIndex = '5'; else this.root.style.zIndex = '3';
    container.appendChild(this.root);
    this.entries = [];
  }
  sync(scene, selectedIds = []) {
    const sel = new Set(selectedIds || []);
    this.entries = collectScreenUI(scene);
    this.root.replaceChildren(...this.entries.map(en => createScreenUIElement(en, { ...this.opts, selected: sel.has(en.id) }, this.doc)));
    this.root.style.display = this.entries.length ? '' : 'none';
    return this.entries;
  }
  dispose() { if (this.root) this.root.remove(); this.root = null; this.entries = []; }
}
