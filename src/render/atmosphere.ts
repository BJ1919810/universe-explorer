/**
 * 大气与星空（M1.5 重做于 M2.0）。
 *
 * M2.0 修复的根因（由 scripts/visual-audit.mjs 的逐子系统对照实验确认）：
 *   原实现把「瑞利相函数」写成 0.75·(1+μ²)，相当于把 4π 的归一化因子丢掉了，
 *   同时散射积分的结果（长度量纲）直接乘 sunIntensity=22，
 *   使天空与地表空气透视的亮度比地表本身高出一两个数量级。
 *   ACES 色调映射之后必然整片过曝（V02），掠射路径上红通道被选择性保留，
 *   形成「异常红黄发光带」（V04）。
 *
 * 现在的模型（单次散射，量纲闭合）：
 *   L(λ) = E_sun · P(θ) · ∫ β_R(λ) · ρ(h) · T_view(λ) · T_sun(λ) ds
 *   - ρ(h) = exp(-h/H)：数密度廓线（无量纲）
 *   - β_R(λ)：瑞利散射系数（1/m），来自天体定义的 rayleigh
 *   - ∫ β·ρ·ds：量纲为 1 的「散射积分」，不再需要额外缩放
 *   - P(θ) = 3/(16π)·(1+μ²)：归一化瑞利相函数（μ = cos 视线与太阳夹角）
 *   - E_sun：太阳辐照度（与 DirectionalLight 的 intensity 同量级），来自天体定义
 *   逐采样点累积 T_view·T_sun（而不是用最终光学厚度回代），保证近处采样不被过度衰减。
 *
 * 天空壳与地表共用同一套散射函数：
 *   - 相机中心的包围球只提供视线，光程由解析椭球交点决定；
 *   - 地表：final = albedo · T_view + L_scatter（空气透视）。
 */

import {
  BackSide,
  CustomBlending,
  Mesh,
  MeshBasicNodeMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SphereGeometry,
  Vector3,
} from 'three/webgpu';
import {
  Fn,
  If,
  int,
  abs,
  Loop,
  dot,
  exp,
  float,
  length,
  max,
  clamp,
  cross,
  mix,
  min,
  mx_noise_float,
  normalize,
  positionWorld,
  smoothstep,
  renderGroup, uniform,
  vec3,
  vec4,
} from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import type UniformNode from 'three/src/nodes/core/UniformNode.js';
import type { AtmosphereParams } from '../universe/bodies.ts';
import { createCloudVolume } from './clouds.ts';
import { NIGHT_PALETTE } from './nightSky.ts';
import type { BodyShape } from '../planet/shape.ts';

export const VIEW_STEPS = 12;
const SUN_STEPS = 4;

/** 同心椭球壳近似等大地高面，赤道和极点高度精确，层厚误差为扁率的二阶量。 */
export const shellAxes = (shape: BodyShape, height: number): [number, number, number] => {
  const a = (shape.kind === 'sphere' ? shape.radius : shape.a) + height;
  return [a, shape.kind === 'sphere' ? a : shape.b + height, a];
};

/**
 * 归一化瑞利相函数的系数。
 * 完整形式 P(θ) = 3/(16π)·(1+cos²θ)，这里只存系数部分。
 * 旧实现用 0.75·(1+μ²)，相当于漏掉了 1/(4π)，是过曝的直接原因。
 */
export const RAYLEIGH_PHASE_COEFF = 3 / (16 * Math.PI);

export interface AtmosphereNodes {
  readonly shape: BodyShape | undefined;
  readonly clouds: ReturnType<typeof createCloudVolume>;
  transport(d:Node<'vec3'>, limit:Node<'float'>, strength:Node<'float'>, surface?:boolean, skipClouds?:Node<'float'>): {
    radiance:Node<'vec3'>; transmission:Node<'vec3'>; sunVisibility:Node<'float'>;
  };
  readonly cameraPlanetPos: UniformNode<'vec3'>;
  readonly sunDirection: UniformNode<'vec3'>;
  readonly stellarTint: UniformNode<'vec3'>;
  readonly galNormal: UniformNode<'vec3'>;
  readonly galCore: UniformNode<'vec3'>;
  readonly planetRadius: UniformNode<'float'>;
  readonly atmosphereRadius: UniformNode<'float'>;
  readonly scaleHeight: UniformNode<'float'>;
  readonly rayleigh: UniformNode<'vec3'>;
  readonly sunIntensity: UniformNode<'float'>;
  readonly time: UniformNode<'float'>;
  readonly axisScaleY: UniformNode<'float'>;
  readonly topAxisScaleY: UniformNode<'float'>;
  readonly allowFastSolar: UniformNode<'float'>;
  setShape(shape: BodyShape, height: number, temperate?: boolean): void;
  /** 返回 vec4(L_scatter.rgb, ∫ρ ds)。 */
  readonly scatter: (
    o: Node<'vec3'>,
    d: Node<'vec3'>,
    t0: Node<'float'>,
    t1: Node<'float'>,
  ) => Node<'vec4'>;
  /** 由 ∫ρ ds 得到逐通道透过率。 */
  readonly transmittance: (opticalDepth: Node<'float'>) => Node<'vec3'>;
}

