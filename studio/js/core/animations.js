/*
 * アニメーション: 選択したオブジェクトに付ける動きのプリセット（浮く・回る・揺れる等）。
 *
 * - データは Animation コンポーネント { items: [{ kind, speed, amount, enabled }] }。
 *   1 オブジェクトに種類の違う動きを複数付けられる（同じ種類は 1 つまで）。
 *   speed（速さ）・amount（大きさ＝振れ幅）はどちらも 0〜3、既定 1。
 * - AnimationPlayer は編集ビューポート（プレビュー）と Play の両方で使う共有ランタイム。
 *   元の姿勢（位置・回転・大きさ）を基準に相対オフセットを重ねるだけで、シーンデータは書き換えない。
 *   外す・無効化すると元の姿勢に戻る。非表示オブジェクトは動かさない。
 * - 物理・スクリプト・ギズモ等が外から姿勢を書き換えたら、それを新しい基準として引き継ぐ
 *   （アニメーションが物理の動きを打ち消さない）。描画直前（beforeRender）に適用する前提。
 * - このファイル自体はエンジンに依存しない。種類定義とオフセット計算は純粋関数なので Node でテストできる。
 */
import { eulerToQuat, quatMul, quatNorm } from './mathx.js?v=2026-12-30-bootfix1';

const K = (id, name, icon, o) => ({ id, name, icon, ...o });

/**
 * 動きの種類。offset は位相 phase（= 経過秒 × speed）から計算する。
 * amplitude = amount 1 のときの振れ幅（m / 度 / 倍率）、freq = phase 1 秒あたりの周期数。
 * すべて phase 0 でオフセット 0（付けた瞬間に跳ばない）。
 */
export const ANIMATION_KINDS = [
  K('float', 'ふわふわ浮く', 'anim-float', { amplitude: 0.25, freq: 0.5, unit: 'm' }),
  K('spin', 'ゆっくり回る', 'rotate', { amplitude: 45, freq: 0, unit: 'deg/s' }),
  K('sway', '左右に揺れる', 'anim-sway', { amplitude: 15, freq: 0.5, unit: 'deg' }),
  K('breathe', '呼吸する', 'anim-breathe', { amplitude: 0.08, freq: 0.4, unit: 'ratio' }),
  K('patrol', '行ったり来たり', 'anim-patrol', { amplitude: 0.8, freq: 0.25, unit: 'm' }),
  K('bounce', '跳ねる', 'anim-bounce', { amplitude: 0.5, freq: 1, unit: 'm' }),
];
export const ANIMATION_KIND_IDS = ANIMATION_KINDS.map(k => k.id);
export const animationKind = id => ANIMATION_KINDS.find(k => k.id === id) || null;

export const SPEED_MIN = 0, SPEED_MAX = 3, AMOUNT_MIN = 0, AMOUNT_MAX = 3;
const clampRange = (v, min, max) => (typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : 1);
export const clampSpeed = v => clampRange(v, SPEED_MIN, SPEED_MAX);
export const clampAmount = v => clampRange(v, AMOUNT_MIN, AMOUNT_MAX);

/** 1 件のアニメーション項目を安全な形に整える。未知の種類は null。 */
export function sanitizeAnimationItem(input) {
  if (!input || typeof input !== 'object') return null;
  const kind = animationKind(input.kind); if (!kind) return null;
  return {
    kind: kind.id,
    speed: clampSpeed(input.speed === undefined ? 1 : input.speed),
    amount: clampAmount(input.amount === undefined ? 1 : input.amount),
    enabled: input.enabled !== false,
  };
}

/** Animation コンポーネント全体を整える（同じ種類の重複は最初の 1 件だけ残す）。 */
export function normalizeAnimations(comp) {
  const items = [], seen = new Set();
  for (const raw of (comp && Array.isArray(comp.items) ? comp.items : [])) {
    const item = sanitizeAnimationItem(raw);
    if (item && !seen.has(item.kind)) { seen.add(item.kind); items.push(item); }
  }
  return { items };
}

export function defaultAnimationItem(kindId = 'float') {
  const kind = animationKind(kindId) || ANIMATION_KINDS[0];
  return { kind: kind.id, speed: 1, amount: 1, enabled: true };
}
export function defaultAnimationComponent() { return { items: [defaultAnimationItem('float')] }; }

const TAU = Math.PI * 2;
export const zeroOffset = () => ({ position: [0, 0, 0], rotation: [0, 0, 0], scaleFactor: 1 });

