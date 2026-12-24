/**
 * 四叉树 LOD 选择。
 *
 * 每帧从 6 个根瓦片出发，按「屏幕空间误差」决定是否细分：
 *     errorPx = geometricError · viewportHeight / (2 · tan(fovY/2) · distance)
 * 超过 splitThresholdPx 则细分；低于 splitThresholdPx · mergeRatio 才合并。
 * 两阈值之间的滞回带避免相机在阈值附近来回抖动导致瓦片反复重建。
 *
 * 裁剪：视锥 + 地平线。被裁剪的节点仍然作为叶子保留（标记 visible=false），
 * 因为父节点要被子节点原子替换，前提是所有子节点都已就绪；
 * 裁剪只降低它们的请求优先级，不影响可见性判断，
 * 因此高速转向时不会出现「转向后地表还没准备好」的空洞。
 *
 * 本模块只产出期望的树结构；资源就绪判断、父子替换与渲染集合
 * 由 TileManager 负责（见 streaming/tileManager.ts）。
 */

import { type Frustum, sphereInFrustum } from '../core/frustum.ts';
import { type Vec3, dot, length, normalize } from '../core/vec3.ts';
import { type TileId, dirToFaceParam, tileChildren, tileKey, tileParamBounds } from './cubesphere.ts';
import { equatorialRadius, surfaceCoordinates } from './shape.ts';
import {
  type TerrainSource,
  type TileBounds,
  tileBoundsOnSurface,
  tileNearestDistance,
} from './terrain.ts';

export interface LodConfig {
  readonly maxLevel: number;
  readonly splitThresholdPx: number;
  readonly mergeRatio: number;
  /** 期望叶子数量上限。超出时停止继续细分（预算保护）。 */
  readonly maxLeaves: number;
  readonly bodyRadius: number;
  /** 瓦片每边格数（用于把层级弧长换算成采样间距）。 */
  readonly gridSize: number;
}

export interface LodCamera {
  /** 相机在行星固定系中的双精度位置。 */
  readonly position: Vec3;
  readonly fovYRad: number;
  readonly viewportHeightPx: number;
  readonly frustum: Frustum;
}

export interface LodNode {
  readonly tile: TileId;
  readonly key: string;
  /** false 表示被视锥或地平线裁剪：不渲染，但仍需就绪。 */
  readonly visible: boolean;
  /** null 表示叶子。 */
  readonly children: LodNode[] | null;
  /** 屏幕空间误差（像素），仅用于调试与优先级。相机在瓦片范围内时截断到 1e6。 */
  readonly errorPx: number;
  /** errorPx 是否被截断（相机位于该瓦片覆盖范围内）。 */
  readonly saturated: boolean;
  /** 相机到瓦片曲面的最近距离估计（米）。 */
  readonly distance: number;
  /**
   * 该节点是否是「回退链上第一个缺失的瓦片」。
   *
   * 含义：它的所有祖先都还没就绪，因此只有加载它（或它的某个祖先）
   * 才能避免出现空洞。它必须获得最高优先级。
   * 祖先已就绪的节点只是「细化」，优先级由屏幕误差决定。
   */
  readonly fallbackNeeded: boolean;
}

export interface LodSelection {
  readonly roots: LodNode[];
  readonly leafCount: number;
  readonly budgetHit: boolean;
  readonly visited: number;
  readonly frustumCulled: number;
  readonly horizonCulled: number;
}

/** 地形高程上界（米），用于地平线距离估计。与 terrain 的幅度参数同量级。 */
const MAX_TERRAIN_HEIGHT = 3_500;

