/**
 * 地表散布物（M2.5 / ECO-02A 全视距低模 LOD 升级）：草丛、岩石与近景树。
 *
 * 与 distantScatter.ts 形成近→中→远三段无缝接力：
 *   - 近景（0–170 m）：更丰满的动漫宽叶草簇（4400 实例）、多尺度山坡岩块（1200 实例）与近景树（560 实例）；
 *   - 岩石缩放口径与 distantScatter.ts 完全统一，在 split 交界处零跳变；
 *   - 完整保留 Wave 2 的 suppressDir / suppressWeight / setPilotTint / 碰撞代理契约。
 */

import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  Object3D,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { makeStone } from './stone.ts';
import { createScatterAir } from './daylight.ts';
import { color, float } from 'three/tsl';
import { type Vec3, add, distance, dot } from '../core/vec3.ts';
import { walkAround, type Obstacle } from '../controls/obstacles.ts';
import { CLIMATE_THRESHOLDS } from '../planet/climate.ts';
import { FACE_BASES, faceParamToDir, unwarp } from '../planet/cubesphere.ts';
import { type BodyShape, equatorialRadius, surfaceCoordinates, surfacePoint } from '../planet/shape.ts';

import {
  CELL_SIZE,
  NEAR_LIMIT as SCATTER_RADIUS,
  edgeCells,
  scatterCell,
  scatterId,
  scatterSuppressed,
  supportsTrees,
} from './scatterGrid.ts';
import { createDistantScatter, type ScatterTiles } from './distantScatter.ts';
import { woodlandForestDetail } from './woodland.ts';

/** 近景草丛、岩石与树的实例上限（兼顾高密度观感与稳定帧率）。 */
const GRASS_MAX = 3400;
const ROCK_MAX = 1000;
const TREE_MAX = 480;

export interface ScatterGround {
  readonly tiles?: ScatterTiles;
  readonly frustum?: import('../core/frustum.ts').Frustum;
  readonly focalPixels?: number;
  readonly barren?: boolean;
  readonly shape: BodyShape;
  readonly seaLevel: number;
  /** 数据源对象的生命周期对应一个不可变快照，换源后立即重采样。 */
  readonly source: object;
  /** 相机脚下网格细化时，粗网格上的实例也要立刻重建。 */
  readonly groundKey?: string | null;
  /** 某方向上的可见地面高度（米，相对参考面）。 */
  heightAt(dir: Vec3): number;
  /** 该方向的温度/湿度（0..1）。 */
  climateAt(dir: Vec3, elevation: number): { temperature: number; moisture: number };
  /** ECO-01B：试点区域内的格点由生态层接管，旧散布跳过（默认未设置）。 */
  readonly suppressDir?: (dir: Vec3) => boolean;
  /**
   * ECO-01 Wave 2：旧散布抑制权重 0..1（1=完全抑制，0=不抑制；未定义视为 0）。
   * 0<weight<1 时用独立 salt 的确定性 hash 决定该旧对象是否可见，实现过渡带概率渐入。
   */
  readonly suppressWeight?: (dir: Vec3) => number;
  /**
   * 仅抑制程序化圆锥树（保留草丛与岩石），让全星高模树林（ECO-02B）在近中景平滑接管。
   */
  readonly treeSuppressWeight?: (dir: Vec3) => number;
}

export interface ScatterLayer {
  walkStep(source: object, eye: Vec3, up: Vec3, delta: Vec3, height: number): Vec3;
  readonly instanceBytes: number;
  readonly air: ReturnType<typeof createScatterAir>;
  readonly distant: ReturnType<typeof createDistantScatter>;
  readonly grass: InstancedMesh;
  readonly rock: InstancedMesh;
  /** 树冠与树干（两个实例网格，共用同一批变换）。 */
  readonly treeCanopy: InstancedMesh;
  readonly treeTrunk: InstancedMesh;
  /** 更新到新的相机位置。 */
  update(cameraPos: Vec3, ground: ScatterGround): void;
  /** ECO-01B：把试点树木/岩石碰撞代理并入现有 walkAround。 */
  setObstacleProvider(provider: (() => readonly Obstacle[]) | null): void;
  /** ECO-01 Wave 2：旧树材质色相/明度回调（仅 pilot 开启时生效，off 恢复原值）。 */
  setPilotTint(active: boolean): void;
  /** 切换自转轴时清空旧锚点，纬度与生态以当前气候场为准。 */
  setSpinAxis(axis: Vec3, style?: import('../universe/bodies.ts').SurfaceStyle): void;
  /** 强制下一帧重建（试点接管/释放、活动天体切换时使用）。 */
  invalidate(): void;
  /** 放置统计（诊断 BUG-024：每层拒绝计数）。 */
  stats(): {
    cells: number;
    near: number;
    typed: number;
    aboveWater: number;
    grass: number;
    rock: number;
    tree: number;
    suppressed: number;
    firstDist: number;
    firstDy: number;
    camHeight: number;
  };
  dispose(): void;
}

