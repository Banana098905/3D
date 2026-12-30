/*
 * 基盤（Foundation）データと評価。
 *
 * テンプレートの棚ではなく、数値・曲線・色の変化・キーを調整して作るための土台。
 * scene の物として置ける component（Emitter / Beam / Clip / Constraint /
 * StateGraph / CameraRig）と、scene 全体の基盤（名前付き数値・入力・全体
 * タイムライン・ポスト・ミキサー・デバッグ・履歴）をここで定義する。
 * 描画と駆動は foundation-runtime.js（編集プレビュー / Play 共通）。
 * このファイルはエンジンにも DOM にも依存しない純粋関数だけなので Node で検証できる。
 */

export const FOUNDATION_COMPONENTS = ['Emitter', 'Beam', 'Clip', 'Constraint', 'StateGraph', 'CameraRig'];
export const FOUNDATION_LABEL = { Emitter: '発生器（エフェクト基盤）', Beam: 'ビーム（点と点）', Clip: 'クリップ（アニメーション基盤）', Constraint: '接続と制約', StateGraph: '状態と出来事', CameraRig: 'カメラ基盤' };

const num = (v, d, lo = -Infinity, hi = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v, d) => (v === undefined ? d : !!v);
const str = (v, d = '') => (typeof v === 'string' ? v : d);
const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v, d) => (HEX.test(v || '') ? v.toLowerCase() : d);
export function hexToRgb01(v) {
  const n = parseInt(String(v || '#ffffff').replace('#', ''), 16);
  return Number.isFinite(n) ? [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] : [1, 1, 1];
}
const vec3 = (v, d) => (Array.isArray(v) ? [num(v[0], d[0]), num(v[1], d[1]), num(v[2], d[2])] : d.slice());
const idOrNull = v => (typeof v === 'string' && v ? v : null);

/* ------------------------------------------------------------------ 曲線と色の変化 */
/** 曲線 = 点の列 [{t:0..1, v, e:'smooth'|'linear'|'step'}]。t は区間の進み。 */
export function normalizeCurve(points, fallback) {
  const src = Array.isArray(points) && points.length ? points : fallback;
  const out = src.map(p => ({ t: num(p && p.t, 0, 0, 1), v: num(p && p.v, 1), e: ['smooth', 'linear', 'step'].includes(p && p.e) ? p.e : 'smooth' }))
    .sort((a, b) => a.t - b.t);
  return out.length ? out : [{ t: 0, v: 1, e: 'smooth' }, { t: 1, v: 1, e: 'smooth' }];
}
export const defaultSizeCurve = () => [{ t: 0, v: 0.4, e: 'smooth' }, { t: 0.25, v: 1, e: 'smooth' }, { t: 1, v: 0.1, e: 'smooth' }];
export const defaultFadeCurve = () => [{ t: 0, v: 0, e: 'smooth' }, { t: 0.2, v: 1, e: 'smooth' }, { t: 0.8, v: 1, e: 'smooth' }, { t: 1, v: 0, e: 'smooth' }];
export const defaultFlatCurve = () => [{ t: 0, v: 1, e: 'smooth' }, { t: 1, v: 1, e: 'smooth' }];

export function sampleCurve(points, t) {
  const pts = normalizeCurve(points, defaultFlatCurve());
  const x = num(t, 0, 0, 1);
  if (x <= pts[0].t) return pts[0].v;
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i].t) {
      const a = pts[i - 1], b = pts[i], span = b.t - a.t;
      if (span <= 0) return b.v;
      let u = (x - a.t) / span;
      if (b.e === 'step') return x >= b.t ? b.v : a.v;
      if (b.e === 'smooth') u = u * u * (3 - 2 * u);
      return a.v + (b.v - a.v) * u;
    }
  }
  return pts[pts.length - 1].v;
}

/** 色グラデーション = [{t, color, alpha}]。 */
export function normalizeGradient(stops, fallback) {
  const src = Array.isArray(stops) && stops.length ? stops : fallback;
  const out = src.map(s => ({ t: num(s && s.t, 0, 0, 1), color: hex(s && s.color, '#ffffff'), alpha: num(s && s.alpha, 1, 0, 1) }))
    .sort((a, b) => a.t - b.t);
  return out.length ? out : [{ t: 0, color: '#ffffff', alpha: 1 }, { t: 1, color: '#ffffff', alpha: 0 }];
}
export const defaultGradient = () => [{ t: 0, color: '#fff3b0', alpha: 1 }, { t: 0.55, color: '#ff9a4d', alpha: 0.9 }, { t: 1, color: '#7a2d12', alpha: 0 }];
export function sampleGradient(stops, t) {
  const pts = normalizeGradient(stops, defaultGradient());
  const x = num(t, 0, 0, 1);
  if (x <= pts[0].t) return [...hexToRgb01(pts[0].color), pts[0].alpha];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i].t) {
      const a = pts[i - 1], b = pts[i], span = b.t - a.t, u = span > 0 ? (x - a.t) / span : 1;
      const ca = hexToRgb01(a.color), cb = hexToRgb01(b.color);
      return [ca[0] + (cb[0] - ca[0]) * u, ca[1] + (cb[1] - ca[1]) * u, ca[2] + (cb[2] - ca[2]) * u, a.alpha + (b.alpha - a.alpha) * u];
    }
  }
  const last = pts[pts.length - 1];
  return [...hexToRgb01(last.color), last.alpha];
}

