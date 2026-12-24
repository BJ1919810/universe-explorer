/**
 * 地形源（TerrainSource）与程序化地形实现。
 *
 * 职责边界（spec/ARCHITECTURE.md「球面地形与资源」）：
 *  - metadata：单位、覆盖、分辨率、出处、版本；
 *  - sampleHeight(dir, cellArc)：以「单位方向」为唯一输入的纯函数，
 *    真实数据与程序化生成共用；
 *  - buildTile(req)：生成一块瓦片网格，输出相对瓦片中心的 float32 顶点，
 *    中心以双精度返回，渲染层再做相机相对变换。
 *
 * 频带裁剪（M1.2）
 *  瓦片网格是点采样，采样间距 = cellArc（米）。若地形含有比 2·cellArc 更短波长的成分，
 *  采样结果会混叠：高度随机抖动、法线闪烁（远距离「材质闪烁」的主要来源）。
 *  因此每个倍频按「波长 / cellArc」加权：比值 ≥ 4 完全保留，≤ 2 完全丢弃，中间平滑过渡。
 *  权重只依赖 cellArc，而同一层级所有瓦片的 cellArc 相同，所以：
 *   - 同层级跨瓦片/跨面仍然逐位一致（接缝不受影响）；
 *   - 粗层级只保留它能表示的成分，细层级逐步补回细节（LOD 误差有界）；
 *   - cellArc 传 0 表示「全细节」，用于碰撞兜底与地貌分析。
 *
 * M2 变更（生成器版本 v2 → v3）
 *  1. 地形起伏按气候分区塑形（荒漠低平多沙丘、寒带嶙峋、极地开阔）；
 *  2. 每个顶点附带气候属性（温度、湿度），供地表材质做生物群系分层着色；
 *  3. 海平面以下的地形压缩成平滑海盆（岸线位置不变）；
 *  4. 瓦片额外产出水面子网格（海平面球面），供海洋渲染。
 *  版本号进入缓存键，旧缓存自动失效（见 ADR-009）。
 *
 * 确定性：输出只取决于 (generatorVersion, seed, tile, gridSize, bodyRadius)，
 * 与请求顺序、缓存命中、线程调度无关。
 */

import { type Vec3, cross, distance, dot, normalize, scale, sub } from '../core/vec3.ts';
import { NoiseField } from '../core/noise.ts';
import { impactField } from './impacts.ts';
import {
  type BodyShape,
  equatorialRadius,
  surfaceCoordinates,
  surfacePoint,
  validateShape,
} from './shape.ts';
import {
  ClimateField,
  type ClimateSample,
  type ShapeProfile,
} from './climate.ts';
import {
  FACE_BASES,
  type TileId,
  faceParamToDir,
  gridParam,
  tileKey,
  tileParamBounds,
  unwarp,
} from './cubesphere.ts';

export const TERRAIN_GENERATOR_VERSION = 4;

/** 纯算术 smoothstep，保证跨平台逐位一致（不使用超越函数）。 */
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

export interface TerrainMetadata {
  readonly id: string;
  readonly generatorVersion: number;
  /** 高程单位。 */
  readonly units: 'm';
  readonly coverage: string;
  readonly verticalDatum: string;
  readonly provenance: 'procedural' | 'observed' | 'mixed';
  /** 高程范围（米，相对参考球面）。 */
  readonly minHeight: number;
  readonly maxHeight: number;
  /** 海平面高程（米，相对参考球面）。 */
  readonly seaLevel: number;
}

export interface TileRequest {
  readonly tile: TileId;
  /** 每边格数，必须是 2 的幂。 */
  readonly gridSize: number;
  /** 参考球半径（米）。 */
  readonly bodyRadius: number;
  readonly seed: number;
  readonly generatorVersion: number;
  /** 是否生成 skirt（用于掩盖不同 LOD 之间的缝隙）。 */
  readonly skirt: boolean;
}

/** 瓦片内的水面子网格（海平面球面，随地形 LOD 一起流动）。 */
export interface WaterMeshData {
  /** 水面顶点，相对 center（米）。 */
  readonly positions: Float32Array;
  /** 每顶点水深（米，海平面减地形高程）；>0 表示该处被淹没。 */
  readonly depths: Float32Array;
  readonly indices: Uint16Array;
}

