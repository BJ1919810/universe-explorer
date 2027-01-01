import { ClampToEdgeWrapping, DataTexture, LinearFilter, RepeatWrapping, RGBAFormat } from 'three/webgpu';
import {
  Fn, If, abs, asin, atan, clamp, cross, dot, exp, float, length, max, mix, normalize, pow,
  smoothstep, texture, vec2, vec3, vec4,
} from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import { mulberry32 } from '../core/hash.ts';
import { NIGHT_PALETTE } from './nightSky.ts';

type V = Node<'vec3'>;
type F = Node<'float'>;

export interface ImpastoCloudDeps {
  readonly spinAxis: V;
  readonly advect: (p: V) => V;
  readonly metric: V;
  readonly enabled: F;
  readonly moonDir: V;
  readonly moonIntensity: F;
  readonly densityScale: F;
  readonly cloudTint: Node<'color'>;
}

export function impastoAltitudeWeight(altitudeMeters: number): number {
  const t = Math.max(0, Math.min(1, (altitudeMeters - 4500) / 9000));
  return 1 - t * t * (3 - 2 * t);
}

const W = 2048, H = 512;
const W_MASK = W - 1;
const HW = 1024, HH = 256;
const HW_MASK = HW - 1;
const TILE = 256;
const TILE_MASK = TILE - 1;
const TAU = 2 * Math.PI;
const elevations = [0.54, 0.36] as const;
type Layer = 0 | 1;
type Archetype = 'sweeping' | 'plume' | 'meadow';

interface FormationSpec {
  readonly az: number;
  readonly halfW: number;
  readonly peak: number;
  readonly lean: number;
  readonly style: Archetype;
  readonly peakD: number;
}

// Asymmetric hero formations leaving wide open sky bays across 360°.
const FRONT_FORMATIONS: readonly FormationSpec[] = [
  { az: 18, halfW: 28, peak: 0.295, lean: 0.28, style: 'sweeping', peakD: 0.96 },
  { az: 82, halfW: 16, peak: 0.195, lean: -0.22, style: 'plume', peakD: 0.72 },
  { az: 138, halfW: 32, peak: 0.185, lean: 0.15, style: 'meadow', peakD: 0.92 },
  { az: 212, halfW: 26, peak: 0.315, lean: -0.24, style: 'sweeping', peakD: 0.98 },
  { az: 276, halfW: 14, peak: 0.165, lean: 0.30, style: 'plume', peakD: 0.68 },
  { az: 324, halfW: 24, peak: 0.215, lean: -0.18, style: 'meadow', peakD: 0.90 },
];

const BACK_SWELLS: readonly { az: number; halfW: number; peak: number; weight: number }[] = [
  { az: 48, halfW: 26, peak: 0.175, weight: 0.76 },
  { az: 176, halfW: 32, peak: 0.205, weight: 0.72 },
  { az: 294, halfW: 24, peak: 0.165, weight: 0.68 },
];

