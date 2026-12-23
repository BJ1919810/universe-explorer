/**
 * WILD-01 带骨骼动画 GLB 加载与实例工具。
 *
 * 与静态合批的 glbAsset.ts 不同，wilds 动态生物必须：
 *   1. 保留完整 gltf.scene 层级（骨架与网格是同级节点，禁止 bakePrimitives 压平）；
 *   2. 保留 COLOR_0 顶点色、法线与材质分组（尤其是月光水母透明伞盖与自发光器官、萤火虫尾灯）；
 *   3. 用 SkeletonUtils.clone 克隆整棵场景，独立创建 AnimationMixer 播放 gltf.animations[0]；
 *   4. 切换 L0/L1 精度时延续动画相位，避免动作跳变；
 *   5. 动物统一以躯干为原点、+X 为前进方向、+Y 为竖直向上。
 */

import {
  AnimationMixer,
  Matrix4,
  Quaternion,
  Vector3,
  type AnimationAction,
  type AnimationClip,
  type BufferGeometry,
  type Material,
  type Mesh,
  type Object3D,
} from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { cross, dot, normalize, scale, sub, type Vec3 } from '../../../core/vec3.ts';

export class SkinnedGlbLoadError extends Error {
  readonly url: string;
  readonly status: number | null;
  constructor(message: string, url: string, status: number | null = null) {
    super(message);
    this.name = 'SkinnedGlbLoadError';
    this.url = url;
    this.status = status;
  }
}

export interface LoadedSkinnedGlb {
  readonly key: string;
  readonly url: string;
  /** 只读原型场景；实例化时必须通过 SkeletonUtils.clone 克隆，不直接挂入渲染树。 */
  readonly scene: Object3D;
  readonly clip: AnimationClip | null;
  readonly seconds: number;
  readonly triangles: number;
  readonly vertices: number;
  readonly materials: number;
  readonly sourceBytes: number;
  readonly gpuBytes: number;
  readonly loadMs: number;
  readonly decodeMs: number;
  dispose(): void;
}

export interface SkinnedGlbLoaderOptions {
  readonly fetchImpl?: (url: string) => Promise<Response>;
  readonly parse?: (buffer: ArrayBuffer) => Promise<Pick<GLTF, 'scene' | 'animations'>>;
  readonly now?: () => number;
  readonly maxBytes?: number;
}

function measureScene(root: Object3D): {
  triangles: number;
  vertices: number;
  materials: number;
  gpuBytes: number;
  geometries: Set<BufferGeometry>;
  materialSet: Set<Material>;
} {
  const geometries = new Set<BufferGeometry>();
  const materialSet = new Set<Material>();
  let triangles = 0;
  let vertices = 0;
  let gpuBytes = 0;

  root.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry && !geometries.has(mesh.geometry)) {
      geometries.add(mesh.geometry);
      const pos = mesh.geometry.getAttribute('position');
      if (pos) vertices += pos.count;
      const idx = mesh.geometry.getIndex();
      if (idx) {
        triangles += Math.floor(idx.count / 3);
        gpuBytes += idx.array.byteLength;
      } else if (pos) {
        triangles += Math.floor(pos.count / 3);
      }
      for (const attr of Object.values(mesh.geometry.attributes)) {
        if ('array' in attr && attr.array && typeof attr.array.byteLength === 'number') {
          gpuBytes += attr.array.byteLength;
        }
      }
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (mat) materialSet.add(mat);
    }
  });

  return {
    triangles,
    vertices,
    materials: materialSet.size,
    gpuBytes,
    geometries,
    materialSet,
  };
}

export class SkinnedGlbLoader {
  private readonly options: SkinnedGlbLoaderOptions;
  private readonly gltf = new GLTFLoader();
  private readonly now: () => number;
  private disposed = false;

  constructor(options: SkinnedGlbLoaderOptions = {}) {
    this.options = options;
    this.now = options.now ?? (() => performance.now());
  }

  async load(key: string, url: string): Promise<LoadedSkinnedGlb> {
    if (this.disposed) throw new Error('SkinnedGlbLoader disposed');
    const started = this.now();
    const fetchImpl = this.options.fetchImpl ?? ((input: string) => fetch(input));
    let response: Response;
    try {
      response = await fetchImpl(url);
    } catch (error) {
      throw new SkinnedGlbLoadError('GLB fetch failed: ' + String(error), url);
    }
    if (!response.ok) {
      throw new SkinnedGlbLoadError('GLB fetch returned HTTP ' + response.status, url, response.status);
    }
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0) throw new SkinnedGlbLoadError('GLB is empty', url);
    const maxBytes = this.options.maxBytes ?? 16 * 1024 * 1024;
    if (buffer.byteLength > maxBytes) {
      throw new SkinnedGlbLoadError('GLB exceeds ' + maxBytes + ' bytes', url);
    }

    const decodeStarted = this.now();
    let parsed: Pick<GLTF, 'scene' | 'animations'>;
    try {
      parsed = this.options.parse
        ? await this.options.parse(buffer)
        : await this.gltf.parseAsync(buffer, '');
    } catch (error) {
      throw new SkinnedGlbLoadError('GLB parse failed: ' + String(error), url);
    }
    const decodeMs = this.now() - decodeStarted;
    const loadMs = this.now() - started;

