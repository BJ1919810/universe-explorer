/**
 * WILD-03 夏野花季分层渲染层（WILD-POLISH-01 精修版）。
 *
 * 完整保留 DSH 的静态骨骼姿态烘焙修复（bakeStaticFlowerBatches），并修正两项问题：
 *   1. 新增 climateAt 湿度与温度门控：仅在湿润草甸（moisture >= 0.38 且 temperature >= 0.30）
 *      或湿润水岸（moisture >= 0.28）生成花卉，彻底杜绝干旱沙漠/盐碱地开花；
 *   2. 近景骨骼花卉改为逐株增量挂载（不再要求首批帧一次性齐备），修复预设直切时偶发不激活的问题。
 */

import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
  type Material,
  type SkinnedMesh,
} from 'three/webgpu';
import { distance, normalize, type Vec3 } from '../../../core/vec3.ts';
import { type BodyShape, surfaceCoordinates, surfacePoint } from '../../../planet/shape.ts';
import { AssetStore, type AssetHandle, type AssetStoreStats } from '../assetStore.ts';
import { convertMaterialSlot } from '../nodeMaterial.ts';
import { visitWorldGridCells, worldCellDir, worldCellHash } from '../worldGrid.ts';
import { SUMMER_BY_KEY, summerKey } from './summerCatalog.ts';
import {
  SkinnedGlbLoader,
  SkinnedInstance,
  orientVerticalY,
  type LoadedSkinnedGlb,
} from './skinnedGlb.ts';

export interface SummerMeadowGround {
  readonly shape: BodyShape;
  readonly seaLevel: number;
  readonly heightAt: (dir: Vec3) => number;
  /** 气候采样：用于拦截干旱沙漠、极寒冻原，确保只在湿润草甸与水岸开花。 */
  readonly climateAt?: (dir: Vec3, height: number) => { readonly temperature: number; readonly moisture: number };
  /** 脚下地形瓦片键：粗网格细化为真实地表时立刻重新采样，消除直切预设不激活的时序脆弱点。 */
  readonly groundKey?: string | null;
  readonly exclusionCenter?: Vec3;
  readonly exclusionRadius?: number;
  readonly speed?: number;
  readonly densityScale?: number;
}

interface FlowerPlacement {
  readonly uid: string;
  readonly id: string;
  readonly worldPos: Vec3;
  readonly normal: Vec3;
  readonly yaw: number;
  readonly scale: number;
  readonly phase: number;
}

interface HeroFlower {
  readonly uid: string;
  readonly key: string;
  readonly placement: FlowerPlacement;
  readonly instance: SkinnedInstance;
  readonly ownedMaterials: MeshStandardNodeMaterial[];
}

interface StaticFlowerLayer {
  readonly key: string;
  readonly handle: AssetHandle<LoadedSkinnedGlb>;
  readonly meshes: InstancedMesh[];
  readonly ownedMaterials: MeshStandardNodeMaterial[];
}

interface BakedFlowerBatch {
  readonly geometry: BufferGeometry;
  readonly material: Material | Material[];
}

function bakeStaticFlowerBatches(resource: LoadedSkinnedGlb): BakedFlowerBatch[] {
  const out: BakedFlowerBatch[] = [];
  resource.scene.updateMatrixWorld(true);
  resource.scene.traverse((obj) => {
    const mesh = obj as SkinnedMesh;
    if ((mesh as unknown as { isMesh?: boolean }).isMesh !== true || !mesh.geometry) return;
    const src = mesh.geometry;
    const pos = src.getAttribute('position');
    if (!pos) return;
    const skinned = (mesh as unknown as { isSkinnedMesh?: boolean }).isSkinnedMesh === true;
    const positions = new Float32Array(pos.count * 3);
    const v = new Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      if (skinned) mesh.applyBoneTransform(i, v);
      v.applyMatrix4(mesh.matrixWorld);
      positions[i * 3] = v.x;
      positions[i * 3 + 1] = v.y;
      positions[i * 3 + 2] = v.z;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    for (const [name, attr] of Object.entries(src.attributes)) {
      if (name === 'position' || name === 'normal' || name === 'skinIndex' || name === 'skinWeight') continue;
      geometry.setAttribute(name, attr.clone());
    }
    if (src.index !== null) geometry.setIndex(src.index.clone());
    for (const group of src.groups) geometry.addGroup(group.start, group.count, group.materialIndex ?? 0);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    out.push({ geometry, material: mesh.material });
  });
  return out;
}

