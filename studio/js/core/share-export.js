/*
 * 保存・書き出し・共有の共通部品。
 *   - 書き出し前検査（preflight）: 欠けたアセット・壊れた参照・大きさの警告を先に出す
 *   - 遊べるリンク: シーンを URL ハッシュへ埋め込む（gzip 圧縮が使えれば使う）。
 *     開く側（Studio 起動時の読み込み）は親の統合フックが必要で、ここでは
 *     encode/decode/parse までを提供する。バイナリアセットはリンクに入らない。
 *   - AI へ渡す書き出し文（シーンコード + 指示 + 内訳）
 *   - スクリーンショット / 動画書き出し（ブラウザ API の範囲。音声は入らない）
 *   - QR（qr.js の自前実装）への橋渡し
 */
import { clone, sanitizeFileName } from './util.js?v=2026-12-30-bootfix2';
import { sceneToCode, aiPrompt } from './scene-code.js?v=2026-12-30-bootfix2';
import { qrSvg, qrCapacityBytes, QrTooLongError } from './qr.js?v=2026-12-30-bootfix2';
import { hashValue } from './history-diff.js?v=2026-12-30-bootfix2';

export { qrSvg, qrCapacityBytes, QrTooLongError };
export const SHARE_LINK_PREFIX = '#massive-play=';
export const SHARE_PAYLOAD_FORMAT = 'massive-engine-studio-share';
/** URL として現実的に渡せる長さの目安（超えたら単体 HTML / ZIP を勧める）。 */
export const SHARE_LINK_SOFT_LIMIT = 8000;

/** シーンが参照しているアセット ID 一覧（既存の書き出しより広く拾う）。 */
export function collectUsedAssets(scene) {
  const used = new Set();
  const add = id => { if (id) used.add(id); };
  for (const e of Object.values((scene && scene.entities) || {})) {
    const C = e.components || {};
    if (C.Mesh) add(C.Mesh.asset);
    if (C.Material) { add(C.Material.asset); if (C.Material.props) { add(C.Material.props.map); add(C.Material.props.normalMap); } }
    if (C.Scripts) for (const i of C.Scripts.items || []) add(i.script);
    if (C.Audio) add(C.Audio.asset);
    if (C.Collider) add(C.Collider.physMaterial);
    if (C.Emitter) add(C.Emitter.image);
    if (C.Beam) add(C.Beam.image);
    if (e.prefab) add(e.prefab);
  }
  return used;
}

/**
 * 書き出し前検査。blobIds は実データを持つアセット ID の集合（Set または配列）。
 * 戻り値 { ok, issues:[{level:'error'|'warn'|'info', code, message}], stats }
 * error は「書き出しても相手側で欠ける」もの。書き出し自体は止めない判断もできるよう分けて返す。
 */
