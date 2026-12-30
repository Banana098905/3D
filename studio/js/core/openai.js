/*
 * OpenAI 直接連携（ブラウザから Chat Completions API を呼ぶ）。
 *
 * API キーは専用の localStorage キーにだけ保存する。プロジェクト・prefs・
 * シーンコード・ZIP / HTML 書き出しのどれにも含めない（保存先を分けるのが要点）。
 * 送信するのはユーザーの指示と現在のシーンコードだけ。返ってきたコードの
 * 検証・差分・反映は既存の scene-code.js / code-io-dialog.js に任せる。
 */
import { aiPrompt } from './scene-code.js?v=2026-12-30-bootfix3';

export const OPENAI_STORAGE_KEY = 'massive-studio-openai';
export const OPENAI_API_URL = 'https://api.openai.com/v1/chat/completions';
export const OPENAI_DEFAULT_MODEL = 'gpt-4o-mini';
export const OPENAI_MODEL_SUGGESTIONS = ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'];

const defaultStorage = () => (typeof localStorage !== 'undefined' ? localStorage : null);

/** 保存済み設定を読む。storage はテスト用に差し替え可能。 */
export function loadOpenAISettings(storage = defaultStorage()) {
  const empty = { apiKey: '', model: OPENAI_DEFAULT_MODEL };
  if (!storage) return empty;
  try {
    const s = JSON.parse(storage.getItem(OPENAI_STORAGE_KEY) || 'null');
    if (!s || typeof s !== 'object') return empty;
    return {
      apiKey: typeof s.apiKey === 'string' ? s.apiKey.trim() : '',
      model: typeof s.model === 'string' && s.model.trim() ? s.model.trim() : OPENAI_DEFAULT_MODEL,
    };
  } catch (_) { return empty; }
}

/** 設定をブラウザ内だけに保存する。空のキーは「未設定」として保存する。 */
export function saveOpenAISettings({ apiKey = '', model = '' } = {}, storage = defaultStorage()) {
  const settings = {
    apiKey: String(apiKey || '').trim(),
    model: String(model || '').trim() || OPENAI_DEFAULT_MODEL,
  };
  if (storage) {
    try { storage.setItem(OPENAI_STORAGE_KEY, JSON.stringify(settings)); } catch (_) { /* 容量超過など */ }
  }
  return settings;
}

export function clearOpenAIKey(storage = defaultStorage()) {
  const { model } = loadOpenAISettings(storage);
  return saveOpenAISettings({ apiKey: '', model }, storage);
}

/**
 * Chat Completions へ送る本文を作る。
 * history は [{role:'user'|'assistant', content}] の要約だけ（古いシーンコードは送らない）。
 */
export function buildOpenAIRequest({ model, instruction, code, history = [] } = {}) {
  const text = String(instruction || '').trim();
  if (!text) throw new Error('指示を入力してください。');
  if (!code) throw new Error('シーンコードがありません。');
  const messages = [
    { role: 'system', content: 'あなたは MASSIVE ENGINE STUDIO のシーン編集アシスタントです。指示どおりにシーンコードを書き換え、シーン全体を ```json のコードブロック1つで返してください。説明はコードブロックの前後に短く書いてかまいません。' },
  ];
  for (const m of history) {
    if (m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim()) {
      messages.push({ role: m.role, content: m.content });
    }
  }
  messages.push({ role: 'user', content: aiPrompt(code).replace('（ここに書く）', text) });
  return { model: String(model || '').trim() || OPENAI_DEFAULT_MODEL, messages };
}

/** Chat Completions（と Responses 形式の保険）から本文テキストを取り出す。 */
export function extractOpenAIText(data) {
  if (!data || typeof data !== 'object') return '';
  if (typeof data.output_text === 'string' && data.output_text.trim()) return data.output_text;
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  const content = msg && msg.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(p => (p && typeof p.text === 'string' ? p.text : '')).join('');
  }
  return '';
}

function apiErrorMessage(status, data, raw) {
  const detail = (data && data.error && (data.error.message || data.error.code)) || '';
  const hint = status === 401 ? 'APIキーが正しいか環境設定で確認してください。'
    : status === 429 ? '利用上限か残高の問題かもしれません。少し待つか OpenAI 側を確認してください。'
    : status === 404 ? 'モデル名が正しいか環境設定で確認してください。' : '';
  return 'OpenAI API エラー（HTTP ' + status + '）' + (detail ? ': ' + detail : raw ? ': ' + String(raw).slice(0, 200) : '') + (hint ? '\n' + hint : '');
}

/**
 * 現在のシーンコードと指示を送り、返事のテキストを返す。
 * fetchFn はテスト用の差し替え（モック）。キーはヘッダー以外に出さない。
 */
export async function requestOpenAIScene({ apiKey, model, instruction, code, history = [], fetchFn, signal } = {}) {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('OpenAI の APIキーが未設定です。環境設定 > AI で入力してください（キーなしでも「AIに渡す用にコピー」は使えます）。');
  const body = buildOpenAIRequest({ model, instruction, code, history });
  const doFetch = fetchFn || (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) throw new Error('この環境では fetch を使えません。');
  let res;
  try {
    res = await doFetch(OPENAI_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new Error('OpenAI に接続できませんでした: ' + (e && e.message ? e.message : e));
  }
  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch (_) { /* 下で扱う */ }
  if (!res.ok) throw new Error(apiErrorMessage(res.status, data, raw));
  const text = extractOpenAIText(data);
  if (!text.trim()) throw new Error('OpenAI から空の返事が返りました。モデルを変えるか、もう一度送ってください。');
  return { text, model: body.model, usage: (data && data.usage) || null };
}
