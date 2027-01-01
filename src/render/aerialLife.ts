/**
 * WILD-01 空中飞鸟与昆虫生态层（世界固定 Cube-Sphere 格点 + 气候/生物群系门控）。
 *
 * 接入 flight 5 款带骨骼动画 GLB：
 *   - gull 银翼海鸥（海岸与暖湿海域上空盘旋）
 *   - swallow 剪尾家燕（温带/热带湿润陆地低空掠飞）
 *   - butterfly 琥珀斑蝶（湿润花坡/森林近地面翩飞）
 *   - dragonfly 碧针蜻蜓（湿润草甸/水岸低空悬停折返）
 *   - firefly 萤火虫（黄昏/夜间湿润林地/草甸柔光漫游）
 *
 * 关键不变量：
 *   1. 每只生物锚定于行星固定系下的确定性 Cube-Sphere 世界格点 (face, ix, iy)，
 *      轨迹围绕自身 homeDir 展开并以 float64 差分转相机相对坐标，绝不跟随玩家；
 *   2. 严格按格点气候过滤：荒漠戈壁（moisture < 0.34 且在陆地）、严寒/极地/高山裸岩
 *      （temperature < 0.36 或海拔 > 1200 m）严格零生物、零 GLB 请求；
 *   3. 太空、水下或高空飞行（AGL > 140 m）时零 GLB 请求、零 CPU 开销。
 */

import { Group, Quaternion } from 'three/webgpu';
import { add, distance, normalize, scale, type Vec3 } from '../core/vec3.ts';
import { surfaceCoordinates, surfacePoint, type BodyShape } from '../planet/shape.ts';
import { AssetStore, type AssetHandle, type AssetStoreStats } from './ecology/assetStore.ts';
import {
  localTangentBasis,
  visitWorldGridCells,
  worldCellDir,
  worldCellHash,
} from './ecology/worldGrid.ts';
import {
  FAUNA_BY_KEY,
  faunaKey,
  type FlightFaunaId,
} from './ecology/wilds/faunaCatalog.ts';
import {
  SkinnedGlbLoader,
  SkinnedInstance,
  orientForwardX,
  type LoadedSkinnedGlb,
} from './ecology/wilds/skinnedGlb.ts';

export interface AerialLifeWorld {
  readonly shape: BodyShape;
  readonly seaLevel: number;
  readonly heightAt: (dir: Vec3) => number;
  readonly climateAt: (dir: Vec3, height: number) => { readonly temperature: number; readonly moisture: number };
  /** 脚下地形瓦片键：粗网格细化后触发重采样。 */
  readonly groundKey?: string | null;
}

interface AerialSlotSpec {
  readonly uid: string;
  readonly species: FlightFaunaId;
  readonly homeDir: Vec3;
  readonly homeSurfacePos: Vec3;
  readonly localRadius: number;
  readonly t1: Vec3;
  readonly t2: Vec3;
  readonly seed: number;
  readonly radius: number;
  readonly heightOffset: number;
  readonly omega: number;
  readonly scale: number;
  readonly lod0Dist: number;
  readonly maxAgl: number;
  readonly pattern: 'soar' | 'dart' | 'flutter';
}

interface ActiveAerialSlot {
  spec: AerialSlotSpec;
  lod: 0 | 1 | null;
  instance: SkinnedInstance | null;
  phase: number;
  worldPos: Vec3;
  visible: boolean;
}

export interface AerialLifeDiagnostics {
  readonly enabled: boolean;
  readonly visible: boolean;
  readonly activeInstances: number;
  readonly totalSlots: number;
  readonly loadedAssets: readonly string[];
  readonly loadingAssets: readonly string[];
  readonly triangles: number;
  readonly speciesCounts: Readonly<Record<string, number>>;
  readonly store: AssetStoreStats;
  readonly errors: readonly string[];
}

const STREAM_AGL_MAX = 140;
const STREAM_RADIUS = 64;
const CELL_STEP = 14;
const RECENTER_DIST = 16;
const MAX_ACTIVE_SLOTS = 29;

function isDesertClimate(heightAboveSea: number, temperature: number, moisture: number): boolean {
  return heightAboveSea >= 0 && moisture < 0.34 && temperature >= 0.30;
}

function isFrozenClimate(heightAboveSea: number, temperature: number): boolean {
  return temperature < 0.36 || heightAboveSea > 1200;
}

