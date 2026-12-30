/* シーン ⇔ コード(JSON)。eval は使わず JSON.parse のみ。 */
import { createEntity, defaultComponent, COMPONENT_TYPES, SCENE_FORMAT } from './document.js?v=2026-12-30-bootfix2';
import { clone, uid } from './util.js?v=2026-12-30-bootfix2';
import { HTML_FORMAT, HTML_VERSION, HTML_DATA_ID } from './html-bundle.js?v=2026-12-30-bootfix2';
import { sanitizeEffectItem } from './effects.js?v=2026-12-30-bootfix2';
import { sanitizeAnimationItem, ANIMATION_KIND_IDS } from './animations.js?v=2026-12-30-bootfix2';
import { sanitizeScreenUI, SCREEN_UI_KIND_IDS, SCREEN_UI_ANCHORS } from './screen-ui.js?v=2026-12-30-bootfix2';
import { soundKind, SOUND_KIND_IDS } from './sounds.js?v=2026-12-30-bootfix2';
import { sanitizeRuleItem, RULE_TRIGGER_IDS, RULE_ACTION_IDS } from './rules.js?v=2026-12-30-bootfix2';
import { sanitizeTerrainComponent, TERRAIN_BRUSH_MODE_IDS } from './terrain-patch.js?v=2026-12-30-bootfix2';
import { lightErrors, normalizeLightSettings } from './light.js?v=2026-12-30-bootfix2';
import { normalizeCameraFinish } from './camera-finish.js?v=2026-12-30-bootfix2';
import { sanitizeWeather, TIME_OF_DAY_IDS, WEATHER_KIND_IDS } from './weather.js?v=2026-12-30-bootfix2';
import { sanitizeFogVolume, normalizeFogVolume, normalizeSkyCloudRain, FOG_VOLUME_SHAPES } from './sky-cloud-rain.js?v=2026-12-30-bootfix2';

export const CODE_FORMAT = 'massive-engine-studio-code';
export const CODE_VERSION = 1;
const ENT = ['id', 'name', 'parent', 'position', 'rotation', 'scale', 'components', 'tag', 'layer', 'visible', 'locked', 'expanded', 'prefab'];
const SECTIONS = ['environment', 'physics', 'terrain'];

export function sceneToCode(scene) {
  const entities = [];
  const walk = id => { const e = scene.entities[id]; entities.push(Object.fromEntries(ENT.map(k => [k, e[k]]))); e.children.forEach(walk); };
  scene.roots.forEach(walk);
  const data = { format: CODE_FORMAT, version: CODE_VERSION, name: scene.name, entities };
  for (const k of SECTIONS) data[k] = scene[k];
  // 数値だけの配列は 1 行にする（値は丸めない）
  return JSON.stringify(data, null, 2).replace(/\[\s+(-?[\d.e+-]+(?:,\s+-?[\d.e+-]+)*)\s+\]/g, (_, a) => '[' + a.replace(/\s+/g, ' ') + ']');
}

/**
 * 単体 HTML 書き出しに埋め込まれたデータを取り出す。
 * HTML 内のコードは一切実行せず、JSON ブロックだけを JSON.parse する。
 */
export function parseHtmlExportData(text) {
  const m = new RegExp('<script[^>]*id=["\']' + HTML_DATA_ID + '["\'][^>]*>([\\s\\S]*?)</script>', 'i').exec(String(text));
  if (!m) throw new Error('Studio の単体 HTML ではありません（埋め込みデータ ' + HTML_DATA_ID + ' が見つかりません）。');
  let data;
  try { data = JSON.parse(m[1]); } catch (e) { throw new Error('単体 HTML の埋め込みデータが壊れています: ' + e.message); }
  if (!data || data.format !== HTML_FORMAT) throw new Error('単体 HTML の形式が違います（format: ' + JSON.stringify(data && data.format) + '）。');
  if (data.version !== HTML_VERSION) throw new Error('未対応の単体 HTML バージョンです: ' + JSON.stringify(data.version));
  return data;
}

export function extractCode(text) {
  if (String(text).includes(HTML_DATA_ID)) {
    const data = parseHtmlExportData(text);
    if (typeof data.sceneCode !== 'string') throw new Error('単体 HTML にシーンコードが含まれていません。File > インポートでプロジェクトとして取り込んでください。');
    return data.sceneCode;
  }
  const blocks = [...text.matchAll(/```[a-zA-Z]*\r?\n([\s\S]*?)```/g)].map(m => m[1]);
  const hit = blocks.find(b => b.includes(CODE_FORMAT) || b.includes(SCENE_FORMAT));
  if (hit) return hit.trim();
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0) throw new Error('コード（{ で始まる部分）が見つかりません。');
  return text.slice(a, b > a ? b + 1 : undefined).trim();
}

