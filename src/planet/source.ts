/** The immutable terrain snapshot shared by the main thread and tile workers. */
import type { Vec3 } from '../core/vec3.ts';
import { ClimateField, type ClimateSample } from './climate.ts';
import {
  prepareRasters, rasterBudget, sampleLayer, type RasterGrid, type RasterLayer,
} from './raster.ts';
import { equatorialRadius, geodeticAngles, validateShape, type BodyShape } from './shape.ts';
import {
  buildTileFromSource, ProceduralTerrain, TERRAIN_GENERATOR_VERSION,
  type ProceduralTerrainParams, type TerrainMetadata, type TerrainSource, type TileRequest,
} from './terrain.ts';
export { MAX_RASTER_BYTES } from './raster.ts';

interface TerrainBase {
  readonly bodyId: string;
  readonly params: ProceduralTerrainParams;
  readonly shape: BodyShape;
  /** Optional appearance climate, independent of M3's terrain-shaping climate. */
  readonly climate?: { readonly kind: 'synthetic'; readonly seed: number };
}
export type TerrainDescriptor = TerrainBase & (
  | { readonly kind: 'procedural' }
  | { readonly kind: 'rasterComposite'; readonly grids: readonly RasterGrid[] }
);

export interface ClimateSource {
  readonly provenance: 'synthetic';
  sample(dir: Vec3, elevation: number): ClimateSample;
}

export interface HeightContribution {
  readonly source: string;
  readonly version: string;
  readonly provenance: 'observed' | 'synthetic' | 'procedural' | 'derived';
  readonly resolutionDeg: readonly [number, number] | null;
  readonly weight: number;
}

export interface HeightQuery extends Omit<HeightContribution, 'weight'> {
  /** True for a procedural request or if at least one raster contributed. */
  readonly valid: boolean;
  readonly height: number;
  readonly datum: string;
  readonly rasterWeight: number;
  readonly contributors: readonly HeightContribution[];
  /** Reason for skipping or tapering a higher rank layer, if any. */
  readonly reason?: 'outside' | 'nodata' | 'feather' | 'resolution';
}

export interface RuntimeTerrainSource extends TerrainSource {
  readonly identity: string;
  readonly climateSource: ClimateSource;
  readonly climate: ClimateField;
  readonly shape: BodyShape;
  queryHeight(dir: Vec3, cellArc?: number): HeightQuery;
}

export function rasterBytes(d: TerrainDescriptor): number {
  return d.kind === 'rasterComposite' ? rasterBudget(d.grids) : 0;
}

const F64_VIEW = new DataView(new ArrayBuffer(8));

// Hash the numeric payload without building a copy of the whole raster as JSON.
// This is an in-memory cache fingerprint, not a cryptographic dataset checksum.
function fingerprint(samples: readonly number[]): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i];
    if (typeof raw !== 'number') throw new Error('invalid raster value');
    F64_VIEW.setFloat64(0, raw === 0 ? 0 : raw);
    const hi = F64_VIEW.getUint32(0), lo = F64_VIEW.getUint32(4);
    a = Math.imul(Math.imul(a ^ hi, 0x01000193) ^ lo, 0x01000193);
    b = Math.imul(Math.imul(b ^ lo, 0x5bd1e995) ^ hi, 0x5bd1e995);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** Stable key independent of object insertion order and asynchronous load order. */
export function terrainIdentity(d: TerrainDescriptor): string {
  if (typeof d.bodyId !== 'string' || !d.bodyId.trim() ||
      (d.kind !== 'procedural' && d.kind !== 'rasterComposite'))
    throw new Error('invalid terrain descriptor');
  validateShape(d.shape);
  if (equatorialRadius(d.shape) !== d.params.bodyRadius)
    throw new Error('terrain bodyRadius must equal the reference equatorial radius');
  if (d.climate && (d.climate.kind !== 'synthetic' || !Number.isFinite(d.climate.seed)))
    throw new Error('invalid climate descriptor');
  rasterBytes(d);
  const grids = d.kind === 'procedural' ? [] : [...d.grids]
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    .map(g => [
      g.id, g.version, g.mosaic, g.priority, g.provenance, g.datum, g.datumOffset,
      g.west, g.north, g.dx, g.dy, g.cols, g.rows, g.registration,
      g.featherCells ?? 1, g.noData, g.scale, g.offset, fingerprint(g.values),
    ]);
  const shape = d.shape.kind === 'sphere' ? [d.shape.radius] : [d.shape.a, d.shape.b];
  // Mesh revision 2 includes measured procedural edge gaps. Heights and seed stay at v4.
  return JSON.stringify(['terrain/2', TERRAIN_GENERATOR_VERSION, d.kind, d.bodyId, shape,
    Object.entries(d.params).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
    d.climate?.seed, grids]);
}

