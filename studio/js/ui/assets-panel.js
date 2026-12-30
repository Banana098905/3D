/*
 * Project パネル（Asset Browser）: フォルダツリー + アセット一覧。
 * 取り込み: ファイル選択 / OS からのドラッグ＆ドロップ。対応形式: モデル(.glb .gltf .obj)・画像(.png .jpg .webp .gif .bmp)・音声(.mp3 .ogg .wav .m4a .flac)・スクリプト(.js)・JSON(マテリアル/Prefab)。
 * フォルダ作成・名前変更・移動（ドラッグ）・削除（参照チェックつき）・検索に対応。
 */
import { h, showMenu, promptDialog, confirmDialog, dialog, toast } from './dom.js?v=2026-12-30-bootfix2';
import { numberInput, colorInput, sliderInput, checkbox, refInput, selectInput, row } from './fields.js?v=2026-12-30-bootfix2';
import { ROOT_FOLDER_LIST, ASSET_ROOT_FOLDERS } from '../core/document.js?v=2026-12-30-bootfix2';
import { pickFiles, download, sanitizeFileName, fmtBytes, clone } from '../core/util.js?v=2026-12-30-bootfix2';
import { SCRIPT_TEMPLATE, SCRIPT_EXAMPLES } from '../editor/templates.js?v=2026-12-30-bootfix2';
import { MATERIAL_ASSET_FORMAT, PREFAB_ASSET_FORMAT } from '../core/assets.js?v=2026-12-30-bootfix2';
import { FnCommand } from '../core/commands.js?v=2026-12-30-bootfix2';
import { icon, iconLabel } from './icons.js?v=2026-12-30-bootfix2';
import { ASSET_SORTS, ASSET_TYPE_LABELS, reuseActionFor } from '../core/asset-box.js?v=2026-12-30-bootfix2';
import { applyReuseAsset } from './asset-box-panel.js?v=2026-12-30-bootfix2';
import { materialAdvice, roughnessLabel, metallicLabel } from '../core/realism-tuning.js?v=2026-12-30-bootfix2';

