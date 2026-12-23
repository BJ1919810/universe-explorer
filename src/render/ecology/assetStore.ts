/**
 * 按需加载的引用计数缓存。
 *
 * 设计目标（ECO-01A §3）：
 *   - 同一个 key 的并发请求合并为一次加载；
 *   - 命中缓存直接复用，引用计数归零后按 maxIdle 策略释放；
 *   - 加载失败被记录并快速失败，不缓存坏结果，可显式重试；
 *   - 销毁后不保留资源，加载中销毁也不会把迟到结果留在缓存里。
 *
 * 与 three 解耦：load/dispose/measure 由调用方注入，便于单测覆盖生命周期。
 */

export type AssetStoreEventType =
  | 'load'
  | 'hit'
  | 'dedupe'
  | 'miss'
  | 'release'
  | 'evict'
  | 'fail'
  | 'dispose';

export interface AssetStoreEvent {
  readonly type: AssetStoreEventType;
  readonly key: string;
  readonly ms?: number;
  readonly bytes?: number;
}

export interface AssetStoreOptions<T> {
  /** 实际加载一个 key。失败时 reject。 */
  readonly load: (key: string) => Promise<T>;
  /** 释放一个资源：必须同步释放几何/材质/纹理等 GPU 资源。 */
  readonly dispose: (key: string, resource: T) => void;
  /** 估算常驻字节，用于统计（不是驱动的显存读数）。 */
  readonly measure?: (resource: T) => number;
  /** 引用归零后最多保留多少个空闲资源；默认 0（立即释放）。 */
  readonly maxIdle?: number;
  readonly now?: () => number;
  readonly onEvent?: (event: AssetStoreEvent) => void;
}

export interface AssetHandle<T> {
  readonly key: string;
  readonly resource: T;
  /** 幂等释放；返回是否真正发生了一次释放。 */
  release(): boolean;
}

export interface AssetStoreStats {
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

interface StoreEntry<T> {
  readonly key: string;
  state: 'loading' | 'ready' | 'failed';
  refs: number;
  lastUsed: number;
  resource: T | null;
  error: unknown;
  promise: Promise<T>;
}

export class AssetStore<T> {
  private readonly options: AssetStoreOptions<T>;
  private readonly now: () => number;
  private readonly entries = new Map<string, StoreEntry<T>>();
  private disposed = false;
  private maxIdle: number;
  private loads = 0;
  private hits = 0;
  private dedupes = 0;
  private misses = 0;
  private evictions = 0;
  private failures = 0;
  private disposals = 0;

