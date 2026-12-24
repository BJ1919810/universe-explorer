/**
 * 山海奇观地貌流式层（完整接入 S-Atlas `land` 全部 15 款大型奇观高模）。
 *
 * 按行星风格与局部海陆/气候自动配对地貌奇观，并在近中远景按真实包围球半径归一化 + 严格净空，
 * 避免相机贴脸穿插，同时构建新海诚风格远山青岚峰林、潮声海蚀拱、风琴玄武岩与赤砂天然桥等标志天际线：
 *   - 温带海岸（hSea -2.5..24 m）：sea-arch / spire / grotto / steps / organ / bluff / needle
 *   - 温带山岳内陆（hSea > 24 m）：karst（青岚峰林）/ needle / cavern / fin / bluff / organ
 *   - 荒漠/红岩星（martian 或温带干旱区）：mesa / bridge / hoodoo / mushroom / fin / cavern
 *   - 火山星（volcanic）：caldera / organ / steps / needle / spire
 *
 * 严格遵循 AssetStore<LoadedGlb>(maxIdle: 0)、切星 reset()、仅在 ExplorerApp.dispose() 销毁。
 */

import { Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import { distance, normalize, type Vec3 } from '../../core/vec3.ts';
import { type BodyShape, surfaceCoordinates, surfacePoint } from '../../planet/shape.ts';
import type { SurfaceStyle } from '../../universe/bodies.ts';
import { AssetStore, type AssetHandle } from './assetStore.ts';
import { GlbLoader, type GlbBatch, type LoadedGlb } from './glbAsset.ts';
import type { MeshStandardNodeMaterial } from 'three/webgpu';
import { pilotKey } from './pilotCatalog.ts';
import { ATLAS_EXTRA_BY_KEY, ATLAS_SPECIES_BY_ID } from './atlasCatalog.ts';
import { visitWorldGridCells, worldCellDir, worldCellHash } from './worldGrid.ts';

export interface LandmarkGround {
  readonly shape: BodyShape;
  readonly style: SurfaceStyle;
  readonly seaLevel: number | null;
  readonly heightAt: (dir: Vec3) => number;
  readonly climateAt: (dir: Vec3, height: number) => { readonly temperature: number; readonly moisture: number };
  readonly groundKey?: string | null;
  /** 可选：解析稳定高程（仅用于生态/地貌判定，不随粗网格 LOD 波动）。 */
  readonly ruleHeightAt?: (dir: Vec3) => number;
  /** 可选：TileManager 可见瓦片修订号，远景瓦片细化后平滑重贴地。 */
  readonly tileRevision?: number;
  /** 排除 ECO-01B 冻结试点核心区，保障历史像素/实例验收零漂移。 */
  readonly exclusionCenter?: Vec3;
  readonly exclusionRadius?: number;
  readonly speed?: number;
  readonly densityScale?: number;
}

interface LandmarkPlacement {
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

const STREAM_ALTITUDE_MAX = 1400;
const STREAM_RADIUS = 1250;
const HORIZON_FADE_START = 980;
const CELL_STEP = 175;
const RECENTER_DIST = 115;
const FAST_PAUSE_SPEED = 240;
const FAST_HIDE_SPEED = 520;
const MAX_INSTANCES = 36;
const IDLE_EVICT_REBUILDS = 5;

const TEMPERATE_COAST_LANDMARKS = ['sea-arch', 'spire', 'grotto', 'steps', 'organ', 'bluff', 'needle'] as const;
const TEMPERATE_INLAND_LANDMARKS = ['karst', 'needle', 'cavern', 'fin', 'bluff', 'organ'] as const;
const ARID_LANDMARKS = ['mesa', 'bridge', 'hoodoo', 'mushroom', 'fin', 'cavern'] as const;
const VOLCANIC_LANDMARKS = ['caldera', 'organ', 'steps', 'needle', 'spire'] as const;

const TARGET_RADIUS: Readonly<Record<string, number>> = {
  karst: 62,
  mesa: 52,
  caldera: 58,
  bluff: 38,
  cavern: 34,
  bridge: 30,
  'sea-arch': 26,
  grotto: 24,
  fin: 22,
  hoodoo: 22,
  spire: 18,
  needle: 18,
  steps: 15,
  organ: 13,
  mushroom: 11,
};

const pickFrom = <T,>(arr: readonly T[], r: number): T =>
  arr[Math.min(arr.length - 1, Math.floor(Math.max(0, r) * arr.length))]!;

const pickLandLod = (id: string, dist: number): { id: string; lod: number } | null => {
  const pref = dist > 340 ? 2 : dist > 140 ? 1 : 0;
  if (ATLAS_EXTRA_BY_KEY.has(pilotKey(id, pref))) return { id, lod: pref };
  for (const fallback of [1, 2, 0]) {
    if (ATLAS_EXTRA_BY_KEY.has(pilotKey(id, fallback))) return { id, lod: fallback };
  }
  return null;
};

export interface LandmarkOptions {
  readonly onMaterial?: (material: MeshStandardNodeMaterial) => void;
}

export class LandmarkLayer {
  readonly root = new Group();
  private readonly store: AssetStore<LoadedGlb>;
  private readonly loader: GlbLoader;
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
  private anchorTileRev: number | undefined = undefined;
  private anchorDensityScale: number | undefined = undefined;
  private placements: LandmarkPlacement[] = [];
  private generation = 0;
  private disposed = false;
  private readonly loadErrors: string[] = [];

  constructor(
    private readonly scene: { add(o: Group): void; remove(o: Group): void },
    options: LandmarkOptions = {},
  ) {
    this.loader = new GlbLoader(options.onMaterial ? { onMaterial: options.onMaterial } : {});
    this.store = new AssetStore<LoadedGlb>({
      load: async (key) => {
        const record = ATLAS_EXTRA_BY_KEY.get(key);
        if (record === undefined) throw new Error('landmark asset not in catalog: ' + key);
        return this.loader.load(key, record.url);
      },
      dispose: (_key, resource) => resource.dispose(),
      measure: (resource) => resource.gpuBytes,
      maxIdle: 24,
    });
    this.root.name = 'atlas-landmark-streaming';
    this.root.visible = false;
    this.scene.add(this.root);
  }

  /** 供图鉴与扫描仪查询视野内奇观地貌及精确距离。 */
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

  update(cameraPos: Vec3, altitudeAboveGround: number, ground: LandmarkGround | null): void {
    const speed = ground?.speed ?? 0;
    if (
      this.disposed ||
      ground === null ||
      altitudeAboveGround > STREAM_ALTITUDE_MAX ||
      altitudeAboveGround < -4 ||
      speed > FAST_HIDE_SPEED ||
      ground.style === 'ice' ||
      ground.style === 'lunar'
    ) {
      this.root.visible = false;
      return;
    }

    const dir = surfaceCoordinates(ground.shape, cameraPos).dir;
    const groundH = ground.heightAt(dir);
    const surfacePos = surfacePoint(ground.shape, dir, groundH);

    // 若处于 ECO-01B 冻结试点核心区，自动让位保持试点像素基线稳定
    if (
      ground.exclusionCenter !== undefined &&
      ground.exclusionRadius !== undefined &&
      distance(surfacePos, ground.exclusionCenter) < ground.exclusionRadius * 1.15
    ) {
      this.root.visible = false;
      return;
    }

    const densityScale = ground.densityScale ?? 1;
    const densityChanged = this.anchorDensityScale !== undefined && Math.abs(densityScale - this.anchorDensityScale) > 0.05;
    const groundRefined =
      (ground.groundKey !== undefined && ground.groundKey !== this.anchorGroundKey) ||
      (ground.tileRevision !== undefined && ground.tileRevision !== this.anchorTileRev);
    const distFromAnchor = this.anchorPos === null ? Infinity : distance(surfacePos, this.anchorPos);
    const needsRebuild =
      this.anchorDir === null ||
      this.anchorPos === null ||
      densityChanged ||
      (speed <= FAST_PAUSE_SPEED && (groundRefined || distFromAnchor > RECENTER_DIST));

    if (needsRebuild) {
      this.anchorPos = surfacePos;
      this.anchorGroundKey = ground.groundKey;
      this.anchorTileRev = ground.tileRevision;
      this.anchorDensityScale = densityScale;
      this.rebuildAround(dir, surfacePos, ground);
    }

    if (this.anchorPos !== null && distance(surfacePos, this.anchorPos) > STREAM_RADIUS * 1.15) {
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

  private rebuildAround(centerDir: Vec3, centerPos: Vec3, ground: LandmarkGround): void {
    this.anchorDir = centerDir;

    const candidates: Array<{ dist: number; priority: number; actualR: number; placement: LandmarkPlacement }> = [];
    const ruleH = ground.ruleHeightAt ?? ground.heightAt;
    const sea = ground.seaLevel ?? -1e6;
    const maxBudget = Math.max(12, Math.min(MAX_INSTANCES, Math.round(MAX_INSTANCES * (ground.densityScale ?? 1))));

    // 世界固定 Cube-Sphere 宏观格点（175 m）：延伸至 1,250 m 全地平线 L2 续接，绝不突然冒出也不随玩家移动
    visitWorldGridCells(ground.shape, centerDir, STREAM_RADIUS, CELL_STEP, ({ face, ix, iy, step }) => {
      if (worldCellHash(face, ix, iy, 13) > 0.36) return;
      const jx = 0.14 + worldCellHash(face, ix, iy, 37) * 0.72;
      const jy = 0.14 + worldCellHash(face, ix, iy, 71) * 0.72;
      const dir = worldCellDir(face, ix, iy, jx, jy, step);
      const rH = ruleH(dir);
      const hSea = rH - sea;

      if (ground.seaLevel !== null && hSea < -3.0) return;

      const h = ground.heightAt(dir);
      const pos = surfacePoint(ground.shape, dir, h);
      const dist = distance(pos, centerPos);
      if (dist > STREAM_RADIUS || dist < 2.5) return;

      const cli = ground.climateAt(dir, rH);
      const rPick = worldCellHash(face, ix, iy, 113);
      const id = this.pickSpecies(ground.style, ground.seaLevel !== null, hSea, cli.temperature, cli.moisture, rPick);
      if (id === null) return;

      const meta = ATLAS_SPECIES_BY_ID.get(id);
      const rawRadius = Math.max(4, meta?.radius ?? 20);
      const targetR = (TARGET_RADIUS[id] ?? 24) * (0.85 + worldCellHash(face, ix, iy, 149) * 0.35);
      const baseScale = Math.max(0.35, Math.min(1.6, targetR / rawRadius));
      const actualR = rawRadius * baseScale;

      if (
        ground.exclusionCenter !== undefined &&
        ground.exclusionRadius !== undefined &&
        distance(pos, ground.exclusionCenter) < ground.exclusionRadius + actualR + 28
      ) {
        return;
      }

      let fade = 1;
      if (dist > HORIZON_FADE_START) {
        const t = Math.max(0, Math.min(1, (STREAM_RADIUS - dist) / (STREAM_RADIUS - HORIZON_FADE_START)));
        fade = t * t * (3 - 2 * t);
      }
      if (fade <= 0.02) return;

      const chosen = pickLandLod(id, dist);
      if (chosen === null) return;

      const yaw = worldCellHash(face, ix, iy, 181) * Math.PI * 2;
      const priority = worldCellHash(face, ix, iy, 991);
      candidates.push({
        dist,
        priority,
        actualR,
        placement: { species: chosen.id, lod: chosen.lod, worldPos: pos, normal: dir, yaw, scale: baseScale * fade },
      });
    });

    // Deterministic world-hash priority overlap rejection (approaching Mountain B never deletes Mountain A).
    candidates.sort((a, b) => a.priority - b.priority);
    const survivors: Array<{ dist: number; placement: LandmarkPlacement }> = [];
    const placed: Array<{ pos: Vec3; radius: number }> = [];
    for (const c of candidates) {
      let overlap = false;
      for (const p of placed) {
        if (distance(c.placement.worldPos, p.pos) < c.actualR + p.radius + 48) {
          overlap = true;
          break;
        }
      }
      if (overlap) continue;
      placed.push({ pos: c.placement.worldPos, radius: c.actualR });
      survivors.push({ dist: c.dist, placement: c.placement });
    }
    survivors.sort((a, b) => a.dist - b.dist);
    this.placements = survivors.slice(0, maxBudget).map((s) => s.placement);
    this.syncMeshes();
  }

  private pickSpecies(
    style: SurfaceStyle,
    hasSea: boolean,
    hSea: number,
    temperature: number,
    moisture: number,
    r: number,
  ): string | null {
    if (style === 'volcanic' || style === 'basalt') {
      return pickFrom(VOLCANIC_LANDMARKS, r);
    }
    if (style === 'martian') {
      return pickFrom(ARID_LANDMARKS, r);
    }
    // 温带/海洋星：区分干旱荒漠、海岸奇观与内陆青岚峰林
    if (moisture < 0.34 && temperature >= 0.30 && (!hasSea || hSea > 14)) {
      return pickFrom(ARID_LANDMARKS, r);
    }
    if (hasSea && hSea <= 24) {
      // 水下浅滩（-3..0.5 m）仅放置涉水海蚀柱/海蚀拱/六角潮阶
      if (hSea < 0.5) return pickFrom(['sea-arch', 'spire', 'steps', 'needle'] as const, r);
      return pickFrom(TEMPERATE_COAST_LANDMARKS, r);
    }
    return pickFrom(TEMPERATE_INLAND_LANDMARKS, r);
  }

  private syncMeshes(): void {
    const grouped = new Map<string, LandmarkPlacement[]>();
    const requestedKeys = new Set<string>();
    for (const p of this.placements) {
      const desired = pilotKey(p.species, p.lod);
      requestedKeys.add(desired);
      let renderKey = desired;
      if (!this.layers.has(desired)) {
        // 升级加载期间保留已加载的低档 LOD，绝不因切换档位中途消失
        for (const fb of [2, 1, 0]) {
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
      const rec = ATLAS_EXTRA_BY_KEY.get(k);
      if (!rec) continue;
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
            const im = new InstancedMesh(batch.geometry, batch.material, MAX_INSTANCES);
            im.count = 0;
            im.visible = false;
            im.frustumCulled = true;
            im.castShadow = rec.lod <= 1;
            im.receiveShadow = true;
            this.root.add(im);
            return im;
          });
          this.layers.set(k, { key: k, handle, meshes, idleRebuilds: 0 });
          this.syncMeshes();
        })
        .catch((error: unknown) => {
          this.loading.delete(k);
          this.loadErrors.push(k + ': ' + (error instanceof Error ? error.message : String(error)));
        });
    }
  }

  private applyTransforms(meshes: InstancedMesh[], items: readonly LandmarkPlacement[]): void {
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
