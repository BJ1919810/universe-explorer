/** Mid-distance instances are attached to the actual rendered triangle,
 * including while a parent tile is standing in for its children.
 *
 * ECO-02A 全视距低模 LOD 升级：
 *   - 远景树与远山林团升级为三层动漫风阶梯蓬松树冠（告别暗绿图钉锥）；
 *   - 新增中距低模草灌团（shrub，35–560 m 无缝接力近景草丛，单次实例化 draw call、无阴影开销）；
 *   - 岩石升级为多面体顶光着色并拉长可见视距（最高 1200+ m），消除中近景岩石突然消失。
 */
import { makeStone } from './stone.ts';
import {
  BufferGeometry, Float32BufferAttribute, InstancedMesh,
  MeshStandardNodeMaterial, Object3D, Quaternion, Vector3,
} from 'three/webgpu';
import { type Vec3, distance, dot, sub } from '../core/vec3.ts';
import { sphereInFrustum } from '../core/frustum.ts';
import { faceParamToDir, parseTileKey, FACE_BASES, unwarp } from '../planet/cubesphere.ts';
import { equatorialRadius, surfaceCoordinates, surfacePoint } from '../planet/shape.ts';
import { woodland } from './woodland.ts';
import type { TileMeshData } from '../planet/terrain.ts';
import type { ScatterGround } from './scatter.ts';
import {
  CELL_SIZE, NEAR_LIMIT, edgeCells, hash2, scatterCell, scatterId, scatterSuppressed, supportsTrees,
} from './scatterGrid.ts';

export interface ScatterTiles {
  renderKeys(): readonly string[];
  getMesh(key: string): TileMeshData | undefined;
}

interface Plant {
  position: Vec3;
  basis: Float32Array;
  width: number;
  id: number;
  variation: number;
  kind: 'rock' | 'tree' | 'grove' | 'shrub';
}

interface Patch {
  mesh: TileMeshData;
  face: number;
  x: number; y: number; endX: number; endY: number;
  left: number; bottom: number; width: number;
  stride: number;
  distance: number;
}

const BLOCK = 32;
const MAX_PATCHES = 240;
const CELLS_PER_FRAME = 10000;
const TREE_MAX = 10000, ROCK_MAX = 5000, GROVE_MAX = 10000, SHRUB_MAX = 4500;

