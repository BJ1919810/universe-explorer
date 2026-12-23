/**
 * 瓦片生成 Worker。
 *
 * 消息协议：
 *   main → worker: { type: 'init', descriptor } | { type: 'tile', id, request }
 *   worker → main: ready(identity) / init-error → tile(id, data) / error(id, error)
 *
 * 缓冲通过 transferable 传回，避免主线程重复拷贝。
 *
 * 已知限制（M0 记录）：buildTile 是同步的，worker 在执行期间无法处理取消消息。
 * 因此「取消」只在请求尚未派发到 worker 时真正生效；已派发的请求在结果返回后
 * 由主线程直接丢弃。排队中的请求由调度器取消，不进入 worker。
 */

import {
  type ProceduralTerrainParams,
  type TerrainSource,
  type TileMeshData,
  type TileRequest,
} from '../planet/terrain.ts';
import type { RasterGrid } from '../planet/raster.ts';
import { createTerrainSource, type TerrainDescriptor } from '../planet/source.ts';

export type WorkerInitMessage =
  | { readonly type: 'init'; readonly descriptor: TerrainDescriptor }
  // 保留 M4 早期独立 Worker 探针的球面输入。
  | { readonly type: 'init'; readonly params: ProceduralTerrainParams; readonly raster?: RasterGrid };

export interface WorkerTileMessage {
  readonly type: 'tile';
  readonly id: number;
  readonly request: TileRequest;
}

export type WorkerInbound = WorkerInitMessage | WorkerTileMessage;

export interface WorkerReadyMessage {
  readonly type: 'ready';
  readonly identity: string;
}

export interface WorkerInitError {
  readonly type: 'init-error';
  readonly error: string;
}

export interface WorkerTileResult {
  readonly type: 'tile';
  readonly id: number;
  readonly data: TileMeshData;
}

export interface WorkerErrorMessage {
  readonly type: 'error';
  readonly id: number;
  readonly error: string;
}

export type WorkerOutbound = WorkerReadyMessage | WorkerInitError | WorkerTileResult | WorkerErrorMessage;

let terrain: TerrainSource | null = null;

const descriptorOf = (msg: WorkerInitMessage): TerrainDescriptor => {
  if ('descriptor' in msg) return msg.descriptor;
  const base = { bodyId: 'legacy-probe', params: msg.params,
    shape: { kind: 'sphere' as const, radius: msg.params.bodyRadius } };
  return msg.raster
    ? { ...base, kind: 'rasterComposite', grids: [msg.raster] }
    : { ...base, kind: 'procedural' };
};

/** Worker 全局作用域的最小接口，避免同时引入 DOM 与 WebWorker 两套 lib。 */
interface WorkerScope {
  onmessage: ((ev: MessageEvent<WorkerInbound>) => void) | null;
  postMessage(message: WorkerOutbound, transfer?: Transferable[]): void;
}

const ctx = self as unknown as WorkerScope;

ctx.onmessage = (ev: MessageEvent<WorkerInbound>) => {
  const msg = ev.data;
  if (msg.type === 'init') {
    terrain = null;
    try {
      const source = createTerrainSource(descriptorOf(msg));
      terrain = source;
      ctx.postMessage({ type: 'ready', identity: source.identity });
    } catch (err) {
      terrain = null;
      ctx.postMessage({ type: 'init-error', error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (msg.type === 'tile') {
    if (terrain === null) {
      ctx.postMessage({ type: 'error', id: msg.id, error: 'worker not initialised' } satisfies WorkerErrorMessage);
      return;
    }
    try {
      const data = terrain.buildTile(msg.request);
      const transfer: Transferable[] = [
        data.positions.buffer,
        data.normals.buffer,
        data.elevations.buffer,
        data.slopes.buffer,
        data.temperatures.buffer,
        data.moistures.buffer,
        data.details.buffer,
        data.indices.buffer,
      ];
      if (data.water !== null) {
        transfer.push(data.water.positions.buffer, data.water.depths.buffer, data.water.indices.buffer);
      }
      ctx.postMessage({ type: 'tile', id: msg.id, data } satisfies WorkerTileResult, transfer);
    } catch (err) {
      ctx.postMessage({
        type: 'error',
        id: msg.id,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      } satisfies WorkerErrorMessage);
    }
  }
};
