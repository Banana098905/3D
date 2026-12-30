/*
 * 版の比較・復旧・共同編集の下地（純粋ロジック。DOM/エンジン非依存）。
 *
 * できること:
 *   - スナップショット（プロジェクト全体の控え）の作成・保存リング・復旧候補の列挙
 *   - 2つの版の差分（シーン/エンティティ/アセット/設定をパス単位で）
 *   - 三方向マージ（共通の祖先 base に対して mine/theirs を合わせ、競合を列挙）
 *   - 操作ログ（作者・Lamport 時計つき）の記録と、ファイル交換での合流・競合検出
 * できないこと（PARTIAL）:
 *   - 同時編集の通信（サーバー/WebRTC 等）は無い。共同編集は「ファイルやログを
 *     渡し合ってマージする」形まで。リアルタイム同期は NOT IMPLEMENTED。
 * ハッシュは変更検出用の cyrb53（暗号用途ではない）。
 */
import { clone, uid, deepEqual } from './util.js?v=2026-12-30-bootfix1';

export const SNAPSHOT_FORMAT = 'massive-engine-studio-snapshot';
export const SNAPSHOT_VERSION = 1;
export const OPLOG_FORMAT = 'massive-engine-studio-oplog';

/** キー順に依存しない JSON 文字列化（差分・ハッシュの基準）。 */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value === undefined ? null : value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

