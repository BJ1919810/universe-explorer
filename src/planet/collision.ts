/**
 * 地形碰撞：查询「当前画面上真实渲染的那块瓦片」的网格高度。
 *
 * 为什么不直接用地形函数：粗 LOD 瓦片是带限采样，函数里被裁掉的高频成分
 * 不会出现在画面上。用函数值做碰撞会让人悬空或陷进地里。
 * 沿参考面外法线与渲染瓦片的三角面求交。只插值顶点高程会漏掉弦高差，
 * 在粗 LOD 上可达公里级，且等角网格的参数权重与空间重心坐标不同。
 *
 * 瓦片未就绪时回退到全细节地形函数（此时画面上也没有对应几何，
 * 仅作为短暂过渡的安全网）。
 */

import { type Vec3, addScaled, cross, dot, normalize, sub } from '../core/vec3.ts';
import { dirToFaceParam, faceParamToDir, parseTileKey, tileParamBounds } from './cubesphere.ts';
import { tileArcLength, type TerrainSource, type TileMeshData } from './terrain.ts';
import { equatorialRadius, surfaceCoordinates, surfacePoint } from './shape.ts';

export interface GroundHeight {
  readonly height: number;
  readonly key: string | null;
  readonly level: number;
  /** 切换中的父级可以用于可见性与安全钳位，不能触发着陆。 */
  readonly ready?: boolean;
  /** 尚未就绪时避免飞入粗网格的弦高凹陷。 */
  readonly safetyHeight?: number;
  /** 下降时才计算的临时制动高度。绝不作为实际地面高程。 */
  readonly brakingHeight?: (nextFootHeight: number) => number;
}

/** 渲染层提供的最小接口，避免碰撞模块依赖具体 TileManager。 */
export interface RenderedTileLookup {
  readonly gridSize: number;
  readonly maxLevel?: number;
  renderedTileAt(dir: Vec3): string | null;
  getMesh(key: string): TileMeshData | undefined;
  isRefining?(key: string): boolean;
}

/** 解 o + h·d = a + u·(b-a) + v·(c-a)。高度可正可负，运算在瓦片局部完成。 */
function intersectCell(
  mesh: TileMeshData, origin: Vec3, dir: Vec3, i: number, j: number, N: number,
): number | null {
  const pos = mesh.positions;
  const vertex = (index: number): Vec3 => [pos[index * 3]!, pos[index * 3 + 1]!, pos[index * 3 + 2]!];
  const k = j * (N + 1) + i;
  const a = vertex(k);
  const offset = sub(origin, a);
  const diagonal = sub(vertex(k + N + 2), a);
  const p = cross(dir, diagonal);
  const numerator = dot(offset, p);
  // 顶点顺序可逆，两个方向都参加求交。裙边不提供支撑。
  for (const opposite of [k + 1, k + N + 1]) {
    const edge = sub(vertex(opposite), a);
    const det = dot(edge, p);
    if (Math.abs(det) < 1e-18) continue;
    const u = numerator / det;
    if (u < -1e-7 || u > 1 + 1e-7) continue;
    const q = cross(offset, edge);
    const v = dot(dir, q) / det;
    if (v >= -1e-7 && u + v <= 1 + 1e-7) return dot(diagonal, q) / det;
  }
  return null;
}

/** 射线与格边在切平面中的最近点。共享顶点由不同瓦片的局部 float32 表示，误差可能方向相反。 */
function nearestEdgeHeight(
  mesh: TileMeshData, origin: Vec3, dir: Vec3, i: number, j: number, N: number,
): number {
  const k = j * (N + 1) + i;
  const p = mesh.positions;
  const at = (n: number): Vec3 => [p[3*n]!, p[3*n+1]!, p[3*n+2]!];
  let best = Infinity, h = 0;
  const corners = [k, k + 1, k + N + 2, k + N + 1, k];
  for (let edge = 0; edge < 4; edge++) {
    const a = at(corners[edge]!);
    const v = sub(at(corners[edge+1]!), a);
    const r = sub(origin, a);
    const tangent = addScaled(v, dir, -dot(v, dir));
    const t = clamp01(dot(r, tangent) / dot(tangent, tangent));
    const offset = addScaled(r, v, -t);
    const z = dot(offset, dir);
    const miss = addScaled(offset, dir, -z);
    if (dot(miss, miss) < best) {
      best = dot(miss, miss);
      h = -z;
    }
  }
  return h;
}

