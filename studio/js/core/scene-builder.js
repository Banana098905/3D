/*
 * SceneInstance: Studio のシーンデータ（document.js）を MASSIVE ENGINE のノードへ展開する。
 * 編集ビューポート（mode:'edit'）と実行（mode:'play'）で同じコードを使い、見た目の一致を保証する。
 *
 *  entity ──► Group（Transform・親子）
 *               └─ 内容ノード: Mesh / InstancedMesh(Scatter) / DirectionalLight / PointLight
 *  各ノードの userData.studioId にエンティティ ID を持つ（ピッキング用）。
 *
 * 差分更新: syncStructure()（追加・削除・親子）/ syncTransform(id) / syncVisibility(id) / rebuildEntity(id)。
 */
import { ME } from './engine-loader.js?v=2026-12-30-bootfix2';
import { primitiveGeometry, wireGeometry } from './primitives.js?v=2026-12-30-bootfix2';
import { eulerToQuat, mCompose, mDecompose } from './mathx.js?v=2026-12-30-bootfix2';
import { worldMatrix, defaultMaterialProps } from './document.js?v=2026-12-30-bootfix2';
import { buildScatter } from './scatter.js?v=2026-12-30-bootfix2';
import { normalizeTerrainComponent, terrainGeometryData } from './terrain-patch.js?v=2026-12-30-bootfix2';
import { normalizeFogVolume } from './sky-cloud-rain.js?v=2026-12-30-bootfix2';

const scaleHex = (hex, k) => { const n = parseInt(String(hex || '#000000').replace('#', ''), 16); if (!Number.isFinite(n)) return [0, 0, 0]; return [Math.min(1, ((n >> 16) & 255) / 255 * k), Math.min(1, ((n >> 8) & 255) / 255 * k), Math.min(1, (n & 255) / 255 * k)]; };

export class SceneInstance {
  /**
   * @param {{engine:any, scene:object, assets:any, mode?:'edit'|'play', wireframe?:boolean, heightAt?:Function, onWarn?:Function}} o
   */
  constructor(o) {
    this.engine = o.engine; this.doc = o.scene; this.assets = o.assets; this.mode = o.mode || 'edit'; this.wireframe = !!o.wireframe;
    this.heightAt = o.heightAt || null; this.onWarn = o.onWarn || (() => {});
    const { Group } = ME();
    this.root = new Group('SceneRoot'); this.root.userData.studioRoot = true;
    this.nodes = new Map(); this.content = new Map(); this.disposed = false; this._lightWarned = false;
    this.engine.scene.add(this.root);
  }

  /* ---------------- 構築 ---------------- */
  build() { this.syncStructure(); return this; }

  syncStructure() {
    const doc = this.doc;
    for (const id of Array.from(this.nodes.keys())) if (!doc.entities[id]) this._destroy(id);
    const visit = (id, parentNode) => {
      const e = doc.entities[id]; if (!e) return;
      let g = this.nodes.get(id);
      if (!g) { g = this._create(e); }
      if (g.parent !== parentNode) parentNode.add(g);
      this.syncTransform(id); g.visible = e.visible !== false;
      for (const c of e.children) visit(c, g);
    };
    for (const r of doc.roots) visit(r, this.root);
    this._countLights();
  }

  _create(e) {
    const { Group } = ME(); const g = new Group(e.name); g.userData.studioId = e.id; this.nodes.set(e.id, g);
    this._makeContent(e, g); return g;
  }
  _clearContent(id) {
    const list = this.content.get(id); if (!list) return;
    for (const n of list) { n.removeFromParent(); if (n.userData.disposeContent) { try { n.userData.disposeContent(); } catch (_) { /* 破棄失敗で落とさない */ } } if (n.type === 'InstancedMesh' && n._gpuReset) n._gpuReset(); /* 共有ジオメトリは破棄しない */ }
    this.content.delete(id);
  }
  _destroy(id) {
    this._clearContent(id); const g = this.nodes.get(id);
    if (g) g.removeFromParent(); // 子エンティティのノードも doc 側から消えていれば同じループで destroy される
    this.nodes.delete(id);
  }
  rebuildEntity(id) {
    const e = this.doc.entities[id], g = this.nodes.get(id); if (!e || !g) return;
    this._clearContent(id); g.name = e.name; this._makeContent(e, g); this._countLights();
  }
  getNode(id) { return this.nodes.get(id) || null; }
  nodeOfEntity(id) { return this.nodes.get(id) || null; }
  contentNodes(id) { return this.content.get(id) || []; }

