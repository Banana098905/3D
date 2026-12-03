/*
 * ScriptHost: スクリプト Worker の起動・フレーム同期・監視（タイムアウトで強制終了）。
 *
 * 1 フレームずつ同期する: Worker が前フレームの結果を返すまで次のフレームは送らない（遅れたらスキップ）。
 * 応答が timeoutMs を超えたら Worker を terminate() し、onFatal を呼ぶ（無限ループ対策）。
 * Worker からのコマンド（transform 変更・spawn・destroy など）は onCommands で PlaySession が解釈する。
 */
import { createWorkerUrl } from './script-worker.js';

export class ScriptHost {
  constructor({ onLog = () => {}, onError = () => {}, onFatal = () => {}, onCommands = () => {}, timeoutMs = 2000 } = {}) {
    this.onLog = onLog; this.onError = onError; this.onFatal = onFatal; this.onCommands = onCommands; this.timeoutMs = timeoutMs;
    this.worker = null; this.url = null; this.ready = false; this.inflight = false; this.sentAt = 0; this.frame = 0; this.dead = false; this.skipped = 0; this.lastMs = 0; this._watch = 0;
    this._probes = new Map(); this._probeSeq = 0;
  }
  /** init: { entities:[{id,name,tag,layer,p,q,s,visible,body,scripts:[{script,props}]}], scripts:[{id,name,source}], idOrder:[...] } */
  start(init) {
    return new Promise((resolve, reject) => {
      try { this.url = createWorkerUrl(); this.worker = new Worker(this.url); } catch (e) { reject(new Error('スクリプト Worker を起動できません（CSP で Blob Worker が禁止されている可能性）: ' + e.message)); return; }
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
export function probeScript(name, source, timeoutMs = 1500) {
  return new Promise(resolve => {
    let url, w;
    try { url = createWorkerUrl(); w = new Worker(url); } catch (e) { resolve({ props: null, error: 'Worker を起動できません: ' + e.message }); return; }
    const done = r => { clearTimeout(t); try { w.terminate(); } catch (_) { /* 無視 */ } URL.revokeObjectURL(url); resolve(r); };
    const t = setTimeout(() => done({ props: null, error: '評価がタイムアウトしました（トップレベルに無限ループがある可能性）' }), timeoutMs);
    w.onmessage = ev => { if (ev.data.type === 'probeResult') done({ props: ev.data.props, error: ev.data.error }); };
    w.onerror = ev => done({ props: null, error: ev.message });
    w.postMessage({ type: 'probe', rid: 1, name, source });
  });
}
