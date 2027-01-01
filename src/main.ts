/**
 * M1 入口与调试接口。
 *
 * URL 参数：
 *   ?renderer=webgl     强制 WebGL2 后端（验证降级路径）
 *   ?reversedDepth=0    关闭 reversed depth buffer
 *   ?manual=1           关闭 rAF，由测试通过 __UE__.step() 驱动
 *   ?pixelRatio=1       渲染像素比
 *   ?grid=32            瓦片每边格数（2 的幂）
 *   ?maxLevel=20        LOD 最大层级
 *   ?split=2.0          细分阈值（像素）
 *   ?timeScale=1        仿真时间倍率（昼夜推进）
 *   ?mode=shaded|lod|normals
 *   ?preset=V04         启动时应用固定镜头
 */

import { ExplorerApp, type AppState, type FrameStats } from './render/app.ts';
import { TerrainMaterials, type DebugMode } from './render/terrainMaterial.ts';
import type { BackendReport } from './render/backend.ts';
import type { FlightIntent } from './controls/flight.ts';
import type { CameraPreset } from './universe/presets.ts';
import { readRegion } from './streaming/terrainLoad.ts';
import { sectorWorld } from './universe/sector.ts';
import { proceduralWorld } from './universe/world.ts';
import { CAMERA_PRESETS } from './universe/presets.ts';
import type { PilotStats } from './render/ecology/pilotRuntime.ts';

