/*
 * 昼と夜・天気: Environment パネルのチップで選べるプリセット。
 *
 * - データは environment.weather { enabled, timeOfDay, kind, strength, animateTime }。
 *   enabled の間は deriveEnvironment() が空・霧・昼夜・環境光・背景を
 *   プリセット値で上書きした「実効環境」を返す（元の手動設定は書き換えないので、
 *   天気を切れば手動設定に戻る）。
 * - 雨・雪・霧の粒子は WeatherParticles（編集プレビュー / Play / 単体HTML 共通）。
 *   エンジンの ParticleSystem をカメラの周りに発生させる。
 * - このファイル自体はエンジンに依存しない（ParticleSystem は呼び出し側が渡す）。
 *   プリセット計算は純粋関数なので Node でテストできる。
 * - 段階4: 天気プリセットは雲・雨・ボリュームフォグ・雪の積もりにも連動する。
 *   ただし cloud.override / rain.override が true（UI で数値を触った）なら
 *   その数値は上書きしない。天気を切れば手動設定に戻るのは従来どおり。
 */
import { normalizeSkyCloudRain } from './sky-cloud-rain.js?v=2026-12-30-bootfix2';

/** 時間帯。time=時刻(0-24)、空と環境光の色を持つ。 */
export const TIME_OF_DAY = [
  { id: 'morning', name: '朝', icon: 'weather-morning', time: 7, top: '#4a7fc4', horizon: '#f2c99a', ambient: '#ffe3c2', ambientIntensity: 0.42, background: '#c9d9e8' },
  { id: 'noon', name: '昼', icon: 'sun', time: 12, top: '#2661b8', horizon: '#b3d1eb', ambient: '#ffffff', ambientIntensity: 0.5, background: '#9fc4e4' },
  { id: 'evening', name: '夕方', icon: 'weather-evening', time: 17.5, top: '#3a4a8c', horizon: '#f2995c', ambient: '#ffc9a3', ambientIntensity: 0.38, background: '#d9a37e' },
  { id: 'night', name: '夜', icon: 'weather-night', time: 21.5, top: '#060b24', horizon: '#16264a', ambient: '#5f74b8', ambientIntensity: 0.22, background: '#0a1226' },
];
export const TIME_OF_DAY_IDS = TIME_OF_DAY.map(t => t.id);
export const timeOfDay = id => TIME_OF_DAY.find(t => t.id === id) || null;

/**
 * 天気。dim=空・環境光を暗くする割合(0-1)、gray=色を灰色へ寄せる割合、
 * fog=霧の設定（null=霧なし）、particles=粒子の種類（null=粒子なし）。
 */
export const WEATHER_KINDS = [
  { id: 'clear', name: '晴れ', icon: 'sun', dim: 0, gray: 0, fog: null, particles: null },
  { id: 'cloudy', name: '曇り', icon: 'weather-cloudy', dim: 0.35, gray: 0.65, fog: { density: 0.004, near: 40, far: 400 }, particles: null },
  { id: 'rain', name: '雨', icon: 'weather-rain', dim: 0.5, gray: 0.7, fog: { density: 0.008, near: 25, far: 260 }, particles: 'rain' },
  { id: 'snow', name: '雪', icon: 'weather-snow', dim: 0.25, gray: 0.45, fog: { density: 0.01, near: 20, far: 220 }, particles: 'snow' },
  { id: 'fog', name: '霧', icon: 'weather-fog', dim: 0.3, gray: 0.8, fog: { density: 0.03, near: 4, far: 90 }, particles: 'mist' },
];
export const WEATHER_KIND_IDS = WEATHER_KINDS.map(k => k.id);
export const weatherKind = id => WEATHER_KINDS.find(k => k.id === id) || null;

export const STRENGTH_MIN = 0, STRENGTH_MAX = 2;
export const clampStrength = v => (typeof v === 'number' && isFinite(v) ? Math.min(STRENGTH_MAX, Math.max(STRENGTH_MIN, v)) : 1);

export function defaultWeather() {
  return { enabled: false, timeOfDay: 'noon', kind: 'clear', strength: 1, animateTime: false };
}

/** weather 設定を安全な形に整える。不正な時間帯・天気は既定に戻す。 */
export function normalizeWeather(input) {
  const d = defaultWeather(), w = (input && typeof input === 'object') ? input : {};
  return {
    enabled: w.enabled === true,
    timeOfDay: timeOfDay(w.timeOfDay) ? w.timeOfDay : d.timeOfDay,
    kind: weatherKind(w.kind) ? w.kind : d.kind,
    strength: clampStrength(w.strength === undefined ? 1 : w.strength),
    animateTime: w.animateTime === true,
  };
}
/** コード取り込み用: 形式が正しければ true。 */
export function sanitizeWeather(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  if (input.timeOfDay !== undefined && !timeOfDay(input.timeOfDay)) return false;
  if (input.kind !== undefined && !weatherKind(input.kind)) return false;
  if (input.strength !== undefined && !(typeof input.strength === 'number' && isFinite(input.strength))) return false;
  return true;
}

