/**
 * 固定对照镜头 V01–V12（spec/VISUAL.md）。
 *
 * 预设只记录语义参数（方向、离地高度、航向、俯仰、太阳高度角），
 * 位置与朝向由 resolvePreset() 一次性解析为行星固定系中的双精度量。
 * 镜头集合带版本号，任何视觉回归都可用同一组参数复现。
 */

import type { Vec3 } from '../core/vec3.ts';
import { dot, normalize } from '../core/vec3.ts';
import { surfaceCoordinates, surfacePoint } from '../planet/shape.ts';
import { ProceduralTerrain, type ProceduralTerrainParams, type TerrainSource } from '../planet/terrain.ts';
import type { SystemModel } from './system.ts';

// Version of the original CAMERA_PRESETS regression set. Sector and
// solar-system selections are registered separately.
export const PRESET_SET_VERSION = 4;

/** Reproject near-surface bookmarks from the previous synthetic moon
 * relief on demand. Absolute orbital poses and stored records stay intact. */
export function alignLegacyMoonView(position: Vec3, terrain: TerrainSource, params: ProceduralTerrainParams): Vec3 {
  if (params.relief !== 'impacts/2') return position;
  const { dir, height } = surfaceCoordinates(terrain.shape, position);
  if (height > terrain.metadata.maxHeight + 1000) return position;
  const old = new ProceduralTerrain({ ...params, relief: 'impacts/1' }, terrain.shape);
  const ground = old.sampleHeight(dir);
  const agl = height - ground;
  if (agl > 1000 || agl < -100) return position;
  const weight = Math.min(1, (1000 - agl) / 800);
  return surfacePoint(terrain.shape, dir, height + (terrain.sampleHeight(dir) - ground) * weight);
}

export interface CameraPreset {
  readonly id:
    | 'V01' | 'V02' | 'V03' | 'V04' | 'V05' | 'V06'
    | 'V07' | 'V08' | 'V09' | 'V10' | 'V11' | 'V12'
    // M3-A：多天体
    | 'V13' | 'V14' | 'V15' | 'V16' | 'V17' | 'V18' | 'V19' | 'V20'
    | 'V21' | 'Lagoon' | 'Beach' | 'DeepSea' | 'Earth' | 'Valley' | 'Trail' | 'Moon' | 'Mars' | 'Jupiter' | 'Sun' | 'Olympus' | 'Tycho' | 'Departure' | 'Arrival'
    // WILD-02 三系异星精选着陆点
    | 'IceHaven' | 'MartianCanyon' | 'LunarGrove' | 'MoonlitRidge' | 'StarlitCove';
  /** Use a specific epoch offset instead of solving for a lighting angle. */
  readonly time?: number;
  readonly title: string;
  readonly bodyId: string;
  /** 行星固定系中的大地外法线，球体上等于径向。 */
  readonly dir: Vec3;
  /** 相对参考面的法向高度（米）。heightAboveGround 存在时忽略本项。 */
  readonly altitude: number;
  /** 相对地面的高度（米），用于地表/低空镜头。 */
  readonly heightAboveGround?: number;
  /** 航向参考（切向，函数内投影到切平面并归一化）。 */
  readonly heading: Vec3;
  /** 可选参考上方向（默认使用 dir；用于行星环平面等非地表法向水平构图）。 */
  readonly up?: Vec3;
  /** 俯仰角（弧度，负值为俯视）。 */
  readonly pitch: number;
  readonly fovYDeg: number;
  /** 该点太阳高度角（度），用于复现光照。 */
  readonly sunElevationDeg: number;
}

/** M1.1 扫描得到的高地：h≈2330 m，60 km 剖面起伏≈2486 m。 */
const HIGHLAND: Vec3 = [0.691707, -0.721817, -0.022833];
const HIGHLAND_HEADING: Vec3 = normalize([-HIGHLAND[1], HIGHLAND[0], 0]);
const BODY_ID = 'ue:body:procedural-planet-0001';
const PLANET2_BODY_ID = 'ue:body:procedural-planet-0002';
const GAS_GIANT_BODY_ID = 'ue:body:procedural-gasgiant-0001';
const STAR_BODY_ID = 'ue:body:procedural-star-0001';

