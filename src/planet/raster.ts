/**
 * Geodetic degrees, +Y north and +Z east, rows ordered north to south.
 * Importers convert to the body's frame before constructing a grid. For an
 * observed product any spatial geoid correction must already be baked in.
 */
import type { Vec3 } from '../core/vec3.ts';
import { geodeticAngles } from './shape.ts';
import { ProceduralTerrain, type ProceduralTerrainParams, type TerrainMetadata } from './terrain.ts';

interface Registration {
  /** Width of the exposed coverage edge in cells, after mosaicking. */
  readonly featherCells?: number;
  readonly registration: 'post' | 'area';
  /** NW sample for posts, NW outer corner for areas. */
  readonly west: number; readonly north: number;
  readonly dx: number; readonly dy: number;
  readonly cols: number; readonly rows: number;
}

export interface RasterGrid extends Registration {
  readonly id: string;
  readonly version: string;
  /** Give contiguous pieces a common ID to interpolate through their internal boundaries. */
  readonly mosaic?: string;
  /** Higher first, then smaller angular cell area, then lexical layer ID. */
  readonly priority?: number;
  readonly provenance?: 'synthetic' | 'observed' | 'derived';
  readonly datum?: string;
  readonly values: readonly number[];
  readonly noData: number;
  readonly scale: number; readonly offset: number;
  /** Constant correction to the body's reference surface, in metres. */
  readonly datumOffset: number;
}

export type RasterSample =
  | { readonly valid: true; readonly height: number; readonly source: string }
  | { readonly valid: false; readonly reason: 'outside' | 'nodata' };

const EPS = 1e-9; // degrees at the coverage test, sample units at integer posts
const extentX = (g: Registration) => g.cols - (g.registration === 'post' ? 1 : 0);
const extentY = (g: Registration) => g.rows - (g.registration === 'post' ? 1 : 0);
const periodic = (g: Registration) => Math.abs(extentX(g) * g.dx - 360) < EPS;
const snap = (v: number) => Math.abs(v - Math.round(v)) < EPS ? Math.round(v) : v;
const smooth = (v: number) => v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v);
function eastOf(lon: number, west: number): number {
  const span = (lon - west) % 360;
  return Math.abs(span) < 1e-12 || Math.abs(span) > 360 - 1e-12 ? 0 : span < 0 ? span + 360 : span;
}

const label = (value: unknown) => typeof value === 'string' && value.trim().length > 0;

export function validateGrid(g: RasterGrid): void {
  if (!label(g.id) || !label(g.version) || (g.mosaic !== undefined && !label(g.mosaic)) ||
      (g.datum !== undefined && !label(g.datum)) ||
      (g.provenance !== undefined && g.provenance !== 'observed' && g.provenance !== 'derived' && g.provenance !== 'synthetic') ||
      ((g.provenance === 'observed' || g.provenance === 'derived') && !g.datum) ||
      (g.registration !== 'post' && g.registration !== 'area') ||
      g.cols < 2 || g.rows < 2 || !Number.isInteger(g.cols) || !Number.isInteger(g.rows) ||
      !Array.isArray(g.values) || g.values.length !== g.cols * g.rows || !(g.dx > 0) || !(g.dy > 0) ||
      typeof g.noData !== 'number' ||
      (g.featherCells !== undefined && (!Number.isFinite(g.featherCells) || g.featherCells < 1)) ||
      (g.priority !== undefined && !Number.isFinite(g.priority)) ||
      ![g.west, g.north, g.dx, g.dy, g.scale, g.offset, g.datumOffset].every(Number.isFinite) ||
      g.north > 90 + EPS || g.north - extentY(g) * g.dy < -90 - EPS ||
      extentX(g) * g.dx > 360 + EPS)
    throw new Error('invalid raster: ' + g.id);
}

/** Raw descriptor samples + Float64 converted posts + one byte of validity per post. */
export const MAX_RASTER_BYTES = 16 * 1024 * 1024;
export function rasterBudget(grids: readonly RasterGrid[]): number {
  if (!Array.isArray(grids) || !grids.length || grids.length > 64)
    throw new RangeError('expected 1 to 64 regional raster blocks');
  let bytes = 0;
  const seen = new Set<string>();
  for (const g of grids) {
    validateGrid(g);
    if (seen.has(g.id)) throw new Error('duplicate raster id: ' + g.id);
    seen.add(g.id);
    bytes += 17 * g.values.length;
    if (bytes > MAX_RASTER_BYTES) throw new RangeError('raster snapshot exceeds byte budget');
  }
  for (const g of grids) if (g.mosaic && seen.has(g.mosaic))
    throw new Error('mosaic collides with raster id: ' + g.mosaic);
  return bytes;
}

export interface RasterLayer extends Registration {
  readonly id: string;
  readonly version: string;
  readonly priority: number;
  readonly provenance: 'observed' | 'synthetic' | 'derived';
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly values: Float64Array;
  readonly confidence: Uint8Array;
  readonly completeGlobe: boolean;
}

