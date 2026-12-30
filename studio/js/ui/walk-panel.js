/*
 * 歩行・公開前チェック・重さ表示のパネル（編集画面用）。
 * 親（app.js / actions.js）は createWalkPanel(studio, hooks) を置き場所に append するだけでよい。
 * hooks: { onWalkPlay?: () => void }  … 「Playで歩く」押下時。無ければ案内を出すだけ。
 * 編集画面プレビューは viewport.startWalkPreview() を直接呼ぶ（Play を起動しない）。
 */
import { h, clear, toast } from './dom.js?v=2026-12-30-bootfix2';
import { findSpawn, isSpawnEntity } from '../core/walk-explore.js?v=2026-12-30-bootfix2';
import { runPublishChecks, estimateScenePerf, summarizeMeasuredPerf, explainError } from '../core/publish-check.js?v=2026-12-30-bootfix2';

/** 開始位置を置く（既にあればそれを選択）。戻り値: エンティティ。 */
export function placeSpawnEntity(studio) {
  const existing = Object.values(studio.scene.entities).find(isSpawnEntity);
  if (existing) { studio.select([existing.id]); toast('開始位置「' + existing.name + '」を選択しました。矢印で動かせます'); return existing; }
  const pos = studio.viewport ? studio.viewport.placementPoint() : [0, 0, 6];
  const e = studio.create('empty', { name: '開始位置', position: [pos[0], Math.max(0, pos[1]), pos[2]] });
  if (studio.setEntityPath) studio.setEntityPath([e.id], 'tag', 'spawn', { name: '開始位置タグ' });
  else e.tag = 'spawn';
  studio.select([e.id]);
  toast('開始位置を置きました。ここから歩き始めます（向きは Y 回転）');
  return e;
}

const STATUS_MARK = { ok: '✓', warn: '!', error: '×' };
const STATUS_COLOR = { ok: '#4ade80', warn: '#facc15', error: '#f87171' };

