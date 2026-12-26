/*
 * ブラウザ内保存（IndexedDB）。プロジェクト JSON とアセットのバイナリを別ストアに保存する。
 *   DB 'massive-engine-studio'  stores: projects(keyPath 'id') / blobs(key '<projectId>/<assetId>')
 * ※ ブラウザのサイトデータ削除で消えるため、重要なプロジェクトは定期的に ZIP エクスポートすること。
 */
const DB_NAME = 'massive-engine-studio', DB_VER = 1;

function req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function txDone(tx) { return new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('トランザクションが中断されました')); }); }

export class ProjectStore {
  constructor() { this.db = null; }
  async open() {
    if (this.db) return this;
    if (typeof indexedDB === 'undefined') throw new Error('このブラウザでは IndexedDB を利用できません。');
    this.db = await new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' }); if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('IndexedDB が他のタブでブロックされています。'));
    });
    return this;
  }
  async listProjects() {
    await this.open(); const all = await req(this.db.transaction('projects').objectStore('projects').getAll());
    return all.map(r => ({ id: r.id, name: r.name, modifiedAt: r.modifiedAt, createdAt: r.createdAt, sceneCount: r.sceneCount, size: r.size })).sort((a, b) => b.modifiedAt - a.modifiedAt);
  }
  async saveProject(project, { blobs = new Map(), dirty = null, removed = null } = {}) {
    await this.open();
    const json = JSON.stringify(project);
    // IndexedDB のトランザクションは await をまたぐと終了するため、バイナリは先に読み出す
    const puts = [];
    for (const aid of dirty ? Array.from(dirty) : Array.from(blobs.keys())) { const b = blobs.get(aid); if (b) puts.push([aid, { type: b.type, buffer: await b.arrayBuffer() }]); }
    const tx = this.db.transaction(['projects', 'blobs'], 'readwrite'); const ps = tx.objectStore('projects'), bs = tx.objectStore('blobs');
    ps.put({ id: project.id, name: project.name, modifiedAt: project.modifiedAt, createdAt: project.createdAt, sceneCount: project.sceneOrder.length, size: json.length, json });
    for (const [aid, v] of puts) bs.put(v, project.id + '/' + aid);
    if (removed) for (const aid of removed) bs.delete(project.id + '/' + aid);
    await txDone(tx);
  }
  async loadProject(id) {
    await this.open();
    const rec = await req(this.db.transaction('projects').objectStore('projects').get(id)); if (!rec) throw new Error('プロジェクトが見つかりません: ' + id);
    const project = JSON.parse(rec.json), blobs = new Map();
    const bs = this.db.transaction('blobs').objectStore('blobs');
    for (const aid of Object.keys(project.assets)) {
      if (project.assets[aid].storage !== 'blob') continue;
      const v = await req(bs.get(id + '/' + aid));
      if (v) blobs.set(aid, new Blob([v.buffer], { type: v.type || project.assets[aid].mime || '' }));
    }
    return { project, blobs };
  }
  async deleteProject(id) {
    await this.open(); const tx = this.db.transaction(['projects', 'blobs'], 'readwrite');
    tx.objectStore('projects').delete(id);
    const bs = tx.objectStore('blobs'), range = IDBKeyRange.bound(id + '/', id + '/\uffff');
    await new Promise((res, rej) => { const c = bs.openCursor(range); c.onsuccess = () => { const cur = c.result; if (cur) { cur.delete(); cur.continue(); } else res(); }; c.onerror = () => rej(c.error); });
    await txDone(tx);
  }
  async estimate() { try { return navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; } catch (_) { return null; } }
}
