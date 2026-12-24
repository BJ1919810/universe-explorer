/**
 * 恒星系模型（M3-A.3）：多天体的位置、自转、参考系与影响球。
 *
 * 参考系链（沿用 ADR-001，不引入第二套坐标体系）：
 *   universe → system:<star> → body:<id>:inertial → body:<id>:fixed
 *
 *  - system 原点刻意放在银河尺度偏移上，用于持续检验分层变换没有把大尺度量压平；
 *  - 每个非恒星天体在 system 系中有随时间变化的平移（开普勒轨道）；
 *  - body:inertial → body:fixed 是自转（绕自转轴，周期来自天体定义）；
 *  - 太阳方向由「恒星在 system 系的位置 − 天体位置」得到，再变换到该天体的固定系，
 *    因此昼夜会随自转与公转同时变化。
 *
 * 兼容性：M1/M2 的调用方使用 createSystem(star, planet) 与 system.planet / framesAt /
 * sunDirectionAt / solarElevation / timeForSunElevation。这些接口保持可用，
 * 语义仍是「以第一颗可登陆行星为参考」，只是现在它真的在绕恒星公转。
 *
 * 近似边界（与 orbits.ts 一致）：只做二体开普勒轨道，无相互摄动。
 */

import { type Frame, createFrame, createRootFrame } from '../core/frames.ts';
import {
  QUAT_IDENTITY,
  quatConjugate,
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  quatRotate,
  type Quat,
} from '../core/quat.ts';
import { type Vec3, add, addScaled, cross, dot, normalize, scale, sub } from '../core/vec3.ts';
import type { BodyDefinition } from './bodies.ts';
import { orbitBasis, orbitNormal, orbitPosition, orbitVelocity } from './orbits.ts';

/** 行星系在宇宙根系中的位置（米）。量级约 2e20，用于检验分层坐标。 */
const SYSTEM_ORIGIN_IN_UNIVERSE: Vec3 = [-1.8e20, 1.1e20, 5.0e19];

export interface SystemFrames {
  readonly universe: Frame;
  readonly system: Frame;
  readonly inertial: Frame;
  readonly fixed: Frame;
}

/** 某天体在某时刻的姿态与位置。 */
export interface BodyState {
  readonly id: string;
  /** system 惯性系中的位置（米）。 */
  readonly position: Vec3;
  /** 天体原点在 system 惯性系中的速度（米/仿真秒）。 */
  readonly velocity: Vec3;
  /** 天体自转角速度，system 惯性系，弧度/仿真秒。 */
  readonly angularVelocity: Vec3;
  /** 固定系相对惯性系的自转。 */
  readonly fixedRotation: Quat;
  /** 自转轴在惯性系中的方向。 */
  readonly spinAxis: Vec3;
}

/** 位姿及相对速度。控制器按实秒积分，天体按仿真秒更新。 */
export interface Motion {
  readonly position: Vec3;
  readonly velocity: Vec3;
  readonly orientation: Quat;
}

/** 体固连 → 系统惯性。自转速度由相对天体中心的力臂决定。 */
export const fixedToSystem = (motion: Motion, body: BodyState, timeScale = 1): Motion => {
  const r = quatRotate(body.fixedRotation, motion.position);
  const drift = add(body.velocity, cross(body.angularVelocity, r));
  return {
    position: add(body.position, r),
    velocity: addScaled(quatRotate(body.fixedRotation, motion.velocity), drift, timeScale),
    orientation: quatNormalize(quatMultiply(body.fixedRotation, motion.orientation)),
  };
};

/** 系统惯性 → 体固连。时间冻结时只变换速度朝向。 */
export const systemToFixed = (motion: Motion, body: BodyState, timeScale = 1): Motion => {
  const r = sub(motion.position, body.position);
  const drift = add(body.velocity, cross(body.angularVelocity, r));
  const inverse = quatConjugate(body.fixedRotation);
  return {
    position: quatRotate(inverse, r),
    velocity: quatRotate(inverse, addScaled(motion.velocity, drift, -timeScale)),
    orientation: quatNormalize(quatMultiply(inverse, motion.orientation)),
  };
};

