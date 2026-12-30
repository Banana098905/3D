/*
 * MASSIVE ENGINE STUDIO — データモデル（純粋な JSON 互換データ + それを操作する関数）。
 * エンジンにも DOM にも依存しない。保存形式の詳細は docs/PROJECT_FORMAT.md。
 */
import { uid, clone, uniqueName } from './util.js?v=2026-12-30-bootfix2';
import { eulerToQuat, quatToEuler, mCompose, mMul, mInvert, mDecompose, mIdentity } from './mathx.js?v=2026-12-30-bootfix2';
import { defaultEffectComponent, normalizeEffects } from './effects.js?v=2026-12-30-bootfix2';
import { defaultAnimationComponent, normalizeAnimations } from './animations.js?v=2026-12-30-bootfix2';
import { defaultScreenUIComponent, normalizeScreenUI } from './screen-ui.js?v=2026-12-30-bootfix2';
import { defaultAudioComponent, normalizeAudio, soundKind } from './sounds.js?v=2026-12-30-bootfix2';
import { defaultRulesComponent, normalizeRules } from './rules.js?v=2026-12-30-bootfix2';
import { defaultTerrainComponent, normalizeTerrainComponent, sanitizeTerrainComponent } from './terrain-patch.js?v=2026-12-30-bootfix2';
import { defaultLight, defaultToneMapping, defaultBloom, normalizeLightSettings } from './light.js?v=2026-12-30-bootfix2';
import { defaultAntialias, defaultDepthOfField, defaultMotionBlur, defaultVignette, defaultColorGrade, normalizeCameraFinish } from './camera-finish.js?v=2026-12-30-bootfix2';
import { defaultWeather, normalizeWeather, sanitizeWeather } from './weather.js?v=2026-12-30-bootfix2';
import { defaultWaterSettings, defaultGlassSettings, defaultMirrorSettings, normalizeWaterSettings, normalizeGlassSettings, normalizeMirrorSettings } from './surfaces.js?v=2026-12-30-bootfix2';
import { defaultAtmosphere, defaultCloud, defaultVolumetricFog, defaultRain, defaultSnowAccumulation, defaultFogVolumeComponent, normalizeFogVolume, normalizeSkyCloudRain } from './sky-cloud-rain.js?v=2026-12-30-bootfix2';
import { FOUNDATION_COMPONENTS, defaultFoundationComponent, normalizeFoundationComponent, defaultSceneFoundation, normalizeSceneFoundation, remapFoundationRefs } from './foundation.js?v=2026-12-30-bootfix2';

export const PROJECT_FORMAT = 'massive-engine-studio-project';
export const SCENE_FORMAT = 'massive-engine-studio-scene';
export const FORMAT_VERSION = 1;

export const PRIMITIVE_KINDS = ['cube', 'sphere', 'plane', 'cylinder', 'cone', 'capsule', 'torus'];
export const COMPONENT_TYPES = ['Mesh', 'Material', 'Light', 'Camera', 'RigidBody', 'Collider', 'Joint', 'Scripts', 'Audio', 'Particles', 'Scatter', 'Effect', 'Animation', 'ScreenUI', 'Rules', 'Terrain', 'FogVolume', ...FOUNDATION_COMPONENTS];
export const ASSET_TYPES = ['model', 'material', 'physmaterial', 'texture', 'script', 'audio', 'prefab', 'other'];
/** アセット種別ごとの既定の最上位フォルダ（Project パネルのツリー） */
export const ASSET_ROOT_FOLDERS = { model: 'Models', material: 'Materials', physmaterial: 'Materials', texture: 'Textures', script: 'Scripts', audio: 'Audio', prefab: 'Prefabs', other: 'Other Assets' };
export const ROOT_FOLDER_LIST = ['Models', 'Materials', 'Textures', 'Scripts', 'Scenes', 'Audio', 'Prefabs', 'Other Assets'];

/* ------------------------------------------------------------------ 既定値 */
export function defaultMaterialProps() {
  return { color: '#c8ccd4', emissive: '#000000', emissiveIntensity: 1, opacity: 1, map: null, normalMap: null, normalScale: 1, pbr: false, metallic: 0, roughness: 0.5, unlit: false, specular: 0.15, shininess: 32, doubleSided: false, alphaTest: 0, blending: 'normal', vertexColors: false, surfaceType: 'none', glass: defaultGlassSettings(), mirror: defaultMirrorSettings() };
}