/**
 * M2 新镜头（由 scripts/probe-biomes.mjs 的生物群系扫描挑选）。
 * 每个方向都对应一种明确的生物群系，便于「同一镜头 ↔ 同一分区」的回归比对。
 */
/** 海岸：低海拔、紧邻海平面，h=29 m。 */
const COAST: Vec3 = [0.387851, -0.813512, 0.433325];
/** 海岸镜头朝向：由 scripts/probe-framing.mjs 解析式打分选出（构图含海与陆）。 */
const COAST_HEADING: Vec3 = [0.90266, 0.430354, 0.0];
/** 温带森林：h=1863 m，起伏 1792 m。 */
const FOREST: Vec3 = [0.873827, 0.464587, 0.143475];
const FOREST_HEADING: Vec3 = [-0.48431, 0.857852, 0.171852];
/** 荒漠：h=239 m，温 0.72、旱 0.28。 */
const DESERT: Vec3 = [0.796019, 0.256842, -0.548075];
const DESERT_HEADING: Vec3 = [0.595164, -0.167349, 0.785986];
/** 苔原：h=1818 m，温 0.27。 */
const TUNDRA: Vec3 = [0.47805, 0.87227, -0.103025];
const TUNDRA_HEADING: Vec3 = [0.049515, 0.090346, 0.994679];
/** 冰雪：h=1729 m，温 0.21，起伏 2605 m。 */
// M3-B：雪山取景改到**真正有起伏的山地**（scripts/probe-p1-mountains.ts 数据驱动选出）。
// 原方向落在一片平缓雪原上，无论怎么调材质都不会出现「山体」——这是取景点选错，不是材质问题。
// lat −44°，海拔 3095 m，300 m 邻域起伏 222 m。
// M3-B：雪山取景改到真正有起伏的山地，机位在峰下约 1.5 km、朝峰仰视 7.4°。
// 由 scripts/probe-p1-mountains.ts（选址）与 scripts/probe-p1-peakview.ts（机位与朝向）数据驱动生成：
// 峰的 lat −44°、海拔 3095 m；机位海拔 2901 m。
// 原先机位正好站在雪原上平视，无论怎么调材质都看不到「山体」。
const SNOW: Vec3 = [-0.269285, -0.694776, -0.666913];
const SNOW_HEADING: Vec3 = [-0.83969, 0.508488, -0.190683];
/** 稀树草原：h=870 m，温 0.65。 */
const SAVANNA: Vec3 = [-0.657993, 0.417146, -0.626925];

/** M3-A：第二颗固态行星上的取景方向（该行星固定系，单位向量）。 */
// 第二行星的取景方向（M3-A：由 scripts/probe-p2-spots.ts 数据驱动选取，不再盲猜）。
// 选取判据：中纬度（15°–55°）、高于海平面 30 m 以上、局部 300 m 邻域起伏大。
// M3-A 曾因盲猜方向落到极地冰盖（整片过白）与平坦盆地（近景 `minH=maxH`，画面无地貌）。
// V15 取景点：lat 21°，海拔 1227 m，局部起伏 85.5 m。
const P2_SURFACE_A: Vec3 = [0.8879, 0.3584, 0.2885];
// V15 的朝向（内部会对其做正交化，只需与 dir 不平行）。
const P2_SURFACE_B: Vec3 = [-0.35, 0.9, 0.25];
// V16 取景点：lat −24°，海拔 580 m，局部起伏 44.8 m。
const P2_SURFACE_C: Vec3 = [-0.1899, -0.4067, 0.8936];