/* ------------------------------------------------------------------ 式（名前付き数値） */
/*
 * 安全な式評価（eval なし）。四則演算・括弧・単項マイナス・関数
 * sin/cos/tan/abs/sqrt/min/max/clamp/lerp と、名前付き数値・time・pi を使える。
 * 例: "=power*2+sin(time)*0.5"（先頭の = は任意）。
 */
export function evalExpression(expr, values = {}, time = 0) {
  const src = String(expr || '').trim().replace(/^=/, '');
  if (!src) return { value: null, error: '式が空です' };
  let pos = 0;
  const peek = () => src[pos] || '';
  const skip = () => { while (src[pos] === ' ' || src[pos] === '\t') pos++; };
  const FUNCS = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan, abs: Math.abs, sqrt: v => Math.sqrt(Math.max(0, v)),
    min: Math.min, max: Math.max, clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    lerp: (a, b, t) => a + (b - a) * t, floor: Math.floor, ceil: Math.ceil, round: Math.round
  };
  function parseExpr() {
    let v = parseTerm();
    for (;;) { skip(); const c = peek(); if (c === '+') { pos++; v += parseTerm(); } else if (c === '-') { pos++; v -= parseTerm(); } else return v; }
  }
  function parseTerm() {
    let v = parseFactor();
    for (;;) {
      skip(); const c = peek();
      if (c === '*') { pos++; v *= parseFactor(); }
      else if (c === '/') { pos++; const d = parseFactor(); v = d === 0 ? 0 : v / d; }
      else if (c === '%') { pos++; const d = parseFactor(); v = d === 0 ? 0 : v % d; }
      else return v;
    }
  }
  function parseFactor() {
    skip();
    const c = peek();
    if (c === '-') { pos++; return -parseFactor(); }
    if (c === '+') { pos++; return parseFactor(); }
    if (c === '(') { pos++; const v = parseExpr(); skip(); if (peek() !== ')') throw new Error('括弧が閉じていません'); pos++; return v; }
    const numM = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(src.slice(pos));
    if (numM) { pos += numM[0].length; return parseFloat(numM[0]); }
    const idM = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(pos));
    if (idM) {
      const name = idM[0]; pos += name.length; skip();
      if (peek() === '(') {
        if (!FUNCS[name]) throw new Error('知らない関数: ' + name);
        pos++; const args = [];
        skip(); if (peek() !== ')') { args.push(parseExpr()); skip(); while (peek() === ',') { pos++; args.push(parseExpr()); skip(); } }
        if (peek() !== ')') throw new Error('関数の括弧が閉じていません'); pos++;
        return FUNCS[name](...args);
      }
      if (name === 'time') return time;
      if (name === 'pi') return Math.PI;
      if (Object.prototype.hasOwnProperty.call(values, name)) return values[name];
      throw new Error('知らない名前: ' + name);
    }
    throw new Error('式を読めません: ' + src.slice(pos, pos + 12));
  }
  try {
    const v = parseExpr(); skip();
    if (pos < src.length) return { value: null, error: '式の後ろに余分な文字: ' + src.slice(pos) };
    if (!Number.isFinite(v)) return { value: null, error: '式の結果が数値ではありません' };
    return { value: v, error: null };
  } catch (e) { return { value: null, error: e.message }; }
}

