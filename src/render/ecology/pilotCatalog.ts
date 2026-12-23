/**
 * ECO-01 Wave 1 试点资产目录（19 物种、42 个原始 LOD）。
 *
 * 文件名、LOD 与模型高度来自模型室第二版 `experiments/coastal-models/models/index.json`
 * 与自然图鉴 `experiments/coastal-models/atlas/models/index.json`；
 * 单元测试逐条比对两本清单，禁止运行时扫描目录或打包其余模型。原始 GLB 只读。
 */
import pine1L0 from '../../../experiments/coastal-models/models/pine-1-L0.glb?url';
import pine1L1 from '../../../experiments/coastal-models/models/pine-1-L1.glb?url';
import pine1L2 from '../../../experiments/coastal-models/models/pine-1-L2.glb?url';
import bay1L0 from '../../../experiments/coastal-models/models/bay-1-L0.glb?url';
import bay1L1 from '../../../experiments/coastal-models/models/bay-1-L1.glb?url';
import bay1L2 from '../../../experiments/coastal-models/models/bay-1-L2.glb?url';
import birch1L0 from '../../../experiments/coastal-models/models/birch-1-L0.glb?url';
import birch1L1 from '../../../experiments/coastal-models/models/birch-1-L1.glb?url';
import birch1L2 from '../../../experiments/coastal-models/models/birch-1-L2.glb?url';
import fir1L0 from '../../../experiments/coastal-models/models/fir-1-L0.glb?url';
import fir1L1 from '../../../experiments/coastal-models/models/fir-1-L1.glb?url';
import fir1L2 from '../../../experiments/coastal-models/models/fir-1-L2.glb?url';
import grassL0 from '../../../experiments/coastal-models/models/grass-L0.glb?url';
import grassL1 from '../../../experiments/coastal-models/models/grass-L1.glb?url';
import daisyL0 from '../../../experiments/coastal-models/models/daisy-L0.glb?url';
import daisyL1 from '../../../experiments/coastal-models/models/daisy-L1.glb?url';
import goldL0 from '../../../experiments/coastal-models/models/gold-L0.glb?url';
import goldL1 from '../../../experiments/coastal-models/models/gold-L1.glb?url';
import violetL0 from '../../../experiments/coastal-models/models/violet-L0.glb?url';
import violetL1 from '../../../experiments/coastal-models/models/violet-L1.glb?url';
import flaxL0 from '../../../experiments/coastal-models/models/flax-L0.glb?url';
import flaxL1 from '../../../experiments/coastal-models/models/flax-L1.glb?url';
import oatL0 from '../../../experiments/coastal-models/models/oat-L0.glb?url';
import oatL1 from '../../../experiments/coastal-models/models/oat-L1.glb?url';
import slabL0 from '../../../experiments/coastal-models/models/slab-L0.glb?url';
import slabL1 from '../../../experiments/coastal-models/models/slab-L1.glb?url';
import mossL0 from '../../../experiments/coastal-models/models/moss-L0.glb?url';
import mossL1 from '../../../experiments/coastal-models/models/moss-L1.glb?url';
import shingleL0 from '../../../experiments/coastal-models/models/shingle-L0.glb?url';
import shingleL1 from '../../../experiments/coastal-models/models/shingle-L1.glb?url';
import fernL0 from '../../../experiments/coastal-models/models/fern-L0.glb?url';
import fernL1 from '../../../experiments/coastal-models/models/fern-L1.glb?url';
import hydrangeaL0 from '../../../experiments/coastal-models/models/hydrangea-L0.glb?url';
import hydrangeaL1 from '../../../experiments/coastal-models/models/hydrangea-L1.glb?url';
import saplingL0 from '../../../experiments/coastal-models/atlas/models/sapling-L0.glb?url';
import saplingL1 from '../../../experiments/coastal-models/atlas/models/sapling-L1.glb?url';
import nurseLogL0 from '../../../experiments/coastal-models/atlas/models/nurse-log-L0.glb?url';
import nurseLogL1 from '../../../experiments/coastal-models/atlas/models/nurse-log-L1.glb?url';
import leafFallL0 from '../../../experiments/coastal-models/atlas/models/leaf-fall-L0.glb?url';
import leafFallL1 from '../../../experiments/coastal-models/atlas/models/leaf-fall-L1.glb?url';
import amanitaL0 from '../../../experiments/coastal-models/atlas/models/amanita-L0.glb?url';
import amanitaL1 from '../../../experiments/coastal-models/atlas/models/amanita-L1.glb?url';

export type PilotAssetSource = 'models' | 'atlas';

export interface PilotAssetRecord {
  readonly id: string;
  readonly lod: number;
  readonly file: string;
  /** 原始模型包围盒高度（米），用于投影尺寸 LOD 与碰撞代理。 */
  readonly height: number;
  readonly source: PilotAssetSource;
  readonly url: string;
}

export const pilotKey = (id: string, lod: number): string => id + '@L' + lod;

