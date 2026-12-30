/*
 * Undo / Redo。すべての編集は Command（do / undo を持つ）として UndoStack に積む。
 * Command は studio（editor/studio.js の Studio）を受け取り、データモデルを書き換えて studio.notify() で変更を通知する。
 *
 * 通知（change）の形:
 *   { kind:'entities', ids:[...], aspects:['transform'|'meta'|'component'] }   エンティティの内容変更
 *   { kind:'structure' }                                                       追加・削除・親子変更
 *   { kind:'scene', path }                                                     environment / terrain / physics など
 *   { kind:'asset', id }                                                       アセット内容の変更
 *   { kind:'terrainEdit' }                                                     地形ジャーナルの変更
 *
 * 将来の編集機能を足すには、このファイルの Command を参考に do/undo を実装して studio.execute(cmd) するだけでよい。
 */
import { Emitter, getPath, setPath, clone } from './util.js?v=2026-12-30-bootfix2';
import { addEntity, removeEntity, restoreSubtree, moveEntity, subtreeIds, snapshotSubtree } from './document.js?v=2026-12-30-bootfix2';

export function aspectOfPath(path) {
  const p = String(path);
  if (/^(position|rotation|scale)(\.|$)/.test(p)) return 'transform';
  if (/^(name|visible|locked|tag|layer|expanded)$/.test(p)) return 'meta';
  return 'component';
}

function resolve(studio, target) {
  switch (target.kind) {
    case 'entity': return studio.scene.entities[target.id] || null;
    case 'scene': return studio.scene;
    case 'asset': return studio.project.assets[target.id] || null;
    case 'project': return studio.project;
    default: return null;
  }
}
function notifyTarget(studio, target, path) {
  switch (target.kind) {
    case 'entity': studio.notify({ kind: 'entities', ids: [target.id], aspects: [aspectOfPath(path)] }); break;
    case 'scene': studio.notify({ kind: 'scene', path }); break;
    case 'asset': studio.notify({ kind: 'asset', id: target.id }); break;
    default: studio.notify({ kind: 'project', path });
  }
}

export class UndoStack extends Emitter {
  constructor(limit = 300) { super(); this.limit = limit; this.undoList = []; this.redoList = []; this.savedMark = 0; }
  push(cmd) {
    const last = this.undoList[this.undoList.length - 1];
    if (last && cmd.mergeKey && last.tryMerge && last.tryMerge(cmd)) { this.redoList.length = 0; this.emit('change'); return; }
    this.undoList.push(cmd); if (this.undoList.length > this.limit) this.undoList.shift();
    this.redoList.length = 0; this.emit('change');
  }
  undo(studio) { const c = this.undoList.pop(); if (!c) return null; c.undo(studio); this.redoList.push(c); this.emit('change'); return c; }
  redo(studio) { const c = this.redoList.pop(); if (!c) return null; c.do(studio); this.undoList.push(c); this.emit('change'); return c; }
  clear() { this.undoList.length = 0; this.redoList.length = 0; this.emit('change'); }
  get canUndo() { return this.undoList.length > 0; }
  get canRedo() { return this.redoList.length > 0; }
  get undoName() { const c = this.undoList[this.undoList.length - 1]; return c ? c.name : ''; }
  get redoName() { const c = this.redoList[this.redoList.length - 1]; return c ? c.name : ''; }
}

/** 汎用: target のパスへ値を設定。連続する同一パスの変更（スライダー等）は mergeKey で 1 つにまとめる。 */
export class SetPathCommand {
  constructor(target, path, oldValue, newValue, { name = '値の変更', mergeKey = null } = {}) {
    this.target = target; this.path = path; this.oldValue = clone(oldValue); this.newValue = clone(newValue); this.name = name; this.mergeKey = mergeKey; this.time = Date.now();
  }
  _apply(studio, v) {
    const obj = resolve(studio, this.target); if (!obj) return;
    setPath(obj, this.path, clone(v)); notifyTarget(studio, this.target, this.path);
  }
  do(studio) { this._apply(studio, this.newValue); }
  undo(studio) { this._apply(studio, this.oldValue); }
  tryMerge(o) {
    if (!(o instanceof SetPathCommand) || o.mergeKey !== this.mergeKey || o.path !== this.path || o.target.kind !== this.target.kind || o.target.id !== this.target.id) return false;
    if (o.time - this.time > 1500) return false;
    this.newValue = o.newValue; this.time = o.time; return true;
  }
}

