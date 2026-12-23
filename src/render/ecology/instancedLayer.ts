/**
 * InstancedMesh 批处理层（ECO-01A 第一条基线）。
 *
 * 每个资产/LOD/材质组合只创建一个 InstancedMesh：几何与材质来自缓存资源，
 * 全部实例共享，不为每株植物创建 Mesh 或 Material。实例位置由确定性摆放
 * 与地表高度决定；模型最低点贴地，避免浮空或整体陷入地面。
 */
import { Group, InstancedMesh, Object3D, type BufferGeometry } from 'three/webgpu';
import type { AssetHandle, AssetStore } from './assetStore.ts';
import type { GlbBatch, LoadedGlb } from './glbAsset.ts';
import { parseAssetKey } from './assetCatalog.ts';
import type { Placement } from './pilotPlacements.ts';

export interface MountSpec {
  readonly key: string;
  readonly placements: readonly Placement[];
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
}

export interface MountedBatchStats {
  readonly key: string;
  readonly id: string;
  readonly lod: number;
  readonly material: string;
  readonly vertexColors: boolean;
  readonly side: string;
  readonly transparent: boolean;
  readonly instances: number;
  readonly triangles: number;
  readonly vertices: number;
  readonly instanceBytes: number;
  readonly geometryBytes: number;
  readonly groundOffset: number;
}

export interface LayerStats {
  readonly batches: number;
  readonly instances: number;
  readonly triangles: number;
  readonly drawCalls: number;
  readonly geometries: number;
  readonly materials: number;
  readonly residentBytes: number;
  readonly instanceBytes: number;
  readonly groundGapMax: number;
  readonly keys: readonly string[];
  readonly perBatch: readonly MountedBatchStats[];
}

interface Mounted {
  readonly handle: AssetHandle<LoadedGlb>;
  readonly meshes: InstancedMesh[];
  readonly stats: MountedBatchStats[];
}

export class InstancedAssetLayer {
  readonly root = new Group();
  private readonly mounted = new Map<string, Mounted>();
  /** mount 在 await 前同步预留 key，防止同 key 并发挂载创建两份 Mesh。 */
  private readonly inflight = new Map<string, number>();
  /** 每次取消/销毁递增；迟到的加载结果必须比对 generation 后归还引用。 */
  private generation = 0;
  private closed = false;
  private groundGapMax = 0;

  constructor(
    private readonly store: AssetStore<LoadedGlb>,
    private readonly groundHeight: (x: number, z: number) => number,
  ) {
    this.root.name = 'eco01a-asset-layer';
  }

  /** 当前已挂载的 key。 */
  get keys(): string[] {
    return [...this.mounted.keys()];
  }

  /**
   * 取消所有仍在等待资源的 mount。
   * 区域退出或活动天体切换时调用；已挂载的批次保持不变，由 unmount/dispose 处理。
   */
  cancelPending(): void {
    this.generation++;
    this.inflight.clear();
  }

  async mount(spec: MountSpec): Promise<readonly MountedBatchStats[]> {
    const { key } = spec;
    if (this.closed) throw new Error('layer disposed');
    if (this.mounted.has(key)) throw new Error('already mounted: ' + key);
    if (this.inflight.has(key)) throw new Error('mount already in progress: ' + key);
    const parsed = parseAssetKey(key);
    if (parsed === null) throw new Error('unknown asset key: ' + key);

    const generation = this.generation;
    this.inflight.set(key, generation);
    try {
      const handle = await this.store.acquire(key);
      if (this.closed || generation !== this.generation) {
        // 旧场景/旧区域已经失效：归还引用，不创建任何 Mesh。
        handle.release();
        throw new Error('mount cancelled: ' + key);
      }
      if (spec.placements.length === 0) {
        handle.release();
        return [];
      }

      const meshes: InstancedMesh[] = [];
      const stats: MountedBatchStats[] = [];
      const castShadow = spec.castShadow ?? true;
      const receiveShadow = spec.receiveShadow ?? true;
      try {
        for (const batch of handle.resource.batches) {
          const built = this.buildMesh(batch, spec.placements, castShadow, receiveShadow);
          meshes.push(built.mesh);
          stats.push({
            key,
            id: parsed.id,
            lod: parsed.lod,
            material: batch.material.name,
            vertexColors: batch.materialDescriptor.vertexColors,
            side: batch.materialDescriptor.side,
            transparent: batch.materialDescriptor.transparent,
            instances: spec.placements.length,
            triangles: batch.triangles * spec.placements.length,
            vertices: batch.vertices * spec.placements.length,
            instanceBytes: built.instanceBytes,
            geometryBytes: batch.bytes,
            groundOffset: built.groundOffset,
          });
        }
      } catch (error) {
        // 半成品批次不能留在场景里，引用也必须归还，否则缓存永远无法淘汰。
        for (const mesh of meshes) {
          this.root.remove(mesh);
          mesh.dispose();
        }
        handle.release();
        throw error;
      }

      try {
        this.root.add(...meshes);
        this.mounted.set(key, { handle, meshes, stats });
      } catch (error) {
        for (const mesh of meshes) {
          this.root.remove(mesh);
          mesh.dispose();
        }
        handle.release();
        throw error;
      }
      return stats;
    } finally {
      // 只清理本次预留，避免取消后新一轮同 key mount 的预留被误删。
      if (this.inflight.get(key) === generation) this.inflight.delete(key);
    }
  }

