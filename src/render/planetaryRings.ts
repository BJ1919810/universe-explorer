/**
 * 真实可穿越行星环系统（WebGPU + WebGL2 双端兼容，纯 three/tsl 节点材质，零 GLSL 字符串）。
 *
 * 两层协同视觉：
 *  1) 远景/中景双面光学环片（`discMesh`）：
 *     - 程序化同心冰晶密度带（C 环、主 B 环、卡西尼环缝、A 环、恩克环缝与外缘 F 环微带）；
 *     - 太阳前向/背光双相散射（透光环背与冲日效应）与半透明环面透射；
 *     - 行星球体精确解析本影/半影投射遮蔽（ray-sphere shadow）；
 *     - 相机近距穿行时平滑淡出最近 120–2200 m 环片，避免近裁剪穿插，远端环弧依然绵延至天际。
 *  2) 进环近景可穿越 3D 碎冰/陨石颗粒带（`debrisMesh: InstancedMesh`）：
 *     - 全部大尺度位置均在 float64 中投影到环面局部正交基并对周期盒取模，
 *       仅将 [0, CELL_XZ) 小范围模坐标与环面法向相对偏移传入 GPU uniform，绝不将 1e8 m 坐标写入 float32 矩阵；
 *     - 仅当相机接近环平面且处于内外环半径区间时平滑渐现，并随卡西尼环缝/各密度带稀疏调制；
 *     - 接收太阳方向光与行星本影遮蔽，独立 GPU 翻滚，单次 Draw Call。
 */

import {
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  Quaternion,
  Vector3,
  type Object3D,
} from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  cos,
  cross as crossNode,
  dot as dotNode,
  float,
  length as lengthNode,
  max,
  mix,
  mx_noise_float,
  texture,
  varying,
  normalize as normalizeNode,
  normalGeometry,
  positionGeometry,
  positionWorld,
  renderGroup,
  sin,
  smoothstep,
  sqrt,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import { mulberry32 } from '../core/hash.ts';
import { cross, dot, length, normalize, sub, type Vec3 } from '../core/vec3.ts';
import { deriveSeed } from '../universe/bodies.ts';
import { SATURN_RING_SPEC, type PlanetaryRingSpec } from '../universe/solar.ts';

export type { PlanetaryRingSpec };

export interface PlanetaryRingUpdateOptions {
  /** 环面法向（默认 [0, 1, 0]，即天体固定系赤道面；作代理球时传入变换后的自转轴）。 */
  readonly ringNormal?: Vec3;
  /** 可选视觉中心（如经 apparentDisc 深度压缩后的代理中心，不传则使用 planetCenter - cameraPos）。 */
  readonly renderCenter?: Vec3;
  /** 可选视尺度倍率（如 apparentDisc 缩放因子 depth / dist，默认 1）。 */
  readonly apparentScale?: number;
  /** 外部全局可见度系数（如水下隐藏或总开关关闭时传 0）。 */
  readonly visibilityScale?: number;
  /** 可选恒星色温染色（RGB，默认白色 [1, 1, 1]）。 */
  readonly stellarTint?: readonly [number, number, number];
}

export interface RingProximity {
  readonly radialDistance: number;
  readonly planeDistance: number;
  readonly signedPlaneOffset: number;
  readonly inRadialBand: boolean;
  readonly nearPlane: boolean;
  readonly radialWeight: number;
  readonly planeWeight: number;
  readonly activation: number;
  readonly localDensity: number;
}

export interface PlanetaryRingDiagnostics {
  readonly visible: boolean;
  readonly discVisible: boolean;
  readonly particlesVisible: boolean;
  readonly activeParticles: number;
  readonly particleActivation: number;
  readonly inRingRadialBand: boolean;
  readonly nearRingPlane: boolean;
  readonly radialDistance: number;
  readonly planeDistance: number;
  readonly shadowFactor: number;
  readonly inUmbra: boolean;
  readonly densityAtCamera: number;
  readonly disposed: boolean;
}

const DEBRIS_CELL_XZ = 240;
const DEBRIS_COUNT = 1200;
const RADIAL_SEGMENTS = 3;
const THETA_SEGMENTS = 384;
const PROFILE_WIDTH = 2048;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