function canSpeciesInhabitCell(
  species: FlightFaunaId,
  heightAboveSea: number,
  temperature: number,
  moisture: number,
): boolean {
  if (isFrozenClimate(heightAboveSea, temperature)) return false;
  if (isDesertClimate(heightAboveSea, temperature, moisture)) return false;
  switch (species) {
    case 'gull':
      // 海鸥仅活动于温暖/温带开阔海面与湿润海岸带低空
      return heightAboveSea < 120 && (heightAboveSea < 0 || moisture >= 0.34);
    case 'swallow':
      return heightAboveSea >= 0 && heightAboveSea < 450 && temperature >= 0.38 && moisture >= 0.34;
    case 'butterfly':
      return heightAboveSea >= 1.0 && heightAboveSea < 420 && moisture >= 0.38;
    case 'dragonfly':
      return heightAboveSea >= 0 && heightAboveSea < 350 && moisture >= 0.38;
    case 'firefly':
      return heightAboveSea >= 1.0 && heightAboveSea < 350 && temperature >= 0.38 && moisture >= 0.38;
  }
}

export class AerialLifeLayer {
  readonly root = new Group();
  private readonly store: AssetStore<LoadedSkinnedGlb>;
  private readonly loader = new SkinnedGlbLoader();
  private readonly handles = new Map<string, AssetHandle<LoadedSkinnedGlb>>();
  private readonly loading = new Set<string>();
  private readonly slots = new Map<string, ActiveAerialSlot>();
  private readonly tmpQuat = new Quaternion();
  private readonly loadErrors: string[] = [];
  private anchorPos: Vec3 | null = null;
  private anchorGroundKey: string | null | undefined = undefined;
  private lastEnabled = false;
  private generation = 0;
  private disposed = false;

  constructor(private readonly scene: { add(o: Group): void; remove(o: Group): void }) {
    this.root.name = 'aerial-life-layer';
    this.root.visible = false;
    this.scene.add(this.root);

    this.store = new AssetStore<LoadedSkinnedGlb>({
      load: async (key) => {
        const record = FAUNA_BY_KEY.get(key);
        if (record === undefined) throw new Error('aerial fauna asset not in catalog: ' + key);
        return this.loader.load(key, record.url);
      },
      dispose: (_key, resource) => resource.dispose(),
      measure: (resource) => resource.gpuBytes,
      maxIdle: 0,
    });
  }

