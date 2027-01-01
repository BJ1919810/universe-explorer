import { setSkyDepth } from './skyDepth.ts';
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide,
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3,
} from 'three/webgpu';
import {
  abs, attribute, cameraProjectionMatrix, dot, exp, float, length, max, mix, modelViewMatrix,
  positionGeometry, smoothstep, texture3D, uniform, uv, vec3, vec4, viewportSize,
} from 'three/tsl';
import { mulberry32 } from '../core/hash.ts';
import type { Vec3 } from '../core/vec3.ts';
import { HOME_X } from '../universe/galaxy.ts';
import { createCumulusTexture } from './clouds.ts';

// Synthetic reflection clouds in light years, relative to the home cell.
// Each knot has a finite footprint. No background noise outside the ribbons.
const knots = [
  { centre: [1440, 655, 67], axis: [0.37, -0.85, 0.42], width: 450, depth: 162, seed: 1 },
  { centre: [-2120, 98, 730], axis: [0.33, 0.12, 0.94], width: 930, depth: 152, seed: 5 },
  { centre: [490, -112, -1190], axis: [0.91, 0.23, 0.38], width: 402, depth: 90, seed: 8 },
  { centre: [-320, 105, 1100], axis: [0.95, -0.17, 0.28], width: 620, depth: 122, seed: 3 },
] as const;

