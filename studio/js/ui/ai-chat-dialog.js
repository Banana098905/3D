/*
 * OpenAI チャット: 指示を送ると現在のシーンコードを OpenAI に渡し、
 * 返ってきたコードを差分確認してから反映する（反映は Undo 可能）。
 * APIキー未設定でも、従来のコピー取り込みへの導線は残す。
 */
import { h, dialog, toast, clear } from './dom.js?v=2026-12-30-bootfix2';
import { icon } from './icons.js?v=2026-12-30-bootfix2';
import { sceneToCode, codeToScene, diffScenes } from '../core/scene-code.js?v=2026-12-30-bootfix2';
import { loadOpenAISettings, requestOpenAIScene } from '../core/openai.js?v=2026-12-30-bootfix2';
import { applyCode, codeImportDialog } from './code-io-dialog.js?v=2026-12-30-bootfix2';

const diffText = d => {
  const names = l => l.length ? '（' + l.slice(0, 8).join('、') + (l.length > 8 ? '…' : '') + '）' : '';
  return '追加 ' + d.added.length + names(d.added)
    + '\n削除 ' + d.removed.length + names(d.removed)
    + '\n変更 ' + d.changed.length + names(d.changed)
    + '\nシーン設定: ' + (d.settings.join(', ') || '変更なし')
    + (d.total ? '' : '\n差分はありません');
};

/** コードブロック以外の説明文だけを取り出す（履歴表示用。長すぎる場合は切る）。 */
const proseOf = text => {
  const prose = String(text).replace(/```[\s\S]*?```/g, '').trim();
  if (prose.includes('massive-engine-studio-code')) return ''; // コードブロックなしの生JSONは履歴に出さない
  return prose.length > 600 ? prose.slice(0, 600) + '…' : prose;
};

/**
 * @param studio Studio
 * @param openSettings 環境設定（AIタブ）を開く関数。省略可。
 */
