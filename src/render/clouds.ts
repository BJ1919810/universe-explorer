/**
 * Spherical cloud shell. Near views integrate a lit volume. In orbit a
 * single optical column replaces the march, with a continuous overlap.
 * Each material owns its texture and shares immutable 48³ noise bytes.
 */
import { Color, Data3DTexture, LinearFilter, RGBAFormat, RepeatWrapping, Vector3 } from 'three/webgpu';
import {
  Fn, If, Loop, Break, abs, clamp, cross, dot, exp, float, fract, int, length, max, min, mix, normalize,
  pow, screenCoordinate, smoothstep, texture3D, renderGroup, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import { macroWeatherField, macroWeatherSynoptic, orbitalWeather, type MacroSynoptic } from './orbitalWeather.ts';
import { createHorizonImpastoClouds } from './impastoClouds.ts';
import { NIGHT_PALETTE } from './nightSky.ts';
import { mulberry32 } from '../core/hash.ts';
import type { BodyShape } from '../planet/shape.ts';

const SIZE = 48;

export const cloudBand = (atmosphereHeight: number) => ({
  base: atmosphereHeight * 0.020,
  top: atmosphereHeight * 0.105,
});

let cachedCloudBytes: Uint8Array | null = null;

function buildPeriodicWorley(period: number, seed: number): Float32Array {
  const rng = mulberry32(seed);
  const totalCells = period * period * period;
  const pts = new Float32Array(totalCells * 3);
  for (let i = 0; i < totalCells; i++) {
    pts[i * 3] = rng();
    pts[i * 3 + 1] = rng();
    pts[i * 3 + 2] = rng();
  }

  const out = new Float32Array(SIZE * SIZE * SIZE);
  const invSize = period / SIZE;
  let idx = 0;
  for (let z = 0; z < SIZE; z++) {
    const fz = z * invSize;
    const cz = Math.floor(fz);
    for (let y = 0; y < SIZE; y++) {
      const fy = y * invSize;
      const cy = Math.floor(fy);
      for (let x = 0; x < SIZE; x++) {
        const fx = x * invSize;
        const cx = Math.floor(fx);
        let minD2 = 9.0;
        for (let dz = -1; dz <= 1; dz++) {
          const oz = cz + dz;
          const nzOff = ((oz + period) % period) * period;
          const dzBase = oz - fz;
          for (let dy = -1; dy <= 1; dy++) {
            const oy = cy + dy;
            const nyOff = (nzOff + ((oy + period) % period)) * period;
            const dyBase = oy - fy;
            const dzy2 = dzBase * dzBase + dyBase * dyBase;
            if (dzy2 >= minD2) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const ox = cx + dx;
              const ci = (nyOff + ((ox + period) % period)) * 3;
              const px = ox + pts[ci]! - fx;
              const py = dyBase + pts[ci + 1]!;
              const pz = dzBase + pts[ci + 2]!;
              const d2 = px * px + py * py + pz * pz;
              if (d2 < minD2) minD2 = d2;
            }
          }
        }
        const d = Math.min(1, Math.sqrt(minD2));
        out[idx++] = 1 - d;
      }
    }
  }
  return out;
}