export const CAMERA_PRESETS: readonly CameraPreset[] = [
  {
    id: 'V01',
    title: '轨道全景',
    bodyId: BODY_ID,
    dir: [1, 0, 0],
    altitude: 12_000_000,
    heading: [0, 1, 0],
    pitch: -Math.PI / 2,
    fovYDeg: 60,
    sunElevationDeg: 50,
  },
  {
    id: 'V02',
    title: '低轨下降',
    bodyId: BODY_ID,
    dir: [1, 0, 0],
    altitude: 800_000,
    heading: [0, 0, -1],
    pitch: -Math.PI / 4,
    fovYDeg: 60,
    sunElevationDeg: 40,
  },
  {
    id: 'V03',
    title: '高空地貌',
    bodyId: BODY_ID,
    dir: HIGHLAND,
    altitude: 0,
    heightAboveGround: 30_000,
    heading: HIGHLAND_HEADING,
    pitch: -0.35,
    fovYDeg: 60,
    sunElevationDeg: 25,
  },
  {
    id: 'V04',
    title: '地表远眺',
    bodyId: BODY_ID,
    dir: HIGHLAND,
    altitude: 0,
    heightAboveGround: 1.7,
    heading: HIGHLAND_HEADING,
    pitch: 0,
    fovYDeg: 60,
    sunElevationDeg: 12,
  },
  {
    id: 'V05',
    title: '地表近景',
    bodyId: BODY_ID,
    dir: HIGHLAND,
    altitude: 0,
    heightAboveGround: 1.7,
    heading: HIGHLAND_HEADING,
    pitch: -0.26,
    fovYDeg: 60,
    sunElevationDeg: 35,
  },
  {
    id: 'V06',
    title: '返回轨道',
    bodyId: BODY_ID,
    dir: HIGHLAND,
    altitude: 3_000_000,
    heading: HIGHLAND_HEADING,
    pitch: -1.0,
    fovYDeg: 60,
    sunElevationDeg: 30,
  },
  {
    id: 'V07',
    title: '海岸线',
    bodyId: BODY_ID,
    dir: COAST,
    altitude: 0,
    heightAboveGround: 12,
    heading: COAST_HEADING,
    pitch: -0.093,
    fovYDeg: 60,
    sunElevationDeg: 28,
  },
  {
    id: 'V08',
    title: '晨昏海岸',
    bodyId: BODY_ID,
    dir: COAST,
    altitude: 0,
    heightAboveGround: 60,
    heading: COAST_HEADING,
    pitch: -0.095,
    fovYDeg: 60,
    sunElevationDeg: 3,
  },
  {
    id: 'V09',
    title: '温带森林',
    bodyId: BODY_ID,
    dir: FOREST,
    altitude: 0,
    heightAboveGround: 1.7,
    heading: FOREST_HEADING,
    pitch: -0.102,
    fovYDeg: 60,
    sunElevationDeg: 32,
  },
  {
    id: 'V10',
    title: '荒漠',
    bodyId: BODY_ID,
    dir: DESERT,
    altitude: 0,
    heightAboveGround: 1.7,
    heading: DESERT_HEADING,
    pitch: -0.104,
    fovYDeg: 60,
    sunElevationDeg: 45,
  },
  {
    id: 'V11',
    title: '苔原',
    bodyId: BODY_ID,
    dir: TUNDRA,
    altitude: 0,
    heightAboveGround: 1.7,
    heading: TUNDRA_HEADING,
    pitch: -0.069,
    fovYDeg: 60,
    // 原 15° 太阳让整幅画面偏暗偏蓝，读不出苔原；抬到 28° 作为群系参考镜头。
    sunElevationDeg: 28,
  },
  {
    id: 'V12',
    title: '雪山与稀树草原',
    bodyId: BODY_ID,
    dir: SNOW,
    altitude: 0,
    heightAboveGround: 1.7,
    heading: SNOW_HEADING,
    // 朝峰仰视：pitch 为正表示视线抬向天空侧（见 resolvePresetOnBody 的 up/forward 构造）
    pitch: 0.129,
    fovYDeg: 60,
    sunElevationDeg: 22,
  },
  // ── M3-A：多天体 ────────────────────────────────────────
  {
    id: 'V13',
    title: '恒星系远景（行星 A 高轨）',
    bodyId: BODY_ID,
    dir: HIGHLAND,
    altitude: 42_000_000,
    heading: HIGHLAND_HEADING,
    // 轨道镜头必须让「中心射线真正命中天体」：视线偏离天底的角度
    // 要小于天体的**视半径** asin(R/(R+h))，否则画面中心是太空、天体被挤到边缘。
    // M3-A 实测：−77°（偏 13°）在 42,000 km 高度上仍可见（视半径 7.6°，圆面在画面内），
    // 但中心射线已经掠过行星，构图不合格。取 −1.45 rad（偏 7°）让天体居中。
    pitch: -1.45,
    fovYDeg: 60,
    sunElevationDeg: 35,
  },
  {
    id: 'V14',
    title: '第二行星轨道全景',
    bodyId: PLANET2_BODY_ID,
    dir: P2_SURFACE_A,
    altitude: 26_000_000,
    heading: [1, 0, 0],
    // 同上：偏离天底必须小于视半径（此处 asin(4.21e6/3.02e7) ≈ 8.0°），取 5.2°
    pitch: -1.48,
    fovYDeg: 60,
    sunElevationDeg: 30,
  },
  {
    id: 'V15',
    title: '第二行星地表（行走）',
    bodyId: PLANET2_BODY_ID,
    dir: P2_SURFACE_A,
    altitude: 0,
    heightAboveGround: 1.7,
    heading: P2_SURFACE_B,
    pitch: -0.09,
    fovYDeg: 60,
    sunElevationDeg: 34,
  },
  {
    id: 'V16',
    title: '第二行星盆地',
    bodyId: PLANET2_BODY_ID,
    dir: P2_SURFACE_C,
    altitude: 0,
    heightAboveGround: 26,
    heading: P2_SURFACE_A,
    pitch: -0.11,
    fovYDeg: 60,
    sunElevationDeg: 18,
  },
  {
    id: 'V17',
    title: '气态巨行星（远景）',
    bodyId: GAS_GIANT_BODY_ID,
    dir: [0, 1, 0],
    altitude: 260_000_000,
    heading: [1, 0, 0],
    // asin(2.86e7 / 2.886e8) ≈ 5.7°：偏离天底必须小于它，取 2.9°
    pitch: -1.52,
    fovYDeg: 60,
    sunElevationDeg: 40,
  },
  {
    id: 'V18',
    title: '气态巨行星（云顶）',
    bodyId: GAS_GIANT_BODY_ID,
    dir: [0, 1, 0],
    altitude: 1_900_000,
    heading: [1, 0, 0],
    pitch: -0.35,
    fovYDeg: 60,
    sunElevationDeg: 25,
  },
  {
    id: 'V19',
    title: '恒星级远景',
    bodyId: STAR_BODY_ID,
    dir: [0, 1, 0],
    altitude: 2_400_000_000,
    heading: [1, 0, 0],
    pitch: -1.52,
    fovYDeg: 60,
    sunElevationDeg: 60,
  },
  {
    id: 'V20',
    title: '跨天体航段（行星间空间）',
    bodyId: BODY_ID,
    dir: HIGHLAND,
    altitude: 9_000_000,
    heading: HIGHLAND_HEADING,
    // 9,000 km 高度上行星视半径 asin(6371/15371) ≈ 24.5°。
    // 取偏角 21.2°（pitch −1.2），画面里同时有行星边缘与星际空间。
    pitch: -1.2,
    fovYDeg: 60,
    sunElevationDeg: 50,
  },
  {
    // 真正的恒星系全景（M3-A / BUG-020）。
    // 相机放在轨道面法线方向 6e10 m 处回看恒星：行星轨道半长轴 6e9–1.7e10，
    // 因此它们相对恒星的角偏移只有 atan(r/D) ≈ 5.7°–15.8°，能同时进入 60° 视场。
    // 恒星本身视半径 asin(3e8/6e10) ≈ 0.29°——靠代理球的「最小可见角」保证它是可辨认的圆盘。
    id: 'V21',
    title: '恒星系全景',
    bodyId: STAR_BODY_ID,
    dir: [0, 0, 1],
    altitude: 60_000_000_000,
    heading: [0, 1, 0],
    pitch: -Math.PI / 2,
    fovYDeg: 60,
    sunElevationDeg: 0,
  },
  {
    id: 'Lagoon', title: '浅湾 · 下潜', bodyId: BODY_ID,
    dir: [0.388041764520471, -0.8134020828671467, 0.43335971268130963],
    heading: [-0.8565642732591764, -0.4917376608506371, -0.15649830247361413],
    altitude: 3.5, pitch: -0.18, fovYDeg: 70, sunElevationDeg: 44,
  },
  {
    id: 'Beach', title: '浅湾 · 涉水', bodyId: BODY_ID,
    dir: [0.3880336984728269, -0.8134067155591336, 0.4333582397195212],
    heading: [0.8565642732591764, 0.4917376608506371, 0.15649830247361413],
    altitude: 0, heightAboveGround: 1.7, pitch: -0.12, fovYDeg: 70, sunElevationDeg: 44,
  },
  {
    id: 'DeepSea', title: '远洋 · 深水', bodyId: BODY_ID,
    dir: [0.1294095225512604, -0.8660254037844386, 0.48296291314453427],
    heading: [-0.9659258262890683, 0, 0.25881904510252074],
    altitude: 1.5, pitch: -0.25, fovYDeg: 70, sunElevationDeg: 25,
  },
];