export function preflightExport(project, sceneId, { blobIds = null } = {}) {
  const issues = [];
  const scene = project && project.scenes && project.scenes[sceneId || (project.settings && project.settings.startScene) || (project.sceneOrder || [])[0]];
  if (!project || !scene) return { ok: false, issues: [{ level: 'error', code: 'no-scene', message: 'シーンが見つかりません。' }], stats: {} };
  const assets = project.assets || {};
  const blobs = blobIds ? new Set(blobIds) : null;
  const used = collectUsedAssets(scene);
  let blobBytesNote = 0;
  for (const id of used) {
    const a = assets[id];
    if (!a) { issues.push({ level: 'error', code: 'missing-asset', message: '参照先アセットがプロジェクトにありません: ' + id }); continue; }
    if (a.storage === 'blob') {
      blobBytesNote++;
      if (blobs && !blobs.has(id)) issues.push({ level: 'error', code: 'missing-blob', message: 'アセット「' + a.name + '」の実データが無いため書き出しに含まれません。' });
    }
  }
  // 壊れた親子参照
  for (const e of Object.values(scene.entities || {})) {
    if (e.parent && !scene.entities[e.parent]) issues.push({ level: 'error', code: 'broken-parent', message: '「' + e.name + '」の親が存在しません。' });
    for (const cid of e.children || []) if (!scene.entities[cid]) issues.push({ level: 'error', code: 'broken-child', message: '「' + e.name + '」の子 ' + cid + ' が存在しません。' });
  }
  const entityCount = Object.keys(scene.entities || {}).length;
  const jsonBytes = new TextEncoder().encode(JSON.stringify(project)).length;
  if (entityCount === 0) issues.push({ level: 'warn', code: 'empty-scene', message: 'シーンに物がありません。' });
  if (jsonBytes > 5_000_000) issues.push({ level: 'warn', code: 'large-json', message: 'プロジェクト JSON が大きいです（約 ' + (jsonBytes / 1048576).toFixed(1) + ' MB）。リンク共有には向きません。' });
  if (blobBytesNote) issues.push({ level: 'info', code: 'blob-assets', message: 'バイナリアセット ' + blobBytesNote + ' 個は ZIP / 単体 HTML には入りますが、遊べるリンクとシーン JSON には入りません。' });
  const scripts = Array.from(used).filter(id => assets[id] && assets[id].type === 'script').length;
  if (scripts) issues.push({ level: 'info', code: 'scripts', message: 'スクリプト ' + scripts + ' 個を含みます（相手のブラウザで実行されます）。' });
  return {
    ok: !issues.some(i => i.level === 'error'),
    issues,
    stats: { entityCount, usedAssets: used.size, blobAssets: blobBytesNote, projectJsonBytes: jsonBytes, sceneName: scene.name }
  };
}

