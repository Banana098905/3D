/*
 * FoundationPanel: 右パネル「基盤」タブのネイティブ編集。
 * iframe の基盤ページを突っ込む形ではなく、ここで調整した数値が scene の物
 * （発生器・ビーム・クリップ・制約・状態グラフ・カメラ追従・マテリアル・音・
 * 地形など）にそのまま効き、編集プレビューと Play の両方で試せる。
 * データは entity component と scene.foundation に保存され、Undo できる。
 */
import { h, clear, btn } from './dom.js?v=2026-12-30-bootfix1';
import { row, section, numberInput, sliderInput, checkbox, textInput, selectInput, colorInput, vecInput, refInput } from './fields.js?v=2026-12-30-bootfix1';
import { FOUNDATION_COMPONENTS, FOUNDATION_LABEL, normalizeEmitter, normalizeBeam, normalizeClip, normalizeConstraint, normalizeStateGraph, normalizeCameraRig, normalizeSceneFoundation, TRACK_PROPERTIES, isColorProperty, perfReport, deepDiff, solveTwoBone, sampleCurve } from '../core/foundation.js?v=2026-12-30-bootfix1';
import { normalizeAudio } from '../core/sounds.js?v=2026-12-30-bootfix1';
import { normalizeTerrainComponent, generateHeightsFromGeneration } from '../core/terrain-patch.js?v=2026-12-30-bootfix1';
import { clone } from '../core/util.js?v=2026-12-30-bootfix1';

const NORMALIZERS = { Emitter: normalizeEmitter, Beam: normalizeBeam, Clip: normalizeClip, Constraint: normalizeConstraint, StateGraph: normalizeStateGraph, CameraRig: normalizeCameraRig };

export class FoundationPanel {
  constructor(studio, el) {
    this.studio = studio; this.el = el;
    el.classList.add('foundation-panel');
    this._baseline = null; this._renderQueued = false;
    studio.on('selection', () => this.schedule());
    studio.on('scene', () => this.schedule());
    studio.on('project', () => this.schedule());
    studio.on('change', c => { if (c.kind === 'structure') this.schedule(); });
    this.render();
  }
  schedule() {
    if (this._renderQueued) return;
    this._renderQueued = true;
    requestAnimationFrame(() => { this._renderQueued = false; this.render(); });
  }
  get rt() { return this.studio.foundation || (this.studio.viewport && this.studio.viewport.foundation) || null; }
  get scene() { return this.studio.scene; }
  get selected() { const id = this.studio.primary; return id && this.scene ? this.scene.entities[id] : null; }

  editComp(id, type, fn, name, mergeKey) {
    const e = this.scene.entities[id]; if (!e || !e.components[type]) return;
    const next = NORMALIZERS[type](clone(e.components[type]));
    fn(next);
    this.studio.setEntityPath([id], 'components.' + type, NORMALIZERS[type](next), { name: name || FOUNDATION_LABEL[type] + 'の変更', mergeKey: mergeKey || null });
  }
  editSceneFoundation(fn, name, mergeKey) {
    const next = normalizeSceneFoundation(clone(this.scene.foundation || {}));
    fn(next);
    this.studio.setScenePath('foundation', normalizeSceneFoundation(next), { name: name || 'scene基盤の変更', mergeKey: mergeKey || null });
  }
  entityOptions() { return Object.values(this.scene.entities).map(e => [e.id, e.name]); }
  num(label, value, onChange, opts = {}) {
    const ctl = opts.slider
      ? sliderInput({ value, min: opts.min ?? 0, max: opts.max ?? 1, step: opts.step ?? 0.01, precision: opts.precision ?? 2, numMin: opts.numMin ?? -Infinity, numMax: opts.numMax ?? Infinity, onChange: v => onChange(v) })
      : numberInput({ value, step: opts.step ?? 0.1, precision: opts.precision ?? 3, min: opts.min ?? -Infinity, max: opts.max ?? Infinity, onChange: v => onChange(v) });
    return row(label, ctl, { tip: opts.tip || '' }).el;
  }
  compNum(id, type, label, key, opts = {}) {
    const c = NORMALIZERS[type](this.scene.entities[id].components[type]);
    return this.num(label, c[key], v => this.editComp(id, type, n => { n[key] = v; }, null, 'foundation.' + type + '.' + key), opts);
  }
  compCheck(id, type, label, key) {
    const c = NORMALIZERS[type](this.scene.entities[id].components[type]);
    return row(label, checkbox({ value: c[key], onChange: v => { this.editComp(id, type, n => { n[key] = v; }); this.schedule(); } })).el;
  }
  compSelect(id, type, label, key, options) {
    const c = NORMALIZERS[type](this.scene.entities[id].components[type]);
    return row(label, selectInput({ value: c[key], options, onChange: v => { this.editComp(id, type, n => { n[key] = v; }); this.schedule(); } })).el;
  }
  compVec(id, type, label, key) {
    const c = NORMALIZERS[type](this.scene.entities[id].components[type]);
    return row(label, vecInput({ value: c[key], step: 0.1, onChange: v => this.editComp(id, type, n => { n[key] = v; }, null, 'foundation.' + type + '.' + key) })).el;
  }
  compRef(id, type, label, key, assetType) {
    const c = NORMALIZERS[type](this.scene.entities[id].components[type]);
    const options = assetType ? () => this.studio.assets.list(assetType).map(a => [a.id, a.name]) : () => this.entityOptions();
    return row(label, refInput({ value: c[key], options, dropAssetTypes: assetType ? [assetType] : null, onChange: v => { this.editComp(id, type, n => { n[key] = v; }); this.schedule(); } })).el;
  }

