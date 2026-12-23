/**
 * ECO-01B 试点生态规则（纯函数，可在 Node 单测中运行）。
 *
 * - 区域：0001 温带林缘，半径 64 m（约 128 m 直径），以 FOREST 取景点为中心。
 * - Wave 1：解除 14 m 母树晶格封顶——7 m 格 + 确定性最小间距生成主林冠；
 *   林核带中尺度林窗（glade），林缘等值线由密度场中的树舌扰动去直线化；
 *   花/草严格分池，2×2 斑块 + 中尺度色块；新增 fir-1 / sapling / nurse-log /
 *   leaf-fall / amanita 的确定性群落位置；地被按花团/树根/岩石/路肩聚簇。
 * - 使用独立 hash salt，不推进 scatter.ts / woodland.ts 的随机流。
 * - LOD 由投影高度驱动，并带 20% 滞回；不只看世界距离。
 */
import { type Vec3, add, dot, normalize, scale, sub } from '../../core/vec3.ts';
import { FACE_BASES, faceParamToDir, unwarp } from '../../planet/cubesphere.ts';
import { type BodyShape, equatorialRadius, surfacePoint } from '../../planet/shape.ts';
import { edgeCells, hash2, scatterId } from '../scatterGrid.ts';
import {
  type PilotDensityField,
  pilotCoverClump,
  pilotFlowerClump,
  pilotGlade,
  pilotPathCenter,
} from './pilotDensity.ts';
import { pilotLocal, tangentBasis } from './pilotFrame.ts';
import manifestRaw from './pilot.manifest.json?raw';

/** 切平面基只有一份实现（pilotFrame.ts）；旧导出保留，避免外部调用点各自漂移。 */
export { tangentBasis };

export type PilotRole = 'tree' | 'flower' | 'graminoid' | 'undergrowth' | 'rock';

export interface PilotSpeciesRules {
  readonly role: PilotRole;
  readonly community: string;
  readonly lods: readonly number[];
  readonly height: number;
  readonly scale: readonly [number, number];
  readonly temp: readonly [number, number];
  readonly moisture: readonly [number, number];
  readonly elevation: readonly [number, number];
  readonly slopeMax: number;
  readonly woodland: readonly [number, number];
  readonly weight: number;
  readonly collision?: { readonly radius: number; readonly height: number };
  /** 投影高度阈值（像素）：[L0, L1]；数组长度即最大 LOD+1。 */
  readonly lodPx: readonly number[];
}

export interface PilotManifest {
  readonly version: number;
  readonly region: {
    readonly bodyId: string;
    readonly center: readonly [number, number, number];
    readonly heading: readonly [number, number, number];
    /** 新试点 GLB 生成半径（Wave 2：82 m；fade 在 fadeStart→fadeEnd 归零）。 */
    readonly radius: number;
    readonly entryOffset: number;
    /** 密度纹理覆盖半径（Wave 2：86 m，仍 128×128）。 */
    readonly densityRadius?: number;
    /** 旧散布抑制权重：r<=core 完全抑制，core→suppressOuter 概率渐入。 */
    readonly coreSuppressRadius?: number;
    readonly suppressOuterRadius?: number;
    /** 新试点植被渐隐区间：fade 从 1→0。 */
    readonly fadeStart?: number;
    readonly fadeEnd?: number;
  };
  readonly species: Readonly<Record<string, PilotSpeciesRules>>;
}

export const PILOT_MANIFEST = JSON.parse(manifestRaw) as PilotManifest;

export interface PilotPlacement {
  readonly id: number;
  readonly cellId: number;
  readonly species: string;
  readonly role: PilotRole;
  readonly dir: Vec3;
  readonly position: Vec3;
  readonly scale: number;
  readonly yaw: number;
  readonly slope: number;
  readonly height: number;
  readonly collision?: { readonly radius: number; readonly height: number };
}

export interface PilotCover {
  readonly dir: Vec3;
  readonly scale: number;
  readonly yaw: number;
  /** 每丛的确定性冷暖/明暗微扰（0..1），供运行时 setColorAt 使用。 */
  readonly tone: number;
}

export interface PilotContext {
  readonly shape: BodyShape;
  readonly seaLevel: number;
  readonly radius: number;
  readonly heightAt: (dir: Vec3) => number;
  readonly climateAt: (dir: Vec3, height: number) => { readonly temperature: number; readonly moisture: number };
  readonly woodlandAt: (dir: Vec3) => number;
  /** 区域内的最大植株数，保护运行时预算；默认 4200（Wave 2 外环扩展后）。 */
  readonly maxPlacements?: number;
  /** low/medium/high 密度档位（0.55 / 1 / 1.5）。 */
  readonly densityScale?: number;
  /**
   * 与地表着色共用的密度场（同一实例，不是重新生成的一份）。
   * 由试点拥有生命周期：试点销毁时 dispose。
   */
  readonly density: PilotDensityField;
}

export interface PilotGeneration {
  readonly placements: readonly PilotPlacement[];
  readonly cells: ReadonlySet<number>;
  readonly center: Vec3;
  readonly cosLimit: number;
  readonly counts: Readonly<Record<string, number>>;
  /** 低成本近景地被（一个 InstancedMesh，非 GLB）。 */
  readonly cover: readonly PilotCover[];
}

