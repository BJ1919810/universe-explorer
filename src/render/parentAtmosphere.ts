import { setSkyDepth } from './skyDepth.ts';
import {
  AdditiveBlending,
  BackSide,
  DataTexture,
  Mesh,
  MeshBasicNodeMaterial,
  Vector2,
  SRGBColorSpace,
  SphereGeometry,
  Vector3,
} from 'three/webgpu';
import {
  cameraProjectionMatrix,
  clamp,
  color,
  cross,
  dot,
  exp,
  float,
  fwidth,
  length,
  max,
  min,
  mix,
  modelViewMatrix,
  modelWorldMatrix,
  modelWorldMatrixInverse,
  mx_noise_float,
  normalize,
  normalView,
  normalWorld,
  positionGeometry,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  sin,
  smoothstep,
  texture,
  texture3D,
  uv,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { createCumulusTexture } from './clouds.ts';
import { orbitalWeather } from './orbitalWeather.ts';
import { resolveRingSpecForBody } from './planetaryRings.ts';
import { deriveSeed, type BodyDefinition } from '../universe/bodies.ts';

interface SharedHaloGeometry {
  readonly halo: SphereGeometry;
  readonly weather: ReturnType<typeof createCumulusTexture>;
  refs: number;
}

interface AtmospherePalette {
  readonly inner: number;
  readonly core: number;
  readonly outer: number;
  readonly nightRim: number;
}

interface ProxyState {
  readonly material: MeshBasicNodeMaterial;
  readonly halo?: Mesh<SphereGeometry, MeshBasicNodeMaterial>;
  readonly sharedHalo?: SharedHaloGeometry;
  readonly resolved: { value: number };
  readonly wind: { value: Vector2 };
  readonly radius: number;
  readonly ringShadow?: { value: number };
  readonly hasGlobeMap?: { value: number };
  readonly globeTexNode?: ReturnType<typeof texture>;
  readonly fallbackTex?: DataTexture;
  disposed: boolean;
}

let sharedHaloGeometry: SharedHaloGeometry | null = null;
const proxyStates = new WeakMap<Mesh, ProxyState>();

function acquireSharedHaloGeometry(): SharedHaloGeometry {
  if (sharedHaloGeometry === null) {
    sharedHaloGeometry = {
      halo: new SphereGeometry(1.32, 80, 48),
      weather: createCumulusTexture(),
      refs: 0,
    };
  }
  sharedHaloGeometry.refs++;
  return sharedHaloGeometry;
}

function releaseSharedHaloGeometry(shared: SharedHaloGeometry): void {
  shared.refs = Math.max(0, shared.refs - 1);
  if (shared.refs === 0 && sharedHaloGeometry === shared) {
    shared.halo.dispose();
    shared.weather.dispose();
    sharedHaloGeometry = null;
  }
}

export function planetHaloSharedRefCount(): number {
  return sharedHaloGeometry?.refs ?? 0;
}

function hasAtmosphericShell(body: BodyDefinition): boolean {
  return body.atmosphere !== null || body.kind === 'gasgiant';
}

function isCoolGasGiant(body: BodyDefinition): boolean {
  return (
    body.kind === 'gasgiant' &&
    body.id.startsWith('ue:sector:') &&
    deriveSeed(body.id, 'belts') % 3 === 0
  );
}

function resolveAtmospherePalette(body: BodyDefinition): AtmospherePalette {
  if (body.kind === 'gasgiant') {
    if (isCoolGasGiant(body)) {
      return {
        inner: 0x4ec6e8,
        core: 0xd4f7ff,
        outer: 0x1c5c8c,
        nightRim: 0x2a6696,
      };
    }
    return {
      inner: 0xe8cf96,
      core: 0xfff5db,
      outer: 0x8a6c3a,
      nightRim: 0x6b5634,
    };
  }

  switch (body.surfaceStyle) {
    case 'ice':
      return {
        inner: 0x7ce2ff,
        core: 0xe6fbff,
        outer: 0x2268a8,
        nightRim: 0x2b6e9e,
      };
    case 'martian':
      return {
        inner: 0xe68d55,
        core: 0xffdfc2,
        outer: 0x7a3418,
        nightRim: 0x5e3422,
      };
    case 'volcanic':
      return {
        inner: 0xe06030,
        core: 0xffc090,
        outer: 0x681c0c,
        nightRim: 0x542214,
      };
    case 'temperate':
    default:
      return {
        inner: 0x52d6ff,
        core: 0xd9f6ff,
        outer: 0x1652a8,
        nightRim: 0x2a66ad,
      };
  }
}

function createFallbackTexture(): DataTexture {
  const tex = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildBaseSurfaceNode(body: BodyDefinition, field?: SharedHaloGeometry['weather']) {
  if (body.kind === 'gasgiant' && field) {
    // Zonal jet structure with finer filaments embedded in the flow. The
    // same field becomes a turbulent polar cap when viewed along the axis.
    const seed = deriveSeed(body.id, 'belts');
    const saturn = body.id === 'sol:saturn';
    const cool = isCoolGasGiant(body);
    const p = normalize(positionLocal);
    const phase = uniform((seed % 1000) * 0.00628);
    const tex = (x: typeof p) => texture3D(field, x, 0);
    const curl = tex(p.mul(1.18).add(phase));
    const q = p.add(curl.xyz.sub(0.5).mul(0.046));
    const eddy = tex(q.mul(vec3(4.2, 8.8, 4.2)).add(phase));
    const y = p.y.add(curl.a.sub(0.5).mul(0.05)).add(eddy.a.sub(0.5).mul(0.016));
    const warp = q.add(eddy.xyz.sub(0.5).mul(0.012));
    const streak = tex(warp.mul(vec3(8, 54, 8)).add(phase));
    const vapour = tex(warp.mul(vec3(56, 196, 56)));
    const axis = y.add(streak.a.sub(0.5).mul(0.005));
    const pixel = length(fwidth(p));
    const resolved = float(1).sub(smoothstep(0.012, 0.065, pixel));
    const fine = float(1).sub(smoothstep(0.0018, 0.012, pixel));
    const filaments = streak.a.sub(0.5).mul(0.60).add(streak.g.sub(0.5).mul(0.28))
      .add(vapour.g.sub(0.5).mul(0.44).mul(fine));
    const bands = sin(axis.mul(27).add(phase)).mul(0.29)
      .add(sin(axis.mul(49).add(phase.mul(0.72))).mul(0.20))
      .add(sin(axis.mul(104)).mul(0.10))
      .add(sin(axis.mul(185).add(phase)).mul(0.065).mul(fine))
      .add(filaments).add(eddy.a.sub(0.5).mul(0.26));
    const polar = smoothstep(0.72, 0.97, p.y.abs());
    const vortex = curl.r.sub(0.42).mul(0.91).add(eddy.g.sub(0.46).mul(0.78)).add(filaments);
    const level = mix(bands, vortex, polar)
      .mul(resolved).sub(smoothstep(0.47, 1, p.y.abs()).mul(0.32));
    const shade = mix(
      color(cool ? 0x102b58 : saturn ? 0x807257 : 0x62291f),
      color(cool ? 0x3ca5bc : saturn ? 0xcfb995 : 0xc38e66),
      smoothstep(-0.79, -0.035, level),
    );
    return mix(shade, color(cool ? 0xb0e9eb : saturn ? 0xf1dfbd : 0xf5dfbc),
      smoothstep(-0.17, 0.56, level));
  }

  const baseHex =
    body.surfaceStyle === 'ice'
      ? 0x9ddef5
      : body.surfaceStyle === 'basalt'
        ? 0x665561
        : body.surfaceStyle === 'lunar'
          ? 0xbab6b1
          : body.surfaceStyle === 'martian'
            ? 0xd97848
            : body.seaLevel < 0
              ? 0xc9a66d
              : 0x468dd1;
  if (body.surfaceStyle === 'temperate' || !body.surfaceStyle) return color(baseHex);
  const p = normalize(positionLocal);
  const phase = uniform((deriveSeed(body.id, 'stone') % 1000) * 0.00628);
  const broad = mx_noise_float(p.mul(3.3).add(phase));
  const basins = mx_noise_float(p.mul(11).add(broad.mul(0.66)));
  const texture = mx_noise_float(p.mul(71).add(basins));
  const fine = float(1).sub(smoothstep(0.008, 0.05, length(fwidth(p))));
  const relief = broad.mul(0.29).add(basins.mul(0.26)).add(texture.mul(0.19).mul(fine));
  return color(baseHex).mul(relief.add(0.93).max(0.28));
}

/**
 * A unit sphere with explicit radiance, no second BRDF pass and an optional BackSide
 * atmospheric halo shell that requires zero post-processing.
 */
export function createPlanetProxy(
  body: BodyDefinition,
  toSun: Vector3,
  reversedDepth: boolean,
  ringBands?: DataTexture,
): Mesh {
  const hasAtmo = hasAtmosphericShell(body);
  const geometry = hasAtmo ? new SphereGeometry(1, 128, 80) : new SphereGeometry(1, 48, 32);
  const material = new MeshBasicNodeMaterial();
  const shared = hasAtmo ? acquireSharedHaloGeometry() : undefined;
  const baseRgb = buildBaseSurfaceNode(body, shared?.weather);

  // Reference the caller's Vector3 instance directly (mutated in-place per frame).
  const toSunNode = uniform(toSun);
  const resolved = uniform(0);
  const wind = uniform(new Vector2(1, 0));
  const nW = normalize(normalWorld);
  const sW = normalize(toSunNode);
  const mu = dot(nW, sW);

  if (!shared) {
    const cosine = mu.max(0);
    material.colorNode = baseRgb.mul(cosine.mul(1.2).add(0.006));

    const mesh = new Mesh(geometry, material);
    mesh.scale.setScalar(body.radius);
    mesh.frustumCulled = false;

    proxyStates.set(mesh, {
      material,
      resolved,
      wind, radius: body.radius,
      disposed: false,
    });
    return mesh;
  }

  const palette = resolveAtmospherePalette(body);
  const fallbackTex = createFallbackTexture();
  const sharedHalo = shared;
  // Sub-texel coast variation is body-fixed. Warp in 3D to keep the texture
  // seam continuous. Reduce longitude offsets at the poles.
  const unit = normalize(positionLocal);
  const detail = texture3D(sharedHalo.weather, unit.mul(19), 0).xy.sub(0.5);
  const chips = texture3D(sharedHalo.weather, unit.mul(72), 0).xy.sub(0.5);
  const shore = detail.add(chips.mul(0.42));
  const globeTexNode = texture(fallbackTex, uv().add(shore.mul(0.0038).mul(float(1).sub(unit.y.abs().pow(8)))));
  const hasGlobeMap = uniform(0);

  const p = unit;
  const temperate = body.kind !== 'gasgiant' && (!body.surfaceStyle || body.surfaceStyle === 'temperate');
  const oceanMask = globeTexNode.a;
  const view = normalize(positionWorld.negate());
  const ndotv = clamp(dot(normalize(normalView), normalize(positionViewDirection)), 0, 1);
  const grazing = float(1).sub(ndotv);
  const sunArc = smoothstep(-0.12, 0.76, mu);
  const diffuse = smoothstep(-0.22, 0.52, mu).mul(mu.max(0).sqrt().mul(1.10).add(0.14));
  let surface = baseRgb;
  if (temperate) {
    const axis = uniform(new Vector3(...(body.terrain?.spinAxis ?? [0, 1, 0])).normalize());
    const q = p.mul(wind.x).add(cross(axis, p).mul(wind.y))
      .add(axis.mul(dot(axis, p)).mul(float(1).sub(wind.x)));
    const weather = orbitalWeather(sharedHalo.weather, q.mul(uniform(body.radius)));
    const mapped = mix(baseRgb, globeTexNode.rgb.mul(shore.x.mul(0.38).add(1.03)), hasGlobeMap);
    const sea = mix(float(0.5), oceanMask, hasGlobeMap);
    const half = sW.add(view);
    const glint = clamp(dot(nW, half.div(length(half).max(0.00001))), 0, 1);
    const reflection = vec3(0.29, 0.91, 1.0).mul(pow(glint, 17).mul(0.33).add(pow(glint, 128).mul(0.56)))
      .mul(sea).mul(smoothstep(0, 0.18, mu));
    const depth = mix(vec3(0.64, 1.10, 1.05), vec3(0.54, 1.37, 1.49), sea);
    surface = mix(mapped.mul(depth).add(reflection), weather.tint, weather.cover.mul(resolved));
  }

  // Twilight follows terrain and clouds. A dark hemisphere has no luminous
  // blue outline. Only the illuminated tangent has a broad scattering tail.
  const term = smoothstep(-0.31, 0.14, mu).mul(float(1).sub(smoothstep(0.05, 0.47, mu)));
  const twilight = color(palette.inner).mul(term).mul(0.026);
  const giant = body.kind === 'gasgiant';
  const thin = pow(grazing, giant ? 9.0 : 4.4).mul(giant ? 0.61 : 1.74);
  const scatter = color(palette.inner).mul(pow(grazing, giant ? 5.4 : 2.4)).mul(giant ? 0.30 : 0.98)
    .add(color(palette.core).mul(thin)).mul(sunArc);
  const night = color(palette.nightRim).mul(pow(grazing, 6)).mul(0.012)
    .add(vec3(0.00055, 0.0011, 0.0028));
  // Trace the ray from the cloud tops towards the sun in planet-radius
  // units. Only the planet currently wearing the shared annulus can cast
  // its shadow. Avoid a singularity at equinox or on the nightside.
  const rings = ringBands && giant ? resolveRingSpecForBody(body) : null;
  const ringShadow = uniform(0);
  let illumination = diffuse;
  if (rings && ringBands) {
    const pole = normalize(modelWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz);
    const inc = dot(pole, sW);
    const ray = dot(pole, nW).negate().mul(inc).div(inc.mul(inc).max(1e-6));
    const span = rings.outerRadius - rings.innerRadius;
    const u = length(nW.add(sW.mul(ray))).mul(body.radius / span).sub(rings.innerRadius / span);
    const tau = texture(ringBands, vec2(u, 0.5)).a.mul(2.5);
    const mask = smoothstep(0.001, 0.022, inc.abs()).mul(smoothstep(0, 0.035, ray))
      .mul(smoothstep(0, 0.012, u)).mul(float(1).sub(smoothstep(0.988, 1, u)));
    const blocked = float(1).sub(exp(tau.negate().div(inc.abs().max(0.06))));
    illumination = diffuse.mul(float(1).sub(blocked.mul(mask).mul(ringShadow).mul(resolved).mul(0.78)));
  }
  material.colorNode = surface.mul(illumination.add(0.0016)).add(night).add(twilight)
    .add(scatter.mul(resolved));

  const mesh = new Mesh(geometry, material);
  mesh.scale.setScalar(body.radius);
  mesh.frustumCulled = false;

  // Outer BackSide atmospheric halo shell (analytic ray-to-unit-sphere closest approach).
  const shell = new MeshBasicNodeMaterial();
  const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(positionGeometry, 1)));
  // Keep halo strictly behind the opaque planet sphere even when camera.near is 0.025 m on the ground.
  shell.vertexNode = reversedDepth
    ? vec4(clip.x, clip.y, max(clip.z, clip.w.mul(1e-9)), clip.w)
    : vec4(clip.x, clip.y, min(clip.z, clip.w.mul(0.999999)), clip.w);

  setSkyDepth(shell, reversedDepth);

  const eye = modelWorldMatrixInverse.mul(vec4(0, 0, 0, 1)).xyz;
  const ray = normalize(positionLocal.sub(eye));
  const along = dot(eye, ray);
  const nearest = eye.sub(ray.mul(along.min(0)));
  const rLimb = length(nearest);
  const safeLimb = nearest.div(max(rLimb, float(1e-4)));
  const h = rLimb.sub(1).max(0).mul(giant ? 3.9 : 1);
  // Analytically zero out the interior of the unit sphere disc so the transparent BackSide halo
  // can NEVER draw a white cone or singularity over the planet regardless of depth precision.
  const outside = smoothstep(0.992, 1.004, rLimb);
  const world = modelWorldMatrix.mul(vec4(safeLimb, 0)).xyz;
  const worldLimb = world.div(length(world).max(1e-6));
  const limbSun = dot(worldLimb, sW);
  const sunPhase = smoothstep(-0.12, 0.82, limbSun);
  const innerBand = exp(h.mul(-62)).mul(0.92);
  const midBand = exp(h.mul(-18)).mul(0.19);
  const outerBand = exp(h.mul(-7.6)).mul(0.066);
  const edgeFade = float(1).sub(smoothstep(0.18, 0.31, h));
  const outward = float(1).sub(smoothstep(0, 0.45, along));

  const haloTint = mix(
    color(palette.core),
    mix(color(palette.inner), color(palette.outer), smoothstep(0.054, 0.24, h)),
    smoothstep(0.001, 0.052, h),
  );

  shell.colorNode = haloTint
    .mul(innerBand.add(midBand).add(outerBand))
    .mul(edgeFade).mul(giant ? 0.53 : 1)
    .mul(outward)
    .mul(outside)
    .mul(sunPhase.mul(sunPhase).mul(0.72).add(sunPhase.mul(0.28)).add(0.0012))
    .mul(resolved);
  shell.side = BackSide;
  shell.transparent = true;
  shell.blending = AdditiveBlending;
  shell.depthTest = true;
  shell.depthWrite = false;

  const halo = new Mesh(sharedHalo.halo, shell);
  halo.frustumCulled = false;
  halo.renderOrder = -7;
  halo.visible = false;
  mesh.add(halo);

  proxyStates.set(mesh, {
    material,
    halo,
    sharedHalo,
    ringShadow,
    resolved,
    wind, radius: body.radius,
    hasGlobeMap,
    globeTexNode,
    fallbackTex,
    disposed: false,
  });
  return mesh;
}

