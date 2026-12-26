/*
 * プロジェクトの入出力。
 *  - ZIP: project.json + assets/<assetId>/<ファイル名>（無圧縮 ZIP。Studio で再読み込みできる）
 *  - シーン JSON: Studio 形式（再読み込み可）/ エンジン形式（MASSIVE ENGINE の loadScene() 用。Studio 専用データは含まない）
 *  - Web プレイヤー: index.html + project.json + assets + 必要な JS モジュール一式（静的ホスティングに置くだけで動く）
 */
import { ZipWriter, readZip } from '../core/zip.js';
import { download, sanitizeFileName, uid, clone, extOf } from '../core/util.js';
import { PROJECT_FORMAT, SCENE_FORMAT, FORMAT_VERSION } from '../core/document.js';
import { ME } from './engine-info.js';

function projectForExport(studio) {
  if (studio.viewport) studio.viewport.storeCameraInScene();
  const p = clone(studio.project); p.engineVersion = studio.engineVersion; p.exportedAt = Date.now(); return p;
}
const assetPath = a => 'assets/' + a.id + '/' + sanitizeFileName(a.name);

export async function exportProjectZip(studio) {
  const p = projectForExport(studio), z = new ZipWriter();
  await z.add('project.json', JSON.stringify(p, null, 1));
  for (const a of Object.values(p.assets)) if (a.storage === 'blob') { const b = studio.assets.blob(a.id); if (b) await z.add(assetPath(a), b); else studio.log.warn('アセット「' + a.name + '」の実データが無いためスキップしました。', 'export'); }
  const blob = z.finish(); download(sanitizeFileName(p.name) + '.massive-studio.zip', blob); studio.log.info('ZIP をエクスポートしました（' + (blob.size / 1048576).toFixed(2) + ' MB）。', 'export'); return blob;
}

export function exportSceneJSON(studio) {
  const sc = studio.scene, used = new Set();
  for (const e of Object.values(sc.entities)) { const C = e.components; if (C.Mesh && C.Mesh.asset) used.add(C.Mesh.asset); if (C.Material && C.Material.asset) used.add(C.Material.asset); if (C.Material && C.Material.props.map) used.add(C.Material.props.map); if (C.Material && C.Material.props.normalMap) used.add(C.Material.props.normalMap); if (C.Scripts) C.Scripts.items.forEach(i => used.add(i.script)); if (C.Audio && C.Audio.asset) used.add(C.Audio.asset); if (C.Collider && C.Collider.physMaterial) used.add(C.Collider.physMaterial); }
  const assets = {}; for (const id of used) { const a = studio.project.assets[id]; if (a) assets[id] = a.storage === 'inline' ? clone(a) : Object.assign(clone(a), { note: 'バイナリはシーン JSON に含まれません（ZIP エクスポートを使用）' }); }
  const data = { format: SCENE_FORMAT, version: FORMAT_VERSION, scene: clone(sc), assets };
  download(sanitizeFileName(sc.name) + '.scene.json', JSON.stringify(data, null, 1), 'application/json'); studio.log.info('シーン JSON を出力しました。', 'export');
}

export function exportEngineSceneJSON(studio) {
  const inst = studio.viewport && studio.viewport.instance; if (!inst) throw new Error('ビューポートが未初期化です。');
  const r = ME().serializeScene(inst.root);
  download(sanitizeFileName(studio.scene.name) + '.engine-scene.json', JSON.stringify(r.json || r), 'application/json');
  for (const w of r.warnings || []) studio.log.warn('エンジンシーン出力: ' + w, 'export');
  studio.log.info('エンジン形式のシーン JSON を出力しました（Studio 固有のデータ・地形・物理設定は含みません）。', 'export');
}

export async function importProjectFile(studio, file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.zip')) {
    const z = await readZip(await file.arrayBuffer()); const txt = await z.text('project.json'); if (!txt) throw new Error('project.json が見つかりません（Studio のプロジェクト ZIP ではありません）。');
    const p = JSON.parse(txt); checkProject(p); const blobs = new Map();
    for (const a of Object.values(p.assets)) if (a.storage === 'blob') {
      const key = z.names.find(n => n.startsWith('assets/' + a.id + '/')); if (!key) { studio.log.warn('アセット「' + a.name + '」のデータが ZIP にありません。', 'import'); continue; }
      blobs.set(a.id, new Blob([await z.get(key)], { type: a.mime || '' })); studio.assets.dirty.add(a.id);
    }
    p.id = uid('p'); p.name = p.name + ' (imported)'; studio._attach(p, blobs); for (const id of blobs.keys()) studio.assets.dirty.add(id);
    studio.dirty = true; studio.emit('dirty'); studio.log.info('「' + p.name + '」をインポートしました。', 'import'); return;
  }
  const j = JSON.parse(await file.text());
  if (j.format === PROJECT_FORMAT) { checkProject(j); j.id = uid('p'); studio._attach(j, new Map()); studio.dirty = true; studio.emit('dirty'); return; }
  if (j.format === SCENE_FORMAT) {
    const sc = j.scene; sc.id = uid('s'); for (const id in j.assets || {}) if (!studio.project.assets[id]) studio.project.assets[id] = j.assets[id];
    studio.project.scenes[sc.id] = sc; studio.project.sceneOrder.push(sc.id); studio.markDirty(); studio.emit('project'); studio.openScene(sc.id); studio.log.info('シーン「' + sc.name + '」をインポートしました。', 'import'); return;
  }
  throw new Error('未対応の JSON です（format: ' + j.format + '）。');
}
function checkProject(p) {
  if (p.format !== PROJECT_FORMAT) throw new Error('Studio のプロジェクトではありません。');
  if (p.version > FORMAT_VERSION) throw new Error('新しい形式（v' + p.version + '）のプロジェクトです。Studio を更新してください。');
  if (!p.scenes || !p.sceneOrder || !p.sceneOrder.length) throw new Error('プロジェクトにシーンがありません。');
  p.assets = p.assets || {}; p.folders = p.folders || []; p.settings = p.settings || {};
}

