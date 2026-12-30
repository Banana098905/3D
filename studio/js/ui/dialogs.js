/* Studio のダイアログ群。ロジックは studio / shortcuts に委譲し、ここは表示と入力だけを担当する。 */
import { h, dialog, confirmDialog, promptDialog, toast, clear } from './dom.js?v=2026-12-30-bootfix1';
import { numberInput, checkbox, selectInput, colorInput, textInput, row } from './fields.js?v=2026-12-30-bootfix1';
import { fmtDate, fmtBytes, pickFiles } from '../core/util.js?v=2026-12-30-bootfix1';
import { prettyCombo } from '../editor/shortcuts.js?v=2026-12-30-bootfix1';
import { icon } from './icons.js?v=2026-12-30-bootfix1';
import { loadOpenAISettings, saveOpenAISettings, clearOpenAIKey, OPENAI_MODEL_SUGGESTIONS } from '../core/openai.js?v=2026-12-30-bootfix1';

export async function newProjectDialog(studio) {
  const name = h('input', { type: 'text', value: 'My Project', style: { width: '100%' } });
  const tpl = selectInput({ value: 'basic', options: [['basic', '基本（地面・立方体・球・ライト・カメラ）'], ['empty', '空（ライトとカメラのみ）'], ['terrain', '地形（ストリーミング地形・空・霧・昼夜）']] });
  const r = await dialog({ title: '新規プロジェクト', body: h('div.form', row('プロジェクト名', name).el, row('テンプレート', tpl).el, h('div.note.small', '現在のプロジェクトに未保存の変更がある場合、先に保存してください。')), buttons: [{ label: 'キャンセル', value: null }, { label: '作成', primary: true, value: () => ({ name: name.value.trim() || 'Untitled', tpl: tpl.el.value }) }] });
  if (!r) return; if (studio.dirty && !(await confirmDialog('未保存の変更', '現在のプロジェクトに未保存の変更があります。破棄して新規作成しますか？', { danger: true, okLabel: '破棄して作成' }))) return;
  studio.newProject(r.name, r.tpl);
}

export async function openProjectDialog(studio, importFn) {
  let closeDlg = null, list = []; try { list = await studio.store.listProjects(); } catch (e) { studio.log.warn('プロジェクト一覧を取得できません: ' + e.message, 'project'); }
  const body = h('div.proj-list');
  const fill = () => {
    clear(body); if (!list.length) body.appendChild(h('div.empty', h('div', '保存済みプロジェクトがありません。'), h('div.small', 'File > 保存（Ctrl+S）でブラウザ内に保存できます。')));
    for (const p of list) body.appendChild(h('div.proj' + (studio.project && studio.project.id === p.id ? '.cur' : ''), h('div.pname', p.name), h('div.pmeta', fmtDate(p.modifiedAt) + ' · シーン ' + p.sceneCount + ' · ' + fmtBytes(p.size)),
      h('div.pbtn', h('button.primary', { onclick: async () => { if (studio.dirty && !(await confirmDialog('未保存の変更', '現在のプロジェクトの未保存の変更は失われます。開きますか？', { danger: true, okLabel: '開く' }))) return; try { await studio.openProject(p.id); if (closeDlg) closeDlg(true); } catch (e) { studio.log.error('開けません: ' + e.message, 'project'); toast(e.message, 'error'); } } }, '開く'),
        h('button.danger', { onclick: async () => { if (await confirmDialog('プロジェクトを削除', '「' + p.name + '」をブラウザ内保存から削除します（元に戻せません）。', { danger: true, okLabel: '削除' })) { await studio.store.deleteProject(p.id); list = list.filter(x => x.id !== p.id); fill(); } } }, '削除'))));
  };
  fill();
  const est = await studio.store.estimate(); const usage = est && est.usage ? 'ブラウザ保存の使用量: ' + fmtBytes(est.usage) + (est.quota ? ' / ' + fmtBytes(est.quota) : '') : '';
  await dialog({ title: 'プロジェクトを開く', body: h('div', body, h('div.small.dim', usage), h('div.row', h('button', { onclick: async () => { const [f] = await pickFiles({ accept: '.zip,.json' }); if (f) { try { await importFn(f); if (closeDlg) closeDlg(true); } catch (e) { studio.log.error('インポート失敗: ' + e.message, 'import'); toast(e.message, 'error', 5000); } } } }, icon('folder-open'), ' ファイルから開く（.zip / .json）'))), buttons: [{ label: '閉じる', primary: true, value: true }], width: 560, onOpen: (box, done) => { closeDlg = done; } });
}