export interface TileMeshData {
  readonly key: string;
  /** Solid surface indices before the visual seam skirts (e.g. for shadow casters). */
  readonly gridIndexCount: number;
  /** 顶点位置，相对 center（米）。 */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** 每个顶点的高程（米，相对参考球面）。着色用。 */
  readonly elevations: Float32Array;
  /** 每个顶点的坡度（1 - n·up，0 = 平地）。着色用。 */
  readonly slopes: Float32Array;
  /** 每个顶点的温度（0..1）。生物群系着色用。 */
  readonly temperatures: Float32Array;
  /** 每个顶点的湿度（0..1）。生物群系着色用。 */
  readonly moistures: Float32Array;
  /**
   * 每个顶点的**烘焙细节**（-1..1）。材质用它做近景微观变化。
   * 在 CPU 用 double 精度按绝对方向算好，因此没有 FP32 绝对坐标量化问题
   * （ADR-012 第 2 条）。幅度随 cellArc 平滑衰减，避免粗层级欠采样产生摩尔纹。
   */
  readonly details: Float32Array;
  readonly indices: Uint16Array;
  /** 瓦片中心在行星固定系中的双精度坐标（米）。 */
  readonly center: Vec3;
  readonly minHeight: number;
  readonly maxHeight: number;
  /** 该瓦片网格相对真实曲面的几何误差上界（米），用于 LOD 决策。 */
  readonly geometricError: number;
  /** 水面子网格；该瓦片没有水下部分时为 null。 */
  readonly water: WaterMeshData | null;
  /** GPU 缓冲字节数估算。 */
  readonly byteLength: number;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

export interface TerrainSource {
  /** Cube-Sphere directions denote geodetic normals in this body-fixed frame. */
  readonly shape: BodyShape;
  readonly climate: ClimateField;
  readonly metadata: TerrainMetadata;
  /** 海平面高程（米，相对参考球面）。 */
  readonly seaLevel: number;
  /**
   * 纯函数：单位方向 → 高程（米）。
   * @param cellArc 采样间距（米）。传 0 或省略表示全细节。
   */
  sampleHeight(dir: Vec3, cellArc?: number): number;
  /** 纯函数：单位方向 + 高程 → 气候与生物群系。 */
  sampleClimate(dir: Vec3, elevation: number): ClimateSample;
  /** 纯函数：生成瓦片网格。可在 Worker 中调用。 */
  buildTile(req: TileRequest): TileMeshData;
}

export interface ProceduralTerrainParams {
  readonly relief?: 'ice-rifts/1'|'impacts/1'|'impacts/2';
  /** Minimum fraction of ridge/detail relief preserved in dry basins. */
  readonly basinRelief?: number;
  readonly seed: number;
  /** 气候噪声种子（与地形种子分离）。 */
  readonly climateSeed: number;
  readonly bodyRadius: number;
  /** 海平面高程（米，相对参考球面）。 */
  readonly seaLevel: number;
  /** 行星固定系中的自转轴（单位向量），用于纬度。 */
  readonly spinAxis: Vec3;
  /** 大陆尺度起伏幅度（米）。 */
  readonly continentAmplitude: number;
  /** 大陆尺度频率（每单位方向）。 */
  readonly continentFrequency: number;
  /** 山地起伏幅度（米）。 */
  readonly mountainAmplitude: number;
  readonly mountainFrequency: number;
  /** 局部丘陵幅度（米）。 */
  readonly detailAmplitude: number;
  readonly detailFrequency: number;
  /** 行走尺度起伏幅度（米）。波长约 20–300 m。 */
  readonly microAmplitude: number;
  readonly microFrequency: number;
  readonly microOctaves: number;
  /**
   * 近景细节幅度（米）与频率。
   *
   * 波长约 6 m：玩家眼高 1.7 m 时，脚下 3 m 范围内只有这一档起伏可见。
   * 没有它，近地画面是一整片光滑的多边形（实测 V05 下半幅完全是平的）。
   * 频率取 1.06e6（= R/6 m），在 L18（格距 1.2 m）上仍可采样到，
   * 在 L16（格距 4.8 m）会被频带裁剪掉——正是想要的 LOD 行为。
   */
  readonly fineAmplitude: number;
  readonly fineFrequency: number;
  readonly fineOctaves: number;
  readonly octaves: number;
}

export const DEFAULT_PROCEDURAL_PARAMS: ProceduralTerrainParams = {
  seed: 20261211,
  climateSeed: 20261212,
  bodyRadius: 6_371_000,
  seaLevel: 0,
  spinAxis: [0, 1, 0],
  continentAmplitude: 3_000,
  continentFrequency: 2.0,
  mountainAmplitude: 3_200,
  mountainFrequency: 30.0,
  detailAmplitude: 900,
  detailFrequency: 420.0,
  microAmplitude: 3.0,
  microFrequency: 20_000.0,
  microOctaves: 5,
  fineAmplitude: 0.28,
  fineFrequency: 1_060_000.0,
  fineOctaves: 2,
  octaves: 11,
};

/** 各频带的固定偏移，避免不同频带使用同一噪声场时产生相关。 */
const BAND_OFFSETS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [11.3, -7.1, 3.7],
  [-4.2, 9.8, -1.6],
  [23.7, -15.9, 6.4],
  [-13.4, 5.8, 21.2],
  [31.9, -22.4, 7.1],
  [-8.1, 17.6, 23.4],
  [41.2, -3.8, -14.7],
];

export class ProceduralTerrain implements TerrainSource {
  readonly metadata: TerrainMetadata;
  readonly shape: BodyShape;
  readonly climate: ClimateField;
  private readonly noise: NoiseField;
  private readonly params: ProceduralTerrainParams;
  private readonly impacts?: ReturnType<typeof impactField>;

  constructor(
    params: ProceduralTerrainParams = DEFAULT_PROCEDURAL_PARAMS,
    shape: BodyShape = { kind: 'sphere', radius: params.bodyRadius },
  ) {
    validateShape(shape);
    this.shape = shape;
    this.params = params;
    if(params.relief==='impacts/1' || params.relief==='impacts/2') this.impacts=impactField(params.seed,params.bodyRadius);
    this.noise = new NoiseField(params.seed);
    this.climate = new ClimateField({
      seed: params.climateSeed,
      spinAxis: params.spinAxis,
      seaLevel: params.seaLevel,
    });
    const maxAmp =
      params.continentAmplitude +
      params.mountainAmplitude +
      params.detailAmplitude +
      params.microAmplitude + (params.relief === 'impacts/2' ? 112 : 0) + (this.impacts ? 6200 : params.relief==='ice-rifts/1' ? 850 : 0);
    this.metadata = {
      id: `procedural/${params.seed}/v${TERRAIN_GENERATOR_VERSION}` + (params.relief === 'impacts/2' ? '/impacts/2' : ''),
      generatorVersion: TERRAIN_GENERATOR_VERSION,
      units: 'm',
      coverage: 'global',
      verticalDatum: shape.kind === 'sphere' ? `sphere r=${shape.radius} m`
        : `oblate a=${shape.a} b=${shape.b} m, geodetic height`,
      provenance: 'procedural',
      minHeight: -maxAmp,
      maxHeight: maxAmp,
      seaLevel: params.seaLevel,
    };
  }

  get seaLevel(): number {
    return this.params.seaLevel;
  }

  sampleClimate(dir: Vec3, elevation: number): ClimateSample {
    return this.climate.sample(dir, elevation);
  }

