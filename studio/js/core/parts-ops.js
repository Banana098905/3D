/*
 * 合体・くり抜き・部品化の完成度を上げる純粋ロジック。
 *
 * 合体（union）: 既存の studio.unionSelection() は「1つの親の下へまとめる」方式で、
 *   部品ごとの色・マテリアルが残る。ここではその内訳（部品数・マテリアル数・
 *   描画回数の見積もり・おおよその範囲）を数値で出し、共通マテリアル化の
 *   変更計画（色だけでなく全プロパティ）を作る。
 * くり抜き（subtract）/ 重なり（intersect）: NOT IMPLEMENTED。
 *   本物の形の演算（CSG）にはメッシュ同士の交差計算が要り、Studio の
 *   プリミティブ/モデル両対応では未実装。見た目だけの偽装はしない。
 * 部品化（Prefab）: 差分上書きを名前ではなく構造パス（子インデックスの列）で
 *   記録する拡張版。色だけでなくマテリアル全プロパティ・表示/非表示・
 *   子の姿勢まで保持し、部品を反映しても上書きが残る。旧形式
 *   { position, rotation, scale, colors } も読める。
 */
import { clone, deepEqual } from './util.js?v=2026-12-30-bootfix3';
import { subtreeIds, worldMatrix } from './document.js?v=2026-12-30-bootfix3';
import { mPoint } from './mathx.js?v=2026-12-30-bootfix3';

export const BOOLEAN_OPS = {
  union: { status: 'implemented-grouping', label: '合体', note: '1つの親の下へまとめ、色・マテリアルは部品ごとに残ります。描画回数はマテリアルの数だけ残ります（1メッシュへの統合ではありません）。' },
  subtract: { status: 'NOT IMPLEMENTED', label: 'くり抜き', note: '形の演算（CSG）は未実装です。穴を開けたい場合は、くり抜く形を置かずに部品を組み合わせるか、モデル側で作って取り込んでください。見た目だけの偽装はしません。' },
  intersect: { status: 'NOT IMPLEMENTED', label: '重なり', note: '形の演算（CSG）は未実装です。重なった部分だけを残す処理はできません。' }
};
/** くり抜き/重なりを頼まれたときの正直な答え（実行したふりをしない）。 */
export function booleanOpStatus(op) {
  const info = BOOLEAN_OPS[op];
  if (!info) return { ok: false, op, status: 'unknown', message: '未知の演算です: ' + op };
  return { ok: info.status !== 'NOT IMPLEMENTED', op, status: info.status, message: info.label + ': ' + info.note };
}

function materialKey(e) {
  const M = e.components && e.components.Material;
  if (!M) return null;
  return (M.asset || '') + '|' + JSON.stringify(M.props || {});
}

/** 合体（または任意の部分木）の内訳。bounds は単位プリミティブ前提のおおよその範囲。 */
export function unionReport(scene, rootId) {
  const ids = subtreeIds(scene, rootId);
  const root = scene.entities[rootId];
  if (!root) return null;
  const meshes = [], colors = new Set(), materials = new Set();
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], bounded = 0;
  for (const id of ids) {
    const e = scene.entities[id];
    if (e.components && e.components.Mesh) {
      meshes.push(id);
      const key = materialKey(e);
      if (key) { materials.add(key); const c = e.components.Material.props && e.components.Material.props.color; if (c) colors.add(c); }
      // 単位立方体の8頂点をワールド行列で写した範囲（モデル実寸は分からないので概算と明記）
      const m = worldMatrix(scene, id);
      for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) {
        const p = mPoint(m, [sx, sy, sz]);
        for (let i = 0; i < 3; i++) { if (p[i] < min[i]) min[i] = p[i]; if (p[i] > max[i]) max[i] = p[i]; }
      }
      bounded++;
    }
  }
  return {
    rootId, name: root.name, isUnion: !!root.union,
    colorMode: root.union ? root.union.colorMode || 'keep' : null,
    memberCount: ids.length - 1, meshCount: meshes.length,
    materialCount: materials.size, colors: Array.from(colors),
    drawCallsEstimate: meshes.length,
    boundsApprox: bounded ? { min, max, size: max.map((v, i) => v - min[i]) } : null,
    note: '範囲は単位プリミティブ前提の概算です。描画回数はメッシュ数の見積もりで、実測ではありません。'
  };
}

/**
 * 合体全体を共通マテリアルにする変更計画（明示的操作用）。
 * 戻り値 [{ id, path, before, after }]。適用は呼び出し側が Command で行う。
 */
export function planCommonMaterial(scene, rootId, props) {
  const changes = [];
  for (const id of subtreeIds(scene, rootId)) {
    const e = scene.entities[id];
    const M = e.components && e.components.Material;
    if (!M) continue;
    const after = Object.assign(clone(M.props || {}), clone(props));
    if (!deepEqual(M.props, after)) changes.push({ id, path: 'components.Material.props', before: clone(M.props), after });
  }
  return changes;
}

/* ------------------------------------------------------------------ 部品の差分上書き（拡張版） */
/** 部分木を構造パス（'' = 根、'0' = 1番目の子、'0/2' = その3番目の子…）で列挙。 */
export function subtreeByPath(scene, rootId) {
  const out = new Map();
  const walk = (id, path) => {
    const e = scene.entities[id]; if (!e) return;
    out.set(path, e);
    (e.children || []).forEach((cid, i) => walk(cid, path === '' ? String(i) : path + '/' + i));
  };
  walk(rootId, '');
  return out;
}
function prefabByPath(data) {
  const byId = new Map((data.entities || []).map(e => [e.id, e]));
  const out = new Map();
  const walk = (id, path) => {
    const e = byId.get(id); if (!e) return;
    out.set(path, e);
    (e.children || []).forEach((cid, i) => walk(cid, path === '' ? String(i) : path + '/' + i));
  };
  walk(data.rootId, '');
  return out;
}

