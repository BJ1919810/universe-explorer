/** Galaxy-local occupied lattice and representative stars, separate from v1.
 * All representatives can be resolved to their original system identity.
 */
import { hashString, fmix32, hashToUnit, mulberry32 } from '../core/hash.ts';
import { add, sub, scale, type Vec3 } from '../core/vec3.ts';
import { density } from './galaxy.ts';
import { galaxyId, galaxyRecord, starId, parseStarId, moveCluster, clusterDelta, LOCAL_CELL_LIMIT,
  type GalaxyAddress, type GalaxyRecord, type ClusterPoint, type ClusterStarAddress } from './cluster.ts';
import type { StarAddress } from './sector.ts';

export interface ClusterStar extends StarAddress { address:ClusterStarAddress; host:GalaxyRecord; }
const block=16;
const axes=[0,1,2] as const;
function leaf(g:GalaxyRecord,x:number,y:number,z:number){
  const h=hashString(g.id+':leaf:'+x+','+y+','+z);
  const k=g.radius/56000;
  const n=Math.floor(hashToUnit(h)+64*density((x*block+8)/k,(y*block+8)/k,(z*block+8)/k,g.phase));
  return {n,first:fmix32(h^31)&63,stride:(fmix32(h^771)&63)|1};
}
const cellAt=(x:number,y:number,z:number,s:number):Vec3=>[4*x+(s&3),4*y+((s>>2)&3),4*z+((s>>4)&3)];
function requireNew(g:GalaxyRecord){if(g.legacy)throw RangeError('use legacy v1 catalog');}
function occupied(g:GalaxyRecord,cell:Vec3){
  const [x,y,z]=cell;
  const a=leaf(g,Math.floor(x/4),Math.floor(y/4),Math.floor(z/4));
  const slot=(x&3)+4*(y&3)+16*(z&3);
  for(let i=0;i<a.n;i++)if(((a.first+i*a.stride)&63)===slot)return true;
  return false;
}
function makeStar(g:GalaxyRecord,cell:Vec3):ClusterStar {
  const address={galaxy:g.address,cell:[...cell] as Vec3};
  const id=starId(address),rng=mulberry32(hashString(id));
  const offset=[0,1,2].map(()=>0.15+0.7*rng()) as Vec3;
  const ratio=0.35+0.68*rng(),kelvin=Math.round(5772*Math.sqrt(ratio));
  const tint=kelvin<3750?0xff955c:kelvin<4250?0xffb476:kelvin<4750?0xffcf9b:kelvin<5250?0xffe2b2:kelvin<5600?0xffeed7:0xfff9ef;
  return {id,address,host:g,cell:address.cell,offset,mass:ratio*1.9885e30,kelvin,tint};
}
export function resolveClusterStar(id:string):ClusterStar {
  const a=parseStarId(id),g=galaxyRecord(a.galaxy);
  if(!occupied(g,a.cell))throw RangeError('unoccupied v2 stellar cell');
  return makeStar(g,a.cell);
}
function rotate(g:GalaxyRecord,[x,y,z]:Vec3):Vec3 {
  const c=Math.cos(g.tilt),s=Math.sin(g.tilt);
  return [x,y*c-z*s,z*c+y*s];
}
const local=(s:ClusterStar):Vec3=>scale(add(s.cell,s.offset),4);
export const isClusterStar=(s:StarAddress):s is ClusterStar=>'address' in s&&'host' in s;
export const clusterStarLocal=(s:ClusterStar):Vec3=>rotate(s.host,local(s));
export function clusterStarPoint(s:ClusterStar):ClusterPoint {
  return moveCluster(s.host.center,clusterStarLocal(s));
}
export function diskPoint(g:GalaxyRecord,p:ClusterPoint):Vec3 {
  const [x,y,z]=clusterDelta(g.center,p),c=Math.cos(g.tilt),s=Math.sin(g.tilt);
  return [x,y*c+z*s,z*c-y*s];
}
export function diskVector(g:GalaxyRecord,[x,y,z]:Vec3):Vec3{
  const c=Math.cos(g.tilt),s=Math.sin(g.tilt);
  return [x,y*c+z*s,z*c-y*s];
}
/** Difference in common inertial axes. Subtract cell and jitter first when
 * in the same galaxy; the cluster center never participates in local math. */
export function clusterStarDelta(from:ClusterStar,to:ClusterStar):Vec3 {
  const g=from.host,h=to.host;
  if(h.id===g.id)return rotate(g,scale(add(sub(to.cell,from.cell),sub(to.offset,from.offset)),4));
  return add(clusterDelta(g.center,h.center),sub(clusterStarLocal(to),clusterStarLocal(from)));
}
/** Bounded local cube. A selected address can always be resolved without
 * requiring its survey window to remain cached. */