/**
 * 1 件分のオフセット。phase は速さ適用済みの経過秒（= t × speed）。
 * position は親空間での移動量 (m)、rotation はオイラー角の加算分 (度)、scaleFactor は大きさの倍率。
 */
export function animationItemOffset(item, phase) {
  const kind = animationKind(item && item.kind);
  const off = zeroOffset();
  if (!kind || !item || item.enabled === false) return off;
  const amount = clampAmount(item.amount === undefined ? 1 : item.amount);
  const t = typeof phase === 'number' && isFinite(phase) ? phase : 0;
  if (amount <= 0) return off;
  const a = kind.amplitude * amount;
  switch (kind.id) {
    case 'float': off.position[1] = a * Math.sin(TAU * kind.freq * t); break;
    case 'spin': off.rotation[1] = a * t; break;
    case 'sway': off.rotation[2] = a * Math.sin(TAU * kind.freq * t); break;
    case 'breathe': off.scaleFactor = 1 + a * Math.sin(TAU * kind.freq * t); break;
    case 'patrol': off.position[0] = a * Math.sin(TAU * kind.freq * t); break;
    case 'bounce': off.position[1] = a * Math.abs(Math.sin(Math.PI * kind.freq * t)); break;
    default: break;
  }
  return off;
}

/** 複数の動きを合成したオフセット。t は経過秒（各項目の speed を掛けて位相にする）。 */
export function animationOffset(items, t) {
  const off = zeroOffset();
  for (const raw of (Array.isArray(items) ? items : [])) {
    const item = sanitizeAnimationItem(raw); if (!item) continue;
    const o = animationItemOffset(item, (typeof t === 'number' && isFinite(t) ? t : 0) * item.speed);
    off.position[0] += o.position[0]; off.position[1] += o.position[1]; off.position[2] += o.position[2];
    off.rotation[0] += o.rotation[0]; off.rotation[1] += o.rotation[1]; off.rotation[2] += o.rotation[2];
    off.scaleFactor *= o.scaleFactor;
  }
  return off;
}

/** 基準姿勢 { p, q, s } にオフセットを重ねた姿勢を返す（純粋関数）。 */
export function applyOffsetToPose(base, off) {
  return {
    p: [base.p[0] + off.position[0], base.p[1] + off.position[1], base.p[2] + off.position[2]],
    q: quatNorm(quatMul(base.q, eulerToQuat(off.rotation))),
    s: [base.s[0] * off.scaleFactor, base.s[1] * off.scaleFactor, base.s[2] * off.scaleFactor],
  };
}

const readPose = node => ({
  p: [node.position[0], node.position[1], node.position[2]],
  q: [node.quaternion[0], node.quaternion[1], node.quaternion[2], node.quaternion[3]],
  s: [node.scale[0], node.scale[1], node.scale[2]],
});
function writePose(node, pose) {
  if (node.setPosition) node.setPosition(pose.p[0], pose.p[1], pose.p[2]); else { node.position[0] = pose.p[0]; node.position[1] = pose.p[1]; node.position[2] = pose.p[2]; }
  if (node.setQuaternion) node.setQuaternion(pose.q[0], pose.q[1], pose.q[2], pose.q[3]); else { node.quaternion[0] = pose.q[0]; node.quaternion[1] = pose.q[1]; node.quaternion[2] = pose.q[2]; node.quaternion[3] = pose.q[3]; }
  if (node.setScale) node.setScale(pose.s[0], pose.s[1], pose.s[2]); else { node.scale[0] = pose.s[0]; node.scale[1] = pose.s[1]; node.scale[2] = pose.s[2]; }
}
const EPS = 1e-9;
const nearArr = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= EPS * Math.max(1, Math.abs(v), Math.abs(b[i])));
const samePose = (a, b) => !!a && !!b && nearArr(a.p, b.p) && nearArr(a.s, b.s) && (nearArr(a.q, b.q) || nearArr(a.q, b.q.map(v => -v)));

/**
 * アニメーションの再生ランタイム（編集プレビュー / Play 共通）。
 * @param {{getNode:Function}} o getNode(entityId) は position/quaternion/scale と visible/parent を持つノードを返す。
 * 使い方: sync(doc) で対象を合わせ、毎フレーム描画直前に update(dt, doc) を呼ぶ。
 */
