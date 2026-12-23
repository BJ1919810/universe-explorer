/**
 * WILD-02 冰火地貌与异星植物静态资产目录（geo 15 款 + flora 24 款 = 39 物种、93 个 LOD GLB）。
 *
 * 资产唯一来源：experiments/coastal-models/wilds/models/index.json。
 * 全为静态网格，直接复用 ECO-02B 的 GlbLoader + AssetStore<LoadedGlb> 静态合批实例化管线。
 */
import cathedralL0 from '../../../../experiments/coastal-models/wilds/models/cathedral-L0.glb?url';
import cathedralL1 from '../../../../experiments/coastal-models/wilds/models/cathedral-L1.glb?url';
import chandelierL0 from '../../../../experiments/coastal-models/wilds/models/chandelier-L0.glb?url';
import chandelierL1 from '../../../../experiments/coastal-models/wilds/models/chandelier-L1.glb?url';
import beaconL0 from '../../../../experiments/coastal-models/wilds/models/beacon-L0.glb?url';
import beaconL1 from '../../../../experiments/coastal-models/wilds/models/beacon-L1.glb?url';
import spindleL0 from '../../../../experiments/coastal-models/wilds/models/spindle-L0.glb?url';
import spindleL1 from '../../../../experiments/coastal-models/wilds/models/spindle-L1.glb?url';
import glassBloomL0 from '../../../../experiments/coastal-models/wilds/models/glass-bloom-L0.glb?url';
import glassBloomL1 from '../../../../experiments/coastal-models/wilds/models/glass-bloom-L1.glb?url';
import prismaticL0 from '../../../../experiments/coastal-models/wilds/models/prismatic-L0.glb?url';
import prismaticL1 from '../../../../experiments/coastal-models/wilds/models/prismatic-L1.glb?url';
import sunSailL0 from '../../../../experiments/coastal-models/wilds/models/sun-sail-L0.glb?url';
import sunSailL1 from '../../../../experiments/coastal-models/wilds/models/sun-sail-L1.glb?url';
import skyFernL0 from '../../../../experiments/coastal-models/wilds/models/sky-fern-L0.glb?url';
import skyFernL1 from '../../../../experiments/coastal-models/wilds/models/sky-fern-L1.glb?url';
import balloonsL0 from '../../../../experiments/coastal-models/wilds/models/balloons-L0.glb?url';
import balloonsL1 from '../../../../experiments/coastal-models/wilds/models/balloons-L1.glb?url';
import skyHarpL0 from '../../../../experiments/coastal-models/wilds/models/sky-harp-L0.glb?url';
import skyHarpL1 from '../../../../experiments/coastal-models/wilds/models/sky-harp-L1.glb?url';
import aeroseedL0 from '../../../../experiments/coastal-models/wilds/models/aeroseed-L0.glb?url';
import aeroseedL1 from '../../../../experiments/coastal-models/wilds/models/aeroseed-L1.glb?url';
import archVineL0 from '../../../../experiments/coastal-models/wilds/models/arch-vine-L0.glb?url';
import archVineL1 from '../../../../experiments/coastal-models/wilds/models/arch-vine-L1.glb?url';
import ironLotusL0 from '../../../../experiments/coastal-models/wilds/models/iron-lotus-L0.glb?url';
import ironLotusL1 from '../../../../experiments/coastal-models/wilds/models/iron-lotus-L1.glb?url';
import bastionL0 from '../../../../experiments/coastal-models/wilds/models/bastion-L0.glb?url';
import bastionL1 from '../../../../experiments/coastal-models/wilds/models/bastion-L1.glb?url';
import spikePadL0 from '../../../../experiments/coastal-models/wilds/models/spike-pad-L0.glb?url';
import spikePadL1 from '../../../../experiments/coastal-models/wilds/models/spike-pad-L1.glb?url';
import crownCoralL0 from '../../../../experiments/coastal-models/wilds/models/crown-coral-L0.glb?url';
import crownCoralL1 from '../../../../experiments/coastal-models/wilds/models/crown-coral-L1.glb?url';
import scaleDomeL0 from '../../../../experiments/coastal-models/wilds/models/scale-dome-L0.glb?url';
import scaleDomeL1 from '../../../../experiments/coastal-models/wilds/models/scale-dome-L1.glb?url';
import wheelL0 from '../../../../experiments/coastal-models/wilds/models/wheel-L0.glb?url';
import wheelL1 from '../../../../experiments/coastal-models/wilds/models/wheel-L1.glb?url';
import vesperL0 from '../../../../experiments/coastal-models/wilds/models/vesper-L0.glb?url';
import vesperL1 from '../../../../experiments/coastal-models/wilds/models/vesper-L1.glb?url';
import heliotropeL0 from '../../../../experiments/coastal-models/wilds/models/heliotrope-L0.glb?url';
import heliotropeL1 from '../../../../experiments/coastal-models/wilds/models/heliotrope-L1.glb?url';
import wineSpireL0 from '../../../../experiments/coastal-models/wilds/models/wine-spire-L0.glb?url';
import wineSpireL1 from '../../../../experiments/coastal-models/wilds/models/wine-spire-L1.glb?url';
import copperL0 from '../../../../experiments/coastal-models/wilds/models/copper-L0.glb?url';
import copperL1 from '../../../../experiments/coastal-models/wilds/models/copper-L1.glb?url';
import umbraL0 from '../../../../experiments/coastal-models/wilds/models/umbra-L0.glb?url';
import umbraL1 from '../../../../experiments/coastal-models/wilds/models/umbra-L1.glb?url';
import bloodfruitL0 from '../../../../experiments/coastal-models/wilds/models/bloodfruit-L0.glb?url';
import bloodfruitL1 from '../../../../experiments/coastal-models/wilds/models/bloodfruit-L1.glb?url';
import tongueL0 from '../../../../experiments/coastal-models/wilds/models/tongue-L0.glb?url';
import tongueL1 from '../../../../experiments/coastal-models/wilds/models/tongue-L1.glb?url';
import tongueL2 from '../../../../experiments/coastal-models/wilds/models/tongue-L2.glb?url';
import seracL0 from '../../../../experiments/coastal-models/wilds/models/serac-L0.glb?url';
import seracL1 from '../../../../experiments/coastal-models/wilds/models/serac-L1.glb?url';
import seracL2 from '../../../../experiments/coastal-models/wilds/models/serac-L2.glb?url';
import crevasseL0 from '../../../../experiments/coastal-models/wilds/models/crevasse-L0.glb?url';
import crevasseL1 from '../../../../experiments/coastal-models/wilds/models/crevasse-L1.glb?url';
import crevasseL2 from '../../../../experiments/coastal-models/wilds/models/crevasse-L2.glb?url';
import icebergL0 from '../../../../experiments/coastal-models/wilds/models/iceberg-L0.glb?url';
import icebergL1 from '../../../../experiments/coastal-models/wilds/models/iceberg-L1.glb?url';
import icebergL2 from '../../../../experiments/coastal-models/wilds/models/iceberg-L2.glb?url';
import iceArcL0 from '../../../../experiments/coastal-models/wilds/models/ice-arc-L0.glb?url';
import iceArcL1 from '../../../../experiments/coastal-models/wilds/models/ice-arc-L1.glb?url';
import iceArcL2 from '../../../../experiments/coastal-models/wilds/models/ice-arc-L2.glb?url';
import lavaTubeL0 from '../../../../experiments/coastal-models/wilds/models/lava-tube-L0.glb?url';
import lavaTubeL1 from '../../../../experiments/coastal-models/wilds/models/lava-tube-L1.glb?url';
import lavaTubeL2 from '../../../../experiments/coastal-models/wilds/models/lava-tube-L2.glb?url';
import magmaL0 from '../../../../experiments/coastal-models/wilds/models/magma-L0.glb?url';
import magmaL1 from '../../../../experiments/coastal-models/wilds/models/magma-L1.glb?url';
import magmaL2 from '../../../../experiments/coastal-models/wilds/models/magma-L2.glb?url';
import impactL0 from '../../../../experiments/coastal-models/wilds/models/impact-L0.glb?url';
import impactL1 from '../../../../experiments/coastal-models/wilds/models/impact-L1.glb?url';
import impactL2 from '../../../../experiments/coastal-models/wilds/models/impact-L2.glb?url';
import craterChainL0 from '../../../../experiments/coastal-models/wilds/models/crater-chain-L0.glb?url';
import craterChainL1 from '../../../../experiments/coastal-models/wilds/models/crater-chain-L1.glb?url';
import craterChainL2 from '../../../../experiments/coastal-models/wilds/models/crater-chain-L2.glb?url';
import obsidianL0 from '../../../../experiments/coastal-models/wilds/models/obsidian-L0.glb?url';
import obsidianL1 from '../../../../experiments/coastal-models/wilds/models/obsidian-L1.glb?url';
import obsidianL2 from '../../../../experiments/coastal-models/wilds/models/obsidian-L2.glb?url';
import barchanL0 from '../../../../experiments/coastal-models/wilds/models/barchan-L0.glb?url';
import barchanL1 from '../../../../experiments/coastal-models/wilds/models/barchan-L1.glb?url';
import barchanL2 from '../../../../experiments/coastal-models/wilds/models/barchan-L2.glb?url';
import starDuneL0 from '../../../../experiments/coastal-models/wilds/models/star-dune-L0.glb?url';
import starDuneL1 from '../../../../experiments/coastal-models/wilds/models/star-dune-L1.glb?url';
import starDuneL2 from '../../../../experiments/coastal-models/wilds/models/star-dune-L2.glb?url';
import waveStoneL0 from '../../../../experiments/coastal-models/wilds/models/wave-stone-L0.glb?url';
import waveStoneL1 from '../../../../experiments/coastal-models/wilds/models/wave-stone-L1.glb?url';
import waveStoneL2 from '../../../../experiments/coastal-models/wilds/models/wave-stone-L2.glb?url';
import terracesL0 from '../../../../experiments/coastal-models/wilds/models/terraces-L0.glb?url';
import terracesL1 from '../../../../experiments/coastal-models/wilds/models/terraces-L1.glb?url';
import terracesL2 from '../../../../experiments/coastal-models/wilds/models/terraces-L2.glb?url';
import yardangL0 from '../../../../experiments/coastal-models/wilds/models/yardang-L0.glb?url';
import yardangL1 from '../../../../experiments/coastal-models/wilds/models/yardang-L1.glb?url';
import yardangL2 from '../../../../experiments/coastal-models/wilds/models/yardang-L2.glb?url';

