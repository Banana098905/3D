/*
 * プロジェクトの入出力。
 *  - ZIP: project.json + assets/<assetId>/<ファイル名>（無圧縮 ZIP。Studio で再読み込みできる）
 *  - シーン JSON: Studio 形式（再読み込み可）/ エンジン形式（MASSIVE ENGINE の loadScene() 用。Studio 専用データは含まない）
 *  - Web プレイヤー: index.html + project.json + assets + 必要な JS モジュール一式（静的ホスティングに置くだけで動く）
 */
import { ZipWriter, readZip } from '../core/zip.js?v=2026-12-30-bootfix3';
import { download, sanitizeFileName, uid, clone, extOf } from '../core/util.js?v=2026-12-30-bootfix3';
import { PROJECT_FORMAT, SCENE_FORMAT, FORMAT_VERSION } from '../core/document.js?v=2026-12-30-bootfix3';
import { ME } from './engine-info.js?v=2026-12-30-bootfix3';
import { transformModule, buildStandaloneHtml, HTML_FORMAT, HTML_VERSION } from '../core/html-bundle.js?v=2026-12-30-bootfix3';
import { sceneToCode, parseHtmlExportData } from '../core/scene-code.js?v=2026-12-30-bootfix3';
import { collectUsedAssets, aiPackageFiles, buildManifest, qrSvg, preflightExport } from '../core/share-export.js?v=2026-12-30-bootfix3';
import { makeSnapshot, isSnapshot, verifySnapshot } from '../core/history-diff.js?v=2026-12-30-bootfix3';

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
  const sc = studio.scene, used = collectUsedAssets(sc);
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

/**
 * ファイルを開かずに読む（インポート・マージ・比較用）。
 * 戻り値 { kind:'project', project, blobs:Map } | { kind:'scene', scene, assets }
 * HTML 内のコードは実行せず、埋め込み JSON だけを読む。
 */
export async function parseProjectFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.html') || name.endsWith('.htm')) {
    const data = parseHtmlExportData(await file.text());
    const p = data.project; checkProject(p);
    const blobs = new Map();
    for (const [id, a] of Object.entries(data.assets || {})) {
      if (!a || typeof a.data !== 'string') continue;
      const bin = atob(a.data), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      blobs.set(id, new Blob([bytes], { type: a.mime || '' }));
    }
    return { kind: 'project', project: p, blobs, source: 'html' };
  }
  if (name.endsWith('.zip')) {
    const z = await readZip(await file.arrayBuffer()); const txt = await z.text('project.json'); if (!txt) throw new Error('project.json が見つかりません（Studio のプロジェクト ZIP ではありません）。');
    const p = JSON.parse(txt); checkProject(p); const blobs = new Map(), missing = [];
    for (const a of Object.values(p.assets)) if (a.storage === 'blob') {
      const key = z.names.find(n => n.startsWith('assets/' + a.id + '/')); if (!key) { missing.push(a.name); continue; }
      blobs.set(a.id, new Blob([await z.get(key)], { type: a.mime || '' }));
    }
    return { kind: 'project', project: p, blobs, missing, source: 'zip' };
  }
  const j = JSON.parse(await file.text());
  if (isSnapshot(j)) {
    const v = verifySnapshot(j); if (!v.ok) throw new Error('スナップショットが壊れています: ' + v.reason);
    checkProject(j.project);
    return { kind: 'project', project: j.project, blobs: new Map(), source: 'snapshot', snapshot: j };
  }
  if (j.format === PROJECT_FORMAT) { checkProject(j); return { kind: 'project', project: j, blobs: new Map(), source: 'json' }; }
  if (j.format === SCENE_FORMAT) return { kind: 'scene', scene: j.scene, assets: j.assets || {}, source: 'scene-json' };
  throw new Error('未対応の JSON です（format: ' + j.format + '）。');
}

export async function importProjectFile(studio, file) {
  const parsed = await parseProjectFile(file);
  if (parsed.kind === 'scene') {
    const sc = parsed.scene; sc.id = uid('s'); for (const id in parsed.assets) if (!studio.project.assets[id]) studio.project.assets[id] = parsed.assets[id];
    studio.project.scenes[sc.id] = sc; studio.project.sceneOrder.push(sc.id); studio.markDirty(); studio.emit('project'); studio.openScene(sc.id); studio.log.info('シーン「' + sc.name + '」をインポートしました。', 'import'); return;
  }
  const p = parsed.project, blobs = parsed.blobs;
  for (const n of parsed.missing || []) studio.log.warn('アセット「' + n + '」のデータが ZIP にありません。', 'import');
  p.id = uid('p'); p.name = p.name + ' (imported)'; studio._attach(p, blobs);
  for (const id of blobs.keys()) studio.assets.dirty.add(id);
  studio.dirty = true; studio.emit('dirty');
  studio.log.info('「' + p.name + '」をインポートしました（アセット ' + blobs.size + ' 個）。', 'import');
}