export interface SummerMeadowDiagnostics {
  readonly visible: boolean;
  readonly heroSkinnedCount: number;
  readonly midStaticCount: number;
  readonly plannedStaticCount: number;
  readonly mountedStaticInstances: number;
  readonly loadedSkinnedAssets: readonly string[];
  readonly loadedStaticAssets: readonly string[];
  readonly skinnedStore: AssetStoreStats;
  readonly staticStore: AssetStoreStats;
  readonly errors: readonly string[];
}

const STREAM_AGL_MAX = 65;
const STREAM_RADIUS = 46;
const HERO_RADIUS = 15;
const HERO_MAX = 12;
const STATIC_MAX = 170;
const CELL_STEP = 5.8;
const RECENTER_DIST = 20;
const FAST_PAUSE_SPEED = 75;
const FAST_HIDE_SPEED = 160;
const FLOWER_SINK = 0.06;

const WETLAND_SPECIES: readonly string[] = ['lotus', 'water-lily', 'cattail', 'reed', 'iris'];
const MEADOW_SPECIES: readonly string[] = [
  'sunflower', 'asagao', 'higanbana', 'cosmos', 'poppy',
  'anemone', 'tulip', 'dandelion', 'pappus', 'lavender',
  'lupine', 'canola', 'lace', 'silver-grass', 'foxtail',
  'barley', 'pink-grass', 'cotton', 'camellia', 'wallflower',
];

export interface SummerMeadowOptions {
  readonly onMaterial?: (material: MeshStandardNodeMaterial) => void;
}

export class SummerMeadowLayer {
  readonly root = new Group();
  private readonly skinnedStore: AssetStore<LoadedSkinnedGlb>;
  private readonly staticStore: AssetStore<LoadedSkinnedGlb>;
  private readonly skinnedLoader = new SkinnedGlbLoader();
  private readonly staticLoader = new SkinnedGlbLoader();
  private readonly onMaterial?: (material: MeshStandardNodeMaterial) => void;
  private readonly skinnedHandles = new Map<string, AssetHandle<LoadedSkinnedGlb>>();
  private readonly staticLayers = new Map<string, StaticFlowerLayer>();
  private readonly loadingSkinned = new Set<string>();
  private readonly loadingStatic = new Set<string>();
  private readonly heroFlowers = new Map<string, HeroFlower>();
  private readonly hookedHeroMaterials = new WeakSet<MeshStandardNodeMaterial>();
  private placements: FlowerPlacement[] = [];
  private heroCandidates: FlowerPlacement[] = [];
  private staticGrouped = new Map<string, FlowerPlacement[]>();
  private staticDirty = false;
  private anchorDir: Vec3 | null = null;
  private anchorPos: Vec3 | null = null;
  private anchorGroundKey: string | null | undefined = undefined;
  private anchorDensityScale: number | undefined = undefined;
  private generation = 0;
  private disposed = false;
  private readonly loadErrors: string[] = [];

  private readonly tmpMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpUp = new Vector3(0, 1, 0);
  private readonly tmpNorm = new Vector3();
  private readonly tmpYaw = new Quaternion();

  constructor(
    private readonly scene: { add(o: Group): void; remove(o: Group): void },
    options: SummerMeadowOptions = {},
  ) {
    this.onMaterial = options.onMaterial;
    this.root.name = 'wild03-summer-meadow';
    this.root.visible = false;
    this.scene.add(this.root);

    this.skinnedStore = new AssetStore<LoadedSkinnedGlb>({
      load: async (key) => {
        const rec = SUMMER_BY_KEY.get(key);
        if (rec === undefined) throw new Error('summer skinned asset not in catalog: ' + key);
        return this.skinnedLoader.load(key, rec.url);
      },
      dispose: (_key, resource) => resource.dispose(),
      measure: (resource) => resource.gpuBytes,
      maxIdle: 24,
    });

    this.staticStore = new AssetStore<LoadedSkinnedGlb>({
      load: async (key) => {
        const rec = SUMMER_BY_KEY.get(key);
        if (rec === undefined) throw new Error('summer static asset not in catalog: ' + key);
        return this.staticLoader.load(key, rec.url);
      },
      dispose: (_key, resource) => resource.dispose(),
      measure: (resource) => resource.gpuBytes,
      maxIdle: 24,
    });
  }