function parseJSON(code) {
  try { return JSON.parse(code); } catch (e) {
    const lc = /line (\d+) column (\d+)/.exec(e.message), pos = /position (\d+)/.exec(e.message);
    const before = code.slice(0, pos ? +pos[1] : code.length).split('\n');
    const line = lc ? +lc[1] : before.length;
    throw new Error('構文エラー: コードの ' + line + ' 行目付近（途中で切れていないか、カンマや括弧を確認）\n' + e.message);
  }
}

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
function checkType(v, def, path, errs) {
  if (def === null || def === undefined || v === undefined) return;
  if (Array.isArray(def)) {
    if (!Array.isArray(v)) errs.push(path + ': 配列が必要です');
    else if (def.length && typeof def[0] === 'number' && (v.length !== def.length || !v.every(Number.isFinite))) errs.push(path + ': 数値 ' + def.length + ' 個の配列が必要です');
  } else if (isObj(def)) {
    if (!isObj(v)) errs.push(path + ': { } が必要です');
    else for (const k in def) checkType(v[k], def[k], path + '.' + k, errs);
  } else if (typeof v !== typeof def || (typeof v === 'number' && !Number.isFinite(v))) errs.push(path + ': ' + ({ number: '数値', string: '文字列', boolean: 'true/false' }[typeof def]) + 'が必要です（実際: ' + JSON.stringify(v) + '）');
}

/** コードを検証して、current を置き換えた後のシーンを返す。current は変更しない。 */
export function codeToScene(text, current, assets = {}) {
  const data = parseJSON(extractCode(text)), errs = [];
  if (!isObj(data) || data.format !== CODE_FORMAT) throw new Error('形式が違います: format は "' + CODE_FORMAT + '" が必要です（実際: ' + JSON.stringify(data && data.format) + '）');
  if (data.version !== CODE_VERSION) throw new Error('未対応のバージョンです: ' + JSON.stringify(data.version));
  if (!Array.isArray(data.entities)) throw new Error('entities: 配列が必要です');
  const next = clone(current); next.entities = {}; next.roots = [];
  if (data.name !== undefined) { checkType(data.name, '', 'name', errs); next.name = data.name; }
  data.entities.forEach((raw, i) => {
    const at = 'entities[' + i + ']' + (raw && raw.name ? '（' + raw.name + '）' : '');
    if (!isObj(raw)) return errs.push(at + ': { } が必要です');
    const base = createEntity(); delete base.children;
    checkType(raw, { ...base, id: '', parent: null, prefab: null, components: {} }, at, errs);
    const comps = isObj(raw.components) ? raw.components : {};
    for (const [type, c] of Object.entries(comps)) {
      const p = at + '.components.' + type;
      if (!COMPONENT_TYPES.includes(type)) { errs.push(p + ': 未知のコンポーネントです'); continue; }
      if (!isObj(c)) { errs.push(p + ': { } が必要です'); continue; }
      if (type === 'Terrain') { if (!sanitizeTerrainComponent(c)) errs.push(p + ': 地形の形式が不正です（size / resolution / heights は (resolution+1) の2乗個の数値 / brush.mode は ' + TERRAIN_BRUSH_MODE_IDS.join(' / ') + '）'); }
      else checkType(c, defaultComponent(type), p, errs);
      if (type === 'Light' && c.kind !== undefined && !['directional', 'point', 'spot'].includes(c.kind)) errs.push(p + '.kind: directional / point / spot で指定してください');
      if (type === 'Effect' && Array.isArray(c.items)) c.items.forEach((it, k) => { if (!sanitizeEffectItem(it)) errs.push(p + '.items[' + k + ']: エフェクトの種類が不正です（kind / strength / enabled / color）'); });
      if (type === 'Animation' && Array.isArray(c.items)) c.items.forEach((it, k) => { if (!sanitizeAnimationItem(it)) errs.push(p + '.items[' + k + ']: アニメーションの種類が不正です（kind / speed / amount / enabled）'); });
      if (type === 'Audio' && c.builtin !== undefined && c.builtin !== null && !soundKind(c.builtin)) errs.push(p + '.builtin: 内蔵音の種類が不正です（' + SOUND_KIND_IDS.join(' / ') + ' / null）');
      if (type === 'Rules' && Array.isArray(c.items)) c.items.forEach((it, k) => { if (!sanitizeRuleItem(it)) errs.push(p + '.items[' + k + ']: ルールの種類が不正です（trigger / action / target / value / text / sound / seconds / distance / repeat / enabled）'); });
      if (type === 'FogVolume' && !sanitizeFogVolume(c)) errs.push(p + ': 局所霧の形式が不正です（shape は ' + FOG_VOLUME_SHAPES.join(' / ') + '、density / softness は 0〜1、color は #rrggbb）');
      if (type === 'ScreenUI' && !sanitizeScreenUI(c)) errs.push(p + ': 画面UIの種類が不正です（kind / text / anchor / x / y / width / height / fontSize / color / background / opacity / value / enabled）');
      const refs = [c.asset, c.physMaterial, c.props && c.props.map, c.props && c.props.normalMap, ...(type === 'Scripts' && Array.isArray(c.items) ? c.items.map(x => x && x.script) : [])];
      for (const r of refs) if (r && !assets[r]) errs.push(p + ': 存在しないアセット ' + r);
    }
    const id = raw.id || uid('e');
    if (next.entities[id]) return errs.push(at + ': id が重複しています（' + id + '）');
    const e = createEntity({ ...raw, id, components: comps }); e.children = [];
    for (const k of ['tag', 'layer', 'prefab']) if (raw[k] !== undefined) e[k] = raw[k];
    next.entities[id] = e;
  });
  for (const e of Object.values(next.entities)) {
    if (!e.parent) { next.roots.push(e.id); continue; }
    if (!next.entities[e.parent]) { errs.push('「' + e.name + '」.parent: 親 ' + e.parent + ' がありません'); continue; }
    next.entities[e.parent].children.push(e.id);
    const seen = new Set([e.id]);
    for (let p = e.parent; p && next.entities[p]; p = next.entities[p].parent) { if (seen.has(p)) { errs.push('「' + e.name + '」.parent: 親子関係が循環しています'); break; } seen.add(p); }
  }
  for (const k of SECTIONS) if (data[k] !== undefined) { checkType(data[k], current[k], k, errs); if (isObj(data[k])) next[k] = { ...clone(current[k]), ...data[k] }; }
  if (data.environment && data.environment.weather !== undefined && !sanitizeWeather(data.environment.weather)) errs.push('environment.weather: 天気の種類が不正です（timeOfDay は ' + TIME_OF_DAY_IDS.join(' / ') + '、kind は ' + WEATHER_KIND_IDS.join(' / ') + '）');
  errs.push(...lightErrors(data.environment));
  if (!errs.length && isObj(data.environment)) {
    // light / post は一部だけ書かれていても、書かれていないキーは今の値を保つ
    const merge = (a, b) => (isObj(a) && isObj(b) ? Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, k in b ? merge(a[k], b[k]) : a[k]])) : b);
    for (const k of ['light', 'post']) if (data.environment[k] !== undefined) next.environment[k] = merge(clone(current.environment[k] || {}), data.environment[k]);
    normalizeLightSettings(next.environment);
    normalizeCameraFinish(next.environment);
  }
  // 空・雲・霧・雨（段階4）: 浅いマージで欠けた sky.atmosphere / fog.volumetric 等を補完し、不正値を寄せる
  if (next.environment) next.environment = normalizeSkyCloudRain(next.environment);
  for (const e of Object.values(next.entities)) if (e.components && e.components.FogVolume) e.components.FogVolume = normalizeFogVolume(e.components.FogVolume);
  if (errs.length) throw new Error(errs.slice(0, 12).join('\n') + (errs.length > 12 ? '\n…ほか ' + (errs.length - 12) + ' 件' : ''));
  return next;
}