/** 名前付き数値 [{name,value,expr}] を依存順に評価する。循環はエラーとして返す。 */
export function resolveValues(list, time = 0) {
  const defs = new Map();
  for (const v of Array.isArray(list) ? list : []) if (v && typeof v.name === 'string' && v.name) defs.set(v.name, v);
  const out = {}, errors = {}, visiting = new Set();
  const resolve = name => {
    if (Object.prototype.hasOwnProperty.call(out, name)) return out[name];
    if (visiting.has(name)) { errors[name] = '循環しています: ' + name; return 0; }
    const def = defs.get(name); if (!def) return 0;
    visiting.add(name);
    let v = num(def.value, 0);
    if (def.expr) {
      // 依存する名前を先に解決する（式の中の識別子を拾う）
      for (const m of String(def.expr).matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) if (defs.has(m[0]) && m[0] !== name) resolve(m[0]);
      const r = evalExpression(def.expr, out, time);
      if (r.error) errors[name] = r.error; else v = r.value;
    }
    visiting.delete(name);
    out[name] = v;
    return v;
  };
  for (const name of defs.keys()) resolve(name);
  return { values: out, errors };
}

/* ------------------------------------------------------------------ キーとトラック */
export const TRACK_PROPERTIES = [
  ['position.x', '位置 X'], ['position.y', '位置 Y'], ['position.z', '位置 Z'],
  ['rotation.x', '回転 X (°)'], ['rotation.y', '回転 Y (°)'], ['rotation.z', '回転 Z (°)'],
  ['scale.x', '大きさ X'], ['scale.y', '大きさ Y'], ['scale.z', '大きさ Z'],
  ['material.color', 'マテリアルの色'], ['material.emissive', '発光の色'], ['material.opacity', '不透明度'],
  ['material.roughness', '粗さ'], ['material.metallic', '金属度'],
  ['light.intensity', '光の強さ'], ['light.color', '光の色'], ['camera.fov', '視野角'],
  ['emitter.rate', '発生数の倍率'], ['beam.width', 'ビーム太さの倍率'], ['visible', '表示 (0/1)']
];
export const isColorProperty = p => p === 'material.color' || p === 'material.emissive' || p === 'light.color';

export function normalizeKey(k, colorProp) {
  const src = k && typeof k === 'object' ? k : {};
  return {
    t: num(src.t, 0, 0),
    v: num(src.v, 0),
    c: hex(src.c, '#ffffff'),
    easeIn: num(src.easeIn, 0, -0.9, 4),
    easeOut: num(src.easeOut, 0, -0.9, 4),
    interp: ['smooth', 'linear', 'step'].includes(src.interp) ? src.interp : 'smooth',
    ...(colorProp ? {} : {})
  };
}
export function normalizeTrack(tr) {
  const src = tr && typeof tr === 'object' ? tr : {};
  const property = typeof src.property === 'string' && src.property ? src.property : 'position.y';
  const keys = (Array.isArray(src.keys) ? src.keys : []).map(k => normalizeKey(k, isColorProperty(property))).sort((a, b) => a.t - b.t);
  return { target: idOrNull(src.target), property, keys: keys.length ? keys : [normalizeKey({ t: 0, v: 0 }), normalizeKey({ t: 1, v: 1 })] };
}
export function normalizeClipEvent(ev) {
  const src = ev && typeof ev === 'object' ? ev : {};
  return {
    t: num(src.t, 0, 0), name: str(src.name, 'event'), sound: str(src.sound, ''),
    valueName: str(src.valueName, ''), value: num(src.value, 0),
    conditionName: str(src.conditionName, ''), conditionOp: ['>=', '<=', '>', '<', '=='].includes(src.conditionOp) ? src.conditionOp : '>=',
    conditionValue: num(src.conditionValue, 0)
  };
}
/** 緩急で区間の進み u (0..1) を歪める。easeIn/easeOut 0=一定、大きいほどゆっくり、マイナスで勢いよく。 */
export function easeU(u, easeIn = 0, easeOut = 0) {
  const x = Math.min(1, Math.max(0, u));
  if (x === 0 || x === 1) return x;
  const a = Math.pow(x, 1 + Math.max(-0.9, easeOut));
  const b = Math.pow(1 - x, 1 + Math.max(-0.9, easeIn));
  return a / (a + b);
}
/** トラックを時刻 t（秒）で評価する。数値プロパティは数値、色は [r,g,b]。 */
export function evalTrack(track, t) {
  const tr = normalizeTrack(track);
  const keys = tr.keys, color = isColorProperty(tr.property);
  const val = k => (color ? hexToRgb01(k.c) : k.v);
  if (t <= keys[0].t) return val(keys[0]);
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i].t) {
      const a = keys[i - 1], b = keys[i], span = b.t - a.t;
      if (span <= 0) return val(b);
      let u = (t - a.t) / span;
      if (b.interp === 'step') return u >= 1 ? val(b) : val(a);
      u = easeU(u, a.easeIn, b.easeOut);
      if (b.interp === 'smooth') u = u; // 緩急そのものが滑らかさ。追加の smoothstep は掛けない
      if (color) { const ca = val(a), cb = val(b); return [ca[0] + (cb[0] - ca[0]) * u, ca[1] + (cb[1] - ca[1]) * u, ca[2] + (cb[2] - ca[2]) * u]; }
      return a.v + (b.v - a.v) * u;
    }
  }
  return val(keys[keys.length - 1]);
}
/** クリップ/タイムラインの時刻を loop 方式で丸める。 */
export function wrapTime(t, duration, loop) {
  const d = Math.max(0.0001, num(duration, 1));
  if (loop === 'once') return Math.min(d, Math.max(0, t));
  if (loop === 'pingpong') { const m = ((t % (2 * d)) + 2 * d) % (2 * d); return m <= d ? m : 2 * d - m; }
  return ((t % d) + d) % d;
}

