import { updateSkyFill } from './daylight.ts';
import { PostProcessPipeline, shouldEnablePost } from './postProcess.ts';
import { disposeStylizedLighting, initStylizedLighting } from './stylizedLighting.ts';
import { TerrainProbe } from '../dev/terrainProbe.ts';
import { type TerrainDescriptor } from '../planet/source.ts';
import { equatorialRadius, surfaceCoordinates, surfacePoint, type BodyShape } from '../planet/shape.ts';
import { TerrainLoad, readRegion, type LoadResult } from '../streaming/terrainLoad.ts';
import { atArrival, guide, type Guidance } from '../controls/cruise.ts';
import { proceduralWorld, type World } from '../universe/world.ts';
/**
 * 应用主循环（M3-A：多天体恒星系统）。
 *
 * 渲染空间约定（浮动原点，继承 M0/M1）：
 *  - 相机恒在渲染空间原点；渲染轴 = **活动天体**的固定系轴；
 *  - 瓦片/天空以「物体中心 − 相机位置」的双精度差值为 mesh.position；
 *  - 逻辑位置、速度、时间始终保存在「活动天体固定系」中，浮动原点不改变逻辑状态。
 *
 * 多天体的关键设计（M3-A.5）：
 *  - 每个可登陆天体拥有独立的 TerrainSource / TileManager / 材质 / 大气 / 天空壳
 *    （见 render/bodyRuntime.ts）。瓦片缓存键是 `face/level/ix/iy`，不含天体标识，
 *    因此**必须**按天体隔离，否则缓存会互相污染。
 *  - 玩家状态 = (活动天体 ID, 该天体固定系中的位姿)。每帧把位姿换算到系统惯性系，
 *    用影响球（SOI）判定是否换天体；换天体时把位姿换算到新天体的固定系，
 *    相机位置连续——因此跨天体导航没有传送、没有黑屏。
 *  - 非活动天体用代理球渲染（远景可见）。进入另一颗行星的 SOI 后它自动成为活动天体，
 *    代理球隐藏、地形流式接管。
 *  - 只有活动天体的 TileManager 每帧更新。固定目录保留各自缓存，
 *    动态星区仅保留最近登陆天体的一套地形池。
 *
 * 固定镜头（applyPreset）会瞬移，仅用于截图对照；玩家连续旅行不调用它。
 */

import {
  ACESFilmicToneMapping,
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Scene,
  Vector3,
  type Material,
  type WebGPURenderer,
} from 'three/webgpu';
import { createPlanetProxy, disposePlanetProxy, setRingShadow, updatePlanetProxy } from './parentAtmosphere.ts';
import { computePlanetshine, ZERO_PLANETSHINE } from './planetshine.ts';
import {
  NIGHT_PALETTE,
  computeNightExposureScale,
  computeNightMoonLightGain,
  computeSurfaceGalacticGlow,
  resolveNightMoonLight,
} from './nightSky.ts';
import { type BackendReport, createRenderer } from './backend.ts';
import type { DebugMode } from './terrainMaterial.ts';
import {
  createAtmosphereNodes,
  createSkyMesh,
  updateAtmosphere,
  type AtmosphereNodes,
} from './atmosphere.ts';
import { BodyRuntime } from './bodyRuntime.ts';
import { createStarField, type StarField } from './stars.ts';
import { apparentDisc, createPointLightImage, localLightWeight, reflectedPhase, skyContrast } from './apparent.ts';
import { createSectorSky } from './sectorSky.ts';
import { LY, starAt, stellarPoint, starName } from '../universe/sector.ts';
import { clusterBoundary, clusterDelta, clusterHostAt, limitClusterVelocity, type ClusterBoundary, type ClusterPoint } from '../universe/cluster.ts';
import {
  evaluateSceneObservation,
  resolveRevisitFlightMode,
} from '../universe/observationFacts.ts';
import { isClusterStar } from '../universe/clusterStars.ts';
import { galaxyAt } from '../universe/group.ts';
import { galacticPosition } from '../universe/galaxy.ts';
import { createSunShadow, type SunShadow } from './shadows.ts';
import { createScatterLayer, type ScatterLayer } from './scatter.ts';
import { woodland } from './woodland.ts';
import { PilotEcology, type PilotStats } from './ecology/pilotRuntime.ts';
import { BIOME_LABELS, PlanetEcologyLayer, type PlanetBiomeId } from './ecology/planetEcology.ts';
import { CoralReefLayer } from './ecology/coralReefLayer.ts';
import { LandmarkLayer } from './ecology/landmarkLayer.ts';
import { MarineLifeLayer } from './marineLife.ts';
import { AerialLifeLayer } from './aerialLife.ts';
import { AlienWorldLayer, type AlienSurfaceStyle } from './ecology/wilds/alienWorldLayer.ts';
import { SummerMeadowLayer } from './ecology/wilds/summerMeadowLayer.ts';
import { WeatherParticleLayer, type WeatherOverride } from './weather.ts';
import { UnderwaterOptics } from './underwaterOptics.ts';
import {
  PlanetaryRingSystem,
  evaluateRingProximity,
  resolveRingSpecForBody,
  type PlanetaryRingDiagnostics,
} from './planetaryRings.ts';
import { CosmicSoundscape } from '../audio/soundscape.ts';
import {
  FULL_CODEX_BY_ID,
  FULL_CODEX_CATEGORY_LABELS,
  FullCodexStore,
  type FullCodexSnapshot,
} from '../codex/atlasCodexCatalog.ts';
import { type CodexDiscoveryRecord, type CodexObservation, type CodexObservationContext } from '../codex/codexManager.ts';
import { CodexModal } from '../ui/codexModal.ts';
import { PhotoModeController, type PhotoModeState } from '../ui/photoMode.ts';
import {
  ScannerOverlay,
  projectWorldToScreen,
  type ScannerMarkerInput,
} from '../ui/scannerOverlay.ts';
import {
  BookmarkModal,
  BookmarkStore,
  captureCanvasCloseupThumbnail,
  captureCanvasThumbnail,
  type ExplorerBookmark,
} from '../ui/bookmarks.ts';
import { computeEclipse, type EclipseOccluder } from './eclipse.ts';
import { resolveCodexHabitat, supportsBioLunarFlora } from '../codex/habitatResolver.ts';
import {
  SettingsModal,
  SettingsStore,
  ecologyDensityScale,
  type PlayerSettings,
  type QualityTier,
} from '../ui/settingsModal.ts';
import { PILOT_MANIFEST } from './ecology/pilot.ts';
import { pilotDensityStats } from './ecology/pilotDensity.ts';
import { pilotDirection } from './ecology/pilotFrame.ts';
import { TileGpuResource } from './tileMesh.ts';
import type { HudElements } from '../ui/hud.ts';
import { Hud } from '../ui/hud.ts';
import { buildFrustum } from '../core/frustum.ts';
import { quatConjugate, quatMultiply, quatRotate, type Quat } from '../core/quat.ts';
import { type Vec3, add, addScaled, length, normalize, sub, cross, dot, negate, scale } from '../core/vec3.ts';
import { walkAround } from '../controls/obstacles.ts';
import {
  DEFAULT_FLIGHT_CONFIG,
  EMPTY_INTENT,
  FlightModel,
  type FlightGround,
  type FlightIntent,
  type FlightSnapshot,
  type FlightMode,
} from '../controls/flight.ts';
import { InputManager } from '../controls/input.ts';
import { GroundSampler, type GroundHeight } from '../planet/collision.ts';
import type { TileManager } from '../streaming/tileManager.ts';
import type { TileManagerStats } from '../streaming/tileManager.ts';
import {
  M1_PLANET,
  deriveSeed,
  type BodyDefinition,
} from '../universe/bodies.ts';
import { createLunarSky } from './lunarSky.ts';
import { ParentGlobe, ProxyGlobeCache } from './parentGlobe.ts';
import { StellarDisc } from './stellarDisc.ts';
import { GalaxyMap } from '../ui/galaxyMap.ts';
import { SystemDirectory } from '../ui/directory.ts';
import { bodyLabel } from '../universe/companions.ts';
import { reframeMotion, type SystemModel } from '../universe/system.ts';
import {
  CAMERA_PRESETS,
  alignLegacyMoonView,
  resolvePresetOnBody,
  type CameraPreset,
} from '../universe/presets.ts';

/** 画面分区统计。 */
export interface FrameRegion {
  readonly band: number;
  readonly meanRGB: readonly [number, number, number];
  readonly blownFraction: number;
  readonly crushedFraction: number;
}

/** 画面统计（M2.0 视觉验收的可测量判据）。 */
export interface FrameStats {
  readonly width: number;
  readonly height: number;
  readonly meanRGB: readonly [number, number, number];
  readonly lumP01: number;
  readonly lumP50: number;
  readonly lumP99: number;
  readonly blownFraction: number;
  readonly crushedFraction: number;
  readonly saturatedFraction: number;
  readonly redDominantFraction: number;
  readonly regions: readonly FrameRegion[];
  readonly grid: readonly number[];
}

/** 一次「尝试登陆」的判定结果（M3-A.6）。 */
export type LandingRefusal = 'gasgiant' | 'star' | null;

export interface AppState {
  readonly frame: number;
  readonly simTime: number;
  readonly utc: string | null;
  readonly clockRate: number;
  readonly mouseMode: InputManager['mouseMode'];
  readonly inspection: {
    readonly kind?: 'body' | 'subject';
    readonly name: string;
    readonly targetId: string;
    readonly distance: number;
    readonly x: number;
    readonly y: number;
    readonly remote: boolean;
    readonly trait?: string;
    readonly unlocked?: boolean;
    readonly hasCloseup?: boolean;
  } | null;
  readonly cruise: Guidance['phase'] | null;
  readonly target: {id:string;name:string;distance:number};
  readonly sector: {
    galaxy:string|null; goalGalaxy:string|null; atlasCount:number; routeLength:number;
    cluster?:{observer:ClusterPoint; ready:boolean; proxies:number; details:number; partitions:number; bytes:number; error:string|null;
      renderedProxies:number;renderedDetails:number;fadingDetails:number;promotions:number;demotions:number;
      detailWeights:readonly {id:string;weight:number}[]};
    anchor:string; home:string; kelvin:number; drive:boolean; stars:number; runtimes:number; proxies:number; localCount:number; parentGlobe:boolean; zoom:number;
    boundary:ClusterBoundary|null;
    targets:readonly {id:string;type:string;landable:boolean}[];
    focus:{id:string;name:string;kelvin:number;distance:number;x:number;y:number}|null;
  } | null;
  /** Bodies under the reticle, independent of the navigation destination. */
  readonly sight: ReadonlyArray<{ id:string; name:string; distance:number; marker:boolean }>;
  /** 活动天体 ID（M3-A 新增）。 */
  readonly activeBodyId: string;
  readonly bodyName: string;
  /** 当前近地生态区名称（仅在可登陆星球近地且识别到生态区时提供）。 */
  readonly biomeLabel?: string | null;
  /** 该天体是否允许登陆。 */
  readonly landable: boolean;
  /** 被拒绝登陆的原因；null 表示未被拒绝。 */
  readonly landingRefusal: LandingRefusal;
  readonly sunElevationDeg: number;
  readonly backend: BackendReport;
  readonly cameraPos: Vec3;
  readonly cameraUp: Vec3;
  readonly locationNormal: Vec3;
  readonly surface: {
    readonly shape: BodyShape;
    readonly identity: string;
    readonly source: string;
    readonly provenance: string;
    readonly missingRegion: boolean;
    readonly observedWeight: number;
    readonly rasterWeight: number;
    readonly loading: boolean;
    readonly loadError: string | null;
    readonly generation: number;
    readonly stagingBytes: number;
  } | null;
  readonly forward: Vec3;
  readonly altitude: number;
  readonly speed: number;
  readonly mode: FlightMode;
  readonly water: FlightSnapshot['water'];
  readonly marine: { fish: number; grass: number; rocks: number } | null;
  readonly grounded: boolean;
  readonly altitudeAboveGround: number;
  readonly groundHeight: number;
  readonly groundKey: string | null;
  readonly groundLevel: number;
  readonly near: number;
  readonly far: number;
  readonly renderSize: [number, number];
  readonly pixelRatio: number;
  readonly tiles: TileManagerStats;
  readonly gpuBytes: number;
  /** 渲染器侧资源计数（R2.1：证明密度纹理随试点释放）。 */
  readonly memory: {
    readonly textures: number;
    readonly texturesSize: number;
    readonly geometries: number;
    readonly programs: number;
    readonly total: number;
  };
  readonly drawCalls: number;
  readonly triangles: number;
  readonly frameTimeMs: { p50: number; p95: number; p99: number; max: number; samples: number };
  readonly gpuFrameMs: number;
  readonly scatterMs: number;
  readonly debugMode: DebugMode;
  readonly errors: readonly string[];
  /** 系统惯性系中的位置（跨天体诊断用）。 */
  readonly systemPosition: Vec3;
  readonly systemOrigin: Vec3;
  /** 到最近非活动天体的距离（米）。 */
  readonly nearestOtherBody: { id: string; distance: number } | null;
}

/**
 * 渲染子系统的独立开关（M2.0 对照实验用）。
 * 这些开关只影响渲染，不影响物理与流式调度。
 */
export interface FeatureFlags {
  readonly atmosphere: boolean;
  readonly stars: boolean;
  readonly sky: boolean;
  readonly sun: boolean;
  readonly terrain: boolean;
  readonly shadows: boolean;
  readonly clouds: boolean;
  /** 水面（BUG-014 对照：关掉水面看地平线细带是否消失）。 */
  readonly water: boolean;
  /** 非活动天体的代理球（M3-A）。 */
  readonly proxies: boolean;
}

export const ALL_FEATURES: FeatureFlags = {
  atmosphere: true,
  stars: true,
  sky: true,
  sun: true,
  terrain: true,
  shadows: true,
  clouds: true,
  water: true,
  proxies: true,
};

export interface AppOptions {
  readonly world?: World;
  readonly forceWebGL: boolean;
  readonly reversedDepthBuffer: boolean;
  readonly antialias: boolean;
  readonly manual: boolean;
  readonly pixelRatio: number;
  readonly gridSize: number;
  readonly maxLevel: number;
  readonly splitThresholdPx: number;
  readonly workerCount: number;
  readonly timeScale: number;
  readonly debugMode: DebugMode;
  readonly features: FeatureFlags;
  readonly skirt: boolean;
  /** WP1：选择性后处理总开关（?post=0 或 low 档旁路）。 */
  readonly postProcessing: boolean;
  /** ECO-01B：0001 温带林缘的 GLB 花坡试点（默认关闭，旧散布不变）。 */
  readonly ecologyPilot: boolean;
  /** 试点密度档位：low=0.55 / medium=1 / high=1.5。 */
  readonly ecologyDensity: number;
  /** 起始天体（M3-A）：默认第一颗可登陆行星。 */
  readonly startBodyId: string;
  /** Opt-in synthetic DEM experiment; never represents observed data. */
  readonly syntheticDem: boolean;
  readonly oblate: boolean;
}

export const DEFAULT_APP_OPTIONS: AppOptions = {
  forceWebGL: false,
  reversedDepthBuffer: true,
  antialias: true,
  manual: false,
  pixelRatio: 1,
  gridSize: 32,
  maxLevel: 20,
  splitThresholdPx: 2.0,
  workerCount: Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 2)),
  timeScale: 1,
  debugMode: 'shaded',
  features: ALL_FEATURES,
  skirt: true,
  postProcessing: true,
  ecologyPilot: false,
  ecologyDensity: 1,
  startBodyId: M1_PLANET.id,
  syntheticDem: false,
  oblate: false,
};

const FRAME_WINDOW = 600;

/**
 * 太阳辐照度（M2.0）：方向光与大气散射共用，见 ADR-009。
 */
const SUN_IRRADIANCE = 3.4;

/** 无地表时的兜底：自由飞行，永不触地。 */
const NO_GROUND: FlightGround = {
  heightAt: (): GroundHeight => ({ height: -1e9, key: null, level: -1 }),
  gradientVector: (): Vec3 => [0, 0, 0],
};

/** 气态巨行星的「云顶层」：允许接近但不允许穿过（M3-A.6）。 */
const GAS_GIANT_FLOOR = 1.02;

export class ExplorerApp {
  readonly backend: BackendReport;
  readonly errors: string[] = [];
  readonly system: SystemModel;

  private readonly renderer: WebGPURenderer;
  private readonly postProcess: PostProcessPipeline;
  private readonly canvas: HTMLCanvasElement;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(60, 1, 0.1, 1e8);
  private readonly flight: FlightModel;
  private readonly input = new InputManager();
  private readonly hud: Hud;
  private readonly directory?:SystemDirectory;
  private readonly galaxyMap?:GalaxyMap;
  private readonly parentGlobe=new ParentGlobe();
  private readonly approachGlobes = new ProxyGlobeCache(4, 2);
  private readonly planetEcology: PlanetEcologyLayer;
  private readonly underwaterOptics = new UnderwaterOptics();
  private readonly coralReef: CoralReefLayer;
  private readonly landmark: LandmarkLayer;
  private readonly marineLife: MarineLifeLayer;
  private readonly aerialLife: AerialLifeLayer;
  private readonly alienWorld: AlienWorldLayer;
  private readonly summerMeadow: SummerMeadowLayer;
  private readonly weatherLayer: WeatherParticleLayer;
  private readonly planetaryRings: PlanetaryRingSystem;
  private readonly soundscape = new CosmicSoundscape();
  private readonly codex: FullCodexStore;
  private readonly codexModal: CodexModal;
  private readonly scannerOverlay: ScannerOverlay;
  private readonly photoMode: PhotoModeController;
  private readonly bookmarkStore: BookmarkStore;
  private readonly bookmarkModal: BookmarkModal;
  private readonly settingsStore: SettingsStore;
  private readonly settingsModal: SettingsModal;
  private ecologyDensityScale = 1.0;
  private readonly tmpViewProj = new Matrix4();
  private readonly discovered = new Set<string>();
  private readonly discoveryToast: HTMLElement | null = typeof document !== 'undefined' ? document.getElementById('discovery-toast') : null;
  private discoveryTimer: number | null = null;
  private lastDiscoveredBiome: PlanetBiomeId | null = null;
  private unlockAudioHandler: (() => void) | null = null;
  private readonly reentryGlowEl: HTMLElement | null = typeof document !== 'undefined' ? document.getElementById('reentry-glow') : null;
  private prevCruisePhase: Guidance['phase'] | null = null;
  private prevFlightMode: FlightMode = 'fly';
  private prevGrounded = false;
  private prevVerticalSpeed = 0;
  private prevSubmerged = false;
  private stridePhase = 0;
  private lastStepHalf = 0;
  private visualBankRad = 0;
  private ambientCueTimer = 8;
  private lastEclipseAnnounced = '';
  private prevEcoReadyTrees = false;
  private readonly ringHintBodies = new Set<string>();
  private pendingRevisit = false;
  private pendingRevisitMode: FlightMode | null = null;
  private baseFov = 60;
  private wallClock = 0;
  private readonly options: AppOptions;
  private readonly stars: StarField;
  private readonly lunarSky = createLunarSky();
  private readonly scatter: ScatterLayer;
  /** ECO-01B 试点；仅在 0001 且 ?ecology=pilot 时创建。 */
  private pilot: PilotEcology | null = null;
  private pilotMaterials: import('./terrainMaterial.ts').TerrainMaterials | null = null;
  private pilotWasSuspended = false;
  private pilotSnapTimer: number | null = null;
  private readonly sun: DirectionalLight;
  private readonly starSunColor = new Color(0xfff3e2);
  private readonly sunShadow: SunShadow;
  private readonly ambient: AmbientLight;
  private readonly skyFill: HemisphereLight;

  /** 每颗可登陆天体的运行时（M3-A.4）。 */
  private readonly terrainLoad = new TerrainLoad<BodyRuntime>();
  private readonly runtimes = new Map<string, BodyRuntime>();
  /** 每颗可登陆天体的碰撞采样器（与各自的地形/瓦片同源）。 */
  private readonly samplers = new Map<string, GroundSampler>();
  /** 非活动天体的代理球。 */
  private readonly proxies = new Map<string, Mesh>();
  private readonly lights = new Map<string, ReturnType<typeof createPointLightImage> & {toSun:Vector3}>();
  private contrast = 1;

  private get focalPixels():number {
    return this.canvas.height*0.5/Math.tan(this.camera.getEffectiveFOV()*Math.PI/360);
  }
  /** 活动天体 ID（可能不可登陆）。 */
  private activeBodyId: string;
  /** 当前处于活动状态的流式运行时；活动天体不可登陆时指向上一颗可登陆天体。 */
  private streamingBodyId: string;

  private inputOverride: Partial<FlightIntent> = {};
  private simTime = 0;
  readonly world: World;
  private targetIndex = 0;
  private drive = false;
  private longRoute = false;
  private routeLength = 0;
  private magnification=1;
  private qualityTier: QualityTier | null = null;
  private readonly solarDemStarted = new Set<string>();
  private solarPrefetchTimer: number | null = null;
  private prewarmedTerrain = false;
  private readonly prewarmedProxyIds = new Set<string>();
  private prewarmTimer: number | null = null;
  private proxyPrewarmTimer: number | null = null;
  private pendingFirstDrawBodyId: string | null = null;
  private readonly transitionEvents: Array<{
    stage: string;
    bodyId: string;
    atMs: number;
    durationMs: number;
    detail?: string;
  }> = [];
  private readonly longFrames: Array<{
    frame: number;
    bodyId: string;
    agl: number;
    cruise: string | null;
    totalMs: number;
    tileUpdateMs: number;
    scatterMs: number;
    renderMs: number;
  }> = [];
  private cruise: Guidance['phase'] | null = null;
  private clockRate: number;
  private activePreset: string | null = null;
  /** 调试 setActiveBody 选中参考系后，等调用方把固定位姿换到该天体再恢复自动换系，避免 rAF 抢先切回旧天体。 */
  private debugBodyPin: string | null = null;
  /** Fixed-camera placement must not inherit collision height from an older coarse LOD. */
  private framing = false;
  private sunElevationDeg = 0;
  private landingRefusal: LandingRefusal = null;