/* ---------------- Web プレイヤー出力 ---------------- */
const IMPORT_RE = /(?:^|[^\w$.])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|[^\w$.])import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
async function crawl(entryUrl, out) {
  if (out.has(entryUrl)) return; const r = await fetch(entryUrl); if (!r.ok) throw new Error(entryUrl + ' を取得できません (' + r.status + ')'); const text = await r.text(); out.set(entryUrl, text);
  let m; IMPORT_RE.lastIndex = 0; const deps = [];
  while ((m = IMPORT_RE.exec(text))) { const spec = m[1] || m[2] || m[3]; if (spec && (spec.startsWith('.') || spec.startsWith('/'))) deps.push(new URL(spec, entryUrl).href); }
  for (const d of deps) await crawl(d, out);
}

/** fromDir（サイトルートからの相対ディレクトリ）から toPath（サイトルートからの相対パス）への相対パス。 */
function relPath(fromDir, toPath) {
  const a = fromDir.split('/').filter(Boolean), b = toPath.split('/'); let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return '../'.repeat(a.length - i) + b.slice(i).join('/');
}

/**
 * Web プレイヤー出力（ZIP）。収録するもの:
 *   index.html / project.json / assets/…        プレイヤー本体とプロジェクト
 *   studio/js/…                                  実行に必要な Studio のモジュール（player-main.js から import をたどって収集）
 *   エンジン（Studio が実際に読み込んだ経路の分だけ）
 *     esm    → massive-engine.mjs（1 ファイル）
 *     src    → src/**（index.js から import をたどって収集。src/generated/ のワーカーソースを含む）
 *     vendor → studio/vendor/massive-engine-src/**（同上）
 *   web-player-manifest.json / README.txt / .nojekyll
 * 収録した engine-loader.js は候補を「使った 1 経路だけ」に書き換える（存在しない経路への 404 を出さない・別バージョンを拾わない）。
 */
