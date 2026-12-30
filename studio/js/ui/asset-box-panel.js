/*
 * 自分の素材箱パネル: 自分で入れた素材の検索・再利用・部品化・不足/容量表示。
 *
 * 統合フック（親が app.js / layout 側で行う）:
 *   import { AssetBoxPanel } from '../ui/asset-box-panel.js?v=2026-12-30-bootfix1';
 *   const el = document.createElement('div');
 *   this.assetBoxPanel = new AssetBoxPanel(st, el);
 *   L.register({ id: 'asset-box', title: '素材箱', icon: 'box', el, dock: 'left' });
 * 登録しなくても、Project パネル（assets-panel.js）側に同じ検索・集計・
 * 部品化・再利用が入っているので、素材箱の機能自体は使える。
 */
import { h, confirmDialog, toast } from './dom.js?v=2026-12-30-bootfix1';
import { fmtBytes } from '../core/util.js?v=2026-12-30-bootfix1';
import { ASSET_TYPE_LABELS, ASSET_SORTS, reuseActionFor } from '../core/asset-box.js?v=2026-12-30-bootfix1';
import { icon } from './icons.js?v=2026-12-30-bootfix1';

/**
 * アセットを「使う」。選択中オブジェクトへ適用する種類は選択が要る。
 * 既存 Studio API（create / instantiatePrefab / addComponent / setEntityPath /
 * setAssetPath）だけを使う。成功したら true。
 */
export async function applyReuseAsset(studio, a) {
  if (!studio || !a) return false;
  const action = reuseActionFor(a);
  const targets = (studio.selection || []).filter(id => studio.scene && studio.scene.entities[id]);
  const needSelection = () => {
    if (targets.length) return true;
    toast('先に Hierarchy で適用先のオブジェクトを選んでください', 'warn');
    return false;
  };
  switch (action.kind) {
    case 'place-model': studio.create('model', { asset: a.id }); return true;
    case 'place-prefab': studio.instantiatePrefab(a.id); return true;
    case 'apply-material': {
      if (!needSelection()) return false;
      for (const id of targets) if (!studio.scene.entities[id].components.Material) studio.addComponent('Material', [id]);
      studio.setEntityPath(targets, 'components.Material.asset', a.id, { name: 'マテリアルを適用' });
      toast(targets.length + ' 個へマテリアル「' + a.name + '」を適用しました');
      return true;
    }
    case 'apply-texture': {
      if (!needSelection()) return false;
      for (const id of targets) if (!studio.scene.entities[id].components.Material) studio.addComponent('Material', [id]);
      const shared = [...new Set(targets.map(id => studio.scene.entities[id].components.Material.asset).filter(Boolean))];
      const embedded = targets.filter(id => !studio.scene.entities[id].components.Material.asset);
      if (shared.length) {
        const names = shared.map(id => { const m = studio.assets.get(id); return m ? m.name : id; }).join('、');
        if (!await confirmDialog('共有マテリアルへ適用', '選択中はマテリアルアセット「' + names + '」を使っています。テクスチャを変えると、そのマテリアルを使う全部に反映されます。続けますか？')) return false;
        for (const mid of shared) studio.setAssetPath(mid, 'data.map', a.id, { name: 'テクスチャを適用' });
      }
      if (embedded.length) studio.setEntityPath(embedded, 'components.Material.props.map', a.id, { name: 'テクスチャを適用' });
      toast('テクスチャ「' + a.name + '」を適用しました');
      return true;
    }
    case 'apply-audio': {
      if (!needSelection()) return false;
      for (const id of targets) if (!studio.scene.entities[id].components.Audio) studio.addComponent('Audio', [id]);
      studio.setEntityPath(targets, 'components.Audio.asset', a.id, { name: '音を適用' });
      toast(targets.length + ' 個へ音「' + a.name + '」を適用しました');
      return true;
    }
    case 'attach-script': {
      if (!needSelection()) return false;
      let added = 0;
      for (const id of targets) {
        const e = studio.scene.entities[id];
        if (!e.components.Scripts) studio.addComponent('Scripts', [id]);
        const items = e.components.Scripts.items || [];
        if (items.some(it => it.script === a.id)) continue;
        studio.setEntityPath([id], 'components.Scripts.items', items.concat([{ script: a.id, enabled: true, props: {} }]), { name: 'スクリプトを付ける' });
        added++;
      }
      toast(added ? added + ' 個へスクリプト「' + a.name + '」を付けました' : 'すでに付いています');
      return added > 0;
    }
    default:
      toast('この種類は直接使えません。部品化するか Project パネルで開いてください', 'warn');
      return false;
  }
}

