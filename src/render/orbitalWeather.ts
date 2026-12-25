import { Data3DTexture, type Node } from 'three/webgpu';
import { abs, clamp, float, mix, smoothstep, texture3D, vec3 } from 'three/tsl';

type V = Node<'vec3'>;
type F = Node<'float'>;

export interface MacroSynoptic {
  readonly system: Node<'vec4'>;
  readonly front: Node<'vec4'>;
  readonly swath: V;
}

const at = (field: Data3DTexture, p: V, period: number) => texture3D(field, p.div(period), 0);

/**
 * Evaluate the synoptic weather system (4,250 km) and domain-warped front (2,350 km).
 * Pre-evaluated once per ray outside the volumetric cloud loop so orbital and
 * near-surface clouds share 100% identical storm/clearing geography at low cost.
 */
export function macroWeatherSynoptic(field: Data3DTexture, q: V): MacroSynoptic {
  // Shear in Cartesian space to avoid a longitude seam at the poles.
  const system = at(field, q, 4250000);
  const swath = q.add(system.xyz.sub(0.5).mul(370000));
  const front = at(field, swath.mul(vec3(1, 1.85, 1)), 2350000);
  return { system, front, swath };
}

/**
 * Canonical macro weather coverage shared identically between `orbitalWeather`
 * (remote globe & top-of-atmosphere) and volumetric 3D `clouds.ts` (`weatherCoverage`).
 */
export function macroWeatherField(field: Data3DTexture, q: V, synoptic?: MacroSynoptic): {
  readonly climate: F;
  readonly cover: F;
  readonly large: Node<'vec4'>;
  readonly small: Node<'vec4'>;
  readonly syn: MacroSynoptic;
} {
  const syn = synoptic ?? macroWeatherSynoptic(field, q);
  const large = at(field, q, 760000);
  const small = at(field, q.add(vec3(113000, 47000, 89000)), 240000);
  const climate = syn.system.a.mul(0.31)
    .add(syn.front.a.mul(0.32))
    .add(large.a.mul(0.24))
    .add(small.a.mul(0.13));
  const cover = smoothstep(0.41, 0.72, climate);
  return { climate, cover, large, small, syn };
}

/**
 * The same weather fronts on the remote globe and at the top of the
 * atmosphere. q is a point in the co-rotating weather frame, in metres.
 * The entire field moves as a unit, including the erosion and streaks.
 * Explicit LOD also works inside the non-uniform cloud interval branch.
 */
export function orbitalWeather(field: Data3DTexture, q: V) {
  const { climate, large, syn } = macroWeatherField(field, q);
  const streak = at(field, syn.swath.add(large.xyz.sub(0.5).mul(65000)).mul(vec3(1, 2.3, 1)), 470000);
  const cell = at(field, q, 145000);
  const wisps = at(field, q, 57000);
  const ridge = float(1).sub(smoothstep(0.015, 0.26, abs(syn.front.r.sub(0.47))));
  // WP3-R1：恢复中大尺度气旋丝带结构，仅削减最高频细碎噪点 wisps，告别糊棉团。
  const density = climate.add(streak.g.sub(0.5).mul(0.125))
    .add(cell.r.sub(0.45).mul(0.055)).add(wisps.g.sub(0.5).mul(0.014));
  const core = smoothstep(0.42, 0.64, density);
  const cirrus = ridge.mul(smoothstep(0.38, 0.70, streak.a)).mul(smoothstep(0.35, 0.55, climate));
  const cover = clamp(core.mul(0.94).add(cirrus.mul(0.42)), 0, 0.97);
  const crest = smoothstep(0.32, 0.78, cell.g.mul(0.65).add(streak.r.mul(0.35)));
  const tint = mix(vec3(0.54, 0.72, 0.92), vec3(1.12, 1.18, 1.24),
    clamp(core.mul(0.55).add(crest.mul(0.35)).add(cirrus.mul(0.35)), 0, 1));
  return { cover, tint };
}
