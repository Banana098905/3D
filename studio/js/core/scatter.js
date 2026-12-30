/*
 * Scatter（大量配置）: シード付き乱数で決定的に N 個のインスタンス行列を作る。
 * 保存されるのはパラメータだけ（行列は保存しない）ので、1 万個でもプロジェクトは小さいまま。
 * 描画は InstancedMesh（1 ドローコール、チャンク単位のカリング・LOD はエンジン側）。
 */
import { mCompose, mPoint, mInvert, eulerToQuat, quatMul, quatAxisAngle, DEG } from './mathx.js?v=2026-12-30-bootfix1';

export function mulberry32(a) { return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/**
 * @param {object} sc        Scatter コンポーネント
 * @param {number[]} W       このエンティティのワールド行列（地形スナップ用）
 * @param {(x:number,z:number)=>number|null} heightAt  ワールド座標の地形高さ（無ければ null を返す関数 / undefined）
 * @returns {{matrices:Float32Array, colors:Float32Array, count:number}}  行列はエンティティのローカル空間
 */
export function buildScatter(sc, W, heightAt) {
  // 上限（巨大確保・O(n^2)でタブが落ちないよう）
  const n = Math.max(0, Math.min(100000, Math.floor(sc.count))), rnd = mulberry32((sc.seed | 0) + 1), inv = mInvert(W);
  const matrices = new Float32Array(n * 16), colors = new Float32Array(n * 4);
  const sx = (sc.size && sc.size[0]) || 10, sz = (sc.size && (sc.size[1] !== undefined ? sc.size[1] : sc.size[0])) || 10, circle = sc.shape === 'circle';
  const placed = [], minSpacing = Math.max(0, sc.minSpacing || 0);
  const grid = new Map(); // minSpacing 判定を近傍セルだけに絞る（全件走査のO(n^2)回避）
  const cellKey = (x, z) => Math.floor(x / minSpacing) + ':' + Math.floor(z / minSpacing);
  const exclusion = sc.exclusion && typeof sc.exclusion === 'object' ? sc.exclusion : null;
  let written = 0;
  for (let i = 0; i < n; i++) {
    let lx = 0, lz = 0, ok = true;
    for (let attempt = 0; attempt < 24; attempt++) {
      if (circle) { const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()); lx = Math.cos(a) * r * sx / 2; lz = Math.sin(a) * r * sz / 2; }
      else { lx = (rnd() - 0.5) * sx; lz = (rnd() - 0.5) * sz; }
      ok = true;
      if (exclusion && Math.hypot(lx - (exclusion.x || 0), lz - (exclusion.z || 0)) < (exclusion.radius || 0)) ok = false;
      if (ok && minSpacing > 0) { const cx = Math.floor(lx / minSpacing), cz = Math.floor(lz / minSpacing); outer: for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gz = cz - 1; gz <= cz + 1; gz++) { const cell = grid.get(gx + ':' + gz); if (!cell) continue; for (const q of cell) if (Math.hypot(lx - q[0], lz - q[1]) < minSpacing) { ok = false; break outer; } } }
      if (ok) break;
    }
    if (!ok) continue; // 置けない分は減る（間隔・除外を守る）
    placed.push([lx, lz]); if (minSpacing > 0) { const k = cellKey(lx, lz); if (!grid.has(k)) grid.set(k, []); grid.get(k).push([lx, lz]); }
    let p = [lx, sc.yOffset || 0, lz];
    if (sc.snapToTerrain && heightAt && inv) {
      const w = mPoint(W, [lx, 0, lz]), h = heightAt(w[0], w[2]);
      if (typeof h === 'number' && isFinite(h)) { w[1] = h + (sc.yOffset || 0); p = mPoint(inv, w); }
    }
    const s = (sc.scaleMin || 1) + rnd() * Math.max(0, (sc.scaleMax || 1) - (sc.scaleMin || 1));
    let q = sc.randomYaw ? quatAxisAngle([0, 1, 0], rnd() * Math.PI * 2) : [0, 0, 0, 1];
    if (sc.tiltDeg) q = quatMul(q, eulerToQuat([(rnd() - 0.5) * 2 * sc.tiltDeg, 0, (rnd() - 0.5) * 2 * sc.tiltDeg]));
    const m = mCompose(p, q, [s, s, s]); for (let k = 0; k < 16; k++) matrices[written * 16 + k] = m[k];
    const v = 1 - rnd() * (sc.colorVariation || 0); colors[written * 4] = v; colors[written * 4 + 1] = v; colors[written * 4 + 2] = v; colors[written * 4 + 3] = 0;
    written++;
  }
  return { matrices, colors, count: written };
}
export { DEG };
