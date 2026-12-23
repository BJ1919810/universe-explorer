/**
 * ECO-01B-R2.1：CPU 植被生成与 GPU 地表着色共用的试点密度场。
 *
 * 数据源是同一份 128×128 RGBA 8-bit 纹理，覆盖 0001 试点球冠的局部切平面：
 *   R = 草地/地被密度、G = 花甸密度、B = 裸土/小径、A = 林冠密度。
 *
 * 坐标只来自 pilotFrame.ts 的 PilotFrame：CPU 生成、CPU 采样、GPU 节点图都从
 * 同一个 t1/t2 出发，没有第二份基，也不靠旋转 UV 或翻符号对齐。
 *
 * ECO-01 Wave 1：林冠等值线叠加确定性中尺度扰动（三处伸向花坡的树舌）与林核
 * 林窗（glade），并收窄/扰动小径；所有噪声都是同一局部坐标的纯函数，CPU 生成
 * 与 TSL 着色仍读同一张纹理、同一帧。
 * Wave 2：纹理覆盖半径扩到 86 m（仍 128×128，帧/投影同源）；着色遮罩在
 * 54→86 m 平滑退回，与新试点 54→82 m 渐隐、旧散布 52→86 m 概率渐入对齐。
 *
 * 生命周期：密度场由创建它的试点拥有（PilotEcology），试点销毁时 dispose()，
 * 释放 DataTexture 与 CPU 字节数组；没有模块级缓存，重新进入时按同一帧确定性重建。
 * pilotDensityStats() 只暴露计数，不持有纹理引用。
 */
import { ClampToEdgeWrapping, DataTexture, LinearFilter, RGBAFormat, UnsignedByteType } from 'three/webgpu';
import { dot as dotNode, vec2, vec3 } from 'three/tsl';
import type { Vec3 } from '../../core/vec3.ts';
import { woodland } from '../woodland.ts';
import {
  createPilotFrame, pilotDirection, pilotLocal, pilotUv, sampleBilinear, type PilotFrame,
} from './pilotFrame.ts';

