/*
 * ScriptHost: スクリプト Worker の起動・フレーム同期・監視（タイムアウトで強制終了）。
 *
 * 1 フレームずつ同期する: Worker が前フレームの結果を返すまで次のフレームは送らない（遅れたらスキップ）。
 * 応答が timeoutMs を超えたら Worker を terminate() し、onFatal を呼ぶ（無限ループ対策）。
 * Worker からのコマンド（transform 変更・spawn・destroy など）は onCommands で PlaySession が解釈する。
 */
import { createWorkerUrl, workerMain } from './script-worker.js?v=2026-12-30-bootfix3';

/** Blob Worker が CSP で止まる環境向けに data: URL でも試す。どちらも駄目なら理由を返す。 */
export function createScriptWorker() {
  const errors = [];
  try { const url = createWorkerUrl(); return { worker: new Worker(url), url }; }
  catch (e) { errors.push('Blob: ' + e.message); }
  try {
    const src = '(' + workerMain.toString() + ')();';
    const url = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(src);
    return { worker: new Worker(url), url: null };
  } catch (e) { errors.push('data: ' + e.message); }
  throw new Error('スクリプト Worker を起動できません（CSP で Worker が禁止されている可能性。worker-src に blob: か data: が必要です）: ' + errors.join(' / '));
}

export class ScriptHost {
  constructor({ onLog = () => {}, onError = () => {}, onFatal = () => {}, onCommands = () => {}, timeoutMs = 2000 } = {}) {
    this.onLog = onLog; this.onError = onError; this.onFatal = onFatal; this.onCommands = onCommands; this.timeoutMs = timeoutMs;
    this.worker = null; this.url = null; this.ready = false; this.inflight = false; this.sentAt = 0; this.frame = 0; this.dead = false; this.skipped = 0; this.lastMs = 0; this._watch = 0;
    this._probes = new Map(); this._probeSeq = 0;
  }
  /** init: { entities:[{id,name,tag,layer,p,q,s,visible,body,scripts:[{script,props}]}], scripts:[{id,name,source}], idOrder:[...] } */
  start(init) {
    return new Promise((resolve, reject) => {
      try { const made = createScriptWorker(); this.worker = made.worker; this.url = made.url; } catch (e) { reject(e); return; }
      const t = setTimeout(() => { reject(new Error('スクリプト Worker の初期化がタイムアウトしました。')); this.stop(); }, this.timeoutMs + 3000);
      this.worker.onmessage = ev => {
        const m = ev.data;
        if (m.type === 'ready') { this.ready = true; clearTimeout(t); for (const l of m.logs || []) this.onLog(l); resolve(); return; }
        this._handle(m);
      };
      this.worker.onerror = ev => { this.onError({ message: ev.message || 'Worker エラー', where: 'worker' }); };
      this.worker.postMessage(Object.assign({ type: 'init' }, init));
      this._watch = setInterval(() => { if (this.inflight && performance.now() - this.sentAt > this.timeoutMs) this._timeout(); }, 250);
    });
  }
  _handle(m) {
    switch (m.type) {
      case 'frameDone':
        this.inflight = false; this.lastMs = m.ms; for (const l of m.logs) this.onLog(l);
        if (m.cmds.length) this.onCommands(m.cmds); break;
      case 'error': this.onError(m); break;
      case 'probeResult': { const p = this._probes.get(m.rid); if (p) { this._probes.delete(m.rid); p(m); } break; }
      default: break;
    }
  }
  _timeout() {
    if (this.dead) return; const ms = Math.round(performance.now() - this.sentAt);
    this.stop();
    this.onFatal(new Error('スクリプトが ' + ms + ' ms 応答しませんでした（無限ループの可能性があります）。スクリプト実行を強制終了しました。'));
  }
  /** フレームを送る。前フレームが未完了なら false（スキップ）。 */
  tick(frame) {
    if (!this.ready || this.dead) return false;
    if (this.inflight) { this.skipped++; return false; }
    this.inflight = true; this.sentAt = performance.now(); this.frame++;
    const transfer = frame.xf ? [frame.xf.buffer] : [];
    this.worker.postMessage(Object.assign({ type: 'frame', frame: this.frame }, frame), transfer); return true;
  }
  send(msg) { if (this.worker && !this.dead) this.worker.postMessage(msg); }
  stop() {
    this.dead = true; this.ready = false; clearInterval(this._watch);
    if (this.worker) { try { this.worker.terminate(); } catch (_) { /* 無視 */ } this.worker = null; }
    if (this.url) { URL.revokeObjectURL(this.url); this.url = null; }
    for (const [, p] of this._probes) p({ props: null, error: '停止しました' }); this._probes.clear();
  }
}

/** スクリプトの既定 props を、使い捨て Worker で評価して取得する（メインスレッドではユーザーコードを実行しない）。 */
export function probeScript(name, source, timeoutMs = 1500, scripts = []) {
  return new Promise(resolve => {
    let url, w;
    try { const made = createScriptWorker(); w = made.worker; url = made.url; } catch (e) { resolve({ props: null, error: e.message }); return; }
    const done = r => { clearTimeout(t); try { w.terminate(); } catch (_) { /* 無視 */ } if (url) URL.revokeObjectURL(url); resolve(r); };
    const t = setTimeout(() => done({ props: null, error: '評価がタイムアウトしました（トップレベルに無限ループがある可能性）' }), timeoutMs);
    w.onmessage = ev => { if (ev.data.type === 'probeResult') done({ props: ev.data.props, error: ev.data.error }); };
    w.onerror = ev => done({ props: null, error: ev.message });
    w.postMessage({ type: 'probe', rid: 1, name, source, scripts });
  });
}
