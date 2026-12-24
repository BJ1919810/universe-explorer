import { Data3DTexture, LinearFilter, RedFormat, RepeatWrapping } from 'three/webgpu';
import { clamp, float, length, mix, smoothstep, texture3D, vec3 } from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import { mulberry32 } from '../core/hash.ts';
import type { Vec3 } from '../core/vec3.ts';

// The same 32 KiB field drives both individual tree probabilities and the
// subpixel canopy contribution. Sample in 3D so no cube face needs a border.
const size=32;
const random=mulberry32(0x57aedd7);
const values=Uint8Array.from({length:size**3},()=>random()*256);
const bands=[[1360,0.37],[322,0.37],[86,0.26]] as const;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smooth01 = (lo: number, hi: number, x: number): number => {
  const t = clamp01((x - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};

function lattice(x:number,y:number,z:number) {
  return values[(x&31)+((y&31)<<5)+((z&31)<<10)]!/255;
}
function sample(x:number,y:number,z:number) {
  const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z);
  const a=x-i,b=y-j,c=z-k;
  const row=(u:number,v:number)=>lattice(i,u,v)*(1-a)+lattice(i+1,u,v)*a;
  const layer=(v:number)=>row(j,v)*(1-b)+row(j+1,v)*b;
  return layer(k)*(1-c)+layer(k+1)*c;
}

export function woodland(dir:Vec3,radius:number) {
  let field=0;
  for(const [spacing,weight] of bands) {
    const k=radius/spacing;
    field+=weight*sample(dir[0]*k,dir[1]*k,dir[2]*k);
  }
  const t=Math.min(1,Math.max(0,(field-0.37)/0.23));
  return t*t*(3-2*t);
}

export interface WoodlandForestDetail {
  readonly canopy: number;
  readonly glade: number;
  readonly ecotone: number;
  readonly litter: number;
  readonly soil: number;
}

const GLADE_A = { spacing: 46, off: [7.3, 13.1, 2.9] as const };
const GLADE_B = { spacing: 19, off: [19.7, 4.1, 11.3] as const };
const EDGE_PERTURB = { spacing: 34, off: [3.1, 17.9, 23.3] as const };
const LITTER_NOISE = { spacing: 14, off: [11.5, 21.3, 5.7] as const };
const SOIL_NOISE = { spacing: 24, off: [27.1, 9.7, 15.9] as const };

/**
 * 连续球面林缘细部场（CPU 版）：共用同一份 32³ 三维噪声表，无立方体接缝。
 * - glade: 林核内自然可穿行林窗（18–36 m）
 * - canopy: 经林窗挖空与树舌扰动后的实际林冠覆盖（0..1）
 * - ecotone: 林缘过渡带权重（在 canopy≈0.5 处达峰值 1）
 * - litter: 林下落叶/松针腐殖层权重
 * - soil: 林缘与根系裸土权重
 */
export function woodlandForestDetail(dir: Vec3, radius: number): WoodlandForestDetail {
  const base = woodland(dir, radius);
  const g1 = sample(
    (dir[0] * radius) / GLADE_A.spacing + GLADE_A.off[0],
    (dir[1] * radius) / GLADE_A.spacing + GLADE_A.off[1],
    (dir[2] * radius) / GLADE_A.spacing + GLADE_A.off[2],
  );
  const g2 = sample(
    (dir[0] * radius) / GLADE_B.spacing + GLADE_B.off[0],
    (dir[1] * radius) / GLADE_B.spacing + GLADE_B.off[1],
    (dir[2] * radius) / GLADE_B.spacing + GLADE_B.off[2],
  );
  const glade = smooth01(0.54, 0.72, 0.62 * g1 + 0.38 * g2);
  const ep = sample(
    (dir[0] * radius) / EDGE_PERTURB.spacing + EDGE_PERTURB.off[0],
    (dir[1] * radius) / EDGE_PERTURB.spacing + EDGE_PERTURB.off[1],
    (dir[2] * radius) / EDGE_PERTURB.spacing + EDGE_PERTURB.off[2],
  );
  const edgePerturb = (ep - 0.5) * 0.24;
  const canopy = clamp01(base * (1 - 0.80 * glade) + edgePerturb);
  const ecotone = clamp01(4 * canopy * (1 - canopy));
  const ln = sample(
    (dir[0] * radius) / LITTER_NOISE.spacing + LITTER_NOISE.off[0],
    (dir[1] * radius) / LITTER_NOISE.spacing + LITTER_NOISE.off[1],
    (dir[2] * radius) / LITTER_NOISE.spacing + LITTER_NOISE.off[2],
  );
  const litter = clamp01(smooth01(0.26, 0.72, canopy) * (0.42 + 0.58 * ln));
  const sn = sample(
    (dir[0] * radius) / SOIL_NOISE.spacing + SOIL_NOISE.off[0],
    (dir[1] * radius) / SOIL_NOISE.spacing + SOIL_NOISE.off[1],
    (dir[2] * radius) / SOIL_NOISE.spacing + SOIL_NOISE.off[2],
  );
  const soil = clamp01(smooth01(0.52, 0.78, sn) * (0.30 + 0.70 * ecotone));
  return { canopy, glade, ecotone, litter, soil };
}

export function woodlandMap(){
  const texture=new Data3DTexture(values,size,size,size);
  texture.format=RedFormat;
  texture.wrapS=texture.wrapT=texture.wrapR=RepeatWrapping;
  texture.magFilter=texture.minFilter=LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

export function woodlandColor(map:Data3DTexture,point:Node<'vec3'>,base:Node<'vec3'>,
    elevation:Node<'float'>,temperature:Node<'float'>,moisture:Node<'float'>,slope:Node<'float'>) {
  // As crowns shrink past a pixel, keep their average coverage. Filter
  // octaves below the pixel footprint to avoid shimmering in orbit.
  const footprint=length(point.fwidth());
  let density:Node<'float'>=float(0);
  for(const [spacing,weight] of bands) {
    const noise=texture3D(map,point.div(spacing).add(0.5).div(size),0).r;
    density=density.add(mix(noise,float(0.5),smoothstep(spacing*0.45,spacing*1.6,footprint)).mul(weight));
  }
  const suitability=smoothstep(0.436,0.458,moisture).mul(smoothstep(0.27,0.34,temperature))
    .mul(smoothstep(1,12,elevation)).mul(float(1).sub(smoothstep(2100,2400,elevation)))
    .mul(float(1).sub(smoothstep(0.18,0.44,slope)));
  const cover=suitability.mul(smoothstep(0.37,0.60,density));
  const tint=base.mul(vec3(0.32,0.56,0.30)).add(vec3(0.012,0.026,0.010));
  return mix(base,tint,cover.mul(0.74));
}

/**
 * 与 CPU woodlandForestDetail() 完全同步的 GPU 采样节点。
 * 高空自动按像素足迹平滑退回 0.5，杜绝轨道闪烁（V01 零回归）。
 */
export function woodlandFloorDetail(
  map: Data3DTexture,
  point: Node<'vec3'>,
  elevation: Node<'float'>,
  temperature: Node<'float'>,
  moisture: Node<'float'>,
  slope: Node<'float'>,
) {
  const footprint = length(point.fwidth());
  const sampleBand = (spacing: number, ox: number, oy: number, oz: number): Node<'float'> => {
    const n = texture3D(map, point.div(spacing).add(vec3(ox + 0.5, oy + 0.5, oz + 0.5)).div(size), 0).r;
    return mix(n, float(0.5), smoothstep(spacing * 0.45, spacing * 1.6, footprint));
  };
  let density: Node<'float'> = float(0);
  for (const [spacing, weight] of bands) {
    const noise = texture3D(map, point.div(spacing).add(0.5).div(size), 0).r;
    density = density.add(mix(noise, float(0.5), smoothstep(spacing * 0.45, spacing * 1.6, footprint)).mul(weight));
  }
  const base = smoothstep(0.37, 0.60, density);
  const g1 = sampleBand(GLADE_A.spacing, ...GLADE_A.off);
  const g2 = sampleBand(GLADE_B.spacing, ...GLADE_B.off);
  const glade = smoothstep(0.54, 0.72, g1.mul(0.62).add(g2.mul(0.38)));
  const ep = sampleBand(EDGE_PERTURB.spacing, ...EDGE_PERTURB.off);
  const canopy = clamp(base.mul(float(1).sub(glade.mul(0.80))).add(ep.sub(0.5).mul(0.24)), 0, 1);
  const ecotone = clamp(canopy.mul(float(1).sub(canopy)).mul(4), 0, 1);
  const ln = sampleBand(LITTER_NOISE.spacing, ...LITTER_NOISE.off);
  const litter = clamp(smoothstep(0.26, 0.72, canopy).mul(ln.mul(0.58).add(0.42)), 0, 1);
  const sn = sampleBand(SOIL_NOISE.spacing, ...SOIL_NOISE.off);
  const soil = clamp(smoothstep(0.52, 0.78, sn).mul(ecotone.mul(0.70).add(0.30)), 0, 1);
  const suitability = smoothstep(0.436, 0.458, moisture)
    .mul(smoothstep(0.27, 0.34, temperature))
    .mul(smoothstep(1.8, 12, elevation))
    .mul(float(1).sub(smoothstep(2100, 2400, elevation)))
    .mul(float(1).sub(smoothstep(0.24, 0.48, slope)));
  return { suitability, canopy, glade, ecotone, litter, soil };
}
