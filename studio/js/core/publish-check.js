/*
 * 公開前チェック・重さの実測/見積もり・エラー理由の日本語表示。
 * エンジンにも DOM にも依存しない。実測できない数値は必ず「見積もり」と明記する（偽装禁止）。
 *
 * 使い方:
 *   const r = runPublishChecks({ project, scene, assets: project.assets });
 *   r.ok / r.checks[]（{id,label,status:'ok'|'warn'|'error',message,fix}）/ r.perf
 *   const m = summarizeMeasuredPerf(samples); // Play/編集画面の実測サンプルから
 *   const e = explainError(err);              // { title, cause, fix, raw }
 */
import { findSpawn, hasExplicitSpawn, buildWalkColliders, checkSpawnClear, entityVisible, needsAutoCollider } from './walk-explore.js?v=2026-12-30-bootfix2';

const ents = scene => Object.values((scene && scene.entities) || {});
const hexLum = hex => {
  const n = parseInt(String(hex || '').replace('#', ''), 16);
  if (!Number.isFinite(n)) return null;
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
};

/* ---------------- 重さの見積もり（実測ではない） ---------------- */
/** プリミティブ 1 個の三角形数の概算。segments は Mesh.params.segments。 */
export function estimatePrimitiveTriangles(kind, params = {}) {
  const seg = Math.max(3, Math.floor(params.segments || (kind === 'plane' ? 1 : kind === 'torus' ? 32 : 24)));
  switch (kind) {
    case 'cube': return 12;
    case 'plane': return seg * seg * 2;
    case 'sphere': return seg * Math.max(2, Math.round(seg * 2 / 3)) * 2;
    case 'cylinder': case 'cone': return seg * 4;
    case 'capsule': return seg * Math.max(4, Math.round(seg / 3)) * 4;
    case 'torus': return seg * Math.max(6, Math.round(seg / 2)) * 2;
    default: return null; // model 等は不明
  }
}

/**
 * シーンの重さ見積もり。モデルはアセット情報（info.triangles）があれば使い、
 * 無ければ unknownModels に数えて三角形数には入れない（少なく見せない）。
 */