  sampleHeight(dir: Vec3, cellArc = 0): number {
    const p = this.params;
    const R = p.bodyRadius;
    const profile = this.climate.profile(dir);
    const continents = this.band(dir, p.continentFrequency, p.octaves, 0.5, cellArc, R, 0);
    // 山地只在大陆高处出现，用大陆项做调制，避免「到处一样」的噪声地形
    const landMask = Math.max(p.basinRelief ?? 0,smoothstep(-0.1, 0.3, continents));
    const mBand = this.bandWithVariance(dir, p.mountainFrequency, p.octaves, 0.62, cellArc, R, 1);
    // Variance-conserving expectation of (1 - |m|)^2 when high octaves are band-limited out:
    // E[|X|] ≈ sqrt(mu^2 + (2/pi)*sigma^2), E[X^2] = mu^2 + sigma^2.
    // At cellArc = 0 (fine LOD), sigma = 0 so this is bit-identical to (1 - |m|)^2.
    const mAbsExp = Math.sqrt(mBand.value * mBand.value + (2 / Math.PI) * mBand.unresolvedVar);
    const mRidgedSq = Math.max(0, 1 - 2 * mAbsExp + mBand.value * mBand.value + mBand.unresolvedVar);
    const mountains = (mRidgedSq - 0.5) * landMask * p.mountainAmplitude * profile.mountainGain;
    // 局部丘陵：只在山地区域叠加，给近地视角提供可读的起伏
    const d = this.band(
      dir,
      p.detailFrequency,
      Math.max(4, p.octaves - 5),
      0.6,
      cellArc,
      R,
      2,
    );
    const detail = d * landMask * p.detailAmplitude * profile.detailGain;
    // 行走尺度起伏：给地表近景提供真实几何起伏（不是贴图）
    const micro =
      this.band(dir, p.microFrequency, p.microOctaves, 0.7, cellArc, R, 3) *
      p.microAmplitude *
      profile.microGain *
      (0.35 + 0.65 * landMask);
    let h =
      continents * p.continentAmplitude +
      mountains +
      detail +
      micro;

    // 沙丘：干旱区的特征性地貌（M2）
    if (profile.duneAmplitude > 0) {
      const duneBand = this.bandWithVariance(
        dir,
        profile.duneFrequency,
        3,
        0.55,
        cellArc,
        R,
        4,
      );
      const duneAbsExp = Math.sqrt(duneBand.value * duneBand.value + (2 / Math.PI) * duneBand.unresolvedVar);
      const duneRidgedSq = Math.max(0, 1 - 2 * duneAbsExp + duneBand.value * duneBand.value + duneBand.unresolvedVar);
      const shaped =
        profile.duneSharpness * (duneRidgedSq * 2 - 1) +
        (1 - profile.duneSharpness) * duneBand.value;
      h += shaped * profile.duneAmplitude * landMask;
    }

    // 近景细节：6 m 波长的小起伏，只在足够近时才被频带裁剪保留。
    const fine =
      this.band(dir, p.fineFrequency, p.fineOctaves, 0.5, cellArc, R, 5) *
      p.fineAmplitude *
      (0.4 + 0.6 * landMask);
    h += fine;
    if(this.impacts) h+=this.impacts(dir,cellArc);
    // Broken ejecta ridges between the kilometre-scale bowls and regolith.
    // Filter the fold itself as the last octave disappears. Workers and
    // walking/collision queries use this exact same spherical field.
    if (p.relief === 'impacts/2' && cellArc < 410) {
      const ridgeBand = this.bandWithVariance(dir, R/820, 6, 0.54, cellArc, R, 6);
      const ridge = ridgeBand.value;
      const crest = Math.sqrt(ridge*ridge + 0.00036 + ridgeBand.unresolvedVar) - 0.018;
      const ejecta = smoothstep(-0.22, 0.30, d);
      const shoulder = (0.15 - Math.min(1, crest)) * (12 + ejecta * 100);
      // A scarp has one steep wall and a sloping apron. Shorter folds
      // feather out on the apron and disappear independently with LOD.
      const ledge = 0.54 - smoothstep(-0.09, 0.052, ridge);
      const fractureBand = cellArc < 98
        ? this.bandWithVariance(dir, R/196, 5, 0.54, cellArc, R, 7)
        : { value: 0, unresolvedVar: 0 };
      const fold = Math.sqrt(fractureBand.value*fractureBand.value + 0.00018 + fractureBand.unresolvedVar);
      const shards = (0.13 - Math.min(0.63, fold)) * (1 - smoothstep(29,98,cellArc));
      const broken = (0.20 + 0.80 * (1 - ejecta)) * (1 - smoothstep(0.11, 0.39, crest));
      const ridgeDetail = shoulder + broken * (ledge * 44 + shards * 61);
      h += Math.max(-112, Math.min(112, ridgeDetail)) * (1 - smoothstep(130,410,cellArc));
    }
    if(p.relief==='ice-rifts/1'){
      // Broad, winding fractures in the ice shell, filtered before they
      // become sub-grid. The material picks up their depth and slopes.
      const riftBand=this.bandWithVariance(dir,6.5,5,0.48,cellArc,R,2);
      const width=Math.sqrt(riftBand.value*riftBand.value+(2/Math.PI)*riftBand.unresolvedVar);
      const resolved=1-smoothstep(R/850,R/180,cellArc);
      h+=resolved*(145*(1-smoothstep(0.012,0.043,Math.abs(width-0.05)))-
        710*(1-smoothstep(0.001,0.034,width)));
    }

    // 海盆压缩：海平面以下的地形被水体覆盖，压平以得到平滑海床。
    // 变换在 h = seaLevel 处连续，因此岸线位置不变。
    if (h < p.seaLevel) {
      h = p.seaLevel + (h - p.seaLevel) * 0.55;
    }
    return h;
  }

  buildTile(req: TileRequest): TileMeshData {
    return buildTileFromSource(this, req);
  }