export interface ResolvedPreset {
  readonly position: Vec3;
  readonly forward: Vec3;
  readonly up: Vec3;
  readonly fovYDeg: number;
  /** 使太阳高度角与预设一致的仿真时刻（秒）。 */
  readonly time: number;
  readonly sunElevationDeg: number;
}

/**
 * WILD-02 三系异星精选着陆点（对应默认种子 seed=42 出生星区 4 光年内的三颗代表性异星）：
 *   - IceHaven：极地冰原星（0·-1·0 c，ice + 冰蓝大气 + 动态极光 + 冰面反光）
 *   - MartianCanyon：荒漠红岩星（0·0·-1 c，martian + 暖赭红尘大气 + 雅丹/沙丘）
 *   - LunarGrove：低重力月面（6·3·3 b I，lunar 岩质卫星，近轨 8.18 R_p，14.05° 新月母星悬空）
 */
export const CURATED_ALIEN_PRESETS: readonly CameraPreset[] = [
  {
    id: 'IceHaven',
    title: '极地冰原 · 极光冰穹',
    bodyId: 'ue:sector:1:42:0,-1,0:c',
    dir: [0.214571, -0.559193, -0.800789],
    altitude: 0,
    heightAboveGround: 14,
    heading: [0.85, 0.32, 0.41],
    pitch: -0.05,
    fovYDeg: 64,
    sunElevationDeg: 5,
  },
  {
    id: 'MartianCanyon',
    title: '荒漠红岩 · 雅丹赤峡',
    bodyId: 'ue:sector:1:42:0,0,-1:c',
    dir: [-0.847101, 0.207912, 0.489074],
    altitude: 0,
    heightAboveGround: 14,
    heading: [0.46, 0.28, 0.84],
    pitch: -0.10,
    fovYDeg: 62,
    sunElevationDeg: 14,
  },
  {
    id: 'LunarGrove',
    title: '低重力月面 · 巨星悬空',
    bodyId: 'ue:sector:1:42:6,3,3:b:m1',
    dir: [-0.1391501948329552, -0.9381884127346249, -0.316922270420423],
    altitude: 0,
    heightAboveGround: 18,
    heading: [-0.7856364969466474, 0.29941411557145947, -0.5414115643962188],
    pitch: 0.14,
    fovYDeg: 36,
    time: 123669.91254925678,
    sunElevationDeg: 16.04,
  },
];

