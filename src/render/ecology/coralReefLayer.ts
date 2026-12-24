/**
 * 海底珊瑚礁、巨藻林与深海黑岩热泉流式层（完整接入 S-Atlas `reef` 全部 30 款高模）。
 *
 * 在任意拥有海洋的行星（0001、地球、程序化海洋星）中：
 *   - 浅滩（水深 0.65–10.5 m）：钙质礁盘、花园珊瑚丘、10 款彩珊瑚、海绵、海葵、砗磲、鳗草与海草坪，
 *     水上低空俯瞰即呈动漫通透翡翠浅滩珊瑚斑块，潜入水下则近景清晰可辨；
 *   - 中深海（水深 7.5–26 m）：6 m 巨藻林柱、裙带藻、红藻、马尾藻、羽毛管虫与可穿越礁洞；
 *   - 深海（水深 ≥ 16 m）：海底烟囱群与黑岩热泉。
 *
 * 严格遵循 AssetStore<LoadedGlb>(maxIdle: 0)、切星 reset()、仅在 ExplorerApp.dispose() 销毁。
 */

import { Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import { add, distance, normalize, scale, sub, type Vec3 } from '../../core/vec3.ts';
import { type BodyShape, surfaceCoordinates, surfacePoint } from '../../planet/shape.ts';
import { AssetStore, type AssetHandle } from './assetStore.ts';
import { GlbLoader, type GlbBatch, type LoadedGlb } from './glbAsset.ts';
import { pilotKey } from './pilotCatalog.ts';
import { ATLAS_EXTRA_BY_KEY } from './atlasCatalog.ts';
import type { UnderwaterOptics } from '../underwaterOptics.ts';
import { localTangentBasis, visitWorldGridCells, worldCellDir, worldCellHash } from './worldGrid.ts';

export interface CoralReefGround {
  readonly shape: BodyShape;
  readonly seaLevel: number;
  readonly heightAt: (dir: Vec3) => number;
  readonly groundKey?: string | null;
  readonly speed?: number;
  readonly densityScale?: number;
}

interface ReefPlacement {
  readonly species: string;
  readonly lod: number;
  readonly worldPos: Vec3;
  readonly normal: Vec3;
  readonly yaw: number;
  readonly scale: number;
}

interface BatchLayer {
  readonly key: string;
  readonly handle: AssetHandle<LoadedGlb>;
  readonly meshes: InstancedMesh[];
  idleRebuilds: number;
}

const STREAM_ALTITUDE_MAX = 72;
const STREAM_RADIUS = 64;
const CELL_STEP = 8.4;
const RECENTER_DIST = 26;
const FAST_PAUSE_SPEED = 95;
const FAST_HIDE_SPEED = 200;
const MAX_INSTANCES = 240;
const IDLE_EVICT_REBUILDS = 4;

const SHALLOW_CORALS = [
  'staghorn', 'pocillopora', 'seafan', 'goldwhip', 'table',
  'lettuce', 'discs', 'brain', 'starpolyps', 'bubble',
] as const;

const SHALLOW_SOFT = [
  'barrel', 'pipes', 'cup', 'rose', 'jade', 'clam',
  'eelgrass', 'paddle', 'grapes', 'sea-lettuce',
] as const;

const SHALLOW_BASE = ['reef-shelf', 'bommie'] as const;

const MID_KELP = [
  'kelp', 'wakame', 'dulse', 'sargassum', 'plume',
  'seafan', 'goldwhip', 'barrel', 'pipes', 'swim-through',
] as const;

const DEEP_VENT = ['vent', 'chimney', 'reef-shelf', 'swim-through', 'kelp', 'plume'] as const;

const LARGE_REEF = new Set<string>(['swim-through', 'vent', 'chimney', 'reef-shelf', 'bommie', 'kelp']);

const pickFrom = <T,>(arr: readonly T[], r: number): T =>
  arr[Math.min(arr.length - 1, Math.floor(Math.max(0, r) * arr.length))]!;

const pickReefLod = (id: string, preferredLod: number): { id: string; lod: number } | null => {
  if (ATLAS_EXTRA_BY_KEY.has(pilotKey(id, preferredLod))) return { id, lod: preferredLod };
  for (const fallback of [1, 0]) {
    if (ATLAS_EXTRA_BY_KEY.has(pilotKey(id, fallback))) return { id, lod: fallback };
  }
  return null;
};

export class CoralReefLayer {
  readonly root = new Group();
  private readonly store: AssetStore<LoadedGlb>;
  private readonly loader = new GlbLoader();
  private readonly layers = new Map<string, BatchLayer>();
  private readonly loading = new Set<string>();
  private readonly tmpMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpUp = new Vector3(0, 1, 0);
  private readonly tmpNorm = new Vector3();
  private readonly tmpYaw = new Quaternion();
  private anchorDir: Vec3 | null = null;
  private anchorPos: Vec3 | null = null;
  private anchorGroundKey: string | null | undefined = undefined;
  private anchorDensityScale: number | undefined = undefined;
  private placements: ReefPlacement[] = [];
  private generation = 0;
  private disposed = false;
  private readonly loadErrors: string[] = [];

  constructor(
    private readonly scene: { add(o: Group): void; remove(o: Group): void },
    private readonly underwaterOptics?: UnderwaterOptics,
  ) {
    this.store = new AssetStore<LoadedGlb>({
      load: async (key) => {
        const record = ATLAS_EXTRA_BY_KEY.get(key);
        if (record === undefined) throw new Error('coral reef asset not in catalog: ' + key);
        return this.loader.load(key, record.url);
      },
      dispose: (_key, resource) => resource.dispose(),
      measure: (resource) => resource.gpuBytes,
      maxIdle: 24,
    });
    this.root.name = 'atlas-coral-reef-streaming';
    this.root.visible = false;
    this.scene.add(this.root);
  }

  /** 供图鉴与扫描仪查询周围海底珊瑚/热泉物种及世界位置。 */
  nearbySpecies(cameraPos: Vec3): Array<{ id: string; distance: number; worldPos: Vec3 }> {
    if (!this.root.visible || this.placements.length === 0) return [];
    const best = new Map<string, { distance: number; worldPos: Vec3 }>();
    for (const p of this.placements) {
      const d = distance(cameraPos, p.worldPos);
      const prev = best.get(p.species);
      if (prev === undefined || d < prev.distance) {
        best.set(p.species, { distance: d, worldPos: p.worldPos });
      }
    }
    const out: Array<{ id: string; distance: number; worldPos: Vec3 }> = [];
    for (const [id, info] of best) out.push({ id, distance: info.distance, worldPos: info.worldPos });
    return out;
  }

  diagnostics() {
    return {
      visible: this.root.visible,
      placements: this.placements.length,
      loadedLayers: this.layers.size,
      pending: [...this.loading],
      errors: [...this.loadErrors],
      store: this.store.stats(),
      instances:
        this.layers.size === 0
          ? 0
          : [...this.layers.values()].reduce((n, l) => n + l.meshes.reduce((s, m) => s + m.count, 0), 0),
    };
  }

  update(cameraPos: Vec3, altitudeAboveSea: number, ground: CoralReefGround | null): void {
    const speed = ground?.speed ?? 0;
    if (this.disposed || ground === null || altitudeAboveSea > STREAM_ALTITUDE_MAX || speed > FAST_HIDE_SPEED) {
      this.root.visible = false;
      return;
    }

    const dir = surfaceCoordinates(ground.shape, cameraPos).dir;
    const seaPos = surfacePoint(ground.shape, dir, ground.seaLevel);

    const densityScale = ground.densityScale ?? 1;
    const densityChanged = this.anchorDensityScale !== undefined && Math.abs(densityScale - this.anchorDensityScale) > 0.05;
    const groundRefined = ground.groundKey !== undefined && ground.groundKey !== this.anchorGroundKey;
    const distFromAnchor = this.anchorPos === null ? Infinity : distance(seaPos, this.anchorPos);
    const needsRebuild =
      this.anchorDir === null ||
      this.anchorPos === null ||
      densityChanged ||
      (speed <= FAST_PAUSE_SPEED && (groundRefined || distFromAnchor > RECENTER_DIST));

    if (needsRebuild) {
      this.anchorPos = seaPos;
      this.anchorGroundKey = ground.groundKey;
      this.anchorDensityScale = densityScale;
      this.rebuildAround(dir, seaPos, ground);
    }

    if (this.anchorPos !== null && distance(seaPos, this.anchorPos) > STREAM_RADIUS * 1.15) {
      this.root.visible = false;
      return;
    }

    this.root.visible = this.placements.length > 0;
    if (this.root.visible && this.anchorPos !== null) {
      this.root.position.set(
        this.anchorPos[0] - cameraPos[0],
        this.anchorPos[1] - cameraPos[1],
        this.anchorPos[2] - cameraPos[2],
      );
    }
  }

  private rebuildAround(centerDir: Vec3, centerPos: Vec3, ground: CoralReefGround): void {
    this.anchorDir = centerDir;
    const { t1, t2 } = localTangentBasis(centerDir);

    const candidates: Array<{ dist: number; item: ReefPlacement; isLarge: boolean; minClear: number }> = [];
    const R = Math.hypot(centerPos[0], centerPos[1], centerPos[2]);
    const eps = 1.2 / Math.max(1000, R);
    const densityScale = ground.densityScale ?? 1;
    const maxBudget = Math.max(80, Math.min(MAX_INSTANCES, Math.round(MAX_INSTANCES * densityScale)));

    // 世界固定 Cube-Sphere 格点：所有珊瑚/巨藻/热泉永久扎根在海床坐标，按距离排序后再限流杜绝北/东侧截断。
    visitWorldGridCells(ground.shape, centerDir, STREAM_RADIUS, CELL_STEP, ({ face, ix, iy, step }) => {
      const count = 1 + Math.floor(worldCellHash(face, ix, iy, 17) * 2.4);
      for (let k = 0; k < count; k++) {
        const jx = 0.08 + worldCellHash(face, ix, iy, 41 + k * 7) * 0.84;
        const jy = 0.08 + worldCellHash(face, ix, iy, 67 + k * 13) * 0.84;
        const dir = worldCellDir(face, ix, iy, jx, jy, step);
        const h = ground.heightAt(dir);
        const waterDepth = ground.seaLevel - h;
        if (waterDepth < 0.65 || waterDepth > 68) continue;

        const pos = surfacePoint(ground.shape, dir, h);
        const dist = distance(pos, centerPos);
        if (dist > STREAM_RADIUS) continue;

        const h1 = ground.heightAt(normalize(add(dir, scale(t1, eps))));
        const h2 = ground.heightAt(normalize(add(dir, scale(t2, eps))));
        const dx = (h1 - h) / 1.2;
        const dy = (h2 - h) / 1.2;
        const slope = Math.min(1, Math.hypot(dx, dy));
        if (slope > 0.72) continue;

        const rPick = worldCellHash(face, ix, iy, 103 + k * 19);
        const rVar = worldCellHash(face, ix, iy, 157 + k * 23);
        const chosen = this.chooseReefSpecies(waterDepth, rPick, rVar, dist);
        if (chosen === null) continue;

        const isLarge = LARGE_REEF.has(chosen.id);
        const minClear = chosen.id === 'swim-through' ? 9.5 : chosen.id === 'kelp' ? 4.5 : 5.5;

        const sRand = worldCellHash(face, ix, iy, 193 + k * 31);
        const yaw = worldCellHash(face, ix, iy, 229 + k * 37) * Math.PI * 2;
        let scl = chosen.id === 'reef-shelf' || chosen.id === 'bommie' ? 1.15 + sRand * 0.85 : 0.9 + sRand * 0.65;
        if (chosen.id === 'kelp') {
          scl = Math.min(0.65 + sRand * 0.55, Math.max(0.35, (waterDepth - 1.2) / 6.5));
        } else if (chosen.id === 'swim-through') {
          scl = Math.min(0.95 + sRand * 0.45, Math.max(0.45, (waterDepth - 1.0) / 4.2));
        }

        const isUpright = chosen.id === 'kelp' || chosen.id === 'chimney' || chosen.id === 'vent' || chosen.id === 'swim-through';
        const normal = isUpright
          ? dir
          : normalize(sub(sub(dir, scale(t1, dx * 0.45)), scale(t2, dy * 0.45)));

        candidates.push({
          dist,
          isLarge,
          minClear,
          item: { species: chosen.id, lod: chosen.lod, worldPos: pos, normal, yaw, scale: scl },
        });
      }
    });

    candidates.sort((a, b) => a.dist - b.dist);
    const list: ReefPlacement[] = [];
    const largePlaced: Array<{ pos: Vec3; radius: number }> = [];
    for (const c of candidates) {
      if (list.length >= maxBudget) break;
      if (c.isLarge) {
        let overlap = false;
        for (const p of largePlaced) {
          if (distance(c.item.worldPos, p.pos) < Math.max(c.minClear, p.radius)) {
            overlap = true;
            break;
          }
        }
        if (overlap) continue;
        largePlaced.push({ pos: c.item.worldPos, radius: c.minClear });
      }
      list.push(c.item);
    }

    this.placements = list;
    this.syncMeshes();
  }

  private chooseReefSpecies(
    waterDepth: number,
    r: number,
    rVar: number,
    distFromCam: number,
  ): { id: string; lod: number } | null {
    const lod = distFromCam < 10 ? 0 : 1;
    // 深海热泉带（≥ 16 m）
    if (waterDepth >= 16) {
      if (r < 0.24) return pickReefLod('vent', distFromCam < 16 ? 0 : 1);
      if (r < 0.46) return pickReefLod('chimney', distFromCam < 16 ? 0 : 1);
      if (r < 0.72) return pickReefLod(pickFrom(DEEP_VENT, rVar), lod);
      return pickReefLod(pickFrom(MID_KELP, rVar), lod);
    }
    // 中深巨藻与礁洞带（8.5 ~ 16 m）
    if (waterDepth >= 8.5) {
      if (r < 0.24) return pickReefLod('kelp', distFromCam < 16 ? 0 : 1);
      if (r < 0.34) return pickReefLod('swim-through', distFromCam < 16 ? 0 : 1);
      if (r < 0.68) return pickReefLod(pickFrom(MID_KELP, rVar), lod);
      if (r < 0.86) return pickReefLod(pickFrom(SHALLOW_CORALS, rVar), lod);
      return pickReefLod(pickFrom(SHALLOW_BASE, rVar), lod);
    }
    // 浅滩珊瑚花园（0.65 ~ 8.5 m）
    if (waterDepth < 2.2) {
      // 极浅岸边优先铺设平缓海草/石莼/脑珊瑚/月盘菇，不顶出水面
      if (r < 0.36) return pickReefLod(pickFrom(['eelgrass', 'paddle', 'sea-lettuce', 'grapes'] as const, rVar), lod);
      if (r < 0.68) return pickReefLod(pickFrom(['brain', 'discs', 'starpolyps', 'bubble', 'clam', 'rose', 'jade'] as const, rVar), lod);
      return pickReefLod('reef-shelf', lod);
    }
    if (r < 0.16) return pickReefLod(pickFrom(SHALLOW_BASE, rVar), distFromCam < 15 ? 0 : 1);
    if (r < 0.60) return pickReefLod(pickFrom(SHALLOW_CORALS, rVar), lod);
    if (r < 0.90) return pickReefLod(pickFrom(SHALLOW_SOFT, rVar), lod);
    return pickReefLod(waterDepth > 5.5 ? 'kelp' : 'plume', lod);
  }

  private syncMeshes(): void {
    const grouped = new Map<string, ReefPlacement[]>();
    const requestedKeys = new Set<string>();
    for (const p of this.placements) {
      const desired = pilotKey(p.species, p.lod);
      requestedKeys.add(desired);
      let renderKey = desired;
      if (!this.layers.has(desired)) {
        // Keep loaded L1/L0 fallback visible while higher-detail L0 loads to eliminate coral blink-out.
        for (const fb of [1, 0]) {
          const fk = pilotKey(p.species, fb);
          if (this.layers.has(fk)) {
            renderKey = fk;
            break;
          }
        }
      }
      let arr = grouped.get(renderKey);
      if (!arr) {
        arr = [];
        grouped.set(renderKey, arr);
      }
      arr.push(p);
    }

    for (const [k, layer] of [...this.layers]) {
      const items = grouped.get(k);
      if (!items || items.length === 0) {
        for (const m of layer.meshes) {
          m.count = 0;
          m.visible = false;
        }
        if (!requestedKeys.has(k)) {
          layer.idleRebuilds++;
          if (layer.idleRebuilds >= IDLE_EVICT_REBUILDS) {
            for (const m of layer.meshes) {
              this.root.remove(m);
              m.dispose();
            }
            layer.handle.release();
            this.layers.delete(k);
          }
        }
        continue;
      }
      layer.idleRebuilds = 0;
      this.applyTransforms(layer.meshes, items);
    }

    for (const k of requestedKeys) {
      if (this.layers.has(k) || this.loading.has(k)) continue;
      if (!ATLAS_EXTRA_BY_KEY.has(k)) continue;
      this.loading.add(k);
      const gen = this.generation;
      void this.store
        .acquire(k)
        .then((handle) => {
          this.loading.delete(k);
          if (this.disposed || gen !== this.generation) {
            handle.release();
            return;
          }
          const meshes = handle.resource.batches.map((batch: GlbBatch) => {
            if (this.underwaterOptics) {
              this.underwaterOptics.attach(batch.material, { shallowAtten: true });
            }
            const im = new InstancedMesh(batch.geometry, batch.material, MAX_INSTANCES);
            im.count = 0;
            im.visible = false;
            im.frustumCulled = true;
            im.castShadow = false;
            im.receiveShadow = true;
            this.root.add(im);
            return im;
          });
          this.layers.set(k, { key: k, handle, meshes, idleRebuilds: 0 });
          const current = this.placements.filter((p) => pilotKey(p.species, p.lod) === k);
          if (current.length > 0) this.applyTransforms(meshes, current);
        })
        .catch((error: unknown) => {
          this.loading.delete(k);
          this.loadErrors.push(k + ': ' + (error instanceof Error ? error.message : String(error)));
        });
    }
  }

  private applyTransforms(meshes: InstancedMesh[], items: readonly ReefPlacement[]): void {
    const anchor = this.anchorPos ?? [0, 0, 0];
    const count = Math.min(items.length, MAX_INSTANCES);
    for (let i = 0; i < count; i++) {
      const item = items[i]!;
      this.tmpPos.set(
        item.worldPos[0] - anchor[0],
        item.worldPos[1] - anchor[1],
        item.worldPos[2] - anchor[2],
      );
      this.tmpNorm.set(item.normal[0], item.normal[1], item.normal[2]).normalize();
      this.tmpQuat.setFromUnitVectors(this.tmpUp, this.tmpNorm);
      this.tmpYaw.setFromAxisAngle(this.tmpNorm, item.yaw);
      this.tmpQuat.premultiply(this.tmpYaw);
      this.tmpScale.setScalar(item.scale);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      for (const m of meshes) m.setMatrixAt(i, this.tmpMat);
    }
    for (const m of meshes) {
      m.count = count;
      m.visible = count > 0;
      m.instanceMatrix.needsUpdate = true;
      if (count > 0) m.computeBoundingSphere();
    }
  }

  reset(): void {
    this.anchorDir = null;
    this.anchorPos = null;
    this.anchorGroundKey = undefined;
    this.anchorDensityScale = undefined;
    this.placements = [];
    this.root.visible = false;
    for (const layer of this.layers.values()) {
      for (const m of layer.meshes) {
        m.count = 0;
        m.visible = false;
      }
      layer.idleRebuilds = 0;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    for (const [, layer] of this.layers) {
      for (const m of layer.meshes) {
        this.root.remove(m);
        m.dispose();
      }
      layer.handle.release();
    }
    this.layers.clear();
    this.store.dispose();
    this.loader.dispose();
    this.scene.remove(this.root);
  }
}
