/*
 * glTF 2.0 / GLB の最小パーサ（Studio 側アダプター。MASSIVE ENGINE 本体は OBJ のみ対応）。
 *
 * 対応: シーングラフの変換（matrix / TRS）、三角形プリミティブ（POSITION, NORMAL, TEXCOORD_0, COLOR_0, indices）、
 *       基本マテリアル（baseColorFactor / baseColorTexture / emissiveFactor / alphaMode / doubleSided）、
 *       GLB のバイナリチャンク、data: URI のバッファ・画像、bufferView の埋め込み画像。
 * 未対応（警告を返す）: アニメーション、スキニング、モーフターゲット、sparse accessor、外部 .bin / 外部画像ファイル、
 *       KHR 拡張（draco, meshopt, texture_transform 等）、metallicRoughness / normal / occlusion テクスチャ（エンジンが未対応）。
 * 全ノードの変換は頂点へ焼き込み、プリミティブごとに 1 つの Geometry を返す。
 */
import { ME } from './engine-loader.js?v=2026-12-30-bootfix3';
import { mCompose, mMul, mIdentity } from './mathx.js?v=2026-12-30-bootfix3';

const COMP = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

function b64ToBytes(b64) { const s = atob(b64); const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i); return o; }
function dataUri(uri) {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(uri); if (!m) return null;
  return { mime: m[1] || 'application/octet-stream', bytes: m[2] ? b64ToBytes(m[3]) : new TextEncoder().encode(decodeURIComponent(m[3])) };
}
const toSRGB = c => Math.round(Math.pow(Math.max(0, Math.min(1, c)), 1 / 2.2) * 255);
const hex = (r, g, b) => '#' + [r, g, b].map(v => toSRGB(v).toString(16).padStart(2, '0')).join('');

