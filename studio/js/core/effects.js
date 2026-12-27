/*
 * エフェクト: 選択したオブジェクトに付ける粒子エフェクト（泡・きらめき・水しぶき等）。
 *
 * - データは Effect コンポーネント { items: [{ kind, strength, enabled, color }] }。
 *   1 オブジェクトに種類の違うエフェクトを複数付けられる（同じ種類は 1 つまで）。
 * - EffectEmitters は編集ビューポート（プレビュー）と Play の両方で使う共有ランタイム。
 *   エンジンの ParticleSystem を種類ごとに 1 つ作り、オブジェクトのワールド位置から
 *   毎フレーム発生させる。強さ（strength 0〜3）で発生数・大きさ・速さが変わる。
 * - このファイル自体はエンジンに依存しない（ParticleSystem は呼び出し側が渡す）。
 *   種類定義とパラメータ計算は純粋関数なので Node でテストできる。
 */

const K = (id, name, icon, color, o) => ({ id, name, icon, color, glow: false, gravity: [0, 0, 0], drag: 0, sizeOverLife: 'shrink', direction: [0, 1, 0], ...o });

/** エフェクトの種類。rate=毎秒の発生数（強さ1のとき）, life=寿命秒, size=粒の大きさ(m), radius=発生範囲の半径(m)。 */
export const EFFECT_KINDS = [
  K('bubbles', '泡', 'bubbles', '#bfefff', { rate: 14, speed: 0.55, spread: 0.35, life: 2.4, size: 0.09, radius: 0.45, gravity: [0, 0.35, 0], drag: 0.4, sizeOverLife: 'grow' }),
  K('sparkles', 'きらめき', 'sparkles', '#ffe9a8', { rate: 22, speed: 0.35, spread: 1, life: 1.1, size: 0.07, radius: 0.55, drag: 0.8, glow: true }),
  K('splash', '水しぶき', 'droplet', '#7fd4e8', { rate: 55, speed: 2.2, spread: 0.55, life: 0.75, size: 0.06, radius: 0.3, gravity: [0, -4.5, 0] }),
  K('glow', '光の粒子', 'glow', '#fff3b0', { rate: 18, speed: 0.25, spread: 1, life: 2, size: 0.11, radius: 0.6, gravity: [0, 0.12, 0], drag: 0.5, glow: true }),
  K('petals', '花びら', 'sprout', '#ffb7d5', { rate: 12, speed: 0.5, spread: 0.8, life: 2.6, size: 0.09, radius: 0.55, gravity: [0, -0.35, 0], drag: 1.2, direction: [0, 0.2, 0], sizeOverLife: 'none' }),
  K('embers', '火の粉', 'sun', '#ff9a4d', { rate: 26, speed: 0.9, spread: 0.45, life: 1.4, size: 0.055, radius: 0.35, gravity: [0, 0.6, 0], drag: 0.3, glow: true }),
];
export const EFFECT_KIND_IDS = EFFECT_KINDS.map(k => k.id);
export const effectKind = id => EFFECT_KINDS.find(k => k.id === id) || null;

export const STRENGTH_MIN = 0, STRENGTH_MAX = 3;
const HEX = /^#[0-9a-fA-F]{6}$/;
export const clampStrength = v => (typeof v === 'number' && isFinite(v) ? Math.min(STRENGTH_MAX, Math.max(STRENGTH_MIN, v)) : 1);

/** 1 件のエフェクト項目を安全な形に整える。未知の種類は null。 */
export function sanitizeEffectItem(input) {
  if (!input || typeof input !== 'object') return null;
  const kind = effectKind(input.kind); if (!kind) return null;
  return {
    kind: kind.id,
    strength: clampStrength(input.strength === undefined ? 1 : input.strength),
    enabled: input.enabled !== false,
    color: HEX.test(input.color || '') ? input.color.toLowerCase() : kind.color,
  };
}

/** Effect コンポーネント全体を整える（同じ種類の重複は最初の 1 件だけ残す）。 */
export function normalizeEffects(comp) {
  const items = [], seen = new Set();
  for (const raw of (comp && Array.isArray(comp.items) ? comp.items : [])) {
    const item = sanitizeEffectItem(raw);
    if (item && !seen.has(item.kind)) { seen.add(item.kind); items.push(item); }
  }
  return { items };
}

export function defaultEffectItem(kindId = 'sparkles') {
  const kind = effectKind(kindId) || EFFECT_KINDS[1];
  return { kind: kind.id, strength: 1, enabled: true, color: kind.color };
}
export function defaultEffectComponent() { return { items: [defaultEffectItem('sparkles')] }; }

/**
 * 強さとオブジェクトの大きさ（scaleFactor）から発生パラメータを計算する。
 * 強さ 0 は rate 0（発生しない）。capacity は強さ最大でも溢れない分を確保する。
 */
