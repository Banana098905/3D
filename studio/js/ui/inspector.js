/*
 * Inspector: 選択中エンティティの編集。コンポーネントごとのスキーマ（行の定義）から画面を組み立てる。
 *   - 右パネルはテンプレートの棚ではなく、基盤を数値で調整して自由に作る場所。
 *     プリセット／種類グリッドは「初期値として使う（任意）」に折りたたみ、数値調整と
 *     右パネルの「基盤」タブへの入口を主役にする。既存データ形式は変えない。
 *   - 値の変更はすべて studio.setEntityPath() 経由（= Undo/Redo 可能）。スライダー/スクラブ中の連続変更は 1 つの履歴にまとまる。
 *   - エンジンが対応していない項目（metallic/roughness・Spot ライトなど）は編集欄を出さず、注記で明示する。
 */
import { h, showMenu, promptDialog, confirmDialog, toast } from './dom.js?v=2026-12-30-bootfix2';
import { BUILTIN_PRESETS, LIGHT_PRESETS, loadUserPresets, addUserPreset, removeUserPreset, presetFromProps, applyPresetProps } from '../core/material-presets.js?v=2026-12-30-bootfix2';
import { EFFECT_KINDS, effectKind, defaultEffectItem, normalizeEffects, STRENGTH_MAX } from '../core/effects.js?v=2026-12-30-bootfix2';
import { ANIMATION_KINDS, animationKind, defaultAnimationItem, normalizeAnimations, SPEED_MAX, AMOUNT_MAX } from '../core/animations.js?v=2026-12-30-bootfix2';
import { SCREEN_UI_KINDS, SCREEN_UI_ANCHORS, normalizeScreenUI, defaultScreenUI } from '../core/screen-ui.js?v=2026-12-30-bootfix2';
import { SOUND_KINDS, soundKind, normalizeAudio, defaultAudioComponent, playBuiltinPreview } from '../core/sounds.js?v=2026-12-30-bootfix2';
import { RULE_TRIGGERS, RULE_ACTIONS, normalizeRules, defaultRuleItem, describeRule } from '../core/rules.js?v=2026-12-30-bootfix2';
import { TERRAIN_BRUSH_MODES, TERRAIN_PRESETS, TERRAIN_RESOLUTIONS, normalizeTerrainComponent, generateTerrainHeights, resampleHeights } from '../core/terrain-patch.js?v=2026-12-30-bootfix2';
import { SetPathCommand, GroupCommand } from '../core/commands.js?v=2026-12-30-bootfix2';
import { numberInput, vecInput, checkbox, textInput, selectInput, colorInput, sliderInput, refInput, row, section } from './fields.js?v=2026-12-30-bootfix2';
import { getPath, clone } from '../core/util.js?v=2026-12-30-bootfix2';
import { COMPONENT_TYPES, PRIMITIVE_KINDS, worldMatrix, defaultMaterialProps } from '../core/document.js?v=2026-12-30-bootfix2';
import { PRIM_INFO } from '../core/primitives.js?v=2026-12-30-bootfix2';
import { mDecompose, quatToEuler } from '../core/mathx.js?v=2026-12-30-bootfix2';
import { probeScript } from '../runtime/script-host.js?v=2026-12-30-bootfix2';
import { SCRIPT_TEMPLATE } from '../editor/templates.js?v=2026-12-30-bootfix2';
import { icon } from './icons.js?v=2026-12-30-bootfix2';