export function estimateScenePerf(scene, assets = {}) {
  const list = ents(scene);
  let meshes = 0, triangles = 0, unknownModels = 0, lights = 0, shadowLights = 0, shadowCasters = 0;
  let particles = 0, scripts = 0, colliders = 0, rigidBodies = 0, autoColliders = 0, scatterInstances = 0;
  for (const e of list) {
    const C = e.components || {}; if (!entityVisible(scene, e)) continue;
    if (C.Mesh) {
      meshes++;
      const copies = C.Scatter ? Math.max(1, C.Scatter.count || 1) : 1;
      if (C.Scatter) scatterInstances += copies;
      let tri = null;
      if (C.Mesh.primitive && C.Mesh.primitive !== 'model') tri = estimatePrimitiveTriangles(C.Mesh.primitive, C.Mesh.params || {});
      else if (C.Mesh.asset && assets[C.Mesh.asset] && assets[C.Mesh.asset].info) tri = assets[C.Mesh.asset].info.triangles;
      if (tri === null || tri === undefined) unknownModels++; else triangles += tri * copies;
      if (C.Mesh.castShadow !== false) shadowCasters++;
    }
    if (C.Terrain) { meshes++; const r = C.Terrain.resolution || 64; triangles += r * r * 2; }
    if (C.Light) { lights++; if (C.Light.castShadow) shadowLights++; }
    if (C.Particles) particles += C.Particles.capacity || 0;
    if (C.Scripts) scripts += (C.Scripts.items || []).filter(i => i.enabled !== false).length;
    if (C.Collider) colliders++;
    if (C.RigidBody) rigidBodies++;
    if (needsAutoCollider(scene, e)) autoColliders++;
  }
  const assetBytes = Object.values(assets || {}).reduce((s, a) => s + (a.size || 0), 0);
  const env = scene.environment || {};
  const reasons = [];
  let score = 0; // 0=軽い … 大きいほど重い（目安）
  const add = (cond, pts, msg) => { if (cond) { score += pts; reasons.push(msg); } };
  add(triangles > 1000000, 3, '三角形が約' + Math.round(triangles / 10000) + '万（見積もり）。スマホでは厳しい量です');
  add(triangles > 400000 && triangles <= 1000000, 2, '三角形が約' + Math.round(triangles / 10000) + '万（見積もり）');
  add(triangles > 150000 && triangles <= 400000, 1, '三角形が約' + Math.round(triangles / 10000) + '万（見積もり）');
  add(meshes > 800, 2, 'メッシュが ' + meshes + ' 個。描画回数が増えます');
  add(meshes > 300 && meshes <= 800, 1, 'メッシュが ' + meshes + ' 個あります');
  add(shadowLights > 1, 1, '影つきライトが ' + shadowLights + ' 灯（エンジンは先頭1灯だけ影を描きます）');
  add(particles > 20000, 1, 'パーティクル上限の合計が ' + particles + ' です');
  add(rigidBodies > 200, 1, '物理ボディが ' + rigidBodies + ' 個あります');
  add(env.quality === 'ultra' || env.quality === 'high', 1, '画質が ' + env.quality + ' です（スマホ向けは medium 以下が安全）');
  add(env.shadows && env.shadows.mapSize >= 4096, 1, '影の解像度が ' + env.shadows.mapSize + ' です');
  add(assetBytes > 50 * 1048576, 2, '素材の合計が約 ' + Math.round(assetBytes / 1048576) + 'MB あります');
  add(assetBytes > 15 * 1048576 && assetBytes <= 50 * 1048576, 1, '素材の合計が約 ' + Math.round(assetBytes / 1048576) + 'MB あります');
  const grade = score >= 4 ? 'heavy' : score >= 2 ? 'caution' : 'light';
  return {
    kind: 'estimate', label: '見積もり（実測ではありません）',
    entities: list.length, meshes, triangles, unknownModels, lights, shadowLights, shadowCasters,
    particles, scripts, colliders, rigidBodies, autoColliders, scatterInstances, assetBytes,
    score, grade, gradeLabel: grade === 'heavy' ? '重い' : grade === 'caution' ? 'やや重い' : '軽い', reasons
  };
}

/** 重さの改善案（自動では変えない。押したら適用、は親/パネル側の仕事）。 */
export function perfSuggestions(scene, perf) {
  const out = [], env = (scene && scene.environment) || {};
  if (perf.triangles > 400000) out.push({ id: 'reduce-triangles', text: '球・円柱の分割数（segments）を下げる、遠くの物を減らすと軽くなります。' });
  if (perf.meshes > 300) out.push({ id: 'merge-meshes', text: '小物が多い場合は Scatter（まとめて置く）や複製の削減で描画回数が減ります。' });
  if (env.quality === 'ultra' || env.quality === 'high') out.push({ id: 'quality-medium', text: '画質を medium にするとスマホでも動きやすくなります（環境パネル）。', apply: { path: 'environment.quality', value: 'medium' } });
  if (env.shadows && env.shadows.mapSize > 1024) out.push({ id: 'shadow-1024', text: '影の解像度を 1024 に下げると軽くなります。', apply: { path: 'environment.shadows.mapSize', value: 1024 } });
  if (perf.particles > 20000) out.push({ id: 'particles', text: 'パーティクルの上限（capacity）を下げると軽くなります。' });
  if (perf.assetBytes > 15 * 1048576) out.push({ id: 'assets', text: '大きい画像・音・モデルを圧縮/縮小すると読み込みが速くなります。' });
  if (!out.length) out.push({ id: 'ok', text: '見積もりでは大きな重さの問題は見当たりません。実機の FPS 実測でも確認してください。' });
  return out;
}

/* ---------------- 重さの実測（エンジンの getStats サンプルから） ---------------- */
/**
 * samples: [{fps, drawCalls, triangles}]（PlaySession.stats() / engine.getStats() の形）。
 * 実測が無いときは null を返す（見積もりでごまかさない）。
 */
