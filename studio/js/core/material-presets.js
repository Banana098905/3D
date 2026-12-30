/*
 * 色と素材のプリセット。
 *
 * - 組み込みプリセットは選ぶだけで Material の色・質感（光沢 / PBR / 透明度 /
 *   発光 / ブレンド等）をまとめて変える。テクスチャ（map / normalMap）は
 *   プリセットで上書きせず、今の割り当てを保つ。
 * - 自作プリセットは専用の localStorage キーにだけ保存する。プロジェクト・
 *   prefs・ZIP / HTML / シーンコードの書き出しには含めない（保存先を分ける）。
 * - DOM にもエンジンにも依存しない純粋なデータ＋関数（Node でテスト可能）。
 */
import { clone } from './util.js?v=2026-12-30-bootfix3';

export const PRESET_STORAGE_KEY = 'massive-studio-material-presets';

/** プリセットが触る Material props のキー（map / normalMap は触らない）。 */
export const PRESET_KEYS = ['color', 'emissive', 'emissiveIntensity', 'opacity', 'unlit', 'specular', 'shininess', 'doubleSided', 'alphaTest', 'blending', 'vertexColors', 'pbr', 'metallic', 'roughness', 'normalScale'];

const P = (id, name, props) => ({ id, name, builtin: true, props });

/** 組み込みプリセット（25種）。props は PRESET_KEYS の範囲で定義する。あくまで初期値で、適用後は数値を自由に変えられる。 */
export const BUILTIN_PRESETS = [
  P('frutiger-aero', 'Frutiger Aero', { color: '#7fd4e8', emissive: '#0a2e3a', opacity: 0.92, specular: 0.85, shininess: 96, pbr: true, metallic: 0.05, roughness: 0.18 }),
  P('water', '水', { color: '#2e9bc6', emissive: '#04222e', opacity: 0.62, specular: 0.95, shininess: 160, doubleSided: true, pbr: true, metallic: 0, roughness: 0.08 }),
  P('glass', 'ガラス', { color: '#dff3f7', emissive: '#000000', opacity: 0.28, specular: 1, shininess: 220, doubleSided: true, pbr: true, metallic: 0, roughness: 0.05 }),
  P('bubble', '泡', { color: '#cfeef7', emissive: '#1a3a44', opacity: 0.35, specular: 1, shininess: 256, doubleSided: true, blending: 'additive', pbr: false, metallic: 0, roughness: 0.1 }),
  P('white-armor', '白い装甲', { color: '#f2f4f6', emissive: '#000000', opacity: 1, specular: 0.55, shininess: 64, pbr: true, metallic: 0.08, roughness: 0.32 }),
  P('black-joint', '黒い関節', { color: '#22262c', emissive: '#000000', opacity: 1, specular: 0.35, shininess: 40, pbr: true, metallic: 0.25, roughness: 0.55 }),
  P('green-leaf', '緑の葉', { color: '#4da653', emissive: '#0a240d', opacity: 1, specular: 0.25, shininess: 24, doubleSided: true, pbr: true, metallic: 0, roughness: 0.7 }),
  P('sunset-glow', '夕日の光', { color: '#ff9a4d', emissive: '#a63d00', opacity: 1, specular: 0.4, shininess: 48, pbr: false, metallic: 0, roughness: 0.45 }),
  P('sticky-note', '付箋の黄色', { color: '#fde473', emissive: '#2a2100', opacity: 1, specular: 0.05, shininess: 8, doubleSided: true, pbr: false, metallic: 0, roughness: 0.9 }),
  P('chrome', 'クローム', { color: '#e8edf2', emissive: '#000000', opacity: 1, specular: 1, shininess: 256, pbr: true, metallic: 1, roughness: 0.12 }),
  P('matte-plastic', 'マットなプラスチック', { color: '#d95f4b', emissive: '#000000', opacity: 1, specular: 0.12, shininess: 16, pbr: true, metallic: 0, roughness: 0.85 }),
  P('wood', '木', { color: '#9a6b43', emissive: '#000000', opacity: 1, specular: 0.08, shininess: 12, pbr: true, metallic: 0, roughness: 0.92 }),
  P('stone', '石', { color: '#8b9096', emissive: '#000000', opacity: 1, specular: 0.05, shininess: 8, pbr: true, metallic: 0, roughness: 0.97 }),
  P('neon', 'ネオン', { color: '#ff4fd8', emissive: '#c400a5', emissiveIntensity: 1.6, opacity: 0.9, specular: 0.6, shininess: 80, blending: 'additive', pbr: false, metallic: 0, roughness: 0.3 }),
  // 物理寄りの素材（metallic / roughness の初期値。色は自由に変えてよい）
  P('brushed-steel', 'ヘアライン鋼', { color: '#c9ced6', emissive: '#000000', opacity: 1, specular: 0.9, shininess: 180, pbr: true, metallic: 0.9, roughness: 0.38 }),
  P('copper', '銅', { color: '#b87333', emissive: '#000000', opacity: 1, specular: 0.95, shininess: 200, pbr: true, metallic: 1, roughness: 0.28 }),
  P('gold', '金', { color: '#d4af37', emissive: '#000000', opacity: 1, specular: 1, shininess: 220, pbr: true, metallic: 1, roughness: 0.22 }),
  P('painted-metal', '塗装金属', { color: '#3f6d8e', emissive: '#000000', opacity: 1, specular: 0.6, shininess: 90, pbr: true, metallic: 0.25, roughness: 0.42 }),
  P('rubber', 'ゴム', { color: '#2b2b2e', emissive: '#000000', opacity: 1, specular: 0.08, shininess: 10, pbr: true, metallic: 0, roughness: 0.95 }),
  P('concrete', 'コンクリート', { color: '#a8a8a4', emissive: '#000000', opacity: 1, specular: 0.04, shininess: 6, pbr: true, metallic: 0, roughness: 0.98 }),
  P('ceramic', '陶器', { color: '#f4f1ea', emissive: '#000000', opacity: 1, specular: 0.8, shininess: 160, pbr: true, metallic: 0, roughness: 0.16 }),
  P('ice', '氷', { color: '#cfe8f5', emissive: '#0a1e2a', opacity: 0.72, specular: 1, shininess: 240, doubleSided: true, pbr: true, metallic: 0, roughness: 0.14 }),
  P('fabric', '布', { color: '#7a8ba0', emissive: '#000000', opacity: 1, specular: 0.03, shininess: 4, doubleSided: true, pbr: true, metallic: 0, roughness: 1 }),
  P('asphalt', 'アスファルト', { color: '#3c3f44', emissive: '#000000', opacity: 1, specular: 0.05, shininess: 8, pbr: true, metallic: 0, roughness: 0.97 }),
  P('lamp-glow', 'ランプの発光', { color: '#fff2cc', emissive: '#ffca66', emissiveIntensity: 2.5, opacity: 1, specular: 0.3, shininess: 40, pbr: false, metallic: 0, roughness: 0.4 }),
];

