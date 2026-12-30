/*
 * 見た目のリアルさの数値調整: マテリアル / 光 / 環境の「つまみ」の定義と、
 * 初期値としての見た目プリセット（look）。
 *
 * 方針（自由を狭めない）:
 * - プリセットは初期値を入れるだけ。入れた後は全ての数値を自由に変えられる。
 * - 環境 look は背景・環境光・影・ポスト（トーンマッピング/ブルーム）だけを
 *   触り、空・霧・水・地形などの風景側の設定は保持する。
 * - 数値の範囲は document.js の既定値と Inspector / Environment パネルの
 *   既存スライダー範囲に合わせた（新しいエンジン API は使わない）。
 * DOM にもエンジンにも依存しない（Node でテスト可能）。
 */
import { clone } from './util.js?v=2026-12-30-bootfix1';
import { sanitizePresetProps } from './material-presets.js?v=2026-12-30-bootfix1';

/** マテリアルの数値つまみ（props のキーと範囲）。UI はこれでスライダーを作れる。 */
export const MATERIAL_TUNING_FIELDS = [
  { key: 'opacity', label: '透明度（不透明度）', min: 0, max: 1, step: 0.01, group: '基本', tip: '1=不透明。下げると透ける' },
  { key: 'emissiveIntensity', label: '発光の強さ', min: 0, max: 4, step: 0.05, group: '基本', tip: '発光色が黒だと効かない' },
  { key: 'metallic', label: 'メタリック', min: 0, max: 1, step: 0.01, group: 'PBR', tip: '0=非金属（木・石・プラスチック）、1=金属。PBR オンで効く' },
  { key: 'roughness', label: 'ラフネス（粗さ）', min: 0, max: 1, step: 0.01, group: 'PBR', tip: '0=鏡面、1=ざらざら。反射のぼけ具合' },
  { key: 'normalScale', label: '法線マップの強さ', min: 0, max: 2, step: 0.05, group: 'PBR', tip: '法線マップがあるときの凹凸の強さ' },
  { key: 'specular', label: '光沢の強さ', min: 0, max: 1, step: 0.01, group: '従来ライティング', tip: 'PBR オフ（Blinn-Phong）のとき' },
  { key: 'shininess', label: '光沢の鋭さ', min: 1, max: 256, step: 1, group: '従来ライティング', tip: '大きいほどハイライトが小さい' },
  { key: 'alphaTest', label: 'アルファテスト', min: 0, max: 1, step: 0.01, group: '基本', tip: '0=無効。しきい値未満の画素を破棄（葉・フェンス向け）' },
];

/** Light コンポーネントの数値つまみ（document.js defaultComponent('Light') 準拠）。 */
export const LIGHT_TUNING_FIELDS = [
  { key: 'intensity', label: '強さ', min: 0, max: 4, step: 0.01, tip: '1 が標準。夕日は色と合わせて少し上げる' },
  { key: 'range', label: '届く距離', min: 0, max: 100, step: 0.5, tip: '点光源・スポットのみ' },
  { key: 'angle', label: '広がり（度）', min: 1, max: 90, step: 1, tip: 'スポットのみ' },
  { key: 'penumbra', label: '縁のぼけ', min: 0, max: 1, step: 0.01, tip: 'スポットの縁の柔らかさ' },
  { key: 'shadowBias', label: '影のバイアス', min: -0.01, max: 0.01, step: 0.0001, tip: '影の縞（アクネ）や浮きを直す微調整' },
  { key: 'shadowNormalBias', label: '影の法線バイアス', min: 0, max: 0.5, step: 0.005, tip: '曲面の影の縞を減らす' },
];

/** 環境（scene.environment）の数値つまみ。path は setScenePath にそのまま渡せる。 */
export const ENVIRONMENT_TUNING_FIELDS = [
  { path: 'environment.ambient.intensity', label: '環境光の強さ', min: 0, max: 2, step: 0.01, group: '光', tip: '影の中の明るさ。上げすぎると平たくなる' },
  { path: 'environment.post.toneMapping.exposure', label: '露出', min: 0.1, max: 4, step: 0.01, group: 'ポスト', tip: 'トーンマッピング有効時の全体の明るさ' },
  { path: 'environment.post.bloom.intensity', label: 'ブルームの強さ', min: 0, max: 2, step: 0.01, group: 'ポスト', tip: '明るい部分のにじみ' },
  { path: 'environment.post.bloom.threshold', label: 'ブルームのしきい値', min: 0, max: 2, step: 0.01, group: 'ポスト', tip: 'これより明るい部分だけにじむ' },
  { path: 'environment.post.bloom.radius', label: 'ブルームの広がり', min: 0, max: 3, step: 0.05, group: 'ポスト', tip: '1 が標準' },
  { path: 'environment.shadows.mapSize', label: 'シャドウマップ解像度', options: [512, 1024, 2048, 4096], group: '影', tip: '大きいほど影が細かいが重い' },
];

