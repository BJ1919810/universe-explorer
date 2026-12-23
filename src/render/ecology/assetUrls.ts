/**
 * 白名单 GLB 的静态 URL（Vite ?url）。
 *
 * 这个模块只在资产试验开启时被动态导入：关闭试验时浏览器不会加载它，
 * 因此在开发和生产构建里都不会发出任何 GLB 资源请求。
 *
 * 构建产物只包含这里显式导入的 7 个文件；不会扫描或打包其余 418 份模型。
 */
import daisyL0 from '../../../experiments/coastal-models/models/daisy-L0.glb?url';
import daisyL1 from '../../../experiments/coastal-models/models/daisy-L1.glb?url';
import pine1L0 from '../../../experiments/coastal-models/models/pine-1-L0.glb?url';
import pine1L1 from '../../../experiments/coastal-models/models/pine-1-L1.glb?url';
import pine1L2 from '../../../experiments/coastal-models/models/pine-1-L2.glb?url';
import slabL0 from '../../../experiments/coastal-models/models/slab-L0.glb?url';
import slabL1 from '../../../experiments/coastal-models/models/slab-L1.glb?url';
import { assetKey } from './assetCatalog.ts';

export const ECO_ASSET_URLS: Readonly<Record<string, string>> = {
  [assetKey('daisy', 0)]: daisyL0,
  [assetKey('daisy', 1)]: daisyL1,
  [assetKey('pine-1', 0)]: pine1L0,
  [assetKey('pine-1', 1)]: pine1L1,
  [assetKey('pine-1', 2)]: pine1L2,
  [assetKey('slab', 0)]: slabL0,
  [assetKey('slab', 1)]: slabL1,
};