// 22 片三簇式动漫风草丛（22 三角形/实例，最高 0.62 m，覆盖约 1.5 m 直径）：
// 错落三小簇打破「单点稀疏小撮」感，根部沉地冷影、叶尖暖阳提亮。
const grassTuft = (): BufferGeometry => {
  const positions: number[] = [];
  const colors: number[] = [];
  const clumps: readonly [number, number, number, number][] = [
    [0.0, 0.0, 10, 1.0],
    [-0.36, 0.22, 6, 0.86],
    [0.34, -0.24, 6, 0.82],
  ];
  for (let c = 0; c < clumps.length; c++) {
    const [ox, oz, count, hScale] = clumps[c]!;
    for (let i = 0; i < count; i++) {
      const angle = (i + c * 2.1) * Math.PI * (3 - Math.sqrt(5));
      const x = Math.cos(angle), z = Math.sin(angle);
      const root = 0.02 + 0.022 * i;
      const tip = 0.09 + 0.058 * i;
      const width = 0.048 + 0.010 * (i % 3);
      const height = Math.min(0.62, (0.60 - 0.032 * i) * hScale);
      positions.push(
        ox + root * x - width * z, -0.06, oz + root * z + width * x,
        ox + root * x + width * z, -0.06, oz + root * z - width * x,
        ox + tip * x, height, oz + tip * z,
      );
      colors.push(0.24, 0.38, 0.24, 0.24, 0.38, 0.24, 1.42, 1.30, 0.78);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
};

/**
 * 手绘动漫风 7 簇蓬松层次树冠（球形+向上柔化法线，消除硬边低多边形折面）：
 * 底裙青绿冷影 → 中层翠绿 → 顶冠暖阳嫩黄绿，光照平滑包裹如吉卜力/新海诚笔触。
 */
const stylizedCanopyGeometry = (): BufferGeometry => {
  const puffs: readonly [number, number, number, number, number, number][] = [
    [0, 0.80, 0, 0.28, 0.23, 0.28],
    [-0.22, 0.59, 0.14, 0.24, 0.19, 0.24],
    [0.23, 0.57, 0.10, 0.23, 0.18, 0.23],
    [0.05, 0.62, -0.21, 0.25, 0.20, 0.25],
    [-0.18, 0.44, -0.14, 0.24, 0.17, 0.24],
    [0.16, 0.43, -0.12, 0.23, 0.16, 0.23],
    [-0.02, 0.44, 0.20, 0.25, 0.17, 0.25],
  ];
  const parts: BufferGeometry[] = [];
  for (const [cx, cy, cz, sx, sy, sz] of puffs) {
    const raw = new IcosahedronGeometry(1, 1);
    const g = raw.index ? raw.toNonIndexed() : raw;
    if (g !== raw) raw.dispose();
    g.scale(sx, sy, sz);
    g.translate(cx, cy, cz);
    const pos = g.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const norm = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      // 球心向外 + 向上 28% 的动漫树冠法线柔化：彻底去除尖锐三角形明暗切面
      const rx = vx;
      const ry = vy - 0.56;
      const rz = vz;
      const rl = Math.hypot(rx, ry, rz) || 1;
      let nx = (rx / rl) * 0.72;
      let ny = (ry / rl) * 0.72 + 0.28;
      let nz = (rz / rl) * 0.72;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      norm[i * 3] = nx; norm[i * 3 + 1] = ny; norm[i * 3 + 2] = nz;

      const t = Math.max(0, Math.min(1, (vy - 0.26) / 0.78));
      const crest = t * t;
      // 青绿冷影 → 翠绿中调 → 暖阳嫩黄绿高光
      col[i * 3] = 0.30 + t * 0.36 + crest * 0.46;
      col[i * 3 + 1] = 0.50 + t * 0.42 + crest * 0.32;
      col[i * 3 + 2] = 0.42 + t * 0.14 + crest * 0.16;
    }
    g.setAttribute('normal', new Float32BufferAttribute(norm, 3));
    g.setAttribute('color', new Float32BufferAttribute(col, 3));
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
};

export const createScatterLayer = (spinAxis: Vec3): ScatterLayer => {
  const distant = createDistantScatter();
  const grassGeo = grassTuft();
  const grassMat = new MeshStandardNodeMaterial();
  grassMat.side = DoubleSide;
  grassMat.vertexColors = true;
  grassMat.colorNode = color(0x8cab56);
  grassMat.roughnessNode = float(0.88);
  grassMat.metalnessNode = float(0);

  const rockGeo = makeStone(true);
  const rockMat = new MeshStandardNodeMaterial();
  rockMat.color.setHex(0x8a8175);
  rockMat.vertexColors = true;
  rockMat.roughnessNode = float(0.94);
  rockMat.metalnessNode = float(0);

  // 动漫唯美蓬松多簇圆润树冠，所有中远景兜底树共用一份几何和一次实例化绘制。
  const canopyGeo = stylizedCanopyGeometry();
  const canopyMat = new MeshStandardNodeMaterial();
  canopyMat.side = DoubleSide;
  canopyMat.color.setHex(0x6c9552);
  canopyMat.vertexColors = true;
  canopyMat.roughnessNode = float(0.86);
  canopyMat.metalnessNode = float(0);
  const trunkGeo = new CylinderGeometry(0.032, 0.068, 0.48, 7);
  trunkGeo.translate(0, 0.20, 0);
  const trunkMat = new MeshStandardNodeMaterial();
  trunkMat.color.setHex(0x5a412d);
  trunkMat.roughnessNode = float(0.92);
  trunkMat.metalnessNode = float(0);

  const grass = new InstancedMesh(grassGeo, grassMat, GRASS_MAX);
  const rock = new InstancedMesh(rockGeo, rockMat, ROCK_MAX);
  const treeCanopy = new InstancedMesh(canopyGeo, canopyMat, TREE_MAX);
  const treeTrunk = new InstancedMesh(trunkGeo, trunkMat, TREE_MAX);
  const meshes = [grass, rock, treeCanopy, treeTrunk];
  const obstacles: Obstacle[] = [];
  let obstacleProvider: (() => readonly Obstacle[]) | null = null;
  const air = createScatterAir();
  for (const m of [...meshes, ...distant.meshes]) {
    const role = m === rock || m === treeTrunk || m === distant.rock ? 'stone' : 'foliage';
    air.attach(m.material, role);
  }
  let detailed = new Set<number>();
  for (const m of meshes) {
    m.frustumCulled = false;
    m.receiveShadow = true;
    m.castShadow = m === treeCanopy || m === treeTrunk || m === rock;
    m.count = 0;
  }

  let lastStats = {
    cells: 0, near: 0, typed: 0, aboveWater: 0, grass: 0, rock: 0, tree: 0, suppressed: 0,
    firstDist: -1, firstDy: 0, camHeight: 0,
  };
  const dummy = new Object3D();
  const tmpColor = new Color();
  const sunlitGrassA = new Color(0xa2c65e);
  const sunlitGrassB = new Color(0xb8cc66);
  const shadeGrassA = new Color(0x567b48);
  const shadeGrassB = new Color(0x6b9050);
  const up = new Vector3(0, 1, 0);
  const qTilt = new Quaternion();
  const qYaw = new Quaternion();
  const radial = new Vector3();

  let anchor: Vec3 | null = null;
  let anchorHeight = 0;
  let anchorKey: string | null | undefined;
  let source: object | null = null;
  let framesSinceBuild = 0;

  const update = (cameraPos: Vec3, ground: ScatterGround): void => {
    const { shape } = ground;
    const { dir, height } = surfaceCoordinates(shape, cameraPos);
    const groundHeight = ground.heightAt(dir);
    const agl = height - groundHeight;
    if (agl > SCATTER_RADIUS) {
      obstacles.length = 0;
      distant.update(cameraPos, ground, cameraPos, agl);
      if (anchor !== null || meshes.some((m) => m.count > 0)) {
        for (const m of meshes) m.count = 0;
        lastStats = {
          cells: 0, near: 0, typed: 0, aboveWater: 0, grass: 0, rock: 0, tree: 0, suppressed: 0,
          firstDist: -1, firstDy: 0, camHeight: height,
        };
        anchor = null;
        source = null;
        anchorKey = undefined;
      }
      return;
    }
    if (anchor !== null && source === ground.source && ground.groundKey === anchorKey &&
        Math.abs(groundHeight - anchorHeight) < 1 && ++framesSinceBuild < 90) {
      const dx = anchor[0] - cameraPos[0], dy = anchor[1] - cameraPos[1], dz = anchor[2] - cameraPos[2];
      if (dx * dx + dy * dy + dz * dz < CELL_SIZE * CELL_SIZE) {
        distant.update(cameraPos, ground, anchor, agl, detailed);
        for (const m of meshes) m.position.set(dx, dy, dz);
        return;
      }
    }
    anchor = [...cameraPos];
    const next = new Set<number>();
    obstacles.length = 0;
    anchorHeight = groundHeight;
    anchorKey = ground.groundKey;
    source = ground.source;
    framesSinceBuild = 0;
    for (const m of meshes) m.position.set(0, 0, 0);
    const foot = surfacePoint(shape, dir);
    const a = equatorialRadius(shape);
    const minRadius = shape.kind === 'sphere' ? a : (shape.b * shape.b) / a;
    const edgeCount = edgeCells(a);
    const step = 2 / edgeCount;
    const extent = (2 * SCATTER_RADIUS) / minRadius;

    let gi = 0;
    let ri = 0;
    let ti = 0;
    let firstDist = -1;
    let firstDy = 0;
    let camHeight = 0;
    let nCells = 0;
    let nNear = 0;
    let nTyped = 0;
    let nAbove = 0;
    let nSuppressed = 0;
    const full = (): boolean => ri >= ROCK_MAX && (ground.barren || (gi >= GRASS_MAX && ti >= TREE_MAX));
    for (const [face, basis] of FACE_BASES.entries()) {
      const dn = dot(dir, basis.n);
      if (dn < 0.5) continue;
      const p = unwarp(dot(dir, basis.u) / dn);
      const q = unwarp(dot(dir, basis.v) / dn);
      if (Math.abs(p) > 1 + extent || Math.abs(q) > 1 + extent) continue;
      const ix0 = Math.max(0, Math.floor((p + 1 - extent) / step));
      const ix1 = Math.min(edgeCount - 1, Math.floor((p + 1 + extent) / step));
      const iy0 = Math.max(0, Math.floor((q + 1 - extent) / step));
      const iy1 = Math.min(edgeCount - 1, Math.floor((q + 1 + extent) / step));
      for (let iy = iy0; iy <= iy1 && !full(); iy++) {
        for (let ix = ix0; ix <= ix1 && !full(); ix++) {
          const cell = scatterCell(ix, iy, face, !!ground.barren);
          nCells++;
          if (!cell) continue;
          const pd = faceParamToDir(face, cell.x * step - 1, cell.y * step - 1);
          if (ground.suppressDir !== undefined || ground.suppressWeight !== undefined) {
            const booleanSuppressed = ground.suppressDir?.(pd) === true;
            const weight = booleanSuppressed ? 1 : (ground.suppressWeight?.(pd) ?? 0);
            if (scatterSuppressed(face, ix, iy, weight)) {
              nSuppressed++;
              continue;
            }
          }
          const base = surfacePoint(shape, pd);
          const dx = base[0] - foot[0], dy = base[1] - foot[1], dz = base[2] - foot[2];
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > SCATTER_RADIUS * SCATTER_RADIUS) continue;
          nNear++;

          const { scale, rot, density } = cell;
          const grassPick = cell.grass, rockPick = cell.rock;
          const treeCandidate = cell.tree;
          if (!grassPick && !rockPick && !treeCandidate) continue;

          const h = ground.heightAt(pd);
          const above = h - ground.seaLevel;
          if (!(above >= 2)) continue;
          nAbove++;
          const cl = rockPick ? undefined : ground.climateAt(pd, h);
          const treeTakenOver =
            treeCandidate &&
            ground.treeSuppressWeight !== undefined &&
            scatterSuppressed(face, ix, iy, ground.treeSuppressWeight(pd));
          const fd = (treeCandidate || grassPick) ? woodlandForestDetail(pd, a) : null;
          const isTree = !treeTakenOver && treeCandidate && cl && supportsTrees(above, cl.temperature, cl.moisture) &&
            cell.habitat < 0.15 + 0.85 * fd!.canopy;
          const thinGrassInShade = fd !== null && (
            (fd.canopy > 0.65 && cell.habitat > 0.58) ||
            (fd.soil > 0.58 && cell.habitat > 0.45)
          );
          const isGrass = grassPick && !thinGrassInShade && cl && cl.moisture > 0.35 && cl.temperature > 0.22 && above < 3400;
          const isRock = rockPick;
          if (!isGrass && !isRock && !isTree) continue;
          nTyped++;

          const wx = base[0] + pd[0] * h;
          const wy = base[1] + pd[1] * h;
          const wz = base[2] + pd[2] * h;

          const camDist = distance([wx, wy, wz], cameraPos);
          if (!isGrass && ground.tiles && camDist >= cell.split + 18) continue;
          const splitFade = (!isGrass && ground.tiles)
            ? Math.min(1, Math.max(0, (cell.split + 18 - camDist) / 36))
            : 1;
          dummy.position.set(wx - cameraPos[0], wy - cameraPos[1], wz - cameraPos[2]);
          radial.set(pd[0], pd[1], pd[2]);
          qTilt.setFromUnitVectors(up, radial);
          qYaw.setFromAxisAngle(up, rot);
          dummy.quaternion.copy(qTilt).multiply(qYaw);

          if (isGrass && gi < GRASS_MAX) {
            const growth = Math.max(0, Math.min(1, (cl.temperature - CLIMATE_THRESHOLDS.snowTemperature) /
              (CLIMATE_THRESHOLDS.borealTemperature - CLIMATE_THRESHOLDS.snowTemperature)));
            const fade = Math.min(1, Math.max(0, (SCATTER_RADIUS - dummy.position.length()) / 55));
            if (fade <= 0) continue;
            const canopyNow = fd?.canopy ?? 0;
            const widthSpread = scale * (1.28 - 0.35 * canopyNow) * fade;
            dummy.scale.set(widthSpread, scale * (0.42 + 0.68 * growth) * (0.35 + 0.65 * fade), widthSpread);
            dummy.updateMatrix();
            if (firstDist < 0) {
              firstDist = dummy.position.length();
              firstDy = dummy.position.y;
              camHeight = height;
            }
            grass.setMatrixAt(gi, dummy.matrix);
            const tVar = density;
            const sunCol = tmpColor.copy(sunlitGrassA).lerp(sunlitGrassB, tVar);
            const shadeR = shadeGrassA.r + (shadeGrassB.r - shadeGrassA.r) * tVar;
            const shadeG = shadeGrassA.g + (shadeGrassB.g - shadeGrassA.g) * tVar;
            const shadeB = shadeGrassA.b + (shadeGrassB.b - shadeGrassA.b) * tVar;
            const kShade = Math.max(0, Math.min(1, (canopyNow - 0.22) / 0.48));
            tmpColor.setRGB(
              sunCol.r + (shadeR - sunCol.r) * kShade,
              sunCol.g + (shadeG - sunCol.g) * kShade,
              sunCol.b + (shadeB - sunCol.b) * kShade,
            );
            grass.setColorAt(gi, tmpColor);
            gi++;
          } else if (isTree && ti < TREE_MAX) {
            const treeH = cell.height * splitFade;
            dummy.scale.set(treeH * 0.56, treeH, treeH * 0.56);
            dummy.updateMatrix();
            treeCanopy.setMatrixAt(ti, dummy.matrix);
            treeTrunk.setMatrixAt(ti, dummy.matrix);
            next.add(scatterId(edgeCount, face, ix, iy));
            if (d2 < 24 * 24) obstacles.push({ base: [wx, wy, wz], height: treeH * 0.34, radius: treeH * 0.42 * 0.05 });
            ti++;
          } else if (isRock && ri < ROCK_MAX) {
            // 与 distantScatter.ts 统一多尺度岩石几何尺寸，交接无缝零跳变
            const size = cell.rockSize * splitFade;
            const sy = ground.barren ? size * (0.32 + density * 0.52) : size * (0.42 + density * 0.36);
            dummy.scale.set(size * scale, sy, size * 0.84);
            dummy.updateMatrix();
            rock.setMatrixAt(ri, dummy.matrix);
            next.add(scatterId(edgeCount, face, ix, iy));
            if (d2 < 24 * 24 && dummy.scale.y > 0.7) {
              obstacles.push({
                base: [wx, wy, wz],
                height: dummy.scale.y * 0.5,
                radius: Math.max(dummy.scale.x, dummy.scale.z) * 0.5,
              });
            }
            ri++;
          }
        }
      }
    }
    if (next.size !== detailed.size || ![...next].every((id) => detailed.has(id))) detailed = next;
    distant.update(cameraPos, ground, anchor, agl, detailed);
    grass.count = gi;
    rock.count = ri;
    treeCanopy.count = ti;
    treeTrunk.count = ti;
    lastStats = {
      cells: nCells, near: nNear, typed: nTyped, aboveWater: nAbove,
      grass: gi, rock: ri, tree: ti, suppressed: nSuppressed, firstDist, firstDy, camHeight,
    };
    grass.instanceMatrix.needsUpdate = true;
    if (grass.instanceColor && gi > 0) grass.instanceColor.needsUpdate = true;
    rock.instanceMatrix.needsUpdate = true;
    treeCanopy.instanceMatrix.needsUpdate = true;
    treeTrunk.instanceMatrix.needsUpdate = true;
    grass.computeBoundingSphere();
    rock.computeBoundingSphere();
    treeCanopy.computeBoundingSphere();
    treeTrunk.computeBoundingSphere();
  };

  return {
    instanceBytes: [...meshes, ...distant.meshes].reduce((n, m) => n + m.instanceMatrix.array.byteLength, 0),
    walkStep: (active, eye, upVec, delta, height) => {
      if (!(source === active && treeTrunk.visible)) return add(eye, delta);
      const extra = obstacleProvider?.() ?? [];
      return extra.length > 0
        ? walkAround(eye, upVec, delta, height, [...obstacles, ...extra])
        : walkAround(eye, upVec, delta, height, obstacles);
    },
    setObstacleProvider(provider) { obstacleProvider = provider; },
    setPilotTint(active) {
      canopyMat.color.setHex(active ? 0x669972 : 0x6c9552);
      trunkMat.color.setHex(active ? 0x4e4434 : 0x5a412d);
      distant.setPilotTint(active);
    },
    distant,
    grass,
    rock,
    treeCanopy,
    treeTrunk,
    update,
    air,
    setSpinAxis(axis, style) {
      rockMat.color.setHex(style === 'ice' ? 0x82b7d9 : style === 'basalt' ? 0x54484c : style === 'lunar' ? 0x91b1da : 0x8a8175);
      distant.rock.material.color.copy(rockMat.color);
      if (dot(axis, spinAxis) < 1 - 1e-12) source = null;
      spinAxis = axis;
    },
    invalidate() {
      anchor = null;
      source = null;
      anchorKey = undefined;
      framesSinceBuild = 0;
      detailed = new Set();
      obstacles.length = 0;
      for (const m of meshes) m.count = 0;
      lastStats = {
        cells: 0, near: 0, typed: 0, aboveWater: 0, grass: 0, rock: 0, tree: 0, suppressed: 0,
        firstDist: -1, firstDy: 0, camHeight: 0,
      };
      distant.clear();
    },
    stats: () => ({ ...lastStats }),
    dispose() {
      air.dispose();
      distant.dispose();
      grassGeo.dispose();
      canopyGeo.dispose();
      trunkGeo.dispose();
      grassMat.dispose();
      canopyMat.dispose();
      trunkMat.dispose();
      rockGeo.dispose();
      rockMat.dispose();
      grass.dispose();
      rock.dispose();
      treeCanopy.dispose();
      treeTrunk.dispose();
    },
  };
};
