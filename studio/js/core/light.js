/*
 * 光の土台の設定: environment.light.{sun,shadow,ao} と environment.post.{toneMapping,bloom}。
 * エンジン・DOM に依存しない純粋な関数だけを置く（Node でテストできる）。
 * 方位の基準: 0 度 = -Z、+90 度 = +X、上から見て時計回りが正。高度 0 = 地平線、90 = 真上。
 */
export const TONEMAP_IDS = ['aces', 'reinhard', 'filmic'];
export const SUN_MODES = ['time', 'manual'];

/* [最小, 最大, 整数か] / 'bool' / 列挙 */
const SPEC = {
  'light.sun': { mode: SUN_MODES, azimuthDeg: [-180, 180], elevationDeg: [-10, 90], link: 'bool', discEnabled: 'bool', discSizeDeg: [0.2, 30], glow: [0, 4] },
  'light.shadow': { softness: [0, 4], darkness: [0, 1] },
  'light.ao': { enabled: 'bool', strength: [0, 3], radius: [0.05, 5] },
  'post.toneMapping': { enabled: 'bool', mode: TONEMAP_IDS, exposure: [0, 16] },
  'post.bloom': { enabled: 'bool', threshold: [0, 10], intensity: [0, 5], iterations: [1, 6, true], softKnee: [0, 1], radius: [0.25, 4] },
};

export function defaultLight() {
  return {
    sun: { mode: 'time', azimuthDeg: -140, elevationDeg: 45, link: false, discEnabled: false, discSizeDeg: 3, glow: 1 },
    shadow: { softness: 1, darkness: 1 },
    ao: { enabled: false, strength: 1, radius: 0.6 },
  };
}
export const defaultToneMapping = () => ({ enabled: false, mode: 'aces', exposure: 1 });
export const defaultBloom = () => ({ enabled: false, threshold: 0.8, intensity: 0.6, iterations: 3, softKnee: 0, radius: 1 });

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const defaultsFor = path => { const [a, b] = path.split('.'); return a === 'light' ? defaultLight()[b] : b === 'bloom' ? defaultBloom() : defaultToneMapping(); };
const valid = (v, rule) => (rule === 'bool' ? typeof v === 'boolean' : typeof rule[0] === 'string' ? rule.includes(v) : typeof v === 'number' && Number.isFinite(v) && v >= rule[0] && v <= rule[1] && (!rule[2] || Number.isInteger(v)));
const describe = rule => (rule === 'bool' ? 'true/false' : typeof rule[0] === 'string' ? rule.join(' / ') : rule[0] + '〜' + rule[1] + (rule[2] ? ' の整数' : ''));

function repair(input, path, warns) {
  const d = defaultsFor(path), src = isObj(input) ? input : {};
  if (input !== undefined && !isObj(input)) warns.push('environment.' + path + ' を既定に戻しました');
  const out = {};
  for (const [key, rule] of Object.entries(SPEC[path])) {
    let v = src[key];
    if (v === undefined) v = d[key];
    else if (!valid(v, rule)) {
      // 範囲外の数値は端へ寄せ、それ以外は既定へ
      if (Array.isArray(rule) && typeof rule[0] === 'number' && typeof v === 'number' && Number.isFinite(v)) { v = Math.min(rule[1], Math.max(rule[0], v)); if (rule[2]) v = Math.round(v); }
      else v = d[key];
      warns.push('environment.' + path + '.' + key + ' の不正な値を修復しました');
    }
    out[key] = v;
  }
  return out;
}

/** 読み込み用: 欠けたキーは既定で補い、不正値は修復する。env を書き換えて警告文の配列を返す。 */
export function normalizeLightSettings(env) {
  const warns = [];
  const L = isObj(env.light) ? env.light : {};
  env.light = { sun: repair(L.sun, 'light.sun', warns), shadow: repair(L.shadow, 'light.shadow', warns), ao: repair(L.ao, 'light.ao', warns) };
  const post = isObj(env.post) ? env.post : {};
  env.post = { ...post, toneMapping: repair(post.toneMapping, 'post.toneMapping', warns), bloom: repair(post.bloom, 'post.bloom', warns) };
  return warns;
}

/** コード取り込み用: 不正な値の説明を返す（空なら正常）。 */
export function lightErrors(environment) {
  const errs = [];
  if (!isObj(environment)) return errs;
  for (const [path, rules] of Object.entries(SPEC)) {
    const [a, b] = path.split('.');
    if (environment[a] === undefined) continue;
    if (!isObj(environment[a])) { errs.push('environment.' + a + ': { } が必要です'); continue; }
    const v = environment[a][b];
    if (v === undefined) continue;
    if (!isObj(v)) { errs.push('environment.' + path + ': { } が必要です'); continue; }
    for (const [key, rule] of Object.entries(rules)) if (v[key] !== undefined && !valid(v[key], rule)) errs.push('environment.' + path + '.' + key + ': ' + describe(rule) + ' で指定してください（実際: ' + JSON.stringify(v[key]) + '）');
  }
  return [...new Set(errs)];
}

/**
 * 太陽の扱いを決める。天気プリセット有効時はプリセットが優先（手動指定と連動は使わない）。
 * source: 'manual' | 'time' | 'light'（light = 方向光の向きをそのまま使う）
 */
export function resolveSun(env) {
  const s = (env.light && env.light.sun) || defaultLight().sun;
  const weather = !!(env.weather && env.weather.enabled);
  if (weather) return { override: false, linked: false, source: 'time', disc: s.discEnabled && env.weather.kind === 'clear' };
  if (s.mode === 'manual') return { override: true, linked: s.link, source: 'manual', disc: s.discEnabled };
  if (s.link) return { override: true, linked: true, source: 'time', disc: s.discEnabled };
  return { override: false, linked: false, source: env.dayNight && env.dayNight.enabled ? 'time' : 'light', disc: s.discEnabled };
}