  curveEditor(label, points, onChange) {
    const wrap = h('div.foundation-curve');
    const canvas = h('canvas', { width: 260, height: 64, style: { width: '100%', height: '64px', background: 'rgba(100,116,139,.15)', borderRadius: '6px', touchAction: 'none' } });
    const draw = pts => {
      const ctx = canvas.getContext('2d'); if (!ctx) return;
      const W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(148,163,184,.35)'; ctx.beginPath(); ctx.moveTo(0, H - 8); ctx.lineTo(W, H - 8); ctx.stroke();
      const maxV = Math.max(1.2, ...pts.map(p => p.v));
      ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 2; ctx.beginPath();
      for (let i = 0; i <= 60; i++) {
        const t = i / 60, v = sampleCurve(pts, t);
        const x = t * (W - 12) + 6, y = H - 8 - (v / maxV) * (H - 18);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke(); ctx.fillStyle = '#facc15';
      for (const p of pts) { const x = p.t * (W - 12) + 6, y = H - 8 - (p.v / maxV) * (H - 18); ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fill(); }
    };
    draw(points);
    let dragIdx = -1;
    const posOf = ev => {
      const r = canvas.getBoundingClientRect();
      const t = Math.min(1, Math.max(0, ((ev.clientX - r.left) / r.width * canvas.width - 6) / (canvas.width - 12)));
      const maxV = Math.max(1.2, ...points.map(p => p.v));
      const v = Math.max(0, (canvas.height - 8 - (ev.clientY - r.top) / r.height * canvas.height) / (canvas.height - 18) * maxV);
      return { t, v };
    };
    canvas.addEventListener('pointerdown', ev => {
      const { t, v } = posOf(ev);
      let best = -1, bd = 0.08;
      points.forEach((p, i) => { const d = Math.abs(p.t - t); if (d < bd) { bd = d; best = i; } });
      if (best < 0) { points = points.concat([{ t, v, e: 'smooth' }]).sort((a, b) => a.t - b.t); best = points.findIndex(p => p.t === t); onChange(points); }
      dragIdx = best; canvas.setPointerCapture(ev.pointerId);
    });
    canvas.addEventListener('pointermove', ev => {
      if (dragIdx < 0) return;
      const { t, v } = posOf(ev);
      points = points.map((p, i) => i === dragIdx ? { ...p, t, v } : p).sort((a, b) => a.t - b.t);
      dragIdx = points.findIndex(p => p.t === t);
      draw(points); onChange(points);
    });
    canvas.addEventListener('pointerup', () => { dragIdx = -1; this.schedule(); });
    wrap.append(h('div.small.dim', label + '（点はドラッグ、空きを押すと点が増えます）'), canvas);
    points.forEach((p, i) => {
      wrap.append(h('div.foundation-row',
        numberInput({ value: p.t, step: 0.05, precision: 2, min: 0, max: 1, onChange: v => { onChange(points.map((q, k) => k === i ? { ...q, t: v } : q)); this.schedule(); } }).el,
        numberInput({ value: p.v, step: 0.1, precision: 2, onChange: v => onChange(points.map((q, k) => k === i ? { ...q, v } : q)) }).el,
        selectInput({ value: p.e, options: [['smooth', 'なめらか'], ['linear', '直線'], ['step', '階段']], onChange: v => { onChange(points.map((q, k) => k === i ? { ...q, e: v } : q)); this.schedule(); } }).el,
        btn('削除', () => { if (points.length > 1) { onChange(points.filter((q, k) => k !== i)); this.schedule(); } })));
    });
    return wrap;
  }
  gradientEditor(label, stops, onChange) {
    const wrap = h('div.foundation-gradient');
    const bar = h('div', { style: { height: '18px', borderRadius: '5px', background: 'linear-gradient(90deg,' + stops.map(s => s.color + ' ' + Math.round(s.t * 100) + '%').join(',') + ')' } });
    wrap.append(h('div.small.dim', label), bar);
    stops.forEach((s, i) => {
      wrap.append(h('div.foundation-row',
        numberInput({ value: s.t, step: 0.05, precision: 2, min: 0, max: 1, onChange: v => { onChange(stops.map((q, k) => k === i ? { ...q, t: v } : q)); this.schedule(); } }).el,
        colorInput({ value: s.color, onChange: v => onChange(stops.map((q, k) => k === i ? { ...q, color: v } : q)) }).el,
        numberInput({ value: s.alpha, step: 0.05, precision: 2, min: 0, max: 1, onChange: v => onChange(stops.map((q, k) => k === i ? { ...q, alpha: v } : q)) }).el,
        btn('削除', () => { if (stops.length > 1) { onChange(stops.filter((q, k) => k !== i)); this.schedule(); } })));
    });
    wrap.append(btn('色の点を足す', () => { onChange(stops.concat([{ t: 0.5, color: '#ffffff', alpha: 1 }]).sort((a, b) => a.t - b.t)); this.schedule(); }));
    return wrap;
  }

  trackEditor(tracks, events, onChangeTracks, onChangeEvents, duration) {
    const wrap = h('div.foundation-tracks');
    const valueNames = normalizeSceneFoundation(this.scene.foundation).values.map(v => v.name);
    const propOptions = TRACK_PROPERTIES.concat(valueNames.map(n => ['value:' + n, '名前付き数値 ' + n]))
      .concat([['post.bloom', 'ポスト 発光'], ['post.vignette', 'ポスト 周辺減光'], ['post.contrast', 'ポスト コントラスト'], ['post.saturation', 'ポスト 彩度'], ['post.warm', 'ポスト 暖かさ']]);
    tracks.forEach((track, ti) => {
      const body = [];
      body.push(row('対象', refInput({ value: track.target, options: () => this.entityOptions(), noneLabel: '(この物 / scene)', onChange: v => { onChangeTracks(tracks.map((t, k) => k === ti ? { ...t, target: v } : t)); this.schedule(); } })).el);
      body.push(row('量', selectInput({ value: track.property, options: propOptions, onChange: v => { onChangeTracks(tracks.map((t, k) => k === ti ? { ...t, property: v } : t)); this.schedule(); } })).el);
      const colorProp = isColorProperty(track.property);
      track.keys.forEach((key, ki) => {
        const editKey = patch => onChangeTracks(tracks.map((t, k) => k === ti ? { ...t, keys: t.keys.map((q, j) => j === ki ? { ...q, ...patch } : q) } : t));
        body.push(h('div.foundation-row', h('span.small.dim', 'キー'),
          numberInput({ value: key.t, step: 0.1, precision: 2, min: 0, onChange: v => { editKey({ t: v }); this.schedule(); } }).el,
          colorProp ? colorInput({ value: key.c, onChange: v => editKey({ c: v }) }).el
            : numberInput({ value: key.v, step: 0.1, precision: 3, onChange: v => editKey({ v }) }).el,
          btn('削除', () => { onChangeTracks(tracks.map((t, k) => k === ti ? { ...t, keys: t.keys.filter((q, j) => j !== ki) } : t)); this.schedule(); })));
        body.push(h('div.foundation-row', h('span.small.dim', '緩急 入/出'),
          numberInput({ value: key.easeIn, step: 0.2, precision: 2, min: -0.9, max: 4, onChange: v => editKey({ easeIn: v }) }).el,
          numberInput({ value: key.easeOut, step: 0.2, precision: 2, min: -0.9, max: 4, onChange: v => editKey({ easeOut: v }) }).el,
          selectInput({ value: key.interp, options: [['smooth', 'なめらか'], ['linear', '直線'], ['step', '階段']], onChange: v => { editKey({ interp: v }); this.schedule(); } }).el));
      });
      body.push(h('div.foundation-row',
        btn('キーを足す', () => {
          const t = this.rt ? Math.min(duration || 2, this.rt.time % Math.max(0.01, duration || 2)) : 0;
          onChangeTracks(tracks.map((tr, k) => k === ti ? { ...tr, keys: tr.keys.concat([{ t: Math.round(t * 100) / 100, v: 0, c: '#ffffff', easeIn: 0, easeOut: 0, interp: 'smooth' }]).sort((a, b) => a.t - b.t) } : tr));
          this.schedule();
        }),
        btn('時間を反転', () => { onChangeTracks(tracks.map((tr, k) => k === ti ? { ...tr, keys: tr.keys.map(q => ({ ...q, t: Math.max(0, (duration || 2) - q.t) })).sort((a, b) => a.t - b.t) } : tr)); this.schedule(); }),
        btn('トラック削除', () => { onChangeTracks(tracks.filter((t, k) => k !== ti)); this.schedule(); })));
      wrap.append(section('トラック ' + (ti + 1) + ': ' + (propOptions.find(o => o[0] === track.property) || [null, track.property])[1], body, { key: 'track' + ti }));
    });
    wrap.append(btn('トラックを足す', () => {
      onChangeTracks(tracks.concat([{ target: null, property: 'position.y', keys: [{ t: 0, v: 0.5, c: '#ffffff', easeIn: 0, easeOut: 0, interp: 'smooth' }, { t: duration || 2, v: 1.5, c: '#ffffff', easeIn: 0, easeOut: 0, interp: 'smooth' }] }]));
      this.schedule();
    }));
    if (events && onChangeEvents) {
      const evBody = [];
      events.forEach((ev, i) => {
        const editEv = patch => onChangeEvents(events.map((q, k) => k === i ? { ...q, ...patch } : q));
        evBody.push(h('div.foundation-row',
          numberInput({ value: ev.t, step: 0.1, precision: 2, min: 0, onChange: v => editEv({ t: v }) }).el,
          textInput({ value: ev.name, placeholder: '名前', onChange: v => editEv({ name: v }) }).el,
          selectInput({ value: ev.sound, options: [['', '(音なし)'], ['click', 'クリック'], ['pop', 'ポップ'], ['bubble', '泡'], ['splash', '水しぶき'], ['success', '成功'], ['chime', 'チャイム'], ['jump', 'ジャンプ']], onChange: v => { editEv({ sound: v }); this.schedule(); } }).el,
          btn('削除', () => { onChangeEvents(events.filter((q, k) => k !== i)); this.schedule(); })));
        evBody.push(h('div.foundation-row', h('span.small.dim', '数値を設定'),
          textInput({ value: ev.valueName, placeholder: '名前', onChange: v => editEv({ valueName: v }) }).el,
          numberInput({ value: ev.value, step: 1, precision: 2, onChange: v => editEv({ value: v }) }).el,
          h('span.small.dim', '条件'),
          textInput({ value: ev.conditionName, placeholder: '名前', onChange: v => editEv({ conditionName: v }) }).el,
          numberInput({ value: ev.conditionValue, step: 1, precision: 2, onChange: v => editEv({ conditionValue: v }) }).el));
      });
      evBody.push(btn('キーイベントを足す', () => { onChangeEvents(events.concat([{ t: 0, name: 'event', sound: '', valueName: '', value: 0, conditionName: '', conditionOp: '>=', conditionValue: 0 }])); this.schedule(); }));
      wrap.append(section('キーイベント（時刻で音・数値・通知）', evBody, { collapsed: true, key: 'events' }));
    }
    return wrap;
  }

  /* ---------------- component ごとの編集 ---------------- */
  emitterEditor(e) {
    const id = e.id, c = normalizeEmitter(e.components.Emitter), body = [];
    body.push(this.compCheck(id, 'Emitter', '有効', 'enabled'));
    body.push(this.compSelect(id, 'Emitter', '発生の形', 'shape', [['point', '点から'], ['sphere', '球の範囲'], ['box', '箱の範囲'], ['cone', '円錐（向き＋広がり）'], ['line', '点から点へ流す']]));
    if (c.shape === 'line') body.push(this.compRef(id, 'Emitter', '流す先（点）', 'target'));
    body.push(this.compNum(id, 'Emitter', '発生数 / 秒', 'rate', { slider: true, min: 0, max: 200, step: 1, precision: 0 }));
    body.push(row('発生数の式（任意）', textInput({ value: c.rateExpr, placeholder: '例 power*40', onChange: v => { this.editComp(id, 'Emitter', n => { n.rateExpr = v; }); this.schedule(); } })).el);
    body.push(this.compNum(id, 'Emitter', 'バースト数', 'burst', { step: 1, precision: 0, min: 0 }));
    body.push(this.compNum(id, 'Emitter', 'バースト間隔 (秒)', 'burstInterval', { step: 0.1, min: 0.01 }));
    body.push(this.compNum(id, 'Emitter', '開始遅れ (秒)', 'delay', { step: 0.1, min: 0 }));
    body.push(this.compNum(id, 'Emitter', '発生時間 (秒、0=ずっと)', 'duration', { step: 0.1, min: 0 }));
    body.push(this.compNum(id, 'Emitter', '寿命 (秒)', 'life', { slider: true, min: 0.05, max: 5, step: 0.05 }));
    body.push(this.compNum(id, 'Emitter', '初速', 'speed', { slider: true, min: 0, max: 10, step: 0.1 }));
    body.push(this.compVec(id, 'Emitter', '向き（ローカル）', 'direction'));
    body.push(this.compNum(id, 'Emitter', '広がり', 'spread', { slider: true, min: 0, max: 2, step: 0.05 }));
    body.push(this.compNum(id, 'Emitter', '発生範囲の半径', 'radius', { step: 0.05, min: 0 }));
    body.push(this.compVec(id, 'Emitter', '箱の大きさ', 'boxSize'));
    body.push(this.compVec(id, 'Emitter', '重力', 'gravity'));
    body.push(this.compVec(id, 'Emitter', '風', 'wind'));
    body.push(this.compNum(id, 'Emitter', '抵抗', 'drag', { slider: true, min: 0, max: 3, step: 0.05 }));
    body.push(this.compNum(id, 'Emitter', '渦の強さ', 'vortex', { step: 0.1 }));
    body.push(this.compVec(id, 'Emitter', '渦の軸', 'vortexAxis'));
    body.push(this.compNum(id, 'Emitter', '引力の強さ', 'attractor', { step: 0.1 }));
    body.push(this.compRef(id, 'Emitter', '引力の中心', 'attractorTarget'));
    body.push(this.compNum(id, 'Emitter', '粒の重さ', 'mass', { step: 0.1, min: 0.001, tip: '力は重さで割って効きます' }));
    body.push(this.compNum(id, 'Emitter', '大きさ', 'size', { slider: true, min: 0.01, max: 1, step: 0.01 }));
    body.push(this.compNum(id, 'Emitter', '回転速度', 'spin', { step: 0.1 }));
    body.push(this.compNum(id, 'Emitter', '不透明度', 'opacity', { slider: true, min: 0, max: 1, step: 0.01 }));
    body.push(this.compCheck(id, 'Emitter', '発光（加算）', 'glow'));
    body.push(h('div.small.dim', 'ばらつき（±の割合）'));
    for (const [label, key] of [['寿命', 'lifeVar'], ['速さ', 'speedVar'], ['大きさ', 'sizeVar'], ['色', 'colorVar'], ['回転', 'spinVar']]) {
      body.push(this.compNum(id, 'Emitter', label + 'のばらつき', key, { slider: true, min: 0, max: 1, step: 0.05 }));
    }
    body.push(this.gradientEditor('色の変化（寿命で移る）', c.gradient, stops => this.editComp(id, 'Emitter', n => { n.gradient = stops; }, null, 'foundation.emitter.gradient')));
    body.push(this.curveEditor('大きさの曲線', c.sizeCurve, pts => this.editComp(id, 'Emitter', n => { n.sizeCurve = pts; }, null, 'foundation.emitter.sizeCurve')));
    body.push(this.curveEditor('透明度の曲線', c.opacityCurve, pts => this.editComp(id, 'Emitter', n => { n.opacityCurve = pts; }, null, 'foundation.emitter.opacityCurve')));
    body.push(this.curveEditor('回転の曲線', c.spinCurve, pts => this.editComp(id, 'Emitter', n => { n.spinCurve = pts; }, null, 'foundation.emitter.spinCurve')));
    body.push(this.compRef(id, 'Emitter', '粒の画像（外から追加・透過可）', 'image', 'texture'));
    body.push(this.compSelect(id, 'Emitter', '透過の扱い', 'alphaMode', [['blend', '半透明'], ['cutout', '切り抜き']]));
    body.push(this.compNum(id, 'Emitter', '切り抜きの境目', 'alphaTest', { slider: true, min: 0, max: 1, step: 0.01 }));
    body.push(this.compNum(id, 'Emitter', '粒の上限', 'capacity', { step: 100, precision: 0, min: 16, max: 20000 }));
    body.push(h('div.small.dim', '通常合成では粒ごとの透明度はエンジンが受け付けないため、消え方は大きさの曲線で作ります。発光（加算）では色の暗さで消えます。'));
    return section(FOUNDATION_LABEL.Emitter, body, { key: 'Emitter' });
  }
  beamEditor(e) {
    const id = e.id, c = normalizeBeam(e.components.Beam), body = [];
    body.push(this.compCheck(id, 'Beam', '有効', 'enabled'));
    body.push(this.compRef(id, 'Beam', '終点の物（点）', 'target'));
    body.push(this.compVec(id, 'Beam', '終点のずらし（対象なし時）', 'endOffset'));
    body.push(h('div.small.dim', '中間の点（始点からのずらし）'));
    c.mids.forEach((m, i) => {
      body.push(h('div.foundation-row',
        vecInput({ value: m, step: 0.1, onChange: v => this.editComp(id, 'Beam', n => { n.mids = n.mids.map((q, k) => k === i ? v : q); }, null, 'foundation.beam.mids') }).el,
        btn('削除', () => { this.editComp(id, 'Beam', n => { n.mids = n.mids.filter((q, k) => k !== i); }); this.schedule(); })));
    });
    body.push(btn('中間の点を足す', () => { this.editComp(id, 'Beam', n => { n.mids = n.mids.concat([[1.5, 1, 0]]); }); this.schedule(); }));
    body.push(this.compNum(id, 'Beam', '太さ', 'width', { slider: true, min: 0.01, max: 1, step: 0.01 }));
    body.push(this.compNum(id, 'Beam', '芯の太さの割合', 'coreWidth', { slider: true, min: 0, max: 1, step: 0.05 }));
    body.push(this.compNum(id, 'Beam', '端の細り', 'taper', { slider: true, min: 0, max: 1, step: 0.05 }));
    body.push(this.compNum(id, 'Beam', '揺れ', 'sway', { step: 0.01, min: 0 }));
    body.push(this.compNum(id, 'Beam', '揺れの速さ', 'swaySpeed', { step: 0.1 }));
    body.push(this.compNum(id, 'Beam', 'ギザギザ', 'jitter', { step: 0.01, min: 0 }));
    body.push(this.compNum(id, 'Beam', '分割数', 'segments', { step: 1, precision: 0, min: 2, max: 128 }));
    body.push(this.compNum(id, 'Beam', '不透明度', 'opacity', { slider: true, min: 0, max: 1, step: 0.01 }));
    body.push(this.compCheck(id, 'Beam', '発光（加算）', 'glow'));
    body.push(this.compNum(id, 'Beam', '流れの速さ', 'flowSpeed', { step: 0.1 }));
    body.push(this.compNum(id, 'Beam', '流れの帯の数', 'flowBands', { step: 1, precision: 0, min: 0 }));
    body.push(this.compNum(id, 'Beam', '開始遅れ (秒)', 'delay', { step: 0.05, min: 0 }));
    body.push(this.compNum(id, 'Beam', '出る時間 (秒)', 'fadeIn', { step: 0.05, min: 0 }));
    body.push(this.compNum(id, 'Beam', '出ている時間 (秒、0=ずっと)', 'life', { step: 0.1, min: 0 }));
    body.push(this.compNum(id, 'Beam', '消える時間 (秒)', 'fadeOut', { step: 0.05, min: 0 }));
    body.push(this.gradientEditor('色の変化（始点→終点）', c.gradient, stops => this.editComp(id, 'Beam', n => { n.gradient = stops; }, null, 'foundation.beam.gradient')));
    body.push(this.curveEditor('太さの曲線', c.widthCurve, pts => this.editComp(id, 'Beam', n => { n.widthCurve = pts; }, null, 'foundation.beam.widthCurve')));
    body.push(this.compRef(id, 'Beam', '帯の画像（透過可）', 'image', 'texture'));
    body.push(this.compSelect(id, 'Beam', '透過の扱い', 'alphaMode', [['blend', '半透明'], ['cutout', '切り抜き']]));
    body.push(h('div.small.dim', '終点に粒を出したい時は、終点の物へ発生器を付けてください。'));
    return section(FOUNDATION_LABEL.Beam, body, { key: 'Beam' });
  }
  clipEditor(e) {
    const id = e.id, c = normalizeClip(e.components.Clip), body = [];
    body.push(this.compCheck(id, 'Clip', '有効', 'enabled'));
    body.push(this.compCheck(id, 'Clip', '自動で再生', 'autoplay'));
    body.push(this.compNum(id, 'Clip', '長さ (秒)', 'duration', { step: 0.1, min: 0.01 }));
    body.push(this.compSelect(id, 'Clip', '繰り返し方', 'loop', [['loop', '繰り返す'], ['once', '1回だけ'], ['pingpong', '往復']]));
    body.push(this.compNum(id, 'Clip', '再生速度', 'speed', { slider: true, min: 0, max: 3, step: 0.05, numMin: -3, numMax: 10 }));
    body.push(this.compNum(id, 'Clip', '重み', 'weight', { slider: true, min: 0, max: 1, step: 0.05 }));
    body.push(this.compNum(id, 'Clip', '開始遅れ (秒)', 'delay', { step: 0.1, min: 0 }));
    body.push(h('div.small.dim', '関節・部位は子オブジェクトそのものです。トラックの対象に子を選ぶと、その関節が動きます。位置・回転・大きさは絶対値です。'));
    body.push(this.trackEditor(c.tracks, c.events,
      tracks => this.editComp(id, 'Clip', n => { n.tracks = tracks; }),
      events => this.editComp(id, 'Clip', n => { n.events = events; }),
      c.duration));
    // IK 計算（2関節）
    const ikBody = [];
    let l1 = 1, l2 = 1, dist = 1.4;
    const ikOut = h('div.small.dim', '');
    const ikCalc = () => { const r = solveTwoBone(l1, l2, dist); ikOut.textContent = '肘の曲げ ' + r.elbowDeg.toFixed(1) + '° / 肩の寄せ ' + r.shoulderDeg.toFixed(1) + '° / ' + (r.reachable ? '届きます' : '届きません（あと ' + r.error.toFixed(2) + 'm）'); };
    ikBody.push(this.num('1つ目の関節の長さ', l1, v => { l1 = v; ikCalc(); }, { step: 0.1, min: 0.01 }));
    ikBody.push(this.num('2つ目の関節の長さ', l2, v => { l2 = v; ikCalc(); }, { step: 0.1, min: 0.01 }));
    ikBody.push(this.num('目標までの距離', dist, v => { dist = v; ikCalc(); }, { step: 0.1, min: 0 }));
    ikCalc(); ikBody.push(ikOut);
    body.push(section('IK計算（2関節）', ikBody, { collapsed: true, key: 'ik' }));
    return section(FOUNDATION_LABEL.Clip, body, { key: 'Clip' });
  }
  constraintEditor(e) {
    const id = e.id, body = [];
    body.push(this.compCheck(id, 'Constraint', '有効', 'enabled'));
    body.push(this.compSelect(id, 'Constraint', '種類', 'type', [['attach', '付いていく'], ['distance', '距離を保つ'], ['lookAt', '対象を見る'], ['axis', '軸を固定'], ['range', '範囲の中に収める']]));
    body.push(this.compRef(id, 'Constraint', '対象', 'target'));
    body.push(this.compVec(id, 'Constraint', 'ずらし', 'offset'));
    body.push(this.compNum(id, 'Constraint', '距離', 'distance', { step: 0.1, min: 0 }));
    body.push(this.compNum(id, 'Constraint', '硬さ', 'stiffness', { slider: true, min: 0, max: 1, step: 0.05 }));
    body.push(this.compSelect(id, 'Constraint', '固定する軸', 'axis', [['x', 'X'], ['y', 'Y'], ['z', 'Z']]));
    body.push(this.compVec(id, 'Constraint', '範囲の最小', 'min'));
    body.push(this.compVec(id, 'Constraint', '範囲の最大', 'max'));
    body.push(h('div.small.dim', '描画直前に効きます。外すと元の姿勢に戻ります。物理の蝶番・ばねは Joint を使ってください。'));
    return section(FOUNDATION_LABEL.Constraint, body, { key: 'Constraint' });
  }
  stateGraphEditor(e) {
    const id = e.id, c = normalizeStateGraph(e.components.StateGraph), body = [];
    const cur = this.rt && this.rt.graphState.get(id) ? this.rt.graphState.get(id).current : c.initial;
    body.push(h('div.small.dim', '今の状態: ' + cur));
    body.push(this.compCheck(id, 'StateGraph', '有効', 'enabled'));
    body.push(row('最初の状態', selectInput({ value: c.initial, options: c.states.map(s => [s.name, s.name]), onChange: v => { this.editComp(id, 'StateGraph', n => { n.initial = v; }); this.schedule(); } })).el);
    c.states.forEach((st, i) => {
      const editState = patch => this.editComp(id, 'StateGraph', n => { n.states = n.states.map((q, k) => k === i ? { ...q, ...patch } : q); });
      const sb = [];
      sb.push(row('名前', textInput({ value: st.name, onChange: v => { editState({ name: v }); this.schedule(); } })).el);
      sb.push(row('クリップ', refInput({ value: st.clip, options: () => this.entityOptions(), onChange: v => { editState({ clip: v }); this.schedule(); } })).el);
      sb.push(row('発生器', refInput({ value: st.emitter, options: () => this.entityOptions(), onChange: v => { editState({ emitter: v }); this.schedule(); } })).el);
      sb.push(row('ビーム', refInput({ value: st.beam, options: () => this.entityOptions(), onChange: v => { editState({ beam: v }); this.schedule(); } })).el);
      st.setValues.forEach((sv, j) => {
        sb.push(h('div.foundation-row', h('span.small.dim', '数値を設定'),
          textInput({ value: sv.name, placeholder: '名前', onChange: v => editState({ setValues: st.setValues.map((q, k) => k === j ? { ...q, name: v } : q) }) }).el,
          numberInput({ value: sv.value, step: 1, precision: 2, onChange: v => editState({ setValues: st.setValues.map((q, k) => k === j ? { ...q, value: v } : q) }) }).el,
          btn('削除', () => { editState({ setValues: st.setValues.filter((q, k) => k !== j) }); this.schedule(); })));
      });
      sb.push(h('div.foundation-row',
        btn('数値設定を足す', () => { editState({ setValues: st.setValues.concat([{ name: 'power', value: 1 }]) }); this.schedule(); }),
        btn('状態を削除', () => { if (c.states.length > 1) { this.editComp(id, 'StateGraph', n => { n.states = n.states.filter((q, k) => k !== i); }); this.schedule(); } })));
      body.push(section('状態: ' + st.name, sb, { key: 'state' + i }));
    });
    body.push(btn('状態を足す', () => { this.editComp(id, 'StateGraph', n => { n.states = n.states.concat([{ name: '状態' + (n.states.length + 1), clip: null, emitter: null, beam: null, setValues: [] }]); }); this.schedule(); }));
    c.transitions.forEach((tr, i) => {
      const editTr = patch => this.editComp(id, 'StateGraph', n => { n.transitions = n.transitions.map((q, k) => k === i ? { ...q, ...patch } : q); });
      body.push(h('div.foundation-row',
        selectInput({ value: tr.from, options: c.states.map(s => [s.name, s.name]), onChange: v => { editTr({ from: v }); this.schedule(); } }).el,
        h('span.small.dim', '→'),
        selectInput({ value: tr.to, options: c.states.map(s => [s.name, s.name]), onChange: v => { editTr({ to: v }); this.schedule(); } }).el,
        selectInput({ value: tr.type, options: [['input', '入力'], ['time', '時間'], ['value', '数値'], ['event', 'イベント']], onChange: v => { editTr({ type: v }); this.schedule(); } }).el,
        btn('削除', () => { this.editComp(id, 'StateGraph', n => { n.transitions = n.transitions.filter((q, k) => k !== i); }); this.schedule(); })));
      body.push(h('div.foundation-row', h('span.small.dim', '入力/イベント名'),
        textInput({ value: tr.input, onChange: v => editTr({ input: v }) }).el,
        h('span.small.dim', '数値名'),
        textInput({ value: tr.valueName, onChange: v => editTr({ valueName: v }) }).el,
        h('span.small.dim', 'しきい値'),
        numberInput({ value: tr.threshold, step: 0.5, precision: 2, onChange: v => editTr({ threshold: v }) }).el));
    });
    body.push(btn('遷移を足す', () => { this.editComp(id, 'StateGraph', n => { n.transitions = n.transitions.concat([{ from: n.states[0].name, to: n.states[Math.min(1, n.states.length - 1)].name, type: 'input', input: 'action', threshold: 0, op: '>=', valueName: '', delay: 0 }]); }); this.schedule(); }));
    body.push(h('div.small.dim', '状態で指定したクリップ・発生器・ビームだけが動き、他の状態の分は止まります。'));
    return section(FOUNDATION_LABEL.StateGraph, body, { key: 'StateGraph' });
  }
  cameraRigEditor(e) {
    const id = e.id, body = [];
    body.push(this.compCheck(id, 'CameraRig', '有効', 'enabled'));
    body.push(this.compRef(id, 'CameraRig', '追う物', 'follow'));
    body.push(this.compRef(id, 'CameraRig', '見る物（任意）', 'lookAt'));
    body.push(this.compNum(id, 'CameraRig', '距離', 'distance', { slider: true, min: 0.5, max: 30, step: 0.1 }));
    body.push(this.compNum(id, 'CameraRig', '回り込み (rad)', 'yaw', { step: 0.05 }));
    body.push(this.compNum(id, 'CameraRig', '見下ろし (rad)', 'pitch', { slider: true, min: -1.4, max: 1.4, step: 0.05 }));
    body.push(this.compVec(id, 'CameraRig', '注視点のずらし', 'offset'));
    body.push(this.compNum(id, 'CameraRig', '遅れ (秒)', 'lag', { slider: true, min: 0, max: 1, step: 0.02 }));
    body.push(this.compNum(id, 'CameraRig', '揺れ', 'shake', { step: 0.01, min: 0 }));
    body.push(this.compNum(id, 'CameraRig', '揺れの速さ', 'shakeFreq', { step: 0.5, min: 0 }));
    body.push(this.compNum(id, 'CameraRig', '視野角', 'fov', { slider: true, min: 20, max: 100, step: 1, precision: 0 }));
    body.push(this.compNum(id, 'CameraRig', '重み（複数カメラの混合）', 'weight', { slider: true, min: 0, max: 1, step: 0.05 }));
    body.push(h('div.small.dim', 'Play では自動で効きます。編集画面では上の「カメラ追従プレビュー」を入れると試せます。壁寄せは未実装です。'));
    return section(FOUNDATION_LABEL.CameraRig, body, { key: 'CameraRig' });
  }

  /* ---------------- 選択中の物の基盤数値（マテリアル・音・地形など） ---------------- */
  selectedEditors(e) {
    const out = [], st = this.studio, id = e.id;
    const setPath = (path, v, merge) => st.setEntityPath([id], path, v, { name: '基盤の変更', mergeKey: merge || null });
    if (e.components.Material) {
      const p = Object.assign({ color: '#c8ccd4', emissive: '#000000', emissiveIntensity: 1, opacity: 1, map: null, normalMap: null, normalScale: 1, pbr: false, metallic: 0, roughness: 0.5, specular: 0.15, shininess: 32, alphaTest: 0, blending: 'normal', doubleSided: false, unlit: false }, e.components.Material.props || {});
      const body = [];
      body.push(row('色', colorInput({ value: p.color, onChange: v => setPath('components.Material.props.color', v, 'mat.color') })).el);
      body.push(row('発光の色', colorInput({ value: p.emissive, onChange: v => setPath('components.Material.props.emissive', v, 'mat.emissive') })).el);
      body.push(this.num('発光の強さ', p.emissiveIntensity, v => setPath('components.Material.props.emissiveIntensity', v, 'mat.ei'), { slider: true, min: 0, max: 3, step: 0.05 }));
      body.push(this.num('不透明度', p.opacity, v => setPath('components.Material.props.opacity', v, 'mat.opacity'), { slider: true, min: 0, max: 1, step: 0.01 }));
      body.push(row('PBR（金属・粗さ）', checkbox({ value: p.pbr, onChange: v => { setPath('components.Material.props.pbr', v); this.schedule(); } })).el);
      body.push(this.num('金属度', p.metallic, v => setPath('components.Material.props.metallic', v, 'mat.metallic'), { slider: true, min: 0, max: 1, step: 0.01 }));
      body.push(this.num('粗さ', p.roughness, v => setPath('components.Material.props.roughness', v, 'mat.roughness'), { slider: true, min: 0, max: 1, step: 0.01 }));
      body.push(this.num('光沢の強さ', p.specular, v => setPath('components.Material.props.specular', v, 'mat.specular'), { slider: true, min: 0, max: 1, step: 0.01 }));
      body.push(this.num('光沢の鋭さ', p.shininess, v => setPath('components.Material.props.shininess', v, 'mat.shininess'), { step: 1, precision: 0, min: 0 }));
      body.push(row('色の画像（外から追加）', refInput({ value: p.map, options: () => st.assets.list('texture').map(a => [a.id, a.name]), dropAssetTypes: ['texture'], onChange: v => { setPath('components.Material.props.map', v); this.schedule(); } })).el);
      body.push(row('法線の画像', refInput({ value: p.normalMap, options: () => st.assets.list('texture').map(a => [a.id, a.name]), dropAssetTypes: ['texture'], onChange: v => { setPath('components.Material.props.normalMap', v); this.schedule(); } })).el);
      body.push(this.num('法線の強さ', p.normalScale, v => setPath('components.Material.props.normalScale', v, 'mat.ns'), { slider: true, min: 0, max: 3, step: 0.05 }));
      body.push(this.num('切り抜きの境目', p.alphaTest, v => setPath('components.Material.props.alphaTest', v, 'mat.at'), { slider: true, min: 0, max: 1, step: 0.01 }));
      body.push(row('合成', selectInput({ value: p.blending, options: [['normal', '通常'], ['additive', '加算（発光）']], onChange: v => { setPath('components.Material.props.blending', v); this.schedule(); } })).el);
      body.push(row('両面', checkbox({ value: p.doubleSided, onChange: v => setPath('components.Material.props.doubleSided', v) })).el);
      body.push(row('光を受けない', checkbox({ value: p.unlit, onChange: v => setPath('components.Material.props.unlit', v) })).el);
      body.push(h('div.small.dim', 'クリアコート・環境反射の強さは Studio のエンジンに無いため出しません（偽装しません）。実験場側のエンジンにはあります。'));
      out.push(section('マテリアル基盤', body, { key: 'mat' }));
    }
    if (e.components.Light) {
      const L = e.components.Light, body = [];
      body.push(row('光の色', colorInput({ value: L.color, onChange: v => setPath('components.Light.color', v, 'light.color') })).el);
      body.push(this.num('強さ', L.intensity, v => setPath('components.Light.intensity', v, 'light.intensity'), { slider: true, min: 0, max: 4, step: 0.05, numMax: 20 }));
      body.push(this.num('届く距離', L.range, v => setPath('components.Light.range', v, 'light.range'), { step: 0.5, min: 0.1 }));
      body.push(row('影を落とす', checkbox({ value: L.castShadow, onChange: v => setPath('components.Light.castShadow', v) })).el);
      body.push(this.num('影の範囲', L.shadowExtent, v => setPath('components.Light.shadowExtent', v, 'light.se'), { step: 1, min: 1 }));
      body.push(this.num('影の解像度', L.shadowMapSize, v => setPath('components.Light.shadowMapSize', Math.round(v), 'light.sm'), { step: 256, precision: 0, min: 256, max: 4096 }));
      body.push(this.num('スポットの角度', L.angle, v => setPath('components.Light.angle', v, 'light.angle'), { step: 1, min: 1, max: 90 }));
      body.push(this.num('スポットのぼけ', L.penumbra, v => setPath('components.Light.penumbra', v, 'light.pen'), { slider: true, min: 0, max: 1, step: 0.05 }));
      out.push(section('光の基盤', body, { key: 'light' }));
    }
    if (e.components.Audio) {
      const A = normalizeAudio(e.components.Audio), body = [];
      const editA = (patch, merge) => setPath('components.Audio', normalizeAudio({ ...A, ...patch }), merge);
      body.push(row('音声ファイル（外から追加）', refInput({ value: A.asset, options: () => st.assets.list('audio').map(a => [a.id, a.name]), dropAssetTypes: ['audio'], onChange: v => { editA({ asset: v }); this.schedule(); } })).el);
      body.push(this.num('音量', A.volume, v => editA({ volume: v }, 'audio.volume'), { slider: true, min: 0, max: 2, step: 0.01 }));
      body.push(this.num('高さ（ピッチ）', A.pitch, v => editA({ pitch: v }, 'audio.pitch'), { slider: true, min: 0.5, max: 2, step: 0.01 }));
      body.push(this.num('ピッチのばらつき', A.pitchVar, v => editA({ pitchVar: v }, 'audio.pv'), { slider: true, min: 0, max: 1, step: 0.01 }));
      body.push(row('繰り返す', checkbox({ value: A.loop, onChange: v => { editA({ loop: v }); this.schedule(); } })).el);
      body.push(this.num('繰り返しの間隔 (秒)', A.repeatInterval, v => editA({ repeatInterval: v }, 'audio.ri'), { step: 0.1, min: 0 }));
      body.push(row('開始時に再生', checkbox({ value: A.playOnStart, onChange: v => editA({ playOnStart: v }) })).el);
      body.push(row('3D定位', checkbox({ value: A.spatial, onChange: v => editA({ spatial: v }) })).el);
      body.push(this.num('届く範囲 (m)', A.range, v => editA({ range: v }, 'audio.range'), { step: 0.5, min: 0.1 }));
      body.push(row('ミキサーのグループ', textInput({ value: A.group, onChange: v => { editA({ group: v || 'se' }); this.schedule(); } })).el);
      body.push(this.num('優先順位', A.priority, v => editA({ priority: v }, 'audio.pri'), { step: 1, precision: 0 }));
      body.push(this.num('切り取り開始 (秒)', A.trimStart, v => editA({ trimStart: v }, 'audio.ts'), { step: 0.1, min: 0 }));
      body.push(this.num('切り取り終了 (秒、0=最後まで)', A.trimEnd, v => editA({ trimEnd: v }, 'audio.te'), { step: 0.1, min: 0 }));
      body.push(this.num('フェードイン (秒)', A.fadeIn, v => editA({ fadeIn: v }, 'audio.fi'), { step: 0.05, min: 0 }));
      body.push(this.num('フェードアウト (秒)', A.fadeOut, v => editA({ fadeOut: v }, 'audio.fo'), { step: 0.05, min: 0 }));
      body.push(this.curveEditor('音量の曲線（保存されます。再生への反映はエンジンの音量APIの範囲）', A.volumeCurve, pts => editA({ volumeCurve: pts }, 'audio.vc')));
      body.push(h('div.small.dim', '切り取り・フェード・音量曲線は数値として保存されます。エンジンの再生APIに開始位置指定が無いため、Play ではグループ音量・届く範囲・ピッチばらつきが効きます。'));
      out.push(section('音の基盤', body, { key: 'audio' }));
    }
    if (e.components.Terrain) {
      const T = normalizeTerrainComponent(e.components.Terrain), body = [];
      const editT = (fn, name) => { const next = normalizeTerrainComponent(clone(e.components.Terrain)); fn(next); setPath('components.Terrain', normalizeTerrainComponent(next), name || null); };
      body.push(this.num('大きさ (m)', T.size, v => editT(n => { n.size = v; }, 'terrain.size'), { step: 1, min: 1 }));
      body.push(h('div.small.dim', '材質レイヤー（高さ・斜度の範囲で塗り分け、木や岩の飾りは置きません）'));
      T.layers.forEach((l, i) => {
        const editL = patch => editT(n => { n.layers = n.layers.map((q, k) => k === i ? { ...q, ...patch } : q); }, 'terrain.layers');
        body.push(h('div.foundation-row',
          textInput({ value: l.name, onChange: v => editL({ name: v }) }).el,
          colorInput({ value: l.color, onChange: v => editL({ color: v }) }).el,
          btn('削除', () => { editT(n => { n.layers = n.layers.filter((q, k) => k !== i); }); this.schedule(); })));
        body.push(h('div.foundation-row', h('span.small.dim', '高さ'),
          numberInput({ value: l.heightMin, step: 0.1, precision: 2, onChange: v => editL({ heightMin: v }) }).el,
          numberInput({ value: l.heightMax, step: 0.1, precision: 2, onChange: v => editL({ heightMax: v }) }).el,
          h('span.small.dim', '斜度'),
          numberInput({ value: l.slopeMin, step: 0.05, precision: 2, min: 0, onChange: v => editL({ slopeMin: v }) }).el,
          numberInput({ value: l.slopeMax, step: 0.05, precision: 2, min: 0, onChange: v => editL({ slopeMax: v }) }).el,
          h('span.small.dim', '重み'),
          numberInput({ value: l.weight, step: 0.1, precision: 2, min: 0, onChange: v => editL({ weight: v }) }).el));
      });
      body.push(btn('レイヤーを足す', () => { editT(n => { n.layers = n.layers.concat([{ name: 'レイヤー' + (n.layers.length + 1), color: '#8a6a4a', heightMin: -6, heightMax: 12, slopeMin: 0, slopeMax: 9, weight: 1 }]); }); this.schedule(); }));
      body.push(row('水面を出す', checkbox({ value: T.water.enabled, onChange: v => { editT(n => { n.water.enabled = v; }); this.schedule(); } })).el);
      body.push(this.num('水面の高さ', T.water.level, v => editT(n => { n.water.level = v; }, 'terrain.water'), { step: 0.05 }));
      body.push(row('水の色', colorInput({ value: T.water.color, onChange: v => editT(n => { n.water.color = v; }, 'terrain.water') })).el);
      body.push(this.num('水の不透明度', T.water.opacity, v => editT(n => { n.water.opacity = v; }, 'terrain.water'), { slider: true, min: 0, max: 1, step: 0.01 }));
      body.push(h('div.small.dim', '生成条件（生成し直すと彫刻した高さは上書きされます）'));
      body.push(this.num('seed', T.generation.seed, v => editT(n => { n.generation.seed = Math.round(v); }, 'terrain.gen'), { step: 1, precision: 0 }));
      body.push(this.num('細かさ', T.generation.frequency, v => editT(n => { n.generation.frequency = v; }, 'terrain.gen'), { step: 0.1, min: 0.01 }));
      body.push(this.num('高さの倍率', T.generation.amplitude, v => editT(n => { n.generation.amplitude = v; }, 'terrain.gen'), { step: 0.1, min: 0 }));
      body.push(this.num('重ねる回数', T.generation.octaves, v => editT(n => { n.generation.octaves = Math.round(v); }, 'terrain.gen'), { step: 1, precision: 0, min: 1, max: 10 }));
      body.push(btn('生成条件で作り直す', () => { editT(n => { n.heights = generateHeightsFromGeneration(n.generation, n.resolution); }); this.schedule(); }));
      out.push(section('地形の基盤', body, { key: 'terrain' }));
    }
    if (e.components.Scatter) {
      const S = e.components.Scatter, body = [];
      body.push(this.num('個数', S.count, v => setPath('components.Scatter.count', Math.round(v), 'scatter.count'), { step: 10, precision: 0, min: 0 }));
      body.push(this.num('seed', S.seed, v => setPath('components.Scatter.seed', Math.round(v), 'scatter.seed'), { step: 1, precision: 0 }));
      body.push(this.num('最小間隔 (m)', S.minSpacing || 0, v => setPath('components.Scatter.minSpacing', v, 'scatter.ms'), { step: 0.1, min: 0 }));
      const ex = S.exclusion || { x: 0, z: 0, radius: 0 };
      body.push(this.num('除外円の半径 (0=なし)', ex.radius, v => setPath('components.Scatter.exclusion', v > 0 ? { x: ex.x, z: ex.z, radius: v } : null, 'scatter.ex'), { step: 0.5, min: 0 }));
      body.push(this.num('除外円の中心 X', ex.x, v => setPath('components.Scatter.exclusion', { x: v, z: ex.z, radius: ex.radius || 3 }, 'scatter.ex'), { step: 0.5 }));
      body.push(this.num('除外円の中心 Z', ex.z, v => setPath('components.Scatter.exclusion', { x: ex.x, z: v, radius: ex.radius || 3 }, 'scatter.ex'), { step: 0.5 }));
      body.push(this.num('大きさ最小', S.scaleMin, v => setPath('components.Scatter.scaleMin', v, 'scatter.smin'), { step: 0.05, min: 0.01 }));
      body.push(this.num('大きさ最大', S.scaleMax, v => setPath('components.Scatter.scaleMax', v, 'scatter.smax'), { step: 0.05, min: 0.01 }));
      body.push(this.num('傾き (度)', S.tiltDeg, v => setPath('components.Scatter.tiltDeg', v, 'scatter.tilt'), { step: 1, min: 0 }));
      body.push(this.num('色のばらつき', S.colorVariation, v => setPath('components.Scatter.colorVariation', v, 'scatter.cv'), { slider: true, min: 0, max: 1, step: 0.01 }));
      body.push(h('div.small.dim', '最小間隔と除外円を守るため、置けない分は個数が減ります。'));
      out.push(section('配置と散らしの基盤', body, { key: 'scatter' }));
    }
    if (e.components.ScreenUI) {
      const U = e.components.ScreenUI, body = [];
      body.push(row('名前付き数値に接続', textInput({ value: U.bindValue || '', placeholder: '例 score', onChange: v => { setPath('components.ScreenUI.bindValue', v); this.schedule(); } })).el);
      body.push(this.num('満タンの値', U.bindMax || 100, v => setPath('components.ScreenUI.bindMax', v, 'ui.bindMax'), { step: 1, min: 0.0001 }));
      body.push(h('div.small.dim', 'バーの割合が数値÷満タンになります。文字の中の {score} のような差し込みも Play で効きます。'));
      out.push(section('画面UIの基盤', body, { key: 'ui' }));
    }
    if (e.components.Joint) {
      const J = e.components.Joint, body = [];
      body.push(row('種類', selectInput({ value: J.type, options: [['fixed', '固定'], ['hinge', '蝶番'], ['spring', 'ばね'], ['ball', '球関節'], ['distance', '距離（ロープ）'], ['slider', 'スライダー'], ['cone', '円錐制限']], onChange: v => { setPath('components.Joint.type', v); this.schedule(); } })).el);
      body.push(row('接続先', refInput({ value: J.connected, options: () => this.entityOptions(), onChange: v => { setPath('components.Joint.connected', v); this.schedule(); } })).el);
      body.push(this.num('ばねの硬さ', J.stiffness, v => setPath('components.Joint.stiffness', v, 'joint.stiff'), { step: 1, min: 0 }));
      body.push(this.num('ばねの減衰', J.damping, v => setPath('components.Joint.damping', v, 'joint.damp'), { step: 0.5, min: 0 }));
      body.push(this.num('距離（ロープの長さ）', J.length, v => setPath('components.Joint.length', v, 'joint.len'), { step: 0.1, min: 0 }));
      body.push(row('角度制限', checkbox({ value: J.limitEnabled, onChange: v => { setPath('components.Joint.limitEnabled', v); this.schedule(); } })).el);
      body.push(this.num('制限の下限 (度)', J.lowerLimit, v => setPath('components.Joint.lowerLimit', v, 'joint.lo'), { step: 1 }));
      body.push(this.num('制限の上限 (度)', J.upperLimit, v => setPath('components.Joint.upperLimit', v, 'joint.hi'), { step: 1 }));
      body.push(row('モーター', checkbox({ value: J.motorEnabled, onChange: v => { setPath('components.Joint.motorEnabled', v); this.schedule(); } })).el);
      body.push(this.num('モーター速度', J.motorSpeed, v => setPath('components.Joint.motorSpeed', v, 'joint.ms'), { step: 0.1 }));
      body.push(this.num('モーターの力', J.maxMotor, v => setPath('components.Joint.maxMotor', v, 'joint.mm'), { step: 1, min: 0 }));
      out.push(section('物理の接続（Joint）', body, { key: 'joint' }));
    }
    if (e.components.RigidBody) {
      const R = e.components.RigidBody, body = [];
      body.push(this.num('質量', R.mass, v => setPath('components.RigidBody.mass', v, 'rb.mass'), { step: 0.1, min: 0.001 }));
      body.push(this.num('摩擦', R.friction, v => setPath('components.RigidBody.friction', v, 'rb.fric'), { slider: true, min: 0, max: 2, step: 0.05 }));
      body.push(this.num('反発', R.restitution, v => setPath('components.RigidBody.restitution', v, 'rb.rest'), { slider: true, min: 0, max: 1, step: 0.05 }));
      body.push(this.num('重力の倍率', R.gravityScale, v => setPath('components.RigidBody.gravityScale', v, 'rb.grav'), { step: 0.1 }));
      body.push(this.num('空気抵抗', R.linearDamping, v => setPath('components.RigidBody.linearDamping', v, 'rb.ld'), { step: 0.01, min: 0 }));
      body.push(this.num('回転の抵抗', R.angularDamping, v => setPath('components.RigidBody.angularDamping', v, 'rb.ad'), { step: 0.01, min: 0 }));
      out.push(section('物理の基盤', body, { key: 'rb' }));
    }
    return out;
  }

  /* ---------------- scene 全体の基盤 ---------------- */
  sceneFoundationEditor() {
    const f = normalizeSceneFoundation(this.scene.foundation), body = [];
    const edit = (fn, merge) => this.editSceneFoundation(fn, null, merge || null);
    // 名前付き数値と式
    const valuesBody = [];
    const rtValues = this.rt ? this.rt.values : {};
    const rtErrors = this.rt ? this.rt.valueErrors : {};
    f.values.forEach((v, i) => {
      valuesBody.push(h('div.foundation-row',
        textInput({ value: v.name, onChange: name => { edit(n => { n.values[i].name = name; }); this.schedule(); } }).el,
        numberInput({ value: v.value, step: 0.5, precision: 3, onChange: val => edit(n => { n.values[i].value = val; }, 'foundation.values') }).el,
        textInput({ value: v.expr, placeholder: '式 例 power*2+sin(time)', onChange: expr => { edit(n => { n.values[i].expr = expr; }); this.schedule(); } }).el,
        btn('削除', () => { edit(n => { n.values.splice(i, 1); }); this.schedule(); })));
      valuesBody.push(h('div.small.dim', v.name + ' = ' + (rtValues[v.name] !== undefined ? Math.round(rtValues[v.name] * 1000) / 1000 : '—') + (rtErrors[v.name] ? '（式のエラー: ' + rtErrors[v.name] + '）' : '')));
    });
    valuesBody.push(btn('名前付き数値を足す', () => { edit(n => { n.values.push({ name: 'value' + (n.values.length + 1), value: 0, expr: '' }); }); this.schedule(); }));
    valuesBody.push(h('div.small.dim', '式は四則演算・sin/cos/clamp/min/max/lerp・time・他の名前が使えます。発生数の式・状態・画面UI・トラックから使えます。'));
    body.push(section('名前付き数値と式', valuesBody, { key: 'values' }));
    // 入力
    const inputsBody = [];
    f.inputs.forEach((inp, i) => {
      const testBtn = btn('試す（押している間）', () => {});
      testBtn.addEventListener('pointerdown', () => { if (this.rt) this.rt.simulatedInputs.add(inp.name); });
      const release = () => { if (this.rt) this.rt.simulatedInputs.delete(inp.name); };
      testBtn.addEventListener('pointerup', release); testBtn.addEventListener('pointerleave', release);
      inputsBody.push(h('div.foundation-row',
        textInput({ value: inp.name, onChange: name => { edit(n => { n.inputs[i].name = name; }); this.schedule(); } }).el,
        textInput({ value: inp.key, placeholder: 'キー 例 Space / KeyW', onChange: key => { edit(n => { n.inputs[i].key = key; }); this.schedule(); } }).el,
        selectInput({ value: inp.mode, options: [['pressed', '押した瞬間'], ['down', '押している間'], ['long', '長押し'], ['double', '二度押し']], onChange: mode => { edit(n => { n.inputs[i].mode = mode; }); this.schedule(); } }).el,
        testBtn,
        btn('削除', () => { edit(n => { n.inputs.splice(i, 1); }); this.schedule(); })));
    });
    inputsBody.push(btn('入力を足す', () => { edit(n => { n.inputs.push({ name: 'input' + (n.inputs.length + 1), key: 'Space', mode: 'pressed' }); }); this.schedule(); }));
    body.push(section('入力の基盤', inputsBody, { key: 'inputs' }));
    // 全体タイムライン
    const tlBody = [];
    tlBody.push(row('有効', checkbox({ value: f.timeline.enabled, onChange: v => { edit(n => { n.timeline.enabled = v; }); this.schedule(); } })).el);
    tlBody.push(this.num('長さ (秒)', f.timeline.duration, v => edit(n => { n.timeline.duration = v; }, 'foundation.tl'), { step: 0.5, min: 0.01 }));
    tlBody.push(row('繰り返し方', selectInput({ value: f.timeline.loop, options: [['loop', '繰り返す'], ['once', '1回だけ'], ['pingpong', '往復']], onChange: v => { edit(n => { n.timeline.loop = v; }); this.schedule(); } })).el);
    tlBody.push(this.trackEditor(f.timeline.tracks, f.timeline.events,
      tracks => edit(n => { n.timeline.tracks = tracks; }),
      events => edit(n => { n.timeline.events = events; }),
      f.timeline.duration));
    body.push(section('全体タイムライン', tlBody, { key: 'timeline' }));
    // ポスト
    const postBody = [];
    postBody.push(this.num('発光（ブルーム）', f.post.bloom, v => edit(n => { n.post.bloom = v; }, 'foundation.post'), { slider: true, min: 0, max: 2, step: 0.05 }));
    postBody.push(this.num('周辺減光', f.post.vignette, v => edit(n => { n.post.vignette = v; }, 'foundation.post'), { slider: true, min: 0, max: 1, step: 0.01 }));
    postBody.push(this.num('コントラスト', f.post.contrast, v => edit(n => { n.post.contrast = v; }, 'foundation.post'), { slider: true, min: 0, max: 2, step: 0.01 }));
    postBody.push(this.num('彩度', f.post.saturation, v => edit(n => { n.post.saturation = v; }, 'foundation.post'), { slider: true, min: 0, max: 2, step: 0.01 }));
    postBody.push(this.num('暖かさ', f.post.warm, v => edit(n => { n.post.warm = v; }, 'foundation.post'), { slider: true, min: -1, max: 1, step: 0.01 }));
    postBody.push(h('div.small.dim', '環境パネルのポストへ重なります。全体タイムラインのトラックでも動かせます。ぼかしは環境パネルの被写界深度を使ってください。'));
    body.push(section('ポストの基盤', postBody, { key: 'post' }));
    // ミキサー
    const mixerBody = [];
    mixerBody.push(this.num('全体の音量', f.mixer.master, v => edit(n => { n.mixer.master = v; }, 'foundation.mixer'), { slider: true, min: 0, max: 2, step: 0.01 }));
    mixerBody.push(this.num('同時再生の上限', f.mixer.maxVoices, v => edit(n => { n.mixer.maxVoices = Math.round(v); }, 'foundation.mixer'), { step: 1, precision: 0, min: 1 }));
    f.mixer.groups.forEach((g, i) => {
      mixerBody.push(h('div.foundation-row',
        textInput({ value: g.name, onChange: name => { edit(n => { n.mixer.groups[i].name = name; }); this.schedule(); } }).el,
        numberInput({ value: g.volume, step: 0.05, precision: 2, min: 0, max: 2, onChange: v => edit(n => { n.mixer.groups[i].volume = v; }, 'foundation.mixer') }).el,
        btn('削除', () => { edit(n => { n.mixer.groups.splice(i, 1); }); this.schedule(); })));
    });
    mixerBody.push(btn('グループを足す', () => { edit(n => { n.mixer.groups.push({ name: 'group' + (n.mixer.groups.length + 1), volume: 1, priority: 0, maxVoices: 16 }); }); this.schedule(); }));
    body.push(section('音のミキサー基盤', mixerBody, { key: 'mixer' }));
    // デバッグ表示
    const debugBody = [];
    for (const [label, key] of [['制約の線', 'constraints'], ['発生範囲', 'emitters'], ['ビームの点', 'beams'], ['カメラ追従', 'camera'], ['音の届く範囲', 'sound'], ['Jointの接続', 'joints']]) {
      debugBody.push(row(label, checkbox({ value: f.debug[key], onChange: v => { edit(n => { n.debug[key] = v; }); this.schedule(); } })).el);
    }
    body.push(section('デバッグ表示', debugBody, { key: 'debug' }));
    // 重さ
    const perf = perfReport(this.scene), perfBody = [];
    perfBody.push(h('div.small.dim',
      '物 ' + perf.entities + ' / メッシュ ' + perf.meshes + ' / 散らし ' + perf.scatterInstances +
      ' / 発生器 ' + perf.emitters + '（粒の上限 ' + perf.particlesCapacity + '）/ ビーム ' + perf.beams +
      ' / クリップ ' + perf.clips + ' / 光 ' + perf.lights + '（影 ' + perf.shadowLights + '）/ 剛体 ' + perf.rigidBodies +
      ' / Joint ' + perf.joints + ' / 地形 ' + perf.terrains + ' / 描画回数の見積もり ' + perf.drawCallsEstimate));
    perfBody.push(h('div.small.dim', 'これは scene データからの見積もりです。実際の重さはビューポートの FPS 表示で見てください。'));
    perfBody.push(row('品質の段', selectInput({ value: f.perf.quality, options: [['low', '低'], ['medium', '中'], ['high', '高'], ['ultra', '最高']], onChange: v => { edit(n => { n.perf.quality = v; }); this.schedule(); } })).el);
    perfBody.push(this.num('1フレームの予算 (ms)', f.perf.budgetMs, v => edit(n => { n.perf.budgetMs = v; }, 'foundation.perf'), { step: 0.1, min: 1 }));
    body.push(section('重さの見える化', perfBody, { key: 'perf' }));
    // 保存差分と履歴
    const saveBody = [];
    saveBody.push(h('div.foundation-row',
      btn('今を基準に記録', () => { this._baseline = clone(this.scene.foundation); this.schedule(); }),
      btn('基準との差分を見る', () => {
        if (!this._baseline) { this._diffText = 'まだ基準が記録されていません。'; this.schedule(); return; }
        const diff = deepDiff(this._baseline, this.scene.foundation);
        this._diffText = diff.length ? diff.slice(0, 30).map(d => d.path + ': ' + JSON.stringify(d.before) + ' → ' + JSON.stringify(d.after)).join('\n') : '差分はありません。';
        this.schedule();
      })));
    if (this._diffText) saveBody.push(h('pre.small', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all' } }, this._diffText));
    saveBody.push(row('作者名（履歴用）', textInput({ value: f.author, onChange: v => { edit(n => { n.author = v; }); this.schedule(); } })).el);
    saveBody.push(h('div.small.dim', '版 ' + f.rev + ' / 履歴 ' + f.history.length + ' 件（同時編集の通信は無く、操作記録と競合の形までです）'));
    saveBody.push(btn('操作を履歴に記録', () => {
      edit(n => { n.rev += 1; n.history.push({ rev: n.rev, author: n.author || 'me', path: 'foundation', summary: '基盤を調整', at: Date.now() }); });
      this.schedule();
    }));
    for (const hist of f.history.slice(-8).reverse()) saveBody.push(h('div.small.dim', 'r' + hist.rev + ' ' + hist.author + ' ' + hist.summary));
    body.push(section('保存差分・履歴', saveBody, { collapsed: true, key: 'save' }));
    return section('scene 全体の基盤', body, { key: 'scene-foundation' });
  }

  /* ---------------- 描画 ---------------- */
  render() {
    if (!this.scene) { clear(this.el); this.el.append(h('div.small.dim', 'プロジェクトを開いてください。')); return; }
    const st = this.studio, rt = this.rt, e = this.selected;
    const root = h('div.foundation-root');
    root.append(h('div.foundation-head',
      h('strong', '基盤'),
      h('span.small.dim', 'sceneに入れて試せる形。数値を変えると3Dにそのまま効きます。')));
    // scene に追加
    const addBody = [];
    const addBtn = (label, kind) => btn(label, () => { try { st.create(kind); } catch (err) { st.log.error(err.message, 'foundation'); } this.schedule(); });
    addBody.push(h('div.foundation-grid',
      addBtn('発生器', 'emitter'), addBtn('ビーム', 'beam'), addBtn('クリップ', 'clip'),
      addBtn('制約', 'constraint'), addBtn('状態グラフ', 'state-graph'), addBtn('カメラ追従', 'camera-rig'),
      addBtn('箱', 'cube'), addBtn('球', 'sphere'), addBtn('光', 'point'),
      addBtn('音', 'audio'), addBtn('地形', 'terrain'), addBtn('散らし', 'scatter'),
      addBtn('画面バー', 'ui-bar'), addBtn('ガラス', 'glass'), addBtn('鏡', 'mirror')));
    addBody.push(h('div.foundation-row',
      btn('選択を合体（色を残す）', () => { st.unionSelection(); this.schedule(); }),
      btn('選択を部品化', () => { st.createPrefabFromSelection(); this.schedule(); }),
      btn('関節チェーン', () => { this.createJointChain(); })));
    root.append(section('sceneに追加', addBody, { key: 'add' }));
    // プレビュー操作
    const playBody = [];
    if (rt) {
      playBody.push(h('div.foundation-row',
        btn(rt.playing ? '一時停止' : '再生', () => { rt.playing = !rt.playing; this.schedule(); }),
        btn('最初から', () => { rt.seek(0); this.schedule(); }),
        h('span.small.dim', '時刻 ' + rt.time.toFixed(2) + ' 秒')));
      playBody.push(row('時刻を送る', sliderInput({ value: Math.min(10, rt.time), min: 0, max: 10, step: 0.01, precision: 2, onChange: v => rt.seek(v) })).el);
      playBody.push(row('カメラ追従プレビュー', checkbox({ value: rt.cameraPreview, onChange: v => { rt.cameraPreview = v; this.schedule(); } })).el);
      const vals = Object.entries(rt.values).map(([k, v]) => k + '=' + Math.round(v * 100) / 100).join('  ');
      if (vals) playBody.push(h('div.small.dim', vals));
    } else playBody.push(h('div.small.dim', 'ビューポートの準備中です。'));
    root.append(section('プレビューで試す', playBody, { key: 'preview' }));
    // 選択中の物
    if (e) {
      root.append(h('div.foundation-selected', h('strong', e.name), h('span.small.dim', ' ' + Object.keys(e.components).join(' / '))));
      const editors = { Emitter: () => this.emitterEditor(e), Beam: () => this.beamEditor(e), Clip: () => this.clipEditor(e), Constraint: () => this.constraintEditor(e), StateGraph: () => this.stateGraphEditor(e), CameraRig: () => this.cameraRigEditor(e) };
      for (const type of FOUNDATION_COMPONENTS) if (e.components[type]) root.append(editors[type]());
      const missing = FOUNDATION_COMPONENTS.filter(t => !e.components[t]);
      if (missing.length) {
        root.append(h('div.foundation-grid', missing.map(t => btn(FOUNDATION_LABEL[t] + 'を付ける', () => { st.addComponent(t, [e.id]); this.schedule(); }))));
      }
      for (const sec of this.selectedEditors(e)) root.append(sec);
      // 部品・合体
      const partBody = [];
      if (e.prefab) {
        partBody.push(h('div.small.dim', '部品（Prefab）の配置です。'));
        partBody.push(h('div.foundation-row',
          btn('差分上書きを記録', () => { st.recordPrefabOverrides(e.id); this.schedule(); }),
          btn('部品を反映', () => { st.refreshPrefabInstance(e.id); this.schedule(); }),
          btn('切り離す', () => { st.detachPrefab(e.id); this.schedule(); })));
        if (e.prefabOverrides) partBody.push(h('div.small.dim', '上書き: 位置 ' + e.prefabOverrides.position.map(v => Math.round(v * 100) / 100).join(',') + ' / 色 ' + Object.keys(e.prefabOverrides.colors || {}).length + ' 件'));
      }
      if (e.union) {
        partBody.push(h('div.small.dim', '合体（色の扱い: ' + (e.union.colorMode === 'common' ? '共通色' : '部品ごとに残す') + '）。描画回数はマテリアルの数だけ残ります。くり抜き・重なりの形の演算は未実装です。'));
        let commonColor = '#7dd3fc';
        partBody.push(h('div.foundation-row',
          colorInput({ value: commonColor, onChange: v => { commonColor = v; } }).el,
          btn('共通色にする（明示）', () => { st.setUnionCommonColor(e.id, commonColor); this.schedule(); })));
      }
      if (partBody.length) root.append(section('部品化と合体', partBody, { key: 'parts' }));
    } else {
      root.append(h('div.small.dim', 'scene の物を選ぶと、ここで基盤の数値を調整できます。上のボタンで発生器やビームを置いて試してください。'));
    }
    root.append(this.sceneFoundationEditor());
    clear(this.el);
    this.el.append(root);
  }
  createJointChain() { this.studio.createJointChain(); this.schedule(); }
}
