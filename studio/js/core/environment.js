/*
 * EnvironmentController: シーンの environment 設定をエンジンの実在機能へ反映する。
 *   Ambient      → AmbientLight（Studio が 1 灯管理）
 *   Sky          → SkySystem（グラデーションドーム＋星）。大気散乱・雲は段階4（下記）
 *   Fog          → FogSystem（距離＋高さ）。局所/ボリュームフォグは段階4（下記）
 *   Water        → RealisticWater（反射・屈折・深さ色・泡・波紋）。旧エンジンでは WaterSystem
 *   段階3+4連携: 雨（RainSystem 稼働中）は水面へ波紋を打ち、空の地平色は
 *     水面 skyColor が既定値のときだけ反射の空色として渡す（手で変えた色は上書きしない）。
 *   Day/Night    → DayNightCycle（最初の方向光と Ambient を駆動）
 *   Shadow       → engine.setQuality({shadows, shadowMapSize})（影は先頭の影つき方向光 1 灯のみ）
 *   Post         → engine.postProcessing（posterize / dithering / outline / pixelation / toneMapping / bloom /
 *                  antialias / depthOfField / motionBlur / vignette / colorGrade）
 *   Light        → 太陽の手動指定と連動・空の円盤・影の柔らかさ/濃さ・AO（core/light.js）
 *   段階4「空・雲・霧・雨」→ エンジンに新クラスがあれば使う。無ければ従来動作へ
 *     フォールバックし、警告1回だけ出して落とさない（設定自体は保存される）。
 *       sky.atmosphere    → ME_.AtmosphereSky（無ければ SkySystem のまま）
 *       cloud             → ME_.CloudSystem（無ければ雲なし）
 *       fog.volumetric    → ME_.FogVolumeSystem（無ければ距離霧のみ。局所霧は scene-builder 側）
 *       rain              → ME_.RainSystem（無ければ天気の雨粒子が従来どおり降る）
 *       snowAccumulation  → ME_.SnowAccumulation（無ければ積もりなし）
 *     新クラスへの渡し方（エンジン側との約束）:
 *       new Cls(scene, opts) を第一候補、駄目なら new Cls(opts) + apply(scene)/attach(scene)。
 *       opts には設定値そのものに加え、scene / engine / sunDirection（太陽へ向かう向き）/
 *       sunTravelDirection（光が進む向き）/ skyColors / fogColor を入れる。
 *       設定変更時は setOptions/configure/updateOptions/applyOptions/setSettings が
 *       あればそれを呼び、無ければ作り直す。毎フレーム update(dt, context) を呼ぶ
 *       （context: { sunDirection, sunTravelDirection, cameraPosition, time }）。
 *       setSunDirection(x,y,z) があれば太陽方向の変化をそれでも伝える。
 *     太陽方向は段階1の連動（_applySun）が反映した SkySystem / DayNightCycle / 方向光から読む。
 * 変更のあった項目だけを差分適用する。
 */
import { ME } from './engine-loader.js?v=2026-12-30-bootfix3';
import { hexToRgb } from './util.js?v=2026-12-30-bootfix3';
import { deriveEnvironment, WeatherParticles } from './weather.js?v=2026-12-30-bootfix3';
import { normalizeSkyCloudRain } from './sky-cloud-rain.js?v=2026-12-30-bootfix3';
import { resolveSun, defaultLight, defaultBloom } from './light.js?v=2026-12-30-bootfix3';
import { normalizeCameraFinish, CAMERA_FINISH_KEYS } from './camera-finish.js?v=2026-12-30-bootfix3';

const SKY_SYSTEMS = [
  // [キー, 表示名, エンジンクラス名, 設定を取り出す関数]
  ['atmosphere', '大気散乱の空', 'AtmosphereSky', env => env.sky.atmosphere],
  ['cloud', '雲', 'CloudSystem', env => env.cloud],
  ['volumetricFog', 'ボリュームフォグ', 'FogVolumeSystem', env => env.fog.volumetric],
  ['rain', '雨', 'RainSystem', env => env.rain],
  ['snowAccumulation', '雪の積もり', 'SnowAccumulation', env => env.snowAccumulation]
];