  /* ---------------- 内容 ---------------- */
  _materialOptions(e) {
    const C = e.components.Material; let props = null;
    if (C) props = C.asset ? this.assets.materialProps(C.asset) : C.props;
    return Object.assign(defaultMaterialProps(), props || {});
  }
  _makeMaterial(props) {
    const ME_ = ME(), { Material } = ME_; const tex = props.map ? this.assets.texture(props.map) : null;
    // 段階3: ガラス・鏡はエンジンの surface マテリアル（屈折・平面反射）
    if (props.surfaceType === 'glass' && ME_.createGlassMaterial) return ME_.createGlassMaterial(props.glass || {}, { opacity: props.opacity });
    if (props.surfaceType === 'mirror' && ME_.createMirrorMaterial) return ME_.createMirrorMaterial(props.mirror || {}, { opacity: props.opacity });
    const ei = props.emissiveIntensity === undefined ? 1 : props.emissiveIntensity;
    const emissive = ei === 1 ? props.emissive : scaleHex(props.emissive, ei);
    return new Material({ color: props.color, emissive, opacity: props.opacity, map: tex, pbr: !!props.pbr, metallic: props.metallic, roughness: props.roughness, normalMap: props.normalMap ? this.assets.texture(props.normalMap) : null, normalScale: props.normalScale === undefined ? 1 : props.normalScale, unlit: !!props.unlit, specular: props.specular, shininess: props.shininess, doubleSided: !!props.doubleSided, alphaTest: props.alphaTest || 0, blending: props.blending === 'additive' ? 'additive' : 'normal', vertexColors: !!props.vertexColors });
  }
  _partMaterial(part, pbr = false) {
    const { Material, Texture } = ME(), m = part.material, p = Object.assign(defaultMaterialProps(), m.props);
    if (m.image && !m._tex) m._tex = new Texture(m.image, { name: m.name, flipY: false });
    if (m.normalImage && !m._ntex) m._ntex = new Texture(m.normalImage, { name: m.name + ':normal', flipY: false });
    const extra = pbr ? { pbr: true, metallic: p.metallic, roughness: p.roughness, normalMap: m._ntex || null } : {};
    return new Material({ ...extra, color: p.color, emissive: p.emissive, opacity: p.opacity, map: m._tex || null, unlit: !!p.unlit, specular: p.specular, shininess: p.shininess, doubleSided: !!p.doubleSided, alphaTest: p.alphaTest || 0, vertexColors: !!p.vertexColors });
  }
  _add(id, g, node) { node.userData.studioId = id; node.userData.studioContent = true; g.add(node); let l = this.content.get(id); if (!l) this.content.set(id, l = []); l.push(node); return node; }

  _addMesh(id, g, geo, material, M, name) {
    const { Mesh } = ME();
    if (this.wireframe && geo.mode === 'triangles') {
      const w = wireGeometry(geo);
      if (w) {
        const pick = this._add(id, g, new Mesh(geo, new (ME().Material)({ color: 0xffffff, opacity: 0, transparent: true, depthWrite: false }), { name: name + '(pick)', frustumCulled: true }));
        pick.userData.invisiblePick = true;
        const col = material.color, lm = new (ME().Material)({ color: [col[0], col[1], col[2]], unlit: true });
        const lines = this._add(id, g, new Mesh(w, lm, { name: name + '(wire)' })); lines.userData.noPick = true; return pick;
      }
    }
    return this._add(id, g, new Mesh(geo, material, { name, castShadow: M ? M.castShadow !== false : true, receiveShadow: M ? M.receiveShadow !== false : true }));
  }

