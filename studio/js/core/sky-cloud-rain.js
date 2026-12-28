/*
 * 段階4「空・雲・霧・雨」の Studio 側設定モデル（純粋関数・エンジン/DOM 非依存）。
 *
 * 設定の置き場所（この形で統一する）:
 *   environment.sky.atmosphere  大気散乱の空
 *   environment.cloud           雲
 *   environment.fog.volumetric  ボリュームフォグ / 日差しの筋
 *   environment.rain            雨・水たまり・濡れ
 *   environment.snowAccumulation 雪の積もり
 *   components.FogVolume        局所霧（大きさは entity の scale）
 *
 * 既定はすべて無効なので、旧プロジェクト（新キー無し）を開いても
 * 従来の見た目は変わらない。normalizeSkyCloudRain() が不足キーを補い、
 * 不正値を既定/クランプへ寄せる。
 */

export const SKY_QUALITY_LEVELS = ['low', 'medium', 'high'];
export const FOG_VOLUME_SHAPES = ['sphere', 'box'];

export function defaultAtmosphere() {
  return { enabled: false, scattering: 1, haze: 0.3, hazeNear: 80, hazeFar: 600, redness: 1 };
}
export function defaultCloud() {
  return {
    enabled: false, coverage: 0.35, high: 0.4, low: 0.6, storm: 0,
    windDirection: 45, windSpeed: 4, seed: 7, baseHeight: 90, thickness: 18,
    shadowStrength: 0.35, quality: 'medium', override: false
  };
}
export function defaultVolumetricFog() {
  return { enabled: false, strength: 0.35, godrayStrength: 0.3, quality: 'medium' };
}
export function defaultRain() {
  return {
    enabled: false, rate: 900, speed: 16, streakLength: 0.7,
    windDirection: 20, windStrength: 2, splash: 0.6, puddleCoverage: 0.35,
    wetness: 0.6, dryTime: 45, seed: 11, quality: 'medium', override: false
  };
}
export function defaultSnowAccumulation() {
  return { enabled: false, amount: 0.5, color: '#ffffff' };
}
export function defaultFogVolumeComponent() {
  return { shape: 'sphere', density: 0.35, color: '#cfd8e2', softness: 0.7 };
}