  /**
   * 单个频带的 fBm，按采样间距做频带裁剪。
   * 归一化分母始终是完整 fBm 的幅度和，因此丢弃高频只降低该频带的总能量，
   * 不会把剩余成分放大。
   */
  private band(
    dir: Vec3,
    baseFrequency: number,
    octaves: number,
    gain: number,
    cellArc: number,
    R: number,
    bandIndex: number,
  ): number {
    const off = BAND_OFFSETS[bandIndex]!;
    let amp = 1;
    let freq = baseFrequency;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      const wavelength = R / freq;
      const w = cellArc > 0 ? smoothstep(2, 4, wavelength / cellArc) : 1;
      if (w > 0) {
        sum +=
          amp *
          w *
          this.noise.noise3(dir[0] * freq + off[0], dir[1] * freq + off[1], dir[2] * freq + off[2]);
      }
      norm += amp;
      amp *= gain;
      freq *= 2;
    }
    return norm > 0 ? sum / norm : 0;
  }

  /**
   * Like band(), but also returns the normalized variance of attenuated high octaves
   * so nonlinear folds (1 - |x|)^2 keep a consistent expected value across all LODs.
   * NOISE_VAR ≈ 0.082 matches 3D simplex/gradient noise variance (~sigma ≈ 0.286).
   */
  private bandWithVariance(
    dir: Vec3,
    baseFrequency: number,
    octaves: number,
    gain: number,
    cellArc: number,
    R: number,
    bandIndex: number,
  ): { value: number; unresolvedVar: number } {
    const NOISE_VAR = 0.066;
    const off = BAND_OFFSETS[bandIndex]!;
    let amp = 1;
    let freq = baseFrequency;
    let sum = 0;
    let norm = 0;
    let missingVar = 0;
    for (let i = 0; i < octaves; i++) {
      const wavelength = R / freq;
      const w = cellArc > 0 ? smoothstep(2, 4, wavelength / cellArc) : 1;
      if (w > 0) {
        sum +=
          amp *
          w *
          this.noise.noise3(dir[0] * freq + off[0], dir[1] * freq + off[1], dir[2] * freq + off[2]);
      }
      if (w < 1) {
        missingVar += amp * amp * (1 - w * w) * NOISE_VAR;
      }
      norm += amp;
      amp *= gain;
      freq *= 2;
    }
    const inv = norm > 0 ? 1 / norm : 0;
    return { value: sum * inv, unresolvedVar: missingVar * inv * inv };
  }
}

/**
 * 瓦片网格构建。独立函数以便 worker 与主线程共用同一份实现。
 *
 * 顶点布局：先 (N+1)² 个网格顶点，再 4 条边各 (N+1) 个 skirt 顶点。
 * 索引布局：先 N²·2 个网格三角形，再 4·N·4 个 skirt 三角形。
 */