export const createAtmosphereNodes = (params: AtmosphereParams, shape?: BodyShape, temperate=true): AtmosphereNodes => {
  const clouds=createCloudVolume(shape,params.height);
  // These values change per render, never per tile. Use renderGroup
  // rather than frameGroup: probes may submit several poses in one RAF.
  const cameraPlanetPos = uniform(new Vector3()).setGroup(renderGroup);
  const sunDirection = uniform(new Vector3(1, 0, 0)).setGroup(renderGroup);
  const stellarTint = uniform(new Vector3(1, 1, 1)).setGroup(renderGroup);
  const galNormal = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
  const galCore = uniform(new Vector3(-1, 0, 0)).setGroup(renderGroup);
  const planetRadius = uniform(0).setGroup(renderGroup);
  const scaleHeight = uniform(params.scaleHeight).setGroup(renderGroup);
  const atmosphereRadius = uniform(0).setGroup(renderGroup);
  const rayleigh = uniform(new Vector3(...params.rayleigh)).setGroup(renderGroup);
  const sunIntensity = uniform(params.sunIntensity).setGroup(renderGroup);
  const time = uniform(0).setGroup(renderGroup);

  // Effective well-mixed aerosol, with a normalized forward scattering lobe.
  const mie=float(1.45e-6);
  const extinctionCoeff=rayleigh.add(mie);
  const density = (height: Node<'float'>): Node<'float'> =>
    exp(max(height, scaleHeight.mul(-4)).div(scaleHeight.negate()));

  // S 将椭球变为半径 a 的球。通过 renderGroup uniform 统一球体与椭球着色器图，
  // 从而在出生星球(sphere)→地球(oblate)切换时直接复用已编译的 WebGPU 管线。
  const oblate = shape?.kind === 'oblate' ? shape : undefined;
  const axisScaleY = uniform(oblate === undefined ? 1 : oblate.a / oblate.b).setGroup(renderGroup);
  const topAxisScaleY = uniform(oblate === undefined ? 1 : (oblate.a + params.height) / (oblate.b + params.height)).setGroup(renderGroup);
  const allowFastSolar = uniform(temperate && !oblate ? 1 : 0).setGroup(renderGroup);
  let activeShape: BodyShape | undefined = shape;
  const setShape = (nextShape: BodyShape, height: number, nextTemperate = temperate): void => {
    activeShape = nextShape;
    const nextOblate = nextShape.kind === 'oblate' ? nextShape : undefined;
    const yRatio = nextOblate === undefined ? 1 : nextOblate.a / nextOblate.b;
    axisScaleY.value = yRatio;
    topAxisScaleY.value = nextOblate === undefined ? 1 : (nextOblate.a + height) / (nextOblate.b + height);
    allowFastSolar.value = nextTemperate && !nextOblate ? 1 : 0;
    clouds.metricY.value = yRatio;
  };
  const scaled = (p: Node<'vec3'>, y: Node<'float'>) => p.mul(vec3(1, y, 1));
  // 一阶有符号距离 (|S p| - a) / |∇ |S p||，仅用于公里尺度的大气密度积分。
  const heightAboveSurface = (p: Node<'vec3'>) => {
    const r = length(p);
    const h = r.sub(planetRadius);
    return h.mul(r).div(max(length(scaled(p, axisScaleY)), 1));
  };

  const scatter = Fn(
    ([o, d, t0, t1]: readonly [Node<'vec3'>, Node<'vec3'>, Node<'float'>, Node<'float'>]) => {
      const inscatter = vec3(0, 0, 0).toVar();
      // od：沿视线的 ∫ρ ds（无量纲密度 × 长度），用于透过率。
      const od = float(0).toVar();
      // 天空和地表共用大气入口。正交投影求半弦，避免从行星际距离的两个平方中相减。
      const topO = scaled(o, topAxisScaleY);
      const topD = scaled(d, topAxisScaleY);
      const a = dot(topD, topD);
      const closest = dot(topO, topD).negate().div(a);
      const offset = topO.add(topD.mul(closest));
      const halfChord = max(atmosphereRadius.mul(atmosphereRadius).sub(dot(offset, offset)), 0).div(a).sqrt();
      const start = max(t0, closest.sub(halfChord));
      const end = min(t1, closest.add(halfChord));
      const span = max(end.sub(start), 0);
      const from = scaled(o.add(d.mul(start)), axisScaleY);
      const stepDir = scaled(d, axisScaleY);
      const to = from.add(stepDir.mul(span));
      // 覆盖完整路径，向低空一端集中样本。两端等高时退化成均匀采样。
      const bias = clamp(length(to).sub(length(from)).div(scaleHeight.mul(4)), -1, 1);
      const mu = dot(d, sunDirection);
      const phase = float(RAYLEIGH_PHASE_COEFF).mul(float(1).add(mu.mul(mu)));
      const g=0.74;
      const aerosolPhase=float((1-g*g)/(4*Math.PI)).div(
        float(1+g*g).sub(mu.mul(2*g)).max(0.001).pow(1.5));
      // Daylight exposure of the molecular sky near the surface. Keep low
      // sun, aerosols and the orbital limb on their original exposure.
      const daylight=smoothstep(0.04,0.52,dot(normalize(scaled(o,axisScaleY)),sunDirection));
      const low=float(1).sub(smoothstep(10000,65000,heightAboveSurface(scaled(o,axisScaleY))));
      // Local sky fill falls off with the density of the air over
      // the camera. A high observer sees the illuminated column below.
      const observerH=max(0,heightAboveSurface(scaled(o,axisScaleY))).div(scaleHeight);
      const nearSky=float(1).sub(smoothstep(0.5,3,observerH));
      const gain=temperate ? mix(vec3(2.5),vec3(0.74,2.42,5.85),nearSky) : vec3(2.5);
      const phaseCoeff=rayleigh.mul(phase).mul(gain.mul(daylight.mul(low)).add(1)).add(mie.mul(aerosolPhase));
      const sun = scaled(sunDirection, axisScaleY);
      const sunA = dot(sun, sun);
      const sunHeight = scaleHeight.mul(6);

      // Long, grazing rays can cross both sides of the terminator. Increase
      // quadrature density there only. Airless intervals have no samples.
      const steps=mix(float(2),float(VIEW_STEPS),smoothstep(3000,60000,span)).add(smoothstep(180000,1500000,span).mul(14));
      const count=span.greaterThan(0).select(int(steps.ceil()),int(0));
      Loop({start:0,end:count}, ({ i }) => {
        // t(u)=span·(u + bias·u·(u−1))，权重为对应分段的真实长度。
        // 旧实现将 span/N 当成 span，只采到了前 1/N，却用全长计光学厚度。
        const portion=min(steps.sub(float(i)),1);
        const u = float(i).add(portion.mul(0.5)).div(steps);
        const t = span.mul(u.add(bias.mul(u).mul(u.sub(1))));
        const dt = portion.mul(span).div(steps).mul(bias.mul(u.mul(2).sub(1)).add(1));
        const p = from.add(stepDir.mul(t));
        const dens = density(heightAboveSurface(p));

        // 积分至比该点高 6 个标高的等密度面。低太阳高度角下光程显著长于 6H。
        // Fractional visibility across the segment's projected footprint on
        // the planet shadow. Do not turn a whole segment off in one pixel.
        const b = dot(p, sun);
        const tangent=p.sub(sun.mul(min(b,0).div(sunA)));
        const clearance=length(tangent).sub(planetRadius);
        const width=abs(dot(normalize(tangent),stepDir)).mul(dt).mul(0.6).add(140);
        const lit=mix(smoothstep(width.negate(),width,clearance),float(1),
          smoothstep(-0.012,0,b.div(planetRadius)));

        If(lit.greaterThan(0.0005),()=>{
          const delta = sunHeight.mul(length(p).mul(2).add(sunHeight));
          const sunSpan = b.mul(b).add(sunA.mul(delta)).sqrt().sub(b).div(sunA);
          const odSun = float(0).toVar();
          // Above the horizon a nearly exponential solar column has a cheap
          // curvature correction. Bound k before using it, and blend back to
          // quadrature near the tangent (or on very small worlds).
          const cosine=b.div(length(p).mul(sunA.sqrt()));
          const k=scaleHeight.div(length(p)).mul(float(1).sub(cosine.mul(cosine)))
            .div(cosine.mul(cosine).max(0.0001));
          const fast=smoothstep(0.19,0.28,cosine)
            .mul(float(1).sub(smoothstep(0.02,0.04,k)))
            .mul(allowFastSolar);
          If(fast.lessThan(1),()=>{
            Loop(SUN_STEPS, ({ i: j }) => {
              const v = float(j).add(0.5).div(SUN_STEPS);
              const ps = p.add(sun.mul(sunSpan.mul(v.mul(v))));
              odSun.addAssign(density(heightAboveSurface(ps)).mul(sunSpan).mul(v).mul(2 / SUN_STEPS));
            });
          });
          const column=dens.mul(scaleHeight).mul(1-Math.exp(-6)).div(cosine.max(0.01).mul(k.add(1)));
          odSun.assign(mix(odSun,column,fast));

          // 逐采样点的透过率：用「到当前采样点为止」的光学厚度，
          // 而不是最终厚度回代，否则近处采样被过度衰减。
          const odPartial = od.add(dens.mul(dt).mul(0.5));
          const extinction = exp(extinctionCoeff.mul(odPartial.add(odSun)).negate());
          inscatter.addAssign(extinction.mul(dens.mul(dt).mul(lit)));
        });
        od.addAssign(dens.mul(dt));
      });

      return vec4(inscatter.mul(phaseCoeff).mul(sunIntensity).mul(stellarTint), od);
    },
  );

  const transmittance = (opticalDepth: Node<'float'>): Node<'vec3'> =>
    exp(extinctionCoeff.mul(opticalDepth).negate());

  function transport(d:Node<'vec3'>, limit:Node<'float'>, strength:Node<'float'>, surface=true, skipClouds?:Node<'float'>) {
    const o=cameraPlanetPos;
    const air=scatter(o,d,float(0),limit);
    const u=scaled(o,topAxisScaleY), v=scaled(d,topAxisScaleY);
    const a=dot(v,v);
    const closest=dot(u,v).negate().div(a);
    const offset=u.add(v.mul(closest));
    const halfChord=max(atmosphereRadius.mul(atmosphereRadius).sub(dot(offset,offset)),0).div(a).sqrt();
    const entry=max(0,closest.sub(halfChord));
    const skip=skipClouds ?? float(0);
    const volume=clouds.trace(o,d,sunDirection,planetRadius,limit,entry,stellarTint,skip,float(!surface && temperate ? 1 : 0));
    const direct=transmittance(air.w);
    // Approximate diffuse twilight over the visible atmospheric column.
    // The optical depth keeps this term zero in vacuum and on short rays.
    const middle=entry.add(min(limit,closest.add(halfChord))).mul(0.5);
    const mu=dot(normalize(u.add(v.mul(middle))),sunDirection);
    const twilight=smoothstep(-0.24,0.09,mu).mul(float(1).sub(smoothstep(0,0.34,mu)));
    // Warm, long paths near the solar horizon, cooler short paths overhead.
    // Couple diffuse sky to the column, never to a screen-space horizon.
    const elevation=abs(dot(normalize(u),v));
    const rim=exp(elevation.mul(-7));
    const toward=dot(d,sunDirection).mul(0.5).add(0.5);
    // 行星近地暮光：向阳地平线呈澄澈琥珀金橘、背阳呈现柔珊瑚粉（金星带）、天顶呈清透暮蓝紫（轨道平滑退回物理晨昏线）
    const warm=mix(vec3(0.76,0.54,0.66),vec3(1.06,0.72,0.44),toward);
    const sky=mix(vec3(0.24,0.28,0.62),warm,rim);
    const near=float(1).sub(smoothstep(12000,80000,length(u).sub(planetRadius)));
    const diffuse=temperate ? mix(vec3(0.36,0.17,0.105),sky,near) : vec3(0.36,0.17,0.105);
    const indirect=vec3(1).sub(direct).mul(diffuse).mul(twilight).mul(stellarTint);
    const altitude = length(u).sub(planetRadius);
    const orbit = smoothstep(42000, 200000, altitude);
    // At altitude, starlight crosses a long, thin chord. Preserve the cool
    // grazing colour before the display curve. The glow and the physical
    // column use the same solar direction and never illuminate the night arc.
    const impact = length(offset);
    const h = impact.sub(planetRadius);
    const tangency = smoothstep(-0.042, -0.001, h.div(planetRadius));
    const limb = tangency.mul(exp(h.max(0).div(scaleHeight.mul(-2.4))))
      .mul(smoothstep(0, 0.55, dot(offset.div(impact.max(1)),sunDirection)))
      .mul(smoothstep(0, planetRadius, closest)).mul(orbit);
    const rimLight = temperate ? vec3(0.12, 0.48, 0.92).mul(limb).mul(stellarTint) : vec3(0);
    const daylight = smoothstep(0.04, 0.45, mu);
    const low = mix(vec3(1), vec3(0.68, 0.90, 1.08), daylight);
    const cooling = temperate ? mix(low, vec3(0.38, 0.77, 1.04), orbit) : vec3(1);
    // 近地清透粉青地平线：沿视线仰角带轻柔提亮，4–18 km 平滑归零，V03/轨道零污染。
    const skyElev = abs(dot(normalize(u), v));
    const sunElevation = dot(normalize(u), sunDirection);
    const horizonGlow = temperate
      ? vec3(0.085, 0.112, 0.148).mul(exp(skyElev.mul(-9.0)))
        .mul(smoothstep(0.18, 0.50, sunElevation))
        .mul(float(1).sub(smoothstep(4000, 18000, altitude)))
      : vec3(0);
    let scatterLight = air.xyz.add(indirect).mul(cooling).add(rimLight).add(horizonGlow);
    const nightAlt = float(1).sub(smoothstep(4500, 16000, altitude));
    const nightMask = float(1).sub(smoothstep(-0.18, -0.02, sunElevation));
    const nightWeight = nightMask.mul(nightAlt);
    const nightTint = mix(stellarTint, vec3(1), 0.85);
    if (!surface && temperate) {
      const moonDir = clouds.moonDir;
      const moonIntensity = clouds.moonIntensity;
      const nightAdd = Fn(() => {
        const acc = vec3(0).toVar();
        If(nightWeight.greaterThan(0.001),()=>{
          const skyElevClamped = clamp(dot(d, normalize(u)), 0, 1);
          const midMix = smoothstep(0.0, 0.22, skyElevClamped);
          const zenithMix = smoothstep(0.14, 0.48, skyElevClamped);
          const baseSky = mix(
            mix(vec3(...NIGHT_PALETTE.horizon), vec3(...NIGHT_PALETTE.midSky), midMix),
            vec3(...NIGHT_PALETTE.zenith),
            zenithMix,
          );
          const horizonMistBand = vec3(...NIGHT_PALETTE.horizon).mul(exp(skyElevClamped.mul(-8.5)).mul(0.24));
          const moonCos = clamp(dot(d, moonDir), 0, 1);
          const mc2 = moonCos.mul(moonCos);
          const mc4 = mc2.mul(mc2);
          const mc8 = mc4.mul(mc4);
          const mc14 = mc8.mul(mc4).mul(mc2);
          const mc16 = mc8.mul(mc8);
          const mc32 = mc16.mul(mc16);
          const moonSide = dot(d, moonDir).mul(0.5).add(0.5);
          const skyBody = baseSky.add(horizonMistBand).mul(mix(float(0.68), float(1.10), moonSide));
          const haloHorizFade = smoothstep(-0.04, 0.14, dot(d, normalize(u)));
          const haloFar = mc14.mul(vec3(...NIGHT_PALETTE.moonHaloFar)).mul(mix(float(0.55), float(1.0), haloHorizFade));
          const haloNear = mc32.mul(mc16).mul(mc4).mul(vec3(...NIGHT_PALETTE.moonHaloNear));
          const moonCorona = exp(moonCos.sub(1).mul(950.0)).mul(vec3(0.32, 0.82, 0.98));
          const moonHalo = haloFar.add(haloNear).add(moonCorona).mul(moonIntensity);
          const nightAirglow = skyBody.add(moonHalo).mul(nightWeight).mul(nightTint);

          const galLat = dot(d, galNormal);
          const galSide = normalize(cross(galNormal, galCore));
          const galLon = dot(d, galSide);
          const coreAlign = dot(d, galCore);
          const galPos = vec3(galLon.mul(3.6), galLat.mul(13.5), coreAlign.mul(3.6));
          const nWarp = mx_noise_float(galPos.mul(0.65).add(vec3(1.7, 0.9, 2.3)));
          const nDetail = mx_noise_float(galPos.mul(1.65).add(vec3(nWarp.mul(0.9))));
          const nFine = mx_noise_float(galPos.mul(3.4).sub(vec3(nDetail.mul(0.55))));
          const warpedLat = galLat.add(nWarp.sub(0.5).mul(0.095));
          const outerRibbon = exp(warpedLat.mul(warpedLat).mul(-22.0));
          const innerRibbon = exp(warpedLat.mul(warpedLat).mul(-62.0));
          const dustRift = float(1).sub(exp(galLat.add(nDetail.sub(0.5).mul(0.055)).pow(2).mul(-250.0))
            .mul(smoothstep(0.18, 0.72, nDetail.add(0.35))).mul(0.70));
          const coreGain = float(0.45).add(smoothstep(-0.35, 0.85, coreAlign).mul(0.85));
          const filament = smoothstep(-0.35, 0.65, nDetail.mul(0.65).add(nFine.mul(0.35)));
          const knot = smoothstep(0.34, 0.82, nFine.add(0.22)).mul(innerRibbon);
          const galHorizonFade = smoothstep(-0.04, 0.14, dot(d, normalize(u)));
          const moonHaloRecede = float(1).sub(mc4.mul(mc2).mul(moonIntensity).mul(0.85));
          const outerCol = vec3(0.004, 0.022, 0.052);
          const innerCol = vec3(0.010, 0.042, 0.088);
          const knotCol = vec3(0.020, 0.064, 0.115);
          const milkySilk = outerCol.mul(outerRibbon).mul(filament.mul(0.65).add(0.35))
            .add(innerCol.mul(innerRibbon).mul(filament.mul(0.75).add(0.25)))
            .add(knotCol.mul(knot).mul(0.24))
            .mul(dustRift)
            .mul(coreGain)
            .mul(galHorizonFade)
            .mul(moonHaloRecede)
            .mul(0.45)
            .mul(nightWeight)
            .mul(nightTint);
          acc.assign(nightAirglow.add(milkySilk));
        });
        return acc;
      })();
      scatterLight = scatterLight.add(nightAdd);
    }
    const shade=surface ? clouds.shadowMasked(o.add(d.mul(limit)),sunDirection,planetRadius,
      max(skip,smoothstep(155000,180000,altitude))) : float(1);
    const skyHaze = scatterLight.mul(strength);
    const farClouds = (!surface && temperate)
      ? clouds.impasto(o, d, sunDirection, planetRadius, stellarTint, skip, skyHaze)
      : vec4(0, 0, 0, 1);
    const bgRadiance = skyHaze.mul(farClouds.w).add(farClouds.xyz);
    let bgTrans = mix(vec3(1), direct, strength).mul(farClouds.w);
    if (!surface && temperate) {
      const moonCosBg = clamp(dot(d, clouds.moonDir), 0, 1);
      const moonDiscProtect = smoothstep(0.9975, 0.9993, moonCosBg);
      const b2 = moonCosBg.mul(moonCosBg);
      const b4 = b2.mul(b2);
      const b8 = b4.mul(b4);
      const b14 = b8.mul(b4).mul(b2);
      const moonHaloDim = b14.mul(clouds.moonIntensity);
      const horizDim = exp(abs(dot(normalize(u), v)).mul(-6.0));
      const starDim = clamp(
        float(1).sub(moonHaloDim.mul(float(1).sub(moonDiscProtect)).mul(0.80))
          .sub(horizDim.mul(float(1).sub(moonDiscProtect)).mul(0.68)),
        0.16,
        1.0,
      );
      bgTrans = bgTrans.mul(mix(float(1), starDim, nightWeight));
    }
    let radiance = bgRadiance.mul(volume.w).add(volume.xyz);
    let transmission = bgTrans.mul(volume.w);
    // 近地指数高度雾：白昼/黄昏渐进空气透视 + 夜间统一冷青蓝低空雾带，0–16 km 生效，轨道与 V03(30km) 严格归零。
    if (surface && temperate) {
      const fogAlt = nightAlt;
      const fogDay = smoothstep(-0.04, 0.36, sunElevation);
      const fogDusk = smoothstep(-0.16, 0.04, sunElevation).mul(float(1).sub(smoothstep(0.05, 0.32, sunElevation)));
      const surfPos = o.add(d.mul(limit));
      const surfH = max(0, heightAboveSurface(scaled(surfPos, axisScaleY)));
      const valleyFactor = exp(surfH.div(float(-3200)));
      const fogRaw = float(1).sub(exp(limit.mul(-0.000135).mul(valleyFactor.mul(0.55).add(0.45))))
        .mul(smoothstep(130, 900, limit));
      const fogAmt = clamp(fogRaw, 0, 0.50).mul(fogAlt).mul(strength).mul(fogDay.add(fogDusk.mul(0.55)));
      const dayFogCol = vec3(0.32, 0.58, 0.92);
      const duskFogCol = mix(vec3(0.48, 0.38, 0.58), vec3(0.76, 0.56, 0.44), toward);
      const fogColor = mix(duskFogCol, dayFogCol, fogDay).mul(stellarTint);
      radiance = radiance.mul(float(1).sub(fogAmt)).add(fogColor.mul(fogAmt));
      transmission = transmission.mul(float(1).sub(fogAmt));

      const nightFogMask = nightWeight.mul(strength);
      const relH = max(0, surfH.sub(max(0, altitude.max(0).sub(25))));
      const lowMist = float(1).sub(exp(max(0, limit.sub(12)).mul(-0.0055))).mul(0.42).mul(exp(relH.mul(-1 / 55)));
      const farFog = float(1).sub(exp(max(0, limit.sub(20)).mul(-0.00058))).mul(0.985);
      const nightFogAmt = clamp(float(1).sub(float(1).sub(lowMist).mul(float(1).sub(farFog))), 0, 0.985).mul(nightFogMask);
      const moonSideS = dot(d, clouds.moonDir).mul(0.5).add(0.5);
      const moonCosS = clamp(dot(d, clouds.moonDir), 0, 1);
      const m2 = moonCosS.mul(moonCosS);
      const m4 = m2.mul(m2);
      const m14 = m4.mul(m4).mul(m4).mul(m2);
      const nightFogCol = vec3(...NIGHT_PALETTE.horizon).mul(mix(float(0.72), float(1.08), moonSideS))
        .add(vec3(...NIGHT_PALETTE.moonHaloFar).mul(m14).mul(clouds.moonIntensity).mul(0.55))
        .mul(nightTint);
      radiance = radiance.mul(float(1).sub(nightFogAmt)).add(nightFogCol.mul(nightFogAmt));
      transmission = transmission.mul(float(1).sub(nightFogAmt));
    }
    return {
      radiance,
      transmission,
      sunVisibility:mix(shade,float(1),smoothstep(68000,155000,altitude)),
    };
  }

  return {
    get shape() { return activeShape; },
    clouds, transport,
    cameraPlanetPos,
    sunDirection,
    stellarTint,
    galNormal,
    galCore,
    planetRadius,
    atmosphereRadius,
    scaleHeight,
    rayleigh,
    sunIntensity,
    time,
    axisScaleY,
    topAxisScaleY,
    allowFastSolar,
    setShape,
    scatter,
    transmittance,
  };
};

