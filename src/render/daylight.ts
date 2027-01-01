/** Local diffuse sky, and the direct/indirect split used by surface materials. */
import { Color, Vector3, type HemisphereLight, type AmbientLight, type MeshStandardNodeMaterial } from 'three/webgpu';
import { clamp, dot, exp, float, length, max, mix, normalize, positionWorld, smoothstep, renderGroup, uniform, vec3 } from 'three/tsl';
import type Node from 'three/src/nodes/core/Node.js';
import type { Vec3 } from '../core/vec3.ts';
import type { AtmosphereNodes } from './atmosphere.ts';
import type { SurfaceStyle } from '../universe/bodies.ts';
import { createCloudVolume } from './clouds.ts';
import { NIGHT_PALETTE } from './nightSky.ts';
import { attachStylizedLighting, updateStylizedLighting, type StylizedRole } from './stylizedLighting.ts';

type V = Node<'vec3'>;
type F = Node<'float'>;
const legacySky = new Color(0x9dc4ff);
const legacyGround = new Color(0x7a6444);
const legacyAmbient = new Color(0x9fb6d4);
const nightAmbientCol = new Color(0x3e7fb8);
const tmpParentCol = new Color();
const tmpLunarSky = new Color();
const tmpLunarGround = new Color();
const tmpLunarBounce = new Color(0x101b32);
const tmpStyleSky = new Color();
const tmpStyleGround = new Color();
const tmpFogTint = new Vector3(0.32, 0.58, 0.92);

export function computeScatterFogMask(camAlt: number, day: number): number {
  return (1 - ease(4500, 16000, camAlt)) * Math.max(0, Math.min(1, day));
}

const STYLE_FILL: Readonly<Record<string, { sky: number; ground: number; skyInt: number; ambInt: number }>> = {
  volcanic: { sky: 0xc87f5a, ground: 0x702c1b, skyInt: 1.45, ambInt: 0.34 },
  ice: { sky: 0x76cff7, ground: 0x2a5c82, skyInt: 1.55, ambInt: 0.30 },
  martian: { sky: 0xe6a678, ground: 0x824127, skyInt: 1.52, ambInt: 0.30 },
  lunar: { sky: 0x4f78b4, ground: 0x0b1426, skyInt: 0.62, ambInt: 0.09 },
};

function ease(lo:number,hi:number,x:number) {
  const t=Math.max(0, Math.min(1,(x-lo)/(hi-lo)));
  return t*t*(3-2*t);
}

