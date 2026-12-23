/**
 * WILD-01 海空动态生物资产目录（12 物种、24 个原始 LOD GLB）。
 *
 * 资产唯一来源：experiments/coastal-models/wilds/models/index.json（ocean 7 款 + flight 5 款）。
 * 通过 Vite ?url 显式白名单注册，保证 dist 仅打包这 24 个 GLB，不扫盘、不修改原始资产。
 * 单元测试 wild01.test.ts 会逐条核对文件名、面数、动画时长与骨骼数。
 */
import gullL0 from '../../../../experiments/coastal-models/wilds/models/gull-L0.glb?url';
import gullL1 from '../../../../experiments/coastal-models/wilds/models/gull-L1.glb?url';
import swallowL0 from '../../../../experiments/coastal-models/wilds/models/swallow-L0.glb?url';
import swallowL1 from '../../../../experiments/coastal-models/wilds/models/swallow-L1.glb?url';
import butterflyL0 from '../../../../experiments/coastal-models/wilds/models/butterfly-L0.glb?url';
import butterflyL1 from '../../../../experiments/coastal-models/wilds/models/butterfly-L1.glb?url';
import dragonflyL0 from '../../../../experiments/coastal-models/wilds/models/dragonfly-L0.glb?url';
import dragonflyL1 from '../../../../experiments/coastal-models/wilds/models/dragonfly-L1.glb?url';
import fireflyL0 from '../../../../experiments/coastal-models/wilds/models/firefly-L0.glb?url';
import fireflyL1 from '../../../../experiments/coastal-models/wilds/models/firefly-L1.glb?url';
import clownfishL0 from '../../../../experiments/coastal-models/wilds/models/clownfish-L0.glb?url';
import clownfishL1 from '../../../../experiments/coastal-models/wilds/models/clownfish-L1.glb?url';
import blueTangL0 from '../../../../experiments/coastal-models/wilds/models/blue-tang-L0.glb?url';
import blueTangL1 from '../../../../experiments/coastal-models/wilds/models/blue-tang-L1.glb?url';
import bannerfishL0 from '../../../../experiments/coastal-models/wilds/models/bannerfish-L0.glb?url';
import bannerfishL1 from '../../../../experiments/coastal-models/wilds/models/bannerfish-L1.glb?url';
import whaleL0 from '../../../../experiments/coastal-models/wilds/models/whale-L0.glb?url';
import whaleL1 from '../../../../experiments/coastal-models/wilds/models/whale-L1.glb?url';
import mantaL0 from '../../../../experiments/coastal-models/wilds/models/manta-L0.glb?url';
import mantaL1 from '../../../../experiments/coastal-models/wilds/models/manta-L1.glb?url';
import turtleL0 from '../../../../experiments/coastal-models/wilds/models/turtle-L0.glb?url';
import turtleL1 from '../../../../experiments/coastal-models/wilds/models/turtle-L1.glb?url';
import moonJellyL0 from '../../../../experiments/coastal-models/wilds/models/moon-jelly-L0.glb?url';
import moonJellyL1 from '../../../../experiments/coastal-models/wilds/models/moon-jelly-L1.glb?url';

export type FaunaGroup = 'ocean' | 'flight';

export type OceanFaunaId =
  | 'bannerfish'
  | 'blue-tang'
  | 'clownfish'
  | 'manta'
  | 'moon-jelly'
  | 'turtle'
  | 'whale';

export type FlightFaunaId =
  | 'butterfly'
  | 'dragonfly'
  | 'firefly'
  | 'gull'
  | 'swallow';

export type FaunaSpeciesId = OceanFaunaId | FlightFaunaId;

export interface FaunaAssetRecord {
  readonly group: FaunaGroup;
  readonly id: FaunaSpeciesId;
  readonly label: string;
  readonly lod: 0 | 1;
  readonly file: string;
  readonly clip: string;
  readonly seconds: number;
  readonly joints: number;
  readonly triangles: number;
  readonly bytes: number;
  /** 绑定姿势局部包围球半径（米），用于按距离选择 L0/L1。 */
  readonly radius: number;
  readonly url: string;
}

export const faunaKey = (id: FaunaSpeciesId, lod: 0 | 1): string => `${id}@L${lod}`;