export async function exportWebPlayer(studio) {
  const siteRoot = new URL('../../../', import.meta.url).href, files = new Map(), info = studio.engineInfo();
  if (!info) throw new Error('エンジンが読み込まれていません。');
  await crawl(new URL('../runtime/player-main.js', import.meta.url).href, files);
  if (info.kind === 'esm') { const r = await fetch(info.url); if (!r.ok) throw new Error('massive-engine.mjs を取得できません (' + r.status + ')'); files.set(info.url, await r.text()); }
  else await crawl(info.url, files);

  // 相対パスへ変換（サイトルート外は拒否）
  const rel = new Map();
  for (const [url, text] of files) { if (!url.startsWith(siteRoot)) throw new Error('サイトルート外のファイルが含まれています: ' + url); rel.set(url.slice(siteRoot.length), text); }

  // 収録内容の事前検査: 欠けているとプレイヤーが起動しないファイル
  const need = ['studio/js/runtime/player-main.js', 'studio/js/runtime/play-session.js', 'studio/js/runtime/script-worker.js', 'studio/js/core/engine-loader.js'];
  const enginePath = info.url.slice(siteRoot.length), engineEntryDir = enginePath.slice(0, enginePath.lastIndexOf('/') + 1);
  need.push(enginePath);
  if (info.kind !== 'esm') need.push(engineEntryDir + 'generated/worker-source.js', engineEntryDir + 'generated/terrain-worker-source.js');
  const missing = need.filter(p => !rel.has(p));
  if (missing.length) throw new Error('Web プレイヤーに必要なファイルを収集できませんでした:\n' + missing.join('\n') + '\n（エンジンの配置を確認してください: docs/STUDIO_DEPLOY.md）');

  // engine-loader.js を、実際に使った 1 経路だけに書き換える
  const LOADER = 'studio/js/core/engine-loader.js', B = '/*CANDIDATES:BEGIN*/', E = '/*CANDIDATES:END*/';
  let loaderText = rel.get(LOADER), rewritten = false;
  const bi = loaderText.indexOf(B), ei = loaderText.indexOf(E);
  if (bi >= 0 && ei > bi) {
    const entry = '\n  { kind: ' + JSON.stringify(info.kind) + ', label: ' + JSON.stringify(info.label) + ', url: new URL(' + JSON.stringify(relPath('studio/js/core', enginePath)) + ', import.meta.url).href }\n';
    loaderText = loaderText.slice(0, bi + B.length) + entry + loaderText.slice(ei); rel.set(LOADER, loaderText); rewritten = true;
  } else studio.log.warn('engine-loader.js の候補マーカーが見つからないため、全経路を残したまま収録します（動作には影響しませんが 404 が出ることがあります）。', 'export');

  const z = new ZipWriter(), p = projectForExport(studio);
  p.settings.startScene = studio.scene.id;
  for (const [path, text] of rel) await z.add(path, text);
  await z.add('project.json', JSON.stringify(p));
  let assetCount = 0; for (const a of Object.values(p.assets)) if (a.storage === 'blob') { const b = studio.assets.blob(a.id); if (b) { await z.add(assetPath(a), b); assetCount++; } else studio.log.warn('アセット「' + a.name + '」の実データが無いため Web プレイヤーに収録できません。', 'export'); }
  const title = (p.settings.playerTitle || p.name).replace(/[<>&"]/g, '');
  await z.add('index.html', `<!doctype html>\n<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">\n<title>${title}</title>\n<style>html,body{margin:0;height:100%;background:${p.settings.playerBackground || '#000'};color:#fff;font-family:sans-serif}#game{position:fixed;inset:0}#start{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;font-size:22px;cursor:pointer;background:#000a;z-index:2;white-space:pre-wrap;text-align:center;padding:24px}</style></head>\n<body><div id="game"></div><div id="start">クリックして開始</div>\n<script type="module">import('./studio/js/runtime/player-main.js').then(m => m.boot(document.getElementById('game'), document.getElementById('start'), ${JSON.stringify({ showStats: !!p.settings.showStats })})).catch(e => { document.getElementById('start').textContent = '起動に失敗しました:\\n' + e.message; console.error(e); });</script>\n</body></html>\n`);
  await z.add('.nojekyll', '');
  const jsCount = rel.size;
  await z.add('web-player-manifest.json', JSON.stringify({ format: 'massive-engine-studio-web-player', version: 1, exportedAt: Date.now(), project: p.name, startScene: p.settings.startScene, engine: { kind: info.kind, version: info.version, entry: enginePath, loaderRewritten: rewritten }, moduleFiles: jsCount, assets: assetCount }, null, 1));
  const route = { esm: 'ビルド済み ESM（massive-engine.mjs）', src: 'ソース直読み（src/）', vendor: 'Studio 同梱のソース（studio/vendor/massive-engine-src/）' }[info.kind];
  await z.add('README.txt', [
    'MASSIVE ENGINE STUDIO で出力した Web プレイヤーです。', '',
    '■ 起動方法', '  HTTP(S) で配信して index.html を開いてください。', '  - GitHub Pages など静的ホスティングにそのまま置けます（.nojekyll 同梱）。', '  - ローカルなら、このフォルダで `npx serve .` や `python3 -m http.server` を実行して http://localhost:…/ を開く。',
    '  - file:// で index.html を直接開くことはできません（ES モジュールとアセット取得がブラウザに拒否されます）。',
    '  - .mjs / .js を JavaScript の MIME タイプ（text/javascript）で配信できるサーバーが必要です。', '',
    '■ 収録内容', '  index.html / project.json / assets/（アセット ' + assetCount + ' 個）', '  studio/js/（実行用モジュール）', '  エンジン: ' + route + '  ※ MASSIVE ENGINE ' + info.version + '（収録した JS ファイル合計 ' + jsCount + ' 個）',
    '  web-player-manifest.json（出力内容の記録）', '',
    '■ 含まれないもの', '  Studio のエディター本体（編集画面）。この ZIP は「実行用」で、Studio に読み込んで編集することはできません。', '  編集用のバックアップには、Studio の File > エクスポート（ZIP）を使ってください。', '',
    '■ 注意', '  エンジンは上記の 1 経路だけを使うように engine-loader.js を書き換えてあります。', '  エンジン（' + (info.kind === 'esm' ? 'massive-engine.mjs' : 'src/ または studio/vendor/…') + '）を別のバージョンに差し替えるときは、MASSIVE ENGINE 3.x であることを確認してください。', ''
  ].join('\n'));
  const blob = z.finish(); download(sanitizeFileName(p.name) + '.web-player.zip', blob);
  studio.log.info('Web プレイヤーを出力しました（エンジン経路: ' + info.kind + '、JS ' + jsCount + ' ファイル、アセット ' + assetCount + ' 個、' + (blob.size / 1048576).toFixed(2) + ' MB）。', 'export');
}
export { extOf };
