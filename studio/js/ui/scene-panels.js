/*
 * シーン単位の設定パネル: Terrain / Environment（空・霧・水・昼夜・影・ポストエフェクト）/ Physics。
 * すべて studio.setScenePath() 経由で編集（Undo/Redo 可、ビューポートへ即時反映）。
 * 表示する項目は MASSIVE ENGINE に実在する機能だけ。未対応機能は注記で明示する。
 */
import { h, confirmDialog, toast, showMenu } from './dom.js';
import { numberInput, vecInput, checkbox, textInput, selectInput, colorInput, sliderInput, row, section } from './fields.js';
import { getPath, download, pickFiles, clone, sanitizeFileName } from '../core/util.js';
import { FnCommand } from '../core/commands.js';
import { defaultTerrain } from '../core/document.js';
import { icon } from './icons.js';
import { TIME_OF_DAY, WEATHER_KINDS, normalizeWeather } from '../core/weather.js';

class SceneForm {
  constructor(studio, el, build) { this.studio = studio; this.el = el; this.build = build; this.refreshers = []; this._busy = false; this._raf = 0;
    studio.on('scene', () => this.render()); studio.on('project', () => this.render());
    studio.on('change', c => { if (this._busy) return; if (c.kind === 'scene' || c.kind === 'terrainEdit') this._sched(); });
    this.render(); }
  _sched() { if (this._raf) return; this._raf = requestAnimationFrame(() => { this._raf = 0; this.refresh(); }); }
  refresh() { for (const f of this.refreshers) f(); if (this.onRefresh) this.onRefresh(); }
  render() { const top = this.el.scrollTop; this.refreshers = []; this.el.innerHTML = ''; this.build(this); this.el.scrollTop = top; }
  /** path のフィールドを作って container へ追加。 */
  field(container, spec) {
    const st = this.studio, get = () => getPath(st.scene, spec.path);
    if (spec.show && !spec.show(st.scene)) return;
    const onC = (v, live) => { this._busy = true; try { st.setScenePath(spec.path, v, { name: spec.label + 'の変更', mergeKey: spec.path }); } finally { this._busy = false; } if (spec.rebuild) this.render(); else this.refresh(); };
    let ctl;
    switch (spec.t) {
      case 'num': case 'int': ctl = numberInput({ value: get(), min: spec.min, max: spec.max, step: spec.step || (spec.t === 'int' ? 1 : 0.1), precision: spec.precision || (spec.t === 'int' ? 0 : 3), int: spec.t === 'int', onChange: onC }); break;
      case 'bool': ctl = checkbox({ value: get(), onChange: onC }); break;
      case 'text': ctl = textInput({ value: get(), onChange: onC }); break;
      case 'color': ctl = colorInput({ value: get(), onChange: onC }); break;
      case 'range': ctl = sliderInput({ value: get(), min: spec.min, max: spec.max, step: spec.step, onChange: onC }); break;
      case 'vec3': ctl = vecInput({ value: get(), step: spec.step || 0.1, onChange: onC }); break;
      case 'select': ctl = selectInput({ value: get(), options: spec.options, onChange: v => onC(spec.num ? +v : v) }); break;
      default: return;
    }
    this.refreshers.push(() => ctl.set(get())); container.appendChild(row(spec.label, ctl, { tip: spec.tip || '' }).el);
  }
  fields(container, specs) { for (const s of specs) this.field(container, s); return container; }
}

const note = t => h('div.note.small', t);