export async function projectSettingsDialog(studio) {
  const p = studio.project, S = p.settings, name = textInput({ value: p.name }), title = textInput({ value: S.playerTitle || p.name }), bg = colorInput({ value: S.playerBackground || '#000000' }), stats = checkbox({ value: !!S.showStats });
  const start = selectInput({ value: S.startScene, options: p.sceneOrder.map(id => [id, p.scenes[id].name]) }), to = numberInput({ value: S.scriptTimeoutMs || 2000, min: 200, max: 60000, step: 100, precision: 0, int: true });
  const r = await dialog({ title: 'プロジェクト設定', body: h('div.form', row('プロジェクト名', name).el, row('開始シーン', start).el, row('プレイヤーのタイトル', title).el, row('プレイヤーの背景色', bg).el, row('FPS 等を表示（Web プレイヤー）', stats).el, row('スクリプト応答タイムアウト (ms)', to, { tip: 'これを超えて応答しない Worker は強制終了します（無限ループ対策）' }).el, h('div.note.small', 'エンジン: ' + (studio.engineVersion ? 'MASSIVE ENGINE ' + studio.engineVersion : '?') + ' / 形式バージョン ' + p.version)), buttons: [{ label: 'キャンセル', value: null }, { label: '適用', primary: true, value: true }], width: 460 });
  if (!r) return; studio.renameProject(name.el.value.trim() || p.name); S.startScene = start.el.value; S.playerTitle = title.el.value; S.playerBackground = bg.el.querySelector('input.hex').value; S.showStats = stats.el.checked; S.scriptTimeoutMs = +to.input.value || 2000; studio.markDirty(); studio.emit('project');
}