export interface DebugApi {
  ready: boolean;
  backend: BackendReport | null;
  errors: string[];
  presets: readonly CameraPreset[];
  state(): AppState;
  setInput(i: Partial<FlightIntent>): void;
  setSpeedScale(v: number): void;
  getSpeedScale(): number;
  step(dt: number, steps?: number, render?: boolean): void;
  setCameraPose(pos: [number, number, number], forward: [number, number, number], up?: [number, number, number]): void;
  applyPreset(id: string): boolean;
  /** ECO-01B：试点生态统计与入口（调试/E2E）。 */
  ecologyPilot(): PilotStats | null;
  ecologyPilotReady(): boolean;
  ecologyPilotState(): string;
  planetEcologyStatus(): ReturnType<ExplorerApp['planetEcologyStatus']>;
  coralReefStatus(): ReturnType<ExplorerApp['coralReefStatus']>;
  landmarkStatus(): ReturnType<ExplorerApp['landmarkStatus']>;
  marineLifeStatus(): ReturnType<ExplorerApp['marineLifeStatus']>;
  aerialLifeStatus(): ReturnType<ExplorerApp['aerialLifeStatus']>;
  alienWorldStatus(): ReturnType<ExplorerApp['alienWorldStatus']>;
  summerMeadowStatus(): ReturnType<ExplorerApp['summerMeadowStatus']>;
  weatherStatus(): ReturnType<ExplorerApp['weatherStatus']>;
  setWeatherMode(mode: Parameters<ExplorerApp['setWeatherMode']>[0]): ReturnType<ExplorerApp['setWeatherMode']>;
  ringsStatus(): ReturnType<ExplorerApp['ringsStatus']>;
  transitionMetrics(): ReturnType<ExplorerApp['transitionMetrics']>;
  scannerStatus(): ReturnType<ExplorerApp['scannerStatus']>;
  bookmarksStatus(): ReturnType<ExplorerApp['bookmarksStatus']>;
  openBookmarks(open: boolean): void;
  saveBookmark(title?: string, note?: string): ReturnType<ExplorerApp['saveBookmark']>;
  settingsStatus(): ReturnType<ExplorerApp['settingsStatus']>;
  postProcessStatus(): ReturnType<ExplorerApp['postProcessStatus']>;
  openSettings(open: boolean): void;
  applySettings(partial: Parameters<ExplorerApp['applySettings']>[0]): ReturnType<ExplorerApp['applySettings']>;
  codexStatus(): ReturnType<ExplorerApp['codexStatus']>;
  scanCodex(): ReturnType<ExplorerApp['scanCodex']>;
  setCodexOpen(open: boolean): void;
  clearCodexProgress(): void;
  photoModeStatus(): ReturnType<ExplorerApp['photoModeStatus']>;
  setPhotoMode(active: boolean, opts?: Parameters<ExplorerApp['setPhotoMode']>[1]): ReturnType<ExplorerApp['photoModeStatus']>;
  capturePhoto(triggerDownload?: boolean): ReturnType<ExplorerApp['capturePhoto']>;
  ecologyPilotEntry(): boolean;
  ecologyPilotSample(): Record<string, number> | null;
  ecologyPilotPose(): { position: [number, number, number]; forward: [number, number, number]; up: [number, number, number] } | null;
  ecologyPilotObstacles(): { base: [number, number, number]; radius: number; height: number }[];
  ecologyPilotWalkPose(position: [number, number, number], forward: [number, number, number], up: [number, number, number]): void;
  ecologyPilotCollisionCheck(): { radius: number; startDistance: number; endDistance: number; blocked: boolean } | null;
  /** ECO-01B-R2.1：密度场生命周期计数（只读数字，不持有纹理）。 */
  pilotDensityStatus(): ReturnType<ExplorerApp['pilotDensityStatus']>;
  /** ECO-01B-R2.1：CPU 侧密度采样（与 GPU 同一张表、同一帧）。 */
  pilotSampleAt(dir: [number, number, number]): ReturnType<ExplorerApp['pilotSampleAt']>;
  /** ECO-01B-R2.1：试点局部坐标 → 地面点 + 采样（E2E 机位与判定）。 */
  pilotDensityProbe(u: number, v: number): ReturnType<ExplorerApp['pilotDensityProbe']>;
  /** M3-A：手动切换活动天体（调试/E2E）。 */
  setActiveBody(id: string): boolean;
  /** M3-A：系统惯性系位置。 */
  systemPosition(): [number, number, number];
  /** M3-A：把视线转向某天体（只改朝向，不改位置）。 */
  aimAtBody(id: string): boolean;
  /** M3-A：到某天体的距离（米）。 */
  distanceToBody(id: string): number;
  scatterCounts(): ReturnType<ExplorerApp['scatterCounts']>;
  setTime(t: number): void;
  setClockRate(rate: number): void;
  setLoopPaused(paused: boolean): void;
  setDebugMode(mode: DebugMode): void;
  waitForTiles(maxMs?: number, quietFrames?: number): Promise<boolean>;
  resetFrameTimes(): void;
  reloadTerrain(regional?: boolean): ReturnType<ExplorerApp['reloadTerrain']>;
  cancelTerrainLoad(): void;
  debugGround(): ReturnType<ExplorerApp['debugGround']>;
  debugTree(): unknown;
  debugRay(x: number,y:number): ReturnType<ExplorerApp['debugRay']>;
  debugRenderSet(): { key: string; level: number; distance: number; minH: number; maxH: number }[];
  debugCoverage(cols?: number,rows?: number): ReturnType<ExplorerApp['debugCoverage']>;
  debugShadowState(): {
    rendererEnabled: boolean; lightCastShadow: boolean; meshCastShadow: boolean; meshReceiveShadow: boolean;
    lightPosition: [number, number, number]; targetPosition: [number, number, number];
    cameraNear: number; cameraFar: number; cameraSize: number; renderTiles: number;
  };
  readback(): { mean: number; darkFraction: number; samples: number };
  readPixels(points: readonly (readonly [number, number])[]): (readonly [number, number, number])[];
  analyze(sampleWidth?: number): FrameStats;
}

declare global {
  interface Window {
    __UE__?: DebugApi;
  }
}