const saturate = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (edge0: number, edge1: number, x: number) => {
  const t = saturate((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

interface PeriodicGrid {
  readonly data: Float32Array;
  readonly periodX: number;
  readonly maskX: number;
  readonly rowsY: number;
}

function makePeriodicGrid(random: () => number, periodX: number, rowsY: number): PeriodicGrid {
  const data = new Float32Array(periodX * rowsY);
  for (let i = 0; i < data.length; i++) data[i] = random();
  return { data, periodX, maskX: periodX - 1, rowsY };
}

// Always maps horizontal pixel coordinate fx by an integer multiple of grid.periodX / W
// so horizontal wrap at x = 0 <-> W - 1 is structurally exact.
function samplePeriodic(g: PeriodicGrid, fx: number, yCoord: number, mult = 1): number {
  const x = fx * ((g.periodX * mult) / W);
  const px = g.periodX;
  const mx = g.maskX;
  const ix = Math.floor(x);
  const iy = Math.floor(yCoord);
  const tx = x - ix;
  const ty = yCoord - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const x0 = ix & mx;
  const x1 = (ix + 1) & mx;
  const rMax = g.rowsY - 1;
  const y0 = iy < 0 ? 0 : iy > rMax ? rMax : iy;
  const y1 = iy + 1 < 0 ? 0 : iy + 1 > rMax ? rMax : iy + 1;
  const row0 = y0 * px;
  const row1 = y1 * px;
  const d = g.data;
  const v00 = d[row0 + x0]!;
  const v10 = d[row0 + x1]!;
  const v01 = d[row1 + x0]!;
  const v11 = d[row1 + x1]!;
  return (v00 + (v10 - v00) * sx) * (1 - sy) + (v01 + (v11 - v01) * sx) * sy;
}

// Periodic 2D rounded inverted Worley distance field on TILE x TILE.
function buildWorley2D(random: () => number, period: number): Float32Array {
  const pts = new Float32Array(period * period * 2);
  for (let i = 0; i < period * period; i++) {
    pts[i * 2] = 0.14 + 0.72 * random();
    pts[i * 2 + 1] = 0.14 + 0.72 * random();
  }
  const out = new Float32Array(TILE * TILE);
  const inv = period / TILE;
  for (let y = 0; y < TILE; y++) {
    const fy = y * inv;
    const cy = Math.floor(fy);
    const rowOff = y * TILE;
    for (let x = 0; x < TILE; x++) {
      const fx = x * inv;
      const cx = Math.floor(fx);
      let minD2 = 4;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        const wy = ((ny % period) + period) % period;
        const wyOff = wy * period;
        const pyBase = ny - fy;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          const wx = ((nx % period) + period) % period;
          const ci = (wyOff + wx) * 2;
          const px = nx + pts[ci]! - fx;
          const py = pyBase + pts[ci + 1]!;
          const d2 = px * px + py * py;
          if (d2 < minD2) minD2 = d2;
        }
      }
      out[rowOff + x] = smooth(0.05, 0.92, 1 - Math.min(1, Math.sqrt(minD2)));
    }
  }
  return out;
}

// Periodic 2D value noise on TILE x TILE with separate X/Y periods (supports horizontal stretch).
function buildPeriodicValue2D(random: () => number, px: number, py: number): Float32Array {
  const grid = new Float32Array(px * py);
  for (let i = 0; i < grid.length; i++) grid[i] = random();
  const out = new Float32Array(TILE * TILE);
  const sxStep = px / TILE;
  const syStep = py / TILE;
  for (let y = 0; y < TILE; y++) {
    const fy = y * syStep;
    const iy = Math.floor(fy);
    const ty = fy - iy;
    const sy = ty * ty * (3 - 2 * ty);
    const y0 = iy % py;
    const y1 = (iy + 1) % py;
    const r0 = y0 * px;
    const r1 = y1 * px;
    const rowOff = y * TILE;
    for (let x = 0; x < TILE; x++) {
      const fx = x * sxStep;
      const ix = Math.floor(fx);
      const tx = fx - ix;
      const sx = tx * tx * (3 - 2 * tx);
      const x0 = ix % px;
      const x1 = (ix + 1) % px;
      const a = grid[r0 + x0]!;
      const b = grid[r0 + x1]!;
      const c = grid[r1 + x0]!;
      const d = grid[r1 + x1]!;
      out[rowOff + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    }
  }
  return out;
}

// Periodic 256 x 256 x 3 tile (divides W=2048 exactly 8 times).
// ch0 = mesoBillow (Worley 12 + 24), ch1 = fineBillow (Worley 32 + 64), ch2 = 2:1 stretched wispNoise.
function makeBillowTile(random: () => number): Float32Array {
  const w12 = buildWorley2D(random, 12);
  const w24 = buildWorley2D(random, 24);
  const w32 = buildWorley2D(random, 32);
  const w64 = buildWorley2D(random, 64);
  const pA = buildPeriodicValue2D(random, 8, 16);
  const pB = buildPeriodicValue2D(random, 16, 32);
  const pC = buildPeriodicValue2D(random, 32, 64);
  const tile = new Float32Array(TILE * TILE * 3);
  for (let i = 0; i < TILE * TILE; i++) {
    const k = i * 3;
    tile[k] = 0.62 * w12[i]! + 0.38 * w24[i]!;
    tile[k + 1] = 0.60 * w32[i]! + 0.40 * w64[i]!;
    tile[k + 2] = 0.50 * pA[i]! + 0.32 * pB[i]! + 0.18 * pC[i]!;
  }
  return tile;
}

function sampleTileBilinear(tile: Float32Array, fx: number, fy: number, ch: number): number {
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const x0 = ix & TILE_MASK;
  const x1 = (ix + 1) & TILE_MASK;
  const y0 = (iy & TILE_MASK) * TILE;
  const y1 = ((iy + 1) & TILE_MASK) * TILE;
  const a = tile[(y0 + x0) * 3 + ch]!;
  const b = tile[(y0 + x1) * 3 + ch]!;
  const c = tile[(y1 + x0) * 3 + ch]!;
  const d = tile[(y1 + x1) * 3 + ch]!;
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

function stampSoftBlob(
  field: Float32Array,
  cx: number,
  cyIso: number,
  rx: number,
  ryIso: number,
  skew: number,
  weight: number,
  isoScaleY: number,
): void {
  const padX = Math.ceil(rx + Math.abs(skew) * ryIso + 2);
  const y0 = Math.max(0, Math.floor((cyIso - ryIso) / isoScaleY));
  const y1 = Math.min(H - 1, Math.ceil((cyIso + ryIso) / isoScaleY));
  const invRx = 1 / rx;
  const invRy = 1 / ryIso;
  const iStart = Math.floor(cx - padX);
  const iEnd = Math.ceil(cx + padX);
  for (let y = y0; y <= y1; y++) {
    const dy = (y + 0.5) * isoScaleY - cyIso;
    const v = dy * invRy;
    const v2 = v * v;
    if (v2 >= 1) continue;
    const shiftX = cx + skew * dy;
    const rowOff = y * W;
    for (let i = iStart; i <= iEnd; i++) {
      const u = (i + 0.5 - shiftX) * invRx;
      const r2 = u * u + v2;
      if (r2 >= 1) continue;
      const om = 1 - r2;
      const falloff = om * om * weight;
      const idx = rowOff + (i & W_MASK);
      const cur = field[idx]!;
      field[idx] = cur + (1 - cur) * falloff;
    }
  }
}

function sampleFieldBilinear(field: Float32Array, fx: number, fy: number): number {
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const x0 = ix & W_MASK;
  const x1 = (ix + 1) & W_MASK;
  const y0 = iy < 0 ? 0 : iy >= H ? H - 1 : iy;
  const y1 = iy + 1 < 0 ? 0 : iy + 1 >= H ? H - 1 : iy + 1;
  const r0 = y0 * W;
  const r1 = y1 * W;
  const a = field[r0 + x0]!;
  const b = field[r0 + x1]!;
  const c = field[r1 + x0]!;
  const d = field[r1 + x1]!;
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

function stampTierFormation(
  macroField: Float32Array,
  spec: FormationSpec,
  tier: 0 | 1 | 2,
  random: () => number,
  isoScaleY: number,
): void {
  const cx = (spec.az / 360) * W;
  const wPx = (spec.halfW / 360) * W;
  const hIso = (spec.peak * W) / TAU;
  const leanSign = spec.lean >= 0 ? 1 : -1;
  const skew = spec.lean * 0.36;

  if (spec.style === 'sweeping') {
    if (tier === 0) {
      // Broad rounded stepped hero crown domes (no solitary shark fin).
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.06, hIso * 0.19, wPx * 0.68, hIso * 0.35, skew * 0.4, 0.94, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.14, hIso * 0.50, wPx * 0.34, hIso * 0.34, skew * 0.7, 0.96, isoScaleY);
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.14, hIso * 0.44, wPx * 0.28, hIso * 0.28, skew * 0.5, 0.92, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.24, hIso * 0.72, wPx * 0.22, hIso * 0.22, skew * 0.8, 0.88, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.40, hIso * 0.36, wPx * 0.28, hIso * 0.26, skew * 0.7, 0.84, isoScaleY);
    } else if (tier === 1) {
      // Broad overlapping mid cumulus shoulder + sweeping leeward wind-tail.
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.28, hIso * 0.31, wPx * 0.44, hIso * 0.29, skew * 0.5, 0.90, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.10, hIso * 0.36, wPx * 0.38, hIso * 0.28, skew * 0.6, 0.88, isoScaleY);
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.56, hIso * 0.18, wPx * 0.36, hIso * 0.20, skew * 0.6, 0.76, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.44, hIso * 0.22, wPx * 0.28, hIso * 0.20, skew * 0.7, 0.78, isoScaleY);
    } else {
      // Lower rolling foreground apron + small detached drifting puffs.
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.12, hIso * 0.16, wPx * 0.58, hIso * 0.20, skew * 0.3, 0.90, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.32, hIso * 0.14, wPx * 0.34, hIso * 0.17, skew * 0.4, 0.84, isoScaleY);
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.68, hIso * 0.10, wPx * 0.22, hIso * 0.13, skew * 0.4, 0.64, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * (0.76 + random() * 0.08), hIso * (0.28 + random() * 0.08), wPx * 0.13, hIso * 0.10, skew * 0.5, 0.62, isoScaleY);
    }
  } else if (spec.style === 'meadow') {
    if (tier === 0) {
      // Broad asymmetric multi-dome ridge.
      stampSoftBlob(macroField, cx, hIso * 0.20, wPx * 0.76, hIso * 0.32, skew * 0.3, 0.94, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.24, hIso * 0.48, wPx * 0.36, hIso * 0.32, skew * 0.5, 0.94, isoScaleY);
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.16, hIso * 0.44, wPx * 0.32, hIso * 0.28, skew * 0.4, 0.90, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.30, hIso * 0.68, wPx * 0.22, hIso * 0.22, skew * 0.6, 0.84, isoScaleY);
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.50, hIso * 0.26, wPx * 0.34, hIso * 0.24, skew * 0.4, 0.82, isoScaleY);
    } else if (tier === 1) {
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.24, hIso * 0.28, wPx * 0.48, hIso * 0.24, skew * 0.4, 0.88, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.34, hIso * 0.28, wPx * 0.38, hIso * 0.23, skew * 0.5, 0.86, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.60, hIso * 0.16, wPx * 0.28, hIso * 0.17, skew * 0.5, 0.72, isoScaleY);
    } else {
      stampSoftBlob(macroField, cx, hIso * 0.14, wPx * 0.64, hIso * 0.17, skew * 0.3, 0.86, isoScaleY);
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.46, hIso * 0.12, wPx * 0.32, hIso * 0.14, skew * 0.3, 0.74, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.52, hIso * 0.12, wPx * 0.26, hIso * 0.13, skew * 0.4, 0.68, isoScaleY);
    }
  } else {
    // 'plume': airy lighthouse-style drifting cloud (Tier 0 + Tier 1 only).
    if (tier === 0) {
      stampSoftBlob(macroField, cx, hIso * 0.26, wPx * 0.60, hIso * 0.30, skew * 0.5, 0.82, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.16, hIso * 0.54, wPx * 0.34, hIso * 0.28, skew * 0.7, 0.80, isoScaleY);
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.20, hIso * 0.40, wPx * 0.28, hIso * 0.24, skew * 0.6, 0.70, isoScaleY);
    } else if (tier === 1) {
      stampSoftBlob(macroField, cx - leanSign * wPx * 0.22, hIso * 0.22, wPx * 0.44, hIso * 0.20, skew * 0.5, 0.68, isoScaleY);
      stampSoftBlob(macroField, cx + leanSign * wPx * 0.28, hIso * 0.32, wPx * 0.30, hIso * 0.20, skew * 0.7, 0.66, isoScaleY);
    }
  }
}