/* ------------------------------------------------------------------ component 既定値と正規化 */
export function defaultEmitterComponent() {
  return {
    enabled: true, name: '発生器', shape: 'point', target: null,
    rate: 40, rateExpr: '', burst: 0, burstInterval: 1, delay: 0, duration: 0,
    life: 1.4, lifeVar: 0.3, speed: 1.6, speedVar: 0.3, spread: 0.45, direction: [0, 1, 0],
    radius: 0.25, boxSize: [1, 1, 1], gravity: [0, -0.6, 0], drag: 0.25, wind: [0, 0, 0],
    vortex: 0, vortexAxis: [0, 1, 0], attractor: 0, attractorTarget: null, mass: 1,
    spin: 0, spinVar: 0, size: 0.14, sizeVar: 0.3, colorVar: 0.1, opacity: 1, glow: true,
    gradient: defaultGradient(), sizeCurve: defaultSizeCurve(), opacityCurve: defaultFadeCurve(), spinCurve: defaultFlatCurve(),
    image: null, alphaMode: 'blend', alphaTest: 0.5, capacity: 2000, localSpace: false
  };
}
export function normalizeEmitter(c) {
  const d = defaultEmitterComponent(), s = c && typeof c === 'object' ? c : {};
  return {
    enabled: bool(s.enabled, true), name: str(s.name, d.name),
    shape: ['point', 'sphere', 'box', 'cone', 'line'].includes(s.shape) ? s.shape : 'point',
    target: idOrNull(s.target),
    rate: num(s.rate, d.rate, 0, 100000), rateExpr: str(s.rateExpr, ''),
    burst: num(s.burst, 0, 0, 100000), burstInterval: num(s.burstInterval, 1, 0.01),
    delay: num(s.delay, 0, 0), duration: num(s.duration, 0, 0),
    life: num(s.life, d.life, 0.01), lifeVar: num(s.lifeVar, d.lifeVar, 0, 1),
    speed: num(s.speed, d.speed), speedVar: num(s.speedVar, d.speedVar, 0, 1),
    spread: num(s.spread, d.spread, 0), direction: vec3(s.direction, d.direction),
    radius: num(s.radius, d.radius, 0), boxSize: vec3(s.boxSize, d.boxSize),
    gravity: vec3(s.gravity, d.gravity), drag: num(s.drag, d.drag, 0), wind: vec3(s.wind, d.wind),
    vortex: num(s.vortex, 0), vortexAxis: vec3(s.vortexAxis, d.vortexAxis),
    attractor: num(s.attractor, 0), attractorTarget: idOrNull(s.attractorTarget),
    mass: num(s.mass, 1, 0.001), spin: num(s.spin, 0), spinVar: num(s.spinVar, 0, 0),
    size: num(s.size, d.size, 0.001), sizeVar: num(s.sizeVar, d.sizeVar, 0, 1),
    colorVar: num(s.colorVar, d.colorVar, 0, 1), opacity: num(s.opacity, 1, 0, 1), glow: bool(s.glow, true),
    gradient: normalizeGradient(s.gradient, d.gradient),
    sizeCurve: normalizeCurve(s.sizeCurve, d.sizeCurve),
    opacityCurve: normalizeCurve(s.opacityCurve, d.opacityCurve),
    spinCurve: normalizeCurve(s.spinCurve, d.spinCurve),
    image: idOrNull(s.image), alphaMode: s.alphaMode === 'cutout' ? 'cutout' : 'blend',
    alphaTest: num(s.alphaTest, 0.5, 0, 1), capacity: Math.round(num(s.capacity, 2000, 16, 20000)),
    localSpace: bool(s.localSpace, false)
  };
}