const params = new URLSearchParams(location.search);
const num = (key: string, fallback: number): number => {
  const v = params.get(key);
  if (v === null) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * 解析对照实验开关：?off=atmosphere,stars,sky,sun,terrain
 * 用于把渲染子系统逐个关掉，定位具体成因（见 .agent/tasks/M2.0.md）。
 */
const parseFeatures = (raw: string | null): {
  atmosphere: boolean; stars: boolean; sky: boolean; sun: boolean; terrain: boolean;
  shadows: boolean; clouds: boolean; water: boolean; proxies: boolean;
} => {
  const off = new Set(
    (raw ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  );
  return {
    atmosphere: !off.has('atmosphere'),
    stars: !off.has('stars'),
    sky: !off.has('sky'),
    sun: !off.has('sun'),
    terrain: !off.has('terrain'),
    shadows: !off.has('shadows'),
    clouds: !off.has('clouds'),
    water: !off.has('water'),
    proxies: !off.has('proxies'),
  };
};

const canvas = document.getElementById('view') as HTMLCanvasElement;
const hud = {
  stats: document.getElementById('hud'),
  help: document.getElementById('help'),
  target: document.getElementById('target'),
  banner: document.getElementById('banner'),
};
const fatal = document.getElementById('fatal');

const showFatal = (msg: string): void => {
  if (fatal === null) return;
  fatal.style.display = 'flex';
  fatal.textContent = `启动失败\n\n${msg}`;
};

const stub = (err: unknown): DebugApi => ({
  ready: false,
  backend: null,
  errors: [String(err)],
  presets: CAMERA_PRESETS,
  state: () => {
    throw err;
  },
  setInput: () => undefined,
  setSpeedScale: () => undefined,
  getSpeedScale: () => 1,
  step: () => undefined,
  setCameraPose: () => undefined,
  applyPreset: () => false,
  ecologyPilot: () => null,
  ecologyPilotReady: () => false,
  ecologyPilotState: () => 'suspended',
  planetEcologyStatus: () => ({ visible: false, biome: null, placements: 0, loadedLayers: 0, pending: [], errors: [], rootChildren: 0, store: { entries: 0, ready: 0, loading: 0, failed: 0, refs: 0, residentBytes: 0, maxIdle: 0, loads: 0, hits: 0, dedupes: 0, misses: 0, evictions: 0, failures: 0, disposals: 0, disposed: false }, instances: 0 }),
  coralReefStatus: () => null as unknown as ReturnType<ExplorerApp['coralReefStatus']>,
  landmarkStatus: () => null as unknown as ReturnType<ExplorerApp['landmarkStatus']>,
  marineLifeStatus: () => null as unknown as ReturnType<ExplorerApp['marineLifeStatus']>,
  aerialLifeStatus: () => null as unknown as ReturnType<ExplorerApp['aerialLifeStatus']>,
  alienWorldStatus: () => null as unknown as ReturnType<ExplorerApp['alienWorldStatus']>,
  summerMeadowStatus: () => null as unknown as ReturnType<ExplorerApp['summerMeadowStatus']>,
  weatherStatus: () => ({ visible: false, kind: 'clear' as const, override: 'auto' as const, fireflyActive: false, particles: 0 }),
  setWeatherMode: () => ({ visible: false, kind: 'clear' as const, override: 'auto' as const, fireflyActive: false, particles: 0 }),
  ringsStatus: () => null as unknown as ReturnType<ExplorerApp['ringsStatus']>,
  transitionMetrics: () => ({ events: [], longFrames: [] }),
  scannerStatus: () => null as unknown as ReturnType<ExplorerApp['scannerStatus']>,
  bookmarksStatus: () => ({ open: false, count: 0, items: [] }),
  openBookmarks: () => undefined,
  saveBookmark: () => null as unknown as ReturnType<ExplorerApp['saveBookmark']>,
  settingsStatus: () => null as unknown as ReturnType<ExplorerApp['settingsStatus']>,
  postProcessStatus: () => ({ enabled: false, active: false, backend: 'webgl2' as const,
    reason: 'boot failed', config: { threshold: 1.22, strength: 0.18, radius: 0.62, exposure: 1.18,
      vibrance: 0.05, shadowLift: [0.005, 0.010, 0.020] as readonly [number, number, number] },
    disposed: true, renderCount: 0 }),
  openSettings: () => undefined,
  applySettings: () => null as unknown as ReturnType<ExplorerApp['applySettings']>,
  codexStatus: () => null as unknown as ReturnType<ExplorerApp['codexStatus']>,
  scanCodex: () => ({ newlyUnlocked: [], observedCount: 0, unlockedCount: 0, totalCount: 189, markerCount: 0 }),
  setCodexOpen: () => undefined,
  clearCodexProgress: () => undefined,
  photoModeStatus: () => ({ active: false, controlsHidden: false, gridVisible: false, frozen: false, fovDeg: 60, sunElevationDeg: 0, timeOffsetSec: 0, captureCount: 0 }),
  setPhotoMode: () => ({ active: false, controlsHidden: false, gridVisible: false, frozen: false, fovDeg: 60, sunElevationDeg: 0, timeOffsetSec: 0, captureCount: 0 }),
  capturePhoto: () => ({ width: 0, height: 0, filename: '', dataUrlLength: 0 }),
  ecologyPilotEntry: () => false,
  ecologyPilotSample: () => null,
  ecologyPilotPose: () => null,
  ecologyPilotObstacles: () => [],
  ecologyPilotWalkPose: () => undefined,
  ecologyPilotCollisionCheck: () => null,
  pilotDensityStatus: () => ({ live: 0, created: 0, disposed: 0, textureDisposals: 0, attached: false, textureBytes: 0 }),
  pilotSampleAt: () => null,
  pilotDensityProbe: () => null,
  setActiveBody: () => false,
  systemPosition: () => [0, 0, 0] as [number, number, number],
  aimAtBody: () => false,
  distanceToBody: () => -1,
  scatterCounts: () => ({
    midTrees:0, midRocks:0, groves:0, patches:0, pending:0,
    grass: 0, rock: 0, tree: 0, visible: false, cells: 0, near: 0, typed: 0, aboveWater: 0,
    firstDist: -1, firstDy: 0, camHeight: 0,
  }),
  setTime: () => undefined,
  setClockRate: () => undefined,
  setLoopPaused: () => undefined,
  setDebugMode: () => undefined,
  waitForTiles: async () => false,
  resetFrameTimes: () => undefined,
  reloadTerrain: async () => 'failed',
  cancelTerrainLoad: () => undefined,
  debugGround: () => ({key:null,level:-1,visible:false,distance:-1,skirt:false,point:null}),
  debugTree: () => null,
  debugRay: () => ({ key: null, level: -1, visible: false, distance: -1, skirt:false, point: null }),
  debugRenderSet: () => [],
  debugCoverage: () => ({ total: 0, hits:0, skirtHits:0, sky:0, uncertain:0, uncovered: 0, uncoveredFraction: 1, samples: [] }),
  debugShadowState: () => ({
    rendererEnabled: false, lightCastShadow: false, meshCastShadow: false, meshReceiveShadow: false,
    lightPosition: [0, 0, 0] as [number, number, number], targetPosition: [0, 0, 0] as [number, number, number],
    cameraNear: 0, cameraFar: 0, cameraSize: 0, renderTiles: 0,
  }),
  readback: () => ({ mean: -1, darkFraction: 1, samples: 0 }),
  readPixels: () => [],
  analyze: () => ({
    width: 0, height: 0, meanRGB: [0, 0, 0] as [number, number, number],
    lumP01: 0, lumP50: 0, lumP99: 0,
    blownFraction: 1, crushedFraction: 1, saturatedFraction: 1, redDominantFraction: 1,
    regions: [], grid: [],
  }),
});

// BUG-013 裁定用：最小场景阴影能力探针（仅 ?shadowprobe=1 时加载）。
if (params.get('shadowprobe') === '1') {
  void import('./dev/shadowProbe.ts').then((m) => {
    (window as unknown as Record<string, unknown>).__SHADOW_PROBE__ = m.runShadowProbe;
  });
}

const boot = async (): Promise<void> => {
  // P0 对照：?detail=none|coarse|fine|ripple|full（默认 full）。
  // 必须在创建材质**之前**设置：细节开关在构建节点图时被读取。
  const detail = params.get('detail');
  if (
    detail === 'none' || detail === 'coarse' || detail === 'fine' ||
    detail === 'ripple' || detail === 'full'
  ) {
    TerrainMaterials.detailMode = detail;
  }
  const sysParam=params.get('system');
  const isManual=params.get('manual')==='1';
  const legacyProcedural=sysParam==='procedural' || (sysParam===null && isManual && params.get('earth')!=='1');
  const legacySolar=sysParam==='solar' || (sysParam===null && params.get('earth')==='1');
  const legacySector=sysParam==='sector';
  // 默认正常游玩入口彻底统一为单一全宇宙模式（宜居动画母星系 [0,0,0] + 邻近 4 光年真实太阳系 [1,0,0] + 全银河与星系团）。
  const unified=!legacyProcedural && !legacySolar && !legacySector;
  const needSector=unified || legacySector;
  const needSolar=unified || legacySolar;
  const region=async (id:string)=>{
    try {
      return await readRegion(new URL(import.meta.env.BASE_URL+'dem/'+id+'.json',document.baseURI),AbortSignal.timeout(15000));
    } catch (error) {
      console.warn('Terrain unavailable: '+id,error);
      return [];
    }
  };
  const cell=(params.get('cell') ?? '0,0,0').split(',').map(Number);
  if (needSector && (cell.length!==3 || !cell.every(n=>Number.isInteger(n)&&Math.abs(n)<=1000000) ||
      !Number.isSafeInteger(num('seed',42)))) throw Error('星区坐标使用三个整数，例如 cell=0,1,-2，种子使用整数。');
  const seed=num('seed',42);
  const atlasPromise=needSector ? new Promise<Int32Array>((resolve,reject)=>{
    const worker=new Worker(new URL('./universe/galaxy.worker.ts',import.meta.url),{type:'module'});
    worker.onmessage=({data})=>{worker.terminate();resolve(data);};
    worker.onerror=e=>{worker.terminate();reject(Error('银河索引生成失败 '+e.message));};
    worker.postMessage(seed);
  }) : Promise.resolve(undefined);
  const SOLAR_PRESET_IDS = new Set([
    'Valley', 'Trail', 'Earth', 'Moon', 'Mars', 'Jupiter', 'Saturn', 'Sun', 'Tycho', 'Olympus',
    'SaturnRingEntry', 'SaturnRings', 'EarthOrbit', 'EarthCoast', 'MoonCopernicus', 'MoonEarthrise', 'MarsValles', 'JupiterBands',
  ]);
  const presetParam = params.get('preset');
  const startBodyParam = params.get('body');
  const blockOnSolarDem = legacySolar || (presetParam !== null && SOLAR_PRESET_IDS.has(presetParam)) || (startBodyParam !== null && startBodyParam.startsWith('sol:'));
  const solarPromise=needSolar ? (
    blockOnSolarDem
      ? Promise.all([
          import('./universe/solar.ts'),
          region('yosemite'),region('moon'),region('mars'),
        ]).then(([module,earth,moon,mars])=>module.solarWorld(earth,moon,mars))
      : import('./universe/solar.ts').then((module)=>module.solarWorld([],[],[]))
  ) : Promise.resolve(undefined);
  const [atlas,solarLoaded]=await Promise.all([atlasPromise,solarPromise]);
  const oblateFlag=params.get('shape')==='oblate';
  const syntheticFlag=!legacySolar && params.get('syntheticDem')==='1';
  const world=unified
    ? sectorWorld(seed,cell as [number,number,number],atlas,params.get('star')??undefined,{
        homeWorld:proceduralWorld(oblateFlag,syntheticFlag),
        solarWorld:solarLoaded,
      })
    : legacySector
      ? sectorWorld(seed,cell as [number,number,number],atlas,params.get('star')??undefined)
      : legacySolar ? solarLoaded : undefined;
  if(unified || (legacySector && params.get('cluster')==='1')) world?.neighborhood?.cluster.enable();
  const ecologyEnabled=unified ? params.get('ecology')!=='off' : params.get('ecology')==='pilot';
  const app = await ExplorerApp.create(
    canvas,
    {
      world,
      syntheticDem: syntheticFlag,
      oblate: oblateFlag,
      forceWebGL: params.get('renderer') === 'webgl',
      reversedDepthBuffer: params.get('reversedDepth') !== '0',
      manual: isManual,
      pixelRatio: num('pixelRatio', 1),
      gridSize: num('grid', 32),
      maxLevel: num('maxLevel', 20),
      splitThresholdPx: num('split', 2.0),
      timeScale: num('timeScale', 1),
      debugMode: (params.get('mode') as DebugMode) ?? 'shaded',
      // M2.0 对照实验：关闭 skirt 以确认近景「黑色楔形」是否为裙边几何。
      skirt: params.get('skirt') !== '0',
      postProcessing: params.get('post') !== '0',
      features: parseFeatures(params.get('off')),
      // 统一全宇宙模式下默认开启 ECO-01 宜居母星生态；自动化测试保持按参数精确控制。
      ecologyPilot: ecologyEnabled,
      ecologyDensity: params.get('ecologyDensity') === 'low' ? 0.55
        : params.get('ecologyDensity') === 'high' ? 1.5 : 1,
      // M3-A：起始天体（便于直接观察第二颗行星或气态巨行星）
      ...(params.get('body') !== null ? { startBodyId: params.get('body')! } : {}),
    },
    hud,
  );

  document.body.toggleAttribute('data-immersive', params.get('immersive') === '1');
  const presetId = params.get('preset');
  if (presetId !== null && !app.applyPresetById(presetId)) app.errors.push('未知镜头 '+presetId);
  // 未显式指定镜头时，等首屏瓦片就绪再进入花坡，避免用地形 LOD 未收敛的高度落地。
  if (params.get('ecology') === 'pilot' && presetId === null) {
    void app.waitForTiles(60000, 4).then((ok) => {
      if (ok) app.ecologyPilotEntry();
    });
  }
  const epoch=app.system.ephemeris?.epochMs;
  const utc=params.get('utc');
  if (utc!==null) {
    if (epoch!==undefined) {
      try {
        if (!utc.endsWith('Z')) throw RangeError();
        app.setTime((Date.parse(utc)-epoch)/1000);
      } catch {
        app.dispose();
        throw RangeError('请用 2000–2050 年 UTC，例如 2026-06-21T17:00:00Z');
      }
    } else {
      app.errors.push('UTC 日期参数仅适用于太阳系天体（当前为程序化星区）');
    }
  }
  const destinations=document.querySelector<HTMLSelectElement>('#destinations');
  if (destinations) {
    if (unified) {
      const homeGroup=document.createElement('optgroup');
      homeGroup.label='宜居母星系（出生点）';
      const alienGroup=document.createElement('optgroup');
      alienGroup.label='异星奇观（精选着陆点）';
      const solarGroup=document.createElement('optgroup');
      solarGroup.label='太阳系（邻近 4 光年 · 无缝直达）';
      for (const p of app.world.presets) {
        const number=p.bodyId.match(/^ue:body:procedural-planet-(\d+)$/)?.[1];
        const opt=new Option(number ? number+' · '+p.title : p.title,p.id);
        if (p.bodyId.startsWith('sol:')) solarGroup.append(opt);
        else if (p.bodyId.startsWith('ue:sector:')) alienGroup.append(opt);
        else homeGroup.append(opt);
      }
      if (homeGroup.children.length) destinations.append(homeGroup);
      if (alienGroup.children.length) destinations.append(alienGroup);
      if (solarGroup.children.length) destinations.append(solarGroup);
    } else {
      for (const p of app.world.presets) {
        const number=p.bodyId.match(/^ue:body:procedural-planet-(\d+)$/)?.[1];
        destinations.add(new Option(number ? number+' · '+p.title : p.title,p.id));
      }
    }
    destinations.onchange=()=>{
      if (destinations.value) app.applyPresetById(destinations.value);
      destinations.selectedIndex=0;
      destinations.blur();
    };
  }

  if (hud.banner !== null && app.backend.errors.length > 0) {
    hud.banner.style.display = 'block';
    hud.banner.textContent = app.backend.errors.join('\n');
  }

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    app.setSpeedScale(app.getSpeedScale() * (e.deltaY < 0 ? 1.25 : 0.8));
  }, { passive: false });

  window.__UE__ = {
    ready: true,
    backend: app.backend,
    errors: app.errors,
    presets: app.world.presets,
    state: () => app.state(),
    setInput: (i) => app.setInput(i),
    setSpeedScale: (v) => app.setSpeedScale(v),
    getSpeedScale: () => app.getSpeedScale(),
    step: (dt, steps, render) => app.step(dt, steps ?? 1, render ?? true),
    setCameraPose: (pos, forward, up) => app.setCameraPose(pos, forward, up),
    applyPreset: (id) => app.applyPresetById(id),
    ecologyPilot: () => app.ecologyPilotStats(),
    ecologyPilotReady: () => app.ecologyPilotReady(),
    ecologyPilotState: () => app.ecologyPilotState(),
    planetEcologyStatus: () => app.planetEcologyStatus(),
    coralReefStatus: () => app.coralReefStatus(),
    landmarkStatus: () => app.landmarkStatus(),
    marineLifeStatus: () => app.marineLifeStatus(),
    aerialLifeStatus: () => app.aerialLifeStatus(),
    alienWorldStatus: () => app.alienWorldStatus(),
    summerMeadowStatus: () => app.summerMeadowStatus(),
    weatherStatus: () => app.weatherStatus(),
    setWeatherMode: (mode) => app.setWeatherMode(mode),
    ringsStatus: () => app.ringsStatus(),
    transitionMetrics: () => app.transitionMetrics(),
    scannerStatus: () => app.scannerStatus(),
    bookmarksStatus: () => app.bookmarksStatus(),
    openBookmarks: (open) => app.openBookmarks(open),
    saveBookmark: (title, note) => app.saveBookmark(title, note),
    settingsStatus: () => app.settingsStatus(),
    postProcessStatus: () => app.postProcessStatus(),
    openSettings: (open) => app.openSettings(open),
    applySettings: (partial) => app.applySettings(partial),
    codexStatus: () => app.codexStatus(),
    scanCodex: () => app.scanCodex(),
    setCodexOpen: (open) => app.setCodexOpen(open),
    clearCodexProgress: () => app.clearCodexProgress(),
    photoModeStatus: () => app.photoModeStatus(),
    setPhotoMode: (active, opts) => app.setPhotoMode(active, opts),
    capturePhoto: (triggerDownload) => app.capturePhoto(triggerDownload),
    ecologyPilotEntry: () => app.ecologyPilotEntry(),
    ecologyPilotSample: () => app.ecologyPilotSample(),
    ecologyPilotPose: () => app.ecologyPilotPose(),
    ecologyPilotObstacles: () => app.ecologyPilotObstacles(),
    ecologyPilotWalkPose: (position, forward, up) => app.ecologyPilotWalkPose(position, forward, up),
    ecologyPilotCollisionCheck: () => app.ecologyPilotCollisionCheck(),
    pilotDensityStatus: () => app.pilotDensityStatus(),
    pilotSampleAt: (dir) => app.pilotSampleAt(dir),
    pilotDensityProbe: (u, v) => app.pilotDensityProbe(u, v),
    setActiveBody: (id) => app.setActiveBody(id),
    systemPosition: () => app.systemPositionAt(app.state().simTime),
    aimAtBody: (id) => app.aimAtBody(id),
    distanceToBody: (id) => app.distanceToBody(id),
    scatterCounts: () => app.scatterCounts(),
    setTime: (t) => app.setTime(t),
    setClockRate: (rate) => app.setClockRate(rate),
    setLoopPaused: (paused) => app.setLoopPaused(paused),
    setDebugMode: (mode) => app.setDebugMode(mode),
    waitForTiles: (maxMs, quiet) => app.waitForTiles(maxMs, quiet),
    resetFrameTimes: () => app.resetFrameTimes(),
    reloadTerrain: regional => app.reloadTerrain(regional),
    cancelTerrainLoad: () => app.cancelTerrainLoad(),
    debugGround: () => app.debugGround(),
    debugTree: () => app.debugTree(),
    debugRay: (x, y) => app.debugRay(x, y),
    debugRenderSet: () => app.debugRenderSet(),
    debugCoverage: (cols, rows) => app.debugCoverage(cols, rows),
    debugShadowState: () => app.debugShadowState(),
    readback: () => app.readback(),
    readPixels: (pts) => app.readPixels(pts),
    analyze: (sampleWidth) => app.analyzeFrame(sampleWidth),
  };

  window.addEventListener('pagehide', e => { if (!e.persisted) app.dispose(); }, {once:true});
  if (import.meta.hot) import.meta.hot.dispose(()=>app.dispose());
  app.start();
  if (syntheticFlag) void app.reloadTerrain();
};

boot().catch((err: unknown) => {
  console.error('[boot] failed', err);
  showFatal(err instanceof Error ? `${err.name}: ${err.message}\n\n${err.stack ?? ''}` : String(err));
  window.__UE__ = stub(err);
});