/** 表示順 ids の中で anchorId から targetId まで（両端含む）の範囲を返す。anchor が無ければ [targetId]。 */
export function rangeIds(ids, anchorId, targetId) {
  const a = ids.indexOf(anchorId), b = ids.indexOf(targetId);
  if (b < 0) return [];
  if (a < 0) return [targetId];
  return ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/* 値は icons.js のアイコン名。 */
const ICON = { model: 'box', material: 'palette', physmaterial: 'gear', texture: 'image', script: 'script', audio: 'audio', prefab: 'puzzle', other: 'file', scene: 'film' };
const ACCEPT = '.glb,.gltf,.obj,.png,.jpg,.jpeg,.webp,.gif,.bmp,.mp3,.ogg,.wav,.m4a,.flac,.js,.mjs,.json';

export class AssetsPanel {
  constructor(studio, el) {
    this.studio = studio; this.el = el; this.folder = 'Models'; this.search = ''; this.sort = 'name'; this.filter = ''; this.selected = new Set(); this._anchorId = null; this._visibleIds = []; this._raf = 0; this.thumbCache = new Map();
    this.tree = h('div.asset-tree'); this.grid = h('div.asset-grid', { tabIndex: 0, title: 'クリックで選択 / Shift+クリックで範囲選択 / Ctrl(⌘)+クリックで追加選択 / Delete で一括削除' });
    const imp = h('button', { title: 'ファイルを取り込む', onclick: () => this.importDialog() }, icon('download'), ' インポート');
    const add = h('button', { onclick: ev => this.createMenu(ev.currentTarget) }, icon('plus'), ' 作成');
    this.delBtn = h('button', { title: '選択中のアセットをまとめて削除 (Delete)', disabled: true, onclick: () => this.deleteSelected() }, icon('trash'), ' 削除');
    this.selInfo = h('span.crumb');
    this.crumb = h('span.crumb');
    this.input = h('input.search', { type: 'search', placeholder: '検索（tag:水 / type:画像 / #タグ）', oninput: e => { this.search = e.target.value.trim(); this.schedule(); } });
    const mkSelect = (options, onchange, title) => { const sel = h('select', { title, onchange: e => { onchange(e.target.value); this.schedule(); } }); for (const [v, label] of options) sel.appendChild(h('option', { value: v }, label)); return sel; };
    this.sortSel = mkSelect(ASSET_SORTS, v => { this.sort = v; }, '並び替え');
    this.filterSel = mkSelect([['', 'すべて'], ['missing', '不足だけ'], ['unused', '未使用だけ']], v => { this.filter = v; }, '絞り込み');
    this.boxSummary = h('span.crumb', { title: '素材箱の集計（件数 / 合計容量 / 不足 / 未使用）' });
    el.append(h('div.panel-toolbar', imp, add, this.delBtn, this.selInfo, this.crumb, h('span.tspacer'), this.input),
      h('div.panel-toolbar', this.sortSel, this.filterSel, this.boxSummary),
      h('div.asset-body', this.tree, this.grid));
    this.grid.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); this.grid.classList.add('drop'); } });
    this.grid.addEventListener('dragleave', () => this.grid.classList.remove('drop'));
    this.grid.addEventListener('drop', e => { this.grid.classList.remove('drop'); if (e.dataTransfer.files.length) { e.preventDefault(); this.importFiles(Array.from(e.dataTransfer.files)); } });
    this.grid.addEventListener('pointerdown', e => { if (e.target === this.grid) { this.selected.clear(); this._anchorId = null; this.schedule(); } });
    this.grid.addEventListener('contextmenu', e => { if (e.target === this.grid) { e.preventDefault(); this.createMenu({ x: e.clientX, y: e.clientY }); } });
    this.grid.addEventListener('keydown', e => {
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.deleteSelected(); }
      else if (e.key === 'F2') this.renameSelected();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); this.selected = new Set(this._visibleIds); this._anchorId = this._visibleIds[0] || null; this.schedule(); }
      else if (e.key === 'Escape') { this.selected.clear(); this._anchorId = null; this.schedule(); }
      e.stopPropagation();
    });
    for (const ev of ['assets', 'project']) studio.on(ev, () => this.schedule());
    this.schedule();
  }
  schedule() { if (this._raf) return; this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); }); }

  folders() {
    const set = new Set(ROOT_FOLDER_LIST); for (const f of this.studio.project.folders || []) set.add(f); for (const a of this.studio.assets.list()) set.add(a.folder);
    const out = new Set(); for (const f of set) { const p = f.split('/'); for (let i = 1; i <= p.length; i++) out.add(p.slice(0, i).join('/')); }
    return Array.from(out).sort((a, b) => { const ra = ROOT_FOLDER_LIST.indexOf(a.split('/')[0]), rb = ROOT_FOLDER_LIST.indexOf(b.split('/')[0]); return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb) || a.localeCompare(b); });
  }

  render() {
    const st = this.studio; if (!st.project) return; const all = this.folders(); if (!all.includes(this.folder)) this.folder = 'Models';
    this.tree.innerHTML = '';
    for (const f of all) {
      const depth = f.split('/').length - 1, name = f.split('/').pop(), n = f === 'Scenes' ? st.project.sceneOrder.length : st.assets.list().filter(a => a.folder === f).length;
      const r = h('div.folder' + (f === this.folder ? '.sel' : ''), { style: { paddingLeft: 6 + depth * 12 + 'px' }, dataset: { path: f } }, icon(depth ? 'folder-open' : 'folder'), h('span.fname', name), h('span.fcount', n ? String(n) : ''));
      r.addEventListener('click', () => { this.folder = f; this.selected.clear(); this._anchorId = null; this.schedule(); });
      r.addEventListener('contextmenu', e => { e.preventDefault(); this.folderMenu(f, { x: e.clientX, y: e.clientY }); });
      r.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('application/x-studio-asset') || e.dataTransfer.types.includes('Files')) { e.preventDefault(); r.classList.add('drop'); } });
      r.addEventListener('dragleave', () => r.classList.remove('drop'));
      r.addEventListener('drop', e => { e.preventDefault(); r.classList.remove('drop'); if (e.dataTransfer.files.length) this.importFiles(Array.from(e.dataTransfer.files), f); else { const id = e.dataTransfer.getData('application/x-studio-asset'); if (id && f !== 'Scenes') { const ids = this.selected.has(id) ? Array.from(this.selected) : [id]; st.assets.move(ids, f); } } });
      this.tree.appendChild(r);
    }
    this.crumb.textContent = this.folder;
    const scenes = Object.values(st.project.scenes || {});
    const sum = st.assets.summary(scenes);
    this.boxSummary.textContent = '素材 ' + sum.count + ' 個 / ' + fmtBytes(sum.totalBytes) + (sum.missingCount ? ' / 不足 ' + sum.missingCount + ' 件' : '') + ' / 未使用 ' + sum.unusedCount;
    this.grid.innerHTML = '';
    let items;
    const filtering = !!(this.search || this.filter);
    if (!filtering && this.folder === 'Scenes') items = st.project.sceneOrder.map(id => ({ kind: 'scene', s: st.project.scenes[id] }));
    else {
      let entries = st.assets.searchBox({ query: this.search, sort: this.sort, scenes, onlyMissing: this.filter === 'missing', onlyUnused: this.filter === 'unused' });
      if (!filtering) entries = entries.filter(e => e.asset.folder === this.folder);
      items = entries.map(e => ({ kind: 'asset', a: e.asset, entry: e }));
    }
    if (!items.length) this.grid.appendChild(h('div.empty', h('div.empty-ico', icon('folder-open')), h('div', this.search ? '一致するアセットがありません。' : 'このフォルダは空です。'), h('div.small', 'ファイルをここへドロップするか、「インポート」「作成」を使ってください。')));
    this._visibleIds = items.filter(it => it.kind === 'asset').map(it => it.a.id);
    for (const id of Array.from(this.selected)) if (!st.assets.get(id)) this.selected.delete(id);
    this.delBtn.disabled = !this.selected.size;
    iconLabel(this.delBtn, 'trash', this.selected.size ? ' 削除 (' + this.selected.size + ')' : ' 削除');
    this.selInfo.textContent = this.selected.size ? this.selected.size + ' 個選択中' : '';
    for (const it of items) this.grid.appendChild(it.kind === 'scene' ? this.sceneItem(it.s) : this.assetItem(it.a, it.entry));
  }

  thumb(a) {
    if (a.type === 'texture') { const url = this.studio.assets.objectUrl(a.id); if (url) return h('img', { src: url, draggable: false }); }
    if (a.type === 'material' && a.data) return h('div.swatch', { style: { background: a.data.color } });
    return h('span.big', icon(ICON[a.type] || 'file'));
  }
  assetItem(a, entry = null) {
    const st = this.studio, sel = this.selected.has(a.id);
    const meta = entry ? [fmtBytes(entry.size), entry.usageCount ? entry.usageCount + ' か所で使用' : '未使用', ...entry.tags.map(t => '#' + t)].join(' · ') : '';
    const el = h('div.asset' + (sel ? '.sel' : ''), { draggable: true, title: a.name + '\n' + (ASSET_TYPE_LABELS[a.type] || a.type) + (entry ? ' · ' + fmtBytes(entry.size) : '') + (a.info ? ' · ' + a.info.triangles + ' tris' : '') + (entry && entry.missing ? '\n不足: 実ファイルがありません' : '') + (entry && entry.usages.length ? '\n使用先: ' + entry.usages.slice(0, 6).join(' / ') : '') },
      h('div.athumb', this.thumb(a)), h('div.aname', a.name),
      entry && entry.missing ? h('div', { style: { color: 'var(--danger, #e5534b)', fontSize: '11px' } }, '不足（実ファイルなし）') : null,
      meta ? h('div', { style: { fontSize: '10px', opacity: '0.75', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, meta) : null);
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      this.grid.focus({ preventScroll: true });
      if (e.shiftKey) { // 範囲選択: 起点（前回クリック）からここまで全部。Ctrl/⌘併用で既存選択に追加
        e.preventDefault();
        const range = rangeIds(this._visibleIds, this._anchorId, a.id);
        this.selected = (e.ctrlKey || e.metaKey) ? new Set([...this.selected, ...range]) : new Set(range);
        if (!this._anchorId || !this._visibleIds.includes(this._anchorId)) this._anchorId = a.id;
      } else if (e.ctrlKey || e.metaKey) { if (this.selected.has(a.id)) this.selected.delete(a.id); else this.selected.add(a.id); this._anchorId = a.id; }
      else { if (!this.selected.has(a.id)) this.selected = new Set([a.id]); this._anchorId = a.id; }
      this.schedule();
    });
    el.addEventListener('dblclick', () => this.open(a));
    el.addEventListener('contextmenu', e => { e.preventDefault(); if (!this.selected.has(a.id)) { this.selected = new Set([a.id]); this._anchorId = a.id; this.schedule(); } this.itemMenu(a, { x: e.clientX, y: e.clientY }); });
    el.addEventListener('dragstart', e => { if (e.shiftKey) { e.preventDefault(); return; } e.dataTransfer.setData('application/x-studio-asset', a.id); e.dataTransfer.effectAllowed = 'copyMove'; });
    return el;
  }
  sceneItem(s) {
    const st = this.studio, cur = st.scene.id === s.id, start = st.project.settings.startScene === s.id;
    const el = h('div.asset' + (cur ? '.sel' : ''), { title: s.name }, h('div.athumb', h('span.big', icon(ICON.scene))), h('div.aname', s.name + (start ? ' (開始)' : '') + (cur ? ' (編集中)' : '')));
    el.addEventListener('dblclick', () => st.openScene(s.id));
    el.addEventListener('contextmenu', e => { e.preventDefault(); showMenu([{ label: '開く', run: () => st.openScene(s.id) }, { label: '名前を変更', run: async () => { const n = await promptDialog('シーン名', '新しい名前', s.name); if (n) st.renameScene(s.id, n); } }, { label: '複製', run: () => st.duplicateScene(s.id) }, { label: '開始シーンに設定', run: () => { st.project.settings.startScene = s.id; st.markDirty(); st.emit('project'); } }, { separator: true }, { label: '削除', run: async () => { if (await confirmDialog('シーンを削除', '「' + s.name + '」を削除しますか？（元に戻せません）', { danger: true, okLabel: '削除' })) st.deleteScene(s.id); } }], { x: e.clientX, y: e.clientY }); });
    return el;
  }

  /* ---------------- 操作 ---------------- */
  open(a) {
    const st = this.studio;
    if (a.type === 'script') st.emit('openScript', { id: a.id });
    else if (a.type === 'model') st.create('model', { asset: a.id });
    else if (a.type === 'prefab') st.instantiatePrefab(a.id);
    else if (a.type === 'material') this.materialEditor(a);
    else if (a.type === 'physmaterial') this.physEditor(a);
    else if (a.type === 'texture') this.previewTexture(a);
    else if (a.type === 'audio') { const u = st.assets.objectUrl(a.id); if (u) { const au = new Audio(u); au.play().catch(e => st.log.warn('再生できません: ' + e.message, 'assets')); } }
  }
  previewTexture(a) { dialog({ title: a.name, body: h('img', { src: this.studio.assets.objectUrl(a.id), style: { maxWidth: '100%', maxHeight: '60vh', background: 'repeating-conic-gradient(#555 0 25%, #777 0 50%) 50%/16px 16px' } }), buttons: [{ label: '閉じる', primary: true, value: true }], width: 560 }); }
  async importDialog() { const files = await pickFiles({ accept: ACCEPT, multiple: true }); if (files.length) this.importFiles(files); }
  async importFiles(files, folder = null) {
    const st = this.studio; let ok = 0;
    for (const f of files) {
      try { const type = st.assets.typeOf(f.name, f.type); await st.assets.importFile(f, { folder: folder && !folder.startsWith('Scenes') ? folder : (this.folder !== 'Scenes' && ASSET_ROOT_FOLDERS[type] && this.folder.split('/')[0] === ASSET_ROOT_FOLDERS[type] ? this.folder : null) }); ok++; }
      catch (e) { st.log.error('インポート失敗: ' + e.message, 'assets'); toast(e.message, 'error', 5000); }
    }
    for (const w of st.assets.warnings.splice(0)) st.log.warn(w, 'assets');
    if (ok) { st.log.info(ok + ' 個のアセットをインポートしました。', 'assets'); toast(ok + ' 個をインポートしました'); }
  }
  createMenu(anchor) {
    const st = this.studio, f = this.folder === 'Scenes' ? null : this.folder;
    showMenu([
      { label: 'フォルダ', run: () => this.newFolder(this.folder === 'Scenes' ? 'Other Assets' : this.folder) },
      { separator: true },
      { label: 'スクリプト', items: [{ label: '空のスクリプト', run: () => this.newScript('NewScript', SCRIPT_TEMPLATE) }, { separator: true }, ...Object.entries(SCRIPT_EXAMPLES).slice(1).map(([n, src]) => ({ label: 'サンプル: ' + n, run: () => this.newScript(n.replace(/\.js$/, ''), src) }))] },
      { label: 'マテリアル', run: () => { const a = st.assets.addMaterial('New Material', {}, { folder: f && f.startsWith('Materials') ? f : null }); this.folder = a.folder; this.selected = new Set([a.id]); } },
      { label: '物理マテリアル（摩擦・反発）', run: () => { const a = st.assets.addPhysMaterial('New Physics Material', {}, { folder: f && f.startsWith('Materials') ? f : null }); this.folder = a.folder; this.selected = new Set([a.id]); } },
      { label: 'シーン', run: async () => { const n = await promptDialog('新しいシーン', 'シーン名', 'Scene ' + (st.project.sceneOrder.length + 1)); if (n) st.addScene(n, 'basic'); } }
    ], anchor);
  }
  async newFolder(parent) { const n = await promptDialog('新しいフォルダ', 'フォルダ名（' + parent + ' の中）', 'New Folder'); if (!n) return; const p = parent + '/' + n.replace(/[\/\\]/g, '_'); const st = this.studio; st.project.folders.push(p); st.markDirty(); this.folder = p; this.schedule(); }
  async newScript(def, src) { const n = await promptDialog('新しいスクリプト', 'ファイル名', def); if (!n) return; const a = this.studio.assets.addScript(n, src, { folder: this.folder.startsWith('Scripts') ? this.folder : null }); this.folder = a.folder; this.selected = new Set([a.id]); this.studio.emit('openScript', { id: a.id }); }
  folderMenu(f, pos) {
    const st = this.studio, isRoot = ROOT_FOLDER_LIST.includes(f);
    showMenu([{ label: '新しいサブフォルダ', run: () => this.newFolder(f), enabled: () => f !== 'Scenes' }, { label: 'フォルダ名を変更', enabled: () => !isRoot, run: async () => { const n = await promptDialog('フォルダ名', '新しい名前', f.split('/').pop()); if (!n) return; const np = f.split('/').slice(0, -1).concat(n).join('/'); for (const a of st.assets.list()) if (a.folder === f || a.folder.startsWith(f + '/')) a.folder = np + a.folder.slice(f.length); st.project.folders = st.project.folders.map(x => (x === f || x.startsWith(f + '/') ? np + x.slice(f.length) : x)); this.folder = np; st.markDirty(); st.emit('assets'); } },
      { label: 'フォルダを削除（中身も削除）', enabled: () => !isRoot, run: async () => { const inside = st.assets.list().filter(a => a.folder === f || a.folder.startsWith(f + '/')); if (await confirmDialog('フォルダを削除', 'フォルダ「' + f + '」と中の ' + inside.length + ' 個のアセットを削除しますか？', { danger: true, okLabel: '削除' })) { st.assets.remove(inside.map(a => a.id)); st.project.folders = st.project.folders.filter(x => x !== f && !x.startsWith(f + '/')); this.folder = f.split('/')[0]; st.markDirty(); st.emit('assets'); } } }], pos);
  }
  itemMenu(a, pos) {
    const st = this.studio, one = this.selected.size === 1;
    const items = [{ label: '開く / 使う', enabled: () => one, run: () => this.open(a) }];
    if (a.type === 'model') items.push({ label: 'シーンに配置', run: () => st.create('model', { asset: a.id }) });
    if (a.type === 'prefab') items.push({ label: 'シーンに配置', run: () => st.instantiatePrefab(a.id) });
    if (a.type === 'material' || a.type === 'prefab') items.push({ label: 'JSON としてエクスポート', run: () => download(sanitizeFileName(a.name) + '.json', JSON.stringify(a.type === 'material' ? { format: MATERIAL_ASSET_FORMAT, props: a.data } : { format: PREFAB_ASSET_FORMAT, data: a.data }, null, 1), 'application/json') });
    if (a.storage === 'blob') items.push({ label: '元ファイルを保存', run: () => { const b = st.assets.blob(a.id); if (b) download(a.name, b); } });
    const reuse = reuseActionFor(a);
    if (reuse.kind !== 'none') items.push({ label: reuse.label, enabled: () => one, run: () => applyReuseAsset(st, a) });
    if (a.type !== 'prefab' && a.type !== 'other') items.push({ label: '部品化（Prefab にする）', enabled: () => one, run: () => { const part = st.assets.makePart(a.id); if (part) { this.folder = part.folder; this.selected = new Set([part.id]); toast('部品「' + part.name + '」を作りました'); this.schedule(); } } });
    items.push({ label: '複製', enabled: () => one, run: () => { const c = st.assets.duplicate(a.id); if (c) { this.selected = new Set([c.id]); this._anchorId = c.id; this.schedule(); } } });
    items.push({ label: 'タグを編集', enabled: () => one, run: () => this.editTags(a) });
    items.push({ label: '参照を表示', enabled: () => one, run: () => this.showUsages(a) });
    items.push({ separator: true }, { label: '名前を変更', shortcut: 'F2', enabled: () => one, run: () => this.renameSelected() }, { label: this.selected.size > 1 ? '削除 (' + this.selected.size + ' 個まとめて)' : '削除', shortcut: 'Del', run: () => this.deleteSelected() });
    showMenu(items, pos);
  }
  async editTags(a) {
    const cur = (a.tags || []).join(' ');
    const n = await promptDialog('タグを編集', 'タグ（空白かカンマ区切り。検索で tag:水 / #水）', cur);
    if (n === null || n === undefined) return;
    this.studio.assets.setTags(a.id, n); this.schedule();
  }
  showUsages(a) {
    const st = this.studio, scenes = Object.values(st.project.scenes || {});
    const usages = st.assets.usages(a.id, scenes);
    const missing = st.assets.missing(scenes).filter(m => m.id === a.id);
    const lines = [];
    if (missing.length) lines.push('不足: 実ファイル（blob）がありません。再インポートしてください。');
    lines.push(usages.length ? '使用先 (' + usages.length + ' 件):\n' + usages.join('\n') : 'どこからも使われていません（未使用）。');
    dialog({ title: '参照: ' + a.name, body: h('div', { style: { whiteSpace: 'pre-wrap' } }, lines.join('\n\n')), buttons: [{ label: '閉じる', primary: true, value: true }], width: 460 });
  }
  async renameSelected() { const a = this.studio.assets.get(Array.from(this.selected)[0]); if (!a) return; const n = await promptDialog('名前を変更', '新しい名前', a.name); if (n) this.studio.assets.rename(a.id, n.trim()); }
  async deleteSelected() {
    const st = this.studio, ids = Array.from(this.selected); if (!ids.length) return; const scenes = Object.values(st.project.scenes), warn = [];
    for (const id of ids) for (const u of st.assets.usages(id, scenes)) warn.push(st.assets.get(id).name + ' ← ' + u);
    const msg = ids.length + ' 個のアセットを削除しますか？（Ctrl+Z で元に戻せます）' + (warn.length ? '\n\n以下から参照されています（参照は壊れます）:\n' + warn.slice(0, 12).join('\n') + (warn.length > 12 ? '\n…ほか ' + (warn.length - 12) + ' 件' : '') : '');
    if (await confirmDialog('アセットを削除', msg, { danger: true, okLabel: '削除' })) {
      const snaps = st.assets.snapshot(ids);
      st.execute(new FnCommand(ids.length + ' 個のアセットを削除',
        () => { st.assets.remove(ids); this.selected.clear(); this._anchorId = null; this.schedule(); },
        () => { st.assets.restore(snaps); this.selected = new Set(ids); this._anchorId = ids[0] || null; this.schedule(); }));
      this.selected.clear(); this._anchorId = null; this.schedule();
    }
  }

  /* ---------------- マテリアル / 物理マテリアルの簡易エディター ---------------- */
  materialEditor(a) {
    const st = this.studio, P = a.data, body = h('div.form'); const set = (k, v) => st.setAssetPath(a.id, 'data.' + k, v, { name: 'マテリアルの変更', mergeKey: 'ma.' + k });
    const add = (l, c) => body.appendChild(row(l, c).el);
    add('色', colorInput({ value: P.color, onChange: v => set('color', v) })); add('発光色', colorInput({ value: P.emissive, onChange: v => set('emissive', v) })); add('透明度', sliderInput({ value: P.opacity, min: 0, max: 1, step: 0.01, onChange: v => set('opacity', v) }));
    add('発光の強さ', sliderInput({ value: P.emissiveIntensity ?? 1, min: 0, max: 4, step: 0.05, onChange: v => set('emissiveIntensity', v) }));
    add('テクスチャ', refInput({ value: P.map, options: () => st.assets.list('texture').map(t => [t.id, t.name]), onChange: v => set('map', v) }));
    add('法線マップ', refInput({ value: P.normalMap || null, options: () => st.assets.list('texture').map(t => [t.id, t.name]), onChange: v => set('normalMap', v) }));
    add('法線の強さ', sliderInput({ value: P.normalScale ?? 1, min: 0, max: 2, step: 0.05, onChange: v => set('normalScale', v) }));
    add('PBR', checkbox({ value: !!P.pbr, onChange: v => set('pbr', v) }));
    add('メタリック（' + metallicLabel(P.metallic ?? 0) + '）', sliderInput({ value: P.metallic ?? 0, min: 0, max: 1, step: 0.01, onChange: v => set('metallic', v) }));
    add('ラフネス（' + roughnessLabel(P.roughness ?? 0.5) + '）', sliderInput({ value: P.roughness ?? 0.5, min: 0, max: 1, step: 0.01, onChange: v => set('roughness', v) }));
    add('光沢の強さ（PBR オフ時）', sliderInput({ value: P.specular, min: 0, max: 1, step: 0.01, onChange: v => set('specular', v) }));
    add('光沢の鋭さ（PBR オフ時）', numberInput({ value: P.shininess, min: 1, max: 256, step: 1, precision: 0, onChange: v => set('shininess', v) }));
    add('アルファテスト', sliderInput({ value: P.alphaTest || 0, min: 0, max: 1, step: 0.01, onChange: v => set('alphaTest', v) }));
    add('ブレンド', selectInput({ value: P.blending || 'normal', options: [['normal', '通常'], ['additive', '加算']], onChange: v => set('blending', v) }));
    add('ライティング無効', checkbox({ value: P.unlit, onChange: v => set('unlit', v) })); add('両面描画', checkbox({ value: P.doubleSided, onChange: v => set('doubleSided', v) })); add('頂点カラー', checkbox({ value: P.vertexColors, onChange: v => set('vertexColors', v) }));
    for (const adv of materialAdvice(P)) body.appendChild(h('div.note.small', (adv.level === 'warn' ? '注意: ' : '') + adv.message));
    body.appendChild(h('div.note.small', '数値は初期値ではなく自由に変えられます。このマテリアルを使うオブジェクトに即時反映されます（Undo 可）。'));
    dialog({ title: 'マテリアル: ' + a.name, body, buttons: [{ label: '閉じる', primary: true, value: true }], width: 420 });
  }
  physEditor(a) {
    const st = this.studio, body = h('div.form'), set = (k, v) => st.setAssetPath(a.id, 'data.' + k, v, { name: '物理マテリアルの変更', mergeKey: 'pm.' + k });
    body.append(row('摩擦', numberInput({ value: a.data.friction, min: 0, step: 0.05, onChange: v => set('friction', v) })).el, row('反発', numberInput({ value: a.data.restitution, min: 0, max: 1, step: 0.05, onChange: v => set('restitution', v) })).el);
    dialog({ title: '物理マテリアル: ' + a.name, body, buttons: [{ label: '閉じる', primary: true, value: true }], width: 360 });
  }
}
void clone;
