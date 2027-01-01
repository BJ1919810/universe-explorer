/** Water column in the active body frame. The simulation and the wave phases
 * use metres. The wave field perturbs normals, not the collision datum. */
import {
  BackSide, Data3DTexture, InstancedMesh, LinearFilter, Matrix4, MeshBasicNodeMaterial,
  MeshStandardNodeMaterial, OctahedronGeometry, RepeatWrapping, Vector3,
} from 'three/webgpu';
import {
  abs, attribute, clamp, dot, exp, float, length, max, mix, normalize, positionGeometry,
  positionLocal, positionWorld,
  sin, smoothstep, texture3D, transformNormalToView, renderGroup, uniform, vec3,
} from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import type { Vec3 } from '../core/vec3.ts';
import { mulberry32 } from '../core/hash.ts';
import type { AtmosphereNodes } from './atmosphere.ts';
import { applyViewPath, directGain, filterSun } from './daylight.ts';
import { createShallows } from './shallows.ts';
import { NIGHT_PALETTE } from './nightSky.ts';

type V = Node<'vec3'>;
type F = Node<'float'>;
const GRID = 32;
const layers = [
  { scale: 2.1, drift: [1.2, 0.24, -0.56] },
  { scale: 0.43, drift: [-0.26, 0.54, 0.36] },
  { scale: 0.085, drift: [0.12, 0.15, -0.18] },
] as const;

// Fold the double-precision camera origin and time into one noise period.
// Adding metre-scale ripples to the full planet radius in the shader would
// snap the entire surface to a half-metre grid on Earth.
export function oceanPhase(position: Vec3, time: number, layer: number): Vec3 {
  const { scale, drift } = layers[layer]!;
  return position.map((v, i) => ((v + drift[i]! * time) / (scale * GRID)) % 1) as Vec3;
}

function waveNoise() {
  const data = new Uint8Array(GRID ** 3 * 4);
  const random = mulberry32(0x5ea17);
  for (let i = 0; i < data.length; i++) data[i] = random() * 256;
  const field = new Data3DTexture(data, GRID, GRID, GRID);
  field.wrapS = field.wrapT = field.wrapR = RepeatWrapping;
  field.minFilter = field.magFilter = LinearFilter;
  field.needsUpdate = true;
  return field;
}