export function effectParams(item, scaleFactor = 1) {
  const kind = effectKind(item && item.kind) || EFFECT_KINDS[1];
  const s = clampStrength(item && item.strength === undefined ? 1 : item && item.strength);
  const sf = Math.min(4, Math.max(0.25, typeof scaleFactor === 'number' && isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1));
  const life = kind.life * (0.9 + 0.1 * s);
  return {
    kind: kind.id, glow: kind.glow, gravity: kind.gravity.slice(), drag: kind.drag, sizeOverLife: kind.sizeOverLife,
    direction: kind.direction.slice(), color: HEX.test((item && item.color) || '') ? item.color.toLowerCase() : kind.color,
    rate: kind.rate * s, life,
    speed: kind.speed * (0.75 + 0.25 * s) * Math.min(2, sf),
    spread: kind.spread,
    size: kind.size * (0.65 + 0.35 * s) * sf,
    radius: kind.radius * (0.8 + 0.2 * s) * sf,
    capacity: Math.max(64, Math.ceil(kind.rate * STRENGTH_MAX * kind.life * 1.2 * 1.6)),
  };
}

const hexToRgb = hex => {
  const n = parseInt(String(hex || '#ffffff').replace('#', ''), 16);
  return isFinite(n) ? [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] : [1, 1, 1];
};

/**
 * エフェクトの発生ランタイム（編集プレビュー / Play 共通）。
 * @param {{ParticleSystem:Function, addMesh:Function, addSystem:Function, getNode:Function, onWarn?:Function}} o
 *   addMesh(mesh) でシーンへ追加、addSystem(ps) は更新登録して解除関数を返す想定（engine.addSystem）。
 *   getNode(entityId) はワールド行列を持つノード（worldMatrix / updateWorldMatrix / visible / parent）を返す。
 */
export class EffectEmitters {
  constructor(o) {
    this.ParticleSystem = o.ParticleSystem; this.addMesh = o.addMesh; this.addSystem = o.addSystem;
    this.getNode = o.getNode; this.onWarn = o.onWarn || (() => {});
    this.map = new Map(); this._warned = new Set();
  }
  /** シーンデータに合わせて発生器を作る / 外す / 更新する。 */
  sync(doc) {
    const want = new Map();
    for (const e of Object.values(doc.entities)) {
      const comp = e.components && e.components.Effect; if (!comp) continue;
      for (const item of normalizeEffects(comp).items) want.set(e.id + '|' + item.kind, { id: e.id, item });
    }
    for (const [key, rec] of Array.from(this.map)) if (!want.has(key)) { this._remove(rec); this.map.delete(key); }
    for (const [key, w] of want) {
      const rec = this.map.get(key);
      if (rec) { rec.item = w.item; continue; }
      try {
        const p = effectParams(w.item);
        const ps = new this.ParticleSystem({ capacity: p.capacity, glow: p.glow, gravity: p.gravity, drag: p.drag, size: p.size, color: hexToRgb(p.color), sizeOverLife: p.sizeOverLife });
        ps.mesh.name = 'Effect:' + w.item.kind;
        ps.mesh.userData.noPick = true;
        this.addMesh(ps.mesh);
        const off = this.addSystem(ps);
        this.map.set(key, { id: w.id, item: w.item, ps, off: typeof off === 'function' ? off : null, acc: 0 });
      } catch (err) {
        if (!this._warned.has(key)) { this._warned.add(key); this.onWarn('エフェクト「' + w.item.kind + '」: ' + err.message); }
      }
    }
  }
  _remove(rec) {
    try { if (rec.off) rec.off(); } catch (_) { /* 無視 */ }
    try { if (rec.ps.dispose) rec.ps.dispose(); else if (rec.ps.mesh) rec.ps.mesh.removeFromParent(); } catch (_) { /* 無視 */ }
  }
  /** 毎フレーム: オブジェクトの現在位置から発生させる。非表示・無効・強さ0 は発生しない。 */
  update(dt, doc) {
    if (!(dt > 0)) return;
    for (const rec of this.map.values()) {
      const item = rec.item;
      if (!item.enabled || item.strength <= 0) continue;
      const e = doc.entities[rec.id]; if (!e) continue;
      let hidden = false;
      for (let x = e; x; x = x.parent ? doc.entities[x.parent] : null) if (x.visible === false) { hidden = true; break; }
      if (hidden) continue;
      const g = this.getNode(rec.id); if (!g) continue;
      for (let n = g; n; n = n.parent) if (n.visible === false) { hidden = true; break; }
      if (hidden) continue;
      const m = g.updateWorldMatrix ? g.updateWorldMatrix() : g.worldMatrix;
      if (!m) continue;
      const sx = Math.hypot(m[0], m[1], m[2]), sy = Math.hypot(m[4], m[5], m[6]), sz = Math.hypot(m[8], m[9], m[10]);
      const p = effectParams(item, (sx + sy + sz) / 3 || 1);
      rec.acc += p.rate * dt;
      const n = Math.floor(rec.acc); rec.acc -= n;
      if (n <= 0) continue;
      rec.ps.emit({ x: m[12], y: m[13], z: m[14], count: n, speed: p.speed, spread: p.spread, direction: p.direction, life: p.life, size: p.size, color: hexToRgb(p.color), radius: p.radius });
    }
  }
  dispose() { for (const rec of this.map.values()) this._remove(rec); this.map.clear(); }
}