  constructor(options: AssetStoreOptions<T>) {
    this.options = options;
    this.now = options.now ?? (() => performance.now());
    this.maxIdle = Math.max(0, options.maxIdle ?? 0);
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** 调整空闲保留数量；调小后立即按 LRU 释放多余资源。 */
  setMaxIdle(maxIdle: number): void {
    this.maxIdle = Math.max(0, maxIdle);
    this.evictIdle();
  }

  /** 当前 ready 状态的 key。 */
  keys(): string[] {
    return [...this.entries.values()]
      .filter((entry) => entry.state === 'ready')
      .map((entry) => entry.key);
  }

  /** 加载失败后允许重新尝试。 */
  retry(key: string): void {
    const entry = this.entries.get(key);
    if (entry?.state === 'failed') this.entries.delete(key);
  }

  async acquire(key: string): Promise<AssetHandle<T>> {
    if (this.disposed) throw new Error('AssetStore has been disposed');

    const existing = this.entries.get(key);
    if (existing?.state === 'failed') {
      this.failures++;
      throw existing.error;
    }
    if (existing?.state === 'ready') {
      existing.refs++;
      existing.lastUsed = this.now();
      this.hits++;
      this.emit({ type: 'hit', key });
      return this.makeHandle(existing);
    }
    if (existing?.state === 'loading') {
      this.dedupes++;
      this.emit({ type: 'dedupe', key });
      const resource = await existing.promise;
      return this.adopt(existing, key, resource);
    }

    this.misses++;
    this.loads++;
    const started = this.now();
    const created: StoreEntry<T> = {
      key,
      state: 'loading',
      refs: 0,
      lastUsed: started,
      resource: null,
      error: null,
      promise: Promise.resolve(null as unknown as T),
    };
    this.entries.set(key, created);
    created.promise = this.options.load(key).then(
      (resource) => {
        created.resource = resource;
        created.state = 'ready';
        created.lastUsed = this.now();
        return resource;
      },
      (error: unknown) => {
        created.state = 'failed';
        created.error = error;
        this.failures++;
        this.emit({ type: 'fail', key });
        throw error;
      },
    );

    // 失败时 promise 直接 reject，由调用方处理；失败条目不缓存资源。
    const resource = await created.promise;
    const handle = this.adopt(created, key, resource);
    const ms = this.now() - started;
    const bytes = this.options.measure?.(resource) ?? 0;
    this.emit({ type: 'load', key, ms, bytes });
    return handle;
  }

  /** 按 LRU 释放引用为零的空闲资源，直到不超过 maxIdle。 */
  evictIdle(): void {
    const idle = [...this.entries.values()]
      .filter((entry) => entry.state === 'ready' && entry.refs === 0)
      .sort((a, b) => a.lastUsed - b.lastUsed);
    while (idle.length > this.maxIdle) {
      const victim = idle.shift();
      if (victim === undefined) break;
      this.releaseEntryNow(victim);
      this.evictions++;
      this.emit({ type: 'evict', key: victim.key });
    }
  }

  /** 释放全部缓存与加载中资源。幂等。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of [...this.entries.values()]) {
      if (entry.state === 'ready') {
        this.releaseEntryNow(entry);
      } else {
        // 加载中的 promise 结束后会在 acquire 的销毁分支释放；这里只防未处理的 rejection。
        entry.promise.catch(() => undefined);
        this.entries.delete(entry.key);
      }
    }
    this.emit({ type: 'dispose', key: '*' });
  }

  stats(): AssetStoreStats {
    let ready = 0;
    let loading = 0;
    let failed = 0;
    let refs = 0;
    let residentBytes = 0;
    for (const entry of this.entries.values()) {
      if (entry.state === 'ready') {
        ready++;
        refs += entry.refs;
        if (entry.resource !== null) residentBytes += this.options.measure?.(entry.resource) ?? 0;
      } else if (entry.state === 'loading') {
        loading++;
      } else {
        failed++;
      }
    }
    return {
      entries: this.entries.size,
      ready,
      loading,
      failed,
      refs,
      residentBytes,
      maxIdle: this.maxIdle,
      loads: this.loads,
      hits: this.hits,
      dedupes: this.dedupes,
      misses: this.misses,
      evictions: this.evictions,
      failures: this.failures,
      disposals: this.disposals,
      disposed: this.disposed,
    };
  }

  private makeHandle(entry: StoreEntry<T>): AssetHandle<T> {
    const resource = entry.resource as T;
    let released = false;
    const store = this;
    return {
      key: entry.key,
      resource,
      release(): boolean {
        if (released) return false;
        released = true;
        store.releaseEntry(entry);
        return true;
      },
    };
  }

  /**
   * 把加载完成的资源交给调用方，并明确所有权。
   *
   * dispose() 可能先于 acquire 的 await continuation 运行：此时 dispose 已经
   * 通过 releaseEntryNow() 释放了资源并把 entry.resource 置空。这里只在资源
   * 仍由本 entry 持有时释放一次，避免同一个 GPU 资源被 dispose 两次。
   */
  private adopt(entry: StoreEntry<T>, key: string, resource: T): AssetHandle<T> {
    if (this.disposed) {
      if (entry.resource === resource) {
        this.options.dispose(key, resource);
        this.disposals++;
        entry.resource = null;
      }
      this.entries.delete(key);
      throw new Error('AssetStore was disposed while loading ' + key);
    }
    if (entry.state !== 'ready' || entry.resource !== resource || this.entries.get(key) !== entry) {
      throw new Error('AssetStore released ' + key + ' before acquire completed');
    }
    entry.refs++;
    entry.lastUsed = this.now();
    return this.makeHandle(entry);
  }

  private releaseEntry(entry: StoreEntry<T>): void {
    if (entry.refs > 0) entry.refs--;
    entry.lastUsed = this.now();
    this.emit({ type: 'release', key: entry.key });
    if (entry.refs === 0 && entry.state === 'ready') this.evictIdle();
  }

  private releaseEntryNow(entry: StoreEntry<T>): void {
    if (entry.resource !== null) {
      this.options.dispose(entry.key, entry.resource);
      this.disposals++;
    }
    entry.resource = null;
    this.entries.delete(entry.key);
  }

  private emit(event: AssetStoreEvent): void {
    this.options.onEvent?.(event);
  }
}
