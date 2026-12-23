import { Data3DTexture, LinearFilter, RedFormat, RepeatWrapping } from 'three/webgpu';
import { float, length, mix, smoothstep, texture3D, vec3 } from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import { mulberry32 } from '../core/hash.ts';
import type { Vec3 } from '../core/vec3.ts';

// The same 32 KiB field drives both individual tree probabilities and the
// subpixel canopy contribution. Sample in 3D so no cube face needs a border.
const size=32;
const random=mulberry32(0x57aedd7);
const values=Uint8Array.from({length:size**3},()=>random()*256);
const bands=[[1360,0.37],[322,0.37],[86,0.26]] as const;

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
  const tint=base.mul(vec3(0.19,0.44,0.28)).add(vec3(0.009,0.022,0.012));
  return mix(base,tint,cover.mul(0.77));
}
