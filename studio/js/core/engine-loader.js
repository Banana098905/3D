/*
 * MASSIVE ENGINE の読み込み。Studio は次の 3 経路を vendor → esm → src の順に試し、最初に使えたものを採用する（同梱の検証済みコピーを最優先）。下の一覧は経路の説明。
 *
 *   esm    リポジトリ直下の massive-engine.mjs          … ビルド済みの ES モジュール（`npm run build` が生成。単一ファイルで高速）
 *   src    リポジトリ直下の src/index.js                … ソースの直読み（ビルド不要。約 76 ファイルを個別に取得）
 *   vendor studio/vendor/massive-engine-src/index.js     … Studio 同梱のソースの複製（「エンジン同梱版 overlay」にだけ含まれる。
 *                                                           既存サイトの src/ が古い・無い場合の保険。リポジトリ本体には存在しない）
 *
 * どの経路でも「MASSIVE ENGINE 3.x であること」を version と主要クラスの有無で確認する。
 * 既存サイトに残っている 1.x のビルド（massive-engine.mjs が 1.5.0 など）は version で弾き、次の経路へ進む（誤用しない）。
 * パスは import.meta.url（このファイル = studio/js/core/）からの相対。公開レイアウトは README / docs/DEPLOY.md を参照。
 *
 * ※ Web プレイヤー出力（editor/project-io.js）は、下の BEGIN〜END の間を「実際に使った 1 経路だけ」に書き換えて収録する。
 *    マーカー文字列を変更・削除しないこと。
 */
/*
 * 読み込み状態はモジュール内変数ではなく globalThis 上で共有する。
 * 版クエリの有無（engine-loader.js と engine-loader.js?v=…）や CDN／ブラウザ
 * キャッシュの混在でこのモジュールが二重に評価されると、loadEngine() を呼んだ
 * インスタンスだけ loaded が立ち、ME() を呼ぶ別インスタンスでは未ロード扱いに
 * なって「エンジンが未ロードです」で落ちる（2026-12-30 bootfix2 で実際に発生）。
 * Symbol.for のキーで共有すれば、どのインスタンスからでも同じ状態が見える。
 */
const SHARED_KEY = Symbol.for('massive-studio.engine-loader-state.v1');
const shared = globalThis[SHARED_KEY] || (globalThis[SHARED_KEY] = { loaded: null, loading: null });

/* エンジン更新直後にブラウザ／CDN の古いモジュールが混ざると、Studio だけ新しく
 * エンジンだけ古い状態で起動エラーになる（2026-12-28 sunAnglesFromVector 欠落）。
 * 対策: (1) 単一ファイルの esm を最優先（139 モジュールの部分キャッシュ混在を避け、読み込みも速い）
 *       (2) URL に版クエリを付けて古いキャッシュを回避
 *       (3) Studio が使う全 export の有無を検査し、欠けていたら次の経路へ進む */
export const ENGINE_BUILD = '2026-12-30-bootfix3';
const bust = u => u + '?v=' + ENGINE_BUILD;
export const REQUIRED_EXPORTS = ['AmbientLight', 'AtmosphereSky', 'BallSocketConstraint', 'CloudSystem', 'ConeConstraint', 'DayNightCycle', 'DirectionalLight', 'DistanceConstraint', 'FixedConstraint', 'FogSystem', 'FogVolumeSystem', 'GLTFAnimationPlayer', 'Geometry', 'Group', 'HingeConstraint', 'InstancedMesh', 'LocalFogVolume', 'Material', 'Mesh', 'ParticleSystem', 'PointLight', 'QUALITY_PRESETS', 'RainSystem', 'Ray', 'RealisticWater', 'SkySystem', 'SliderConstraint', 'SnowAccumulation', 'SpotLight', 'SpringConstraint', 'StreamingWorld', 'TerrainGenerator', 'Texture', 'WaterSystem', 'create', 'createGlassMaterial', 'createMirrorMaterial', 'decomposeNodeMatrix', 'parseGLTF', 'parseOBJ', 'serializeScene', 'sunAnglesFromTime', 'sunAnglesFromVector', 'sunLighting', 'sunVector'];
export const ENGINE_CANDIDATES = [
/*CANDIDATES:BEGIN*/
  { kind: 'esm', label: 'massive-engine.mjs（ビルド済み ESM）', url: new URL('../../../massive-engine.mjs', import.meta.url).href },
  { kind: 'vendor', label: 'studio/vendor/massive-engine-src/index.js（Studio 同梱のソース）', url: new URL('../../vendor/massive-engine-src/index.js', import.meta.url).href },
  { kind: 'src', label: 'src/index.js（ソース直読み）', url: new URL('../../../src/index.js', import.meta.url).href }
/*CANDIDATES:END*/
];

export async function loadEngine() {
  if (shared.loaded) return shared.loaded;
  if (shared.loading) return shared.loading; // 二重評価・並行呼び出しでも読み込みは1回だけ
  shared.loading = loadEngineOnce().catch(e => { shared.loading = null; throw e; });
  return shared.loading;
}

async function loadEngineOnce() {
  const errors = [];
  for (const c of ENGINE_CANDIDATES) {
    try {
      const mod = await import(/* @vite-ignore */ bust(c.url));
      const version = mod.version || (mod.default && mod.default.version);
      if (!version || !String(version).startsWith('3.')) { errors.push('[' + c.kind + '] ' + c.url + ' : バージョン ' + version + '（3.x が必要。古いビルドが残っている可能性）'); continue; }
      const missing = REQUIRED_EXPORTS.filter(k => mod[k] === undefined); if (missing.length) { errors.push('[' + c.kind + '] ' + c.url + ' : 必要な export が不足（古いキャッシュの可能性）: ' + missing.join(', ')); continue; }
      shared.loaded = { ME: mod, url: c.url, version, kind: c.kind, label: c.label }; return shared.loaded;
    } catch (e) { errors.push('[' + c.kind + '] ' + c.url + ' : ' + (e && e.message ? e.message : e)); }
  }
  const err = new Error('MASSIVE ENGINE 3.x を読み込めませんでした。試した経路:\n' + errors.join('\n') +
    '\n\n対処（いずれか 1 つ）:\n  1. リポジトリ直下に 3.x の src/ を公開する（ビルド不要）\n  2. リポジトリ直下で `npm install && npm run build` を実行し、生成された massive-engine.mjs を公開する（既存サイトの massive-engine.js / .mjs が 3.0 に置き換わる点に注意）\n  3. 「エンジン同梱版 overlay」を使い、studio/vendor/massive-engine-src/ を配置する\n詳細: docs/DEPLOY.md / docs/STUDIO_DEPLOY.md');
  err.details = errors; throw err;
}

/** 読み込み済みのエンジン名前空間（loadEngine() 完了後に使う）。 */
export function ME() { if (!shared.loaded) throw new Error('エンジンが未ロードです。先に loadEngine() を await してください。'); return shared.loaded.ME; }
/** { url, version, kind: 'esm'|'src'|'vendor', label } */
export function engineInfo() { return shared.loaded ? { url: shared.loaded.url, version: shared.loaded.version, kind: shared.loaded.kind, label: shared.loaded.label } : null; }
