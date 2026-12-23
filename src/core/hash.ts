/**
 * 稳定整数哈希与带种子的伪随机数。
 *
 * 约束（spec/ARCHITECTURE.md「确定性」）：
 *  - 只用 32 位整数运算（Math.imul / 位运算），跨平台逐位一致。
 *  - 不使用 Math.random 作为任何持久内容的来源。
 */

/** murmur3 32-bit 终混函数。 */
export const fmix32 = (h: number): number => {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
};

/** 把任意多个整数混合成一个 32 位无符号哈希。 */
export const hashInts = (...values: number[]): number => {
  let h = 0x811c9dc5;
  for (const v of values) {
    h = Math.imul(h ^ (v | 0), 0x01000193);
    h = (h << 13) | (h >>> 19);
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
  }
  return fmix32(h);
};

/** 字符串 → 32 位无符号哈希（FNV-1a + 终混）。 */
export const hashString = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  }
  return fmix32(h);
};

/** 32 位无符号哈希 → [0, 1) 的双精度值。 */
export const hashToUnit = (h: number): number => (h >>> 0) / 4294967296;

/** 坐标哈希：把整数格点 + 种子映射到 [0,1)。 */
export const hashCoords = (x: number, y: number, z: number, seed: number): number =>
  hashToUnit(hashInts(x, y, z, seed));

/**
 * mulberry32：小而够用的 32 位 PRNG。
 * 仅用于一次性构造确定性查找表（如噪声置换表），不用于运行时内容生成。
 */
export const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