export async function preferencesDialog(studio, shortcuts, initialTab = 'general') {
  const P = studio.prefs, tabs = h('div.ptabs'), pane = h('div.ppane'), pages = {};
  const page = (id, label, build) => { pages[id] = { label, build }; };
  page('general', '一般', el => {
    el.append(row('テーマ', selectInput({ value: P.theme, options: [['dark', 'ダーク（標準）'], ['darker', 'ブラック'], ['light', 'ライト'], ['glass', '淡い水色ガラス'], ['mono', 'モノクロ'], ['frutiger', 'Frutiger Aero']], onChange: v => studio.setPref('theme', v) })).el,
      row('フォントサイズ', numberInput({ value: P.fontSize, min: 10, max: 20, step: 1, precision: 0, int: true, onChange: v => studio.setPref('fontSize', v) })).el,
      row('自動保存（ブラウザ内）', checkbox({ value: P.autosave, onChange: v => studio.setPref('autosave', v) })).el,
      row('削除前に確認', checkbox({ value: P.confirmDelete, onChange: v => studio.setPref('confirmDelete', v) })).el,
      row('起動時に初心者ガイドを表示', checkbox({ value: P.guideAutoShow !== false, onChange: v => studio.setPref('guideAutoShow', v) })).el);
  });
  page('view', '操作・ビュー', el => {
    el.append(row('カメラ移動速度', numberInput({ value: P.cameraSpeed, min: 0.1, max: 10, step: 0.1, onChange: v => studio.setPref('cameraSpeed', v) })).el,
      row('グリッド間隔 (m)', numberInput({ value: P.gridSize, min: 0.1, max: 100, step: 0.5, onChange: v => studio.setPref('gridSize', v) })).el, row('グリッド範囲 (m)', numberInput({ value: P.gridExtent, min: 10, max: 2000, step: 10, precision: 0, onChange: v => studio.setPref('gridExtent', v) })).el,
      row('スナップ: 移動 (m)', numberInput({ value: P.snap.move, min: 0.01, step: 0.1, onChange: v => studio.setSnap({ move: v }) })).el, row('スナップ: 回転 (°)', numberInput({ value: P.snap.rotate, min: 1, step: 5, onChange: v => studio.setSnap({ rotate: v }) })).el, row('スナップ: 拡縮', numberInput({ value: P.snap.scale, min: 0.01, step: 0.05, onChange: v => studio.setSnap({ scale: v }) })).el,
      h('div.note.small', 'ドラッグ中に Ctrl を押すと、スナップの ON/OFF を一時的に反転できます。'));
  });
  page('keys', 'ショートカット', el => {
    el.appendChild(h('div.note.small', '行をクリックして新しいキーを押すと変更できます（Esc でキャンセル、Backspace で既定に戻す）。'));
    const list = h('div.keylist'); el.appendChild(list);
    const draw = () => { clear(list); for (const a of shortcuts.listActions()) { const combos = shortcuts.combosFor(a.id); const b = h('button.keybtn', { onclick: () => capture(a, b) }, combos.length ? combos.map(prettyCombo).join(' / ') : '（未設定）'); list.appendChild(h('div.keyrow', h('span', a.label), b)); } };
    const capture = (a, b) => { b.textContent = 'キーを押してください…'; const fn = e => { e.preventDefault(); e.stopPropagation(); if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return; window.removeEventListener('keydown', fn, true); if (e.key === 'Escape') { draw(); return; } if (e.key === 'Backspace') { shortcuts.reset(a.id); draw(); return; } shortcuts.assign(a.id, shortcuts.comboFromEvent(e)); draw(); }; window.addEventListener('keydown', fn, true); };
    draw(); el.appendChild(h('button', { onclick: () => { shortcuts.resetAll(); draw(); } }, 'すべて既定に戻す'));
  });
  page('script', 'スクリプト', el => { el.append(row('応答タイムアウト (ms)', numberInput({ value: P.scriptTimeoutMs, min: 200, max: 60000, step: 100, precision: 0, int: true, onChange: v => { studio.setPref('scriptTimeoutMs', v); if (studio.project) studio.project.settings.scriptTimeoutMs = v; } })).el, h('div.note.small', 'プロジェクト設定の値が優先されます。Worker がこの時間を超えて応答しないと強制終了されます。')); });
  page('ai', 'AI（OpenAI）', el => {
    // APIキーは prefs ではなく専用の localStorage キーに保存する（プロジェクト・書き出しに含めないため）。
    const cur = loadOpenAISettings();
    const key = h('input', { type: 'password', value: cur.apiKey, placeholder: 'sk-...', autocomplete: 'off', spellcheck: false, style: { width: '100%' } });
    const model = h('input', { type: 'text', value: cur.model, placeholder: 'gpt-4o-mini', list: 'openai-models', spellcheck: false, style: { width: '100%' } });
    const models = h('datalist', { id: 'openai-models' }, OPENAI_MODEL_SUGGESTIONS.map(m => h('option', { value: m })));
    const state = h('div.note.small');
    const refresh = () => { state.textContent = loadOpenAISettings().apiKey ? 'APIキー: 設定済み（このブラウザ内だけに保存）' : 'APIキー: 未設定（キーなしでも「AIに渡す用にコピー」→「AIの返事を取り込む」は使えます）'; };
    const save = () => { saveOpenAISettings({ apiKey: key.value, model: model.value }); refresh(); };
    key.addEventListener('input', save); model.addEventListener('input', save); key.addEventListener('change', save); model.addEventListener('change', save);
    key.addEventListener('keydown', e => e.stopPropagation()); model.addEventListener('keydown', e => e.stopPropagation());
    const showKey = checkbox({ value: false, onChange: v => { key.type = v ? 'text' : 'password'; } });
    refresh();
    el.append(
      row('OpenAI APIキー', key).el,
      row('モデル', h('span', model, models)).el,
      row('キーを表示', showKey).el,
      state,
      h('div.row', h('button', { onclick: () => { save(); toast('AI設定を保存しました'); } }, '保存'),
        h('button.danger', { onclick: () => { clearOpenAIKey(); key.value = ''; refresh(); toast('APIキーを削除しました'); } }, 'APIキーを削除')),
      h('div.note.small', 'キーはこのブラウザの localStorage にだけ保存されます。プロジェクト・ZIP・単体 HTML・シーンコードの書き出しには含まれません。\n送信時に OpenAI へ送られるのは、指示と現在のシーンコードです。利用料金は自分の OpenAI アカウントにかかります。'));
  });
  const show = id => { for (const [k, b] of Object.entries(btns)) b.classList.toggle('sel', k === id); clear(pane); pages[id].build(pane); };
  const btns = {}; for (const id of Object.keys(pages)) { btns[id] = h('button.ptab', { onclick: () => show(id) }, pages[id].label); tabs.appendChild(btns[id]); }
  show(pages[initialTab] ? initialTab : 'general');
  await dialog({ title: '環境設定', body: h('div.prefs', tabs, pane), buttons: [{ label: '閉じる', primary: true, value: true }], width: 620 });
}