const hexToRgb = hex => {
  const n = parseInt(String(hex || '#ffffff').replace('#', ''), 16);
  return isFinite(n) ? [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] : [1, 1, 1];
};
const rgbToHex = rgb => '#' + rgb.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
/** 色を暗くして灰色へ寄せる（曇り・雨の空用）。 */
export function dullColor(hex, dim, gray) {
  const rgb = hexToRgb(hex), lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
  return rgbToHex(rgb.map(v => (v + (lum - v) * gray) * (1 - dim)));
}

/**
 * environment から実効環境を作る。weather が無効なら元のまま（同じ参照）。
 * 有効なら空・昼夜・霧・環境光・背景をプリセットで上書きした複製を返す。
 * 元の environment は変更しない。
 */
export function deriveEnvironment(env) {
  if (!env || !env.weather || !env.weather.enabled) return env;
  const w = normalizeWeather(env.weather), t = timeOfDay(w.timeOfDay), k = weatherKind(w.kind);
  const s = w.strength;
  const out = normalizeSkyCloudRain(JSON.parse(JSON.stringify(env)));
  out.weather = w;
  out.background = dullColor(t.background, k.dim, k.gray);
  out.ambient = { color: dullColor(t.ambient, k.dim * 0.6, k.gray * 0.7), intensity: t.ambientIntensity * (1 - k.dim * 0.45) };
  out.sky = { ...out.sky, enabled: true, topColor: dullColor(t.top, k.dim, k.gray), horizonColor: dullColor(t.horizon, k.dim, k.gray), nightColor: (t.id === 'morning' || t.id === 'evening') ? dullColor(t.horizon, Math.min(0.9, k.dim + 0.4), k.gray) : '#020410', stars: t.id === 'night' && k.id === 'clear', starCount: out.sky && out.sky.starCount ? out.sky.starCount : 800 };
  out.dayNight = { ...out.dayNight, enabled: true, time: t.time, animate: w.animateTime, dayLength: out.dayNight && out.dayNight.dayLength > 0 ? out.dayNight.dayLength : 600 };
  if (k.fog) {
    // 強さで霧の濃さと届く距離が変わる（強さ0でも薄い霧は残る）
    const f = 0.35 + 0.65 * s;
    out.fog = { ...out.fog, enabled: true, color: dullColor(t.horizon, Math.min(0.85, k.dim + 0.15), Math.min(1, k.gray + 0.2)), density: k.fog.density * f, near: k.fog.near, far: Math.max(12, k.fog.far / f), heightFalloff: 0, baseHeight: 0 };
  } else {
    out.fog = { ...out.fog, enabled: false };
  }
  // 段階4: 雲・雨・ボリュームフォグ・雪の積もりへの連動（override 時は数値を触らない）
  const c01 = v => Math.min(1, Math.max(0, v));
  if (!out.cloud.override) {
    const cloudByKind = {
      clear: { enabled: true, coverage: c01(0.08 + 0.07 * s), high: 0.5, low: 0.2, storm: 0 },
      cloudy: { enabled: true, coverage: c01(0.55 + 0.3 * s), high: 0.5, low: 0.8, storm: 0.15 },
      rain: { enabled: true, coverage: c01(0.75 + 0.2 * s), high: 0.3, low: 0.9, storm: c01(0.55 + 0.35 * s) },
      snow: { enabled: true, coverage: c01(0.5 + 0.25 * s), high: 0.4, low: 0.7, storm: 0.1 },
      fog: { enabled: true, coverage: c01(0.4 + 0.3 * s), high: 0.3, low: 0.6, storm: 0 }
    };
    out.cloud = { ...out.cloud, ...cloudByKind[k.id] };
  }
  if (!out.rain.override) {
    out.rain = k.id === 'rain'
      ? { ...out.rain, enabled: true, rate: 900 * s, splash: c01(0.3 + 0.4 * s), puddleCoverage: c01(0.2 + 0.3 * s), wetness: c01(0.4 + 0.4 * s) }
      : { ...out.rain, enabled: false };
  }
  if (k.id === 'fog') {
    out.fog = { ...out.fog, volumetric: { ...out.fog.volumetric, enabled: true, strength: c01(0.3 + 0.4 * s), godrayStrength: Math.max(out.fog.volumetric.godrayStrength, 0.2) } };
  }
  out.snowAccumulation = k.id === 'snow'
    ? { ...out.snowAccumulation, enabled: true, amount: c01(0.3 + 0.4 * s) }
    : { ...out.snowAccumulation, enabled: false };
  return out;
}