function checkProject(p) {
  if (p.format !== PROJECT_FORMAT) throw new Error('Studio のプロジェクトではありません。');
  if (p.version > FORMAT_VERSION) throw new Error('新しい形式（v' + p.version + '）のプロジェクトです。Studio を更新してください。');
  if (!p.scenes || !p.sceneOrder || !p.sceneOrder.length) throw new Error('プロジェクトにシーンがありません。');
  p.assets = p.assets || {}; p.folders = p.folders || []; p.settings = p.settings || {};
}

/* ---------------- Web プレイヤー出力 ---------------- */
const IMPORT_RE = /(?:^|[^\w$.])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|[^\w$.])import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
const stripQuery = u => { const x = new URL(u); x.search = ''; x.hash = ''; return x.href; };
async function crawl(entryUrlRaw, out) {
  const entryUrl = stripQuery(entryUrlRaw); // 版クエリ付き import でも同じファイルとして収集する
  if (out.has(entryUrl)) return; const r = await fetch(entryUrl); if (!r.ok) throw new Error(entryUrl + ' を取得できません (' + r.status + ')'); const text = await r.text(); out.set(entryUrl, text);
  let m; IMPORT_RE.lastIndex = 0; const deps = [];
  while ((m = IMPORT_RE.exec(text))) { const spec = m[1] || m[2] || m[3]; if (spec && (spec.startsWith('.') || spec.startsWith('/'))) deps.push(stripQuery(new URL(spec, entryUrl).href)); }
  for (const d of deps) await crawl(d, out);
}

/** fromDir（サイトルートからの相対ディレクトリ）から toPath（サイトルートからの相対パス）への相対パス。 */
function relPath(fromDir, toPath) {
  const a = fromDir.split('/').filter(Boolean), b = toPath.split('/'); let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return '../'.repeat(a.length - i) + b.slice(i).join('/');
}

/* ---------------- 単体 HTML 出力 ---------------- */
const ENGINE_KEY = '__engine__';
const ENGINE_LOADER_STUB = [
  'const __ns = __require(' + JSON.stringify(ENGINE_KEY) + ');',
  'function ME() { return __ns; }',
  'async function loadEngine() { return { ME: __ns, version: __ns.version, kind: "embedded", label: "単体 HTML 埋め込みエンジン", url: "" }; }',
  'function engineInfo() { return { ME: __ns, version: __ns.version, kind: "embedded", label: "単体 HTML 埋め込みエンジン", url: "" }; }',
  'exports.ME = ME; exports.loadEngine = loadEngine; exports.engineInfo = engineInfo;',
  'exports.ENGINE_CANDIDATES = [];'
].join('\n');

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * 単体 HTML 出力。エンジンとランタイム、プロジェクト、アセット（base64）を
 * 1 ファイルに埋め込む。開くとクリックでシーンが実行でき、Studio の
 * File > インポート（.html）やコード取り込みで戻すこともできる。
 */
