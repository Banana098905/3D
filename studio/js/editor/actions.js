/*
 * アクション登録とメニューバーの構成。メニュー・ショートカット・コマンドパレットは同じアクション ID を共有する。
 * 拡張機能（plugins.js）も studio.registerAction() と addMenuItem() で同じ仕組みに参加できる。
 */
import { openLightSample } from './light-sample.js?v=2026-12-30-bootfix3';
import { PRIMITIVE_KINDS } from '../core/document.js?v=2026-12-30-bootfix3';
import { PRIM_INFO } from '../core/primitives.js?v=2026-12-30-bootfix3';
import { exportProjectZip, exportSceneJSON, exportEngineSceneJSON, importProjectFile, exportWebPlayer, exportHtml } from './project-io.js?v=2026-12-30-bootfix3';
import { codeExportDialog, codeImportDialog } from '../ui/code-io-dialog.js?v=2026-12-30-bootfix3';
import { aiChatDialog } from '../ui/ai-chat-dialog.js?v=2026-12-30-bootfix3';
import { newProjectDialog, openProjectDialog, projectSettingsDialog, preferencesDialog, shortcutsHelp, aboutDialog, commandPalette } from '../ui/dialogs.js?v=2026-12-30-bootfix3';
import { beginnerGuideDialog } from '../ui/guide.js?v=2026-12-30-bootfix3';
import { promptDialog, confirmDialog, toast } from '../ui/dom.js?v=2026-12-30-bootfix3';
import { pickFiles } from '../core/util.js?v=2026-12-30-bootfix3';
import { createMenuItems } from '../ui/create-menu.js?v=2026-12-30-bootfix3';
import { SCRIPT_TEMPLATE } from './templates.js?v=2026-12-30-bootfix3';
import { registerShareActions } from '../ui/share-panel.js?v=2026-12-30-bootfix3';