/** Camera-centred background. The analytic ray interval, not the sphere
 * triangles, defines the top of the atmosphere. The sun remains in space. */
export type AuroraMode = 'none' | 'ice' | 'polar';

export const createSkyMesh = (
  nodes: AtmosphereNodes,
  bodyRadius: number,
  atmosphereHeight: number,
  auroraMode: boolean | AuroraMode = false,
): Mesh => {
  const mode: AuroraMode = auroraMode === true ? 'ice' : auroraMode === false ? 'none' : auroraMode;
  const shape = nodes.shape ?? { kind: 'sphere', radius: bodyRadius };
  const [Ra] = shellAxes(shape, atmosphereHeight);
  nodes.planetRadius.value = Ra - atmosphereHeight;
  nodes.atmosphereRadius.value = Ra;
  const geometry = new SphereGeometry(1, 48, 32);
  const material = new MeshBasicNodeMaterial();
  material.side = BackSide;
  material.transparent = true;
  material.depthWrite = false;
  material.blending = CustomBlending;
  material.blendSrc = OneFactor;
  material.blendDst = OneMinusSrcAlphaFactor;

  const o = nodes.cameraPlanetPos;
  const d = normalize(positionWorld);
  const tExit = length(o).add(nodes.atmosphereRadius);
  const {radiance,transmission:T}=nodes.transport(d,tExit,float(1),false);
  // The actual primary and moons are drawn behind the atmosphere. Preserve
  // resolved bodies through clear air and attenuate all of them under clouds.
  if (mode !== 'none') {
    // Polar curtains follow local azimuth. Sampling the 3D horizontal
    // vector avoids seams at the poles and keeps rays vertical on slopes.
    const up = normalize(o);
    const elev = dot(d, up);
    const horiz = d.sub(up.mul(elev));
    const direction = horiz.div(max(length(horiz), 0.001));
    const drift = nodes.time.mul(0.036);
    const ripple = direction.mul(2.9).add(vec3(drift, drift.mul(0.3), 1.7));
    const wave = mx_noise_float(ripple).mul(0.125)
      .add(mx_noise_float(ripple.mul(3.2)).mul(0.032));
    const baseA = wave.add(0.231);
    const baseB = mx_noise_float(direction.mul(2.1).sub(drift)).mul(0.14).add(0.38);
    const curtain = (x: Node<'float'>) => smoothstep(-0.033, 0.013, x)
      .mul(exp(x.max(0).mul(-11))).add(exp(x.mul(x).mul(-54)).mul(0.17));
    const bandA = curtain(elev.sub(baseA));
    const bandB = curtain(elev.sub(baseB)).mul(0.52);
    const lines = direction.add(up.mul(elev.mul(0.074)));
    const rayNoise = mx_noise_float(lines.mul(31).add(drift));
    const rayFine = mx_noise_float(lines.mul(99).sub(drift));
    const rays = smoothstep(-0.43, 0.63, rayNoise.mul(0.60).add(rayFine.mul(0.40))).mul(0.76).add(0.24);
    const density = smoothstep(-0.61, 0.56, mx_noise_float(direction.mul(1.7).add(drift.mul(0.1))));
    const altMask = smoothstep(0.02, 0.14, elev).mul(float(1).sub(smoothstep(0.42, 0.82, elev)))
      .mul(density.mul(0.7).add(0.30));
    const oblateAlt = length(o.mul(vec3(1, nodes.axisScaleY, 1))).sub(nodes.planetRadius);
    const nearSurface = float(1).sub(smoothstep(45_000, 220_000, oblateAlt));
    const sunMu = dot(up, nodes.sunDirection);
    const twilightBoost = mode === 'polar'
      ? float(1.15).mul(float(1).sub(smoothstep(-0.08, 0.04, sunMu)))
      : float(1.30).mul(float(1).sub(smoothstep(-0.04, 0.27, sunMu)));
    const latMask = mode === 'polar'
      ? smoothstep(0.68, 0.86, abs(dot(up, nodes.clouds.spinAxis)))
      : float(1);

    const hGrad = smoothstep(-0.018, 0.126, elev.sub(baseA));
    const upperCol = mix(vec3(0.08, 0.78, 1.05), vec3(0.46, 0.18, 0.92), smoothstep(0.26, 0.56, elev));
    const auroraCol = mix(vec3(0.05, 1.10, 0.78), upperCol, hGrad);
    const aurora = auroraCol
      .mul(bandA.add(bandB))
      .mul(rays)
      .mul(altMask)
      .mul(twilightBoost)
      .mul(latMask)
      .mul(nearSurface);
    material.colorNode = radiance.add(aurora);
    const auroraLum = clamp(dot(aurora, vec3(0.25, 0.60, 0.15)), 0, 0.52);
    material.opacityNode = clamp(float(1).sub(clamp(T.x.add(T.y).add(T.z).div(3),0,1)).add(auroraLum), 0, 1);
  } else {
    material.colorNode = radiance;
    material.opacityNode = float(1).sub(clamp(T.x.add(T.y).add(T.z).div(3),0,1));
  }

  const mesh = new Mesh(geometry, material);
  mesh.scale.setScalar(Ra);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  return mesh;
};