/** 同一时刻在两颗天体间切换，经过最近公共 system 系，不展开到宇宙坐标。 */
export const reframeMotion = (motion: Motion, from: BodyState, to: BodyState, timeScale = 1): Motion =>
  systemToFixed(fixedToSystem(motion, from, timeScale), to, timeScale);

/** Input and derivatives are in simulation seconds. Positions share a heliocentric frame. */
export interface Ephemeris {
  readonly epochMs: number;
  readonly timeRange: readonly [number, number];
  stateAt(bodyId: string, seconds: number): BodyState;
  sphereOfInfluence(bodyId: string): number;
}

export interface SystemModel {
  readonly ephemeris?: Ephemeris;
  readonly star: BodyDefinition;
  /** 兼容字段：第一颗可登陆行星。 */
  readonly planet: BodyDefinition;
  readonly bodies: readonly BodyDefinition[];
  /** 兼容字段：planet 在 t=0 的 system 位置。 */
  readonly planetPositionInSystem: Vec3;
  /** 兼容字段：planet 的自转轴。 */
  readonly spinAxis: Vec3;

  /** 全部天体在 t=0 的状态（诊断/测试用）。 */
  bodiesAt(time: number): readonly BodyState[];
  bodyStateAt(bodyId: string, time: number): BodyState;
  /** 天体在 system 系中的位置。 */
  bodyPositionAt(bodyId: string, time: number): Vec3;
  /** 天体固定系中的太阳方向（单位向量）。 */
  bodySunDirectionAt(bodyId: string, time: number): Vec3;
  /** 天体固定系中的太阳高度角正弦：dot(dir, sunDir_fixed)。 */
  bodySolarElevation(bodyId: string, dir: Vec3, time: number): number;
  /** 天体影响球半径（米，Laplace SOI）。 */
  sphereOfInfluence(bodyId: string): number;
  /** 给定位姿（system 系）判定它属于哪个天体。 */
  activeBodyAt(systemPosition: Vec3, time: number, outside?: 'nearest'|'star', currentId?: string): string;
  /** 天体参考系链。 */
  framesAtBody(bodyId: string, time: number): SystemFrames;

  /** 兼容字段：planet 的参考系链。 */
  framesAt(time: number): SystemFrames;
  /** 兼容字段：恒星在惯性系中的方向（从 planet 指向恒星）。 */
  sunDirectionInertial(): Vec3;
  /** 兼容字段：planet 固定系中的太阳方向。 */
  sunDirectionAt(time: number): Vec3;
  /** 兼容字段：planet 上某点的太阳高度角正弦。 */
  solarElevation(dir: Vec3, time: number): number;
  /** 兼容字段：求使 planet 上某点太阳高度角等于 targetDeg 的时刻。 */
  timeForSunElevation(dir: Vec3, targetDeg: number): number;
  /** 任意天体：求使该天体上某点太阳高度角等于 targetDeg 的时刻（M3-A）。 */
  timeForSunElevationOn(bodyId: string, dir: Vec3, targetDeg: number): number;
}

const rotationAngle = (body: BodyDefinition, time: number): number =>
  body.siderealRotationPeriod > 0 ? (2 * Math.PI * time) / body.siderealRotationPeriod : 0;

/** M1 兼容：+Y 绕 +X 转过 axialTiltRad。轨道参考面法线为 +Z，二者有区别。 */
const spinAxisOf = (body: BodyDefinition): Vec3 =>
  normalize(quatRotate(quatFromAxisAngle([1, 0, 0], body.axialTiltRad), [0, 1, 0]));

/** 合成椭球的北极固定在 +Y。以近心点方向为倾斜轴，历元绕极轴的角度约定为零。 */
const poleAlignment = (body: BodyDefinition): Quat => {
  if (body.orbit === null) return QUAT_IDENTITY;
  const { p } = orbitBasis(body.orbit);
  const pole = quatRotate(quatFromAxisAngle(p, body.axialTiltRad), orbitNormal(body.orbit));
  const axis = cross([0, 1, 0], pole);
  const sin = Math.hypot(...axis);
  if (sin < 1e-14) return pole[1] < 0 ? [1, 0, 0, 0] : QUAT_IDENTITY;
  return quatFromAxisAngle(axis, Math.atan2(sin, pole[1]));
};

/**
 * Laplace 影响球半径：r_SOI = a · (m / M)^(2/5)。
 * 用于判定「当前属于哪个天体」以及 HUD 上的作用范围提示。
 */
