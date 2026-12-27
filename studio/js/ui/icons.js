/*
 * アイコン: 細い線の SVG アイコン集（絵文字は使わない）。
 * 24x24 グリッド、stroke=currentColor なのでテーマの文字色にそのまま追従する。
 * 使い方: icon('play') -> <span class="ico"><svg…></span>（h() の子にそのまま渡せる）
 *         iconLabel(buttonEl, 'save', ' 保存') -> ボタンの中身をアイコン+文字に差し替える
 * 新しいアイコンは PATHS に名前と中身（path/circle/rect 等）を足すだけ。
 */
const PATHS = {
  // パネル / 全般
  hierarchy: '<path d="M4 4h4v4H4zM14 4h6M14 8h6M6 8v8h4v4H6zM14 16h6M14 20h6"/>',
  scene: '<rect x="3" y="7" width="13" height="11" rx="2"/><path d="m16 11 5-3v9l-5-3"/>',
  game: '<path d="M7 8h10a5 5 0 0 1 5 5v1a3.5 3.5 0 0 1-6.2 2.2L14.5 15h-5l-1.3 1.2A3.5 3.5 0 0 1 2 14v-1a5 5 0 0 1 5-5Z"/><path d="M7.5 11v4M5.5 13h4"/><circle cx="16" cy="11.5" r=".6" fill="currentColor"/><circle cx="18.2" cy="13.8" r=".6" fill="currentColor"/>',
  script: '<path d="m8 7-4 5 4 5M16 7l4 5-4 5M13.5 4l-3 16"/>',
  inspector: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
  terrain: '<path d="m3 19 6-11 4 6 3-4 5 9Z"/><path d="M9 8l1.6 2.4L12.5 9"/>',
  mountain: '<path d="m3 19 6-11 4 6 3-4 5 9Z"/><path d="M9 8l1.6 2.4L12.5 9"/>',
  environment: '<circle cx="8" cy="8" r="3.2"/><path d="M8 2v1.6M2.5 8H4M4.2 4.2l1.1 1.1M11.8 4.2l-1.1 1.1"/><path d="M10 20h8.5a3.5 3.5 0 0 0 .6-6.95A5 5 0 0 0 9.4 14 3.2 3.2 0 0 0 10 20Z"/>',
  physics: '<circle cx="12" cy="12" r="1.6"/><ellipse cx="12" cy="12" rx="9" ry="3.8"/><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(120 12 12)"/>',
  assets: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h9A1.5 1.5 0 0 1 21 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5Z"/>',
  console: '<rect x="3" y="4.5" width="18" height="13" rx="2"/><path d="m7 9 3 2.5L7 14M12.5 14.5H17M9 21h6M12 17.5V21"/>',
  // ツール
  select: '<path d="m6 3.5 13 8.5-7.2 1.2L8.5 20Z"/>',
  move: '<path d="M12 3v18M3 12h18M12 3 9.5 5.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-2.34-5.66M20 3.5V8h-4.5"/>',
  scale: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5M4 4l5.5 5.5M20 4l-5.5 5.5M4 20l5.5-5.5M20 20l-5.5-5.5"/>',
  transform: '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9Z"/><path d="M12 12 20 7.5M12 12v9M12 12 4 7.5"/>',
  brush: '<path d="m14.5 4.5 5 5L11 18H6v-5Z"/><path d="m12.5 6.5 5 5M6 18c-1.5.5-2.5 1.5-3 3 1.5-.5 2.5-1.5 3-3Z"/>',
  wrench: '<path d="M14.7 6.3a4.2 4.2 0 0 1 5.6-4L17.6 5l2.4 2.4 2.7-2.7a4.2 4.2 0 0 1-5.5 5.1L8 19.1a2 2 0 0 1-2.8-2.8Z"/>',
  // 再生 / 編集
  play: '<path d="M7 4.5v15l13-7.5Z"/>',
  pause: '<path d="M7.5 4.5v15M16.5 4.5v15"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  undo: '<path d="M8.5 5.5 4.5 9.5l4 4M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3"/>',
  redo: '<path d="m15.5 5.5 4 4-4 4M19.5 9.5H10a5.5 5.5 0 0 0 0 11h3"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M4 4l16 16M9.9 5.9A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17.4 17.4 0 0 1-3.4 3.9M6.1 7.4A16.9 16.9 0 0 0 2.5 12S6 18.5 12 18.5c1.2 0 2.3-.3 3.3-.7"/>',
  save: '<path d="M5 3.5h11L20.5 8v12.5h-16Z"/><path d="M8 3.5v5h8v-5M8 20.5v-7h8v7"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5s1.2-6.2 3.6-8.5Z"/>',
  compass: '<circle cx="12" cy="12" r="8.5"/><path d="m15.5 8.5-1.8 5.2-5.2 1.8 1.8-5.2Z"/>',
  magnet: '<path d="M6 3.5v8a6 6 0 0 0 12 0v-8"/><path d="M6 3.5h4.5V8H6zM13.5 3.5H18V8h-4.5z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  pencil: '<path d="M16.8 4.2a2.1 2.1 0 0 1 3 3L8.5 18.5 4 20l1.5-4.5Z"/><path d="m14.5 6.5 3 3"/>',
  trash: '<path d="M4 6.5h16M9.5 6V4h5v2M6.5 6.5l1 13.5h9l1-13.5M10 10.5v6M14 10.5v6"/>',
  download: '<path d="M12 4v11M7.5 11 12 15.5 16.5 11M4.5 20h15"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.2" r="1.3"/>',
  unlock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 7.8-1.2"/><circle cx="12" cy="15.2" r="1.3"/>',
  'chevron-down': '<path d="m6 9.5 6 6 6-6"/>',
  'chevron-right': '<path d="m9.5 6 6 6-6 6"/>',
  'arrow-up': '<path d="M12 19V5M6 11l6-6 6 6"/>',
  'arrow-down': '<path d="M12 5v14M6 13l6 6 6-6"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><circle cx="12" cy="8" r=".7" fill="currentColor"/>',
  guide: '<path d="M12 6.5C10 4.8 7 4.2 4 4.8v13.7c3-.6 6 0 8 1.7 2-1.7 5-2.3 8-1.7V4.8c-3-.6-6 0-8 1.7Z"/><path d="M12 6.5v13.7"/>',
  warn: '<path d="M12 4 21.5 20h-19Z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.2" r=".7" fill="currentColor"/>',
  error: '<circle cx="12" cy="12" r="8.5"/><path d="m9 9 6 6M15 9l-6 6"/>',
  // アセット / 作成
  folder: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h9A1.5 1.5 0 0 1 21 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5Z"/>',
  'folder-open': '<path d="M3 18.5v-11A1.5 1.5 0 0 1 4.5 6h4l2 2.5H19a1.5 1.5 0 0 1 1.5 1.5v.5"/><path d="m5.2 10-2 8.5h16.3l2-8.5Z"/>',
  file: '<path d="M6 3.5h8L19 8.5v12H6Z"/><path d="M14 3.5v5h5"/>',
  box: '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9Z"/><path d="M12 12 20 7.5M12 12v9M12 12 4 7.5"/>',
  cube: '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9Z"/><path d="M12 12 20 7.5M12 12v9M12 12 4 7.5"/>',
  sphere: '<circle cx="12" cy="12" r="8.5"/><ellipse cx="12" cy="12" rx="8.5" ry="3.4"/><path d="M12 3.5c2.2 2.4 3.3 5.3 3.3 8.5s-1.1 6.1-3.3 8.5c-2.2-2.4-3.3-5.3-3.3-8.5s1.1-6.1 3.3-8.5Z"/>',
  plane: '<path d="m4 15 3.5-7h13L17 15Z"/><path d="M4 15h13l3.5-7"/>',
  cylinder: '<ellipse cx="12" cy="5.5" rx="7" ry="2.8"/><path d="M5 5.5v13c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-13M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8"/>',
  cone: '<path d="M12 3.5 19.5 19h-15Z"/><path d="M4.5 19c2.2 1.4 12.8 1.4 15 0"/>',
  capsule: '<rect x="4" y="8.5" width="16" height="7" rx="3.5" transform="rotate(-35 12 12)"/><path d="m9.5 9.5 5 5"/>',
  torus: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.6"/>',
  empty: '<rect x="4.5" y="4.5" width="15" height="15" rx="2" stroke-dasharray="3.5 3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5 5l1.7 1.7M17.3 17.3 19 19M19 5l-1.7 1.7M6.7 17.3 5 19"/>',
  bulb: '<path d="M9.5 18.5h5M10.5 21h3M12 3a6 6 0 0 1 3.6 10.8c-.7.6-1.1 1.2-1.1 2.2h-5c0-1-.4-1.6-1.1-2.2A6 6 0 0 1 12 3Z"/>',
  camera: '<path d="M4 8h3l2-2.5h6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.5" r="3.5"/>',
  audio: '<path d="M4 10v4h3.5L12 18.5v-13L7.5 10Z"/><path d="M15.5 9.5a4 4 0 0 1 0 5M18 7a7.5 7.5 0 0 1 0 10"/>',
  sparkles: '<path d="M11 4l1.4 4.6L17 10l-4.6 1.4L11 16l-1.4-4.6L5 10l4.6-1.4Z"/><path d="M18.5 15.5l.8 2.7 2.7.8-2.7.8-.8 2.7-.8-2.7-2.7-.8 2.7-.8Z"/>',
  tree: '<path d="M12 3 17 10h-3l4 6H6l4-6H7Z"/><path d="M12 16v5"/>',
  sprout: '<path d="M12 21v-8"/><path d="M12 13c0-3.5-2.5-5.5-7-5.5 0 4.5 2 7 7 5.5ZM12 11c0-3.5 2.5-5.5 7-5.5 0 4.5-2 7-7 5.5Z"/>',
  palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2-1 1.6-2-.3-.9.4-1.8 1.4-1.8H17a4 4 0 0 0 4-4c0-5.1-4-9.2-9-9.2Z"/><circle cx="7.5" cy="10" r=".8" fill="currentColor"/><circle cx="11" cy="7" r=".8" fill="currentColor"/><circle cx="15.5" cy="8.5" r=".8" fill="currentColor"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  image: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m5 18 5-5 3 3 2.5-2.5L20 18"/>',
  puzzle: '<path d="M10 4.5a2.2 2.2 0 1 1 4 0V7h6.5v6.5H18a2.2 2.2 0 1 0 0 4h2.5V20H14v-2.5a2.2 2.2 0 1 0-4 0V20H3.5v-6.5H6a2.2 2.2 0 1 0 0-4H3.5V7H10Z"/>',
  bubbles: '<circle cx="8" cy="14" r="4.5"/><circle cx="16.5" cy="9" r="3.2"/><circle cx="17.5" cy="16.5" r="2.2"/><path d="M6.5 12.2a2.6 2.6 0 0 1 1.6-1.5"/>',
  droplet: '<path d="M12 3.5c2.8 3.6 5.5 7.2 5.5 10.3a5.5 5.5 0 0 1-11 0C6.5 10.7 9.2 7.1 12 3.5Z"/><path d="M9.5 14a2.6 2.6 0 0 0 1.8 3"/>',
  glow: '<circle cx="12" cy="12" r="3"/><path d="M12 4.5v2M12 17.5v2M4.5 12h2M17.5 12h2M6.7 6.7l1.4 1.4M15.9 15.9l1.4 1.4M17.3 6.7l-1.4 1.4M8.1 15.9l-1.4 1.4"/>',
  film: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M8 5v14M16 5v14M3.5 9.5H8M3.5 14.5H8M16 9.5h4.5M16 14.5h4.5"/>',
  // アニメーション
  animation: '<path d="M3 12c2.5-5 5-5 7.5 0s5 5 7.5 0 2.2-3.4 3-4.5"/><circle cx="5.5" cy="8.6" r="1.4"/>',
  'anim-float': '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v3M9.8 3.8 12 1.6l2.2 2.2M12 18.5v3M9.8 20.2 12 22.4l2.2-2.2"/>',
  'anim-sway': '<path d="M12 3v3"/><path d="M12 6 6.5 16"/><circle cx="6" cy="17.5" r="2.6"/><path d="M15.5 13.5a7 7 0 0 1 2 4.5M18.8 12.6a10 10 0 0 1 2.4 6.2"/>',
  'anim-breathe': '<circle cx="12" cy="12" r="3.6"/><path d="M12 3v2.6M9.9 4.2 12 2l2.1 2.2M12 18.4V21M9.9 19.8 12 22l2.1-2.2M3 12h2.6M4.2 9.9 2 12l2.2 2.1M18.4 12H21M19.8 9.9 22 12l-2.2 2.1"/>',
  'anim-patrol': '<circle cx="12" cy="12" r="3.6"/><path d="M5.5 12H2.8M4.6 9.9 2.4 12l2.2 2.1M18.5 12h2.7M19.4 9.9 21.6 12l-2.2 2.1"/>',
  'anim-bounce': '<circle cx="12" cy="7" r="3.2"/><path d="M4 20.5h16M7.5 16.5a6.5 6.5 0 0 0 9 0"/>',
  // 画面UI
  'screen-ui': '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M3 9h18M6.5 6.8h.01M9.5 6.8h.01M7 13h6M7 16.5h10"/>',
  'ui-text': '<path d="M5 6.5V4.5h14v2M12 4.5v15M9 19.5h6"/>',
  'ui-button': '<rect x="3.5" y="8" width="17" height="8" rx="4"/><path d="M8.5 12h7"/>',
  'ui-bar': '<rect x="3" y="9.5" width="18" height="5" rx="2.5"/><path d="M3 12h11"/>',
  // ゲームのルール
  rule: '<path d="M5 4v16M5 5h11l-2.5 3.5L16 12H5"/>',
  'rule-touch': '<circle cx="8" cy="12" r="4"/><circle cx="17" cy="12" r="4"/><path d="M12 8.5v7"/>',
  'rule-timer': '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 2M9.5 2.5h5M12 2.5v3"/>',
  'rule-score': '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9Z"/>',
  'rule-door': '<path d="M6 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v17M3.5 21h17"/><circle cx="13.5" cy="12" r=".9" fill="currentColor"/>',
  // 置ける地形の筆
  'terrain-raise': '<path d="M3 19h18"/><path d="M6 19c2-6 4-9 6-9s4 3 6 9"/><path d="M12 6.5v-3M10.2 5.2 12 3.4l1.8 1.8"/>',
  'terrain-lower': '<path d="M3 8h18"/><path d="M6 8c2 6 4 9 6 9s4-3 6-9"/><path d="M12 20.5v-3M10.2 19.2l1.8 1.8 1.8-1.8"/>',
  'terrain-flatten': '<path d="M3 15h18"/><path d="M6 15c1.5-3 3.5-4 6-4s4.5 1 6 4"/><path d="M12 7.5v-3M10.2 6.2 12 4.4l1.8 1.8"/>',
  'terrain-smooth': '<path d="M3 16c3-5 6-5 9 0s6 5 9 0"/><path d="M3 20.5h18"/>',
  // 昼と夜・天気
  'weather-morning': '<path d="M4 18h16"/><path d="M7 18a5 5 0 0 1 10 0"/><path d="M12 8V4.5M9.8 6.2 12 4l2.2 2.2M4.5 12.5l-1.8-1M19.5 12.5l1.8-1"/>',
  'weather-evening': '<path d="M4 18h16"/><path d="M7 18a5 5 0 0 1 10 0"/><path d="M12 4.5V8M9.8 5.8 12 8l2.2-2.2M4.5 12.5l-1.8-1M19.5 12.5l1.8-1"/>',
  'weather-night': '<path d="M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10Z"/><path d="M17.5 4.5l.6 1.7 1.7.6-1.7.6-.6 1.7-.6-1.7-1.7-.6 1.7-.6Z"/>',
  'weather-cloudy': '<path d="M7 18.5h10.5a4 4 0 0 0 .7-7.9A5.5 5.5 0 0 0 7.4 9 4.2 4.2 0 0 0 7 18.5Z"/>',
  'weather-rain': '<path d="M7 14.5h10.5a4 4 0 0 0 .7-7.9A5.5 5.5 0 0 0 7.4 5 4.2 4.2 0 0 0 7 14.5Z"/><path d="m8.5 17.5-1 2.5M12.5 17.5l-1 2.5M16.5 17.5l-1 2.5"/>',
  'weather-snow': '<path d="M7 13.5h10.5a4 4 0 0 0 .7-7.9A5.5 5.5 0 0 0 7.4 4 4.2 4.2 0 0 0 7 13.5Z"/><path d="M8.5 16.5h.01M12.5 18.5h.01M16.5 16.5h.01M10.5 20.5h.01M14.5 20.5h.01"/>',
  'weather-fog': '<path d="M5 8.5h14M7.5 12.5h12M4 16.5h13M8 20h9"/>',
  'ui-panel': '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 9.5h16M7.5 13h9M7.5 16h6"/>',
};

export const hasIcon = name => Object.prototype.hasOwnProperty.call(PATHS, name);

/** 名前から SVG アイコン要素を作る。未知の名前は box に落とす（プラグインが絵文字を渡しても出さない）。 */
export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.className = 'ico' + (cls ? ' ' + cls : '');
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" focusable="false">' + (PATHS[name] || PATHS.box) + '</svg>';
  return span;
}

/** ボタン等の中身を「アイコン + 文字」に差し替える（textContent の置き換え用）。 */
export function iconLabel(el, name, text = '') {
  el.replaceChildren(icon(name), document.createTextNode(text));
  return el;
}
