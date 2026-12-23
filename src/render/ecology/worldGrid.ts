/**
 * 世界坐标锚定的 Cube-Sphere 确定性网格遍历工具（与 scatter.ts 同源数学）。
 *
 * 所有流式生态层（树木、林下、珊瑚礁、奇观地貌、夏野花甸、异星地貌）共用此网格：
 *  - 每个格点身份唯一由行星固定系下的 `(face, ix, iy)` 决定，与相机位置、移动方向、速度完全无关；
 *  - 无论玩家步行、低空掠飞还是绕星一周，任何树/石/花/珊瑚/山海奇观都牢牢钉在地表世界坐标上，绝不跟随相机移动；
 *  - 格点内偏移与物种随机流严格由 `(face, ix, iy, salt)` 哈希驱动，支持跨面无缝连续遍历。
 */

import { dot, type Vec3 } from '../../core/vec3.ts';
import { FACE_BASES, faceParamToDir, unwarp } from '../../planet/cubesphere.ts';
import { equatorialRadius, type BodyShape } from '../../planet/shape.ts';

export interface WorldGridCell {
  readonly face: number;
  readonly ix: number;
  readonly iy: number;
  readonly step: number;
  readonly edgeCount: number;
}

/** 确定性 32-bit 混合哈希，输出 [0, 1)，严格绑定世界格点 `(face, ix, iy)`。 */
export function worldCellHash(face: number, ix: number, iy: number, salt: number): number {
  let h = Math.imul(ix, 0x27d4eb2d);
  h = (h ^ Math.imul(iy, 0x165667b1)) | 0;
  h = (h ^ Math.imul((face + 1) * 97 + salt + 1, 0x9e3779b1)) | 0;
  h = (h ^ (h >>> 15)) | 0;
  h = Math.imul(h, 0x85ebca6b) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 0xc2b2ae35) | 0;
  h = (h ^ (h >>> 16)) | 0;
  return (h >>> 0) / 4294967296;
}

/** 根据格点内归一偏移 `(jx, jy) ∈ [0, 1)` 计算该格点在行星固定系下的精确单位方向向量。 */
export function worldCellDir(
  face: number,
  ix: number,
  iy: number,
  jx: number,
  jy: number,
  step: number,
): Vec3 {
  return faceParamToDir(face, (ix + jx) * step - 1, (iy + jy) * step - 1);
}

/**
 * 遍历中心方向 `centerDir` 半径 `radiusMeters` 内所有可见 Cube-Sphere 世界格点。
 * 回调返回 `false` 时提前终止（用于达到实例上限时快速收尾）。
 */
export function visitWorldGridCells(
  shape: BodyShape,
  centerDir: Vec3,
  radiusMeters: number,
  cellSizeMeters: number,
  visitor: (cell: WorldGridCell) => boolean | void,
): void {
  const a = equatorialRadius(shape);
  const minRadius = shape.kind === 'sphere' ? a : (shape.b * shape.b) / a;
  const edgeCount = Math.max(4, Math.ceil((a * Math.PI) / (2 * cellSizeMeters)));
  const step = 2 / edgeCount;
  const extent = (2 * radiusMeters) / Math.max(1, minRadius);

  for (let face = 0; face < FACE_BASES.length; face++) {
    const basis = FACE_BASES[face]!;
    const dn = dot(centerDir, basis.n);
    if (dn < 0.45) continue;
    const p = unwarp(dot(centerDir, basis.u) / dn);
    const q = unwarp(dot(centerDir, basis.v) / dn);
    if (Math.abs(p) > 1 + extent || Math.abs(q) > 1 + extent) continue;

    const ix0 = Math.max(0, Math.floor((p + 1 - extent) / step));
    const ix1 = Math.min(edgeCount - 1, Math.floor((p + 1 + extent) / step));
    const iy0 = Math.max(0, Math.floor((q + 1 - extent) / step));
    const iy1 = Math.min(edgeCount - 1, Math.floor((q + 1 + extent) / step));

    for (let iy = iy0; iy <= iy1; iy++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        if (visitor({ face, ix, iy, step, edgeCount }) === false) return;
      }
    }
  }
}

/** 构造切平面基用于局部坡度差分（不参与物种/位置哈希）。 */
export function localTangentBasis(dir: Vec3): { readonly t1: Vec3; readonly t2: Vec3 } {
  const rx = Math.abs(dir[1]) < 0.9 ? 0 : 1;
  const ry = Math.abs(dir[1]) < 0.9 ? 1 : 0;
  const rz = 0;
  const cx = ry * dir[2] - rz * dir[1];
  const cy = rz * dir[0] - rx * dir[2];
  const cz = rx * dir[1] - ry * dir[0];
  const cl = Math.hypot(cx, cy, cz) || 1;
  const t1: Vec3 = [cx / cl, cy / cl, cz / cl];
  const t2: Vec3 = [
    dir[1] * t1[2] - dir[2] * t1[1],
    dir[2] * t1[0] - dir[0] * t1[2],
    dir[0] * t1[1] - dir[1] * t1[0],
  ];
  return { t1, t2 };
}