export function clusterNearby(g:GalaxyRecord,center:Vec3,radius:number):ClusterStar[] {
  requireNew(g);
  if(!Number.isInteger(radius)||radius<0||radius>16||!center.every(n=>Number.isInteger(n)&&Math.abs(n)<=LOCAL_CELL_LIMIT))throw RangeError('local cube');
  const [i,j,k]=center,out:ClusterStar[]=[];
  for(let x=Math.floor((i-radius)/4);x<=Math.floor((i+radius)/4);x++)
    for(let y=Math.floor((j-radius)/4);y<=Math.floor((j+radius)/4);y++)
      for(let z=Math.floor((k-radius)/4);z<=Math.floor((k+radius)/4);z++){
        const a=leaf(g,x,y,z);
        for(let n=0;n<a.n;n++){
          const cell=cellAt(x,y,z,a.first+n*a.stride);
          if(axes.every(d=>Math.abs(cell[d]-center[d])<=radius&&Math.abs(cell[d])<=LOCAL_CELL_LIMIT))out.push(makeStar(g,cell));
        }
      }
  return out;
}
/** Overview in the galaxy's local disk axes. Return real occupied cells,
 * not independent visual proxy IDs. Fixed budget via square tile resolution. */
export function clusterAtlas(address:GalaxyAddress):Int32Array {
  const g=galaxyRecord(address);requireNew(g);
  const step=512,extent=Math.ceil(g.radius/step),k=g.radius/56000;
  const out:number[]=[],seen=new Set<string>();
  for(let i=-extent;i<extent;i++)for(let j=-extent;j<extent;j++){
    const rng=mulberry32(hashString(g.id+':atlas:'+i+','+j));
    const x=(i+rng())*step,z=(j+rng())*step;
    if(Math.hypot(x,z)>=g.radius)continue;
    const count=Math.floor(3.9*Math.sqrt(density(x/k,0,z/k,g.phase))+rng());
    for(let n=0;n<count;n++){
      const y=Math.log(Math.max(1e-8,rng()))*(rng()<0.5?-1:1)*(rng()<0.76?980:2940)*k;
      const a=Math.floor(x/block),b=Math.floor(y/block),c=Math.floor(z/block);
      const l=leaf(g,a,b,c);
      if(!l.n||rng()>=Math.min(1,Math.sqrt(l.n/9)))continue;
      const cell=cellAt(a,b,c,l.first+Math.floor(rng()*l.n)*l.stride);
      const key=cell.join(',');
      if(!seen.has(key)){seen.add(key);out.push(...cell);}
    }
  }
  return Int32Array.from(out);
}

/** The map and renderer consume the same immutable representative cells. */
export function clusterAtlasStars(g:GalaxyRecord,cells:Int32Array):ClusterStar[]{
  requireNew(g);
  const out:ClusterStar[]=[];
  if(cells.length%3)throw RangeError('atlas cells');
  for(let i=0;i<cells.length;i+=3)out.push(makeStar(g,[cells[i]!,cells[i+1]!,cells[i+2]!]));
  return out;
}
export function clusterCoreStar(g:GalaxyRecord):ClusterStar {
  const stars=clusterNearby(g,[0,0,0],2);
  if(!stars.length)throw Error('empty galaxy core '+g.id);
  return stars.reduce((a,b)=>Math.hypot(...local(a))<=Math.hypot(...local(b))?a:b);
}

export interface ClusterRenderData { blocks:Float32Array; offsets:Float32Array; colors:Float32Array; }
/** Render data and cell indices have identical ordering. Build in the worker,
 * not during the first approach frame on the main thread. */
export function clusterRenderData(g:GalaxyRecord,cells:Int32Array):ClusterRenderData {
  const blocks=new Float32Array(cells.length),offsets=new Float32Array(cells.length),colors=new Float32Array(cells.length);
  for(let i=0;i<cells.length;i+=3){
    const star=makeStar(g,[cells[i]!,cells[i+1]!,cells[i+2]!]);
    const pos=clusterStarLocal(star);
    for(const k of axes){
      const block=Math.floor(pos[k]/1024);
      blocks[i+k]=block;offsets[i+k]=pos[k]-block*1024;
    }
    const warm=Math.max(0,1-Math.hypot(star.cell[0]*4,star.cell[2]*4)/(16000*g.radius/56000));
    const light=0.45+0.55*(star.kelvin/5800)**3;
    colors.set([(0.64+0.7*warm)*light,0.79*light,(1-0.53*warm)*light],i);
  }
  return {blocks,offsets,colors};
}
