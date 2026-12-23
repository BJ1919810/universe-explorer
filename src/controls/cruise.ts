import { addScaled, cross, dot, length, normalize, scale, type Vec3 } from '../core/vec3.ts';

export interface Guidance {
  velocity:Vec3;
  direction:Vec3;
  phase:'爬升'|'绕行'|'巡航'|'接近'|'抵达';
}

const approachRadii=2.4;
export const atArrival=(distance:number,radius:number)=>distance<=(approachRadii+0.012)*radius;

/** Gameplay guidance, in the active body's fixed frame. Avoid aiming through
 * the departure globe. Decelerate exponentially towards a viewing altitude.
 * The caller still integrates velocity, checks collisions and changes frames. */
export function guide(position:Vec3, radius:number, toTarget:Vec3, targetRadius:number, local:boolean, clearance:number):Guidance {
  const distance=length(toTarget);
  const toward=normalize(toTarget);
  const altitude=clearance;
  const up=normalize(position);
  const radial=dot(up,toward);
  const remaining=distance-approachRadii*targetRadius;
  if (local && atArrival(distance,targetRadius)) {
    return {direction:toward,velocity:[0,0,0],phase:'抵达'};
  }
  const launchHeight=Math.min(200000,radius*0.06);
  if (!local && altitude<launchHeight) {
    return {direction:up,velocity:scale(up,Math.max(180,2*altitude)),phase:'爬升'};
  }
  let direction=toward;
  let phase:Guidance['phase']=local?'接近':'巡航';
  if (!local && radial<0 && length(cross(position,toward))<1.2*radius) {
    let tangent=addScaled(toward,up,-radial);
    if (length(tangent)<1e-6) tangent=cross(up,Math.abs(up[1])<0.9?[0,1,0]:[1,0,0]);
    direction=normalize(addScaled(normalize(tangent),up,0.36));
    phase='绕行';
  }
  const speed=Math.min(Math.max(0,remaining)*0.95,Math.max(1000,altitude*1.65),Math.max(5e10,Math.min(altitude,remaining)));
  return {direction,velocity:scale(direction,speed),phase};
}
