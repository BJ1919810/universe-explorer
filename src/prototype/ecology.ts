/**
 * ECO-01A 浏览器原型入口（独立于主线 app.ts / BodyRuntime）。
 *
 * 目的：用真实 Three.js WebGPURenderer 与同一份 backend.ts 渲染三款原始 GLB，
 * 验证按需加载、primitive 批处理、InstancedMesh 共享、双后端绘制、
 * 资源释放与失败回退，并输出可复核的绘制/资源/帧时间数据。
 *
 * 本页不接入生产散布层，也不改变地形、seed、GroundSampler 或飞行状态机；
 * 仅作为 ECO-01A 的隔离试验场景与固定机位取证入口。
 *
 * URL 参数：
 *   ?backend=webgl2     强制 WebGL2 后端（默认 WebGPU）
 *   ?assets=off         关闭资产试验：不加载 URL 表、不请求任何 GLB，只显示程序化替身
 *   ?fail=daisy|pine-1|slab  让指定资产走失败路径，验证回退
 *   ?hud=0              隐藏 HUD（截图对比用）
 *   ?shadows=0          关闭阴影
 *   ?view=hero|near|wide  固定机位
 */
import {
  ACESFilmicToneMapping,
  AmbientLight,
  BackSide,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SphereGeometry,
} from 'three/webgpu';
import { createRenderer, type BackendReport } from '../render/backend.ts';
import type {
  EcoDedupeReport,
  EcoDisposeReport,
  EcoSample,
  EcoStats,
} from './ecologyApi.ts';
import {
  ECO_ASSET_BY_KEY,
  ECO_ASSET_CATALOG,
  assetKey,
  type EcologyAssetId,
} from '../render/ecology/assetCatalog.ts';
import { AssetStore, type AssetStoreEvent, type AssetStoreStats } from '../render/ecology/assetStore.ts';
import { GlbLoader, type LoadedGlb } from '../render/ecology/glbAsset.ts';
import { InstancedAssetLayer, type LayerStats } from '../render/ecology/instancedLayer.ts';
import { makePlacements, type Placement, type PlacementArea } from '../render/ecology/pilotPlacements.ts';
import {
  createFallbackBatch,
  disposeFallbackTemplates,
  type FallbackKind,
} from '../render/ecology/fallbackBatch.ts';

const params = new URLSearchParams(location.search);
const numberParam = (key: string, fallback: number): number => {
  const raw = params.get(key);
  if (raw === null) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
};
const forceWebGL = params.get('backend') === 'webgl2';
const assetsEnabled = params.get('assets') !== 'off';
const failId = (params.get('fail') ?? '') as EcologyAssetId | '';
const hudVisible = params.get('hud') !== '0';
const shadowsEnabled = params.get('shadows') !== '0';
const viewName = params.get('view') ?? 'hero';
const fixedPixelRatio = numberParam('pixelRatio', 1);

const canvas = document.getElementById('view') as HTMLCanvasElement;
const fatal = document.getElementById('fatal');
const hud = {
  root: document.getElementById('hud'),
  backend: document.getElementById('hud-backend'),
  mode: document.getElementById('hud-mode'),
  metrics: document.getElementById('hud-metrics'),
  batches: document.getElementById('hud-batches'),
  notes: document.getElementById('hud-notes'),
};
if (!hudVisible && hud.root !== null) hud.root.style.display = 'none';

const showFatal = (message: string): void => {
  if (fatal !== null) {
    fatal.style.display = 'flex';
    fatal.textContent = 'ECO-01A 原型启动失败\n\n' + message;
  }
};