const DIST_HALF = [2, 5, 10, 19, 32, 52] as const;
const MARCH_WEIGHT = [0.06, 0.10, 0.15, 0.21, 0.24, 0.24] as const;
const BLUR5_OFF = [-3, -1, 0, 1, 3] as const;
const BLUR5_W = [0.10, 0.24, 0.32, 0.24, 0.10] as const;

function marchAndBlurHalfRes(
  fullD: Float32Array,
  halfD: Float32Array,
  hUp: Float32Array,
  hL: Float32Array,
  hR: Float32Array,
  tmpU: Float32Array,
  tmpL: Float32Array,
  tmpR: Float32Array,
  scale: number,
  yPerIsoX: number,
): void {
  // 2x2 downsample fullD -> halfD.
  for (let y = 0; y < HH; y++) {
    const r0 = y * 2 * W;
    const r1 = r0 + W;
    const hRow = y * HW;
    for (let x = 0; x < HW; x++) {
      const fx = x * 2;
      halfD[hRow + x] = 0.25 * (fullD[r0 + fx]! + fullD[r0 + fx + 1]! + fullD[r1 + fx]! + fullD[r1 + fx + 1]!);
    }
  }

  const dUpY = DIST_HALF.map((d) => Math.max(1, Math.round(d * yPerIsoX)));
  const dDiagX = DIST_HALF.map((d) => Math.max(1, Math.round(d * 0.84)));
  const dDiagY = DIST_HALF.map((d) => Math.max(1, Math.round(d * 0.54 * yPerIsoX)));
  const scatter = (tau: number) => 0.54 * Math.exp(-tau * 2.15) + 0.46 * Math.exp(-tau * 0.44);

  for (let y = 0; y < HH; y++) {
    const rowOff = y * HW;
    for (let x = 0; x < HW; x++) {
      const idx = rowOff + x;
      if (halfD[idx]! <= 0.002) {
        hUp[idx] = 1;
        hL[idx] = 1;
        hR[idx] = 1;
        continue;
      }
      let tauU = 0, tauL = 0, tauR = 0;
      for (let s = 0; s < 6; s++) {
        const w = MARCH_WEIGHT[s]!;
        const yu = y + dUpY[s]!;
        if (yu < HH) tauU += halfD[yu * HW + x]! * w;
        const yd = y + dDiagY[s]!;
        if (yd < HH) {
          const dRow = yd * HW;
          const dx = dDiagX[s]!;
          tauL += halfD[dRow + ((x - dx) & HW_MASK)]! * w;
          tauR += halfD[dRow + ((x + dx) & HW_MASK)]! * w;
        }
      }
      hUp[idx] = scatter(tauU * scale);
      hL[idx] = scatter(tauL * scale);
      hR[idx] = scatter(tauR * scale);
    }
  }

  // 1 pass of density-weighted separable 5-tap Gaussian blur at half-res.
  const b0 = BLUR5_OFF[0]!, b1 = BLUR5_OFF[1]!, b2 = BLUR5_OFF[2]!, b3 = BLUR5_OFF[3]!, b4 = BLUR5_OFF[4]!;
  const w0k = BLUR5_W[0]!, w1k = BLUR5_W[1]!, w2k = BLUR5_W[2]!, w3k = BLUR5_W[3]!, w4k = BLUR5_W[4]!;
  for (let y = 0; y < HH; y++) {
    const rowOff = y * HW;
    for (let x = 0; x < HW; x++) {
      const idx = rowOff + x;
      if (halfD[idx]! <= 0.002) {
        tmpU[idx] = hUp[idx]!;
        tmpL[idx] = hL[idx]!;
        tmpR[idx] = hR[idx]!;
        continue;
      }
      const s0 = rowOff + ((x + b0) & HW_MASK), wt0 = w0k * (halfD[s0]! + 0.001);
      const s1 = rowOff + ((x + b1) & HW_MASK), wt1 = w1k * (halfD[s1]! + 0.001);
      const s2 = rowOff + ((x + b2) & HW_MASK), wt2 = w2k * (halfD[s2]! + 0.001);
      const s3 = rowOff + ((x + b3) & HW_MASK), wt3 = w3k * (halfD[s3]! + 0.001);
      const s4 = rowOff + ((x + b4) & HW_MASK), wt4 = w4k * (halfD[s4]! + 0.001);
      const inv = 1 / (wt0 + wt1 + wt2 + wt3 + wt4);
      tmpU[idx] = (hUp[s0]! * wt0 + hUp[s1]! * wt1 + hUp[s2]! * wt2 + hUp[s3]! * wt3 + hUp[s4]! * wt4) * inv;
      tmpL[idx] = (hL[s0]! * wt0 + hL[s1]! * wt1 + hL[s2]! * wt2 + hL[s3]! * wt3 + hL[s4]! * wt4) * inv;
      tmpR[idx] = (hR[s0]! * wt0 + hR[s1]! * wt1 + hR[s2]! * wt2 + hR[s3]! * wt3 + hR[s4]! * wt4) * inv;
    }
  }
  const clampRow = (yy: number) => (yy < 0 ? 0 : yy >= HH ? HH - 1 : yy) * HW;
  const yOff = BLUR5_OFF.map((o) => Math.round(o * yPerIsoX));
  for (let y = 0; y < HH; y++) {
    const rowOff = y * HW;
    const r0 = clampRow(y + yOff[0]!), r1 = clampRow(y + yOff[1]!), r2 = clampRow(y + yOff[2]!);
    const r3 = clampRow(y + yOff[3]!), r4 = clampRow(y + yOff[4]!);
    for (let x = 0; x < HW; x++) {
      const idx = rowOff + x;
      if (halfD[idx]! <= 0.002) {
        hUp[idx] = tmpU[idx]!;
        hL[idx] = tmpL[idx]!;
        hR[idx] = tmpR[idx]!;
        continue;
      }
      const s0 = r0 + x, wt0 = w0k * (halfD[s0]! + 0.001);
      const s1 = r1 + x, wt1 = w1k * (halfD[s1]! + 0.001);
      const s2 = r2 + x, wt2 = w2k * (halfD[s2]! + 0.001);
      const s3 = r3 + x, wt3 = w3k * (halfD[s3]! + 0.001);
      const s4 = r4 + x, wt4 = w4k * (halfD[s4]! + 0.001);
      const inv = 1 / (wt0 + wt1 + wt2 + wt3 + wt4);
      hUp[idx] = (tmpU[s0]! * wt0 + tmpU[s1]! * wt1 + tmpU[s2]! * wt2 + tmpU[s3]! * wt3 + tmpU[s4]! * wt4) * inv;
      hL[idx] = (tmpL[s0]! * wt0 + tmpL[s1]! * wt1 + tmpL[s2]! * wt2 + tmpL[s3]! * wt3 + tmpL[s4]! * wt4) * inv;
      hR[idx] = (tmpR[s0]! * wt0 + tmpR[s1]! * wt1 + tmpR[s2]! * wt2 + tmpR[s3]! * wt3 + tmpR[s4]! * wt4) * inv;
    }
  }
}

