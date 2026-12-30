/*
 * Hierarchy: シーンのオブジェクトをツリー表示。仮想スクロール（見えている行だけ DOM 化）なので数万オブジェクトでも軽い。
 * 親子の付け替えはドラッグ＆ドロップ（行の上 1/4 = 手前、下 1/4 = 後ろ、中央 = 子にする）。
 */
import { h, showMenu, promptDialog } from './dom.js?v=2026-12-30-bootfix2';
import { createMenuItems, CREATE_ICONS } from './create-menu.js?v=2026-12-30-bootfix2';
import { icon } from './icons.js?v=2026-12-30-bootfix2';
import { TransformCommand } from '../core/commands.js?v=2026-12-30-bootfix2';

/**
 * 階層検索の解釈。空白区切りは AND。
 *   type:light / type:camera / type:mesh / type:model / type:audio / type:script …
 *   has:script / has:effect / has:animation / has:rules / has:children
 *   tag:敵 / is:hidden / is:locked / is:visible
 *   それ以外は名前・タグの部分一致。
 */
export function parseHierarchyQuery(query) {
  const out = { terms: [], types: [], has: [], tags: [], states: [] };
  for (const tok of String(query || '').trim().split(/\s+/).filter(Boolean)) {
    const m = /^([^:：]+)[:：](.+)$/.exec(tok);
    if (m) {
      const k = m[1].toLowerCase(), v = m[2].toLowerCase();
      if (k === 'type' || k === '種類') { out.types.push(v); continue; }
      if (k === 'has' || k === 'あり') { out.has.push(v); continue; }
      if (k === 'tag' || k === 'タグ') { out.tags.push(v); continue; }
      if (k === 'is' || k === '状態') { out.states.push(v); continue; }
    }
    out.terms.push(tok.toLowerCase());
  }
  return out;
}
const TYPE_COMPONENT = { light: 'Light', camera: 'Camera', mesh: 'Mesh', audio: 'Audio', particles: 'Particles', terrain: 'Terrain', scatter: 'Scatter', ui: 'ScreenUI', rigidbody: 'RigidBody', collider: 'Collider' };
export function matchesHierarchyQuery(e, parsed) {
  if (!e) return false;
  const C = e.components || {};
  for (const t of parsed.types) {
    if (t === 'model') { if (!(C.Mesh && C.Mesh.primitive === 'model')) return false; }
    else if (t === 'script' || t === 'scripts') { if (!(C.Scripts && C.Scripts.items && C.Scripts.items.length)) return false; }
    else if (TYPE_COMPONENT[t]) { if (!C[TYPE_COMPONENT[t]]) return false; }
    else if (!Object.keys(C).some(k => k.toLowerCase() === t)) return false;
  }
  for (const h of parsed.has) {
    if (h === 'children' || h === '子') { if (!e.children || !e.children.length) return false; }
    else if (h === 'script') { if (!(C.Scripts && C.Scripts.items && C.Scripts.items.length)) return false; }
    else if (h === 'effect') { if (!(C.Effect && C.Effect.items && C.Effect.items.length)) return false; }
    else if (h === 'animation') { if (!(C.Animation && C.Animation.items && C.Animation.items.length)) return false; }
    else if (h === 'rules') { if (!(C.Rules && C.Rules.items && C.Rules.items.length)) return false; }
    else return false;
  }
  for (const t of parsed.tags) if (!String(e.tag || '').toLowerCase().includes(t)) return false;
  for (const st of parsed.states) {
    if (st === 'hidden' || st === '非表示') { if (e.visible !== false) return false; }
    else if (st === 'visible' || st === '表示') { if (e.visible === false) return false; }
    else if (st === 'locked' || st === 'ロック') { if (!e.locked) return false; }
    else return false;
  }
  const hay = (String(e.name || '') + ' ' + String(e.tag || '')).toLowerCase();
  for (const term of parsed.terms) if (!hay.includes(term)) return false;
  return true;
}
/** 選択エンティティの位置を axis（0=X,1=Y,2=Z）で基準値に合わせた新しい位置 Map。 */
export function alignPositions(entities, axis, reference) {
  const out = new Map();
  for (const e of entities) { const pos = e.position.slice(); pos[axis] = reference; out.set(e.id, pos); }
  return out;
}
/** axis 方向に等間隔へ並べた新しい位置 Map（両端は固定。3 個未満は空）。 */
export function distributePositions(entities, axis) {
  const out = new Map();
  if (!entities || entities.length < 3) return out;
  const sorted = entities.slice().sort((a, b) => a.position[axis] - b.position[axis]);
  const lo = sorted[0].position[axis], hi = sorted[sorted.length - 1].position[axis];
  sorted.forEach((e, i) => { const pos = e.position.slice(); pos[axis] = lo + (hi - lo) * (i / (sorted.length - 1)); out.set(e.id, pos); });
  return out;
}

