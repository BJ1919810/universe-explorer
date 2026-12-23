/**
 * Body-fixed axes used by Cube-Sphere and the raster reader: +X at 0°,
 * +Y north, +Z at 90° east. ECEF (X,Y,Z) maps to (X,Z,Y) for positions.
 * Surface addresses are geodetic outward normals, not geocentric rays.
 */
import { type Vec3, dot, length, scale } from '../core/vec3.ts';

export type BodyShape =
  | { readonly kind: 'sphere'; readonly radius: number }
  | { readonly kind: 'oblate'; readonly a: number; readonly b: number };

export const equatorialRadius = (shape: BodyShape): number =>
  shape.kind === 'sphere' ? shape.radius : shape.a;

/** Validate once when admitting a descriptor, outside per-vertex math. */
export function validateShape(shape: BodyShape): void {
  if (shape.kind === 'sphere' && Number.isFinite(shape.radius) && shape.radius > 0) return;
  if (shape.kind === 'oblate' && Number.isFinite(shape.a) && Number.isFinite(shape.b)
    && shape.a >= shape.b && shape.b > 0) return;
  throw new RangeError('invalid reference shape');
}

const RAD = Math.PI / 180;

export function geodeticDirection(lon: number, lat: number): Vec3 {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90)
    throw new RangeError('invalid geodetic angles');
  if (Math.abs(lat) === 90) return [0, Math.sign(lat), 0];
  const lambda = ((lon % 360 + 540) % 360 - 180) * RAD;
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lambda), Math.sin(lat * RAD), c * Math.sin(lambda)];
}

/** Degrees. Longitude in [-180, 180), conventionally 0 at either pole. */
export function geodeticAngles(dir: Vec3): { lon: number; lat: number } {
  const p = Math.hypot(dir[0], dir[2]);
  if (!Number.isFinite(p + dir[1]) || (p === 0 && dir[1] === 0))
    throw new RangeError('invalid geodetic direction');
  const lon = p === 0 ? 0 : Math.atan2(dir[2], dir[0]) / RAD;
  return { lon: lon >= 180 ? lon - 360 : lon, lat: Math.atan2(dir[1], p) / RAD };
}

/** The zero-height intersection along a geocentric ray. */
export function radialIntersection(shape: BodyShape, ray: Vec3): Vec3 {
  const a = equatorialRadius(shape);
  const b = shape.kind === 'sphere' ? a : shape.b;
  const t = Math.hypot(ray[0] / a, ray[1] / b, ray[2] / a);
  if (!(t > 0) || !Number.isFinite(t)) throw new RangeError('invalid radial direction');
  return scale(ray, 1 / t);
}

/** Q = A²n / |An| on an ellipsoid with axes A = diag(a,b,a). */
export function surfacePoint(shape: BodyShape, dir: Vec3, height = 0): Vec3 {
  const n2 = dot(dir, dir);
  if (!(n2 > 0) || !Number.isFinite(n2) || !Number.isFinite(height))
    throw new RangeError('invalid surface coordinates');
  // Leave Cube-Sphere's unit vectors bit-identical on the legacy sphere.
  const n = Math.abs(n2 - 1) < 1e-15 ? dir : scale(dir, 1 / Math.sqrt(n2));
  if (shape.kind === 'sphere') return scale(n, shape.radius + height);
  if (shape.a === shape.b) return scale(n, shape.a + height);
  const q = (shape.b / shape.a) ** 2;
  const N = shape.a / Math.sqrt(1 - (1 - q) * n[1] * n[1]);
  return [n[0] * (N + height), n[1] * (N * q + height), n[2] * (N + height)];
}

export interface SurfaceCoordinates {
  readonly dir: Vec3;
  readonly height: number;
}

/** Closest geodetic foot. The centre and the oblate medial disk have no unique foot. */
export function surfaceCoordinates(shape: BodyShape, position: Vec3): SurfaceCoordinates {
  const r = length(position);
  if (!(r > 0) || !Number.isFinite(r)) throw new RangeError('undefined surface normal at centre');
  const [x, y, z] = position;
  if (shape.kind === 'sphere' || shape.a === shape.b) {
    return { dir: [x / r, y / r, z / r], height: r - equatorialRadius(shape) };
  }
  const p = Math.hypot(x, z);
  if (p === 0) return { dir: [0, Math.sign(y), 0], height: Math.abs(y) - shape.b };
  const e2 = 1 - (shape.b / shape.a) ** 2;
  if (y === 0) {
    if (p <= shape.a * e2) throw new RangeError('ambiguous foot inside oblate body');
    return { dir: [x / p, 0, z / p], height: p - shape.a };
  }

  // Solve for latitude by zeroing the tangential displacement. A bracket
  // protects Newton's method for points far inside or highly flattened bodies.
  const v = Math.abs(y);
  let lo = 0, hi = Math.PI / 2;
  let phi = Math.atan2(v, p * (1 - e2));
  for (let i = 0; i < 60; i++) {
    const s = Math.sin(phi), c = Math.cos(phi);
    const q = 1 - e2 * s * s;
    const N = shape.a / Math.sqrt(q);
    const f = p * s - v * c - e2 * N * s * c;
    if (Math.abs(f) <= 2 * Number.EPSILON * Math.max(r, shape.a) || hi - lo < 1e-15) {
      const dir: Vec3 = [x / p * c, Math.sign(y) * s, z / p * c];
      // Dot with the normal to avoid division by sin/cos near the equator/poles.
      return { dir, height: p * c + v * s - N * q };
    }
    if (f > 0) hi = phi;
    else lo = phi;
    const slope = p * c + v * s - e2 * N * (c * c / q - s * s);
    const next = phi - f / slope;
    phi = next > lo && next < hi ? next : (lo + hi) / 2;
  }
  throw new RangeError('failed to locate geodetic foot');
}
