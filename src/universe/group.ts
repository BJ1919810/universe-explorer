import type { Vec3 } from '../core/vec3.ts';

/** Synthetic local group v1. Metric coordinates in light years, common axes
 * with the original galaxy. Each disk rotates about the group's X axis. */
export interface Galaxy {
  name:string;
  center:Vec3;
  scale:number;
  tilt:number;
  phase:number;
}
export const MILKY_WAY:Galaxy={name:'银河',center:[0,0,0],scale:1,tilt:0,phase:0};
export const GROUP:readonly Galaxy[]=[
  MILKY_WAY,
  {name:'潮汐湾',center:[-306000,128000,-162000],scale:0.68,tilt:-0.43,phase:27},
  {name:'远帆',center:[322000,-96000,191000],scale:0.51,tilt:-0.93,phase:61},
];

/** Local physical distances, without normalizing by the disk scale. */
export function inDisk(g:Galaxy,[x,y,z]:Vec3):Vec3 {
  const [a,b,c]=g.center,cs=Math.cos(g.tilt),sn=Math.sin(g.tilt);
  return [x-a,(y-b)*cs+(z-c)*sn,(z-c)*cs-(y-b)*sn];
}
export function inGroup(g:Galaxy,[x,y,z]:Vec3):Vec3 {
  const [a,b,c]=g.center,cs=Math.cos(g.tilt),sn=Math.sin(g.tilt);
  return [a+x,b+y*cs-z*sn,c+z*cs+y*sn];
}

/** Disjoint volumes with a margin for a jittered address on a leaf boundary. */
export function galaxyAt(p:Vec3):Galaxy|undefined {
  for(const g of GROUP){
    if(Math.abs(p[0]-g.center[0])>56000*g.scale+200)continue;
    const [x,y,z]=inDisk(g,p);
    if(Math.abs(y)<=18000*g.scale+200 && Math.hypot(x,z)<=56000*g.scale+200)return g;
  }
  return undefined;
}