export function registerActions(app) {
  registerShareActions(app);
  const st = app.studio, A = (id, label, group, run, extra = {}) => st.registerAction(Object.assign({ id, label, group, run }, extra));
  const hasSel = () => st.selection.length > 0;
  /* ---- File ---- */
  A('file.new', '新規プロジェクト…', 'File', () => newProjectDialog(st));
  A('file.open', 'プロジェクトを開く…', 'File', () => openProjectDialog(st, f => importProjectFile(st, f)));
  A('file.save', '保存（ブラウザ内）', 'File', () => st.saveProject());
  A('file.rename', 'プロジェクト名を変更…', 'File', async () => { const n = await promptDialog('プロジェクト名', '新しい名前', st.project.name); if (n) st.renameProject(n.trim()); });
  A('file.settings', 'プロジェクト設定…', 'File', () => projectSettingsDialog(st));
  A('file.newScene', '新規シーン…', 'File', async () => { const n = await promptDialog('新規シーン', 'シーン名', 'Scene ' + (st.project.sceneOrder.length + 1)); if (n) st.addScene(n); });
  A('file.renameScene', 'シーン名を変更…', 'File', async () => { const n = await promptDialog('シーン名', '新しい名前', st.scene.name); if (n) st.renameScene(st.scene.id, n); });
  A('file.exportZip', 'プロジェクトをエクスポート（ZIP）', 'File', () => exportProjectZip(st));
  A('file.codeExport', 'コードで書き出し／AIに渡す…', 'File', () => codeExportDialog(st));
  A('file.codeImport', 'AIの返事を取り込む／コード読み込み…', 'File', () => { if (app.session) return toast('Play を停止してから取り込んでください', 'error'); return codeImportDialog(st); });
  A('file.aiChat', 'OpenAI にシーン編集を頼む…', 'File', () => { if (app.session) return toast('Play を停止してから使ってください', 'error'); return aiChatDialog(st, () => preferencesDialog(st, app.shortcuts, 'ai')); });
  A('file.exportScene', 'シーンを JSON で出力（Studio 形式）', 'File', () => exportSceneJSON(st));
  A('file.exportEngineScene', 'シーンを JSON で出力（エンジン形式）', 'File', () => exportEngineSceneJSON(st));
  A('file.exportWeb', 'Web プレイヤーを出力（ZIP）', 'File', async () => { toast('Web プレイヤーを生成中…'); try { await exportWebPlayer(st); toast('Web プレイヤーを出力しました'); } catch (e) { st.log.error('Web プレイヤー出力に失敗: ' + e.message, 'export'); toast(e.message, 'error', 6000); } });
  A('file.exportHtml', 'シーンを単体 HTML で出力', 'File', async () => { toast('単体 HTML を生成中…'); try { await exportHtml(st); toast('単体 HTML を出力しました'); } catch (e) { st.log.error('単体 HTML 出力に失敗: ' + e.message, 'export'); toast(e.message, 'error', 6000); } });
  A('file.import', 'インポート（.zip / .json / .html）…', 'File', async () => { const [f] = await pickFiles({ accept: '.zip,.json,.html,.htm' }); if (f) { try { await importProjectFile(st, f); } catch (e) { st.log.error('インポート失敗: ' + e.message, 'import'); toast(e.message, 'error', 5000); } } });
  A('file.importAssets', 'アセットを取り込む…', 'File', () => app.assetsPanel.importDialog());
  A('file.prefs', '環境設定…', 'File', () => preferencesDialog(st, app.shortcuts));
  /* ---- Edit ---- */
  A('edit.undo', '元に戻す', 'Edit', () => st.doUndo(), { enabled: () => st.undo.canUndo, label2: () => st.undo.undoName });
  A('edit.redo', 'やり直し', 'Edit', () => st.doRedo(), { enabled: () => st.undo.canRedo, label2: () => st.undo.redoName });
  A('edit.delete', '削除', 'Edit', () => { if (st.prefs.confirmDelete && st.selection.length) confirmDialog('削除', st.selection.length + ' 個を削除しますか？', { danger: true, okLabel: '削除' }).then(ok => ok && st.deleteSelection()); else st.deleteSelection(); }, { enabled: hasSel });
  A('edit.duplicate', '複製', 'Edit', () => st.duplicateSelection(), { enabled: hasSel });
  A('edit.copy', 'コピー', 'Edit', () => st.copySelection(), { enabled: hasSel });
  A('edit.paste', '貼り付け', 'Edit', () => st.paste(), { enabled: () => !!st.clipboard });
  A('edit.selectAll', 'すべて選択', 'Edit', () => st.select(Object.values(st.scene.entities).filter(e => !st.isLocked(e.id)).map(e => e.id)));
  A('edit.deselect', '選択解除', 'Edit', () => st.select([]));
  A('edit.group', 'グループ化', 'Edit', () => st.groupSelection(), { enabled: hasSel });
  A('edit.ungroup', 'グループ解除', 'Edit', () => st.ungroupSelection(), { enabled: hasSel });
  A('edit.rename', '名前を変更', 'Edit', () => { if (st.primary) { app.layout.show('hierarchy'); app.hierarchy.beginRename(st.primary); } }, { enabled: hasSel });
  A('edit.prefab', '選択から Prefab を作成', 'Edit', () => st.createPrefabFromSelection(), { enabled: hasSel });
  /* ---- Tools / View ---- */
  for (const [id, l, t] of [['select', '選択', 'select'], ['move', '移動', 'move'], ['rotate', '回転', 'rotate'], ['scale', '拡大縮小', 'scale'], ['transform', 'Transform（統合）', 'transform'], ['terrain', '地形ブラシ', 'terrain']]) A('tool.' + id, 'ツール: ' + l, 'Tool', () => st.setTool(t));
  A('tool.space', '座標系を切替（World / Local）', 'Tool', () => st.setSpace(st.space === 'world' ? 'local' : 'world'));
  A('tool.snap', 'スナップを切替', 'Tool', () => st.setSnap({ enabled: !st.prefs.snap.enabled }));
  A('view.focus', '選択にフォーカス', 'View', () => st.focusSelection());
  A('view.maximize', 'ビューポートを最大化', 'View', () => app.layout.setMaximized(!app.layout.maximized));
  A('view.wireframe', 'ワイヤーフレーム表示', 'View', () => st.viewport.setShow('wireframe', !st.viewport.show.wireframe));
  for (const [k, l] of [['top', '上'], ['front', '前'], ['right', '右'], ['persp', 'パース']]) A('view.' + k, '視点: ' + l, 'View', () => st.viewport.setView(k));
  A('view.cameraView', 'カメラ視点（Camera から見る）', 'View', () => st.viewport.toggleCameraView());
  for (const [k, l] of [['grid', 'グリッド'], ['axes', 'ワールド軸'], ['icons', 'アイコン'], ['localAxes', 'ローカル軸'], ['sceneLights', 'シーンのライトを使う'], ['stats', '統計表示']]) A('view.toggle.' + k, l, 'View', () => st.viewport.setShow(k, !st.viewport.show[k]), { hidden: true });
  /* ---- Create ---- */
  for (const k of PRIMITIVE_KINDS) A('create.' + k, PRIM_INFO[k].label + ' を作成', 'GameObject', () => st.create(k));
  for (const [k, l] of [['empty', '空のオブジェクト'], ['group', 'グループ'], ['directional', 'Directional Light'], ['point', 'Point Light'], ['spot', 'Spot Light'], ['camera', 'Camera'], ['audio', 'Audio Source'], ['particles', 'Particle Emitter'], ['scatter', 'Scatter'], ['ui-text', '画面UI: 文字'], ['ui-button', '画面UI: ボタン'], ['ui-bar', '画面UI: バー'], ['ui-panel', '画面UI: パネル'], ['terrain', '地形（筆で盛る・削る）'], ['glass', 'ガラス板'], ['mirror', '鏡'], ['emitter', '発生器（基盤）'], ['beam', 'ビーム（基盤）'], ['clip', 'クリップ（基盤）'], ['constraint', '接続と制約（基盤）'], ['state-graph', '状態と出来事（基盤）'], ['camera-rig', 'カメラ追従（基盤）']]) A('create.' + k, l + ' を作成', 'GameObject', () => st.create(k));
  /* ---- Component ---- */
  for (const t of ['Mesh', 'Material', 'Light', 'Camera', 'RigidBody', 'Collider', 'Joint', 'Scripts', 'Audio', 'Particles', 'Scatter', 'Effect', 'Animation', 'ScreenUI', 'Rules', 'Terrain', 'Emitter', 'Beam', 'Clip', 'Constraint', 'StateGraph', 'CameraRig']) A('comp.' + t, t + ' を追加', 'Component', () => st.addComponent(t), { enabled: hasSel });
  /* ---- Terrain ---- */
  A('terrain.create', '大きな地形を作成（ストリーミング）', 'Terrain', () => { st.setScenePath('terrain.enabled', true, { name: '地形を作成' }); app.layout.show('terrain'); });
  A('terrain.panel', 'Terrain パネルを表示', 'Terrain', () => app.layout.show('terrain'));
  A('terrain.brush', 'ブラシツール', 'Terrain', () => { if (!st.scene.terrain.enabled) st.log.warn('先に「地形を作成」してください。', 'terrain'); st.setTool('terrain'); });
  A('terrain.scatter', 'Scatter を地形に再配置', 'Terrain', () => st.viewport.rebuildScatters());
  A('terrain.disable', '地形を無効化', 'Terrain', () => st.setScenePath('terrain.enabled', false, { name: '地形を無効化' }));
  /* ---- Physics ---- */
  A('physics.panel', 'Physics パネルを表示', 'Physics', () => app.layout.show('physics'));
  A('physics.colliders', 'コライダーを表示', 'Physics', () => st.viewport.setShow('colliders', !st.viewport.show.colliders));
  A('physics.joints', 'Joint を表示', 'Physics', () => st.viewport.setShow('joints', !st.viewport.show.joints));
  A('physics.bodyInfo', 'RigidBody 情報を表示', 'Physics', () => st.viewport.setShow('bodyInfo', !st.viewport.show.bodyInfo));
  A('physics.physMaterial', '物理マテリアルを作成', 'Physics', () => { const a = st.assets.addPhysMaterial('New Physics Material'); toast('物理マテリアル「' + a.name + '」を作成'); });
  A('file.lightSample', '光の見本シーンを追加', 'File', async () => { await openLightSample(st); });
  A('env.panel', 'Environment パネルを表示', 'Window', () => app.layout.show('environment'));
  /* ---- Script ---- */
  A('script.new', '新規スクリプト…', 'Script', async () => { const n = await promptDialog('新規スクリプト', 'ファイル名', 'NewScript'); if (n) { const a = st.assets.addScript(n, SCRIPT_TEMPLATE); st.emit('openScript', { id: a.id }); } });
  A('script.attach', '選択オブジェクトへ新規スクリプトを割り当て', 'Script', () => { if (!st.primary) return; st.addComponent('Scripts', [st.primary]); app.inspector._newScript(st.scene.entities[st.primary]); }, { enabled: hasSel });
  A('script.panel', 'Script エディターを表示', 'Script', () => app.layout.show('script'));
  A('script.save', 'スクリプトを保存', 'Script', () => app.scriptPanel.save());
  A('script.run', '実行（Play）', 'Script', () => app.togglePlay());
  /* ---- Play ---- */
  A('play.toggle', 'Play / Stop', 'Play', () => app.togglePlay());
  A('play.pause', '一時停止 / 再開', 'Play', () => app.togglePause(), { enabled: () => !!app.session });
  /* ---- Window / Help ---- */
  for (const [id, l] of [['hierarchy', 'Hierarchy'], ['foundation', '基盤（右パネル）'], ['walk', '歩行・公開前'], ['inspector', 'Inspector'], ['asset-box', '素材箱'], ['assets', 'Project'], ['console', 'Console'], ['terrain', 'Terrain'], ['environment', 'Environment'], ['physics', 'Physics'], ['script', 'Script']]) A('window.' + id, l + ' の表示切替', 'Window', () => app.layout.toggle(id), { hidden: true });
  A('window.reset', 'レイアウトをリセット', 'Window', () => app.layout.reset());
  A('window.plugin', 'プラグインを読み込む…', 'Window', async () => { const url = await promptDialog('プラグインを読み込む', 'ES モジュールの URL（信頼できるものだけ。Studio と同じ権限で実行されます）', ''); if (url) st.plugins.loadFromUrl(url.trim()).catch(e => st.log.error('プラグイン読み込み失敗: ' + e.message, 'plugin')); });
  A('help.guide', '初心者ガイド', 'Help', () => beginnerGuideDialog(app));
  A('help.shortcuts', 'ショートカット一覧', 'Help', () => shortcutsHelp(st, app.shortcuts));
  A('help.about', 'MASSIVE ENGINE STUDIO について', 'Help', () => aboutDialog(st));
  A('help.docs', 'ドキュメントを開く', 'Help', () => window.open(new URL('../docs/STUDIO_README.md', location.href).href.replace('/studio/docs/', '/docs/'), '_blank'));
  A('app.palette', 'コマンドパレット', 'Help', () => commandPalette(st, app.shortcuts));
}