/** Bind or clear the worker-generated equirectangular globe texture on a planet proxy. */
export function applyParentGlobeMap(
  mesh: Mesh,
  map: DataTexture | null,
  _body?: BodyDefinition,
): void {
  const state = proxyStates.get(mesh);
  if (!state || state.disposed || !state.globeTexNode || !state.hasGlobeMap || !state.fallbackTex) {
    return;
  }
  state.globeTexNode.value = map ?? state.fallbackTex;
  state.hasGlobeMap.value = map ? 1 : 0;
}

/** Only the best resolved ring system owns the current radial texture. */
export function setRingShadow(mesh: Mesh, active: boolean): void {
  const shadow = proxyStates.get(mesh)?.ringShadow;
  if (shadow) shadow.value = active ? 1 : 0;
}

/** Update per-frame apparent-size fade and cloud drift on a planet proxy. */
export function updatePlanetProxy(mesh: Mesh, pixels: number, time: number): void {
  const state = proxyStates.get(mesh);
  if (!state || state.disposed) return;
  const angle = -22 * time / Math.max(100000, state.radius);
  state.wind.value.set(Math.cos(angle), Math.sin(angle));
  const t = Math.max(0, Math.min(1, (pixels - 8) / 20));
  state.resolved.value = t * t * (3 - 2 * t);
  if (state.halo) {
    state.halo.visible = t > 0;
  }
}

/** Dispose a planet proxy, its fallback texture, halo material, and shared halo ref. Safe to call repeatedly. */
export function disposePlanetProxy(mesh: Mesh): void {
  const state = proxyStates.get(mesh);
  if (!state) return;
  if (state.disposed) return;
  state.disposed = true;
  state.fallbackTex?.dispose();
  mesh.geometry.dispose();
  state.material.dispose();
  if (state.halo) {
    state.halo.material.dispose();
  }
  if (state.sharedHalo) {
    releaseSharedHaloGeometry(state.sharedHalo);
  }
  proxyStates.delete(mesh);
}
