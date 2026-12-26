/** Configurable post-processing stack. Effects are evaluated in registration order. */
const EFFECT_DEFAULTS = {
  posterize: { enabled: false, levels: 6 },
  dithering: { enabled: false, strength: 0.12 },
  outline: { enabled: false, threshold: 0.12, color: [0, 0, 0] },
  pixelation: { enabled: false, pixelSize: 3 },
  // P3: HDR の圧縮。mode は 'aces' | 'reinhard' | 'filmic'
  toneMapping: { enabled: false, mode: 'aces', exposure: 1 },
  // P3: 明部抽出 + ぼかし + 合成
  bloom: { enabled: false, threshold: 0.8, intensity: 0.6, iterations: 3 }
};

export const TONEMAP_MODES = Object.freeze(['aces', 'reinhard', 'filmic']);

/**
 * P3: トーンマッピング（CPU 参照）。shader と同じ式。
 * 入力・出力は [r,g,b]（0..1 にクランプしない入力も可）。露出は入力に掛ける。
 */
export function toneMapRGB(rgb, mode = 'aces', exposure = 1) {
  const e = Number.isFinite(exposure) ? Math.max(0, exposure) : 1;
  const x = [rgb[0] * e, rgb[1] * e, rgb[2] * e];
  const clamp0 = v => (v < 0 ? 0 : v);
  if (mode === 'reinhard') return x.map(v => clamp0(v) / (1 + clamp0(v)));
  if (mode === 'filmic') return x.map(v => { const q = clamp0(v); const t = q / (q + 2.2); return t * (t * 1.4 + 0.1) / (t * 1.4 + 0.25); });
  // ACES (Narkowicz approximation)
  return x.map(v => { const q = clamp0(v) * 0.6; return Math.min(1, Math.max(0, (q * (2.51 * q + 0.03)) / (q * (2.43 * q + 0.59) + 0.14))); });
}

export class PostProcessPipeline {
  constructor(options = {}) {
    this.enabled = options.enabled !== false;
    this.resolutionScale = options.resolutionScale === undefined ? 1 : clamp(options.resolutionScale, 0.25, 1);
    this.effects = new Map(Object.entries(EFFECT_DEFAULTS).map(([name, defaults]) => [name, { ...defaults, ...(options.effects && options.effects[name]) }]));
    this.customShaders = new Map();
    this.revision = 0;
  }
  setEnabled(enabled) { this.enabled = !!enabled; return this; }
  setEffect(name, options = {}) {
    const effect = this.effects.get(name);
    if (!effect) throw new RangeError(`Unknown post-process effect: ${name}`);
    const next = { ...effect, ...options };
    if (name === 'posterize') next.levels = Math.max(2, Math.min(32, Math.round(finite(next.levels, 'levels'))));
    if (name === 'dithering') next.strength = clamp(finite(next.strength, 'strength'), 0, 1);
    if (name === 'outline') { next.threshold = clamp(finite(next.threshold, 'threshold'), 0, 1); if (!Array.isArray(next.color) || next.color.length !== 3 || next.color.some(v => !Number.isFinite(v))) throw new TypeError('outline.color must be three finite values'); }
    if (name === 'pixelation') next.pixelSize = Math.max(1, Math.min(64, Math.round(finite(next.pixelSize, 'pixelSize'))));
    if (name === 'toneMapping') {
      if (!TONEMAP_MODES.includes(next.mode)) throw new RangeError('toneMapping.mode must be one of ' + TONEMAP_MODES.join(', '));
      next.exposure = clamp(finite(next.exposure, 'exposure'), 0, 16);
    }
    if (name === 'bloom') {
      next.threshold = clamp(finite(next.threshold, 'threshold'), 0, 10);
      next.intensity = clamp(finite(next.intensity, 'intensity'), 0, 5);
      next.iterations = Math.max(1, Math.min(6, Math.round(finite(next.iterations, 'iterations'))));
    }
    this.effects.set(name, next); this.revision++; return this;
  }
  /** Register a fragment shader body that transforms vec4 color using uv and uniforms. */
  registerShader(name, fragmentBody, uniforms = {}) {
    if (!/^[A-Za-z][\w-]{0,63}$/.test(name) || typeof fragmentBody !== 'string' || !fragmentBody.trim()) throw new TypeError('Custom shader requires a valid name and GLSL fragment body');
    this.customShaders.set(name, { fragmentBody, uniforms: { ...uniforms }, enabled: true }); this.revision++; return this;
  }
  setShaderEnabled(name, enabled) { const s=this.customShaders.get(name);if(!s)throw new RangeError(`Unknown shader: ${name}`);s.enabled=!!enabled;this.revision++;return this; }
  setShaderUniform(name, uniform, value) { const s=this.customShaders.get(name);if(!s||!(uniform in s.uniforms))throw new RangeError(`Unknown shader uniform: ${name}.${uniform}`);s.uniforms[uniform]=value;this.revision++;return this; }
  removeShader(name) { const ok=this.customShaders.delete(name);if(ok)this.revision++;return ok; }
  get active() { return this.enabled && ([...this.effects.values()].some(e => e.enabled) || this.customShaders.size > 0); }
}
function finite(v, name) { if (!Number.isFinite(v)) throw new TypeError(`${name} must be finite`); return v; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
