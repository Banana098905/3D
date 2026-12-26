/*
 * Inspector: 選択中エンティティの編集。コンポーネントごとのスキーマ（行の定義）から画面を組み立てる。
 *   - 値の変更はすべて studio.setEntityPath() 経由（= Undo/Redo 可能）。スライダー/スクラブ中の連続変更は 1 つの履歴にまとまる。
 *   - エンジンが対応していない項目（metallic/roughness・Spot ライトなど）は編集欄を出さず、注記で明示する。
 */
import { h, showMenu } from './dom.js';
import { numberInput, vecInput, checkbox, textInput, selectInput, colorInput, sliderInput, refInput, row, section } from './fields.js';
import { getPath, clone } from '../core/util.js';
import { COMPONENT_TYPES, PRIMITIVE_KINDS, worldMatrix, defaultMaterialProps } from '../core/document.js';
import { PRIM_INFO } from '../core/primitives.js';
import { mDecompose, quatToEuler } from '../core/mathx.js';
import { probeScript } from '../runtime/script-host.js';
import { SCRIPT_TEMPLATE } from '../editor/templates.js';
import { icon } from './icons.js';

const COMP_LABEL = { Mesh: 'Mesh', Material: 'Material', Light: 'Light', Camera: 'Camera', RigidBody: 'Rigid Body', Collider: 'Collider', Joint: 'Joint', Scripts: 'Scripts', Audio: 'Audio Source', Particles: 'Particle Emitter', Scatter: 'Scatter（大量配置）' };
const SHAPES = [['auto', '自動（メッシュに合わせる）'], ['box', 'Box'], ['sphere', 'Sphere'], ['capsule', 'Capsule'], ['plane', 'Plane（無限平面・静的）']];
const JOINTS = [['fixed', 'Fixed（固定）'], ['hinge', 'Hinge（蝶番）'], ['spring', 'Spring（バネ）'], ['ball', 'Ball Socket（球関節）'], ['distance', 'Distance（距離固定）'], ['slider', 'Slider（スライダー）'], ['cone', 'Cone（円錐制限）']];