export function shortcutsHelp(studio, shortcuts) {
  const body = h('div.shortcut-help'); const groups = {};
  for (const a of shortcuts.listActions()) (groups[a.group || 'その他'] = groups[a.group || 'その他'] || []).push(a);
  for (const [g, list] of Object.entries(groups)) { body.appendChild(h('h4', g)); for (const a of list) body.appendChild(h('div.keyrow', h('span', a.label), h('kbd', shortcuts.combosFor(a.id).map(prettyCombo).join(' / ') || '—'))); }
  body.appendChild(h('h4', 'ビューポート（マウス）'));
  for (const [l, k] of [['視点を回転', '右ドラッグ / Alt+左ドラッグ'], ['視点を移動（飛行）', '右ボタンを押しながら W A S D Q E（Shift で加速）'], ['パン', '中ドラッグ'], ['ズーム', 'ホイール'], ['選択 / 追加選択', 'クリック / Shift・Ctrl+クリック'], ['矩形選択', '空白をドラッグ'], ['スナップの一時反転', 'ギズモのドラッグ中に Ctrl'], ['地形ブラシ（反転）', '左ドラッグ（Shift で反転）']]) body.appendChild(h('div.keyrow', h('span', l), h('kbd', k)));
  return dialog({ title: 'ショートカット一覧', body, buttons: [{ label: '閉じる', primary: true, value: true }], width: 560 });
}

export function aboutDialog(studio) {
  const info = studio.engineInfo();
  return dialog({ title: 'MASSIVE ENGINE STUDIO', body: h('div', h('p', 'MASSIVE ENGINE ' + (info ? info.version : '?') + ' を中核にしたブラウザ 3D 制作環境。'), h('p.small.dim', 'エンジン読み込み経路: ' + (info ? info.label + ' — ' + info.url : '?')), h('p.small', 'ドキュメント: docs/STUDIO_README.md, STUDIO_USER_GUIDE.md, STUDIO_API_REFERENCE.md, SCRIPTING_GUIDE.md, STUDIO_LIMITATIONS.md'), h('p.small', 'コンソールからは window.MassiveStudio で Studio API にアクセスできます。')), buttons: [{ label: '閉じる', primary: true, value: true }], width: 480 });
}

export function commandPalette(studio, shortcuts) {
  const input = h('input', { type: 'text', placeholder: 'コマンドを検索…', style: { width: '100%' } }), list = h('div.palette-list'); let sel = 0, items = [];
  const refresh = () => { const q = input.value.toLowerCase(); items = shortcuts.listActions().filter(a => !q || (a.label + ' ' + (a.group || '')).toLowerCase().includes(q)).slice(0, 40); sel = Math.min(sel, Math.max(0, items.length - 1)); clear(list); items.forEach((a, i) => list.appendChild(h('div.pitem' + (i === sel ? '.sel' : ''), { onclick: () => run(a) }, h('span', (a.group ? a.group + ' › ' : '') + a.label), h('kbd', shortcuts.combosFor(a.id).map(prettyCombo).join(' ')) ))); };
  let closeFn = null; const run = a => { if (closeFn) closeFn(true); studio.runAction(a.id); };
  input.addEventListener('input', () => { sel = 0; refresh(); });
  input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); refresh(); e.preventDefault(); } else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); refresh(); e.preventDefault(); } else if (e.key === 'Enter') { e.preventDefault(); if (items[sel]) run(items[sel]); } });
  refresh(); return dialog({ title: 'コマンドパレット', body: h('div', input, list), buttons: [], width: 520, onOpen: (box, done) => { closeFn = done; } });
}
void promptDialog; void fmtBytes;
