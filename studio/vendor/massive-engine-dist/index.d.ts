// MASSIVE ENGINE 3.0 型定義（手書き）
// このファイルは手書き。tools による再生成は無く、上書きされない。
// JSDoc からの declaration emit は dist/types/ へ出力する（npm run types:emit）。ルートのこのファイルは対象外。
// 網羅は「主要 API」まで。内部サブパス（src/*）には互換保証が無い。

export type Vec2 = ArrayLike<number>;
export type Vec3 = ArrayLike<number>;
export type Vec4 = ArrayLike<number>;
export type Quat = ArrayLike<number>;
export type Mat3 = ArrayLike<number>;
export type Mat4 = ArrayLike<number>;
/** P6: Node.position は set(x,y,z) の3引数形と TypedArray.set(arrayLike, offset) の両方を受け付ける。 */
export interface Vec3Array extends Float64Array {
  set(array: ArrayLike<number>, offset?: number): void;
  set(x: number, y: number, z: number): Vec3Array;
}
export type ColorInput = number | string | Vec3;

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  autoStart?: boolean; autoResize?: boolean; pauseWhenHidden?: boolean;
  antialias?: boolean; maxPixelRatio?: number;
  quality?: 'low' | 'medium' | 'high' | 'ultra';
  renderScale?: number; shadows?: boolean;
  controls?: boolean | Record<string, unknown>;
  defaultLights?: boolean; background?: ColorInput;
  keyboard?: boolean; hdr?: boolean;
  postProcessing?: PostProcessOptions;
  backend?: 'auto' | 'webgl2' | 'webgpu' | 'native';
  allowBackendFallback?: boolean;
  onError?: (error: unknown) => void;
  [key: string]: unknown;
}

export interface MaterialOptions {
  name?: string; color?: ColorInput; emissive?: ColorInput;
  opacity?: number; transparent?: boolean; map?: Texture | null;
  vertexColors?: boolean; unlit?: boolean;
  specular?: number; shininess?: number; doubleSided?: boolean;
  depthTest?: boolean; depthWrite?: boolean; alphaTest?: number;
  blending?: 'normal' | 'additive';
  /** P3: true で PBR（metallic-roughness）。既定 false = Blinn-Phong。 */
  pbr?: boolean; metallic?: number; roughness?: number;
  /** P3: 法線マップ。 */
  normalMap?: Texture | null; normalScale?: number;
}

export class Material {
  constructor(options?: MaterialOptions);
  id: number; name: string; color: Float64Array; emissive: Float64Array;
  opacity: number; transparent: boolean; map: Texture | null;
  vertexColors: boolean; unlit: boolean; specular: number; shininess: number;
  doubleSided: boolean; depthTest: boolean; depthWrite: boolean; alphaTest: number;
  blending: 'normal' | 'additive';
  pbr: boolean; metallic: number; roughness: number;
  normalMap: Texture | null; normalScale: number;
  setColor(color: ColorInput): this;
  clone(): Material; dispose(): void;
}

export interface GeometryData {
  name?: string; mode?: 'triangles' | 'lines';
  positions: ArrayLike<number>; normals?: ArrayLike<number> | null;
  uvs?: ArrayLike<number> | null; colors?: ArrayLike<number> | null;
  morph?: ArrayLike<number> | null; tangents?: ArrayLike<number> | null;
  indices?: ArrayLike<number> | null; params?: Record<string, unknown> | null;
}

export class Geometry {
  constructor(data: GeometryData);
  id: number; name: string; mode: 'triangles' | 'lines';
  positions: Float32Array; normals: Float32Array | null; uvs: Float32Array | null;
  colors: Float32Array | null; morph: Float32Array | null; tangents: Float32Array | null;
  indices: Uint16Array | Uint32Array | null; version: number;
  readonly vertexCount: number; readonly indexCount: number; readonly triangleCount: number;
  readonly byteSize: number;
  computeNormals(): Float32Array;
  /** P3: UV・法線から接線（vec4）を計算する。UV が無いと TypeError。 */
  computeTangents(): this;
  applyMatrix(matrix: Mat4): this;
  weldVertices(options?: { precision?: number }): Geometry;
  toNonIndexed(): Geometry;
  flipWinding(options?: { normals?: boolean }): this;
  needsUpdate(options?: { bounds?: boolean }): this;
  dispose(): void;
  static box(width?: number, height?: number, depth?: number): Geometry;
  static sphere(radius?: number, widthSegments?: number, heightSegments?: number): Geometry;
  static plane(width?: number, depth?: number, widthSegments?: number, depthSegments?: number): Geometry;
  static cylinder(radiusTop?: number, radiusBottom?: number, height?: number, radialSegments?: number, caps?: boolean): Geometry;
  static grid(size?: number, divisions?: number): Geometry;
  static torus(radius?: number, tube?: number, radialSegments?: number, tubularSegments?: number): Geometry;
  static cone(radius?: number, height?: number, radialSegments?: number, caps?: boolean): Geometry;
  static capsule(radius?: number, height?: number, capSegments?: number, radialSegments?: number): Geometry;
  static circle(radius?: number, segments?: number): Geometry;
  static ring(innerRadius?: number, outerRadius?: number, segments?: number): Geometry;
}

