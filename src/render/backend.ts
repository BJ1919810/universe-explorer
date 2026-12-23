/**
 * 渲染后端创建与能力探测。
 *
 * 原则（AGENTS.md §4）：WebGPU 优先，显式处理不支持的情况，
 * 不把 WebGL2 回退伪装成 WebGPU。报告里同时记录「请求的后端」与「实际后端」。
 */

import { REVISION, WebGPURenderer } from 'three/webgpu';

export interface AdapterReport {
  readonly vendor: string;
  readonly architecture: string;
  readonly device: string;
  readonly description: string;
  readonly isFallbackAdapter: boolean | null;
}

export interface BackendReport {
  readonly requested: 'webgpu' | 'webgl2';
  readonly actual: 'webgpu' | 'webgl2';
  readonly forcedWebGL: boolean;
  readonly webgpuApiPresent: boolean;
  readonly adapter: AdapterReport | null;
  /** Features enabled on the rendering device. Kept under the original debug API key. */
  readonly adapterFeatures: string[];
  readonly timestampQuery: boolean;
  readonly preferredCanvasFormat: string | null;
  readonly reversedDepthBuffer: boolean;
  readonly userAgent: string;
  readonly threeRevision: string;
  readonly errors: string[];
}

export interface RendererOptions {
  readonly forceWebGL: boolean;
  readonly antialias: boolean;
  readonly reversedDepthBuffer: boolean;
  readonly trackTimestamp: boolean;
}

export interface CreatedRenderer {
  readonly renderer: WebGPURenderer;
  readonly report: BackendReport;
}

export const createRenderer = async (
  canvas: HTMLCanvasElement,
  options: RendererOptions,
): Promise<CreatedRenderer> => {
  const errors: string[] = [];
  const webgpuApiPresent = typeof navigator !== 'undefined' && 'gpu' in navigator;

  const renderer = new WebGPURenderer({
    canvas,
    antialias: options.antialias,
    forceWebGL: options.forceWebGL,
    reversedDepthBuffer: options.reversedDepthBuffer,
    // A 25 mm near plane and a multi-megametre sky collapse to the same
    // forward-Z value. Keep enough precision for planets to occlude stars.
    logarithmicDepthBuffer: !options.reversedDepthBuffer,
    trackTimestamp: options.trackTimestamp,
    powerPreference: 'high-performance',
  });

  try {
    await renderer.init();
  } catch (err) {
    errors.push(`renderer.init() failed: ${String(err)}`);
    throw err;
  }

  // WebGL may reject reversed Z during init if clip control is unavailable.
  // Three reads this flag when compiling the first node material.
  if (!renderer.reversedDepthBuffer && !renderer.logarithmicDepthBuffer) {
    Object.assign(renderer, { logarithmicDepthBuffer: true });
  }
  const backend = renderer.backend as unknown as { isWebGPUBackend?: boolean; device?: GPUDevice };
  const actual: 'webgpu' | 'webgl2' = backend.isWebGPUBackend === true ? 'webgpu' : 'webgl2';
  // A separate adapter request can choose a different GPU on hybrid systems.
  const device = actual === 'webgpu' ? backend.device : undefined;
  const info = device?.adapterInfo;
  const adapter: AdapterReport | null = info ? {
    vendor: info.vendor,
    architecture: info.architecture,
    device: info.device,
    description: info.description,
    isFallbackAdapter: info.isFallbackAdapter ?? null,
  } : null;

  if (!options.forceWebGL && actual !== 'webgpu') {
    errors.push('WebGPU 不可用，已回退到 WebGL2 后端（能力不等价，见 ARCHITECTURE.md）');
  }

  return {
    renderer,
    report: {
      requested: options.forceWebGL ? 'webgl2' : 'webgpu',
      actual,
      forcedWebGL: options.forceWebGL,
      webgpuApiPresent,
      adapter,
      adapterFeatures: device ? [...device.features].sort() : [],
      timestampQuery: device?.features.has('timestamp-query') ?? false,
      preferredCanvasFormat: device ? navigator.gpu.getPreferredCanvasFormat() : null,
      reversedDepthBuffer: renderer.reversedDepthBuffer,
      userAgent: navigator.userAgent,
      threeRevision: REVISION,
      errors,
    },
  };
};
