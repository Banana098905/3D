/* 「作成」メニューの項目（メニューバー GameObject と Hierarchy の「＋」、右クリックで共用）。 */
import { PRIM_INFO } from '../core/primitives.js';

export const CREATE_ICONS = { cube: '🧊', sphere: '⚪', plane: '▭', cylinder: '🛢', cone: '🔺', capsule: '💊', torus: '🍩', empty: '⬜', group: '📁', directional: '☀', point: '💡', camera: '🎥', audio: '🔊', particles: '✨', scatter: '🌲' };

export function createMenuItems(studio, parent = null) {
  const mk = (label, kind) => ({ label, run: () => studio.create(kind, { parent }) });
  return [
    mk('空のオブジェクト', 'empty'), mk('グループ', 'group'), { separator: true },
    { label: '3D オブジェクト', items: ['cube', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus'].map(k => mk(PRIM_INFO[k].label, k)) },
    { label: 'ライト', items: [mk('Directional Light（平行光）', 'directional'), mk('Point Light（点光源）', 'point'), { label: 'Spot Light（エンジン未対応）', disabled: true }] },
    mk('カメラ', 'camera'), { separator: true },
    mk('オーディオソース', 'audio'), mk('パーティクル', 'particles'), mk('Scatter（木・岩などを大量配置）', 'scatter')
  ];
}