export class GroundSampler {
  private readonly lookup: RenderedTileLookup;
  private readonly fallback: TerrainSource;
  private readonly R: number;
  private brake?: { level: number; dir: Vec3; height: number };

  constructor(lookup: RenderedTileLookup, fallback: TerrainSource, bodyRadius: number) {
    this.lookup = lookup;
    this.fallback = fallback;
    this.R = bodyRadius;
  }

  heightAt(dir: Vec3): GroundHeight {
    const key = this.lookup.renderedTileAt(dir);
    const mesh = key === null ? undefined : this.lookup.getMesh(key);
    if (mesh === undefined || key === null) {
      return { height: this.fallback.sampleHeight(dir), key: null, level: -1, ready: false,
        brakingHeight: (next) => this.pendingHeight(dir, 0, next) };
    }
    const tile = parseTileKey(key);
    const bounds = tileParamBounds(tile);
    const fp = dirToFaceParam(dir);
    const N = this.lookup.gridSize;
    const u = clamp01((fp.p - bounds.p0) / (bounds.p1 - bounds.p0)) * N;
    const v = clamp01((fp.q - bounds.q0) / (bounds.q1 - bounds.q0)) * N;
    const i0 = Math.min(N - 1, Math.floor(u));
    const j0 = Math.min(N - 1, Math.floor(v));
    const origin = sub(surfacePoint(this.fallback.shape, dir), mesh.center);
    let height = intersectCell(mesh, origin, dir, i0, j0, N);
    if (height === null) {
      // 椭球法线和 float32 顶点舍入会使靠边的射线落入相邻单元。
      for (let j = Math.max(0, j0 - 1); j <= Math.min(N - 1, j0 + 1) && height === null; j++) {
        for (let i = Math.max(0, i0 - 1); i <= Math.min(N - 1, i0 + 1) && height === null; i++) {
          if (i !== i0 || j !== j0) height = intersectCell(mesh, origin, dir, i, j, N);
        }
      }
    }
    // 共享边上的 float32 舍入可能把射线挤出网格。此时取最近边在法线上的投影，
    // 保留粗网格的弦高，不能退回参考面上的线性高程。
    if (height === null) height = nearestEdgeHeight(mesh, origin, dir, i0, j0, N);
    // 正好落在格点、且两种 float32 表示相符时，沿用该点记录的高程。
    if (Math.abs(u - Math.round(u)) < 1e-9 && Math.abs(v - Math.round(v)) < 1e-9) {
      const post = mesh.elevations[Math.round(v) * (N + 1) + Math.round(u)]!;
      if (Math.fround(height) === post) height = post;
    }
    if (this.lookup.isRefining?.(key)) {
      return {
        height, key, level: tile.level, ready: false,
        safetyHeight: Math.max(height, this.fallback.sampleHeight(dir)),
        brakingHeight: (next) => this.pendingHeight(dir, tile.level + 1, next),
      };
    }
    return { height, key, level: tile.level, ready: true };
  }