  /** 卸载一个 key，释放实例缓冲；几何/材质由缓存按引用计数处理。 */
  unmount(key: string): boolean {
    const mounted = this.mounted.get(key);
    if (mounted === undefined) return false;
    for (const mesh of mounted.meshes) {
      this.root.remove(mesh);
      mesh.dispose();
    }
    mounted.handle.release();
    this.mounted.delete(key);
    return true;
  }

  /** 取消 pending mount 并卸载全部；不销毁缓存本身。 */
  dispose(): void {
    this.closed = true;
    this.cancelPending();
    for (const key of [...this.mounted.keys()]) this.unmount(key);
    this.root.removeFromParent();
    this.groundGapMax = 0;
  }

  stats(): LayerStats {
    const perBatch: MountedBatchStats[] = [];
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<unknown>();
    let instances = 0;
    let triangles = 0;
    let drawCalls = 0;
    let instanceBytes = 0;
    let residentBytes = 0;
    for (const mounted of this.mounted.values()) {
      perBatch.push(...mounted.stats);
      for (const mesh of mounted.meshes) {
        geometries.add(mesh.geometry);
        materials.add(mesh.material);
        instances += mesh.count;
        drawCalls++;
        instanceBytes += mesh.instanceMatrix.array.byteLength;
      }
      for (const batch of mounted.handle.resource.batches) residentBytes += batch.bytes;
    }
    for (const batch of perBatch) triangles += batch.triangles;
    return {
      batches: drawCalls,
      instances,
      triangles,
      drawCalls,
      geometries: geometries.size,
      materials: materials.size,
      residentBytes,
      instanceBytes,
      groundGapMax: this.groundGapMax,
      keys: [...this.mounted.keys()],
      perBatch,
    };
  }

  private buildMesh(
    batch: GlbBatch,
    placements: readonly Placement[],
    castShadow: boolean,
    receiveShadow: boolean,
  ): { mesh: InstancedMesh; instanceBytes: number; groundOffset: number } {
    const mesh = new InstancedMesh(batch.geometry, batch.material, placements.length);
    mesh.name = 'asset:' + batch.name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.frustumCulled = true;

    if (batch.geometry.boundingBox === null) batch.geometry.computeBoundingBox();
    const minY = batch.geometry.boundingBox?.min.y ?? 0;
    const dummy = new Object3D();
    placements.forEach((placement, index) => {
      const ground = this.groundHeight(placement.x, placement.z);
      const originY = ground - minY * placement.scale;
      const gap = Math.abs(originY + minY * placement.scale - ground);
      if (gap > this.groundGapMax) this.groundGapMax = gap;
      dummy.position.set(placement.x, originY, placement.z);
      dummy.rotation.set(0, placement.yaw, 0);
      dummy.scale.setScalar(placement.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.count = placements.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    return {
      mesh,
      instanceBytes: mesh.instanceMatrix.array.byteLength,
      groundOffset: -minY,
    };
  }
}