  private frame = 0;
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private readonly frameTimes = new Float64Array(FRAME_WINDOW);
  private frameTimeCount = 0;
  private frameTimeCursor = 0;
  private lastFrameStamp = 0;
  private gpuFrameMs = 0;
  private scatterMs = 0;
  private lastGpuQueryFrame = -999;
  private rafId = 0;
  private running = false;
  private disposed = false;
  private ready = false;

  private constructor(
    canvas: HTMLCanvasElement,
    renderer: WebGPURenderer,
    backend: BackendReport,
    options: AppOptions,
    hudElements: HudElements,
  ) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.backend = backend;
    this.options = options;
    initStylizedLighting();
    this.postProcess = new PostProcessPipeline(this.renderer, this.scene, this.camera, backend.actual);
    this.postProcess.setEnabled(shouldEnablePost({
      requested: options.postProcessing,
      quality: 'medium',
      backend: backend.actual,
    }));
    this.world=options.world ?? proceduralWorld(options.oblate,options.syntheticDem);
    this.system=this.world.system;
    this.clockRate=options.timeScale;
    this.hud = new Hud({
      ...hudElements,
      onOpenKeybindings: () => { this.settingsModal.openToKeybindings(); },
    });
    if (!options.manual) this.loadDiscovered();
    if(this.world.neighborhood) this.galaxyMap=new GalaxyMap(
      this.world.neighborhood,
      id=>this.selectSectorGoal(id),
      ()=>this.systemPositionAt(this.simTime),
      {
        getVisitedStarIds: () => this.collectVisitedStarIds(),
        getBookmarkedStarIds: () => this.collectBookmarkedStarIds(),
        getSimTime: () => this.simTime,
      },
    );
    if(this.world.neighborhood) this.directory=new SystemDirectory(
      this.world.neighborhood,
      id=>this.selectSectorGoal(id),
      id=>this.distanceToBody(id),
      bodyId => ({
        visited: this.discovered.has('body:' + bodyId),
        bookmarked: this.bookmarkStore.list().some((b) => b.bodyId === bodyId),
      }),
      (id, t) => this.system.bodyPositionAt(id, t),
      () => { this.scannerOverlay.clear(); },
    );
    this.scene.background = new Color(0x01030a);

    // ── 光照 ──────────────────────────────────────────────
    this.sunShadow = createSunShadow(SUN_IRRADIANCE);
    this.sun = this.sunShadow.light;
    this.scene.add(this.sun, this.sun.target);
    this.ambient = new AmbientLight(0x9fb6d4, 0.32);
    this.scene.add(this.ambient);
    this.skyFill = new HemisphereLight(0x9dc4ff, 0x7a6444, 1.6);
    this.scene.add(this.skyFill);

    // ── 每颗可登陆行星的运行时 ──────────────────────────────
    for (const body of this.localBodies) {
      if (!body.landable || (this.world.neighborhood && body.id!==this.system.planet.id)) continue;
      const descriptor=this.world.surfaces.get(body.id);
      if (!descriptor) throw Error('Missing terrain descriptor for '+body.id);
      const rt = this.makeRuntime(body,descriptor);
      rt.setActive(false);
      this.runtimes.set(body.id, rt);
      this.samplers.set(body.id, new GroundSampler(rt.tiles, rt.terrain, body.radius));
    }

    this.activeBodyId = this.localBodies.some(b=>b.id===options.startBodyId) ? options.startBodyId : this.system.planet.id;
    this.targetIndex=this.system.bodies.findIndex(b=>b.id!==this.activeBodyId && b.landable);
    if (this.targetIndex < 0) this.targetIndex=0;
    this.streamingBodyId = this.runtimes.has(this.activeBodyId)
      ? this.activeBodyId
      : this.system.planet.id;
    this.activeRuntime.setActive(true);