  /**
   * @param cameraPos 玩家在行星固定系的位置
   * @param altitudeAboveGround 距地表高度（米）
   * @param submerged 是否处于水下（水下自动隐藏）
   * @param dt 帧间隔（秒）
   * @param time 连续动画时间（秒）
   * @param enabled 仅温带宜居星球开启
   * @param sunElevationDeg 太阳高度角（度），萤火虫仅黄昏/夜间出现
   * @param world 行星几何、高程与气候采样器（世界固定格点必需）
   */
  update(
    cameraPos: Vec3,
    altitudeAboveGround: number,
    submerged: boolean,
    dt: number,
    time: number,
    enabled: boolean,
    sunElevationDeg = 30,
    world?: AerialLifeWorld,
  ): void {
    if (this.disposed) return;
    const stepDt = Math.max(0, Math.min(dt, 0.1));
    this.lastEnabled = enabled;

    if (!enabled || submerged || altitudeAboveGround > STREAM_AGL_MAX || world === undefined) {
      this.hideAll();
      return;
    }

    const camGeo = surfaceCoordinates(world.shape, cameraPos);
    const needsRebuild =
      this.anchorPos === null ||
      distance(cameraPos, this.anchorPos) > RECENTER_DIST ||
      this.anchorGroundKey !== world.groundKey;

    if (needsRebuild) {
      this.rebuildSlots(cameraPos, camGeo.dir, world);
      this.anchorPos = [cameraPos[0], cameraPos[1], cameraPos[2]];
      this.anchorGroundKey = world.groundKey;
    }

    if (this.slots.size === 0) {
      this.root.visible = false;
      this.releaseUnusedHandles(new Set<string>());
      return;
    }

    const neededKeys = new Set<string>();
    let anyVisible = false;

    for (const slot of this.slots.values()) {
      const s = slot.spec;
      const nightOnlyBlocked = s.species === 'firefly' && sunElevationDeg >= 8;
      const dayOnlyBlocked = s.species !== 'firefly' && sunElevationDeg <= -6;
      if (altitudeAboveGround > s.maxAgl || nightOnlyBlocked || dayOnlyBlocked) {
        slot.visible = false;
        if (slot.instance !== null) slot.instance.root.visible = false;
        continue;
      }

      let u = 0;
      let v = 0;
      let du = 1;
      let dv = 0;
      let dy = 0;

      if (s.pattern === 'soar') {
        const a = time * s.omega + s.seed * Math.PI * 2;
        u = Math.cos(a) * s.radius;
        v = Math.sin(a) * s.radius;
        du = -Math.sin(a);
        dv = Math.cos(a);
        dy = s.heightOffset + Math.sin(time * 0.45 + s.seed * 12) * 2.5;
      } else if (s.pattern === 'dart') {
        const t = time * s.omega + s.seed * Math.PI * 2;
        u = Math.cos(t) * s.radius;
        v = Math.sin(t * 2) * (s.radius * 0.55);
        du = -Math.sin(t) * s.radius;
        dv = Math.cos(t * 2) * s.radius * 1.1;
        dy = s.heightOffset + Math.sin(time * 1.1 + s.seed * 9) * 1.4;
      } else {
        const t = time * s.omega + s.seed * Math.PI * 2;
        u = Math.cos(t) * s.radius + Math.sin(t * 2.3) * 0.65;
        v = Math.sin(t) * s.radius + Math.cos(t * 1.7) * 0.65;
        du = -Math.sin(t) * s.radius + Math.cos(t * 2.3) * 1.49;
        dv = Math.cos(t) * s.radius - Math.sin(t * 1.7) * 1.10;
        dy = s.heightOffset + Math.sin(time * 1.6 + s.seed * 15) * 0.6;
      }

      const tangentOffset = add(scale(s.t1, u), scale(s.t2, v));
      const patrolDir = normalize(add(s.homeDir, scale(tangentOffset, 1 / Math.max(1, s.localRadius))));
      const patrolGroundH = world.heightAt(patrolDir);
      const patrolClimate = world.climateAt(patrolDir, patrolGroundH);
      const patrolAboveSea = patrolGroundH - world.seaLevel;
      if (!canSpeciesInhabitCell(s.species, patrolAboveSea, patrolClimate.temperature, patrolClimate.moisture)) {
        slot.visible = false;
        if (slot.instance !== null) slot.instance.root.visible = false;
        continue;
      }

      const floorBase = Math.max(world.seaLevel, patrolGroundH);
      const worldHeight = floorBase + Math.max(0.5, dy);
      const worldPos = surfacePoint(world.shape, patrolDir, worldHeight);
      slot.worldPos = worldPos;

      const rx = worldPos[0] - cameraPos[0];
      const ry = worldPos[1] - cameraPos[1];
      const rz = worldPos[2] - cameraPos[2];
      const dist = Math.hypot(rx, ry, rz);

      const hysteresis = slot.lod === 0 ? s.lod0Dist * 1.18 : s.lod0Dist;
      const desiredLod: 0 | 1 = dist <= hysteresis ? 0 : 1;
      const desiredKey = faunaKey(s.species, desiredLod);
      neededKeys.add(desiredKey);
      this.ensureAsset(desiredKey);

      const fallbackLod: 0 | 1 = desiredLod === 0 ? 1 : 0;
      const fallbackKey = faunaKey(s.species, fallbackLod);
      let activeLod: 0 | 1 | null = null;
      let handle = this.handles.get(desiredKey);
      if (handle !== undefined) {
        activeLod = desiredLod;
      } else {
        handle = this.handles.get(fallbackKey);
        if (handle !== undefined) activeLod = fallbackLod;
      }

      if (activeLod !== null && handle !== undefined && (slot.instance === null || slot.lod !== activeLod)) {
        const prevPhase = slot.instance ? slot.instance.getPhase() : slot.phase;
        slot.instance?.dispose();
        const inst = new SkinnedInstance(handle.resource, prevPhase, 1);
        inst.root.scale.setScalar(s.scale);
        this.root.add(inst.root);
        slot.instance = inst;
        slot.lod = activeLod;
        slot.phase = prevPhase;
      }

      if (slot.instance !== null) {
        slot.visible = true;
        anyVisible = true;
        slot.instance.root.visible = true;
        slot.instance.root.position.set(rx, ry, rz);
        const fwd = normalize(add(scale(s.t1, du), scale(s.t2, dv)));
        orientForwardX(fwd, patrolDir, this.tmpQuat);
        slot.instance.root.quaternion.copy(this.tmpQuat);
        slot.instance.update(stepDt);
        slot.phase = slot.instance.getPhase();
      } else {
        slot.visible = false;
      }
    }

    this.root.visible = anyVisible;
    this.releaseUnusedHandles(neededKeys);
  }