export function defaultComponent(type) {
  switch (type) {
    case 'Mesh': return { primitive: 'cube', params: {}, asset: null, castShadow: true, receiveShadow: true };
    case 'Material': return { asset: null, props: defaultMaterialProps() };
    case 'Light': return { kind: 'point', color: '#ffffff', intensity: 1, range: 20, castShadow: false, shadowExtent: 30, shadowMapSize: 2048, shadowBias: 0.0006, shadowNormalBias: 0.03, cascades: 1, angle: 35, penumbra: 0.3 };
    case 'Camera': return { fov: 50, near: 0.1, far: 2000, primary: true };
    case 'RigidBody': return { type: 'dynamic', mass: 1, restitution: 0, friction: 0.5, linearDamping: 0, angularDamping: 0.01, gravityScale: 1, lockRotation: false, ccd: 'auto', allowSleep: true, group: 1, mask: 4294967295, velocity: [0, 0, 0], angularVelocity: [0, 0, 0] };
    case 'Collider': return { shape: 'auto', size: [1, 1, 1], radius: 0.5, halfLength: 0.5, isTrigger: false, physMaterial: null };
    case 'Joint': return { type: 'fixed', connected: null, anchorA: [0, 0, 0], anchorB: [0, 0, 0], axisA: [0, 0, 1], axisB: [0, 0, 1], beta: 0.2, limitEnabled: false, lowerLimit: -45, upperLimit: 45, motorEnabled: false, motorSpeed: 0, maxMotor: 10, stiffness: 80, damping: 8, length: 0, maxAngle: 45 };
    case 'Scripts': return { items: [] };
    case 'Audio': return defaultAudioComponent();
    case 'Particles': return { capacity: 2000, rate: 40, speed: 2, spread: 0.5, life: 1.5, size: 0.12, color: '#ffaa44', glow: true, gravity: [0, -1, 0], drag: 0, playOnStart: true, sizeOverLife: 'shrink', direction: [0, 1, 0], radius: 0.1 };
    case 'Effect': return defaultEffectComponent();
    case 'Animation': return defaultAnimationComponent();
    case 'ScreenUI': return defaultScreenUIComponent();
    case 'Rules': return defaultRulesComponent();
    case 'Terrain': return defaultTerrainComponent();
    case 'FogVolume': return defaultFogVolumeComponent();
    case 'Scatter': return { count: 200, shape: 'rect', size: [40, 40], seed: 1, scaleMin: 0.8, scaleMax: 1.4, randomYaw: true, tiltDeg: 0, snapToTerrain: true, yOffset: 0, colorVariation: 0.1, maxDistance: 0, minSpacing: 0, exclusion: null };
    case 'Emitter': case 'Beam': case 'Clip': case 'Constraint': case 'StateGraph': case 'CameraRig': return defaultFoundationComponent(type);
    default: throw new Error('未知のコンポーネント種別: ' + type);
  }
}

export function defaultEnvironment() {
  return {
    background: '#1b2a3d',
    ambient: { color: '#ffffff', intensity: 0.35 },
    sky: { enabled: false, topColor: '#2661b8', horizonColor: '#b3d1eb', nightColor: '#020410', stars: true, starCount: 500, atmosphere: defaultAtmosphere() },
    fog: { enabled: false, color: '#a6b8cc', density: 0.01, near: 20, far: 500, heightFalloff: 0, baseHeight: 0, volumetric: defaultVolumetricFog() },
    cloud: defaultCloud(),
    rain: defaultRain(),
    snowAccumulation: defaultSnowAccumulation(),
    water: { enabled: false, height: 0, size: 1000, color: '#286f91', opacity: 0.78, waveAmplitude: 0.08, waveFrequency: 0.35, waveLength: 12, segments: 48, ...defaultWaterSettings() },
    dayNight: { enabled: false, time: 12, dayLength: 600, animate: true },
    weather: defaultWeather(),
    shadows: { enabled: true, mapSize: 1024 },
    quality: 'medium', // 既定は軽く（renderScale 0.8・影1024）。上げたい場合は環境パネルで high/ultra へ
    post: { enabled: false, posterize: { enabled: false, levels: 6 }, dithering: { enabled: false, strength: 0.12 }, outline: { enabled: false, threshold: 0.12, color: [0, 0, 0] }, pixelation: { enabled: false, pixelSize: 3 }, toneMapping: defaultToneMapping(), bloom: defaultBloom(), antialias: defaultAntialias(), depthOfField: defaultDepthOfField(), motionBlur: defaultMotionBlur(), vignette: defaultVignette(), colorGrade: defaultColorGrade() },
    light: defaultLight()
  };
}

