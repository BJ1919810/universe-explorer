/**
 * Cube-Sphere 六面拓扑。
 *
 * 坐标约定
 *  - 右手系，每个面满足 u × v = n（n 为外法线），从球外看顶点为逆时针。
 *  - 面参数 (p, q) ∈ [-1, 1]²；原始立方体平面坐标 a = warp(p), b = warp(q)，
 *    方向 d = normalize(n + u·a + v·b)。
 *  - warp 采用等角立方体贴图（a = tan(p·π/4)），把面积失真从约 5.2:1 降到约 1.33:1，
 *    使屏幕空间误差在六面上更均匀。
 *
 * 确定性约定（关键）
 *  - warp / unwarp 严格奇对称：warp(-p) === -warp(p)，且 warp(±1) === ±1 精确成立。
 *  - 面参数只由「整数索引 / 2 的幂」构造，全程是精确的二进分数，
 *    因此相邻面在共享边上得到逐位相同的原始坐标。
 *  - 落在面边界上的顶点一律经 canonicalDirection()：边取两个共享面中索引较小者，
 *    角点取符号向量，二者都与「由哪个面发起计算」无关。
 *    结果：同层级相邻瓦片的共享边顶点方向逐位相同 → 高程逐位相同 → 无裂缝。
 */

import { type Vec3, normalize } from '../core/vec3.ts';

export const FACE_COUNT = 6;

export interface FaceBasis {
  /** 外法线轴。 */
  readonly n: Vec3;
  /** 参数 p 对应的切向轴。 */
  readonly u: Vec3;
  /** 参数 q 对应的切向轴。 */
  readonly v: Vec3;
}

export const FACE_BASES: readonly FaceBasis[] = [
  { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] }, // 0 +X
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] }, // 1 -X
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] }, // 2 +Y
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] }, // 3 -Y
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] }, // 4 +Z
  { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] }, // 5 -Z
];

/** 轴向量点积：1 相同，-1 相反，0 无关。分量只取 0/±1，结果精确。 */
const axisSign = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const faceOfNormal = (n: Vec3): number => {
  for (let i = 0; i < FACE_COUNT; i++) {
    if (axisSign(FACE_BASES[i]!.n, n) === 1) return i;
  }
  throw new Error('faceOfNormal: not an axis vector');
};

const QUARTER_PI = Math.PI / 4;

const warpPositive = (p: number): number => {
  if (p === 1) return 1; // tan(π/4) 在 IEEE 下不是精确 1，这里钉死端点
  return Math.tan(p * QUARTER_PI);
};

/** 面参数 → 立方体平面坐标。严格奇对称，端点精确。 */
export const warp = (p: number): number => (p >= 0 ? warpPositive(p) : -warpPositive(-p));

const unwarpPositive = (a: number): number => {
  if (a === 1) return 1;
  return Math.atan(a) / QUARTER_PI;
};

/** 立方体平面坐标 → 面参数。warp 的逆。 */
export const unwarp = (a: number): number =>
  a >= 0 ? unwarpPositive(a) : -unwarpPositive(-a);

/** 边的四个方向：0 = p=+1，1 = p=-1，2 = q=+1，3 = q=-1。 */
export type EdgeSide = 0 | 1 | 2 | 3;

export interface EdgeNeighbor {
  /** 邻面索引。 */
  readonly face: number;
  /** 邻面上被固定住的参数轴（0 = p 轴，1 = q 轴）。 */
  readonly fixedAxis: 0 | 1;
  /** 邻面上固定轴的原始坐标（±1）。 */
  readonly fixedRaw: 1 | -1;
  /** 邻面上沿边方向的参数轴（0 = p 轴，1 = q 轴）。 */
  readonly alongAxis: 0 | 1;
  /** 邻面沿边参数相对本面的符号。 */
  readonly alongSign: 1 | -1;
  /** 邻面上与本边重合的那条边（用于往返一致性校验）。 */
  readonly backSide: EdgeSide;
}

