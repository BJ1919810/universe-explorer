/**
 * 天体目录与稳定标识（M3-A.2）。
 *
 * 约定（spec/ARCHITECTURE.md「确定性」）：
 *  - 每个天体有稳定 ID（字符串）。ID 一旦发布不再修改。
 *  - 种子由 ID + 用途派生（deriveSeed），不手工维护，
 *    因此「同 ID → 同种子 → 同地形」在任意生成顺序、任意机器上成立。
 *  - 天体参数只在这里定义一次，渲染、流式、碰撞、镜头预设都从这里读取。
 *
 * M3-A：从「一颗行星」扩展为「一个紧凑的 M 矮星系统」。
 *   - 保留 M1/M2 的 `procedural-planet-0001`（ID、半径、地形参数**完全不变**），
 *     因为 V01–V12 镜头与 M0–M2 的全部取证都依赖它；
 *   - 新增第二颗固态行星（可登陆）与一颗气态巨行星（不可登陆）；
 *   - 恒星改为 M 型矮星：半径与质量都小，行星轨道因此紧凑（0.04–0.11 AU），
 *     这在真实观测中是 M 矮星系统的常态，同时让星际航行落在可玩的时间尺度内。
 */

import { hashString } from '../core/hash.ts';
import { quatFromAxisAngle, quatRotate } from '../core/quat.ts';
import type { Vec3 } from '../core/vec3.ts';
import type { ProceduralTerrainParams } from '../planet/terrain.ts';
import { orbitalPeriod, type OrbitElements } from './orbits.ts';

/** 恒星 / 固态行星 / 气态巨行星。后两者都归入 'planet' 之外的类别以便渲染分流。 */
export type BodyKind = 'star' | 'planet' | 'gasgiant';
export type SurfaceStyle = 'temperate' | 'lunar' | 'martian' | 'ice' | 'basalt' | 'volcanic';

export interface AtmosphereParams {
  /** 渲染用大气顶高度（米，相对参考球面）。 */
  readonly height: number;
  /** 密度标高（米）。 */
  readonly scaleHeight: number;
  /** 瑞利散射系数（每米，RGB）。 */
  readonly rayleigh: readonly [number, number, number];
  /** 太阳辐照强度（相对单位，随美术调校）。 */
  readonly sunIntensity: number;
}

export interface BodyDefinition {
  /** 稳定 ID，例如 `ue:body:procedural-planet-0001`。 */
  readonly id: string;
  readonly name: string;
  readonly kind: BodyKind;
  /** Stylized main-sequence estimate used for generated suns and their sky lights. */
  readonly stellar?: { readonly kelvin:number; readonly tint:number };
  /** 参考球半径（米）。 */
  readonly radius: number;
  /** 质量（千克），用于引力参数与轨道周期。 */
  readonly mass: number;
  /** 自转周期（秒）。0 表示不自转。 */
  readonly siderealRotationPeriod: number;
  /** 自转轴相对轨道面法线的倾角（弧度）。 */
  readonly axialTiltRad: number;
  /** 地表重力加速度（米/秒²）。气态天体为其云顶名义值，仅用于 HUD 说明。 */
  readonly surfaceGravity: number;
  /** 海平面高程（米，相对参考球面）。气态天体无意义，取 0。 */
  readonly seaLevel: number;
  /** 是否允许登陆（只有固态天体为 true）。 */
  readonly landable: boolean;
  readonly surfaceStyle?: SurfaceStyle;
  /** A Kepler satellite uses its planet as the origin of its orbit. */
  readonly parentId?: string;
  /** Null for the central star or when an ephemeris supplies dynamics. */
  readonly orbit: OrbitElements | null;
  readonly terrain: ProceduralTerrainParams | null;
  readonly atmosphere: AtmosphereParams | null;
}

/** 由稳定 ID 与用途派生 32 位种子。 */
export const deriveSeed = (bodyId: string, purpose: string): number =>
  hashString(`${bodyId}#${purpose}`);

export const M1_STAR_ID = 'ue:body:procedural-star-0001';
export const M1_PLANET_ID = 'ue:body:procedural-planet-0001';
export const M2_PLANET_ID = 'ue:body:procedural-planet-0002';
export const GAS_GIANT_ID = 'ue:body:procedural-gasgiant-0001';

/** 太阳质量（千克），作为系统尺度的基准。 */
const SOLAR_MASS = 1.989e30;
/** 恒星质量：0.5 太阳质量（M 型矮星）。 */
const STAR_MASS = 0.5 * SOLAR_MASS;

const M1_PLANET_RADIUS = 6_371_000;
const M2_PLANET_RADIUS = 4_210_000;
const GAS_GIANT_RADIUS = 28_600_000;

/**
 * 行星固定系中的自转轴。
 * 与 universe/system.ts 一致（那里用同样的四元数构造）；
 * 这里独立计算是因为地形/气候生成不能反向依赖系统层。
 */
export const M1_PLANET_SPIN_AXIS: Vec3 = (() => {
  const v = quatRotate(quatFromAxisAngle([1, 0, 0], 0.409), [0, 1, 0]);
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
})();

/** 第二颗行星的自转轴倾角更小（接近直立），与第一颗形成对比。 */
export const M2_PLANET_SPIN_AXIS: Vec3 = (() => {
  const v = quatRotate(quatFromAxisAngle([1, 0, 0], 0.12), [0, 1, 0]);
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
})();

/** 第一颗行星（M1/M2 沿用）：与 M2 完全一致的地形参数，不得改动。 */
const m1PlanetTerrain = (): ProceduralTerrainParams => ({
  seed: deriveSeed(M1_PLANET_ID, 'terrain'),
  climateSeed: deriveSeed(M1_PLANET_ID, 'climate'),
  bodyRadius: M1_PLANET_RADIUS,
  seaLevel: 0,
  spinAxis: M1_PLANET_SPIN_AXIS,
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
});