// ── 场景参数 ──────────────────────────────────────────────────
interface PilotRow {
  readonly key: string;
  readonly kind: FallbackKind;
  readonly area: PlacementArea;
  readonly note: string;
}
const ROWS: readonly PilotRow[] = [
  {
    key: assetKey('daisy', 0), kind: 'flower', note: '白滨菊 L0 · 近景',
    area: { x0: -6, x1: 6, z0: 3.8, z1: 7.8, count: 54, scaleMin: 0.8, scaleMax: 1.35, salt: 71 },
  },
  {
    key: assetKey('daisy', 1), kind: 'flower', note: '白滨菊 L1 · 中景',
    area: { x0: -8.5, x1: 8.5, z0: -1.4, z1: 1.8, count: 54, scaleMin: 0.8, scaleMax: 1.3, salt: 79 },
  },
  {
    key: assetKey('slab', 0), kind: 'rock', note: '层岩 L0 · 右侧',
    area: { x0: 6.4, x1: 11.4, z0: 1.2, z1: 4.6, count: 7, scaleMin: 0.55, scaleMax: 1.0, salt: 83 },
  },
  {
    key: assetKey('slab', 1), kind: 'rock', note: '层岩 L1 · 右中景',
    area: { x0: 7.0, x1: 13.0, z0: -7.5, z1: -3.5, count: 10, scaleMin: 0.55, scaleMax: 1.1, salt: 89 },
  },
  {
    key: assetKey('pine-1', 0), kind: 'tree', note: '海风黑松 L0 · 左近景',
    area: { x0: -11.5, x1: -4.5, z0: -10.5, z1: -6.5, count: 6, scaleMin: 0.72, scaleMax: 1.0, salt: 97 },
  },
  {
    key: assetKey('pine-1', 1), kind: 'tree', note: '海风黑松 L1 · 中景',
    area: { x0: -8.0, x1: 5.0, z0: -19.5, z1: -13.5, count: 14, scaleMin: 0.75, scaleMax: 1.05, salt: 101 },
  },
  {
    key: assetKey('pine-1', 2), kind: 'tree', note: '海风黑松 L2 · 远景',
    area: { x0: -15, x1: 15, z0: -33, z1: -25, count: 20, scaleMin: 0.8, scaleMax: 1.15, salt: 103 },
  },
];
const placementsByKey = new Map<string, Placement[]>(
  ROWS.map((row) => [row.key, makePlacements(row.area)]),
);
const placementsFor = (row: PilotRow): readonly Placement[] => placementsByKey.get(row.key) ?? [];

// 原型地面：解析高度场，仅用于贴地与构图，不是地形生成器。
const groundHeight = (x: number, z: number): number =>
  0.55 * Math.sin(x * 0.09) * Math.cos(z * 0.07) +
  0.28 * Math.sin((x + z) * 0.055) +
  0.03 * Math.max(0, -z);

interface ViewSpec {
  readonly eye: readonly [number, number, number];
  readonly target: readonly [number, number, number];
}
const VIEWS: Readonly<Record<string, ViewSpec>> = {
  hero: { eye: [0, 1.75, 12.5], target: [0, 2.8, -13] },
  near: { eye: [2.4, 1.05, 8.6], target: [0.4, 0.45, 3.4] },
  wide: { eye: [0.5, 12.5, 30], target: [0, 2.0, -10] },
};

// ── 渲染器与场景 ───────────────────────────────────────────────
const scene = new Scene();
scene.background = new Color(0xc2d2d8);
// 地平线：地面边缘在 90 m 处已被雾完全吞没，雾色与天空地平线一致，避免出现硬边。
scene.fog = new Fog(0xc2d2d8, 55, 92);
const camera = new PerspectiveCamera(52, 1, 0.1, 500);

let renderer;
let report: BackendReport;
try {
  const created = await createRenderer(canvas, {
    forceWebGL,
    antialias: true,
    reversedDepthBuffer: false,
    trackTimestamp: true,
  });
  renderer = created.renderer;
  report = created.report;
} catch (error) {
  showFatal(String(error));
  throw error;
}
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = shadowsEnabled;
renderer.setPixelRatio(fixedPixelRatio);

// ── 光照 ──────────────────────────────────────────────────────
const sun = new DirectionalLight(0xfff0d8, 3.1);
sun.position.set(-26, 36, 20);
sun.target.position.set(0, 0, -9);
sun.castShadow = shadowsEnabled;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 140;
sun.shadow.camera.left = -42;
sun.shadow.camera.right = 42;
sun.shadow.camera.top = 42;
sun.shadow.camera.bottom = -42;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.02;
sun.shadow.camera.updateProjectionMatrix();
scene.add(sun, sun.target);

const skyFill = new HemisphereLight(0xc3d9f2, 0x6a6650, 1.15);
scene.add(skyFill);
scene.add(new AmbientLight(0x8fa6bd, 0.28));