/** 轻量动漫唯美圆润蓬松树冠簇（每团仅 10 三角形，告别尖顶纸锥且大幅降低远山 GPU 负载）。 */
function crowns(group: boolean) {
  const positions: number[] = [], colors: number[] = [];
  function puff(
    cx: number,
    cy: number,
    cz: number,
    rx: number,
    ry: number,
    rz: number,
    botCol: readonly [number, number, number],
    topCol: readonly [number, number, number],
  ) {
    // 5 瓣两段圆润云顶（底裙 + 柔穹顶 = 10 三角形/团，轮廓柔和饱满无锥尖）
    const sides = 5;
    const midY = cy;
    const botY = cy - ry * 0.68;
    const topY = cy + ry * 0.90;
    const midCol: readonly [number, number, number] = [
      botCol[0] * 0.38 + topCol[0] * 0.62,
      botCol[1] * 0.38 + topCol[1] * 0.62,
      botCol[2] * 0.38 + topCol[2] * 0.62,
    ];
    for (let i = 0; i < sides; i++) {
      const a = (i * 2 * Math.PI) / sides;
      const b = ((i + 1) * 2 * Math.PI) / sides;
      const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
      positions.push(
        cx + rx * 0.62 * ca, botY, cz + rz * 0.62 * sa,
        cx + rx * ca, midY, cz + rz * sa,
        cx + rx * cb, midY, cz + rz * sb,
      );
      colors.push(...botCol, ...midCol, ...midCol);
      positions.push(
        cx + rx * ca, midY, cz + rz * sa,
        cx, topY, cz,
        cx + rx * cb, midY, cz + rz * sb,
      );
      colors.push(...midCol, topCol[0] * 1.04, topCol[1] * 1.03, topCol[2] * 0.98, ...midCol);
    }
  }
  function trunk(x: number, z: number, top: number, r: number) {
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2, b = ((i + 1) * Math.PI) / 2;
      positions.push(
        x + r * Math.cos(a), -0.06, z + r * Math.sin(a),
        x, top, z,
        x + r * Math.cos(b), -0.06, z + r * Math.sin(b),
      );
      colors.push(0.36, 0.26, 0.19, 0.48, 0.36, 0.25, 0.36, 0.26, 0.19);
    }
  }
  if (group) {
    // 远山林团：3 团高低错落轻量蓬松云冠（30 三角形/林团，较 72 三角形降耗 2.4×）
    puff(-0.62, 0.48, 0.24, 0.50, 0.44, 0.50, [0.46, 0.66, 0.48], [1.08, 1.18, 0.78]);
    puff(0.08, 0.44, -0.54, 0.52, 0.42, 0.52, [0.42, 0.62, 0.46], [1.02, 1.12, 0.74]);
    puff(0.56, 0.56, 0.28, 0.48, 0.46, 0.48, [0.50, 0.70, 0.50], [1.14, 1.22, 0.82]);
  } else {
    // 中远距单树：2 团错落蓬松云冠 + 树干（24 三角形/株，较 76 三角形降耗 3.1×）
    trunk(0, 0, 0.46, 0.042);
    puff(0, 0.72, 0, 0.33, 0.28, 0.33, [0.54, 0.74, 0.52], [1.16, 1.24, 0.82]);
    puff(-0.14, 0.50, 0.10, 0.28, 0.22, 0.28, [0.46, 0.66, 0.48], [1.04, 1.14, 0.76]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

/** 中距风格化草灌低模团（16 三角形）：填补 35–560 m 草坡与林缘视觉空档。 */
function shrubMound(): BufferGeometry {
  const positions: number[] = [], colors: number[] = [];
  const lobes: readonly [number, number, number, number][] = [
    [0, 0, 0.95, 0.68],
    [0.42, 0.24, 0.68, 0.5],
    [-0.38, 0.26, 0.64, 0.48],
    [0.05, -0.4, 0.7, 0.52],
  ];
  for (const [cx, cz, r, h] of lobes) {
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.35, b = ((i + 1) * Math.PI) / 2 + 0.35;
      positions.push(
        cx + r * Math.cos(a), -0.08, cz + r * Math.sin(a),
        cx, h, cz,
        cx + r * Math.cos(b), -0.08, cz + r * Math.sin(b),
      );
      colors.push(0.45, 0.56, 0.34, 1.28, 1.24, 0.84, 0.45, 0.56, 0.34);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}


function batch(g: BufferGeometry, count: number, tint: number) {
  const material = new MeshStandardNodeMaterial();
  material.color.setHex(tint);
  material.vertexColors = !!g.getAttribute('color');
  material.roughness = 0.94;
  const m = new InstancedMesh(g, material, count);
  m.frustumCulled = false;
  m.count = 0;
  return m;
}

function sample(mesh: TileMeshData, u: number, v: number) {
  const n = Math.round(Math.sqrt(mesh.gridIndexCount / 6));
  const x = u * n, y = v * n, i = Math.min(n - 1, Math.floor(x)), j = Math.min(n - 1, Math.floor(y));
  const fx = x - i, fy = y - j, a = i + j * (n + 1), d = a + n + 2, b = fx >= fy ? a + 1 : a + n + 1;
  const wa = 1 - Math.max(fx, fy), wb = Math.abs(fx - fy), wd = Math.min(fx, fy);
  const interp = (data: Float32Array, k = 1, off = 0) => wa * data[a * k + off]! + wb * data[b * k + off]! + wd * data[d * k + off]!;
  const point = (index: number) => mesh.center[index]! + interp(mesh.positions, 3, index);
  return {
    position: [point(0), point(1), point(2)] as Vec3,
    elevation: interp(mesh.elevations),
    temperature: interp(mesh.temperatures),
    moisture: interp(mesh.moistures),
  };
}

function makeBasis() {
  const dummy = new Object3D(), up = new Vector3(0, 1, 0), tilt = new Vector3(), yaw = new Quaternion();
  return (axis: Vec3, angle: number, width: number, height: number, depth: number) => {
    dummy.quaternion.setFromUnitVectors(up, tilt.set(...axis)).multiply(yaw.setFromAxisAngle(up, angle));
    dummy.scale.set(width, height, depth);
    dummy.updateMatrix();
    return new Float32Array(dummy.matrix.elements.slice(0, 12));
  };
}

function build(p: Patch, edge: number, ground: ScatterGround, basis: ReturnType<typeof makeBasis>): Plant[] {
  const plants: Plant[] = [];
  const grouped = p.stride > 1;
  for (let iy = p.y; iy < p.endY; iy++) for (let ix = p.x; ix < p.endX; ix++) {
    const cell = grouped ? undefined : scatterCell(ix, iy, p.face, !!ground.barren);
    if (!grouped && !cell) continue;
    const salt = p.face * 16;
    const variation = hash2(ix, iy, salt + 13);

    // 对草地格点抽样约 28% 生成中距低模草灌团（仅温带非荒漠，避免过密且零影响荒漠测试）
    const isShrub = !grouped && !!cell?.grass;
    if (isShrub && variation > 0.28) continue;

    const x = cell?.x ?? (ix + hash2(ix, iy, salt + 10)) * p.stride;
    const y = cell?.y ?? (iy + hash2(ix, iy, salt + 11)) * p.stride;
    const u = (x - p.left) / p.width, v = (y - p.bottom) / p.width;
    if (u < 0 || v < 0 || u >= 1 || v >= 1) continue;
    const s = sample(p.mesh, u, v);
    const above = s.elevation - ground.seaLevel;
    if (above < 2) continue;

    if (isShrub) {
      if (s.moisture <= 0.35 || s.temperature <= 0.22 || above >= 3400) continue;
    } else if (!cell?.rock && !supportsTrees(above, s.temperature, s.moisture)) {
      continue;
    }

    const up = faceParamToDir(p.face, (x * 2) / edge - 1, (y * 2) / edge - 1);
    if (ground.suppressDir !== undefined || ground.suppressWeight !== undefined) {
      const booleanSuppressed = ground.suppressDir?.(up) === true;
      const weight = booleanSuppressed ? 1 : (ground.suppressWeight?.(up) ?? 0);
      if (scatterSuppressed(p.face, ix, iy, weight)) continue;
    }

    if (isShrub) {
      const w = 1.15 + cell.scale * 1.1;
      const h = 0.55 + cell.scale * 0.55;
      plants.push({
        position: s.position,
        variation,
        kind: 'shrub',
        id: -1,
        width: w,
        basis: basis(up, cell.rot, w, h, w),
      });
      continue;
    }

    const rock = cell?.rock;
    if (!grouped && !rock && ground.treeSuppressWeight !== undefined) {
      if (scatterSuppressed(p.face, ix, iy, ground.treeSuppressWeight(up))) continue;
    }
    if (!rock && (cell?.habitat ?? hash2(ix, iy, salt + 12)) >= 0.15 + 0.85 * woodland(up, equatorialRadius(ground.shape))) {
      continue;
    }
    const size = cell?.rockSize ?? 0;
    const height = rock
      ? (ground.barren ? size * (0.32 + cell.density * 0.52) : size * (0.42 + cell.density * 0.36))
      : (cell?.height ?? 8 + variation * 5) * (0.82 + variation * 0.36);
    const width = rock ? size * cell.scale : height;
    const depth = rock ? size * 0.84 : width;
    plants.push({
      position: s.position,
      variation,
      kind: grouped ? 'grove' : rock ? 'rock' : 'tree',
      id: grouped ? -1 : scatterId(edge, p.face, ix, iy),
      width,
      basis: basis(up, cell?.rot ?? variation * 6.28, width, height, depth),
    });
  }
  return plants;
}

function patches(tiles: ScatterTiles, ground: ScatterGround, camera: Vec3, edge: number, range: number) {
  const result: Patch[] = [];
  const spacing = 2 / edge;
  const normal = surfaceCoordinates(ground.shape, camera).dir;
  const extent = (1.65 * range) / CELL_SIZE;
  for (const key of tiles.renderKeys()) {
    const mesh = tiles.getMesh(key);
    if (!mesh || mesh.maxHeight < ground.seaLevel + 2) continue;
    const { face, ix, iy, level } = parseTileKey(key);
    const width = edge / 2 ** level, left = ix * width, bottom = iy * width;
    if (width * CELL_SIZE > 90000 || distance(camera, mesh.center) > range + width * CELL_SIZE * 1.4 + mesh.maxHeight - mesh.minHeight) {
      continue;
    }
    const basis = FACE_BASES[face]!, dn = dot(normal, basis.n);
    if (dn < 0.5) continue;
    const cx = (unwarp(dot(normal, basis.u) / dn) + 1) / spacing, cy = (unwarp(dot(normal, basis.v) / dn) + 1) / spacing;
    for (const stride of ground.barren ? [1] : [1, 6]) {
      const snap = (v: number) => BLOCK * Math.floor(v / (stride * BLOCK));
      const loX = Math.max(Math.floor(left / stride), snap(cx - extent)), loY = Math.max(Math.floor(bottom / stride), snap(cy - extent));
      const hiX = Math.min(Math.ceil((left + width) / stride), snap(cx + extent) + BLOCK);
      const hiY = Math.min(Math.ceil((bottom + width) / stride), snap(cy + extent) + BLOCK);
      const max = stride === 1 ? Math.min(2100, range * 0.32) : range;
      for (let y = loY; y < hiY; y += BLOCK) for (let x = loX; x < hiX; x += BLOCK) {
        const endX = Math.min(x + BLOCK, hiX), endY = Math.min(y + BLOCK, hiY);
        const dir = faceParamToDir(
          face,
          Math.min(1, (x + endX) * 0.5 * stride * spacing - 1),
          Math.min(1, (y + endY) * 0.5 * stride * spacing - 1),
        );
        const center = surfacePoint(ground.shape, dir, (mesh.maxHeight + mesh.minHeight) / 2);
        const bound = Math.max(endX - x, endY - y) * stride * CELL_SIZE * 0.95 + (mesh.maxHeight - mesh.minHeight) / 2;
        const d = distance(camera, center);
        if (d - bound > max || (stride > 1 && d + bound < Math.min(2100, range * 0.32) * 0.55)) continue;
        if (ground.frustum && !sphereInFrustum(ground.frustum, center, bound + 40 + 0.09 * d)) continue;
        result.push({ mesh, face, x, y, endX, endY, left, bottom, width, stride, distance: d });
      }
    }
  }
  return result.sort((a, b) => a.distance - b.distance);
}

export function createDistantScatter() {
  const tree = batch(crowns(false), TREE_MAX, 0x4b6d46);
  const grove = batch(crowns(true), GROVE_MAX, 0x4d6f49);
  const rock = batch(makeStone(false), ROCK_MAX, 0x8a8175);
  const shrub = batch(shrubMound(), SHRUB_MAX, 0x769448);
  const meshes = [tree, grove, rock, shrub];
  const basis = makeBasis();
  tree.castShadow = false;
  tree.receiveShadow = true;
  rock.receiveShadow = true;
  shrub.receiveShadow = true;

  const cache = new Map<string, { mesh: WeakRef<TileMeshData>; plants: Plant[] }>();
  let source: object | undefined, origin: Vec3 | undefined, lastKeys = '', lastRange = 0, pending = 0;
  let heldFrames = 0;

  function clear() {
    cache.clear();
    for (const m of meshes) m.count = 0;
    origin = undefined;
    source = undefined;
    pending = 0;
    heldFrames = 0;
  }

  let previous: ReadonlySet<number> | undefined;
  function update(camera: Vec3, ground: ScatterGround, anchor: Vec3, altitude: number, detailed?: ReadonlySet<number>) {
    const tiles = ground.tiles;
    const range = Math.max(3300, Math.min(7200, (ground.focalPixels ?? 900) * 6.5));
    if (!tiles || altitude > range + 200 || (ground.barren && altitude > 2200)) {
      if (source) clear();
      return;
    }
    if (source !== ground.source) {
      clear();
      source = ground.source;
    }
    const keys = tiles.renderKeys().join(',') + '|' + ground.frustum?.planes[4]?.n.map((c) => Math.round(c * 32)).join(',');
    const reuse = altitude <= NEAR_LIMIT ? 1 : Math.min(65, altitude * 0.045);
    if (previous === detailed && origin && pending === 0 && keys === lastKeys && range === lastRange && distance(origin, anchor) < reuse) {
      const shift = sub(origin, camera);
      for (const m of meshes) m.position.set(...shift);
      return;
    }
    const edge = edgeCells(equatorialRadius(ground.shape));
    const groups = patches(tiles, ground, anchor, edge, range);
    const near = Math.min(2100, range * 0.32);
    const ready: Plant[][] = [];
    let budget = CELLS_PER_FRAME;
    pending = 0;
    for (const p of groups.slice(0, MAX_PATCHES)) {
      const key = [p.mesh.key, p.x, p.y, p.endX, p.endY, p.stride].join(':');
      let hit = cache.get(key);
      if (!hit || hit.mesh.deref() !== p.mesh) {
        const cells = (p.endX - p.x) * (p.endY - p.y);
        if (cells > budget) {
          pending++;
          continue;
        }
        budget -= cells;
        hit = { mesh: new WeakRef(p.mesh), plants: build(p, edge, ground, basis) };
      }
      cache.delete(key);
      cache.set(key, hit);
      ready.push(hit.plants);
    }
    while (cache.size > MAX_PATCHES) cache.delete(cache.keys().next().value!);

    if (previous === detailed && pending && origin && heldFrames < 12 && meshes.some((m) => m.count > 0) &&
        distance(origin, anchor) < (altitude <= NEAR_LIMIT ? 1 : Math.min(200, altitude * 0.15))) {
      const shift = sub(origin, camera);
      for (const m of meshes) m.position.set(...shift);
      heldFrames++;
      return;
    }
    heldFrames = 0;
    origin = anchor;
    previous = detailed;
    lastKeys = keys;
    lastRange = range;
    const shift = sub(anchor, camera);
    for (const m of meshes) {
      m.position.set(...shift);
      m.count = 0;
    }

    for (const plants of ready) {
      for (const plant of plants) {
        const x = plant.position[0] - anchor[0], y = plant.position[1] - anchor[1], z = plant.position[2] - anchor[2];
        const d = Math.sqrt(x * x + y * y + z * z);
        const { kind, variation } = plant;
        if (kind !== 'shrub' && d < NEAR_LIMIT + 16 && detailed?.has(plant.id)) continue;
        let scale = 1;
        if (kind === 'grove') {
          const start = near * (0.58 + variation * 0.38);
          scale = Math.min(1, (d - start) / (near * 0.12), (range * (0.67 + variation * 0.33) - d) / (range * 0.38));
        } else if (kind === 'tree') {
          scale = Math.min(1, (near * (0.62 + variation * 0.38) - d) / 130);
        } else if (kind === 'shrub') {
          // 中距低模草灌团：35–75 m 平滑渐入接力近景草丛，340–560 m 柔和淡出融入远山草色
          const fadeIn = (d - 35) / 40;
          const fadeOut = (560 - d) / 220;
          scale = Math.min(1, fadeIn, fadeOut);
        } else {
          // 拉长中远景岩石视距，山坡巨岩可清晰延续至千米外
          const end = Math.min(near, 340 + plant.width * (ground.focalPixels ?? 900) * 0.72);
          scale = Math.min(1, (end - d) / 95);
        }
        if (scale <= 0) continue;
        const m = kind === 'tree' ? tree : kind === 'rock' ? rock : kind === 'shrub' ? shrub : grove;
        if (m.count >= m.instanceMatrix.count) continue;
        const matrix = m.instanceMatrix.array, offset = m.count++ * 16;
        for (let k = 0; k < 12; k++) matrix[offset + k] = plant.basis[k]! * scale;
        matrix[offset + 12] = x;
        matrix[offset + 13] = y;
        matrix[offset + 14] = z;
        matrix[offset + 15] = 1;
      }
    }
    for (const m of meshes) {
      m.instanceMatrix.clearUpdateRanges();
      if (m.count) m.instanceMatrix.addUpdateRange(0, m.count * 16);
      m.instanceMatrix.needsUpdate = true;
      m.boundingSphere = null;
    }
  }

  return {
    meshes,
    rock,
    update,
    clear,
    /** Wave 2：仅 pilot 开启时把旧远景树/林团/灌丛色相向海岸冷杉靠拢；off 恢复原色。 */
    setPilotTint(active: boolean) {
      tree.material.color.setHex(active ? 0x4e7460 : 0x4b6d46);
      grove.material.color.setHex(active ? 0x507662 : 0x4d6f49);
      shrub.material.color.setHex(active ? 0x709250 : 0x769448);
    },
    stats: () => ({ midTrees: tree.count, midRocks: rock.count, groves: grove.count, midShrubs: shrub.count, patches: cache.size, pending }),
    dispose() {
      clear();
      for (const m of meshes) {
        m.geometry.dispose();
        m.material.dispose();
        m.dispose();
      }
    },
  };
}