  /**
   * 加载期间的父子高程不单调。V07 的 L1 可比最终地形高约 1 km。
   * 若下降到可能相交的位置，对每个待到达层只采脚下单元的四角。
   * 三角形上任意点沿脚下法线的投影不大于顶点最大投影。
   * 该值只供提前制动，静止、步行、正常收敛状态都不做这组预测。
   */
  private pendingHeight(dir: Vec3, first: number, next: number): number {
    if (next > this.fallback.metadata.maxHeight) return -Infinity;
    const prior = this.brake;
    if (prior?.level === first && dir.every((v, i) => Math.abs(v - prior.dir[i]!) < 1e-13)) {
      return prior.height;
    }
    const shape = this.fallback.shape;
    const base = surfacePoint(shape, dir);
    const fp = dirToFaceParam(dir);
    const N = this.lookup.gridSize;
    let height = -Infinity;
    for (let level = first; level <= (this.lookup.maxLevel ?? 20); level++) {
      const cells = N * 2 ** level;
      const i = Math.min(cells - 1, Math.floor((fp.p + 1) * cells / 2));
      const j = Math.min(cells - 1, Math.floor((fp.q + 1) * cells / 2));
      const tile = { face: fp.face, level, ix: Math.floor(i / N), iy: Math.floor(j / N) };
      const cellArc = tileArcLength(tile, equatorialRadius(shape)) / N;
      for (let y = j; y <= j + 1; y++) for (let x = i; x <= i + 1; x++) {
        const d = faceParamToDir(fp.face, 2 * x / cells - 1, 2 * y / cells - 1);
        const point = surfacePoint(shape, d, this.fallback.sampleHeight(d, cellArc));
        height = Math.max(height, dot(sub(point, base), dir));
      }
    }
    this.brake = { level: first, dir: [...dir], height };
    return height;
  }

  /** 地表单位法线（球面切平面中心差分，步长 step 米）。 */
  normalAt(dir: Vec3, step = 0.5): Vec3 {
    const d = normalize(dir);
    return normalize(sub(d, this.gradientVector(d, step)));
  }

  /** 坡度梯度（切平面内，无量纲 dh/ds），用于限制上坡。 */
  gradientAt(dir: Vec3, step = 0.5): { readonly t1: Vec3; readonly t2: Vec3; readonly g1: number; readonly g2: number } {
    const d = normalize(dir);
    const t1 = normalize(cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const t2 = cross(d, t1);
    const shape = this.fallback.shape;
    const base = shape.kind === 'oblate' ? surfacePoint(shape, d) : d;
    const eps = shape.kind === 'oblate' ? step : step / this.R;
    const sample = (t: Vec3, s: number): number => {
      const p = addScaled(base, t, s);
      return this.heightAt(shape.kind === 'oblate' ? surfaceCoordinates(shape, p).dir : normalize(p)).height;
    };
    return {
      t1,
      t2,
      g1: (sample(t1, eps) - sample(t1, -eps)) / (2 * step),
      g2: (sample(t2, eps) - sample(t2, -eps)) / (2 * step),
    };
  }

  /** 诊断：把梯度向量展开到行星固定系。 */
  gradientVector(dir: Vec3, step = 0.5): Vec3 {
    const g = this.gradientAt(dir, step);
    return [
      g.t1[0] * g.g1 + g.t2[0] * g.g2,
      g.t1[1] * g.g1 + g.t2[1] * g.g2,
      g.t1[2] * g.g1 + g.t2[2] * g.g2,
    ];
  }

  /** 诊断：地面法线与径向的夹角余弦。 */
  upDot(dir: Vec3, step = 0.5): number {
    return dot(this.normalAt(dir, step), normalize(dir));
  }
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 纯函数版三角插值，供单测直接验证（不需要 TileManager）。
 * u,v 为瓦片内的浮点格点坐标（0..N）。
 */
export const interpolateGridHeight = (
  elevations: Float32Array,
  N: number,
  u: number,
  v: number,
): number => {
  const i0 = Math.min(N - 1, Math.max(0, Math.floor(u)));
  const j0 = Math.min(N - 1, Math.max(0, Math.floor(v)));
  const fu = Math.min(1, Math.max(0, u - i0));
  const fv = Math.min(1, Math.max(0, v - j0));
  const stride = N + 1;
  const ha = elevations[j0 * stride + i0]!;
  const hb = elevations[j0 * stride + i0 + 1]!;
  const hc = elevations[(j0 + 1) * stride + i0]!;
  const hd = elevations[(j0 + 1) * stride + i0 + 1]!;
  return fu >= fv ? ha + fu * (hb - ha) + fv * (hd - hb) : ha + fv * (hc - ha) + fu * (hd - hc);
};
