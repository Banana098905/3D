/*
 * カメラ仕上げ（段階5）の Studio 側設定モデル: environment.post の
 * antialias / depthOfField / motionBlur / vignette / colorGrade。
 * エンジン・DOM に依存しない純粋な関数だけを置く（Node でテストできる）。
 * 既定はすべて無効なので、旧プロジェクト（新キー無し）を開いても
 * 従来の見た目は変わらない。normalizeCameraFinish() が不足キーを補い、
 * 不正値を修復する（post の他キー＝味付け4種・toneMapping・bloom は保持）。
 * 数値の範囲はエンジン側スキーマと一致させること。
 */
export const ANTIALIAS_MODES = ['fxaa', 'msaa', 'both'];
export const COLOR_GRADE_PRESET_IDS = ['custom', 'natural', 'warm', 'cool', 'vivid', 'mono'];

/** 色調整プリセットの数値（彩度 / コントラスト / 色温度 / 色合い）。エンジン側と同じ値。 */
export const COLOR_GRADE_PRESETS = {
  natural: { saturation: 1.05, contrast: 1.03, temperature: 0.05, tint: 0 },
  warm: { saturation: 1.08, contrast: 1.02, temperature: 0.35, tint: 0.05 },
  cool: { saturation: 0.95, contrast: 1.04, temperature: -0.35, tint: -0.05 },
  vivid: { saturation: 1.35, contrast: 1.12, temperature: 0.1, tint: 0 },
  mono: { saturation: 0, contrast: 1.08, temperature: 0, tint: 0 },
};

export const defaultAntialias = () => ({ enabled: false, mode: 'fxaa', samples: 4, strength: 1 });
export const defaultDepthOfField = () => ({ enabled: false, focusDistance: 10, focusRange: 6, aperture: 2.8, focalLength: 35, maxBlur: 12 });
export const defaultMotionBlur = () => ({ enabled: false, strength: 0.5, shutter: 0.5, samples: 12 });
export const defaultVignette = () => ({ enabled: false, strength: 0.35, radius: 0.75, softness: 0.45 });
export const defaultColorGrade = () => ({ enabled: false, preset: 'custom', saturation: 1, contrast: 1, temperature: 0, tint: 0 });

/* [最小, 最大, 整数か] / 'bool' / 列挙（core/light.js と同じ形式） */
const SPEC = {
  antialias: { enabled: 'bool', mode: ANTIALIAS_MODES, samples: [2, 8, true], strength: [0, 1] },
  depthOfField: { enabled: 'bool', focusDistance: [0.1, 500], focusRange: [0.1, 200], aperture: [0.7, 22], focalLength: [8, 200], maxBlur: [0, 32] },
  motionBlur: { enabled: 'bool', strength: [0, 2], shutter: [0, 1], samples: [4, 24, true] },
  vignette: { enabled: 'bool', strength: [0, 1], radius: [0, 1.5], softness: [0.01, 1] },
  colorGrade: { enabled: 'bool', preset: COLOR_GRADE_PRESET_IDS, saturation: [0, 2], contrast: [0, 2], temperature: [-1, 1], tint: [-1, 1] },
};
const DEFAULTS = { antialias: defaultAntialias, depthOfField: defaultDepthOfField, motionBlur: defaultMotionBlur, vignette: defaultVignette, colorGrade: defaultColorGrade };
export const CAMERA_FINISH_KEYS = Object.keys(SPEC);

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const valid = (v, rule) => (rule === 'bool' ? typeof v === 'boolean' : typeof rule[0] === 'string' ? rule.includes(v) : typeof v === 'number' && Number.isFinite(v) && v >= rule[0] && v <= rule[1] && (!rule[2] || Number.isInteger(v)));

function repair(input, key, warns) {
  const d = DEFAULTS[key](), src = isObj(input) ? input : {};
  if (input !== undefined && !isObj(input)) warns.push('environment.post.' + key + ' を既定に戻しました');
  const out = {};
  for (const [k, rule] of Object.entries(SPEC[key])) {
    let v = src[k];
    if (v === undefined) v = d[k];
    else if (!valid(v, rule)) {
      // 範囲外の数値は端へ寄せ、それ以外は既定へ
      if (Array.isArray(rule) && typeof rule[0] === 'number' && typeof v === 'number' && Number.isFinite(v)) { v = Math.min(rule[1], Math.max(rule[0], v)); if (rule[2]) v = Math.round(v); }
      else v = d[k];
      warns.push('environment.post.' + key + '.' + k + ' の不正な値を修復しました');
    }
    out[k] = v;
  }
  return out;
}

/**
 * 読み込み用: 欠けたキーは既定で補い、不正値は修復する。
 * env.post の他キー（enabled・味付け4種・toneMapping・bloom 等）は保持する。
 * env を書き換えて警告文の配列を返す。
 */
export function normalizeCameraFinish(env) {
  const warns = [];
  if (!isObj(env)) return warns;
  const post = isObj(env.post) ? env.post : {};
  if (env.post !== undefined && !isObj(env.post)) warns.push('environment.post を既定に戻しました');
  env.post = { ...post };
  for (const key of CAMERA_FINISH_KEYS) env.post[key] = repair(post[key], key, warns);
  return warns;
}

/**
 * 色調整プリセットを数値へ反映した新しい colorGrade を返す（入力は変更しない）。
 * 'custom' は数値をそのまま保つ。未知のプリセットも custom 扱い。
 * enabled は現在の値を保つ。
 */
export function applyColorGradePreset(colorGrade, preset) {
  const base = { ...defaultColorGrade(), ...(isObj(colorGrade) ? colorGrade : {}) };
  const values = COLOR_GRADE_PRESETS[preset];
  if (!values) return { ...base, preset: 'custom' };
  return { ...base, preset, ...values };
}
