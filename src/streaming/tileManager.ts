/**
 * 每个 TileManager 对应唯一的天体、形状、地形数据版本和网格规格。
 * 选择器、CPU 网格、Worker 随快照一同释放。外部键仍是纯拓扑键。
 */
import { type TileId, dirToFaceParam, tileKey, tileParamBounds } from '../planet/cubesphere.ts';
import {
  type LodCamera,
  type LodConfig,
  type LodNode,
  type LodSelection,
  LodSelector,
} from '../planet/quadtree.ts';
import { type RuntimeTerrainSource, type TerrainDescriptor, rasterBytes } from '../planet/source.ts';
import { type TileMeshData, type TileRequest, TERRAIN_GENERATOR_VERSION } from '../planet/terrain.ts';
import { type Vec3, length, sub } from '../core/vec3.ts';
import { ByteBudgetCache } from './cache.ts';
import { RequestCancelledError, RequestScheduler } from './scheduler.ts';
import { TileWorkerPool } from './tileClient.ts';

export interface TileManagerOptions {
  readonly terrain: RuntimeTerrainSource;
  readonly descriptor: TerrainDescriptor;
  readonly lod: LodConfig;
  readonly gridSize: number;
  readonly skirt: boolean;
  readonly workerCount: number;
  readonly maxConcurrentRequests: number;
  readonly maxQueuedRequests: number;
  /** 主线程、Worker 常驻栅格和 CPU 网格缓冲合计预算。 */
  readonly maxCacheBytes: number;
  readonly maxCacheEntries: number;
  readonly staleFrames?: number;
  readonly onReady: (key: string, data: TileMeshData) => void;
  readonly onEvict: (key: string) => void;
}

export interface TileManagerStats {
  readonly renderTiles: number;
  readonly residentTiles: number;
  readonly complete: boolean;
  readonly desiredLeaves: number;
  readonly cacheEntries: number;
  readonly cacheBytes: number;
  readonly rasterBytes: number;
  readonly pending: number;
  readonly running: number;
  readonly queued: number;
  readonly cancelled: number;
  readonly failed: number;
  readonly restarts: number;
  readonly fatalError: string | null;
  readonly budgetHit: boolean;
  readonly visited: number;
  readonly frustumCulled: number;
  readonly horizonCulled: number;
}

const RETRY_LIMIT = 2;
interface Failure {
  attempts: number;
  retryFrame: number;
  seen: number;
  message: string;
}

// 每个地形顶点含 11 个 float，水面顶点 4 个 float；每个三角形 3 个 uint16。
// 按整片有水、含全部裙边估算，避免 LRU 在父子替换途中逐出仍在画面的根。
function maxMeshBytes(n: number, skirt: boolean): number {
  const surface = (n + 1) ** 2;
  const terrain = surface + (skirt ? 4 * (n + 1) : 0);
  const triangles = 4 * n ** 2 + (skirt ? 16 * n : 0);
  return 4 * (terrain * 11 + surface * 4) + 6 * triangles;
}

export class TileManager {
  /** 物理隔离的缓存命名空间；同一快照内直接查拓扑键，避免逐帧拼长串。 */
  readonly cacheNamespace: string;
  private readonly sourceBytes: number;
  private readonly selector: LodSelector;
  private readonly scheduler: RequestScheduler;
  private readonly pool: TileWorkerPool;
  private readonly cache: ByteBudgetCache<string, TileMeshData>;
  private readonly inFlight = new Map<string, { seen: number }>();
  private readonly failures = new Map<string, Failure>();
  private readonly staleFrames: number;
  private frame = 0;
  private disposed = false;
  private lastSelection: LodSelection | null = null;
  private lastRenderKeys: string[] = [];
  private _revision = 0;
  private lastKeySignature = '';
  private readonly resident = new Set<string>();
  private readonly refining = new Set<string>();
  private complete = false;
  private lastCameraPos: Vec3 = [0, 0, 0];

