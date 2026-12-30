/*
 * AssetLibrary: プロジェクトのアセット（メタデータは project.assets、バイナリは blobs Map）を管理する。
 *
 * アセット種別と保存方法:
 *   model(glb/gltf/obj)・texture・audio・other : storage:'blob'（バイナリ。IndexedDB の blobs / ZIP の assets/ に保存）
 *   script(.js)                                : storage:'inline'（asset.text にソース）
 *   material / physmaterial / prefab           : storage:'inline'（asset.data に JSON）
 * アセットは不変の ID（'a_xxxx'）で参照される。名前・フォルダを変えても参照は壊れない。
 */
import { uid, Emitter, extOf, baseName, uniqueName, clone } from './util.js?v=2026-12-30-bootfix3';
import { ME } from './engine-loader.js?v=2026-12-30-bootfix3';
import { parseModelFile } from './gltf.js?v=2026-12-30-bootfix3';
import { ASSET_ROOT_FOLDERS, defaultMaterialProps } from './document.js?v=2026-12-30-bootfix3';
import { normalizeTags, searchAssetBox, summarizeAssetBox, missingAssets, collectAssetReferences, makePartPrefabData } from './asset-box.js?v=2026-12-30-bootfix3';

const EXT_TYPE = { glb: 'model', gltf: 'model', obj: 'model', png: 'texture', jpg: 'texture', jpeg: 'texture', webp: 'texture', gif: 'texture', bmp: 'texture', mp3: 'audio', ogg: 'audio', wav: 'audio', m4a: 'audio', flac: 'audio', js: 'script', mjs: 'script' };
export const MATERIAL_ASSET_FORMAT = 'massive-engine-studio-material', PREFAB_ASSET_FORMAT = 'massive-engine-studio-prefab';

