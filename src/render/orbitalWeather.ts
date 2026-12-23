import { Data3DTexture, type Node } from 'three/webgpu';
import { abs, clamp, float, mix, smoothstep, texture3D, vec3 } from 'three/tsl';

type V = Node<'vec3'>;

/**
 * The same weather fronts on the remote globe and at the top of the
 * atmosphere. q is a point in the co-rotating weather frame, in metres.
 * The entire field moves as a unit, including the erosion and streaks.
 * Explicit LOD also works inside the non-uniform cloud interval branch.
 */
export function orbitalWeather(field: Data3DTexture, q: V) {
  const at = (p: V, period: number) => texture3D(field, p.div(period), 0);
  // Shear in Cartesian space to avoid a longitude seam at the poles.
  const system = at(q, 4250000);
  const swath = q.add(system.xyz.sub(0.5).mul(370000));
  const front = at(swath.mul(vec3(1, 1.85, 1)), 2350000);
  const large = at(q, 760000);
  const small = at(q.add(vec3(113000, 47000, 89000)), 240000);
  const streak = at(swath.add(large.xyz.sub(0.5).mul(65000)).mul(vec3(1, 2.3, 1)), 470000);
  const cell = at(q, 145000);
  const wisps = at(q, 57000);
  const climate = system.a.mul(0.31).add(front.a.mul(0.32)).add(large.a.mul(0.24)).add(small.a.mul(0.13));
  const ridge = float(1).sub(smoothstep(0.015, 0.26, abs(front.r.sub(0.47))));
  const density = climate.add(streak.g.sub(0.5).mul(0.155))
    .add(cell.r.sub(0.45).mul(0.12)).add(wisps.g.sub(0.5).mul(0.065));
  const core = smoothstep(0.427, 0.652, density);
  const cirrus = ridge.mul(smoothstep(0.35, 0.67, streak.a)).mul(smoothstep(0.35, 0.55, climate));
  const cover = clamp(core.mul(0.94).add(cirrus.mul(0.65)), 0, 0.97);
  const crest = smoothstep(0.32, 0.78, cell.g.mul(0.65).add(streak.r.mul(0.35)));
  const tint = mix(vec3(0.35, 0.54, 0.81), vec3(1.26, 1.36, 1.42),
    clamp(core.mul(0.55).add(crest.mul(0.35)).add(cirrus.mul(0.35)), 0, 1));
  return { cover, tint };
}
