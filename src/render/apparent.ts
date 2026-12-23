import { setSkyDepth } from './skyDepth.ts';
import { AdditiveBlending, Color, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { cameraProjectionMatrix, exp, length, modelViewMatrix, positionGeometry, uniform, uv, vec4, viewportSize } from 'three/tsl';
import { LY } from '../universe/sector.ts';

const ramp=(lo:number,hi:number,x:number)=>{
  const t=Math.max(0,Math.min(1,(x-lo)/(hi-lo)));
  return t*t*(3-2*t);
};

// Compress only depth, keeping R / D invariant. Reserve space beyond the
// terrain for atmosphere, other bodies and finally the distant star field.
export function apparentDisc(radius:number,distance:number,far:number,focalPx:number) {
  const start=0.72*far;
  const tail=Math.max(0,distance-start);
  const depth=distance<=start ? distance : start+0.21*far*(tail/(tail+0.21*far));
  const sin=radius/distance;
  const pixels=focalPx*sin/Math.sqrt(Math.max(1e-12,1-sin*sin));
  return {depth,scale:sin*depth,pixels};
}

// Exposure approximation for unresolved lights. Above the scattering layer the
// sky is black even when the surface beneath the observer is sunlit.
export function skyContrast(sunDegrees:number,altitude:number,scaleHeight:number) {
  return 1-ramp(-12,-1,sunDegrees)*(1-ramp(1,6,altitude/scaleHeight));
}

export function reflectedPhase(cosine:number) {
  const a=Math.acos(Math.max(-1,Math.min(1,cosine)));
  return (Math.sin(a)+(Math.PI-a)*Math.cos(a))/Math.PI;
}

export const localLightWeight=(distance:number)=>1-ramp(0.0006,0.001,distance/LY);

// A subpixel body contributes light to the detector, never an enlarged
// opaque sphere. Its tiny footprint writes no depth and has no picking area.
export function createPointLightImage(tint:number, reversedDepth = true) {
  const energy=uniform(0);
  const material=new MeshBasicNodeMaterial();
  const clip=cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(0,0,0,1)));
  material.vertexNode=clip.add(vec4(positionGeometry.xy.mul(6).div(viewportSize).mul(clip.w),0,0));
  setSkyDepth(material, reversedDepth);
  const r=length(uv().sub(0.5)).mul(2);
  material.colorNode=uniform(new Color(tint)).mul(exp(r.mul(r).mul(-11))).mul(energy);
  material.transparent=true;
  material.blending=AdditiveBlending;
  material.depthWrite=false;
  material.toneMapped=false;
  const mesh=new Mesh(new PlaneGeometry(2,2),material);
  mesh.frustumCulled=false;
  mesh.renderOrder=-9;
  mesh.visible=false;
  return {mesh, energy, dispose(){mesh.removeFromParent();mesh.geometry.dispose();material.dispose();}};
}