/**
 * 从某个视点出发，地平线内的最大可见距离（米）。
 *
 * 站在半径 R 的球面上、眼高 h，几何地平线距离约 sqrt(2Rh)。
 * 远处地形只要高过视点，还能再被看到一段，上界约 sqrt(2R·H_max)。
 * 两者相加是「任何高于地表 H_max 的几何都不可能更远还看得见」的保守估计。
 *
 * 为什么需要它（M2 修复「天空中一条细线」）：
 *   原先只用「包围球是否与视锥/地平线相交」判断可见性。
 *   层级 0 的瓦片包围球半径约 0.7 R（角度），这个宽松的判据让它总是通过，
 *   于是 L0 的粗三角形被画了出来，跨越地平线覆盖了天空的一部分，
 *   表现为天上一根细线（debugRay 实测该像素命中 4/0/0/0，距离 1.12 万 km）。
 *   在球面上，比地平线更远的几何在几何上不可见，直接裁掉既正确又省性能。
 */
export const horizonDistanceLimit = (
  bodyRadius: number, cameraAltitude: number, peakHeight = MAX_TERRAIN_HEIGHT,
): number => {
  const eye = Math.max(0, cameraAltitude) + 1;
  // 到地平线（切点）的直线距离：d = √(2Rh + h²)。
  //
  // 必须保留 h² 项：低空时 2Rh 主导，但高空时 h² 与 2Rh 同量级甚至更大。
  // M3-A 实测：漏掉 h² 后，42,000 km 高度上算出的极限只有 23,300 km，
  // 而相机到星下点的距离本身就是 42,000 km —— 于是所有瓦片都被当成「在地平线外」
  // 裁掉，行星整个消失（V13 全黑，tiles=0）。
  const toHorizon = Math.sqrt(2 * bodyRadius * eye + eye * eye);
  // 远处地形还能高出视点 MAX_TERRAIN_HEIGHT，再延长一段
  // 余量：地平线裁剪是「几何不可见」的判据，但它同时决定了**覆盖边界**。
  // 实测（BUG-014）：刚好卡在极限上的瓦片被裁掉后，那一段地平线没有回退瓦片覆盖，
  // 露出一条缝隙，透过它看到天空/水面 —— 关掉光照时表现为地平线上一串亮点。
  // 因此放宽 15%，让边界外的瓦片仍然绘制，缝隙被覆盖掉。
  const margin = 1.15;
  return margin * (toHorizon + Math.sqrt((2 * bodyRadius + peakHeight) * peakHeight));
};

/** 估算瓦片的屏幕空间误差（像素）。 */
export const screenErrorPx = (
  geometricError: number,
  distance: number,
  fovYRad: number,
  viewportHeightPx: number,
): number => {
  const safeDist = Math.max(distance, 1e-3);
  return (geometricError * viewportHeightPx) / (2 * Math.tan(fovYRad / 2) * safeDist);
};

/**
 * 地平线裁剪：相机在球外时，背向相机且完全落在地平线以下的瓦片不可见。
 * 相机贴近地表时不做地平线裁剪（避免误裁近处地形）。
 */
export const horizonVisible = (
  camPos: Vec3,
  bodyRadius: number,
  tileCenterDir: Vec3,
  tileAngularRadius: number,
): boolean => {
  const camDist = length(camPos);
  if (camDist <= bodyRadius * 1.0001) return true;
  const camDir: Vec3 = [camPos[0] / camDist, camPos[1] / camDist, camPos[2] / camDist];
  const horizonAngle = Math.acos(Math.min(1, bodyRadius / camDist));
  const cosLimit = Math.cos(Math.min(Math.PI, horizonAngle + tileAngularRadius));
  return dot(camDir, tileCenterDir) >= cosLimit;
};

/** LOD 选择器。持有滞回状态（当前处于「已细分」的瓦片集合）。 */
export class LodSelector {
  private readonly config: LodConfig;
  private readonly terrain: TerrainSource;
  /** 瓦片是否已就绪（由 TileManager 注入，用于判定回退链）。 */
  private readonly hasTile: (key: string) => boolean;
  private split = new Set<string>();
  private readonly errorCache = new Map<string, number>();
  /**
   * 瓦片包围球缓存（M2.0）。
   * 包围球必须在真实地表上计算（tileBoundsOnSurface），
   * 否则相机附近的瓦片会被近裁剪面误判为「视锥外」而整片消失。
   * 采样成本高（每瓦片 25 次高程采样），因此按瓦片键缓存一次。
   */
  private readonly boundsCache = new Map<string, TileBounds>();
  /**
   * 每瓦片的地表采样点缓存（M3-A / BUG-021）。
   * 采样点只随瓦片变化；放在选择器上跨帧复用，
   * 避免每帧对每个访问节点重算 7×7 次地形高度。
   */
  private previousRoots: readonly LodNode[] = [];
  private readonly surfaceSamples = new Map<string, Float64Array>();