export function aiChatDialog(studio, openSettings) {
  const settings = loadOpenAISettings();
  const log = h('div.ai-log', { role: 'log', 'aria-label': 'AIとのやり取り' });
  const status = h('div.small.dim', { role: 'status' });
  const input = h('textarea.ai-input', {
    'aria-label': 'AIへの指示', spellcheck: false, rows: 3,
    placeholder: '例: 立方体を3つ横に並べて、真ん中を赤くして（Ctrl+Enter で送信）',
  });
  let next = null;          // 反映待ちのシーン
  let sending = false;
  let controller = null;
  let close = null;
  const history = [];       // 要約だけ（古いシーンコードは送り直さない）

  const applyBtn = h('button.primary', { disabled: true, onclick: () => {
    if (!next) return;
    applyCode(studio, next); next = null; applyBtn.disabled = true;
    addMsg('system', '反映しました（元に戻す: Ctrl+Z / Edit）。続けて指示できます。');
    toast('反映しました（元に戻す: Ctrl+Z / Edit）');
  } }, icon('check'), ' 差分を反映する');
  const sendBtn = h('button.primary', { onclick: () => send() }, icon('sparkles'), ' 送信');
  const cancelBtn = h('button', { disabled: true, onclick: () => { if (controller) controller.abort(); } }, '中止');

  function addMsg(role, text) {
    const label = role === 'user' ? 'あなた' : role === 'assistant' ? 'OpenAI' : 'Studio';
    log.appendChild(h('div.ai-msg.' + role, h('div.ai-who', label), h('div.ai-text', text)));
    log.scrollTop = log.scrollHeight;
  }
  function refreshHead() {
    const s = loadOpenAISettings();
    clear(status);
    status.append(s.apiKey
      ? 'モデル: ' + s.model + ' / APIキー: 設定済み（このブラウザ内だけに保存）'
      : 'APIキー未設定。環境設定 > AI で入力すると直接送れます。キーなしでも「AIに渡す用にコピー」→「AIの返事を取り込む」は使えます。');
    sendBtn.disabled = sending || !s.apiKey;
    return s;
  }

  async function send() {
    const instruction = input.value.trim();
    if (!instruction || sending) return;
    const s = refreshHead();
    if (!s.apiKey) { addMsg('system', 'APIキーが未設定です。環境設定 > AI で入力してください。'); return; }
    next = null; applyBtn.disabled = true;
    addMsg('user', instruction);
    input.value = '';
    sending = true; cancelBtn.disabled = false; refreshHead();
    addMsg('system', '送信中…（現在のシーンコードを送っています）');
    const pending = log.lastChild;
    controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    try {
      const { text } = await requestOpenAIScene({
        apiKey: s.apiKey, model: s.model, instruction,
        code: sceneToCode(studio.scene), history,
        signal: controller ? controller.signal : undefined,
      });
      pending.remove();
      const prose = proseOf(text);
      try {
        next = codeToScene(text, studio.scene, studio.project.assets);
        const d = diffScenes(studio.scene, next);
        addMsg('assistant', (prose ? prose + '\n' : '') + diffText(d) + (d.total ? '\nよければ「差分を反映する」を押してください。' : ''));
        applyBtn.disabled = !d.total;
        history.push({ role: 'user', content: instruction });
        history.push({ role: 'assistant', content: '提案された差分: 追加' + d.added.length + ' / 削除' + d.removed.length + ' / 変更' + d.changed.length + (prose ? '。' + prose : '') });
      } catch (e) {
        next = null; applyBtn.disabled = true;
        addMsg('assistant', (prose ? prose + '\n' : '') + '取り込めません（シーンは変更していません）\n' + e.message);
      }
    } catch (e) {
      pending.remove();
      addMsg('system', e && e.name === 'AbortError' ? '中止しました。' : '送信に失敗しました（シーンは変更していません）\n' + (e && e.message ? e.message : e));
    } finally {
      sending = false; controller = null; cancelBtn.disabled = true; refreshHead(); input.focus();
    }
  }

  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); }
  });

  const head = h('div.row', status, h('span.tspacer'),
    openSettings ? h('button', { onclick: async () => { const had = !!loadOpenAISettings().apiKey; await openSettings(); const s = refreshHead(); if (!had && s.apiKey) addMsg('system', 'APIキーを確認しました。指示を書いて送信できます。'); } }, icon('gear'), ' 環境設定（AI）') : null,
    h('button', { onclick: () => { if (close) close(true); codeImportDialog(studio); } }, 'コピー取り込みを開く'));
  refreshHead();
  addMsg('system', settings.apiKey
    ? '指示を書いて送信すると、現在のシーンを OpenAI に送ります。返ってきた変更は差分を見てから反映できます。'
    : 'まず環境設定 > AI で APIキーを入れてください。キーなしの場合は「コピー取り込みを開く」から従来の方法が使えます。');

  return dialog({
    title: 'OpenAI にシーン編集を頼む', width: 760,
    buttons: [{ label: '閉じる', value: true }],
    onOpen: (box, done) => {
      close = done; input.focus();
      // 送信中に閉じたら通信も止める（課金と、閉じた画面への反映待ちを残さない）
      const back = box.parentElement;
      if (back && typeof MutationObserver !== 'undefined') {
        const obs = new MutationObserver(() => { if (!back.isConnected) { obs.disconnect(); if (controller) controller.abort(); } });
        obs.observe(document.body, { childList: true });
      }
    },
    body: h('div.ai-chat', head, log, input,
      h('div.row', sendBtn, cancelBtn, h('span.tspacer'), applyBtn),
      h('div.small.dim', '送信されるのは指示と現在のシーンコードです。APIキーはこのブラウザ内だけに保存され、プロジェクトや書き出しには含まれません。利用料金は自分の OpenAI アカウントにかかります。')),
  });
}