export type GeoFloraGroup = 'geo' | 'flora';

export interface GeoFloraAssetRecord {
  readonly group: GeoFloraGroup;
  readonly id: string;
  readonly label: string;
  readonly lod: 0 | 1 | 2;
  readonly file: string;
  readonly triangles: number;
  readonly bytes: number;
  readonly radius: number;
  /** 局部包围盒底缘 Y（米），地貌可按此轻微埋入地表防悬空。 */
  readonly minY: number;
  readonly url: string;
}

export const geoFloraKey = (id: string, lod: 0 | 1 | 2): string => `${id}@L${lod}`;

export const GEO_FLORA_ASSETS: readonly GeoFloraAssetRecord[] = [
  { group: 'flora', id: 'cathedral', label: '穹蓝灯伞', lod: 0, file: 'cathedral-L0.glb', triangles: 36490, bytes: 865948, radius: 4.9343, minY: -0.0893, url: cathedralL0 },
  { group: 'flora', id: 'cathedral', label: '穹蓝灯伞', lod: 1, file: 'cathedral-L1.glb', triangles: 17162, bytes: 429040, radius: 4.9283, minY: -0.0866, url: cathedralL1 },
  { group: 'flora', id: 'chandelier', label: '垂星花序', lod: 0, file: 'chandelier-L0.glb', triangles: 7824, bytes: 185316, radius: 2.0647, minY: 0, url: chandelierL0 },
  { group: 'flora', id: 'chandelier', label: '垂星花序', lod: 1, file: 'chandelier-L1.glb', triangles: 3584, bytes: 90204, radius: 2.064, minY: 0, url: chandelierL1 },
  { group: 'flora', id: 'beacon', label: '夜潮孢子苔', lod: 0, file: 'beacon-L0.glb', triangles: 24408, bytes: 586876, radius: 1.0112, minY: -0.0077, url: beaconL0 },
  { group: 'flora', id: 'beacon', label: '夜潮孢子苔', lod: 1, file: 'beacon-L1.glb', triangles: 6642, bytes: 163092, radius: 1.0102, minY: -0.0077, url: beaconL1 },
  { group: 'flora', id: 'spindle', label: '螺旋信标', lod: 0, file: 'spindle-L0.glb', triangles: 5928, bytes: 154584, radius: 2.5061, minY: -0.0659, url: spindleL0 },
  { group: 'flora', id: 'spindle', label: '螺旋信标', lod: 1, file: 'spindle-L1.glb', triangles: 4916, bytes: 131208, radius: 2.5049, minY: -0.0664, url: spindleL1 },
  { group: 'flora', id: 'glass-bloom', label: '琉璃夜莲', lod: 0, file: 'glass-bloom-L0.glb', triangles: 2436, bytes: 74060, radius: 1.6847, minY: -0.0927, url: glassBloomL0 },
  { group: 'flora', id: 'glass-bloom', label: '琉璃夜莲', lod: 1, file: 'glass-bloom-L1.glb', triangles: 1280, bytes: 42092, radius: 1.6844, minY: -0.0927, url: glassBloomL1 },
  { group: 'flora', id: 'prismatic', label: '六棱晶丛', lod: 0, file: 'prismatic-L0.glb', triangles: 10962, bytes: 256028, radius: 1.7406, minY: 0, url: prismaticL0 },
  { group: 'flora', id: 'prismatic', label: '六棱晶丛', lod: 1, file: 'prismatic-L1.glb', triangles: 3948, bytes: 112216, radius: 1.7404, minY: 0, url: prismaticL1 },
  { group: 'flora', id: 'sun-sail', label: '风帆巨叶', lod: 0, file: 'sun-sail-L0.glb', triangles: 13034, bytes: 341764, radius: 8.1203, minY: -0.136, url: sunSailL0 },
  { group: 'flora', id: 'sun-sail', label: '风帆巨叶', lod: 1, file: 'sun-sail-L1.glb', triangles: 1792, bytes: 42240, radius: 8.1033, minY: -0.1454, url: sunSailL1 },
  { group: 'flora', id: 'sky-fern', label: '凌空巨蕨', lod: 0, file: 'sky-fern-L0.glb', triangles: 12558, bytes: 357168, radius: 13.1607, minY: -0.1194, url: skyFernL0 },
  { group: 'flora', id: 'sky-fern', label: '凌空巨蕨', lod: 1, file: 'sky-fern-L1.glb', triangles: 6552, bytes: 202096, radius: 13.158, minY: -0.1194, url: skyFernL1 },
  { group: 'flora', id: 'balloons', label: '浮囊花林', lod: 0, file: 'balloons-L0.glb', triangles: 27456, bytes: 615300, radius: 5.5727, minY: -0.0462, url: balloonsL0 },
  { group: 'flora', id: 'balloons', label: '浮囊花林', lod: 1, file: 'balloons-L1.glb', triangles: 12936, bytes: 299020, radius: 5.5689, minY: -0.0392, url: balloonsL1 },
  { group: 'flora', id: 'sky-harp', label: '弧弦树', lod: 0, file: 'sky-harp-L0.glb', triangles: 9380, bytes: 238836, radius: 6.3527, minY: -0.1252, url: skyHarpL0 },
  { group: 'flora', id: 'sky-harp', label: '弧弦树', lod: 1, file: 'sky-harp-L1.glb', triangles: 3920, bytes: 111148, radius: 6.3322, minY: -0.1268, url: skyHarpL1 },
  { group: 'flora', id: 'aeroseed', label: '长绒伞果', lod: 0, file: 'aeroseed-L0.glb', triangles: 8738, bytes: 300592, radius: 2.6249, minY: -0.0071, url: aeroseedL0 },
  { group: 'flora', id: 'aeroseed', label: '长绒伞果', lod: 1, file: 'aeroseed-L1.glb', triangles: 2184, bytes: 76880, radius: 2.6117, minY: -0.0078, url: aeroseedL1 },
  { group: 'flora', id: 'arch-vine', label: '悬灯蔓桥', lod: 0, file: 'arch-vine-L0.glb', triangles: 10494, bytes: 283236, radius: 7.9363, minY: -0.1147, url: archVineL0 },
  { group: 'flora', id: 'arch-vine', label: '悬灯蔓桥', lod: 1, file: 'arch-vine-L1.glb', triangles: 4902, bytes: 148548, radius: 7.9281, minY: -0.102, url: archVineL1 },
  { group: 'flora', id: 'iron-lotus', label: '铁甲莲', lod: 0, file: 'iron-lotus-L0.glb', triangles: 3528, bytes: 133616, radius: 2.0755, minY: 0.0091, url: ironLotusL0 },
  { group: 'flora', id: 'iron-lotus', label: '铁甲莲', lod: 1, file: 'iron-lotus-L1.glb', triangles: 1960, bytes: 80300, radius: 2.0752, minY: 0.0091, url: ironLotusL1 },
  { group: 'flora', id: 'bastion', label: '堡垒榕', lod: 0, file: 'bastion-L0.glb', triangles: 4404, bytes: 161292, radius: 4.0946, minY: -0.3295, url: bastionL0 },
  { group: 'flora', id: 'bastion', label: '堡垒榕', lod: 1, file: 'bastion-L1.glb', triangles: 2492, bytes: 97620, radius: 4.0978, minY: -0.3417, url: bastionL1 },
  { group: 'flora', id: 'spike-pad', label: '磁刺垫草', lod: 0, file: 'spike-pad-L0.glb', triangles: 6784, bytes: 220128, radius: 2.0792, minY: -0.2491, url: spikePadL0 },
  { group: 'flora', id: 'spike-pad', label: '磁刺垫草', lod: 1, file: 'spike-pad-L1.glb', triangles: 4480, bytes: 133724, radius: 2.0663, minY: -0.2491, url: spikePadL1 },
  { group: 'flora', id: 'crown-coral', label: '陆生杯珊瑚', lod: 0, file: 'crown-coral-L0.glb', triangles: 5472, bytes: 130756, radius: 2.168, minY: 0, url: crownCoralL0 },
  { group: 'flora', id: 'crown-coral', label: '陆生杯珊瑚', lod: 1, file: 'crown-coral-L1.glb', triangles: 2736, bytes: 66460, radius: 2.1622, minY: 0, url: crownCoralL1 },
  { group: 'flora', id: 'scale-dome', label: '鳞盾球', lod: 0, file: 'scale-dome-L0.glb', triangles: 4512, bytes: 133584, radius: 2.1197, minY: -0.44, url: scaleDomeL0 },
  { group: 'flora', id: 'scale-dome', label: '鳞盾球', lod: 1, file: 'scale-dome-L1.glb', triangles: 1500, bytes: 44776, radius: 2.1054, minY: -0.44, url: scaleDomeL1 },
  { group: 'flora', id: 'wheel', label: '贴地轮辐花', lod: 0, file: 'wheel-L0.glb', triangles: 4950, bytes: 166836, radius: 2.0157, minY: -0.0832, url: wheelL0 },
  { group: 'flora', id: 'wheel', label: '贴地轮辐花', lod: 1, file: 'wheel-L1.glb', triangles: 2854, bytes: 103576, radius: 2.016, minY: -0.0824, url: wheelL1 },
  { group: 'flora', id: 'vesper', label: '暮星折扇', lod: 0, file: 'vesper-L0.glb', triangles: 5644, bytes: 136364, radius: 3.2105, minY: -0.0359, url: vesperL0 },
  { group: 'flora', id: 'vesper', label: '暮星折扇', lod: 1, file: 'vesper-L1.glb', triangles: 1683, bytes: 47384, radius: 3.2113, minY: -0.0376, url: vesperL1 },
  { group: 'flora', id: 'heliotrope', label: '向恒星花轮', lod: 0, file: 'heliotrope-L0.glb', triangles: 6016, bytes: 185280, radius: 2.9511, minY: -0.0321, url: heliotropeL0 },
  { group: 'flora', id: 'heliotrope', label: '向恒星花轮', lod: 1, file: 'heliotrope-L1.glb', triangles: 3216, bytes: 102848, radius: 2.9462, minY: -0.0321, url: heliotropeL1 },
  { group: 'flora', id: 'wine-spire', label: '赤穗旋塔', lod: 0, file: 'wine-spire-L0.glb', triangles: 6636, bytes: 209104, radius: 2.6551, minY: -0.0288, url: wineSpireL0 },
  { group: 'flora', id: 'wine-spire', label: '赤穗旋塔', lod: 1, file: 'wine-spire-L1.glb', triangles: 2128, bytes: 73860, radius: 2.5976, minY: -0.0288, url: wineSpireL1 },
  { group: 'flora', id: 'copper', label: '铜翼草', lod: 0, file: 'copper-L0.glb', triangles: 39102, bytes: 1023068, radius: 2.0322, minY: -0.0222, url: copperL0 },
  { group: 'flora', id: 'copper', label: '铜翼草', lod: 1, file: 'copper-L1.glb', triangles: 5376, bytes: 124504, radius: 2.0288, minY: -0.0223, url: copperL1 },
  { group: 'flora', id: 'umbra', label: '墨冠偏树', lod: 0, file: 'umbra-L0.glb', triangles: 21920, bytes: 819784, radius: 4.341, minY: -0.0845, url: umbraL0 },
  { group: 'flora', id: 'umbra', label: '墨冠偏树', lod: 1, file: 'umbra-L1.glb', triangles: 12222, bytes: 491140, radius: 4.3405, minY: -0.0845, url: umbraL1 },
  { group: 'flora', id: 'bloodfruit', label: '绛珠果簇', lod: 0, file: 'bloodfruit-L0.glb', triangles: 15696, bytes: 401064, radius: 1.9424, minY: -0.0198, url: bloodfruitL0 },
  { group: 'flora', id: 'bloodfruit', label: '绛珠果簇', lod: 1, file: 'bloodfruit-L1.glb', triangles: 5952, bytes: 177280, radius: 1.9389, minY: -0.0198, url: bloodfruitL1 },
  { group: 'geo', id: 'tongue', label: '碎裂冰川舌', lod: 0, file: 'tongue-L0.glb', triangles: 16800, bytes: 646232, radius: 89.5035, minY: -5.32, url: tongueL0 },
  { group: 'geo', id: 'tongue', label: '碎裂冰川舌', lod: 1, file: 'tongue-L1.glb', triangles: 8400, bytes: 340472, radius: 89.5534, minY: -5.32, url: tongueL1 },
  { group: 'geo', id: 'tongue', label: '碎裂冰川舌', lod: 2, file: 'tongue-L2.glb', triangles: 3600, bytes: 163828, radius: 89.3977, minY: -5.32, url: tongueL2 },
  { group: 'geo', id: 'serac', label: '崩裂冰壁', lod: 0, file: 'serac-L0.glb', triangles: 5040, bytes: 194644, radius: 82.2277, minY: -7.42, url: seracL0 },
  { group: 'geo', id: 'serac', label: '崩裂冰壁', lod: 1, file: 'serac-L1.glb', triangles: 2520, bytes: 102908, radius: 82.2587, minY: -7.42, url: seracL1 },
  { group: 'geo', id: 'serac', label: '崩裂冰壁', lod: 2, file: 'serac-L2.glb', triangles: 1080, bytes: 49916, radius: 82.0527, minY: -7.42, url: seracL2 },
  { group: 'geo', id: 'crevasse', label: '冰裂谷', lod: 0, file: 'crevasse-L0.glb', triangles: 12584, bytes: 480536, radius: 60.5796, minY: -19, url: crevasseL0 },
  { group: 'geo', id: 'crevasse', label: '冰裂谷', lod: 1, file: 'crevasse-L1.glb', triangles: 6424, bytes: 256308, radius: 60.5867, minY: -19, url: crevasseL1 },
  { group: 'geo', id: 'crevasse', label: '冰裂谷', lod: 2, file: 'crevasse-L2.glb', triangles: 2904, bytes: 126768, radius: 60.2255, minY: -19, url: crevasseL2 },
  { group: 'geo', id: 'iceberg', label: '漂流蓝冰山', lod: 0, file: 'iceberg-L0.glb', triangles: 2660, bytes: 103252, radius: 43.7159, minY: -8.2, url: icebergL0 },
  { group: 'geo', id: 'iceberg', label: '漂流蓝冰山', lod: 1, file: 'iceberg-L1.glb', triangles: 1330, bytes: 54840, radius: 43.5612, minY: -8.2, url: icebergL1 },
  { group: 'geo', id: 'iceberg', label: '漂流蓝冰山', lod: 2, file: 'iceberg-L2.glb', triangles: 570, bytes: 26864, radius: 43.4262, minY: -8.2, url: icebergL2 },
  { group: 'geo', id: 'ice-arc', label: '冰蓝长廊', lod: 0, file: 'ice-arc-L0.glb', triangles: 6498, bytes: 217680, radius: 21.6789, minY: -1.17, url: iceArcL0 },
  { group: 'geo', id: 'ice-arc', label: '冰蓝长廊', lod: 1, file: 'ice-arc-L1.glb', triangles: 2718, bytes: 90892, radius: 21.5217, minY: -1.17, url: iceArcL1 },
  { group: 'geo', id: 'ice-arc', label: '冰蓝长廊', lod: 2, file: 'ice-arc-L2.glb', triangles: 1290, bytes: 44520, radius: 21.0876, minY: -1.17, url: iceArcL2 },
  { group: 'geo', id: 'lava-tube', label: '熔岩隧道', lod: 0, file: 'lava-tube-L0.glb', triangles: 7238, bytes: 233568, radius: 21.0088, minY: -0.65, url: lavaTubeL0 },
  { group: 'geo', id: 'lava-tube', label: '熔岩隧道', lod: 1, file: 'lava-tube-L1.glb', triangles: 3458, bytes: 106780, radius: 20.9181, minY: -0.65, url: lavaTubeL1 },
  { group: 'geo', id: 'lava-tube', label: '熔岩隧道', lod: 2, file: 'lava-tube-L2.glb', triangles: 2030, bytes: 60408, radius: 20.8052, minY: -0.65, url: lavaTubeL2 },
  { group: 'geo', id: 'magma', label: '赤脉火山', lod: 0, file: 'magma-L0.glb', triangles: 18756, bytes: 582212, radius: 386.6, minY: -4, url: magmaL0 },
  { group: 'geo', id: 'magma', label: '赤脉火山', lod: 1, file: 'magma-L1.glb', triangles: 7606, bytes: 219256, radius: 384.7677, minY: -4, url: magmaL1 },
  { group: 'geo', id: 'magma', label: '赤脉火山', lod: 2, file: 'magma-L2.glb', triangles: 3182, bytes: 85020, radius: 386.0588, minY: -4, url: magmaL2 },
  { group: 'geo', id: 'impact', label: '中央峰冲击坑', lod: 0, file: 'impact-L0.glb', triangles: 13500, bytes: 468572, radius: 328.2874, minY: -22.6322, url: impactL0 },
  { group: 'geo', id: 'impact', label: '中央峰冲击坑', lod: 1, file: 'impact-L1.glb', triangles: 3956, bytes: 140488, radius: 326.6672, minY: -22.1796, url: impactL1 },
  { group: 'geo', id: 'impact', label: '中央峰冲击坑', lod: 2, file: 'impact-L2.glb', triangles: 1008, bytes: 37784, radius: 327.7569, minY: -20.9221, url: impactL2 },
  { group: 'geo', id: 'crater-chain', label: '次生坑链', lod: 0, file: 'crater-chain-L0.glb', triangles: 5292, bytes: 128628, radius: 173.0998, minY: -6.9158, url: craterChainL0 },
  { group: 'geo', id: 'crater-chain', label: '次生坑链', lod: 1, file: 'crater-chain-L1.glb', triangles: 3024, bytes: 74196, radius: 173.0224, minY: -6.9158, url: craterChainL1 },
  { group: 'geo', id: 'crater-chain', label: '次生坑链', lod: 2, file: 'crater-chain-L2.glb', triangles: 1764, bytes: 43956, radius: 172.6022, minY: -6.9158, url: craterChainL2 },
  { group: 'geo', id: 'obsidian', label: '黑曜脊林', lod: 0, file: 'obsidian-L0.glb', triangles: 3456, bytes: 132728, radius: 19.7682, minY: -1.163, url: obsidianL0 },
  { group: 'geo', id: 'obsidian', label: '黑曜脊林', lod: 1, file: 'obsidian-L1.glb', triangles: 2160, bytes: 88664, radius: 19.7496, minY: -1.163, url: obsidianL1 },
  { group: 'geo', id: 'obsidian', label: '黑曜脊林', lod: 2, file: 'obsidian-L2.glb', triangles: 1296, bytes: 59284, radius: 19.6726, minY: -1.163, url: obsidianL2 },
  { group: 'geo', id: 'barchan', label: '新月沙丘海', lod: 0, file: 'barchan-L0.glb', triangles: 60200, bytes: 1233320, radius: 165.0761, minY: -3.1629, url: barchanL0 },
  { group: 'geo', id: 'barchan', label: '新月沙丘海', lod: 1, file: 'barchan-L1.glb', triangles: 15680, bytes: 329780, radius: 165.0699, minY: -3.159, url: barchanL1 },
  { group: 'geo', id: 'barchan', label: '新月沙丘海', lod: 2, file: 'barchan-L2.glb', triangles: 3360, bytes: 75140, radius: 165.0566, minY: -3.1291, url: barchanL2 },
  { group: 'geo', id: 'star-dune', label: '五臂星沙丘', lod: 0, file: 'star-dune-L0.glb', triangles: 8600, bytes: 175884, radius: 157.27, minY: -1, url: starDuneL0 },
  { group: 'geo', id: 'star-dune', label: '五臂星沙丘', lod: 1, file: 'star-dune-L1.glb', triangles: 2240, bytes: 47448, radius: 156.6585, minY: -1, url: starDuneL1 },
  { group: 'geo', id: 'star-dune', label: '五臂星沙丘', lod: 2, file: 'star-dune-L2.glb', triangles: 480, bytes: 11340, radius: 156.5768, minY: -1, url: starDuneL2 },
  { group: 'geo', id: 'wave-stone', label: '风刻流纹峡', lod: 0, file: 'wave-stone-L0.glb', triangles: 15720, bytes: 324496, radius: 52.693, minY: -2, url: waveStoneL0 },
  { group: 'geo', id: 'wave-stone', label: '风刻流纹峡', lod: 1, file: 'wave-stone-L1.glb', triangles: 5000, bytes: 106736, radius: 52.693, minY: -2, url: waveStoneL1 },
  { group: 'geo', id: 'wave-stone', label: '风刻流纹峡', lod: 2, file: 'wave-stone-L2.glb', triangles: 1568, bytes: 35904, radius: 52.693, minY: -2, url: waveStoneL2 },
  { group: 'geo', id: 'terraces', label: '乳白泉华梯田', lod: 0, file: 'terraces-L0.glb', triangles: 12096, bytes: 286528, radius: 25.7909, minY: -1, url: terracesL0 },
  { group: 'geo', id: 'terraces', label: '乳白泉华梯田', lod: 1, file: 'terraces-L1.glb', triangles: 7056, bytes: 168088, radius: 25.7121, minY: -1, url: terracesL1 },
  { group: 'geo', id: 'terraces', label: '乳白泉华梯田', lod: 2, file: 'terraces-L2.glb', triangles: 4032, bytes: 97020, radius: 25.6394, minY: -1, url: terracesL2 },
  { group: 'geo', id: 'yardang', label: '雅丹风蚀群', lod: 0, file: 'yardang-L0.glb', triangles: 2380, bytes: 92484, radius: 62.9812, minY: -1, url: yardangL0 },
  { group: 'geo', id: 'yardang', label: '雅丹风蚀群', lod: 1, file: 'yardang-L1.glb', triangles: 1190, bytes: 49164, radius: 62.1922, minY: -1, url: yardangL1 },
  { group: 'geo', id: 'yardang', label: '雅丹风蚀群', lod: 2, file: 'yardang-L2.glb', triangles: 510, bytes: 24132, radius: 62.8094, minY: -1, url: yardangL2 },
];

export const GEO_FLORA_BY_KEY: ReadonlyMap<string, GeoFloraAssetRecord> = new Map(
  GEO_FLORA_ASSETS.map((record) => [geoFloraKey(record.id, record.lod), record]),
);

export const GEO_IDS: readonly string[] = ["barchan", "crater-chain", "crevasse", "ice-arc", "iceberg", "impact", "lava-tube", "magma", "obsidian", "serac", "star-dune", "terraces", "tongue", "wave-stone", "yardang"] as const;
export const FLORA_IDS: readonly string[] = ["aeroseed", "arch-vine", "balloons", "bastion", "beacon", "bloodfruit", "cathedral", "chandelier", "copper", "crown-coral", "glass-bloom", "heliotrope", "iron-lotus", "prismatic", "scale-dome", "sky-fern", "sky-harp", "spike-pad", "spindle", "sun-sail", "umbra", "vesper", "wheel", "wine-spire"] as const;
