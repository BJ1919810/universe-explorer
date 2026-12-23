/**
 * Independent CPU diagnostic of the terrain triangles submitted this frame.
 * No height function, collision lookup or GPU readback. This cannot certify
 * shader output, water, objects or subpixel coverage between sampled rays.
 */
import { Box3, Ray, Vector3 } from 'three/webgpu';
import { quatRotate, type Quat } from '../core/quat.ts';
import { length, negate, scale, type Vec3 } from '../core/vec3.ts';
import { parseTileKey } from '../planet/cubesphere.ts';
import { equatorialRadius, surfaceCoordinates } from '../planet/shape.ts';
import type { TerrainSource, TileMeshData } from '../planet/terrain.ts';
import type { TileManager } from '../streaming/tileManager.ts';

interface ProbeFrame {
  tiles: Pick<TileManager, 'gridSize' | 'renderKeys' | 'getMesh'>;
  terrain: Pick<TerrainSource, 'shape' | 'metadata'>;
  position: Vec3;
  orientation: Quat;
  width: number;
  height: number;
  fovYRad: number;
  near: number;
  far: number;
  enabled?: boolean;
}

export interface TerrainHit {
  key: string | null;
  level: number;
  visible: boolean;
  distance: number;
  skirt: boolean;
  /** 命中点的天体固定系坐标；未命中为 null（R2.1：把像素与 CPU 密度对上）。 */
  point: Vec3 | null;
}

export interface CoverageReport {
  /** hits + uncovered. Sky and ambiguous misses are counted separately. */
  total: number;
  hits: number;
  skirtHits: number;
  sky: number;
  uncertain: number;
  uncovered: number;
  uncoveredFraction: number;
  samples: { x: number; y: number; expected: string; rendered: string | null }[];
}

// Contiguous ranges of indices keep the acceleration data small. The mesh
// object, not the topology key, owns the lifetime (source revisions may differ).
const BLOCK = 32 * 3;
interface MeshBounds { box: Box3; blocks: Box3[] }
const cache = new WeakMap<TileMeshData, MeshBounds>();

function boundsOf(mesh: TileMeshData): MeshBounds {
  const hit = cache.get(mesh);
  if (hit) return hit;
  const box = new Box3();
  const blocks: Box3[] = [];
  const p = new Vector3();
  for (let i = 0; i < mesh.indices.length; i += BLOCK) {
    const block = new Box3();
    const end = Math.min(i + BLOCK, mesh.indices.length);
    for (let k = i; k < end; k++) {
      block.expandByPoint(p.fromArray(mesh.positions, 3 * mesh.indices[k]!));
    }
    box.union(block);
    blocks.push(block);
  }
  const result = { box, blocks };
  cache.set(mesh, result);
  return result;
}

/** Construct once per queried frame. Pixel coordinates use the drawing buffer. */
export class TerrainProbe {
  private readonly meshes: { mesh: TileMeshData; origin: Vector3; bounds: MeshBounds }[] = [];
  private readonly rayLocal = new Ray();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly c = new Vector3();
  private readonly point = new Vector3();
  private readonly frame: ProbeFrame;

  constructor(frame: ProbeFrame) {
    this.frame = frame;
    if (frame.enabled === false) return;
    for (const key of frame.tiles.renderKeys()) {
      const mesh = frame.tiles.getMesh(key);
      if (!mesh) continue;
      // Subtract in double precision. The worker's float32 vertices are local.
      const origin = new Vector3().fromArray(frame.position).sub(new Vector3().fromArray(mesh.center));
      this.meshes.push({ mesh, origin, bounds: boundsOf(mesh) });
    }
  }