function decoded(g: RasterGrid, i: number): number {
  const raw = g.values[i]!;
  if (!Number.isFinite(raw) || raw === g.noData) return NaN;
  const height = raw * g.scale + g.offset + g.datumOffset;
  if (!Number.isFinite(Math.fround(height))) throw new Error('height overflow: ' + g.id);
  return height;
}

/** Reject conflicting shared posts instead of silently selecting the last arriving tile. */
function requireAgreement(a: number, b: number, id: string): void {
  if (!Object.is(a, b) && !(Math.abs(a - b) < 1e-7))
    throw new Error('inconsistent shared raster post: ' + id);
}

/** Rectangular mosaics only. Sparse inputs cannot cause a large bounding-box allocation. */
function prepareLayer(id: string, pieces: RasterGrid[]): RasterLayer {
  pieces.sort((a, b) => a.id < b.id ? -1 : 1);
  const first = pieces[0]!;
  const { dx, dy, registration, version } = first;
  const priority = first.priority ?? 0, provenance = first.provenance ?? 'synthetic';
  // Pick the tightest longitude interval, including across ±180°.
  let west = first.west, width = Infinity;
  for (const candidate of pieces) {
    const span = Math.max(...pieces.map(g => eastOf(g.west, candidate.west) + extentX(g) * g.dx));
    if (span < width) { west = candidate.west; width = span; }
  }
  const north = Math.max(...pieces.map(g => g.north));
  let cols = 0, rows = 0, supplied = 0;
  const offsets = pieces.map(g => {
    const x = snap(eastOf(g.west, west) / dx), y = snap((north - g.north) / dy);
    if (width > 360 + EPS || !Number.isInteger(x) || !Number.isInteger(y) ||
        g.dx !== dx || g.dy !== dy || g.registration !== registration || g.version !== version ||
        (g.featherCells ?? 1) !== (first.featherCells ?? 1) ||
        (g.priority ?? 0) !== priority || (g.provenance ?? 'synthetic') !== provenance)
      throw new Error('incompatible raster mosaic: ' + id);
    cols = Math.max(cols, x + g.cols);
    rows = Math.max(rows, y + g.rows);
    supplied += g.values.length;
    return { g, x, y };
  });
  if (cols * rows > supplied) throw new Error('sparse raster mosaic: ' + id);
  const values = new Float64Array(cols * rows);
  const confidence = new Uint8Array(values.length);
  let minHeight = Infinity, maxHeight = -Infinity;
  for (const { g, x, y } of offsets) {
    for (let j = 0; j < g.rows; j++) for (let i = 0; i < g.cols; i++) {
      const index = (j + y) * cols + i + x;
      const h = decoded(g, j * g.cols + i);
      if (confidence[index]) {
        requireAgreement(values[index]!, h, id);
        continue;
      }
      confidence[index] = 1;
      values[index] = h;
      if (h < minHeight) minHeight = h;
      if (h > maxHeight) maxHeight = h;
    }
  }
  if (confidence.includes(0)) throw new Error('sparse raster mosaic: ' + id);
  const layer = { id, featherCells:first.featherCells ?? 1, version, priority, provenance, dx, dy, registration, west, north,
    cols, rows, values, confidence, minHeight, maxHeight };
  const wrap = periodic(layer), period = extentX(layer);
  // Strict bilinear validity excludes a whole cell for any missing corner.
  // Give every vertex of that cell zero confidence, so the next valid cell
  // can smoothly taper to the lower layer before interpolation becomes invalid.
  for (let k = 0; k < values.length; k++) {
    if (Number.isFinite(values[k])) continue;
    const x = k % cols, y = Math.floor(k / cols);
    for (let j = Math.max(0, y - 1); j <= Math.min(rows - 1, y + 1); j++) {
      for (let i = x - 1; i <= x + 1; i++) {
        if (!wrap && (i < 0 || i >= cols)) continue;
        const col = wrap ? (i + period) % period : i;
        confidence[j * cols + col] = 0;
        if (wrap && registration === 'post' && !col) confidence[j * cols + period] = 0;
      }
    }
  }
  if (wrap && registration === 'post') {
    for (let j = 0; j < rows; j++)
      requireAgreement(values[j * cols]!, values[j * cols + cols - 1]!, id);
    for (const j of [0, rows - 1]) {
      if (Math.abs(Math.abs(north - j * dy) - 90) > EPS) continue;
      const start = j * cols;
      for (let i = 1; i < cols; i++) requireAgreement(values[start]!, values[start + i]!, id);
      if (confidence.subarray(start, start + cols).includes(0)) confidence.fill(0, start, start + cols);
    }
  }
  const completeGlobe = wrap && registration === 'post' && north >= 90 - EPS &&
    north - (rows - 1) * dy <= -90 + EPS && !confidence.includes(0);
  return { ...layer, completeGlobe };
}

export function prepareRasters(grids: readonly RasterGrid[]): RasterLayer[] {
  rasterBudget(grids);
  const groups = new Map<string, RasterGrid[]>();
  for (const g of grids) {
    const key = g.mosaic ?? g.id;
    const group = groups.get(key);
    if (group) group.push(g);
    else groups.set(key, [g]);
  }
  return [...groups].map(([key, pieces]) => prepareLayer(key, pieces))
    .sort((a, b) => b.priority - a.priority || a.dx * a.dy - b.dx * b.dy || (a.id < b.id ? -1 : 1));
}