  private rebuildSlots(
    cameraPos: Vec3,
    camDir: Vec3,
    world: AerialLifeWorld,
  ): void {
    const candidates: { spec: AerialSlotSpec; dist: number }[] = [];

    visitWorldGridCells(world.shape, camDir, STREAM_RADIUS, CELL_STEP, (cell) => {
      const h0 = worldCellHash(cell.face, cell.ix, cell.iy, 201);
      if (h0 > 0.65) return;

      const jx = 0.15 + worldCellHash(cell.face, cell.ix, cell.iy, 202) * 0.7;
      const jy = 0.15 + worldCellHash(cell.face, cell.ix, cell.iy, 203) * 0.7;
      const homeDir = worldCellDir(cell.face, cell.ix, cell.iy, jx, jy, cell.step);
      const groundH = world.heightAt(homeDir);
      const climate = world.climateAt(homeDir, groundH);
      const heightAboveSea = groundH - world.seaLevel;

      // 荒漠与严寒高寒区零生物
      if (isFrozenClimate(heightAboveSea, climate.temperature)) return;
      if (isDesertClimate(heightAboveSea, climate.temperature, climate.moisture)) return;

      const hSpecies = worldCellHash(cell.face, cell.ix, cell.iy, 204);
      const hVar = worldCellHash(cell.face, cell.ix, cell.iy, 205);

      let species: FlightFaunaId;
      let pattern: 'soar' | 'dart' | 'flutter';
      let radius: number;
      let heightOffset: number;
      let omega: number;
      let scaleVal: number;
      let lod0Dist: number;
      let maxAgl: number;

      if (heightAboveSea < 0) {
        if (!canSpeciesInhabitCell('gull', heightAboveSea, climate.temperature, climate.moisture)) return;
        species = 'gull';
        pattern = 'soar';
        radius = 10 + hVar * 8;
        heightOffset = 10 + hVar * 12;
        omega = 0.16 + hVar * 0.05;
        scaleVal = 1.15 + hVar * 0.2;
        lod0Dist = 24;
        maxAgl = STREAM_AGL_MAX;
      } else if (hSpecies < 0.20) {
        species = 'gull';
        pattern = 'soar';
        radius = 10 + hVar * 8;
        heightOffset = 11 + hVar * 14;
        omega = 0.16 + hVar * 0.05;
        scaleVal = 1.15 + hVar * 0.2;
        lod0Dist = 24;
        maxAgl = STREAM_AGL_MAX;
      } else if (hSpecies < 0.38) {
        species = 'swallow';
        pattern = 'dart';
        radius = 7 + hVar * 6;
        heightOffset = 5 + hVar * 7;
        omega = 0.42 + hVar * 0.1;
        scaleVal = 1.3 + hVar * 0.25;
        lod0Dist = 16;
        maxAgl = 95;
      } else if (hSpecies < 0.58) {
        species = 'butterfly';
        pattern = 'flutter';
        radius = 2.6 + hVar * 3.0;
        heightOffset = 1.1 + hVar * 2.2;
        omega = 0.55 + hVar * 0.15;
        scaleVal = 1.25 + hVar * 0.2;
        lod0Dist = 7;
        maxAgl = 35;
      } else if (hSpecies < 0.76) {
        species = 'dragonfly';
        pattern = 'dart';
        radius = 3.2 + hVar * 3.5;
        heightOffset = 1.4 + hVar * 2.6;
        omega = 0.66 + hVar * 0.18;
        scaleVal = 1.2 + hVar * 0.2;
        lod0Dist = 7;
        maxAgl = 35;
      } else {
        species = 'firefly';
        pattern = 'flutter';
        radius = 2.2 + hVar * 2.6;
        heightOffset = 0.9 + hVar * 1.8;
        omega = 0.28 + hVar * 0.1;
        scaleVal = 1.45 + hVar * 0.25;
        lod0Dist = 6;
        maxAgl = 28;
      }

      if (!canSpeciesInhabitCell(species, heightAboveSea, climate.temperature, climate.moisture)) return;

      const floorBase = Math.max(world.seaLevel, groundH);
      const homeSurfacePos = surfacePoint(world.shape, homeDir, floorBase + heightOffset);
      const dist = distance(homeSurfacePos, cameraPos);
      if (dist > STREAM_RADIUS + 16) return;

      const basis = localTangentBasis(homeDir);
      const localRadius = Math.hypot(homeSurfacePos[0], homeSurfacePos[1], homeSurfacePos[2]);
      const uid = `${cell.face}:${cell.ix}:${cell.iy}:${species}`;

      candidates.push({
        dist,
        spec: {
          uid,
          species,
          homeDir,
          homeSurfacePos,
          localRadius,
          t1: basis.t1,
          t2: basis.t2,
          seed: hVar,
          radius,
          heightOffset,
          omega,
          scale: scaleVal,
          lod0Dist,
          maxAgl,
          pattern,
        },
      });
    });

    candidates.sort((a, b) => a.dist - b.dist);
    const keep = candidates.slice(0, MAX_ACTIVE_SLOTS);
    const keepIds = new Set<string>();

    for (const entry of keep) {
      keepIds.add(entry.spec.uid);
      const existing = this.slots.get(entry.spec.uid);
      if (existing !== undefined) {
        existing.spec = entry.spec;
      } else {
        this.slots.set(entry.spec.uid, {
          spec: entry.spec,
          lod: null,
          instance: null,
          phase: entry.spec.seed % 1,
          worldPos: entry.spec.homeSurfacePos,
          visible: false,
        });
      }
    }

    for (const [uid, slot] of this.slots) {
      if (!keepIds.has(uid)) {
        slot.instance?.dispose();
        this.slots.delete(uid);
      }
    }
  }

