/*
 * EnvironmentController: シーンの environment 設定をエンジンの実在機能へ反映する。
 *   Ambient      → AmbientLight（Studio が 1 灯管理）
 *   Sky          → SkySystem（グラデーションドーム＋星）。雲・大気散乱は未実装（エンジン側）
 *   Fog          → FogSystem（距離＋高さ）。局所/ボリュームフォグは未実装
 *   Water        → WaterSystem（CPU 波面）。反射・屈折は未実装
 *   Day/Night    → DayNightCycle（最初の方向光と Ambient を駆動）
 *   Shadow       → engine.setQuality({shadows, shadowMapSize})（影は先頭の影つき方向光 1 灯のみ）
 *   Post         → engine.postProcessing（posterize / dithering / outline / pixelation）
 * 変更のあった項目だけを差分適用する。
 */
import { ME } from './engine-loader.js';
import { hexToRgb } from './util.js';
import { deriveEnvironment, WeatherParticles } from './weather.js';

export class EnvironmentController {
  constructor(engine, instance, { onWarn = () => {} } = {}) {
    this.engine = engine; this.instance = instance; this.onWarn = onWarn; this.sky = null; this.water = null; this.cycle = null; this.ambient = null; this._last = {};
    this.animate = false; this.weatherFx = null;
    const { AmbientLight } = ME(); this.ambient = new AmbientLight(0xffffff, 0.35); this.ambient.name = 'EnvAmbient'; engine.scene.add(this.ambient);
  }
  _changed(key, value) { const s = JSON.stringify(value); if (this._last[key] === s) return false; this._last[key] = s; return true; }

  apply(rawEnv) {
    const env = deriveEnvironment(rawEnv); // 天気プリセット有効時は空・霧・昼夜等を上書きした実効環境
    const eng = this.engine, scene = eng.scene, ME_ = ME();
    // 品質・影
    if (this._changed('quality', [env.quality, env.shadows])) {
      try { if (env.quality && ME_.QUALITY_PRESETS[env.quality]) eng.setQuality(env.quality); eng.setQuality({ shadows: !!(env.shadows && env.shadows.enabled), shadowMapSize: (env.shadows && env.shadows.mapSize) || 2048 }); } catch (e) { this.onWarn('品質設定: ' + e.message); }
    }
    // Ambient
    this.ambient.color[0] = hexToRgb(env.ambient.color)[0]; this.ambient.color[1] = hexToRgb(env.ambient.color)[1]; this.ambient.color[2] = hexToRgb(env.ambient.color)[2]; this.ambient.intensity = env.ambient.intensity;
    // Sky
    const skyKey = env.sky.enabled ? env.sky : false;
    if (this._changed('sky', skyKey)) {
      if (this.sky) { this.sky.dispose(); this.sky = null; }
      if (env.sky.enabled) {
        try { this.sky = new ME_.SkySystem(scene, { topColor: hexToRgb(env.sky.topColor), horizonColor: hexToRgb(env.sky.horizonColor), nightColor: hexToRgb(env.sky.nightColor), stars: !!env.sky.stars, starCount: Math.max(0, Math.min(20000, Math.floor(env.sky.starCount))), size: 1500 }); }
        catch (e) { this.onWarn('Sky: ' + e.message); }
      }
    }
    // Fog
    if (this._changed('fog', env.fog)) {
      if (env.fog.enabled) { try { new ME_.FogSystem({ color: hexToRgb(env.fog.color), density: env.fog.density, near: env.fog.near, far: Math.max(env.fog.far, env.fog.near + 1), heightFalloff: env.fog.heightFalloff, baseHeight: env.fog.baseHeight }).apply(scene); } catch (e) { this.onWarn('Fog: ' + e.message); scene.fog = null; } }
      else scene.fog = null;
    }
    // Water
    if (this._changed('water', env.water)) {
      if (this.water) { this.water.dispose(); this.water = null; }
      if (env.water.enabled) {
        try { this.water = new ME_.WaterSystem(scene, { size: env.water.size, height: env.water.height, color: env.water.color, opacity: env.water.opacity, waveAmplitude: env.water.waveAmplitude, waveFrequency: env.water.waveFrequency, waveLength: env.water.waveLength, segments: Math.max(2, Math.min(256, Math.floor(env.water.segments))) }); this.water.mesh.skipPick = true; }
        catch (e) { this.onWarn('Water: ' + e.message); }
      }
    }
    // Day/Night（Sky より後。Sky を作り直したら再生成）
    const dnKey = [env.dayNight, !!this.sky, this.instance.nodes.size];
    if (this._changed('dayNight', dnKey) || this._skyRebuilt !== this.sky) {
      this._skyRebuilt = this.sky;
      if (this.cycle) { this.cycle = null; this.instance.syncAllLights(); this._restoreLightIntensity(); }
      if (env.dayNight.enabled) {
        const sun = this._findSun();
        try { this.cycle = new ME_.DayNightCycle({ scene, sun, ambient: this.ambient, sky: this.sky, time: env.dayNight.time, dayLength: Math.max(1, env.dayNight.dayLength) }); }
        catch (e) { this.onWarn('DayNight: ' + e.message); }
      }
    }
    // 背景（Sky / DayNight が無いときだけ）
    if (!this.sky && !this.cycle) eng.setBackground(env.background);
    // Post
    if (this._changed('post', env.post)) {
      const p = eng.postProcessing; p.setEnabled(!!env.post.enabled);
      for (const name of ['posterize', 'dithering', 'outline', 'pixelation']) { try { p.setEffect(name, env.post[name]); } catch (e) { this.onWarn('PostProcess ' + name + ': ' + e.message); } }
    }
    this.env = env;
    // 雨・雪・霧の粒子
    if (!this.weatherFx) this.weatherFx = new WeatherParticles({ ParticleSystem: ME_.ParticleSystem, addMesh: m => eng.add(m), addSystem: ps => eng.addSystem(ps), onWarn: m => this.onWarn(m) });
    this.weatherFx.sync(env.weather);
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

  update(dt) {
    const eng = this.engine;
    if (this.sky) this.sky.update(eng.camera);
    if (this.water) this.water.update(Math.min(dt, 0.1));
    if (this.cycle && this.animate && this.env.dayNight.animate) this.cycle.update(dt);
    if (this.weatherFx && this.env) { const cp = eng.camera.position; this.weatherFx.update(Math.min(dt, 0.1), this.env.weather, [cp[0], cp[1], cp[2]]); }
  }
  dispose() {
    if (this.sky) this.sky.dispose(); if (this.water) this.water.dispose(); if (this.weatherFx) this.weatherFx.dispose(); this.engine.scene.fog = null;
    this.ambient.removeFromParent(); this.sky = this.water = this.cycle = null;
  }
}