export class EnvironmentController {
  constructor(engine, instance, { onWarn = () => {} } = {}) {
    this.engine = engine; this.instance = instance; this.onWarn = onWarn; this.sky = null; this.water = null; this.cycle = null; this.ambient = null; this._last = {};
    this.animate = false; this.weatherFx = null; this.sunPlan = null; this.sunTime = 12; this._sunLit = false; this._warnKey = '';
    this.skySystems = {};        // 段階4: キー → エンジン側インスタンス（無ければ不在）
    this._skyWarned = new Set(); // クラスが無い警告はキーごとに1回だけ
    const { AmbientLight } = ME(); this.ambient = new AmbientLight(0xffffff, 0.35); this.ambient.name = 'EnvAmbient'; engine.scene.add(this.ambient);
  }
  _changed(key, value) { const s = JSON.stringify(value); if (this._last[key] === s) return false; this._last[key] = s; return true; }

  /** 太陽へ向かう向き [x,y,z]（正規化済み）。既存の sky / cycle / 方向光から読むだけ。 */
  _sunDirection() {
    const norm = v => { const l = Math.hypot(v[0], v[1], v[2]); return l > 0 && isFinite(l) ? [v[0] / l, v[1] / l, v[2] / l] : null; };
    if (this.sky && Array.isArray(this.sky.sunDirection)) { const d = norm(this.sky.sunDirection); if (d) return d; }
    if (this.cycle && typeof this.cycle.time === 'number') {
      // SkySystem.setTime と同じ式（読むだけ。太陽位置の計算自体は変えない）
      const a = (this.cycle.time / 24) * Math.PI * 2 - Math.PI / 2;
      return norm([Math.cos(a), Math.sin(a), 0.25]) || [0, 1, 0];
    }
    const sun = this._findSun();
    if (sun && sun.direction) { const d = norm([-sun.direction[0], -sun.direction[1], -sun.direction[2]]); if (d) return d; }
    return [0, 1, 0];
  }
  _skyContext(env) {
    const sunDirection = this._sunDirection();
    const cp = this.engine.camera && this.engine.camera.position;
    return {
      scene: this.engine.scene, engine: this.engine, sky: this.sky, cycle: this.cycle,
      sunDirection, sunTravelDirection: sunDirection.map(v => -v),
      cameraPosition: cp ? [cp[0], cp[1], cp[2]] : [0, 0, 0],
      time: env && env.dayNight ? env.dayNight.time : 12,
      skyColors: env ? { topColor: env.sky.topColor, horizonColor: env.sky.horizonColor, nightColor: env.sky.nightColor, top: hexToRgb(env.sky.topColor), horizon: hexToRgb(env.sky.horizonColor), night: hexToRgb(env.sky.nightColor), stars: !!env.sky.stars, starCount: env.sky.starCount } : null,
      fogColor: env ? env.fog.color : null, fogColorRgb: env ? hexToRgb(env.fog.color) : null,
      background: env ? env.background : null
    };
  }
  _disposeSkySystem(key) {
    const inst = this.skySystems[key]; if (!inst) return;
    delete this.skySystems[key];
    try { if (inst.dispose) inst.dispose(); else if (inst.mesh && inst.mesh.removeFromParent) inst.mesh.removeFromParent(); else if (inst.removeFromParent) inst.removeFromParent(); } catch (_) { /* 破棄失敗で落とさない */ }
  }
  /** 段階4の1系統を差分適用する。クラスが無ければ従来動作のまま（警告は1回）。 */
  _applySkySystem(key, label, className, settings, env) {
    if (!this._changed('sky4:' + key, [settings, env.sky.topColor, env.sky.horizonColor, env.sky.nightColor, env.fog.color])) return;
    const Cls = ME()[className];
    if (!settings.enabled) { this._disposeSkySystem(key); return; }
    if (typeof Cls !== 'function') {
      this._disposeSkySystem(key);
      if (!this._skyWarned.has(key)) {
        this._skyWarned.add(key);
        this.onWarn(label + ': エンジンに ' + className + ' が無いため表示されません（設定は保存され、従来の見た目のままです）。');
      }
      return;
    }
    const ctx = this._skyContext(env);
    const opts = { ...settings, ...ctx,
      // エンジン側の受け口に合わせた色の受け渡し（空色は読むだけ）
      topColor: ctx.skyColors.top, horizonColor: ctx.skyColors.horizon, nightColor: ctx.skyColors.night,
      stars: ctx.skyColors.stars, starCount: ctx.skyColors.starCount, skyColor: ctx.skyColors.horizon, color: ctx.fogColorRgb };
    const existing = this.skySystems[key];
    if (existing) {
      const setter = ['setOptions', 'configure', 'updateOptions', 'applyOptions', 'setSettings'].find(m => typeof existing[m] === 'function');
      if (setter) {
        try { existing[setter](opts); return; } catch (e) { this.onWarn(label + ': ' + e.message); this._disposeSkySystem(key); }
      } else this._disposeSkySystem(key);
    }
    try {
      let inst;
      try { inst = new Cls(this.engine.scene, opts); }
      catch (_) { inst = new Cls(opts); if (inst && inst.apply) inst.apply(this.engine.scene); else if (inst && inst.attach) inst.attach(this.engine.scene); }
      if (!inst || (typeof inst !== 'object' && typeof inst !== 'function')) throw new Error(className + ' がインスタンスを返しませんでした');
      if (inst.mesh && !inst.mesh.parent) this.engine.scene.add(inst.mesh);
      this.skySystems[key] = inst;
    } catch (e) {
      this._disposeSkySystem(key);
      this.onWarn(label + ': ' + e.message + '（従来の見た目で続けます）');
    }
  }