export function createOcean(air: AtmosphereNodes, strength: F, sea: number) {
  const noise = waveNoise();
  const phases = layers.map(() => uniform(new Vector3()).setGroup(renderGroup));
  const sandOrigin = uniform(new Vector3()).setGroup(renderGroup);
  const up = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
  const forward = uniform(new Vector3(0, 0, -1)).setGroup(renderGroup);
  const depth = uniform(0).setGroup(renderGroup);
  const sun = air.sunDirection;
  const day = smoothstep(-0.12, 0.21, dot(up, sun));
  const scatter = vec3(0.004, 0.126, 0.175).mul(day.mul(0.97).add(0.03))
    .mul(exp(depth.mul(-0.036)));
  const transmission = (meters: F) => exp(vec3(-0.19, -0.062, -0.041).mul(meters));
  const field = (p: V, i: number) =>
    texture3D(noise, p.div(GRID * layers[i]!.scale).add(phases[i]!), 0).xyz.sub(0.5);
  const slope = (p: V, distance: F) => {
    const a = field(p, 0).mul(0.27);
    // Rotate octave b independently to break grid repeat without a dependent texture fetch stall.
    const pb = vec3(p.x.mul(0.80).sub(p.z.mul(0.60)), p.y, p.x.mul(0.60).add(p.z.mul(0.80)));
    const b = field(pb, 1).mul(0.18).mul(float(1).sub(smoothstep(45, 160, distance)));
    const c = field(p, 2).mul(0.097).mul(float(1).sub(smoothstep(9, 42, distance)));
    return a.add(b).add(c).mul(float(1).sub(smoothstep(300, 1200, distance)));
  };

  const ray = normalize(positionWorld);
  const distance = length(positionWorld);
  const water = new MeshStandardNodeMaterial();
  const bedDepth = attribute('waterDepth', 'float');
  const fixed = positionWorld.add(air.cameraPlanetPos);
  const axis = normalize(fixed.mul(vec3(1, air.axisScaleY.mul(air.axisScaleY), 1)));
  const camAltitude = length(air.cameraPlanetPos.mul(vec3(1, air.axisScaleY, 1))).sub(air.planetRadius);
  const orbitWater = smoothstep(25000, 140000, camAltitude);
  const sunHeightPre = dot(axis, sun);
  const nightCalm = float(1).sub(smoothstep(-0.18, -0.02, sunHeightPre)).mul(float(1).sub(orbitWater));
  const chop = slope(positionWorld, distance).mul(mix(float(1.0), float(0.06), nightCalm));
  const normal = normalize(axis.add(chop));
  water.normalNode = transformNormalToView(normal);
  const mu = clamp(dot(ray.negate(), normal), 0, 1);
  const fresnel = float(0.025).add(float(1).sub(mu).pow(5).mul(0.975));
  const reflected = ray.add(normal.mul(mu.mul(2)));
  const sunHeight = dot(axis, sun);
  const illumination = smoothstep(-0.21, 0.32, sunHeight);
  const duskWater = smoothstep(-0.14, 0.04, sunHeight).mul(float(1).sub(smoothstep(0.06, 0.32, sunHeight)));
  // 行星近地动漫天空之镜：白天清澈晴空蔚蓝→深钴蓝天顶；黄昏琥珀粉橘→柔薰衣草紫
  const dayHorizon = mix(vec3(0.18, 0.52, 0.88), vec3(0.44, 0.68, 0.90), orbitWater);
  const duskHorizon = mix(vec3(1.02, 0.66, 0.46), vec3(0.76, 0.40, 0.32), orbitWater);
  const horizon = mix(duskHorizon, dayHorizon, smoothstep(0, 0.32, sunHeight));
  const dayZenith = mix(vec3(0.045, 0.24, 0.72), vec3(0.06, 0.27, 0.62), orbitWater);
  const zenith = mix(dayZenith, vec3(0.32, 0.24, 0.56), duskWater.mul(float(1).sub(orbitWater)));
  const sky = mix(horizon, zenith, smoothstep(0, 0.76, dot(reflected, axis)));
  // Above the wave LOD, the unresolved slope distribution broadens the
  // specular lobe. Don't add a second sharp image over the material's glint.
  const distant = smoothstep(900, 80000, distance);
  // WP4：收紧宽瓣，转为晶莹细碎星点波光
  const specCos = clamp(dot(reflected, sun), 0, 1);
  const highlight = specCos.pow(560).mul(5.2).add(specCos.pow(96).mul(0.14)).mul(float(1).sub(distant));

  // 近岸清澈翡翠→远海澄澈湛蓝，去除乳白泛粉浅滩（轨道回归物理深海色）
  const shallowTint = mix(vec3(0.010, 0.30, 0.38), vec3(0.012, 0.307, 0.39), orbitWater);
  const deepTint = mix(vec3(0.004, 0.055, 0.18), vec3(0.003, 0.044, 0.145), orbitWater);
  const base = mix(shallowTint, deepTint, smoothstep(0, 24, bedDepth));
  // 水上可见浅滩动态水底焦散光网（0–12 m 浅水 + 120 m 内近景，还原夏日清透海滩波纹）
  const surfA = field(positionWorld.mul(1.15), 0);
  const surfB = field(positionWorld.mul(1.15), 1);
  const surfFocus = abs(sin(surfA.x.mul(11).add(surfB.y.mul(3.2))).add(sin(surfA.z.mul(12).add(surfB.z.mul(3.2)))));
  const shallowCaustic = float(1).sub(smoothstep(0.0, 0.24, surfFocus))
    .mul(float(1).sub(smoothstep(1.0, 10.5, bedDepth)))
    .mul(smoothstep(0.25, 1.1, bedDepth))
    .mul(float(1).sub(smoothstep(20, 72, distance)))
    .mul(illumination)
    .mul(float(1).sub(orbitWater));
  const wash = field(positionWorld, 1);
  const crest = bedDepth.add(wash.x.mul(0.53)).add(wash.y.mul(0.24));
  const foam = float(1).sub(smoothstep(0.015, 0.095, abs(crest.sub(0.22))))
    .mul(smoothstep(-0.22, 0.16, wash.z)).mul(float(1).sub(smoothstep(60, 310, distance))).mul(0.55);
  const airPath = air.transport(ray, distance, strength);
  const beam = mix(vec3(1), directGain(sunHeight, air.rayleigh.mul(air.scaleHeight)), strength)
    .mul(airPath.sunVisibility);
  filterSun(water, beam);
  // Broad cloud reflection. Use local overhead cover as a proxy for
  // diffuse skylight over the wave footprint; keep subtle so water stays clear.
  const coverLight = float(1).sub(airPath.sunVisibility).mul(0.34).clamp(0, 0.34).mul(smoothstep(0.04, 0.42, sunHeight));
  const cloudReflTint = mix(vec3(0.92, 0.96, 1.0), vec3(0.98, 0.70, 0.58), duskWater);
  const reflectedSky = mix(sky, cloudReflTint, coverLight);
  const glintTint = mix(vec3(1.04, 0.72, 0.42), vec3(1.0, 0.96, 0.84), smoothstep(0.04, 0.34, sunHeight));
  const reflection = reflectedSky.mul(illumination).mul(air.stellarTint)
    .add(glintTint.mul(highlight).mul(beam).mul(air.stellarTint));
  const baseWithCaustics = base.add(vec3(0.28, 0.68, 0.66).mul(shallowCaustic).mul(0.18));
  water.colorNode = mix(baseWithCaustics, vec3(0.94, 0.98, 1.0), foam)
    .mul(float(1).sub(fresnel))
    .mul(mix(float(1), illumination.mul(0.84).add(0.16),
      smoothstep(30000, 190000, camAltitude).mul(strength)));
  const nightWater = float(1).sub(smoothstep(-0.18, -0.02, sunHeight)).mul(float(1).sub(orbitWater));
  const reflElev = clamp(dot(reflected, axis), 0, 1);
  const nightHorizonRefl = vec3(...NIGHT_PALETTE.horizon);
  const nightZenithRefl = vec3(...NIGHT_PALETTE.zenith).mul(1.3);
  const nightSkyRefl = mix(nightHorizonRefl, nightZenithRefl, smoothstep(0, 0.68, reflElev))
    .mul(float(0.65).add(air.clouds.moonIntensity.mul(0.35)));

  const moonCosW = clamp(dot(reflected, air.clouds.moonDir), 0, 1);
  const mw2 = moonCosW.mul(moonCosW);
  const mw4 = mw2.mul(mw2);
  const mw8 = mw4.mul(mw4);
  const mw14 = mw8.mul(mw4).mul(mw2);
  const mw30 = mw14.mul(mw14).mul(mw2);
  const mw240 = exp(moonCosW.sub(1).mul(240.0));
  const moonHaloRefl = vec3(...NIGHT_PALETTE.moonHaloFar)
    .mul(mw14)
    .mul(air.clouds.moonIntensity)
    .mul(0.65);
  // Keep moonlight path peak strictly below the moon disc luminance so the moon remains the sole brightest element.
  const moonPillar = vec3(0.42, 0.86, 1.06)
    .mul(mw240.mul(0.48).add(mw30.mul(0.11)))
    .mul(air.clouds.moonIntensity)
    .mul(float(1).sub(distant));

  const nightShore = vec3(0.06, 0.18, 0.34).mul(foam).mul(0.42);
  const nightBase = vec3(0.003, 0.013, 0.032).mul(float(1).sub(illumination)).mul(fresnel.add(0.32));
  const nightMirror = nightSkyRefl.add(moonHaloRefl).mul(fresnel)
    .add(moonPillar.mul(fresnel.mul(0.72).add(0.28)))
    .add(nightShore);
  const night = nightBase.add(nightMirror.mul(nightWater));
  water.emissiveNode = reflection.mul(fresnel).add(vec3(0.12, 0.40, 0.42).mul(shallowCaustic).mul(0.09)).add(night);
  applyViewPath(water, airPath.transmission, airPath.radiance);
  const obscured = float(1).sub(airPath.transmission.g);
  water.roughnessNode = mix(float(0.065), obscured.mul(0.17).add(0.395), distant);
  water.metalnessNode = float(0);
  water.transparent = true;
  water.depthWrite = false;
  // Shore coverage stays on the wet side of the shared terrain triangles.
  const cover = smoothstep(0, bedDepth.fwidth().max(0.07), bedDepth);
  const path = bedDepth.max(0).div(max(0.18, mu));
  const opacity = float(1).sub(exp(path.mul(-0.22)).mul(0.80).mul(float(1).sub(fresnel)));
  const finalOpacity = mix(opacity, max(opacity, float(0.88)), nightWater);
  water.opacityNode = cover.mul(max(foam, finalOpacity));

  // Underwater the local tangent plane is accurate across the visible path.
  // Trace the exit analytically, including at the camera near plane where the
  // triangulated surface can be clipped or the camera is between LOD levels.
  const ceiling = new MeshBasicNodeMaterial();
  ceiling.side = BackSide;
  ceiling.depthWrite = false;
  const vertical = dot(ray, up);
  const toSurface = depth.max(0.035).div(vertical.max(0.001)).min(350);
  const surfaceRay = ray.mul(toSurface);
  const waviness = slope(surfaceRay, toSurface);
  const face = normalize(up.add(waviness));
  const cosWater = clamp(dot(ray, face), 0, 1);
  // Snell's window. Outside the critical angle light is reflected back into the water.
  const k = float(1).sub(float(1).sub(cosWater.mul(cosWater)).mul(1.333 ** 2));
  const cosAir = k.max(0).sqrt();
  const airRay = ray.sub(face.mul(cosWater)).mul(1.333).add(face.mul(cosAir));
  const window = smoothstep(-0.025, 0.065, k).mul(smoothstep(0, 0.2, vertical));
  const solar = dot(airRay, sun).max(0).min(1);
  const glint = solar.pow(210).mul(4.8).add(solar.pow(8).mul(0.36));
  const refracted = mix(vec3(0.76, 0.96, 1), vec3(0.11, 0.48, 0.88), cosAir)
    .add(vec3(1, 0.96, 0.82).mul(glint)).mul(day);
  const internal = vec3(0.014, 0.16, 0.17).mul(day)
    .mul(cosWater.mul(0.95).add(0.4)).mul(waviness.x.mul(3.5).add(1));
  const viewT = transmission(toSurface);
  // Automatic dive light in the aphotic zone. Its reach is limited to the
  // near field; the ocean beyond is still dark.
  const light = max(smoothstep(14, 50, depth), float(1).sub(day));
  const cone = smoothstep(0.52, 0.98, dot(ray, forward));
  const lampPower = light.mul(cone.mul(0.9).add(0.1));

  // 解析水下丁达尔光柱（Volumetric Sun God Rays）：由太阳前向散射与波面透射共同调制
  const shaftDir = ray.sub(sun.mul(dot(ray, sun)));
  const shaftSampleA = field(shaftDir.mul(16), 0);
  const shaftSampleB = field(shaftDir.mul(7.5), 1);
  const shaftPattern = smoothstep(0.04, 0.42, shaftSampleA.x.mul(0.62).add(shaftSampleB.y.mul(0.38)).add(0.2));
  const sunForward = clamp(dot(ray, sun), 0, 1).pow(4.5).mul(0.78).add(clamp(dot(ray, up), 0, 1).pow(2).mul(0.22));
  const godRays = vec3(0.14, 0.44, 0.48)
    .mul(shaftPattern)
    .mul(sunForward)
    .mul(day)
    .mul(exp(depth.mul(-0.045)))
    .mul(0.58);

  const haze = (dir: V) => scatter.mul(dot(dir, up).mul(0.48).add(0.96))
    .add(godRays)
    .add(vec3(0.003, 0.026, 0.042).mul(lampPower));
  ceiling.colorNode = mix(haze(ray), mix(internal, refracted, window), viewT);

  // The visible bed receives the down-going sunlight and the return path.
  // Per-channel absorption removes warm light first. Light patterns move in
  // the body frame, so translating the camera cannot drag them along the floor.
  const bottom = new MeshBasicNodeMaterial();
  const below = float(sea).sub(attribute('elevation', 'float')).max(0);
  const lamp = sun.mul(0.75).add(up.mul(0.6));
  const projected = positionWorld.add(lamp.mul(below));
  const a = field(projected, 0), b = field(projected, 1);
  const focus = abs(sin(a.x.mul(11).add(b.y.mul(3))).add(sin(a.z.mul(12).add(b.z.mul(3)))));
  const caustic = float(1).sub(smoothstep(0.01, 0.25, focus))
    .mul(exp(below.mul(-0.098))).mul(day).mul(float(1).sub(smoothstep(10, 24, distance)));
  const grainPoint = positionWorld.add(sandOrigin);
  const dune = texture3D(noise, grainPoint.div(25.6), 0).xyz.sub(0.5);
  // Integer lattice transform preserves the 25.6 m wrap across origin
  // updates. Domain warp breaks up the axes without a global stripe phase.
  const warped = grainPoint.mul(2).add(grainPoint.yzx).sub(grainPoint.zxy).add(dune.mul(0.9));
  const sediment = texture3D(noise, warped.div(25.6), 0).xyz.sub(0.5);
  const grain = texture3D(noise, grainPoint.add(sediment.mul(0.1)).div(3.2), 0).xyz.sub(0.5);
  const detail = grain.z.mul(0.25).mul(float(1).sub(smoothstep(3, 12, distance)))
    .add(sediment.x.mul(0.28).mul(float(1).sub(smoothstep(6, 24, distance))))
    .add(dune.y.mul(0.21)).add(0.92);
  const sand = mix(vec3(0.72, 0.59, 0.39), vec3(0.055, 0.12, 0.115),
    smoothstep(4, 38, below).add(attribute('slope', 'float').mul(2)).min(1));
  const view = transmission(distance);
  const illuminationAt = (y: F) => transmission(y).mul(day.mul(0.98).add(0.02))
    .add(transmission(distance).mul(lampPower).mul(4.5));
  const diffuse = dot(attribute('normal', 'vec3'), sun).max(0).mul(0.84).add(0.29);
  const floorLight = sand.mul(diffuse).mul(detail).mul(caustic.mul(1.5).add(0.84));
  const wet = float(1).sub(smoothstep(0, 0.08, attribute('elevation', 'float').sub(sea).add(0.08)));
  bottom.colorNode = mix(ceiling.colorNode, mix(haze(ray), floorLight.mul(illuminationAt(below)), view), wet);
  const habitat = createShallows((color) => {
    const y = depth.sub(dot(positionWorld, up)).max(0);
    return mix(haze(ray), color.mul(illuminationAt(y)), view);
  }, sun);

  // Wrap particle centres, never individual vertices, through a moving 14 m
  // volume. Fade before wrapping, above the interface and near the lens.
  const drift = uniform(new Vector3()).setGroup(renderGroup);
  const plankton = new MeshBasicNodeMaterial();
  const center = positionLocal.sub(positionGeometry).sub(drift).add(28).mod(14).sub(7);
  plankton.positionNode = center.add(positionGeometry);
  plankton.colorNode = vec3(0.48, 0.86, 0.88).mul(day.mul(0.56).add(lampPower).add(0.08));
  plankton.transparent = true;
  plankton.depthWrite = false;
  plankton.opacityNode = smoothstep(0.38, 1.3, distance).mul(float(1).sub(smoothstep(2, 6.8, distance)))
    .mul(smoothstep(0.01, 0.2, depth.sub(dot(positionWorld, up)))).mul(0.52);
  const particles = new InstancedMesh(new OctahedronGeometry(0.0048), plankton, 2100);
  const random = mulberry32(0x75dca);
  const matrix = new Matrix4();
  for (let i = 0; i < particles.count; i++) {
    particles.setMatrixAt(i, matrix.makeTranslation(random() * 14, random() * 14, random() * 14));
  }
  particles.visible = false;
  particles.frustumCulled = false;

  return {
    water, bottom, ceiling, habitat, particles,
    update(pos: Vec3, normal: Vec3, look: Vec3, time: number, eyeDepth: number) {
      depth.value = eyeDepth;
      forward.value.set(...look);
      up.value.set(...normal);
      sandOrigin.value.set(pos[0] % 25.6, pos[1] % 25.6, pos[2] % 25.6);
      drift.value.set((pos[0] - time * 0.081) % 14, (pos[1] + time * 0.047) % 14, (pos[2] - time * 0.025) % 14);
      phases.forEach((phase, i) => phase.value.set(...oceanPhase(pos, time, i)));
    },
    dispose() {
      noise.dispose();
      habitat.dispose();
      particles.geometry.dispose();
      plankton.dispose();
      particles.dispose();
      water.dispose();
      bottom.dispose();
      ceiling.dispose();
    },
  };
}
