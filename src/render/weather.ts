/**
 * 动漫唯美动态局部气象粒子层（纯 GPU TSL 环绕体积回绕，零外部纹理，单次 Draw Call < 0.1 ms）。
 *
 * 在行星大气圈低空（海拔 < 260 m、非水下、非真空月面）依据行星风格、气候与气压自动切换 6 种局部气象：
 *   - petals（樱瓣/蒲公英光尘）：温带晴日花坡/阔叶林微风轻扬，呼应动漫夏日空气感；
 *   - rain（夏日清爽细雨）：温带高湿雨区斜落细雨丝；
 *   - snow（极地与雪线飘雪）：冰原星或高山雪线缓落洁白雪片；
 *   - dust（荒漠红岩沙尘）：红岩星或干旱荒漠贴地横吹暖赭微尘；
 *   - embers（火山余烬火星）：火山星随热气流袅袅上升的炽橙火花与落灰；
 *   - clear（晴空静默）：无大气天体、水下或高空自动隐藏。
 *
 * 支持拍照模式与调试显式覆写天气（auto / petals / rain / snow / dust / embers / clear）。
 * 生命周期红线：仅在 ExplorerApp.dispose() 中释放 GPU 几何与材质。
 */

import {
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicNodeMaterial,
  OctahedronGeometry,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import {
  abs,
  clamp,
  dot,
  float,
  fract,
  length,
  mix,
  normalView,
  normalize as normalizeNode,
  positionGeometry,
  positionLocal,
  positionViewDirection,
  pow,
  renderGroup,
  sin,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import type { Vec3 } from '../core/vec3.ts';
import { cross, normalize } from '../core/vec3.ts';
import { mulberry32 } from '../core/hash.ts';
import type { SurfaceStyle } from '../universe/bodies.ts';

export type WeatherKind = 'clear' | 'petals' | 'rain' | 'snow' | 'dust' | 'embers';
export type WeatherOverride = 'auto' | WeatherKind;

export interface WeatherContext {
  readonly style: SurfaceStyle;
  readonly altitudeAboveGround: number;
  readonly airDensity: number;
  readonly submerged: boolean;
  readonly temperature: number;
  readonly moisture: number;
  readonly heightAboveSea: number;
  readonly sunElevationDeg: number;
  readonly enabled: boolean;
  /** 可选大地测量天顶方向（扁球行星精确垂直）；省略时回退 normalize(cameraPos)。 */
  readonly upDir?: Vec3;
}

interface WeatherVisual {
  readonly color: number;
  readonly opacity: number;
  /** 粒子沿当地上/右/前方向的速度（m/s）。 */
  readonly velRight: number;
  readonly velUp: number;
  readonly velForward: number;
  /** 几何非均匀缩放（如雨丝拉长、樱瓣扁薄、雪花圆润）。 */
  readonly scale: readonly [number, number, number];
  readonly swayAmp: number;
  readonly swayFreq: number;
}

const WEATHER_VISUALS: Readonly<Record<WeatherKind, WeatherVisual>> = {
  clear: { color: 0xffffff, opacity: 0, velRight: 0, velUp: 0, velForward: 0, scale: [1, 1, 1], swayAmp: 0, swayFreq: 0 },
  petals: { color: 0xf5bfd4, opacity: 0.42, velRight: 1.45, velUp: -0.52, velForward: 0.75, scale: [0.062, 0.018, 0.046], swayAmp: 0.68, swayFreq: 1.45 },
  rain: { color: 0xcbeaff, opacity: 0.44, velRight: 1.8, velUp: -14.5, velForward: 0.6, scale: [0.012, 0.34, 0.012], swayAmp: 0.06, swayFreq: 2.0 },
  snow: { color: 0xf0f8ff, opacity: 0.76, velRight: 0.85, velUp: -1.15, velForward: 0.42, scale: [0.048, 0.048, 0.048], swayAmp: 0.55, swayFreq: 1.1 },
  dust: { color: 0xd98a5b, opacity: 0.42, velRight: 5.2, velUp: -0.18, velForward: 1.9, scale: [0.055, 0.025, 0.085], swayAmp: 0.32, swayFreq: 1.8 },
  embers: { color: 0xff7b29, opacity: 0.88, velRight: 0.95, velUp: 1.65, velForward: 0.45, scale: [0.042, 0.058, 0.042], swayAmp: 0.62, swayFreq: 2.2 },
};

const BOX_SIZE = 28;
const PARTICLE_COUNT = 260;
const MAX_ALTITUDE = 260;

/** 根据行星风格与局部气候确定默认动态气象类型（无随机闪烁，纯函数便于单测）。 */
export function resolveWeatherKind(ctx: WeatherContext): WeatherKind {
  if (!ctx.enabled || ctx.submerged || ctx.altitudeAboveGround > MAX_ALTITUDE || ctx.airDensity < 0.04) {
    return 'clear';
  }
  if (ctx.style === 'lunar' || ctx.style === 'basalt') return 'clear';
  if (ctx.style === 'volcanic') return 'embers';
  if (ctx.style === 'ice') return 'snow';
  if (ctx.style === 'martian') return 'dust';
  // 温带行星：按气候自然分层
  if (ctx.temperature < 0.24 || ctx.heightAboveSea > 3200) return 'snow';
  if (ctx.moisture < 0.32 && ctx.temperature >= 0.35) return 'dust';
  if (ctx.moisture > 0.74 && ctx.temperature >= 0.26) return 'rain';
  if (ctx.moisture >= 0.36 && ctx.temperature >= 0.32 && ctx.heightAboveSea >= 1.5) return 'petals';
  return 'clear';
}

export class WeatherParticleLayer {
  readonly mesh: InstancedMesh;
  private readonly material: MeshBasicNodeMaterial;
  private readonly geometry: OctahedronGeometry;
  private readonly driftU = uniform(new Vector3()).setGroup(renderGroup);
  private readonly colorU = uniform(new Color(0xffffff)).setGroup(renderGroup);
  private readonly opacityU = uniform(0).setGroup(renderGroup);
  private readonly lunarMixU = uniform(0).setGroup(renderGroup);
  private readonly sparseMaskU = uniform(1).setGroup(renderGroup);
  private readonly pulseU = uniform(0).setGroup(renderGroup);
  private readonly scaleU = uniform(new Vector3(0.05, 0.05, 0.05)).setGroup(renderGroup);
  private readonly swayU = uniform(new Vector3(0, 0, 0)).setGroup(renderGroup); // x=amp, y=time*freq
  private override: WeatherOverride = 'auto';
  private activeKind: WeatherKind = 'clear';
  private fireflyActive = false;
  private lunarStardust = false;
  private fadeAlpha = 0;
  private windPhase = 0;
  private readonly tmpQuat = new Quaternion();
  private readonly tmpMat = new Matrix4();
  private readonly tmpUp = new Vector3();
  private readonly tmpRight = new Vector3();
  private readonly tmpFwd = new Vector3();
  private disposed = false;

  constructor(private readonly scene: { add(o: InstancedMesh): void; remove(o: InstancedMesh): void }) {
    this.geometry = new OctahedronGeometry(1, 0);
    this.material = new MeshBasicNodeMaterial();
    this.material.transparent = true;
    this.material.depthWrite = false;

    const half = BOX_SIZE * 0.5;
    // 在局部对齐箱内做无缝模回绕，并用正弦漂移模拟花瓣/雪片柔和飘荡
    const baseCenter = positionLocal.sub(positionGeometry);
    const wrapped = baseCenter.sub(this.driftU).add(BOX_SIZE * 4).mod(BOX_SIZE).sub(half);
    const swayPhase = wrapped.x.mul(0.55).add(wrapped.y.mul(0.35)).add(this.swayU.y);
    const swayOffset = sin(swayPhase).mul(this.swayU.x);
    const particleCenter = wrapped.add(vec3(swayOffset, swayOffset.mul(0.25), swayOffset.mul(0.6)));
    this.material.positionNode = particleCenter.add(positionGeometry.mul(this.scaleU));
    const stardustMix = smoothstep(-0.35, 0.45, sin(baseCenter.x.mul(1.7).add(baseCenter.z.mul(2.3)).add(baseCenter.y.mul(1.1))));
    const stardustCol = mix(vec3(0.58, 0.84, 1.05), vec3(1.05, 0.90, 0.62), stardustMix.mul(0.35));
    this.material.colorNode = mix(this.colorU, stardustCol, this.lunarMixU);

    const dist = length(particleCenter);
    const nearFade = smoothstep(0.9, 2.8, dist);
    const farFade = float(1).sub(smoothstep(half * 0.58, half * 0.96, dist));
    const ndv = abs(dot(normalizeNode(normalView), normalizeNode(positionViewDirection)));
    const softEdge = pow(clamp(ndv, 0, 1), float(1.6));
    const instSeed = fract(sin(baseCenter.x.mul(12.9898).add(baseCenter.z.mul(78.233)).add(baseCenter.y.mul(37.719))).mul(43758.5453));
    const instKeep = instSeed.lessThanEqual(this.sparseMaskU).select(float(1), float(0));
    const breath = mix(float(1), sin(this.swayU.y.mul(1.8).add(instSeed.mul(6.28318))).mul(0.38).add(0.62), this.pulseU);
    this.material.opacityNode = this.opacityU.mul(nearFade).mul(farFade).mul(softEdge).mul(instKeep).mul(breath);

    this.mesh = new InstancedMesh(this.geometry, this.material, PARTICLE_COUNT);
    const rand = mulberry32(0x41a37b);
    const m = new Matrix4();
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      m.makeTranslation(rand() * BOX_SIZE, rand() * BOX_SIZE, rand() * BOX_SIZE);
      this.mesh.setMatrixAt(i, m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 14;
    this.mesh.name = 'anime-weather-particles';
    this.scene.add(this.mesh);
  }

  get kind(): WeatherKind {
    return this.activeKind;
  }

  get modeOverride(): WeatherOverride {
    return this.override;
  }

  setOverride(mode: WeatherOverride): void {
    this.override = mode;
    this.fadeAlpha = 1;
  }

  /** 仅对程序化霜月启用轻柔星尘浮光；sol:moon 保持写实克制，不改变 resolveWeatherKind 契约。 */
  setLunarStardust(enabled: boolean): void {
    this.lunarStardust = enabled;
  }

  diagnostics() {
    return {
      visible: this.mesh.visible,
      kind: this.activeKind,
      override: this.override,
      fireflyActive: this.fireflyActive,
      particles: this.mesh.visible ? Math.round(PARTICLE_COUNT * this.sparseMaskU.value) : 0,
    };
  }

  update(cameraPos: Vec3, dt: number, ctx: WeatherContext): void {
    if (this.disposed) return;
    const resolved = this.override === 'auto' ? resolveWeatherKind(ctx) : (ctx.enabled && !ctx.submerged && ctx.altitudeAboveGround <= MAX_ALTITUDE ? this.override : 'clear');
    const prevKind = this.activeKind;
    this.activeKind = resolved;
    this.fireflyActive = false;

    const isNightFirefly =
      this.override === 'auto' &&
      ctx.enabled &&
      !ctx.submerged &&
      ctx.sunElevationDeg < -4 &&
      ctx.altitudeAboveGround < 34 &&
      (resolved === 'petals' ||
        (resolved === 'clear' &&
          ctx.style === 'temperate' &&
          ctx.heightAboveSea >= -2 &&
          ctx.heightAboveSea < 1.5 &&
          ctx.moisture >= 0.30 &&
          ctx.temperature >= 0.28));

    const stepDt = Math.max(0, Math.min(dt, 0.1));
    if (isNightFirefly) {
      this.fireflyActive = true;
      this.lunarMixU.value = 0;
      this.mesh.visible = true;
      this.windPhase += stepDt;

      const up = ctx.upDir ? normalize(ctx.upDir) : normalize(cameraPos);
      const ref: Vec3 = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const right = normalize(cross(ref, up));
      const fwd = normalize(cross(up, right));

      this.tmpRight.set(right[0], right[1], right[2]);
      this.tmpUp.set(up[0], up[1], up[2]);
      this.tmpFwd.set(fwd[0], fwd[1], fwd[2]);
      this.tmpMat.makeBasis(this.tmpRight, this.tmpUp, this.tmpFwd);
      this.tmpQuat.setFromRotationMatrix(this.tmpMat);
      this.mesh.quaternion.copy(this.tmpQuat);
      this.mesh.position.set(0, 0, 0);

      const projR = cameraPos[0] * right[0] + cameraPos[1] * right[1] + cameraPos[2] * right[2];
      const projU = cameraPos[0] * up[0] + cameraPos[1] * up[1] + cameraPos[2] * up[2];
      const projF = cameraPos[0] * fwd[0] + cameraPos[1] * fwd[1] + cameraPos[2] * fwd[2];
      const mod = (v: number) => ((v % BOX_SIZE) + BOX_SIZE) % BOX_SIZE;
      this.driftU.value.set(
        mod(projR - 0.28 * this.windPhase),
        mod(projU - 0.14 * this.windPhase),
        mod(projF - 0.18 * this.windPhase),
      );
      const altFadeFirefly = 1 - Math.max(0, Math.min(1, (ctx.altitudeAboveGround - 20) / 14));
      this.colorU.value.setRGB(1.85, 1.25, 0.28);
      this.opacityU.value = 0.88 * altFadeFirefly;
      this.scaleU.value.set(0.038, 0.038, 0.038);
      this.swayU.value.set(0.45, this.windPhase * 1.1, 0);
      this.sparseMaskU.value = 0.16;
      this.pulseU.value = 1;
      return;
    }

    if (resolved === 'clear') {
      this.fadeAlpha = 0;
      this.sparseMaskU.value = 1;
      this.pulseU.value = 0;
      if (this.lunarStardust && ctx.enabled && !ctx.submerged &&
          ctx.altitudeAboveGround <= MAX_ALTITUDE && this.override === 'auto') {
        this.windPhase += stepDt;
        const mod = (v: number) => ((v % BOX_SIZE) + BOX_SIZE) % BOX_SIZE;
        this.driftU.value.set(
          mod(cameraPos[0] - this.windPhase * 0.22),
          mod(cameraPos[1] + this.windPhase * 0.16),
          mod(cameraPos[2] - this.windPhase * 0.11),
        );
        this.colorU.value.setRGB(0.24, 0.58, 0.92);
        this.lunarMixU.value = 1;
        this.opacityU.value = 0.28;
        this.scaleU.value.set(0.017, 0.017, 0.017);
        this.swayU.value.set(0.14, this.windPhase * 0.6, 0);
        this.mesh.quaternion.identity();
        this.mesh.visible = true;
        return;
      }
      this.mesh.visible = false;
      this.lunarMixU.value = 0;
      this.opacityU.value = 0;
      return;
    }

    this.lunarMixU.value = 0;
    this.sparseMaskU.value = 1;
    this.pulseU.value = 0;

    if (resolved === 'petals' && this.override === 'auto' && ctx.altitudeAboveGround >= 50) {
      this.mesh.visible = false;
      this.opacityU.value = 0;
      return;
    }

    if (resolved !== prevKind) {
      this.fadeAlpha = this.override !== 'auto' ? 1 : 0.35;
    } else if (this.fadeAlpha < 1) {
      this.fadeAlpha = Math.min(1, this.fadeAlpha + stepDt * 0.9);
    }

    const vis = WEATHER_VISUALS[resolved];
    this.mesh.visible = true;
    this.windPhase += stepDt;

    // 对齐当地行星垂直上方向（优先使用大地测量法线，保证扁球极区/中纬严格垂落）
    const up = ctx.upDir ? normalize(ctx.upDir) : normalize(cameraPos);
    const ref: Vec3 = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const right = normalize(cross(ref, up));
    const fwd = normalize(cross(up, right));

    this.tmpRight.set(right[0], right[1], right[2]);
    this.tmpUp.set(up[0], up[1], up[2]);
    this.tmpFwd.set(fwd[0], fwd[1], fwd[2]);
    this.tmpMat.makeBasis(this.tmpRight, this.tmpUp, this.tmpFwd);
    this.tmpQuat.setFromRotationMatrix(this.tmpMat);
    this.mesh.quaternion.copy(this.tmpQuat);
    this.mesh.position.set(0, 0, 0);

    // 相机在当地正交基的投影（float64 取模）+ 气象持续漂移，保证粒子随玩家真实穿行不粘镜头
    const projR = cameraPos[0] * right[0] + cameraPos[1] * right[1] + cameraPos[2] * right[2];
    const projU = cameraPos[0] * up[0] + cameraPos[1] * up[1] + cameraPos[2] * up[2];
    const projF = cameraPos[0] * fwd[0] + cameraPos[1] * fwd[1] + cameraPos[2] * fwd[2];
    const mod = (v: number) => ((v % BOX_SIZE) + BOX_SIZE) % BOX_SIZE;
    this.driftU.value.set(
      mod(projR - vis.velRight * this.windPhase),
      mod(projU - vis.velUp * this.windPhase),
      mod(projF - vis.velForward * this.windPhase),
    );

    // 高度与昼夜照明柔和调制（火光余烬自带发光不受黑夜衰减）
    const altFade = resolved === 'petals' && this.override === 'auto'
      ? 1 - Math.max(0, Math.min(1, (ctx.altitudeAboveGround - 22) / 28))
      : 1 - Math.max(0, Math.min(1, (ctx.altitudeAboveGround - 140) / (MAX_ALTITUDE - 140)));
    const isNightRain = resolved === 'rain' && ctx.sunElevationDeg < -4;
    if (isNightRain) {
      this.colorU.value.setHex(0x5088b8);
      this.opacityU.value = 0.22 * altFade * this.fadeAlpha;
    } else {
      const dayScale = resolved === 'embers' ? 1.0 : 0.35 + 0.65 * Math.max(0, Math.min(1, (ctx.sunElevationDeg + 8) / 26));
      this.colorU.value.setHex(vis.color).multiplyScalar(dayScale);
      this.opacityU.value = vis.opacity * altFade * this.fadeAlpha;
    }
    this.scaleU.value.set(vis.scale[0], vis.scale[1], vis.scale[2]);
    this.swayU.value.set(vis.swayAmp, this.windPhase * vis.swayFreq, 0);
  }

  reset(): void {
    this.mesh.visible = false;
    this.activeKind = 'clear';
    this.fireflyActive = false;
    this.fadeAlpha = 0;
    this.lunarMixU.value = 0;
    this.sparseMaskU.value = 1;
    this.pulseU.value = 0;
    this.opacityU.value = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
