/**
 * 视锥（行星固定系，双精度）。平面约定：n·p + d ≥ 0 为内侧。
 *
 * 直接由相机位置与基向量构造，不经过矩阵分解，
 * 因此与「浮动原点」无关：平面只在行星固定系里表达一次。
 */

import { type Vec3, dot, normalize } from './vec3.ts';

export interface Plane {
  readonly n: Vec3;
  readonly d: number;
}

export interface Frustum {
  readonly planes: readonly Plane[];
}

export interface CameraBasis {
  /** 行星固定系中的双精度位置。 */
  readonly position: Vec3;
  readonly forward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  readonly fovYRad: number;
  readonly aspect: number;
  readonly near: number;
  readonly far: number;
}

export const buildFrustum = (cam: CameraBasis): Frustum => {
  const halfV = cam.fovYRad / 2;
  const halfH = Math.atan(Math.tan(halfV) * cam.aspect);
  const ch = Math.cos(halfH);
  const sh = Math.sin(halfH);
  const cv = Math.cos(halfV);
  const sv = Math.sin(halfV);

  const plane = (n: Vec3, offset: number): Plane => ({
    n: normalize(n),
    d: -dot(n, cam.position) + offset,
  });

  const { forward: f, right: r, up: u } = cam;
  return {
    planes: [
      plane([r[0] * ch + f[0] * sh, r[1] * ch + f[1] * sh, r[2] * ch + f[2] * sh], 0),
      plane([-r[0] * ch + f[0] * sh, -r[1] * ch + f[1] * sh, -r[2] * ch + f[2] * sh], 0),
      plane([u[0] * cv + f[0] * sv, u[1] * cv + f[1] * sv, u[2] * cv + f[2] * sv], 0),
      plane([-u[0] * cv + f[0] * sv, -u[1] * cv + f[1] * sv, -u[2] * cv + f[2] * sv], 0),
      plane(f, -cam.near),
      plane([-f[0], -f[1], -f[2]], cam.far),
    ],
  };
};

/** 包围球是否与视锥相交。 */
export const sphereInFrustum = (frustum: Frustum, center: Vec3, radius: number): boolean => {
  for (const p of frustum.planes) {
    const dist = dot(p.n, center) + p.d;
    if (dist < -radius) return false;
  }
  return true;
};
