/**
 * 双精度四元数（x, y, z, w），仅用于参考系朝向。
 * 约定：单位四元数，rotate(q, v) 把 v 从子系坐标变换到父系坐标。
 */

import type { Vec3 } from './vec3.ts';

export type Quat = [number, number, number, number];

export const QUAT_IDENTITY: Quat = [0, 0, 0, 1];

export const quatFromAxisAngle = (axis: Vec3, angleRad: number): Quat => {
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  if (len === 0) return [0, 0, 0, 1];
  const s = Math.sin(angleRad / 2) / len;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angleRad / 2)];
};

export const quatMultiply = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

export const quatConjugate = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

export const quatNormalize = (q: Quat): Quat => {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len === 0) return [0, 0, 0, 1];
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
};

/** 用四元数旋转向量：v' = q * v * q^-1。 */
export const quatRotate = (q: Quat, v: Vec3): Vec3 => {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
};
