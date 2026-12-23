/**
 * 分层参考系（hierarchical reference frames）。
 *
 * 设计不变量（AGENTS.md §4 / spec/ARCHITECTURE.md「坐标与时间」）：
 *  1. 逻辑位置永远是「参考系 + 该系内的局部双精度坐标」，从不把宇宙绝对坐标
 *     压平成单个 double。JS number 只有 53 bit 尾数，在 1e26 m 处分辨率约 1e10 m，
 *     直接压平必然丢失近地精度。
 *  2. 求两点相对位置时，只在「最近公共祖先」坐标系里做加减。
 *     由此中间量的量级 ≈ 两点间距，而不是宇宙尺度。
 *  3. 参考系只表达平移 + 旋转，不含缩放。单位统一为米。
 *
 * 精度规则（可测，见 tests/unit/frames.test.ts）：
 *     相对位置误差 ≤ REL_TOL * |两点间距| + ABS_TOL
 *  其中 REL_TOL = 1e-9、ABS_TOL = 1e-6 m。只要公共祖先原点到两点的距离
 *  不超过「间距 × 1e7」量级，double 的 1.1e-16 相对分辨率就足以满足该规则。
 *  超出时必须引入更近的中间参考系（例如行星系/地表锚点），而不是放宽公差。
 */

import { type Quat, QUAT_IDENTITY, quatConjugate, quatMultiply, quatRotate } from './quat.ts';
import { type Vec3, add, maxAbsComponent, sub } from './vec3.ts';

/** 相对位置误差的相对公差（无量纲）。 */
export const REL_TOL = 1e-9;
/** 相对位置误差的绝对公差（米）。 */
export const ABS_TOL = 1e-6;

export interface Frame {
  readonly id: string;
  readonly parent: Frame | null;
  /** 本参考系原点在父参考系中的坐标（米）。根参考系必须为 [0,0,0]。 */
  readonly originInParent: Vec3;
  /** 本参考系相对父参考系的朝向。 */
  readonly rotationInParent: Quat;
}

/** 参考系内的局部点。 */
export interface FramePoint {
  readonly frame: Frame;
  readonly local: Vec3;
}

export const createRootFrame = (id: string): Frame => ({
  id,
  parent: null,
  originInParent: [0, 0, 0],
  rotationInParent: QUAT_IDENTITY,
});

export const createFrame = (
  id: string,
  parent: Frame,
  originInParent: Vec3,
  rotationInParent: Quat = QUAT_IDENTITY,
): Frame => ({ id, parent, originInParent, rotationInParent });

/** 从 frame 到根的祖先链，chain[0] === frame。 */
export const ancestorChain = (frame: Frame): Frame[] => {
  const chain: Frame[] = [];
  for (let f: Frame | null = frame; f !== null; f = f.parent) chain.push(f);
  return chain;
};

/** 最近公共祖先；两链不共享根时返回 null。 */
export const commonAncestor = (a: Frame, b: Frame): Frame | null => {
  const chainB = ancestorChain(b);
  for (let f: Frame | null = a; f !== null; f = f.parent) {
    if (chainB.includes(f)) return f;
  }
  return null;
};

/** 精度诊断：转换过程中出现过的最大中间量级（米）。 */
export interface TransformStats {
  /** 公共祖先参考系 id。 */
  commonAncestorId: string;
  /** 在公共祖先坐标系中出现的最大分量绝对值（米）。 */
  maxMagnitudeAtCommonAncestor: number;
  /** 公共祖先到根的层级数（0 表示就是根）。 */
  commonAncestorDepth: number;
}

/**
 * 把点从自身参考系变换到 target 参考系坐标。
 *
 * 沿「子→父」上行时：p_parent = originInParent + rotate(rotationInParent, p_child)
 * 沿「父→子」下行时：p_child = rotate(conj(rotationInParent), p_parent - originInParent)
 */
export const toFrame = (
  point: FramePoint,
  target: Frame,
  stats?: TransformStats,
): Vec3 => {
  const chainA = ancestorChain(point.frame);
  const chainB = ancestorChain(target);
  const idxA = chainA.findIndex((f) => chainB.includes(f));
  if (idxA < 0) {
    throw new Error(
      `frames do not share a root: ${point.frame.id} vs ${target.id}`,
    );
  }
  const ca = chainA[idxA]!;
  const idxB = chainB.indexOf(ca);

  // 上行到公共祖先
  let p = point.local;
  for (let i = 0; i < idxA; i++) {
    const f = chainA[i]!;
    p = add(f.originInParent, quatRotate(f.rotationInParent, p));
  }

  if (stats) {
    stats.commonAncestorId = ca.id;
    stats.maxMagnitudeAtCommonAncestor = maxAbsComponent(p);
    stats.commonAncestorDepth = chainA.length - 1 - idxA;
  }

  // 从公共祖先下行到 target
  for (let i = idxB - 1; i >= 0; i--) {
    const f = chainB[i]!;
    p = quatRotate(quatConjugate(f.rotationInParent), sub(p, f.originInParent));
  }
  return p;
};

/** from 参考系相对 to 参考系的位姿：from 的原点在 to 中的坐标 + 朝向。 */
export interface FramePose {
  readonly origin: Vec3;
  readonly rotation: Quat;
}

export const frameToFrame = (from: Frame, to: Frame, stats?: TransformStats): FramePose => {
  const chainA = ancestorChain(from);
  const chainB = ancestorChain(to);
  const idxA = chainA.findIndex((f) => chainB.includes(f));
  if (idxA < 0) throw new Error(`frames do not share a root: ${from.id} vs ${to.id}`);
  const ca = chainA[idxA]!;
  const idxB = chainB.indexOf(ca);

  // 上行到公共祖先。idxA === 0 时 from 就是 ca，位姿为单位位姿。
  let origin: Vec3 = [0, 0, 0];
  let rot: Quat = QUAT_IDENTITY;
  for (let i = 0; i < idxA; i++) {
    const f = chainA[i]!;
    origin = add(f.originInParent, quatRotate(f.rotationInParent, origin));
    rot = quatMultiply(f.rotationInParent, rot);
  }
  // 此时 origin/rot 表达的是 from 相对 ca 的位姿

  if (stats) {
    stats.commonAncestorId = ca.id;
    stats.maxMagnitudeAtCommonAncestor = maxAbsComponent(origin);
    stats.commonAncestorDepth = chainA.length - 1 - idxA;
  }

  let downRot = QUAT_IDENTITY;
  for (let i = idxB - 1; i >= 0; i--) {
    const f = chainB[i]!;
    origin = quatRotate(quatConjugate(f.rotationInParent), sub(origin, f.originInParent));
    downRot = quatMultiply(downRot, quatConjugate(f.rotationInParent));
  }

  return { origin, rotation: quatMultiply(downRot, rot) };
};

/**
 * 相机相对位置：object 相对 camera 的位移，表达在 camera 所在参考系的坐标轴下。
 * 渲染层再乘相机朝向即可得到 view space 向量。
 *
 * 这是「浮动原点」的核心：GPU 只看到量级 ≈ 物体到相机距离的小数字。
 */
export const cameraRelative = (object: FramePoint, camera: FramePoint): Vec3 =>
  sub(toFrame(object, camera.frame), camera.local);

/** 判定两个相对位移是否在公差内一致。 */
export const withinTolerance = (a: Vec3, b: Vec3, separation: number): boolean => {
  const err = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  return err <= REL_TOL * separation + ABS_TOL;
};