export function createTerrainSource(d: TerrainDescriptor): RuntimeTerrainSource {
  const identity = terrainIdentity(d);
  // Avoid retaining mutable arrays from the loader or transport descriptor.
  const params = structuredClone(d.params);
  const shape = { ...d.shape };
  const base = new ProceduralTerrain(params, shape);
  const rasters = d.kind === 'rasterComposite' ? prepareRasters(d.grids) : [];
  // Past the smallest radius of curvature, inward normals can cross and
  // the mesh no longer has a unique inverse geodetic address.
  const reach = shape.kind === 'sphere' ? shape.radius : shape.b * (shape.b / shape.a);
  if (rasters.some(r => r.minHeight <= -reach))
    throw new Error('raster height outside the reference shape normal domain');
  // Coarse meshes can hit an isolated fine post and turn it into a distant
  // spike. Only taper when a complete, lower-resolution layer can replace it.
  // Both workers and the main thread use the same level-wide angular spacing.
  const layers = rasters.map((layer, index) => {
    const coarser = rasters.some((other, i) => i > index && other.completeGlobe &&
      other.dx * other.dy > layer.dx * layer.dy);
    const spacing = coarser ? Math.max(layer.dx, layer.dy) * Math.PI / 180 * params.bodyRadius : Infinity;
    return { ...layer, spacing };
  });
  const climate = d.climate
    ? new ClimateField({ ...base.climate.params, seed: d.climate.seed })
    : base.climate;
  const climateSource: ClimateSource = {
    provenance: 'synthetic',
    sample: (dir, height) => climate.sample(dir, height),
  };
  const metadata: TerrainMetadata = layers.length === 0 ? base.metadata : {
    ...base.metadata, id: `composite/${d.bodyId}`, coverage: 'raster with procedural fallback',
    provenance: 'mixed',
    minHeight: Math.min(base.metadata.minHeight, ...layers.map(l => l.minHeight)),
    maxHeight: Math.max(base.metadata.maxHeight, ...layers.map(l => l.maxHeight)),
  };

  // Front-to-back residual weights. Stop immediately for a complete high-priority
  // sample. Only explicit diagnostics allocate the list of source contributions.
  function resolve(dir: Vec3, cellArc: number, trace?: Trace): number {
    let height = 0, remaining = 1;
    if (layers.length) {
      const { lon, lat } = geodeticAngles(dir);
      for (const layer of layers) {
        const sample = sampleLayer(layer, lon, lat);
        if (typeof sample === 'string') {
          if (trace && (!trace.reason || trace.reason === 'outside')) trace.reason = sample;
          continue;
        }
        let opacity = sample.weight;
        if (cellArc > 2 * layer.spacing) {
          const t = Math.min(1, (cellArc / layer.spacing - 2) * 0.5);
          opacity *= 1 - t * t * (3 - 2 * t);
          if (trace) trace.reason = 'resolution';
        }
        const weight = remaining * opacity;
        height += weight * sample.height;
        remaining -= weight;
        if (trace) {
          if (weight > 0) trace.parts.push(contribution(layer, weight));
          if (sample.weight < 1) trace.reason = 'feather';
          trace.rasterWeight += weight;
        }
        if (remaining === 0) return height;
      }
    }
    if (trace) trace.parts.push({
      source: base.metadata.id, version: String(base.metadata.generatorVersion),
      provenance: 'procedural', resolutionDeg: null, weight: remaining,
    });
    return height + remaining * base.sampleHeight(dir, cellArc);
  }

  const snapshot: RuntimeTerrainSource = {
    identity, shape, climateSource, climate, metadata, seaLevel: base.seaLevel,
    sampleClimate: climateSource.sample,
    sampleHeight: (dir, arc = 0) => resolve(dir, arc),
    queryHeight(dir, arc = 0) {
      const trace: Trace = { parts: [], rasterWeight: 0 };
      const height = resolve(dir, arc, trace);
      const { source, version, resolutionDeg, provenance } = trace.parts[0]!;
      return {
        height, datum: metadata.verticalDatum, valid: !layers.length || trace.rasterWeight > 0,
        source, version, resolutionDeg, provenance, rasterWeight: trace.rasterWeight,
        contributors: trace.parts, reason: trace.reason,
      };
    },
    buildTile(req: TileRequest) {
      if (req.bodyRadius !== params.bodyRadius || req.seed !== params.seed)
        throw new Error('tile request does not match terrain snapshot');
      if (req.generatorVersion !== TERRAIN_GENERATOR_VERSION)
        throw new Error('generator version mismatch');
      return buildTileFromSource(snapshot, req);
    },
  };
  return snapshot;
}

interface Trace {
  parts: HeightContribution[];
  rasterWeight: number;
  reason?: HeightQuery['reason'];
}

function contribution(l: RasterLayer, weight: number): HeightContribution {
  return {
    source: l.id, version: l.version, provenance: l.provenance,
    resolutionDeg: [l.dx, l.dy], weight,
  };
}