const clampNum = (v, min, max, fb) => (typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : fb);

/** マテリアル props を安全な範囲に丸める（テクスチャ参照・表面設定は保持）。 */
export function clampMaterialProps(props) {
  const src = props && typeof props === 'object' ? props : {};
  const out = Object.assign(clone(src), sanitizePresetProps(src));
  if ('emissiveIntensity' in src) out.emissiveIntensity = clampNum(src.emissiveIntensity, 0, 16, 1);
  if ('normalScale' in src) out.normalScale = clampNum(src.normalScale, 0, 4, 1);
  return out;
}

/** 数値の意味を言葉で返す（スライダーの横の説明用）。 */
export function roughnessLabel(v) {
  const r = clampNum(v, 0, 1, 0.5);
  return r < 0.1 ? '鏡に近い' : r < 0.35 ? 'つやがある' : r < 0.65 ? '半つや' : r < 0.9 ? 'ざらつく' : 'ほぼ反射しない';
}
export function metallicLabel(v) {
  const m = clampNum(v, 0, 1, 0);
  return m < 0.05 ? '非金属' : m < 0.5 ? '金属っぽさ少し（塗装金属など）' : m < 0.95 ? '金属寄り' : '金属';
}

/**
 * マテリアル設定への助言（禁止ではなく気づき）。返り値 [{level, message}]。
 * 数値の組み合わせが意図とずれやすい所だけを拾う。
 */
export function materialAdvice(props) {
  const p = props || {}, out = [];
  const metallic = clampNum(p.metallic, 0, 1, 0), roughness = clampNum(p.roughness, 0, 1, 0.5);
  if (!p.pbr && (metallic > 0 || p.roughness !== undefined && p.roughness !== 0.5)) {
    out.push({ level: 'warn', message: 'PBR がオフなので metallic / roughness は効きません（光沢の強さ・鋭さが使われます）。' });
  }
  if (p.pbr && metallic > 0.8 && roughness > 0.8) {
    out.push({ level: 'info', message: '金属なのに粗さが高いので、錆びた・曇った金属の見た目になります。磨いた金属なら roughness を 0.1〜0.4 に。' });
  }
  if (p.pbr && metallic > 0.8 && /^#0[0-9a-f]{5}$/i.test(p.color || '')) {
    out.push({ level: 'info', message: '金属は色が反射色になります。色が暗いと金属も暗く見えます。' });
  }
  if ((p.emissiveIntensity ?? 1) > 1 && (!p.emissive || p.emissive === '#000000')) {
    out.push({ level: 'warn', message: '発光色が黒なので、発光の強さを上げても光りません。先に発光色を付けてください。' });
  }
  if ((p.opacity ?? 1) < 1 && (p.alphaTest || 0) > 0) {
    out.push({ level: 'info', message: '半透明とアルファテストの併用です。葉のような切り抜きなら opacity は 1 のままが扱いやすいです。' });
  }
  if ((p.opacity ?? 1) < 0.99 && !p.doubleSided) {
    out.push({ level: 'info', message: '半透明で片面描画です。裏側が見える形（球・箱の内側）では両面描画が自然なことがあります。' });
  }
  if (p.unlit && (p.emissive && p.emissive !== '#000000')) {
    out.push({ level: 'info', message: 'ライティング無効では色がそのまま出ます。発光色との重なり具合を確認してください。' });
  }
  return out;
}