function buildPeriodicValueNoise(period: number, seed: number): Float32Array {
  const rng = mulberry32(seed);
  const grid = new Float32Array(period * period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();

  const sampleGrid = (x: number, y: number, z: number): number =>
    grid[((z % period) * period + (y % period)) * period + (x % period)]!;

  const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

  const out = new Float32Array(SIZE * SIZE * SIZE);
  const invSize = period / SIZE;
  let idx = 0;
  for (let z = 0; z < SIZE; z++) {
    const fz = z * invSize;
    const z0 = Math.floor(fz);
    const z1 = (z0 + 1) % period;
    const tz = fade(fz - z0);
    for (let y = 0; y < SIZE; y++) {
      const fy = y * invSize;
      const y0 = Math.floor(fy);
      const y1 = (y0 + 1) % period;
      const ty = fade(fy - y0);
      for (let x = 0; x < SIZE; x++) {
        const fx = x * invSize;
        const x0 = Math.floor(fx);
        const x1 = (x0 + 1) % period;
        const tx = fade(fx - x0);

        const c000 = sampleGrid(x0, y0, z0);
        const c100 = sampleGrid(x1, y0, z0);
        const c010 = sampleGrid(x0, y1, z0);
        const c110 = sampleGrid(x1, y1, z0);
        const c001 = sampleGrid(x0, y0, z1);
        const c101 = sampleGrid(x1, y0, z1);
        const c011 = sampleGrid(x0, y1, z1);
        const c111 = sampleGrid(x1, y1, z1);

        const x00 = lerp(c000, c100, tx);
        const x10 = lerp(c010, c110, tx);
        const x01 = lerp(c001, c101, tx);
        const x11 = lerp(c011, c111, tx);
        const y0v = lerp(x00, x10, ty);
        const y1v = lerp(x01, x11, ty);
        out[idx++] = lerp(y0v, y1v, tz);
      }
    }
  }
  return out;
}

function getCloudVolumeBytes(): Uint8Array {
  if (cachedCloudBytes !== null) return cachedCloudBytes;

  const w4 = buildPeriodicWorley(4, 0x63ad20e7);
  const w6 = buildPeriodicWorley(6, 0x19f3a41b);
  const w8 = buildPeriodicWorley(8, 0x5c2e91d3);
  const w12 = buildPeriodicWorley(12, 0x8b44c729);
  const p3 = buildPeriodicValueNoise(3, 0x3a91e511);
  const p6 = buildPeriodicValueNoise(6, 0x7d12b84f);

  const count = SIZE * SIZE * SIZE;
  const bytes = new Uint8Array(count * 4);
  const clampByte = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));

  for (let i = 0; i < count; i++) {
    // R: Perlin-Worley 积云主形体（饱满平滑的 3D 圆顶团块）
    const worleyBase = w4[i]! * 0.64 + w8[i]! * 0.26 + w12[i]! * 0.10;
    const perlinBase = p3[i]! * 0.68 + p6[i]! * 0.32;
    const lo = (1 - worleyBase) * 0.76;
    const pw = Math.max(0, Math.min(1, (perlinBase - lo) / Math.max(0.10, 1 - lo)));
    const rVal = pw * 0.65 + worleyBase * 0.35;

    // G: 中频花椰菜圆瓣（雕刻侧壁与顶冠起伏）
    const gVal = w6[i]! * 0.64 + w12[i]! * 0.36;

    // B: 高频近景蓬松细瓣（近观与穿云的圆润卷边）
    const bVal = w12[i]!;

    // A: 平滑连续的宏观天气系统（零拉花、零雪花噪点）
    const aVal = p3[i]! * 0.74 + p6[i]! * 0.26;

    bytes[i * 4] = clampByte(rVal);
    bytes[i * 4 + 1] = clampByte(gVal);
    bytes[i * 4 + 2] = clampByte(bVal);
    bytes[i * 4 + 3] = clampByte(aVal);
  }
  cachedCloudBytes = bytes;
  return bytes;
}

export function createCumulusTexture(): Data3DTexture {
  const map = new Data3DTexture(getCloudVolumeBytes(), SIZE, SIZE, SIZE);
  map.format = RGBAFormat;
  map.wrapS = map.wrapT = map.wrapR = RepeatWrapping;
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}

type V = Node<'vec3'>;
type F = Node<'float'>;