  constructor(config: LodConfig, terrain: TerrainSource, hasTile?: (key: string) => boolean) {
    if (!Number.isSafeInteger(config.maxLeaves) || config.maxLeaves < 6)
      throw new RangeError('LOD budget requires at least six root tiles');
    this.config = config;
    this.terrain = terrain;
    this.hasTile = hasTile ?? (() => false);
  }

  /** 增量淘汰最旧的缓存条目，避免超过上限时整表 .clear() 引发单帧卡顿。 */
  private trimMap<V>(map: Map<string, V>, maxEntries: number, evictCount: number): void {
    if (map.size <= maxEntries) return;
    let removed = 0;
    for (const key of map.keys()) {
      map.delete(key);
      if (++removed >= evictCount) break;
    }
  }

  /** 记录某瓦片的实测几何误差，供下一帧 LOD 决策使用。 */
  reportGeometricError(key: string, error: number): void {
    this.errorCache.set(key, error);
    this.trimMap(this.errorCache, 20_000, 2_500);
  }

  /** 动态调整屏幕空间误差细分阈值（画质档位实时生效）。 */
  setSplitThresholdPx(thresholdPx: number): void {
    if (!Number.isFinite(thresholdPx) || thresholdPx <= 0.1) return;
    (this.config as { splitThresholdPx: number }).splitThresholdPx = thresholdPx;
  }

  /** 丢弃滞回状态（相机瞬移或场景重置时调用）。 */
  reset(): void {
    this.split.clear();
  }

  // An all-at-once flush forced >10k terrain queries in one panning frame.
  // Protect the last selection and evict an eighth of the budget at a time.
  private trimSamples(): void {
    const keep = new Set<string>();
    const visit = ({tile,children}: LodNode) => {
      keep.add([tile.face,tile.level,tile.ix,tile.iy,7].join(':'));
      children?.forEach(visit);
    };
    this.previousRoots.forEach(visit);
    for (const key of this.surfaceSamples.keys()) {
      if (!keep.has(key)) this.surfaceSamples.delete(key);
      if (this.surfaceSamples.size <= 5250) break;
    }
  }

