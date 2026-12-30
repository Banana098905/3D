/*
 * 共有パネル: 保存・書き出し・共有 / 遊べるリンクと QR / 見本 scene と作り方 /
 * スクリーンショットと動画 / AI へ渡す書き出し / 版の比較と復旧 /
 * 共同編集（ログ合流まで。リアルタイム通信は NOT IMPLEMENTED）/
 * 合体・くり抜き（NOT IMPLEMENTED 明記）・部品化の差分上書き。
 *
 * 統合フック（親が actions.js / app.js で配線する）:
 *   import { shareDialog, registerShareActions, openShareLinkIfPresent, startRecoveryAutosave } from '../ui/share-panel.js?v=2026-12-30-bootfix2';
 *   registerShareActions(app);            // file.share / file.screenshot / file.snapshot を登録
 *   await openShareLinkIfPresent(app);    // 起動直後: #massive-play=... があれば読み込んで Play
 *   startRecoveryAutosave(app.studio);    // 任意: 自動復旧スナップショット
 * メニューへは File に act('file.share') 等を足す。
 */
import { h, dialog, toast, confirmDialog } from './dom.js?v=2026-12-30-bootfix2';
import { download, sanitizeFileName, pickFiles, clone, uid, fmtDate } from '../core/util.js?v=2026-12-30-bootfix2';
import { FnCommand, SetPathCommand, GroupCommand } from '../core/commands.js?v=2026-12-30-bootfix2';
import { instantiatePrefabData, validateScene, createProject, siblingNames } from '../core/document.js?v=2026-12-30-bootfix2';
import { uniqueName } from '../core/util.js?v=2026-12-30-bootfix2';
import {
  exportProjectZip, exportSceneJSON, exportEngineSceneJSON, exportWebPlayer, exportHtml,
  exportProjectJSON, exportAiPackage, exportSnapshotFile, exportSharePackage, parseProjectFile
} from '../editor/project-io.js?v=2026-12-30-bootfix2';
import {
  preflightExport, buildShareLink, parseShareHash, decodeSharePayload, buildAiExportText,
  captureScreenshot, startVideoRecording, videoSupport, copyText, shareFileBase
} from '../core/share-export.js?v=2026-12-30-bootfix2';
import { drawQrToCanvas, qrSvg, qrCapacityBytes } from '../core/qr.js?v=2026-12-30-bootfix2';
import {
  SnapshotRing, makeSnapshot, verifySnapshot, diffProjects, summarizeDiff,
  threeWayMerge, makeOpLog, appendOp, mergeOpLogs, parseOpLog
} from '../core/history-diff.js?v=2026-12-30-bootfix2';
import {
  unionReport, planCommonMaterial, booleanOpStatus,
  capturePrefabOverrides, applyPrefabOverrides, diffPrefabInstance
} from '../core/parts-ops.js?v=2026-12-30-bootfix2';
import { SAMPLE_SCENES, MAKING_RECIPES, createSampleScene } from '../editor/templates.js?v=2026-12-30-bootfix2';

const row = (...c) => h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '8px 0', alignItems: 'center' } }, c);
const note = text => h('div.small.dim', { style: { whiteSpace: 'pre-wrap', margin: '6px 0' } }, text);
const head = text => h('h3', { style: { margin: '14px 0 4px' } }, text);
const mono = text => h('pre.small', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: '22vh', overflow: 'auto' } }, text);

function ring() {
  try { return new SnapshotRing(window.localStorage); } catch (_) { return new SnapshotRing(null); }
}
async function guard(fn, label) {
  try { return await fn(); }
  catch (e) { toast(label + 'に失敗: ' + e.message, 'error', 6000); return null; }
}
async function copyOrShow(text, box) {
  if (await copyText(text).catch(() => false)) { toast('コピーしました'); return; }
  if (box) { box.value = text; box.focus(); box.select(); }
  toast('自動コピーできません。選択した文字を手動でコピーしてください', 'error', 5000);
}