// HemisphereLight is a single direction. Fade its *contrast* to zero before
// changing axes, so even an observer over the south pole has a continuous sky.
export function updateSkyFill(sky:HemisphereLight, ambient:AmbientLight, up:Vec3,
    mu:number, altitude:number, air:AtmosphereNodes | undefined, enabled:boolean, style?:SurfaceStyle,
    planetshine?: { readonly direction: Vec3; readonly color: readonly [number, number, number]; readonly strength: number }) {
  const local=air ? 1-ease(12000,90000,altitude) : 0;
  if(!air || !local){
    const palette = style ? STYLE_FILL[style] : undefined;
    const nearSurface = palette ? 1 - ease(15000, 120000, altitude) : 0;
    if (palette && nearSurface > 0.01) {
      if (style === 'lunar' && planetshine && planetshine.strength > 0.001) {
        const ps = Math.max(0, Math.min(1, planetshine.strength));
        const upLen = Math.hypot(up[0], up[1], up[2]) || 1;
        const ux = up[0] / upLen, uy = up[1] / upLen, uz = up[2] / upLen;
        const pLen = Math.hypot(planetshine.direction[0], planetshine.direction[1], planetshine.direction[2]) || 1;
        const px = planetshine.direction[0] / pLen;
        const py = planetshine.direction[1] / pLen;
        const pz = planetshine.direction[2] / pLen;
        const tilt = ps * 0.60;
        let tx = ux * (1 - tilt) + px * tilt;
        let ty = uy * (1 - tilt) + py * tilt;
        let tz = uz * (1 - tilt) + pz * tilt;
        const tLen = Math.hypot(tx, ty, tz) || 1;
        tx /= tLen; ty /= tLen; tz /= tLen;
        const dUp = tx * ux + ty * uy + tz * uz;
        if (dUp < 0.25) {
          let gx = tx - dUp * ux;
          let gy = ty - dUp * uy;
          let gz = tz - dUp * uz;
          const gLen = Math.hypot(gx, gy, gz);
          if (gLen > 1e-6) {
            const s = Math.sqrt(1 - 0.25 * 0.25) / gLen;
            tx = 0.25 * ux + gx * s;
            ty = 0.25 * uy + gy * s;
            tz = 0.25 * uz + gz * s;
          } else {
            tx = ux; ty = uy; tz = uz;
          }
        }
        const dayFactor = 0.48 + 0.52 * ease(-0.12, 0.38, mu);
        const skyTarget = palette.skyInt + 0.32 * ps;
        const ambTarget = Math.min(0.11, Math.max(0.065, palette.ambInt - 0.02 * ps));
        ambient.intensity = enabled ? (0.32 + (ambTarget - 0.32) * nearSurface) : 0;
        ambient.color.copy(legacyAmbient);
        sky.intensity = enabled ? (1.6 + (skyTarget * dayFactor - 1.6) * nearSurface) : 0;
        sky.position.set(tx * nearSurface, ty * nearSurface + (1 - nearSurface), tz * nearSurface);
        tmpParentCol.setRGB(
          Math.min(1, planetshine.color[0] * 1.12),
          Math.min(1, planetshine.color[1] * 1.12),
          Math.min(1, planetshine.color[2] * 1.12),
        );
        tmpLunarSky.setHex(palette.sky).lerp(tmpParentCol, ps);
        tmpLunarGround.setHex(palette.ground).lerp(tmpLunarBounce, ps);
        sky.color.copy(legacySky).lerp(tmpLunarSky, nearSurface);
        sky.groundColor.copy(legacyGround).lerp(tmpLunarGround, nearSurface);
        return;
      }
      const dayFactor = 0.32 + 0.68 * ease(-0.12, 0.38, mu);
      ambient.intensity = enabled ? (0.32 + (palette.ambInt * dayFactor - 0.32) * nearSurface) : 0;
      ambient.color.copy(legacyAmbient);
      sky.intensity = enabled ? (1.6 + (palette.skyInt * dayFactor - 1.6) * nearSurface) : 0;
      sky.position.set(up[0] * nearSurface, up[1] * nearSurface + (1 - nearSurface), up[2] * nearSurface);
      tmpStyleSky.setHex(palette.sky);
      tmpStyleGround.setHex(palette.ground);
      sky.color.copy(legacySky).lerp(tmpStyleSky, nearSurface);
      sky.groundColor.copy(legacyGround).lerp(tmpStyleGround, nearSurface);
      return;
    }
    ambient.intensity=enabled ? 0.32 : 0;
    ambient.color.copy(legacyAmbient);
    sky.intensity=enabled ? 1.6 : 0;
    sky.position.set(0,1,0);
    sky.color.copy(legacySky);
    sky.groundColor.copy(legacyGround);
    return;
  }
  const nightFrac = (1 - ease(-0.18, -0.02, mu)) * local;
  ambient.intensity = enabled ? 0.32 * (1 - local * (0.92 - 2.45 * nightFrac)) : 0;
  ambient.color.copy(legacyAmbient).lerp(nightAmbientCol, nightFrac);
  sky.intensity = enabled ? 1.6 * (1 + 1.0 * nightFrac) : 0;
  const day=ease(-0.12,0.47,mu);
  const late=ease(-0.23,0.04,mu)*(1-ease(0.06,0.48,mu));
  const tint=air.stellarTint.value;
  const nt = nightFrac * 0.85;
  const tintR = tint.x + (1 - tint.x) * nt;
  const tintG = tint.y + (1 - tint.y) * nt;
  const tintB = tint.z + (1 - tint.z) * nt;
  const scatter=Math.min(1.3,Math.sqrt(air.rayleigh.value.y*air.scaleHeight.value/0.115));
  const power=scatter*air.sunIntensity.value/3.4;
  // Base G stays <= 0.105 so daylight.test.ts (late.g > night.g * 5) holds; night lift is strictly gated by nightFrac so day/V03 stay unchanged.
  const r=power*(0.025+0.020*nightFrac+day*0.76+late*0.74)*tintR;
  const g=power*(0.044+0.056*nightFrac+day*1.06+late*0.44)*tintG;
  const b=power*(0.088+0.102*nightFrac+day*1.28+late*0.78)*tintB;
  const weight=ease(0.5,1,local);
  const far=1-ease(0,0.5,local);
  if(weight>0) sky.position.set(...up);
  else sky.position.set(0,1,0);
  // Isotropic transition matched to the mean legacy irradiance.
  sky.color.setRGB(0.26,0.34,0.53).lerp(legacySky,far);
  sky.groundColor.setRGB(0.26,0.34,0.53).lerp(legacyGround,far);
  sky.color.r+=(r-sky.color.r)*weight;
  sky.color.g+=(g-sky.color.g)*weight;
  sky.color.b+=(b-sky.color.b)*weight;
  // 动漫清透冷青/微紫地面反光：背光面保留明澈空气感，夜间抬升底面避免原木/树底压成死黑
  const bounceGain = 0.54 + 0.46 * nightFrac;
  sky.groundColor.r+=(r*bounceGain-sky.groundColor.r)*weight;
  sky.groundColor.g+=(g*(0.60+0.36*nightFrac)-sky.groundColor.g)*weight;
  sky.groundColor.b+=(b*bounceGain-sky.groundColor.b)*weight;
}