export const MOONLIT_RIDGE: CameraPreset = {
  id: 'MoonlitRidge',
  title: '月脊 · 蓝色弦月',
  bodyId: 'ue:sector:1:42:6,3,3:b:m1',
  dir: [-0.13930871038671933, 0.9896158644492726, 0.03540514144453718],
  altitude: 0,
  heightAboveGround: 6.110796737764031,
  heading: [-0.7707575056007516, -0.08591377205461247, -0.6313095051806643],
  pitch: 0.041483534157503055,
  fovYDeg: 18.859507541165154,
  time: 218929.04894888867,
  sunElevationDeg: 8.285492406137488,
};

export const STARLIT_COVE: CameraPreset = {
  id: 'StarlitCove',
  title: '星海湾 · 霜月银河',
  bodyId: 'ue:sector:1:42:6,3,3:b',
  dir: [0.7436664537338512, -0.6630365150944617, 0.08569005334523565],
  altitude: 0,
  heightAboveGround: 4.5,
  heading: [0.13895448982317538, 0.2786087400637359, 0.9502993316413932],
  pitch: 0.05,
  fovYDeg: 54,
  time: 2508873.9362770254,
  sunElevationDeg: -28.3,
};

export const presetById = (id: string): CameraPreset | undefined =>
  id === MOONLIT_RIDGE.id
    ? MOONLIT_RIDGE
    : id === STARLIT_COVE.id
      ? STARLIT_COVE
      : CAMERA_PRESETS.find((p) => p.id === id) ?? CURATED_ALIEN_PRESETS.find((p) => p.id === id);


