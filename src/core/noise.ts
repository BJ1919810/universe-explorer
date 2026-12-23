/**
 * 带种子的三维梯度噪声（改进型 Perlin，2002）与 fBm。
 *
 * 性质：
 *  - 纯函数：输出只取决于 (seed, x, y, z)，与调用顺序、线程调度、缓存无关。
 *  - 跨平台逐位一致：只使用加减乘除、Math.floor 与整数位运算；
 *    不使用 Math.sin/cos/pow/exp 等实现相关的超越函数。
 *  - 值域：单倍频约 [-1, 1]，fBm 归一化到 [-1, 1]。
 */

import { mulberry32 } from './hash.ts';

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

const grad = (hash: number, x: number, y: number, z: number): number => {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
};

export class NoiseField {
  private readonly perm: Uint8Array;

  constructor(seed: number) {
    const base = new Uint8Array(256);
    for (let i = 0; i < 256; i++) base[i] = i;
    const rand = mulberry32(seed);
    // Fisher–Yates，使用带种子的 PRNG，保证置换表只取决于 seed。
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = base[i]!;
      base[i] = base[j]!;
      base[j] = tmp;
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.perm[i] = base[i & 255]!;
  }

  /** 单倍频梯度噪声，值域约 [-1, 1]。 */
  noise3(x: number, y: number, z: number): number {
    const p = this.perm;
    const fx = Math.floor(x);
    const fy = Math.floor(y);
    const fz = Math.floor(z);
    const X = fx & 255;
    const Y = fy & 255;
    const Z = fz & 255;
    const dx = x - fx;
    const dy = y - fy;
    const dz = z - fz;
    const u = fade(dx);
    const v = fade(dy);
    const w = fade(dz);

    const A = p[X]! + Y;
    const AA = p[A]! + Z;
    const AB = p[A + 1]! + Z;
    const B = p[X + 1]! + Y;
    const BA = p[B]! + Z;
    const BB = p[B + 1]! + Z;

    const x1 = dx - 1;
    const y1 = dy - 1;
    const z1 = dz - 1;

    const n000 = grad(p[AA]!, dx, dy, dz);
    const n100 = grad(p[BA]!, x1, dy, dz);
    const n010 = grad(p[AB]!, dx, y1, dz);
    const n110 = grad(p[BB]!, x1, y1, dz);
    const n001 = grad(p[AA + 1]!, dx, dy, z1);
    const n101 = grad(p[BA + 1]!, x1, dy, z1);
    const n011 = grad(p[AB + 1]!, dx, y1, z1);
    const n111 = grad(p[BB + 1]!, x1, y1, z1);

    const nx00 = n000 + u * (n100 - n000);
    const nx10 = n010 + u * (n110 - n010);
    const nx01 = n001 + u * (n101 - n001);
    const nx11 = n011 + u * (n111 - n011);

    const nxy0 = nx00 + v * (nx10 - nx00);
    const nxy1 = nx01 + v * (nx11 - nx01);

    return nxy0 + w * (nxy1 - nxy0);
  }

  /** 分形布朗运动，归一化到约 [-1, 1]。 */
  fbm3(
    x: number,
    y: number,
    z: number,
    octaves: number,
    lacunarity = 2,
    gain = 0.5,
  ): number {
    let amp = 1;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.noise3(x * freq, y * freq, z * freq);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return norm > 0 ? sum / norm : 0;
  }
}
