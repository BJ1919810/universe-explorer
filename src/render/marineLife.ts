/**
 * WILD-01 水下高模海洋生物群（世界固定 Cube-Sphere 格点 + 真实大地高水深门控）。
 *
 * 接入 wilds-repaired 全部 7 款带骨骼动画海洋动物 GLB：
 *   - moon-jelly 月光水母（Pulse 收缩，保留半透明伞盖与自发光层）
 *   - manta 星斑蝠鲼（Glide 2.52s 宽翼盘旋）
 *   - whale 远洋座头鲸（Sounding 5.1s 深海巡游压场）
 *   - turtle 青背海龟（Paddle 2.74s 中浅层悠游）
 *   - clownfish 橙白小丑鱼 + blue-tang 蓝吊鱼 + bannerfish 金纹蝶鱼
 *
 * 关键不变量：
 *   1. 使用 surfaceCoordinates(shape, cameraPos).height 计算真实大地高海面相对高度，
 *      严禁在扁球行星上用 equatorialRadius - |cameraPos| 误判水下深度；
 *   2. 每只生物锚定于行星固定系下的确定性 Cube-Sphere 世界格点 (face, ix, iy)，
 *      巡游轨迹围绕自身 homeDir 展开并以 float64 差分转相机相对坐标，绝不跟随玩家；
 *   3. 仅在真实水域（groundHeight < seaLevel - minDepth）生成，每帧约束于海底与海面之间；
 *      旱地/沙漠/高空零实例、零 GLB 请求。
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
  type OceanFaunaId,
} from './ecology/wilds/faunaCatalog.ts';
import {
  SkinnedGlbLoader,
  SkinnedInstance,
  orientForwardX,
  orientVerticalY,
  type LoadedSkinnedGlb,
} from './ecology/wilds/skinnedGlb.ts';
import { applyUnderwaterToSkinnedRoot, type UnderwaterOptics } from './underwaterOptics.ts';

export interface MarineLifeWorld {
  readonly shape: BodyShape;
  readonly seaLevel: number;
  readonly heightAt: (dir: Vec3) => number;
  /** 脚下地形瓦片键：粗网格细化后触发重采样贴地。 */
  readonly groundKey?: string | null;
}

interface OceanSlotSpec {
  readonly uid: string;
  readonly species: OceanFaunaId;
  readonly homeDir: Vec3;
  readonly homeSurfacePos: Vec3;
  readonly localRadius: number;
  readonly t1: Vec3;
  readonly t2: Vec3;
  readonly seed: number;
  readonly radius: number;
  readonly preferredDepth: number;
  readonly omega: number;
  readonly scale: number;
  readonly lod0Dist: number;
  readonly mode: 'vertical' | 'orbit' | 'figure8';
  readonly floorClearance: number;
  readonly surfaceClearance: number;
}

interface ActiveSlot {
  spec: OceanSlotSpec;
  lod: 0 | 1 | null;
  instance: SkinnedInstance | null;
  phase: number;
  worldPos: Vec3;
  visible: boolean;
}

export interface MarineLifeDiagnostics {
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

const STREAM_ALT_ABOVE_SEA_MAX = 18;
const STREAM_RADIUS = 58;
const CELL_STEP = 14;
const RECENTER_DIST = 14;
const MAX_ACTIVE_SLOTS = 34;

export class MarineLifeLayer {
  readonly root = new Group();
  private readonly store: AssetStore<LoadedSkinnedGlb>;
  private readonly loader = new SkinnedGlbLoader();
  private readonly handles = new Map<string, AssetHandle<LoadedSkinnedGlb>>();
  private readonly loading = new Set<string>();
  private readonly slots = new Map<string, ActiveSlot>();
  private readonly tmpQuat = new Quaternion();
  private readonly loadErrors: string[] = [];
  private anchorPos: Vec3 | null = null;
  private anchorGroundKey: string | null | undefined = undefined;
  private lastEnabled = false;
  private lastTime = 0;
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly scene: { add(o: Group): void; remove(o: Group): void },
    private readonly underwaterOptics?: UnderwaterOptics,
  ) {
    this.root.name = 'marine-life-layer';
    this.root.visible = false;
    this.scene.add(this.root);

    this.store = new AssetStore<LoadedSkinnedGlb>({
      load: async (key) => {
        const record = FAUNA_BY_KEY.get(key);
        if (record === undefined) throw new Error('marine fauna asset not in catalog: ' + key);
        const loaded = await this.loader.load(key, record.url);
        if (this.underwaterOptics) {
          const upgraded = applyUnderwaterToSkinnedRoot(
            loaded.scene,
            this.underwaterOptics,
            record.id === 'moon-jelly',
          );
          if (upgraded.length > 0) {
            const origDispose = loaded.dispose.bind(loaded);
            return {
              ...loaded,
              dispose() {
                for (const m of upgraded) m.dispose();
                origDispose();
              },
            };
          }
        }
        return loaded;
      },
      dispose: (_key, resource) => resource.dispose(),
      measure: (resource) => resource.gpuBytes,
      maxIdle: 0,
    });
  }