/** Light 用の色プリセット（色と強さだけ）。 */
export const LIGHT_PRESETS = [
  { id: 'light-day', name: '昼の白', color: '#ffffff', intensity: 1 },
  { id: 'light-sunset', name: '夕日', color: '#ff9a4d', intensity: 1.15 },
  { id: 'light-morning', name: '朝の光', color: '#ffe9c4', intensity: 0.95 },
  { id: 'light-aqua', name: '水色', color: '#9fdcf2', intensity: 0.9 },
  { id: 'light-green', name: '木漏れ日', color: '#bfe8a8', intensity: 0.9 },
  { id: 'light-night', name: '夜', color: '#5f74b8', intensity: 0.45 },
  { id: 'light-moon', name: '月明かり', color: '#8fa8d8', intensity: 0.35 },
  { id: 'light-lamp', name: '暖かいランプ', color: '#ffd9a0', intensity: 1.2 },
];

const HEX = /^#[0-9a-fA-F]{6}$/;
const num = (v, min, max, fallback) => (typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);

/** 任意の入力を安全なプリセット props に整える（未知キー・不正値は落とす）。 */
export function sanitizePresetProps(input) {
  const src = input && typeof input === 'object' ? input : {}, out = {};
  if (HEX.test(src.color || '')) out.color = src.color.toLowerCase();
  if (HEX.test(src.emissive || '')) out.emissive = src.emissive.toLowerCase();
  if ('opacity' in src) out.opacity = num(src.opacity, 0, 1, 1);
  if ('specular' in src) out.specular = num(src.specular, 0, 1, 0.15);
  if ('shininess' in src) out.shininess = num(src.shininess, 1, 256, 32);
  if ('alphaTest' in src) out.alphaTest = num(src.alphaTest, 0, 1, 0);
  if ('emissiveIntensity' in src) out.emissiveIntensity = num(src.emissiveIntensity, 0, 16, 1);
  if ('normalScale' in src) out.normalScale = num(src.normalScale, 0, 4, 1);
  if ('metallic' in src) out.metallic = num(src.metallic, 0, 1, 0);
  if ('roughness' in src) out.roughness = num(src.roughness, 0, 1, 0.5);
  for (const k of ['unlit', 'doubleSided', 'vertexColors', 'pbr']) if (k in src) out[k] = !!src[k];
  if (src.blending === 'normal' || src.blending === 'additive') out.blending = src.blending;
  return out;
}