    // ── 星空 / 云层 / 散布物 ───────────────────────────────
    this.stars = this.world.neighborhood ? createSectorSky(this.world.neighborhood, this.backend.reversedDepthBuffer)
      : createStarField(deriveSeed(this.system.planet.id, 'stars'));
    this.scene.add(this.stars.points, this.lunarSky.mesh);
    this.scatter = createScatterLayer(this.activeRuntime.spinAxis);
    this.scene.add(this.scatter.grass, this.scatter.rock, this.scatter.treeCanopy, this.scatter.treeTrunk,
      ...this.scatter.distant.meshes);
    const attachFoliage = (m: import('three/webgpu').MeshStandardNodeMaterial) => { this.scatter.air.attach(m, 'foliage'); };
    const attachStone = (m: import('three/webgpu').MeshStandardNodeMaterial) => { this.scatter.air.attach(m, 'stone'); };
    this.planetEcology = new PlanetEcologyLayer(this.scene, { onMaterial: attachFoliage });
    this.coralReef = new CoralReefLayer(this.scene, this.underwaterOptics);
    this.landmark = new LandmarkLayer(this.scene, { onMaterial: attachStone });
    this.marineLife = new MarineLifeLayer(this.scene, this.underwaterOptics);
    this.aerialLife = new AerialLifeLayer(this.scene);
    this.alienWorld = new AlienWorldLayer(this.scene, { onMaterial: attachStone });
    this.summerMeadow = new SummerMeadowLayer(this.scene, { onMaterial: attachFoliage });
    this.weatherLayer = new WeatherParticleLayer(this.scene);
    this.planetaryRings = new PlanetaryRingSystem(this.scene);
    this.codex = new FullCodexStore(!options.manual);
    this.codexModal = new CodexModal(this.codex, {
      onScan: () => { this.scanCodex(); },
      onGotoPreset: (presetId) => { this.applyPresetById(presetId); },
      resolveHabitat: (entry) => resolveCodexHabitat(entry, this.world),
      onNavigateBody: (bodyId, label) => {
        if (this.selectSectorGoal(bodyId)) {
          this.showToast(`已设为航向 · ${label}（按 P 巡航）`);
        }
      },
      onRevisitCodex: (rec, label) => {
        this.revisitCodexRecord(rec, label);
      },
    });
    const initW = Math.max(1, canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1920));
    const initH = Math.max(1, canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 1080));
    this.scannerOverlay = new ScannerOverlay({
      viewportWidth: initW,
      viewportHeight: initH,
      edgeMarginPx: 64,
      safeInsets: { topPx: 156, bottomPx: 124, leftPx: 30, rightPx: 204 },
    });
    this.photoMode = new PhotoModeController({
      getSunElevationDeg: () => this.sunElevationDeg,
      getFovDeg: () => this.camera.fov,
      getClockRate: () => this.clockRate,
      getSimTime: () => this.simTime,
      getBodyName: () => this.activeBody.name,
      setSunElevationDeg: (deg) => this.setPhotoSunElevation(deg),
      setTimeOffsetFromBase: (baseSimTime, offsetSec) => this.setPhotoTimeOffset(baseSimTime, offsetSec),
      setFovDeg: (fovDeg) => {
        this.camera.fov = fovDeg;
        this.camera.updateProjectionMatrix();
      },
      setClockRate: (rate) => { this.clockRate = rate; },
      renderFreshFrame: () => { this.renderFrame(); },
      getCanvas: () => this.canvas,
      onCaptureFeedback: () => { this.soundscape.playShutter(); },
      onSaveBookmark: () => { this.bookmarkModal.captureCurrent(); },
    });
    const navEl = typeof document !== 'undefined' ? document.querySelector<HTMLElement>('nav') : null;
    this.bookmarkStore = new BookmarkStore({ persist: !options.manual });
    this.bookmarkModal = new BookmarkModal(
      {
        capturePose: () => {
          const fwd = quatRotate(this.flight.orientation, [0, 0, -1]);
          const up = quatRotate(this.flight.orientation, [0, 1, 0]);
          const region = this.world.neighborhood;
          const starId = region?.current.id;
          const snap = this.flight.snapshot();
          const body = this.activeBody;
          const localUp = body.landable
            ? surfaceCoordinates(this.terrain.shape, this.flight.position).dir
            : normalize(this.flight.position);
          let distanceFromHomeLy = 0;
          if (region) {
            try {
              const homeStar = starAt([0, 0, 0], region.seed);
              const obsPoint = region.clusterObserver(this.systemPositionAt(this.simTime));
              distanceFromHomeLy = length(clusterDelta(stellarPoint(homeStar), obsPoint));
            } catch {
              distanceFromHomeLy = 0;
            }
          }
          const parent = this.resolveParentBody(body);
          let parentPosFixed: Vec3 | undefined;
          let parentHasRings = false;
          if (parent) {
            const activeState = this.system.bodyStateAt(body.id, this.simTime);
            const pPos = this.system.bodyPositionAt(parent.id, this.simTime);
            parentPosFixed = quatRotate(quatConjugate(activeState.fixedRotation), sub(pPos, activeState.position));
            parentHasRings = parent.kind === 'gasgiant' && resolveRingSpecForBody(parent) !== null;
          }
          const centeredSubject = this.inspectNearbySubject();
          const aspect =
            this.canvas.clientHeight > 0
              ? this.canvas.clientWidth / this.canvas.clientHeight
              : this.camera.aspect || 16 / 9;
          const observation = evaluateSceneObservation({
            ...(region ? { seed: region.seed } : {}),
            distanceFromHomeLy,
            bodyLandable: body.landable,
            bodyRadius: body.radius,
            altitudeAboveGround: snap.altitudeAboveGround,
            localUp,
            cameraPos: this.flight.position,
            cameraForward: fwd,
            cameraUp: up,
            fovDeg: this.camera.fov,
            zoom: this.camera.zoom,
            aspect,
            ...(parent ? { parentBodyId: parent.id, parentName: parent.name, parentRadius: parent.radius, parentHasRings } : {}),
            ...(parentPosFixed ? { parentPosFixed } : {}),
            ...(centeredSubject ? { subjectId: centeredSubject.targetId, subjectLabel: centeredSubject.name } : {}),
          });
          return {
            bodyId: body.id,
            bodyName: body.name,
            ...(body.surfaceStyle ? { bodyStyle: body.surfaceStyle } : {}),
            ...(starId !== undefined ? { starId } : {}),
            position: [this.flight.position[0], this.flight.position[1], this.flight.position[2]],
            forward: [fwd[0], fwd[1], fwd[2]],
            up: [up[0], up[1], up[2]],
            sunElevationDeg: this.sunElevationDeg,
            simTime: this.simTime,
            zoom: this.camera.zoom,
            flightMode: this.flight.mode,
            ...(body.terrain?.relief ? { relief: body.terrain.relief } : {}),
            weatherMode: this.weatherLayer.modeOverride,
            fovDeg: this.camera.fov,
            observation,
          };
        },
        renderFreshFrame: () => { this.renderFrame(); },
        getCanvas: () => this.canvas,
        onTeleport: (bm) => { this.teleportToBookmark(bm); },
        onNavigate: (bm) => {
          const region = this.world.neighborhood;
          if (bm.observation?.seed !== undefined && region && bm.observation.seed !== region.seed) {
            this.showToast(`探索手账 · 该记录属于种子 ${bm.observation.seed}（当前种子 ${region.seed}）`);
            return false;
          }
          if (this.selectSectorGoal(bm.bodyId)) {
            this.showToast(`探索手账 · 已设为航向「${bm.bodyName}」（按 P 巡航飞回）`);
            return true;
          }
          this.showToast(`探索手账 · 无法解析目标天体 ${bm.bodyName}`);
          return false;
        },
        onToast: (msg) => { this.showToast(msg); },
      },
      { store: this.bookmarkStore, toggleKey: null, buttonContainer: navEl },
    );
    this.settingsStore = new SettingsStore({ persist: !options.manual });
    if (options.manual) this.settingsStore.update({ showOnboarding: false });
    this.settingsModal = new SettingsModal(
      {
        onQualityChange: (quality) => { this.applyQualityTier(quality); },
        onEcologyDensityChange: (density) => { this.ecologyDensityScale = ecologyDensityScale(density); },
        onWeatherChange: (mode) => { this.weatherLayer.setOverride(mode); },
        onMouseSensitivityChange: (sens, invertY) => { this.input.setMouseOptions(sens, invertY); },
        onAudioChange: (vol, muted) => { this.soundscape.setVolume(vol, muted); },
        onOnboardingChange: () => { this.syncScannerSafeInsets(); },
        getGpuDiagnostics: () => ({
          requestedBackend: this.backend.requested,
          actualBackend: this.backend.actual,
          vendor: this.backend.adapter?.vendor,
          architecture: this.backend.adapter?.architecture,
          device: this.backend.adapter?.device,
          description: this.backend.adapter?.description,
          isFallbackAdapter: this.backend.adapter?.isFallbackAdapter ?? null,
          pixelRatio: this.renderer.getPixelRatio(),
          reversedDepthBuffer: this.backend.reversedDepthBuffer,
          timestampQuery: this.backend.timestampQuery,
          errors: this.backend.errors,
        }),
      },
      {
        store: this.settingsStore,
        toggleKey: null,
        buttonContainer: navEl,
        onboardingDurationMs: options.manual ? 0 : 30_000,
      },
    );
    if (!options.manual) this.settingsModal.applyToHost();

    // ── 代理球：恒星、气态巨行星、以及所有非活动行星 ─────────
    this.syncProxies();

    // ── 对照实验开关 ──────────────────────────────────────
    this.stars.points.visible = options.features.stars;
    this.scatter.grass.visible = options.features.terrain;
    this.scatter.rock.visible = options.features.terrain;
    this.scatter.treeCanopy.visible = options.features.terrain;
    this.scatter.treeTrunk.visible = options.features.terrain;
    this.sun.intensity = options.features.sun ? SUN_IRRADIANCE : 0.0;
    this.sun.castShadow = options.features.sun && options.features.shadows;
    this.ambient.intensity = options.features.sun ? 0.32 : 0.0;
    this.skyFill.intensity = options.features.sun ? 1.6 : 0.0;

    // ── 飞行模型：地表采样委托给活动天体 ─────────────────────
    this.flight = new FlightModel(this.flightConfigFor(this.activeBody), {
      walkStep:(eye,up,delta,height)=>this.scatter.walkStep(this.terrain,eye,up,delta,height),
      heightAt: (d: Vec3): GroundHeight =>
        this.samplers.get(this.activeBodyId)?.heightAt(d) ?? NO_GROUND.heightAt(d),
      gradientVector: (d: Vec3, step?: number): Vec3 =>
        this.samplers.get(this.activeBodyId)?.gradientVector(d, step) ?? [0, 0, 0],
    });

    // ECO-01B + ECO-02B：高模树干碰撞并入现有 walkAround；掩码只在生态启用时生效。
    this.scatter.setObstacleProvider(() => {
      const pilotObs = this.pilot?.obstacles() ?? [];
      const ecoObs = this.planetEcology.obstacles();
      return ecoObs.length > 0 ? (pilotObs.length > 0 ? [...pilotObs, ...ecoObs] : ecoObs) : pilotObs;
    });
    if (options.ecologyPilot) {
      this.createEcologyPilot();
      this.scatter.invalidate();
    }

    this.setDebugMode(options.debugMode);
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    this.renderer.shadowMap.enabled = options.features.shadows;
    if (this.postProcess.stats().reason) this.errors.push(this.postProcess.stats().reason);

    // 起始镜头：V01 轨道全景（对活动天体求解）
    const first=this.world.presets.find(p=>p.bodyId===this.activeBodyId) ?? this.world.presets[0]!;
    this.applyPreset({...first,bodyId:this.activeBodyId});
    this.resize();
    window.addEventListener('resize', this.onResize);
    this.input.bind(canvas);
    window.addEventListener('keydown', this.onDebugKey);
    const unlockAudio = () => this.soundscape.unlock();
    this.unlockAudioHandler = unlockAudio;
    canvas.addEventListener('pointerdown', unlockAudio, { once: true });
    window.addEventListener('keydown', unlockAudio, { once: true });
  }

  static async create(
    canvas: HTMLCanvasElement,
    options: Partial<AppOptions> = {},
    hudElements: HudElements = { stats: null, help: null, target: null, banner: null },
  ): Promise<ExplorerApp> {
    const opts: AppOptions = { ...DEFAULT_APP_OPTIONS, ...options };
    const { renderer, report } = await createRenderer(canvas, {
      forceWebGL: opts.forceWebGL,
      antialias: opts.antialias,
      reversedDepthBuffer: opts.reversedDepthBuffer,
      trackTimestamp: true,
    });
    const app = new ExplorerApp(canvas, renderer, report, opts, hudElements);
    try {
      await Promise.all([...app.runtimes.values()].map(rt=>rt.whenReady()));
    } catch (error) {
      app.dispose();
      throw error;
    }
    app.ready = true;
    // 统一入口首屏就绪后异步预取太阳系默认目标地球 DEM（不阻塞出生星球可操作性）
    if (!opts.manual && app.world.neighborhood) {
      app.solarPrefetchTimer = window.setTimeout(() => {
        app.solarPrefetchTimer = null;
        if (!app.disposed) app.prefetchSolarDemForBody('sol:earth');
      }, 1500);
    }
    return app;
  }

  private recordTransition(stage: string, bodyId: string, durationMs: number, detail?: string): void {
    if (this.transitionEvents.length >= 96) this.transitionEvents.shift();
    this.transitionEvents.push({
      stage,
      bodyId,
      atMs: Math.round(performance.now() * 10) / 10,
      durationMs: Math.round(durationMs * 100) / 100,
      ...(detail !== undefined ? { detail } : {}),
    });
  }

  transitionMetrics() {
    return {
      events: [...this.transitionEvents],
      longFrames: [...this.longFrames],
    };
  }

  private prefetchSolarDemForBody(bodyId: string): void {
    const region = this.world.neighborhood;
    if (!region || !this.world.regions.has(bodyId)) return;
    if (this.solarDemStarted.has(bodyId)) return;
    const current = this.world.surfaces.get(bodyId);
    if (current && current.kind === 'rasterComposite' && current.grids.length > 0) return;
    const entry = this.world.regions.get(bodyId)!;
    this.solarDemStarted.add(bodyId);
    const url = new URL(import.meta.env.BASE_URL + entry.url, document.baseURI);
    void readRegion(url, AbortSignal.timeout(15_000))
      .then((grids) => {
        if (this.disposed || grids.length === 0) return;
        const target = region.resolve(bodyId);
        if (!target || !target.terrain) return;
        const baseDesc = this.world.surfaces.get(bodyId);
        const shape = baseDesc?.shape ?? (bodyId === 'sol:earth'
          ? { kind: 'oblate' as const, a: target.radius, b: target.radius * (1 - 1 / 298.257222101) }
          : { kind: 'sphere' as const, radius: target.radius });
        region.setSurfaceOverride(bodyId, {
          kind: 'rasterComposite',
          bodyId,
          params: target.terrain,
          shape,
          grids,
        });
        if (this.activeBodyId === bodyId) {
          void this.reloadTerrain(true);
        }
      })
      .catch(() => {
        this.solarDemStarted.delete(bodyId);
      });
  }

  private effectiveSplitThresholdPx(): number {
    if (this.qualityTier === 'low') return 2.8;
    if (this.qualityTier === 'high') return 1.5;
    if (this.qualityTier === 'medium') return 2.0;
    return this.options.splitThresholdPx;
  }

  private makeRuntime(body: BodyDefinition, descriptor: TerrainDescriptor, retiring?:BodyRuntime): BodyRuntime {
    const options = this.options;
    const count = this.world.neighborhood ? options.workerCount
      : Math.max(1, Math.floor(options.workerCount / this.world.surfaces.size));
    return new BodyRuntime(body, this.scene, this.renderer, {
      descriptor, retiring,
      gridSize: options.gridSize, maxLevel: options.maxLevel, splitThresholdPx: this.effectiveSplitThresholdPx(),
      workerCount: count, maxConcurrentRequests: count * 2, maxQueuedRequests: 1536,
      maxCacheBytes: 256 * 1024 * 1024, maxCacheEntries: 4000, skirt: options.skirt,
    });
  }

  /** Keep the currently displayed generation through fetch, validation and worker warm-up. */
  async reloadTerrain(regional = true): Promise<LoadResult> {
    const body = this.activeBody;
    const prev = this.activeRuntime;
    const base = prev.descriptor;
    const region=this.world.regions.get(body.id);
    if (!region) return 'cancelled';
    const url = new URL(import.meta.env.BASE_URL + region.url, document.baseURI);
    return this.terrainLoad.replace(
      async signal => regional ? readRegion(url, signal) : [],
      incoming => {
        const grids=[...region.base,...incoming];
        return this.makeRuntime(body,grids.length ? {...base,kind:'rasterComposite',grids}
          : {kind:'procedural',bodyId:body.id,params:base.params,shape:base.shape,climate:base.climate});
      },
      async (rt, signal) => {
        await rt.whenReady();
        for (;;) {
          signal.throwIfAborted();
          const {dir,height} = surfaceCoordinates(rt.terrain.shape,this.flight.position);
          const nextHeight = rt.terrain.sampleHeight(dir);
          const eye = this.flight.config.eyeHeight;
          // Warm up at the *destination* eye height, even if the new terrain is higher.
          const altitude = this.flight.snapshot().grounded ? nextHeight + eye : Math.max(height,nextHeight+0.4);
          rt.tiles.update(this.lodCamera(surfacePoint(rt.terrain.shape, dir, altitude)));
          const status = rt.stats();
          if (status.fatalError) throw new Error(status.fatalError);
          if (status.complete && rt.tiles.renderedTileAt(dir) !== null) break;
          await new Promise(resolve => setTimeout(resolve, 16));
        }
      },
      rt => {
        const mode = prev.materials.getMode();
        const sampler = new GroundSampler(rt.tiles,rt.terrain,body.radius);
        this.runtimes.set(body.id,rt);
        this.samplers.set(body.id,sampler);
        rt.setActive(true);
        if (this.pilot !== null && body.id === PILOT_MANIFEST.region.bodyId) {
          this.pilotMaterials = rt.materials;
          rt.materials.setPilotDensity(this.pilot.density);
        }
        this.setDebugMode(mode);
        this.flight.refreshGround();
        prev.dispose();
        this.tick(0);
      },
    );
  }

  cancelTerrainLoad(): void { this.terrainLoad.cancel(); }

  // ─────────────────────── 天体访问器 ───────────────────────

  /** 活动天体定义（可能是气态巨行星或恒星）。 */
  get activeBody(): BodyDefinition {
    return this.system.bodies.find((b) => b.id === this.activeBodyId) ?? this.system.planet;
  }

  private get localBodies() {
    return this.world.neighborhood?.local ?? this.system.bodies;
  }

  private get targetBody():BodyDefinition {
    return this.world.neighborhood?.destination ?? this.system.bodies[this.targetIndex]!;
  }

  private sectorState(position:Vec3,forward:Vec3):AppState['sector'] {
    const region=this.world.neighborhood;
    if (!region) return null;
    const star=region.current;
    const rotation=this.system.bodyStateAt(this.activeBodyId,this.simTime).fixedRotation;
    const orientation=this.flight.orientation;
    const body=this.activeBody;
    const inAir=body.landable && body.atmosphere && this.flight.snapshot().altitudeAboveGround<body.atmosphere.height;
    const visible=!(body.landable && this.materials.submerged) && this.contrast>0.1 &&
      !(inAir && this.contrast<1 && dot(normalize(this.flight.position),forward)<0.04);
    const pick=this.options.features.stars && visible
      ? region.focus(position,quatRotate(rotation,forward),this.camera.zoom,
        id=>(this.stars.clusterDetailWeight?.(id)??0)>=0.15) : null;
    let focus=null;
    if (pick) {
      const {entry,distance}=pick;
      const dir=normalize(quatRotate(quatConjugate(rotation),sub(scale(entry.position,LY),position)));
      const p=this.flight.position;
      const nearGround=body.landable && this.flight.snapshot().altitudeAboveGround<3000;
      const blocked=(body.id!==entry.star.id && dot(p,dir)<0 && length(cross(p,dir))<body.radius) ||
        (nearGround && (dot(normalize(p),dir)<0.05 || dot(normalize(p),forward)<0.05)) ||
        this.localBodies.some(other=>{
          if(other.id===body.id || other.id===entry.star.id) return false;
          const mesh=this.proxies.get(other.id);
          if(!mesh?.visible) return false;
          const center=mesh.position.toArray();
          return dot(center,dir)>0 && length(cross(center,dir))<mesh.scale.x;
        });
      if (!blocked) {
        const local=quatRotate(quatConjugate(orientation),dir);
        const h=-local[2]*Math.tan(this.camera.getEffectiveFOV()*Math.PI/360);
        focus={id:entry.star.id,name:starName(entry.star),distance,kelvin:entry.star.kelvin,
          x:0.5+local[0]/(2*h*this.camera.aspect),y:0.5-local[1]/(2*h)};
      }
    }
    const targets=region.targets.map(b=>{
      const host=region.targets[0]!;
      const code=b.name.startsWith(host.name+' ')?b.name.slice(host.name.length).trim():'';
      const type=b.kind==='star'
        ? bodyLabel(b)
        : code
          ? code+' '+bodyLabel(b)
          : b.name+' '+bodyLabel(b);
      return {id:b.id,landable:b.landable,type};
    });
    const boundary=isClusterStar(star)?clusterBoundary(region.clusterObserver(position)):null;
    const eye=region.cluster.enabled?region.clusterObserver(position):undefined;
    const snapshot=region.cluster.current,visual=this.stars.clusterStats;
    const host=eye?clusterHostAt(region.seed,eye)?.name:galaxyAt(region.observer(position))?.name;
    const starKelvin=this.system.star.stellar?.kelvin ?? region.starKelvin(star);
    return {galaxy:host??null,atlasCount:region.atlas.length,
      cluster:eye?{observer:eye,ready:!!snapshot,proxies:snapshot?.proxies.length??0,details:snapshot?.details.length??0,
        partitions:snapshot?.stats.partitions??0,bytes:(snapshot?.stats.partitionBytes??0)+(snapshot?.stats.atlasBytes??0),error:region.cluster.error,
        renderedProxies:visual?.proxies??0,renderedDetails:visual?.details??0,
        fadingDetails:visual?.fadingDetails??0,promotions:visual?.promotions??0,
        demotions:visual?.demotions??0,detailWeights:visual?.detailWeights??[]}:undefined,
      goalGalaxy:(isClusterStar(region.goal)?region.goal.host.name:galaxyAt(galacticPosition(region.goal))?.name)??null,routeLength:this.cruise?this.routeLength:0,
      anchor:star.id,home:region.homePlanet,kelvin:starKelvin,drive:this.drive,stars:region.sky.length,targets,boundary,
      runtimes:this.runtimes.size,proxies:this.proxies.size,localCount:region.local.length,parentGlobe:this.parentGlobe.ready,zoom:this.camera.zoom,focus};
  }

  private selectSectorGoal(id:string):boolean {
    const ok=this.world.neighborhood?.select(id) ?? false;
    if(ok){
      this.cruise=null;
      this.prefetchSolarDemForBody(id);
    } else if (!this.options.manual) {
      this.showToast('无法解析目标天体：'+id+'（原航向保持不变）');
    }
    return ok;
  }

  /** Same controls as flight, with a distance limited speed in deep space.
   * The nearest local body sets the braking distance, not the chosen target. */
  private nearestSurfaceGap(): number {
    let gap = this.flight.snapshot().altitudeAboveGround;
    for (const body of this.localBodies) gap = Math.min(gap, this.distanceToBody(body.id) - body.radius);
    return gap;
  }

  private manualDrive(input:FlightIntent):Vec3|undefined {
    if(!this.drive || this.flight.mode!=='fly') return;
    const gap = this.nearestSurfaceGap();
    if(gap<100000) return;
    const axis=this.flight.flightAxes(input);
    const speed=Math.min(gap*0.95,LY*(input.boost?0.75:0.15)*this.flight.speedScale,LY);
    return scale(axis,speed/Math.max(1,length(axis)));
  }

  private syncProxies():void {
    this.parentGlobe.dispose();
    this.approachGlobes.dispose();
    // BUG-037 配合：跨恒星系换锚时原位复用已编译的 StellarDisc，避免释放 Three.js 恒星管线触发 300ms 重编译长帧。
    let reusableStarDisc: { mesh: StellarDisc; light: ReturnType<typeof createPointLightImage> & { toSun: Vector3 } } | null = null;
    for(const [id,mesh] of this.proxies) {
      if(this.localBodies.some(b=>b.id===id)) continue;
      if (mesh instanceof StellarDisc && reusableStarDisc === null) {
        const light = this.lights.get(id);
        if (light) {
          reusableStarDisc = { mesh, light };
          this.proxies.delete(id);
          this.lights.delete(id);
          continue;
        }
      }
      this.scene.remove(mesh);
      disposeProxy(mesh);
      this.proxies.delete(id);
      this.lights.get(id)?.dispose();
      this.lights.delete(id);
    }
    for(const body of this.localBodies) {
      if(this.proxies.has(body.id)) continue;
      if (body.kind === 'star' && reusableStarDisc !== null) {
        reusableStarDisc.mesh.configure(body);
        reusableStarDisc.mesh.visible = false;
        this.proxies.set(body.id, reusableStarDisc.mesh);
        this.lights.set(body.id, reusableStarDisc.light);
        reusableStarDisc = null;
        continue;
      }
      const toSun=new Vector3();
      const mesh=body.kind==='star'
        ? new StellarDisc(body, this.backend.reversedDepthBuffer)
        : createPlanetProxy(body,toSun,this.backend.reversedDepthBuffer,this.planetaryRings.bands);
      const image=createPointLightImage(body.stellar?.tint ?? 0xffefdc, this.backend.reversedDepthBuffer);
      this.lights.set(body.id,{...image,toSun});
      this.scene.add(image.mesh);
      mesh.visible=false;
      this.scene.add(mesh);
      this.proxies.set(body.id,mesh);
    }
    if (reusableStarDisc !== null) {
      this.scene.remove(reusableStarDisc.mesh);
      disposeProxy(reusableStarDisc.mesh);
      reusableStarDisc.light.dispose();
    }
    const star=this.system.star.stellar;
    // A saturated display swatch for a point source is not the white balance
    // of an entire daylight scene. Retain a mild, continuous temperature bias.
    if(star) {
      const warmth=Math.max(0,Math.min(1,(5772-star.kelvin)/2400));
      this.starSunColor.setRGB(1+0.14*warmth,1-0.04*warmth,1-0.26*warmth);
    } else {
      this.starSunColor.setHex(0xfff3e2);
    }
    this.sun.color.copy(this.starSunColor);
    this.prewarmLocalProxies();
  }

  /**
   * 仅 WebGPU + 非手动 + 巡航途中触发的轻量异步管线预热。
   * 使用脱离场景的临时浅壳网格对齐实际顶点属性，绝不修改场景内 visible 状态或阻塞主线程。
   */
  private prewarmCruisePipelines(): void {
    if (this.disposed || this.backend.actual !== 'webgpu' || this.options.manual) return;
    if (!this.cruise || this.cruise === '抵达') return;
    if (!this.prewarmedTerrain) {
      this.prewarmedTerrain = true;
      const group = new Group();
      const rt = this.activeRuntime;
      const geoms: BufferGeometry[] = [];
      try {
        const tg = new BufferGeometry();
        tg.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, -5, 1, 0, -5, 0, 1, -5]), 3));
        tg.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
        tg.setAttribute('detail', new BufferAttribute(new Float32Array([0, 0, 0]), 1));
        tg.setAttribute('elevation', new BufferAttribute(new Float32Array([10, 10, 10]), 1));
        tg.setAttribute('slope', new BufferAttribute(new Float32Array([0, 0, 0]), 1));
        tg.setAttribute('temperature', new BufferAttribute(new Float32Array([0.5, 0.5, 0.5]), 1));
        tg.setAttribute('moisture', new BufferAttribute(new Float32Array([0.5, 0.5, 0.5]), 1));
        tg.setIndex(new BufferAttribute(new Uint16Array([0, 1, 2]), 1));
        geoms.push(tg);
        // 明确预热 standardShaded（非 pilotShaded），防止从试点星球 0001 抵达地球时冷编译 _17 管线
        const terrainMesh = new Mesh(tg, rt.materials.standardShaded);
        terrainMesh.castShadow = true;
        terrainMesh.receiveShadow = true;
        terrainMesh.frustumCulled = false;
        group.add(terrainMesh);

        void this.renderer.compileAsync(group, this.camera, this.scene)
          .catch(() => undefined)
          .finally(() => { for (const g of geoms) g.dispose(); });
      } catch {
        for (const g of geoms) g.dispose();
      }
    }
    this.prewarmLocalProxies();
  }

  private prewarmLocalProxies(): void {
    if (this.disposed || this.backend.actual !== 'webgpu' || this.options.manual) return;
    if (!this.cruise || this.cruise === '抵达') return;
    if (this.proxyPrewarmTimer !== null) window.clearTimeout(this.proxyPrewarmTimer);
    this.proxyPrewarmTimer = window.setTimeout(() => {
      this.proxyPrewarmTimer = null;
      if (this.disposed || !this.cruise || this.cruise === '抵达') return;
      const group = new Group();
      for (const body of this.localBodies) {
        if (body.kind === 'star' || this.prewarmedProxyIds.has(body.id)) continue;
        const mesh = this.proxies.get(body.id);
        if (!mesh) continue;
        this.prewarmedProxyIds.add(body.id);
        const shallow = new Mesh(mesh.geometry, mesh.material);
        shallow.frustumCulled = false;
        group.add(shallow);
        for (const child of mesh.children) {
          if ((child as Mesh).isMesh === true) {
            const cm = child as Mesh;
            const sc = new Mesh(cm.geometry, cm.material);
            sc.frustumCulled = false;
            group.add(sc);
          }
        }
      }
      if (group.children.length > 0) {
        void this.renderer.compileAsync(group, this.camera, this.scene).catch(() => undefined);
      }
    }, 120);
  }

  /** 当前流式运行时（可登陆）。 */
  private get activeRuntime(): BodyRuntime {
    const rt = this.runtimes.get(this.streamingBodyId);
    if (rt === undefined) throw new Error(`no runtime for ${this.streamingBodyId}`);
    return rt;
  }

  private get terrain() {
    return this.activeRuntime.terrain;
  }
  private get tiles(): TileManager {
    return this.activeRuntime.tiles;
  }
  private get gpuTiles() {
    return this.activeRuntime.gpuTiles;
  }
  private get sky(): Mesh {
    return this.activeRuntime.sky;
  }
  private get atmosphere(): AtmosphereNodes {
    return this.activeRuntime.atmosphere;
  }
  private get materials() {
    return this.activeRuntime.materials;
  }

  private flightConfigFor(body: BodyDefinition) {
    return {
      ...DEFAULT_FLIGHT_CONFIG,
      bodyRadius: body.radius,
      horizonHeight:body.atmosphere?.height ?? (body.landable ? Math.min(100000,body.radius*0.02) : 0),
      seaLevel: this.options.features.water && body.landable && (!body.surfaceStyle || body.surfaceStyle==='temperate')
        ? body.seaLevel : undefined,
      landable: body.landable,
      shape: this.runtimes.get(body.id)?.terrain.shape ?? {kind:'sphere' as const, radius:body.radius},
      surfaceGravity: body.landable ? body.surfaceGravity : 0,
      // 不可登陆天体不允许「着陆」
      maxSlopeDeg: body.landable ? DEFAULT_FLIGHT_CONFIG.maxSlopeDeg : 0,
    };
  }

  get isReady(): boolean {
    return this.ready;
  }
  get isManual(): boolean {
    return this.options.manual;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    if (this.options.manual) return;
    this.lastFrameStamp = performance.now();
    const loop = (now: number): void => {
      if (!this.running || this.disposed) return;
      const dtMs = now - this.lastFrameStamp;
      this.lastFrameStamp = now;
      this.recordFrameTime(dtMs);
      this.tick(Math.min(dtMs / 1000, 0.1));
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  step(dt: number, steps = 1, render = true): void {
    for (let i = 0; i < steps; i++) this.tick(dt, render && i === steps - 1);
  }

  setInput(partial: Partial<FlightIntent>): void {
    this.inputOverride = { ...this.inputOverride, ...partial };
  }

  setSpeedScale(v: number): void {
    this.flight.setSpeedScale(v);
  }

  getSpeedScale(): number {
    return this.flight.speedScale;
  }

  setDebugMode(mode: DebugMode): void {
    for (const rt of this.runtimes.values()) {
      rt.materials.setMode(mode);
      rt.materials.setAtmosphereEnabled(this.options.features.atmosphere && !!rt.body.atmosphere);
      for (const res of rt.gpuTiles.values()) {
        res.setMaterial(rt.materials.forLevel(res.level));
      }
    }
  }

  /** 固定镜头（仅截图/对照使用，会瞬移）。 */
  applyPreset(preset: CameraPreset): void {
    this.cruise=null;
    this.drive=false;
    const body = this.bodyForPreset(preset);
    this.setActiveBody(body.id);
    const target = this.runtimes.get(body.id);
    const terrain = target?.terrain ?? null;
    const resolved = resolvePresetOnBody(preset, this.system, terrain, body);
    this.simTime = resolved.time;
    // 地表镜头直接进入步行状态，轨道/太空镜头用飞行状态。
    // （M3-A 实测：全部按 fly 处理会让 V04/V05 这类眼高镜头「不在地面」，
    //   跨天体 E2E 的起飞前置条件因此不成立。）
    const mode =
      body.landable && preset.heightAboveGround !== undefined && preset.heightAboveGround < 3 ? 'walk' : 'fly';
    this.flight.setPose(resolved.position, resolved.forward, resolved.up, mode);
    this.camera.zoom=this.magnification=1;
    this.baseFov = resolved.fovYDeg;
    this.camera.fov = resolved.fovYDeg;
    this.camera.updateProjectionMatrix();
    this.inputOverride = {};
    this.activePreset = preset.id;
    // Low absolute-height ocean starts also need a settled grid. A coarse
    // parent may initially report a mountain where the bay will be.
    this.framing = terrain !== null &&
      (preset.heightAboveGround !== undefined || preset.altitude <= terrain.metadata.maxHeight);
    this.pendingRevisit = false;
    this.pendingRevisitMode = null;
    this.landingRefusal = null;
  }

  applyPresetById(id: string): boolean {
    const preset = this.world.presets.find(p=>p.id===id);
    if (preset === undefined) return false;
    this.applyPreset(preset);
    return true;
  }

  private bodyForPreset(preset: CameraPreset): BodyDefinition {
    const id = preset.bodyId;
    return this.world.neighborhood?.resolve(id) ?? this.system.bodies.find((b) => b.id === id) ?? this.system.planet;
  }

  setCameraPose(pos: Vec3, forward: Vec3, up: Vec3 = [0, 1, 0]): void {
    this.flight.setPose(pos, forward, up, 'fly');
    this.activePreset = null;
    this.framing = false;
    this.pendingRevisit = false;
    this.pendingRevisitMode = null;
  }

  /** ECO-01B：站到试点花坡上，朝林缘看。仅入口/取证使用。 */
  ecologyPilotEntry(): boolean {
    if (this.pilot === null) return false;
    const pose = this.pilot.entryPose();
    this.flight.setPose(pose.position, pose.forward, pose.up, 'walk');
    this.activePreset = null;
    this.framing = false;
    // 入口高度先由解析地形给出；等脚下瓦片 ready 后再贴一次地，
    // 避免高精度微地形与当前 LOD 的差异把玩家留在半空。
    this.queuePilotSnap(0);
    return true;
  }

  private queuePilotSnap(attempt: number): void {
    if (this.pilotSnapTimer !== null) window.clearTimeout(this.pilotSnapTimer);
    this.pilotSnapTimer = window.setTimeout(() => {
      this.pilotSnapTimer = null;
      if (this.disposed || this.pilot === null) return;
      const sampler = this.samplers.get(this.activeBodyId);
      if (sampler === undefined) return;
      const terrain = this.activeRuntime.terrain;
      const pose = this.pilot.entryPose();
      const dir = surfaceCoordinates(terrain.shape, pose.position).dir;
      const ground = sampler.heightAt(dir);
      if (!ground.ready && attempt < 40) {
        this.queuePilotSnap(attempt + 1);
        return;
      }
      const position = surfacePoint(terrain.shape, dir, ground.height + this.flight.config.eyeHeight);
      this.flight.setPose(position, pose.forward, pose.up, 'walk');
    }, attempt === 0 ? 50 : 250);
  }

  ecologyPilotStats(): PilotStats | null {
    return this.pilot?.stats() ?? null;
  }

  planetEcologyStatus() {
    return this.planetEcology.diagnostics();
  }

  coralReefStatus() { return this.coralReef.diagnostics(); }
  landmarkStatus() { return this.landmark.diagnostics(); }
  marineLifeStatus() { return this.marineLife.diagnostics(); }
  aerialLifeStatus() { return this.aerialLife.diagnostics(); }
  alienWorldStatus() { return this.alienWorld.diagnostics(); }
  summerMeadowStatus() { return this.summerMeadow.diagnostics(); }
  weatherStatus() { return this.weatherLayer.diagnostics(); }
  setWeatherMode(mode: WeatherOverride) {
    this.weatherLayer.setOverride(mode);
    return this.weatherLayer.diagnostics();
  }
  ringsStatus(): PlanetaryRingDiagnostics { return this.planetaryRings.diagnostics(); }
  scannerStatus() {
    return {
      active: this.scannerOverlay.isActive,
      opacity: this.scannerOverlay.currentOpacity,
      visibleMarkers: this.scannerOverlay.visibleMarkers.length,
      markers: this.scannerOverlay.visibleMarkers,
    };
  }
  bookmarksStatus() {
    return { open: this.bookmarkModal.isOpen, count: this.bookmarkStore.list().length, items: this.bookmarkStore.list() };
  }
  openBookmarks(open: boolean): void {
    if (open) this.bookmarkModal.open();
    else this.bookmarkModal.close();
  }
  saveBookmark(title?: string, note?: string): ExplorerBookmark {
    return this.bookmarkModal.captureCurrent(title, note);
  }
  settingsStatus() {
    return { open: this.settingsModal.isOpen, settings: this.settingsStore.get() };
  }
  openSettings(open: boolean): void {
    if (open) this.settingsModal.open();
    else this.settingsModal.close();
  }
  applySettings(partial: Partial<PlayerSettings>): PlayerSettings {
    const next = this.settingsStore.update(partial);
    this.settingsModal.applyToHost();
    return next;
  }

  /** 万物有灵全宇宙博物图鉴（189 款）只读状态快照。 */
  codexStatus(): FullCodexSnapshot & { open: boolean; scanCount: number } {
    return {
      ...this.codex.snapshot(),
      open: this.codexModal.isOpen,
      scanCount: this.codex.scanCount,
    };
  }

  /** 主动生态扫描脉冲（Y 键与调试/测试共用），同步触发 3D 方位微标并收录 189 款全宇宙物种。 */
  scanCodex(): { newlyUnlocked: string[]; observedCount: number; unlockedCount: number; totalCount: number; markerCount: number } {
    this.syncScannerSafeInsets();
    this.codexModal.triggerScanPulse();
    this.soundscape.playScan();
    const detailed = this.gatherNearbySpeciesDetailed();
    const peekAdded = detailed.some((s) => {
      const e = FULL_CODEX_BY_ID.get(s.id);
      return e !== undefined && !this.codex.isUnlocked(e.id) && s.distance <= e.scanRadius * 1.85;
    });
    let scanThumb: string | undefined;
    if (peekAdded && !this.options.manual) {
      this.renderFrame();
      scanThumb = captureCanvasThumbnail(this.canvas) ?? undefined;
    }
    const added = this.codex.observe(
      detailed,
      this.activeBody.name,
      'scan',
      scanThumb,
      this.buildCodexContext('ambient'),
    );
    const snap = this.codex.snapshot();
    const markers = this.projectScanMarkers(detailed);
    this.scannerOverlay.triggerPulse(markers, performance.now());
    if (added.length > 0) {
      this.codexModal.syncBadge(true);
      this.soundscape.playDiscovery();
      const names = added.slice(0, 3).map((e) => e.label).join('、');
      const suffix = added.length > 3 ? ` 等 ${added.length} 项` : '';
      this.showToast(`万物有灵 · 新收录 ${names}${suffix}（${snap.unlockedCount}/${snap.totalCount}）`);
    } else if (detailed.length > 0) {
      this.showToast(`生态扫描 · 周边 ${detailed.length} 种已定位（${snap.unlockedCount}/${snap.totalCount}）`);
    } else {
      this.showToast(`生态扫描 · 附近暂未发现可收录生物或奇观（${snap.unlockedCount}/${snap.totalCount}）`);
    }
    return {
      newlyUnlocked: added.map((e) => e.id),
      observedCount: detailed.length,
      unlockedCount: snap.unlockedCount,
      totalCount: snap.totalCount,
      markerCount: this.scannerOverlay.visibleMarkers.length,
    };
  }

  setCodexOpen(open: boolean): void {
    if (open) this.codexModal.open();
    else this.codexModal.close();
  }

  clearCodexProgress(): void {
    this.codex.clearProgress();
    this.codexModal.syncBadge(false);
  }

  photoModeStatus(): PhotoModeState {
    return this.photoMode.status();
  }

  setPhotoMode(active: boolean, opts?: { fovDeg?: number; sunElevationDeg?: number; timeOffsetSec?: number; controlsHidden?: boolean; gridVisible?: boolean }): PhotoModeState {
    if (active) this.photoMode.enter();
    else this.photoMode.exit();
    if (active && opts) {
      if (opts.sunElevationDeg !== undefined) this.photoMode.setSunElevation(opts.sunElevationDeg);
      if (opts.timeOffsetSec !== undefined) this.photoMode.setTimeOffset(opts.timeOffsetSec);
      if (opts.fovDeg !== undefined) this.photoMode.setFov(opts.fovDeg);
      if (opts.controlsHidden !== undefined) this.photoMode.setControlsHidden(opts.controlsHidden);
      if (opts.gridVisible !== undefined) this.photoMode.setGridVisible(opts.gridVisible);
    }
    return this.photoMode.status();
  }

  capturePhoto(triggerDownload = true): ReturnType<PhotoModeController['captureSnapshot']> {
    return this.photoMode.captureSnapshot(triggerDownload);
  }

  /** 密度场生命周期计数（只暴露数字，不持有纹理）：试点关闭后 live 应回到 0。 */
  pilotDensityStatus(): {
    live: number; created: number; disposed: number; textureDisposals: number;
    attached: boolean; textureBytes: number;
  } {
    const pilot = this.pilot;
    return {
      ...pilotDensityStats(),
      attached: pilot !== null,
      textureBytes: pilot === null ? 0 : pilot.density.size * pilot.density.size * 4,
    };
  }

  /**
   * 试点局部坐标 (u,v) → 地面点、方向与该点的 CPU 密度采样。
   * E2E 用它把小径中心线、草甸和林冠的位置变成确定的机位与判定。
   */
  pilotDensityProbe(u: number, v: number): {
    position: Vec3; dir: Vec3; sample: { grass: number; flower: number; bare: number; forest: number };
  } | null {
    const pilot = this.pilot;
    const sampler = this.samplers.get(this.activeBodyId);
    if (pilot === null || sampler === undefined) return null;
    const dir = pilotDirection(pilot.density.frame, u, v);
    const ground = sampler.heightAt(dir);
    if (!ground.ready) return null;
    return {
      position: surfacePoint(this.activeRuntime.terrain.shape, dir, ground.height),
      dir,
      sample: pilot.density.sample(u, v),
    };
  }

  /** CPU 侧密度采样（与 GPU 同一帧、同一张表）；E2E 用它把像素与密度对上。 */
  pilotSampleAt(dir: Vec3): {
    u: number; v: number; grass: number; flower: number; bare: number; forest: number;
  } | null {
    const pilot = this.pilot;
    if (pilot === null) return null;
    // 接受行星固定系坐标或方向：投影只对单位方向成立。
    const [u, v] = pilot.density.local(normalize(dir));
    return { u, v, ...pilot.density.sample(u, v) };
  }

  /** 完整就绪（所有当前目标 LOD 已加载且无失败）；部分/降级由 stats.readyState 区分。 */
  ecologyPilotReady(): boolean {
    return this.pilot?.readyState() === 'ready';
  }

  ecologyPilotState(): string {
    return this.pilot?.readyState() ?? 'suspended';
  }

  ecologyPilotSample(): Record<string, number> | null {
    return this.pilot?.sampleCenter() ?? null;
  }

  ecologyPilotPose(): { position: Vec3; forward: Vec3; up: Vec3 } | null {
    return this.pilot?.entryPose() ?? null;
  }

  /** 取证用：把玩家放到指定位置并切换为步行（贴地）。 */
  ecologyPilotWalkPose(position: Vec3, forward: Vec3, up: Vec3): void {
    this.flight.setPose(position, forward, up, 'walk');
    const sampler = this.samplers.get(this.activeBodyId);
    if (sampler === undefined) return;
    const dir = surfaceCoordinates(this.activeRuntime.terrain.shape, position).dir;
    const ground = sampler.heightAt(dir);
    this.flight.setPose(
      surfacePoint(this.activeRuntime.terrain.shape, dir, ground.height + this.flight.config.eyeHeight),
      forward, up, 'walk',
    );
    this.activePreset = null;
    this.framing = false;
  }

  ecologyPilotObstacles(): { base: Vec3; radius: number; height: number }[] {
    return (this.pilot?.obstacles() ?? []).map((obstacle) => ({
      base: obstacle.base, radius: obstacle.radius, height: obstacle.height,
    }));
  }

  /** 在真实试点障碍与 walkAround 上做一次确定性的树干阻挡检查。 */
  ecologyPilotCollisionCheck(): {
    radius: number; startDistance: number; endDistance: number; blocked: boolean;
  } | null {
    const obstacles = this.pilot?.obstacles() ?? [];
    const tree = obstacles.find((obstacle) => obstacle.radius < 0.5) ?? obstacles[0];
    if (tree === undefined) return null;
    const up = normalize(tree.base);
    let tangent = cross(up, [0, 1, 0]);
    if (length(tangent) < 1e-6) tangent = cross(up, [1, 0, 0]);
    tangent = normalize(tangent);
    const distanceOf = (position: Vec3): number => {
      const offset = sub(position, tree.base);
      const radial = dot(offset, up);
      return Math.hypot(offset[0] - up[0] * radial, offset[1] - up[1] * radial, offset[2] - up[2] * radial);
    };
    const start = addScaled(add(tree.base, scale(up, 1.7)), tangent, tree.radius + 2);
    const end = walkAround(start, up, scale(tangent, -4), 1.7, obstacles);
    const startDistance = distanceOf(start);
    const endDistance = distanceOf(end);
    return { radius: tree.radius, startDistance, endDistance, blocked: endDistance >= tree.radius + 0.2 };
  }

  /**
   * 关闭试点：先摘掉地表材质变体，再释放植被与密度纹理。
   * 所有离开 0001 的路径都走这里，避免「切到非可登陆天体时试点仍活着」的泄漏。
   */
  private releaseEcologyPilot(): void {
    this.pilotMaterials?.setPilotDensity(null);
    this.pilotMaterials = null;
    this.pilot?.dispose();
    this.pilot = null;
    this.scatter.setPilotTint(false);
    this.scatter.invalidate();
  }

  /** 仅在 0001 上创建；区域、manifest 与旧散布互不推进对方的随机流。 */
  private createEcologyPilot(): void {
    if (this.pilot !== null) return;
    if (this.activeBodyId !== PILOT_MANIFEST.region.bodyId) return;
    const sampler = this.samplers.get(this.activeBodyId);
    if (sampler === undefined) return;
    const terrain = this.activeRuntime.terrain;
    this.pilot = new PilotEcology(this.scene, {
      shape: terrain.shape,
      seaLevel: terrain.seaLevel,
      source: terrain,
      groundKey: null,
      heightAt: (dir: Vec3) => sampler.heightAt(dir).height,
      ruleHeightAt: (dir: Vec3) => terrain.sampleHeight(dir),
      climateAt: (dir: Vec3, h: number) => terrain.sampleClimate(dir, h),
      woodlandAt: (dir: Vec3) => woodland(dir, equatorialRadius(terrain.shape)),
      densityScale: this.options.ecologyDensity,
    });
    this.pilotMaterials = this.activeRuntime.materials;
    // 与植被生成是同一个实例：同一份纹理、同一组 t1/t2，不存在第二份密度场。
    this.pilotMaterials.setPilotDensity(this.pilot.density);
    // Wave 2：仅试点开启时轻调旧树材质色相/明度；关闭/切天体时在 release 中恢复。
    this.scatter.setPilotTint(true);
  }

  setTime(t: number): void {
    const bounds=this.system.ephemeris?.timeRange;
    if (!Number.isFinite(t) || (bounds && (t<bounds[0] || t>bounds[1]))) throw RangeError('Time outside world range');
    this.simTime = t;
  }

  setClockRate(rate: number): void {
    if (!Number.isFinite(rate) || rate < 0) return;
    this.clockRate = rate;
  }

  setLoopPaused(paused: boolean): void {
    if (paused) this.stop();
    else this.start();
  }

  /** Select a reference frame for a fixed pose (debug only). */
  setActiveBody(id: string): boolean {
    const region=this.world.neighborhood;
    const body = region?.resolve(id) ?? this.system.bodies.find(b=>b.id === id);
    if (!body) return false;
    if (id !== this.activeBodyId) {
      this.terrainLoad.cancel();
      this.activeRuntime.setActive(false);
      // 不论新天体是否有运行时（恒星就没有），离开 0001 都必须释放试点与密度纹理。
      if (this.pilot !== null) this.releaseEcologyPilot();
    }
    this.framing = false;
    this.pendingRevisit = false;
    this.pendingRevisitMode = null;
    const last=region?.current;
    region?.anchor(id);
    if(region && region.current!==last) this.syncProxies();
    this.activeBodyId = id;
    this.pendingFirstDrawBodyId = body.landable ? id : null;
    const switchT0 = performance.now();
    this.prefetchSolarDemForBody(id);
    const parentBody = this.resolveParentBody(body);
    if (parentBody && parentBody.terrain && (parentBody.atmosphere || parentBody.id === this.system.planet.id)) {
      const parentProxy = this.proxies.get(parentBody.id);
      if (parentProxy) this.parentGlobe.request(parentBody, parentProxy);
    } else {
      this.parentGlobe.dispose();
    }
    if (!region && !this.cruise && id===this.system.bodies[this.targetIndex]?.id) {
      this.targetIndex=(this.targetIndex+1)%this.system.bodies.length;
    }
    // Only switch the worker pool on entry into a new landable body's frame.
    // Flying through another star's neighborhood needs no terrain resources.
    if(region && body.landable && !this.runtimes.has(id)) {
      const rtT0 = performance.now();
      const old=this.activeRuntime;
      const mode=old.materials.getMode();
      const rt=this.makeRuntime(body,this.world.surfaces.get(id)!,old);
      this.samplers.delete(old.body.id);
      this.runtimes.delete(old.body.id);
      old.dispose();
      this.runtimes.set(id,rt);
      this.samplers.set(id,new GroundSampler(rt.tiles,rt.terrain,body.radius));
      this.setDebugMode(mode);
      this.recordTransition('makeRuntime', id, performance.now() - rtT0, rt.materials === old.materials ? 'reused-pipeline' : 'new-pipeline');
    }
    this.recordTransition('setActiveBody', id, performance.now() - switchT0);
    if (body.kind === 'star' && this.cruise && this.cruise !== '抵达' && !this.options.manual && this.backend.actual === 'webgpu') {
      if (this.prewarmTimer !== null) window.clearTimeout(this.prewarmTimer);
      this.prewarmTimer = window.setTimeout(() => {
        this.prewarmTimer = null;
        this.prewarmCruisePipelines();
      }, 120);
    }
    if (this.runtimes.has(id)) {
      this.streamingBodyId = id;
      this.activeRuntime.setActive(true);
      if(region) {
        const tint=this.starSunColor;
        this.atmosphere.stellarTint.value.set(tint.r,tint.g,tint.b);
      }
      this.scatter.setSpinAxis(this.activeRuntime.spinAxis,body.surfaceStyle);
      if (this.pilot !== null && id !== PILOT_MANIFEST.region.bodyId) this.releaseEcologyPilot();
      if (this.options.ecologyPilot && this.pilot === null) this.createEcologyPilot();
    }
    this.planetEcology.reset();
    this.prevEcoReadyTrees = false;
    this.coralReef.reset();
    this.landmark.reset();
    this.marineLife.reset();
    this.aerialLife.reset();
    this.alienWorld.reset();
    this.summerMeadow.reset();
    this.weatherLayer.reset();
    this.planetaryRings.reset();
    this.scannerOverlay.clear();
    this.lastDiscoveredBiome = null;
    if (!this.options.manual) this.announceDiscovery('body:' + body.id, '抵达天体 · ' + body.name);
    this.flight.setBodyConfig(this.flightConfigFor(body));
    this.landingRefusal = null;
    this.debugBodyPin = id;
    return true;
  }

  cameraPosition(): Vec3 {
    return this.flight.position;
  }

  flightSnapshot(): FlightSnapshot {
    return this.flight.snapshot();
  }

  /** 活动天体固定系 → 系统惯性系。 */
  systemPositionAt(time: number): Vec3 {
    const body = this.activeBody;
    const state = this.system.bodyStateAt(body.id, time);
    const local = quatRotate(state.fixedRotation, this.flight.position);
    return [
      state.position[0] + local[0],
      state.position[1] + local[1],
      state.position[2] + local[2],
    ];
  }

  /**
   * 把视线转向某个天体（M3-A 跨天体 E2E 用）。
   *
   * 只改朝向，不改位置与速度——等价于玩家自己把视角转过去，
   * 因此不构成「传送」。位置仍然只能靠飞行推进。
   */
  aimAtBody(id: string): boolean {
    const target = this.system.bodies.find((b) => b.id === id);
    if (target === undefined) return false;
    const activeState = this.system.bodyStateAt(this.activeBodyId, this.simTime);
    const targetPos = this.system.bodyPositionAt(id, this.simTime);
    const relFixed = quatRotate(quatConjugate(activeState.fixedRotation), [
      targetPos[0] - activeState.position[0],
      targetPos[1] - activeState.position[1],
      targetPos[2] - activeState.position[2],
    ]);
    const p = this.flight.position;
    const toTarget = normalize([relFixed[0] - p[0], relFixed[1] - p[1], relFixed[2] - p[2]]);
    // up 取「当前径向」，再对视线正交化；若退化则退回到自转轴
    let radial = this.flight.position;
    if (length(radial) < 1) radial = [0, 1, 0];
    const radialN = normalize(radial);
    const d = radialN[0] * toTarget[0] + radialN[1] * toTarget[1] + radialN[2] * toTarget[2];
    let up = normalize([
      radialN[0] - toTarget[0] * d,
      radialN[1] - toTarget[1] * d,
      radialN[2] - toTarget[2] * d,
    ]);
    if (length(up) < 0.1) up = [0, 1, 0];
    this.flight.lookAt(toTarget, up);
    return true;
  }

  /** 到某天体的距离（活动天体固定系，米）。 */
  distanceToBody(id: string): number {
    const activeState = this.system.bodyStateAt(this.activeBodyId, this.simTime);
    const targetPos = this.system.bodyPositionAt(id, this.simTime);
    const relFixed = quatRotate(quatConjugate(activeState.fixedRotation), [
      targetPos[0] - activeState.position[0],
      targetPos[1] - activeState.position[1],
      targetPos[2] - activeState.position[2],
    ]);
    const p = this.flight.position;
    return Math.hypot(relFixed[0] - p[0], relFixed[1] - p[1], relFixed[2] - p[2]);
  }

  debugTree(): unknown {
    return this.tiles.debugTree();
  }

  debugRenderSet(): { key: string; level: number; distance: number; minH: number; maxH: number }[] {
    const cam = this.flight.position;
    const out: { key: string; level: number; distance: number; minH: number; maxH: number }[] = [];
    for (const key of this.tiles.renderKeys()) {
      const mesh = this.tiles.getMesh(key);
      if (mesh === undefined) continue;
      const d = length([
        mesh.center[0] - cam[0],
        mesh.center[1] - cam[1],
        mesh.center[2] - cam[2],
      ]);
      out.push({
        key,
        level: Number(key.split('/')[1] ?? -1),
        distance: Math.round(d),
        minH: Math.round(mesh.minHeight),
        maxH: Math.round(mesh.maxHeight),
      });
    }
    out.sort((a, b) => a.distance - b.distance);
    return out;
  }

  private terrainProbe(): TerrainProbe {
    return new TerrainProbe({
      tiles:this.tiles, terrain:this.terrain, position:this.flight.position, orientation:this.flight.orientation,
      width:this.canvas.width, height:this.canvas.height, fovYRad:this.camera.getEffectiveFOV()*Math.PI/180,
      near:this.camera.near, far:this.camera.far,
      enabled:this.options.features.terrain && this.activeBody.landable,
    });
  }

  debugCoverage(cols = 48, rows = 27) { return this.terrainProbe().coverage(cols,rows); }
  debugGround() { return this.terrainProbe().ground(); }
  debugRay(x: number, y: number) { return this.terrainProbe().ray(x,y); }

  debugShadowState(): {
    rendererEnabled: boolean;
    lightCastShadow: boolean;
    meshCastShadow: boolean;
    meshReceiveShadow: boolean;
    lightPosition: [number, number, number];
    targetPosition: [number, number, number];
    cameraNear: number;
    cameraFar: number;
    cameraSize: number;
    renderTiles: number;
  } {
    const cam = this.sun.shadow.camera;
    let meshCast = false;
    let meshReceive = false;
    for (const res of this.gpuTiles.values()) {
      if (res.mesh.castShadow) meshCast = true;
      if (res.mesh.receiveShadow) meshReceive = true;
      if (meshCast && meshReceive) break;
    }
    return {
      rendererEnabled: this.renderer.shadowMap.enabled,
      lightCastShadow: this.sun.castShadow,
      meshCastShadow: meshCast,
      meshReceiveShadow: meshReceive,
      lightPosition: [this.sun.position.x, this.sun.position.y, this.sun.position.z],
      targetPosition: [
        this.sun.target.position.x,
        this.sun.target.position.y,
        this.sun.target.position.z,
      ],
      cameraNear: cam.near,
      cameraFar: cam.far,
      cameraSize: cam.right - cam.left,
      renderTiles: this.tiles.stats().renderTiles,
    };
  }

  /** Includes GPU buffers of a staged replacement during a terrain refresh plus ecology GLB stores. */
  totalGpuBytes(): number {
    let sum = this.parentGlobe.bytes + this.approachGlobes.bytes + (this.terrainLoad.candidate?.gpuBytes ?? 0) + this.scatter.instanceBytes + (this.stars.instanceBytes ?? 0);
    for (const rt of this.runtimes.values()) sum += rt.gpuBytes;
    sum += this.planetEcology.diagnostics().store.residentBytes;
    sum += this.coralReef.diagnostics().store.residentBytes;
    sum += this.landmark.diagnostics().store.residentBytes;
    sum += this.marineLife.diagnostics().store.residentBytes;
    sum += this.aerialLife.diagnostics().store.residentBytes;
    sum += this.alienWorld.diagnostics().store.residentBytes;
    const smDiag = this.summerMeadow.diagnostics();
    sum += smDiag.skinnedStore.residentBytes + smDiag.staticStore.residentBytes;
    return sum;
  }

  /** A narrow optional pixel margin for inspection, independent of navigation. */
  private sightline(forward:Vec3, altitude:number, tolerance=0):AppState['sight'] {
    const active=this.activeBody;
    if (active.landable && this.materials.submerged) return [];
    const hits=[];
    for (const body of this.localBodies) {
      const mesh=this.proxies.get(body.id)!;
      const local=body.id===active.id;
      const distance=local ? length(this.flight.position) : this.distanceToBody(body.id);
      let center:Vec3, radius:number, ray=forward;
      let marker=false;
      const spot=this.lights.get(body.id)?.mesh.visible;
      if (mesh.visible || spot || (!local && this.options.features.proxies && mesh.scale.x>0)) {
        center=mesh.position.toArray();
        marker=body.radius*this.focalPixels/distance<1.5;
        if(marker && this.contrast<0.1 && body.kind!=='star') continue;
        radius=marker ? length(center)*3/this.focalPixels : mesh.scale.x;
      } else if (local && active.landable && this.options.features.terrain) {
        center=negate(this.flight.position);
        radius=active.radius;
        const shape=this.terrain.shape;
        if (shape.kind==='oblate') {
          center[1]*=shape.a/shape.b;
          ray=normalize([forward[0],forward[1]*shape.a/shape.b,forward[2]]);
        }
      } else continue;
      if (tolerance && marker && !mesh.visible && !spot) continue;
      const padding=tolerance ? length(center)*tolerance/this.focalPixels : 0;
      const miss=length(cross(center,ray))-radius;
      if (dot(center,ray)<=0 || miss>padding) continue;
      // Keep the ground out of the flight HUD, but never identify a planet behind it.
      if (local && active.landable && altitude<(tolerance?50:Math.max(20000,active.atmosphere?.height ?? 0))) return [];
      hits.push({id:body.id,name:body.name,distance,marker,exact:miss<=0});
    }
    hits.sort((a,b)=>Number(b.exact)-Number(a.exact) || a.distance-b.distance);
    if(tolerance)return hits;
    const resolved=hits.find(hit=>!hit.marker);
    return resolved ? [resolved] : hits;
  }

  private buildCodexContext(photoKind: 'ambient' | 'closeup'): CodexObservationContext {
    const fwd = quatRotate(this.flight.orientation, [0, 0, -1]);
    const up = quatRotate(this.flight.orientation, [0, 1, 0]);
    const region = this.world.neighborhood;
    return {
      bodyId: this.activeBody.id,
      ...(region ? { starId: region.current.id, seed: region.seed } : {}),
      position: [this.flight.position[0], this.flight.position[1], this.flight.position[2]],
      forward: [fwd[0], fwd[1], fwd[2]],
      up: [up[0], up[1], up[2]],
      simTime: this.simTime,
      flightMode: this.flight.mode,
      zoom: this.camera.zoom,
      fovDeg: this.camera.fov,
      photoKind,
    };
  }

  private inspectNearbySubject(): AppState['inspection'] {
    if (!this.activeBody.landable) return null;
    const agl = this.flight.snapshot().altitudeAboveGround;
    if (agl > 160) return null;
    const detailed = this.gatherNearbySpeciesDetailed();
    if (detailed.length === 0) return null;
    const w = Math.max(1, this.canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1920));
    const h = Math.max(1, this.canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 1080));
    this.camera.quaternion.set(
      this.flight.orientation[0],
      this.flight.orientation[1],
      this.flight.orientation[2],
      this.flight.orientation[3],
    );
    this.camera.position.set(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.camera.updateProjectionMatrix();
    this.tmpViewProj.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const camPos = this.flight.position;
    let best: { item: AppState['inspection']; score: number } | null = null;
    const seen = new Set<string>();
    for (const sample of detailed) {
      if (sample.worldPos === undefined || seen.has(sample.id)) continue;
      seen.add(sample.id);
      const entry = FULL_CODEX_BY_ID.get(sample.id);
      if (!entry) continue;
      if (sample.distance > Math.min(entry.scanRadius * 1.35, 160)) continue;
      const proj = projectWorldToScreen(sample.worldPos, camPos, this.tmpViewProj, w, h);
      if (!proj.inFront) continue;
      const distPx = Math.hypot(proj.screenX - w * 0.5, proj.screenY - h * 0.5);
      if (distPx > 88) continue;
      const score = distPx + sample.distance * 0.12;
      if (!best || score < best.score) {
        const rec = this.codex.getRecord(entry.id);
        const trait = entry.summary.split(/[。；]/)[0]?.slice(0, 32) ?? '';
        best = {
          score,
          item: {
            kind: 'subject',
            name: entry.label,
            targetId: entry.id,
            distance: sample.distance,
            x: Math.max(0.08, Math.min(0.92, proj.screenX / w)),
            y: Math.max(0.1, Math.min(0.88, proj.screenY / h)),
            remote: false,
            ...(trait ? { trait } : {}),
            unlocked: rec !== undefined,
            hasCloseup: rec?.photoKind === 'closeup',
          },
        };
      }
    }
    return best?.item ?? null;
  }

  private captureSubjectCloseup(entryId: string): boolean {
    const entry = FULL_CODEX_BY_ID.get(entryId);
    if (!entry) return false;
    let thumb: string | undefined;
    if (!this.options.manual) {
      this.renderFrame();
      thumb = captureCanvasCloseupThumbnail(this.canvas) ?? undefined;
    }
    const res = this.codex.recordCloseup(
      entry.id,
      this.activeBody.name,
      thumb,
      this.buildCodexContext('closeup'),
    );
    if (!res) return false;
    this.codexModal.syncBadge(true);
    this.soundscape.playShutter();
    if (!this.options.manual) {
      this.showToast(
        res.isNew
          ? `精察特写 · 新收录「${res.entry.label}」与发现地坐标（按 U 回访）`
          : `精察特写 · 已更新「${res.entry.label}」特写与发现地坐标`,
      );
    }
    return true;
  }

  private beginRevisitPose(
    bodyId: string,
    rawPos: readonly [number, number, number],
    rawFwd: readonly [number, number, number],
    rawUp: readonly [number, number, number],
    opts: {
      readonly flightMode?: FlightMode;
      readonly zoom?: number;
      readonly fovDeg?: number;
      readonly simTime?: number;
      readonly sunElevationDeg?: number;
      readonly weatherMode?: WeatherOverride;
      readonly relief?: 'impacts/1' | 'impacts/2' | 'ice-rifts/1';
      readonly titleToast: string;
      readonly missingToast: string;
    },
  ): boolean {
    this.cruise = null;
    this.drive = false;
    if (!this.setActiveBody(bodyId)) {
      this.showToast(opts.missingToast);
      return false;
    }
    this.activePreset = null;
    const saved: Vec3 = [rawPos[0], rawPos[1], rawPos[2]];
    const params = this.activeBody.terrain;
    const position = params?.relief === 'impacts/2' && opts.relief !== 'impacts/2'
      ? alignLegacyMoonView(saved, this.terrain, params)
      : saved;
    const nearSurface = this.activeBody.landable &&
      surfaceCoordinates(this.terrain.shape, position).height < this.terrain.metadata.maxHeight;
    // 先以 fly 安全驻留，待脚下精确叶子瓦片 ready 后再安全恢复步行/游泳/飞行并放行前景生态挂载
    this.framing = nearSurface;
    this.pendingRevisit = nearSurface;
    this.pendingRevisitMode = nearSurface ? (opts.flightMode ?? null) : null;
    this.flight.setPose(
      position,
      [rawFwd[0], rawFwd[1], rawFwd[2]],
      [rawUp[0], rawUp[1], rawUp[2]],
      'fly',
    );
    this.camera.zoom = this.magnification = opts.zoom ?? 1;
    if (opts.fovDeg !== undefined) {
      this.baseFov = opts.fovDeg;
      this.camera.fov = opts.fovDeg;
    }
    this.camera.updateProjectionMatrix();
    if (opts.weatherMode !== undefined) {
      this.weatherLayer.setOverride(opts.weatherMode);
    }
    if (opts.simTime !== undefined) this.setPhotoTimeOffset(opts.simTime, 0);
    else if (opts.sunElevationDeg !== undefined) this.setPhotoSunElevation(opts.sunElevationDeg);
    this.showToast(opts.titleToast);
    return true;
  }

  private revisitCodexRecord(rec: Readonly<CodexDiscoveryRecord>, label: string): void {
    const region = this.world.neighborhood;
    if (rec.firstSeed !== undefined && region && rec.firstSeed !== region.seed) {
      this.showToast(`图鉴回访 · 该发现记录于种子 ${rec.firstSeed}（当前种子 ${region.seed}）`);
      return;
    }
    if (!rec.firstBodyId || !rec.firstPosition || !rec.firstForward || !rec.firstUp) {
      this.showToast(`图鉴回访 · 「${label}」暂无精确坐标记录`);
      return;
    }
    this.beginRevisitPose(rec.firstBodyId, rec.firstPosition, rec.firstForward, rec.firstUp, {
      ...(rec.firstFlightMode !== undefined ? { flightMode: rec.firstFlightMode } : {}),
      zoom: rec.firstZoom ?? 1,
      ...(rec.firstFovDeg !== undefined ? { fovDeg: rec.firstFovDeg } : {}),
      ...(rec.firstSimTime !== undefined ? { simTime: rec.firstSimTime } : {}),
      titleToast: `图鉴回访 · 已抵达「${label}」发现地`,
      missingToast: `图鉴回访 · 无法解析天体 ${rec.firstBody}`,
    });
  }

  private inspect(forward:Vec3,sector:AppState['sector']):AppState['inspection'] {
    const subject = this.inspectNearbySubject();
    if (subject) return subject;
    // The current system takes over when a star switches from the sky
    // catalogue to a physical disc. The same hit drives both HUD and X.
    const local=this.sightline(forward,this.flight.snapshot().altitudeAboveGround,6)[0];
    if(local) return {kind:'body',name:local.name,targetId:local.id,distance:local.distance,x:0.5,y:0.5,remote:false};
    const f=sector?.focus;
    if(!f || Math.hypot((f.x-0.5)*this.canvas.clientWidth,(f.y-0.5)*this.canvas.clientHeight)>9)return null;
    return {kind:'body',name:f.name+'  '+f.kelvin+' K',targetId:this.world.neighborhood?.defaultTargetFor(f.id) ?? (f.id+':b'),distance:f.distance,x:f.x,y:f.y,remote:true};
  }

  state(): AppState {
    const fwd = quatRotate(this.flight.orientation, [0, 0, -1]);
    const body = this.activeBody;
    const R = body.radius;
    const location = body.landable ? surfaceCoordinates(this.terrain.shape,this.flight.position)
      : {dir:normalize(this.flight.position), height:length(this.flight.position)-R};
    const f = this.flight.snapshot();
    const cell = f.groundLevel < 0 ? 0 : Math.PI * R / (2 ** (f.groundLevel + 1) * this.options.gridSize);
    const sample = body.landable ? this.terrain.queryHeight(location.dir,cell) : null;
    const stage = this.terrainLoad.candidate?.stats();
    const sorted = Array.from(this.frameTimes.subarray(0, this.frameTimeCount)).sort(
      (a, b) => a - b,
    );
    const pick = (q: number): number =>
      sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
    const systemPos = this.systemPositionAt(this.simTime);
    const sector=this.sectorState(systemPos,fwd);
    let nearestOther: { id: string; distance: number } | null = null;
    for (const other of this.system.bodies) {
      if (other.id === body.id) continue;
      const p = this.system.bodyPositionAt(other.id, this.simTime);
      const d = Math.hypot(
        systemPos[0] - p[0],
        systemPos[1] - p[1],
        systemPos[2] - p[2],
      );
      if (nearestOther === null || d < nearestOther.distance) {
        nearestOther = { id: other.id, distance: d };
      }
    }
    return {
      frame: this.frame,
      simTime: this.simTime,
      utc:this.system.ephemeris ? new Date(this.system.ephemeris.epochMs+this.simTime*1000).toISOString() : null,
      clockRate:this.clockRate,
      mouseMode:this.input.mouseMode,
      cruise:this.cruise,
      target:{id:this.targetBody.id,name:this.targetBody.name,distance:this.distanceToBody(this.targetBody.id)},
      sector,
      inspection:this.input.inspecting ? this.inspect(fwd,sector) : null,
      sight:this.sightline(fwd,location.height),
      activeBodyId: body.id,
      bodyName: body.name,
      biomeLabel: this.planetEcology.root.visible && this.planetEcology.currentBiome !== null
        ? BIOME_LABELS[this.planetEcology.currentBiome]
        : null,
      landable: body.landable,
      landingRefusal: this.landingRefusal,
      sunElevationDeg: this.sunElevationDeg,
      backend: this.backend,
      cameraPos: f.position,
      cameraUp: quatRotate(f.orientation, [0, 1, 0]),
      forward: fwd,
      altitude: location.height,
      locationNormal: location.dir,
      surface: sample ? {
        shape:this.terrain.shape, identity:this.terrain.identity, source:sample.source,
        provenance:sample.provenance,
        missingRegion:this.world.regions.has(body.id) && this.activeRuntime.descriptor.kind==='procedural',
        observedWeight:sample.contributors.reduce((n,c)=>n+(c.provenance==='observed'?c.weight:0),0),
        rasterWeight:sample.rasterWeight, loading:this.terrainLoad.loading,
        generation:this.terrainLoad.generation, loadError:this.terrainLoad.error,
        stagingBytes:stage ? stage.cacheBytes + stage.rasterBytes : 0,
      } : null,
      speed: f.speed,
      mode: f.mode,
      water: f.water,
      marine: this.materials.ocean?.habitat.group.visible ? this.materials.ocean.habitat.counts() : null,
      grounded: f.grounded,
      altitudeAboveGround: f.altitudeAboveGround,
      groundHeight: f.groundHeight,
      groundKey: f.groundKey,
      groundLevel: f.groundLevel,
      near: this.camera.near,
      far: this.camera.far,
      renderSize: [this.canvas.width, this.canvas.height],
      pixelRatio: this.renderer.getPixelRatio(),
      tiles: body.landable ? this.tiles.stats() : {
        ...this.tiles.stats(), renderTiles:0, residentTiles:0, desiredLeaves:0, complete:false,
      },
      gpuBytes: this.totalGpuBytes(),
      memory: {
        textures: this.renderer.info.memory.textures,
        texturesSize: this.renderer.info.memory.texturesSize,
        geometries: this.renderer.info.memory.geometries,
        programs: this.renderer.info.memory.programs,
        total: this.renderer.info.memory.total,
      },
      drawCalls: this.lastDrawCalls,
      triangles: this.lastTriangles,
      gpuFrameMs: this.gpuFrameMs,
      scatterMs: this.scatterMs,
      frameTimeMs: {
        p50: pick(0.5),
        p95: pick(0.95),
        p99: pick(0.99),
        max: sorted.length === 0 ? 0 : sorted[sorted.length - 1]!,
        samples: sorted.length,
      },
      debugMode: this.materials.getMode(),
      errors: this.errors,
      systemPosition: systemPos,
      systemOrigin:this.world.neighborhood?.origin() ?? [0,0,0],
      nearestOtherBody: nearestOther,
    };
  }

  async waitForTiles(maxMs = 20_000, quietFrames = 20): Promise<boolean> {
    if (!this.activeBody.landable) return false;
    const start = performance.now();
    let last = -1;
    let stable = 0;
    while (performance.now() - start < maxMs) {
      this.tick(0, false);
      const {renderTiles:n, complete, fatalError} = this.tiles.stats();
      if (fatalError) throw new Error(fatalError);
      if (n === last && n > 0 && complete && !this.terrainLoad.loading) {
        stable++;
        if (stable >= quietFrames) return true;
      } else {
        stable = 0;
      }
      last = n;
      await new Promise<void>((r) => setTimeout(r, 50));
    }
    return false;
  }

  resetFrameTimes(): void {
    this.frameTimeCount = 0;
    this.frameTimeCursor = 0;
  }

  readback(): { mean: number; darkFraction: number; samples: number } {
    this.renderFrame();
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 54;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (ctx === null) return { mean: -1, darkFraction: 1, samples: 0 };
    ctx.drawImage(this.canvas, 0, 0, c.width, c.height);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    let dark = 0;
    const n = c.width * c.height;
    for (let i = 0; i < n; i++) {
      const lum = (data[i * 4]! * 0.2126 + data[i * 4 + 1]! * 0.7152 + data[i * 4 + 2]! * 0.0722) / 255;
      sum += lum;
      if (lum < 0.01) dark++;
    }
    return { mean: sum / n, darkFraction: dark / n, samples: n };
  }

  analyzeFrame(sampleWidth = 160): FrameStats {
    this.renderFrame();
    const w = sampleWidth;
    const h = Math.max(1, Math.round((sampleWidth * this.canvas.height) / Math.max(1, this.canvas.width)));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (ctx === null) {
      return {
        width: 0, height: 0, meanRGB: [0, 0, 0],
        lumP01: 0, lumP50: 0, lumP99: 0,
        blownFraction: 1, crushedFraction: 1, saturatedFraction: 1, redDominantFraction: 1,
        regions: [], grid: [],
      };
    }
    ctx.drawImage(this.canvas, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const n = w * h;
    const lums = new Float64Array(n);
    const grid: number[] = [];
    let sr = 0, sg = 0, sb = 0;
    let blown = 0, crushed = 0, saturated = 0, redDom = 0;
    for (let i = 0; i < n; i++) {
      const r = data[i * 4]!;
      const g = data[i * 4 + 1]!;
      const b = data[i * 4 + 2]!;
      sr += r; sg += g; sb += b;
      const lum = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255;
      lums[i] = lum;
      if (lum > 0.97) blown++;
      if (lum < 0.02) crushed++;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      if (mx - mn > 60) saturated++;
      if (r > 70 && r > g + 45 && r > b + 45) redDom++;
      grid.push(r, g, b);
    }
    const sorted = Array.from(lums).sort((a, b) => a - b);
    const q = (p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
    const regions: FrameRegion[] = [];
    for (let band = 0; band < 3; band++) {
      let count = 0, rr = 0, rg = 0, rb = 0, bl = 0, cr = 0;
      for (let y = 0; y < h; y++) {
        if (Math.min(2, Math.floor((y / h) * 3)) !== band) continue;
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const r = grid[i * 3]!, g = grid[i * 3 + 1]!, b = grid[i * 3 + 2]!;
          rr += r; rg += g; rb += b; count++;
          if (lums[i]! > 0.97) bl++;
          if (lums[i]! < 0.02) cr++;
        }
      }
      regions.push({
        band,
        meanRGB: count > 0 ? [rr / count, rg / count, rb / count] : [0, 0, 0],
        blownFraction: count > 0 ? bl / count : 1,
        crushedFraction: count > 0 ? cr / count : 1,
      });
    }
    return {
      width: w, height: h,
      meanRGB: [sr / n, sg / n, sb / n],
      lumP01: q(0.01), lumP50: q(0.5), lumP99: q(0.99),
      blownFraction: blown / n,
      crushedFraction: crushed / n,
      saturatedFraction: saturated / n,
      redDominantFraction: redDom / n,
      regions, grid,
    };
  }

  /** 散布物实例数（诊断：草/岩/树）。 */
  scatterCounts(): {
    midTrees:number; midRocks:number; groves:number; patches:number; pending:number;
    grass: number; rock: number; tree: number; visible: boolean;
    cells: number; near: number; typed: number; aboveWater: number;
    firstDist: number; firstDy: number; camHeight: number;
  } {
    return {
      visible: this.scatter.grass.visible,
      ...this.scatter.stats(), ...this.scatter.distant.stats(),
    };
  }

  readPixels(points: readonly (readonly [number, number])[]): (readonly [number, number, number])[] {
    this.renderFrame();
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (ctx === null) return points.map(() => [0, 0, 0]);
    ctx.drawImage(this.canvas, 0, 0);
    return points.map(([x, y]) => {
      const d = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
      return [d[0]!, d[1]!, d[2]!] as const;
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onDebugKey);
    document.body.removeAttribute('data-immersive');
    this.directory?.dispose();
    this.galaxyMap?.dispose();
    this.world.neighborhood?.cluster.dispose();
    this.parentGlobe.dispose();
    this.approachGlobes.dispose();
    this.input.unbind(this.canvas);
    this.terrainLoad.dispose();
    for (const mesh of this.proxies.values()) {
      disposeProxy(mesh);
    }
    this.proxies.clear();
    for(const light of this.lights.values()) light.dispose();
    this.lights.clear();
    for (const rt of this.runtimes.values()) rt.dispose();
    this.runtimes.clear();
    this.samplers.clear();
    this.sunShadow.dispose();
    if (this.pilotSnapTimer !== null) {
      window.clearTimeout(this.pilotSnapTimer);
      this.pilotSnapTimer = null;
    }
    if (this.solarPrefetchTimer !== null) {
      window.clearTimeout(this.solarPrefetchTimer);
      this.solarPrefetchTimer = null;
    }
    if (this.prewarmTimer !== null) {
      window.clearTimeout(this.prewarmTimer);
      this.prewarmTimer = null;
    }
    if (this.proxyPrewarmTimer !== null) {
      window.clearTimeout(this.proxyPrewarmTimer);
      this.proxyPrewarmTimer = null;
    }
    this.releaseEcologyPilot();
    this.scatter.dispose();
    this.planetEcology.dispose();
    this.coralReef.dispose();
    this.landmark.dispose();
    this.marineLife.dispose();
    this.aerialLife.dispose();
    this.alienWorld.dispose();
    this.summerMeadow.dispose();
    this.weatherLayer.dispose();
    this.planetaryRings.dispose();
    this.scannerOverlay.dispose();
    this.codexModal.dispose();
    this.photoMode.dispose();
    this.bookmarkModal.dispose();
    this.settingsModal.dispose();
    this.soundscape.dispose();
    if (this.discoveryTimer !== null) { window.clearTimeout(this.discoveryTimer); this.discoveryTimer = null; }
    this.stars.dispose();
    this.lunarSky.dispose();
    this.postProcess.dispose();
    disposeStylizedLighting();
    if (this.unlockAudioHandler !== null) {
      this.canvas.removeEventListener('pointerdown', this.unlockAudioHandler);
      window.removeEventListener('keydown', this.unlockAudioHandler);
      this.unlockAudioHandler = null;
    }
    this.renderer.dispose();
  }
  // ───────────────────────── 内部 ─────────────────────────

  /**
   * 切换到新的活动天体（M3-A.5）。
   *
   * 位置连续性是本方法的核心：先把当前位置换算到系统惯性系，
   * 再换算到新天体的固定系。相机在新旧固定系中的**物理位置相同**，
   * 因此玩家不会感到传送。
   *
   * 速度同时补偿行星公转和转动参考系的牵连速度。
   */
  private maybeSwitchBody(systemPos: Vec3): void {
    const nextId = this.system.activeBodyAt(systemPos, this.simTime, 'nearest', this.activeBodyId);
    if (nextId === this.activeBodyId) {
      if (this.debugBodyPin === this.activeBodyId) this.debugBodyPin = null;
      return;
    }
    // 固定位姿调试：setActiveBody 已显式指定新参考系，但调用方的下一次 setCameraPose 尚未到达。
    // 不把一个中间 rAF 当成玩家飞行而自动切回旧天体。
    if (this.debugBodyPin !== null && nextId !== this.debugBodyPin) return;
    const prevState = this.system.bodyStateAt(this.activeBodyId, this.simTime);
    const nextState = this.system.bodyStateAt(nextId, this.simTime);

    const motion = reframeMotion(this.flight,prevState,nextState,this.clockRate);
    const msbT0 = performance.now();
    if(!this.setActiveBody(nextId)) throw Error('Unresolved reference frame '+nextId);
    this.recordTransition('maybeSwitchBody', nextId, performance.now() - msbT0);
    this.flight.setMotion(motion);
    this.debugBodyPin = null;
    this.landingRefusal = null;
  }

  /** Same angular projection for every reference frame, including the primary. */
  private updateProxies(cameraPos: Vec3, activeFixedRotation: Quat, dt = 0): void {
    const active=this.activeBody;
    const show=this.options.features.proxies && !(active.landable && this.materials.submerged);
    const origin=this.system.bodyPositionAt(active.id,this.simTime);
    const inverse=quatConjugate(activeFixedRotation);
    const star=this.system.star;
    const sunPos=this.system.bodyPositionAt(star.id,this.simTime);
    let ringDrawn = false;
    const activeRingSpec = resolveRingSpecForBody(active);
    if (activeRingSpec !== null && show) {
      const sunDirFixed = normalize(quatRotate(inverse, sub(sunPos, origin)));
      this.planetaryRings.update(cameraPos, [0, 0, 0], active.radius, sunDirFixed, activeRingSpec, dt, {
        visibilityScale: 1,
        stellarTint: [this.starSunColor.r, this.starSunColor.g, this.starSunColor.b],
      });
      ringDrawn = true;
    }
    let bestProxyRing: {
      body: BodyDefinition;
      spec: NonNullable<ReturnType<typeof resolveRingSpecForBody>>;
      dist: number;
      renderCenter: Vec3;
      center: Vec3;
      apparentScale: number;
      ringNormal: Vec3;
      sunDirFixed: Vec3;
    } | null = null;
    const activeParentId = this.resolveParentBody(active)?.id;
    const starTint: readonly [number, number, number] = [this.starSunColor.r, this.starSunColor.g, this.starSunColor.b];
    const terrainReady = active.landable && this.tiles.rootsReady() && this.tiles.renderKeys().length > 0;
    for(const body of this.localBodies) {
      const mesh=this.proxies.get(body.id)!;
      const light=this.lights.get(body.id)!;
      mesh.visible=light.mesh.visible=false;
      mesh.scale.setScalar(0);
      const local=body.id===active.id;
      if(!show || (local && terrainReady)) continue;
      const pos=local ? origin : this.system.bodyPositionAt(body.id,this.simTime);
      const center=sub(quatRotate(inverse,sub(pos,origin)),cameraPos);
      const dist=length(center);
      if(dist<=0 || (this.world.neighborhood && dist>=0.001*LY)) continue;
      const disc=apparentDisc(body.radius,dist,this.camera.far,this.focalPixels);
      mesh.position.set(...center).multiplyScalar(disc.depth/dist);
      const bodyShape = this.world.surfaces.get(body.id)?.shape;
      if (bodyShape && bodyShape.kind === 'oblate') {
        mesh.scale.set(disc.scale, disc.scale * (bodyShape.b / bodyShape.a), disc.scale);
      } else {
        mesh.scale.setScalar(disc.scale);
      }
      if(local) mesh.quaternion.identity();
      else mesh.quaternion.set(...quatMultiply(inverse,this.system.bodyStateAt(body.id,this.simTime).fixedRotation));
      const stellar=body.kind==='star';
      const toSun=quatRotate(inverse,sub(sunPos,pos));
      light.toSun.set(...normalize(toSun));
      // The physical disc takes over from the detector spot as it resolves.
      // Do not let a tiny triangle win an opaque depth sample in daylight.
      const fade=this.world.neighborhood ? localLightWeight(dist) : 1;
      const threshold=stellar ? 0.65 : 0.7+0.7*(1-this.contrast);
      mesh.visible=disc.pixels>=threshold && fade>0;
      if (mesh.visible && body.landable && body.terrain && body.id !== activeParentId &&
          (local || disc.pixels >= 4 || body.id === this.system.bodies[this.targetIndex]?.id)) {
        this.approachGlobes.request(body, mesh);
      }
      if(mesh.visible && mesh instanceof StellarDisc) mesh.updateDisc(disc.pixels,this.simTime);
      else if(mesh.visible && !(mesh instanceof StellarDisc)) updatePlanetProxy(mesh,disc.pixels,this.simTime,starTint);
      if (mesh.visible && body.kind === 'gasgiant') setRingShadow(mesh, local && ringDrawn);
      if (!ringDrawn && !local && mesh.visible) {
        const spec = resolveRingSpecForBody(body);
        if (spec !== null && (bestProxyRing === null || dist < bestProxyRing.dist)) {
          const rot = quatMultiply(inverse, this.system.bodyStateAt(body.id, this.simTime).fixedRotation);
          bestProxyRing = {
            body,
            spec,
            dist,
            center,
            renderCenter: [mesh.position.x, mesh.position.y, mesh.position.z],
            apparentScale: disc.scale / body.radius,
            ringNormal: normalize(quatRotate(rot, [0, 1, 0])),
            sunDirFixed: normalize(toSun),
          };
        }
      }
      if(disc.pixels>=1.5) continue;
      const phase=stellar ? 1 : reflectedPhase(-dot(normalize(toSun),normalize(center)));
      const irradiation=(star.radius/Math.max(1,length(toSun))/0.00465)**2;
      const flux=stellar ? 2.1 : Math.min(1.2,disc.pixels**2*irradiation*phase*3)*this.contrast;
      const value=flux*fade*Math.min(1,(1.5-disc.pixels)/0.9);
      if(value>0.001) {
        light.energy.value=value;
        light.mesh.position.copy(mesh.position);
        light.mesh.visible=true;
      }
    }
    if (!ringDrawn) {
      if (bestProxyRing !== null) {
        setRingShadow(this.proxies.get(bestProxyRing.body.id)!, true);
        // Both inputs are in the same camera-relative frame. Proximity
        // must use the real centre even when visual depth was compressed.
        this.planetaryRings.update(
          [0, 0, 0],
          bestProxyRing.center,
          bestProxyRing.body.radius,
          bestProxyRing.sunDirFixed,
          bestProxyRing.spec,
          dt,
          {
            ringNormal: bestProxyRing.ringNormal,
            renderCenter: bestProxyRing.renderCenter,
            apparentScale: bestProxyRing.apparentScale,
            visibilityScale: show ? 1 : 0,
            stellarTint: [this.starSunColor.r, this.starSunColor.g, this.starSunColor.b],
          },
        );
      } else {
        this.planetaryRings.update(cameraPos, [0, 0, 0], active.radius, [1, 0, 0], null, dt);
      }
    }
  }

  private lodCamera(position: Vec3) {
    const fovYRad = this.camera.getEffectiveFOV()*Math.PI/180;
    const frustum = buildFrustum({
      position,
      forward:quatRotate(this.flight.orientation,[0,0,-1]),
      right:quatRotate(this.flight.orientation,[1,0,0]),
      up:quatRotate(this.flight.orientation,[0,1,0]),
      fovYRad, aspect:this.camera.aspect, near:this.camera.near, far:this.camera.far,
    });
    return {position, fovYRad, viewportHeightPx:this.canvas.height, frustum};
  }

  private clusterBoundaryVelocityConstraint(): ((velocity: Vec3) => Vec3) | undefined {
    const region=this.world.neighborhood;
    if(!region||!isClusterStar(region.current)||this.activeBody.kind!=='star'||this.flight.mode!=='fly')return;
    const time=this.simTime,state=this.system.bodyStateAt(this.activeBodyId,time);
    const point=region.clusterObserver(this.systemPositionAt(time));
    const inverse=quatConjugate(state.fixedRotation);
    return velocity=>{
      const inertial=quatRotate(state.fixedRotation,velocity);
      const limited=limitClusterVelocity(point,scale(inertial,1/LY));
      return quatRotate(inverse,scale(limited,LY));
    };
  }

  private guidance():Vec3 | undefined {
    if (!this.cruise || this.cruise==='抵达' || this.flight.mode!=='fly') return;
    const target=this.targetBody;
    const local=target.id===this.activeBodyId;
    const state=this.system.bodyStateAt(this.activeBodyId,this.simTime);
    const center=quatRotate(quatConjugate(state.fixedRotation),
      sub(this.system.bodyPositionAt(target.id,this.simTime),state.position));
    const {direction,velocity,phase}=guide(this.flight.position,this.activeBody.radius,
      sub(center,this.flight.position),target.radius,local,this.flight.snapshot().altitudeAboveGround);
    this.cruise=phase;
    let up=quatRotate(this.flight.orientation,[0,1,0]);
    if (length(cross(up,direction))<1e-4) up=quatRotate(this.flight.orientation,[1,0,0]);
    this.flight.lookAt(direction,up);
    // Give the pilot time to observe and interrupt the crossing. Leave the
    // existing acceleration and braking ramps intact at both ends.
    const cap=Math.max(22000,this.routeLength/LY/65)*LY;
    if(this.routeLength>120000*LY && length(velocity)>cap)return scale(direction,cap);
    return velocity;
  }

  private tick(dt: number, render = true): void {
    if(this.galaxyMap?.isOpen || this.codexModal.isOpen || this.bookmarkModal.isOpen || this.settingsModal.isOpen){this.input.consume(dt);return;}
    this.frame++;
    this.simTime += dt * this.clockRate;
    const bounds=this.system.ephemeris?.timeRange;
    if (bounds && (this.simTime<bounds[0] || this.simTime>bounds[1])) {
      this.simTime=Math.max(bounds[0],Math.min(bounds[1],this.simTime));
      this.clockRate=0;
    }

    const tickT0 = performance.now();
    let tileUpdateMs = 0;
    let renderMs = 0;
    const keys = this.input.consume(dt);
    const { mouseYawRad, mousePitchRad, ...flightKeys } = keys;
    const merged: FlightIntent = { ...EMPTY_INTENT, ...flightKeys, ...this.inputOverride };
    if(this.camera.zoom!==this.magnification){
      const ratio=Math.exp(-dt*14);
      this.camera.zoom=this.magnification+(this.camera.zoom-this.magnification)*ratio;
      if(Math.abs(this.camera.zoom-this.magnification)<0.001) this.camera.zoom=this.magnification;
    }
    merged.yawRate/=this.camera.zoom;
    merged.pitchRate/=this.camera.zoom;
    // Clear injected pulses without masking the physical F / Space events on later frames.
    delete this.inputOverride.toggleMode;
    delete this.inputOverride.jump;
    delete this.inputOverride.descendPressed;

    const hadActiveCruise = this.cruise !== null && this.cruise !== '抵达';
    // 巡航期间过滤极轻微的鼠标抖动（~6 px），避免手部轻颤误退 P 巡航
    const keyboardYaw = (merged.yawRate - mouseYawRad / Math.max(dt, 1e-4) / this.camera.zoom);
    const keyboardPitch = (merged.pitchRate - mousePitchRad / Math.max(dt, 1e-4) / this.camera.zoom);
    const mouseLookIntent = Math.hypot(mouseYawRad, mousePitchRad);
    const hasSignificantLook = hadActiveCruise
      ? (Math.abs(keyboardYaw) > 1e-4 || Math.abs(keyboardPitch) > 1e-4 || mouseLookIntent >= 0.024)
      : (merged.pitchRate !== 0 || merged.yawRate !== 0);
    if (merged.forward || merged.right || merged.up || merged.toggleMode || merged.jump || hasSignificantLook) {
      if (merged.toggleMode && this.flight.mode === 'fly' && !hadActiveCruise && !this.framing && !this.options.manual) {
        this.showToast('向下贴近地表将自动着陆（步行/水中按 F 起飞）');
      }
      this.framing = false;
      this.pendingRevisit = false;
      this.pendingRevisitMode = null;
      this.activePreset = null;
      this.cruise=null;
    }
    if (!this.framing) this.flight.update(dt,merged,this.guidance()??this.manualDrive(merged),
      this.clusterBoundaryVelocityConstraint());
    if (!this.options.manual) {
      if (this.prevCruisePhase !== '抵达' && this.cruise === '抵达') this.soundscape.playArrival();
      this.prevCruisePhase = this.cruise;
      if (merged.jump && this.prevFlightMode === 'walk' && this.prevGrounded) this.soundscape.playJump();
    }

    // ── 跨天体切换 ───────────────────────────────────────
    const systemPos = this.systemPositionAt(this.simTime);
    this.world.neighborhood?.transit(length(this.flight.velocity),this.longRoute && !!this.cruise &&
      this.cruise!=='抵达' && this.activeBody.kind==='star');
    this.maybeSwitchBody(systemPos);

    const body = this.activeBody;
    const R = body.radius;
    const landable = body.landable;

    // 不可登陆天体：把相机钳制在云顶层之外，并给出明确原因（M3-A.6）
    if (!landable && (body.kind === 'gasgiant' || body.kind === 'star')) {
      const p = this.flight.position;
      const dist = length(p);
      const floor = R * GAS_GIANT_FLOOR;
      if (dist < floor) {
        const dir = normalize(p);
        const clamped: Vec3 = [dir[0] * floor, dir[1] * floor, dir[2] * floor];
        const forward = quatRotate(this.flight.orientation, [0, 0, -1]);
        const up = quatRotate(this.flight.orientation, [0, 1, 0]);
        this.flight.setPose(clamped, forward, up, 'fly');
        this.landingRefusal = body.kind === 'gasgiant' ? 'gasgiant' : 'star';
      } else if (dist>floor*1.001) this.landingRefusal=null;
    }

    const initial = this.flight.snapshot();
    // Over deep water the bed can be kilometres away while the surface is centimetres away.
    const clearance = initial.water
      ? Math.min(initial.altitudeAboveGround, Math.abs(initial.altitudeAboveGround - initial.water.depth))
      : initial.altitudeAboveGround;
    this.camera.near = Math.min(Math.max((clearance-18)*0.05,initial.water ? 0.015 : 0.025),1000);
    const activeRingSpec = resolveRingSpecForBody(body);
    if (activeRingSpec !== null) {
      const ringProx = evaluateRingProximity(initial.position, [0, 1, 0], activeRingSpec);
      if (ringProx.radialWeight > 0.01 && ringProx.planeDistance < Math.max(4000, activeRingSpec.thicknessMeters * 6)) {
        this.camera.near = Math.min(this.camera.near, this.backend.reversedDepthBuffer ? 0.25 : 0.5);
      }
    }
    const farBase = Math.max(length(initial.position) + R * 1.02, length(initial.position)*1.6);
    this.camera.far = activeRingSpec !== null
      ? Math.max(farBase, length(initial.position) + activeRingSpec.outerRadius * 1.15)
      : farBase;
    this.camera.aspect = this.canvas.width / Math.max(1, this.canvas.height);
    if (landable) {
      const tuT0 = performance.now();
      this.tiles.update(this.lodCamera(initial.position));
      tileUpdateMs = performance.now() - tuT0;
      if (this.framing && this.pendingRevisit) {
        const { dir, height } = surfaceCoordinates(this.terrain.shape, initial.position);
        const localGround = this.samplers.get(body.id)!.heightAt(dir);
        // 仅等待脚下精确叶子瓦片与根瓦片就绪，既杜绝穿地/浮空又显著缩短前景生态恢复等待
        if (localGround.ready === true && this.tiles.rootsReady() && this.tiles.renderKeys().length > 0) {
          const targetMode = resolveRevisitFlightMode({
            savedMode: this.pendingRevisitMode,
            landable: body.landable,
            eyeHeight: this.flight.config.eyeHeight,
            agl: height - localGround.height,
            groundHeight: localGround.height,
            eyeAltitude: height,
            seaLevel: this.flight.config.seaLevel,
          });
          this.framing = false;
          this.pendingRevisit = false;
          this.pendingRevisitMode = null;
          const savedFwd = quatRotate(initial.orientation, [0, 0, -1]);
          const savedUp = quatRotate(initial.orientation, [0, 1, 0]);
          if (targetMode === 'walk') {
            const agl = height - localGround.height;
            const pos = agl < this.flight.config.eyeHeight || Math.abs(agl - this.flight.config.eyeHeight) <= 1.25
              ? surfacePoint(this.terrain.shape, dir, localGround.height + this.flight.config.eyeHeight)
              : initial.position;
            this.flight.setPose(pos, savedFwd, savedUp, 'walk');
            this.flight.update(1 / 60, EMPTY_INTENT);
          } else if (targetMode === 'swim') {
            this.flight.setPose(initial.position, savedFwd, savedUp, 'swim');
            this.flight.refreshGround();
          } else {
            this.flight.refreshGround();
          }
        }
      } else if (this.framing && this.tiles.stats().complete) {
        this.framing = false;
        // Resolve against the settled triangles. This path is exclusive to fixed presets.
        const {dir} = surfaceCoordinates(this.terrain.shape,initial.position);
        const terrain = this.samplers.get(body.id)!.heightAt(dir);
        const preset = this.world.presets.find(p=>p.id===this.activePreset);
        const position = preset?.heightAboveGround === undefined ? initial.position :
          surfacePoint(this.terrain.shape,dir,terrain.height + preset.heightAboveGround);
        this.flight.setPose(position,
          quatRotate(initial.orientation,[0,0,-1]),quatRotate(initial.orientation,[0,1,0]),initial.mode);
        if (initial.mode === 'walk') this.flight.update(1/60,EMPTY_INTENT);
      }
      if (!this.framing) this.flight.refreshGround();
    }
    const cameraPos = this.flight.position;
    const feetDir = landable ? surfaceCoordinates(this.terrain.shape,cameraPos).dir : normalize(cameraPos);
    const frames = this.system.framesAtBody(body.id, this.simTime);
    const sunDir = this.system.bodySunDirectionAt(body.id, this.simTime);
    this.sunElevationDeg =
      (Math.asin(
        Math.max(-1, Math.min(1, this.system.bodySolarElevation(body.id, feetDir, this.simTime))),
      ) *
        180) /
      Math.PI;

    const eyeDepth = landable ? this.flight.snapshot().water?.eyeDepth ?? 0 : 0;
    const submerged = eyeDepth > 0;
    const invBodyRot = quatConjugate(frames.fixed.rotationInParent);
    const moonLight = (landable && body.atmosphere)
      ? resolveNightMoonLight({
          bodies: this.localBodies,
          activeBody: body,
          activeOrigin: this.system.bodyPositionAt(body.id, this.simTime),
          activeInvRot: invBodyRot,
          cameraPos,
          upDir: feetDir,
          sunPos: this.system.bodyPositionAt(this.system.star.id, this.simTime),
          bodyPositionAt: (id) => this.system.bodyPositionAt(id, this.simTime),
        })
      : null;
    const isTemperateAtmo = landable && !!body.atmosphere && (!body.surfaceStyle || body.surfaceStyle === 'temperate');
    const camAltNow = landable ? initial.groundHeight + initial.altitudeAboveGround : Number.POSITIVE_INFINITY;
    // 地表夜间太阳落入地平线以下时平滑衰减直射光强，叠加真实日食/母星掩星本影系数
    const sunVisT = Math.max(0, Math.min(1, (this.sunElevationDeg + 2.5) / 6.5));
    const sunVisSmooth = sunVisT * sunVisT * (3 - 2 * sunVisT);
    const nightMoonGain = isTemperateAtmo && moonLight !== null
      ? computeNightMoonLightGain(camAltNow, this.sunElevationDeg, moonLight.intensity, true)
      : 0;
    const useNightMoonlight = nightMoonGain > 0.001 && sunVisSmooth < 0.001 && moonLight !== null;
    // 始终更新太阳方向向量（确保高轨昼夜光照方向精确），同时仅在近地白昼开启 2048² 阴影贴图重绘（避免轨道/水下/黑夜浪费阴影 pass，且不释放贴图以保持 GPU 资源计数稳定）
    const foot = landable
      ? surfacePoint(this.terrain.shape, feetDir, this.flight.snapshot().groundHeight)
      : [0, 0, 0] as Vec3;
    this.sunShadow.update([
      foot[0] - cameraPos[0], foot[1] - cameraPos[1], foot[2] - cameraPos[2],
    ], useNightMoonlight ? moonLight.direction : sunDir, initial.altitudeAboveGround);
    const nearSurfaceAtten = landable ? 1 - Math.max(0, Math.min(1, (initial.altitudeAboveGround - 12000) / 38000)) : 0;
    let eclipseFactor = 1;
    if (this.options.features.sun && this.system.bodies.length > 1) {
      const starPos = this.system.bodyPositionAt(this.system.star.id, this.simTime);
      const occluders: EclipseOccluder[] = [];
      for (const other of this.system.bodies) {
        if (other.id === body.id || other.id === this.system.star.id) continue;
        occluders.push({ position: this.system.bodyPositionAt(other.id, this.simTime), radius: other.radius });
      }
      const eclipse = computeEclipse(systemPos, starPos, this.system.star.radius, occluders, feetDir);
      eclipseFactor = eclipse.factor;
      if (eclipse.sunAboveHorizon && landable && !this.options.manual && this.lastEclipseAnnounced !== body.id) {
        if (eclipse.kind === 'total') {
          this.lastEclipseAnnounced = body.id;
          this.announceDiscovery('eclipse:' + body.id, '天象奇观 · 日全食（正在进入天体本影）');
        } else if (eclipse.kind === 'annular') {
          this.lastEclipseAnnounced = body.id;
          this.announceDiscovery('eclipse:' + body.id + ':annular', '天象奇观 · 日环食（日轮外缘仍清晰可见）');
        }
      } else if (eclipse.kind === 'none' && this.lastEclipseAnnounced === body.id) {
        this.lastEclipseAnnounced = '';
      }
    }
    if (useNightMoonlight) {
      this.sun.intensity = this.options.features.sun ? SUN_IRRADIANCE * nightMoonGain : 0.0;
      this.sun.color.setRGB(...NIGHT_PALETTE.moonlightDirTint);
    } else {
      this.sun.intensity = this.options.features.sun
        ? SUN_IRRADIANCE * (1 - nearSurfaceAtten * (1 - sunVisSmooth)) * eclipseFactor
        : 0.0;
      this.sun.color.copy(this.starSunColor);
    }
    const expScale = computeNightExposureScale(camAltNow, this.sunElevationDeg, isTemperateAtmo);
    this.postProcess.setExposureScale(expScale);
    this.renderer.toneMappingExposure = 1.25 * expScale;
    if (landable && body.atmosphere) {
      this.atmosphere.sunIntensity.value = body.atmosphere.sunIntensity * eclipseFactor;
    }
    const shadowT = Math.max(0, Math.min(1, (initial.altitudeAboveGround - 6500) / 3000));
    const shadowFade = 1 - shadowT * shadowT * (3 - 2 * shadowT);
    const needShadowPass = this.options.features.sun && this.options.features.shadows
      && landable && !submerged && shadowFade > 0.005 && sunVisSmooth > 0.01;
    this.sunShadow.light.shadow.autoUpdate = needShadowPass;
    this.sunShadow.light.shadow.intensity = needShadowPass ? shadowFade : 0;
    if (!needShadowPass) this.sunShadow.light.shadow.needsUpdate = false;
    this.contrast=body.atmosphere && this.options.features.sky && landable
      ? skyContrast(this.sunElevationDeg,initial.groundHeight+initial.altitudeAboveGround,body.atmosphere.scaleHeight) : 1;
    this.stars.setContrast(this.contrast);
    this.stars.points.visible = this.options.features.stars && !submerged && this.contrast>0;
    this.stars.setSurfaceGlow?.(
      computeSurfaceGalacticGlow({
        altitude: camAltNow,
        sunElevationDeg: this.sunElevationDeg,
        contrast: this.contrast,
        isTemperate: isTemperateAtmo,
        isLunar: landable && body.surfaceStyle === 'lunar',
      }),
    );
    // 天空 / 云层：只有可登陆天体才有
    if (landable) {
      // 地表细节噪声需要相机在固定系中的绝对位置（BUG-012），并同步熔岩/冰面时间
      this.materials.setCameraFixedPosition(cameraPos);
      this.materials.setTime(this.wallClock);
      this.activeRuntime.setSubmerged(submerged);
      this.materials.ocean?.update(cameraPos, feetDir, quatRotate(this.flight.orientation,[0,0,-1]), this.simTime, eyeDepth);
      const habitat = this.materials.ocean?.habitat;
      if (habitat) {
        habitat.group.visible = submerged && eyeDepth < 32 && this.options.features.terrain;
        if (habitat.group.visible) {
          const sampler = this.samplers.get(body.id)!;
          habitat.update(cameraPos, feetDir, this.simTime, this.terrain.shape, this.terrain.seaLevel,
            this.activeRuntime.seed, this.flight.snapshot().groundKey, d => sampler.heightAt(d).height);
        }
      }
      const tilesReadyForSky = this.tiles.rootsReady() && this.tiles.renderKeys().length > 0;
      this.sky.visible = submerged || (tilesReadyForSky && this.options.features.sky && !!body.atmosphere);
      this.sky.scale.setScalar(this.camera.far*0.67);
      const isTemperateClouds = !body.surfaceStyle || body.surfaceStyle === 'temperate';
      const hasAlienClouds = !!body.atmosphere && (
        body.surfaceStyle === 'volcanic' || body.surfaceStyle === 'martian' || body.surfaceStyle === 'ice'
      );
      this.atmosphere.clouds.enabled.value = this.options.features.clouds && (isTemperateClouds || hasAlienClouds) ? 1 : 0;
      if (isTemperateClouds) {
        this.atmosphere.clouds.densityScale.value = 1;
        this.atmosphere.clouds.cloudTint.value.setRGB(1, 1, 1);
      } else if (body.surfaceStyle === 'volcanic') {
        this.atmosphere.clouds.densityScale.value = 0.30;
        this.atmosphere.clouds.cloudTint.value.setHex(0xd8a892);
      } else if (body.surfaceStyle === 'martian') {
        this.atmosphere.clouds.densityScale.value = 0.28;
        this.atmosphere.clouds.cloudTint.value.setHex(0xe8b896);
      } else if (body.surfaceStyle === 'ice') {
        this.atmosphere.clouds.densityScale.value = 0.18;
        this.atmosphere.clouds.cloudTint.value.setHex(0xcceeff);
      }
      const galNormalFixed = normalize(quatRotate(invBodyRot, [0, 1, 0]));
      const galCoreFixed = normalize(quatRotate(invBodyRot, [-1, 0, 0]));
      this.atmosphere.galNormal.value.set(...galNormalFixed);
      this.atmosphere.galCore.value.set(...galCoreFixed);
      if (moonLight !== null) {
        this.atmosphere.clouds.moonDir.value.set(...moonLight.direction);
        this.atmosphere.clouds.moonIntensity.value = moonLight.intensity;
      }
      updateAtmosphere(this.atmosphere, cameraPos, sunDir, this.simTime);

    } else {
      this.sky.visible = false;
    }

    this.lunarSky.mesh.visible = false;
    let planetshine = ZERO_PLANETSHINE;
    if (landable && (body.surfaceStyle === 'lunar' || body.surfaceStyle === 'ice')) {
      const parent = this.resolveParentBody(body);
      if (parent) {
        const invRot = quatConjugate(frames.fixed.rotationInParent);
        const bodyPos = this.system.bodyPositionAt(body.id, this.simTime);
        const parentPos = this.system.bodyPositionAt(parent.id, this.simTime);
        const starPos = this.system.bodyPositionAt(this.system.star.id, this.simTime);
        const parentRelFixed = sub(quatRotate(invRot, sub(parentPos, bodyPos)), cameraPos);
        const sunDirFromParentFixed = normalize(quatRotate(invRot, sub(starPos, parentPos)));
        planetshine = computePlanetshine({
          parent,
          parentRelFixed,
          sunDirFromParentFixed,
          sunDirLocalFixed: sunDir,
          upDir: feetDir,
          altitudeAboveGround: initial.altitudeAboveGround,
        });
      }
      if (!parent) planetshine = { ...ZERO_PLANETSHINE, sunDirection: sunDir };
      if (body.surfaceStyle === 'lunar') {
        this.materials.setPlanetshine(planetshine);
        if (this.options.features.sky && !submerged) {
          this.lunarSky.update(feetDir, planetshine, initial.altitudeAboveGround, this.camera.far);
        }
      }
    }

    const localAir = landable && body.atmosphere && this.options.features.atmosphere &&
      (!body.surfaceStyle || body.surfaceStyle==='temperate') ? this.atmosphere : undefined;
    updateSkyFill(this.skyFill,this.ambient,feetDir,dot(feetDir,sunDir),
      initial.groundHeight+initial.altitudeAboveGround,localAir,this.options.features.sun,landable?body.surfaceStyle:undefined,planetshine);
    this.scatter.air.update(localAir, body.surfaceStyle === 'lunar',
      landable ? initial.groundHeight + initial.altitudeAboveGround : 0,
      landable ? body.surfaceStyle : undefined,
      planetshine.strength);

    // 散布物：只在可登陆天体上、且相机近地时更新
    const barren=!!this.world.neighborhood && !!body.surfaceStyle && body.surfaceStyle!=='temperate';
    const scatterVisible = landable && !submerged && this.options.features.terrain &&
      (barren || !body.surfaceStyle || body.surfaceStyle==='temperate');
    this.scatter.grass.visible = scatterVisible;
    this.scatter.rock.visible = scatterVisible;
    this.scatter.treeCanopy.visible = scatterVisible;
    this.scatter.treeTrunk.visible = scatterVisible;
    for(const m of this.scatter.distant.meshes) m.visible=scatterVisible;
    if (!scatterVisible) this.scatter.distant.clear();
    if (this.pilot !== null) {
      if (scatterVisible) {
        const wasSuspended = this.pilot.readyState() === 'suspended';
        this.pilot.update(cameraPos, this.focalPixels, this.flight.snapshot().groundKey);
        if (wasSuspended !== (this.pilot.readyState() === 'suspended')) this.scatter.invalidate();
      } else {
        this.pilot.root.visible = false;
      }
    }
    // ECO-02B：全星多生态 GLB 智能流式铺开（温带星球低空/步行生效，自动避让 ECO-01B 固定试点）
    // 置于 scatter.update 之前，使高模树林接管权重能于当帧平滑抑制近中景程序化圆锥树。
    this.wallClock += Math.max(0, Math.min(dt, 0.1));
    const snapNow = this.flight.snapshot();
    const speedMag = length(this.flight.velocity);
    const canStreamEco = scatterVisible && !barren && !this.options.manual && this.options.ecologyPilot && !this.framing;
    const prevEcoVisible = this.planetEcology.root.visible;
    const prevEcoBiome = this.planetEcology.currentBiome;
    if (canStreamEco) {
      const exclCenter = this.pilot !== null ? this.pilot.entryPose().position : undefined;
      this.planetEcology.update(cameraPos, snapNow.altitudeAboveGround, {
        shape: this.terrain.shape,
        seaLevel: this.terrain.seaLevel,
        groundKey: snapNow.groundKey,
        tileRevision: this.tiles.revision,
        speed: speedMag,
        densityScale: this.ecologyDensityScale,
        bodySeed: this.activeRuntime.seed,
        stellarKelvin: this.world.neighborhood?.current.kelvin ?? 5778,
        heightAt: (d: Vec3) => this.samplers.get(this.streamingBodyId)!.heightAt(d).height,
        ruleHeightAt: (d: Vec3) => this.terrain.sampleHeight(d, 0),
        climateAt: (d: Vec3, h: number) => this.terrain.sampleClimate(d, h),
        woodlandAt: (d: Vec3) => woodland(d, equatorialRadius(this.terrain.shape)),
        ...(exclCenter !== undefined ? { exclusionCenter: exclCenter, exclusionRadius: 115 } : {}),
      });
      const biome = this.planetEcology.currentBiome;
      if (biome !== null && biome !== this.lastDiscoveredBiome) {
        this.lastDiscoveredBiome = biome;
        this.announceDiscovery('biome:' + body.id + ':' + biome, '探索生态区 · ' + BIOME_LABELS[biome]);
      }
    } else {
      this.planetEcology.update(cameraPos, 1e9, null);
    }
    if (prevEcoVisible !== this.planetEcology.root.visible || prevEcoBiome !== this.planetEcology.currentBiome) {
      this.scatter.invalidate();
    }
    if (scatterVisible) {
      const t0 = performance.now();
      const useEcoTreeTakeover = this.planetEcology.root.visible && this.planetEcology.currentBiome !== 'arid-desert' && this.planetEcology.hasReadyTrees();
      if (useEcoTreeTakeover !== this.prevEcoReadyTrees) {
        this.prevEcoReadyTrees = useEcoTreeTakeover;
        this.scatter.invalidate();
      }
      this.scatter.update(cameraPos, {
        tiles:this.tiles, focalPixels:this.focalPixels,
        frustum:this.lodCamera(cameraPos).frustum,
        barren,
        groundKey:this.flight.snapshot().groundKey,
        source: this.terrain, shape: this.terrain.shape, seaLevel: this.terrain.seaLevel,
        heightAt: (d: Vec3) => this.samplers.get(this.streamingBodyId)!.heightAt(d).height,
        climateAt: (d: Vec3, h: number) => this.terrain.sampleClimate(d, h),
        ...(this.pilot !== null ? { suppressWeight: (d: Vec3) => this.pilot!.suppressWeight(d) } : {}),
        ...(useEcoTreeTakeover ? { treeSuppressWeight: (d: Vec3) => this.planetEcology.extendedTreeSuppressWeight(d) } : {}),
      });
      this.scatterMs = performance.now() - t0;
    }

    // WILD-01：海洋 7 款高模（世界固定水域格点 + 真实大地高门控）+ 空中 5 款带骨骼高模（世界固定格点 + 气候/群系门控）。
    // 遵循既有显式关闭开关 ecology=off：关闭一切生态 GLB 流式层（默认统一全宇宙仍为 true）。
    const wildStreaming = this.options.ecologyPilot;
    const seaLevelNow = this.flight.config.seaLevel ?? 0;
    const camGeoNow = landable ? surfaceCoordinates(this.terrain.shape, cameraPos) : null;
    const altAboveSeaNow = camGeoNow !== null ? camGeoNow.height - seaLevelNow : 1e9;
    const hasOceanLife = landable && !barren && this.options.features.water && this.flight.config.seaLevel !== undefined;
    const eyeDepthNow = submerged ? Math.max(0, -altAboveSeaNow) : 0;
    const activeSampler = landable ? this.samplers.get(this.streamingBodyId) : undefined;
    this.underwaterOptics.update(
      submerged,
      eyeDepthNow,
      feetDir,
      sunDir,
      this.wallClock,
      quatRotate(this.flight.orientation, [0, 0, -1]),
      cameraPos,
    );
    this.marineLife.update(
      cameraPos,
      seaLevelNow,
      this.wallClock,
      hasOceanLife && wildStreaming && activeSampler !== undefined,
      dt,
      activeSampler !== undefined
        ? {
            shape: this.terrain.shape,
            seaLevel: seaLevelNow,
            groundKey: snapNow.groundKey,
            heightAt: (d: Vec3) => activeSampler.heightAt(d).height,
          }
        : undefined,
    );

    // S-Atlas 珊瑚礁 / 巨藻林 / 黑岩热泉（30 款海底高模：近海低空俯瞰与潜入水下均激活）
    if (hasOceanLife && !this.options.manual && wildStreaming && !this.framing && activeSampler !== undefined) {
      this.coralReef.update(cameraPos, altAboveSeaNow, {
        shape: this.terrain.shape,
        seaLevel: seaLevelNow,
        groundKey: snapNow.groundKey,
        speed: speedMag,
        densityScale: this.ecologyDensityScale,
        heightAt: (d: Vec3) => activeSampler.heightAt(d).height,
      });
    } else {
      this.coralReef.update(cameraPos, 1e9, null);
    }

    // S-Atlas 山海奇观地貌（15 款大型地貌高模；潜入水下时隐藏陆地奇观避免穿透水下散射雾）
    if (landable && !submerged && !this.options.manual && wildStreaming && !this.framing) {
      const exclCenter = this.pilot !== null ? this.pilot.entryPose().position : undefined;
      this.landmark.update(cameraPos, snapNow.altitudeAboveGround, {
        shape: this.terrain.shape,
        style: body.surfaceStyle ?? 'temperate',
        seaLevel: this.flight.config.seaLevel !== undefined ? this.terrain.seaLevel : null,
        groundKey: snapNow.groundKey,
        tileRevision: this.tiles.revision,
        speed: speedMag,
        densityScale: this.ecologyDensityScale,
        heightAt: (d: Vec3) => this.samplers.get(this.streamingBodyId)!.heightAt(d).height,
        ruleHeightAt: (d: Vec3) => this.terrain.sampleHeight(d, 0),
        climateAt: (d: Vec3, h: number) => this.terrain.sampleClimate(d, h),
        ...(exclCenter !== undefined ? { exclusionCenter: exclCenter, exclusionRadius: 115 } : {}),
      });
    } else {
      this.landmark.update(cameraPos, 1e9, null);
    }

    const hasAerialLife = landable && !barren && !this.options.manual && wildStreaming && activeSampler !== undefined;
    this.aerialLife.update(
      cameraPos,
      snapNow.altitudeAboveGround,
      submerged,
      dt,
      this.wallClock,
      hasAerialLife,
      this.sunElevationDeg,
      activeSampler !== undefined
        ? {
            shape: this.terrain.shape,
            seaLevel: this.terrain.seaLevel,
            groundKey: snapNow.groundKey,
            heightAt: (d: Vec3) => activeSampler.heightAt(d).height,
            climateAt: (d: Vec3, h: number) => this.terrain.sampleClimate(d, h),
          }
        : undefined,
    );

    // WILD-02：非温带异星（volcanic / ice / martian）以及支持低重力异星植物群系的程序化岩质卫星（单一真相源与图鉴引导一致）。
    const style = body.surfaceStyle;
    const isBioLunarMoon = supportsBioLunarFlora(body);
    const isAlienStyle = style === 'volcanic' || style === 'ice' || style === 'martian' || isBioLunarMoon;
    if (landable && isAlienStyle && !this.options.manual && wildStreaming && !this.framing) {
      this.alienWorld.update(cameraPos, snapNow.altitudeAboveGround, {
        style: style as AlienSurfaceStyle,
        shape: this.terrain.shape,
        groundKey: snapNow.groundKey,
        tileRevision: this.tiles.revision,
        speed: speedMag,
        densityScale: this.ecologyDensityScale,
        allowFlora: !body.id.startsWith('sol:'),
        heightAt: (d: Vec3) => this.samplers.get(this.streamingBodyId)!.heightAt(d).height,
      });
    } else {
      this.alienWorld.update(cameraPos, 1e9, null);
    }

    // WILD-03：温带星球夏野花季 25 款分层风摆（近景骨骼 + 中远景静态合批，避让 ECO-01B 试点）。
    if (canStreamEco) {
      const exclCenter = this.pilot !== null ? this.pilot.entryPose().position : undefined;
      this.summerMeadow.update(cameraPos, snapNow.altitudeAboveGround, submerged, dt, {
        shape: this.terrain.shape,
        seaLevel: this.terrain.seaLevel,
        groundKey: snapNow.groundKey,
        speed: speedMag,
        densityScale: this.ecologyDensityScale,
        heightAt: (d: Vec3) => this.samplers.get(this.streamingBodyId)!.heightAt(d).height,
        climateAt: (d: Vec3, h: number) => this.terrain.sampleClimate(d, h),
        ...(exclCenter !== undefined ? { exclusionCenter: exclCenter, exclusionRadius: 115 } : {}),
      });
    } else {
      this.summerMeadow.update(cameraPos, 1e9, submerged, dt, null);
    }

    if (submerged && hasOceanLife && !this.options.manual) {
      this.announceDiscovery('ocean:' + body.id, '潜入深海 · 荧光水母与鱼群');
    }

    // 带星环母星的卫星着陆时，一次性轻提示引导玩家观环留地平线并存入手账
    if (
      !this.options.manual &&
      !this.photoMode.isActive &&
      snapNow.mode === 'walk' &&
      snapNow.grounded &&
      body.parentId &&
      !this.ringHintBodies.has(body.id) &&
      (typeof document === 'undefined' || !document.body.hasAttribute('data-immersive'))
    ) {
      const parent = this.resolveParentBody(body);
      if (parent && parent.kind === 'gasgiant' && resolveRingSpecForBody(parent) !== null) {
        this.ringHintBodies.add(body.id);
        this.showToast(
          body.surfaceStyle === 'ice'
            ? '冰面着陆 · 按 M 选母星后按 G 抬头看星环，按 H 保留地平线，按 O 存入手账'
            : '卫星着陆 · 按 M 选母星后按 G 抬头看星环，按 H 保留地平线，按 O 存入手账',
        );
      }
    }

    // 万物有灵图鉴：每 15 帧低频检测一次靠近视野/周边的已渲染物种，自动收录解锁
    if (!this.options.manual && this.options.ecologyPilot && !this.framing && this.frame % 15 === 0) {
      const samples = this.gatherNearbySpecies();
      if (samples.length > 0) {
        const added = this.codex.observe(samples, body.name, 'proximity', undefined, this.buildCodexContext('ambient'));
        if (added.length > 0) {
          const snap = this.codex.snapshot();
          this.codexModal.syncBadge(true);
          this.soundscape.playDiscovery();
          const first = added[0]!;
          const tail = added.length > 1 ? ` 等 ${added.length} 项` : '';
          this.showToast(`万物有灵 · 收录「${first.label}」${tail}（${snap.unlockedCount}/${snap.totalCount}）`);
        }
      }
    }

    // Route 3：动态局部气象粒子 + 程序化宇宙/大气音景 + 高速飞行动态视场角反馈 + 再入大气辉光
    const atmo = body.atmosphere;
    const airDensity = atmo ? Math.exp(-Math.max(0, snapNow.altitudeAboveGround) / Math.max(1000, atmo.scaleHeight)) : 0;
    const camHNow = landable ? this.samplers.get(this.streamingBodyId)!.heightAt(feetDir).height : 0;
    const camCliNow = landable ? this.terrain.sampleClimate(feetDir, camHNow) : { temperature: 0.5, moisture: 0.5 };
    this.weatherLayer.setLunarStardust(body.surfaceStyle === 'lunar' && !body.id.startsWith('sol:'));
    this.weatherLayer.update(cameraPos, dt, {
      style: body.surfaceStyle ?? 'temperate',
      altitudeAboveGround: snapNow.altitudeAboveGround,
      airDensity,
      submerged,
      temperature: camCliNow.temperature,
      moisture: camCliNow.moisture,
      heightAboveSea: camHNow - this.terrain.seaLevel,
      sunElevationDeg: this.sunElevationDeg,
      upDir: feetDir,
      enabled: landable && !this.options.manual && this.options.ecologyPilot && !this.framing,
    });
    const reentryIntensity =
      !this.options.manual && !this.photoMode.isActive && !submerged
        ? Math.max(0, Math.min(1, (speedMag * airDensity - 450) / 1400))
        : 0;
    if (this.reentryGlowEl) {
      this.reentryGlowEl.style.setProperty('--reentry', reentryIntensity.toFixed(3));
    }
    const isBoost = speedMag > 1200 || this.drive;
    const ringAct = this.planetaryRings.diagnostics().particleActivation;
    this.soundscape.update({
      speed: speedMag,
      airDensity,
      submerged,
      warp: this.drive,
      boost: isBoost,
      weather: this.weatherLayer.kind,
      surfaceStyle: body.surfaceStyle,
      inRings: ringAct,
      reentry: reentryIntensity,
      biome: this.planetEcology.currentBiome,
      eyeDepth: eyeDepthNow,
      sunElevationDeg: this.sunElevationDeg,
    });
    if (!this.options.manual) {
      // 脚步 / 落地 / 入水 / 稀疏自然点缀音效
      const vertSpeedNow = dot(this.flight.velocity, feetDir);
      if (!this.prevSubmerged && submerged) this.soundscape.playSplash(true);
      else if (this.prevSubmerged && !submerged && this.prevFlightMode === 'swim') this.soundscape.playSplash(false);
      if (!this.prevGrounded && snapNow.grounded && snapNow.mode === 'walk' && this.prevVerticalSpeed < -1.5) {
        this.soundscape.playLand(this.prevVerticalSpeed);
      }
      if (snapNow.mode === 'walk' && snapNow.grounded && speedMag > 0.35) {
        this.stridePhase += dt * (speedMag > 4.5 ? 2.7 : 1.7);
        const stepHalf = Math.floor(this.stridePhase);
        if (stepHalf !== this.lastStepHalf) {
          this.lastStepHalf = stepHalf;
          const b = this.planetEcology.currentBiome;
          const surf = snapNow.water && snapNow.water.depth > 0.05
            ? 'water'
            : body.surfaceStyle === 'ice'
              ? 'snow'
              : b === 'arid-desert' || body.surfaceStyle === 'martian'
                ? 'sand'
                : b === 'rocky-shore' || body.surfaceStyle === 'lunar' || body.surfaceStyle === 'volcanic' || body.surfaceStyle === 'basalt'
                  ? 'rock'
                  : 'grass';
          this.soundscape.playFootstep(surf);
        }
      }
      if (this.options.ecologyPilot && !this.framing) {
        this.ambientCueTimer -= Math.max(0, Math.min(dt, 0.1));
        if (this.ambientCueTimer <= 0) {
          this.ambientCueTimer = 9 + Math.random() * 14;
          const b = this.planetEcology.currentBiome;
          if (submerged && eyeDepthNow > 8) this.soundscape.playAmbientCue('whale');
          else if (!submerged && (b === 'rocky-shore' || b === 'tropical-coast') && this.sunElevationDeg > 0) {
            this.soundscape.playAmbientCue('gull');
          } else if (!submerged && (b === 'flower-meadow' || b === 'broadleaf-woodland') && this.sunElevationDeg < 6) {
            this.soundscape.playAmbientCue('cricket');
          }
        }
      }
      this.prevFlightMode = snapNow.mode;
      this.prevGrounded = snapNow.grounded;
      this.prevVerticalSpeed = vertSpeedNow;
      this.prevSubmerged = submerged;
    }
    if (!this.options.manual && !this.photoMode.isActive) {
      const fovKick = this.drive ? 8.5 : Math.min(6.5, Math.max(0, Math.log10(1 + speedMag) - 2.6) * 2.4);
      const targetFov = this.baseFov + fovKick;
      if (Math.abs(this.camera.fov - targetFov) > 0.02) {
        this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 5);
      }
    }

    this.stars.setFixedRotation(frames.fixed.rotationInParent);
    const observer=this.systemPositionAt(this.simTime),region=this.world.neighborhood;
    if(region?.cluster.enabled){
      const pin=isClusterStar(region.goal)?region.goal.host.id:clusterHostAt(region.seed,stellarPoint(region.goal))?.id;
      region.cluster.update(region.clusterObserver(observer),this.focalPixels,pin);
    }
    this.stars.setObserver?.(observer,dt);
    this.updateProxies(cameraPos, frames.fixed.rotationInParent, this.clockRate === 0 ? 0 : dt);

    this.stars.setDistance(this.camera.far * 0.98);
    this.camera.updateProjectionMatrix();
    this.camera.quaternion.set(
      this.flight.orientation[0],
      this.flight.orientation[1],
      this.flight.orientation[2],
      this.flight.orientation[3],
    );
    // 仅渲染端微表现（不修改 flight.position / flight.orientation）：步行微起伏与飞行转向微侧倾
    this.camera.position.set(0, 0, 0);
    if (!this.options.manual && !this.photoMode.isActive && !this.framing) {
      if (snapNow.mode === 'walk' && snapNow.grounded && speedMag > 0.35) {
        const bob = Math.sin(this.stridePhase * Math.PI) * 0.018 * Math.min(1, speedMag / 2.2);
        this.camera.position.set(feetDir[0] * bob, feetDir[1] * bob, feetDir[2] * bob);
        this.visualBankRad *= Math.exp(-dt * 10);
      } else if (snapNow.mode === 'fly') {
        const targetBank = Math.max(-0.035, Math.min(0.035, (merged.yawRate * 0.03 - merged.right * 0.018)));
        this.visualBankRad += (targetBank - this.visualBankRad) * Math.min(1, dt * 6);
        if (Math.abs(this.visualBankRad) > 1e-4) {
          this.camera.rotateZ(this.visualBankRad);
        }
      } else {
        this.visualBankRad *= Math.exp(-dt * 10);
      }
    } else {
      this.visualBankRad = 0;
    }

    // Y 键扫描脉冲持续期间实时重投影 3D 方位微标，确保标签始终锁在目标上
    const scanNowMs = performance.now();
    if (this.scannerOverlay.isActive) {
      this.scannerOverlay.updateMarkers(
        this.projectScanMarkers(this.gatherNearbySpeciesDetailed()),
        scanNowMs,
      );
    } else {
      this.scannerOverlay.update(scanNowMs);
    }

    const showTerrain = landable && this.options.features.terrain;
    this.activeRuntime.placeTiles(cameraPos, showTerrain, !submerged && this.flight.config.seaLevel !== undefined);

    if (render) {
      const renT0 = performance.now();
      this.renderFrame();
      renderMs = performance.now() - renT0;
      if (this.pendingFirstDrawBodyId === this.activeBodyId && landable && this.tiles.rootsReady() && this.tiles.renderKeys().length > 0) {
        this.recordTransition('firstTerrainDraw', this.activeBodyId, renderMs, `tiles=${this.tiles.renderKeys().length}`);
        this.pendingFirstDrawBodyId = null;
      }
      const totalTickMs = performance.now() - tickT0;
      if (totalTickMs >= 80) {
        if (this.longFrames.length >= 64) this.longFrames.shift();
        this.longFrames.push({
          frame: this.frame,
          bodyId: this.activeBodyId,
          agl: Math.round(snapNow.altitudeAboveGround),
          cruise: this.cruise,
          totalMs: Math.round(totalTickMs * 10) / 10,
          tileUpdateMs: Math.round(tileUpdateMs * 10) / 10,
          scatterMs: Math.round(this.scatterMs * 10) / 10,
          renderMs: Math.round(renderMs * 10) / 10,
        });
      }
      const info = this.renderer.info;
      this.lastDrawCalls = info.render.drawCalls;
      this.lastTriangles = info.render.triangles;
      if (this.backend.timestampQuery && !this.disposed && this.frame - this.lastGpuQueryFrame >= 30) {
        this.lastGpuQueryFrame = this.frame;
        void this.renderer.resolveTimestampsAsync('render').then(() => {
          if (!this.disposed) this.gpuFrameMs = this.renderer.info.render.timestamp;
        }).catch(() => undefined);
      }
    }
    if (this.frame % 6 === 0 || this.frame === 1 || (render && this.options.manual)) {
      if (this.frame === 1 || (!document.body.hasAttribute('data-immersive') && !this.photoMode.isActive)) {
        this.hud.update(this.state(), this.flight.snapshot(), this.activePreset);
      }
      this.directory?.update(this.activeBodyId,this.simTime);
    }
  }

  private recordFrameTime(ms: number): void {
    this.frameTimes[this.frameTimeCursor] = ms;
    this.frameTimeCursor = (this.frameTimeCursor + 1) % FRAME_WINDOW;
    if (this.frameTimeCount < FRAME_WINDOW) this.frameTimeCount++;
  }

  private computePixelRatio(): number {
    const baseDpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    if (this.qualityTier === 'low') return Math.min(1, baseDpr * 0.75);
    if (this.qualityTier === 'high') return baseDpr;
    if (this.qualityTier === 'medium') return Math.min(1.5, baseDpr);
    return this.options.pixelRatio;
  }

  private syncScannerSafeInsets(): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    let topPx = 156;
    let bottomPx = 124;
    const vh = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    for (const sel of ['nav', '#target']) {
      const el = document.querySelector<HTMLElement>(sel);
      if (el && el.offsetParent !== null) {
        const r = el.getBoundingClientRect();
        if (r.height > 0) topPx = Math.max(topPx, Math.ceil(r.bottom) + 32);
      }
    }
    const footer = document.getElementById('flight-footer');
    if (footer) {
      const r = footer.getBoundingClientRect();
      if (r.height > 0 && r.top < vh) {
        bottomPx = Math.max(bottomPx, Math.ceil(vh - r.top) + 34);
      }
    }
    this.scannerOverlay.setSafeInsets({ topPx, bottomPx, leftPx: 30, rightPx: 204 });
  }

  /** 统一渲染出口：所有主帧、截图、缩略图与像素分析共用同一条后处理链。 */
  private renderFrame(): void {
    this.postProcess.render();
  }

  postProcessStatus(): ReturnType<PostProcessPipeline['stats']> {
    return this.postProcess.stats();
  }

  private resize(): void {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const dpr = this.computePixelRatio();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.postProcess.setSize(w * dpr, h * dpr);
    this.scannerOverlay.setViewport(w, h);
    this.syncScannerSafeInsets();
  }

  private readonly onResize = (): void => this.resize();

  private gatherNearbySpeciesDetailed(): Array<CodexObservation & { readonly worldPos?: Vec3 }> {
    const camPos = this.flight.position;
    return [
      ...this.marineLife.nearbySpecies(),
      ...this.aerialLife.nearbySpecies(),
      ...this.alienWorld.nearbySpecies(camPos),
      ...this.summerMeadow.nearbySpecies(camPos),
      ...this.planetEcology.nearbySpecies(camPos),
      ...this.coralReef.nearbySpecies(camPos),
      ...this.landmark.nearbySpecies(camPos),
      ...(this.pilot?.nearbySpecies(camPos) ?? []),
    ];
  }

  private gatherNearbySpecies(): CodexObservation[] {
    return this.gatherNearbySpeciesDetailed();
  }

  private projectScanMarkers(
    detailed: readonly (CodexObservation & { readonly worldPos?: Vec3 })[],
  ): ScannerMarkerInput[] {
    const w = Math.max(1, this.canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1920));
    const h = Math.max(1, this.canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 1080));
    this.camera.quaternion.set(
      this.flight.orientation[0],
      this.flight.orientation[1],
      this.flight.orientation[2],
      this.flight.orientation[3],
    );
    this.camera.position.set(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.camera.updateProjectionMatrix();
    this.tmpViewProj.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const camPos = this.flight.position;
    const markers: ScannerMarkerInput[] = [];
    const seen = new Set<string>();
    for (const item of detailed) {
      if (seen.has(item.id)) continue;
      const entry = FULL_CODEX_BY_ID.get(item.id);
      if (!entry) continue;
      if (item.distance > entry.scanRadius * 2.2) continue;
      seen.add(item.id);
      let screenX = w * 0.5;
      let screenY = h * 0.48;
      let inFront = true;
      if (item.worldPos !== undefined) {
        const proj = projectWorldToScreen(item.worldPos, camPos, this.tmpViewProj, w, h);
        screenX = proj.screenX;
        screenY = proj.screenY;
        inFront = proj.inFront;
      } else {
        // 无精确世界坐标的环绕动物：按 ID 确定性微错开排布在视野中上部，避免重叠
        const angle = ((markers.length * 1.15) % (Math.PI * 2));
        screenX = w * 0.5 + Math.cos(angle) * w * 0.18;
        screenY = h * 0.44 + Math.sin(angle) * h * 0.14;
      }
      markers.push({
        id: entry.id,
        label: entry.label,
        categoryLabel: FULL_CODEX_CATEGORY_LABELS[entry.category],
        distance: item.distance,
        screenX,
        screenY,
        inFront,
        unlocked: this.codex.isUnlocked(entry.id),
        accent: entry.accent,
      });
    }
    return markers;
  }

  private applyQualityTier(quality: QualityTier): void {
    this.qualityTier = quality;
    const splitPx = this.effectiveSplitThresholdPx();
    for (const rt of this.runtimes.values()) rt.tiles.setSplitThresholdPx(splitPx);
    this.postProcess.setEnabled(shouldEnablePost({
      requested: this.options.postProcessing,
      quality,
      backend: this.backend.actual,
    }));
    this.resize();
  }

  private teleportToBookmark(bm: ExplorerBookmark): void {
    const region = this.world.neighborhood;
    if (bm.observation?.seed !== undefined && region && bm.observation.seed !== region.seed) {
      this.showToast(`探索手账 · 该记录属于种子 ${bm.observation.seed}（当前种子 ${region.seed}），无法直接回访`);
      return;
    }
    this.beginRevisitPose(bm.bodyId, bm.position, bm.forward, bm.up, {
      ...(bm.flightMode !== undefined ? { flightMode: bm.flightMode } : {}),
      zoom: bm.zoom ?? 1,
      fovDeg: bm.fovDeg,
      ...(bm.simTime !== undefined ? { simTime: bm.simTime } : {}),
      sunElevationDeg: bm.sunElevationDeg,
      weatherMode: bm.weatherMode,
      ...(bm.relief !== undefined ? { relief: bm.relief } : {}),
      titleToast: `探索手账 · 已抵达「${bm.title}」`,
      missingToast: `探索手账 · 无法解析天体 ${bm.bodyName}`,
    });
  }

  private setPhotoSunElevation(deg: number): void {
    const body = this.activeBody;
    const dir = body.landable ? surfaceCoordinates(this.terrain.shape, this.flight.position).dir : normalize(this.flight.position);
    let targetTime = this.system.timeForSunElevationOn(body.id, dir, deg);
    const bounds = this.system.ephemeris?.timeRange;
    if (bounds) targetTime = Math.max(bounds[0], Math.min(bounds[1], targetTime));
    if (Number.isFinite(targetTime)) {
      this.simTime = targetTime;
      this.tick(0, true);
    }
  }

  private setPhotoTimeOffset(baseSimTime: number, offsetSec: number): void {
    let targetTime = baseSimTime + offsetSec;
    const bounds = this.system.ephemeris?.timeRange;
    if (bounds) targetTime = Math.max(bounds[0], Math.min(bounds[1], targetTime));
    if (Number.isFinite(targetTime)) {
      this.simTime = targetTime;
      this.tick(0, true);
    }
  }

  private showToast(text: string): void {
    if (!this.discoveryToast) return;
    this.discoveryToast.textContent = text;
    this.discoveryToast.classList.add('show');
    if (this.discoveryTimer !== null) window.clearTimeout(this.discoveryTimer);
    this.discoveryTimer = window.setTimeout(() => {
      this.discoveryToast?.classList.remove('show');
      this.discoveryTimer = null;
    }, 3400);
  }

  private loadDiscovered(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem('universe-explorer:discovered:v1');
      if (!raw) return;
      const arr = JSON.parse(raw) as unknown;
      if (Array.isArray(arr)) {
        for (const item of arr) if (typeof item === 'string') this.discovered.add(item);
      }
    } catch {
      // 隐私模式或损坏数据安全忽略
    }
  }

  private saveDiscovered(): void {
    if (this.options.manual) return;
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem('universe-explorer:discovered:v1', JSON.stringify([...this.discovered]));
    } catch {
      // 配额满或无权限时静默忽略
    }
  }

  private collectVisitedStarIds(): ReadonlySet<string> {
    const out = new Set<string>();
    const region = this.world.neighborhood;
    const cur = region?.current.id;
    if (cur) out.add(cur);
    for (const key of this.discovered) {
      if (!key.startsWith('body:')) continue;
      const id = key.slice(5);
      const starId = region?.tryStarFor(id);
      if (starId) out.add(starId);
    }
    return out;
  }

  private collectBookmarkedStarIds(): ReadonlySet<string> {
    const out = new Set<string>();
    for (const bm of this.bookmarkStore.list()) {
      if (bm.starId) out.add(bm.starId);
    }
    return out;
  }

  private closeAllModalsExcept(keep: 'codex' | 'bookmark' | 'settings' | 'galaxy' | 'none'): void {
    this.scannerOverlay.clear();
    if (keep !== 'codex' && this.codexModal.isOpen) this.codexModal.close();
    if (keep !== 'bookmark' && this.bookmarkModal.isOpen) this.bookmarkModal.close();
    if (keep !== 'settings' && this.settingsModal.isOpen) this.settingsModal.close();
    if (keep !== 'galaxy' && this.galaxyMap?.isOpen) this.galaxyMap.key('Escape');
  }

  private announceDiscovery(key: string, label: string): void {
    if (this.discovered.has(key)) return;
    this.discovered.add(key);
    this.saveDiscovered();
    this.showToast(label);
    this.soundscape.playDiscovery();
  }

  private readonly onDebugKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.code==='F3') return;
    if (
      e.target instanceof HTMLSelectElement ||
      e.target instanceof HTMLTextAreaElement ||
      (e.target instanceof HTMLElement && e.target.isContentEditable)
    ) return;
    if (e.target instanceof HTMLInputElement && e.code !== 'Escape') return;

    // 拍照模式严格隔离：仅响应 O / Esc / H / Enter
    if (this.photoMode.isActive) {
      if (this.photoMode.key(e.code)) e.preventDefault();
      return;
    }

    const anyModalOpen =
      this.codexModal.isOpen ||
      this.bookmarkModal.isOpen ||
      this.settingsModal.isOpen ||
      Boolean(this.galaxyMap?.isOpen);

    if (e.code === 'F2' && !anyModalOpen) {
      e.preventDefault();
      document.body.toggleAttribute('data-immersive');
      return;
    }

    // 顶层弹窗互斥切换（绝不叠弹窗）
    if (e.code === 'KeyU') {
      e.preventDefault();
      if (!this.codexModal.isOpen) this.closeAllModalsExcept('codex');
      this.codexModal.toggle();
      return;
    }
    if (e.code === 'Period') {
      e.preventDefault();
      if (!this.bookmarkModal.isOpen) this.closeAllModalsExcept('bookmark');
      this.bookmarkModal.toggle();
      return;
    }
    if (e.code === 'Comma') {
      e.preventDefault();
      if (!this.settingsModal.isOpen) this.closeAllModalsExcept('settings');
      this.settingsModal.toggle();
      return;
    }
    if (e.code === 'KeyK' && this.galaxyMap) {
      e.preventDefault();
      if (!this.galaxyMap.isOpen) this.closeAllModalsExcept('galaxy');
      this.galaxyMap.key('KeyK');
      return;
    }

    // 弹窗打开时严格隔离背景热键
    if (this.codexModal.isOpen) {
      if (this.codexModal.key(e.code)) e.preventDefault();
      return;
    }
    if (this.bookmarkModal.isOpen) {
      if (e.code === 'Escape') {
        e.preventDefault();
        this.bookmarkModal.close();
      }
      return;
    }
    if (this.settingsModal.isOpen) {
      if (e.code === 'Escape') {
        e.preventDefault();
        this.settingsModal.close();
      }
      return;
    }
    if (this.galaxyMap?.isOpen) {
      if (this.galaxyMap.key(e.code)) e.preventDefault();
      return;
    }

    if (this.photoMode.key(e.code)) {
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyY') {
      e.preventDefault();
      this.scanCodex();
      return;
    }
    if(this.directory?.key(e.code)) {
      e.preventDefault();
      return;
    }
    if (e.code==='KeyN') {
      const nextMuted = !this.settingsStore.get().muted;
      this.applySettings({ muted: nextMuted });
      this.showToast(nextMuted ? '宇宙音景 · 已静音（按 N 恢复）' : '宇宙音景 · 已开启');
      return;
    }
    if (e.code==='KeyH') {
      this.cruise=null;
      this.framing=false;
      this.activePreset=null;
      this.flight.levelView();
    } else if (e.code==='KeyR') {
      if (this.terrainLoad.loading) this.cancelTerrainLoad();
      else if (this.world.regions.has(this.activeBody.id)) void this.reloadTerrain();
      else if (!this.options.manual) this.showToast('当前天体为程序化地形，无需重载区域数据');
    } else if (e.code==='KeyX') {
      const fwd=quatRotate(this.flight.orientation,[0,0,-1]);
      const picked=this.inspect(fwd,this.sectorState(this.systemPositionAt(this.simTime),fwd));
      if(!picked){
        if (!this.options.manual) this.showToast('请先按住右键或 L 瞄准天体/物种，再按 X 选定或拍特写');
        return;
      }
      if (picked.kind === 'subject') {
        this.captureSubjectCloseup(picked.targetId);
        return;
      }
      if(this.world.neighborhood) {
        if (this.selectSectorGoal(picked.targetId) && !this.options.manual) {
          this.showToast(`已选定目标 · ${picked.name}`);
        }
      } else {
        this.targetIndex=this.system.bodies.findIndex(body=>body.id===picked.targetId);
        this.cruise=null;
        if (!this.options.manual) this.showToast(`已选定目标 · ${picked.name}`);
      }
    } else if (this.world.neighborhood && e.code==='KeyV') {
      const bodies=this.world.neighborhood.targets;
      const index=bodies.findIndex(b=>b.id===this.targetBody.id);
      this.selectSectorGoal(bodies[(index+1)%bodies.length]!.id);
    } else if (this.world.neighborhood && e.code==='KeyJ') {
      this.magnification=this.magnification===1?4:this.magnification===4?10:1;
    } else if (this.world.neighborhood && e.code==='KeyB') {
      this.selectSectorGoal(this.world.neighborhood.homePlanet);
    } else if (this.world.neighborhood && e.code==='KeyZ' && this.flight.mode==='fly') {
      if (!this.drive && this.nearestSurfaceGap() < 100_000) {
        if (!this.options.manual) this.showToast('需飞离地表 100 km 进入太空后再按 Z 开启星际飞行');
        return;
      }
      this.cruise=null;
      this.drive=!this.drive;
    } else if (e.code==='KeyP') {
      if (this.cruise && this.cruise!=='抵达') this.cruise=null;
      else if (this.flight.mode!=='fly') {
        if (!this.options.manual) this.showToast('步行或水中无法自动巡航，请先按 F 起飞');
      } else if (this.targetBody.id!==this.activeBodyId ||
        (this.world.neighborhood && !atArrival(length(this.flight.position),this.targetBody.radius))) {
        this.drive=false;
        this.magnification=1;
        this.framing=false;
        this.activePreset=null;
        this.routeLength=this.world.neighborhood ? this.distanceToBody(this.targetBody.id) : 0;
        this.longRoute=this.routeLength>80*LY;
        this.cruise='巡航';
      }
    } else if (e.code==='KeyG') {
      this.aimAtBody(this.targetBody.id);
      if (!this.options.manual) this.showToast(`已对准 · ${this.targetBody.name}`);
    } else if (e.code==='KeyT') {
      const rates=[0,1,60,600,3600];
      this.clockRate=rates[(rates.indexOf(this.clockRate)+1)%rates.length]!;
      const label = this.clockRate === 0 ? '时间暂停 · 0×' : this.clockRate === 1 ? '时间流速 · 1×（实时）' : `时间流速 · ${this.clockRate}×`;
      this.showToast(label);
    }
    else if (e.code === 'Digit1') this.setDebugMode('shaded');
    else if (e.code === 'Digit2') this.setDebugMode('lod');
    else if (e.code === 'Digit3') this.setDebugMode('normals');
    else if (e.code === 'KeyI') this.hud.toggleStats();
  };
  private resolveParentBody(body: BodyDefinition): BodyDefinition | undefined {
    const parentId = body.parentId ?? (body.id === 'sol:moon' ? 'sol:earth' : undefined);
    if (!parentId) return undefined;
    return this.world.neighborhood?.resolve(parentId) ?? this.system.bodies.find((b) => b.id === parentId);
  }
}

function disposeProxy(mesh:Mesh) {
  if(mesh instanceof StellarDisc) return mesh.releaseResources();
  disposePlanetProxy(mesh);
}

/** Unit spheres. updateProxies preserves their angular radii in every frame. */
export const createProxySphere = (body: BodyDefinition,toSun=new Vector3(1,0,0)): Mesh =>
  body.kind === 'star' ? new StellarDisc(body) : createPlanetProxy(body, toSun, true);

// 用于确保 Vite 在类型擦除后仍保留预设表的求值（固定镜头参数集中且有版本）。
export const PRESETS = CAMERA_PRESETS;
export type { Material, Quat };