export const buildTileFromSource = (
  source: TerrainSource,
  req: TileRequest,
): TileMeshData => {
  const { tile, gridSize: N } = req;
  // Uint16 indices cannot address a 257 × 257 grid, even without skirts.
  if (!Number.isInteger(N) || N < 1 || N > 128 || (N & (N - 1)) !== 0) {
    throw new Error(`gridSize must be a power of two in [1, 128], got ${N}`);
  }
  if (req.generatorVersion !== source.metadata.generatorVersion) {
    throw new Error(
      `generator version mismatch: request ${req.generatorVersion}, source ${source.metadata.generatorVersion}`,
    );
  }
  const shape = source.shape;
  const R = equatorialRadius(shape);
  const bounds = tileParamBounds(tile);
  const gridVerts = (N + 1) * (N + 1);
  const skirtVerts = req.skirt ? 4 * (N + 1) : 0;
  const vertexCount = gridVerts + skirtVerts;
  const gridTris = N * N * 2;
  // skirt 四边形同时发出两种绕序：背面剔除开启时只有朝外的那一份可见，
  // 无论边的走向如何都不会留下洞。skirt 只占总量的很小一部分。
  const skirtTris = req.skirt ? 4 * N * 4 : 0;
  const triangleCount = gridTris + skirtTris;

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const details = new Float32Array(vertexCount);
  const elevations = new Float32Array(vertexCount);
  const slopes = new Float32Array(vertexCount);
  const temperatures = new Float32Array(vertexCount);
  const moistures = new Float32Array(vertexCount);
  const indices = new Uint16Array(triangleCount * 3);

  // 瓦片中心方向与双精度中心点
  const pc = (bounds.p0 + bounds.p1) / 2;
  const qc = (bounds.q0 + bounds.q1) / 2;
  const centerDir = faceParamToDir(tile.face, pc, qc);
  const center = surfacePoint(shape, centerDir);
  // On a coordinate-plane edge the corresponding world component is exactly
  // zero. Choose a representable local origin on that axis so both neighbours
  // reconstruct zero exactly (centre + Float32(-centre)), including at mixed LOD.
  // All other components retain their full precision.
  const basis = FACE_BASES[tile.face]!;
  for (let axis = 0; axis < 3; axis++) {
    if ((basis.u[axis] && (bounds.p0 === 0 || bounds.p1 === 0)) ||
        (basis.v[axis] && (bounds.q0 === 0 || bounds.q1 === 0))) {
      center[axis] = Math.fround(center[axis]!);
    }
  }

  // 采样间距：同一层级所有瓦片相同 → 频带裁剪权重一致 → 跨瓦片法线连续。
  const arc = tileArcLength(tile, R);
  const cellArc = arc / N;
  const eps = cellArc / R;
  const seaLevel = source.seaLevel;

  let minHeight = Infinity;
  let maxHeight = -Infinity;
  const heights = new Float64Array(gridVerts);
  const dirs: Vec3[] = new Array(gridVerts);

  for (let j = 0; j <= N; j++) {
    const q = gridParam(bounds.q0, bounds.q1, j, N);
    for (let i = 0; i <= N; i++) {
      const p = gridParam(bounds.p0, bounds.p1, i, N);
      const dir = faceParamToDir(tile.face, p, q);
      const h = source.sampleHeight(dir, cellArc);
      const idx = j * (N + 1) + i;
      heights[idx] = h;
      elevations[idx] = h;
      dirs[idx] = dir;
      if (h < minHeight) minHeight = h;
      if (h > maxHeight) maxHeight = h;

      const point = surfacePoint(shape, dir, h);
      positions[idx * 3] = point[0] - center[0];
      positions[idx * 3 + 1] = point[1] - center[1];
      positions[idx * 3 + 2] = point[2] - center[2];

      // 烘焙细节：double 精度的多倍频值噪声，波长约 6 m。
      // 幅度按 cellArc 平滑衰减（cellArc ≤ 2 m 满幅，≥ 6 m 归零），
      // 这样只有真正足够密的瓦片才带微观细节，粗层级不产生摩尔纹。
      const detailAmp = cellArc <= 2 ? 1 : cellArc >= 6 ? 0 : 1 - (cellArc - 2) / 4;
      details[idx] = detailAmp === 0 ? 0 : detailAmp * bakedDetail(dir, R, cellArc);
      const n = surfaceNormal(source, dir, h, eps, R, cellArc);
      normals[idx * 3] = n[0];
      normals[idx * 3 + 1] = n[1];
      normals[idx * 3 + 2] = n[2];
      slopes[idx] = Math.max(0, 1 - (n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]));

      const climate = source.sampleClimate(dir, h);
      temperatures[idx] = climate.temperature;
      moistures[idx] = climate.moisture;
    }
  }

  // 几何误差上界：线性插值误差 ≈ |二阶差分| / 8
  let maxSecondDiff = 0;
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const idx = j * (N + 1) + i;
      if (i > 0 && i < N) {
        const d2 = Math.abs(heights[idx - 1]! - 2 * heights[idx]! + heights[idx + 1]!);
        if (d2 > maxSecondDiff) maxSecondDiff = d2;
      }
      if (j > 0 && j < N) {
        const d2 = Math.abs(
          heights[idx - (N + 1)]! - 2 * heights[idx]! + heights[idx + (N + 1)]!,
        );
        if (d2 > maxSecondDiff) maxSecondDiff = d2;
      }
    }
  }
  const geometricError = Math.max(maxSecondDiff / 8, cellArc * 1e-4);

  // 网格三角形（从球外看逆时针）。对角线固定为 a–d，碰撞插值依赖这一点。
  let t = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i;
      const b = a + 1;
      const c = a + (N + 1);
      const d = c + 1;
      indices[t++] = a;
      indices[t++] = b;
      indices[t++] = d;
      indices[t++] = a;
      indices[t++] = d;
      indices[t++] = c;
    }
  }

  if (req.skirt) {
    // skirt 深度：必须只覆盖「相邻 LOD 之间的实际高程差」。
    //
    // 关键（M2.0 修复地平线上的亮线）：
    //   原实现取「瓦片弧长的 2%」。L5 瓦片的弧长是 312 km，裙边因此高达 6.2 km；
    //   在地平线方向它就是一堵几公里高的墙，表现为天空中一条突兀的亮线
    //   （而且颜色被大气染成蓝色，远看像一条「光线」）。
    //
    //   除本地细节差，粗一层的弦中点还会落在参考曲面下方。
    //   弦高随格距的平方衰减，近地保留 8 m 的下限。
    const maxRadius = shape.kind === 'sphere' ? R : R * (R / shape.b);
    const parentSag = tile.level === 0 ? 0 : 0.5 * maxRadius * eps * eps;
    const edges: { get: (k: number) => number }[] = [
      // p = p1 边（i = N），沿 q 方向
      { get: (k) => k * (N + 1) + N },
      // p = p0 边（i = 0）
      { get: (k) => k * (N + 1) },
      // q = q1 边（j = N），沿 p 方向
      { get: (k) => N * (N + 1) + k },
      // q = q0 边（j = 0）
      { get: (k) => k },
    ];
    let gap = 0;
    // Both procedural frequency bands and DEM weights change with spacing.
    // A tile's own curvature alone cannot bound the 2:1 height difference.
    for (let e = 0; e < 4; e++) {
      const edge = edges[e]!;
      let previousParent = 0;
      for (let k = 0; k <= N; k++) {
        const index = edge.get(k);
        const h = heights[index]!;
        const dir = dirs[index]!;
        if (tile.level > 0 && k % 2 === 0) {
          const parent = source.sampleHeight(dir, cellArc * 2);
          gap = Math.max(gap, h - parent);
          if (k > 0) gap = Math.max(gap, heights[edge.get(k - 1)]! - (parent + previousParent) / 2);
          previousParent = parent;
        }
        gap = Math.max(gap, h - source.sampleHeight(dir, cellArc / 2));
        if (k === N) continue;
        const p = gridParam(bounds.p0, bounds.p1, e < 2 ? (e === 0 ? N : 0) : k + 0.5, N);
        const q = gridParam(bounds.q0, bounds.q1, e >= 2 ? (e === 2 ? N : 0) : k + 0.5, N);
        const mid = source.sampleHeight(faceParamToDir(tile.face, p, q), cellArc / 2);
        gap = Math.max(gap, (h + heights[edge.get(k + 1)]!) / 2 - mid);
      }
    }
    const skirtDepth = Math.max(Math.max(geometricError * 2, gap * 1.05) + parentSag, 8);
    // A vertical wall alone cannot cover the FP32 gap left by different
    // tile-local origins. Flare only the lower edge, away from this tile.
    // Oblate normals also diverge from the geocentric plane of a coarse chord.
    const overlap = arc * 3e-7 + parentSag * 2 * (maxRadius / R - 1);
    for (let e = 0; e < 4; e++) {
      const base = gridVerts + e * (N + 1);
      const edge = edges[e]!;
      for (let k = 0; k <= N; k++) {
        const src = edge.get(k);
        const dst = base + k;
        const dir = dirs[src]!;
        const out = normalize(sub(scale(dir, dot(dir, centerDir)), centerDir));
        positions[dst * 3] = positions[src * 3]! - dir[0] * skirtDepth + out[0] * overlap;
        positions[dst * 3 + 1] = positions[src * 3 + 1]! - dir[1] * skirtDepth + out[1] * overlap;
        positions[dst * 3 + 2] = positions[src * 3 + 2]! - dir[2] * skirtDepth + out[2] * overlap;
        normals[dst * 3] = normals[src * 3]!;
        normals[dst * 3 + 1] = normals[src * 3 + 1]!;
        normals[dst * 3 + 2] = normals[src * 3 + 2]!;
        elevations[dst] = elevations[src]!;
        slopes[dst] = slopes[src]!;
        temperatures[dst] = temperatures[src]!;
        moistures[dst] = moistures[src]!;
        details[dst] = details[src]!;
      }
      // 每个四边形发两种绕序
      for (let k = 0; k < N; k++) {
        const a = edge.get(k);
        const b = edge.get(k + 1);
        const c = base + k;
        const d = base + k + 1;
        indices[t++] = a;
        indices[t++] = b;
        indices[t++] = d;
        indices[t++] = a;
        indices[t++] = d;
        indices[t++] = c;
        indices[t++] = a;
        indices[t++] = d;
        indices[t++] = b;
        indices[t++] = a;
        indices[t++] = c;
        indices[t++] = d;
      }
    }
  }

  // ── 水面子网格（M2）──────────────────────────────────────────────
  // 海面和地形共用同一张大地法线网格与高程基准。
  const water = buildWaterMesh(dirs, heights, N, shape, seaLevel, center);

  const byteLength =
    positions.byteLength +
    normals.byteLength +
    elevations.byteLength +
    slopes.byteLength +
    temperatures.byteLength +
    moistures.byteLength +
    details.byteLength +
    indices.byteLength +
    (water === null
      ? 0
      : water.positions.byteLength + water.depths.byteLength + water.indices.byteLength);

  return {
    key: tileKey(tile),
    gridIndexCount: gridTris * 3,
    positions,
    normals,
    elevations,
    slopes,
    temperatures,
    moistures,
    details,
    indices,
    center,
    minHeight,
    maxHeight,
    geometricError,
    water,
    byteLength,
    vertexCount,
    triangleCount,
  };
};