const buildEdgeNeighbors = (): EdgeNeighbor[][] => {
  const table: EdgeNeighbor[][] = [];
  for (let f = 0; f < FACE_COUNT; f++) {
    const basis = FACE_BASES[f]!;
    const row: EdgeNeighbor[] = [];
    for (let side = 0; side < 4; side++) {
      // 朝向的邻面法线：p=±1 → ±u，q=±1 → ±v
      const toward: Vec3 =
        side === 0
          ? basis.u
          : side === 1
            ? ([-basis.u[0], -basis.u[1], -basis.u[2]] as Vec3)
            : side === 2
              ? basis.v
              : ([-basis.v[0], -basis.v[1], -basis.v[2]] as Vec3);
      const g = faceOfNormal(toward);
      const gb = FACE_BASES[g]!;
      // 邻面上与本面法线同向的切向轴，就是被固定在 ±1 的那一轴
      const su = axisSign(gb.u, basis.n);
      const sv = axisSign(gb.v, basis.n);
      // 本面沿边方向的切向轴
      const alongAxisF: Vec3 = side < 2 ? basis.v : basis.u;
      let fixedAxis: 0 | 1;
      let fixedRaw: 1 | -1;
      let alongAxis: 0 | 1;
      let alongSign: 1 | -1;
      if (su !== 0) {
        fixedAxis = 0;
        fixedRaw = su as 1 | -1;
        alongAxis = 1;
        alongSign = axisSign(gb.v, alongAxisF) as 1 | -1;
      } else {
        if (sv === 0) throw new Error('cube-sphere basis is not a valid frame');
        fixedAxis = 1;
        fixedRaw = sv as 1 | -1;
        alongAxis = 0;
        alongSign = axisSign(gb.u, alongAxisF) as 1 | -1;
      }
      // 邻面上这条边：固定轴在 +1 → side 0/2，在 -1 → side 1/3
      const backSide: EdgeSide =
        fixedAxis === 0 ? (fixedRaw === 1 ? 0 : 1) : fixedRaw === 1 ? 2 : 3;
      row.push({ face: g, fixedAxis, fixedRaw, alongAxis, alongSign, backSide });
    }
    table.push(row);
  }
  return table;
};

/** EDGE_NEIGHBORS[face][side] → 邻面及跨边参数映射。由基向量精确推导，无手写表。 */
export const EDGE_NEIGHBORS: readonly (readonly EdgeNeighbor[])[] = buildEdgeNeighbors();

const rawToDir = (face: number, a: number, b: number): Vec3 => {
  const basis = FACE_BASES[face]!;
  return normalize([
    basis.n[0] + basis.u[0] * a + basis.v[0] * b,
    basis.n[1] + basis.u[1] * a + basis.v[1] * b,
    basis.n[2] + basis.u[2] * a + basis.v[2] * b,
  ]);
};

/**
 * 面参数 → 单位方向。
 * 内部点直接计算；边界点走规范化路径，保证同层级相邻瓦片逐位一致。
 */
export const faceParamToDir = (face: number, p: number, q: number): Vec3 => {
  const a = warp(p);
  const b = warp(q);
  const onP = p === 1 || p === -1;
  const onQ = q === 1 || q === -1;

  if (!onP && !onQ) return rawToDir(face, a, b);

  if (onP && onQ) {
    // 角点：n + u·a + v·b 的分量全是 0/±1，精确；再按固定分量顺序归一化。
    const basis = FACE_BASES[face]!;
    return normalize([
      basis.n[0] + basis.u[0] * a + basis.v[0] * b,
      basis.n[1] + basis.u[1] * a + basis.v[1] * b,
      basis.n[2] + basis.u[2] * a + basis.v[2] * b,
    ]);
  }

  // 边：换算到邻面原始坐标，再统一用索引较小的面计算。
  const side: EdgeSide = onP ? (p === 1 ? 0 : 1) : q === 1 ? 2 : 3;
  const e = EDGE_NEIGHBORS[face]![side]!;
  const alongRaw = (onP ? b : a) * e.alongSign; // 只做符号翻转，精确
  const aG = e.fixedAxis === 0 ? e.fixedRaw : alongRaw;
  const bG = e.fixedAxis === 1 ? e.fixedRaw : alongRaw;

  if (e.face < face) return rawToDir(e.face, aG, bG);
  return rawToDir(face, a, b);
};

export interface FaceParam {
  readonly face: number;
  readonly p: number;
  readonly q: number;
}

/** 单位方向 → 所在面与面参数。faceParamToDir 的逆（数值意义上，非逐位）。 */
export const dirToFaceParam = (dir: Vec3): FaceParam => {
  const ax = Math.abs(dir[0]);
  const ay = Math.abs(dir[1]);
  const az = Math.abs(dir[2]);
  let face: number;
  if (ax >= ay && ax >= az) face = dir[0] > 0 ? 0 : 1;
  else if (ay >= az) face = dir[1] > 0 ? 2 : 3;
  else face = dir[2] > 0 ? 4 : 5;

  const basis = FACE_BASES[face]!;
  const dn = dir[0] * basis.n[0] + dir[1] * basis.n[1] + dir[2] * basis.n[2];
  const du = dir[0] * basis.u[0] + dir[1] * basis.u[1] + dir[2] * basis.u[2];
  const dv = dir[0] * basis.v[0] + dir[1] * basis.v[1] + dir[2] * basis.v[2];
  const a = du / dn;
  const b = dv / dn;
  return { face, p: unwarp(a), q: unwarp(b) };
};