type LayerSample = { height: number; weight: number } | 'outside' | 'nodata';

/** Raw reads preserve coverage. Production layers also fade at their exposed edges. */
export function sampleLayer(g: RasterLayer | RasterGrid, lon: number, lat: number): LayerSample {
  const wrap = periodic(g);
  const x = snap(eastOf(lon, g.west) / g.dx), y = snap((g.north - lat) / g.dy);
  if (!Number.isFinite(x + y) || y < 0 || y > extentY(g) || x > extentX(g)) return 'outside';
  const shift = g.registration === 'area' ? 0.5 : 0;
  const u = wrap ? snap(x - shift) : Math.max(0, Math.min(g.cols - 1, snap(x - shift)));
  const v = Math.max(0, Math.min(g.rows - 1, snap(y - shift)));
  const column = Math.floor(u), row = Math.floor(v);
  const tx = u - column, ty = v - row;
  // For pixel-area products, clamp exterior half pixels; across a full 360°
  // grid the final and first pixel centres interpolate through the cut.
  const i = column < 0 ? g.cols - 1 : column;
  const j = tx === 0 ? i : (i + 1) % g.cols;
  const a = row * g.cols + i, b = row * g.cols + j;
  const c = ty === 0 ? a : a + g.cols, d = ty === 0 ? b : b + g.cols;
  const values = g.values;
  const ha = values[a]!, hb = values[b]!, hc = values[c]!, hd = values[d]!;
  // Zero-weight neighbours alias a contributing post above, so missing
  // neighbours cannot poison an exact control point.
  if (!Number.isFinite(ha) || !Number.isFinite(hb) || !Number.isFinite(hc) || !Number.isFinite(hd))
    return 'nodata';
  const top = ha + tx * (hb - ha), bottom = hc + tx * (hd - hc);
  const h = top + ty * (bottom - top);
  if ('noData' in g) {
    if (ha === g.noData || hb === g.noData || hc === g.noData || hd === g.noData) return 'nodata';
    return { height: h * g.scale + g.offset + g.datumOffset, weight: 1 };
  }
  const q = g.confidence;
  const q0 = q[a]! + tx * (q[b]! - q[a]!), q1 = q[c]! + tx * (q[d]! - q[c]!);
  let weight = smooth(q0 + ty * (q1 - q0));
  const width = g.featherCells ?? 1;
  if (!wrap) weight *= smooth(x / width) * smooth((extentX(g) - x) / width);
  // Only periodic grid-post layers have a unique sample at a pole.
  if (!wrap || shift || g.north < 90 - EPS) weight *= smooth(y / width);
  if (!wrap || shift || g.north - extentY(g) * g.dy > -90 + EPS) weight *= smooth((extentY(g) - y) / width);
  return { height: h, weight };
}

export function sampleGrid(g: RasterGrid, lon: number, lat: number): RasterSample {
  const sample = sampleLayer(g, lon, lat);
  return typeof sample === 'string' ? { valid: false, reason: sample }
    : { valid: true, height: sample.height, source: g.id };
}

/** M4.1 single-grid control fixture. Runtime snapshots use the composite path in source.ts. */
export class RasterTerrain extends ProceduralTerrain {
  declare readonly metadata: TerrainMetadata;
  readonly raster: RasterGrid;
  constructor(params: ProceduralTerrainParams, raster: RasterGrid) {
    super(params);
    validateGrid(raster);
    this.raster = raster;
    let minHeight = this.metadata.minHeight, maxHeight = this.metadata.maxHeight;
    for (const value of raster.values) {
      if (!Number.isFinite(value) || value === raster.noData) continue;
      const height = value * raster.scale + raster.offset + raster.datumOffset;
      minHeight = Math.min(minHeight, height); maxHeight = Math.max(maxHeight, height);
    }
    this.metadata = { ...this.metadata, id: `synthetic-raster/${raster.id}/${raster.version}`,
      minHeight, maxHeight,
      provenance: 'mixed', coverage: 'raster with procedural fallback' };
  }
  override sampleHeight(dir: Vec3, cellArc = 0): number {
    const { lat, lon } = geodeticAngles(dir);
    const sample=sampleGrid(this.raster,lon,lat);
    return sample.valid ? sample.height : super.sampleHeight(dir,cellArc);
  }
}

/** Deterministic synthetic global fixture, not observed topography. Seam and poles agree. */
export function syntheticGlobalGrid(): RasterGrid {
  const values: number[] = [];
  for (let y=0; y<5; y++) {
    const lat=(90-y*45)*Math.PI/180;
    for (let x=0; x<9; x++) {
      const lon=(-180+x*45)*Math.PI/180;
      values.push(Math.round(16000*Math.cos(lat)*Math.cos(lat)*Math.cos(2*lon)));
    }
  }
  return {id:'synthetic-global',version:'1',registration:'post',west:-180,north:90,dx:45,dy:45,cols:9,rows:5,values,noData:-99999,scale:1,offset:0,datumOffset:0};
}