  update(
    cameraPos: Vec3,
    altitudeAboveGround: number,
    submerged: boolean,
    dt: number,
    ground: SummerMeadowGround | null,
  ): void {
    if (this.disposed) return;
    const speed = ground?.speed ?? 0;
    if (ground === null || submerged || altitudeAboveGround > STREAM_AGL_MAX || speed > FAST_HIDE_SPEED) {
      this.root.visible = false;
      return;
    }

    const stepDt = Math.max(0, Math.min(dt, 0.1));
    const camDir = surfaceCoordinates(ground.shape, cameraPos).dir;
    const camSurface = surfacePoint(ground.shape, camDir, ground.heightAt(camDir));
    const densityScale = ground.densityScale ?? 1;
    const densityChanged = this.anchorDensityScale !== undefined && Math.abs(densityScale - this.anchorDensityScale) > 0.05;
    const groundRefined = ground.groundKey !== undefined && ground.groundKey !== this.anchorGroundKey;
    const distFromAnchor = this.anchorPos === null ? Infinity : distance(camSurface, this.anchorPos);
    const needRebuild =
      this.anchorDir === null ||
      this.anchorPos === null ||
      densityChanged ||
      (speed <= FAST_PAUSE_SPEED && (groundRefined || distFromAnchor > RECENTER_DIST));

    if (needRebuild) {
      this.anchorPos = camSurface;
      this.anchorGroundKey = ground.groundKey;
      this.anchorDensityScale = densityScale;
      this.rebuildPlacements(camDir, camSurface, ground);
    }

    if (this.anchorPos !== null && distance(camSurface, this.anchorPos) > STREAM_RADIUS * 1.15) {
      this.root.visible = false;
      return;
    }

    this.root.visible = this.placements.length > 0;
    if (this.root.visible && this.anchorPos !== null) {
      // 浮动锚点：静态花阵与近景骨骼花只需整组平移，彻底消除每帧 200 次矩阵重算与 GPU 缓冲重传
      this.root.position.set(
        this.anchorPos[0] - cameraPos[0],
        this.anchorPos[1] - cameraPos[1],
        this.anchorPos[2] - cameraPos[2],
      );
      this.syncHeroAndStatic(stepDt);
    }
  }