/* ============================== Terrain ============================== */
export class TerrainPanel {
  constructor(studio, el) { this.studio = studio; this.f = new SceneForm(studio, el, f => this.build(f)); this._t = setInterval(() => { if (el.offsetParent) this.updateStats(); }, 1000); }
  updateStats() { if (!this.statEl) return; const s = this.studio.terrain && this.studio.terrain.stats(); this.statEl.textContent = s ? Object.entries(s).filter(([, v]) => typeof v === 'number').slice(0, 10).map(([k, v]) => k + ': ' + (Number.isInteger(v) ? v : v.toFixed(2))).join('   ') : '（地形は無効です）'; }
  build(f) {
    const st = this.studio, el = f.el, T = st.scene.terrain, P = 'terrain.';
    const head = h('div.panel-pad');
    if (!T.enabled) {
      head.append(h('div.empty', h('div.empty-ico', icon('mountain')), h('div', 'このシーンには大きな地形がありません。'), h('div.small', 'MASSIVE ENGINE の無限ストリーミング地形（チャンク・LOD・高さ場物理）を使えます。小さな地形を置いて筆で彫るだけなら GameObject > 地形（筆で盛る・削る）から置けます。'),
        h('button.primary', { onclick: () => { st.setScenePath('terrain.enabled', true, { name: '大きな地形を作成' }); f.render(); } }, '大きな地形を作成')));
      el.appendChild(head); return;
    }
    head.append(h('div.row', h('button', { onclick: async () => { if (await confirmDialog('地形を無効化', '地形を無効にします（編集履歴・設定は保持されます。元に戻せます）。', { okLabel: '無効化' })) { st.setScenePath('terrain.enabled', false, { name: '地形を無効化' }); f.render(); } } }, '地形を無効化'),
      h('button', { onclick: () => st.setTool('terrain'), title: 'ビューポートで左ドラッグして編集' }, icon('brush'), ' ブラシツールを使う'), h('button', { onclick: () => st.viewport && st.viewport.rebuildScatters(), title: 'Scatter を地形に合わせて再配置' }, icon('tree'), ' Scatter 再配置')));
    el.appendChild(head);
    const brush = h('div.sec-body-pad'); f.fields(brush, [
      { path: P + 'brush.mode', label: 'モード', t: 'select', options: [['raise', '盛り上げ (Raise)'], ['lower', '掘り下げ (Lower)'], ['flatten', '平坦化 (Flatten)']], rebuild: true },
      { path: P + 'brush.radius', label: '半径 (m)', t: 'num', min: 0.5, max: 200, step: 0.5 }, { path: P + 'brush.strength', label: '強さ', t: 'range', min: 0.01, max: 3, step: 0.01 },
      { path: P + 'brush.targetHeight', label: '平坦化の高さ (m)', t: 'num', step: 0.5, show: s => s.terrain.brush.mode === 'flatten' }]);
    brush.append(note('ツール選択後、ビューポートで左ドラッグ。Shift 押下で盛り上げ／掘り下げを反転。操作は 1 ストロークごとに Undo できます。'));
    el.appendChild(section('ブラシ（地形編集）', brush, { key: 'tbrush' }));
    const gen = h('div.sec-body-pad'); f.fields(gen, [
      { path: P + 'seed', label: 'シード', t: 'text' }, { path: P + 'heightScale', label: '高さスケール (m)', t: 'num', min: 0, step: 1 }, { path: P + 'frequency', label: '周波数', t: 'num', min: 0.00005, step: 0.0001, precision: 5, tip: '小さいほどなだらか（波長 = 1/周波数 m）' },
      { path: P + 'octaves', label: 'オクターブ', t: 'int', min: 1, max: 8 }, { path: P + 'seaLevel', label: '海面の高さ (m)', t: 'num', step: 0.5 }, { path: P + 'warp', label: 'ドメインワープ', t: 'bool' },
      { path: P + 'treeDensity', label: '木の密度', t: 'range', min: 0, max: 3, step: 0.05 }, { path: P + 'rockDensity', label: '岩の密度', t: 'range', min: 0, max: 3, step: 0.05 },
      { path: P + 'size', label: '地形サイズ (m, 0=無限)', t: 'num', min: 0, step: 64, rebuild: true, tip: '>0 で一辺 size の「島」。外側は端の高さへ落ちます（外側のチャンクも生成されます）' },
      { path: P + 'edgeHeight', label: '島の外縁の高さ (m)', t: 'num', step: 1, show: s => s.terrain.size > 0 }, { path: P + 'edgeMargin', label: '島の斜面幅（比率）', t: 'range', min: 0.02, max: 0.5, step: 0.01, show: s => s.terrain.size > 0 }]);
    gen.append(note('生成設定を変えると、ブラシ編集（ジャーナル）は保持したまま地形が再生成されます。'));
    el.appendChild(section('生成', gen, { key: 'tgen' }));
    const mat = h('div.sec-body-pad'); f.fields(mat, [{ path: P + 'tint', label: '地表の色味', t: 'color' }, { path: P + 'specular', label: '光沢', t: 'range', min: 0, max: 1, step: 0.01 }]);
    mat.append(note('地表マテリアル（草・岩・砂・雪など）は標高と傾斜からエンジンが自動で割り当てます。個別のテクスチャ差し替えは未対応です（色味と光沢のみ調整可）。'));
    el.appendChild(section('地形素材', mat, { key: 'tmat' }));
    const lod = h('div.sec-body-pad'); f.fields(lod, [
      { path: P + 'chunkSize', label: 'チャンクサイズ (m)', t: 'select', options: [[32, '32'], [64, '64'], [128, '128'], [256, '256']], num: true }, { path: P + 'cells', label: 'チャンク分割数', t: 'select', options: [[16, '16'], [32, '32'], [64, '64']], num: true },
      { path: P + 'loadRadius', label: '読み込み半径（チャンク数）', t: 'int', min: 1, max: 16 }, { path: P + 'unloadRadius', label: '破棄半径（チャンク数）', t: 'int', min: 1, max: 24 }, { path: P + 'maxLoadedChunks', label: '最大同時チャンク数', t: 'int', min: 8, max: 1024 },
      { path: P + 'physicsRadius', label: '物理コライダー半径（チャンク数）', t: 'int', min: 0, max: 8 }, { path: P + 'lodBias', label: 'LOD バイアス', t: 'num', min: 0.2, max: 4, step: 0.1 }, { path: P + 'lodHysteresis', label: 'LOD ヒステリシス', t: 'num', min: 0, max: 0.5, step: 0.01 },
      { path: P + 'geomorph', label: 'ジオモーフ（LOD 遷移の補間）', t: 'bool' }, { path: P + 'props', label: '木・岩などの配置', t: 'bool' }, { path: P + 'castShadow', label: '地形が影を落とす', t: 'bool' },
      { path: P + 'cacheChunks', label: 'キャッシュするチャンク数', t: 'int', min: 0, max: 512 }, { path: P + 'memoryBudgetMB', label: 'メモリ予算 (MB)', t: 'int', min: 16, max: 4096 }, { path: P + 'workers', label: 'ワーカー生成', t: 'select', options: [['auto', '自動'], ['on', '常に使う'], ['off', '使わない（メインスレッド）']] }]);
    lod.append(note('LOD は距離に応じた間引き（lodBias で調整）、Streaming はカメラ周辺のチャンクを順次生成・破棄します。「物理コライダー半径」は Play 時に高さ場の当たり判定を持つ範囲です。'));
    el.appendChild(section('LOD / Streaming / ワールド', lod, { key: 'tlod', collapsed: true }));
    const io = h('div.sec-body-pad'); this.statEl = h('div.small.mono', ''); const nEdits = h('div.small', '編集履歴: ' + T.edits.length + ' 件');
    io.append(nEdits, h('div.row',
      h('button', { onclick: async () => { const old = T.edits.map(e => Object.assign({}, e)); if (!old.length) return; if (!await confirmDialog('編集履歴を消去', 'ブラシ編集をすべて消去して生成直後の地形へ戻します。（Undo 可）', { okLabel: '消去' })) return; st.execute(new FnCommand('地形編集をリセット', s => { s.terrain.setJournal([]); s.notify({ kind: 'terrainEdit' }); }, s => { s.terrain.setJournal(old); s.notify({ kind: 'terrainEdit' }); })); f.render(); } }, '編集をリセット'),
      h('button', { onclick: () => { const d = { format: 'massive-engine-studio-terrain', version: 1, terrain: clone(T) }; download(sanitizeFileName(st.scene.name) + '.terrain.json', JSON.stringify(d, null, 1), 'application/json'); } }, '地形をエクスポート'),
      h('button', { onclick: async () => { const [file] = await pickFiles({ accept: '.json' }); if (!file) return; try { const d = JSON.parse(await file.text()); if (d.format !== 'massive-engine-studio-terrain') throw new Error('地形 JSON ではありません'); const t = Object.assign(defaultTerrain(), d.terrain, { enabled: true }); st.setScenePath('terrain', t, { name: '地形をインポート' }); f.render(); toast('地形をインポートしました'); } catch (e) { st.log.error('地形のインポートに失敗: ' + e.message, 'terrain'); } } }, '地形をインポート')), this.statEl);
    el.appendChild(section('保存データ / 統計', io, { key: 'tio' })); f.onRefresh = () => { nEdits.textContent = '編集履歴: ' + st.scene.terrain.edits.length + ' 件'; };
    this.updateStats();
  }
}

