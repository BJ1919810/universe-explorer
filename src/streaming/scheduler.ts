/**
 * 有界异步任务调度器。
 *
 * 需求（spec/ARCHITECTURE.md「球面地形与资源」）：
 *  - 按优先级调度（可见性 / 屏幕误差 / 速度方向）；
 *  - 有界并发 + 有界队列，队列满时按优先级反压（丢弃最不重要的请求）；
 *  - 取消：排队中的直接移除，运行中的通过 AbortSignal 中止；
 *  - 同一 key 去重，重复请求复用同一个 Promise；
 *  - 结果与完成顺序无关：调用方按 key 写入缓存，不依赖到达顺序。
 */

export class RequestCancelledError extends Error {
  constructor(public readonly key: string) {
    super(`request cancelled: ${key}`);
    this.name = 'RequestCancelledError';
  }
}

export interface SchedulerOptions {
  /** 同时运行的最大任务数。 */
  maxConcurrent: number;
  /** 排队等待的最大任务数（不含运行中）。 */
  maxQueued: number;
}

export interface SchedulerStats {
  running: number;
  queued: number;
  submitted: number;
  completed: number;
  cancelled: number;
  failed: number;
  droppedByBackpressure: number;
  peakQueued: number;
}

export type TaskFn<T> = (signal: AbortSignal) => Promise<T>;

interface Entry<T> {
  readonly key: string;
  priority: number;
  readonly fn: TaskFn<T>;
  readonly controller: AbortController;
  readonly promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
  state: 'queued' | 'running' | 'done';
}

export class RequestScheduler {
  private readonly maxConcurrent: number;
  private readonly maxQueued: number;
  private readonly entries = new Map<string, Entry<unknown>>();
  private queue: Entry<unknown>[] = [];
  private running = 0;
  private submitted = 0;
  private completed = 0;
  private cancelled = 0;
  private failed = 0;
  private droppedByBackpressure = 0;
  private peakQueued = 0;

  constructor(options: SchedulerOptions) {
    this.maxConcurrent = Math.max(1, options.maxConcurrent);
    this.maxQueued = Math.max(1, options.maxQueued);
  }

  /** 提交请求。同一 key 重复提交返回同一个 Promise（优先级取较大者）。 */
  request<T>(key: string, priority: number, fn: TaskFn<T>): Promise<T> {
    const existing = this.entries.get(key);
    if (existing !== undefined) {
      if (priority > existing.priority) existing.priority = priority;
      return existing.promise as Promise<T>;
    }

    if (this.queue.length >= this.maxQueued) {
      // 反压：找队列里优先级最低的请求，若比新请求更不重要则丢弃它
      let lowestIdx = 0;
      for (let i = 1; i < this.queue.length; i++) {
        if (this.queue[i]!.priority < this.queue[lowestIdx]!.priority) lowestIdx = i;
      }
      const lowest = this.queue[lowestIdx]!;
      if (lowest.priority >= priority) {
        this.droppedByBackpressure++;
        return Promise.reject(new RequestCancelledError(key));
      }
      this.queue.splice(lowestIdx, 1);
      this.entries.delete(lowest.key);
      this.cancelled++;
      this.droppedByBackpressure++;
      lowest.reject(new RequestCancelledError(lowest.key));
    }

    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // 避免「已取消但无人 await」时产生 unhandledrejection
    promise.catch(() => undefined);

    const entry: Entry<T> = {
      key,
      priority,
      fn,
      controller: new AbortController(),
      promise,
      resolve,
      reject,
      state: 'queued',
    };
    this.entries.set(key, entry as Entry<unknown>);
    this.queue.push(entry as Entry<unknown>);
    this.submitted++;
    if (this.queue.length > this.peakQueued) this.peakQueued = this.queue.length;
    this.pump();
    return promise;
  }

  /** 调整排队中请求的优先级。 */
  reprioritize(key: string, priority: number): void {
    const entry = this.entries.get(key);
    if (entry !== undefined && entry.state === 'queued') entry.priority = priority;
  }

  /** 取消请求。运行中的任务通过 AbortSignal 收到中止信号。 */
  cancel(key: string): boolean {
    const entry = this.entries.get(key);
    if (entry === undefined || entry.state === 'done') return false;
    if (entry.state === 'queued') {
      const idx = this.queue.indexOf(entry);
      if (idx >= 0) this.queue.splice(idx, 1);
    }
    this.entries.delete(key);
    entry.state = 'done';
    this.cancelled++;
    entry.controller.abort();
    entry.reject(new RequestCancelledError(key));
    return true;
  }

  /** 取消所有排队中的请求（运行中的任务收到中止信号）。 */
  cancelAll(): void {
    for (const key of [...this.entries.keys()]) this.cancel(key);
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  stats(): SchedulerStats {
    return {
      running: this.running,
      queued: this.queue.length,
      submitted: this.submitted,
      completed: this.completed,
      cancelled: this.cancelled,
      failed: this.failed,
      droppedByBackpressure: this.droppedByBackpressure,
      peakQueued: this.peakQueued,
    };
  }

  private pump(): void {
    while (this.running < this.maxConcurrent && this.queue.length > 0) {
      // 线性扫描取最高优先级；队列有界（默认几十到几百），开销可忽略
      let bestIdx = 0;
      for (let i = 1; i < this.queue.length; i++) {
        if (this.queue[i]!.priority > this.queue[bestIdx]!.priority) bestIdx = i;
      }
      const entry = this.queue[bestIdx]!;
      this.queue.splice(bestIdx, 1);
      entry.state = 'running';
      this.running++;
      void this.run(entry);
    }
  }

  private async run(entry: Entry<unknown>): Promise<void> {
    try {
      const value = await entry.fn(entry.controller.signal);
      if (entry.state === 'done') return; // 运行期间被取消
      entry.state = 'done';
      this.entries.delete(entry.key);
      this.completed++;
      entry.resolve(value);
    } catch (err) {
      if (entry.state === 'done') return;
      entry.state = 'done';
      this.entries.delete(entry.key);
      this.failed++;
      entry.reject(err);
    } finally {
      this.running--;
      this.pump();
    }
  }
}
