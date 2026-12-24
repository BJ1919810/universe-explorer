/**
 * 行星/卫星日食（掩星）解析透射系数计算。
 *
 * 复用与 planetaryRings.ts 一致的几何思路：当任意非活动天体（如母行星、伴星或卫星）
 * 位于观测者与恒星之间时，按双圆盘角直径与角距计算平滑的本影/半影阳光衰减系数 [0.04, 1.0]。
 * 无遮挡时精确返回 1.0，零性能开销、纯函数便于单测。
 */

import type { Vec3 } from '../core/vec3.ts';

export interface EclipseOccluder {
  readonly position: Vec3;
  readonly radius: number;
}

export type EclipseKind = 'none' | 'partial' | 'annular' | 'total';

export interface EclipseResult {
  readonly factor: number;
  readonly kind: EclipseKind;
  readonly sunAboveHorizon: boolean;
}

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-9, edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/**
 * 计算观测者看到的恒星日盘未被遮挡比例及天文掩星类型。
 * 将平滑照明衰减 `factor` 与天象分类 `kind` 分离，避免日环食/偏食误报为本影。
 */
export function computeEclipse(
  observerPos: Vec3,
  starPos: Vec3,
  starRadius: number,
  occluders: readonly EclipseOccluder[],
  upDir?: Vec3,
): EclipseResult {
  const sx = starPos[0] - observerPos[0];
  const sy = starPos[1] - observerPos[1];
  const sz = starPos[2] - observerPos[2];
  const starDist = Math.hypot(sx, sy, sz);
  if (!(starDist > 1) || !(starRadius > 0) || occluders.length === 0) {
    return { factor: 1, kind: 'none', sunAboveHorizon: true };
  }

  const dirX = sx / starDist;
  const dirY = sy / starDist;
  const dirZ = sz / starDist;
  const sunAboveHorizon = upDir
    ? dirX * upDir[0] + dirY * upDir[1] + dirZ * upDir[2] > 0
    : true;
  const sunAng = Math.asin(Math.min(1, starRadius / starDist));

  let minFactor = 1;
  let kind: EclipseKind = 'none';
  for (let i = 0; i < occluders.length; i++) {
    const occ = occluders[i]!;
    if (!(occ.radius > 0)) continue;
    const ox = occ.position[0] - observerPos[0];
    const oy = occ.position[1] - observerPos[1];
    const oz = occ.position[2] - observerPos[2];
    const proj = ox * dirX + oy * dirY + oz * dirZ;
    // 遮挡体不在观测者与恒星之间
    if (proj <= occ.radius * 0.25 || proj >= starDist) continue;
    const dist = Math.hypot(ox, oy, oz);
    if (!(dist > occ.radius)) return { factor: 0.04, kind: 'total', sunAboveHorizon };

    const occAng = Math.asin(Math.min(1, occ.radius / dist));
    const perp = Math.sqrt(Math.max(0, dist * dist - proj * proj));
    const sep = Math.asin(Math.min(1, perp / dist));

    if (sep >= sunAng + occAng) continue;

    // 圆盘角距重叠近似：全食时平滑落入 0.04，偏食/环食按遮蔽面积比平滑衰减
    const fullThreshold = occAng - sunAng;
    let factor = 1;
    let currentKind: EclipseKind = 'partial';
    if (fullThreshold >= 0 && sep <= fullThreshold) {
      factor = 0.04;
      currentKind = 'total';
    } else if (fullThreshold < 0 && sep <= -fullThreshold) {
      // 日环食：遮挡体视直径小于日盘，外圈日面仍可见
      const areaRatio = Math.min(1, (occAng * occAng) / Math.max(1e-12, sunAng * sunAng));
      factor = 1 - areaRatio * 0.92;
      currentKind = 'annular';
    } else {
      const start = Math.max(0, fullThreshold);
      const t = smoothstep(start, occAng + sunAng, sep);
      const peakCoverage = Math.min(1, (occAng * occAng) / Math.max(1e-12, sunAng * sunAng));
      const floor = Math.max(0.04, 1 - peakCoverage * 0.96);
      factor = floor + (1 - floor) * t;
      currentKind = 'partial';
    }

    if (factor < minFactor) {
      minFactor = factor;
      kind = currentKind;
    }
  }

  return { factor: Math.max(0.04, Math.min(1, minFactor)), kind, sunAboveHorizon };
}

/**
 * 计算观测者看到的恒星日盘未被遮挡比例。
 * @returns 1.0 = 完整日照；0.04 = 全食本影（保留极微弱日冕/地球反照环境余光）；(0.04, 1.0) = 偏食/半影。
 */
export function computeEclipseFactor(
  observerPos: Vec3,
  starPos: Vec3,
  starRadius: number,
  occluders: readonly EclipseOccluder[],
): number {
  return computeEclipse(observerPos, starPos, starRadius, occluders).factor;
}