  select(cam: LodCamera): LodSelection {
    if (this.surfaceSamples.size > 6000) this.trimSamples();
    const stats = { leafCount: 6, visited: 0, frustumCulled: 0, horizonCulled: 0 };
    const { maxLevel, splitThresholdPx, mergeRatio, maxLeaves } = this.config;
    const mergeThresholdPx = splitThresholdPx * mergeRatio;
    const { shape, metadata, seaLevel } = this.terrain;
    const R = equatorialRadius(shape);
    const { dir: camDir, height } = surfaceCoordinates(shape, cam.position);
    const underfoot = dirToFaceParam(camDir);
    // A nearly level coast can have little vertical error yet interpolate
    // hundreds of pixels of shoreline/climate from one triangle. Limit the
    // projected sampling interval in visible orbital/descending views.
    // Near the ground, relief and the material's micro-detail dominate.
    const altitude = height - this.terrain.sampleHeight(camDir);
    const t = Math.min(1, Math.max(0, (altitude - 1_500) / (20_000 - 1_500)));
    const footprintWeight = t * t * (3 - 2 * t);

    // Transform to a sphere for occlusion only. Scale Y on both camera and
    // bounds, never use this affine space for frustum tests or screen error.
    const sy = shape.kind === 'sphere' ? 1 : R / shape.b;
    const scaled = (p: Vec3): Vec3 => sy === 1 ? p : [p[0], p[1] * sy, p[2]];
    const eye = scaled(cam.position);
    const eyeAltitude = length(eye) - R;
    const floor = sy * Math.min(0, eyeAltitude >= seaLevel ? seaLevel : metadata.minHeight);
    const peak = sy * Math.max(0, metadata.maxHeight, seaLevel);
    const occluder = R + floor;
    const peakAngle = Math.acos(occluder / (R + peak));
    const horizonLimit = horizonDistanceLimit(occluder, eyeAltitude - floor, peak - floor);

    // A split always adds three leaves. Queue candidates before making that
    // decision, so earlier cube faces cannot exhaust the budget before the
    // camera's own face has even been evaluated.
    type Candidate = { node: Omit<LodNode, 'children'> & { children: LodNode[] | null }; priority: number };
    const candidates: Candidate[] = [];
    const nextSplit = new Set<string>();

    const visit = (tile: TileId, ancestorCached: boolean): LodNode => {
      stats.visited++;
      const key = tileKey(tile);
      const bounds = this.boundsOf(tile);
      const center = scaled(bounds.center);
      const cached = this.hasTile(key);
      // 祖先都没就绪时，本节点是回退链上的第一块缺失瓦片。
      const fallbackNeeded = !ancestorCached && !cached;

      const inFrustum = sphereInFrustum(cam.frustum, bounds.center, bounds.radius);
      const radiusRatio = bounds.radius * sy / length(center);
      const aboveHorizon = radiusRatio >= 1 || horizonVisible(
        eye, occluder, normalize(center), Math.asin(radiusRatio) + peakAngle,
      );
      // 传入地形源：近地时最近点是相机正下方的真实地表，而不是参考球面。
      const toCam = tileNearestDistance(tile, cam.position, R, this.terrain, 7, this.surfaceSamples, camDir);

      // 地平线距离裁剪：比地平线更远的几何在球面上不可见（见 horizonDistanceLimit）。
      const beyondHorizon = toCam > horizonLimit;

      const visible = inFrustum && aboveHorizon && !beyondHorizon;
      if (!inFrustum) stats.frustumCulled++;
      else if (!aboveHorizon || beyondHorizon) stats.horizonCulled++;
      const rawErrPx = this.estimateError(tile, toCam, cam, visible ? footprintWeight : 0);
      // 相机落在瓦片覆盖范围内时距离为 0，屏幕误差会饱和。
      // 决策用未截断值（等价于「必须细分」），上报值截断到 1e6 px 以免污染证据。
      const errorPx = Math.min(rawErrPx, 1e6);
      const saturated = rawErrPx > 1e6;

      const wasSplit = this.split.has(key);
      const wantSplit =
        tile.level < maxLevel &&
        (wasSplit ? rawErrPx > mergeThresholdPx : rawErrPx > splitThresholdPx);

      const node = { tile, key, visible, children: null, errorPx, distance: toCam, saturated, fallbackNeeded };
      if (wantSplit) {
        let priority = rawErrPx;
        if (tile.face === underfoot.face) {
          const b = tileParamBounds(tile);
          if (underfoot.p >= b.p0 && underfoot.p <= b.p1 &&
              underfoot.q >= b.q0 && underfoot.q <= b.q1) priority = Infinity;
        }
        // Ascending queue, equal errors retain discovery order.
        let lo = 0, hi = candidates.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (candidates[mid]!.priority < priority) lo = mid + 1;
          else hi = mid;
        }
        candidates.splice(lo, 0, { node, priority });
      }
      return node;
    };

    const roots: LodNode[] = [];
    for (let f = 0; f < 6; f++) roots.push(visit({ face: f, level: 0, ix: 0, iy: 0 }, false));
    while (candidates.length && stats.leafCount + 3 <= maxLeaves) {
      const { node } = candidates.pop()!;
      stats.leafCount += 3;
      nextSplit.add(node.key);
      node.children = tileChildren(node.tile).map((c) => visit(c, !node.fallbackNeeded));
    }
    // Forget descendants of merged branches, including those no longer visited.
    this.previousRoots = roots;
    this.split = nextSplit;

