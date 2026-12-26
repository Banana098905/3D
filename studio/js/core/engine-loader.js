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
let loaded = null;

export const ENGINE_CANDIDATES = [
/*CANDIDATES:BEGIN*/
  { kind: 'vendor', label: 'studio/vendor/massive-engine-src/index.js（Studio 同梱のソース）', url: new URL('../../vendor/massive-engine-src/index.js', import.meta.url).href },
  { kind: 'esm', label: 'massive-engine.mjs（ビルド済み ESM）', url: new URL('../../../massive-engine.mjs', import.meta.url).href },
  { kind: 'src', label: 'src/index.js（ソース直読み）', url: new URL('../../../src/index.js', import.meta.url).href }
/*CANDIDATES:END*/
];

export async function loadEngine() {
  if (loaded) return loaded;
  const errors = [];
  for (const c of ENGINE_CANDIDATES) {
    try {
      const mod = await import(/* @vite-ignore */ c.url);
      const version = mod.version || (mod.default && mod.default.version);
      if (!version || !String(version).startsWith('3.')) { errors.push('[' + c.kind + '] ' + c.url + ' : バージョン ' + version + '（3.x が必要。古いビルドが残っている可能性）'); continue; }
      if (typeof mod.StreamingWorld !== 'function' || typeof mod.RigidBodyWorld !== 'function') { errors.push('[' + c.kind + '] ' + c.url + ' : StreamingWorld / RigidBodyWorld がありません'); continue; }
      loaded = { ME: mod, url: c.url, version, kind: c.kind, label: c.label }; return loaded;
    } catch (e) { errors.push('[' + c.kind + '] ' + c.url + ' : ' + (e && e.message ? e.message : e)); }
  }
  const err = new Error('MASSIVE ENGINE 3.x を読み込めませんでした。試した経路:\n' + errors.join('\n') +
    '\n\n対処（いずれか 1 つ）:\n  1. リポジトリ直下に 3.x の src/ を公開する（ビルド不要）\n  2. リポジトリ直下で `npm install && npm run build` を実行し、生成された massive-engine.mjs を公開する（既存サイトの massive-engine.js / .mjs が 3.0 に置き換わる点に注意）\n  3. 「エンジン同梱版 overlay」を使い、studio/vendor/massive-engine-src/ を配置する\n詳細: docs/DEPLOY.md / docs/STUDIO_DEPLOY.md');
  err.details = errors; throw err;
}

/** 読み込み済みのエンジン名前空間（loadEngine() 完了後に使う）。 */
export function ME() { if (!loaded) throw new Error('エンジンが未ロードです。先に loadEngine() を await してください。'); return loaded.ME; }
/** { url, version, kind: 'esm'|'src'|'vendor', label } */
export function engineInfo() { return loaded ? { url: loaded.url, version: loaded.version, kind: loaded.kind, label: loaded.label } : null; }