/**
 * 构建瓦片的水面子网格。
 * 只为「存在水下顶点」的瓦片生成；水下判定按顶点高程与海平面比较，
 * 三角形在四个角至少有一个在水下时才建立。
 */
const buildWaterMesh = (
  dirs: readonly Vec3[],
  heights: Float64Array,
  N: number,
  shape: BodyShape,
  seaLevel: number,
  center: Vec3,
): WaterMeshData | null => {
  const gridVerts = (N + 1) * (N + 1);
  let anyWater = false;
  for (let i = 0; i < gridVerts; i++) {
    if (heights[i]! < seaLevel) {
      anyWater = true;
      break;
    }
  }
  if (!anyWater) return null;

  const positions = new Float32Array(gridVerts * 3);
  const depths = new Float32Array(gridVerts);
  for (let i = 0; i < gridVerts; i++) {
    const point = surfacePoint(shape, dirs[i]!, seaLevel);
    positions[i * 3] = point[0] - center[0];
    positions[i * 3 + 1] = point[1] - center[1];
    positions[i * 3 + 2] = point[2] - center[2];
    depths[i] = seaLevel - heights[i]!;
  }

  const idx: number[] = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i;
      const b = a + 1;
      const c = a + (N + 1);
      const d = c + 1;
      const wet =
        depths[a]! > 0 || depths[b]! > 0 || depths[c]! > 0 || depths[d]! > 0;
      if (!wet) continue;
      // 与地形网格同一对角线（a–d），保证岸线插值一致
      idx.push(a, b, d, a, d, c);
    }
  }
  if (idx.length === 0) return null;
  return {
    positions,
    depths,
    indices: new Uint16Array(idx),
  };
};

/** 瓦片在球面上的近似弧长（米）。 */
export const tileArcLength = (tile: TileId, R: number): number =>
  ((Math.PI / 2) * R) / (1 << tile.level);

/**
 * 曲面法线：对高程函数做切平面中心差分。
 * 只依赖方向与步长，因此同层级跨瓦片连续。
 *
 * 径向位移曲面 P = (R + h(d))·d 的法线 ∝ d − ∇ₛh，
 * 其中 ∇ₛh 是沿球面弧长的坡度（无量纲）。
 */
const surfaceNormal = (
  source: TerrainSource,
  dir: Vec3,
  height: number,
  eps: number,
  R: number,
  cellArc: number,
): Vec3 => {
  const shape = source.shape;
  const oblate = shape.kind === 'oblate' && shape.a !== shape.b;
  const useY = oblate ? Math.abs(dir[1]) < 1 : Math.abs(dir[1]) < 0.9;
  const t1 = normalize(cross(dir, useY ? [0, 1, 0] : [1, 0, 0]));
  const t2 = cross(dir, t1);
  const sample = (t: Vec3, s: number): number => {
    const d = normalize([dir[0] + t[0] * s, dir[1] + t[1] * s, dir[2] + t[2] * s]);
    return source.sampleHeight(d, cellArc);
  };
  let arcEast = 2 * eps * R, arcNorth = arcEast;
  if (oblate) {
    // 同一法线转角在卯酉圈与子午圈上对应两种不同的弧长。
    const q = (shape.b / shape.a) ** 2;
    const w = 1 - (1 - q) * dir[1] * dir[1];
    const N = shape.a / Math.sqrt(w);
    const angle = 2 * Math.atan(eps);
    arcEast = angle * (N + height);
    arcNorth = angle * (N * q / w + height);
  }
  const dh1 = (sample(t1, eps) - sample(t1, -eps)) / arcEast;
  const dh2 = (sample(t2, eps) - sample(t2, -eps)) / arcNorth;
  return normalize([
    dir[0] - dh1 * t1[0] - dh2 * t2[0],
    dir[1] - dh1 * t1[1] - dh2 * t2[1],
    dir[2] - dh1 * t1[2] - dh2 * t2[2],
  ]);
};

/** 瓦片包围球，用于视锥/地平线裁剪。 */
export interface TileBounds {
  readonly center: Vec3;
  readonly radius: number;
}