export interface TextureOptions {
  name?: string; wrapS?: 'repeat' | 'clamp' | 'mirror'; wrapT?: 'repeat' | 'clamp' | 'mirror';
  minFilter?: 'nearest' | 'linear' | 'mipmap'; magFilter?: 'nearest' | 'linear';
  flipY?: boolean; url?: string; params?: Record<string, unknown>;
}
export class Texture {
  constructor(source?: TexImageSource | { data: Uint8Array | Uint8ClampedArray; width: number; height: number } | null, options?: TextureOptions);
  id: number; width: number; height: number; ready: boolean;
  setSource(source: unknown): this; needsUpdate(): this; dispose(): void;
  static fromURL(url: string, options?: TextureOptions): Texture;
  static fromCanvas(canvas: HTMLCanvasElement, options?: TextureOptions): Texture;
  static solid(color?: ColorInput, options?: TextureOptions): Texture;
  static checker(size?: number, cells?: number, colorA?: ColorInput, colorB?: ColorInput, options?: TextureOptions): Texture;
}

export class Node {
  constructor(name?: string);
  id: number; name: string; type: string;
  parent: Node | null; children: Node[];
  position: Vec3Array; quaternion: Float64Array; scale: Float64Array;
  visible: boolean; static: boolean;
  add(...nodes: Node[]): this;
  remove(...nodes: Node[]): this;
  removeFromParent(): this;
  markDirty(): this;
  setPosition(x: number, y: number, z: number): this;
  setScale(x: number, y?: number, z?: number): this;
  setRotationEuler(x: number, y: number, z: number): this;
  setQuaternion(x: number, y: number, z: number, w: number): this;
  lookAt(x: number | Vec3, y?: number | Vec3, z?: number): this;
  updateWorldMatrix(): Mat4;
  traverse(fn: (node: Node) => void): this;
}
export class Group extends Node { constructor(name?: string); }
export class Scene extends Group { background: Float64Array; fog: unknown; environment: EnvironmentMap | null; }
export class Mesh extends Node { constructor(geometry: Geometry, material?: Material, options?: { castShadow?: boolean; receiveShadow?: boolean; name?: string }); geometry: Geometry; material: Material; castShadow: boolean; receiveShadow: boolean; }
export class InstancedMesh extends Node { constructor(geometry: Geometry, material: Material, capacity: number); count: number; readonly capacity: number; setMatrixAt(index: number, matrix: Mat4): this; setPositionAt(index: number, x: number, y: number, z: number): this; markInstancesDirty(lo?: number, hi?: number): this; }
export class Light extends Node { color: Float64Array; intensity: number; }
export class AmbientLight extends Light { constructor(color?: ColorInput, intensity?: number); }
export class DirectionalLight extends Light { constructor(color?: ColorInput, intensity?: number, options?: { direction?: Vec3 }); direction: Float64Array; castShadow: boolean; }
export class PointLight extends Light { constructor(color?: ColorInput, intensity?: number, options?: { range?: number }); range: number; }
export class Camera extends Node { fov: number; near: number; far: number; setPosition(x: number, y: number, z: number): this; lookAt(x: number | Vec3, y?: number, z?: number): this; }
export class PerspectiveCamera extends Camera { constructor(fov?: number, near?: number, far?: number); }
export class OrthographicCamera extends Camera { constructor(size?: number, near?: number, far?: number); }
export function createGridHelper(size?: number, divisions?: number): Geometry;

export interface PostProcessOptions { enabled?: boolean; resolutionScale?: number; effects?: Record<string, Record<string, unknown>>; }
export class PostProcessPipeline {
  constructor(options?: PostProcessOptions);
  enabled: boolean; resolutionScale: number; revision: number;
  setEnabled(enabled: boolean): this;
  setEffect(name: 'posterize' | 'dithering' | 'outline' | 'pixelation' | 'toneMapping' | 'bloom', options?: Record<string, unknown>): this;
  registerShader(name: string, fragmentBody: string, uniforms?: Record<string, unknown>): this;
  readonly active: boolean;
}
export type ToneMapMode = 'aces' | 'reinhard' | 'filmic';
export function toneMapRGB(rgb: Vec3, mode?: ToneMapMode, exposure?: number): number[];