  apply(rawEnv) {
    // 天気プリセット有効時は空・霧・昼夜等を上書きした実効環境。旧プロジェクトの新キー無しも補完する。
    const env = normalizeSkyCloudRain(deriveEnvironment(rawEnv));
    // スマホ／軽量モードでは実効品質に上限を掛ける（保存データ自体は書き換えない）。
    // iOS Safari で重い環境設定の復元がタブ落ちの原因になるのを防ぐ。
    const safeBoot = typeof window !== 'undefined' && !!window.__STUDIO_SAFE_BOOT;
    const lightBoot = safeBoot || (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) || (typeof innerWidth !== 'undefined' && innerWidth < 820);
    if (lightBoot) {
      env.quality = 'low';
      if (env.shadows) env.shadows = { ...env.shadows, mapSize: Math.min(1024, env.shadows.mapSize || 1024) };
      if (env.sky) env.sky = { ...env.sky, starCount: Math.min(2000, env.sky.starCount || 0) };
      if (env.water) env.water = { ...env.water, segments: Math.min(64, env.water.segments || 48) };
    }
    if (safeBoot) {
      // 軽量モードでは重い系統を止めて、まず開けることを優先する
      if (env.post) env.post = { ...env.post, enabled: false, toneMapping: { ...(env.post.toneMapping || {}), enabled: false }, bloom: { ...(env.post.bloom || {}), enabled: false } };
      if (env.light && env.light.ao) env.light = { ...env.light, ao: { ...env.light.ao, enabled: false } };
      if (env.cloud) env.cloud = { ...env.cloud, enabled: false };
      if (env.rain) env.rain = { ...env.rain, enabled: false };
      if (env.snowAccumulation) env.snowAccumulation = { ...env.snowAccumulation, enabled: false };
      if (env.fog && env.fog.volumetric) env.fog = { ...env.fog, volumetric: { ...env.fog.volumetric, enabled: false } };
      if (env.sky && env.sky.atmosphere) env.sky = { ...env.sky, atmosphere: { ...env.sky.atmosphere, enabled: false } };
      if (env.weather) env.weather = { ...env.weather, enabled: false, kind: 'clear' };
    }
    const eng = this.engine, scene = eng.scene, ME_ = ME();
    if (!env.light) env.light = defaultLight();
    // 太陽まわりの設定が変わったら、連動で書き換えた値を一度元に戻して作り直す
    const plan = this.sunPlan = resolveSun(env);
    if (this._changed('sunCfg', [env.light.sun.mode, env.light.sun.link, env.weather && env.weather.enabled])) {
      if (this._sunLit) this._restoreSun();
      delete this._last.sky; delete this._last.fog; delete this._last.water; delete this._last.dayNight;
    } else if (plan.linked) { delete this._last.fog; }
    if (this._changed('sunTime', env.dayNight.time)) this.sunTime = env.dayNight.time;
    scene.shadowSettings = { ...env.light.shadow };
    // 品質・影
    if (this._changed('quality', [env.quality, env.shadows])) {
      try { if (env.quality && ME_.QUALITY_PRESETS[env.quality]) eng.setQuality(env.quality); eng.setQuality({ shadows: !!(env.shadows && env.shadows.enabled), shadowMapSize: (env.shadows && env.shadows.mapSize) || 2048 }); } catch (e) { this.onWarn('品質設定: ' + e.message); }
    }
    // Ambient
    this.ambient.color[0] = hexToRgb(env.ambient.color)[0]; this.ambient.color[1] = hexToRgb(env.ambient.color)[1]; this.ambient.color[2] = hexToRgb(env.ambient.color)[2]; this.ambient.intensity = env.ambient.intensity;
    // Sky（atmosphere は段階4側で別に差分適用するので、ここでは除く）
    const { atmosphere: _atmo, ...skyBase } = env.sky;
    const skyKey = env.sky.enabled ? skyBase : false;
    if (this._changed('sky', skyKey)) {
      if (this.sky) { this.sky.dispose(); this.sky = null; }
      if (env.sky.enabled) {
        try { this.sky = new ME_.SkySystem(scene, { topColor: hexToRgb(env.sky.topColor), horizonColor: hexToRgb(env.sky.horizonColor), nightColor: hexToRgb(env.sky.nightColor), stars: !!env.sky.stars, starCount: Math.max(0, Math.min(20000, Math.floor(env.sky.starCount))), size: 1500 }); }
        catch (e) { this.onWarn('Sky: ' + e.message); }
      }
    }
    // Fog（volumetric は段階4側で別に差分適用する）
    const { volumetric: _vol, ...fogBase } = env.fog;
    if (this._changed('fog', fogBase)) {
      if (env.fog.enabled) { try { new ME_.FogSystem({ color: hexToRgb(env.fog.color), density: env.fog.density, near: env.fog.near, far: Math.max(env.fog.far, env.fog.near + 1), heightFalloff: env.fog.heightFalloff, baseHeight: env.fog.baseHeight }).apply(scene); } catch (e) { this.onWarn('Fog: ' + e.message); scene.fog = null; } }
      else scene.fog = null;
    }
    // Water（段階3+4連携: skyColor が既定値のときだけ空の地平色を反射の空色に使う。
    // 手で変えた skyColor は上書きしない。空色が変わったら水面も作り直す）
    const waterSky = env.sky.enabled && env.water.skyColor === '#bfe3f2' ? env.sky.horizonColor : null;
    if (this._changed('water', [env.water, waterSky])) {
      if (this.water) { this.water.dispose(); this.water = null; }
      if (env.water.enabled) {
        try { const W = ME_.RealisticWater || ME_.WaterSystem; this.water = new W(scene, { size: env.water.size, height: env.water.height, color: env.water.color, opacity: env.water.opacity, waveAmplitude: env.water.waveAmplitude, waveFrequency: env.water.waveFrequency, waveLength: env.water.waveLength, segments: Math.max(2, Math.min(256, Math.floor(env.water.segments))), water: waterSky ? { ...env.water, skyColor: waterSky } : env.water }); this.water.mesh.skipPick = true; }
        catch (e) { this.onWarn('Water: ' + e.message); }
      }
    }
    // Day/Night（Sky より後。Sky を作り直したら再生成）
    const dnKey = [env.dayNight, !!this.sky, this.instance.nodes.size, plan.override];
    if (this._changed('dayNight', dnKey) || this._skyRebuilt !== this.sky) {
      this._skyRebuilt = this.sky;
      if (this.cycle) { this.cycle = null; this.instance.syncAllLights(); this._restoreLightIntensity(); }
      if (env.dayNight.enabled && !plan.override) {
        const sun = this._findSun();
        try { this.cycle = new ME_.DayNightCycle({ scene, sun, ambient: this.ambient, sky: this.sky, time: env.dayNight.time, dayLength: Math.max(1, env.dayNight.dayLength) }); }
        catch (e) { this.onWarn('DayNight: ' + e.message); }
      }
    }
    // 背景（Sky / DayNight が無いときだけ）
    if (!this.sky && !this.cycle) eng.setBackground(env.background);
    // 太陽の円盤（空シェーダ）。Sky が無効な間は描けない
    if (this.sky) this.sky.setSunDisc({ enabled: plan.disc, sizeDeg: env.light.sun.discSizeDeg, glow: env.light.sun.glow });
    this.env = env;
    this._applySun();
    // Post（旧プロジェクトの新キー無しも補完する。元のシーンの post は書き換えない）
    const postHolder = { post: { ...(env.post || {}) } };
    normalizeCameraFinish(postHolder);
    postHolder.post.bloom = { ...defaultBloom(), ...(postHolder.post.bloom || {}) };
    const post = postHolder.post, ao = env.light.ao;
    if (this._changed('post', [post, ao])) {
      const p = eng.postProcessing;
      const set = (name, value) => { try { p.setEffect(name, value); } catch (e) { this.onWarn('PostProcess ' + name + ': ' + e.message); } };
      // 「味付けエフェクト」は味付け 4 種のスイッチ。トーンマッピング / ブルーム / AO と
      // カメラ仕上げ 5 種（antialias 等）はそれとは独立に、単独で効く。
      let any = false;
      for (const name of ['posterize', 'dithering', 'outline', 'pixelation']) { const fx = post[name] || {}; const on = !!(post.enabled && fx.enabled); any = any || on; set(name, { ...fx, enabled: on }); }
      if (post.toneMapping) set('toneMapping', post.toneMapping);
      if (post.bloom) set('bloom', post.bloom);
      for (const name of CAMERA_FINISH_KEYS) set(name, post[name]);
      set('ao', ao);
      p.setEnabled(any || !!(post.toneMapping && post.toneMapping.enabled) || !!(post.bloom && post.bloom.enabled)
        || CAMERA_FINISH_KEYS.some(name => post[name].enabled) || !!ao.enabled);
    }
    this.env = env;
    // 段階4: 空・雲・霧・雨（太陽方向を読むため DayNight の後に適用する）
    for (const [key, label, className, pick] of SKY_SYSTEMS) this._applySkySystem(key, label, className, pick(env), env);
    // 雨・雪・霧の粒子（RainSystem が実際に動いている間は雨粒子を二重に降らせない）
    if (!this.weatherFx) this.weatherFx = new WeatherParticles({ ParticleSystem: ME_.ParticleSystem, addMesh: m => eng.add(m), addSystem: ps => eng.addSystem(ps), onWarn: m => this.onWarn(m) });
    const fxWeather = this.skySystems.rain && env.weather && env.weather.kind === 'rain'
      ? { ...env.weather, kind: 'clear' } : env.weather;
    this.weatherFx.sync(fxWeather);
  }
  /** 太陽の手動指定・連動・円盤を反映する（毎フレーム呼んでもよい）。 */
  _applySun() {
    const env = this.env, plan = this.sunPlan; if (!env || !plan) return;
    const ME_ = ME(), eng = this.engine, scene = eng.scene, S = env.light.sun;
    const sun = this._findSun();
    let angles = null;
    if (plan.source === 'manual') angles = { azimuthDeg: S.azimuthDeg, elevationDeg: S.elevationDeg };
    else if (plan.source === 'time') angles = ME_.sunAnglesFromTime(plan.override ? this.sunTime : this.cycle ? this.cycle.time : env.dayNight.time);
    else if (sun) angles = ME_.sunAnglesFromVector(-sun.direction[0], -sun.direction[1], -sun.direction[2]);
    if (!angles) return;
    if (this.sky) this.sky.setSunAngles(angles.azimuthDeg, angles.elevationDeg);
    if (!plan.override) return;
    this._sunLit = true;
    const L = ME_.sunLighting(angles.elevationDeg, angles.azimuthDeg);
    if (sun) {
      const v = plan.linked ? ME_.sunVector(L.lightAzimuthDeg, L.lightElevationDeg) : ME_.sunVector(angles.azimuthDeg, angles.elevationDeg);
      for (let i = 0; i < 3; i++) sun.direction[i] = -v[i];
    }
    if (!plan.linked) return;
    // 方向光と環境光は、設定した色と強さを倍率として残す
    if (sun) {
      const c = this._lightComponent(sun);
      if (c) { const base = hexToRgb(c.color); for (let i = 0; i < 3; i++) sun.color[i] = base[i] * L.sunColor[i]; sun.intensity = c.intensity * L.sunIntensity; }
    }
    const amb = hexToRgb(env.ambient.color);
    for (let i = 0; i < 3; i++) this.ambient.color[i] = amb[i] * L.ambientColor[i];
    this.ambient.intensity = L.ambientIntensity * (env.ambient.intensity / 0.35);
    if (this.sky) this.sky.setColors({ topColor: L.skyTop, horizonColor: L.skyHorizon, starOpacity: env.sky.stars ? L.starOpacity : 0 });
    else eng.setBackground(L.skyHorizon);
    if (scene.fog) for (let i = 0; i < 3; i++) scene.fog.color[i] = L.fogColor[i];
    if (this.water) { // 水面は陰影を受けない素材なので、明るさと空の色をここで合わせる
      const w = hexToRgb(env.water.color), k = 0.2 + 0.8 * L.daylight;
      const m = 0.2 + 0.35 * Math.max(0, Math.min(1, 1 - L.elevationDeg / 30)) * L.daylight;
      for (let i = 0; i < 3; i++) this.water.mesh.material.color[i] = w[i] * k * (1 - m) + L.skyHorizon[i] * m;
    }
  }
  _lightComponent(node) { const e = this.instance.doc.entities[node.userData.studioId]; return e && e.components.Light; }
  _restoreSun() {
    this._sunLit = false;
    for (const [, list] of this.instance.content) for (const n of list) {
      if (n.type !== 'DirectionalLight') continue; const c = this._lightComponent(n); if (!c) continue;
      const rgb = hexToRgb(c.color); for (let i = 0; i < 3; i++) n.color[i] = rgb[i]; n.intensity = c.intensity;
    }
    this.instance.syncAllLights();
  }
  _findSun() {
    for (const [, list] of this.instance.content) for (const n of list) if (n.type === 'DirectionalLight' && n.visible) return n;
    return null;
  }
  _restoreLightIntensity() {
    for (const [id, list] of this.instance.content) { const e = this.instance.doc.entities[id]; if (!e || !e.components.Light) continue; for (const n of list) if (n.type === 'DirectionalLight' || n.type === 'PointLight') n.intensity = e.components.Light.intensity; }
  }
  /** シーンのライト構成が変わったときに呼ぶ（Day/Night の太陽を取り直す）。 */
  refreshLights() { this._last.dayNight = null; if (this.env) this.apply(this.env); }