/** 見本 scene を新しいシーンとして追加して開く（既存は上書きしない）。 */
export function addSampleScene(studio, sampleId) {
  const sample = SAMPLE_SCENES.find(s => s.id === sampleId);
  if (!sample) throw new Error('未知の見本 scene です: ' + sampleId);
  const names = Object.values(studio.project.scenes).map(s => s.name);
  const scene = createSampleScene(sampleId, uniqueName(sample.title, n => names.includes(n)));
  studio.project.scenes[scene.id] = scene;
  studio.project.sceneOrder.push(scene.id);
  studio.markDirty(); studio.openScene(scene.id); studio.emit('project');
  return scene;
}

/**
 * 遊べるリンク（#massive-play=...）があれば読み込んで Play する。起動直後に呼ぶ。
 * 今開いているプロジェクトは置き換わるため、未保存の変更があるときは確認する。
 */
export async function openShareLinkIfPresent(app) {
  const payload = parseShareHash(window.location.hash);
  if (!payload) return false;
  const st = app.studio || app;
  let data;
  try { data = await decodeSharePayload(payload); }
  catch (e) { toast('遊べるリンクを開けません: ' + e.message, 'error', 6000); return false; }
  if (st.dirty && !await confirmDialog('遊べるリンクを開く', 'リンクのシーン「' + (data.name || '') + '」を開きます。今の未保存の変更は失われます。続けますか？', { okLabel: '開く' })) return false;
  const project = createProject(data.projectName || data.name || '共有シーン', 'empty');
  const scene = clone(data.scene);
  scene.id = uid('s');
  const warns = validateScene(scene, project.assets);
  for (const w of warns) st.log.warn('共有シーンの修復: ' + w, 'share');
  project.scenes = { [scene.id]: scene };
  project.sceneOrder = [scene.id];
  project.settings.startScene = scene.id;
  project.settings.playerTitle = data.name || project.name;
  st._attach(project, new Map());
  st.dirty = true; st.emit('dirty');
  try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch (_) { /* file:// 等 */ }
  toast('共有シーン「' + scene.name + '」を開きました');
  if (app.startPlay) await app.startPlay();
  return true;
}

/** 自動復旧スナップショット: 変更後しばらくして控えをリングへ保存する。戻り値は停止関数。 */
export function startRecoveryAutosave(studio, { delayMs = 60_000 } = {}) {
  let timer = null, stopped = false;
  const schedule = () => {
    if (stopped || timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (stopped || !studio.project || !studio.dirty) return;
      const snap = makeSnapshot(clone(studio.project), { label: '自動復旧 ' + fmtDate(Date.now()) });
      const r = ring().save(snap);
      if (!r.ok) studio.log.warn('自動復旧スナップショットを保存できません: ' + r.reason, 'share');
    }, delayMs);
  };
  const off1 = studio.on('change', schedule);
  const off2 = studio.on('dirty', schedule);
  return () => { stopped = true; clearTimeout(timer); if (off1) off1(); if (off2) off2(); };
}

export function registerShareActions(app) {
  const st = app.studio;
  st.registerAction({ id: 'file.share', label: '共有・書き出し・版…', group: 'File', run: () => shareDialog(app) });
  st.registerAction({ id: 'file.screenshot', label: 'スクリーンショットを保存（PNG）', group: 'File', run: () => saveScreenshot(app) });
  st.registerAction({ id: 'file.snapshot', label: 'スナップショットを取る（版の控え）', group: 'File', run: () => takeSnapshot(st) });
}

export function takeSnapshot(studio, label = '') {
  const snap = makeSnapshot(clone(studio.project), { label: label || studio.project.name + ' ' + fmtDate(Date.now()), author: studio.project.settings.shareAuthor || '' });
  const r = ring().save(snap);
  if (r.ok) toast('スナップショットを保存しました' + (r.dropped ? '（古い控え ' + r.dropped + ' 件を整理）' : ''));
  else toast('保存できません: ' + r.reason, 'error', 6000);
  return { snap, result: r };
}

export async function saveScreenshot(app, { overlay = false } = {}) {
  const st = app.studio || app;
  const session = app.session || null;
  const canvas = session && session.canvas ? session.canvas : st.viewport && st.viewport.canvas;
  const engine = session && session.engine ? session.engine : st.viewport && st.viewport.engine;
  if (!canvas) { toast('撮影できる画面がありません', 'error'); return null; }
  const blob = await guard(() => captureScreenshot(canvas, { engine, overlayCanvas: overlay && !session && st.viewport ? st.viewport.overlay : null }), 'スクリーンショット');
  if (!blob) return null;
  download(shareFileBase(st.scene.name) + '.png', blob);
  toast('スクリーンショットを保存しました');
  return blob;
}