/**
 * 第二颗行星：更小、更干燥、山地更矮。
 * 地形参数刻意与前一颗拉开差异，让「换一颗行星」在视觉与手感上都能分辨：
 * 半径小 → 地平线更近、下落更快；海平面低 → 陆地占比高；
 * 大陆/山地幅度低 → 开阔的盆地与台地，而不是第一颗的高山。
 */
const m2PlanetTerrain = (): ProceduralTerrainParams => ({
  seed: deriveSeed(M2_PLANET_ID, 'terrain'),
  climateSeed: deriveSeed(M2_PLANET_ID, 'climate'),
  bodyRadius: M2_PLANET_RADIUS,
  seaLevel: -900,
  spinAxis: M2_PLANET_SPIN_AXIS,
  continentAmplitude: 1_900,
  continentFrequency: 2.6,
  mountainAmplitude: 1_500,
  mountainFrequency: 26.0,
  detailAmplitude: 520,
  detailFrequency: 480.0,
  microAmplitude: 2.2,
  microFrequency: 24_000.0,
  microOctaves: 4,
  fineAmplitude: 0.22,
  fineFrequency: 1_060_000.0,
  fineOctaves: 2,
  octaves: 10,
});

/** 由半长轴与中心天体质量构造轨道根数。 */
const orbitOf = (
  semiMajorAxis: number,
  eccentricity: number,
  inclination: number,
  longitudeOfAscendingNode: number,
  argumentOfPeriapsis: number,
  meanAnomalyAtEpoch: number,
): OrbitElements => ({
  semiMajorAxis,
  eccentricity,
  inclination,
  longitudeOfAscendingNode,
  argumentOfPeriapsis,
  meanAnomalyAtEpoch,
  period: orbitalPeriod(semiMajorAxis, STAR_MASS),
});

export const M1_STAR: BodyDefinition = {
  id: M1_STAR_ID,
  name: 'Procedural Star 0001',
  kind: 'star',
  radius: 3.0e8,
  mass: STAR_MASS,
  siderealRotationPeriod: 0,
  axialTiltRad: 0,
  surfaceGravity: 0,
  seaLevel: 0,
  landable: false,
  orbit: null,
  terrain: null,
  atmosphere: null,
};

export const M1_PLANET: BodyDefinition = {
  id: M1_PLANET_ID,
  name: 'Procedural Planet 0001',
  kind: 'planet',
  radius: M1_PLANET_RADIUS,
  mass: 5.972e24,
  siderealRotationPeriod: 86_164,
  axialTiltRad: 0.409,
  surfaceGravity: 9.81,
  seaLevel: 0,
  landable: true,
  // 0.040 AU：M 矮星系统的内侧行星
  orbit: orbitOf(6.0e9, 0.01, 0, 0, 0, 0),
  terrain: m1PlanetTerrain(),
  atmosphere: {
    height: 100_000,
    scaleHeight: 8_500,
    rayleigh: [5.8e-6, 13.5e-6, 33.1e-6],
    sunIntensity: 3.4,
  },
};

export const M2_PLANET: BodyDefinition = {
  id: M2_PLANET_ID,
  name: 'Procedural Planet 0002',
  kind: 'planet',
  radius: M2_PLANET_RADIUS,
  mass: 6.42e23,
  // 恒星日比第一颗行星略长
  siderealRotationPeriod: 88_700,
  axialTiltRad: 0.12,
  surfaceGravity: 3.72,
  seaLevel: -900,
  landable: true,
  surfaceStyle: 'volcanic',
  // 0.070 AU，轨道面略有倾角
  orbit: orbitOf(1.05e10, 0.03, 0.02, 0.8, 0.6, 1.3),
  terrain: m2PlanetTerrain(),
  atmosphere: {
    // 炽热火山霾大气：低空橙红余烬散射，高空锐利深暗
    height: 68_000,
    scaleHeight: 6_800,
    rayleigh: [11.2e-6, 4.4e-6, 2.0e-6],
    sunIntensity: 3.2,
  },
};

export const GAS_GIANT: BodyDefinition = {
  id: GAS_GIANT_ID,
  name: 'Procedural Gas Giant 0001',
  kind: 'gasgiant',
  radius: GAS_GIANT_RADIUS,
  mass: 1.9e27,
  siderealRotationPeriod: 36_000,
  axialTiltRad: 0.05,
  surfaceGravity: 24.8,
  seaLevel: 0,
  landable: false,
  // 0.114 AU，倾角更大
  orbit: orbitOf(1.7e10, 0.05, 0.05, 2.1, 1.1, 4.2),
  terrain: null,
  atmosphere: {
    height: 900_000,
    scaleHeight: 28_000,
    // 偏暖的散射（甲烷/氨的简化倾向），仍是程序化近似
    rayleigh: [9.5e-6, 14.0e-6, 26.0e-6],
    sunIntensity: 3.4,
  },
};

/** 系统内全部天体：恒星在前，其余按半长轴排序。 */
export const SYSTEM_BODIES: readonly BodyDefinition[] = [
  M1_STAR,
  M1_PLANET,
  M2_PLANET,
  GAS_GIANT,
];

/** 可登陆天体（用于 SOI 判定与 HUD）。 */
export const LANDABLE_BODIES: readonly BodyDefinition[] = SYSTEM_BODIES.filter(
  (b) => b.landable,
);

export const findBody = (id: string): BodyDefinition | undefined =>
  SYSTEM_BODIES.find((b) => b.id === id);

/** 兼容 M0–M2 的旧导出名。 */
export const M1_BODIES = SYSTEM_BODIES;
