/*
 * 歩いて探索する体験（ワンクリック歩行モード）の土台。エンジンにも DOM にも依存しない純粋ロジック。
 *
 * 開始位置の置き方（どれか 1 つでよい。上の方が優先）:
 *   1. scene.walk = { spawn: [x, y, z], yawDeg: 0 }   … シーンに直接書く形
 *   2. tag が 'spawn' / 'player-start' のエンティティ
 *   3. 名前が「開始位置」「スタート地点」「Spawn」「PlayerStart」等のエンティティ
 *   4. 無ければ Main Camera の足元、それも無ければ原点の少し上（fallback と明記して返す）
 * 開始位置エンティティ自体は歩行中は当たり判定にしない（自分とぶつからない）。
 *
 * 当たり判定: 見た目メッシュから AABB（軸平行の箱）を自動生成する。回転した物は
 * ワールド行列で 8 頂点を変換して包む箱になるので、見た目より少し大きめになる。
 * 付けたくない物は tag に 'no-collider' を入れる。既に Collider / RigidBody がある物は
 * その設定を尊重し、二重に付けない。
 *
 * 歩行そのものは物理エンジン任せにせず、サブステップ付きのキネマティック移動で解く。
 * 1 回の移動量を半径より小さく刻むので、薄い壁でもすり抜けない（高速移動・低FPSでも同じ）。
 * 段差は stepHeight まで自動で乗り越え、それ以上は壁として止まる。
 * 落下し続けたら開始位置へ戻す（落下復帰）。
 */
import { worldMatrix } from './document.js?v=2026-12-30-bootfix1';
import { mPoint, mDecompose, clamp, DEG } from './mathx.js?v=2026-12-30-bootfix1';

export const SPAWN_TAGS = ['spawn', 'player-start', 'playerstart'];
export const SPAWN_NAMES = ['開始位置', 'スタート地点', 'スタート', 'spawn', 'playerstart', 'player start', 'start'];
export const NO_COLLIDER_TAG = 'no-collider';

export const WALK_DEFAULTS = {
  eyeHeight: 1.6,        // 足元から目まで (m)
  radius: 0.35,          // 体の半径 (m)
  height: 1.7,           // 体の高さ (m)
  walkSpeed: 4.2,        // m/s
  runSpeed: 7.5,         // Shift / ジョイスティックを倒し切った時
  jumpSpeed: 5.2,        // m/s
  gravity: -18,          // ゲーム向けに少し強め（ふわふわしない）
  stepHeight: 0.45,      // 自動で乗り越える段差
  maxPitchDeg: 85,
  fallRecoverBelow: 30   // 開始位置よりこの m 下まで落ちたら戻す
};

/* primitives.js の primitiveHalfExtents と同じ単位サイズ（エンジン非依存にするため複製）。
   cube=1x1x1 / sphere 直径1 / plane 1x1 / capsule 直径1 全高2 / torus 外径約1.36 */
const HALF = { plane: [0.5, 0.005, 0.5], capsule: [0.5, 1, 0.5], torus: [0.68, 0.18, 0.68] };
export function primitiveHalf(kind) { return (HALF[kind] || [0.5, 0.5, 0.5]).slice(); }

