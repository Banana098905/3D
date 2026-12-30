/*
 * シーン単位の設定パネル: Terrain / Environment（空・霧・水・昼夜・影・ポストエフェクト）/ Physics。
 * すべて studio.setScenePath() 経由で編集（Undo/Redo 可、ビューポートへ即時反映）。
 * 表示する項目は MASSIVE ENGINE に実在する機能だけ。（光の土台の項目は core/light.js）未対応機能は注記で明示する。
 */
import { h, confirmDialog, toast, showMenu } from './dom.js?v=2026-12-30-bootfix3';
import { numberInput, vecInput, checkbox, textInput, selectInput, colorInput, sliderInput, row, section } from './fields.js?v=2026-12-30-bootfix3';
import { getPath, download, pickFiles, clone, sanitizeFileName } from '../core/util.js?v=2026-12-30-bootfix3';
import { FnCommand } from '../core/commands.js?v=2026-12-30-bootfix3';
import { defaultTerrain } from '../core/document.js?v=2026-12-30-bootfix3';
import { icon } from './icons.js?v=2026-12-30-bootfix3';
import { openLightSample } from '../editor/light-sample.js?v=2026-12-30-bootfix3';
import { TIME_OF_DAY, WEATHER_KINDS, normalizeWeather } from '../core/weather.js?v=2026-12-30-bootfix3';
import { applyColorGradePreset } from '../core/camera-finish.js?v=2026-12-30-bootfix3';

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
    const onC = (v, live) => { this._busy = true; try {
      // spec.whole: オブジェクト全体を1コマンドで書く（雲・雨の override=true や色調整の preset=custom を同時に入れる用）
      if (spec.whole) st.setScenePath(spec.whole, { ...getPath(st.scene, spec.whole), [spec.key]: v, ...(spec.also || { override: true }) }, { name: spec.label + 'の変更', mergeKey: spec.path });
      else st.setScenePath(spec.path, v, { name: spec.label + 'の変更', mergeKey: spec.path });
    } finally { this._busy = false; } if (spec.rebuild) this.render(); else this.refresh(); };
    let ctl;
    switch (spec.t) {
      case 'num': case 'int': ctl = numberInput({ value: get(), min: spec.min, max: spec.max, step: spec.step || (spec.t === 'int' ? 1 : 0.1), precision: spec.precision || (spec.t === 'int' ? 0 : 3), int: spec.t === 'int', onChange: onC }); break;
      case 'bool': ctl = checkbox({ value: get(), onChange: onC }); break;
      case 'text': ctl = textInput({ value: get(), onChange: onC }); break;
      case 'color': ctl = colorInput({ value: get(), onChange: onC }); break;
      case 'range': ctl = sliderInput({ value: get(), min: spec.min, max: spec.max, step: spec.step, precision: spec.precision === undefined ? 2 : spec.precision, numMin: spec.numMin, numMax: spec.numMax, onChange: onC }); break;
      case 'vec3': ctl = vecInput({ value: get(), step: spec.step || 0.1, onChange: onC }); break;
      case 'select': ctl = selectInput({ value: get(), options: spec.options, onChange: v => onC(spec.num ? +v : v) }); break;
      default: return;
    }
    this.refreshers.push(() => ctl.set(get())); container.appendChild(row(spec.label, ctl, { tip: spec.tip || '' }).el);
  }
  fields(container, specs) { for (const s of specs) { if (s.node) container.appendChild(s.node); else this.field(container, s); } return container; }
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
    // 昼と夜・天気（右パネルは基盤を数値で調整する場所。チップは初期値として折りたたむ）
    {
      const w = normalizeWeather(st.scene.environment.weather);
      const set = (patch, name) => { st.setScenePath('environment.weather', { ...normalizeWeather(st.scene.environment.weather), ...patch }, { name }); f.render(); };
      const chip = (item, on, onclick) => h('button.weather-chip' + (on ? '.on' : ''), { title: item.name + 'にする（Undo できます）', onclick }, icon(item.icon), h('span.weather-name', item.name));
      const initial = h('details.initial-values', h('summary', '初期値として使う（任意）: 時間帯と天気'),
        h('div.initial-values-body',
          h('div.weather-head', '時間帯'),
          h('div.weather-grid', ...TIME_OF_DAY.map(t => chip(t, w.enabled && w.timeOfDay === t.id, () => set({ enabled: true, timeOfDay: t.id }, '時間帯: ' + t.name)))),
          h('div.weather-head', '天気'),
          h('div.weather-grid', ...WEATHER_KINDS.map(k => chip(k, w.enabled && w.kind === k.id, () => set({ enabled: true, kind: k.id }, '天気: ' + k.name)))),
          note('押すと空・霧・昼夜・粒子の数値がまとめて入ります。入れた後は下の数値を自由に変えてください。')));
      const b = h('div.sec-body-pad',
        h('div.small.dim', '空・雲・霧・雨・太陽は、下の数値を直接調整して作ります。時間帯と天気のチップは出発点の初期値としてだけ置いています。'));
      if (w.enabled) {
        f.fields(b, [
          { path: E + 'weather.strength', label: '天気の強さ', t: 'range', min: 0, max: 2, step: 0.05 },
          { path: E + 'weather.animateTime', label: 'Play 中に時間を進める', t: 'bool' }]);
        b.append(h('div.row', h('button', { onclick: () => set({ enabled: false }, '天気の初期値を切る') }, '手動設定に戻す')),
          note('天気の初期値が有効な間、空・霧・昼夜・環境光は初期値が優先されます（下の手動設定は保持され、切ると戻ります）。雨・雪・霧はカメラの周りに降ります。'));
      }
      b.append(initial);
      el.appendChild(section('昼と夜・天気', b, { key: 'weather' }));
    }
    // 空・雲・霧・雨（段階4）。数値はスライダー＋直接入力（sliderInput は数値欄付き）。
    // 雲・雨の数値を触ると override=true になり、天気プリセットに上書きされなくなる。
    {
      const b = h('div.sec-body-pad');
      const head = t => b.appendChild(h('div.weather-head', t));
      const Q = [['low', '低 (low)'], ['medium', '中 (medium)'], ['high', '高 (high)']];
      const cloudOn = s => s.environment.cloud && s.environment.cloud.enabled;
      const rainOn = s => s.environment.rain && s.environment.rain.enabled;
      const cf = (key, label, min, max, step, precision) => ({ path: E + 'cloud.' + key, whole: E + 'cloud', key, label, t: 'range', min, max, step, precision, show: cloudOn });
      const rf = (key, label, min, max, step, precision) => ({ path: E + 'rain.' + key, whole: E + 'rain', key, label, t: 'range', min, max, step, precision, show: rainOn });
      head('大気散乱の空');
      f.fields(b, [
        { path: E + 'sky.atmosphere.enabled', label: '大気散乱を有効', t: 'bool', rebuild: true },
        { path: E + 'sky.atmosphere.scattering', label: '散乱の強さ', t: 'range', min: 0, max: 2, step: 0.01, show: s => s.environment.sky.atmosphere && s.environment.sky.atmosphere.enabled },
        { path: E + 'sky.atmosphere.haze', label: 'かすみ（空気遠近）の強さ', t: 'range', min: 0, max: 1, step: 0.01, show: s => s.environment.sky.atmosphere && s.environment.sky.atmosphere.enabled },
        { path: E + 'sky.atmosphere.hazeNear', label: 'かすみ開始距離 (m)', t: 'range', min: 0, max: 2000, step: 10, precision: 0, show: s => s.environment.sky.atmosphere && s.environment.sky.atmosphere.enabled },
        { path: E + 'sky.atmosphere.hazeFar', label: 'かすみ終端距離 (m)', t: 'range', min: 0, max: 5000, step: 10, precision: 0, show: s => s.environment.sky.atmosphere && s.environment.sky.atmosphere.enabled },
        { path: E + 'sky.atmosphere.redness', label: '朝夕の赤み', t: 'range', min: 0, max: 2, step: 0.01, show: s => s.environment.sky.atmosphere && s.environment.sky.atmosphere.enabled }]);
      head('雲');
      f.fields(b, [
        { path: E + 'cloud.enabled', label: '雲を有効', t: 'bool', rebuild: true },
        cf('coverage', '曇り度合い', 0, 1, 0.01), cf('high', '高い雲の量', 0, 1, 0.01), cf('low', '低い雲の量', 0, 1, 0.01), cf('storm', '雨雲の量', 0, 1, 0.01),
        cf('windDirection', '風向き (°)', 0, 360, 1, 0), cf('windSpeed', '風の速さ (m/s)', 0, 30, 0.1, 1), cf('seed', '種 (seed)', 0, 999, 1, 0),
        cf('baseHeight', '雲底の高さ (m)', 0, 500, 1, 0), cf('thickness', '雲の厚み (m)', 0, 200, 0.5, 1), cf('shadowStrength', '雲の影の強さ', 0, 1, 0.01),
        { path: E + 'cloud.quality', label: '雲の品質', t: 'select', options: Q, show: cloudOn },
        { path: E + 'cloud.override', label: '天気より優先', t: 'bool', show: cloudOn, tip: 'ON の間、天気プリセットは雲の数値を上書きしません。数値を触ると自動で ON になります' }]);
      head('霧（ボリューム・日差しの筋）');
      f.fields(b, [
        { path: E + 'fog.volumetric.enabled', label: 'ボリュームフォグを有効', t: 'bool', rebuild: true },
        { path: E + 'fog.volumetric.strength', label: '霧の筋の強さ', t: 'range', min: 0, max: 1, step: 0.01, show: s => s.environment.fog.volumetric && s.environment.fog.volumetric.enabled },
        { path: E + 'fog.volumetric.godrayStrength', label: '日差しの筋の強さ', t: 'range', min: 0, max: 1, step: 0.01, show: s => s.environment.fog.volumetric && s.environment.fog.volumetric.enabled },
        { path: E + 'fog.volumetric.quality', label: '霧の品質', t: 'select', options: Q, show: s => s.environment.fog.volumetric && s.environment.fog.volumetric.enabled }]);
      b.append(note('場所を指定する局所霧は、作成メニューの「局所霧」から置けます（位置・大きさは通常の物と同じ）。'));
      head('雨・水たまり・濡れ');
      f.fields(b, [
        { path: E + 'rain.enabled', label: '雨を有効', t: 'bool', rebuild: true },
        rf('rate', '雨の量（毎秒）', 0, 5000, 10, 0), rf('speed', '落ちる速さ (m/s)', 0, 40, 0.5, 1), rf('streakLength', '筋の長さ (m)', 0, 3, 0.05),
        rf('windDirection', '風向き (°)', 0, 360, 1, 0), rf('windStrength', '風の強さ (m/s)', 0, 20, 0.1, 1),
        rf('splash', '地面の跳ね', 0, 1, 0.01), rf('puddleCoverage', '水たまりの割合', 0, 1, 0.01), rf('wetness', '濡れ具合', 0, 1, 0.01),
        rf('dryTime', '乾くまでの時間 (秒)', 0, 600, 1, 0), rf('seed', '種 (seed)', 0, 999, 1, 0),
        { path: E + 'rain.quality', label: '雨の品質', t: 'select', options: Q, show: rainOn },
        { path: E + 'rain.override', label: '天気より優先', t: 'bool', show: rainOn, tip: 'ON の間、天気プリセットは雨の数値を上書きしません。数値を触ると自動で ON になります' }]);
      head('雪の積もり');
      f.fields(b, [
        { path: E + 'snowAccumulation.enabled', label: '雪の積もりを有効', t: 'bool', rebuild: true },
        { path: E + 'snowAccumulation.amount', label: '積もり具合', t: 'range', min: 0, max: 1, step: 0.01, show: s => s.environment.snowAccumulation && s.environment.snowAccumulation.enabled },
        { path: E + 'snowAccumulation.color', label: '雪の色', t: 'color', show: s => s.environment.snowAccumulation && s.environment.snowAccumulation.enabled }]);
      b.append(note('天気プリセットが有効な間、雲・雨などは天気に合わせて自動で切り替わります（「天気より優先」が ON のものは除く）。ここで数値を触ると自動で優先 ON になり、天気を切れば手動設定に戻ります。'));
      el.appendChild(section('空・雲・霧・雨', b, { key: 'sky-cloud-rain' }));
    }
    // 太陽（時刻・方位・高度・円盤）
    {
      const S = E + 'light.sun.', env = st.scene.environment, manual = s => s.environment.light.sun.mode === 'manual';
      const b = h('div.sec-body-pad');
      // 「直接」を選ぶと連動も ON にする（1 回の Undo で戻る。連動は下のチェックで切れる）
      const modeCtl = selectInput({ value: env.light.sun.mode, options: [['time', '時刻'], ['manual', '方位と高度を直接']], onChange: v => { const cur = st.scene.environment.light.sun; st.setScenePath('environment.light.sun', { ...cur, mode: v, link: v === 'manual' ? true : cur.link }, { name: '太陽の位置の決め方の変更' }); f.render(); } });
      f.fields(b, [
        { node: row('位置の決め方', modeCtl).el },
        { path: E + 'dayNight.time', label: '時刻 (0–24)', t: 'range', min: 0, max: 24, step: 0.05, show: s => !manual(s) },
        { path: S + 'azimuthDeg', label: '方位 (°)', t: 'range', min: -180, max: 180, step: 1, show: manual, tip: '0 = -Z（奥）、+90 = +X（右）、時計回りが正' },
        { path: S + 'elevationDeg', label: '高度 (°)', t: 'range', min: -10, max: 90, step: 0.5, show: manual },
        { path: S + 'link', label: '空・霧・光を連動', t: 'bool', rebuild: true, tip: '太陽の高度に合わせて空、霧、環境光、方向光の色と強さを変えます' },
        { path: S + 'discEnabled', label: '太陽の円盤', t: 'bool', rebuild: true },
        { path: S + 'discSizeDeg', label: '大きさ（直径 °）', t: 'range', min: 0.5, max: 10, step: 0.1, numMin: 0.2, numMax: 30, show: s => s.environment.light.sun.discEnabled },
        { path: S + 'glow', label: 'にじみ', t: 'range', min: 0, max: 4, step: 0.05, show: s => s.environment.light.sun.discEnabled }]);
      if (env.weather && env.weather.enabled) b.append(note('天気プリセットが有効な間はプリセットが優先され、方位・高度の指定と連動は使いません（値は保持されます）。円盤は晴れのときだけ出ます。'));
      else b.append(note('方位は 0 度が -Z、+90 度が +X です。連動中は、方向光と環境光に設定した色と強さが倍率として掛かります。「時刻」で連動を切ると、昼夜サイクル有効時はサイクルが、無効時は方向光の向きが使われます。'));
      if (env.light.sun.discEnabled && !env.sky.enabled && !(env.weather && env.weather.enabled)) b.append(note('円盤は空シェーダで描くため、下の Sky（空）を有効にすると表示されます。'));
      b.append(h('div.row', h('button', { onclick: () => openLightSample(st) }, '光の見本シーンを追加')));
      el.appendChild(section('太陽', b, { key: 'sun' }));
    }
    sec('影の質感 / AO', [{ path: E + 'light.shadow.softness', label: '影の柔らかさ', t: 'range', min: 0, max: 4, step: 0.1, tip: 'ぼかし半径（影テクセル）。1 が従来と同じ' },
      { path: E + 'light.shadow.darkness', label: '影の濃さ', t: 'range', min: 0, max: 1, step: 0.01, tip: '0 = 影なし、1 = 通常' },
      { path: E + 'light.ao.enabled', label: 'AO（接地の暗がり）', t: 'bool', rebuild: true },
      { path: E + 'light.ao.strength', label: 'AO の強さ', t: 'range', min: 0, max: 3, step: 0.05, show: s => s.environment.light.ao.enabled },
      { path: E + 'light.ao.radius', label: 'AO の半径 (m)', t: 'range', min: 0.05, max: 3, step: 0.05, numMax: 5, show: s => s.environment.light.ao.enabled }],
      '影の設定は、影を持つすべての光に効きます。AO は深度から計算する画面空間の近似で、直接光の当たる面も少し暗くなります。');
    sec('背景 / 環境光', [{ path: E + 'background', label: '背景色', t: 'color', tip: 'Sky・昼夜サイクルが有効な間は空の色が優先されます' }, { path: E + 'ambient.color', label: '環境光の色', t: 'color' }, { path: E + 'ambient.intensity', label: '環境光の強さ', t: 'range', min: 0, max: 2, step: 0.01 }]);
    sec('Sky（空）', [{ path: E + 'sky.enabled', label: '有効', t: 'bool', rebuild: true }, { path: E + 'sky.topColor', label: '天頂の色', t: 'color', show: s => s.environment.sky.enabled }, { path: E + 'sky.horizonColor', label: '地平線の色', t: 'color', show: s => s.environment.sky.enabled }, { path: E + 'sky.nightColor', label: '夜の色', t: 'color', show: s => s.environment.sky.enabled },
      { path: E + 'sky.stars', label: '星', t: 'bool', show: s => s.environment.sky.enabled }, { path: E + 'sky.starCount', label: '星の数', t: 'int', min: 0, max: 20000, show: s => s.environment.sky.enabled && s.environment.sky.stars }], 'グラデーションドームと星です。大気散乱・雲は下の「空・雲・霧・雨」で設定します。');
    sec('Day / Night Cycle', [{ path: E + 'dayNight.enabled', label: '有効', t: 'bool', rebuild: true }, { path: E + 'dayNight.time', label: '時刻 (0–24)', t: 'range', min: 0, max: 24, step: 0.05, show: s => s.environment.dayNight.enabled }, { path: E + 'dayNight.dayLength', label: '1 日の長さ (秒)', t: 'num', min: 5, step: 10, show: s => s.environment.dayNight.enabled }, { path: E + 'dayNight.animate', label: 'Play 中に時間を進める', t: 'bool', show: s => s.environment.dayNight.enabled }],
      '最初の Directional Light（太陽）の向き・強さ、環境光、空の色を時刻で駆動します。編集中は固定の時刻で表示します。');
    sec('Fog（霧）', [{ path: E + 'fog.enabled', label: '有効', t: 'bool', rebuild: true }, { path: E + 'fog.color', label: '色', t: 'color', show: s => s.environment.fog.enabled }, { path: E + 'fog.density', label: '密度', t: 'num', min: 0, step: 0.002, precision: 4, show: s => s.environment.fog.enabled }, { path: E + 'fog.near', label: '開始距離', t: 'num', min: 0, step: 5, show: s => s.environment.fog.enabled }, { path: E + 'fog.far', label: '終端距離', t: 'num', min: 1, step: 10, show: s => s.environment.fog.enabled }, { path: E + 'fog.heightFalloff', label: '高さ減衰', t: 'num', min: 0, step: 0.01, precision: 3, show: s => s.environment.fog.enabled }, { path: E + 'fog.baseHeight', label: '基準高さ', t: 'num', step: 1, show: s => s.environment.fog.enabled }]);
    sec('Water（水面）', [{ path: E + 'water.enabled', label: '有効', t: 'bool', rebuild: true }, { path: E + 'water.height', label: '水面の高さ (m)', t: 'num', step: 0.5, show: s => s.environment.water.enabled }, { path: E + 'water.size', label: 'サイズ (m)', t: 'num', min: 10, step: 50, show: s => s.environment.water.enabled }, { path: E + 'water.color', label: '色', t: 'color', show: s => s.environment.water.enabled }, { path: E + 'water.opacity', label: '不透明度', t: 'range', min: 0, max: 1, step: 0.01, show: s => s.environment.water.enabled }, { path: E + 'water.waveAmplitude', label: '波の高さ', t: 'num', min: 0, step: 0.01, show: s => s.environment.water.enabled }, { path: E + 'water.waveFrequency', label: '波の速さ', t: 'num', min: 0, step: 0.05, show: s => s.environment.water.enabled }, { path: E + 'water.waveLength', label: '波長', t: 'num', min: 0.5, step: 0.5, show: s => s.environment.water.enabled }, { path: E + 'water.segments', label: '分割数', t: 'int', min: 8, max: 256, show: s => s.environment.water.enabled },
      { path: E + 'water.reflectionStrength', label: '反射の強さ', t: 'range', min: 0, max: 1, step: 0.01, show: s => s.environment.water.enabled },
      { path: E + 'water.reflectionResolution', label: '反射の解像度', t: 'select', options: [[0, '切る'], [256, '256'], [512, '512'], [1024, '1024']], num: true, show: s => s.environment.water.enabled },
      { path: E + 'water.refractionStrength', label: '屈折の強さ', t: 'range', min: 0, max: 1, step: 0.01, show: s => s.environment.water.enabled },
      { path: E + 'water.normalStrength', label: 'さざ波の強さ', t: 'range', min: 0, max: 2, step: 0.01, show: s => s.environment.water.enabled },
      { path: E + 'water.normalScale', label: 'さざ波の細かさ', t: 'num', min: 0.05, max: 8, step: 0.05, show: s => s.environment.water.enabled },
      { path: E + 'water.flowSpeed', label: '流れの速さ', t: 'range', min: 0, max: 2, step: 0.01, show: s => s.environment.water.enabled },
      { path: E + 'water.flowDirectionDeg', label: '流れの向き (度)', t: 'num', min: 0, max: 360, step: 5, show: s => s.environment.water.enabled },
      { path: E + 'water.depthDistance', label: '深さの色の距離 (m)', t: 'num', min: 0.1, max: 200, step: 0.5, show: s => s.environment.water.enabled },
      { path: E + 'water.shallowColor', label: '浅い所の色', t: 'color', show: s => s.environment.water.enabled },
      { path: E + 'water.deepColor', label: '深い所の色', t: 'color', show: s => s.environment.water.enabled },
      { path: E + 'water.skyColor', label: '空の映り込み色', t: 'color', show: s => s.environment.water.enabled },
      { path: E + 'water.foamWidth', label: '岸の泡の幅 (m)', t: 'num', min: 0, max: 20, step: 0.1, show: s => s.environment.water.enabled },
      { path: E + 'water.foamStrength', label: '岸の泡の強さ', t: 'range', min: 0, max: 1, step: 0.01, show: s => s.environment.water.enabled },
      { path: E + 'water.causticsStrength', label: '水底の光模様（代替）', t: 'range', min: 0, max: 1, step: 0.01, show: s => s.environment.water.enabled },
      { path: E + 'water.sunGlitter', label: '太陽の光の道', t: 'range', min: 0, max: 4, step: 0.05, show: s => s.environment.water.enabled },
      { path: E + 'water.rippleSize', label: '波紋の大きさ', t: 'num', min: 0.05, max: 20, step: 0.1, show: s => s.environment.water.enabled },
      { path: E + 'water.rippleLife', label: '波紋の寿命 (秒)', t: 'num', min: 0.1, max: 30, step: 0.1, show: s => s.environment.water.enabled }],
      '平面反射・画面内屈折・深さ色・岸の泡・太陽の光の道・波紋。屈折は画面内だけ、深さと泡は岸距離の近似です（PARTIAL）。水底の光模様は代替パターンです。');
    if (st.scene.environment.water.enabled) {
      const b = h('div.sec-body-pad', h('button', { onclick: () => { const ok = st.viewport && st.viewport.env && st.viewport.env.trialRipple(); if (!ok) toast('水面がまだ描画されていません'); } }, '波紋を試し打ち'));
      el.appendChild(section('波紋', b, { key: 'water-ripple' }));
    }
    sec('Shadow / 品質', [{ path: E + 'shadows.enabled', label: '影', t: 'bool' }, { path: E + 'shadows.mapSize', label: 'シャドウマップ解像度', t: 'select', options: [[512, '512'], [1024, '1024'], [2048, '2048'], [4096, '4096']], num: true }, { path: E + 'quality', label: '品質（上限の初期値）', t: 'select', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']] }],
      '影を落とす光は Directional Light の「影」を ON にしたもの（先頭の 1 灯）。ライトごとの設定は Inspector で行います。');
    const P = E + 'post.', bloomOn = s => s.environment.post.bloom.enabled, tm = st.scene.environment.post.toneMapping;
    const on = key => s => !!(s.environment.post[key] && s.environment.post[key].enabled);
    const head = t => ({ node: h('div.weather-head', t) });
    const tone = [];
    {
      // 方式の「なし」は enabled:false として保存する
      const b = h('div'); const ctl = selectInput({ value: tm.enabled ? tm.mode : 'none', options: [['none', 'なし'], ['aces', 'ACES'], ['reinhard', 'Reinhard'], ['filmic', 'Filmic']], onChange: v => { const cur = st.scene.environment.post.toneMapping; st.setScenePath(P + 'toneMapping', v === 'none' ? { ...cur, enabled: false } : { ...cur, enabled: true, mode: v }, { name: 'トーンマッピングの変更' }); f.render(); } });
      b.append(row('トーンマッピング', ctl).el);
      tone.push({ node: b });
      tone.push({ path: P + 'toneMapping.exposure', label: '露出', t: 'range', min: 0.1, max: 4, step: 0.01, numMin: 0, numMax: 16, show: s => s.environment.post.toneMapping.enabled },
        { path: P + 'bloom.enabled', label: 'ブルーム', t: 'bool', rebuild: true },
        { path: P + 'bloom.intensity', label: 'ブルームの強さ', t: 'range', min: 0, max: 2, step: 0.01, numMax: 5, show: bloomOn },
        { path: P + 'bloom.threshold', label: 'しきい値', t: 'range', min: 0, max: 2, step: 0.01, numMax: 10, show: bloomOn },
        { path: P + 'bloom.softKnee', label: 'しきい値の柔らかさ', t: 'range', min: 0, max: 1, step: 0.01, show: bloomOn, tip: 'しきい値付近をなめらかに効かせる幅（softKnee）。0 は従来どおり' },
        { path: P + 'bloom.radius', label: '広がり', t: 'range', min: 0, max: 3, step: 0.05, numMax: 8, show: bloomOn, tip: '光のにじみの広がり（radius）。1 が標準' },
        { path: P + 'bloom.iterations', label: 'ぼかし段数', t: 'range', min: 1, max: 6, step: 1, precision: 0, show: bloomOn });
    }
    // カメラ仕上げ（段階5）: 味付け4種のスイッチとは独立に効く。数値はスライダー＋直接入力。
    const finish = [
      head('アンチエイリアス'),
      { path: P + 'antialias.enabled', label: 'アンチエイリアス', t: 'bool', rebuild: true },
      { path: P + 'antialias.mode', label: '方式', t: 'select', options: [['fxaa', 'FXAA（軽い）'], ['msaa', 'MSAA（きれい）'], ['both', '両方']], show: on('antialias') },
      { path: P + 'antialias.samples', label: 'サンプル数', t: 'range', min: 1, max: 16, step: 1, precision: 0, show: on('antialias'), tip: 'MSAA のサンプル数。多いほどきれいで重くなります' },
      { path: P + 'antialias.strength', label: '強さ', t: 'range', min: 0, max: 2, step: 0.01, show: on('antialias'), tip: 'FXAA の強さ' },
      head('被写界深度（DOF）'),
      { path: P + 'depthOfField.enabled', label: '被写界深度', t: 'bool', rebuild: true },
      { path: P + 'depthOfField.focusDistance', label: '焦点距離 (m)', t: 'range', min: 0.1, max: 100, step: 0.1, precision: 1, numMin: 0.01, numMax: 10000, show: on('depthOfField'), tip: 'ピントが合う距離' },
      { path: P + 'depthOfField.focusRange', label: '焦点範囲 (m)', t: 'range', min: 0.1, max: 100, step: 0.1, precision: 1, numMin: 0.01, numMax: 10000, show: on('depthOfField'), tip: 'ピントが合う範囲の広さ' },
      { path: P + 'depthOfField.aperture', label: '絞り (F値)', t: 'range', min: 0.7, max: 22, step: 0.1, precision: 1, numMin: 0.5, numMax: 64, show: on('depthOfField'), tip: '小さいほどぼけが強くなります' },
      { path: P + 'depthOfField.focalLength', label: 'レンズ焦点距離 (mm)', t: 'range', min: 8, max: 200, step: 1, precision: 0, numMin: 1, numMax: 1000, show: on('depthOfField') },
      { path: P + 'depthOfField.maxBlur', label: '最大ぼかし (px)', t: 'range', min: 0, max: 64, step: 1, precision: 0, numMax: 256, show: on('depthOfField') },
      head('モーションブラー'),
      { path: P + 'motionBlur.enabled', label: 'モーションブラー', t: 'bool', rebuild: true },
      { path: P + 'motionBlur.strength', label: '強さ', t: 'range', min: 0, max: 2, step: 0.01, show: on('motionBlur') },
      { path: P + 'motionBlur.shutter', label: 'シャッター', t: 'range', min: 0, max: 1, step: 0.01, numMax: 2, show: on('motionBlur'), tip: 'シャッターが開いている割合。大きいほど流れが長くなります' },
      { path: P + 'motionBlur.samples', label: 'サンプル数', t: 'range', min: 1, max: 32, step: 1, precision: 0, numMax: 64, show: on('motionBlur') },
      head('ビネット'),
      { path: P + 'vignette.enabled', label: 'ビネット', t: 'bool', rebuild: true },
      { path: P + 'vignette.strength', label: '強さ', t: 'range', min: 0, max: 1, step: 0.01, numMax: 2, show: on('vignette') },
      { path: P + 'vignette.radius', label: '半径', t: 'range', min: 0, max: 2, step: 0.01, show: on('vignette'), tip: '暗くなり始める位置。小さいほど中心に寄ります' },
      { path: P + 'vignette.softness', label: '柔らかさ', t: 'range', min: 0, max: 1, step: 0.01, numMax: 2, show: on('vignette') },
      head('色調整'),
      { path: P + 'colorGrade.enabled', label: '色調整', t: 'bool', rebuild: true },
    ];
    {
      // プリセットを選ぶと数値へ反映され、以後は数値を直接編集できる（編集すると custom になる）
      const cg = st.scene.environment.post.colorGrade;
      if (cg && cg.enabled) {
        const b = h('div');
        const ctl = selectInput({ value: cg.preset || 'custom', options: [['custom', 'カスタム'], ['natural', '自然'], ['warm', '暖かい'], ['cool', '涼しい'], ['vivid', '鮮やか'], ['mono', 'モノクロ']], onChange: v => { const cur = st.scene.environment.post.colorGrade; st.setScenePath(P + 'colorGrade', applyColorGradePreset(cur, v), { name: '色調整プリセットの変更' }); f.render(); } });
        b.append(row('初期値', ctl).el);
        finish.push({ node: b });
      }
      const cgNum = (key, label, min, max, tip) => ({ path: P + 'colorGrade.' + key, whole: P + 'colorGrade', key, also: { preset: 'custom' }, label, t: 'range', min, max, step: 0.01, numMin: key === 'temperature' || key === 'tint' ? -2 : 0, numMax: key === 'temperature' || key === 'tint' ? 2 : 4, show: on('colorGrade'), tip });
      finish.push(
        cgNum('saturation', '彩度', 0, 2, '1 が標準。0 でモノクロ'),
        cgNum('contrast', 'コントラスト', 0, 2, '1 が標準'),
        cgNum('temperature', '色温度', -1, 1, '正で暖かく、負で涼しく'),
        cgNum('tint', '色合い', -1, 1, '正で赤紫寄り、負で緑寄り'));
    }
    sec('Post Processing', [...tone, ...finish,
      head('味付けエフェクト'),
      { path: E + 'post.enabled', label: '味付けエフェクト', t: 'bool', rebuild: true, tip: '下の 4 種のスイッチ。トーンマッピング・ブルーム・カメラ仕上げはこれに関係なく効きます' },
      { path: E + 'post.posterize.enabled', label: 'ポスタライズ', t: 'bool', show: s => s.environment.post.enabled }, { path: E + 'post.posterize.levels', label: '階調数', t: 'int', min: 2, max: 32, show: s => s.environment.post.enabled && s.environment.post.posterize.enabled },
      { path: E + 'post.dithering.enabled', label: 'ディザリング', t: 'bool', show: s => s.environment.post.enabled }, { path: E + 'post.dithering.strength', label: '強さ', t: 'range', min: 0, max: 0.5, step: 0.01, show: s => s.environment.post.enabled && s.environment.post.dithering.enabled },
      { path: E + 'post.outline.enabled', label: 'アウトライン', t: 'bool', show: s => s.environment.post.enabled }, { path: E + 'post.outline.threshold', label: 'しきい値', t: 'range', min: 0.01, max: 1, step: 0.01, show: s => s.environment.post.enabled && s.environment.post.outline.enabled },
      { path: E + 'post.pixelation.enabled', label: 'ピクセル化', t: 'bool', show: s => s.environment.post.enabled }, { path: E + 'post.pixelation.pixelSize', label: 'ピクセルサイズ', t: 'int', min: 1, max: 16, show: s => s.environment.post.enabled && s.environment.post.pixelation.enabled }],
      'トーンマッピング・ブルーム・アンチエイリアス・被写界深度（DOF）・モーションブラー・ビネット・色調整は、味付けエフェクトとは独立に単独で ON にできます。AO は「影の質感 / AO」にあります。');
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