export interface Stats { fps: number; drawCalls: number; triangles: number; [key: string]: unknown; }

export class Engine {
  constructor(options: EngineOptions);
  readonly canvas: HTMLCanvasElement;
  readonly scene: Scene; camera: Camera; renderer: WebGL2Renderer | WebGPURenderer;
  postProcessing: PostProcessPipeline; hdr: boolean;
  physics: PhysicsWorld | null; rigid: RigidBodyWorld | null; world: GameWorld;
  fluids: FluidSimulationManager; softBodies: SoftBodyManager; gpuPhysics: GPUPhysicsManager;
  particles: ParticleManager; culling: CullingManager; skinning: SkinningManager;
  advanced: AdvancedRenderingManager; physicsSimulation: PhysicsSimulation;
  add(...nodes: Node[]): this;
  remove(...nodes: Node[]): this;
  addBox(options?: Record<string, unknown>): Mesh;
  addSphere(options?: Record<string, unknown>): Mesh;
  addPlane(options?: Record<string, unknown>): Mesh;
  addCylinder(options?: Record<string, unknown>): Mesh;
  addDefaultLights(): this;
  setBackground(color: ColorInput): this;
  setEnvironment(env: EnvironmentMap | null): this;
  setCamera(camera: Camera): this;
  start(): this; stop(): this; resume(): this;
  resize(): void; renderOnce(): boolean;
  capture(): Uint8Array;
  getStats(): Stats;
  initialize(): Promise<this>;
  dispose(): void; disposeAsync(): Promise<void>;
}
export function create(options: EngineOptions): Engine;
export function isSupported(): boolean;

export class MassiveEngineError extends Error { constructor(message: string, code?: string, cause?: unknown); code: string; }
export class Emitter { on(name: string, fn: (...args: any[]) => void): this; off(name: string, fn: (...args: any[]) => void): this; emit(name: string, ...args: any[]): boolean; }
export class Pool<T = unknown> { constructor(factory: () => T, options?: Record<string, unknown>); acquire(): T; release(item: T): boolean; }
export class JobQueue { constructor(options?: Record<string, unknown>); add(job: unknown): void; }
export class RingStat { constructor(capacity?: number); push(value: number): void; readonly max: number; readonly p99: number; readonly mean: number; }
export class Profiler { constructor(options?: Record<string, unknown>); gauge(name: string, value: number, options?: Record<string, unknown>): void; unsupported(name: string, reason: string): void; beginFrame(name?: string): void; endFrame(): void; }

export const mat4: { create(): Float64Array; multiply(out: Mat4, a: Mat4, b: Mat4): Mat4; invert(out: Mat4, a: Mat4): Mat4 | null; [key: string]: (...args: any[]) => any; };
export const quat: { create(): Float64Array; fromEuler(out: Quat, x: number, y: number, z: number): Quat; [key: string]: (...args: any[]) => any; };
export const vec3: { create(): Float64Array; [key: string]: (...args: any[]) => any; };
export class Frustum { constructor(); setFromMatrix(matrix: Mat4): this; intersectsAABB(min: Vec3, max: Vec3): boolean; }

export class PhysicsWorld { constructor(options?: Record<string, unknown>); addBody(options?: Record<string, unknown>): number; step(dt: number): void; dispose(): void; }
export class RigidBodyWorld {
  constructor(options?: Record<string, unknown>);
  addBody(options: Record<string, unknown>): number;
  removeBody(handle: number): boolean;
  step(dt: number): this;
  getPosition(handle: number, out?: number[]): number[] | null;
  getOrientation(handle: number, out?: number[]): number[] | null;
  getLinearVelocity(handle: number, out?: number[]): number[] | null;
  getAngularVelocity(handle: number, out?: number[]): number[] | null;
  applyForce(handle: number, x: number, y: number, z: number): boolean;
  applyImpulse(handle: number, x: number, y: number, z: number): boolean;
  wakeUp(handle: number): boolean; sleep(handle: number): boolean; isSleeping(handle: number): boolean;
  forEachContact(fn: (a: number, b: number, info: { nx: number; ny: number; nz: number; count: number; points: Array<{ x: number; y: number; z: number; depth: number; normalImpulse: number }> }) => void): void;
  getStats(): Record<string, unknown>;
  dispose(): void;
}
export class CollisionWorld { constructor(options?: Record<string, unknown>); addBody(options?: Record<string, unknown>): number; step(dt: number): void; dispose(): void; }