export function defaultBeamComponent() {
  return {
    enabled: true, name: 'ビーム', target: null, endOffset: [3, 0.4, 0], mids: [],
    width: 0.16, coreWidth: 0.45, taper: 0.55, sway: 0.06, swaySpeed: 3, jitter: 0.02, segments: 24,
    opacity: 0.9, glow: true, gradient: [{ t: 0, color: '#bfefff', alpha: 1 }, { t: 0.6, color: '#4da3ff', alpha: 0.95 }, { t: 1, color: '#1d4ed8', alpha: 0.85 }],
    widthCurve: [{ t: 0, v: 0.7, e: 'smooth' }, { t: 0.5, v: 1, e: 'smooth' }, { t: 1, v: 0.7, e: 'smooth' }],
    flowSpeed: 1.2, flowBands: 6, delay: 0, fadeIn: 0.12, life: 0, fadeOut: 0.25,
    image: null, alphaMode: 'blend', alphaTest: 0.5, endRate: 24
  };
}
export function normalizeBeam(c) {
  const d = defaultBeamComponent(), s = c && typeof c === 'object' ? c : {};
  return {
    enabled: bool(s.enabled, true), name: str(s.name, d.name), target: idOrNull(s.target),
    endOffset: vec3(s.endOffset, d.endOffset),
    mids: (Array.isArray(s.mids) ? s.mids : []).slice(0, 32).map(m => vec3(m, [0, 0, 0])),
    width: num(s.width, d.width, 0.001), coreWidth: num(s.coreWidth, d.coreWidth, 0, 1),
    taper: num(s.taper, d.taper, 0, 1), sway: num(s.sway, d.sway, 0), swaySpeed: num(s.swaySpeed, d.swaySpeed),
    jitter: num(s.jitter, d.jitter, 0), segments: Math.round(num(s.segments, 24, 2, 128)),
    opacity: num(s.opacity, d.opacity, 0, 1), glow: bool(s.glow, true),
    gradient: normalizeGradient(s.gradient, d.gradient), widthCurve: normalizeCurve(s.widthCurve, d.widthCurve),
    flowSpeed: num(s.flowSpeed, d.flowSpeed), flowBands: num(s.flowBands, d.flowBands, 0),
    delay: num(s.delay, 0, 0), fadeIn: num(s.fadeIn, d.fadeIn, 0), life: num(s.life, 0, 0), fadeOut: num(s.fadeOut, d.fadeOut, 0),
    image: idOrNull(s.image), alphaMode: s.alphaMode === 'cutout' ? 'cutout' : 'blend',
    alphaTest: num(s.alphaTest, 0.5, 0, 1), endRate: num(s.endRate, d.endRate, 0)
  };
}
/** ビームの出る/出ている/消える包絡 0..1。life=0 は出続け。 */
export function beamEnvelope(beam, t) {
  const b = normalizeBeam(beam);
  if (t < b.delay) return 0;
  const x = t - b.delay;
  if (b.fadeIn > 0 && x < b.fadeIn) return x / b.fadeIn;
  if (b.life > 0) {
    if (x >= b.life + b.fadeOut) return 0;
    if (x > b.life) return b.fadeOut > 0 ? 1 - (x - b.life) / b.fadeOut : 0;
  }
  return 1;
}

export function defaultClipComponent() {
  return {
    enabled: true, name: 'クリップ', duration: 2, loop: 'loop', speed: 1, weight: 1, autoplay: true, delay: 0,
    tracks: [{ target: null, property: 'position.y', keys: [{ t: 0, v: 0.5, c: '#ffffff', easeIn: 0, easeOut: 0, interp: 'smooth' }, { t: 1, v: 1.3, c: '#ffffff', easeIn: 0, easeOut: 0, interp: 'smooth' }, { t: 2, v: 0.5, c: '#ffffff', easeIn: 0, easeOut: 0, interp: 'smooth' }] }],
    events: []
  };
}
export function normalizeClip(c) {
  const d = defaultClipComponent(), s = c && typeof c === 'object' ? c : {};
  return {
    enabled: bool(s.enabled, true), name: str(s.name, d.name),
    duration: num(s.duration, d.duration, 0.01), loop: ['loop', 'once', 'pingpong'].includes(s.loop) ? s.loop : 'loop',
    speed: num(s.speed, 1), weight: num(s.weight, 1, 0), autoplay: bool(s.autoplay, true), delay: num(s.delay, 0, 0),
    tracks: (Array.isArray(s.tracks) ? s.tracks : d.tracks).slice(0, 64).map(normalizeTrack),
    events: (Array.isArray(s.events) ? s.events : []).slice(0, 128).map(normalizeClipEvent)
  };
}