const same = (a, b) => a === b || (a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => k in b && same(a[k], b[k])));
export function diffScenes(a, b) {
  const d = { added: [], removed: [], changed: [], settings: ['name', ...SECTIONS].filter(k => !same(a[k], b[k])) };
  for (const id in b.entities) if (!a.entities[id]) d.added.push(b.entities[id].name); else if (!same(a.entities[id], b.entities[id])) d.changed.push(b.entities[id].name);
  for (const id in a.entities) if (!b.entities[id]) d.removed.push(a.entities[id].name);
  d.orderChanged = !same(a.roots, b.roots);
  d.total = d.added.length + d.removed.length + d.changed.length + d.settings.length + (d.orderChanged ? 1 : 0);
  return d;
}

export function aiPrompt(code) {
  return `これは MASSIVE ENGINE STUDIO のシーンコードです。
【形式】JSON。entities は1件=1オブジェクト。position は [x,y,z]（m、Yが上）、rotation は度、scale は倍率。parent は親の id（なければ null）。components は ${COMPONENT_TYPES.join(' / ')}。
Animation コンポーネントは { items: [{ kind, speed, amount, enabled }] }、kind は ${ANIMATION_KIND_IDS.join(' / ')}、speed と amount は 0〜3。
Audio コンポーネントは { asset, builtin, volume, loop, repeatInterval, pitch, playOnStart, spatial }、builtin は音源ファイルなしで鳴る内蔵音で ${SOUND_KIND_IDS.join(' / ')} / null（asset があればそちら優先）、volume は 0〜1、repeatInterval は繰り返し間隔の秒（0=なし、loop と併用）、pitch は 0.5〜2。
Terrain コンポーネントは置ける地形で { size, resolution, heights, brush: { mode, radius, strength, targetHeight } }、heights は (resolution+1) の2乗個の数値（行=z、列=x、-size/2 から +size/2）、brush.mode は ${TERRAIN_BRUSH_MODE_IDS.join(' / ')}。heights の個数を変えるときは resolution と合わせること。\nRules コンポーネントはコードなしの決まりで { items: [{ trigger, action, target, value, text, sound, seconds, distance, repeat, enabled }] }、trigger は ${RULE_TRIGGER_IDS.join(' / ')}、action は ${RULE_ACTION_IDS.join(' / ')}、target は対象の id（null = 自分）、text の {score} は今の点に置き換わる。\nFogVolume コンポーネントは局所霧で { shape, density, color, softness }、shape は sphere / box、density と softness は 0〜1、大きさは entity の scale。\nenvironment の空・雲・霧・雨は sky.atmosphere { enabled, scattering, haze, hazeNear, hazeFar, redness }、cloud { enabled, coverage, high, low, storm, windDirection, windSpeed, seed, baseHeight, thickness, shadowStrength, quality, override }、fog.volumetric { enabled, strength, godrayStrength, quality }、rain { enabled, rate, speed, streakLength, windDirection, windStrength, splash, puddleCoverage, wetness, dryTime, seed, quality, override }、snowAccumulation { enabled, amount, color }。quality は low / medium / high。cloud/rain の override が true の間は天気プリセットが数値を上書きしない。\nenvironment.weather は昼夜と天気のプリセットで { enabled, timeOfDay, kind, strength, animateTime }、timeOfDay は ${TIME_OF_DAY_IDS.join(' / ')}、kind は ${WEATHER_KIND_IDS.join(' / ')}、strength は 0〜2、enabled の間は空・霧・昼夜がプリセット優先になる。\nenvironment.light.sun は { mode: time/manual, azimuthDeg: -180〜180（0=-Z, +90=+X）, elevationDeg: -10〜90, link: 空・霧・環境光を太陽へ連動, discEnabled, discSizeDeg: 0.2〜30, glow: 0〜4 }。environment.light.shadow は { softness: 0〜4, darkness: 0〜1 }、environment.light.ao は { enabled, strength: 0〜3, radius: 0.05〜5 }。environment.post.toneMapping は { enabled, mode: aces/reinhard/filmic, exposure: 0〜16 }、environment.post.bloom は { enabled, threshold: 0〜10, intensity: 0〜5, iterations: 1〜6, softKnee: 0〜1, radius: 0〜8 }。天気プリセット(weather.enabled)中は太陽の手動指定と連動は使われない。\nenvironment.post のカメラ仕上げは味付け（post.enabled）とは独立に効く: antialias { enabled, mode: fxaa/msaa/both, samples: 1〜16 の整数, strength: 0〜2 }、depthOfField { enabled, focusDistance: 焦点距離m, focusRange: 焦点範囲m, aperture: 絞りF値, focalLength: レンズ焦点距離mm, maxBlur: 最大ぼかしpx }、motionBlur { enabled, strength: 0〜2, shutter: 0〜2, samples: 1〜64 の整数 }、vignette { enabled, strength: 0〜2, radius: 0〜2, softness: 0〜2 }、colorGrade { enabled, preset: custom/natural/warm/cool/vivid/mono, saturation: 0〜4, contrast: 0〜4, temperature: -2〜2, tint: -2〜2 }。colorGrade の preset は数値の目安で、実際の見た目は saturation 等の数値で決まる。\nLight の kind は directional / point / spot。spot は angle(外側の半角 1〜80度) と penumbra(0〜1) を持ち、向きはオブジェクトの前方(-Z)。castShadow の影は点光源2灯・スポット2灯まで。\nScreenUI コンポーネントは画面に重ねるUI 1個で { kind, text, anchor, x, y, width, height, fontSize, color, background, opacity, value, enabled }、kind は ${SCREEN_UI_KIND_IDS.join(' / ')}、anchor は ${SCREEN_UI_ANCHORS.map(a => a[0]).join(' / ')}、x/y は基準点からの px、value はバーの割合 0〜1。
【変えてよい】名前・位置・回転・スケール・色などの値、エンティティの追加と削除。追加するときは id を重複させない。
【変えない】format と version、既存の id、アセット参照。コメントは書かない。
【返し方】シーン全体を省略せず、\`\`\`json のコードブロック1つで返す。
【やってほしいこと】（ここに書く）

\`\`\`json
${code}
\`\`\``;
}