const smoothstepJs = (edge0: number, edge1: number, x: number): number => {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/**
 * 行星球体对环面上某点的精确解析本影/半影遮蔽系数。
 * @param pointInPlanetFrame 环面点相对行星中心的坐标（米，与 sunDir 同坐标系）。
 * @param sunDir 指向太阳的单位方向向量。
 * @param planetRadius 行星半径（米）。
 * @returns 0 = 完全落入本影，1 = 完全受日光照射，(0, 1) = 半影过渡区。
 */
export function computeRingShadow(
  pointInPlanetFrame: Vec3,
  sunDir: Vec3,
  planetRadius: number,
): number {
  if (planetRadius <= 0) return 1;
  const s = normalize(sunDir);
  const proj = dot(pointInPlanetFrame, s);
  if (proj >= 0) return 1;
  const r2 = dot(pointInPlanetFrame, pointInPlanetFrame);
  const perpSq = Math.max(0, r2 - proj * proj);
  const perp = Math.sqrt(perpSq);
  const penumbra = Math.max(1, planetRadius * 0.018);
  const umbraMask = smoothstepJs(planetRadius - penumbra, planetRadius + penumbra, perp);
  const antiSunFade = smoothstepJs(0, planetRadius * 0.04, -proj);
  return 1 - (1 - umbraMask) * antiSunFade;
}

/**
 * 采样行星环在指定径向距离处的冰晶光学/颗粒相对密度 [0..1]。
 * 对齐光学环片着色的同心带、卡西尼环缝与恩克环缝分布。
 */
export function sampleRingBandDensity(radius: number, spec: PlanetaryRingSpec): number {
  const span = spec.outerRadius - spec.innerRadius;
  if (span <= 0 || radius < spec.innerRadius || radius > spec.outerRadius) return 0;

  const t = clamp01((radius - spec.innerRadius) / span);
  const innerFade = smoothstepJs(0, 0.025, t);
  const outerFade = 1 - smoothstepJs(0.965, 1, t);

  const cStart = clamp01((spec.cassiniInner - spec.innerRadius) / span);
  const cEnd = clamp01((spec.cassiniOuter - spec.innerRadius) / span);

  // C 环（内侧半透）→ B 环（最亮最密）→ 卡西尼环缝 → A 环 → 外缘 F 环细带
  const bRamp = smoothstepJs(0.22, 0.30, t);
  let baseProfile = 0.24 + 0.72 * bRamp;
  const aZone = smoothstepJs(cEnd - 0.01, cEnd + 0.025, t);
  baseProfile = baseProfile * (1 - aZone) + 0.58 * aZone;

  // F 环外缘细带
  const fRingCenter = 0.982;
  const fRing = Math.exp(-Math.pow((t - fRingCenter) / 0.008, 2)) * 0.42;

  // 卡西尼环缝锐利压低密度
  const gapMargin = Math.max(0.005, (cEnd - cStart) * 0.22);
  const inCassini = smoothstepJs(cStart - gapMargin, cStart + gapMargin * 0.5, t) *
    (1 - smoothstepJs(cEnd - gapMargin * 0.5, cEnd + gapMargin, t));
  const cassiniMask = 1 - inCassini * 0.95;

  // 恩克环缝（若存在）
  let enckeMask = 1;
  if (spec.enckeRadius !== undefined && spec.enckeRadius > spec.cassiniOuter && spec.enckeRadius < spec.outerRadius) {
    const eT = clamp01((spec.enckeRadius - spec.innerRadius) / span);
    const enckeGap = Math.exp(-Math.pow((t - eT) / 0.0055, 2));
    enckeMask = 1 - enckeGap * 0.78;
  }

  // 程序化同心细环纹（与 TSL 保持同相结构）
  const phase = (spec.seed % 997) * 0.013;
  const ringlets = 0.84 + 0.10 * Math.sin(t * 88 + phase) + 0.06 * Math.sin(t * 214 + phase * 1.7);

  return clamp01((baseProfile * ringlets + fRing) * cassiniMask * enckeMask * innerFade * outerFade);
}

/**
 * 评估相机相对行星环的接近度，用于平滑激活/隐藏进环 3D 颗粒。
 */
export function evaluateRingProximity(
  relCam: Vec3,
  ringNormal: Vec3,
  spec: PlanetaryRingSpec,
): RingProximity {
  const n = normalize(ringNormal);
  const signedPlaneOffset = dot(relCam, n);
  const planeDistance = Math.abs(signedPlaneOffset);
  const rSq = Math.max(0, dot(relCam, relCam) - signedPlaneOffset * signedPlaneOffset);
  const radialDistance = Math.sqrt(rSq);

  const margin = Math.max(250_000, (spec.outerRadius - spec.innerRadius) * 0.04);
  const inRadialBand = radialDistance >= spec.innerRadius && radialDistance <= spec.outerRadius;
  const radialWeight =
    smoothstepJs(spec.innerRadius - margin, spec.innerRadius + margin * 0.4, radialDistance) *
    (1 - smoothstepJs(spec.outerRadius - margin * 0.4, spec.outerRadius + margin, radialDistance));

  const thick = Math.max(80, spec.thicknessMeters);
  const nearPlane = planeDistance <= thick * 3.2;
  const planeWeight = 1 - smoothstepJs(thick * 0.75, thick * 3.2, planeDistance);

  const localDensity = sampleRingBandDensity(radialDistance, spec);
  // 即使在卡西尼环缝内也保留极稀疏漂浮微砾（至少 0.14 激活基线），避免跨缝时颗粒瞬断
  const densityGain = 0.14 + 0.86 * localDensity;
  const activation = clamp01(radialWeight * planeWeight * densityGain * clamp01(spec.particleDensity));

  return {
    radialDistance,
    planeDistance,
    signedPlaneOffset,
    inRadialBand,
    nearPlane,
    radialWeight,
    planeWeight,
    activation,
    localDensity,
  };
}

/**
 * 根据天体定义解析物理或程序化环系参数；非带环行星返回 null。
 */
export function resolveRingSpecForBody(body: {
  readonly id: string;
  readonly kind: string;
  readonly radius: number;
  readonly axialTiltRad?: number;
  readonly rings?: PlanetaryRingSpec | null;
}): PlanetaryRingSpec | null {
  if (body.rings !== undefined) return body.rings;
  if (body.kind !== 'gasgiant') return null;

  // 太阳系真实土星兜底（复用 solar.ts 单一物理数据源）
  if (body.id === 'sol:saturn') return SATURN_RING_SPEC;
  // 太阳系木星无显著可见主环
  if (body.id === 'sol:jupiter') return null;

  // 程序化气态巨行星：按确定性种子决定约 45% 带壮观行星环
  const seed = deriveSeed(body.id, 'rings');
  const rng = mulberry32(seed);
  if (rng() > 0.45) return null;

  const r = body.radius;
  const innerMult = 1.24 + rng() * 0.18;
  const outerMult = 2.15 + rng() * 0.48;
  const cassiniFrac = 0.62 + rng() * 0.12;
  const cassiniWidth = 0.045 + rng() * 0.03;
  const innerRadius = r * innerMult;
  const outerRadius = r * outerMult;
  const span = outerRadius - innerRadius;
  const coolPalette = rng() < 0.42;

  return {
    innerRadius,
    outerRadius,
    tiltRad: body.axialTiltRad ?? 0.28,
    cassiniInner: innerRadius + span * cassiniFrac,
    cassiniOuter: innerRadius + span * (cassiniFrac + cassiniWidth),
    enckeRadius: innerRadius + span * (0.86 + rng() * 0.05),
    innerColor: coolPalette ? 0x6f8ea8 : 0x9e8873,
    outerColor: coolPalette ? 0xcbe8f6 : 0xe9dbc4,
    opacity: 0.78 + rng() * 0.18,
    particleDensity: 0.85 + rng() * 0.3,
    thicknessMeters: Math.max(320, Math.min(720, r * 0.000012)),
    seed,
  };
}

/**
 * Material and cast shadow use the same filtered, body-fixed radial profile.
 * R is the density also used by the ice field. G models fine variations in
 * albedo. B is the pale ice fraction. A stores normal optical depth / 2.5.
 * The hardware averages narrow lanes with distance via the mip chain.
 */
function bakeRingBands(profile: DataTexture, spec: PlanetaryRingSpec): void {
  const pixels = profile.image.data;
  if (!(pixels instanceof Uint8Array)) throw new Error('Ring profile requires an RGBA8 buffer');
  const span = spec.outerRadius - spec.innerRadius;
  const phase = (spec.seed % 997) * 0.013;
  const outer = (spec.cassiniOuter - spec.innerRadius) / span;
  for (let i = 0; i < PROFILE_WIDTH; i++) {
    const t = (i + 0.5) / PROFILE_WIDTH;
    const density = sampleRingBandDensity(spec.innerRadius + span * t, spec);
    const ripple = Math.sin(87 * t + phase) + Math.sin(37 * t + 2.9 * phase) * 0.56;
    const grain = 0.23 * Math.sin(585 * t + ripple * 1.14)
      + 0.18 * Math.sin(1381 * t + 3.7 * ripple)
      + 0.14 * Math.sin(2427 * t + 5.4 * ripple);
    const a = smoothstepJs(outer, outer + 0.05, t);
    const b = smoothstepJs(0.20, 0.32, t) * (1 - a);
    const ray = Math.pow(Math.max(0, Math.sin(313 * t + ripple)), 14);
    const ice = 0.15 + 0.6 * b + 0.46 * a + 0.092 * ripple + 0.24 * grain;
    const albedo = 0.29 + 0.40 * density + 0.41 * grain - 0.14 * ray + 0.028 * ripple;
    const tau = density * (0.26 + 2.10 * density) * spec.opacity * (1 + 0.26 * grain);
    pixels[i * 4] = Math.round(255 * density);
    pixels[i * 4 + 1] = Math.round(255 * clamp01(albedo));
    pixels[i * 4 + 2] = Math.round(255 * clamp01(ice));
    pixels[i * 4 + 3] = Math.round(255 * clamp01(tau / 2.5));
  }
  profile.needsUpdate = true;
}

function createUnitAnnulusGeometry(): BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let ir = 0; ir <= RADIAL_SEGMENTS; ir++) {
    const u = ir / RADIAL_SEGMENTS;
    for (let it = 0; it <= THETA_SEGMENTS; it++) {
      const v = it / THETA_SEGMENTS;
      const theta = v * Math.PI * 2;
      positions.push(Math.cos(theta), 0, Math.sin(theta));
      uvs.push(u, v);
    }
  }

  const stride = THETA_SEGMENTS + 1;
  for (let ir = 0; ir < RADIAL_SEGMENTS; ir++) {
    for (let it = 0; it < THETA_SEGMENTS; it++) {
      const a = ir * stride + it;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function createFacetedDebrisGeometry(): BufferGeometry {
  const base = new IcosahedronGeometry(1, 1);
  const pos = base.getAttribute('position');
  const rng = mulberry32(0x9a41e3);
  // 对二十面体顶点做确定性微扰与略微压扁，使其呈真实碎冰/陨石棱角感
  const vertMap = new Map<string, [number, number, number]>();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
    let warped = vertMap.get(key);
    if (!warped) {
      const jitter = 0.85 + rng() * 0.28;
      warped = [x * jitter + 0.14 * z, Math.min(y * jitter, 0.74 - 0.26 * x), z * jitter];
      vertMap.set(key, warped);
    }
    pos.setXYZ(i, warped[0], warped[1], warped[2]);
  }
  pos.needsUpdate = true;
  base.computeVertexNormals();
  const normal = base.getAttribute('normal');
  const n = new Vector3(), radial = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    radial.fromBufferAttribute(pos, i).normalize();
    n.fromBufferAttribute(normal, i).lerp(radial, 0.31).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  return base;
}

function computeRingPlaneBasis(ringNormal: Vec3): { u: Vec3; n: Vec3; v: Vec3 } {
  const n = normalize(ringNormal);
  const ref: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = normalize(cross(ref, n));
  // Matrix4.makeBasis takes columns X,Y,Z. A reflection cannot be
  // represented by a quaternion and corrupts the tilt of remote rings.
  const v = normalize(cross(u, n));
  return { u, n, v };
}

export class PlanetaryRingSystem {
  readonly discMesh: Mesh<BufferGeometry, MeshBasicNodeMaterial>;
  readonly debrisMesh: InstancedMesh<BufferGeometry, MeshBasicNodeMaterial>;

  private readonly discGeo: BufferGeometry;
  private readonly discMat: MeshBasicNodeMaterial;
  private readonly debrisGeo: BufferGeometry;
  private readonly debrisMat: MeshBasicNodeMaterial;

  // 光学环片 uniforms
  private readonly innerRatioU = uniform(0.53).setGroup(renderGroup);
  private readonly planetRatioU = uniform(0.43).setGroup(renderGroup);
  readonly bands = new DataTexture(new Uint8Array(PROFILE_WIDTH * 4), PROFILE_WIDTH, 1);
  private baked: PlanetaryRingSpec | null = null;
  private readonly sunDirWorldU = uniform(new Vector3(1, 0, 0)).setGroup(renderGroup);
  private readonly sunDirLocalU = uniform(new Vector3(1, 0, 0)).setGroup(renderGroup);
  private readonly ringNormalU = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
  private readonly innerColorU = uniform(new Color(0x9c8b78)).setGroup(renderGroup);
  private readonly outerColorU = uniform(new Color(0xe8dcc8)).setGroup(renderGroup);
  private readonly discOpacityU = uniform(1).setGroup(renderGroup);
  private readonly stellarTintU = uniform(new Vector3(1, 1, 1)).setGroup(renderGroup);

  // 3D 碎冰颗粒带 uniforms
  private readonly modUVU = uniform(new Vector3(0, 0, 0)).setGroup(renderGroup); // x=modU, y=modV, z=camH
  private readonly thicknessU = uniform(480).setGroup(renderGroup);
  private readonly activationU = uniform(0).setGroup(renderGroup);
  private readonly shadowAtCamU = uniform(1).setGroup(renderGroup);
  private readonly debrisTimeU = uniform(0).setGroup(renderGroup);

  private readonly tmpQuat = new Quaternion();
  private readonly tmpMat = new Matrix4();
  private readonly tmpVecU = new Vector3();
  private readonly tmpVecN = new Vector3();
  private readonly tmpVecV = new Vector3();
  private readonly tmpInvQuat = new Quaternion();
  private readonly tmpSunVec = new Vector3();

  private debrisPhase = 0;
  private disposed = false;
  private lastDiagnostics: PlanetaryRingDiagnostics = {
    visible: false,
    discVisible: false,
    particlesVisible: false,
    activeParticles: 0,
    particleActivation: 0,
    inRingRadialBand: false,
    nearRingPlane: false,
    radialDistance: 0,
    planeDistance: 0,
    shadowFactor: 1,
    inUmbra: false,
    densityAtCamera: 0,
    disposed: false,
  };

  constructor(private readonly scene: { add(o: Object3D): void; remove(o: Object3D): void }) {
    // 1. 构建远/中景光学环片
    this.discGeo = createUnitAnnulusGeometry();
    this.discMat = new MeshBasicNodeMaterial();
    this.discMat.side = DoubleSide;
    this.discMat.transparent = true;
    this.discMat.forceSinglePass = true;
    this.bands.generateMipmaps = true;
    this.bands.minFilter = LinearMipmapLinearFilter;
    this.bands.magFilter = LinearFilter;
    this.bands.name = 'Ring radial optical depth';
    this.discMat.depthWrite = false;
    this.discMat.toneMapped = true;

    const radNode = mix(this.innerRatioU, float(1), uv().x);
    const localPos = vec3(positionGeometry.x.mul(radNode), float(0), positionGeometry.z.mul(radNode));
    this.discMat.positionNode = localPos;

    const bands = texture(this.bands, vec2(uv().x, 0.5));
    const ringDensity = bands.r;
    // 行星球体精确本影/半影投射（在归一化行星本地环空间计算，零大坐标精度损失）
    const projSun = dotNode(localPos, this.sunDirLocalU);
    const perpSq = max(0, dotNode(localPos, localPos).sub(projSun.mul(projSun)));
    const perp = sqrt(perpSq);
    const penumbra = max(0.004, this.planetRatioU.mul(0.018));
    const umbraMask = smoothstep(this.planetRatioU.sub(penumbra), this.planetRatioU.add(penumbra), perp);
    const antiSunFade = smoothstep(0.0, this.planetRatioU.mul(0.045), projSun.negate());
    const shadowTerm = float(1).sub(float(1).sub(umbraMask).mul(antiSunFade));

    // 前向 / 背光双相散射与环面透射
    const viewOffset = positionWorld.sub(cameraPosition);
    const viewDist = lengthNode(viewOffset);
    const viewRay = viewOffset.div(max(0.001, viewDist));
    const cosPhase = dotNode(viewRay, this.sunDirWorldU);
    const forwardScatter = cosPhase.max(0).pow(5).mul(0.68);
    const backOpposition = cosPhase.negate().max(0).pow(3).mul(0.32);

    const sunSide = dotNode(this.ringNormalU, this.sunDirWorldU);
    const camSide = dotNode(this.ringNormalU, viewRay.negate());
    const sameSide = smoothstep(-0.08, 0.08, sunSide.mul(camSide));
    const transmission = mix(float(1).sub(ringDensity.mul(0.55)).max(0.28), float(1.0), sameSide);
    const grazingGlow = float(1).sub(abs(dotNode(this.ringNormalU, viewRay)).clamp(0, 1)).pow(2).mul(0.25);

    const basePalette = mix(this.innerColorU, this.outerColorU, bands.b);
    const sheen = vec3(0.73, 0.86, 1.16).mul(float(1).sub(bands.b)).mul(0.16);
    const bandTint = basePalette.add(sheen).mul(bands.g.mul(1.12).add(0.38));
    const litGain = float(0.68)
      .add(forwardScatter)
      .add(backOpposition)
      .add(grazingGlow)
      .mul(transmission)
      .mul(shadowTerm.mul(0.95).add(0.05));

    // 进环后近处 75–1100 m 平滑淡出光学薄片，避免与近景 3D 碎冰穿插
    const nearClipFade = smoothstep(75, 1100, viewDist);
    // Beer-Lambert attenuation through a sheet. Preserve empty lanes
    // while letting the dense B ring obscure the bright sky at a slant.
    const opacity = float(1).sub(bands.a.mul(-2.5).div(abs(camSide).max(0.095)).exp());
    this.discMat.colorNode = bandTint.mul(litGain).mul(this.stellarTintU);
    this.discMat.opacityNode = opacity.mul(this.discOpacityU).mul(nearClipFade);

    this.discMesh = new Mesh(this.discGeo, this.discMat);
    this.discMesh.frustumCulled = false;
    this.discMesh.visible = false;
    this.discMesh.renderOrder = 2;
    this.discMesh.name = 'planetary-ring-disc';

    // 2. 构建进环近景可穿越 3D 碎冰/陨石带
    this.debrisGeo = createFacetedDebrisGeometry();
    const cellPosArr = new Float32Array(DEBRIS_COUNT * 3);
    const propsArr = new Float32Array(DEBRIS_COUNT * 4);
    const rotAxisArr = new Float32Array(DEBRIS_COUNT * 3);

    const rng = mulberry32(0x5a70c1);
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const u01 = rng();
      const v01 = rng();
      // 垂直方向偏向环中心面聚集，使穿行时近景与中景碎冰群层次饱满
      const hSign = rng() < 0.5 ? -1 : 1;
      const hSigned = hSign * (0.04 + 0.96 * Math.pow(rng(), 1.8));
      cellPosArr[i * 3] = u01 * DEBRIS_CELL_XZ;
      cellPosArr[i * 3 + 1] = hSigned;
      cellPosArr[i * 3 + 2] = v01 * DEBRIS_CELL_XZ;

      // 尺度 0.48 m 冰砾至 5.6 m 冰巨岩
      const sizeRoll = rng();
      const scaleMeters = 0.48 + Math.pow(sizeRoll, 2.2) * 5.12;
      const rotSpeed = (0.18 + rng() * 0.75) * (rng() < 0.5 ? 1 : -1);
      const phase = rng() * Math.PI * 2;
      const threshold = rng();
      propsArr[i * 4] = scaleMeters;
      propsArr[i * 4 + 1] = rotSpeed;
      propsArr[i * 4 + 2] = phase;
      propsArr[i * 4 + 3] = threshold;

      const ax = rng() * 2 - 1;
      const ay = rng() * 2 - 1;
      const az = rng() * 2 - 1;
      const len = Math.hypot(ax, ay, az) || 1;
      rotAxisArr[i * 3] = ax / len;
      rotAxisArr[i * 3 + 1] = ay / len;
      rotAxisArr[i * 3 + 2] = az / len;
    }

    this.debrisGeo.setAttribute('aCellPos', new InstancedBufferAttribute(cellPosArr, 3));
    this.debrisGeo.setAttribute('aProps', new InstancedBufferAttribute(propsArr, 4));
    this.debrisGeo.setAttribute('aRotAxis', new InstancedBufferAttribute(rotAxisArr, 3));

    this.debrisMat = new MeshBasicNodeMaterial();
    this.debrisMat.toneMapped = true;

    const aCellPos = attribute('aCellPos', 'vec3');
    const aProps = attribute('aProps', 'vec4');
    const aRotAxis = normalizeNode(attribute('aRotAxis', 'vec3'));

    // 围绕相机在环面局部周期盒子 [-CELL/2, +CELL/2] 内无缝回绕
    const halfCell = DEBRIS_CELL_XZ * 0.5;
    const wrappedXZ = aCellPos.xz
      .sub(vec2(this.modUVU.x, this.modUVU.y))
      .add(DEBRIS_CELL_XZ * 4)
      .mod(DEBRIS_CELL_XZ)
      .sub(halfCell);
    const localY = aCellPos.y.mul(this.thicknessU).sub(this.modUVU.z);
    const centerPos = vec3(wrappedXZ.x, localY, wrappedXZ.y);

    const distToCam = lengthNode(centerPos);
    const horizDist = lengthNode(wrappedXZ);
    const nearScale = smoothstep(aProps.x.mul(0.88).add(1.4), aProps.x.mul(1.9).add(3.4), distToCam);
    const farScale = float(1).sub(smoothstep(halfCell * 0.64, halfCell * 0.96, horizDist));
    const thresholdScale = smoothstep(aProps.w.mul(0.75), aProps.w.mul(0.75).add(0.25), this.activationU);
    const finalScale = aProps.x.mul(nearScale).mul(farScale).mul(thresholdScale);

    // Rodrigues 旋转公式：绕各实例独立轴缓慢翻滚
    const theta = aProps.z.add(this.debrisTimeU.mul(aProps.y));
    const c = cos(theta);
    const s = sin(theta);
    const rotateVec = (v: Node<'vec3'>) =>
      v.mul(c)
        .add(crossNode(aRotAxis, v).mul(s))
        .add(aRotAxis.mul(dotNode(aRotAxis, v).mul(float(1).sub(c))));

    // Independent proportions, with the inverse stretch applied to normals.
    // Transform in the vertex stage. Use untransformed coordinates for veins,
    // so an individual fragment keeps its markings while tumbling.
    const stretch = vec3(aRotAxis.x.mul(0.29).add(0.94), aProps.w.mul(0.49).add(0.44),
      aRotAxis.z.mul(0.23).add(0.89));
    const rotGeoPos = rotateVec(positionGeometry.mul(stretch)).mul(finalScale);
    const rotGeoNorm = normalizeNode(varying(rotateVec(normalGeometry.div(stretch))));
    this.debrisMat.positionNode = centerPos.add(rotGeoPos);
    const viewDirLocal = normalizeNode(varying(centerPos.add(rotGeoPos)).negate());
    const halfVec = this.sunDirLocalU.add(viewDirLocal);
    const halfDir = halfVec.div(max(0.0001, lengthNode(halfVec)));
    const q = positionGeometry.add(aRotAxis.mul(8.6));
    const fold = mx_noise_float(q.mul(3.6));
    const crack = float(1).sub(smoothstep(0.017, 0.092, abs(fold)));
    const grain = mx_noise_float(q.mul(14.5).add(fold));
    const frost = smoothstep(-0.20, 0.58, fold.add(grain.mul(0.48)).add(aProps.w.mul(0.56)));
    const nDotSun = dotNode(rotGeoNorm, this.sunDirLocalU);
    const lit = nDotSun.max(0).mul(0.89).add(0.11);
    const rim = float(1).sub(dotNode(rotGeoNorm, viewDirLocal).clamp(0, 1)).pow(3);
    const glint = dotNode(rotGeoNorm, halfDir).max(0).pow(34).mul(frost.mul(1.05).add(0.26));
    const mineral = mix(this.innerColorU, vec3(0.13, 0.19, 0.29), 0.34);
    const ice = mix(this.outerColorU, vec3(0.68, 0.87, 1.0), 0.66);
    const albedo = mix(mineral, ice, frost).mul(float(1).add(grain.mul(0.38)).sub(crack.mul(0.19)));
    const bounce = vec3(0.048, 0.094, 0.205).mul(frost.mul(0.64).add(0.36));
    const shine = vec3(0.55, 0.84, 1).mul(rim.mul(0.26).add(crack.mul(frost).mul(0.13))).add(glint);
    this.debrisMat.colorNode = albedo.mul(lit).add(shine).mul(this.stellarTintU).mul(this.shadowAtCamU)
      .add(bounce).add(vec3(0.018, 0.023, 0.036));

    this.debrisMesh = new InstancedMesh(this.debrisGeo, this.debrisMat, DEBRIS_COUNT);
    const idMat = new Matrix4();
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      this.debrisMesh.setMatrixAt(i, idMat);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.visible = false;
    this.debrisMesh.renderOrder = 1;
    this.debrisMesh.name = 'planetary-ring-debris';

    this.scene.add(this.discMesh);
    this.scene.add(this.debrisMesh);
  }

  update(
    cameraPos: Vec3,
    planetCenter: Vec3,
    planetRadius: number,
    sunDir: Vec3,
    ringSpec: PlanetaryRingSpec | null,
    dt: number,
    options?: PlanetaryRingUpdateOptions,
  ): void {
    if (this.disposed) return;

    const visScale = options?.visibilityScale ?? 1;
    if (!ringSpec || visScale <= 0 || ringSpec.outerRadius <= ringSpec.innerRadius) {
      this.discMesh.visible = false;
      this.debrisMesh.visible = false;
      this.activationU.value = 0;
      this.lastDiagnostics = {
        ...this.lastDiagnostics,
        visible: false,
        discVisible: false,
        particlesVisible: false,
        activeParticles: 0,
        particleActivation: 0,
      };
      return;
    }

    const clampedDt = Math.max(0, Math.min(dt, 0.1));
    this.debrisPhase = (this.debrisPhase + clampedDt) % (Math.PI * 2000);

    // 全部位置减法在 float64 中完成
    const relCam = sub(cameraPos, planetCenter);
    const sunN = normalize(sunDir);
    const basis = computeRingPlaneBasis(options?.ringNormal ?? [0, 1, 0]);

    this.tmpVecU.set(basis.u[0], basis.u[1], basis.u[2]);
    this.tmpVecN.set(basis.n[0], basis.n[1], basis.n[2]);
    this.tmpVecV.set(basis.v[0], basis.v[1], basis.v[2]);
    this.tmpMat.makeBasis(this.tmpVecU, this.tmpVecN, this.tmpVecV);
    this.tmpQuat.setFromRotationMatrix(this.tmpMat);
    this.tmpInvQuat.copy(this.tmpQuat).invert();

    // 1. 远/中景光学环片变换与参数
    const appScale = options?.apparentScale ?? 1;
    const renderCenter = options?.renderCenter ?? sub(planetCenter, cameraPos);
    this.discMesh.position.set(renderCenter[0], renderCenter[1], renderCenter[2]);
    this.discMesh.quaternion.copy(this.tmpQuat);
    this.discMesh.scale.setScalar(ringSpec.outerRadius * appScale);
    this.discMesh.visible = true;

    this.innerRatioU.value = ringSpec.innerRadius / ringSpec.outerRadius;
    this.planetRatioU.value = planetRadius / ringSpec.outerRadius;
    const prev = this.baked;
    if (!prev || prev.seed !== ringSpec.seed || prev.opacity !== ringSpec.opacity ||
      prev.innerRadius !== ringSpec.innerRadius || prev.outerRadius !== ringSpec.outerRadius ||
      prev.cassiniInner !== ringSpec.cassiniInner || prev.cassiniOuter !== ringSpec.cassiniOuter ||
      prev.enckeRadius !== ringSpec.enckeRadius) {
      bakeRingBands(this.bands, ringSpec);
      this.baked = ringSpec;
    }
    this.sunDirWorldU.value.set(sunN[0], sunN[1], sunN[2]);
    this.tmpSunVec.set(sunN[0], sunN[1], sunN[2]).applyQuaternion(this.tmpInvQuat).normalize();
    this.sunDirLocalU.value.copy(this.tmpSunVec);
    this.ringNormalU.value.set(basis.n[0], basis.n[1], basis.n[2]);
    this.innerColorU.value.setHex(ringSpec.innerColor);
    this.outerColorU.value.setHex(ringSpec.outerColor);
    this.discOpacityU.value = visScale;
    const tint = options?.stellarTint;
    if (tint) this.stellarTintU.value.set(tint[0], tint[1], tint[2]);
    else this.stellarTintU.value.set(1, 1, 1);

    // 2. 近景可穿越 3D 碎冰/陨石带：仅在环平面附近且位于内外环半径区间时平滑激活
    const prox = evaluateRingProximity(relCam, basis.n, ringSpec);
    const shadowAtCam = computeRingShadow(relCam, sunN, planetRadius);
    const activation = prox.activation * visScale;

    this.activationU.value = activation;
    this.shadowAtCamU.value = shadowAtCam;
    this.thicknessU.value = Math.min(110, Math.max(48, ringSpec.thicknessMeters * 0.24));
    this.debrisTimeU.value = this.debrisPhase;

    const particlesVisible = activation > 0.002;
    this.debrisMesh.visible = particlesVisible;
    // 相机恒在渲染空间原点，绝不把 1e8 m 大坐标写入 matrixWorld
    this.debrisMesh.position.set(0, 0, 0);
    this.debrisMesh.quaternion.copy(this.tmpQuat);

    if (particlesVisible) {
      // 在 float64 中对环面切向 (U, V) 投影并加上温和的环向轨道漂移后取模到 [0, DEBRIS_CELL_XZ)
      const projU = dot(relCam, basis.u);
      const projV = dot(relCam, basis.v);
      const orbitalDrift = this.debrisPhase * 14.0;
      const modCell = (val: number) => ((val % DEBRIS_CELL_XZ) + DEBRIS_CELL_XZ) % DEBRIS_CELL_XZ;
      this.modUVU.value.set(
        modCell(projU - orbitalDrift),
        modCell(projV + orbitalDrift * 0.35),
        prox.signedPlaneOffset,
      );
    }

    const activeParticles = particlesVisible ? Math.round(DEBRIS_COUNT * Math.min(1, activation * 1.15)) : 0;
    this.lastDiagnostics = {
      visible: true,
      discVisible: this.discMesh.visible,
      particlesVisible,
      activeParticles,
      particleActivation: activation,
      inRingRadialBand: prox.inRadialBand,
      nearRingPlane: prox.nearPlane,
      radialDistance: prox.radialDistance,
      planeDistance: prox.planeDistance,
      shadowFactor: shadowAtCam,
      inUmbra: shadowAtCam < 0.25,
      densityAtCamera: prox.localDensity,
      disposed: false,
    };
  }

  diagnostics(): PlanetaryRingDiagnostics {
    return this.lastDiagnostics;
  }

  reset(): void {
    this.discMesh.visible = false;
    this.debrisMesh.visible = false;
    this.activationU.value = 0;
    this.debrisPhase = 0;
    this.lastDiagnostics = {
      ...this.lastDiagnostics,
      visible: false,
      discVisible: false,
      particlesVisible: false,
      activeParticles: 0,
      particleActivation: 0,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    this.scene.remove(this.discMesh);
    this.scene.remove(this.debrisMesh);
    this.discGeo.dispose();
    this.discMat.dispose();
    this.bands.dispose();
    this.baked = null;
    this.debrisGeo.dispose();
    this.debrisMat.dispose();
    this.debrisMesh.dispose();
    this.lastDiagnostics = {
      ...this.lastDiagnostics,
      disposed: true,
    };
  }
}