const OVERRIDE_FIELDS = ['name', 'visible', 'position', 'rotation', 'scale'];
/**
 * 配置が部品の元データと違う点だけを差分上書きとして記録する（拡張版）。
 * prefabData が無ければ今の姿勢・マテリアルを全部記録する。
 * 戻り値 { version:2, position, rotation, scale, nodes:{ [path]: {...} }, colors:{...} }
 * （colors は旧形式互換のため名前→色も併記する）
 */
export function capturePrefabOverrides(scene, rootId, prefabData = null) {
  const root = scene.entities[rootId];
  if (!root) return null;
  const mine = subtreeByPath(scene, rootId);
  const base = prefabData ? prefabByPath(prefabData) : null;
  const nodes = {}, colors = {};
  for (const [path, e] of mine) {
    const b = base ? base.get(path) : null;
    const rec = {};
    for (const f of OVERRIDE_FIELDS) {
      if (path === '' && (f === 'position' || f === 'rotation' || f === 'scale')) continue; // 根の姿勢は上位に持つ
      if (!b || !deepEqual(e[f], b[f])) rec[f] = clone(e[f]);
    }
    const M = e.components && e.components.Material;
    if (M) {
      colors[e.name] = M.props && M.props.color;
      const bM = b && b.components && b.components.Material;
      if (!bM || !deepEqual(M.props, bM.props) || M.asset !== bM.asset)
        rec.material = { asset: M.asset || null, props: clone(M.props || {}) };
    }
    if (Object.keys(rec).length) nodes[path] = rec;
  }
  return {
    version: 2,
    position: root.position.slice(), rotation: root.rotation.slice(), scale: root.scale.slice(),
    name: root.name, nodes, colors
  };
}

/**
 * 差分上書きを、作り直した配置（entities 配列 + rootId）へ重ねる。
 * 旧形式 { position, rotation, scale, colors } も受ける。
 * 戻り値 { applied: [path...], missing: [path...] }（構造が変わって当て先が無いもの）。
 */
export function applyPrefabOverrides(entities, rootId, overrides) {
  const applied = [], missing = [];
  if (!overrides) return { applied, missing };
  const byId = new Map(entities.map(e => [e.id, e]));
  const byPath = new Map();
  const walk = (id, path) => {
    const e = byId.get(id); if (!e) return;
    byPath.set(path, e);
    (e.children || []).forEach((cid, i) => walk(cid, path === '' ? String(i) : path + '/' + i));
  };
  walk(rootId, '');
  const root = byId.get(rootId);
  if (root) {
    if (overrides.position) root.position = overrides.position.slice();
    if (overrides.rotation) root.rotation = overrides.rotation.slice();
    if (overrides.scale) root.scale = overrides.scale.slice();
    if (overrides.name) root.name = overrides.name;
  }
  if (overrides.nodes) {
    for (const [path, rec] of Object.entries(overrides.nodes)) {
      const e = byPath.get(path);
      if (!e) { missing.push(path); continue; }
      for (const f of OVERRIDE_FIELDS) if (rec[f] !== undefined) e[f] = clone(rec[f]);
      if (rec.material && e.components) {
        e.components.Material = e.components.Material || { asset: null, props: {} };
        e.components.Material.asset = rec.material.asset;
        e.components.Material.props = clone(rec.material.props);
      }
      applied.push(path);
    }
  } else if (overrides.colors) {
    // 旧形式: 名前で色を当てる（同名が複数あると全部に当たる。旧仕様のまま）
    for (const e of entities) {
      const c = overrides.colors[e.name];
      if (c && e.components && e.components.Material && e.components.Material.props) e.components.Material.props.color = c;
    }
    applied.push('(旧形式の色)');
  }
  return { applied, missing };
}

/** 配置と部品元データの差分（部品を反映すると何が変わるかの事前確認用）。 */
export function diffPrefabInstance(scene, rootId, prefabData) {
  const mine = subtreeByPath(scene, rootId);
  const base = prefabData ? prefabByPath(prefabData) : new Map();
  const added = [], removed = [], changed = [];
  for (const [path, e] of mine) if (!base.has(path)) added.push({ path, name: e.name });
  for (const [path, e] of base) {
    const m = mine.get(path);
    if (!m) { removed.push({ path, name: e.name }); continue; }
    const fields = [];
    for (const f of OVERRIDE_FIELDS) if (!deepEqual(m[f], e[f])) fields.push(f);
    const mM = m.components && m.components.Material, bM = e.components && e.components.Material;
    if (!deepEqual(mM && mM.props, bM && bM.props) || (mM && mM.asset) !== (bM && bM.asset)) fields.push('material');
    const mTypes = Object.keys(m.components || {}).sort().join(','), bTypes = Object.keys(e.components || {}).sort().join(',');
    if (mTypes !== bTypes) fields.push('components');
    if (fields.length) changed.push({ path, name: m.name, fields });
  }
  return { added, removed, changed, total: added.length + removed.length + changed.length };
}