// ── 天空穹顶（顶点色渐变，不依赖 calc 或贴图） ──────────────────
const buildSky = (): Mesh => {
  const geometry = new SphereGeometry(320, 32, 16);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const horizon = new Color(0xc2d2d8);
  const zenith = new Color(0x5b83ad);
  const below = new Color(0x9aa79c);
  const tint = new Color();
  for (let i = 0; i < position.count; i++) {
    const t = position.getY(i) / 320;
    if (t >= 0) {
      const k = Math.pow(Math.min(1, t * 1.6), 0.7);
      tint.copy(horizon).lerp(zenith, k);
    } else {
      tint.copy(below).lerp(horizon, Math.min(1, -t * 6));
    }
    colors[i * 3] = tint.r;
    colors[i * 3 + 1] = tint.g;
    colors[i * 3 + 2] = tint.b;
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const material = new MeshBasicNodeMaterial();
  material.name = 'prototype-sky';
  material.vertexColors = true;
  material.side = BackSide;
  material.depthWrite = false;
  material.fog = false;
  const mesh = new Mesh(geometry, material);
  mesh.name = 'prototype-sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
};
scene.add(buildSky());

// ── 原型地面 ──────────────────────────────────────────────────
const buildGround = (): Mesh => {
  const geometry = new PlaneGeometry(180, 180, 180, 180);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const palette = [new Color(0x4f5f38), new Color(0x5d6b41), new Color(0x6d7448), new Color(0x7c7a5f), new Color(0x8b8168)];
  const tint = new Color();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const y = groundHeight(x, z);
    position.setY(i, y);
    const slope = Math.abs(0.55 * 0.09 * Math.cos(x * 0.09) * Math.cos(z * 0.07)) +
      Math.abs(0.28 * 0.055 * Math.cos((x + z) * 0.055));
    const noise = 0.5 + 0.5 * Math.sin(x * 0.37 + Math.cos(z * 0.23) * 2.1) * Math.cos(z * 0.31);
    const index = Math.min(palette.length - 1, Math.max(0, Math.round(noise * 2.2 + Math.min(1.6, slope * 9))));
    tint.copy(palette[index]!);
    const shade = 0.82 + 0.3 * (0.5 + 0.5 * Math.sin(x * 0.17 - z * 0.13));
    colors[i * 3] = tint.r * shade;
    colors[i * 3 + 1] = tint.g * shade;
    colors[i * 3 + 2] = tint.b * shade;
  }
  position.needsUpdate = true;
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const material = new MeshStandardNodeMaterial();
  material.name = 'prototype-ground';
  material.vertexColors = true;
  material.roughness = 0.96;
  material.metalness = 0;
  const mesh = new Mesh(geometry, material);
  mesh.name = 'prototype-ground';
  mesh.receiveShadow = true;
  return mesh;
};
scene.add(buildGround());

// ── 相机 ──────────────────────────────────────────────────────
const applyView = (name: string): void => {
  const spec = VIEWS[name] ?? VIEWS.hero!;
  const [ex, ey, ez] = spec.eye;
  camera.position.set(ex, groundHeight(ex, ez) + ey, ez);
  camera.lookAt(spec.target[0], spec.target[1], spec.target[2]);
  camera.updateMatrixWorld();
};
applyView(viewName);

const resize = (): void => {
  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
};
window.addEventListener('resize', resize);
resize();

// ── 测量基础设施 ──────────────────────────────────────────────
type InfoLike = {
  readonly memory: Record<string, number>;
  readonly render: { drawCalls: number; triangles: number; timestamp: number };
};
const info = renderer.info as unknown as InfoLike;
const memorySnapshot = (): Record<string, number> => ({ ...info.memory });

interface RenderSnapshot {
  drawCalls: number;
  triangles: number;
}
let lastRender: RenderSnapshot = { drawCalls: 0, triangles: 0 };
const frameSamples = new Float64Array(300);
let frameCursor = 0;
let frameCount = 0;
let lastFrameTime = performance.now();
const recordFrame = (now: number): void => {
  const delta = now - lastFrameTime;
  lastFrameTime = now;
  if (delta > 0 && delta < 1000) {
    frameSamples[frameCursor] = delta;
    frameCursor = (frameCursor + 1) % frameSamples.length;
    frameCount = Math.min(frameSamples.length, frameCount + 1);
  }
};
const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const formatBytes = (bytes: number): string =>
  bytes >= 1 << 20 ? (bytes / (1 << 20)).toFixed(2) + ' MiB' : (bytes / 1024).toFixed(1) + ' KiB';

const percentile = (values: readonly number[], q: number): number =>
  values[Math.min(values.length - 1, Math.max(0, Math.floor(values.length * q)))] ?? 0;