const isNum3 = a => Array.isArray(a) && a.length >= 3 && a.slice(0, 3).every(v => typeof v === 'number' && isFinite(v));
const tagsOf = e => String(e.tag || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
export function isSpawnEntity(e) {
  if (!e) return false;
  if (tagsOf(e).some(t => SPAWN_TAGS.includes(t))) return true;
  return SPAWN_NAMES.includes(String(e.name || '').trim().toLowerCase());
}
export function hasNoColliderTag(e) { return tagsOf(e).includes(NO_COLLIDER_TAG); }

/** エンティティが親まで含めて表示されているか。 */
export function entityVisible(scene, e) {
  for (let x = e; x; x = x.parent ? scene.entities[x.parent] : null) if (x.visible === false) return false;
  return true;
}

/**
 * 開始位置を探す。戻り値 { position:[x,y,z](足元), yawDeg, source, entityId|null }
 * source: 'scene' | 'entity' | 'camera' | 'origin'（後ろ2つは fallback）
 */
export function findSpawn(scene) {
  const w = scene && scene.walk;
  if (w && isNum3(w.spawn)) return { position: w.spawn.slice(0, 3), yawDeg: typeof w.yawDeg === 'number' ? w.yawDeg : 0, source: 'scene', entityId: null };
  const ents = Object.values((scene && scene.entities) || {});
  const sp = ents.find(e => isSpawnEntity(e) && entityVisible(scene, e)) || ents.find(isSpawnEntity);
  if (sp) {
    const W = mDecompose(worldMatrix(scene, sp.id));
    // 開始位置の向き: エンティティの Y 回転をそのまま向く方向にする
    return { position: W.p.slice(), yawDeg: (sp.rotation && sp.rotation[1]) || 0, source: 'entity', entityId: sp.id };
  }
  const cam = ents.find(e => e.components && e.components.Camera && e.components.Camera.primary) || ents.find(e => e.components && e.components.Camera);
  if (cam) {
    const W = mDecompose(worldMatrix(scene, cam.id));
    return { position: [W.p[0], Math.max(0, W.p[1] - WALK_DEFAULTS.eyeHeight), W.p[2]], yawDeg: (cam.rotation && cam.rotation[1]) || 0, source: 'camera', entityId: null };
  }
  return { position: [0, 0.1, 6], yawDeg: 0, source: 'origin', entityId: null };
}
export function hasExplicitSpawn(scene) { const s = findSpawn(scene); return s.source === 'scene' || s.source === 'entity'; }

/** ローカル境界 {min,max} とワールド行列から AABB を作る。 */
export function aabbFromBounds(bounds, matrix) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const p = mPoint(matrix, [i & 1 ? bounds.max[0] : bounds.min[0], i & 2 ? bounds.max[1] : bounds.min[1], i & 4 ? bounds.max[2] : bounds.min[2]]);
    for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
  }
  return { min, max };
}

/**
 * 当たり判定を自動生成すべきエンティティか。
 * 見た目（Mesh / Terrain）があり、表示されていて、開始位置でなく、no-collider でなく、
 * まだ Collider / RigidBody を持たない物。画面UI・光・カメラ・音は対象外。
 */
export function needsAutoCollider(scene, e) {
  const C = (e && e.components) || {};
  if (!C.Mesh && !C.Terrain) return false;
  if (C.Collider || C.RigidBody) return false;
  if (C.ScreenUI) return false;
  if (isSpawnEntity(e) || hasNoColliderTag(e)) return false;
  if (!entityVisible(scene, e)) return false;
  return true;
}

/** 自動生成の対象一覧（id 配列）。Play 用クローンへ Collider を足すときに使う。 */
export function autoColliderIds(scene) {
  return Object.values(scene.entities || {}).filter(e => needsAutoCollider(scene, e)).map(e => e.id);
}

/**
 * 歩行用コライダー（AABB 一覧）をシーンから作る。
 * opts.boundsOf(id) があればモデル等の実境界 {min,max} を使う（SceneInstance.localBounds）。
 * 無いモデルは単位箱で近似し、approx:true を付ける（偽装しない）。
 * 地形コンポーネントと大きな地形（scene.terrain）は高さ関数側で扱うので箱にしない。
 * 動く物（RigidBody dynamic）は歩行の壁にしない（押し合いで詰まるため）。static/kinematic は壁にする。
 */
export function buildWalkColliders(scene, opts = {}) {
  const out = [], boundsOf = opts.boundsOf || null;
  for (const e of Object.values(scene.entities || {})) {
    const C = e.components || {};
    if (!C.Mesh || C.ScreenUI || C.Terrain) continue;
    if (isSpawnEntity(e) || hasNoColliderTag(e)) continue;
    if (!entityVisible(scene, e)) continue;
    if (C.Collider && C.Collider.isTrigger) continue;          // トリガーはすり抜けるのが正しい
    if (C.RigidBody && C.RigidBody.type === 'dynamic') continue;
    let bounds = null, approx = false;
    if (C.Mesh.primitive && C.Mesh.primitive !== 'model') {
      const h = primitiveHalf(C.Mesh.primitive);
      bounds = { min: [-h[0], -h[1], -h[2]], max: [h[0], h[1], h[2]] };
    } else if (boundsOf) bounds = boundsOf(e.id);
    if (!bounds) { bounds = { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }; approx = true; }
    const box = aabbFromBounds(bounds, worldMatrix(scene, e.id));
    // 薄すぎる箱（床 plane 等）は少し厚みを持たせて、落下ですり抜けないようにする
    if (box.max[1] - box.min[1] < 0.05) box.min[1] = box.max[1] - 0.05;
    out.push({ id: e.id, name: e.name, min: box.min, max: box.max, approx, auto: needsAutoCollider(scene, e) });
  }
  return out;
}