    return {
      roots,
      leafCount: stats.leafCount,
      budgetHit: candidates.length > 0,
      visited: stats.visited,
      frustumCulled: stats.frustumCulled,
      horizonCulled: stats.horizonCulled,
    };
  }

  /** 瓦片在真实地表上的包围球（带缓存）。 */
  private boundsOf(tile: TileId): TileBounds {
    const key = tileKey(tile);
    let b = this.boundsCache.get(key);
    if (b === undefined) {
      b = tileBoundsOnSurface(tile, this.config.bodyRadius, this.terrain);
      this.trimMap(this.boundsCache, 20_000, 2_500);
      this.boundsCache.set(key, b);
    }
    return b;
  }

  /**
   * 估计瓦片的屏幕空间误差。
   *
   * 关键（M2 修复「近处粗多边形」）：
   *   **误差必须约束「更细层级会带来多少细节」，而不只是「当前网格自身有多不平」。**
   *   用当前网格的实测几何误差做判据是自指的：粗网格按定义只含低频成分，
   *   实测误差很小，于是永远不细分——哪怕脚下这块 L14（19 m 格距）
   *   在 1.7 m 眼高处占满整个下半幅画面，粗糙得像一块塑料板。
   *
   *   因此取两者的较大值：
   *   - 先验：与层级弧长成正比，代表「再细分一级大概能多出多少细节」；
   *   - 实测：当前网格的真实几何误差（对已生成且确实粗糙的瓦片更准）。
   *
   *   先验让近处持续细分到 maxLevel，实测值防止远处过度细分。
   */
  private estimateError(tile: TileId, distance: number, cam: LodCamera, footprintWeight: number): number {
    const key = tileKey(tile);
    const shape = this.terrain.shape;
    const R = equatorialRadius(shape);
    const cellAngle = (Math.PI / 2) / ((1 << tile.level) * this.config.gridSize);
    const cell = R * cellAngle;
    // Sag of the grid diagonal, approximately (sqrt(2) * cellAngle)^2 / 8.
    const curvature = (shape.kind === 'sphere' ? R : R * (R / shape.b)) * cellAngle ** 2 / 4;
    // With the default two-pixel threshold this requests a split at 20 px.
    const footprint = cell * footprintWeight / 10;
    const error = Math.max(this.unrepresentedDetail(cell), this.errorCache.get(key) ?? 0,
      curvature, footprint);
    return screenErrorPx(error, distance, cam.fovYRad, cam.viewportHeightPx);
  }

  /**
   * 当前采样间距下「尚未被表示」的细节幅度（米），再乘经验系数当作几何误差。
   *
   * 这比「弧长 × 常数」更贴近物理：地形细节的幅度随波长下降，
   * 而不是随瓦片层级线性下降。
   *
   * 依据 src/planet/terrain.ts 的频带参数：
   *   - 近景细节频带：波长 6 m、幅度 0.28 m；
   *   - 行走尺度频带：波长 318 m 起、每倍频 ×0.7（0.7^4 ≈ 0.24 → 20 m / 0.72 m）。
   *
   * 采样间距 c 会裁掉波长 < 2c 的成分，因此取 λ = 2c 处的幅度。
   */
  private unrepresentedDetail(cellArc: number): number {
    const lambda = cellArc * 2;
    // Continuous power-law spectrum from fine 6 m ripples up through macro mountain relief,
    // without discontinuous jumps at 6 m or 20 m. Capped smoothly to keep leaf budget well below 700.
    const amplitude =
      lambda <= 318
        ? Math.max(0.28, 3 * Math.pow(0.7, Math.log2(318 / Math.max(6, lambda))))
        : Math.min(280, 3 * Math.pow(lambda / 318, 0.72));
    // 几何误差 ≈ 幅度 × 0.35（相对线性插值的偏差量级）
    return amplitude * 0.35;
  }
}
