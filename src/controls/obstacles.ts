import { type Vec3, add, addScaled, cross, dot, lengthSq, normalize, scale, sub } from '../core/vec3.ts';

export interface Obstacle {
  base:Vec3;
  height:number;
  radius:number;
}

/** Sweep the walker in the local tangent plane. Resolve the earliest
 * contact first, then slide the unused displacement along the surface. */
export function walkAround(eye:Vec3, up:Vec3, delta:Vec3, eyeHeight:number, objects:readonly Obstacle[]):Vec3 {
  let pos=eye, step=delta;
  for(let attempt=0;attempt<4;attempt++){
    let time=1, push=0, normal:Vec3|undefined;
    const speed2=lengthSq(step);
    for(const obj of objects){
      const rel=sub(pos,obj.base), y=dot(rel,up);
      if(y<0 || y-eyeHeight>obj.height) continue;
      const offset=addScaled(rel,up,-y);
      const r=obj.radius+0.25, d2=lengthSq(offset);
      if(d2<r*r){
        // Landing or a refined terrain tile may start us inside a trunk.
        normal=d2>1e-12 ? normalize(offset) : speed2>0 ? normalize(scale(step,-1))
          : normalize(cross(up,Math.abs(up[0])<0.9?[1,0,0]:[0,1,0]));
        push=r-Math.sqrt(d2);
        time=0;
        break;
      }
      const b=dot(offset,step);
      if(b>=0) continue;
      const disc=b*b-speed2*(d2-r*r);
      if(disc<=0) continue;
      const t=(d2-r*r)/(-b+Math.sqrt(disc));
      if(t<time){time=t;normal=normalize(addScaled(offset,step,t));}
    }
    if(!normal) return add(pos,step);
    pos=addScaled(addScaled(pos,step,time),normal,push+0.0001);
    step=scale(addScaled(step,normal,-Math.min(0,dot(step,normal))),1-time);
  }
  return pos;
}
