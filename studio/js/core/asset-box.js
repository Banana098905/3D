/*
 * 自分の素材箱（Asset Box）: 自分で入れた画像・音・モデル・マテリアル等を
 * 検索・再利用・部品化し、不足と容量を見えるようにするための純粋ロジック。
 *
 * - DOM にもエンジンにも依存しない（Node でテスト可能）。
 * - アセット本体は既存の project.assets / blobs Map のまま。ここでは読み取りと
 *   「部品（Prefab）データの組み立て」だけを行い、保存形式は変えない。
 * - タグは asset.tags（文字列配列）という追加フィールド。既存の保存・ZIP・
 *   シーン JSON はアセットを clone して運ぶため、そのまま一緒に保存される。
 */
import { clone } from './util.js?v=2026-12-30-bootfix1';
import { createEntity, defaultComponent, defaultMaterialProps } from './document.js?v=2026-12-30-bootfix1';

export const ASSET_TYPE_LABELS = {
  model: 'モデル', material: 'マテリアル', physmaterial: '物理マテリアル',
  texture: '画像', script: 'スクリプト', audio: '音', prefab: '部品(Prefab)', other: 'その他',
};
export const ASSET_SORTS = [
  ['name', '名前順'], ['newest', '新しい順'], ['oldest', '古い順'],
  ['size-desc', '容量が大きい順'], ['size-asc', '容量が小さい順'], ['type', '種類順'],
];

/** タグ入力（文字列 or 配列）を正規化する。空白・重複・長すぎるタグを落とす。 */
export function normalizeTags(input) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[,、\s]+/);
  const out = [];
  for (const t of raw) {
    const tag = String(t || '').trim().replace(/^#/, '').slice(0, 32);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= 16) break;
  }
  return out;
}
export const assetTags = a => normalizeTags(a && a.tags);

const utf8Bytes = s => new TextEncoder().encode(String(s || '')).length;

/**
 * アセット 1 個の容量（バイト）。
 * blob 保存は blobs の実サイズ（無ければ meta.size）、inline は中身の UTF-8 長。
 */
export function assetByteSize(a, blobs = null) {
  if (!a) return 0;
  if (a.storage === 'blob') {
    const b = blobs && typeof blobs.get === 'function' ? blobs.get(a.id) : null;
    if (b && typeof b.size === 'number') return b.size;
    return typeof a.size === 'number' ? a.size : 0;
  }
  if (typeof a.text === 'string') return utf8Bytes(a.text);
  if (a.data !== undefined) { try { return utf8Bytes(JSON.stringify(a.data)); } catch (_) { return 0; } }
  return typeof a.size === 'number' ? a.size : 0;
}

/** blob 保存なのに実体が無い（不足）か。blobs を渡さない場合は判定しない。 */
export function isMissingBlob(a, blobs) {
  return !!(a && a.storage === 'blob' && blobs && typeof blobs.has === 'function' && !blobs.has(a.id));
}

/* ------------------------------------------------------------------ 参照の収集 */

/**
 * シーン群とアセット同士が参照しているアセット ID → 参照元ラベル配列。
 * 既存 AssetLibrary.usages と同じ参照箇所に、Prefab 内・Audio・Scripts 等を加えたもの。
 */
export function collectAssetReferences(scenes = [], assets = {}) {
  const refs = new Map();
  const add = (id, label) => { if (!id) return; if (!refs.has(id)) refs.set(id, []); refs.get(id).push(label); };
  const scanEntity = (e, sceneName) => {
    const C = (e && e.components) || {}, label = sceneName + ' / ' + (e && e.name ? e.name : '(無名)');
    if (C.Mesh && C.Mesh.asset) add(C.Mesh.asset, label);
    if (C.Material) {
      if (C.Material.asset) add(C.Material.asset, label);
      const p = C.Material.props || {};
      if (p.map) add(p.map, label); if (p.normalMap) add(p.normalMap, label);
    }
    if (C.Collider && C.Collider.physMaterial) add(C.Collider.physMaterial, label);
    if (C.Audio && C.Audio.asset) add(C.Audio.asset, label);
    if (C.Scripts && Array.isArray(C.Scripts.items)) for (const it of C.Scripts.items) if (it && it.script) add(it.script, label);
    if (e && e.prefab) add(e.prefab, label);
  };
  for (const s of scenes || []) {
    if (!s || !s.entities) continue;
    for (const eid in s.entities) scanEntity(s.entities[eid], s.name || 'Scene');
  }
  for (const a of Object.values(assets || {})) {
    if (!a) continue;
    if (a.type === 'material' && a.data) { if (a.data.map) add(a.data.map, 'Material: ' + a.name); if (a.data.normalMap) add(a.data.normalMap, 'Material: ' + a.name); }
    if (a.type === 'prefab' && a.data && Array.isArray(a.data.entities)) {
      for (const e of a.data.entities) scanEntity(e, 'Prefab: ' + a.name);
    }
  }
  return refs;
}

