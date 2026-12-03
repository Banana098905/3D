/*
 * Studio 用の数学ユーティリティ（エンジン非依存の純関数）。
 * 規約はエンジン（src/math.js）と同じ: 行列は列優先、クォータニオンは [x,y,z,w]、
 * オイラー角は X→Y→Z 順（three.js の 'XYZ'）。Studio のデータ上のオイラー角は「度」。
 */
export const DEG = Math.PI / 180;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;

export function eulerToQuat(e) {
  const x = e[0] * DEG / 2, y = e[1] * DEG / 2, z = e[2] * DEG / 2;
  const c1 = Math.cos(x), c2 = Math.cos(y), c3 = Math.cos(z), s1 = Math.sin(x), s2 = Math.sin(y), s3 = Math.sin(z);
  return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
}

export function quatToEuler(q) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const xx = x * x, yy = y * y, zz = z * z;
  const m11 = 1 - 2 * (yy + zz), m12 = 2 * (x * y - w * z), m13 = 2 * (x * z + w * y);
  const m22 = 1 - 2 * (xx + zz), m23 = 2 * (y * z - w * x), m32 = 2 * (y * z + w * x), m33 = 1 - 2 * (xx + yy);
  const ey = Math.asin(clamp(m13, -1, 1));
  let ex, ez;
  if (Math.abs(m13) < 0.9999999) { ex = Math.atan2(-m23, m33); ez = Math.atan2(-m12, m11); }
  else { ex = Math.atan2(m32, m22); ez = 0; }
  return [ex / DEG, ey / DEG, ez / DEG];
}

export function quatMul(a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  return [ax * bw + aw * bx + ay * bz - az * by, ay * bw + aw * by + az * bx - ax * bz, az * bw + aw * bz + ax * by - ay * bx, aw * bw - ax * bx - ay * by - az * bz];
}
export function quatInv(q) { return [-q[0], -q[1], -q[2], q[3]]; }
export function quatNorm(q) { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; }
export function quatAxisAngle(axis, rad) {
  const l = Math.hypot(axis[0], axis[1], axis[2]) || 1, s = Math.sin(rad / 2) / l;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(rad / 2)];
}
export function rotateVec(q, v) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
}

export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: a => Math.hypot(a[0], a[1], a[2]),
  norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  mul: (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2]],
  lerp: (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
};

/* ---- 4x4 行列（列優先・長さ16の配列） ---- */
export function mIdentity() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
export function mCompose(p, q, s) {
  const x = q[0], y = q[1], z = q[2], w = q[3], x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  const sx = s[0], sy = s[1], sz = s[2];
  return [(1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0, (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0, (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0, p[0], p[1], p[2], 1];
}
export function mMul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
export function mInvert(a) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3], a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7], a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11], a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det || !isFinite(det)) return null;
  det = 1 / det;
  return [(a11 * b11 - a12 * b10 + a13 * b09) * det, (a02 * b10 - a01 * b11 - a03 * b09) * det, (a31 * b05 - a32 * b04 + a33 * b03) * det, (a22 * b04 - a21 * b05 - a23 * b03) * det,
    (a12 * b08 - a10 * b11 - a13 * b07) * det, (a00 * b11 - a02 * b08 + a03 * b07) * det, (a32 * b02 - a30 * b05 - a33 * b01) * det, (a20 * b05 - a22 * b02 + a23 * b01) * det,
    (a10 * b10 - a11 * b08 + a13 * b06) * det, (a01 * b08 - a00 * b10 - a03 * b06) * det, (a30 * b04 - a31 * b02 + a33 * b00) * det, (a21 * b02 - a20 * b04 - a23 * b00) * det,
    (a11 * b07 - a10 * b09 - a12 * b06) * det, (a00 * b09 - a01 * b07 + a02 * b06) * det, (a31 * b01 - a30 * b03 - a32 * b00) * det, (a20 * b03 - a21 * b01 + a22 * b00) * det];
}
export function mPoint(m, p) {
  return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
}
export function mDir(m, d) {
  return [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];
}
function quatFromBasis(xx, xy, xz, yx, yy, yz, zx, zy, zz) {
  const o = [0, 0, 0, 1], tr = xx + yy + zz;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; o[3] = s / 4; o[0] = (yz - zy) / s; o[1] = (zx - xz) / s; o[2] = (xy - yx) / s; }
  else if (xx > yy && xx > zz) { const s = Math.sqrt(1 + xx - yy - zz) * 2; o[3] = (yz - zy) / s; o[0] = s / 4; o[1] = (yx + xy) / s; o[2] = (zx + xz) / s; }
  else if (yy > zz) { const s = Math.sqrt(1 + yy - xx - zz) * 2; o[3] = (zx - xz) / s; o[0] = (yx + xy) / s; o[1] = s / 4; o[2] = (zy + yz) / s; }
  else { const s = Math.sqrt(1 + zz - xx - yy) * 2; o[3] = (xy - yx) / s; o[0] = (zx + xz) / s; o[1] = (zy + yz) / s; o[2] = s / 4; }
  return quatNorm(o);
}
/** 行列 → {p, q, s}。せん断は無視する。 */
export function mDecompose(m) {
  let sx = Math.hypot(m[0], m[1], m[2]), sy = Math.hypot(m[4], m[5], m[6]), sz = Math.hypot(m[8], m[9], m[10]);
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  if (det < 0) sx = -sx;
  const ix = sx || 1, iy = sy || 1, iz = sz || 1;
  const q = quatFromBasis(m[0] / ix, m[1] / ix, m[2] / ix, m[4] / iy, m[5] / iy, m[6] / iy, m[8] / iz, m[9] / iz, m[10] / iz);
  return { p: [m[12], m[13], m[14]], q, s: [sx, sy, sz] };
}

export function round(v, d = 4) { const k = Math.pow(10, d); return Math.round(v * k) / k; }
export function snap(v, step) { return step > 0 ? Math.round(v / step) * step : v; }

/** 直線(o,d)と直線(p,e)の最近点における、(o,d) 側のパラメータ t。平行なら null。 */
export function closestParamOnLine(o, d, p, e) {
  const w = v3.sub(o, p), a = v3.dot(d, d), b = v3.dot(d, e), c = v3.dot(e, e), dd = v3.dot(d, w), ee = v3.dot(e, w);
  const den = a * c - b * b; if (Math.abs(den) < 1e-9) return null;
  return (b * ee - c * dd) / den;
}
/** レイ(o,d) と平面(点p0, 法線n) の交点パラメータ。平行なら null。 */
export function rayPlane(o, d, p0, n) {
  const den = v3.dot(d, n); if (Math.abs(den) < 1e-9) return null;
  return v3.dot(v3.sub(p0, o), n) / den;
}
