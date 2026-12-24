/**
 * ECO-01B 试点生态层：把确定性植株规则接到真实游戏场景。
 *
 * 生命周期约定（与 ECO-01A 的 AssetStore/layer 保持一致）：
 * - 规则身份使用解析地形（ruleHeightAt），渲染贴地用实时 GroundSampler 高程；
 *   地形 LOD 变化只更新位置，不改变物种/数量/朝向。
 * - 每个 species+LOD+材质一个 InstancedMesh，几何/材质由 AssetStore 共享。
 * - pending 预留带 generation：取消/销毁/区域退出后的迟到结果只归还引用。
 * - readyState 区分 loading / partial / ready / degraded；失败资产有程序化替身。
 * - LOD 目标未就绪时保留上一档可用 LOD，避免植株瞬间消失。
 */
import {
  BufferGeometry,
  Color,
  ConeGeometry,
  DodecahedronGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { add, distance, dot, normalize, scale, sub, type Vec3 } from '../../core/vec3.ts';
import { type BodyShape, surfacePoint } from '../../planet/shape.ts';
import { AssetStore, type AssetHandle } from './assetStore.ts';
import { GlbLoader, type GlbBatch, type LoadedGlb } from './glbAsset.ts';
import { PILOT_BY_KEY, pilotKey } from './pilotCatalog.ts';
import {
  chooseLod,
  containsDir,
  generatePilot,
  localSlope,
  minRadiusOf,
  PILOT_MANIFEST,
  pilotEntryPose,
  projectedPixels,
  pilotSuppressWeightForRadius,
  tangentBasis,
  PILOT_COVER_BLADES,
  PILOT_COVER_SEGMENTS,
  PILOT_COVER_TRIANGLES_PER_TUFT,
  type PilotContext,
  type PilotGeneration,
  type PilotPlacement,
  type PilotSpeciesRules,
} from './pilot.ts';
import { createPilotDensityField, type PilotDensityField } from './pilotDensity.ts';
import type { Obstacle } from '../../controls/obstacles.ts';

export type PilotReadyState = 'loading' | 'partial' | 'ready' | 'degraded' | 'suspended';

export interface PilotGround {
  readonly shape: BodyShape;
  readonly seaLevel: number;
  readonly source: object;
  readonly groundKey: string | null;
  /** 实时渲染地面高程（用于贴地）。 */
  readonly heightAt: (dir: Vec3) => number;
  /** 解析地形高程（用于规则/身份，不随瓦片 LOD 变化）。 */
  readonly ruleHeightAt: (dir: Vec3) => number;
  readonly climateAt: (dir: Vec3, height: number) => { readonly temperature: number; readonly moisture: number };
  readonly woodlandAt: (dir: Vec3) => number;
  readonly densityScale?: number;
}

export interface PilotBatchStats {
  readonly key: string;
  readonly species: string;
  readonly lod: number;
  readonly instances: number;
  readonly triangles: number;
  readonly drawCalls: number;
  readonly geometryBytes: number;
  readonly fallback: boolean;
}

export interface PilotStats {
  readonly enabled: boolean;
  readonly suspended: boolean;
  readonly readyState: PilotReadyState;
  readonly pending: number;
  readonly expected: readonly string[];
  readonly failed: readonly string[];
  readonly placements: number;
  readonly maskCells: number;
  readonly batches: number;
  readonly instances: number;
  readonly fallbackInstances: number;
  readonly coverInstances: number;
  readonly coverTriangles: number;
  readonly triangles: number;
  readonly drawCalls: number;
  readonly lod: Readonly<Record<string, number>>;
  readonly obstacles: number;
  readonly geometryBytes: number;
  readonly instanceBytes: number;
  readonly store: ReturnType<AssetStore<LoadedGlb>['stats']>;
  readonly loads: readonly { key: string; loadMs: number; decodeMs: number; gpuBytes: number }[];
  readonly errors: readonly string[];
  readonly perBatch: readonly PilotBatchStats[];
  readonly counts: Readonly<Record<string, number>>;
  readonly identityHash: string;
  readonly lodUpdates: number;
}

interface Batch {
  readonly key: string;
  readonly species: string;
  readonly lod: number;
  readonly handle: AssetHandle<LoadedGlb>;
  readonly meshes: InstancedMesh[];
  readonly assets: readonly GlbBatch[];
  count: number;
}

interface Fallback {
  readonly key: string;
  readonly species: string;
  readonly lod: number;
  readonly mesh: InstancedMesh;
  /** 模板最低点，贴地时使用。 */
  readonly minY: number;
  count: number;
}

const BATCH_CAPACITY = 1024;
const SUSPEND_DISTANCE = 600;
const LOD_STEP = 1.5;

const rulesFor = (species: string): PilotSpeciesRules | undefined => PILOT_MANIFEST.species[species];

const FALLBACK_COLORS: Record<string, number> = {
  daisy: 0xe8e6d2, gold: 0xd8b84a, violet: 0x8a6bb5, grass: 0x7f9a4b,
  flax: 0xcfd8a0, oat: 0xc8a94a, fern: 0x4f6b3a, hydrangea: 0x7d9bc4,
  'pine-1': 0x3f5a3a, 'bay-1': 0x4a6a42, 'birch-1': 0x7f9460,
  'fir-1': 0x36573f, sapling: 0x76934c, 'nurse-log': 0x6e5a42,
  'leaf-fall': 0xb06a3a, amanita: 0xc93b32,
  slab: 0x8a8175, moss: 0x6f7a52, shingle: 0x9a8f7a,
};

const hashString = (value: string): string => {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
};

export class PilotEcology {
  readonly center: Vec3;
  readonly cosLimit: number;
  private readonly minRadius: number;
  private readonly placementMeters: Float32Array;
  readonly root = new Group();
  private readonly context: PilotContext;
  /** 密度场归本试点所有：与地表着色共用同一实例，dispose() 时释放纹理。 */
  readonly density: PilotDensityField;
  private readonly ground: PilotGround;
  private readonly loader = new GlbLoader();
  private readonly store: AssetStore<LoadedGlb>;
  private generation = 0;
  private closed = false;
  private suspended = false;
  private readonly generationData: PilotGeneration;
  private anchor: Vec3;
  private readonly placements: readonly PilotPlacement[];
  /** 实时渲染位置（body-fixed）；地形 LOD 变化只更新它。 */
  private surface: Vec3[] = [];
  private localPosition = new Float32Array(0);
  private lodState = new Int8Array(0);
  private readonly batches = new Map<string, Batch>();
  private readonly fallbacks = new Map<string, Fallback>();
  private readonly failed = new Map<string, string>();
  private readonly pending = new Map<string, number>();
  private expected = new Set<string>();
  private readonly loads: { key: string; loadMs: number; decodeMs: number; gpuBytes: number }[] = [];
  private readonly errors: string[] = [];
  private obstaclesCache: Obstacle[] = [];
  private lastLodCamera: Vec3 | null = null;
  private lastLodFocal = 0;
  private lastGroundKey: string | null = null;
  private dirty = true;
  private lodUpdates = 0;
  private readonly fallbackTemplates = new Map<string, { geometry: import('three/webgpu').BufferGeometry; minY: number }>();
  private readonly fallbackMaterials = new Map<string, MeshStandardNodeMaterial>();
  private readonly identityHash: string;
  private coverMesh: InstancedMesh | null = null;

  constructor(scene: import('three/webgpu').Scene, ground: PilotGround) {
    this.ground = ground;
    const center = normalize(PILOT_MANIFEST.region.center as Vec3);
    this.center = center;
    this.minRadius = minRadiusOf(ground.shape);
    const densityRadius = PILOT_MANIFEST.region.densityRadius ?? PILOT_MANIFEST.region.radius;
    this.density = createPilotDensityField(
      center,
      normalize(PILOT_MANIFEST.region.heading as Vec3),
      densityRadius,
      this.minRadius,
    );
    this.context = {
      shape: ground.shape,
      seaLevel: ground.seaLevel,
      radius: PILOT_MANIFEST.region.radius,
      heightAt: ground.ruleHeightAt,
      climateAt: ground.climateAt,
      woodlandAt: ground.woodlandAt,
      densityScale: ground.densityScale ?? 1,
      density: this.density,
    };
    this.generationData = generatePilot(this.context);
    this.cosLimit = this.generationData.cosLimit;
    this.placements = this.generationData.placements;
    this.placementMeters = new Float32Array(this.placements.length);
    for (let i = 0; i < this.placements.length; i++) {
      const p = this.placements[i]!;
      this.placementMeters[i] = Math.acos(Math.max(-1, Math.min(1, dot(center, p.dir)))) * this.minRadius;
    }
    this.identityHash = hashString([
      ...this.placements.map((p) =>
        [p.species, p.dir.map((v) => v.toFixed(7)).join(','), p.scale.toFixed(4), p.yaw.toFixed(4)].join(':')),
      ...this.generationData.cover.map((c) =>
        ['cover', c.dir.map((v) => v.toFixed(7)).join(','), c.scale.toFixed(4), c.yaw.toFixed(4), c.tone.toFixed(4)].join(':')),
    ].join('|'));
    this.anchor = surfacePoint(ground.shape, center, ground.heightAt(center));
    this.store = new AssetStore<LoadedGlb>({
      load: async (key) => {
        const record = PILOT_BY_KEY.get(key);
        if (record === undefined) throw new Error('pilot asset not in catalog: ' + key);
        const started = performance.now();
        const loaded = await this.loader.load(key, record.url);
        this.loads.push({
          key, loadMs: Math.round((performance.now() - started) * 100) / 100,
          decodeMs: Math.round(loaded.decodeMs * 100) / 100,
          gpuBytes: loaded.gpuBytes,
        });
        return loaded;
      },
      dispose: (_key, resource) => resource.dispose(),
      measure: (resource) => resource.gpuBytes,
      maxIdle: 0,
    });
    this.root.name = 'eco01b-pilot';
    scene.add(this.root);
    this.rebuildSurface();
  }

  get enabled(): boolean { return !this.closed; }

  owns(dir: Vec3): boolean {
    if (this.closed || this.suspended) return false;
    return containsDir(this.center, this.cosLimit, dir);
  }

  /**
   * Wave 2：旧散布抑制权重（0..1；1=完全抑制，0=不抑制）。
   * r<=52 m 为 1；52→86 m 按 smoothstep(86,52,r) 从 1 平滑降到 0。
   * 试点关闭/悬挂时返回 0，让旧散布完整恢复。
   */
  suppressWeight(dir: Vec3): number {
    if (this.closed || this.suspended) return 0;
    const unit = normalize(dir);
    const angular = Math.acos(Math.max(-1, Math.min(1, dot(this.center, unit))));
    return pilotSuppressWeightForRadius(angular * this.minRadius);
  }

  entryPose(): { position: Vec3; forward: Vec3; up: Vec3 } {
    return pilotEntryPose(this.context);
  }

  /** 诊断：规则高程与实时地面高程分开报告。 */
  sampleCenter(): Record<string, number> {
    const center = this.center;
    const ruleHeight = this.context.heightAt(center);
    const climate = this.context.climateAt(center, ruleHeight);
    return {
      ruleHeight,
      surfaceHeight: this.ground.heightAt(center),
      above: ruleHeight - this.context.seaLevel,
      temperature: climate.temperature,
      moisture: climate.moisture,
      woodland: this.context.woodlandAt(center),
      slope: localSlope(center, this.context, center),
    };
  }

  obstacles(): readonly Obstacle[] { return this.obstaclesCache; }

  readyState(): PilotReadyState {
    if (this.closed || this.suspended) return 'suspended';
    if (this.pending.size > 0) return this.visibleInstances() > 0 ? 'partial' : 'loading';
    if (this.failed.size > 0) return 'degraded';
    for (const key of this.expected) if (!this.batches.has(key)) return 'partial';
    return 'ready';
  }

  update(cameraPos: Vec3, focalPixels: number, groundKey: string | null): void {
    if (this.closed) return;
    // 先判断悬挂：飞离后 groundKey 仍会变化，绝不能在 suspended 状态下
    // rebuildSurface() 把地被重新创建出来。
    if (distance(cameraPos, this.anchor) > SUSPEND_DISTANCE) {
      if (!this.suspended) this.suspend();
      return;
    }
    if (this.suspended) this.resume();
    if (groundKey !== this.lastGroundKey) {
      this.lastGroundKey = groundKey;
      this.rebuildSurface();
    }
    this.root.visible = true;
    this.root.position.set(
      this.anchor[0] - cameraPos[0], this.anchor[1] - cameraPos[1], this.anchor[2] - cameraPos[2],
    );

    const moved = this.lastLodCamera === null ? Infinity : distance(this.lastLodCamera, cameraPos);
    const focalChanged = this.lastLodFocal === 0 || Math.abs(focalPixels - this.lastLodFocal) > this.lastLodFocal * 0.01;
    if (this.dirty || moved > LOD_STEP || focalChanged) {
      this.assignLods(cameraPos, focalPixels);
      this.lastLodCamera = [...cameraPos];
      this.lastLodFocal = focalPixels;
      this.dirty = false;
      this.lodUpdates++;
    }
    this.updateObstacles(cameraPos);
  }

  stats(): PilotStats {
    const perBatch: PilotBatchStats[] = [];
    const lod: Record<string, number> = {};
    let instances = 0;
    let fallbackInstances = 0;
    let coverInstances = 0;
    let triangles = 0;
    let drawCalls = 0;
    let instanceBytes = 0;
    for (const batch of this.batches.values()) {
      const batchTriangles = batch.assets.reduce((sum, asset) => sum + asset.triangles, 0) * batch.count;
      perBatch.push({
        key: batch.key, species: batch.species, lod: batch.lod, instances: batch.count,
        triangles: batchTriangles, drawCalls: batch.meshes.length,
        geometryBytes: batch.assets.reduce((sum, asset) => sum + asset.bytes, 0), fallback: false,
      });
      instances += batch.count;
      triangles += batchTriangles;
      drawCalls += batch.meshes.length;
      lod[String(batch.lod)] = (lod[String(batch.lod)] ?? 0) + batch.count;
      for (const mesh of batch.meshes) instanceBytes += mesh.instanceMatrix.array.byteLength;
    }
    for (const fallback of this.fallbacks.values()) {
      perBatch.push({
        key: fallback.key, species: fallback.species, lod: fallback.lod, instances: fallback.count,
        triangles: fallback.count * 10, drawCalls: 1, geometryBytes: 0, fallback: true,
      });
      instances += fallback.count;
      fallbackInstances += fallback.count;
      triangles += fallback.count * 10;
      drawCalls += 1;
      lod[String(fallback.lod)] = (lod[String(fallback.lod)] ?? 0) + fallback.count;
      instanceBytes += fallback.mesh.instanceMatrix.array.byteLength;
    }
    coverInstances = this.coverMesh?.count ?? 0;
    const coverTriangles = coverInstances * PILOT_COVER_TRIANGLES_PER_TUFT;
    triangles += coverTriangles;
    drawCalls += this.coverMesh !== null ? 1 : 0;
    if (this.coverMesh !== null) instanceBytes += this.coverMesh.instanceMatrix.array.byteLength;
    perBatch.sort((a, b) => a.key.localeCompare(b.key));
    return {
      enabled: !this.closed, suspended: this.suspended, readyState: this.readyState(),
      pending: this.pending.size, expected: [...this.expected], failed: [...this.failed.keys()],
      placements: this.placements.length, maskCells: this.generationData.cells.size,
      batches: [...this.batches.values()].reduce((sum, batch) => sum + batch.meshes.length, 0) +
        this.fallbacks.size,
      instances, fallbackInstances, coverInstances, coverTriangles, triangles, drawCalls, lod,
      obstacles: this.obstaclesCache.length,
      geometryBytes: this.store.stats().residentBytes, instanceBytes,
      store: this.store.stats(), loads: [...this.loads], errors: [...this.errors],
      perBatch, counts: { ...this.generationData.counts }, identityHash: this.identityHash,
      lodUpdates: this.lodUpdates,
    };
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.generation++;
    this.pending.clear();
    this.unmountAll();
    this.root.removeFromParent();
    this.store.dispose();
    this.loader.dispose();
    for (const template of this.fallbackTemplates.values()) template.geometry.dispose();
    this.fallbackTemplates.clear();
    for (const material of this.fallbackMaterials.values()) material.dispose();
    this.fallbackMaterials.clear();
    this.obstaclesCache = [];
    // 试点是密度场的唯一所有者；释放纹理后重新进入会按同一帧确定性重建。
    this.density.dispose();
  }

  private visibleInstances(): number {
    let count = 0;
    for (const batch of this.batches.values()) count += batch.count;
    for (const fallback of this.fallbacks.values()) count += fallback.count;
    return count;
  }

  private suspend(): void {
    this.suspended = true;
    this.generation++;
    this.pending.clear();
    this.expected.clear();
    this.lastGroundKey = null;
    this.unmountAll();
    this.root.visible = false;
    this.lastLodCamera = null;
    this.lastLodFocal = 0;
    this.dirty = true;
  }

  private resume(): void {
    this.suspended = false;
    this.dirty = true;
    this.lastLodCamera = null;
    this.lastLodFocal = 0;
    // 不在这里创建地被；下一帧 lastGroundKey===null 会走 rebuildSurface()，
    // 用当前实时地形重新贴地。
  }

  /** 只更新实时贴地位置；规则身份与数量保持解析地形下的结果。 */
  private rebuildSurface(): void {
    if (this.closed || this.suspended) return;
    this.anchor = surfacePoint(this.ground.shape, this.center, this.ground.heightAt(this.center));
    this.surface = this.placements.map((placement) =>
      surfacePoint(this.ground.shape, placement.dir, this.ground.heightAt(placement.dir)));
    this.localPosition = new Float32Array(this.surface.length * 3);
    for (let i = 0; i < this.surface.length; i++) {
      const p = this.surface[i]!;
      this.localPosition[i * 3] = p[0] - this.anchor[0];
      this.localPosition[i * 3 + 1] = p[1] - this.anchor[1];
      this.localPosition[i * 3 + 2] = p[2] - this.anchor[2];
    }
    this.ensureCover();
    this.writeCover();
    this.dirty = true;
  }

  private ensureCover(): void {
    if (this.coverMesh !== null) return;
    const cover = this.generationData.cover;
    if (cover.length === 0) return;
    const positions: number[] = [];
    const colors: number[] = [];
    // Wave 1：9 片宽幅、向外弧形弯折、高低错落的有机草叶（每叶 3 段 → 6 三角）。
    // 根部暖橄榄深绿，经中段草绿过渡到向阳嫩黄绿；轮廓直径约 0.7 m。
    const heights = [0.32, 0.38, 0.44, 0.48, 0.34, 0.46, 0.40, 0.50, 0.36];
    const bends = [0.19, 0.25, 0.17, 0.21, 0.23, 0.20, 0.26, 0.22, 0.24];
    const widths = [0.050, 0.043, 0.054, 0.041, 0.047, 0.052, 0.044, 0.039, 0.048];
    // 线性空间反照率：根部暖橄榄深绿 → 中段草绿 → 叶尖向阳黄绿。
    // 色调与 GLB 风草同族，远看是草毯而不是发白的“多肉/龙舌兰”。
    const root = [0.050, 0.082, 0.018];
    const mid = [0.110, 0.195, 0.042];
    const tip = [0.285, 0.435, 0.115];
    const mix = (a: readonly number[], b: readonly number[], t: number): [number, number, number] => [
      a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t, a[2]! + (b[2]! - a[2]!) * t,
    ];
    for (let blade = 0; blade < PILOT_COVER_BLADES; blade++) {
      const angle = (blade * Math.PI * 2) / PILOT_COVER_BLADES + (blade % 2 === 0 ? 0.16 : -0.11);
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const tx = -dz, tz = dx;
      const h = heights[blade]!, bend = bends[blade]!, w = widths[blade]!;
      const r0 = 0.025 + 0.012 * (blade % 3);
      type Ring = { l: [number, number, number]; r: [number, number, number]; c: [number, number, number] };
      const rings: Ring[] = [];
      for (let s = 0; s <= PILOT_COVER_SEGMENTS; s++) {
        const t = s / PILOT_COVER_SEGMENTS;
        const radial = r0 + bend * Math.pow(t, 2.35);
        const y = h * (t - 0.24 * t * t * t) + 0.01;
        const halfW = 0.5 * w * Math.max(0.07, 1 - 0.92 * t);
        const cx = dx * radial, cz = dz * radial;
        const color = t < 0.5 ? mix(root, mid, t / 0.5) : mix(mid, tip, (t - 0.5) / 0.5);
        rings.push({
          l: [cx - tx * halfW, y, cz - tz * halfW],
          r: [cx + tx * halfW, y, cz + tz * halfW],
          c: color,
        });
      }
      const push = (p: [number, number, number], c: [number, number, number]): void => {
        positions.push(p[0], p[1], p[2]);
        colors.push(c[0], c[1], c[2]);
      };
      for (let s = 0; s < PILOT_COVER_SEGMENTS; s++) {
        const a = rings[s]!, b = rings[s + 1]!;
        push(a.l, a.c); push(a.r, a.c); push(b.l, b.c);
        push(a.r, a.c); push(b.r, b.c); push(b.l, b.c);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const material = new MeshStandardNodeMaterial();
    material.vertexColors = true;
    material.color.setHex(0xffffff);
    material.side = DoubleSide;
    material.roughness = 0.96;
    material.metalness = 0;
    const mesh = new InstancedMesh(geometry, material, cover.length);
    mesh.name = 'pilot:ground-cover';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.root.add(mesh);
    this.coverMesh = mesh;
  }

  private writeCover(): void {
    const mesh = this.coverMesh;
    if (mesh === null) return;
    const cover = this.generationData.cover;
    const dummy = new Vector3();
    const radial = new Vector3();
    const up = new Vector3(0, 1, 0);
    const qTilt = new Quaternion();
    const qYaw = new Quaternion();
    const matrix = new Matrix4();
    const scaleVector = new Vector3();
    const color = new Color();
    for (let index = 0; index < cover.length; index++) {
      const item = cover[index]!;
      const position = surfacePoint(this.ground.shape, item.dir, this.ground.heightAt(item.dir));
      radial.set(item.dir[0], item.dir[1], item.dir[2]);
      qTilt.setFromUnitVectors(up, radial);
      qYaw.setFromAxisAngle(up, item.yaw);
      qTilt.multiply(qYaw);
      dummy.set(
        position[0] - this.anchor[0],
        position[1] - this.anchor[1] - 0.015,
        position[2] - this.anchor[2],
      );
      scaleVector.set(item.scale, item.scale, item.scale);
      matrix.compose(dummy, qTilt, scaleVector);
      mesh.setMatrixAt(index, matrix);
      // 每丛确定性明暗/冷暖微扰：与几何顶点色、材质白底相乘。
      const tone = item.tone;
      const shade = 0.76 + 0.28 * tone;
      const warm = (tone - 0.5) * 0.22;
      color.setRGB(
        shade * (1 + warm),
        shade * (0.95 + 0.08 * tone),
        shade * (0.94 - warm * 0.85),
      );
      mesh.setColorAt(index, color);
    }
    mesh.count = cover.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor !== null) mesh.instanceColor.needsUpdate = true;
  }

  private ensureBatch(key: string, capacity: number): void {
    if (this.batches.has(key) || this.failed.has(key) || this.pending.has(key)) return;
    const record = PILOT_BY_KEY.get(key);
    if (record === undefined) return;
    const generation = this.generation;
    this.pending.set(key, generation);
    this.store.acquire(key).then((handle) => {
      if (this.closed || this.suspended || generation !== this.generation) {
        handle.release();
        return;
      }
      const meshes: InstancedMesh[] = [];
      for (const asset of handle.resource.batches) {
        const mesh = new InstancedMesh(asset.geometry, asset.material, Math.max(1, capacity));
        mesh.name = 'pilot:' + key;
        // ECO-01 Wave 2：树/岩石/倒木保留投影；花草、幼树、落叶毯、蕨/菇等小株
        // 不进入 shadow pass（视觉阴影几乎不可辨，却会成倍放大整帧三角形）。
        const role = PILOT_MANIFEST.species[record.id]?.role;
        mesh.castShadow = role === 'tree' || role === 'rock';
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.root.add(mesh);
        meshes.push(mesh);
      }
      this.batches.set(key, {
        key, species: record.id, lod: record.lod, handle, meshes,
        assets: handle.resource.batches, count: 0,
      });
      this.dirty = true;
    }).catch((error: unknown) => {
      if (this.closed || this.suspended || generation !== this.generation) return;
      if (this.failed.has(key)) return;
      this.failed.set(key, error instanceof Error ? error.message : String(error));
      this.errors.push(key + ': ' + this.failed.get(key));
      this.dirty = true;
    }).finally(() => {
      if (this.pending.get(key) === generation) this.pending.delete(key);
    });
  }

  private fallbackFor(key: string, species: string, lod: number): Fallback {
    const existing = this.fallbacks.get(key);
    if (existing !== undefined) return existing;
    const rules = rulesFor(species);
    const role = rules?.role ?? 'flower';
    const template = this.fallbackTemplate(role, species);
    const mesh = new InstancedMesh(template.geometry, this.fallbackMaterial(species), BATCH_CAPACITY);
    mesh.name = 'pilot-fallback:' + key;
    mesh.castShadow = role === 'tree' || role === 'rock';
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.root.add(mesh);
    const fallback: Fallback = { key, species, lod, mesh, minY: template.minY, count: 0 };
    this.fallbacks.set(key, fallback);
    return fallback;
  }

  private fallbackTemplate(role: string, species: string): { geometry: import('three/webgpu').BufferGeometry; minY: number } {
    const cacheKey = role + ':' + species;
    const cached = this.fallbackTemplates.get(cacheKey);
    if (cached !== undefined) return cached;
    let geometry: import('three/webgpu').BufferGeometry;
    if (role === 'tree') {
      geometry = new ConeGeometry(1.0, 7.2, 7);
      geometry.translate(0, 3.6, 0);
    } else if (role === 'rock') {
      geometry = new DodecahedronGeometry(0.8, 0);
      geometry.translate(0, 0.55, 0);
    } else if (role === 'undergrowth') {
      geometry = new ConeGeometry(0.42, 0.8, 6, 1, true);
      geometry.translate(0, 0.4, 0);
    } else {
      geometry = new ConeGeometry(0.18, 0.62, 5, 1, true);
      geometry.translate(0, 0.31, 0);
    }
    geometry.computeBoundingBox();
    const template = { geometry, minY: geometry.boundingBox?.min.y ?? 0 };
    this.fallbackTemplates.set(cacheKey, template);
    return template;
  }

  private fallbackMaterial(species: string): MeshStandardNodeMaterial {
    const cached = this.fallbackMaterials.get(species);
    if (cached !== undefined) return cached;
    const material = new MeshStandardNodeMaterial();
    material.color.setHex(FALLBACK_COLORS[species] ?? 0x8a9a6a);
    material.roughness = 0.92;
    material.metalness = 0;
    this.fallbackMaterials.set(species, material);
    return material;
  }

  private availableLod(species: string, target: number): number | null {
    const rules = rulesFor(species);
    if (rules === undefined) return null;
    const candidates = rules.lods
      .filter((lod) => this.batches.has(pilotKey(species, lod)))
      .sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
    return candidates[0] ?? null;
  }

  /**
   * Wave 2 瑕疵 A：贴地物（leaf-fall / nurse-log）的局部坡面法线。
   * 用实时地形高度在局部切向 ±0.55 m 做中心差分；避免几十厘米宽的落毯/倒木
   * 沿径向摆放而在斜坡上悬空或穿坡。
   */
  private surfaceNormalAt(dir: Vec3, out: Vector3): Vector3 {
    const eps = 0.55;
    const hint = normalize(PILOT_MANIFEST.region.heading as Vec3);
    const { t1, t2 } = tangentBasis(dir, hint);
    const R = this.minRadius;
    const offset = (tangent: Vec3, meters: number): Vec3 =>
      normalize(add(dir, scale(tangent, meters / R)));
    const h = (d: Vec3): number => this.ground.heightAt(d);
    const s1 = (h(offset(t1, eps)) - h(offset(t1, -eps))) / (2 * eps);
    const s2 = (h(offset(t2, eps)) - h(offset(t2, -eps))) / (2 * eps);
    const n = normalize(sub(sub(dir, scale(t1, s1)), scale(t2, s2)));
    return out.set(n[0], n[1], n[2]).normalize();
  }

  private assignLods(cameraPos: Vec3, focalPixels: number): void {
    this.expected = new Set();
    for (const batch of this.batches.values()) batch.count = 0;
    for (const fallback of this.fallbacks.values()) fallback.count = 0;

    const dummy = new Vector3();
    const radial = new Vector3();
    const normal = new Vector3();
    const up = new Vector3(0, 1, 0);
    const qTilt = new Quaternion();
    const qYaw = new Quaternion();
    const scaleVector = new Vector3();
    const matrix = new Matrix4();
    const rendered = new Map<string, number>();

    for (let index = 0; index < this.placements.length; index++) {
      const placement = this.placements[index]!;
      const rules = rulesFor(placement.species);
      if (rules === undefined) continue;
      const position = this.surface[index] ?? placement.position;
      const dx = this.localPosition[index * 3]!;
      const dy = this.localPosition[index * 3 + 1]!;
      const dz = this.localPosition[index * 3 + 2]!;
      const distanceToCamera = Math.hypot(
        position[0] - cameraPos[0], position[1] - cameraPos[1], position[2] - cameraPos[2],
      );
      const projected = projectedPixels(rules.height * placement.scale, distanceToCamera, focalPixels);
      let target = chooseLod(projected, rules.lodPx, this.lodState[index] ?? -1);
      // Wave 2：外环桥接树（52–66 m）只用到 L1、>66 m 用 L2 轮廓；避免过渡带
      // 在 07 等林缘机位产生大量 L0 大三角，同时保持核心 10–30 m 主景树 L0/L1。
      if (placement.role === 'tree') {
        const meters = this.placementMeters[index] ?? 0;
        // lodPx=[340,105] 之外再加两道预算护栏：仅 ~18 m 内主角树允许 L0
        //（宽高较高的冷杉/银桦投影更大，18 m 护栏确保 04b/07 等林内机位
        // 整帧三角形 ≤3.3M；中景仍用 L1 精细冠层）；
        // 外环桥接树（>52 m）只用 L1，>66 m 用 L2 轮廓。
        if (distanceToCamera > 18 || meters > 52) target = Math.max(target, 1);
        if (meters > 66) target = Math.max(target, 2);
      }
      const targetKey = pilotKey(placement.species, target);
      this.expected.add(targetKey);

      let batch = this.batches.get(targetKey);
      let fallback: Fallback | null = null;
      let renderLod = target;
      if (batch === undefined) {
        if (this.failed.has(targetKey)) {
          fallback = this.fallbackFor(targetKey, placement.species, target);
        } else {
          this.ensureBatch(targetKey, BATCH_CAPACITY);
          const fallbackLod = this.availableLod(placement.species, target);
          if (fallbackLod === null) continue;
          renderLod = fallbackLod;
          batch = this.batches.get(pilotKey(placement.species, fallbackLod));
          if (batch === undefined) continue;
        }
      }

      radial.set(placement.dir[0], placement.dir[1], placement.dir[2]);
      const groundedDecal = placement.species === 'leaf-fall' || placement.species === 'nurse-log';
      let support = radial;
      let sink = 0;
      if (groundedDecal) {
        support = this.surfaceNormalAt(placement.dir, normal);
        sink = placement.species === 'leaf-fall' ? 0.025 : 0.06;
      }
      qTilt.setFromUnitVectors(up, support);
      qYaw.setFromAxisAngle(up, placement.yaw);
      qTilt.multiply(qYaw);
      scaleVector.set(placement.scale, placement.scale, placement.scale);

      if (fallback !== null) {
        if (fallback.count >= BATCH_CAPACITY) continue;
        dummy.set(dx, dy, dz).addScaledVector(support, -fallback.minY * placement.scale - sink);
        matrix.compose(dummy, qTilt, scaleVector);
        fallback.mesh.setMatrixAt(fallback.count, matrix);
        fallback.count++;
        rendered.set(fallback.key, (rendered.get(fallback.key) ?? 0) + 1);
        this.lodState[index] = target;
        continue;
      }

      if (batch === undefined) continue;
      if (batch.count >= BATCH_CAPACITY) continue;
      for (let meshIndex = 0; meshIndex < batch.meshes.length; meshIndex++) {
        const mesh = batch.meshes[meshIndex]!;
        const asset = batch.assets[meshIndex]!;
        const minY = asset.geometry.boundingBox?.min.y ?? 0;
        dummy.set(dx, dy, dz).addScaledVector(support, -minY * placement.scale - sink);
        matrix.compose(dummy, qTilt, scaleVector);
        mesh.setMatrixAt(batch.count, matrix);
      }
      batch.count++;
      rendered.set(batch.key, (rendered.get(batch.key) ?? 0) + 1);
      // 只有目标档真正渲染时才更新状态；保留旧档期间下次仍会尝试目标档。
      if (renderLod === target) this.lodState[index] = target;
      else {
        const current = this.lodState[index] ?? -1;
        if (current < 0) this.lodState[index] = renderLod;
      }
    }

    for (const [key, batch] of this.batches) {
      const count = rendered.get(key) ?? 0;
      batch.count = count;
      for (const mesh of batch.meshes) {
        mesh.count = count;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.visible = count > 0;
        if (count > 0) mesh.computeBoundingSphere();
      }
    }
    for (const [key, fallback] of this.fallbacks) {
      fallback.count = rendered.get(key) ?? 0;
      fallback.mesh.count = fallback.count;
      fallback.mesh.instanceMatrix.needsUpdate = true;
      fallback.mesh.visible = fallback.count > 0;
      if (fallback.count > 0) fallback.mesh.computeBoundingSphere();
    }
  }

  private updateObstacles(cameraPos: Vec3): void {
    const obstacles: Obstacle[] = [];
    for (let index = 0; index < this.placements.length; index++) {
      const placement = this.placements[index]!;
      if (placement.collision === undefined) continue;
      const position = this.surface[index] ?? placement.position;
      if (distance(position, cameraPos) > 40) continue;
      obstacles.push({ base: position, height: placement.collision.height, radius: placement.collision.radius });
    }
    this.obstaclesCache = obstacles;
  }

  /** 只读查询：返回当前未挂起的试点生态物种及最近世界坐标（供 Y 键扫描纳入 ECO-01B 植物）。 */
  nearbySpecies(cameraPos: Vec3): { id: string; distance: number; worldPos: Vec3 }[] {
    if (this.suspended || !this.root.visible) return [];
    const nearest = new Map<string, { distance: number; worldPos: Vec3 }>();
    for (let i = 0; i < this.placements.length; i++) {
      const p = this.placements[i]!;
      const worldPos = this.surface[i] ?? p.position;
      const d = distance(worldPos, cameraPos);
      if (d > 220) continue;
      const prev = nearest.get(p.species);
      if (prev === undefined || d < prev.distance) {
        nearest.set(p.species, { distance: d, worldPos });
      }
    }
    return [...nearest.entries()].map(([id, info]) => ({ id, distance: info.distance, worldPos: info.worldPos }));
  }

  private unmountAll(): void {
    for (const batch of this.batches.values()) {
      for (const mesh of batch.meshes) { this.root.remove(mesh); mesh.dispose(); }
      batch.handle.release();
    }
    this.batches.clear();
    for (const fallback of this.fallbacks.values()) {
      this.root.remove(fallback.mesh);
      fallback.mesh.dispose();
    }
    this.fallbacks.clear();
    if (this.coverMesh !== null) {
      this.root.remove(this.coverMesh);
      this.coverMesh.geometry.dispose();
      (this.coverMesh.material as MeshStandardNodeMaterial).dispose();
      this.coverMesh.dispose();
      this.coverMesh = null;
    }
    this.root.clear();
    this.obstaclesCache = [];
    this.expected.clear();
  }
}