export class AssetLibrary extends Emitter {
  constructor() {
    super(); this.project = null; this.blobs = new Map(); this.dirty = new Set(); this.removed = new Set();
    this._urls = new Map(); this._tex = new Map(); this._models = new Map(); this._modelPromises = new Map(); this.warnings = [];
  }
  setProject(project, blobs = new Map()) {
    this.clearCaches(); this.project = project; this.blobs = blobs; this.dirty.clear(); this.removed.clear();
    this.emit('changed');
  }
  clearCaches() {
    for (const u of this._urls.values()) URL.revokeObjectURL(u);
    this._urls.clear(); this._tex.clear(); this._models.clear(); this._modelPromises.clear();
  }
  get assets() { return this.project ? this.project.assets : {}; }
  get(id) { return this.assets[id] || null; }
  list(type = null) { return Object.values(this.assets).filter(a => !type || a.type === type).sort((a, b) => a.name.localeCompare(b.name)); }
  typeOf(name, mime = '') {
    const e = extOf(name); if (EXT_TYPE[e]) return EXT_TYPE[e];
    if (/^image\//.test(mime)) return 'texture'; if (/^audio\//.test(mime)) return 'audio';
    return 'other';
  }
  _uniqueName(folder, base) { const names = new Set(Object.values(this.assets).filter(a => a.folder === folder).map(a => a.name)); return uniqueName(base, n => names.has(n)); }

  /* ---------------- 追加 ---------------- */
  async importFile(file, { folder = null } = {}) {
    const type = this.typeOf(file.name, file.type), ext = extOf(file.name);
    if (type === 'other' && ext === 'json') { const t = await file.text(); try { const j = JSON.parse(t); if (j && j.format === MATERIAL_ASSET_FORMAT) return this.addMaterial(baseName(file.name), j.props, { folder }); if (j && j.format === PREFAB_ASSET_FORMAT) return this.addPrefab(baseName(file.name), j.data, { folder }); } catch (_) { /* その他 JSON として保存 */ } }
    const f = folder || ASSET_ROOT_FOLDERS[type];
    const id = uid('a'), meta = { id, name: this._uniqueName(f, file.name), type, folder: f, mime: file.type || '', size: file.size, ext, storage: 'blob', createdAt: Date.now() };
    if (type === 'script') { meta.storage = 'inline'; meta.text = await file.text(); delete meta.mime; }
    else {
      const blob = new Blob([await file.arrayBuffer()], { type: file.type || '' }); this.blobs.set(id, blob); this.dirty.add(id);
      if (type === 'model') { // 取り込み時に一度パースして検証・警告を得る
        try { const m = await parseModelFile(ext, await blob.arrayBuffer(), meta.name); meta.info = { parts: m.parts.length, triangles: m.parts.reduce((s, p) => s + p.geometry.triangleCount, 0) }; this._models.set(id, m); for (const w of m.warnings) this.warnings.push(meta.name + ': ' + w); }
        catch (e) { this.blobs.delete(id); this.dirty.delete(id); throw new Error(meta.name + ' を読み込めません: ' + e.message); }
      }
    }
    this.project.assets[id] = meta; this.emit('changed'); this.emit('added', meta); return meta;
  }
  _addInline(type, name, extra, folder) {
    const f = folder || ASSET_ROOT_FOLDERS[type], id = uid('a');
    const meta = Object.assign({ id, name: this._uniqueName(f, name), type, folder: f, storage: 'inline', createdAt: Date.now() }, extra);
    this.project.assets[id] = meta; this.emit('changed'); this.emit('added', meta); return meta;
  }
  addScript(name, text, { folder } = {}) { return this._addInline('script', /\.m?js$/.test(name) ? name : name + '.js', { text }, folder); }
  addMaterial(name, props, { folder } = {}) { return this._addInline('material', name, { data: Object.assign(defaultMaterialProps(), props || {}) }, folder); }
  addPhysMaterial(name, data = {}, { folder } = {}) { return this._addInline('physmaterial', name, { data: Object.assign({ friction: 0.5, restitution: 0 }, data) }, folder); }
  addPrefab(name, data, { folder } = {}) { return this._addInline('prefab', name, { data }, folder); }

  /* ---------------- 変更 ---------------- */
  rename(id, name) { const a = this.get(id); if (!a || !name) return; a.name = name; this.emit('changed'); }
  move(ids, folder) { for (const id of ids) { const a = this.get(id); if (a) a.folder = folder; } this.emit('changed'); }
  remove(ids) {
    for (const id of ids) {
      const a = this.get(id); if (!a) continue; delete this.project.assets[id];
      if (this.blobs.delete(id)) { this.removed.add(id); this.dirty.delete(id); }
      const u = this._urls.get(id); if (u) { URL.revokeObjectURL(u); this._urls.delete(id); } this._tex.delete(id); this._models.delete(id); this._modelPromises.delete(id);
    }
    this.emit('changed');
  }
  /** Undo 用: 削除前にメタデータ・バイナリ・保存状態（dirty/removed）を控える。 */
  snapshot(ids) {
    const out = [];
    for (const id of ids) { const a = this.get(id); if (a) out.push({ meta: clone(a), blob: this.blobs.get(id) || null, dirty: this.dirty.has(id), removed: this.removed.has(id) }); }
    return out;
  }
  /** snapshot() の控えからアセットを戻す（削除の Undo）。キャッシュは次回アクセス時に再生成される。 */
  restore(snaps) {
    for (const s of snaps) {
      const id = s.meta.id; this.project.assets[id] = clone(s.meta);
      if (s.blob) this.blobs.set(id, s.blob); else this.blobs.delete(id);
      if (s.dirty) this.dirty.add(id); else this.dirty.delete(id);
      if (s.removed) this.removed.add(id); else this.removed.delete(id);
    }
    if (snaps.length) this.emit('changed');
  }
  setScript(id, text) { const a = this.get(id); if (a) { a.text = text; this.emit('script', id); } }
  invalidate(id) { this._tex.delete(id); this.emit('asset', id); }

  /* ---------------- 取得 ---------------- */
  blob(id) { return this.blobs.get(id) || null; }
  objectUrl(id) {
    let u = this._urls.get(id); if (u) return u; const b = this.blobs.get(id); if (!b) return null;
    u = URL.createObjectURL(b); this._urls.set(id, u); return u;
  }
  texture(id) {
    if (!id) return null; let t = this._tex.get(id); if (t) return t;
    const url = this.objectUrl(id); if (!url) return null; const a = this.get(id);
    t = ME().Texture.fromURL(url, { name: a ? a.name : id, crossOrigin: null }); this._tex.set(id, t); return t;
  }
  materialProps(id) { const a = this.get(id); return a && a.type === 'material' ? a.data : null; }
  physMaterial(id) { const a = this.get(id); return a && a.type === 'physmaterial' ? a.data : null; }
  scriptSource(id) { const a = this.get(id); return a && a.type === 'script' ? a.text : null; }
  modelSync(id) { return this._models.get(id) || null; }
  model(id) {
    if (this._models.has(id)) return Promise.resolve(this._models.get(id));
    if (this._modelPromises.has(id)) return this._modelPromises.get(id);
    const a = this.get(id), blob = this.blobs.get(id); if (!a || !blob) return Promise.reject(new Error('モデルアセットが見つかりません: ' + id));
    const p = blob.arrayBuffer().then(buf => parseModelFile(a.ext, buf, a.name)).then(m => { this._models.set(id, m); this._modelPromises.delete(id); return m; }, e => { this._modelPromises.delete(id); throw e; });
    this._modelPromises.set(id, p); return p;
  }
  /* ---------------- 自分の素材箱（検索・タグ・複製・部品化・不足） ---------------- */
  /** タグを付ける（asset.tags。検索で tag:水 / #水 が使える）。 */
  setTags(id, tags) { const a = this.get(id); if (!a) return null; a.tags = normalizeTags(tags); this.emit('changed'); return a.tags; }
  /** アセットを複製する（blob は実体もコピー扱いで dirty にする）。 */
  duplicate(id) {
    const a = this.get(id); if (!a) return null;
    const nid = uid('a'), ext = a.ext ? '.' + a.ext : '';
    const base = ext && a.name.endsWith(ext) ? a.name.slice(0, -ext.length) : a.name;
    const meta = Object.assign(clone(a), { id: nid, name: this._uniqueName(a.folder, base + ' copy' + ext), createdAt: Date.now() });
    if (a.storage === 'blob' && this.blobs.has(id)) { this.blobs.set(nid, this.blobs.get(id)); this.dirty.add(nid); }
    this.project.assets[nid] = meta; this.emit('changed'); this.emit('added', meta); return meta;
  }
  /** 素材箱の検索（注釈付きエントリ）。opts は asset-box.js の searchAssetBox 参照。 */
  searchBox(opts = {}) { return searchAssetBox(this.assets, Object.assign({ blobs: this.blobs }, opts)); }
  /** 件数・容量・不足・未使用などの集計。scenes は project.scenes の値配列。 */
  summary(scenes = []) { return summarizeAssetBox(this.assets, { blobs: this.blobs, scenes }); }
  /** 不足（実ファイル無し / 参照先無し）の一覧。 */
  missing(scenes = []) { return missingAssets(this.assets, { blobs: this.blobs, scenes }); }
  /** アセットを部品（Prefab アセット）にする。できない種類は null。 */
  makePart(id, name = null) {
    const a = this.get(id); if (!a) return null;
    const data = makePartPrefabData(a); if (!data) return null;
    return this.addPrefab(name || a.name.replace(/\.[^.]+$/, ''), data);
  }

  /** シーン配列の中で asset を参照している箇所の説明（削除前の警告用）。 */
  usages(id, scenes) {
    return collectAssetReferences(scenes, this.assets).get(id) || [];
  }
}