function sampleHalfBilinear(field: Float32Array, fx: number, fy: number): number {
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const x0 = ix & HW_MASK;
  const x1 = (ix + 1) & HW_MASK;
  const y0 = iy < 0 ? 0 : iy >= HH ? HH - 1 : iy;
  const y1 = iy + 1 < 0 ? 0 : iy + 1 >= HH ? HH - 1 : iy + 1;
  const r0 = y0 * HW;
  const r1 = y1 * HW;
  const a = field[r0 + x0]!;
  const b = field[r0 + x1]!;
  const c = field[r1 + x0]!;
  const d = field[r1 + x1]!;
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

// R = soft-to-crisp layered volumetric density D, G = multi-scattered T_up,
// B = multi-scattered T_left, A = multi-scattered T_right.
export function bakeImpastoAtlas(layer: Layer): Uint8Array {
  const random = mulberry32(0x731ca9 + layer);
  const elevMax = elevations[layer];
  const angPerPxX = TAU / W;
  const angPerPxY = elevMax / H;
  const isoScaleY = angPerPxY / angPerPxX;
  const yPerIsoX = angPerPxX / angPerPxY;

  const n16 = makePeriodicGrid(random, 16, 16);
  const n32 = makePeriodicGrid(random, 32, 24);
  const n64 = makePeriodicGrid(random, 64, 36);
  const nWarpX = makePeriodicGrid(random, 32, 24);
  const nWarpY = makePeriodicGrid(random, 32, 24);
  const billowTile = makeBillowTile(random);

  const halfD = new Float32Array(HW * HH);
  const hUp = new Float32Array(HW * HH);
  const hL = new Float32Array(HW * HH);
  const hR = new Float32Array(HW * HH);
  const tmpU = new Float32Array(HW * HH);
  const tmpL = new Float32Array(HW * HH);
  const tmpR = new Float32Array(HW * HH);

  const accD = new Float32Array(W * H);
  const accUp = new Float32Array(W * H).fill(1);
  const accL = new Float32Array(W * H).fill(1);
  const accR = new Float32Array(W * H).fill(1);

  if (layer === 1) {
    const macroField = new Float32Array(W * H);
    const tierD = new Float32Array(W * H);

    // Precompute plume horizontal softness envelope.
    const plumeEnv = new Float32Array(W).fill(1);
    for (const spec of FRONT_FORMATIONS) {
      if (spec.style !== 'plume') continue;
      const cx = (spec.az / 360) * W;
      const halfSpan = (spec.halfW / 360) * W * 1.25;
      const i0 = Math.floor(cx - halfSpan);
      const i1 = Math.ceil(cx + halfSpan);
      for (let i = i0; i <= i1; i++) {
        const u = Math.abs(i - cx) / halfSpan;
        const env = 1 - (1 - spec.peakD) * (1 - smooth(0.4, 1.0, u));
        const x = i & W_MASK;
        if (env < plumeEnv[x]!) plumeEnv[x] = env;
      }
    }

    const tierConfigs: readonly { t: 0 | 1 | 2; offX: number; offY: number; tone: number; crispWeight: number }[] = [
      { t: 0, offX: 0, offY: 0, tone: 1.0, crispWeight: 0.85 },
      { t: 1, offX: 97, offY: 53, tone: 0.95, crispWeight: 0.80 },
      { t: 2, offX: 173, offY: 131, tone: 0.88, crispWeight: 0.35 },
    ];

    for (const cfg of tierConfigs) {
      macroField.fill(0);
      tierD.fill(0);
      for (const spec of FRONT_FORMATIONS) {
        stampTierFormation(macroField, spec, cfg.t, random, isoScaleY);
      }

      for (let y = 0; y < H; y++) {
        const topFade = 1 - smooth(H - 22, H - 6, y);
        if (topFade <= 0) continue;
        const yIso = y * isoScaleY;
        const u32y = yIso / 64 + 2.3 + cfg.t * 3.1;
        const u64y = yIso / 32 + 4.7 + cfg.t * 5.3;
        const upperMask = smooth(0.14, 0.36, y / H) * cfg.crispWeight;
        const rowOff = y * W;
        for (let x = 0; x < W; x++) {
          const idx = rowOff + x;
          // Cheap pre-warp check: skip rows/columns far outside macro field.
          const coarse = macroField[idx]!;
          if (coarse <= 0.001
            && macroField[rowOff + ((x - 16) & W_MASK)]! <= 0.001
            && macroField[rowOff + ((x + 16) & W_MASK)]! <= 0.001) {
            continue;
          }
          const wx = (samplePeriodic(nWarpX, x, u32y) - 0.5) * 32
            + (samplePeriodic(n64, x, u64y) - 0.5) * 10;
          const wyIso = (samplePeriodic(nWarpY, x, u32y + 7.1) - 0.5) * 18
            + (samplePeriodic(n64, x, u64y + 13.7) - 0.5) * 6;
          const fx = x + wx;
          const fy = y + wyIso * yPerIsoX;
          const base = sampleFieldBilinear(macroField, fx, fy);
          if (base <= 0.008) continue;

          const tx = fx + cfg.offX;
          const ty = yIso + cfg.offY;
          // Multipliers must be multiples of 1/8 (TILE/W = 256/2048) for exact 360° wrap.
          const meso = sampleTileBilinear(billowTile, tx * 1.125, ty * 1.125, 0);
          const fine = sampleTileBilinear(billowTile, tx * 1.375 + 41, ty * 1.375 + 19, 1);
          const wisp = sampleTileBilinear(billowTile, tx * 0.875 + 83, ty * 1.0 + 61, 2);
          const fluff = meso * 0.56 + fine * 0.30 + wisp * 0.14;

          const edgeZone = 1 - smooth(0.42, 0.90, base);
          const sculpted = base + (fluff - 0.52) * edgeZone * 0.72;
          const crisp = smooth(0.18, 0.31, sculpted);
          const soft = smooth(0.06, 0.50, sculpted) * 0.72
            + saturate((sculpted - 0.01) / 0.34) * (0.32 + 0.68 * wisp) * 0.30;
          const blended = lerp(soft, crisp * 0.92 + saturate((sculpted - 0.04) / 0.22) * wisp * 0.16, upperMask);
          const dVal = saturate(blended) * topFade * plumeEnv[x]!;
          if (dVal > 0.001) tierD[idx] = dVal;
        }
      }

      marchAndBlurHalfRes(tierD, halfD, hUp, hL, hR, tmpU, tmpL, tmpR, 1.68, yPerIsoX);

      // Premultiplied soft composite of this tier OVER accumulated cloud atlas.
      const tone = cfg.tone;
      for (let y = 0; y < H; y++) {
        const hy = y * 0.5;
        const rowOff = y * W;
        for (let x = 0; x < W; x++) {
          const idx = rowOff + x;
          const a = tierD[idx]!;
          if (a <= 0.001) continue;
          const hx = x * 0.5;
          const tU = sampleHalfBilinear(hUp, hx, hy) * tone;
          const tL = sampleHalfBilinear(hL, hx, hy) * tone;
          const tR = sampleHalfBilinear(hR, hx, hy) * tone;
          const bgD = accD[idx]!;
          const outD = a + bgD * (1 - a);
          const inv = 1 / Math.max(outD, 1e-4);
          const bgW = bgD * (1 - a);
          accUp[idx] = (tU * a + accUp[idx]! * bgW) * inv;
          accL[idx] = (tL * a + accL[idx]! * bgW) * inv;
          accR[idx] = (tR * a + accR[idx]! * bgW) * inv;
          accD[idx] = outD;
        }
      }
    }
  } else {
    // Layer 0: billowy distant horizon ridge + organic horizontally drifted upper wisps.
    const swellField = new Float32Array(W * H);
    for (const sw of BACK_SWELLS) {
      const cx = (sw.az / 360) * W;
      const wPx = (sw.halfW / 360) * W;
      const hIso = (sw.peak * W) / TAU;
      stampSoftBlob(swellField, cx, hIso * 0.28, wPx * 0.86, hIso * 0.46, 0.12, sw.weight, isoScaleY);
      stampSoftBlob(swellField, cx + wPx * 0.26, hIso * 0.50, wPx * 0.46, hIso * 0.36, 0.18, sw.weight * 0.82, isoScaleY);
      stampSoftBlob(swellField, cx - wPx * 0.28, hIso * 0.34, wPx * 0.42, hIso * 0.30, 0.08, sw.weight * 0.72, isoScaleY);
    }

    const deckCrest = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const az = (x / W) * TAU;
      const wave = 0.068
        + 0.026 * Math.sin(az * 2 + 0.6)
        + 0.015 * Math.cos(az * 3 - 1.1)
        + 0.008 * Math.sin(az * 5 + 2.3);
      deckCrest[x] = wave + (samplePeriodic(n16, x, 3.1) - 0.5) * 0.026;
    }

    for (let y = 0; y < H; y++) {
      const topFade = 1 - smooth(H - 20, H - 12, y);
      if (topFade <= 0) continue;
      const elev = ((y + 0.5) / H) * elevMax;
      const wispEnv = smooth(0.16, 0.25, elev) * (1 - smooth(0.39, 0.50, elev));
      const hasLow = elev < 0.28;
      if (!hasLow && wispEnv <= 0.002) continue;

      const yIso = y * isoScaleY;
      const u16y = yIso / 128 + 0.5;
      const u32y = yIso / 64 + 1.9;
      const u64y = yIso / 32 + 3.4;
      const rowOff = y * W;
      for (let x = 0; x < W; x++) {
        const wx = (samplePeriodic(nWarpX, x, u32y) - 0.5) * 34
          + (samplePeriodic(n64, x, u64y) - 0.5) * 10;
        const wyIso = (samplePeriodic(nWarpY, x, u32y + 11.4) - 0.5) * 16
          + (samplePeriodic(n64, x, u64y + 17.8) - 0.5) * 5;
        const fx = x + wx;
        const fy = y + wyIso * yPerIsoX;

        let deckD = 0;
        if (hasLow) {
          const crest = deckCrest[Math.floor(fx) & W_MASK]!;
          const deckBase = saturate((crest + 0.032 - elev) / 0.072);
          const swell = sampleFieldBilinear(swellField, fx, fy) * 0.80;
          const lowBase = deckBase + (1 - deckBase) * swell;
          if (lowBase > 0.006) {
            const meso = sampleTileBilinear(billowTile, fx * 1.125, yIso * 1.125, 0);
            const fine = sampleTileBilinear(billowTile, fx * 1.25 + 29, yIso * 1.25 + 17, 1);
            const fluff = meso * 0.65 + fine * 0.35;
            const edgeZone = 1 - smooth(0.42, 0.90, lowBase);
            const sculpted = lowBase + (fluff - 0.50) * edgeZone * 0.66;
            const upperRim = smooth(0.035, 0.11, elev);
            const crisp = smooth(0.18, 0.36, sculpted);
            const soft = smooth(0.10, 0.48, sculpted);
            const groundFill = smooth(0.035, 0.0, elev) * 0.78;
            deckD = saturate(Math.max(groundFill, lerp(soft, crisp, upperRim * 0.68))) * 0.88;
          }
        }

        // Organic horizontally drifted wispy patches (zero straight diagonal streaks, zero wrap seam).
        let wispD = 0;
        if (wispEnv > 0.002) {
          const macro = samplePeriodic(n16, fx, u16y * 1.45 + 2.2) * 0.64
            + samplePeriodic(n32, fx, u32y * 1.15 + 5.7) * 0.36;
          const patchMask = smooth(0.42, 0.74, macro);
          if (patchMask > 0.002) {
            const wispTex = sampleTileBilinear(billowTile, fx * 0.5 + 13, yIso * 1.0 + 37, 2);
            const meso = sampleTileBilinear(billowTile, fx * 0.75 + 71, yIso * 1.5 + 9, 0);
            const shape = smooth(0.38, 0.80, wispTex * 0.65 + meso * 0.35);
            wispD = Math.min(0.34, shape * patchMask * wispEnv * 0.42);
          }
        }

        const combined = (deckD + (1 - deckD) * wispD) * topFade;
        if (combined > 0.001) accD[rowOff + x] = combined;
      }
    }

    marchAndBlurHalfRes(accD, halfD, hUp, hL, hR, tmpU, tmpL, tmpR, 1.45, yPerIsoX);
    for (let y = 0; y < H; y++) {
      const hy = y * 0.5;
      const rowOff = y * W;
      for (let x = 0; x < W; x++) {
        const idx = rowOff + x;
        if (accD[idx]! <= 0.001) continue;
        const hx = x * 0.5;
        accUp[idx] = sampleHalfBilinear(hUp, hx, hy);
        accL[idx] = sampleHalfBilinear(hL, hx, hy);
        accR[idx] = sampleHalfBilinear(hR, hx, hy);
      }
    }
  }

  const bytes = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    bytes[p] = Math.round(saturate(accD[i]!) * 255);
    bytes[p + 1] = Math.round(saturate(accUp[i]!) * 255);
    bytes[p + 2] = Math.round(saturate(accL[i]!) * 255);
    bytes[p + 3] = Math.round(saturate(accR[i]!) * 255);
  }
  return bytes;
}