export function defaultConstraintComponent() {
  return { enabled: true, name: '制約', type: 'attach', target: null, offset: [0, 1, 0], distance: 2, stiffness: 1, axis: 'y', min: [-3, 0, -3], max: [3, 4, 3] };
}
export function normalizeConstraint(c) {
  const d = defaultConstraintComponent(), s = c && typeof c === 'object' ? c : {};
  return {
    enabled: bool(s.enabled, true), name: str(s.name, d.name),
    type: ['attach', 'distance', 'lookAt', 'axis', 'range'].includes(s.type) ? s.type : 'attach',
    target: idOrNull(s.target), offset: vec3(s.offset, d.offset),
    distance: num(s.distance, d.distance, 0), stiffness: num(s.stiffness, 1, 0, 1),
    axis: ['x', 'y', 'z'].includes(s.axis) ? s.axis : 'y',
    min: vec3(s.min, d.min), max: vec3(s.max, d.max)
  };
}

export function defaultStateGraphComponent() {
  return {
    enabled: true, name: '状態グラフ', initial: '待つ',
    states: [
      { name: '待つ', clip: null, emitter: null, beam: null, setValues: [] },
      { name: '動く', clip: null, emitter: null, beam: null, setValues: [] }
    ],
    transitions: [{ from: '待つ', to: '動く', type: 'input', input: 'action', threshold: 0, op: '>=', valueName: '', delay: 0 }]
  };
}
export function normalizeStateGraph(c) {
  const d = defaultStateGraphComponent(), s = c && typeof c === 'object' ? c : {};
  const states = (Array.isArray(s.states) && s.states.length ? s.states : d.states).slice(0, 64).map(st => ({
    name: str(st && st.name, '状態'), clip: idOrNull(st && st.clip), emitter: idOrNull(st && st.emitter), beam: idOrNull(st && st.beam),
    setValues: (Array.isArray(st && st.setValues) ? st.setValues : []).slice(0, 32).map(v => ({ name: str(v && v.name, ''), value: num(v && v.value, 0) })).filter(v => v.name)
  }));
  return {
    enabled: bool(s.enabled, true), name: str(s.name, d.name),
    initial: states.some(st => st.name === s.initial) ? s.initial : states[0].name,
    states,
    transitions: (Array.isArray(s.transitions) ? s.transitions : []).slice(0, 128).map(tr => ({
      from: str(tr && tr.from, states[0].name), to: str(tr && tr.to, states[0].name),
      type: ['input', 'time', 'value', 'event'].includes(tr && tr.type) ? tr.type : 'input',
      input: str(tr && tr.input, 'action'), threshold: num(tr && tr.threshold, 0),
      op: ['>=', '<=', '>', '<', '=='].includes(tr && tr.op) ? tr.op : '>=',
      valueName: str(tr && tr.valueName, ''), delay: num(tr && tr.delay, 0, 0)
    }))
  };
}

export function defaultCameraRigComponent() {
  return { enabled: true, name: 'カメラ追従', follow: null, lookAt: null, distance: 7, yaw: 0.6, pitch: 0.35, offset: [0, 1.6, 0], lag: 0.18, shake: 0, shakeFreq: 9, fov: 50, weight: 1 };
}
export function normalizeCameraRig(c) {
  const d = defaultCameraRigComponent(), s = c && typeof c === 'object' ? c : {};
  return {
    enabled: bool(s.enabled, true), name: str(s.name, d.name),
    follow: idOrNull(s.follow), lookAt: idOrNull(s.lookAt),
    distance: num(s.distance, d.distance, 0.1), yaw: num(s.yaw, d.yaw), pitch: num(s.pitch, d.pitch, -1.5, 1.5),
    offset: vec3(s.offset, d.offset), lag: num(s.lag, d.lag, 0), shake: num(s.shake, 0, 0),
    shakeFreq: num(s.shakeFreq, d.shakeFreq, 0), fov: num(s.fov, d.fov, 5, 150), weight: num(s.weight, 1, 0)
  };
}

export const FOUNDATION_NORMALIZERS = { Emitter: normalizeEmitter, Beam: normalizeBeam, Clip: normalizeClip, Constraint: normalizeConstraint, StateGraph: normalizeStateGraph, CameraRig: normalizeCameraRig };
export const FOUNDATION_DEFAULTS = { Emitter: defaultEmitterComponent, Beam: defaultBeamComponent, Clip: defaultClipComponent, Constraint: defaultConstraintComponent, StateGraph: defaultStateGraphComponent, CameraRig: defaultCameraRigComponent };
export function defaultFoundationComponent(type) { const f = FOUNDATION_DEFAULTS[type]; if (!f) throw new Error('未知の基盤コンポーネント: ' + type); return f(); }
export function normalizeFoundationComponent(type, comp) { const f = FOUNDATION_NORMALIZERS[type]; return f ? f(comp) : comp; }