export class AnimationPlayer {
  constructor(o) {
    this.getNode = o.getNode;
    this.records = new Map(); // id -> { items, phases:Map(kind->phase), base, lastWritten }
    this.affectsLights = false;
  }
  /** 動いている（有効・振れ幅>0・速さ>0）項目があるか。オーバーレイ再描画の要否に使う。 */
  get active() {
    for (const rec of this.records.values()) if (rec.items.some(i => i.enabled && i.amount > 0 && i.speed > 0)) return true;
    return false;
  }
  /** シーンデータに合わせて対象を作る / 外す / 更新する。外れた物は元の姿勢に戻す。 */
  sync(doc) {
    const want = new Map();
    for (const e of Object.values(doc.entities)) {
      const comp = e.components && e.components.Animation; if (!comp) continue;
      const items = normalizeAnimations(comp).items;
      if (items.length) want.set(e.id, items);
    }
    for (const [id, rec] of Array.from(this.records)) {
      if (!want.has(id)) { this._restore(id, rec); this.records.delete(id); }
    }
    for (const [id, items] of want) {
      let rec = this.records.get(id);
      if (!rec) { rec = { items, phases: new Map(), base: null, lastWritten: null }; this.records.set(id, rec); }
      else {
        const kinds = new Set(items.map(i => i.kind));
        for (const kind of Array.from(rec.phases.keys())) if (!kinds.has(kind)) rec.phases.delete(kind);
        rec.items = items;
        // 無効化・振れ幅変更などは次の update を待たず今の位相で反映する
        this._apply(id, rec, doc, 0);
      }
    }
    this.affectsLights = this._calcAffectsLights(doc);
  }
  _calcAffectsLights(doc) {
    if (!this.records.size) return false;
    for (const e of Object.values(doc.entities)) {
      if (!e.components || !e.components.Light || e.components.Light.kind !== 'directional') continue;
      for (let x = e; x; x = x.parent ? doc.entities[x.parent] : null) if (this.records.has(x.id)) return true;
    }
    return false;
  }
  _hidden(id, doc, node) {
    for (let x = doc.entities[id]; x; x = x.parent ? doc.entities[x.parent] : null) if (x.visible === false) return true;
    for (let n = node; n; n = n.parent) if (n.visible === false) return true;
    return false;
  }
  _offsetNow(rec) {
    const off = zeroOffset();
    for (const item of rec.items) {
      const o = animationItemOffset(item, rec.phases.get(item.kind) || 0);
      off.position[0] += o.position[0]; off.position[1] += o.position[1]; off.position[2] += o.position[2];
      off.rotation[0] += o.rotation[0]; off.rotation[1] += o.rotation[1]; off.rotation[2] += o.rotation[2];
      off.scaleFactor *= o.scaleFactor;
    }
    return off;
  }
  /** 自分が最後に書いた姿勢のままなら基準姿勢へ戻す（外から書き換えられていたら触らない）。 */
  _restore(id, rec) {
    if (!rec.base || !rec.lastWritten) return;
    const node = this.getNode(id); if (!node) return;
    if (samePose(readPose(node), rec.lastWritten)) writePose(node, rec.base);
    rec.lastWritten = null;
  }
  _apply(id, rec, doc, dt) {
    const node = this.getNode(id); if (!node || !doc.entities[id]) return;
    if (this._hidden(id, doc, node)) { this._restore(id, rec); return; }
    if (dt > 0) for (const item of rec.items) if (item.enabled) rec.phases.set(item.kind, (rec.phases.get(item.kind) || 0) + dt * item.speed);
    const current = readPose(node);
    // 基準が未取得、または外（物理・スクリプト・編集）から姿勢が書き換えられたら、それを新しい基準にする
    if (!rec.base || !samePose(current, rec.lastWritten)) rec.base = current;
    const pose = applyOffsetToPose(rec.base, this._offsetNow(rec));
    writePose(node, pose);
    rec.lastWritten = readPose(node);
  }
  /** 毎フレーム（描画直前）: 位相を進めて姿勢へ反映する。非表示は動かさない。 */
  update(dt, doc) {
    const step = typeof dt === 'number' && isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    for (const [id, rec] of this.records) this._apply(id, rec, doc, step);
  }
  /** 対象をすべて外して元の姿勢に戻す。 */
  dispose() {
    for (const [id, rec] of this.records) this._restore(id, rec);
    this.records.clear(); this.affectsLights = false;
  }
  /** ノードごと作り直される時（シーン切替）用: 復元せず記録だけ捨てる。 */
  reset() { this.records.clear(); this.affectsLights = false; }
}
