import { DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, RepeatWrapping, SRGBColorSpace } from 'three/webgpu';
import type { BodyDefinition } from '../universe/bodies.ts';
import { applyParentGlobeMap } from './parentAtmosphere.ts';

/** Only a single temperate primary exists in the current neighborhood.
 * Keep its distant albedo until we leave the system. The tile pool and
 * the active moon's terrain descriptor are never shared with this job. */
export class ParentGlobe {
  private worker?: Worker;
  private map?: DataTexture;
  private target?: Mesh;
  private targetBodyId?: string;
  /** A preview is drawable, but only report readiness for the full map. */
  get ready() { return !!this.map && !this.worker; }
  get bytes() { return this.map?.image.data?.byteLength ?? 0; }

  request(body: BodyDefinition, target: Mesh) {
    if ((this.target === target && this.targetBodyId === body.id) || !body.terrain) return;
    this.dispose();
    this.target = target;
    this.targetBodyId = body.id;
    const worker = new Worker(new URL('../workers/globeWorker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onerror = () => {
      if (this.worker === worker) this.dispose();
    };
    worker.onmessage = ({ data }: { data: { width: number; height: number; pixels: Uint8Array<ArrayBuffer>; preview?: boolean } }) => {
      if (this.worker !== worker) return;
      if (!data.preview) {
        this.worker = undefined;
        worker.terminate();
      }
      const previous = this.map;
      const map = new DataTexture(data.pixels, data.width, data.height);
      this.map = map;
      map.colorSpace = SRGBColorSpace;
      map.wrapS = RepeatWrapping;
      map.generateMipmaps = true;
      map.minFilter = LinearMipmapLinearFilter;
      map.magFilter = LinearFilter;
      map.needsUpdate = true;
      applyParentGlobeMap(target, map, body);
      previous?.dispose();
    };
    worker.postMessage(body.terrain);
  }

  dispose() {
    if (this.target) {
      applyParentGlobeMap(this.target, null);
    }
    this.worker?.terminate();
    this.map?.dispose();
    this.worker = undefined;
    this.target = undefined;
    this.targetBodyId = undefined;
    this.map = undefined;
  }
}

interface GlobeCacheEntry {
  readonly body: BodyDefinition;
  target: Mesh;
  worker?: Worker;
  map?: DataTexture;
  full: boolean;
}

/**
 * Multi-slot LRU globe texture cache for approaching landable planets from space.
 * Ensures planets bake real continents/ocean/volcanic textures before SOI handoff.
 */
export class ProxyGlobeCache {
  private readonly entries = new Map<string, GlobeCacheEntry>();
  private readonly maxEntries: number;
  private readonly maxWorkers: number;
  private disposed = false;

  constructor(maxEntries = 4, maxWorkers = 2) {
    this.maxEntries = maxEntries;
    this.maxWorkers = maxWorkers;
  }

  has(bodyId: string): boolean {
    return this.entries.has(bodyId);
  }

  get bytes(): number {
    let total = 0;
    for (const e of this.entries.values()) {
      total += e.map?.image.data?.byteLength ?? 0;
    }
    return total;
  }

  request(body: BodyDefinition, target: Mesh): void {
    if (this.disposed || !body.terrain || !body.landable) return;
    const existing = this.entries.get(body.id);
    if (existing) {
      // Refresh LRU position and re-bind if proxy mesh was rebuilt.
      this.entries.delete(body.id);
      this.entries.set(body.id, existing);
      if (existing.target !== target) {
        existing.target = target;
        if (existing.map) applyParentGlobeMap(target, existing.map, body);
      }
      return;
    }

    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.evict(oldestKey);
    }

    const activeWorkers = [...this.entries.values()].filter((e) => e.worker !== undefined).length;
    if (activeWorkers >= this.maxWorkers) return;

    const entry: GlobeCacheEntry = { body, target, full: false };
    this.entries.set(body.id, entry);

    const worker = new Worker(new URL('../workers/globeWorker.ts', import.meta.url), { type: 'module' });
    entry.worker = worker;
    worker.onerror = () => {
      if (entry.worker === worker) this.evict(body.id);
    };
    worker.onmessage = ({ data }: { data: { width: number; height: number; pixels: Uint8Array<ArrayBuffer>; preview?: boolean } }) => {
      if (this.disposed || entry.worker !== worker) return;
      if (!data.preview) {
        entry.worker = undefined;
        entry.full = true;
        worker.terminate();
      }
      const prev = entry.map;
      const map = new DataTexture(data.pixels, data.width, data.height);
      map.colorSpace = SRGBColorSpace;
      map.wrapS = RepeatWrapping;
      map.generateMipmaps = true;
      map.minFilter = LinearMipmapLinearFilter;
      map.magFilter = LinearFilter;
      map.needsUpdate = true;
      entry.map = map;
      applyParentGlobeMap(entry.target, map, body);
      prev?.dispose();
    };
    worker.postMessage({ params: body.terrain, style: body.surfaceStyle });
  }

  private evict(bodyId: string): void {
    const entry = this.entries.get(bodyId);
    if (!entry) return;
    this.entries.delete(bodyId);
    if (entry.map) applyParentGlobeMap(entry.target, null);
    entry.worker?.terminate();
    entry.map?.dispose();
    entry.worker = undefined;
    entry.map = undefined;
  }

  dispose(): void {
    this.disposed = true;
    for (const id of [...this.entries.keys()]) this.evict(id);
    this.entries.clear();
  }
}