export class AssetBoxPanel {
  constructor(studio, el) {
    this.studio = studio; this.el = el;
    this.query = ''; this.type = ''; this.sort = 'name'; this.filter = '';
    this.input = h('input.search', { type: 'search', placeholder: '検索（tag:水 / type:画像 / #タグ）', oninput: e => { this.query = e.target.value; this.render(); } });
    const mkSelect = (options, onchange) => {
      const sel = h('select', { onchange: e => onchange(e.target.value) });
      for (const [v, label] of options) sel.appendChild(h('option', { value: v }, label));
      return sel;
    };
    this.typeSel = mkSelect([['', 'すべての種類'], ...Object.entries(ASSET_TYPE_LABELS)], v => { this.type = v; this.render(); });
    this.sortSel = mkSelect(ASSET_SORTS, v => { this.sort = v; this.render(); });
    this.filterSel = mkSelect([['', 'すべて'], ['missing', '不足だけ'], ['unused', '未使用だけ']], v => { this.filter = v; this.render(); });
    this.summary = h('div.small.dim', { style: { padding: '4px 8px' } });
    this.list = h('div', { style: { overflow: 'auto', flex: '1' } });
    el.append(
      h('div.panel-toolbar', this.input),
      h('div.panel-toolbar', this.typeSel, this.sortSel, this.filterSel),
      this.summary, this.list,
    );
    if (studio && typeof studio.on === 'function') for (const ev of ['assets', 'project']) studio.on(ev, () => this.render());
    this.render();
  }
  _scenes() { const st = this.studio; return st && st.project ? Object.values(st.project.scenes || {}) : []; }
  render() {
    const st = this.studio;
    if (!st || !st.project || !st.assets) { this.summary.textContent = 'プロジェクトが開かれていません。'; this.list.innerHTML = ''; return; }
    const scenes = this._scenes();
    const sum = st.assets.summary(scenes);
    this.summary.textContent = '素材 ' + sum.count + ' 個 / 合計 ' + fmtBytes(sum.totalBytes)
      + (sum.missingCount ? ' / 不足 ' + sum.missingCount + ' 件' : ' / 不足なし')
      + ' / 未使用 ' + sum.unusedCount + ' 個'
      + (sum.tags.length ? ' / タグ: ' + sum.tags.map(t => '#' + t).join(' ') : '');
    const entries = st.assets.searchBox({
      query: this.query, type: this.type || null, sort: this.sort, scenes,
      onlyMissing: this.filter === 'missing', onlyUnused: this.filter === 'unused',
    });
    this.list.innerHTML = '';
    if (!entries.length) {
      this.list.appendChild(h('div.empty', h('div.empty-ico', icon('box')), h('div', '一致する素材がありません。'), h('div.small', 'Project パネルへファイルをドロップして取り込んでください。')));
      return;
    }
    for (const entry of entries) {
      const a = entry.asset, action = reuseActionFor(a);
      const meta = [ASSET_TYPE_LABELS[a.type] || a.type, fmtBytes(entry.size), entry.usageCount ? entry.usageCount + ' か所で使用' : '未使用',
        ...entry.tags.map(t => '#' + t)].join(' · ');
      const row = h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', padding: '5px 8px', borderBottom: '1px solid var(--border, #3333)' } },
        h('div', { style: { flex: '1', minWidth: '0' } },
          h('div', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: a.folder + '/' + a.name }, a.name,
            entry.missing ? h('span', { style: { color: 'var(--danger, #e5534b)', marginLeft: '6px' }, title: '実ファイルがありません' }, '不足') : null),
          h('div.small.dim', meta)),
        h('button', { title: action.label, onclick: () => applyReuseAsset(st, a) }, '使う'),
        a.type !== 'prefab' && a.type !== 'other'
          ? h('button', { title: 'Prefab 部品にして再利用できるようにする', onclick: () => { const part = st.assets.makePart(a.id); if (part) toast('部品「' + part.name + '」を作りました（Prefabs）'); } }, '部品化')
          : null,
        h('button', { title: '複製', onclick: () => { const c = st.assets.duplicate(a.id); if (c) toast('「' + c.name + '」を複製しました'); } }, '複製'),
      );
      this.list.appendChild(row);
    }
  }
}