/**
 * 把预设解析到**指定天体**上（M3-A）。
 *
 * 与 resolvePreset 的区别：半径、地表高程、太阳方向都取 body 自己的。
 * 这保证了「同一预设 ID → 同一天体 → 同一光照」可复现。
 */
export const resolvePresetOnBody = (
  preset: CameraPreset,
  system: SystemModel,
  terrain: TerrainSource | null,
  body: { id: string; radius: number },
): ResolvedPreset => {
  const dir = normalize(preset.dir);
  const time = preset.time ?? system.timeForSunElevationOn(body.id, dir, preset.sunElevationDeg);
  let surfaceHeight = preset.altitude;
  if (preset.heightAboveGround !== undefined) {
    if (terrain === null) {
      throw new Error(`preset ${preset.id} uses heightAboveGround but the body has no terrain`);
    }
    surfaceHeight = terrain.sampleHeight(dir) + preset.heightAboveGround;
  }
  const position = surfacePoint(terrain?.shape ?? { kind: 'sphere', radius: body.radius }, dir, surfaceHeight);

  const basisUp = preset.up ? normalize(preset.up) : dir;
  const hRaw = preset.heading;
  const heading = normalize([
    hRaw[0] - basisUp[0] * dot(hRaw, basisUp),
    hRaw[1] - basisUp[1] * dot(hRaw, basisUp),
    hRaw[2] - basisUp[2] * dot(hRaw, basisUp),
  ]);
  const c = Math.cos(preset.pitch);
  const s = Math.sin(preset.pitch);
  const forward: Vec3 = [
    heading[0] * c + basisUp[0] * s,
    heading[1] * c + basisUp[1] * s,
    heading[2] * c + basisUp[2] * s,
  ];
  const up: Vec3 = [
    basisUp[0] * c - heading[0] * s,
    basisUp[1] * c - heading[1] * s,
    basisUp[2] * c - heading[2] * s,
  ];

  return { position, forward, up, fovYDeg: preset.fovYDeg, time, sunElevationDeg: preset.sunElevationDeg };
};

/** 把预设解析为可直接设置到相机/仿真状态的位姿与时刻。 */
export const resolvePreset = (
  preset: CameraPreset,
  system: SystemModel,
  terrain: TerrainSource,
): ResolvedPreset => resolvePresetOnBody(preset, system, terrain, system.planet);