/** 複製・Prefab 化で entity 参照を付け替える（map に無い参照はそのまま残す）。 */
export function remapFoundationRefs(entity, map) {
  const C = entity && entity.components; if (!C) return;
  const remap = id => (id && map.has(id) ? map.get(id) : id);
  if (C.Emitter) { C.Emitter.target = remap(C.Emitter.target); C.Emitter.attractorTarget = remap(C.Emitter.attractorTarget); }
  if (C.Beam) C.Beam.target = remap(C.Beam.target);
  if (C.Clip) for (const tr of C.Clip.tracks || []) tr.target = remap(tr.target);
  if (C.Constraint) C.Constraint.target = remap(C.Constraint.target);
  if (C.StateGraph) for (const st of C.StateGraph.states || []) { st.clip = remap(st.clip); st.emitter = remap(st.emitter); st.beam = remap(st.beam); }
  if (C.CameraRig) { C.CameraRig.follow = remap(C.CameraRig.follow); C.CameraRig.lookAt = remap(C.CameraRig.lookAt); }
}

/* ------------------------------------------------------------------ scene 全体の基盤 */
export function defaultSceneFoundation() {
  return {
    version: 1, rev: 0, author: '',
    values: [{ name: 'power', value: 1, expr: '' }, { name: 'score', value: 0, expr: '' }],
    inputs: [{ name: 'action', key: 'Space', mode: 'pressed' }, { name: 'move', key: 'KeyW', mode: 'down' }],
    timeline: { enabled: false, duration: 6, loop: 'loop', autoplay: true, tracks: [], events: [] },
    post: { bloom: 0, vignette: 0, contrast: 1, saturation: 1, warm: 0 },
    mixer: { master: 1, maxVoices: 24, groups: [{ name: 'se', volume: 1, priority: 1, maxVoices: 16 }, { name: 'bgm', volume: 0.8, priority: 2, maxVoices: 2 }, { name: 'ambient', volume: 0.7, priority: 0, maxVoices: 8 }] },
    debug: { constraints: false, emitters: false, beams: false, camera: false, sound: false, joints: false },
    perf: { quality: 'medium', budgetMs: 16.7 },
    history: []
  };
}
export function normalizeSceneFoundation(f) {
  const d = defaultSceneFoundation(), s = f && typeof f === 'object' ? f : {};
  const tl = s.timeline && typeof s.timeline === 'object' ? s.timeline : {};
  const post = s.post && typeof s.post === 'object' ? s.post : {};
  const mixer = s.mixer && typeof s.mixer === 'object' ? s.mixer : {};
  const debug = s.debug && typeof s.debug === 'object' ? s.debug : {};
  const perf = s.perf && typeof s.perf === 'object' ? s.perf : {};
  const out = {
    ...s, // 未知フィールドは捨てない
    version: 1, rev: Math.round(num(s.rev, 0, 0)), author: str(s.author, ''),
    values: (Array.isArray(s.values) ? s.values : d.values).slice(0, 128)
      .map(v => ({ name: str(v && v.name, ''), value: num(v && v.value, 0), expr: str(v && v.expr, '') })).filter(v => /^[A-Za-z_][A-Za-z0-9_]*$/.test(v.name)),
    inputs: (Array.isArray(s.inputs) ? s.inputs : d.inputs).slice(0, 64)
      .map(i => ({ name: str(i && i.name, ''), key: str(i && i.key, 'Space'), mode: ['down', 'pressed', 'long', 'double'].includes(i && i.mode) ? i.mode : 'pressed' })).filter(i => i.name),
    timeline: {
      enabled: bool(tl.enabled, false), duration: num(tl.duration, 6, 0.01),
      loop: ['loop', 'once', 'pingpong'].includes(tl.loop) ? tl.loop : 'loop', autoplay: bool(tl.autoplay, true),
      tracks: (Array.isArray(tl.tracks) ? tl.tracks : []).slice(0, 64).map(normalizeTrack),
      events: (Array.isArray(tl.events) ? tl.events : []).slice(0, 128).map(normalizeClipEvent)
    },
    post: { bloom: num(post.bloom, 0, 0, 3), vignette: num(post.vignette, 0, 0, 1), contrast: num(post.contrast, 1, 0, 3), saturation: num(post.saturation, 1, 0, 3), warm: num(post.warm, 0, -1, 1) },
    mixer: {
      master: num(mixer.master, 1, 0, 2), maxVoices: Math.round(num(mixer.maxVoices, 24, 1, 256)),
      groups: (Array.isArray(mixer.groups) && mixer.groups.length ? mixer.groups : d.mixer.groups).slice(0, 32)
        .map(g => ({ name: str(g && g.name, 'se'), volume: num(g && g.volume, 1, 0, 2), priority: num(g && g.priority, 0), maxVoices: Math.round(num(g && g.maxVoices, 16, 1, 256)) }))
    },
    debug: { constraints: bool(debug.constraints, false), emitters: bool(debug.emitters, false), beams: bool(debug.beams, false), camera: bool(debug.camera, false), sound: bool(debug.sound, false), joints: bool(debug.joints, false) },
    perf: { quality: ['low', 'medium', 'high', 'ultra'].includes(perf.quality) ? perf.quality : 'medium', budgetMs: num(perf.budgetMs, 16.7, 1) },
    history: (Array.isArray(s.history) ? s.history : []).slice(-200)
      .map(hst => ({ rev: Math.round(num(hst && hst.rev, 0)), author: str(hst && hst.author, ''), path: str(hst && hst.path, ''), summary: str(hst && hst.summary, ''), at: num(hst && hst.at, 0) }))
  };
  return out;
}

