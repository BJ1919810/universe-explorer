/**
 * GLTF primitive 合并：把节点变换烘焙进几何，再按材质合并成可实例化的批次。
 *
 * 约束（ECO-01A §4）：
 *   - 每个 mesh 的 geometry 克隆后 applyMatrix4(matrixWorld)，节点层级不影响实例摆放；
 *   - 负行列式（镜像）会翻转三角形绕序，避免背面剔除把模型吃掉；
 *   - 相同材质语义的 primitive 合并成一份 geometry，共享给全部实例；
 *   - 保留 COLOR_0、法线、双面/透明/alphaTest、颜色/粗糙度/金属度语义。
 *
 * 本模块只依赖 three，不依赖 GLTFLoader，便于在 Node 单测里用合成场景验证。
 */
import {
  BackSide,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  FrontSide,
  MeshStandardNodeMaterial,
  type Material,
  type Mesh,
  type Object3D,
  type Side,
  type SkinnedMesh,
} from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type MaterialSide = 'front' | 'back' | 'double';

export interface MaterialDescriptor {
  readonly name: string;
  /** 线性工作空间的颜色分量（与 GLTFLoader 输出一致，不再做 sRGB 转换）。 */
  readonly color: readonly [number, number, number];
  readonly opacity: number;
  readonly transparent: boolean;
  readonly alphaTest: number;
  readonly depthWrite: boolean;
  readonly side: MaterialSide;
  readonly roughness: number;
  readonly metalness: number;
  readonly vertexColors: boolean;
}

export interface BakedPrimitive {
  readonly name: string;
  readonly geometry: BufferGeometry;
  readonly material: MaterialDescriptor;
  readonly triangles: number;
  readonly vertices: number;
  readonly mirrored: boolean;
}

export interface MergedBatch {
  readonly name: string;
  readonly geometry: BufferGeometry;
  readonly material: MaterialDescriptor;
  readonly triangles: number;
  readonly vertices: number;
  /** 合并进本批次的原始 primitive 数量。 */
  readonly primitives: number;
  readonly mirrored: boolean;
}

export interface BakeReport {
  readonly primitives: BakedPrimitive[];
  readonly skipped: string[];
}

interface MaterialLike extends Material {
  color?: { r: number; g: number; b: number };
  roughness?: number;
  metalness?: number;
  opacity: number;
  transparent: boolean;
  alphaTest: number;
  depthWrite: boolean;
  side: Side;
  vertexColors: boolean;
}

const round = (value: number): number => Math.round(value * 1e4) / 1e4;

const materialSide = (side: Side): MaterialSide =>
  side === DoubleSide ? 'double' : side === BackSide ? 'back' : 'front';

const describeMaterial = (material: MaterialLike, geometry: BufferGeometry): MaterialDescriptor => {
  const color = material.color;
  return {
    name: material.name || 'material',
    color: [round(color?.r ?? 1), round(color?.g ?? 1), round(color?.b ?? 1)],
    opacity: round(material.opacity),
    transparent: material.transparent === true,
    alphaTest: round(material.alphaTest),
    depthWrite: material.depthWrite !== false,
    side: materialSide(material.side),
    roughness: round(material.roughness ?? 0.9),
    metalness: round(material.metalness ?? 0),
    vertexColors: geometry.hasAttribute('color'),
  };
};

/** 交换三角形第 2、3 个顶点；索引与非索引几何都处理。 */
export const flipWinding = (geometry: BufferGeometry): void => {
  const index = geometry.index;
  if (index !== null) {
    const array = index.array;
    for (let i = 0; i + 2 < array.length; i += 3) {
      const swap = array[i + 1]!;
      array[i + 1] = array[i + 2]!;
      array[i + 2] = swap;
    }
    index.needsUpdate = true;
    return;
  }
  for (const attribute of Object.values(geometry.attributes)) {
    const array = attribute.array as unknown as number[];
    const size = attribute.itemSize;
    for (let base = 0; base + 3 * size <= array.length; base += 3 * size) {
      for (let c = 0; c < size; c++) {
        const a = base + size + c;
        const b = base + 2 * size + c;
        const swap = array[a]!;
        array[a] = array[b]!;
        array[b] = swap;
      }
    }
    attribute.needsUpdate = true;
  }
};

const triangleCount = (geometry: BufferGeometry): number => {
  const count = geometry.index?.count ?? geometry.getAttribute('position').count;
  return Math.floor(count / 3);
};

const vertexCount = (geometry: BufferGeometry): number =>
  geometry.getAttribute('position').count;

/**
 * 遍历场景，烘焙世界变换，得到按 primitive 拆分的几何。
 * SkinnedMesh/骨骼动画不在本任务范围，显式跳过并报告。
 */