const rowH = () => (window.matchMedia('(max-width:760px)').matches ? 40 : 22);

export class HierarchyPanel {
  constructor(studio, el) {
    this.studio = studio; this.el = el; this.search = ''; this.anchor = null; this.rows = []; this._raf = 0; this.renaming = null;
    this.input = h('input.search', { type: 'search', placeholder: '検索（type:light / has:script / tag:敵）', title: 'Enter: 先頭を選択 / Esc: 検索を消す', oninput: e => { this.search = e.target.value.trim(); this.schedule(); } });
    this.input.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter' && this.rows.length) { studio.select([this.rows[0].id]); this.reveal(); }
      else if (e.key === 'Escape') { this.input.value = ''; this.search = ''; this.schedule(); }
    });
    const plus = h('button', { title: 'オブジェクトを作成', onclick: ev => showMenu(createMenuItems(studio), ev.currentTarget) }, icon('plus'));
    this.count = h('span.crumb', { title: '表示中の行数 / 全オブジェクト数' });
    const expandBtn = h('button', { title: 'すべて展開', onclick: () => this.setAllExpanded(true) }, '全開');
    const collapseBtn = h('button', { title: 'すべて折りたたむ（ルートは残す）', onclick: () => this.setAllExpanded(false) }, '全閉');
    this.head = h('div.panel-toolbar', plus, this.input, expandBtn, collapseBtn, this.count);
    this.scroller = h('div.tree-scroll', { tabIndex: 0 }); this.spacer = h('div.tree-spacer'); this.scroller.appendChild(this.spacer);
    this.empty = h('div.empty', h('div.empty-ico', icon('sprout')), h('div', 'オブジェクトがありません。'), h('div.small', '「＋」ボタンまたは GameObject メニューから作成できます。'));
    el.append(this.head, this.scroller);
    this.scroller.addEventListener('scroll', () => this.paint());
    window.matchMedia('(max-width:760px)').addEventListener('change', () => this.schedule());
    // ドラッグ＆ドロップの代替: メニューの「移動」の後、次のタップ先へ親子付けする
    this.scroller.addEventListener('click', e => {
      if (!this.moving) return; const ids = this.moving; this.moving = null; e.stopPropagation(); e.preventDefault();
      const row = e.target.closest('.tree-row'), target = row ? this.rows[Math.round(parseFloat(row.style.top) / rowH())] : null;
      if (target && ids.includes(target.id)) return;
      try { studio.reparent(ids, target ? target.id : null, -1); } catch (err) { studio.log.error(err.message, 'hierarchy'); }
    }, true);
    this.scroller.addEventListener('pointerdown', e => { if (this.moving) e.stopPropagation(); }, true);
    this.scroller.addEventListener('pointerdown', e => { if (e.target === this.scroller || e.target === this.spacer) studio.select([]); });
    this.scroller.addEventListener('contextmenu', e => { if (e.target === this.scroller || e.target === this.spacer) { e.preventDefault(); showMenu(createMenuItems(studio), { x: e.clientX, y: e.clientY }); } });
    this.scroller.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('application/x-studio-asset') || e.dataTransfer.types.includes('application/x-studio-entities')) e.preventDefault(); });
    this.scroller.addEventListener('drop', e => { if (e.target === this.scroller || e.target === this.spacer) this._drop(e, null, 'child'); });
    new ResizeObserver(() => this.paint()).observe(this.scroller);
    for (const ev of ['structure', 'scene', 'selection']) studio.on(ev, () => { if (ev === 'selection') this.reveal(); this.schedule(); });
    studio.on('change', c => { if (c.kind === 'entities' && c.aspects && c.aspects.some(a => a === 'meta')) this.schedule(); });
    this.schedule();
  }
  schedule() { if (this._raf) return; this._raf = requestAnimationFrame(() => { this._raf = 0; this.rebuild(); }); }

  /** 表示行（フラットな配列）を作る。 */
  rebuild() {
    const sc = this.studio.scene, rows = [];
    if (this.search) {
      const parsed = parseHierarchyQuery(this.search);
      for (const id in sc.entities) { const e = sc.entities[id]; if (matchesHierarchyQuery(e, parsed)) rows.push({ id, depth: 0, e }); }
      rows.sort((a, b) => String(a.e.name).localeCompare(String(b.e.name), 'ja'));
    } else {
      const walk = (id, depth) => { const e = sc.entities[id]; if (!e) return; rows.push({ id, depth, e }); if (e.expanded !== false && e.children.length) for (const c of e.children) walk(c, depth + 1); };
      for (const r of sc.roots) walk(r, 0);
    }
    this.rows = rows; this.spacer.style.height = rows.length * rowH() + 'px';
    if (this.count) this.count.textContent = rows.length + ' / ' + Object.keys(sc.entities).length;
    if (!rows.length) { if (!this.empty.parentNode) this.scroller.appendChild(this.empty); } else if (this.empty.parentNode) this.empty.remove();
    this.paint();
  }
  paint() {
    const top = this.scroller.scrollTop, hgt = this.scroller.clientHeight, a = Math.max(0, Math.floor(top / rowH()) - 5), b = Math.min(this.rows.length, Math.ceil((top + hgt) / rowH()) + 5), st = this.studio;
    for (const c of Array.from(this.spacer.children)) c.remove();
    for (let i = a; i < b; i++) this.spacer.appendChild(this._row(this.rows[i], i));
  }
  _icon(e) {
    const C = e.components; if (C.ScreenUI) return CREATE_ICONS['ui-' + C.ScreenUI.kind] || 'screen-ui'; if (C.Camera) return CREATE_ICONS.camera; if (C.Light) return C.Light.kind === 'directional' ? CREATE_ICONS.directional : CREATE_ICONS.point; if (C.Audio) return CREATE_ICONS.audio; if (C.Particles) return CREATE_ICONS.particles; if (C.Terrain) return CREATE_ICONS.terrain; if (C.Scatter) return CREATE_ICONS.scatter;
    if (C.Mesh) return C.Mesh.primitive === 'model' ? 'box' : (CREATE_ICONS[C.Mesh.primitive] || 'cube'); return e.children.length ? 'folder' : 'empty';
  }
  _row(r, i) {
    const st = this.studio, e = r.e, sel = st.selection.includes(e.id), locked = st.isLocked(e.id);
    const cls = 'tree-row' + (sel ? '.sel' : '') + (e.id === st.primary ? '.primary' : '') + (!e.visible ? '.hidden' : '') + (locked ? '.locked' : '');
    const arrow = h('span.tw' + (e.children.length && !this.search ? '' : '.none'), icon(e.expanded !== false ? 'chevron-down' : 'chevron-right'));
    arrow.addEventListener('pointerdown', ev => { ev.stopPropagation(); }); arrow.addEventListener('click', ev => { ev.stopPropagation(); e.expanded = !(e.expanded !== false); this.schedule(); });
    const nameEl = this.renaming === e.id ? this._renameInput(e) : h('span.tname', e.name);
    const eye = h('span.tbtn' + (e.visible ? '' : '.off'), { title: e.visible ? '非表示にする' : '表示する', onclick: ev => { ev.stopPropagation(); st.toggleVisible(e.id); } }, icon(e.visible ? 'eye' : 'eye-off'));
    const lock = h('span.tbtn' + (e.locked ? '.on' : '.dim'), { title: e.locked ? 'ロック解除' : 'ロック', onclick: ev => { ev.stopPropagation(); st.toggleLocked(e.id); } }, icon(e.locked ? 'lock' : 'unlock'));
    const row = h('div.' + cls.split('.').filter(Boolean).join('.'), { style: { top: i * rowH() + 'px', paddingLeft: 6 + r.depth * 14 + 'px' }, draggable: true, dataset: { id: e.id } }, arrow, h('span.ticon', icon(this._icon(e))), nameEl, h('span.tspacer'), e.components.Scripts && e.components.Scripts.items.length ? h('span.tbadge', { title: 'スクリプトあり' }, icon('script')) : null, e.components.Effect && e.components.Effect.items && e.components.Effect.items.length ? h('span.tbadge', { title: 'エフェクトあり' }, icon('sparkles')) : null, e.components.Animation && e.components.Animation.items && e.components.Animation.items.length ? h('span.tbadge', { title: 'アニメーションあり' }, icon('animation')) : null, e.components.Rules && e.components.Rules.items && e.components.Rules.items.length ? h('span.tbadge', { title: 'ルールあり' }, icon('rule')) : null, eye, lock);
    row.addEventListener('pointerdown', ev => { if (ev.button !== 0 || ev.target.closest('.tbtn,.tw')) return; this._select(ev, r, i); });
    row.addEventListener('dblclick', ev => { if (ev.target.closest('.tbtn,.tw')) return; this.beginRename(e.id); });
    row.addEventListener('contextmenu', ev => { ev.preventDefault(); if (!st.selection.includes(e.id)) st.select([e.id]); this.context(ev.clientX, ev.clientY); });
    row.addEventListener('dragstart', ev => { if (!st.selection.includes(e.id)) st.select([e.id]); ev.dataTransfer.setData('application/x-studio-entities', JSON.stringify(st.topLevelSelection())); ev.dataTransfer.effectAllowed = 'move'; });
    row.addEventListener('dragover', ev => { const t = ev.dataTransfer.types; if (!t.includes('application/x-studio-entities') && !t.includes('application/x-studio-asset')) return; ev.preventDefault(); this._mark(row, this._zone(ev, row)); });
    row.addEventListener('dragleave', () => this._mark(row, null));
    row.addEventListener('drop', ev => { ev.preventDefault(); ev.stopPropagation(); const z = this._zone(ev, row); this._mark(row, null); this._drop(ev, e.id, z); });
    return row;
  }
  _zone(ev, row) { const r = row.getBoundingClientRect(), y = (ev.clientY - r.top) / r.height; return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'child'; }
  _mark(row, z) { row.classList.remove('drop-before', 'drop-after', 'drop-child'); if (z) row.classList.add('drop-' + z); }
  _drop(ev, targetId, zone) {
    const st = this.studio, sc = st.scene, raw = ev.dataTransfer.getData('application/x-studio-entities'), assetId = ev.dataTransfer.getData('application/x-studio-asset');
    let parent, index; const t = targetId ? sc.entities[targetId] : null;
    if (!t) { parent = null; index = -1; } else if (zone === 'child') { parent = t.id; index = -1; } else { parent = t.parent; const list = parent ? sc.entities[parent].children : sc.roots; index = list.indexOf(t.id) + (zone === 'after' ? 1 : 0); }
    if (raw) { try { st.reparent(JSON.parse(raw), parent, index); } catch (e) { st.log.error(e.message, 'hierarchy'); } return; }
    const a = st.assets.get(assetId); if (!a) return;
    if (a.type === 'prefab') st.instantiatePrefab(a.id, { parent }); else if (a.type === 'model') st.create('model', { asset: a.id, parent });
  }
  _select(ev, r, i) {
    const st = this.studio, id = r.id;
    if (ev.shiftKey && this.anchor !== null) { const a = this.rows.findIndex(x => x.id === this.anchor), b = i; if (a >= 0) { const [lo, hi] = a < b ? [a, b] : [b, a]; st.select(this.rows.slice(lo, hi + 1).map(x => x.id)); return; } }
    if (ev.ctrlKey || ev.metaKey) { st.select([id], 'toggle'); this.anchor = id; return; }
    this.anchor = id; if (!(st.selection.includes(id) && st.selection.length > 1)) st.select([id]);
  }
  setAllExpanded(expanded) {
    const sc = this.studio.scene;
    for (const id in sc.entities) { const e = sc.entities[id]; if (e.children && e.children.length) e.expanded = expanded; }
    this.schedule();
  }
  /** 選択を整列 / 等間隔にする（同じ親のものだけ。Undo は 1 回分）。 */
  arrange(kind, axis) {
    const st = this.studio, sc = st.scene;
    const primary = sc.entities[st.primary]; if (!primary) return;
    const ids = st.topLevelSelection().filter(id => { const e = sc.entities[id]; return e && !st.isLocked(id); });
    const sameParent = ids.filter(id => sc.entities[id].parent === primary.parent);
    if (sameParent.length !== ids.length) st.log.info('親が違うオブジェクトは整列から除きました（' + (ids.length - sameParent.length) + ' 個）。', 'hierarchy');
    const entities = sameParent.map(id => sc.entities[id]);
    const positions = kind === 'align' ? alignPositions(entities, axis, primary.position[axis]) : distributePositions(entities, axis);
    if (!positions.size) { st.log.info(kind === 'align' ? '整列には 2 個以上の選択が必要です。' : '等間隔には 3 個以上の選択が必要です。', 'hierarchy'); return; }
    if (kind === 'align' && entities.length < 2) { st.log.info('整列には 2 個以上の選択が必要です。', 'hierarchy'); return; }
    const items = entities.map(e => ({
      id: e.id,
      before: { position: e.position.slice(), rotation: e.rotation.slice(), scale: e.scale.slice() },
      after: { position: positions.get(e.id), rotation: e.rotation.slice(), scale: e.scale.slice() },
    }));
    st.execute(new TransformCommand(items, (kind === 'align' ? '整列 ' : '等間隔 ') + 'XYZ'[axis]));
  }
  beginRename(id) { this.renaming = id; this.schedule(); }
  _renameInput(e) {
    const inp = h('input.rename', { value: e.name }), done = ok => { if (this.renaming !== e.id) return; this.renaming = null; if (ok && inp.value.trim()) this.studio.rename(e.id, inp.value); this.schedule(); };
    inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') done(true); else if (ev.key === 'Escape') done(false); });
    inp.addEventListener('blur', () => done(true)); inp.addEventListener('pointerdown', ev => ev.stopPropagation()); inp.addEventListener('dblclick', ev => ev.stopPropagation());
    setTimeout(() => { inp.focus(); inp.select(); }, 0); return inp;
  }
  reveal() {
    const st = this.studio, id = st.primary; if (!id || this.search) return; let changed = false;
    for (let e = st.scene.entities[id] && st.scene.entities[st.scene.entities[id].parent]; e; e = st.scene.entities[e.parent]) if (e.expanded === false) { e.expanded = true; changed = true; }
    if (changed) this.rebuild();
    const i = this.rows.findIndex(r => r.id === id); if (i < 0) return; const top = this.scroller.scrollTop, hgt = this.scroller.clientHeight;
    if (i * rowH() < top) this.scroller.scrollTop = i * rowH(); else if ((i + 1) * rowH() > top + hgt) this.scroller.scrollTop = (i + 1) * rowH() - hgt;
  }
  context(x, y) {
    const st = this.studio, one = st.selection.length === 1;
    showMenu([
      { label: '名前を変更', shortcut: 'F2', enabled: () => one, run: () => this.beginRename(st.primary) }, { label: '複製', shortcut: 'Ctrl+D', run: () => st.duplicateSelection() }, { label: 'コピー', shortcut: 'Ctrl+C', run: () => st.copySelection() }, { label: '貼り付け', shortcut: 'Ctrl+V', enabled: () => !!st.clipboard, run: () => st.paste() },
      { label: '削除', shortcut: 'Del', run: () => st.deleteSelection() }, { separator: true },
      { label: 'グループ化', shortcut: 'Ctrl+G', run: () => st.groupSelection() }, { label: 'グループ解除', run: () => st.ungroupSelection() }, { label: '子を作成', enabled: () => one, items: createMenuItems(st, st.primary) }, { separator: true },
      { label: 'Prefab を作成', enabled: () => one, run: () => st.createPrefabFromSelection() }, { label: '選択にフォーカス', shortcut: 'F', run: () => st.focusSelection() },
      { separator: true },
      { label: '整列（基準 = 最後に選んだもの）', enabled: () => st.selection.length >= 2, items: [0, 1, 2].map(axis => ({ label: 'XYZ'[axis] + ' を合わせる', run: () => this.arrange('align', axis) })) },
      { label: '等間隔に並べる', enabled: () => st.selection.length >= 3, items: [0, 1, 2].map(axis => ({ label: 'XYZ'[axis] + ' 方向', run: () => this.arrange('distribute', axis) })) },
      { label: 'すべて展開', run: () => this.setAllExpanded(true) },
      { label: 'すべて折りたたむ', run: () => this.setAllExpanded(false) },
      { separator: true },
      { label: '移動（次にタップした行の子にする）', run: () => { this.moving = st.selection.slice(); st.log.info('移動先の行をタップしてください。余白をタップするとルートへ移動します。', 'hierarchy'); } }
    ], { x, y });
  }
}
void promptDialog;
