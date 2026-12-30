/*
 * 音: 音源ファイルなしで使える内蔵の音（クリック・水・泡・成功など）。
 *
 * - データは既存の Audio コンポーネントを拡張した形:
 *   { asset, builtin, volume, loop, repeatInterval, pitch, playOnStart, spatial }
 *   asset（音声ファイルのアセット）があればそちらを優先し、無ければ builtin の内蔵音を鳴らす。
 *   repeatInterval > 0 かつ loop のとき、その秒数ごとに鳴らし直す（短い音の繰り返し用）。
 *   水のような環境音は loop でそのまま途切れなく繰り返す。
 * - 内蔵音は波形をその場で合成する（ファイル不要）。synthesizeSamples は純粋関数で
 *   Node でテストできる。Play / 単体 HTML ではエンジンの AudioSystem へ
 *   バッファとして登録して鳴らす（3D 定位・一時停止はエンジン側の仕組みに乗る）。
 * - このファイル自体はエンジンに依存しない。
 */

const K = (id, name, icon, color, o) => ({ id, name, icon, color, duration: 0.3, peak: 0.7, ambient: false, ...o });

/** 内蔵の音の種類。ambient はループ再生向き（途切れなく繰り返せる波形）。 */
export const SOUND_KINDS = [
  K('click', 'クリック', 'select', '#9fd8ff', { duration: 0.08, peak: 0.55 }),
  K('pop', 'ポップ', 'sphere', '#ffc4e1', { duration: 0.14, peak: 0.7 }),
  K('bubble', '泡', 'bubbles', '#bfefff', { duration: 0.4, peak: 0.6 }),
  K('water', '水の音', 'droplet', '#7fd4e8', { duration: 2.4, peak: 0.4, ambient: true }),
  K('splash', '水しぶき', 'droplet', '#6fc3df', { duration: 0.65, peak: 0.75 }),
  K('success', '成功', 'check', '#a8e6a1', { duration: 0.55, peak: 0.65 }),
  K('chime', 'チャイム', 'glow', '#ffe9a8', { duration: 1, peak: 0.55 }),
  K('jump', 'ジャンプ', 'arrow-up', '#ffd28f', { duration: 0.28, peak: 0.6 }),
];
export const SOUND_KIND_IDS = SOUND_KINDS.map(k => k.id);
export const soundKind = id => SOUND_KINDS.find(k => k.id === id) || null;

export const BUILTIN_SOUND_PREFIX = 'builtin:';
export const builtinSoundName = id => BUILTIN_SOUND_PREFIX + id;
export const isBuiltinSoundName = name => typeof name === 'string' && name.startsWith(BUILTIN_SOUND_PREFIX) && !!soundKind(name.slice(BUILTIN_SOUND_PREFIX.length));

const clamp = (v, lo, hi, def) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);

/** Audio コンポーネントを安全な形に整える。未知の内蔵音は null（無音）に落とす。 */
export function normalizeAudio(comp) {
  const c = comp && typeof comp === 'object' ? comp : {};
  return {
    asset: typeof c.asset === 'string' && c.asset ? c.asset : null,
    builtin: soundKind(c.builtin) ? c.builtin : null,
    volume: clamp(c.volume === undefined ? 1 : c.volume, 0, 2, 1),
    loop: !!c.loop,
    repeatInterval: clamp(c.repeatInterval === undefined ? 0 : c.repeatInterval, 0, 60, 0),
    pitch: clamp(c.pitch === undefined ? 1 : c.pitch, 0.5, 2, 1),
    playOnStart: c.playOnStart !== false,
    spatial: c.spatial !== false,
    group: typeof c.group === 'string' && c.group ? c.group : 'se',
    trimStart: clamp(c.trimStart === undefined ? 0 : c.trimStart, 0, 3600, 0),
    trimEnd: clamp(c.trimEnd === undefined ? 0 : c.trimEnd, 0, 3600, 0),
    fadeIn: clamp(c.fadeIn === undefined ? 0 : c.fadeIn, 0, 60, 0),
    fadeOut: clamp(c.fadeOut === undefined ? 0 : c.fadeOut, 0, 60, 0),
    pitchVar: clamp(c.pitchVar === undefined ? 0 : c.pitchVar, 0, 1, 0),
    range: clamp(c.range === undefined ? 8 : c.range, 0.1, 1000, 8),
    priority: clamp(c.priority === undefined ? 0 : c.priority, -100, 100, 0),
    volumeCurve: (Array.isArray(c.volumeCurve) && c.volumeCurve.length ? c.volumeCurve : [{ t: 0, v: 1, e: 'smooth' }, { t: 1, v: 1, e: 'smooth' }])
      .map(pt => ({ t: clamp(pt && pt.t, 0, 1, 0), v: clamp(pt && pt.v, 0, 2, 1), e: ['smooth', 'linear', 'step'].includes(pt && pt.e) ? pt.e : 'smooth' }))
      .sort((a, b) => a.t - b.t),
  };
}
export function defaultAudioComponent() {
  return { asset: null, builtin: null, volume: 1, loop: false, repeatInterval: 0, pitch: 1, playOnStart: true, spatial: true, group: 'se', trimStart: 0, trimEnd: 0, fadeIn: 0, fadeOut: 0, pitchVar: 0, range: 8, priority: 0, volumeCurve: [{ t: 0, v: 1, e: 'smooth' }, { t: 1, v: 1, e: 'smooth' }] };
}
/** その Audio が実際に鳴らすもの: 音声ファイル優先、無ければ内蔵音、どちらも無ければ null。 */
export function audioSource(comp) {
  const a = normalizeAudio(comp);
  if (a.asset) return { type: 'asset', id: a.asset };
  if (a.builtin) return { type: 'builtin', id: a.builtin, name: builtinSoundName(a.builtin) };
  return null;
}