export const bakePrimitives = (root: Object3D): BakeReport => {
  root.updateMatrixWorld(true);
  const primitives: BakedPrimitive[] = [];
  const skipped: string[] = [];

  root.traverse((object) => {
    const mesh = object as Mesh;
    if (mesh.isMesh !== true) return;
    if ((object as SkinnedMesh).isSkinnedMesh === true) {
      skipped.push((object.name || 'skinned') + ': skinning unsupported');
      return;
    }
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (material === undefined) {
      skipped.push((object.name || 'mesh') + ': missing material');
      return;
    }
    if (Array.isArray(mesh.material)) {
      skipped.push((object.name || 'mesh') + ': multi-material array unsupported');
      return;
    }
    const geometry = mesh.geometry.clone();
    const determinant = mesh.matrixWorld.determinant();
    geometry.applyMatrix4(mesh.matrixWorld);
    const mirrored = determinant < 0;
    if (mirrored) flipWinding(geometry);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    primitives.push({
      name: object.name || 'mesh',
      geometry,
      material: describeMaterial(material as MaterialLike, geometry),
      triangles: triangleCount(geometry),
      vertices: vertexCount(geometry),
      mirrored,
    });
  });

  return { primitives, skipped };
};

const signature = (material: MaterialDescriptor): string =>
  JSON.stringify([
    material.name,
    material.color,
    material.opacity,
    material.transparent,
    material.alphaTest,
    material.depthWrite,
    material.side,
    material.roughness,
    material.metalness,
    material.vertexColors,
  ]);

/**
 * 按材质语义分组并合并几何。一组只有一个 primitive 时直接复用，
 * 多个 primitive 共享同一材质时只产生一个可实例化批次。
 */
export const mergeBatches = (primitives: readonly BakedPrimitive[]): MergedBatch[] => {
  const groups = new Map<string, BakedPrimitive[]>();
  for (const primitive of primitives) {
    const key = signature(primitive.material);
    const bucket = groups.get(key);
    if (bucket === undefined) groups.set(key, [primitive]);
    else bucket.push(primitive);
  }

  const batches: MergedBatch[] = [];
  for (const group of groups.values()) {
    const first = group[0]!;
    let geometry = first.geometry;
    let mergedCount = group.length;
    if (group.length > 1) {
      const merged = mergeGeometries(
        group.map((item) => item.geometry),
        false,
      );
      if (merged === null) {
        // 属性布局不一致时不能安全合并：保持独立批次，避免悄悄丢数据。
        for (const item of group) {
          batches.push({
            name: item.name,
            geometry: item.geometry,
            material: item.material,
            triangles: item.triangles,
            vertices: item.vertices,
            primitives: 1,
            mirrored: item.mirrored,
          });
        }
        continue;
      }
      geometry = merged;
      for (const item of group) item.geometry.dispose();
    }
    batches.push({
      name: first.name,
      geometry,
      material: first.material,
      triangles: group.reduce((sum, item) => sum + item.triangles, 0),
      vertices: group.reduce((sum, item) => sum + item.vertices, 0),
      primitives: mergedCount,
      mirrored: group.some((item) => item.mirrored),
    });
  }
  return batches;
};

/** 几何占用的字节数（属性 + 索引），用于 GPU 资源估算。 */
export const geometryBytes = (geometry: BufferGeometry): number => {
  let bytes = 0;
  for (const attribute of Object.values(geometry.attributes)) bytes += attribute.array.byteLength;
  if (geometry.index !== null) bytes += geometry.index.array.byteLength;
  return bytes;
};

/** 把材质描述转换成 WebGPURenderer 可用的节点材质；每个批次一份。 */
export const createBatchMaterial = (descriptor: MaterialDescriptor): MeshStandardNodeMaterial => {
  const material = new MeshStandardNodeMaterial();
  material.name = descriptor.name;
  material.color.setRGB(descriptor.color[0], descriptor.color[1], descriptor.color[2]);
  material.opacity = descriptor.opacity;
  material.transparent = descriptor.transparent;
  material.alphaTest = descriptor.alphaTest;
  material.depthWrite = descriptor.depthWrite;
  material.side = descriptor.side === 'double' ? DoubleSide : descriptor.side === 'back' ? BackSide : FrontSide;
  material.roughness = descriptor.roughness;
  material.metalness = descriptor.metalness;
  material.vertexColors = descriptor.vertexColors;
  return material;
};

/** 供调试/测试构造最小几何。 */
export const triangleGeometry = (): BufferGeometry => {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geometry.setAttribute('normal', new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geometry.setIndex([0, 1, 2]);
  return geometry;
};