  /** 波紋の試し打ち（Environment パネルのボタン）。 */
  trialRipple() { if (this.water && this.water.addRipple) { this.water.addRipple(0, 0); this.water.addRainRipples && this.water.addRainRipples(3, 6, (Date.now() % 100000) + 1); return true; } return false; }
  update(dt) {
    const eng = this.engine;
    if (this.sky) this.sky.update(eng.camera);
    if (this.water) this.water.update(Math.min(dt, 0.1));
    if (this.cycle && this.animate && this.env.dayNight.animate) this.cycle.update(dt);
    if (this.animate && this.sunPlan && this.sunPlan.override && this.sunPlan.source === 'time' && this.env.dayNight.animate) this.sunTime = (this.sunTime + (dt / Math.max(1, this.env.dayNight.dayLength)) * 24) % 24;
    this._applySun();
    const lw = eng.renderer && eng.renderer.stats.lightWarnings, key = lw ? lw.join('|') : '';
    if (key !== this._warnKey) { this._warnKey = key; if (lw) for (const w of lw) this.onWarn(w); }
    // 段階4の更新は太陽連動（上）の後。_skyContext が今フレームの太陽方向を読むため。
    // 段階4: 雲の流れ・雨・霧の筋などを進める。1系統の失敗で他を止めない。
    const keys = Object.keys(this.skySystems);
    if (keys.length) {
      const ctx = this._skyContext(this.env);
      for (const key of keys) {
        const inst = this.skySystems[key];
        try {
          if (inst.setSunDirection) inst.setSunDirection(ctx.sunDirection[0], ctx.sunDirection[1], ctx.sunDirection[2]);
          if (inst.update) inst.update(Math.min(dt, 0.1), eng.camera, ctx.sunDirection, ctx.fogColorRgb);
        } catch (e) {
          if (!this._skyWarned.has('update:' + key)) { this._skyWarned.add('update:' + key); this.onWarn('空・雲・霧・雨の更新: ' + e.message); }
        }
      }
    }
    // 段階3+4連携: 雨が降っている間、水面（段階3の波紋API）にも雨の波紋を打つ。
    // RainSystem 自身の波紋リング（水たまり用）はそのまま。RippleField 上限8個に
    // 合わせ 0.15 秒ごとに2個まで（試し打ち・他の波紋を押し出しすぎない）。
    if (this.skySystems.rain && this.water && this.water.addRainRipples) {
      this._rainRippleT = (this._rainRippleT || 0) + Math.min(dt, 0.1);
      if (this._rainRippleT >= 0.15) {
        this._rainRippleT = 0;
        this._rainRippleSeed = ((this._rainRippleSeed || 1) + 7919) >>> 0;
        const radius = Math.max(2, Math.min(12, (this.env && this.env.water.size ? this.env.water.size : 24) / 4));
        try { this.water.addRainRipples(2, radius, this._rainRippleSeed); } catch (_) { /* 波紋失敗で描画を止めない */ }
      }
    }
    if (this.weatherFx && this.env) { const cp = eng.camera.position; this.weatherFx.update(Math.min(dt, 0.1), this.env.weather, [cp[0], cp[1], cp[2]]); }
  }
  dispose() {
    for (const key of Object.keys(this.skySystems)) this._disposeSkySystem(key);
    if (this.sky) this.sky.dispose(); if (this.water) this.water.dispose(); if (this.weatherFx) this.weatherFx.dispose(); this.engine.scene.fog = null; this.engine.scene.shadowSettings = undefined;
    this.ambient.removeFromParent(); this.sky = this.water = this.cycle = null;
  }
}