export const sphereOfInfluenceOf = (body: BodyDefinition, primaryMass: number): number => {
  if (body.orbit === null) return Number.POSITIVE_INFINITY;
  const ratio = body.mass / primaryMass;
  return body.orbit.semiMajorAxis * Math.pow(ratio, 2 / 5);
};

/**
 * 建立系统模型。
 *
 * @param star 恒星（位于 system 原点）
 * @param planet 兼容用的主行星（第一颗可登陆行星）
 * @param extraBodies 其余天体（可省，M1/M2 的调用方无需传）
 * @param alignedPoles 固连 +Y 为北极的天体。未指定的沿用 M3 的坐标和镜头。
 */
export const createSystem = (
  star: BodyDefinition,
  planet: BodyDefinition,
  extraBodies: readonly BodyDefinition[] = [],
  alignedPoles: readonly string[] = [],
  ephemeris?: Ephemeris,
): SystemModel => {
  const universe = createRootFrame('universe');
  const system = createFrame(`system:${star.id}`, universe, SYSTEM_ORIGIN_IN_UNIVERSE);

  const bodies: readonly BodyDefinition[] = [star, planet, ...extraBodies.filter((b) => b.id !== planet.id && b.id !== star.id)];
  const soiById = new Map<string, number>();
  const byId=new Map(bodies.map(b=>[b.id,b]));
  if(byId.size!==bodies.length) throw Error('duplicate body ID');
  for (const b of bodies) {
    const primary=b.parentId===undefined ? star : byId.get(b.parentId);
    if(!primary || (b.parentId!==undefined &&
        (primary===b || primary.parentId!==undefined || (!ephemeris && (!primary.orbit || !b.orbit)))))
      throw Error('invalid satellite parent for '+b.id);
    soiById.set(b.id, ephemeris?.sphereOfInfluence(b.id) ?? sphereOfInfluenceOf(b, primary.mass));
  }

  const spinAxes = new Map<string, Vec3>();
  const alignments = new Map<string, Quat>();
  for (const b of bodies) {
    if (alignedPoles.includes(b.id)) {
      const align = poleAlignment(b);
      alignments.set(b.id, align);
      spinAxes.set(b.id, normalize(quatRotate(align, [0, 1, 0])));
    } else {
      spinAxes.set(b.id, spinAxisOf(b));
    }
  }

  const fixedRotationAt = (body: BodyDefinition, time: number): Quat => {
    if (ephemeris) return ephemeris.stateAt(body.id, time).fixedRotation;
    const spin = quatFromAxisAngle(spinAxes.get(body.id)!, rotationAngle(body, time));
    const align = alignments.get(body.id);
    return align ? quatMultiply(spin, align) : spin;
  };

  const positionOf = (bodyId: string, time: number): Vec3 => {
    if (ephemeris) return ephemeris.stateAt(bodyId,time).position;
    const body = byId.get(bodyId);
    if (body === undefined || body.orbit === null) return [0, 0, 0];
    const offset=orbitPosition(body.orbit,time);
    return body.parentId ? add(orbitPosition(byId.get(body.parentId)!.orbit!,time),offset) : offset;
  };

  const bodyStateAt = (bodyId: string, time: number): BodyState => {
    if (ephemeris) return ephemeris.stateAt(bodyId,time);
    const body = byId.get(bodyId);
    if (body === undefined) {
      throw new Error(`unknown body: ${bodyId}`);
    }
    const axis = spinAxes.get(bodyId)!;
    const v:Vec3=body.orbit ? orbitVelocity(body.orbit,time) : [0,0,0];
    return {
      id: bodyId,
      position: positionOf(bodyId, time),
      velocity: body.parentId ? add(orbitVelocity(byId.get(body.parentId)!.orbit!,time),v) : v,
      angularVelocity: scale(axis, rotationAngle(body, 1)),
      fixedRotation: fixedRotationAt(body, time),
      spinAxis: axis,
    };
  };

  const bodySunDirectionAt = (bodyId: string, time: number): Vec3 => {
    const body = bodies.find((b) => b.id === bodyId);
    if (body === undefined) throw new Error(`unknown body: ${bodyId}`);
    const pos = positionOf(bodyId, time);
    const rotation = fixedRotationAt(body, time);
    // 恒星在 system 原点：从天体指向恒星的方向 = −normalize(pos)
    const toStar = pos[0] === 0 && pos[1] === 0 && pos[2] === 0 ? [1, 0, 0] : normalize([-pos[0], -pos[1], -pos[2]]);
    return quatRotate(quatConjugate(rotation), toStar as Vec3);
  };

  const bodySolarElevation = (bodyId: string, dir: Vec3, time: number): number =>
    dot(normalize(dir), bodySunDirectionAt(bodyId, time));

  /**
   * 判定某个 system 系位置属于哪个天体。
   * 规则：优先取「位置落在其影响球内」的天体；都不在时取最近的天体。
   * 恒星的影响球按无穷处理，但排在最后，因此行星内优先归行星。
   */
  const activeBodyAt = (
    systemPosition: Vec3,
    time: number,
    outside: 'nearest' | 'star' = 'nearest',
    currentId?: string,
  ): string => {
    let bestId = star.id;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const b of bodies) {
      if (b.id === star.id) continue;
      const pos = positionOf(b.id, time);
      const d = Math.hypot(
        systemPosition[0] - pos[0],
        systemPosition[1] - pos[1],
        systemPosition[2] - pos[2],
      );
      const baseSoi = soiById.get(b.id)!;
      // Add 6% exit hysteresis when already inside b's SOI to prevent boundary thrashing.
      const soi = b.id === currentId ? baseSoi * 1.06 : baseSoi;
      // Inside overlapping parent/satellite spheres the satellite takes precedence.
      if (b.parentId && d < soi) return b.id;
      const score = ephemeris ? baseSoi : d;
      if (d < soi && score < bestDist) {
        bestDist = score;
        bestId = b.id;
      }
    }
    if (bestId !== star.id || outside==='star') return bestId;
    // 都不在影响球内：取最近的
    let nearest = star.id;
    let nearestDist = Number.POSITIVE_INFINITY;
    for (const b of bodies) {
      const pos = positionOf(b.id, time);
      const d = Math.hypot(
        systemPosition[0] - pos[0],
        systemPosition[1] - pos[1],
        systemPosition[2] - pos[2],
      );
      if (d < nearestDist) {
        nearestDist = d;
        nearest = b.id;
      }
    }
    return nearest;
  };

  const framesAtBody = (bodyId: string, time: number): SystemFrames => {
    const state = bodyStateAt(bodyId, time);
    const inertial = createFrame(`body:${bodyId}:inertial`, system, state.position);
    const fixed = createFrame(`body:${bodyId}:fixed`, inertial, [0, 0, 0], state.fixedRotation);
    return { universe, system, inertial, fixed };
  };

  const planetPositionInSystem = positionOf(planet.id, 0);
  const sunInertialAtPlanet = normalize(sub([0, 0, 0], planetPositionInSystem));

  /**
   * 求使 planet 上某点太阳高度角等于 targetDeg 的时刻。
   *
   * M3-A 的关键变化：现在必须用**真实的多体模型**求解，不能把太阳方向冻结。
   *   planet-0001 的自转周期 86,164 s、公转周期约 3.6e5 s，
   *   因此在一个自转周期内太阳方向会漂移约 86°——「太阳静止」的近似直接失效
   *   （实测会让 V01–V12 的高度角偏差高达 5°）。
   *
   * 做法：直接在真实模型上做「粗采样 + 三分细化」。
   * 先在一个自转周期内找最优；若该窗口内达不到目标（例如高纬度点在某些轨道相位
   *   根本见不到那么高的太阳），把窗口扩大到公转周期的十分之一再找一次。
   */
  /**
   * 任意天体的太阳高度角求解（M3-A：V13+ 的镜头可能属于别的天体）。
   * 与 planet 版本共用同一套「解析 + 局部细化」逻辑。
   */
  const timeForSunElevationOn = (bodyId: string, dir: Vec3, targetDeg: number): number => {
    const body = bodies.find((b) => b.id === bodyId);
    if (body === undefined) return 0;
    if (body.siderealRotationPeriod <= 0 || body.id === star.id) return 0;
    return solveSunElevationTime(bodyId, body, dir, targetDeg);
  };

  const solveSunElevationTime = (
    bodyId: string,
    body: BodyDefinition,
    dir: Vec3,
    targetDeg: number,
  ): number => {
    const target = Math.sin((targetDeg * Math.PI) / 180);
    const d = normalize(dir);
    const elevAt = (t: number): number => dot(d, bodySunDirectionAt(bodyId, t));

    const rotationPeriod = Math.max(1, body.siderealRotationPeriod);
    const orbitPeriod = body.orbit?.period ?? rotationPeriod;

    // 轴对齐的形状使用固连法线。直接对同时包含自转和公转的高度函数定根，
    // 极点也无需特殊的相位反解。无交点时返回采样中最接近的一刻。
    if (ephemeris || alignments.has(bodyId)) {
      const period = Math.max(orbitPeriod, rotationPeriod);
      const steps = Math.min(16_384, Math.max(720, Math.ceil(90 * period / Math.min(orbitPeriod, rotationPeriod))));
      let last = elevAt(0) - target;
      let best = 0;
      let error = Math.abs(last);
      for (let i = 1; i <= steps && error > 1e-12; i++) {
        const t = i * period / steps;
        const value = elevAt(t) - target;
        if (last * value <= 0) {
          let lo = (i - 1) * period / steps;
          let hi = t;
          for (let k = 0; k < 48; k++) {
            const mid = (lo + hi) / 2;
            if ((elevAt(mid) - target) * last <= 0) hi = mid;
            else lo = mid;
          }
          return (lo + hi) / 2;
        }
        if (Math.abs(value) < error) {
          best = t;
          error = Math.abs(value);
        }
        last = value;
      }
      return best;
    }

    /**
     * 解析求解：对每个**公转相位**，仰角是**自转相位**的纯正弦，可直接解出。
     *
     * 推导：固定系太阳方向 s_fixed(θ) = R(−θ)·u，u 为惯性系太阳方向（只随公转变化）。
     * 把 u 与固定系视点方向 d 都分解为「沿自转轴」与「垂直于自转轴」两部分：
     *   dot(d, R(−θ)u) = dot(d_par, u_par) + [A·cosθ + B·sinθ]
     * 其中 A、B 由两个垂直分量的二维基表示决定，与 θ 无关。
     * 于是 A·cosθ + B·sinθ = target − dot(d_par, u_par)，可用 acos 一次解出 θ。
     *
     * 逐个公转相位求解，取第一个「解存在且误差最小」的 (t_orbit, θ)，
     * 得到精确时刻 t = t_orbit 内满足该自转相位的时刻。
     */
    const n = spinAxes.get(bodyId)!;
    const dPar = dot(d, n);
    const dPerp: Vec3 = [d[0] - n[0] * dPar, d[1] - n[1] * dPar, d[2] - n[2] * dPar];
    const dPerpLen = Math.hypot(dPerp[0], dPerp[1], dPerp[2]);
    // 垂直于自转轴的一组正交基
    const ref: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1v = normalize([
      ref[0] - n[0] * dot(ref, n),
      ref[1] - n[1] * dot(ref, n),
      ref[2] - n[2] * dot(ref, n),
    ]);
    const e2v: Vec3 = [
      n[1] * e1v[2] - n[2] * e1v[1],
      n[2] * e1v[0] - n[0] * e1v[2],
      n[0] * e1v[1] - n[1] * e1v[0],
    ];
    const d1 = dot(dPerp, e1v);
    const d2 = dot(dPerp, e2v);

    let bestT = 0;
    let bestErr = Number.POSITIVE_INFINITY;
    const ORBIT_STEPS = 720;
    for (let k = 0; k < ORBIT_STEPS; k++) {
      const tOrbit = (orbitPeriod * k) / ORBIT_STEPS;
      // 该公转相位下的惯性系太阳方向（u）= 单位向量指向恒星
      const pos = bodyPositionAtOffset(bodyId, tOrbit);
      if (pos === null) continue;
      const u = pos;
      const uPar = dot(u, n);
      const uPerp: Vec3 = [u[0] - n[0] * uPar, u[1] - n[1] * uPar, u[2] - n[2] * uPar];
      const A = d1 * dot(uPerp, e1v) + d2 * dot(uPerp, e2v);
      const B = d1 * dot(uPerp, e2v) - d2 * dot(uPerp, e1v);
      const C = Math.hypot(A, B);
      const base = dPar * uPar;
      if (C < 1e-9) continue;
      const cosNeeded = (target - base) / C;
      if (cosNeeded < -1 || cosNeeded > 1) continue;
      const phi = Math.atan2(B, A);
      const delta = Math.acos(cosNeeded);
      for (const sign of [1, -1]) {
        let theta = phi + sign * delta;
        theta = ((theta % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        const t = tOrbit + (theta / (2 * Math.PI)) * rotationPeriod;
        const err = Math.abs(elevAt(t) - target);
        if (err < bestErr) {
          bestErr = err;
          bestT = t;
        }
      }
      if (bestErr < 1e-9) break;
    }

    // 局部细化：解析推导假设自转是严格的绕轴旋转，而浮点实现（四元数构造 + 旋转）
    // 会留下约 0.1° 的建模偏差。在最优解附近细扫 + 三分，把误差压到 1e-4 量级，
    // 这样 V01–V12 的太阳高度角可以按 0.05° 的严格公差复现。
    const span = rotationPeriod / 720;
    let lo = Math.max(0, bestT - span);
    let hi = bestT + span;
    for (let i = 0; i <= 200; i++) {
      const t = lo + ((hi - lo) * i) / 200;
      const err = Math.abs(elevAt(t) - target);
      if (err < bestErr) {
        bestErr = err;
        bestT = t;
      }
    }
    lo = Math.max(0, bestT - span / 50);
    hi = bestT + span / 50;
    for (let i = 0; i < 60; i++) {
      const m1 = lo + (hi - lo) / 3;
      const m2 = hi - (hi - lo) / 3;
      if (Math.abs(elevAt(m1) - target) < Math.abs(elevAt(m2) - target)) hi = m2;
      else lo = m1;
    }
    const refined = (lo + hi) / 2;
    if (Math.abs(elevAt(refined) - target) < bestErr) {
      bestT = refined;
      bestErr = Math.abs(elevAt(refined) - target);
    }

    if (bestErr > 0.004) {
      // 仍不达标时的兜底：在自转周期上粗扫
      let coarseBest = 0;
      let coarseErr = Number.POSITIVE_INFINITY;
      const steps = 1440;
      for (let i = 0; i <= steps; i++) {
        const t = (rotationPeriod * i) / steps;
        const err = Math.abs(elevAt(t) - target);
        if (err < coarseErr) {
          coarseErr = err;
          coarseBest = t;
        }
      }
      if (coarseErr < bestErr) {
        bestErr = coarseErr;
        bestT = coarseBest;
      }
    }
    return bestT;
  };

  /** 兼容入口：以主行星为参考的天体无关求解。 */
  const timeForSunElevation = (dir: Vec3, targetDeg: number): number =>
    solveSunElevationTime(planet.id, planet, dir, targetDeg);

  /** 该时刻单位化的惯性系太阳方向（无解时返回 null）。 */
  function bodyPositionAtOffset(bodyId: string, time: number): Vec3 | null {
    const pos = positionOf(bodyId, time);
    const len = Math.hypot(pos[0], pos[1], pos[2]);
    if (len === 0) return null;
    return [-pos[0] / len, -pos[1] / len, -pos[2] / len];
  }

  return {
    star,
    planet,
    bodies,
    planetPositionInSystem,
    ...(ephemeris ? {ephemeris} : {}),
    spinAxis: bodyStateAt(planet.id,0).spinAxis,
    bodiesAt: (time) => bodies.map((b) => bodyStateAt(b.id, time)),
    bodyStateAt,
    bodyPositionAt: positionOf,
    bodySunDirectionAt,
    bodySolarElevation,
    sphereOfInfluence: (id) => soiById.get(id) ?? Number.POSITIVE_INFINITY,
    activeBodyAt,
    framesAtBody,
    framesAt: (time) => framesAtBody(planet.id, time),
    sunDirectionInertial: () => sunInertialAtPlanet,
    sunDirectionAt: (time) => bodySunDirectionAt(planet.id, time),
    solarElevation: (dir, time) => bodySolarElevation(planet.id, dir, time),
    timeForSunElevation,
    timeForSunElevationOn,
  };
};
