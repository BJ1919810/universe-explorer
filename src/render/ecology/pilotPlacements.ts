/**
 * 原型用的确定性摆放：只验证运行时，不做生态规则。
 *
 * 使用 scatterGrid.ts 的稳定 hash2（只读复用，不改写该模块）：
 * 同一参数在任意调用顺序下得到同一批位置。ECO-01B 才接入气候/地形/物种选择。
 */
import { hash2 } from '../scatterGrid.ts';

export interface Placement {
  readonly x: number;
  readonly z: number;
  /** 偏航角，弧度。 */
  readonly yaw: number;
  /** 均匀缩放。 */
  readonly scale: number;
}

export interface PlacementArea {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  readonly count: number;
  readonly scaleMin: number;
  readonly scaleMax: number;
  /** 独立 salt，不与主散布随机流共享。 */
  readonly salt: number;
}

/**
 * 抖动网格摆放：每格一株，格内位置/朝向/尺度由哈希决定。
 * 结果与遍历顺序无关，便于 A/B 与截图复现。
 */
export const makePlacements = (area: PlacementArea): Placement[] => {
  if (area.count <= 0) return [];
  const width = area.x1 - area.x0;
  const depth = area.z1 - area.z0;
  const aspect = Math.max(0.05, width / Math.max(0.05, depth));
  const cols = Math.max(1, Math.round(Math.sqrt(area.count * aspect)));
  const rows = Math.max(1, Math.ceil(area.count / cols));
  const cellW = width / cols;
  const cellH = depth / rows;
  const placements: Placement[] = [];
  for (let i = 0; i < area.count; i++) {
    const ix = i % cols;
    const iy = Math.floor(i / cols);
    const jx = 0.12 + 0.76 * hash2(ix, iy, area.salt + 1);
    const jz = 0.12 + 0.76 * hash2(ix, iy, area.salt + 2);
    const scaleT = hash2(ix, iy, area.salt + 3);
    placements.push({
      x: area.x0 + (ix + jx) * cellW,
      z: area.z0 + (iy + jz) * cellH,
      yaw: hash2(ix, iy, area.salt + 4) * Math.PI * 2,
      scale: area.scaleMin + (area.scaleMax - area.scaleMin) * scaleT,
    });
  }
  return placements;
};