export function defaultTerrain() {
  return {
    enabled: false,
    seed: 'massive-engine', heightScale: 70, frequency: 1 / 700, seaLevel: 0, octaves: 5, treeDensity: 1, rockDensity: 1, warp: true,
    size: 0, edgeHeight: -8, edgeMargin: 0.15,            // size: 0 = 無限(ストリーミング)。>0 = 一辺 size m の島（Studio 側アダプター）
    chunkSize: 64, cells: 32, loadRadius: 4, unloadRadius: 6, maxLoadedChunks: 128, physicsRadius: 2,
    lodBias: 1, lodHysteresis: 0.12, geomorph: true, props: true, castShadow: false, cacheChunks: 64, memoryBudgetMB: 256, workers: 'auto',
    tint: '#ffffff', specular: 0.03,
    brush: { mode: 'raise', radius: 8, strength: 0.6, targetHeight: 0 },
    edits: []                                             // StreamingWorld.serializeTerrainEdits().edits のジャーナル
  };
}

export function defaultPhysics() {
  return { enabled: true, gravity: [0, -9.81, 0], fixedTimeStep: 1 / 60, maxSubSteps: 8, solverIterations: 10, positionIterations: 3, ccd: true, enableSleeping: true, frictionCombine: 'sqrt', restitutionCombine: 'max', broadphase: 'auto', interpolate: false };
}

/* ------------------------------------------------------------------ ファクトリ */
export function createEntity(o = {}) {
  return {
    id: o.id || uid('e'), name: o.name || 'Entity', parent: o.parent || null, children: o.children ? o.children.slice() : [],
    tag: o.tag || '', layer: o.layer || 0, visible: o.visible !== false, locked: !!o.locked, expanded: o.expanded !== false, prefab: o.prefab || null,
    position: o.position ? o.position.slice() : [0, 0, 0], rotation: o.rotation ? o.rotation.slice() : [0, 0, 0], scale: o.scale ? o.scale.slice() : [1, 1, 1],
    components: o.components ? clone(o.components) : {}
  };
}

export function createScene(name = 'Scene', template = 'basic') {
  const s = { id: uid('s'), name, entities: {}, roots: [], environment: defaultEnvironment(), terrain: defaultTerrain(), physics: defaultPhysics(), foundation: defaultSceneFoundation(), editor: { camera: { target: [0, 1, 0], distance: 14, yaw: 0.68, pitch: 0.45 } } };
  const sun = createEntity({ name: 'Directional Light', rotation: [-50, -30, 0], position: [0, 10, 0], components: { Light: Object.assign(defaultComponent('Light'), { kind: 'directional', intensity: 0.9, castShadow: true }) } });
  const cam = createEntity({ name: 'Main Camera', position: [0, 3, 10], rotation: [-12, 0, 0], components: { Camera: defaultComponent('Camera') } });
  addEntity(s, sun); addEntity(s, cam);
  if (template === 'basic') {
    addEntity(s, createEntity({ name: 'Ground', position: [0, 0, 0], scale: [30, 1, 30], components: { Mesh: Object.assign(defaultComponent('Mesh'), { primitive: 'plane', params: {} }), Material: Object.assign(defaultComponent('Material'), { props: Object.assign(defaultMaterialProps(), { color: '#6b8a55' }) }), Collider: defaultComponent('Collider') } }));
    addEntity(s, createEntity({ name: 'Cube', position: [0, 0.5, 0], components: { Mesh: defaultComponent('Mesh'), Material: defaultComponent('Material') } }));
    addEntity(s, createEntity({ name: 'Sphere', position: [2.5, 0.5, 0], components: { Mesh: Object.assign(defaultComponent('Mesh'), { primitive: 'sphere' }), Material: Object.assign(defaultComponent('Material'), { props: Object.assign(defaultMaterialProps(), { color: '#d9774a' }) }) } }));
  } else if (template === 'terrain') {
    s.terrain.enabled = true; s.environment.sky.enabled = true; s.environment.fog.enabled = true; s.environment.dayNight.enabled = true;
    s.editor.camera = { target: [0, 40, 0], distance: 60, yaw: 0.68, pitch: 0.4 };
    cam.position = [0, 60, 30]; cam.rotation = [-20, 0, 0];
  }
  return s;
}

