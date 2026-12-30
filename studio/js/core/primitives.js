/*
 * プリミティブ形状の生成。エンジンの Geometry.box/sphere/plane/cylinder を使い、
 * エンジンに無い capsule / torus は Studio 側で Geometry を組み立てる（回転体 lathe とトーラス）。
 * 形状はすべて「単位サイズ」（cube=1x1x1, sphere 直径1, plane 1x1, cylinder 直径1 高さ1, capsule 直径1 全高2, torus 外径約1）で、
 * 大きさはエンティティの scale で決める（Unity と同じ考え方）。
 */
import { ME } from './engine-loader.js?v=2026-12-30-bootfix2';

export const PRIM_INFO = {
  cube:     { label: 'Cube', collider: 'box',     params: [] },
  sphere:   { label: 'Sphere', collider: 'sphere', params: [['segments', 'number', 24, 6, 96]] },
  plane:    { label: 'Plane', collider: 'box',    params: [['segments', 'number', 1, 1, 64]] },
  cylinder: { label: 'Cylinder', collider: 'box', params: [['segments', 'number', 24, 6, 96]] },
  cone:     { label: 'Cone', collider: 'box',     params: [['segments', 'number', 24, 6, 96]] },
  capsule:  { label: 'Capsule', collider: 'capsule', params: [['segments', 'number', 24, 6, 96]] },
  torus:    { label: 'Torus', collider: 'box',    params: [['tube', 'number', 0.18, 0.02, 0.45], ['segments', 'number', 32, 8, 96]] }
};

/** 単位サイズでの局所バウンディング半径（コライダー自動生成用）: [hx,hy,hz]（半サイズ） */
export function primitiveHalfExtents(kind) {
  switch (kind) {
    case 'plane': return [0.5, 0.005, 0.5];
    case 'capsule': return [0.5, 1, 0.5];
    case 'torus': return [0.68, 0.18, 0.68];
    default: return [0.5, 0.5, 0.5];
  }
}

function lathe(profile, segments, name) {
  // profile: [[r, y, nr, ny], ...] を上から下へ。回転軸は Y。インデックスの並びはエンジンの Geometry.sphere と同じ。
  const pos = [], nor = [], uv = [], idx = [], grid = [], N = profile.length;
  for (let i = 0; i < N; i++) {
    const [r, y, nr, ny] = profile[i], row = [];
    for (let s = 0; s <= segments; s++) {
      const u = s / segments, ph = u * Math.PI * 2, cx = -Math.cos(ph), sz = Math.sin(ph);
      pos.push(cx * r, y, sz * r); nor.push(cx * nr, ny, sz * nr); uv.push(u, 1 - i / (N - 1)); row.push(pos.length / 3 - 1);
    }
    grid.push(row);
  }
  for (let i = 0; i < N - 1; i++) for (let s = 0; s < segments; s++) {
    const a = grid[i][s + 1], b = grid[i][s], c = grid[i + 1][s], d = grid[i + 1][s + 1];
    idx.push(a, b, d, b, c, d);
  }
  return new (ME().Geometry)({ positions: pos, normals: nor, uvs: uv, indices: idx, name });
}

function capsuleGeometry(segments) {
  const R = 0.5, HL = 0.5, hs = Math.max(4, Math.round(segments / 3)), prof = [];
  for (let k = 0; k <= hs; k++) { const t = k / hs * Math.PI / 2; prof.push([R * Math.sin(t), HL + R * Math.cos(t), Math.sin(t), Math.cos(t)]); }
  for (let k = 0; k <= hs; k++) { const t = Math.PI / 2 + k / hs * Math.PI / 2; prof.push([R * Math.sin(t), -HL + R * Math.cos(t), Math.sin(t), Math.cos(t)]); }
  return lathe(prof, segments, 'capsule');
}

function torusGeometry(tube, segments) {
  const Rm = 0.5, r = tube, S = segments, T = Math.max(6, Math.round(segments / 2)), pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= S; i++) {
    const u = i / S * Math.PI * 2, cu = Math.cos(u), su = Math.sin(u);
    for (let j = 0; j <= T; j++) {
      const v = j / T * Math.PI * 2, cv = Math.cos(v), sv = Math.sin(v), rr = Rm + r * cv;
      pos.push(rr * cu, r * sv, rr * su); nor.push(cv * cu, sv, cv * su); uv.push(i / S, j / T);
    }
  }
  const W = T + 1;
  for (let i = 0; i < S; i++) for (let j = 0; j < T; j++) {
    const a = i * W + j, b = (i + 1) * W + j, c = (i + 1) * W + j + 1, d = i * W + j + 1;
    idx.push(a, d, b, b, d, c);
  }
  return new (ME().Geometry)({ positions: pos, normals: nor, uvs: uv, indices: idx, name: 'torus' });
}

const cache = new Map();
export function primitiveGeometry(kind, params = {}) {
  const key = kind + '|' + JSON.stringify(params || {});
  let g = cache.get(key); if (g) return g;
  const G = ME().Geometry, segCap = kind === 'plane' ? 64 : 96, seg = Math.min(segCap, Math.max(3, Math.floor(params.segments || (kind === 'plane' ? 1 : kind === 'torus' ? 32 : 24)))); // 復元値が巨大でも確保で落ちないよう上限
  switch (kind) {
    case 'cube': g = G.box(1, 1, 1); break;
    case 'sphere': g = G.sphere(0.5, seg, Math.max(2, Math.round(seg * 2 / 3))); break;
    case 'plane': g = G.plane(1, 1, seg, seg); break;
    case 'cylinder': g = G.cylinder(0.5, 0.5, 1, seg); break;
    case 'cone': g = G.cylinder(0, 0.5, 1, seg); break;
    case 'capsule': g = capsuleGeometry(seg); break;
    case 'torus': g = torusGeometry(Math.min(0.45, Math.max(0.02, params.tube === undefined ? 0.18 : params.tube)), seg); break;
    default: throw new Error('未知のプリミティブ: ' + kind);
  }
  cache.set(key, g); return g;
}

const wireCache = new WeakMap();
/** 三角形メッシュの辺を線分メッシュにする（ビューポートのワイヤーフレーム表示用）。 */
export function wireGeometry(geo) {
  let w = wireCache.get(geo); if (w) return w;
  const p = geo.positions, ind = geo.indices, tri = ind ? ind.length / 3 : p.length / 9;
  if (tri > 300000) return null;
  const seen = new Set(), lines = [], V = p.length / 3;
  const edge = (a, b) => { const k = a < b ? a * V + b : b * V + a; if (seen.has(k)) return; seen.add(k); lines.push(a, b); };
  for (let t = 0; t < tri; t++) { const a = ind ? ind[t * 3] : t * 3, b = ind ? ind[t * 3 + 1] : t * 3 + 1, c = ind ? ind[t * 3 + 2] : t * 3 + 2; edge(a, b); edge(b, c); edge(c, a); }
  w = new (ME().Geometry)({ positions: p, indices: lines, mode: 'lines', name: 'wire' });
  wireCache.set(geo, w); return w;
}