/** 変更検出用ハッシュ（cyrb53、16進文字列）。 */
export function hashValue(value) {
  const str = typeof value === 'string' ? value : stableStringify(value);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * パス単位の深い差分。配列は「まるごと1値」として扱う（要素の対応付けを推測しない）。
 * 戻り値 [{ path, kind:'added'|'removed'|'changed', before, after }]
 */
export function diffValues(a, b, path = '', out = [], limit = 500) {
  if (out.length >= limit) return out;
  if (deepEqual(a, b)) return out;
  if (isObj(a) && isObj(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const p = path ? path + '.' + k : k;
      if (!(k in a)) out.push({ path: p, kind: 'added', before: undefined, after: clone(b[k]) });
      else if (!(k in b)) out.push({ path: p, kind: 'removed', before: clone(a[k]), after: undefined });
      else diffValues(a[k], b[k], p, out, limit);
      if (out.length >= limit) return out;
    }
    return out;
  }
  out.push({ path: path || '(root)', kind: a === undefined ? 'added' : b === undefined ? 'removed' : 'changed', before: clone(a), after: clone(b) });
  return out;
}

function entityLabel(scene, id) {
  const e = scene && scene.entities && scene.entities[id];
  return e ? e.name : id;
}

/** シーン同士の差分（エンティティ単位 + 設定パス）。 */
export function diffScenesDetailed(a, b, { limit = 500 } = {}) {
  const added = [], removed = [], changed = [];
  const aE = (a && a.entities) || {}, bE = (b && b.entities) || {};
  for (const id of Object.keys(bE)) if (!aE[id]) added.push({ id, name: entityLabel(b, id) });
  for (const id of Object.keys(aE)) {
    if (!bE[id]) removed.push({ id, name: entityLabel(a, id) });
    else if (!deepEqual(aE[id], bE[id])) changed.push({ id, name: entityLabel(b, id), fields: diffValues(aE[id], bE[id], '', [], 60) });
  }
  const settings = [];
  for (const k of ['name', 'environment', 'terrain', 'physics', 'foundation', 'roots']) {
    if (!deepEqual(a && a[k], b && b[k])) settings.push(...diffValues(a && a[k], b && b[k], k, [], 80));
  }
  const total = added.length + removed.length + changed.length + settings.length;
  return { added, removed, changed: changed.slice(0, limit), settings: settings.slice(0, limit), total, truncated: changed.length > limit || settings.length > limit };
}

/** プロジェクト同士の差分。アセットのバイナリ実データは project JSON に無いため対象外（メタデータのみ）。 */
export function diffProjects(a, b) {
  const scenesAdded = [], scenesRemoved = [], scenesChanged = [];
  const aS = (a && a.scenes) || {}, bS = (b && b.scenes) || {};
  for (const id of Object.keys(bS)) if (!aS[id]) scenesAdded.push({ id, name: bS[id].name });
  for (const id of Object.keys(aS)) {
    if (!bS[id]) scenesRemoved.push({ id, name: aS[id].name });
    else {
      const d = diffScenesDetailed(aS[id], bS[id]);
      if (d.total) scenesChanged.push({ id, name: bS[id].name, diff: d });
    }
  }
  const assets = diffValues((a && a.assets) || {}, (b && b.assets) || {}, 'assets', [], 200);
  const meta = diffValues(
    { name: a && a.name, settings: a && a.settings, sceneOrder: a && a.sceneOrder },
    { name: b && b.name, settings: b && b.settings, sceneOrder: b && b.sceneOrder }, '', [], 100);
  return {
    scenesAdded, scenesRemoved, scenesChanged, assets, meta,
    total: scenesAdded.length + scenesRemoved.length + scenesChanged.reduce((n, s) => n + s.diff.total, 0) + assets.length + meta.length
  };
}

/** 差分を人が読める短い文にする（UI・ログ用）。 */
export function summarizeDiff(d) {
  if (!d) return '';
  if (d.scenesAdded) { // diffProjects
    if (!d.total) return '差分はありません。';
    const lines = [];
    if (d.scenesAdded.length) lines.push('シーン追加: ' + d.scenesAdded.map(s => s.name).join('、'));
    if (d.scenesRemoved.length) lines.push('シーン削除: ' + d.scenesRemoved.map(s => s.name).join('、'));
    for (const s of d.scenesChanged) lines.push('シーン「' + s.name + '」: ' + summarizeDiff(s.diff));
    if (d.assets.length) lines.push('アセット変更 ' + d.assets.length + ' 件');
    if (d.meta.length) lines.push('プロジェクト設定変更 ' + d.meta.length + ' 件');
    return lines.join('\n');
  }
  if (!d.total) return '差分はありません。';
  const parts = [];
  if (d.added.length) parts.push('追加 ' + d.added.length + '（' + d.added.slice(0, 6).map(e => e.name).join('、') + (d.added.length > 6 ? '…' : '') + '）');
  if (d.removed.length) parts.push('削除 ' + d.removed.length + '（' + d.removed.slice(0, 6).map(e => e.name).join('、') + (d.removed.length > 6 ? '…' : '') + '）');
  if (d.changed.length) parts.push('変更 ' + d.changed.length + '（' + d.changed.slice(0, 6).map(e => e.name).join('、') + (d.changed.length > 6 ? '…' : '') + '）');
  if (d.settings.length) parts.push('設定 ' + d.settings.length + ' 件');
  return parts.join(' / ');
}

/* ------------------------------------------------------------------ スナップショット */
export function makeSnapshot(project, { label = '', author = '', at = Date.now() } = {}) {
  const copy = clone(project);
  return {
    format: SNAPSHOT_FORMAT, version: SNAPSHOT_VERSION, id: uid('snap'), at,
    label: label || 'スナップショット', author: author || '',
    projectId: project && project.id, projectName: project && project.name,
    sceneCount: project && project.sceneOrder ? project.sceneOrder.length : 0,
    entityCount: project && project.scenes ? Object.values(project.scenes).reduce((n, s) => n + Object.keys(s.entities || {}).length, 0) : 0,
    hash: hashValue(copy), project: copy
  };
}
export function isSnapshot(v) {
  return !!(v && v.format === SNAPSHOT_FORMAT && v.project && typeof v.project === 'object');
}
/** スナップショットの中身が壊れていないか（ハッシュ照合）。 */
export function verifySnapshot(snap) {
  if (!isSnapshot(snap)) return { ok: false, reason: 'スナップショット形式ではありません。' };
  if (snap.hash && hashValue(snap.project) !== snap.hash) return { ok: false, reason: 'ハッシュが一致しません（途中で壊れた可能性があります）。' };
  const p = snap.project;
  if (!p.scenes || !Array.isArray(p.sceneOrder) || !p.sceneOrder.length) return { ok: false, reason: 'シーンがありません。' };
  return { ok: true };
}

/**
 * スナップショットの保存リング。storage は localStorage 互換 {getItem,setItem,removeItem}。
 * 容量超過時は古いものから捨て、それでも入らなければ保存失敗を正直に返す（例外を飲まない）。
 */
export class SnapshotRing {
  constructor(storage, key = 'massive-studio-snapshots', { maxCount = 12, maxBytes = 3_500_000 } = {}) {
    this.storage = storage; this.key = key; this.maxCount = maxCount; this.maxBytes = maxBytes;
  }
  list() {
    try {
      const raw = this.storage && this.storage.getItem(this.key);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter(isSnapshot) : [];
    } catch (_) { return []; }
  }
  /** 壊れたエントリも数える（復旧時に「読めない控えがある」と言えるように）。 */
  rawCount() {
    try {
      const raw = this.storage && this.storage.getItem(this.key);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.length : 0;
    } catch (_) { return -1; }
  }
  save(snapshot) {
    if (!this.storage) return { ok: false, reason: '保存先（localStorage）が使えません。' };
    let items = this.list().filter(s => s.id !== snapshot.id);
    items.push(snapshot);
    items.sort((a, b) => a.at - b.at);
    let dropped = 0;
    while (items.length > this.maxCount) { items.shift(); dropped++; }
    for (;;) {
      const text = JSON.stringify(items);
      if (text.length <= this.maxBytes) {
        try { this.storage.setItem(this.key, text); return { ok: true, dropped, bytes: text.length, count: items.length }; }
        catch (e) { if (items.length <= 1) return { ok: false, reason: '保存できませんでした: ' + e.message, dropped }; items.shift(); dropped++; continue; }
      }
      if (items.length <= 1) return { ok: false, reason: 'スナップショットが大きすぎます（' + text.length + ' 文字）。ZIP エクスポートで控えを取ってください。', dropped };
      items.shift(); dropped++;
    }
  }
  remove(id) {
    const items = this.list().filter(s => s.id !== id);
    try { this.storage.setItem(this.key, JSON.stringify(items)); return true; } catch (_) { return false; }
  }
  get(id) { return this.list().find(s => s.id === id) || null; }
}

/* ------------------------------------------------------------------ 三方向マージ */
/**
 * base を共通の祖先として mine / theirs を合わせる。
 * - 片方だけが変えた場所は自動で取り込む。
 * - 両方が違う値に変えた場所は conflicts に列挙し、resolutions[path] または
 *   strategy（'mine' | 'theirs' | 'base'）で決める。既定は 'mine'（自分の作業を消さない）。
 * - 配列は丸ごと1値（要素単位の自動マージは推測になるためしない）。
 * 戻り値 { merged, conflicts: [{path, base, mine, theirs, resolution}], autoMerged: [path] }
 */
export function threeWayMerge(base, mine, theirs, { strategy = 'mine', resolutions = {} } = {}) {
  const conflicts = [], autoMerged = [];
  const pick = (path, b, m, t) => {
    const choice = resolutions[path] || strategy;
    conflicts.push({ path, base: clone(b), mine: clone(m), theirs: clone(t), resolution: choice });
    return clone(choice === 'theirs' ? t : choice === 'base' ? b : m);
  };
  const merge = (b, m, t, path) => {
    if (deepEqual(m, t)) return clone(m);
    if (deepEqual(b, m)) { if (path) autoMerged.push(path); return clone(t); }
    if (deepEqual(b, t)) { if (path) autoMerged.push(path); return clone(m); }
    if (isObj(b) && isObj(m) && isObj(t)) {
      const out = {};
      for (const k of new Set([...Object.keys(b), ...Object.keys(m), ...Object.keys(t)])) {
        const p = path ? path + '.' + k : k;
        const inB = k in b, inM = k in m, inT = k in t;
        if (inM && inT) out[k] = merge(inB ? b[k] : undefined, m[k], t[k], p);
        else if (inM && !inT) { // theirs が消した
          if (inB && deepEqual(b[k], m[k])) autoMerged.push(p); // mine 未変更 → 削除を受け入れる
          else if (!inB) out[k] = clone(m[k]);                    // mine が追加
          else out[k] = pick(p, b[k], m[k], undefined);           // 削除 vs 変更 = 競合
        } else if (!inM && inT) {
          if (inB && deepEqual(b[k], t[k])) autoMerged.push(p);
          else if (!inB) out[k] = clone(t[k]);
          else { const v = pick(p, b[k], undefined, t[k]); if (v !== undefined) out[k] = v; }
        }
        // 両方に無い = 両方消した。そのまま無し。
        if (out[k] === undefined && !(k in m) && !(k in t)) delete out[k];
      }
      return out;
    }
    return pick(path || '(root)', b, m, t);
  };
  const merged = merge(base, mine, theirs, '');
  return { merged, conflicts, autoMerged };
}

/* ------------------------------------------------------------------ 操作ログ（共同編集の下地） */
/**
 * 操作ログ。リアルタイム通信は無い（NOT IMPLEMENTED）ので、ログファイルを
 * 渡し合って合流し、「同じ場所を両方が触った」競合を見つけるための記録。
 */
export function makeOpLog(author = '') {
  return { format: OPLOG_FORMAT, version: 1, author, clock: 0, ops: [] };
}
export function appendOp(log, { path = '', summary = '', author = null, at = Date.now() } = {}) {
  log.clock = (log.clock || 0) + 1;
  const op = { id: uid('op'), lamport: log.clock, author: author || log.author || 'me', path, summary, at };
  log.ops.push(op);
  return op;
}
/** 2つのログを合流（id で重複除去、Lamport 順）。競合候補（同じ path を別作者が触った）も返す。 */
export function mergeOpLogs(a, b) {
  const byId = new Map();
  for (const op of [...((a && a.ops) || []), ...((b && b.ops) || [])]) if (op && op.id) byId.set(op.id, op);
  const ops = Array.from(byId.values()).sort((x, y) => (x.lamport - y.lamport) || String(x.author).localeCompare(String(y.author)) || String(x.id).localeCompare(String(y.id)));
  const byPath = new Map();
  for (const op of ops) {
    if (!op.path) continue;
    if (!byPath.has(op.path)) byPath.set(op.path, new Set());
    byPath.get(op.path).add(op.author);
  }
  const contested = Array.from(byPath.entries()).filter(([, authors]) => authors.size > 1)
    .map(([path, authors]) => ({ path, authors: Array.from(authors) }));
  return {
    log: { format: OPLOG_FORMAT, version: 1, author: (a && a.author) || '', clock: ops.reduce((n, o) => Math.max(n, o.lamport || 0), 0), ops },
    contested,
    note: '同時編集の通信は NOT IMPLEMENTED です。これはログの合流と競合候補の提示までで、自動で相手の画面には反映されません。'
  };
}
export function parseOpLog(text) {
  const v = typeof text === 'string' ? JSON.parse(text) : text;
  if (!v || v.format !== OPLOG_FORMAT || !Array.isArray(v.ops)) throw new Error('操作ログ形式ではありません。');
  return v;
}
