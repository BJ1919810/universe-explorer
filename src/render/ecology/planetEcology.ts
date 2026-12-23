/**
 * ECO-02B+：全星全量陆地生态 GLB 智能流式层（含 13 款树木、25 款林下微生态、15 款潮间带与海岸地标）。
 *
 * 在任意温带/热带宜居星球的任意角落（0001 全星、太阳系地球、银河系宜居系外行星），
 * 当玩家低空飞行或步行（海拔 < 155 m）且不在 ECO-01B 固定试点区时，
 * 按局部气候（海拔、坡度、温度、湿度、林地密度）自动切分六大生态群落并流式加载高精 GLB：
 *   - 热带椰林海湾（palm / banyan / flame / pandanus / beach-rose / lilies / dune-grass / bindweed）
 *   - 高山针叶林（pine-1..3 / fir-1..3 / snag / cones / brackets / chanterelle / moss-bed / slab / moss / fern）
 *   - 阔叶混交林（bay-1..3 / birch-1..3 / fir-1..3 / sakura / willow / banyan / flame / bamboo / wisteria + 完整林下菌菇/倒木/蕨类/花径）
 *   - 温带花坡草甸（林缘樱/桦/樟/松/柳/凤凰木 + 蓝绣球/雏菊/金盏/紫穗/蓝铃/卷丹/酢浆草/草穗）
 *   - 潮间带与海岸岩滩（月牙潮池/碎浪礁/贻贝/藤壶/扇贝/螺壳/海漂木/滨海玫瑰/海水仙/露兜 + 海蚀崖/岬角石门）
 *   - 荒漠戈壁（稀疏层岩/碎卵石，严格零花草）
 */

