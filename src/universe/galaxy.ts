/** Synthetic galaxy v1, light years. +Y is the pole. 4 ly addresses remain
 * the candidate lattice and retain their original ID and planet streams. */
import { hashInts, hashToUnit, fmix32, mulberry32 } from '../core/hash.ts';
import type { Vec3 } from '../core/vec3.ts';
import { GROUP, MILKY_WAY, galaxyAt, inDisk, inGroup, type Galaxy } from './group.ts';

export const HOME_X=26600;
const RADIUS=56000, BLOCK=16;
const smooth=(x:number)=>{const t=Math.min(1,Math.max(0,x));return t*t*(3-2*t);};

export function galacticPosition(star:{cell:Vec3;offset:Vec3}):Vec3 {
  return star.cell.map((c,i)=>(c+star.offset[i]!)*4+(i===0?HOME_X:0)) as Vec3;
}

/** Occupied fraction of candidate sites, not a measured stellar mass density. */
export function density(x:number,y:number,z:number,seed:number){
  const r=Math.hypot(x,z),h=Math.abs(y);
  if(r>=RADIUS || h>=18000) return 0;
  const theta=Math.atan2(z,x);
  const phase=theta-4.33*Math.log(Math.max(3500,r)/18000)-seed%101*0.031
    +0.105*Math.sin(3*theta+r/3900)+0.045*Math.sin(7*theta-r/2800);
  const crest=Math.exp(3.3*(Math.cos(4*phase)-1))*smooth((r-4400)/5500);
  const thin=Math.exp(-r/8500-h/980)*(0.55+2.15*crest);
  const thick=0.12*Math.exp(-r/11700-h/2940);
  const bulge=2.2*Math.exp(-Math.hypot((x*0.9+z*0.436)/5000,(z*0.9-x*0.436)/2070,y/1900));
  return (1-Math.exp(-3.2*(thin+thick+bulge)))*smooth((RADIUS-r)/9000)*smooth((18000-h)/3000);
}

function groupDensity(p:Vec3,seed:number){
  const g=galaxyAt(p);
  if(!g)return 0;
  const [x,y,z]=inDisk(g,p);
  return density(x/g.scale,y/g.scale,z/g.scale,seed%101+g.phase);
}

// One 16 ly leaf holds a permutation of 64 cells. The odd stride is
// invertible mod 64. Stochastic rounding keeps the outer disk populated.
function leaf(x:number,y:number,z:number,seed:number) {
  const hash=hashInts(x,y,z,seed,Math.floor(seed/4294967296));
  const protectedHome=Math.max(Math.abs(x+0.5),Math.abs(y+0.5),Math.abs(z+0.5))<5;
  const n=protectedHome?64:Math.floor(hashToUnit(hash)+64*groupDensity([HOME_X+x*BLOCK+8,y*BLOCK+8,z*BLOCK+8],seed));
  return {n,first:fmix32(hash^31)&63,stride:(fmix32(hash^771)&63)|1};
}

function address(x:number,y:number,z:number,slot:number):Vec3 {
  return [4*x+(slot&3),4*y+((slot>>2)&3),4*z+((slot>>4)&3)];
}

export function occupied([i,j,k]:Vec3,seed:number) {
  const {n,first,stride}=leaf(Math.floor(i/4),Math.floor(j/4),Math.floor(k/4),seed);
  const slot=(i&3)+4*(j&3)+16*(k&3);
  for(let a=0;a<n;a++) if(((first+a*stride)&63)===slot)return true;
  return false;
}

/** Enumerate occupied addresses in a bounded local cube, skipping empty leaves. */
export function nearby(cell:Vec3,radius:number,seed:number,visit:(cell:Vec3)=>void) {
  if(!Number.isInteger(radius)||radius<0||radius>16) throw RangeError('local index radius');
  const [i,j,k]=cell;
  for(let x=Math.floor((i-radius)/4);x<=Math.floor((i+radius)/4);x++)
    for(let y=Math.floor((j-radius)/4);y<=Math.floor((j+radius)/4);y++)
      for(let z=Math.floor((k-radius)/4);z<=Math.floor((k+radius)/4);z++){
        const {n,first,stride}=leaf(x,y,z,seed);
        for(let a=0;a<n;a++){
          const c=address(x,y,z,first+a*stride);
          if(Math.abs(c[0]-i)<=radius&&Math.abs(c[1]-j)<=radius&&Math.abs(c[2]-k)<=radius) visit(c);
        }
      }
}

/** Projected quadtree tiles. A sample is always an occupied address in
 * the tile's vertical column. Empty regions need no resident star records.
 * Level 0 spans the disk. Higher levels centre a bounded window on a target. */
export function atlasCells(seed:number,level=0,focus:Vec3=[0,0,0],disk:Galaxy=MILKY_WAY):Int32Array {
  if(!Number.isInteger(level)||level<0||level>5)throw RangeError('atlas level');
  const step=512>>level;
  const extent=level===0?Math.ceil(112*disk.scale):64;
  const local=inDisk(disk,focus);
  const ix=Math.floor(local[0]/step),iz=Math.floor(local[2]/step);
  const result:number[]=[];
  const seen=new Set<number>();
  for(let i=ix-extent;i<ix+extent;i++)for(let j=iz-extent;j<iz+extent;j++){
    const rng=mulberry32(hashInts(i,j,seed,level,0x47414c+disk.phase));
    const x=(i+rng())*step,z=(j+rng())*step;
    if(Math.abs(x)>RADIUS*disk.scale||Math.abs(z)>RADIUS*disk.scale)continue;
    // The depth slab narrows when zooming in. Sample multiple heights in
    // the overview, with fewer in sparse columns at the edges of the disk.
    const count=level?1:Math.floor(3.9*Math.sqrt(density(x/disk.scale,0,z/disk.scale,seed%101+disk.phase))+rng());
    for(let a=0;a<count;a++){
      const y=level ? local[1]+(rng()-0.5)*step*28 :
        Math.log(Math.max(1e-8,rng()))*(rng()<0.5?-1:1)*(rng()<0.76?980:2940)*disk.scale;
      const [gx,gy,gz]=inGroup(disk,[x,y,z]);
      const bx=Math.floor((gx-HOME_X)/BLOCK),by=Math.floor(gy/BLOCK),bz=Math.floor(gz/BLOCK);
      const {n,first,stride}=leaf(bx,by,bz,seed);
      if(n && (level||rng()<Math.min(1,Math.sqrt(n/9)))) {
        const cell=address(bx,by,bz,first+Math.floor(rng()*n)*stride);
        const key=(cell[0]*65536+cell[1])*65536+cell[2];
        if(!seen.has(key)){seen.add(key);result.push(...cell);}
      }
    }
  }
  return Int32Array.from(result);
}

/** The original disk remains the first, byte-stable segment. */
export function groupCells(seed:number):Int32Array {
  const parts=GROUP.map(g=>atlasCells(seed,0,g.center,g));
  const cells=new Int32Array(parts.reduce((sum,p)=>sum+p.length,0));
  let offset=0;
  for(const p of parts){cells.set(p,offset);offset+=p.length;}
  return cells;
}
