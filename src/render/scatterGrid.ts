// Grid identities are independent of quadtree level and observer position.
export const CELL_SIZE = 7;
export const NEAR_LIMIT = 170;
export const edgeCells = (radius: number) => Math.ceil((radius * Math.PI) / (2 * CELL_SIZE));
export const scatterId = (edge: number, face: number, ix: number, iy: number) => (face * edge + iy) * edge + ix;
export const hash2 = (ix: number, iy: number, salt: number): number => {
  let h = Math.imul(ix, 0x27d4eb2d);
  h = (h ^ Math.imul(iy, 0x165667b1)) | 0;
  h = (h ^ Math.imul(salt + 1, 0x9e3779b1)) | 0;
  h = (h ^ (h >>> 15)) | 0;
  h = Math.imul(h, 0x85ebca6b) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 0xc2b2ae35) | 0;
  h = (h ^ (h >>> 16)) | 0;
  return (h >>> 0) / 4294967296;
};

/**
 * Wave 2：旧散布概率渐入的独立 hash salt。只用于「是否抑制」这一可见性决定，
 * 不参与 scatterCell 的物种/位置/朝向随机流，因此旧格点 ID、位置与形态不变。
 */
export const SUPPRESS_HASH_SALT = 0x2f6d;

/**
 * 按抑制权重（0..1）决定某个旧散布对象是否被跳过。
 * weight=1：全部抑制；weight=0：完全不抑制；0<weight<1：确定性 hash<weight 才抑制。
 * pilot off 时调用方不传权重（按 0/未定义处理），旧逻辑完全不变。
 */
export const scatterSuppressed = (face: number, ix: number, iy: number, weight: number): boolean => {
  if (weight >= 1) return true;
  if (weight <= 0) return false;
  return hash2(ix, iy, face * 16 + SUPPRESS_HASH_SALT) < weight;
};

export function scatterCell(ix: number, iy: number, face: number, barren: boolean) {
  const salt = face * 16;
  const density = hash2(ix, iy, salt + 3);
  const pick = hash2(ix, iy, salt + 4);
  const grass = !barren && pick < density * 0.85;
  // Leave clear regolith between patches of ejecta. The same two offset
  // grids drive both LODs and do not perturb the surviving stones' poses.
  const ejecta = barren && pick > 0.78
    ? 0.58 * hash2(ix >> 3, iy >> 3, salt + 14) + 0.42 * hash2((ix + 3) >> 2, (iy + 1) >> 2, salt + 15)
    : 0;
  const rock = !grass && pick > (barren ? 0.978 - 0.198 * ejecta ** 2 : 0.94);
  const tree = !barren && !grass && !rock && hash2(ix, iy, salt + 7) < density * 0.55;
  if (!grass && !tree && !rock) return;
  const variation = hash2(ix, iy, salt + 8);
  return {
    x: ix + 0.05 + hash2(ix, iy, salt + 1) * 0.9,
    y: iy + 0.05 + hash2(ix, iy, salt + 2) * 0.9,
    grass,
    rock,
    tree,
    density,
    scale: 0.6 + hash2(ix, iy, salt + 5) * 0.9,
    habitat: hash2(ix, iy, salt + 12),
    rot: hash2(ix, iy, salt + 6) * Math.PI * 2,
    height: 7 + variation * 5,
    // 多尺度岩石：荒漠保留大岩块，温带增加 0.65–3.1m 山坡巨岩与碎石级配，保证中远景可见性
    rockSize: barren ? 0.18 + variation ** 4 * 2.9 : 0.65 + variation ** 3 * 2.45,
    // Stagger changes of representation without moving the trees.
    split: NEAR_LIMIT - 6 - 46 * hash2(ix, iy, salt + 9),
  };
}

export const supportsTrees = (above: number, temperature: number, moisture: number) =>
  above >= 2 && above <= 2400 && temperature > 0.28 && moisture > 0.45;