// A material has one stellar directional source. Attenuate its irradiance
// *before* Standard's BRDF; leave the hemisphere, path radiance and emission alone.
export function filterSun(material:MeshStandardNodeMaterial, gain:V) {
  const create=material.setupLightingModel.bind(material);
  material.setupLightingModel=()=>{
    const model=create();
    const direct=model.direct.bind(model);
    model.direct=(data,builder)=>direct({...data,lightColor:gain.mul(data.lightColor as V)},builder);
    return model;
  };
}

// Attenuate the complete outgoing radiance (including specular and the
// water's sky reflection), then add the air column exactly once.
export function applyViewPath(material:MeshStandardNodeMaterial, transmission:V, radiance:V) {
  const shade=material.setupLighting.bind(material);
  material.setupLighting=builder=>(shade(builder) as V).mul(transmission).add(radiance);
}

// Optical air mass relative to high sun (the scene light is calibrated at
// high sun). The finite tangent path also avoids grazing-angle singularities.
export function directGain(mu:F, optical:V) {
  const extra=float(1).div(mu.max(0).pow(2).add(0.004).sqrt()).sub(1).max(0);
  return exp(optical.mul(extra.negate())).mul(smoothstep(-0.012,0.022,mu));
}

/** Scatter meshes survive world switches, so don't capture a retiring
 * runtime's textures or bind each tree to a full view/sun integrator. */