export function summarizeMeasuredPerf(samples) {
  const list = (samples || []).filter(s => s && isFinite(s.fps));
  if (!list.length) return null;
  const fps = list.map(s => s.fps), avg = fps.reduce((a, b) => a + b, 0) / fps.length;
  const min = Math.min(...fps), last = list[list.length - 1];
  const grade = avg >= 50 ? 'smooth' : avg >= 30 ? 'ok' : avg >= 15 ? 'slow' : 'very-slow';
  return {
    kind: 'measured', label: '実測（この端末・この画面サイズ）',
    samples: list.length, fpsAvg: Math.round(avg * 10) / 10, fpsMin: Math.round(min * 10) / 10,
    frameMsAvg: avg > 0 ? Math.round(1000 / avg * 10) / 10 : null,
    drawCalls: last.drawCalls ?? null, triangles: last.triangles ?? null,
    grade, gradeLabel: { smooth: 'なめらか', ok: '遊べる', slow: '重い', 'very-slow': 'かなり重い' }[grade]
  };
}

/* ---------------- エラー理由の日本語表示 ---------------- */
const ERROR_RULES = [
  [/webgl|context.*lost|gpu/i, '描画（WebGL）が止まりました', 'ブラウザや端末の描画機能が使えない、または途中で失われた可能性があります。', 'ページを再読み込みしてください。直らない場合は画質を下げ、他のタブを閉じてください。'],
  [/shader|glsl|compile/i, 'シェーダ（描画プログラム）のエラーです', '素材やエフェクトの設定が描画プログラムと合っていない可能性があります。', '直前に変えた素材・エフェクトを戻して、もう一度試してください。'],
  [/failed to fetch|networkerror|load failed|404/i, 'ファイルの読み込みに失敗しました', '素材やエンジンのファイルが見つからない、または通信が切れた可能性があります。', '通信を確認して再読み込みしてください。公開先に素材ファイルが全部あるかも確認してください。'],
  [/is not a function|is not defined|undefined.*\(|cannot read propert/i, 'プログラムの呼び出しエラーです', '古いファイルと新しいファイルが混ざっている（キャッシュ）か、設定の参照先が無い可能性があります。', '強制再読み込み（Ctrl+Shift+R / スマホはタブを閉じて開き直し）を試してください。'],
  [/out of memory|allocation|memory/i, 'メモリ不足の可能性があります', 'モデル・画像・パーティクルが大きすぎる可能性があります。', '画質を下げ、大きい素材を小さくしてください。'],
  [/audio|audiocontext/i, '音声を再生できませんでした', 'ブラウザの自動再生制限か、音声ファイルの問題の可能性があります。', '画面を一度クリック/タップしてから再生してください。'],
  [/permission|notallowed|denied/i, '許可が足りません', 'ブラウザに操作が許可されていない可能性があります（全画面・ポインタ固定など）。', '画面をクリックしてからもう一度操作してください。']
];
export function explainError(err) {
  const raw = String((err && err.message) || err || '不明なエラー');
  for (const [re, title, cause, fix] of ERROR_RULES) if (re.test(raw)) return { title, cause, fix, raw, text: title + '。' + cause + ' 対処: ' + fix };
  return { title: 'エラーが発生しました', cause: '原因は特定できませんでした。', fix: '直前の操作を戻して再試行し、直らなければ下の原文を控えてください。', raw, text: 'エラーが発生しました。原文: ' + raw };
}

/* ---------------- 公開前チェック ---------------- */
/**
 * opts: { project?, scene, assets?, terrainHeightAt?, measured? }
 * assets は project.assets（id→メタデータ）。無ければ素材不足チェックは「確認できない」と明記する。
 */
export function runPublishChecks(opts = {}) {
  const scene = opts.scene || (opts.project && opts.project.scenes[opts.project.settings.startScene]) || null;
  const assets = opts.assets || (opts.project && opts.project.assets) || null;
  const checks = [];
  const push = (id, label, status, message, fix) => checks.push({ id, label, status, message, fix: fix || null });
  if (!scene) {
    push('scene', 'シーン', 'error', 'シーンが見つかりません。', 'シーンを開いてからもう一度チェックしてください。');
    return { ok: false, checks, perf: null, suggestions: [] };
  }
  const list = ents(scene), env = scene.environment || {};
  const visibleMeshes = list.filter(e => e.components && (e.components.Mesh || e.components.Terrain) && entityVisible(scene, e));
  const lights = list.filter(e => e.components && e.components.Light && entityVisible(scene, e));
  const ambient = env.ambient ? env.ambient.intensity : null;
  const bgLum = hexLum(env.background);
  const skyOn = !!(env.sky && env.sky.enabled);

  // 真っ黒チェック
  if (!visibleMeshes.length && !(scene.terrain && scene.terrain.enabled))
    push('black-empty', '真っ黒にならないか', 'error', '表示される物（メッシュ/地形）が 1 つもありません。開いても何も見えません。', '立方体や床などを置いてください。');
  else if (!lights.length && !(ambient > 0.02) && !skyOn)
    push('black-light', '真っ黒にならないか', 'error', 'ライトが無く、環境光もほぼ 0 です。物が真っ黒に見えます。', 'Directional Light を置くか、環境光（ambient）を上げてください。');
  else if (bgLum !== null && bgLum < 0.03 && !skyOn && !lights.length)
    push('black-bg', '真っ黒にならないか', 'warn', '背景がほぼ黒で、空もライトもありません。暗く見える可能性があります。', '背景色を明るくするか、空/ライトを有効にしてください。');
  else push('black', '真っ黒にならないか', 'ok', '表示される物と光があります。');

  const cam = list.find(e => e.components && e.components.Camera && e.components.Camera.primary) || list.find(e => e.components && e.components.Camera);
  if (!cam) push('camera', 'カメラ', 'warn', 'Camera がありません。歩行モードでは開始位置から見ますが、通常 Play では自動カメラになります。', 'Main Camera を置くと見え方が安定します。');
  else if (cam.components.Camera.far < 20) push('camera-far', 'カメラ', 'warn', 'カメラの far（見える距離）が ' + cam.components.Camera.far + 'm と短く、遠くが消えます。', 'far を 200 以上にしてください。');
  else push('camera', 'カメラ', 'ok', 'カメラ「' + cam.name + '」があります。');

  // 素材不足
  if (!assets) push('assets', '素材不足', 'warn', '素材一覧が渡されていないため、素材不足を確認できませんでした。', null);
  else {
    const missing = [];
    for (const e of list) {
      const C = e.components || {};
      const ref = (id, what) => { if (id && !assets[id]) missing.push('「' + e.name + '」の' + what); };
      if (C.Mesh) ref(C.Mesh.asset, 'モデル');
      if (C.Material) { ref(C.Material.asset, 'マテリアル'); if (C.Material.props) { ref(C.Material.props.map, '画像（map）'); ref(C.Material.props.normalMap, '法線マップ'); } }
      if (C.Scripts) for (const i of C.Scripts.items || []) ref(i.script, 'スクリプト');
      if (C.Audio && C.Audio.asset) ref(C.Audio.asset, '音声');
      if (C.Collider) ref(C.Collider.physMaterial, '物理マテリアル');
    }
    if (missing.length) push('assets', '素材不足', 'error', '見つからない素材があります: ' + missing.slice(0, 6).join('、') + (missing.length > 6 ? ' ほか ' + (missing.length - 6) + ' 件' : ''), '素材を入れ直すか、参照を外してください。');
    else push('assets', '素材不足', 'ok', '参照している素材は全部あります。');
  }

  // 開始位置・当たり判定
  const colliders = buildWalkColliders(scene, { boundsOf: opts.boundsOf });
  if (!hasExplicitSpawn(scene)) {
    const s = findSpawn(scene);
    push('spawn', '開始位置', 'warn', '開始位置が置かれていません（今は' + (s.source === 'camera' ? 'カメラの足元' : '原点付近') + 'から歩き始めます）。', '「開始位置」を置くと、置いた場所・向きから歩き始められます。');
  } else {
    const { problems } = checkSpawnClear(scene, colliders, opts.terrainHeightAt || null);
    if (problems.length) push('spawn', '開始位置', 'error', problems.join(' '), '開始位置を床の上の空いた場所へ動かしてください。');
    else push('spawn', '開始位置', 'ok', '開始位置があり、床の上に立っています。');
  }
  const meshCount = visibleMeshes.length;
  if (meshCount > 0 && colliders.length === 0 && !(scene.terrain && scene.terrain.enabled))
    push('colliders', '当たり判定', 'error', '当たり判定が 1 つもありません。歩くと物を通り抜けて落下します。', '歩行モードの自動生成を有効にするか、床などに Collider を付けてください。');
  else if (meshCount > 0) {
    const auto = colliders.filter(c => c.auto).length;
    push('colliders', '当たり判定', 'ok', '歩行用の当たり判定が ' + colliders.length + ' 個あります' + (auto ? '（うち ' + auto + ' 個は歩行モードで自動生成）' : '') + '。');
  }

  // 重さ
  const perf = estimateScenePerf(scene, assets || {});
  if (perf.grade === 'heavy') push('perf', '重さ（見積もり）', 'error', '見積もりで「重い」です。' + perf.reasons.join('。'), '下の改善案を試してください。');
  else if (perf.grade === 'caution') push('perf', '重さ（見積もり）', 'warn', '見積もりで「やや重い」です。' + perf.reasons.join('。'), 'スマホ実機の FPS 実測でも確認してください。');
  else push('perf', '重さ（見積もり）', 'ok', '見積もりでは軽い部類です（三角形 約' + perf.triangles.toLocaleString() + '、メッシュ ' + perf.meshes + ' 個）。');
  if (perf.unknownModels) push('perf-unknown', '重さ（見積もり）', 'warn', '三角形数が分からないモデルが ' + perf.unknownModels + ' 個あり、見積もりに入っていません。実際はもっと重い可能性があります。', null);
  if (opts.measured) {
    const m = opts.measured;
    push('perf-measured', '重さ（実測）', m.grade === 'smooth' || m.grade === 'ok' ? 'ok' : 'warn',
      '実測 FPS 平均 ' + m.fpsAvg + ' / 最低 ' + m.fpsMin + '（' + m.gradeLabel + '、この端末での実測）。', m.grade === 'smooth' || m.grade === 'ok' ? null : '画質・影・物の数を下げてください。');
  }

  // スマホ操作
  const smallButtons = list.filter(e => { const u = e.components && e.components.ScreenUI; return u && u.kind === 'button' && ((u.width || 0) < 44 || (u.height || 0) < 44); });
  const mobileIssues = [];
  if (smallButtons.length) mobileIssues.push('画面ボタンが小さい物が ' + smallButtons.length + ' 個あります（指で押しにくい。44px 以上が目安）');
  if (perf.triangles > 500000) mobileIssues.push('三角形の見積もりが多く、スマホでは重い可能性があります');
  if (env.quality === 'ultra') mobileIssues.push('画質 ultra はスマホでは重い可能性があります');
  if (mobileIssues.length) push('mobile', 'スマホ操作', 'warn', mobileIssues.join('。') + '。歩行モード自体は左ジョイスティック＋右ドラッグ視点＋ジャンプボタンで操作できます。', 'ボタンを大きくし、画質を medium 以下にしてください。');
  else push('mobile', 'スマホ操作', 'ok', '歩行モードはジョイスティック＋視点ドラッグ＋ジャンプで操作できます。ボタンサイズ・画質も問題ありません。');

  const ok = !checks.some(c => c.status === 'error');
  return { ok, checks, perf, suggestions: perfSuggestions(scene, perf), spawn: findSpawn(scene), colliderCount: colliders.length };
}