  _addAnimatedModel(e, g, model, props, M) {
    const { Group, Mesh, GLTFAnimationPlayer } = ME(), { doc, nodes, roots } = model.anim, holder = this._add(e.id, g, new Group(model.name));
    const groups = nodes.map(n => { const o = new Group(); o.position.set(...n.position); o.setQuaternion(...n.rotation); o.setScale(...n.scale); o.userData.studioId = e.id; return o; });
    nodes.forEach((n, i) => { if (n.parent !== undefined) groups[n.parent].add(groups[i]); });
    for (const r of roots) holder.add(groups[r]);
    for (const part of model.parts) {
      const mesh = new Mesh(part.local, props ? this._makeMaterial(props) : this._partMaterial(part, !!M.gltfPBR), { name: part.name, castShadow: M.castShadow !== false, receiveShadow: M.receiveShadow !== false });
      mesh.userData.studioId = e.id; groups[part.node].add(mesh);
    }
    const player = new GLTFAnimationPlayer(doc, { resolveNode: i => groups[i] }); player.play(doc.animationClips[0].name); holder.userData.anim = player;
  }

  /** Play 中だけ呼ぶ（編集中は初期姿勢のまま）。 */
  updateAnimations(dt) { for (const list of this.content.values()) for (const n of list) if (n.userData.anim) n.userData.anim.update(dt); }

  _makeContent(e, g) {
    const C = e.components, M = C.Mesh, L = C.Light, ME_ = ME();
    if (C.Terrain) {
      // 置ける地形: 高さ格子から形と頂点色を作る。Material があれば色味として掛かる（頂点色は常に有効）。
      const geo = new ME_.Geometry(terrainGeometryData(normalizeTerrainComponent(C.Terrain)));
      const props = Object.assign(this._materialOptions(e), { vertexColors: true });
      if (!C.Material) props.color = '#ffffff';
      this._addMesh(e.id, g, geo, this._makeMaterial(props), M, e.name);
      const terr = normalizeTerrainComponent(C.Terrain);
      if (terr.water && terr.water.enabled) {
        const wgeo = ME_.Geometry.plane(terr.size, terr.size, 1, 1);
        const wmat = new ME_.Material({ color: terr.water.color, opacity: terr.water.opacity, transparent: terr.water.opacity < 1, specular: 0.6, shininess: 90, doubleSided: true });
        const wmesh = this._add(e.id, g, new ME_.Mesh(wgeo, wmat, { name: e.name + ' 水面', castShadow: false, receiveShadow: false }));
        wmesh.setPosition(0, terr.water.level, 0); wmesh.renderOrder = 500;
      }
    }
    if (M) {
      const props = this._materialOptions(e);
      if (M.primitive === 'model') {
        const model = M.asset ? this.assets.modelSync(M.asset) : null;
        if (!model) {
          if (M.asset && this.assets.get(M.asset)) this.assets.model(M.asset).then(() => { if (!this.disposed && this.nodes.get(e.id) === g) this.rebuildEntity(e.id); }, err => this.onWarn('モデルを読み込めません (' + e.name + '): ' + err.message));
          else this.onWarn('「' + e.name + '」のモデルアセットが見つかりません。');
        } else if (model.anim) this._addAnimatedModel(e, g, model, C.Material ? props : null, M);
        else for (const part of model.parts) {
          const mat = C.Material ? this._makeMaterial(props) : this._partMaterial(part, !!M.gltfPBR);
          this._addMesh(e.id, g, part.geometry, mat, M, part.name);
        }
      } else {
        const geo = primitiveGeometry(M.primitive, M.params);
        if (C.Scatter) this._makeScatter(e, g, geo, this._makeMaterial(props), M);
        else this._addMesh(e.id, g, geo, this._makeMaterial(props), M, e.name);
      }
    }
    if (M && M.primitive === 'model' && C.Scatter) this.onWarn('Scatter はプリミティブメッシュのみ対応です（「' + e.name + '」）。');
    if (C.FogVolume) this._makeFogVolume(e, g, C.FogVolume);
    if (L) {
      const col = L.color;
      if (L.kind === 'directional') {
        const l = new ME_.DirectionalLight(col, L.intensity, { castShadow: !!L.castShadow, shadow: { mapSize: Math.min(2048, Math.max(256, L.shadowMapSize || 1024)), extent: L.shadowExtent, bias: L.shadowBias, normalBias: L.shadowNormalBias, cascades: Math.min(4, Math.max(1, L.cascades || 1)) } });
        l.userData.dirLight = true; this._add(e.id, g, l); this.syncLightDirection(e.id);
      } else if (L.kind === 'spot') {
        const l = new ME_.SpotLight(col, L.intensity, Math.max(0.1, L.range), { angle: L.angle === undefined ? 35 : L.angle, penumbra: L.penumbra === undefined ? 0.3 : L.penumbra, castShadow: !!L.castShadow });
        l.userData.dirLight = true; this._add(e.id, g, l); this.syncLightDirection(e.id);
      } else { const l = new ME_.PointLight(col, L.intensity, L.range); l.castShadow = !!L.castShadow; this._add(e.id, g, l); }
    }
  }