  private rebuildPlacements(centerDir: Vec3, origin: Vec3, ground: SummerMeadowGround): void {
    this.anchorDir = centerDir;
    const candidates: Array<{ dist: number; item: FlowerPlacement }> = [];
    const densityScale = ground.densityScale ?? 1;
    const maxTotal = Math.max(40, Math.min(STATIC_MAX + HERO_MAX, Math.round((STATIC_MAX + HERO_MAX) * densityScale)));

    // 世界固定 Cube-Sphere 格点：每朵夏野花坐标由 (face, ix, iy) 永久固定，按距离排序后截取预算避免北/东侧截断。
    visitWorldGridCells(ground.shape, centerDir, STREAM_RADIUS, CELL_STEP, ({ face, ix, iy, step }) => {
      if (worldCellHash(face, ix, iy, 29) > 0.56) return;
      const jx = 0.08 + worldCellHash(face, ix, iy, 13) * 0.84;
      const jy = 0.08 + worldCellHash(face, ix, iy, 19) * 0.84;
      const dir = worldCellDir(face, ix, iy, jx, jy, step);
      const h = ground.heightAt(dir);
      const heightAboveSea = h - ground.seaLevel;
      if (heightAboveSea < -0.25 || heightAboveSea > 380) return;

      const isWetland = heightAboveSea < 5.5;
      if (ground.climateAt !== undefined) {
        const { temperature, moisture } = ground.climateAt(dir, h);
        if (isWetland) {
          if (moisture < 0.28 || temperature < 0.22) return;
        } else {
          if (moisture < 0.38 || temperature < 0.30) return;
        }
      }

      const worldPos = surfacePoint(ground.shape, dir, h);
      const dist = distance(worldPos, origin);
      if (dist > STREAM_RADIUS) return;
      if (
        ground.exclusionCenter !== undefined &&
        ground.exclusionRadius !== undefined &&
        distance(worldPos, ground.exclusionCenter) < ground.exclusionRadius
      ) {
        return;
      }

      const pool = isWetland ? WETLAND_SPECIES : MEADOW_SPECIES;
      const id = pool[Math.floor(worldCellHash(face, ix, iy, 43) * pool.length)]!;
      candidates.push({
        dist,
        item: {
          uid: `${face}:${ix}:${iy}`,
          id,
          worldPos,
          normal: dir,
          yaw: worldCellHash(face, ix, iy, 47) * Math.PI * 2,
          scale: 0.78 + worldCellHash(face, ix, iy, 53) * 0.45,
          phase: worldCellHash(face, ix, iy, 59),
        },
      });
    });

    candidates.sort((a, b) => a.dist - b.dist);
    this.placements = candidates.slice(0, maxTotal).map((c) => c.item);
    for (const hero of this.heroFlowers.values()) {
      hero.instance.dispose();
      for (const mat of hero.ownedMaterials) mat.dispose();
    }
    this.heroFlowers.clear();

    const heroCandidates: FlowerPlacement[] = [];
    const staticGrouped = new Map<string, FlowerPlacement[]>();
    const neededSkinned = new Set<string>();
    const neededStatic = new Set<string>();

    for (const p of this.placements) {
      const d = distance(p.worldPos, origin);
      if (d <= HERO_RADIUS && heroCandidates.length < HERO_MAX) {
        const lod: 0 | 1 = d <= 8.5 ? 0 : 1;
        neededSkinned.add(summerKey(p.id, lod));
        heroCandidates.push(p);
      } else {
        const k = summerKey(p.id, 1);
        neededStatic.add(k);
        let list = staticGrouped.get(k);
        if (list === undefined) {
          list = [];
          staticGrouped.set(k, list);
        }
        list.push(p);
      }
    }

    this.heroCandidates = heroCandidates;
    this.staticGrouped = staticGrouped;
    this.staticDirty = true;

    for (const k of neededSkinned) this.ensureSkinned(k);
    for (const k of neededStatic) this.ensureStatic(k);
    for (const [key, layer] of [...this.staticLayers]) {
      if (!neededStatic.has(key)) {
        for (const m of layer.meshes) {
          m.removeFromParent();
          m.geometry.dispose();
          m.dispose();
        }
        layer.handle.release();
        this.staticLayers.delete(key);
      }
    }
  }

  private syncHeroAndStatic(dt: number): void {
    const anchor = this.anchorPos;
    if (anchor === null) return;

    // 1. 增量挂载已就绪的近景骨骼花卉（相对 anchorPos 一次定位，每帧仅推进骨骼风摆）
    for (const p of this.heroCandidates) {
      if (this.heroFlowers.has(p.uid)) continue;
      const d = distance(p.worldPos, anchor);
      const primary = summerKey(p.id, d <= 8.5 ? 0 : 1);
      const fallback = summerKey(p.id, 1);
      const handle = this.skinnedHandles.get(primary) ?? this.skinnedHandles.get(fallback);
      if (handle === undefined) continue;
      const inst = new SkinnedInstance(handle.resource, p.phase, 1);
      const ownedMaterials: MeshStandardNodeMaterial[] = [];
      if (this.onMaterial !== undefined) {
        inst.root.traverse((obj) => {
          const mesh = obj as unknown as { isMesh?: boolean; material?: Material | Material[] };
          if (mesh.isMesh !== true || !mesh.material) return;
          const converted = convertMaterialSlot(mesh.material);
          ownedMaterials.push(...converted.owned);
          mesh.material = converted.material;
          const matList = Array.isArray(converted.material) ? converted.material : [converted.material];
          for (const m of matList) {
            if (!this.hookedHeroMaterials.has(m)) {
              this.hookedHeroMaterials.add(m);
              this.onMaterial?.(m);
            }
          }
        });
      }
      inst.root.scale.setScalar(p.scale);
      inst.root.position.set(
        p.worldPos[0] - anchor[0] - p.normal[0] * FLOWER_SINK,
        p.worldPos[1] - anchor[1] - p.normal[1] * FLOWER_SINK,
        p.worldPos[2] - anchor[2] - p.normal[2] * FLOWER_SINK,
      );
      orientVerticalY(p.normal, p.yaw, this.tmpQuat);
      inst.root.quaternion.copy(this.tmpQuat);
      this.root.add(inst.root);
      this.heroFlowers.set(p.uid, { uid: p.uid, key: handle.key, placement: p, instance: inst, ownedMaterials });
    }

    for (const hero of this.heroFlowers.values()) {
      hero.instance.update(dt);
    }

    // 2. 中远景静态烘焙 L1 实例化：仅在重建或新资源到达时上传矩阵，零每帧重传
    if (this.staticDirty) {
      this.staticDirty = false;
      for (const [key, layer] of this.staticLayers) {
        const items = this.staticGrouped.get(key) ?? [];
        this.uploadStaticLayer(layer, items, anchor);
      }
    }
  }