export function createProject(name = 'Untitled Project', template = 'basic') {
  const scene = createScene('Main', template);
  const now = Date.now();
  return {
    format: PROJECT_FORMAT, version: FORMAT_VERSION, id: uid('p'), name, createdAt: now, modifiedAt: now, engineVersion: null,
    settings: { startScene: scene.id, playerTitle: name, playerBackground: '#000000', showStats: false },
    scenes: { [scene.id]: scene }, sceneOrder: [scene.id],
    assets: {}, folders: []
  };
}

/* ------------------------------------------------------------------ 階層操作（scene を直接書き換える） */
export function getEntity(scene, id) { return scene.entities[id] || null; }

export function siblingsOf(scene, id) { const e = scene.entities[id]; return e && e.parent ? scene.entities[e.parent].children : scene.roots; }

export function addEntity(scene, entity, parentId = null, index = -1) {
  scene.entities[entity.id] = entity; entity.parent = parentId || null;
  const list = parentId ? scene.entities[parentId].children : scene.roots;
  const i = index < 0 || index > list.length ? list.length : index;
  list.splice(i, 0, entity.id);
  return entity;
}

/** 部分木の ID（根を含む・前順）。 */
export function subtreeIds(scene, id, out = []) {
  const e = scene.entities[id]; if (!e) return out;
  out.push(id); for (const c of e.children) subtreeIds(scene, c, out);
  return out;
}
export function descendants(scene, id) { const a = subtreeIds(scene, id); a.shift(); return a; }
export function isAncestor(scene, ancestorId, id) { for (let e = scene.entities[id]; e && e.parent; e = scene.entities[e.parent]) if (e.parent === ancestorId) return true; return false; }

/** 部分木のスナップショット（Undo 用）。 */
export function snapshotSubtree(scene, id) {
  const e = scene.entities[id]; const list = siblingsOf(scene, id);
  return { rootId: id, parent: e.parent, index: list.indexOf(id), entities: subtreeIds(scene, id).map(i => clone(scene.entities[i])) };
}
export function removeEntity(scene, id) {
  const e = scene.entities[id]; if (!e) return;
  const list = siblingsOf(scene, id); const i = list.indexOf(id); if (i >= 0) list.splice(i, 1);
  for (const x of subtreeIds(scene, id)) delete scene.entities[x];
}
export function restoreSubtree(scene, snap) {
  for (const e of snap.entities) scene.entities[e.id] = clone(e);
  const root = scene.entities[snap.rootId]; root.parent = snap.parent || null;
  const list = snap.parent ? scene.entities[snap.parent].children : scene.roots;
  const i = snap.index < 0 || snap.index > list.length ? list.length : snap.index;
  list.splice(i, 0, snap.rootId);
}
export function moveEntity(scene, id, newParent, index = -1) {
  const e = scene.entities[id]; const old = siblingsOf(scene, id); const oi = old.indexOf(id); if (oi >= 0) old.splice(oi, 1);
  e.parent = newParent || null; const list = newParent ? scene.entities[newParent].children : scene.roots;
  const i = index < 0 || index > list.length ? list.length : index; list.splice(i, 0, id);
}

/** ツリーを前順で列挙（折りたたみは考慮しない）。 */
export function forEachEntity(scene, fn) {
  const walk = (id, depth) => { const e = scene.entities[id]; if (!e) return; fn(e, depth); for (const c of e.children) walk(c, depth + 1); };
  for (const r of scene.roots) walk(r, 0);
}
export function entityCount(scene) { return Object.keys(scene.entities).length; }

