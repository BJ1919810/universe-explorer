/** M6.1 v2 synthetic cluster coordinates and persistent identity.
 * The three v1 galaxies retain their existing global 4 ly lattice. New
 * galaxies use their own local lattice and never reuse a v1 star ID.
 * Units here are ly, never metres; body positions stay in local frames.
 */
import { hashString, mulberry32 } from '../core/hash.ts';
import { add, sub, scale, type Vec3 } from '../core/vec3.ts';
import { GROUP } from './group.ts';

export const REGION_LY=8_000_000;
export const REGION_LIMIT=1_000_000;
/** Outward motion fades smoothly over the last two partitions on each axis. */
export const CLUSTER_BOUNDARY_SOFT_ZONE_LY=2*REGION_LY;
export const LOCAL_CELL_LIMIT=16_384;
const half=REGION_LY/2;
const axes=[0,1,2] as const;
export interface ClusterPoint { region:Vec3; local:Vec3; }
export interface GalaxyAddress { seed:number; region:Vec3; slot:number; }
export interface GalaxyRecord {
  id:string;
  address:GalaxyAddress;
  center:ClusterPoint;
  radius:number;
  tilt:number;
  phase:number;
  name:string;
  legacy:boolean;
}
export interface ClusterStarAddress { galaxy:GalaxyAddress; cell:Vec3; }

function integers(v:Vec3,limit:number){
  return v.length===3&&v.every(n=>Number.isInteger(n)&&Math.abs(n)<=limit);
}
const canonical=(v:Vec3):Vec3=>v.map(x=>x===0?0:x) as Vec3;
export function clusterPoint(region:Vec3,local:Vec3):ClusterPoint {
  if(!integers(region,REGION_LIMIT)||local.length!==3||!local.every(Number.isFinite))throw RangeError('cluster point');
  const r=[...region] as Vec3,l=[...local] as Vec3;
  for(const i of axes){
    const carry=Math.floor((l[i]+half)/REGION_LY);
    r[i]+=carry;l[i]-=carry*REGION_LY;
  }
  if(!integers(r,REGION_LIMIT)||l.some(x=>x< -half||x>=half))throw RangeError('cluster range');
  return {region:canonical(r),local:canonical(l)};
}
export interface ClusterBoundary {
  /** Distance to the nearest face of the finite address space, in light-years. */
  distanceLY:number;
  /** Smoothstep attenuation for velocity directed toward that nearest face. */
  speedFactor:number;
  /** True while the nearest face lies inside the soft-boundary zone. */
  warning:boolean;
  softZoneLY:number;
}
const smooth01=(v:number)=>{const t=Math.max(0,Math.min(1,v));return t*t*(3-2*t);};
function faceClearance(p:ClusterPoint,axis:0|1|2,side:-1|1):number {
  return side>0
    ?(REGION_LIMIT-p.region[axis])*REGION_LY+half-p.local[axis]
    :(REGION_LIMIT+p.region[axis])*REGION_LY+half+p.local[axis];
}
/** Finite universe bounds are the outer faces of the first/last addressable partitions. */
export function clusterBoundary(p:ClusterPoint):ClusterBoundary {
  let distanceLY=Infinity;
  for(const axis of axes)distanceLY=Math.min(distanceLY,faceClearance(p,axis,1),faceClearance(p,axis,-1));
  return {distanceLY,speedFactor:smooth01(distanceLY/CLUSTER_BOUNDARY_SOFT_ZONE_LY),
    warning:distanceLY<CLUSTER_BOUNDARY_SOFT_ZONE_LY,softZoneLY:CLUSTER_BOUNDARY_SOFT_ZONE_LY};
}
/** Attenuate only velocity components pointing toward a nearby outer face.
 * Input and output units are light-years per second; tangent/inward motion is unchanged. */
export function limitClusterVelocity(p:ClusterPoint,velocity:Vec3):Vec3 {
  if(velocity.length!==3||!velocity.every(Number.isFinite))throw RangeError('cluster velocity');
  return velocity.map((v,i)=>{
    if(v===0)return 0;
    const clearance=faceClearance(p,i as 0|1|2,v>0?1:-1);
    return v*smooth01(clearance/CLUSTER_BOUNDARY_SOFT_ZONE_LY);
  }) as Vec3;
}
export const moveCluster=(p:ClusterPoint,d:Vec3)=>clusterPoint(p.region,add(p.local,d));
/** Subtract region integers before adding local offsets. Intended for survey
 * and intergalactic guidance only; never flatten a body-local position here. */