const COMP_LABEL = { Mesh: 'Mesh', Material: 'Material', Light: 'Light', Camera: 'Camera', RigidBody: 'Rigid Body', Collider: 'Collider', Joint: 'Joint', Scripts: 'Scripts', Audio: '音（Audio Source）', Particles: 'Particle Emitter', Scatter: 'Scatter（大量配置）', Effect: 'エフェクト', Animation: 'アニメーション', ScreenUI: '画面UI', Rules: 'ゲームのルール', Terrain: '地形（筆で盛る・削る）', FogVolume: '局所霧', Emitter: '発生器（エフェクト基盤）', Beam: 'ビーム（点と点）', Clip: 'クリップ（アニメーション基盤）', Constraint: '接続と制約', StateGraph: '状態と出来事', CameraRig: 'カメラ基盤' };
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
    { key: 'kind', label: '種類', t: 'select', options: () => [['directional', 'Directional（平行光）'], ['point', 'Point（点光源）'], ['spot', 'Spot（スポット）']], rebuild: true },
    { key: 'color', label: '色', t: 'color' }, { key: 'intensity', label: '強さ', t: 'num', min: 0, step: 0.05 },
    { key: 'range', label: '届く距離', t: 'num', min: 0.1, step: 0.5, show: c => c.kind !== 'directional' },
    { key: 'angle', label: '角度（半角 °）', t: 'num', min: 1, max: 80, step: 1, show: c => c.kind === 'spot' },
    { key: 'penumbra', label: '縁のぼかし', t: 'num', min: 0, max: 1, step: 0.05, show: c => c.kind === 'spot' },
    { key: 'castShadow', label: '影', t: 'bool', rebuild: true, tip: '方向光は先頭の 1 灯、点光源は 2 灯、スポットは 2 灯まで' },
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
  Particles: [
    { key: 'rate', label: '毎秒の発生数', t: 'num', min: 0, step: 1 }, { key: 'life', label: '寿命 (秒)', t: 'num', min: 0.05, step: 0.1 }, { key: 'speed', label: '初速', t: 'num', step: 0.1 }, { key: 'spread', label: '拡散', t: 'num', min: 0, step: 0.05 },
    { key: 'size', label: 'サイズ', t: 'num', min: 0.005, step: 0.01 }, { key: 'color', label: '色', t: 'color' }, { key: 'glow', label: '加算発光', t: 'bool' }, { key: 'direction', label: '放出方向', t: 'vec3' }, { key: 'gravity', label: '重力', t: 'vec3' },
    { key: 'drag', label: '抵抗', t: 'num', min: 0, step: 0.05 }, { key: 'radius', label: '発生半径', t: 'num', min: 0, step: 0.05 }, { key: 'capacity', label: '最大粒子数', t: 'int', min: 16, max: 100000 },
    { key: 'sizeOverLife', label: '寿命によるサイズ', t: 'select', options: () => [['shrink', '縮む'], ['none', '一定'], ['grow', '拡大']] }, { key: 'playOnStart', label: '開始時に再生', t: 'bool' }
  ],
  FogVolume: [
    { key: 'shape', label: '形', t: 'select', options: () => [['sphere', '球'], ['box', '箱']], rebuild: true },
    { key: 'density', label: '濃さ', t: 'range', min: 0, max: 1, step: 0.01 },
    { key: 'color', label: '色', t: 'color' },
    { key: 'softness', label: '縁のぼやけ', t: 'range', min: 0, max: 1, step: 0.01 }
  ],
  Scatter: [
    { key: 'count', label: '個数', t: 'int', min: 0, max: 500000 }, { key: 'shape', label: '範囲の形', t: 'select', options: () => [['rect', '矩形'], ['circle', '円']] }, { key: 'size', label: '範囲 (幅, 奥行)', t: 'vec2', min: 0.1 },
    { key: 'seed', label: 'シード', t: 'int' }, { key: 'scaleMin', label: 'スケール最小', t: 'num', min: 0.01, step: 0.05 }, { key: 'scaleMax', label: 'スケール最大', t: 'num', min: 0.01, step: 0.05 },
    { key: 'randomYaw', label: 'ランダムな向き', t: 'bool' }, { key: 'tiltDeg', label: '傾き (°)', t: 'num', min: 0, max: 45, step: 1 }, { key: 'snapToTerrain', label: '地形に吸着', t: 'bool' },
    { key: 'yOffset', label: '高さオフセット', t: 'num', step: 0.05 }, { key: 'colorVariation', label: '明暗のばらつき', t: 'range', min: 0, max: 0.8, step: 0.01 }, { key: 'maxDistance', label: '描画距離 (0=無制限)', t: 'num', min: 0, step: 10 },
    { key: 'minSpacing', label: '最小間隔 (m)', t: 'num', min: 0, step: 0.1 }
  ],
  // 基盤 component の基本欄。細かい調整（曲線・色の変化・キーなど）は右パネル「基盤」タブ。
  Emitter: [
    { key: 'enabled', label: '有効', t: 'bool' }, { key: 'rate', label: '発生数 / 秒', t: 'num', min: 0, step: 1 },
    { key: 'life', label: '寿命 (秒)', t: 'num', min: 0.01, step: 0.1 }, { key: 'speed', label: '初速', t: 'num', step: 0.1 },
    { key: 'size', label: '大きさ', t: 'num', min: 0.001, step: 0.01 }, { key: 'glow', label: '発光（加算）', t: 'bool' }
  ],
  Beam: [
    { key: 'enabled', label: '有効', t: 'bool' }, { key: 'target', label: '終点の物', t: 'entity' },
    { key: 'width', label: '太さ', t: 'num', min: 0.001, step: 0.01 }, { key: 'opacity', label: '不透明度', t: 'range', min: 0, max: 1, step: 0.01 }
  ],
  Clip: [
    { key: 'enabled', label: '有効', t: 'bool' }, { key: 'duration', label: '長さ (秒)', t: 'num', min: 0.01, step: 0.1 },
    { key: 'speed', label: '再生速度', t: 'num', step: 0.05 }, { key: 'weight', label: '重み', t: 'range', min: 0, max: 1, step: 0.05 }
  ],
  Constraint: [
    { key: 'enabled', label: '有効', t: 'bool' }, { key: 'target', label: '対象', t: 'entity' },
    { key: 'distance', label: '距離', t: 'num', min: 0, step: 0.1 }, { key: 'stiffness', label: '硬さ', t: 'range', min: 0, max: 1, step: 0.05 }
  ],
  StateGraph: [{ key: 'enabled', label: '有効', t: 'bool' }],
  CameraRig: [
    { key: 'enabled', label: '有効', t: 'bool' }, { key: 'follow', label: '追う物', t: 'entity' },
    { key: 'distance', label: '距離', t: 'num', min: 0.1, step: 0.1 }, { key: 'fov', label: '視野角', t: 'num', min: 5, max: 150, step: 1 }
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
    root.appendChild(this._header(e)); root.appendChild(this._foundationEntry('種類の棚から選ぶのではなく、数値と曲線で調整して作ります。細かい作り込みは右パネルの「基盤」タブで。')); root.appendChild(this._transform(e, ids));
    for (const type of COMPONENT_TYPES) if (e.components[type]) root.appendChild(this._component(type, e, ids));
    if (!e.components.Effect) root.appendChild(this._effectSection(e, ids));
    if (!e.components.Animation) root.appendChild(this._animationSection(e, ids));
    if (!e.components.Audio) root.appendChild(this._soundSection(e, ids));
    if (!e.components.Rules) root.appendChild(this._rulesSection(e, ids));
    const add = h('button.add-comp', { onclick: ev => this._addMenu(ev.currentTarget) }, icon('plus'), ' コンポーネントを追加');
    root.append(h('div.add-wrap', add), h('div.note.small', '未対応（エンジン側に存在しない）: Spot ライト、metallic/roughness、スケルトンアニメーション（ボーン）、Joint の一般拘束。詳細は STUDIO_LIMITATIONS.md'));
    root.scrollTop = scroll;
  }
  _emptyState() {
    return h('div', this._foundationEntry('エフェクト・アニメーション・音・マテリアル・地形などを、種類に縛られず数値と曲線で自由に調整できます。'),
      h('div.empty', h('div.empty-ico', icon('puzzle')), h('div', 'オブジェクトを選択すると、ここに数値の調整欄が表示されます。'), h('div.small', 'Hierarchy で選ぶか、ビューポートをクリックしてください。')));
  }
  /** 右パネルの「基盤」タブへの入口。テンプレートを選ぶのではなく、基盤を調整して作る。 */
  _foundationEntry(desc) {
    return h('div.foundation-entry',
      h('div.foundation-entry-text', h('div.foundation-entry-title', '基盤で自由に作る'), h('div.small.dim', desc)),
      h('button.primary.foundation-entry-btn', { onclick: () => this.studio.emit('showPanel', 'foundation') }, icon('wrench'), ' 基盤を開く'));
  }
  /** プリセット／種類グリッドは主役にせず、初期値ボタンとして折りたたむ。 */
  _initialValues(label, ...children) {
    return h('details.initial-values', h('summary', '初期値として使う（任意）: ' + label), h('div.initial-values-body', children));
  }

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
    if (type === 'Effect') return this._effectSection(e, ids);
    if (type === 'Animation') return this._animationSection(e, ids);
    if (type === 'ScreenUI') return this._screenUISection(e, ids);
    if (type === 'Audio') return this._soundSection(e, ids);
    if (type === 'Rules') return this._rulesSection(e, ids);
    if (type === 'Terrain') return this._terrainSection(e, ids);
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
    if (type === 'Light') body.push(this._lightPresets(targets));
    if (type === 'Light' && C.kind === 'spot') body.push(h('div.note.small', '向き = このオブジェクトの前方（-Z）。回転で調整します。影は 2 灯まで。'));
    if (type === 'Light' && C.kind === 'point' && C.castShadow) body.push(h('div.note.small', '点光源の影は 6 面を描くため重めです。上限 2 灯を超えた分は影なしになり、Console に警告を出します。'));
    if (type === 'Light' && C.kind === 'directional') body.push(h('div.note.small', '向き = このオブジェクトの前方（-Z）。回転で調整します。'));
    if (type === 'Collider') body.push(h('div.note.small', 'コライダーのオフセットはエンジンが未対応です（形状の中心 = オブジェクトの原点）。'));
    if (type === 'RigidBody' && !e.components.Collider) body.push(h('div.note.small', 'Collider が無い場合はメッシュから自動でコライダーを作ります。'));
    if (type === 'Joint') body.push(h('div.note.small', 'Joint は両端に RigidBody/Collider が必要です。接続先が空ならワールドの固定点に取り付けます。アンカーはオブジェクトのローカル座標（スケール適用）。'));
    if (type === 'FogVolume') body.push(h('div.note.small', '大きさは Transform のスケールで決まります。谷や水面の上など、霧をためたい場所に置いてください。'));
    if (type === 'Scatter') body.push(h('button', { onclick: () => st.viewport && st.viewport.rebuildScatters() }, '地形に合わせて再配置'), h('div.note.small', 'Mesh（プリミティブ）を 1 つの InstancedMesh で描画します。コライダーは付きません。'));
    if (['Emitter', 'Beam', 'Clip', 'Constraint', 'StateGraph', 'CameraRig'].includes(type)) body.push(h('div.note.small', '細かい調整（曲線・色の変化・キー・状態など）は右パネルの「基盤」タブで。scene に置いたままプレビューと Play で試せます。'));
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

  /* ---------------- 色と素材のプリセット ---------------- */
  _presetChip(preset, onApply, onDelete) {
    const p = preset.props || {}, glow = p.emissive && p.emissive !== '#000000' ? p.emissive : p.color;
    const chip = h('span.preset-chip', { style: { background: 'linear-gradient(135deg, ' + (p.color || '#888888') + ' 55%, ' + (glow || '#888888') + ')', opacity: String(Math.max(0.35, p.opacity ?? 1)) } });
    const main = h('button.preset-main', { title: preset.name + ' を適用', onclick: onApply }, chip, h('span.preset-name', preset.name));
    const item = h('div.preset-item', main);
    if (onDelete) item.appendChild(h('button.preset-del', { title: '自作プリセット「' + preset.name + '」を削除', onclick: onDelete }, icon('x')));
    return item;
  }
  _applyMaterialPreset(preset, targets) {
    const st = this.studio, cmds = [], doneAssets = new Set();
    for (const id of targets) {
      const ent = st.scene.entities[id], M = ent && ent.components.Material; if (!M) continue;
      if (M.asset) {
        if (doneAssets.has(M.asset)) continue; doneAssets.add(M.asset);
        const a = st.assets.get(M.asset); if (!a) continue;
        cmds.push(new SetPathCommand({ kind: 'asset', id: a.id }, 'data', a.data, applyPresetProps(a.data, preset), { name: 'プリセット適用' }));
      } else {
        cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.Material.props', M.props, applyPresetProps(M.props, preset), { name: 'プリセット適用' }));
      }
    }
    if (!cmds.length) return;
    this._edit(() => st.execute(cmds.length === 1 ? cmds[0] : new GroupCommand(cmds, 'プリセット適用: ' + preset.name)), true);
    toast('初期値「' + preset.name + '」を入れました。以後は数値を自由に変えられます');
  }
  _materialPresets(e, targets, currentProps) {
    const grid = h('div.preset-grid');
    for (const preset of BUILTIN_PRESETS) grid.appendChild(this._presetChip(preset, () => this._applyMaterialPreset(preset, targets)));
    for (const preset of loadUserPresets()) {
      grid.appendChild(this._presetChip(preset, () => this._applyMaterialPreset(preset, targets), async () => {
        if (await confirmDialog('プリセットを削除', '自作プリセット「' + preset.name + '」を削除しますか？', { danger: true, okLabel: '削除' })) { removeUserPreset(preset.id); this._schedule(); }
      }));
    }
    const save = h('button', { onclick: async () => {
      const name = await promptDialog('初期値を保存', '今の色と質感の数値を、自分の初期値として保存します。名前:', e.name + ' の素材');
      if (!name || !name.trim()) return;
      addUserPreset(presetFromProps(name, currentProps));
      toast('初期値「' + name.trim() + '」を保存しました'); this._schedule();
    } }, icon('save'), ' 今の数値を初期値として保存');
    return this._initialValues('色と素材', grid, save,
      h('div.small.dim', '押すと数値が入るだけです（テクスチャはそのまま）。入れた後は上の数値を自由に変えてください。自分の初期値はこのブラウザにだけ保存されます。'));
  }
  _lightPresets(targets) {
    const st = this.studio, grid = h('div.preset-grid.light');
    for (const preset of LIGHT_PRESETS) {
      grid.appendChild(this._presetChip({ name: preset.name, props: { color: preset.color, emissive: preset.color, opacity: 1 } }, () => {
        const cmds = [];
        for (const id of targets) {
          const ent = st.scene.entities[id], L = ent && ent.components.Light; if (!L) continue;
          cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.Light.color', L.color, preset.color, { name: '光のプリセット' }));
          cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.Light.intensity', L.intensity, preset.intensity, { name: '光のプリセット' }));
        }
        if (cmds.length) this._edit(() => st.execute(new GroupCommand(cmds, '光のプリセット: ' + preset.name)), true);
      }));
    }
    return this._initialValues('光の色と強さ', grid, h('div.small.dim', '押すと色と強さの数値が入るだけです。入れた後は上の数値を自由に変えてください。'));
  }


  /* ---------------- エフェクト（泡・きらめき等） ---------------- */
  /** 選択中オブジェクト全体へ Effect コンポーネントの変更を 1 操作で適用する。fn(items) が新しい items を返す（null = 変更なし）。 */
  _editEffects(ids, fn, name, mergeKey) {
    const st = this.studio, cmds = [];
    for (const id of ids) {
      const ent = st.scene.entities[id]; if (!ent) continue;
      const old = ent.components.Effect ? normalizeEffects(ent.components.Effect) : undefined;
      const items = fn(old ? old.items.map(i => ({ ...i })) : []);
      if (!items) continue;
      const next = items.length ? { items } : undefined;
      cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.Effect', old, next, { name, mergeKey: mergeKey || null }));
    }
    if (!cmds.length) return false;
    this._edit(() => st.execute(cmds.length === 1 ? cmds[0] : new GroupCommand(cmds, name)), !mergeKey);
    return true;
  }
  _effectSection(e, ids) {
    const items = e.components.Effect ? normalizeEffects(e.components.Effect).items : [];
    const have = new Set(items.map(i => i.kind));
    const grid = h('div.effect-grid');
    for (const kind of EFFECT_KINDS) {
      const on = have.has(kind.id);
      const chip = h('button.effect-chip' + (on ? '.on' : ''), {
        title: on ? kind.name + ' を外す' : kind.name + ' を付ける', 'aria-pressed': String(on),
        onclick: () => {
          if (on) this._editEffects(ids, list => list.some(i => i.kind === kind.id) ? list.filter(i => i.kind !== kind.id) : null, 'エフェクトを外す: ' + kind.name);
          else this._editEffects(ids, list => list.some(i => i.kind === kind.id) ? null : list.concat([defaultEffectItem(kind.id)]), 'エフェクトを付ける: ' + kind.name);
        }
      }, h('span.effect-dot', { style: { background: kind.color } }), icon(kind.icon), h('span.effect-name', kind.name));
      grid.appendChild(chip);
    }
    const body = [this._foundationEntry('粒子・画像・ビーム・色の変化・曲線を、種類に縛られず調整できます。ここでは付いている分の強さと色を変えられます。')];
    if (!items.length) body.push(h('div.small.dim', 'まだ付いていません。基盤で作るか、下の初期値から始めて数値を変えてください。編集画面でも Play 中でも見えます。'));
    for (const item of items) {
      const kind = effectKind(item.kind);
      const en = checkbox({ value: item.enabled, onChange: v => this._editEffects(ids, list => list.map(i => i.kind === item.kind ? { ...i, enabled: v } : i), 'エフェクトの有効/無効') });
      const strength = sliderInput({ value: item.strength, min: 0, max: STRENGTH_MAX, step: 0.05, precision: 2, onChange: v => this._editEffects(ids, list => list.map(i => i.kind === item.kind ? { ...i, strength: v } : i), 'エフェクトの強さ: ' + kind.name, 'effect.strength.' + item.kind) });
      const color = colorInput({ value: item.color, onChange: v => this._editEffects(ids, list => list.map(i => i.kind === item.kind ? { ...i, color: v } : i), 'エフェクトの色: ' + kind.name, 'effect.color.' + item.kind) });
      const rm = h('button.icon', { title: kind.name + ' を外す', onclick: () => this._editEffects(ids, list => list.filter(i => i.kind !== item.kind), 'エフェクトを外す: ' + kind.name) }, icon('x'));
      body.push(h('div.effect-item',
        h('div.effect-item-head', h('label.chk', { title: '有効' }, en.el), icon(kind.icon), h('span.effect-item-name', kind.name), rm),
        row('強さ', strength).el,
        row('色', color).el));
    }
    if (items.length) body.push(h('div.small.dim', '強さ 0 で発生しなくなります。複数選択中は全オブジェクトに反映されます。'));
    body.push(this._initialValues('エフェクトの出発点', grid, h('div.small.dim', '押すと初期値で付くだけです。付いた後は強さ・色を変え、細かい形は基盤で作ってください。')));
    const targets = ids.filter(id => this.studio.scene.entities[id] && this.studio.scene.entities[id].components.Effect);
    return targets.length ? this._wrap('Effect', body, targets) : section(COMP_LABEL.Effect, body, { key: 'Effect' });
  }


  /* ---------------- アニメーション（浮く・回る・揺れる等） ---------------- */
  /** 選択中オブジェクト全体へ Animation コンポーネントの変更を 1 操作で適用する。fn(items) が新しい items を返す（null = 変更なし）。 */
  _editAnimations(ids, fn, name, mergeKey) {
    const st = this.studio, cmds = [];
    for (const id of ids) {
      const ent = st.scene.entities[id]; if (!ent) continue;
      const old = ent.components.Animation ? normalizeAnimations(ent.components.Animation) : undefined;
      const items = fn(old ? old.items.map(i => ({ ...i })) : []);
      if (!items) continue;
      const next = items.length ? { items } : undefined;
      if (JSON.stringify(old) === JSON.stringify(next)) continue;
      cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.Animation', old, next, { name, mergeKey: mergeKey || null }));
    }
    if (!cmds.length) return false;
    this._edit(() => st.execute(cmds.length === 1 ? cmds[0] : new GroupCommand(cmds, name)), !mergeKey);
    return true;
  }
  _animationSection(e, ids) {
    const items = e.components.Animation ? normalizeAnimations(e.components.Animation).items : [];
    const have = new Set(items.map(i => i.kind));
    const grid = h('div.anim-grid');
    for (const kind of ANIMATION_KINDS) {
      const on = have.has(kind.id);
      const chip = h('button.anim-chip' + (on ? '.on' : ''), {
        title: on ? kind.name + ' を外す' : kind.name + ' を付ける', 'aria-pressed': String(on),
        onclick: () => {
          if (on) this._editAnimations(ids, list => list.some(i => i.kind === kind.id) ? list.filter(i => i.kind !== kind.id) : null, 'アニメーションを外す: ' + kind.name);
          else this._editAnimations(ids, list => list.some(i => i.kind === kind.id) ? null : list.concat([defaultAnimationItem(kind.id)]), 'アニメーションを付ける: ' + kind.name);
        }
      }, icon(kind.icon), h('span.anim-name', kind.name));
      grid.appendChild(chip);
    }
    const body = [this._foundationEntry('クリップ制で、関節・部位・キー・緩急をライブで見ながら作れます。ここでは付いている分の速さと大きさを変えられます。')];
    if (!items.length) body.push(h('div.small.dim', 'まだ付いていません。基盤でクリップを作るか、下の初期値から始めて数値を変えてください。元の位置・回転・大きさから相対的に動きます。'));
    for (const item of items) {
      const kind = animationKind(item.kind);
      const en = checkbox({ value: item.enabled, onChange: v => this._editAnimations(ids, list => list.map(i => i.kind === item.kind ? { ...i, enabled: v } : i), 'アニメーションの有効/無効') });
      const speed = sliderInput({ value: item.speed, min: 0, max: SPEED_MAX, step: 0.05, precision: 2, onChange: v => this._editAnimations(ids, list => list.map(i => i.kind === item.kind ? { ...i, speed: v } : i), 'アニメーションの速さ: ' + kind.name, 'animation.speed.' + item.kind) });
      const amount = sliderInput({ value: item.amount, min: 0, max: AMOUNT_MAX, step: 0.05, precision: 2, onChange: v => this._editAnimations(ids, list => list.map(i => i.kind === item.kind ? { ...i, amount: v } : i), 'アニメーションの大きさ: ' + kind.name, 'animation.amount.' + item.kind) });
      const rm = h('button.icon', { title: kind.name + ' を外す', onclick: () => this._editAnimations(ids, list => list.filter(i => i.kind !== item.kind), 'アニメーションを外す: ' + kind.name) }, icon('x'));
      body.push(h('div.anim-item',
        h('div.anim-item-head', h('label.chk', { title: '有効' }, en.el), icon(kind.icon), h('span.anim-item-name', kind.name), rm),
        row('速さ', speed).el,
        row('大きさ（振れ幅）', amount).el));
    }
    if (items.length) body.push(h('div.small.dim', '速さ・大きさ 0 で止まります。複数選択中は全オブジェクトに反映されます。外すと元の姿勢に戻ります。'));
    body.push(this._initialValues('アニメーションの出発点', grid, h('div.small.dim', '押すと初期値で付くだけです。付いた後は速さ・大きさを変え、動きそのものは基盤のクリップで作ってください。')));
    const targets = ids.filter(id => this.studio.scene.entities[id] && this.studio.scene.entities[id].components.Animation);
    return targets.length ? this._wrap('Animation', body, targets) : section(COMP_LABEL.Animation, body, { key: 'Animation' });
  }


  /* ---------------- 画面UI（文字・ボタン・バー・パネル） ---------------- */
  _screenUISection(e, ids) {
    const st = this.studio, targets = ids.filter(id => st.scene.entities[id] && st.scene.entities[id].components.ScreenUI);
    const C = normalizeScreenUI(e.components.ScreenUI) || defaultScreenUI('text');
    const edit = (key, v, rebuild) => this._edit(() => st.setEntityPath(targets, 'components.ScreenUI.' + key, v, { name: '画面UIの変更', mergeKey: 'screenui.' + key }), rebuild);
    const bind = (key, ctl) => { this._bind(() => { const c = normalizeScreenUI(e.components.ScreenUI); return c ? c[key] : C[key]; }, ctl); return ctl; };
    const body = [];
    body.push(row('種類', bind('kind', selectInput({ value: C.kind, options: SCREEN_UI_KINDS.map(k => [k.id, k.name]), onChange: v => {
      // 種類を変えたら、その種類の既定の見た目に寄せる（文字と位置は残す）
      const next = Object.assign(defaultScreenUI(v), { text: C.text || defaultScreenUI(v).text, anchor: C.anchor, x: C.x, y: C.y, enabled: C.enabled });
      this._edit(() => st.setEntityPath(targets, 'components.ScreenUI', next, { name: '画面UIの種類を変更' }), true);
    } }))).el);
    if (C.kind !== 'bar') body.push(row(C.kind === 'panel' ? '文字（任意）' : '文字', bind('text', textInput({ value: C.text, multiline: C.kind === 'text' || C.kind === 'panel', onChange: v => edit('text', v) }))).el);
    else body.push(row('ラベル（任意）', bind('text', textInput({ value: C.text, onChange: v => edit('text', v) }))).el);
    body.push(row('基準の位置', bind('anchor', selectInput({ value: C.anchor, options: SCREEN_UI_ANCHORS, onChange: v => edit('anchor', v) }))).el);
    body.push(row('横のずらし (px)', bind('x', numberInput({ value: C.x, step: 1, precision: 0, int: true, onChange: v => edit('x', v) }))).el);
    body.push(row('縦のずらし (px)', bind('y', numberInput({ value: C.y, step: 1, precision: 0, int: true, onChange: v => edit('y', v) }))).el);
    body.push(row('幅 (px、0=自動)', bind('width', numberInput({ value: C.width, min: 0, step: 1, precision: 0, int: true, onChange: v => edit('width', v) }))).el);
    body.push(row('高さ (px、0=自動)', bind('height', numberInput({ value: C.height, min: 0, step: 1, precision: 0, int: true, onChange: v => edit('height', v) }))).el);
    if (C.kind !== 'bar') body.push(row('文字の大きさ', bind('fontSize', sliderInput({ value: C.fontSize, min: 8, max: 96, step: 1, precision: 0, onChange: v => edit('fontSize', v) }))).el);
    body.push(row(C.kind === 'bar' ? 'バーの色' : '文字の色', bind('color', colorInput({ value: C.color, onChange: v => edit('color', v) }))).el);
    if (C.kind !== 'text') body.push(row('背景の色', bind('background', colorInput({ value: C.background, onChange: v => edit('background', v) }))).el);
    if (C.kind === 'bar') body.push(row('割合', bind('value', sliderInput({ value: C.value, min: 0, max: 1, step: 0.01, precision: 2, onChange: v => edit('value', v) }))).el);
    body.push(row('不透明度', bind('opacity', sliderInput({ value: C.opacity, min: 0, max: 1, step: 0.01, precision: 2, onChange: v => edit('opacity', v) }))).el);
    body.push(row('表示する', bind('enabled', checkbox({ value: C.enabled, onChange: v => edit('enabled', v) }))).el);
    body.push(h('div.small.dim', '編集画面ではドラッグで動かせます。Play と単体 HTML でも表示され、ボタンは押せます（スクリプトの onUIButton が呼ばれます）。'));
    return this._wrap('ScreenUI', body, targets);
  }


  /* ---------------- 音（内蔵の音・音声ファイル） ---------------- */
  /** 選択中オブジェクト全体へ Audio コンポーネントの変更を 1 操作で適用する。fn(old) が新しいコンポーネント（undefined = 外す、null = 変更なし）を返す。 */
  _editSound(ids, fn, name, mergeKey) {
    const st = this.studio, cmds = [];
    for (const id of ids) {
      const ent = st.scene.entities[id]; if (!ent) continue;
      const old = ent.components.Audio ? normalizeAudio(ent.components.Audio) : undefined;
      const next = fn(old ? { ...old } : undefined);
      if (next === null) continue;
      if (JSON.stringify(old) === JSON.stringify(next)) continue;
      cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.Audio', old, next, { name, mergeKey: mergeKey || null }));
    }
    if (!cmds.length) return false;
    this._edit(() => st.execute(cmds.length === 1 ? cmds[0] : new GroupCommand(cmds, name)), !mergeKey);
    return true;
  }
  _soundSection(e, ids) {
    const st = this.studio;
    const C = e.components.Audio ? normalizeAudio(e.components.Audio) : null;
    const grid = h('div.sound-grid');
    for (const kind of SOUND_KINDS) {
      const on = !!C && !C.asset && C.builtin === kind.id;
      const chip = h('button.sound-chip' + (on ? '.on' : ''), {
        title: on ? kind.name + ' を外す' : kind.name + ' を付ける（試聴も鳴ります）', 'aria-pressed': String(on),
        onclick: () => {
          if (on) this._editSound(ids, old => {
            if (!old || old.asset || old.builtin !== kind.id) return null;
            const next = { ...old, builtin: null };
            return next.asset ? next : undefined;
          }, '音を外す: ' + kind.name);
          else {
            playBuiltinPreview(kind.id, C ? Math.min(1, C.volume) : 1);
            this._editSound(ids, old => ({ ...(old || defaultAudioComponent()), asset: null, builtin: kind.id }), '音を付ける: ' + kind.name);
          }
        }
      }, h('span.sound-dot', { style: { background: kind.color } }), icon(kind.icon), h('span.sound-name', kind.name));
      grid.appendChild(chip);
    }
    const body = [this._foundationEntry('音は外から追加する形です。切り取り・フェード・音量曲線・3D定位は基盤で調整できます。')];
    if (!C) body.push(h('div.small.dim', 'まだ音が付いていません。音声ファイルを追加するか、下の初期値から始めてください。'));
    const targets = ids.filter(id => st.scene.entities[id] && st.scene.entities[id].components.Audio);
    if (C) {
      const edit = (key, v, rebuild) => this._editSound(targets, old => old ? { ...old, [key]: v } : null, '音の変更', rebuild ? null : 'audio.' + key);
      const bind = (key, ctl) => { this._bind(() => { const c = e.components.Audio ? normalizeAudio(e.components.Audio) : C; return c[key]; }, ctl); return ctl; };
      if (C.builtin && soundKind(C.builtin)) {
        const kind = soundKind(C.builtin);
        body.push(h('div.sound-item',
          h('div.sound-item-head', icon(kind.icon), h('span.sound-item-name', C.asset ? kind.name + '（音声ファイルが優先されます）' : kind.name),
            h('button', { title: '試聴する', onclick: () => playBuiltinPreview(kind.id, Math.min(1, C.volume)) }, icon('play'), ' 試聴'))));
      }
      body.push(row('音声ファイル（外から追加）', bind('asset', refInput({ value: C.asset, options: () => st.assets.list('audio').map(a => [a.id, a.name]), dropAssetTypes: ['audio'], noneLabel: '(なし — 初期値の音を使う)', onChange: v => edit('asset', v, true) }))).el);
      body.push(row('音量', bind('volume', sliderInput({ value: Math.min(1, C.volume), min: 0, max: 1, step: 0.01, precision: 2, onChange: v => edit('volume', v) }))).el);
      body.push(row('繰り返す（ループ）', bind('loop', checkbox({ value: C.loop, onChange: v => edit('loop', v, true) }))).el);
      if (C.loop) body.push(row('繰り返しの間隔 (秒、0=途切れなく)', bind('repeatInterval', numberInput({ value: C.repeatInterval, min: 0, max: 60, step: 0.5, precision: 1, onChange: v => edit('repeatInterval', v) }))).el);
      body.push(row('高さ（ピッチ）', bind('pitch', sliderInput({ value: C.pitch, min: 0.5, max: 2, step: 0.05, precision: 2, onChange: v => edit('pitch', v) }))).el);
      body.push(row('開始時に再生', bind('playOnStart', checkbox({ value: C.playOnStart, onChange: v => edit('playOnStart', v) }))).el);
      body.push(row('3D 定位', bind('spatial', checkbox({ value: C.spatial, onChange: v => edit('spatial', v) }))).el);
      if (!C.asset && !C.builtin) body.push(h('div.note.small', '音が選ばれていません。音声ファイルを追加するか、下の初期値から選んでください。'));
      if (C.loop && C.repeatInterval > 0) body.push(h('div.small.dim', C.repeatInterval + ' 秒ごとに鳴り直します。'));
      else if (C.loop) body.push(h('div.small.dim', '途切れなく繰り返します（水の音などが向いています）。'));
    }
    body.push(this._initialValues('音の出発点', grid, h('div.small.dim', '音源ファイルなしで使える初期値の音です。選ぶと試聴が鳴ります。本命は外から追加した音声ファイルを調整する形です。')));
    return targets.length ? this._wrap('Audio', body, targets) : section(COMP_LABEL.Audio, body, { key: 'Audio' });
  }

  /* ---------------- ゲームのルール（きっかけ → 結果） ---------------- */
  /** 選択中オブジェクト全体へ Rules コンポーネントの変更を 1 操作で適用する。fn(items, ent) が新しい items を返す（null = 変更なし）。 */
  _editRules(ids, fn, name, mergeKey) {
    const st = this.studio, cmds = [];
    for (const id of ids) {
      const ent = st.scene.entities[id]; if (!ent) continue;
      const old = ent.components.Rules ? normalizeRules(ent.components.Rules) : undefined;
      const items = fn(old ? old.items.map(i => ({ ...i })) : [], ent);
      if (!items) continue;
      const next = items.length ? { items } : undefined;
      if (JSON.stringify(old) === JSON.stringify(next)) continue;
      cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.Rules', old, next, { name, mergeKey: mergeKey || null }));
    }
    if (!cmds.length) return false;
    this._edit(() => st.execute(cmds.length === 1 ? cmds[0] : new GroupCommand(cmds, name)), !mergeKey);
    return true;
  }
  _rulesSection(e, ids) {
    const st = this.studio;
    const items = e.components.Rules ? normalizeRules(e.components.Rules).items : [];
    const body = [h('div.preset-head', 'ゲームのルール')];
    if (!items.length) body.push(h('div.small.dim', 'コードなしで「触れたら点が増える」「ボタンを押したら扉が開く」のような決まりを作れます。Play と単体 HTML で動きます。'));
    const entityOptions = () => [['', 'この物（自分）']].concat(Object.values(st.scene.entities).filter(x => x.id !== e.id).map(x => [x.id, x.name]));
    items.forEach((item, idx) => {
      const edit = (key, v, merge) => this._editRules(ids, list => list.map((r, k) => k === idx ? { ...r, [key]: v } : r), 'ルールの変更', merge ? 'rule.' + idx + '.' + key : null);
      const targetName = item.target && st.scene.entities[item.target] ? st.scene.entities[item.target].name : null;
      const en = checkbox({ value: item.enabled, onChange: v => edit('enabled', v) });
      const rm = h('button.icon', { title: 'このルールを外す', onclick: () => this._editRules(ids, list => list.filter((_, k) => k !== idx), 'ルールを外す') }, icon('x'));
      const card = [h('div.rule-item-head', h('label.chk', { title: '有効' }, en.el), icon('rule'), h('span.rule-item-name', describeRule(item, targetName)), rm)];
      card.push(row('きっかけ', selectInput({ value: item.trigger, options: RULE_TRIGGERS.map(t => [t.id, t.name]), onChange: v => edit('trigger', v) })).el);
      if (item.trigger === 'timer') card.push(row('待ち時間 (秒)', numberInput({ value: item.seconds, min: 0.05, max: 3600, step: 0.5, precision: 1, onChange: v => edit('seconds', v, true) })).el);
      if (item.trigger === 'touch') card.push(row('触れたとみなす近さ (m)', numberInput({ value: item.distance, min: 0.05, max: 100, step: 0.1, precision: 2, onChange: v => edit('distance', v, true) })).el);
      if (item.trigger === 'button') card.push(h('div.small.dim', e.components.ScreenUI && e.components.ScreenUI.kind === 'button' ? 'このボタンが押されたときに起きます。' : '画面UIのボタンが押されたときに起きます（この物がボタンならそのボタンだけ）。'));
      card.push(row('結果', selectInput({ value: item.action, options: RULE_ACTIONS.map(a => [a.id, a.name]), onChange: v => edit('action', v) })).el);
      if (['hide', 'show', 'open', 'text', 'bar'].includes(item.action)) {
        card.push(row('対象', selectInput({ value: item.target || '', options: entityOptions(), onChange: v => edit('target', v || null) })).el);
      }
      if (item.action === 'score') card.push(row('点の増減', numberInput({ value: item.value, step: 1, precision: 0, onChange: v => edit('value', v, true) })).el,
        h('div.small.dim', '画面UIの文字に {score} と書くと、そこに今の点が出ます。'));
      if (item.action === 'open') card.push(row('開く角度 (度)', numberInput({ value: item.value, min: -360, max: 360, step: 5, precision: 0, onChange: v => edit('value', v, true) })).el);
      if (item.action === 'bar') card.push(row('割合の増減', numberInput({ value: item.value, min: -1, max: 1, step: 0.05, precision: 2, onChange: v => edit('value', v, true) })).el);
      if (item.action === 'text') card.push(row('新しい文字', textInput({ value: item.text, placeholder: '例: クリア！ 点は {score}', onChange: v => edit('text', v, true) })).el,
        h('div.small.dim', '対象は画面UI（文字・ボタン・パネル）。{score} は今の点に置き換わります。'));
      if (item.action === 'sound') card.push(row('音', selectInput({ value: item.sound, options: SOUND_KINDS.map(k => [k.id, k.name]), onChange: v => edit('sound', v) })).el);
      card.push(row('何度でも起きる', checkbox({ value: item.repeat, onChange: v => edit('repeat', v) })).el);
      body.push(h('div.rule-item', ...card));
    });
    body.push(h('button.add-comp', { onclick: () => this._editRules(ids, list => list.concat([defaultRuleItem()]), 'ルールを追加') }, icon('plus'), ' ルールを追加'));
    if (items.length) body.push(h('div.small.dim', '複数選択中は全オブジェクトに同じ変更が反映されます。'));
    const targets = ids.filter(id => st.scene.entities[id] && st.scene.entities[id].components.Rules);
    return targets.length ? this._wrap('Rules', body, targets) : section(COMP_LABEL.Rules, body, { key: 'Rules' });
  }

  /* ---------------- 置ける地形（筆で盛る・削る・平らにする・なめらかに） ---------------- */
  /** 選択中の地形全体へ変更を 1 操作で適用する。fn(comp) が新しいコンポーネントを返す（null = 変更なし）。 */
  _editTerrain(ids, fn, name, mergeKey) {
    const st = this.studio, cmds = [];
    for (const id of ids) {
      const ent = st.scene.entities[id]; if (!ent || !ent.components.Terrain) continue;
      const old = normalizeTerrainComponent(ent.components.Terrain);
      const next = fn({ ...old, heights: old.heights.slice(), brush: { ...old.brush } });
      if (!next || JSON.stringify(old) === JSON.stringify(next)) continue;
      cmds.push(new SetPathCommand({ kind: 'entity', id }, 'components.Terrain', old, next, { name, mergeKey: mergeKey || null }));
    }
    if (!cmds.length) return false;
    this._edit(() => st.execute(cmds.length === 1 ? cmds[0] : new GroupCommand(cmds, name)), !mergeKey);
    return true;
  }
  _terrainSection(e, ids) {
    const st = this.studio, targets = ids.filter(id => st.scene.entities[id] && st.scene.entities[id].components.Terrain);
    const C = normalizeTerrainComponent(e.components.Terrain);
    const editBrush = (key, v, merge) => this._editTerrain(targets, c => ({ ...c, brush: { ...c.brush, [key]: v } }), '地形の筆の変更', merge ? 'terrain.brush.' + key : null);
    const body = [this._foundationEntry('高さの彫刻・材質の塗り分け・水面を、数値と曲線で調整できます。ここでは筆の太さと強さを変えられます。')];
    const grid = h('div.terrain-grid');
    for (const mode of TERRAIN_BRUSH_MODES) {
      const on = C.brush.mode === mode.id;
      grid.appendChild(h('button.terrain-chip' + (on ? '.on' : ''), {
        title: mode.name, 'aria-pressed': String(on),
        onclick: () => { editBrush('mode', mode.id); st.setTool('terrain'); }
      }, icon(mode.icon), h('span.terrain-name', mode.name)));
    }
    body.push(grid);
    body.push(h('button.add-comp', { onclick: () => st.setTool('terrain') }, icon('brush'), ' 筆で彫る（B）'));
    body.push(h('div.small.dim', '筆の種類を選ぶと筆ツールになります。地形の上を左ドラッグで彫れます。Shift を押しながらだと盛る／削るが反転します。1 回のドラッグごとに Undo できます。'));
    body.push(row('筆の太さ (m)', sliderInput({ value: C.brush.radius, min: 0.5, max: Math.max(1, C.size / 2), step: 0.25, precision: 2, onChange: v => editBrush('radius', v, true) })).el);
    body.push(row('筆の強さ', sliderInput({ value: C.brush.strength, min: 0.05, max: 1.5, step: 0.05, precision: 2, onChange: v => editBrush('strength', v, true) })).el);
    if (C.brush.mode === 'flatten') body.push(row('平らにする高さ (m)', numberInput({ value: C.brush.targetHeight, min: -6, max: 12, step: 0.25, precision: 2, onChange: v => editBrush('targetHeight', v, true) })).el);
    body.push(row('地形の大きさ (m)', sliderInput({ value: C.size, min: 8, max: 60, step: 1, precision: 0, onChange: v => this._editTerrain(targets, c => ({ ...c, size: v }), '地形の大きさ', 'terrain.size') })).el);
    body.push(row('細かさ（格子）', selectInput({ value: C.resolution, options: TERRAIN_RESOLUTIONS.map(r => [r, r + ' x ' + r]), onChange: v => this._editTerrain(targets, c => ({ ...c, resolution: +v, heights: resampleHeights(c.heights, c.resolution, +v) }), '地形の細かさ') })).el);
    const presets = h('div.terrain-presets');
    for (const preset of TERRAIN_PRESETS) {
      presets.appendChild(h('button', {
        title: '形を「' + preset.name + '」にする（Undo できます）',
        onclick: async () => {
          if (await confirmDialog('地形の形を変える', '今の形を「' + preset.name + '」に置き換えます。（Undo できます）', { okLabel: '置き換える' }))
            this._editTerrain(targets, c => ({ ...c, heights: generateTerrainHeights(preset.id, c.resolution) }), '地形の形: ' + preset.name);
        }
      }, preset.name));
    }
    body.push(this._initialValues('地形の形の出発点', presets, h('div.small.dim', '押すと今の形を置き換えます（Undo できます）。置き換えた後は筆と数値で自由に彫ってください。')));
    body.push(h('div.small.dim', '高さと傾斜で色が付きます（低い所は砂・土、平らな所は草、急な所は岩、高い所は雪）。色味は Material の色で調整できます。Play と単体 HTML でも表示され、当たり判定も付きます（回転・縦横で違う拡大では当たり判定がずれます）。シーン全体の大きな地形は Terrain メニューから別に作れます。'));
    return this._wrap('Terrain', body, targets);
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
    // 段階3: 水・ガラス・鏡（数値はスライダー＋直接入力。sliderInput は数値欄付き）
    add('表面の種類', selectInput({ value: P.surfaceType || 'none', options: [['none', '通常'], ['glass', 'ガラス'], ['mirror', '鏡']], onChange: v => set('surfaceType', v) }), 'surfaceType', 'ガラス=屈折・色・すり・水滴、鏡=平面反射。水面は Environment の Water で設定します');
    if ((P.surfaceType || 'none') === 'glass') {
      const G = P.glass || {};
      add('ガラス屈折率', numberInput({ value: G.ior ?? 1.5, min: 1, max: 2, step: 0.01, precision: 2, onChange: v => set('glass.ior', v) }), 'glass.ior');
      add('ガラス厚み (m)', numberInput({ value: G.thickness ?? 0.08, min: 0, max: 2, step: 0.01, precision: 2, onChange: v => set('glass.thickness', v) }), 'glass.thickness');
      add('ガラス色', colorInput({ value: G.tintColor || '#cfeef5', onChange: v => set('glass.tintColor', v) }), 'glass.tintColor');
      add('ガラス色の濃さ', sliderInput({ value: G.tintStrength ?? 0.35, min: 0, max: 1, step: 0.01, onChange: v => set('glass.tintStrength', v) }), 'glass.tintStrength');
      add('すりガラス', sliderInput({ value: G.frost ?? 0, min: 0, max: 1, step: 0.01, onChange: v => set('glass.frost', v) }), 'glass.frost', '代替: 9タップぼかし');
      add('水滴', sliderInput({ value: G.droplet ?? 0, min: 0, max: 1, step: 0.01, onChange: v => set('glass.droplet', v) }), 'glass.droplet', '代替: 手続き法線パターン');
      add('ガラス反射', sliderInput({ value: G.reflectionStrength ?? 0.55, min: 0, max: 1, step: 0.01, onChange: v => set('glass.reflectionStrength', v) }), 'glass.reflectionStrength');
      add('ガラス屈折', sliderInput({ value: G.refractionStrength ?? 0.8, min: 0, max: 1, step: 0.01, onChange: v => set('glass.refractionStrength', v) }), 'glass.refractionStrength', '画面内だけ屈折します（PARTIAL）');
    }
    if ((P.surfaceType || 'none') === 'mirror') {
      const M = P.mirror || {};
      add('鏡の反射解像度', selectInput({ value: String(M.resolution ?? 1024), options: [['256','256'],['512','512'],['1024','1024'],['2048','2048']], onChange: v => set('mirror.resolution', +v) }), 'mirror.resolution');
      add('鏡の反射の強さ', sliderInput({ value: M.strength ?? 1, min: 0, max: 1, step: 0.01, onChange: v => set('mirror.strength', v) }), 'mirror.strength');
      add('鏡の色味', colorInput({ value: M.tintColor || '#ffffff', onChange: v => set('mirror.tintColor', v) }), 'mirror.tintColor');
    }
    body.push(this._materialPresets(e, targets, P));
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
    showMenu([group('レンダリング', ['Mesh', 'Material', 'Light', 'Camera', 'Terrain', 'FogVolume']), group('物理', ['RigidBody', 'Collider', 'Joint']), group('ロジック・メディア', ['Scripts', 'Audio', 'Particles', 'Scatter', 'Effect', 'Animation', 'ScreenUI', 'Rules']), group('基盤（sceneで試せる）', ['Emitter', 'Beam', 'Clip', 'Constraint', 'StateGraph', 'CameraRig'])], anchor);
  }
}