  /**
   * 局所霧（FogVolume）: 場所を指定して置ける霧の塊。大きさは entity の scale。
   * エンジンに LocalFogVolume があれば使い、無ければ入れ子シェル
   * （球/箱・半透明・depthWrite なし）で自前に描く。外側シェルは選択できる
   * （noPick にしない）。内側シェルは中の物を選ぶ邪魔をしないよう noPick。
   */
  _makeFogVolume(e, g, raw) {
    const C = normalizeFogVolume(raw), ME_ = ME();
    if (typeof ME_.LocalFogVolume === 'function') {
      try {
        const opts = { shape: C.shape, density: C.density, color: C.color, softness: C.softness };
        let inst;
        try { inst = new ME_.LocalFogVolume(opts); } catch (_) { inst = new ME_.LocalFogVolume(this.engine.scene, opts); }
        const node = inst && (inst.mesh || (inst.userData && inst.add ? inst : null));
        if (node) {
          node.castShadow = false; node.receiveShadow = false;
          if (node.userData) node.userData.noPick = false;
          this._add(e.id, g, node);
          node.userData.fogVolume = inst;
          if (inst.dispose) node.userData.disposeContent = () => inst.dispose();
          return;
        }
        if (inst && inst.dispose) inst.dispose();
      } catch (err) { this.onWarn('局所霧: ' + err.message + '（シェル表示で続けます）'); }
    }
    const { Mesh, Material } = ME_;
    const geo = primitiveGeometry(C.shape === 'box' ? 'cube' : 'sphere', { segments: 24 });
    const shells = [1, 0.78, 0.56, 0.34];
    shells.forEach((scale, i) => {
      // 外側ほど薄く、内側ほど濃く。softness が大きいほど全体が薄く広がる。
      const t = shells.length > 1 ? i / (shells.length - 1) : 1;
      const opacity = Math.min(0.85, C.density * 0.3 * (0.35 + 0.65 * t) * (1 - C.softness * 0.35));
      const mat = new Material({ color: C.color, opacity, transparent: true, depthWrite: false, unlit: true, doubleSided: true });
      const node = new Mesh(geo, mat, { name: e.name + '(fog)', castShadow: false, receiveShadow: false });
      node.setScale(scale, scale, scale);
      node.renderOrder = 900 + i;
      if (i > 0) node.userData.noPick = true;
      this._add(e.id, g, node);
    });
  }

  _makeScatter(e, g, geo, mat, M) {
    const sc = e.components.Scatter, W = worldMatrix(this.doc, e.id);
    const data = buildScatter(sc, W, this.heightAt);
    const im = new (ME().InstancedMesh)(geo, mat, { capacity: Math.max(1, data.count), dynamic: false, castShadow: M.castShadow !== false, receiveShadow: M.receiveShadow !== false, maxDistance: sc.maxDistance > 0 ? sc.maxDistance : Infinity, name: e.name + '(scatter)' });
    im.setCount(data.count); im.matrices.set(data.matrices.subarray(0, data.count * 16)); im.colors.set(data.colors.subarray(0, data.count * 4)); im.markInstancesDirty(0, data.count);
    im.userData.scatterCount = data.count; this._add(e.id, g, im);
  }

