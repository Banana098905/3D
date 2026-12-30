/*
 * 置ける地形（Terrain コンポーネント）: 1 辺 size m の正方形パッチを、筆で盛る・削る・平らにする・なめらかにする。
 *
 *  - 高さは (resolution+1) x (resolution+1) の格子（行 = z、列 = x、どちらも -size/2 から +size/2）。
 *    heights が唯一の保存データで、プロジェクト保存・シーンコード（JSON/AI連携）・単体 HTML にそのまま入る。
 *  - 見た目は scene-builder.js がこのモジュールの terrainGeometryData() から作る（編集 / Play / 単体 HTML 共通）。
 *    高さと傾斜で頂点色を付ける（低い所は砂・土、平らな所は草、急な所と高い所は岩、とても高い所は雪）。
 *    周りには側面（スカート）を付けるので、置いた島／ジオラマのように見える。
 *  - Play の当たり判定は physics-builder.js がエンジンの高さ場（heightfield）で登録する。
 *    高さ場は軸平行のみ対応なので、回転・縦横で違う拡大では当たり判定が見た目とずれる（Inspector に注記）。
 *  - シーン全体の大きなストリーミング地形（scene.terrain / Terrain メニュー）とは別物で、併用できる。
 *    こちらは置いた場所だけの小さな地形で、何個でも置ける。
 */

export const TERRAIN_BRUSH_MODES = [
  { id: 'raise', name: '盛る', icon: 'terrain-raise' },
  { id: 'lower', name: '削る', icon: 'terrain-lower' },
  { id: 'flatten', name: '平らにする', icon: 'terrain-flatten' },
  { id: 'smooth', name: 'なめらかに', icon: 'terrain-smooth' }
];
export const TERRAIN_BRUSH_MODE_IDS = TERRAIN_BRUSH_MODES.map(m => m.id);
export const TERRAIN_PRESETS = [
  { id: 'flat', name: '平ら' },
  { id: 'hills', name: 'なだらかな丘' },
  { id: 'island', name: '島' },
  { id: 'valley', name: '谷' }
];
export const TERRAIN_RESOLUTIONS = [16, 24, 32, 48, 64];
export const TERRAIN_HEIGHT_MIN = -6;
export const TERRAIN_HEIGHT_MAX = 12;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finite = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const smoothstep = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

/** 形の見本の高さを作る。u/v は -1..1（中心が 0）。端は 0 に寄せて地面となじませる（島は端を沈める）。 */
export function generateTerrainHeights(kind, resolution) {
  const n = Math.max(2, Math.round(resolution)), w = n + 1, out = new Array(w * w);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const u = i / n * 2 - 1, v = j / n * 2 - 1, r = Math.hypot(u, v);
    let h = 0;
    if (kind === 'hills') {
      h = 1.15 * Math.exp(-((u + 0.35) ** 2 + (v - 0.2) ** 2) / 0.32)
        + 0.8 * Math.exp(-((u - 0.45) ** 2 + (v + 0.35) ** 2) / 0.22)
        + 0.35 * Math.sin(u * 3.1) * Math.cos(v * 2.6);
      h *= smoothstep((1.05 - Math.max(Math.abs(u), Math.abs(v))) / 0.35);
    } else if (kind === 'island') {
      h = 2.1 * Math.exp(-(r * r) / 0.55) + 0.45 * Math.sin(u * 4.2 + 1.3) * Math.cos(v * 3.7) * Math.exp(-(r * r) / 0.8) - 0.55 * smoothstep((r - 0.72) / 0.45);
    } else if (kind === 'valley') {
      h = 1.7 * smoothstep((Math.abs(u) - 0.18) / 0.75) + 0.3 * Math.sin(v * 3.4) * smoothstep((Math.abs(u) - 0.3) / 0.6);
      h *= 0.35 + 0.65 * smoothstep((1.05 - Math.abs(v)) / 0.3);
    }
    out[j * w + i] = Math.round(clamp(h, TERRAIN_HEIGHT_MIN, TERRAIN_HEIGHT_MAX) * 1000) / 1000;
  }
  return out;
}