const cachedBytes: Uint8Array[] = [];
export function createImpastoTexture(layer: Layer) {
  const bytes = cachedBytes[layer] ??= bakeImpastoAtlas(layer);
  const map = new DataTexture(bytes, W, H, RGBAFormat);
  map.minFilter = map.magFilter = LinearFilter;
  map.wrapS = RepeatWrapping;
  map.wrapT = ClampToEdgeWrapping;
  map.generateMipmaps = map.flipY = false;
  map.needsUpdate = true;
  return map;
}

export function createHorizonImpastoClouds(deps: ImpastoCloudDeps) {
  const { spinAxis, advect, metric, enabled, moonDir, moonIntensity, densityScale, cloudTint } = deps;
  const back = createImpastoTexture(0), front = createImpastoTexture(1);

  const sample = Fn(([o, d, sun, r, stellarTint, skip, skyHaze]: readonly [V, V, V, F, V, F, V]) => {
    const res = vec4(0, 0, 0, 1).toVar();
    const pCam = o.mul(metric);
    const up = normalize(pCam);
    const altitude = length(pCam).sub(r);
    const altFade = float(1).sub(smoothstep(4500, 13500, altitude));
    const elev = asin(clamp(dot(d, up), -1, 1));
    const active = enabled.greaterThan(0).and(skip.lessThan(.5)).and(altFade.greaterThan(0))
      .and(elev.greaterThan(.001)).and(elev.lessThan(.56));

    If(active, () => {
      const fallback = abs(up.x).lessThan(.9).select(vec3(1, 0, 0), vec3(0, 0, 1));
      const axis = abs(dot(spinAxis, up)).greaterThan(.999999).select(fallback, spinAxis);
      const east = normalize(cross(axis, up));
      const north = cross(up, east);
      // Recover the rigid wind angle from a vector perpendicular to the spin
      // axis. Projecting an advected view directly would shear at low latitudes.
      const belt = normalize(cross(spinAxis, abs(spinAxis.x).lessThan(.9)
        .select(vec3(1, 0, 0), vec3(0, 0, 1))));
      const rotated = advect(belt);
      const c = dot(rotated, belt), s = dot(rotated, cross(spinAxis, belt));
      const x = dot(d, north), y = dot(d, east);
      const u = atan(y.mul(c).add(x.mul(s)), x.mul(c).sub(y.mul(s))).div(TAU);
      const sunElev = dot(up, sun);
      const nightLift = float(1).sub(smoothstep(-.14, .04, sunElev));
      const dusk = smoothstep(-.14, .03, sunElev).mul(float(1).sub(smoothstep(.06, .28, sunElev)));
      const moonPresence = smoothstep(.05, .75, moonIntensity);
      const moonScale = mix(float(.16), float(1.0), moonPresence);
      const moonBay = smoothstep(Math.cos(10 * Math.PI / 180), Math.cos(4 * Math.PI / 180), dot(d, moonDir))
        .mul(nightLift).mul(smoothstep(.3, .78, moonIntensity)).mul(.85);
      const keyDir = normalize(mix(sun, moonDir, nightLift).add(up.mul(1e-6)));
      const right = normalize(cross(d, up));
      const lx = dot(right, keyDir);
      const ly = clamp(dot(cross(right, d), keyDir), -1, 1);
      const forwardScatter = pow(clamp(dot(d, keyDir), 0, 1), float(3.0));
      const moonProx = pow(clamp(dot(d, moonDir), 0, 1), float(6.0)).mul(nightLift).mul(moonIntensity);

      const palette = (day: V, twilight: V, night: V) =>
        mix(mix(day, twilight, dusk), night.mul(moonScale), nightLift);
      const shadow = palette(vec3(.38, .60, .94), vec3(.28, .28, .52), vec3(...NIGHT_PALETTE.cloudShadow));
      const mid = palette(vec3(.82, .92, 1.04), vec3(.70, .54, .64), vec3(...NIGHT_PALETTE.cloudMid));
      const lit = palette(vec3(1.26, 1.26, 1.20), vec3(1.02, .78, .64), vec3(...NIGHT_PALETTE.cloudLit));
      const silver = palette(vec3(1.56, 1.54, 1.42), vec3(1.24, .98, .78), vec3(...NIGHT_PALETTE.cloudRim));
      const cloudLightTint = mix(stellarTint, vec3(1), nightLift.mul(0.85));

      function shade(map: DataTexture, layer: Layer) {
        const v = elev.div(elevations[layer]);
        const inBounds = float(1).sub(smoothstep(.94, 1.0, v));
        // Explicit LOD avoids derivatives across the atan branch cut and
        // inside non-uniform control flow on both WGSL and GLSL backends.
        const texel = texture(map, vec2(u, clamp(v, 0, 1)), 0).toVar();
        const rawD = texel.r.mul(inBounds);
        const tSide = mix(texel.b, texel.a, lx.mul(.5).add(.5));
        const litBase = mix(tSide, texel.g, mix(float(.48), float(.66), clamp(ly, 0, 1)));
        const litCurve = mix(
          smoothstep(.24, .84, litBase.add(v.mul(.08))),
          smoothstep(.20, .88, litBase.add(v.mul(.06))),
          nightLift,
        );
        const body = mix(mix(shadow, mid, smoothstep(0, .52, litCurve)), lit, smoothstep(.38, 1, litCurve));
        // Outer-edge forward-scattering rim only — never dark interior creases.
        const edgeThin = smoothstep(.06, .42, rawD).mul(float(1).sub(smoothstep(.42, .88, rawD)));
        const silverBase = edgeThin.mul(smoothstep(.52, .88, litBase))
          .mul(float(.40).add(forwardScatter.mul(.60)));
        const silverAmt = layer === 0 ? clamp(silverBase.mul(1.25), 0, 1) : silverBase;
        const cloudCol = mix(body, silver, silverAmt)
          .add(vec3(...NIGHT_PALETTE.cloudMoonProx).mul(moonProx).mul(litBase));
        // Tighter horizon haze decay: bases still melt cleanly, upper hero crowns stay crisp.
        const horizonHaze = exp(elev.mul(mix(float(-18.0), float(-10.5), nightLift)));
        const hazeAmt = clamp(
          horizonHaze.mul(layer === 0 ? .86 : .68).add(layer === 0 ? .10 : 0),
          0,
          .90,
        );
        const rgb = mix(cloudCol.mul(cloudTint).mul(cloudLightTint), skyHaze, hazeAmt);
        const dayAlpha = rawD.mul(layer === 0 ? .88 : .96);
        const nightAlpha = rawD.pow(1.05).mul(layer === 0 ? .58 : .83)
          .mul(mix(float(.55), float(1.0), moonPresence));
        const alpha = mix(dayAlpha, nightAlpha, nightLift);
        return { rgb, alpha };
      }

      const far = shade(back, 0), near = shade(front, 1);
      const farVis = far.alpha.mul(float(1).sub(near.alpha));
      const globalFade = smoothstep(.001, mix(float(.032), float(.052), nightLift), elev).mul(altFade).mul(float(1).sub(moonBay))
        .mul(clamp(densityScale, 0, 1));
      const rgb = near.rgb.mul(near.alpha).add(far.rgb.mul(farVis));
      const alpha = near.alpha.add(farVis).mul(globalFade);
      res.assign(vec4(rgb.mul(globalFade), float(1).sub(alpha)));
    });
    return res;
  });
  return { sample, dispose: () => { back.dispose(); front.dispose(); } };
}
