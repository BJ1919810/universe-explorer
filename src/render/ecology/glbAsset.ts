/**
 * GLB 加载器：fetch → GLTFLoader 解析 → 烘焙 primitive → 合并批次。
 *
 * 只用原始资产，不写回。每次加载记录网络/解码耗时、源字节、
 * 几何 GPU 字节估算与警告；资源销毁时释放几何和材质。
 */
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { BufferGeometry, MeshStandardNodeMaterial, Object3D } from 'three/webgpu';
import {
  bakePrimitives,
  createBatchMaterial,
  geometryBytes,
  mergeBatches,
  type MaterialDescriptor,
} from './primitiveMerge.ts';

export interface GlbBatch {
  readonly name: string;
  readonly geometry: BufferGeometry;
  readonly material: MeshStandardNodeMaterial;
  readonly materialDescriptor: MaterialDescriptor;
  readonly triangles: number;
  readonly vertices: number;
  readonly primitives: number;
  readonly bytes: number;
  dispose(): void;
}

export interface LoadedGlb {
  readonly key: string;
  readonly url: string;
  readonly batches: readonly GlbBatch[];
  readonly sourceBytes: number;
  readonly gpuBytes: number;
  readonly triangles: number;
  readonly vertices: number;
  readonly primitives: number;
  readonly materials: number;
  readonly loadMs: number;
  readonly decodeMs: number;
  readonly warnings: readonly string[];
  dispose(): void;
}

export class GlbLoadError extends Error {
  readonly url: string;
  readonly status: number | null;
  constructor(message: string, url: string, status: number | null = null) {
    super(message);
    this.name = 'GlbLoadError';
    this.url = url;
    this.status = status;
  }
}

export interface GlbLoaderOptions {
  /** 便于单测注入；默认 fetch。 */
  readonly fetchImpl?: (url: string) => Promise<Response>;
  /** 便于单测注入；默认 GLTFLoader.parseAsync。 */
  readonly parse?: (buffer: ArrayBuffer) => Promise<Object3D>;
  readonly now?: () => number;
  /** 单文件上限，防止误引用超大资产；默认 32 MiB。 */
  readonly maxBytes?: number;
  /** Optional hook called once per merged batch material (e.g. attach aerial perspective haze). */
  readonly onMaterial?: (material: MeshStandardNodeMaterial) => void;
}

export class GlbLoader {
  private readonly options: GlbLoaderOptions;
  private readonly gltf = new GLTFLoader();
  private readonly now: () => number;
  private disposed = false;

  constructor(options: GlbLoaderOptions = {}) {
    this.options = options;
    this.now = options.now ?? (() => performance.now());
  }

  async load(key: string, url: string): Promise<LoadedGlb> {
    if (this.disposed) throw new Error('GlbLoader disposed');
    const started = this.now();
    const fetchImpl = this.options.fetchImpl ?? ((input: string) => fetch(input));
    let response: Response;
    try {
      response = await fetchImpl(url);
    } catch (error) {
      throw new GlbLoadError('GLB fetch failed: ' + String(error), url);
    }
    if (!response.ok) {
      throw new GlbLoadError('GLB fetch returned HTTP ' + response.status, url, response.status);
    }
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0) throw new GlbLoadError('GLB is empty', url);
    const maxBytes = this.options.maxBytes ?? 32 * 1024 * 1024;
    if (buffer.byteLength > maxBytes) {
      throw new GlbLoadError('GLB exceeds ' + maxBytes + ' bytes', url);
    }

    const decodeStarted = this.now();
    let scene: Object3D;
    try {
      scene = this.options.parse
        ? await this.options.parse(buffer)
        : (await this.gltf.parseAsync(buffer, '')).scene;
    } catch (error) {
      throw new GlbLoadError('GLB parse failed: ' + String(error), url);
    }
    const decodeMs = this.now() - decodeStarted;

    const { primitives, skipped } = bakePrimitives(scene);
    const merged = mergeBatches(primitives);
    if (merged.length === 0) throw new GlbLoadError('GLB contains no renderable primitive', url);
    const warnings = [...skipped];

    const batches: GlbBatch[] = merged.map((batch) => {
      const material = createBatchMaterial(batch.material);
      this.options.onMaterial?.(material);
      const bytes = geometryBytes(batch.geometry);
      return {
        name: batch.name,
        geometry: batch.geometry,
        material,
        materialDescriptor: batch.material,
        triangles: batch.triangles,
        vertices: batch.vertices,
        primitives: batch.primitives,
        bytes,
        dispose(): void {
          batch.geometry.dispose();
          material.dispose();
        },
      };
    });

    // GLTFLoader 产出的几何/材质只用于烘焙，立即释放，避免留双份。
    scene.traverse((object) => {
      const mesh = object as { isMesh?: boolean; geometry?: BufferGeometry; material?: unknown };
      if (mesh.isMesh === true && mesh.geometry) {
        mesh.geometry.dispose();
        const material = mesh.material;
        if (Array.isArray(material)) {
          for (const item of material) (item as { dispose?: () => void }).dispose?.();
        } else if (material && typeof (material as { dispose?: () => void }).dispose === 'function') {
          (material as { dispose: () => void }).dispose();
        }
      }
    });

    const gpuBytes = batches.reduce((sum, batch) => sum + batch.bytes, 0);
    const triangles = batches.reduce((sum, batch) => sum + batch.triangles, 0);
    const vertices = batches.reduce((sum, batch) => sum + batch.vertices, 0);
    const primitivesCount = batches.reduce((sum, batch) => sum + batch.primitives, 0);
    let disposed = false;
    return {
      key,
      url,
      batches,
      sourceBytes: buffer.byteLength,
      gpuBytes,
      triangles,
      vertices,
      primitives: primitivesCount,
      materials: batches.length,
      loadMs: decodeStarted - started,
      decodeMs,
      warnings,
      dispose(): void {
        if (disposed) return;
        disposed = true;
        for (const batch of batches) batch.dispose();
      },
    };
  }

  dispose(): void {
    this.disposed = true;
  }
}