export function createCloudVolume(shape: BodyShape | undefined, atmosphereHeight: number) {
  const { base, top } = cloudBand(atmosphereHeight);
  const deckThickness = top - base;
  const field = createCumulusTexture();
  const enabled = uniform(0).setGroup(renderGroup);
  const spinAxis = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
  const moonDir = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
  const moonIntensity = uniform(0).setGroup(renderGroup);
  // wind = (cos(windAngle), sin(windAngle), microConvectMeters)：沿 spinAxis 刚体球面切向旋转，零径向穿膜
  const wind = uniform(new Vector3(1, 0, 0)).setGroup(renderGroup);
  const ratio = shape?.kind === 'oblate' ? shape.a / shape.b : 1;
  const metricY = uniform(ratio).setGroup(renderGroup);
  const metric = vec3(1, metricY, 1);
  const middle = base + 0.36 * deckThickness;
  const shadowHeight = uniform(middle).setGroup(renderGroup);
  const shadowOrbit = uniform(0).setGroup(renderGroup);
  const densityScale = uniform(1).setGroup(renderGroup);
  const cloudTint = uniform(new Color(1, 1, 1)).setGroup(renderGroup);

  const sample4 = (p: V, worldPeriod: number) => texture3D(field, p.div(worldPeriod), 0);

  /**
   * 球面相干盛行风刚体旋转（Rodrigues 公式）：
   * 所有气候层、云体主形体与花椰菜细节共旋且严格保持 |q| === |p|（零径向漂移、零轴置换错切），
   * 云团整块沿行星盛行风向平稳飘过天际，绝不再“凭空凝聚/原地消散”。
   */
  const advect = (p: V) => {
    const c = wind.x;
    const s = wind.y;
    const axp = cross(spinAxis, p);
    const adp = dot(spinAxis, p);
    return p.mul(c).add(axp.mul(s)).add(spinAxis.mul(adp.mul(float(1).sub(c))));
  };

  /**
   * 统一宏观天气覆盖场（与 orbitalWeather 共享 4250 km 天气系统、2350 km 锋面与 760/240 km 层）：
   * 轨道与近景云团严格出现在同一地理经纬度，绝不“远看有、凑近没并在别处长出”。
   */
  const weatherCoverage = (q: V, synoptic?: MacroSynoptic) => macroWeatherField(field, q, synoptic).cover;

  /**
   * 单层统一 3D 体积积云密度（全部尺度共享同一刚体风场坐标 q 与同一 145/52 km 宏观积云包络）：
   *  - 宏观包络 `orbitTex(145 km) + orbitSub(52 km)` 在所有高度保持锚定；
   *  - 近景（1 - orbit）以 `27.4 km` 积云塔与 `6.3 km` 花椰菜侧瓣在原位雕刻立体层次，零变形搬家。
   */
  const sampleCloud = (q: V, h: F, detail: F, orbit: F, cov: F, footprint: F, nightLift: F) => {
    const towerTop = mix(float(0.36), float(0.98), smoothstep(0.05, 0.85, cov));
    const hNorm = clamp(h.sub(base).div(max(1, float(deckThickness).mul(towerTop))), 0, 1);

    // 真实积云垂直廓线：平实凝结底 + 饱满圆顶云冠
    const bottomCap = smoothstep(0.0, 0.16, hNorm);
    const topCap = float(1).sub(smoothstep(0.54, 1.0, hNorm));
    const heightEnv = bottomCap.mul(topCap);

    const orbitTex = sample4(q, 145000);
    const orbitSub = sample4(q.add(vec3(19000, 31000, 11000)), 52000);
    const macroBase = orbitTex.r.mul(0.62).add(orbitSub.r.mul(0.38));
    const nearSculpt = float(0.5).toVar();
    If(orbit.lessThan(0.98), () => {
      const nearTex = sample4(q, 27400);
      nearSculpt.assign(nearTex.r.mul(0.70).add(nearTex.g.mul(0.30)));
    });
    const baseShape = clamp(macroBase.add(nearSculpt.sub(0.5).mul(0.52).mul(float(1).sub(orbit))), 0, 1);

    const anvilTaper = mix(float(0.84), float(1.16), hNorm);
    const shapeSignal = baseShape.mul(heightEnv);
    const threshold = float(1).sub(cov.mul(0.95)).mul(anvilTaper).mul(mix(float(0.36), float(0.34), orbit)).add(nightLift.mul(0.09));
    // A distant ray may cross a whole billow in one interval. Filter the
    // boundary before extinction, so adjacent rays cannot resolve slices.
    // WP3：收紧云体密度边界，雕塑饱满挺拔的手绘感积云轮廓。
    const softness = mix(float(0.18), float(0.24), orbit).add(nightLift.mul(0.11));
    const blur = footprint.mul(mix(float(0.092), float(0.165), nightLift));
    const coarse = smoothstep(threshold.sub(blur), threshold.add(softness).add(blur), shapeSignal).toVar();

    // 近景 3D 花椰菜球瓣雕刻（仅当 detail > 0.02 时执行纹理采样，轨道零额外开销；仅加极微弱内部热对流不改变云团位置）
    If(detail.greaterThan(0.02), () => {
      const midTex = sample4(q.add(vec3(1700, 2900, 1100)).add(spinAxis.mul(wind.z)), 6300);
      const billow = midTex.g.mul(0.64).add(midTex.b.mul(0.36));
      const edgeBand = float(1).sub(coarse).mul(0.58).add(0.42);
      coarse.assign(coarse.sub(float(1).sub(billow).mul(edgeBand).mul(detail).mul(0.34)).max(0));
    });
    return smoothstep(0.002, mix(float(0.54), float(0.60), orbit), coarse).mul(heightEnv.sqrt());
  };

  /** 快速廉价自阴影采样（与 sampleCloud 共享 145/52 km 包络 + 27.4 km 雕刻），杜绝云影错位。 */
  const sampleLightDensity = (q: V, h: F, orbit: F, cov: F) => {
    const towerTop = mix(float(0.36), float(0.98), smoothstep(0.05, 0.85, cov));
    const hNorm = clamp(h.sub(base).div(max(1, float(deckThickness).mul(towerTop))), 0, 1);
    const heightEnv = smoothstep(0.0, 0.16, hNorm).mul(float(1).sub(smoothstep(0.54, 1.0, hNorm)));
    const orbitTex = sample4(q, 145000).r;
    const orbitSub = sample4(q.add(vec3(19000, 31000, 11000)), 52000).r;
    const macroBase = orbitTex.mul(0.62).add(orbitSub.mul(0.38));
    const nearSculpt = float(0.5).toVar();
    If(orbit.lessThan(0.98), () => {
      nearSculpt.assign(sample4(q, 27400).r);
    });
    const shape = clamp(macroBase.add(nearSculpt.sub(0.5).mul(0.52).mul(float(1).sub(orbit))), 0, 1);
    const shapeVal = shape.mul(heightEnv);
    const threshold = float(1).sub(cov.mul(0.95)).mul(mix(float(0.42), float(0.38), orbit));
    return smoothstep(threshold, threshold.add(0.24), shapeVal).mul(densityScale);
  };

  const hgPhase = (cosT: F, g: number) => {
    const g2 = g * g;
    return float(1 - g2).div(float(1 + g2).sub(cosT.mul(2 * g)).max(0.05).pow(1.5).mul(4 * Math.PI));
  };

  // 地表/海面云影：仅 3 次纹理采样，与头顶漂移云团 100% 同向同步
  const shadow = Fn(([surface, sun, r]: readonly [V, V, F]) => {
    const p = surface.mul(metric), v = sun.mul(metric);
    const mu = dot(normalize(p), sun);
    const shade = float(1).toVar();
    If(enabled.greaterThan(0).and(mu.greaterThan(0)), () => {
      const a = dot(v, v), b = dot(p, v);
      const dh = r.add(shadowHeight).sub(length(p)).max(0);
      const delta = dh.mul(length(p).mul(2).add(dh));
      const t = delta.div(b.add(b.mul(b).add(a.mul(delta)).sqrt()).max(1));
      const pt = p.add(v.mul(t));
      const qt = advect(pt);
      const cov = weatherCoverage(qt);
      const rho = sampleLightDensity(qt, float(middle), shadowOrbit, cov);
      shade.subAssign(rho.mul(0.58).mul(smoothstep(0, 0.18, mu)));
    });
    return shade;
  });

  const shadowMasked = Fn(([surface, sun, r, skip]: readonly [V, V, F, F]) => {
    const shade = float(1).toVar();
    If(skip.lessThan(0.5), () => {
      shade.assign(shadow(surface, sun, r));
    });
    return shade;
  });

  const trace = Fn(([o, d, sun, r, limit, entry, stellarTint, skip, paintedSky]: readonly [V, V, V, F, F, F, V, F, F]) => {
    const sum = vec3(0).toVar();
    const transmission = float(1).toVar();
    const mask = float(0).toVar();
    const p = o.mul(metric), v = d.mul(metric), vv = dot(v, v);
    const closest = dot(p, v).negate().div(vv);
    const radial = length(p.add(v.mul(closest)));
    const chord = (height: number) => {
      const radius = r.add(height);
      return max(radius.sub(radial).mul(radius.add(radial)), 0).div(vv).sqrt();
    };
    const outer = chord(top), inner = chord(base);
    const begin = max(0, closest.sub(outer));
    const altitude = length(p).sub(r);
    const orbit = smoothstep(14000, 140000, altitude);
    const distant = smoothstep(85000, 210000, altitude);
    const farBlend = smoothstep(5000, 22000, altitude);
    const painted = paintedSky.mul(float(1).sub(smoothstep(4500, 13500, altitude)));
    const horizon = mix(mix(float(38000), float(34000), painted), mix(float(96000), float(540000), orbit), farBlend);
    const end = min(min(limit, closest.add(outer)), entry.add(horizon));
    const gapStart = max(begin, closest.sub(inner)), gapEnd = min(end, closest.add(inner));
    const gap = max(0, gapEnd.sub(gapStart));
    const span = end.sub(begin).sub(gap);

    const active = enabled.greaterThan(0).and(span.greaterThan(1)).and(skip.lessThan(0.5));
    // One optical column at orbital distance. Fade through the same spherical
    // interval as the volume, including grazing rays that only touch the top.
    const farLight = vec3(0).toVar();
    const farMask = float(0).toVar();
    If(active.and(distant.greaterThan(0)), () => {
      const t = begin.add(min(span, gapStart.sub(begin)).mul(0.48));
      const point = p.add(v.mul(t));
      const up = normalize(point);
      const q = advect(up.mul(r));
      const weather = orbitalWeather(field, q);
      const mu = dot(up, sun);
      const grazing = abs(dot(up, d));
      const visibility = smoothstep(0, 0.16, grazing)
        .mul(smoothstep(0, 1600, span))
        .mul(float(1).sub(smoothstep(0.62, 1, t.sub(entry).div(horizon))));
      const lit = smoothstep(-0.12, 0.23, mu).mul(mu.max(0).sqrt().mul(0.83).add(0.26));
      const tint = mix(vec3(0.46, 0.67, 0.98), vec3(1.0, 0.99, 1), smoothstep(-0.06, 0.35, mu));
      farMask.assign(weather.cover.mul(visibility).mul(densityScale).clamp(0, 1));
      farLight.assign(weather.tint.mul(tint).mul(cloudTint).mul(stellarTint).mul(lit)
        .add(vec3(0.001, 0.002, 0.006)).mul(farMask));
    });
    // Retain the local deck while flying through it, and clear the low sky
    // for the painted banks. Fade premultiplied light and opacity together.
    const handoff = painted.mul(float(1).sub(smoothstep(.39, .61, abs(dot(normalize(p), d)))));
    If(active.and(distant.lessThan(1)), () => {
      // Fewer samples on short paths through the deck. Never march beyond
      // the clipped exit when the adaptive count has a fractional part.
      const nearSteps = mix(float(21), float(51), smoothstep(5100, 36500, span));
      const totalStepsF = mix(nearSteps, float(16), orbit);
      const totalSteps = int(totalStepsF.ceil());
      // Two skewed lattices break up diagonal hatching at soft cloud
      // boundaries, without adding time-dependent noise while flying.
      const coord = screenCoordinate.xy;
      const pureIgn = fract(float(52.9829189).mul(fract(dot(coord, vec2(0.06711056, 0.00583715)))));
      const ign = fract(float(52.9829189).mul(fract(dot(coord, vec2(0.06711056, 0.00583715))))
        .add(fract(dot(coord, vec2(-0.0517, 0.1131))).mul(0.36))).toVar();
      const detailBase = float(1).sub(smoothstep(34000, 130000, begin)).mul(float(1).sub(orbit));
      const lightDir = sun.mul(metric);
      const lightBase = mix(float(850), float(6200), orbit);
      // A rotation is linear. Rotate the origin, ray and light displacement
      // just once, then evaluate both sample paths in the same wind frame.
      const qOrigin = advect(p).toVar();
      const qRay = advect(v).toVar();
      const qLight = advect(lightDir).mul(lightBase).toVar();

      // Pre-evaluate synoptic weather system (4250 km + 2350 km front) ONCE per ray.
      const tMid = begin.add(min(span, gapStart.sub(begin)).mul(0.48));
      const qMid = advect(normalize(p.add(v.mul(tMid))).mul(r));
      const synoptic = macroWeatherSynoptic(field, qMid);

      const cosPhase = dot(d, sun);
      const phase = mix(hgPhase(cosPhase, 0.64), hgPhase(cosPhase, -0.22), float(0.34)).mul(4 * Math.PI);
      const phaseGain = clamp(phase, 0.74, 2.45);
      // 凝实消光系数，近看呈厚重立体云堡并与轨道云团体量一致
      const sigma = mix(float(0.0038), float(0.0024), orbit);
      const nightLift = float(1).sub(smoothstep(-0.14, 0.04, dot(normalize(p), sun))).mul(float(1).sub(orbit));

      Loop({ start: 0, end: totalSteps }, ({ i }) => {
        If(transmission.lessThanEqual(0.012), () => { Break(); });
        const u0 = float(i).div(totalStepsF);
        const u1 = min(1, float(i).add(1).div(totalStepsF));
        // 近中景柔和幂分布（u^1.26），兼顾近处花椰菜细节与 15–45 km 远云顺滑无切片
        const expPow = mix(float(1.26), float(1.0), orbit);
        const s0 = u0.pow(expPow).mul(span);
        const s1 = u1.pow(expPow).mul(span);
        const dt = max(1, s1.sub(s0));
        // Decorrelate consecutive strata. One shared offset for the entire
        // ray caused horizontal bands as the shell intersection moved.
        const jitter = fract(ign.add(float(i).mul(0.61803399)));
        const dayLocal = mix(s0, s1, jitter.mul(0.48).add(0.26));
        const nightLocal = mix(s0, s1, pureIgn);
        const local = mix(dayLocal, nightLocal, nightLift);
        const ray = begin.add(local);
        const t = ray.add(ray.greaterThanEqual(gapStart).select(gap, float(0)));
        const point = p.add(v.mul(t));
        const h = length(point).sub(r);

        // 空域跳过：先以刚体旋转后的球面风场坐标 q 判气候覆盖度，晴空零细节与自阴影采样
        const qPoint = qOrigin.add(qRay.mul(t));
        const cov = weatherCoverage(qPoint, synoptic).toVar();
        If(cov.greaterThan(0.015), () => {
          const footprint = smoothstep(350, 1800, dt);
          const resolved = detailBase.mul(float(1).sub(footprint));
          const rho = sampleCloud(qPoint, h, resolved, orbit, cov, footprint, nightLift).toVar();
          If(rho.greaterThan(0.005), () => {
            const heightFrac = clamp(h.sub(base).div(deckThickness), 0, 1);
            const mu = dot(normalize(point), sun);
            const dip = max(0, h.mul(2).div(r)).sqrt();
            const direct = smoothstep(-0.025, 0.19, mu.add(dip));
            const sunlight = float(0).toVar();
            If(direct.greaterThan(0.001), () => {
              // 3 步渐进向日自阴影（近凹槽 + 中侧壁 + 深云核）
              const p1 = point.add(lightDir.mul(lightBase.mul(0.32)));
              const p2 = point.add(lightDir.mul(lightBase.mul(0.95)));
              const p3 = point.add(lightDir.mul(lightBase.mul(2.35)));
              const d1 = sampleLightDensity(qPoint.add(qLight.mul(0.32)), length(p1).sub(r), orbit, cov);
              const d2 = sampleLightDensity(qPoint.add(qLight.mul(0.95)), length(p2).sub(r), orbit, cov);
              const d3 = sampleLightDensity(qPoint.add(qLight.mul(2.35)), length(p3).sub(r), orbit, cov);
              const tauSun = d1.mul(0.65).add(d2.mul(1.15)).add(d3.mul(1.65));

              // 强化顶亮底暗 3D 体积对比：云顶暖白透亮、云腰/云腹呈清晰天蓝或暮光柔紫影
              const beer = exp(tauSun.mul(-2.30));
              const multiScatter = exp(tauSun.mul(-0.50)).mul(0.32);
              const powder = mix(float(1), float(1).sub(beer.mul(0.34)), float(1).sub(orbit.mul(0.5)));
              const heightLift = mix(float(0.42), float(1.24), smoothstep(0.0, 0.82, heightFrac));
              sunlight.assign(max(beer, multiScatter).mul(powder).mul(heightLift));
            });


            const dusk = smoothstep(-0.14, 0.04, mu).mul(float(1).sub(smoothstep(0.06, 0.30, mu)));
            // 云顶清透奶油白、云腰/云腹淡粉蓝，彻底去灰泥底
            const dayTop = mix(vec3(0.62, 0.80, 1.02), vec3(0.22, 0.36, 0.60), orbit);
            const dayBot = mix(vec3(0.30, 0.46, 0.76), vec3(0.06, 0.11, 0.24), orbit);
            const duskTop = vec3(0.98, 0.68, 0.56);
            const duskBot = vec3(0.32, 0.24, 0.52);
            const ambTop = mix(dayTop, duskTop, dusk.mul(float(1).sub(orbit)));
            const ambBot = mix(dayBot, duskBot, dusk.mul(float(1).sub(orbit)));
            const ambient = mix(ambBot, ambTop, heightFrac);
            const diffuse = smoothstep(-0.17, 0.32, mu);
            const sunTint = mix(vec3(1.34, 0.66, 0.26), vec3(1.16, 1.14, 1.08), smoothstep(0.02, 0.28, mu));
            const moonCos = dot(d, moonDir);
            const moonPhase = clamp(hgPhase(moonCos, 0.64).mul(4 * Math.PI), 0.55, 2.6);
            const topEdge = smoothstep(0.16, 0.88, heightFrac);
            const topPow = pow(topEdge, float(1.7));
            const rimSoft = float(1).sub(smoothstep(0.20, 0.76, rho)).mul(0.62).add(0.38);
            const moonScale = float(0.42).add(moonIntensity.mul(0.58));
            const nightBelly = vec3(...NIGHT_PALETTE.cloudShadow);
            const nightMid = vec3(...NIGHT_PALETTE.cloudMid);
            const nightRim = vec3(...NIGHT_PALETTE.cloudRim);
            const nightCloud = mix(nightBelly, nightMid, topEdge)
              .add(nightRim.mul(topPow.mul(0.75).add(0.25)).mul(rimSoft).mul(moonPhase).mul(moonScale));
            const cloudLightTint = mix(stellarTint, vec3(1), nightLift.mul(0.85));
            const lit = mix(nightCloud, ambient, diffuse)
              .add(sunTint.mul(sunlight).mul(phaseGain).mul(1.92).mul(direct))
              .mul(cloudTint)
              .mul(cloudLightTint);

            const path = max(0, t.sub(entry));
            const fadeStart = mix(float(0.46), float(0.68), farBlend);
            const air = exp(path.div(mix(float(-72000), float(-520000), orbit)))
              .mul(float(1).sub(smoothstep(fadeStart, 1.0, path.div(horizon))));

            const nightSoft = mix(mix(float(0.62), float(1.0), smoothstep(-0.14, 0.03, mu)), float(1.0), orbit);
            const opacity = float(1).sub(exp(rho.mul(densityScale).mul(dt).mul(sigma.negate()).mul(nightSoft)));
            const visibility = float(1).sub(handoff.mul(smoothstep(250, 2200, path)));
            const weight = transmission.mul(opacity).mul(air).mul(visibility).toVar();
            sum.addAssign(lit.mul(weight));
            mask.addAssign(weight);
            transmission.mulAssign(float(1).sub(opacity));
          });
        });
      });
    });

    return vec4(mix(sum, farLight, distant), float(1).sub(mix(mask, farMask, distant)));
  });

  const impasto = createHorizonImpastoClouds({ spinAxis, advect, metric, enabled, moonDir, moonIntensity, densityScale, cloudTint });
  return {
    trace, impasto: impasto.sample, shadow, shadowMasked, metricY, shadowHeight, shadowOrbit,
    densityScale, cloudTint, enabled, spinAxis, moonDir, moonIntensity, wind,
    dispose: () => { impasto.dispose(); field.dispose(); },
  };
}