/** 光の初期値 look（Light コンポーネントへ重ねるパッチ）。入れた後は自由に変更可。 */
export const LIGHT_LOOKS = [
  { id: 'sun-noon', name: '昼の太陽', note: '白く強め、影あり', patch: { kind: 'directional', color: '#ffffff', intensity: 1.1, castShadow: true, shadowMapSize: 2048, shadowBias: 0.0006, shadowNormalBias: 0.03 } },
  { id: 'sun-sunset', name: '夕日', note: '橙色で少し強く、影は長く柔らかく', patch: { kind: 'directional', color: '#ff9a4d', intensity: 1.15, castShadow: true, shadowMapSize: 2048, shadowBias: 0.0008, shadowNormalBias: 0.05 } },
  { id: 'moon', name: '月明かり', note: '青く弱い', patch: { kind: 'directional', color: '#8fa8d8', intensity: 0.35, castShadow: true, shadowMapSize: 1024, shadowBias: 0.0006, shadowNormalBias: 0.03 } },
  { id: 'lamp-warm', name: '暖かいランプ', note: '点光源、届く距離つき', patch: { kind: 'point', color: '#ffd9a0', intensity: 1.2, range: 12, castShadow: false } },
  { id: 'aqua-point', name: '水色の光', note: 'Frutiger Aero 風の点光源', patch: { kind: 'point', color: '#9fdcf2', intensity: 0.9, range: 16, castShadow: false } },
];
export function applyLightLook(light, look) {
  const base = clone(light && typeof light === 'object' ? light : {});
  const patch = look && look.patch ? look.patch : look;
  return Object.assign(base, clone(patch || {}));
}

/**
 * 環境の初期値 look。背景・環境光・影・ポストだけを変え、
 * 空・霧・水・雲・昼夜などの風景側は今の設定を保持する。
 */
export const ENVIRONMENT_LOOKS = [
  {
    id: 'day-clear', name: '昼・澄んだ光', note: 'ACES 露出 1.1、ブルーム弱め',
    patch: { background: '#9fc7e8', ambient: { color: '#ffffff', intensity: 0.35 }, shadows: { enabled: true, mapSize: 2048 }, post: { enabled: true, toneMapping: { enabled: true, mode: 'aces', exposure: 1.1 }, bloom: { enabled: true, threshold: 0.85, intensity: 0.35, radius: 1 } } },
  },
  {
    id: 'sunset-warm', name: '夕方・暖かい光', note: '環境光を橙寄りに、ブルーム少し強め',
    patch: { background: '#3a3049', ambient: { color: '#ffd9b0', intensity: 0.3 }, shadows: { enabled: true, mapSize: 2048 }, post: { enabled: true, toneMapping: { enabled: true, mode: 'aces', exposure: 1.05 }, bloom: { enabled: true, threshold: 0.75, intensity: 0.5, radius: 1.2 } } },
  },
  {
    id: 'night-quiet', name: '夜・静かな光', note: '環境光を落とし、発光がにじむ',
    patch: { background: '#0b1020', ambient: { color: '#5f74b8', intensity: 0.18 }, shadows: { enabled: true, mapSize: 1024 }, post: { enabled: true, toneMapping: { enabled: true, mode: 'aces', exposure: 0.95 }, bloom: { enabled: true, threshold: 0.7, intensity: 0.7, radius: 1.2 } } },
  },
  {
    id: 'indoor-soft', name: '室内・柔らかい光', note: '環境光強めで影の中も見える',
    patch: { background: '#232830', ambient: { color: '#fff4e0', intensity: 0.5 }, shadows: { enabled: true, mapSize: 2048 }, post: { enabled: true, toneMapping: { enabled: true, mode: 'aces', exposure: 1.0 }, bloom: { enabled: true, threshold: 0.9, intensity: 0.25, radius: 0.8 } } },
  },
  {
    id: 'flat-plain', name: '素のまま（ポストなし）', note: 'トーンマッピングとブルームを切る出口',
    patch: { ambient: { color: '#ffffff', intensity: 0.35 }, post: { toneMapping: { enabled: false }, bloom: { enabled: false } } },
  },
];

function mergePatch(base, patch) {
  const out = clone(base && typeof base === 'object' ? base : {});
  for (const [k, v] of Object.entries(patch || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object') out[k] = mergePatch(out[k], v);
    else out[k] = clone(v);
  }
  return out;
}
/** 環境 look を重ねた新しい environment（元のオブジェクトは変えない）。 */
export function applyEnvironmentLook(environment, look) {
  const patch = look && look.patch ? look.patch : look;
  return mergePatch(environment || {}, patch || {});
}