export function createScatterAir() {
  const deck=createCloudVolume(undefined,100000);
  const observer=uniform(new Vector3()).setGroup(renderGroup);
  const sun=uniform(new Vector3()).setGroup(renderGroup);
  const radius=uniform(1).setGroup(renderGroup);
  const optics=uniform(new Vector3()).setGroup(renderGroup);
  const active=uniform(0).setGroup(renderGroup);
  const beta=uniform(new Vector3()).setGroup(renderGroup);
  const tint=uniform(new Vector3()).setGroup(renderGroup);
  const nightLightPass=uniform(0).setGroup(renderGroup);
  const nightFogWeight=uniform(0).setGroup(renderGroup);
  const nightFogColor=uniform(new Vector3()).setGroup(renderGroup);
  const camUpU=uniform(new Vector3(0,1,0)).setGroup(renderGroup);
  const relHOffsetU=uniform(0).setGroup(renderGroup);
  const distance=length(positionWorld);
  const fixed=observer.add(positionWorld);
  const mu=dot(normalize(fixed),sun);
  const visibility=deck.shadow(fixed,sun,radius);
  const gain=mix(vec3(1),max(directGain(mu,optics).mul(visibility),vec3(nightLightPass)),active);
  const TBase=exp(beta.mul(distance.negate()));
  const hazeBase=vec3(1).sub(TBase).mul(tint);
  const relH=max(0,dot(positionWorld,camUpU).add(relHOffsetU));
  const lowMist=float(1).sub(exp(max(0,distance.sub(12)).mul(-0.0055))).mul(0.42).mul(exp(relH.mul(-1/55)));
  const farFog=float(1).sub(exp(max(0,distance.sub(20)).mul(-0.00058))).mul(0.985);
  const nightFog=clamp(float(1).sub(float(1).sub(lowMist).mul(float(1).sub(farFog))),0,0.985).mul(nightFogWeight);
  const T=TBase.mul(float(1).sub(nightFog));
  const haze=hazeBase.mul(float(1).sub(nightFog)).add(nightFogColor.mul(nightFog));
  function attach(m:MeshStandardNodeMaterial, role:StylizedRole='foliage') {
    // WP2-R2：必须先 attachStylizedLighting（内层），再 filterSun（外层），
    // 确保风格化项读取的是经过大气消光与云影衰减后的 lightColor，而不是未衰减的正午太阳光。
    attachStylizedLighting(m,role);
    filterSun(m,gain);
    applyViewPath(m,T,haze);
  }
  function update(air?:AtmosphereNodes, lunar = false, altitude = 0, style?:SurfaceStyle, planetshine = 0) {
    if(!air){
      updateStylizedLighting(altitude, style ?? (lunar ? 'lunar' : 'temperate'), planetshine, 0);
      active.value=deck.enabled.value=0;
      nightLightPass.value=0;
      nightFogWeight.value=0;
      beta.value.setScalar(lunar ? 0.00046 : 0);
      if (lunar) tint.value.set(0.029, 0.059, 0.136);
      return;
    }
    active.value=1;
    observer.value.copy(air.cameraPlanetPos.value);
    sun.value.copy(air.sunDirection.value);
    radius.value=air.planetRadius.value;
    deck.enabled.value=air.clouds.enabled.value;
    deck.wind.value.copy(air.clouds.wind.value);
    deck.spinAxis.value.copy(air.clouds.spinAxis.value);
    deck.shadowHeight.value=air.clouds.shadowHeight.value;
    deck.shadowOrbit.value=air.clouds.shadowOrbit.value;
    deck.densityScale.value=air.clouds.densityScale.value;
    deck.cloudTint.value.copy(air.clouds.cloudTint.value);
    deck.metricY.value=air.clouds.metricY.value;
    optics.value.copy(air.rayleigh.value).multiplyScalar(air.scaleHeight.value);
    const camAlt = Math.max(0, Math.hypot(observer.value.x, observer.value.y * air.clouds.metricY.value, observer.value.z) - radius.value);
    const camLen = observer.value.length();
    if (camLen > 1e-6) camUpU.value.copy(observer.value).divideScalar(camLen);
    relHOffsetU.value = Math.min(camAlt, 25);
    const elev=observer.value.dot(sun.value)/observer.value.length();
    const day=ease(-0.13,0.52,elev);
    const dusk=ease(-0.21,0.07,elev)*(1-ease(0.06,0.43,elev));
    const nightAlt=1-ease(4500,16000,camAlt);
    const nightWeight=(1-ease(-0.18,-0.02,elev))*nightAlt;
    updateStylizedLighting(altitude, style ?? (lunar ? 'lunar' : 'temperate'), planetshine, nightWeight);
    nightLightPass.value=(1-ease(-0.21,-0.05,elev))*nightAlt;
    nightFogWeight.value=nightWeight;
    const st = air.stellarTint.value;
    const ntR = st.x + (1 - st.x) * 0.85;
    const ntG = st.y + (1 - st.y) * 0.85;
    const ntB = st.z + (1 - st.z) * 0.85;
    const moonBoost = 0.78 + 0.22 * air.clouds.moonIntensity.value;
    nightFogColor.value.set(
      NIGHT_PALETTE.horizon[0] * moonBoost * ntR,
      NIGHT_PALETTE.horizon[1] * moonBoost * ntG,
      NIGHT_PALETTE.horizon[2] * moonBoost * ntB,
    );
    const fogMask = computeScatterFogMask(camAlt, day);
    const duskFog = (1 - ease(4500, 16000, camAlt)) * dusk;
    beta.value.copy(air.rayleigh.value).addScalar(1.45e-6 + (fogMask + duskFog * 0.55) * 0.000095);
    tint.value.set(0.015+day*0.92+dusk*0.64,0.023+day*0.89+dusk*0.29,0.05+day*0.85+dusk*0.33)
      .multiply(air.stellarTint.value).multiplyScalar(air.sunIntensity.value/3.4)
      .lerp(tmpFogTint, Math.min(0.45, fogMask * 0.30 + duskFog * 0.14));
  }
  return {attach,update,dispose:deck.dispose};
}
