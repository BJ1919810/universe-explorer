/**
 * 太阳阴影（M2.4）。
 *
 * 难点：行星半径 6,371 km，而玩家站在地表。
 * 方向光的阴影相机必须是**正交**投影，且只覆盖玩家附近有限范围
 * （否则贴图分辨率会被整颗行星吃掉，近处只有几个像素）。
 *
 * 做法：
 *   - 正交阴影相机，半径随离地高度从 145 m 过渡到 900 m，随玩家移动；
 *   - 相机放在「玩家位置 + 太阳方向 × 距离」，看向玩家；
 *   - 贴图 2048²，近处约 0.14 m/texel，远处约 0.9 m/texel，
 *     足以分辨沙丘脊线与大尺度地形起伏；
 *   - 法线偏移（normalBias）避免自阴影条纹（shadow acne）。
 *
 * 地形、近景树木与石块投影，草只接收，云层单独处理。
 */

import {
  DirectionalLight,
  Vector3,
} from 'three/webgpu';
import { PCFShadowFilter, float, min, mix, smoothstep } from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';

export const SHADOW_RADIUS = 900;
export const SHADOW_MAP_SIZE = 2048;
/**
 * 阴影相机沿太阳方向的退后距离（米）。
 *
 * 关键（BUG-013 真正根因）：阴影相机与**瓦片网格**必须处在同一个空间。
 * 瓦片是相机相对的（`mesh.position = 瓦片中心 − 相机位置`），它们在渲染空间里位于原点附近；
 * 而原实现把光源/目标放在**天体固定系的绝对坐标**（约 4.4e6, −4.6e6, …）。
 * 平行光的**光照方向**不受位置影响，所以画面看起来正常；
 * 但阴影相机是用光源位置/目标构造的，它的视锥落在 4.4e6 附近，
 * 而几何在原点附近 —— 阴影贴图里没有任何几何，于是「接线全对、画面零变化」。
 * 现在一律用渲染空间坐标，距离也就可以收到 1.5 km，深度精度反而更好。
 */
const SHADOW_DISTANCE = 2_200;

// three r187 ShadowNode.setupShadowFilter 只测 z <= 1。反向深度下，远裁面外的
// 接收点 z < 0，和清空值 0 比较也会判成全暗，投出整个正交视锥的轮廓。
// 使用现有 PCF，补齐六个面上的衰减，避免阴影在贴图边缘硬切。
type ShadowInput = { shadowCoord: Node<'vec3'> };
// @types/three 仍将该 TSL 函数声明为三个位置参数，r187 实际传入一个对象。
const pcf = PCFShadowFilter as unknown as (input: ShadowInput) => Node<'float'>;
const boundedPcf = (input: ShadowInput): Node<'float'> => {
  const p = input.shadowCoord;
  const margins = min(p, float(1).sub(p));
  const inside = min(min(margins.x, margins.y), margins.z);
  return mix(float(1), pcf(input), smoothstep(0, 0.045, inside));
};

export interface SunShadow {
  readonly light: DirectionalLight;
  /**
   * 每帧更新：把阴影相机挪到玩家脚下的地表点。
   *
   * @param feetRenderSpace 玩家脚下地表点在**渲染空间**（相机相对）中的位置
   * @param sunDir 太阳方向（单位向量）
   */
  update(feetRenderSpace: readonly [number, number, number], sunDir: readonly [number, number, number], altitude?: number): void;
  dispose(): void;
}

/**
 * 创建太阳阴影光。
 *
 * @param intensity 直射光强度（与大气共用同一辐照度，见 ADR-009）
 */
export const createSunShadow = (intensity: number): SunShadow => {
  const light = new DirectionalLight(0xfff3e2, intensity);
  light.castShadow = true;
  Object.assign(light.shadow, { filterNode: boundedPcf });
  light.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  const cam = light.shadow.camera;
  cam.left = -SHADOW_RADIUS;
  cam.right = SHADOW_RADIUS;
  cam.top = SHADOW_RADIUS;
  cam.bottom = -SHADOW_RADIUS;
  // 正交相机的 near/far 决定深度范围。
  // 阴影相机位于地表上方 SHADOW_DISTANCE 处，地形沿光线方向的深度在
  // SHADOW_DISTANCE ± 地形起伏投影 附近，因此取一个紧凑的区间，
  // 让深度精度集中在真正有几何的地方（行星尺度上的大区间会导致 z-fighting）。
  cam.near = 120;
  cam.far = SHADOW_DISTANCE + 1_600;
  // 法线偏移：按纹素尺寸沿法线推出，避免自阴影条纹
  light.shadow.bias = -0.65 * (2 * SHADOW_RADIUS / SHADOW_MAP_SIZE) / (cam.far - cam.near);
  light.shadow.normalBias = 0.85 * (2 * SHADOW_RADIUS / SHADOW_MAP_SIZE);
  light.shadow.radius = 2;

  const sunPos = new Vector3();
  const targetPos = new Vector3();
  const lightDir = new Vector3();
  const lightRight = new Vector3();
  const lightUp = new Vector3();
  const refAxis = new Vector3();

  const update = (
    feetRenderSpace: readonly [number, number, number],
    sunDir: readonly [number, number, number],
    altitude = SHADOW_RADIUS,
  ): void => {
    // Spend texels on the walkable area at low altitude. Biases scale with
    // the texel and depth extents so a small boulder casts a contact shadow.
    const radius = Math.min(SHADOW_RADIUS, Math.max(145, altitude * 2.5));
    const texel = (2 * radius) / SHADOW_MAP_SIZE;
    if (cam.right !== radius) {
      cam.left = cam.bottom = -radius;
      cam.right = cam.top = radius;
      light.shadow.normalBias = 0.85 * texel;
      light.shadow.bias = (-0.65 * texel) / (cam.far - cam.near);
      light.shadow.radius = 1.35 + (0.65 * radius) / SHADOW_RADIUS;
      cam.updateProjectionMatrix();
    }
    // Snap shadow camera center to texel increments in light space to stop edge swimming.
    lightDir.set(sunDir[0], sunDir[1], sunDir[2]).normalize();
    refAxis.set(0, Math.abs(lightDir.y) < 0.9 ? 1 : 0, Math.abs(lightDir.y) < 0.9 ? 0 : 1);
    lightRight.crossVectors(refAxis, lightDir).normalize();
    lightUp.crossVectors(lightDir, lightRight).normalize();

    targetPos.set(feetRenderSpace[0], feetRenderSpace[1], feetRenderSpace[2]);
    const uCoord = Math.round(targetPos.dot(lightRight) / texel) * texel;
    const vCoord = Math.round(targetPos.dot(lightUp) / texel) * texel;
    const wCoord = targetPos.dot(lightDir);
    targetPos
      .copy(lightRight)
      .multiplyScalar(uCoord)
      .addScaledVector(lightUp, vCoord)
      .addScaledVector(lightDir, wCoord);

    sunPos.copy(targetPos).addScaledVector(lightDir, SHADOW_DISTANCE);
    light.target.position.copy(targetPos);
    light.target.updateMatrixWorld();
    light.position.copy(sunPos);
  };

  return {
    light,
    update,
    dispose() {
      light.shadow.dispose();
    },
  };
};