export function defaultTerrainLayers() {
  return [
    { name: '浜・土', color: '#d9c08a', heightMin: -6, heightMax: 0.25, slopeMin: 0, slopeMax: 2, weight: 1 },
    { name: '草', color: '#5f9e4e', heightMin: 0.1, heightMax: 3.2, slopeMin: 0, slopeMax: 0.8, weight: 1 },
    { name: '岩', color: '#8d8d94', heightMin: -6, heightMax: 12, slopeMin: 0.55, slopeMax: 9, weight: 1 },
    { name: '雪', color: '#f2f5f7', heightMin: 5.2, heightMax: 12, slopeMin: 0, slopeMax: 0.9, weight: 1 }
  ];
}
export function defaultTerrainWater() {
  return { enabled: false, level: 0.1, color: '#286f91', opacity: 0.75 };
}
function normalizeTerrainLayers(layers) {
  if (!Array.isArray(layers) || !layers.length) return defaultTerrainLayers();
  return layers.slice(0, 16).map((l, i) => {
    const src = l && typeof l === 'object' ? l : {};
    return {
      name: typeof src.name === 'string' && src.name ? src.name : 'レイヤー' + (i + 1),
      color: /^#[0-9a-fA-F]{6}$/.test(src.color || '') ? src.color.toLowerCase() : '#8d8d94',
      heightMin: clamp(finite(src.heightMin, -6), TERRAIN_HEIGHT_MIN, TERRAIN_HEIGHT_MAX),
      heightMax: clamp(finite(src.heightMax, 12), TERRAIN_HEIGHT_MIN, TERRAIN_HEIGHT_MAX),
      slopeMin: clamp(finite(src.slopeMin, 0), 0, 99), slopeMax: clamp(finite(src.slopeMax, 9), 0, 99),
      weight: clamp(finite(src.weight, 1), 0, 100)
    };
  });
}
function normalizeTerrainWater(w) {
  const src = w && typeof w === 'object' ? w : {};
  return {
    enabled: !!src.enabled,
    level: clamp(finite(src.level, 0.1), TERRAIN_HEIGHT_MIN, TERRAIN_HEIGHT_MAX),
    color: /^#[0-9a-fA-F]{6}$/.test(src.color || '') ? src.color.toLowerCase() : '#286f91',
    opacity: clamp(finite(src.opacity, 0.75), 0, 1)
  };
}
export function defaultTerrainComponent() {
  const resolution = 32;
  return {
    size: 24, resolution,
    heights: generateTerrainHeights('hills', resolution),
    brush: { mode: 'raise', radius: 3, strength: 0.35, targetHeight: 0 },
    layers: defaultTerrainLayers(),
    water: defaultTerrainWater(),
    generation: { seed: 1, frequency: 1, amplitude: 1, octaves: 4 }
  };
}

function normalizeBrush(b) {
  const src = b && typeof b === 'object' ? b : {};
  return {
    mode: TERRAIN_BRUSH_MODE_IDS.includes(src.mode) ? src.mode : 'raise',
    radius: clamp(finite(src.radius, 3), 0.25, 100),
    strength: clamp(finite(src.strength, 0.35), 0.01, 3),
    targetHeight: clamp(finite(src.targetHeight, 0), TERRAIN_HEIGHT_MIN, TERRAIN_HEIGHT_MAX)
  };
}