export const PILOT_ASSETS: readonly PilotAssetRecord[] = [
  { id: 'pine-1', lod: 0, file: 'pine-1-L0.glb', height: 8.563, source: 'models', url: pine1L0 },
  { id: 'pine-1', lod: 1, file: 'pine-1-L1.glb', height: 8.562, source: 'models', url: pine1L1 },
  { id: 'pine-1', lod: 2, file: 'pine-1-L2.glb', height: 8.563, source: 'models', url: pine1L2 },
  { id: 'bay-1', lod: 0, file: 'bay-1-L0.glb', height: 9.051, source: 'models', url: bay1L0 },
  { id: 'bay-1', lod: 1, file: 'bay-1-L1.glb', height: 9.052, source: 'models', url: bay1L1 },
  { id: 'bay-1', lod: 2, file: 'bay-1-L2.glb', height: 9.052, source: 'models', url: bay1L2 },
  { id: 'birch-1', lod: 0, file: 'birch-1-L0.glb', height: 10.053, source: 'models', url: birch1L0 },
  { id: 'birch-1', lod: 1, file: 'birch-1-L1.glb', height: 10.055, source: 'models', url: birch1L1 },
  { id: 'birch-1', lod: 2, file: 'birch-1-L2.glb', height: 10.054, source: 'models', url: birch1L2 },
  { id: 'fir-1', lod: 0, file: 'fir-1-L0.glb', height: 11.056, source: 'models', url: fir1L0 },
  { id: 'fir-1', lod: 1, file: 'fir-1-L1.glb', height: 11.055, source: 'models', url: fir1L1 },
  { id: 'fir-1', lod: 2, file: 'fir-1-L2.glb', height: 11.055, source: 'models', url: fir1L2 },
  { id: 'grass', lod: 0, file: 'grass-L0.glb', height: 0.328, source: 'models', url: grassL0 },
  { id: 'grass', lod: 1, file: 'grass-L1.glb', height: 0.315, source: 'models', url: grassL1 },
  { id: 'daisy', lod: 0, file: 'daisy-L0.glb', height: 0.6, source: 'models', url: daisyL0 },
  { id: 'daisy', lod: 1, file: 'daisy-L1.glb', height: 0.624, source: 'models', url: daisyL1 },
  { id: 'gold', lod: 0, file: 'gold-L0.glb', height: 0.627, source: 'models', url: goldL0 },
  { id: 'gold', lod: 1, file: 'gold-L1.glb', height: 0.607, source: 'models', url: goldL1 },
  { id: 'violet', lod: 0, file: 'violet-L0.glb', height: 0.607, source: 'models', url: violetL0 },
  { id: 'violet', lod: 1, file: 'violet-L1.glb', height: 0.645, source: 'models', url: violetL1 },
  { id: 'flax', lod: 0, file: 'flax-L0.glb', height: 0.659, source: 'models', url: flaxL0 },
  { id: 'flax', lod: 1, file: 'flax-L1.glb', height: 0.659, source: 'models', url: flaxL1 },
  { id: 'oat', lod: 0, file: 'oat-L0.glb', height: 0.953, source: 'models', url: oatL0 },
  { id: 'oat', lod: 1, file: 'oat-L1.glb', height: 0.871, source: 'models', url: oatL1 },
  { id: 'slab', lod: 0, file: 'slab-L0.glb', height: 1.331, source: 'models', url: slabL0 },
  { id: 'slab', lod: 1, file: 'slab-L1.glb', height: 1.264, source: 'models', url: slabL1 },
  { id: 'moss', lod: 0, file: 'moss-L0.glb', height: 1.617, source: 'models', url: mossL0 },
  { id: 'moss', lod: 1, file: 'moss-L1.glb', height: 1.47, source: 'models', url: mossL1 },
  { id: 'shingle', lod: 0, file: 'shingle-L0.glb', height: 0.214, source: 'models', url: shingleL0 },
  { id: 'shingle', lod: 1, file: 'shingle-L1.glb', height: 0.208, source: 'models', url: shingleL1 },
  { id: 'fern', lod: 0, file: 'fern-L0.glb', height: 0.611, source: 'models', url: fernL0 },
  { id: 'fern', lod: 1, file: 'fern-L1.glb', height: 0.612, source: 'models', url: fernL1 },
  { id: 'hydrangea', lod: 0, file: 'hydrangea-L0.glb', height: 0.777, source: 'models', url: hydrangeaL0 },
  { id: 'hydrangea', lod: 1, file: 'hydrangea-L1.glb', height: 0.761, source: 'models', url: hydrangeaL1 },
  { id: 'sapling', lod: 0, file: 'sapling-L0.glb', height: 2.139, source: 'atlas', url: saplingL0 },
  { id: 'sapling', lod: 1, file: 'sapling-L1.glb', height: 2.139, source: 'atlas', url: saplingL1 },
  { id: 'nurse-log', lod: 0, file: 'nurse-log-L0.glb', height: 1.134, source: 'atlas', url: nurseLogL0 },
  { id: 'nurse-log', lod: 1, file: 'nurse-log-L1.glb', height: 1.104, source: 'atlas', url: nurseLogL1 },
  { id: 'leaf-fall', lod: 0, file: 'leaf-fall-L0.glb', height: 0.042, source: 'atlas', url: leafFallL0 },
  { id: 'leaf-fall', lod: 1, file: 'leaf-fall-L1.glb', height: 0.042, source: 'atlas', url: leafFallL1 },
  { id: 'amanita', lod: 0, file: 'amanita-L0.glb', height: 0.245, source: 'atlas', url: amanitaL0 },
  { id: 'amanita', lod: 1, file: 'amanita-L1.glb', height: 0.237, source: 'atlas', url: amanitaL1 },
];

export const PILOT_BY_KEY: ReadonlyMap<string, PilotAssetRecord> = new Map(
  PILOT_ASSETS.map((record) => [pilotKey(record.id, record.lod), record]),
);

export const PILOT_GLB_FILES: readonly string[] = PILOT_ASSETS.map((record) => record.file);