/* ------------------------------------------------------------------ 波形の合成（純粋関数） */
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const TAU = Math.PI * 2;

/** 周波数が f0→f1 へ滑るサイン波を out の start 秒から足す。 */
function tone(out, sr, start, dur, f0, f1, amp, decay = 3) {
  const a = Math.floor(start * sr), n = Math.floor(dur * sr);
  let phase = 0;
  for (let i = 0; i < n && a + i < out.length; i++) {
    const t = i / sr, u = i / n;
    const f = f0 * Math.pow(f1 / f0, u);
    phase += TAU * f / sr;
    const env = Math.min(1, t * 200) * Math.exp(-decay * u);
    out[a + i] += Math.sin(phase) * amp * env;
  }
}
/** ノイズを out の start 秒から足す。cutoff はローパスの強さ（小さいほどこもる）。 */
function noise(out, sr, start, dur, amp, cutoff, rand, decay = 3, fadeIn = 0.005) {
  const a = Math.floor(start * sr), n = Math.floor(dur * sr);
  let lp = 0, prev = 0;
  for (let i = 0; i < n && a + i < out.length; i++) {
    const t = i / sr, u = i / n;
    const white = rand() * 2 - 1;
    lp += cutoff * (white - lp);
    const hp = white - prev; prev = white;
    const env = Math.min(1, t / fadeIn) * Math.exp(-decay * u);
    out[a + i] += (lp * 1.6 + hp * 0.25) * amp * env;
  }
}

/**
 * 内蔵音の波形（モノラル Float32Array）を合成する。同じ種類は毎回同じ波形。
 * ambient（水）は末尾と先頭がつながるようクロスフェードしてあるのでループで途切れない。
 */
export function synthesizeSamples(kindId, sampleRate = 44100) {
  const kind = soundKind(kindId) || SOUND_KINDS[0];
  const sr = sampleRate > 0 ? sampleRate : 44100;
  const len = Math.max(1, Math.round(kind.duration * sr));
  const fade = kind.ambient ? Math.min(len >> 2, Math.round(0.3 * sr)) : 0;
  const out = new Float32Array(len + fade);
  const rand = rng(0x9e3779b9 ^ (SOUND_KIND_IDS.indexOf(kind.id) + 1) * 0x85ebca6b);
  switch (kind.id) {
    case 'click':
      tone(out, sr, 0, 0.06, 1900, 950, 0.7, 5);
      noise(out, sr, 0, 0.03, 0.35, 0.9, rand, 6, 0.001);
      break;
    case 'pop':
      tone(out, sr, 0, 0.13, 520, 170, 0.9, 3.5);
      break;
    case 'bubble':
      tone(out, sr, 0, 0.22, 320, 880, 0.65, 2.2);
      tone(out, sr, 0.13, 0.2, 420, 1050, 0.45, 2.2);
      tone(out, sr, 0.24, 0.16, 520, 1250, 0.3, 2.2);
      break;
    case 'water': {
      // こもったノイズに、整数周期のうねりを付ける（ループで位相が合う）
      let lp = 0, lp2 = 0;
      for (let i = 0; i < out.length; i++) {
        const white = rand() * 2 - 1;
        lp += 0.08 * (white - lp); lp2 += 0.02 * (lp - lp2);
        const u = (i % len) / len;
        const swell = 0.75 + 0.25 * Math.sin(TAU * 2 * u) * Math.sin(TAU * 3 * u + 1.3);
        out[i] = (lp * 1.4 + lp2 * 2.2) * swell;
      }
      break;
    }
    case 'splash':
      noise(out, sr, 0, 0.6, 0.85, 0.35, rand, 2.6, 0.01);
      tone(out, sr, 0.02, 0.3, 700, 240, 0.25, 3);
      break;
    case 'success':
      tone(out, sr, 0, 0.32, 659.25, 659.25, 0.55, 2.4);
      tone(out, sr, 0.11, 0.34, 783.99, 783.99, 0.55, 2.4);
      tone(out, sr, 0.22, 0.33, 1046.5, 1046.5, 0.6, 2.2);
      break;
    case 'chime':
      tone(out, sr, 0, 0.95, 1318.5, 1318.5, 0.55, 3.2);
      tone(out, sr, 0, 0.7, 1975.5, 1975.5, 0.28, 3.6);
      tone(out, sr, 0.02, 0.5, 2637, 2637, 0.14, 4);
      break;
    case 'jump':
      tone(out, sr, 0, 0.26, 300, 840, 0.7, 1.4);
      tone(out, sr, 0, 0.26, 600, 1680, 0.18, 1.8);
      break;
    default:
      tone(out, sr, 0, 0.2, 880, 880, 0.6, 3);
  }
  // ループ用クロスフェード: 余分に作った末尾を先頭へ混ぜて、継ぎ目を消す
  const result = new Float32Array(len);
  result.set(out.subarray(0, len));
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    result[i] = result[i] * w + out[len + i] * (1 - w);
  }
  // ピークを種類ごとの上限にそろえる（割れない・小さすぎない）
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(result[i]));
  if (peak > 0) { const g = kind.peak / peak; for (let i = 0; i < len; i++) result[i] *= g; }
  return result;
}

