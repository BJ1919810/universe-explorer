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
  readonly stellarTint: { value: Vector3 };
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
        inner: 0x56d4ec,
        core: 0xe2fbff,
        outer: 0x166f96,
        nightRim: 0x1e4f86,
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
        inner: 0x3b96f2,
        core: 0xdaf0ff,
        outer: 0x164ea8,
        nightRim: 0x1f4c8f,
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

  if (body.surfaceStyle === 'lunar') {
    const p = normalize(positionLocal);
    const phase = uniform((deriveSeed(body.id, 'stone') % 1000) * 0.00628);
    const broad = mx_noise_float(p.mul(3.1).add(phase));
    const basins = mx_noise_float(p.mul(9.5).add(broad.mul(0.70)));
    const craters = mx_noise_float(p.mul(34.0).add(basins.mul(0.65)));
    const fine = float(1).sub(smoothstep(0.008, 0.05, length(fwidth(p))));
    const mariaMask = smoothstep(-0.22, 0.34, broad.mul(0.78).add(basins.mul(0.42)));
    const mariaCol = vec3(0.36, 0.56, 0.72);
    const highlandCol = vec3(0.84, 1.08, 1.14);
    const ejecta = smoothstep(0.28, 0.62, craters.mul(fine)).mul(0.16);
    return mix(mariaCol, highlandCol, mariaMask).add(vec3(0.88, 1.06, 1.12).mul(ejecta));
  }
  if (body.surfaceStyle === 'volcanic') {
    const p = normalize(positionLocal);
    const phase = uniform((deriveSeed(body.id, 'lava') % 1000) * 0.00628);
    const warp = mx_noise_float(p.mul(12).add(phase));
    const ridge = mx_noise_float(p.mul(22).add(warp.mul(0.8))).abs();
    const vein = float(1).sub(smoothstep(0.015, 0.095, ridge));
    const crust = mix(color(0x161215), color(0x362b2c), smoothstep(-0.35, 0.45, mx_noise_float(p.mul(4.5).add(phase))));
    return mix(crust, color(0xf05c18), vein.mul(0.75));
  }
  if (body.surfaceStyle === 'temperate' || !body.surfaceStyle) {
    // Realistic fallback before the 192x96 globe preview arrives (dark ocean + muted continents, never flat cyan).
    const p = normalize(positionLocal);
    const phase = uniform((deriveSeed(body.id, 'continents') % 1000) * 0.00628);
    const cont = mx_noise_float(p.mul(2.1).add(phase))
      .add(mx_noise_float(p.mul(5.2).sub(phase)).mul(0.45));
    const land = smoothstep(0.02, 0.22, cont);
    const ocean = color(0x0c3160);
    const biome = mix(color(0x3a6b48), color(0x9b8d63), smoothstep(0.15, 0.55, mx_noise_float(p.mul(4.3).add(phase))));
    return mix(ocean, biome, land);
  }
  const baseHex =
    body.surfaceStyle === 'ice'
      ? 0x9ddef5
      : body.surfaceStyle === 'basalt'
        ? 0x665561
        : body.surfaceStyle === 'martian'
          ? 0xb8663d
          : body.seaLevel < 0
            ? 0xc9a66d
            : 0x0c3160;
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
  const shared = hasAtmo && body.surfaceStyle !== 'lunar' ? acquireSharedHaloGeometry() : undefined;
  const baseRgb = buildBaseSurfaceNode(body, shared?.weather);

  // Reference the caller's Vector3 instance directly (mutated in-place per frame).
  const toSunNode = uniform(toSun);
  const resolved = uniform(0);
  const wind = uniform(new Vector2(1, 0));
  const stellarTint = uniform(new Vector3(1, 1, 1));
  const nW = normalize(normalWorld);
  const sW = normalize(toSunNode);
  const mu = dot(nW, sW);

  if (!shared) {
    if (body.surfaceStyle === 'lunar') {
      const litPhase = smoothstep(-0.14, 0.28, mu).mul(mu.max(0).pow(0.42).mul(0.86).add(0.14));
      const ndotv = clamp(dot(normalize(normalView), normalize(positionViewDirection)), 0, 1);
      const limb = pow(float(1).sub(ndotv), float(3.2));
      const moonTint = mix(stellarTint, vec3(1), 0.92);
      const lunarRim = vec3(0.32, 0.92, 1.16).mul(limb).mul(smoothstep(-0.10, 0.45, mu)).mul(resolved);
      const earthshine = vec3(0.012, 0.022, 0.042).mul(float(1).sub(litPhase)).mul(resolved);
      material.colorNode = baseRgb.mul(moonTint).mul(litPhase.mul(2.65)).add(lunarRim).add(earthshine);
    } else {
      const cosine = mu.max(0);
      material.colorNode = baseRgb.mul(stellarTint).mul(cosine.mul(1.2).add(0.006));
    }

    const mesh = new Mesh(geometry, material);
    mesh.scale.setScalar(body.radius);
    mesh.frustumCulled = false;

    proxyStates.set(mesh, {
      material,
      resolved,
      wind, stellarTint, radius: body.radius,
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
  const giant = body.kind === 'gasgiant';
  const temperate = !giant && (!body.surfaceStyle || body.surfaceStyle === 'temperate');
  const hasAlienClouds = !giant && !!body.atmosphere && (
    body.surfaceStyle === 'volcanic' || body.surfaceStyle === 'martian' || body.surfaceStyle === 'ice'
  );
  const oceanMask = globeTexNode.a;
  const view = normalize(positionWorld.negate());
  const ndotv = clamp(dot(normalize(normalView), normalize(positionViewDirection)), 0, 1);
  const grazing = float(1).sub(ndotv);
  const sunArc = smoothstep(-0.12, 0.76, mu);
  const diffuse = smoothstep(-0.18, 0.42, mu).mul(mu.max(0).pow(0.72).mul(1.08).add(0.06));
  const cloudLimbFade = smoothstep(0, 0.16, ndotv);
  let surface = mix(baseRgb, globeTexNode.rgb, hasGlobeMap);
  if (temperate) {
    const axis = uniform(new Vector3(...(body.terrain?.spinAxis ?? [0, 1, 0])).normalize());
    const q = p.mul(wind.x).add(cross(axis, p).mul(wind.y))
      .add(axis.mul(dot(axis, p)).mul(float(1).sub(wind.x)));
    const weather = orbitalWeather(sharedHalo.weather, q.mul(uniform(body.radius)));
    const mapped = mix(baseRgb, globeTexNode.rgb.mul(shore.x.mul(0.08).add(0.98)), hasGlobeMap);
    const sea = oceanMask.mul(hasGlobeMap);
    const half = sW.add(view);
    const glint = clamp(dot(nW, half.div(length(half).max(0.00001))), 0, 1);
    const reflection = vec3(0.96, 0.98, 1.0).mul(stellarTint)
      .mul(pow(glint, 32).mul(0.18).add(pow(glint, 160).mul(0.48)))
      .mul(sea).mul(smoothstep(0, 0.18, mu));
    const depth = mix(vec3(0.95, 0.98, 0.96), vec3(0.76, 0.92, 1.04), sea);
    surface = mix(mapped.mul(depth).add(reflection), weather.tint, weather.cover.mul(cloudLimbFade).mul(resolved));
  } else if (hasAlienClouds) {
    const axis = uniform(new Vector3(...(body.terrain?.spinAxis ?? [0, 1, 0])).normalize());
    const q = p.mul(wind.x).add(cross(axis, p).mul(wind.y))
      .add(axis.mul(dot(axis, p)).mul(float(1).sub(wind.x)));
    const weather = orbitalWeather(sharedHalo.weather, q.mul(uniform(body.radius)));
    const alienDensity = body.surfaceStyle === 'volcanic' ? 0.30 : body.surfaceStyle === 'martian' ? 0.28 : 0.18;
    const alienTint = body.surfaceStyle === 'volcanic'
      ? color(0xd8a892)
      : body.surfaceStyle === 'martian'
        ? color(0xe8b896)
        : color(0xcceeff);
    surface = mix(surface, weather.tint.mul(alienTint), weather.cover.mul(alienDensity).mul(cloudLimbFade).mul(resolved));
  }

  // Twilight follows terrain and clouds. Keep the in-disc Fresnel rim crisp and tight
  // so continents remain rich and unwashed while preserving MoonlitRidge crescent brightness.
  const term = smoothstep(-0.31, 0.14, mu).mul(float(1).sub(smoothstep(0.05, 0.47, mu)));
  const twilight = color(palette.inner).mul(term).mul(0.022);
  const thin = pow(grazing, giant ? 9.0 : 9.5).mul(giant ? 0.61 : 1.15);
  const scatter = color(palette.inner).mul(pow(grazing, giant ? 5.4 : 4.6)).mul(giant ? 0.30 : 0.48)
    .add(color(palette.core).mul(thin)).mul(sunArc).mul(stellarTint);
  // 暗面保留极淡深靛深度与轮廓，不硬切成纯黑圆盘（严格局限于盘面，不污染深空）
  const night = color(palette.nightRim).mul(pow(grazing, 6)).mul(0.022)
    .add(vec3(0.0012, 0.0022, 0.0052));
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
  material.colorNode = surface.mul(stellarTint).mul(illumination.add(0.0016)).add(night).add(twilight)
    .add(scatter.mul(resolved));

  const mesh = new Mesh(geometry, material);
  mesh.scale.setScalar(body.radius);
  mesh.frustumCulled = false;

  // Outer BackSide atmospheric halo shell (scaled from real body.atmosphere thickness & Rayleigh density).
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
  const atmoRatio = (body.atmosphere?.height ?? 100_000) / Math.max(1, body.radius);
  const atmoScale = giant ? 4.6 : Math.max(2.8, Math.min(12.0, 0.065 / Math.max(0.004, atmoRatio)));
  const rayleighGain = giant
    ? 0.53
    : Math.max(0.22, Math.min(1.15, (body.atmosphere?.rayleigh[2] ?? 22.4e-6) / 22.4e-6));
  const h = rLimb.sub(1).max(0).mul(atmoScale);
  // Analytically zero out the interior of the unit sphere disc so the transparent BackSide halo
  // can NEVER draw a white cone or singularity over the planet regardless of depth precision.
  const outside = smoothstep(0.992, 1.004, rLimb);
  const world = modelWorldMatrix.mul(vec4(safeLimb, 0)).xyz;
  const worldLimb = world.div(length(world).max(1e-6));
  const limbSun = dot(worldLimb, sW);
  const sunPhase = smoothstep(-0.24, 0.78, limbSun);
  const innerBand = exp(h.mul(-44)).mul(0.98);
  const midBand = exp(h.mul(-11)).mul(0.26);
  const outerBand = exp(h.mul(-4.8)).mul(0.095);
  const edgeFade = float(1).sub(smoothstep(0.24, 0.40, h));
  const outward = float(1).sub(smoothstep(0, 0.45, along));

  const haloTint = mix(
    color(palette.core),
    mix(color(palette.inner), color(palette.outer), smoothstep(0.054, 0.24, h)),
    smoothstep(0.001, 0.052, h),
  );

  shell.colorNode = haloTint
    .mul(stellarTint)
    .mul(innerBand.add(midBand).add(outerBand))
    .mul(edgeFade).mul(rayleighGain)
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
    wind, stellarTint, radius: body.radius,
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

/** Update per-frame apparent-size fade, starlight tint, and cloud drift on a planet proxy. */
export function updatePlanetProxy(
  mesh: Mesh,
  pixels: number,
  time: number,
  stellarTint?: readonly [number, number, number],
): void {
  const state = proxyStates.get(mesh);
  if (!state || state.disposed) return;
  if (stellarTint) state.stellarTint.value.set(stellarTint[0], stellarTint[1], stellarTint[2]);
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