  constructor(private readonly opts: TileManagerOptions) {
    this.staleFrames = opts.staleFrames ?? 2;
    this.sourceBytes = rasterBytes(opts.descriptor) * (1 + opts.workerCount);
    const maxBytes = opts.maxCacheBytes - this.sourceBytes;
    const capacity = Math.min(opts.maxCacheEntries, Math.floor(maxBytes / maxMeshBytes(opts.gridSize, opts.skirt)));
    if (!Number.isSafeInteger(capacity) || capacity < 6 || !Number.isSafeInteger(maxBytes)) {
      throw new RangeError('terrain budget cannot hold six roots and source snapshots');
    }
    if (opts.lod.bodyRadius !== opts.descriptor.params.bodyRadius || opts.gridSize !== opts.lod.gridSize) {
      throw new Error('terrain and LOD configuration mismatch');
    }
    // 六个根，细分一次需要多缓存四个孩子，叶数增加三。
    const maxLeaves = Math.min(opts.lod.maxLeaves, 6 + 3 * Math.floor((capacity - 6) / 4));
    this.cache = new ByteBudgetCache<string, TileMeshData>({
      maxBytes, maxEntries: opts.maxCacheEntries, onEvict: opts.onEvict,
    });
    this.selector = new LodSelector({ ...opts.lod, maxLeaves }, opts.terrain, (key) => this.cache.has(key));
    this.scheduler = new RequestScheduler({
      maxConcurrent: opts.maxConcurrentRequests,
      maxQueued: opts.maxQueuedRequests,
    });
    this.pool = new TileWorkerPool(opts.workerCount, opts.descriptor, opts.maxConcurrentRequests);
    if (this.pool.identity !== opts.terrain.identity) {
      this.pool.dispose();
      throw new Error('terrain snapshot mismatch');
    }
    this.cacheNamespace = JSON.stringify([this.pool.identity, opts.gridSize, opts.skirt]);
  }

  get maxLevel(): number { return this.opts.lod.maxLevel; }
  get gridSize(): number { return this.opts.gridSize; }

  setSplitThresholdPx(thresholdPx: number): void {
    this.selector.setSplitThresholdPx(thresholdPx);
  }

  whenReady(): Promise<void> {
    return this.pool.whenReady();
  }

  update(cam: LodCamera): void {
    if (this.disposed) return;
    this.frame++;
    this.lastCameraPos = cam.position;
    const selection = this.selector.select(cam);
    this.lastSelection = selection;
    this.complete = true;

    // 先排六个根，避免首帧并发槽全被同一面的深层细分占据。
    const visit = (node: LodNode): void => {
      if (this.cache.touch(node.key)) return;
      this.complete = false;
      this.ensureRequested(node);
    };
    const descend = (node: LodNode): void => {
      if (node.children === null) return;
      for (const child of node.children) visit(child);
      for (const child of node.children) descend(child);
    };
    for (const root of selection.roots) visit(root);
    for (const root of selection.roots) descend(root);

    for (const [key, ticket] of this.inFlight) {
      if (this.frame - ticket.seen > this.staleFrames) {
        this.scheduler.cancel(key);
        this.inFlight.delete(key);
      }
    }
    for (const [key, failure] of this.failures) {
      if (failure.seen !== this.frame) this.failures.delete(key);
    }

    // 视锥外也保留脚下的碰撞叶。仅在此处同时切换四个孩子，帧间异步回包只写缓存。
    this.resident.clear();
    this.refining.clear();
    const renderKeys: string[] = [];
    const emit = (node: LodNode): void => {
      if (!this.cache.has(node.key)) return;
      if (node.children !== null) {
        if (node.children.every((c) => this.cache.has(c.key))) {
          for (const child of node.children) emit(child);
          return;
        }
        this.refining.add(node.key);
      }
      this.resident.add(node.key);
      if (node.visible) renderKeys.push(node.key);
    };
    for (const root of selection.roots) emit(root);
    this.lastRenderKeys = renderKeys;
    const sig = renderKeys.join('|');
    if (sig !== this.lastKeySignature) {
      this.lastKeySignature = sig;
      this._revision++;
    }
  }

  renderKeys(): readonly string[] { return this.lastRenderKeys; }

  /** True once every visible level-0 root face tile is cached (avoids partial-tile holes). */
  rootsReady(): boolean {
    if (this.lastSelection === null) return false;
    return this.lastSelection.roots.every((r) => !r.visible || this.cache.has(r.key));
  }

  /** Monotonic counter incremented whenever the visible tile set changes. */
  get revision(): number { return this._revision; }

  /** 本帧所选地表叶，包含视锥外的几何。绘制子集由 renderKeys() 给出。 */
  renderedTileAt(dir: Vec3): string | null {
    if (this.lastSelection === null) return null;
    const fp = dirToFaceParam(dir);
    let node = this.lastSelection.roots[fp.face];
    while (node !== undefined) {
      if (this.resident.has(node.key)) return node.key;
      if (node.children === null) break;
      const b = tileParamBounds(node.tile);
      // tileChildren 顺序为左下、右下、左上、右上，共享边归较小索引。
      const i = fp.p > (b.p0 + b.p1) * 0.5 ? 1 : 0;
      const j = fp.q > (b.q0 + b.q1) * 0.5 ? 2 : 0;
      node = node.children[i + j];
    }
    return null;
  }

  isRefining(key: string): boolean { return this.refining.has(key); }

  debugTree(): readonly LodNode[] { return this.lastSelection?.roots ?? []; }

  getMesh(key: string): TileMeshData | undefined { return this.cache.peek(key); }

