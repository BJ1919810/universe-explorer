/**
 * 气候与生物群系场（M2.1）。
 *
 * 目标：让地表看起来像一颗真实的行星——不同纬度与干湿组合下应当有可辨认的
 * 荒漠、温带草原、森林、苔原、冰盖与海洋，而不是同一套噪声换几种颜色。
 *
 * 设计约束（沿用 M0/M1 的确定性规则）：
 *  - 纯函数：气候只依赖「单位方向 + 高程 + 稳定种子」，与请求顺序、
 *    worker 调度、缓存命中顺序无关；
 *  - 纬度用 dot(dir, 自转轴) 表示（它本身就是 sin 纬度），
 *    不引入三角函数，避免跨浏览器逐位差异（见 ISSUES BUG-005）；
 *  - 「塑形气候」与「最终气候」分离：
 *      塑形气候 = 纬度 + 湿度噪声（不含高程）→ 决定地形起伏性格
 *        （荒漠更平坦且有沙丘、寒带更嶙峋）；
 *      最终气候 = 塑形气候 + 海拔递减 → 决定地表材质与生物群系分类。
 *    分离避免了「高程 ↔ 气候」互相依赖的循环。
 */

import { type Vec3, dot } from '../core/vec3.ts';
import { NoiseField } from '../core/noise.ts';

/** 生物群系（分类结果，供 HUD、测试与地表散布使用）。 */
export type BiomeId =
  | 'ocean'
  | 'beach'
  | 'desert'
  | 'savanna'
  | 'steppe'
  | 'temperate'
  | 'boreal'
  | 'tundra'
  | 'alpine'
  | 'snow';

/** 塑形类别：只由纬度与湿度决定，不含高程。 */
export type ShapeClass = 'desert' | 'arid' | 'temperate' | 'cold' | 'polar';

export interface ClimateParams {
  /** 气候噪声种子（与地形种子分开：改气候不会改动地形骨架的噪声源）。 */
  readonly seed: number;
  /** 行星固定系中的自转轴（单位向量），用于纬度。 */
  readonly spinAxis: Vec3;
  /** 海平面高程（米，相对参考球面）。 */
  readonly seaLevel: number;
}

/** 不含海拔修正的气候。 */
export interface ClimateBase {
  /** 0 = 极冷，1 = 极热。 */
  readonly temperature: number;
  /** 0 = 干旱，1 = 湿润。 */
  readonly moisture: number;
}

/** 含海拔修正的最终气候。 */
export interface ClimateSample extends ClimateBase {
  readonly biome: BiomeId;
}

/**
 * 地形起伏性格。地形函数按这些增益缩放各个频带，
 * 使不同气候区的地貌真正不同，而不只是颜色不同。
 */
export interface ShapeProfile {
  readonly mountainGain: number;
  readonly detailGain: number;
  readonly microGain: number;
  /** 沙丘幅度（米），0 表示没有沙丘。 */
  readonly duneAmplitude: number;
  /** 沙丘空间频率（每单位方向）。 */
  readonly duneFrequency: number;
  /** 沙丘脊线锐度：0 = 平滑丘包，1 = 锐利沙脊。 */
  readonly duneSharpness: number;
}

/**
 * 分类阈值集中在这里，材质与分类共用，避免两处各写一套数字。
 */
export const CLIMATE_THRESHOLDS = {
  /** 低于该温度归为冰雪。 */
  snowTemperature: 0.22,
  /** 低于该温度归为苔原。 */
  tundraTemperature: 0.38,
  /** 低于该温度的湿润区归为寒温带针叶林。 */
  borealTemperature: 0.46,
  /** 低于该湿度且较热归为荒漠。 */
  desertMoisture: 0.28,
  /** 低于该湿度归为草原/稀树草原。 */
  steppeMoisture: 0.45,
  /** 海岸带宽度（米，相对海平面）。 */
  beachAltitude: 55,
  /** 裸岩带下限（米，相对海平面）。 */
  alpineAltitude: 3400,
  /** 永久雪线（米，相对海平面）。 */
  snowAltitude: 5000,
} as const;

export const BIOME_LABELS: Record<BiomeId, string> = {
  ocean: '海洋',
  beach: '海岸',
  desert: '荒漠',
  savanna: '稀树草原',
  steppe: '温带草原',
  temperate: '温带森林',
  boreal: '寒温带',
  tundra: '苔原',
  alpine: '裸岩',
  snow: '冰雪',
};

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 生物群系分类。纯函数，输入是最终气候与高程。
 * 顺序即优先级：海洋 → 海岸 → 冰雪 → 裸岩 → 苔原 → 荒漠 → 草原 → 寒温带 → 温带。
 */
