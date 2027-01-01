import { AdditiveBlending, BackSide, Mesh, MeshBasicNodeMaterial, SphereGeometry, Vector3 } from 'three/webgpu';
import { abs, dot, exp, float, mix, normalize, positionWorld, renderGroup, uniform, vec3 } from 'three/tsl';
import type { Vec3 } from '../core/vec3.ts';
import type { PlanetshineState } from './planetshine.ts';

/** An artistic near-surface dust veil, between distant bodies and terrain.
 * Project onto the local horizontal plane, never onto screen Y. */
export function createLunarSky() {
  const up = uniform(new Vector3()).setGroup(renderGroup);
  const parent = uniform(new Vector3()).setGroup(renderGroup);
  const strength = uniform(0).setGroup(renderGroup);
  const fade = uniform(0).setGroup(renderGroup);
  const d = normalize(positionWorld);
  const elevation = abs(dot(d, up));
  const forward = dot(d, parent).max(0).pow(8).mul(strength);
  const horizon = exp(elevation.mul(-18));
  const band = exp(elevation.mul(-4.2));
  const sky = mix(vec3(0.0006, 0.0011, 0.0042), vec3(0.00022, 0.0005, 0.0018), forward);
  const rim = mix(vec3(0.004, 0.018, 0.060), vec3(0.012, 0.020, 0.072), forward)
    .mul(float(0.4).add(forward.mul(1.9)));
  const mat = new MeshBasicNodeMaterial({ side: BackSide, transparent: true, depthWrite: false,
    blending: AdditiveBlending, fog: false });
  mat.colorNode = sky.mul(band.mul(0.65).add(0.35)).add(rim.mul(horizon)).mul(fade);
  const mesh = new Mesh(new SphereGeometry(1, 32, 20), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -4;
  // A much fainter, blue-violet sky behind the occulting disc. This keeps
  // the silhouette legible without painting an outline on the sphere.
  const back = new MeshBasicNodeMaterial({ side:BackSide, transparent:true, depthWrite:false,
    blending:AdditiveBlending, fog:false });
  back.colorNode = mix(vec3(0.0018, 0.0014, 0.0085), vec3(0.0014, 0.0030, 0.014), band)
    .mul(fade);
  const backdrop = new Mesh(mesh.geometry, back);
  backdrop.renderOrder = -14;
  backdrop.frustumCulled = false;
  backdrop.scale.setScalar(0.974 / 0.64);
  mesh.add(backdrop);
  mesh.visible = false;
  return {
    mesh,
    update(normal: Vec3, light: PlanetshineState, agl: number, far: number) {
      const x = Math.min(1, Math.max(0, (agl - 1800) / 24000));
      fade.value = 1 - x*x*(3-2*x);
      mesh.visible = x < 1;
      if (!mesh.visible) return;
      up.value.set(...normal);
      parent.value.set(...light.direction);
      strength.value = light.strength;
      mesh.scale.setScalar(far * 0.64);
    },
    dispose() {
      mesh.geometry.dispose();
      mat.dispose();
      back.dispose();
    },
  };
}