const SIZE = 128;
const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const smoothstep = (lo: number, hi: number, x: number): number => {
  const t = clamp01((x - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};

/** 平滑值噪声（0..1）；与旧 pilot.ts 的宏观场同源。 */
const valueNoise = (x: number, y: number, salt: number): number => {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const h = (i: number, j: number): number => {
    let v = Math.imul(i, 0x27d4eb2d);
    v = (v ^ Math.imul(j, 0x165667b1)) | 0;
    v = (v ^ Math.imul(salt + 1, 0x9e3779b1)) | 0;
    v = (v ^ (v >>> 15)) | 0;
    v = Math.imul(v, 0x85ebca6b) | 0;
    v = (v ^ (v >>> 13)) | 0;
    v = Math.imul(v, 0xc2b2ae35) | 0;
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
  };
  return (h(ix, iy) * (1 - ux) + h(ix + 1, iy) * ux) * (1 - uy) +
    (h(ix, iy + 1) * (1 - ux) + h(ix + 1, iy + 1) * ux) * uy;
};

/** 小径中心线的横向偏移（米）；u 为沿航向的局部坐标。 */
export const pilotPathCenter = (u: number): number =>
  4.8 * Math.sin(u * 0.055 + 0.4) + 2.1 * Math.sin(u * 0.15 - 0.8);

/**
 * 小径的裸土通道（0..1）。
 * Wave 1：把旧 smoothstep(1.2, 3.4) 收到 (0.65, 1.85)，并在中心线、宽度边界上
 * 叠加确定性的中高频扰动——保留一条可步行土路，同时打破宽大平滑的棕色贴片。
 */
export const pilotBareChannel = (u: number, v: number): number => {
  const center = pilotPathCenter(u) +
    (valueNoise(u / 2.8 + 1.4, 0.37, 1451) - 0.5) * 0.76 +
    (valueNoise(u / 1.05 + 4.7, 0.73, 1452) - 0.5) * 0.32;
  const edge = (valueNoise(u / 1.7 + 2.2, v / 1.7 + 6.4, 1453) - 0.5) * 0.56 +
    (valueNoise(u / 0.65 + 8.1, v / 0.65 + 3.3, 1454) - 0.5) * 0.28;
  const lateral = Math.abs(v - center) + edge;
  const path = 1 - smoothstep(0.65, 1.85, lateral);
  return clamp01(path * 0.95);
};

/**
 * 林缘等值线的确定性中尺度扰动（woodland 单位）。
 * 在花坡一侧留下三处伸向草甸的树舌（v≈-16 / +16 / +35），其余为宽/中尺度噪声，
 * 让林缘沿 v 自然凹凸，而不是一条与 u 对齐的直线；同时保留入口正前方（v≈0）
 * 与小径两侧的花坡走廊，不把主景机位吞进林内。
 */
export const pilotEcotoneShift = (u: number, v: number): number => {
  const broad = (valueNoise(u / 28 + 3.7, v / 28 - 1.9, 1511) - 0.5) * 2;
  const mid = (valueNoise(u / 11 + 8.2, v / 11 + 4.4, 1512) - 0.5) * 2;
  const g = (center: number, sigma: number): number => Math.exp(-(((v - center) / sigma) ** 2));
  const lobes = 0.165 * g(-16, 4.8) + 0.22 * g(16, 4.8) + 0.16 * g(35, 4.4);
  return 0.05 * broad + 0.02 * mid +
    lobes * (0.72 + 0.28 * valueNoise(u / 18 + 1.3, v / 18 + 2.7, 1513));
};

/**
 * 林核林窗强度（0..1）。覆盖林核 u>=16 的 10–20% 面积（按强度≥0.5 实测约 13.8%），
 * 边缘柔和；生成侧用它压低树冠概率，地面着色侧则让林窗略向草甸/花甸回退。
 */
export const pilotGlade = (u: number, v: number): number =>
  smoothstep(0.615, 0.725,
    0.66 * valueNoise(u / 21 + 13.7, v / 21 - 8.2, 1701) +
    0.34 * valueNoise(u / 11 + 3.1, v / 11 + 5.4, 1702));

/** 施加树舌扰动后、尚未扣除林窗的林冠基值。 */
export const pilotForestBase = (woodlandValue: number, u: number, v: number): number =>
  smoothstep(0.35, 0.72, woodlandValue + pilotEcotoneShift(u, v));

/** 写入纹理 A 通道的最终林冠密度：树舌 + 林窗（林窗内降到约 0.45）。 */
export const pilotForestCoverage = (woodlandValue: number, u: number, v: number): number =>
  clamp01(pilotForestBase(woodlandValue, u, v) * (1 - 0.55 * pilotGlade(u, v)));

/** 花甸色块的成簇噪声（约 6–13 m 斑点）；0..1，集中在花甸/林窗内。 */
export const pilotFlowerClump = (u: number, v: number): number =>
  smoothstep(0.34, 0.68,
    0.64 * valueNoise(u / 6.2 + 4.1, v / 6.2 - 7.2, 1801) +
    0.36 * valueNoise(u / 13.0 + 9.3, v / 13.0 + 1.4, 1802));

/** 有机草丛的斑块噪声（约 4–10 m）；0..1，用于地被聚簇而非等距铺满。 */
export const pilotCoverClump = (u: number, v: number): number =>
  smoothstep(0.32, 0.68,
    0.62 * valueNoise(u / 4.6 + 11.3, v / 4.6 + 5.7, 1901) +
    0.38 * valueNoise(u / 10.8 - 3.1, v / 10.8 + 8.2, 1902));

export interface PilotDensitySample {
  readonly grass: number;
  readonly flower: number;
  readonly bare: number;
  readonly forest: number;
}

export class PilotDensityField {
  readonly frame: PilotFrame;
  readonly texture: DataTexture;
  /** CPU 侧的同一份字节；GPU 上传后仍保留，供采样与测试读取。 */
  readonly texelData: Uint8Array;
  readonly size = SIZE;
  /** 地表着色从该半径开始向 field.radius 平滑退回（与 manifest.region.fadeStart 对应）。 */
  readonly maskStart = 54;
  private closed = false;

  constructor(frame: PilotFrame) {
    this.frame = frame;
    const R = frame.bodyRadius;
    const radius = frame.radius;
    const data = new Uint8Array(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        // texel 中心 (x+0.5)/SIZE ↔ 局部坐标，与 GPU 的 UV 边缘坐标约定互逆。
        const u = ((x + 0.5) / SIZE * 2 - 1) * radius;
        const v = ((y + 0.5) / SIZE * 2 - 1) * radius;
        const dir = pilotDirection(frame, u, v);
        // 林冠：world woodland → 确定性树舌扰动 → 林窗衰减（同一局部坐标）。
        const forest = pilotForestCoverage(woodland(dir, R), u, v);
        const macro = clamp01(0.28 + 0.82 * valueNoise(u / 26, v / 26, 1401) + 0.25 * valueNoise(u / 9, v / 9, 1402));
        const bare = pilotBareChannel(u, v);
        const meadow = 1 - forest;
        const pathFactor = bare / 0.95;
        const grass = clamp01((0.35 + 0.65 * macro) * (0.3 + 0.7 * meadow) * (1 - pathFactor * 0.8));
        const flower = clamp01(meadow * macro * (1 - pathFactor * 0.92));
        const offset = (y * SIZE + x) * 4;
        data[offset] = Math.round(grass * 255);
        data[offset + 1] = Math.round(flower * 255);
        data[offset + 2] = Math.round(bare * 255);
        data[offset + 3] = Math.round(forest * 255);
      }
    }
    this.texelData = data;
    const texture = new DataTexture(data, SIZE, SIZE, RGBAFormat, UnsignedByteType);
    texture.name = 'eco01b-pilot-density';
    texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
    texture.magFilter = texture.minFilter = LinearFilter;
    texture.needsUpdate = true;
    texture.addEventListener('dispose', () => { textureDisposals++; });
    this.texture = texture;
    fieldCreated++;
  }

  get radius(): number { return this.frame.radius; }

  get bodyRadius(): number { return this.frame.bodyRadius; }

  get disposed(): boolean { return this.closed; }

  /** 世界方向 → 局部坐标（米）；与 GPU 节点图同一算式。 */
  local(dir: Vec3): [number, number] {
    return pilotLocal(this.frame, dir);
  }

  /** 局部坐标 → 纹理 UV（边缘坐标）。 */
  uv(u: number, v: number): [number, number] {
    return pilotUv(this.frame, u, v);
  }

  /** CPU 双线性采样；与 GPU LinearFilter + ClampToEdgeWrapping 对齐到 texel 中心。 */
  sample(u: number, v: number): PilotDensitySample {
    const [uvU, uvV] = this.uv(u, v);
    const [grass, flower, bare, forest] = sampleBilinear(this.texelData, SIZE, uvU, uvV);
    return { grass, flower, bare, forest };
  }

  /**
   * TSL 侧的同一次投影：float 节点输入是归一化的世界方向。
   * 与 `local()`/`uv()` 相邻放置，避免着色器里再出现第二份映射。
   */
  uvNodes(dirNode: any): { u: any; v: any; uv: any } {
    const { frame } = this;
    const u = dotNode(dirNode, vec3(...frame.t1)).mul(frame.bodyRadius);
    const v = dotNode(dirNode, vec3(...frame.t2)).mul(frame.bodyRadius);
    const uv = vec2(
      u.div(frame.radius).mul(0.5).add(0.5),
      v.div(frame.radius).mul(0.5).add(0.5),
    );
    return { u, v, uv };
  }

  /** 释放 GPU 纹理与 CPU 字节；幂等。 */
  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.texture.dispose();
    this.texelData.fill(0);
    fieldDisposed++;
  }
}

let fieldCreated = 0;
let fieldDisposed = 0;
let textureDisposals = 0;

/** 进程级计数（不持有纹理）：证明确实释放、且重新进入时重建。 */
export const pilotDensityStats = (): {
  live: number; created: number; disposed: number; textureDisposals: number;
} => ({
  live: fieldCreated - fieldDisposed,
  created: fieldCreated,
  disposed: fieldDisposed,
  textureDisposals,
});

/** 用试点帧创建密度场；调用方拥有生命周期。 */
export const createPilotDensityField = (
  center: Vec3, heading: Vec3, radius: number, bodyRadius: number,
): PilotDensityField => new PilotDensityField(createPilotFrame(center, heading, radius, bodyRadius));