/** 同步每帧 uniform。相机位置用行星固定系双精度量，转 float32 只影响大气积分尺度。 */
export const updateAtmosphere = (
  nodes: AtmosphereNodes,
  cameraPlanetPos: readonly [number, number, number],
  sunDir: readonly [number, number, number],
  time: number,
): void => {
  nodes.cameraPlanetPos.value.set(cameraPlanetPos[0], cameraPlanetPos[1], cameraPlanetPos[2]);
  nodes.sunDirection.value.set(sunDir[0], sunDir[1], sunDir[2]);
  nodes.time.value = time;
  // 球面相干盛行风刚体旋转（约 22 m/s 切向风速）：整块云团沿盛行风向连续漂移，零径向穿膜与原地消长
  const rPlanet = Math.max(100_000, nodes.planetRadius.value);
  const windAngle = -(time * 22) / rPlanet;
  const microConvect = ((time * 0.65) % 5200 + 5200) % 5200;
  nodes.clouds.wind.value.set(Math.cos(windAngle), Math.sin(windAngle), microConvect);
  const sRatio = nodes.axisScaleY.value;
  const camAlt = Math.hypot(cameraPlanetPos[0], cameraPlanetPos[1] * sRatio, cameraPlanetPos[2]) - rPlanet;
  const ot = Math.max(0, Math.min(1, (camAlt - 14_000) / (140_000 - 14_000)));
  nodes.clouds.shadowOrbit.value = ot * ot * (3 - 2 * ot);
};

/** 释放天空壳资源。 */
export const disposeSkyMesh = (mesh: Mesh): void => {
  mesh.geometry.dispose();
  (mesh.material as MeshBasicNodeMaterial).dispose();
};