  hasTile(key: string): boolean { return this.cache.has(key); }

  tileDistance(dir: Vec3): number {
    const key = this.renderedTileAt(dir);
    if (key === null) return Infinity;
    const mesh = this.cache.peek(key);
    if (mesh === undefined) return Infinity;
    return length(sub(mesh.center, this.lastCameraPos));
  }

  get fatalError(): string | null {
    if (this.disposed) return null;
    if (this.pool.fatalError !== null) return this.pool.fatalError;
    for (const failure of this.failures.values()) {
      if (failure.attempts > RETRY_LIMIT) return failure.message;
    }
    return null;
  }

  stats(): TileManagerStats {
    const s = this.scheduler.stats();
    return {
      renderTiles: this.lastRenderKeys.length,
      residentTiles: this.resident.size,
      complete: this.complete,
      desiredLeaves: this.lastSelection?.leafCount ?? 0,
      cacheEntries: this.cache.size,
      cacheBytes: this.cache.bytes,
      rasterBytes: this.disposed ? 0 : this.sourceBytes,
      pending: this.pool.pendingCount,
      running: s.running,
      queued: s.queued,
      cancelled: s.cancelled,
      failed: s.failed,
      restarts: this.pool.restarts,
      fatalError: this.fatalError,
      budgetHit: this.lastSelection?.budgetHit ?? false,
      visited: this.lastSelection?.visited ?? 0,
      frustumCulled: this.lastSelection?.frustumCulled ?? 0,
      horizonCulled: this.lastSelection?.horizonCulled ?? 0,
    };
  }

  /** 切离天体后停止新生成；已有 CPU/GPU 缓存下次仍可用。 */
  suspend(): void {
    this.scheduler.cancelAll();
    this.inFlight.clear();
    this.failures.clear();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.suspend();
    this.pool.dispose();
    this.cache.clear();
    this.lastSelection = null;
    this.lastRenderKeys = [];
    this.resident.clear();
    this.refining.clear();
    this.complete = false;
  }

  private ensureRequested(node: LodNode): void {
    const { key } = node;
    if (this.disposed || this.pool.fatalError) return;
    const failure = this.failures.get(key);
    if (failure) {
      failure.seen = this.frame;
      if (failure.attempts > RETRY_LIMIT || this.frame < failure.retryFrame) return;
    }
    const priority = (node.tile.level === 0 ? 20e6 : node.fallbackNeeded ? 10e6 : 0) +
      node.errorPx * (node.visible ? 1 : 0.05);
    const existing = this.inFlight.get(key);
    if (existing) {
      existing.seen = this.frame;
      this.scheduler.reprioritize(key, priority);
      return;
    }

    const request: TileRequest = {
      tile: node.tile,
      gridSize: this.opts.gridSize,
      bodyRadius: this.opts.lod.bodyRadius,
      seed: this.opts.descriptor.params.seed,
      generatorVersion: TERRAIN_GENERATOR_VERSION,
      skirt: this.opts.skirt,
    };
    const ticket = { seen: this.frame };
    this.inFlight.set(key, ticket);
    this.scheduler.request(key, priority, (signal) => this.pool.build(request, signal))
      .then((data) => {
        // 旧的取消/完成回调不得覆盖同键的新任务。只接收本帧仍期望的瓦片，
        // 保证缓存中本帧 touch 过的回退链始终比可驱逐的过期项更新。
        if (this.disposed || this.inFlight.get(key) !== ticket) return;
        if (ticket.seen === this.frame) {
          this.cache.set(key, data, data.byteLength);
          if (!this.cache.has(key)) throw new Error('tile exceeds cache capacity');
          this.opts.onReady(key, data);
          this.selector.reportGeometricError(key, data.geometricError);
          this.failures.delete(key);
        }
        this.inFlight.delete(key);
      })
      .catch((err: unknown) => {
        if (this.disposed || this.inFlight.get(key) !== ticket) return;
        this.inFlight.delete(key);
        if (err instanceof RequestCancelledError || ticket.seen !== this.frame) return;
        this.cache.delete(key); // GPU 资源创建失败时也要回滚 CPU 侧就绪标记。
        const attempts = (failure?.attempts ?? 0) + 1;
        const message = `tile ${key}: ${err instanceof Error ? err.message : String(err)}`;
        this.failures.set(key, {
          attempts, retryFrame: this.frame + 2 ** attempts, seen: this.frame, message,
        });
        if (attempts > RETRY_LIMIT) console.error('[tiles]', message);
      });
  }
}

export const tileIdFromKey = (key: string): TileId => {
  const [f, l, x, y] = key.split('/').map(Number);
  return { face: f!, level: l!, ix: x!, iy: y! };
};

export { tileKey };
