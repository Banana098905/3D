/*
 * 単体 Web プレイヤーのエントリ。Studio の「Web プレイヤーを出力」で生成した index.html から呼ばれる。
 * project.json と assets/ を読み込み、PlaySession（Studio の Play と同一コード）で実行する。
 */
import { loadEngine } from '../core/engine-loader.js?v=2026-12-30-bootfix2';
import { AssetLibrary } from '../core/assets.js?v=2026-12-30-bootfix2';
import { PlaySession } from './play-session.js?v=2026-12-30-bootfix2';

export async function boot(container, startEl, opts = {}) {
  await loadEngine();
  const project = await (await fetch('project.json')).json(), assets = new AssetLibrary(), blobs = new Map();
  for (const a of Object.values(project.assets)) if (a.storage === 'blob') {
    const name = String(a.name).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || 'untitled';
    const r = await fetch('assets/' + a.id + '/' + encodeURIComponent(name)); if (r.ok) blobs.set(a.id, new Blob([await r.arrayBuffer()], { type: a.mime || '' }));
  }
  assets.setProject(project, blobs);
  await new Promise(res => startEl.addEventListener('click', res, { once: true }));
  startEl.remove();
  const session = new PlaySession({ container, project, sceneId: project.settings.startScene || project.sceneOrder[0], assets, standalone: true, onLog: (lv, t, s) => (console[lv === 'info' ? 'log' : lv] || console.log)('[' + s + '] ' + t) });
  await session.start(); window.massivePlayer = session; return session;
}