/* ------------------------------------------------------------------ 遊べるリンク */
function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function base64UrlToBytes(text) {
  const b64 = String(text).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
async function gzip(bytes, compress) {
  const Stream = compress ? globalThis.CompressionStream : globalThis.DecompressionStream;
  if (typeof Stream === 'undefined') return null;
  const stream = new Stream('gzip');
  const writer = stream.writable.getWriter();
  writer.write(bytes); writer.close();
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

/**
 * シーンをリンク用ペイロード文字列にする。戻り値 { payload, compressed, bytes }。
 * editor 情報（編集カメラ等）は落とす。アセット実データは含まない。
 */
export async function encodeSharePayload(scene, { projectName = '' } = {}) {
  const copy = clone(scene); delete copy.editor;
  const data = { format: SHARE_PAYLOAD_FORMAT, version: 1, name: scene.name, projectName, scene: copy };
  const raw = new TextEncoder().encode(JSON.stringify(data));
  const zipped = await gzip(raw, true).catch(() => null);
  if (zipped && zipped.length < raw.length) return { payload: 'g.' + bytesToBase64Url(zipped), compressed: true, bytes: raw.length };
  return { payload: 'p.' + bytesToBase64Url(raw), compressed: false, bytes: raw.length };
}
export async function decodeSharePayload(payload, { maxBytes = 4_000_000 } = {}) {
  const text = String(payload || '');
  const kind = text.slice(0, 2), body = text.slice(2);
  if (kind !== 'g.' && kind !== 'p.') throw new Error('遊べるリンクの形式ではありません。');
  let bytes = base64UrlToBytes(body);
  if (kind === 'g.') {
    const raw = await gzip(bytes, false).catch(() => null);
    if (!raw) throw new Error('このブラウザは gzip 展開（DecompressionStream）に未対応のため、圧縮リンクを開けません。');
    bytes = raw;
  }
  if (bytes.length > maxBytes) throw new Error('リンクの中身が大きすぎます（' + bytes.length + ' バイト）。');
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (!data || data.format !== SHARE_PAYLOAD_FORMAT || !data.scene || !data.scene.entities) throw new Error('遊べるリンクの中身が不正です。');
  return data;
}
/** baseUrl（Studio の URL）に遊べるリンクを付ける。 */
export async function buildShareLink(baseUrl, scene, opts = {}) {
  const { payload, compressed, bytes } = await encodeSharePayload(scene, opts);
  const base = String(baseUrl).split('#')[0];
  const url = base + SHARE_LINK_PREFIX + payload;
  return {
    url, payload, compressed, sceneBytes: bytes, urlLength: url.length,
    tooLong: url.length > SHARE_LINK_SOFT_LIMIT,
    qrFits: new TextEncoder().encode(url).length <= qrCapacityBytes(),
    note: url.length > SHARE_LINK_SOFT_LIMIT
      ? 'リンクが長すぎて、貼り付け先や QR では壊れる可能性があります。単体 HTML を渡すか、公開先 URL の QR を使ってください。'
      : 'このリンクは Studio で開くとシーンを読み込んで遊べる形です（バイナリアセットは含みません）。'
  };
}
/** location.hash からペイロードを取り出す（無ければ null）。起動側フック用。 */
export function parseShareHash(hash) {
  const text = String(hash || '');
  const at = text.indexOf(SHARE_LINK_PREFIX);
  if (at < 0) return null;
  const payload = text.slice(at + SHARE_LINK_PREFIX.length).split(/[&\s]/)[0];
  return payload || null;
}

/* ------------------------------------------------------------------ AI へ渡す書き出し */
/** AI に渡す用テキスト（指示文つきシーンコード + 内訳 + 含まれないもの）。 */
export function buildAiExportText(scene, { instruction = '', project = null } = {}) {
  const code = sceneToCode(scene);
  const used = collectUsedAssets(scene);
  const assetLines = Array.from(used).map(id => {
    const a = project && project.assets && project.assets[id];
    return '- ' + id + (a ? '（' + a.name + ' / ' + a.type + '）' : '（プロジェクトに無い参照）');
  });
  const header = [
    '【シーンの内訳】「' + scene.name + '」/ オブジェクト ' + Object.keys(scene.entities || {}).length + ' 個',
    assetLines.length ? '参照アセット（実データは含まれません。id は変えないでください）:\n' + assetLines.join('\n') : '参照アセットはありません。',
    '【含まれないもの】アセットの実データ、スクリプト本文、編集画面の状態、合体情報・部品の差分上書き・scene全体の基盤設定（コード形式の対象外）。',
    instruction ? '【やってほしいこと】' + instruction : ''
  ].filter(Boolean).join('\n');
  return header + '\n\n' + aiPrompt(code);
}
export function aiPackageFiles(scene, { project = null, instruction = '' } = {}) {
  const code = sceneToCode(scene);
  return [
    { path: 'scene.code.json', text: code },
    { path: 'PROMPT.md', text: buildAiExportText(scene, { instruction, project }) },
    {
      path: 'README.txt', text: [
        'MASSIVE ENGINE STUDIO: AI へ渡す書き出し', '',
        'PROMPT.md の全文を AI に貼り付けてください。返事（JSON コードブロック）を',
        'Studio の File >「AIの返事を取り込む」に貼ると、差分を確認してから反映できます。',
        'scene.code.json はコードだけの版です。アセット実データは含まれません。', ''
      ].join('\n')
    }
  ];
}

/* ------------------------------------------------------------------ 撮影・録画 */
export const VIDEO_MIME_CANDIDATES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
export function pickVideoMimeType(MediaRecorderRef = globalThis.MediaRecorder) {
  if (!MediaRecorderRef || typeof MediaRecorderRef.isTypeSupported !== 'function') return null;
  return VIDEO_MIME_CANDIDATES.find(t => { try { return MediaRecorderRef.isTypeSupported(t); } catch (_) { return false; } }) || null;
}
export function videoSupport(canvas) {
  const mimeType = pickVideoMimeType();
  const hasStream = !!(canvas && typeof canvas.captureStream === 'function');
  return {
    ok: !!(mimeType && hasStream), mimeType, hasStream,
    reason: !hasStream ? 'このブラウザは canvas.captureStream に未対応のため動画書き出しができません。'
      : !mimeType ? 'このブラウザは MediaRecorder の対応形式が無いため動画書き出しができません。'
        : '動画のみ（音声は入りません）。形式: ' + mimeType
  };
}

/**
 * スクリーンショット（PNG Blob）。engine.on('afterRender') があれば描画直後に撮る
 * （WebGL の描画バッファが消える前）。無ければその場で撮る（真っ黒になる場合がある）。
 * overlayCanvas を渡すと上に重ねる（ギズモ等を含めたいとき）。
 */
export function captureScreenshot(canvas, { engine = null, overlayCanvas = null, timeoutMs = 1500 } = {}) {
  if (!canvas || typeof canvas.toDataURL !== 'function') return Promise.reject(new Error('撮影できる canvas がありません。'));
  const snap = () => {
    if (overlayCanvas && typeof document !== 'undefined') {
      const out = document.createElement('canvas');
      out.width = canvas.width; out.height = canvas.height;
      const ctx = out.getContext('2d');
      ctx.drawImage(canvas, 0, 0);
      ctx.drawImage(overlayCanvas, 0, 0, out.width, out.height);
      return out.toDataURL('image/png');
    }
    return canvas.toDataURL('image/png');
  };
  const toBlob = dataUrl => {
    const bytes = base64UrlToBytes(dataUrl.split(',')[1] || '');
    return new Blob([bytes], { type: 'image/png' });
  };
  if (engine && typeof engine.on === 'function') {
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = fn => { if (!done) { done = true; clearTimeout(timer); fn(); } };
      const timer = setTimeout(() => finish(() => { try { resolve(toBlob(snap())); } catch (e) { reject(e); } }), timeoutMs);
      try {
        engine.on('afterRender', () => finish(() => { try { resolve(toBlob(snap())); } catch (e) { reject(e); } }));
      } catch (_) { finish(() => { try { resolve(toBlob(snap())); } catch (e) { reject(e); } }); }
    });
  }
  return Promise.resolve().then(() => toBlob(snap()));
}