export const classifyBiome = (
  temperature: number,
  moisture: number,
  elevation: number,
  seaLevel: number,
): BiomeId => {
  const above = elevation - seaLevel;
  if (above < 0) return 'ocean';
  if (above < CLIMATE_THRESHOLDS.beachAltitude && temperature > 0.45) return 'beach';
  if (
    temperature < CLIMATE_THRESHOLDS.snowTemperature ||
    above > CLIMATE_THRESHOLDS.snowAltitude
  ) {
    return 'snow';
  }
  if (above > CLIMATE_THRESHOLDS.alpineAltitude) return 'alpine';
  if (temperature < CLIMATE_THRESHOLDS.tundraTemperature) return 'tundra';
  if (moisture < CLIMATE_THRESHOLDS.desertMoisture) return 'desert';
  if (moisture < CLIMATE_THRESHOLDS.steppeMoisture) {
    return temperature > 0.52 ? 'savanna' : 'steppe';
  }
  if (temperature < CLIMATE_THRESHOLDS.borealTemperature) return 'boreal';
  return 'temperate';
};

/** 由塑形气候得到地形起伏性格。 */
export const shapeProfileOf = (base: ClimateBase): ShapeProfile => {
  const t = base.temperature;
  const m = base.moisture;
  if (t < CLIMATE_THRESHOLDS.snowTemperature) {
    // 极地：开阔、粗糙、起伏被压平
    return {
      mountainGain: 1.0,
      detailGain: 0.85,
      microGain: 1.15,
      duneAmplitude: 0,
      duneFrequency: 0,
      duneSharpness: 0,
    };
  }
  if (t < CLIMATE_THRESHOLDS.tundraTemperature) {
    // 寒带：山体更嶙峋
    return {
      mountainGain: 1.15,
      detailGain: 1.2,
      microGain: 1.3,
      duneAmplitude: 0,
      duneFrequency: 0,
      duneSharpness: 0,
    };
  }
  if (m < CLIMATE_THRESHOLDS.desertMoisture) {
    // 荒漠：山地被侵蚀成低矮残丘，出现沙丘
    return {
      mountainGain: 0.35,
      detailGain: 0.4,
      microGain: 0.55,
      duneAmplitude: 34,
      duneFrequency: 30_000,
      duneSharpness: 0.8,
    };
  }
  if (m < CLIMATE_THRESHOLDS.steppeMoisture) {
    // 半干旱：起伏中等，有零散沙丘
    return {
      mountainGain: 0.6,
      detailGain: 0.65,
      microGain: 0.7,
      duneAmplitude: 14,
      duneFrequency: 24_000,
      duneSharpness: 0.5,
    };
  }
  return {
    mountainGain: 1,
    detailGain: 1,
    microGain: 1,
    duneAmplitude: 0,
    duneFrequency: 0,
    duneSharpness: 0,
  };
};

/**
 * 气候场。构造后内部只做纯函数计算。
 */
export class ClimateField {
  readonly params: ClimateParams;
  private readonly noise: NoiseField;

  constructor(params: ClimateParams) {
    this.params = params;
    this.noise = new NoiseField(params.seed);
  }

  /**
   * 塑形气候（不含海拔）。
   *
   * 纬度项：lat = dot(dir, 自转轴) = sin(纬度)。
   * 温度必须随 |纬度| 升高而**降低**，因此用 (1 − lat²)：
   * 赤道 = 1，两极 = 0。
   * （早期版本误用 (0.5 + 0.5·lat)，导致两极比赤道更热、
   *   行星上 29% 面积变成冰雪/苔原；由 scripts/probe-biomes.mjs 的分布扫描发现。）
   *
   * 湿度：两个不同频率的噪声叠加——
   *   - 区域噪声（低频）形成大块的干旱区与湿润区（大陆性）；
   *   - 局地噪声（中频）打散边界。
   */
  base(dir: Vec3): ClimateBase {
    const lat = dot(dir, this.params.spinAxis); // = sin(纬度)
    const equator = 1 - lat * lat;
    const tn = this.noise.fbm3(
      dir[0] * 1.7 + 13.1,
      dir[1] * 1.7 - 4.2,
      dir[2] * 1.7 + 7.7,
      3,
    );
    // 区域湿度：低频 → 大陆性（内陆干旱、沿海湿润）
    const cn = this.noise.fbm3(
      dir[0] * 0.8 - 5.3,
      dir[1] * 0.8 + 17.9,
      dir[2] * 0.8 - 11.4,
      2,
    );
    // 局地湿度：中频 → 打散边界
    const ln = this.noise.fbm3(
      dir[0] * 2.9 - 31.7,
      dir[1] * 2.9 + 9.4,
      dir[2] * 2.9 - 2.9,
      2,
    );
    return {
      temperature: clamp01(0.16 + 0.54 * equator + 0.16 * tn),
      moisture: clamp01(0.44 + 0.26 * cn + 0.22 * ln),
    };
  }

  /** 最终气候（含海拔递减）。 */
  sample(dir: Vec3, elevation: number): ClimateSample {
    const b = this.base(dir);
    const lapse = Math.max(0, elevation - this.params.seaLevel) / 12_000;
    const temperature = clamp01(b.temperature - lapse);
    return {
      temperature,
      moisture: b.moisture,
      biome: classifyBiome(temperature, b.moisture, elevation, this.params.seaLevel),
    };
  }

  /** 塑形气候对应的地形性格。 */
  profile(dir: Vec3): ShapeProfile {
    return shapeProfileOf(this.base(dir));
  }
}
