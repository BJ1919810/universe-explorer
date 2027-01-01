/**
 * WP2 · 统一风格化材质光照模型（纯 TSL 节点图，零手写 GLSL）。
 *
 * 通过 setupLightingModel 节点钩子在 Three.js 物理 BRDF 的 direct() 处注入：
 *   - 柔化 Wrap-Diffuse 明暗交界（仅补正半影增量，不削弱原镜面与太阳衰减）；
 *   - 天光冷色阴影色偏（白昼清透天蓝/青灰、月面深靛青，不发灰发泥）；
 *   - 植被逆光暖黄绿透射（SSS，仅 foliage 角色）；
 *   - 受控掠射轮廓光（Rim，月面银青脊线 / 白昼极轻暖白青透）；
 *   - 海拔衰减守卫：全部风格化权重乘以 1 − smoothstep(12_000, 65_000, altitude)，
 *     12–65 km 平滑归零，轨道回归纯物理 BRDF。
 *
 * 共享 uniform 在 ExplorerApp.dispose() 统一释放，绝不进入 syncProxies()。
 */
import { Vector3, type MeshStandardNodeMaterial } from 'three/webgpu';
import {
  clamp,
  diffuseColor,
  dot,
  float,
  max,
  normalView,
  positionViewDirection,
  pow,
  renderGroup,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import type { SurfaceStyle } from '../universe/bodies.ts';

export type StylizedRole = 'foliage' | 'terrain' | 'stone';

export interface StylizedPalette {
  readonly shadeTint: readonly [number, number, number];
  readonly sssTint: readonly [number, number, number];
  readonly rimTint: readonly [number, number, number];
  readonly sssStrength: number;
  readonly rimStrength: number;
  readonly coolShadowStrength: number;
}

export const STYLIZED_ROLE_GAIN: Readonly<Record<StylizedRole, { sss: number; rim: number; wrap: number }>> = {
  foliage: { sss: 1.0, rim: 0.85, wrap: 0.36 },
  terrain: { sss: 0.0, rim: 0.55, wrap: 0.30 },
  stone: { sss: 0.0, rim: 0.45, wrap: 0.22 },
};

const DAY_PALETTE: StylizedPalette = {
  shadeTint: [0.52, 0.76, 1.08],
  sssTint: [0.62, 0.86, 0.24],
  rimTint: [0.92, 0.98, 0.86],
  sssStrength: 0.42,
  rimStrength: 0.085,
  coolShadowStrength: 0.18,
};

const LUNAR_PALETTE: StylizedPalette = {
  shadeTint: [0.24, 0.44, 0.92],
  sssTint: [0.0, 0.0, 0.0],
  rimTint: [0.58, 0.84, 1.12],
  sssStrength: 0.0,
  rimStrength: 0.18,
  coolShadowStrength: 0.14,
};

const NIGHT_PALETTE_STYLE: StylizedPalette = {
  shadeTint: [0.22, 0.50, 0.88],
  sssTint: [0.18, 0.62, 0.42],
  rimTint: [0.48, 0.86, 1.08],
  sssStrength: 0.14,
  rimStrength: 0.14,
  coolShadowStrength: 0.24,
};

const ORBIT_PALETTE: StylizedPalette = {
  shadeTint: [0.52, 0.76, 1.08],
  sssTint: [0.62, 0.86, 0.24],
  rimTint: [0.0, 0.0, 0.0],
  sssStrength: 0.0,
  rimStrength: 0.0,
  coolShadowStrength: 0.0,
};

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth01 = (lo: number, hi: number, x: number): number => {
  const t = clamp01((x - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};

/** 海拔衰减守卫（纯函数，供单测校验 0 → 12 km → 65 km+ 曲线）。 */
export function stylizedAltitudeWeight(altitude: number): number {
  return 1 - smooth01(12_000, 65_000, altitude);
}

/** 白昼 / 夜间 / 月面 / 轨道色调参数切换（纯函数，供单测与每帧 uniform 更新共用）。 */
export function resolveStylizedPalette(
  style: SurfaceStyle,
  altitude = 0,
  planetshine = 0,
  nightWeight = 0,
): StylizedPalette {
  const weight = stylizedAltitudeWeight(altitude);
  if (weight <= 0) return ORBIT_PALETTE;
  if (style === 'lunar') {
    const boost = 1 + clamp01(planetshine) * 0.25;
    return {
      ...LUNAR_PALETTE,
      rimStrength: LUNAR_PALETTE.rimStrength * boost,
      coolShadowStrength: LUNAR_PALETTE.coolShadowStrength * (1 + clamp01(planetshine) * 0.5),
    };
  }
  if (style === 'ice') {
    return {
      ...DAY_PALETTE,
      shadeTint: [0.44, 0.78, 1.10],
      sssStrength: 0.0,
    };
  }
  const nw = clamp01(nightWeight);
  if (nw <= 0) return DAY_PALETTE;
  const lerp = (a: number, b: number) => a + (b - a) * nw;
  return {
    shadeTint: [
      lerp(DAY_PALETTE.shadeTint[0], NIGHT_PALETTE_STYLE.shadeTint[0]),
      lerp(DAY_PALETTE.shadeTint[1], NIGHT_PALETTE_STYLE.shadeTint[1]),
      lerp(DAY_PALETTE.shadeTint[2], NIGHT_PALETTE_STYLE.shadeTint[2]),
    ],
    sssTint: [
      lerp(DAY_PALETTE.sssTint[0], NIGHT_PALETTE_STYLE.sssTint[0]),
      lerp(DAY_PALETTE.sssTint[1], NIGHT_PALETTE_STYLE.sssTint[1]),
      lerp(DAY_PALETTE.sssTint[2], NIGHT_PALETTE_STYLE.sssTint[2]),
    ],
    rimTint: [
      lerp(DAY_PALETTE.rimTint[0], NIGHT_PALETTE_STYLE.rimTint[0]),
      lerp(DAY_PALETTE.rimTint[1], NIGHT_PALETTE_STYLE.rimTint[1]),
      lerp(DAY_PALETTE.rimTint[2], NIGHT_PALETTE_STYLE.rimTint[2]),
    ],
    sssStrength: lerp(DAY_PALETTE.sssStrength, NIGHT_PALETTE_STYLE.sssStrength),
    rimStrength: lerp(DAY_PALETTE.rimStrength, NIGHT_PALETTE_STYLE.rimStrength),
    coolShadowStrength: lerp(DAY_PALETTE.coolShadowStrength, NIGHT_PALETTE_STYLE.coolShadowStrength),
  };
}

// 共享渲染组 uniform：所有 attach 的材质共用同一组每帧标量，无逐材质资源。
const weight = uniform(1).setGroup(renderGroup);
const shadeTint = uniform(new Vector3(0.52, 0.76, 1.08)).setGroup(renderGroup);
const sssTint = uniform(new Vector3(0.62, 0.86, 0.24)).setGroup(renderGroup);
const rimTint = uniform(new Vector3(0.92, 0.98, 0.86)).setGroup(renderGroup);
const sssStrength = uniform(0.34).setGroup(renderGroup);
const rimStrength = uniform(0.075).setGroup(renderGroup);
const coolShadowStrength = uniform(0.12).setGroup(renderGroup);

const attached = new WeakSet<MeshStandardNodeMaterial>();
let disposed = false;

interface LightingData {
  readonly lightDirection: ReturnType<typeof vec3>;
  readonly lightColor: ReturnType<typeof vec3>;
  readonly reflectedLight: { directDiffuse: ReturnType<typeof vec3> };
}

interface LightingModelLike {
  direct: (data: LightingData, builder: unknown) => void;
}

/**
 * 给任意 MeshStandardNodeMaterial 注入统一风格化光照响应（幂等）。
 * 不改动原始 GLB 文件，只包裹材质的 setupLightingModel 节点钩子。
 */
export function attachStylizedLighting(
  material: MeshStandardNodeMaterial,
  role: StylizedRole = 'terrain',
): MeshStandardNodeMaterial {
  if (attached.has(material)) return material;
  attached.add(material);
  const gain = STYLIZED_ROLE_GAIN[role];
  const original = material.setupLightingModel.bind(material);
  material.setupLightingModel = (...args: Parameters<MeshStandardNodeMaterial['setupLightingModel']>) => {
    const model = original(...args) as unknown as LightingModelLike;
    const direct = model.direct.bind(model);
    model.direct = (data, builder) => {
      // 先执行原物理 BRDF（保留太阳过滤、云影与镜面高光），再叠加风格化增量。
      direct(data, builder);
      const ndl = dot(normalView, data.lightDirection);
      const baseDiffuse = clamp(ndl, 0, 1);
      const wrapDiffuse = clamp(ndl.add(gain.wrap).div(1 + gain.wrap), 0, 1);
      const penumbra = max(wrapDiffuse.sub(baseDiffuse), 0);
      const shadeSide = float(1).sub(smoothstep(-0.08, 0.42, ndl));
      const albedo = diffuseColor.rgb;
      const irradiance = data.lightColor;
      const invPiIrradiance = irradiance.div(Math.PI);

      // 柔化 Wrap-Diffuse 半影增量
      const wrapTerm = albedo.mul(invPiIrradiance).mul(penumbra);
      // 清透冷色阴影色偏（能量归一化 / Math.PI）
      const coolTerm = albedo.mul(shadeTint).mul(invPiIrradiance).mul(shadeSide).mul(coolShadowStrength);
      // 植被逆光暖黄绿透射（SSS，能量归一化 / Math.PI）
      const back = clamp(dot(data.lightDirection, positionViewDirection.negate()), 0, 1).pow(2.0);
      const sssTerm = albedo.mul(sssTint).mul(invPiIrradiance).mul(back)
        .mul(float(1).sub(baseDiffuse.mul(0.55)))
        .mul(sssStrength.mul(gain.sss));
      // 受控掠射轮廓光（Rim，必须乘衰减后照度，阴影内与午夜严格归零）
      const ndv = clamp(dot(normalView, positionViewDirection), 0, 1);
      const fresnel = pow(float(1).sub(ndv), 3.0);
      const rimTerm = rimTint.mul(invPiIrradiance).mul(fresnel)
        .mul(smoothstep(-0.18, 0.42, ndl))
        .mul(rimStrength.mul(gain.rim));

      data.reflectedLight.directDiffuse.addAssign(
        wrapTerm.add(coolTerm).add(sssTerm).add(rimTerm).mul(weight),
      );
    };
    return model as unknown as ReturnType<MeshStandardNodeMaterial['setupLightingModel']>;
  };
  return material;
}

/** 每帧同步海拔守卫与白昼/月面调色（由 ExplorerApp 统一调用）。 */
export function updateStylizedLighting(
  altitude: number,
  style: SurfaceStyle = 'temperate',
  planetshine = 0,
  nightWeight = 0,
): void {
  if (disposed) return;
  weight.value = stylizedAltitudeWeight(altitude);
  const p = resolveStylizedPalette(style, altitude, planetshine, nightWeight);
  shadeTint.value.set(...p.shadeTint);
  sssTint.value.set(...p.sssTint);
  rimTint.value.set(...p.rimTint);
  sssStrength.value = p.sssStrength;
  rimStrength.value = p.rimStrength;
  coolShadowStrength.value = p.coolShadowStrength;
}

/** 重新激活模块级共享风格化光照 uniform（供新 ExplorerApp 实例挂载时调用，解除上次 dispose 锁定）。 */
export function initStylizedLighting(): void {
  disposed = false;
  weight.value = 1;
  shadeTint.value.set(...DAY_PALETTE.shadeTint);
  sssTint.value.set(...DAY_PALETTE.sssTint);
  rimTint.value.set(...DAY_PALETTE.rimTint);
  sssStrength.value = DAY_PALETTE.sssStrength;
  rimStrength.value = DAY_PALETTE.rimStrength;
  coolShadowStrength.value = DAY_PALETTE.coolShadowStrength;
}

/** 幂等释放共享 uniform 引用（仅 ExplorerApp.dispose() 调用）。 */
export function disposeStylizedLighting(): void {
  if (disposed) return;
  disposed = true;
  weight.value = 0;
  shadeTint.value.set(0, 0, 0);
  sssTint.value.set(0, 0, 0);
  rimTint.value.set(0, 0, 0);
  sssStrength.value = 0;
  rimStrength.value = 0;
  coolShadowStrength.value = 0;
}

export function stylizedLightingStatus(): { disposed: boolean; weight: number } {
  return { disposed, weight: weight.value };
}

/** 供 daylight.createScatterAir 复用的门面（统一 attach 入口）。 */
export function createStylizedLightingController() {
  return {
    attach: (m: MeshStandardNodeMaterial, role: StylizedRole = 'foliage') => attachStylizedLighting(m, role),
    update: updateStylizedLighting,
    dispose: disposeStylizedLighting,
    status: stylizedLightingStatus,
  };
}