function normalizeGeneration(g) {
  const src = g && typeof g === 'object' ? g : {};
  return { seed: Math.round(finite(src.seed, 1)), frequency: clamp(finite(src.frequency, 1), 0.01, 100), amplitude: clamp(finite(src.amplitude, 1), 0, 100), octaves: Math.round(clamp(finite(src.octaves, 4), 1, 10)) };
}
/** 生成条件から高さを作り直す（決定的）。生成は初期値の出口で、彫刻した高さは上書きされる。 */
export function generateHeightsFromGeneration(generation, resolution) {
  const g = normalizeGeneration(generation), n = Math.max(2, Math.round(resolution)), w = n + 1, out = new Array(w * w);
  let s = (g.seed * 2654435761) >>> 0 || 1;
  const rand = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const grids = [];
  for (let o = 0; o < g.octaves; o++) {
    const cells = Math.max(2, Math.round(3 * Math.pow(2, o) * g.frequency));
    const grid = new Float32Array((cells + 1) * (cells + 1));
    for (let i = 0; i < grid.length; i++) grid[i] = rand() * 2 - 1;
    grids.push({ cells, grid, amp: Math.pow(0.55, o) });
  }
  const sample = (grid, cells, u, v) => {
    const x = u * cells, z = v * cells, i = Math.min(cells - 1, Math.floor(x)), j = Math.min(cells - 1, Math.floor(z));
    const fx = x - i, fz = z - j, sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz), wdt = cells + 1;
    const a = grid[j * wdt + i], b = grid[j * wdt + i + 1], c = grid[(j + 1) * wdt + i], d = grid[(j + 1) * wdt + i + 1];
    return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
  };
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const u = i / n, v = j / n;
    let h = 0, norm = 0;
    for (const gr of grids) { h += sample(gr.grid, gr.cells, u, v) * gr.amp; norm += gr.amp; }
    const edge = smoothstep((1.02 - Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)) * 2) / 0.3);
    out[j * w + i] = Math.round(clamp(h / (norm || 1) * 2.2 * g.amplitude * edge, TERRAIN_HEIGHT_MIN, TERRAIN_HEIGHT_MAX) * 1000) / 1000;
  }
  return out;
}

/** 格子の解像度を変えて高さを移し替える（双線形）。 */
export function resampleHeights(heights, fromResolution, toResolution) {
  const from = Math.max(2, Math.round(fromResolution)), to = Math.max(2, Math.round(toResolution));
  if (from === to && heights.length === (from + 1) * (from + 1)) return heights.slice();
  const sample = (u, v) => { // u/v: 0..1
    const x = clamp(u, 0, 1) * from, z = clamp(v, 0, 1) * from;
    const i = Math.min(from - 1, Math.floor(x)), j = Math.min(from - 1, Math.floor(z)), fx = x - i, fz = z - j, w = from + 1;
    const a = heights[j * w + i], b = heights[j * w + i + 1], c = heights[(j + 1) * w + i], d = heights[(j + 1) * w + i + 1];
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  };
  const out = new Array((to + 1) * (to + 1));
  for (let j = 0; j <= to; j++) for (let i = 0; i <= to; i++) out[j * (to + 1) + i] = Math.round(sample(i / to, j / to) * 1000) / 1000;
  return out;
}

/**
 * 厳密な検証（シーンコード取り込み用）。不正なら null。
 * heights の個数が (resolution+1)^2 と合わないものは受け付けない（黙って形を変えない）。
 */
export function sanitizeTerrainComponent(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  const resolution = c.resolution;
  if (!Number.isInteger(resolution) || resolution < 2 || resolution > 128) return null;
  if (typeof c.size !== 'number' || !Number.isFinite(c.size) || c.size <= 0 || c.size > 1000) return null;
  if (!Array.isArray(c.heights) || c.heights.length !== (resolution + 1) * (resolution + 1)) return null;
  if (!c.heights.every(v => typeof v === 'number' && Number.isFinite(v))) return null;
  if (c.brush !== undefined && (!c.brush || typeof c.brush !== 'object' || (c.brush.mode !== undefined && !TERRAIN_BRUSH_MODE_IDS.includes(c.brush.mode)))) return null;
  return {
    size: c.size, resolution,
    heights: c.heights.map(v => clamp(v, TERRAIN_HEIGHT_MIN, TERRAIN_HEIGHT_MAX)),
    brush: normalizeBrush(c.brush),
    layers: normalizeTerrainLayers(c.layers),
    water: normalizeTerrainWater(c.water),
    generation: normalizeGeneration(c.generation)
  };
}