/* 行スキーマ: t = 型, show = 表示条件, rebuild = 変更時に画面全体を作り直す */
const SCHEMA = {
  Mesh: [
    { key: 'primitive', label: '形状', t: 'select', options: () => PRIMITIVE_KINDS.map(k => [k, PRIM_INFO[k].label]).concat([['model', 'Model（インポートしたモデル）']]), rebuild: true },
    { key: 'asset', label: 'モデル', t: 'asset', assetType: 'model', show: c => c.primitive === 'model' },
    { key: 'castShadow', label: '影を落とす', t: 'bool' }, { key: 'receiveShadow', label: '影を受ける', t: 'bool' },
    { key: 'gltfPBR', label: 'glTFのPBR材質', t: 'bool', show: c => c.primitive === 'model', tip: 'glTFのメタリック・ラフネス・法線マップを使います（近似）。Material コンポーネントがある場合はそちらが優先されます' }
  ],
  Light: [
    { key: 'kind', label: '種類', t: 'select', options: () => [['directional', 'Directional（平行光）'], ['point', 'Point（点光源）']], rebuild: true, tip: 'Spot ライトは MASSIVE ENGINE が未対応のため選べません' },
    { key: 'color', label: '色', t: 'color' }, { key: 'intensity', label: '強さ', t: 'num', min: 0, step: 0.05 },
    { key: 'range', label: '届く距離', t: 'num', min: 0.1, step: 0.5, show: c => c.kind === 'point' },
    { key: 'castShadow', label: '影', t: 'bool', show: c => c.kind === 'directional', tip: '影は先頭の影つき方向光 1 灯のみ有効' },
    { key: 'shadowExtent', label: '影の範囲', t: 'num', min: 1, step: 1, show: c => c.kind === 'directional' && c.castShadow },
    { key: 'shadowMapSize', label: '影の解像度', t: 'select', options: () => [[512, '512'], [1024, '1024'], [2048, '2048'], [4096, '4096']], num: true, show: c => c.kind === 'directional' && c.castShadow },
    { key: 'shadowBias', label: 'Bias', t: 'num', step: 0.0001, precision: 5, show: c => c.kind === 'directional' && c.castShadow },
    { key: 'shadowNormalBias', label: 'Normal Bias', t: 'num', step: 0.005, precision: 4, show: c => c.kind === 'directional' && c.castShadow },
    { key: 'cascades', label: 'カスケード数', t: 'int', min: 1, max: 4, show: c => c.kind === 'directional' && c.castShadow }
  ],
  Camera: [{ key: 'fov', label: '視野角 (°)', t: 'num', min: 5, max: 150, step: 1 }, { key: 'near', label: 'Near', t: 'num', min: 0.01, step: 0.05 }, { key: 'far', label: 'Far', t: 'num', min: 1, step: 10 }, { key: 'primary', label: 'メインカメラ', t: 'bool', tip: 'Play で使われるカメラ（最初の primary）' }],
  RigidBody: [
    { key: 'type', label: '種類', t: 'select', options: () => [['dynamic', 'Dynamic（物理で動く）'], ['kinematic', 'Kinematic（動きは自分で制御）'], ['static', 'Static（動かない）']], rebuild: true },
    { key: 'mass', label: '質量', t: 'num', min: 0.0001, step: 0.1, show: c => c.type === 'dynamic' },
    { key: 'friction', label: '摩擦', t: 'num', min: 0, step: 0.05 }, { key: 'restitution', label: '反発', t: 'num', min: 0, max: 1, step: 0.05 },
    { key: 'linearDamping', label: '直線減衰', t: 'num', min: 0, step: 0.01, show: c => c.type === 'dynamic' }, { key: 'angularDamping', label: '回転減衰', t: 'num', min: 0, step: 0.01, show: c => c.type === 'dynamic' },
    { key: 'gravityScale', label: '重力倍率', t: 'num', step: 0.1, show: c => c.type === 'dynamic' }, { key: 'lockRotation', label: '回転を固定', t: 'bool', show: c => c.type === 'dynamic' },
    { key: 'ccd', label: '連続衝突判定 (CCD)', t: 'select', options: () => [['auto', '自動'], [true, '常に ON'], [false, 'OFF']], show: c => c.type === 'dynamic' },
    { key: 'allowSleep', label: 'スリープ許可', t: 'bool', show: c => c.type === 'dynamic' },
    { key: 'velocity', label: '初期速度', t: 'vec3', show: c => c.type !== 'static' }, { key: 'angularVelocity', label: '初期角速度', t: 'vec3', show: c => c.type !== 'static' },
    { key: 'group', label: '衝突グループ', t: 'int', min: 0, tip: 'ビットマスクのグループ（1,2,4,8…）' }, { key: 'mask', label: '衝突マスク', t: 'int', min: 0, tip: '当たる相手のグループ（既定: すべて）' }
  ],
  Collider: [
    { key: 'shape', label: '形状', t: 'select', options: () => SHAPES, rebuild: true },
    { key: 'size', label: 'サイズ', t: 'vec3', min: 0.001, show: c => c.shape === 'box' },
    { key: 'radius', label: '半径', t: 'num', min: 0.001, step: 0.05, show: c => c.shape === 'sphere' || c.shape === 'capsule' },
    { key: 'halfLength', label: '円柱部の半分の長さ', t: 'num', min: 0, step: 0.05, show: c => c.shape === 'capsule' },
    { key: 'isTrigger', label: 'トリガー（すり抜けて通知のみ）', t: 'bool' },
    { key: 'physMaterial', label: '物理マテリアル', t: 'asset', assetType: 'physmaterial', tip: '摩擦・反発を RigidBody の値より優先して上書き' }
  ],
  Joint: [
    { key: 'type', label: '種類', t: 'select', options: () => JOINTS, rebuild: true },
    { key: 'connected', label: '接続先', t: 'entity', tip: '空 = ワールドの固定点にアンカー' },
    { key: 'anchorA', label: 'アンカー（このオブジェクト）', t: 'vec3' }, { key: 'anchorB', label: 'アンカー（接続先）', t: 'vec3', show: c => !!c.connected },
    { key: 'axisA', label: '軸', t: 'vec3', show: c => ['hinge', 'slider', 'cone'].includes(c.type) },
    { key: 'limitEnabled', label: '可動範囲を制限', t: 'bool', show: c => ['hinge', 'slider'].includes(c.type), rebuild: true },
    { key: 'lowerLimit', label: '下限 (°/m)', t: 'num', step: 1, show: c => ['hinge', 'slider'].includes(c.type) && c.limitEnabled }, { key: 'upperLimit', label: '上限 (°/m)', t: 'num', step: 1, show: c => ['hinge', 'slider'].includes(c.type) && c.limitEnabled },
    { key: 'motorEnabled', label: 'モーター', t: 'bool', show: c => ['hinge', 'slider'].includes(c.type), rebuild: true },
    { key: 'motorSpeed', label: 'モーター速度 (°/s, m/s)', t: 'num', step: 1, show: c => ['hinge', 'slider'].includes(c.type) && c.motorEnabled }, { key: 'maxMotor', label: 'モーター最大トルク/力', t: 'num', step: 1, show: c => ['hinge', 'slider'].includes(c.type) && c.motorEnabled },
    { key: 'stiffness', label: '剛性', t: 'num', min: 0, step: 5, show: c => c.type === 'spring' }, { key: 'damping', label: '減衰', t: 'num', min: 0, step: 0.5, show: c => c.type === 'spring' },
    { key: 'length', label: '自然長 (0=現在距離)', t: 'num', min: 0, step: 0.1, show: c => c.type === 'spring' || c.type === 'distance' },
    { key: 'maxAngle', label: '最大角 (°)', t: 'num', min: 0, max: 179, step: 1, show: c => c.type === 'cone' },
    { key: 'beta', label: '拘束の硬さ (beta)', t: 'num', min: 0, max: 1, step: 0.05 }
  ],
  Audio: [{ key: 'asset', label: '音声', t: 'asset', assetType: 'audio' }, { key: 'volume', label: '音量', t: 'range', min: 0, max: 1, step: 0.01 }, { key: 'loop', label: 'ループ', t: 'bool' }, { key: 'playOnStart', label: '開始時に再生', t: 'bool' }, { key: 'spatial', label: '3D 定位', t: 'bool' }],
  Particles: [
    { key: 'rate', label: '毎秒の発生数', t: 'num', min: 0, step: 1 }, { key: 'life', label: '寿命 (秒)', t: 'num', min: 0.05, step: 0.1 }, { key: 'speed', label: '初速', t: 'num', step: 0.1 }, { key: 'spread', label: '拡散', t: 'num', min: 0, step: 0.05 },
    { key: 'size', label: 'サイズ', t: 'num', min: 0.005, step: 0.01 }, { key: 'color', label: '色', t: 'color' }, { key: 'glow', label: '加算発光', t: 'bool' }, { key: 'direction', label: '放出方向', t: 'vec3' }, { key: 'gravity', label: '重力', t: 'vec3' },
    { key: 'drag', label: '抵抗', t: 'num', min: 0, step: 0.05 }, { key: 'radius', label: '発生半径', t: 'num', min: 0, step: 0.05 }, { key: 'capacity', label: '最大粒子数', t: 'int', min: 16, max: 100000 },
    { key: 'sizeOverLife', label: '寿命によるサイズ', t: 'select', options: () => [['shrink', '縮む'], ['none', '一定'], ['grow', '拡大']] }, { key: 'playOnStart', label: '開始時に再生', t: 'bool' }
  ],
  Scatter: [
    { key: 'count', label: '個数', t: 'int', min: 0, max: 500000 }, { key: 'shape', label: '範囲の形', t: 'select', options: () => [['rect', '矩形'], ['circle', '円']] }, { key: 'size', label: '範囲 (幅, 奥行)', t: 'vec2', min: 0.1 },
    { key: 'seed', label: 'シード', t: 'int' }, { key: 'scaleMin', label: 'スケール最小', t: 'num', min: 0.01, step: 0.05 }, { key: 'scaleMax', label: 'スケール最大', t: 'num', min: 0.01, step: 0.05 },
    { key: 'randomYaw', label: 'ランダムな向き', t: 'bool' }, { key: 'tiltDeg', label: '傾き (°)', t: 'num', min: 0, max: 45, step: 1 }, { key: 'snapToTerrain', label: '地形に吸着', t: 'bool' },
    { key: 'yOffset', label: '高さオフセット', t: 'num', step: 0.05 }, { key: 'colorVariation', label: '明暗のばらつき', t: 'range', min: 0, max: 0.8, step: 0.01 }, { key: 'maxDistance', label: '描画距離 (0=無制限)', t: 'num', min: 0, step: 10 }
  ]
};