export const FAUNA_ASSETS: readonly FaunaAssetRecord[] = [
  {
    group: 'flight',
    id: 'gull',
    label: '银翼海鸥',
    lod: 0,
    file: 'gull-L0.glb',
    clip: 'Wingbeat',
    seconds: 1.67,
    joints: 6,
    triangles: 6128,
    bytes: 246548,
    radius: 0.7781,
    url: gullL0,
  },
  {
    group: 'flight',
    id: 'gull',
    label: '银翼海鸥',
    lod: 1,
    file: 'gull-L1.glb',
    clip: 'Wingbeat',
    seconds: 1.67,
    joints: 6,
    triangles: 2208,
    bytes: 101000,
    radius: 0.7894,
    url: gullL1,
  },
  {
    group: 'flight',
    id: 'swallow',
    label: '剪尾家燕',
    lod: 0,
    file: 'swallow-L0.glb',
    clip: 'Dart',
    seconds: 0.57,
    joints: 6,
    triangles: 6086,
    bytes: 244492,
    radius: 0.2812,
    url: swallowL0,
  },
  {
    group: 'flight',
    id: 'swallow',
    label: '剪尾家燕',
    lod: 1,
    file: 'swallow-L1.glb',
    clip: 'Dart',
    seconds: 0.57,
    joints: 6,
    triangles: 2184,
    bytes: 99764,
    radius: 0.2852,
    url: swallowL1,
  },
  {
    group: 'flight',
    id: 'butterfly',
    label: '琥珀斑蝶',
    lod: 0,
    file: 'butterfly-L0.glb',
    clip: 'Flutter',
    seconds: 0.42,
    joints: 5,
    triangles: 11064,
    bytes: 409100,
    radius: 0.061,
    url: butterflyL0,
  },
  {
    group: 'flight',
    id: 'butterfly',
    label: '琥珀斑蝶',
    lod: 1,
    file: 'butterfly-L1.glb',
    clip: 'Flutter',
    seconds: 0.42,
    joints: 5,
    triangles: 6336,
    bytes: 257276,
    radius: 0.0609,
    url: butterflyL1,
  },
  {
    group: 'flight',
    id: 'dragonfly',
    label: '碧针蜻蜓',
    lod: 0,
    file: 'dragonfly-L0.glb',
    clip: 'Hover',
    seconds: 0.155,
    joints: 5,
    triangles: 8016,
    bytes: 288884,
    radius: 0.0563,
    url: dragonflyL0,
  },
  {
    group: 'flight',
    id: 'dragonfly',
    label: '碧针蜻蜓',
    lod: 1,
    file: 'dragonfly-L1.glb',
    clip: 'Hover',
    seconds: 0.155,
    joints: 5,
    triangles: 3552,
    bytes: 143820,
    radius: 0.0562,
    url: dragonflyL1,
  },
  {
    group: 'flight',
    id: 'firefly',
    label: '萤火虫',
    lod: 0,
    file: 'firefly-L0.glb',
    clip: 'Hover',
    seconds: 0.215,
    joints: 3,
    triangles: 5088,
    bytes: 187752,
    radius: 0.022,
    url: fireflyL0,
  },
  {
    group: 'flight',
    id: 'firefly',
    label: '萤火虫',
    lod: 1,
    file: 'firefly-L1.glb',
    clip: 'Hover',
    seconds: 0.215,
    joints: 3,
    triangles: 2256,
    bytes: 94716,
    radius: 0.0217,
    url: fireflyL1,
  },
  {
    group: 'ocean',
    id: 'clownfish',
    label: '橙白小丑鱼',
    lod: 0,
    file: 'clownfish-L0.glb',
    clip: 'Swim',
    seconds: 0.91,
    joints: 8,
    triangles: 10334,
    bytes: 335884,
    radius: 0.0823,
    url: clownfishL0,
  },
  {
    group: 'ocean',
    id: 'clownfish',
    label: '橙白小丑鱼',
    lod: 1,
    file: 'clownfish-L1.glb',
    clip: 'Swim',
    seconds: 0.91,
    joints: 8,
    triangles: 2554,
    bytes: 96564,
    radius: 0.0823,
    url: clownfishL1,
  },
  {
    group: 'ocean',
    id: 'blue-tang',
    label: '蓝吊鱼',
    lod: 0,
    file: 'blue-tang-L0.glb',
    clip: 'Swim',
    seconds: 1.17,
    joints: 8,
    triangles: 10334,
    bytes: 335860,
    radius: 0.1671,
    url: blueTangL0,
  },
  {
    group: 'ocean',
    id: 'blue-tang',
    label: '蓝吊鱼',
    lod: 1,
    file: 'blue-tang-L1.glb',
    clip: 'Swim',
    seconds: 1.17,
    joints: 8,
    triangles: 2554,
    bytes: 96536,
    radius: 0.167,
    url: blueTangL1,
  },
  {
    group: 'ocean',
    id: 'bannerfish',
    label: '金纹蝶鱼',
    lod: 0,
    file: 'bannerfish-L0.glb',
    clip: 'Swim',
    seconds: 1.06,
    joints: 8,
    triangles: 10334,
    bytes: 335816,
    radius: 0.1278,
    url: bannerfishL0,
  },
  {
    group: 'ocean',
    id: 'bannerfish',
    label: '金纹蝶鱼',
    lod: 1,
    file: 'bannerfish-L1.glb',
    clip: 'Swim',
    seconds: 1.06,
    joints: 8,
    triangles: 2554,
    bytes: 96496,
    radius: 0.1277,
    url: bannerfishL1,
  },
  {
    group: 'ocean',
    id: 'whale',
    label: '远洋座头鲸',
    lod: 0,
    file: 'whale-L0.glb',
    clip: 'Sounding',
    seconds: 5.1,
    joints: 8,
    triangles: 8146,
    bytes: 296760,
    radius: 8.175,
    url: whaleL0,
  },
  {
    group: 'ocean',
    id: 'whale',
    label: '远洋座头鲸',
    lod: 1,
    file: 'whale-L1.glb',
    clip: 'Sounding',
    seconds: 5.1,
    joints: 8,
    triangles: 1932,
    bytes: 78356,
    radius: 8.1749,
    url: whaleL1,
  },
  {
    group: 'ocean',
    id: 'manta',
    label: '星斑蝠鲼',
    lod: 0,
    file: 'manta-L0.glb',
    clip: 'Glide',
    seconds: 2.52,
    joints: 6,
    triangles: 9914,
    bytes: 384004,
    radius: 2.6005,
    url: mantaL0,
  },
  {
    group: 'ocean',
    id: 'manta',
    label: '星斑蝠鲼',
    lod: 1,
    file: 'manta-L1.glb',
    clip: 'Glide',
    seconds: 2.52,
    joints: 6,
    triangles: 1956,
    bytes: 77568,
    radius: 2.5996,
    url: mantaL1,
  },
  {
    group: 'ocean',
    id: 'turtle',
    label: '青背海龟',
    lod: 0,
    file: 'turtle-L0.glb',
    clip: 'Paddle',
    seconds: 2.74,
    joints: 5,
    triangles: 12214,
    bytes: 489104,
    radius: 1.1773,
    url: turtleL0,
  },
  {
    group: 'ocean',
    id: 'turtle',
    label: '青背海龟',
    lod: 1,
    file: 'turtle-L1.glb',
    clip: 'Paddle',
    seconds: 2.74,
    joints: 5,
    triangles: 3148,
    bytes: 131100,
    radius: 1.1758,
    url: turtleL1,
  },
  {
    group: 'ocean',
    id: 'moon-jelly',
    label: '月光水母',
    lod: 0,
    file: 'moon-jelly-L0.glb',
    clip: 'Pulse',
    seconds: 2.63,
    joints: 49,
    triangles: 8636,
    bytes: 345372,
    radius: 0.4545,
    url: moonJellyL0,
  },
  {
    group: 'ocean',
    id: 'moon-jelly',
    label: '月光水母',
    lod: 1,
    file: 'moon-jelly-L1.glb',
    clip: 'Pulse',
    seconds: 2.63,
    joints: 49,
    triangles: 3300,
    bytes: 170788,
    radius: 0.4545,
    url: moonJellyL1,
  },
];

export const FAUNA_BY_KEY: ReadonlyMap<string, FaunaAssetRecord> = new Map(
  FAUNA_ASSETS.map((record) => [faunaKey(record.id, record.lod), record]),
);

export const OCEAN_FAUNA_IDS: readonly OceanFaunaId[] = ["bannerfish", "blue-tang", "clownfish", "manta", "moon-jelly", "turtle", "whale"] as const;
export const FLIGHT_FAUNA_IDS: readonly FlightFaunaId[] = ["butterfly", "dragonfly", "firefly", "gull", "swallow"] as const;