/**
 * 動画録画を開始する。戻り値 { stop(): Promise<{blob, mimeType, ext}>, mimeType }。
 * 音声は含まれない（エンジンの音声ストリーム取得 API が無いため PARTIAL）。
 */
export function startVideoRecording(canvas, { fps = 30, videoBitsPerSecond = 8_000_000 } = {}) {
  const support = videoSupport(canvas);
  if (!support.ok) throw new Error(support.reason);
  const stream = canvas.captureStream(fps);
  const recorder = new globalThis.MediaRecorder(stream, { mimeType: support.mimeType, videoBitsPerSecond });
  const chunks = [];
  recorder.addEventListener('dataavailable', e => { if (e.data && e.data.size) chunks.push(e.data); });
  const stopped = new Promise((resolve, reject) => {
    recorder.addEventListener('stop', () => resolve({
      blob: new Blob(chunks, { type: support.mimeType }),
      mimeType: support.mimeType,
      ext: support.mimeType.includes('mp4') ? 'mp4' : 'webm'
    }));
    recorder.addEventListener('error', e => reject(e.error || new Error('録画に失敗しました。')));
  });
  recorder.start(250);
  return {
    mimeType: support.mimeType,
    stop() { if (recorder.state !== 'inactive') recorder.stop(); return stopped; }
  };
}

/* ------------------------------------------------------------------ その他 */
export async function copyText(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  return false;
}
/** 共有パッケージの manifest（中身の記録。ハッシュは変更検出用で署名ではない）。 */
export function buildManifest({ name, files, sceneName = '', url = '' }) {
  return {
    format: 'massive-engine-studio-share-package', version: 1,
    exportedAt: new Date().toISOString(), project: name, scene: sceneName,
    url: url || null,
    files: files.map(f => ({ path: f.path, bytes: f.bytes, hash: 'hash' in f ? f.hash : hashValue(f.text || '') })),
    note: 'hash は変更検出用（cyrb53）で、改ざん防止の署名ではありません。バイナリファイルの hash は null（未計算）です。'
  };
}
export function shareFileBase(name) { return sanitizeFileName(name || 'scene'); }
