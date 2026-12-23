/**
 * 带字节预算的 LRU 缓存。
 *
 * 用于瓦片网格等 GPU/CPU 资源：按最近使用顺序驱逐，
 * 同时受「条目数」和「估算字节数」两个上限约束。
 * 驱逐时通过 onEvict 回调让调用方释放 GPU 资源。
 */

export interface CacheStats {
  entries: number;
  bytes: number;
  hits: number;
  misses: number;
  evictions: number;
}

export interface ByteBudgetCacheOptions<K, V> {
  maxBytes: number;
  maxEntries: number;
  /** 驱逐或显式删除时调用，用于释放外部资源。 */
  onEvict?: (key: K, value: V) => void;
}

export class ByteBudgetCache<K, V> {
  private readonly map = new Map<K, { value: V; bytes: number }>();
  private readonly maxBytes: number;
  private readonly maxEntries: number;
  private readonly onEvict: ((key: K, value: V) => void) | undefined;
  private currentBytes = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(options: ByteBudgetCacheOptions<K, V>) {
    this.maxBytes = options.maxBytes;
    this.maxEntries = options.maxEntries;
    this.onEvict = options.onEvict;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  get(key: K): V | undefined {
    const entry = this.map.get(key);
    if (entry === undefined) {
      this.misses++;
      return undefined;
    }
    // Map 保持插入顺序：删除后重新插入即移到队尾（最近使用）
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits++;
    return entry.value;
  }

  /** 读取但不改变 LRU 顺序（用于统计与调试）。 */
  peek(key: K): V | undefined {
    return this.map.get(key)?.value;
  }

  /**
   * 标记为最近使用，不改变命中统计。
   * 调用方每帧对本帧仍在使用的条目调用一次，否则「LRU」会退化成 FIFO，
   * 把正在渲染的瓦片（例如永远在用的根瓦片）先驱逐掉。
   */
  touch(key: K): boolean {
    const entry = this.map.get(key);
    if (entry === undefined) return false;
    this.map.delete(key);
    this.map.set(key, entry);
    return true;
  }

  set(key: K, value: V, bytes: number): void {
    const existing = this.map.get(key);
    if (existing !== undefined) {
      this.currentBytes -= existing.bytes;
      this.map.delete(key);
      this.onEvict?.(key, existing.value);
    }
    if (bytes > this.maxBytes) {
      // 单个条目就超预算：直接丢弃，不污染缓存
      this.onEvict?.(key, value);
      return;
    }
    this.map.set(key, { value, bytes });
    this.currentBytes += bytes;
    this.evictWhileOverBudget();
  }

  delete(key: K): boolean {
    const entry = this.map.get(key);
    if (entry === undefined) return false;
    this.map.delete(key);
    this.currentBytes -= entry.bytes;
    this.onEvict?.(key, entry.value);
    return true;
  }

  clear(): void {
    for (const [key, entry] of this.map) this.onEvict?.(key, entry.value);
    this.map.clear();
    this.currentBytes = 0;
  }

  keys(): IterableIterator<K> {
    return this.map.keys();
  }

  get size(): number {
    return this.map.size;
  }

  get bytes(): number {
    return this.currentBytes;
  }

  stats(): CacheStats {
    return {
      entries: this.map.size,
      bytes: this.currentBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }

  private evictWhileOverBudget(): void {
    while (
      (this.map.size > this.maxEntries || this.currentBytes > this.maxBytes) &&
      this.map.size > 0
    ) {
      const oldest = this.map.keys().next();
      if (oldest.done === true) break;
      const key = oldest.value;
      const entry = this.map.get(key)!;
      this.map.delete(key);
      this.currentBytes -= entry.bytes;
      this.evictions++;
      this.onEvict?.(key, entry.value);
    }
  }
}