export class InspectorPanel {
  constructor(studio, el) {
    this.studio = studio; this.el = el; this.refreshers = []; this._raf = 0; this._scriptProbe = new Map(); this._busy = false;
    studio.on('selection', () => this.render()); studio.on('scene', () => this.render());
    studio.on('change', c => this._onChange(c)); studio.on('assets', () => { if (!this._busy) this.render(); });
    studio.on('assetDropOnEntity', d => this._assetDrop(d));
    this.render();
  }
  _onChange(c) {
    if (this._busy) return;
    const light = c.kind === 'entities' && c.aspects && c.aspects.every(a => a === 'transform' || a === 'meta');
    if (light) { if (c.ids.some(id => this.studio.selection.includes(id))) this.refresh(); return; }
    if (c.kind === 'scene' || c.kind === 'terrainEdit') return;
    this._schedule();
  }
  _schedule() { if (this._raf) return; this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); }); }
  refresh() { for (const f of this.refreshers) f(); }

  /** この Inspector 自身の編集（画面全体の再描画を抑止して値だけ更新する）。 */
  _edit(fn, rebuild) { this._busy = true; try { fn(); } finally { this._busy = false; } if (rebuild) this._schedule(); else this.refresh(); }

  render() {
    const st = this.studio, root = this.el, scroll = root.scrollTop; this.refreshers = []; root.innerHTML = '';
    const ids = st.selection.filter(id => st.scene.entities[id]);
    if (!ids.length) { root.appendChild(this._emptyState()); return; }
    const e = st.scene.entities[st.primary]; if (!e) return;
    if (ids.length > 1) root.appendChild(h('div.note', ids.length + ' 個を選択中。コンポーネントの値は同じ種類を持つ全オブジェクトへ反映されます（Transform は最後に選んだオブジェクトのみ）。'));
    root.appendChild(this._header(e)); root.appendChild(this._transform(e, ids));
    for (const type of COMPONENT_TYPES) if (e.components[type]) root.appendChild(this._component(type, e, ids));
    const add = h('button.add-comp', { onclick: ev => this._addMenu(ev.currentTarget) }, icon('plus'), ' コンポーネントを追加');
    root.append(h('div.add-wrap', add), h('div.note.small', '未対応（エンジン側に存在しない）: Spot ライト、metallic/roughness、アニメーション/スケルトン、Joint の一般拘束。詳細は STUDIO_LIMITATIONS.md'));
    root.scrollTop = scroll;
  }
  _emptyState() { return h('div.empty', h('div.empty-ico', icon('puzzle')), h('div', 'オブジェクトを選択すると、ここに設定が表示されます。'), h('div.small', 'Hierarchy で選ぶか、ビューポートをクリックしてください。')); }

  _bind(get, ctl) { const f = () => ctl.set(get()); this.refreshers.push(f); return ctl; }

  _header(e) {
    const st = this.studio, name = textInput({ value: e.name, onChange: v => this._edit(() => st.rename(e.id, v)) }); this._bind(() => e.name, name);
    const vis = checkbox({ value: e.visible, onChange: v => this._edit(() => st.setEntityPath([e.id], 'visible', v, { name: '表示切替' })) }); this._bind(() => e.visible, vis);
    const lock = checkbox({ value: e.locked, onChange: v => this._edit(() => st.setEntityPath([e.id], 'locked', v, { name: 'ロック切替' })) }); this._bind(() => e.locked, lock);
    const tag = textInput({ value: e.tag, placeholder: 'タグ', onChange: v => this._edit(() => st.setEntityPath([e.id], 'tag', v, { name: 'タグの変更' })) }); this._bind(() => e.tag, tag);
    const layer = numberInput({ value: e.layer, int: true, min: 0, max: 31, step: 1, precision: 0, onChange: v => this._edit(() => st.setEntityPath([e.id], 'layer', v, { name: 'レイヤーの変更', mergeKey: 'layer' })) }); this._bind(() => e.layer, layer);
    const idEl = h('code.idcode', { title: 'クリックでコピー', onclick: () => { try { navigator.clipboard.writeText(e.id); } catch (_) { /* 権限なし */ } } }, e.id);
    return h('div.entity-head', h('div.eh-row', h('label.chk', { title: '表示' }, vis.el, '表示'), h('label.chk', { title: 'ロック（選択・編集されなくなる）' }, lock.el, 'ロック')), h('div.eh-row', name.el), h('div.eh-row', h('span.mini', 'ID'), idEl), h('div.eh-row.two', h('div', h('span.mini', 'タグ'), tag.el), h('div', h('span.mini', 'レイヤー'), layer.el)));
  }

  _transform(e, ids) {
    const st = this.studio, mk = (label, path, step, prec) => {
      const v = vecInput({ value: getPath(e, path), step, precision: prec, onChange: (val, live) => this._edit(() => st.setEntityPath([e.id], path, val, { name: label + 'の変更', mergeKey: path })) });
      this._bind(() => getPath(e, path), v); return row(label, v).el;
    };
    const body = [mk('位置', 'position', 0.1, 3), mk('回転 (°)', 'rotation', 1, 2), mk('スケール', 'scale', 0.05, 3)];
    const info = h('div.small.dim'); const upd = () => { if (!e.parent) { info.textContent = ''; return; } const W = mDecompose(worldMatrix(st.scene, e.id)), q = quatToEuler(W.q); info.textContent = 'ワールド位置 ' + W.p.map(v => v.toFixed(2)).join(', ') + ' / 回転 ' + q.map(v => v.toFixed(1)).join(', '); }; upd(); this.refreshers.push(upd);
    body.push(info); void ids;
    return section('Transform', body, { key: 'Transform' });
  }

  _component(type, e, ids) {
    const st = this.studio, C = e.components[type], targets = ids.filter(id => st.scene.entities[id].components[type]);
    const edit = (key, v, live, rebuild, extra) => this._edit(() => st.setEntityPath(targets, 'components.' + type + '.' + key, v, { name: (COMP_LABEL[type] || type) + 'の変更', mergeKey: 'c.' + type + '.' + key }), rebuild);
    const body = [];
    if (type === 'Material') return this._materialSection(e, ids, targets);
    for (const spec of SCHEMA[type] || []) {
      if (spec.show && !spec.show(C)) continue;
      const get = () => getPath(e, 'components.' + type + '.' + spec.key), onC = (v, live) => edit(spec.key, v, live, !!spec.rebuild);
      let ctl;
      switch (spec.t) {
        case 'num': case 'int': ctl = numberInput({ value: get(), min: spec.min, max: spec.max, step: spec.step || (spec.t === 'int' ? 1 : 0.1), precision: spec.precision || (spec.t === 'int' ? 0 : 3), int: spec.t === 'int', onChange: onC }); break;
        case 'bool': ctl = checkbox({ value: get(), onChange: onC }); break;
        case 'text': ctl = textInput({ value: get(), onChange: onC }); break;
        case 'select': { const opts = spec.options(); ctl = selectInput({ value: get(), options: opts, onChange: v => onC(spec.num ? +v : v === 'true' ? true : v === 'false' ? false : v) }); break; }
        case 'color': ctl = colorInput({ value: get(), onChange: onC }); break;
        case 'range': ctl = sliderInput({ value: get(), min: spec.min, max: spec.max, step: spec.step, onChange: onC }); break;
        case 'vec3': ctl = vecInput({ value: get(), step: spec.step || 0.1, min: spec.min, onChange: onC }); break;
        case 'vec2': ctl = vecInput({ value: get(), step: 0.5, labels: ['X', 'Z'], min: spec.min, onChange: onC }); break;
        case 'asset': ctl = refInput({ value: get(), options: () => st.assets.list(spec.assetType).map(a => [a.id, a.name]), dropAssetTypes: [spec.assetType], onChange: onC }); break;
        case 'entity': ctl = refInput({ value: get(), options: () => Object.values(st.scene.entities).filter(x => x.id !== e.id).map(x => [x.id, x.name]), onChange: onC }); break;
        default: continue;
      }
      this._bind(get, ctl); body.push(row(spec.label, ctl, { tip: spec.tip || '' }).el);
      if (type === 'Mesh' && spec.key === 'primitive') this._meshParams(body, e, C, targets, edit);
    }
    if (type === 'Light' && C.kind === 'directional') body.push(h('div.note.small', '向き = このオブジェクトの前方（-Z）。回転で調整します。'));
    if (type === 'Collider') body.push(h('div.note.small', 'コライダーのオフセットはエンジンが未対応です（形状の中心 = オブジェクトの原点）。'));
    if (type === 'RigidBody' && !e.components.Collider) body.push(h('div.note.small', 'Collider が無い場合はメッシュから自動でコライダーを作ります。'));
    if (type === 'Joint') body.push(h('div.note.small', 'Joint は両端に RigidBody/Collider が必要です。接続先が空ならワールドの固定点に取り付けます。アンカーはオブジェクトのローカル座標（スケール適用）。'));
    if (type === 'Scatter') body.push(h('button', { onclick: () => st.viewport && st.viewport.rebuildScatters() }, '地形に合わせて再配置'), h('div.note.small', 'Mesh（プリミティブ）を 1 つの InstancedMesh で描画します。コライダーは付きません。'));
    if (type === 'Scripts') return this._scriptsSection(e, ids, targets);
    if (type === 'Mesh' && C.primitive === 'model' && C.asset && !st.assets.modelSync(C.asset)) body.push(h('div.small.dim', 'モデルを読み込み中…'));
    return this._wrap(type, body, targets);
  }
  _wrap(type, body, targets, extraActions) {
    const st = this.studio, rm = h('button.icon', { title: 'コンポーネントを削除', onclick: () => st.removeComponent(type, targets) }, icon('x'));
    return section(COMP_LABEL[type] || type, body, { key: type, actions: [extraActions, rm] });
  }
  _meshParams(body, e, C, targets, edit) {
    const info = PRIM_INFO[C.primitive]; if (!info) return;
    for (const [key, , def, min, max] of info.params) {
      const get = () => { const v = getPath(e, 'components.Mesh.params.' + key); return v === undefined ? def : v; };
      const n = numberInput({ value: get(), min, max, step: key === 'tube' ? 0.01 : 1, precision: key === 'tube' ? 2 : 0, int: key !== 'tube', onChange: (v, live) => edit('params.' + key, v, live, false) });
      this._bind(get, n); body.push(row(key === 'tube' ? '管の太さ' : '分割数', n).el);
    }
  }

  /* ---------------- Material ---------------- */
  _materialSection(e, ids, targets) {
    const st = this.studio, C = e.components.Material, asset = C.asset ? st.assets.get(C.asset) : null, body = [];
    const sel = refInput({ value: C.asset, options: () => st.assets.list('material').map(a => [a.id, a.name]), dropAssetTypes: ['material'], noneLabel: '(埋め込み — このオブジェクト専用)', onChange: v => this._edit(() => st.setEntityPath(targets, 'components.Material.asset', v, { name: 'マテリアル割り当て' }), true) });
    this._bind(() => C.asset, sel); body.push(row('マテリアルアセット', sel).el);
    const P = asset ? asset.data : C.props, base = asset ? 'data.' : 'components.Material.props.';
    const set = (key, v) => this._edit(() => { if (asset) st.setAssetPath(asset.id, 'data.' + key, v, { name: 'マテリアルの変更', mergeKey: 'm.' + key }); else st.setEntityPath(targets, base + key, v, { name: 'マテリアルの変更', mergeKey: 'm.' + key }); });
    const get = key => () => getPath(asset ? asset : e.components.Material.props ? { props: e.components.Material.props } : {}, asset ? 'data.' + key : 'props.' + key);
    const add = (label, ctl, key, tip) => { this._bind(get(key), ctl); body.push(row(label, ctl, { tip }).el); };
    add('色', colorInput({ value: P.color, onChange: v => set('color', v) }), 'color');
    add('発光色', colorInput({ value: P.emissive, onChange: v => set('emissive', v) }), 'emissive');
    add('透明度（不透明度）', sliderInput({ value: P.opacity, min: 0, max: 1, step: 0.01, onChange: v => set('opacity', v) }), 'opacity');
    add('テクスチャ', refInput({ value: P.map, options: () => st.assets.list('texture').map(a => [a.id, a.name]), dropAssetTypes: ['texture'], onChange: v => set('map', v) }), 'map');
    add('光沢の強さ', sliderInput({ value: P.specular, min: 0, max: 1, step: 0.01, onChange: v => set('specular', v) }), 'specular', 'Blinn-Phong のスペキュラ強度');
    add('光沢の鋭さ', numberInput({ value: P.shininess, min: 1, max: 256, step: 1, precision: 0, onChange: v => set('shininess', v) }), 'shininess');
    add('ライティング無効', checkbox({ value: P.unlit, onChange: v => set('unlit', v) }), 'unlit', '陰影をつけず色をそのまま表示');
    add('両面描画', checkbox({ value: P.doubleSided, onChange: v => set('doubleSided', v) }), 'doubleSided');
    add('アルファテスト', sliderInput({ value: P.alphaTest || 0, min: 0, max: 1, step: 0.01, onChange: v => set('alphaTest', v) }), 'alphaTest', '0 = 無効。しきい値未満を破棄');
    add('ブレンド', selectInput({ value: P.blending || 'normal', options: [['normal', '通常'], ['additive', '加算']], onChange: v => set('blending', v) }), 'blending');
    add('頂点カラー', checkbox({ value: P.vertexColors, onChange: v => set('vertexColors', v) }), 'vertexColors');
    add('PBR', checkbox({ value: !!P.pbr, onChange: v => set('pbr', v) }), 'pbr', 'オフ = 従来の Blinn-Phong。オン中は光沢の強さ・鋭さの代わりに下の値を使います');
    add('メタリック', sliderInput({ value: P.metallic ?? 0, min: 0, max: 1, step: 0.01, onChange: v => set('metallic', v) }), 'metallic');
    add('ラフネス', sliderInput({ value: P.roughness ?? 0.5, min: 0, max: 1, step: 0.01, onChange: v => set('roughness', v) }), 'roughness');
    add('法線マップ', refInput({ value: P.normalMap || null, options: () => st.assets.list('texture').map(a => [a.id, a.name]), dropAssetTypes: ['texture'], onChange: v => set('normalMap', v) }), 'normalMap');
    body.push(h('div.note.small', 'PBR は近似で、WebGL2 で確認しています（WebGPU は対象外）。metallicRoughness / emissive / occlusion テクスチャと sRGB 変換には未対応です。'));
    const saveBtn = asset ? h('button', { onclick: () => this._edit(() => { st.setEntityPath(targets, 'components.Material', { asset: null, props: Object.assign(defaultMaterialProps(), clone(asset.data)) }, { name: 'マテリアルを埋め込みに変換' }); }, true) }, 'アセットから切り離す（コピーして埋め込み）')
      : h('button', { onclick: () => { const a = st.assets.addMaterial(e.name + ' Material', clone(e.components.Material.props)); this._edit(() => st.setEntityPath(targets, 'components.Material.asset', a.id, { name: 'マテリアルをアセット化' }), true); } }, 'マテリアルアセットとして保存して再利用');
    body.push(saveBtn);
    if (asset) body.push(h('div.small.dim', 'アセット「' + asset.name + '」を編集中: これを使うすべてのオブジェクトに反映されます。'));
    return this._wrap('Material', body, targets);
  }

  /* ---------------- Scripts ---------------- */
  _scriptsSection(e, ids, targets) {
    const st = this.studio, C = e.components.Scripts, body = [];
    C.items.forEach((it, i) => {
      const a = st.assets.get(it.script), card = h('div.script-item');
      const en = checkbox({ value: it.enabled !== false, onChange: v => this._edit(() => st.setEntityPath([e.id], 'components.Scripts.items.' + i + '.enabled', v, { name: 'スクリプトの有効/無効' })) });
      const sel = refInput({ value: it.script, options: () => st.assets.list('script').map(s => [s.id, s.name]), dropAssetTypes: ['script'], onChange: v => { this._edit(() => st.setEntityPath([e.id], 'components.Scripts.items.' + i + '.script', v, { name: 'スクリプト変更' }), true); } });
      card.append(h('div.si-head', en.el, sel.el, h('button.icon', { title: 'エディターで開く', onclick: () => a && st.emit('openScript', { id: a.id }) }, icon('pencil')), h('button.icon', { title: '外す', onclick: () => this._edit(() => st.setEntityPath([e.id], 'components.Scripts.items', C.items.filter((_, k) => k !== i), { name: 'スクリプトを外す' }), true) }, icon('x'))));
      if (!a) card.append(h('div.note.err', 'スクリプトアセットが見つかりません。'));
      else { const pc = h('div.si-props', h('div.small.dim', 'プロパティを解析中…')); card.append(pc); this._fillProps(pc, e, i, it, a); }
      body.push(card);
    });
    const menu = ev => showMenu([...st.assets.list('script').map(a => ({ label: a.name, run: () => this._edit(() => st.setEntityPath([e.id], 'components.Scripts.items', C.items.concat([{ script: a.id, enabled: true, props: {} }]), { name: 'スクリプトを追加' }), true) })), st.assets.list('script').length ? { separator: true } : null, { label: '新規スクリプトを作成', run: () => this._newScript(e) }].filter(Boolean), ev.currentTarget);
    body.push(h('button', { onclick: menu }, icon('plus'), ' スクリプトを割り当て'));
    return this._wrap('Scripts', body, targets);
  }
  _newScript(e) {
    const st = this.studio, a = st.assets.addScript((e.name || 'Script').replace(/\s+/g, '') + 'Script', SCRIPT_TEMPLATE), C = e.components.Scripts;
    st.setEntityPath([e.id], 'components.Scripts.items', C.items.concat([{ script: a.id, enabled: true, props: {} }]), { name: 'スクリプトを追加' }); st.emit('openScript', { id: a.id });
  }
  async _fillProps(container, e, i, it, a) {
    const st = this.studio; let probe = this._scriptProbe.get(a.id); if (!probe || probe.source !== a.text) { const r = await probeScript(a.name, a.text); probe = { source: a.text, props: r.props, error: r.error }; this._scriptProbe.set(a.id, probe); }
    container.innerHTML = '';
    if (probe.error) { container.append(h('div.note.err', 'スクリプトの評価でエラー: ' + probe.error)); return; }
    const keys = Object.keys(probe.props || {}); if (!keys.length) { container.append(h('div.small.dim', '公開プロパティはありません（props: { ... } を定義すると編集できます）')); return; }
    for (const k of keys) {
      const def = probe.props[k], path = 'components.Scripts.items.' + i + '.props.' + k, get = () => { const v = getPath(e, path); return v === undefined ? def : v; }, onC = v => this._edit(() => st.setEntityPath([e.id], path, v, { name: 'スクリプト値の変更', mergeKey: path }));
      let ctl;
      if (typeof def === 'number') ctl = numberInput({ value: get(), step: Math.abs(def) >= 10 ? 1 : 0.1, onChange: onC });
      else if (typeof def === 'boolean') ctl = checkbox({ value: get(), onChange: onC });
      else if (typeof def === 'string') ctl = /^#[0-9a-fA-F]{6}$/.test(def) ? colorInput({ value: get(), onChange: onC }) : textInput({ value: get(), onChange: onC });
      else if (Array.isArray(def) && def.length === 3 && def.every(x => typeof x === 'number')) ctl = vecInput({ value: get(), onChange: onC });
      else { const t = textInput({ value: JSON.stringify(get()), onChange: v => { try { onC(JSON.parse(v)); } catch (_) { st.log.warn('JSON として解釈できません: ' + k, 'inspector'); } } }); ctl = { el: t.el, set: v => t.set(JSON.stringify(v)) }; }
      this._bind(get, ctl); container.appendChild(row(k, ctl).el);
    }
  }
  _assetDrop({ assetId, entityId }) {
    const st = this.studio, a = st.assets.get(assetId), e = st.scene.entities[entityId]; if (!a || !e) return;
    if (a.type === 'material') { if (!e.components.Mesh) return st.log.warn('Mesh の無いオブジェクトにはマテリアルを適用できません。', 'inspector'); if (!e.components.Material) st.addComponent('Material', [e.id]); st.setEntityPath([e.id], 'components.Material.asset', a.id, { name: 'マテリアル割り当て' }); }
    else if (a.type === 'texture') { if (!e.components.Mesh) return; if (!e.components.Material) st.addComponent('Material', [e.id]); const M = e.components.Material; if (M.asset) st.setAssetPath(M.asset, 'data.map', a.id, { name: 'テクスチャ割り当て' }); else st.setEntityPath([e.id], 'components.Material.props.map', a.id, { name: 'テクスチャ割り当て' }); }
    else if (a.type === 'script') { if (!e.components.Scripts) st.addComponent('Scripts', [e.id]); st.setEntityPath([e.id], 'components.Scripts.items', e.components.Scripts.items.concat([{ script: a.id, enabled: true, props: {} }]), { name: 'スクリプトを追加' }); }
    else if (a.type === 'physmaterial') { if (!e.components.Collider) st.addComponent('Collider', [e.id]); st.setEntityPath([e.id], 'components.Collider.physMaterial', a.id, { name: '物理マテリアル割り当て' }); }
    else if (a.type === 'audio') { if (!e.components.Audio) st.addComponent('Audio', [e.id]); st.setEntityPath([e.id], 'components.Audio.asset', a.id, { name: '音声割り当て' }); }
  }

  _addMenu(anchor) {
    const st = this.studio, have = st.primary ? st.scene.entities[st.primary].components : {};
    const group = (label, types) => ({ label, items: types.map(t => ({ label: COMP_LABEL[t], disabled: !!have[t], run: () => st.addComponent(t) })) });
    showMenu([group('レンダリング', ['Mesh', 'Material', 'Light', 'Camera']), group('物理', ['RigidBody', 'Collider', 'Joint']), group('ロジック・メディア', ['Scripts', 'Audio', 'Particles', 'Scatter'])], anchor);
  }
}
