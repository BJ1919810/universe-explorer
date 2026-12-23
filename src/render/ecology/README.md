# ECO-01A 资产运行时（静态 GLB 原型）

本目录实现「原始美术 GLB → Three.js/WebGPU 游戏管线」的第一层运行时。
范围仅限资产加载、primitive 批处理、实例化与资源生命周期；生态规则、
确定性物种散布、碰撞代理和 LOD 滞回属于 [ECO-01B](../../../.agent/tasks/COASTAL-ECO-01.md)。

## 模块

| 文件 | 职责 |
| --- | --- |
| `assetCatalog.ts` | 白名单元数据（id / LOD / 原始文件名），不含 URL，不触发网络 |
| `assetUrls.ts` | 7 个白名单 GLB 的 Vite `?url` 静态映射；**只在试验开启时动态导入** |
| `assetStore.ts` | 按 key 的加载去重、引用计数、LRU 空闲淘汰、失败记录/重试、销毁 |
| `glbAsset.ts` | fetch → GLTFLoader 解析 → 烘焙 → 合并 → 共享材质；记录加载/解码耗时 |
| `primitiveMerge.ts` | 节点变换烘焙、镜像绕序、按材质合并、材质语义、字节估算 |
| `instancedLayer.ts` | 每个资产/LOD/材质一个 InstancedMesh；贴地、实例矩阵、批次统计 |
| `pilotPlacements.ts` | 原型摆放（复用 `scatterGrid.ts` 的稳定 hash2，只读） |
| `fallbackBatch.ts` | 失败/关闭试验时的程序化替身（每类共享几何与材质） |

## 资产 URL 与构建

`assetUrls.ts` 显式导入 7 个文件：

```
experiments/coastal-models/models/{daisy-L0,daisy-L1,pine-1-L0,pine-1-L1,pine-1-L2,slab-L0,slab-L1}.glb
```

- 原始 GLB 只读，不复制、不改写。
- `vite.config.ts` 的 `assetsInclude: ['**/*.glb']` 让这些文件作为静态资源输出；
  `build.rollupOptions.input` 增加独立的 `ecology.html` 原型入口。
- 生产构建只输出这 7 个 GLB（内容哈希文件名）；关闭试验时 `assetUrls` 不会被加载，
  因此开发与生产都不会产生 GLB 请求。
- 新增资产：先加入 `experiments/coastal-models/models/index.json`，再在
  `assetCatalog.ts` / `assetUrls.ts` 显式登记，最后运行 `npm run audit:eco01a` 审计。
  不要改成扫描目录，也不要把 425 份模型整体打包。

## 使用

```
npm run dev
http://127.0.0.1:5173/ecology.html?backend=webgpu
http://127.0.0.1:5173/ecology.html?backend=webgl2
http://127.0.0.1:5173/ecology.html?assets=off
http://127.0.0.1:5173/ecology.html?fail=daisy
http://127.0.0.1:5173/ecology.html?view=near|wide&hud=0&shadows=0
```

页面暴露 `window.__ECO__`：`stats()` / `sample(frames)` / `disposeAssets()` /
`reloadAssets()` / `dedupeProbe(key)` / `setView(name)`。E2E 与探针共用这些接口。

## 资源生命周期约定（ECO-01B 接入前必读）

1. **缓存键**是 `id@LOD`，与 URL 解耦；`AssetStore` 负责并发合并与释放。
2. **几何/材质归缓存所有**，`InstancedMesh` 只持有引用。卸载批次时只
   `mesh.dispose()`（实例缓冲），再由 `handle.release()` 归还；缓存按
   `maxIdle` 决定立即释放或保留。当前原型使用 `maxIdle: 0`。
3. 活动天体切换 / `ground.source` / `groundKey` 变化时，调用方必须先
   `unmount` 当前层，再重建；不要复用上一个天体坐标系里的实例矩阵。
4. 生产接入必须保持「一个 asset+LOD+材质 = 一个 InstancedMesh」；不允许为每株
   植物创建独立 Mesh/Material。多实例共享 geometry/material 由缓存结构保证。
5. 失败路径返回 reject，调用方保留旧程序化散布并记录错误；不要让资产失败
   影响地形、碰撞、操控或应用启动。

## 测量口径

- `layer.triangles` 只统计实例展开后的资产三角形；`render.last.triangles`
  是渲染器整帧统计（含地面、天空、阴影 pass），两者不能混用。
- `layer.residentBytes` 是几何属性 + 索引的估算；`instanceBytes` 是实例矩阵；
  不是驱动层 VRAM 读数。
- 释放证据以「资产挂载前 baseline 的 `renderer.info.memory`」为基准，
  `disposeAssets()` 后必须回到 baseline；不能只报 store 计数归零。
- 帧时间在 Playwright `channel: 'chromium'` new headless 下采集，rAF 不受
  60 Hz vsync 约束；只用于相对比较与回归，不作为显示器刷新率验收。

## 明确未做

生态物种选择、128 m 花坡散布、树种群落、碰撞代理、完整 LOD 滞回、
生产场景接线（`scatter.ts` / `distantScatter.ts` / `app.ts` / `BodyRuntime` 未改）。