const frameSummary = (): {
  frames: number; p50: number; p95: number; p99: number; max: number; mean: number; fps: number;
} => {
  const values: number[] = [];
  for (let i = 0; i < frameCount; i++) values.push(frameSamples[i]!);
  values.sort((a, b) => a - b);
  const mean = values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
  const p50 = percentile(values, 0.5);
  return {
    frames: values.length,
    p50: round3(p50),
    p95: round3(percentile(values, 0.95)),
    p99: round3(percentile(values, 0.99)),
    max: round3(values[values.length - 1] ?? 0),
    mean: round3(mean),
    fps: p50 > 0 ? round3(1000 / p50) : 0,
  };
};

const waitFrames = (frames: number): Promise<void> =>
  new Promise((resolve) => {
    let remaining = frames;
    const tick = (): void => {
      remaining--;
      if (remaining <= 0) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

const renderOnce = (): void => {
  renderer.render(scene, camera);
  lastRender = { drawCalls: info.render.drawCalls, triangles: info.render.triangles };
};

// 资产加载前的基线：先上传地面/天空/阴影资源，再量一次。
renderOnce();
await waitFrames(2);
renderOnce();
const baselineMemory = memorySnapshot();

// ── 资产缓存与批处理层 ─────────────────────────────────────────
const fallbackRoot = new Group();
fallbackRoot.name = 'eco01a-fallback';
scene.add(fallbackRoot);
let fallbackMeshes: InstancedMesh[] = [];
let store: AssetStore<LoadedGlb> | null = null;
let assetLayer: InstancedAssetLayer | null = null;
let assetUrls: Readonly<Record<string, string>> | null = null;
const assetErrors: { key: string; message: string }[] = [];
const storeEvents: AssetStoreEvent[] = [];
interface LoadMetric {
  readonly key: string;
  readonly file: string;
  readonly loadMs: number;
  readonly decodeMs: number;
  readonly sourceBytes: number;
  readonly gpuBytes: number;
  readonly triangles: number;
  readonly batches: number;
}
const loadMetrics: LoadMetric[] = [];

const buildStore = (): void => {
  const loader = new GlbLoader();
  store = new AssetStore<LoadedGlb>({
    load: async (key) => {
      const entry = ECO_ASSET_BY_KEY.get(key);
      if (entry === undefined) throw new Error('asset not in ECO-01A whitelist: ' + key);
      const baseUrl = assetUrls?.[key];
      if (baseUrl === undefined) throw new Error('asset URL table not loaded: ' + key);
      const url = failId !== '' && entry.id === failId
        ? new URL('__eco01a-missing-' + entry.file, location.href).href
        : baseUrl;
      const loaded = await loader.load(key, url);
      loadMetrics.push({
        key,
        file: entry.file,
        loadMs: round3(loaded.loadMs),
        decodeMs: round3(loaded.decodeMs),
        sourceBytes: loaded.sourceBytes,
        gpuBytes: loaded.gpuBytes,
        triangles: loaded.triangles,
        batches: loaded.batches.length,
      });
      return loaded;
    },
    dispose: (_key, resource) => resource.dispose(),
    measure: (resource) => resource.gpuBytes,
    maxIdle: 0,
    onEvent: (event) => {
      storeEvents.push(event);
      if (storeEvents.length > 400) storeEvents.shift();
    },
  });
  assetLayer = new InstancedAssetLayer(store, groundHeight);
  scene.add(assetLayer.root);
};

const mountFallback = (row: PilotRow): InstancedMesh => {
  const mesh = createFallbackBatch(row.kind, placementsFor(row), groundHeight, fallbackRoot);
  fallbackMeshes.push(mesh);
  return mesh;
};

const mountAll = async (): Promise<void> => {
  if (assetLayer === null) return;
  for (const row of ROWS) {
    if (!assetsEnabled) {
      mountFallback(row);
      continue;
    }
    try {
      await assetLayer.mount({ key: row.key, placements: placementsFor(row) });
    } catch (error) {
      assetErrors.push({ key: row.key, message: error instanceof Error ? error.message : String(error) });
      mountFallback(row);
    }
  }
};

if (assetsEnabled) {
  // 只有试验开启才加载 URL 表：关闭时开发/生产都不会产生 GLB 请求。
  const module = await import('../render/ecology/assetUrls.ts');
  assetUrls = module.ECO_ASSET_URLS;
}
buildStore();
await mountAll();
const ready = true;

// ── 统计与采样 ────────────────────────────────────────────────
const networkSummary = (): { glbResponses: number; glbModuleWrappers: number; urls: string[] } => {
  const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  const urls = entries.map((entry) => entry.name).filter((name) => /\.glb($|[?#])/.test(name) || name.includes('__eco01a-missing-'));
  const wrappers = urls.filter((url) => url.includes('import&url'));
  return {
    glbResponses: urls.length - wrappers.length,
    glbModuleWrappers: wrappers.length,
    urls,
  };
};

const stats = (): EcoStats => {
  const layerStats: LayerStats = assetLayer?.stats() ?? {
    batches: 0, instances: 0, triangles: 0, drawCalls: 0, geometries: 0, materials: 0,
    residentBytes: 0, instanceBytes: 0, groundGapMax: 0, keys: [], perBatch: [],
  };
  const storeStats: AssetStoreStats = store?.stats() ?? {
    entries: 0, ready: 0, loading: 0, failed: 0, refs: 0, residentBytes: 0, maxIdle: 0,
    loads: 0, hits: 0, dedupes: 0, misses: 0, evictions: 0, failures: 0, disposals: 0, disposed: false,
  };
  return {
    ready,
    assetsEnabled,
    urlsLoaded: assetUrls !== null,
    failId,
    requestedBackend: report.requested,
    backend: report.actual,
    adapter: report.adapter,
    layer: layerStats,
    store: storeStats,
    rendererMemory: memorySnapshot(),
    baselineMemory,
    render: { last: lastRender, drawCalls: info.render.drawCalls, triangles: info.render.triangles },
    fallback: {
      batches: fallbackMeshes.length,
      instances: fallbackMeshes.reduce((sum, mesh) => sum + mesh.count, 0),
    },
    assetErrors: [...assetErrors],
    network: networkSummary(),
    frame: frameSummary(),
    loadMetrics: [...loadMetrics],
    storeEvents: storeEvents.slice(-40),
  };
};

const sample = async (frames = 120): Promise<EcoSample> => {
  const deltas: number[] = [];
  await new Promise<void>((resolve) => {
    let previous = performance.now();
    const tick = (now: number): void => {
      deltas.push(now - previous);
      previous = now;
      if (deltas.length >= frames) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const warm = deltas.slice(4).sort((a, b) => a - b);
  const mean = warm.length === 0 ? 0 : warm.reduce((sum, value) => sum + value, 0) / warm.length;
  return {
    frames: warm.length,
    p50: round3(percentile(warm, 0.5)),
    p95: round3(percentile(warm, 0.95)),
    p99: round3(percentile(warm, 0.99)),
    max: round3(warm[warm.length - 1] ?? 0),
    mean: round3(mean),
    fps: percentile(warm, 0.5) > 0 ? round3(1000 / percentile(warm, 0.5)) : 0,
    drawCalls: lastRender.drawCalls,
    triangles: lastRender.triangles,
    backend: report.actual,
  };
};

const disposeAssets = async (): Promise<EcoDisposeReport> => {
  const before = {
    memory: memorySnapshot(),
    store: store?.stats() ?? null,
    layer: assetLayer?.stats() ?? null,
    fallbackBatches: fallbackMeshes.length,
  };
  assetLayer?.dispose();
  store?.dispose();
  for (const mesh of fallbackMeshes) {
    fallbackRoot.remove(mesh);
    mesh.dispose();
  }
  fallbackMeshes = [];
  disposeFallbackTemplates();
  assetLayer = null;
  store = null;
  await waitFrames(3);
  renderOnce();
  return {
    before,
    after: {
      memory: memorySnapshot(),
      baseline: baselineMemory,
      batches: 0,
      fallbackBatches: fallbackMeshes.length,
      sceneObjects: scene.children.length,
    },
    freedBytes: before.store?.residentBytes ?? 0,
  };
};

const reloadAssets = async (): Promise<EcoStats> => {
  if (assetLayer !== null) await disposeAssets();
  buildStore();
  await mountAll();
  await waitFrames(3);
  return stats();
};

/**
 * 并发合并探针：卸载一个已挂载资产，再同时 acquire 两次。
 * 期望只有一个真实加载，第二个请求命中 in-flight 合并，且两者拿到同一资源。
 */
const dedupeProbe = async (key = assetKey('daisy', 1)): Promise<EcoDedupeReport> => {
  if (store === null || assetLayer === null) throw new Error('asset layer not available (assets=off)');
  const row = ROWS.find((candidate) => candidate.key === key);
  const wasMounted = assetLayer.keys.includes(key);
  if (wasMounted) assetLayer.unmount(key);
  const before = store.stats();
  const [first, second] = await Promise.all([store.acquire(key), store.acquire(key)]);
  const after = store.stats();
  const sameResource = first.resource === second.resource;
  first.release();
  second.release();
  if (wasMounted && row !== undefined) {
    await assetLayer.mount({ key, placements: placementsFor(row) });
  }
  return {
    key,
    dedupeDelta: after.dedupes - before.dedupes,
    loadsDelta: after.loads - before.loads,
    sameResource,
    refs: after.refs,
    stats: store.stats(),
  };
};

// ── 调试接口（E2E/探针共用） ───────────────────────────────────
window.__ECO__ = {
  ready,
  backend: report,
  catalog: ECO_ASSET_CATALOG.map((entry) => ({ id: entry.id, lod: entry.lod, file: entry.file })),
  rows: ROWS.map((row) => ({ key: row.key, kind: row.kind, note: row.note, placements: placementsFor(row).length })),
  errors: assetErrors.map((error) => error.key + ': ' + error.message),
  stats,
  sample,
  settle: async (frames = 8) => {
    await waitFrames(frames);
    return true;
  },
  disposeAssets,
  reloadAssets,
  dedupeProbe,
  setView: (name: string) => applyView(name),
  groundHeight,
};

// ── HUD 与帧循环 ──────────────────────────────────────────────
function updateHud(): void {
  const current = stats();
  const layerStats = current.layer as LayerStats;
  const storeStats = current.store as AssetStoreStats;
  const frame = current.frame as ReturnType<typeof frameSummary>;
  if (hud.backend !== null) {
    const adapter = report.adapter;
    const label = adapter === null ? ''
      : [adapter.vendor, adapter.architecture, adapter.device].filter((part) => part && part.length > 0).join(' · ');
    hud.backend.textContent = report.actual === 'webgpu'
      ? 'WebGPU' + (label.length > 0 ? ' · ' + label : '')
      : 'WebGL2 回退（能力不等价，仅验证绘制）';
  }
  if (hud.mode !== null) {
    hud.mode.textContent = assetsEnabled
      ? 'GLB 试验：开启 · 只加载白名单 7 个原始 LOD'
      : 'GLB 试验：关闭 · 程序化替身，0 GLB 请求';
  }
  if (hud.metrics !== null) {
    hud.metrics.textContent = [
      'draw calls      ' + String(lastRender.drawCalls).padStart(4) + '   (asset batches ' + layerStats.batches + ')',
      'triangles/frame ' + String(Math.round(lastRender.triangles)).padStart(9),
      'instances       ' + String(layerStats.instances).padStart(4) + '   batches ' + layerStats.batches,
      'frame p50/p95   ' + frame.p50.toFixed(2) + ' / ' + frame.p95.toFixed(2) + ' ms',
      'geometry bytes  ' + formatBytes(layerStats.residentBytes),
      'instance bytes  ' + formatBytes(layerStats.instanceBytes),
      'GLB loaded      ' + storeStats.loads + '   failures ' + storeStats.failures,
    ].join('\n');
  }
  if (hud.batches !== null) {
    const rows = layerStats.perBatch.map((batch) =>
      batch.id.padEnd(7) + 'L' + batch.lod + '  ' + String(batch.instances).padStart(3) + ' inst  ' +
      String(batch.triangles).padStart(7) + ' tri  ' + batch.material,
    );
    hud.batches.textContent = rows.length > 0 ? rows.join('\n') : '（无 GLB 批次：试验关闭或全部回退）';
  }
  if (hud.notes !== null) {
    hud.notes.textContent = assetErrors.length === 0
      ? '原始 GLB 只读；实例共享 geometry / material。'
      : '回退中：' + assetErrors.map((error) => error.key).join(', ');
  }
}

const hudTimer = { frames: 0 };
const loop = (now: number): void => {
  recordFrame(now);
  renderOnce();
  if (hudVisible && hudTimer.frames++ % 15 === 0) updateHud();
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);
