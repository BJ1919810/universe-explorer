/**
 * ECO-01A 资产白名单（元数据，不含 URL）。
 *
 * 只登记三个试验资产、共 7 个原始 LOD 文件：
 *   daisy L0/L1、pine-1 L0/L1/L2、slab L0/L1
 *
 * 文件与 LOD 由 experiments/coastal-models/models/index.json 决定，
 * 单元测试逐条比对，禁止手写猜测文件名。URL 拆到 assetUrls.ts，
 * 只在试验开启时动态导入，关闭试验不会请求任何 GLB。
 */
export const ECO_ASSET_IDS = ['daisy', 'pine-1', 'slab'] as const;
export type EcologyAssetId = (typeof ECO_ASSET_IDS)[number];

export interface EcologyAssetEntry {
  readonly id: EcologyAssetId;
  readonly label: string;
  /** 原始 LOD 档位。 */
  readonly lod: 0 | 1 | 2;
  /** 原始文件名（只读资产的稳定标识）。 */
  readonly file: string;
}

const entry = (
  id: EcologyAssetId,
  label: string,
  lod: 0 | 1 | 2,
  file: string,
): EcologyAssetEntry => ({ id, label, lod, file });

export const ECO_ASSET_CATALOG: readonly EcologyAssetEntry[] = [
  entry('daisy', '白滨菊', 0, 'daisy-L0.glb'),
  entry('daisy', '白滨菊', 1, 'daisy-L1.glb'),
  entry('pine-1', '海风黑松 01', 0, 'pine-1-L0.glb'),
  entry('pine-1', '海风黑松 01', 1, 'pine-1-L1.glb'),
  entry('pine-1', '海风黑松 01', 2, 'pine-1-L2.glb'),
  entry('slab', '层岩', 0, 'slab-L0.glb'),
  entry('slab', '层岩', 1, 'slab-L1.glb'),
];

/** 缓存键：资产 ID + LOD 档位，与 URL 解耦，换 CDN 不失效。 */
export const assetKey = (id: EcologyAssetId, lod: number): string => `${id}@L${lod}`;

export const parseAssetKey = (key: string): { id: EcologyAssetId; lod: number } | null => {
  const match = /^([a-z0-9-]+)@L(\d+)$/.exec(key);
  if (match === null) return null;
  const id = match[1] as EcologyAssetId;
  if (!ECO_ASSET_IDS.includes(id)) return null;
  return { id, lod: Number(match[2]) };
};

export const ECO_ASSET_BY_KEY: ReadonlyMap<string, EcologyAssetEntry> = new Map(
  ECO_ASSET_CATALOG.map((item) => [assetKey(item.id, item.lod), item]),
);

export const findAsset = (id: EcologyAssetId, lod: number): EcologyAssetEntry | undefined =>
  ECO_ASSET_BY_KEY.get(assetKey(id, lod));

export const ECO_LODS: Readonly<Record<EcologyAssetId, readonly number[]>> = {
  daisy: [0, 1],
  'pine-1': [0, 1, 2],
  slab: [0, 1],
};