export function shareDialog(app) {
  const st = app.studio || app;
  const session = () => app.session || null;
  const body = h('div');
  const state = {
    tab: 'export', link: '', hostedUrl: '', mergeBaseId: '', mergeTheirs: null,
    mergeStrategy: 'mine', mergePreview: null, recording: null, recordTimer: null, status: ''
  };
  const tabs = [
    ['export', '書き出し'], ['link', '遊べるリンクとQR'], ['capture', '撮影'],
    ['samples', '見本と作り方'], ['history', '版と復旧'], ['collab', '共同編集'], ['parts', '合体・部品']
  ];

  function render() {
    body.innerHTML = '';
    body.appendChild(row(tabs.map(([id, label]) => h('button' + (state.tab === id ? '.primary' : ''), {
      onclick: () => { state.tab = id; render(); }
    }, label))));
    if (state.status) body.appendChild(note(state.status));
    ({ export: renderExport, link: renderLink, capture: renderCapture, samples: renderSamples, history: renderHistory, collab: renderCollab, parts: renderParts }[state.tab])();
  }

  function renderExport() {
    const pre = preflightExport(st.project, st.scene.id, { blobIds: Array.from(st.assets.blobs.keys()) });
    body.append(head('書き出し前検査'),
      note('物 ' + pre.stats.entityCount + ' 個 / 参照アセット ' + pre.stats.usedAssets + ' 個（バイナリ ' + pre.stats.blobAssets + ' 個）/ プロジェクトJSON 約 ' + (pre.stats.projectJsonBytes / 1024).toFixed(0) + ' KB'),
      pre.issues.length ? mono(pre.issues.map(i => (i.level === 'error' ? '✕ ' : i.level === 'warn' ? '⚠ ' : 'ℹ ') + i.message).join('\n')) : note('問題は見つかりませんでした。'));
    const urlInput = h('input', { type: 'url', placeholder: '公開先URL（任意。QRも入れる）', style: { flex: '1', minWidth: '220px' } });
    urlInput.value = state.hostedUrl;
    body.append(head('渡し方を選ぶ'),
      row(
        h('button.primary', { onclick: () => guard(() => exportSharePackage(st, { url: urlInput.value.trim() }), '共有パッケージ') }, '共有パッケージ（ZIP）'),
        h('button', { onclick: () => guard(() => exportHtml(st), '単体HTML') }, '単体HTML（開くだけで遊べる）'),
        h('button', { onclick: () => guard(() => exportWebPlayer(st), 'Webプレイヤー') }, 'Webプレイヤー（ZIP）')),
      row(urlInput),
      row(
        h('button', { onclick: () => guard(() => exportProjectZip(st), 'ZIP') }, 'プロジェクトZIP（編集用・完全）'),
        h('button', { onclick: () => exportProjectJSON(st) }, 'プロジェクトJSON'),
        h('button', { onclick: () => exportSceneJSON(st) }, 'シーンJSON'),
        h('button', { onclick: () => guard(() => exportEngineSceneJSON(st), 'エンジン形式') }, 'エンジン形式JSON')),
      head('AI へ渡す'),
      row(
        h('button', { onclick: async () => { const box = body.querySelector('textarea'); await copyOrShow(buildAiExportText(st.scene, { project: st.project }), box); } }, 'AIに渡す用にコピー'),
        h('button', { onclick: () => guard(() => exportAiPackage(st), 'AIパッケージ') }, 'AIパッケージ（ZIP）')),
      h('textarea', { 'aria-label': 'コピー用', style: { width: '100%', height: '60px' } }),
      note('単体HTMLと共有パッケージはアセット込み。プロジェクトJSON・シーンJSON・スナップショットはバイナリアセットを含みません。'));
  }

  function renderLink() {
    const box = h('textarea', { 'aria-label': '遊べるリンク', style: { width: '100%', height: '72px' }, readonly: true });
    box.value = state.link;
    const qrHost = h('div');
    const showQr = text => {
      qrHost.innerHTML = '';
      if (!text) return;
      try {
        const canvas = document.createElement('canvas');
        drawQrToCanvas(canvas, text, { scale: 6 });
        canvas.style.cssText = 'width:192px;height:192px;image-rendering:pixelated;background:#fff;padding:8px';
        qrHost.append(canvas, row(
          h('button', { onclick: () => canvas.toBlob(b => download('qr.png', b)) }, 'QRをPNGで保存'),
          h('button', { onclick: () => download('qr.svg', qrSvg(text), 'image/svg+xml') }, 'QRをSVGで保存')));
      } catch (e) {
        qrHost.appendChild(note('QRにできません: ' + e.message + '（上限 ' + qrCapacityBytes() + ' バイト）'));
      }
    };
    const hosted = h('input', { type: 'url', placeholder: '公開先URL（例: https://example.com/game/）', style: { flex: '1', minWidth: '240px' } });
    hosted.value = state.hostedUrl;
    body.append(head('遊べるリンク（シーンをURLに入れる）'),
      note('Studio のURLにシーンを埋め込んだリンクです。バイナリアセット（モデル・画像・音）は入りません。長いリンクは貼り付け先で壊れることがあるので、その場合は単体HTMLを渡してください。'),
      row(h('button.primary', {
        onclick: async () => {
          const r = await guard(() => buildShareLink(window.location.href, st.scene, { projectName: st.project.name }), 'リンク生成');
          if (!r) return;
          state.link = r.url; box.value = r.url;
          state.status = 'リンク長 ' + r.urlLength + ' 文字' + (r.compressed ? '（gzip圧縮）' : '') + '。' + r.note;
          render();
        }
      }, 'リンクを作る'),
      h('button', { onclick: () => copyOrShow(box.value, box) }, 'コピー'),
      h('button', { onclick: () => showQr(box.value) }, 'このリンクのQR')),
      box, qrHost,
      head('公開先URLのQR'),
      note('単体HTMLやWebプレイヤーを置いた場所のURLを入れると、スマホで読み取れるQRを作ります（自前生成・外部送信なし）。'),
      row(hosted,
        h('button', { onclick: () => { state.hostedUrl = hosted.value.trim(); showQr(state.hostedUrl); } }, 'QRを作る'),
        h('button', { onclick: () => copyOrShow(hosted.value.trim(), null) }, 'URLをコピー')));
    if (state.hostedUrl) showQr(state.hostedUrl);
  }

  function renderCapture() {
    const s = session();
    const canvas = s && s.canvas ? s.canvas : st.viewport && st.viewport.canvas;
    const support = videoSupport(canvas);
    const overlayCheck = h('input', { type: 'checkbox' });
    const seconds = h('select', {}, [5, 10, 30].map(n => h('option', { value: n }, n + '秒')));
    seconds.value = '10';
    body.append(head('スクリーンショット'),
      note(s ? 'Play中の画面を撮ります。' : '編集画面を撮ります。Play中はPlay画面になります。'),
      row(h('button.primary', { onclick: () => saveScreenshot(app, { overlay: overlayCheck.checked }) }, 'PNGで保存'),
        h('label', overlayCheck, ' ギズモ等の重ね表示も含める')),
      head('動画書き出し'),
      note(support.ok ? '形式: ' + support.mimeType + '。音声は入りません（PARTIAL: エンジンの音声ストリーム取得APIが無いため）。' : support.reason),
      row(seconds,
        h('button', {
          disabled: !support.ok || !!state.recording,
          onclick: () => {
            state.recording = startVideoRecording(canvas, { fps: 30 });
            state.status = '録画中…（' + seconds.value + '秒で自動停止）';
            state.recordTimer = setTimeout(() => stopRecording(), Number(seconds.value) * 1000);
            render();
          }
        }, '録画開始'),
        h('button', { disabled: !state.recording, onclick: () => stopRecording() }, '今すぐ止めて保存')));
    async function stopRecording() {
      if (!state.recording) return;
      clearTimeout(state.recordTimer);
      const rec = state.recording; state.recording = null;
      const r = await guard(() => rec.stop(), '録画');
      if (r) { download(shareFileBase(st.scene.name) + '.' + r.ext, r.blob); state.status = '動画を保存しました（' + r.mimeType + '、音声なし）。'; }
      render();
    }
  }

  function renderSamples() {
    body.append(head('見本 scene（新しいシーンとして追加）'));
    for (const sample of SAMPLE_SCENES) {
      body.append(row(
        h('button', { onclick: async () => { if (await confirmDialog('見本 scene を追加', '「' + sample.title + '」を新しいシーンとして追加して開きます。今あるシーンは変わりません。', { okLabel: '追加して開く' })) { addSampleScene(st, sample.id); toast('「' + sample.title + '」を追加しました'); } } }, sample.title),
        h('span.small.dim', sample.description)));
    }
    body.append(row(h('button', { onclick: () => st.runAction('file.lightSample') }, '光の見本シーン'),
      h('span.small.dim', '水面・金属・ガラス等を同じ光で比べる既存の見本。')));
    body.append(head('作り方の案内'));
    for (const recipe of MAKING_RECIPES) {
      body.append(h('div', { style: { margin: '8px 0' } },
        h('strong', recipe.title),
        h('ol', { style: { margin: '4px 0 0 18px', padding: 0 } }, recipe.steps.map(step => h('li.small', step)))));
    }
  }

  function renderHistory() {
    const snaps = ring().list().slice().reverse();
    const labelInput = h('input', { type: 'text', placeholder: '控えの名前（任意）', style: { flex: '1', minWidth: '200px' } });
    body.append(head('版の控え（スナップショット）'),
      note('このブラウザ内に保存します（古いものから整理）。バイナリアセットは含まないので、完全な控えはプロジェクトZIPも取ってください。'),
      row(labelInput,
        h('button.primary', { onclick: () => { takeSnapshot(st, labelInput.value.trim()); render(); } }, '今の版を控える'),
        h('button', { onclick: () => exportSnapshotFile(st, { label: labelInput.value.trim() }) }, 'ファイルへ書き出し')));
    if (!snaps.length) body.appendChild(note('控えはまだありません。'));
    for (const snap of snaps) {
      const v = verifySnapshot(snap);
      body.append(h('div', { style: { borderTop: '1px solid var(--line, #444)', padding: '8px 0' } },
        h('div', h('strong', snap.label), h('span.small.dim', '  ' + fmtDate(snap.at) + ' / 物 ' + snap.entityCount + ' 個' + (snap.author ? ' / ' + snap.author : '') + (v.ok ? '' : ' / ⚠ ' + v.reason))),
        row(
          h('button', {
            onclick: () => { state.status = '「' + snap.label + '」→ 今の版:\n' + summarizeDiff(diffProjects(snap.project, st.project)); render(); }
          }, '今と比べる'),
          h('button', { onclick: () => restoreScene(snap) }, 'シーンとして復旧'),
          h('button', { onclick: () => restoreProject(snap) }, 'プロジェクトとして開く'),
          h('button', { onclick: () => { ring().remove(snap.id); render(); } }, '削除'))));
    }
    // 三方向マージ
    body.append(head('版を合わせる（三方向マージ）'),
      note('共通の祖先（控え）を基準に、今の版と相手のファイルを取り込みます。両方が同じ場所を変えた所は競合として列挙します。'));
    const baseSel = h('select', {}, [h('option', { value: '' }, '祖先の控えを選ぶ'), ...snaps.map(snap => h('option', { value: snap.id }, snap.label))]);
    baseSel.value = state.mergeBaseId;
    const strategySel = h('select', {}, [h('option', { value: 'mine' }, '競合は今の版を優先'), h('option', { value: 'theirs' }, '競合は相手を優先'), h('option', { value: 'base' }, '競合は祖先に戻す')]);
    strategySel.value = state.mergeStrategy;
    body.append(row(baseSel, strategySel,
      h('button', {
        onclick: async () => {
          const [file] = await pickFiles({ accept: '.zip,.json,.html,.htm' });
          if (!file) return;
          const parsed = await guard(() => parseProjectFile(file), '相手ファイルの読み込み');
          if (!parsed || parsed.kind !== 'project') { toast('プロジェクトファイルを選んでください', 'error'); return; }
          state.mergeBaseId = baseSel.value; state.mergeStrategy = strategySel.value; state.mergeTheirs = parsed;
          previewMerge();
        }
      }, '相手のファイルを選んで比べる')));
    if (state.mergePreview) {
      const { conflicts, autoMerged } = state.mergePreview;
      body.append(mono('自動で取り込める変更: ' + autoMerged.length + ' 件\n競合: ' + conflicts.length + ' 件'
        + (conflicts.length ? '\n' + conflicts.slice(0, 20).map(c => '- ' + c.path + '（採用: ' + c.resolution + '）').join('\n') : '')),
      row(h('button.primary', { onclick: applyMerge }, '合わせた版を開く（今の版は置き換わる）')));
    }
    function previewMerge() {
      const base = ring().get(state.mergeBaseId);
      if (!base) { toast('祖先の控えを選んでください', 'error'); return; }
      state.mergePreview = threeWayMerge(base.project, st.project, state.mergeTheirs.project, { strategy: state.mergeStrategy });
      render();
    }
    async function applyMerge() {
      if (!state.mergePreview || !state.mergeTheirs) return;
      if (!await confirmDialog('合わせた版を開く', '競合 ' + state.mergePreview.conflicts.length + ' 件は選択した優先で解決済みです。今開いている版は置き換わります（先に控えを取るのがおすすめ）。', { okLabel: '開く' })) return;
      const merged = clone(state.mergePreview.merged);
      merged.id = uid('p'); merged.name = (merged.name || st.project.name) + ' (merged)';
      const blobs = new Map([...st.assets.blobs, ...state.mergeTheirs.blobs]);
      st._attach(merged, blobs);
      for (const id of blobs.keys()) st.assets.dirty.add(id);
      st.dirty = true; st.emit('dirty');
      state.mergePreview = null; state.mergeTheirs = null;
      state.status = '合わせた版を開きました。保存する前に内容を確認してください。';
      render();
    }
    function restoreScene(snap) {
      const src = snap.project.scenes[st.scene.id] || snap.project.scenes[snap.project.sceneOrder[0]];
      if (!src) { toast('復旧できるシーンがありません', 'error'); return; }
      const scene = clone(src);
      scene.id = uid('s');
      scene.name = uniqueName(scene.name + ' (復旧)', n => Object.values(st.project.scenes).some(s => s.name === n));
      for (const id in snap.project.assets || {}) if (!st.project.assets[id]) st.project.assets[id] = clone(snap.project.assets[id]);
      validateScene(scene, st.project.assets);
      st.project.scenes[scene.id] = scene; st.project.sceneOrder.push(scene.id);
      st.markDirty(); st.openScene(scene.id); st.emit('project');
      toast('「' + scene.name + '」として復旧しました（今のシーンはそのまま）');
    }
    async function restoreProject(snap) {
      if (!await confirmDialog('プロジェクトとして開く', '控え「' + snap.label + '」を開きます。今の未保存の変更は失われます。バイナリアセットは控えに含まれません。', { okLabel: '開く' })) return;
      const project = clone(snap.project);
      project.id = uid('p'); project.name = project.name + ' (復旧)';
      st._attach(project, new Map());
      st.dirty = true; st.emit('dirty');
      toast('控えを開きました');
      render();
    }
  }

  function renderCollab() {
    const settings = st.project.settings;
    settings.shareOps = settings.shareOps || { format: 'massive-engine-studio-oplog', version: 1, author: settings.shareAuthor || '', clock: 0, ops: [] };
    const log = settings.shareOps;
    const authorInput = h('input', { type: 'text', placeholder: '作者名', value: settings.shareAuthor || '' });
    const summaryInput = h('input', { type: 'text', placeholder: 'やったこと（例: 敵の色を変更）', style: { flex: '1', minWidth: '200px' } });
    const pathInput = h('input', { type: 'text', placeholder: '場所（任意。例: scenes/…/entities/…）', style: { flex: '1', minWidth: '200px' } });
    body.append(head('共同編集（ログの渡し合い）'),
      note('同時編集の通信は NOT IMPLEMENTED です。ここでは操作ログを記録し、ファイルで渡し合って合流・競合候補の確認までを行います。相手の画面へ自動反映はされません。版そのものの合流は「版と復旧」の三方向マージを使ってください。'),
      row(authorInput, h('button', {
        onclick: () => { settings.shareAuthor = authorInput.value.trim(); log.author = settings.shareAuthor; st.markDirty(); toast('作者名を保存しました'); }
      }, '作者名を保存')),
      row(summaryInput, pathInput, h('button.primary', {
        onclick: () => {
          if (!summaryInput.value.trim()) { toast('やったことを書いてください', 'error'); return; }
          appendOp(log, { summary: summaryInput.value.trim(), path: pathInput.value.trim(), author: settings.shareAuthor || 'me' });
          st.markDirty(); render();
        }
      }, '操作を記録')),
      row(
        h('button', { onclick: () => download(shareFileBase(st.project.name) + '.oplog.json', JSON.stringify(log, null, 1), 'application/json') }, 'ログを書き出し'),
        h('button', {
          onclick: async () => {
            const [file] = await pickFiles({ accept: '.json' });
            if (!file) return;
            const other = await guard(async () => parseOpLog(await file.text()), 'ログ読み込み');
            if (!other) return;
            const merged = mergeOpLogs(log, other);
            settings.shareOps = merged.log;
            st.markDirty();
            state.status = 'ログを合流しました（' + merged.log.ops.length + ' 件）。'
              + (merged.contested.length ? '\n同じ場所を複数人が触っています:\n' + merged.contested.map(c => '- ' + c.path + '（' + c.authors.join('、') + '）').join('\n') : '\n競合候補はありません。')
              + '\n' + merged.note;
            render();
          }
        }, '相手のログを取り込む')),
      head('記録（新しい順）'),
      log.ops.length ? mono(log.ops.slice(-30).reverse().map(op => '#' + op.lamport + ' ' + op.author + ': ' + op.summary + (op.path ? ' [' + op.path + ']' : '')).join('\n')) : note('まだ記録がありません。'));
  }

  function renderParts() {
    const e = st.primary ? st.scene.entities[st.primary] : null;
    body.append(head('合体・くり抜き'),
      note(booleanOpStatus('union').message + '\n' + booleanOpStatus('subtract').message + '\n' + booleanOpStatus('intersect').message),
      row(
        h('button', { disabled: st.selection.length < 2, onclick: () => { st.unionSelection(); render(); } }, '選択を合体（色を残す）'),
        h('button', { disabled: true, title: booleanOpStatus('subtract').message }, 'くり抜き（未実装）'),
        h('button', { disabled: true, title: booleanOpStatus('intersect').message }, '重なり（未実装）')));
    if (!e) { body.appendChild(note('物を選ぶと、合体の内訳と部品化の操作が出ます。')); return; }
    const report = unionReport(st.scene, e.id);
    body.append(head('選択中: ' + e.name),
      note('部品 ' + report.memberCount + ' 個 / メッシュ ' + report.meshCount + ' 個 / マテリアル ' + report.materialCount + ' 種 / 色 ' + (report.colors.join(' ') || 'なし')
        + '\n描画回数の見積もり ' + report.drawCallsEstimate + ' 回'
        + (report.boundsApprox ? ' / 範囲（概算） ' + report.boundsApprox.size.map(v => v.toFixed(2)).join(' × ') + ' m' : '')
        + '\n' + report.note));
    if (e.union || report.meshCount > 1) {
      body.append(row(h('button', {
        onclick: () => {
          const src = Object.values(st.scene.entities).find(x => x.components.Material);
          if (!src) { toast('共通化できるマテリアルがありません', 'error'); return; }
          const changes = planCommonMaterial(st.scene, e.id, src.components.Material.props);
          if (!changes.length) { toast('すでに共通マテリアルです'); return; }
          st.execute(new GroupCommand(changes.map(c => new SetPathCommand({ kind: 'entity', id: c.id }, c.path, c.before, c.after, { name: '合体の共通マテリアル' })), '合体の共通マテリアル'));
          if (e.union) e.union.colorMode = 'common';
          toast(changes.length + ' 個を共通マテリアルにしました（Ctrl+Z で戻せます）');
          render();
        }
      }, '全体を共通マテリアルにする（明示）')));
    }
    body.append(head('部品化（Prefab）'),
      row(h('button', { onclick: () => { st.createPrefabFromSelection(); render(); } }, '選択を部品化')));
    if (e.prefab) {
      const asset = st.assets.get(e.prefab);
      const diff = asset && asset.data ? diffPrefabInstance(st.scene, e.id, asset.data) : null;
      body.append(
        note('部品の配置です。' + (diff ? '部品元との差分: 追加 ' + diff.added.length + ' / 削除 ' + diff.removed.length + ' / 変更 ' + diff.changed.length + (diff.changed.length ? '（' + diff.changed.slice(0, 8).map(c => c.name + ': ' + c.fields.join(',')).join(' / ') + '）' : '') : '部品データが見つかりません。')),
        row(
          h('button', {
            onclick: () => {
              const overrides = capturePrefabOverrides(st.scene, e.id, asset && asset.data);
              st.setEntityPath([e.id], 'prefabOverrides', overrides, { name: '差分上書きを記録（拡張）' });
              toast('差分上書きを記録しました（色・マテリアル・表示・子の姿勢まで保持）');
              render();
            }
          }, '差分上書きを記録（拡張）'),
          h('button', { onclick: () => refreshWithOverrides(e.id) }, '部品を反映（上書き保持）'),
          h('button', { onclick: () => { st.detachPrefab(e.id); render(); } }, '切り離す')));
      if (e.prefabOverrides) body.appendChild(note('記録済みの上書き: ' + (e.prefabOverrides.version === 2
        ? Object.keys(e.prefabOverrides.nodes || {}).length + ' ノード分（構造パス方式）'
        : '旧形式（色 ' + Object.keys(e.prefabOverrides.colors || {}).length + ' 件）')));
    }
    function refreshWithOverrides(id) {
      const ent = st.scene.entities[id];
      const asset = ent && st.assets.get(ent.prefab);
      if (!ent || !asset || !asset.data) { toast('部品データが見つかりません', 'error'); return; }
      const parent = ent.parent;
      const list = parent ? st.scene.entities[parent].children : st.scene.roots;
      const index = list.indexOf(id);
      const overrides = ent.prefabOverrides || capturePrefabOverrides(st.scene, id, asset.data);
      const beforeIds = new Set(Object.keys(st.scene.entities));
      let newRootId = null, removedIds = [];
      const apply = () => {
        const cl = instantiatePrefabData(asset.data);
        const root = cl.entities[0];
        root.parent = parent; root.prefab = ent.prefab; root.prefabOverrides = overrides;
        const result = applyPrefabOverrides(cl.entities, cl.rootId, overrides);
        if (result.missing.length) st.log.warn('差分上書きの当て先が無いノード: ' + result.missing.join(', '), 'share');
        removedIds = [];
        const removeSubtree = rid => {
          const x = st.scene.entities[rid]; if (!x) return;
          for (const cid of (x.children || []).slice()) removeSubtree(cid);
          removedIds.push(clone(x)); delete st.scene.entities[rid];
        };
        removeSubtree(id);
        for (const x of cl.entities) st.scene.entities[x.id] = x;
        const lst = parent ? st.scene.entities[parent].children : st.scene.roots;
        const at = lst.indexOf(id); if (at >= 0) lst.splice(at, 1);
        lst.splice(Math.min(index, lst.length), 0, root.id);
        newRootId = root.id;
        st.select([root.id]); st.notify({ kind: 'structure' });
      };
      const undo = () => {
        if (newRootId && st.scene.entities[newRootId]) {
          const drop = rid => { const x = st.scene.entities[rid]; if (!x) return; for (const cid of (x.children || []).slice()) drop(cid); delete st.scene.entities[rid]; };
          drop(newRootId);
          const lst = parent ? st.scene.entities[parent].children : st.scene.roots;
          const at = lst.indexOf(newRootId); if (at >= 0) lst.splice(at, 1);
        }
        for (const x of removedIds) st.scene.entities[x.id] = clone(x);
        const lst = parent ? st.scene.entities[parent].children : st.scene.roots;
        lst.splice(Math.min(index, lst.length), 0, id);
        st.select([id]); st.notify({ kind: 'structure' });
      };
      void beforeIds;
      st.execute(new FnCommand('部品を反映（差分上書きを保持）', apply, undo));
      toast('部品の最新を反映しました。差分上書きは残っています。');
      render();
    }
  }

  render();
  return dialog({ title: '共有・書き出し・版', body, width: 820, buttons: [{ label: '閉じる', primary: true, value: true }] });
}
