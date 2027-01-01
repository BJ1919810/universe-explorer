/**
 * 远景星空与深空银河（程序化单星系）。
 *
 * 设计原则：
 *   - 深空未布星区域不绘制任何连续天穹/噪声底光，直接露出场景墨黑底色（#01030a）；
 *   - 银河完全由沿 32° 倾斜银道聚集的 28,000 颗锐利多色温微星（单次 draw call）构成：
 *     48% 的星点聚集在银道带与暖金银心，星点密度本身形成星尘带；
 *   - 不使用低频/域扭曲 FBM 云膜：连续半透明雾层会形成大块旋涡状油膜糊斑，
 *     因此这里改为纯点阵星尘，只有 1 px 锐星与墨黑留白。
 *   - 白昼大气下随 contrast 自动消隐。
 */

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Mesh,
  Points,
  PointsNodeMaterial,
  Quaternion,
} from 'three/webgpu';
import { attribute, uniform } from 'three/tsl';
import { mulberry32 } from '../core/hash.ts';

const STAR_COUNT = 28000;
/** 星场基准半径（米）。实际半径由 setDistance 每帧设定。 */
const STAR_RADIUS = 1;

export interface StarField {
  readonly instanceBytes?: number;
  readonly clusterStats?: {
    proxies: number;
    details: number;
    fadingDetails: number;
    promotions: number;
    demotions: number;
    detailWeights: readonly { id: string; weight: number }[];
  };
  clusterDetailWeight?(id: string): number;
  setContrast(factor: number): void;
  setSurfaceGlow?(factor: number): void;
  readonly points: Points | Mesh;
  setObserver?(position: import('../core/vec3.ts').Vec3, dt?: number): void;
  /** q 为固定系相对惯性系的旋转；星空需施加其共轭。 */
  setFixedRotation(q: readonly [number, number, number, number]): void;
  /** 设置星场半径（米）。必须大于「相机到行星远边缘」的距离。 */
  setDistance(distance: number): void;
  dispose(): void;
}

export const createStarField = (seed: number): StarField => {
  const rand = mulberry32(seed);
  const positions = new Float32Array(STAR_COUNT * 3);
  const colors = new Float32Array(STAR_COUNT * 3);

  for (let i = 0; i < STAR_COUNT; i++) {
    let x: number;
    let y: number;
    let z: number;
    let inBand = false;
    let coreWeight = 0;

    // 48% 恒星聚集在倾斜银道带与暖金银心核球，以星点密度形成锐利银河。
    if (rand() < 0.48) {
      inBand = true;
      const isCore = rand() < 0.22;
      const phi = isCore
        ? 0.66 + (rand() - 0.5) * (rand() - 0.5) * 1.4
        : rand() * Math.PI * 2;
      const spread = isCore ? 0.34 : 0.44;
      // 对称的双侧银纬分布：银道脊线两侧都有微星，避免星尘带只贴在平面一侧。
      // 三均匀和近似高斯集中在银道脊线两侧（银纬 σ≈2.1°），使锐利星尘带比泛散星点更醒目。
      const lat = ((rand() + rand() + rand()) / 1.5 - 1) * spread * 0.26;
      const c = Math.cos(lat);
      const gx = c * Math.cos(phi);
      const gy = Math.sin(lat);
      const gz = c * Math.sin(phi);
      // 倾斜旋转到约 32° 的银道面
      const y1 = gy * 0.848 - gz * 0.53;
      const z1 = gy * 0.53 + gz * 0.848;
      x = gx * 0.96 - y1 * 0.28;
      y = gx * 0.28 + y1 * 0.96;
      z = z1;
      coreWeight = isCore ? 1 : Math.max(0, Math.cos(phi - 0.66)) * 0.65;
    } else {
      z = 1 - 2 * rand();
      const phi = rand() * Math.PI * 2;
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      x = r * Math.cos(phi);
      y = r * Math.sin(phi);
    }

    positions[i * 3] = x * STAR_RADIUS;
    positions[i * 3 + 1] = y * STAR_RADIUS;
    positions[i * 3 + 2] = z * STAR_RADIUS;

    // 亮度幂律：大量精致微星 + 少量锐利主星。
    const mag = Math.pow(rand(), inBand ? 4.2 : 3.6);
    const lum = inBand ? 0.08 + mag * 0.95 : 0.14 + mag * 1.02;
    const temp = rand();
    const warm = Math.max(0, 1 - temp * 2.0) + coreWeight * 0.45;
    const cool = Math.max(0, temp * 2.0 - 1.0) * (1 - coreWeight * 0.6);
    colors[i * 3] = lum * (1 + warm * 0.42 - cool * 0.15);
    colors[i * 3 + 1] = lum * (1 - warm * 0.06 + cool * 0.06);
    colors[i * 3 + 2] = lum * (1 - warm * 0.3 + cool * 0.56);
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('color', new BufferAttribute(colors, 3));

  const material = new PointsNodeMaterial();
  const contrast = uniform(1);
  material.colorNode = attribute('color', 'vec3').mul(contrast);
  material.transparent = true;
  material.blending = AdditiveBlending;
  material.depthTest = true;
  material.depthWrite = false;
  material.fog = false;

  const points = new Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = -10;

  const q = new Quaternion();
  return {
    setContrast(factor) {
      contrast.value = factor;
    },
    points,
    setFixedRotation(v) {
      // conj(q) = (-x, -y, -z, w)
      q.set(-v[0], -v[1], -v[2], v[3]);
      points.quaternion.copy(q);
    },
    setDistance(distance) {
      points.scale.setScalar(distance);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
};