/**
 * 不足の一覧。
 *  - kind:'blob'      … アセットはあるが実ファイル（blob）が無い
 *  - kind:'reference' … 参照されている ID のアセット自体が無い
 */
export function missingAssets(assets = {}, { blobs = null, scenes = [] } = {}) {
  const out = [];
  for (const a of Object.values(assets || {})) {
    if (isMissingBlob(a, blobs)) out.push({ id: a.id, name: a.name, type: a.type, kind: 'blob', from: [] });
  }
  const refs = collectAssetReferences(scenes, assets);
  for (const [id, from] of refs) {
    if (!assets[id]) out.push({ id, name: id, type: null, kind: 'reference', from: from.slice() });
  }
  return out.sort((x, y) => String(x.name).localeCompare(String(y.name)));
}

/** 素材箱全体の集計（件数・容量・種類別・不足・未使用・タグ一覧・重複候補）。 */
export function summarizeAssetBox(assets = {}, { blobs = null, scenes = [] } = {}) {
  const list = Object.values(assets || {}).filter(Boolean);
  const refs = collectAssetReferences(scenes, assets);
  const byType = {};
  let totalBytes = 0;
  const tagSet = new Set();
  for (const a of list) {
    const size = assetByteSize(a, blobs); totalBytes += size;
    const t = byType[a.type] || (byType[a.type] = { type: a.type, label: ASSET_TYPE_LABELS[a.type] || a.type, count: 0, bytes: 0 });
    t.count++; t.bytes += size;
    for (const tag of assetTags(a)) tagSet.add(tag);
  }
  const missing = missingAssets(assets, { blobs, scenes });
  const unused = list.filter(a => !refs.has(a.id)).map(a => a.id);
  return {
    count: list.length, totalBytes, byType,
    missing, missingCount: missing.length,
    unused, unusedCount: unused.length,
    tags: Array.from(tagSet).sort((x, y) => x.localeCompare(y)),
    duplicates: duplicateGroups(list, blobs),
  };
}

/** 同じ名前（拡張子込み・大小無視）か、同じ種類+容量の組を重複候補として返す。 */
export function duplicateGroups(list, blobs = null) {
  const groups = new Map();
  const push = (key, a) => { if (!groups.has(key)) groups.set(key, []); groups.get(key).push(a.id); };
  for (const a of list || []) {
    if (!a) continue;
    push('name:' + String(a.name || '').trim().toLowerCase(), a);
    const size = assetByteSize(a, blobs);
    if (a.storage === 'blob' && size > 0) push('size:' + a.type + ':' + size, a);
  }
  const seen = new Set(), out = [];
  for (const [key, ids] of groups) {
    if (ids.length < 2) continue;
    const sig = ids.slice().sort().join(',');
    if (seen.has(sig)) continue; seen.add(sig);
    out.push({ key, ids: ids.slice() });
  }
  return out;
}

/* ------------------------------------------------------------------ 検索・並び替え */

/**
 * 検索文字列を解釈する。空白区切りは AND。
 *   type:model / 種類:画像 … 種類で絞る（英語 ID でも日本語ラベルでも可）
 *   tag:水 / #水           … タグで絞る
 *   folder:Models          … フォルダ名の部分一致
 *   ext:png                … 拡張子
 *   それ以外               … 名前・フォルダ・タグ・種類ラベルの部分一致
 */
