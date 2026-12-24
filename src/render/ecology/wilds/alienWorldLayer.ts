/**
 * WILD-02 异星地貌与植被流式层（全地平线 L2 远景续接 + 低模代理环 + 迟滞防突现版）。
 *
 * 根治月球/冰原/火山/火星“往前走时远处物体突然出现”的五大根因：
 *   1. 全视距 L2 远景续接：宏观地标延展至 1,350 m（L0 < 185 m / L1 < 480 m / L2 ≤ 1,350 m），
 *      中景岩簇延展至 620 m（L0 < 95 m / L1 < 250 m / L2 ≤ 620 m），异星植物真模延展至 185 m，
 *      彻底启用全部 15 款轻量 L2 地貌 GLB；
 *   2. 远景低模植被代理环（Single Draw Call `floraProxyMesh`，18 三角形/株）：
 *      覆盖 180–540 m 异星植物远景轮廓，并在近中景真模 GLB 异步加载期间无缝顶替占位，
 *      真正做到“远方一直在、走近平滑升级”，零空白地平线与零突现；
 *   3. 远端地平线平滑渐入（Smoothstep Scale-In）+ ±12% LOD 迟滞（Hysteresis）：
 *      外缘 20% 视距柔和缩放浮现，往返跨越 LOD 边界绝不闪烁；
 *   4. 加载完成前保留旧档位（Fallback-Until-Ready）：
 *      L2→L1 / L1→L0 升级加载期间继续绘制已就绪的低档模型，异步解码完成瞬间原位无缝切换；
 *   5. 按距相机距离升序分层独立配额 + 去除激进的 90 m 近距删除：
 *      360° 全向对称视野（绝不截断东北半平面），走近冰川/陨石坑/火山时不会中途消失。
 */

import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { addScaled, cross, distance, length, normalize, type Vec3 } from '../../../core/vec3.ts';
import { type BodyShape, surfaceCoordinates, surfacePoint } from '../../../planet/shape.ts';
import { AssetStore, type AssetHandle, type AssetStoreStats } from '../assetStore.ts';
import { GlbLoader, type GlbBatch, type LoadedGlb } from '../glbAsset.ts';
import { visitWorldGridCells, worldCellDir, worldCellHash } from '../worldGrid.ts';
import { GEO_FLORA_BY_KEY, geoFloraKey } from './geoFloraCatalog.ts';

export type AlienSurfaceStyle = 'volcanic' | 'ice' | 'martian' | 'lunar';

export interface AlienWorldGround {
  readonly style: AlienSurfaceStyle;
  readonly shape: BodyShape;
  readonly heightAt: (dir: Vec3) => number;
  /** 当前脚下地形瓦片键：粗网格细化为高精度网格时触发重贴地。 */
  readonly groundKey?: string | null;
  /** 可选：TileManager 可见瓦片修订号，远景瓦片细化后平滑重贴地。 */
  readonly tileRevision?: number;
  readonly speed?: number;
  readonly densityScale?: number;
  /** 是否允许生成异星植物与远景低模植被代理（默认 true；设 false 仅保留岩簇与陨石坑）。 */
  readonly allowFlora?: boolean;
}

interface AlienPlacement {
  readonly cellId: string;
  readonly id: string;
  readonly desiredLod: 0 | 1 | 2;
  readonly key: string;
  readonly worldPos: Vec3;
  readonly normal: Vec3;
  readonly yaw: number;
  readonly scale: number;
  readonly sink: number;
  readonly isFlora: boolean;
  readonly useProxyOnly: boolean;
  readonly proxyWidth: number;
  readonly proxyHeight: number;
}

interface BatchLayer {
  readonly key: string;
  readonly handle: AssetHandle<LoadedGlb>;
  readonly meshes: InstancedMesh[];
  idleRebuilds: number;
}

export interface AlienWorldDiagnostics {
  readonly style: AlienSurfaceStyle | null;
  readonly visible: boolean;
  readonly placements: number;
  readonly loadedLayers: readonly string[];
  readonly loadingLayers: readonly string[];
  readonly store: AssetStoreStats;
  readonly errors: readonly string[];
}

