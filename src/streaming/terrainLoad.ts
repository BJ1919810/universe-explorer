import type { RasterGrid } from '../planet/raster.ts';

/** A manifest is a small regional overlay. Never accept an unbounded response,
 * trust Content-Length alone, or let external input set the body/shape/fallback. */
export const MAX_REGION_BYTES = 4 * 1024 * 1024;

export async function readRegion(url: URL, signal: AbortSignal): Promise<readonly RasterGrid[]> {
  const response = await fetch(url, {signal, mode:'same-origin', redirect:'error', cache:'no-cache'});
  if (!response.ok || !response.body) throw new Error('DEM HTTP ' + response.status);
  const reader = response.body.getReader();
  let bytes = 0;
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let json = '';
  try {
    if (Number(response.headers.get('Content-Length')) > MAX_REGION_BYTES) throw new RangeError('DEM too large');
    for (;;) {
      const {done,value} = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_REGION_BYTES) throw new RangeError('DEM too large');
      json += decoder.decode(value,{stream:true});
    }
    json += decoder.decode();
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
  const data: unknown = JSON.parse(json);
  if (!Array.isArray(data) || data.length===0 || data.length>63 ||
      data.some(g=> !g || !Array.isArray(g.values) || !g.values.every((x:unknown)=>Number.isFinite(x))))
    throw new Error('invalid DEM regional manifest');
  // Registration, datum, numeric dimensions and mosaics checked by createTerrainSource.
  return data as RasterGrid[];
}

export interface PreparedTerrain {
  dispose(): void;
}

export type LoadResult = 'committed'|'cancelled'|'failed';

/** Exactly one staging slot. Older fetches, workers and timers cannot publish.
 * Ownership transfers synchronously at commit. The previous front buffer is
 * retained on failures, including cancellation during LOD warm-up. */
export class TerrainLoad<T extends PreparedTerrain> {
  private pending?: AbortController;
  private disposed = false;
  private staging?: T;
  generation = 0;
  error: string | null = null;

  get loading(): boolean { return this.pending !== undefined; }
  get candidate(): T | undefined { return this.staging; }

  cancel(): void {
    this.pending?.abort();
    this.pending = undefined;
    this.staging?.dispose();
    this.staging = undefined;
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
  }

  async replace<D>(
    load: (signal: AbortSignal)=>Promise<D>,
    create: (data:D)=>T,
    warm: (candidate:T, signal:AbortSignal)=>Promise<void>,
    publish: (candidate:T)=>void,
    timeoutMs = 30_000,
  ): Promise<LoadResult> {
    if (this.disposed) return 'cancelled';
    this.cancel();
    this.error = null;
    const controller = new AbortController();
    const {signal} = controller;
    this.pending = controller;
    const generation = ++this.generation;
    // Race even non-cooperative loaders. No constructor runs after abort.
    const stopped = new Promise<never>((_,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    });
    // Prevent unhandled rejections if abort/timeout settles Promise.race before load/warm/stopped finishes.
    stopped.catch(() => undefined);
    const timer = setTimeout(()=>controller.abort(new DOMException('DEM timeout','TimeoutError')),timeoutMs);
    try {
      const loadPromise = load(signal);
      loadPromise.catch(() => undefined);
      const data = await Promise.race([loadPromise,stopped]);
      signal.throwIfAborted();
      const next = create(data);
      this.staging = next;
      const warmPromise = warm(next,signal);
      warmPromise.catch(() => undefined);
      await Promise.race([warmPromise,stopped]);
      signal.throwIfAborted();
      if (generation !== this.generation || this.pending !== controller) return 'cancelled';
      this.staging = undefined;
      try {
        publish(next);
      } catch (err) {
        next.dispose();
        throw err;
      }
      return 'committed';
    } catch (error) {
      if (this.pending !== controller) return 'cancelled';
      this.error = String(signal.aborted ? signal.reason : error);
      return 'failed';
    } finally {
      clearTimeout(timer);
      if (this.pending === controller) this.cancel();
    }
  }
}