export function parseAssetQuery(query) {
  const out = { terms: [], types: [], tags: [], folders: [], exts: [] };
  const typeByLabel = {};
  for (const [id, label] of Object.entries(ASSET_TYPE_LABELS)) { typeByLabel[id] = id; typeByLabel[label] = id; }
  for (const tok of String(query || '').trim().split(/\s+/).filter(Boolean)) {
    const m = /^([^:：]+)[:：](.+)$/.exec(tok);
    if (m) {
      const k = m[1].toLowerCase(), v = m[2];
      if (k === 'type' || k === '種類') { const t = typeByLabel[v] || typeByLabel[v.toLowerCase()]; if (t) { out.types.push(t); continue; } }
      if (k === 'tag' || k === 'タグ') { out.tags.push(v.replace(/^#/, '')); continue; }
      if (k === 'folder' || k === 'フォルダ') { out.folders.push(v.toLowerCase()); continue; }
      if (k === 'ext' || k === '拡張子') { out.exts.push(v.replace(/^\./, '').toLowerCase()); continue; }
    }
    if (tok.startsWith('#') && tok.length > 1) { out.tags.push(tok.slice(1)); continue; }
    out.terms.push(tok.toLowerCase());
  }
  return out;
}

export function matchesAssetQuery(a, parsed) {
  if (!a) return false;
  const tags = assetTags(a);
  if (parsed.types.length && !parsed.types.includes(a.type)) return false;
  for (const t of parsed.tags) if (!tags.some(x => x.toLowerCase().includes(t.toLowerCase()))) return false;
  for (const f of parsed.folders) if (!String(a.folder || '').toLowerCase().includes(f)) return false;
  for (const e of parsed.exts) if (String(a.ext || '').toLowerCase() !== e) return false;
  const hay = [a.name, a.folder, a.type, ASSET_TYPE_LABELS[a.type] || '', a.ext || '', ...tags].join(' ').toLowerCase();
  for (const term of parsed.terms) if (!hay.includes(term)) return false;
  return true;
}

const byName = (x, y) => String(x.asset.name).localeCompare(String(y.asset.name), 'ja');
export function sortAssetEntries(entries, sort = 'name') {
  const arr = entries.slice();
  switch (sort) {
    case 'newest': arr.sort((x, y) => (y.asset.createdAt || 0) - (x.asset.createdAt || 0) || byName(x, y)); break;
    case 'oldest': arr.sort((x, y) => (x.asset.createdAt || 0) - (y.asset.createdAt || 0) || byName(x, y)); break;
    case 'size-desc': arr.sort((x, y) => y.size - x.size || byName(x, y)); break;
    case 'size-asc': arr.sort((x, y) => x.size - y.size || byName(x, y)); break;
    case 'type': arr.sort((x, y) => String(x.asset.type).localeCompare(String(y.asset.type)) || byName(x, y)); break;
    default: arr.sort(byName);
  }
  return arr;
}

/**
 * 素材箱の検索。返り値は注釈付きエントリ配列:
 *   { asset, size, missing, usageCount, usages, tags }
 */
export function searchAssetBox(assets = {}, { query = '', type = null, sort = 'name', onlyMissing = false, onlyUnused = false, blobs = null, scenes = [] } = {}) {
  const parsed = parseAssetQuery(query);
  const refs = collectAssetReferences(scenes, assets);
  const missingIds = new Set(missingAssets(assets, { blobs, scenes }).map(m => m.id));
  let entries = Object.values(assets || {}).filter(Boolean)
    .filter(a => !type || a.type === type)
    .filter(a => matchesAssetQuery(a, parsed))
    .map(a => ({
      asset: a, size: assetByteSize(a, blobs), missing: missingIds.has(a.id),
      usages: refs.get(a.id) || [], usageCount: (refs.get(a.id) || []).length, tags: assetTags(a),
    }));
  if (onlyMissing) entries = entries.filter(e => e.missing);
  if (onlyUnused) entries = entries.filter(e => e.usageCount === 0);
  return sortAssetEntries(entries, sort);
}

/* ------------------------------------------------------------------ 再利用・部品化 */

/** このアセットを「使う」と何が起きるか（UI のボタン名と処理の対応表）。 */
export function reuseActionFor(a) {
  if (!a) return { kind: 'none', label: '使う' };
  switch (a.type) {
    case 'model': return { kind: 'place-model', label: 'シーンに配置' };
    case 'prefab': return { kind: 'place-prefab', label: 'シーンに配置' };
    case 'material': return { kind: 'apply-material', label: '選択中へマテリアルを適用' };
    case 'texture': return { kind: 'apply-texture', label: '選択中のテクスチャにする' };
    case 'audio': return { kind: 'apply-audio', label: '選択中の音にする' };
    case 'script': return { kind: 'attach-script', label: '選択中へスクリプトを付ける' };
    default: return { kind: 'none', label: '使う' };
  }
}

/**
 * アセット 1 個を部品（Prefab データ {rootId, entities}）にする。
 * 既存の makePrefabData と同じ形なので instantiatePrefab でそのまま置ける。
 * prefab 自身と other は部品化できない（null）。
 */
export function makePartPrefabData(a) {
  if (!a || a.type === 'prefab' || a.type === 'other') return null;
  const base = String(a.name || 'Part').replace(/\.[^.]+$/, '');
  const e = createEntity({ name: base });
  if (a.type === 'model') {
    e.components.Mesh = Object.assign(defaultComponent('Mesh'), { primitive: 'model', asset: a.id });
    e.components.Material = defaultComponent('Material');
  } else if (a.type === 'material') {
    e.components.Mesh = defaultComponent('Mesh');
    e.components.Material = { asset: a.id, props: defaultMaterialProps() };
  } else if (a.type === 'texture') {
    e.components.Mesh = Object.assign(defaultComponent('Mesh'), { primitive: 'plane' });
    e.components.Material = { asset: null, props: Object.assign(defaultMaterialProps(), { map: a.id, doubleSided: true }) };
    e.rotation = [-90, 0, 0];
  } else if (a.type === 'audio') {
    e.components.Audio = Object.assign(defaultComponent('Audio'), { asset: a.id });
  } else if (a.type === 'script') {
    e.components.Scripts = { items: [{ script: a.id, enabled: true, props: {} }] };
  } else if (a.type === 'physmaterial') {
    e.components.Mesh = defaultComponent('Mesh');
    e.components.Material = defaultComponent('Material');
    e.components.Collider = Object.assign(defaultComponent('Collider'), { physMaterial: a.id });
    e.components.RigidBody = defaultComponent('RigidBody');
  } else return null;
  return { rootId: e.id, entities: [clone(e)] };
}
