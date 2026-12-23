/**
 * WILD-03 夏野花季资产目录（25 物种、50 个 LOD GLB，全带 3.75s Breeze 风摆骨骼轨）。
 *
 * 资产唯一来源：experiments/coastal-models/wilds/models/index.json。
 */
import sunflowerL0 from '../../../../experiments/coastal-models/wilds/models/sunflower-L0.glb?url';
import sunflowerL1 from '../../../../experiments/coastal-models/wilds/models/sunflower-L1.glb?url';
import irisL0 from '../../../../experiments/coastal-models/wilds/models/iris-L0.glb?url';
import irisL1 from '../../../../experiments/coastal-models/wilds/models/iris-L1.glb?url';
import asagaoL0 from '../../../../experiments/coastal-models/wilds/models/asagao-L0.glb?url';
import asagaoL1 from '../../../../experiments/coastal-models/wilds/models/asagao-L1.glb?url';
import higanbanaL0 from '../../../../experiments/coastal-models/wilds/models/higanbana-L0.glb?url';
import higanbanaL1 from '../../../../experiments/coastal-models/wilds/models/higanbana-L1.glb?url';
import cosmosL0 from '../../../../experiments/coastal-models/wilds/models/cosmos-L0.glb?url';
import cosmosL1 from '../../../../experiments/coastal-models/wilds/models/cosmos-L1.glb?url';
import poppyL0 from '../../../../experiments/coastal-models/wilds/models/poppy-L0.glb?url';
import poppyL1 from '../../../../experiments/coastal-models/wilds/models/poppy-L1.glb?url';
import anemoneL0 from '../../../../experiments/coastal-models/wilds/models/anemone-L0.glb?url';
import anemoneL1 from '../../../../experiments/coastal-models/wilds/models/anemone-L1.glb?url';
import tulipL0 from '../../../../experiments/coastal-models/wilds/models/tulip-L0.glb?url';
import tulipL1 from '../../../../experiments/coastal-models/wilds/models/tulip-L1.glb?url';
import dandelionL0 from '../../../../experiments/coastal-models/wilds/models/dandelion-L0.glb?url';
import dandelionL1 from '../../../../experiments/coastal-models/wilds/models/dandelion-L1.glb?url';
import pappusL0 from '../../../../experiments/coastal-models/wilds/models/pappus-L0.glb?url';
import pappusL1 from '../../../../experiments/coastal-models/wilds/models/pappus-L1.glb?url';
import lotusL0 from '../../../../experiments/coastal-models/wilds/models/lotus-L0.glb?url';
import lotusL1 from '../../../../experiments/coastal-models/wilds/models/lotus-L1.glb?url';
import waterLilyL0 from '../../../../experiments/coastal-models/wilds/models/water-lily-L0.glb?url';
import waterLilyL1 from '../../../../experiments/coastal-models/wilds/models/water-lily-L1.glb?url';
import cattailL0 from '../../../../experiments/coastal-models/wilds/models/cattail-L0.glb?url';
import cattailL1 from '../../../../experiments/coastal-models/wilds/models/cattail-L1.glb?url';
import lavenderL0 from '../../../../experiments/coastal-models/wilds/models/lavender-L0.glb?url';
import lavenderL1 from '../../../../experiments/coastal-models/wilds/models/lavender-L1.glb?url';
import lupineL0 from '../../../../experiments/coastal-models/wilds/models/lupine-L0.glb?url';
import lupineL1 from '../../../../experiments/coastal-models/wilds/models/lupine-L1.glb?url';
import canolaL0 from '../../../../experiments/coastal-models/wilds/models/canola-L0.glb?url';
import canolaL1 from '../../../../experiments/coastal-models/wilds/models/canola-L1.glb?url';
import laceL0 from '../../../../experiments/coastal-models/wilds/models/lace-L0.glb?url';
import laceL1 from '../../../../experiments/coastal-models/wilds/models/lace-L1.glb?url';
import silverGrassL0 from '../../../../experiments/coastal-models/wilds/models/silver-grass-L0.glb?url';
import silverGrassL1 from '../../../../experiments/coastal-models/wilds/models/silver-grass-L1.glb?url';
import foxtailL0 from '../../../../experiments/coastal-models/wilds/models/foxtail-L0.glb?url';
import foxtailL1 from '../../../../experiments/coastal-models/wilds/models/foxtail-L1.glb?url';
import barleyL0 from '../../../../experiments/coastal-models/wilds/models/barley-L0.glb?url';
import barleyL1 from '../../../../experiments/coastal-models/wilds/models/barley-L1.glb?url';
import reedL0 from '../../../../experiments/coastal-models/wilds/models/reed-L0.glb?url';
import reedL1 from '../../../../experiments/coastal-models/wilds/models/reed-L1.glb?url';
import pinkGrassL0 from '../../../../experiments/coastal-models/wilds/models/pink-grass-L0.glb?url';
import pinkGrassL1 from '../../../../experiments/coastal-models/wilds/models/pink-grass-L1.glb?url';
import cottonL0 from '../../../../experiments/coastal-models/wilds/models/cotton-L0.glb?url';
import cottonL1 from '../../../../experiments/coastal-models/wilds/models/cotton-L1.glb?url';
import camelliaL0 from '../../../../experiments/coastal-models/wilds/models/camellia-L0.glb?url';
import camelliaL1 from '../../../../experiments/coastal-models/wilds/models/camellia-L1.glb?url';
import wallflowerL0 from '../../../../experiments/coastal-models/wilds/models/wallflower-L0.glb?url';
import wallflowerL1 from '../../../../experiments/coastal-models/wilds/models/wallflower-L1.glb?url';