/** メニューバーの構成。{label, items} の配列。items は dom.showMenu の形式。 */
export function buildMenus(app) {
  const st = app.studio, act = id => ({ label: (st.actions.get(id) || {}).label || id, shortcut: app.shortcutText(id), enabled: (st.actions.get(id) || {}).enabled && (() => st.actions.get(id).enabled(st)), run: () => st.runAction(id) });
  const label = (id, l) => Object.assign(act(id), { label: l });
  const chk = (id, l, get) => Object.assign(act(id), { label: l, checked: get });
  const vp = () => st.viewport && st.viewport.show;
  const base = [
    { label: 'File', items: [act('file.new'), act('file.open'), act('file.save'), { separator: true }, act('file.newScene'), act('file.lightSample'), act('file.renameScene'), act('file.rename'), act('file.settings'), { separator: true },
      { label: 'エクスポート', items: [act('file.exportZip'), act('file.exportScene'), act('file.exportEngineScene'), act('file.exportWeb'), act('file.exportHtml')] }, act('file.share'), act('file.screenshot'), act('file.snapshot'), act('file.import'), act('file.aiChat'), act('file.codeExport'), act('file.codeImport'), act('file.importAssets'), { separator: true }, act('file.prefs')] },
    { label: 'Edit', items: [Object.assign(act('edit.undo'), { label: '元に戻す' + (st.undo.undoName ? '：' + st.undo.undoName : '') }), Object.assign(act('edit.redo'), { label: 'やり直し' + (st.undo.redoName ? '：' + st.undo.redoName : '') }), { separator: true }, act('edit.copy'), act('edit.paste'), act('edit.duplicate'), act('edit.delete'), { separator: true }, act('edit.selectAll'), act('edit.deselect'), act('edit.rename'), { separator: true }, act('edit.group'), act('edit.ungroup'), act('edit.prefab')] },
    { label: 'View', items: [act('view.focus'), act('view.maximize'), act('view.cameraView'), { separator: true },
      { label: '視点', items: [act('view.persp'), act('view.top'), act('view.front'), act('view.right')] }, chk('view.wireframe', 'ワイヤーフレーム', () => vp() && vp().wireframe), chk('view.toggle.sceneLights', 'シーンのライトを使う', () => vp() && vp().sceneLights), { separator: true },
      chk('view.toggle.grid', 'グリッド', () => vp() && vp().grid), chk('view.toggle.axes', 'ワールド座標軸', () => vp() && vp().axes), chk('view.toggle.localAxes', 'ローカル座標軸（選択）', () => vp() && vp().localAxes), chk('view.toggle.icons', 'ライト・カメラ等のアイコン', () => vp() && vp().icons), chk('view.toggle.stats', '統計表示', () => vp() && vp().stats), { separator: true },
      act('tool.space'), act('tool.snap')] },
    { label: 'GameObject', items: createMenuItems(st).concat([{ separator: true }, act('edit.prefab')]) },
    { label: 'Component', items: [{ label: 'レンダリング', items: ['Mesh', 'Material', 'Light', 'Camera', 'Terrain'].map(t => act('comp.' + t)) }, { label: '物理', items: ['RigidBody', 'Collider', 'Joint'].map(t => act('comp.' + t)) }, { label: 'ロジック・メディア', items: ['Scripts', 'Audio', 'Particles', 'Scatter', 'Effect', 'Animation', 'ScreenUI', 'Rules'].map(t => act('comp.' + t)) }, { label: '基盤', items: ['Emitter', 'Beam', 'Clip', 'Constraint', 'StateGraph', 'CameraRig'].map(t => act('comp.' + t)) }] },
    { label: 'Terrain', items: [act('create.terrain'), { separator: true }, act('terrain.create'), act('terrain.panel'), act('terrain.brush'), act('terrain.scatter'), { separator: true }, act('terrain.disable')] },
    { label: 'Physics', items: [act('physics.panel'), { separator: true }, chk('physics.colliders', 'コライダーを表示', () => vp() && vp().colliders), chk('physics.joints', 'Joint を表示', () => vp() && vp().joints), chk('physics.bodyInfo', 'RigidBody 情報を表示', () => vp() && vp().bodyInfo), { separator: true }, act('physics.physMaterial'), { separator: true }, ...['colliders', 'contacts', 'normals', 'velocity', 'angularVelocity', 'centerOfMass', 'aabb', 'joints'].map(k => ({ label: 'Play 中: ' + ({ colliders: 'コライダー', contacts: '接触点', normals: '接触法線', velocity: '速度', angularVelocity: '角速度', centerOfMass: '重心', aabb: 'AABB', joints: 'Joint' }[k]), checked: () => !!(st.prefs.playDebug || {})[k], run: () => { st.prefs.playDebug = Object.assign({}, st.prefs.playDebug, { [k]: !(st.prefs.playDebug || {})[k] }); st.savePrefs(); st.emit('playDebug'); } }))] },
    { label: 'Script', items: [act('script.new'), act('script.attach'), act('script.panel'), act('script.save'), { separator: true }, act('script.run')] },
    { label: 'Window', items: [...[['hierarchy', 'Hierarchy'], ['foundation', '基盤（右パネル）'], ['walk', '歩行・公開前'], ['inspector', 'Inspector'], ['asset-box', '素材箱'], ['assets', 'Project'], ['console', 'Console'], ['terrain', 'Terrain'], ['environment', 'Environment'], ['physics', 'Physics'], ['script', 'Script']].map(([id, l]) => ({ label: l, checked: () => app.layout.isVisible(id), run: () => app.layout.toggle(id) })), { separator: true }, act('window.reset'), act('app.palette'), { separator: true }, act('window.plugin'), ...(st.plugins ? st.plugins.menuItems('Window') : [])] },
    { label: 'Help', items: [act('help.guide'), act('help.shortcuts'), act('help.docs'), act('help.about')] }
  ];
  if (st.plugins) for (const m of base) { const extra = m.label === 'Window' ? [] : st.plugins.menuItems(m.label); if (extra.length) m.items = m.items.concat([{ separator: true }], extra); }
  void label;
  return base;
}