import {
  Group,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { add, distance, normalize, scale, sub, type Vec3 } from '../../core/vec3.ts';
import { type BodyShape, surfacePoint } from '../../planet/shape.ts';
import type { Obstacle } from '../../controls/obstacles.ts';
import { AssetStore, type AssetHandle } from './assetStore.ts';
import { GlbLoader, type GlbBatch, type LoadedGlb } from './glbAsset.ts';
import { pilotKey } from './pilotCatalog.ts';
import { ALL_ECOLOGY_BY_KEY } from './atlasCatalog.ts';
import { localTangentBasis, visitWorldGridCells, worldCellDir, worldCellHash } from './worldGrid.ts';

export type PlanetBiomeId =
  | 'flower-meadow'
  | 'broadleaf-woodland'
  | 'alpine-conifer'
  | 'tropical-coast'
  | 'rocky-shore'
  | 'arid-desert';

export const BIOME_LABELS: Readonly<Record<PlanetBiomeId, string>> = {
  'flower-meadow': '温带花坡草甸',
  'broadleaf-woodland': '阔叶混交林',
  'alpine-conifer': '高山针叶林',
  'tropical-coast': '热带椰林海湾',
  'rocky-shore': '潮间带海岸',
  'arid-desert': '荒漠戈壁',
};

export interface PlanetEcologyGround {
  readonly shape: BodyShape;
  readonly seaLevel: number;
  readonly heightAt: (dir: Vec3) => number;
  readonly climateAt: (dir: Vec3, height: number) => { readonly temperature: number; readonly moisture: number };
  readonly woodlandAt: (dir: Vec3) => number;
  /** 脚下地形瓦片键：粗网格细化后触发重贴地。 */
  readonly groundKey?: string | null;
  /** 可选排除区（如 ECO-01B 试点锚点），在其半径内自动让位避免重复叠加。 */
  readonly exclusionCenter?: Vec3;
  readonly exclusionRadius?: number;
  /** 当前飞行速率（m/s）：高速掠飞时暂停同步重建，避免主线程卡顿。 */
  readonly speed?: number;
  /** 玩家生态密度倍率（low=0.55 / medium=1.0 / high=1.35）。 */
  readonly densityScale?: number;
}

interface Placement {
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

const STREAM_ALTITUDE_MAX = 155;
const STREAM_RADIUS = 148;
const INNER_DETAIL_RADIUS = 48;
const CELL_STEP = 11.5;
const RECENTER_DIST = 38;
const FAST_PAUSE_SPEED = 110;
const FAST_HIDE_SPEED = 240;
const MAX_INSTANCES = 520;
const IDLE_EVICT_REBUILDS = 4;
/** 高模树林平滑接管程序化树的既有契约半径（米）与全视距外延半径（米）。 */
const TREE_TAKEOVER_INNER = 58;
const TREE_TAKEOVER_OUTER = 90;
const EXTENDED_TREE_INNER = 142;
const EXTENDED_TREE_OUTER = 188;

const TREE_SPECIES = new Set<string>([
  'pine-1', 'pine-2', 'pine-3',
  'fir-1', 'fir-2', 'fir-3',
  'bay-1', 'bay-2', 'bay-3',
  'birch-1', 'birch-2', 'birch-3',
  'sakura', 'willow', 'banyan', 'flame', 'palm',
  'bamboo', 'snag',
]);

const LARGE_PROP_SPECIES = new Set<string>(['cliff', 'gate', 'banyan', 'palm', 'sakura', 'willow', 'flame']);

const PINE_VARIANTS = ['pine-1', 'pine-2', 'pine-3'] as const;
const FIR_VARIANTS = ['fir-1', 'fir-2', 'fir-3'] as const;
const BAY_VARIANTS = ['bay-1', 'bay-2', 'bay-3'] as const;
const BIRCH_VARIANTS = ['birch-1', 'birch-2', 'birch-3'] as const;

const BROADLEAF_UNDERSTORY = [
  'sapling', 'fern', 'hydrangea', 'moss', 'nurse-log', 'leaf-fall',
  'hollow', 'buttress', 'kindling', 'moss-bed', 'acorns', 'cones',
  'fiddlehead', 'maidenhair', 'clover', 'ivy', 'wisteria', 'berries',
  'bells', 'lily', 'amanita', 'ambercap', 'chanterelle', 'inkcap',
  'lilac', 'brackets',
] as const;

const ALPINE_UNDERSTORY = [
  'slab', 'moss', 'moss-bed', 'fern', 'fiddlehead', 'cones',
  'brackets', 'chanterelle', 'kindling', 'berries', 'nurse-log',
] as const;

const INTERTIDAL_SPECIES = [
  'tidepool', 'tide-reef', 'mussels', 'barnacles', 'scallop', 'whelk', 'wrack', 'drift',
] as const;

const SHORE_BACK_SPECIES = [
  'beach-rose', 'bindweed', 'lilies', 'dune-grass', 'pandanus', 'slab', 'shingle', 'oat', 'flax',
] as const;

const pickFrom = <T,>(arr: readonly T[], r: number): T =>
  arr[Math.min(arr.length - 1, Math.floor(Math.max(0, r) * arr.length))]!;

const pickAvailable = (id: string, preferredLod: number): { id: string; lod: number } | null => {
  if (ALL_ECOLOGY_BY_KEY.has(pilotKey(id, preferredLod))) return { id, lod: preferredLod };
  for (const fallback of [1, 0, 2]) {
    if (ALL_ECOLOGY_BY_KEY.has(pilotKey(id, fallback))) return { id, lod: fallback };
  }
  return null;
};

export function classifyBiome(
  heightAboveSea: number,
  slope: number,
  temperature: number,
  moisture: number,
  woodland: number,
): PlanetBiomeId {
  if (heightAboveSea < 4.5 || slope > 0.42) return 'rocky-shore';
  if (moisture < 0.34 && temperature >= 0.30) return 'arid-desert';
  if (heightAboveSea > 420 || temperature < 0.36) return 'alpine-conifer';
  if (temperature >= 0.68 && moisture >= 0.36 && heightAboveSea < 68) return 'tropical-coast';
  if (woodland > 0.38 && moisture > 0.32) return 'broadleaf-woodland';
  return 'flower-meadow';
}

export class PlanetEcologyLayer {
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
  private lastDensityScale = 1;
  private placements: Placement[] = [];
  private treeObstacles: Obstacle[] = [];
  private activeBiome: PlanetBiomeId | null = null;
  private generation = 0;
  private disposed = false;
  private readonly loadErrors: string[] = [];

  constructor(private readonly scene: { add(o: Group): void; remove(o: Group): void }) {
    this.store = new AssetStore<LoadedGlb>({
      load: async (key) => {
        const record = ALL_ECOLOGY_BY_KEY.get(key);
        if (record === undefined) throw new Error('planet ecology asset not in catalog: ' + key);
        return this.loader.load(key, record.url);
      },
      dispose: (_key, resource) => resource.dispose(),
      measure: (resource) => resource.gpuBytes,
      maxIdle: 0,
    });
    this.root.name = 'eco02b-planet-streaming';
    this.root.visible = false;
    this.scene.add(this.root);
  }

  get currentBiome(): PlanetBiomeId | null {
    return this.activeBiome;
  }

  /**
   * 仅在温带/热带高模树林层活跃时，返回该方向上程序化圆锥树的抑制权重（0..1）。
   * 0–58 m 为 1（高模树完全接管，消除低模圆锥混搭），58–90 m 平滑退回 0 接力远山阶梯树冠。
   * 当图层隐藏（?ecology=off、高空、水下、试点区或荒漠）时返回 0。
   */
  treeSuppressWeight(dir: Vec3): number {
    return this.treeSuppressBand(dir, TREE_TAKEOVER_INNER, TREE_TAKEOVER_OUTER);
  }

  /**
   * 扩展高模林冠接管权重（0–142 m 100% 真高模树接管，142–188 m 平滑渐入远山蓬松树冠），
   * 彻底消除中近景可见的低模圆锥松树混搭。
   */
  extendedTreeSuppressWeight(dir: Vec3): number {
    return this.treeSuppressBand(dir, EXTENDED_TREE_INNER, EXTENDED_TREE_OUTER);
  }

  private treeSuppressBand(dir: Vec3, inner: number, outer: number): number {
    if (!this.root.visible || this.anchorPos === null || this.activeBiome === 'arid-desert') return 0;
    const r = Math.hypot(this.anchorPos[0], this.anchorPos[1], this.anchorPos[2]);
    const cosA = Math.max(-1, Math.min(1, (dir[0] * this.anchorPos[0] + dir[1] * this.anchorPos[1] + dir[2] * this.anchorPos[2]) / Math.max(1, r)));
    const arc = Math.acos(cosA) * r;
    if (arc <= inner) return 1;
    if (arc >= outer) return 0;
    const t = (arc - inner) / (outer - inner);
    return 1 - t * t * (3 - 2 * t);
  }

  /** 暴露当前高模树木树干碰撞体，并入 walkAround 步行碰撞。 */
  obstacles(): readonly Obstacle[] {
    return this.root.visible ? this.treeObstacles : [];
  }

  /** 供图鉴与扫描仪查询周围可见陆地物种及精确距离（世界坐标，仅读取内存布局，不触发加载）。 */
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

  /** 只读诊断：ECO-02B 流式状态（不触发加载，不改变渲染）。 */
  diagnostics() {
    return {
      visible: this.root.visible, biome: this.activeBiome, placements: this.placements.length,
      loadedLayers: this.layers.size, pending: [...this.loading], errors: [...this.loadErrors],
      rootChildren: this.root.children.length, store: this.store.stats(),
      instances: this.layers.size === 0 ? 0 : [...this.layers.values()].reduce((n, layer) => n + layer.meshes.reduce((s, m) => s + m.count, 0), 0),
    };
  }

  update(cameraPos: Vec3, altitudeAboveGround: number, ground: PlanetEcologyGround | null): void {
    const speed = ground?.speed ?? 0;
    if (
      this.disposed ||
      ground === null ||
      altitudeAboveGround > STREAM_ALTITUDE_MAX ||
      altitudeAboveGround < -2.5 ||
      speed > FAST_HIDE_SPEED
    ) {
      this.root.visible = false;
      this.activeBiome = null;
      return;
    }

    const dir = normalize(cameraPos);
    const groundH = ground.heightAt(dir);
    // 允许站在浅海/海岸水面（海床深至 -28 m）时依然为 80 m 内的对岸陆地流式生成高模树林与潮间带
    if (groundH < ground.seaLevel - 28) {
      this.root.visible = false;
      this.activeBiome = null;
      return;
    }

    const surfacePos = surfacePoint(ground.shape, dir, Math.max(groundH, ground.seaLevel));
    if (
      ground.exclusionCenter !== undefined &&
      ground.exclusionRadius !== undefined &&
      distance(surfacePos, ground.exclusionCenter) < ground.exclusionRadius
    ) {
      this.root.visible = false;
      return;
    }

    const densityScale = ground.densityScale ?? 1;
    const densityChanged = Math.abs(densityScale - this.lastDensityScale) > 0.05;
    const groundRefined = ground.groundKey !== undefined && ground.groundKey !== this.anchorGroundKey;
    const distFromAnchor = this.anchorPos === null ? Infinity : distance(surfacePos, this.anchorPos);
    const needsRebuild =
      this.anchorDir === null ||
      this.anchorPos === null ||
      densityChanged ||
      (speed <= FAST_PAUSE_SPEED && (groundRefined || distFromAnchor > RECENTER_DIST));

    if (needsRebuild) {
      this.anchorPos = surfacePos;
      this.anchorGroundKey = ground.groundKey;
      this.lastDensityScale = densityScale;
      this.rebuildAround(dir, surfacePos, ground, densityScale);
    }

    // 若高速掠飞远超旧窗口则自然淡出，不拖着旧林团跟飞
    if (this.anchorPos !== null && distance(surfacePos, this.anchorPos) > STREAM_RADIUS * 1.15) {
      this.root.visible = false;
      return;
    }

    this.root.visible = this.placements.length > 0;
    if (this.root.visible && this.anchorPos !== null) {
      // 必须使用 float64 浮动锚点差值，避免 6.37e6 行星坐标进入 float32 导致 0.5m 级模型折纸量化
      this.root.position.set(
        this.anchorPos[0] - cameraPos[0],
        this.anchorPos[1] - cameraPos[1],
        this.anchorPos[2] - cameraPos[2],
      );
    }
  }

  private rebuildAround(centerDir: Vec3, centerPos: Vec3, ground: PlanetEcologyGround, densityScale: number): void {
    this.anchorDir = centerDir;
    const { t1, t2 } = localTangentBasis(centerDir);

    const centerH = ground.heightAt(centerDir);
    const centerCli = ground.climateAt(centerDir, centerH);
    const centerWood = ground.woodlandAt(centerDir);
    this.activeBiome = classifyBiome(centerH - ground.seaLevel, 0.1, centerCli.temperature, centerCli.moisture, centerWood);

    const list: Placement[] = [];
    const nextObstacles: Obstacle[] = [];
    const largePlaced: Array<{ pos: Vec3; radius: number }> = [];
    const R = Math.hypot(centerPos[0], centerPos[1], centerPos[2]);
    const eps = 1.2 / Math.max(1000, R);
    const maxBudget = Math.max(140, Math.min(MAX_INSTANCES, Math.round(MAX_INSTANCES * densityScale)));
    const densityPass = Math.min(1, Math.max(0.35, densityScale));

    // 世界固定 Cube-Sphere 格点：每棵树/每块石头的物种、位置与朝向永久锁定在 (face, ix, iy)，绝不随玩家移动
    // k=0 主槽位在 0..148 m 内采用完全一致的判定（92 m 外按世界格点棋盘稀疏），保证树林绝不随相机边界闪烁/漂移；
    // k=1 仅在 48 m 近景内补充林下菌菇/蕨类/野花等微生态细节。
    visitWorldGridCells(ground.shape, centerDir, STREAM_RADIUS, CELL_STEP, ({ face, ix, iy, step }) => {
      if (list.length >= maxBudget) return false;
      const centerCellDir = worldCellDir(face, ix, iy, 0.5, 0.5, step);
      const cellSurf = surfacePoint(ground.shape, centerCellDir, centerH);
      const cellDist = distance(cellSurf, centerPos);
      if (cellDist > STREAM_RADIUS) return;

      const outerTreeOnly = cellDist > INNER_DETAIL_RADIUS;
      if (cellDist > 92 && ((ix + iy) & 1) !== 0) return;
      const baseCount = outerTreeOnly ? 1 : (worldCellHash(face, ix, iy, 11) < 0.68 ? 2 : 1);

      for (let k = 0; k < baseCount && list.length < maxBudget; k++) {
        if (k === 0 && worldCellHash(face, ix, iy, 17) > 0.78) continue;
        if (densityPass < 0.99 && worldCellHash(face, ix, iy, 251 + k * 5) > densityPass) continue;
        const jx = 0.08 + worldCellHash(face, ix, iy, 31 + k * 7) * 0.84;
        const jy = 0.08 + worldCellHash(face, ix, iy, 53 + k * 13) * 0.84;
        const dir = worldCellDir(face, ix, iy, jx, jy, step);
        const h = ground.heightAt(dir);
        const hSea = h - ground.seaLevel;
        if (hSea < -0.35) continue;

        const pos = surfacePoint(ground.shape, dir, h);
        const dist = distance(pos, centerPos);
        if (dist > STREAM_RADIUS) continue;
        if (
          ground.exclusionCenter !== undefined &&
          ground.exclusionRadius !== undefined &&
          distance(pos, ground.exclusionCenter) < ground.exclusionRadius * 0.92
        ) {
          continue;
        }

        // 中心差分求局部坡度与法线
        const h1 = ground.heightAt(normalize(add(dir, scale(t1, eps))));
        const h2 = ground.heightAt(normalize(add(dir, scale(t2, eps))));
        const dx = (h1 - h) / 1.2;
        const dy = (h2 - h) / 1.2;
        const slope = Math.min(1, Math.hypot(dx, dy));
        if (slope > 0.68) continue;

        const cli = ground.climateAt(dir, h);
        const wood = ground.woodlandAt(dir);
        const biome = classifyBiome(hSea, slope, cli.temperature, cli.moisture, wood);
        const rPick = worldCellHash(face, ix, iy, 97 + k * 17);
        const rVar = worldCellHash(face, ix, iy, 211 + k * 29);
        const chosen = this.chooseSpecies(biome, rPick, rVar, dist, outerTreeOnly, wood, hSea, cli.temperature);
        if (chosen === null) continue;

        const yaw = worldCellHash(face, ix, iy, 131 + k * 19) * Math.PI * 2;
        const sRand = worldCellHash(face, ix, iy, 163 + k * 23);
        const isTree = TREE_SPECIES.has(chosen.id);
        const isLarge = LARGE_PROP_SPECIES.has(chosen.id);

        if (isLarge) {
          const minClear = chosen.id === 'banyan' ? 14 : chosen.id === 'cliff' || chosen.id === 'gate' ? 16 : 6.5;
          if ((chosen.id === 'cliff' || chosen.id === 'gate') && dist < 12) continue;
          let overlap = false;
          for (const p of largePlaced) {
            if (distance(pos, p.pos) < Math.max(minClear, p.radius)) {
              overlap = true;
              break;
            }
          }
          if (overlap) continue;
          largePlaced.push({ pos, radius: minClear });
        }

        const scl =
          chosen.id === 'banyan'
            ? 0.72 + sRand * 0.30
            : chosen.id === 'cliff' || chosen.id === 'gate'
              ? 0.85 + sRand * 0.40
              : isTree
                ? 0.84 + sRand * 0.48
                : 0.85 + sRand * 0.55;

        const normal = isTree
          ? dir
          : normalize(sub(sub(dir, scale(t1, dx * 0.5)), scale(t2, dy * 0.5)));

        list.push({ species: chosen.id, lod: chosen.lod, worldPos: pos, normal, yaw, scale: scl });
        if (isTree && dist < 34) {
          const trunkR = chosen.id === 'banyan' ? 0.95 : chosen.id === 'bamboo' ? 0.55 : 0.34;
          nextObstacles.push({ base: pos, height: 3.4 * scl, radius: trunkR * scl });
        }
      }
    });

    this.placements = list;
    this.treeObstacles = nextObstacles;
    this.syncMeshes();
  }

  private chooseSpecies(
    biome: PlanetBiomeId,
    r: number,
    rVar: number,
    distFromCam: number,
    outerTreeOnly: boolean,
    wood: number,
    hSea: number,
    temperature: number,
  ): { id: string; lod: number } | null {
    // 大树 3 级 LOD（>38m L2 / >18m L1 / ≤18m L0），兼顾近景细腻与远环高效渲染
    const treeLod = distFromCam > 38 ? 2 : distFromCam > 18 ? 1 : 0;
    const smallLod = distFromCam > 12 ? 1 : 0;

    if (biome === 'arid-desert') {
      if (outerTreeOnly || hSea < 0.8) return null;
      if (r < 0.16) return pickAvailable('slab', 1);
      if (r < 0.30) return pickAvailable('shingle', 1);
      return null;
    }

    if (biome === 'rocky-shore') {
      if (outerTreeOnly) {
        // 海岸后缘远景允许点缀暖区椰树或温区垂丝柳/黑松
        if (hSea >= 2.2 && r < 0.18) {
          return pickAvailable(temperature >= 0.62 ? 'palm' : rVar < 0.45 ? 'willow' : pickFrom(PINE_VARIANTS, rVar), treeLod);
        }
        return null;
      }
      // 潮间水际带（-0.35 ~ 2.2 m）：完整 8 款潮间带礁石/潮池/贝类/漂木
      if (hSea < 2.2) {
        if (r < 0.045 && hSea > 0.6) return pickAvailable(rVar < 0.55 ? 'cliff' : 'gate', smallLod);
        return pickAvailable(pickFrom(INTERTIDAL_SPECIES, r), smallLod);
      }
      // 高潮滩与岬角沙丘（2.2 ~ 4.5 m）：椰树/垂丝柳 + 海岸植物 + 偶现海蚀崖/岬角石门
      if (r < 0.06) return pickAvailable(rVar < 0.55 ? 'cliff' : 'gate', smallLod);
      if (r < 0.16) return pickAvailable(temperature >= 0.62 ? 'palm' : 'willow', treeLod);
      return pickAvailable(pickFrom(SHORE_BACK_SPECIES, rVar), smallLod);
    }

    // 以下陆地群系严格位于海平面 0.8 m 以上
    if (hSea < 0.8) return null;

    if (biome === 'tropical-coast') {
      if (r < 0.24) return pickAvailable('palm', treeLod);
      if (r < 0.36) return pickAvailable('banyan', treeLod);
      if (r < 0.48) return pickAvailable('flame', treeLod);
      if (r < 0.54) return pickAvailable('willow', treeLod);
      if (outerTreeOnly) return null;
      if (r < 0.66) return pickAvailable('pandanus', smallLod);
      if (r < 0.74) return pickAvailable('beach-rose', smallLod);
      if (r < 0.82) return pickAvailable('lilies', smallLod);
      if (r < 0.89) return pickAvailable('dune-grass', smallLod);
      if (r < 0.94) return pickAvailable('bindweed', smallLod);
      return pickAvailable(rVar < 0.5 ? 'hydrangea' : 'fern', smallLod);
    }

    if (biome === 'alpine-conifer') {
      if (r < 0.27) return pickAvailable(pickFrom(PINE_VARIANTS, rVar), treeLod);
      if (r < 0.52) return pickAvailable(pickFrom(FIR_VARIANTS, rVar), treeLod);
      if (r < 0.56) return pickAvailable('snag', treeLod);
      if (outerTreeOnly) return null;
      return pickAvailable(pickFrom(ALPINE_UNDERSTORY, rVar), smallLod);
    }

    if (biome === 'broadleaf-woodland') {
      if (r < 0.17) return pickAvailable(pickFrom(BAY_VARIANTS, rVar), treeLod);
      if (r < 0.31) return pickAvailable(pickFrom(BIRCH_VARIANTS, rVar), treeLod);
      if (r < 0.40) return pickAvailable(pickFrom(FIR_VARIANTS, rVar), treeLod);
      if (r < 0.46) return pickAvailable('sakura', treeLod);
      if (r < 0.50) return pickAvailable(hSea < 28 ? 'willow' : 'bamboo', treeLod);
      if (r < 0.53) return pickAvailable(temperature > 0.56 ? 'flame' : 'snag', treeLod);
      if (r < 0.55) return pickAvailable('banyan', treeLod);
      if (outerTreeOnly) return null;
      return pickAvailable(pickFrom(BROADLEAF_UNDERSTORY, rVar), smallLod);
    }

    // flower-meadow：林缘点缀山樱/白桦/香樟/垂丝柳/凤凰木 + 蓝绣球/雏菊/蓝铃花等动漫唯美花海
    if (outerTreeOnly) {
      if (wood > 0.20 && r < 0.28) {
        if (r < 0.07) return pickAvailable('sakura', treeLod);
        if (r < 0.13) return pickAvailable(pickFrom(BIRCH_VARIANTS, rVar), treeLod);
        if (r < 0.19) return pickAvailable(pickFrom(BAY_VARIANTS, rVar), treeLod);
        if (r < 0.24) return pickAvailable(pickFrom(FIR_VARIANTS, rVar), treeLod);
        return pickAvailable(hSea < 26 ? 'willow' : 'flame', treeLod);
      }
      return null;
    }
    if (wood > 0.22 && r < 0.16) {
      if (r < 0.045) return pickAvailable('sakura', treeLod);
      if (r < 0.085) return pickAvailable(pickFrom(BIRCH_VARIANTS, rVar), treeLod);
      if (r < 0.12) return pickAvailable(pickFrom(PINE_VARIANTS, rVar), treeLod);
      return pickAvailable(hSea < 24 ? 'willow' : pickFrom(BAY_VARIANTS, rVar), treeLod);
    }
    if (r < 0.28) return pickAvailable('daisy', smallLod);
    if (r < 0.42) return pickAvailable('hydrangea', smallLod);
    if (r < 0.54) return pickAvailable('gold', smallLod);
    if (r < 0.65) return pickAvailable('violet', smallLod);
    if (r < 0.74) return pickAvailable('bells', smallLod);
    if (r < 0.81) return pickAvailable('lily', smallLod);
    if (r < 0.87) return pickAvailable('clover', smallLod);
    if (r < 0.93) return pickAvailable('oat', smallLod);
    if (r < 0.97) return pickAvailable('flax', smallLod);
    return pickAvailable('grass', smallLod);
  }

  private syncMeshes(): void {
    const grouped = new Map<string, Placement[]>();
    const requestedKeys = new Set<string>();
    for (const p of this.placements) {
      const desired = pilotKey(p.species, p.lod);
      requestedKeys.add(desired);
      let renderKey = desired;
      if (!this.layers.has(desired)) {
        // LOD 升级加载期间保留同物种已加载的低档模型，杜绝走近树木时突然闪烁消失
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
      const rec = ALL_ECOLOGY_BY_KEY.get(k);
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
          // 仅近景 L0/L1 大树与大型海岸地标投射阴影，L2 远树与林下小株免阴影 pass 大幅降 GPU 开销
          const isCast = rec.lod <= 1 && (TREE_SPECIES.has(rec.id) || LARGE_PROP_SPECIES.has(rec.id));
          const meshes = handle.resource.batches.map((batch: GlbBatch) => {
            const im = new InstancedMesh(batch.geometry, batch.material, MAX_INSTANCES);
            im.count = 0;
            im.visible = false;
            im.frustumCulled = true;
            im.castShadow = isCast;
            im.receiveShadow = true;
            this.root.add(im);
            return im;
          });
          const layer: BatchLayer = { key: k, handle, meshes, idleRebuilds: 0 };
          this.layers.set(k, layer);
          this.syncMeshes();
        })
        .catch((error: unknown) => {
          this.loading.delete(k);
          this.loadErrors.push(k + ': ' + (error instanceof Error ? error.message : String(error)));
        });
    }
  }

  private applyTransforms(meshes: InstancedMesh[], items: readonly Placement[]): void {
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
    this.placements = [];
    this.treeObstacles = [];
    this.activeBiome = null;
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