    const metrics = measureScene(parsed.scene);
    const clip = parsed.animations[0] ?? null;
    const seconds = clip ? clip.duration : 0;

    let released = false;
    return {
      key,
      url,
      scene: parsed.scene,
      clip,
      seconds,
      triangles: metrics.triangles,
      vertices: metrics.vertices,
      materials: metrics.materials,
      sourceBytes: buffer.byteLength,
      gpuBytes: metrics.gpuBytes,
      loadMs,
      decodeMs,
      dispose(): void {
        if (released) return;
        released = true;
        for (const geo of metrics.geometries) geo.dispose();
        for (const mat of metrics.materialSet) mat.dispose();
      },
    };
  }

  dispose(): void {
    this.disposed = true;
  }
}

/**
 * 单个带骨骼动画的生物实例：共享原型几何与材质，独占骨骼层级与 AnimationMixer。
 * dispose() 只清理自身 mixer 与场景挂载，不销毁共享原型资产。
 */
export class SkinnedInstance {
  readonly root: Object3D;
  private readonly mixer: AnimationMixer | null;
  private readonly action: AnimationAction | null;
  private readonly duration: number;
  private disposed = false;

  constructor(asset: LoadedSkinnedGlb, initialPhase = 0, timeScale = 1) {
    this.root = cloneSkinned(asset.scene);
    this.root.traverse((obj) => {
      const mesh = obj as Mesh;
      if (mesh.isMesh) {
        // 蒙皮网格在相机相对坐标系下动态伸展翼尖/尾鳍，关闭保守视锥裁剪避免边缘闪烁
        mesh.frustumCulled = false;
      }
    });

    this.duration = asset.clip ? Math.max(0.001, asset.clip.duration) : 0;
    if (asset.clip !== null) {
      this.mixer = new AnimationMixer(this.root);
      this.action = this.mixer.clipAction(asset.clip);
      this.action.timeScale = timeScale;
      this.action.play();
      this.setPhase(initialPhase);
    } else {
      this.mixer = null;
      this.action = null;
    }
  }

  /** 返回归一化循环相位 [0, 1)，用于 L0 <-> L1 切换时无缝续播。 */
  getPhase(): number {
    if (!this.action || this.duration <= 0) return 0;
    const wrapped = ((this.action.time % this.duration) + this.duration) % this.duration;
    return wrapped / this.duration;
  }

  setPhase(phase: number): void {
    if (!this.action || !this.mixer || this.duration <= 0) return;
    const norm = ((phase % 1) + 1) % 1;
    this.action.time = norm * this.duration;
    this.mixer.update(0);
  }

  update(dt: number): void {
    if (this.disposed || !this.mixer) return;
    if (dt > 0) this.mixer.update(dt);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer.uncacheRoot(this.root);
    }
    this.root.removeFromParent();
  }
}

const _basis = new Matrix4();
const _xAxis = new Vector3();
const _yAxis = new Vector3();
const _zAxis = new Vector3();

/**
 * 构造动物朝向四元数：局部 +X 对齐前进方向 forward，局部 +Y 贴合行星法向 planetUp。
 * 在极区或近垂直俯冲/爬升时自动退化到稳定正交基准，永不产生 NaN 或翻转。
 */
export function orientForwardX(forward: Vec3, planetUp: Vec3, out: Quaternion): Quaternion {
  const f = normalize(forward);
  const up = normalize(planetUp);
  const proj = dot(up, f);
  let yCandidate = sub(up, scale(f, proj));
  const yLenSq = yCandidate[0] * yCandidate[0] + yCandidate[1] * yCandidate[1] + yCandidate[2] * yCandidate[2];
  if (yLenSq < 1e-6) {
    const fallback: Vec3 = Math.abs(f[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    yCandidate = sub(fallback, scale(f, dot(fallback, f)));
  }
  const y = normalize(yCandidate);
  const z = normalize(cross(f, y));
  _xAxis.set(f[0], f[1], f[2]);
  _yAxis.set(y[0], y[1], y[2]);
  _zAxis.set(z[0], z[1], z[2]);
  _basis.makeBasis(_xAxis, _yAxis, _zAxis);
  return out.setFromRotationMatrix(_basis);
}

/**
 * 构造竖直漂浮生物朝向（如月光水母）：局部 +Y 对齐行星法向 planetUp，绕 +Y 旋转 yaw。
 */
export function orientVerticalY(planetUp: Vec3, yaw: number, out: Quaternion): Quaternion {
  const y = normalize(planetUp);
  const ref: Vec3 = Math.abs(y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const t1 = normalize(cross(ref, y));
  const t2 = normalize(cross(y, t1));
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const x: Vec3 = [t1[0] * c + t2[0] * s, t1[1] * c + t2[1] * s, t1[2] * c + t2[2] * s];
  const z = normalize(cross(x, y));
  _xAxis.set(x[0], x[1], x[2]);
  _yAxis.set(y[0], y[1], y[2]);
  _zAxis.set(z[0], z[1], z[2]);
  _basis.makeBasis(_xAxis, _yAxis, _zAxis);
  return out.setFromRotationMatrix(_basis);
}