/** 主林冠最小间距（米），落在任务建议的 5.5–7.0 m 内。 */
export const PILOT_MIN_TREE_SPACING = 5.6;
/** 7 m 候选格内的树位抖动幅度（占格宽的比例；±0.09 格 ≈ ±0.6 m）。 */
export const PILOT_TREE_JITTER_CELLS = 0.18;
/** 每个低成本地被丛几何的叶片数与每叶段数（与 pilotRuntime.ensureCover 一致）。 */
export const PILOT_COVER_BLADES = 9;
export const PILOT_COVER_SEGMENTS = 3;
export const PILOT_COVER_TRIANGLES_PER_TUFT = PILOT_COVER_BLADES * PILOT_COVER_SEGMENTS * 2;

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const smoothstep = (lo: number, hi: number, x: number): number => {
  const t = clamp01((x - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};
const inRange = (value: number, range: readonly [number, number]): boolean =>
  value >= range[0] && value <= range[1];

/** 新试点植被随半径的确定性渐隐：r<=fadeStart 为 1，r>=fadeEnd 为 0（线性）。 */
export const pilotFadeForRadius = (meters: number,
  start = PILOT_MANIFEST.region.fadeStart ?? 54,
  end = PILOT_MANIFEST.region.fadeEnd ?? 82): number => {
  if (end <= start) return meters <= start ? 1 : 0;
  return clamp01((end - meters) / (end - start));
};

/**
 * 旧散布抑制权重（0..1）：1 = 完全抑制（旧对象不显示），0 = 完全不抑制。
 * Wave 2：r<=52 m 权重 1；52→86 m 用 smoothstep(86,52,r) 从 1 平滑降到 0；
 * 因此旧散布可见比例在 52→86 m 从 0% 单调渐入到 100%。
 */
export const pilotSuppressWeightForRadius = (meters: number,
  core = PILOT_MANIFEST.region.coreSuppressRadius ?? 52,
  outer = PILOT_MANIFEST.region.suppressOuterRadius ?? 86): number => {
  if (meters <= core) return 1;
  if (meters >= outer) return 0;
  return smoothstep(outer, core, meters);
};

export const minRadiusOf = (shape: BodyShape): number =>
  shape.kind === 'sphere' ? shape.radius : (shape.b * shape.b) / shape.a;

/** 以每米位移近似方向偏移；在 64 m 局部区域误差可忽略。 */
const offsetDir = (dir: Vec3, tangent: Vec3, meters: number, minRadius: number): Vec3 =>
  normalize(add(dir, scale(tangent, meters / minRadius)));

/** 局部坡度（dh/dx 的模），采样间距 2 m。 */
export function localSlope(dir: Vec3, ctx: PilotContext, hint: Vec3): number {
  const { t1, t2 } = tangentBasis(dir, hint);
  const R = minRadiusOf(ctx.shape);
  const h = (d: Vec3): number => ctx.heightAt(d);
  const hx = h(offsetDir(dir, t1, 2, R)) - h(offsetDir(dir, t1, -2, R));
  const hz = h(offsetDir(dir, t2, 2, R)) - h(offsetDir(dir, t2, -2, R));
  return Math.hypot(hx / 4, hz / 4);
}

export const projectedPixels = (heightMeters: number, distance: number, focalPixels: number): number =>
  distance <= 0 ? Infinity : (heightMeters * focalPixels) / distance;

/** 带 20% 滞回的 LOD 选择；current<0 表示首次选择。 */
export function chooseLod(projected: number, lodPx: readonly number[], current = -1): number {
  // lodPx 的第 i 项是 LOD i 的门槛；没有门槛覆盖的更深层取 length。
  const maxLod = Math.max(0, lodPx.length);
  let raw = maxLod;
  for (let lod = 0; lod < lodPx.length; lod++) {
    if (projected >= lodPx[lod]!) {
      raw = lod;
      break;
    }
  }
  if (current < 0 || current > maxLod) return raw;
  if (raw > current) {
    // 需要变粗：只有跌破当前档阈值的 80% 才切换。
    const threshold = lodPx[current] ?? Infinity;
    return projected >= threshold * 0.8 ? current : raw;
  }
  if (raw < current) {
    // 需要变细：只有超过目标档阈值的 125% 才切换。
    const threshold = lodPx[raw] ?? 0;
    return projected <= threshold * 1.25 ? current : raw;
  }
  return current;
}

const accepted = (rules: PilotSpeciesRules, temperature: number, moisture: number,
  elevation: number, slope: number, woodland: number): boolean =>
  inRange(temperature, rules.temp) && inRange(moisture, rules.moisture) &&
  inRange(elevation, rules.elevation) && slope <= rules.slopeMax &&
  inRange(woodland, rules.woodland);

const chooseSpecies = (species: ReadonlyArray<[string, PilotSpeciesRules]>,
  hash: number, weights: ReadonlyArray<number>): string | null => {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total <= 0) return null;
  let ticket = hash * total;
  for (let i = 0; i < species.length; i++) {
    ticket -= weights[i]!;
    if (ticket <= 0) return species[i]![0];
  }
  return species[species.length - 1]?.[0] ?? null;
};

/**
 * 林缘分层权重：外缘桦树占优、中段混交、林核针叶（冷杉/黑松）与香樟共优。
 * `community` 标签在此真正参与选择；权重随林冠强度连续变化。
 */
const treeCommunityWeight = (rules: PilotSpeciesRules, forest: number, id: string, meters: number): number => {
  let weight = 1;
  if (rules.community === 'edge') weight = 0.30 + 2.05 * (1 - smoothstep(0.42, 0.92, forest));
  else if (rules.community === 'conifer') weight = 0.32 + 1.30 * smoothstep(0.42, 0.86, forest);
  else if (rules.community === 'broadleaf') weight = 0.28 + 1.20 * smoothstep(0.38, 0.82, forest);
  // Wave 2 外环树种权重：52→68 m 逐渐偏向深绿针叶 fir-1 / pine-1，作为新阔叶林
  // 与外围旧程序化针叶林的轮廓/色调桥梁；草甸与林核内部权重不受影响。
  const outer = smoothstep(52, 68, meters);
  if (outer > 0) {
    if (rules.community === 'conifer') weight *= 1 + 2.0 * outer;
    else weight *= Math.max(0.04, 1 - 0.80 * outer);
    if (id === 'fir-1') weight *= 1 + 0.55 * outer;
  }
  return Math.max(0.03, weight);
};

/**
 * 生成整个试点区域的确定性植株。
 * 同 seed/天体/格点下，结果与调用顺序和相机方向无关。
 */
export function generatePilot(ctx: PilotContext): PilotGeneration {
  const manifest = PILOT_MANIFEST;
  const center = normalize(manifest.region.center as Vec3);
  const hint = normalize(manifest.region.heading as Vec3);
  const radius = ctx.radius;
  const a = equatorialRadius(ctx.shape);
  const edge = edgeCells(a);
  const step = 2 / edge;
  const minRadius = minRadiusOf(ctx.shape);
  const cosLimit = Math.cos(Math.min(Math.PI, radius / minRadius));
  const extent = 2 * radius / minRadius + step * 2;
  const maxPlacements = ctx.maxPlacements ?? 4200;

  const entries = Object.entries(manifest.species);
  const treeSpecies = entries.filter(([, rules]) => rules.role === 'tree');
  // 花草严格分池：真花只含 daisy/gold/violet；grass/flax/oat 是独立 graminoid 池。
  const flowerSpecies = entries.filter(([, rules]) => rules.role === 'flower');
  const graminoidSpecies = entries.filter(([, rules]) => rules.role === 'graminoid');
  const shrubSpecies = entries.filter(([, rules]) =>
    rules.role === 'undergrowth' && (rules.community === 'shade' || rules.community === 'shrub'));
  const rockSpecies = entries.filter(([, rules]) =>
    rules.role === 'rock' && rules.community === 'rock');

  const saplingRules = manifest.species['sapling'];
  const nurseLogRules = manifest.species['nurse-log'];
  const leafFallRules = manifest.species['leaf-fall'];
  const amanitaRules = manifest.species['amanita'];
  const fernRules = manifest.species['fern'];

  // 密度场自带试点帧；生成、采样、TSL 着色共用同一组 t1/t2。
  const densityField = ctx.density;
  const frame = densityField.frame;
  const entryDir = normalize(add(center, scale(frame.t1, -manifest.region.entryOffset / minRadius)));
  const local = (dir: Vec3): [number, number] => pilotLocal(frame, dir);
  const densityAt = (u: number, v: number) => densityField.sample(u, v);
  const densityScale = Math.max(0.2, ctx.densityScale ?? 1);
  const cells = new Set<number>();
  const placements: PilotPlacement[] = [];
  const cover: PilotCover[] = [];
  const counts: Record<string, number> = {};
  let nextId = 0;

  interface AcceptedTree {
    readonly u: number; readonly v: number;
    readonly ix: number; readonly iy: number; readonly salt: number;
    readonly cellId: number; readonly dir: Vec3; readonly meters: number;
  }
  const acceptedTrees: AcceptedTree[] = [];
  const flowerCenters: { u: number; v: number }[] = [];
  const cellList: { face: number; ix: number; iy: number; salt: number }[] = [];

  const place = (speciesId: string, rules: PilotSpeciesRules, cellId: number, dir: Vec3,
    height: number, slope: number, scaleValue: number, yaw: number): void => {
    if (placements.length >= maxPlacements) return;
    const surface = surfacePoint(ctx.shape, dir, height);
    const collision = rules.collision === undefined ? undefined : {
      radius: rules.collision.radius * scaleValue,
      height: rules.collision.height * scaleValue,
    };
    placements.push({
      id: nextId++, cellId, species: speciesId, role: rules.role, dir,
      position: surface, scale: scaleValue, yaw, slope, height,
      ...(collision === undefined ? {} : { collision }),
    });
    counts[speciesId] = (counts[speciesId] ?? 0) + 1;
  };

  const sample = (dir: Vec3): {
    height: number; above: number; temperature: number; moisture: number;
    woodland: number; slope: number; fade: number; meters: number;
  } => {
    const height = ctx.heightAt(dir);
    const above = height - ctx.seaLevel;
    const climate = ctx.climateAt(dir, height);
    const woodland = clamp01(ctx.woodlandAt(dir));
    const slope = localSlope(dir, ctx, hint);
    // Wave 2：新试点生成半径 82 m，在 54→82 m 线性渐隐（1→0），
    // 与旧散布 52→86 m 概率渐入带重叠，避免二值边界/空洞/双计。
    // 1-cosθ 是二阶小量，必须用 acos 还原弧长距离。
    const angular = Math.acos(Math.min(1, dot(center, dir)));
    const meters = angular * minRadius;
    const fade = pilotFadeForRadius(meters);
    return { height, above, temperature: climate.temperature, moisture: climate.moisture, woodland, slope, fade, meters };
  };

  const pickSpecies = (species: ReadonlyArray<[string, PilotSpeciesRules]>,
    temperature: number, moisture: number, above: number, slope: number, woodland: number,
    hash: number, weightOf?: (rules: PilotSpeciesRules, id: string) => number): [string, PilotSpeciesRules] | null => {
    const eligible = species.filter(([, rules]) =>
      accepted(rules, temperature, moisture, above, slope, woodland));
    if (eligible.length === 0) return null;
    const weights = eligible.map(([id, rules]) => rules.weight * (weightOf === undefined ? 1 : weightOf(rules, id)));
    const id = chooseSpecies(eligible, hash, weights);
    if (id === null) return null;
    const found = eligible.find(([candidate]) => candidate === id);
    return found ?? null;
  };

  for (let face = 0; face < FACE_BASES.length; face++) {
    const basis = FACE_BASES[face]!;
    const dn = dot(center, basis.n);
    if (dn < 0.5) continue;
    const p = unwarp(dot(center, basis.u) / dn);
    const q = unwarp(dot(center, basis.v) / dn);
    if (Math.abs(p) > 1 + extent || Math.abs(q) > 1 + extent) continue;
    const ix0 = Math.max(0, Math.floor((p + 1 - extent) / step));
    const ix1 = Math.min(edge - 1, Math.floor((p + 1 + extent) / step));
    const iy0 = Math.max(0, Math.floor((q + 1 - extent) / step));
    const iy1 = Math.min(edge - 1, Math.floor((q + 1 + extent) / step));
    const salt = face * 16 + 900;
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const cellDir = faceParamToDir(face, (ix + 0.5) * step - 1, (iy + 0.5) * step - 1);
        if (dot(center, cellDir) < cosLimit) continue;
        const cellId = scatterId(edge, face, ix, iy);
        cells.add(cellId);
        cellList.push({ face, ix, iy, salt });
        const patch = hash2(ix >> 1, iy >> 1, salt + 31);

        // ── A. 主林冠：7 m 格 + 确定性最小间距（解除 14 m 晶格封顶） ──
        {
          const jx = ix + 0.5 + (hash2(ix, iy, salt + 1) - 0.5) * PILOT_TREE_JITTER_CELLS;
          const jy = iy + 0.5 + (hash2(ix, iy, salt + 2) - 0.5) * PILOT_TREE_JITTER_CELLS;
          const dir = faceParamToDir(face, jx * step - 1, jy * step - 1);
          if (dot(center, dir) >= cosLimit) {
            const [u, v] = local(dir);
            const density = densityAt(u, v);
            const s = sample(dir);
            const glade = pilotGlade(u, v);
            // Wave 2：外环使用与整圈一致的线性 fade（54→82 m 1→0）；
            // 外环略降树概率（靠近核心仍保持密林），配合渐入的旧树林形成混交过渡。
            const outerBand = smoothstep(56, 74, s.meters);
            const canopyFade = s.fade;
            const canopyBase = smoothstep(0.2, 0.62, density.forest) *
              (1 - 0.96 * glade) * (1 - density.bare * 0.97) * canopyFade;
            const chance = Math.min(1, canopyBase * 1.2 * (1 - 0.24 * outerBand) * densityScale);
            if (density.bare < 0.55 && hash2(ix, iy, salt + 3) < chance) {
              const picked = pickSpecies(treeSpecies, s.temperature, s.moisture, s.above, s.slope, s.woodland,
                hash2(ix, iy, salt + 4), (rules, id) => treeCommunityWeight(rules, density.forest, id, s.meters));
              if (picked !== null) {
                let farEnough = true;
                const minD2 = PILOT_MIN_TREE_SPACING * PILOT_MIN_TREE_SPACING;
                for (const other of acceptedTrees) {
                  const du = u - other.u, dv = v - other.v;
                  if (du * du + dv * dv < minD2) { farEnough = false; break; }
                }
                if (farEnough) {
                  const [id, rules] = picked;
                  const scaleValue = rules.scale[0] + (rules.scale[1] - rules.scale[0]) * hash2(ix, iy, salt + 5);
                  place(id, rules, cellId, dir, s.height, s.slope, scaleValue, hash2(ix, iy, salt + 6) * Math.PI * 2);
                  acceptedTrees.push({ u, v, ix, iy, salt, cellId, dir, meters: s.meters });
                }
              }
            }
          }
        }

        // ── B. 林隙幼树 sapling：林缘带 + 林窗内（无碰撞） ──
        if (saplingRules !== undefined) {
          const jx = ix + 0.5 + (hash2(ix, iy, salt + 601) - 0.5) * 0.8;
          const jy = iy + 0.5 + (hash2(ix, iy, salt + 602) - 0.5) * 0.8;
          const dir = faceParamToDir(face, jx * step - 1, jy * step - 1);
          if (dot(center, dir) >= cosLimit) {
            const [u, v] = local(dir);
            const density = densityAt(u, v);
            const s = sample(dir);
            const glade = pilotGlade(u, v);
            const edgeBand = smoothstep(0.12, 0.42, density.forest) *
              (1 - smoothstep(0.78, 0.98, density.forest));
            const gap = glade * smoothstep(0.28, 0.60, density.forest) * (1 - density.bare);
            const baseChance = (0.055 + 0.50 * edgeBand + 0.55 * gap) *
              (1 - density.bare * 0.9) * s.fade * (1 - 0.55 * smoothstep(58, 78, s.meters));
            const chance = Math.min(1, baseChance * densityScale);
            if (hash2(ix, iy, salt + 603) < chance) {
              const scaleValue = saplingRules.scale[0] +
                (saplingRules.scale[1] - saplingRules.scale[0]) * hash2(ix, iy, salt + 604);
              place('sapling', saplingRules, cellId, dir, s.height, s.slope, scaleValue,
                hash2(ix, iy, salt + 605) * Math.PI * 2);
            }
          }
        }

        // ── C. 花甸：仅真花（daisy/gold/violet），2×2 斑块同种主色 + 中尺度色块 ──
        {
          const clusterDir = faceParamToDir(face,
            (ix + 0.5 + (hash2(ix, iy, salt + 201) - 0.5) * 0.9) * step - 1,
            (iy + 0.5 + (hash2(ix, iy, salt + 202) - 0.5) * 0.9) * step - 1);
          if (dot(center, clusterDir) >= cosLimit) {
            const s = sample(clusterDir);
            const [u, v] = local(clusterDir);
            const density = densityAt(u, v);
            const clump = pilotFlowerClump(u, v);
            const entryDistance = Math.acos(Math.min(1, dot(entryDir, clusterDir))) * minRadius;
            // 平滑入口权重（不再用会饱和截断的 3.1× entryBoost）；小径两侧 6–25 m
            // 的肩部带额外平滑偏置，让白/紫/黄色面沿夹景路线进入前景。
            const entryBand = smoothstep(38, 6, entryDistance);
            const entryBias = 0.86 + 0.30 * entryBand;
            const pathDist = Math.abs(v - pilotPathCenter(u));
            // Wave 2：入口 4–22 m 小径两侧更明显花带；草甸区（u∈[-38,-4] 且 forest<0.25）
            // 花簇加密为 5–9 株、半径收紧到 0.25–1.5 m、株高 scale 0.85–1.55（manifest）。
            const flowerSideBand = smoothstep(0.85, 1.5, pathDist) * (1 - smoothstep(3.8, 6.2, pathDist));
            const heroBand = smoothstep(4, 7, entryDistance) * (1 - smoothstep(17, 23, entryDistance));
            const shoulderHero = flowerSideBand * heroBand;
            const foregroundMeadow = u >= -38 && u <= -4 && density.forest < 0.25;
            const drive = density.flower * (1 - density.bare * 0.88) * s.fade;
            // 草甸前景提高成簇底阈值（0.32 起），避免只有高噪声点才成簇而让 04a 等
            // 近景机位显得空旷；2×2 patch 仍决定同种主色，边缘保持自然混播。
            const clumpFactor = foregroundMeadow ? (0.32 + 0.95 * clump) : (0.14 + 1.02 * clump);
            const chance = Math.min(1, drive * clumpFactor * (0.82 + 0.36 * patch) *
              1.95 * entryBias * (1 + 1.45 * shoulderHero) * (foregroundMeadow ? 1.45 : 1) * densityScale);
            if (hash2(ix, iy, salt + 200) < chance) {
              const eligible = flowerSpecies.filter(([, rules]) =>
                accepted(rules, s.temperature, s.moisture, s.above, s.slope, s.woodland));
              if (eligible.length > 0) {
                // 入口前景适度抬升紫穗/金盏权重，让白滨菊、紫穗、金盏形成交替色团，
                // 而不是白滨菊单色占绝对多数；颜色仍由 2×2 patch 整团决定。
                const weights = eligible.map(([fid, rules]) =>
                  rules.weight * (foregroundMeadow && fid !== 'daisy' ? 1.35 : 1));
                const dominant = chooseSpecies(eligible, patch, weights);
                const speciesId = hash2(ix, iy, salt + 33) < 0.84
                  ? dominant
                  : chooseSpecies(eligible, hash2(ix, iy, salt + 34), weights);
                const picked = eligible.find(([id]) => id === speciesId) ?? eligible[0]!;
                const [id, rules] = picked;
                const count = (foregroundMeadow ? 5 : 3) + Math.floor(hash2(ix, iy, salt + 203) * 5);
                const clusterBasis = tangentBasis(clusterDir, hint);
                for (let k = 0; k < count; k++) {
                  const angle = hash2(ix, iy, salt + 210 + k) * Math.PI * 2;
                  const radiusMeters = 0.25 + hash2(ix, iy, salt + 220 + k) * (foregroundMeadow ? 1.25 : 1.7);
                  const dir = offsetDir(
                    offsetDir(clusterDir, clusterBasis.t1, Math.cos(angle) * radiusMeters, minRadius),
                    clusterBasis.t2, Math.sin(angle) * radiusMeters, minRadius,
                  );
                  if (dot(center, dir) < cosLimit) continue;
                  const flowerSample = sample(dir);
                  const scaleValue = rules.scale[0] +
                    (rules.scale[1] - rules.scale[0]) * hash2(ix, iy, salt + 230 + k);
                  place(id, rules, cellId, dir, flowerSample.height, flowerSample.slope, scaleValue,
                    hash2(ix, iy, salt + 240 + k) * Math.PI * 2);
                }
                flowerCenters.push({ u, v });
              }
            }
          }
        }

        // ── D. 草类 GLB（graminoid 独立池）：2–4 株成丛，路肩/入口平滑加权高株 oat/flax ──
        {
          const clusterDir = faceParamToDir(face,
            (ix + 0.5 + (hash2(ix, iy, salt + 261) - 0.5) * 0.8) * step - 1,
            (iy + 0.5 + (hash2(ix, iy, salt + 262) - 0.5) * 0.8) * step - 1);
          if (dot(center, clusterDir) >= cosLimit) {
            const [u, v] = local(clusterDir);
            const density = densityAt(u, v);
            const s = sample(clusterDir);
            const clump = pilotCoverClump(u, v);
            const pathDist = Math.abs(v - pilotPathCenter(u));
            const shoulder = smoothstep(0.95, 1.6, pathDist) * (1 - smoothstep(2.6, 3.9, pathDist));
            const entryDistance = Math.acos(Math.min(1, dot(entryDir, clusterDir))) * minRadius;
            const heroBand = smoothstep(4, 7, entryDistance) * (1 - smoothstep(17, 23, entryDistance));
            const shoulderEntry = shoulder * Math.max(smoothstep(34, 6, entryDistance) * 0.55, heroBand);
            const drive = density.grass * (1 - density.bare * 0.85) * s.fade;
            const chance = Math.min(1, (drive * (0.55 + 0.45 * clump) * 0.95 * (1 - 0.25 * smoothstep(58, 78, s.meters)) +
              0.80 * shoulderEntry * s.fade) * densityScale);
            if (hash2(ix, iy, salt + 250) < chance) {
              const picked = pickSpecies(graminoidSpecies, s.temperature, s.moisture, s.above, s.slope, s.woodland,
                hash2(ix, iy, salt + 251), (_rules, id) => {
                  if (id === 'oat') return 1 + 3.4 * shoulderEntry;
                  if (id === 'flax') return 1 + 2.2 * shoulderEntry;
                  return Math.max(0.25, 1 - 0.68 * shoulderEntry);
                });
              if (picked !== null) {
                const [id, rules] = picked;
                const count = 2 + Math.floor(hash2(ix, iy, salt + 252) * 3);
                const grassBasis = tangentBasis(clusterDir, hint);
                for (let k = 0; k < count; k++) {
                  const angle = hash2(ix, iy, salt + 253 + k) * Math.PI * 2;
                  const radiusMeters = 0.2 + hash2(ix, iy, salt + 263 + k) * 1.35;
                  const dir = offsetDir(
                    offsetDir(clusterDir, grassBasis.t1, Math.cos(angle) * radiusMeters, minRadius),
                    grassBasis.t2, Math.sin(angle) * radiusMeters, minRadius,
                  );
                  if (dot(center, dir) < cosLimit) continue;
                  const gs = sample(dir);
                  place(id, rules, cellId, dir, gs.height, gs.slope,
                    rules.scale[0] + (rules.scale[1] - rules.scale[0]) * hash2(ix, iy, salt + 257 + k),
                    hash2(ix, iy, salt + 259 + k) * Math.PI * 2);
                }
              }
            }
          }
        }

        // ── E. 外缘林下：hydrangea + 3 株蕨；入口路肩增加绣球权重 ──
        {
          const dir = faceParamToDir(face, (ix + 0.2 + 0.6 * hash2(ix, iy, salt + 7)) * step - 1,
            (iy + 0.2 + 0.6 * hash2(ix, iy, salt + 8)) * step - 1);
          if (dot(center, dir) >= cosLimit) {
            const s = sample(dir);
            const [u, v] = local(dir);
            const density = densityAt(u, v);
            const edgeBand = smoothstep(0.12, 0.40, density.forest) *
              (1 - smoothstep(0.68, 0.94, density.forest));
            const pathDist = Math.abs(v - pilotPathCenter(u));
            const shoulder = smoothstep(0.95, 1.6, pathDist) * (1 - smoothstep(2.6, 3.9, pathDist));
            const entryDistance = Math.acos(Math.min(1, dot(entryDir, dir))) * minRadius;
            const shoulderEntry = shoulder * smoothstep(34, 6, entryDistance);
            const baseChance = (0.05 + 0.22 * edgeBand + 0.42 * shoulderEntry) *
              (1 - density.bare * 0.9) * s.fade * (1 - 0.45 * smoothstep(58, 78, s.meters));
            const chance = Math.min(1, baseChance * densityScale);
            if (hash2(ix, iy, salt + 9) < chance) {
              const picked = pickSpecies(shrubSpecies, s.temperature, s.moisture, s.above, s.slope, s.woodland,
                hash2(ix, iy, salt + 12), (_rules, id) =>
                  id === 'hydrangea' ? 1 + 1.3 * edgeBand + 2.2 * shoulderEntry : 1);
              if (picked !== null) {
                const [id, rules] = picked;
                const scaleValue = rules.scale[0] + (rules.scale[1] - rules.scale[0]) * hash2(ix, iy, salt + 13);
                place(id, rules, cellId, dir, s.height, s.slope, scaleValue,
                  hash2(ix, iy, salt + 14) * Math.PI * 2);
                if (id === 'hydrangea' && fernRules !== undefined) {
                  const underBasis = tangentBasis(dir, hint);
                  for (let k = 0; k < 3; k++) {
                    const angle = hash2(ix, iy, salt + 320 + k) * Math.PI * 2;
                    const radiusMeters = 0.45 + hash2(ix, iy, salt + 323 + k) * 0.9;
                    const companion = offsetDir(
                      offsetDir(dir, underBasis.t1, Math.cos(angle) * radiusMeters, minRadius),
                      underBasis.t2, Math.sin(angle) * radiusMeters, minRadius,
                    );
                    const cs = sample(companion);
                    place('fern', fernRules, cellId, companion, cs.height, cs.slope,
                      fernRules.scale[0] + (fernRules.scale[1] - fernRules.scale[0]) * hash2(ix, iy, salt + 326 + k),
                      hash2(ix, iy, salt + 329 + k) * Math.PI * 2);
                  }
                }
              }
            }
          }
        }

        // ── F. 岩石：坡地与林缘成组出现，2–3 块一簇 ──
        {
          const dir = faceParamToDir(face, (ix + 0.2 + 0.6 * hash2(ix, iy, salt + 15)) * step - 1,
            (iy + 0.2 + 0.6 * hash2(ix, iy, salt + 16)) * step - 1);
          if (dot(center, dir) >= cosLimit) {
            const s = sample(dir);
            const [u, v] = local(dir);
            const density = densityAt(u, v);
            const chance = Math.min(1, ((0.012 + 0.11 * smoothstep(0.16, 0.55, s.slope) + 0.045 * (1 - density.grass)) +
              0.02 * smoothstep(0.45, 0.8, density.flower)) * (1 - density.bare * 0.7) * s.fade *
              (1 - 0.55 * smoothstep(60, 80, s.meters)) * densityScale);
            if (hash2(ix, iy, salt + 17) < chance) {
              const picked = pickSpecies(rockSpecies, s.temperature, s.moisture, s.above, s.slope, s.woodland,
                hash2(ix, iy, salt + 18));
              if (picked !== null) {
                const [id, rules] = picked;
                const rockBasis = tangentBasis(dir, hint);
                const count = 2 + (hash2(ix, iy, salt + 330) < 0.4 ? 1 : 0);
                for (let k = 0; k < count; k++) {
                  const angle = hash2(ix, iy, salt + 331 + k) * Math.PI * 2;
                  const radiusMeters = 0.5 + hash2(ix, iy, salt + 334 + k) * 1.4;
                  const stoneDir = offsetDir(
                    offsetDir(dir, rockBasis.t1, Math.cos(angle) * radiusMeters, minRadius),
                    rockBasis.t2, Math.sin(angle) * radiusMeters, minRadius,
                  );
                  const ss = sample(stoneDir);
                  place(id, rules, cellId, stoneDir, ss.height, ss.slope,
                    rules.scale[0] + (rules.scale[1] - rules.scale[0]) * hash2(ix, iy, salt + 337 + k),
                    hash2(ix, iy, salt + 340 + k) * Math.PI * 2);
                }
              }
            }
          }
        }

        // ── G. 林核倒木 nurse-log：低概率点状分布，每处伴生蕨 + 红伞白斑菇 ──
        if (nurseLogRules !== undefined) {
          const dir = faceParamToDir(face, (ix + 0.2 + 0.6 * hash2(ix, iy, salt + 701)) * step - 1,
            (iy + 0.2 + 0.6 * hash2(ix, iy, salt + 702)) * step - 1);
          if (dot(center, dir) >= cosLimit) {
            const s = sample(dir);
            const [u, v] = local(dir);
            const density = densityAt(u, v);
            const glade = pilotGlade(u, v);
            const chance = Math.min(1, 0.115 * smoothstep(0.68, 0.9, density.forest) *
              (1 - 0.85 * glade) * (1 - density.bare * 0.92) * s.fade *
              (0.72 + 0.56 * patch) * (1 - smoothstep(54, 68, s.meters)) * densityScale);
            if (density.bare < 0.5 && hash2(ix, iy, salt + 703) < chance) {
              const scaleValue = 0.85 + hash2(ix, iy, salt + 704) * 0.3;
              place('nurse-log', nurseLogRules, cellId, dir, s.height, s.slope, scaleValue,
                hash2(ix, iy, salt + 705) * Math.PI * 2);
              const basis = tangentBasis(dir, hint);
              const fernCount = 2 + (hash2(ix, iy, salt + 710) < 0.55 ? 1 : 0);
              if (fernRules !== undefined) {
                for (let k = 0; k < fernCount; k++) {
                  const angle = hash2(ix, iy, salt + 711 + k) * Math.PI * 2;
                  const radiusMeters = 1.15 + hash2(ix, iy, salt + 713 + k) * 0.95;
                  const companion = offsetDir(
                    offsetDir(dir, basis.t1, Math.cos(angle) * radiusMeters, minRadius),
                    basis.t2, Math.sin(angle) * radiusMeters, minRadius,
                  );
                  if (dot(center, companion) < cosLimit) continue;
                  const cs = sample(companion);
                  place('fern', fernRules, cellId, companion, cs.height, cs.slope,
                    fernRules.scale[0] + (fernRules.scale[1] - fernRules.scale[0]) * hash2(ix, iy, salt + 715 + k),
                    hash2(ix, iy, salt + 717 + k) * Math.PI * 2);
                }
              }
              if (amanitaRules !== undefined) {
                const mushroomCount = 2 + (hash2(ix, iy, salt + 720) < 0.6 ? 1 : 0);
                for (let k = 0; k < mushroomCount; k++) {
                  const angle = hash2(ix, iy, salt + 721 + k) * Math.PI * 2;
                  const radiusMeters = 0.65 + hash2(ix, iy, salt + 723 + k) * 0.95;
                  const companion = offsetDir(
                    offsetDir(dir, basis.t1, Math.cos(angle) * radiusMeters, minRadius),
                    basis.t2, Math.sin(angle) * radiusMeters, minRadius,
                  );
                  if (dot(center, companion) < cosLimit) continue;
                  const cs = sample(companion);
                  place('amanita', amanitaRules, cellId, companion, cs.height, cs.slope,
                    amanitaRules.scale[0] + (amanitaRules.scale[1] - amanitaRules.scale[0]) * hash2(ix, iy, salt + 725 + k),
                    hash2(ix, iy, salt + 727 + k) * Math.PI * 2);
                }
              }
            }
          }
        }
      }
    }
  }

  // ── H. 树根周围槭叶落毯 leaf-fall：围绕已接受的林核/中段树，确定性偏移 ──
  if (leafFallRules !== undefined) {
    for (const tree of acceptedTrees) {
      const forestStrength = densityAt(tree.u, tree.v).forest;
      if (forestStrength < 0.35 || tree.meters > 66) continue;
      if (hash2(tree.ix, tree.iy, tree.salt + 801) >= 0.37) continue;
      const angle = hash2(tree.ix, tree.iy, tree.salt + 802) * Math.PI * 2;
      // Wave 2 瑕疵 A：落毯偏移 1.2–2.6 m，不套在树干中心；scale 1.15–1.85（manifest）。
      const radiusMeters = 1.2 + hash2(tree.ix, tree.iy, tree.salt + 803) * 1.4;
      const basis = tangentBasis(tree.dir, hint);
      const matDir = offsetDir(
        offsetDir(tree.dir, basis.t1, Math.cos(angle) * radiusMeters, minRadius),
        basis.t2, Math.sin(angle) * radiusMeters, minRadius,
      );
      if (dot(center, matDir) < cosLimit) continue;
      // 落毯中心与最近树干保持 ≥1.2 m，避免与相邻树干相交/穿干。
      const [mu, mv] = local(matDir);
      let nearestTree = Infinity;
      for (const other of acceptedTrees) {
        const du = mu - other.u, dv = mv - other.v;
        const d = Math.hypot(du, dv);
        if (d < nearestTree) nearestTree = d;
      }
      if (nearestTree < 1.2) continue;
      const ms = sample(matDir);
      const scaleValue = leafFallRules.scale[0] +
        (leafFallRules.scale[1] - leafFallRules.scale[0]) * hash2(tree.ix, tree.iy, tree.salt + 804);
      place('leaf-fall', leafFallRules, tree.cellId, matDir, ms.height, ms.slope, scaleValue,
        hash2(tree.ix, tree.iy, tree.salt + 805) * Math.PI * 2);
    }
  }

  // ── I. 有机地被 cover：第二遍按花团/路肩/树根岩石聚簇，仍为单个 InstancedMesh ──
  const rootPoints: { u: number; v: number }[] = [];
  for (const p of placements) {
    if (p.role === 'tree' || p.role === 'rock') {
      const [u, v] = local(p.dir);
      rootPoints.push({ u, v });
    }
  }
  for (const cell of cellList) {
    const { face, ix, iy, salt } = cell;
    for (let sy = 0; sy < 5; sy++) {
      for (let sx = 0; sx < 5; sx++) {
        const sub = sy * 5 + sx;
        const fx = ix + 0.1 + 0.2 * sx + (hash2(ix, iy, salt + 360 + sub) - 0.5) * 0.16;
        const fy = iy + 0.1 + 0.2 * sy + (hash2(ix, iy, salt + 385 + sub) - 0.5) * 0.16;
        const dir = faceParamToDir(face, fx * step - 1, fy * step - 1);
        if (dot(center, dir) < cosLimit) continue;
        const [u, v] = local(dir);
        const density = densityAt(u, v);
        const angular = Math.acos(Math.min(1, dot(center, dir)));
        const meters = angular * minRadius;
        const fade = pilotFadeForRadius(meters);
        const clump = pilotCoverClump(u, v);
        const pathDist = Math.abs(v - pilotPathCenter(u));
        const shoulder = smoothstep(0.85, 1.5, pathDist) * (1 - smoothstep(3.2, 5.2, pathDist));
        // Wave 2 瑕疵 B：进一步向花团（约 3.2 m 内）与路肩收拢，减少大片光秃绿底。
        let flowerProx = 0;
        for (const fc of flowerCenters) {
          const du = u - fc.u, dv = v - fc.v;
          const d = Math.hypot(du, dv);
          if (d < 3.2) { const w = 1 - smoothstep(0.35, 3.2, d); if (w > flowerProx) flowerProx = w; }
        }
        // 树根、岩石与倒木脚下（约 2.0 m 内）聚簇。
        let rootProx = 0;
        for (const rp of rootPoints) {
          const du = u - rp.u, dv = v - rp.v;
          const d = Math.hypot(du, dv);
          if (d < 2.1) { const w = 1 - smoothstep(0.35, 2.1, d); if (w > rootProx) rootProx = w; }
        }
        const base = density.grass * (1 - density.bare * 0.75) * fade;
        let raw = base * (0.04 + 1.38 * clump * clump) + 0.92 * shoulder * fade +
          1.00 * flowerProx * fade + 0.68 * rootProx * fade;
        raw *= 1.45 * (0.78 + 0.22 * smoothstep(0.15, 0.55, density.forest)) *
          (1 - 0.74 * smoothstep(58, 78, meters));
        const chance = Math.min(0.92, raw * densityScale);
        if (hash2(ix, iy, salt + 420 + sub) < chance) {
          cover.push({
            dir,
            scale: 0.82 + hash2(ix, iy, salt + 450 + sub) * 0.55,
            yaw: hash2(ix, iy, salt + 480 + sub) * Math.PI * 2,
            tone: hash2(ix, iy, salt + 510 + sub),
          });
        }
      }
    }
  }

  return { placements, cells, center, cosLimit, counts, cover };
}

/** 区域掩码：仅用于替换旧程序化散布，半径固定，不随相机变化。 */
export const containsDir = (center: Vec3, cosLimit: number, dir: Vec3): boolean =>
  dot(center, dir) >= cosLimit;

export interface PilotEntryPose {
  readonly position: Vec3;
  readonly forward: Vec3;
  readonly up: Vec3;
}

/** 玩家入口：区域外侧 26 m 的花坡上，朝林缘看。 */
export function pilotEntryPose(ctx: PilotContext, eyeHeight = 1.7): PilotEntryPose {
  const manifest = PILOT_MANIFEST;
  const center = normalize(manifest.region.center as Vec3);
  // 入口朝向必须与密度场同帧，否则玩家进场的走廊会与地表的裸土错开。
  const t1 = ctx.density.frame.t1;
  const minRadius = minRadiusOf(ctx.shape);
  const dir = offsetDir(center, t1, -manifest.region.entryOffset, minRadius);
  const height = ctx.heightAt(dir);
  const position = surfacePoint(ctx.shape, dir, height + eyeHeight);
  const forward = normalize(sub(center, scale(dir, dot(center, dir))));
  return { position, forward, up: dir };
}