  private hideAll(): void {
    this.root.visible = false;
    for (const slot of this.slots.values()) {
      slot.visible = false;
      if (slot.instance !== null) slot.instance.root.visible = false;
    }
  }

  private releaseUnusedHandles(neededKeys: Set<string>): void {
    const inUseKeys = new Set<string>(neededKeys);
    for (const slot of this.slots.values()) {
      if (slot.lod !== null) inUseKeys.add(faunaKey(slot.spec.species, slot.lod));
    }
    for (const [key, handle] of this.handles) {
      if (!inUseKeys.has(key)) {
        handle.release();
        this.handles.delete(key);
      }
    }
  }

  private ensureAsset(key: string): void {
    if (this.disposed || this.handles.has(key) || this.loading.has(key)) return;
    this.loading.add(key);
    const gen = this.generation;
    this.store.acquire(key).then(
      (handle) => {
        this.loading.delete(key);
        if (this.disposed || gen !== this.generation) {
          handle.release();
          return;
        }
        this.handles.set(key, handle);
      },
      (error: unknown) => {
        this.loading.delete(key);
        if (this.loadErrors.length < 16) {
          this.loadErrors.push(`${key}: ${String(error)}`);
        }
      },
    );
  }

  reset(): void {
    this.generation++;
    for (const slot of this.slots.values()) {
      slot.instance?.dispose();
    }
    this.slots.clear();
    for (const handle of this.handles.values()) handle.release();
    this.handles.clear();
    this.loading.clear();
    this.anchorPos = null;
    this.anchorGroundKey = undefined;
    this.root.visible = false;
  }

  /** 只读查询：返回当前已挂载且可见的空中物种、最近距离及精确世界坐标（供图鉴与扫描投影）。 */
  nearbySpecies(): { id: string; distance: number; worldPos: Vec3 }[] {
    if (!this.root.visible) return [];
    const nearest = new Map<string, { distance: number; worldPos: Vec3 }>();
    for (const slot of this.slots.values()) {
      if (!slot.visible || slot.instance === null || !slot.instance.root.visible || slot.lod === null) continue;
      const p = slot.instance.root.position;
      const d = Math.hypot(p.x, p.y, p.z);
      const prev = nearest.get(slot.spec.species);
      if (prev === undefined || d < prev.distance) {
        nearest.set(slot.spec.species, { distance: d, worldPos: slot.worldPos });
      }
    }
    return [...nearest.entries()].map(([id, info]) => ({ id, distance: info.distance, worldPos: info.worldPos }));
  }

  diagnostics(): AerialLifeDiagnostics {
    let activeInstances = 0;
    let triangles = 0;
    const speciesCounts: Record<string, number> = {};
    for (const slot of this.slots.values()) {
      if (slot.visible && slot.instance !== null && slot.lod !== null) {
        activeInstances++;
        const k = faunaKey(slot.spec.species, slot.lod);
        const rec = FAUNA_BY_KEY.get(k);
        if (rec) triangles += rec.triangles;
        speciesCounts[slot.spec.species] = (speciesCounts[slot.spec.species] ?? 0) + 1;
      }
    }
    return {
      enabled: this.lastEnabled,
      visible: this.root.visible,
      activeInstances,
      totalSlots: this.slots.size,
      loadedAssets: [...this.handles.keys()].sort(),
      loadingAssets: [...this.loading].sort(),
      triangles,
      speciesCounts,
      store: this.store.stats(),
      errors: [...this.loadErrors],
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    this.store.dispose();
    this.loader.dispose();
    this.scene.remove(this.root);
  }
}