/* ------------------------------------------------------------------ 正規化 */
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
/** 有限な数値なら [min,max] へクランプ、そうでなければ既定値。 */
const num = (v, def, min, max) => (typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : def);
const int = (v, def, min, max) => Math.round(num(v, def, min, max));
/** 角度を 0〜360 へ巻き戻す（不正値は既定）。 */
const angle = (v, def) => (typeof v === 'number' && isFinite(v) ? ((v % 360) + 360) % 360 : def);
const quality = v => (SKY_QUALITY_LEVELS.includes(v) ? v : 'medium');
const hex = (v, def) => (/^#[0-9a-fA-F]{6}$/.test(v || '') ? String(v).toLowerCase() : def);

export function normalizeAtmosphere(input) {
  const d = defaultAtmosphere(), a = isObj(input) ? input : {};
  const near = num(a.hazeNear, d.hazeNear, 0, 100000);
  return {
    enabled: a.enabled === true,
    scattering: num(a.scattering, d.scattering, 0, 2),
    haze: num(a.haze, d.haze, 0, 1),
    hazeNear: near,
    hazeFar: Math.max(near + 1, num(a.hazeFar, d.hazeFar, 1, 200000)),
    redness: num(a.redness, d.redness, 0, 2)
  };
}
export function normalizeCloud(input) {
  const d = defaultCloud(), c = isObj(input) ? input : {};
  return {
    enabled: c.enabled === true,
    coverage: num(c.coverage, d.coverage, 0, 1),
    high: num(c.high, d.high, 0, 1),
    low: num(c.low, d.low, 0, 1),
    storm: num(c.storm, d.storm, 0, 1),
    windDirection: angle(c.windDirection, d.windDirection),
    windSpeed: num(c.windSpeed, d.windSpeed, 0, 30),
    seed: int(c.seed, d.seed, 0, 999999999),
    baseHeight: num(c.baseHeight, d.baseHeight, 0, 5000),
    thickness: num(c.thickness, d.thickness, 0.1, 1000),
    shadowStrength: num(c.shadowStrength, d.shadowStrength, 0, 1),
    quality: quality(c.quality),
    override: c.override === true
  };
}
export function normalizeVolumetricFog(input) {
  const d = defaultVolumetricFog(), f = isObj(input) ? input : {};
  return {
    enabled: f.enabled === true,
    strength: num(f.strength, d.strength, 0, 1),
    godrayStrength: num(f.godrayStrength, d.godrayStrength, 0, 1),
    quality: quality(f.quality)
  };
}
export function normalizeRain(input) {
  const d = defaultRain(), r = isObj(input) ? input : {};
  return {
    enabled: r.enabled === true,
    rate: num(r.rate, d.rate, 0, 100000),
    speed: num(r.speed, d.speed, 0, 100),
    streakLength: num(r.streakLength, d.streakLength, 0, 10),
    windDirection: angle(r.windDirection, d.windDirection),
    windStrength: num(r.windStrength, d.windStrength, 0, 30),
    splash: num(r.splash, d.splash, 0, 1),
    puddleCoverage: num(r.puddleCoverage, d.puddleCoverage, 0, 1),
    wetness: num(r.wetness, d.wetness, 0, 1),
    dryTime: num(r.dryTime, d.dryTime, 0, 86400),
    seed: int(r.seed, d.seed, 0, 999999999),
    quality: quality(r.quality),
    override: r.override === true
  };
}
export function normalizeSnowAccumulation(input) {
  const d = defaultSnowAccumulation(), s = isObj(input) ? input : {};
  return {
    enabled: s.enabled === true,
    amount: num(s.amount, d.amount, 0, 1),
    color: hex(s.color, d.color)
  };
}
export function normalizeFogVolume(input) {
  const d = defaultFogVolumeComponent(), f = isObj(input) ? input : {};
  return {
    shape: FOG_VOLUME_SHAPES.includes(f.shape) ? f.shape : d.shape,
    density: num(f.density, d.density, 0, 1),
    color: hex(f.color, d.color),
    softness: num(f.softness, d.softness, 0, 1)
  };
}
/** シーンコード取り込み用: 形式が正しければ true（値の範囲は normalize 側で寄せる）。 */
export function sanitizeFogVolume(input) {
  if (!isObj(input)) return false;
  if (input.shape !== undefined && !FOG_VOLUME_SHAPES.includes(input.shape)) return false;
  if (input.density !== undefined && !(typeof input.density === 'number' && isFinite(input.density))) return false;
  if (input.softness !== undefined && !(typeof input.softness === 'number' && isFinite(input.softness))) return false;
  if (input.color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(input.color || '')) return false;
  return true;
}

/**
 * environment の複製を返し、空・雲・霧・雨まわりのキーを補完・正規化する。
 * 既存キー（sky の色、fog の距離霧など）と未知キーはそのまま保持する。
 * 入力は変更しない。env が不正なら空オブジェクト扱い。
 */
export function normalizeSkyCloudRain(env) {
  const src = isObj(env) ? env : {};
  const sky = isObj(src.sky) ? src.sky : {};
  const fog = isObj(src.fog) ? src.fog : {};
  return {
    ...src,
    sky: { ...sky, atmosphere: normalizeAtmosphere(sky.atmosphere) },
    fog: { ...fog, volumetric: normalizeVolumetricFog(fog.volumetric) },
    cloud: normalizeCloud(src.cloud),
    rain: normalizeRain(src.rain),
    snowAccumulation: normalizeSnowAccumulation(src.snowAccumulation)
  };
}