export function createWalkPanel(studio, hooks = {}) {
  const root = h('div.walk-panel', { style: { padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px' } });
  const status = h('div.small.dim');
  const result = h('div.walk-check-result');
  const perfBox = h('div.walk-perf.small');
  let measuredSamples = [];

  const refreshStatus = () => {
    if (!studio.scene) { status.textContent = 'シーンが開かれていません'; return; }
    const s = findSpawn(studio.scene);
    const where = { scene: 'scene.walk の指定', entity: '開始位置エンティティ', camera: 'カメラの足元（開始位置なし）', origin: '原点付近（開始位置なし）' }[s.source];
    status.textContent = '歩き始め: ' + where + '（' + s.position.map(v => Math.round(v * 10) / 10).join(', ') + '）';
    const perf = estimateScenePerf(studio.scene, studio.project ? studio.project.assets : {});
    const m = summarizeMeasuredPerf(measuredSamples);
    clear(perfBox);
    perfBox.append(
      h('div', '重さ（見積もり）: ' + perf.gradeLabel + ' / 三角形 約' + perf.triangles.toLocaleString() + ' / メッシュ ' + perf.meshes + ' 個' + (perf.unknownModels ? '（不明モデル ' + perf.unknownModels + ' 個は除く）' : '')),
      h('div', m ? '重さ（実測）: FPS 平均 ' + m.fpsAvg + ' / 最低 ' + m.fpsMin + '（' + m.gradeLabel + '）' : '重さ（実測）: まだ測っていません（歩行プレビューか Play で測れます）')
    );
  };

  const runChecks = () => {
    try {
      const vp = studio.viewport;
      const r = runPublishChecks({
        project: studio.project, scene: studio.scene,
        boundsOf: vp && vp.instance ? id => vp.instance.localBounds(id) : null,
        terrainHeightAt: vp && vp.terrain && vp.terrain.active ? (x, z) => vp.terrain.heightAt(x, z) : null,
        measured: summarizeMeasuredPerf(measuredSamples)
      });
      clear(result);
      result.appendChild(h('div', { style: { fontWeight: 'bold', color: r.ok ? STATUS_COLOR.ok : STATUS_COLOR.error } },
        r.ok ? '公開前チェック: 大きな問題はありません' : '公開前チェック: 直した方がよい問題があります'));
      for (const c of r.checks) {
        result.appendChild(h('div', { style: { margin: '4px 0' } },
          h('span', { style: { color: STATUS_COLOR[c.status], fontWeight: 'bold' } }, STATUS_MARK[c.status] + ' ' + c.label + ': '),
          c.message, c.fix ? h('div.small.dim', '対処: ' + c.fix) : null));
      }
      for (const s of r.suggestions) result.appendChild(h('div.small.dim', '改善案: ' + s.text));
      refreshStatus();
      return r;
    } catch (err) {
      const e = explainError(err);
      clear(result); result.appendChild(h('div', { style: { color: STATUS_COLOR.error } }, e.text));
      studio.log.error(e.text + '（原文: ' + e.raw + '）', 'walk');
      return null;
    }
  };

  const btn = (label, fn, title) => h('button.btn', { title: title || '', onclick: () => { try { fn(); } catch (err) { const e = explainError(err); toast(e.text, 'error', 6000); studio.log.error(e.text, 'walk'); } } }, label);
  const previewBtn = btn('ここから歩く（編集画面）', () => {
    const vp = studio.viewport; if (!vp) { toast('編集画面がありません', 'error'); return; }
    if (vp.walkPreview) { vp.stopWalkPreview(); previewBtn.textContent = 'ここから歩く（編集画面）'; }
    else {
      const info = vp.startWalkPreview();
      previewBtn.textContent = '歩行プレビューを止める';
      toast('歩行中: WASD/矢印で移動、ドラッグで視点、Spaceでジャンプ、Escで終了');
      if (info && info.warnings && info.warnings.length) for (const w of info.warnings) studio.log.warn(w, 'walk');
    }
    refreshStatus();
  }, '開始位置から一人称で歩いて確かめます');
  root.append(
    h('div', { style: { fontWeight: 'bold' } }, '歩いて探索'),
    status,
    h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
      btn('開始位置を置く', () => { placeSpawnEntity(studio); refreshStatus(); }),
      previewBtn,
      btn('Playで歩く', () => {
        if (hooks.onWalkPlay) hooks.onWalkPlay();
        else toast('Play ボタンで開始すると、開始位置から歩けます（親側で onWalkPlay をつなぐとワンクリックになります）');
      }, 'Play を歩行モードで開始します')
    ),
    h('div.small.dim', '操作: WASD/矢印=移動、Shift=走る、Space=ジャンプ、マウスドラッグ=視点。スマホは左ジョイスティック＋右ドラッグ。'),
    h('div', { style: { fontWeight: 'bold', marginTop: '4px' } }, '公開前チェック・重さ'),
    perfBox,
    h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
      btn('公開前チェック', runChecks),
      btn('重さを測る（編集画面）', () => {
        const vp = studio.viewport;
        if (!vp || !vp.measurePerf) { toast('編集画面で測れません', 'error'); return; }
        toast('2秒ほど測ります…');
        vp.measurePerf(2000).then(samples => { measuredSamples = samples; refreshStatus(); const m = summarizeMeasuredPerf(samples); toast(m ? '実測 FPS 平均 ' + m.fpsAvg + '（' + m.gradeLabel + '）' : '実測できませんでした'); });
      })
    ),
    result
  );
  const offs = [];
  if (studio.on) for (const ev of ['scene', 'structure', 'selection']) offs.push(studio.on(ev, refreshStatus));
  refreshStatus();
  root._walkPanel = { refresh: refreshStatus, runChecks, setMeasured(samples) { measuredSamples = samples || []; refreshStatus(); }, dispose() { for (const f of offs) if (f) f(); } };
  return root;
}