/**
 * 参考球面上的瓦片包围球（不含高程）。
 *
 * 仅用于「地形大致在哪」这类粗略判断；**不可**用于视锥裁剪，
 * 见 tileBoundsOnSurface 的说明。
 */
export const tileBounds = (tile: TileId, R: number): TileBounds => {
  const b = tileParamBounds(tile);
  const pc = (b.p0 + b.p1) / 2;
  const qc = (b.q0 + b.q1) / 2;
  const c = faceParamToDir(tile.face, pc, qc);
  const center: Vec3 = [c[0] * R, c[1] * R, c[2] * R];
  let radius = 0;
  for (const [p, q] of [
    [b.p0, b.q0],
    [b.p1, b.q0],
    [b.p0, b.q1],
    [b.p1, b.q1],
  ] as const) {
    const d = faceParamToDir(tile.face, p, q);
    const v = sub([d[0] * R, d[1] * R, d[2] * R], center);
    radius = Math.max(radius, Math.sqrt(dot(v, v)));
  }
  return { center, radius };
};

/**
 * 瓦片在**真实地表**上的包围球（M2.0 修复，视锥裁剪必须用这个）。
 *
 * 为什么要单独一个函数（M2.0 的 V-02/V-03/V-04/V-05 共同根因）：
 *   tileBounds 把球心放在参考球面 dir·R 上，而瓦片的真实几何在
 *   dir·(R + h) 上，h 是该处地形高程。M1 的高地锚点 h ≈ 2330 m，
 *   于是包围球心比真实几何低了 2.3 km。
 *   相机的视锥近裁剪面只有 0.1 m，正前方的瓦片因为球心落在近平面之内
 *   （forward depth ≈ 0 甚至为负）而被判为「在视锥外」→ 整片近处地表被裁掉。
 *   露出的缺口直接看到大气壳的内表面：
 *     - 掠射角 → 长光程 → 蓝光被完全消光 → 红黄发光带（V-04）；
 *     - 更下方 → 太阳被行星挡住 → 纯黑（V-03 的「地表纯黑」与 V-05 的网格状空洞）。
 *   30 km 高空镜头（V03）受害面积最大，整幅画面因此被大气壳覆盖成白色。
 *
 * 现在球心取「瓦片中心的真实地表点」，半径取 5×5 采样网格中
 * 真实地表点到球心的最大距离，再加一个高程起伏余量。
 */
/**
 * 烘焙细节（ADR-012 第 2 条）：先在 CPU 用 double 精度把微观起伏算成顶点属性。
 *
 * 为什么不用片元噪声：行星级绝对坐标的 FP32 间距约 0.5 m，与米级波长同量级，
 * 在近均匀表面会显现为与坐标格点对齐的块斑（M3-B 实测）。顶点属性由 JS 的
 * double 精度算出，shader 只做插值，因此没有这个问题；且相邻瓦片共享边顶点时
 * 输入方向逐位相同 → 天然连续。
 *
 * 三点值噪声，波长约 6 m / 2.4 m / 1 m，输出归一到 -1..1。
 */
const valueNoise3 = (x: number, y: number, z: number): number => {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const fade = (t: number): number => t * t * (3 - 2 * t);
  const h = (ix: number, iy: number, iz: number): number => {
    let n = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1) ^ Math.imul(iz, 0x9e3779b1);
    n = (n ^ (n >>> 15)) | 0;
    n = Math.imul(n, 0x85ebca6b) | 0;
    n = (n ^ (n >>> 13)) | 0;
    return ((n >>> 0) / 4294967296) * 2 - 1;
  };
  const u = fade(xf);
  const v = fade(yf);
  const w = fade(zf);
  const c00 = h(xi, yi, zi) * (1 - u) + h(xi + 1, yi, zi) * u;
  const c10 = h(xi, yi + 1, zi) * (1 - u) + h(xi + 1, yi + 1, zi) * u;
  const c01 = h(xi, yi, zi + 1) * (1 - u) + h(xi + 1, yi, zi + 1) * u;
  const c11 = h(xi, yi + 1, zi + 1) * (1 - u) + h(xi + 1, yi + 1, zi + 1) * u;
  const c0 = c00 * (1 - v) + c10 * v;
  const c1 = c01 * (1 - v) + c11 * v;
  return c0 * (1 - w) + c1 * w;
};

export const bakedDetail = (dir: Vec3, radius = 6_371_000, cellArc = 0): number => {
  // 用方向 × 实际行星半径换算到「米」，并在 double 里按采样间距做 Nyquist 频带权重，消除 L16–L18 闪烁。
  const s = 1 / 6; // 约 6 m 的基频
  const wA = cellArc > 0 ? smoothstep(2, 4, 6 / cellArc) : 1;
  const wB = cellArc > 0 ? smoothstep(2, 4, 2.4 / cellArc) : 1;
  const wC = cellArc > 0 ? smoothstep(2, 4, 1.0 / cellArc) : 1;
  const a = wA > 0 ? wA * valueNoise3(dir[0] * radius * s, dir[1] * radius * s, dir[2] * radius * s) : 0;
  const b = wB > 0 ? wB * valueNoise3(dir[0] * radius * s * 2.5, dir[1] * radius * s * 2.5, dir[2] * radius * s * 2.5) : 0;
  const c = wC > 0 ? wC * valueNoise3(dir[0] * radius * s * 6, dir[1] * radius * s * 6, dir[2] * radius * s * 6) : 0;
  return a * 0.55 + b * 0.3 + c * 0.15;
};

