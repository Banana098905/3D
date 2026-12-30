/* 「作成」メニューの項目（メニューバー GameObject と Hierarchy の「＋」、右クリックで共用）。 */
import { PRIM_INFO } from '../core/primitives.js?v=2026-12-30-bootfix3';

/* 値は icons.js のアイコン名（絵文字ではない）。表示側は icon(CREATE_ICONS[k]) で SVG 化する。 */
export const CREATE_ICONS = { cube: 'cube', sphere: 'sphere', plane: 'plane', cylinder: 'cylinder', cone: 'cone', capsule: 'capsule', torus: 'torus', empty: 'empty', group: 'folder', directional: 'sun', point: 'bulb', spot: 'bulb', camera: 'camera', audio: 'audio', particles: 'sparkles', scatter: 'tree', terrain: 'mountain', 'ui-text': 'ui-text', 'ui-button': 'ui-button', 'ui-bar': 'ui-bar', 'fog-volume': 'weather-fog', 'ui-panel': 'ui-panel', glass: 'plane', mirror: 'plane', emitter: 'sparkles', beam: 'sparkles', clip: 'play', constraint: 'link', 'state-graph': 'git-branch', 'camera-rig': 'camera' };

export function createMenuItems(studio, parent = null) {
  const mk = (label, kind) => ({ label, run: () => studio.create(kind, { parent }) });
  return [
    mk('空のオブジェクト', 'empty'), mk('グループ', 'group'), { separator: true },
    { label: '3D オブジェクト', items: ['cube', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus'].map(k => mk(PRIM_INFO[k].label, k)) },
    { label: '水・ガラス・鏡', items: [mk('ガラス板', 'glass'), mk('鏡', 'mirror')] },
    { label: 'ライト', items: [mk('Directional Light（平行光）', 'directional'), mk('Point Light（点光源）', 'point'), mk('Spot Light（スポット）', 'spot')] },
    mk('カメラ', 'camera'), { separator: true },
    mk('オーディオソース', 'audio'), mk('パーティクル', 'particles'), mk('Scatter（木・岩などを大量配置）', 'scatter'), mk('地形（筆で盛る・削る）', 'terrain'), mk('局所霧', 'fog-volume'), { separator: true },
    { label: '画面UI', items: [mk('文字', 'ui-text'), mk('ボタン', 'ui-button'), mk('バー', 'ui-bar'), mk('パネル', 'ui-panel')] }, { separator: true },
    { label: '基盤（sceneに入れて試す）', items: [mk('発生器（エフェクト基盤）', 'emitter'), mk('ビーム（点と点）', 'beam'), mk('クリップ（アニメーション基盤）', 'clip'), mk('接続と制約', 'constraint'), mk('状態と出来事', 'state-graph'), mk('カメラ追従', 'camera-rig'), { label: '関節チェーン', run: () => studio.createJointChain() }, { label: '選択を合体（色を残す）', run: () => studio.unionSelection() }] }
  ];
}