export function createReflectionNebula(reversedDepth = true) {
  const geometry = new BufferGeometry();
  const positions: number[] = [], samples: number[] = [], centres: number[] = [], normals: number[] = [];
  const indices: number[] = [];
  const grains: number[] = [], light: number[] = [];
  // Subdivide for stable interpolation when a whole knot spans the viewport.
  const nx = 16, ny = 6;
  for (const k of knots) {
    const c = new Vector3(...k.centre), right = new Vector3(...k.axis).normalize();
    const up = new Vector3().crossVectors(right, c).normalize();
    const normal = new Vector3().crossVectors(up, right).normalize();
    // A small unresolved association lights the dust. Give its points some
    // depth so a change of vantage point separates them from the filaments.
    const rng = mulberry32(0x24a3d4 + k.seed);
    const spread = () => rng() + rng() + rng() - 1.5;
    const addGrain = (u: number, v: number, z: number, energy: number, warm: number, core: number) => {
      const point = c.clone().addScaledVector(right, u * k.width)
        .addScaledVector(up, v * k.depth).addScaledVector(normal, z * k.depth);
      grains.push(...point.toArray());
      light.push(energy, warm, core);
    };
    addGrain(0.025, 0.42, 0.04, k.seed === 1 ? 1 : 0.48, 0, 1);
    for (let i = 0; i < 760; i++) {
      const u = spread() * 0.72;
      addGrain(u, spread() * 0.33 + 0.12 * Math.sin(u * 8), spread() * 0.6,
        0.018 + 0.62 * rng() ** 5, rng() ** 3, 0);
    }
    const start = positions.length/3;
    for(let j=0;j<=ny;j++) for(let i=0;i<=nx;i++) {
      const u=2*i/nx-1, v=2*j/ny-1;
      const point=c.clone().addScaledVector(right, u*k.width).addScaledVector(up, v*k.depth);
      positions.push(...point.toArray());
      samples.push(u,v,k.seed);
      centres.push(...c.toArray());
      normals.push(...normal.toArray());
      if (i<nx && j<ny) {
        const a=start+j*(nx+1)+i, b=a+nx+1;
        indices.push(a,b,a+1,a+1,b,b+1);
      }
    }
  }
  for(const [name,values] of Object.entries({position:positions, cloudSpace:samples, originLY:centres, cloudNormal:normals})) {
    geometry.setAttribute(name,new BufferAttribute(new Float32Array(values),3));
  }
  geometry.setIndex(indices);
  const field = createCumulusTexture();
  const observer = uniform(new Vector3()), contrast = uniform(1);
  const mat = new MeshBasicNodeMaterial({ side:DoubleSide, transparent:true, blending:AdditiveBlending,
    depthWrite:false, fog:false, toneMapped:false });
  const delta = positionGeometry.sub(observer);
  mat.positionNode = delta.div(length(delta).max(0.001));
  const p = attribute('cloudSpace','vec3');
  const offset = attribute('originLY','vec3').sub(observer);
  const dist = offset.length();
  const face = abs(dot(offset.div(dist.max(0.001)),attribute('cloudNormal','vec3')));
  const fade = smoothstep(440,980,dist).mul(float(1).sub(smoothstep(3200,6500,dist)))
    .mul(smoothstep(0.46,0.88,face));
  const local = p.mul(vec3(1.65,0.55,0.38));
  const n0 = texture3D(field, local.mul(0.58), 0);
  const w = local.add(n0.xyz.sub(0.5).mul(0.16));
  const n1 = texture3D(field, w.mul(1.6), 0);
  const n2 = texture3D(field, w.mul(4.8), 0);
  const n3 = texture3D(field, w.mul(13.7), 0);
  const n4 = texture3D(field, w.mul(34.4), 0);
  const clouds = n0.a.mul(0.4).add(n1.a.mul(0.29)).add(n2.a.mul(0.18)).add(n3.a.mul(0.09)).add(n4.a.mul(0.04));
  const axis = p.y.add(n0.a.sub(0.5).mul(0.52)).add(n1.r.sub(0.5).mul(0.20));
  const radius = p.x.mul(p.x).mul(1.9).add(axis.mul(axis).mul(5.4));
  const envelope = radius.mul(-1.35).exp().mul(float(1).sub(smoothstep(0.58,0.99,abs(p.x))))
    .mul(float(1).sub(smoothstep(0.62,0.98,abs(p.y))));
  const gaps = smoothstep(0.28,0.60,n1.r.mul(0.60).add(n2.r.mul(0.23)).add(n3.r.mul(0.17)));
  const edge = smoothstep(0.34,0.72,clouds).mul(gaps.mul(0.85).add(0.15));
  const knotsLight = smoothstep(0.48,0.74,clouds).mul(edge);
  // WP5：收敛抢镜紫斑，转向清透深靛星云背景
  const diffuse = mix(vec3(0.010, 0.036, 0.118), vec3(0.058, 0.032, 0.122), n0.g);
  const emission = diffuse.mul(edge.mul(1.4).add(0.12))
    .add(vec3(0.115, 0.088, 0.168).mul(knotsLight)).add(vec3(0.004,0.014,0.062).mul(gaps));
  const visibility = fade.mul(contrast);
  mat.colorNode = emission.mul(envelope).mul(visibility).mul(1.50);
  const mesh = new Mesh(geometry,mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -12;

  // Draw all four associations in one call. Only the central blue-white
  // condensations have a wide diffraction halo. Depth still hides them
  // behind a planet or a mountain.
  const plane = new PlaneGeometry(2, 2);
  const dust = new InstancedBufferGeometry();
  dust.setAttribute('position', plane.getAttribute('position'));
  dust.setAttribute('uv', plane.getAttribute('uv'));
  dust.setIndex(plane.getIndex());
  dust.setAttribute('grainLY', new InstancedBufferAttribute(new Float32Array(grains), 3));
  dust.setAttribute('grainLight', new InstancedBufferAttribute(new Float32Array(light), 3));
  dust.instanceCount = grains.length / 3;
  const psf = new MeshBasicNodeMaterial({transparent: true, depthWrite: false, fog: false,
    blending: AdditiveBlending, toneMapped: false});
  const ray = attribute('grainLY', 'vec3').sub(observer);
  const range = length(ray);
  const energy = attribute('grainLight', 'vec3');
  const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(ray.div(max(0.001, range)), 1)));
  const magnification = cameraProjectionMatrix.mul(vec4(0, 1, 0, 0)).y.mul(0.17).clamp(0.38, 1.8);
  const size = energy.x.mul(2.4).add(1.3).add(energy.z.mul(viewportSize.y).mul(0.114).mul(magnification));
  psf.vertexNode = clip.add(vec4(positionGeometry.xy.mul(size).mul(2).div(viewportSize).mul(clip.w), 0, 0));
  setSkyDepth(psf, reversedDepth);
  const q = uv().sub(0.5).mul(2);
  const r2 = dot(q, q);
  const envelopePSF = float(1).sub(smoothstep(0.50, 1, r2));
  const pin = exp(r2.mul(-8));
  const blue = vec3(0.17, 0.36, 1.0);
  const streak = exp(abs(q.y).mul(-92)).mul(exp(abs(q.x).mul(-2.8))).mul(0.09);
  const bloom = exp(r2.mul(-5.8)).mul(0.098).add(exp(r2.mul(-41)).mul(0.34)).add(streak);
  const source = blue.mul(bloom).add(vec3(1.4, 1.74, 2.1).mul(exp(r2.mul(-218))));
  const faint = mix(vec3(0.62, 0.84, 1.12), vec3(1.05, 0.88, 0.60), energy.y).mul(pin);
  const blend = smoothstep(370, 960, range).mul(float(1).sub(smoothstep(3100, 5800, range)));
  psf.colorNode = mix(faint, source, energy.z).mul(energy.x).mul(envelopePSF).mul(blend).mul(contrast);
  const association = new Mesh(dust, psf);
  association.frustumCulled = false;
  association.renderOrder = -11;
  mesh.add(association);
  return {
    mesh, contrast,
    bytes: positions.length*16 + indices.length*2 + field.image.data!.byteLength + grains.length * 8,
    update(p:Vec3) {
      observer.value.set(p[0]-HOME_X,p[1],p[2]);
      mesh.visible = observer.value.lengthSq() < 9100**2;
    },
    dispose() {
      field.dispose(); geometry.dispose(); mat.dispose();
      dust.dispose(); plane.dispose(); psf.dispose();
    },
  };
}