export async function parseGLTF(buffer, { name = 'model' } = {}) {
  const warnings = [], u8 = new Uint8Array(buffer);
  let json, glbBin = null;
  if (u8.length >= 12 && new DataView(buffer).getUint32(0, true) === 0x46546C67) {
    const dv = new DataView(buffer), total = Math.min(dv.getUint32(8, true), buffer.byteLength); let p = 12;
    while (p + 8 <= total) {
      const len = dv.getUint32(p, true), type = dv.getUint32(p + 4, true); const data = new Uint8Array(buffer, p + 8, len);
      if (type === 0x4E4F534A) json = JSON.parse(new TextDecoder().decode(data)); else if (type === 0x004E4942 && !glbBin) glbBin = data;
      p += 8 + len + ((4 - (len % 4)) % 4);
    }
    if (!json) throw new Error('GLB に JSON チャンクがありません。');
  } else json = JSON.parse(new TextDecoder().decode(u8));
  if (!json.asset || !String(json.asset.version).startsWith('2')) throw new Error('glTF 2.0 のみ対応しています。');
  const used = (json.extensionsRequired || []).filter(x => !['KHR_materials_unlit'].includes(x));
  if (used.length) throw new Error('未対応の必須拡張があります: ' + used.join(', '));
  if (json.animations && json.animations.length) warnings.push('アニメーションはノードの移動・回転・拡縮のみ、Play中に先頭の1件をループ再生します（全 ' + json.animations.length + ' 件）。');
  if (json.skins && json.skins.length) warnings.push('スキン（ボーン）は未対応のため静的メッシュとして読み込みます（アニメーションも再生しません）。');
  if ((json.meshes || []).some(m => m.primitives.some(p => p.targets && p.targets.length))) warnings.push('モーフターゲットは未対応のため無視します。');

  const buffers = (json.buffers || []).map((b, i) => {
    if (b.uri === undefined) { if (i === 0 && glbBin) return glbBin; throw new Error('buffers[' + i + '] のデータがありません。'); }
    const d = dataUri(b.uri); if (!d) throw new Error('外部ファイル参照のバッファ（' + b.uri + '）は未対応です。GLB 形式か、バッファを埋め込んだ glTF に変換してください。');
    return d.bytes;
  });
  const view = i => {
    const v = json.bufferViews[i]; const buf = buffers[v.buffer]; if (!buf) throw new Error('bufferView ' + i + ' のバッファがありません。');
    return { data: buf, offset: v.byteOffset || 0, length: v.byteLength, stride: v.byteStride || 0 };
  };
  function readAccessor(i) {
    const a = json.accessors[i]; if (a.sparse) warnings.push('sparse accessor は未対応です（accessor ' + i + '）。');
    const [Cls, bytes] = COMP[a.componentType], n = NCOMP[a.type], out = new Cls(a.count * n);
    if (a.bufferView !== undefined) {
      const v = view(a.bufferView), stride = v.stride || bytes * n, base = v.data.byteOffset + v.offset + (a.byteOffset || 0), dv = new DataView(v.data.buffer);
      const get = a.componentType === 5126 ? 'getFloat32' : a.componentType === 5125 ? 'getUint32' : a.componentType === 5123 ? 'getUint16' : a.componentType === 5122 ? 'getInt16' : a.componentType === 5121 ? 'getUint8' : 'getInt8';
      for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = bytes === 1 ? dv[get](base + k * stride + c) : dv[get](base + k * stride + c * bytes, true);
    }
    let norm = null;
    if (a.normalized && a.componentType !== 5126) { const f = new Float32Array(out.length), d = a.componentType === 5121 ? 255 : a.componentType === 5123 ? 65535 : a.componentType === 5120 ? 127 : 32767; for (let k = 0; k < out.length; k++) f[k] = Math.max(-1, out[k] / d); norm = f; }
    return { array: norm || out, count: a.count, n };
  }

  const imageCache = new Map();
  async function imageFor(texIndex) {
    const tex = (json.textures || [])[texIndex]; if (!tex || tex.source === undefined) return null;
    if (imageCache.has(tex.source)) return imageCache.get(tex.source);
    const img = json.images[tex.source]; let blob = null;
    try {
      if (img.bufferView !== undefined) { const v = view(img.bufferView); blob = new Blob([v.data.subarray(v.offset, v.offset + v.length)], { type: img.mimeType || 'image/png' }); }
      else if (img.uri) { const d = dataUri(img.uri); if (d) blob = new Blob([d.bytes], { type: d.mime }); else warnings.push('外部画像ファイル（' + img.uri + '）は未対応のためテクスチャなしで読み込みます。'); }
    } catch (e) { warnings.push('テクスチャ画像を読めません: ' + e.message); }
    let bmp = null; if (blob) { try { bmp = await createImageBitmap(blob); } catch (e) { warnings.push('テクスチャ画像をデコードできません: ' + e.message); } }
    imageCache.set(tex.source, bmp); return bmp;
  }
  const matCache = new Map();
  async function materialFor(i) {
    const key = i === undefined ? -1 : i; if (matCache.has(key)) return matCache.get(key);
    const m = i === undefined ? {} : json.materials[i], pbr = m.pbrMetallicRoughness || {}, bc = pbr.baseColorFactor || [1, 1, 1, 1], em = m.emissiveFactor || [0, 0, 0];
    const props = { color: hex(bc[0], bc[1], bc[2]), emissive: hex(em[0], em[1], em[2]), opacity: 1, doubleSided: !!m.doubleSided, alphaTest: 0, specular: 0.15, shininess: 32 };
    if (m.alphaMode === 'BLEND') props.opacity = bc[3]; else if (m.alphaMode === 'MASK') props.alphaTest = m.alphaCutoff === undefined ? 0.5 : m.alphaCutoff;
    if (m.extensions && m.extensions.KHR_materials_unlit) props.unlit = true;
    let image = null; if (pbr.baseColorTexture) image = await imageFor(pbr.baseColorTexture.index);
    if (m.occlusionTexture || m.emissiveTexture || pbr.metallicRoughnessTexture) warnings.push('occlusion / emissive / metallicRoughness テクスチャは未接続のため無視します。sRGB変換にも未対応です。');
    // PBR 用の値は保持するだけ。既定表示は Blinn-Phong のままで、Material 側で PBR を有効にすると使われる
    props.metallic = pbr.metallicFactor === undefined ? 1 : pbr.metallicFactor; props.roughness = pbr.roughnessFactor === undefined ? 1 : pbr.roughnessFactor;
    const normalImage = m.normalTexture ? await imageFor(m.normalTexture.index) : null;
    const res = { name: m.name || 'material', props, image, normalImage }; matCache.set(key, res); return res;
  }

  let clips = null;
  if (json.animations && json.animations.length && !(json.skins && json.skins.length)) {
    try { const d = ME().parseGLTF(json, glbBin, { applyTransforms: false }); if (d.animationClips.length) clips = d; }
    catch (e) { warnings.push('アニメーションを読み込めません: ' + e.message); }
  }
  const G = ME().Geometry, parts = [], sceneIdx = json.scene !== undefined ? json.scene : 0, sc = (json.scenes || [])[sceneIdx];
  const roots = sc ? sc.nodes : (json.nodes || []).map((_, i) => i);
  async function visit(ni, parent) {
    const n = json.nodes[ni];
    const local = n.matrix ? Array.from(n.matrix) : mCompose(n.translation || [0, 0, 0], n.rotation || [0, 0, 0, 1], n.scale || [1, 1, 1]);
    const world = mMul(parent, local);
    if (n.mesh !== undefined) {
      const mesh = json.meshes[n.mesh], det = world[0] * (world[5] * world[10] - world[6] * world[9]) - world[4] * (world[1] * world[10] - world[2] * world[9]) + world[8] * (world[1] * world[6] - world[2] * world[5]);
      let pi = 0;
      for (const prim of mesh.primitives) {
        pi++;
        if (prim.mode !== undefined && prim.mode !== 4) { warnings.push('三角形以外のプリミティブ（mode ' + prim.mode + '）を無視: ' + (mesh.name || n.mesh)); continue; }
        if (prim.extensions && prim.extensions.KHR_draco_mesh_compression) throw new Error('Draco 圧縮は未対応です。');
        if (prim.attributes.POSITION === undefined) continue;
        const P = readAccessor(prim.attributes.POSITION), pos = new Float32Array(P.array.length);
        for (let k = 0; k < P.count; k++) { const x = P.array[k * 3], y = P.array[k * 3 + 1], z = P.array[k * 3 + 2]; pos[k * 3] = world[0] * x + world[4] * y + world[8] * z + world[12]; pos[k * 3 + 1] = world[1] * x + world[5] * y + world[9] * z + world[13]; pos[k * 3 + 2] = world[2] * x + world[6] * y + world[10] * z + world[14]; }
        let nor = null; if (prim.attributes.NORMAL !== undefined) {
          const N = readAccessor(prim.attributes.NORMAL); nor = new Float32Array(N.array.length);
          for (let k = 0; k < N.count; k++) { const x = N.array[k * 3], y = N.array[k * 3 + 1], z = N.array[k * 3 + 2]; let nx = world[0] * x + world[4] * y + world[8] * z, ny = world[1] * x + world[5] * y + world[9] * z, nz = world[2] * x + world[6] * y + world[10] * z; const l = Math.hypot(nx, ny, nz) || 1; nor[k * 3] = nx / l; nor[k * 3 + 1] = ny / l; nor[k * 3 + 2] = nz / l; }
        }
        let uvs = null; if (prim.attributes.TEXCOORD_0 !== undefined) uvs = Float32Array.from(readAccessor(prim.attributes.TEXCOORD_0).array);
        let colors = null; if (prim.attributes.COLOR_0 !== undefined) { const C = readAccessor(prim.attributes.COLOR_0); colors = new Float32Array(C.count * 3); for (let k = 0; k < C.count; k++) for (let c = 0; c < 3; c++) colors[k * 3 + c] = C.array[k * C.n + c]; }
        let indices; if (prim.indices !== undefined) indices = Uint32Array.from(readAccessor(prim.indices).array); else { indices = new Uint32Array(P.count); for (let k = 0; k < P.count; k++) indices[k] = k; }
        if (det < 0) for (let k = 0; k + 2 < indices.length; k += 3) { const t = indices[k + 1]; indices[k + 1] = indices[k + 2]; indices[k + 2] = t; }
        const geo = new G({ positions: pos, normals: nor || undefined, uvs: uvs || undefined, colors: colors || undefined, indices, name: (mesh.name || n.name || 'mesh') + '#' + pi });
        const mat = await materialFor(prim.material); if (colors) mat.props.vertexColors = true;
        const part = { name: mesh.name || n.name || 'mesh', geometry: geo, material: mat };
        if (clips) {
          const raw = a => a === undefined ? undefined : Float32Array.from(readAccessor(a).array);
          part.node = ni; part.local = new G({ positions: raw(prim.attributes.POSITION), normals: raw(prim.attributes.NORMAL), uvs: uvs || undefined, colors: colors || undefined, indices: prim.indices !== undefined ? Uint32Array.from(readAccessor(prim.indices).array) : indices, name: geo.name + ':local' });
        }
        parts.push(part);
      }
    }
    for (const c of n.children || []) await visit(c, world);
  }
  for (const r of roots) await visit(r, mIdentity());
  if (!parts.length) throw new Error('描画できるメッシュが見つかりませんでした。');
  let anim = null;
  if (clips) {
    const nodes = json.nodes.map(n => n.matrix ? ME().decomposeNodeMatrix(n.matrix) : { position: n.translation || [0, 0, 0], rotation: n.rotation || [0, 0, 0, 1], scale: n.scale || [1, 1, 1] });
    json.nodes.forEach((n, i) => { for (const c of n.children || []) nodes[c].parent = i; });
    anim = { doc: clips, nodes, roots };
  }
  return { name, parts, warnings, anim };
}

export async function parseModelFile(ext, buffer, name) {
  if (ext === 'glb' || ext === 'gltf') return parseGLTF(buffer, { name });
  if (ext === 'obj') {
    const text = new TextDecoder().decode(buffer), geo = new (ME().Geometry)(ME().parseOBJ(text, { name }));
    return { name, parts: [{ name, geometry: geo, material: { name: 'default', props: { color: '#c8ccd4' }, image: null } }], warnings: ['OBJ のマテリアル（.mtl）・グループは未対応です。'] };
  }
  throw new Error('未対応のモデル形式: .' + ext);
}
