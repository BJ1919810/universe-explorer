/**
 * 开普勒轨道近似（M3-A.1）。
 *
 * 范围声明（AGENTS.md「真实 n-body 不属当前要求」）：
 *  - 只求解**二体问题**的椭圆轨道：给定半长轴、偏心率、倾角、升交点经度、
 *    近心点幅角与历元平近点角，求某时刻的位置与速度；
 *  - 卫星和行星分层叠加，不模拟质心反冲、相互摄动、潮汐演化或相对论进动。
 *
 * 确定性：
 *  - 求解器用固定次数的牛顿迭代（不按残差提前退出），同一输入永远得到同一输出；
 *  - 只依赖 IEEE 基本运算与 Math.sin/cos/atan2；
 *    与地形一样，跨浏览器只承诺**公差**内一致，不承诺逐位一致（见 ISSUES BUG-005）。
 */

import { type Vec3, cross, normalize } from '../core/vec3.ts';

/** 轨道根数（天体固连系之外的「系统惯性系」中定义）。 */
export interface OrbitElements {
  /** 半长轴（米）。 */
  readonly semiMajorAxis: number;
  /** 偏心率，[0, 1)。 */
  readonly eccentricity: number;
  /** 轨道倾角（弧度），相对系统参考面。 */
  readonly inclination: number;
  /** 升交点经度（弧度）。 */
  readonly longitudeOfAscendingNode: number;
  /** 近心点幅角（弧度）。 */
  readonly argumentOfPeriapsis: number;
  /** 历元（t = 0）的平近点角（弧度）。 */
  readonly meanAnomalyAtEpoch: number;
  /** 轨道周期（秒）。由半长轴与中心天体质量决定，见 orbitalPeriod()。 */
  readonly period: number;
}

/** 万有引力常数（m³·kg⁻¹·s⁻²）。 */
export const G = 6.6743e-11;

/** 由半长轴与中心天体质量求轨道周期（开普勒第三定律 T = 2π√(a³/μ)）。 */
export const orbitalPeriod = (semiMajorAxis: number, centralMass: number): number =>
  2 * Math.PI * Math.sqrt((semiMajorAxis ** 3) / (G * centralMass));

/** 轨道参数。 */
export const gravitationalParameter = (centralMass: number): number => G * centralMass;

/**
 * 解开普勒方程 M = E − e·sin E，返回偏近点角 E。
 *
 * 常规轨道固定 10 次。高偏心率的近心点附近，导数趋近 0，需更多迭代。
 * 对 e=0.999，M=0 原算法会得到 E≈0.00659，直接影响近心点速度。
 */
export const solveKepler = (
  meanAnomaly: number, eccentricity: number, iterations = eccentricity < 0.95 ? 10 : 64,
): number => {
  // 归一到 [0, 2π)
  const twoPi = 2 * Math.PI;
  let m = meanAnomaly % twoPi;
  if (m < 0) m += twoPi;
  if (m === 0) return 0;
  const reflect = eccentricity >= 0.95 && m > Math.PI;
  if (reflect) m = twoPi - m;
  // 初始猜测：小 e 时 E ≈ M；高 e 时用 π 起步更稳
  let e = eccentricity < 0.8 ? m : Math.PI;
  for (let i = 0; i < iterations; i++) {
    const f = e - eccentricity * Math.sin(e) - m;
    const fp = 1 - eccentricity * Math.cos(e);
    e -= f / fp;
  }
  return reflect ? twoPi - e : e;
};

/** 由偏近点角求真近点角（弧度）。 */
const trueAnomaly = (eccentricAnomaly: number, eccentricity: number): number =>
  Math.atan2(
    Math.sqrt(Math.max(0, 1 - eccentricity * eccentricity)) * Math.sin(eccentricAnomaly),
    Math.cos(eccentricAnomaly) - eccentricity,
  );

/**
 * 轨道平面内的基向量（系统惯性系）。
 *
 * 顺序：先绕 Z 转升交点经度 Ω，再绕 X 转倾角 i，再绕 Z 转近心点幅角 ω。
 * 返回 { p, q }：近心点方向与「真近点角 +90°」方向。
 */