/** 粒子の発生パラメータ。強さ0は rate 0。 */
export function weatherParticleParams(kindId, strength = 1) {
  const s = clampStrength(strength);
  switch (kindId) {
    case 'rain': return { kind: 'rain', rate: 850 * s, speed: 15, spread: 0.06, life: 1.7, size: 0.035, radius: 17, height: 15, direction: [0.12, -1, 0], gravity: [0, -6, 0], drag: 0, color: '#a9c8e8', sizeOverLife: 'none', capacity: 4200 };
    case 'snow': return { kind: 'snow', rate: 260 * s, speed: 1.1, spread: 0.55, life: 7, size: 0.09, radius: 16, height: 11, direction: [0.25, -1, 0], gravity: [0, -0.25, 0], drag: 0.55, color: '#ffffff', sizeOverLife: 'none', capacity: 4200 };
    case 'mist': return { kind: 'mist', rate: 16 * s, speed: 0.35, spread: 0.9, life: 6, size: 0.85, radius: 20, height: 1.2, direction: [1, 0.05, 0], gravity: [0, 0, 0], drag: 0.4, color: '#cfd8e2', sizeOverLife: 'grow', capacity: 320 };
    default: return null;
  }
}

/**
 * 雨・雪・霧の粒子ランタイム（編集プレビュー / Play 共通）。
 * @param {{ParticleSystem:Function, addMesh:Function, addSystem:Function, onWarn?:Function}} o
 */
export class WeatherParticles {
  constructor(o) {
    this.ParticleSystem = o.ParticleSystem; this.addMesh = o.addMesh; this.addSystem = o.addSystem;
    this.onWarn = o.onWarn || (() => {});
    this.ps = null; this.off = null; this.kind = null; this.acc = 0; this._warned = false;
  }
  /** 天気設定に合わせて発生器を作る / 外す。 */
  sync(weather) {
    const w = normalizeWeather(weather);
    const kind = w.enabled && w.strength > 0 ? weatherKind(w.kind).particles : null;
    if (kind === this.kind) return;
    this._remove(); this.kind = kind; this.acc = 0;
    if (!kind) return;
    try {
      const p = weatherParticleParams(kind, 1);
      this.ps = new this.ParticleSystem({ capacity: p.capacity, glow: false, gravity: p.gravity, drag: p.drag, size: p.size, color: hexToRgb(p.color), sizeOverLife: p.sizeOverLife });
      this.ps.mesh.name = 'Weather:' + kind;
      this.ps.mesh.userData.noPick = true;
      if (this.ps.mesh.material) { this.ps.mesh.material.transparent = true; this.ps.mesh.material.opacity = kind === 'mist' ? 0.16 : kind === 'rain' ? 0.75 : 0.95; this.ps.mesh.material.depthWrite = false; }
      this.addMesh(this.ps.mesh);
      const off = this.addSystem(this.ps);
      this.off = typeof off === 'function' ? off : null;
    } catch (err) {
      this.ps = null; this.kind = null;
      if (!this._warned) { this._warned = true; this.onWarn('天気の粒子: ' + err.message); }
    }
  }
  _remove() {
    try { if (this.off) this.off(); } catch (_) { /* 無視 */ }
    try { if (this.ps && this.ps.dispose) this.ps.dispose(); else if (this.ps && this.ps.mesh) this.ps.mesh.removeFromParent(); } catch (_) { /* 無視 */ }
    this.ps = null; this.off = null;
  }
  /** 毎フレーム: カメラの周りに発生させる。cameraPos は [x,y,z]。 */
  update(dt, weather, cameraPos) {
    if (!this.ps || !(dt > 0)) return;
    const w = normalizeWeather(weather);
    const p = weatherParticleParams(this.kind, w.strength);
    if (!p || p.rate <= 0) return;
    this.acc += p.rate * dt;
    const n = Math.floor(this.acc); this.acc -= n;
    if (n <= 0) return;
    const c = cameraPos || [0, 0, 0];
    this.ps.emit({ x: c[0], y: c[1] + p.height, z: c[2], count: n, speed: p.speed, spread: p.spread, direction: p.direction, life: p.life, size: p.size, color: hexToRgb(p.color), radius: p.radius });
  }
  dispose() { this._remove(); this.kind = null; }
}