/** 点 (x,z) の真下にある床の高さ。無ければ null。terrainHeightAt があればそれも候補。 */
export function groundHeightAt(colliders, x, z, belowY = Infinity, terrainHeightAt = null) {
  let best = null;
  for (const b of colliders) {
    if (x < b.min[0] || x > b.max[0] || z < b.min[2] || z > b.max[2]) continue;
    if (b.max[1] <= belowY + 1e-6 && (best === null || b.max[1] > best)) best = b.max[1];
  }
  if (terrainHeightAt) {
    const h = terrainHeightAt(x, z);
    if (typeof h === 'number' && isFinite(h) && h <= belowY + 1e-6 && (best === null || h > best)) best = h;
  }
  return best;
}

/**
 * 歩行コントローラー（足元位置 + 速度）。入力は毎フレーム渡す:
 *   input = { moveX: -1..1(右+), moveZ: -1..1(前+), run, jump, lookDX, lookDY(px) }
 * update(dt, input) → { fell:boolean(落下復帰した), grounded }
 */
export class WalkController {
  constructor({ spawn, colliders = [], terrainHeightAt = null, settings = {} } = {}) {
    this.s = Object.assign({}, WALK_DEFAULTS, settings);
    this.colliders = colliders; this.terrainHeightAt = terrainHeightAt;
    this.spawn = spawn || { position: [0, 0.1, 6], yawDeg: 0 };
    this.reset();
  }
  reset() {
    this.pos = this.spawn.position.slice(0, 3);       // 足元
    this.yaw = (this.spawn.yawDeg || 0) * DEG;        // 0 = -Z 向き
    this.pitch = 0; this.velY = 0; this.grounded = false; this.fallCount = 0;
    // 開始位置が床に少し埋まっていたら床の上へ持ち上げる（真っ黒・埋没の防止）
    const g = groundHeightAt(this.colliders, this.pos[0], this.pos[2], this.pos[1] + this.s.stepHeight, this.terrainHeightAt);
    if (g !== null && g > this.pos[1]) this.pos[1] = g;
    return this;
  }
  setColliders(colliders) { this.colliders = colliders || []; }
  eyePosition() { return [this.pos[0], this.pos[1] + this.s.eyeHeight, this.pos[2]]; }
  /** カメラ用クォータニオン [x,y,z,w]（yaw→pitch、-Z 前方） */
  eyeQuaternion() {
    const cy = Math.cos(this.yaw / 2), sy = Math.sin(this.yaw / 2), cp = Math.cos(this.pitch / 2), sp = Math.sin(this.pitch / 2);
    // q = qYaw(Y) * qPitch(X)
    return [cy * sp, sy * cp, -sy * sp, cy * cp];
  }
  look(dxPx, dyPx, sensitivity = 0.0028) {
    this.yaw -= (dxPx || 0) * sensitivity;
    this.pitch = clamp(this.pitch - (dyPx || 0) * sensitivity, -this.s.maxPitchDeg * DEG, this.s.maxPitchDeg * DEG);
  }
  _overlaps(x, y, z) {
    const r = this.s.radius, top = y + this.s.height;
    for (const b of this.colliders) {
      if (x + r <= b.min[0] || x - r >= b.max[0] || z + r <= b.min[2] || z - r >= b.max[2]) continue;
      if (top <= b.min[1] + 1e-6 || y >= b.max[1] - 1e-6) continue;
      return b;
    }
    return null;
  }
  /** 横移動を 1 軸ずつ試す。段差なら乗り上げ、それ以外は止まる（壁ずり）。 */
  _moveAxis(axis, delta) {
    if (!delta) return;
    const next = this.pos.slice(); next[axis] += delta;
    if (!this._overlaps(next[0], next[1], next[2])) { this.pos = next; return; }
    // 段差の乗り上げ: stepHeight だけ持ち上げて入れるか試す（頭上も空いていること）
    if (this.grounded || this.velY <= 0) {
      const up = next.slice(); up[1] += this.s.stepHeight;
      if (!this._overlaps(up[0], up[1], up[2])) {
        const g = groundHeightAt(this.colliders, up[0], up[2], up[1], this.terrainHeightAt);
        if (g !== null && g - this.pos[1] <= this.s.stepHeight + 1e-6 && g >= this.pos[1] - 1e-6) {
          this.pos = [up[0], g, up[2]]; this.grounded = true; this.velY = 0; return;
        }
      }
    }
    // 壁に当たった: 当たる直前まで寄せる（隙間を残さない）
    let lo = 0, hi = 1;
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2, t = this.pos.slice(); t[axis] += delta * mid;
      if (this._overlaps(t[0], t[1], t[2])) hi = mid; else lo = mid;
    }
    this.pos[axis] += delta * lo;
  }
  update(dt, input = {}) {
    const s = this.s;
    dt = clamp(typeof dt === 'number' && isFinite(dt) ? dt : 0, 0, 0.1); // 低FPSでも暴れない
    if (input.lookDX || input.lookDY) this.look(input.lookDX || 0, input.lookDY || 0, input.lookSensitivity);
    const mx = clamp(input.moveX || 0, -1, 1), mz = clamp(input.moveZ || 0, -1, 1);
    const mag = Math.min(1, Math.hypot(mx, mz));
    const speed = (input.run ? s.runSpeed : s.walkSpeed) * mag;
    let vx = 0, vz = 0;
    if (mag > 0.001) {
      const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
      // 前方 = (-sin, -cos)、右 = (cos, -sin)
      vx = ((-sin) * mz + cos * mx) / Math.max(mag, 1e-6) * speed;
      vz = ((-cos) * mz + (-sin) * mx) / Math.max(mag, 1e-6) * speed;
    }
    if (input.jump && this.grounded) { this.velY = s.jumpSpeed; this.grounded = false; }
    // サブステップ: 1 回の移動を半径の半分以下に刻む（薄い壁のすり抜け防止）
    const dist = Math.hypot(vx, vz) * dt, steps = Math.max(1, Math.ceil(dist / (s.radius * 0.5)));
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) { this._moveAxis(0, vx * sdt); this._moveAxis(2, vz * sdt); }
    // 縦: 重力と着地
    this.velY += s.gravity * dt;
    const prevY = this.pos[1];
    let nextY = prevY + this.velY * dt;
    const ground = groundHeightAt(this.colliders, this.pos[0], this.pos[2], Math.max(prevY, nextY) + s.stepHeight, this.terrainHeightAt);
    // 頭ぶつけ
    if (this.velY > 0) {
      const head = this._overlaps(this.pos[0], nextY, this.pos[2]);
      if (head && head.min[1] >= prevY + s.height - 0.01) { nextY = Math.max(prevY, head.min[1] - s.height); this.velY = 0; }
    }
    if (ground !== null && nextY <= ground && prevY >= ground - s.stepHeight) {
      this.pos[1] = ground; this.velY = 0; this.grounded = true;
    } else {
      this.pos[1] = nextY;
      // 地面に張り付く（下り坂・段差下りで浮かない）
      if (this.grounded && this.velY <= 0 && ground !== null && prevY - ground <= s.stepHeight && ground <= prevY + 1e-6) {
        this.pos[1] = ground; this.velY = 0;
      } else this.grounded = false;
    }
    // 落下復帰
    let fell = false;
    if (this.pos[1] < this.spawn.position[1] - s.fallRecoverBelow || this.pos[1] < -200) {
      const n = this.fallCount + 1; this.reset(); this.fallCount = n; fell = true;
    }
    return { fell, grounded: this.grounded, position: this.pos.slice() };
  }
}

/** 開始位置が壁の中／床なしでないか（公開前チェック・開始前の警告用）。 */
export function checkSpawnClear(scene, colliders, terrainHeightAt = null) {
  const spawn = findSpawn(scene), problems = [];
  const ctl = new WalkController({ spawn, colliders, terrainHeightAt });
  const hit = ctl._overlaps(ctl.pos[0], ctl.pos[1] + 0.01, ctl.pos[2]);
  if (hit) problems.push('開始位置が「' + (hit.name || hit.id) + '」の中に埋まっています。開始位置を少し動かしてください。');
  const g = groundHeightAt(colliders, spawn.position[0], spawn.position[2], spawn.position[1] + WALK_DEFAULTS.stepHeight, terrainHeightAt);
  if (g === null) problems.push('開始位置の下に床がありません。歩き始めると落下して開始位置へ戻されます。床を置くか開始位置を床の上へ動かしてください。');
  else if (spawn.position[1] - g > 3) problems.push('開始位置が床から ' + (spawn.position[1] - g).toFixed(1) + 'm 上にあります。歩き始めに落下します。');
  return { spawn, problems };
}
