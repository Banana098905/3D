/* 段階3: 水・ガラス・鏡の設定（Studio側の既定値と正規化。エンジン側 normalize と同じ範囲）。 */
const clamp = (v, lo, hi, d) => typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
export function defaultWaterSettings() {
  return { normalStrength: 1, normalScale: 1, flowSpeed: 0.35, flowDirectionDeg: 35, reflectionStrength: 0.85, reflectionResolution: 512, refractionStrength: 0.55, depthDistance: 6, shallowColor: '#7fd4e8', deepColor: '#0b4a63', skyColor: '#bfe3f2', foamWidth: 0.6, foamStrength: 0.7, causticsStrength: 0.35, rippleSize: 1.2, rippleLife: 2.2, sunGlitter: 1 };
}
export function defaultGlassSettings() {
  return { ior: 1.5, thickness: 0.08, tintColor: '#cfeef5', tintStrength: 0.35, frost: 0, droplet: 0, reflectionStrength: 0.55, refractionStrength: 0.8, opacity: 0.32 };
}
export function defaultMirrorSettings() {
  return { resolution: 1024, strength: 1, tintColor: '#ffffff', opacity: 1 };
}
export function normalizeWaterSettings(o = {}) {
  const d = defaultWaterSettings();
  return { ...d, ...o,
    normalStrength: clamp(o.normalStrength, 0, 2, d.normalStrength), normalScale: clamp(o.normalScale, 0.05, 8, d.normalScale),
    flowSpeed: clamp(o.flowSpeed, 0, 2, d.flowSpeed), reflectionStrength: clamp(o.reflectionStrength, 0, 1, d.reflectionStrength),
    reflectionResolution: [0, 256, 512, 1024].includes(o.reflectionResolution) ? o.reflectionResolution : d.reflectionResolution,
    refractionStrength: clamp(o.refractionStrength, 0, 1, d.refractionStrength), depthDistance: clamp(o.depthDistance, 0.1, 200, d.depthDistance),
    foamWidth: clamp(o.foamWidth, 0, 20, d.foamWidth), foamStrength: clamp(o.foamStrength, 0, 1, d.foamStrength),
    causticsStrength: clamp(o.causticsStrength, 0, 1, d.causticsStrength), rippleSize: clamp(o.rippleSize, 0.05, 20, d.rippleSize),
    rippleLife: clamp(o.rippleLife, 0.1, 30, d.rippleLife), sunGlitter: clamp(o.sunGlitter, 0, 4, d.sunGlitter) };
}
export function normalizeGlassSettings(o = {}) {
  const d = defaultGlassSettings();
  return { ...d, ...o, ior: clamp(o.ior, 1, 2, d.ior), thickness: clamp(o.thickness, 0, 2, d.thickness),
    tintStrength: clamp(o.tintStrength, 0, 1, d.tintStrength), frost: clamp(o.frost, 0, 1, d.frost),
    droplet: clamp(o.droplet, 0, 1, d.droplet), reflectionStrength: clamp(o.reflectionStrength, 0, 1, d.reflectionStrength),
    refractionStrength: clamp(o.refractionStrength, 0, 1, d.refractionStrength), opacity: clamp(o.opacity, 0, 1, d.opacity) };
}
export function normalizeMirrorSettings(o = {}) {
  const d = defaultMirrorSettings();
  return { ...d, ...o, resolution: [256, 512, 1024, 2048].includes(o.resolution) ? o.resolution : d.resolution,
    strength: clamp(o.strength, 0, 1, d.strength), opacity: clamp(o.opacity, 0, 1, d.opacity) };
}