  private uploadStaticLayer(layer: StaticFlowerLayer, items: readonly FlowerPlacement[], anchor: Vec3): void {
    const count = Math.min(items.length, STATIC_MAX);
    for (const mesh of layer.meshes) {
      mesh.count = count;
      mesh.visible = count > 0;
      for (let i = 0; i < count; i++) {
        const p = items[i]!;
        this.tmpPos.set(
          p.worldPos[0] - anchor[0] - p.normal[0] * FLOWER_SINK,
          p.worldPos[1] - anchor[1] - p.normal[1] * FLOWER_SINK,
          p.worldPos[2] - anchor[2] - p.normal[2] * FLOWER_SINK,
        );
        this.tmpNorm.set(p.normal[0], p.normal[1], p.normal[2]).normalize();
        this.tmpQuat.setFromUnitVectors(this.tmpUp, this.tmpNorm);
        this.tmpYaw.setFromAxisAngle(this.tmpUp, p.yaw);
        this.tmpQuat.multiply(this.tmpYaw);
        this.tmpScale.setScalar(p.scale);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        mesh.setMatrixAt(i, this.tmpMat);
      }
      if (count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
    }
  }

  private ensureSkinned(key: string): void {
    if (this.disposed || this.skinnedHandles.has(key) || this.loadingSkinned.has(key)) return;
    this.loadingSkinned.add(key);
    const gen = this.generation;
    this.skinnedStore.acquire(key).then(
      (handle) => {
        this.loadingSkinned.delete(key);
        if (this.disposed || gen !== this.generation) {
          handle.release();
          return;
        }
        try {
          this.skinnedHandles.set(key, handle);
        } catch (error) {
          handle.release();
          if (this.loadErrors.length < 16) this.loadErrors.push(`skinned:${key}: ${String(error)}`);
        }
      },
      (error: unknown) => {
        this.loadingSkinned.delete(key);
        if (this.loadErrors.length < 16) this.loadErrors.push(`skinned:${key}: ${String(error)}`);
      },
    );
  }

  private ensureStatic(key: string): void {
    if (this.disposed || this.staticLayers.has(key) || this.loadingStatic.has(key)) return;
    this.loadingStatic.add(key);
    const gen = this.generation;
    this.staticStore.acquire(key).then(
      (handle) => {
        this.loadingStatic.delete(key);
        if (this.disposed || gen !== this.generation) {
          handle.release();
          return;
        }
        const createdMeshes: InstancedMesh[] = [];
        const createdGeometries: BufferGeometry[] = [];
        const ownedMaterials: MeshStandardNodeMaterial[] = [];
        try {
          const batches = bakeStaticFlowerBatches(handle.resource);
          if (batches.length === 0) {
            throw new Error('static summer GLB contains no renderable mesh: ' + key);
          }
          const hookedMaterials = new Set<MeshStandardNodeMaterial>();
          for (const batch of batches) {
            createdGeometries.push(batch.geometry);
            const converted = convertMaterialSlot(batch.material);
            ownedMaterials.push(...converted.owned);
            const matList = Array.isArray(converted.material) ? converted.material : [converted.material];
            for (const m of matList) {
              if (!hookedMaterials.has(m)) {
                hookedMaterials.add(m);
                this.onMaterial?.(m);
              }
            }
            const mesh = new InstancedMesh(batch.geometry, converted.material, STATIC_MAX);
            mesh.count = 0;
            mesh.visible = false;
            mesh.frustumCulled = true;
            this.root.add(mesh);
            createdMeshes.push(mesh);
          }
          const layer: StaticFlowerLayer = { key, handle, meshes: createdMeshes, ownedMaterials };
          this.staticLayers.set(key, layer);
          if (this.anchorPos !== null) {
            const items = this.staticGrouped.get(key) ?? [];
            if (items.length > 0) this.uploadStaticLayer(layer, items, this.anchorPos);
          }
        } catch (error) {
          for (const m of createdMeshes) {
            m.removeFromParent();
            m.dispose();
          }
          for (const g of createdGeometries) g.dispose();
          for (const mat of ownedMaterials) mat.dispose();
          handle.release();
          if (this.loadErrors.length < 16) this.loadErrors.push(`static:${key}: ${String(error)}`);
        }
      },
      (error: unknown) => {
        this.loadingStatic.delete(key);
        if (this.loadErrors.length < 16) this.loadErrors.push(`static:${key}: ${String(error)}`);
      },
    );
  }

  reset(): void {
    this.generation++;
    for (const hero of this.heroFlowers.values()) {
      hero.instance.dispose();
      for (const mat of hero.ownedMaterials) mat.dispose();
    }
    this.heroFlowers.clear();
    for (const handle of this.skinnedHandles.values()) handle.release();
    this.skinnedHandles.clear();
    for (const layer of this.staticLayers.values()) {
      for (const m of layer.meshes) { m.removeFromParent(); m.geometry.dispose(); m.dispose(); }
      for (const mat of layer.ownedMaterials) mat.dispose();
      layer.handle.release();
    }
    this.staticLayers.clear();
    this.loadingSkinned.clear();
    this.loadingStatic.clear();
    this.placements = [];
    this.heroCandidates = [];
    this.staticGrouped.clear();
    this.staticDirty = false;
    this.anchorDir = null;
    this.anchorPos = null;
    this.anchorGroundKey = undefined;
    this.anchorDensityScale = undefined;
    this.root.visible = false;
  }

  /** 只读查询：返回当前已加载且可见的夏野花卉物种及精确世界坐标（供图鉴扫描收录与 3D 微标投影）。 */
  nearbySpecies(cameraPos: Vec3): { id: string; distance: number; worldPos: Vec3 }[] {
    if (!this.root.visible) return [];
    const nearest = new Map<string, { distance: number; worldPos: Vec3 }>();
    for (const hero of this.heroFlowers.values()) {
      const d = distance(hero.placement.worldPos, cameraPos);
      const prev = nearest.get(hero.placement.id);
      if (prev === undefined || d < prev.distance) nearest.set(hero.placement.id, { distance: d, worldPos: hero.placement.worldPos });
    }
    for (const p of this.placements) {
      if (!this.staticLayers.has(summerKey(p.id, 1))) continue;
      const d = distance(p.worldPos, cameraPos);
      const prev = nearest.get(p.id);
      if (prev === undefined || d < prev.distance) nearest.set(p.id, { distance: d, worldPos: p.worldPos });
    }
    return [...nearest.entries()].map(([id, info]) => ({ id, distance: info.distance, worldPos: info.worldPos }));
  }

  diagnostics(): SummerMeadowDiagnostics {
    const plannedStaticCount = Math.max(0, this.placements.length - this.heroFlowers.size);
    let mountedStaticInstances = 0;
    for (const layer of this.staticLayers.values()) {
      const first = layer.meshes[0];
      if (first && first.visible) mountedStaticInstances += first.count;
    }
    return {
      visible: this.root.visible,
      heroSkinnedCount: this.heroFlowers.size,
      midStaticCount: plannedStaticCount,
      plannedStaticCount,
      mountedStaticInstances,
      loadedSkinnedAssets: [...this.skinnedHandles.keys()].sort(),
      loadedStaticAssets: [...this.staticLayers.keys()].sort(),
      skinnedStore: this.skinnedStore.stats(),
      staticStore: this.staticStore.stats(),
      errors: [...this.loadErrors],
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    this.skinnedStore.dispose();
    this.staticStore.dispose();
    this.skinnedLoader.dispose();
    this.staticLoader.dispose();
    this.scene.remove(this.root);
  }
}