/** 読み込み時の修復用。壊れていても必ず使える形にして返す（個数が合えば移し替え、合わなければ平ら）。 */
export function normalizeTerrainComponent(c) {
  const ok = sanitizeTerrainComponent(c);
  if (ok) return ok;
  const src = c && typeof c === 'object' ? c : {};
  const resolution = clamp(Math.round(finite(src.resolution, 32)), 2, 128);
  let heights = null;
  if (Array.isArray(src.heights) && src.heights.every(v => typeof v === 'number' && Number.isFinite(v))) {
    const side = Math.round(Math.sqrt(src.heights.length));
    if (side >= 3 && side * side === src.heights.length) heights = resampleHeights(src.heights.map(v => clamp(v, TERRAIN_HEIGHT_MIN, TERRAIN_HEIGHT_MAX)), side - 1, resolution);
  }
  return {
    size: clamp(finite(src.size, 24), 1, 1000), resolution,
    heights: heights || generateTerrainHeights('flat', resolution),
    brush: normalizeBrush(src.brush),
    layers: normalizeTerrainLayers(src.layers),
    water: normalizeTerrainWater(src.water),
    generation: normalizeGeneration(src.generation)
  };
}

/** ローカル座標 (x, z) の高さ。範囲外は端の高さ（クランプ）。 */
export function sampleTerrainHeight(comp, x, z) {
  const { size, resolution: n, heights } = comp, w = n + 1;
  const fx = clamp((x / size + 0.5) * n, 0, n), fz = clamp((z / size + 0.5) * n, 0, n);
  const i = Math.min(n - 1, Math.floor(fx)), j = Math.min(n - 1, Math.floor(fz)), tx = fx - i, tz = fz - j;
  const a = heights[j * w + i], b = heights[j * w + i + 1], c = heights[(j + 1) * w + i], d = heights[(j + 1) * w + i + 1];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
}

/**
 * 筆を 1 回適用して comp.heights を書き換える。中心はローカル座標、半径もローカル単位（m）。
 * invert で盛る／削るを反転（Shift）。返り値は変わった頂点数。
 */
export function applyTerrainBrush(comp, x, z, invert = false) {
  const { size, resolution: n, heights } = comp, w = n + 1, brush = normalizeBrush(comp.brush);
  let mode = brush.mode;
  if (invert) mode = mode === 'raise' ? 'lower' : mode === 'lower' ? 'raise' : mode;
  const radius = Math.max(0.05, brush.radius), cell = size / n;
  const ci = (x / size + 0.5) * n, cj = (z / size + 0.5) * n, span = Math.ceil(radius / cell);
  const before = mode === 'smooth' ? heights.slice() : null;
  let changed = 0;
  for (let j = Math.max(0, Math.floor(cj) - span); j <= Math.min(n, Math.ceil(cj) + span); j++) {
    for (let i = Math.max(0, Math.floor(ci) - span); i <= Math.min(n, Math.ceil(ci) + span); i++) {
      const px = (i / n - 0.5) * size, pz = (j / n - 0.5) * size;
      const d = Math.hypot(px - x, pz - z) / radius;
      if (d >= 1) continue;
      const fall = (1 - d * d) * (1 - d * d); // 中心が強く、縁で 0
      const k = j * w + i, h = heights[k];
      let next = h;
      if (mode === 'raise') next = h + brush.strength * fall;
      else if (mode === 'lower') next = h - brush.strength * fall;
      else if (mode === 'flatten') next = h + (brush.targetHeight - h) * Math.min(1, brush.strength * 2 * fall);
      else if (mode === 'smooth') {
        let sum = 0, cnt = 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii > n || jj > n) continue;
          sum += before[jj * w + ii]; cnt++;
        }
        if (cnt) next = h + (sum / cnt - h) * Math.min(1, brush.strength * 2 * fall);
      }
      next = clamp(next, TERRAIN_HEIGHT_MIN, TERRAIN_HEIGHT_MAX);
      if (Math.abs(next - h) > 1e-6) { heights[k] = Math.round(next * 1000) / 1000; changed++; }
    }
  }
  return changed;
}