/* ============================== Environment ============================== */
export class EnvironmentPanel {
  constructor(studio, el) { this.f = new SceneForm(studio, el, f => this.build(f)); }
  build(f) {
    const st = f.studio, el = f.el, E = 'environment.', sec = (title, specs, extra, opt) => { const b = h('div.sec-body-pad'); f.fields(b, specs); if (extra) b.append(note(extra)); el.appendChild(section(title, b, opt || { key: title })); };
    // 昼と夜・天気（チップで選ぶプリセット。空・霧・昼夜・粒子をまとめて切り替える）
    {
      const w = normalizeWeather(st.scene.environment.weather);
      const set = (patch, name) => { st.setScenePath('environment.weather', { ...normalizeWeather(st.scene.environment.weather), ...patch }, { name }); f.render(); };
      const chip = (item, on, onclick) => h('button.weather-chip' + (on ? '.on' : ''), { title: item.name + 'にする（Undo できます）', onclick }, icon(item.icon), h('span.weather-name', item.name));
      const b = h('div.sec-body-pad',
        h('div.weather-head', '時間帯'),
        h('div.weather-grid', ...TIME_OF_DAY.map(t => chip(t, w.enabled && w.timeOfDay === t.id, () => set({ enabled: true, timeOfDay: t.id }, '時間帯: ' + t.name)))),
        h('div.weather-head', '天気'),
        h('div.weather-grid', ...WEATHER_KINDS.map(k => chip(k, w.enabled && w.kind === k.id, () => set({ enabled: true, kind: k.id }, '天気: ' + k.name)))));
      if (w.enabled) {
        f.fields(b, [
          { path: E + 'weather.strength', label: '天気の強さ', t: 'range', min: 0, max: 2, step: 0.05 },
          { path: E + 'weather.animateTime', label: 'Play 中に時間を進める', t: 'bool' }]);
        b.append(h('div.row', h('button', { onclick: () => set({ enabled: false }, '天気プリセットを切る') }, '手動設定に戻す')),
          note('天気プリセットが有効な間、空・霧・昼夜・環境光はプリセットが優先されます（下の手動設定は保持され、切ると戻ります）。雨・雪・霧はカメラの周りに降ります。'));
      } else {
        b.append(note('チップを押すと、空の色・光・霧・雨や雪の粒子までまとめて切り替わります。'));
      }
      el.appendChild(section('昼と夜・天気', b, { key: 'weather' }));
    }
    sec('背景 / 環境光', [{ path: E + 'background', label: '背景色', t: 'color', tip: 'Sky・昼夜サイクルが有効な間は空の色が優先されます' }, { path: E + 'ambient.color', label: '環境光の色', t: 'color' }, { path: E + 'ambient.intensity', label: '環境光の強さ', t: 'range', min: 0, max: 2, step: 0.01 }]);
    sec('Sky（空）', [{ path: E + 'sky.enabled', label: '有効', t: 'bool', rebuild: true }, { path: E + 'sky.topColor', label: '天頂の色', t: 'color', show: s => s.environment.sky.enabled }, { path: E + 'sky.horizonColor', label: '地平線の色', t: 'color', show: s => s.environment.sky.enabled }, { path: E + 'sky.nightColor', label: '夜の色', t: 'color', show: s => s.environment.sky.enabled },
      { path: E + 'sky.stars', label: '星', t: 'bool', show: s => s.environment.sky.enabled }, { path: E + 'sky.starCount', label: '星の数', t: 'int', min: 0, max: 20000, show: s => s.environment.sky.enabled && s.environment.sky.stars }], 'グラデーションドームと星です。雲・大気散乱は未実装（エンジン側）。');
    sec('Day / Night Cycle', [{ path: E + 'dayNight.enabled', label: '有効', t: 'bool', rebuild: true }, { path: E + 'dayNight.time', label: '時刻 (0–24)', t: 'range', min: 0, max: 24, step: 0.05, show: s => s.environment.dayNight.enabled }, { path: E + 'dayNight.dayLength', label: '1 日の長さ (秒)', t: 'num', min: 5, step: 10, show: s => s.environment.dayNight.enabled }, { path: E + 'dayNight.animate', label: 'Play 中に時間を進める', t: 'bool', show: s => s.environment.dayNight.enabled }],
      '最初の Directional Light（太陽）の向き・強さ、環境光、空の色を時刻で駆動します。編集中は固定の時刻で表示します。');
    sec('Fog（霧）', [{ path: E + 'fog.enabled', label: '有効', t: 'bool', rebuild: true }, { path: E + 'fog.color', label: '色', t: 'color', show: s => s.environment.fog.enabled }, { path: E + 'fog.density', label: '密度', t: 'num', min: 0, step: 0.002, precision: 4, show: s => s.environment.fog.enabled }, { path: E + 'fog.near', label: '開始距離', t: 'num', min: 0, step: 5, show: s => s.environment.fog.enabled }, { path: E + 'fog.far', label: '終端距離', t: 'num', min: 1, step: 10, show: s => s.environment.fog.enabled }, { path: E + 'fog.heightFalloff', label: '高さ減衰', t: 'num', min: 0, step: 0.01, precision: 3, show: s => s.environment.fog.enabled }, { path: E + 'fog.baseHeight', label: '基準高さ', t: 'num', step: 1, show: s => s.environment.fog.enabled }]);
    sec('Water（水面）', [{ path: E + 'water.enabled', label: '有効', t: 'bool', rebuild: true }, { path: E + 'water.height', label: '水面の高さ (m)', t: 'num', step: 0.5, show: s => s.environment.water.enabled }, { path: E + 'water.size', label: 'サイズ (m)', t: 'num', min: 10, step: 50, show: s => s.environment.water.enabled }, { path: E + 'water.color', label: '色', t: 'color', show: s => s.environment.water.enabled }, { path: E + 'water.opacity', label: '不透明度', t: 'range', min: 0, max: 1, step: 0.01, show: s => s.environment.water.enabled }, { path: E + 'water.waveAmplitude', label: '波の高さ', t: 'num', min: 0, step: 0.01, show: s => s.environment.water.enabled }, { path: E + 'water.waveFrequency', label: '波の速さ', t: 'num', min: 0, step: 0.05, show: s => s.environment.water.enabled }, { path: E + 'water.waveLength', label: '波長', t: 'num', min: 0.5, step: 0.5, show: s => s.environment.water.enabled }, { path: E + 'water.segments', label: '分割数', t: 'int', min: 8, max: 256, show: s => s.environment.water.enabled }],
      'CPU で波面を更新する単純な水面です。反射・屈折・泡は未実装。');
    sec('Shadow / 品質', [{ path: E + 'shadows.enabled', label: '影', t: 'bool' }, { path: E + 'shadows.mapSize', label: 'シャドウマップ解像度', t: 'select', options: [[512, '512'], [1024, '1024'], [2048, '2048'], [4096, '4096']], num: true }, { path: E + 'quality', label: '品質プリセット', t: 'select', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']] }],
      '影を落とす光は Directional Light の「影」を ON にしたもの（先頭の 1 灯）。ライトごとの設定は Inspector で行います。');
    sec('Post Processing', [{ path: E + 'post.enabled', label: '有効', t: 'bool', rebuild: true },
      { path: E + 'post.posterize.enabled', label: 'ポスタライズ', t: 'bool', show: s => s.environment.post.enabled }, { path: E + 'post.posterize.levels', label: '階調数', t: 'int', min: 2, max: 32, show: s => s.environment.post.enabled && s.environment.post.posterize.enabled },
      { path: E + 'post.dithering.enabled', label: 'ディザリング', t: 'bool', show: s => s.environment.post.enabled }, { path: E + 'post.dithering.strength', label: '強さ', t: 'range', min: 0, max: 0.5, step: 0.01, show: s => s.environment.post.enabled && s.environment.post.dithering.enabled },
      { path: E + 'post.outline.enabled', label: 'アウトライン', t: 'bool', show: s => s.environment.post.enabled }, { path: E + 'post.outline.threshold', label: 'しきい値', t: 'range', min: 0.01, max: 1, step: 0.01, show: s => s.environment.post.enabled && s.environment.post.outline.enabled },
      { path: E + 'post.pixelation.enabled', label: 'ピクセル化', t: 'bool', show: s => s.environment.post.enabled }, { path: E + 'post.pixelation.pixelSize', label: 'ピクセルサイズ', t: 'int', min: 1, max: 16, show: s => s.environment.post.enabled && s.environment.post.pixelation.enabled }],
      'エンジン実装の 4 種のみです。ブルーム・SSAO・トーンマッピング・DOF は未対応。');
  }
}

/* ============================== Physics ============================== */
export class PhysicsPanel {
  constructor(studio, el) { this.studio = studio; this.f = new SceneForm(studio, el, f => this.build(f)); }
  build(f) {
    const st = this.studio, el = f.el, X = 'physics.', vp = () => st.viewport || { show: {}, setShow() {} }; // ビューポートは起動後に作られる
    const w = h('div.sec-body-pad'); f.fields(w, [
      { path: X + 'enabled', label: '物理を有効化（Play）', t: 'bool' }, { path: X + 'gravity', label: '重力 (m/s²)', t: 'vec3', step: 0.1 },
      { path: X + 'fixedTimeStep', label: '固定タイムステップ', t: 'select', options: [[1 / 30, '1/30 s'], [1 / 60, '1/60 s'], [1 / 120, '1/120 s'], [1 / 240, '1/240 s']], num: true }, { path: X + 'maxSubSteps', label: '最大サブステップ', t: 'int', min: 1, max: 32 },
      { path: X + 'solverIterations', label: 'ソルバー反復', t: 'int', min: 1, max: 60 }, { path: X + 'positionIterations', label: '位置補正反復', t: 'int', min: 0, max: 20 }, { path: X + 'ccd', label: '連続衝突判定 (CCD)', t: 'bool' }, { path: X + 'enableSleeping', label: 'スリープ', t: 'bool' },
      { path: X + 'frictionCombine', label: '摩擦の合成', t: 'select', options: [['sqrt', '幾何平均'], ['min', '最小'], ['max', '最大'], ['avg', '平均'], ['mul', '積']] }, { path: X + 'restitutionCombine', label: '反発の合成', t: 'select', options: [['max', '最大'], ['min', '最小'], ['avg', '平均'], ['mul', '積']] },
      { path: X + 'broadphase', label: 'ブロードフェーズ', t: 'select', options: [['auto', '自動'], ['hash', 'ハッシュグリッド'], ['tree', 'ツリー'], ['brute', '総当たり']] }, { path: X + 'interpolate', label: '描画補間', t: 'bool' }]);
    w.append(note('物理は Play 中のみ動作します（編集ビューには物理世界を作りません）。値の意味はエンジンの RigidBodyWorld 設定に対応します。'));
    el.appendChild(section('ワールド設定', w, { key: 'pw' }));
    const dbg = h('div.sec-body-pad', h('div.small.dim', '編集ビュー（データから描画）'));
    const tog = (label, get, set) => { const c = checkbox({ value: get(), onChange: set }); dbg.appendChild(row(label, c).el); };
    tog('コライダーを表示', () => vp().show.colliders, v => vp().setShow('colliders', v)); tog('Joint を表示（アンカー・軸）', () => vp().show.joints, v => vp().setShow('joints', v)); tog('RigidBody 情報を表示', () => vp().show.bodyInfo, v => vp().setShow('bodyInfo', v));
    dbg.append(h('div.small.dim', { style: { marginTop: '8px' } }, 'Play 中（実際の物理状態から描画）'));
    const pd = st.prefs.playDebug || {}; const setPD = (k, v) => { st.prefs.playDebug = Object.assign({}, st.prefs.playDebug, { [k]: v }); st.savePrefs(); st.emit('playDebug'); };
    for (const [k, l] of [['colliders', 'コライダー'], ['contacts', '接触点'], ['normals', '接触法線'], ['velocity', '速度ベクトル'], ['angularVelocity', '角速度ベクトル'], ['centerOfMass', '重心'], ['aabb', 'AABB'], ['joints', 'Joint']]) tog(l, () => !!pd[k], v => setPD(k, v));
    dbg.append(note('Play 画面の色: 緑=動作中 / 灰=スリープ / 青=静的 / 黄=キネマティック / 紫=センサー。'));
    el.appendChild(section('物理デバッグ表示', dbg, { key: 'pd' }));
    const mat = h('div.sec-body-pad', h('button', { onclick: () => { const a = st.assets.addPhysMaterial('New Physics Material'); toast('物理マテリアル「' + a.name + '」を作成しました（Project > Materials）'); } }, icon('plus'), ' 物理マテリアル（摩擦・反発）を作成'), note('Collider の「物理マテリアル」に割り当てると、RigidBody の摩擦・反発より優先されます。'));
    el.appendChild(section('物理マテリアル', mat, { key: 'pm' }));
    el.appendChild(section('対応状況', h('div.sec-body-pad', note('対応: 剛体(Dynamic/Kinematic/Static)、Box/Sphere/Capsule/Plane コライダー、トリガー、衝突グループ/マスク、CCD、スリープ、拘束 Fixed/Hinge/Spring/Ball Socket/Distance/Slider/Cone、地形の高さ場コライダー。\n未対応: 複合コライダー、コライダーのオフセット、メッシュコライダー、ソフトボディ、ロープ、車両、ラグドール、Joint の一般拘束 UI。')), { key: 'ps', collapsed: true }));
  }
}
void showMenu;