/* ------------------------------------------------------------------ 変換行列 */
export function localMatrix(e) { return mCompose(e.position, eulerToQuat(e.rotation), e.scale); }
export function worldMatrix(scene, id) {
  let m = mIdentity(); const chain = [];
  for (let e = scene.entities[id]; e; e = e.parent ? scene.entities[e.parent] : null) chain.push(e);
  for (let i = chain.length - 1; i >= 0; i--) m = mMul(m, localMatrix(chain[i]));
  return m;
}
export function parentWorldMatrix(scene, id) { const e = scene.entities[id]; return e && e.parent ? worldMatrix(scene, e.parent) : mIdentity(); }
export function worldTRS(scene, id) { return mDecompose(worldMatrix(scene, id)); }
/** ワールド行列 m を実現するローカル position/rotation/scale を entity に書く。 */
export function setWorldMatrix(scene, id, m) {
  const e = scene.entities[id]; const inv = mInvert(parentWorldMatrix(scene, id)); if (!inv) return false;
  const d = mDecompose(mMul(inv, m)); e.position = d.p; e.rotation = quatToEuler(d.q); e.scale = d.s;
  return true;
}

/* ------------------------------------------------------------------ 複製・Prefab */
/** 部分木を複製して { entities:[...(前順)], rootId } を返す（scene へは入れない）。IDは新規。 */
export function cloneSubtree(scene, id) {
  const ids = subtreeIds(scene, id), map = new Map(ids.map(i => [i, uid('e')]));
  const entities = ids.map(i => {
    const c = clone(scene.entities[i]); c.id = map.get(i);
    c.parent = i === id ? scene.entities[i].parent : map.get(scene.entities[i].parent);
    c.children = c.children.map(x => map.get(x));
    if (c.components.Joint && c.components.Joint.connected && map.has(c.components.Joint.connected)) c.components.Joint.connected = map.get(c.components.Joint.connected);
    if (c.components.Rules) for (const r of c.components.Rules.items || []) if (r.target && map.has(r.target)) r.target = map.get(r.target);
    remapFoundationRefs(c, map);
    return c;
  });
  return { entities, rootId: map.get(id), idMap: map };
}
/** cloneSubtree の結果を scene へ挿入。名前の重複は避ける（根のみ）。 */
export function insertClone(scene, cl, parentId, index = -1, { renameRoot = true } = {}) {
  const root = cl.entities[0];
  if (renameRoot) root.name = uniqueName(root.name, n => siblingNames(scene, parentId).includes(n));
  for (const e of cl.entities) scene.entities[e.id] = e;
  root.parent = parentId || null; const list = parentId ? scene.entities[parentId].children : scene.roots;
  const i = index < 0 || index > list.length ? list.length : index; list.splice(i, 0, root.id);
  return root.id;
}
export function siblingNames(scene, parentId) { const list = parentId ? scene.entities[parentId].children : scene.roots; return list.map(i => scene.entities[i].name); }

/** Prefab アセットのデータ: 根を原点に正規化した部分木。 */
export function makePrefabData(scene, id) {
  const cl = cloneSubtree(scene, id); const root = cl.entities[0];
  root.parent = null; root.position = [0, 0, 0]; root.rotation = [0, 0, 0];
  const wt = worldTRS(scene, id); root.scale = wt.s.slice();
  for (const e of cl.entities) e.expanded = true;
  return { rootId: cl.rootId, entities: cl.entities };
}
/** Prefab データを新しい ID で複製して返す。 */
export function instantiatePrefabData(data) {
  const map = new Map(data.entities.map(e => [e.id, uid('e')]));
  const entities = data.entities.map(src => {
    const c = clone(src); c.id = map.get(src.id); c.parent = src.parent ? map.get(src.parent) : null; c.children = src.children.map(x => map.get(x));
    if (c.components.Joint && c.components.Joint.connected) c.components.Joint.connected = map.get(c.components.Joint.connected) || null;
    if (c.components.Rules) for (const r of c.components.Rules.items || []) if (r.target) r.target = map.get(r.target) || null;
    remapFoundationRefs(c, map);
    return c;
  });
  return { entities, rootId: map.get(data.rootId), idMap: map };
}