const STREAM_ALTITUDE_MAX = 1100;
const MACRO_GEO_RADIUS = 1350;
const MACRO_GEO_FADE_START = 1050;
const MACRO_GEO_CELL = 160;
const MESO_GEO_RADIUS = 620;
const MESO_GEO_FADE_START = 480;
const MESO_GEO_CELL = 56;
const FLORA_GLB_RADIUS = 235;
const FLORA_PROXY_RADIUS = 560;
const FLORA_PROXY_FADE_START = 430;
const FLORA_CELL = 14;
const RECENTER_DIST = 34;
const FAST_PAUSE_SPEED = 140;
const FAST_HIDE_SPEED = 300;
const MAX_MACRO = 96;
const MAX_MESO = 160;
const MAX_FLORA_GLB = 260;
const MAX_FLORA_PROXY = 760;
const MAX_BATCH_INSTANCES = 320;
const IDLE_EVICT_REBUILDS = 5;

// Asset origins lie at the centre of a flat base. Slopes can expose its
// underside tens of metres away. Sample the underlying terrain in both
// tangent directions and bury the downhill edge, without moving the cell.
function foundationDepth(ground: AlienWorldGround, dir: Vec3, worldPos: Vec3, h: number, radius: number) {
  const east = normalize(cross(dir, Math.abs(dir[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0]));
  const north = cross(east, dir);
  const spread = radius * 0.87 / length(worldPos);
  const drop = (axis: Vec3) => h - Math.min(
    ground.heightAt(normalize(addScaled(dir, axis, spread))),
    ground.heightAt(normalize(addScaled(dir, axis, -spread))),
  );
  return Math.min(radius * 0.32, Math.hypot(Math.max(0, drop(east)), Math.max(0, drop(north))));
}

interface StylePool {
  readonly macroGeo: readonly string[];
  readonly mesoGeo: readonly string[];
  readonly flora: readonly string[];
  readonly proxyTint: number;
}

const STYLE_POOLS: Readonly<Record<AlienSurfaceStyle, StylePool>> = {
  volcanic: {
    macroGeo: ['magma', 'impact'],
    mesoGeo: ['obsidian', 'lava-tube', 'crater-chain'],
    flora: ['wine-spire', 'copper', 'bloodfruit', 'iron-lotus', 'vesper', 'heliotrope'],
    proxyTint: 0xb94f36,
  },
  ice: {
    macroGeo: ['tongue', 'crevasse'],
    mesoGeo: ['serac', 'iceberg', 'ice-arc'],
    flora: ['cathedral', 'chandelier', 'beacon', 'spindle', 'glass-bloom', 'prismatic'],
    proxyTint: 0x62b4e6,
  },
  martian: {
    macroGeo: ['barchan', 'star-dune', 'wave-stone', 'terraces'],
    mesoGeo: ['yardang'],
    flora: ['bastion', 'spike-pad', 'crown-coral', 'scale-dome', 'wheel', 'umbra'],
    proxyTint: 0xb8663d,
  },
  lunar: {
    macroGeo: ['impact'],
    mesoGeo: ['crater-chain', 'obsidian'],
    flora: ['sun-sail', 'sky-fern', 'balloons', 'sky-harp', 'aeroseed', 'arch-vine'],
    proxyTint: 0x95b472,
  },
};

function horizonFade(dist: number, fadeStart: number, maxRadius: number): number {
  if (dist <= fadeStart) return 1;
  if (dist >= maxRadius) return 0;
  const t = (maxRadius - dist) / (maxRadius - fadeStart);
  return t * t * (3 - 2 * t);
}

/** 带 ±12% 迟滞（Hysteresis）的三级 LOD 判定，防止往返跨越阈值时频繁闪烁。 */
function pickLodWithHysteresis(
  dist: number,
  prev: 0 | 1 | 2 | undefined,
  l0Cut: number,
  l1Cut: number,
  hasL2: boolean,
): 0 | 1 | 2 {
  const h0 = prev === 0 ? l0Cut * 1.12 : l0Cut * 0.92;
  if (dist < h0) return 0;
  if (!hasL2) return 1;
  const h1 = prev === 1 ? l1Cut * 1.12 : prev === 2 ? l1Cut * 0.90 : l1Cut;
  return dist < h1 ? 1 : 2;
}

function pickGeoFloraKey(id: string, preferred: 0 | 1 | 2): string | null {
  const k = geoFloraKey(id, preferred);
  if (GEO_FLORA_BY_KEY.has(k)) return k;
  for (const fallback of [1, 0, 2] as const) {
    const fk = geoFloraKey(id, fallback);
    if (GEO_FLORA_BY_KEY.has(fk)) return fk;
  }
  return null;
}

/**
 * 极轻量异星远景植被剪影低模（18 三角形/株，单次 Draw Call 覆盖 185–540 m 地平线并兼作加载过渡占位）：
 * 下细上蓬松的两段有机剪影，既匹配月球风帆巨蕨/浮囊，也贴合冰原晶塔与火山菌簇的远观轮廓。
 */
function createAlienFloraProxyGeometry(): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const sides = 5;
  // 底部茎干（5 三角形）
  for (let i = 0; i < sides; i++) {
    const a = (i * Math.PI * 2) / sides;
    const b = ((i + 1) * Math.PI * 2) / sides;
    positions.push(
      0.16 * Math.cos(a), -0.05, 0.16 * Math.sin(a),
      0, 0.56, 0,
      0.16 * Math.cos(b), -0.05, 0.16 * Math.sin(b),
    );
    colors.push(0.42, 0.48, 0.45, 0.72, 0.78, 0.76, 0.42, 0.48, 0.45);
  }
  // 顶冠有机篷顶（10 三角形：底裙 + 柔穹顶）
  const rMid = 0.48;
  const rBot = 0.28;
  const yBot = 0.40;
  const yMid = 0.74;
  const yTop = 1.05;
  for (let i = 0; i < sides; i++) {
    const a = (i * Math.PI * 2) / sides + 0.25;
    const b = ((i + 1) * Math.PI * 2) / sides + 0.25;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    positions.push(
      rBot * ca, yBot, rBot * sa,
      rMid * ca, yMid, rMid * sa,
      rMid * cb, yMid, rMid * sb,
    );
    colors.push(0.56, 0.64, 0.66, 0.88, 0.94, 0.94, 0.88, 0.94, 0.94);
    positions.push(
      rMid * ca, yMid, rMid * sa,
      0, yTop, 0,
      rMid * cb, yMid, rMid * sb,
    );
    colors.push(0.88, 0.94, 0.94, 1.12, 1.15, 1.12, 0.88, 0.94, 0.94);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

export interface AlienWorldOptions {
  readonly onMaterial?: (material: MeshStandardNodeMaterial) => void;
}

export class AlienWorldLayer {
  readonly root = new Group();
  private readonly store: AssetStore<LoadedGlb>;
  private readonly loader: GlbLoader;
  private readonly layers = new Map<string, BatchLayer>();
  private readonly loading = new Set<string>();
  private readonly floraProxyGeo: BufferGeometry;
  private readonly floraProxyMat: MeshStandardNodeMaterial;
  private readonly floraProxyMesh: InstancedMesh;
  private readonly prevLodByCell = new Map<string, 0 | 1 | 2>();
  private readonly tmpMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpUp = new Vector3(0, 1, 0);
  private readonly tmpNorm = new Vector3();
  private readonly tmpYaw = new Quaternion();
  private anchorDir: Vec3 | null = null;
  private anchorPos: Vec3 | null = null;
  private anchorGroundKey: string | null | undefined = undefined;
  private anchorTileRev: number | undefined = undefined;
  private anchorAllowFlora: boolean | undefined = undefined;
  private anchorDensityScale: number | undefined = undefined;
  private activeStyle: AlienSurfaceStyle | null = null;
  private placements: AlienPlacement[] = [];
  private generation = 0;
  private disposed = false;
  private readonly loadErrors: string[] = [];

  constructor(
    private readonly scene: { add(o: Group): void; remove(o: Group): void },
    options: AlienWorldOptions = {},
  ) {
    this.root.name = 'wild02-alien-world';
    this.root.visible = false;
    this.scene.add(this.root);

    this.loader = new GlbLoader(options.onMaterial ? { onMaterial: options.onMaterial } : {});
    this.floraProxyGeo = createAlienFloraProxyGeometry();
    this.floraProxyMat = new MeshStandardNodeMaterial();
    this.floraProxyMat.vertexColors = true;
    this.floraProxyMat.roughness = 0.88;
    options.onMaterial?.(this.floraProxyMat);
    this.floraProxyMesh = new InstancedMesh(this.floraProxyGeo, this.floraProxyMat, MAX_FLORA_PROXY);
    this.floraProxyMesh.count = 0;
    this.floraProxyMesh.visible = false;
    this.floraProxyMesh.frustumCulled = true;
    this.floraProxyMesh.castShadow = false;
    this.floraProxyMesh.receiveShadow = true;
    this.root.add(this.floraProxyMesh);

    this.store = new AssetStore<LoadedGlb>({
      load: async (key) => {
        const rec = GEO_FLORA_BY_KEY.get(key);
        if (rec === undefined) throw new Error('alien world asset not in catalog: ' + key);
        return this.loader.load(key, rec.url);
      },
      dispose: (_key, resource) => resource.dispose(),
      measure: (resource) => resource.gpuBytes,
      maxIdle: 24,
    });
  }

  update(cameraPos: Vec3, altitudeAboveGround: number, ground: AlienWorldGround | null): void {
    if (this.disposed) return;
    const speed = ground?.speed ?? 0;
    if (ground === null || altitudeAboveGround > STREAM_ALTITUDE_MAX || speed > FAST_HIDE_SPEED) {
      this.root.visible = false;
      return;
    }

    const camDir = surfaceCoordinates(ground.shape, cameraPos).dir;
    const camPosOnSurface = surfacePoint(ground.shape, camDir, ground.heightAt(camDir));
    const groundRefined =
      (ground.groundKey !== undefined && ground.groundKey !== this.anchorGroundKey) ||
      (ground.tileRevision !== undefined && ground.tileRevision !== this.anchorTileRev);
    const allowFlora = ground.allowFlora !== false;
    const allowFloraChanged = this.anchorAllowFlora !== undefined && allowFlora !== this.anchorAllowFlora;
    const densityScale = ground.densityScale ?? 1;
    const densityChanged = this.anchorDensityScale !== undefined && Math.abs(densityScale - this.anchorDensityScale) > 0.05;
    const distFromAnchor = this.anchorPos === null ? Infinity : distance(camPosOnSurface, this.anchorPos);
    const needRebuild =
      this.anchorDir === null ||
      this.anchorPos === null ||
      this.activeStyle !== ground.style ||
      allowFloraChanged ||
      densityChanged ||
      (speed <= FAST_PAUSE_SPEED && (groundRefined || distFromAnchor > RECENTER_DIST));

    if (needRebuild) {
      if (this.activeStyle !== ground.style) this.reset();
      this.activeStyle = ground.style;
      this.floraProxyMat.color.setHex(STYLE_POOLS[ground.style].proxyTint);
      this.anchorPos = camPosOnSurface;
      this.anchorGroundKey = ground.groundKey;
      this.anchorTileRev = ground.tileRevision;
      this.anchorAllowFlora = allowFlora;
      this.anchorDensityScale = densityScale;
      this.rebuildPlacements(camDir, camPosOnSurface, ground);
    }

    if (this.anchorPos !== null && distance(camPosOnSurface, this.anchorPos) > MACRO_GEO_RADIUS * 1.15) {
      this.root.visible = false;
      return;
    }

    this.root.visible = this.placements.length > 0;
    if (this.root.visible && this.anchorPos !== null) {
      // 浮动锚点整组平移，零每帧实例矩阵重算与 GPU 缓冲重传
      this.root.position.set(
        this.anchorPos[0] - cameraPos[0],
        this.anchorPos[1] - cameraPos[1],
        this.anchorPos[2] - cameraPos[2],
      );
    }
  }

  private rebuildPlacements(centerDir: Vec3, origin: Vec3, ground: AlienWorldGround): void {
    this.anchorDir = centerDir;

    const pool = STYLE_POOLS[ground.style];
    const density = Math.max(0.5, Math.min(1.4, ground.densityScale ?? 1));
    const nextLodMap = new Map<string, 0 | 1 | 2>();

    // 1. 世界固定宏观地标（160 m 网格，延伸至 1,350 m 地平线全覆盖 L0/L1/L2）
    const macroCandidates: Array<{ dist: number; item: AlienPlacement }> = [];
    visitWorldGridCells(ground.shape, centerDir, MACRO_GEO_RADIUS, MACRO_GEO_CELL, ({ face, ix, iy, step }) => {
      if (worldCellHash(face, ix, iy, 23) > 0.52) return;
      const jx = 0.25 + worldCellHash(face, ix, iy, 11) * 0.50;
      const jy = 0.25 + worldCellHash(face, ix, iy, 17) * 0.50;
      const dir = worldCellDir(face, ix, iy, jx, jy, step);
      const h = ground.heightAt(dir);
      const worldPos = surfacePoint(ground.shape, dir, h);
      const dist = distance(worldPos, origin);
      if (dist > MACRO_GEO_RADIUS) return;

      const id = pool.macroGeo[Math.floor(worldCellHash(face, ix, iy, 31) * pool.macroGeo.length)]!;
      const cellId = `M:${face}:${ix}:${iy}`;
      const lod = pickLodWithHysteresis(dist, this.prevLodByCell.get(cellId), 185, 480, true);
      const key = pickGeoFloraKey(id, lod);
      if (key === null) return;
      const rec = GEO_FLORA_BY_KEY.get(key);
      const rawRadius = Math.max(20, rec?.radius ?? 80);
      const targetRadius = 38 + worldCellHash(face, ix, iy, 41) * 22;
      if (dist < 2.5) return;

      const fade = horizonFade(dist, MACRO_GEO_FADE_START, MACRO_GEO_RADIUS);
      if (fade <= 0.02) return;
      const modelScale = Math.max(0.11, Math.min(1.25, targetRadius / rawRadius)) * fade;
      const sink = Math.max(0.4, Math.min(2.4, Math.abs(rec?.minY ?? 4) * modelScale * 0.25 + 0.45))
        + foundationDepth(ground, dir, worldPos, h, rawRadius * modelScale);

      nextLodMap.set(cellId, lod);
      macroCandidates.push({
        dist,
        item: {
          cellId,
          id,
          desiredLod: lod,
          key,
          worldPos,
          normal: dir,
          yaw: worldCellHash(face, ix, iy, 37) * Math.PI * 2,
          scale: modelScale,
          sink,
          isFlora: false,
          useProxyOnly: false,
          proxyWidth: 0,
          proxyHeight: 0,
        },
      });
    });
    macroCandidates.sort((a, b) => a.dist - b.dist);

    // 2. 世界固定中景岩簇（56 m 网格，延伸至 620 m 完整覆盖 L0/L1/L2）
    const mesoCandidates: Array<{ dist: number; item: AlienPlacement }> = [];
    visitWorldGridCells(ground.shape, centerDir, MESO_GEO_RADIUS, MESO_GEO_CELL, ({ face, ix, iy, step }) => {
      if (worldCellHash(face, ix, iy, 97) > 0.48) return;
      const jx = 0.20 + worldCellHash(face, ix, iy, 83) * 0.60;
      const jy = 0.20 + worldCellHash(face, ix, iy, 89) * 0.60;
      const dir = worldCellDir(face, ix, iy, jx, jy, step);
      const h = ground.heightAt(dir);
      const worldPos = surfacePoint(ground.shape, dir, h);
      const dist = distance(worldPos, origin);
      if (dist > MESO_GEO_RADIUS) return;

      const id = pool.mesoGeo[Math.floor(worldCellHash(face, ix, iy, 101) * pool.mesoGeo.length)]!;
      const cellId = `S:${face}:${ix}:${iy}`;
      const lod = pickLodWithHysteresis(dist, this.prevLodByCell.get(cellId), 95, 250, true);
      const key = pickGeoFloraKey(id, lod);
      if (key === null) return;
      const rec = GEO_FLORA_BY_KEY.get(key);
      const rawRadius = Math.max(10, rec?.radius ?? 22);
      const targetRadius = 10 + worldCellHash(face, ix, iy, 107) * 8;
      if (dist < 2.5) return;

      const fade = horizonFade(dist, MESO_GEO_FADE_START, MESO_GEO_RADIUS);
      if (fade <= 0.02) return;
      const modelScale = Math.max(0.08, Math.min(1.05, targetRadius / rawRadius)) * fade;
      const sink = Math.max(0.2, Math.min(1.2, Math.abs(rec?.minY ?? 1) * modelScale * 0.25 + 0.25));

      nextLodMap.set(cellId, lod);
      mesoCandidates.push({
        dist,
        item: {
          cellId,
          id,
          desiredLod: lod,
          key,
          worldPos,
          normal: dir,
          yaw: worldCellHash(face, ix, iy, 103) * Math.PI * 2,
          scale: modelScale,
          sink,
          isFlora: false,
          useProxyOnly: false,
          proxyWidth: 0,
          proxyHeight: 0,
        },
      });
    });
    mesoCandidates.sort((a, b) => a.dist - b.dist);

    // 3. 世界固定异星植被（14 m 网格：0–185 m 真模 L0/L1 + 185–540 m 极轻量低模剪影代理，零突然冒出！）
    const floraGlbCandidates: Array<{ dist: number; item: AlienPlacement }> = [];
    const floraProxyCandidates: Array<{ dist: number; item: AlienPlacement }> = [];
    if (ground.allowFlora !== false) {
      visitWorldGridCells(ground.shape, centerDir, FLORA_PROXY_RADIUS, FLORA_CELL, ({ face, ix, iy, step }) => {
        if (worldCellHash(face, ix, iy, 61) > 0.54) return;
        const jx = 0.10 + worldCellHash(face, ix, iy, 53) * 0.80;
        const jy = 0.10 + worldCellHash(face, ix, iy, 59) * 0.80;
        const dir = worldCellDir(face, ix, iy, jx, jy, step);
        const h = ground.heightAt(dir);
        const worldPos = surfacePoint(ground.shape, dir, h);
        const dist = distance(worldPos, origin);
        if (dist > FLORA_PROXY_RADIUS || dist < 2.5) return;

        const id = pool.flora[Math.floor(worldCellHash(face, ix, iy, 67) * pool.flora.length)]!;
        const cellId = `F:${face}:${ix}:${iy}`;
        const baseScale = 0.75 + worldCellHash(face, ix, iy, 73) * 0.55;
        const recL1 = GEO_FLORA_BY_KEY.get(geoFloraKey(id, 1)) ?? GEO_FLORA_BY_KEY.get(geoFloraKey(id, 0));
        const baseRadius = Math.max(1.4, recL1?.radius ?? 3.5);
        const useProxyOnly = dist > FLORA_GLB_RADIUS;
        // 远景仅保留高大显著株型剪影（略微抽稀防过密），与近处走近时的真实株型完全一一对应
        if (useProxyOnly && baseRadius < 2.2 && worldCellHash(face, ix, iy, 131) > 0.45) return;

        const fade = useProxyOnly ? horizonFade(dist, FLORA_PROXY_FADE_START, FLORA_PROXY_RADIUS) : 1;
        if (fade <= 0.03) return;
        const lod = pickLodWithHysteresis(dist, this.prevLodByCell.get(cellId), 36, FLORA_GLB_RADIUS, false);
        const key = pickGeoFloraKey(id, lod);
        if (key === null) return;

        nextLodMap.set(cellId, lod);
        const item: AlienPlacement = {
          cellId,
          id,
          desiredLod: lod,
          key,
          worldPos,
          normal: dir,
          yaw: worldCellHash(face, ix, iy, 71) * Math.PI * 2,
          scale: baseScale * fade,
          sink: 0.05,
          isFlora: true,
          useProxyOnly,
          proxyWidth: baseRadius * baseScale * 0.50 * fade,
          proxyHeight: baseRadius * baseScale * 0.86 * fade,
        };
        if (useProxyOnly) floraProxyCandidates.push({ dist, item });
        else floraGlbCandidates.push({ dist, item });
      });
      floraGlbCandidates.sort((a, b) => a.dist - b.dist);
      floraProxyCandidates.sort((a, b) => a.dist - b.dist);
    }

    this.prevLodByCell.clear();
    for (const [k, v] of nextLodMap) this.prevLodByCell.set(k, v);

    const macroCap = Math.max(24, Math.min(MAX_MACRO, Math.round(MAX_MACRO * density)));
    const mesoCap = Math.max(48, Math.min(MAX_MESO, Math.round(MAX_MESO * density)));
    const floraGlbCap = Math.max(80, Math.min(MAX_FLORA_GLB, Math.round(MAX_FLORA_GLB * density)));
    const floraProxyCap = Math.max(160, Math.min(MAX_FLORA_PROXY, Math.round(MAX_FLORA_PROXY * density)));

    this.placements = [
      ...macroCandidates.slice(0, macroCap).map((c) => c.item),
      ...mesoCandidates.slice(0, mesoCap).map((c) => c.item),
      ...floraGlbCandidates.slice(0, floraGlbCap).map((c) => c.item),
      ...floraProxyCandidates.slice(0, floraProxyCap).map((c) => c.item),
    ];

    this.syncBatches();
  }

  /**
   * 核心防突现合批同步：
   *  - 若目标高档 LOD 尚未加载完成，先发起异步加载，同时保留同物种已就绪的低档 LOD（或远景低模代理）原位渲染；
   *  - 异步加载完成瞬间立刻回调 syncBatches() 无缝替换，零空白闪烁；
   *  - 未用档位宽限 IDLE_EVICT_REBUILDS 轮后再回收，避免来回漫步抖动重载。
   */
  private syncBatches(): void {
    const anchor = this.anchorPos;
    if (anchor === null) return;

    const grouped = new Map<string, AlienPlacement[]>();
    const requestedKeys = new Set<string>();
    const proxyItems: AlienPlacement[] = [];

    for (const p of this.placements) {
      if (p.useProxyOnly) {
        proxyItems.push(p);
        continue;
      }
      requestedKeys.add(p.key);
      let renderKey: string | null = null;
      if (this.layers.has(p.key)) {
        renderKey = p.key;
      } else {
        // 升级加载期间寻找已就绪的同物种回退档位（优先 L1/L2，绝不中途消失）
        for (const fb of [1, 2, 0] as const) {
          const fk = geoFloraKey(p.id, fb);
          if (this.layers.has(fk)) {
            renderKey = fk;
            break;
          }
        }
      }
      if (renderKey !== null) {
        let list = grouped.get(renderKey);
        if (list === undefined) {
          list = [];
          grouped.set(renderKey, list);
        }
        list.push(p);
      } else if (p.isFlora) {
        // 异星植物首次加载完成前立即以低模剪影占位，零空地突现
        proxyItems.push(p);
      }
    }

    // 更新远景低模剪影代理批次
    this.uploadProxyBatch(proxyItems, anchor);

    // 更新或宽限淘汰已有 GLB 批次
    for (const [key, layer] of [...this.layers]) {
      const items = grouped.get(key);
      if (!items || items.length === 0) {
        for (const m of layer.meshes) {
          m.count = 0;
          m.visible = false;
        }
        if (!requestedKeys.has(key)) {
          layer.idleRebuilds++;
          if (layer.idleRebuilds >= IDLE_EVICT_REBUILDS) {
            for (const m of layer.meshes) {
              m.removeFromParent();
              m.dispose();
            }
            layer.handle.release();
            this.layers.delete(key);
          }
        }
        continue;
      }
      layer.idleRebuilds = 0;
      this.uploadLayer(layer, items, anchor);
    }

    for (const key of requestedKeys) this.ensureLayer(key);
  }

  private ensureLayer(key: string): void {
    if (this.disposed || this.layers.has(key) || this.loading.has(key)) return;
    this.loading.add(key);
    const gen = this.generation;
    this.store.acquire(key).then(
      (handle) => {
        this.loading.delete(key);
        if (this.disposed || gen !== this.generation) {
          handle.release();
          return;
        }
        const lod = GEO_FLORA_BY_KEY.get(key)?.lod ?? 2;
        const meshes = handle.resource.batches.map((batch: GlbBatch) => {
          const mesh = new InstancedMesh(batch.geometry, batch.material, MAX_BATCH_INSTANCES);
          mesh.count = 0;
          mesh.visible = false;
          mesh.frustumCulled = true;
          mesh.castShadow = lod < 2;
          mesh.receiveShadow = true;
          this.root.add(mesh);
          return mesh;
        });
        const layer: BatchLayer = { key, handle, meshes, idleRebuilds: 0 };
        this.layers.set(key, layer);
        if (this.anchorPos !== null) this.syncBatches();
      },
      (error: unknown) => {
        this.loading.delete(key);
        if (this.loadErrors.length < 16) this.loadErrors.push(`${key}: ${String(error)}`);
      },
    );
  }

  private uploadProxyBatch(items: readonly AlienPlacement[], anchor: Vec3): void {
    const count = Math.min(items.length, MAX_FLORA_PROXY);
    this.floraProxyMesh.count = count;
    this.floraProxyMesh.visible = count > 0;
    for (let i = 0; i < count; i++) {
      const p = items[i]!;
      this.tmpPos.set(
        p.worldPos[0] - anchor[0],
        p.worldPos[1] - anchor[1],
        p.worldPos[2] - anchor[2],
      );
      this.tmpNorm.set(p.normal[0], p.normal[1], p.normal[2]).normalize();
      this.tmpQuat.setFromUnitVectors(this.tmpUp, this.tmpNorm);
      this.tmpYaw.setFromAxisAngle(this.tmpUp, p.yaw);
      this.tmpQuat.multiply(this.tmpYaw);
      this.tmpScale.set(p.proxyWidth, p.proxyHeight, p.proxyWidth);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.floraProxyMesh.setMatrixAt(i, this.tmpMat);
    }
    if (count > 0) {
      this.floraProxyMesh.instanceMatrix.needsUpdate = true;
      this.floraProxyMesh.computeBoundingSphere();
    }
  }

  private uploadLayer(layer: BatchLayer, items: readonly AlienPlacement[], anchor: Vec3): void {
    const count = Math.min(items.length, MAX_BATCH_INSTANCES);
    for (const mesh of layer.meshes) {
      mesh.count = count;
      mesh.visible = count > 0;
      for (let i = 0; i < count; i++) {
        const p = items[i]!;
        this.tmpPos.set(
          p.worldPos[0] - anchor[0] - p.normal[0] * p.sink,
          p.worldPos[1] - anchor[1] - p.normal[1] * p.sink,
          p.worldPos[2] - anchor[2] - p.normal[2] * p.sink,
        );
        this.tmpNorm.set(p.normal[0], p.normal[1], p.normal[2]).normalize();
        this.tmpQuat.setFromUnitVectors(this.tmpUp, this.tmpNorm);
        this.tmpYaw.setFromAxisAngle(this.tmpUp, p.yaw);
        this.tmpQuat.multiply(this.tmpYaw);
        this.tmpScale.setScalar(p.scale);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        mesh.setMatrixAt(i, this.tmpMat);
      }
      if (count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
    }
  }

  reset(): void {
    this.generation++;
    for (const layer of this.layers.values()) {
      for (const m of layer.meshes) {
        m.removeFromParent();
        m.dispose();
      }
      layer.handle.release();
    }
    this.layers.clear();
    this.loading.clear();
    this.prevLodByCell.clear();
    this.placements = [];
    this.floraProxyMesh.count = 0;
    this.floraProxyMesh.visible = false;
    this.anchorDir = null;
    this.anchorPos = null;
    this.anchorGroundKey = undefined;
    this.anchorAllowFlora = undefined;
    this.anchorDensityScale = undefined;
    this.activeStyle = null;
    this.root.visible = false;
  }

  /** 只读查询：返回当前已加载且可见的异星地貌/植物及精确世界位置（供图鉴扫描收录与 3D 微标投影）。 */
  nearbySpecies(cameraPos: Vec3): { id: string; distance: number; worldPos: Vec3 }[] {
    if (!this.root.visible || this.layers.size === 0) return [];
    const nearest = new Map<string, { distance: number; worldPos: Vec3 }>();
    for (const p of this.placements) {
      if (p.useProxyOnly) continue;
      if (
        !this.layers.has(p.key) &&
        !this.layers.has(geoFloraKey(p.id, 1)) &&
        !this.layers.has(geoFloraKey(p.id, 2)) &&
        !this.layers.has(geoFloraKey(p.id, 0))
      ) {
        continue;
      }
      const d = distance(p.worldPos, cameraPos);
      const prev = nearest.get(p.id);
      if (prev === undefined || d < prev.distance) nearest.set(p.id, { distance: d, worldPos: p.worldPos });
    }
    return [...nearest.entries()].map(([id, info]) => ({ id, distance: info.distance, worldPos: info.worldPos }));
  }

  diagnostics(): AlienWorldDiagnostics {
    return {
      style: this.activeStyle,
      visible: this.root.visible,
      placements: this.placements.length,
      loadedLayers: [...this.layers.keys()].sort(),
      loadingLayers: [...this.loading].sort(),
      store: this.store.stats(),
      errors: [...this.loadErrors],
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    this.floraProxyMesh.removeFromParent();
    this.floraProxyGeo.dispose();
    this.floraProxyMat.dispose();
    this.floraProxyMesh.dispose();
    this.store.dispose();
    this.loader.dispose();
    this.scene.remove(this.root);
  }
}
