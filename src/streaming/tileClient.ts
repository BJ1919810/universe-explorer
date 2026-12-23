/**
 * 一代地形数据独占一个池。初始化时比对各 Worker 的数据身份。
 * 每个 Worker 只允许一个已派发的同步构建。取消后立即释放调用方，
 * 但保留该槽的忙状态直至回包或超时，避免高速切换时往消息队列无限堆积。
 */
import { type TerrainDescriptor, terrainIdentity } from '../planet/source.ts';
import type { TileMeshData, TileRequest } from '../planet/terrain.ts';
import { tileKey } from '../planet/cubesphere.ts';
import type { WorkerInbound, WorkerOutbound } from '../workers/tileWorker.ts';

interface Pending {
  readonly request: TileRequest;
  readonly resolve: (data: TileMeshData) => void;
  readonly reject: (reason: unknown) => void;
  readonly signal: AbortSignal;
  readonly onAbort: () => void;
}

interface Slot {
  readonly worker: Worker;
  readonly restarts: number;
  ready: boolean;
  active: number | null;
  timer?: ReturnType<typeof setTimeout>;
}

const TIMEOUT_MS = 15_000;
const RESTART_LIMIT = 2;
const aborted = () => new DOMException('aborted', 'AbortError');

export class TileWorkerPool {
  readonly identity: string;
  private readonly slots = new Set<Slot>();
  private readonly pending = new Map<number, Pending>();
  private readonly waiting = new Set<number>();
  private readonly ready: Promise<void>;
  private resolveReady!: () => void;
  private rejectReady!: (error: Error) => void;
  private started = false;
  private terminal: Error | null = null;
  private nextId = 1;
  private restartCount = 0;

  constructor(
    private readonly size: number,
    private readonly descriptor: TerrainDescriptor,
    private readonly maxPending = 2 * size,
  ) {
    if (!Number.isSafeInteger(size) || size < 1 || !Number.isSafeInteger(maxPending) || maxPending < 1) {
      throw new RangeError('invalid tile worker capacity');
    }
    this.identity = terrainIdentity(descriptor);
    this.ready = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    // 多天体依次等待初始化，后创建的池可能先失败。保留原 Promise 的拒绝语义。
    void this.ready.catch(() => undefined);
    for (let i = 0; i < size && !this.terminal; i++) this.spawn(0);
  }

  whenReady(): Promise<void> {
    return this.terminal ? Promise.reject(this.terminal) : this.ready;
  }

  build(request: TileRequest, signal: AbortSignal): Promise<TileMeshData> {
    if (this.terminal) return Promise.reject(this.terminal);
    if (signal.aborted) return Promise.reject(aborted());
    if (this.pending.size >= this.maxPending) return Promise.reject(new Error('tile worker queue full'));
    const id = this.nextId++;
    return new Promise<TileMeshData>((resolve, reject) => {
      const onAbort = () => this.take(id)?.reject(aborted());
      signal.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, { request, resolve, reject, signal, onAbort });
      this.waiting.add(id);
      this.dispatch();
    });
  }

  get pendingCount(): number { return this.pending.size; }
  get restarts(): number { return this.restartCount; }
  get fatalError(): string | null { return this.terminal?.message ?? null; }

  dispose(): void {
    this.stop(new Error('tile worker pool disposed'));
  }

  private spawn(restarts: number): void {
    try {
      const worker = new Worker(new URL('../workers/tileWorker.ts', import.meta.url), {
        type: 'module',
      });
      const slot: Slot = { worker, restarts, ready: false, active: null };
      this.slots.add(slot);
      worker.addEventListener('message', (ev: MessageEvent<WorkerOutbound>) => {
        if (this.slots.has(slot)) this.handle(slot, ev.data);
      });
      worker.addEventListener('error', (ev) => {
        ev.preventDefault();
        this.failSlot(slot, new Error(ev.message || 'tile worker crashed'));
      });
      worker.addEventListener('messageerror', () => this.failSlot(slot, new Error('invalid tile message')));
      slot.timer = setTimeout(() => this.failSlot(slot, new Error('tile worker init timeout')), TIMEOUT_MS);
      worker.postMessage({ type: 'init', descriptor: this.descriptor } satisfies WorkerInbound);
    } catch (err) {
      this.stop(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private dispatch(): void {
    if (!this.started || this.terminal) return;
    for (const slot of this.slots) {
      if (this.waiting.size === 0) return;
      if (!slot.ready || slot.active !== null) continue;
      const id = this.waiting.values().next().value!;
      this.waiting.delete(id);
      slot.active = id;
      slot.timer = setTimeout(() => this.failSlot(slot, new Error('tile build timeout')), TIMEOUT_MS);
      const { request } = this.pending.get(id)!;
      try {
        slot.worker.postMessage({ type: 'tile', id, request } satisfies WorkerInbound);
      } catch (err) {
        this.failSlot(slot, err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  private handle(slot: Slot, msg: WorkerOutbound): void {
    if (msg.type === 'init-error') {
      this.stop(new Error(`tile worker init failed: ${msg.error}`));
      return;
    }
    if (msg.type === 'ready') {
      if (slot.ready) return;
      if (msg.identity !== this.identity) {
        this.stop(new Error('terrain identity mismatch'));
        return;
      }
      clearTimeout(slot.timer);
      slot.ready = true;
      if (!this.started && this.slots.size === this.size && [...this.slots].every((s) => s.ready)) {
        this.started = true;
        this.resolveReady();
      }
    } else {
      if (slot.active !== msg.id) return;
      clearTimeout(slot.timer);
      slot.active = null;
      const entry = this.take(msg.id);
      if (entry) {
        if (msg.type === 'error') entry.reject(new Error(msg.error));
        else if (msg.data.key !== tileKey(entry.request.tile)) entry.reject(new Error('tile key mismatch'));
        else entry.resolve(msg.data);
      }
    }
    this.dispatch();
  }

  private take(id: number): Pending | undefined {
    const entry = this.pending.get(id);
    if (entry) {
      entry.signal.removeEventListener('abort', entry.onAbort);
      this.pending.delete(id);
      this.waiting.delete(id);
    }
    return entry;
  }

  private failSlot(slot: Slot, error: Error): void {
    if (!this.slots.has(slot)) return;
    if (!this.started || slot.restarts >= RESTART_LIMIT) {
      this.stop(error);
      return;
    }
    this.slots.delete(slot);
    clearTimeout(slot.timer);
    slot.worker.terminate();
    if (slot.active !== null) this.take(slot.active)?.reject(error);
    this.restartCount++;
    this.spawn(slot.restarts + 1);
  }

  private stop(error: Error): void {
    if (this.terminal) return;
    this.terminal = error;
    for (const slot of this.slots) {
      clearTimeout(slot.timer);
      slot.worker.terminate();
    }
    this.slots.clear();
    this.rejectReady(error);
    for (const id of this.pending.keys()) this.take(id)?.reject(error);
  }
}
