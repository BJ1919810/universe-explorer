import { mulberry32 } from '../core/hash.ts';
import type { Vec3 } from '../core/vec3.ts';

interface Impact {
  x:number; y:number; z:number;
  invWidth:number; metres:number; depth:number;
}

const key=(i:number,j:number,k:number)=>i*4096+j*64+k;
const bin=(x:number)=>Math.floor((x+1)*16);
const ease=(t:number)=>{
  const u=Math.max(0,Math.min(1,t));
  return u*u*(3-2*u);
};

/** One spherical field across all six cube faces. The sparse index contains
 * every bin intersecting a crater's rim, including the outer ejecta. */
export function impactField(seed:number,radius:number) {
  const rng=mulberry32(seed^0x45acbe73);
  const bins=new Map<number,Impact[]>();
  for(const [count,scale] of [[26,0.18],[130,0.073],[470,0.033],[1600,0.014]] as const){
    for(let n=0;n<count;n++){
      const y=rng()*2-1, a=rng()*2*Math.PI, horizontal=Math.sqrt(1-y*y);
      const x=horizontal*Math.cos(a), z=horizontal*Math.sin(a);
      const w=scale*(0.45+0.55*rng()), extent=w*1.45;
      const metres=w*radius;
      const impact={x,y,z,invWidth:1/w,metres,depth:Math.min(metres*0.095,4200)*(0.65+0.35*rng())};
      for(let i=bin(x-extent);i<=bin(x+extent);i++)
        for(let j=bin(y-extent);j<=bin(y+extent);j++)
          for(let k=bin(z-extent);k<=bin(z+extent);k++){
            const index=key(i,j,k);
            const list=bins.get(index);
            if(list) list.push(impact); else bins.set(index,[impact]);
          }
    }
  }
  return ([x,y,z]:Vec3,cellArc:number)=>{
    const candidates=bins.get(key(bin(x),bin(y),bin(z)));
    if(!candidates) return 0;
    let h=0;
    for(const c of candidates){
      const dx=x-c.x,dy=y-c.y,dz=z-c.z;
      const q=(dx*dx+dy*dy+dz*dz)*c.invWidth*c.invWidth;
      if(q>=1.45**2) continue;
      const r=Math.sqrt(q);
      const bowl=-1+ease((r-0.35)/0.65);
      const rim=0.52*ease((r-0.74)/0.26)*ease((1.45-r)/0.45);
      const peak=c.metres>30000?0.32*ease(1-r/0.24):0;
      const weight=cellArc>0 ? ease((c.metres/cellArc-1.5)/3.5) : 1;
      h+=(bowl+rim+peak)*c.depth*weight;
    }
    return Math.max(-6200,Math.min(3500,h));
  };
}