/** 瓦片标识。level 0 时 ix = iy = 0。 */
export interface TileId {
  readonly face: number;
  readonly level: number;
  readonly ix: number;
  readonly iy: number;
}

export const tilesPerEdge = (level: number): number => 1 << level;

/** 瓦片在面参数空间的边界。全部是精确二进分数。 */
export interface ParamBounds {
  readonly p0: number;
  readonly p1: number;
  readonly q0: number;
  readonly q1: number;
}

export const tileParamBounds = (tile: TileId): ParamBounds => {
  const n = tilesPerEdge(tile.level);
  const p0 = (2 * tile.ix - n) / n;
  const p1 = (2 * (tile.ix + 1) - n) / n;
  const q0 = (2 * tile.iy - n) / n;
  const q1 = (2 * (tile.iy + 1) - n) / n;
  return { p0, p1, q0, q1 };
};

/**
 * 瓦片内网格点参数。N 必须是 2 的幂，此时 p0、p1-p0、i/N 全是精确二进分数，
 * 求和与乘法都不引入舍入，跨瓦片/跨面的边界值逐位可复现。
 */
export const gridParam = (lo: number, hi: number, i: number, n: number): number =>
  lo + (hi - lo) * (i / n);

export const tileChildren = (tile: TileId): TileId[] => {
  const { face, level, ix, iy } = tile;
  const l = level + 1;
  const x = ix * 2;
  const y = iy * 2;
  return [
    { face, level: l, ix: x, iy: y },
    { face, level: l, ix: x + 1, iy: y },
    { face, level: l, ix: x, iy: y + 1 },
    { face, level: l, ix: x + 1, iy: y + 1 },
  ];
};

export const tileParent = (tile: TileId): TileId | null => {
  if (tile.level === 0) return null;
  return {
    face: tile.face,
    level: tile.level - 1,
    ix: tile.ix >> 1,
    iy: tile.iy >> 1,
  };
};

export interface TileNeighbor {
  readonly tile: TileId;
  /** 邻瓦片上与本边重合的那条边。 */
  readonly backSide: EdgeSide;
}

/**
 * 同层级跨边邻瓦片。索引映射为纯整数运算，不经过浮点参数。
 * 边在面内部时邻瓦片仍在同一面；只有边落在面边界上才跨面。
 */
export const tileNeighborAcross = (tile: TileId, side: EdgeSide): TileNeighbor => {
  const n = tilesPerEdge(tile.level);
  const max = n - 1;
  const { face, level, ix, iy } = tile;
  switch (side) {
    case 0:
      if (ix < max) return { tile: { face, level, ix: ix + 1, iy }, backSide: 1 };
      break;
    case 1:
      if (ix > 0) return { tile: { face, level, ix: ix - 1, iy }, backSide: 0 };
      break;
    case 2:
      if (iy < max) return { tile: { face, level, ix, iy: iy + 1 }, backSide: 3 };
      break;
    case 3:
      if (iy > 0) return { tile: { face, level, ix, iy: iy - 1 }, backSide: 2 };
      break;
  }

  const e = EDGE_NEIGHBORS[face]![side]!;
  // 本面沿边方向的瓦片序号（side 0/1 沿 q 轴，side 2/3 沿 p 轴）
  const alongIndex = side < 2 ? iy : ix;
  const mapped = e.alongSign === 1 ? alongIndex : max - alongIndex;
  // 邻面固定轴落在参数 ±1 边界上：+1 → 末位瓦片，-1 → 首位瓦片
  const fixedIndex = e.fixedRaw === 1 ? max : 0;
  return {
    tile: {
      face: e.face,
      level,
      ix: e.alongAxis === 0 ? mapped : fixedIndex,
      iy: e.alongAxis === 1 ? mapped : fixedIndex,
    },
    backSide: e.backSide,
  };
};

/** 便捷包装：只取邻瓦片。 */
export const tileEdgeNeighbor = (tile: TileId, side: EdgeSide): TileId =>
  tileNeighborAcross(tile, side).tile;

/** 邻瓦片上与 tile 的 side 边重合的那条边。 */
export const neighborBackSide = (tile: TileId, side: EdgeSide): EdgeSide =>
  tileNeighborAcross(tile, side).backSide;

/** 稳定字符串键，用于缓存与日志。 */
export const tileKey = (tile: TileId): string =>
  `${tile.face}/${tile.level}/${tile.ix}/${tile.iy}`;

export const parseTileKey = (key: string): TileId => {
  const [f, l, x, y] = key.split('/').map(Number);
  if (f === undefined || l === undefined || x === undefined || y === undefined) {
    throw new Error(`invalid tile key: ${key}`);
  }
  return { face: f, level: l, ix: x, iy: y };
};

export const tileEquals = (a: TileId, b: TileId): boolean =>
  a.face === b.face && a.level === b.level && a.ix === b.ix && a.iy === b.iy;