export class Game {
  constructor(options: Record<string, unknown>);
  engine: Engine; rigid: RigidBodyWorld; objects: GameObjects;
  createStreamingWorld(options?: Record<string, unknown>): StreamingWorld;
  onUpdate(fn: (dt: number) => void): () => void;
  onFixedUpdate(fn: (dt: number) => void): () => void;
  onRender(fn: () => void): () => void;
  start(): this; stop(): this; pause(): this; resume(): this;
  dispose(): void;
}
export class GameWorld { createEntity(...args: any[]): number; addSystem(system: { update(dt: number): void }): this; }
export class GameObjects { prop(options: Record<string, unknown>): number; getPosition(handle: number): number[]; pullPhysics(): void; }
export class StreamingWorld {
  constructor(game: Game, options?: Record<string, unknown>);
  setCenter(center: Vec3 | { x: number; y: number; z: number } | number, y?: number, z?: number): this;
  update(options?: { budgetMs?: number; force?: boolean; dt?: number }): this;
  flush(): this;
  getChunk(cx: number, cz: number): unknown | null;
  isChunkLoaded(cx: number, cz: number): boolean;
  getStats(): Record<string, unknown>;
  dispose(): void;
}

export class SoftBody {
  constructor(backend: unknown, options: { geometry: Geometry; material?: Record<string, unknown>; iterations?: number; substeps?: number; [key: string]: unknown });
  enableGPU(options?: { sphereCollider?: unknown; groundY?: number | null }): Promise<'cpu' | 'gpu'>;
  disableGPU(): this;
  step(dt: number): number;
  pin(indices: number[]): this;
  addCollider(collider: Record<string, unknown>): this;
  syncGeometry(): this;
  syncGeometryGPU(): Promise<this>;
  dispose(): void;
}
export class SoftBodyManager { create(config: Record<string, unknown>): SoftBody; step(dt: number): this; readonly effectiveMode: string; readonly gpuSupported: boolean; }
export class FluidWorld {
  constructor(engineOrNull: { renderer?: unknown } | null, options?: Record<string, unknown>);
  readonly count: number; readonly capacity: number;
  readonly positions: Float32Array; readonly velocities: Float32Array; readonly densities: Float32Array;
  addParticle(options?: { position?: Vec3; velocity?: Vec3 }): number;
  removeParticle(index: number): number;
  clearParticles(): this;
  addBoundary(boundary: Record<string, unknown>): this;
  addEmitter(emitter: Record<string, unknown>): this;
  step(dt: number): number;
  stepAsync(dt: number): Promise<number>;
  enableGPU(options?: Record<string, unknown>): Promise<'cpu' | 'gpu'>;
  disableGPU(): this;
  syncInstances(instancedMesh?: InstancedMesh): number;
  statsSnapshot(): Record<string, unknown>;
  dispose(): void;
}
export class FluidSimulationManager { create(config?: Record<string, unknown>): FluidWorld; step(dt: number): this; readonly effectiveMode: string; readonly gpuSupported: boolean; }

export class PhysicsSimulation {
  constructor(engine: Engine);
  attach(system: 'rigid' | 'softBody' | 'particle' | 'fluid', object: unknown): this;
  detach(system: 'rigid' | 'softBody' | 'particle' | 'fluid', object: unknown): boolean;
  step(dt: number): number;
  stepAsync(dt: number): Promise<number>;
  setMode(mode: 'auto' | 'gpu' | 'cpu'): this;
  setEnabled(system: string, enabled: boolean): this;
  stats(): Record<string, unknown>;
  dispose(): boolean;
}

export class GPUParticleSystem { play(): this; pause(): this; stop(): this; reset(): this; burst(count?: number): this; dispose(): void; }
export class ParticleManager { create(options?: Record<string, unknown>): Promise<GPUParticleSystem>; }
export class CullingManager { setMode(mode: 'disabled' | 'cpu' | 'gpu' | 'auto'): this; setOcclusionMode(mode: 'off' | 'cpu' | 'gpu' | 'auto'): this; }
export class SkinningManager { create(options: Record<string, unknown>): Promise<unknown>; }
export class AdvancedRenderingManager { [key: string]: unknown; }
export class GPUPhysicsManager { create(options?: Record<string, unknown>): Promise<GPUPhysicsWorld>; }
export class GPUPhysicsWorld {
  addBody(options?: Record<string, unknown>): number;
  addRigidBody(options?: Record<string, unknown>): unknown;
  stepAsync(dt: number): Promise<unknown>;
  readState(): Promise<Float32Array>;
  dispose(): void;
}
export const GPU_PHYSICS_STRIDE: number;
export const GPU_PHYSICS_FLOATS: number;
export function inverseInertiaWorld(q: Quat, invInertiaDiag: Vec3, v: Vec3, out?: number[]): number[];

