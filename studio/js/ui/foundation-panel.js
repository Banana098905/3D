/*
 * FoundationPanel: 基盤（エフェクト・アニメーション・音・マテリアル・合体・部品化・
 * 接続と制約・全体タイムライン・状態グラフ・カメラ・光・物理・配置と散らし・入力・
 * 画面UI・ポスト・ミキサー・重さ・保存差分・共同編集・デバッグ表示・地形）を
 * Studio の右パネルの「基盤」タブとして開く。実体は studio/foundation.html（単体で開ける基盤ページ）。
 * 状態はプロジェクトの foundationState に保存され、古いプロジェクト（キー無し）でも
 * 既定値で開ける。基盤ページ側の変更は postMessage で受け取り、未保存として印を付ける。
 */
export class FoundationPanel {
  constructor(studio, el) {
    this.studio = studio;
    this.el = el;
    el.style.display = 'flex';
    el.style.flexDirection = 'column';
    this.frame = document.createElement('iframe');
    this.frame.title = '基盤（Foundation）';
    this.frame.src = 'foundation.html?v=2026-12-30-rightpanel1';
    this.frame.style.cssText = 'flex:1;width:100%;border:0;background:#101418;min-height:0';
    el.appendChild(this.frame);
    this._ready = false;
    this._onMessage = (e) => {
      if (e.source !== this.frame.contentWindow) return;
      const d = e.data || {};
      if (d.type === 'massive-foundation-ready') {
        this._ready = true;
        this.sendState();
      } else if (d.type === 'massive-foundation-state' && d.state && typeof d.state === 'object') {
        const p = this.studio.project;
        if (!p) return;
        const prev = JSON.stringify(p.foundationState || null);
        const next = JSON.stringify(d.state);
        if (prev !== next) {
          p.foundationState = d.state;
          this.studio.markDirty();
        }
      } else if (d.type === 'massive-foundation-check') {
        const r = d.result || {};
        const msg = '基盤の反映前チェック: ' + (r.summary || (r.ok ? '合格' : '不合格'));
        if (r.ok) this.studio.log.info(msg, 'foundation');
        else this.studio.log.warn(msg, 'foundation');
      }
    };
    window.addEventListener('message', this._onMessage);
    studio.on('project', () => this.sendState());
  }
  sendState() {
    if (!this._ready || !this.frame.contentWindow) return;
    const p = this.studio.project;
    try {
      this.frame.contentWindow.postMessage(
        { type: 'massive-foundation-load', state: p ? (p.foundationState || null) : null },
        '*'
      );
    } catch (_) { /* フレーム未準備 */ }
  }
}