/** AudioContext 上に内蔵音のバッファを作る。 */
export function makeBuiltinBuffer(ctx, kindId) {
  const samples = synthesizeSamples(kindId, ctx.sampleRate || 44100);
  const buf = ctx.createBuffer(1, samples.length, ctx.sampleRate || 44100);
  if (buf.copyToChannel) buf.copyToChannel(samples, 0);
  else buf.getChannelData(0).set(samples);
  return buf;
}

/**
 * エンジンの AudioSystem へ内蔵音を登録する（まだ無いものだけ）。
 * 戻り値は登録した種類 id の配列。音声が使えない環境では空配列。
 */
export function registerBuiltinSounds(audio, kindIds = SOUND_KIND_IDS) {
  const done = [];
  if (!audio || !audio.supported || !audio.ctx || typeof audio.add !== 'function') return done;
  for (const id of kindIds) {
    if (!soundKind(id)) continue;
    const name = builtinSoundName(id);
    if (typeof audio.has === 'function' && audio.has(name)) continue;
    try { audio.add(name, makeBuiltinBuffer(audio.ctx, id)); done.push(id); } catch (_) { /* 登録できない環境では無音のまま */ }
  }
  return done;
}

/**
 * 短い音の繰り返し再生（repeatInterval 用）。
 * play は 1 回鳴らす関数。タイマーは差し替え可能（テスト用）。
 */
export class SoundRepeater {
  constructor({ setIntervalFn, clearIntervalFn } = {}) {
    this._set = setIntervalFn || ((fn, ms) => setInterval(fn, ms));
    this._clear = clearIntervalFn || (id => clearInterval(id));
    this.timers = new Map();
  }
  /** intervalSec 秒ごとに play を呼ぶ。最初の 1 回は呼び出し側で鳴らす想定。 */
  start(key, intervalSec, play) {
    this.stop(key);
    if (!(intervalSec > 0)) return false;
    this.timers.set(key, this._set(play, Math.round(intervalSec * 1000)));
    return true;
  }
  stop(key) { const t = this.timers.get(key); if (t !== undefined) { this._clear(t); this.timers.delete(key); } }
  stopAll() { for (const key of Array.from(this.timers.keys())) this.stop(key); }
  get size() { return this.timers.size; }
}

/* ------------------------------------------------------------------ Inspector の試聴 */
let previewCtx = null, previewSrc = null;
/** 内蔵音をその場で試聴する（編集画面用）。鳴らせたら true。 */
export function playBuiltinPreview(kindId, volume = 1) {
  const AC = typeof AudioContext !== 'undefined' ? AudioContext : (typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null);
  if (!AC || !soundKind(kindId)) return false;
  try {
    if (!previewCtx) previewCtx = new AC();
    if (previewCtx.state === 'suspended') previewCtx.resume();
    if (previewSrc) { try { previewSrc.stop(); } catch (_) { /* 再生済み */ } }
    const src = previewCtx.createBufferSource();
    src.buffer = makeBuiltinBuffer(previewCtx, kindId);
    const g = previewCtx.createGain();
    g.gain.value = clamp(volume, 0, 1, 1);
    src.connect(g); g.connect(previewCtx.destination);
    src.start();
    previewSrc = src;
    return true;
  } catch (_) { return false; }
}
