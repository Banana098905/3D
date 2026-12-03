/*
 * サンプルプラグイン: 整列ツール。
 * Studio の拡張 API（registerAction / addMenuItem）と編集 API（snapshotTransforms / commitTransforms）の使い方の見本。
 * すべての変更は Undo / Redo できる（commitTransforms が履歴に積む）。
 */
export default {
  id: 'align-tools',
  name: 'Align Tools',
  version: '1.0.0',
  activate(api) {
    const st = api.studio;
    const ids = () => st.topLevelSelection().filter(id => !st.isLocked(id));

    api.registerAction({
      id: 'toGround', label: '選択を地面（Y=0）に置く',
      run() {
        const sel = ids(); if (!sel.length) return;
        const before = st.snapshotTransforms(sel);
        for (const id of sel) { const e = st.scene.entities[id]; if (e.parent) continue; e.position = [e.position[0], 0, e.position[2]]; }
        st.notify({ kind: 'entities', ids: sel, aspects: ['transform'] });
        st.commitTransforms(before, '地面に置く');
      }
    });
    api.registerAction({
      id: 'distributeX', label: '選択を X 方向に等間隔に並べる',
      run() {
        const sel = ids().filter(id => !st.scene.entities[id].parent); if (sel.length < 3) { api.log.warn('3 個以上のルートオブジェクトを選択してください。'); return; }
        const before = st.snapshotTransforms(sel), es = sel.map(id => st.scene.entities[id]).sort((a, b) => a.position[0] - b.position[0]);
        const x0 = es[0].position[0], x1 = es[es.length - 1].position[0];
        es.forEach((e, i) => { e.position = [x0 + (x1 - x0) * i / (es.length - 1), e.position[1], e.position[2]]; });
        st.notify({ kind: 'entities', ids: sel, aspects: ['transform'] }); st.commitTransforms(before, '等間隔に並べる');
      }
    });
    api.registerAction({
      id: 'randomYaw', label: '選択の向き（Y 軸）をランダムにする',
      run() {
        const sel = ids(); const before = st.snapshotTransforms(sel);
        for (const id of sel) { const e = st.scene.entities[id]; e.rotation = [e.rotation[0], Math.random() * 360, e.rotation[2]]; }
        st.notify({ kind: 'entities', ids: sel, aspects: ['transform'] }); st.commitTransforms(before, 'ランダムな向き');
      }
    });
    for (const id of ['toGround', 'distributeX', 'randomYaw']) api.addMenuItem('GameObject', { label: 'Align Tools: ' + ({ toGround: '地面に置く', distributeX: 'X 方向に等間隔', randomYaw: 'ランダムな向き' })[id], run: () => st.runAction('align-tools.' + id) });
  }
};