export function clusterDelta(from:ClusterPoint,to:ClusterPoint):Vec3 {
  return add(scale(sub(to.region,from.region),REGION_LY),sub(to.local,from.local));
}
export function homeRegion(r:Vec3){return r.every(n=>n===0);}
export function regionCount(seed:number,region:Vec3):number {
  if(!Number.isSafeInteger(seed)||!integers(region,REGION_LIMIT))throw RangeError('cluster region');
  return homeRegion(region)?GROUP.length:12+hashString('ue:cluster:2:'+seed+':'+region.join(','))%53;
}
export function galaxyId(a:GalaxyAddress):string {
  if(!Number.isInteger(a.slot)||a.slot<0||a.slot>=regionCount(a.seed,a.region))throw RangeError('galaxy slot');
  return 'ue:galaxy:2:'+a.seed+':'+a.region.join(',')+':'+a.slot;
}
export function parseGalaxyId(id:string):GalaxyAddress {
  const m=/^ue:galaxy:2:(-?\d+):(-?\d+),(-?\d+),(-?\d+):(\d+)$/.exec(id);
  if(!m)throw RangeError('galaxy id');
  const a={seed:Number(m[1]),region:[Number(m[2]),Number(m[3]),Number(m[4])] as Vec3,slot:Number(m[5])};
  if(galaxyId(a)!==id)throw RangeError('noncanonical galaxy id');
  return a;
}
export function galaxyRecord(a:GalaxyAddress):GalaxyRecord {
  const id=galaxyId(a),address={seed:a.seed,region:canonical(a.region),slot:a.slot};
  if(homeRegion(a.region)){
    const g=GROUP[a.slot]!;
    return {id,address,center:clusterPoint(a.region,g.center),radius:56000*g.scale,tilt:g.tilt,phase:g.phase,name:g.name,legacy:true};
  }
  // Distinct slots in a 4^3 lattice, a seed-specific bijection and bounded
  // jitter ensure galaxies cannot overlap, even across region boundaries.
  const h=hashString('ue:cluster:slots:2:'+a.seed+':'+a.region.join(','));
  const slot=((h&63)+(((h>>>8)&63)|1)*a.slot)&63;
  const rng=mulberry32(hashString(id));
  // Stratified jitter fills the partition rather than forming a visible
  // central cubic island. Adjacent centers retain at least 300k ly separation.
  const offset=([slot&3,(slot>>2)&3,(slot>>4)&3] as Vec3).map(n=>(n-1.5)*2000000+(rng()-0.5)*1700000) as Vec3;
  const radius=12000+44000*rng(),tilt=(rng()-0.5)*Math.PI,phase=Math.floor(rng()*101);
  return {id,address,center:clusterPoint(a.region,offset),radius,tilt,phase,name:'星系 '+a.region.join('·')+' / '+a.slot,legacy:false};
}
/** The occupied disk volume lies wholly within its owning partition. */
export function clusterHostAt(seed:number,p:ClusterPoint):GalaxyRecord|undefined {
  const q=clusterPoint(p.region,p.local);
  for(let slot=0;slot<regionCount(seed,q.region);slot++){
    const g=galaxyRecord({seed,region:q.region,slot});
    const [x,y,z]=clusterDelta(g.center,q),c=Math.cos(g.tilt),s=Math.sin(g.tilt);
    if(Math.abs(x)>g.radius+200)continue;
    if(Math.abs(y*c+z*s)<=18000*(g.radius/56000)+200&&Math.hypot(x,z*c-y*s)<=g.radius+200)return g;
  }
  return undefined;
}
export function starId(a:ClusterStarAddress):string {
  if(homeRegion(a.galaxy.region)||!integers(a.cell,LOCAL_CELL_LIMIT))throw RangeError('v2 stellar cell');
  return galaxyId(a.galaxy).replace('ue:galaxy:','ue:star:')+':'+a.cell.join(',');
}
export function parseStarId(id:string):ClusterStarAddress {
  const m=/^(ue:star:2:.+):(\-?\d+,\-?\d+,\-?\d+)$/.exec(id);
  if(!m)throw RangeError('v2 stellar id');
  const a={galaxy:parseGalaxyId(m[1]!.replace('ue:star:','ue:galaxy:')),cell:m[2]!.split(',').map(Number) as Vec3};
  if(starId(a)!==id)throw RangeError('noncanonical stellar id');
  return a;
}