  /* ---------------- 差分更新 ---------------- */
  syncTransform(id) {
    const e = this.doc.entities[id], g = this.nodes.get(id); if (!e || !g) return;
    const q = eulerToQuat(e.rotation);
    g.setPosition(e.position[0], e.position[1], e.position[2]); g.setQuaternion(q[0], q[1], q[2], q[3]); g.setScale(e.scale[0], e.scale[1], e.scale[2]);
    if (e.components.Light && e.components.Light.kind !== 'point') this.syncLightDirection(id);
    for (const c of e.children) if (this.doc.entities[c] && this.doc.entities[c].components.Light) this.syncLightDirection(c);
  }
  syncVisibility(id) { const e = this.doc.entities[id], g = this.nodes.get(id); if (e && g) g.visible = e.visible !== false; }
  /** 方向光の向き = エンティティのワールド -Z 方向。 */
  syncLightDirection(id) {
    const g = this.nodes.get(id); if (!g) return; const list = this.content.get(id); if (!list) return;
    const l = list.find(n => n.userData.dirLight); if (!l) return;
    const m = g.updateWorldMatrix(); let x = -m[8], y = -m[9], z = -m[10]; const len = Math.hypot(x, y, z) || 1;
    l.direction[0] = x / len; l.direction[1] = y / len; l.direction[2] = z / len;
  }
  syncAllLights() { for (const id of this.nodes.keys()) { const e = this.doc.entities[id]; if (e && e.components.Light && e.components.Light.kind !== 'point') this.syncLightDirection(id); } }
  setWireframe(on) { if (this.wireframe === on) return; this.wireframe = on; for (const id of Array.from(this.nodes.keys())) { const e = this.doc.entities[id]; if (e && (e.components.Mesh || e.components.Terrain)) this.rebuildEntity(id); } }
  setLightsEnabled(on) { for (const [id, list] of this.content) for (const n of list) if (n.type === 'DirectionalLight' || n.type === 'PointLight' || n.type === 'SpotLight') n.visible = on; }
  _countLights() {
    let d = 0, p = 0, sp = 0; for (const e of Object.values(this.doc.entities)) { const L = e.components.Light; if (L && e.visible) { if (L.kind === 'directional') d++; else if (L.kind === 'spot') sp++; else p++; } }
    if ((d > 2 || p > 8 || sp > 4) && !this._lightWarned) { this._lightWarned = true; this.onWarn('エンジンの上限（方向光 2 灯・点光源 8 灯・スポット 4 灯）を超えています。超過分は近い順に採用され、残りは無視されます。'); }
    if (d <= 2 && p <= 8 && sp <= 4) this._lightWarned = false;
  }

  /* ---------------- 問い合わせ ---------------- */
  /** エンティティのローカル空間での境界ボックス { min, max }。形が無ければ null。 */
  localBounds(id) {
    const list = this.content.get(id); let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], any = false;
    if (list) for (const n of list) {
      if (!n.geometry || n.userData.noPick) continue; const b = n.geometry.bounds; if (!b) continue;
      if (n.type === 'InstancedMesh') { const e = this.doc.entities[id], sc = e.components.Scatter; const hx = (sc.size[0] || 10) / 2, hz = (sc.size[1] !== undefined ? sc.size[1] : sc.size[0]) / 2; min = [Math.min(min[0], -hx), Math.min(min[1], b.min[1]), Math.min(min[2], -hz)]; max = [Math.max(max[0], hx), Math.max(max[1], b.max[1] + 2), Math.max(max[2], hz)]; any = true; continue; }
      for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b.min[k]); max[k] = Math.max(max[k], b.max[k]); } any = true;
    }
    return any ? { min, max } : null;
  }
  entityIdFromNode(node) {
    for (let n = node; n; n = n.parent) if (n.userData && n.userData.studioId) return n.userData.studioId;
    return null;
  }
  /** ワールド行列（エンジン側の最新値）→ { p, q, s } */
  worldTRS(id) { const g = this.nodes.get(id); if (!g) return null; return mDecompose(Array.from(g.updateWorldMatrix())); }

  dispose() {
    this.disposed = true;
    for (const id of Array.from(this.content.keys())) this._clearContent(id);
    this.root.removeFromParent(); this.nodes.clear();
  }
}

export { mCompose };
