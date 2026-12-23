/**
 * ECO-01A 原型调试接口的类型定义。
 *
 * 页面（window.__ECO__）、E2E 与探针脚本共用同一份契约，避免测试靠 any 猜字段。
 */
import type { BackendReport } from '../render/backend.ts';

export interface EcoBatchStats {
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

export interface EcoLayerStats {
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
  readonly perBatch: readonly EcoBatchStats[];
}

export interface EcoStoreStats {
  readonly entries: number;
  readonly ready: number;
  readonly loading: number;
  readonly failed: number;
  readonly refs: number;
  readonly residentBytes: number;
  readonly maxIdle: number;
  readonly loads: number;
  readonly hits: number;
  readonly dedupes: number;
  readonly misses: number;
  readonly evictions: number;
  readonly failures: number;
  readonly disposals: number;
  readonly disposed: boolean;
}

export interface EcoNetwork {
  readonly glbResponses: number;
  readonly glbModuleWrappers: number;
  readonly urls: readonly string[];
}

export interface EcoFrame {
  readonly frames: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
  readonly mean: number;
  readonly fps: number;
}

export interface EcoStats {
  readonly ready: boolean;
  readonly assetsEnabled: boolean;
  readonly urlsLoaded: boolean;
  readonly failId: string;
  readonly requestedBackend: string;
  readonly backend: string;
  readonly adapter: BackendReport['adapter'];
  readonly layer: EcoLayerStats;
  readonly store: EcoStoreStats;
  readonly rendererMemory: Record<string, number>;
  readonly baselineMemory: Record<string, number>;
  readonly render: {
    readonly last: { readonly drawCalls: number; readonly triangles: number };
    readonly drawCalls: number;
    readonly triangles: number;
  };
  readonly fallback: { readonly batches: number; readonly instances: number };
  readonly assetErrors: readonly { readonly key: string; readonly message: string }[];
  readonly network: EcoNetwork;
  readonly frame: EcoFrame;
  readonly loadMetrics: readonly EcoLoadMetric[];
  readonly storeEvents: readonly unknown[];
}

export interface EcoLoadMetric {
  readonly key: string;
  readonly file: string;
  readonly loadMs: number;
  readonly decodeMs: number;
  readonly sourceBytes: number;
  readonly gpuBytes: number;
  readonly triangles: number;
  readonly batches: number;
}

export interface EcoSample {
  readonly frames: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
  readonly mean: number;
  readonly fps: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly backend: string;
}

export interface EcoDisposeReport {
  readonly before: {
    readonly memory: Record<string, number>;
    readonly store: EcoStoreStats | null;
    readonly layer: EcoLayerStats | null;
    readonly fallbackBatches: number;
  };
  readonly after: {
    readonly memory: Record<string, number>;
    readonly baseline: Record<string, number>;
    readonly batches: number;
    readonly fallbackBatches: number;
    readonly sceneObjects: number;
  };
  readonly freedBytes: number;
}

export interface EcoDedupeReport {
  readonly key: string;
  readonly dedupeDelta: number;
  readonly loadsDelta: number;
  readonly sameResource: boolean;
  readonly refs: number;
  readonly stats: EcoStoreStats;
}

export interface EcoDebugApi {
  readonly ready: boolean;
  readonly backend: BackendReport | null;
  readonly catalog: readonly { readonly id: string; readonly lod: number; readonly file: string }[];
  readonly rows: readonly { readonly key: string; readonly kind: string; readonly note: string; readonly placements: number }[];
  readonly errors: readonly string[];
  stats(): EcoStats;
  sample(frames?: number): Promise<EcoSample>;
  settle(frames?: number): Promise<boolean>;
  disposeAssets(): Promise<EcoDisposeReport>;
  reloadAssets(): Promise<EcoStats>;
  dedupeProbe(key?: string): Promise<EcoDedupeReport>;
  setView(name: string): void;
  groundHeight(x: number, z: number): number;
}

declare global {
  interface Window {
    __ECO__?: EcoDebugApi;
  }
}