/** 現在の props にプリセットを重ねた新しい props（map / normalMap は保持）。 */
export function applyPresetProps(current, preset) {
  const base = clone(current && typeof current === 'object' ? current : {});
  const patch = sanitizePresetProps(preset && preset.props ? preset.props : preset);
  // プリセットが指定していない質感項目は既定側へ戻す（前のプリセットの残りを消す）
  const reset = { emissive: '#000000', emissiveIntensity: 1, normalScale: 1, opacity: 1, unlit: false, specular: 0.15, shininess: 32, doubleSided: false, alphaTest: 0, blending: 'normal', vertexColors: false, pbr: false, metallic: 0, roughness: 0.5 };
  return Object.assign(base, reset, patch);
}

/** 現在の props から保存用プリセットを作る（テクスチャ参照は含めない）。 */
export function presetFromProps(name, props) {
  const clean = sanitizePresetProps(Object.assign({ blending: 'normal' }, props || {}));
  // 保存時は全項目を明示して、適用時に再現できるようにする
  for (const k of PRESET_KEYS) if (!(k in clean)) clean[k] = applyPresetProps({}, {})[k];
  return { id: 'user-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7), name: String(name || '').trim() || 'マイプリセット', builtin: false, props: clean };
}

const defaultStorage = () => (typeof localStorage !== 'undefined' ? localStorage : null);

/** 自作プリセットを読む。storage はテスト用に差し替え可能。壊れた値は空扱い。 */
export function loadUserPresets(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const arr = JSON.parse(storage.getItem(PRESET_STORAGE_KEY) || '[]');
    if (!Array.isArray(arr)) return [];
    return arr.filter(p => p && typeof p.name === 'string' && p.name.trim() && p.props && typeof p.props === 'object')
      .map(p => ({ id: typeof p.id === 'string' && p.id ? p.id : 'user-' + Math.random().toString(36).slice(2, 9), name: p.name.trim(), builtin: false, props: sanitizePresetProps(p.props) }));
  } catch (_) { return []; }
}

export function saveUserPresets(list, storage = defaultStorage()) {
  const clean = (Array.isArray(list) ? list : []).filter(p => p && !p.builtin)
    .map(p => ({ id: p.id, name: String(p.name || '').trim() || 'マイプリセット', props: sanitizePresetProps(p.props) }));
  if (storage) { try { storage.setItem(PRESET_STORAGE_KEY, JSON.stringify(clean)); } catch (_) { /* 容量超過など */ } }
  return clean.map(p => ({ ...p, builtin: false }));
}

/** 自作プリセットを追加して保存し、更新後の一覧を返す。同名は置き換える。 */
export function addUserPreset(preset, storage = defaultStorage()) {
  const list = loadUserPresets(storage).filter(p => p.name !== preset.name);
  list.push({ id: preset.id, name: preset.name, builtin: false, props: sanitizePresetProps(preset.props) });
  return saveUserPresets(list, storage);
}

export function removeUserPreset(id, storage = defaultStorage()) {
  return saveUserPresets(loadUserPresets(storage).filter(p => p.id !== id), storage);
}