  private cast(dir: Vec3, near: number, far: number, includeSkirts: boolean): TerrainHit {
    const ray = this.rayLocal;
    ray.direction.fromArray(dir);
    const gridEnd = 6 * this.frame.tiles.gridSize ** 2;
    const hit: TerrainHit = { key: null, level: -1, visible: false, distance: -1, skirt: false, point: null };
    let nearest = far;
    for (const { mesh, origin, bounds } of this.meshes) {
      ray.origin.copy(origin);
      if (!ray.intersectsBox(bounds.box)) continue;
      const limit = includeSkirts ? mesh.indices.length : Math.min(gridEnd, mesh.indices.length);
      for (let start = 0; start < limit; start += BLOCK) {
        if (!ray.intersectsBox(bounds.blocks[start / BLOCK]!)) continue;
        const end = Math.min(start + BLOCK, limit);
        for (let i = start; i < end; i += 3) {
          this.a.fromArray(mesh.positions, 3 * mesh.indices[i]!);
          this.b.fromArray(mesh.positions, 3 * mesh.indices[i + 1]!);
          this.c.fromArray(mesh.positions, 3 * mesh.indices[i + 2]!);
          // Match the terrain material's front faces. Skirts have both windings.
          if (!ray.intersectTriangle(this.a, this.b, this.c, true, this.point)) continue;
          const distance = this.point.distanceTo(origin);
          if (distance < near || distance > nearest || (distance === nearest && i >= gridEnd)) continue;
          nearest = distance;
          hit.key = mesh.key;
          hit.level = parseTileKey(mesh.key).level;
          hit.visible = true;
          hit.distance = distance;
          hit.skirt = i >= gridEnd;
          hit.point = [
            mesh.center[0] + this.point.x,
            mesh.center[1] + this.point.y,
            mesh.center[2] + this.point.z,
          ];
        }
      }
    }
    return hit;
  }

  private screen(x: number, y: number) {
    const f = this.frame;
    const pixel = 2 * Math.tan(f.fovYRad / 2) / f.height;
    const d = quatRotate(f.orientation, [(x - f.width / 2) * pixel, (f.height / 2 - y) * pixel, -1]);
    // Perspective clip planes are measured along the view axis, not the ray.
    const l = length(d);
    return { dir: scale(d, 1 / l), near: f.near * l, far: f.far * l };
  }

  ray(screenX: number, screenY: number): TerrainHit {
    const { dir, near, far } = this.screen(screenX, screenY);
    return this.cast(dir, near, far, true);
  }

  /** Nadir is independent of camera orientation and clip planes. A tile
   * culled out of the render set cannot provide independent ground evidence. */
  ground(): TerrainHit {
    const { dir } = surfaceCoordinates(this.frame.terrain.shape, this.frame.position);
    return this.cast(negate(dir), 0, Infinity, false);
  }

  coverage(cols = 48, rows = 27): CoverageReport {
    if (!Number.isSafeInteger(cols) || !Number.isSafeInteger(rows) || cols < 1 || rows < 1)
      throw new RangeError('coverage requires positive integer sample dimensions');
    const f = this.frame;
    const result: CoverageReport = {
      total: 0, hits: 0, skirtHits: 0, sky: 0, uncertain: 0,
      uncovered: 0, uncoveredFraction: 0, samples: [],
    };
    if (f.enabled === false) return result;

    // Scale to a unit sphere. Bound the ideal surface plus DEM displacement
    // and chord sag even for a level-0 grid. Each equiangular grid coordinate
    // changes by at most pi/(4N) from a cell centre. Mapping its normal to the
    // scaled surface multiplies angular speed by at most a/b.
    const { shape, metadata } = f.terrain;
    const a = equatorialRadius(shape), b = shape.kind === 'sphere' ? a : shape.b;
    const delta = Math.max(Math.abs(metadata.minHeight), Math.abs(metadata.maxHeight)) / b + 1e-6;
    const angle = Math.min(Math.PI / 2, Math.PI * a / (2 * f.tiles.gridSize * b));
    const inner = Math.max(0, Math.cos(angle) - delta);
    const outer = 1 + delta;
    const scaled = (v: Vec3) => new Vector3(v[0] / a, v[1] / b, v[2] / a);
    const origin = scaled(f.position);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = (c + 0.5) * f.width / cols;
        const y = (r + 0.5) * f.height / rows;
        const { dir, near, far } = this.screen(x, y);
        const d = scaled(dir);
        const t = Math.max(near, Math.min(far, -origin.dot(d) / d.lengthSq()));
        const radius = d.multiplyScalar(t).add(origin).length();
        const required = radius < inner && origin.length() > inner;
        // An opposite-side skirt behind the body cannot fill a front-side hole.
        const hit = this.cast(dir, near, required ? t : far, true);
        if (hit.visible) {
          result.hits++;
          if (hit.skirt) result.skirtHits++;
        } else if (required) {
          result.uncovered++;
          if (result.samples.length < 12)
            result.samples.push({ x, y, expected: 'terrain', rendered: null });
        } else if (radius > outer) result.sky++;
        else result.uncertain++;
      }
    }
    result.total = result.hits + result.uncovered;
    result.uncoveredFraction = result.total ? result.uncovered / result.total : 0;
    return result;
  }
}