/* ---------------- 見た目（頂点色と形） ---------------- */
const hexRgb = hex => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const PALETTE = {
  sand: hexRgb('#d9c08a'), dirt: hexRgb('#8a6a4a'), grass: hexRgb('#5f9e4e'), grassDry: hexRgb('#93b45e'),
  rock: hexRgb('#8d8d94'), snow: hexRgb('#f2f5f7'), skirt: hexRgb('#6e5138')
};
function vertexColor(h, slope, i, j, layers) {
  let c = null;
  if (layers && layers.length) {
    let sum = 0; const acc = [0, 0, 0];
    for (const l of layers) {
      const hIn = smoothstep((h - (l.heightMin - 0.4)) / 0.8) * (1 - smoothstep((h - (l.heightMax - 0.4)) / 0.8));
      const sIn = smoothstep((slope - (l.slopeMin - 0.15)) / 0.3) * (1 - smoothstep((slope - (l.slopeMax - 0.15)) / 0.3));
      const wgt = hIn * sIn * Math.max(0, l.weight);
      if (wgt <= 0) continue;
      const col = hexRgb(l.color);
      acc[0] += col[0] * wgt; acc[1] += col[1] * wgt; acc[2] += col[2] * wgt; sum += wgt;
    }
    if (sum > 0) c = [acc[0] / sum, acc[1] / sum, acc[2] / sum];
  }
  if (!c) {
    if (h < -0.35) c = mix(PALETTE.dirt, PALETTE.sand, smoothstep((h + 1.4) / 1.05));
    else if (h < 0.25) c = mix(PALETTE.sand, PALETTE.grass, smoothstep((h + 0.35) / 0.6));
    else c = mix(PALETTE.grass, PALETTE.grassDry, smoothstep((h - 0.25) / 2.4));
    c = mix(c, PALETTE.rock, smoothstep((slope - 0.55) / 0.9));
    c = mix(c, PALETTE.rock, smoothstep((h - 3.2) / 1.6) * 0.75);
    c = mix(c, PALETTE.snow, smoothstep((h - 5.2) / 1.8) * (1 - smoothstep((slope - 0.9) / 0.8)));
  }
  const jitter = 0.96 + 0.07 * (((i * 73856093) ^ (j * 19349663)) % 100 / 100); // 決定的なむら
  return [clamp(c[0] * jitter, 0, 1), clamp(c[1] * jitter, 0, 1), clamp(c[2] * jitter, 0, 1)];
}

/**
 * エンジン Geometry に渡すデータ（positions / uvs / colors / indices）。
 * 法線はエンジンが計算する（上面は滑らか、側面は頂点を分けて角を立てる）。
 * 三角形の割り方（対角 (0,0)-(1,1)）はエンジンの高さ場と同じで、見た目と当たり判定がずれない。
 */
export function terrainGeometryData(comp) {
  const { size, resolution: n, heights } = comp, w = n + 1, cell = size / n;
  const positions = [], uvs = [], colors = [], indices = [];
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const h = heights[j * w + i];
    positions.push((i / n - 0.5) * size, h, (j / n - 0.5) * size);
    uvs.push(i / n, j / n);
    const hx = heights[j * w + Math.min(n, i + 1)] - heights[j * w + Math.max(0, i - 1)];
    const hz = heights[Math.min(n, j + 1) * w + i] - heights[Math.max(0, j - 1) * w + i];
    const slope = Math.hypot(hx, hz) / (2 * cell);
    colors.push(...vertexColor(h, slope, i, j, comp.layers));
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
    indices.push(a, c, d, a, d, b);
  }
  // 側面（スカート）: 周りの頂点から下へ。底は一番低い高さより少し下。
  let minH = Infinity; for (const h of heights) if (h < minH) minH = h;
  const baseY = Math.min(-0.6, minH - 0.4);
  const edge = [];
  for (let i = 0; i <= n; i++) edge.push([i, 0]);
  for (let j = 1; j <= n; j++) edge.push([n, j]);
  for (let i = n - 1; i >= 0; i--) edge.push([i, n]);
  for (let j = n - 1; j >= 1; j--) edge.push([0, j]);
  const skirtStart = positions.length / 3;
  for (const [i, j] of edge) {
    const x = (i / n - 0.5) * size, z = (j / n - 0.5) * size, h = heights[j * w + i];
    positions.push(x, h, z, x, baseY, z);
    uvs.push(i / n, j / n, i / n, j / n);
    const top = mix(vertexColor(h, 1.2, i, j), PALETTE.skirt, 0.55);
    colors.push(...top, ...PALETTE.skirt);
  }
  for (let k = 0; k < edge.length; k++) {
    const a = skirtStart + k * 2, b = skirtStart + ((k + 1) % edge.length) * 2;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return { positions, uvs, colors, indices, name: 'terrain-patch' };
}