/** 入力の判定（純粋関数）。state は {downSince,lastTap,count} を持ち回る。 */
export function inputTriggered(mode, isDown, wasDown, nowMs, state) {
  const st = state || {};
  if (mode === 'down') return !!isDown;
  if (mode === 'pressed') return !!isDown && !wasDown;
  if (mode === 'long') return !!isDown && st.downSince !== undefined && nowMs - st.downSince >= 500 && !st.longFired;
  if (mode === 'double') return !!isDown && !wasDown && st.lastTap !== undefined && nowMs - st.lastTap <= 350;
  return false;
}

/** 2関節IK（平面）。長さ l1/l2、目標距離 d から肘の角度を返す。届かない時は reachable:false。 */
export function solveTwoBone(l1, l2, d) {
  const a = Math.max(0.0001, l1), b = Math.max(0.0001, l2);
  const dist = Math.min(a + b - 0.0001, Math.max(Math.abs(a - b) + 0.0001, Math.abs(d)));
  const cosElbow = Math.min(1, Math.max(-1, (a * a + b * b - dist * dist) / (2 * a * b)));
  const elbow = Math.PI - Math.acos(cosElbow); // 曲げ角（0=まっすぐ）
  const cosShoulder = Math.min(1, Math.max(-1, (a * a + dist * dist - b * b) / (2 * a * dist)));
  return { reachable: Math.abs(d) <= a + b && Math.abs(d) >= Math.abs(a - b), elbowDeg: elbow * 180 / Math.PI, shoulderDeg: Math.acos(cosShoulder) * 180 / Math.PI, error: Math.max(0, Math.abs(d) - (a + b)) };
}

/** 重さの内訳（見積もり。実GPU計測ではないことを呼び出し側で明記する）。 */
export function perfReport(doc) {
  const rows = { entities: 0, meshes: 0, scatterInstances: 0, emitters: 0, particlesCapacity: 0, beams: 0, clips: 0, lights: 0, shadowLights: 0, rigidBodies: 0, joints: 0, terrains: 0, screenUI: 0 };
  for (const e of Object.values((doc && doc.entities) || {})) {
    rows.entities++;
    const C = e.components || {};
    if (C.Mesh) rows.meshes++;
    if (C.Scatter) rows.scatterInstances += Math.max(0, C.Scatter.count || 0);
    if (C.Emitter) { rows.emitters++; rows.particlesCapacity += normalizeEmitter(C.Emitter).capacity; }
    if (C.Particles) rows.particlesCapacity += Math.max(0, C.Particles.capacity || 0);
    if (C.Beam) rows.beams++;
    if (C.Clip) rows.clips++;
    if (C.Light) { rows.lights++; if (C.Light.castShadow) rows.shadowLights++; }
    if (C.RigidBody) rows.rigidBodies++;
    if (C.Joint) rows.joints++;
    if (C.Terrain) rows.terrains++;
    if (C.ScreenUI) rows.screenUI++;
  }
  rows.drawCallsEstimate = rows.meshes + rows.emitters + rows.beams * 2 + rows.terrains + (rows.scatterInstances ? 1 : 0);
  return rows;
}

/** 保存差分: 2つのJSON値の違いをパス単位で返す。 */
export function deepDiff(a, b, path = '', out = [], limit = 200) {
  if (out.length >= limit) return out;
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  const bothObj = a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b);
  if (!bothObj) { out.push({ path: path || '(root)', before: a, after: b }); return out; }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) deepDiff(a[k], b[k], path ? path + '.' + k : k, out, limit);
  return out;
}
