/*
 * 光の見本シーン（段階0）。同じ光で水面・金属・ガラス・白壁・木・石・柱を並べて比べる。
 * 普通のシーンなので自由に編集・削除できる。素材は既存の値の範囲だけを使う。
 */
import { createScene, createEntity, addEntity, defaultComponent, defaultMaterialProps } from './document.js?v=2026-12-30-bootfix2';

export const LIGHT_SAMPLE_CAMERA = { target: [0, 2.2, -1.5], distance: 20, yaw: 0.42, pitch: 0.2 };
/** 撮り比べ用の条件（Environment の「太陽」で同じ値を入れれば再現できる）。 */
export const LIGHT_SAMPLE_PRESETS = {
  morning: { azimuthDeg: 75, elevationDeg: 18, exposure: 1.25 },
  noon: { azimuthDeg: -150, elevationDeg: 62, exposure: 1.15 },
  evening: { azimuthDeg: -55, elevationDeg: 9, exposure: 1.25 },
  night: { azimuthDeg: -40, elevationDeg: -10, exposure: 1.6 },
  bloom: { azimuthDeg: -27, elevationDeg: 7, exposure: 1.2, glow: 1.8, bloom: { intensity: 1.8, threshold: 0.8, iterations: 6 } },
};

export function createLightSampleScene(name = '光の見本') {
  const s = createScene(name, 'empty');
  const mat = o => Object.assign(defaultComponent('Material'), { props: Object.assign(defaultMaterialProps(), o) });
  const add = (n, primitive, position, scale, material, extra = {}) => addEntity(s, createEntity({ name: n, position, scale, rotation: extra.rotation, components: { Mesh: Object.assign(defaultComponent('Mesh'), { primitive, ...(extra.mesh || {}) }), Material: mat(material) } }));
  const light = (n, position, rotation, o) => addEntity(s, createEntity({ name: n, position, rotation, components: { Light: Object.assign(defaultComponent('Light'), o) } }));

  const stone = { color: '#9a9a94', specular: 0.05 }, white = { color: '#e9ecec', specular: 0.25, shininess: 48 }, wood = { color: '#9a6a43', specular: 0.08 };
  add('床（白い装甲）', 'cube', [0, -0.25, 1], [18, 0.5, 11], { color: '#cfd6d4', specular: 0.2 });
  add('白い壁', 'cube', [-7.5, 2.5, -3], [0.4, 5, 7], white);
  add('奥の低い壁', 'cube', [3.5, 1, -4.2], [8, 2, 0.4], white);
  for (let i = 0; i < 4; i++) add('柱 ' + (i + 1), 'cylinder', [-5.5 + i * 2.4, 2.2, -3.6], [0.55, 4.4, 0.55], white);
  add('梁', 'cube', [-1.9, 4.55, -3.6], [8, 0.3, 0.8], white);
  add('鉄の球', 'sphere', [-3.6, 0.9, 1.2], [1.8, 1.8, 1.8], { color: '#c4ccd4', specular: 1, shininess: 120, pbr: true, metallic: 0.85, roughness: 0.28 });
  add('鉄の箱', 'cube', [-1.1, 0.7, 0.4], [1.4, 1.4, 1.4], { color: '#8d97a1', specular: 0.7, shininess: 60, pbr: true, metallic: 0.7, roughness: 0.4 }, { rotation: [0, 28, 0] });
  add('ガラス球', 'sphere', [1.2, 0.85, 2], [1.7, 1.7, 1.7], { color: '#bfeaf2', opacity: 0.32, specular: 1, shininess: 140 });
  add('木の箱', 'cube', [3.4, 0.6, 0.2], [1.2, 1.2, 1.2], wood, { rotation: [0, -18, 0] });
  add('石', 'sphere', [5.2, 0.55, 1.4], [1.7, 1.1, 1.4], stone);
  add('石の台', 'cube', [5.6, 0.4, -1.8], [1.6, 0.8, 1.6], stone);
  add('木（幹）', 'cylinder', [6.8, 1.1, -2.8], [0.4, 2.2, 0.4], wood);
  add('木（葉）', 'sphere', [6.8, 2.9, -2.8], [2.4, 2, 2.4], { color: '#4f9e52', specular: 0.1 });
  add('灯り（点光源の器）', 'sphere', [2.6, 1.9, -1.6], [0.32, 0.32, 0.32], { color: '#ffd9a0', emissive: '#ffd9a0', unlit: true }, { mesh: { castShadow: false, receiveShadow: false } });
  add('灯りの支柱', 'cylinder', [2.6, 0.85, -1.6], [0.08, 1.7, 0.08], { color: '#cfd6d8' }, { mesh: { castShadow: false } });
  light('点光源', [2.6, 1.9, -1.6], [0, 0, 0], { kind: 'point', color: '#ffc27a', intensity: 0.9, range: 8, castShadow: true });
  light('スポット', [-5.8, 4.2, 0.2], [-78, 0, 0], { kind: 'spot', color: '#a9e4ff', intensity: 0.9, range: 9, angle: 28, penumbra: 0.45, castShadow: true });
  const sun = Object.values(s.entities).find(e => e.components.Light && e.components.Light.kind === 'directional');
  Object.assign(sun.components.Light, { intensity: 1.45, shadowExtent: 18, shadowNormalBias: 0.05, shadowMapSize: 2048, cascades: 3 });

  const env = s.environment;
  env.sky.enabled = true; env.sky.stars = true; env.sky.starCount = 900;
  env.fog = { ...env.fog, enabled: true, density: 0.0035, near: 30, far: 600 };
  env.water = { ...env.water, enabled: true, height: -0.32, size: 600, color: '#3d9aa6', opacity: 0.97, waveAmplitude: 0.035, waveLength: 5 };
  Object.assign(env.light.sun, { mode: 'manual', azimuthDeg: -55, elevationDeg: 9, link: true, discEnabled: true, discSizeDeg: 3.2, glow: 1 });
  env.light.shadow = { softness: 1.6, darkness: 0.9 };
  env.light.ao = { enabled: true, strength: 1, radius: 0.6 };
  env.post.toneMapping = { enabled: true, mode: 'aces', exposure: 1.25 };
  env.post.bloom = { enabled: true, threshold: 0.95, intensity: 0.55, iterations: 4 };
  s.editor.camera = JSON.parse(JSON.stringify(LIGHT_SAMPLE_CAMERA));
  const cam = Object.values(s.entities).find(e => e.components.Camera);
  cam.position = [7.9, 6.2, 16.4]; cam.rotation = [-11.5, 24, 0];
  return s;
}