export interface HDRDocument { width: number; height: number; data: Float32Array; rgbe: Uint8Array; exposure?: number; gamma?: number; }
export function parseHDR(data: string | ArrayBuffer | ArrayBufferView): HDRDocument;

export interface GLTFDocument {
  json: Record<string, unknown>; scene: number; scenes: unknown[];
  nodes: Array<{ index: number; name: string; parent: number | null; matrix: number[]; localMatrix: number[]; mesh: number | null; skin: number | null }>;
  meshes: Array<{ name: string; node: number; nodeName: string; matrix: number[]; skin: number | null; primitives: Array<{ geometry: GeometryData; joints: Uint32Array | null; weights: Float32Array | null; material: number | null; mode: number; attributes: string[] }> }>;
  materials: Array<Record<string, any>>;
  images: Array<{ index: number; name: string; mimeType: string | null; uri: string | null; bufferView: number | null; bytes: Uint8Array | null }>;
  textures: Array<{ index: number; name: string; source: number | null; sampler: number | null; options: TextureOptions }>;
  samplers: TextureOptions[];
  animationClips: Array<{ name: string; duration: number; tracks: Array<{ bone: string; node: number; position?: Array<{ time: number; value: number[]; step?: boolean }>; rotation?: Array<{ time: number; value: number[]; step?: boolean }>; scale?: Array<{ time: number; value: number[]; step?: boolean }> }> }>;
  skins: unknown[]; skinDefinitions: unknown[]; warnings: string[];
}
export function parseGLB(data: ArrayBuffer | ArrayBufferView): { json: Record<string, any>; bin: Uint8Array | null };
export function parseGLTF(json: Record<string, any> | string, bin?: Uint8Array | ArrayBuffer | null, options?: { buffers?: unknown; applyTransforms?: boolean; scene?: number | null }): GLTFDocument;
export function gltfMaterialToOptions(material?: Record<string, any>, options?: { pbr?: boolean; textureResolver?: ((textureIndex: number, texCoord: number) => unknown) | null }): MaterialOptions & { metallic: number; roughness: number; textureRefs: Record<string, unknown> };
export function gltfSkinToSkeleton(json: Record<string, any>, skinIndex?: number, options?: { bonePrefix?: string }): { skeleton: Skeleton; root: Node; joints: unknown[]; jointNodes: number[]; inverseBindMatrices: number | null };
export function samplerOptions(sampler?: Record<string, any>): TextureOptions;
export function decomposeNodeMatrix(matrix: Mat4): { position: number[]; rotation: number[]; scale: number[] };
export class GLTFAnimationPlayer {
  constructor(doc: GLTFDocument, options?: { resolveNode?: ((nodeIndex: number, nodeName: string) => Node | null) | null; loop?: 'repeat' | 'once' | 'pingpong' });
  readonly animations: string[];
  play(name: string): this;
  update(dt: number): this;
  pause(): this; resume(): this; stop(): this;
  readonly current: unknown; readonly time: number; readonly skippedTracks: number;
}
export class Skeleton { constructor(root: Node); bones: Node[]; bindMesh(mesh: unknown, options?: Record<string, unknown>): unknown; solveIK(...args: any[]): unknown; }
export class SkeletalAnimator { constructor(skeleton: Skeleton); update(dt: number): void; }

export class EnvironmentMap {
  constructor(hdr: { width: number; height: number; data?: Float32Array; rgbe?: Uint8Array }, options?: { intensity?: number; name?: string });
  readonly width: number; readonly height: number; readonly mipCount: number;
  readonly sh: Float32Array; readonly rgbe: Uint8Array; readonly texture: Texture;
  lodForRoughness(roughness: number): number;
  dispose(): void;
}
export function shBasis(x: number, y: number, z: number, out?: Float64Array): Float64Array;
export function shIrradiance(coeffs: Float32Array, n: Vec3): number[];
export function encodeRGBE(r: number, g: number, b: number, out?: Uint8Array): Uint8Array;
export function decodeRGBE(r: number, g: number, b: number, e: number): number[];

export class WebGL2Renderer { readonly stats: Record<string, unknown>; readonly gl: WebGL2RenderingContext; hdrSupported: boolean; hdrFallbackReason: string | null; capture?: () => Uint8Array; }
export class WebGPURenderer { readonly stats: Record<string, unknown>; readonly device: GPUDevice | null; }