export const orbitBasis = (orbit: OrbitElements): { p: Vec3; q: Vec3 } => {
  const cO = Math.cos(orbit.longitudeOfAscendingNode);
  const sO = Math.sin(orbit.longitudeOfAscendingNode);
  const ci = Math.cos(orbit.inclination);
  const si = Math.sin(orbit.inclination);
  const cw = Math.cos(orbit.argumentOfPeriapsis);
  const sw = Math.sin(orbit.argumentOfPeriapsis);

  // 近心点方向：R_z(Ω) · R_x(i) · (cos ω, sin ω, 0)
  const p: Vec3 = [
    cO * cw - sO * sw * ci,
    sO * cw + cO * sw * ci,
    sw * si,
  ];
  // 轨道面内与之正交的方向：R_z(Ω) · R_x(i) · (−sin ω, cos ω, 0)
  const q: Vec3 = [
    -cO * sw - sO * cw * ci,
    -sO * sw + cO * cw * ci,
    cw * si,
  ];
  return { p, q };
};

/** 某时刻的轨道半径（米）。 */
export const orbitRadiusAt = (orbit: OrbitElements, time: number): number => {
  const m = orbit.meanAnomalyAtEpoch + (2 * Math.PI * time) / orbit.period;
  const e = solveKepler(m, orbit.eccentricity);
  return orbit.semiMajorAxis * (1 - orbit.eccentricity * Math.cos(e));
};

/** 某时刻在系统惯性系中的位置（米）。 */
export const orbitPosition = (orbit: OrbitElements, time: number): Vec3 => {
  const m = orbit.meanAnomalyAtEpoch + (2 * Math.PI * time) / orbit.period;
  const ecc = solveKepler(m, orbit.eccentricity);
  const nu = trueAnomaly(ecc, orbit.eccentricity);
  const r = orbit.semiMajorAxis * (1 - orbit.eccentricity * Math.cos(ecc));
  const { p, q } = orbitBasis(orbit);
  const cn = Math.cos(nu);
  const sn = Math.sin(nu);
  return [p[0] * r * cn + q[0] * r * sn, p[1] * r * cn + q[1] * r * sn, p[2] * r * cn + q[2] * r * sn];
};

/**
 * 对固定轨道平面上的位置 a[(cos E − e)p + √(1−e²) sin E q] 求导。
 * 与 orbitPosition 使用同一周期。保留旧调用方的第三参数，避免另一份 μ 改变时间基准。
 */
export const orbitVelocity = (orbit: OrbitElements, time: number, _mu?: number): Vec3 => {
  const e = orbit.eccentricity;
  const m = orbit.meanAnomalyAtEpoch + (2 * Math.PI * time) / orbit.period;
  const E = solveKepler(m, e);
  const dEdt = (2 * Math.PI / orbit.period) / (1 - e * Math.cos(E));
  const vp = -orbit.semiMajorAxis * Math.sin(E) * dEdt;
  const vq = orbit.semiMajorAxis * Math.sqrt(1 - e * e) * Math.cos(E) * dEdt;
  const { p, q } = orbitBasis(orbit);
  return [p[0] * vp + q[0] * vq, p[1] * vp + q[1] * vq, p[2] * vp + q[2] * vq];
};

/** 轨道的近心点与远心点半径（米）。 */
export const orbitRadiusRange = (orbit: OrbitElements): { min: number; max: number } => ({
  min: orbit.semiMajorAxis * (1 - orbit.eccentricity),
  max: orbit.semiMajorAxis * (1 + orbit.eccentricity),
});

/**
 * 轨道面法线（单位向量，系统惯性系）。
 * 用于把「轨道倾角」转成可读的诊断量，也可用于摆放环系统。
 */
export const orbitNormal = (orbit: OrbitElements): Vec3 => {
  const { p, q } = orbitBasis(orbit);
  return normalize(cross(p, q));
};

/** 诊断：轨道根数是否物理自洽。 */
export const validateOrbit = (orbit: OrbitElements): string[] => {
  const problems: string[] = [];
  if (!(orbit.semiMajorAxis > 0)) problems.push('semiMajorAxis must be > 0');
  if (!(orbit.eccentricity >= 0 && orbit.eccentricity < 1)) {
    problems.push('eccentricity must be in [0, 1)');
  }
  if (!(orbit.period > 0)) problems.push('period must be > 0');
  const { min } = orbitRadiusRange(orbit);
  if (min <= 0) problems.push('periapsis must be > 0');
  return problems;
};