export class GroupCommand {
  constructor(commands, name = '一括変更') { this.commands = commands; this.name = name; this.mergeKey = commands.length ? commands[0].mergeKey : null; this.time = Date.now(); }
  do(studio) { for (const c of this.commands) c.do(studio); }
  undo(studio) { for (let i = this.commands.length - 1; i >= 0; i--) this.commands[i].undo(studio); }
  tryMerge(o) {
    if (!(o instanceof GroupCommand) || !o.mergeKey || o.mergeKey !== this.mergeKey || o.commands.length !== this.commands.length || o.time - this.time > 1500) return false;
    for (let i = 0; i < this.commands.length; i++) if (!this.commands[i].tryMerge || !this.commands[i].tryMerge(o.commands[i])) return false;
    this.time = o.time; return true;
  }
}

/** 移動・回転・拡大縮小。items: [{id, before:{position,rotation,scale}, after:{...}}] */
export class TransformCommand {
  constructor(items, name = '変形') { this.items = items; this.name = name; }
  _apply(studio, which) {
    const ids = [];
    for (const it of this.items) {
      const e = studio.scene.entities[it.id]; if (!e) continue; const t = it[which];
      e.position = t.position.slice(); e.rotation = t.rotation.slice(); e.scale = t.scale.slice(); ids.push(it.id);
    }
    studio.notify({ kind: 'entities', ids, aspects: ['transform'] });
  }
  do(studio) { this._apply(studio, 'after'); }
  undo(studio) { this._apply(studio, 'before'); }
}

export class AddEntitiesCommand {
  /** snaps: [{rootId, parent, index, entities:[...]}] */
  constructor(snaps, name = 'オブジェクトを追加') { this.snaps = snaps; this.name = name; }
  do(studio) { for (const s of this.snaps) restoreSubtree(studio.scene, s); studio.notify({ kind: 'structure' }); }
  undo(studio) { for (let i = this.snaps.length - 1; i >= 0; i--) removeEntity(studio.scene, this.snaps[i].rootId); studio.notify({ kind: 'structure' }); }
}

export class RemoveEntitiesCommand {
  /** rootIds: 削除する最上位 ID（子孫が含まれていても可。自動で除外）。 */
  constructor(scene, ids, name = 'オブジェクトを削除') {
    const set = new Set(ids), roots = ids.filter(id => { for (let e = scene.entities[id]; e && e.parent; e = scene.entities[e.parent]) if (set.has(e.parent)) return false; return true; });
    this.snaps = roots.map(id => snapshotSubtree(scene, id)); this.name = name;
    this.snaps.sort((a, b) => a.index - b.index);
  }
  get removedIds() { const a = []; for (const s of this.snaps) for (const e of s.entities) a.push(e.id); return a; }
  do(studio) { for (const s of this.snaps) removeEntity(studio.scene, s.rootId); studio.notify({ kind: 'structure' }); }
  undo(studio) { for (const s of this.snaps) restoreSubtree(studio.scene, s); studio.notify({ kind: 'structure' }); }
}

/** 親子関係の変更。items は実行順に並べる（do は順方向、undo は逆順）。 */
export class ReparentCommand {
  constructor(items, name = '親子関係の変更') { this.items = items; this.name = name; }
  _set(studio, it, T) { const e = studio.scene.entities[it.id]; e.position = T.position.slice(); e.rotation = T.rotation.slice(); e.scale = T.scale.slice(); }
  do(studio) { for (const it of this.items) { moveEntity(studio.scene, it.id, it.newParent, it.newIndex); this._set(studio, it, it.newT); } studio.notify({ kind: 'structure' }); }
  undo(studio) { for (let i = this.items.length - 1; i >= 0; i--) { const it = this.items[i]; moveEntity(studio.scene, it.id, it.oldParent, it.oldIndex); this._set(studio, it, it.oldT); } studio.notify({ kind: 'structure' }); }
}

/** 地形編集。ジャーナルは追記のみなので「編集前の長さ n0」と「追加分」だけを持つ。 */
export class TerrainEditCommand {
  constructor(n0, added, name = '地形編集') { this.n0 = n0; this.added = added.map(e => Object.assign({}, e)); this.name = name; }
  do(studio) { studio.terrain.setJournal(studio.scene.terrain.edits.slice(0, this.n0).concat(this.added.map(e => Object.assign({}, e)))); studio.notify({ kind: 'terrainEdit' }); }
  undo(studio) { studio.terrain.setJournal(studio.scene.terrain.edits.slice(0, this.n0)); studio.notify({ kind: 'terrainEdit' }); }
}

/** シーン切り替えなどの任意処理（do/undo を関数で与える）。 */
export class FnCommand {
  constructor(name, doFn, undoFn) { this.name = name; this._d = doFn; this._u = undoFn; }
  do(studio) { this._d(studio); }
  undo(studio) { this._u(studio); }
}

export { subtreeIds, addEntity, getPath };