export async function buildHtmlExport(studio) {
  const info = studio.engineInfo();
  if (!info) throw new Error('エンジンが読み込まれていません。');
  const studioRoot = new URL('../../', import.meta.url).href;
  const keyOf = urlRaw => { const url = stripQuery(urlRaw); return url.startsWith(studioRoot) ? url.slice(studioRoot.length) : url; };

  // ランタイムモジュールを import からたどって収集（engine-loader は埋め込み用スタブに差し替え）
  const files = new Map();
  await crawl(new URL('../runtime/play-session.js', import.meta.url).href, files);
  await crawl(new URL('../core/assets.js', import.meta.url).href, files);
  const loaderUrl = stripQuery(new URL('../core/engine-loader.js', import.meta.url).href);
  const modules = [];
  for (const [url, text] of files) {
    if (url === loaderUrl) { modules.push({ key: keyOf(url), code: ENGINE_LOADER_STUB }); continue; }
    const { code } = transformModule(text, spec => keyOf(new URL(spec, url).href));
    modules.push({ key: keyOf(url), code });
  }

  // エンジン単一ファイル（esm 経路ならそれ自体、そうでなければ同梱 dist）
  const engineUrl = info.kind === 'esm' ? info.url : new URL('../../vendor/massive-engine-dist/massive-engine.mjs', import.meta.url).href;
  const er = await fetch(engineUrl);
  if (!er.ok) throw new Error('エンジン単一ファイルを取得できません (' + er.status + '): ' + engineUrl);
  const engine = transformModule(await er.text(), spec => { throw new Error('エンジン単一ファイルに import が含まれています: ' + spec); });
  if (!/exports|defineProperties\(exports/.test(engine.code)) throw new Error('エンジン単一ファイルの export を変換できませんでした。');
  modules.unshift({ key: ENGINE_KEY, code: engine.code });

  const p = projectForExport(studio);
  p.settings.startScene = studio.scene.id;
  const assets = {};
  for (const a of Object.values(p.assets)) if (a.storage === 'blob') {
    const b = studio.assets.blob(a.id);
    if (b) assets[a.id] = { name: a.name, mime: a.mime || '', data: await blobToBase64(b) };
    else studio.log.warn('アセット「' + a.name + '」の実データが無いため単体 HTML に収録できません。', 'export');
  }
  const data = { format: HTML_FORMAT, version: HTML_VERSION, exportedAt: Date.now(), project: p, assets, sceneCode: sceneToCode(studio.scene) };
  const boot = [
    'const __data = JSON.parse(document.getElementById("massive-studio-scene-data").textContent);',
    'const __start = document.getElementById("start"), __game = document.getElementById("game");',
    'try {',
    '  const AssetLibrary = __require("js/core/assets.js").AssetLibrary;',
    '  const PlaySession = __require("js/runtime/play-session.js").PlaySession;',
    '  __start.addEventListener("click", async () => {',
    '    try {',
    '      const blobs = new Map();',
    '      for (const [id, a] of Object.entries(__data.assets || {})) {',
    '        const bin = atob(a.data), bytes = new Uint8Array(bin.length);',
    '        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);',
    '        blobs.set(id, new Blob([bytes], { type: a.mime || "" }));',
    '      }',
    '      const assets = new AssetLibrary(); assets.setProject(__data.project, blobs);',
    '      __start.remove();',
    '      const session = new PlaySession({ container: __game, project: __data.project,',
    '        sceneId: __data.project.settings.startScene || __data.project.sceneOrder[0], assets, standalone: true,',
    '        onLog: (lv, t, s) => (console[lv === "info" ? "log" : lv] || console.log)("[" + s + "] " + t) });',
    '      await session.start(); window.massivePlayer = session;',
    '    } catch (e) { __start.textContent = "起動に失敗しました:\\n" + e.message; console.error(e); }',
    '  }, { once: true });',
    '} catch (e) { __start.textContent = "起動に失敗しました:\\n" + e.message; console.error(e); }'
  ].join('\n');
  const html = buildStandaloneHtml({
    title: p.settings.playerTitle || p.name,
    background: p.settings.playerBackground || '#000',
    description: p.settings.playerDescription || '',
    helpText: p.settings.playerHelpText || '',
    data, modules, boot
  });
  return { html, moduleCount: modules.length, assetCount: Object.keys(assets).length, project: p };
}

export async function exportHtml(studio) {
  const { html, moduleCount, assetCount, project } = await buildHtmlExport(studio);
  download(sanitizeFileName(project.name) + '.html', html, 'text/html');
  studio.log.info('単体 HTML を出力しました（モジュール ' + moduleCount + ' 個、アセット ' + assetCount + ' 個、' + (new Blob([html]).size / 1048576).toFixed(2) + ' MB）。', 'export');
  return html;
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
  for (const [urlRaw, text] of files) { const url = stripQuery(urlRaw); if (!url.startsWith(siteRoot)) throw new Error('サイトルート外のファイルが含まれています: ' + url); rel.set(url.slice(siteRoot.length), text); }

  // 収録内容の事前検査: 欠けているとプレイヤーが起動しないファイル
  const need = ['studio/js/runtime/player-main.js', 'studio/js/runtime/play-session.js', 'studio/js/runtime/script-worker.js', 'studio/js/core/engine-loader.js'];
  const enginePath = stripQuery(info.url).slice(siteRoot.length), engineEntryDir = enginePath.slice(0, enginePath.lastIndexOf('/') + 1);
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
/* ---------------- 共有・AI・スナップショット書き出し ---------------- */
/** プロジェクト JSON（アセット実データは含まない。再読み込み可）。 */
export function exportProjectJSON(studio) {
  const p = projectForExport(studio);
  download(sanitizeFileName(p.name) + '.project.json', JSON.stringify(p, null, 1), 'application/json');
  studio.log.info('プロジェクト JSON を出力しました（バイナリアセットは含みません。完全な控えは ZIP を使ってください）。', 'export');
  return p;
}

/** AI へ渡すパッケージ（ZIP）: PROMPT.md + scene.code.json + README。 */
export async function exportAiPackage(studio, { instruction = '' } = {}) {
  const z = new ZipWriter();
  const files = aiPackageFiles(studio.scene, { project: studio.project, instruction });
  for (const f of files) await z.add(f.path, f.text);
  const blob = z.finish();
  download(sanitizeFileName(studio.scene.name) + '.ai-package.zip', blob);
  studio.log.info('AI へ渡すパッケージを出力しました（PROMPT.md を AI に貼ってください）。', 'export');
  return blob;
}

/** スナップショットをファイルへ（版の控え。File > インポートで戻せる）。 */
export function exportSnapshotFile(studio, { label = '', author = '' } = {}) {
  const snap = makeSnapshot(projectForExport(studio), { label: label || studio.project.name + ' の控え', author });
  download(sanitizeFileName(studio.project.name) + '.snapshot.json', JSON.stringify(snap, null, 1), 'application/json');
  studio.log.info('スナップショット「' + snap.label + '」を出力しました（バイナリアセットは含みません）。', 'export');
  return snap;
}

/**
 * 共有パッケージ（ZIP）: 遊べる単体 HTML + 編集用 project.json + アセット +
 * README + manifest（中身の記録）。公開先 URL を渡すと QR（SVG）も入れる。
 * URL が QR 容量（213 バイト）を超える場合は QR を入れず理由をログに出す。
 */
export async function exportSharePackage(studio, { url = '' } = {}) {
  const pre = preflightExport(studio.project, studio.scene.id, { blobIds: Array.from(studio.assets.blobs.keys()) });
  for (const i of pre.issues) if (i.level !== 'info') studio.log.warn('書き出し前検査: ' + i.message, 'export');
  const { html, project: p } = await buildHtmlExport(studio);
  const z = new ZipWriter(), manifestFiles = [];
  const addText = async (path, text) => { await z.add(path, text); manifestFiles.push({ path, bytes: new TextEncoder().encode(text).length, text }); };
  await addText('index.html', html);
  await addText('project.json', JSON.stringify(p, null, 1));
  let assetCount = 0;
  for (const a of Object.values(p.assets)) if (a.storage === 'blob') {
    const b = studio.assets.blob(a.id);
    if (b) { await z.add(assetPath(a), b); manifestFiles.push({ path: assetPath(a), bytes: b.size, hash: null }); assetCount++; }
    else studio.log.warn('アセット「' + a.name + '」の実データが無いため共有パッケージに収録できません。', 'export');
  }
  let qrIncluded = false;
  if (url) {
    try { await addText('qr.svg', qrSvg(url)); qrIncluded = true; }
    catch (e) { studio.log.warn('QR を入れられませんでした: ' + e.message, 'export'); }
  }
  await addText('README.txt', [
    'MASSIVE ENGINE STUDIO 共有パッケージ', '',
    '■ 遊ぶ: index.html を開いてください（クリックで開始。サーバー不要）。',
    '■ 編集する: Studio の File > インポートで index.html か、この ZIP を選んでください。',
    url ? '■ 公開先: ' + url + (qrIncluded ? '（qr.svg がその QR です）' : '') : '■ 公開先 URL は未設定です。静的ホスティングに index.html を置くとリンクで渡せます。',
    '■ manifest.json は中身の記録です（ハッシュは変更検出用で署名ではありません）。', ''
  ].join('\n'));
  const manifest = buildManifest({ name: p.name, sceneName: studio.scene.name, url, files: manifestFiles });
  await z.add('manifest.json', JSON.stringify(manifest, null, 1));
  const blob = z.finish();
  download(sanitizeFileName(p.name) + '.share.zip', blob);
  studio.log.info('共有パッケージを出力しました（アセット ' + assetCount + ' 個、QR ' + (qrIncluded ? 'あり' : 'なし') + '、' + (blob.size / 1048576).toFixed(2) + ' MB）。', 'export');
  return { blob, manifest, preflight: pre, qrIncluded };
}

export { extOf };
