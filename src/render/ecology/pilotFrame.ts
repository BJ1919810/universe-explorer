/**
 * ECO-01B-R2.1：试点切平面投影的唯一实现（CPU 生成 / CPU 采样 / GPU 着色共用）。
 *
 * R2 把同一件事写了三份：
 *   pilot.ts         tangentBasis(center, heading)   → t1 ≈ 航向
 *   pilotDensity.ts  cross(center, heading)          → t1 与航向差 90°
 *   terrainMaterial  在 TSL 里再重写一遍点积
 * 结果植被按航向采样、地表着色按「航向旋转 90°」采样，同一块地里错开四分之一圈。
 * 现在基与映射只在这里定义：其余模块一律取 PilotFrame 的 t1/t2，或调用下面的函数。
 *
 * 纹理坐标约定（three 的 LinearFilter + ClampToEdgeWrapping 的硬件语义）：
 *   - UV 是**纹理边缘**坐标，texel i 的中心在 (i + 0.5) / size；
 *   - 局部坐标 u ∈ [-radius, radius] 线性映射到 uv ∈ [0, 1]；
 *   - 越界 UV 由边缘 texel 钳制（不是回绕，也不是按 texel 索引钳制）。
 * CPU 双线性采样必须按同一约定取 texel 中心，否则整张表会平移半个 texel。
 */
import { add, cross, dot, normalize, scale, sub, type Vec3 } from '../../core/vec3.ts';

export interface PilotFrame {
  /** 试点中心方向（单位向量，行星固定系）。 */
  readonly center: Vec3;
  /** 切平面第一基，与 heading 对齐（航向）。 */
  readonly t1: Vec3;
  /** 切平面第二基，等于 cross(center, t1)（横向）。 */
  readonly t2: Vec3;
  /** 切平面半边长（米）。 */
  readonly radius: number;
  /** 天体最小曲率半径（米）；局部坐标 = 方向点积 × 该半径。 */
  readonly bodyRadius: number;
}

/** 与 dir 正交的切平面基：t1 取 hint 在切平面上的投影，t2 = cross(dir, t1)。 */
export const tangentBasis = (dir: Vec3, hint: Vec3): { t1: Vec3; t2: Vec3 } => {
  let t1 = sub(hint, scale(dir, dot(hint, dir)));
  if (dot(t1, t1) < 1e-12) {
    const fallback: Vec3 = Math.abs(dir[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    t1 = sub(fallback, scale(dir, dot(fallback, dir)));
  }
  t1 = normalize(t1);
  return { t1, t2: normalize(cross(dir, t1)) };
};

/** 建立试点帧。heading 先归一化再投影到切平面。 */
export const createPilotFrame = (
  center: Vec3, heading: Vec3, radius: number, bodyRadius: number,
): PilotFrame => {
  const c = normalize(center);
  const { t1, t2 } = tangentBasis(c, normalize(heading));
  return { center: c, t1, t2, radius, bodyRadius: Math.max(1, bodyRadius) };
};

/**
 * 世界方向 → 试点切平面局部坐标（米）。
 *
 * 与 GPU 里的 `dot(dir, t1) * bodyRadius` 是同一算式：t1/t2 与 center 正交，
 * 所以用 dir 本身而不是 dir - center 不会引入偏差，却能让两边逐项对应。
 */
export const pilotLocal = (frame: PilotFrame, dir: Vec3): [number, number] => [
  dot(dir, frame.t1) * frame.bodyRadius,
  dot(dir, frame.t2) * frame.bodyRadius,
];

/** 局部坐标 → 世界方向（单位向量）。 */
export const pilotDirection = (frame: PilotFrame, u: number, v: number): Vec3 =>
  normalize(add(frame.center, add(
    scale(frame.t1, u / frame.bodyRadius),
    scale(frame.t2, v / frame.bodyRadius),
  )));

/** 局部坐标 → 归一化纹理 UV（边缘坐标，见文件头约定）。 */
export const pilotUv = (frame: PilotFrame, u: number, v: number): [number, number] => [
  (u / frame.radius) * 0.5 + 0.5,
  (v / frame.radius) * 0.5 + 0.5,
];

/**
 * 与 GPU 双线性 + 边缘钳制一致的 CPU 采样。
 *
 * uv 是纹理边缘坐标：先换算到 texel 中心坐标 (uv * size - 0.5)，再取相邻两个 texel。
 * 索引钳制到 [0, size-1] 复现 ClampToEdgeWrapping（越界 UV 返回边缘 texel）。
 * 返回值归一化到 0..1。
 */
export const sampleBilinear = (
  data: Uint8Array, size: number, uvU: number, uvV: number,
): [number, number, number, number] => {
  const fx = uvU * size - 0.5;
  const fy = uvV * size - 0.5;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const clampIndex = (i: number): number => Math.min(size - 1, Math.max(0, i));
  const x0 = clampIndex(ix), x1 = clampIndex(ix + 1);
  const y0 = clampIndex(iy), y1 = clampIndex(iy + 1);
  const read = (x: number, y: number, channel: number): number =>
    data[(y * size + x) * 4 + channel]! / 255;
  const mix4 = (channel: number): number =>
    (read(x0, y0, channel) * (1 - tx) + read(x1, y0, channel) * tx) * (1 - ty) +
    (read(x0, y1, channel) * (1 - tx) + read(x1, y1, channel) * tx) * ty;
  return [mix4(0), mix4(1), mix4(2), mix4(3)];
};