export interface SummerAssetRecord {
  readonly id: string;
  readonly label: string;
  readonly lod: 0 | 1;
  readonly file: string;
  readonly clip: string;
  readonly seconds: number;
  readonly joints: number;
  readonly triangles: number;
  readonly bytes: number;
  readonly radius: number;
  readonly url: string;
}

export const summerKey = (id: string, lod: 0 | 1): string => `${id}@L${lod}`;

export const SUMMER_ASSETS: readonly SummerAssetRecord[] = [
  { id: 'sunflower', label: '向日葵', lod: 0, file: 'sunflower-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 13766, bytes: 615292, radius: 1.2223, url: sunflowerL0 },
  { id: 'sunflower', label: '向日葵', lod: 1, file: 'sunflower-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 1868, bytes: 98680, radius: 1.2222, url: sunflowerL1 },
  { id: 'iris', label: '紫鸢尾', lod: 0, file: 'iris-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 1672, bytes: 84212, radius: 0.6806, url: irisL0 },
  { id: 'iris', label: '紫鸢尾', lod: 1, file: 'iris-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 864, bytes: 49984, radius: 0.6806, url: irisL1 },
  { id: 'asagao', label: '朝颜', lod: 0, file: 'asagao-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 9028, bytes: 309896, radius: 0.934, url: asagaoL0 },
  { id: 'asagao', label: '朝颜', lod: 1, file: 'asagao-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 4192, bytes: 149552, radius: 0.934, url: asagaoL1 },
  { id: 'higanbana', label: '曼珠沙华', lod: 0, file: 'higanbana-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 13020, bytes: 633392, radius: 0.5625, url: higanbanaL0 },
  { id: 'higanbana', label: '曼珠沙华', lod: 1, file: 'higanbana-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 11530, bytes: 570452, radius: 0.5625, url: higanbanaL1 },
  { id: 'cosmos', label: '秋樱', lod: 0, file: 'cosmos-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 4620, bytes: 195320, radius: 0.5912, url: cosmosL0 },
  { id: 'cosmos', label: '秋樱', lod: 1, file: 'cosmos-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 1944, bytes: 96024, radius: 0.5912, url: cosmosL1 },
  { id: 'poppy', label: '虞美人', lod: 0, file: 'poppy-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 3612, bytes: 154700, radius: 0.5022, url: poppyL0 },
  { id: 'poppy', label: '虞美人', lod: 1, file: 'poppy-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 1512, bytes: 76136, radius: 0.5022, url: poppyL1 },
  { id: 'anemone', label: '白银莲', lod: 0, file: 'anemone-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 4284, bytes: 181776, radius: 0.4367, url: anemoneL0 },
  { id: 'anemone', label: '白银莲', lod: 1, file: 'anemone-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 1800, bytes: 89388, radius: 0.4367, url: anemoneL1 },
  { id: 'tulip', label: '郁金香', lod: 0, file: 'tulip-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 5614, bytes: 223208, radius: 0.5513, url: tulipL0 },
  { id: 'tulip', label: '郁金香', lod: 1, file: 'tulip-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 3024, bytes: 130048, radius: 0.5513, url: tulipL1 },
  { id: 'dandelion', label: '蒲公英', lod: 0, file: 'dandelion-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 5004, bytes: 267332, radius: 0.4222, url: dandelionL0 },
  { id: 'dandelion', label: '蒲公英', lod: 1, file: 'dandelion-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 2376, bytes: 131464, radius: 0.4227, url: dandelionL1 },
  { id: 'pappus', label: '蒲公英绒球', lod: 0, file: 'pappus-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 18498, bytes: 1105588, radius: 0.338, url: pappusL0 },
  { id: 'pappus', label: '蒲公英绒球', lod: 1, file: 'pappus-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 7212, bytes: 434788, radius: 0.3377, url: pappusL1 },
  { id: 'lotus', label: '粉荷', lod: 0, file: 'lotus-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 3535, bytes: 139512, radius: 1.044, url: lotusL0 },
  { id: 'lotus', label: '粉荷', lod: 1, file: 'lotus-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 1666, bytes: 70112, radius: 1.0419, url: lotusL1 },
  { id: 'water-lily', label: '白睡莲', lod: 0, file: 'water-lily-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 3791, bytes: 153336, radius: 0.774, url: waterLilyL0 },
  { id: 'water-lily', label: '白睡莲', lod: 1, file: 'water-lily-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 1794, bytes: 78560, radius: 0.7727, url: waterLilyL1 },
  { id: 'cattail', label: '香蒲', lod: 0, file: 'cattail-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 2880, bytes: 133312, radius: 1.5707, url: cattailL0 },
  { id: 'cattail', label: '香蒲', lod: 1, file: 'cattail-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 1404, bytes: 71744, radius: 1.5707, url: cattailL1 },
  { id: 'lavender', label: '薰衣草', lod: 0, file: 'lavender-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 18090, bytes: 726160, radius: 0.653, url: lavenderL0 },
  { id: 'lavender', label: '薰衣草', lod: 1, file: 'lavender-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 4320, bytes: 205048, radius: 0.6505, url: lavenderL1 },
  { id: 'lupine', label: '羽扇豆', lod: 0, file: 'lupine-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 18090, bytes: 726152, radius: 0.879, url: lupineL0 },
  { id: 'lupine', label: '羽扇豆', lod: 1, file: 'lupine-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 4320, bytes: 205044, radius: 0.8743, url: lupineL1 },
  { id: 'canola', label: '油菜花', lod: 0, file: 'canola-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 26010, bytes: 1286896, radius: 0.9291, url: canolaL0 },
  { id: 'canola', label: '油菜花', lod: 1, file: 'canola-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 10800, bytes: 565344, radius: 0.9238, url: canolaL1 },
  { id: 'lace', label: '白花伞序', lod: 0, file: 'lace-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 28210, bytes: 1286356, radius: 0.7162, url: laceL0 },
  { id: 'lace', label: '白花伞序', lod: 1, file: 'lace-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 6720, bytes: 318596, radius: 0.7114, url: laceL1 },
  { id: 'silver-grass', label: '芒草', lod: 0, file: 'silver-grass-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 14190, bytes: 710252, radius: 1.4694, url: silverGrassL0 },
  { id: 'silver-grass', label: '芒草', lod: 1, file: 'silver-grass-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 7020, bytes: 362664, radius: 1.4631, url: silverGrassL1 },
  { id: 'foxtail', label: '狗尾草', lod: 0, file: 'foxtail-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 14190, bytes: 710232, radius: 0.6201, url: foxtailL0 },
  { id: 'foxtail', label: '狗尾草', lod: 1, file: 'foxtail-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 7020, bytes: 362644, radius: 0.6181, url: foxtailL1 },
  { id: 'barley', label: '海风大麦', lod: 0, file: 'barley-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 14190, bytes: 710240, radius: 0.9109, url: barleyL0 },
  { id: 'barley', label: '海风大麦', lod: 1, file: 'barley-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 7020, bytes: 362652, radius: 0.9067, url: barleyL1 },
  { id: 'reed', label: '芦苇', lod: 0, file: 'reed-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 14190, bytes: 710224, radius: 1.5947, url: reedL0 },
  { id: 'reed', label: '芦苇', lod: 1, file: 'reed-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 7020, bytes: 362636, radius: 1.5868, url: reedL1 },
  { id: 'pink-grass', label: '粉黛乱子草', lod: 0, file: 'pink-grass-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 14190, bytes: 710236, radius: 0.7988, url: pinkGrassL0 },
  { id: 'pink-grass', label: '粉黛乱子草', lod: 1, file: 'pink-grass-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 7020, bytes: 362648, radius: 0.797, url: pinkGrassL1 },
  { id: 'cotton', label: '棉桃', lod: 0, file: 'cotton-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 8508, bytes: 355728, radius: 0.7066, url: cottonL0 },
  { id: 'cotton', label: '棉桃', lod: 1, file: 'cotton-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 7848, bytes: 324984, radius: 0.7066, url: cottonL1 },
  { id: 'camellia', label: '冬山茶', lod: 0, file: 'camellia-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 13888, bytes: 664608, radius: 1.2926, url: camelliaL0 },
  { id: 'camellia', label: '冬山茶', lod: 1, file: 'camellia-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 5824, bytes: 312084, radius: 1.3484, url: camelliaL1 },
  { id: 'wallflower', label: '绣球花径', lod: 0, file: 'wallflower-L0.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 28884, bytes: 1391548, radius: 0.721, url: wallflowerL0 },
  { id: 'wallflower', label: '绣球花径', lod: 1, file: 'wallflower-L1.glb', clip: 'Breeze', seconds: 3.75, joints: 3, triangles: 5688, bytes: 261344, radius: 0.7268, url: wallflowerL1 },
];

export const SUMMER_BY_KEY: ReadonlyMap<string, SummerAssetRecord> = new Map(
  SUMMER_ASSETS.map((record) => [summerKey(record.id, record.lod), record]),
);

export const SUMMER_IDS: readonly string[] = ["anemone", "asagao", "barley", "camellia", "canola", "cattail", "cosmos", "cotton", "dandelion", "foxtail", "higanbana", "iris", "lace", "lavender", "lotus", "lupine", "pappus", "pink-grass", "poppy", "reed", "silver-grass", "sunflower", "tulip", "wallflower", "water-lily"] as const;