  /**
   * @param cameraPos 玩家在行星固定系的位置
   * @param seaLevelOrRadius 局部海平面高程（传入 world 时使用 world.seaLevel；未传 world 时视为关闭）
   * @param time 连续动画时间（秒）
   * @param enabled 仅拥有海洋的温带星球开启
   * @param dt 可选帧间隔（秒）
   * @param world 行星几何与高程采样器（世界固定格点必需）
   */
  update(
    cameraPos: Vec3,
    seaLevelOrRadius: number,
    time: number,
    enabled: boolean,
    dt?: number,
    world?: MarineLifeWorld,
  ): void {
    if (this.disposed) return;
    const stepDt = dt !== undefined
      ? Math.max(0, Math.min(dt, 0.1))
      : Math.max(0, Math.min(time - this.lastTime, 0.1));
    this.lastTime = time;
    this.lastEnabled = enabled;

    if (!enabled || world === undefined) {
      this.hideAll();
      return;
    }

    const seaLevel = Number.isFinite(world.seaLevel) ? world.seaLevel : seaLevelOrRadius;
    const camGeo = surfaceCoordinates(world.shape, cameraPos);
    const altAboveSea = camGeo.height - seaLevel;
    if (altAboveSea > STREAM_ALT_ABOVE_SEA_MAX) {
      this.hideAll();
      return;
    }

    const needsRebuild =
      this.anchorPos === null ||
      distance(cameraPos, this.anchorPos) > RECENTER_DIST ||
      this.anchorGroundKey !== world.groundKey;

    if (needsRebuild) {
      this.rebuildSlots(cameraPos, camGeo.dir, world, seaLevel);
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
      let u = 0;
      let v = 0;
      let du = 1;
      let dv = 0;
      let depthOsc = 0;

      if (s.mode === 'vertical') {
        const a = s.seed * Math.PI * 2 + time * s.omega;
        u = Math.cos(a) * s.radius;
        v = Math.sin(a) * s.radius;
        depthOsc = Math.sin(time * 0.52 + s.seed * 17) * 1.8;
      } else if (s.mode === 'orbit') {
        const a = time * s.omega + s.seed * Math.PI * 2;
        u = Math.cos(a) * s.radius;
        v = Math.sin(a) * s.radius;
        du = -Math.sin(a);
        dv = Math.cos(a);
        depthOsc = Math.sin(time * 0.36 + s.seed * 11) * 1.4;
      } else {
        const t = time * s.omega + s.seed * Math.PI * 2;
        u = Math.cos(t) * s.radius;
        v = Math.sin(t * 2) * (s.radius * 0.52);
        du = -Math.sin(t) * s.radius;
        dv = Math.cos(t * 2) * s.radius * 1.04;
        depthOsc = Math.sin(s.seed * 19 + time * 0.7) * 0.9;
      }

      const tangentOffset = add(scale(s.t1, u), scale(s.t2, v));
      const patrolDir = normalize(add(s.homeDir, scale(tangentOffset, 1 / Math.max(1, s.localRadius))));
      const patrolGroundH = world.heightAt(patrolDir);
      const minUsableDepth = s.floorClearance + s.surfaceClearance + 0.2;
      if (seaLevel - patrolGroundH < minUsableDepth) {
        slot.visible = false;
        if (slot.instance !== null) slot.instance.root.visible = false;
        continue;
      }

      const maxDepth = seaLevel - (patrolGroundH + s.floorClearance);
      const targetDepth = Math.max(s.surfaceClearance, Math.min(maxDepth, s.preferredDepth + depthOsc));
      const creatureHeight = seaLevel - targetDepth;
      const worldPos = surfacePoint(world.shape, patrolDir, creatureHeight);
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
        if (s.mode === 'vertical') {
          orientVerticalY(patrolDir, time * 0.12 + s.seed * 6.28, this.tmpQuat);
        } else {
          const fwd = normalize(add(scale(s.t1, du), scale(s.t2, dv)));
          orientForwardX(fwd, patrolDir, this.tmpQuat);
        }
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
    world: MarineLifeWorld,
    seaLevel: number,
  ): void {
    const candidates: { spec: OceanSlotSpec; dist: number }[] = [];

    visitWorldGridCells(world.shape, camDir, STREAM_RADIUS, CELL_STEP, (cell) => {
      const h0 = worldCellHash(cell.face, cell.ix, cell.iy, 101);
      if (h0 > 0.62) return;

      const jx = 0.15 + worldCellHash(cell.face, cell.ix, cell.iy, 102) * 0.7;
      const jy = 0.15 + worldCellHash(cell.face, cell.ix, cell.iy, 103) * 0.7;
      const homeDir = worldCellDir(cell.face, cell.ix, cell.iy, jx, jy, cell.step);
      const groundH = world.heightAt(homeDir);
      const waterDepth = seaLevel - groundH;
      if (waterDepth < 1.8) return;

      const homeSurfacePos = surfacePoint(world.shape, homeDir, seaLevel);
      const dist = distance(homeSurfacePos, cameraPos);
      if (dist > STREAM_RADIUS + 8) return;

      const hSpecies = worldCellHash(cell.face, cell.ix, cell.iy, 104);
      const hVar = worldCellHash(cell.face, cell.ix, cell.iy, 105);
      const hDepth = worldCellHash(cell.face, cell.ix, cell.iy, 106);

      let species: OceanFaunaId;
      let mode: 'vertical' | 'orbit' | 'figure8';
      let radius: number;
      let omega: number;
      let scaleVal: number;
      let lod0Dist: number;
      let floorClearance: number;
      let surfaceClearance: number;
      let minDepth: number;

      if (waterDepth >= 12 && hSpecies < 0.05) {
        species = 'whale';
        mode = 'orbit';
        radius = 10 + hVar * 6;
        omega = 0.06;
        scaleVal = 1.0;
        lod0Dist = 65;
        floorClearance = 3.8;
        surfaceClearance = 3.0;
        minDepth = 12;
      } else if (waterDepth >= 4.8 && hSpecies < 0.14) {
        species = 'manta';
        mode = 'orbit';
        radius = 5.5 + hVar * 4.5;
        omega = 0.14 + hVar * 0.04;
        scaleVal = 0.95 + hVar * 0.25;
        lod0Dist = 28;
        floorClearance = 1.4;
        surfaceClearance = 1.3;
        minDepth = 4.8;
      } else if (waterDepth >= 2.6 && hSpecies < 0.40) {
        species = 'moon-jelly';
        mode = 'vertical';
        radius = 1.4 + hVar * 2.4;
        omega = 0.04 + hVar * 0.02;
        scaleVal = 1.05 + hVar * 0.65;
        lod0Dist = 16;
        floorClearance = 0.9;
        surfaceClearance = 0.9;
        minDepth = 2.6;
      } else if (waterDepth >= 2.4 && hSpecies < 0.50) {
        species = 'turtle';
        mode = 'orbit';
        radius = 3.8 + hVar * 3.5;
        omega = 0.11 + hVar * 0.03;
        scaleVal = 1.0 + hVar * 0.3;
        lod0Dist = 22;
        floorClearance = 0.8;
        surfaceClearance = 0.8;
        minDepth = 2.4;
      } else {
        const reefPick = hSpecies < 0.67 ? 'clownfish' : hSpecies < 0.84 ? 'blue-tang' : 'bannerfish';
        species = reefPick;
        mode = 'figure8';
        radius = 2.6 + hVar * 2.8;
        omega = 0.36 + hVar * 0.12;
        scaleVal = (reefPick === 'clownfish' ? 1.55 : reefPick === 'bannerfish' ? 1.4 : 1.3) + hVar * 0.35;
        lod0Dist = 10;
        floorClearance = 0.55;
        surfaceClearance = 0.55;
        minDepth = 1.8;
      }

      if (waterDepth < minDepth) return;

      const usableSpan = Math.max(0, waterDepth - floorClearance - surfaceClearance);
      const preferredDepth = surfaceClearance + usableSpan * (0.2 + hDepth * 0.6);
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
          preferredDepth,
          omega,
          scale: scaleVal,
          lod0Dist,
          mode,
          floorClearance,
          surfaceClearance,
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

  /** 切星或场景重置时调用：释放当前实例与缓存句柄，但保留图层可再次激活。 */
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

  /** 只读查询：返回当前已挂载且可见的海洋物种、最近距离及精确世界坐标（供图鉴与扫描投影）。 */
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

  /** 只读诊断，供 E2E 与实拍脚本取证。 */
  diagnostics(): MarineLifeDiagnostics {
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