export const tileBoundsOnSurface = (
  tile: TileId,
  R: number,
  source: TerrainSource,
): TileBounds => {
  const b = tileParamBounds(tile);
  const pc = (b.p0 + b.p1) / 2;
  const qc = (b.q0 + b.q1) / 2;
  const c = faceParamToDir(tile.face, pc, qc);
  const hCenter = source.sampleHeight(c);
  const center = surfacePoint(source.shape, c, hCenter);

  let radius = 0;
  let hMin = hCenter;
  let hMax = hCenter;
  // 5×5 采样：四角 + 四边中点 + 中心，覆盖瓦片内的起伏极值。
  for (let j = 0; j < 5; j++) {
    const q = b.q0 + ((b.q1 - b.q0) * j) / 4;
    for (let i = 0; i < 5; i++) {
      const p = b.p0 + ((b.p1 - b.p0) * i) / 4;
      const d = faceParamToDir(tile.face, p, q);
      const h = source.sampleHeight(d);
      if (h < hMin) hMin = h;
      if (h > hMax) hMax = h;
      const [px, py, pz] = surfacePoint(source.shape, d, h);
      const dx = px - center[0];
      const dy = py - center[1];
      const dz = pz - center[2];
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist > radius) radius = dist;
    }
  }
  // 采样点之间的内部极值余量：瓦片内高程起伏的最大可能幅度。
  // 高于海床的水面与地面共用同一可见性选择。
  radius += (hMax - hMin) * 0.5 + Math.max(0, source.seaLevel - hMin);
  return { center, radius };
};

/**
 * 相机到瓦片曲面的最近距离估计（米）。
 *
 * 不用「到包围球」的距离：层级 0 的瓦片包围球半径约 1.4 R，
 * 相机在 30 km 高度时已经落在球内，距离会退化成 0，导致屏幕误差爆表。
 * 这里在瓦片参数空间取 n×n 采样点，取到参考球面的最小距离，
 * 再减去一个与采样间距同量级的余量。
 */
/**
 * 每瓦片的地表采样点缓存（M3-A / BUG-021）。
 * 键为 face:level:ix:iy:n，值为 n×n 个地表点坐标（x,y,z 连续存放）。
 */
export type SurfaceSampleCache = Map<string, Float64Array>;

const sampleKey = (tile: TileId, n: number): string =>
  tile.face + ':' + tile.level + ':' + tile.ix + ':' + tile.iy + ':' + n;

/** 构造（或复用）某瓦片的 n×n 地表采样点。 */
const tileSurfaceSamples = (
  tile: TileId,
  R: number,
  source: TerrainSource | undefined,
  n: number,
  cache: SurfaceSampleCache,
): Float64Array => {
  const key = sampleKey(tile, n);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const b = tileParamBounds(tile);
  const out = new Float64Array(n * n * 3);
  let k = 0;
  for (let j = 0; j < n; j++) {
    const q = gridParam(b.q0, b.q1, j, n - 1);
    for (let i = 0; i < n; i++) {
      const p = gridParam(b.p0, b.p1, i, n - 1);
      const d = faceParamToDir(tile.face, p, q);
      const point = terrainPoint(d, R, source);
      out[k++] = point[0];
      out[k++] = point[1];
      out[k++] = point[2];
    }
  }
  cache.set(key, out);
  return out;
};

const terrainPoint = (d: Vec3, R: number, source?: TerrainSource): Vec3 =>
  source ? surfacePoint(source.shape, d, source.sampleHeight(d))
    : [d[0] * R, d[1] * R, d[2] * R];

export const tileNearestDistance = (
  tile: TileId,
  camPos: Vec3,
  R: number,
  source?: TerrainSource,
  n = 7,
  cache?: SurfaceSampleCache,
  camDir = source?.shape.kind === 'oblate'
    ? surfaceCoordinates(source.shape, camPos).dir : normalize(camPos),
): number => {
  const b = tileParamBounds(tile);
  const surfaceDistance = (p: number, q: number): number => {
    const d = faceParamToDir(tile.face, p, q);
    if (!source) return distance(camPos, scale(d, R));
    // The same tile carries the bed and the sea. Travelling at the surface
    // needs a near-field mesh even when the seabed is hundreds of metres away.
    const h = source.sampleHeight(d);
    const bed = distance(camPos, surfacePoint(source.shape, d, h));
    if (h >= source.seaLevel) return bed;
    return Math.min(bed, distance(camPos, surfacePoint(source.shape, d, source.seaLevel)));
  };

  let best = Infinity;
  // 关键（M1.4）：把相机方向投影到本瓦片所在面的参数空间。
  // 若落在瓦片内，最近点就是相机正下方的地表；7×7 网格采样在近地时会
  // 报出约一个采样间距的距离（~100 m），使屏幕误差被低估 50 倍、
  // LOD 停在 L13，玩家脚下出现大块低模。
  const basis = FACE_BASES[tile.face]!;
  const dn = dot(camDir, basis.n);
  if (dn > 0) {
    const p = unwarp(dot(camDir, basis.u) / dn);
    const q = unwarp(dot(camDir, basis.v) / dn);
    if (p >= b.p0 && p <= b.p1 && q >= b.q0 && q <= b.q1) {
      return surfaceDistance(p, q);
    }
    best = surfaceDistance(
      Math.min(b.p1, Math.max(b.p0, p)),
      Math.min(b.q1, Math.max(b.q0, q)),
    );
  }

  if (cache === undefined) {
    for (let j = 0; j < n; j++) {
      const q = gridParam(b.q0, b.q1, j, n - 1);
      for (let i = 0; i < n; i++) {
        const p = gridParam(b.p0, b.p1, i, n - 1);
        best = Math.min(best, surfaceDistance(p, q));
      }
    }
  } else {
    // 走缓存：采样点只随瓦片变化，与相机无关。
    // 原先每帧对每个访问节点都重算 n×n 次 sampleHeight（默认 7×7=49 次），
    // 地表视角下 466 个节点 ≈ 2.3 万次多倍频噪声求值/帧，实测把 p50 从 11.7 ms 推到 47.1 ms。
    const pts = tileSurfaceSamples(tile, R, source, n, cache);
    for (let k = 0; k < pts.length; k += 3) {
      const dx = camPos[0] - pts[k]!;
      const dy = camPos[1] - pts[k + 1]!;
      const dz = camPos[2] - pts[k + 2]!;
      const d2 = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d2 < best) best = d2;
    }
  }
  // 采样间距的一半作为余量，避免高估距离
  const spacing = tileArcLength(tile, R) / (n - 1);
  return Math.max(0, best - spacing * 0.5);
};