export function findByName(scene, name) { for (const id in scene.entities) if (scene.entities[id].name === name) return scene.entities[id]; return null; }

/** 参照の整合性チェック（読み込み時）。壊れた参照を修復して警告文の配列を返す。 */
export function validateScene(scene, assets = null) {
  const warns = [];
  if (!scene.entities || !Array.isArray(scene.roots)) throw new Error('シーンデータが不正です（entities/roots がありません）。');
  for (const id in scene.entities) {
    const e = scene.entities[id];
    if (e.id !== id) { warns.push('エンティティID不一致を修正: ' + id); e.id = id; }
    e.children = (e.children || []).filter(c => { const ok = !!scene.entities[c]; if (!ok) warns.push(`「${e.name}」の存在しない子 ${c} を除去`); return ok; });
    if (e.parent && !scene.entities[e.parent]) { warns.push(`「${e.name}」の親が存在しないためルートへ移動`); e.parent = null; if (!scene.roots.includes(id)) scene.roots.push(id); }
    e.components = e.components || {}; e.position = e.position || [0, 0, 0]; e.rotation = e.rotation || [0, 0, 0]; e.scale = e.scale || [1, 1, 1];
    if (e.components.Effect) { const before = (e.components.Effect.items || []).length, norm = normalizeEffects(e.components.Effect); if (norm.items.length !== before) warns.push(`「${e.name}」の不正なエフェクト項目を除去`); e.components.Effect = norm; }
    if (e.components.Animation) { const before = (e.components.Animation.items || []).length, norm = normalizeAnimations(e.components.Animation); if (norm.items.length !== before) warns.push(`「${e.name}」の不正なアニメーション項目を除去`); e.components.Animation = norm; }
    if (e.components.Audio) { const rawBuiltin = e.components.Audio.builtin, norm = normalizeAudio(e.components.Audio); if (rawBuiltin && !soundKind(rawBuiltin)) warns.push(`「${e.name}」の不正な内蔵音を除去`); e.components.Audio = norm; }
    if (e.components.ScreenUI) { const norm = normalizeScreenUI(e.components.ScreenUI); if (!norm) { warns.push(`「${e.name}」の不正な画面UIを除去`); delete e.components.ScreenUI; } else e.components.ScreenUI = norm; }
    if (e.components.FogVolume) e.components.FogVolume = normalizeFogVolume(e.components.FogVolume);
    if (e.components.Terrain) { if (!sanitizeTerrainComponent(e.components.Terrain)) warns.push(`「${e.name}」の地形データを修復`); e.components.Terrain = normalizeTerrainComponent(e.components.Terrain); }
    if (e.components.Rules) { const before = (e.components.Rules.items || []).length, norm = normalizeRules(e.components.Rules); if (norm.items.length !== before) warns.push(`「${e.name}」の不正なルール項目を除去`); for (const r of norm.items) if (r.target && !scene.entities[r.target]) { warns.push(`「${e.name}」のルールの対象が存在しないため自分に変更`); r.target = null; } e.components.Rules = norm; }
    const J = e.components.Joint; if (J && J.connected && !scene.entities[J.connected]) { warns.push(`「${e.name}」の Joint 接続先が存在しないため解除`); J.connected = null; }
    for (const type of FOUNDATION_COMPONENTS) {
      if (!e.components[type]) continue;
      e.components[type] = normalizeFoundationComponent(type, e.components[type]);
      const C = e.components[type];
      const fixRef = (holder, key) => { if (holder[key] && !scene.entities[holder[key]]) { warns.push(`「${e.name}」の基盤（${type}）の対象が存在しないため解除`); holder[key] = null; } };
      if (type === 'Emitter') { fixRef(C, 'target'); fixRef(C, 'attractorTarget'); if (assets && C.image && !assets[C.image]) { warns.push(`「${e.name}」の発生器の画像が見つからないため解除`); C.image = null; } }
      if (type === 'Beam') { fixRef(C, 'target'); if (assets && C.image && !assets[C.image]) { warns.push(`「${e.name}」のビームの画像が見つからないため解除`); C.image = null; } }
      if (type === 'Clip') for (const tr of C.tracks) fixRef(tr, 'target');
      if (type === 'Constraint') fixRef(C, 'target');
      if (type === 'StateGraph') for (const st of C.states) { fixRef(st, 'clip'); fixRef(st, 'emitter'); fixRef(st, 'beam'); }
      if (type === 'CameraRig') { fixRef(C, 'follow'); fixRef(C, 'lookAt'); }
    }
    if (assets) {
      const M = e.components.Mesh; if (M && M.asset && !assets[M.asset]) { warns.push(`「${e.name}」のモデルアセット ${M.asset} が見つかりません`); }
      const Mt = e.components.Material; if (Mt && Mt.asset && !assets[Mt.asset]) { warns.push(`「${e.name}」のマテリアルアセットが見つからないため埋め込み値を使用`); Mt.asset = null; }
      const S = e.components.Scripts; if (S) S.items = S.items.filter(it => { const ok = assets[it.script]; if (!ok) warns.push(`「${e.name}」のスクリプト参照が壊れているため除去`); return !!ok; });
    }
  }
  // 循環した親子関係（A→B→A）を断つ。放置すると再帰走査が無限ループしてタブが落ちる。
  for (const id in scene.entities) {
    const seen = new Set(); let cur = scene.entities[id];
    while (cur && cur.parent) {
      if (seen.has(cur.id)) {
        warns.push(`「${scene.entities[id].name}」の循環した親子関係を解除してルートへ移動`);
        const p = scene.entities[cur.parent];
        if (p) p.children = (p.children || []).filter(c => c !== cur.id);
        cur.parent = null;
        break;
      }
      seen.add(cur.id); cur = scene.entities[cur.parent];
    }
  }
  // 子リストを親ポインタと一致させる（食い違うと再帰走査で循環し得る）
  for (const id in scene.entities) {
    const e = scene.entities[id], seen = new Set();
    e.children = (e.children || []).filter(c => {
      const ok = scene.entities[c] && scene.entities[c].parent === id && !seen.has(c);
      if (!ok && scene.entities[c]) warns.push(`「${e.name}」の子リストの不整合（${scene.entities[c].name}）を修復`);
      seen.add(c); return ok;
    });
  }
  for (const id in scene.entities) {
    const e = scene.entities[id];
    if (e.parent && scene.entities[e.parent] && !scene.entities[e.parent].children.includes(id)) scene.entities[e.parent].children.push(id);
  }
  scene.roots = scene.roots.filter(r => { const ok = scene.entities[r] && !scene.entities[r].parent; return !!ok; });
  for (const id in scene.entities) { const e = scene.entities[id]; if (!e.parent && !scene.roots.includes(id)) { scene.roots.push(id); warns.push(`「${e.name}」がルート一覧に無かったため追加`); } }
  scene.environment = Object.assign(defaultEnvironment(), scene.environment || {});
  if (scene.environment.weather && !sanitizeWeather(scene.environment.weather)) warns.push('不正な天気設定を既定に戻しました');
  scene.environment.weather = normalizeWeather(scene.environment.weather);
  // 空・雲・霧・雨（段階4）: 旧プロジェクトのキー無し・不正値を補完/クランプする（water 等の他キーは保持される）
  scene.environment = normalizeSkyCloudRain(scene.environment);
  scene.environment.water = { ...defaultEnvironment().water, ...(scene.environment.water || {}), ...normalizeWaterSettings(scene.environment.water || {}) };
  // 光（段階1）: light / post（toneMapping・bloom）の欠けたキーを補い、不正値を修復する
  warns.push(...normalizeLightSettings(scene.environment));
  // カメラ仕上げ（段階5）: post の新キー（antialias 等）を補い、不正値を修復する（post 他キーは保持）
  warns.push(...normalizeCameraFinish(scene.environment));
  scene.terrain = Object.assign(defaultTerrain(), scene.terrain || {});
  scene.physics = Object.assign(defaultPhysics(), scene.physics || {});
  scene.foundation = normalizeSceneFoundation(scene.foundation);
  return warns;
}
