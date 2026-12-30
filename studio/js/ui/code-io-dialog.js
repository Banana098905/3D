import { h, dialog, toast } from './dom.js?v=2026-12-30-bootfix3';
import { download, pickFiles, sanitizeFileName } from '../core/util.js?v=2026-12-30-bootfix3';
import { sceneToCode, codeToScene, diffScenes, aiPrompt } from '../core/scene-code.js?v=2026-12-30-bootfix3';
import { FnCommand } from '../core/commands.js?v=2026-12-30-bootfix3';

const area = (label, value = '') => { const t = h('textarea', { 'aria-label': label, spellcheck: false, style: { width: '100%', height: '45vh', fontFamily: 'monospace', fontSize: '12px', whiteSpace: 'pre' } }); t.value = value; return t; };
const bar = (...c) => h('div.row', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '8px 0' } }, c);
async function copy(text, box) {
  try { await navigator.clipboard.writeText(text); toast('コピーしました'); }
  catch { box.value = text; box.focus(); box.select(); toast('自動コピーできません。選択した文字を手動でコピーしてください', 'error', 5000); }
}

export function codeExportDialog(studio) {
  const code = sceneToCode(studio.scene), box = area('シーンコード', code); box.readOnly = true;
  return dialog({ title: 'シーンをコードで書き出し', width: 760, onOpen: () => { box.setSelectionRange(0, 0); box.scrollTop = 0; }, buttons: [{ label: '閉じる', value: true }], body: h('div', box, bar(
    h('button.primary', { onclick: () => copy(aiPrompt(code), box) }, 'AIに渡す用にコピー'),
    h('button', { onclick: () => copy(code, box) }, 'コードだけコピー'),
    h('button', { onclick: () => download(sanitizeFileName(studio.scene.name) + '.code.json', code, 'application/json') }, 'ファイルに保存')),
    h('div.small.dim', '「AIに渡す用」は指示文つきです。APIキーは不要。使うAIに貼り付け、返事を「AIの返事を取り込む」に入れてください。')) });
}

export function applyCode(studio, next) {
  if (studio.viewport) studio.viewport.storeCameraInScene();
  const scene = studio.scene, keys = ['name', 'entities', 'roots', 'environment', 'physics', 'terrain'];
  const pick = s => Object.fromEntries(keys.map(k => [k, s[k]]));
  const before = pick(scene), after = pick(next);
  const set = (st, v) => { Object.assign(scene, v); st.selection = []; st.emit('scene'); st.emit('selection'); st.emit('structure'); st.emit('project'); };
  studio.execute(new FnCommand('コードの取り込み', st => set(st, after), st => set(st, before)));
}

export function codeImportDialog(studio) {
  const box = area('貼り付け欄'), out = h('div', { role: 'status', style: { whiteSpace: 'pre-wrap', maxHeight: '18vh', overflow: 'auto' } });
  let next = null, close;
  const apply = h('button.primary', { disabled: true, onclick: () => { applyCode(studio, next); close(true); toast('反映しました（元に戻す: Ctrl+Z / Edit）'); } }, '反映する');
  const reset = () => { next = null; apply.disabled = true; out.textContent = ''; };
  const check = () => {
    reset();
    try {
      next = codeToScene(box.value, studio.scene, studio.project.assets);
      const d = diffScenes(studio.scene, next), names = l => l.length ? '（' + l.slice(0, 8).join('、') + (l.length > 8 ? '…' : '') + '）' : '';
      out.textContent = '追加 ' + d.added.length + names(d.added) + '\n削除 ' + d.removed.length + names(d.removed) + '\n変更 ' + d.changed.length + names(d.changed) + '\nシーン設定: ' + (d.settings.join(', ') || '変更なし') + (d.total ? '' : '\n差分はありません');
      apply.disabled = !d.total;
    } catch (e) { next = null; out.textContent = '取り込めません（シーンは変更していません）\n' + e.message; }
  };
  box.addEventListener('input', reset);
  box.placeholder = 'AIの返事をそのまま貼り付けてください（説明文や ``` が混ざっていてもOK）。単体 HTML の中身を貼っても取り込めます';
  return dialog({ title: 'AIの返事を取り込む／コード読み込み', width: 760, buttons: [{ label: 'キャンセル', value: null }], onOpen: (_, done) => { close = done; }, body: h('div', box,
    bar(h('button', { onclick: async () => { const [f] = await pickFiles({ accept: '.json,.txt,.html,.htm' }); if (f) { box.value = await f.text(); check(); } } }, 'ファイルから読み込む'), h('button', { onclick: check }, '差分を確認'), apply), out) });
}
